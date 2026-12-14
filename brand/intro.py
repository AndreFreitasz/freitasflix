"""Render the Freitas+ intro vignette: src/assets/freitas/intro.mp4 (3.5 s, 1920x1080, 60 fps, with sound).

    python3 brand/intro.py

FREITAS assembles letter by letter (R E I T A S), the purple Play-F slides in last
on a deep bass hit, a purple brush stroke crosses "REITAS" (the F stays clear), the
logo holds, then fades to black. Needs Pillow, numpy, scipy and ffmpeg.
"""
import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / 'src/assets/freitas'
W, H, FPS, DUR = 1920, 1080, 60, 3.5
K = W / 1280                      # every pixel size below was designed at 1280x720
N = int(FPS * DUR)
T_HIT = 1.85          # moment the F locks in (bass hit)
SR = 48000

# ---------- letters ----------
reitas = Image.open(REPO / 'brand/reitas.png').convert('RGBA')


def split_letters(img):
    """Each letter as its own full-canvas layer: pixels go to the nearest solid glyph."""
    from scipy import ndimage
    arr = np.asarray(img)
    lab, n = ndimage.label(arr[..., 3] > 128)
    _, (iy, ix) = ndimage.distance_transform_edt(lab == 0, return_indices=True)
    owner = lab[iy, ix]
    order = sorted(range(1, n + 1), key=lambda k: ndimage.find_objects(lab)[k - 1][1].start)
    out = []
    for k in order:
        layer = arr.copy()
        layer[..., 3] = np.where(owner == k, arr[..., 3], 0)
        out.append(Image.fromarray(layer, 'RGBA'))
    return out


logo = Image.open(REPO / 'src/assets/freitas/logo-large.png').convert('RGBA')
f_w = logo.width - reitas.width - int(round(300 * 0.06))
F = logo.crop((0, 0, f_w, logo.height)).crop(logo.crop((0, 0, f_w, logo.height)).getbbox())

SCALE = 0.62 * K                                   # wordmark height 300 -> 186 px
LH = int(300 * SCALE)
letters = [l.resize((int(reitas.width * SCALE), LH), Image.LANCZOS) for l in split_letters(reitas)]
F_img = F.resize((int(F.width * SCALE), int(F.height * SCALE)), Image.LANCZOS)
f_top = logo.crop((0, 0, f_w, logo.height)).getbbox()[1] * SCALE
GAP = int(300 * 0.06 * SCALE)
total_w = F_img.width + GAP + int(reitas.width * SCALE)
X0 = (W - total_w) // 2
Y0 = (H - LH) // 2
LX = X0 + F_img.width + GAP          # every letter layer is drawn here (layers keep their own position)
xs = [LX] * len(letters)
F_X, F_Y = X0, int(Y0 + f_top)


T_BRUSH, BRUSH_DUR = T_HIT + 0.10, 0.38


