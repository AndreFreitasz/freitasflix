/**
 * "Voltar" that always leaves the page in one tap.
 *
 * On the iPhone app the history sometimes holds the same title page two or three
 * times in a row, so one history.back() only re-opened the same title (seen with a
 * loader flash in between) and it took several taps to get home. Step back until the
 * address changes; a real earlier visit of another page is kept.
 */
export interface BackHistory {
    /** current address (path + query) */
    here: () => string
    /** one history step back; false when there was nothing to go back to */
    back: () => Promise<boolean>
}

export async function goBackToPreviousPage(history: BackHistory, maxSteps = 5): Promise<boolean> {
    const start = history.here();
    for (let i = 0; i < maxSteps; i++) {
        if (!await history.back()) return false;
        if (history.here() !== start) return true;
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
