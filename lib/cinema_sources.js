const axios = require('axios');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { buildTorrentMagnet, fetchTorrentioStreams } = require('./tmdb');
const { searchProwlarr } = require('./prowlarr');

const probe = promisify(execFile);
const defaultManifest = 'https://mediafusionfortheweebs.midnightignite.me/manifest.json';
const infoHashPattern = /^[a-f0-9]{40}$/i;

async function fetchMediaFusion(imdbId, type, season, episode) {
    const setting = process.env.MEDIAFUSION_MANIFEST_URL?.trim() || defaultManifest;
    if (setting.toLowerCase() === 'off') return [];
    const url = new URL(setting);
    if (url.protocol !== 'https:' || url.username || url.password || !url.pathname.endsWith('/manifest.json')) {
        throw new Error('Invalid MediaFusion manifest configuration');
    }
    const id = type === 'series' ? `${imdbId}:${season}:${episode}` : imdbId;
    url.pathname = url.pathname.replace(/\/manifest\.json$/, `/stream/${type}/${id}.json`);
    const { data } = await axios.get(url.href, { timeout: 7000, maxRedirects: 0, maxContentLength: 1024 ** 2 });
    if (!Array.isArray(data?.streams)) return [];

    return data.streams.flatMap(stream => {
        const hash = typeof stream?.infoHash === 'string' ? stream.infoHash.toLowerCase() : '';
        if (!infoHashPattern.test(hash)) return [];
        const fileIdx = Number.isSafeInteger(stream.fileIdx) && stream.fileIdx >= 0 ? stream.fileIdx : null;
        if (type === 'series' && fileIdx === null) return [];

        const description = typeof stream.description === 'string' ? stream.description : '';
        const heading = typeof stream.name === 'string' ? stream.name : '';
        const filename = typeof stream.behaviorHints?.filename === 'string' ? stream.behaviorHints.filename.slice(0, 240) : '';
        const size = description.match(/📦\s*([0-9.]+)\s*(GB|GiB|MB|MiB|KB|KiB|B)\b/i);
        const units = { GB: 1024 ** 3, GIB: 1024 ** 3, MB: 1024 ** 2, MIB: 1024 ** 2, KB: 1024, KIB: 1024, B: 1 };
        const bytes = size ? Number(size[1]) * units[size[2].toUpperCase()] : null;
        if (bytes && (type === 'series' ? bytes >= 1_000_000_000 : bytes > 3_000_000_000)) return [];

        const audio = description.split(/\r?\n/).find(line => line.trim().startsWith('🌐')) || '';
        const hasExplicitHindi = /\b(?:hindi|hin)\b/i.test(audio) || /\b(?:hindi|hin)\b/i.test(filename);
        const qualityMatch = `${heading} ${filename}`.match(/\b(?:4k|2160p|1080p|720p|576p|480p)\b/i);
        const quality = qualityMatch?.[0].toLowerCase();
        const seeds = description.match(/👤\s*([0-9][0-9,]*)/);
        return [{
            infoHash: hash,
            downloadUrl: buildTorrentMagnet(hash, filename || 'MediaFusion'),
            sourceName: 'MediaFusion',
            fileIdx: type === 'series' ? fileIdx : null,
            quality: quality === '2160p' || quality === '4k' ? '4K' : (quality || 'Unknown quality'),
            size: size ? `${size[1]} ${size[2]}` : 'Unknown',
            seeds: seeds ? Number(seeds[1].replace(/,/g, '')) : null,
            hasExplicitHindi,
            audioBadge: hasExplicitHindi ? 'Hindi listed' : 'Audio unknown'
        }];
    });
}

async function searchCinemaSources(imdbId, type, season, episode, { title, year } = {}) {
    const hasImdbId = /^tt[0-9]+$/.test(imdbId);
    if (!['movie', 'series'].includes(type)) return { success: false, streams: [] };
    if (type === 'series' && (!Number.isSafeInteger(season) || season < 1 ||
        !Number.isSafeInteger(episode) || episode < 1)) return { success: false, streams: [] };

    const [torrentio, mediaFusion, prowlarr] = await Promise.allSettled([
        hasImdbId ? fetchTorrentioStreams(imdbId, type, season, episode) : null,
        hasImdbId ? fetchMediaFusion(imdbId, type, season, episode) : [],
        searchProwlarr({ imdbId: hasImdbId ? imdbId : undefined, type, season, episode, title, year })
    ]);
    if (mediaFusion.status === 'rejected') {
        const error = mediaFusion.reason;
        console.warn('[MediaFusion lookup]', error.response?.status || error.code || 'request unavailable');
    }

    if (prowlarr.status === 'rejected') {
        const error = prowlarr.reason;
        console.warn('[Prowlarr lookup]', error.response?.status || error.code || 'request unavailable');
    }

    const unique = new Map();
    const candidates = [
        ...(torrentio.value?.streams || []).map(stream => ({ ...stream, sourceName: 'Torrentio' })),
        ...(mediaFusion.value || []),
        ...(prowlarr.value || [])
    ];
    for (const candidate of candidates) {
        const key = candidate.infoHash?.toLowerCase() || candidate.downloadUrl || candidate.prowlarrDownloadUrl;
        const current = unique.get(key);
        if (!current) {
            unique.set(key, candidate);
            continue;
        }
        const choose = type === 'series' && current.fileIdx == null && candidate.fileIdx != null ? candidate : current;
        const hasExplicitHindi = current.hasExplicitHindi || candidate.hasExplicitHindi;
        const highestCount = Math.max(current.seeds ?? -1, candidate.seeds ?? -1);
        const sources = current.sourceName.split(' + ');
        if (!sources.includes(candidate.sourceName) && !(candidate.prowlarrRelease && sources.some(name => name.startsWith('Prowlarr')))) {
            sources.push(candidate.sourceName);
        }
        unique.set(key, {
            ...choose,
            sourceName: sources.join(' + '),
            seeds: highestCount < 0 ? null : highestCount,
            hasExplicitHindi,
            audioBadge: hasExplicitHindi ? 'Hindi listed' : choose.audioBadge
        });
    }

    const streams = [...unique.values()]
        .sort((a, b) => Number(Boolean(b.hasExplicitHindi)) - Number(Boolean(a.hasExplicitHindi)) || (b.seeds ?? -1) - (a.seeds ?? -1))
        .slice(0, 14);
    return { success: streams.length > 0, streams };
}

async function documentAudioLabel(filePath) {
    try {
        const { stdout } = await probe('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries',
            'stream_tags=language', '-of', 'json', filePath], { timeout: 8000, windowsHide: true, maxBuffer: 64 * 1024 });
        const languages = (JSON.parse(stdout).streams || []).map(stream => stream.tags?.language?.toLowerCase());
        if (languages.some(language => /^(?:hi|hin|hindi)(?:[-_].*)?$/.test(language || ''))) return 'Hindi audio tagged';
    } catch {}
    return 'Hindi audio unverified';
}

module.exports = { searchCinemaSources, documentAudioLabel };
