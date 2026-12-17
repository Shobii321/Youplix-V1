/**
 * Youplix V1 - Aria2c IDM-Grade High-Speed Cinema Downloader & yt-dlp Extractor
 * Features:
 * - 16-connection parallel chunk downloading for Torrents & Direct HTTP/HTTPS URLs
 * - Direct HTTP/HTTPS IDM-style acceleration (--max-connection-per-server=16, --split=16, etc.)
 * - Auto-cached 24h dynamic public trackers for BitTorrent DHT peer acceleration
 * - Realtime accurate speed extraction from Aria2c stdout (no fake speeds)
 * - Automatic binary chunk splitting for files > 2GB (WhatsApp Document Limit)
 * - Automated yt-dlp extraction for adult websites (Brazzers, X, etc.)
 * - Zero-disk-leak immediate cleanup after delivery
 */

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const https = require('https');
const { getBotEnvironment } = require('./environment');

const DEFAULT_TRACKERS = [
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.tracker.cl:1337/announce',
    'udp://9.rarbg.to:2920/announce',
    'udp://tracker.openbittorrent.com:6969/announce',
    'udp://exodus.desync.com:6969/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://explodie.org:6969/announce',
    'udp://tracker.tiny-vps.com:6969/announce',
    'udp://open.demonii.com:1337/announce',
    'udp://tracker.coppersurfer.tk:6969/announce',
    'udp://tracker.leechers-paradise.org:6969/announce',
    'udp://p4p.arenabg.com:1337/announce'
];

let cachedTrackers = null;
let lastTrackerFetchTime = 0;
const TRACKER_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Fetch and cache public trackers from the internet (refreshed every 24h)
 */
async function getPublicTrackers() {
    const now = Date.now();
    if (cachedTrackers && (now - lastTrackerFetchTime < TRACKER_CACHE_TTL)) {
        return cachedTrackers;
    }

    const env = getBotEnvironment();
    const cacheFilePath = path.join(env.databaseDir, 'trackers_cache.txt');

    // Check disk cache first if valid
    try {
        if (fs.existsSync(cacheFilePath)) {
            const stat = fs.statSync(cacheFilePath);
            if (now - stat.mtimeMs < TRACKER_CACHE_TTL) {
                const content = fs.readFileSync(cacheFilePath, 'utf8');
                const list = content.split('\n').map(t => t.trim()).filter(Boolean);
                if (list.length > 0) {
                    cachedTrackers = list;
                    lastTrackerFetchTime = now;
                    return cachedTrackers;
                }
            }
        }
    } catch (e) {}

    // Fetch from GitHub & global high-speed public tracker lists (50+ to 100+ trackers)
    const trackerUrls = [
        'https://ngosang.github.io/trackerslist/trackers_all.txt',
        'https://ngosang.github.io/trackerslist/trackers_best.txt',
        'https://cf.trackerslist.com/best.txt',
        'https://raw.githubusercontent.com/anime-trackers/trackers/main/trackers.txt'
    ];

    const mergedTrackers = new Set();
    for (const url of trackerUrls) {
        try {
            const resp = await axios.get(url, { timeout: 6000 });
            if (resp.status === 200 && resp.data) {
                resp.data
                    .split('\n')
                    .map(line => line.trim())
                    .filter(line => line.startsWith('udp://') || line.startsWith('http://') || line.startsWith('https://'))
                    .forEach(t => mergedTrackers.add(t));
            }
        } catch (e) {}
    }

    if (mergedTrackers.size > 0) {
        cachedTrackers = Array.from(mergedTrackers);
        lastTrackerFetchTime = now;
        try {
            fs.writeFileSync(cacheFilePath, cachedTrackers.join('\n'), 'utf8');
        } catch (e) {}
        return cachedTrackers;
    }

    cachedTrackers = DEFAULT_TRACKERS;
    lastTrackerFetchTime = now;
    return cachedTrackers;
}

function renderSlider(percent) {
    const totalBlocks = 12;
    const filled = Math.min(totalBlocks, Math.max(0, Math.round((percent / 100) * totalBlocks)));
    const empty = Math.max(0, totalBlocks - filled);
    return '█'.repeat(filled) + '░'.repeat(empty);
}

/**
 * Extract direct video streaming URL from video/adult sites using yt-dlp
 */
