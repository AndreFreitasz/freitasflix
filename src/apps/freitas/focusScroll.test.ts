import { describe, expect, it } from 'vitest';

import { applyScroll, focusMargins, leadScrollTop, revealDelta, rowScrollLeft } from './focusScroll';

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

// 1920x1080 TV page: header bottom at 105, the focused row's top kept at ~32 % of the screen (346 px)
const page = { view: { top: 105, bottom: 1080 }, viewportHeight: 1080, margins: { before: 54, after: 108 } };

describe('leadScrollTop (page, proactive)', () => {
    it('scrolls on every move down: the focused row top goes to ~32 % of the screen, the next row shows below', () => {
        // a row whose top is at 700 (fully visible, old policy did nothing): it moves up to 346
        expect(leadScrollTop({ top: 700, bottom: 1000 }, 0, page.view, page.viewportHeight, 5000, page.margins)).toBe(700 - 346);
        // scrolled 1200 px, next row at 900..1200
        expect(leadScrollTop({ top: 900, bottom: 1200 }, 1200, page.view, page.viewportHeight, 5000, page.margins)).toBe(1200 + 900 - 346);
    });

    it('scrolls up the same way: the row above comes back to ~32 %, so the one above it shows too', () => {
        expect(leadScrollTop({ top: 20, bottom: 320 }, 1500, page.view, page.viewportHeight, 5000, page.margins)).toBe(1500 + 20 - 346);
    });

    it('never scrolls above the top of the page (hero stays whole)', () => {
        expect(leadScrollTop({ top: 200, bottom: 300 }, 0, page.view, page.viewportHeight, 5000, page.margins)).toBe(0);
        expect(leadScrollTop({ top: 200, bottom: 300 }, 100, page.view, page.viewportHeight, 5000, page.margins)).toBe(0);
    });

    it('never scrolls past the end of the page', () => {
        expect(leadScrollTop({ top: 900, bottom: 1000 }, 2900, page.view, page.viewportHeight, 3000, page.margins)).toBe(3000);
    });

    it('does not move for a few pixels (no jitter while walking a row)', () => {
        expect(leadScrollTop({ top: 347, bottom: 647 }, 800, page.view, page.viewportHeight, 5000, page.margins)).toBe(800);
    });

    it('a box too tall to sit at the anchor keeps its bottom on screen, or shows its start', () => {
        // 700 px tall: bottom must stay above 1080 - 108 = 972, so its top goes to 272
        expect(leadScrollTop({ top: 600, bottom: 1300 }, 0, page.view, page.viewportHeight, 5000, page.margins)).toBe(600 - 272);
        // taller than the band: its top just below the header + margin (159)
        expect(leadScrollTop({ top: 600, bottom: 1800 }, 0, page.view, page.viewportHeight, 5000, page.margins)).toBe(600 - 159);
    });

    it('anchor never sits under the header', () => {
        // short screen with a tall header: anchor = header 200 + 54
        const v = { top: 200, bottom: 600 };
        expect(leadScrollTop({ top: 500, bottom: 550 }, 0, v, 600, 5000, { before: 54, after: 60 })).toBe(500 - 254);
    });

    it('preferTop: hero controls go back to scroll 0 when they fit there', () => {
        expect(leadScrollTop({ top: 300, bottom: 360 }, 400, page.view, page.viewportHeight, 5000, page.margins, true)).toBe(0);
        // would not be visible at scroll 0: normal rule
        expect(leadScrollTop({ top: 650, bottom: 719 }, 400, page.view, page.viewportHeight, 5000, page.margins, true)).toBe(400 + 650 - 346);
    });
});

// a row 1920 px wide, poster cards 188 px + 16 px gap
const row = { left: 0, right: 1920 };

describe('rowScrollLeft (row, lookahead)', () => {
    it('scrolls early when moving right: ~1.25 cards stay visible after the focused one', () => {
        // card at 1500..1688: 1920 - 1688 = 232 < 1.25 * 204 = 255 -> moves so its right edge is at 1920 - 255
        expect(rowScrollLeft({ left: 1500, right: 1688 }, row, 0, 4000, 204)).toBe(1688 - (1920 - 255));
    });

    it('scrolls early when moving left', () => {
        expect(rowScrollLeft({ left: 100, right: 288 }, row, 800, 4000, 204)).toBe(800 + 100 - 255);
    });

    it('leaves the row alone while the card is well inside', () => {
        expect(rowScrollLeft({ left: 800, right: 988 }, row, 300, 4000, 204)).toBe(300);
    });

    it('clamps to the row start and end', () => {
        expect(rowScrollLeft({ left: 48, right: 236 }, row, 0, 4000, 204)).toBe(0);
        expect(rowScrollLeft({ left: 1700, right: 1888 }, row, 3950, 4000, 204)).toBe(4000);
    });

    it('a wide card in a narrow row: lookahead shrinks so both sides can hold', () => {
        // 600 px row, 320 px card: at most (600 - 320) / 2 = 140 px each side
        expect(rowScrollLeft({ left: 400, right: 720 }, { left: 0, right: 600 }, 0, 4000, 336)).toBe(720 - 460);
    });
});

describe('applyScroll (old TV engines)', () => {
    it('uses the options form with behavior when the engine supports it', () => {
        const calls: unknown[] = [];
        const el = { scrollLeft: 0, scrollTop: 0, scrollTo: (o: unknown) => calls.push(o) };
        applyScroll(el, { left: 120 }, true, true);
        expect(calls).toEqual([ { left: 120, behavior: 'smooth' } ]);
    });

    it('sets scrollLeft / scrollTop directly on engines without the options form (Chromium < 61)', () => {
        const el = { scrollLeft: 0, scrollTop: 0 };
        applyScroll(el, { left: 120, top: 40 }, true, false);
        expect(el).toEqual({ scrollLeft: 120, scrollTop: 40 });
    });

    it('falls back when an element has no scrollTo at all', () => {
        const el = { scrollLeft: 5, scrollTop: 0 };
        applyScroll(el, { left: 70 }, false, true);
        expect(el.scrollLeft).toBe(70);
    });

    it('uses the numeric scrollTo(x, y) for the window on old engines', () => {
        const calls: unknown[][] = [];
        const win = { pageXOffset: 0, pageYOffset: 300, scrollTo: (...a: unknown[]) => calls.push(a) };
        applyScroll(win, { top: 900 }, true, false);
        expect(calls).toEqual([ [ 0, 900 ] ]);
    });
});
