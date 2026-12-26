#!/usr/bin/env node
/*
 * freitas-bridge — the small server-side helper behind Freitas+ "Descobrir" / "Baixar".
 *
 * Why it exists: Radarr/Sonarr/Prowlarr/qBittorrent API keys give full control over
 * those apps and must never reach a browser or TV. This service keeps them on the
 * server, only accepts requests from users logged into Jellyfin, and exposes just
 * what Freitas+ needs: a TMDB catalog, title details, the download options found in
 * the user's trackers, starting a download and its progress.
 *
 * No dependencies: Node 18+ (global fetch). Configured with environment variables:
 *
 *   PORT                  8099
 *   JELLYFIN_URL          http://192.168.1.250:8097         (required)
 *   TMDB_API_KEY          TMDB v3 key or v4 read token      (required for the catalog)
 *   RADARR_URL / RADARR_API_KEY
 *   SONARR_URL / SONARR_API_KEY                             (series)
 *   PROWLARR_URL / PROWLARR_API_KEY                         (extra search by title)
 *   QBIT_URL / QBIT_USER / QBIT_PASS                        (grabs found only by title)
 *   QBIT_MOVIE_CATEGORY   radarr
 *   QBIT_TV_CATEGORY      tv-sonarr   (the category Sonarr uses in qBittorrent)
 *   RADARR_ROOT_FOLDER    first root folder in Radarr
 *   RADARR_QUALITY_PROFILE  name; first profile in Radarr when empty
 *   SONARR_ROOT_FOLDER / SONARR_QUALITY_PROFILE            (same, for Sonarr)
 *   SONARR_ANIME_ROOT_FOLDER  root folder for animes; SONARR_ROOT_FOLDER when empty
 *   PTBR_INDEXERS     trackers whose releases are PT-BR, comma separated (default: samaritano)
 *   ALLOW_DOWNLOAD        admins | all | comma separated user names   (default admins)
 *   TMDB_LANGUAGE         pt-BR
 *   TMDB_REGION           BR
 *   JELLYFIN_API_KEY      Jellyfin API key; turns on the nightly subtitle preparation
 *   SUBTITLE_PREP_HOUR    4   (hour the night job starts; local server time, set TZ)
 *   SUBTITLE_PREP_END_HOUR  8 (no new item is started from this hour on; local server time)
 *   WATCHLIST_FILE        watchlist.json beside this script (per-user Watchlist)
 *   STREAMINGS_FILE       streamings.json beside this script (daily copy of the Streamings tab)
 */

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';

const env = process.env;
const trimSlash = s => (s || '').replace(/\/+$/, '');

// an hour 0-23 from the environment; anything else falls back to the default with a warning
export function parseHour(value, fallback, name, warn = m => console.log(new Date().toISOString(), m)) {
    if (value === undefined || value === '') return fallback;
    const n = Number(value);
    if (Number.isInteger(n) && n >= 0 && n <= 23) return n;
    warn(`${name}="${value}" não é uma hora válida (0-23); usando ${fallback}`);
    return fallback;
}

export const config = {
    port: Number(env.PORT || 8099),
    // seconds between checks for downloads stuck on "Unable to parse" (0 turns it off)
    autoImportInterval: Number(env.AUTO_IMPORT_INTERVAL ?? 120),
    jellyfin: trimSlash(env.JELLYFIN_URL),
    jellyfinKey: (env.JELLYFIN_API_KEY || '').trim(),
    subtitlePrepHour: parseHour(env.SUBTITLE_PREP_HOUR, 4, 'SUBTITLE_PREP_HOUR'),
    subtitlePrepEndHour: parseHour(env.SUBTITLE_PREP_END_HOUR, 8, 'SUBTITLE_PREP_END_HOUR'),
    tmdbKey: (env.TMDB_API_KEY || '').trim(),
    tmdbBase: trimSlash(env.TMDB_BASE_URL || 'https://api.themoviedb.org/3'),
    language: env.TMDB_LANGUAGE || 'pt-BR',
    region: env.TMDB_REGION || 'BR',
    radarr: { url: trimSlash(env.RADARR_URL), key: (env.RADARR_API_KEY || '').trim() },
    sonarr: { url: trimSlash(env.SONARR_URL), key: (env.SONARR_API_KEY || '').trim() },
    prowlarr: { url: trimSlash(env.PROWLARR_URL), key: (env.PROWLARR_API_KEY || '').trim() },
    qbit: { url: trimSlash(env.QBIT_URL), user: env.QBIT_USER || '', pass: env.QBIT_PASS || '' },
    qbitMovieCategory: env.QBIT_MOVIE_CATEGORY || 'radarr',
    qbitTvCategory: env.QBIT_TV_CATEGORY || 'tv-sonarr',
    sonarrRoot: env.SONARR_ROOT_FOLDER || '',
    sonarrAnimeRoot: env.SONARR_ANIME_ROOT_FOLDER || '',
    // trackers whose releases count as PT-BR (name contains one of these, any case)
    ptbrIndexers: (env.PTBR_INDEXERS || 'samaritano,capybara').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
    sonarrProfile: env.SONARR_QUALITY_PROFILE || '',
    radarrRoot: env.RADARR_ROOT_FOLDER || '',
    radarrProfile: env.RADARR_QUALITY_PROFILE || '',
    allowDownload: (env.ALLOW_DOWNLOAD || 'admins').trim(),
    watchlistFile: env.WATCHLIST_FILE || fileURLToPath(new URL('./watchlist.json', import.meta.url)),
    streamingsFile: env.STREAMINGS_FILE || fileURLToPath(new URL('./streamings.json', import.meta.url))
};

const IMG = env.TMDB_IMAGE_BASE || 'https://image.tmdb.org/t/p/';
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------------- small helpers ---------------- */

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const cache = new Map();
/** TTL cache that also shares the in-flight promise, so concurrent callers fire fn once. */
export function cached(key, ttlMs, fn) {
    const hit = cache.get(key);
    if (hit && hit.exp > Date.now()) return hit.promise;
    const promise = Promise.resolve().then(fn);
    const entry = { promise, exp: Date.now() + ttlMs };
    cache.set(key, entry);
    promise.then(() => {
        entry.exp = Date.now() + ttlMs;
    }, () => {
        if (cache.get(key) === entry) cache.delete(key);
    });
    if (cache.size > 2000) {
        for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k);
    }
    return promise;
}

/** Runs at most n async jobs at once (TMDB allows ~40 requests/s; be polite). */
function limiter(n) {
    let active = 0;
    const waiting = [];
    const next = () => {
        if (active >= n || !waiting.length) return;
        active++;
        const job = waiting.shift();
        job.fn().then(job.resolve, job.reject).finally(() => {
            active--;
            next();
        });
    };
    return fn => new Promise((resolve, reject) => {
        waiting.push({ fn, resolve, reject });
        next();
    });
}

const DAY = 86400000;
const isoDay = t => new Date(t).toISOString().slice(0, 10);

async function fetchJson(url, init = {}, timeoutMs = 20000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...init, signal: ctrl.signal });
        const text = await res.text();
        let body;
        try {
            body = text ? JSON.parse(text) : null;
        } catch {
            body = text;
        }
        if (!res.ok) {
            const msg = (body && (body.message || body.status_message || (Array.isArray(body) && body[0]?.errorMessage))) || `${res.status}`;
            throw new HttpError(res.status, String(msg));
        }
        // a block page or proxy answering with HTML instead of the API
        if (typeof body === 'string' && /^\s*</.test(body)) throw new HttpError(502, `resposta inesperada (HTML) de ${new URL(url).host}`);
        return body;
    } catch (err) {
        if (err.name === 'AbortError') throw new HttpError(504, 'tempo esgotado');
        // network failures come as "fetch failed"; the cause says why (ENOTFOUND, ECONNREFUSED…)
        if (!(err instanceof HttpError) && err.cause) throw new HttpError(502, `sem conexão: ${err.cause.code || err.cause.message} em ${new URL(url).host}`);
        throw err;
    } finally {
        clearTimeout(t);
    }
}

const year = d => (d ? Number(String(d).slice(0, 4)) || undefined : undefined);

/* ---------------- Jellyfin auth ---------------- */

function tokenOf(req) {
    const h = req.headers;
    if (h['x-emby-token']) return String(h['x-emby-token']);
    const auth = String(h.authorization || h['x-emby-authorization'] || '');
    const m = auth.match(/Token="?([^",\s]+)"?/i);
    return m ? m[1] : '';
}

// Jellyfin 10.11+ ignores the legacy X-Emby-Token header by default; use the current scheme
const jellyfinAuth = token => ({
    Authorization: `MediaBrowser Client="Freitas+ Bridge", Device="freitas-bridge", DeviceId="freitas-bridge", Version="1.0", Token="${token}"`
});

const users = new Map();
async function authenticate(req) {
    const token = tokenOf(req);
    if (!token) throw new HttpError(401, 'Faça login no Freitas+.');
    const hit = users.get(token);
    if (hit && hit.exp > Date.now()) return hit.user;
    let me;
    try {
        me = await fetchJson(`${config.jellyfin}/Users/Me`, { headers: jellyfinAuth(token) }, 10000);
    } catch (err) {
        if (err.status === 401 || err.status === 403) throw new HttpError(401, 'Sessão do Jellyfin inválida.');
        // Jellyfin answers 503 to addresses it considers remote when remote access is off;
        // a container on Docker's bridge network looks remote (172.x)
        if (err.status === 503) throw new HttpError(502, 'O Jellyfin recusou a ponte como acesso remoto (503). Coloque o freitas-bridge na rede "host" do CasaOS.');
        throw new HttpError(502, 'Não consegui falar com o Jellyfin: ' + err.message);
    }
    const user = {
        id: me.Id,
        name: me.Name,
        token,
        isAdmin: !!me.Policy?.IsAdministrator
    };
    users.set(token, { user, exp: Date.now() + 5 * 60000 });
    return user;
}

export function canDownload(user) {
    const rule = config.allowDownload.toLowerCase();
    if (rule === 'all') return true;
    if (rule === 'admins' || rule === '') return user.isAdmin;
    return user.isAdmin || rule.split(',').map(s => s.trim()).includes(String(user.name).toLowerCase());
}

/* ---------------- TMDB ---------------- */

function tmdb(path, params = {}, ttlMs = 6 * 3600000) {
    if (!config.tmdbKey) throw new HttpError(503, 'Configure TMDB_API_KEY na ponte.');
    const bearer = config.tmdbKey.startsWith('eyJ');
    const url = new URL(config.tmdbBase + path);
    const q = { language: config.language, ...params };
    if (!bearer) q.api_key = config.tmdbKey;
    for (const [k, v] of Object.entries(q)) if (v != null && v !== '') url.searchParams.set(k, String(v));
    const headers = bearer ? { Authorization: `Bearer ${config.tmdbKey}` } : {};
    return cached('tmdb:' + url.toString(), ttlMs, () => fetchJson(url.toString(), { headers }));
}

export function mapTmdbItem(r, forcedType) {
    const type = forcedType || (r.media_type === 'tv' ? 'tv' : 'movie');
    return {
        type,
        tmdbId: r.id,
        title: r.title || r.name || r.original_title || r.original_name || '',
        originalTitle: r.original_title || r.original_name || '',
        year: year(r.release_date || r.first_air_date),
        date: r.release_date || r.first_air_date || '',
        poster: r.poster_path ? IMG + 'w342' + r.poster_path : '',
        backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : '',
        overview: r.overview || '',
        rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : undefined,
        genreIds: r.genre_ids || [],
        originalLanguage: r.original_language || ''
    };
}

const tmdbLimit = limiter(8);

/*
 * Where a movie can be had. Trackers only have a movie once it is out digitally (or on disc),
 * so movies still only in theaters, or not released yet, are kept out of the regular rows
 * and shown only in "No cinema" / "Futuros lançamentos".
 */
export async function movieAvailability(tmdbId, releaseDate) {
    const now = Date.now();
    const rel = releaseDate ? Date.parse(releaseDate) : NaN;
    if (rel && now - rel > 240 * DAY) return { availability: 'digital' };
    return cached('avail:' + tmdbId, 12 * 3600000, async () => {
        let body;
        try {
            body = await tmdbLimit(() => tmdb(`/movie/${tmdbId}/release_dates`, {}, 12 * 3600000));
        } catch {
            return { availability: 'digital' }; // unknown: don't hide it
        }
        let firstTheater = 0;
        let nextLocal = 0;
        let nextAny = 0;
        let digitalSoon = 0;
        for (const country of body?.results || []) {
            for (const d of country.release_dates || []) {
                const t = Date.parse(d.release_date);
                if (!t) continue;
                if (d.type >= 4) {
                    // 4 digital, 5 physical, 6 TV
                    if (t <= now) return { availability: 'digital' };
                    digitalSoon = digitalSoon ? Math.min(digitalSoon, t) : t;
                } else if (t <= now) {
                    firstTheater = firstTheater ? Math.min(firstTheater, t) : t;
                } else {
                    nextAny = nextAny ? Math.min(nextAny, t) : t;
                    if (country.iso_3166_1 === config.region) nextLocal = nextLocal ? Math.min(nextLocal, t) : t;
                }
            }
        }
        // old movies often have no digital entry at all; after months in theaters it is out
        if (firstTheater && now - firstTheater > 150 * DAY) return { availability: 'digital' };
        if (firstTheater) return { availability: 'cinema', ...(digitalSoon ? { availableDate: isoDay(digitalSoon) } : {}) };
        const when = nextLocal || nextAny || rel;
        return { availability: 'upcoming', ...(when ? { availableDate: isoDay(when) } : {}) };
    });
}

