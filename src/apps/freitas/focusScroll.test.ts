import { describe, expect, it } from 'vitest';

import { focusMargins, revealDelta } from './focusScroll';

// a 1920x1080 TV: fixed header 105 px tall, 10 % margin below, half of it under the header
const view = { top: 105, bottom: 1080 };
const margins = { before: 54, after: 108 };

describe('revealDelta', () => {
    it('does not scroll when the box is fully visible with its margins', () => {
        expect(revealDelta({ top: 400, bottom: 500 }, view, margins)).toBe(0);
        expect(revealDelta({ top: 159, bottom: 972 }, view, margins)).toBe(0);
    });

    it('scrolls down just enough to keep the whole box above the bottom margin', () => {
        // Subtitle chip at 1205..1257 (off screen): its bottom must land at 1080 - 108
        expect(revealDelta({ top: 1205, bottom: 1257 }, view, margins)).toBe(1257 - 972);
    });

    it('scrolls down for a box only partly below the fold', () => {
        // the action row sitting on the bottom edge
        expect(revealDelta({ top: 1047, bottom: 1116 }, view, margins)).toBe(1116 - 972);
    });

    it('scrolls up so the box clears the header plus its margin', () => {
        expect(revealDelta({ top: 60, bottom: 120 }, view, margins)).toBe(60 - 159);
        expect(revealDelta({ top: -800, bottom: -700 }, view, margins)).toBe(-800 - 159);
    });

    it('shows the start of a box taller than the visible band', () => {
        expect(revealDelta({ top: 300, bottom: 1400 }, view, margins)).toBe(300 - 159);
        expect(revealDelta({ top: -300, bottom: 900 }, view, margins)).toBe(-300 - 159);
    });

    it('takes the preferred delta when the box is fully visible with it (hero: back to the top)', () => {
        // scrolled 400 px down, the play button at 650..719 would be at 1050..1119 after
        // scrolling to the top: not visible, so the minimal move wins
        expect(revealDelta({ top: 650, bottom: 719 }, view, margins, -400)).toBe(0);
        // a button at 300..360 is visible both ways: going to the top (-400) puts it at 700..760, fine
        expect(revealDelta({ top: 300, bottom: 360 }, view, margins, -400)).toBe(-400);
        // the back button near the top of the hero: preferred even if it sits close to the header
        expect(revealDelta({ top: -270, bottom: -212 }, view, margins, -400)).toBe(-400);
    });

    it('ignores the preferred delta when it would hide the box', () => {
        // chip at 1205..1257 with scrollY 0: "go to top" is a no-op and does not show it
        expect(revealDelta({ top: 1205, bottom: 1257 }, view, margins, 0)).toBe(1257 - 972);
        // preferred move that would push the box under the header
        expect(revealDelta({ top: 200, bottom: 260 }, view, margins, 300)).toBe(0);
    });

    it('works without a header (inner scroll containers)', () => {
        const box = { top: 900, bottom: 995 };
        expect(revealDelta(box, { top: 0, bottom: 1000 }, { before: 16, after: 16 })).toBe(995 - 984);
        expect(revealDelta({ top: 10, bottom: 50 }, { top: 0, bottom: 1000 }, { before: 16, after: 16 })).toBe(10 - 16);
    });
});

describe('focusMargins', () => {
    it('keeps ~10 % of the viewport below and half of it under the header', () => {
        expect(focusMargins(1080)).toEqual({ before: 54, after: 108 });
        expect(focusMargins(720)).toEqual({ before: 36, after: 72 });
    });

    it('never goes below a usable minimum on small screens', () => {
        expect(focusMargins(300)).toEqual({ before: 16, after: 32 });
    });
});
