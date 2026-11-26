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
            const hasExplicitHindi = /hindi|\bhin\b|bollywood/i.test(combinedMeta);
            const hasDualOrMulti = /dual[\s._-]?audio|multi[\s._-]?audio|\bmulti\b|dubbed/i.test(combinedMeta);
            const hasIndian = /🇮🇳/.test(rawTitle) || /tel|tam|tamil|telugu|punjabi|malayalam|kannada/i.test(combinedMeta);
            const isForeign = /french|truefrench|ita|italian|spanish|castellano|español|german|deutsch|polish|pldub|russian|rus|turk|turkish|portuguese/i.test(combinedMeta) 
                || /🇫🇷|🇪🇸|🇵🇱|🇷🇺|🇮🇹|🇩🇪|🇹🇷/.test(rawTitle);

            let audioBadge = '';
            if (hasExplicitHindi && hasDualOrMulti) audioBadge = '🇮🇳 Hindi + Dual';
            else if (hasExplicitHindi) audioBadge = '🇮🇳 Hindi';
            else if (hasDualOrMulti) audioBadge = '🔊 Dual Audio';
            else if (hasIndian) audioBadge = '🇮🇳 Indian Audio';
            else if (isForeign) audioBadge = '🌐 Foreign';
            else audioBadge = '🔊 English / Multi';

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
                    hasExplicitHindi,
                    hasDualOrMulti,
                    hasIndian,
                    isForeign,
                    audioBadge
                });
            }
        }

        // Priority order: 720p / 1080p as default preference
        const qualityRank = { '720p': 1, '1080p': 2, '480p': 3, '4K': 4 };

        // Balanced Seed-First & Language Ranking:
        // Tier 4: Healthy Hindi streams (seeds >= 8) -> Top Priority
        // Tier 3: Healthy High-Speed Multi/Dual/English streams (seeds >= 15)
        // Tier 2: Medium seed streams (seeds >= 8)
        // Tier 1: Low seeds (< 8) or Foreign dubs
        const pool = parsedStreams;
        pool.sort((a, b) => {
            const getTier = (s) => {
                if (s.isForeign) return 1;
                if (s.hasExplicitHindi && s.seeds >= 8) return 4;
                if ((s.hasDualOrMulti || s.hasIndian) && s.seeds >= 15) return 3;
                if (s.seeds >= 15) return 3;
                if (s.seeds >= 8) return 2;
                return 1;
            };

            const tierA = getTier(a);
            const tierB = getTier(b);
            if (tierA !== tierB) return tierB - tierA;

            // Inside same tier, prefer explicit Hindi, then Dual Audio
            const langScoreA = a.hasExplicitHindi ? 2 : (a.hasDualOrMulti ? 1 : 0);
            const langScoreB = b.hasExplicitHindi ? 2 : (b.hasDualOrMulti ? 1 : 0);
            if (langScoreA !== langScoreB) return langScoreB - langScoreA;

            const qA = qualityRank[a.quality] || 99;
            const qB = qualityRank[b.quality] || 99;
            if (qA !== qB) return qA - qB;

            return b.seeds - a.seeds;
        });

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