const recentWindow = () => ({ 'release_date.gte': isoDay(Date.now() - 120 * DAY), 'release_date.lte': isoDay(Date.now()) });

/*
 * only: 'digital' keeps movies that can be downloaded (plus anything in the library),
 *       'cinema' keeps movies only in theaters, 'upcoming' those not released yet.
 */
const SECTIONS = [
    { id: 'new-digital', title: 'Chegaram para baixar', type: 'movie', path: '/discover/movie', pages: 2, only: 'digital', params: () => ({ sort_by: 'popularity.desc', with_release_type: '4|5', 'vote_count.gte': 15, ...recentWindow() }) },
    { id: 'now-playing', title: 'No cinema', type: 'movie', path: '/movie/now_playing', region: true, pages: 2, only: 'cinema' },
    { id: 'upcoming', title: 'Futuros lançamentos', type: 'movie', path: '/movie/upcoming', region: true, pages: 2, only: 'upcoming' }
];

/* ---------------- streaming services (rows of the Filmes / Séries / Animes tabs) ---------------- */

// Matched by name in TMDB's list for the region; the ids are a fallback.
const PROVIDERS = [
    { key: 'netflix', name: 'Netflix', match: /^netflix$/i, id: 8 },
    { key: 'prime', name: 'Prime Video', match: /^amazon prime video$/i, id: 119 },
    { key: 'disney', name: 'Disney+', match: /^disney\s*(\+|plus)$/i, id: 337 },
    { key: 'max', name: 'Max', match: /^(hbo )?max$/i, id: 1899 },
    // "Apple TV" alone is the store (buy / rent); the subscription is "Apple TV Plus" (350)
    { key: 'apple', name: 'Apple TV+', match: /^apple tv(\+| plus)$/i, id: 350 },
    { key: 'paramount', name: 'Paramount+', match: /^paramount\s*(\+|plus)$/i, id: 531 },
    { key: 'globoplay', name: 'Globoplay', match: /^globoplay$/i, id: 307 },
    { key: 'crunchyroll', name: 'Crunchyroll', match: /^crunchyroll$/i, id: 283 }
];

const STREAMING_SETS = {
    movie: [ 'netflix', 'prime', 'disney', 'max', 'apple', 'paramount', 'globoplay' ],
    tv: [ 'netflix', 'prime', 'disney', 'max', 'apple', 'paramount', 'globoplay' ],
    anime: [ 'crunchyroll', 'netflix', 'prime' ]
};

async function providerIds(mediaType) {
    const list = await tmdb(`/watch/providers/${mediaType}`, { watch_region: config.region }, 24 * 3600000)
        .then(b => b?.results || [])
        .catch(() => []);
    const out = new Map();
    for (const p of PROVIDERS) {
        const hit = list.find(x => p.match.test(String(x.provider_name || '').trim()));
        out.set(p.key, {
            key: p.key,
            id: hit?.provider_id || p.id,
            name: p.name,
            logo: hit?.logo_path ? IMG + 'w92' + hit.logo_path : ''
        });
    }
    return out;
}

const isAnime = r => r.original_language === 'ja' && (r.genre_ids || []).includes(16);

async function providerRow(kind, provider, recent) {
    const mediaType = kind === 'movie' ? 'movie' : 'tv';
    const params = {
        with_watch_providers: provider.id,
        watch_region: config.region,
        with_watch_monetization_types: 'flatrate',
        sort_by: 'popularity.desc',
        ...(kind === 'anime' ? { with_genres: 16, with_original_language: 'ja' } : {})
    };
    if (recent) {
        const from = isoDay(Date.now() - 365 * DAY);
        const to = isoDay(Date.now());
        if (mediaType === 'movie') Object.assign(params, { 'primary_release_date.gte': from, 'primary_release_date.lte': to });
        else Object.assign(params, { 'first_air_date.gte': from, 'first_air_date.lte': to });
    } else {
        params['vote_count.gte'] = mediaType === 'movie' ? 50 : 20;
    }
    const pages = await Promise.all([ 1, 2 ].map(page => tmdbLimit(() => tmdb(`/discover/${mediaType}`, { ...params, page }, 6 * 3600000)).catch(() => null)));
    const seen = new Set();
    const items = [];
    for (const body of pages) {
        for (const r of body?.results || []) {
            if (!r.poster_path || seen.has(r.id)) continue;
            if (kind === 'tv' && isAnime(r)) continue; // animes have their own tab
            seen.add(r.id);
            items.push(mapTmdbItem(r, mediaType));
        }
    }
    return items.slice(0, 20);
}

/** Popular and recent titles of each streaming service, for one tab. */
async function streaming(user, kind) {
    const mediaType = kind === 'movie' ? 'movie' : 'tv';
    const ids = await providerIds(mediaType);
    const ctx = await stateContext(user);
    const providers = await Promise.all(STREAMING_SETS[kind].map(async key => {
        const p = ids.get(key);
        const [ popular, recent ] = await Promise.all([ providerRow(kind, p, false), providerRow(kind, p, true) ]);
        // titles on a streaming service are out digitally: no release-date lookups needed
        const known = it => ({ ...it, onStreaming: true });
        const [ pop, rec ] = await Promise.all([ decorate(user, popular.map(known), ctx), decorate(user, recent.map(known), ctx) ]);
        return { key: p.key, id: p.id, name: p.name, logo: p.logo, popular: pop, recent: rec };
    }));
    return { kind, providers: providers.filter(p => p.popular.length || p.recent.length) };
}


/* ---------------- Streamings tab (sections of each service) ---------------- */

export const STREAMINGS_SERVICES = PROVIDERS.map(p => p.key);

const FIXED_SECTIONS = [
    { id: 'trending', title: 'Em alta hoje' },
    { id: 'new', title: 'Lançamentos' },
    { id: 'popular', title: 'Mais populares' }
];
const genreSections = list => list.map(([ id, title ]) => ({ id: `g${id}`, title }));
const GENRE_SECTIONS = {
    movie: genreSections([
        [ 28, 'Ação' ], [ 35, 'Comédia' ], [ 27, 'Terror' ], [ 878, 'Ficção científica' ],
        [ 18, 'Drama' ], [ 10749, 'Romance' ], [ 16, 'Animação' ], [ 99, 'Documentário' ]
    ]),
    tv: genreSections([
        [ 10759, 'Ação e aventura' ], [ 35, 'Comédia' ], [ 18, 'Drama' ], [ 80, 'Crime' ],
        [ 10765, 'Ficção científica e fantasia' ], [ 9648, 'Mistério' ], [ 16, 'Animação' ], [ 99, 'Documentário' ]
    ])
};

/** The rows of one service, in display order. Crunchyroll is all anime, so it has no genre rows. */
export function streamingSections(service, kind) {
    return service === 'crunchyroll' ? [ ...FIXED_SECTIONS ] : [ ...FIXED_SECTIONS, ...GENRE_SECTIONS[kind] ];
}

/**
 * TMDB discover params of a section. The section sets which titles qualify; `sort` (the grid's
 * "Ordenar") only changes their order and the vote minimum that order needs.
 */
export function sectionParams(service, kind, section, sort, providerId, now) {
    if (!streamingSections(service, kind).some(s => s.id === section)) throw new HttpError(404, 'Seção desconhecida');
    const dateField = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
    const params = {
        with_watch_providers: providerId,
        watch_region: config.region,
        with_watch_monetization_types: 'flatrate',
        ...(service === 'crunchyroll' ? { with_genres: 16, with_original_language: 'ja' } : {})
    };
    if (section.startsWith('g')) params.with_genres = Number(section.slice(1));
    // no vote minimum on "trending": a premiere has hardly any votes on its first days
    if (section === 'trending') params[`${dateField}.gte`] = isoDay(now - (kind === 'movie' ? 180 : 90) * DAY);
    const order = sort || (section === 'trending' || section === 'new' ? section : 'popular');
    if (section === 'trending' || section === 'new' || order === 'new') params[`${dateField}.lte`] = isoDay(now);

    if (order === 'new') Object.assign(params, { sort_by: `${dateField}.desc`, 'vote_count.gte': 5 });
    else if (order === 'rating') Object.assign(params, { sort_by: 'vote_average.desc', 'vote_count.gte': kind === 'movie' ? 200 : 100 });
    else if (order === 'trending') params.sort_by = 'popularity.desc';
    else Object.assign(params, { sort_by: 'popularity.desc', 'vote_count.gte': kind === 'movie' ? 50 : 20 });
    return params;
}


/*
 * The tab is served from a snapshot: page 1 of every section of every service, rebuilt once a
 * day, kept in memory and copied to a file so it can be served right after a restart.
 */

const STREAMINGS_LABELS = { max: 'HBO Max' }; // the older rows keep calling it "Max"
const STREAMINGS_KINDS = [ 'movie', 'tv' ];
const STREAMINGS_SORTS = [ 'trending', 'new', 'rating' ];
const STREAMINGS_MAX_PAGE = 25;
const STREAMINGS_REFRESH_HOUR = 4;
const STREAMINGS_UNAVAILABLE = 'Não deu para buscar no TMDB agora.';

/**
 * One page of a section, straight from TMDB. Page 1 feeds the daily snapshot, so it must not
 * come from a day-old cache entry; the following pages can be kept for a day.
 */
export async function fetchStreamingsPage(service, kind, section, sort, page) {
    const provider = (await providerIds(kind)).get(service);
    const params = { ...sectionParams(service, kind, section, sort, provider.id, Date.now()), page };
    const ttl = page === 1 ? 10 * 60000 : DAY;
    const body = await tmdbLimit(() => tmdb(`/discover/${kind}`, params, ttl));
    const seen = new Set();
    const items = [];
    for (const r of body?.results || []) {
        if (!r.poster_path || seen.has(r.id)) continue;
        if (kind === 'tv' && service !== 'crunchyroll' && isAnime(r)) continue;
        seen.add(r.id);
        items.push(mapTmdbItem(r, kind));
    }
    return { items, totalPages: Math.min(body?.total_pages || 0, STREAMINGS_MAX_PAGE) };
}

export function createStreamingsStore({ file, fetchPage, now }) {
    // homes: "service/kind" -> { sections: { id: { items, totalPages, fetchedAt } } }
    let data = { updatedAt: null, homes: {} };
    let refreshing = null;
    let retrying = null;
    const filling = new Map();
    const failed = new Map(); // "service/kind/section" -> [ service, kind, section ], waiting for a retry
    let chain = Promise.resolve();

    const entryOf = (service, kind, section) => data.homes[`${service}/${kind}`]?.sections[section];

    const save = () => {
        chain = chain.then(async () => {
            const tmp = file + '.tmp';
            await fs.writeFile(tmp, JSON.stringify(data));
            await fs.rename(tmp, file);
        }).catch(err => log(`streamings: não consegui salvar ${file}:`, err.message));
        return chain;
    };

    /** Fetches one section; on failure it keeps what it had and is queued for a retry. */
    const fetchSection = async (service, kind, id) => {
        const key = `${service}/${kind}`;
        try {
            const { items, totalPages } = await fetchPage(service, kind, id, '', 1);
            const home = (data.homes[key] ||= { sections: {} });
            home.sections[id] = { items, totalPages, fetchedAt: new Date(now()).toISOString() };
            failed.delete(`${key}/${id}`);
            return { ok: true };
        } catch (err) {
            failed.set(`${key}/${id}`, [ service, kind, id ]);
            return { ok: false, error: err.message };
        }
    };

    /** Fetches every section of one service × kind. */
    const build = async (service, kind) => {
        const results = await Promise.all(streamingSections(service, kind).map(s => fetchSection(service, kind, s.id)));
        const errors = results.filter(r => !r.ok);
        if (errors.length) log(`streamings: ${service}/${kind} falhou em ${errors.length} seções:`, errors[0].error);
        return results.length - errors.length;
    };

    // as old as the oldest row on show, so rows kept from a failed refresh are not dated as new
    const homeUpdatedAt = (service, kind) => streamingSections(service, kind)
        .map(s => entryOf(service, kind, s.id)?.fetchedAt)
        .filter(Boolean)
        .sort()[0] || null;

    const commit = async () => {
        data.updatedAt = new Date(now()).toISOString();
        await save();
    };

    return {
        get updatedAt() {
            return data.updatedAt;
        },
        load() {
            try {
                const parsed = JSON.parse(readFileSync(file, 'utf8'));
                if (!parsed?.homes || typeof parsed.homes !== 'object') throw new Error('formato inesperado');
                data = { updatedAt: parsed.updatedAt || null, homes: parsed.homes };
            } catch (err) {
                if (err.code !== 'ENOENT') log(`streamings: ignorando ${file}:`, err.message);
            }
        },
        refresh() {
            refreshing ||= (async () => {
                let ok = 0;
                // one home at a time, so the users' own requests are not stuck behind all of them
                for (const service of STREAMINGS_SERVICES) {
                    for (const kind of STREAMINGS_KINDS) ok += await build(service, kind);
                }
                if (ok) await commit();
            })().finally(() => {
                refreshing = null;
            });
            return refreshing;
        },
        /** Fetches again only the sections that failed. */
        retryFailed() {
            if (refreshing) return refreshing;
            retrying ||= (async () => {
                let ok = 0;
                for (const args of [ ...failed.values() ]) ok += (await fetchSection(...args)).ok ? 1 : 0;
                if (ok) await commit();
            })().finally(() => {
                retrying = null;
            });
            return retrying;
        },
        /** True while some section of this service × kind is waiting for a retry. */
        incomplete(service, kind) {
            return [ ...failed.keys() ].some(k => k.startsWith(`${service}/${kind}/`));
        },
        /** Builds one service × kind on demand, for requests that arrive before the snapshot has it. */
        fill(service, kind) {
            const key = `${service}/${kind}`;
            if (!filling.has(key)) {
                filling.set(key, build(service, kind)
                    .then(ok => ok ? save() : undefined)
                    .finally(() => filling.delete(key)));
            }
            return filling.get(key);
        },
        home(service, kind) {
            const sections = streamingSections(service, kind)
                .map(s => ({ ...s, items: entryOf(service, kind, s.id)?.items || [] }))
                .filter(s => s.items.length);
            return { updatedAt: homeUpdatedAt(service, kind), sections };
        },
        async page(service, kind, section, sort, page) {
            const stored = !sort && page === 1 && entryOf(service, kind, section);
            if (stored) return { items: stored.items, page, totalPages: stored.totalPages };
            try {
                const { items, totalPages } = await fetchPage(service, kind, section, sort, page);
                return { items, page, totalPages };
            } catch (err) {
                log(`streamings: ${service}/${kind}/${section} página ${page}:`, err.message);
                throw new HttpError(502, STREAMINGS_UNAVAILABLE);
            }
        }
    };
}

