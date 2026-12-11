const axios = require('axios');
const fs = require('node:fs/promises');
const path = require('node:path');
const { buildTorrentMagnet } = require('./tmdb');

const hashPattern = /^[a-f0-9]{40}$/i;
const sourceLimit = 1000;

function settings() {
    const key = process.env.PROWLARR_API_KEY?.trim();
    if (!key) return null;
    const base = new URL(process.env.PROWLARR_URL?.trim() || 'http://127.0.0.1:9696');
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error('Invalid Prowlarr URL');
    }
    base.pathname = base.pathname.replace(/\/+$/, '') + '/';
    const selection = process.env.PROWLARR_INDEXER_IDS?.trim();
    const ids = selection ? [...new Set(selection.split(',').map(id => id.trim()))] : [];
    if (ids.length > sourceLimit || ids.some(id => !/^[1-9][0-9]*$/.test(id))) {
        throw new Error('Prowlarr indexer IDs must be comma-separated numbers (up to 1000)');
    }
    return { base, key, ids };
}

async function request(config, url, options = {}) {
    return axios.get(url.href, {
        ...options,
        headers: { 'X-Api-Key': config.key },
        timeout: 10000,
        maxRedirects: 0,
        maxContentLength: options.maxContentLength ?? 12 * 1024 ** 2
    });
}

function extractMagnet(value) {
    if (typeof value !== 'string' || !/^magnet:\?/i.test(value) || value.length > 8192) return null;
    const url = new URL(value);
    const hash = url.searchParams.get('xt')?.match(/^urn:btih:([a-z0-9]+)$/i)?.[1];
    if (!hash || !/^(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(hash)) return null;
    return { url: url.href, hash: hash.toLowerCase() };
}

function localDownloadUrl(config, value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value, config.base);
        if (url.origin !== config.base.origin || url.username || url.password || !url.pathname.startsWith(config.base.pathname)) return null;
        const route = url.pathname.slice(config.base.pathname.length);
        if (!/^(?:api\/v1\/indexer\/)?[0-9]+\/download\/?$/.test(route)) return null;
        url.searchParams.delete('apikey');
        url.hash = '';
        return url;
    } catch {
        return null;
    }
}

function normalizedTitle(value) {
    return ' ' + value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
}

async function searchProwlarr({ imdbId, type, season, episode, title, year }) {
    const config = settings();
    if (!config || typeof title !== 'string' || !title.trim()) return [];
    const query = new URL('api/v1/search', config.base);
    const episodic = type === 'series';
    const episodeCode = `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
    const yearText = /^(?:19|20)[0-9]{2}$/.test(year) ? String(year) : '';
    query.searchParams.set('query', [title.trim(), episodic ? episodeCode : yearText].filter(Boolean).join(' '));
    query.searchParams.set('type', 'search');
    query.searchParams.set('categories', episodic ? '5000' : '2000');
    query.searchParams.set('indexerIds', config.ids.length ? config.ids.join(',') : '-2');
    query.searchParams.set('limit', '8');
    const { data } = await request(config, query);
    if (!Array.isArray(data)) return [];

    const imdbNumber = Number(imdbId?.slice(2)) || 0;
    const titleKey = normalizedTitle(title);
    return data.flatMap(release => {
        if (!release || release.protocol !== 'torrent' || typeof release.title !== 'string') return [];
        const releaseTitle = normalizedTitle(release.title);
        const releaseImdb = Number(release.imdbId) || 0;
        if (imdbNumber && releaseImdb && releaseImdb !== imdbNumber) return [];
        const sameImdb = imdbNumber > 0 && releaseImdb === imdbNumber;
        if (!sameImdb && !releaseTitle.includes(titleKey)) return [];
        if (episodic && !releaseTitle.includes(' ' + episodeCode.toLowerCase() + ' ')) return [];
        if (!episodic && !sameImdb && yearText && !releaseTitle.includes(' ' + yearText + ' ')) return [];
        const bytes = typeof release.size === 'number' && release.size > 0 ? release.size : null;
        if (bytes && (episodic ? bytes >= 1_000_000_000 : bytes > 3_000_000_000)) return [];

        const magnet = extractMagnet(release.magnetUrl) || extractMagnet(release.downloadUrl);
        const proxyUrl = localDownloadUrl(config, release.downloadUrl) || localDownloadUrl(config, release.magnetUrl);
        const hash = hashPattern.test(release.infoHash || '') ? release.infoHash.toLowerCase() : magnet?.hash;
        if (!magnet && !proxyUrl && !hash) return [];
        if (magnet && hashPattern.test(magnet.hash) && hashPattern.test(hash) && magnet.hash !== hash) return [];
        const label = String(release.indexer || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 35);
        const quality = release.title.match(/\b(?:4k|2160p|1080p|720p|576p|480p)\b/i)?.[0].toLowerCase();
        const hindi = /\b(?:hindi|hin)\b/i.test(release.title) && !/\bhindi[\W_]+(?:subs?|subtitles)\b/i.test(release.title);
        return [{
            infoHash: hash || '',
            downloadUrl: magnet?.url || (!proxyUrl && hash ? buildTorrentMagnet(hash, 'Prowlarr') : ''),
            prowlarrDownloadUrl: proxyUrl?.href,
            prowlarrRelease: true,
            sourceName: label ? `Prowlarr: ${label}` : 'Prowlarr',
            quality: quality === '4k' || quality === '2160p' ? '4K' : (quality || 'Unknown quality'),
            size: bytes ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : 'Unknown',
            seeds: Number.isSafeInteger(release.seeders) && release.seeders >= 0 ? release.seeders : null,
            hasExplicitHindi: hindi,
            audioBadge: hindi ? 'Hindi listed' : 'Audio unknown'
        }];
    });
}

async function resolveProwlarrDownload(stream, jobDir) {
    if (stream.downloadUrl) return stream.downloadUrl;
    const config = settings();
    const url = config && localDownloadUrl(config, stream.prowlarrDownloadUrl);
    if (!url) throw new Error('Prowlarr download URL was rejected.');
    const response = await request(config, url, {
        responseType: 'arraybuffer',
        maxContentLength: 4 * 1024 ** 2,
        validateStatus: status => status === 200 || (status >= 300 && status < 400)
    });
    if (response.status !== 200) {
        const magnet = extractMagnet(response.headers.location);
        if (magnet) return magnet.url;
        throw new Error('Prowlarr redirected outside the torrent proxy.');
    }
    const torrent = Buffer.from(response.data);
    if (response.headers['content-type']?.split(';')[0] !== 'application/x-bittorrent' || torrent[0] !== 0x64) {
        throw new Error('Prowlarr did not return a torrent file.');
    }
    await fs.mkdir(jobDir, { recursive: true });
    const localFile = path.join(jobDir, 'prowlarr-source.torrent');
    await fs.writeFile(localFile, torrent, { flag: 'wx' });
    return localFile;
}

async function getProwlarrStatus() {
    const config = settings();
    if (!config) return { connected: false, configured: false };
    const { data } = await request(config, new URL('api/v1/indexer', config.base));
    if (!Array.isArray(data)) throw new Error('Invalid Prowlarr indexer response');
    const count = data.filter(indexer => indexer.enable === true && indexer.supportsSearch === true &&
        indexer.protocol === 'torrent' && (!config.ids.length || config.ids.includes(String(indexer.id)))).length;
    return { connected: true, configured: true, count };
}

module.exports = { searchProwlarr, resolveProwlarrDownload, getProwlarrStatus };
