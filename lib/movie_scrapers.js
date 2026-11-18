/**
 * Youplix V1 - Movie & 18+ Catalog Scraper (lib/movie_scrapers.js)
 * Scrapes VegaMovies and 18+ adult web series catalog for direct/torrent download links.
 */

const axios = require('axios');

const COMMON_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
};

/**
 * Search 18+ Adult & VegaMovies Catalog
 */
async function searchAdultAndVega(query) {
    try {
        const cleanQuery = query.trim();
        const searchUrl = `https://vegamovies.im/?s=${encodeURIComponent(cleanQuery)}`;
        
        let response;
        try {
            response = await axios.get(searchUrl, {
                headers: COMMON_HEADERS,
                timeout: 8000
            });
        } catch (e) {
            // Fallback mirror if primary mirror is blocked
            response = await axios.get(`https://vegamovies.dad/?s=${encodeURIComponent(cleanQuery)}`, {
                headers: COMMON_HEADERS,
                timeout: 8000
            });
        }

        const html = response.data || '';
        const results = [];

        // Simple regex scraper for articles and download links without heavy DOM dependencies
        const articleRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
        let match;

        while ((match = articleRegex.exec(html)) !== null && results.length < 5) {
            const articleHtml = match[1];
            const titleMatch = articleHtml.match(/<h2[^>]*class="entry-title"[^>]*><a href="([^"]+)"[^>]*>([^<]+)<\/a>/i) ||
                               articleHtml.match(/<a href="([^"]+)"[^>]*rel="bookmark"[^>]*>([^<]+)<\/a>/i);
            const imgMatch = articleHtml.match(/<img[^>]*src="([^"]+)"/i);

            if (titleMatch) {
                const postUrl = titleMatch[1];
                const rawTitle = titleMatch[2].replace(/&#8211;/g, '-').replace(/&#8217;/g, "'").trim();
                const poster = imgMatch ? imgMatch[1] : '';

                results.push({
                    title: rawTitle,
                    url: postUrl,
                    poster
                });
            }
        }

        return {
            success: true,
            results
        };
    } catch (err) {
        return {
            success: false,
            message: `VegaMovies / 18+ scraper error: ${err.message}`,
            results: []
        };
    }
}

module.exports = {
    searchAdultAndVega
};
