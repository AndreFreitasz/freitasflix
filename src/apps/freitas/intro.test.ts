import { describe, expect, it, vi } from 'vitest';

import { createIntroGate, shouldPlayIntro } from './intro';

function media(muted = false) {
    return { muted, pause: vi.fn(), play: vi.fn(() => Promise.resolve()) };
}

function deferred() {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('shouldPlayIntro', () => {
    it('plays before movies and episodes', () => {
        expect(shouldPlayIntro({ MediaType: 'Video', Type: 'Movie' })).toBe(true);
        expect(shouldPlayIntro({ MediaType: 'Video', Type: 'Episode' })).toBe(true);
    });

    it('skips everything else', () => {
        expect(shouldPlayIntro({ MediaType: 'Audio', Type: 'Audio' })).toBe(false);
        expect(shouldPlayIntro({ MediaType: 'Video', Type: 'Trailer' })).toBe(false);
        expect(shouldPlayIntro({ MediaType: 'Video', Type: 'TvChannel' })).toBe(false);
        expect(shouldPlayIntro({ MediaType: 'Video', Type: 'MusicVideo' })).toBe(false);
        expect(shouldPlayIntro({ MediaType: 'Audio', Type: 'Episode' })).toBe(false);
        expect(shouldPlayIntro(null)).toBe(false);
        expect(shouldPlayIntro(undefined)).toBe(false);
    });
});

describe('createIntroGate', () => {
    it('is not active before start', () => {
        const gate = createIntroGate();
        const m = media();
        expect(gate.active()).toBe(false);
        expect(gate.onPlaying(m)).toBe(false);
        expect(m.pause).not.toHaveBeenCalled();
    });

    it('holds the title (paused and muted) while the intro plays', () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(false);
        expect(gate.active()).toBe(true);
        expect(gate.onPlaying(m)).toBe(true);
        expect(m.pause).toHaveBeenCalledTimes(1);
        expect(m.muted).toBe(true);
    });

    it('restores the sound and plays the title once the intro ends', async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(false);
        gate.onPlaying(m);
        d.resolve();
        await flush();
        expect(m.muted).toBe(false);
        expect(m.play).toHaveBeenCalledTimes(1);
        expect(gate.active()).toBe(false);
    });

    it("keeps the user's mute when it was already muted", async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(true);
        gate.onPlaying(m);
        d.resolve();
        await flush();
        expect(m.muted).toBe(true);
        expect(m.play).toHaveBeenCalledTimes(1);
    });

    it('does not hold a title that starts after the intro ended', async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        d.resolve();
        await flush();
        const m = media();
        expect(gate.onPlaying(m)).toBe(false);
        expect(m.pause).not.toHaveBeenCalled();
        expect(m.play).not.toHaveBeenCalled();
    });

    it('releases the title even when the intro fails', async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(false);
        gate.onPlaying(m);
        d.reject(new Error('intro failed'));
        await flush();
        expect(m.muted).toBe(false);
        expect(m.play).toHaveBeenCalledTimes(1);
    });

    it('cancel restores the sound without playing', async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(false);
        gate.onPlaying(m);
        gate.cancel();
        expect(m.muted).toBe(false);
        expect(gate.active()).toBe(false);
        d.resolve();
        await flush();
        expect(m.play).not.toHaveBeenCalled();
    });

    it('a new start after an earlier intro holds again', async () => {
        const gate = createIntroGate();
        const first = deferred();
        gate.start(first.promise);
        first.resolve();
        await flush();
        const second = deferred();
        gate.start(second.promise);
        const m = media();
        expect(gate.onPlaying(m)).toBe(true);
        second.resolve();
        await flush();
        expect(m.play).toHaveBeenCalledTimes(1);
    });

    it('keeps the original sound across repeated holds', async () => {
        const gate = createIntroGate();
        const d = deferred();
        gate.start(d.promise);
        const m = media(false);
        gate.onPlaying(m);
        expect(m.muted).toBe(true);
        gate.onPlaying(m);
        d.resolve();
        await flush();
        expect(m.muted).toBe(false);
        expect(m.play).toHaveBeenCalledTimes(1);
    });

    it('silences the title from the start of the intro and gives the sound back after', async () => {
        const gate = createIntroGate();
        const d = deferred();
        const m = media(false);
        gate.start(d.promise, m);
        expect(m.muted).toBe(true);
        d.resolve();
        await flush();
        expect(m.muted).toBe(false);
        expect(m.play).not.toHaveBeenCalled();
    });

    it('plays the title on release only when the gate paused it', async () => {
        const gate = createIntroGate();
        const d = deferred();
        const m = media(false);
        gate.start(d.promise, m);
        gate.onPlaying(m);
        d.resolve();
        await flush();
        expect(m.play).toHaveBeenCalledTimes(1);
        expect(m.muted).toBe(false);
    });

    it('a title that refuses to play on release does not throw', async () => {
        const gate = createIntroGate();
        const d = deferred();
        const m = { muted: false, pause: vi.fn(), play: vi.fn(() => Promise.reject(new Error('NotAllowedError'))) };
        gate.start(d.promise);
        gate.onPlaying(m);
        d.resolve();
        await flush();
        expect(m.play).toHaveBeenCalledTimes(1);
    });
});
