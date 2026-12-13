/** Subtitle stream fields the preference logic reads (subset of Jellyfin's MediaStream). */
export interface SubtitleStreamLike {
    Type?: string | null;
    Index?: number | null;
    IsExternal?: boolean | null;
    Language?: string | null;
    IsForced?: boolean | null;
    IsHearingImpaired?: boolean | null;
}

const PORTUGUESE = new Set(['pt', 'pt-br', 'pt-pt', 'por', 'pob', 'ptb']);
const BRAZILIAN = new Set(['pt-br', 'pob', 'ptb']);

/** True for the Portuguese language codes Jellyfin and subtitle providers use. */
export function isPortuguese(language?: string | null): boolean {
    return !!language && PORTUGUESE.has(language.toLowerCase());
}

/** Index of the best external Portuguese subtitle: full, then not hearing-impaired, then pt-BR, then lowest index. */
export function preferredExternalSubtitle(streams?: SubtitleStreamLike[] | null): number | undefined {
    const candidates = (streams ?? []).filter(s =>
        s.Type === 'Subtitle' && s.IsExternal === true && typeof s.Index === 'number' && isPortuguese(s.Language));
    if (!candidates.length) return undefined;

    const rank = (s: SubtitleStreamLike) => [
        s.IsForced ? 1 : 0,
        s.IsHearingImpaired ? 1 : 0,
        BRAZILIAN.has((s.Language ?? '').toLowerCase()) ? 0 : 1,
        s.Index as number
    ];
    candidates.sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        for (let i = 0; i < ra.length; i++) {
            if (ra[i] !== rb[i]) return ra[i] - rb[i];
        }
        return 0;
    });
    return candidates[0].Index as number;
}

/** Subtitle index to play: explicit choice, remembered off, external Portuguese, remembered index, else undefined (server decides). */
export function resolveSubtitleIndex(
    explicit: number | null | undefined,
    remembered: number | null | undefined,
    streams?: SubtitleStreamLike[] | null
): number | undefined {
    if (explicit != null) return explicit;
    if (remembered === -1) return -1;
    return preferredExternalSubtitle(streams) ?? remembered ?? undefined;
}
