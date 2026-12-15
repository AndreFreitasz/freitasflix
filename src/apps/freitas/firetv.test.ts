import { describe, expect, it } from 'vitest';

import { fireTvHdr10, fireTvViewport, isFireTv } from './firetv';

const FIRE_TV = 'Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36';

/** just enough of a document for the viewport meta */
function fakeDoc(content?: string) {
    let meta: { content: string, setAttribute: (k: string, v: string) => void } | null = content === undefined ? null : {
        content,
        setAttribute(_k: string, v: string) {
            this.content = v;
        }
    };
    return {
        querySelector: () => meta,
        createElement: () => ({ name: '', content: '', setAttribute(k: string, v: string) {
            (this as unknown as Record<string, string>)[k] = v;
        } }),
        head: { appendChild: (m: never) => {
            meta = m;
        } },
        meta: () => meta
    };
}

describe('isFireTv', () => {
    it('knows Fire TV sticks and boxes by their AFT model code', () => {
        expect(isFireTv(FIRE_TV)).toBe(true);
        expect(isFireTv(FIRE_TV.replace('AFTKA', 'AFTMM'))).toBe(true);
    });

    it('is false for phones and other TVs', () => {
        expect(isFireTv(PHONE)).toBe(false);
        expect(isFireTv(SAMSUNG)).toBe(false);
    });
});

describe('fireTvViewport', () => {
    it('lays the Fire TV page out at 1920 CSS px, like the Samsung TVs', () => {
        const doc = fakeDoc('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
        expect(fireTvViewport(doc as never, FIRE_TV)).toBe(true);
        expect(doc.meta()?.content).toBe('width=1920, user-scalable=no');
    });

    it('adds the viewport meta when the page has none', () => {
        const doc = fakeDoc();
        fireTvViewport(doc as never, FIRE_TV);
        expect(doc.meta()?.content).toBe('width=1920, user-scalable=no');
    });

    it('leaves phones and other TVs alone', () => {
        const doc = fakeDoc('width=device-width, initial-scale=1');
        expect(fireTvViewport(doc as never, PHONE)).toBe(false);
        expect(fireTvViewport(doc as never, SAMSUNG)).toBe(false);
        expect(doc.meta()?.content).toBe('width=device-width, initial-scale=1');
    });
});

describe('fireTvHdr10', () => {
    /** a video element that answers canPlayType for the given codec strings */
    const video = (...ok: string[]) => ({ canPlayType: (t: string) => (ok.some(c => t.includes(c)) ? 'probably' : '') });

    it('is true on a Fire TV that decodes 10-bit HEVC (HDR10 plays as is, no transcode)', () => {
        expect(fireTvHdr10(video('hvc1.2.4'), FIRE_TV)).toBe(true);
        expect(fireTvHdr10(video('hev1.2.4'), FIRE_TV)).toBe(true);
    });

    it('is false on a Fire TV without 10-bit HEVC (older sticks): the server converts', () => {
        expect(fireTvHdr10(video('hvc1.1.'), FIRE_TV)).toBe(false);
        expect(fireTvHdr10(video(), FIRE_TV)).toBe(false);
    });

    it('is false for phones and other TVs (their own rules apply)', () => {
        expect(fireTvHdr10(video('hvc1.2.4'), PHONE)).toBe(false);
        expect(fireTvHdr10(video('hvc1.2.4'), SAMSUNG)).toBe(false);
    });
});
