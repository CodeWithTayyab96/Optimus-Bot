const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');
const notify = require('../../lib/notify');

module.exports = {
    name: 'twitter',
    aliases: ['x', 'xdl', 'twitterdl', 'twdl'],
    category: 'media',
    description: 'Download a Twitter / X video',
    usage: '.twitter <X URL>',
    ownerOnly: false,
    modOnly: false,
    groupOnly: false,
    privateOnly: false,
    adminOnly: false,
    botAdminNeeded: false,
    async execute(sock, message, args, extra) {
        let stopTyping = () => {};
        try {
            const input = args.join(' ').trim();
            const url = (input.match(/https?:\/\/\S+/) || [])[0];
            if (!url) return await sock.sendMessage(extra.chatId, { text: style.invalidInput('Please provide an X link.', '.twitter <X URL>') }, { quoted: message });
            stopTyping = notify.startTyping(sock, extra.chatId);
            const { buffer, title } = await api.download(url, 'mp4');
            await sock.sendMessage(extra.chatId, { video: buffer, mimetype: 'video/mp4', caption: title }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(extra.chatId, { text: style.error(err.message || 'Download failed. Please try again later.') }, { quoted: message });
        } finally {
            try { stopTyping(); } catch { /* ignore */ }
        }
    },
};
