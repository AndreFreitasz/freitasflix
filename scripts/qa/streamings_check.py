"""`streamings` check of qa.py: the real Streamings page (see bundle-streamings.cjs) with a mocked bridge."""
import json
import os
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '../..'))
TV = ['tv', 'tv-legacy', 'firetv']
THROTTLE = 4
MAX_GRID_CARDS = 8 * 7

# what has focus, and whether it is wholly on screen (below the header, inside its row)
STATE = r'''() => {
  const a = document.activeElement, box = a.querySelector('.fp-card__frame') || a, r = box.getBoundingClientRect();
  const header = document.querySelector('.fp-header'), hb = header && !header.contains(a) ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const sc = a.closest('.fp-scroller'), s = sc && sc.getBoundingClientRect();
  const row = a.closest('[data-row]'), line = a.closest('[data-line]');
  const out = [];
  if (r.top < hb - 2) out.push('top ' + Math.round(r.top) + ' above ' + Math.round(hb));
  if (r.bottom > vh + 2) out.push('bottom ' + Math.round(r.bottom) + ' below ' + vh);
  if (r.left < Math.max(-2, s ? s.left - 2 : -2) || r.right > Math.min(vw + 2, s ? s.right + 2 : vw + 2)) out.push('left ' + Math.round(r.left) + ' right ' + Math.round(r.right));
  return {
    key: a.getAttribute('data-fkey') || (a.textContent || a.tagName).trim().slice(0, 30), tag: a.tagName, cls: String(a.className).split(' ')[0],
    row: row ? +row.getAttribute('data-row') : null, line: line ? +line.getAttribute('data-line') : null,
    col: line ? [...line.children].indexOf(a) : null, cx: Math.round(r.left + r.width / 2), w: Math.round(r.width), out: out.join(', '),
    inHeader: !!a.closest('.fp-header'), inBar: !!a.closest('.fp-st-bar'), inHero: !!a.closest('.fp-st-hero'), inHead: !!a.closest('.fp-st-ghead'),
    cards: document.querySelectorAll('.fp-st a.fp-card:not(.fp-st-more)').length,
    y: Math.round(scrollY), hash: location.hash
  };
}'''

# keydown -> focus moved, and -> the frame after it (React's re-render of the window included)
PROBE = r'''
window.__lat = []; window.__long = [];
(() => {
  let t = null;
  addEventListener('keydown', e => { t = e.timeStamp; }, true);
  addEventListener('focusin', () => {
    if (t === null) return;
    const start = t; t = null; const s = { focus: performance.now() - start };
    requestAnimationFrame(() => setTimeout(() => { s.frame = performance.now() - start; window.__lat.push(s); }, 0));
  }, true);
  try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); } catch (e) { window.__long = null; }
  // first row painted
  const seen = () => {
    if (!document.querySelector('.fp-st-row a.fp-card')) return false;
    requestAnimationFrame(() => setTimeout(() => { window.__painted = performance.now(); }, 0));
    return true;
  };
  const mo = new MutationObserver(() => { if (seen()) mo.disconnect(); });
  mo.observe(document, { childList: true, subtree: true });
})();
'''


class Page:
    """One simulated device showing the fixture."""

    def __init__(self, q, browser, work, out, platform, scenario=None, throttle=None, hash_='', goto=True):
        self.q, self.out, self.platform, self.errors = q, out, platform, []
        p = q.PLATFORMS[platform]
        self.ctx = browser.new_context(**{k: v for k, v in p.items() if k not in ('tv', 'legacy', 'firetv')})
        if p.get('firetv'):
            self.ctx.add_init_script(open(os.path.join(work, 'firetv.js')).read()
                                     + "\ndocument.addEventListener('DOMContentLoaded', function () { FT.fireTvViewport(document, navigator.userAgent); });")
        self.ctx.add_init_script('window.FP_SCENARIO = %s;' % json.dumps(scenario or {}))
        self.ctx.add_init_script(PROBE)
        self.url = q.fixture(work, 'streamings', platform)
        if p.get('legacy'):
            path = self.url[len('file://'):]
            stubs = ''.join('<script src="file://%s"></script>' % s for s in (
                os.path.join(HERE, 'runtime', 'stub-chromium47.js'), os.path.join(REPO, 'src/lib/legacy/focusPreventScroll.js')))
            html = open(path).read().replace('<script src="streamings-app.js">', stubs + '<script src="streamings-app.js">')
            open(path, 'w').write(html)
        self.pg = self.ctx.new_page()
        self.pg.on('pageerror', lambda e: self.errors.append(str(e).split('\n')[0]))
        if throttle:
            self.ctx.new_cdp_session(self.pg).send('Emulation.setCPUThrottlingRate', {'rate': throttle})
        if goto:
            self.pg.goto(self.url + hash_)
            self.wait(400)

    def wait(self, ms):
        self.pg.wait_for_timeout(ms)

    def state(self):
        return self.pg.evaluate(STATE)

    def press(self, key, n=1, pause=60):
        for _ in range(n):
            self.pg.keyboard.press(key)
            self.wait(pause)
        return self.state()

    def shot(self, name):
        self.wait(250)
        path = os.path.join(self.out, 'streamings-%s-%s.png' % (self.platform, name))
        self.pg.screenshot(path=path)

    def close(self):
        self.ctx.close()