def make_brush():
    """A purple paint stroke: ragged edges, bristle streaks, dry-brush tail."""
    rng = np.random.default_rng(11)
    x0, x1 = LX - int(12 * K), LX + int(reitas.width * SCALE) + int(40 * K)
    bw, bh = x1 - x0, int(LH * 0.30)
    pad = bh
    hh, ww = bh + 2 * pad, bw
    xs_ = np.arange(ww)

    def smooth_noise(n, k):
        v = rng.standard_normal(n // k + 3)
        return np.interp(np.arange(n) / k, np.arange(v.size), v)

    u = xs_ / ww
    taper = np.clip(u / 0.06, 0, 1) ** 0.6 * np.clip((1 - u) / 0.22, 0.15, 1)
    top = pad + bh * (1 - taper) / 2 + (smooth_noise(ww, 18) * 3 + smooth_noise(ww, 4) * 1.2) * K
    bot = pad + bh - bh * (1 - taper) / 2 + (smooth_noise(ww, 18) * 3 + smooth_noise(ww, 4) * 1.2) * K
    yy = np.arange(hh)[:, None]
    inside = np.clip(np.minimum(yy - top[None, :], bot[None, :] - yy) / (2.5 * K) + 0.5, 0, 1)
    rows = rng.random(hh)
    streak = np.interp(np.arange(hh), np.arange(hh), np.convolve(rows, np.ones(3) / 3, mode='same'))
    bristle = 0.9 + 0.1 * streak[:, None]
    dry = np.clip((1 - u) / 0.25, 0, 1)[None, :]
    gaps = (rng.random((hh, 1)) < (1 - dry) * 0.9)
    alpha = inside * bristle * np.where(gaps, 0.1, 1) * 1.0
    c0, c1, c2 = np.array([192, 132, 252]), np.array([139, 92, 246]), np.array([91, 33, 182])
    k = u[None, :, None]
    rgb = np.where(k < 0.5, c0 * (1 - k * 2) + c1 * (k * 2), c1 * (1 - (k - 0.5) * 2) + c2 * ((k - 0.5) * 2))
    rgb = rgb * (0.9 + 0.1 * streak[:, None, None])
    rgba = np.dstack([np.broadcast_to(rgb, (hh, ww, 3)), alpha[..., None] * 255]).astype(np.uint8)
    img = Image.fromarray(rgba, 'RGBA').rotate(-4, resample=Image.BICUBIC, expand=True)
    y = int(Y0 + LH * 0.56 - img.height / 2)
    return img, x0, y


BRUSH, BRUSH_X, BRUSH_Y = make_brush()


def brush_layer(t):
    p = (t - T_BRUSH) / BRUSH_DUR
    if p <= 0:
        return None
    p = ease_out(p)
    w = BRUSH.width
    edge = int(w * p)
    a = np.asarray(BRUSH).copy()
    ramp = np.clip((edge - np.arange(w)) / (24.0 * K), 0, 1)
    a[..., 3] = (a[..., 3] * ramp[None, :]).astype(np.uint8)
    return Image.fromarray(a, 'RGBA')


def ease_out(t):
    t = min(max(t, 0), 1)
    return 1 - (1 - t) ** 3


def with_alpha(img, a):
    if a >= 1:
        return img
    out = img.copy()
    out.putalpha(Image.eval(img.getchannel('A'), lambda v: int(v * max(a, 0))))
    return out


_YY, _XX = np.mgrid[0:H, 0:W].astype(np.float32)
_FALLOFF = np.clip(1 - np.sqrt(((_XX - W / 2) / W) ** 2 * 1.4 + ((_YY - H / 2) / H) ** 2) / 0.55, 0, 1) ** 2
_BASE = np.array([11, 9, 16], np.float32)
_GLOW = np.array([76, 29, 149], np.float32)


def background(t):
    """Near-black with a violet glow that blooms when the F lands."""
    k = 0.18 + (0.55 * math.exp(-max(t - T_HIT, 0) * 2.2) if t >= T_HIT else 0.18 * ease_out(t / T_HIT))
    m = (_FALLOFF * k)[..., None]
    rgb = _BASE * (1 - m) + _GLOW * m
    return Image.fromarray(rgb.astype(np.uint8), 'RGB').convert('RGBA')


def ease_out_quint(t):
    t = min(max(t, 0), 1)
    return 1 - (1 - t) ** 5


def ease_out_expo(t):
    t = min(max(t, 0), 1)
    return 1 if t >= 1 else 1 - 2 ** (-10 * t)


def paste(canvas, img, x, y):
    """Composite at a sub-pixel position (no 1-px stair-stepping at the slow end of a move)."""
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    if fx or fy:
        img = img.transform((img.width + 1, img.height + 1), Image.AFFINE, (1, 0, -fx, 0, 1, -fy),
                            resample=Image.BILINEAR)
    canvas.alpha_composite(img, (ix, iy), (max(0, -ix), max(0, -iy)))


LETTER_START, LETTER_STAGGER, LETTER_DUR = 0.22, 0.14, 0.6
F_DUR = 0.45


def scene(t):
    """One instant of the intro (no motion blur)."""
    canvas = background(t)

    for j, (l, lx) in enumerate(zip(letters, xs)):
        p = (t - (LETTER_START + j * LETTER_STAGGER)) / LETTER_DUR
        if p <= 0:
            continue
        dy = (1 - ease_out_quint(p)) * 70 * K
        paste(canvas, with_alpha(l, ease_out(min(p / 0.55, 1))), lx, Y0 + dy)

    # the F, last: a long, soft slide in from the left that settles exactly on its place
    p = (t - (T_HIT - F_DUR)) / F_DUR
    if p > 0:
        dx = (1 - ease_out_expo(p)) * -340 * K
        if p < 0.85:  # faint trail while it moves fast
            trail = with_alpha(F_img, 0.22 * (1 - p)).filter(ImageFilter.GaussianBlur(10 * K))
            paste(canvas, trail, F_X + dx - 50 * K * (1 - p), F_Y)
        paste(canvas, with_alpha(F_img, ease_out(min(p / 0.4, 1))), F_X + dx, F_Y)

    b = brush_layer(t)
    if b is not None:
        canvas.alpha_composite(b, (BRUSH_X, BRUSH_Y))

    if t >= T_HIT:  # soft violet bloom behind the F as it locks
        k = t - T_HIT
        fx = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(fx)
        cx, cy = F_X + F_img.width * 0.55, F_Y + F_img.height * 0.55
        r = (60 + k * 500) * K
        a = int(150 * math.exp(-k * 5))
        if a > 1:
            d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(139, 92, 246, a // 3))
            canvas.alpha_composite(fx.filter(ImageFilter.GaussianBlur(40 * K)))

    if t > 3.1:
        canvas = Image.blend(canvas, Image.new('RGBA', (W, H), (0, 0, 0, 255)), ease_out((t - 3.1) / 0.4))
    return canvas.convert('RGB')


def moving(t):
    last_letter_end = LETTER_START + 5 * LETTER_STAGGER + LETTER_DUR
    return t < max(last_letter_end, T_HIT) + 0.05 or T_BRUSH <= t <= T_BRUSH + BRUSH_DUR


def frame(i):
    """A video frame; while things move, three sub-frames are averaged (soft motion blur)."""
    t = i / FPS
    if not moving(t):
        return scene(t)
    dt = 1 / (FPS * 3)
    acc = sum(np.asarray(scene(t + o * dt), np.float32) for o in (-1, 0, 1)) / 3
    return Image.fromarray(acc.astype(np.uint8), 'RGB')


# ---------- sound ----------
def soundtrack():
    n = int(SR * DUR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    rng = np.random.default_rng(7)

    # soft low plucks for each letter
    for j in range(6):
        st = 0.25 + j * 0.17
        m = t >= st
        tt = t[m] - st
        f = [110, 123.5, 146.8, 164.8, 185, 220][j]
        out[m] += 0.10 * np.sin(2 * np.pi * f * tt) * np.exp(-tt * 14)

    # riser into the hit
    m = t < T_HIT
    noise = rng.standard_normal(n)
    lp = np.convolve(noise, np.ones(40) / 40, mode='same')
    rise = (np.clip(t / T_HIT, 0, 1) ** 3)
    out[m] += (0.10 * lp * rise)[m]
    out[m] += (0.05 * np.sin(2 * np.pi * (60 + 140 * rise) * t) * rise)[m]

    # THE hit: sub boom with a pitch drop + punch + deep chord swell
    m = t >= T_HIT
    k = t[m] - T_HIT
    freq = 38 + 80 * np.exp(-k * 18)
    phase = 2 * np.pi * np.cumsum(freq) / SR
    boom = np.sin(phase) * np.exp(-k * 2.2)
    punch = np.tanh(3 * np.sin(2 * np.pi * 90 * k)) * np.exp(-k * 30)
    click = rng.standard_normal(k.size) * np.exp(-k * 120) * 0.4
    chord = sum(np.sin(2 * np.pi * f * k + i) for i, f in enumerate([55, 82.4, 110, 164.8])) / 4
    swell = np.minimum(k / 0.15, 1) * np.exp(-k * 1.6)
    out[m] += 0.95 * boom + 0.45 * punch + click + 0.28 * chord * swell

    # short shimmer tail
    shimmer = np.sin(2 * np.pi * 1760 * k) * np.exp(-k * 6) * 0.03
    out[m] += shimmer

    # brush swoosh
    m = (t >= T_BRUSH) & (t < T_BRUSH + BRUSH_DUR + 0.1)
    k = t[m] - T_BRUSH
    env = np.sin(np.clip(k / (BRUSH_DUR + 0.1), 0, 1) * np.pi) ** 1.5
    hiss = np.convolve(rng.standard_normal(k.size), [1, -0.6], mode='same')
    out[m] += 0.16 * hiss * env

    # simple room: add a few delayed, quieter copies
    for d, g in [(0.045, 0.25), (0.09, 0.15), (0.17, 0.08)]:
        s = int(d * SR)
        out[s:] += g * out[:-s]

    # fade out with the picture
    out *= np.clip((DUR - t) / 0.4, 0, 1)
    out = np.tanh(out * 1.2) * 0.9
    pcm = (out * 32767).astype(np.int16)
    return np.stack([pcm, pcm], axis=1)


def main():
    import tempfile
    import wave
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / 'intro.wav'
        with wave.open(str(wav), 'wb') as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(soundtrack().tobytes())
        mp4 = OUT / 'intro.mp4'
        proc = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                                 '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-i', str(wav),
                                 '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-tune', 'animation', '-pix_fmt', 'yuv420p',
                                 '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', str(mp4)],
                                stdin=subprocess.PIPE)
        for i in range(N):
            proc.stdin.write(frame(i).tobytes())
        proc.stdin.close()
        proc.wait()
    print('wrote', mp4)


if __name__ == '__main__':
    main()
