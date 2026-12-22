import { describe, expect, it } from 'vitest';

import { downloadButton, isStarting, markStarted, START_WINDOW_MS } from './downloadStart';

function memoryStorage() {
    const m = new Map<string, string>();
    return {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => void m.set(k, v),
        removeItem: (k: string) => void m.delete(k)
    };
}

describe('starting a download', () => {
    it('is remembered for the title right after the click (survives leaving and coming back)', () => {
        const s = memoryStorage();
        markStarted(s, 'movie', 10, 1000);
        expect(isStarting(s, 'movie', 10, 1000 + 60000)).toBe(true);
        expect(isStarting(s, 'movie', 11, 1000 + 60000)).toBe(false);
        expect(isStarting(s, 'tv', 10, 1000 + 60000)).toBe(false);
    });

    it('stops counting after a few minutes (the queue shows it by then)', () => {
        const s = memoryStorage();
        markStarted(s, 'movie', 10, 0);
        expect(isStarting(s, 'movie', 10, START_WINDOW_MS + 1)).toBe(false);
    });

    it('does not break when storage is unavailable', () => {
        const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => undefined };
        expect(() => markStarted(broken, 'movie', 1, 0)).not.toThrow();
        expect(isStarting(broken, 'movie', 1, 0)).toBe(false);
    });
});

describe('downloadButton', () => {
    it('is free when nothing is downloading', () => {
        expect(downloadButton({ state: 'none' }, false)).toEqual({ locked: false });
    });

    it('is locked with the progress while the title downloads', () => {
        expect(downloadButton({ state: 'downloading', progress: 42.7 }, false)).toEqual({ locked: true, label: 'Baixando 42%' });
        expect(downloadButton({ state: 'downloading' }, false)).toEqual({ locked: true, label: 'Baixando…' });
    });

    it('is locked from the click until the download shows up', () => {
        expect(downloadButton({ state: 'none' }, true)).toEqual({ locked: true, label: 'Iniciando download…' });
        expect(downloadButton({ state: 'partial' }, true)).toEqual({ locked: true, label: 'Iniciando download…' });
    });
});