class Bad(list):
    def expect(self, ok, text):
        if not ok:
            self.append(text)

    def seen(self, s, tag):
        self.expect(not s['out'], '%s %s: focus not fully in view (%s)' % (tag, s['key'], s['out']))


def report(q, name, bad, page=None):
    errors = page.errors[:2] if page else []
    q.check('streamings ' + name, not bad and not errors, '; '.join(list(bad[:5]) + (['+%d more' % (len(bad) - 5)] if len(bad) > 5 else []) + errors))


def rows_nav(q, browser, work, out, platform):
    d = Page(q, browser, work, out, platform)
    bad = Bad()
    s = d.state()
    bad.expect(s['key'] == 'svc:netflix', 'opens on %s, expected svc:netflix' % s['key'])
    bad.expect(d.press('ArrowLeft')['key'] == 'svc:netflix', 'Left on the first service moves away')
    seen = {s['key']}
    for i in range(9):
        s = d.press('ArrowRight')
        seen.add(s['key'])
        bad.seen(s, 'bar')
    bad.expect(len(seen) == 10, 'service bar: %d of 10 options reachable (%s)' % (len(seen), sorted(seen)))
    bad.expect(d.press('ArrowRight')['key'] == s['key'], 'Right on the last option moves away')
    d.press('ArrowLeft', 9)
    s = d.press('ArrowDown')
    bad.expect(s['inHero'], 'Down from the bar goes to %s, not the highlight' % s['key'])
    bad.seen(s, 'hero')
    d.shot('rows-top')
    s = d.press('ArrowDown')
    bad.expect(s['row'] == 0, 'Down from the highlight goes to row %s' % s['row'])
    first = s['key']
    keys = {first}
    for i in range(20):
        s = d.press('ArrowRight')
        keys.add(s['key'])
        bad.seen(s, 'row 0 right %d' % (i + 1))
    bad.expect(len(keys) == 21 and s['key'] == 'seeall', 'row 0: %d of 21 cards reachable, ends on %s' % (len(keys), s['key']))
    bad.expect(d.press('ArrowRight')['key'] == 'seeall', 'Right on "Ver tudo" moves away')
    d.shot('rows-seeall')
    for i in range(20):
        s = d.press('ArrowLeft')
        bad.seen(s, 'row 0 left %d' % (i + 1))
    bad.expect(s['key'] == first, 'Left back ends on %s' % s['key'])
    bad.expect(d.press('ArrowLeft')['key'] == first, 'Left at the start of a row moves away')
    s = d.press('ArrowRight', 3)
    col_x, most = s['cx'], s['cards']
    for row in range(1, 11):
        s = d.press('ArrowDown')
        most = max(most, s['cards'])
        bad.expect(s['row'] == row, 'Down into row %d landed on row %s (%s)' % (row, s['row'], s['key']))
        bad.expect(abs(s['cx'] - col_x) < s['w'] / 2, 'row %d: column lost (x %d, was %d)' % (row, s['cx'], col_x))
        bad.seen(s, 'row %d' % row)
        if row == 5:
            d.shot('rows-middle')
    last = s['key']
    bad.expect(d.press('ArrowDown')['key'] == last, 'Down on the last row moves away')
    bad.seen(d.state(), 'last row')
    d.shot('rows-end')
    for row in range(9, -1, -1):
        s = d.press('ArrowUp')
        most = max(most, s['cards'])
        bad.expect(s['row'] == row, 'Up into row %d landed on row %s (%s)' % (row, s['row'], s['key']))
        bad.seen(s, 'up row %d' % row)
    s = d.press('ArrowUp')
    bad.expect(s['inHero'], 'Up from row 0 goes to %s' % s['key'])
    s = d.press('ArrowUp')
    bad.expect(s['inBar'], 'Up from the highlight goes to %s' % s['key'])
    bad.seen(s, 'bar again')
    s = d.press('ArrowUp')
    bad.expect(s['inHeader'], 'Up from the bar goes to %s, not the header' % s['key'])
    report(q, '%s rows: every service and row reachable, Down keeps the column, focus in view' % platform, bad, d)
    q.check('streamings %s rows: at most 5 rows of cards mounted (max %d cards of 220)' % (platform, most), most <= 100, str(most))

    # switching service with OK, then walking into it
    bad = Bad()
    d.press('ArrowDown')
    for i in range(10):
        if d.state()['key'] == 'svc:netflix':
            break
        d.press('ArrowLeft')
    s = d.press('ArrowRight', 3)
    bad.expect('s=netflix' in s['hash'], 'moving over a service switches it: ' + s['hash'])
    s = d.press('Enter', pause=500)
    bad.expect('s=max' in s['hash'] and s['key'] == 'svc:max', 'OK on HBO Max: focus %s, url %s' % (s['key'], s['hash']))
    bad.expect(d.pg.evaluate('history.length') <= 2, 'switching services piles up history entries')
    s = d.press('ArrowDown', 2)
    bad.expect(s['row'] == 0, 'after switching, Down Down lands on %s row %s' % (s['key'], s['row']))
    d.shot('rows-max')
    report(q, '%s service switch' % platform, bad, d)

    # "Voltar" from a title
    bad = Bad()
    d.press('ArrowDown', 4)
    before = d.press('ArrowRight', 5)
    d.press('Enter', pause=300)
    d.pg.evaluate('history.back()')
    d.wait(900)
    s = d.state()
    bad.expect((s['key'], s['row']) == (before['key'], before['row']), 'left %s row %s, came back on %s row %s' % (before['key'], before['row'], s['key'], s['row']))
    bad.seen(s, 'back')
    d.shot('rows-back')
    report(q, '%s Back from a title returns to the same card (rows)' % platform, bad, d)
    d.close()


