/**
 * Youplix V1 - Isolated Logger per Bot Instance
 * Ensures every bot logs only to its own directory and masks sensitive credentials.
 */

const fs = require('fs');
const path = require('path');

function maskSensitive(text) {
    if (typeof text !== 'string') {
        try {
            text = JSON.stringify(text);
        } catch (e) {
            text = String(text);
        }
    }
    // Mask base64 session tokens and Youplix~ strings
    return text
        .replace(/(Youplix~|Session~|BAILEYS~)[a-zA-Z0-9+/=]{15,}/gi, '$1[MASKED_SESSION]')
        .replace(/"(macKey|encKey|clientStaticKeypair|noiseKey|pairingEphemeralKeyPair)":\s*"[^"]+"/gi, '"$1":"[MASKED_KEY]"')
        .replace(/geminiApiKey['":\s]+['"]([^'"]+)['"]/gi, 'geminiApiKey: "[MASKED_API_KEY]"')
        .replace(/ngrokToken['":\s]+['"]([^'"]+)['"]/gi, 'ngrokToken: "[MASKED_TOKEN]"');
}

class IsolatedLogger {
    constructor(envPaths) {
        this.botName = envPaths.botName;
        this.logFile = envPaths.logFile;
        this.errorLogFile = envPaths.errorLogFile;
        this.logsDir = envPaths.logsDir;

        if (!fs.existsSync(this.logsDir)) {
            try { fs.mkdirSync(this.logsDir, { recursive: true }); } catch (e) {}
        }
    }

    _write(targetFile, level, message, ...args) {
        const timestamp = new Date().toISOString();
        let formattedArgs = '';
        if (args.length > 0) {
            formattedArgs = ' ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
        }
        const rawLine = `[${timestamp}] [${level}] [${this.botName}] ${message}${formattedArgs}\n`;
        const sanitizedLine = maskSensitive(rawLine);

        try {
            fs.appendFileSync(targetFile, sanitizedLine, 'utf-8');
        } catch (e) {
            // Fallback console if write fails
            console.error(`[LOGGER FAILURE ${this.botName}]:`, e.message);
        }

        // Also output to stdout / stderr for PM2 capturing
        if (level === 'ERROR') {
            process.stderr.write(sanitizedLine);
        } else {
            process.stdout.write(sanitizedLine);
        }
    }

    info(msg, ...args) {
        this._write(this.logFile, 'INFO', msg, ...args);
    }

    warn(msg, ...args) {
        this._write(this.logFile, 'WARN', msg, ...args);
    }

    error(msg, ...args) {
        this._write(this.errorLogFile, 'ERROR', msg, ...args);
    }

    debug(msg, ...args) {
        this._write(this.logFile, 'DEBUG', msg, ...args);
    }

    /**
     * Read recent logs safely (tail N lines)
     */
    getRecentLogs(lines = 30) {
        try {
            if (!fs.existsSync(this.logFile)) {
                return 'No log entries yet.';
            }
            const content = fs.readFileSync(this.logFile, 'utf-8');
            const allLines = content.split('\n').filter(Boolean);
            const tail = allLines.slice(-lines);
            return tail.join('\n');
        } catch (e) {
            return `Failed to read logs: ${e.message}`;
        }
    }
}

function createLogger(envPaths) {
    return new IsolatedLogger(envPaths);
}

module.exports = {
    IsolatedLogger,
    createLogger,
    maskSensitive
};