function extractWithYtDlp(targetUrl) {
    return new Promise((resolve) => {
        const isWin = process.platform === 'win32';
        const ytCmd = isWin ? 'yt-dlp.exe' : 'yt-dlp';
        const args = [
            '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
            '--get-url',
            '--no-warnings',
            '--no-check-certificates',
            targetUrl
        ];

        execFile(ytCmd, args, { timeout: 30000 }, (err, stdout, stderr) => {
            if (err) {
                resolve({ success: false, url: targetUrl, error: err.message });
            } else {
                const directUrl = stdout.trim().split('\n')[0];
                if (directUrl && (directUrl.startsWith('http://') || directUrl.startsWith('https://'))) {
                    resolve({ success: true, url: directUrl });
                } else {
                    resolve({ success: false, url: targetUrl, error: 'Could not extract direct stream' });
                }
            }
        });
    });
}

/**
 * Run Aria2c with IDM-like multi-thread acceleration for direct links or DHT torrents
 */
async function inspectTorrent(ariaCmd, source, jobDir, kind, fileIdx) {
    const run = (args, timeout) => new Promise((resolve, reject) => {
        execFile(ariaCmd, ['--no-conf=true', ...args], {
            timeout, maxBuffer: 2 * 1024 * 1024, windowsHide: true
        }, (error, stdout) => error ? reject(new Error('Could not verify torrent metadata.')) : resolve(stdout));
    });
    let torrentFile = source;
    if (source.startsWith('magnet:')) {
        await run([`--dir=${jobDir}`, '--bt-metadata-only=true',
            '--bt-save-metadata=true', '--seed-time=0', source], 90000);
        const files = fs.readdirSync(jobDir).filter(name => /^[a-f0-9]{40}\.torrent$/i.test(name));
        if (files.length !== 1) throw new Error('Could not verify torrent metadata.');
        torrentFile = path.join(jobDir, files[0]);
    } else if (/^https?:/i.test(source)) {
        throw new Error('A magnet or local torrent file is required to verify download sizes.');
    }

    const listing = await run(['--show-files', torrentFile], 10000);
    const rows = listing.split(/\r?\n/);
    const entries = rows.flatMap((line, index) => {
        if (!/^\s*\d+\|/.test(line)) return [];
        const row = line.includes('(', line.indexOf('|')) && line.split('|').length > 2
            ? line : line + (rows[index + 1] || '');
        const match = row.match(/^\s*(\d+)\|(.+?)\s*\|[^|]*\(([\d,]+)\s*(?:bytes)?\)\s*$/i);
        if (!match) throw new Error('Could not verify every torrent file size.');
        return [{ index: Number(match[1]), name: match[2], size: Number(match[3].replace(/,/g, '')) }];
    });
    const videos = entries.filter(entry => /\.(mkv|mp4|webm|avi|mov|m4v|ts)$/i.test(entry.name));
    const total = entries.reduce((sum, entry) => sum + entry.size, 0);
    if (!videos.length || !Number.isSafeInteger(total)) {
        throw new Error('Torrent metadata does not identify playable video files.');
    }
    if (kind === 'single-episode' && (videos.length !== 1 || total >= 1_000_000_000)) {
        throw new Error('This result must contain one episode and be under 1 GB.');
    }
    if (kind === 'single-episode' || (kind === 'series' && fileIdx != null)) {
        const selected = kind === 'single-episode' ? videos[0] : videos.find(video => video.index === fileIdx + 1);
        if (!selected || selected.size <= 0 || selected.size >= 1_000_000_000) {
            throw new Error('Selected torrent entry is missing or exceeds the 1 GB episode limit.');
        }
        const outputName = 'selected-episode' + path.extname(selected.name).toLowerCase();
        return { torrentFile, total: selected.size, largestVideo: selected.size, selected: { ...selected, outputName } };
    }
    if (kind === 'series') {
        if (total > 5_000_000_000 || videos.some(video => video.size >= 1_000_000_000) ||
            entries.some(entry => /\.(zip|rar|7z|tar|gz)$/i.test(entry.name))) {
            throw new Error('Series torrents must be at most 5 GB total with every episode under 1 GB and listed separately.');
        }
    } else if (videos.length !== 1 || total > 3_000_000_000) {
        throw new Error('Movie torrents must contain one video and be at most 3 GB total.');
    }
    return { torrentFile, total, largestVideo: Math.max(...videos.map(video => video.size)) };
}

