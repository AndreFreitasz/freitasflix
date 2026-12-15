// What Tizen 3 / Chromium 47 keeps of a stylesheet: it drops what it cannot parse.
// usage: node sim-chromium47.cjs <in.css> <out.css>
const postcss = require('./deps.cjs')('postcss');
const fs = require('fs');
const [inp, out] = process.argv.slice(2);
const root = postcss.parse(fs.readFileSync(inp, 'utf8'));
const badSel = /:(focus-visible|focus-within|where|is|has)\b|::placeholder/;
const badVal = /var\(|(^|[^-\w])(min|max|clamp|env)\(|\b(sticky)\b/;
const badProp = /^(gap|row-gap|column-gap|grid-gap|grid-row-gap|grid-column-gap|inset|aspect-ratio|backdrop-filter|-webkit-backdrop-filter|grid-template-columns|grid-template-rows|grid-template-areas|grid-column|grid-row|grid-area|grid-auto-flow|grid-auto-columns|grid-auto-rows|translate|scale|rotate|scrollbar-width|overscroll-behavior.*|mask-image|mask)$/;
const nestedCalc = v => /calc\([^)]*calc\(/.test(v);
const unsupportedCond = c => /--[\w-]+\s*:|display:\s*grid|min\(|max\(|clamp\(|\bgap\b|aspect-ratio|selector\(/.test(c);
let n = 0;
root.walkAtRules('supports', a => {
  const p = a.params.trim();
  const m = p.match(/^not\s*\((.*)\)$/);
  if (m && unsupportedCond(m[1])) { a.replaceWith(a.nodes); return; }
  if (!m && unsupportedCond(p)) { a.remove(); return; }
});
root.walkRules(r => { if (badSel.test(r.selector)) { r.remove(); n++; } });
root.walkDecls(d => {
  if (d.prop.startsWith('--') || badProp.test(d.prop) || badVal.test(d.value) || nestedCalc(d.value)
      || (d.prop === 'display' && /grid/.test(d.value))) { d.remove(); n++; }
});
fs.writeFileSync(out, root.toString());
console.log('sim47 removed', n);
