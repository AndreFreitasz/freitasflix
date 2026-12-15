import { describe, expect, it } from 'vitest';

import { createNavLog } from './navLog';

function fakeWindow() {
    const listeners: Record<string, (() => void)[]> = {};
    const win = {
        location: { hash: '#/home' },
        history: {
            length: 1,
            pushState(_s: unknown, _t: string, url?: string) {
                this.length++;
                if (url) win.location.hash = url;
            },
            replaceState(_s: unknown, _t: string, url?: string) {
                if (url) win.location.hash = url;
            }
        },
        addEventListener: (type: string, fn: () => void) => {
            (listeners[type] ||= []).push(fn);
        },
        fire: (type: string) => (listeners[type] || []).forEach(fn => fn())
    };
    return win;
}

describe('navLog', () => {
    it('records pushes, replaces and back/forward moves with the address and history length', () => {
        const win = fakeWindow();
        const log = createNavLog(win as never, () => 1000);
        win.history.pushState(null, '', '#/titulo?id=1');
        win.history.replaceState(null, '', '#/titulo?id=1&serverId=s');
        win.location.hash = '#/home';
        win.fire('popstate');
        win.fire('hashchange');
        log.note('voltar', 'tap');
        expect(log.entries().map(e => `${e.type} ${e.url} ${e.length}`)).toEqual([
            'push #/titulo?id=1 2',
            'replace #/titulo?id=1&serverId=s 2',
            'popstate #/home 2',
            'hashchange #/home 2',
            'voltar tap 2'
        ]);
    });

    it('keeps only the most recent entries', () => {
        const win = fakeWindow();
        const log = createNavLog(win as never, () => 0, 3);
        for (let i = 0; i < 5; i++) win.history.pushState(null, '', `#/p${i}`);
        expect(log.entries().map(e => e.url)).toEqual([ '#/p2', '#/p3', '#/p4' ]);
    });
});