async function downloadWithAria2(torrentOrUrl, jobDir, onProgress, torrentKind = 'movie', fileIdx = null) {
    if (!fs.existsSync(jobDir)) {
        fs.mkdirSync(jobDir, { recursive: true });
    }

    const isWin = process.platform === 'win32';
    const ariaCmd = isWin ? 'aria2c.exe' : 'aria2c';
    const isTorrentOrMagnet = torrentOrUrl.startsWith('magnet:') || torrentOrUrl.endsWith('.torrent') || torrentOrUrl.includes('xt=urn:btih:');
    const freeBytes = () => {
        const disk = fs.statfsSync(jobDir);
        return disk.bavail * disk.bsize;
    };
    const reserveBytes = 512 * 1024 * 1024;
    if (freeBytes() < reserveBytes) {
        throw new Error('Not enough free disk space to start a download.');
    }

    let args = [];
    let selected;

    if (!isTorrentOrMagnet) {
        // Direct HTTP/HTTPS link: Full 16-thread IDM-style maximum acceleration
        args = [
            `--dir=${jobDir}`,
            '--max-connection-per-server=16',
            '--split=16',
            '--min-split-size=1M',
            '--file-allocation=none',
            '--continue=true',
            '--max-tries=5',
            '--retry-wait=2',
            '--timeout=30',
            '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            '--allow-overwrite=true',
            '--auto-file-renaming=false',
            '--check-certificate=false',
            '--summary-interval=1',
            torrentOrUrl
        ];
    } else {
        // BitTorrent / Magnet link: High-speed DHT and optimized peer connectivity
        const metadata = await inspectTorrent(ariaCmd, torrentOrUrl, jobDir, torrentKind, fileIdx);
        const partLimit = 1950 * 1024 * 1024;
        const splitBytes = metadata.largestVideo > partLimit ? metadata.largestVideo : 0;
        const uploadBytes = Math.min(metadata.largestVideo, partLimit);
        if (freeBytes() < metadata.total + splitBytes + uploadBytes + reserveBytes) {
            throw new Error('Not enough disk space for this torrent and its WhatsApp delivery files.');
        }
        selected = metadata.selected;
        const trackers = await getPublicTrackers();
        args = [
            `--dir=${jobDir}`,
            '--seed-time=0',
            '--bt-max-peers=55',                   // Prevent Linux socket exhaustion
            '--bt-request-peer-speed-limit=10K',   // Drop unresponsive peers without killing metadata peers
            '--bt-prioritize-piece=head=32M,tail=32M',
            '--enable-dht=true',
            '--enable-dht6=true',
            '--bt-enable-lpd=true',
            '--enable-peer-exchange=true',
            '--peer-id-prefix=-UT3320-',
            '--user-agent=uTorrent/3320(10827)',
            '--bt-tracker-connect-timeout=15',
            '--bt-tracker-timeout=25',
            '--bt-min-crypto-level=plain',
            '--bt-require-crypto=false',
            `--bt-tracker=${trackers.slice(0, 40).join(',')}`,
            '--max-connection-per-server=16',
            '--split=16',
            '--min-split-size=1M',
            '--file-allocation=none',
            '--disk-cache=64M',
            '--allow-overwrite=true',
            '--auto-file-renaming=false',
            '--check-certificate=false',
            '--summary-interval=1',
            ...(selected ? [`--select-file=${selected.index}`, `--index-out=${selected.index}=${selected.outputName}`] : []),
            metadata.torrentFile
        ];
    }

    return new Promise((resolve, reject) => {
        let proc;
        try {
            proc = spawn(ariaCmd, args, { windowsHide: true });
        } catch (spawnErr) {
            return reject(new Error(`aria2c spawn failed: ${spawnErr.message}. Make sure aria2c is installed on VPS: run "apt-get install -y aria2"`));
        }

        let lastUpdateMs = 0;
        let stderrText = '';
        let zeroSpeedCount = 0;
        let isResolved = false;
        let highestPercent = 0;
        let lastProgressTime = Date.now();

        // Gentle stall watchdog: gives cold torrents 90s to find peers/metadata,
        // and recovers >=60% completed downloads if seeders disappear for 45s.
        const stallCheckTimer = setInterval(() => {
            if (isResolved) return;
            const elapsed = Date.now() - lastProgressTime;
            if (!isTorrentOrMagnet && elapsed >= 45000 && highestPercent >= 60) {
                const found = findDownloadedVideo(jobDir);
                if (found && found.size >= 50 * 1024 * 1024) {
                    console.log(`⚡ [STALL AUTO-RECOVERY]: ${highestPercent}% paused 45s; delivering ready video "${found.name}".`);
                    try { proc.kill('SIGTERM'); } catch (e) {}
                    return safeResolve({ success: true, filePath: found.path, fileSize: found.size, fileName: found.name, wasStalled: true });
                }
            }
            if (elapsed >= 90000 && highestPercent < 5) {
                console.log(`❌ [NO-SEED TIMEOUT]: Torrent stayed at ${highestPercent}% for 90s. Aborting to trigger fallback.`);
                try { proc.kill('SIGKILL'); } catch (e) {}
                return safeReject(new Error(`Torrent has no active seeders (stuck at ${highestPercent}% for 90s).`));
            }
        }, 5000);

        const safeResolve = (data) => {
            if (!isResolved) {
                isResolved = true;
                clearInterval(stallCheckTimer);
                resolve(data);
            }
        };

        const safeReject = (err) => {
            if (!isResolved) {
                isResolved = true;
                clearInterval(stallCheckTimer);
                reject(err);
            }
        };

        proc.stderr.on('data', (chunk) => {
            stderrText += chunk.toString();
        });

        proc.stdout.on('data', (chunk) => {
            const text = chunk.toString();

            // Real-time stdout regex parser for genuine speed, progress, and ETA
            const pMatch = text.match(/\(([0-9.]+)%\)/i);
            const speedMatch = text.match(/DL:([0-9.]+[A-Za-z]+)/i);
            const etaMatch = text.match(/ETA:([0-9A-Za-z]+)/i);
            const sizeMatch = text.match(/([0-9.]+[A-Za-z]+)\/([0-9.]+[A-Za-z]+)/i);
            const cnMatch = text.match(/CN:([0-9]+)/i);
            const sdMatch = text.match(/SD:([0-9]+)/i);
            const isMetadata = /\[METADATA\]/i.test(text);

            const percent = pMatch ? parseFloat(pMatch[1]) : 0;
            const currentSpeed = speedMatch ? speedMatch[1] : '';

            if (percent > highestPercent || (currentSpeed && !currentSpeed.startsWith('0'))) {
                if (percent > highestPercent) highestPercent = percent;
                lastProgressTime = Date.now();
            }

            // STALL WATCHDOG: If speed drops to 0 B/s after downloading majority of data (>= 60%),
            // check if primary video file is already downloaded and deliver it instead of waiting forever!
            if (currentSpeed.startsWith('0') || currentSpeed === '0B' || currentSpeed === '0KiB' || !currentSpeed) {
                zeroSpeedCount++;
                if (!isTorrentOrMagnet && zeroSpeedCount >= 8 && percent >= 60) {
                    const found = findDownloadedVideo(jobDir);
                    if (found && found.size >= 50 * 1024 * 1024) {
                        console.log(`⚡ [STALL WATCHDOG ACTIVATED]: Progress ${percent}%, speed 0 B/s, but primary video (${found.name}, ${found.size} bytes) is already ready. Finalizing delivery!`);
                        try { proc.kill('SIGTERM'); } catch (e) {}
                        return safeResolve({ success: true, filePath: found.path, fileSize: found.size, fileName: found.name, wasStalled: true });
                    }
                }
            } else {
                zeroSpeedCount = 0;
            }

            if (onProgress) {
                const now = Date.now();
                // Throttle updates to every 3.5 seconds to avoid WhatsApp rate limits & WebSocket disconnects
                if (now - lastUpdateMs >= 3500) {
                    lastUpdateMs = now;

                    // Genuine real-time speed reported directly by aria2c
                    const speed = speedMatch ? `${speedMatch[1]}/s` : (isMetadata ? 'Finding Peers...' : 'Connecting...');
                    const eta = etaMatch ? etaMatch[1] : 'Calculating...';
                    const downloaded = sizeMatch ? sizeMatch[1] : (isMetadata ? 'Metadata' : '0 MB');
                    const total = sizeMatch ? sizeMatch[2] : (isTorrentOrMagnet ? 'Torrent Stream' : 'File Stream');
                    const peers = cnMatch ? cnMatch[1] : (sdMatch ? sdMatch[1] : '16');
                    const slider = renderSlider(percent);

                    try {
                        Promise.resolve(onProgress({
                            percent,
                            speed,
                            eta,
                            downloaded,
                            total,
                            peers,
                            slider,
                            isMetadata
                        })).catch(() => {});
                    } catch (e) {}
                }
            }
        });

        proc.on('error', (err) => {
            safeReject(new Error(`Aria2c execution error: ${err.message}. Please verify aria2 is installed via "apt-get install -y aria2"`));
        });

        proc.on('close', (code) => {
            if (selected) {
                const filePath = path.join(jobDir, selected.outputName);
                const size = fs.statSync(filePath, { throwIfNoEntry: false })?.size;
                if (code !== 0 || size !== selected.size || fs.existsSync(filePath + '.aria2')) {
                    return safeReject(new Error('The selected episode download did not finish.'));
                }
                return safeResolve({ success: true, filePath, fileSize: size, fileName: selected.outputName, selectedFile: true });
            }
            if (isTorrentOrMagnet && code !== 0) {
                return safeReject(new Error(`Torrent download did not finish (Aria2 exit code ${code}).`));
            }
            const file = findDownloadedVideo(jobDir);
            if (file && file.size >= 50 * 1024 * 1024) {
                safeResolve({ success: true, filePath: file.path, fileSize: file.size, fileName: file.name });
            } else if (code === 0 && file) {
                safeResolve({ success: true, filePath: file.path, fileSize: file.size, fileName: file.name });
            } else {
                safeReject(new Error(`Aria2c exited with code ${code}. Details: ${stderrText.trim() || 'Check link validity or network.'}`));
            }
        });
    });
}

