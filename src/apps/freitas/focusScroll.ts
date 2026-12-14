/**
 * Scroll math for keeping the focused element (TV remote / keyboard) on screen.
 * Pure functions: no DOM, so they can be unit tested.
 */

export interface Span {
    /** top edge, in viewport (or container) pixels */
    top: number
    /** bottom edge, in viewport (or container) pixels */
    bottom: number
}

export interface Margins {
    /** free space kept between the top of the visible band (below the header) and the box */
    before: number
    /** free space kept between the box and the bottom of the screen */
    after: number
}

/**
 * Margins for a viewport height: ~10 % of the screen below the focused element
 * (so what comes next peeks in) and half of that under the fixed header.
 */
export function focusMargins(viewportHeight: number): Margins {
    return {
        before: Math.max(16, Math.round(viewportHeight * 0.05)),
        after: Math.max(32, Math.round(viewportHeight * 0.1))
    };
}

/**
 * How far to scroll (positive = down) so the whole `box` sits inside `view`
 * (the visible band: below the header, above the screen's bottom) with `margins`.
 *
 * - Already fully visible with its margins: 0 (no jump).
 * - Taller than the band: its start is shown.
 * - Otherwise the smallest move that brings it in.
 * - `preferred` (e.g. "back to the top of the page" for the hero) is used whenever
 *   the box would be fully visible after it; else the rules above apply.
 */
export function revealDelta(box: Span, view: Span, margins: Margins, preferred?: number): number {
    const lo = view.top + margins.before;
    const hi = view.bottom - margins.after;

    if (preferred !== undefined && box.top - preferred >= view.top && box.bottom - preferred <= hi) {
        return preferred;
    }
    if (box.bottom - box.top > hi - lo) return box.top - lo;
    if (box.top < lo) return box.top - lo;
    if (box.bottom > hi) return box.bottom - hi;
    return 0;
}
