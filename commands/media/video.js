const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');
const notify = require('../../lib/notify');

module.exports = {
    name: 'video',
    aliases: ['ytmp4', 'ytvideo'],
    category: 'media',
    description: 'Download a YouTube video (up to 720p)',
    usage: '.video <name or YouTube link>',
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
            if (!input) {
                return await sock.sendMessage(extra.chatId, { text: style.invalidInput('Please provide a video name or YouTube link.', '.video <name or YouTube link>') }, { quoted: message });
            }
            stopTyping = notify.startTyping(sock, extra.chatId);
            let url = input;
            if (!/youtube\.com|youtu\.be/i.test(input)) {
                const results = await api.ytSearch(input);
                if (!results.length) throw new Error('No results found for your search.');
                url = results[0].url;
            }
            const { buffer, title } = await api.ytMp4(url);
            await sock.sendMessage(extra.chatId, {
                video: buffer,
                mimetype: 'video/mp4',
                caption: title,
            }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(extra.chatId, { text: style.error(err.message || 'Download failed. Please try again later.') }, { quoted: message });
        } finally {
            try { stopTyping(); } catch { /* ignore */ }
        }
    },
};
