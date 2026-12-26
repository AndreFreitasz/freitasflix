import type { Api } from '@jellyfin/sdk';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useApi } from 'hooks/useApi';
import { currentSettings as userSettings } from 'scripts/settings/userSettings';

import { clearStarted, isStarting, markStarted } from './downloadStart';
import type { StreamingsSort } from './streamings';

/*
 * Client for freitas-bridge (bridge/freitas-bridge.mjs): the server-side helper that
 * talks to TMDB / Radarr / Prowlarr / qBittorrent so their API keys never reach the
 * browser or the TV. Requests are authenticated with the user's Jellyfin token.
 *
 * Its address defaults to the Jellyfin host on port 8099 (works at home and through
 * Tailscale alike) and can be changed at #/notas.
 */

export const BRIDGE_URL_SETTING = 'freitas-bridge-url';
export const DEFAULT_BRIDGE_PORT = 8099;

export function defaultBridgeUrl(api?: Api): string {
    try {
        const base = new URL(api?.basePath || window.location.href);
        return `${base.protocol}//${base.hostname}:${DEFAULT_BRIDGE_PORT}`;
    } catch {
        return '';
    }
}

export function getBridgeOverride(): string {
    try {
        return (userSettings.get(BRIDGE_URL_SETTING) || '').trim();
    } catch {
        return '';
    }
}

function stripSlashes(url: string) {
    let out = url.trim();
    while (out.endsWith('/')) out = out.slice(0, -1);
    return out;
}

export function setBridgeOverride(url: string) {
    userSettings.set(BRIDGE_URL_SETTING, stripSlashes(url), true);
}

export const bridgeUrl = (api?: Api) => stripSlashes(getBridgeOverride() || defaultBridgeUrl(api));

/*
 * The HTTP status is kept as `code`, not `status`: Jellyfin's global query handler
 * treats any error with status 401 as an expired Jellyfin session and silently blanks
 * the data, which would hide the bridge's own messages.
 */
export class BridgeError extends Error {
    code: number;
    constructor(code: number, message: string) {
        super(message);
        this.code = code;
    }
}

export async function bridgeFetch<T>(api: Api, path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
        res = await fetch(bridgeUrl(api) + path, {
            ...init,
            signal,
            headers: {
                'X-Emby-Token': api.accessToken,
                ...(init.body ? { 'Content-Type': 'application/json' } : {}),
                ...(init.headers || {})
            }
        });
    } catch (err) {
        if (signal?.aborted) throw err;
        throw new BridgeError(0, 'Não consegui falar com a ponte do Freitas+.');
    }
    let body: unknown = null;
    try {
        body = await res.json();
    } catch {
        // empty / not json
    }
    if (!res.ok) {
        let msg = (body as { error?: string } | null)?.error || `Erro ${res.status}`;
        // an older bridge does not know newer endpoints
        if (res.status === 404 && msg === 'não encontrado') msg = 'A ponte do Freitas+ está desatualizada: atualize o freitas-bridge no servidor (sudo sh freitas-update.sh).';
        throw new BridgeError(res.status, msg);
    }
    return body as T;
}

/* ---------- types (mirror the bridge responses) ---------- */

export type MediaKind = 'movie' | 'tv';
export type CatalogState = 'library' | 'partial' | 'downloading' | 'none';
export type Availability = 'digital' | 'cinema' | 'upcoming';

export interface CatalogItem {
    type: MediaKind
    tmdbId: number
    title: string
    originalTitle: string
    year?: number
    poster: string
    backdrop: string
    overview: string
    rating?: number
    originalLanguage: string
    date?: string
    state: CatalogState
    jellyfinId?: string
    progress?: number
    /** movies not on disk: whether trackers can have it yet */
    availability?: Availability
    availableDate?: string
    /** series: aired episodes, how many are on disk, how many are missing */
    aired?: number
    have?: number
    missing?: number
    ongoing?: boolean
}

export type WatchlistItem = CatalogItem & { addedAt: string };

export interface SeasonProgress {
    number: number
    name: string
    episodes: number
    aired: number
    have: number
    owned: number
    missingEpisodes: number[]
    year?: number
}

export interface CatalogSection {
    id: string
    title: string
    items: CatalogItem[]
}

export interface StateInfo {
    state: CatalogState
    jellyfinId?: string
    progress?: number
    status?: string
    timeleft?: string
    downloadTitle?: string
    availability?: Availability
    availableDate?: string
    aired?: number
    have?: number
    missing?: number
    ongoing?: boolean
    seasons?: SeasonProgress[]
    nextEpisode?: { season: number, episode: number, date: string }
    following?: boolean
}

