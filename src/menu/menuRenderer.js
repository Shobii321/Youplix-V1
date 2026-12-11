/**
 * Youplix V1 - Premium Black & Gold Multi-Page Menu Renderer
 * Generates WhatsApp-compliant, beautiful luxury cinema formatted cards.
 */

const MENU_CONFIG = require('./menuConfig');

/**
 * Standard Header Component
 */
function renderHeader() {
    return `╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
       👑 *${MENU_CONFIG.branding.title}*
       ✨ _${MENU_CONFIG.branding.subtitle}_
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
}

/**
 * Standard Footer Component
 */
function renderFooter() {
    return `╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
       ${MENU_CONFIG.branding.footer}
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
}

/**
 * Standard Navigation Controls for Category Pages
 */
function renderNavControls() {
    return `━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🔙 _Reply *0* for Main Dashboard_
↩️ _Reply *99* for Previous Page_`;
}

/**
 * PAGE 1: Main Dashboard
 */
function renderMainMenu(options = {}) {
    const ownerName = options.ownerName || MENU_CONFIG.branding.defaultOwnerName;
    const isOwner = options.isOwner !== false;
    const prefix = options.prefix || '.';

    let text = `${renderHeader()}

🎬 *WELCOME TO YOUPLIX*

👑 Admin: ${ownerName}
⚡ Engine: ${MENU_CONFIG.branding.engine}
🤖 Status: Online

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

       🏆 *MAIN DASHBOARD*

`;

    MENU_CONFIG.categories.forEach(cat => {
        const lock = (cat.ownerOnly && !isOwner) ? ' 🔒' : '';
        text += `${cat.icon}  ${cat.id}. ${cat.title}${lock}\n`;
    });

    text += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

💡 _Reply with a number (1-8) to open a category._

${renderFooter()}`;

    return text;
}

/**
 * PAGE 2: Cinema & Movies
 */
function renderCinemaPage(prefix = '.') {
    return `${renderHeader()}

🎬 *CINEMA & MOVIES*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}movie <name>\`
  All movies (Hollywood, Bollywood, South Hindi, Dual Audio)

• \`${prefix}series <name>\`
  Complete TV shows & web series (Seasons, Episodes & ZIP Archive)

• \`${prefix}10starhd <name>\`
  Dedicated 10StarHD scraper (Direct 720p/1080p Cloud)

• \`${prefix}hdhub4u <name>\`
  Dedicated HDHub4u scraper (HubCloud 4K/1080p R2 Streams)

• \`${prefix}vegamovies <name>\`
  Dedicated VegaMovies scraper (V-Cloud & Pixeldrain Streams)

• \`${prefix}filmyzilla <name>\`
  Dedicated FilmyZilla scraper (Google CDN 10Gbps Streams)

• \`${prefix}poster <name>\`
  Fetch official poster, plot & IMDb details

• \`/18+ <link/query>\`
  Adult streaming & web series downloader

💡 _Aliases: \`${prefix}movies\`, \`${prefix}webseries\`, \`${prefix}bolly4u\`, \`${prefix}desicinemas\`_

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 3: Forwarding System
 */
function renderForwardingPage(prefix = '.') {
    return `${renderHeader()}

🔀 *FORWARDING SYSTEM*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}fwd\`
  Forward replied media to default target

• \`${prefix}fwd source\`
  Forward replied media to configured source

• \`${prefix}frwdtoday <Source JID> | <Target JID>\`
  Private chat only. Forward today’s recorded posters, videos and documents

• \`${prefix}fwd <group_jid>\`
  Forward replied media to specific destination

• \`${prefix}frwd <num/jid>\`
  Direct manual forwarding alias

• \`${prefix}addroute <src> <tgt>\`
  Create automatic auto-forwarding route

• \`${prefix}routes\`
  View all active forwarding routes

• \`${prefix}delroute <number>\`
  Delete a specific configured route

• \`${prefix}clearroutes\`
  Clear all active forwarding routes

• \`${prefix}groups\`
  List participating WhatsApp groups & JIDs

• \`${prefix}findgroup <name>\`
  Search connected groups by name

• \`${prefix}jid\`
  Show current chat or group JID

• \`${prefix}setsource <jid>\`
  Set default source group by JID

• \`${prefix}settarget <jid>\`
  Set default target group by JID

• \`${prefix}setsourcebyname <name>\`
  Set default source using group title

• \`${prefix}settargetbyname <name>\`
  Set default target using group title

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 4: Filters & Protection
 */
function renderFiltersPage(prefix = '.') {
    return `${renderHeader()}

🛡️ *FILTERS & PROTECTION*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}blocktext\`
  View current ad filters & protection status

• \`${prefix}blocktext add <text>\`
  Add text, competitor link or word to block

• \`${prefix}blocktext del <text>\`
  Remove text from active blocklist

• \`${prefix}blocktext posters\`
  Toggle poster image ad blocking (on/off)

• \`${prefix}blocktext links\`
  Toggle competitor links filtering (on/off)

• \`${prefix}block <word/link>\`
  Quick-blacklist a word, channel or link

• \`${prefix}blocklist\`
  Display all blocked phrases and links

• \`${prefix}unblock <word>\`
  Remove a word or link from blacklist

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 5: VIP Membership
 */
function renderVipPage(prefix = '.') {
    return `${renderHeader()}