/** The rows of a home; 502 when there is nothing to show because TMDB failed, unlike an empty service. */
export function streamingsHomeResponse(store, service, kind) {
    const home = store.home(service, kind);
    if (!home.sections.length && (!home.updatedAt || store.incomplete(service, kind))) throw new HttpError(502, STREAMINGS_UNAVAILABLE);
    return home;
}

/** Whether the daily refresh should run now (once a day, from 04:00 local). */
export function streamingsRefreshDue(date, lastRunDay, hour = STREAMINGS_REFRESH_HOUR) {
    return date.getHours() >= hour && lastRunDay !== date.toDateString();
}

let streamingsStore;
function getStreamingsStore() {
    if (!streamingsStore) {
        streamingsStore = createStreamingsStore({ file: config.streamingsFile, fetchPage: fetchStreamingsPage, now: Date.now });
        streamingsStore.load();
    }
    return streamingsStore;
}

/**
 * What the timer does: the full refresh at start and once a day; on the other ticks, a retry
 * of whatever failed.
 */
export function createStreamingsTick(store, clock = () => new Date()) {
    let lastRunDay = '';
    let started = false;
    return async () => {
        const date = clock();
        try {
            if (!started || streamingsRefreshDue(date, lastRunDay)) {
                started = true;
                // a start before 04:00 does not count as today's run
                if (date.getHours() >= STREAMINGS_REFRESH_HOUR) lastRunDay = date.toDateString();
                const before = store.updatedAt;
                await store.refresh();
                if (store.updatedAt !== before) log('streamings: catálogo atualizado');
            } else {
                await store.retryFailed();
            }
        } catch (err) {
            log('streamings: atualização falhou:', err.message);
        }
    };
}

export function startStreamings() {
    if (!config.tmdbKey) return;
    const tick = createStreamingsTick(getStreamingsStore());
    tick();
    setInterval(tick, 10 * 60 * 1000);
}

/** A service as the tab shows it: our label and the logo TMDB has for it. */
async function streamingsServices() {
    const [ movie, tv ] = await Promise.all(STREAMINGS_KINDS.map(providerIds));
    return STREAMINGS_SERVICES.map(key => ({
        key,
        name: STREAMINGS_LABELS[key] || tv.get(key).name,
        logo: movie.get(key).logo || tv.get(key).logo
    }));
}

// the library state is added per request; titles on a streaming service are out digitally
const onStreaming = items => items.map(it => ({ ...it, onStreaming: true }));

