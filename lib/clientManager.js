/**
 * Youplix V1 - Central Client Bot Manager (Main Bot Control Center)
 * Manages deployment, monitoring, lifecycle, and isolation of client bots.
 * Strictly adheres to security requirements:
 * - Validates all client names
 * - Enforces path boundaries (restricts to clientsBaseDir)
 * - Restores sessions isolated in sessions/auth/
 * - Masks credentials in logs and outputs
 * - Deletes only the targeted client after explicit owner confirmation
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { 
    getClientsBaseDir, 
    validateClientName, 
    resolveClientDir, 
    getBotEnvironment, 
    ensureInstanceDirectories 
} = require('./environment');
const { createDatabase } = require('./database');
const { createLogger, maskSensitive } = require('./logger');
const pm2Manager = require('./pm2Manager');
const { default: makeWASocket, useMultiFileAuthState, Browsers, fetchLatestWaWebVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');

function formatCleanPhoneNumber(phone) {
    if (!phone) return '';
    let clean = String(phone).replace(/[^0-9]/g, '');
    if (clean.startsWith('00')) clean = clean.slice(2);
    if (clean.startsWith('03')) clean = '92' + clean.slice(1);
    if (clean.startsWith('0')) clean = '92' + clean.slice(1);
    return clean;
}

/**
 * Request an 8-digit WhatsApp pairing code directly
 */
function requestDirectPairingCode(sessionDir, phone, timeoutMs = 15000) {
    return new Promise(async (resolve, reject) => {
        let isDone = false;
        let timer = null;
        let sock = null;

        const cleanup = () => {
            isDone = true;
            if (timer) clearTimeout(timer);
            if (sock) {
                try { sock.end(); } catch (e) {}
            }
        };

        timer = setTimeout(() => {
            cleanup();
            reject(new Error('Pairing code generation timed out (15s).'));
        }, timeoutMs);

        try {
            const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
            let waVersion;
            try {
                const waLatest = await fetchLatestWaWebVersion({});
                waVersion = waLatest?.version;
            } catch (e) {}
            sock = makeWASocket({
                ...(waVersion ? { version: waVersion } : {}),
                auth: state,
                logger: pino({ level: 'silent' }),
                browser: Browsers.ubuntu('Chrome'),
                printQRInTerminal: false
            });
            sock.ev.on('creds.update', saveCreds);

            sock.ev.on('connection.update', async (update) => {
                if (isDone) return;
                const { qr } = update;
                if (qr) {
                    try {
                        let cleanNumber = phone.replace(/[^0-9]/g, '');
                        if (cleanNumber.startsWith('03')) cleanNumber = '92' + cleanNumber.slice(1);
                        if (cleanNumber.startsWith('0092')) cleanNumber = '92' + cleanNumber.slice(4);

                        const code = await sock.requestPairingCode(cleanNumber);
                        const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
                        cleanup();
                        resolve({ success: true, code: formatted, rawCode: code });
                    } catch (err) {
                        cleanup();
                        reject(err);
                    }
                }
            });
        } catch (e) {
            cleanup();
            reject(e);
        }
    });
}

/**
 * Restore credentials from a Session ID string or URL into a specific target creds.json file
 */