export interface CatalogTitle extends CatalogItem, StateInfo {
    imdbId: string
    tvdbId?: number
    runtime?: number
    genres: string[]
    certification: string
    logo: string
    tagline: string
    cast: { name: string, character: string, photo: string }[]
    directors: string[]
    studios: string[]
    trailer: string
    status: string
}

export interface Release {
    key: string
    origin: 'radarr' | 'sonarr' | 'prowlarr'
    indexer: string
    title: string
    size: number
    seeders: number
    leechers: number
    ageDays: number
    resolution: number
    source: string
    quality: string
    languages: string[]
    ptbr: '' | 'dual' | 'dublado' | 'pt'
    /** streaming service named in the release; absent from older bridges */
    service?: string
    freeleech: number
    doubleUpload: boolean
    rejected: boolean
    rejections: string[]
    infoUrl: string
    score: number
    /** series */
    seasonNumber?: number
    episodes?: number[]
    fullSeason?: boolean
}

export interface ReleasesResponse {
    movieId?: number
    seriesId?: number
    season?: number
    releases: Release[]
    errors: string[]
}

export type StreamingKind = 'movie' | 'tv' | 'anime';

export interface StreamingProvider {
    key: string
    id: number
    name: string
    logo: string
    popular: CatalogItem[]
    recent: CatalogItem[]
}

/* Streamings tab */

export interface StreamingService {
    key: string
    name: string
    logo: string
}

export interface StreamingSection {
    id: string
    title: string
    items: CatalogItem[]
}

/* ---------- hooks ---------- */

function useBridgeCtx() {
    const { api, user } = useApi();
    return { api, userId: user?.Id, enabled: !!api && !!user?.Id };
}

export function useBridgeMe() {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'me', bridgeUrl(api) ],
        queryFn: ({ signal }) => bridgeFetch<{ name: string, canDownload: boolean, services: { movies: boolean, series: boolean } }>(api!, '/api/me', {}, signal),
        enabled,
        retry: false,
        staleTime: 5 * 60 * 1000
    });
}

export function useDiscover() {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'discover' ],
        queryFn: ({ signal }) => bridgeFetch<{ sections: CatalogSection[] }>(api!, '/api/discover', {}, signal),
        enabled,
        retry: 1,
        staleTime: 5 * 60 * 1000
    });
}

export function useCatalogTitle(type?: MediaKind, tmdbId?: number) {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'title', type, tmdbId ],
        queryFn: ({ signal }) => bridgeFetch<CatalogTitle>(api!, `/api/title/${type}/${tmdbId}`, {}, signal),
        enabled: enabled && !!type && !!tmdbId,
        retry: 1,
        staleTime: 10 * 60 * 1000
    });
}

/** Library / download state; polled while a download is running. */
/** `fast`: right after "Baixar", poll every 3 s so the progress line shows up as soon as the queue has it. */
export function useCatalogState(type?: MediaKind, tmdbId?: number, initial?: StateInfo, fast = false) {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'state', type, tmdbId ],
        queryFn: ({ signal }) => bridgeFetch<StateInfo>(api!, `/api/state/${type}/${tmdbId}`, {}, signal),
        enabled: enabled && !!type && !!tmdbId,
        initialData: initial,
        refetchInterval: q => {
            if (fast) return 3000;
            return q.state.data?.state === 'downloading' ? 10000 : false;
        },
        staleTime: 2000
    });
}

/** Download options from the user's trackers; started on demand (it can take a minute). */
export function useReleases(type: MediaKind, tmdbId: number | undefined, season: number | undefined, enabled: boolean) {
    const { api, userId, enabled: ready } = useBridgeCtx();
    const path = type === 'tv' ? `/api/releases/tv/${tmdbId}?season=${season}` : `/api/releases/movie/${tmdbId}`;
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'releases', type, tmdbId, type === 'tv' ? season : 0 ],
        queryFn: ({ signal }) => bridgeFetch<ReleasesResponse>(api!, path, {}, signal),
        enabled: ready && enabled && !!tmdbId && (type === 'movie' || season != null),
        retry: false,
        staleTime: 10 * 60 * 1000,
        gcTime: 30 * 60 * 1000
    });
}

