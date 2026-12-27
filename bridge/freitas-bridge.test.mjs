import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { assembleWatchlist, cached, config, createGrabGuard, createServer, createStreamingsStore, createStreamingsTick, createWatchlistStore, fetchStreamingsPage, streamingsHomeResponse, streamingsRefreshDue, explainGrabError, embeddedTextSubtitle, inPrepWindow, isPtbrIndexer, parseHour, parseService, pickSonarrRoot, prepareSubtitles, ptbrOf, sectionParams, shouldPrune, STREAMINGS_SERVICES, streamingSections } from './freitas-bridge.mjs';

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

describe('parseService', () => {
    it('names the streaming service from the release name (real names from the library)', () => {
        expect(parseService('Silo.S02.2160p.ATVP.WEB-DL.DDP5.1.Atmos.HDR.H.265.DUAL-100REAL')).toBe('Apple TV+');
        expect(parseService('Gabbys.Dollhouse.S13.1080p.NF.WEB-DL.DDP5.1.H.264.DUAL-BiOMA')).toBe('Netflix');
        expect(parseService('House.of.the.Dragon.S01.2160p.MAX.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265.DUAL-RiPER')).toBe('Max');
        expect(parseService('War.Dogs.2016.1080p.HMAX.WEB-DL.DDP5.1.H.265.DUAL-CYPHER.mkv')).toBe('Max');
        expect(parseService('MobLand.S02E07.Ace.of.Spades.2160p.PMTP.WEB-DL.DDP5.1.DV.HDR.H.265-SiGLA.mkv')).toBe('Paramount+');
        expect(parseService('Jogos Vorazes A Esperança - O Final.1080p.AMZN.WEB-DL.DD+5.1.H264.DUAL-LMB.mkv')).toBe('Prime Video');
        expect(parseService('Modern.Family.S01.1080p.DSNP.WEB-DL.DDP5.1.H.264.DUAL-BiOMA')).toBe('Disney+');
        expect(parseService('Some.Movie.2024.2160p.iT.WEB-DL.DDP5.1.Atmos.DV.H.265-FLUX')).toBe('iTunes');
        expect(parseService('Show.S01.1080p.GLBP.WEB-DL.AAC2.0.H.264-SiGLA')).toBe('Globoplay');
        expect(parseService('Clayface.2026.2160p.MA.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-XEBEC.mkv')).toBe('Movies Anywhere');
        expect(parseService('Movie.2025.2160p.VUDU.WEB-DL.DDP5.1.DV.H.265-GRP')).toBe('Vudu');
        expect(parseService('Movie.2025.2160p.BCORE.WEB-DL.DTS-HD.MA.5.1.H.265-GRP')).toBe('Bravia Core');
    });

    it('is empty when no service is named, or for disc sources', () => {
        expect(parseService('The.Hunger.Games.The.Ballad.of.Songbirds.and.Snakes.2023.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX.DUAL-sh4down.mkv')).toBe('');
        expect(parseService('Dune.Part.One.2021.2160p.UHD.BluRay.DoVi.HDR.TrueHD.Atmos.7.1.x265-SPHD')).toBe('');
        // DTS-HD MA is audio, not Movies Anywhere
        expect(parseService('Movie.2025.1080p.BluRay.REMUX.DTS-HD.MA.5.1-GRP')).toBe('');
        expect(parseService('Movie.2025.1080p.WEBRip.DTS-HD.MA.5.1-GRP')).toBe('');
    });

    it('does not take a word of the title for a service', () => {
        expect(parseService('Max.Payne.2008.1080p.BluRay.x264-GROUP')).toBe('');
        expect(parseService('Mad.Max.Fury.Road.2015.2160p.UHD.BluRay.x265-GROUP')).toBe('');
        expect(parseService('The.Batman.2022.IMAX.2160p.WEB-DL.DDP5.1.Atmos.DV.H.265-GROUP')).toBe('');
        expect(parseService('Netflix.Story.2020.1080p.BluRay.x264-NF')).toBe('');
    });
});