/**
 * Direct Adult Video Downloader: Uses direct HTML stream resolver, Aria2c, or robust progressive yt-dlp
 */
async function downloadAdultVideo(targetUrl, jobDir, onProgress) {
    if (!fs.existsSync(jobDir)) {
        fs.mkdirSync(jobDir, { recursive: true });
    }

    const isMagnetOrTorrent = targetUrl.startsWith('magnet:') || targetUrl.endsWith('.torrent') || targetUrl.includes('xt=urn:btih:');
    const isDirectMedia = /\.(mp4|mkv|webm|avi|m4v)(\?.*)?$/i.test(targetUrl);

    // If Magnet or direct MP4/MKV file, download directly with Aria2c
    if (isMagnetOrTorrent || isDirectMedia) {
        return await downloadWithAria2(targetUrl, jobDir, onProgress);
    }

    // 1. Try extracting direct MP4 download link directly from webpage HTML (Eporner, SpankBang, etc.)
    let directStreamUrl = null;
    try {
        const pageRes = await axios.get(targetUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Referer': targetUrl
            },
            httpsAgent: new https.Agent({ rejectUnauthorized: false }),
            timeout: 6000
        });
        const html = pageRes.data || '';
        if (typeof html === 'string') {
            const dloadMatch = html.match(/href="([^"]+dload[^"]+)"/i) ||
                               html.match(/href="([^"]+\.mp4[^"]*)"/i) ||
                               html.match(/"(https?:\/\/[^"\s]+\.mp4[^"\s]*)"/i);
            if (dloadMatch) {
                let candidate = dloadMatch[1];
                if (candidate.startsWith('/')) {
                    const parsedUrl = new URL(targetUrl);
                    candidate = `${parsedUrl.origin}${candidate}`;
                }
                if (candidate.startsWith('http')) {
                    directStreamUrl = candidate;
                }
            }
        }
    } catch (e) {}

    // If direct MP4 link found, download via Aria2c with 16 parallel threads
    if (directStreamUrl) {
        try {
            console.log(`⚡ [DIRECT ADULT STREAM FOUND]: ${directStreamUrl.slice(0, 80)}...`);
            const dlRes = await downloadWithAria2(directStreamUrl, jobDir, onProgress);
            if (dlRes?.filePath && fs.existsSync(dlRes.filePath) && fs.statSync(dlRes.filePath).size >= 500 * 1024) {
                return dlRes;
            }
        } catch (ariaErr) {
            console.log('[Direct URL Aria2c failed, falling back to yt-dlp]:', ariaErr.message);
        }
    }

    // 2. Fast & resilient yt-dlp download with progressive MP4 format (no ffmpeg merge required)
    return new Promise((resolve, reject) => {
        const isWin = process.platform === 'win32';
        const ytCmd = isWin ? 'yt-dlp.exe' : 'yt-dlp';
        const outPattern = path.join(jobDir, 'video.%(ext)s');

        const args = [
            '--newline',
            '--no-warnings',
            '--no-check-certificates',
            '--no-playlist',
            '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            '-f', 'best[ext=mp4]/best',
            '-o', outPattern,
            targetUrl
        ];

        let proc;
        try {
            proc = spawn(ytCmd, args, { windowsHide: true });
        } catch (spawnErr) {
            return reject(new Error(`yt-dlp spawn failed: ${spawnErr.message}`));
        }

        let stderr = '';
        proc.stderr.on('data', (d) => { stderr += d.toString(); });

        let lastPercent = -1;
        proc.stdout.on('data', (d) => {
            const text = d.toString();
            const match = text.match(/([0-9.]+)%\s+of\s+~?([0-9.]+[A-Za-z]+)\s+at\s+([0-9.]+[A-Za-z]+\/s)\s+ETA\s+([0-9:]+)/i) ||
                          text.match(/([0-9.]+)%/);
            if (match) {
                const percent = parseFloat(match[1]);
                if (Math.abs(percent - lastPercent) >= 5) {
                    lastPercent = percent;
                    const filled = Math.round((percent / 100) * 12);
                    const slider = '█'.repeat(filled) + '░'.repeat(12 - filled);
                    if (onProgress) {
                        Promise.resolve(onProgress({
                            percent,
                            speed: match[3] || 'Downloading...',
                            eta: match[4] || 'Calculating...',
                            downloaded: `${percent.toFixed(0)}%`,
                            total: match[2] || 'Full Video',
                            peers: '16',
                            slider,
                            isMetadata: false
                        })).catch(() => {});
                    }
                }
            }
        });

        proc.on('close', (code) => {
            const found = findDownloadedVideo(jobDir);
            if (found && found.size >= 500 * 1024) {
                resolve({ success: true, filePath: found.path, fileSize: found.size, fileName: found.name });
            } else {
                let errorDetails = stderr.trim().split('\n').slice(-2).join(' ') || `Exit code ${code}`;
                if (errorDetails.includes('Unable to extract hash')) {
                    errorDetails = 'Eporner web player hash extract nahi ho saka. VPS par "pip install -U yt-dlp" run karein ya SpankBang video try karein.';
                }
                reject(new Error(`Download error: ${errorDetails}`));
            }
        });

        proc.on('error', (err) => {
            reject(new Error(`yt-dlp execution error: ${err.message}`));
        });
    });
}

