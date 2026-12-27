// Bundles the real Streamings page (route, components, header, page shell, TV navigation,
// bridge hooks, react, react-router, react-query, Jellyfin focusManager) for the fixture.
// Only what needs a Jellyfin server or app shell is stubbed, below.
// usage: node bundle-streamings.cjs <out.js>
const path = require('path');
const dep = require('./deps.cjs');
const repo = path.resolve(__dirname, '../..');
const src = path.join(repo, 'src');

const h = 'import React from "react"; const h = React.createElement; ';
const button = h + 'export default () => h("button", { type: "button", className: "paper-icon-button-light qa-btn" }, "o");';
const STUBS = {
    'components/layoutManager': 'export default { get tv() { return document.documentElement.classList.contains("layout-tv"); } };',
    'components/Page': h + 'export default ({ id, className, children }) => h("div", { id, className: "page " + className }, children);',
    'components/router/appRouter': 'export const appRouter = { getRouteUrl: () => "#/list" };',
    'components/toolbar/UserMenuButton': button,
    'apps/modern/components/AppToolbar/RemotePlayButton': button,
    'apps/modern/components/AppToolbar/SyncPlayButton': button,
    'assets/freitas/logo.png': 'export default "logo.png";',
    'scripts/inputManager': 'export default { notify() {} };',
    'scripts/settings/userSettings': 'export const currentSettings = { get: () => null, set() {} };',
    'hooks/useApi': 'const v = { api: { basePath: "http://jf.test:8096", accessToken: "qa" }, user: { Id: "qa" } }; export const useApi = () => v;',
    // Header's library tabs
    '../api': 'const v = { data: [ { Id: "m", Name: "Filmes", CollectionType: "movies" }, { Id: "s", Name: "Séries", CollectionType: "tvshows" }, { Id: "a", Name: "Animes", CollectionType: "tvshows" } ] }; export const useLibraries = () => v;',
    // same markup as BridgeHelp in routes/descobrir.tsx
    '../../routes/descobrir': 'BridgeHelp',
    './descobrir': 'BridgeHelp'
};
STUBS['../../routes/descobrir'] = STUBS['./descobrir'] = h + 'export const BridgeHelp = ({ message }) => h("div", { className: "fp-pad fp-empty fp-bridge-help", role: "alert" },'
    + ' h("p", null, h("strong", null, "O catálogo não está disponível."), " ", message || "Não consegui falar com a ponte do Freitas+."),'
    + ' h("p", { className: "fp-bridge-help__more" }, "Confira se o app ", h("strong", null, "freitas-bridge"), " está rodando no servidor. O endereço da ponte pode ser ajustado nas ", h("a", { href: "#/notas" }, "configurações do Freitas+"), "."));';

const nodePaths = dep.dirs;
const plugin = { name: 'qa-stubs', setup(b) {
    b.onResolve({ filter: /.*/ }, a => {
        if (STUBS[a.path]) return { path: a.path, namespace: 'stub' };
        if (a.path.startsWith('@jellyfin')) return { path: a.path, namespace: 'jf' };
        if (a.path.endsWith('.scss')) return { path: a.path, namespace: 'none' };
        const app = a.path.match(/^(components|scripts|utils|lib|constants)\/(.*)$/);
        if (app) return b.resolve('./' + a.path, { resolveDir: src, kind: a.kind });
        if (a.path === './scrollManager') return { path: a.path, namespace: 'scroll' };
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: STUBS[a.path], loader: 'js', resolveDir: repo }));
    b.onLoad({ filter: /.*/, namespace: 'jf' }, () => ({ contents: 'module.exports = { ImageType: {}, getImageApi() {} };', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: '', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'scroll' }, () => ({ contents: 'export default { isEnabled: () => false };', loader: 'js' }));
} };

dep('esbuild').build({
    entryPoints: [ path.join(__dirname, 'runtime/streamings/entry.tsx') ],
    bundle: true, outfile: path.resolve(process.argv[2]), format: 'iife', target: 'chrome58', jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' }, nodePaths, plugins: [ plugin ], logLevel: 'error', absWorkingDir: repo, tsconfigRaw: '{}'
}).catch(e => {
    console.error(e.message);
    process.exit(1);
});
