import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

import plugin from './postcss-legacy-fallbacks.js';

const { resolveVars, flattenCalc, legacyValue, splitSelectors } = plugin;

const run = (css, opts) => postcss([plugin(opts)]).process(css, { from: '/repo/src/apps/freitas/freitas.scss' }).css;

describe('resolveVars', () => {
    it('uses the variable, then its fallback', () => {
        expect(resolveVars('var(--a)', { '--a': 'red' })).toBe('red');
        expect(resolveVars('var(--b, 1px)', {})).toBe('1px');
        expect(resolveVars('var(--a)var(--a) xvar(--a)', { '--a': 'red' })).toBe('redred xvar(--a)');
        expect(resolveVars('var(--b, var(--a))', { '--a': '2px' })).toBe('2px');
        expect(resolveVars('var(--f, -apple-system, "SF Pro", sans-serif)', {})).toBe('-apple-system, "SF Pro", sans-serif');
    });

    it('resolves variables inside variables and inside functions', () => {
        const vars = { '--fpu': 'calc(100vw / 1463)', '--h': 'calc(var(--fpu, 1px) * 80)' };
        expect(resolveVars('calc(var(--h) + var(--fpu, 1px) * 4)', vars))
            .toBe('calc(calc(calc(100vw / 1463) * 80) + calc(100vw / 1463) * 4)');
    });

    it('gives up on unknown variables without a fallback and on cycles', () => {
        expect(resolveVars('var(--x) 1px', {})).toBeNull();
        expect(resolveVars('var(--a)', { '--a': 'var(--a)' })).toBeNull();
    });
});

describe('flattenCalc', () => {
    it('turns nested calc() into parentheses (Chromium < 51)', () => {
        expect(flattenCalc('calc(calc(100vw / 1463) * 16)')).toBe('calc((100vw / 1463) * 16)');
        expect(flattenCalc('0 calc(calc(1px) * 2) calc(3px)')).toBe('0 calc((1px) * 2) calc(3px)');
        expect(flattenCalc('min(88vh, calc(calc(1px) * 900))')).toBe('min(88vh, calc((1px) * 900))');
        expect(flattenCalc('-webkit-calc(1px)')).toBe('-webkit-calc(1px)');
    });
});

describe('legacyValue', () => {
    it('is null when there is nothing to do', () => {
        expect(legacyValue('16px', {})).toBeNull();
        expect(legacyValue('var(--nope)', {})).toBeNull();
    });
});

describe('splitSelectors', () => {
    it('splits on top-level commas only', () => {
        expect(splitSelectors('.a :where(h1, h2), .b[x=","], .c')).toEqual(['.a :where(h1, h2)', '.b[x=","]', '.c']);
    });
});

describe('plugin', () => {
    const tokens = ':root { --fpu: 1px; --ink: #fff; } .layout-tv { --fpu: calc(100vw / 1463); }';

    it('adds a TV-sized static fallback right before each var() declaration', () => {
        const out = run(`${tokens} .x { font-size: calc(var(--fpu, 1px) * 16); color: var(--ink); top: 0; }`);
        expect(out).toContain('.x { font-size: calc((100vw / 1463) * 16); font-size: calc(var(--fpu, 1px) * 16); color: #fff; color: var(--ink); top: 0; }');
    });

    it('keeps !important and does not touch custom property declarations', () => {
        const out = run(`${tokens} .x { --y: var(--ink); outline: var(--ink) !important; }`);
        expect(out).toContain('.x { --y: var(--ink); outline: #fff !important; outline: var(--ink) !important; }');
    });

    it('does not repeat a fallback that is already there', () => {
        const out = run(`${tokens} .x { color: #fff; color: var(--ink); }`);
        expect(out).toContain('.x { color: #fff; color: var(--ink); }');
    });

    it('leaves unresolvable declarations alone', () => {
        const out = run('.x { background: var(--mark) center; }');
        expect(out).toBe('.x { background: var(--mark) center; }');
    });

    it('splits selector lists that mix :focus-visible / :where() with plain selectors', () => {
        const out = run('.a :focus-visible, .tv .a :focus { outline: 0; } .b:where(.c) { color: red; } .d, .e { top: 0; }');
        expect(out).toBe('.a :focus-visible { outline: 0; } .tv .a :focus { outline: 0; } .b:where(.c) { color: red; } .d, .e { top: 0; }');
    });

    it('does nothing to files outside `include`', () => {
        const css = `${tokens} .x { color: var(--ink); } .a:focus-visible, .b { top: 0; }`;
        expect(run(css, { include: /\/components\// })).toBe(css);
        expect(run(css, { include: /\/apps\/freitas\// })).not.toBe(css);
    });

    it('runs after other plugins (OnceExit), so a fallback another plugin inserts stays before ours', () => {
        const other = { postcssPlugin: 'other', Declaration(decl) {
            if (decl.value.includes('var(--ink)') && !decl.prev()) decl.cloneBefore({ value: 'black' });
        } };
        const out = postcss([plugin(), other]).process(`${tokens} .x { color: var(--ink); }`, { from: '/repo/src/apps/freitas/a.scss' }).css;
        expect(out).toContain('.x { color: black; color: #fff; color: var(--ink); }');
    });
});