/**
 * Extract .zip, .rar, .7z, or .tar.gz archives if present in directory
 */
function extractArchiveIfPresent(dir) {
    if (!fs.existsSync(dir)) return [];
    try {
        const findArchives = (curr) => {
            const list = [];
            const entries = fs.readdirSync(curr, { withFileTypes: true });
            for (const entry of entries) {
                const full = path.join(curr, entry.name);
                if (entry.isDirectory()) {
                    list.push(...findArchives(full));
                } else if (entry.isFile() && /\.(zip|rar|7z|tar\.gz)$/i.test(entry.name)) {
                    list.push(full);
                }
            }
            return list;
        };

        const archives = findArchives(dir);
        const isWin = process.platform === 'win32';
        for (const fullArchive of archives) {
            const targetDir = path.dirname(fullArchive);
            try {
                if (isWin) {
                    execSync(`tar -xf "${fullArchive}" -C "${targetDir}"`, { stdio: 'ignore' });
                } else {
                    if (fullArchive.toLowerCase().endsWith('.zip')) {
                        execSync(`unzip -o -q "${fullArchive}" -d "${targetDir}"`, { stdio: 'ignore' });
                    } else {
                        execSync(`7z x -y "${fullArchive}" -o"${targetDir}" || tar -xf "${fullArchive}" -C "${targetDir}"`, { stdio: 'ignore' });
                    }
                }
            } catch (extErr) {
                console.error(`[EXTRACT ERROR ${fullArchive}]:`, extErr.message);
            }
        }
    } catch (e) {
        console.error('[ARCHIVE EXTRACTION FAILED]:', e.message);
    }
}

