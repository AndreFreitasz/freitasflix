import { describe, expect, it } from 'vitest';

import { ptbrLabel, serviceTag } from './releaseTags';

describe('ptbrLabel', () => {
    it('says PT-BR, with how the Portuguese comes, for the PT-BR tracker releases', () => {
        expect(ptbrLabel({ ptbr: 'dual' })).toBe('PT-BR · DUAL');
        expect(ptbrLabel({ ptbr: 'dublado' })).toBe('PT-BR · Dublado');
        expect(ptbrLabel({ ptbr: 'pt' })).toBe('PT-BR');
    });

    it('is empty for releases of other trackers', () => {
        expect(ptbrLabel({ ptbr: '' })).toBe('');
    });
});

describe('serviceTag', () => {
    it('shows the streaming service the release came from', () => {
        expect(serviceTag({ service: 'Apple TV+' })).toBe('Apple TV+');
    });

    it('is empty when the bridge did not name one (or is older and sends none)', () => {
        expect(serviceTag({ service: '' })).toBe('');
        expect(serviceTag({})).toBe('');
    });
});
