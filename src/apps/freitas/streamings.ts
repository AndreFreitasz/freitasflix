/*
 * Pure helpers of the Streamings tab: the service list, its URLs and labels.
 * The catalog itself comes from the bridge (see bridge.ts).
 */

export type StreamingsKind = 'movie' | 'tv';
/** Sort chosen in the grid; '' keeps the order of the section. */
export type StreamingsSort = '' | 'trending' | 'new' | 'rating';

export interface StreamingsQuery {
    service: string
    kind: StreamingsKind
    /** set on the grid ("Ver tudo"), absent on the rows */
    section?: string
    sort: StreamingsSort
}

/** Same keys and order as the bridge, so the service bar renders before it answers. */
export const SERVICES: { key: string, label: string }[] = [
    { key: 'netflix', label: 'Netflix' },
    { key: 'prime', label: 'Prime Video' },
    { key: 'disney', label: 'Disney+' },
    { key: 'max', label: 'HBO Max' },
    { key: 'apple', label: 'Apple TV+' },
    { key: 'paramount', label: 'Paramount+' },
    { key: 'globoplay', label: 'Globoplay' },
    { key: 'crunchyroll', label: 'Crunchyroll' }
];

const SECTION = /^(trending|new|popular|g\d+)$/;

export function parseStreamingsQuery(params: URLSearchParams): StreamingsQuery {
    const service = params.get('s');
    const section = params.get('ver') || '';
    const sort = params.get('sort');
    return {
        service: SERVICES.find(s => s.key === service)?.key || 'netflix',
        kind: params.get('k') === 'movie' ? 'movie' : 'tv',
        section: SECTION.test(section) ? section : undefined,
        sort: sort === 'trending' || sort === 'new' || sort === 'rating' ? sort : ''
    };
}

export function streamingsHref(q: { service: string, kind: StreamingsKind, section?: string, sort?: StreamingsSort }): string {
    const params = new URLSearchParams({ s: q.service, k: q.kind });
    if (q.section) params.set('ver', q.section);
    if (q.sort) params.set('sort', q.sort);
    return `#/streamings?${params.toString()}`;
}

/** Library tabs of the header: with the bridge, the Streamings tab takes the place of the anime one. */
export function navLibraries<T extends { Name?: string | null }>(views: T[], hasBridge: boolean): T[] {
    return hasBridge ? views.filter(view => !/anime/i.test(view.Name || '')) : views;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** When the bridge last rebuilt the catalog, in the device's local time. */
export function updatedLabel(iso: string | null, now: Date): string {
    const at = iso ? new Date(iso) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    if (at.toDateString() === now.toDateString()) return `Atualizado hoje às ${time}`;
    return `Atualizado em ${pad(at.getDate())}/${pad(at.getMonth() + 1)} às ${time}`;
}

export function emptyMessage(label: string): string {
    return `Nada aqui em ${label} agora.`;
}

/** What the page says when the catalog of a service cannot be loaded. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- every failure reads the same today
export function errorState(_err: unknown): { message: string, retry: string } {
    return { message: 'Não deu para carregar agora.', retry: 'Tentar de novo' };
}

/** The bridge is unreachable (code 0) or outdated (404): worth explaining how to set it up. */
export function needsBridgeHelp(err: unknown): boolean {
    const code = (err as { code?: number } | null)?.code;
    return code === 0 || code === 404;
}
