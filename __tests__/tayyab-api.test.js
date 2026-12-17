process.env.TAYYAB_API_KEY = 'test-key';
const api = require('../lib/tayyabApi');

describe('tayyabApi', () => {
    test('buildUrl adds apikey and params', () => {
        const url = new URL(api.buildUrl('/api/download/ytaudio', { url: 'https://youtu.be/x' }));
        expect(url.pathname).toBe('/api/download/ytaudio');
        expect(url.searchParams.get('url')).toBe('https://youtu.be/x');
        expect(url.searchParams.get('apikey')).toBe('test-key');
    });

    test('parseResult reads the API result shape', () => {
        const parsed = api.parseResult({
            status: 200,
            success: true,
            result: { title: 'Song', thumbnail: 't.jpg', duration: '3:00', format: 'mp3', download: 'https://cdn.example/a.mp3', site: 'youtube' },
        });
        expect(parsed.title).toBe('Song');
        expect(parsed.download).toBe('https://cdn.example/a.mp3');
        expect(parsed.site).toBe('youtube');
    });

    test('missing key gives a clear error', () => {
        const saved = process.env.TAYYAB_API_KEY;
        delete process.env.TAYYAB_API_KEY;
        expect(() => api.buildUrl('/api/download', {})).toThrow(/TAYYAB_API_KEY/);
        process.env.TAYYAB_API_KEY = saved;
    });
});
