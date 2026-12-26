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
    for (let p = 0; p < pages.length; p++) {
        const page = pages[p];
        for (let i = 0; i < page.length; i++) {
            const item = page[i];
            if (seen[item.tmdbId]) continue;
            seen[item.tmdbId] = true;
            merged.push(item);
        }
    }
    return merged;
}

/** First item with a non-empty backdrop, or undefined when none has one. */
export function pickHero<T extends { backdrop: string }>(items: T[]): T | undefined {
    for (let i = 0; i < items.length; i++) {
        if (items[i].backdrop) return items[i];
    }
    return undefined;
}

/** Streaming rows: cards are mounted only in the rows within two of the focused one. */
export function rowMounted(index: number, focusedRow: number, count: number): boolean {
    const range = windowRange(focusedRow, count, 2);
    return index >= range.start && index <= range.end;
}
