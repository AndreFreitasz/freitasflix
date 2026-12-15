import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { assembleWatchlist, cached, config, createWatchlistStore, embeddedTextSubtitle, inPrepWindow, parseHour, pickSonarrRoot, prepareSubtitles, shouldPrune } from './freitas-bridge.mjs';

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

describe('watchlist store', () => {
    let dir, file;
    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wl-'));
        file = path.join(dir, 'watchlist.json');
    });
    afterEach(() => fs.rm(dir, { recursive: true, force: true }));

    it('add/has/remove', async () => {
        const s = createWatchlistStore(file);
        await s.load();
        expect(s.add('u1', 'movie', 1)).toBe(true);
        expect(s.add('u1', 'movie', 1)).toBe(false);
        expect(s.has('u1', 'movie', 1)).toBe(true);
        expect(s.remove('u1', 'movie', 1)).toBe(true);
        expect(s.has('u1', 'movie', 1)).toBe(false);
    });

    it('persists', async () => {
        const s = createWatchlistStore(file);
        await s.load();
        s.add('u1', 'tv', 2);
        await s.save();
        const t = createWatchlistStore(file);
        await t.load();
        const first = t.entries('u1').items[0];
        expect(first).toMatchObject({ type: 'tv', tmdbId: 2 });
        expect(typeof first.addedAt).toBe('string');
    });

    it('lists newest first', async () => {
        const s = createWatchlistStore(file);
        await s.load();
        s.add('u1', 'movie', 1, new Date('2026-01-01'));
        s.add('u1', 'movie', 2, new Date('2026-02-01'));
        expect(s.entries('u1').items.map(i => i.tmdbId)).toEqual([ 2, 1 ]);
    });

    it('keeps a corrupted file as .bad and starts empty', async () => {
        await fs.writeFile(file, '{oops');
        const s = createWatchlistStore(file);
        await s.load();
        expect(s.entries('u1')).toEqual({ migrated: false, items: [] });
        const bad = (await fs.readdir(path.dirname(file))).filter(n => n.startsWith('watchlist.json.bad-'));
        expect(bad).toHaveLength(1);
        expect(await fs.readFile(path.join(path.dirname(file), bad[0]), 'utf8')).toBe('{oops');
    });

    it('serializes concurrent saves', async () => {
        const s = createWatchlistStore(file);
        await s.load();
        s.add('u1', 'movie', 1);
        const a = s.save();
        s.add('u1', 'movie', 2);
        const b = s.save();
        await Promise.all([ a, b ]);
        const t = createWatchlistStore(file);
        await t.load();
        expect(t.entries('u1').items.map(i => i.tmdbId).sort()).toEqual([ 1, 2 ]);
    });

    it('a read error other than ENOENT blocks saving and leaves the path untouched', async () => {
        await fs.mkdir(file);
        const s = createWatchlistStore(file);
        await expect(s.load()).resolves.toBeUndefined();
        expect(s.entries('u1')).toEqual({ migrated: false, items: [] });
        s.add('u1', 'movie', 1);
        await expect(s.save()).rejects.toThrow(/Watchlist indispon/);
        expect((await fs.stat(file)).isDirectory()).toBe(true);
        await expect(fs.stat(file + '.tmp')).rejects.toThrow();
    });

    it('normalizes malformed users on load', async () => {
        await fs.writeFile(file, JSON.stringify({ users: {
            u1: { migrated: 1, items: [ { type: 'movie', tmdbId: 1, addedAt: 'x' }, { type: 'bad', tmdbId: 2 }, null ] },
            u2: 'oops', u3: { items: 'nope' }
        } }));
        const s = createWatchlistStore(file);
        await s.load();
        expect(s.entries('u1')).toEqual({ migrated: true, items: [ { type: 'movie', tmdbId: 1, addedAt: 'x' } ] });
        expect(s.entries('u2')).toEqual({ migrated: false, items: [] });
        expect(s.entries('u3')).toEqual({ migrated: false, items: [] });
    });

    it('importItems skips duplicates and invalid refs; markMigrated', async () => {
        const s = createWatchlistStore(file);
        await s.load();
        s.add('u1', 'movie', 1);
        const added = s.importItems('u1', [
            { type: 'movie', tmdbId: 1 }, { type: 'movie', tmdbId: 1 }, { type: 'tv', tmdbId: 3 },
            { type: 'x', tmdbId: 4 }, { type: 'movie', tmdbId: -1 }
        ]);
        expect(added).toBe(1);
        expect(s.has('u1', 'tv', 3)).toBe(true);
        s.markMigrated('u1');
        expect(s.entries('u1').migrated).toBe(true);
    });
});

