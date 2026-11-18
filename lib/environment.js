/**
 * Youplix V1 - Multi-Tenant Environment & Path Isolation Manager
 * Enforces strict filesystem and process isolation between Main Bot and Client Bots.
 */

const fs = require('fs');
const path = require('path');

// Base directories configuration (supports production Linux /root/ and cross-platform / Windows)
function getClientsBaseDir() {
    if (process.env.YOUPLIX_CLIENTS_DIR) {
        return path.resolve(process.env.YOUPLIX_CLIENTS_DIR);
    }
    if (process.platform === 'win32') {
        // On Windows default to sibling YouplixClients directory or drive root
        return path.resolve(process.cwd(), '../YouplixClients');
    }
    return '/root/YouplixClients';
}

function getMainBaseDir() {
    if (process.env.YOUPLIX_MAIN_DIR) {
        return path.resolve(process.env.YOUPLIX_MAIN_DIR);
    }
    if (process.platform === 'win32') {
        return path.resolve(process.cwd());
    }
    return '/root/Youplix-V1';
}

/**
 * Validate client name to prevent path traversal, code injection, and invalid filenames
 * Pattern: Only alphanumeric, underscores, hyphens. Length: 2-32 chars.
 */
function validateClientName(name) {
    if (!name || typeof name !== 'string') {
        return { valid: false, error: 'Client name must be a non-empty string' };
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 32) {
        return { valid: false, error: 'Client name must be between 2 and 32 characters' };
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
        return { valid: false, error: 'Client name can only contain letters, numbers, hyphens, and underscores' };
    }
    const reserved = ['main', 'root', 'admin', 'system', 'youplix-main', 'all', 'default'];
    if (reserved.includes(trimmed.toLowerCase())) {
        return { valid: false, error: `"${trimmed}" is a reserved system name` };
    }
    return { valid: true, name: trimmed };
}

/**
 * Securely resolve client directory and ensure no path traversal outside clients base dir
 */
function resolveClientDir(clientName, customBaseDir) {
    const val = validateClientName(clientName);
    if (!val.valid) {
        throw new Error(val.error);
    }
    const baseDir = customBaseDir ? path.resolve(customBaseDir) : getClientsBaseDir();
    const resolvedPath = path.resolve(baseDir, val.name);

    // Strict boundary verification
    const expectedPrefix = baseDir + path.sep;
    if (resolvedPath !== baseDir && !resolvedPath.startsWith(expectedPrefix)) {
        throw new Error(`Security Violation: Path traversal detected for client name "${clientName}"`);
    }

    return resolvedPath;
}

/**
 * Format PM2 process name
 * Main bot: youplix-main
 * Client bot: youplix-client-<normalized_name>
 */
function getPm2ProcessName(botName, isMain = false) {
    if (isMain || botName === 'youplix-main' || botName === 'main') {
        return 'youplix-main';
    }
    const clean = botName.replace(/^youplix-client-/, '').toLowerCase();
    return `youplix-client-${clean}`;
}

/**
 * Get environment setup for a specific bot instance
 */
function getBotEnvironment(options = {}) {
    const isMain = options.isMain !== undefined ? !!options.isMain : (process.env.YOUPLIX_IS_MAIN === 'true' || !process.env.YOUPLIX_IS_CLIENT);
    const botName = options.botName || process.env.YOUPLIX_BOT_NAME || (isMain ? 'youplix-main' : 'youplix-client');
    
    let instanceDir;
    if (options.instanceDir) {
        instanceDir = path.resolve(options.instanceDir);
    } else if (process.env.YOUPLIX_INSTANCE_DIR) {
        instanceDir = path.resolve(process.env.YOUPLIX_INSTANCE_DIR);
    } else if (isMain) {
        instanceDir = path.resolve(process.cwd());
    } else {
        instanceDir = resolveClientDir(botName);
    }

    const pm2ProcessName = getPm2ProcessName(botName, isMain);

    const envPaths = {
        isMain,
        botName,
        pm2ProcessName,
        rootDir: instanceDir,
        databaseDir: path.join(instanceDir, 'database'),
        databaseFile: path.join(instanceDir, 'database', 'data.json'),
        backupsDir: path.join(instanceDir, 'database', 'backups'),
        // WhatsApp session isolation
        // Main bot: ./sessions/main/
        // Client bot: ./sessions/auth/
        sessionDir: isMain 
            ? path.join(instanceDir, 'sessions', 'main') 
            : path.join(instanceDir, 'sessions', 'auth'),
        downloadsDir: path.join(instanceDir, 'downloads'),
        tempDir: path.join(instanceDir, 'downloads', 'temp'),
        logsDir: path.join(instanceDir, 'logs'),
        logFile: path.join(instanceDir, 'logs', `${pm2ProcessName}.log`),
        errorLogFile: path.join(instanceDir, 'logs', `${pm2ProcessName}-error.log`),
        configFile: path.join(instanceDir, 'config.json'),
        envFile: path.join(instanceDir, '.env'),
        ecosystemFile: path.join(instanceDir, 'ecosystem.config.js')
    };

    return envPaths;
}

/**
 * Ensure all isolated directories exist for an instance
 */
function ensureInstanceDirectories(envPaths) {
    const dirs = [
        envPaths.rootDir,
        envPaths.databaseDir,
        envPaths.backupsDir,
        envPaths.sessionDir,
        envPaths.downloadsDir,
        envPaths.tempDir,
        envPaths.logsDir
    ];

    for (const dir of dirs) {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }
    return true;
}

module.exports = {
    getClientsBaseDir,
    getMainBaseDir,
    validateClientName,
    resolveClientDir,
    getPm2ProcessName,
    getBotEnvironment,
    ensureInstanceDirectories
};
