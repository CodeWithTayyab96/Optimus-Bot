const { resolveViewOnce, toPayload } = require('./viewonce');
const store = require('../../lib/lightweight_store');

function dmJid(message, senderId) {
  let jid = senderId || message.key.participant || message.key.remoteJid || '';
  if (String(jid).endsWith('@g.us')) {
    jid = message.key.participant || '';
  }
  return String(jid).replace(/:\d+@/, '@');
}

async function vv2Command(sock, chatId, message, senderId) {
  const fail = (text) => sock.sendMessage(chatId, { text }, { quoted: message });

  try {
    const got = await resolveViewOnce(sock, chatId, message, 'vv2');
    if (!got) return;

    const dest = dmJid(message, senderId);
    if (!dest || dest.endsWith('@g.us') || dest.endsWith('@broadcast')) {
      return fail('❌ Could not find your DM.');
    }

    await sock.sendMessage(dest, toPayload(got));

    if (dest !== chatId) {
      await sock.sendMessage(chatId, { text: '✅ Sent to your DM.' }, { quoted: message });
    }
  } catch (error) {
    const ci = Object.values(message.message || {}).map(v => v?.contextInfo).find(Boolean);
    const diag = store.diagnose ? store.diagnose(chatId, ci?.stanzaId) : '';
    console.error('[vv2]', error?.message || error, '|', diag);
    await fail('❌ Error processing view-once message: ' + (error.message || 'Unknown error') + '\n\n🔎 ' + diag);
  }
}

module.exports = {
    name: 'vv2',
    aliases: [],
    category: 'general',
    description: 'Recover a view-once message and send it to your DM so it stays private. Use .vv to re-send it in the same chat instead.',
    usage: '.vv2 (reply to a view-once image/video/audio)',
    ownerOnly: false,
    modOnly: false,
    groupOnly: false,
    privateOnly: false,
    adminOnly: false,
    botAdminNeeded: false,
    async execute(sock, message, args, extra) {
        await vv2Command(sock, extra.chatId, message, extra.senderId);
    },
};
