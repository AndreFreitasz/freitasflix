import { describe, expect, it, vi } from 'vitest';
import {
    gridView, initialCards, lineFromScroll, mergePages, pickHero, rowMounted, shouldLoadMore, toLines, wantsNextPage, whenIdle, windowRange
} from './windowing';

describe('windowRange', () => {
    it('clamps the start at zero when the focus is near the top', () => {
        expect(windowRange(0, 10, 2)).toEqual({ start: 0, end: 2 });
    });

    it('centres the range on the focus', () => {
        expect(windowRange(5, 10, 2)).toEqual({ start: 3, end: 7 });
    });

    it('clamps the end at the last index', () => {
        expect(windowRange(9, 10, 3)).toEqual({ start: 6, end: 9 });
    });

    it('clamps a focus past the end when the list shrank', () => {
        expect(windowRange(15, 10, 2)).toEqual({ start: 7, end: 9 });
    });

    it('clamps a focus before the start to the first index', () => {
        expect(windowRange(-1, 10, 2)).toEqual({ start: 0, end: 2 });
    });

    it('returns an empty range when count is zero', () => {
        expect(windowRange(0, 0, 2)).toEqual({ start: 0, end: -1 });
    });
});

describe('toLines', () => {
    it('splits items into lines of perLine items, keeping the last partial line', () => {
        const items = Array.from({ length: 17 }, (_, i) => i + 1);
        expect(toLines(items, 8).map((line) => line.length)).toEqual([8, 8, 1]);
    });

    it('returns no lines for an empty list', () => {
        expect(toLines([], 8)).toEqual([]);
    });
});

describe('shouldLoadMore', () => {
    it('asks for more when the focus is within the threshold of the last loaded line', () => {
        expect(shouldLoadMore(3, 6)).toBe(true);
    });

    it('does not ask for more while the focus is still far from the end', () => {
        expect(shouldLoadMore(2, 6)).toBe(false);
    });
});

describe('mergePages', () => {
    it('keeps the first occurrence of a title that appears on two pages', () => {
        const merged = mergePages([
            [{ tmdbId: 1 }, { tmdbId: 2 }],
            [{ tmdbId: 2 }, { tmdbId: 3 }]
        ]);
        expect(merged.map((item) => item.tmdbId)).toEqual([1, 2, 3]);
    });
});

describe('pickHero', () => {
    it('returns the first item that has a backdrop', () => {
        const hero = pickHero([{ backdrop: '' }, { backdrop: 'b' }]);
        expect(hero).toEqual({ backdrop: 'b' });
    });

    it('returns undefined when no item has a backdrop', () => {
        expect(pickHero([{ backdrop: '' }])).toBeUndefined();
    });
});

describe('rowMounted', () => {
    const mounted = (focusedRow: number) => Array.from({ length: 10 }, (_, i) => i)
        .filter((i) => rowMounted(i, focusedRow, 10));

    it('mounts the first three rows when the first one is focused', () => {
        expect(mounted(0)).toEqual([0, 1, 2]);
    });

    it('mounts two rows either side of the focused one', () => {
        expect(mounted(5)).toEqual([3, 4, 5, 6, 7]);
    });
});

/** Three bridge pages of 20 titles each. */
const threePages = () => [0, 1, 2].map((p) => ({ items: Array.from({ length: 20 }, (_, i) => ({ tmdbId: p * 20 + i + 1 })) }));

