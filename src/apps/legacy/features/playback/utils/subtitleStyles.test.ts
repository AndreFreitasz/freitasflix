import { afterEach, describe, expect, it, vi } from 'vitest';

const FIRE_TV = 'Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';

const settings = (subtitleStyling: string) => ({ getSubtitleAppearanceSettings: () => ({ subtitleStyling }) }) as never;

async function load(userAgent: string) {
    vi.resetModules();
    vi.stubGlobal('navigator', { userAgent, platform: 'Linux armv8l', maxTouchPoints: 0 });
    vi.stubGlobal('window', { navigator: { userAgent }, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('document', { documentElement: { style: {} }, createElement: () => ({ style: {}, canPlayType: () => '' }) });
    return import('./subtitleStyles');
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useCustomSubtitles', () => {
    it('draws subtitles itself on Fire TV (native Android cues ignore the TV sizing and came out huge)', async () => {
        const { useCustomSubtitles } = await load(FIRE_TV);
        expect(useCustomSubtitles(settings('Auto'))).toBe(true);
    });

    it('keeps native cues on an Android phone in Auto', async () => {
        const { useCustomSubtitles } = await load(ANDROID_PHONE);
        expect(useCustomSubtitles(settings('Auto'))).toBe(false);
    });

    it('still lets the user force native cues on Fire TV', async () => {
        const { useCustomSubtitles } = await load(FIRE_TV);
        expect(useCustomSubtitles(settings('Native'))).toBe(false);
    });
});
