import { describe, expect, it } from 'vitest';

import { isPortuguese, preferredExternalSubtitle, resolveSubtitleIndex } from './subtitles';

const embPt = { Type: 'Subtitle', Index: 3, IsExternal: false, Language: 'por' };
const embForced = { Type: 'Subtitle', Index: 4, IsExternal: false, Language: 'por', IsForced: true };
const extPt = { Type: 'Subtitle', Index: 7, IsExternal: true, Language: 'pt-BR' };
const extForced = { Type: 'Subtitle', Index: 8, IsExternal: true, Language: 'pt-BR', IsForced: true };
const extHi = { Type: 'Subtitle', Index: 9, IsExternal: true, Language: 'por', IsHearingImpaired: true };
const extEn = { Type: 'Subtitle', Index: 10, IsExternal: true, Language: 'eng' };
const extNoLang = { Type: 'Subtitle', Index: 11, IsExternal: true, Language: null };
const audio = { Type: 'Audio', Index: 1, IsExternal: true, Language: 'por' };

describe('isPortuguese', () => {
    it('accepts Portuguese codes case-insensitively', () => {
        for (const code of ['pt', 'PT-br', 'pt-PT', 'por', 'pob', 'ptb']) {
            expect(isPortuguese(code)).toBe(true);
        }
    });

    it('rejects other languages and empty values', () => {
        for (const code of ['eng', 'spa', '', null, undefined, 'portugal']) {
            expect(isPortuguese(code)).toBe(false);
        }
    });
});

describe('preferredExternalSubtitle', () => {
    it('prefers external Portuguese over embedded', () => {
        expect(preferredExternalSubtitle([embPt, embForced, extPt])).toBe(7);
    });

    it('prefers full over forced', () => {
        expect(preferredExternalSubtitle([extForced, extPt])).toBe(7);
    });

    it('prefers non hearing-impaired', () => {
        expect(preferredExternalSubtitle([extHi, extPt])).toBe(7);
        expect(preferredExternalSubtitle([extHi])).toBe(9);
    });

    it('prefers pt-BR when the rest ties', () => {
        expect(preferredExternalSubtitle([{ ...extPt, Index: 12, Language: 'pt-PT' }, extPt])).toBe(7);
    });

    it('falls back to the lowest index when everything ties', () => {
        expect(preferredExternalSubtitle([{ ...extPt, Index: 12 }, { ...extPt, Index: 6 }])).toBe(6);
    });

    it('ignores audio, non-Portuguese and untagged externals', () => {
        expect(preferredExternalSubtitle([audio, extEn, extNoLang])).toBeUndefined();
    });

    it('returns undefined when no external Portuguese track', () => {
        expect(preferredExternalSubtitle([embPt, embForced])).toBeUndefined();
        expect(preferredExternalSubtitle(undefined)).toBeUndefined();
        expect(preferredExternalSubtitle([])).toBeUndefined();
    });
});

describe('resolveSubtitleIndex', () => {
    it('keeps an explicit choice', () => {
        expect(resolveSubtitleIndex(5, 2, [extPt])).toBe(5);
        expect(resolveSubtitleIndex(-1, undefined, [extPt])).toBe(-1);
    });

    it('keeps remembered off', () => {
        expect(resolveSubtitleIndex(undefined, -1, [extPt])).toBe(-1);
    });

    it('prefers the external Portuguese track over a remembered index', () => {
        expect(resolveSubtitleIndex(undefined, 3, [extPt])).toBe(7);
    });

    it('falls back to the remembered index, then to the server', () => {
        expect(resolveSubtitleIndex(undefined, 3, [embPt])).toBe(3);
        expect(resolveSubtitleIndex(null, undefined, [embPt])).toBeUndefined();
    });
});