def open_grid(d):
    """From a fresh page: first row, "Ver tudo"."""
    d.press('ArrowDown', 2)
    d.press('ArrowRight', 20, pause=40)
    d.press('Enter', pause=700)
    return d.state()


def walk_to_end(d, bad, limit=75, pause=90):
    s = d.state()
    col, most, stuck, visited = s['col'], s['cards'], 0, 1
    for i in range(limit):
        prev = s['line']
        s = d.press('ArrowDown', pause=pause)
        most = max(most, s['cards'])
        if s['line'] == prev:
            stuck += 1
            if stuck > 3:
                break
            d.wait(200)
            continue
        stuck, visited = 0, visited + 1
        bad.expect(s['line'] == prev + 1, 'Down from line %s went to line %s (%s)' % (prev, s['line'], s['key']))
        # the last line is short: the nearest card
        if s['line'] < 62:
            bad.expect(s['col'] == col, 'line %s: column %s, was %s' % (s['line'], s['col'], col))
        bad.seen(s, 'line %s' % s['line'])
    return s, most, visited


def grid_nav(q, browser, work, out, platform):
    d = Page(q, browser, work, out, platform)
    bad = Bad()
    s = open_grid(d)
    bad.expect('ver=trending' in s['hash'] and s['line'] == 0 and s['col'] == 0, '"Ver tudo" opens on %s line %s col %s (%s)' % (s['key'], s['line'], s['col'], s['hash']))
    d.shot('grid-top')
    bad.expect(d.press('ArrowLeft')['key'] == s['key'], 'Left at column 0 moves away')
    for i in range(7):
        s = d.press('ArrowRight')
        bad.seen(s, 'grid col %d' % (i + 1))
    bad.expect(s['col'] == 7, 'Right reaches column %s of 7' % s['col'])
    bad.expect(d.press('ArrowRight')['key'] == s['key'], 'Right at column 7 moves away')
    d.press('ArrowLeft', 4)
    s, most, visited = walk_to_end(d, bad)
    loaded = d.pg.evaluate("document.querySelector('.fp-st-ghead__count').textContent")
    bad.expect(loaded.startswith('500 ') and s['line'] == 62, 'reached line %s with "%s"' % (s['line'], loaded))
    d.shot('grid-end')
    report(q, '%s grid: 500 titles walked with Down (%d lines), column kept, focus in view' % (platform, visited), bad, d)
    q.check('streamings %s grid: mounted cards with 500 loaded %d <= %d' % (platform, most, MAX_GRID_CARDS), most <= MAX_GRID_CARDS, str(most))

    bad = Bad()
    for i in range(70):
        s = d.press('ArrowUp', pause=40)
        if s['inHead']:
            break
        bad.seen(s, 'up line %s' % s['line'])
    bad.expect(s['inHead'], 'Up from the grid ends on %s' % s['key'])
    head = {s['key']}
    for key in ['ArrowLeft'] * 4 + ['ArrowRight'] * 4:
        s = d.press(key)
        head.add(s['key'])
        bad.seen(s, 'grid header')
    bad.expect(len(head) == 4, 'grid header reachable: %s' % sorted(head))
    d.shot('grid-header')
    before = d.pg.evaluate('history.length')
    s = d.press('Enter', pause=700)
    bad.expect('sort=rating' in s['hash'] and d.pg.evaluate('history.length') == before, 'sort "Nota": url %s' % s['hash'])
    s = d.press('ArrowDown', pause=200)
    bad.expect(s['line'] == 0, 'Down after sorting lands on %s line %s' % (s['key'], s['line']))
    d.press('ArrowUp')
    d.press('ArrowLeft', 4)
    s = d.press('Enter', pause=900)
    bad.expect('ver=' not in s['hash'] and s['key'] == 'seeall' and s['row'] == 0, '"Voltar" button lands on %s row %s (%s)' % (s['key'], s['row'], s['hash']))
    report(q, '%s grid header: Voltar and sorting' % platform, bad, d)

    bad = Bad()
    d.press('Enter', pause=700)
    d.press('ArrowDown', 9, pause=150)
    before = d.press('ArrowRight', 3)
    d.press('Enter', pause=300)
    d.pg.evaluate('history.back()')
    d.wait(1200)
    s = d.state()
    bad.expect((s['key'], s['line']) == (before['key'], before['line']), 'left %s line %s, came back on %s line %s' % (before['key'], before['line'], s['key'], s['line']))
    bad.seen(s, 'back')
    d.shot('grid-back')
    report(q, '%s Back from a title returns to the same card (grid)' % platform, bad, d)
    d.close()


def pct(values, p):
    v = sorted(values)
    return v[min(len(v) - 1, int(round(p * (len(v) - 1))))] if v else 0


def hold(d, key, n, pause=50):
    """A held arrow: repeated keydowns, the next one right after the last is handled."""
    for _ in range(n):
        d.pg.keyboard.down(key)
        d.wait(pause)
    d.pg.keyboard.up(key)


