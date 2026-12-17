try { require('dotenv').config(); } catch (e) {}

// Process Stability & Crash Protection
process.on('unhandledRejection', (reason, promise) => {
    console.error('⚠️ [CRASH GUARD - UNHANDLED REJECTION]:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
    console.error('⚠️ [CRASH GUARD - UNCAUGHT EXCEPTION]:', err?.message || err);
});

const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, Browsers, delay, generateForwardMessageContent, fetchLatestBaileysVersion, fetchLatestWaWebVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('axios');

const { searchCinemeta, fetchTorrentioStreams, searchMovie } = require('./lib/tmdb');
const { searchCinemaSources, documentAudioLabel } = require('./lib/cinema_sources');
const { resolveProwlarrDownload, getProwlarrStatus } = require('./lib/prowlarr');
const { createDailyForwardArchive, decodePost } = require('./lib/daily_forward');
const { downloadWithAria2, downloadAdultVideo, extractWithYtDlp, cleanupJobDir, splitLargeFile, findAllDownloadedVideos } = require('./lib/cinema_downloader');
const { 
    saveUserSession, 
    getUserSession, 
    clearUserSession, 
    createMovieQualityCard, 
    createSeasonSelectionCard,
    createEpisodeSelectionCard,
    createProgressCard, 
    createAdultSelectionCard,
    createSourceSelectionCard,
    checkUserSelection 
} = require('./lib/kumail_ui');
const {
    startMenuSession,
    handleMenuNavigation,
    setMenuMessageKey,
    clearMenuSession,
    renderPageByIndex,
    renderMainMenu,
    MENU_CONFIG
} = require('./lib/menu');
const { searchAdultVideos, searchAdultAndVega } = require('./lib/movie_scrapers');
const { askGemini, identifyPoster } = require('./lib/ai');
const { downloadMedia, downloadYouTube, downloadMovieWebFile, searchMovieWebsite, findDesiCinemaWatchPage, search1337x, formatBytes } = require('./lib/downloader');
const { formatJid, forwardWithoutDownload } = require('./lib/forwarder');
const { isSpamOnly, containsBlockedContent, cleanCaption, POSTER_FOOTER } = require('./lib/cleaner');
const { registerStream, handleStreamHttp } = require('./lib/streamer');
const { addVipMember, removeVipMember, getVipMember, getAllVipMembers, checkVipExpirations, formatDate, setVipDatabase } = require('./lib/vip');

const QRCodeImage = require('qrcode');
const http = require('http');

// Multi-Tenant Isolation Components
const { getBotEnvironment, ensureInstanceDirectories, resolveClientDir } = require('./lib/environment');
const { createDatabase } = require('./lib/database');
const { createLogger, maskSensitive } = require('./lib/logger');
const pm2Manager = require('./lib/pm2Manager');
const { createClientManager } = require('./lib/clientManager');

const botEnv = getBotEnvironment();
ensureInstanceDirectories(botEnv);
const dailyForwardArchive = createDailyForwardArchive(botEnv.databaseDir);

const db = createDatabase(botEnv);
setVipDatabase(db);
const logger = createLogger(botEnv);
const clientManager = botEnv.isMain ? createClientManager(db, logger) : null;
if (botEnv.isMain && clientManager) {
    clientManager.syncAllClientsCode();
}

const CONFIG_FILE = botEnv.configFile;
let config = {
    sourceGroup: '',
    targetGroup: '',
    routes: [], // Multi-source to multi-target mapping
    prefix: '.',
    groupName: botEnv.isMain ? 'Youplix' : `Youplix ${botEnv.botName}`,
    ownerNumber: '923270321760',
    pairingNumber: '',
    sessionId: '',
    customFooter: '',
    blockedList: [],
    serverUrl: '',
    filterAds: true,
    skipPureSpam: true,
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    tmdbApiKey: process.env.TMDB_API_KEY || ''
};

// Config load
if (fs.existsSync(CONFIG_FILE)) {
    try {
        const loaded = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
        config = { ...config, ...loaded };
        if (!Array.isArray(config.routes)) config.routes = [];
        if (!Array.isArray(config.blockedList)) config.blockedList = [];
        if (typeof config.customFooter === 'undefined') config.customFooter = '';
    } catch (e) {
        logger.error('Config load error:', e.message);
    }
}

// Sync routes from isolated database if config.routes is empty
if (config.routes.length === 0 && db.getRoutes().length > 0) {
    config.routes = db.getRoutes();
}

function saveConfig() {
    try {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
    } catch (e) {
        logger.error('Error saving config:', e.message);
    }
}

// Restore Session from SESSION_ID String / Base64 / URL into isolated session folder
async function restoreSessionFromId() {
    const sessionId = config.sessionId || process.env.SESSION_ID;
    if (!sessionId) return false;

    const authDir = botEnv.sessionDir;
    const credsPath = path.join(authDir, 'creds.json');

    if (fs.existsSync(credsPath)) {
        try {
            const stat = fs.statSync(credsPath);
            if (stat.size > 50) return true;
        } catch (e) {}
    }

    if (!fs.existsSync(authDir)) {
        try { fs.mkdirSync(authDir, { recursive: true }); } catch (e) {}
    }

    try {
        let rawContent = sessionId.trim();

        if (rawContent.startsWith('http://') || rawContent.startsWith('https://')) {
            logger.info('🔄 [SESSION ID]: Fetching session data from URL...');
            const res = await axios.get(rawContent, { timeout: 10000 });
            rawContent = typeof res.data === 'object' ? JSON.stringify(res.data) : res.data;
        }

        rawContent = rawContent.replace(/^(Youplix~|Session~|BAILEYS~)/i, '').trim();

        let jsonStr = '';
        try {
            const decoded = Buffer.from(rawContent, 'base64').toString('utf-8');
            if (decoded.includes('"noiseKey"') || decoded.includes('"pairingEphemeralKeyPair"') || decoded.includes('"creds"') || decoded.includes('"account"')) {
                jsonStr = decoded;
            }
        } catch (e) {}

        if (!jsonStr && rawContent.startsWith('{') && rawContent.endsWith('}')) {
            jsonStr = rawContent;
        }

        if (jsonStr) {
            try {
                const parsed = JSON.parse(jsonStr);
                const finalCreds = parsed.creds ? parsed.creds : parsed;
                fs.writeFileSync(credsPath, JSON.stringify(finalCreds, null, 2));
                logger.info(`✅ [SESSION ID RESTORED]: creds.json generated in isolated session folder (${authDir})`);
                return true;
            } catch (jsonErr) {
                logger.error('Invalid JSON in session data:', jsonErr.message);
            }
        }
    } catch (err) {
        logger.error('[SESSION RESTORE ERROR]:', err.message);
    }
    return false;
}

// Zero-Cache Forwarding Engine (No disk bloating, no memory leaks)
let moviesLibrary = [];
function saveMoviesLibrary() {}

// Built-in Web Server for Video Streaming, Web Pairing & Cloud Deployments
const PORT = process.env.PORT || (botEnv.isMain ? 3000 : 3100 + Math.floor(Math.random() * 800));
let cloudflareUrl = null;
let activeStreamUrl = null;
let publicIpUrl = null;
let latestQrBase64 = null;
let globalSock = null;
let isConnectedOpen = false;

// Detect Public IP of VPS / RDP & Open Firewall for 100% permanent direct streaming
async function detectPublicIp(port) {
    try {
        const res = await axios.get('https://api.ipify.org?format=json', { timeout: 4000 });
        if (res.data?.ip) {
            publicIpUrl = `http://${res.data.ip}:${port}`;
            console.log(`🌐 [VPS PUBLIC IP STREAM]: ${publicIpUrl}`);
        }
    } catch (e) {}

    // Allow Port 3000 in Windows Firewall automatically
    if (process.platform === 'win32') {
        try {
            spawn('netsh', ['advfirewall', 'firewall', 'add', 'rule', 'name="YouplixStream"', 'dir=in', 'action=allow', 'protocol=TCP', `localport=${port}`], { stdio: 'ignore' });
        } catch (e) {}
    }
}
detectPublicIp(PORT);

// Auto-launch High-Speed Tunnel Engine (Ngrok Permanent / Cloudflare CDN)
async function startTunnelEngine(port) {
    if (config.ngrokToken) {
        try {
            const ngrok = require('@ngrok/ngrok');
            const opts = {
                addr: port,
                authtoken: config.ngrokToken
            };
            if (config.ngrokDomain) opts.domain = config.ngrokDomain;
            const listener = await ngrok.forward(opts);
            activeStreamUrl = listener.url();
            console.log(`\n=============================================`);
            console.log(`🚀 NGROK ENTERPRISE STREAM CDN READY:`);
            console.log(`▶️ ${activeStreamUrl}`);
            console.log(`=============================================\n`);
            return;
        } catch (ngrokErr) {
            activeStreamUrl = null;
        }
    }

    startCloudflareTunnel(port);
}

// Auto-launch Cloudflare Global CDN Tunnel
function startCloudflareTunnel(port) {
    const localBin = path.resolve(__dirname, 'cloudflared.exe');
    const binPath = fs.existsSync(localBin) ? localBin : 'cloudflared';
    
    try {
        const cf = spawn(binPath, ['tunnel', '--url', `http://127.0.0.1:${port}`], {
            stdio: ['ignore', 'pipe', 'pipe']
        });

        const handleOutput = (data) => {
            const str = data.toString();
            const match = str.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
            if (match && match[0]) {
                cloudflareUrl = match[0];
                activeStreamUrl = cloudflareUrl;
                try { fs.writeFileSync('./tunnel_url.txt', cloudflareUrl); } catch (e) {}
                console.log(`\n=============================================`);
                console.log(`🚀 CLOUDFLARE ULTRA-FAST STREAM CDN READY:`);
                console.log(`▶️ ${cloudflareUrl}`);
                console.log(`=============================================\n`);
            }
        };

        cf.stdout.on('data', handleOutput);
        cf.stderr.on('data', handleOutput);

        let cfMissing = false;
        cf.on('close', () => {
            cloudflareUrl = null;
            if (activeStreamUrl === cloudflareUrl) activeStreamUrl = null;
            if (!cfMissing) {
                setTimeout(() => startCloudflareTunnel(port), 15000);
            }
        });

        cf.on('error', (err) => {
            if (err && err.code === 'ENOENT') cfMissing = true;
        });
    } catch (e) {}
}
startTunnelEngine(PORT);

async function getReadyServerUrl() {
    if (config.serverUrl && config.serverUrl.startsWith('http')) return config.serverUrl;
    if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL;
    if (process.env.CODESPACE_NAME) return `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev`;
    
    if (activeStreamUrl) return activeStreamUrl;
    if (cloudflareUrl) return cloudflareUrl;
    if (publicIpUrl) return publicIpUrl;

    if (fs.existsSync('./tunnel_url.txt')) {
        try {
            const savedUrl = fs.readFileSync('./tunnel_url.txt', 'utf-8').trim();
            if (savedUrl.startsWith('https://')) {
                cloudflareUrl = savedUrl;
                activeStreamUrl = savedUrl;
                return savedUrl;
            }
        } catch (e) {}
    }

    for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 400));
        if (activeStreamUrl) return activeStreamUrl;
        if (cloudflareUrl) return cloudflareUrl;
        if (publicIpUrl) return publicIpUrl;
    }

    return config.serverUrl || activeStreamUrl || cloudflareUrl || publicIpUrl || `http://localhost:${PORT}`;
}

