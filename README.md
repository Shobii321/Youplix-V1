# 👑 YOUPLIX V1 — PREMIUM CINEMA & WHATSAPP AUTOMATION BOT

A high-performance WhatsApp bot powered by Baileys, featuring an IDM-grade Aria2c cinema downloader, auto-forwarding, multi-tenant client bot network, VIP subscriptions, and a luxury Black & Gold multi-page interactive menu.

---

## 🏆 Premium Black & Gold Menu System

The bot features a cinema-inspired multi-page dashboard:

```text
╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
       👑 *YOUPLIX PRO*
       ✨ _PREMIUM CINEMA_
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯

🎬 *WELCOME TO YOUPLIX*

👑 Admin: Configured Owner
⚡ Engine: 16-Thread
🤖 Status: Online

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

       🏆 *MAIN DASHBOARD*

🎬  1. Cinema & Movies
🔀  2. Forwarding System 🔒
🛡️  3. Filters & Protection 🔒
👑  4. VIP Membership 🔒
🤖  5. Client Bot Network 🔒
📥  6. Downloads & Media
🧠  7. AI Assistant
⚙️  8. System & Settings 🔒

━━━━━━━━━━━━━━━━━━━━━━━━━━━━

💡 _Reply with a number to open a category._

╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
       ✨ _POWERED BY YOUPLIX V1_
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯
```

### 🧭 Navigation Controls
- Reply `1` - `8` ➔ Open any category page.
- Reply `0` ➔ Return to Main Dashboard.
- Reply `99` ➔ Return to Previous Page.
- Reply `.cancel` ➔ Clear active selection / navigation session.
- Direct jump: `.menu cinema`, `.menu 1`, `.menu vip`, etc.

---

## 📋 Implemented Commands & Categories

### 1. 🎬 Cinema & Movies
- `.movie <name>` — Search movies & show 1080p/720p/480p streams (<2GB WhatsApp safe).
- `.series <name> [s] [e]` — Search TV series & episode streams.
- `.dlmovie <name/url>` — Direct movie downloader (VegaMovies / SSRMovies).
- `.poster <name>` — Fetch movie poster, plot and IMDb rating.
- `.tmdb <name>` — TMDB cinema lookup.
- `/18+ <link/query>` — Adult video streaming & downloader.
- _Aliases:_ `.film`, `.webdl`, `.vegamovies`, `.ssrmovies`, `.adult`, `.hot`.

Movie and single-episode searches also check MediaFusion. Reply with a result number to download the selected release. The card prioritizes listings that report Hindi audio, groups duplicate torrent hashes, and displays a source label and reported seed count. Install FFmpeg on the bot host to let ffprobe check the resulting document's audio tags. Whole-season archive searches continue to use the existing flow.

The default is MediaFusion's Midnight community instance. To use another P2P-enabled instance, set `MEDIAFUSION_MANIFEST_URL` to its HTTPS Stremio manifest URL in the bot environment. Set it to `off` to disable MediaFusion. If a provider is unavailable or has no eligible torrents, the remaining search still runs.

#### Connect multiple torrent indexers through Prowlarr

Set up Prowlarr on the VPS and enable the torrent indexers you want to search. Add these settings to the bot's private `.env` file:

```dotenv
PROWLARR_URL=http://127.0.0.1:9696
PROWLARR_API_KEY=your_prowlarr_api_key
# Optional: select specific Prowlarr indexers, up to 1000 IDs.
# PROWLARR_INDEXER_IDS=2,7,15
```

Without an ID list, searches use the enabled torrent indexers in that Prowlarr instance. After restarting Youplix, run `.sources` in an owner private chat to see the configured indexer count. Search through `.movies <title>` or `.series <title> <season> <episode>`. Choose a numbered release as usual. The command shows up to 14 combined results and deduplicates reported hashes. Prowlarr accounts, permissions, and catalog coverage depend on the indexers configured on your VPS.

