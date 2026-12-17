/**
 * Shared by .vv and .vv2. Adapted from upstream Knightbot-MD
 * commit 2c515ae (PR #470, 17 Dec 2026).
 *
 * WhatsApp only sends view-once media to Android identities (index.js
 * pairs as web, then switches to Android once creds exist); a web
 * identity gets an <unavailable type="view_once"/> stub with no mediaKey.
 * The arrival cache holds the media; the reply's quoted copy is the
 * fallback, then our message store.
 */

const NO_KEY_TEXT =
  "❌ WhatsApp didn't send this view-once's media with your reply, so it can't be opened. " +
  "This isn't about how old it is.\n" +
  'Reply with .vv from the phone app (not WhatsApp Web/Desktop), ideally before opening it.';

// Every wrapper WhatsApp/Baileys may put around a view-once, in any order
// or nesting: disappearing (ephemeral), own-device echo (deviceSent),
// caption documents, edits and future-proof envelopes. Live evidence
// 17 Dec 2026: the store held the message but the arrival recorder never
// fired, proving the old fixed-shape check missed the wrapper WhatsApp
// actually used. Walk recursively instead of enumerating two levels.
const WRAPPER_KEYS = [
  'viewOnceMessageV2Extension', 'viewOnceMessageV2', 'viewOnceMessage',
  'ephemeralMessage', 'deviceSentMessage', 'documentWithCaptionMessage',
  'editedMessage', 'associatedChildMessage', 'groupStatusMessage',
  'groupStatusMessageV2',
];
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage'];

/** True if any view-once marker exists anywhere in the content tree. */
function hasViewOnceMarker(m, depth = 0) {
  if (!m || typeof m !== 'object' || depth > 8) return false;
  if (m.viewOnce === true) return true;
  for (const k of WRAPPER_KEYS) {
    if (k.startsWith('viewOnce') && m[k]) return true;
    if (m[k]?.message && hasViewOnceMarker(m[k].message, depth + 1)) return true;
  }
  for (const k of MEDIA_KEYS) if (m[k]?.viewOnce) return true;
  return false;
}

/** { actualMsg, mtype } for a view-once at any nesting depth, or nulls */
function unwrapViewOnce(m, depth = 0) {
  if (!m || typeof m !== 'object' || depth > 8) return { actualMsg: null, mtype: null };
  for (const mtype of MEDIA_KEYS) {
    if (m[mtype] && (m[mtype].viewOnce || depth > 0)) {
      // Inside a view-once wrapper the media node itself may not repeat
      // the viewOnce flag; the wrapper was the marker.
      if (m[mtype].viewOnce || hasViewOnceMarker(m)) return { actualMsg: { [mtype]: m[mtype] }, mtype };
    }
  }
  for (const k of WRAPPER_KEYS) {
    if (m[k]?.message) {
      const inner = m[k].message;
      const found = unwrapViewOnce(inner, depth + 1);
      if (found.mtype) return found;
      // View-once wrapper present but media node direct inside it (the
      // node may not repeat the viewOnce flag).
      if (k.startsWith('viewOnce')) {
        for (const mtype of MEDIA_KEYS) {
          if (inner[mtype]) return { actualMsg: { [mtype]: inner[mtype] }, mtype };
        }
      }
    }
  }
  return { actualMsg: null, mtype: null };
}

/** Top-level content keys, for arrival diagnostics (shape only, no content). */
const contentKeys = (m) => (m && typeof m === 'object' ? Object.keys(m).join(',') : 'none');

const hasMediaKey = (media) => !!media?.mediaKey?.length;

/** One line to tell why: which client sent the reply / the view-once (ids starting 3EB0 = WhatsApp Web/Desktop or a bot) */
function logNoKey(cmd, msg, ctx, media) {
  const fields = Object.keys(media || {})
    .filter((k) => media[k] != null && !(Array.isArray(media[k]) && !media[k].length))
    .join(',');
  console.log(
    `[${cmd}] no media key · reply id ${String(msg.key?.id).slice(0, 6)} · view-once id ${String(ctx?.stanzaId).slice(0, 6)} · fields: ${fields}`
  );
}

// Arrival cache: if WhatsApp delivers the view-once with its key, download
// it then (message id -> media). In-memory, lost on restart, capped at 50
// (videos are big).
const cache = new Map();
const CACHE_LIMIT = 50;

