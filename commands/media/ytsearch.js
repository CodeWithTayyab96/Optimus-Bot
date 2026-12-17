const style = require('../../lib/messageStyle');
const api = require('../../lib/tayyabApi');
const notify = require('../../lib/notify');

module.exports = {
    name: 'ytsearch',
    aliases: ['yts'],
    category: 'media',
    description: 'Search YouTube and show the top results',
    usage: '.ytsearch <query>',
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
                return await sock.sendMessage(extra.chatId, { text: style.invalidInput('Please provide a search query.', '.ytsearch <query>') }, { quoted: message });
            }
            const results = await api.ytSearch(input);
            if (!results.length) throw new Error('No YouTube results found for that query.');
            const lines = results.slice(0, 5).map((v, i) => `${i + 1}. ${v.title}\n    ${v.url}`);
            await sock.sendMessage(extra.chatId, { text: lines.join('\n\n') }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(extra.chatId, { text: style.error(err.message || 'Download failed. Please try again later.') }, { quoted: message });
        } finally {
            try { stopTyping(); } catch { /* ignore */ }
        }
    },
};
