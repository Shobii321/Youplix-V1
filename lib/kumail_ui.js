/**
 * Youplix V1 - Interactive WhatsApp Command Router & Quality Selection Card UI (lib/kumail_ui.js)
 * Manages user interactive state sessions, quality selection cards, and live progress cards.
 */

const userSessions = new Map();

// Session expiry timeout: 10 minutes
const SESSION_TTL_MS = 10 * 60 * 1000;

function saveUserSession(senderJid, data) {
    userSessions.set(senderJid, {
        ...data,
        createdAt: Date.now()
    });
}

function getUserSession(senderJid) {
    const session = userSessions.get(senderJid);
    if (!session) return null;
    if (Date.now() - session.createdAt > SESSION_TTL_MS) {
        userSessions.delete(senderJid);
        return null;
    }
    return session;
}

function clearUserSession(senderJid) {
    userSessions.delete(senderJid);
}

/**
 * Format Interactive Quality Card for WhatsApp
 */
function createMovieQualityCard(metadata, streams) {
    let card = `🎬 *${metadata.title}* ${metadata.year && metadata.year !== 'N/A' ? `(${metadata.year})` : ''}\n`;
    if (metadata.rating && metadata.rating !== 'N/A') card += `⭐ *Rating:* ${metadata.rating}\n`;
    card += `━━━━━━━━━━━━━━━━━━━━━\n`;
    card += `📥 *SELECT DOWNLOAD QUALITY (Aria2c <2GB Safe):*\n\n`;

    streams.forEach((s, index) => {
        const num = index + 1;
        let qualityBadge = '⚡';
        if (s.quality === '4K') qualityBadge = '👑';
        else if (s.quality === '1080p') qualityBadge = '🌟';
        else if (s.quality === '720p') qualityBadge = '🔥';
        else if (s.quality === '480p') qualityBadge = '📱';

        const seedText = s.isDirect ? '🚀 Direct Fast Server' : `👤 ${s.seeds} Seeds`;
        card += `*[${num}]* ${qualityBadge} *${s.quality}* • ${seedText} • 💾 ${s.size}\n`;
    });

    card += `\n👉 *Reply with number (1, 2, or 3) to start fast download!*`;
    card += `\n⏱️ _Selection active for 10 minutes._`;
    return card;
}

/**
 * Format Realtime Progress Card for WhatsApp
 */
function createProgressCard(title, quality, progress) {
    const slider = progress.slider || '────────────';
    const percent = progress.percent !== undefined ? progress.percent.toFixed(1) : '0.0';
    const speed = progress.speed || 'Connecting...';
    const eta = progress.eta || 'N/A';
    const downloaded = progress.downloaded || '0 MB';
    const total = progress.total || 'Calculating...';
    const peers = progress.peers || '16';

    const statusHeader = progress.isMetadata 
        ? `🔍 *Finding DHT Peers & Metadata...*` 
        : `⚡ *Downloading with 16 Parallel Connections*`;

    return `📥 *YOUPLIX HIGH-SPEED CINEMA ENGINE* 🎬
📌 *Title:* *${title}* [${quality}]

${statusHeader}
[${slider}] ${percent}%

📊 *Progress:* ${downloaded} / ${total}
⚡ *Speed:* ${speed}
⏳ *ETA:* ${eta}
👥 *Connected Peers:* ${peers} Seeds
🚀 *Engine:* Aria2c 16-Thread Multi-Source`;
}

/**
 * Format luxury WhatsApp 18+ selection card
 */
function createAdultSelectionCard(query, items) {
    let card = 
`╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
     🔞 *YOUPLIX 18+ CINEMA*
     ✨ _PREMIUM ADULT CATALOG_
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯

🔍 *Search Results for:* "${query}"
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📥 *SELECT VIDEO TO DOWNLOAD:*
`;

    items.forEach((item, idx) => {
        const title = item.title.replace(/\s+/g, ' ').trim();
        const duration = item.duration ? `⏱️ ${item.duration}` : '⏱️ Full Video';
        const quality = item.quality ? `🌟 ${item.quality}` : '🌟 1080p';
        const source = item.source ? ` • 🏷️ ${item.source}` : '';
        card += `\n*[${idx + 1}]* 🔥 ${title}\n${duration} • ${quality}${source}\n`;
    });

    card += 
`━━━━━━━━━━━━━━━━━━━━━━━━━━━━
👉 *Reply with number (1, 2, 3...) to start fast download!*
⚡ _Aria2c IDM-Grade 16-Thread engine will deliver clean video document._
✨ _POWERED BY YOUPLIX V1_`;

    return card;
}

/**
 * Check if incoming text is a selection number for an active session
 */
function checkUserSelection(senderJid, text) {
    const session = getUserSession(senderJid);
    if (!session) return null;

    const list = session.streams || session.items;
    if (!list || !Array.isArray(list) || list.length === 0) return null;

    const clean = text.trim();
    const index = parseInt(clean, 10) - 1;

    if (!isNaN(index) && index >= 0 && index < list.length) {
        const chosen = list[index];
        clearUserSession(senderJid);
        return {
            session,
            stream: chosen,
            item: chosen,
            index: index + 1
        };
    }
    return null;
}

module.exports = {
    saveUserSession,
    getUserSession,
    clearUserSession,
    createMovieQualityCard,
    createProgressCard,
    createAdultSelectionCard,
    checkUserSelection
};
