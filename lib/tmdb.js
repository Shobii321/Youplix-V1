const axios = require('axios');

/**
 * Fetch Movie / Series details via free Cinemeta (IMDb / Stremio Metahub)
 */
async function searchCinemeta(query, preferredType = 'movie') {
    try {
        const cleanQuery = (query || '').trim();
        const encoded = encodeURIComponent(cleanQuery);
        const searchOrder = preferredType === 'series' ? ['series', 'movie'] : ['movie', 'series'];

        let item = null;
        let matchedType = preferredType || 'movie';

        for (const t of searchOrder) {
            try {
                const res = await axios.get(`https://v3-cinemeta.strem.io/catalog/${t}/top/search=${encoded}.json`, { timeout: 12000 });
                const metas = res.data?.metas || [];
                if (metas.length > 0) {
                    const normQ = cleanQuery.toLowerCase().replace(/[^a-z0-9]/g, '');
                    item = metas.find(m => (m.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normQ) ||
                           metas.find(m => (m.name || '').toLowerCase().includes(cleanQuery.toLowerCase())) ||
                           metas[0];
                    matchedType = t;
                    break;
                }
            } catch (e) {}
        }

        if (!item || !item.imdb_id) {
            return { success: false, message: `❌ Koi movie ya web series nahi mili: "*${cleanQuery}*"` };
        }

        const type = matchedType;

        // Fetch detailed metadata
        let meta = item;
        try {
            const metaRes = await axios.get(`https://v3-cinemeta.strem.io/meta/${type}/${item.imdb_id}.json`, { timeout: 10000 });
            if (metaRes.data?.meta) meta = metaRes.data.meta;
        } catch (e) {}

        const title = meta.name || item.name;
        const year = meta.year || meta.releaseInfo || item.year || 'N/A';
        const rating = meta.imdbRating ? `⭐ ${meta.imdbRating}/10 (IMDb)` : 'N/A';
        const genres = (meta.genres || meta.genre || []).join(', ') || 'N/A';
        const runtime = meta.runtime || 'N/A';
        const cast = (meta.cast || []).slice(0, 5).join(', ') || 'N/A';
        const director = (meta.director || []).join(', ') || 'N/A';
        const awards = meta.awards ? `🏆 *Awards:* ${meta.awards}\n` : '';
        const description = meta.description || 'No summary available.';

        // High quality poster
        const posterUrl = `https://images.metahub.space/poster/large/${item.imdb_id}/img` || meta.poster;

        const caption = 
`🎬 *${title}* ${year !== 'N/A' ? `(${year})` : ''}

⭐ *Rating:* ${rating}
🎭 *Type:* ${type === 'movie' ? 'Movie' : 'Web Series / TV Show'}
🏷️ *Genres:* ${genres}
⏱️ *Runtime:* ${runtime}
🌟 *Cast:* ${cast}
🎥 *Director:* ${director}
${awards}
📝 *Storyline (Overview):*
${description}

━━━━━━━━━━━━━━━━━━━━
🍿 *Movie & Web Series Search*`;

        return {
            success: true,
            imdbId: item.imdb_id,
            type,
            title,
            year,
            rating,
            posterUrl,
            caption,
            videos: meta?.videos || []
        };
    } catch (err) {
        console.error('Cinemeta search error:', err.message);
        return { success: false, message: `❌ Movie search error: ${err.message}` };
    }
}

/**
 * Fetch top seed streams from Torrentio
 */
function parseSizeInMB(sizeStr) {
    if (!sizeStr || sizeStr === 'N/A') return 0;
    const match = sizeStr.match(/([0-9.]+)\s*([GgMm][Bb])/i);
    if (!match) return 0;
    const val = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    if (unit === 'GB') return val * 1024;
    if (unit === 'MB') return val;
    return 0;
}

async function fetchTorrentioStreams(imdbId, type = 'movie', season = 1, episode = 1) {
    try {
        const streamEndpoint = type === 'series' 
            ? `https://torrentio.strem.fun/stream/series/${imdbId}:${season}:${episode}.json`
            : `https://torrentio.strem.fun/stream/movie/${imdbId}.json`;

        const res = await axios.get(streamEndpoint, { timeout: 10000 });
        const rawStreams = res.data?.streams || [];

        if (rawStreams.length === 0) {
            return { success: false, message: 'No active streams found on Torrentio.' };
        }

        // Standard Tier-1 public trackers for rapid DHT & peer discovery on older movies
        const trackers = [
            'udp://tracker.opentrackr.org:1337/announce',
            'udp://open.tracker.cl:1337/announce',
            'udp://9.rarbg.to:2920/announce',
            'udp://tracker.openbittorrent.com:6969/announce',
            'udp://exodus.desync.com:6969/announce',
            'udp://tracker.torrent.eu.org:451/announce',
            'udp://tracker.dler.org:6969/announce',
            'udp://explodie.org:6969/announce',
            'udp://open.stealth.si:80/announce',
            'udp://tracker.moeking.me:6969/announce'
        ].map(t => `&tr=${encodeURIComponent(t)}`).join('');

        const parsedStreams = [];

        for (const s of rawStreams) {
            const rawTitle = s.title || '';
            const name = s.name || '';
            
            // Detect resolution
            let quality = '720p';
            if (/4k|2160p/i.test(name) || /4k|2160p/i.test(rawTitle)) quality = '4K';
            else if (/1080p/i.test(name) || /1080p/i.test(rawTitle)) quality = '1080p';
            else if (/720p/i.test(name) || /720p/i.test(rawTitle)) quality = '720p';
            else if (/480p/i.test(name) || /480p/i.test(rawTitle)) quality = '480p';

            // Extract Seeds
            const seedMatch = rawTitle.match(/👤\s*([0-9]+)/);
            const seeds = seedMatch ? parseInt(seedMatch[1], 10) : 10;

            // Extract Size
            const sizeMatch = rawTitle.match(/💾\s*([0-9.]+\s*[GgMm][Bb])/);
            const size = sizeMatch ? sizeMatch[1] : 'N/A';
            const sizeInMB = parseSizeInMB(size);

            // Filter out massive uncompressed files (> 3500 MB) to keep download fast and efficient
            if (sizeInMB > 3500) {
                continue;
            }

            // Extract filename
            const filename = s.behaviorHints?.filename || `${quality}.mp4`;

            let downloadUrl = s.url || '';
            if (!downloadUrl && s.infoHash) {
                downloadUrl = `magnet:?xt=urn:btih:${s.infoHash}&dn=${encodeURIComponent(filename)}${trackers}`;
            }

            // Language & Audio Detection from title, tags, and flags
            const combinedMeta = `${rawTitle} ${filename} ${name}`.toLowerCase();
            const hasHindi = /hindi|\bhin\b|bollywood/i.test(combinedMeta) || /🇮🇳/.test(rawTitle);
            const hasDualOrMulti = /dual[\s._-]?audio|multi[\s._-]?audio|\bmulti\b|dubbed/i.test(combinedMeta);
            const hasEnglish = /english|\beng\b/i.test(combinedMeta) || /🇬🇧|🇺🇸/.test(rawTitle);
            const isForeign = /french|truefrench|ita|italian|spanish|castellano|español|german|deutsch|polish|pldub|russian|rus|turk|turkish|portuguese/i.test(combinedMeta) 
                || /🇫🇷|🇪🇸|🇵🇱|🇷🇺|🇮🇹|🇩🇪|🇹🇷/.test(rawTitle);

            let audioBadge = '';
            let audioScore = 0;
            if (hasHindi && hasDualOrMulti) {
                audioBadge = '🇮🇳 Hindi + Dual';
                audioScore = 10000;
            } else if (hasHindi) {
                audioBadge = '🇮🇳 Hindi';
                audioScore = 8000;
            } else if (hasDualOrMulti) {
                audioBadge = '🔊 Dual Audio';
                audioScore = 5000;
            } else if (hasEnglish) {
                audioBadge = '🇬🇧 English';
                audioScore = 2000;
            } else if (isForeign) {
                audioBadge = '🌐 Foreign';
                audioScore = -50000; // Deprioritize foreign languages so they never block Hindi/English
            } else {
                audioBadge = '🔊 Multi Audio';
                audioScore = 1000;
            }

            let totalScore = audioScore;
            // Quality preference: 720p & 1080p preferred for speed & device compatibility
            if (quality === '720p') totalScore += 300;
            else if (quality === '1080p') totalScore += 250;
            else if (quality === '480p') totalScore += 100;
            else if (quality === '4K') totalScore += 50;

            // Seed health bonus: higher seeds accelerate download speed (capped at 1500)
            totalScore += Math.min(seeds * 2, 1500);

            if (downloadUrl) {
                parsedStreams.push({
                    quality,
                    name,
                    rawTitle,
                    seeds,
                    size,
                    filename,
                    downloadUrl,
                    infoHash: s.infoHash || '',
                    hasHindi,
                    hasDualOrMulti,
                    isForeign,
                    audioBadge,
                    totalScore
                });
            }
        }

        // Smart Ranking: Prioritize Hindi & Dual Audio streams, healthy seeders, and optimal qualities
        const pool = parsedStreams;
        pool.sort((a, b) => b.totalScore - a.totalScore);

        // Pick top distinct qualities and sources (up to 10 high-speed options as requested)
        const selected = [];
        const seenKeys = new Set();

        for (const s of pool) {
            const key = `${s.quality}_${s.audioBadge}_${s.filename}`;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                selected.push(s);
                if (selected.length >= 10) break;
            }
        }

        return {
            success: true,
            streams: selected,
            allStreamsCount: parsedStreams.length
        };
    } catch (err) {
        console.error('Torrentio fetch error:', err.message);
        return { success: false, message: `Torrentio stream lookup error: ${err.message}` };
    }
}

module.exports = {
    searchCinemeta,
    fetchTorrentioStreams,
    searchMovie: searchCinemeta
};
