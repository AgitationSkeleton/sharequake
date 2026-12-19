"""CRT filter test (headless): Options > Video > CRT filter, as ShareDoom's.

    "C:/Program Files/Python313/python.exe" tools/verify/crt.py [--shots DIR] [--gpu]

Checks: a damaged saved setting falls back to Off; the Video screen has the CRT filter row (and its
details once on); a changed detail turns the preset to Custom; the filter draws on the title
screen; in a game each preset changes the picture as it should (scanline rows darker than line
centres, black rounded corners with curvature, the mask's colour columns, glow brighter); Off
gives back the plain picture; the game keeps running with it on; splitscreen is filtered whole.
"""
import argparse, base64, io, os, sys, threading, time
from playwright.sync_api import sync_playwright
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8840'))
W, H = 960, 720              # 240 scanlines: 3 pixels each


def grab(page):
    cdp = page.context.new_cdp_session(page)
    data = cdp.send('Page.captureScreenshot', {'format': 'png'})['data']
    cdp.detach()
    return Image.open(io.BytesIO(base64.b64decode(data))).convert('RGB')


def lum(p):
    return 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2]


def row_phase(img):
    """Mean brightness of line-centre rows over line-edge rows (3-pixel lines; centre y % 3 == 1)."""
    px = img.load()
    s = [0.0, 0.0, 0.0]
    for y in range(90, H - 150):           # (clear of the curved edge and the status bar)
        for x in range(120, W - 120, 2):
            s[y % 3] += lum(px[x, y])
    return s[1] / max(1.0, s[0])


def row_contrast(img):
    """How much each pixel differs from the rows above and below it, over the brightness: scanlines
    (straight or curved) make it several times what the picture alone gives."""
    px = img.convert('L').load()
    d = t = 0
    for y in range(91, H - 150):
        for x in range(120, W - 120, 2):
            d += abs(2 * px[x, y] - px[x, y - 1] - px[x, y + 1])
            t += px[x, y]
    return d / max(1, t)


def col_phase(img):
    """The mask: red where x % 3 == 0 over red where x % 3 == 1 (an aperture grille's stripes)."""
    px = img.load()
    s = [0.0, 0.0, 0.0]
    for y in range(90, H - 150, 2):
        for x in range(120, W - 120):
            s[x % 3] += px[x, y][0]
    return s[0] / max(1.0, s[1])


def corners(img):
    """The brightest pixel in the four 6x6 corners."""
    px = img.load()
    return max(max(px[x, y]) for cx in (0, W - 6) for cy in (0, H - 6) for x in range(cx, cx + 6) for y in range(cy, cy + 6))