describe('PT-BR: only the Brazilian tracker counts', () => {
    it('knows the Samaritano tracker under the names Prowlarr gives it', () => {
        expect(isPtbrIndexer('SAMARITANO')).toBe(true);
        expect(isPtbrIndexer('Samaritano (Prowlarr)')).toBe(true);
        expect(isPtbrIndexer('BitPorto')).toBe(false);
        expect(isPtbrIndexer('')).toBe(false);
    });

    it('a DUAL release from another tracker is not PT-BR (Portuguese trackers ship PT-PT DUAL)', () => {
        expect(ptbrOf('Silo.S02.2160p.ATVP.WEB-DL.DUAL-100REAL', [ 'Portuguese' ], 'BitPorto')).toBe('');
        expect(ptbrOf('Filme.2024.1080p.WEB-DL.Dublado-XYZ', [], 'TorrentLeech')).toBe('');
    });

    it('Samaritano releases are PT-BR, with DUAL or Dublado when the name says so', () => {
        expect(ptbrOf('Gabbys.Dollhouse.S13.1080p.NF.WEB-DL.DUAL-BiOMA', [], 'SAMARITANO')).toBe('dual');
        expect(ptbrOf('Filme.2024.1080p.WEB-DL.Dublado-XYZ', [], 'Samaritano')).toBe('dublado');
        expect(ptbrOf('Filme.2024.1080p.WEB-DL.Legendado-XYZ', [], 'Samaritano')).toBe('pt');
    });

    it('the list of PT-BR trackers can be configured', () => {
        expect(isPtbrIndexer('BRTracker', [ 'samaritano', 'brtracker' ])).toBe(true);
    });
});

describe('createGrabGuard: one download per title at a time', () => {
    const at = { t: 0 };
    const guard = () => createGrabGuard(3 * 60000, () => at.t);

    it('lets the first download through', () => {
        at.t = 0;
        expect(() => guard().check('movie:1', false)).not.toThrow();
    });

    it('refuses while the title is already downloading', () => {
        at.t = 0;
        expect(() => guard().check('movie:1', true)).toThrow(/já está baixando/);
    });

    it('refuses a second click while the first is being sent and in the minutes before the queue shows it', () => {
        at.t = 0;
        const g = guard();
        g.begin('movie:1');
        expect(() => g.check('movie:1', false)).toThrow(/acabou de pedir/);
        at.t = 2 * 60000;
        expect(() => g.check('movie:1', false)).toThrow(/acabou de pedir/);
        at.t = 4 * 60000;
        expect(() => g.check('movie:1', false)).not.toThrow();
    });

    it('frees the title right away when the send failed, so it can be tried again', () => {
        at.t = 0;
        const g = guard();
        g.begin('movie:1');
        g.fail('movie:1');
        expect(() => g.check('movie:1', false)).not.toThrow();
    });

    it('does not block other titles', () => {
        at.t = 0;
        const g = guard();
        g.begin('movie:1');
        expect(() => g.check('movie:2', false)).not.toThrow();
        expect(() => g.check('tv:1', false)).not.toThrow();
    });
});

describe('explainGrabError', () => {
    it('explains the qBittorrent refusal of a torrent it already has', () => {
        expect(explainGrabError('Radarr', 'Download client failed to add torrent')).toMatch(/já está no qBittorrent/);
        expect(explainGrabError('qBittorrent', 'Fails.')).toMatch(/já está no qBittorrent/);
    });

    it('keeps other errors, saying who failed', () => {
        expect(explainGrabError('Sonarr', 'timeout')).toBe('O Sonarr não conseguiu enviar para o qBittorrent: timeout');
    });
});

describe('PT-BR trackers by default', () => {
    it('counts Samaritano and CapybaraBR (Brazilian trackers) as PT-BR', () => {
        expect(isPtbrIndexer('SAMARITANO (API)')).toBe(true);
        expect(isPtbrIndexer('CapybaraBR (API)')).toBe(true);
        expect(ptbrOf('Gabbys Dollhouse S06 1080p NF WEB-DL DDP5.1 x264 DUAL-BiOMA', [], 'CapybaraBR (API)')).toBe('dual');
    });

    it('still leaves the other trackers out', () => {
        expect(isPtbrIndexer('TorrentLeech')).toBe(false);
    });
});