describe('shouldPrune', () => {
    const movie = { type: 'movie', addedAt: '2026-03-01T00:00:00.000Z' };
    const tv = { type: 'tv', addedAt: '2026-03-01T00:00:00.000Z' };
    const after = { Played: true, LastPlayedDate: '2026-03-02T00:00:00.000Z' };
    it('movies', () => {
        expect(shouldPrune(movie, after)).toBe(true);
        expect(shouldPrune(movie, { Played: true, LastPlayedDate: '2026-02-01T00:00:00.000Z' })).toBe(false);
        expect(shouldPrune(movie, { Played: false, LastPlayedDate: '2026-03-02T00:00:00.000Z' })).toBe(false);
        expect(shouldPrune(movie, undefined)).toBe(false);
    });
    it('series need a finished library state', () => {
        expect(shouldPrune(tv, after, { state: 'library', ongoing: false })).toBe(true);
        expect(shouldPrune(tv, after, { state: 'library' })).toBe(false);
        expect(shouldPrune(tv, after, { state: 'library', ongoing: true })).toBe(false);
        expect(shouldPrune(tv, after, { state: 'partial' })).toBe(false);
        expect(shouldPrune(tv, after, { state: 'downloading' })).toBe(false);
    });
});

describe('assembleWatchlist', () => {
    it('skips failed lookups without pruning them and prunes watched titles', async () => {
        const entries = [
            { type: 'movie', tmdbId: 1, addedAt: '2026-03-01T00:00:00.000Z' },
            { type: 'movie', tmdbId: 2, addedAt: '2026-03-01T00:00:00.000Z' },
            { type: 'tv', tmdbId: 3, addedAt: '2026-03-01T00:00:00.000Z' }
        ];
        const calls = [];
        const out = await assembleWatchlist(entries, {
            lookup: async (type, id) => {
                if (id === 2) throw new Error('tmdb down');
                return { type, tmdbId: id };
            },
            decorate: async items => items.map(i => i.tmdbId === 1 ? { ...i, state: 'library', jellyfinId: 'J1' } : { ...i, state: 'none' }),
            userData: async ids => {
                calls.push(ids);
                return new Map([ [ 'J1', { Played: true, LastPlayedDate: '2026-03-05T00:00:00.000Z' } ] ]);
            }
        });
        expect(out.items.map(i => `${i.type}:${i.tmdbId}`)).toEqual([ 'tv:3' ]);
        expect(out.items[0].addedAt).toBe('2026-03-01T00:00:00.000Z');
        expect(out.prune).toEqual([ { type: 'movie', tmdbId: 1 } ]);
        expect(calls).toEqual([ [ 'J1' ] ]);
    });
});

