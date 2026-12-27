import { describe, expect, it } from 'vitest';

import {
    SERVICES, emptyMessage, errorState, navLibraries, needsBridgeHelp, parseStreamingsQuery, streamingsHref, updatedLabel, activeSort, gridTitle
} from './streamings';

const parse = (query: string) => parseStreamingsQuery(new URLSearchParams(query));
const parseHref = (href: string) => parse(href.slice(href.indexOf('?') + 1));
const pad = (n: number) => String(n).padStart(2, '0');
/** the label shows local time, so the expected value is formatted the same way */
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

describe('SERVICES', () => {
    it('lists the services in the order of the service bar', () => {
        expect(SERVICES.map(s => [ s.key, s.label ])).toEqual([
            [ 'netflix', 'Netflix' ],
            [ 'prime', 'Prime Video' ],
            [ 'disney', 'Disney+' ],
            [ 'max', 'HBO Max' ],
            [ 'apple', 'Apple TV+' ],
            [ 'paramount', 'Paramount+' ],
            [ 'globoplay', 'Globoplay' ],
            [ 'crunchyroll', 'Crunchyroll' ]
        ]);
    });
});

describe('parseStreamingsQuery', () => {
    it('reads service, kind, section and sort', () => {
        expect(parse('s=max&k=movie&ver=g27&sort=rating'))
            .toEqual({ service: 'max', kind: 'movie', section: 'g27', sort: 'rating' });
    });

    it('falls back to Netflix series for invalid values', () => {
        expect(parse('s=foo&k=bar&sort=x'))
            .toEqual({ service: 'netflix', kind: 'tv', section: undefined, sort: '' });
    });

    it('uses the defaults for an empty query', () => {
        expect(parse('')).toEqual({ service: 'netflix', kind: 'tv', section: undefined, sort: '' });
    });

    it('accepts every named section', () => {
        expect([ 'trending', 'new', 'popular', 'g10759' ].map(id => parse(`ver=${id}`).section))
            .toEqual([ 'trending', 'new', 'popular', 'g10759' ]);
    });

    it('drops a section the bridge does not have', () => {
        expect([ 'x', 'g', 'g27/..', 'newer' ].map(id => parse(`ver=${encodeURIComponent(id)}`).section))
            .toEqual([ undefined, undefined, undefined, undefined ]);
    });
});

describe('streamingsHref', () => {
    it('links to the rows of a service', () => {
        expect(streamingsHref({ service: 'max', kind: 'movie' })).toBe('#/streamings?s=max&k=movie');
    });

    it('links to the grid of a section', () => {
        expect(streamingsHref({ service: 'apple', kind: 'tv', section: 'g18', sort: 'new' }))
            .toBe('#/streamings?s=apple&k=tv&ver=g18&sort=new');
    });

    it('round-trips through parseStreamingsQuery', () => {
        const queries = [
            { service: 'prime', kind: 'tv' as const, section: undefined, sort: '' as const },
            { service: 'disney', kind: 'movie' as const, section: 'popular', sort: '' as const },
            { service: 'globoplay', kind: 'tv' as const, section: 'trending', sort: 'trending' as const }
        ];
        expect(queries.map(q => parseHref(streamingsHref(q)))).toEqual(queries);
    });
});

describe('navLibraries', () => {
    const films = { Name: 'Filmes', CollectionType: 'movies' };
    const animes = (CollectionType?: string | null) => ({ Name: 'Animes', CollectionType });

    it('drops an anime library that Início lists (movies or series)', () => {
        expect(navLibraries([ films, animes('tvshows') ], true)).toEqual([ films ]);
        expect(navLibraries([ films, animes('movies') ], true)).toEqual([ films ]);
    });

    it('keeps the tab of an anime library that Início does not list', () => {
        const views = [ { Name: 'Animes' }, animes(null), animes('mixed'), animes('homevideos') ];
        expect(navLibraries(views, true)).toEqual(views);
    });

    it('keeps every library without the bridge', () => {
        const views = [ films, animes('tvshows') ];
        expect(navLibraries(views, false)).toEqual(views);
    });

    it('keeps libraries without a name', () => {
        const views = [ { Name: null, CollectionType: 'tvshows' }, {} ];
        expect(navLibraries(views, true)).toEqual(views);
    });
});

describe('updatedLabel', () => {
    it('says "hoje" for an update of the same day', () => {
        const at = new Date(2026, 11, 26, 4, 0);
        expect(updatedLabel(at.toISOString(), new Date(2026, 11, 26, 15, 0)))
            .toBe(`Atualizado hoje às ${time(at)}`);
    });

    it('shows day and month for an older update', () => {
        const at = new Date(2026, 11, 25, 4, 5);
        expect(updatedLabel(at.toISOString(), new Date(2026, 11, 26, 0, 10)))
            .toBe(`Atualizado em 25/12 às ${time(at)}`);
    });

    it('does not say "hoje" for the same day of another year', () => {
        const at = new Date(2025, 11, 26, 4, 0);
        expect(updatedLabel(at.toISOString(), new Date(2026, 11, 26, 15, 0)))
            .toBe(`Atualizado em 26/12 às ${time(at)}`);
    });

    it('is empty without a valid date', () => {
        expect(updatedLabel(null, new Date())).toBe('');
        expect(updatedLabel('not a date', new Date())).toBe('');
    });
});

describe('emptyMessage', () => {
    it('names the service that has nothing', () => {
        expect(emptyMessage('Crunchyroll')).toBe('Nada aqui em Crunchyroll agora.');
    });
});

describe('errorState', () => {
    it('offers to try again when the catalog cannot be loaded', () => {
        expect(errorState(new Error('TMDB fora do ar')))
            .toEqual({ message: 'Não deu para carregar agora.', retry: 'Tentar de novo' });
    });
});

describe('needsBridgeHelp', () => {
    it('explains the bridge setup when it cannot be reached or is outdated', () => {
        expect([ { code: 0 }, { code: 404 } ].map(needsBridgeHelp)).toEqual([ true, true ]);
    });

    it('does not blame the bridge for other failures', () => {
        expect([ { code: 502 }, new Error('x'), null ].map(needsBridgeHelp)).toEqual([ false, false, false ]);
    });
});

describe('gridTitle', () => {
    it('uses the title of the section as the bridge sent it', () => {
        expect(gridTitle('g18', [{ id: 'g18', title: 'Drama' }])).toBe('Drama');
    });

    it('names the fixed sections from their id while the rows are not loaded', () => {
        expect([ 'trending', 'new', 'popular' ].map(id => gridTitle(id))).toEqual([ 'Em alta hoje', 'Lançamentos', 'Mais populares' ]);
    });

    it('names a genre section from its id', () => {
        expect(gridTitle('g10759', [])).toBe('Ação e aventura');
    });

    it('has a generic name for a genre it does not know', () => {
        expect(gridTitle('g1')).toBe('Todos os títulos');
    });
});

describe('activeSort', () => {
    it('lights the sort chosen in the URL', () => {
        expect(activeSort('new', 'rating')).toBe('rating');
    });

    it('lights "Lançamento" on the new releases section', () => {
        expect(activeSort('new', '')).toBe('new');
    });

    it('lights "Em alta" on the sections ordered by popularity', () => {
        expect([ 'trending', 'popular', 'g35' ].map(id => activeSort(id, ''))).toEqual([ 'trending', 'trending', 'trending' ]);
    });
});
