const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');
const notify = require('../../lib/notify');

module.exports = {
    name: 'spotify',
    aliases: [],
    category: 'media',
    description: 'Download a Spotify track as audio',
    usage: '.spotify <spotify track link>',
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
            if (!url || !/spotify/i.test(url)) {
                return await sock.sendMessage(extra.chatId, { text: style.invalidInput('Please provide a Spotify track link.', '.spotify <spotify track link>') }, { quoted: message });
            }
            stopTyping = notify.startTyping(sock, extra.chatId);
            const { buffer, title } = await api.spotify(url, 'mp3');
            await sock.sendMessage(extra.chatId, {
                audio: buffer,
                mimetype: 'audio/mpeg',
                fileName: `${title}.mp3`,
            }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(extra.chatId, { text: style.error(err.message || 'Download failed. Please try again later.') }, { quoted: message });
        } finally {
            try { stopTyping(); } catch { /* ignore */ }
        }
    },
};
