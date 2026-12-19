"""Video > Quality test (headless): Light draws a smaller canvas the browser scales up.

    "C:/Program Files/Python313/python.exe" tools/verify/light.py [--shots DIR]

Checks: the Video screen has Quality (Auto shows what it picked); Light: a single player game's
canvas is at most 960 pixels across in a 1600-pixel window, filling the window all the same, and
the game runs; Full: the canvas is the window's size; Auto on this (headless, SwiftShader) browser
is light.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8840'))
W, H = 1600, 900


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

        def run(quality, device=None):
            if device:
                ctx = b.new_context(**p.devices[device])
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                page = ctx.new_page()
            else:
                page = new_page(b, viewport={'width': W, 'height': H})
            page.add_init_script("localStorage.setItem('sharequake:settings', JSON.stringify({ videoQuality: '%s' }))" % quality)
            log, errors = [], []
            page.on('console', lambda m: log.append(m.text))
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{PORT}/index.html')
            state = lambda: page.evaluate('window.__shell && window.__shell.state')
            labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
            selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')

            def press(key, n=1):
                for _ in range(n):
                    page.keyboard.press(key)
                    page.wait_for_timeout(120)

            def choose(label):
                for _ in range(30):
                    if selected() == label:
                        press('Enter')
                        page.wait_for_timeout(400)
                        return True
                    press('ArrowDown')
                return False

            wait(page, lambda: state() == 'title' and labels(), 60)
            if quality == 'auto':
                choose('Options')
                choose('Video')
                ls = labels()
                vals = page.evaluate('[...document.querySelectorAll("#menu .item .val canvas.vtext")].map(c => c.dataset.text)')
                check('Video: a Quality row', 'Quality' in ls, ', '.join(ls))
                check('Auto says what it picked: light on SwiftShader', any(v == 'Auto (light)' for v in vals), ', '.join(vals))
                press('Escape', 3)
                page.wait_for_timeout(300)
            n = len(log)
            choose('Singleplayer')
            choose('Quake Shareware')
            choose('Dimension of the Doomed')
            choose('Normal')
            started = wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 60)
            check(f'{quality}: single player starts', started)
            page.wait_for_timeout(2000)
            c = page.evaluate("""(() => { const c = window.__shell.engine.mod.canvas;
                const r = c.getBoundingClientRect(); return [c.width, c.height, Math.round(r.width), Math.round(r.height)]; })()""")
            n = len(log)
            page.evaluate("window.__shell.engine.command('echo light-alive')")
            alive = wait(page, lambda: any('light-alive' in l for l in log[n:]), 10)
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                page.screenshot(path=os.path.join(a.shots, f'light-{quality}{"-" + device.split()[0] if device else ""}.png'))
            check(f'{quality}: the game runs', alive and not errors, '; '.join(errors[:3]))
            page.close()
            return c

        c = run('low')
        check('Light: the canvas at most 960 across, filling the window', c[0] <= 960 and c[0] >= 900 and c[2] >= W - 2 and c[3] >= H - 2, str(c))
        c = run('high')
        check('Full: the canvas the window\'s size', c[0] >= W - 2 and c[2] >= W - 2, str(c))
        c = run('auto')
        check('Auto (software here): light', c[0] <= 960, str(c))
        # phones draw at pixel ratios above 2 (ShareDoom 1.0.12 drew zoomed into a corner there): FTE
        # draws to whatever the canvas is, so the canvas must keep the view's shape and fill it
        for dev in ['Pixel 7 landscape', 'iPhone 13 landscape']:
            for q in ['high', 'low']:
                c = run(q, dev)
                check(f'{dev}, {"Full" if q == "high" else "Light"}: the canvas the view\'s shape, filling it',
                      abs(c[0] / c[1] - c[2] / c[3]) < 0.02 and c[0] >= c[2] and c[3] >= 300, str(c[:4]))
        b.close()

    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
