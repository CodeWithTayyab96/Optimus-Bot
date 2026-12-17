const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');
const notify = require('../../lib/notify');

module.exports = {
    name: 'instagram',
    aliases: ['insta', 'ig'],
    category: 'media',
    description: 'Download Instagram media',
    usage: '.instagram <url>',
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
            if (!url) {
                return await sock.sendMessage(extra.chatId, { text: style.invalidInput('Please provide a Instagram link.', '.instagram <url>') }, { quoted: message });
            }
            stopTyping = notify.startTyping(sock, extra.chatId);
            const { buffer, title, contentType } = await api.instagram(url);
            const isAudio = /audio/.test(contentType || '');
            const isImage = /image/.test(contentType || '');
            const payload = isAudio
                ? { audio: buffer, mimetype: 'audio/mpeg', fileName: `${title}.mp3` }
                : isImage
                    ? { image: buffer, caption: title }
                    : { video: buffer, mimetype: 'video/mp4', caption: title };
            await sock.sendMessage(extra.chatId, payload, { quoted: message });
        } catch (err) {
            await sock.sendMessage(extra.chatId, { text: style.error(err.message || 'Download failed. Please try again later.') }, { quoted: message });
        } finally {
            try { stopTyping(); } catch { /* ignore */ }
        }
    },
};
