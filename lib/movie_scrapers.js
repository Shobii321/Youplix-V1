/**
 * Youplix V1 - Movie & 18+ Catalog Scraper (lib/movie_scrapers.js)
 * Scrapes VegaMovies and 18+ adult web series catalog for direct/torrent download links.
 */

const axios = require('axios');
const https = require('https');

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

const COMMON_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
};

/**
 * Multi-Source 18+ Adult Video & Indian Web Series Search
 * Searches Eporner, RedTube, and SpankBang catalogs for playable videos
 */
async function searchAdultVideos(query) {
    const cleanQuery = query.trim();
    if (!cleanQuery) return { success: false, results: [] };

    const results = [];

    // 1. Try Eporner API (High-speed 1080p / 720p adult video catalog)
    try {
        const epUrl = `https://www.eporner.com/api/v2/web/search/?query=${encodeURIComponent(cleanQuery)}&per_page=6&format=json`;
        const epRes = await axios.get(epUrl, {
            headers: COMMON_HEADERS,
            httpsAgent,
            timeout: 6000
        });

        if (epRes.data && Array.isArray(epRes.data.videos)) {
            for (const v of epRes.data.videos.slice(0, 6)) {
                if (v.url) {
                    results.push({
                        title: v.title || 'Adult Video',
                        url: v.url,
                        duration: v.length_min ? `${v.length_min} min` : 'HD Video',
                        quality: '1080p',
                        poster: v.default_thumb?.src || '',
                        source: 'Eporner'
                    });
                }
            }
        }
    } catch (e) {}

    // 2. Try RedTube API (Fast secondary tube API)
    if (results.length === 0) {
        try {
            const rtUrl = `https://api.redtube.com/?data=redtube.Videos.searchVideos&output=json&search=${encodeURIComponent(cleanQuery)}&thumbsize=medium`;
            const rtRes = await axios.get(rtUrl, {
                headers: COMMON_HEADERS,
                httpsAgent,
                timeout: 6000
            });

            if (rtRes.data && Array.isArray(rtRes.data.videos)) {
                for (const item of rtRes.data.videos.slice(0, 6)) {
                    const v = item.video;
                    if (v && v.url) {
                        results.push({
                            title: v.title || 'Adult Video',
                            url: v.url,
                            duration: v.duration ? `${v.duration} min` : '12 min',
                            quality: '720p',
                            poster: v.default_thumb || '',
                            source: 'RedTube'
                        });
                    }
                }
            }
        } catch (e) {}
    }

    // 3. Try SpankBang Scraper (Has full Indian Bold Series episodes & international stars)
    if (results.length === 0) {
        try {
            const sbUrl = `https://spankbang.com/s/${encodeURIComponent(cleanQuery)}/`;
            const sbRes = await axios.get(sbUrl, {
                headers: COMMON_HEADERS,
                httpsAgent,
                timeout: 6000
            });
            const html = sbRes.data || '';
            const videoRegex = /<div[^>]*class="video-item"[^>]*>[\s\S]*?<a[^>]+href="(\/[^"]+)"[^>]*title="([^"]+)"[\s\S]*?<\/div>/gi;
            let m;
            while ((m = videoRegex.exec(html)) !== null && results.length < 6) {
                const vidUrl = `https://spankbang.com${m[1]}`;
                const title = m[2];
                if (!results.some(r => r.url === vidUrl)) {
                    results.push({
                        title,
                        url: vidUrl,
                        duration: 'HD',
                        quality: '1080p',
                        source: 'SpankBang'
                    });
                }
            }
        } catch (e) {}
    }

    return {
        success: results.length > 0,
        results
    };
}

const SEARCH_MIRRORS = [
    'https://vegamovies.dad',
    'https://vegamovies.yt',
    'https://vegamovies.mex',
    'https://vegamovies.im'
];

/**
 * Search 18+ Adult & VegaMovies Catalog
 */
async function searchAdultAndVega(query) {
    const cleanQuery = query.trim();
    const results = [];

    for (const mirror of SEARCH_MIRRORS) {
        try {
            const searchUrl = `${mirror}/?s=${encodeURIComponent(cleanQuery)}`;
            const response = await axios.get(searchUrl, {
                headers: COMMON_HEADERS,
                httpsAgent,
                timeout: 7000
            });

            const html = response.data || '';
            if (!html) continue;

            const articleRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
            let match;

            while ((match = articleRegex.exec(html)) !== null && results.length < 6) {
                const articleHtml = match[1];
                const titleMatch = articleHtml.match(/<h2[^>]*class="entry-title"[^>]*><a href="([^"]+)"[^>]*>([^<]+)<\/a>/i) ||
                                   articleHtml.match(/<a href="([^"]+)"[^>]*rel="bookmark"[^>]*>([^<]+)<\/a>/i);
                const imgMatch = articleHtml.match(/<img[^>]*src="([^"]+)"/i);

                if (titleMatch) {
                    const postUrl = titleMatch[1];
                    const rawTitle = titleMatch[2].replace(/&#8211;/g, '-').replace(/&#8217;/g, "'").trim();
                    const poster = imgMatch ? imgMatch[1] : '';

                    if (!results.some(r => r.url === postUrl)) {
                        results.push({
                            title: rawTitle,
                            url: postUrl,
                            poster
                        });
                    }
                }
            }

            if (results.length > 0) {
                return { success: true, results };
            }
        } catch (e) {
            // Try next mirror
        }
    }

    if (results.length > 0) {
        return { success: true, results };
    }

    return {
        success: false,
        message: `Koi 18+ ya web series result nahi mila: "${cleanQuery}"`,
        results: []
    };
}

module.exports = {
    searchAdultVideos,
    searchAdultAndVega
};