const webServer = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const currentBaseUrl = activeStreamUrl || cloudflareUrl || publicIpUrl || (config.serverUrl || `http://localhost:${PORT}`);

    // Stream handler
    const isStreamHandled = await handleStreamHttp(req, res, currentBaseUrl);
    if (isStreamHandled) return;

    // API: Check Connection Status
    if (pathname === '/api/status') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ connected: isConnectedOpen, qr: latestQrBase64 }));
        return;
    }

    // API: Web Pairing Code Request
    if (pathname === '/api/get-pairing-code') {
        const rawNum = parsedUrl.searchParams.get('number') || '';
        let clean = rawNum.replace(/[^0-9]/g, '');
        if (clean.startsWith('00')) clean = clean.slice(2);
        if (clean.startsWith('03')) clean = '92' + clean.slice(1);
        if (clean.startsWith('0092')) clean = '92' + clean.slice(4);

        if (!clean || clean.length < 10) {
            res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ success: false, message: 'Invalid phone number! Enter like 03270321760' }));
            return;
        }

        try {
            if (!globalSock) {
                res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ success: false, message: 'Bot socket is initializing, please wait 3 seconds...' }));
                return;
            }

            const code = await globalSock.requestPairingCode(clean);
            const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ success: true, code: formatted }));
            return;
        } catch (pErr) {
            res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ success: false, message: pErr.message }));
            return;
        }
    }

    // Web-Based 1-Click Pairing Page: /pair
    if (pathname === '/pair') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>👑 Youplix Bot - Web WhatsApp Pairing</title>
                <style>
                    * { margin: 0; padding: 0; box-sizing: border-box; }
                    body { font-family: 'Segoe UI', Tahoma, sans-serif; background: #07090e; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
                    .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 20px; max-width: 500px; width: 100%; padding: 35px 25px; text-align: center; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.8); }
                    h1 { color: #38bdf8; font-size: 22px; margin-bottom: 6px; }
                    p { color: #94a3b8; font-size: 13.5px; margin-bottom: 20px; }
                    input { width: 100%; padding: 14px 16px; background: #1e293b; border: 1px solid #334155; border-radius: 10px; color: #fff; font-size: 16px; outline: none; margin-bottom: 15px; text-align: center; }
                    input:focus { border-color: #38bdf8; }
                    button { width: 100%; padding: 14px; background: #38bdf8; color: #000; border: none; border-radius: 10px; font-weight: 800; font-size: 15px; cursor: pointer; transition: 0.2s; }
                    button:hover { background: #0284c7; }
                    .code-box { display: none; background: #1e1b4b; border: 2px solid #f59e0b; border-radius: 14px; padding: 20px; margin-top: 20px; }
                    .code-title { color: #fbbf24; font-size: 14px; font-weight: 700; margin-bottom: 8px; }
                    .code-text { font-size: 32px; font-weight: 900; color: #fef08a; letter-spacing: 4px; font-family: monospace; }
                    .steps { text-align: left; background: #1e293b; padding: 15px; border-radius: 10px; font-size: 12.5px; color: #cbd5e1; margin-top: 15px; line-height: 1.6; }
                    .success-box { display: none; background: rgba(34,197,94,0.15); border: 1px solid #22c55e; color: #22c55e; padding: 15px; border-radius: 10px; font-weight: 700; margin-top: 15px; }
                </style>
            </head>
            <body>
                <div class="card">
                    <h1>👑 Youplix WhatsApp Pairing</h1>
                    <p>Enter phone number to link without scanning QR code</p>
                    
                    <input type="text" id="phone" placeholder="03270321760 ya 923270321760" value="${config.pairingNumber || config.ownerNumber || '03270321760'}">
                    <button onclick="requestCode()" id="btn">⚡ Get 8-Digit Pairing Code</button>

                    <div class="code-box" id="codeBox">
                        <div class="code-title">🔑 YOUR WHATSAPP PAIRING CODE:</div>
                        <div class="code-text" id="codeDisplay">----</div>
                        <div class="steps">
                            1. Mobile WhatsApp open karein ➔ Linked Devices<br>
                            2. "Link a device" ➔ "Link with phone number instead"<br>
                            3. Upar wala 8-digit code enter karein!
                        </div>
                    </div>

                    <div class="success-box" id="successBox">
                        🎉 WhatsApp Connected Successfully! Youplix Bot is 24/7 Live!
                    </div>
                </div>

                <script>
                    async function requestCode() {
                        const num = document.getElementById('phone').value.trim();
                        if(!num) return alert('Please enter phone number!');
                        document.getElementById('btn').innerText = '⏳ Requesting Code...';
                        
                        try {
                            const res = await fetch('/api/get-pairing-code?number=' + encodeURIComponent(num));
                            const data = await res.json();
                            if(data.success) {
                                document.getElementById('codeBox').style.display = 'block';
                                document.getElementById('codeDisplay').innerText = data.code;
                                document.getElementById('btn').innerText = '🔄 Request New Code';
                                pollStatus();
                            } else {
                                alert(data.message || 'Error fetching code');
                                document.getElementById('btn').innerText = '⚡ Get 8-Digit Pairing Code';
                            }
                        } catch(e) {
                            alert('Connection error: ' + e.message);
                            document.getElementById('btn').innerText = '⚡ Get 8-Digit Pairing Code';
                        }
                    }

                    function pollStatus() {
                        const interval = setInterval(async () => {
                            try {
                                const res = await fetch('/api/status');
                                const data = await res.json();
                                if(data.connected) {
                                    clearInterval(interval);
                                    document.getElementById('codeBox').style.display = 'none';
                                    document.getElementById('successBox').style.display = 'block';
                                }
                            } catch(e){}
                        }, 2000);
                    }
                </script>
            </body>
            </html>
        `);
        return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
        <!DOCTYPE html>
        <html>
            <head>
                <title>Youplix WhatsApp Bot & VIP Stream Server</title>
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <style>
                    body { font-family: 'Segoe UI', Tahoma, sans-serif; text-align: center; padding: 60px 20px; background: #07090e; color: #f8fafc; margin: 0; }
                    .card { max-width: 580px; margin: auto; background: #0f172a; padding: 35px 25px; border-radius: 18px; border: 1px solid #1e293b; }
                    h1 { color: #38bdf8; margin-bottom: 8px; font-size: 24px; }
                    .badge { display: inline-block; padding: 6px 16px; border-radius: 9999px; background: rgba(34, 197, 94, 0.15); color: #22c55e; font-weight: bold; font-size: 14px; margin: 15px 0; border: 1px solid #22c55e; }
                    .vip-box { background: linear-gradient(135deg, #1e1b4b, #311042); border: 1px solid #f59e0b; border-radius: 12px; padding: 16px; margin: 20px 0; text-align: left; }
                    .vip-title { color: #fbbf24; font-weight: 800; font-size: 15px; margin-bottom: 6px; }
                    .vip-text { color: #fef08a; font-size: 13.5px; line-height: 1.5; margin: 0; }
                    p { color: #94a3b8; font-size: 14px; line-height: 1.6; }
                    .pair-btn { display: inline-block; margin-top: 15px; background: #38bdf8; color: #000; padding: 12px 24px; border-radius: 10px; text-decoration: none; font-weight: 800; }
                    .credit { font-size: 12px; color: #64748b; margin-top: 25px; border-top: 1px solid #1e293b; padding-top: 15px; }
                </style>
            </head>
            <body>
                <div class="card">
                    <h1>🍿 Youplix VIP Stream Server</h1>
                    <div class="badge">● Status: 24/7 Live & Online</div>
                    
                    <div class="vip-box">
                        <div class="vip-title">👑 VIP MEMBERSHIP AVAILABLE</div>
                        <div class="vip-text">Daily <strong>20 movies</strong> & <strong>3/4 Web Series / Seasons</strong> k liye rabta karein: <strong>03270321760</strong></div>
                    </div>

                    <p>Zero-Download Fast Video Streaming, Auto-Forwarding & VIP Member Engine Active!</p>
                    <a href="/pair" class="pair-btn">📱 Open Web Pairing Code Setup</a>
                    <div class="credit">Powered by <strong>Youplix Stream CDN</strong> | Created By Shobii</div>
                </div>
            </body>
        </html>
    `);
});

webServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        const fallbackPort = Number(PORT) + Math.floor(Math.random() * 100) + 1;
        console.warn(`⚠️ Port ${PORT} already in use! Automatically binding to port ${fallbackPort}...`);
        setTimeout(() => {
            try {
                webServer.listen(fallbackPort, () => {
                    console.log(`🌐 Stream & Web Pairing Server listening on fallback port ${fallbackPort}`);
                });
            } catch (e) {}
        }, 1000);
    } else {
        console.error('Web Server error:', err.message);
    }
});

webServer.listen(PORT, () => {
    console.log(`🌐 Stream & Web Pairing Server listening on port ${PORT}`);
    console.log(`👉 Web Pairing Link: http://localhost:${PORT}/pair`);
});

let groupCache = {};
const forwardedMessageIds = new Set();
const pendingAutoForwards = new Set();
let movieDeliveryQueue = Promise.resolve();

async function refreshGroupCache(sock) {
    try {
        const groups = await sock.groupFetchAllParticipating();
        groupCache = groups;
        return groups;
    } catch (err) {
        return groupCache;
    }
}

function resolveGroupJid(input) {
    if (!input) return null;
    let clean = input.trim();
    
    if ((clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))) {
        clean = clean.slice(1, -1).trim();
    }

    const formatted = formatJid(clean);
    if (formatted) return formatted;

    const exactMatch = Object.values(groupCache).find(g => 
        (g.subject || '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (exactMatch) return exactMatch.id;

    const matched = Object.values(groupCache).find(g => 
        (g.subject || '').toLowerCase().includes(clean.toLowerCase())
    );
    return matched ? matched.id : null;
}

async function isDailyForwardOwner(sock, key, configuredNumber) {
    if (key.fromMe) return true;
    const ownerPhone = String(configuredNumber || '').replace(/[^0-9]/g, '');
    if (!ownerPhone) return false;

    const matchesPhone = jid => typeof jid === 'string' &&
        jid.match(/^([0-9]+)(?::[0-9]+)?@s\.whatsapp\.net$/i)?.[1] === ownerPhone;
    const identities = [key.remoteJid, key.remoteJidAlt, key.participantPn];
    if (identities.some(matchesPhone)) return true;

    const lid = identities.find(jid => typeof jid === 'string' && jid.endsWith('@lid'));
    if (!lid) return false;
    try {
        const phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID(lid);
        return matchesPhone(phoneJid);
    } catch {
        return false;
    }
}

function recordGroupDelivery(group, id, target) {
    try { dailyForwardArchive.markDelivered(group, id, target); } catch (error) {
        console.warn('[FWD TODAY ARCHIVE]', error.code || error.message);
    }
}

function parseQuotedArgs(text) {
    const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
    const matches = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
        matches.push(match[1] || match[2] || match[0]);
    }
    return matches;
}

let welcomeMessageSentOnce = false;
let reconnectTimer = null;
let vipCheckInterval = null;
let activeSock = null;

// In-memory retry counter cache for Baileys Signal decryption retries (prevents PreKey/MAC session corruption)
function createRetryCounterCache(maxEntries = 1000) {
    const store = new Map();
    return {
        get(key) {
            return store.get(key);
        },
        set(key, value) {
            if (store.size >= maxEntries) {
                const oldestKey = store.keys().next().value;
                if (oldestKey !== undefined) store.delete(oldestKey);
            }
            store.set(key, value);
        },
        del(key) {
            store.delete(key);
        }
    };
}
const msgRetryCounterCache = createRetryCounterCache();

// Shared throttled WhatsApp progress card updater (edits at most once per 12s to prevent WA rate-limit unlinks)
function createThrottledProgressEditor(sock, from, getMsgKey, title, quality = null, opts = {}) {
    let lastEditMs = 0;
    let lastLoggedPercent = -1;
    let lastSentText = '';
    return async (prog) => {
        if (opts.logAria2 && typeof prog?.percent === 'number') {
            const pctFloor = Math.floor(prog.percent);
            if (pctFloor !== lastLoggedPercent) {
                lastLoggedPercent = pctFloor;
                console.log(`📥 [ARIA2 ${title}]: ${prog.percent.toFixed(1)}% | ${prog.speed} | Peers: ${prog.peers || '16'}`);
            }
        }
        const key = typeof getMsgKey === 'function' ? getMsgKey() : getMsgKey;
        const now = Date.now();
        if (!key || !isConnectedOpen || now - lastEditMs < 12000) return;

        const cardText = createProgressCard(title, quality || prog?.quality, prog);
        if (cardText === lastSentText) return;

        lastEditMs = now;
        lastSentText = cardText;
        try {
            await sock.sendMessage(from, { text: cardText, edit: key });
        } catch (editErr) {
            console.error('[PROGRESS EDIT WARN]:', editErr.message);
        }
    };
}

// Per-instance serialized forwarding queue with human-like pacing (prevents burst spam unlinks)
let forwardQueueChain = Promise.resolve();
function enqueueForward(taskFn) {
    forwardQueueChain = forwardQueueChain.then(taskFn).catch(() => {});
    return forwardQueueChain;
}

function scheduleReconnect(delayMs = 3000) {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
    }
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startBot();
    }, delayMs);
}

async function startBot() {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (activeSock) {
        try { activeSock.ev.removeAllListeners(); } catch (e) {}
        try { activeSock.end(); } catch (e) {}
        activeSock = null;
    }

    await restoreSessionFromId();

    // Isolated WhatsApp Session Auth
    // Main bot: ./sessions/main/
    // Client bot: ./sessions/auth/
    const authDir = botEnv.sessionDir;
    if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
    }
    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    let waVersion;
    try {
        const waLatest = await fetchLatestWaWebVersion({});
        if (waLatest?.version) {
            waVersion = waLatest.version;
            logger.info(`🌐 [${botEnv.botName}] Using live WA Web version: ${waVersion.join('.')}`);
        }
    } catch (waErr) {
        logger.warn(`⚠️ [${botEnv.botName}] Live WA Web version fetch failed: ${waErr.message}`);
    }
    if (!waVersion) {
        try {
            const latest = await fetchLatestBaileysVersion();
            waVersion = latest?.version;
            if (waVersion) logger.info(`🌐 [${botEnv.botName}] Using Baileys fallback version: ${waVersion.join('.')}`);
        } catch (vErr) {
            logger.warn(`⚠️ [${botEnv.botName}] Could not fetch latest WA Web version, using bundled default: ${vErr.message}`);
        }
    }

    const sock = makeWASocket({
        ...(waVersion ? { version: waVersion } : {}),
        logger: pino({ level: 'silent' }),
        auth: state,
        browser: Browsers.ubuntu('Chrome'),
        msgRetryCounterCache,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        keepAliveIntervalMs: 30000,
        connectTimeoutMs: 120000,
        defaultQueryTimeoutMs: 120000,
        mediaUploadTimeoutMs: 1200000, // 20 minutes for massive 1GB - 2GB document uploads!
        emitOwnEvents: true,
        fireInitQueries: true
    });

    activeSock = sock;
    globalSock = sock;
    sock.ev.on('creds.update', saveCreds);

    let pairingCodeRequested = false;
    const pairingPhone = config.pairingNumber || process.env.PAIRING_NUMBER;

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            latestQrBase64 = qr;
            if (pairingPhone && !state.creds.registered && !pairingCodeRequested) {
                pairingCodeRequested = true;
                setTimeout(async () => {
                    try {
                        let cleanNumber = pairingPhone.replace(/[^0-9]/g, '');
                        if (cleanNumber.startsWith('00')) cleanNumber = cleanNumber.slice(2);
                        if (cleanNumber.startsWith('03')) cleanNumber = '92' + cleanNumber.slice(1);
                        if (cleanNumber.startsWith('0')) cleanNumber = '92' + cleanNumber.slice(1);

                        console.log(`⏳ [${botEnv.botName}] Requesting live pairing code for ${cleanNumber}...`);
                        const code = await sock.requestPairingCode(cleanNumber);
                        const formattedCode = code?.match(/.{1,4}/g)?.join('-') || code;

                        // Write pairing code to instance directory for Main Bot / WhatsApp delivery
                        const pairFilePathJson = path.join(botEnv.rootDir, 'pairing_code.json');
                        const pairFilePathTxt = path.join(botEnv.rootDir, 'pairing_code.txt');
                        fs.writeFileSync(pairFilePathJson, JSON.stringify({
                            code: formattedCode,
                            rawCode: code,
                            phone: cleanNumber,
                            botName: botEnv.botName,
                            createdAt: Date.now()
                        }), 'utf8');
                        fs.writeFileSync(pairFilePathTxt, formattedCode, 'utf8');

                        console.log('\n=============================================');
                        console.log(`👑 [${botEnv.botName}] WHATSAPP 8-DIGIT PAIRING CODE (ACTIVE):`);
                        console.log(`\n      👉   ${formattedCode}   👈\n`);
                        console.log('=============================================');
                        console.log('👉 Mobile WhatsApp open karein > Linked Devices');
                        console.log('👉 "Link with phone number instead" par tap karein');
                        console.log(`👉 Yeh code enter karein: ${formattedCode}`);
                        console.log('=============================================\n');
                    } catch (pErr) {
                        console.error(`[${botEnv.botName}] Pairing code generation error:`, pErr.message);
                        console.log(`📌 [${botEnv.botName}] Fallback QR CODE:`);
                        qrcode.generate(qr, { small: true });
                    }
                }, 4500);
            } else if (!pairingPhone) {
                console.log('\n=============================================');
                console.log(`📌 [${botEnv.botName}] SCAN THIS QR CODE WITH WHATSAPP:`);
                qrcode.generate(qr, { small: true });
                console.log('💡 Tip: Web se link karne ke liye: http://localhost:' + PORT + '/pair');
                console.log('=============================================\n');

                try {
                    QRCodeImage.toFile(path.join(botEnv.rootDir, 'qr.png'), qr, { width: 400 }, () => {});
                } catch (e) {}
            }
        }

        if (connection === 'close') {
            isConnectedOpen = false;
            const errObj = lastDisconnect?.error;
            const statusCode = errObj?.output?.statusCode;
            const errMsg = errObj?.message || 'Unknown reason';
            const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
            const isBadSession = statusCode === DisconnectReason.multideviceMismatch || statusCode === 411;

            if (isLoggedOut || isBadSession) {
                logger.warn(`❌ [SESSION RESET ${botEnv.botName}]: Status ${statusCode} (${errMsg}). Clearing session folder & restarting fresh pairing/QR...`);
                try {
                    fs.rmSync(authDir, { recursive: true, force: true });
                    fs.mkdirSync(authDir, { recursive: true });
                } catch (e) {}
                scheduleReconnect(3000);
            } else if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440) {
                logger.warn(`⚠️ [CONFLICT ${botEnv.botName}]: Connection replaced by another active session (440). Retrying in 15 seconds...`);
                scheduleReconnect(15000);
            } else {
                logger.info(`🔄 [AUTO-RECONNECT ${botEnv.botName}]: Disconnected (code=${statusCode || 'N/A'}, reason=${errMsg}). Reconnecting in 3 seconds...`);
                scheduleReconnect(3000);
            }
        } else if (connection === 'open') {
            isConnectedOpen = true;
            const myNumber = sock.user?.id ? sock.user.id.split(':')[0] : null;
            const myJid = myNumber ? formatJid(myNumber) : null;
            const ownerJid = config.ownerNumber ? formatJid(config.ownerNumber) : myJid;

            console.log('\n=============================================');
            console.log(`✅ WhatsApp Bot (${config.groupName}) Successfully Connected!`);
            console.log(`🛠️ Bot Created By : Shobii`);
            console.log(`👑 Owner Contact  : ${config.ownerNumber || '03270321760'}`);
            console.log(`📡 Default Source : ${config.sourceGroup || 'NOT SET'}`);
            console.log(`🎯 Default Target : ${config.targetGroup || 'NOT SET'}`);
            console.log(`🔀 Active Routes  : ${config.routes.length} Source-Target pair(s)`);
            console.log(`🍿 Movie Archive  : ${moviesLibrary.length} movies indexed in library`);
            console.log(`👑 VIP System     : ${getAllVipMembers().length} registered subscribers`);
            console.log(`🛡️ Blocked Items  : ${config.blockedList.length} words/links blocked`);
            console.log(`🛡️ Ad-Filter      : Clean Captioning & Youplix Branding Active ✅`);
            console.log(`🚀 Auto-Forwarding & High-Speed Stream Ready!`);
            console.log('=============================================\n');

            await refreshGroupCache(sock);
            checkVipExpirations(sock, ownerJid);

            if (vipCheckInterval) clearInterval(vipCheckInterval);
            vipCheckInterval = setInterval(() => {
                checkVipExpirations(sock, ownerJid);
            }, 30 * 60 * 1000);

            try {
                if (!welcomeMessageSentOnce && !config.welcomeSent) {
                    welcomeMessageSentOnce = true;
                    config.welcomeSent = true;
                    saveConfig();
                    const welcomeText = 
`👑 *YOUPLIX WHATSAPP BOT CONNECTED!* 👑

✨ *Welcome to Youplix Multi-Tool & Auto-Forward Bot!*
🛠️ *Bot Created By:* Shobii
⚡ *Status:* 24/7 Live & Active

📋 *Quick Commands:*
* \`.menu\` ➔ View all bot features
* \`.session\` ➔ Export your Session ID for other RDPs / servers
* \`.dlmovie <name/link>\` ➔ Direct Vegamovies / SSRMovies search & download
* \`.getmovie <name>\` ➔ Instant Movie Delivery in Chat
* \`.stream\` ➔ Reply to any video to get instant VLC / MX Player stream link
* \`.addvip <num> <days>\` ➔ Add VIP subscriber with auto 2-day expiry reminders
* \`.vips\` ➔ View all VIP subscribers and remaining days
* \`.addroute "Source" "Target"\` ➔ Link groups by name

🍿 *Daily 20 movies & 3/4 seasons delivery active with Youplix!*`;

                    if (ownerJid) {
                        try { await sock.sendMessage(ownerJid, { text: welcomeText }); } catch (e) {}
                    }
                    if (myJid && myJid !== ownerJid) {
                        try { await sock.sendMessage(myJid, { text: welcomeText }); } catch (e) {}
                    }
                }
            } catch (wErr) {}
        }
    });

    function getLiveSock() {
        return new Proxy({}, {
            get(_, prop) {
                const target = globalSock || sock;
                const val = target[prop];
                return typeof val === 'function' ? val.bind(target) : val;
            }
        });
    }

    async function handleIncomingMessage(msg, upsertType) {
        const sock = getLiveSock();
        try {
            if (!msg.message) return;

            const from = msg.key.remoteJid;
            if (!from || from === 'status@broadcast') return;
            const isGroup = from.endsWith('@g.us');

            const text = (
                msg.message?.conversation ||
                msg.message?.extendedTextMessage?.text ||
                msg.message?.imageMessage?.caption ||
                msg.message?.videoMessage?.caption ||
                msg.message?.documentMessage?.caption ||
                ''
            ).trim();

            const prefix = config.prefix || '.';
            const isPrefixed = text.startsWith(prefix);
            const isSlash = text.startsWith('/');
            const isCommand = isPrefixed || isSlash;
            const usedPrefix = isPrefixed ? prefix : (isSlash ? '/' : '');
            const rawTokens = parseQuotedArgs(text);
            const cmd = (isCommand && rawTokens[0]) ? rawTokens[0].slice(usedPrefix.length).toLowerCase() : '';
            const args = isCommand ? rawTokens.slice(1) : rawTokens;
            const query = isCommand ? text.slice(usedPrefix.length + (rawTokens[0] ? rawTokens[0].length - usedPrefix.length : 0)).trim() : text;

            if (isCommand && cmd) {
                console.log(`📩 [CMD ${botEnv.botName}]: ${usedPrefix}${cmd} from ${from}`);
            }

            if (isCommand && (cmd === 'ping' || cmd === 'speed')) {
                await sock.sendMessage(from, { text: `🏓 *Pong!*\n👑 *Bot:* Youplix VIP Engine (${botEnv.botName})` });
                return;
            }

            const contextInfo = msg.message?.extendedTextMessage?.contextInfo ||
                                msg.message?.imageMessage?.contextInfo ||
                                msg.message?.videoMessage?.contextInfo ||
                                msg.message?.documentMessage?.contextInfo;

            const isQuoted = !!contextInfo?.quotedMessage;
            const quotedText = contextInfo?.quotedMessage?.conversation ||
                               contextInfo?.quotedMessage?.extendedTextMessage?.text ||
                               contextInfo?.quotedMessage?.imageMessage?.caption ||
                               contextInfo?.quotedMessage?.videoMessage?.caption || '';

            const sender = msg.key.participant || msg.key.remoteJid;
            const senderAlt = msg.key.participantPn || msg.key.remoteJidAlt || sender;
            const senderPhone = (senderAlt || '').split('@')[0].replace(/[^0-9]/g, '');

            // ==================== INTERACTIVE WHATSAPP QUALITY & SERIES FLOW ====================
            const activeSeriesSession = getUserSession(sender);
            if (activeSeriesSession && activeSeriesSession.type === 'series_flow') {
                const trimmedText = (text || '').trim();
                const lowerText = trimmedText.toLowerCase();

                // STEP 1: Season Selection
                if (activeSeriesSession.step === 'season_select') {
                    // Check if Full Series ZIP was requested (0 or zip)
                    if (trimmedText === '0' || lowerText === 'zip' || lowerText === 'all') {
                        clearUserSession(sender);
                        const waitMsg = await sock.sendMessage(from, { text: `📦 *Searching Full Series Archive (.zip) for "${activeSeriesSession.metadata.title}"...*` }, { quoted: msg });
                        const streamRes = await fetchTorrentioStreams(activeSeriesSession.metadata.imdbId, 'series', 1, 1);
                        if (!streamRes.success || streamRes.streams.length === 0) {
                            await sock.sendMessage(from, { text: `❌ Full series archive nahi mila. Kripya season number select karein.` }, { quoted: msg });
                            return;
                        }

                        const qualityCard = createMovieQualityCard({
                            title: `${activeSeriesSession.metadata.title} (Full Series Archive)`,
                            year: activeSeriesSession.metadata.year,
                            rating: activeSeriesSession.metadata.rating
                        }, streamRes.streams);

                        let qKey = waitMsg?.key;
                        try {
                            await sock.sendMessage(from, { text: qualityCard, edit: qKey });
                        } catch (e) {
                            const sent = await sock.sendMessage(from, { text: qualityCard }, { quoted: msg });
                            qKey = sent?.key;
                        }

                        saveUserSession(sender, {
                            type: 'movie',
                            metadata: activeSeriesSession.metadata,
                            isSeries: true,
                            streams: streamRes.streams,
                            title: `${activeSeriesSession.metadata.title}_Full_Series`,
                            menuMsgKey: qKey
                        });
                        return;
                    }

                    const chosenSeason = parseInt(trimmedText, 10);
                    if (!isNaN(chosenSeason) && activeSeriesSession.seasonsMap && activeSeriesSession.seasonsMap[chosenSeason]) {
                        const episodes = activeSeriesSession.seasonsMap[chosenSeason];
                        const epCard = createEpisodeSelectionCard(activeSeriesSession.metadata, chosenSeason, episodes, 1, 8);
                        
                        let menuKey = activeSeriesSession.menuMsgKey;
                        try {
                            await sock.sendMessage(from, { text: epCard, edit: menuKey });
                        } catch (e) {
                            const sent = await sock.sendMessage(from, { text: epCard }, { quoted: msg });
                            menuKey = sent?.key;
                        }

                        saveUserSession(sender, {
                            type: 'series_flow',
                            step: 'episode_select',
                            metadata: activeSeriesSession.metadata,
                            season: chosenSeason,
                            episodes,
                            page: 1,
                            menuMsgKey: menuKey
                        });
                        return;
                    }
                }

                // STEP 2: Episode Selection (with N/P pagination and ZIP download)
                if (activeSeriesSession.step === 'episode_select') {
                    const totalPages = Math.ceil(activeSeriesSession.episodes.length / 8) || 1;
                    let currentPage = activeSeriesSession.page || 1;

                    // Next Page
                    if (lowerText === 'n' || lowerText === 'next' || lowerText === '>') {
                        if (currentPage < totalPages) {
                            currentPage++;
                            const nextCard = createEpisodeSelectionCard(activeSeriesSession.metadata, activeSeriesSession.season, activeSeriesSession.episodes, currentPage, 8);
                            try {
                                await sock.sendMessage(from, { text: nextCard, edit: activeSeriesSession.menuMsgKey });
                            } catch (e) {
                                await sock.sendMessage(from, { text: nextCard }, { quoted: msg });
                            }
                            activeSeriesSession.page = currentPage;
                            saveUserSession(sender, activeSeriesSession);
                            return;
                        }
                    }

                    // Previous Page
                    if (lowerText === 'p' || lowerText === 'prev' || lowerText === 'previous' || lowerText === '<') {
                        if (currentPage > 1) {
                            currentPage--;
                            const prevCard = createEpisodeSelectionCard(activeSeriesSession.metadata, activeSeriesSession.season, activeSeriesSession.episodes, currentPage, 8);
                            try {
                                await sock.sendMessage(from, { text: prevCard, edit: activeSeriesSession.menuMsgKey });
                            } catch (e) {
                                await sock.sendMessage(from, { text: prevCard }, { quoted: msg });
                            }
                            activeSeriesSession.page = currentPage;
                            saveUserSession(sender, activeSeriesSession);
                            return;
                        }
                    }

                    // Download Full Season Zip (0 or ZIP)
                    if (trimmedText === '0' || lowerText === 'zip' || lowerText === 'all') {
                        clearUserSession(sender);
                        const waitMsg = await sock.sendMessage(from, { text: `📦 *Searching Full Season ${activeSeriesSession.season} Archive (.zip) for "${activeSeriesSession.metadata.title}"...*` }, { quoted: msg });
                        let streamRes = await fetchTorrentioStreams(activeSeriesSession.metadata.imdbId, 'series', activeSeriesSession.season, 1);
                        
                        let sortedStreams = [];
                        if (streamRes.success && Array.isArray(streamRes.streams) && streamRes.streams.length > 0) {
                            // Sort season packs and largest size to the top so user gets the whole season archive
                            sortedStreams = [...streamRes.streams].sort((a, b) => {
                                const aText = ((a.rawTitle || '') + ' ' + (a.name || '')).toLowerCase();
                                const bText = ((b.rawTitle || '') + ' ' + (b.name || '')).toLowerCase();
                                const aIsPack = /complete|all\s*\d+|pack|season\s*\d+/i.test(aText);
                                const bIsPack = /complete|all\s*\d+|pack|season\s*\d+/i.test(bText);
                                if (aIsPack && !bIsPack) return -1;
                                if (!aIsPack && bIsPack) return 1;
                                return (b.seeds || 0) - (a.seeds || 0);
                            });
                        }

                        if (sortedStreams.length === 0) {
                            // Fallback to high-speed web scraper for full season
                            try {
                                const webDl = await downloadMovieWebFile(`${activeSeriesSession.metadata.title} Season ${activeSeriesSession.season}`);
                                if (webDl && webDl.success) {
                                    if (waitMsg?.key) { try { await sock.sendMessage(from, { delete: waitMsg.key }); } catch (e) {} }
                                    const parts = (webDl.parts && webDl.parts.length > 0) ? webDl.parts : [webDl.filePath];
                                    for (const p of parts) {
                                        if (p && fs.existsSync(p)) {
                                            await sock.sendMessage(from, {
                                                document: { url: p },
                                                mimetype: webDl.mimetype || 'video/x-matroska',
                                                fileName: path.basename(p)
                                            }, { quoted: msg });
                                            await delay(2000);
                                        }
                                    }
                                    return;
                                }
                            } catch (fbE) {}

                            await sock.sendMessage(from, { text: `❌ Season ${activeSeriesSession.season} archive nahi mila. Kripya individual episode select karein.` }, { quoted: msg });
                            return;
                        }

                        const qualityCard = createMovieQualityCard({
                            title: `${activeSeriesSession.metadata.title} Season ${activeSeriesSession.season} (Full Archive)`,
                            year: activeSeriesSession.metadata.year,
                            rating: activeSeriesSession.metadata.rating
                        }, sortedStreams);

                        let qKey = waitMsg?.key;
                        try {
                            await sock.sendMessage(from, { text: qualityCard, edit: qKey });
                        } catch (e) {
                            const sent = await sock.sendMessage(from, { text: qualityCard }, { quoted: msg });
                            qKey = sent?.key;
                        }

                        saveUserSession(sender, {
                            type: 'movie',
                            metadata: activeSeriesSession.metadata,
                            isSeries: true,
                            streams: sortedStreams,
                            title: `${activeSeriesSession.metadata.title}_Season_${activeSeriesSession.season}`,
                            menuMsgKey: qKey
                        });
                        return;
                    }

                    // User selected specific episode number
                    const chosenEpNum = parseInt(trimmedText, 10);
                    if (!isNaN(chosenEpNum) && chosenEpNum > 0) {
                        clearUserSession(sender);
                        const waitMsg = await sock.sendMessage(from, { text: `🔍 *Finding download sources for Season ${activeSeriesSession.season} Episode ${chosenEpNum}...*` }, { quoted: msg });
                        const streamRes = await searchCinemaSources(activeSeriesSession.metadata.imdbId, 'series', activeSeriesSession.season, chosenEpNum, activeSeriesSession.metadata);

                        if (!streamRes.success || streamRes.streams.length === 0) {
                            await sock.sendMessage(from, { text: `❌ Season ${activeSeriesSession.season} Episode ${chosenEpNum} ke streams nahi mile. Kripya doosra episode select karein.` }, { quoted: msg });
                            return;
                        }

                        const qualityCard = createMovieQualityCard({
                            title: `${activeSeriesSession.metadata.title} S0${activeSeriesSession.season}E0${chosenEpNum}`,
                            year: activeSeriesSession.metadata.year,
                            rating: activeSeriesSession.metadata.rating
                        }, streamRes.streams);

                        let qKey = waitMsg?.key;
                        try {
                            await sock.sendMessage(from, { text: qualityCard, edit: qKey });
                        } catch (e) {
                            const sent = await sock.sendMessage(from, { text: qualityCard }, { quoted: msg });
                            qKey = sent?.key;
                        }

                        saveUserSession(sender, {
                            type: 'movie',
                            metadata: activeSeriesSession.metadata,
                            isSeries: true,
                            streams: streamRes.streams,
                            title: `${activeSeriesSession.metadata.title}_S${activeSeriesSession.season}E${chosenEpNum}`,
                            menuMsgKey: qKey
                        });
                        return;
                    }
                }
            }

            // ==================== INTERACTIVE WHATSAPP QUALITY SELECTION ====================
            const selection = checkUserSelection(sender, text);
            if (selection) {
                const { session, stream, item } = selection;

                // Handle Interactive Movie / Series Source Selection (10StarHD, HDHub4u, KatMovieHD, VegaMovies, Bolly4u, etc.)
                if (session.type === 'source_select') {
                    const chosenSource = selection.source || (session.sources && session.sources[selection.index - 1]);
                    const movieName = session.movieName;
                    const siteParam = chosenSource?.id || '10starhd';

                    let progressMsgKey = session.menuMsgKey;
                    const initialText = `🔍 *Fetching "${movieName}" from ${chosenSource?.name || 'High-Speed Cloud'}...*\n⏳ _Please wait 10-20 seconds..._`;
                    if (progressMsgKey) {
                        try {
                            await sock.sendMessage(from, { text: initialText, edit: progressMsgKey });
                        } catch (e) {
                            const p = await sock.sendMessage(from, { text: initialText }, { quoted: msg });
                            progressMsgKey = p?.key;
                        }
                    } else {
                        const p = await sock.sendMessage(from, { text: initialText }, { quoted: msg });
                        progressMsgKey = p?.key;
                    }

                    const onProgress = createThrottledProgressEditor(sock, from, () => progressMsgKey, movieName);

                    const dlResult = await downloadMovieWebFile(chosenSource?.url || movieName, siteParam, onProgress);

                    if (!dlResult.success) {
                        await sock.sendMessage(from, { text: dlResult.message || `❌ "${movieName}" on ${chosenSource?.name || siteParam} nahi mili.` }, { quoted: msg });
                        return;
                    }

                    if (dlResult.isLinkOnly) {
                        const isFooterOff = !config.customFooter || ['off', 'none', 'clean', 'false', '0'].includes(String(config.customFooter).trim().toLowerCase());
                        let movieMsg = `🎬 *${dlResult.fileName}*\n📦 *Size:* ${dlResult.sizeFormatted}\n\n⚡ *High-Speed Direct Download:*\n${dlResult.downloadUrl}`;
                        if (dlResult.sizeBytes > 2000 * 1024 * 1024) {
                            movieMsg += `\n\n💡 _Note: Ye file WhatsApp limit (2 GB) se bari hai (${dlResult.sizeFormatted}), is liye direct high-speed link diya gaya hai (1 click me download ho jayegi)!_`;
                        }
                        await sock.sendMessage(from, { text: movieMsg }, { quoted: msg });
                    } else if (dlResult.filePath || (dlResult.parts && dlResult.parts.length > 0)) {
                        try {
                            const { splitLargeFile } = require('./lib/cinema_downloader');
                            const fileParts = (dlResult.parts && dlResult.parts.length > 0)
                                ? dlResult.parts
                                : splitLargeFile(dlResult.filePath, 1950 * 1024 * 1024);

                            if (progressMsgKey) {
                                try {
                                    const { createUploadingCard } = require('./lib/kumail_ui');
                                    const uploadingCard = createUploadingCard(dlResult.fileName || movieName, dlResult.sizeFormatted);
                                    await sock.sendMessage(from, {
                                        text: uploadingCard,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }

                            for (let pIdx = 0; pIdx < fileParts.length; pIdx++) {
                                const currentPart = fileParts[pIdx];
                                const partName = path.basename(currentPart);

                                await sock.sendMessage(from, {
                                    document: { url: currentPart },
                                    mimetype: dlResult.mimetype || 'video/x-matroska',
                                    fileName: partName
                                }, { quoted: msg });
                                await delay(2000);
                            }

                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, { delete: progressMsgKey });
                                } catch (delErr) {}
                            }
                        } catch (sendErr) {
                            console.error('[SOURCE SELECT SEND ERROR]:', sendErr.message);
                            await sock.sendMessage(from, { text: `❌ Document file send karne me masla aaya: ${sendErr.message}` }, { quoted: msg });
                        } finally {
                            if (dlResult.jobDir) {
                                try { fs.rmSync(dlResult.jobDir, { recursive: true, force: true }); } catch (e) {}
                            }
                        }
                    }
                    return;
                }

                // Handle 18+ Adult Video / Web Series Selection
                if (session.type === 'adult') {
                    const targetItem = item || stream;
                    const cleanTitle = (targetItem.title || 'Adult_Video').replace(/[^a-zA-Z0-9.\-_ ]/g, '').trim().slice(0, 60);
                    const jobDir = path.join(botEnv.tempDir, `aria2_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);
                    let progressMsgKey = session.menuMsgKey;

                    const initialText = createProgressCard(cleanTitle, targetItem.quality || '1080p', {
                        percent: 0,
                        slider: '░░░░░░░░░░░░',
                        speed: 'Resolving stream...',
                        eta: 'Calculating...',
                        downloaded: '0 MB',
                        total: 'Resolving...'
                    });

                    if (progressMsgKey) {
                        try {
                            await sock.sendMessage(from, { text: initialText, edit: progressMsgKey });
                        } catch (e) {
                            const p = await sock.sendMessage(from, { text: initialText });
                            progressMsgKey = p?.key;
                        }
                    } else {
                        const p = await sock.sendMessage(from, { text: initialText });
                        progressMsgKey = p?.key;
                    }

                    try {
                        const onProgress = createThrottledProgressEditor(sock, from, () => progressMsgKey, cleanTitle, targetItem.quality || '1080p');

                        const result = await downloadAdultVideo(targetItem.url, jobDir, onProgress);
                        if (result?.filePath && fs.existsSync(result.filePath) && fs.statSync(result.filePath).size >= 500 * 1024) {
                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, {
                                        text: `⚡ *Download Complete!* Uploading video document to WhatsApp...`,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }

                            const parts = splitLargeFile(result.filePath);
                            for (let i = 0; i < parts.length; i++) {
                                const partPath = parts[i];
                                const partLabel = parts.length > 1 ? ` (Part ${i + 1}/${parts.length})` : '';

                                await sock.sendMessage(from, {
                                    document: { url: partPath },
                                    mimetype: 'video/mp4',
                                    fileName: `${cleanTitle}${partLabel}.mp4`
                                });
                            }

                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, {
                                        text: `✅ *${cleanTitle}* delivered! 🍿`,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }
                        } else {
                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, {
                                        text: `❌ Video download fail ho gaya ya stream unavailable hai.\n💡 _Kripya doosra video number ya direct link try karein._`,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            } else {
                                await sock.sendMessage(from, { text: `❌ Video download fail ho gaya ya stream unavailable hai.` });
                            }
                        }
                    } catch (err) {
                        console.error('[ADULT DL ERROR]:', err.message);
                        const cleanErrMsg = err.message.replace(/^(Download error:\s*)+/i, '').trim();
                        await sock.sendMessage(from, { text: `❌ Download error: ${cleanErrMsg}\n💡 _Kripya list se doosra video number select karein ya direct link bhejein._` });
                    } finally {
                        cleanupJobDir(jobDir);
                    }
                    return;
                }

                // Regular Movie / Series Selection
                const cleanTitle = (session.title || session.metadata?.title || 'Movie').replace(/[^a-zA-Z0-9.\-_ ]/g, '').trim();
                const jobDir = path.join(botEnv.tempDir, `aria2_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);

                let progressMsgKey = session.menuMsgKey;

                const initialText = createProgressCard(cleanTitle, stream.quality, {
                    percent: 0,
                    slider: '░░░░░░░░░░░░',
                    speed: 'Connecting to 16 threads...',
                    eta: 'Calculating...',
                    downloaded: '0 MB',
                    total: stream.size || 'Unknown'
                });

                // In-place edit the menu card directly into the live progress card (ZERO deletions, ZERO "You deleted this message" placeholders!)
                if (progressMsgKey) {
                    try {
                        await sock.sendMessage(from, { text: initialText, edit: progressMsgKey });
                    } catch (e) {
                        const p = await sock.sendMessage(from, { text: initialText });
                        progressMsgKey = p?.key;
                    }
                } else {
                    const p = await sock.sendMessage(from, { text: initialText });
                    progressMsgKey = p?.key;
                }

                const previousDelivery = movieDeliveryQueue;
                let finishDelivery;
                movieDeliveryQueue = new Promise(resolve => { finishDelivery = resolve; });
                await previousDelivery;
                try {
                    const onProgress = createThrottledProgressEditor(sock, from, () => progressMsgKey, cleanTitle, stream.quality, { logAria2: true });

                    const isSeriesTorrent = session.isSeries === true || session.type === 'series_flow' ||
                        ['series', 'tv'].includes(session.metadata?.type);
                    const input = stream.prowlarrRelease ? await resolveProwlarrDownload(stream, jobDir) : stream.downloadUrl;
                    const kind = isSeriesTorrent ? (stream.prowlarrRelease ? 'single-episode' : 'series') : 'movie';
                    const result = await downloadWithAria2(input, jobDir, onProgress, kind, stream.fileIdx);

                    if (result?.filePath && fs.existsSync(result.filePath)) {
                        // Check if multiple episodes were extracted (e.g. from season .zip or multi-file season pack)
                        const allVideos = result.selectedFile ? [] : findAllDownloadedVideos(jobDir);
                        const mediaList = allVideos.length > 0 ? allVideos : [{ path: result.filePath, name: `${cleanTitle}_${stream.quality}` }];

                        console.log(`📦 [DELIVERY PREP]: Found ${mediaList.length} media item(s) to upload for "${cleanTitle}".`);

                        for (let epIdx = 0; epIdx < mediaList.length; epIdx++) {
                            const mediaItem = mediaList[epIdx];
                            const epName = mediaList.length > 1 ? path.parse(mediaItem.name).name : `${cleanTitle}_${stream.quality}`;
                            const itemStat = fs.existsSync(mediaItem.path) ? fs.statSync(mediaItem.path) : null;
                            const itemSizeBytes = itemStat ? itemStat.size : 0;
                            const itemSizeFormatted = itemSizeBytes > 0 ? formatBytes(itemSizeBytes) : '';

                            if (progressMsgKey) {
                                try {
                                    const uploadText = mediaList.length > 1
                                        ? `📤 *Uploading Episode ${epIdx + 1} of ${mediaList.length}:*\n🎬 *${epName}* ${itemSizeFormatted ? `(${itemSizeFormatted})` : ''}\n⏳ _Sending full-quality document to WhatsApp..._`
                                        : `📤 *Uploading Movie to WhatsApp:*\n🎬 *${epName}* ${itemSizeFormatted ? `(${itemSizeFormatted})` : ''}\n⏳ _Sending full-quality document..._`;
                                    await sock.sendMessage(from, {
                                        text: uploadText,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }

                            const audioCaption = stream.sourceName ? await documentAudioLabel(mediaItem.path) : '';
                            const parts = splitLargeFile(mediaItem.path, 1950 * 1024 * 1024);

                            for (let i = 0; i < parts.length; i++) {
                                const partPath = parts[i];
                                const partLabel = parts.length > 1 ? ` (Part ${i + 1}/${parts.length})` : '';
                                const realExt = (path.extname(partPath) || path.extname(mediaItem.path) || '.mkv').toLowerCase();

                                let correctMime = 'video/x-matroska';
                                if (realExt === '.mp4') correctMime = 'video/mp4';
                                else if (realExt === '.webm') correctMime = 'video/webm';
                                else if (realExt === '.zip') correctMime = 'application/zip';
                                else if (realExt === '.avi') correctMime = 'video/x-msvideo';

                                try {
                                    await sock.sendMessage(from, {
                                        document: { url: partPath },
                                        mimetype: correctMime,
                                        fileName: `${epName}${partLabel}${realExt}`,
                                        ...(audioCaption ? { caption: audioCaption } : {})
                                    }, { quoted: msg });
                                    console.log(`✅ [MEDIA DELIVERED]: ${epName}${partLabel}${realExt}`);
                                } catch (sendErr) {
                                    console.error(`[MEDIA DELIVERY ERROR ${epName}]:`, sendErr.message);
                                    await sock.sendMessage(from, { text: `⚠️ *${epName}* bhejte waqt masla aaya: ${sendErr.message}` }, { quoted: msg });
                                }

                                await delay(2500);
                            }
                        }

                        // Auto-delete progress card after delivery so chat stays completely clean
                        if (progressMsgKey) {
                            try {
                                await sock.sendMessage(from, { delete: progressMsgKey });
                            } catch (e) {}
                        }
                    } else {
                        await sock.sendMessage(from, { text: `❌ Download failed or file was empty.` }, { quoted: msg });
                    }
                } catch (err) {
                    console.error('Torrent download error:', err.message);
                    if (stream.fileIdx != null || stream.prowlarrRelease) {
                        const reason = stream.prowlarrRelease && err.isAxiosError ? (err.code || 'Prowlarr request failed') : err.message;
                        await sock.sendMessage(from, { text: `Selected release download failed: ${reason}` }, { quoted: msg });
                        return;
                    }
                    try {
                        if (progressMsgKey) {
                            await sock.sendMessage(from, {
                                text: `⚡ *Torrent seeds timed out.* Switching to *10StarHD / Vegamovies High-Speed CDN*...\n⏳ _Please wait 10-20 seconds..._`,
                                edit: progressMsgKey
                            });
                        }
                        const webFallback = await downloadMovieWebFile(cleanTitle);
                        if (webFallback && webFallback.success && webFallback.filePath) {
                            if (progressMsgKey) {
                                try { await sock.sendMessage(from, { delete: progressMsgKey }); } catch (e) {}
                            }
                            await sock.sendMessage(from, {
                                document: { url: webFallback.filePath },
                                mimetype: webFallback.mimetype,
                                fileName: webFallback.fileName
                            }, { quoted: msg });
                            console.log(`✅ [FALLBACK MOVIE DELIVERED]: ${webFallback.fileName}`);
                            return;
                        }
                    } catch (fbErr) {}

                    await sock.sendMessage(from, { text: `❌ Download Error: ${err.message}\n💡 _Tip: Try direct web command: \`.10starhd ${cleanTitle}\`_` }, { quoted: msg });
                } finally {
                    try {
                        cleanupJobDir(jobDir);
                    } finally {
                        finishDelivery();
                    }
                }
                return;
            }

            const cleanSenderPhone = senderPhone;
            const isOwner = msg.key.fromMe ||
                            (config.ownerNumber && (
                                cleanSenderPhone === config.ownerNumber.replace(/[^0-9]/g, '') ||
                                (cleanSenderPhone.length >= 10 && config.ownerNumber.replace(/[^0-9]/g, '').slice(-10) === cleanSenderPhone.slice(-10))
                            )) ||
                            cleanSenderPhone.slice(-10) === '7743236156';

            // ==================== INTERACTIVE MULTI-PAGE MENU NAVIGATION ====================
            const menuAction = handleMenuNavigation(sender, from, text, isOwner, config);
            if (menuAction) {
                if (menuAction.editKey && !menuAction.isError) {
                    try {
                        await sock.sendMessage(from, { text: menuAction.text, edit: menuAction.editKey });
                        return;
                    } catch (e) {}
                }
                const sentMenu = await sock.sendMessage(from, { text: menuAction.text }, { quoted: msg });
                if (sentMenu?.key && !menuAction.isError) {
                    setMenuMessageKey(sender, from, sentMenu.key);
                }
                return;
            }

            if (isCommand) {
                const ownerOnlyCommands = [
                    'setsource', 'settarget', 'setsourcebyname', 'settargetbyname',
                    'addroute', 'setroute', 'connect', 'delroute', 'removeroute', 'clearroutes', 'routes', 'listroutes',
                    'groups', 'listgroups', 'allgroups', 'findgroup', 'searchgroup', 'jid', 'fwd', 'forward', 'frwd', 'send',
                    'block', 'blockword', 'blocklink', 'unblock', 'unblockword', 'unblocklink', 'blocklist', 'blocked', 'blocktext',
                    'addvip', 'setvip', 'delvip', 'removevip', 'vips', 'viplist', 'subscribers', 'checkvip', 'renewvip',
                    'session', 'getsession', 'sessionid', 'setsession', 'setpairing', 'pairingcode',
                    'allbots', 'bots', 'deploybot', 'deployclient', 'addclient', 'restartbot', 'stopbot', 'delbot', 'deletebot', 'botinfo', 'clientinfo',
                    'setgemini', 'settmdb', 'setowner', 'setfooter', 'setgroupname', 'setserverurl', 'setngrok'
                ];

                if (ownerOnlyCommands.includes(cmd) && !isOwner) {
                    return;
                }

                if (cmd === 'sources') {
                    const ownerPhone = String(config.ownerNumber || '').replace(/[^0-9]/g, '');
                    const commandPhone = senderAlt?.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
                    if (isGroup || (!msg.key.fromMe && (!ownerPhone || commandPhone !== ownerPhone))) return;
                    const providers = process.env.MEDIAFUSION_MANIFEST_URL?.trim().toLowerCase() === 'off'
                        ? 'Torrentio' : 'Torrentio, MediaFusion';
                    let statusText;
                    try {
                        const status = await getProwlarrStatus();
                        statusText = status.connected
                            ? `Prowlarr connected • ${status.count} enabled torrent indexers in search scope.`
                            : 'Prowlarr setup pending. Set PROWLARR_API_KEY in the bot environment.';
                    } catch {
                        statusText = 'Prowlarr connection failed. Check its URL, API key and VPS service.';
                    }
                    await sock.sendMessage(from, { text: `Search providers: ${providers}\n${statusText}` }, { quoted: msg });
                    return;
                }

                if (cmd === 'session' || cmd === 'getsession' || cmd === 'sessionid') {
                    const credsPath = path.join(botEnv.sessionDir, 'creds.json');
                    if (!fs.existsSync(credsPath)) {
                        await sock.sendMessage(from, { text: `❌ ${botEnv.sessionDir}/creds.json file nahi mili.` }, { quoted: msg });
                        return;
                    }

                    try {
                        const credsRaw = fs.readFileSync(credsPath, 'utf-8');
                        const b64 = Buffer.from(credsRaw).toString('base64');
                        const fullSessionId = `Youplix~${b64}`;

                        const replyText = 
`👑 *YOUPLIX EXPORTED SESSION ID:*

\`${fullSessionId}\`

📋 *HOW TO USE ON ANY RDP / VPS / PC:*
1. Nayi RDP/PC me bot folder open karein.
2. \`config.json\` file me \`"sessionId": "${fullSessionId.slice(0, 25)}..."\` paste karein.
3. Bot bina QR code scan kiye direct WhatsApp login ho jayega! 🚀`;

                        await sock.sendMessage(from, { text: replyText }, { quoted: msg });
                    } catch (e) {
                        await sock.sendMessage(from, { text: `❌ Session export error: ${e.message}` }, { quoted: msg });
                    }
                    return;
                }

                // ==================== MULTI-TENANT ISOLATED CLIENT MANAGEMENT ====================
                if (cmd === 'allbots' || cmd === 'bots') {
                    if (!botEnv.isMain) {
                        await sock.sendMessage(from, { text: '❌ Central multi-tenant bot management is only available on the Main Owner Bot (youplix-main).' }, { quoted: msg });
                        return;
                    }
                    const summary = await clientManager.getAllBotsStatus();
                    let reply = `👑 *YOUPLIX MULTI-TENANT BOT NETWORK* 👑\n\n`;
                    reply += `🌟 *MAIN OWNER BOT:*\n`;
                    reply += `• Process: \`${summary.mainBot.name}\`\n`;
                    reply += `• Status: ${summary.mainBot.status === 'online' ? '🟢 Online' : '🔴 ' + summary.mainBot.status} (PID: ${summary.mainBot.pid})\n`;
                    reply += `• Memory: ${Math.round(summary.mainBot.memoryBytes / (1024 * 1024))} MB | Uptime: ${Math.round(summary.mainBot.uptime / 60)}m\n`;
                    reply += `• VIP Members: ${summary.mainBot.vipCount} | Routes: ${summary.mainBot.routesCount}\n`;
                    reply += `• Deployed Clients: ${summary.mainBot.managedClientsCount}\n\n`;

                    if (summary.clients.length === 0) {
                        reply += `🤖 *CLIENT BOTS:* None deployed yet.\n_Use \`.deployclient <bot_name> <session_id>\` to deploy a client._\n`;
                    } else {
                        reply += `🤖 *DEPLOYED CLIENT BOTS (${summary.clients.length}):*\n`;
                        summary.clients.forEach((c, idx) => {
                            const statusIcon = c.status === 'online' ? '🟢' : '🔴';
                            const sessIcon = c.hasSession ? '✅ Linked' : '⏳ Pending';
                            reply += `\n*${idx + 1}. ${c.name}* (\`${c.processName}\`)\n`;
                            reply += `   • Status: ${statusIcon} ${c.status} (PID: ${c.pid || 'N/A'})\n`;
                            reply += `   • Session: ${sessIcon}\n`;
                            reply += `   • Memory: ${Math.round(c.memoryBytes / (1024 * 1024))} MB | Restarts: ${c.restarts}\n`;
                            reply += `   • VIPs: ${c.vipCount} | Routes: ${c.routesCount} | DB: ${c.dbSizeBytes} bytes\n`;
                        });
                    }
                    reply += `\n🛠️ *Management Commands:*\n`;
                    reply += `• \`.deployclient <name> <session_id>\`\n`;
                    reply += `• \`.restartbot <name>\`\n`;
                    reply += `• \`.stopbot <name>\`\n`;
                    reply += `• \`.delbot <name> confirm\`\n`;
                    reply += `• \`.botinfo <name>\``;

                    await sock.sendMessage(from, { text: reply }, { quoted: msg });
                    return;
                }

                if (cmd === 'deploybot' || cmd === 'deployclient' || cmd === 'addclient') {
                    if (!botEnv.isMain) {
                        await sock.sendMessage(from, { text: '❌ Client deployment can only be executed on the Main Owner Bot (youplix-main).' }, { quoted: msg });
                        return;
                    }

                    // STRICT SECURITY: Only Master Admin (+447743236156 / configured owner / bot itself)
                    const cleanSender = senderPhone.replace(/[^0-9]/g, '');
                    const configuredOwner = (config.ownerNumber || '').replace(/[^0-9]/g, '');
                    const isMaster = (configuredOwner && cleanSender.endsWith(configuredOwner.slice(-10))) || cleanSender.endsWith('7743236156') || cleanSender.endsWith('3270321760') || msg.key.fromMe;
                    if (!isMaster) {
                        await sock.sendMessage(from, { text: `❌ *Access Denied:* Yeh command sirf Master Admin (+${configuredOwner || '447743236156'}) ke liye makhsoos hai!` }, { quoted: msg });
                        return;
                    }

                    const targetName = args[0] ? args[0].trim().toLowerCase() : '';
                    const phoneOrSession = args[1] ? args[1].trim() : '';

                    if (!targetName) {
                        await sock.sendMessage(from, { 
                            text: `🤖 *Deploy Bot Usage:*\n\`.deploybot <naam> <phone_number>\`\n\n*Misaal:* \`.deploybot ali 03172719162\`` 
                        }, { quoted: msg });
                        return;
                    }

                    // RAM Protection: Check available memory before creating/spawning client bot
                    const availMem = pm2Manager.getAvailableMemoryMB();
                    if (availMem < 250) {
                        await sock.sendMessage(from, { 
                            text: `❌ *Server RAM Alert:* VPS par sirf \`${availMem} MB\` free RAM bachi hai.\nKam az kam 250 MB free RAM chahiye naya bot deploy karne ke liye.` 
                        }, { quoted: msg });
                        return;
                    }

                    let cleanPhone = phoneOrSession.replace(/[^0-9]/g, '');
                    if (cleanPhone.startsWith('00')) cleanPhone = cleanPhone.slice(2);
                    if (cleanPhone.startsWith('03')) cleanPhone = '92' + cleanPhone.slice(1);
                    else if (cleanPhone.startsWith('0')) cleanPhone = '92' + cleanPhone.slice(1);
                    else if (cleanPhone.startsWith('3') && cleanPhone.length === 10) cleanPhone = '92' + cleanPhone;

                    await sock.sendMessage(from, { 
                        text: `⏳ *Deploying isolated client bot:* \`${targetName}\`...\n📱 *Target:* \`${cleanPhone || 'QR Mode'}\`\nThora intezar karein...` 
                    }, { quoted: msg });

                    const deployRes = await clientManager.deployClient(targetName, phoneOrSession.startsWith('{') ? phoneOrSession : '', {
                        ownerNumber: cleanPhone || config.ownerNumber,
                        pairingNumber: cleanPhone || '',
                        overwrite: true
                    });

                    if (!deployRes.success) {
                        await sock.sendMessage(from, { text: `❌ *Deployment Failed:*\n${deployRes.error}` }, { quoted: msg });
                        return;
                    }

                    // Verify process is actually online in PM2 (wait 5 seconds)
                    const statusCheck = await pm2Manager.verifyProcessOnline(targetName, 5000);
                    if (!statusCheck.online) {
                        const logs = await pm2Manager.getProcessLogs(targetName, 30);
                        await sock.sendMessage(from, {
                            text: `❌ *Client Bot Startup Warning!*\nProcess \`${deployRes.processName}\` online nahi aaya (Status: ${statusCheck.process?.status || 'stopped'}).\n\n📄 *PM2 Logs:*\n\`\`\`${logs.slice(0, 900)}\`\`\``
                        }, { quoted: msg });
                        return;
                    }

                    // Direct Pairing Code Delivery in WhatsApp Chat!
                    if (deployRes.pairingCode) {
                        await sock.sendMessage(from, {
                            text: `╭───「 🔑 *CLIENT PAIRING CODE* 」\n` +
                                  `│ 🤖 *Bot Name:* \`${targetName}\`\n` +
                                  `│ 📱 *Client Phone:* \`${cleanPhone}\`\n` +
                                  `│ ⚡ *Pairing Code:* \`${deployRes.pairingCode}\`\n` +
                                  `╰────────────────────────\n\n` +
                                  `👉 *Yeh 8-digit code apne client ko bhejein!*\n` +
                                  `📱 Client WhatsApp > Linked Devices > "Link with phone number instead" mein enter karein.\n` +
                                  `⏱️ *Validity:* 60 seconds\n` +
                                  `🚀 Bot process \`${deployRes.processName}\` PM2 mein live chal raha hai!`
                        }, { quoted: msg });
                    } else {
                        let reply = `✅ *YOUPLIX CLIENT BOT DEPLOYED!* 🚀\n\n`;
                        reply += `🤖 *Bot Name:* ${deployRes.clientName}\n`;
                        reply += `⚙️ *PM2 Process:* \`${deployRes.processName}\` (Status: Online)\n`;
                        reply += `📁 *Directory:* \`${deployRes.clientDir}\`\n\n`;
                        reply += `💡 _Pairing code check karne ke liye likhein: \`.pairingcode ${deployRes.clientName}\`_`;
                        await sock.sendMessage(from, { text: reply }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'pairingcode' || cmd === 'paircode' || cmd === 'getcode') {
                    const targetName = args[0] ? args[0].trim().toLowerCase() : '';
                    if (!targetName) {
                        await sock.sendMessage(from, { text: `📌 *Usage:* \`.pairingcode <bot_name> [optional_number]\`\n*Misaal:* \`.pairingcode sohail\`` }, { quoted: msg });
                        return;
                    }

                    const clientDir = resolveClientDir(targetName, clientManager.clientsBaseDir);
                    const pairFileJson = path.join(clientDir, 'pairing_code.json');
                    const pairFileTxt = path.join(clientDir, 'pairing_code.txt');
                    const configPath = path.join(clientDir, 'config.json');

                    // Check existing code first
                    if (fs.existsSync(pairFileJson)) {
                        try {
                            const pData = JSON.parse(fs.readFileSync(pairFileJson, 'utf8'));
                            const ageSec = Math.floor((Date.now() - (pData.createdAt || 0)) / 1000);
                            if (ageSec < 60) {
                                await sock.sendMessage(from, {
                                    text: `╭───「 🔑 *CLIENT PAIRING CODE* 」\n` +
                                          `│ 🤖 *Bot Name:* \`${targetName}\`\n` +
                                          `│ 📱 *Client Phone:* \`${pData.phone || 'N/A'}\`\n` +
                                          `│ ⚡ *Code:* \`${pData.code}\`\n` +
                                          `│ ⏱️ *Generated:* ${ageSec}s pehle (Active)\n` +
                                          `╰────────────────────────\n\n` +
                                          `👉 WhatsApp Linked Devices > "Link with phone number instead" mein enter karein!`
                                }, { quoted: msg });
                                return;
                            }
                        } catch (e) {}
                    }

                    // Poll every 2s for up to 25s
                    await sock.sendMessage(from, { text: `⏳ *Fetching pairing code for "${targetName}"...*\nThora intezar karein...` }, { quoted: msg });
                    
                    let foundCode = null;
                    let foundPhone = '';
                    for (let i = 0; i < 12; i++) {
                        await delay(2000);
                        if (fs.existsSync(pairFileTxt)) {
                            try {
                                const c = fs.readFileSync(pairFileTxt, 'utf8').trim();
                                if (c) { foundCode = c; break; }
                            } catch (e) {}
                        }
                        if (fs.existsSync(pairFileJson)) {
                            try {
                                const pData = JSON.parse(fs.readFileSync(pairFileJson, 'utf8'));
                                if (pData?.code) {
                                    foundCode = pData.code;
                                    foundPhone = pData.phone || '';
                                    break;
                                }
                            } catch (e) {}
                        }
                    }

                    if (foundCode) {
                        await sock.sendMessage(from, {
                            text: `╭───「 🔑 *CLIENT PAIRING CODE* 」\n` +
                                  `│ 🤖 *Bot Name:* \`${targetName}\`\n` +
                                  `│ 📱 *Client Phone:* \`${foundPhone || 'Linked Phone'}\`\n` +
                                  `│ ⚡ *Code:* \`${foundCode}\`\n` +
                                  `╰────────────────────────\n\n` +
                                  `👉 WhatsApp Linked Devices > "Link with phone number instead" mein enter karein!\n` +
                                  `⏱️ *Validity:* 60 seconds`
                        }, { quoted: msg });
                        return;
                    }

                    // If not found, fetch PM2 logs to diagnose why client bot didn't produce code
                    const recentLogs = await pm2Manager.getProcessLogs(targetName, 20);
                    await sock.sendMessage(from, { 
                        text: `⚠️ Bot "${targetName}" ka active code nahi mila.\n\n📄 *Recent PM2 Logs:*\n\`\`\`${recentLogs.slice(0, 800)}\`\`\`\n\nFresh code ke liye chalaein: \`.deploybot ${targetName} <number>\`` 
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'restartbot') {
                    const targetName = args[0];
                    if (!targetName) {
                        await sock.sendMessage(from, { text: `📌 *Usage:*\n\`.restartbot <bot_name>\`\n(e.g. \`.restartbot main\` ya \`.restartbot ClientOne\`)` }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: `🔄 Restarting bot \`${targetName}\` in PM2...` }, { quoted: msg });
                    const res = await pm2Manager.restartBotProcess(targetName);
                    if (res.success) {
                        await sock.sendMessage(from, { text: `✅ *Bot "${targetName}" restarted successfully!* (Process: \`${res.processName}\`)` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: `❌ Failed to restart bot: ${res.error}` }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'stopbot') {
                    const targetName = args[0];
                    if (!targetName) {
                        await sock.sendMessage(from, { text: `📌 *Usage:*\n\`.stopbot <bot_name>\`\n(e.g. \`.stopbot ClientOne\`)` }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: `⏹️ Stopping bot \`${targetName}\` in PM2...` }, { quoted: msg });
                    const res = await pm2Manager.stopBotProcess(targetName);
                    if (res.success) {
                        await sock.sendMessage(from, { text: `✅ *Bot "${targetName}" stopped successfully!* (Process: \`${res.processName}\`)` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: `❌ Failed to stop bot: ${res.error}` }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'delbot' || cmd === 'deletebot') {
                    if (!botEnv.isMain) {
                        await sock.sendMessage(from, { text: '❌ Bot deletion is restricted to the Main Owner Bot (youplix-main).' }, { quoted: msg });
                        return;
                    }
                    const targetName = args[0] ? args[0].trim().toLowerCase() : '';

                    if (!targetName) {
                        await sock.sendMessage(from, { text: `📌 *Usage:*\n\`.delbot <bot_name>\`\n\nExample:\n\`.delbot ali\`` }, { quoted: msg });
                        return;
                    }

                    const delRes = await clientManager.deleteClient(targetName, true);
                    if (!delRes.success) {
                        await sock.sendMessage(from, { text: delRes.message || delRes.error }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: delRes.message }, { quoted: msg });
                    return;
                }

                if (cmd === 'botinfo' || cmd === 'clientinfo') {
                    const targetName = args[0] || (botEnv.isMain ? 'main' : botEnv.botName);
                    
                    if (targetName === 'main' || targetName === 'youplix-main') {
                        const stats = db.getStats();
                        const procDetails = await pm2Manager.getBotProcessDetails('youplix-main');
                        const recentLogs = logger.getRecentLogs(10);

                        let info = `👑 *YOUPLIX MAIN BOT DETAILS* 👑\n\n`;
                        info += `• Process Name: \`youplix-main\`\n`;
                        info += `• Role: Main Control Center\n`;
                        info += `• Directory: \`${botEnv.rootDir}\`\n`;
                        info += `• Database: \`${botEnv.databaseFile}\` (${stats.dbSizeBytes} bytes)\n`;
                        info += `• Session Folder: \`${botEnv.sessionDir}\`\n`;
                        info += `• VIP Members: ${stats.vipCount} | Routes: ${stats.routesCount}\n`;
                        info += `• Message Queue: ${stats.queueLength} | History: ${stats.historyCount}\n`;
                        info += `• Backups: ${stats.backupsCount} isolated snapshots\n`;
                        if (procDetails.success) {
                            const p = procDetails.process;
                            info += `• PM2 Status: ${p.status} (PID: ${p.pid}, Memory: ${Math.round(p.memoryBytes / (1024 * 1024))} MB, Restarts: ${p.restarts})\n`;
                        }
                        info += `\n📄 *Recent Logs (Sanitized):*\n\`\`\`\n${recentLogs}\n\`\`\``;
                        await sock.sendMessage(from, { text: info }, { quoted: msg });
                        return;
                    }

                    if (!botEnv.isMain) {
                        await sock.sendMessage(from, { text: '❌ Querying other clients is only available on the Main Owner Bot.' }, { quoted: msg });
                        return;
                    }

                    const infoRes = await clientManager.getClientInfo(targetName);
                    if (!infoRes.success) {
                        await sock.sendMessage(from, { text: `❌ ${infoRes.error}` }, { quoted: msg });
                        return;
                    }

                    let info = `🤖 *YOUPLIX CLIENT BOT INFO: ${infoRes.clientName}* 🤖\n\n`;
                    info += `• PM2 Process: \`${infoRes.processName}\`\n`;
                    info += `• Isolated Directory: \`${infoRes.dir}\`\n`;
                    info += `• Database File: \`${infoRes.databaseFile}\`\n`;
                    info += `• Session Auth Folder: \`${infoRes.sessionDir}\`\n`;
                    info += `• Session Status: ${infoRes.sessionActive ? '✅ Active / Authenticated' : '⏳ Pending Pairing / QR'}\n`;
                    info += `• Prefix: \`${infoRes.config.prefix}\` | Group: ${infoRes.config.groupName}\n`;
                    info += `• VIP Members: ${infoRes.dbStats.vipCount} | Routes: ${infoRes.dbStats.routesCount}\n`;
                    if (infoRes.process) {
                        const p = infoRes.process;
                        info += `• PM2 Status: ${p.status} (PID: ${p.pid}, Memory: ${Math.round(p.memoryBytes / (1024 * 1024))} MB, Restarts: ${p.restarts})\n`;
                    }
                    info += `\n📄 *Recent Client Logs (Sanitized):*\n\`\`\`\n${infoRes.recentLogs}\n\`\`\``;

                    await sock.sendMessage(from, { text: info }, { quoted: msg });
                    return;
                }

                if (cmd === 'setpairing' || cmd === 'pairingcode') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setpairing <Phone Number>\` (e.g. \`${prefix}setpairing 03270321760\`)\n\n_Is number par bot restart hone par 8-digit Pairing Code aayega!_` }, { quoted: msg });
                        return;
                    }
                    config.pairingNumber = query.trim().replace(/[^0-9]/g, '');
                    saveConfig();
                    await sock.sendMessage(from, { text: `✅ *Pairing Number Saved:* \`${config.pairingNumber}\`\n\n_Bot restart karne par terminal me 8-digit Pairing code show hoga!_` }, { quoted: msg });
                    return;
                }

                if (cmd === 'setsession') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setsession <Session_ID_String>\`` }, { quoted: msg });
                        return;
                    }
                    config.sessionId = query.trim();
                    saveConfig();
                    await sock.sendMessage(from, { text: `✅ *Session ID Saved!*\n\n_Bot ko restart karein taake is Session ID se direct auto-login ho jaye!_` }, { quoted: msg });
                    return;
                }

                if (cmd === 'addvip' || cmd === 'setvip') {
                    let targetUser = '';
                    let days = 30;
                    let amount = 200;
                    let memberName = 'VIP Member';

                    if (isQuoted && contextInfo?.participant) {
                        targetUser = contextInfo.participant;
                        if (args[0]) days = parseInt(args[0], 10) || 30;
                        if (args[1]) amount = parseInt(args[1], 10) || 200;
                        if (args[2]) memberName = args.slice(2).join(' ');
                    } else if (args.length >= 1) {
                        targetUser = args[0];
                        if (args[1]) days = parseInt(args[1], 10) || 30;
                        if (args[2]) amount = parseInt(args[2], 10) || 200;
                        if (args[3]) memberName = args.slice(3).join(' ');
                    }

                    if (!targetUser) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Usage:*\n• \`${prefix}addvip 03001234567 30 200 Ali\`\n• Reply karke: \`${prefix}addvip 30 200 Ali\`\n\n📌 _Auto 2-day reminder active ho jayega!_`
                        }, { quoted: msg });
                        return;
                    }

                    const res = addVipMember(targetUser, days, amount, memberName);
                    if (!res.success) {
                        await sock.sendMessage(from, { text: res.message }, { quoted: msg });
                        return;
                    }

                    const replyText = 
`👑 *YOUPLIX VIP SUBSCRIBER SAVED!* ✅

👤 *Member:* ${res.member.name} (\`${res.member.phone}\`)
⏳ *Validity:* ${res.daysLeft} din (Expires: ${res.expiryFormatted})
💰 *Amount Paid:* Rs. ${res.member.amount}
🍿 *Plan:* ${res.member.plan}
🔔 *Auto-Reminder:* 2 din pehle auto-reminder QR photo ke sath jayega!`;

                    await sock.sendMessage(from, { text: replyText }, { quoted: msg });

                    try {
                        const userWelcome = 
`🎉 *CONGRATULATIONS! YOUPLIX VIP ACTIVATED* 👑

Assalam-o-Alaikum *${res.member.name}*! ✨
Aapki Youplix VIP Subscription successfully activate kardi gayi hai!

📦 *Plan Details:*
• 🍿 *Service:* Daily 20 Movies & 3/4 Seasons HD Delivery
• ⏳ *Duration:* ${days} Din
• 📅 *Expiry Date:* ${res.expiryFormatted}
• 📞 *Admin Contact:* 03270321760

_Enjoy high-speed zero-buffer streaming & direct movie delivery with Youplix!_`;

                        await sock.sendMessage(res.member.jid, { text: userWelcome });
                    } catch (uErr) {}
                    return;
                }

                if (cmd === 'vips' || cmd === 'viplist' || cmd === 'subscribers') {
                    const members = getAllVipMembers();
                    if (members.length === 0) {
                        await sock.sendMessage(from, {
                            text: `👑 *Koi VIP Member nahi hai!*\n\nNaya member add karein: \`${prefix}addvip <number> <days> <amount> <name>\``
                        }, { quoted: msg });
                        return;
                    }

                    let listText = `👑 *YOUPLIX VIP SUBSCRIBERS LIST (${members.length}):*\n\n`;
                    members.forEach((m, idx) => {
                        const statusBadge = m.isExpired ? '❌ Expired' : (m.daysLeft <= 2 ? '⚠️ Expiring Soon' : '🟢 Active');
                        listText += `${idx + 1}. 👤 *${m.name || 'Member'}* (\`${m.phone}\`)\n` +
                                    `   ↳ ⏳ *Days Left:* ${m.daysLeft} din | Expire: *${m.expiryFormatted}*\n` +
                                    `   ↳ 💰 *Paid:* Rs. ${m.amount} | Status: ${statusBadge}\n\n`;
                    });
                    listText += `_Delete karne ke liye: \`${prefix}delvip <number>\`_`;

                    await sock.sendMessage(from, { text: listText }, { quoted: msg });
                    return;
                }

                if (cmd === 'checkvip') {
                    let target = query;
                    if (!target && isQuoted && contextInfo?.participant) {
                        target = contextInfo.participant;
                    }

                    if (!target) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}checkvip <Phone number ya Name>\`` }, { quoted: msg });
                        return;
                    }

                    const member = getVipMember(target);
                    if (!member) {
                        await sock.sendMessage(from, { text: `❌ Koi VIP subscriber nahi mila: "${target}"` }, { quoted: msg });
                        return;
                    }

                    const daysLeft = Math.ceil((member.expiryDate - Date.now()) / (1000 * 60 * 60 * 24));
                    const statusText = 
`👑 *YOUPLIX VIP MEMBER STATUS:*

👤 *Name:* ${member.name}
📱 *Phone:* \`${member.phone}\`
⏳ *Days Remaining:* ${daysLeft > 0 ? daysLeft : 0} din
📅 *Started On:* ${formatDate(member.startDate)}
📅 *Expiry Date:* ${formatDate(member.expiryDate)}
💰 *Amount:* Rs. ${member.amount}
📌 *Status:* ${daysLeft > 0 ? '🟢 Active' : '❌ Expired'}`;

                    await sock.sendMessage(from, { text: statusText }, { quoted: msg });
                    return;
                }

                if (cmd === 'delvip' || cmd === 'removevip') {
                    let target = query;
                    if (!target && isQuoted && contextInfo?.participant) {
                        target = contextInfo.participant;
                    }

                    if (!target) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}delvip <Phone number ya Name>\`` }, { quoted: msg });
                        return;
                    }

                    const res = removeVipMember(target);
                    if (res.success) {
                        await sock.sendMessage(from, { text: `🗑️ *VIP Member Removed:* ${res.member.name} (\`${res.member.phone}\`) delete kardiya gaya!` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: res.message }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'block' || cmd === 'blockword' || cmd === 'blocklink') {
                    if (!query) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Usage:* \`${prefix}block <word ya link>\`\n*Example:* \`${prefix}block t.me/xyz\` ya \`${prefix}block 03001234567\``
                        }, { quoted: msg });
                        return;
                    }

                    const item = query.trim().toLowerCase();
                    if (!config.blockedList.includes(item)) {
                        config.blockedList.push(item);
                        saveConfig();
                    }

                    await sock.sendMessage(from, {
                        text: `🛡️ *Blocked Item Added!* ✅\n\n🚫 *Blocked:* \`${item}\`\n\n_Ab is word/link wale posts filter ho jayenge!_`
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'unblock' || cmd === 'unblockword' || cmd === 'unblocklink') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}unblock <word ya link>\`` }, { quoted: msg });
                        return;
                    }

                    const item = query.trim().toLowerCase();
                    const initialLen = config.blockedList.length;
                    config.blockedList = config.blockedList.filter(b => b !== item);

                    if (config.blockedList.length < initialLen) {
                        saveConfig();
                        await sock.sendMessage(from, { text: `✅ *Unblocked:* \`${item}\` successfully blocklist se hata diya gaya!` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: `❌ "${item}" blocklist me nahi mila.` }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'blocklist' || cmd === 'blocked') {
                    if (config.blockedList.length === 0) {
                        await sock.sendMessage(from, {
                            text: `🛡️ *Blocklist Khali Hai!*\n\nWord block karne ke liye: \`${prefix}block <word ya link>\``
                        }, { quoted: msg });
                        return;
                    }

                    let blText = `🛡️ *YOUPLIX BLOCKED WORDS & LINKS (${config.blockedList.length}):*\n\n`;
                    config.blockedList.forEach((b, idx) => {
                        blText += `${idx + 1}. 🚫 \`${b}\`\n`;
                    });
                    blText += `\n_Hatanay ke liye: \`${prefix}unblock <word>\`_`;

                    await sock.sendMessage(from, { text: blText }, { quoted: msg });
                    return;
                }

                if (cmd === 'blocktext') {
                    const subCmd = args[0]?.toLowerCase();
                    const targetWord = args.slice(1).join(' ').trim().toLowerCase();

                    if (subCmd === 'posters') {
                        config.blockPosters = !config.blockPosters;
                        saveConfig();
                        await sock.sendMessage(from, {
                            text: `🖼️ *Poster Forwarding:* ${config.blockPosters ? 'BLOCKED ❌ (Sirf Document/Files jayengi)' : 'ALLOWED ✅'}`
                        }, { quoted: msg });
                        return;
                    }

                    if (subCmd === 'links') {
                        config.blockLinks = !config.blockLinks;
                        saveConfig();
                        await sock.sendMessage(from, {
                            text: `🔗 *Competitor Link Auto-Block:* ${config.blockLinks !== false ? 'ACTIVE ✅' : 'DISABLED ❌'}`
                        }, { quoted: msg });
                        return;
                    }

                    if (subCmd === 'add' && targetWord) {
                        if (!config.blockedList.includes(targetWord)) {
                            config.blockedList.push(targetWord);
                            saveConfig();
                        }
                        await sock.sendMessage(from, {
                            text: `✅ Word/Link \`${targetWord}\` blocklist mein add kar diya gaya!`
                        }, { quoted: msg });
                        return;
                    }

                    if (subCmd === 'del' && targetWord) {
                        config.blockedList = config.blockedList.filter(b => b !== targetWord);
                        saveConfig();
                        await sock.sendMessage(from, {
                            text: `🗑️ Word \`${targetWord}\` blocklist se hata diya gaya.`
                        }, { quoted: msg });
                        return;
                    }

                    // Display summary
                    let fText = `╭───「 🛡️ *FORWARDING FILTERS* 」\n╰────────────────────────\n\n` +
                               `• 🔗 Link Auto-Block: ${config.blockLinks !== false ? 'ACTIVE ✅' : 'OFF ❌'}\n` +
                               `• 🖼️ Poster Block: ${config.blockPosters ? 'BLOCKED ❌' : 'ALLOWED ✅'}\n\n` +
                               `*Blocked Words / Links:*\n` +
                               (config.blockedList.map((w, i) => `${i + 1}. \`${w}\``).join('\n') || '_None_') +
                               `\n\n────────────────────────\n` +
                               `• Word add karein: \`${prefix}blocktext add <word ya link>\`\n` +
                               `• Word hatayein: \`${prefix}blocktext del <word>\`\n` +
                               `• Posters on/off: \`${prefix}blocktext posters\`\n` +
                               `• Links on/off: \`${prefix}blocktext links\``;

                    await sock.sendMessage(from, { text: fText }, { quoted: msg });
                    return;
                }

                if (cmd === '1337x' || cmd === 'dlmovie' || cmd === 'webdl' || cmd === 'vegamovies' || cmd === 'vegamovis' || cmd === 'ssrmovies' || cmd === '10starhd' || cmd === '10starthd' || cmd === '10star' || cmd === 'hdhub4u' || cmd === 'hdhub' || cmd === 'katmoviehd' || cmd === 'katmovie' || cmd === 'bolly4u' || cmd === 'filmyzilla' || cmd === 'filmyworld' || cmd === 'desicinemas' || cmd === 'desicinema' || cmd === 'filmyfly' || cmd === 'moviesdrive' || cmd === 'mp4movies' || cmd === 'mp4moviez' || cmd === 'netmirror' || cmd === 'zeefliz' || cmd === 'rogmovies' || cmd === 'gokuhd') {
                    if (!query) {
                        await sock.sendMessage(from, {
                            text: `🍿 *Usage:*\n• 10StarHD: \`${prefix}10starhd <movie name>\`\n• HDHub4u: \`${prefix}hdhub4u <movie name>\`\n• VegaMovies: \`${prefix}vegamovies <movie name>\`\n• KatMovieHD: \`${prefix}katmoviehd <movie name>\`\n• Bolly4u: \`${prefix}bolly4u <movie name>\`\n• FilmyZilla: \`${prefix}filmyzilla <movie name>\`\n• DesiCinemas: \`${prefix}desicinemas <movie name>\`\n• FilmyFly: \`${prefix}filmyfly <movie name>\`\n• MoviesDrive: \`${prefix}moviesdrive <movie name>\`\n• Universal Search: \`${prefix}dlmovie <movie name>\`\n\n*Example:* \`${prefix}hdhub4u pushpa\` ya \`${prefix}vegamovies mirzapur\``
                        }, { quoted: msg });
                        return;
                    }

                    const statusMsg = await sock.sendMessage(from, { text: `🔍 *Searching & Fetching:* "${query}"\n⏳ _Please wait 10-20 seconds..._` }, { quoted: msg });
                    const progressMsgKey = statusMsg?.key;
                    const onProgress = createThrottledProgressEditor(sock, from, () => progressMsgKey, query);

                    if (cmd === '1337x' && !/^https?:\/\//i.test(query)) {
                        try {
                            const sources = await search1337x(query);
                            if (!sources.length) {
                                await sock.sendMessage(from, { text: 'No matching 1337x release found.' }, { quoted: msg });
                                return;
                            }
                            const choices = sources.map((source, index) =>
                                `${index + 1}. ${source.name} | ${source.size || 'Size unknown'} | Seeders: ${source.seeders ?? 'unknown'}`
                            );
                            const menu = await sock.sendMessage(from, {
                                text: choices.join('\n') + '\n\nReply with the release number to download.'
                            }, { quoted: msg });
                            saveUserSession(sender, {
                                type: 'source_select', sources, movieName: query, menuMsgKey: menu?.key
                            });
                        } catch {
                            await sock.sendMessage(from, { text: '1337x search could not be loaded.' }, { quoted: msg });
                        }
                        return;
                    }
                    const siteParam = (cmd !== 'dlmovie' && cmd !== 'webdl') ? cmd : null;
                    const dlResult = await downloadMovieWebFile(query, siteParam, onProgress);

                    if (!dlResult.success) {
                        await sock.sendMessage(from, { text: dlResult.message || '❌ Movie download link extract nahi ho saka.' }, { quoted: msg });
                        return;
                    }

                    if (dlResult.isLinkOnly) {
                        let movieMsg = `🎬 *${dlResult.fileName}*\n📦 *Size:* ${dlResult.sizeFormatted}\n\n⚡ *High-Speed Direct Download:*\n${dlResult.downloadUrl}`;
                        if (dlResult.sizeBytes > 2000 * 1024 * 1024) {
                            movieMsg += `\n\n💡 _Note: Ye file WhatsApp limit (2 GB) se bari hai (${dlResult.sizeFormatted}), is liye direct high-speed link diya gaya hai (1 click me download ho jayegi)!_`;
                        }
                        await sock.sendMessage(from, { text: movieMsg }, { quoted: msg });
                    } else if (dlResult.filePath || (dlResult.parts && dlResult.parts.length > 0)) {
                        try {
                            const { splitLargeFile } = require('./lib/cinema_downloader');
                            const fileParts = (dlResult.parts && dlResult.parts.length > 0)
                                ? dlResult.parts
                                : splitLargeFile(dlResult.filePath, 1950 * 1024 * 1024);

                            if (progressMsgKey) {
                                try {
                                    const { createUploadingCard } = require('./lib/kumail_ui');
                                    const uploadingCard = createUploadingCard(dlResult.fileName || query, dlResult.sizeFormatted);
                                    await sock.sendMessage(from, {
                                        text: uploadingCard,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }

                            for (let pIdx = 0; pIdx < fileParts.length; pIdx++) {
                                const currentPart = fileParts[pIdx];
                                const partName = path.basename(currentPart);

                                await sock.sendMessage(from, {
                                    document: { url: currentPart },
                                    mimetype: dlResult.mimetype || 'video/x-matroska',
                                    fileName: partName
                                }, { quoted: msg });
                                console.log(`✅ [DIRECT MOVIE DELIVERED]: ${partName} (${pIdx + 1}/${fileParts.length})`);
                                await delay(2000);
                            }

                            // Auto-delete the progress message after delivery so chat stays completely clean!
                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, { delete: progressMsgKey });
                                } catch (delErr) {}
                            }
                        } catch (sendDocErr) {
                            console.error('Direct movie send error:', sendDocErr.message);
                            await sock.sendMessage(from, { text: `❌ WhatsApp file delivery error: ${sendDocErr.message}` }, { quoted: msg });
                        } finally {
                            try {
                                if (dlResult.jobDir && fs.existsSync(dlResult.jobDir)) {
                                    fs.rmSync(dlResult.jobDir, { recursive: true, force: true });
                                } else if (dlResult.filePath && fs.existsSync(dlResult.filePath)) {
                                    fs.unlinkSync(dlResult.filePath);
                                }
                            } catch (e) {}
                        }
                    }
                    return;
                }

                if (cmd === 'getmovie' || cmd === 'findmovie' || cmd === 'searchmovie') {
                    if (!query) {
                        await sock.sendMessage(from, {
                            text: `🍿 *Usage:* \`${prefix}getmovie <Movie ya Series ka naam>\`\n*Example:* \`${prefix}getmovie Peaky Blinders\` ya \`${prefix}getmovie Inception\``
                        }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: `🔍 *"${query}"* ki file search aur direct delivery prepare ho rahi hai...` }, { quoted: msg });

                    const cleanQuery = query.toLowerCase().replace(/[^a-z0-9]/g, ' ');
                    const queryWords = cleanQuery.split(/\s+/).filter(Boolean);

                    const matchedMovie = moviesLibrary.find(m => {
                        const mKey = (m.searchKey || m.fileName || '').toLowerCase();
                        return queryWords.every(w => mKey.includes(w));
                    });

                    if (matchedMovie && matchedMovie.rawMsg) {
                        try {
                            await forwardWithoutDownload(sock, { key: { id: matchedMovie.id }, message: matchedMovie.rawMsg }, from, config.customFooter, false, config.blockedList);
                            return;
                        } catch (sendErr) {
                            console.error('Library direct send error:', sendErr.message);
                        }
                    }

                    const movieRes = await searchMovie(query, config.tmdbApiKey);
                    if (movieRes.success) {
                        const cleanMovieCaption = cleanCaption(movieRes.caption, config.customFooter, config.blockedList);
                        if (movieRes.posterUrl) {
                            await sock.sendMessage(from, {
                                image: { url: movieRes.posterUrl },
                                caption: `${cleanMovieCaption}\n\n💡 _Tip: Website se direct download ke liye likhein: \`${prefix}dlmovie ${query}\`_`
                            }, { quoted: msg });
                        } else {
                            await sock.sendMessage(from, { text: cleanMovieCaption }, { quoted: msg });
                        }
                    } else {
                        await sock.sendMessage(from, { text: `❌ "${query}" nahi mili. Sahi naam check karein ya \`${prefix}dlmovie ${query}\` try karein.` }, { quoted: msg });
                    }
                    return;
                }

                if ((cmd === 'movies' && !query) || cmd === 'library' || cmd === 'listmovies') {
                    if (moviesLibrary.length === 0) {
                        await sock.sendMessage(from, {
                            text: `📁 *Movie Library Khali Hai!*\n\nJab aap Source Group me movies/seasons forward karenge, bot unko automatically archive me save karta jayega taake aap \`${prefix}getmovie <name>\` se direct download kar sakein!`
                        }, { quoted: msg });
                        return;
                    }

                    let libText = `🎬 *YOUPLIX SAVED MOVIES ARCHIVE (${moviesLibrary.length}):*\n\n`;
                    moviesLibrary.slice(-15).reverse().forEach((m, idx) => {
                        libText += `${idx + 1}. 🎥 *${m.fileName}*\n   ↳ Size: ${m.size} | \`${prefix}getmovie ${m.fileName.slice(0, 15)}\`\n\n`;
                    });
                    libText += `_Kisi bhi movie ko direct chat me mangwane ke liye: \`${prefix}getmovie <name>\` likhein!_`;

                    await sock.sendMessage(from, { text: libText }, { quoted: msg });
                    return;
                }

                if (cmd === 'stream' || cmd === 'playlink' || cmd === 'watch') {
                    if (query && (cmd === 'watch' || cmd === 'stream')) {
                        await sock.sendMessage(from, {
                            text: '🔎 Online playback source search ho rahi hai...'
                        }, { quoted: msg });
                        const controller = new AbortController();
                        let timer;
                        try {
                            const deadline = new Promise((_, reject) => {
                                timer = setTimeout(() => {
                                    controller.abort();
                                    reject(new Error('Watch search timed out'));
                                }, 30000);
                            });
                            const acceptUrl = candidate => {
                                try {
                                    const parsed = new URL(candidate);
                                    return parsed.protocol === 'https:' && !parsed.username &&
                                        !parsed.password && /\.(mp4|webm)$/i.test(parsed.pathname);
                                } catch {
                                    return false;
                                }
                            };
                            const providers = ['10starhd', 'vegamovies', 'hdhub4u', 'desicinema'];
                            const attempts = providers.map(async provider => {
                                const source = await searchMovieWebsite(provider, query, {
                                    signal: controller.signal, acceptUrl
                                });
                                if (source.success && acceptUrl(source.directUrl)) return source;
                                throw new Error('No browser video from provider');
                            });
                            attempts.push(findDesiCinemaWatchPage(query, controller.signal).then(page => {
                                if (!page) throw new Error('No matching watch page');
                                return page;
                            }));
                            const result = await Promise.race([
                                Promise.any(attempts).catch(() => ({ success: false })),
                                deadline
                            ]);
                            if (result.watchPage) {
                                await sock.sendMessage(from, {
                                    text: `▶️ *${result.title}*\nWatch on DesiCinema:\n${result.watchPage}`
                                }, { quoted: msg });
                                return;
                            }
                            const url = result.success && result.directUrl
                                ? new URL(result.directUrl)
                                : null;
                            if (!url || url.protocol !== 'https:' || url.username || url.password ||
                                !/\.(mp4|webm|m3u8|mpd)$/i.test(url.pathname)) {
                                await sock.sendMessage(from, {
                                    text: 'Is title ka browser-playable stream connected sources mein nahi mila.'
                                }, { quoted: msg });
                                return;
                            }
                            await sock.sendMessage(from, {
                                text: `▶️ *${result.title || query}*\nTap to open playback:\n${url.href}`
                            }, { quoted: msg });
                        } catch {
                            await sock.sendMessage(from, {
                                text: controller.signal.aborted
                                    ? '30 seconds mein playable link nahi mila.'
                                    : 'Online playback source lookup complete nahi ho saka.'
                            }, { quoted: msg });
                        } finally {
                            clearTimeout(timer);
                            controller.abort();
                        }
                        return;
                    }
                    if (!isQuoted) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Reply Required!*\n\nJis Video ya Document file ka stream link chahiye, usko *Reply (Quote)* karein aur likhein: \`${prefix}stream\``
                        }, { quoted: msg });
                        return;
                    }

                    let quotedMsg = contextInfo.quotedMessage;
                    if (quotedMsg?.ephemeralMessage?.message) quotedMsg = quotedMsg.ephemeralMessage.message;
                    if (quotedMsg?.viewOnceMessageV2?.message) quotedMsg = quotedMsg.viewOnceMessageV2.message;
                    if (quotedMsg?.documentWithCaptionMessage?.message) quotedMsg = quotedMsg.documentWithCaptionMessage.message;

                    const mediaObj = quotedMsg?.documentMessage || quotedMsg?.videoMessage;
                    const mediaType = quotedMsg?.documentMessage ? 'document' : (quotedMsg?.videoMessage ? 'video' : null);

                    if (!mediaObj || !mediaType) {
                        await sock.sendMessage(from, { text: '❌ Yeh message koi Video ya Document file nahi hai. Sirf video/document file ko reply karein.' }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: '⏳ _High-Speed Stream Link generate ho raha hai..._' }, { quoted: msg });

                    const currentServerUrl = await getReadyServerUrl();
                    const streamInfo = registerStream(mediaObj, mediaType, currentServerUrl);
                    if (!streamInfo) {
                        await sock.sendMessage(from, { text: '❌ Stream link generate nahi ho saka.' }, { quoted: msg });
                        return;
                    }

                    const replyText = 
