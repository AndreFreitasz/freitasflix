# Freitas+ QA: every platform, simulated

```
python3 scripts/qa/qa.py              # all checks, report in qa-report/
python3 scripts/qa/qa.py --only nav,focus
```

| Platform | What it simulates |
|---|---|
| `tv` | Samsung 2023+ (modern Chromium), 1920x1080 |
| `tv-legacy` | Samsung 2017, Tizen 3 / Chromium 47: CSS it cannot parse is dropped (`sim-chromium47.cjs`), no scroll option objects (`runtime/stub-chromium47.js`), the app's focus preventScroll polyfill |
| `firetv` | Fire TV WebView: 960x540 CSS px at density 2, Fire TV user agent; runs the app's viewport code, so it must lay out at 1920 like the Samsung apps |
| `phone` | iPhone-sized touch screen, 390x844 |
| `desktop` | 1440x900 |

Checks: `nav` (remote navigation and scroll-ahead on the home and title fixtures),
`focus` (TV focus look), `font` (TV base size for the Jellyfin player, subtitles and
menus), `phone` (no sideways overflow on phone and desktop), `back` (e2e of Voltar),
`streamings` (the Streamings tab, see below).
Each one saves screenshots; `report.json` has every result and the exit code is 1 on a
failure.

The pages are fixtures (`fixtures/*.html`, the real markup of the home and title pages)
styled with the CSS the app ships (`build-css.cjs` runs the same sass + postcss chain)
and driven by the real TV navigation code (`bundle-nav.cjs`). When a page's markup
changes, update its fixture. A real device still has the last word, above all the
2017 TV: the simulation covers CSS support and scrolling, not its GPU speed.

`streamings` does not copy markup by hand: `bundle-streamings.cjs` bundles the real page
(route, components, header, page shell, TV navigation, Jellyfin's focusManager) into
`fixtures/streamings.html`, which mocks the bridge (11 rows of 20, a grid of 500). The
checks are in `streamings_check.py`: arrows, windowing, Back, errors, taps, and on `firetv`
with CPU throttle 4 the first paint, focus latency and long tasks. It also needs `react`,
`react-dom`, `react-router-dom`, `@tanstack/react-query` and `classnames`.

Needs Python `playwright`, Chrome (`CHROME`, default `/usr/bin/google-chrome`) and the
node packages listed in `deps.cjs` (the repo's `node_modules`, or `QA_NODE_MODULES`).
