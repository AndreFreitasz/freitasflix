#!/usr/bin/env python3
"""Freitas+ multi-platform QA: simulates every screen the app runs on and checks it.

    python3 scripts/qa/qa.py [--out qa-report] [--only nav,focus,font,phone,back,streamings]

Platforms
  tv          Samsung 2023+ (modern Chromium), 1920x1080 CSS px
  tv-legacy   Samsung 2017 (Tizen 3 / Chromium 47): CSS stripped of what it cannot
              parse, no scroll option objects, the app's focus preventScroll polyfill
  firetv      Fire TV WebView: 960x540 CSS px at density 2, Fire TV user agent, viewport
              meta honoured (the app's wide viewport) so the page lays out at 1920
  phone       iPhone-sized touch screen, 390x844 at density 3
  desktop     1440x900 browser

Checks (each writes screenshots to the report folder)
  nav     remote navigation on the home and title fixtures: the focused item is always
          on screen below the header, the next row already shows, rows keep cards
          ahead, no scroll call is silently ignored, no page errors
  focus   TV focus look: no ring on the card box, the artwork lifts and glows
  font    TV base font follows the screen height (Jellyfin player, subtitles, menus)
  phone   phone and desktop layouts: no sideways overflow
  back    e2e of the Voltar logic with a history that repeats the same title
  streamings  the real Streamings page with a mocked bridge: arrows, windowing, Fire TV speed
              (CPU throttle 4), errors, taps (streamings_check.py)

Needs: Python playwright, Chrome (CHROME or /usr/bin/google-chrome), node packages
(see deps.cjs). Exit code 1 when a check fails; report.json lists every result.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

from streamings_check import streamings_checks

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '../..'))
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
FIRETV_UA = 'Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.102 Mobile Safari/537.36'

PLATFORMS = {
    'tv': dict(viewport={'width': 1920, 'height': 1080}, tv=True),
    'tv-legacy': dict(viewport={'width': 1920, 'height': 1080}, tv=True, legacy=True),
    # is_mobile: honours the page's viewport meta, like the Fire TV app's WebView (wide viewport on)
    'firetv': dict(viewport={'width': 960, 'height': 540}, device_scale_factor=2, is_mobile=True, user_agent=FIRETV_UA, tv=True, firetv=True),
    'phone': dict(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True),
    'desktop': dict(viewport={'width': 1440, 'height': 900}),
}
TV_PLATFORMS = [ 'tv', 'tv-legacy', 'firetv' ]

results = []


def check(name, ok, detail=''):
    results.append({'check': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + detail if detail and not ok else ''))


def node(*args):
    subprocess.run([ 'node', *args ], check=True, cwd=REPO, stdout=subprocess.DEVNULL)


def build(work):
    node(os.path.join(HERE, 'build-css.cjs'), 'src/apps/freitas/freitas.scss', os.path.join(work, 'freitas.css'))
    node(os.path.join(HERE, 'sim-chromium47.cjs'), os.path.join(work, 'freitas.css'), os.path.join(work, 'freitas-47.css'))
    node(os.path.join(HERE, 'build-css.cjs'), 'src/styles/fonts.sized.scss', os.path.join(work, 'fonts.css'))
    node(os.path.join(HERE, 'sim-chromium47.cjs'), os.path.join(work, 'fonts.css'), os.path.join(work, 'fonts-47.css'))
    node(os.path.join(HERE, 'bundle-nav.cjs'), os.path.join(work, 'nav.js'))
    subprocess.run([ 'node', '-e', "require(%r)('esbuild').buildSync({entryPoints:[%r],bundle:true,format:'iife',globalName:'BN',outfile:%r,target:'chrome58'})" % (
        os.path.join(HERE, 'deps.cjs'), os.path.join(REPO, 'src/apps/freitas/backNav.ts'), os.path.join(work, 'backnav.js')) ], check=True)
    subprocess.run([ 'node', '-e', "require(%r)('esbuild').buildSync({entryPoints:[%r],bundle:true,format:'iife',globalName:'FT',outfile:%r,target:'chrome58'})" % (
        os.path.join(HERE, 'deps.cjs'), os.path.join(REPO, 'src/apps/freitas/firetv.ts'), os.path.join(work, 'firetv.js')) ], check=True)
    for f in ('logo.png',):
        with open(os.path.join(HERE, 'fixtures', f), 'rb') as a, open(os.path.join(work, f), 'wb') as b:
            b.write(a.read())


def fixture(work, page, platform):
    p = PLATFORMS[platform]
    html = open(os.path.join(HERE, 'fixtures', page + '.html')).read()
    html = html.replace('CSS_FILE', 'freitas-47.css' if p.get('legacy') else 'freitas.css')
    html = html.replace('<head>', '<head><link rel="stylesheet" href="%s">' % ('fonts-47.css' if p.get('legacy') else 'fonts.css'), 1)
    if not p.get('tv'):
        html = html.replace('<html class="layout-tv">', '<html class="layout-mobile">' if platform == 'phone' else '<html class="layout-desktop">')
    path = os.path.join(work, '%s-%s.html' % (page, platform))
    open(path, 'w').write(html)
    return 'file://' + path


def open_page(browser, work, page, platform, errors):
    p = PLATFORMS[platform]
    ctx = browser.new_context(**{k: v for k, v in p.items() if k not in ('tv', 'legacy', 'firetv')})
    if p.get('firetv'):
        # what src/index.jsx does at startup
        ctx.add_init_script(open(os.path.join(work, 'firetv.js')).read() + "\ndocument.addEventListener('DOMContentLoaded', function () { FT.fireTvViewport(document, navigator.userAgent); });")
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e).split('\n')[0]))
    pg.goto(fixture(work, page, platform))
    pg.wait_for_timeout(150)
    return ctx, pg


def tv_runtime(pg, work, platform):
    if PLATFORMS[platform].get('legacy'):
        pg.add_script_tag(path=os.path.join(HERE, 'runtime', 'stub-chromium47.js'))
        pg.add_script_tag(path=os.path.join(REPO, 'src/lib/legacy/focusPreventScroll.js'))
    pg.add_script_tag(path=os.path.join(work, 'nav.js'))
    pg.evaluate('window.__nav = fpInstall(); 0')


EXPAND_HOME = r'''() => {
  const rows = document.querySelector('.fp-rows'); const orig = [...rows.querySelectorAll(':scope > .fp-row')];
  for (let k = 1; k <= 2; k++) for (const r of orig) { const c = r.cloneNode(true);
    c.querySelectorAll('[id]').forEach(e => e.id += '_' + k); rows.appendChild(c); }
  const r = [...document.querySelectorAll('.fp-row')].find(x => /avaliados/i.test(x.textContent));
  if (r) { const sc = r.querySelector('.fp-scroller'); sc.className = 'fp-scroller fp-pad fp-scroller--rank focuscontainer-x'; sc.innerHTML = '';
    for (let i = 1; i <= 8; i++) sc.insertAdjacentHTML('beforeend', '<a href="#" class="fp-card fp-card--rank"><span class="fp-rank__num">' + i + '</span><div class="fp-card__frame fp-ratio-poster fp-rank__poster"><div class="fp-art" style="background:hsl(' + i * 45 + ' 50% 40%)"></div></div></a>'); }
  window.scrollTo(0, 0);
}'''
EXPAND_TITLE = r'''() => { const l = document.querySelector('.fp-ep-list'); const o = [...l.children];
  for (let k = 1; k <= 4; k++) for (const e of o) { const c = e.cloneNode(true); c.id = e.id + '_' + k; l.appendChild(c); } window.scrollTo(0, 0); }'''
STATE = r'''() => {
  const a = document.activeElement, r = a.getBoundingClientRect(), vh = innerHeight;
  const header = document.querySelector('.fp-header'); const hb = header ? header.getBoundingClientRect().bottom : 0;
  const rows = [...document.querySelectorAll('.fp-row')]; const ri = rows.findIndex(x => x.contains(a));
  let nextRowPx = null; if (ri >= 0 && rows[ri + 1]) { const n = rows[ri + 1].getBoundingClientRect(); nextRowPx = Math.max(0, Math.round(vh - n.top)); }
  const sc = a.closest('.fp-scroller'); let ahead = null, atEnd = null;
  if (sc) { const s = sc.getBoundingClientRect(); const cards = [...sc.children].filter(c => c.getBoundingClientRect().width > 0);
    ahead = cards.filter(c => { const q = c.getBoundingClientRect(); return q.left > r.right - 1 && q.left < s.right; }).length;
    atEnd = cards.indexOf(a.closest('.fp-scroller > *')) >= cards.length - 2; }
  return { el: (a.id || a.className || a.tagName).slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), vh, headerBottom: Math.round(hb),
           tall: r.height > vh - hb, row: ri, nextRowPx, ahead, atEnd, ignored: window.__ignored || 0 };
}'''


def nav_checks(browser, work, out):
    for platform in TV_PLATFORMS:
        for page, expand, start in (('home', EXPAND_HOME, '.fp-btn-play'), ('title', EXPAND_TITLE, '.fp-btn-play')):
            errors = []
            ctx, pg = open_page(browser, work, page, platform, errors)
            pg.evaluate(expand)
            tv_runtime(pg, work, platform)
            pg.evaluate("s => document.querySelector(s).focus()", start)
            bad = []
            steps = [ ('ArrowDown', 7), ('ArrowRight', 6), ('ArrowUp', 3) ] if page == 'home' else [ ('ArrowDown', 12) ]
            n = 0
            for key, count in steps:
                for i in range(count):
                    pg.keyboard.press(key)
                    pg.wait_for_timeout(70)
                    s = pg.evaluate(STATE)
                    n += 1
                    tag = '%s %s%d %s' % (page, key[5:].lower(), i + 1, s['el'])
                    if not s['tall'] and (s['top'] < s['headerBottom'] - 2 or s['bottom'] > s['vh'] + 2):
                        bad.append(tag + ': focus off screen (top %d, bottom %d)' % (s['top'], s['bottom']))
                    if key == 'ArrowDown' and s['row'] >= 0 and s['nextRowPx'] is not None and s['nextRowPx'] < 40:
                        bad.append(tag + ': next row not showing yet')
                    if key == 'ArrowRight' and s['ahead'] is not None and not s['atEnd'] and s['ahead'] < 1:
                        bad.append(tag + ': no card ahead in the row')
                    if s['ignored']:
                        bad.append(tag + ': %d scroll calls ignored by the engine' % s['ignored'])
                    if i == count - 1:
                        pg.screenshot(path=os.path.join(out, 'nav-%s-%s-%s.png' % (platform, page, key[5:].lower())))
            check('nav %s %s (%d key presses)' % (platform, page, n), not bad and not errors, '; '.join(bad[:4] + errors[:2]))
            ctx.close()


FOCUS_STYLE = r'''s => {
  const a = document.querySelector(s); a.focus(); return new Promise(res => setTimeout(() => {
    const c = getComputedStyle(a); const f = a.querySelector('.fp-card__frame, .fp-person__avatar'); const fc = f && getComputedStyle(f);
    res({ cardOutline: c.outlineStyle, cardShadow: c.boxShadow, frameTransform: fc && fc.transform, frameShadow: fc && fc.boxShadow }); }, 400)); }'''


def focus_checks(browser, work, out):
    for platform in TV_PLATFORMS:
        for page, sels in (('home', [ '.fp-card--poster', '.fp-card--rank', '.fp-card--wide' ]), ('title', [ '.fp-person' ])):
            errors = []
            ctx, pg = open_page(browser, work, page, platform, errors)
            if page == 'home':
                pg.evaluate(EXPAND_HOME)
            tv_runtime(pg, work, platform)
            for sel in sels:
                st = pg.evaluate(FOCUS_STYLE, sel)
                one_ring = st['cardOutline'] in ('none', '') and st['cardShadow'] == 'none'
                lifted = st['frameTransform'] not in (None, 'none')
                glow = st['frameShadow'] and ('139, 92, 246' in st['frameShadow'])
                r = pg.evaluate("s => { const e = document.querySelector(s).getBoundingClientRect(); return [e.left, e.top, e.width, e.height]; }", sel)
                vw, vh = PLATFORMS[platform]['viewport']['width'], PLATFORMS[platform]['viewport']['height']
                x, y = max(0, r[0] - 60), max(0, r[1] - 60)
                pg.screenshot(path=os.path.join(out, 'focus-%s-%s.png' % (platform, sel.strip('.'))),
                              clip={'x': x, 'y': y, 'width': min(r[2] + 120, vw - x), 'height': min(r[3] + 120, vh - y)})
                check('focus %s %s: one ring, around the artwork, lifted' % (platform, sel), one_ring and lifted and glow and not errors, json.dumps(st))
            ctx.close()


def font_checks(browser, work, out):
    for platform in TV_PLATFORMS:
        errors = []
        ctx, pg = open_page(browser, work, 'home', platform, errors)
        fs, vh, vw = pg.evaluate("() => [parseFloat(getComputedStyle(document.documentElement).fontSize), innerHeight, innerWidth]")
        check('layout width %s: %d CSS px (Samsung apps lay out at 1920)' % (platform, vw), vw == 1920)
        check('font %s: base %.1fpx for %dpx height (player, subtitles, menus scale with the screen)' % (platform, fs, vh),
              abs(fs / vh - 0.025) < 0.002, 'expected %.1fpx' % (vh * 0.025))
        ctx.close()


def phone_checks(browser, work, out):
    for platform in ('phone', 'desktop'):
        for page in ('home', 'title'):
            errors = []
            ctx, pg = open_page(browser, work, page, platform, errors)
            pg.screenshot(path=os.path.join(out, 'layout-%s-%s.png' % (platform, page)))
            sw, iw = pg.evaluate("() => [document.documentElement.scrollWidth, innerWidth]")
            check('layout %s %s: no sideways overflow' % (platform, page), sw <= iw + 1 and not errors, 'scrollWidth %d > %d %s' % (sw, iw, errors[:2]))
            ctx.close()


BACK_PAGE = '''<html><body><button id="voltar">Voltar</button><script src="backnav.js"></script><script>
voltar.onclick = () => BN.goBackToPreviousPage(BN.browserBackHistory).then(m => { if (!m) location.hash = '#/home'; window.__done = 1; });
</script></body></html>'''


def back_checks(browser, work, out):
    open(os.path.join(work, 'back.html'), 'w').write(BACK_PAGE)
    for case, entries, expected in (('title repeated 3 times', [ '#/home', '#/titulo?id=1', '#/titulo?id=1', '#/titulo?id=1' ], '#/home'),
                                    ('single title', [ '#/home', '#/titulo?id=1' ], '#/home'),
                                    ('same title with and without serverId', [ '#/home', '#/titulo?id=1&serverId=s', '#/titulo?id=1', '#/titulo?serverId=s&id=1' ], '#/home'),
                                    ('another title before', [ '#/titulo?id=2', '#/titulo?id=1', '#/titulo?id=1' ], '#/titulo?id=2')):
        errors = []
        ctx = browser.new_context(**{k: v for k, v in PLATFORMS['phone'].items() if k not in ('tv', 'legacy', 'firetv')})
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto('file://' + os.path.join(work, 'back.html'))
        for u in entries:
            pg.evaluate("u => history.pushState(null, '', u)", u)
        pg.tap('#voltar')
        pg.wait_for_function('window.__done === 1', timeout=5000)
        got = pg.evaluate('location.hash')
        check('back (phone): one tap on Voltar, %s -> %s' % (case, expected), got == expected and not errors, 'landed on ' + got)
        ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(REPO, 'qa-report'))
    ap.add_argument('--only', default='nav,focus,font,phone,back,streamings')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    work = tempfile.mkdtemp(prefix='fp-qa-')
    build(work)
    only = set(a.only.split(','))
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME)
        for name, fn in (('nav', nav_checks), ('focus', focus_checks), ('font', font_checks), ('phone', phone_checks), ('back', back_checks)):
            if name in only:
                fn(browser, work, a.out)
        if 'streamings' in only:
            streamings_checks(browser, work, a.out, sys.modules[__name__])
        browser.close()
    failed = [ r for r in results if not r['ok'] ]
    json.dump(results, open(os.path.join(a.out, 'report.json'), 'w'), indent=1, ensure_ascii=False)
    print('\n%d checks, %d failed. Screenshots and report.json in %s' % (len(results), len(failed), a.out))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
