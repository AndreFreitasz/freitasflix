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

/** Where the focused row's top is kept, as a fraction of the screen height (below the header). */
export const LEAD_ANCHOR = 0.32;

/** Cards of lookahead kept visible beside the focused card in a row. */
export const ROW_LOOKAHEAD = 1.25;

/** Moves smaller than this are skipped (no jitter while walking along a row). */
const MIN_MOVE = 2;

function clamp(v: number, lo: number, hi: number) {
    return Math.max(lo, Math.min(hi, v));
}

/**
 * Page scroll position (absolute) for a focused `box` (viewport coordinates), scrolling
 * proactively: on every move the box's top goes to ~32 % of the screen (never under the
 * header), so the next row is already on screen before the focus gets near the edge.
 *
 * - A box too tall for that keeps its bottom above the bottom margin, or shows its start.
 * - Clamped to the page: never above 0, never past `maxScroll`.
 * - `preferTop` (hero controls): back to 0 whenever the box is fully visible there.
 */
export function leadScrollTop(
    box: Span,
    current: number,
    view: Span,
    viewportHeight: number,
    maxScroll: number,
    margins: Margins,
    preferTop = false
): number {
    const lo = view.top + margins.before;
    const hi = view.bottom - margins.after;

    if (preferTop && box.top + current >= view.top && box.bottom + current <= hi) return 0;

    const anchor = Math.max(lo, Math.round(viewportHeight * LEAD_ANCHOR));
    const h = box.bottom - box.top;
    const targetTop = h <= hi - anchor ? anchor : Math.max(lo, hi - h);
    const next = clamp(current + box.top - targetTop, 0, Math.max(0, maxScroll));
    return Math.abs(next - current) < MIN_MOVE ? current : Math.round(next);
}

/**
 * Row scroll position (absolute) for a focused card: keeps ~1.25 cards (`step` = card
 * width + gap) visible on the side the focus is heading to, so the row scrolls early.
 * The lookahead shrinks on narrow rows so both sides can hold. Clamped to the row.
 */
export function rowScrollLeft(item: { left: number, right: number }, container: { left: number, right: number }, current: number, maxScroll: number, step: number): number {
    const free = (container.right - container.left) - (item.right - item.left);
    const lead = Math.max(0, Math.min(Math.round(step * ROW_LOOKAHEAD), Math.floor(free / 2)));
    let d = 0;
    if (item.left < container.left + lead) {
        d = item.left - (container.left + lead);
    } else if (item.right > container.right - lead) {
        d = item.right - (container.right - lead);
    }
    const next = clamp(current + d, 0, Math.max(0, maxScroll));
    return Math.abs(next - current) < MIN_MOVE ? current : Math.round(next);
}

/** An element, or the window (has pageXOffset / pageYOffset). */
export interface ScrollTarget {
    scrollLeft?: number
    scrollTop?: number
    pageXOffset?: number
    pageYOffset?: number
    scrollTo?: (...args: never[]) => void
}

/** True when scrollTo/scrollBy take an options object with `behavior` (Chromium 61+, Firefox 36+, Safari 14+). */
export function supportsScrollOptions(): boolean {
    return typeof document !== 'undefined' && 'scrollBehavior' in document.documentElement.style;
}

/**
 * Scrolls an element or the window to `to`. Modern engines get the options form
 * (smooth when asked); older ones (Tizen 3 / Chromium 47: no Element.scrollTo, no
 * options object) get window.scrollTo(x, y) or scrollLeft / scrollTop, instantly.
 */
export function applyScroll(target: ScrollTarget, to: { left?: number, top?: number }, smooth: boolean, optionsSupported = supportsScrollOptions()) {
    const scrollTo = target.scrollTo as ((...args: unknown[]) => void) | undefined;
    if (optionsSupported && typeof scrollTo === 'function') {
        scrollTo.call(target, { ...to, behavior: smooth ? 'smooth' : 'auto' });
        return;
    }
    if (target.pageYOffset !== undefined && typeof scrollTo === 'function') {
        scrollTo.call(target, to.left ?? target.pageXOffset ?? 0, to.top ?? target.pageYOffset);
        return;
    }
    if (to.left !== undefined) target.scrollLeft = to.left;
    if (to.top !== undefined) target.scrollTop = to.top;
}
