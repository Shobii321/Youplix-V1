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
 * Format Interactive Quality Card for WhatsApp (Supports up to 10 sources)
 */
function createMovieQualityCard(metadata, streams) {
    let card = `🎬 *${metadata.title}* ${metadata.year && metadata.year !== 'N/A' ? `(${metadata.year})` : ''}\n`;
    if (metadata.rating && metadata.rating !== 'N/A') card += `⭐ *Rating:* ${metadata.rating}\n`;
    card += `━━━━━━━━━━━━━━━━━━━━━\n`;
    card += `📥 *SELECT DOWNLOAD QUALITY & SERVER (Aria2c ${streams.length} High-Speed Streams):*\n\n`;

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

    card += `\n👉 *Reply with number (1 - ${streams.length}) to start fast download!*`;
    card += `\n⏱️ _Selection active for 10 minutes._`;
    return card;
}

/**
 * Format Season Selection Card for TV Series
 */
function createSeasonSelectionCard(metadata, seasonsMap) {
    const seasons = Object.keys(seasonsMap).map(Number).sort((a, b) => a - b);
    let card = `🎬 *${metadata.title}* ${metadata.year && metadata.year !== 'N/A' ? `(${metadata.year})` : ''}\n`;
    if (metadata.rating && metadata.rating !== 'N/A') card += `⭐ *Rating:* ${metadata.rating}\n`;
    card += `━━━━━━━━━━━━━━━━━━━━━\n`;
    card += `📂 *SELECT SEASON TO EXPLORE:*\n\n`;

    seasons.forEach((s) => {
        const epCount = seasonsMap[s]?.length || 0;
        card += `*[${s}]* 📁 *Season ${s}* • (${epCount} Episodes)\n`;
    });

    card += `\n━━━━━━━━━━━━━━━━━━━━━\n`;
    card += `📦 *Reply "0" or "ZIP"* ➔ Full Series Archive (.zip)\n`;
    card += `👉 *Reply with Season Number (e.g. 1)* to view episodes list!\n`;
    card += `⏱️ _Selection active for 10 minutes._`;
    return card;
}

/**
 * Format Episode Selection Card for a specific Season (with pagination)
 */
function createEpisodeSelectionCard(metadata, season, episodes, page = 1, pageSize = 8) {
    const totalEpisodes = episodes.length;
    const totalPages = Math.ceil(totalEpisodes / pageSize) || 1;
    const currentPage = Math.max(1, Math.min(page, totalPages));
    const startIdx = (currentPage - 1) * pageSize;
    const pageEpisodes = episodes.slice(startIdx, startIdx + pageSize);

    let card = `🎬 *${metadata.title} — Season ${season}*\n`;
    card += `📄 *Page [${currentPage}/${totalPages}]* • 📁 ${totalEpisodes} Episodes Total\n`;
    card += `━━━━━━━━━━━━━━━━━━━━━\n`;
    card += `📺 *SELECT EPISODE TO DOWNLOAD:*\n\n`;

    pageEpisodes.forEach((ep) => {
        const epNum = ep.episode;
        const epTitle = ep.title ? ep.title.slice(0, 45) : `Episode ${epNum}`;
        card += `*[${epNum}]* 📺 *Episode ${epNum}:* ${epTitle}\n`;
    });

    card += `\n━━━━━━━━━━━━━━━━━━━━━\n`;
    if (totalPages > 1) {
        let nav = [];
        if (currentPage < totalPages) nav.push('👉 *Reply "N"* ➔ Next Page');
        if (currentPage > 1) nav.push('👈 *Reply "P"* ➔ Previous Page');
        card += `${nav.join(' • ')}\n`;
    }
    card += `📦 *Reply "0" or "ZIP"* ➔ Full Season ${season} (.zip / All Episodes Auto-Extract)\n`;
    card += `👉 *Reply Episode Number (e.g. ${pageEpisodes[0]?.episode || 1})* to choose quality & download!\n`;
    card += `⏱️ _Selection active for 10 minutes._`;
    return card;
}

/**
 * Format Realtime Progress Card for WhatsApp
 * Polymorphic: accepts (title, quality, progress) or (title, progress)
 */
function createProgressCard(title, qualityOrProg, maybeProg) {
    let quality = '720p HD';
    let progress = {};

    if (typeof qualityOrProg === 'object' && qualityOrProg !== null) {
        progress = qualityOrProg;
        if (maybeProg && typeof maybeProg === 'string') quality = maybeProg;
    } else {
        if (qualityOrProg && typeof qualityOrProg === 'string') quality = qualityOrProg;
        progress = maybeProg || {};
    }

    const slider = progress.slider || '██████░░░░';
    const percent = progress.percent !== undefined ? Number(progress.percent).toFixed(0) : '0';
    const speed = progress.speed || '';
    const eta = progress.eta ? ` • ⏳ ETA: ${progress.eta}` : '';
    const downloaded = progress.downloaded || '';
    const total = progress.total || '';
    const sizeInfo = downloaded && total ? `\n📦 *Size:* ${downloaded} / ${total}` : (total ? `\n📦 *Size:* ${total}` : '');

    return `🎬 *${title}* [${quality}]
━━━━━━━━━━━━━━━━━━━━━
⬇️ *Downloading:* [${slider}] ${percent}%${speed ? ` (${speed}${eta})` : ''}${sizeInfo}
⚡ _Powered by Youplix V1_`;
}

/**
 * Format Uploading Status Card for WhatsApp
 */
function createUploadingCard(title, sizeFormatted) {
    return `🎬 *${title}*
━━━━━━━━━━━━━━━━━━━━━
✅ *Download Complete!*
⬆️ *Uploading to WhatsApp:* [██████████] Sending document to chat, please wait...
📦 *Size:* ${sizeFormatted || 'HD Quality'}
⚡ _Powered by Youplix V1_`;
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

    const list = session.streams || session.items || session.sources;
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
            source: chosen,
            index: index + 1
        };
    }
    return null;
}

/**
 * Creates an interactive source selection card for movies & series
 */
function createSourceSelectionCard(movieName, sources) {
    let card = `🎬 *${movieName}*\n━━━━━━━━━━━━━━━━━━━━━\n📥 *SELECT DOWNLOAD SOURCE:*\n\n`;
    sources.forEach((s, idx) => {
        card += `[${idx + 1}] ${s.icon} *${s.name}* (${s.tag})\n`;
    });
    card += `\n👉 *Reply Number (e.g. 1) ya likhein:*\n`;
    sources.forEach(s => {
        card += `• \`${s.cmd} ${movieName}\`\n`;
    });
    return card;
}

module.exports = {
    saveUserSession,
    getUserSession,
    clearUserSession,
    createMovieQualityCard,
    createSeasonSelectionCard,
    createEpisodeSelectionCard,
    createProgressCard,
    createUploadingCard,
    createAdultSelectionCard,
    createSourceSelectionCard,
    checkUserSelection
};
