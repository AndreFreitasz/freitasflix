/**
 * Tags of a download option ("Baixar" panel). PT-BR comes only from the PT-BR trackers
 * (the bridge decides: Samaritano by default), never from "DUAL" in another tracker's
 * name, which is often Portugal's Portuguese.
 */
export interface TaggedRelease {
    ptbr?: '' | 'dual' | 'dublado' | 'pt'
    /** streaming service named in the release ("Apple TV+", "Netflix"…) */
    service?: string
}

export function ptbrLabel(r: TaggedRelease): string {
    switch (r.ptbr) {
        case 'dual': return 'PT-BR · DUAL';
        case 'dublado': return 'PT-BR · Dublado';
        case 'pt': return 'PT-BR';
        default: return '';
    }
}

export function serviceTag(r: TaggedRelease): string {
    return r.service || '';
}