async function streamingsRoute(user, service, kind, section, query) {
    if (!STREAMINGS_SERVICES.includes(service) || !STREAMINGS_KINDS.includes(kind)) throw new HttpError(404, 'não encontrado');
    const store = getStreamingsStore();

    if (section) {
        if (!streamingSections(service, kind).some(s => s.id === section)) throw new HttpError(404, 'Seção desconhecida');
        const sort = STREAMINGS_SORTS.includes(query.get('sort')) ? query.get('sort') : '';
        const page = Math.min(STREAMINGS_MAX_PAGE, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
        const result = await store.page(service, kind, section, sort, page);
        return { ...result, items: await decorate(user, onStreaming(result.items)) };
    }

    if (!store.home(service, kind).updatedAt) await store.fill(service, kind);
    const home = streamingsHomeResponse(store, service, kind);
    const [ services, ctx ] = await Promise.all([ streamingsServices(), stateContext(user) ]);
    const sections = await Promise.all(home.sections.map(async s => ({ ...s, items: await decorate(user, onStreaming(s.items), ctx) })));
    return { service: services.find(x => x.key === service), kind, updatedAt: home.updatedAt, sections };
}


/* ---------------- Jellyfin library index (what the user already has) ---------------- */

async function libraryIndex(user) {
    return cached('lib:' + user.id, 3 * 60000, async () => {
        const url = new URL(`${config.jellyfin}/Items`);
        url.searchParams.set('userId', user.id);
        url.searchParams.set('Recursive', 'true');
        url.searchParams.set('IncludeItemTypes', 'Movie,Series');
        url.searchParams.set('Fields', 'ProviderIds');
        url.searchParams.set('EnableImages', 'false');
        url.searchParams.set('EnableUserData', 'false');
        const body = await fetchJson(url.toString(), { headers: jellyfinAuth(user.token) }, 20000);
        const map = new Map();
        for (const it of body?.Items || []) {
            const ids = it.ProviderIds || {};
            const tmdbId = ids.Tmdb || ids.TMDB || ids.tmdb;
            if (tmdbId) map.set(`${it.Type === 'Series' ? 'tv' : 'movie'}:${tmdbId}`, it.Id);
        }
        return map;
    });
}

/** Episodes on disk, per Jellyfin series id: Map(season -> Set(episode numbers)). */
async function libraryEpisodes(user) {
    return cached('eps:' + user.id, 3 * 60000, async () => {
        const url = new URL(`${config.jellyfin}/Items`);
        url.searchParams.set('userId', user.id);
        url.searchParams.set('Recursive', 'true');
        url.searchParams.set('IncludeItemTypes', 'Episode');
        url.searchParams.set('IsMissing', 'false');
        url.searchParams.set('EnableImages', 'false');
        url.searchParams.set('EnableUserData', 'false');
        const body = await fetchJson(url.toString(), { headers: jellyfinAuth(user.token) }, 30000);
        const out = new Map();
        for (const ep of body?.Items || []) {
            if (!ep.SeriesId || ep.LocationType === 'Virtual' || ep.IndexNumber == null) continue;
            const season = ep.ParentIndexNumber ?? 1;
            if (!out.has(ep.SeriesId)) out.set(ep.SeriesId, new Map());
            const seasons = out.get(ep.SeriesId);
            if (!seasons.has(season)) seasons.set(season, new Set());
            const last = Math.max(ep.IndexNumber, ep.IndexNumberEnd || 0); // "S01E01-E02" files
            for (let n = ep.IndexNumber; n <= last; n++) seasons.get(season).add(n);
        }
        return out;
    });
}

/**
 * What the user has of a series compared with what has aired (TMDB), per season.
 * A series with one or two episodes on disk is not "in the library" for downloading purposes.
 */
export function seasonProgress(details, owned, now = Date.now()) {
    const last = details.last_episode_to_air;
    const next = details.next_episode_to_air;
    const seasons = (details.seasons || []).filter(x => x.season_number > 0).map(x => {
        const n = x.season_number;
        let aired = 0;
        if (last?.season_number != null) {
            if (n < last.season_number) aired = x.episode_count || 0;
            else if (n === last.season_number) aired = Math.max(last.episode_number || 0, 0);
        } else if (x.air_date && Date.parse(x.air_date) <= now) {
            aired = x.episode_count || 0;
        }
        const have = owned?.get(n) || new Set();
        const missingEpisodes = [];
        for (let e = 1; e <= aired; e++) if (!have.has(e)) missingEpisodes.push(e);
        return {
            number: n,
            name: x.name || `Temporada ${n}`,
            episodes: x.episode_count || 0,
            aired,
            have: aired - missingEpisodes.length,
            owned: have.size,
            missingEpisodes,
            year: year(x.air_date)
        };
    });
    const aired = seasons.reduce((t, x) => t + x.aired, 0);
    const missing = seasons.reduce((t, x) => t + x.missingEpisodes.length, 0);
    return {
        seasons,
        aired,
        have: aired - missing,
        missing,
        ongoing: !!next || /returning|in production/i.test(details.status || ''),
        nextEpisode: next ? { season: next.season_number, episode: next.episode_number, date: next.air_date || '' } : undefined
    };
}

async function tvProgress(user, tmdbId, jellyfinId) {
    const d = await tmdbLimit(() => tmdb(`/tv/${tmdbId}`, {}, 6 * 3600000));
    const owned = jellyfinId ? (await libraryEpisodes(user)).get(jellyfinId) : undefined;
    return seasonProgress(d, owned);
}

/* ---------------- Radarr / Sonarr / Prowlarr / qBittorrent ---------------- */

const arr = (svc, path, init = {}, timeoutMs = 20000) => {
    if (!svc.url || !svc.key) throw new HttpError(503, 'Serviço não configurado na ponte.');
    return fetchJson(svc.url + path, {
        ...init,
        headers: { 'X-Api-Key': svc.key, 'Content-Type': 'application/json', ...(init.headers || {}) }
    }, timeoutMs);
};
const radarr = (path, init, t) => arr(config.radarr, path, init, t);
const sonarr = (path, init, t) => arr(config.sonarr, path, init, t);
const prowlarr = (path, init, t) => arr(config.prowlarr, path, init, t);

let qbitCookie = '';
async function qbitFetch(url, init) {
    try {
        return await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    } catch (err) {
        const why = err.cause?.code || err.name || err.message;
        throw new HttpError(502, `Não consegui falar com o qBittorrent em ${config.qbit.url} (${why}). Confira QBIT_URL na ponte (a porta do WebUI).`);
    }
}

async function qbit(path, form, retry = true) {
    if (!config.qbit.url) throw new HttpError(503, 'Configure QBIT_URL na ponte.');
    if (!qbitCookie) {
        const res = await qbitFetch(`${config.qbit.url}/api/v2/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: config.qbit.url },
            body: new URLSearchParams({ username: config.qbit.user, password: config.qbit.pass })
        });
        const text = await res.text();
        const sid = (res.headers.get('set-cookie') || '').match(/SID=[^;]+/);
        if (!res.ok || !sid || text.trim() !== 'Ok.') throw new HttpError(502, 'Login no qBittorrent falhou: confira QBIT_USER e QBIT_PASS na ponte.');
        qbitCookie = sid[0];
    }
    const res = await qbitFetch(`${config.qbit.url}/api/v2/${path}`, {
        method: form ? 'POST' : 'GET',
        headers: { Cookie: qbitCookie, Referer: config.qbit.url, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        body: form ? new URLSearchParams(form) : undefined
    });
    if (res.status === 403 && retry) {
        qbitCookie = '';
        return qbit(path, form, false);
    }
    if (!res.ok) throw new HttpError(502, `qBittorrent respondeu ${res.status}`);
    const text = await res.text();
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

/* ---------------- download state (library / downloading) ---------------- */

async function movieQueue() {
    if (!config.radarr.url) return new Map();
    return cached('queue:movies', 8000, async () => {
        const out = new Map();
        try {
            const q = await radarr('/api/v3/queue?pageSize=500&includeMovie=true&includeUnknownMovieItems=true');
            for (const r of q?.records || []) {
                const tmdbId = r.movie?.tmdbId;
                if (!tmdbId) continue;
                const size = r.size || 0;
                const left = r.sizeleft ?? size;
                out.set(String(tmdbId), {
                    progress: size ? Math.max(0, Math.min(100, Math.round((1 - left / size) * 1000) / 10)) : 0,
                    status: String(r.trackedDownloadState || r.status || 'downloading').toLowerCase(),
                    timeleft: r.timeleft || '',
                    downloadTitle: r.title || ''
                });
            }
        } catch (err) {
            log('radarr queue', err.message);
        }
        if (config.qbit.url) {
            try {
                const list = await qbit(`torrents/info?category=${encodeURIComponent(config.qbitMovieCategory)}`);
                for (const t of Array.isArray(list) ? list : []) {
                    const m = String(t.tags || '').match(/fp-movie-(\d+)/);
                    if (!m || out.has(m[1])) continue;
                    out.set(m[1], {
                        progress: Math.round((t.progress || 0) * 1000) / 10,
                        status: t.progress >= 1 ? 'importing' : 'downloading',
                        timeleft: '',
                        downloadTitle: safeName(t.name)
                    });
                }
            } catch (err) {
                log('qbit queue', err.message);
            }
        }
        return out;
    });
}

/** Series downloads in progress (Sonarr queue + torrents sent by the bridge), by TMDB id. */
async function tvQueue() {
    if (!config.sonarr.url && !config.qbit.url) return new Map();
    return cached('queue:tv', 8000, async () => {
        const agg = new Map();
        const add = (tmdbId, downloadId, size, left, extra) => {
            const key = String(tmdbId);
            const cur = agg.get(key) || { ids: new Set(), size: 0, left: 0, title: '', timeleft: '', status: 'downloading' };
            if (cur.ids.has(downloadId)) return; // a season pack shows once per episode
            cur.ids.add(downloadId);
            cur.size += size;
            cur.left += left;
            Object.assign(cur, extra);
            agg.set(key, cur);
        };
        if (config.sonarr.url) {
            try {
                const q = await sonarr('/api/v3/queue?pageSize=1000&includeSeries=true&includeUnknownSeriesItems=false');
                for (const r of q?.records || []) {
                    const tmdbId = r.series?.tmdbId;
                    if (!tmdbId) continue;
                    add(tmdbId, r.downloadId || r.id, r.size || 0, r.sizeleft ?? r.size ?? 0, {
                        title: r.title || '',
                        timeleft: r.timeleft || '',
                        status: String(r.trackedDownloadState || r.status || 'downloading').toLowerCase()
                    });
                }
            } catch (err) {
                log('sonarr queue', err.message);
            }
        }
        if (config.qbit.url) {
            try {
                const list = await qbit(`torrents/info?category=${encodeURIComponent(config.qbitTvCategory)}`);
                for (const t of Array.isArray(list) ? list : []) {
                    const m = String(t.tags || '').match(/fp-tv-(\d+)/);
                    if (!m || t.progress >= 1) continue;
                    add(m[1], t.hash || t.name, t.size || 1, (t.size || 1) * (1 - (t.progress || 0)), { title: safeName(t.name) });
                }
            } catch (err) {
                log('qbit tv queue', err.message);
            }
        }
        const out = new Map();
        for (const [k, v] of agg) {
            out.set(k, {
                progress: v.size ? Math.max(0, Math.min(100, Math.round((1 - v.left / v.size) * 1000) / 10)) : 0,
                status: v.status,
                timeleft: v.timeleft,
                downloadTitle: v.ids.size > 1 ? `${v.ids.size} downloads` : v.title
            });
        }
        return out;
    });
}

/** Never echo links (Prowlarr download links carry its API key). */
const safeName = n => (/^(https?|magnet):|apikey=/i.test(String(n || '')) ? '' : String(n || ''));

const progressFields = p => (p ? { have: p.have, aired: p.aired, missing: p.missing, ongoing: p.ongoing } : {});

/**
 * library     everything that is out is on disk
 * partial     series on disk with episodes missing (can still download)
 * downloading something is on its way
 * none        nothing
 * Movies that are not on disk also carry their availability (digital / cinema / upcoming).
 */
async function stateFor(user, ctx, it, full = false) {
    const key = `${it.type}:${it.tmdbId}`;
    const jellyfinId = ctx.lib.get(key);
    if (it.type === 'movie') {
        if (jellyfinId) return { state: 'library', jellyfinId };
        const dl = ctx.movies.get(String(it.tmdbId));
        if (dl) return { state: 'downloading', ...dl };
        if (it.onStreaming) return { state: 'none', availability: 'digital' };
        return { state: 'none', ...(await movieAvailability(it.tmdbId, it.date)) };
    }
    const dl = ctx.tv.get(String(it.tmdbId));
    let prog = null;
    if (jellyfinId || full) prog = await tvProgress(user, it.tmdbId, jellyfinId).catch(() => null);
    const extra = full && prog ? { seasons: prog.seasons, nextEpisode: prog.nextEpisode } : {};
    if (dl) return { state: 'downloading', jellyfinId, ...dl, ...progressFields(prog), ...extra };
    if (!jellyfinId) return { state: 'none', ...progressFields(prog), ...extra };
    const complete = !prog || prog.missing === 0;
    return { state: complete ? 'library' : 'partial', jellyfinId, ...progressFields(prog), ...extra };
}

async function stateContext(user) {
    const [ lib, movies, tv ] = await Promise.all([
        libraryIndex(user).catch(() => new Map()),
        movieQueue().catch(() => new Map()),
        tvQueue().catch(() => new Map())
    ]);
    return { lib, movies, tv };
}

async function decorate(user, items, ctx) {
    const c = ctx || await stateContext(user);
    return Promise.all(items.map(async it => ({ ...it, ...(await stateFor(user, c, it)) })));
}

async function stateOf(user, type, tmdbId) {
    const ctx = await stateContext(user);
    let date;
    if (type === 'movie') date = (await tmdb(`/movie/${tmdbId}`, {}, 24 * 3600000).catch(() => null))?.release_date;
    const st = await stateFor(user, ctx, { type, tmdbId, date }, true);
    if (type === 'tv') st.following = await sonarrFollowing(tmdbId).catch(() => undefined);
    return st;
}

/* ---------------- releases ---------------- */

export function parseResolution(title) {
    const t = String(title || '');
    if (/\b(2160p|4k|uhd)\b/i.test(t)) return 2160;
    if (/\b1080[pi]\b/i.test(t)) return 1080;
    if (/\b720p\b/i.test(t)) return 720;
    if (/\b(480p|576p|dvdrip|sd)\b/i.test(t)) return 480;
    return 0;
}

export function parseSource(title) {
    const t = String(title || '');
    if (/\bremux\b/i.test(t)) return 'REMUX';
    if (/\b(blu-?ray|bdrip|brrip)\b/i.test(t)) return 'Blu-ray';
    if (/\bweb-?dl\b/i.test(t)) return 'WEB-DL';
    if (/\bwebrip\b/i.test(t)) return 'WEBRip';
    if (/\bhdtv\b/i.test(t)) return 'HDTV';
    if (/\b(cam|hdcam|ts|telesync)\b/i.test(t)) return 'CAM';
    return '';
}

/** Discount (100 = freeleech) and double upload, from Radarr or Prowlarr flag names. */
export function parseFlags(flags) {
    let free = 0;
    let doubleUp = false;
    for (const f of flags || []) {
        const s = String(f).toLowerCase();
        if (s === 'g_freeleech' || s === 'freeleech' || s === 'neutralleech') free = Math.max(free, 100);
        else if (s === 'g_freeleech75') free = Math.max(free, 75);
        else if (s === 'g_halfleech' || s === 'halfleech') free = Math.max(free, 50);
        else if (s === 'g_freeleech25') free = Math.max(free, 25);
        if (s === 'g_doubleupload' || s === 'doubleupload') doubleUp = true;
    }
    return { freeleech: free, doubleUpload: doubleUp };
}

/** Is this tracker one of the PT-BR ones (PTBR_INDEXERS, default Samaritano)? */
export function isPtbrIndexer(indexer, list = config.ptbrIndexers) {
    const name = String(indexer || '').toLowerCase();
    return !!name && list.some(x => name.includes(x));
}

/**
 * PT-BR only for releases of the PT-BR trackers: "DUAL", "MULTI" or a Portuguese audio
 * track elsewhere is often Portugal's Portuguese, so the name alone does not tell.
 */
export function ptbrOf(title, languages, indexer, list = config.ptbrIndexers) {
    if (!isPtbrIndexer(indexer, list)) return '';
    const t = String(title || '');
    if (/\b(dual|multi)\b/i.test(t)) return 'dual';
    if (/\b(dublado|nacional|br-?dub)\b/i.test(t)) return 'dublado';
    return 'pt';
}

/** Streaming service tags as release groups write them, next to WEB-DL / WEBRip. */
const SERVICES = {
    ATVP: 'Apple TV+', APTV: 'Apple TV+', iT: 'iTunes', NF: 'Netflix', AMZN: 'Prime Video',
    DSNP: 'Disney+', MAX: 'Max', HMAX: 'Max', HBO: 'HBO', PMTP: 'Paramount+', PCOK: 'Peacock',
    HULU: 'Hulu', GLBP: 'Globoplay', GPLAY: 'Globoplay', CR: 'Crunchyroll', CRAV: 'Crave',
    STAN: 'Stan', SKST: 'SkyShowtime', STZ: 'Starz', MUBI: 'MUBI', SHO: 'Showtime',
    DSCP: 'discovery+', HTSR: 'Hotstar', iP: 'BBC iPlayer', ROKU: 'Roku', VIKI: 'Viki', TUBI: 'Tubi',
    MA: 'Movies Anywhere', VUDU: 'Vudu', BCORE: 'Bravia Core', PMNT: 'Paramount+', AMC: 'AMC+',
    CRKL: 'Crackle', KNPY: 'Kanopy'
};

/** "Apple TV+" for "Silo.S02.2160p.ATVP.WEB-DL…"; empty when the name has none or is not a WEB release. */
export function parseService(title) {
    const tokens = String(title || '').split(/[\s._[\]()+-]+/).filter(Boolean);
    const web = tokens.findIndex(x => /^web(dl|rip)?$/i.test(x));
    if (web < 0) return '';
    for (const d of [ -1, 1, -2, 2, -3, 3 ]) {
        const tok = tokens[web + d];
        // "DTS-HD.MA" is the audio (Master Audio), not Movies Anywhere
        if (tok === 'MA' && /^(hd|dts)$/i.test(tokens[web + d - 1] || '')) continue;
        if (tok && Object.prototype.hasOwnProperty.call(SERVICES, tok)) return SERVICES[tok];
    }
    return '';
}

const cleanIndexer = s => String(s || '').replace(/\s*\((prowlarr)\)\s*$/i, '').trim();

export function recommendScore(r) {
    let s = 0;
    if (r.rejected) s -= 5000;
    if (r.ptbr) s += 1000;
    s += (r.freeleech || 0) * 4;
    if (r.doubleUpload) s += 40;
    s += { 1080: 400, 2160: 250, 720: 150, 480: 0, 0: 50 }[r.resolution] ?? 0;
    s += Math.min(r.seeders || 0, 60) * 6;
    if (r.source === 'CAM') s -= 3000;
    if (r.size > 45 * 1024 ** 3) s -= 200;
    if (!r.seeders) s -= 800;
    return s;
}

// Releases are kept server side; the client only gets an opaque key. Prowlarr download
// links embed the Prowlarr API key, so they must never be sent to the browser.
const releaseStore = new Map();
function storeRelease(rec) {
    const key = 'r' + Math.random().toString(36).slice(2, 12);
    releaseStore.set(key, { ...rec, exp: Date.now() + 45 * 60000 });
    if (releaseStore.size > 5000) {
        for (const [k, v] of releaseStore) if (v.exp < Date.now()) releaseStore.delete(k);
    }
    return key;
}

function publicRelease(r) {
    const { downloadUrl, magnetUrl, guid, exp, ...pub } = r;
    return pub;
}

async function ensureRadarrMovie(tmdbId) {
    const existing = await radarr(`/api/v3/movie?tmdbId=${tmdbId}`);
    if (Array.isArray(existing) && existing[0]) return existing[0];
    const lookup = await radarr(`/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`);
    const roots = await cached('radarr:roots', 60000, () => radarr('/api/v3/rootfolder'));
    const profiles = await cached('radarr:profiles', 60000, () => radarr('/api/v3/qualityprofile'));
    const rootFolderPath = config.radarrRoot || roots?.[0]?.path;
    const profile = profiles?.find(p => p.name.toLowerCase() === config.radarrProfile.toLowerCase()) || profiles?.[0];
    if (!rootFolderPath || !profile) throw new HttpError(503, 'Configure uma pasta raiz e um perfil de qualidade no Radarr.');
    // Not monitored: Radarr must never download on its own; the user picks the release.
    return radarr('/api/v3/movie', {
        method: 'POST',
        body: JSON.stringify({
            ...lookup,
            rootFolderPath,
            qualityProfileId: profile.id,
            monitored: false,
            minimumAvailability: 'released',
            addOptions: { searchForMovie: false, monitor: 'none' }
        })
    });
}

function normalizeRadarr(r, movieId) {
    const flags = parseFlags(r.indexerFlags);
    const langs = (r.languages || []).map(l => l.name).filter(Boolean);
    const rec = {
        kind: 'movie',
        origin: 'radarr',
        movieId,
        guid: r.guid,
        indexerId: r.indexerId,
        indexer: cleanIndexer(r.indexer),
        title: r.title,
        size: r.size || 0,
        seeders: r.seeders ?? 0,
        leechers: r.leechers ?? 0,
        ageDays: r.age ?? 0,
        resolution: r.quality?.quality?.resolution || parseResolution(r.title),
        source: parseSource(r.title) || String(r.quality?.quality?.source || ''),
        quality: r.quality?.quality?.name || '',
        languages: langs,
        ptbr: ptbrOf(r.title, langs, r.indexer),
        service: parseService(r.title),
        ...flags,
        rejected: !!r.rejected && !(r.rejections || []).every(x => /not wanted in profile|not monitored|already meets cutoff|existing file/i.test(x)),
        rejections: r.rejections || [],
        infoUrl: r.infoUrl || '',
        infoHash: (r.infoHash || '').toLowerCase()
    };
    rec.score = recommendScore(rec);
    return rec;
}

function normalizeProwlarr(r, kind = 'movie') {
    const flags = parseFlags(r.indexerFlags);
    const rec = {
        kind,
        origin: 'prowlarr',
        guid: r.guid,
        indexerId: r.indexerId,
        indexer: cleanIndexer(r.indexer),
        title: r.title,
        size: r.size || 0,
        seeders: r.seeders ?? 0,
        leechers: r.leechers ?? 0,
        ageDays: r.age ?? 0,
        resolution: parseResolution(r.title),
        source: parseSource(r.title),
        quality: '',
        languages: [],
        ptbr: ptbrOf(r.title, [], r.indexer),
        service: parseService(r.title),
        ...flags,
        rejected: false,
        rejections: [],
        infoUrl: r.infoUrl || '',
        infoHash: (r.infoHash || '').toLowerCase(),
        downloadUrl: r.downloadUrl || '',
        magnetUrl: r.magnetUrl || ''
    };
    rec.score = recommendScore(rec);
    return rec;
}

const isTorrent = r => r.protocol === 'torrent' || r.protocol === 1 || !r.protocol;

const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A text-search hit must contain the whole movie name and, when it has a year, the right one. */
export function titleMatches(releaseTitle, name, movieYear) {
    const t = ` ${words(releaseTitle)} `;
    // leading articles are often dropped in release names ("Dark Knight Rises")
    const core = words(name).replace(/^(the|a|an|o|os|as|le|la|les|el|los|der|die|das) /, '');
    if (!t.includes(` ${core} `)) return false;
    const years = (t.match(/ (19\d\d|20\d\d) /g) || []).map(Number);
    if (!movieYear || !years.length) return true;
    return years.some(y => Math.abs(y - movieYear) <= 1);
}

/**
 * Series releases start with the series name, then the season/episode or year
 * ("War S01E09", "War.2025.S01"). Containing the name anywhere is not enough:
 * short names ("Guerra", "War") would match "A Guerra do Vietnã", "Chief of War"…
 */
export function tvTitleMatches(releaseTitle, name) {
    const t = words(String(releaseTitle || '').replace(/^\s*(\[[^\]]*\]\s*)+/, ''));
    const full = words(name);
    const core = full.replace(/^(the|a|an|o|os|as|le|la|les|el|los|der|die|das) /, '');
    for (const n of new Set([ full, core ])) {
        if (!n) continue;
        if (t === n) return true;
        if (!t.startsWith(n + ' ')) continue;
        const next = t.slice(n.length + 1).split(' ')[0];
        if (/^(s\d{1,2}(e\d+)*|e\d+|(19|20)\d\d|season|temporada|complete|completa)$/.test(next)) return true;
    }
    return false;
}

const sameRelease = (a, b) => (a.infoHash && a.infoHash === b.infoHash)
    || (a.indexer.toLowerCase() === b.indexer.toLowerCase() && a.title.replace(/\W+/g, '').toLowerCase() === b.title.replace(/\W+/g, '').toLowerCase());

async function movieReleases(tmdbId) {
    const details = await tmdb(`/movie/${tmdbId}`, { language: 'en-US' }, 24 * 3600000).catch(() => null);
    const movie = await ensureRadarrMovie(tmdbId);
    const errors = [];

    const byId = radarr(`/api/v3/release?movieId=${movie.id}`, {}, 120000)
        .then(list => (list || []).map(r => normalizeRadarr(r, movie.id)))
        .catch(err => {
            errors.push('Radarr: ' + err.message);
            return [];
        });

    // Also search by title: some trackers have uploads with missing/wrong IMDb ids.
    // Brazilian trackers often use the Portuguese title, so that one is searched too.
    const clean = n => (n || '').replace(/[:'’]/g, ' ').replace(/\s+/g, ' ').trim();
    const name = clean(details?.title || movie.title);
    const ptDetails = await tmdb(`/movie/${tmdbId}`, { language: 'pt-BR' }, 24 * 3600000).catch(() => null);
    const names = [ ...new Set([ name, clean(ptDetails?.title), clean(details?.original_title) ].filter(Boolean)) ].slice(0, 3);
    const yr = movie.year || year(details?.release_date);
    const searchText = n => prowlarr(`/api/v1/search?query=${encodeURIComponent(`${n} ${yr || ''}`.trim())}&type=search&categories=2000&limit=100`, {}, 120000)
        .then(list => (list || []).filter(isTorrent).map(r => normalizeProwlarr(r)))
        .catch(err => {
            errors.push('Prowlarr: ' + err.message);
            return [];
        });
    const byText = config.prowlarr.url && names.length ?
        Promise.all(names.map(searchText)).then(lists => lists.flat()) :
        Promise.resolve([]);

    const [a, b] = await Promise.all([ byId, byText ]);
    // the text search can bring other movies with similar names ("The Dark Knight" vs "... Rises")
    const extra = [];
    for (const x of b) {
        if (!names.some(n => titleMatches(x.title, n, yr))) continue;
        if (a.some(y => sameRelease(x, y)) || extra.some(y => sameRelease(x, y))) continue;
        extra.push(x);
    }
    const all = [ ...a, ...extra ].sort((x, y) => y.score - x.score);
    return {
        movieId: movie.id,
        releases: all.map(r => ({ key: storeRelease(r), ...publicRelease(r) })),
        errors: [ ...new Set(errors) ]
    };
}

/* ---------------- series (Sonarr) ---------------- */

const pad2 = n => String(n).padStart(2, '0');

/** Season / episodes a release covers, from its name ("S02", "S02E05", "S02E05-E06", "Temporada 2"). */
export function parseEpisodes(title) {
    const t = String(title || '');
    let m = t.match(/\bS(\d{1,2})[ ._-]?E(\d{1,3})(?:[ ._-]?-?[ ._-]?E?(\d{1,3}))?\b/i);
    if (m) {
        const a = Number(m[2]);
        const b = m[3] ? Number(m[3]) : a;
        const eps = [];
        for (let e = a; e <= Math.min(b, a + 40); e++) eps.push(e);
        return { season: Number(m[1]), episodes: eps, fullSeason: false };
    }
    m = t.match(/\bS(\d{1,2})\b(?!E)/i) || t.match(/\b(?:season|temporada)[ ._-]?(\d{1,2})\b/i);
    if (m) return { season: Number(m[1]), episodes: [], fullSeason: true };
    return null;
}

async function sonarrSeriesByTmdb(tmdbId) {
    const ext = await tmdb(`/tv/${tmdbId}/external_ids`, {}, 24 * 3600000);
    const tvdbId = ext?.tvdb_id;
    if (!tvdbId) throw new HttpError(404, 'Essa série não tem ID no TVDB, então o Sonarr não consegue baixá-la.');
    const existing = await sonarr(`/api/v3/series?tvdbId=${tvdbId}`);
    return { tvdbId, series: Array.isArray(existing) ? existing[0] : undefined };
}

async function sonarrFollowing(tmdbId) {
    if (!config.sonarr.url) return undefined;
    return cached('follow:' + tmdbId, 30000, async () => {
        const { series } = await sonarrSeriesByTmdb(tmdbId);
        return !!series?.monitored;
    });
}

// Sonarr loads the episode list in the background after a series is added; searching
// before that finds nothing. Concurrent requests share one setup.
const seriesSetup = new Map();
async function waitForEpisodes(seriesId) {
    if (cache.get('eps-ready:' + seriesId)?.exp > Date.now()) return;
    for (let i = 0; i < 16; i++) {
        const eps = await sonarr(`/api/v3/episode?seriesId=${seriesId}`).catch(() => []);
        if (Array.isArray(eps) && eps.length) {
            cache.set('eps-ready:' + seriesId, { value: true, exp: Date.now() + 3600000 });
            return;
        }
        await new Promise(r => setTimeout(r, 1500));
    }
}

function ensureSonarrSeries(tmdbId) {
    const key = String(tmdbId);
    if (!seriesSetup.has(key)) {
        const job = addSonarrSeries(tmdbId)
            .then(async series => {
                await waitForEpisodes(series.id);
                return series;
            })
            .finally(() => seriesSetup.delete(key));
        seriesSetup.set(key, job);
    }
    return seriesSetup.get(key);
}

/**
 * Sonarr root folder for a new series: the configured anime folder for animes, the
 * configured series folder otherwise. Unconfigured, it goes by the folder names (an
 * "Animes" folder only for animes) and then by Sonarr's first folder.
 */
export function pickSonarrRoot(anime, cfg, roots) {
    if (anime && cfg.sonarrAnimeRoot) return cfg.sonarrAnimeRoot;
    if (cfg.sonarrRoot) return cfg.sonarrRoot;
    const paths = (roots || []).map(r => r.path);
    const isAnimeFolder = p => /anime/i.test(p.split('/').filter(Boolean).pop() || '');
    return paths.find(p => isAnimeFolder(p) === anime) || paths[0];
}

async function addSonarrSeries(tmdbId) {
    const { tvdbId, series } = await sonarrSeriesByTmdb(tmdbId);
    if (series) return series;
    const lookup = await sonarr(`/api/v3/series/lookup?term=${encodeURIComponent('tvdb:' + tvdbId)}`);
    const base = Array.isArray(lookup) ? lookup[0] : undefined;
    if (!base) throw new HttpError(404, 'O Sonarr não encontrou essa série.');
    const roots = await cached('sonarr:roots', 60000, () => sonarr('/api/v3/rootfolder'));
    const profiles = await cached('sonarr:profiles', 60000, () => sonarr('/api/v3/qualityprofile'));
    // Sonarr v3 also needs a language profile (v4 removed it)
    const langs = await cached('sonarr:langs', 60000, () => sonarr('/api/v3/languageprofile').catch(() => null));
    const profile = profiles?.find(x => x.name.toLowerCase() === config.sonarrProfile.toLowerCase()) || profiles?.[0];
    const details = await tmdb(`/tv/${tmdbId}`, {}, 24 * 3600000).catch(() => null);
    const anime = details?.original_language === 'ja' && (details?.genres || []).some(g => g.id === 16);
    const rootFolderPath = pickSonarrRoot(anime, config, roots);
    if (!rootFolderPath || !profile) throw new HttpError(503, 'Configure uma pasta raiz e um perfil de qualidade no Sonarr.');
    // Not monitored: nothing is downloaded unless the user picks it (or turns on "Acompanhar").
    const added = await sonarr('/api/v3/series', {
        method: 'POST',
        body: JSON.stringify({
            ...base,
            rootFolderPath,
            qualityProfileId: profile.id,
            ...(Array.isArray(langs) && langs[0] ? { languageProfileId: langs[0].id } : {}),
            seriesType: anime ? 'anime' : (base.seriesType || 'standard'),
            seasonFolder: true,
            monitored: false,
            seasons: (base.seasons || []).map(x => ({ ...x, monitored: false })),
            addOptions: { monitor: 'none', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
        })
    });
    cache.delete('follow:' + tmdbId);
    return added;
}

/** "Acompanhar": Sonarr downloads new episodes by itself as they air. */
async function setFollowing(tmdbId, on) {
    const series = await ensureSonarrSeries(tmdbId);
    if (on) {
        try {
            await sonarr('/api/v3/seasonpass', {
                method: 'POST',
                body: JSON.stringify({ series: [ { id: series.id, monitored: true } ], monitoringOptions: { monitor: 'future' } })
            });
        } catch {
            // fallback: monitor the series and its last season
            const lastSeason = Math.max(0, ...(series.seasons || []).map(x => x.seasonNumber));
            await sonarr(`/api/v3/series/${series.id}`, {
                method: 'PUT',
                body: JSON.stringify({ ...series, monitored: true, monitorNewItems: 'all', seasons: (series.seasons || []).map(x => ({ ...x, monitored: x.seasonNumber === lastSeason })) })
            });
        }
    } else {
        const fresh = await sonarr(`/api/v3/series/${series.id}`);
        await sonarr(`/api/v3/series/${series.id}`, { method: 'PUT', body: JSON.stringify({ ...fresh, monitored: false }) });
    }
    cache.delete('follow:' + tmdbId);
    log('follow', tmdbId, on);
    return { ok: true, following: on };
}

function normalizeSonarr(r, seriesId) {
    const flags = parseFlags(r.indexerFlags);
    const langs = (r.languages || []).map(l => l.name).filter(Boolean);
    const parsed = parseEpisodes(r.title);
    const episodes = (r.mappedEpisodeNumbers?.length ? r.mappedEpisodeNumbers : r.episodeNumbers) || parsed?.episodes || [];
    const rec = {
        kind: 'tv',
        origin: 'sonarr',
        seriesId,
        // Sonarr tied it to this series (by name or by the search's TVDB id)
        mapped: (r.mappedSeriesId ?? r.seriesId) === seriesId,
        guid: r.guid,
        indexerId: r.indexerId,
        indexer: cleanIndexer(r.indexer),
        title: r.title,
        size: r.size || 0,
        seeders: r.seeders ?? 0,
        leechers: r.leechers ?? 0,
        ageDays: r.age ?? 0,
        resolution: r.quality?.quality?.resolution || parseResolution(r.title),
        source: parseSource(r.title) || String(r.quality?.quality?.source || ''),
        quality: r.quality?.quality?.name || '',
        languages: langs,
        ptbr: ptbrOf(r.title, langs, r.indexer),
        service: parseService(r.title),
        ...flags,
        seasonNumber: r.mappedSeasonNumber ?? r.seasonNumber ?? parsed?.season,
        episodes,
        fullSeason: !!r.fullSeason || (!!parsed?.fullSeason && !episodes.length),
        rejected: !!r.rejected && !(r.rejections || []).every(x => /not wanted in profile|not monitored|already meets cutoff|existing file|is not monitored/i.test(x)),
        rejections: r.rejections || [],
        infoUrl: r.infoUrl || '',
        infoHash: (r.infoHash || '').toLowerCase()
    };
    rec.score = recommendScore(rec) + (rec.fullSeason ? 120 : 0);
    return rec;
}

function tvTextRelease(r, season) {
    const rec = normalizeProwlarr(r, 'tv');
    const parsed = parseEpisodes(r.title);
    if (!parsed || parsed.season !== season) return null;
    rec.seasonNumber = parsed.season;
    rec.episodes = parsed.episodes;
    rec.fullSeason = parsed.fullSeason;
    rec.score += rec.fullSeason ? 120 : 0;
    return rec;
}

async function tvReleases(tmdbId, season) {
    const series = await ensureSonarrSeries(tmdbId);
    const errors = [];
    const byId = sonarr(`/api/v3/release?seriesId=${series.id}&seasonNumber=${season}`, {}, 150000)
        .then(list => (list || []).map(r => normalizeSonarr(r, series.id)).filter(r => r.seasonNumber == null || r.seasonNumber === season))
        .catch(err => {
            errors.push('Sonarr: ' + err.message);
            return [];
        });

    const clean = n => (n || '').replace(/[:'’]/g, ' ').replace(/\s+/g, ' ').trim();
    const [ en, pt ] = await Promise.all([
        tmdb(`/tv/${tmdbId}`, { language: 'en-US' }, 24 * 3600000).catch(() => null),
        tmdb(`/tv/${tmdbId}`, {}, 24 * 3600000).catch(() => null)
    ]);
    const names = [ ...new Set([ clean(en?.name || series.title), clean(pt?.name), clean(en?.original_name) ].filter(Boolean)) ].slice(0, 3);
    const searchText = n => prowlarr(`/api/v1/search?query=${encodeURIComponent(`${n} S${pad2(season)}`)}&type=search&categories=5000&limit=100`, {}, 120000)
        .then(list => (list || []).filter(isTorrent).map(r => tvTextRelease(r, season)).filter(Boolean))
        .catch(err => {
            errors.push('Prowlarr: ' + err.message);
            return [];
        });
    const byText = config.prowlarr.url && names.length ? Promise.all(names.map(searchText)).then(l => l.flat()) : Promise.resolve([]);
    // trackers that index by TMDB id (UNIT3D: Samaritano…) find uploads whatever their name is
    const byTmdb = config.prowlarr.url ?
        prowlarr(`/api/v1/search?query=${encodeURIComponent(`{TmdbId:${tmdbId}}{Season:${season}}`)}&type=tvsearch&categories=5000&limit=100`, {}, 120000)
            // an indexer that cannot search by id may answer with its latest uploads: keep only ours
            .then(list => (list || []).filter(r => isTorrent(r) && (Number(r.tmdbId) === Number(tmdbId) || names.some(n => tvTitleMatches(r.title, n))))
                .map(r => tvTextRelease(r, season)).filter(Boolean))
            .catch(err => {
                errors.push('Prowlarr: ' + err.message);
                return [];
            }) :
        Promise.resolve([]);

    const [ sonarrAll, b, c ] = await Promise.all([ byId, byText, byTmdb ]);
    // indexers that cannot search by id answer Sonarr's text search with other series ("World War II…" for "War")
    const a = sonarrAll.filter(x => x.mapped || names.some(n => tvTitleMatches(x.title, n)));
    const extra = [];
    const add = x => {
        if (a.some(y => sameRelease(x, y)) || extra.some(y => sameRelease(x, y))) return;
        extra.push(x);
    };
    c.forEach(add);
    for (const x of b) {
        if (names.some(n => tvTitleMatches(x.title, n))) add(x);
    }
    const all = [ ...a, ...extra ].sort((x, y) => y.score - x.score);
    return {
        seriesId: series.id,
        season,
        releases: all.map(r => ({ key: storeRelease(r), ...publicRelease(r) })),
        errors: [ ...new Set(errors) ]
    };
}

/**
 * One download per title at a time: refuses while it is downloading, and from the click
 * until the queue shows it (a few minutes), so a second click, another device or a
 * different option cannot put a download on top of the first.
 */
export function createGrabGuard(windowMs = 3 * 60000, now = Date.now) {
    const recent = new Map();
    return {
        check(id, downloading) {
            if (downloading) throw new HttpError(409, 'Esse título já está baixando. Espere terminar para baixar outra opção.');
            const t = recent.get(id);
            if (t != null && now() - t < windowMs) throw new HttpError(409, 'Você acabou de pedir esse download. Ele aparece como "Baixando" em instantes.');
        },
        begin(id) {
            recent.set(id, now());
        },
        fail(id) {
            recent.delete(id);
        }
    };
}

const grabGuard = createGrabGuard();

/** Clear text for a failed send; qBittorrent refuses a torrent it already has with a generic error. */
export function explainGrabError(who, message) {
    const m = String(message || '');
    if (/failed to add torrent|^fails\.?$/i.test(m.trim())) {
        return 'Esse torrent já está no qBittorrent: ele já foi baixado ou está baixando. Veja se o título já está na biblioteca.';
    }
    return `O ${who} não conseguiu enviar para o qBittorrent: ${m}`;
}

async function grabRelease(user, key, tmdbId) {
    const r = releaseStore.get(key);
    if (!r || r.exp < Date.now()) throw new HttpError(410, 'As opções expiraram. Busque de novo.');
    const id = `${r.kind}:${tmdbId}`;
    const st = await stateOf(user, r.kind, tmdbId).catch(() => null);
    grabGuard.check(id, st?.state === 'downloading');
    grabGuard.begin(id);
    try {
        await sendRelease(r, tmdbId);
    } catch (err) {
        grabGuard.fail(id);
        throw err;
    }
    cache.delete('queue:movies');
    cache.delete('queue:tv');
    releaseStore.delete(key);
    log('grab', r.origin, r.indexer, r.title);
    return { ok: true };
}

async function sendRelease(r, tmdbId) {
    if (r.origin === 'sonarr') {
        try {
            await sonarr('/api/v3/release', { method: 'POST', body: JSON.stringify({ guid: r.guid, indexerId: r.indexerId }) }, 60000);
        } catch (err) {
            if (err.status === 404) throw new HttpError(410, 'As opções expiraram no Sonarr. Busque de novo.');
            throw new HttpError(502, explainGrabError('Sonarr', err.message));
        }
    } else if (r.origin === 'radarr') {
        try {
            await radarr('/api/v3/release', {
                method: 'POST',
                body: JSON.stringify({ guid: r.guid, indexerId: r.indexerId, movieId: r.movieId })
            }, 60000);
        } catch (err) {
            if (err.status === 404) throw new HttpError(410, 'As opções expiraram no Radarr. Busque de novo.');
            throw new HttpError(502, explainGrabError('Radarr', err.message));
        }
    } else {
        const source = r.downloadUrl || r.magnetUrl;
        if (!source) throw new HttpError(400, 'Essa opção não tem link de download.');
        const tv = r.kind === 'tv';
        const res = await qbit('torrents/add', {
            urls: source,
            category: tv ? config.qbitTvCategory : config.qbitMovieCategory,
            tags: `freitas,fp-${tv ? 'tv' : 'movie'}-${tmdbId}`
        });
        if (String(res).trim() !== 'Ok.') throw new HttpError(502, explainGrabError('qBittorrent', String(res)));
    }
}

/* ---------------- title details ---------------- */

function pickLogo(images) {
    const logos = images?.logos || [];
    const pick = logos.find(l => l.iso_639_1 === 'pt') || logos.find(l => l.iso_639_1 === 'en') || logos.find(l => !l.iso_639_1);
    return pick ? IMG + 'w500' + pick.file_path : '';
}

function certificationBR(type, d) {
    if (type === 'movie') {
        const br = d.release_dates?.results?.find(r => r.iso_3166_1 === 'BR');
        return br?.release_dates?.map(x => x.certification).find(Boolean) || '';
    }
    return d.content_ratings?.results?.find(r => r.iso_3166_1 === 'BR')?.rating || '';
}

async function titleDetails(user, type, tmdbId) {
    const append = type === 'movie' ? 'external_ids,credits,videos,images,release_dates' : 'external_ids,credits,videos,images,content_ratings';
    const d = await tmdb(`/${type}/${tmdbId}`, { append_to_response: append, include_image_language: 'pt,en,null' }, 24 * 3600000);
    let overview = d.overview;
    if (!overview) {
        const en = await tmdb(`/${type}/${tmdbId}`, { language: 'en-US' }, 24 * 3600000).catch(() => null);
        overview = en?.overview || '';
    }
    const trailer = (d.videos?.results || []).find(v => v.site === 'YouTube' && v.type === 'Trailer');
    const crew = d.credits?.crew || [];
    return {
        ...mapTmdbItem(d, type),
        overview,
        imdbId: d.external_ids?.imdb_id || d.imdb_id || '',
        tvdbId: d.external_ids?.tvdb_id || undefined,
        runtime: d.runtime || d.episode_run_time?.[0] || undefined,
        genres: (d.genres || []).map(g => g.name),
        certification: certificationBR(type, d),
        logo: pickLogo(d.images),
        tagline: d.tagline || '',
        cast: (d.credits?.cast || []).slice(0, 12).map(c => ({ name: c.name, character: c.character, photo: c.profile_path ? IMG + 'w185' + c.profile_path : '' })),
        directors: type === 'movie' ? crew.filter(c => c.job === 'Director').map(c => c.name) : (d.created_by || []).map(c => c.name),
        studios: (d.production_companies || []).slice(0, 2).map(c => c.name),
        seasons: type === 'tv' ? (d.seasons || []).filter(s => s.season_number > 0).map(s => ({ number: s.season_number, name: s.name, episodes: s.episode_count, year: year(s.air_date) })) : undefined,
        trailer: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : '',
        status: d.status || '',
        ...(await stateOf(user, type, tmdbId))
    };
}

/* ---------------- automatic import of downloads stuck on their name ---------------- */

/*
 * Brazilian releases are often named in Portuguese and without the year
 * ("Jogos Vorazes A Esperança - O Final.1080p…"). Radarr / Sonarr then know which title
 * the download belongs to (it is in their queue, tied to the movie / episode) but cannot
 * parse the file name, and wait for a manual import forever. This does that manual
 * import, only for that reason, with the title they already matched.
 */
const STUCK_ON_NAME = /unable to parse|matched to (movie|series) by id|manual import required|unknown (movie|series)/i;
const MIN_VIDEO = 50 * 1024 * 1024; // skip samples, subtitles, nfo…
const importAttempts = new Map();

const queueMessages = r => (r.statusMessages || []).flatMap(m => [ m.title, ...(m.messages || []) ]).join(' | ');

export function stuckOnName(r) {
    return /importpending|importblocked/i.test(r.trackedDownloadState || '')
        && !!r.downloadId
        && STUCK_ON_NAME.test(queueMessages(r));
}

/** Rejections other than "could not parse the name" (samples, not an upgrade…) mean: leave it alone. */
const onlyNameRejections = f => (f.rejections || []).every(x => x.type !== 'permanent' || STUCK_ON_NAME.test(x.reason || ''));

function tryOnce(downloadId) {
    const n = importAttempts.get(downloadId) || 0;
    if (n >= 3) return false;
    importAttempts.set(downloadId, n + 1);
    return true;
}

async function autoImportMovies() {
    const q = await radarr('/api/v3/queue?pageSize=500&includeMovie=true');
    for (const r of q?.records || []) {
        // a movie already in the library is left alone: importing again would replace the file Jellyfin plays
        if (!r.movieId || r.movie?.hasFile || !stuckOnName(r) || !tryOnce(r.downloadId)) continue;
        const items = await radarr(`/api/v3/manualimport?downloadId=${encodeURIComponent(r.downloadId)}&movieId=${r.movieId}&filterExistingFiles=false`);
        const videos = (items || []).filter(f => f.path && (f.size || 0) >= MIN_VIDEO && onlyNameRejections(f));
        if (!videos.length) continue;
        const main = videos.reduce((a, b) => ((b.size || 0) > (a.size || 0) ? b : a));
        await radarr('/api/v3/command', {
            method: 'POST',
            body: JSON.stringify({
                name: 'ManualImport',
                // never move: the torrent keeps seeding and nothing already in the library is touched
                importMode: 'copy',
                files: [ {
                    path: main.path,
                    movieId: r.movieId,
                    quality: main.quality || r.quality,
                    languages: main.languages?.length ? main.languages : (r.languages || []),
                    releaseGroup: main.releaseGroup || '',
                    downloadId: r.downloadId,
                    indexerFlags: main.indexerFlags || 0
                } ]
            })
        });
        importAttempts.set(r.downloadId, 99);
        cache.delete('queue:movies');
        log('importação automática (Radarr):', r.title);
    }
}

let lastQbitImportError = '';

/** Completed torrents the bridge sent to qBittorrent for a series (tag fp-tv-<tmdb>), by hash. */
async function taggedTvDownloads() {
    const out = new Map();
    if (!config.qbit.url) return out;
    const list = await qbit('torrents/info?filter=completed').catch(err => {
        // without qBittorrent the downloads the bridge sent cannot be found: say so (once per error)
        if (lastQbitImportError !== err.message) log('importação automática: qBittorrent indisponível —', err.message);
        lastQbitImportError = err.message;
        return null;
    });
    if (list) lastQbitImportError = '';
    for (const t of list || []) {
        const m = /(?:^|,)\s*fp-tv-(\d+)\s*(?=,|$)/.exec(t.tags || '');
        if (!m || (t.progress ?? 0) < 1 || !t.hash) continue;
        out.set(String(t.hash).toUpperCase(), {
            tmdbId: Number(m[1]),
            path: t.content_path || '',
            completedAt: (t.completion_on || 0) * 1000
        });
    }
    return out;
}

async function sonarrSeriesIdFor(tmdbId) {
    return cached('sonarr-series:' + tmdbId, 10 * 60000, async () => (await sonarrSeriesByTmdb(tmdbId)).series?.id)
        .catch(() => undefined);
}

/** Why Sonarr would not import any of these files (for the log). */
function importRefusal(items) {
    if (!items?.length) return 'o Sonarr não encontrou vídeo nesse caminho';
    const reasons = new Set();
    for (const f of items) {
        for (const r of f.rejections || []) reasons.add(typeof r === 'string' ? r : r.reason);
        if (!f.rejections?.length && !f.episodes?.length) reasons.add('episódio não identificado');
    }
    return [ ...reasons ].filter(Boolean).join('; ') || 'motivo desconhecido';
}

/** Sonarr's ManualImport entries for files it would accept (only name problems, or none). */
async function episodeImportFiles(items, seriesId, downloadId, queueEpisodeIds, fallback) {
    const videos = (items || []).filter(f => f.path && (f.size || 0) >= MIN_VIDEO && onlyNameRejections(f));
    if (!videos.length) return [];
    // what the library already has: importing those again would replace the file Jellyfin plays
    const episodesOfSeries = await sonarr(`/api/v3/episode?seriesId=${seriesId}`) || [];
    const hasFile = new Set(episodesOfSeries.filter(e => e.hasFile).map(e => e.id));
    const files = [];
    for (const f of videos) {
        let ids = (f.episodes || []).map(e => e.id).filter(Boolean);
        if (!ids.length && videos.length === 1) ids = queueEpisodeIds; // one file: the episode(s) Sonarr grabbed it for
        if (!ids.length) {
            // names Sonarr could not read: try "S02E05" in the file name
            const parsed = parseEpisodes(f.path.split('/').pop());
            if (parsed?.episodes.length) {
                ids = episodesOfSeries
                    .filter(e => e.seasonNumber === parsed.season && parsed.episodes.includes(e.episodeNumber))
                    .map(e => e.id);
            }
        }
        // also skip episodes another download already brought in this round (two torrents, same episode)
        if (!ids.length || ids.every(id => hasFile.has(id) || sentEpisodes.has(id))) continue;
        files.push({
            path: f.path,
            seriesId,
            episodeIds: ids,
            quality: f.quality || fallback.quality,
            languages: f.languages?.length ? f.languages : (fallback.languages || []),
            releaseGroup: f.releaseGroup || '',
            downloadId,
            indexerFlags: f.indexerFlags || 0
        });
    }
    return files;
}

const sentEpisodes = new Set();

async function sendEpisodeImport(files, downloadId, title) {
    for (const f of files) f.episodeIds.forEach(id => sentEpisodes.add(id));
    // never move: the torrent keeps seeding and nothing already in the library is touched
    await sonarr('/api/v3/command', { method: 'POST', body: JSON.stringify({ name: 'ManualImport', importMode: 'copy', files }) });
    importAttempts.set(downloadId, 99);
    cache.delete('queue:tv');
    log('importação automática (Sonarr):', title, `${files.length} arquivo(s)`);
}

const SONARR_FIRST = 5 * 60000; // a finished download Sonarr does not list: give it this long before importing by path

async function autoImportEpisodes() {
    const q = await sonarr('/api/v3/queue?pageSize=1000&includeSeries=true&includeEpisode=true');
    const records = q?.records || [];
    // downloads the bridge sent itself: the tag says which series, even when Sonarr cannot tell ("War"…)
    const tagged = await taggedTvDownloads();
    const taggedSeries = async downloadId => {
        const t = tagged.get(String(downloadId || '').toUpperCase());
        return t ? sonarrSeriesIdFor(t.tmdbId) : undefined;
    };

    // a season pack appears once per episode: group by download
    const byDownload = new Map();
    for (const r of records) {
        if (!stuckOnName(r)) continue;
        if (!byDownload.has(r.downloadId)) byDownload.set(r.downloadId, { first: r, episodeIds: [] });
        if (r.episodeId) byDownload.get(r.downloadId).episodeIds.push(r.episodeId);
    }
    for (const [ downloadId, { first: r, episodeIds } ] of byDownload) {
        const seriesId = r.seriesId || await taggedSeries(downloadId);
        if (!seriesId || !tryOnce(downloadId)) continue;
        const items = await sonarr(`/api/v3/manualimport?downloadId=${encodeURIComponent(downloadId)}&seriesId=${seriesId}&filterExistingFiles=false`);
        const files = await episodeImportFiles(items, seriesId, downloadId, episodeIds, r);
        if (files.length) await sendEpisodeImport(files, downloadId, r.title);
        else log('importação automática (Sonarr): não importei', r.title, '—', importRefusal(items));
    }

    // finished downloads Sonarr does not list at all (another category…): import them by path
    const listed = new Set(records.map(r => String(r.downloadId || '').toUpperCase()));
    for (const [ hash, t ] of tagged) {
        if (listed.has(hash) || !t.path || Date.now() - t.completedAt < SONARR_FIRST) continue;
        if (!tryOnce(hash)) continue;
        const seriesId = await sonarrSeriesIdFor(t.tmdbId);
        if (!seriesId) {
            log('importação automática (Sonarr): série TMDB', t.tmdbId, 'não está no Sonarr —', t.path);
            continue;
        }
        const items = await sonarr(`/api/v3/manualimport?folder=${encodeURIComponent(t.path)}&seriesId=${seriesId}&filterExistingFiles=true`);
        // anything already imported comes back rejected ("not an upgrade") and is left alone
        const files = await episodeImportFiles(items, seriesId, hash, [], {});
        if (files.length) await sendEpisodeImport(files, hash, t.path.split('/').pop());
        else if (importAttempts.get(hash) === 1) log('importação automática (Sonarr): não importei', t.path.split('/').pop(), '—', importRefusal(items));
    }
}

function startAutoImport() {
    if (!config.autoImportInterval) return;
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        try {
            if (config.radarr.url) await autoImportMovies().catch(err => log('importação automática (Radarr) falhou:', err.message));
            if (config.sonarr.url) await autoImportEpisodes().catch(err => log('importação automática (Sonarr) falhou:', err.message));
        } finally {
            running = false;
        }
    };
    setTimeout(tick, 5000);
    setInterval(tick, config.autoImportInterval * 1000);
}

/* ---------------- subtitle preparation ---------------- */

/**
 * The first time a file with embedded text subtitles is played, Jellyfin's ffmpeg reads
 * the whole file to extract them. Asking for one subtitle once makes Jellyfin extract and
 * cache all of that file's text subtitles, so the viewer never waits.
 */
export function embeddedTextSubtitle(item) {
    const source = item?.MediaSources?.[0];
    const stream = (source?.MediaStreams || []).find(s => s.Type === 'Subtitle' && s.IsTextSubtitleStream === true && s.IsExternal !== true);
    return stream ? { mediaSourceId: source.Id, index: stream.Index } : null;
}

export function inPrepWindow(date, startHour, endHour) {
    const h = date.getHours();
    return h >= startHour && h < endHour;
}

// Jellyfin sends no response headers until ffmpeg has finished extracting, which can take
// many minutes on a big file. Node's fetch gives up after 300 s of that, so this uses node:http.
const SUBTITLE_REQUEST_TIMEOUT_MS = 45 * 60 * 1000;

function requestSubtitle(item, sub, timeoutMs = SUBTITLE_REQUEST_TIMEOUT_MS) {
    const url = new URL(`${config.jellyfin}/Videos/${encodeURIComponent(item.Id)}/${encodeURIComponent(sub.mediaSourceId)}/Subtitles/${sub.index}/Stream.srt`);
    const lib = url.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
        let timer;
        const req = lib.request(url, { method: 'GET', headers: jellyfinAuth(config.jellyfinKey) }, res => {
            res.resume(); // the SRT text itself is not needed, only the extraction it triggers
            res.on('error', fail);
            res.on('end', () => {
                clearTimeout(timer);
                if (res.statusCode >= 200 && res.statusCode < 300) resolve();
                else reject(new HttpError(res.statusCode, `${res.statusCode}`));
            });
        });
        function fail(err) {
            clearTimeout(timer);
            reject(err);
        }
        timer = setTimeout(() => {
            const err = new HttpError(504, 'tempo esgotado');
            req.destroy();
            reject(err);
        }, timeoutMs);
        req.on('error', fail);
        req.end();
    });
}

export async function prepareSubtitles({ now = () => new Date(), done = new Set(), timeoutMs = SUBTITLE_REQUEST_TIMEOUT_MS } = {}) {
    const result = { prepared: 0, failed: 0, skipped: 0 };
    const headers = jellyfinAuth(config.jellyfinKey);
    const pageSize = 100;
    for (let start = 0; ; start += pageSize) {
        const page = await fetchJson(`${config.jellyfin}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=MediaSources&SortBy=SortName&StartIndex=${start}&Limit=${pageSize}`, { headers }, 60000);
        const items = page?.Items || [];
        for (const item of items) {
            const sub = done.has(item.Id) ? null : embeddedTextSubtitle(item);
            if (!sub) {
                result.skipped++;
                continue;
            }
            if (!inPrepWindow(now(), config.subtitlePrepHour, config.subtitlePrepEndHour)) return result;
            try {
                await requestSubtitle(item, sub, timeoutMs);
                done.add(item.Id);
                result.prepared++;
            } catch (err) {
                result.failed++;
                log('preparação de legendas: falhou em', item.Name || item.Id, '—', err.message, err.cause?.code || err.code || err.cause?.message || '');
            }
        }
        if (!items.length || start + items.length >= (page.TotalRecordCount ?? 0)) return result;
    }
}

export function startSubtitlePrep() {
    if (!config.jellyfinKey) {
        log('preparação de legendas desligada: defina JELLYFIN_API_KEY');
        return;
    }
    let running = false;
    let lastRunDay = '';
    const done = new Set();
    const tick = async () => {
        const now = new Date();
        const today = now.toDateString();
        if (running || lastRunDay === today || !inPrepWindow(now, config.subtitlePrepHour, config.subtitlePrepEndHour)) return;
        running = true;
        try {
            log('preparação de legendas: começando');
            const r = await prepareSubtitles({ done });
            // a run cut short by the end of the window is retried the next night (done items are skipped)
            lastRunDay = today;
            log(`preparação de legendas: prontas=${r.prepared} falhas=${r.failed} ignoradas=${r.skipped}`);
        } catch (err) {
            log('preparação de legendas falhou:', err.message);
        } finally {
            running = false;
        }
    };
    setInterval(tick, 10 * 60 * 1000);
}

/* ---------------- catalog & search ---------------- */

async function sectionItems(s) {
    const params = { ...(s.params ? s.params() : {}), ...(s.region ? { region: config.region } : {}) };
    const pages = await Promise.all(Array.from({ length: s.pages || 1 }, (_, i) => tmdb(s.path, { ...params, page: i + 1 }).catch(err => {
        if (i === 0) throw err;
        return null;
    })));
    const seen = new Set();
    const out = [];
    for (const body of pages) {
        for (const r of body?.results || []) {
            if (!r.poster_path || seen.has(r.id)) continue;
            seen.add(r.id);
            out.push(mapTmdbItem(r, s.type));
        }
    }
    return out;
}

function keepFor(only, it) {
    if (!only || it.type !== 'movie') return true;
    if (only === 'digital') return it.state !== 'none' || it.availability === 'digital';
    return it.state === 'none' && it.availability === only;
}

async function discover(user) {
    const ctx = await stateContext(user);
    const sections = await Promise.all(SECTIONS.map(async s => {
        try {
            const items = await decorate(user, await sectionItems(s), ctx);
            let list = items.filter(it => keepFor(s.only, it));
            if (s.only === 'upcoming') list.sort((a, b) => String(a.availableDate || a.date).localeCompare(String(b.availableDate || b.date)));
            list = list.slice(0, 20);
            return { id: s.id, title: s.title, items: list };
        } catch (err) {
            log('section', s.id, err.message);
            return { id: s.id, title: s.title, items: [], error: err.message };
        }
    }));
    const ok = sections.filter(s => s.items.length);
    if (!ok.length) {
        const why = sections.find(s => s.error)?.error || 'nenhum resultado';
        throw new HttpError(502, `O TMDB não respondeu (${why}). Confira a TMDB_API_KEY e se o servidor acessa api.themoviedb.org.`);
    }
    return { sections: ok };
}

async function byTmdbId(type, id) {
    try {
        const d = await tmdb(`/${type}/${id}`, {}, 24 * 3600000);
        return d?.id ? mapTmdbItem(d, type) : null;
    } catch {
        return null;
    }
}

/**
 * Finds any movie or series, not only what is in the library. Accepts a name, a TMDB id
 * ("550", "tmdb:550", "tv 1399"), a TMDB link or an IMDb id / link ("tt0137523").
 */
export function parseQuery(q) {
    const text = String(q || '').trim().slice(0, 200);
    let m = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
    if (m) return { ids: [ [ m[1].toLowerCase(), Number(m[2]) ] ] };
    m = text.match(/\b(tt\d{5,10})\b/i);
    if (m) return { imdb: m[1].toLowerCase() };
    m = text.match(/^(filme|movie|s[ée]rie|serie|tv|anime)\s*[:#/ ]\s*(\d{1,8})$/i);
    if (m) return { ids: [ [ /^(filme|movie)$/i.test(m[1]) ? 'movie' : 'tv', Number(m[2]) ] ] };
    m = text.match(/^(?:tmdb\s*[:#]?\s*)(\d{1,8})$/i);
    if (m) return { ids: [ [ 'movie', Number(m[1]) ], [ 'tv', Number(m[1]) ] ] };
    // a bare number may be an id or a title ("1917", "300")
    m = text.match(/^\d{1,8}$/);
    if (m) return { ids: [ [ 'movie', Number(text) ], [ 'tv', Number(text) ] ], text };
    return { text };
}

async function search(user, q) {
    const parsed = parseQuery(q);
    const found = [];
    if (parsed.ids) found.push(...(await Promise.all(parsed.ids.map(([ t, id ]) => byTmdbId(t, id)))).filter(Boolean));
    if (parsed.imdb) {
        const r = await tmdb(`/find/${parsed.imdb}`, { external_source: 'imdb_id' }, 24 * 3600000).catch(() => null);
        for (const x of r?.movie_results || []) found.push(mapTmdbItem(x, 'movie'));
        for (const x of r?.tv_results || []) found.push(mapTmdbItem(x, 'tv'));
    }
    if (parsed.text && parsed.text.length >= 2) {
        const pages = await Promise.all([ 1, 2 ].map(page => tmdb('/search/multi', { query: parsed.text, include_adult: false, page }, 3600000).catch(err => {
            if (page === 1) throw err;
            return null;
        })));
        for (const body of pages) {
            for (const r of body?.results || []) {
                if (r.media_type !== 'movie' && r.media_type !== 'tv') continue;
                found.push(mapTmdbItem(r));
            }
        }
    }
    const seen = new Set();
    const unique = found.filter(it => {
        const k = `${it.type}:${it.tmdbId}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    }).slice(0, 40);
    // titles without a poster are usually obscure duplicates; keep them last
    unique.sort((a, b) => Number(!a.poster) - Number(!b.poster));
    return { query: String(q || '').trim(), items: await decorate(user, unique) };
}

/* ---------------- watchlist ---------------- */

const validRef = (type, tmdbId) => (type === 'movie' || type === 'tv') && Number.isInteger(tmdbId) && tmdbId > 0;

/** Per-user watchlist kept in one JSON file: { users: { [userId]: { migrated, items: [{type, tmdbId, addedAt}] } } }. */
export function createWatchlistStore(file) {
    let data = { users: {} };
    let chain = Promise.resolve();
    let loadFailed = false;
    const userOf = id => (data.users[id] ||= { migrated: false, items: [] });
    const find = (u, type, tmdbId) => u.items.find(i => i.type === type && i.tmdbId === tmdbId);
    return {
        async load() {
            let text;
            try {
                text = await fs.readFile(file, 'utf8');
            } catch (err) {
                data = { users: {} };
                if (err.code !== 'ENOENT') {
                    loadFailed = true;
                    log(`watchlist: não consegui ler ${file} (${err.message}); alterações não serão salvas para não apagar o arquivo`);
                }
                return;
            }
            try {
                const parsed = JSON.parse(text);
                if (!parsed || typeof parsed.users !== 'object' || parsed.users === null) throw new Error('formato inesperado');
                const users = {};
                for (const [ id, x ] of Object.entries(parsed.users)) {
                    users[id] = {
                        migrated: !!x?.migrated,
                        items: Array.isArray(x?.items) ? x.items.filter(i => validRef(i?.type, i?.tmdbId)) : []
                    };
                }
                data = { users };
            } catch (err) {
                const bad = `${file}.bad-${Date.now()}`;
                log(`watchlist: arquivo inválido (${err.message}); guardado em ${bad} e começando vazio`);
                await fs.rename(file, bad).catch(e => log(`watchlist: não consegui renomear para ${bad}:`, e.message));
                data = { users: {} };
            }
        },
        entries(userId) {
            const u = data.users[userId];
            return { migrated: !!u?.migrated, items: u ? [ ...u.items ] : [] };
        },
        has(userId, type, tmdbId) {
            const u = data.users[userId];
            return !!u && !!find(u, type, tmdbId);
        },
        add(userId, type, tmdbId, now = new Date()) {
            const u = userOf(userId);
            if (find(u, type, tmdbId)) return false;
            u.items.unshift({ type, tmdbId, addedAt: now.toISOString() });
            return true;
        },
        remove(userId, type, tmdbId) {
            const u = data.users[userId];
            if (!u) return false;
            const i = u.items.findIndex(x => x.type === type && x.tmdbId === tmdbId);
            if (i < 0) return false;
            u.items.splice(i, 1);
            return true;
        },
        importItems(userId, refs, now = new Date()) {
            let added = 0;
            for (const r of refs) {
                if (validRef(r?.type, r?.tmdbId) && this.add(userId, r.type, r.tmdbId, now)) added++;
            }
            return added;
        },
        markMigrated(userId) {
            userOf(userId).migrated = true;
        },
        save() {
            const run = async () => {
                if (loadFailed) throw new HttpError(503, 'Watchlist indisponível: não foi possível ler o arquivo no servidor.');
                const tmp = file + '.tmp';
                const fh = await fs.open(tmp, 'w');
                try {
                    await fh.writeFile(JSON.stringify(data, null, 2));
                    await fh.sync();
                } finally {
                    await fh.close();
                }
                await fs.rename(tmp, file);
            };
            const next = chain.then(run, run);
            chain = next.catch(() => {});
            return next;
        }
    };
}

/** A title leaves the watchlist once it was finished after being added (series: only when complete and not ongoing). */
export function shouldPrune(entry, userData, state) {
    if (userData?.Played !== true || !userData.LastPlayedDate) return false;
    if (!(Date.parse(userData.LastPlayedDate) > Date.parse(entry.addedAt))) return false;
    if (entry.type === 'tv') return state?.state === 'library' && state.ongoing === false;
    return true;
}

export async function assembleWatchlist(entries, { lookup, decorate: decorateItems, userData, lastPlayed }) {
    const found = (await Promise.all(entries.map(async e => {
        try {
            const item = await lookup(e.type, e.tmdbId);
            return item ? { ...item, addedAt: e.addedAt } : null;
        } catch {
            return null;
        }
    }))).filter(Boolean);
    const decorated = await decorateItems(found);
    const ids = [ ...new Set(decorated.map(i => i.jellyfinId).filter(Boolean)) ];
    const data = ids.length ? await userData(ids) : new Map();
    const items = [];
    const prune = [];
    for (const it of decorated) {
        let ud = data.get(it.jellyfinId);
        // Jellyfin leaves LastPlayedDate empty on Series; fall back to the latest played episode.
        if (lastPlayed && it.type === 'tv' && ud?.Played === true && !ud.LastPlayedDate && it.state === 'library' && it.ongoing === false) {
            try {
                const d = await lastPlayed(it.jellyfinId);
                if (d) ud = { ...ud, LastPlayedDate: d };
            } catch (err) {
                log('watchlist: não consegui a última reprodução da série, nada removido:', err.message);
            }
        }
        if (it.jellyfinId && shouldPrune(it, ud, it)) prune.push({ type: it.type, tmdbId: it.tmdbId });
        else items.push(it);
    }
    return { items, prune };
}

const watchlist = createWatchlistStore(config.watchlistFile);

async function jellyfinUserData(user, ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 100) {
        const qs = new URLSearchParams({ Ids: ids.slice(i, i + 100).join(','), userId: user.id, EnableUserData: 'true', EnableImages: 'false' });
        const r = await fetchJson(`${config.jellyfin}/Items?${qs}`, { headers: jellyfinAuth(user.token) }, 15000);
        for (const it of r?.Items || []) out.set(it.Id, it.UserData || {});
    }
    return out;
}