async function restoreClientSession(sessionId, targetCredsPath) {
    if (!sessionId || typeof sessionId !== 'string') return false;

    try {
        let rawContent = sessionId.trim();

        if (rawContent.startsWith('http://') || rawContent.startsWith('https://')) {
            const res = await axios.get(rawContent, { timeout: 10000 });
            rawContent = typeof res.data === 'object' ? JSON.stringify(res.data) : String(res.data);
        }

        rawContent = rawContent.replace(/^(Youplix~|Session~|BAILEYS~)/i, '').trim();

        let jsonStr = '';
        try {
            const decoded = Buffer.from(rawContent, 'base64').toString('utf-8');
            if (decoded.includes('"noiseKey"') || decoded.includes('"creds"') || decoded.includes('"account"')) {
                jsonStr = decoded;
            }
        } catch (e) {}

        if (!jsonStr && rawContent.startsWith('{') && rawContent.endsWith('}')) {
            jsonStr = rawContent;
        }

        if (jsonStr) {
            const parsed = JSON.parse(jsonStr);
            const finalCreds = parsed.creds ? parsed.creds : parsed;
            const dir = path.dirname(targetCredsPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            fs.writeFileSync(targetCredsPath, JSON.stringify(finalCreds, null, 2), 'utf-8');
            return true;
        }
    } catch (err) {
        console.error('[RESTORE CLIENT SESSION ERROR]:', err.message);
    }
    return false;
}

class ClientManager {
    constructor(mainDatabase, mainLogger, clientsBaseDir = null) {
        this.mainDatabase = mainDatabase;
        this.mainLogger = mainLogger;
        this.clientsBaseDir = clientsBaseDir ? path.resolve(clientsBaseDir) : getClientsBaseDir();

        if (!fs.existsSync(this.clientsBaseDir)) {
            try { fs.mkdirSync(this.clientsBaseDir, { recursive: true }); } catch (e) {}
        }
    }

    /**
     * Deploy an isolated client bot
     */
    async deployClient(clientName, sessionId = '', options = {}) {
        const val = validateClientName(clientName);
        if (!val.valid) {
            return { success: false, error: val.error };
        }

        const normalizedName = val.name;
        const clientDir = resolveClientDir(normalizedName, this.clientsBaseDir);

        if (fs.existsSync(clientDir)) {
            if (options.overwrite) {
                // Gracefully stop & delete previous PM2 process and wipe folder
                try {
                    await pm2Manager.deleteBotProcess(normalizedName);
                } catch (e) {}
                try {
                    fs.rmSync(clientDir, { recursive: true, force: true });
                } catch (e) {}
                this.mainDatabase.removeManagedClient(normalizedName);
            } else {
                return {
                    success: false,
                    error: `Client bot "${normalizedName}" already exists at: ${clientDir}. Use overwrite option if intended.`
                };
            }
        }

        const clientEnv = getBotEnvironment({
            isMain: false,
            botName: normalizedName,
            instanceDir: clientDir
        });

        // 1. Create directory structure
        ensureInstanceDirectories(clientEnv);

        // 2. Initialize independent database
        const clientDb = createDatabase(clientEnv);
        if (options.initialSettings) {
            clientDb.updateSettings(options.initialSettings);
        }

        const cleanPairingNumber = formatCleanPhoneNumber(options.pairingNumber);
        const cleanOwnerNumber = formatCleanPhoneNumber(options.ownerNumber) || cleanPairingNumber;

        // 3. Initialize independent config.json
        const clientConfig = {
            botName: normalizedName,
            prefix: options.prefix || '.',
            groupName: options.groupName || `Youplix ${normalizedName}`,
            ownerNumber: cleanOwnerNumber,
            pairingNumber: cleanPairingNumber,
            sessionId: sessionId ? maskSensitive(sessionId) : '',
            customFooter: options.customFooter || `🎬 *Posted By Youplix Client (${normalizedName})*`,
            routes: [],
            blockedList: [],
            filterAds: true,
            skipPureSpam: true
        };
        fs.writeFileSync(clientEnv.configFile, JSON.stringify(clientConfig, null, 2), 'utf-8');

        // 4. Initialize .env
        const envContent = [
            `NODE_ENV=production`,
            `YOUPLIX_BOT_NAME=${clientEnv.pm2ProcessName}`,
            `YOUPLIX_INSTANCE_DIR=${clientDir}`,
            `YOUPLIX_IS_CLIENT=true`,
            `PAIRING_NUMBER=${cleanPairingNumber}`,
            `PORT=${options.port || (4000 + Math.floor(Math.random() * 5000))}`
        ].join('\n');
        fs.writeFileSync(clientEnv.envFile, envContent, 'utf-8');

        // 5. Restore session if sessionId was provided
        let sessionRestored = false;
        if (sessionId) {
            const targetCreds = path.join(clientEnv.sessionDir, 'creds.json');
            sessionRestored = await restoreClientSession(sessionId, targetCreds);
        }

        // 6. Setup auto-updating client bot.js entrypoint
        const mainRootDir = path.resolve(__dirname, '..');
        const mainBotJs = path.join(mainRootDir, 'bot.js');
        const clientBotJs = path.join(clientDir, 'bot.js');

        const entrypointContent = `// Youplix Auto-Updating Client Bot Entrypoint\nprocess.env.YOUPLIX_IS_CLIENT = 'true';\nprocess.env.YOUPLIX_INSTANCE_DIR = __dirname;\nrequire(${JSON.stringify(mainBotJs)});\n`;
        fs.writeFileSync(clientBotJs, entrypointContent, 'utf-8');

        // 7. Link node_modules and lib for efficiency
        const targetNodeModules = path.join(clientDir, 'node_modules');
        const sourceNodeModules = path.join(mainRootDir, 'node_modules');
        if (!fs.existsSync(targetNodeModules) && fs.existsSync(sourceNodeModules)) {
            try {
                if (process.platform === 'win32') {
                    fs.symlinkSync(sourceNodeModules, targetNodeModules, 'junction');
                } else {
                    fs.symlinkSync(sourceNodeModules, targetNodeModules, 'dir');
                }
            } catch (symErr) {
                // If symlink fails, copy lib
            }
        }

        const targetLib = path.join(clientDir, 'lib');
        const sourceLib = path.join(mainRootDir, 'lib');
        if (!fs.existsSync(targetLib) && fs.existsSync(sourceLib)) {
            try {
                if (process.platform === 'win32') {
                    fs.symlinkSync(sourceLib, targetLib, 'junction');
                } else {
                    fs.symlinkSync(sourceLib, targetLib, 'dir');
                }
            } catch (e) {
                fs.cpSync(sourceLib, targetLib, { recursive: true });
            }
        }

        clientEnv.pairingNumber = cleanPairingNumber;

        // 8. Start independent PM2 process (running the LIVE active socket)
        const procResult = await pm2Manager.startBotProcess(clientEnv);
        if (!procResult.success) {
            return {
                success: false,
                error: procResult.error || `Failed to start PM2 process "${clientEnv.pm2ProcessName}"`
            };
        }

        // 9. If pairingNumber provided, wait for client PM2 process live socket to generate pairing code
        let pairingCode = null;
        if (cleanPairingNumber && !sessionRestored) {
            const pairFileJson = path.join(clientDir, 'pairing_code.json');
            const pairFileTxt = path.join(clientDir, 'pairing_code.txt');
            for (let i = 0; i < 25; i++) {
                await new Promise(r => setTimeout(r, 1000));
                if (fs.existsSync(pairFileTxt)) {
                    try {
                        const code = fs.readFileSync(pairFileTxt, 'utf8').trim();
                        if (code) {
                            pairingCode = code;
                            break;
                        }
                    } catch (e) {}
                }
                if (fs.existsSync(pairFileJson)) {
                    try {
                        const pData = JSON.parse(fs.readFileSync(pairFileJson, 'utf8'));
                        if (pData?.code) {
                            pairingCode = pData.code;
                            break;
                        }
                    } catch (e) {}
                }
            }
        }

        // 10. Register in Main Bot's central registry
        const clientRecord = {
            name: normalizedName,
            processName: clientEnv.pm2ProcessName,
            dir: clientDir,
            sessionDir: clientEnv.sessionDir,
            databaseFile: clientEnv.databaseFile,
            hasSession: sessionRestored,
            createdAt: Date.now()
        };
        this.mainDatabase.addManagedClient(clientRecord);

        // 10. Log deployment
        const logger = createLogger(clientEnv);
        logger.info(`Deployed client instance "${normalizedName}" successfully. Process: ${clientEnv.pm2ProcessName}`);

        return {
            success: true,
            clientName: normalizedName,
            processName: clientEnv.pm2ProcessName,
            clientDir,
            pairingCode,
            sessionRestored,
            pm2Result: procResult
        };
    }

    /**
     * List all bots: Main bot + all deployed clients with live PM2 & DB stats
     */
    async getAllBotsStatus() {
        const pm2Processes = await pm2Manager.listAllBotProcesses();
        const managed = this.mainDatabase.getManagedClients();
        const mainStats = this.mainDatabase.getStats();

        const mainProc = pm2Processes.find(p => p.name === 'youplix-main');
        const result = {
            mainBot: {
                name: 'youplix-main',
                role: 'MAIN OWNER CONTROL CENTER',
                status: mainProc ? mainProc.status : 'online',
                pid: mainProc ? mainProc.pid : process.pid,
                memoryBytes: mainProc ? mainProc.memoryBytes : process.memoryUsage().rss,
                uptime: mainProc ? mainProc.uptime : process.uptime(),
                vipCount: mainStats.vipCount,
                routesCount: mainStats.routesCount,
                managedClientsCount: mainStats.managedClientsCount
            },
            clients: []
        };

        for (const client of managed) {
            const proc = pm2Processes.find(p => p.name === client.processName);
            const clientEnv = getBotEnvironment({
                isMain: false,
                botName: client.name,
                instanceDir: client.dir
            });

            let clientDbStats = { vipCount: 0, routesCount: 0, dbSizeBytes: 0 };
            try {
                const db = createDatabase(clientEnv);
                clientDbStats = db.getStats();
            } catch (e) {}

            const credsPath = path.join(clientEnv.sessionDir, 'creds.json');
            const hasAuth = fs.existsSync(credsPath) && fs.statSync(credsPath).size > 50;

            result.clients.push({
                name: client.name,
                processName: client.processName,
                dir: client.dir,
                status: proc ? proc.status : (fs.existsSync(client.dir) ? 'stopped' : 'missing'),
                pid: proc ? proc.pid : null,
                memoryBytes: proc ? proc.memoryBytes : 0,
                cpu: proc ? proc.cpu : 0,
                restarts: proc ? proc.restarts : 0,
                hasSession: hasAuth,
                vipCount: clientDbStats.vipCount,
                routesCount: clientDbStats.routesCount,
                dbSizeBytes: clientDbStats.dbSizeBytes
            });
        }

        return result;
    }

    /**
     * Restart a specific client
     */
    async restartClient(clientName) {
        const val = validateClientName(clientName);
        if (!val.valid) return { success: false, error: val.error };

        const client = this.mainDatabase.getManagedClients().find(c => c.name === val.name);
        if (!client) {
            return { success: false, error: `Client "${val.name}" is not registered` };
        }

        return await pm2Manager.restartBotProcess(val.name);
    }

    /**
     * Stop a specific client
     */
    async stopClient(clientName) {
        const val = validateClientName(clientName);
        if (!val.valid) return { success: false, error: val.error };

        const client = this.mainDatabase.getManagedClients().find(c => c.name === val.name);
        if (!client) {
            return { success: false, error: `Client "${val.name}" is not registered` };
        }

        return await pm2Manager.stopBotProcess(val.name);
    }

    /**
     * Delete client bot after owner confirmation
     */
    async deleteClient(clientName, confirmation = false) {
        const val = validateClientName(clientName);
        if (!val.valid) return { success: false, error: val.error };

        const client = this.mainDatabase.getManagedClients().find(c => c.name === val.name);
        if (!client) {
            return { success: false, error: `Client "${val.name}" is not registered` };
        }

        if (!confirmation) {
            return {
                success: false,
                requiresConfirmation: true,
                message: `⚠️ *WARNING*: This will permanently delete bot "${val.name}", its database, backups, and WhatsApp session.\nTo proceed, send:\n\`.delbot ${val.name} confirm\``
            };
        }

        // 1. Stop and remove PM2 process
        await pm2Manager.deleteBotProcess(val.name);

        // 2. Remove directory strictly within clientBaseDir
        const clientDir = resolveClientDir(val.name, this.clientsBaseDir);
        if (fs.existsSync(clientDir)) {
            fs.rmSync(clientDir, { recursive: true, force: true });
        }

        // 3. Remove from main bot database
        this.mainDatabase.removeManagedClient(val.name);

        this.mainLogger.info(`Owner confirmed deletion of client bot "${val.name}". Instance removed.`);

        return {
            success: true,
            clientName: val.name,
            message: `✅ Client bot "${val.name}" and all its isolated files have been deleted successfully.`
        };
    }

    /**
     * Get detailed status and logs of a specific client
     */
    async getClientInfo(clientName) {
        const val = validateClientName(clientName);
        if (!val.valid) return { success: false, error: val.error };

        const client = this.mainDatabase.getManagedClients().find(c => c.name === val.name);
        if (!client) {
            return { success: false, error: `Client "${val.name}" is not found in registered clients` };
        }

        const clientEnv = getBotEnvironment({
            isMain: false,
            botName: val.name,
            instanceDir: client.dir
        });

        const procDetails = await pm2Manager.getBotProcessDetails(val.name);
        const logger = createLogger(clientEnv);
        const recentLogs = logger.getRecentLogs(15);

        let dbStats = { vipCount: 0, routesCount: 0, queueLength: 0, historyCount: 0 };
        let configData = {};
        try {
            const db = createDatabase(clientEnv);
            dbStats = db.getStats();
            if (fs.existsSync(clientEnv.configFile)) {
                configData = JSON.parse(fs.readFileSync(clientEnv.configFile, 'utf-8'));
            }
        } catch (e) {}

        const credsPath = path.join(clientEnv.sessionDir, 'creds.json');
        const sessionActive = fs.existsSync(credsPath) && fs.statSync(credsPath).size > 50;

        return {
            success: true,
            clientName: val.name,
            processName: clientEnv.pm2ProcessName,
            dir: client.dir,
            databaseFile: clientEnv.databaseFile,
            sessionDir: clientEnv.sessionDir,
            sessionActive,
            process: procDetails.success ? procDetails.process : null,
            dbStats,
            config: {
                prefix: configData.prefix || '.',
                groupName: configData.groupName || '',
                ownerNumber: configData.ownerNumber || 'Not set',
                routesCount: (configData.routes || []).length
            },
            recentLogs
        };
    }

    /**
     * Synchronize all existing client bot entrypoints so they automatically inherit main repo updates
     */
    syncAllClientsCode() {
        const clientsBaseDir = this.clientsBaseDir;
        if (!fs.existsSync(clientsBaseDir)) return;

        const mainRootDir = path.resolve(__dirname, '..');
        const mainBotJs = path.join(mainRootDir, 'bot.js');

        try {
            const dirs = fs.readdirSync(clientsBaseDir);
            for (const d of dirs) {
                const fullDir = path.join(clientsBaseDir, d);
                if (fs.statSync(fullDir).isDirectory()) {
                    const clientBotJs = path.join(fullDir, 'bot.js');
                    const entrypointContent = `// Youplix Auto-Updating Client Bot Entrypoint\nprocess.env.YOUPLIX_IS_CLIENT = 'true';\nprocess.env.YOUPLIX_INSTANCE_DIR = __dirname;\nrequire(${JSON.stringify(mainBotJs)});\n`;
                    fs.writeFileSync(clientBotJs, entrypointContent, 'utf-8');

                    // Synchronize lib directory so client bots always have latest downloader, cinema, cleaners
                    const clientLib = path.join(fullDir, 'lib');
                    const mainLib = path.join(mainRootDir, 'lib');
                    if (fs.existsSync(mainLib)) {
                        try {
                            if (fs.existsSync(clientLib)) {
                                const stat = fs.lstatSync(clientLib);
                                if (!stat.isSymbolicLink()) {
                                    fs.rmSync(clientLib, { recursive: true, force: true });
                                    fs.symlinkSync(mainLib, clientLib, process.platform === 'win32' ? 'junction' : 'dir');
                                }
                            } else {
                                fs.symlinkSync(mainLib, clientLib, process.platform === 'win32' ? 'junction' : 'dir');
                            }
                        } catch (symErr) {
                            try { fs.cpSync(mainLib, clientLib, { recursive: true, force: true }); } catch (cpErr) {}
                        }
                    }
                }
            }
            this.mainLogger.info(`🔄 [CLIENT AUTO-SYNC]: Synchronized code entrypoints and libraries across all deployed client bots.`);
        } catch (e) {
            this.mainLogger.warn(`⚠️ [CLIENT AUTO-SYNC ERROR]: ${e.message}`);
        }
    }
}

function createClientManager(mainDatabase, mainLogger, clientsBaseDir = null) {
    return new ClientManager(mainDatabase, mainLogger, clientsBaseDir);
}

module.exports = {
    ClientManager,
    createClientManager,
    restoreClientSession,
    requestDirectPairingCode
};
