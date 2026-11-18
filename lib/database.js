/**
 * Youplix V1 - Isolated JSON Database per Bot Instance
 * Enforces 100% database isolation:
 * - No shared writable database instances
 * - Independent VIP records
 * - Independent forwarding routes
 * - Independent message history & message queues
 * - Independent backups per bot
 */

const fs = require('fs');
const path = require('path');

class IsolatedDatabase {
    constructor(envPaths) {
        this.envPaths = envPaths;
        this.dbFile = envPaths.databaseFile;
        this.backupsDir = envPaths.backupsDir;
        this.botName = envPaths.botName;
        this.isMain = envPaths.isMain;

        this._ensureDirectories();
        this.data = this._loadInitial();
    }

    _ensureDirectories() {
        if (!fs.existsSync(this.envPaths.databaseDir)) {
            fs.mkdirSync(this.envPaths.databaseDir, { recursive: true });
        }
        if (!fs.existsSync(this.backupsDir)) {
            fs.mkdirSync(this.backupsDir, { recursive: true });
        }
    }

    _getDefaultSchema() {
        return {
            botName: this.botName,
            isMain: this.isMain,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            settings: {
                prefix: '.',
                groupName: this.isMain ? 'Youplix Main' : `Youplix ${this.botName}`,
                ownerNumber: '',
                pairingNumber: '',
                customFooter: '🎬 *Posted By Youplix*\n📞 03270321760',
                filterAds: true,
                skipPureSpam: true,
                blockedList: []
            },
            vipMembers: [],
            routes: [],
            messageQueue: [],
            messageHistory: [],
            moviesLibrary: [],
            managedClients: [] // Used only by the main bot
        };
    }

    _loadInitial() {
        if (fs.existsSync(this.dbFile)) {
            try {
                const raw = fs.readFileSync(this.dbFile, 'utf-8');
                const parsed = JSON.parse(raw);
                return { ...this._getDefaultSchema(), ...parsed };
            } catch (err) {
                console.error(`[DB LOAD ERROR ${this.botName}]: Corrupted database. Creating backup and reinitializing:`, err.message);
                this._emergencyBackup();
                return this._getDefaultSchema();
            }
        }
        const initial = this._getDefaultSchema();
        this._saveToDisk(initial);
        return initial;
    }

    _emergencyBackup() {
        if (fs.existsSync(this.dbFile)) {
            try {
                const corruptBackup = path.join(this.backupsDir, `corrupt-${Date.now()}.json`);
                fs.copyFileSync(this.dbFile, corruptBackup);
            } catch (e) {}
        }
    }

    /**
     * Atomic write to disk using temp file + rename
     */
    _saveToDisk(dataToSave) {
        if (dataToSave) {
            this.data = dataToSave;
        }
        if (this.data) {
            this.data.updatedAt = Date.now();
        }
        const payload = JSON.stringify(this.data || dataToSave || {}, null, 2);
        const tempPath = `${this.dbFile}.${Date.now()}.tmp`;

        try {
            fs.writeFileSync(tempPath, payload, 'utf-8');
            fs.renameSync(tempPath, this.dbFile);
        } catch (err) {
            // If rename fails (e.g. cross-device on some systems), fallback to direct write
            try {
                fs.writeFileSync(this.dbFile, payload, 'utf-8');
            } catch (writeErr) {
                console.error(`[DB SAVE ERROR ${this.botName}]:`, writeErr.message);
                throw writeErr;
            }
            if (fs.existsSync(tempPath)) {
                try { fs.unlinkSync(tempPath); } catch (e) {}
            }
        }
    }

    /**
     * Create isolated backup for this bot instance
     */
    createBackup(reason = 'manual') {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `backup-${timestamp}-${reason}.json`;
        const targetPath = path.join(this.backupsDir, filename);

        try {
            fs.writeFileSync(targetPath, JSON.stringify(this.data, null, 2), 'utf-8');
            this._pruneOldBackups(20);
            return { success: true, file: targetPath, filename };
        } catch (e) {
            console.error(`[DB BACKUP ERROR ${this.botName}]:`, e.message);
            return { success: false, error: e.message };
        }
    }

    _pruneOldBackups(maxKeep = 20) {
        try {
            const files = fs.readdirSync(this.backupsDir)
                .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
                .map(f => ({ name: f, path: path.join(this.backupsDir, f), time: fs.statSync(path.join(this.backupsDir, f)).mtimeMs }))
                .sort((a, b) => b.time - a.time);

            if (files.length > maxKeep) {
                const toRemove = files.slice(maxKeep);
                for (const item of toRemove) {
                    try { fs.unlinkSync(item.path); } catch (e) {}
                }
            }
        } catch (e) {}
    }

