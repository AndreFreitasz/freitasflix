// Runtime of Tizen 3 / Chromium 47 as far as scrolling and focus go (see README).
(() => {
  // Chromium 47: no Element.scroll*/options objects/scroll-behavior/focus options
  delete Element.prototype.scrollTo; delete Element.prototype.scrollBy; delete Element.prototype.scroll;
  const ws = window.scrollTo.bind(window), wb = window.scrollBy.bind(window);
  window.scrollTo = window.scroll = function (x, y) { if (typeof x === 'object') { window.__ignored = (window.__ignored||0)+1; return; } ws(x, y); };
  window.scrollBy = function (x, y) { if (typeof x === 'object') { window.__ignored = (window.__ignored||0)+1; return; } wb(x, y); };
  const sio = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (a) { sio.call(this, typeof a === 'object' ? true : a); };
  const real = document.documentElement.style;
  const fake = new Proxy(real, { has: (t, k) => k === 'scrollBehavior' || k === 'scroll-behavior' ? false : k in t,
                                 get: (t, k) => { const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; },
                                 set: (t, k, v) => { t[k] = v; return true; } });
  Object.defineProperty(document.documentElement, 'style', { get: () => fake, configurable: true });
  const nf = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function () { nf.call(this); };
})();
