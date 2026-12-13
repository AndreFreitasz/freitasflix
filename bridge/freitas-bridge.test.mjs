import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { config, embeddedTextSubtitle, inPrepWindow, prepareSubtitles } from './freitas-bridge.mjs';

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

describe('prepareSubtitles', () => {
    const items = [
        withSubs('A', 'a', [sub(3, { IsTextSubtitleStream: true, IsExternal: false })]),
        withSubs('B', 'b', [sub(2, { IsTextSubtitleStream: true, IsExternal: true })]),
        withSubs('C', 'c', [sub(2, { IsTextSubtitleStream: true, IsExternal: false })])
    ];
    const inWindow = () => new Date(2026, 11, 14, 5, 0);
    let calls;
    let failFor;

    beforeEach(() => {
        config.jellyfin = 'http://jf';
        config.jellyfinKey = 'k';
        calls = [];
        failFor = null;
        vi.stubGlobal('fetch', vi.fn(async (url, init) => {
            calls.push({ url: String(url), headers: init?.headers || {} });
            if (String(url).includes('/Items?')) {
                return new Response(JSON.stringify({ Items: items, TotalRecordCount: items.length }), { status: 200 });
            }
            if (failFor && String(url).includes(failFor)) return new Response('boom', { status: 500 });
            return new Response('1\n00:00:01,000 --> 00:00:02,000\nOi\n', { status: 200 });
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const subtitleUrls = () => calls.filter(c => c.url.includes('/Subtitles/')).map(c => c.url);

    it('requests one embedded subtitle per item', async () => {
        const result = await prepareSubtitles({ now: inWindow });
        expect(subtitleUrls()).toEqual(['http://jf/Videos/A/a/Subtitles/3/Stream.srt', 'http://jf/Videos/C/c/Subtitles/2/Stream.srt']);
        for (const c of calls) expect(c.headers['X-Emby-Token']).toBe('k');
        expect(result).toEqual({ prepared: 2, failed: 0, skipped: 1 });
    });

    it('skips items already done', async () => {
        await prepareSubtitles({ now: inWindow, done: new Set(['A']) });
        expect(subtitleUrls()).toEqual(['http://jf/Videos/C/c/Subtitles/2/Stream.srt']);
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

    it('stops starting items outside the window', async () => {
        let n = 0;
        const now = () => (n++ === 0 ? new Date(2026, 11, 14, 4, 0) : new Date(2026, 11, 14, 8, 0));
        await prepareSubtitles({ now });
        expect(subtitleUrls()).toEqual(['http://jf/Videos/A/a/Subtitles/3/Stream.srt']);
    });
});
