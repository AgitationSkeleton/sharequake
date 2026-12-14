"""Held weapon test (headless): Options > Video's Weapon FOV, side, height, depth and size.

    "C:/Program Files/Python313/python.exe" tools/verify/viewmodel.py [--shots DIR]

Checks: the Video screen has the five items; the defaults leave the weapon as made (r_viewmodel_fov
empty, cl_gun* 0, r_viewmodel_scale 1); changed settings reach the engine at once in a game
(cl_gunx = side, cl_guny = -height, cl_gunz = depth, r_viewmodel_fov, r_viewmodel_scale = size/100);
the picture changes with each: a 70% weapon covers less of the screen than 100%, 50% less still
(scaled about where it is held, cl_ents.c: about the eye it would look the same), and a lower Weapon
FOV draws it bigger (its tip further from the middle); old saved settings load
with the defaults.
"""
import argparse, base64, io, os, re, sys, threading, time
from playwright.sync_api import sync_playwright
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8848'))
W, H = 960, 720


def grab(page):
    cdp = page.context.new_cdp_session(page)
    data = cdp.send('Page.captureScreenshot', {'format': 'png'})['data']
    cdp.detach()
    return Image.open(io.BytesIO(base64.b64decode(data))).convert('RGB')


def gun_mask(with_gun, without):
    """The pixels the weapon covers: where the picture with it differs from the one without."""
    a, b = with_gun.load(), without.load()
    # (below the console's notify lines, above the status bar at 648)
    return {(x, y) for y in range(72, 645, 3) for x in range(0, W, 3)
            if sum(abs(a[x, y][i] - b[x, y][i]) for i in range(3)) > 40}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': W, 'height': H})
        page.add_init_script("""if (!sessionStorage.vmSeeded) { sessionStorage.vmSeeded = 1;
          localStorage.setItem('sharequake:settings', JSON.stringify({ fov: 100, weaponFov: 7, weaponSide: 'x' })); }""")
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        sett = lambda: page.evaluate("import('/src/shell/settings.js').then(m => ({ ...m.settings }))")
        upd = lambda patch: page.evaluate("p => import('/src/shell/settings.js').then(m => m.update(p))", patch)
        wait(page, lambda: state() == 'title', 60)

        s = sett()
        check('old saved settings: the weapon at its defaults, the rest kept',
              (s['fov'], s['weaponFov'], s['weaponSide'], s['weaponHeight'], s['weaponDepth'], s['weaponSize']) == (100, 0, 0, 0, 0, 100), str(s.get('weaponFov')))
        labels = page.evaluate("__shell.S.video().items().map(i => i.label)")
        check('Video: the weapon items', all(l in labels for l in ('Weapon FOV', 'Weapon side', 'Weapon height', 'Weapon depth', 'Weapon size')), ', '.join(l for l in labels if l))

        n = len(log)
        page.evaluate("""() => import('/src/shell/main.js').then(m => m.startGame({ game: 'librequake', maps: ['lq_e1m1'],
          args: ['+set', 'deathmatch', '0', '+skill', '1', '+map', 'lq_e1m1'] }))""")
        wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 90)
        check('a game starts', state() == 'game')
        page.wait_for_timeout(3000)

        def cmd(c):
            page.evaluate('c => window.__shell.engine.command(c)', c)

        def cvar(name):
            k = len(log)
            cmd(name)
            page.wait_for_timeout(600)
            for l in log[k:]:
                m = re.search(r'"%s" is "([^"]*)"' % name, l)
                if m:
                    return m.group(1)
            return None

        names = ('r_viewmodel_fov', 'cl_gunx', 'cl_guny', 'cl_gunz', 'r_viewmodel_scale')
        d = [cvar(x) for x in names]
        check('defaults: the weapon as made', d[0] == '' and [float(v or 'nan') for v in d[1:]] == [0, 0, 0, 1], str(d))

        cmd('cl_bob 0; cl_rollangle 0; v_idlescale 0; r_drawviewmodel 0')     # (still, for the pictures)
        page.wait_for_timeout(1200)
        bare = grab(page)
        cmd('r_drawviewmodel 1')
        page.wait_for_timeout(800)
        imgs, areas = {}, {}
        for size in (100, 70, 50):
            upd({'weaponSize': size})
            page.wait_for_timeout(1000)
            imgs[size] = grab(page)
            areas[size] = len(gun_mask(imgs[size], bare))
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                imgs[size].save(os.path.join(a.shots, f'vm-size{size}.png'))
        check('the weapon is drawn', areas[100] > 200, f'{areas[100]} px')
        check('Weapon size 70%: smaller, 50%: smaller still', areas[70] < areas[100] * 0.85 and areas[50] < areas[70], str(areas))
        check('r_viewmodel_scale follows the size', cvar('r_viewmodel_scale') == '0.50', str(cvar('r_viewmodel_scale')))
        upd({'weaponSize': 100, 'weaponFov': 60})
        page.wait_for_timeout(1000)
        img = grab(page)
        if a.shots:
            img.save(os.path.join(a.shots, 'vm-fov60.png'))
        # (magnified about the middle of the view: its tip, below the middle, moves down and out)
        top = lambda m: min(y for x, y in m) if m else 0
        t60, t = top(gun_mask(img, bare)), top(gun_mask(imgs[100], bare))
        check('Weapon FOV 60: the weapon drawn bigger (its tip further from the middle)', t60 > t + 40, f'tip at y {t60} against {t}')
        upd({'weaponFov': 0})

        upd({'weaponSide': 6, 'weaponHeight': -4, 'weaponDepth': 3, 'weaponFov': 70})
        page.wait_for_timeout(1000)
        v = [cvar(x) for x in names]
        check('the settings reach the engine (side, -height, depth, fov)', v[0] == '70' and [float(x or 'nan') for x in v[1:4]] == [6, 4, 3], str(v))
        moved = grab(page)
        if a.shots:
            moved.save(os.path.join(a.shots, 'vm-moved.png'))
        check('the picture changes with them', len(gun_mask(moved, imgs[100])) > 100)

        check('no page errors', not errors, '; '.join(errors[:3]))
        b.close()
    srv.shutdown()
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