describe('gridView', () => {
    it('cuts the loaded pages into lines and mounts those around the first one', () => {
        const view = gridView(threePages(), 8, 0, false);
        expect(view.lines.length).toBe(8);
        expect(view).toMatchObject({ start: 0, end: 3, topLines: 0, bottomLines: 4, retryCard: false });
    });

    it('moves the mounted lines with the focus', () => {
        expect(gridView(threePages(), 8, 7, false)).toMatchObject({ start: 4, end: 7, topLines: 4, bottomLines: 0 });
    });

    it('asks for the retry card when a page failed', () => {
        expect(gridView(threePages(), 8, 0, true).retryCard).toBe(true);
    });

    it('shows a title that came on two pages only once', () => {
        const view = gridView([{ items: [{ tmdbId: 1 }, { tmdbId: 2 }] }, { items: [{ tmdbId: 2 }, { tmdbId: 3 }] }], 8, 0, false);
        expect(view.lines).toEqual([[{ tmdbId: 1 }, { tmdbId: 2 }, { tmdbId: 3 }]]);
    });

    it('has nothing to mount or space before the first page arrives', () => {
        expect(gridView([], 8, 0, false)).toMatchObject({ lines: [], start: 0, end: -1, topLines: 0, bottomLines: 0 });
    });
});

describe('wantsNextPage', () => {
    const ready = { hasNextPage: true, fetching: false, failed: false };

    it('asks for the next page near the last loaded line', () => {
        expect(wantsNextPage(1, 3, ready)).toBe(true);
    });

    it('waits while the focus is far from the end', () => {
        expect(wantsNextPage(0, 8, ready)).toBe(false);
    });

    it('does not ask before the first line is loaded', () => {
        expect(wantsNextPage(0, 0, ready)).toBe(false);
    });

    it('does not ask when there is no next page', () => {
        expect(wantsNextPage(1, 3, { ...ready, hasNextPage: false })).toBe(false);
    });

    it('does not ask while a page is on its way', () => {
        expect(wantsNextPage(1, 3, { ...ready, fetching: true })).toBe(false);
    });

    it('leaves a failed page to the retry card instead of asking again by itself', () => {
        expect(wantsNextPage(1, 3, { ...ready, failed: true })).toBe(false);
    });
});

describe('lineFromScroll', () => {
    // a list of 10 lines of 300 px that starts 500 px down the page
    it('gives the line at that height of the page', () => {
        expect(lineFromScroll(1450, 500, 300, 10)).toBe(3);
    });

    it('stays on the first line above the list', () => {
        expect(lineFromScroll(0, 500, 300, 10)).toBe(0);
    });

    it('stays on the last line below the list', () => {
        expect(lineFromScroll(9000, 500, 300, 10)).toBe(9);
    });

    it('gives the first line while the height or the list is not there yet', () => {
        expect([ lineFromScroll(1450, 500, 0, 10), lineFromScroll(1450, 500, 300, 0) ]).toEqual([ 0, 0 ]);
    });
});

describe('initialCards', () => {
    it('mounts only the first 8 cards of a row that has just entered the window', () => {
        expect(initialCards(20, false)).toBe(8);
    });

    it('mounts every card once the row was filled', () => {
        expect(initialCards(20, true)).toBe(20);
    });

    it('mounts a short row whole from the start', () => {
        expect([ initialCards(5, false), initialCards(8, false), initialCards(0, false) ]).toEqual([ 5, 8, 0 ]);
    });
});

describe('whenIdle', () => {
    it('waits for an idle period when the engine has one, and can cancel it', () => {
        const host = {
            requestIdleCallback: vi.fn(() => 7),
            cancelIdleCallback: vi.fn(),
            setTimeout: vi.fn(() => 1),
            clearTimeout: vi.fn()
        };
        const run = vi.fn();
        const cancel = whenIdle(run, host);
        expect(host.requestIdleCallback).toHaveBeenCalledWith(run, { timeout: 500 });
        expect(host.setTimeout).not.toHaveBeenCalled();
        cancel();
        expect(host.cancelIdleCallback).toHaveBeenCalledWith(7);
    });

    it('uses a 50 ms timer on engines without idle callbacks (Chromium 47), and can cancel it', () => {
        const host = { setTimeout: vi.fn(() => 3), clearTimeout: vi.fn() };
        const run = vi.fn();
        const cancel = whenIdle(run, host);
        expect(host.setTimeout).toHaveBeenCalledWith(run, 50);
        cancel();
        expect(host.clearTimeout).toHaveBeenCalledWith(3);
    });
});