def speed(q, browser, work, out):
    cold, inapp = [], []
    for i in range(5):
        d = Page(q, browser, work, out, 'firetv', throttle=THROTTLE, goto=False)
        d.pg.goto(d.url)
        d.pg.wait_for_function('window.__painted', timeout=20000)
        cold.append(d.pg.evaluate('window.__painted'))
        d.close()
        d = Page(q, browser, work, out, 'firetv', throttle=THROTTLE, hash_='#/inicio')
        d.pg.evaluate("""() => { window.__painted = 0; const t = performance.now();
            const seen = () => { if (!document.querySelector('.fp-st-row a.fp-card')) return requestAnimationFrame(seen);
              setTimeout(() => { window.__inapp = performance.now() - t; }, 0); };
            location.hash = '#/streamings?s=netflix&k=tv'; requestAnimationFrame(seen); }""")
        d.pg.wait_for_function('window.__inapp', timeout=20000)
        inapp.append(d.pg.evaluate('window.__inapp'))
        if i == 4:
            d.shot('speed-first-paint')
        d.close()
    q.check('streamings firetv x%d: first row painted, page load %.0f ms (max of 5; median %.0f) <= 1500' % (THROTTLE, max(cold), pct(cold, .5)), max(cold) <= 1500, str(cold))
    q.check('streamings firetv x%d: first row painted, tab switch %.0f ms (max of 5; median %.0f) <= 1500' % (THROTTLE, max(inapp), pct(inapp, .5)), max(inapp) <= 1500, str(inapp))

    def latency(d, label, cycle):
        """Presses the cycle until 60 presses moved the focus (one on an edge does not count)."""
        d.pg.evaluate('window.__lat = []')
        keys = []
        for i in range(120):
            d.press(cycle[i % len(cycle)], pause=150)
            d.wait(50)
            got = d.pg.evaluate('window.__lat.length')
            while len(keys) < got:
                keys.append(cycle[i % len(cycle)])
            if got >= 60:
                break
        lat = d.pg.evaluate('window.__lat')[:60]
        f, fr = [x['focus'] for x in lat], [x['frame'] for x in lat]
        v = [x['frame'] for x, k in zip(lat, keys) if k in ('ArrowUp', 'ArrowDown')]
        h = [x['frame'] for x, k in zip(lat, keys) if k in ('ArrowLeft', 'ArrowRight')]
        detail = ('n=%d; keydown->focus p50 %.0f p95 %.0f max %.0f ms; keydown->next frame p50 %.0f p95 %.0f max %.0f ms '
                  '(up/down p95 %.0f, left/right p95 %.0f)') % (len(lat), pct(f, .5), pct(f, .95), max(f or [0]), pct(fr, .5), pct(fr, .95), max(fr or [0]), pct(v, .95), pct(h, .95))
        print('INFO firetv x%d %s: %s' % (THROTTLE, label, detail))
        q.check('streamings firetv x%d %s: focus change p95 %.0f ms < 100 (%d presses; next frame p95 %.0f ms)' % (THROTTLE, label, pct(f, .95), len(lat), pct(fr, .95)),
                len(lat) >= 60 and pct(f, .95) < 100, detail)

    def long_tasks(d, label, fn):
        d.pg.evaluate('window.__long = []')
        fn()
        d.wait(600)
        tasks = d.pg.evaluate('window.__long')
        over = [t for t in tasks if t > 200]
        q.check('streamings firetv x%d %s: long tasks over 200 ms: %d (longest %d ms, %d over 50 ms)' % (THROTTLE, label, len(over), max(tasks or [0]), len(tasks)), not over, str(over))

    d = Page(q, browser, work, out, 'firetv', throttle=THROTTLE)
    d.wait(1500)
    d.press('ArrowDown', 2, pause=200)
    latency(d, 'rows', (['ArrowRight'] * 4 + ['ArrowDown'] + ['ArrowLeft'] * 3 + ['ArrowDown']) * 4 + (['ArrowRight'] * 4 + ['ArrowUp'] + ['ArrowLeft'] * 3 + ['ArrowUp']) * 4)
    d.press('ArrowUp', 9, pause=200)
    long_tasks(d, 'rows, holding Right then Down', lambda: (hold(d, 'ArrowRight', 25), hold(d, 'ArrowDown', 12), hold(d, 'ArrowUp', 12)))
    d.close()

    d = Page(q, browser, work, out, 'firetv', throttle=THROTTLE)
    d.wait(1500)
    open_grid(d)

    def load_all():
        for i in range(12):
            hold(d, 'ArrowDown', 15)
            d.wait(300)
            if d.state()['line'] == 62:
                break
    long_tasks(d, 'grid, holding Down while pages load up to 500', load_all)
    count = d.pg.evaluate("document.querySelector('.fp-st-ghead__count').textContent")
    q.check('streamings firetv grid under throttle: 500 titles loaded (%s)' % count, count.startswith('500 '), count)

    def top():
        hold(d, 'ArrowUp', 70, pause=30)
        d.wait(500)
        d.press('ArrowDown', pause=300)
    top()
    long_tasks(d, 'grid with 500 loaded, Down 40 then Right', lambda: (hold(d, 'ArrowDown', 40), hold(d, 'ArrowRight', 10), hold(d, 'ArrowLeft', 10)))
    d.shot('speed-grid')
    top()
    latency(d, 'grid with 500 loaded', ['ArrowDown'] * 20 + ['ArrowRight'] * 7 + ['ArrowUp'] * 10 + ['ArrowLeft'] * 7)
    d.close()


