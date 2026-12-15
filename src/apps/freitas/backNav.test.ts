import { describe, expect, it } from 'vitest';

import { goBackToPreviousPage, pageIdentity } from './backNav';

/** a browser-like history: entries and a cursor */
function fakeHistory(entries: string[]) {
    let i = entries.length - 1;
    return {
        here: () => entries[i],
        back: async () => {
            if (i === 0) return false;
            i--;
            return true;
        }
    };
}

describe('pageIdentity', () => {
    it('is the screen plus the title id, whatever else the address carries', () => {
        expect(pageIdentity('#/titulo?id=abc&serverId=s1')).toBe('/titulo?id=abc');
        expect(pageIdentity('#/titulo?serverId=s1&id=abc')).toBe('/titulo?id=abc');
        expect(pageIdentity('#/titulo?id=abc')).toBe('/titulo?id=abc');
        expect(pageIdentity('#!/details?id=abc&serverId=s1&context=tv')).toBe('/details?id=abc');
    });

    it('keeps different titles and different screens apart', () => {
        expect(pageIdentity('#/titulo?id=abc')).not.toBe(pageIdentity('#/titulo?id=xyz'));
        expect(pageIdentity('#/home')).toBe('/home');
        expect(pageIdentity('#/catalogo?type=movie')).toBe('/catalogo?type=movie');
    });
});

describe('goBackToPreviousPage', () => {
    it('goes back one page when the history has no repeats', async () => {
        const h = fakeHistory([ '#/home', '#/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('#/home');
    });

    it('skips repeated entries of the same page (one tap on Voltar leaves the title)', async () => {
        const h = fakeHistory([ '#/home', '#/titulo?id=1', '#/titulo?id=1', '#/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('#/home');
    });

    it('skips the same title under slightly different addresses (with and without serverId)', async () => {
        const h = fakeHistory([ '#/home', '#/titulo?id=1', '#/titulo?id=1&serverId=s', '#/titulo?serverId=s&id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('#/home');
    });

    it('keeps a real earlier visit of another page', async () => {
        const h = fakeHistory([ '#/titulo?id=1', '#/titulo?id=2', '#/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(true);
        expect(h.here()).toBe('#/titulo?id=2');
    });

    it('reports false when there is nothing before (the caller opens the home)', async () => {
        const h = fakeHistory([ '#/titulo?id=1', '#/titulo?id=1' ]);
        expect(await goBackToPreviousPage(h)).toBe(false);
    });

    it('stops after a bounded number of steps', async () => {
        const h = fakeHistory([ '#/home', ...Array(20).fill('#/titulo?id=1') ]);
        expect(await goBackToPreviousPage(h, 5)).toBe(false);
    });

    it('reports each step to the log', async () => {
        const h = fakeHistory([ '#/home', '#/titulo?id=1', '#/titulo?id=1&serverId=s' ]);
        const steps: string[] = [];
        await goBackToPreviousPage(h, 5, s => steps.push(s));
        expect(steps).toEqual([ 'back 1: moved -> #/titulo?id=1', 'back 2: moved -> #/home' ]);
    });
});