describe('streamings sections', () => {
    const now = Date.UTC(2026, 11, 26);

    it('lists the services in display order', () => {
        expect(STREAMINGS_SERVICES).toEqual([ 'netflix', 'prime', 'disney', 'max', 'apple', 'paramount', 'globoplay', 'crunchyroll' ]);
    });

    it('has the fixed rows followed by the genre rows', () => {
        const tv = streamingSections('max', 'tv');
        expect(tv.map(s => s.id)).toEqual([ 'trending', 'new', 'popular', 'g10759', 'g35', 'g18', 'g80', 'g10765', 'g9648', 'g16', 'g99' ]);
        expect(tv.slice(0, 4).map(s => s.title)).toEqual([ 'Em alta hoje', 'Lançamentos', 'Mais populares', 'Ação e aventura' ]);
        expect(streamingSections('netflix', 'movie').map(s => `${s.id} ${s.title}`).slice(3)).toEqual([
            'g28 Ação', 'g35 Comédia', 'g27 Terror', 'g878 Ficção científica', 'g18 Drama', 'g10749 Romance', 'g16 Animação', 'g99 Documentário'
        ]);
    });

    it('has no genre rows on Crunchyroll', () => {
        expect(streamingSections('crunchyroll', 'tv').map(s => s.id)).toEqual([ 'trending', 'new', 'popular' ]);
    });

    it('takes recent premieres into "trending" without a vote minimum', () => {
        const p = sectionParams('max', 'tv', 'trending', '', 1899, now);
        expect(p).toMatchObject({
            sort_by: 'popularity.desc',
            'first_air_date.gte': '2026-09-27',
            'first_air_date.lte': '2026-12-26',
            with_watch_providers: 1899,
            with_watch_monetization_types: 'flatrate',
            watch_region: config.region
        });
        expect(p).not.toHaveProperty('vote_count.gte');
        expect(sectionParams('netflix', 'movie', 'trending', '', 8, now)['primary_release_date.gte']).toBe('2026-06-29');
    });

    it('sorts "new" by release date up to today', () => {
        expect(sectionParams('netflix', 'movie', 'new', '', 8, now)).toMatchObject({
            sort_by: 'primary_release_date.desc', 'primary_release_date.lte': '2026-12-26', 'vote_count.gte': 5
        });
        expect(sectionParams('netflix', 'tv', 'new', '', 8, now).sort_by).toBe('first_air_date.desc');
    });

    it('filters genre rows on top of "popular"', () => {
        expect(sectionParams('netflix', 'movie', 'g27', '', 8, now)).toMatchObject({
            with_genres: 27, sort_by: 'popularity.desc', 'vote_count.gte': 50
        });
        expect(sectionParams('netflix', 'tv', 'popular', '', 8, now)['vote_count.gte']).toBe(20);
    });

    it('lets the grid override the order, keeping the section filters', () => {
        expect(sectionParams('netflix', 'tv', 'popular', 'rating', 8, now)).toMatchObject({ sort_by: 'vote_average.desc', 'vote_count.gte': 100 });
        expect(sectionParams('netflix', 'movie', 'popular', 'rating', 8, now)['vote_count.gte']).toBe(200);
        expect(sectionParams('netflix', 'movie', 'g27', 'new', 8, now)).toMatchObject({
            with_genres: 27, sort_by: 'primary_release_date.desc', 'primary_release_date.lte': '2026-12-26', 'vote_count.gte': 5
        });
        const trending = sectionParams('netflix', 'movie', 'g27', 'trending', 8, now);
        expect(trending).toMatchObject({ with_genres: 27, sort_by: 'popularity.desc' });
        expect(trending).not.toHaveProperty('vote_count.gte');
        // another order must not let unreleased titles or old ones into a dated section
        expect(sectionParams('netflix', 'tv', 'trending', 'rating', 8, now)).toMatchObject({
            'first_air_date.gte': '2026-09-27', 'first_air_date.lte': '2026-12-26'
        });
        expect(sectionParams('netflix', 'tv', 'new', 'trending', 8, now)['first_air_date.lte']).toBe('2026-12-26');
    });

    it('keeps Crunchyroll to Japanese animation', () => {
        expect(sectionParams('crunchyroll', 'movie', 'popular', '', 283, now)).toMatchObject({ with_genres: 16, with_original_language: 'ja' });
    });

    it('rejects unknown sections with a 404', () => {
        for (const [ service, section ] of [ [ 'netflix', 'nope' ], [ 'crunchyroll', 'g35' ], [ 'netflix', 'g28' ] ]) {
            expect(() => sectionParams(service, 'tv', section, '', 8, now)).toThrow(expect.objectContaining({ status: 404 }));
        }
    });
});