def requests(q, browser, work, out):
    """What the page asks the bridge for."""
    for platform in ('tv', 'tv-legacy'):
        # grid opened directly: the rows of the service are not needed for it
        bad = Bad()
        d = Page(q, browser, work, out, platform, hash_='#/streamings?s=netflix&k=tv&ver=g18')
        d.wait(600)
        calls = d.pg.evaluate('fpCalls')
        rows = [c for c in calls if c.split('?')[0].endswith('/api/streamings/netflix/tv')]
        title = d.pg.evaluate("document.querySelector('.fp-st-ghead__title').textContent")
        bad.expect(not rows and title == 'Drama', 'title "%s", asked %s' % (title, calls))
        report(q, '%s grid opened directly does not fetch the rows' % platform, bad, d)
        d.close()

        # back to the app half an hour later: the pages on screen stay as they are
        bad = Bad()
        d = Page(q, browser, work, out, platform)
        open_grid(d)
        s = d.press('ArrowDown', 6, pause=200)
        d.wait(500)
        calls = d.pg.evaluate('fpCalls.length')
        d.pg.evaluate("""() => { const now = Date.now; Date.now = () => now() + 31 * 60000;
            window.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); }""")
        d.wait(900)
        more = d.pg.evaluate("n => fpCalls.slice(n).filter(c => c.startsWith('/api/streamings'))", calls)
        after = d.state()
        bad.expect(s['line'] >= 3 and not more, 'line %s, refetched %s' % (s['line'], more))
        bad.expect(after['key'] == s['key'], 'focus moved from %s to %s' % (s['key'], after['key']))
        report(q, '%s grid: coming back to the app does not refetch the pages' % platform, bad, d)
        d.close()

    # rows: the idle fill never comes (held key, busy stick), so only the focus can complete a row
    bad = Bad()
    d = Page(q, browser, work, out, 'tv')
    d.wait(600)
    d.pg.evaluate('window.requestIdleCallback = () => 0')
    d.press('ArrowDown', 3, pause=200)  # highlight, rows 0 and 1: row 3 comes into the window
    n = d.pg.evaluate("document.querySelectorAll('.fp-st-row[data-row=\\'3\\'] a.fp-card').length")
    bad.expect(n == 8, 'row 3 entered the window with %d cards, expected 8' % n)
    s = d.press('ArrowDown', 2, pause=200)
    s = d.press('ArrowRight', 14)
    before = s
    bad.expect(s['row'] == 3 and s['col'] is None and s['tag'] == 'A', 'row %s, focus %s' % (s['row'], s['key']))
    s = d.press('ArrowRight', 8)
    bad.expect(s['key'] == 'seeall' and s['row'] == 3, 'Right ends on %s row %s, not "Ver tudo"' % (s['key'], s['row']))
    d.press('ArrowLeft', 6)
    before = d.state()
    d.press('Enter', pause=300)
    d.pg.evaluate('history.back()')
    d.wait(900)
    s = d.state()
    bad.expect((s['key'], s['row']) == (before['key'], before['row']), 'left %s row %s, came back on %s row %s' % (before['key'], before['row'], s['key'], s['row']))
    bad.seen(s, 'back')
    report(q, 'tv rows: 8 cards first, the focus completes the row, Voltar finds a card past the 8th', bad, d)
    d.close()


