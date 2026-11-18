/**
 * Youplix V1 - Menu Navigation State & Flow Controller
 * Manages user navigation sessions, isolated per-user/chat states, and input routing.
 */

const MENU_CONFIG = require('./menuConfig');
const { renderPageByIndex, renderMainMenu } = require('./menuRenderer');

const menuSessions = new Map();

/**
 * Generate unique composite session key
 */
function getSessionKey(senderJid, chatJid) {
    const s = String(senderJid || '').replace(/[^a-zA-Z0-9@._-]/g, '');
    const c = String(chatJid || '').replace(/[^a-zA-Z0-9@._-]/g, '');
    return `${c}_${s}`;
}

/**
 * Clean up expired menu sessions periodically
 */
function cleanupExpiredSessions() {
    const now = Date.now();
    for (const [key, session] of menuSessions.entries()) {
        if (now - session.lastActive > MENU_CONFIG.ttlMs) {
            menuSessions.delete(key);
        }
    }
}

/**
 * Start or reset a menu session for a user
 */
function startMenuSession(senderJid, chatJid, options = {}) {
    cleanupExpiredSessions();
    const key = getSessionKey(senderJid, chatJid);
    const session = {
        senderJid,
        chatJid,
        page: options.page || 1,
        history: [],
        messageKey: options.messageKey || null,
        isOwner: Boolean(options.isOwner),
        prefix: options.prefix || '.',
        ownerName: options.ownerName || MENU_CONFIG.branding.defaultOwnerName,
        lastActive: Date.now()
    };
    menuSessions.set(key, session);
    return session;
}

/**
 * Get active session if valid
 */
function getMenuSession(senderJid, chatJid) {
    const key = getSessionKey(senderJid, chatJid);
    const session = menuSessions.get(key);
    if (!session) return null;

    if (Date.now() - session.lastActive > MENU_CONFIG.ttlMs) {
        menuSessions.delete(key);
        return null;
    }
    return session;
}

/**
 * Check if user has an active session
 */
function hasActiveMenuSession(senderJid, chatJid) {
    return getMenuSession(senderJid, chatJid) !== null;
}

/**
 * Clear a specific user's session
 */
function clearMenuSession(senderJid, chatJid) {
    const key = getSessionKey(senderJid, chatJid);
    menuSessions.delete(key);
}

/**
 * Update the stored message key for in-place edit
 */
function setMenuMessageKey(senderJid, chatJid, messageKey) {
    const session = getMenuSession(senderJid, chatJid);
    if (session) {
        session.messageKey = messageKey;
    }
}

/**
 * Process incoming text when user might be navigating the menu
 * Returns null if not handled, or an action object if handled.
 */
function handleMenuNavigation(senderJid, chatJid, rawText, isOwner, config = {}) {
    const session = getMenuSession(senderJid, chatJid);
    if (!session) return null;

    const trimmed = (rawText || '').trim();

    // If message is a bot command (starts with prefix), do not intercept
    const prefix = session.prefix || config.prefix || '.';
    if (trimmed.startsWith(prefix) || trimmed.startsWith('/') || trimmed.startsWith('!')) {
        return null;
    }

    // Only process plain numbers
    if (!/^[0-9]+$/.test(trimmed)) {
        return null;
    }

    const num = parseInt(trimmed, 10);
    session.lastActive = Date.now();

    const renderOpts = {
        prefix,
        isOwner: session.isOwner || isOwner,
        ownerName: session.ownerName || config.ownerNumber || MENU_CONFIG.branding.defaultOwnerName
    };

    // Control: 0 -> Return to Main Dashboard
    if (num === 0) {
        session.history.push(session.page);
        session.page = 1;
        return {
            handled: true,
            page: 1,
            text: renderPageByIndex(1, renderOpts),
            editKey: session.messageKey
        };
    }

    // Control: 99 -> Previous Page
    if (num === 99) {
        const prevPage = session.history.length > 0 ? session.history.pop() : 1;
        session.page = prevPage;
        return {
            handled: true,
            page: prevPage,
            text: renderPageByIndex(prevPage, renderOpts),
            editKey: session.messageKey
        };
    }

    // Category Selection (1 - 8)
    if (num >= 1 && num <= 8) {
        const cat = MENU_CONFIG.categories.find(c => c.id === num);
        if (!cat) {
            return {
                handled: true,
                isError: true,
                text: `⚠️ *Category not found.* Reply with *1* to *8* to select, or *0* for Main Dashboard.`
            };
        }

        // Access check for owner-restricted categories
        const userHasAccess = (session.isOwner || isOwner);
        if (cat.ownerOnly && !userHasAccess) {
            return {
                handled: true,
                isError: true,
                text: `🔒 *ACCESS RESTRICTED*\n\nCategory *"${cat.title}"* sirf Bot Admin/Owner ke liye makhsoos hai.\n\n✨ *Public Categories:*\n• Reply *1* ➔ 🎬 Cinema & Movies\n• Reply *6* ➔ 📥 Downloads & Media\n• Reply *7* ➔ 🧠 AI Assistant\n• Reply *0* ➔ 🏆 Main Dashboard`
            };
        }

        session.history.push(session.page);
        session.page = cat.page;

        return {
            handled: true,
            page: cat.page,
            text: renderPageByIndex(cat.page, renderOpts),
            editKey: session.messageKey
        };
    }

    // Out of range number
    return {
        handled: true,
        isError: true,
        text: `⚠️ *Invalid Option (${trimmed}):*\n\nReply with a number:\n• *1* - *8* ➔ Open Category\n• *0* ➔ Main Dashboard\n• *99* ➔ Previous Page`
    };
}

module.exports = {
    getSessionKey,
    startMenuSession,
    getMenuSession,
    hasActiveMenuSession,
    clearMenuSession,
    setMenuMessageKey,
    handleMenuNavigation,
    menuSessions
};