    listBackups() {
        try {
            return fs.readdirSync(this.backupsDir)
                .filter(f => f.endsWith('.json'))
                .map(f => {
                    const stat = fs.statSync(path.join(this.backupsDir, f));
                    return { filename: f, size: stat.size, createdAt: stat.mtime };
                });
        } catch (e) {
            return [];
        }
    }

    // ==================== SETTINGS ====================
    getSettings() {
        return { ...this.data.settings };
    }

    updateSettings(newSettings) {
        this.data.settings = { ...this.data.settings, ...newSettings };
        this._saveToDisk();
        return this.getSettings();
    }

    // ==================== VIP MANAGEMENT ====================
    getAllVipMembers() {
        const now = Date.now();
        return (this.data.vipMembers || []).map(m => {
            const daysLeft = Math.ceil((m.expiryDate - now) / (1000 * 60 * 60 * 24));
            return {
                ...m,
                daysLeft: daysLeft > 0 ? daysLeft : 0,
                isExpired: daysLeft <= 0
            };
        });
    }

    getVipMember(query) {
        if (!query) return null;
        const clean = query.trim().toLowerCase();
        return (this.data.vipMembers || []).find(m => 
            (m.jid && m.jid.toLowerCase() === clean) ||
            (m.phone && m.phone.includes(clean)) ||
            (m.name && m.name.toLowerCase().includes(clean))
        ) || null;
    }

    addVipMember(phoneOrJid, days = 30, amount = 200, name = 'Member', plan = 'VIP Monthly') {
        let clean = (phoneOrJid || '').trim();
        const rawPhone = clean.replace(/[^0-9]/g, '');
        const jid = clean.includes('@') ? clean : `${rawPhone}@s.whatsapp.net`;
        const durationMs = (parseInt(days, 10) || 30) * 24 * 60 * 60 * 1000;
        const now = Date.now();

        if (!this.data.vipMembers) this.data.vipMembers = [];

        let existing = this.data.vipMembers.find(m => m.jid === jid || m.phone === rawPhone);

        if (existing) {
            const baseTime = (existing.expiryDate > now && existing.status === 'active') ? existing.expiryDate : now;
            existing.expiryDate = baseTime + durationMs;
            existing.amount = parseInt(amount, 10) || existing.amount || 200;
            if (name && name !== 'Member') existing.name = name;
            existing.status = 'active';
            existing.reminderSent = false;
            existing.expiredNotified = false;
            existing.updatedAt = now;
            this._saveToDisk();
            return { success: true, isNew: false, member: existing };
        } else {
            const newMember = {
                jid,
                phone: rawPhone,
                name: name || 'Member',
                plan,
                amount: parseInt(amount, 10) || 200,
                startDate: now,
                expiryDate: now + durationMs,
                durationDays: parseInt(days, 10) || 30,
                status: 'active',
                reminderSent: false,
                expiredNotified: false,
                createdAt: now
            };
            this.data.vipMembers.push(newMember);
            this._saveToDisk();
            return { success: true, isNew: true, member: newMember };
        }
    }

    removeVipMember(query) {
        if (!query) return { success: false, message: 'Query required' };
        const clean = query.trim().toLowerCase();
        const initialLen = (this.data.vipMembers || []).length;
        this.data.vipMembers = (this.data.vipMembers || []).filter(m => 
            !(m.phone && m.phone.includes(clean)) &&
            !(m.jid && m.jid.toLowerCase() === clean) &&
            !(m.name && m.name.toLowerCase().includes(clean))
        );
        if (this.data.vipMembers.length < initialLen) {
            this._saveToDisk();
            return { success: true, removedCount: initialLen - this.data.vipMembers.length };
        }
        return { success: false, message: 'No matching VIP member found' };
    }

    // ==================== FORWARDING ROUTES ====================
    getRoutes() {
        return [...(this.data.routes || [])];
    }

    addRoute(source, target) {
        if (!source || !target) return { success: false, error: 'Source and target required' };
        if (!this.data.routes) this.data.routes = [];

        let existing = this.data.routes.find(r => r.source === source);
        if (existing) {
            if (!existing.targets.includes(target)) {
                existing.targets.push(target);
            }
        } else {
            this.data.routes.push({
                source,
                targets: [target],
                createdAt: Date.now()
            });
        }
        this._saveToDisk();
        return { success: true, routes: this.data.routes };
    }