def edges(q, browser, work, out):
    for platform in ('tv', 'tv-legacy'):
        # empty service
        bad = Bad()
        d = Page(q, browser, work, out, platform, {'empty': True}, hash_='#/streamings?s=crunchyroll&k=movie')
        text = d.pg.evaluate("(document.querySelector('.fp-empty') || {}).textContent || ''")
        bad.expect(text == 'Nada aqui em Crunchyroll agora.', 'message "%s"' % text)
        d.shot('edge-empty')
        s = d.press('ArrowLeft')
        bad.expect(s['key'] == 'svc:globoplay', 'the service bar does not work: %s' % s['key'])
        report(q, '%s empty service' % platform, bad, d)
        d.close()

        for name, scenario in (('bridge 502', {'error': True}), ('bridge offline', {'offline': True})):
            bad = Bad()
            d = Page(q, browser, work, out, platform, scenario)
            d.wait(2000)  # one automatic retry first
            d.shot('edge-' + name.split()[-1])
            text = d.pg.evaluate("(document.querySelector('.fp-st-error') || {}).innerText || ''")
            bad.expect('Não deu para carregar agora.' in text and 'Tentar de novo' in text, 'message "%s"' % text)
            help_ = d.pg.evaluate("!!document.querySelector('.fp-bridge-help')")
            bad.expect(help_ == (name == 'bridge offline'), 'bridge help shown: %s' % help_)
            s = d.press('ArrowDown')
            bad.expect(s['key'] == 'Tentar de novo', 'Down reaches %s, not "Tentar de novo"' % s['key'])
            d.pg.evaluate('window.FP_SCENARIO.error = window.FP_SCENARIO.offline = false')
            d.press('Enter', pause=900)
            s = d.state()
            bad.expect(d.pg.evaluate("document.querySelectorAll('.fp-st-row').length") == 11 and s['tag'] != 'BODY', 'retry: focus %s' % s['key'])
            report(q, '%s %s and retry' % (platform, name), bad, d)
            d.close()

        # grid: first page fails / empty
        bad = Bad()
        d = Page(q, browser, work, out, platform, {'fail': {'1': True}}, hash_='#/streamings?s=netflix&k=tv&ver=popular')
        d.wait(2000)
        d.shot('edge-grid-error')
        s = d.press('ArrowDown')
        bad.expect(s['key'] == 'Tentar de novo', 'Down reaches %s' % s['key'])
        d.pg.evaluate('window.FP_SCENARIO.fail = {}')
        s = d.press('Enter', pause=900)
        bad.expect(s['tag'] != 'BODY', 'focus lost after retry')
        s = d.press('ArrowDown')
        bad.expect(s['line'] is not None, 'cannot get into the grid after retry: %s' % s['key'])
        report(q, '%s grid first page error and retry' % platform, bad, d)
        d.close()

        # grid: page 3 fails mid-scroll
        bad = Bad()
        d = Page(q, browser, work, out, platform, {'fail': {'3': True}})
        open_grid(d)
        for i in range(10):
            d.press('ArrowDown', pause=200)
        d.wait(1800)
        d.press('ArrowDown', 3, pause=200)
        count = d.pg.evaluate("document.querySelector('.fp-st-ghead__count').textContent")
        bad.expect(count.startswith('40 '), 'loaded cards did not stay: %s' % count)
        d.shot('edge-grid-page-failed')
        for i in range(8):
            if d.state()['cls'] == 'fp-card' and 'Tentar' in d.state()['key']:
                break
            d.press('ArrowRight')
        s = d.state()
        bad.expect('Tentar' in s['key'], 'retry card not reached, focus on %s' % s['key'])
        bad.seen(s, 'retry card')
        d.shot('edge-grid-retry-focus')
        calls = d.pg.evaluate("fpCalls.filter(c => c.includes('page=3')).length")
        bad.expect(calls <= 2, 'the failed page was asked %d times without a retry' % calls)
        d.pg.evaluate('window.FP_SCENARIO.fail = {}')
        d.press('Enter', pause=900)
        s = d.press('ArrowDown', pause=300)
        count = d.pg.evaluate("document.querySelector('.fp-st-ghead__count').textContent")
        bad.expect(not count.startswith('40 ') and s['line'] is not None, 'after retry: %s, focus %s' % (count, s['key']))
        report(q, '%s grid page fails mid-scroll, retry card' % platform, bad, d)
        d.close()

        # grid: Down held past the end while the next page is slow
        bad = Bad()
        d = Page(q, browser, work, out, platform)
        open_grid(d)
        d.pg.evaluate('window.FP_SCENARIO.delay = 3000')
        trail = [d.press('ArrowDown', pause=80) for _ in range(12)]
        s = trail[-1]
        lost = [t['key'] for t in trail if t['line'] is None]
        bad.expect(not lost, 'focus left the grid to %s' % lost[:3])
        d.shot('edge-grid-slow-page')
        d.wait(3500)
        after = d.press('ArrowDown', pause=300)
        bad.expect(after['line'] == s['line'] + 1, 'after the page arrives Down goes from line %s to %s' % (s['line'], after['line']))
        report(q, '%s grid: Down past the end while the next page is loading' % platform, bad, d)
        d.close()

        # long titles, no poster, no backdrop
        bad = Bad()
        d = Page(q, browser, work, out, platform, {'heroLong': True})
        d.shot('edge-long-hero')
        hero = d.pg.evaluate("""() => { const h = document.querySelector('.fp-st-hero').getBoundingClientRect(), r = document.querySelector('.fp-st-rows').getBoundingClientRect();
            const w = [...document.querySelectorAll('.fp-st-hero *')].reduce((m, e) => Math.max(m, e.getBoundingClientRect().right), 0);
            return { heroBottom: Math.round(h.bottom), rowsTop: Math.round(r.top), right: Math.round(w), vw: innerWidth }; }""")
        bad.expect(hero['right'] <= hero['vw'], 'highlight overflows sideways: %s' % hero)
        bad.expect(hero['rowsTop'] >= hero['heroBottom'] - 2, 'rows overlap the highlight: %s' % hero)
        d.press('ArrowDown', 2)
        d.press('ArrowRight')
        d.shot('edge-long-card')
        d.press('ArrowRight', 2)
        d.shot('edge-long-word')
        d.press('ArrowRight', 2)
        d.shot('edge-no-poster')
        spill = 0
        for i in (2, 4):  # the very long title and the word with no space, focused (their plate shows)
            card = d.pg.locator('.fp-st-row[data-row="0"] a.fp-card').nth(i - 1)
            card.evaluate('e => e.focus()')
            d.wait(500)
            spill += card.evaluate("""c => { const f = c.querySelector('.fp-card__frame').getBoundingClientRect();
                return [...c.querySelectorAll('.fp-plate span')].some(e => { const r = e.getBoundingClientRect();
                    return r.right > f.right + 1 || r.left < f.left - 1 || r.top < f.top - 1 || r.bottom > f.bottom + 1 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow === 'visible'; }) ? 1 : 0; }""")
        bad.expect(not spill, '%d card titles spill out of their poster' % spill)
        sw = d.pg.evaluate('[document.documentElement.scrollWidth, innerWidth]')
        bad.expect(sw[0] <= sw[1] + 1, 'page scrolls sideways %s' % sw)
        report(q, '%s very long titles and title without poster' % platform, bad, d)
        d.close()

        bad = Bad()
        d = Page(q, browser, work, out, platform, {'noBackdrop': True})
        bad.expect(d.pg.evaluate("!document.querySelector('.fp-st-hero')"), 'highlight shown without a backdrop')
        s = d.press('ArrowDown')
        bad.expect(s['row'] == 0, 'Down goes to %s' % s['key'])
        report(q, '%s no backdrop: highlight hidden' % platform, bad, d)
        d.close()