export function useGrab(type: MediaKind, tmdbId?: number) {
    const { api, userId } = useBridgeCtx();
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (key: string) => bridgeFetch<{ ok: boolean }>(api!, '/api/grab', {
            method: 'POST',
            body: JSON.stringify({ key, tmdbId })
        }),
        onSuccess: () => {
            if (tmdbId) {
                markStarted(sessionStorage, type, tmdbId);
                qc.setQueryData([ 'freitas', 'dl-start', type, tmdbId ], true);
            }
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'state' ] });
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'discover' ] });
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'streamings' ] });
            qc.removeQueries({ queryKey: [ 'freitas', 'bridge', userId, 'releases', type, tmdbId ] });
        }
    });
}

/**
 * True from the moment a download was sent until the queue shows it (see downloadStart.ts);
 * cleared as soon as the title shows as downloading.
 */
export function useDownloadStarting(type: MediaKind, tmdbId: number | undefined, state?: string) {
    const qc = useQueryClient();
    const key = [ 'freitas', 'dl-start', type, tmdbId ];
    const { data } = useQuery({
        queryKey: key,
        queryFn: () => !!tmdbId && isStarting(sessionStorage, type, tmdbId),
        enabled: !!tmdbId,
        staleTime: 0,
        refetchInterval: q => (q.state.data ? 15000 : false)
    });
    const starting = !!data;
    useEffect(() => {
        if (starting && tmdbId && state === 'downloading') {
            clearStarted(sessionStorage, type, tmdbId);
            qc.setQueryData([ 'freitas', 'dl-start', type, tmdbId ], false);
        }
    }, [ starting, state, type, tmdbId, qc ]);
    return starting;
}

/** "Acompanhar": Sonarr downloads each new episode as it airs. */
export function useFollow(tmdbId?: number) {
    const { api, userId } = useBridgeCtx();
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (on: boolean) => bridgeFetch<{ ok: boolean, following: boolean }>(api!, '/api/follow', {
            method: 'POST',
            body: JSON.stringify({ tmdbId, on })
        }),
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'state', 'tv', tmdbId ] });
        }
    });
}

/** Popular and recent titles of each streaming service, for a library tab. */
export function useStreaming(kind: StreamingKind | undefined) {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'streaming', kind ],
        queryFn: ({ signal }) => bridgeFetch<{ kind: StreamingKind, providers: StreamingProvider[] }>(api!, `/api/streaming/${kind}`, {}, signal),
        enabled: enabled && !!kind,
        retry: 1,
        staleTime: 30 * 60 * 1000
    });
}

/** The services of the Streamings tab, with their logos. */
export function useStreamingServices() {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'streamings', 'services' ],
        queryFn: ({ signal }) => bridgeFetch<{ services: StreamingService[] }>(api!, '/api/streamings', {}, signal),
        enabled,
        retry: 1,
        staleTime: 30 * 60 * 1000
    });
}

/** Rows of one service: the bridge's daily snapshot. */
export function useStreamingHome(service: string, kind: MediaKind) {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'streamings', service, kind ],
        queryFn: ({ signal }) => bridgeFetch<{ service: StreamingService, kind: MediaKind, updatedAt: string | null, sections: StreamingSection[] }>(
            api!, `/api/streamings/${service}/${kind}`, {}, signal),
        enabled,
        retry: 1,
        staleTime: 30 * 60 * 1000
    });
}

/** "Ver tudo" of one section, loaded page by page; idle without a section. */
export function useStreamingGrid(service: string, kind: MediaKind, section: string | undefined, sort: StreamingsSort) {
    const { api, userId, enabled } = useBridgeCtx();
    return useInfiniteQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'streamings', service, kind, section, sort ],
        queryFn: ({ pageParam, signal }) => bridgeFetch<{ items: CatalogItem[], page: number, totalPages: number }>(
            api!, `/api/streamings/${service}/${kind}/${section}?page=${pageParam}${sort ? `&sort=${sort}` : ''}`, {}, signal),
        initialPageParam: 1,
        getNextPageParam: last => (last.page < last.totalPages ? last.page + 1 : undefined),
        enabled: enabled && !!section,
        retry: 1,
        staleTime: 30 * 60 * 1000,
        // "Voltar" from a title finds the loaded pages, and the card, still there
        gcTime: 60 * 60 * 1000
    });
}

/** Search the whole catalog (name, TMDB id or link, IMDb id). */
export function useCatalogSearch(query: string) {
    const { api, userId, enabled } = useBridgeCtx();
    const q = query.trim();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'search', q.toLowerCase() ],
        queryFn: ({ signal }) => bridgeFetch<{ query: string, items: CatalogItem[] }>(api!, `/api/search?q=${encodeURIComponent(q)}`, {}, signal),
        enabled: enabled && q.length >= 2,
        retry: false,
        staleTime: 5 * 60 * 1000,
        placeholderData: prev => prev
    });
}

