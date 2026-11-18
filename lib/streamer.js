const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let CACHE_DIR;
try {
    const { getBotEnvironment } = require('./environment');
    CACHE_DIR = path.join(getBotEnvironment().downloadsDir, 'stream_cache');
} catch (e) {
    CACHE_DIR = path.join(process.cwd(), 'downloads', 'stream_cache');
}
if (!fs.existsSync(CACHE_DIR)) {
    try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (e) {}
}

const INDEX_FILE = path.join(CACHE_DIR, 'streams_index.json');
const streamsMap = new Map();

function normalizeMediaObj(mediaObj) {
    if (!mediaObj) return mediaObj;
    const clone = { ...mediaObj };
    if (clone.mediaKey && typeof clone.mediaKey === 'object' && clone.mediaKey.data) {
        clone.mediaKey = Buffer.from(clone.mediaKey.data);
    }
    if (clone.fileSha256 && typeof clone.fileSha256 === 'object' && clone.fileSha256.data) {
        clone.fileSha256 = Buffer.from(clone.fileSha256.data);
    }
    if (clone.fileEncSha256 && typeof clone.fileEncSha256 === 'object' && clone.fileEncSha256.data) {
        clone.fileEncSha256 = Buffer.from(clone.fileEncSha256.data);
    }
    return clone;
}

if (fs.existsSync(INDEX_FILE)) {
    try {
        const saved = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf-8'));
        if (Array.isArray(saved)) {
            saved.forEach(item => {
                if (item?.id) {
                    if (item.mediaObj) {
                        item.mediaObj = normalizeMediaObj(item.mediaObj);
                    }
                    streamsMap.set(item.id, item);
                }
            });
            console.log(`📁 [STREAM DB] Restored ${streamsMap.size} previously generated streaming link(s)!`);
        }
    } catch (e) {
        console.error('[STREAM DB LOAD ERROR]:', e.message);
    }
}

function saveStreamsIndex() {
    try {
        const list = Array.from(streamsMap.values());
        const trimmed = list.slice(-500);
        fs.writeFileSync(INDEX_FILE, JSON.stringify(trimmed, null, 2));
    } catch (e) {}
}

