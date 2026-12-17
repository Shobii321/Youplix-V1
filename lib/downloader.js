const axios = require('axios');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const instagramGetUrl = require('instagram-url-direct');
const { Tiktok } = require('@tobyg74/tiktok-api-dl');
const yts = require('yt-search');

let TEMP_DOWNLOAD_DIR;
try {
    const { getBotEnvironment } = require('./environment');
    TEMP_DOWNLOAD_DIR = getBotEnvironment().tempDir;
} catch (e) {
    TEMP_DOWNLOAD_DIR = path.join(process.cwd(), 'downloads', 'temp');
}
if (!fs.existsSync(TEMP_DOWNLOAD_DIR)) {
    try { fs.mkdirSync(TEMP_DOWNLOAD_DIR, { recursive: true }); } catch (e) {}
}

/**
 * Format bytes to readable size
 */
function formatBytes(bytes) {
    if (!bytes || bytes === 0) return 'Unknown Size';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

const COMMON_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,video/*,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
};

/**
 * Cobalt Multi-Instance fallback list
 */
const COBALT_INSTANCES = [
    'https://api.cobalt.tools',
    'https://cobalt-api.kwiatekm.tokyo',
    'https://co.wuk.sh',
    'https://cobalt.api.szy.ovh'
];

async function downloadViaCobalt(url, isAudio = false) {
    for (const instance of COBALT_INSTANCES) {
        try {
            const payload = {
                url: url,
                videoQuality: '720',
                downloadMode: isAudio ? 'audio' : 'auto',
                youtubeVideoCodec: 'h264'
            };

            const res = await axios.post(`${instance}/`, payload, {
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'User-Agent': 'Mozilla/5.0'
                },
                timeout: 8000
            });

            if (res.data?.url) {
                return {
                    success: true,
                    videoUrl: res.data.url,
                    filename: res.data.filename || 'download'
                };
            }
        } catch (e) {
            continue;
        }
    }
    return { success: false };
}

/**
 * TikTok Downloader
 */
async function downloadTikTok(url) {
    try {
        if (Tiktok?.Downloader) {
            const data = await Tiktok.Downloader(url, { version: 'v3' });
            if (data?.status === 'success' && data.result) {
                const res = data.result;
                const videoUrl = res.video1 || res.video2 || res.video_hd || res.play;
                if (videoUrl) {
                    return {
                        success: true,
                        platform: 'TikTok',
                        title: res.desc || 'TikTok Video',
                        author: res.author?.nickname || res.nickname || 'TikTok User',
                        videoUrl: videoUrl
                    };
                }
            }
        }
    } catch (e) {}

    const cobalt = await downloadViaCobalt(url);
    if (cobalt.success) {
        return {
            success: true,
            platform: 'TikTok',
            title: cobalt.filename || 'TikTok Video',
            videoUrl: cobalt.videoUrl
        };
    }

    try {
        const res = await axios.post('https://www.tikwm.com/api/', { url: url }, {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
            timeout: 8000
        });
        const data = res.data?.data;
        if (data?.play || data?.hdplay) {
            const playUrl = data.hdplay || data.play;
            return {
                success: true,
                platform: 'TikTok',
                title: data.title || 'TikTok Video',
                author: data.author?.nickname || 'TikTok User',
                videoUrl: playUrl.startsWith('http') ? playUrl : `https://www.tikwm.com${playUrl}`
            };
        }
    } catch (e) {}

    return { success: false, message: '❌ TikTok video fetch nahi ho saki. Link check karein.' };
}

/**
 * Instagram Downloader
 */
async function downloadInstagram(url) {
    try {
        const igData = await instagramGetUrl(url);
        if (igData && igData.url_list && igData.url_list.length > 0) {
            const directUrl = igData.url_list[0];
            return {
                success: true,
                platform: 'Instagram',
                videoUrl: directUrl,
                title: 'Instagram Video / Reel'
            };
        }
    } catch (e) {}

    const cobalt = await downloadViaCobalt(url);
    if (cobalt.success) {
        return {
            success: true,
            platform: 'Instagram',
            videoUrl: cobalt.videoUrl,
            title: cobalt.filename || 'Instagram Video'
        };
    }

    return { success: false, message: '❌ Instagram video fetch nahi ho saki. Profile ya post public honi chahiye.' };
}

/**
 * Facebook Video Downloader
 */
async function downloadFacebook(url) {
    const cobalt = await downloadViaCobalt(url);
    if (cobalt.success) {
        return {
            success: true,
            platform: 'Facebook',
            videoUrl: cobalt.videoUrl,
            title: cobalt.filename || 'Facebook Video'
        };
    }

    try {
        const form = new URLSearchParams();
        form.append('url', url);
        const res = await axios.post('https://snapsave.app/action.php', form.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 8000
        });
        if (res.data) {
            const match = res.data.match(/href="([^"]+)"[^>]*>Download/i);
            if (match && match[1]) {
                return {
                    success: true,
                    platform: 'Facebook',
                    videoUrl: match[1],
                    title: 'Facebook Video'
                };
            }
        }
    } catch (e) {}

    return { success: false, message: '❌ Facebook video fetch nahi ho saki. Link public hona zaroori hai.' };
}

/**
 * YouTube Downloader & Search
 */
async function downloadYouTube(queryOrUrl, isAudio = false) {
    let videoUrl = queryOrUrl.trim();
    let title = 'YouTube Media';

    if (!videoUrl.startsWith('http://') && !videoUrl.startsWith('https://')) {
        try {
            const search = await yts(videoUrl);
            const top = search.videos?.[0];
            if (!top) {
                return { success: false, message: `❌ YouTube par koi video nahi mili: "${videoUrl}"` };
            }
            videoUrl = top.url;
            title = `${top.title} (${top.timestamp})`;
        } catch (e) {
            return { success: false, message: `❌ YouTube search error: ${e.message}` };
        }
    }

    const cobalt = await downloadViaCobalt(videoUrl, isAudio);
    if (cobalt.success) {
        return {
            success: true,
            platform: isAudio ? 'YouTube Audio' : 'YouTube',
            videoUrl: cobalt.videoUrl,
            isAudio: isAudio,
            title: cobalt.filename || title
        };
    }

    return { success: false, message: '❌ YouTube stream generate nahi ho saki.' };
}

let cachedGofileWtScript = null;
let cachedGofileWtTime = 0;
let lastGofileToken = null;

