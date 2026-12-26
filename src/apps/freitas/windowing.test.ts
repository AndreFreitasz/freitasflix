import { describe, expect, it } from 'vitest';
import { mergePages, pickHero, rowMounted, shouldLoadMore, toLines, windowRange } from './windowing';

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
            [{ tmdbId: 2 }, { tmdbId: 3 }],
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
