const { unwrapViewOnce, logNoKey, NO_KEY_TEXT, getViewOnceMedia, requestStubResend, waitForCached } = require('../../lib/viewOnce');
const store = require('../../lib/lightweight_store');

function getQuotedContext(message) {
    const m = message.message;
    return m?.extendedTextMessage?.contextInfo
        || m?.imageMessage?.contextInfo
        || m?.videoMessage?.contextInfo
        || m?.buttonsResponseMessage?.contextInfo
        || m?.listResponseMessage?.contextInfo;
}

function isViewOnce(q) {
    return !!(q.viewOnceMessageV2 || q.viewOnceMessageV2Extension || q.viewOnceMessage || q.viewOnce
        || q.imageMessage?.viewOnce || q.videoMessage?.viewOnce || q.audioMessage?.viewOnce);
}

function toPayload({ buffer, mtype, caption }) {
    if (/video/.test(mtype)) return { video: buffer, caption, fileName: 'media.mp4', mimetype: 'video/mp4' };
    if (/image/.test(mtype)) return { image: buffer, caption, fileName: 'media.jpg', mimetype: 'image/jpeg' };
    return { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' };
}

/** Shared by .vv and .vv2: the quoted view-once's media, or sends the error and returns null */
async function resolveViewOnce(sock, chatId, message, cmd) {
    const fail = (text) => sock.sendMessage(chatId, { text }, { quoted: message }).then(() => null);
    const ctx = getQuotedContext(message);
    if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return fail(cmd === 'vv2'
            ? '🗑️ Reply to a *view-once* message.\nIt will be sent to your DM.'
            : '❌ Please reply to a view-once image, video or voice note.');
    }
    if (!isViewOnce(ctx.quotedMessage)) {
        return fail(cmd === 'vv2'
            ? '❌ This is not a view-once message!'
            : '❌ Please reply to a view-once image, video or voice note.');
    }

    const { actualMsg, mtype } = unwrapViewOnce(ctx.quotedMessage);
    let got = await getViewOnceMedia(ctx, actualMsg, mtype, chatId);
    if (!got) {
        // Stub: ask our phone to resend the full message (PDO), wait, retry.
        await requestStubResend(sock, { remoteJid: chatId, fromMe: false, id: ctx.stanzaId, participant: ctx.participant });
        got = await waitForCached(ctx.stanzaId, 15000) || await getViewOnceMedia(ctx, actualMsg, mtype, chatId);
    }
    if (!got && !mtype) return fail('❌ Unsupported view-once message type.');
    if (!got) {
        logNoKey(cmd, message, ctx, actualMsg[mtype]);
        const diag = store.diagnose ? store.diagnose(chatId, ctx.stanzaId) : '';
        return fail(NO_KEY_TEXT.replace('.vv', '.' + cmd) + (diag ? '\n\n🔎 ' + diag : ''));
    }
    return got;
}

async function viewonceCommand(sock, chatId, message) {
    try {
        const got = await resolveViewOnce(sock, chatId, message, 'vv');
        if (got) await sock.sendMessage(chatId, toPayload(got), { quoted: message });
    } catch (error) {
        const ci = Object.values(message.message || {}).map(v => v?.contextInfo).find(Boolean);
        const diag = store.diagnose ? store.diagnose(chatId, ci?.stanzaId) : '';
        console.error('[vv]', error?.message || error, '|', diag);
        await sock.sendMessage(chatId, { text: '❌ Could not download that media.\n\n🔎 ' + diag }, { quoted: message });
    }
}

module.exports = {
    name: 'vv',
    aliases: [],
    category: 'general',
    description: 'Recover view-once media as a normal message so it stays viewable. Tip: reply "save"/"dm"/📥 to get it in your DM.',
    usage: '.vv (reply to a view-once image/video/audio)  •  reply "save" to send it to your DM',
    ownerOnly: false,
    modOnly: false,
    groupOnly: false,
    privateOnly: false,
    adminOnly: false,
    botAdminNeeded: false,
    resolveViewOnce,
    toPayload,
    async execute(sock, message, args, extra) {
        await viewonceCommand(sock, extra.chatId, message);
    },
};