async function resolveGofileDirectLink(gofileUrl) {
    try {
        const idMatch = gofileUrl.match(/gofile\.io\/d\/([a-zA-Z0-9_-]+)/i);
        if (!idMatch) return null;
        const contentId = idMatch[1];

        const now = Date.now();
        if (!cachedGofileWtScript || (now - cachedGofileWtTime > 3600000)) {
            const wtRes = await axios.get('https://gofile.io/js/wt.obf.js', {
                headers: COMMON_HEADERS,
                timeout: 10000
            });
            if (wtRes.data) {
                cachedGofileWtScript = wtRes.data;
                cachedGofileWtTime = now;
            }
        }
        if (!cachedGofileWtScript) return null;

        const sandbox = {
            window: {},
            globalThis: {},
            crypto: crypto.webcrypto,
            navigator: { userAgent: COMMON_HEADERS['User-Agent'] },
            location: { host: 'gofile.io', origin: 'https://gofile.io', href: 'https://gofile.io/' }
        };
        sandbox.globalThis = sandbox;
        sandbox.window = sandbox;

        vm.createContext(sandbox);
        vm.runInContext(cachedGofileWtScript, sandbox);

        const generate = sandbox.generateWT || sandbox.window.generateWT || sandbox.globalThis.generateWT;
        if (typeof generate !== 'function') return null;

        const acc = await axios.post('https://api.gofile.io/accounts', {}, { headers: COMMON_HEADERS, timeout: 8000 });
        const token = acc.data?.data?.token;
        if (!token) return null;

        lastGofileToken = token;
        const wt = await Promise.resolve(generate(token));
        if (!wt) return null;

        const contRes = await axios.get(`https://api.gofile.io/contents/${contentId}`, {
            headers: {
                ...COMMON_HEADERS,
                'Authorization': 'Bearer ' + token,
                'X-Website-Token': wt
            },
            timeout: 10000
        });

        const children = contRes.data?.data?.children || {};
        for (const key of Object.keys(children)) {
            const child = children[key];
            if (child && child.link) {
                return {
                    link: child.link,
                    name: child.name,
                    size: child.size,
                    token: token
                };
            }
        }
    } catch (e) {
        console.error('Gofile direct resolver error:', e.message);
    }
    return null;
}

/**
 * Scrapes direct media download URL from movie website pages (Vegamovies, SSRMovies, HubCloud, GDFlix, PixelDrain, Gofile)
 */
