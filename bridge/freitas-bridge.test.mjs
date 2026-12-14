import http from 'node:http';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { config, embeddedTextSubtitle, inPrepWindow, parseHour, prepareSubtitles } from './freitas-bridge.mjs';

const sub = (index, extra) => ({ Type: 'Subtitle', Index: index, ...extra });
const withSubs = (id, msId, streams) => ({ Id: id, MediaSources: [{ Id: msId, MediaStreams: streams }] });

describe('embeddedTextSubtitle', () => {
    it('picks the first embedded text subtitle', () => {
        const item = withSubs('x', 'ms1', [
            { Type: 'Audio', Index: 1 },
            sub(2, { IsTextSubtitleStream: true, IsExternal: true }),
            sub(3, { IsTextSubtitleStream: true, IsExternal: false })
        ]);
        expect(embeddedTextSubtitle(item)).toEqual({ mediaSourceId: 'ms1', index: 3 });
    });

    it('returns null for image subtitles, no media sources and empty items', () => {
        expect(embeddedTextSubtitle(withSubs('x', 'ms1', [sub(5, { IsTextSubtitleStream: false })]))).toBeNull();
        expect(embeddedTextSubtitle({ Id: 'x' })).toBeNull();
        expect(embeddedTextSubtitle({})).toBeNull();
    });
});

describe('inPrepWindow', () => {
    it('is local-time, start inclusive, end exclusive', () => {
        expect(inPrepWindow(new Date(2026, 11, 14, 4, 0), 4, 8)).toBe(true);
        expect(inPrepWindow(new Date(2026, 11, 14, 7, 59), 4, 8)).toBe(true);
        expect(inPrepWindow(new Date(2026, 11, 14, 8, 0), 4, 8)).toBe(false);
        expect(inPrepWindow(new Date(2026, 11, 14, 3, 59), 4, 8)).toBe(false);
    });
});

describe('parseHour', () => {
    it('uses the value when numeric, the default when missing or not a valid hour', () => {
        const warn = [];
        expect(parseHour('5', 4, 'X', m => warn.push(m))).toBe(5);
        expect(parseHour(undefined, 4, 'X', m => warn.push(m))).toBe(4);
        expect(warn).toEqual([]);
        expect(parseHour('abc', 8, 'SUBTITLE_PREP_END_HOUR', m => warn.push(m))).toBe(8);
        expect(parseHour('25', 4, 'SUBTITLE_PREP_HOUR', m => warn.push(m))).toBe(4);
        expect(warn).toHaveLength(2);
        expect(warn[0]).toContain('SUBTITLE_PREP_END_HOUR');
    });
});

describe('prepareSubtitles', () => {
    const items = [
        withSubs('A', 'a', [sub(3, { IsTextSubtitleStream: true, IsExternal: false })]),
        withSubs('B', 'b', [sub(2, { IsTextSubtitleStream: true, IsExternal: true })]),
        withSubs('C', 'c', [sub(2, { IsTextSubtitleStream: true, IsExternal: false })])
    ];
    const inWindow = () => new Date(2026, 11, 14, 5, 0);
    let server;
    let calls;
    let failFor;
    let hangFor;
    let sockets;

    beforeEach(async () => {
        calls = [];
        failFor = null;
        hangFor = null;
        sockets = new Set();
        server = http.createServer((req, res) => {
            calls.push({ url: req.url, headers: req.headers });
            if (req.url.startsWith('/Items?')) {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify({ Items: items, TotalRecordCount: items.length }));
            } else if (hangFor && req.url.includes(hangFor)) {
                // never answers, like Jellyfin while ffmpeg is still extracting
            } else if (failFor && req.url.includes(failFor)) {
                res.statusCode = 500;
                res.end('boom');
            } else {
                res.end('1\n00:00:01,000 --> 00:00:02,000\nOi\n');
            }
        });
        server.on('connection', s => sockets.add(s));
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        config.jellyfin = `http://127.0.0.1:${server.address().port}`;
        config.jellyfinKey = 'k';
    });

    afterEach(async () => {
        for (const s of sockets) s.destroy();
        await new Promise(r => server.close(r));
    });

    const subtitleUrls = () => calls.filter(c => c.url.includes('/Subtitles/')).map(c => c.url);

    it('requests one embedded subtitle per item', async () => {
        const result = await prepareSubtitles({ now: inWindow });
        expect(subtitleUrls()).toEqual(['/Videos/A/a/Subtitles/3/Stream.srt', '/Videos/C/c/Subtitles/2/Stream.srt']);
        expect(calls[0].url).toBe('/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=MediaSources&SortBy=SortName&StartIndex=0&Limit=100');
        expect(calls).toHaveLength(3);
        for (const c of calls) expect(c.headers.authorization).toBe(`MediaBrowser Client="Freitas+ Bridge", Device="freitas-bridge", DeviceId="freitas-bridge", Version="1.0", Token="k"`);
        expect(result).toEqual({ prepared: 2, failed: 0, skipped: 1 });
    });

    it('skips items already done', async () => {
        await prepareSubtitles({ now: inWindow, done: new Set(['A']) });
        expect(subtitleUrls()).toEqual(['/Videos/C/c/Subtitles/2/Stream.srt']);
    });

    it('continues after a failed item', async () => {
        failFor = '/Videos/A/';
        const done = new Set();
        const result = await prepareSubtitles({ now: inWindow, done });
        expect(subtitleUrls()).toHaveLength(2);
        expect(result).toEqual({ prepared: 1, failed: 1, skipped: 1 });
        expect(done.has('C')).toBe(true);
        expect(done.has('A')).toBe(false);
    });

    it('fails an item whose request outlasts the timeout and goes on', async () => {
        hangFor = '/Videos/A/';
        const done = new Set();
        const result = await prepareSubtitles({ now: inWindow, done, timeoutMs: 50 });
        expect(result).toEqual({ prepared: 1, failed: 1, skipped: 1 });
        expect(done.has('A')).toBe(false);
        expect(done.has('C')).toBe(true);
    });

    it('stops starting items outside the window', async () => {
        let n = 0;
        const now = () => (n++ === 0 ? new Date(2026, 11, 14, 4, 0) : new Date(2026, 11, 14, 8, 0));
        const result = await prepareSubtitles({ now });
        expect(subtitleUrls()).toEqual(['/Videos/A/a/Subtitles/3/Stream.srt']);
        expect(result).toEqual({ prepared: 1, failed: 0, skipped: 1 });
    });
});
