const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');

module.exports = {
    name: 'dlstatus',
    aliases: [],
    category: 'owner',
    description: 'Download API health',
    usage: '.dlstatus',
    ownerOnly: true,
    modOnly: false,
    groupOnly: false,
    privateOnly: false,
    adminOnly: false,
    botAdminNeeded: false,
    async execute(sock, message, args, extra) {
        const res = await api.ping();
        const text = res.ok
            ? `Download API OK (${res.ms} ms) - ${api.BASE}`
            : `Download API problem: ${res.error} (${res.ms} ms) - ${api.BASE}`;
        await sock.sendMessage(extra.chatId, { text: res.ok ? style.success(text) : style.error(text) }, { quoted: message });
    },
};