### 2. 🔀 Forwarding System
- `.fwd` / `.frwd` — Forward replied message to default target group.
- `.fwd source` — Forward replied message to configured source group.
- `.fwd <jid>` — Forward replied message to a specific destination JID.
- `.frwdtoday <source@g.us> | <target@g.us>` — From the owner’s private chat, forward today’s recorded posters, videos, and documents in order. Separate the two JIDs with a pipe, a space, or a new line. The day uses Pakistan time. Posts already forwarded to the target are skipped. `.fwdtoday` also works.
- `.addroute <source_jid> <target_jid>` — Link source to target for auto-forwarding.
- `.routes` — View active forwarding routes.
- `.delroute <number>` — Delete a route by index.
- `.clearroutes` — Clear all configured routes.
- `.groups` — List all participating WhatsApp groups & JIDs.
- `.findgroup <name>` — Search connected groups by name.
- `.jid` — Show current chat or group JID.
- `.setsource <jid>` / `.setsourcebyname <name>` — Set source group.
- `.settarget <jid>` / `.settargetbyname <name>` — Set target group.

### 3. 🛡️ Filters & Protection
- `.blocktext` — View current filter settings & blocked content.
- `.blocktext add <text>` — Add rival link or phrase to blocklist.
- `.blocktext del <text>` — Remove text from blocklist.
- `.blocktext posters` — Toggle poster image ad blocking (on/off).
- `.blocktext links` — Toggle competitor link filtering (on/off).
- `.block <word/link>` — Blacklist a word or link.
- `.blocklist` — View all blacklisted phrases and links.
- `.unblock <word>` — Remove a word or link from blacklist.

### 4. 👑 VIP Membership
- `.addvip <number> <days> [fee] [name]` — Add or renew VIP membership.
- `.delvip <number>` — Remove VIP membership.
- `.vips` — List active VIP members and remaining days.
- `.checkvip` — Check expiry dates & process 2-day reminder alerts.
- `.vipstatus [number]` — Check validity for self or target.

### 5. 🤖 Client Bot Network (Owner Only)
- `.allbots` — View deployed client bots, PM2 status & memory.
- `.deploybot <name> <number>` — Deploy client bot with live WhatsApp pairing code.
- `.deployclient <name> <session_id>` — Deploy client bot from exported Session ID.
- `.botinfo <name>` — Inspect isolated directory, database & PM2 status.
- `.restartbot <name>` — Restart a specific client bot process.
- `.stopbot <name>` — Stop a specific client bot process.
- `.delbot <name> confirm` — Delete a client bot instance after confirmation.

### 6. 📥 Downloads & Media
- `.link <url>` — Direct video/file URL downloader.
- `.dl <link>` — Universal media link downloader.
- `.yt <query/url>` — YouTube video downloader (high quality).
- `.ytmp3 <query/url>` — YouTube audio downloader (MP3).
- `.ig <link>` — Instagram Reel/Post downloader.
- `.tt <link>` — TikTok video downloader (no watermark).
- `.fb <link>` — Facebook public video downloader.
- `.stream` / `.playlink` — Generate instant VLC/MX streaming link.
- `.cancel` — Cancel active download or selection session.

### 7. 🧠 AI Assistant
- `.ai <question>` — Ask Google Gemini AI questions.
- `.ai summarize` — Reply to any long message to generate an AI summary.
- `.setgemini <api_key>` — Set Google Gemini API key (Owner Only).

### 8. ⚙️ System & Settings
- `.menu` / `.help` — Open interactive Main Dashboard.
- `.ping` / `.speed` — Check response latency and engine benchmark.
- `.status` — Show VPS health, RAM and system uptime.
- `.session` — Export Session ID for backup (Owner Only).
- `.setfooter <text>` — Configure custom forwarder caption footer.
- `.setowner <number>` — Configure owner phone number.
- `.setgroupname <name>` — Set bot display branding name.
- `.settmdb <api_key>` — Set TMDB API key.

---

## 🧪 Automated Test Verification

| Test Suite | Tests | Result |
|---|:---:|:---:|
| `tests/menu.test.js` (Multi-Page Menu & Navigation) | 9 / 9 | ✅ PASSED |
| `tests/cinema-downloader.test.js` (Aria2c, Trackers, Splits) | 8 / 8 | ✅ PASSED |
| `tests/multi-tenant-isolation.test.js` (Multi-Tenant PM2 & DB) | 10 / 10 | ✅ PASSED |
| **Total Test Suite** | **27 / 27** | **✅ 100% PASSED** |

---

## 🚀 Running on Linux VPS

```bash
cd /root/Youplix-V1
git pull
pm2 restart all
```
