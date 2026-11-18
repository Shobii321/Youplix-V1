/**
 * Youplix V1 - Premium Black & Gold Menu Configuration
 * Centralized theme, metadata, and category definitions
 */

const MENU_CONFIG = {
    branding: {
        title: 'YOUPLIX PRO',
        subtitle: 'PREMIUM CINEMA',
        fullTitle: '👑 YOUPLIX PRO CINEMA',
        footer: '✨ _POWERED BY YOUPLIX V1_',
        engine: '16-Thread',
        defaultOwnerName: 'Configured Owner'
    },
    ttlMs: 5 * 60 * 1000, // 5 minutes session timeout
    categories: [
        { id: 1, page: 2, title: 'Cinema & Movies', icon: '🎬', ownerOnly: false },
        { id: 2, page: 3, title: 'Forwarding System', icon: '🔀', ownerOnly: true },
        { id: 3, page: 4, title: 'Filters & Protection', icon: '🛡️', ownerOnly: true },
        { id: 4, page: 5, title: 'VIP Membership', icon: '👑', ownerOnly: true },
        { id: 5, page: 6, title: 'Client Bot Network', icon: '🤖', ownerOnly: true },
        { id: 6, page: 7, title: 'Downloads & Media', icon: '📥', ownerOnly: false },
        { id: 7, page: 8, title: 'AI Assistant', icon: '🧠', ownerOnly: false },
        { id: 8, page: 9, title: 'System & Settings', icon: '⚙️', ownerOnly: true }
    ]
};

module.exports = MENU_CONFIG;