async function jellyfinLastPlayed(user, seriesId) {
    const qs = new URLSearchParams({
        ParentId: seriesId, userId: user.id, Recursive: 'true', IncludeItemTypes: 'Episode', IsPlayed: 'true',
        SortBy: 'DatePlayed', SortOrder: 'Descending', Limit: '1', EnableUserData: 'true', EnableImages: 'false'
    });
    const r = await fetchJson(`${config.jellyfin}/Items?${qs}`, { headers: jellyfinAuth(user.token) }, 15000);
    return r?.Items?.[0]?.UserData?.LastPlayedDate || null;
}

async function getWatchlist(user) {
    const { migrated, items: entries } = watchlist.entries(user.id);
    const ctx = await stateContext(user);
    const { items, prune } = await assembleWatchlist(entries, {
        lookup: (t, id) => tmdbLimit(() => byTmdbId(t, id)),
        lastPlayed: id => jellyfinLastPlayed(user, id),
        decorate: list => decorate(user, list, ctx),
        userData: async ids => {
            try {
                return await jellyfinUserData(user, ids);
            } catch (err) {
                log('watchlist: sem dados de reprodução, nada removido:', err.message);
                return new Map();
            }
        }
    });
    if (prune.length) {
        for (const p of prune) watchlist.remove(user.id, p.type, p.tmdbId);
        await watchlist.save().catch(err => log('watchlist: não consegui salvar:', err.message));
    }
    return { migrated, items };
}