describe('createStreamingsStore', () => {
    const NOW = Date.parse('2026-12-26T12:00:00Z');
    let dir;
    let file;
    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'streamings-'));
        file = path.join(dir, 'streamings.json');
    });
    afterEach(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    const two = async () => ({ items: [ { tmdbId: 1, title: 'A' }, { tmdbId: 2, title: 'B' } ], totalPages: 3 });
    const make = (fetchPage, now = () => NOW) => createStreamingsStore({ file, fetchPage, now });

    it('builds page 1 of every section and writes the file', async () => {
        const store = make(vi.fn(two));
        expect(store.updatedAt).toBe(null);
        await store.refresh();
        const home = store.home('max', 'tv');
        expect(home.sections[0]).toMatchObject({ id: 'trending', title: 'Em alta hoje' });
        expect(home.sections[0].items).toHaveLength(2);
        expect(home.updatedAt).toBe('2026-12-26T12:00:00.000Z');
        expect(store.updatedAt).toBe('2026-12-26T12:00:00.000Z');
        await expect(fs.stat(file)).resolves.toBeTruthy();
        expect(streamingSections('max', 'tv')[0]).not.toHaveProperty('items');
    });

    it('serves the file right after a restart, without fetching', async () => {
        const first = make(two);
        await first.refresh();
        const fetchPage = vi.fn(two);
        const second = make(fetchPage);
        second.load();
        expect(second.home('max', 'tv')).toEqual(first.home('max', 'tv'));
        expect(second.updatedAt).toBe(first.updatedAt);
        expect(fetchPage).not.toHaveBeenCalled();
    });

    it('starts empty on a damaged file', async () => {
        await fs.writeFile(file, '{ nope');
        const store = make(two);
        store.load();
        expect(store.home('max', 'tv')).toEqual({ updatedAt: null, sections: [] });
    });

    it('keeps the previous entry of a section whose fetch fails', async () => {
        let round = 1;
        const store = make(async (service, kind, section) => {
            if (round === 2 && service === 'max' && kind === 'tv' && section === 'new') throw new Error('boom');
            return { items: [ { tmdbId: round, title: 'x' } ], totalPages: 1 };
        });
        await store.refresh();
        round = 2;
        await store.refresh();
        const byId = Object.fromEntries(store.home('max', 'tv').sections.map(s => [ s.id, s.items[0].tmdbId ]));
        expect(byId.new).toBe(1);
        expect(byId.trending).toBe(2);
    });

    it('drops sections without titles', async () => {
        const store = make(async (service, kind, section) => section === 'new' ? { items: [], totalPages: 0 } : two());
        await store.refresh();
        expect(store.home('max', 'tv').sections.map(s => s.id)).not.toContain('new');
    });

    it('reads page 1 from the snapshot and fetches sorted or later pages', async () => {
        const fetchPage = vi.fn(two);
        const store = make(fetchPage);
        await store.refresh();
        fetchPage.mockClear();
        expect(await store.page('max', 'tv', 'trending', '', 1)).toMatchObject({ page: 1, totalPages: 3 });
        expect(fetchPage).not.toHaveBeenCalled();
        await store.page('max', 'tv', 'trending', 'rating', 1);
        expect(fetchPage).toHaveBeenLastCalledWith('max', 'tv', 'trending', 'rating', 1);
        expect(await store.page('max', 'tv', 'trending', '', 2)).toMatchObject({ page: 2, totalPages: 3 });
        expect(fetchPage).toHaveBeenLastCalledWith('max', 'tv', 'trending', '', 2);
    });

    it('gives 502 when nothing is stored and TMDB does not answer', async () => {
        const store = make(async () => {
            throw new Error('offline');
        });
        store.load();
        await store.refresh();
        expect(store.home('max', 'tv')).toEqual({ updatedAt: null, sections: [] });
        expect(store.updatedAt).toBe(null);
        expect(() => streamingsHomeResponse(store, 'max', 'tv')).toThrow(expect.objectContaining({ status: 502, message: 'Não deu para buscar no TMDB agora.' }));
        await expect(store.page('max', 'tv', 'trending', '', 1)).rejects.toMatchObject({ status: 502 });
    });

    it('answers an empty list, not an error, for a service that really has nothing', async () => {
        const store = make(async () => ({ items: [], totalPages: 0 }));
        await store.refresh();
        expect(streamingsHomeResponse(store, 'crunchyroll', 'movie')).toMatchObject({ sections: [] });
    });

    it('fills one service on demand, sharing the work between callers', async () => {
        const fetchPage = vi.fn(two);
        const store = make(fetchPage);
        await Promise.all([ store.fill('crunchyroll', 'tv'), store.fill('crunchyroll', 'tv') ]);
        expect(fetchPage).toHaveBeenCalledTimes(3);
        expect(store.home('crunchyroll', 'tv').sections).toHaveLength(3);
    });
});

