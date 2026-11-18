/**
 * Youplix V1 - Aria2c 16-Thread High-Speed Cinema Downloader & yt-dlp Extractor
 * Features:
 * - 16-connection parallel chunk downloading for Torrents & Direct URLs
 * - Realtime stdout regex parsing for live WhatsApp progress updates
 * - Automated yt-dlp extraction for adult websites (Brazzers, X, etc.)
 * - Zero-disk-leak immediate cleanup after delivery
 */

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { getBotEnvironment } = require('./environment');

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
                // If yt-dlp is not installed or fails, return targetUrl as fallback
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
 * Run Aria2c with 16 parallel threads and DHT peer discovery
 */
function downloadWithAria2(torrentOrUrl, jobDir, onProgress) {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(jobDir)) {
            fs.mkdirSync(jobDir, { recursive: true });
        }

        const isWin = process.platform === 'win32';
        const fileAlloc = isWin ? 'none' : 'falloc';

        const args = [
            torrentOrUrl,
            `--dir=${jobDir}`,
            '--max-connection-per-server=32',       // 32 Parallel threads per server
            '--split=32',                           // File split into 32 simultaneous parts
            '--min-split-size=512K',
            '--bt-max-peers=300',                   // Connect up to 300 peers for 1Gbps VPS saturation
            '--bt-request-peer-speed-limit=100M',   // Request max bandwidth from peers
            `--file-allocation=${fileAlloc}`,       // Instant disk allocation on Linux VPS
            '--disk-cache=64M',                     // 64MB RAM caching to prevent disk I/O lag
            '--bt-tracker-connect-timeout=5',
            '--bt-tracker-timeout=5',
            '--enable-dht=true',
            '--enable-dht6=true',
            '--bt-enable-lpd=true',
            '--enable-peer-exchange=true',
            '--dht-entry-point=router.bittorrent.com:6881',
            '--dht-entry-point=dht.transmissionbt.com:6881',
            '--dht-entry-point=router.utorrent.com:6881',
            '--peer-id-prefix=-TR2940-',
            '--user-agent=Transmission/2.94',
            '--seed-time=0',
            '--summary-interval=1',
            '--allow-overwrite=true',
            '--auto-file-renaming=false',
            '--check-certificate=false'
        ];

        const ariaCmd = isWin ? 'aria2c.exe' : 'aria2c';

        let proc;
        try {
            proc = spawn(ariaCmd, args, { windowsHide: true });
        } catch (spawnErr) {
            return reject(new Error(`aria2c spawn failed: ${spawnErr.message}. Make sure aria2c is installed on VPS: run "apt-get install -y aria2"`));
        }

        let lastUpdateMs = 0;

        proc.stdout.on('data', (chunk) => {
            const text = chunk.toString();

            // Flexible regex parsing: handles metadata phase, fluctuating speeds, and ETA
            const pMatch = text.match(/\(([0-9.]+)%\)/i);
            const speedMatch = text.match(/DL:([0-9.]+[A-Za-z]+)/i);
            const etaMatch = text.match(/ETA:([0-9A-Za-z]+)/i);
            const sizeMatch = text.match(/([0-9.]+[A-Za-z]+)\/([0-9.]+[A-Za-z]+)/i);
            const cnMatch = text.match(/CN:([0-9]+)/i);
            const sdMatch = text.match(/SD:([0-9]+)/i);
            const isMetadata = /\[METADATA\]/i.test(text);

            if (onProgress) {
                const now = Date.now();
                // Throttle updates to every 2 seconds to avoid WhatsApp rate limits
                if (now - lastUpdateMs >= 2000) {
                    lastUpdateMs = now;

                    const percent = pMatch ? parseFloat(pMatch[1]) : 0;
                    const speed = speedMatch ? `${speedMatch[1]}/s` : (isMetadata ? 'Exchanging Metadata...' : 'Connecting...');
                    const eta = etaMatch ? etaMatch[1] : 'Calculating...';
                    const downloaded = sizeMatch ? sizeMatch[1] : (isMetadata ? 'Metadata' : '0 MB');
                    const total = sizeMatch ? sizeMatch[2] : 'Torrent Stream';
                    const peers = cnMatch ? cnMatch[1] : (sdMatch ? sdMatch[1] : '16');
                    const slider = renderSlider(percent);

                    onProgress({
                        percent,
                        speed,
                        eta,
                        downloaded,
                        total,
                        peers,
                        slider,
                        isMetadata
                    });
                }
            }
        });

        proc.stderr.on('data', () => {});

        proc.on('error', (err) => {
            reject(new Error(`Aria2c execution error: ${err.message}. Please verify aria2 is installed via "apt-get install -y aria2"`));
        });

        proc.on('close', (code) => {
            if (code === 0) {
                const file = findDownloadedVideo(jobDir);
                if (file) {
                    resolve({ success: true, filePath: file.path, fileSize: file.size, fileName: file.name });
                } else {
                    reject(new Error('Aria2c completed but no downloaded video file found in output directory.'));
                }
            } else {
                reject(new Error(`Aria2c exited with code ${code}. Check torrent seeds or link validity.`));
            }
        });
    });
}

/**
 * Scan directory for the largest media file
 */
function findDownloadedVideo(dir) {
    if (!fs.existsSync(dir)) return null;
    let largest = null;
    let maxBytes = 0;

    function walk(curr) {
        const entries = fs.readdirSync(curr, { withFileTypes: true });
        for (const entry of entries) {
            const full = path.join(curr, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                const stat = fs.statSync(full);
                if (stat.size > maxBytes && !entry.name.endsWith('.aria2')) {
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
    findDownloadedVideo,
    cleanupJobDir
};