👑 *VIP MEMBERSHIP SYSTEM*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}addvip <num> <days> [fee] [name]\`
  Add or renew a VIP subscriber

• \`${prefix}delvip <number>\`
  Cancel & remove a VIP member

• \`${prefix}vips\`
  List all active VIP members & remaining days

• \`${prefix}checkvip\`
  Check expirations & trigger auto 2-day alerts

• \`${prefix}vipstatus [number]\`
  Check membership status & validity

💡 _Aliases: \`${prefix}setvip\`, \`${prefix}delvip\`, \`${prefix}viplist\`, \`${prefix}subscribers\`_

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 6: Client Bot Network (Owner Only)
 */
function renderClientNetworkPage(prefix = '.') {
    return `${renderHeader()}

🤖 *CLIENT BOT NETWORK (Owner Only)*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}allbots\`
  View all deployed clients, PM2 status & RAM

• \`${prefix}deploybot <name> <number>\`
  Deploy client bot with live pairing code

• \`${prefix}deployclient <name> <session>\`
  Deploy client bot via exported Session ID

• \`${prefix}botinfo <name>\`
  Inspect isolated folder, database & logs

• \`${prefix}restartbot <name>\`
  Restart client PM2 process safely

• \`${prefix}stopbot <name>\`
  Stop client PM2 process

• \`${prefix}delbot <name> confirm\`
  Permanently remove client instance & files

🔒 _All client tokens and session files remain isolated & protected._

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 7: Downloads & Media
 */
function renderDownloadsPage(prefix = '.') {
    return `${renderHeader()}

📥 *DOWNLOADS & MEDIA*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}link <direct_url>\`
  Download accessible direct media link

• \`${prefix}dl <link>\`
  Universal social & video link downloader

• \`${prefix}yt <link/song_name>\`
  Download YouTube video in high resolution

• \`${prefix}ytmp3 <link/song_name>\`
  Download YouTube audio as MP3 document

• \`${prefix}ig <instagram_link>\`
  Download Instagram Reel, Post or Story

• \`${prefix}tt <tiktok_link>\`
  Download TikTok video without watermark

• \`${prefix}fb <facebook_link>\`
  Download Facebook video

• \`${prefix}stream\`
  Generate instant VLC / MX streaming link

• \`${prefix}playlink\`
  Streaming link generator alias

• \`${prefix}cancel\`
  Cancel active download or selection session

• \`${prefix}rename <new_name>\`
  Rename replied document or video file

• \`${prefix}poster <name>\`
  Fetch movie poster (see Cinema Menu: *1*)

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 8: AI Assistant
 */
function renderAiPage(prefix = '.') {
    return `${renderHeader()}

🧠 *AI ASSISTANT (Gemini)*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}ai <question>\`
  Ask Google Gemini AI any question or query

• \`${prefix}ai summarize\`
  Reply to any long text/article for smart summary

• \`${prefix}setgemini <api_key>\`
  Configure Google Gemini API Key (Owner Only)

💡 _Aliases: \`${prefix}gemini\`_

${renderNavControls()}

${renderFooter()}`;
}

/**
 * PAGE 9: System & Settings
 */
function renderSystemPage(prefix = '.') {
    return `${renderHeader()}

⚙️ *SYSTEM & SETTINGS*
━━━━━━━━━━━━━━━━━━━━━━━━━━━━

• \`${prefix}menu\`
  Open interactive Main Dashboard

• \`${prefix}help\`
  Display complete feature guide

• \`${prefix}ping\`
  Check server latency & response speed

• \`${prefix}speed\`
  Measure bot connection speed

• \`${prefix}status\`
  View VPS health, RAM & system uptime

• \`${prefix}session\`
  Export Session ID for backup (Owner Only)

• \`${prefix}setfooter <text>\`
  Configure custom caption footer

• \`${prefix}setowner <number>\`
  Update configured owner number

• \`${prefix}setgroupname <name>\`
  Set bot display name & branding

• \`${prefix}settmdb <api_key>\`
  Configure TMDB cinema API key

${renderNavControls()}

${renderFooter()}`;
}

/**
 * Render Page by Index
 */
function renderPageByIndex(pageIndex, options = {}) {
    const prefix = options.prefix || '.';
    switch (pageIndex) {
        case 1:
            return renderMainMenu(options);
        case 2:
            return renderCinemaPage(prefix);
        case 3:
            return renderForwardingPage(prefix);
        case 4:
            return renderFiltersPage(prefix);
        case 5:
            return renderVipPage(prefix);
        case 6:
            return renderClientNetworkPage(prefix);
        case 7:
            return renderDownloadsPage(prefix);
        case 8:
            return renderAiPage(prefix);
        case 9:
            return renderSystemPage(prefix);
        default:
            return renderMainMenu(options);
    }
}

module.exports = {
    renderHeader,
    renderFooter,
    renderMainMenu,
    renderCinemaPage,
    renderForwardingPage,
    renderFiltersPage,
    renderVipPage,
    renderClientNetworkPage,
    renderDownloadsPage,
    renderAiPage,
    renderSystemPage,
    renderPageByIndex
};
