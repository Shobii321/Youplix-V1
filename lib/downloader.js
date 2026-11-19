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

    // 2. HubCloud resolver (hubcloud.club, hubcloud.cc, hubcloud.art, hubcloud.link, etc.)
    if (/hubcloud\.[a-z]+/i.test(target)) {
        try {
            const hcRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 12000 });
            const html = hcRes.data || '';

            const directMatch = html.match(/href="([^"]*(?:buzzheavier\.com|pixeldrain\.com|gofile\.io|workers\.dev|\.mkv|\.mp4)[^"]*)"/i) ||
                                html.match(/href="([^"]*\/drive\/[^"]*)"/i) ||
                                html.match(/<a[^>]+class="[^"]*btn[^"]*"[^>]+href="([^"]+)"/i);
            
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

    // 2.8 Linkspop / Linksbaba / Linksfly container resolver (10StarHD links protector)
    if (/linksbaba|linksfly|linkspop|openlinks/i.test(target) && target.includes('/view/')) {
        try {
            const getRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 10000 });
            const cookies = getRes.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
            const html = getRes.data || '';
            const tokenMatch = html.match(/name="(_csrf_token_[^"]+)"\s+value="([^"]+)"/i);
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
                    timeout: 10000
                });
                const postHtml = postRes.data || '';
                const unlockedLinks = [...postHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)]
                    .map(m => m[1])
                    .filter(u => /multicloudlinks|gofile|gdflix|fastdl|hubcloud|pixeldrain|megaup|buzzheavier|\.(mkv|mp4)/i.test(u));
                if (unlockedLinks.length > 0) {
                    const chosen = unlockedLinks.find(u => /multicloudlinks/i.test(u)) ||
                                   unlockedLinks.find(u => /hubcloud/i.test(u)) ||
                                   unlockedLinks.find(u => /gdflix/i.test(u)) ||
                                   unlockedLinks.find(u => /fastdl/i.test(u)) ||
                                   unlockedLinks.find(u => /gofile/i.test(u)) ||
                                   unlockedLinks.find(u => /megaup/i.test(u)) ||
                                   unlockedLinks[0];
                    return await extractDirectMovieLink(chosen);
                }
            }
        } catch (e) {}
    }

    // 2.9 Multicloudlinks resolver (10StarHD direct high-speed cloud)
    if (/multicloudlinks\.com\/view\//i.test(target)) {
        try {
            const mcRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 10000 });
            const m = mcRes.data.match(/href=["'](https?:\/\/[^"']*(?:multidownload|fastdl|download|\.mkv|\.mp4)[^"']*)["']/i);
            if (m && m[1]) {
                const clean = m[1].replace(/&amp;/g, '&');
                return await extractDirectMovieLink(clean);
            }
        } catch (e) {}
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

    // 3. Movie Page Scraping (Vegamovies, SSRMovies, 10StarHD, KatMovieHD, etc.)
    if (/vegamovies|ssrmovies|10starhd|katmovie|luxmovies|hdhub4u|moviesmod/i.test(target)) {
        try {
            const pageRes = await axios.get(target, { headers: COMMON_HEADERS, timeout: 12000 });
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

                if (/hubcloud|multicloudlinks|gdflix|fastdl|pixeldrain|gofile|buzzheavier|megaup|linksbaba|linksfly|linkspop|openlinks|\.(mkv|mp4)/i.test(href)) {
                    candidates.push({ href, text });
                }
            }

            if (candidates.length === 0) {
                const hrefRegex = /href=["']([^"']+)["']/gi;
                while ((m = hrefRegex.exec(pageHtml)) !== null) {
                    const href = m[1];
                    if (!/screenshot|sample|trailer/i.test(href) && /hubcloud|multicloudlinks|gdflix|fastdl|pixeldrain|gofile|buzzheavier|megaup|linksbaba|linksfly|linkspop|openlinks|\.(mkv|mp4)/i.test(href)) {
                        candidates.push({ href, text: '' });
                    }
                }
            }

            // Prioritize download / fast links
            candidates.sort((a, b) => {
                const aScore = (/download|fast|direct|720p|1080p|480p/i.test(a.text) ? 10 : 0) +
                               (/multicloudlinks|hubcloud/i.test(a.href) ? 8 : 0) +
                               (/linksfly|linksbaba/i.test(a.href) ? 5 : 0);
                const bScore = (/download|fast|direct|720p|1080p|480p/i.test(b.text) ? 10 : 0) +
                               (/multicloudlinks|hubcloud/i.test(b.href) ? 8 : 0) +
                               (/linksfly|linksbaba/i.test(b.href) ? 5 : 0);
                return bScore - aScore;
            });

            for (const cand of candidates) {
                try {
                    const resolved = await extractDirectMovieLink(cand.href);
                    if (resolved && resolved !== cand.href && !/\.(jpg|jpeg|png|webp|gif)$/i.test(resolved.split('?')[0]) && !/linksfly|linksbaba|linkspop/i.test(resolved)) {
                        return resolved;
                    }
                } catch (e) {}
            }
        } catch (e) {}
    }

    return target;
}