# neighbours in the same group must not overlap, and must keep a space (no flex gap on Chromium 47)
OVERLAP = r'''() => {
  const bad = [];
  for (const sel of ['.fp-st-services > *', '.fp-st-kind > *', '.fp-st-ghead__sort > *', '.fp-st-row[data-row="0"] .fp-scroller > *', '.fp-st-line:first-child > *', '.fp-st-hero > *', '.fp-st-hero__acts > *', '.fp-st-bar > *', '.fp-st-ghead > *']) {
    const boxes = [...document.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(r => r.width);
    for (let i = 1; i < boxes.length; i++) for (let j = 0; j < i; j++) {
      const a = boxes[j], b = boxes[i];
      if (a.right - b.left > 1 && b.right - a.left > 1 && a.bottom - b.top > 1 && b.bottom - a.top > 1) { bad.push(sel + ' ' + j + '/' + i); break; }
    }
  }
  return bad;
}'''

# looks of an element, to see that focus changes it
LOOK = r'''e => [e, ...e.querySelectorAll('.fp-card__frame, .fp-st-more__body, .fp-st-more__icon')].map(n => { const c = getComputedStyle(n);
  return [c.transform, c.boxShadow, c.backgroundColor, c.backgroundImage, c.color, c.borderColor, c.outlineStyle].join('|'); }).join('#')'''


def looks(q, browser, work, out):
    for platform in TV:
        for view, hash_, targets in (
                ('rows', '', [('service', '.fp-st-svc:not(.is-on)'), ('service-on', '.fp-st-svc.is-on'), ('kind', '.fp-st-kind__opt:not(.is-on)'), ('kind-on', '.fp-st-kind__opt.is-on'),
                              ('hero-button', '.fp-st-hero__btn'), ('card', '.fp-st-row a.fp-card:nth-child(2)'), ('seeall', '.fp-st-row a.fp-st-more')]),
                ('grid', '#/streamings?s=netflix&k=tv&ver=popular', [('grid-back', '.fp-st-ghead__back'), ('sort', '.fp-st-sort:not(.is-on)'), ('sort-on', '.fp-st-sort.is-on'), ('grid-card', '.fp-st-line a.fp-card:nth-child(2)')])):
            d = Page(q, browser, work, out, platform, hash_=hash_)
            d.wait(500)
            over = d.pg.evaluate(OVERLAP)
            q.check('streamings %s %s: nothing overlaps' % (platform, view), not over and not d.errors, str(over[:4] + d.errors[:2]))
            d.shot('layout-' + view)
            for name, sel in targets:
                el = d.pg.locator(sel).first
                el.evaluate('e => e.blur()')
                d.pg.evaluate('document.activeElement.blur(); window.scrollTo(0, 0)')
                d.wait(350)
                before = el.evaluate(LOOK)
                el.evaluate('e => e.focus()')
                d.wait(400)
                after = el.evaluate(LOOK)
                r = el.bounding_box()
                zoom = d.pg.evaluate('innerWidth')
                # firetv lays out at 1920 in a 960 viewport: clip is in layout px there
                zh = d.pg.evaluate('innerHeight')
                x, y = max(0, r['x'] - 30), max(0, r['y'] - 30)
                clip = {'x': x, 'y': y, 'width': min(r['width'] + 60, zoom - x), 'height': min(r['height'] + 60, zh - y)}
                path = os.path.join(out, 'streamings-%s-focus-%s.png' % (platform, name))
                if platform == 'firetv':  # Playwright cannot clip the 1920 layout inside the 960 viewport: whole screen
                    d.pg.screenshot(path=path)
                elif clip['width'] > 0 and clip['height'] > 0:
                    d.pg.screenshot(path=path, clip=clip)
                ok = before != after
                extra = ''
                if 'card' in name:
                    st = el.evaluate("""a => { const c = getComputedStyle(a), f = getComputedStyle(a.querySelector('.fp-card__frame'));
                        return [c.outlineStyle, c.boxShadow, f.transform, f.boxShadow]; }""")
                    ok = st[0] in ('none', '') and st[1] == 'none' and st[2] != 'none' and '139, 92, 246' in st[3]
                    extra = str(st)
                q.check('streamings %s focus look %s' % (platform, name), ok, extra or 'focusing changes nothing')
            d.close()


