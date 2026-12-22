/**
 * From "Baixar" until the download shows up in the queue (Radarr/Sonarr → qBittorrent
 * takes a few seconds to a minute), the page showed nothing and the option could be
 * picked again, on top of the first. The click is remembered per title for a few
 * minutes (sessionStorage, so it survives leaving and coming back) and the download
 * button stays locked, first "Iniciando download…", then with the progress.
 */
export const START_WINDOW_MS = 3 * 60000;

interface KeyStore {
    getItem: (k: string) => string | null
    setItem: (k: string, v: string) => void
    removeItem: (k: string) => void
}

const keyOf = (type: string, tmdbId: number) => `fp-dl-start:${type}:${tmdbId}`;

export function markStarted(store: KeyStore, type: string, tmdbId: number, now = Date.now()): void {
    try {
        store.setItem(keyOf(type, tmdbId), String(now));
    } catch { /* private mode: the server still refuses a second download */ }
}

export function isStarting(store: KeyStore, type: string, tmdbId: number, now = Date.now()): boolean {
    try {
        const t = Number(store.getItem(keyOf(type, tmdbId)));
        return t > 0 && now - t < START_WINDOW_MS;
    } catch {
        return false;
    }
}

export function clearStarted(store: KeyStore, type: string, tmdbId: number): void {
    try {
        store.removeItem(keyOf(type, tmdbId));
    } catch { /* ignore */ }
}

export interface DownloadButtonState {
    locked: boolean
    label?: string
}

export function downloadButton(st: { state: string, progress?: number }, starting: boolean): DownloadButtonState {
    if (st.state === 'downloading') {
        return { locked: true, label: st.progress != null ? `Baixando ${Math.floor(st.progress)}%` : 'Baixando…' };
    }
    if (starting) return { locked: true, label: 'Iniciando download…' };
    return { locked: false };
}
