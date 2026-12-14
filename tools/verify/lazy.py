"""Lazy maps test (headless): single player fetches maps as the game reaches them.

    "C:/Program Files/Python313/python.exe" tools/verify/lazy.py [--gpu]

Checks: LibreQuake's episode screen offers "Download all" with what is left; Episode 1 starts with
only its first map in the engine; the next map is fetched into the cache in the background; a
level change to a map the engine has not got downloads it, adds it and carries on there.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8806'))


def wait(page, f, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(250)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')

        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')
        files = lambda: page.evaluate('window.__shell.engine ? window.__shell.engine.mod.fileNames() : []')
        cached = lambda m: page.evaluate('''async (m) => {
            const e = window.__shell.index.librequake.maps[m].bsp;
            const c = await caches.open('sharequake-content-v1');
            return !!(await c.match('/_content/' + e.sha1)); }''', m)

        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(120)

        def choose(label):
            for _ in range(30):
                if selected() == label:
                    press('Enter')
                    return True
                press('ArrowDown')
            return False

        wait(page, lambda: state() == 'title' and labels(), 60)
        choose('Singleplayer')
        page.wait_for_timeout(400)
        choose('LibreQuake')
        page.wait_for_timeout(400)
        vals = lambda: page.evaluate('[...document.querySelectorAll("#menu .item")].map(e => [e.querySelector(".ltext")?.dataset.text, e.querySelector(".val canvas")?.dataset.text || ""])')
        wait(page, lambda: any(l == 'Download all' and v for l, v in vals()), 15)
        dl = next((v for l, v in vals() if l == 'Download all'), None)
        check('episodes: Download all, with what is left', bool(dl) and dl.endswith('MB'), str(dl))

        choose('Episode 1')
        page.wait_for_timeout(400)
        n = len(log)
        choose('Normal')
        wait(page, lambda: state() == 'game' and any('entered the game' in l or 'joined the server' in l for l in log[n:]), 120)
        fl = files()
        check('episode 1 starts with only its first map',
              'id1/maps/lq_e1m1.bsp' in fl and not any(f.startswith('id1/maps/lq_e1m') and f != 'id1/maps/lq_e1m1.bsp' and f.endswith('.bsp') for f in fl),
              ', '.join(f for f in fl if '/maps/' in f))
        check('the next map is fetched in the background', wait(page, lambda: cached('lq_e1m2'), 60))
        boxes = page.evaluate('''() => { const b = window.__shell.engine.readFile('id1/pak1.pak'); if (!b) return null;
            const v = new DataView(b.buffer, b.byteOffset, b.byteLength), off = v.getInt32(4, true), len = v.getInt32(8, true), out = [];
            for (let p = off; p < off + len; p += 64) { const n = new TextDecoder().decode(b.subarray(p, p + 56)).replace(/\\0.*$/s, ''); out.push(n); }
            return out.filter((n) => n.startsWith('maps/')); }''')
        check('shareware look: the pickup boxes come from the shareware (and no levels)', boxes and 'maps/b_bh25.bsp' in boxes and all(n.split('/')[1].startswith('b_') for n in boxes), boxes)

        n = len(log)
        page.evaluate('window.__shell.engine.command("changelevel lq_e1m3")')
        ok = wait(page, lambda: 'id1/maps/lq_e1m3.bsp' in files() and any('entered the game' in l or 'joined the server' in l for l in log[n:]), 120)
        check('a level change to a missing map downloads it and goes there', ok,
              next((l for l in log[n:] if "Can't find" in l or 'Could not' in l), '') + ' | ' + ' / '.join(log[n:][-6:]))
        check('no page errors', not errors, '; '.join(errors[:3]))
        b.close()
    srv.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