/* ---------- watchlist ---------- */

export function useWatchlist() {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'watchlist' ],
        queryFn: ({ signal }) => bridgeFetch<{ migrated: boolean, items: WatchlistItem[] }>(api!, '/api/watchlist', {}, signal),
        enabled,
        retry: 1,
        staleTime: 30 * 1000
    });
}

/** Keys ("movie:<tmdbId>" / "tv:<tmdbId>") of everything on the Watchlist. */
export function useWatchlistIds() {
    const { api, userId, enabled } = useBridgeCtx();
    return useQuery({
        queryKey: [ 'freitas', 'bridge', userId, 'watchlist-ids' ],
        queryFn: async ({ signal }) => (await bridgeFetch<{ ids: string[] }>(api!, '/api/watchlist/ids', {}, signal)).ids,
        enabled,
        retry: 1,
        staleTime: 60 * 1000
    });
}

export function useToggleWatchlist() {
    const { api, userId } = useBridgeCtx();
    const qc = useQueryClient();
    const idsKey = [ 'freitas', 'bridge', userId, 'watchlist-ids' ];
    return useMutation({
        mutationFn: (v: { type: MediaKind, tmdbId: number, on: boolean }) => bridgeFetch<{ on: boolean }>(api!, '/api/watchlist', {
            method: 'POST',
            body: JSON.stringify(v)
        }),
        onMutate: async v => {
            await qc.cancelQueries({ queryKey: idsKey });
            const previous = qc.getQueryData<string[]>(idsKey);
            const key = `${v.type}:${v.tmdbId}`;
            const rest = (previous || []).filter(id => id !== key);
            qc.setQueryData<string[]>(idsKey, v.on ? [ ...rest, key ] : rest);
            return { previous };
        },
        onError: (_err, _v, ctx) => {
            if (ctx?.previous) qc.setQueryData(idsKey, ctx.previous);
        },
        onSettled: () => {
            void qc.invalidateQueries({ queryKey: idsKey });
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'watchlist' ] });
        }
    });
}

/** One-time copy of Minha lista + favorites into the bridge Watchlist. */
export function useImportWatchlist() {
    const { api, userId } = useBridgeCtx();
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (items: { type: MediaKind, tmdbId: number }[]) => bridgeFetch<{ added: number }>(api!, '/api/watchlist/import', {
            method: 'POST',
            body: JSON.stringify({ items })
        }),
        onSettled: () => {
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'watchlist-ids' ] });
            void qc.invalidateQueries({ queryKey: [ 'freitas', 'bridge', userId, 'watchlist' ] });
        }
    });
}

/* ---------- formatting ---------- */

export function formatBytes(n: number): string {
    if (!n) return '';
    const gb = n / 1024 ** 3;
    if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 1 : 2).replace('.', ',')} GB`;
    return `${Math.round(n / 1024 ** 2)} MB`;
}

export function formatAge(days: number): string {
    if (days <= 0) return 'hoje';
    if (days === 1) return 'ontem';
    if (days < 30) return `${days} dias`;
    if (days < 365) {
        const m = Math.max(1, Math.round(days / 30));
        return m === 1 ? '1 mês' : `${m} meses`;
    }
    const y = Math.round(days / 365);
    return y === 1 ? '1 ano' : `${y} anos`;
}

export function resolutionLabel(r: number): string {
    if (r >= 2160) return '4K';
    if (r >= 1080) return '1080p';
    if (r >= 720) return '720p';
    if (r > 0) return 'SD';
    return '';
}

export function freeleechLabel(r: Release): string {
    if (r.freeleech >= 100) return 'FL';
    if (r.freeleech > 0) return `FL ${r.freeleech}%`;
    return '';
}

/** "T2 completa", "E05", "E05–E07" */
export function episodesLabel(r: Release): string {
    if (r.fullSeason) return r.seasonNumber != null ? `T${r.seasonNumber} completa` : 'Temporada completa';
    const eps = r.episodes || [];
    if (!eps.length) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return eps.length === 1 ? `E${pad(eps[0])}` : `E${pad(eps[0])}–E${pad(eps[eps.length - 1])}`;
}

const MONTHS = [ 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez' ];
/** "12 nov" (or "12 nov 2027" when not this year) */
export function shortDate(iso?: string): string {
    if (!iso) return '';
    const [ y, m, d ] = iso.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return '';
    return `${d} ${MONTHS[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
}

export { ptbrLabel, serviceTag } from './releaseTags';
