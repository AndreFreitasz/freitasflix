import { describe, expect, it } from 'vitest';

import { goBackToPreviousPage } from './backNav';

/** a browser-like history: entries and a cursor */
function fakeHistory(entries: string[]) {
    let i = entries.length - 1;
    return {
        here: () => entries[i],
        back: async () => {
            if (i === 0) return false;
            i--;
            return true;
        },
        length: () => entries.length
    };
}

describe('goBackToPreviousPage', () => {
    it('goes back one page when the history has no repeats', async () => {
        const h = fakeHistory([ '/home', '/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('/home');
    });

    it('skips repeated entries of the same page (one tap on Voltar leaves the title)', async () => {
        const h = fakeHistory([ '/home', '/titulo?id=1', '/titulo?id=1', '/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('/home');
    });

    it('keeps a real earlier visit of another page', async () => {
        const h = fakeHistory([ '/titulo?id=1', '/titulo?id=2', '/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('/titulo?id=2');
    });

    it('reports false when there is nothing before (the caller opens the home)', async () => {
        const h = fakeHistory([ '/titulo?id=1', '/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(false);
    });

    it('stops after a bounded number of steps', async () => {
        const h = fakeHistory([ '/home', ...Array(20).fill('/titulo?id=1') ]);
        expect(await goBackToPreviousPage(h, 5)).toBe(false);
    });
});