async function extractDirectMovieLink(inputUrl) {
    let target = (inputUrl || '').trim();
    if (!target) return null;

    // 1. Direct PixelDrain
    if (target.includes('pixeldrain.com/u/')) {
        const fileId = target.split('/u/')[1].split('/')[0].split('?')[0];
        return `https://pixeldrain.com/api/file/${fileId}`;
    }

    // 2. HubCloud & HDHub direct cloud resolver (hubcloud, hubdrive, hubcdn, gamerxyt, playdrive)
    if (/hubcloud\.[a-z]+|hubdrive\.[a-z]+|hubcdn\.[a-z]+|gamerxyt\.com/i.test(target)) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });

            let currentUrl = target;
            let pageRes = await axios.get(currentUrl, {
                headers: COMMON_HEADERS,
                httpsAgent: insecureAgent,
                timeout: 12000
            });
            let pageHtml = pageRes.data || '';

            // Step 1: If hubdrive or hubcdn, follow /drive/ link
            const driveMatch = pageHtml.match(/href=["'](https?:\/\/hubcloud\.[a-z]+\/drive\/[^"']+)["']/i);
            if (driveMatch) {
                currentUrl = driveMatch[1];
                const dRes = await axios.get(currentUrl, {
                    headers: COMMON_HEADERS,
                    httpsAgent: insecureAgent,
                    timeout: 12000
                });
                pageHtml = dRes.data || '';
            }

            // Step 2: Follow gamerxyt.com/hubcloud.php link
            const gamerMatch = pageHtml.match(/href=["'](https?:\/\/gamerxyt\.com\/hubcloud\.php[^"']+)["']/i);
            if (gamerMatch) {
                const gamerUrl = gamerMatch[1].replace(/&amp;/g, '&');
                const gRes = await axios.get(gamerUrl, {
                    headers: { ...COMMON_HEADERS, 'Referer': currentUrl },
                    httpsAgent: insecureAgent,
                    timeout: 12000
                });
                const gamerHtml = gRes.data || '';
                const allLinks = [...gamerHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)].map(m => m[1]);
                
                // Priority A: Direct Cloudflare R2 storage (.mkv/.mp4)
                const r2Link = allLinks.find(u => /r2\.cloudflarestorage\.com/i.test(u) && !u.includes('hbplay.pages.dev'));
                if (r2Link) return r2Link;

                // Priority B: Pixeldrain
                const pixel = allLinks.find(u => /pixeldrain\.(?:com|dev)\/u\//i.test(u));
                if (pixel) {
                    const id = pixel.split('/u/')[1].split('?')[0];
                    return `https://pixeldrain.com/api/file/${id}`;
                }

                // Priority C: Direct Buzz / FuckingFast
                const buzz = allLinks.find(u => /fuckingfast\.net|buzzheavier\.com/i.test(u));
                if (buzz) return buzz;
            }

            // Direct link match on HubCloud page
            const directMatch = pageHtml.match(/href="([^"]*(?:r2\.cloudflarestorage\.com|buzzheavier\.com|pixeldrain\.com|gofile\.io|\.mkv|\.mp4)[^"]*)"/i);
            if (directMatch && directMatch[1]) {
                const subUrl = directMatch[1];
                if (subUrl.includes('pixeldrain.com/u/')) {
                    const id = subUrl.split('/u/')[1].split('/')[0].split('?')[0];
                    return `https://pixeldrain.com/api/file/${id}`;
                }
                if (subUrl.startsWith('http')) return subUrl;
            }
        } catch (e) {}
    }

    // 2.3 FastDL embed resolver (fastdl.beer)
    if (/fastdl\.beer/i.test(target)) {
        try {
            const fdRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 12000 });
            const html = String(fdRes.data || '');
            const linkMatch = html.match(/dl\.php\?link=([^"'\s&]+)/i) ||
                              html.match(/reurl\s*=\s*["']([^"']+)["']/i);
            if (linkMatch && linkMatch[1]) {
                let candidate = linkMatch[1];
                if (candidate.includes('link=')) {
                    candidate = decodeURIComponent(candidate.split('link=')[1]);
                }
                if (candidate.startsWith('http')) return candidate;
            }
        } catch (e) {}
    }

    // 2.4 VegaDrive resolver (one.vegadrive.app, one.vegadrive.me)
    if (/vegadrive\.(app|me)/i.test(target)) {
        try {
            // Step 1: Request page to get session cookies
            const sessRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 12000 });
            const cookies = sessRes.headers['set-cookie'];
            const cookieHeader = cookies ? cookies.map(c => c.split(';')[0]).join('; ') : '';
            const pageUrl = sessRes.request?.res?.responseUrl || target;
            const pageHtml = String(sessRes.data || '');

            // Prefer fast mirrors: gofile, buzzheavier, skydrop, transferit
            const mirrorMatch = pageHtml.match(/href="([^"]*\/d\/[^"]*\/(?:gofile|buzzheavier|skydrop|transferit)[^"]*)"/i) ||
                                pageHtml.match(/href="([^"]*\/d\/[^"]*)"/i);
            if (mirrorMatch && mirrorMatch[1]) {
                let mirrorUrl = mirrorMatch[1];
                if (mirrorUrl.startsWith('/')) {
                    const uObj = new URL(pageUrl);
                    mirrorUrl = `${uObj.origin}${mirrorUrl}`;
                }

                // Step 2: Request mirror with session cookies & referer to get bridge URL
                const bridgeRes = await axios.get(mirrorUrl, {
                    headers: {
                        ...COMMON_HEADERS,
                        'Cookie': cookieHeader,
                        'Referer': pageUrl
                    },
                    maxRedirects: 0,
                    validateStatus: () => true,
                    timeout: 10000
                });

                const bridgeUrl = bridgeRes.headers.location;
                if (bridgeUrl) {
                    // Step 3: Follow bridge to get the final cloud hosting link
                    const finalRes = await axios.get(bridgeUrl, {
                        headers: {
                            ...COMMON_HEADERS,
                            'Cookie': cookieHeader,
                            'Referer': pageUrl
                        },
                        maxRedirects: 0,
                        validateStatus: () => true,
                        timeout: 10000
                    });

                    const finalDest = finalRes.headers.location;
                    if (finalDest && finalDest.startsWith('http')) {
                        return await extractDirectMovieLink(finalDest);
                    }
                }
            }
        } catch (e) {}
    }

    // 2.5 VCloud resolver (vcloud.my)
    if (/vcloud\.my/i.test(target)) {
        try {
            const vcRes = await axios.get(target, {
                headers: {
                    ...COMMON_HEADERS,
                    'Referer': 'https://nexdrive.beer/'
                },
                timeout: 12000
            });
            const html = String(vcRes.data || '');
            const match = html.match(/href="([^"]*(?:fastdl|pixeldrain|gofile|\.mkv|\.mp4)[^"]*)"/i);
            if (match && match[1]) {
                return await extractDirectMovieLink(match[1]);
            }
        } catch (e) {}
    }

    // 2.6 NexDrive container resolver (nexdrive.beer, vglist.lol, vglist.top)
    if (/nexdrive\.beer|vglist\./i.test(target)) {
        try {
            const ndRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 12000 });
            const ndHtml = String(ndRes.data || '');
            const candidates = [...ndHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)]
                .map(m => m[1])
                .filter(u => /fastdl\.beer|vcloud\.my|vegadrive|filebee\.live|hubcloud|pixeldrain|gofile|buzzheavier|\.(mp4|mkv|zip)/i.test(u));
            if (candidates.length > 0) {
                const chosen = candidates.find(u => /fastdl\.beer/i.test(u)) ||
                               candidates.find(u => /vegadrive/i.test(u)) ||
                               candidates.find(u => /pixeldrain/i.test(u)) ||
                               candidates.find(u => /vcloud\.my/i.test(u)) ||
                               candidates[0];
                return await extractDirectMovieLink(chosen);
            }
        } catch (e) {}
    }

    // 2.7 Gofile direct resolver with 2026 dynamic token signing
    if (target.includes('gofile.io/d/')) {
        const gf = await resolveGofileDirectLink(target);
        if (gf && gf.link) {
            return gf.link;
        }
    }

    // 2.9 FilmyZilla resolver
    if (/filmyzilla/i.test(target)) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });
            let currentUrl = target;

            // If it's a movie details page, find the 720p / 480p server link
            if (currentUrl.includes('/movie/')) {
                const movRes = await axios.get(currentUrl, { headers: COMMON_HEADERS, httpsAgent: insecureAgent, timeout: 10000 });
                const mHtml = movRes.data || '';
                const serverLinks = [...mHtml.matchAll(/href=["'](https?:\/\/[^"']*\/server\/[^"']+)["']/gi)].map(m => m[1]);
                if (serverLinks.length > 0) {
                    currentUrl = serverLinks.find(u => /720p/i.test(u)) || serverLinks.find(u => /480p/i.test(u)) || serverLinks[0];
                }
            }

            // If it's a server page, find the /download/... link
            if (currentUrl.includes('/server/')) {
                const srvRes = await axios.get(currentUrl, { headers: COMMON_HEADERS, httpsAgent: insecureAgent, timeout: 10000 });
                const sHtml = srvRes.data || '';
                const dlMatch = sHtml.match(/href=["'](\/download\/[^"']+)["']/i) || sHtml.match(/href=["'](https?:\/\/[^"']*\/download\/[^"']+)["']/i);
                if (dlMatch) {
                    let dlUrl = dlMatch[1];
                    if (dlUrl.startsWith('/')) {
                        dlUrl = new URL(dlUrl, currentUrl).href;
                    }
                    // Follow 302 redirect to Google CDN
                    const redirRes = await axios.get(dlUrl, {
                        headers: { ...COMMON_HEADERS, 'Referer': currentUrl },
                        httpsAgent: insecureAgent,
                        maxRedirects: 0,
                        validateStatus: () => true,
                        timeout: 10000
                    });
                    if (redirRes.headers && redirRes.headers.location) {
                        return redirRes.headers.location;
                    }
                }
            }
        } catch (fzErr) {}
    }

    // FilmyFly / Linkmake / Filesdl direct cloud resolver
    if (/linkmake\.in\/view\//i.test(target)) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });
            const lmRes = await axios.get(target, {
                headers: { ...COMMON_HEADERS, 'Referer': 'https://filmyfly.kred/' },
                httpsAgent: insecureAgent,
                timeout: 10000
            });
            const lmHtml = lmRes.data || '';
            const fMatch = lmHtml.match(/href=["'](https?:\/\/[^"']*(?:filesdl\.in\/(?:cloud|drive)\/[^"']+))["']/i);
            if (fMatch && fMatch[1]) {
                return await extractDirectMovieLink(fMatch[1]);
            }
        } catch (e) {}
    }

    if (/filesdl\.in\/(?:cloud|drive)\//i.test(target)) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });
            const fsRes = await axios.get(target, {
                headers: COMMON_HEADERS,
                httpsAgent: insecureAgent,
                timeout: 10000
            });
            const fsHtml = fsRes.data || '';
            const directMatch = fsHtml.match(/href=["'](https?:\/\/[^"']*(?:\.mkv|\.mp4|\/download\/|\/stream\/)[^"']*)["']/i);
            if (directMatch && directMatch[1]) {
                return directMatch[1];
            }
        } catch (e) {}
    }

    if (/linksbaba|linksfly|linkspop|openlinks|mysavelinks|mobilejsr/i.test(target) && target.includes('/view/')) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });
            const getRes = await axios.get(target, { headers: COMMON_HEADERS, httpsAgent: insecureAgent, timeout: 10000 });
            const cookies = getRes.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
            const html = getRes.data || '';
            const tokenMatch = html.match(/name="(_csrf_token_[^"]+)"\s+value="([^"]+)"/i) || html.match(/name="(_csrf)"\s+value="([^"]+)"/i);
            if (tokenMatch) {
                const [_, fieldName, tokenVal] = tokenMatch;
                const params = new URLSearchParams();
                params.append(fieldName, tokenVal);
                const postRes = await axios.post(target, params.toString(), {
                    headers: {
                        ...COMMON_HEADERS,
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'Cookie': cookies || '',
                        'Referer': target
                    },
                    httpsAgent: insecureAgent,
                    timeout: 10000
                });
                const postHtml = postRes.data || '';
                const unlockedLinks = [...postHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)]
                    .map(m => m[1])
                    .filter(u => /multicloudlinks|hubcloud|hubdrive|hubcdn|gofile|gdflix|fastdl|pixeldrain|megaup|buzzheavier|\.(mkv|mp4)/i.test(u));
                if (unlockedLinks.length > 0) {
                    const chosen = unlockedLinks.find(u => /hubcloud|hubdrive/i.test(u)) ||
                                   unlockedLinks.find(u => /multicloudlinks/i.test(u)) ||
                                   unlockedLinks.find(u => /gofile/i.test(u)) ||
                                   unlockedLinks.find(u => /gdflix/i.test(u)) ||
                                   unlockedLinks.find(u => /fastdl/i.test(u)) ||
                                   unlockedLinks.find(u => /pixeldrain/i.test(u)) ||
                                   unlockedLinks[0];
                    return await extractDirectMovieLink(chosen);
                }
            }
        } catch (e) {}
    }

    // 2.9 Multicloudlinks resolver (10StarHD direct high-speed cloud)
    if (/multicloudlinks\.com\/view\//i.test(target)) {
        const https = require('https');
        const insecureAgent = new https.Agent({ rejectUnauthorized: false });

        let mcHtml = '';
        try {
            const mcRes = await axios.get(target, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                    'Referer': target
                },
                httpsAgent: insecureAgent,
                timeout: 20000,
                maxRedirects: 10
            });
            mcHtml = mcRes.data || '';
        } catch (e1) {
            try {
                const mcRes2 = await axios.get(target, {
                    headers: COMMON_HEADERS,
                    httpsAgent: insecureAgent,
                    timeout: 20000,
                    maxRedirects: 10
                });
                mcHtml = mcRes2.data || '';
            } catch (e2) {}
        }

        if (mcHtml) {
            const allLinks = [...mcHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)]
                .map(m => m[1].replace(/&amp;/g, '&'));

            // Priority 1: Turbo / R2 direct download (dr1.multidownload.click) - 100% direct 1-click stream
            const r2Link = allLinks.find(u => /multidownload\.click\/d\//i.test(u));
            if (r2Link) {
                return r2Link;
            }

            // Priority 2: Direct fastdl / download / mkv / mp4
            const dlLink = allLinks.find(u => /(?:fastdl|download|\.mkv|\.mp4)/i.test(u) && !/login|signup|about|telegram|facebook|twitter|whatsapp/i.test(u));
            if (dlLink) {
                return await extractDirectMovieLink(dlLink);
            }

            // Priority 3: Mirrors (pixeldra, gdflix, viking, filebee)
            const mirrorLink = allLinks.find(u => /pixeldra|gdflix|viking|filebee/i.test(u));
            if (mirrorLink) {
                return await extractDirectMovieLink(mirrorLink);
            }
        }
    }

    // 2.10 MegaUp direct resolver
    if (target.includes('megaup.net/')) {
        try {
            const muRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 10000 });
            const m = muRes.data.match(/href=["'](https?:\/\/[^"']*(?:download\.megaup\.net|\.mkv|\.mp4)[^"']*)["']/i);
            if (m && m[1]) {
                return m[1];
            }
        } catch (e) {}
    }

    // 3. Movie Page Scraping (Vegamovies, HDHub4u, 10StarHD, FilmyFly, KatMovieHD, MoviesDrive, Bolly4u, DesiCinemas, SSRMovies)
    if (/vegamovies|vegamovis|ssrmovies|10starhd|katmovie|luxmovies|hdhub4u|moviesmod|filmyfly|moviesdrive|bolly4u|mp4movie|filmyzilla|desicinema/i.test(target)) {
        try {
            const https = require('https');
            const insecureAgent = new https.Agent({ rejectUnauthorized: false });
            const pageRes = await axios.get(target, { headers: COMMON_HEADERS, httpsAgent: insecureAgent, timeout: 12000 });
            const pageHtml = pageRes.data || '';

            const candidates = [];
            const anchorRegex = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            let m;
            while ((m = anchorRegex.exec(pageHtml)) !== null) {
                const href = m[1];
                const text = m[2].replace(/<[^>]+>/g, '').toLowerCase().trim();

                // Skip screenshots, samples, how to download
                if (/screenshot|sample|trailer|how to|dmca|privacy|contact/i.test(text) || /screenshot|sample|trailer/i.test(href)) {
                    continue;
                }

                if (/hubcloud|hubdrive|hubcdn|mobilejsr|multicloudlinks|gdflix|fastdl|pixeldrain|gofile|buzzheavier|megaup|linksbaba|linksfly|linkspop|openlinks|mysavelinks|\.(mkv|mp4)/i.test(href)) {
                    // Extract quality context: 720p, 1080p, 480p from link text, href, or preceding section
                    let quality = '720p';
                    const idx = m.index;
                    const prevSection = pageHtml.slice(Math.max(0, idx - 1200), idx);
                    const qMatch = [...(text + ' ' + href + ' ' + prevSection).matchAll(/(1080p|720p|480p)/gi)].pop();
                    if (qMatch) {
                        quality = qMatch[1].toLowerCase();
                    }
                    candidates.push({ href, text, quality });
                }
            }

            if (candidates.length === 0) {
                const hrefRegex = /href=["']([^"']+)["']/gi;
                while ((m = hrefRegex.exec(pageHtml)) !== null) {
                    const href = m[1];
                    if (!/screenshot|sample|trailer/i.test(href) && /hubcloud|hubdrive|hubcdn|mobilejsr|multicloudlinks|gdflix|fastdl|pixeldrain|gofile|buzzheavier|megaup|linksbaba|linksfly|linkspop|openlinks|mysavelinks|\.(mkv|mp4)/i.test(href)) {
                        candidates.push({ href, text: '', quality: '720p' });
                    }
                }
            }

            // CRITICAL: Prioritize 720p FIRST so file stays UNDER 2GB for direct WhatsApp document sending!
            // 720p = Crisp High Definition & typically 800MB-1.4GB (fits 2GB limit perfectly)
            // 1080p = 3GB-6GB (exceeds 2GB, forced to send link)
            candidates.sort((a, b) => {
                const getQualityScore = (c) => {
                    let score = 0;
                    if (c.quality === '720p') score += 35;
                    else if (c.quality === '1080p') score += 15;
                    else if (c.quality === '480p') score += 10;

                    if (/fast|direct|download|now/i.test(c.text)) score += 10;
                    if (/multicloudlinks|hubcloud|hubdrive/i.test(c.href)) score += 8;
                    if (/linksfly|linksbaba|mysavelinks|mobilejsr/i.test(c.href)) score += 5;
                    return score;
                };
                return getQualityScore(b) - getQualityScore(a);
            });

            for (const cand of candidates) {
                try {
                    const resolved = await extractDirectMovieLink(cand.href);
                    if (resolved && resolved !== cand.href && !/\.(jpg|jpeg|png|webp|gif)$/i.test(resolved.split('?')[0]) && !/linksfly|linksbaba|linkspop|mysavelinks|multicloudlinks\.com\/view|linkmake\.in\/view/i.test(resolved)) {
                        return resolved;
                    }
                } catch (e) {}
            }
        } catch (e) {}
    }

    // Never return unresolved container links
    if (/linksfly|linksbaba|linkspop|mysavelinks|multicloudlinks\.com\/view|linkmake\.in\/view/i.test(target)) {
        return null;
    }

    return target;
}