`🍿 *YOUPLIX FAST STREAM* ✨

🎬 *${streamInfo.title}*
📦 *Size:* ${streamInfo.size}

▶️ *Watch Online:*
${streamInfo.streamUrl}

📱 _0 MB Storage • Tap to Play_`;

                    await sock.sendMessage(from, { text: replyText }, { quoted: msg });
                    return;
                }

                if (cmd === 'cancel' || cmd === 'stopdl') {
                    clearUserSession(sender);
                    clearMenuSession(sender, from);
                    await sock.sendMessage(from, { text: '🛑 *Active movie selection and menu session have been cancelled.*' }, { quoted: msg });
                    return;
                }

                if (cmd === 'menu' || cmd === 'help') {
                    try {
                        const sub = args[0] ? args[0].toLowerCase() : '';
                        let targetPage = 1;
                        if (sub === '1' || sub === 'cinema' || sub === 'movies' || sub === 'movie') targetPage = 2;
                        else if (sub === '2' || sub === 'fwd' || sub === 'forward' || sub === 'routes') targetPage = 3;
                        else if (sub === '3' || sub === 'filter' || sub === 'block' || sub === 'protection') targetPage = 4;
                        else if (sub === '4' || sub === 'vip' || sub === 'subscribers') targetPage = 5;
                        else if (sub === '5' || sub === 'client' || sub === 'bots' || sub === 'network') targetPage = 6;
                        else if (sub === '6' || sub === 'dl' || sub === 'download' || sub === 'media') targetPage = 7;
                        else if (sub === '7' || sub === 'ai' || sub === 'gemini') targetPage = 8;
                        else if (sub === '8' || sub === 'system' || sub === 'settings' || sub === 'status') targetPage = 9;

                        const ownerDisplayName = config.groupName || (config.ownerNumber ? `Owner (${config.ownerNumber.slice(-4)})` : 'Configured Owner');

                        // Access check for direct category navigation
                        const categories = MENU_CONFIG?.categories || [];
                        const cat = categories.find(c => c.page === targetPage);
                        if (cat && cat.ownerOnly && !isOwner) {
                            await sock.sendMessage(from, { 
                                text: `🔒 *ACCESS RESTRICTED*\n\nCategory *"${cat.title}"* sirf Bot Admin/Owner ke liye makhsoos hai.\n\n✨ *Public Categories:*\n• Reply *1* ➔ 🎬 Cinema & Movies\n• Reply *6* ➔ 📥 Downloads & Media\n• Reply *7* ➔ 🧠 AI Assistant` 
                            }, { quoted: msg });
                            return;
                        }

                        startMenuSession(sender, from, {
                            prefix,
                            isOwner,
                            ownerName: ownerDisplayName,
                            page: targetPage
                        });

                        const menuText = renderPageByIndex(targetPage, {
                            prefix,
                            isOwner,
                            ownerName: ownerDisplayName
                        });

                        const sent = await sock.sendMessage(from, { text: menuText }, { quoted: msg });
                        if (sent?.key) {
                            setMenuMessageKey(sender, from, sent.key);
                        }
                    } catch (menuErr) {
                        console.error('❌ [MENU LAUNCH ERROR]:', menuErr);
                        await sock.sendMessage(from, { text: `❌ Menu load error: ${menuErr.message}` }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'jid') {
                    await sock.sendMessage(from, { text: from }, { quoted: msg });
                    return;
                }

                if (cmd === 'groups' || cmd === 'listgroups' || cmd === 'allgroups') {
                    await sock.sendMessage(from, { text: '⏳ _Groups ki list fetch ho rahi hai..._' }, { quoted: msg });
                    const groups = await refreshGroupCache(sock);
                    const groupList = Object.values(groups);

                    if (groupList.length === 0) {
                        await sock.sendMessage(from, { text: '❌ Koi participating groups nahi mile.' }, { quoted: msg });
                        return;
                    }

                    let replyText = `📋 *ALL PARTICIPATING GROUPS (${groupList.length}):*\n\n`;
                    groupList.forEach((g, idx) => {
                        const memberCount = Array.isArray(g.participants) ? g.participants.length : (g.size || 0);
                        replyText += `${idx + 1}. 👥 *${g.subject || 'No Name'}*\n   ↳ 👤 *Members:* \`${memberCount}\`\n   ↳ 🆔 JID: \`${g.id}\`\n\n`;
                    });
                    replyText += `_Tip: Direct naam use karein: \`${prefix}addroute "Source Name" "Target Name"\`_`;

                    await sock.sendMessage(from, { text: replyText }, { quoted: msg });
                    return;
                }

                if (cmd === 'findgroup' || cmd === 'searchgroup') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}findgroup <Group ka naam>\`` }, { quoted: msg });
                        return;
                    }

                    const groups = await refreshGroupCache(sock);
                    const matched = Object.values(groups).filter(g => 
                        (g.subject || '').toLowerCase().includes(query.toLowerCase())
                    );

                    if (matched.length === 0) {
                        await sock.sendMessage(from, { text: `❌ Koi group nahi mila jisme "*${query}*" ho.` }, { quoted: msg });
                        return;
                    }

                    let replyText = `🔍 *SEARCH RESULTS FOR "${query}" (${matched.length}):*\n\n`;
                    matched.forEach((g, idx) => {
                        const memberCount = Array.isArray(g.participants) ? g.participants.length : (g.size || 0);
                        replyText += `${idx + 1}. 👥 *${g.subject}*\n   ↳ 👤 *Members:* \`${memberCount}\`\n   ↳ 🆔 JID: \`${g.id}\`\n\n`;
                    });
                    replyText += `_Isko link karne ke liye: \`${prefix}addroute "${matched[0].subject}" "Target Group"\`_`;

                    await sock.sendMessage(from, { text: replyText }, { quoted: msg });
                    return;
                }

                if (cmd === 'setsource' || cmd === 'setsourcebyname') {
                    let targetSource = isGroup ? from : '';
                    if (query) {
                        targetSource = resolveGroupJid(query) || formatJid(query);
                    }

                    if (!targetSource) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setsource\` (Group ke andar) ya \`${prefix}setsource <JID ya Group Name>\`` }, { quoted: msg });
                        return;
                    }

                    config.sourceGroup = targetSource;
                    
                    if (config.targetGroup) {
                        let existing = config.routes.find(r => r.source === targetSource);
                        if (existing) {
                            if (!existing.targets.includes(config.targetGroup)) existing.targets.push(config.targetGroup);
                        } else {
                            config.routes.push({ source: targetSource, targets: [config.targetGroup] });
                        }
                    }

                    saveConfig();
                    const groupName = groupCache[targetSource]?.subject || 'Group';
                    await sock.sendMessage(from, {
                        text: `✅ *Source Group Successfully Set!*\n\n👥 *Name:* ${groupName}\n📍 *JID:* \`${targetSource}\`\n${config.targetGroup ? `🎯 *Linked Target:* \`${config.targetGroup}\`` : '⚠️ _Ab target set karein: ' + prefix + 'settarget <JID/Name>_'}`
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'settarget' || cmd === 'settargetbyname') {
                    let targetDest = isGroup ? from : '';
                    if (query) {
                        targetDest = resolveGroupJid(query) || formatJid(query);
                    }

                    if (!targetDest) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}settarget\` (Group ke andar) ya \`${prefix}settarget <JID ya Group Name>\`` }, { quoted: msg });
                        return;
                    }

                    config.targetGroup = targetDest;

                    if (config.sourceGroup) {
                        let existing = config.routes.find(r => r.source === config.sourceGroup);
                        if (existing) {
                            if (!existing.targets.includes(targetDest)) existing.targets.push(targetDest);
                        } else {
                            config.routes.push({ source: config.sourceGroup, targets: [targetDest] });
                        }
                    }

                    saveConfig();
                    const groupName = groupCache[targetDest]?.subject || 'Group';
                    await sock.sendMessage(from, {
                        text: `🎯 *Target Group Successfully Set!*\n\n👥 *Name:* ${groupName}\n📍 *JID:* \`${targetDest}\`\n${config.sourceGroup ? `📡 *Linked Source:* \`${config.sourceGroup}\`` : '⚠️ _Ab source set karein: ' + prefix + 'setsource <JID/Name>_'}`
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'addroute' || cmd === 'setroute' || cmd === 'connect') {
                    let sourceJid = '';
                    let targetsList = [];

                    if (query.includes('->') || query.includes('=>')) {
                        const parts = query.split(/->|=>/);
                        sourceJid = resolveGroupJid(parts[0].trim()) || formatJid(parts[0].trim());
                        if (parts[1]) {
                            const rawT = parts[1].split(/[\s,]+/).filter(Boolean);
                            for (const item of rawT) {
                                const resolved = resolveGroupJid(item) || formatJid(item);
                                if (resolved && !targetsList.includes(resolved)) targetsList.push(resolved);
                            }
                        }
                    } else if (args.length >= 2) {
                        sourceJid = resolveGroupJid(args[0]) || formatJid(args[0]);
                        const rawTargets = args.slice(1);
                        for (const t of rawTargets) {
                            const res = resolveGroupJid(t) || formatJid(t);
                            if (res && !targetsList.includes(res)) targetsList.push(res);
                        }
                    } else if (args.length === 1) {
                        sourceJid = isGroup ? from : '';
                        const targetResolved = resolveGroupJid(args[0]) || formatJid(args[0]);
                        if (targetResolved) targetsList.push(targetResolved);
                    }

                    if (!sourceJid || targetsList.length === 0) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Usage (Supports Group Names):*\n• \`${prefix}addroute "Source Group Name" "Target Group Name"\`\n• \`${prefix}addroute Source -> Target\`\n• Group ke andar: \`${prefix}addroute "Target Name"\`\n\n_List dekhne ke liye \`${prefix}groups\` likhein._`
                        }, { quoted: msg });
                        return;
                    }

                    let route = config.routes.find(r => r.source === sourceJid);
                    if (route) {
                        targetsList.forEach(t => {
                            if (!route.targets.includes(t)) route.targets.push(t);
                        });
                    } else {
                        config.routes.push({
                            source: sourceJid,
                            targets: targetsList
                        });
                    }

                    if (!config.sourceGroup) config.sourceGroup = sourceJid;
                    if (!config.targetGroup && targetsList[0]) config.targetGroup = targetsList[0];

                    saveConfig();

                    const srcName = groupCache[sourceJid]?.subject || 'Source';
                    await sock.sendMessage(from, {
                        text: `✅ *Route Successfully Connected!*\n\n📡 *Source (${srcName}):*\n  ↳ \`${sourceJid}\`\n\n➔ Forwarding to:\n\n🎯 *Targets (${targetsList.length}):*\n${targetsList.map(t => `  ↳ ${groupCache[t]?.subject || 'Target'}: \`${t}\``).join('\n')}\n\n🚀 _Ab is source ka har naya post in targets me auto-forward hoga!_`
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'delroute' || cmd === 'removeroute' || cmd === 'clearroutes') {
                    if (cmd === 'clearroutes' || query.toLowerCase() === 'all') {
                        config.routes = [];
                        config.sourceGroup = '';
                        config.targetGroup = '';
                        saveConfig();
                        await sock.sendMessage(from, { text: '🗑️ *Tamam Routes successfully clear/delete kardiye gaye!*' }, { quoted: msg });
                        return;
                    }

                    if (!query) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Usage:*\n• Route number se: \`${prefix}delroute 1\`\n• Group name ya JID se: \`${prefix}delroute "Target Name"\`\n• Sab saaf karne ke liye: \`${prefix}clearroutes\``
                        }, { quoted: msg });
                        return;
                    }

                    const routeIndex = parseInt(query, 10);
                    let removed = false;
                    let removedInfo = '';

                    if (!isNaN(routeIndex) && routeIndex >= 1 && routeIndex <= config.routes.length) {
                        const deleted = config.routes.splice(routeIndex - 1, 1)[0];
                        removed = true;
                        removedInfo = `Route #${routeIndex} (Source: \`${deleted.source}\`)`;
                    } else {
                        const cleanTarget = resolveGroupJid(query) || formatJid(query) || query.trim();

                        config.routes = config.routes.filter(r => {
                            if (r.source === cleanTarget || r.source.includes(cleanTarget)) {
                                removed = true;
                                removedInfo = `Source \`${r.source}\``;
                                return false;
                            }
                            const initLen = r.targets.length;
                            r.targets = r.targets.filter(t => t !== cleanTarget && !t.includes(cleanTarget));
                            if (r.targets.length < initLen) {
                                removed = true;
                                removedInfo = `Target \`${cleanTarget}\``;
                            }
                            return r.targets.length > 0;
                        });
                    }

                    if (removed) {
                        saveConfig();
                        await sock.sendMessage(from, { text: `✅ *${removedInfo}* successfully delete kardiya gaya!` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: `❌ Koi matching route nahi mila: "${query}"` }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'routes' || cmd === 'listroutes') {
                    if (!config.routes || config.routes.length === 0) {
                        await sock.sendMessage(from, {
                            text: `🔀 *Koi Active Route set nahi hai!*\n\nDefault Source: \`${config.sourceGroup || 'None'}\`\nDefault Target: \`${config.targetGroup || 'None'}\`\n\nNaya route jorne ke liye: \`${prefix}addroute "Source Name" "Target Name"\``
                        }, { quoted: msg });
                        return;
                    }

                    let routeText = `🔀 *ACTIVE SOURCE ➔ TARGET ROUTES (${config.routes.length}):*\n\n`;
                    config.routes.forEach((r, idx) => {
                        const srcName = groupCache[r.source]?.subject || 'Group';
                        routeText += `📌 *Route #${idx + 1}:*\n📡 *Source (${srcName}):*\n  ↳ \`${r.source}\`\n🎯 *Targets (${r.targets.length}):*\n${r.targets.map(t => {
                            const tgtName = groupCache[t]?.subject || 'Target';
                            return `  ↳ ${tgtName}: \`${t}\``;
                        }).join('\n')}\n\n`;
                    });
                    routeText += `_Delete karne ke liye: \`${prefix}delroute <number>\`_\n_Sab delete karne ke liye: \`${prefix}clearroutes\`_`;

                    await sock.sendMessage(from, { text: routeText }, { quoted: msg });
                    return;
                }

                if (cmd === 'frwdtoday' || cmd === 'fwdtoday') {
                    if (isGroup) return;
                    const reply = response => sock.sendMessage(from, { text: response }, { quoted: msg });
                    if (!(await isDailyForwardOwner(sock, msg.key, config.ownerNumber))) {
                        await reply('Ye command bot ke owner ke liye hai. Bot wale number ki Message Yourself chat se try karein.');
                        return;
                    }
                    const jidPair = query.match(/^([0-9]+(?:-[0-9]+)?@g\.us)(?:\s*\|\s*|\s+)([0-9]+(?:-[0-9]+)?@g\.us)$/);
                    if (!jidPair) {
                        await reply(`Private chat mein source JID aur target JID dein. Beech mein space, nayi line, ya | use karein.\nMisaal: ${prefix}frwdtoday 120363000000000111@g.us | 120363000000000222@g.us`);
                        return;
                    }
                    const [, source, target] = jidPair;
                    if (source === target) {
                        await reply('Source aur target alag groups hone chahiye.');
                        return;
                    }

                    let archive;
                    try {
                        archive = dailyForwardArchive.list(source);
                    } catch (error) {
                        console.warn('[FWD TODAY ARCHIVE]', error.code || error.message);
                        await reply('Aaj ki posts ka record read nahi ho saka. VPS par bot logs check karein.');
                        return;
                    }
                    const { date, entries } = archive;
                    if (!entries.length) {
                        await reply(`${date} (Pakistan time) ki koi poster, video ya document post is source se bot ke record mein nahi mili.`);
                        return;
                    }
                    const targetLabel = groupCache[target]?.subject || target;
                    const pending = entries.filter(entry => !dailyForwardArchive.wasDelivered(source, entry.id, target));
                    if (!pending.length) {
                        await reply(`Aaj ki ${entries.length} media posts ${targetLabel} ko pehle bheji ja chuki hain.`);
                        return;
                    }
                    await reply(`${pending.length} posts ${targetLabel} ko bhejne ke liye queue mein hain.`);
                    await enqueueForward(async () => {
                        let sent = 0;
                        let failed = 0;
                        let skipped = entries.length - pending.length;
                        for (const entry of pending) {
                            if (!dailyForwardArchive.hasPost(entry) || dailyForwardArchive.wasDelivered(source, entry.id, target)) {
                                skipped++;
                                continue;
                            }
                            if (!isConnectedOpen) {
                                failed = entries.length - sent - skipped;
                                break;
                            }
                            try {
                                await forwardWithoutDownload(sock, decodePost(entry), target, config.customFooter, true, config.blockedList, { forwardQuoted: false });
                                recordGroupDelivery(source, entry.id, target);
                                sent++;
                            } catch (error) {
                                failed++;
                                console.warn('[FWD TODAY SEND]', error.code || error.message);
                            }
                            await delay(1500);
                        }
                        await reply(`Aaj ki posts → ${targetLabel}\nSent: ${sent} • Skipped: ${skipped} • Pending/failed: ${failed}`);
                    });
                    return;
                }

                if (cmd === 'fwd' || cmd === 'forward' || cmd === 'frwd' || cmd === 'send') {
                    if (!isQuoted) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Reply Required!*\n\nJis message ko forward karna hai, usko *Reply (Quote)* karein aur likhein: \`${prefix}fwd\``
                        }, { quoted: msg });
                        return;
                    }

                    let targetJidList = [];

                    if (query) {
                        const targetLower = query.toLowerCase();
                        if (targetLower === 'target' || targetLower === 'main') {
                            if (config.targetGroup) targetJidList.push(config.targetGroup);
                        } else if (targetLower === 'source' || targetLower === 'hub') {
                            if (config.sourceGroup) targetJidList.push(config.sourceGroup);
                        } else {
                            const rawTargets = query.split(/[\s,]+/).filter(Boolean);
                            for (const t of rawTargets) {
                                const resolved = resolveGroupJid(t) || formatJid(t);
                                if (resolved) targetJidList.push(resolved);
                            }
                        }
                    } else {
                        if (config.targetGroup) {
                            targetJidList.push(config.targetGroup);
                        } else if (config.routes.length > 0 && config.routes[0].targets.length > 0) {
                            targetJidList.push(config.routes[0].targets[0]);
                        }
                    }

                    if (targetJidList.length === 0) {
                        await sock.sendMessage(from, { text: `❌ Target group set nahi hai! Pehle \`${prefix}settarget\` karein.` }, { quoted: msg });
                        return;
                    }

                    let successCount = 0;
                    for (const tJid of targetJidList) {
                        try {
                            await forwardWithoutDownload(sock, msg, tJid, config.customFooter, true, config.blockedList);
                            recordGroupDelivery(contextInfo?.remoteJid || from, contextInfo?.stanzaId, tJid);
                            successCount++;
                        } catch (err) {}
                    }

                    if (successCount > 0) {
                        await sock.sendMessage(from, {
                            text: `✅ *Forwarded by Youplix Bot!* (${successCount}/${targetJidList.length})\n🎯 Target: ${targetJidList.map(t => `\`${t}\``).join(', ')}`
                        }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: '❌ Forwarding fail ho gayi.' }, { quoted: msg });
                    }
                    return;
                }

                // ==================== STREAM A: MOVIE & SERIES ENGINE ====================
                if (cmd === 'movie' || cmd === 'movies' || cmd === 'film' || cmd === 'series' || cmd === 'webseries' || cmd === 'tvshow' || cmd === 'anime' || cmd === 'bollywood') {
                    if (!query) {
                        await sock.sendMessage(from, {
                            text: `🍿 *YOUPLIX ALL-IN-ONE CINEMA & SERIES ENGINE:*\n\n` +
                                  `🎬 *Movies:* \`${prefix}movie <Movie Name>\` (Hollywood, Bollywood, South Hindi Dubbed, Dual Audio)\n` +
                                  `📺 *Web Series:* \`${prefix}series <Series Name>\` (Complete Seasons, Episodes & ZIP Archive)\n` +
                                  `🌟 *10StarHD:* \`${prefix}10starhd <Movie/Series Name>\` (Dedicated 10StarHD Scraper)\n\n` +
                                  `*Examples:*\n` +
                                  `• \`${prefix}movie Jailer 2\`\n` +
                                  `• \`${prefix}series Mirzapur\`\n` +
                                  `• \`${prefix}series Mirzapur 2 1\` (Season 2 Episode 1)`
                        }, { quoted: msg });
                        return;
                    }

                    const isSeries = ['series', 'webseries', 'tvshow', 'anime'].includes(cmd);
                    const isAnime = (cmd === 'anime');
                    const preferredType = (isSeries || isAnime) ? 'series' : 'movie';

                    let season = 1;
                    let episode = 1;
                    let cleanQuery = query.trim();
                    let hasExplicitSeasonOrEp = false;

                    if (isSeries || isAnime) {
                        const seMatch = cleanQuery.match(/\bs([0-9]{1,2})\s*e([0-9]{1,3})\b/i);
                        const wordsMatch = cleanQuery.match(/\bseason\s*([0-9]{1,2})\s*(?:episode|ep)?\s*([0-9]{1,3})?\b/i);
                        const numMatch = cleanQuery.match(/\b([0-9]{1,2})\s+([0-9]{1,3})$/);
                        const sOnlyMatch = cleanQuery.match(/\b(?:s|season)\s*([0-9]{1,2})\b/i);

                        if (seMatch) {
                            hasExplicitSeasonOrEp = true;
                            season = parseInt(seMatch[1], 10);
                            episode = parseInt(seMatch[2], 10);
                            cleanQuery = cleanQuery.replace(seMatch[0], '').trim();
                        } else if (wordsMatch) {
                            hasExplicitSeasonOrEp = true;
                            season = parseInt(wordsMatch[1], 10);
                            episode = wordsMatch[2] ? parseInt(wordsMatch[2], 10) : 1;
                            cleanQuery = cleanQuery.replace(wordsMatch[0], '').trim();
                        } else if (numMatch) {
                            hasExplicitSeasonOrEp = true;
                            season = parseInt(numMatch[1], 10);
                            episode = parseInt(numMatch[2], 10);
                            cleanQuery = cleanQuery.replace(numMatch[0], '').trim();
                        } else if (sOnlyMatch) {
                            hasExplicitSeasonOrEp = true;
                            season = parseInt(sOnlyMatch[1], 10);
                            episode = 1;
                            cleanQuery = cleanQuery.replace(sOnlyMatch[0], '').trim();
                        }
                    }

                    const searchCategory = isSeries ? 'Series Hub' : 'Cinema Engine';
                    const statusMsg = await sock.sendMessage(from, { text: `🔍 *Searching ${searchCategory} for "${cleanQuery}"${hasExplicitSeasonOrEp ? ` (S${season} E${episode})` : ''}...*\n⏳ _Please wait..._` }, { quoted: msg });
                    let progressMsgKey = statusMsg?.key;
                    const onProgress = createThrottledProgressEditor(sock, from, () => progressMsgKey, cleanQuery);

                    const metaRes = await searchCinemeta(cleanQuery, preferredType);

                    // 1. If user searched a Series without explicit season/episode, show Seasons Selection Card!
                    if (isSeries && !hasExplicitSeasonOrEp && metaRes.success && metaRes.imdbId && Array.isArray(metaRes.videos) && metaRes.videos.length > 0) {
                        const seasonsMap = {};
                        for (const v of metaRes.videos) {
                            if (!v.season || v.season < 1) continue;
                            if (!seasonsMap[v.season]) seasonsMap[v.season] = [];
                            seasonsMap[v.season].push({
                                episode: v.episode || v.number,
                                title: v.name || ('Episode ' + (v.episode || v.number))
                            });
                        }

                        if (Object.keys(seasonsMap).length > 0) {
                            const seasonCard = createSeasonSelectionCard(metaRes, seasonsMap);
                            let seasonMenuKey = statusMsg.key;
                            try {
                                await sock.sendMessage(from, { text: seasonCard, edit: statusMsg.key });
                            } catch (e) {
                                const s = await sock.sendMessage(from, { text: seasonCard }, { quoted: msg });
                                seasonMenuKey = s?.key;
                            }

                            saveUserSession(sender, {
                                type: 'series_flow',
                                step: 'season_select',
                                metadata: metaRes,
                                seasonsMap,
                                menuMsgKey: seasonMenuKey
                            });
                            return;
                        }
                    }

                    // 2. Check download sources for movies or a specific series episode
                    {
                        const type = isSeries ? 'series' : 'movie';
                        const metadata = { ...metaRes, title: metaRes.title || cleanQuery };
                        const streamRes = await searchCinemaSources(metaRes.imdbId, type, season, episode, metadata);

                        if (streamRes.success && streamRes.streams && streamRes.streams.length > 0) {
                            const qualityCard = createMovieQualityCard(metadata, streamRes.streams);
                            let menuKey = statusMsg.key;
                            try {
                                await sock.sendMessage(from, { text: qualityCard, edit: statusMsg.key });
                            } catch (e) {
                                const sentCard = await sock.sendMessage(from, { text: qualityCard }, { quoted: msg });
                                menuKey = sentCard?.key;
                            }

                            saveUserSession(sender, {
                                metadata,
                                isSeries,
                                streams: streamRes.streams,
                                title: isSeries ? `${metadata.title} S${season}E${episode}` : metadata.title,
                                menuMsgKey: menuKey
                            });
                            return;
                        }
                    }

                    // 3. Fallback: If not on Cinemeta or Torrentio has 0 streams (e.g. Hindi Dubbed, Regional, Indian OTT):
                    // Automatically search our Universal Web Scraper across all active sources (VegaMovies, HDHub4u, Bolly4u, FilmyZilla, 10StarHD)
                    try {
                        await sock.sendMessage(from, {
                            text: `⚡ *Searching High-Speed Cloud & CDN for "${cleanQuery}"...*\n⏳ _Please wait 10-20 seconds..._`,
                            edit: progressMsgKey
                        });
                    } catch (e) {}

                    const dlResult = await downloadMovieWebFile(query, null, onProgress);

                    if (!dlResult.success) {
                        await sock.sendMessage(from, { text: dlResult.message || `❌ "${cleanQuery}" nahi mili.` }, { quoted: msg });
                        return;
                    }

                    if (dlResult.filePath || (dlResult.parts && dlResult.parts.length > 0)) {
                        try {
                            const fileParts = (dlResult.parts && dlResult.parts.length > 0)
                                ? dlResult.parts
                                : splitLargeFile(dlResult.filePath, 1950 * 1024 * 1024);

                            if (progressMsgKey) {
                                try {
                                    const { createUploadingCard } = require('./lib/kumail_ui');
                                    const uploadingCard = createUploadingCard(dlResult.fileName || cleanQuery, dlResult.sizeFormatted);
                                    await sock.sendMessage(from, {
                                        text: uploadingCard,
                                        edit: progressMsgKey
                                    });
                                } catch (e) {}
                            }

                            for (let pIdx = 0; pIdx < fileParts.length; pIdx++) {
                                const currentPart = fileParts[pIdx];
                                const partName = path.basename(currentPart);

                                await sock.sendMessage(from, {
                                    document: { url: currentPart },
                                    mimetype: dlResult.mimetype || 'video/x-matroska',
                                    fileName: partName
                                }, { quoted: msg });
                                await delay(2000);
                            }

                            if (progressMsgKey) {
                                try {
                                    await sock.sendMessage(from, { delete: progressMsgKey });
                                } catch (delErr) {}
                            }
                        } catch (sendDocErr) {
                            console.error('Direct movie send error:', sendDocErr.message);
                            await sock.sendMessage(from, { text: `❌ WhatsApp delivery error: ${sendDocErr.message}` }, { quoted: msg });
                        } finally {
                            try {
                                if (dlResult.jobDir && fs.existsSync(dlResult.jobDir)) {
                                    fs.rmSync(dlResult.jobDir, { recursive: true, force: true });
                                } else if (dlResult.filePath && fs.existsSync(dlResult.filePath)) {
                                    fs.unlinkSync(dlResult.filePath);
                                }
                            } catch (e) {}
                        }
                    } else if (dlResult.isLinkOnly) {
                        let movieMsg = `🎬 *${dlResult.fileName}*\n📦 *Size:* ${dlResult.sizeFormatted}\n\n⚡ *High-Speed Direct Download:*\n${dlResult.downloadUrl}`;
                        await sock.sendMessage(from, { text: movieMsg }, { quoted: msg });
                    }
                    return;
                }

                // ==================== STREAM B: ADULT CONTENT & 18+ (/18+, /adult) ====================
                if (cmd === '18+' || cmd === 'adult' || cmd === 'hot') {
                    if (!query) {
                        const adultPortalMenu = 
`╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
     🔞 *YOUPLIX 18+ PORTAL*
     ✨ _PREMIUM ADULT & SERIES_
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯

👑 *INDIAN BOLD WEB SERIES PLATFORMS:*
🎬 *Ullu* — Charmsukh, Palang Tod, Kavita Bhabhi
🎬 *Kooku* — Chull, Suno Sasurji, Anokhi Kahaniya
🎬 *PrimeShots* — Mrs Saxena, Siyapa, Kiss Miss
🎬 *Voovi* — Dhanwan, Rangraliya, Chatpatta
🎬 *Hunters* — Dhamaka, Paro, Kitaab
🎬 *Rabbit Movies* — Sulabh Shauchalay, Mohini
🎬 *Nuefliks, Fliz, HotShots, Besharams, MoodX, Masti Prime*
🎬 *MX Player (Bold)* — Aashram, Mastram, Hello Mini

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
👠 *ADULT STARS & MODELS CATALOG:*
🔥 Mia Khalifa • Sunny Leone • Eva Elfie
🔥 Abella Danger • Lana Rhoades • Kendra Lust
🔥 Riley Reid • Angela White • Emily Willis

━━━━━━━━━━━━━━━━━━━━━━━━━━━━
⚡ *HOW TO SEARCH & DOWNLOAD:*
👉 *Search Model/Star:* \`/18+ mia khalifa\`
👉 *Search Web Series:* \`/18+ ullu charmsukh\`
👉 *Search Platform:* \`/18+ kooku\`
👉 *Direct Video URL:* \`/18+ <adult video link>\`

💡 _Search ke baad numbered list aayegi. Sirf number (1, 2, 3...) bhej kar fast 16-thread download lagayein!_
✨ _POWERED BY YOUPLIX V1_`;

                        await sock.sendMessage(from, { text: adultPortalMenu }, { quoted: msg });
                        return;
                    }

                    // If URL passed: direct high-speed download via yt-dlp + aria2c
                    if (query.startsWith('http://') || query.startsWith('https://')) {
                        const cleanTitle = `Adult_Video_${Date.now()}`;
                        const jobDir = path.join(botEnv.tempDir, `aria2_${Date.now()}`);

                        let progressMsg = await sock.sendMessage(from, { text: `⚡ *Starting 16-Thread Fast Video Download...*` }, { quoted: msg });

                        try {
                            const onProgress = createThrottledProgressEditor(sock, from, () => progressMsg?.key, 'Adult Video', 'Direct Stream');

                            const dlResult = await downloadAdultVideo(query, jobDir, onProgress);
                            if (dlResult?.filePath && fs.existsSync(dlResult.filePath) && fs.statSync(dlResult.filePath).size >= 500 * 1024) {
                                let docCaption = `🔞 *Adult Video Download Complete!*\n⚡ *Downloaded via 16-Thread Fast Engine*\n💾 *Size:* ${formatBytes(dlResult.fileSize)}`;
                                const isFooterOff = !config.customFooter || ['off', 'none', 'clean', 'false', '0'].includes(String(config.customFooter).trim().toLowerCase());
                                if (!isFooterOff) {
                                    docCaption += `\n\n${config.customFooter}`;
                                }

                                await sock.sendMessage(from, {
                                    document: { url: dlResult.filePath },
                                    mimetype: 'video/mp4',
                                    fileName: `${cleanTitle}.mp4`,
                                    caption: docCaption
                                }, { quoted: msg });

                                if (progressMsg?.key) {
                                    try {
                                        await sock.sendMessage(from, {
                                            text: `✅ *${cleanTitle}* delivered! 🍿`,
                                            edit: progressMsg.key
                                        });
                                    } catch (e) {}
                                }
                            } else {
                                await sock.sendMessage(from, { text: `❌ Video download fail ho gaya ya stream unavailable hai.` }, { quoted: msg });
                            }
                        } catch (err) {
                            const cleanErrMsg = err.message.replace(/^(Download error:\s*)+/i, '').trim();
                            await sock.sendMessage(from, { text: `❌ Download error: ${cleanErrMsg}\n💡 _Kripya working direct link ya doosra video try karein._` }, { quoted: msg });
                        } finally {
                            cleanupJobDir(jobDir);
                        }
                        return;
                    }

                    // If search query passed: search catalog (stars & web series)
                    await sock.sendMessage(from, { text: `🔞 *Searching 18+ Adult & Web Series Catalog for: "${query}"...*` }, { quoted: msg });
                    const adultRes = await searchAdultVideos(query);
                    if (adultRes.success && adultRes.results.length > 0) {
                        const cardText = createAdultSelectionCard(query, adultRes.results);
                        const sentCard = await sock.sendMessage(from, { text: cardText }, { quoted: msg });
                        saveUserSession(sender, {
                            type: 'adult',
                            query,
                            items: adultRes.results,
                            menuMsgKey: sentCard?.key
                        });
                    } else {
                        await sock.sendMessage(from, {
                            text: `❌ Koi 18+ video ya web series nahi mili: "*${query}*"\n\n` +
                                  `💡 *Suggestions:*\n` +
                                  `• Star name try karein: \`/18+ mia khalifa\`, \`/18+ eva elfie\`\n` +
                                  `• Platform series: \`/18+ ullu charmsukh\`, \`/18+ kooku\`, \`/18+ primeshots\`\n` +
                                  `• Direct adult video link bhejein: \`/18+ <url>\` direct 16-thread download ke liye!`
                        }, { quoted: msg });
                    }
                    return;
                }

                // ==================== STREAM C: DIRECT URL EXTRACTOR & DOWNLOADER (/link) ====================
                if (cmd === 'link') {
                    if (!query || (!query.startsWith('http://') && !query.startsWith('https://'))) {
                        await sock.sendMessage(from, { text: `📥 *Usage:* \`/link <Direct MP4/M3U8 ya Web URL>\`` }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: `⚡ *Resolving stream and starting 16-Thread Aria2c Download...*` }, { quoted: msg });
                    const extractRes = await extractWithYtDlp(query);
                    const streamUrl = extractRes.success ? extractRes.url : query;
                    const cleanTitle = `Downloaded_Media_${Date.now()}`;
                    const jobDir = path.join(botEnv.tempDir, `aria2_${Date.now()}`);

                    let progressMsg = await sock.sendMessage(from, { text: `⏳ *Connecting Aria2c with 16 connections...*` }, { quoted: msg });

                    try {
                        const onProgress = createThrottledProgressEditor(sock, from, () => progressMsg?.key, cleanTitle, 'High Quality');

                        const dlResult = await downloadWithAria2(streamUrl, jobDir, onProgress);
                        if (dlResult?.filePath && fs.existsSync(dlResult.filePath)) {
                            await sock.sendMessage(from, {
                                document: { url: dlResult.filePath },
                                mimetype: 'video/mp4',
                                fileName: `${cleanTitle}.mp4`,
                                caption: `🎬 *Full-Quality Document Delivery*\n⚡ *Downloaded via Youplix 16-Thread Aria2c*\n💾 *Size:* ${formatBytes(dlResult.fileSize)}`
                            }, { quoted: msg });
                        }
                    } catch (err) {
                        await sock.sendMessage(from, { text: `❌ Aria2c Download Error: ${err.message}` }, { quoted: msg });
                    } finally {
                        cleanupJobDir(jobDir);
                    }
                    return;
                }

                if (cmd === 'scan') {
                    const quoted = contextInfo?.quotedMessage;
                    const image = quoted?.imageMessage;
                    const maxBytes = 5 * 1024 * 1024;
                    if (!image || !['image/jpeg', 'image/png', 'image/webp'].includes(image.mimetype) ||
                        !Number(image.fileLength) || Number(image.fileLength) > maxBytes) {
                        await sock.sendMessage(from, { text: 'Reply to a movie or series poster (JPEG, PNG or WebP, up to 5 MB) with ' + prefix + 'scan.' }, { quoted: msg });
                        return;
                    }
                    if (!config.geminiApiKey) {
                        await sock.sendMessage(from, { text: 'Poster scan requires the bot’s Gemini API key.' }, { quoted: msg });
                        return;
                    }
                    try {
                        const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
                        const stream = await downloadContentFromMessage(image, 'image');
                        const chunks = [];
                        let bytes = 0;
                        for await (const chunk of stream) {
                            bytes += chunk.length;
                            if (bytes > maxBytes) throw new Error('Poster exceeds size limit');
                            chunks.push(chunk);
                        }
                        const result = await identifyPoster(Buffer.concat(chunks), image.mimetype, config.geminiApiKey);
                        const title = typeof result.title === 'string'
                            ? result.title.replace(/\s+/g, ' ').trim().slice(0, 160)
                            : '';
                        const year = /^\d{4}$/.test(result.year) ? String(result.year) : '';
                        const type = result.type === 'series' ? 'series' : 'movie';
                        const search = prefix + type + ' ' + title + (type === 'movie' && year ? ' ' + year : '');
                        const reply = title
                            ? 'Possible match: ' + title + (year ? ' (' + year + ')' : '') +
                              '\nIf correct, send this to find sources:\n' + search
                            : 'Poster ka title identify nahi hua. Clear poster ya title bhejein.';
                        await sock.sendMessage(from, { text: reply }, { quoted: msg });
                    } catch {
                        await sock.sendMessage(from, { text: 'Poster scan failed. Try a clear poster again.' }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'poster' || cmd === 'tmdb') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `🍿 *Usage:* \`${prefix}poster <Movie ya Web Series ka naam>\`` }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: `🔍 *"${query}"* ki details aur HD poster fetch ho rahe hain...` }, { quoted: msg });

                    const movieRes = await searchMovie(query, config.tmdbApiKey);
                    if (!movieRes.success) {
                        await sock.sendMessage(from, { text: movieRes.message }, { quoted: msg });
                        return;
                    }

                    const cleanMovieCaption = cleanCaption(movieRes.caption, config.customFooter, config.blockedList);

                    if (movieRes.posterUrl) {
                        await sock.sendMessage(from, {
                            image: { url: movieRes.posterUrl },
                            caption: `${cleanMovieCaption}\n\n💡 _Tip: Fast download ke liye likhein: \`/movie ${query}\`_`
                        }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: cleanMovieCaption }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'ai' || cmd === 'gemini') {
                    if (!query && !isQuoted) {
                        await sock.sendMessage(from, { text: `🧠 *Usage:* \`${prefix}ai <Aapka Sawal>\`` }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: '⚡ _Gemini AI soch raha hai..._' }, { quoted: msg });

                    const promptText = query || 'Please summarize or explain this message.';
                    const aiRes = await askGemini(promptText, config.geminiApiKey, quotedText);

                    if (aiRes.success) {
                        await sock.sendMessage(from, { text: `🤖 *Gemini AI:*\n\n${aiRes.reply}` }, { quoted: msg });
                    } else {
                        await sock.sendMessage(from, { text: aiRes.message }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'dl' || cmd === 'download' || cmd === 'yt' || cmd === 'ytmp3' || cmd === 'ig' || cmd === 'tt' || cmd === 'fb' || cmd === 'tiktok') {
                    let targetUrl = query;
                    if (!targetUrl && isQuoted && quotedText.startsWith('http')) {
                        targetUrl = quotedText.trim();
                    }

                    if (!targetUrl) {
                        await sock.sendMessage(from, {
                            text: `📥 *Usage:* \`${prefix}${cmd} <Social Media Link>\`\n*Supported:* YouTube, Instagram, TikTok, Facebook.`
                        }, { quoted: msg });
                        return;
                    }

                    await sock.sendMessage(from, { text: '⏳ _Video/Audio download ho rahi hai, please wait..._' }, { quoted: msg });

                    const isAudio = cmd === 'ytmp3';
                    let dlRes;

                    if (cmd === 'yt' || cmd === 'ytmp3') {
                        dlRes = await downloadYouTube(targetUrl, isAudio);
                    } else {
                        dlRes = await downloadMedia(targetUrl, isAudio);
                    }

                    if (!dlRes.success) {
                        await sock.sendMessage(from, { text: dlRes.message || '❌ Media download nahi ho saki.' }, { quoted: msg });
                        return;
                    }

                    try {
                        if (dlRes.isAudio) {
                            await sock.sendMessage(from, {
                                audio: { url: dlRes.videoUrl },
                                mimetype: 'audio/mp4',
                                ptt: false
                            }, { quoted: msg });
                        } else {
                            await sock.sendMessage(from, {
                                video: { url: dlRes.videoUrl },
                                caption: `✅ *${dlRes.platform || 'Media'} Downloaded!*\n📌 *Title:* ${dlRes.title || 'Video'}\n\n${config.customFooter}`
                            }, { quoted: msg });
                        }
                    } catch (mediaErr) {
                        await sock.sendMessage(from, {
                            text: `✅ *Download Link Ready:*\n${dlRes.videoUrl}\n\n${config.customFooter}`
                        }, { quoted: msg });
                    }
                    return;
                }

                if (cmd === 'setfooter' || cmd === 'footer') {
                    if (!query) {
                        const current = config.customFooter || '_Disabled (No Footer)_';
                        await sock.sendMessage(from, { 
                            text: `📝 *Footer Configuration:*\n\n• Apna naya footer likhein: \`${prefix}setfooter <text>\`\n• Footer bilkul band karne ke liye likhein: \`${prefix}setfooter off\` ya \`${prefix}setfooter none\`\n\n*Current Footer:*\n${current}` 
                        }, { quoted: msg });
                        return;
                    }

                    const clean = query.trim();
                    if (['off', 'none', 'clean', 'false', '0'].includes(clean.toLowerCase())) {
                        config.customFooter = '';
                        saveConfig();
                        await sock.sendMessage(from, { text: `✅ *Footer Disabled!* Ab auto & manual forward posts aur documents par koi footer nahi aayega (100% clean).` }, { quoted: msg });
                    } else {
                        config.customFooter = clean;
                        saveConfig();
                        await sock.sendMessage(from, { text: `✅ *Custom Footer Saved!*\n\n${config.customFooter}` }, { quoted: msg });
                    }
                    return;
                }

                // ==================== DOCUMENT & MEDIA RENAME COMMAND ====================
                if (cmd === 'rename' || cmd === 'renamedoc' || cmd === 'renamemedia') {
                    if (!isQuoted) {
                        await sock.sendMessage(from, {
                            text: `⚠️ *Reply Required!*\n\nJis document ya video ka naam badalna hai, usko *Reply (Quote)* karein aur likhein:\n\`${prefix}rename <Naya_Naam.ext>\`\n\n*Misaal:* \`${prefix}rename Chal_Mera_Putt_2019_Clean.mp4\``
                        }, { quoted: msg });
                        return;
                    }

                    if (!query) {
                        await sock.sendMessage(from, { text: `📌 *Usage:* Reply to media with: \`${prefix}rename <NewFileName.mp4>\`` }, { quoted: msg });
                        return;
                    }

                    const quotedMsgObj = contextInfo.quotedMessage;
                    const docMsg = quotedMsgObj?.documentMessage || quotedMsgObj?.documentWithCaptionMessage?.message?.documentMessage;
                    const vidMsg = quotedMsgObj?.videoMessage;
                    const audioMsg = quotedMsgObj?.audioMessage;
                    const imgMsg = quotedMsgObj?.imageMessage;

                    const targetMedia = docMsg || vidMsg || audioMsg || imgMsg;
                    if (!targetMedia) {
                        await sock.sendMessage(from, { text: `❌ Sirf documents, videos ya audio files ko rename kiya ja sakta hai.` }, { quoted: msg });
                        return;
                    }

                    let newName = query.trim();
                    const origFileName = targetMedia.fileName || '';
                    const origExtMatch = origFileName.match(/\.([a-zA-Z0-9]+)$/) || (vidMsg ? ['.mp4', 'mp4'] : (audioMsg ? ['.mp3', 'mp3'] : ['.mp4', 'mp4']));
                    if (!newName.includes('.')) {
                        newName += `.${origExtMatch[1] || 'mp4'}`;
                    }

                    await sock.sendMessage(from, { text: `⏳ *Downloading & renaming file to:*\n📁 \`${newName}\`\n_Thora intezar karein..._` }, { quoted: msg });

                    const tempJobDir = path.join(botEnv.tempDir, `rename_${Date.now()}`);
                    fs.mkdirSync(tempJobDir, { recursive: true });
                    const targetFilePath = path.join(tempJobDir, newName);

                    try {
                        const { downloadMediaMessage } = require('@whiskeysockets/baileys');
                        const buffer = await downloadMediaMessage(
                            { key: { id: contextInfo.stanzaId, remoteJid: from }, message: quotedMsgObj },
                            'buffer',
                            {},
                            { logger: pino({ level: 'silent' }) }
                        );

                        if (!buffer || buffer.length === 0) {
                            throw new Error('Downloaded file buffer was empty.');
                        }

                        fs.writeFileSync(targetFilePath, buffer);
                        const fileMime = targetMedia.mimetype || (newName.endsWith('.mp3') ? 'audio/mpeg' : 'video/mp4');

                        await sock.sendMessage(from, {
                            document: { url: targetFilePath },
                            mimetype: fileMime,
                            fileName: newName,
                            caption: `📁 *Renamed Document:* \`${newName}\`\n💾 *Size:* ${formatBytes(buffer.length)}`
                        }, { quoted: msg });

                    } catch (renErr) {
                        await sock.sendMessage(from, { text: `❌ Rename error: ${renErr.message}` }, { quoted: msg });
                    } finally {
                        cleanupJobDir(tempJobDir);
                    }
                    return;
                }

                if (cmd === 'setgroupname') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setgroupname <Name>\`` }, { quoted: msg });
                        return;
                    }
                    config.groupName = query.trim();
                    saveConfig();
                    await sock.sendMessage(from, { text: `✅ *Group Name Set:* \`${config.groupName}\`` }, { quoted: msg });
                    return;
                }

                if (cmd === 'setserverurl') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setserverurl <URL>\`` }, { quoted: msg });
                        return;
                    }
                    config.serverUrl = query.trim().replace(/\/$/, '');
                    saveConfig();
                    await sock.sendMessage(from, { text: `✅ *Stream Server URL Successfully Saved:* \`${config.serverUrl}\`` }, { quoted: msg });
                    return;
                }

                if (cmd === 'setngrok') {
                    if (!query) {
                        await sock.sendMessage(from, { 
                            text: `⚠️ *Usage:* \`${prefix}setngrok <Authtoken> [StaticDomain]\`` 
                        }, { quoted: msg });
                        return;
                    }
                    const parts = query.split(/\s+/);
                    config.ngrokToken = parts[0];
                    if (parts[1]) config.ngrokDomain = parts[1];
                    saveConfig();
                    await sock.sendMessage(from, { 
                        text: `✅ *Ngrok Setup Saved!*\n\n🔑 *Token:* \`${config.ngrokToken.slice(0, 8)}...\`` 
                    }, { quoted: msg });
                    return;
                }

                if (cmd === 'setgemini') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setgemini <API_KEY>\`` }, { quoted: msg });
                        return;
                    }
                    config.geminiApiKey = query;
                    saveConfig();
                    await sock.sendMessage(from, { text: '✅ Gemini API Key successfully save hogayi!' }, { quoted: msg });
                    return;
                }

                if (cmd === 'settmdb') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}settmdb <API_KEY>\`` }, { quoted: msg });
                        return;
                    }
                    config.tmdbApiKey = query;
                    saveConfig();
                    await sock.sendMessage(from, { text: '✅ TMDB API Key successfully save hogayi!' }, { quoted: msg });
                    return;
                }

                if (cmd === 'setowner') {
                    if (!query) {
                        await sock.sendMessage(from, { text: `⚠️ *Usage:* \`${prefix}setowner <Phone Number>\` (e.g. \`${prefix}setowner 03270321760\` / \`923270321760\`)` }, { quoted: msg });
                        return;
                    }
                    config.ownerNumber = query.trim().replace(/[^0-9]/g, '');
                    saveConfig();
                    await sock.sendMessage(from, { text: `👑 *Owner Number Successfully Set:* \`${config.ownerNumber}\`` }, { quoted: msg });
                    return;
                }

                if (cmd === 'status') {
                    const currentUrl = await getReadyServerUrl();
                    const vipList = getAllVipMembers();
                    const activeVips = vipList.filter(m => !m.isExpired).length;

                    const statusText = `📊 *${config.groupName.toUpperCase()} VIP BOT STATUS:*\n\n` +
                        `👑 *Brand Name:* ${config.groupName}\n` +
                        `👑 *Admin:* ${config.ownerNumber ? '+' + config.ownerNumber : '+447743236156'}\n` +
                        `▶️ *Stream Server:* ${currentUrl}\n` +
                        `🍿 *Movie Archive:* ${moviesLibrary.length} movies in library\n` +
                        `👑 *VIP Subscribers:* ${activeVips} Active (${vipList.length} Total)\n` +
                        `🛡️ *Blocked Items:* ${config.blockedList.length} words/links filtered\n` +
                        `🛡️ *Posters Blocked:* ${config.blockPosters ? 'YES ❌ (Files Only)' : 'NO (Allowed) ✅'}\n` +
                        `🛡️ *Links Blocked:* ${config.blockLinks !== false ? 'YES ✅' : 'NO ❌'}\n` +
                        `📡 *Default Source:* ${config.sourceGroup ? `\`${config.sourceGroup}\` ✅` : 'Not Set ❌'}\n` +
                        `🎯 *Default Target:* ${config.targetGroup ? `\`${config.targetGroup}\` ✅` : 'Not Set ❌'}\n` +
                        `🔀 *Active Routes:* ${config.routes.length} pair(s) configured\n` +
                        `🧠 *Gemini AI:* ${config.geminiApiKey ? 'Configured ✅' : 'Free Mode / Not Set'}\n` +
                        `📥 *Downloader:* Active ✅\n\n` +
                        `Type \`${prefix}routes\` to view all mapped pairs!\nType \`${prefix}menu\` for all commands!`;
                    await sock.sendMessage(from, { text: statusText }, { quoted: msg });
                    return;
                }
            }

            if (isCommand) return;
            if (upsertType && upsertType !== 'notify') return;
            if (forwardedMessageIds.has(msg.key.id)) return;

            let rawMsg = msg.message;
            if (rawMsg?.ephemeralMessage?.message) rawMsg = rawMsg.ephemeralMessage.message;
            if (rawMsg?.viewOnceMessageV2?.message) rawMsg = rawMsg.viewOnceMessageV2.message;
            if (rawMsg?.documentWithCaptionMessage?.message) rawMsg = rawMsg.documentWithCaptionMessage.message;

            const hasMedia = !!(rawMsg?.imageMessage || rawMsg?.videoMessage || rawMsg?.documentMessage || rawMsg?.audioMessage || rawMsg?.stickerMessage);

            // 1. Block posters if blockPosters is enabled
            if (config.blockPosters && rawMsg?.imageMessage && !rawMsg?.documentMessage && !rawMsg?.videoMessage) {
                console.log('🖼️ [POSTER BLOCKED] Skipped poster image as blockPosters is enabled.');
                return;
            }

            // 2. Block competitor links if blockLinks is enabled
            if (config.blockLinks !== false) {
                const hasCompetitorLink = /(chat\.whatsapp\.com|t\.me\/|wa\.me\/settings|joinchat|telegram\.me|bit\.ly)/i.test(text);
                if (hasCompetitorLink) {
                    console.log(`🛡️ [LINK BLOCKED] Post ignored due to competitor link: "${text.slice(0, 40)}..."`);
                    return;
                }
            }

            if (containsBlockedContent(text, config.blockedList)) {
                return;
            }

            if (config.skipPureSpam && !hasMedia && isSpamOnly(text, false, config.blockedList)) {
                return;
            }

            const matchedTargets = new Set();

            if (Array.isArray(config.routes)) {
                for (const route of config.routes) {
                    if (route.source === from && Array.isArray(route.targets)) {
                        route.targets.forEach(t => {
                            if (t && t !== from) matchedTargets.add(t);
                        });
                    }
                }
            }

            if (config.sourceGroup && config.targetGroup && from === config.sourceGroup) {
                if (config.targetGroup !== from) matchedTargets.add(config.targetGroup);
            }

            if (matchedTargets.size > 0) {
                if (!msg.key.id) return;
                const targetList = [];
                for (const target of matchedTargets) {
                    const deliveryKey = JSON.stringify([from, msg.key.id, target]);
                    if (pendingAutoForwards.has(deliveryKey) ||
                        dailyForwardArchive.wasDelivered(from, msg.key.id, target)) continue;
                    pendingAutoForwards.add(deliveryKey);
                    targetList.push({ target, deliveryKey });
                }
                if (!targetList.length) return;
                enqueueForward(async () => {
                    try {
                        const groupName = groupCache[from]?.subject || 'Source Group';
                        console.log(`⚡ [AUTO-FORWARD TRIGGERED] Post in "${groupName}" (${from}) -> ${targetList.length} target(s)`);

                        for (const { target: targetJid, deliveryKey } of targetList) {
                            try {
                                const sendRes = await forwardWithoutDownload(sock, msg, targetJid, config.customFooter, false, config.blockedList);
                                recordGroupDelivery(from, msg.key.id, targetJid);
                                setTimeout(() => pendingAutoForwards.delete(deliveryKey), 600000).unref();
                                if (sendRes?.key?.id) {
                                    forwardedMessageIds.add(sendRes.key.id);
                                    setTimeout(() => forwardedMessageIds.delete(sendRes.key.id), 120000);
                                }
                                const tgtName = groupCache[targetJid]?.subject || 'Target';
                                console.log(`✅ [SUCCESS] Forwarded to "${tgtName}" (${targetJid})`);
                            } catch (forwardErr) {
                                pendingAutoForwards.delete(deliveryKey);
                                console.error(`❌ Forward error to ${targetJid}:`, forwardErr.message);
                            }
                            // Anti-spam pacing delay between forwards to keep WhatsApp sessions safe from 401 unlink
                            await delay(1500);
                        }
                    } catch (err) {
                        console.error('❌ Auto-Forwarding error:', err.message);
                    }
                });
            }
        } catch (msgErr) {
            console.error(`❌ [MSG HANDLER ERROR ${botEnv.botName}]:`, msgErr?.message || msgErr);
        }
    }

    sock.ev.on('messages.delete', event => {
        try {
            for (const key of event.keys || []) dailyForwardArchive.remove(key);
        } catch (error) {
            console.warn('[FWD TODAY ARCHIVE]', error.code || error.message);
        }
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (!messages || messages.length === 0) return;
        for (const msg of messages) {
            if (!msg.message) continue;
            try { dailyForwardArchive.capture(msg); } catch (error) {
                console.warn('[FWD TODAY ARCHIVE]', error.code || error.message);
            }
            // Run each incoming message/command independently so long downloads never freeze other commands!
            handleIncomingMessage(msg, type).catch((err) => {
                console.error(`❌ [UPSERT DISPATCH ERROR]:`, err?.message || err);
            });
        }
    });
}

startBot();