/**
 * Searches Movie Websites (Vegamovies, SSRMovies, HubCloud) by Movie Name
 */
async function searchMovieWebsite(websiteName, movieQuery) {
    const cleanSite = (websiteName || '').toLowerCase().trim();
    const cleanName = (movieQuery || '').trim();

    let searchUrls = [];

    if (cleanSite.includes('vega') || cleanSite.includes('vegamovies')) {
        searchUrls = [
            `https://vegamovies.latino/?s=${encodeURIComponent(cleanName)}`,
            `https://vegamovies.dad/?s=${encodeURIComponent(cleanName)}`,
            `https://vegamovies.yt/?s=${encodeURIComponent(cleanName)}`,
            `https://vegamovies.mex/?s=${encodeURIComponent(cleanName)}`,
            `https://vegamovies.im/?s=${encodeURIComponent(cleanName)}`
        ];
    } else if (cleanSite.includes('rog') || cleanSite.includes('rogmovies')) {
        searchUrls = [
            `https://rogmovies.cyou/?s=${encodeURIComponent(cleanName)}`,
            `https://rogmovies.in/?s=${encodeURIComponent(cleanName)}`
        ];
    } else if (cleanSite.includes('goku') || cleanSite.includes('gokuhd') || cleanSite.includes('anime')) {
        searchUrls = [
            `https://gokuhd.cc/?s=${encodeURIComponent(cleanName)}`,
            `https://gokuhd.nl/?s=${encodeURIComponent(cleanName)}`
        ];
    } else if (cleanSite.includes('10star') || cleanSite.includes('10starhd')) {
        searchUrls = [
            `https://10starhd.cyou/?s=${encodeURIComponent(cleanName)}`,
            `https://10starhd.top/?s=${encodeURIComponent(cleanName)}`
        ];
    } else if (cleanSite.includes('ssr') || cleanSite.includes('ssrmovies')) {
        searchUrls = [
            `https://ssrmovies.club/?s=${encodeURIComponent(cleanName)}`,
            `https://ssrmovies.lat/?s=${encodeURIComponent(cleanName)}`
        ];
    } else {
        // Universal search: Vegamovies, RogMovies, GokuHD (Anime), 10StarHD, SSRMovies
        searchUrls = [
            `https://vegamovies.latino/?s=${encodeURIComponent(cleanName)}`,
            `https://rogmovies.cyou/?s=${encodeURIComponent(cleanName)}`,
            `https://gokuhd.cc/?s=${encodeURIComponent(cleanName)}`,
            `https://10starhd.cyou/?s=${encodeURIComponent(cleanName)}`,
            `https://vegamovies.dad/?s=${encodeURIComponent(cleanName)}`,
            `https://ssrmovies.lat/?s=${encodeURIComponent(cleanName)}`
        ];
    }

    for (const sUrl of searchUrls) {
        try {
            const res = await axios.get(sUrl, { headers: COMMON_HEADERS, timeout: 10000 });
            const html = res.data || '';

            // Find post link
            const articleMatch = html.match(/<article[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
                                 html.match(/<h2[^>]*class="entry-title"[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
                                 html.match(/<figcaption>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
                                 html.match(/<div[^>]*class="thumb[^"]*"[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
                                 html.match(/<a[^>]+href="([^"]+)"[^>]*rel="bookmark"[^>]*>([\s\S]*?)<\/a>/i) ||
                                 html.match(/class="post-title"[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);

            if (articleMatch && articleMatch[1]) {
                const postUrl = articleMatch[1];
                const rawTitle = articleMatch[2].replace(/<[^>]+>/g, '').trim();

                const directMediaUrl = await extractDirectMovieLink(postUrl);
                if (directMediaUrl && directMediaUrl !== postUrl) {
                    return {
                        success: true,
                        title: rawTitle || cleanName,
                        postUrl: postUrl,
                        directUrl: directMediaUrl
                    };
                }
            }
        } catch (e) {
            continue;
        }
    }

    return { success: false, message: `❌ "${cleanName}" ${cleanSite ? `on ${cleanSite}` : 'on movie sites'} nahi mili.` };
}

/**
 * Universal Movie & Direct Website Document Downloader
 * Supports: Vegamovies, SSRMovies, HubCloud, GDFlix, PixelDrain, Gofile, Buzzheavier, Direct MKV/MP4 Links
 */
async function downloadMovieWebFile(queryOrUrl, siteParam = null, onProgress = null) {
    let clean = (queryOrUrl || '').trim();
    if (!clean) return { success: false, message: '❌ Please provide a movie name or link.' };

    let targetDownloadUrl = clean;
    let movieTitle = 'Youplix_Movie_' + Date.now();

    // 1. If user typed: `.dlmovie vegamovies deadpool` or `.dlmovie Deadpool`
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
        let site = siteParam || '';
        let movieName = clean;

        const tokens = clean.split(/\s+/);
        if (tokens.length >= 2 && /vegamovies|ssrmovies|hubcloud|bollyflix|katmovie|10star|10starhd|rogmovies|gokuhd/i.test(tokens[0])) {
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
    } else {
        targetDownloadUrl = await extractDirectMovieLink(clean);
    }

    if (!targetDownloadUrl) {
        return { success: false, message: '❌ Direct download stream extract nahi ho saka.' };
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

        // WhatsApp document upload hard limit is ~2GB (2000 MB)
        const isOverWhatsAppLimit = contentLength > 2000 * 1024 * 1024;
        const isRawWebPage = /gofile\.io\/d\/|1fichier\.com|megaup\.net/i.test(targetDownloadUrl) && !/\.(mp4|mkv|zip|avi|mov)$/i.test(targetDownloadUrl.split('?')[0]);

        if (isOverWhatsAppLimit || isRawWebPage) {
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
                const dlRes = await downloadWithAria2(targetDownloadUrl, jobDir, onProgress);
                if (dlRes && dlRes.success && dlRes.filePath && fs.existsSync(dlRes.filePath)) {
                    downloadedFile = dlRes.filePath;
                }
            } catch (ariaErr) {
                console.error('Aria2 direct movie download error:', ariaErr.message);
            }
        }

        // Fallback to axios stream if aria2 did not capture file and size is small (< 150MB)
        if (!downloadedFile && contentLength > 0 && contentLength <= 150 * 1024 * 1024) {
            try {
                const tempPath = path.join(jobDir, safeName);
                const resStream = await axios.get(targetDownloadUrl, {
                    responseType: 'stream',
                    headers: COMMON_HEADERS,
                    timeout: 180000,
                    maxRedirects: 5
                });
                const writer = fs.createWriteStream(tempPath);
                resStream.data.pipe(writer);
                await new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                });
                if (fs.existsSync(tempPath)) downloadedFile = tempPath;
            } catch (axErr) {}
        }

        if (downloadedFile && fs.existsSync(downloadedFile)) {
            const stats = fs.statSync(downloadedFile);
            const ext = path.extname(downloadedFile).replace('.', '').toLowerCase();
            let mimetype = 'video/mp4';
            if (ext === 'mkv') mimetype = 'video/x-matroska';
            if (ext === 'webm') mimetype = 'video/webm';
            if (ext === 'zip') mimetype = 'application/zip';

            return {
                success: true,
                isLinkOnly: false,
                filePath: downloadedFile,
                jobDir: jobDir,
                fileName: path.basename(downloadedFile) || fileName,
                sizeBytes: stats.size,
                sizeFormatted: formatBytes(stats.size),
                mimetype: mimetype,
                resolvedUrl: targetDownloadUrl
            };
        }

        // If download failed or file couldn't be retrieved, deliver the high-speed direct download link
        return {
            success: true,
            isLinkOnly: true,
            fileName: fileName,
            sizeBytes: contentLength,
            sizeFormatted: contentLength > 0 ? formatBytes(contentLength) : 'HD Quality',
            downloadUrl: targetDownloadUrl
        };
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