/* ---------------- HTTP ---------------- */

async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
        size += c.length;
        if (size > 64 * 1024) throw new HttpError(413, 'corpo grande demais');
        chunks.push(c);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch {
        throw new HttpError(400, 'JSON inválido');
    }
}

function send(res, status, body, origin) {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': origin || '*',
        'Access-Control-Allow-Headers': 'Authorization, X-Emby-Token, X-Emby-Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
        'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
}

const intId = s => {
    const n = Number(s);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'id inválido');
    return n;
};
const typeOf = s => {
    if (s !== 'movie' && s !== 'tv') throw new HttpError(400, 'tipo inválido');
    return s;
};

async function route(req, url) {
    const p = url.pathname.replace(/\/+$/, '') || '/';
    if (p === '/' || p === '/health') {
        return { ok: true, name: 'freitas-bridge', configured: { tmdb: !!config.tmdbKey, radarr: !!config.radarr.url, sonarr: !!config.sonarr.url, prowlarr: !!config.prowlarr.url, qbittorrent: !!config.qbit.url } };
    }
    const user = await authenticate(req);

    if (p === '/api/me') {
        return { name: user.name, canDownload: canDownload(user), services: { movies: !!config.radarr.url, series: !!config.sonarr.url } };
    }

    if (p === '/api/discover') return discover(user);

    if (p === '/api/search') return search(user, url.searchParams.get('q') || '');

    if (p === '/api/streamings') return { services: await streamingsServices() };

    let m = p.match(/^\/api\/streamings\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/);
    if (m) return streamingsRoute(user, m[1], m[2], m[3], url.searchParams);

    m = p.match(/^\/api\/streaming\/(movie|tv|anime)$/);
    if (m) return streaming(user, m[1]);

    m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)$/);
    if (m) return titleDetails(user, typeOf(m[1]), intId(m[2]));

    m = p.match(/^\/api\/state\/(movie|tv)\/(\d+)$/);
    if (m) return stateOf(user, typeOf(m[1]), intId(m[2]));

    m = p.match(/^\/api\/releases\/movie\/(\d+)$/);
    if (m) {
        if (!canDownload(user)) throw new HttpError(403, 'Seu usuário não pode baixar.');
        return movieReleases(intId(m[1]));
    }

    m = p.match(/^\/api\/releases\/tv\/(\d+)$/);
    if (m) {
        if (!canDownload(user)) throw new HttpError(403, 'Seu usuário não pode baixar.');
        if (!config.sonarr.url) throw new HttpError(503, 'Configure o Sonarr na ponte (SONARR_URL e SONARR_API_KEY).');
        const season = Number(url.searchParams.get('season'));
        if (!Number.isInteger(season) || season < 0) throw new HttpError(400, 'temporada inválida');
        return tvReleases(intId(m[1]), season);
    }

    if (p === '/api/watchlist' && req.method === 'GET') return getWatchlist(user);

    if (p === '/api/watchlist/ids' && req.method === 'GET') {
        return { ids: watchlist.entries(user.id).items.map(i => `${i.type}:${i.tmdbId}`) };
    }

    if (p === '/api/watchlist' && req.method === 'POST') {
        const body = await readBody(req);
        const type = typeOf(body?.type);
        const tmdbId = intId(body?.tmdbId);
        const on = !!body.on;
        if (on) watchlist.add(user.id, type, tmdbId);
        else watchlist.remove(user.id, type, tmdbId);
        await watchlist.save();
        return { on };
    }

    if (p === '/api/watchlist/import' && req.method === 'POST') {
        const body = await readBody(req);
        if (!Array.isArray(body?.items) || body.items.length > 500) throw new HttpError(400, 'lista inválida');
        const added = watchlist.importItems(user.id, body.items);
        watchlist.markMigrated(user.id);
        await watchlist.save();
        return { added };
    }

    if (p === '/api/follow' && req.method === 'POST') {
        if (!canDownload(user)) throw new HttpError(403, 'Seu usuário não pode baixar.');
        if (!config.sonarr.url) throw new HttpError(503, 'Configure o Sonarr na ponte (SONARR_URL e SONARR_API_KEY).');
        const body = await readBody(req);
        return setFollowing(intId(body.tmdbId), !!body.on);
    }

    if (p === '/api/grab' && req.method === 'POST') {
        if (!canDownload(user)) throw new HttpError(403, 'Seu usuário não pode baixar.');
        const body = await readBody(req);
        return grabRelease(user, String(body.key || ''), intId(body.tmdbId));
    }

    throw new HttpError(404, 'não encontrado');
}