// 3 tries: the media CDN (mmg.whatsapp.net) sometimes times out on connect
async function download(media, mtype, tries = 3) {
  const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
  for (let i = 1; ; i++) {
    try {
      const stream = await downloadContentFromMessage(media, mtype.replace('Message', ''));
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return Buffer.concat(chunks);
    } catch (err) {
      if (i >= tries) throw err;
      console.log(`[vv] download try ${i} failed (${err.cause?.code || err.message}), retrying`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

/** Call for every incoming message; never throws */
async function cacheViewOnce(msg, downloader = download) {
  try {
    const m = msg?.message;
    if (!msg?.key?.id) return;
    // Baileys sets key.isViewOnce when WhatsApp sends an unavailable
    // view_once stub with no decryptable content at all.
    if (!m && !msg.key.isViewOnce) return;
    const marked = !!msg.key.isViewOnce || hasViewOnceMarker(m);
    if (!marked) return;
    const { actualMsg, mtype } = unwrapViewOnce(m);
    const media = actualMsg?.[mtype];
    console.log(`[vv] view-once ARRIVED id=${String(msg.key.id).slice(0, 8)} keys=${contentKeys(m)} ` +
      `type=${mtype || 'unknown'} mediaKey=${hasMediaKey(media) ? 'present' : 'MISSING'} ` +
      `url=${media?.url || media?.directPath ? 'present' : 'MISSING'} fromMe=${!!msg.key.fromMe}`);
    if (!media || !hasMediaKey(media)) return;
    if (cache.has(msg.key.id)) return;
    const buffer = await downloader(media, mtype);
    if (!buffer || !buffer.length) return;
    cache.set(msg.key.id, { buffer, mtype, caption: media.caption || '' });
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  } catch (err) {
    console.log('[vv] arrival cache failed:', err.message);
  }
}

/**
 * { buffer, mtype, caption } for the quoted view-once, or null if no key
 * anywhere. Order: arrival cache, store media cache, quoted copy with a
 * key, stored original message.
 */
async function getViewOnceMedia(ctx, actualMsg, mtype, chatId) {
  const hit = cache.get(ctx?.stanzaId);
  if (hit) return hit;

  // Our store's proactive cache (same arrival idea, kept as a second net).
  try {
    const store = require('./lightweight_store');
    const cached = store.loadCachedMedia && ctx?.stanzaId && store.loadCachedMedia(ctx.stanzaId);
    if (cached?.buffer) {
      return { buffer: cached.buffer, mtype: (cached.type || 'image') + 'Message', caption: cached.caption || '' };
    }
  } catch (e) { /* store is optional */ }

  const media = actualMsg?.[mtype];
  if (hasMediaKey(media)) {
    return { buffer: await download(media, mtype), mtype, caption: media.caption || '' };
  }

  // Stored original: the arrival copy in the message store may carry the
  // key even when the quoted copy was stripped.
  try {
    const store = require('./lightweight_store');
    const original = store.loadMessage && chatId && ctx?.stanzaId && await store.loadMessage(chatId, ctx.stanzaId);
    if (original?.message) {
      const un = unwrapViewOnce(original.message);
      const stored = un.actualMsg?.[un.mtype];
      if (hasMediaKey(stored)) {
        return { buffer: await download(stored, un.mtype), mtype: un.mtype, caption: stored.caption || '' };
      }
    }
  } catch (e) { /* fall through to null */ }

  return null;
}

/** Placeholder resend (PDO): Baileys rc13 auto-requests it for unavailable
 * messages EXCEPT view_once_unavailable_fanout (messages-recv.js exclusion
 * list), which is exactly our stub. The public sock.requestPlaceholderResend
 * has no such exclusion: it sends a PEER_DATA_OPERATION PDO to our own
 * phone, and the response (process-message.js) re-emits messages.upsert
 * with the full WebMessageInfo, which cacheViewOnce then downloads. */
const resendRequested = new Map();
async function requestStubResend(sock, key, msgData) {
  if (!sock?.requestPlaceholderResend || !key?.id || !key?.remoteJid) return null;
  const last = resendRequested.get(key.id) || 0;
  if (Date.now() - last < 20000) { console.log(`[vv] resend already requested id=${String(key.id).slice(0,8)}`); return null; }
  resendRequested.set(key.id, Date.now());
  try {
    console.log(`[vv] requesting placeholder resend id=${String(key.id).slice(0,8)} chat=${key.remoteJid}`);
    const requestId = await sock.requestPlaceholderResend(
      { remoteJid: key.remoteJid, fromMe: !!key.fromMe, id: key.id, participant: key.participant },
      msgData || undefined);
    console.log(`[vv] placeholder resend sent id=${String(key.id).slice(0,8)} requestId=${requestId || 'none'}`);
    return requestId;
  } catch (e) { console.log('[vv] placeholder resend failed:', e.message); return null; }
}

/** Wait for the PDO response to land in the arrival cache. */
async function waitForCached(id, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = cache.get(id);
    if (hit) { console.log(`[vv] resend arrived, media cached id=${String(id).slice(0,8)}`); return hit; }
    await new Promise(r => setTimeout(r, 500));
  }
  console.log(`[vv] resend wait timed out id=${String(id).slice(0,8)}`);
  return null;
}

/** Arrival-cached view-once by message id, or undefined */
const getCachedViewOnce = (id) => cache.get(id);

module.exports = { unwrapViewOnce, hasViewOnceMarker, contentKeys, hasMediaKey, logNoKey, NO_KEY_TEXT, cacheViewOnce, getViewOnceMedia, getCachedViewOnce, requestStubResend, waitForCached, _cache: cache };
