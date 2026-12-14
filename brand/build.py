"""Regenerate every Freitas+ brand PNG from brand/freitas-f.svg (the Play-F mark).

    python3 brand/build.py

Needs Python with Pillow + numpy + playwright and a Chrome/Chromium binary
(CHROME env var, default /usr/bin/google-chrome). Renders in headless Chrome so
gradients and antialiasing match at every size, then writes into the repo:

- src/assets/freitas/logo.png, logo-large.png      F mark + "REITAS" (brand/reitas.png), transparent
- src/assets/freitas/icon-transparent.png          F mark alone (also the loading animation)
- src/assets/freitas/favicons/favicon.png, .ico    F mark alone
- src/assets/freitas/favicons/touchicon*.png       F on the violet-glow background, square
- tizen/icon.png, android/res/mipmap-*/ic_launcher*.png
                                                   same, keeping each file's shape (square,
                                                   rounded square or circle, read from the old file)
- android/res/drawable-xhdpi/freitas_banner.png    wordmark centred on the dark background
"""
import base64
import io
import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SVG = (ROOT / 'brand/freitas-f.svg').read_text()
REITAS = ROOT / 'brand/reitas.png'

# Glyph box of the F inside the 100x100 viewBox (path spans x 22..88, y 8..92).
F_X0, F_X1, F_Y0, F_Y1 = 21, 89, 7, 93

BACKGROUND = ('radial-gradient(120% 90% at 50% 0%, #4c1d95 0%, #160b2e 45%, #0b0714 75%)')


def _data_url(png_bytes):
    return 'data:image/png;base64,' + base64.b64encode(png_bytes).decode()


def render(page, html, w, h, transparent=True):
    page.set_viewport_size({'width': w, 'height': h})
    page.set_content(f'<html><body style="margin:0;background:transparent">{html}</body></html>')
    page.wait_for_timeout(50)
    png = page.screenshot(omit_background=transparent, clip={'x': 0, 'y': 0, 'width': w, 'height': h})
    return Image.open(io.BytesIO(png)).convert('RGBA')


def mark(page, size):
    """The F alone, centred in a size x size transparent square."""
    return render(page, f'<div style="width:{size}px;height:{size}px">'
                        f'{SVG.replace("<svg ", f"<svg width={size} height={size} ")}</div>', size, size)


def icon(page, size):
    """The F on the violet-glow background, full square (shape is applied later)."""
    inner = int(size * 0.62)
    shadow = max(1, size // 30)
    return render(page, f'<div style="width:{size}px;height:{size}px;background:{BACKGROUND};display:flex;'
                        f'align-items:center;justify-content:center">'
                        f'<div style="width:{inner}px;height:{inner}px;filter:drop-shadow(0 {shadow}px {shadow * 3}px '
                        f'rgba(124,58,237,.45))">{SVG.replace("<svg ", f"<svg width={inner} height={inner} ")}</div></div>',
                  size, size, transparent=False)


def wordmark(page, height):
    """F mark + REITAS, transparent; the F's glyph height matches the letters' cap height."""
    reitas = Image.open(REITAS).convert('RGBA')
    bbox = reitas.getbbox()  # letters only
    cap = bbox[3] - bbox[1]
    scale = height / reitas.height
    cap_px, top_px = cap * scale, bbox[1] * scale
    unit = cap_px / (F_Y1 - F_Y0)            # px per viewBox unit so the F matches the cap height
    box = 100 * unit
    f_img = mark(page, int(round(box)))
    f_img = f_img.crop((int(F_X0 * unit), int(F_Y0 * unit), int(F_X1 * unit), int(F_Y1 * unit)))
    letters = reitas.resize((int(reitas.width * scale), height), Image.LANCZOS)
    gap = int(round(height * 0.06))
    out = Image.new('RGBA', (f_img.width + gap + letters.width, height), (0, 0, 0, 0))
    out.alpha_composite(f_img, (0, int(round(top_px))))
    out.alpha_composite(letters, (f_img.width + gap, 0))
    return out


def shape_of(path):
    a = np.asarray(Image.open(path).convert('RGBA'))[..., 3]
    h, w = a.shape
    if a[0, 0] > 0:
        return 'square', 0
    r = 0
    while r < w // 2 and a[0, r] == 0:
        r += 1
    return ('circle', 0) if r >= w * 0.3 else ('rounded', r)


def masked(img, shape, r):
    if shape == 'square':
        return img
    w, h = img.size
    s = 4
    m = Image.new('L', (w * s, h * s), 0)
    d = ImageDraw.Draw(m)
    if shape == 'circle':
        d.ellipse((0, 0, w * s - 1, h * s - 1), fill=255)
    else:
        d.rounded_rectangle((0, 0, w * s - 1, h * s - 1), radius=int(r * s), fill=255)
    img = img.copy()
    img.putalpha(m.resize((w, h), Image.LANCZOS))
    return img


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'))
        page = browser.new_page()
        assets = ROOT / 'src/assets/freitas'

        wordmark(page, 300).save(assets / 'logo-large.png')
        wordmark(page, 120).save(assets / 'logo.png')

        mark(page, 512).save(assets / 'icon-transparent.png')
        mark(page, 64).save(assets / 'favicons/favicon.png')
        mark(page, 256).save(assets / 'favicons/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])

        for name in ['touchicon.png', 'touchicon72.png', 'touchicon114.png', 'touchicon144.png', 'touchicon512.png']:
            path = assets / 'favicons' / name
            w = Image.open(path).width
            icon(page, w).save(path)

        shaped = [ROOT / 'tizen/icon.png'] + sorted((ROOT / 'android/res').glob('mipmap-*/ic_launcher*.png'))
        for path in shaped:
            w = Image.open(path).width
            shape, r = shape_of(path)
            masked(icon(page, w), shape, r).save(path)

        banner_path = ROOT / 'android/res/drawable-xhdpi/freitas_banner.png'
        bw, bh = Image.open(banner_path).size
        banner = render(page, f'<div style="width:{bw}px;height:{bh}px;background:{BACKGROUND}"></div>', bw, bh,
                        transparent=False)
        wm = wordmark(page, int(bh * 0.36))
        banner.alpha_composite(wm, ((bw - wm.width) // 2, (bh - wm.height) // 2))
        banner.convert('RGB').save(banner_path)

        browser.close()
    print('brand assets written')


if __name__ == '__main__':
    main()