export function createServer() {
    return http.createServer(async (req, res) => {
        const origin = req.headers.origin;
        if (req.method === 'OPTIONS') return send(res, 204, {}, origin);
        const url = new URL(req.url, 'http://bridge');
        const started = Date.now();
        try {
            const body = await route(req, url);
            send(res, 200, body, origin);
            let extra = body?.sections ? ` seções=${body.sections.length} títulos=${body.sections.reduce((n, x) => n + x.items.length, 0)}` : '';
            if (body?.query !== undefined) extra = ` busca="${body.query}" resultados=${body.items.length}`;
            if (url.pathname !== '/health') log(req.method, url.pathname, 200, `${Date.now() - started}ms${extra}`);
        } catch (err) {
            const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
            log(req.method, url.pathname, status, `${Date.now() - started}ms`, err.message);
            send(res, status, { error: err.message || 'erro' }, origin);
        }
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
    if (!config.jellyfin) {
        console.error('Defina JELLYFIN_URL (ex.: http://192.168.1.250:8097)');
        process.exit(1);
    }
    await watchlist.load();
    createServer().listen(config.port, () => {
        log(`freitas-bridge na porta ${config.port}`, JSON.stringify({
            tmdb: !!config.tmdbKey, radarr: !!config.radarr.url, sonarr: !!config.sonarr.url, prowlarr: !!config.prowlarr.url, qbittorrent: !!config.qbit.url, allowDownload: config.allowDownload, legendas: !!config.jellyfinKey
        }));
    });
    startAutoImport();
    startSubtitlePrep();
    startStreamings();
}