describe('assembleWatchlist lastPlayed for series', () => {
    const addedAt = '2026-03-01T00:00:00.000Z';
    const run = async (entries, ud, lastPlayed, state = { state: 'library', ongoing: false }) => {
        const asked = [];
        const out = await assembleWatchlist(entries, {
            lookup: async (type, id) => ({ type, tmdbId: id }),
            decorate: async items => items.map(i => ({ ...i, ...state, jellyfinId: 'J' + i.tmdbId })),
            userData: async () => new Map(Object.entries(ud)),
            lastPlayed: async id => { asked.push(id); return lastPlayed; }
        });
        return { out, asked };
    };
    const tv = [ { type: 'tv', tmdbId: 1, addedAt } ];
    it('prunes a finished series when its last episode was played after adding', async () => {
        const { out, asked } = await run(tv, { J1: { Played: true } }, '2026-03-05T00:00:00.000Z');
        expect(out.prune).toEqual([ { type: 'tv', tmdbId: 1 } ]);
        expect(asked).toEqual([ 'J1' ]);
    });
    it('keeps it when the last episode was played before adding', async () => {
        const { out } = await run(tv, { J1: { Played: true } }, '2026-02-01T00:00:00.000Z');
        expect(out.prune).toEqual([]);
        expect(out.items).toHaveLength(1);
    });
    it('keeps it when lastPlayed fails or returns nothing', async () => {
        expect((await run(tv, { J1: { Played: true } }, null)).out.prune).toEqual([]);
        const out = await assembleWatchlist(tv, {
            lookup: async (type, id) => ({ type, tmdbId: id }),
            decorate: async items => items.map(i => ({ ...i, state: 'library', ongoing: false, jellyfinId: 'J1' })),
            userData: async () => new Map([ [ 'J1', { Played: true } ] ]),
            lastPlayed: async () => { throw new Error('boom'); }
        });
        expect(out.prune).toEqual([]);
    });
    it('does not call lastPlayed for movies, series with a date, ongoing or unplayed', async () => {
        expect((await run([ { type: 'movie', tmdbId: 1, addedAt } ], { J1: { Played: true } }, '2026-03-05T00:00:00.000Z')).asked).toEqual([]);
        expect((await run(tv, { J1: { Played: true, LastPlayedDate: '2026-03-05T00:00:00.000Z' } }, null)).asked).toEqual([]);
        expect((await run(tv, { J1: { Played: true } }, null, { state: 'library', ongoing: true })).asked).toEqual([]);
        expect((await run(tv, { J1: { Played: false } }, null)).asked).toEqual([]);
    });
});

describe('cached', () => {
    it('shares the in-flight promise between concurrent callers', async () => {
        let calls = 0;
        const fn = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return 'v'; };
        const [ a, b ] = await Promise.all([ cached('k-share', 1000, fn), cached('k-share', 1000, fn) ]);
        expect([ a, b, calls ]).toEqual([ 'v', 'v', 1 ]);
        expect(await cached('k-share', 1000, fn)).toBe('v');
        expect(calls).toBe(1);
    });
    it('does not keep a rejection', async () => {
        let calls = 0;
        const fn = async () => { calls++; if (calls === 1) throw new Error('x'); return 'ok'; };
        await expect(cached('k-rej', 1000, fn)).rejects.toThrow('x');
        expect(await cached('k-rej', 1000, fn)).toBe('ok');
        expect(calls).toBe(2);
    });
});

describe('pickSonarrRoot', () => {
    const roots = [ { path: '/data/Streaming/Animes' }, { path: '/data/Streaming/Series' }, { path: '/data2/Streaming/Animes' }, { path: '/data2/Streaming/Series' } ];

    it('sends animes to the anime folder and other series to the series folder, as configured', () => {
        const cfg = { sonarrRoot: '/data2/Streaming/Series', sonarrAnimeRoot: '/data2/Streaming/Animes' };
        expect(pickSonarrRoot(true, cfg, roots)).toBe('/data2/Streaming/Animes');
        expect(pickSonarrRoot(false, cfg, roots)).toBe('/data2/Streaming/Series');
    });

    it('uses the series folder for animes too when no anime folder is configured', () => {
        expect(pickSonarrRoot(true, { sonarrRoot: '/data2/Streaming/Series', sonarrAnimeRoot: '' }, roots)).toBe('/data2/Streaming/Series');
    });

    it('without configuration, never sends a regular series to a folder named Animes', () => {
        const cfg = { sonarrRoot: '', sonarrAnimeRoot: '' };
        expect(pickSonarrRoot(false, cfg, roots)).toBe('/data/Streaming/Series');
        expect(pickSonarrRoot(true, cfg, roots)).toBe('/data/Streaming/Animes');
    });

    it('falls back to the first folder when names do not tell', () => {
        const cfg = { sonarrRoot: '', sonarrAnimeRoot: '' };
        expect(pickSonarrRoot(true, cfg, [ { path: '/tv' } ])).toBe('/tv');
        expect(pickSonarrRoot(false, cfg, [])).toBeUndefined();
    });
});
