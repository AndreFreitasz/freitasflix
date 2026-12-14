/**
 * Freitas+: static fallbacks for TV engines older than Chromium 49 (e.g. Tizen 3.0 / Chromium 47),
 * which do not support CSS custom properties.
 *
 * 1. Before every declaration whose value uses var(), insert the same declaration with the variables
 *    resolved at build time, with the TV values: variables are read from `:root` / `html` and then
 *    overridden by the `preferSelectors` rules (`.layout-tv`), so `--fpu: calc(100vw / 1463)` makes
 *    `calc(var(--fpu, 1px) * 16)` -> `calc((100vw / 1463) * 16)`. Old engines drop the var() line and
 *    keep the fallback; newer ones use the var() line, which still comes last, so they are unchanged.
 *    Nested calc() (Chromium 51+) is flattened to parentheses.
 * 2. A selector list that mixes selectors old engines understand with ones they don't
 *    (`:focus-visible`, `:where()`...) is split in two rules, so the whole rule isn't dropped there.
 *    Same declarations at the same place: the cascade is unchanged.
 *
 * Only files matching `include` are touched.
 */

const MODERN_PSEUDO = /:(focus-visible|focus-within|where|is|has)\b/;

/** Split a selector list on top-level commas. */
function splitSelectors(selector) {
    const out = [];
    let depth = 0;
    let quote = '';
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
        const c = selector[i];
        if (quote) {
            if (c === '\\') {
                i++;
            } else if (c === quote) {
                quote = '';
            }
        } else if (c === '"' || c === '\'') {
            quote = c;
        } else if (c === '(' || c === '[') {
            depth++;
        } else if (c === ')' || c === ']') {
            depth--;
        } else if (c === ',' && depth === 0) {
            out.push(selector.slice(start, i).trim());
            start = i + 1;
        }
    }
    out.push(selector.slice(start).trim());
    return out.filter(Boolean);
}

/** Index of the parenthesis closing the one at `open`, or -1. */
function closingParen(str, open) {
    let depth = 0;
    for (let i = open; i < str.length; i++) {
        if (str[i] === '(') {
            depth++;
        } else if (str[i] === ')') {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

/** Index of the first top-level comma in `str`, or -1. */
function topLevelComma(str) {
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
        if (str[i] === '(') depth++;
        else if (str[i] === ')') depth--;
        else if (str[i] === ',' && depth === 0) return i;
    }
    return -1;
}

/** The value of one `var(...)` body (`--name[, fallback]`), or null. */
function resolveVar(inner, vars, seen) {
    const comma = topLevelComma(inner);
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma === -1 ? null : inner.slice(comma + 1).trim();
    let resolved = null;
    if (Object.prototype.hasOwnProperty.call(vars, name) && !seen.includes(name)) {
        resolved = resolveVars(vars[name], vars, [ ...seen, name ]);
    }
    if (resolved === null && fallback !== null) {
        resolved = resolveVars(fallback, vars, seen);
    }
    return resolved;
}

/**
 * Replace every var(--name[, fallback]) in `value` with its value in `vars` (or its fallback).
 * Returns null if a variable can't be resolved.
 */
function resolveVars(value, vars, seen = []) {
    let out = '';
    let from = 0;
    const call = /(^|[^\w-])var\(/g;
    let match;
    while ((match = call.exec(value)) !== null) {
        const open = match.index + match[1].length + 3;
        const end = closingParen(value, open);
        if (end === -1) return null;
        const resolved = resolveVar(value.slice(open + 1, end), vars, seen);
        if (resolved === null) return null;
        out += value.slice(from, open - 3) + resolved;
        from = end + 1;
        call.lastIndex = end; // the ")" may be the character before the next var(
    }
    return out + value.slice(from);
}

/** calc() inside calc() needs Chromium 51: turn the inner ones into plain parentheses. */
function flattenCalc(value) {
    let out = '';
    const stack = []; // true for a calc( context
    for (let i = 0; i < value.length; i++) {
        if (value.startsWith('calc(', i) && !(i > 0 && /[\w-]/.test(value[i - 1]))) {
            const inCalc = stack.includes(true);
            out += inCalc ? '(' : 'calc(';
            stack.push(true);
            i += 4;
        } else if (value[i] === '(') {
            stack.push(false);
            out += '(';
        } else if (value[i] === ')') {
            stack.pop();
            out += ')';
        } else {
            out += value[i];
        }
    }
    return out;
}

/** The value an old engine should use instead of `value`, or null. */
function legacyValue(value, vars) {
    if (!value.includes('var(')) return null;
    const resolved = resolveVars(value, vars);
    if (resolved === null) return null;
    return flattenCalc(resolved);
}

function isTopLevel(rule) {
    return rule.parent && rule.parent.type === 'root';
}

function collectVars(root, preferSelectors) {
    const base = {};
    const preferred = {};
    root.walkRules(rule => {
        if (!isTopLevel(rule)) return;
        const sels = splitSelectors(rule.selector);
        const isBase = sels.some(s => s === ':root' || s === 'html');
        const isPreferred = sels.some(s => preferSelectors.includes(s));
        if (!isBase && !isPreferred) return;
        rule.each(node => {
            if (node.type !== 'decl' || !node.prop.startsWith('--')) return;
            if (isBase) base[node.prop] = node.value;
            if (isPreferred) preferred[node.prop] = node.value;
        });
    });
    return { ...base, ...preferred };
}

const plugin = (opts = {}) => {
    const include = opts.include || null;
    const preferSelectors = opts.preferSelectors || ['.layout-tv'];
    return {
        postcssPlugin: 'freitas-legacy-fallbacks',
        OnceExit(root, { result }) {
            const file = (root.source && root.source.input && root.source.input.file) || result.opts.from || '';
            if (include && !include.test(file.replace(/\\/g, '/'))) return;

            const vars = { ...collectVars(root, preferSelectors), ...opts.vars };

            root.walkDecls(decl => {
                if (decl.prop.startsWith('--')) return;
                const value = legacyValue(decl.value, vars);
                if (value === null || value === decl.value) return;
                const prev = decl.prev();
                if (prev && prev.type === 'decl' && prev.prop === decl.prop && prev.value === value) return;
                decl.cloneBefore({ value });
            });

            root.walkRules(rule => {
                if (rule.parent && rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
                const sels = splitSelectors(rule.selector);
                const modern = sels.filter(s => MODERN_PSEUDO.test(s));
                const legacy = sels.filter(s => !MODERN_PSEUDO.test(s));
                if (!modern.length || !legacy.length) return;
                rule.cloneBefore({ selectors: modern });
                rule.selectors = legacy;
            });
        }
    };
};
plugin.postcss = true;

module.exports = plugin;
module.exports.resolveVars = resolveVars;
module.exports.flattenCalc = flattenCalc;
module.exports.legacyValue = legacyValue;
module.exports.splitSelectors = splitSelectors;