function scorePostTitle(postTitle, query) {
    const qTokens = (query || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(Boolean);
    const tLower = (postTitle || '').toLowerCase();
    let score = 0;

    // Check for single digit numbers (e.g. sequel parts: 1, 2, 3, 4, 5)
    // If the query asks for "4" and the post title has "2" or "3" and NOT "4", that's a sequel conflict!
    const queryDigits = qTokens.filter(t => /^\d$/.test(t));
    if (queryDigits.length > 0) {
        for (const qd of queryDigits) {
            const hasQd = new RegExp(`\\b${qd}\\b`, 'i').test(tLower);
            if (!hasQd) {
                const titleDigits = (tLower.match(/\b\d\b/g) || []);
                const conflict = titleDigits.some(td => !queryDigits.includes(td));
                if (conflict) {
                    return -100; // Incompatible sequel / part mismatch (e.g. user asked for Part 4, title is Part 2)
                }
            }
        }
    }

    for (const tok of qTokens) {
        if (/^\d+$/.test(tok)) {
            const numRegex = new RegExp(`\\b${tok}\\b`, 'i');
            if (numRegex.test(tLower)) score += 35;
            else if (tok.length === 4) score += 5;
        } else if (tok.length > 2) {
            if (tLower.includes(tok)) score += 10;
        }
    }
    return score;
}

function getSearchVariants(query) {
    const variants = [query];
    // 1. Strip 4-digit years (e.g. 2026, 2025)
    const noYear = query.replace(/\b(19\d\d|20\d\d)\b/g, '').replace(/\s+/g, ' ').trim();
    if (noYear && noYear !== query && !variants.includes(noYear)) {
        variants.push(noYear);
    }
    // 2. Strip words that crash/trigger 520 (sexy, hot, adult, erotic, uncut, 18+, camrip, 1080p, 720p)
    const filtered = query
        .replace(/\b(sexy|hot|erotic|uncut|adult|18\+|camrip|hdrip|web-dl|bluray|1080p|720p|480p|hindi|punjabi|dual audio)\b/gi, '')
        .replace(/\b(19\d\d|20\d\d)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (filtered && filtered.length >= 3 && !variants.includes(filtered)) {
        variants.push(filtered);
    }
    // 3. Try first 2-3 words if long
    const words = (filtered || noYear || query).split(/\s+/).filter(w => w.length >= 3);
    if (words.length > 2) {
        const shortQuery = words.slice(0, 2).join(' ');
        if (!variants.includes(shortQuery)) variants.push(shortQuery);
    }
    return variants;
}

/**
 * Searches Movie Websites (Vegamovies, SSRMovies, HubCloud, 10StarHD) by Movie Name
 */
async function findDesiCinemaWatchPage(query, signal) {
    const title = query.replace(/\s+\(?(?:19|20)\d{2}\)?$/, '').trim();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) return null;
    const watchPage = `https://www.desicinema.org/movies/${slug}/`;
    const { data } = await axios.get(watchPage, {
        headers: COMMON_HEADERS, signal, timeout: 8000, maxRedirects: 0, maxContentLength: 2_000_000
    });
    const heading = String(data).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '';
    const headingSlug = heading.replace(/<[^>]*>/g, '').replace(/\s*\(HD\)\s*$/i, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (headingSlug !== slug || !/watch\s+(?:online|movie)/i.test(String(data))) return null;
    const year = query.match(/\b(?:19|20)\d{2}\b\)?$/)?.[0].replace(')', '');
    if (year && !new RegExp(`\\b${year}\\b`).test(String(data))) return null;
    return { success: true, title, watchPage };
}

async function searchMovieWebsite(websiteName, movieQuery, { signal, acceptUrl } = {}) {
    const cleanSite = (websiteName || '').toLowerCase().trim();
    const cleanName = (movieQuery || '').trim();
    const cleanQuery = cleanName.replace(/&/g, ' ').replace(/\s+/g, ' ').trim();

    const variants = getSearchVariants(cleanQuery);
    let lastFoundTitle = null;

    for (const qVariant of variants) {
        let searchUrls = [];

        if (cleanSite.includes('hdhub') || cleanSite.includes('hdhub4u')) {
            searchUrls = [
                `https://hdhub4u.ms/?s=${encodeURIComponent(qVariant)}`,
                `https://new15.hdhub4u.cl/?utm=mn1&s=${encodeURIComponent(qVariant)}`,
                `https://hub1.hdhub4u.motorcycles/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('katmovie') || cleanSite.includes('katmoviehd')) {
            searchUrls = [
                `https://new3.katmoviehd.top/?s=${encodeURIComponent(qVariant)}`,
                `https://katmovie.website/?s=${encodeURIComponent(qVariant)}`,
                `https://katmoviehd.beauty/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('bolly') || cleanSite.includes('bolly4u') || cleanSite.includes('bollyflix')) {
            searchUrls = [
                `https://bolly4ucom.my/?s=${encodeURIComponent(qVariant)}`,
                `https://bolly4u.dad/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('vega') || cleanSite.includes('vegamovies') || cleanSite.includes('vegamovis')) {
            searchUrls = [
                `https://vegamovis.nl/?s=${encodeURIComponent(qVariant)}`,
                `https://vegamovies.yt/?s=${encodeURIComponent(qVariant)}`,
                `https://vegamovies.latino/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('filmyzilla') || cleanSite.includes('filmyworld')) {
            searchUrls = [
                `https://www.filmyzilla89.com/search/${encodeURIComponent(qVariant)}.html`,
                `https://www.filmyzilla86.com/search/${encodeURIComponent(qVariant)}.html`
            ];
        } else if (cleanSite.includes('desicinema') || cleanSite.includes('desicinemas')) {
            searchUrls = [
                `https://www.desicinema.org/?s=${encodeURIComponent(qVariant)}`,
                `https://desicinemas.pk/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('filmyfly')) {
            searchUrls = [
                `https://filmyfly.kred/search.html?search=${encodeURIComponent(qVariant)}`,
                `https://filmyfly.bond/search.html?search=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('moviesdrive')) {
            searchUrls = [
                `https://new4.moviesdrive.cyou/?s=${encodeURIComponent(qVariant)}`,
                `https://moviesdrives.bid/?s=${encodeURIComponent(qVariant)}`,
                `https://moviedrive.org/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('mp4movie')) {
            searchUrls = [
                `https://mp4moviez.gratis/search.php?q=${encodeURIComponent(qVariant)}`,
                `https://mp4moviez.guru/search.php?q=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('rog') || cleanSite.includes('rogmovies')) {
            searchUrls = [
                `https://rogmovies.cyou/?s=${encodeURIComponent(qVariant)}`,
                `https://rogmovies.in/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('goku') || cleanSite.includes('gokuhd') || cleanSite.includes('anime')) {
            searchUrls = [
                `https://gokuhd.cc/?s=${encodeURIComponent(qVariant)}`,
                `https://gokuhd.nl/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('10star') || cleanSite.includes('10starhd')) {
            searchUrls = [
                `https://10starhd.cyou/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('zeefliz')) {
            searchUrls = [
                `https://zeefliz.com/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('netmirror')) {
            searchUrls = [
                `https://netmirror.app/?s=${encodeURIComponent(qVariant)}`
            ];
        } else if (cleanSite.includes('ssr') || cleanSite.includes('ssrmovies')) {
            searchUrls = [
                `https://ssrmovies.club/?s=${encodeURIComponent(qVariant)}`,
                `https://ssrmovies.lat/?s=${encodeURIComponent(qVariant)}`
            ];
        } else {
            // Default lookup covers every provider with a dedicated command.
            searchUrls = [
                `https://www.filmyzilla89.com/search/${encodeURIComponent(qVariant)}.html`,
                `https://hdhub4u.ms/?s=${encodeURIComponent(qVariant)}`,
                `https://vegamovis.nl/?s=${encodeURIComponent(qVariant)}`,
                `https://new3.katmoviehd.top/?s=${encodeURIComponent(qVariant)}`,
                `https://bolly4ucom.my/?s=${encodeURIComponent(qVariant)}`,
                `https://filmyfly.kred/search.html?search=${encodeURIComponent(qVariant)}`,
                `https://new4.moviesdrive.cyou/?s=${encodeURIComponent(qVariant)}`,
                `https://www.desicinema.org/?s=${encodeURIComponent(qVariant)}`,
                `https://mp4moviez.gratis/search.php?q=${encodeURIComponent(qVariant)}`,
                `https://10starhd.cyou/?s=${encodeURIComponent(qVariant)}`,
                `https://vegamovies.latino/?s=${encodeURIComponent(qVariant)}`,
                `https://ssrmovies.lat/?s=${encodeURIComponent(qVariant)}`,
                `https://netmirror.app/?s=${encodeURIComponent(qVariant)}`,
                `https://zeefliz.com/?s=${encodeURIComponent(qVariant)}`,
                `https://rogmovies.in/?s=${encodeURIComponent(qVariant)}`,
                `https://gokuhd.cc/?s=${encodeURIComponent(qVariant)}`
            ];
        }

        let variantFoundPost = false;

        for (const sUrl of searchUrls) {
            signal?.throwIfAborted();
            try {
                const https = require('https');
                const insecureAgent = new https.Agent({ rejectUnauthorized: false });
                const res = await axios.get(sUrl, { headers: COMMON_HEADERS, httpsAgent: insecureAgent, timeout: 10000, signal });
                const html = res.data || '';

                // Extract ALL matching posts on the page (supports 10StarHD figcaption, Vegamovies article, and h2/h3 titles)
                const postMatches = [];
                const seenHrefs = new Set();

                const addPost = (pHref, rawTitle) => {
                    if (!pHref) return;
                    let fullHref = pHref;
                    if (fullHref.startsWith('/')) {
                        try { fullHref = new URL(fullHref, sUrl).href; } catch(e) {}
                    }
                    if (!fullHref || !fullHref.startsWith('http') || seenHrefs.has(fullHref)) return;
                    if (/\/(category|tag|author|page)\/|dmca|privacy|contact|how-to|t\.me/i.test(fullHref)) return;
                    let pTitle = (rawTitle || '').replace(/<[^>]+>/g, '').trim();
                    pTitle = pTitle.replace(/&#0*38;|&amp;/gi, '&').replace(/&#0*39;/gi, "'").replace(/&quot;/gi, '"');
                    if (!pTitle || pTitle.length < 3) return;
                    seenHrefs.add(fullHref);
                    const score = scorePostTitle(pTitle, cleanQuery);
                    if (score > 0) {
                        postMatches.push({ href: fullHref, title: pTitle, score });
                    }
                };

                // 1. 10StarHD style (<figcaption>...<a href="..."><p>Title</p></a>)
                const figs = html.match(/<figcaption[^>]*>[\s\S]*?<\/figcaption>/gi) || [];
                                for (const fig of figs) {
                    const m = fig.match(/<a[^>]+href="([^"]+)"[^>]*>[\s\S]*?<p>([^<]+)<\/p>/i);
                    if (m) addPost(m[1], m[2]);
                }
                
                // 2. Vegamovies & SSRMovies style (<article>...<a href="...">Title</a>)
                const articles = html.match(/<article[^>]*>[\s\S]*?<\/article>/gi) || [];
                for (const art of articles) {
                    const m = art.match(/<h[23][^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
                              art.match(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
                    if (m) addPost(m[1], m[2]);
                }

                // 3. FilmyZilla, FilmyFly, MP4Moviez style (<a href=".../movie/....html">Title</a>)
                const movieLinks = [...html.matchAll(/<a[^>]+href=["']([^"']*(?:\/movie\/|\/movies\/|\/server\/)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
                for (const ml of movieLinks) {
                    addPost(ml[1], ml[2]);
                }

                // 4. Fallback generic postRegex
                if (postMatches.length === 0) {
                    const postRegex = /<(?:article|h2|h3|figcaption|div)[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
                    let pm;
                    while ((pm = postRegex.exec(html)) !== null) {
                        addPost(pm[1], pm[2]);
                    }
                }

                if (postMatches.length > 0) {
                    variantFoundPost = true;
                }

                postMatches.sort((a, b) => b.score - a.score);

                for (const post of postMatches) {
                    signal?.throwIfAborted();
                    if (post.score >= 15 && !lastFoundTitle) {
                        lastFoundTitle = post.title;
                    }
                    const directMediaUrl = await extractDirectMovieLink(post.href);
                    if (acceptUrl && !acceptUrl(directMediaUrl)) continue;
                    if (directMediaUrl && directMediaUrl !== post.href && !/linksfly|linksbaba|linkspop|mysavelinks|multicloudlinks\.com\/view|linkmake\.in\/view/i.test(directMediaUrl)) {
                        return {
                            success: true,
                            title: post.title || cleanName,
                            postUrl: post.href,
                            directUrl: directMediaUrl
                        };
                    }
                }
            } catch (e) {
                                continue;
            }
        }

        // If this variant found relevant posts, do not continue down to looser variants
        if (variantFoundPost) {
            break;
        }
    }

    // If post was found on the site, but its links are GDTot only or dead server (e.g. WebXHD 520 / GDTot dead)
    if (lastFoundTitle) {
        return {
            success: false,
            message: `⚠️ *"${lastFoundTitle}"* mil gayi, lekin iska download server is waqt offline / dead hai (e.g. GDTot expired ya WebXHD offline).`
        };
    }

    return { success: false, message: `❌ "${cleanName}" ${cleanSite ? `on ${cleanSite}` : 'on movie sites'} nahi mili.` };
}

/**
 * Universal Movie & Direct Website Document Downloader
 * Supports: Vegamovies, SSRMovies, HubCloud, GDFlix, PixelDrain, Gofile, Buzzheavier, Direct MKV/MP4 Links
 */
async function search1337x(title) {
    const lookupTitle = title.replace(/\s+\(?(?:19|20)\d{2}\)?$/, '').trim();
    const terms = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    if (!lookupTitle || !terms.length) return [];
    const { data } = await axios.get(
        `https://1337x.la/search/${encodeURIComponent(lookupTitle)}/1/`,
        { headers: COMMON_HEADERS, timeout: 12000, maxRedirects: 0, maxContentLength: 2_000_000 }
    );
    const results = new Map();
    for (const row of String(data).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const link = row[1].match(/href=["'](\/torrent\/\d+\/[\w.%+-]+\/)["']/i);
        if (!link) continue;
        const name = decodeURIComponent(link[1].split('/')[3]).replace(/-/g, ' ');
        const words = new Set(name.toLowerCase().match(/[\p{L}\p{N}]+/gu));
        if (!terms.every(term => words.has(term))) continue;
        const size = row[1].match(/class=["'][^"']*\bsize\b[^"']*["'][^>]*>\s*([\d.]+\s*(?:GB|MB))/i)?.[1];
        const seeders = row[1].match(/class=["'][^"']*\bseeds\b[^"']*["'][^>]*>\s*(\d+)/i)?.[1];
        results.set(link[1], { id: '1337x', name, size, seeders, url: `https://1337x.la${link[1]}` });
    }
    return [...results.values()].sort((a, b) => Number(b.seeders || 0) - Number(a.seeders || 0)).slice(0, 8);
}
async function downloadMovieWebFile(queryOrUrl, siteParam = null, onProgress = null) {
    let clean = (queryOrUrl || '').trim();
    if (!clean) return { success: false, message: '❌ Please provide a movie name or link.' };

    let targetDownloadUrl = clean;
    let movieTitle = 'Youplix_Movie_' + Date.now();
    const torrentPage = /^https:\/\/1337x\.la\/torrent\/\d+\//i.test(clean);
    if (siteParam === '1337x' && !torrentPage) {
        return { success: false, message: 'Send a movie title or a 1337x torrent detail link.' };
    }
    const movieLimitBytes = 3_000_000_000;

    // 1. If user typed: `.dlmovie vegamovies deadpool` or `.dlmovie Deadpool`
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
        let site = siteParam || '';
        let movieName = clean;

        const tokens = clean.split(/\s+/);
        if (tokens.length >= 2 && /vegamovies|ssrmovies|hubcloud|hdhub4u|hdhub|bollyflix|bolly4u|katmovie|katmoviehd|10star|10starhd|rogmovies|gokuhd/i.test(tokens[0])) {
            site = tokens[0];
            movieName = tokens.slice(1).join(' ');
        }

        const searchRes = await searchMovieWebsite(site, movieName);
        if (searchRes.success && searchRes.directUrl) {
            targetDownloadUrl = searchRes.directUrl;
            movieTitle = searchRes.title;
        } else {
            return { success: false, message: searchRes.message || `❌ Movie "${movieName}" nahi mili.` };
        }
    } else if (torrentPage) {
        try {
            const { data } = await axios.get(clean, {
                headers: COMMON_HEADERS, timeout: 12000, maxRedirects: 0,
                maxContentLength: 2_000_000
            });
            const magnet = String(data).match(/href=["'](magnet:\?[^"']+)["']/i);
            const size = String(data).match(/Total size[\s\S]{0,100}?(\d+(?:\.\d+)?)\s*(GB|MB)/i);
            if (!magnet || !size) {
                return { success: false, message: '1337x magnet or listing size could not be verified.' };
            }
            const unit = size[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2;
            const precision = (size[1].split('.')[1] || '').length;
            const upperSize = (Number(size[1]) + 10 ** -precision / 2) * unit;
            if (upperSize > movieLimitBytes) {
                return { success: false, message: '1337x listing exceeds the 3 GB movie limit.' };
            }
            targetDownloadUrl = magnet[1].replace(/&amp;/gi, '&');
        } catch {
            return { success: false, message: 'Could not read the 1337x listing.' };
        }
    } else {
        targetDownloadUrl = await extractDirectMovieLink(clean);
    }

    if (!targetDownloadUrl) {
        return { success: false, message: '❌ Direct download stream extract nahi ho saka.' };
    }

    // Double check: if targetDownloadUrl is still an intermediate MultiCloud container, resolve the direct media stream
    if (/multicloudlinks\.com\/view\//i.test(targetDownloadUrl)) {
        try {
            const resolvedMC = await extractDirectMovieLink(targetDownloadUrl);
            if (resolvedMC && !/multicloudlinks\.com\/view/i.test(resolvedMC)) {
                targetDownloadUrl = resolvedMC;
            }
        } catch (e) {}
    }

    if (/multicloudlinks\.com\/view\//i.test(targetDownloadUrl)) {
        return {
            success: false,
            message: `⚠️ Is movie ka high-speed stream unlock nahi ho saka (server busy). Kripya thori der baad dubara koshish karein.`
        };
    }

    try {
        // Fetch Headers to detect filename & size
        let fileName = movieTitle.replace(/[^a-zA-Z0-9._-]/g, '_') + '.mkv';
        let contentLength = 0;

        try {
            const reqHeaders = { ...COMMON_HEADERS };
            if (targetDownloadUrl.includes('gofile.io') && lastGofileToken) {
                reqHeaders['Cookie'] = `accountToken=${lastGofileToken}`;
            }

            const headRes = await axios.head(targetDownloadUrl, {
                headers: reqHeaders,
                timeout: 12000,
                maxRedirects: 5
            });

            contentLength = parseInt(headRes.headers['content-length'] || '0', 10);
            const contentDisp = headRes.headers['content-disposition'];
            if (contentDisp) {
                const match = contentDisp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
                if (match && match[1]) {
                    fileName = decodeURIComponent(match[1].trim());
                }
            }
        } catch (hErr) {
            try {
                const urlPath = new URL(targetDownloadUrl).pathname;
                const possibleName = path.basename(urlPath);
                if (possibleName && (possibleName.endsWith('.mkv') || possibleName.endsWith('.mp4') || possibleName.endsWith('.zip') || possibleName.endsWith('.webm') || possibleName.endsWith('.avi'))) {
                    fileName = decodeURIComponent(possibleName);
                }
            } catch (e) {}
        }

        const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const { downloadWithAria2 } = require('./cinema_downloader');
        const jobDir = path.join(TEMP_DOWNLOAD_DIR, `webjob_${Date.now()}`);
        if (!fs.existsSync(jobDir)) {
            try { fs.mkdirSync(jobDir, { recursive: true }); } catch (e) {}
        }

        // If target is an unresolvable web page container (where direct media stream couldn't be extracted), return link
        const isRawWebPage = /gofile\.io\/d\/|1fichier\.com|megaup\.net/i.test(targetDownloadUrl) && !/\.(mp4|mkv|zip|avi|mov)$/i.test(targetDownloadUrl.split('?')[0]);

        if (isRawWebPage) {
            return {
                success: true,
                isLinkOnly: true,
                fileName: fileName,
                sizeBytes: contentLength,
                sizeFormatted: contentLength > 0 ? formatBytes(contentLength) : 'HD Quality',
                downloadUrl: targetDownloadUrl
            };
        }

        // High-Speed Direct Media Download up to 2GB WhatsApp Limit
        let downloadedFile = null;

        // If target is a direct Gofile stream (file-*.gofile.io)
        if (targetDownloadUrl.includes('gofile.io/download/web/')) {
            try {
                const tempPath = path.join(jobDir, safeName);
                const reqHeaders = { ...COMMON_HEADERS };
                if (lastGofileToken) reqHeaders['Cookie'] = `accountToken=${lastGofileToken}`;
                const resStream = await axios.get(targetDownloadUrl, {
                    responseType: 'stream',
                    headers: reqHeaders,
                    timeout: 300000
                });
                const writer = fs.createWriteStream(tempPath);
                resStream.data.pipe(writer);
                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                });
                if (fs.existsSync(tempPath) && fs.statSync(tempPath).size > 1024 * 1024) {
                    downloadedFile = tempPath;
                }
            } catch (gfDlErr) {
                console.error('Gofile stream download error:', gfDlErr.message);
            }
        }

        // Aria2 multi-threaded download for other direct streams
        if (!downloadedFile) {
            try {
                const quality = torrentPage ? clean.match(/\b(?:2160|1080|720|480)p\b/i)?.[0] : undefined;
                const reportProgress = onProgress && quality
                    ? progress => onProgress({ ...progress, quality })
                    : onProgress;
                const dlRes = await downloadWithAria2(targetDownloadUrl, jobDir, reportProgress);
                if (dlRes && dlRes.success && dlRes.filePath && fs.existsSync(dlRes.filePath)) {
                    downloadedFile = dlRes.filePath;
                }
            } catch (ariaErr) {
                console.error('Aria2 direct movie download error:', ariaErr.message);
            }
        }

        // Robust high-speed direct stream download (Axios stream) for ANY file size if aria2 was skipped/blocked
        if (!downloadedFile) {
            try {
                const tempPath = path.join(jobDir, safeName);
                const https = require('https');
                const insecureAgent = new https.Agent({ rejectUnauthorized: false });
                const reqHeaders = { ...COMMON_HEADERS };
                if (targetDownloadUrl.includes('gofile.io') && lastGofileToken) {
                    reqHeaders['Cookie'] = `accountToken=${lastGofileToken}`;
                }

                const resStream = await axios.get(targetDownloadUrl, {
                    responseType: 'stream',
                    headers: reqHeaders,
                    httpsAgent: insecureAgent,
                    timeout: 600000,
                    maxRedirects: 5
                });

                const totalBytes = parseInt(resStream.headers['content-length'] || contentLength || '0', 10);
                let receivedBytes = 0;
                let lastReportTime = Date.now();
                let lastReportBytes = 0;

                const writer = fs.createWriteStream(tempPath);

                resStream.data.on('data', (chunk) => {
                    receivedBytes += chunk.length;
                    const now = Date.now();
                    if (now - lastReportTime >= 2500 && onProgress) {
                        const elapsedSec = (now - lastReportTime) / 1000;
                        const bytesDiff = receivedBytes - lastReportBytes;
                        const speedBps = elapsedSec > 0 ? bytesDiff / elapsedSec : 0;
                        const speedStr = formatBytes(speedBps) + '/s';
                        const percent = totalBytes > 0 ? Math.min(99.9, (receivedBytes / totalBytes) * 100) : 0;
                        const remainingBytes = Math.max(0, totalBytes - receivedBytes);
                        const etaSec = speedBps > 0 ? Math.round(remainingBytes / speedBps) : 0;
                        const etaStr = etaSec > 0 ? `${Math.floor(etaSec / 60)}m ${etaSec % 60}s` : 'Calculating...';
                        const sliderBlocks = Math.round((percent / 100) * 10);
                        const slider = '█'.repeat(sliderBlocks) + '░'.repeat(Math.max(0, 10 - sliderBlocks));

                        onProgress({
                            percent,
                            slider,
                            speed: speedStr,
                            eta: etaStr,
                            downloaded: formatBytes(receivedBytes),
                            total: totalBytes > 0 ? formatBytes(totalBytes) : 'HD Quality'
                        });

                        lastReportTime = now;
                        lastReportBytes = receivedBytes;
                    }
                });

                resStream.data.pipe(writer);

                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                    resStream.data.on('error', reject);
                });

                if (fs.existsSync(tempPath) && fs.statSync(tempPath).size > 1024 * 1024) {
                    downloadedFile = tempPath;
                }
            } catch (axErr) {
                console.error('Direct Axios stream download error:', axErr.message);
            }
        }

        if (downloadedFile && fs.existsSync(downloadedFile)) {
            const stats = fs.statSync(downloadedFile);
            if (torrentPage && stats.size > movieLimitBytes) {
                fs.rmSync(jobDir, { recursive: true, force: true });
                return { success: false, message: 'Downloaded file exceeds the 3 GB movie limit.' };
            }
            const ext = path.extname(downloadedFile).replace('.', '').toLowerCase();
            let mimetype = 'video/mp4';
            if (ext === 'mkv') mimetype = 'video/x-matroska';
            if (ext === 'webm') mimetype = 'video/webm';
            if (ext === 'zip') mimetype = 'application/zip';

            // Auto-split file if > 1950MB (WhatsApp Document Limit) so large movies/series deliver directly to chat!
            const { splitLargeFile } = require('./cinema_downloader');
            const parts = splitLargeFile(downloadedFile, 1950 * 1024 * 1024);

            return {
                success: true,
                isLinkOnly: false,
                filePath: parts.length === 1 ? parts[0] : null,
                parts: parts,
                jobDir: jobDir,
                fileName: path.basename(downloadedFile) || fileName,
                sizeBytes: stats.size,
                sizeFormatted: formatBytes(stats.size),
                mimetype: mimetype,
                resolvedUrl: targetDownloadUrl
            };
        }

        // If target is an unresolved container link, never return it to the user
        if (/multicloudlinks\.com\/view|linksfly|linksbaba|linkspop|mysavelinks|linkmake\.in/i.test(targetDownloadUrl)) {
            return {
                success: false,
                message: `⚠️ Is video ka direct high-speed stream unlock nahi ho saka. Kripya thori der baad dubara koshish karein.`
            };
        }

        // If direct file download failed but target is a genuine verified stream URL
        if (targetDownloadUrl && targetDownloadUrl.startsWith('http') && !/how-to|about|contact|dmca|javascript:/i.test(targetDownloadUrl)) {
            return {
                success: true,
                isLinkOnly: true,
                fileName: fileName,
                sizeBytes: contentLength,
                sizeFormatted: contentLength > 0 ? formatBytes(contentLength) : 'HD Quality',
                downloadUrl: targetDownloadUrl
            };
        }

        return { success: false, message: '❌ Direct stream download nahi ho saka.' };
    } catch (err) {
        return { success: false, message: `❌ Movie download failed: ${err.message}` };
    }
}

/**
 * Universal Downloader
 */
async function downloadMedia(url, isAudio = false) {
    const clean = (url || '').trim();
    if (!clean) return { success: false, message: '❌ Please provide a valid link!' };

    if (/tiktok\.com/i.test(clean)) {
        return await downloadTikTok(clean);
    } else if (/instagram\.com/i.test(clean)) {
        return await downloadInstagram(clean);
    } else if (/facebook\.com|fb\.watch|fb\.com/i.test(clean)) {
        return await downloadFacebook(clean);
    } else if (/youtube\.com|youtu\.be/i.test(clean)) {
        return await downloadYouTube(clean, isAudio);
    } else {
        const cobalt = await downloadViaCobalt(clean, isAudio);
        if (cobalt.success) {
            return {
                success: true,
                platform: 'Social Media',
                videoUrl: cobalt.videoUrl,
                title: cobalt.filename || 'Downloaded Media'
            };
        }
        return { success: false, message: '❌ Unsupported link. Supported: YouTube, Instagram, TikTok, Facebook, Vegamovies, SSRMovies, Direct Media links.' };
    }
}

module.exports = {
    findDesiCinemaWatchPage,
    search1337x,
    downloadMedia,
    downloadTikTok,
    downloadInstagram,
    downloadFacebook,
    downloadYouTube,
    downloadMovieWebFile,
    searchMovieWebsite,
    extractDirectMovieLink,
    formatBytes
};
