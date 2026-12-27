// Node packages for the QA scripts: the repo's node_modules, or QA_NODE_MODULES
// (a folder with sass, postcss, postcss-preset-env, autoprefixer, cssnano, esbuild; the
// streamings check also takes react, react-dom, react-router-dom, @tanstack/react-query, classnames).
const path = require('path');
const dirs = [ process.env.QA_NODE_MODULES, path.join(__dirname, '../../node_modules') ].filter(Boolean);
module.exports = (name) => {
    for (const d of dirs) {
        try { return require(path.join(d, name)); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
    }
    throw new Error(`QA: cannot find ${name}; npm install, or set QA_NODE_MODULES`);
};
module.exports.dirs = dirs;
