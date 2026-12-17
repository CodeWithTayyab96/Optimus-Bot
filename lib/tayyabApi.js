'use strict';
/**
 * Client for our own download API (tayyab-bot-api on Cloudflare Workers).
 * Replaces the local yt-dlp machinery: extraction happens server side,
 * the bot only fetches the resulting media bytes and sends them.
 *
 * Auth: TAYYAB_API_KEY env var, sent as the apikey query parameter.
 * Optional override: TAYYAB_API_BASE.
 */
const axios = require('axios');

const BASE = (process.env.TAYYAB_API_BASE || 'https://tayyab-bot-api.tayyab03417.workers.dev').replace(/\/$/, '');
const MAX_BYTES = 64 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function apiKey() {
    return (process.env.TAYYAB_API_KEY || '').trim();
}

function requireKey() {
    const key = apiKey();
    if (!key) {
        throw new Error('Download API key is not configured. Set TAYYAB_API_KEY in the panel environment.');
    }
    return key;
}

function buildUrl(path, params = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    url.searchParams.set('apikey', requireKey());
    return url.toString();
}

/** Pull the media link and metadata out of an API JSON reply, defensively. */
function parseResult(data) {
    const r = (data && data.result) || data || {};
    const download = r.download || r.download_url || r.downloadUrl || r.url || r.link || null;
    return {
        title: r.title || r.name || 'Unknown',
        thumbnail: r.thumbnail || r.thumb || '',
        duration: r.duration || '',
        format: r.format || r.type || '',
        site: r.site || '',
        download,
        raw: r,
    };
}

async function fetchMediaBuffer(url) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 120000,
        maxContentLength: MAX_BYTES,
        maxBodyLength: MAX_BYTES,
        headers: { 'User-Agent': UA, Accept: '*/*' },
        validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
        throw new Error(`Media download failed (HTTP ${res.status}).`);
    }
    const buffer = Buffer.from(res.data);
    if (!buffer.length) throw new Error('Media download returned an empty file.');
    if (buffer.length > MAX_BYTES) throw new Error('File is too large for WhatsApp (over 64 MB).');
    return { buffer, contentType: res.headers['content-type'] || '' };
}

/**
 * Call a download endpoint. Some endpoints answer JSON with a direct media
 * URL (YouTube, Spotify, Facebook, X), others stream the media bytes
 * themselves (TikTok, Instagram). Both shapes return { buffer, title, ... }.
 */
async function callDownload(path, params) {
    let res;
    try {
        res = await axios.get(buildUrl(path, params), {
            responseType: 'arraybuffer',
            timeout: 120000,
            maxContentLength: MAX_BYTES,
            maxBodyLength: MAX_BYTES,
            headers: { 'User-Agent': UA, Accept: '*/*' },
            validateStatus: () => true,
        });
    } catch (err) {
        throw new Error(`Download API unreachable: ${err.message}`);
    }

    const contentType = String(res.headers['content-type'] || '');
    const isJson = contentType.includes('application/json');

    if (!isJson && res.status >= 200 && res.status < 300) {
        const buffer = Buffer.from(res.data);
        if (!buffer.length) throw new Error('Download API returned an empty file.');
        let title = 'Unknown';
        const rawTitle = res.headers['x-title'];
        if (rawTitle) {
            try { title = decodeURIComponent(rawTitle); } catch { title = rawTitle; }
        }
        return { buffer, title, thumbnail: res.headers['x-thumbnail'] || '', contentType };
    }

    let data = null;
    try { data = JSON.parse(Buffer.from(res.data).toString('utf8')); } catch { /* not JSON */ }

    if (res.status < 200 || res.status >= 300 || !data || data.success === false) {
        const msg = data?.result?.error || data?.error || `Download API error (HTTP ${res.status}).`;
        throw new Error(msg);
    }

    const parsed = parseResult(data);
    if (!parsed.download) throw new Error('Download API returned no media link.');
    const { buffer, contentType: mediaType } = await fetchMediaBuffer(parsed.download);
    return { ...parsed, buffer, contentType: mediaType };
}

const download = (url, type = 'mp4') => callDownload('/api/download', { url, type });
const ytAudio = (url) => callDownload('/api/download/ytaudio', { url });
const ytMp4 = (url) => callDownload('/api/download/ytmp4', { url });
const tiktok = (url) => callDownload('/api/download/tiktok', { url });
const instagram = (url) => callDownload('/api/download/instagram', { url });
const spotify = (url, type = 'mp3') => callDownload('/api/download/spotify', { url, type });

async function ytSearch(q) {
    let res;
    try {
        res = await axios.get(buildUrl('/api/download/ytsearch', { q }), {
            timeout: 30000,
            headers: { 'User-Agent': UA, Accept: 'application/json' },
            validateStatus: () => true,
        });
    } catch (err) {
        throw new Error(`Download API unreachable: ${err.message}`);
    }
    if (res.status < 200 || res.status >= 300 || res.data?.success === false) {
        throw new Error(res.data?.result?.error || `Search failed (HTTP ${res.status}).`);
    }
    const results = res.data?.result?.results || [];
    return results.map((r) => ({
        videoId: r.videoId,
        title: r.title || 'Unknown',
        url: r.url || `https://www.youtube.com/watch?v=${r.videoId}`,
    }));
}

/** Health ping for the owner dlstatus command. Never throws. */
async function ping() {
    const started = Date.now();
    if (!apiKey()) return { ok: false, ms: 0, error: 'TAYYAB_API_KEY not configured' };
    try {
        const results = await ytSearch('optimus bot');
        return { ok: results.length > 0, ms: Date.now() - started, error: results.length ? '' : 'no results' };
    } catch (err) {
        return { ok: false, ms: Date.now() - started, error: err.message };
    }
}

module.exports = {
    BASE,
    buildUrl,
    parseResult,
    download,
    ytAudio,
    ytMp4,
    tiktok,
    instagram,
    spotify,
    ytSearch,
    ping,
};