    removeRoute(indexOrSource) {
        if (!this.data.routes) return { success: false };
        const idx = parseInt(indexOrSource, 10);
        if (!isNaN(idx) && idx >= 0 && idx < this.data.routes.length) {
            const removed = this.data.routes.splice(idx, 1);
            this._saveToDisk();
            return { success: true, removed: removed[0] };
        }
        const prevLen = this.data.routes.length;
        this.data.routes = this.data.routes.filter(r => r.source !== indexOrSource);
        if (this.data.routes.length < prevLen) {
            this._saveToDisk();
            return { success: true };
        }
        return { success: false, error: 'Route not found' };
    }

    clearRoutes() {
        this.data.routes = [];
        this._saveToDisk();
        return { success: true };
    }

    // ==================== MESSAGE QUEUE & HISTORY ====================
    enqueueMessage(item) {
        if (!this.data.messageQueue) this.data.messageQueue = [];
        const entry = {
            id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            timestamp: Date.now(),
            payload: item,
            status: 'pending'
        };
        this.data.messageQueue.push(entry);
        this._saveToDisk();
        return entry;
    }

    dequeueMessage() {
        if (!this.data.messageQueue || this.data.messageQueue.length === 0) return null;
        const item = this.data.messageQueue.shift();
        this._saveToDisk();
        return item;
    }

    getMessageQueue() {
        return [...(this.data.messageQueue || [])];
    }

    addMessageHistory(item) {
        if (!this.data.messageHistory) this.data.messageHistory = [];
        const entry = {
            id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            timestamp: Date.now(),
            ...item
        };
        this.data.messageHistory.push(entry);
        // Keep last 1000 history entries
        if (this.data.messageHistory.length > 1000) {
            this.data.messageHistory = this.data.messageHistory.slice(-1000);
        }
        this._saveToDisk();
        return entry;
    }

    getMessageHistory(limit = 100) {
        return (this.data.messageHistory || []).slice(-limit);
    }

    // ==================== MOVIES ARCHIVE ====================
    addMovie(movie) {
        if (!this.data.moviesLibrary) this.data.moviesLibrary = [];
        this.data.moviesLibrary.push({
            ...movie,
            addedAt: Date.now()
        });
        if (this.data.moviesLibrary.length > 500) {
            this.data.moviesLibrary = this.data.moviesLibrary.slice(-500);
        }
        this._saveToDisk();
    }

    getMovies() {
        return [...(this.data.moviesLibrary || [])];
    }

    // ==================== CENTRAL MANAGED CLIENTS (MAIN BOT ONLY) ====================
    getManagedClients() {
        if (!this.isMain) return [];
        return [...(this.data.managedClients || [])];
    }

    addManagedClient(clientRecord) {
        if (!this.isMain) throw new Error('Only the Main Bot can manage client bot records');
        if (!this.data.managedClients) this.data.managedClients = [];

        const existingIdx = this.data.managedClients.findIndex(c => c.name === clientRecord.name);
        if (existingIdx >= 0) {
            this.data.managedClients[existingIdx] = {
                ...this.data.managedClients[existingIdx],
                ...clientRecord,
                updatedAt: Date.now()
            };
        } else {
            this.data.managedClients.push({
                ...clientRecord,
                createdAt: Date.now(),
                updatedAt: Date.now()
            });
        }
        this._saveToDisk();
    }

    removeManagedClient(clientName) {
        if (!this.isMain) throw new Error('Only the Main Bot can manage client bot records');
        if (!this.data.managedClients) return false;
        const initialLen = this.data.managedClients.length;
        this.data.managedClients = this.data.managedClients.filter(c => c.name !== clientName);
        if (this.data.managedClients.length < initialLen) {
            this._saveToDisk();
            return true;
        }
        return false;
    }

    getStats() {
        return {
            botName: this.botName,
            isMain: this.isMain,
            vipCount: (this.data.vipMembers || []).length,
            routesCount: (this.data.routes || []).length,
            queueLength: (this.data.messageQueue || []).length,
            historyCount: (this.data.messageHistory || []).length,
            moviesCount: (this.data.moviesLibrary || []).length,
            managedClientsCount: (this.data.managedClients || []).length,
            backupsCount: this.listBackups().length,
            dbSizeBytes: fs.existsSync(this.dbFile) ? fs.statSync(this.dbFile).size : 0
        };
    }
}

function createDatabase(envPaths) {
    return new IsolatedDatabase(envPaths);
}

module.exports = {
    IsolatedDatabase,
    createDatabase
};
