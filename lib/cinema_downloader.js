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

        const args = [
            torrentOrUrl,
            `--dir=${jobDir}`,
            '--max-connection-per-server=16',
            '--split=16',
            '--min-split-size=1M',
            '--bt-max-peers=120',
            '--bt-tracker-connect-timeout=5',
            '--bt-tracker-timeout=5',
            '--enable-dht=true',
            '--dht-listen-port=6881',
            '--seed-time=0',
            '--summary-interval=1',
            '--allow-overwrite=true',
            '--auto-file-renaming=false'
        ];

        const isWin = process.platform === 'win32';
        const ariaCmd = isWin ? 'aria2c.exe' : 'aria2c';

        let proc;
        try {
            proc = spawn(ariaCmd, args, { windowsHide: true });
        } catch (spawnErr) {
            return reject(new Error(`aria2c spawn failed: ${spawnErr.message}. Make sure aria2c is installed on VPS/PC.`));
        }

        const progressRegex = /\(([0-9.]+)%\).*?DL:([0-9.]+[A-Za-z]+).*?ETA:([0-9A-Za-z]+)/i;
        const sizeRegex = /([0-9.]+[A-Za-z]+)\/([0-9.]+[A-Za-z]+)/i;

        let lastUpdateMs = 0;

        proc.stdout.on('data', (chunk) => {
            const text = chunk.toString();
            const pMatch = text.match(progressRegex);
            const sMatch = text.match(sizeRegex);

            if (pMatch && onProgress) {
                const now = Date.now();
                // Throttle updates to every 2.5 seconds to protect WhatsApp socket
                if (now - lastUpdateMs >= 2500) {
                    lastUpdateMs = now;
                    const percent = parseFloat(pMatch[1]);
                    const speed = pMatch[2];
                    const eta = pMatch[3];
                    const downloaded = sMatch ? sMatch[1] : '';
                    const total = sMatch ? sMatch[2] : '';
                    const slider = renderSlider(percent);

                    onProgress({
                        percent,
                        speed,
                        eta,
                        downloaded,
                        total,
                        slider
                    });
                }
            }
        });

        proc.stderr.on('data', () => {});

        proc.on('error', (err) => {
            reject(new Error(`Aria2c execution error: ${err.message}`));
        });

        proc.on('close', (code) => {
            if (code === 0) {
                // Find downloaded file in jobDir
                const file = findDownloadedVideo(jobDir);
                if (file) {
                    resolve({ success: true, filePath: file.path, fileSize: file.size, fileName: file.name });
                } else {
                    reject(new Error('Aria2c completed but no downloaded video file found in output directory.'));
                }
            } else {
                reject(new Error(`Aria2c exited with non-zero exit code: ${code}`));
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
