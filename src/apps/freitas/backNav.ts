/**
 * "Voltar" that always leaves the page in one tap.
 *
 * On the iPhone app the history can hold the same title page two or three times in a
 * row, sometimes under slightly different addresses (with and without serverId), so one
 * history.back() only re-opened the same title (a loader flash in between) and it took
 * several taps to get home. Step back until the *page* changes; a real earlier visit of
 * another page is kept.
 */
export interface BackHistory {
    /** current address (the location hash) */
    here: () => string
    /** one history step back; false when there was nothing to go back to */
    back: () => Promise<boolean>
}

/** parameters that do not change which page it is */
const NOISE = new Set([ 'serverId', 'context' ]);

/** The screen plus what it shows: `#/titulo?id=1&serverId=s` → `/titulo?id=1`. */
export function pageIdentity(hash: string): string {
    const raw = hash.replace(/^#!?/, '');
    const q = raw.indexOf('?');
    const path = q < 0 ? raw : raw.slice(0, q);
    if (q < 0) return path;
    const params = raw.slice(q + 1).split('&').filter(p => p && !NOISE.has(decodeURIComponent(p.split('=')[0])));
    params.sort();
    return params.length ? `${path}?${params.join('&')}` : path;
}

export async function goBackToPreviousPage(history: BackHistory, maxSteps = 5, log?: (step: string) => void): Promise<boolean> {
    const start = pageIdentity(history.here());
    for (let i = 1; i <= maxSteps; i++) {
        const moved = await history.back();
        log?.(`back ${i}: ${moved ? 'moved' : 'did not move'} -> ${history.here()}`);
        if (!moved) return false;
        if (pageIdentity(history.here()) !== start) return true;
    }
    return false;
}

/** The real browser history: one step back, false if nothing happened within a moment. */
export const browserBackHistory: BackHistory = {
    here: () => window.location.hash,
    back: () => new Promise<boolean>(resolve => {
        if (window.history.length <= 1) {
            resolve(false);
            return;
        }
        const done = (moved: boolean) => {
            window.clearTimeout(timer);
            window.removeEventListener('popstate', onPop);
            resolve(moved);
        };
        const onPop = () => done(true);
        const timer = window.setTimeout(() => done(false), 800);
        window.addEventListener('popstate', onPop);
        window.history.back();
    })
};