describe('streamings partial failures', () => {
    const DAY1 = Date.parse('2026-12-26T07:00:00Z');
    const DAY2 = Date.parse('2026-12-27T07:00:00Z');
    let dir;
    let file;
    let clock;
    let broken;
    let fetchPage;
    let store;
    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'streamings-partial-'));
        file = path.join(dir, 'streamings.json');
        clock = DAY1;
        broken = () => false;
        fetchPage = vi.fn(async (service, kind, section) => {
            if (broken(service, kind, section)) throw new Error('429');
            return { items: [ { tmdbId: 1, title: 'A' } ], totalPages: 1 };
        });
        store = createStreamingsStore({ file, fetchPage, now: () => clock });
    });
    afterEach(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    const trendingDown = (service, kind, section) => service === 'netflix' && kind === 'tv' && section === 'trending';
    const ids = () => store.home('netflix', 'tv').sections.map(s => s.id);

    it('retries only the section that failed on the first build, on a later tick', async () => {
        const tick = createStreamingsTick(store, () => new Date(clock));
        broken = trendingDown;
        await tick();
        expect(ids()).not.toContain('trending');
        expect(ids()).toContain('popular');
        expect(streamingsHomeResponse(store, 'netflix', 'tv').updatedAt).toBe('2026-12-26T07:00:00.000Z');
        broken = () => false;
        fetchPage.mockClear();
        clock += 10 * 60000;
        await tick();
        expect(fetchPage.mock.calls).toEqual([ [ 'netflix', 'tv', 'trending', '', 1 ] ]);
        expect(ids()[0]).toBe('trending');
        await expect(fs.readFile(file, 'utf8')).resolves.toContain('"trending"');
        fetchPage.mockClear();
        await tick();
        expect(fetchPage).not.toHaveBeenCalled();
    });

    it('does not date old rows as new when a daily refresh fails in part', async () => {
        await store.refresh();
        clock = DAY2;
        broken = (service, kind, section) => service === 'netflix' && kind === 'tv' && section !== 'popular';
        await store.refresh();
        expect(store.home('netflix', 'tv').updatedAt).toBe('2026-12-26T07:00:00.000Z');
        expect(store.home('max', 'tv').updatedAt).toBe('2026-12-27T07:00:00.000Z');
        broken = () => false;
        await store.retryFailed();
        expect(store.home('netflix', 'tv').updatedAt).toBe('2026-12-27T07:00:00.000Z');
    });

    it('gives 502, not an empty service, when the only answers were empty and others failed', async () => {
        const some = createStreamingsStore({
            file,
            now: () => clock,
            fetchPage: async (service, kind, section) => {
                if (section === 'trending') throw new Error('429');
                return { items: [], totalPages: 0 };
            }
        });
        await some.refresh();
        expect(() => streamingsHomeResponse(some, 'crunchyroll', 'movie')).toThrow(expect.objectContaining({ status: 502 }));
    });
});

