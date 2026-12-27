/**
 * Pure helpers for windowed lists (streaming rows and grids).
 * Kept free of DOM and newer runtime APIs so they run on Chromium 47 after Babel.
 */

export interface IndexRange {
    start: number;
    end: number;
}

/**
 * Inclusive index range of `radius` items either side of `focus`, clamped to [0, count-1].
 * An empty list gives { start: 0, end: -1 }.
 */
export function windowRange(focus: number, count: number, radius: number): IndexRange {
    if (count <= 0) return { start: 0, end: -1 };
    let centre = focus;
    if (centre < 0) centre = 0;
    if (centre > count - 1) centre = count - 1;
    let start = centre - radius;
    let end = centre + radius;
    if (start < 0) start = 0;
    if (end > count - 1) end = count - 1;
    return { start: start, end: end };
}

/** Splits items into consecutive lines of `perLine` items; the last line may be shorter. */
export function toLines<T>(items: T[], perLine: number): T[][] {
    const lines: T[][] = [];
    for (let i = 0; i < items.length; i += perLine) {
        lines.push(items.slice(i, i + perLine));
    }
    return lines;
}

/**
 * True when the focused line is within `threshold` lines of the last loaded line
 * (index `loadedLines - 1`).
 */
export function shouldLoadMore(focusLine: number, loadedLines: number, threshold = 2): boolean {
    return focusLine >= loadedLines - 1 - threshold;
}

/** Flattens pages into one list, keeping only the first occurrence of each tmdbId. */
export function mergePages<T extends { tmdbId: number }>(pages: T[][]): T[] {
    const seen: Record<number, boolean> = {};
    const merged: T[] = [];
    for (const page of pages) {
        for (const item of page) {
            if (seen[item.tmdbId]) continue;
            seen[item.tmdbId] = true;
            merged.push(item);
        }
    }
    return merged;
}

/** First item with a non-empty backdrop, or undefined when none has one. */
export function pickHero<T extends { backdrop: string }>(items: T[]): T | undefined {
    for (const item of items) {
        if (item.backdrop) return item;
    }
    return undefined;
}

/** Streaming rows: cards are mounted only in the rows within two of the focused one. */
export function rowMounted(index: number, focusedRow: number, count: number): boolean {
    const range = windowRange(focusedRow, count, 2);
    return index >= range.start && index <= range.end;
}

/** Cards a streaming row mounts as it enters the window: a screenful. */
const FIRST_CARDS = 8;

/** How many of a row's cards to mount now; the others come once the browser is idle. */
export function initialCards(total: number, rowIsIdleFilled: boolean): number {
    return rowIsIdleFilled ? total : Math.min(total, FIRST_CARDS);
}

/** The timers `whenIdle` needs: `window`, or a stand-in. */
export interface IdleHost {
    requestIdleCallback?: (run: () => void, options: { timeout: number }) => number
    cancelIdleCallback?: (handle: number) => void
    setTimeout: (run: () => void, ms: number) => number
    clearTimeout: (handle: number) => void
}

/** Runs `run` when the browser is idle (soon after, on old engines). Returns the cancel. */
export function whenIdle(run: () => void, host: IdleHost): () => void {
    if (host.requestIdleCallback) {
        // the timeout keeps a held key from starving it
        const handle = host.requestIdleCallback(run, { timeout: 500 });
        return () => host.cancelIdleCallback?.(handle);
    }
    const timer = host.setTimeout(run, 50);
    return () => host.clearTimeout(timer);
}

export interface GridView<T> {
    lines: T[][]
    /** first and last mounted line (end is -1 with no lines) */
    start: number
    end: number
    /** lines left out above and below, replaced by spacers of the same height */
    topLines: number
    bottomLines: number
    /** a page failed to load: the grid ends with a "Tentar de novo" card */
    retryCard: boolean
}

/** What the "Ver tudo" grid draws: titles once each, in lines, mounted within three of the focused one. */
export function gridView<T extends { tmdbId: number }>(pages: { items: T[] }[], perLine: number, focusedLine: number, failed: boolean): GridView<T> {
    const lines = toLines(mergePages(pages.map(page => page.items)), perLine);
    const range = windowRange(focusedLine, lines.length, 3);
    return {
        lines: lines,
        start: range.start,
        end: range.end,
        topLines: range.start,
        bottomLines: lines.length - 1 - range.end,
        retryCard: failed
    };
}

/**
 * True when the grid should ask for its next page by itself. Never before the first line,
 * while something is loading, or after a failure (the retry card asks then).
 */
export function wantsNextPage(focusLine: number, loadedLines: number, query: { hasNextPage: boolean, fetching: boolean, failed: boolean }): boolean {
    if (!loadedLines || !query.hasNextPage || query.fetching || query.failed) return false;
    return shouldLoadMore(focusLine, loadedLines);
}

/**
 * Line (or row) of a list found at `scrollTop`, a height in page pixels: what the window
 * follows when the page is scrolled by a pointer instead of walked by the focus.
 */
export function lineFromScroll(scrollTop: number, gridTop: number, lineHeight: number, count: number): number {
    if (lineHeight <= 0 || count <= 0) return 0;
    const line = Math.floor((scrollTop - gridTop) / lineHeight);
    return Math.max(0, Math.min(count - 1, line));
}
