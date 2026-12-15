// Bundles the real TV navigation (tvNav + ensureVisible) for the fixture pages. The
// app ships through Babel for Chromium 47; this bundle targets chrome58 (esbuild cannot
// lower const/let), which only matters for syntax, not for the scroll APIs under test.
// usage: node bundle-nav.cjs <out.js>
const path = require('path');
const dep = require('./deps.cjs');
const src = path.resolve(__dirname, '../../src/apps/freitas');
const stub = { name: 'stub', setup(b) {
    b.onResolve({ filter: /^(@jellyfin|react)/ }, a => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const ImageType={}; export function getImageApi(){}; export default {};', loader: 'js' }));
} };
const entry = `
import { ensureVisibleSoon } from ${JSON.stringify(src + '/utils')};
import { installTvNav } from ${JSON.stringify(src + '/tvNav')};
window.fpInstall = () => {
    const root = document.querySelector('.fp-root');
    root.addEventListener('focusin', e => ensureVisibleSoon(e.target, true));
    return installTvNav(root);
};`;
dep('esbuild').build({ stdin: { contents: entry, resolveDir: src, loader: 'ts' }, bundle: true, outfile: path.resolve(process.argv[2]), format: 'iife', target: 'chrome58', plugins: [ stub ], logLevel: 'error' })
    .then(() => console.log('nav bundle ->', process.argv[2]));
