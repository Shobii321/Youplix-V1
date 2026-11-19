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
            caption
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

            if (downloadUrl) {
                parsedStreams.push({
                    quality,
                    name,
                    rawTitle,
                    seeds,
                    size,
                    filename,
                    downloadUrl,
                    infoHash: s.infoHash || ''
                });
            }
        }

        // Priority order: 720p / 1080p as default preference
        const qualityRank = { '720p': 1, '1080p': 2, '480p': 3, '4K': 4 };

        // Do not drop low-seed streams, so older & regional movies like "Chal Mera Putt" remain available!
        const pool = parsedStreams;

        pool.sort((a, b) => {
            const rankA = qualityRank[a.quality] || 99;
            const rankB = qualityRank[b.quality] || 99;
            if (rankA !== rankB) return rankA - rankB;
            return b.seeds - a.seeds;
        });

        // Pick top distinct qualities up to 5 options (720p, 1080p, 480p, alternative rips)
        const selected = [];
        const seenQualities = new Set();

        for (const stream of pool) {
            if (!seenQualities.has(stream.quality)) {
                seenQualities.add(stream.quality);
                selected.push(stream);
                if (selected.length >= 4) break;
            }
        }

        // If less than 4 streams found, fill from remaining high-seed options (different audio / releases)
        if (selected.length < 5) {
            for (const s of pool) {
                if (!selected.includes(s)) {
                    selected.push(s);
                    if (selected.length >= 5) break;
                }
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