function formatBytes(bytes) {
    if (!bytes || bytes === 0) return 'Unknown Size';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function pruneCache(requiredBytes = 300 * 1024 * 1024) {
    try {
        if (!fs.existsSync(CACHE_DIR)) return;
        const files = fs.readdirSync(CACHE_DIR)
            .filter(f => f.endsWith('.mkv') || f.endsWith('.mp4') || f.endsWith('.webm'))
            .map(f => {
                const fp = path.join(CACHE_DIR, f);
                const stat = fs.statSync(fp);
                return { path: fp, size: stat.size, mtime: stat.mtimeMs };
            })
            .sort((a, b) => a.mtime - b.mtime);

        let totalSize = files.reduce((sum, f) => sum + f.size, 0);
        const MAX_CACHE_SIZE = 4 * 1024 * 1024 * 1024; // 4 GB

        while ((totalSize + requiredBytes > MAX_CACHE_SIZE) && files.length > 1) {
            const oldest = files.shift();
            try {
                fs.unlinkSync(oldest.path);
                totalSize -= oldest.size;
                console.log(`🧹 [AUTO-PRUNE] Cleaned old cache file: ${path.basename(oldest.path)}`);
            } catch (e) {}
        }
    } catch (e) {}
}

async function startBufferCache(streamData) {
    pruneCache(streamData.fileLength || 300 * 1024 * 1024);

    const cacheFile = path.join(CACHE_DIR, `${streamData.id}.${streamData.ext}`);
    streamData.cachePath = cacheFile;
    streamData.downloadedBytes = 0;
    streamData.isComplete = false;

    if (fs.existsSync(cacheFile)) {
        try {
            const stat = fs.statSync(cacheFile);
            if (stat.size >= streamData.fileLength && streamData.fileLength > 0) {
                streamData.downloadedBytes = stat.size;
                streamData.isComplete = true;
                return;
            }
        } catch (e) {}
    }

    if (!streamData.mediaObj || !streamData.mediaType) return;

    try {
        const rawObj = normalizeMediaObj(streamData.mediaObj);
        const mediaStream = await downloadContentFromMessage(rawObj, streamData.mediaType);
        const writeStream = fs.createWriteStream(cacheFile, { highWaterMark: 1024 * 1024 });

        mediaStream.on('data', (chunk) => {
            streamData.downloadedBytes += chunk.length;
        });

        mediaStream.pipe(writeStream);

        writeStream.on('finish', () => {
            streamData.isComplete = true;
            try {
                const finalStat = fs.statSync(cacheFile);
                streamData.downloadedBytes = finalStat.size;
            } catch (e) {}
            saveStreamsIndex();
            console.log(`⚡ [STREAM BUFFER READY]: "${streamData.title}" (${streamData.size}) cached!`);
        });

        writeStream.on('error', (wErr) => {
            if (wErr.code === 'ENOSPC') {
                pruneCache(1024 * 1024 * 1024);
            }
        });
    } catch (err) {}
}

function registerStream(mediaObj, mediaType, serverBaseUrl) {
    if (!mediaObj) return null;

    const streamId = crypto.randomBytes(6).toString('hex');
    const rawFileName = mediaObj.fileName || mediaObj.title || 'Youplix_Video_' + streamId;
    const title = rawFileName.replace(/\.[^/.]+$/, "");
    const ext = (rawFileName.split('.').pop() || 'mp4').toLowerCase();
    const size = formatBytes(mediaObj.fileLength);
    const fileLength = Number(mediaObj.fileLength) || 0;

    let mime = 'video/mp4';
    if (ext === 'mkv') mime = 'video/x-matroska';
    if (ext === 'webm') mime = 'video/webm';

    const streamData = {
        id: streamId,
        mediaObj: normalizeMediaObj(mediaObj),
        mediaType: mediaType,
        title: rawFileName,
        cleanTitle: title,
        ext: ext,
        size: size,
        fileLength: fileLength,
        mimetype: mime,
        downloadedBytes: 0,
        isComplete: false,
        createdAt: Date.now()
    };

    streamsMap.set(streamId, streamData);
    saveStreamsIndex();

    startBufferCache(streamData);

    const cleanBaseUrl = (serverBaseUrl || '').replace(/\/$/, '');
    const streamUrl = `${cleanBaseUrl}/watch/${streamId}`;
    const directVideoUrl = `${cleanBaseUrl}/video/${streamId}`;

    return {
        streamId,
        streamUrl,
        directVideoUrl,
        title: rawFileName,
        size
    };
}

function getPlayerHtml(streamData, serverBaseUrl) {
    const cleanBaseUrl = (serverBaseUrl || '').replace(/\/$/, '');
    const rawVideoUrl = `${cleanBaseUrl}/rawvideo/${streamData.id}`;
    const directVideoUrl = `${cleanBaseUrl}/video/${streamData.id}`;
    const playlistUrl = `${cleanBaseUrl}/playlist/${streamData.id}.m3u`;

    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <title>▶️ ${streamData.cleanTitle} - Youplix VIP Cinema</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { background: #07090e; color: #f8fafc; font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif; display: flex; flex-direction: column; min-height: 100vh; }
        
        header { background: #0f172a; padding: 14px 20px; border-bottom: 1px solid #1e293b; display: flex; align-items: center; justify-content: space-between; position: sticky; top: 0; z-index: 50; }
        .logo { font-size: 20px; font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 8px; letter-spacing: 0.5px; }
        .badge { background: rgba(34, 197, 94, 0.15); color: #22c55e; border: 1px solid #22c55e; padding: 4px 12px; border-radius: 9999px; font-size: 12px; font-weight: 700; }
        
        .container { max-width: 1000px; width: 100%; margin: 15px auto; padding: 0 15px; flex: 1; display: flex; flex-direction: column; gap: 16px; }
        
        .vip-banner {
            background: linear-gradient(135deg, #1e1b4b 0%, #311042 50%, #431407 100%);
            border: 1px solid #f59e0b;
            border-radius: 14px;
            padding: 16px 20px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 15px;
            box-shadow: 0 10px 25px -5px rgba(245, 158, 11, 0.25);
            flex-wrap: wrap;
        }
        .vip-content { display: flex; flex-direction: column; gap: 4px; }
        .vip-title { font-size: 16px; font-weight: 800; color: #fbbf24; display: flex; align-items: center; gap: 8px; }
        .vip-desc { font-size: 13.5px; color: #fef08a; }
        .vip-btn { background: #f59e0b; color: #000; font-weight: 800; font-size: 13.5px; padding: 10px 18px; border-radius: 10px; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 4px 14px rgba(245, 158, 11, 0.4); }
        
        .player-wrapper {
            background: #000;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid #1e293b;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.8);
            position: relative;
            aspect-ratio: 16 / 9;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        video { width: 100%; height: 100%; object-fit: contain; background: #000; outline: none; }
        
        .info-card { background: #0f172a; border: 1px solid #1e293b; border-radius: 14px; padding: 20px; display: flex; flex-direction: column; gap: 14px; }
        .title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 15px; flex-wrap: wrap; }
        .movie-title { font-size: 20px; font-weight: 700; color: #f1f5f9; line-height: 1.4; word-break: break-word; }
        .meta-tags { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 4px; }
        .tag { background: #1e293b; color: #94a3b8; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; }
        .tag.size { color: #38bdf8; background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.2); }
        
        .player-buttons { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-top: 5px; }
        .p-btn { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 14px 16px; border-radius: 10px; text-decoration: none; font-size: 14px; font-weight: 700; text-align: center; }
        
        .btn-mx { background: #0284c7; color: #fff; }
        .btn-vlc { background: #ea580c; color: #fff; }
        .btn-direct { background: #22c55e; color: #000; }
        .btn-dl { background: #334155; color: #f8fafc; }
        
        footer { background: #0f172a; padding: 20px; text-align: center; font-size: 13px; color: #64748b; border-top: 1px solid #1e293b; margin-top: 30px; }
    </style>
</head>
<body>
    <header>
        <div class="logo">🍿 <span>YOUPLIX CINEMA</span></div>
        <div class="badge">● High Speed CDN</div>
    </header>

    <div class="container">
        <div class="vip-banner">
            <div class="vip-content">
                <div class="vip-title">👑 DAILY 20 MOVIES & 3/4 SEASONS VIP SERVICE</div>
                <div class="vip-desc">WhatsApp par monthly VIP package lagwane ke liye rabta karein: <strong>03270321760</strong></div>
            </div>
            <a href="https://wa.me/923270321760?text=Assalam-o-Alaikum%20VIP%20Subscription%20Chahiye" target="_blank" class="vip-btn">💬 Join VIP WhatsApp</a>
        </div>

        <div class="player-wrapper">
            <video id="player" controls playsinline preload="auto" poster="">
                <source src="${rawVideoUrl}" type="${streamData.mimetype}">
                <source src="${directVideoUrl}" type="video/mp4">
                Your browser does not support HTML5 video. Please click below to open in MX Player or VLC.
            </video>
        </div>

        <div class="info-card">
            <div class="title-row">
                <div>
                    <h1 class="movie-title">${streamData.cleanTitle}</h1>
                    <div class="meta-tags">
                        <span class="tag size">📦 ${streamData.size}</span>
                        <span class="tag">🎬 ${streamData.ext.toUpperCase()}</span>
                        <span class="tag">⚡ 0 MB Phone Memory Used</span>
                    </div>
                </div>
            </div>

            <div class="player-buttons">
                <a href="intent:${rawVideoUrl}#Intent;type=video/*;package=com.mxtech.videoplayer.ad;end" class="p-btn btn-mx">
                    ▶️ Open in MX Player
                </a>
                <a href="vlc://${rawVideoUrl}" class="p-btn btn-vlc">
                    🟧 Open in VLC Player
                </a>
                <a href="${directVideoUrl}" class="p-btn btn-direct" target="_blank">
                    📱 Open in Phone Player
                </a>
                <a href="${rawVideoUrl}" download="${streamData.title}" class="p-btn btn-dl">
                    📥 Direct Fast Download
                </a>
            </div>
        </div>
    </div>

    <footer>
        Powered by <strong>Youplix Stream CDN</strong> | Zero-Buffer High-Speed Streaming
    </footer>
</body>
</html>
    `;
}

async function handleStreamHttp(req, res, serverBaseUrl) {
    const url = req.url;

    if (url.startsWith('/watch/')) {
        const streamId = url.replace('/watch/', '').split('?')[0];
        const streamData = streamsMap.get(streamId);

        if (!streamData) {
            res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<h1>❌ Stream link expired ya nahi mila. Please bot se naya link banayein.</h1>');
            return true;
        }

        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Access-Control-Allow-Origin': '*'
        });
        res.end(getPlayerHtml(streamData, serverBaseUrl));
        return true;
    }

    if (url.startsWith('/playlist/')) {
        const cleanPart = url.replace('/playlist/', '').replace(/\.m3u$/, '').split('?')[0];
        const streamData = streamsMap.get(cleanPart);

        if (!streamData) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Playlist not found');
            return true;
        }

        const cleanBaseUrl = (serverBaseUrl || '').replace(/\/$/, '');
        const directVideoUrl = `${cleanBaseUrl}/rawvideo/${streamData.id}`;

        const m3uContent = `#EXTM3U\n#EXTINF:-1,${streamData.title}\n${directVideoUrl}\n`;
        res.writeHead(200, {
            'Content-Type': 'application/x-mpegurl',
            'Content-Disposition': `attachment; filename="${streamData.id}.m3u"`,
            'Access-Control-Allow-Origin': '*'
        });
        res.end(m3uContent);
        return true;
    }

    if (url.startsWith('/video/') || url.startsWith('/rawvideo/')) {
        const streamId = url.replace('/video/', '').replace('/rawvideo/', '').split('?')[0];
        const streamData = streamsMap.get(streamId);

        if (!streamData) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Stream not found or expired');
            return true;
        }

        const cachePath = streamData.cachePath || path.join(CACHE_DIR, `${streamData.id}.${streamData.ext}`);

        try {
            const range = req.headers.range;

            if (fs.existsSync(cachePath)) {
                const currentSize = fs.statSync(cachePath).size;
                if (currentSize > 512 * 1024) {
                    const totalSize = streamData.fileLength > 0 ? streamData.fileLength : currentSize;
                    const contentType = streamData.ext === 'mp4' ? 'video/mp4' : (streamData.ext === 'webm' ? 'video/webm' : 'video/x-matroska');

                    if (range) {
                        const parts = range.replace(/bytes=/, "").split("-");
                        const start = parseInt(parts[0], 10) || 0;
                        let end = parts[1] ? parseInt(parts[1], 10) : currentSize - 1;

                        if (end >= currentSize && currentSize > 0) {
                            end = currentSize - 1;
                        }

                        if (start <= end && start < currentSize) {
                            const chunksize = (end - start) + 1;
                            res.writeHead(206, {
                                'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                                'Accept-Ranges': 'bytes',
                                'Content-Length': chunksize,
                                'Content-Type': contentType,
                                'Content-Disposition': `inline; filename="${encodeURIComponent(streamData.title)}"`,
                                'Access-Control-Allow-Origin': '*'
                            });

                            const readStream = fs.createReadStream(cachePath, { start, end, highWaterMark: 1024 * 1024 });
                            readStream.pipe(res);
                            return true;
                        }
                    }

                    res.writeHead(200, {
                        'Content-Length': currentSize,
                        'Accept-Ranges': 'bytes',
                        'Content-Type': contentType,
                        'Content-Disposition': `inline; filename="${encodeURIComponent(streamData.title)}"`,
                        'Access-Control-Allow-Origin': '*'
                    });
                    fs.createReadStream(cachePath, { highWaterMark: 1024 * 1024 }).pipe(res);
                    return true;
                }
            }

            if (streamData.mediaObj && streamData.mediaType) {
                const rawObj = normalizeMediaObj(streamData.mediaObj);
                const mediaStream = await downloadContentFromMessage(rawObj, streamData.mediaType);
                res.writeHead(200, {
                    'Accept-Ranges': 'bytes',
                    'Content-Type': streamData.mimetype || 'video/mp4',
                    'Content-Disposition': `inline; filename="${encodeURIComponent(streamData.title)}"`,
                    'Access-Control-Allow-Origin': '*'
                });
                if (streamData.fileLength > 0) {
                    res.setHeader('Content-Length', streamData.fileLength);
                }
                mediaStream.pipe(res);
                req.on('close', () => {
                    try { mediaStream.destroy(); } catch (e) {}
                });
                return true;
            } else {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Media stream unavailable');
                return true;
            }
        } catch (err) {
            console.error('[STREAM ERROR]:', err.message);
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Stream Error: ' + err.message);
            return true;
        }
    }

    return false;
}

module.exports = {
    registerStream,
    handleStreamHttp
};
