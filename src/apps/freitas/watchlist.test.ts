import { describe, expect, it } from 'vitest';

import { migrationRefs, splitWatchlist, tmdbRefOf, watchlistKey } from './watchlist';

describe('watchlistKey', () => {
    it('joins type and tmdb id', () => {
        expect(watchlistKey('tv', 5)).toBe('tv:5');
    });
});

describe('tmdbRefOf', () => {
    it('reads movies and series', () => {
        expect(tmdbRefOf({ Type: 'Movie', ProviderIds: { Tmdb: '550' } })).toEqual({ type: 'movie', tmdbId: 550 });
        expect(tmdbRefOf({ Type: 'Series', ProviderIds: { TMDB: '1399' } })).toEqual({ type: 'tv', tmdbId: 1399 });
    });
    it('rejects other types and bad ids', () => {
        expect(tmdbRefOf({ Type: 'Episode', ProviderIds: { Tmdb: '9' } })).toBeUndefined();
        expect(tmdbRefOf({ Type: 'Movie', ProviderIds: {} })).toBeUndefined();
        expect(tmdbRefOf({ Type: 'Movie', ProviderIds: { Tmdb: 'abc' } })).toBeUndefined();
    });
});

describe('migrationRefs', () => {
    it('skips played, dedupes and keeps order', () => {
        const items = [
            { Type: 'Movie', ProviderIds: { Tmdb: '550' }, UserData: { Played: true } },
            { Type: 'Movie', ProviderIds: { Tmdb: '551' } },
            { Type: 'Series', ProviderIds: { Tmdb: '1399' } },
            { Type: 'Movie', ProviderIds: { Tmdb: '551' } }
        ] as any[];
        expect(migrationRefs(items)).toEqual([
            { type: 'movie', tmdbId: 551 },
            { type: 'tv', tmdbId: 1399 }
        ]);
    });
});

describe('splitWatchlist', () => {
    it('separates ready from not yet downloaded', () => {
        const { ready, notYet } = splitWatchlist([
            { tmdbId: 1, jellyfinId: 'J' },
            { tmdbId: 2 }
        ] as any[]);
        expect(ready.map(i => i.tmdbId)).toEqual([ 1 ]);
        expect(notYet.map(i => i.tmdbId)).toEqual([ 2 ]);
    });
});