def sofa(q, browser, work, out):
    """Other things someone with the remote does."""
    for platform in TV:
        bad = Bad()
        d = Page(q, browser, work, out, platform, {'delay': 1500})
        s = d.press('ArrowDown')
        d.wait(2000)
        s = d.state()
        bad.expect(s['inBar'] or s['inHero'], 'Down while loading leaves focus on %s' % s['key'])
        d.pg.evaluate('window.FP_SCENARIO.delay = 0')
        s = d.press('ArrowDown')
        bad.expect(s['inHero'], 'Down after loading goes to %s' % s['key'])
        for key in ('ArrowLeft', 'ArrowRight'):
            s = d.press(key)
            bad.expect(s['inHero'], '%s on the highlight button jumps to %s' % (key, s['key']))
        d.press('ArrowUp', 2)
        s = d.press('ArrowDown')
        bad.expect(s['inBar'], 'header then Down goes to %s' % s['key'])
        report(q, '%s remote while loading, on the highlight, through the header' % platform, bad, d)

        bad = Bad()
        d.press('ArrowDown', 10)
        d.press('ArrowRight', 20, pause=40)
        before = d.state()
        s = d.press('Enter', pause=700)
        bad.expect(before['key'] == 'seeall' and s['line'] == 0, '"Ver tudo" of row %s opens on line %s' % (before['row'], s['line']))
        title = d.pg.evaluate("document.querySelector('.fp-st-ghead__title').textContent")
        bad.expect(title == 'Comédia' or before['row'] != 4, 'grid title %s' % title)
        d.pg.evaluate('history.back()')
        d.wait(1000)
        s = d.state()
        bad.expect((s['key'], s['row']) == ('seeall', before['row']), 'remote Back from the grid: left row %s, came back on %s row %s' % (before['row'], s['key'], s['row']))
        bad.seen(s, 'back')
        report(q, '%s remote Back from a grid opened on row %s' % (platform, before['row']), bad, d)
        d.close()

    # Samsung pointer: wheel-scroll far, then go back to the arrows
    for view in ('rows', 'grid'):
        bad = Bad()
        d = Page(q, browser, work, out, 'tv', hash_='' if view == 'rows' else '#/streamings?s=netflix&k=tv&ver=popular')
        d.wait(500)
        d.press('ArrowDown', 1 if view == 'grid' else 2)
        d.pg.mouse.move(900, 500)
        d.pg.mouse.move(920, 520)
        for _ in range(8 if view == 'rows' else 5):
            d.pg.mouse.wheel(0, 500)
            d.wait(150)
        d.wait(500)
        s = d.state()
        d.shot('pointer-%s-wheel' % view)
        lost = s['tag'] == 'BODY'
        y = s['y']
        s = d.press('ArrowDown', pause=500)
        d.shot('pointer-%s-arrow' % view)
        bad.expect(s['tag'] != 'BODY' and not s['out'], 'after the wheel (focused card removed: %s, scrollY %d) Down leaves focus on %s, scrollY %d %s' % (lost, y, s['tag'] + ' ' + s['key'][:20], s['y'], s['out']))
        report(q, 'tv %s: arrows after scrolling with the pointer' % view, bad, d)
        d.close()


def touch(q, browser, work, out):
    for platform in ('phone', 'desktop'):
        d = Page(q, browser, work, out, platform)
        bad = Bad()

        def click(sel):
            el = d.pg.locator(sel).first
            el.tap() if platform == 'phone' else el.click()
            d.wait(500)

        def width(tag):
            sw, iw = d.pg.evaluate('[document.documentElement.scrollWidth, innerWidth]')
            bad.expect(sw <= iw + 1 and iw == q.PLATFORMS[platform]['viewport']['width'], '%s: scrollWidth %d, innerWidth %d' % (tag, sw, iw))
            d.shot(tag)
        width('rows')
        click('.fp-st-svc[data-fkey="svc:apple"]')
        bad.expect('s=apple' in d.pg.url, 'tap on Apple TV+: ' + d.pg.url)
        click('[data-fkey="kind:movie"]')
        bad.expect('k=movie' in d.pg.url, 'tap on Filmes: ' + d.pg.url)
        click('.fp-st-row a.fp-st-more')
        bad.expect('ver=trending' in d.pg.url, 'tap on "Ver tudo": ' + d.pg.url)
        width('grid')
        click('.fp-st-sort:not(.is-on)')
        bad.expect('sort=' in d.pg.url, 'tap on a sort chip: ' + d.pg.url)
        click('.fp-st-line a.fp-card')
        bad.expect('#/catalogo' in d.pg.url or '#/titulo' in d.pg.url, 'tap on a grid card: ' + d.pg.url)
        d.pg.evaluate('history.back()')
        d.wait(700)
        click('.fp-st-ghead__back')
        bad.expect('ver=' not in d.pg.url, 'tap on "Voltar": ' + d.pg.url)
        click('.fp-st-hero__btn')
        bad.expect('#/catalogo' in d.pg.url or '#/titulo' in d.pg.url, 'tap on "Ver detalhes": ' + d.pg.url)
        report(q, '%s taps work, no sideways overflow' % platform, bad, d)
        d.close()


def streamings_checks(browser, work, out, q):
    subprocess.run(['node', os.path.join(HERE, 'bundle-streamings.cjs'), os.path.join(work, 'streamings-app.js')], check=True, cwd=REPO)
    steps = [('rows-' + p, lambda p=p: rows_nav(q, browser, work, out, p)) for p in TV]
    steps += [('grid-' + p, lambda p=p: grid_nav(q, browser, work, out, p)) for p in TV]
    steps += [('looks', lambda: looks(q, browser, work, out)), ('requests', lambda: requests(q, browser, work, out)), ('edges', lambda: edges(q, browser, work, out)),
              ('sofa', lambda: sofa(q, browser, work, out)), ('touch', lambda: touch(q, browser, work, out)), ('speed', lambda: speed(q, browser, work, out))]
    for name, step in steps:
        try:
            step()
        except Exception as e:  # one broken step must not hide the others
            q.check('streamings %s ran to the end' % name, False, str(e).split('\n')[0])
