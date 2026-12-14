import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models/base-item-dto';

import type { MediaKind, WatchlistItem } from './bridge';

export interface TmdbRef {
    type: MediaKind
    tmdbId: number
}

export function watchlistKey(type: MediaKind, tmdbId: number): string {
    return `${type}:${tmdbId}`;
}

/** TMDB reference of a Jellyfin Movie/Series; undefined for anything else or a bad id. */
export function tmdbRefOf(item: { Type?: string | null, ProviderIds?: Record<string, string | null> | null }): TmdbRef | undefined {
    const type: MediaKind | undefined = item.Type === 'Movie' ? 'movie' : item.Type === 'Series' ? 'tv' : undefined;
    if (!type) return undefined;
    const ids = item.ProviderIds || {};
    const raw = ids.Tmdb ?? ids.TMDB ?? ids.tmdb;
    if (!raw || !/^\d+$/.test(String(raw).trim())) return undefined;
    const tmdbId = Number(raw);
    return Number.isSafeInteger(tmdbId) && tmdbId > 0 ? { type, tmdbId } : undefined;
}

/** Refs to copy into the Watchlist: unplayed Movie/Series, deduped, in order. */
export function migrationRefs(items: BaseItemDto[]): TmdbRef[] {
    const seen = new Set<string>();
    const out: TmdbRef[] = [];
    for (const item of items) {
        if (item.UserData?.Played) continue;
        const ref = tmdbRefOf(item);
        if (!ref) continue;
        const key = watchlistKey(ref.type, ref.tmdbId);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(ref);
    }
    return out;
}

export function splitWatchlist(items: WatchlistItem[]): { ready: WatchlistItem[], notYet: WatchlistItem[] } {
    const ready: WatchlistItem[] = [];
    const notYet: WatchlistItem[] = [];
    for (const item of items) (item.jellyfinId ? ready : notYet).push(item);
    return { ready, notYet };
}