describe('streamingsRefreshDue', () => {
    const at = h => new Date(2026, 11, 26, h, 5);

    it('is due once a day, from 04:00 local', () => {
        expect(streamingsRefreshDue(at(3), '')).toBe(false);
        expect(streamingsRefreshDue(at(4), '')).toBe(true);
        expect(streamingsRefreshDue(at(9), at(4).toDateString())).toBe(false);
        expect(streamingsRefreshDue(at(4), new Date(2026, 11, 25).toDateString())).toBe(true);
    });
});

const realFetch = globalThis.fetch;
const jsonResponse = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const raw = (id, extra) => ({ id, name: 'n' + id, title: 't' + id, poster_path: '/p.jpg', genre_ids: [], original_language: 'en', ...extra });
const anime = id => raw(id, { genre_ids: [ 16 ], original_language: 'ja' });

describe('fetchStreamingsPage', () => {
    let previous;
    beforeEach(() => {
        previous = config.tmdbKey;
        config.tmdbKey = 'test-key';
    });
    afterEach(() => {
        config.tmdbKey = previous;
        vi.unstubAllGlobals();
    });

    it('maps the titles, skipping repeats, animes and titles without a poster', async () => {
        vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('/watch/providers/') ?
            jsonResponse({ results: [] }) :
            jsonResponse({ total_pages: 400, results: [ raw(1), raw(1), raw(2, { poster_path: null }), anime(3), raw(4) ] })));
        const tv = await fetchStreamingsPage('netflix', 'tv', 'popular', '', 3);
        expect(tv.items.map(i => i.tmdbId)).toEqual([ 1, 4 ]);
        expect(tv.items[0]).toMatchObject({ type: 'tv', title: 't1' });
        expect(tv.totalPages).toBe(25);
        const cr = await fetchStreamingsPage('crunchyroll', 'tv', 'popular', '', 3);
        expect(cr.items.map(i => i.tmdbId)).toEqual([ 1, 3, 4 ]);
    });

    it('keeps only page 1 in the section order short-lived, as it feeds the daily snapshot', async () => {
        vi.useFakeTimers({ toFake: [ 'Date' ], now: new Date(2026, 11, 26, 12, 0) });
        try {
            const fetch = vi.fn(async url => jsonResponse(String(url).includes('/watch/providers/') ?
                { results: [] } :
                { total_pages: 3, results: [ raw(1) ] }));
            vi.stubGlobal('fetch', fetch);
            const discovers = () => fetch.mock.calls.filter(c => String(c[0]).includes('/discover/')).length;
            const ask = async () => {
                await fetchStreamingsPage('globoplay', 'movie', 'popular', 'rating', 1);
                await fetchStreamingsPage('globoplay', 'movie', 'popular', '', 2);
                await fetchStreamingsPage('globoplay', 'movie', 'popular', '', 1);
            };
            await ask();
            expect(discovers()).toBe(3);
            vi.setSystemTime(new Date(2026, 11, 26, 12, 11));
            await ask();
            // sorted page 1 and page 2 are still cached; plain page 1 is fetched again
            expect(discovers()).toBe(4);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('streamings routes', () => {
    let server;
    let base;
    let dir;
    let previous;
    let tmdbUp;

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'streamings-http-'));
        previous = { ...config };
        Object.assign(config, { tmdbKey: 'test-key', jellyfin: 'http://jf.test', streamingsFile: path.join(dir, 's.json') });
        tmdbUp = true;
        vi.stubGlobal('fetch', vi.fn(async url => {
            const u = String(url);
            if (u.startsWith('http://jf.test/Users/Me')) return jsonResponse({ Id: 'u1', Name: 'ana', Policy: {} });
            if (u.startsWith('http://jf.test')) return jsonResponse({ Items: [] });
            if (!tmdbUp) throw new Error('offline');
            if (u.includes('/watch/providers/')) return jsonResponse({ results: [ { provider_name: 'HBO Max', provider_id: 1899, logo_path: '/l.jpg' } ] });
            return jsonResponse({ total_pages: 2, results: [ raw(7) ] });
        }));
        server = createServer();
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${server.address().port}`;
    });
    afterEach(async () => {
        await new Promise(resolve => server.close(resolve));
        vi.unstubAllGlobals();
        Object.assign(config, previous);
        await fs.rm(dir, { recursive: true, force: true });
    });

    const get = async (p, token = 'tok') => {
        const res = await realFetch(base + p, { headers: token ? { 'X-Emby-Token': token } : {} });
        return { status: res.status, body: await res.json() };
    };

    // one test: the bridge keeps one store and one TMDB cache for the whole process
    it('serves rows and grid pages to logged-in users', async () => {
        expect((await get('/api/streamings/max/tv', '')).status).toBe(401);

        tmdbUp = false;
        const down = await get('/api/streamings/apple/movie');
        expect(down).toEqual({ status: 502, body: { error: 'Não deu para buscar no TMDB agora.' } });
        tmdbUp = true;

        const home = await get('/api/streamings/max/tv');
        expect(home.status).toBe(200);
        expect(home.body).toMatchObject({ service: { key: 'max', name: 'HBO Max' }, kind: 'tv' });
        // no list of services any more: the client has its own
        expect((await get('/api/streamings')).status).toBe(404);
        expect(home.body.updatedAt).toEqual(expect.any(String));
        expect(home.body.sections[0].items[0]).toMatchObject({ tmdbId: 7, state: expect.any(String) });
        // the library state is per request, never kept in the snapshot
        expect(await fs.readFile(config.streamingsFile, 'utf8')).not.toContain('"state"');

        const grid = await get('/api/streamings/max/tv/popular?page=99&sort=rating');
        expect(grid.body).toMatchObject({ page: 25, totalPages: 2 });
        expect(grid.body.items[0]).toMatchObject({ tmdbId: 7, state: expect.any(String) });
        expect((await get('/api/streamings/max/tv/popular?page=abc&sort=bogus')).body.page).toBe(1);

        for (const p of [ '/api/streamings/hulu/tv', '/api/streamings/max/anime', '/api/streamings/max/tv/nope', '/api/streamings/hulu/tv/popular' ]) {
            expect((await get(p)).status).toBe(404);
        }
    });

    it('answers the rows from the snapshot when the providers lookup hangs', async () => {
        const region = config.region;
        try {
            config.region = 'AA';
            expect((await get('/api/streamings/paramount/tv')).status).toBe(200);
            // another region: a providers list the bridge has not cached yet, and it never comes
            config.region = 'BB';
            const answering = globalThis.fetch;
            vi.stubGlobal('fetch', vi.fn((url, init) => String(url).includes('/watch/providers/') ?
                new Promise(() => {}) :
                answering(url, init)));
            const res = await realFetch(base + '/api/streamings/paramount/tv', { headers: { 'X-Emby-Token': 'tok' }, signal: AbortSignal.timeout(2000) });
            expect(res.status).toBe(200);
            expect((await res.json()).service).toEqual({ key: 'paramount', name: 'Paramount+', logo: '' });
        } finally {
            config.region = region;
            server.closeAllConnections();
        }
    });
});
