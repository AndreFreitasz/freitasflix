// Same CSS the app ships: sass -> postcss.config.js (preset-env, autoprefixer, legacy fallbacks, cssnano).
// usage: node build-css.cjs <scss file, repo-relative> <out file>
const path = require('path');
const fs = require('fs');
const Module = require('module');
const dep = require('./deps.cjs');
const repo = path.resolve(__dirname, '../..');
const [ file, outArg ] = process.argv.slice(2);
const out = path.resolve(outArg);
const css = dep('sass').compile(path.join(repo, file), { loadPaths: [ path.join(repo, 'src'), path.join(repo, 'node_modules') ], silenceDeprecations: [ 'import' ] }).css;
// postcss.config.js requires its plugins by name: resolve them from the QA deps too
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, parent, ...r) {
    try { return orig.call(this, req, parent, ...r); } catch (e) {
        for (const d of dep.dirs) { try { return orig.call(this, path.join(d, req), parent, ...r); } catch { /* next */ } }
        throw e;
    }
};
process.env.NODE_ENV = 'production';
const cwd = process.cwd();
process.chdir(repo);
const cfg = require(path.join(repo, 'postcss.config.js'))();
process.chdir(cwd);
dep('postcss')(cfg.plugins.filter(Boolean)).process(css, { from: path.join(repo, file) }).then(r => {
    fs.writeFileSync(out, r.css);
    console.log('css', file, '->', out, r.css.length, 'bytes');
});