def mean(img):
    px = img.load()
    return sum(lum(px[x, y]) for y in range(0, H, 4) for x in range(0, W, 4)) / ((H // 4) * (W // 4))


def diff(a, b):
    pa, pb = a.load(), b.load()
    return sum(abs(lum(pa[x, y]) - lum(pb[x, y])) for y in range(0, H, 4) for x in range(0, W, 4)) / ((H // 4) * (W // 4))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    def save(img, name):
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            img.save(os.path.join(a.shots, f'crt-{name}.png'))

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        page = new_page(b, viewport={'width': W, 'height': H})
        # a damaged saved record: the filter's settings fall back to the defaults (Off)
        page.add_init_script("""if (!sessionStorage.crtSeeded) { sessionStorage.crtSeeded = 1;
          localStorage.setItem('sharequake:settings', JSON.stringify({ crtPreset: 'bogus', crtScan: 'huge', crtCurve: 3, crtMask: null, crtGlow: 'high' })); }""")
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')

        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')
        sett = lambda: page.evaluate("import('/src/shell/settings.js').then(m => ({ ...m.settings }))")
        upd = lambda patch: page.evaluate("p => import('/src/shell/settings.js').then(m => m.update(p))", patch)
        info = lambda: page.evaluate('window.__shell.engine && window.__shell.engine.mod.sqCrtInfo ? { ...window.__shell.engine.mod.sqCrtInfo } : null')

        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(120)

        def to(label):
            for _ in range(30):
                if selected() == label:
                    return True
                press('ArrowDown')
            return False

        def choose(label):
            if to(label):
                press('Enter')
                return True
            return False

        wait(page, lambda: state() == 'title' and labels(), 60)
        s = sett()
        check('damaged saved settings: CRT filter Off, details their defaults',
              (s['crtPreset'], s['crtScan'], s['crtCurve'], s['crtMask'], s['crtGlow']) == ('off', 'med', 'light', 'aperture', 'high'),
              f"{s['crtPreset']} {s['crtScan']} {s['crtCurve']} {s['crtMask']} {s['crtGlow']}")

        # ---- the menu ----
        choose('Options')
        page.wait_for_timeout(400)
        choose('Video')
        page.wait_for_timeout(400)
        ls = labels()
        check('Video: CRT filter after Show FPS and Quality, no details while Off',
              'CRT filter' in ls and ls.index('CRT filter') == ls.index('Quality') + 1 == ls.index('Show FPS') + 2 and 'Scanlines' not in ls, ', '.join(ls))
        choose('CRT filter')                      # the dropdown: Off, Scanlines, CRT, CRT + glow
        page.wait_for_timeout(300)
        press('ArrowDown')
        press('Enter')
        page.wait_for_timeout(400)
        s = sett()
        ls = labels()
        check('dropdown: Scanlines sets its details', (s['crtPreset'], s['crtScan'], s['crtCurve'], s['crtMask'], s['crtGlow']) == ('scan', 'med', 'off', 'off', 'off'),
              f"{s['crtPreset']} {s['crtScan']} {s['crtCurve']} {s['crtMask']} {s['crtGlow']}")
        check('Video: Scanlines, Curvature, Mask, Glow once on', all(x in ls for x in ('Scanlines', 'Curvature', 'Mask', 'Glow')), ', '.join(ls))
        vals = page.evaluate('[...document.querySelectorAll("#menu .item .val canvas.vtext")].map(c => c.dataset.text)')
        check('values read as ShareDoom\'s', 'Scanlines' in vals and 'Medium' in vals, ', '.join(vals))
        to('Mask')
        press('ArrowRight')
        page.wait_for_timeout(300)
        s = sett()
        check('a changed detail: Custom', s['crtPreset'] == 'custom' and s['crtMask'] == 'aperture', f"{s['crtPreset']} {s['crtMask']}")
        vals = page.evaluate('[...document.querySelectorAll("#menu .item .val canvas.vtext")].map(c => c.dataset.text)')
        check('the dropdown shows Custom', 'Custom' in vals, ', '.join(vals))
        press('ArrowLeft')
        page.wait_for_timeout(300)
        check('back to a preset\'s details: that preset', sett()['crtPreset'] == 'scan', sett()['crtPreset'])
        stored = page.evaluate("JSON.parse(localStorage.getItem('sharequake:settings')).crtPreset")
        check('saved', stored == 'scan', stored)

        # ---- the title screen ----
        i1 = info()
        page.wait_for_timeout(1000)
        i2 = info()
        check('title screen: filtered', bool(i1 and i2 and i2['on'] and i2['frames'] > i1['frames']), f'{i1} -> {i2}')
        upd({'crtPreset': 'off'})
        page.wait_for_timeout(500)
        i3 = info()
        check('title screen: Off', bool(i3) and not i3['on'], str(i3))

        # ---- in a game: single player e1m1, standing still ----
        press('Escape', 3)
        page.wait_for_timeout(300)
        n = len(log)
        choose('Singleplayer')
        page.wait_for_timeout(500)
        choose('Quake Shareware')
        page.wait_for_timeout(400)
        choose('Dimension of the Doomed')
        page.wait_for_timeout(400)
        choose('Normal')
        wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 60)
        check('single player starts', state() == 'game')
        page.wait_for_timeout(3000)
        plain = grab(page)
        save(plain, 'off')
        rp = row_phase(plain)
        check('Off: no scanlines', 0.93 < rp < 1.07, f'centre/edge {rp:.3f}')

        def preset(name, patch, extra=None):
            upd(patch)
            page.wait_for_timeout(800)
            img = grab(page)
            save(img, name)
            return img

        img = preset('scan', {'crtPreset': 'scan', 'crtScan': 'med', 'crtCurve': 'off', 'crtMask': 'off', 'crtGlow': 'off'})
        rp, c = row_phase(img), corners(img)
        check('Scanlines: line edges darker than centres', rp > 1.15, f'centre/edge {rp:.3f}')
        check('Scanlines: no curvature', c > 12 or corners(plain) <= 12, f'corner max {c}')
        st = info()
        check('Scanlines: 240 lines over the canvas', st and st['on'] and st['lines'] == 240 and st['w'] == W and st['h'] == H, str(st))

        img = preset('crt', {'crtPreset': 'crt', 'crtScan': 'med', 'crtCurve': 'light', 'crtMask': 'aperture', 'crtGlow': 'off'})
        rc, c, cp = row_contrast(img), corners(img), col_phase(img)
        crt_mean = mean(img)
        check('CRT: scanlines (curved)', rc > 0.3 and rc > 2.5 * row_contrast(plain), f'row contrast {rc:.3f} vs {row_contrast(plain):.3f} off')
        check('CRT: black rounded corners', c <= 12, f'corner max {c}')
        check('CRT: aperture grille stripes', cp > 1.15, f'red stripe ratio {cp:.3f}')

        img = preset('glow', {'crtPreset': 'glow', 'crtScan': 'med', 'crtCurve': 'light', 'crtMask': 'aperture', 'crtGlow': 'low'})
        c, gm = corners(img), mean(img)
        check('CRT + glow: brighter than CRT', gm > crt_mean * 1.03, f'mean {gm:.1f} vs {crt_mean:.1f}')
        check('CRT + glow: black corners', c <= 12, f'corner max {c}')

        img = preset('strong', {'crtPreset': 'custom', 'crtScan': 'high', 'crtCurve': 'strong', 'crtMask': 'slot', 'crtGlow': 'high'})
        px = img.load()
        edge = max(max(px[x, y]) for x in range(0, 6) for y in range(0, 40))
        check('Custom (strong curvature): a wider black border', edge <= 12, f'top-left edge max {edge}')

        # the game keeps running with it on
        n = len(log)
        page.evaluate("window.__shell.engine.command('echo crt-alive')")
        wait(page, lambda: any('crt-alive' in l for l in log[n:]), 10)
        i1 = info()
        page.wait_for_timeout(1000)
        i2 = info()
        check('the game runs with it on (log lines, frames)', any('crt-alive' in l for l in log[n:]) and i2['frames'] > i1['frames'] + 10,
              f"{i2['frames'] - i1['frames']} filtered frames in 1 s")

        img = preset('off-again', {'crtPreset': 'off'})
        d = diff(plain, img)
        check('Off again: the plain picture', not info()['on'] and 0.93 < row_phase(img) < 1.07 and d < 6, f'mean difference {d:.2f}')

        # ---- splitscreen: the whole canvas filtered ----
        upd({'crtPreset': 'crt', 'crtScan': 'med', 'crtCurve': 'light', 'crtMask': 'aperture', 'crtGlow': 'off'})
        n = len(log)
        page.evaluate("""import('/src/shell/main.js').then(m => m.startGame({ game: 'shareware', maps: ['e1m1'],
          seats: [{ name: 'A', topColor: 0, bottomColor: 0 }, { name: 'B', topColor: 4, bottomColor: 4 }],
          args: ['+set', 'coop', '1', '+set', 'deathmatch', '0', '+set', 'cl_splitscreen', '1', '+skill', '1', '+map', 'e1m1'] }))""")
        wait(page, lambda: state() == 'game' and sum('entered the game' in l for l in log[n:]) >= 2, 60)
        page.wait_for_timeout(3000)
        img = grab(page)
        save(img, 'split')
        joined = sum('entered the game' in l for l in log[n:])
        st = info()
        check('splitscreen: two players, filtered whole', joined >= 2 and st and st['on'] and st['w'] == W and st['h'] == H and corners(img) <= 12 and row_contrast(img) > 0.3,
              f'{joined} joined, corners {corners(img)}, row contrast {row_contrast(img):.3f}')
        upd({'crtPreset': 'off'})
        check('no page errors', not errors, errors[0][:200] if errors else '')
        warn = [l for l in log if 'CRT' in l and ('shader' in l or 'program' in l or 'framebuffer' in l)]
        check('no CRT shader errors', not warn, warn[0][:200] if warn else '')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


def wait(page, f, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(300)
    return False


if __name__ == '__main__':
    main()