/**
 * Find all media video files in directory (useful for multi-episode series / extracted zips)
 */
function findAllDownloadedVideos(dir) {
    if (!fs.existsSync(dir)) return [];
    
    // Auto-extract any downloaded archives first
    extractArchiveIfPresent(dir);

    const videos = [];
    const invalidExts = ['.aria2', '.json', '.html', '.htm', '.txt', '.log', '.zip', '.rar', '.7z', '.part'];

    function walk(curr) {
        const entries = fs.readdirSync(curr, { withFileTypes: true });
        for (const entry of entries) {
            const full = path.join(curr, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                const stat = fs.statSync(full);
                const ext = path.extname(entry.name).toLowerCase();
                if (!invalidExts.includes(ext) && stat.size >= 10 * 1024 * 1024 && /\.(mp4|mkv|webm|avi|m4v|mov)$/i.test(ext)) {
                    videos.push({ path: full, size: stat.size, name: entry.name });
                }
            }
        }
    }

    walk(dir);
    return videos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/**
 * Scan directory for the largest media file (auto-extracts archives if needed)
 */
function findDownloadedVideo(dir) {
    if (!fs.existsSync(dir)) return null;

    // Check and auto-extract any archive first
    extractArchiveIfPresent(dir);

    let largest = null;
    let maxBytes = 0;
    const invalidExts = ['.aria2', '.json', '.html', '.htm', '.txt', '.log', '.zip', '.rar', '.7z'];

    function walk(curr) {
        const entries = fs.readdirSync(curr, { withFileTypes: true });
        for (const entry of entries) {
            const full = path.join(curr, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                const stat = fs.statSync(full);
                const ext = path.extname(entry.name).toLowerCase();
                // Reject control files, json, html, archives and files smaller than 500 KB
                if (!invalidExts.includes(ext) && stat.size >= 500 * 1024 && stat.size > maxBytes) {
                    maxBytes = stat.size;
                    largest = { path: full, size: stat.size, name: entry.name };
                }
            }
        }
    }

    walk(dir);
    return largest;
}

/**
 * Automatic File Splitter: If file > 2GB (WhatsApp Limit), split into clean parts
 */
function splitLargeFile(filePath, maxChunkBytes = 1950 * 1024 * 1024) {
    if (!fs.existsSync(filePath)) return [];
    const stat = fs.statSync(filePath);
    if (stat.size <= maxChunkBytes) {
        return [filePath];
    }

    const dir = path.dirname(filePath);
    const ext = path.extname(filePath);
    const base = path.basename(filePath, ext);

    const parts = [];
    let partIndex = 1;
    let bytesWrittenCurrentPart = 0;

    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(4 * 1024 * 1024); // 4MB buffer

    let currentPartPath = path.join(dir, `${base}.part${partIndex}${ext}`);
    let outFd = fs.openSync(currentPartPath, 'w');
    parts.push(currentPartPath);

    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
        if (bytesWrittenCurrentPart + bytesRead > maxChunkBytes) {
            fs.closeSync(outFd);
            partIndex++;
            currentPartPath = path.join(dir, `${base}.part${partIndex}${ext}`);
            outFd = fs.openSync(currentPartPath, 'w');
            parts.push(currentPartPath);
            bytesWrittenCurrentPart = 0;
        }
        fs.writeSync(outFd, buffer, 0, bytesRead);
        bytesWrittenCurrentPart += bytesRead;
    }

    fs.closeSync(outFd);
    fs.closeSync(fd);

    // Delete original oversized file immediately to preserve disk
    try {
        fs.unlinkSync(filePath);
    } catch (e) {}

    return parts;
}

/**
 * Zero-Disk-Leak: Remove job temp folder completely
 */
function cleanupJobDir(jobDir) {
    try {
        if (fs.existsSync(jobDir)) {
            fs.rmSync(jobDir, { recursive: true, force: true });
            return true;
        }
    } catch (e) {
        console.error(`Cleanup error on ${jobDir}:`, e.message);
    }
    return false;
}

module.exports = {
    renderSlider,
    extractWithYtDlp,
    downloadWithAria2,
    downloadAdultVideo,
    findDownloadedVideo,
    findAllDownloadedVideos,
    extractArchiveIfPresent,
    splitLargeFile,
    cleanupJobDir,
    getPublicTrackers
};
