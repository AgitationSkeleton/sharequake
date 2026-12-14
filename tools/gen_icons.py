"""ShareQuake's app icons: LibreQuake's status-bar face (FACE1, BSD-3 art: no id art in the
repository or the builds) on a dark brown tile, scaled by whole numbers so the pixels stay crisp.
The page swaps its icon to Quake's own face at runtime once the shareware is downloaded
(src/shell/favicon.js).

    "C:/Program Files/Python313/python.exe" tools/gen_icons.py [--pak PAK] [--web DIR] [--android RES] [--client]

--pak: LibreQuake's base pak (default build/site/content/lq/base.pak, from tools/fetch_content.py).
--web (default icons/): favicon.png, apple-touch-icon.png, icon-192.png, icon-512.png,
icon-maskable-512.png. --android RES: launcher icons (every density, round, adaptive foreground).
--client: client/icon.png (the desktop app's icon without a built site).
"""
import os, struct
from PIL import Image, ImageDraw

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
BG, BG2, RIM = (128, 92, 52), (58, 38, 20), (170, 128, 70)
FACE = None


def load_face(pak):
    """FACE1 out of the pak's gfx.wad, coloured by its gfx/palette.lmp."""
    d = open(pak, 'rb').read()
    _, ofs, ln = struct.unpack('<4sii', d[:12])
    files = {}
    for i in range(ln // 64):
        n, o, l = struct.unpack('<56sii', d[ofs + i * 64:ofs + i * 64 + 64])
        files[n.split(b'\0')[0].decode('latin1').lower()] = d[o:o + l]
    pal = files['gfx/palette.lmp']
    w = files['gfx.wad']
    _, n, dofs = struct.unpack('<4sii', w[:12])
    for i in range(n):
        fo, _, _, _, _, _, nm = struct.unpack('<iiibbh16s', w[dofs + i * 32:dofs + i * 32 + 32])
        if nm.split(b'\0')[0].decode('latin1').upper() == 'FACE1':
            fw, fh = struct.unpack('<ii', w[fo:fo + 8])
            px = w[fo + 8:fo + 8 + fw * fh]
            im = Image.new('RGBA', (fw, fh))
            im.putdata([(0, 0, 0, 0) if c == 255 else (pal[c * 3], pal[c * 3 + 1], pal[c * 3 + 2], 255) for c in px])
            return im
    raise SystemExit('no FACE1 in ' + pak)


def tile(n, pad=0.0, bg=True):
    """The face, as big as whole-number scaling allows within the tile (less pad on each side)."""
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    if bg:
        g = ImageDraw.Draw(im)
        for y in range(n):
            t = y / max(1, n - 1)
            g.line([(0, y), (n, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(BG, BG2)) + (255,))
        if n >= 64:
            g.rectangle([0, 0, n - 1, n - 1], outline=RIM, width=max(1, n // 48))
    room = n * (1 - 2 * pad) * (0.8 if bg else 1)
    k = max(1, int(room // max(FACE.size)))
    f = FACE.resize((FACE.width * k, FACE.height * k), Image.NEAREST)
    im.alpha_composite(f, ((n - f.width) // 2, (n - f.height) // 2))
    return im


DENSITIES = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}


def android(res):
    for name, k in DENSITIES.items():
        n = round(48 * k)
        d = os.path.join(res, 'mipmap-' + name)
        os.makedirs(d, exist_ok=True)
        tile(n).convert('RGB').save(os.path.join(d, 'ic_launcher.png'))
        round_ = tile(n)
        mask = Image.new('L', (n, n), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, n - 1, n - 1], fill=255)
        bg = Image.new('RGBA', (n, n), (0, 0, 0, 0))
        bg.paste(round_, (0, 0), mask)
        bg.save(os.path.join(d, 'ic_launcher_round.png'))
        # adaptive foreground: 108dp, of which the middle 66dp always shows
        f = round(108 * k)
        fg = Image.new('RGBA', (f, f), (0, 0, 0, 0))
        inner = tile(round(66 * k), bg=False)
        fg.alpha_composite(inner, ((f - inner.width) // 2, (f - inner.height) // 2))
        fg.save(os.path.join(d, 'ic_launcher_foreground.png'))
    v = os.path.join(res, 'values')
    os.makedirs(v, exist_ok=True)
    with open(os.path.join(v, 'ic_launcher_background.xml'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
                 '    <color name="ic_launcher_background">#%02X%02X%02X</color>\n</resources>\n' % BG)


def web(out):
    os.makedirs(out, exist_ok=True)
    tile(48, bg=False).save(os.path.join(out, 'favicon.png'))
    tile(180).convert('RGB').save(os.path.join(out, 'apple-touch-icon.png'))
    tile(192).save(os.path.join(out, 'icon-192.png'))
    tile(512).save(os.path.join(out, 'icon-512.png'))
    tile(512, pad=0.1).convert('RGB').save(os.path.join(out, 'icon-maskable-512.png'))


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--pak', default=os.path.join(ROOT, 'build', 'site', 'content', 'lq', 'base.pak'))
    ap.add_argument('--web', metavar='DIR')
    ap.add_argument('--android', metavar='RES')
    ap.add_argument('--client', action='store_true')
    a = ap.parse_args()
    global FACE
    FACE = load_face(a.pak)
    if not (a.web or a.android or a.client):
        a.web = os.path.join(ROOT, 'icons')
    if a.web:
        web(a.web)
        print(f'{a.web}: icons')
    if a.android:
        android(a.android)
        print(f'{a.android}: Android launcher icons')
    if a.client:
        tile(512).save(os.path.join(ROOT, 'client', 'icon.png'))
        print('client/icon.png')


if __name__ == '__main__':
    main()
