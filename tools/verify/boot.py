"""Engine boot test (headless): each content set loads and its first map runs.

    "C:/Program Files/Python313/python.exe" tools/verify/boot.py [--shots DIR] [--only sw,lq,...]

Serves the repo and the local data folder (tools/devserver.py), opens dev/engine.html per set,
waits for the map, reads the console and takes a screenshot.
"""
import argparse, os, sys, threading, time, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8793'))
CASES = [
    ('sw', '+map e1m1', 'e1m1'),
    ('lq', '+map lq_e1m1', 'lq_e1m1'),
    ('lqraw', '+map lq_e1m1', 'lq_e1m1'),
    ('qtest', '+map test1', 'test1'),
    ('qtestraw', '+map test1', 'test1'),
]


def shot(page, path):
    """A screenshot through CDP: Playwright's own waits for a quiet page, which a running game
    never is."""
    import base64
    try:
        cdp = page.context.new_cdp_session(page)
        data = cdp.send('Page.captureScreenshot', {'format': 'png'})['data']
        with open(path, 'wb') as f:
            f.write(base64.b64decode(data))
        cdp.detach()
    except Exception as e:
        print(f'    (no screenshot: {str(e).splitlines()[0]})')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--only')
    ap.add_argument('--wait', type=float, default=25)
    ap.add_argument('--gpu', action='store_true', help='WebGL on the real GPU (still headless)')
    ap.add_argument('--extra', default='', help='engine arguments before each case\'s own')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []
    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        for set_, args, mapname in CASES:
            if a.only and set_ not in a.only.split(','):
                continue
            page = new_page(b, viewport={'width': 960, 'height': 600})
            log, errors = [], []
            page.on('console', lambda m: log.append(m.text))
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{PORT}/dev/engine.html?set={set_}&args={urllib.parse.quote((a.extra + ' ' + args).strip())}')
            t0 = time.time()
            ok = False
            while time.time() - t0 < a.wait:
                text = '\n'.join(log)
                if 'entered the game' in text.lower() or 'joined the server' in text.lower():
                    ok = True
                page.wait_for_timeout(500)   # (sync Playwright delivers console events only inside its calls)
                if ok and time.time() - t0 > 6:
                    break
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(page, os.path.join(a.shots, f'{set_}.png'))
            # (no config files yet on a first run: "couldn't exec config.cfg" etc. is expected)
            bad = [l for l in log if any(k in l.lower() for k in ('error', 'couldn\'t', 'not found', 'failed'))
                   and 'exec' not in l.lower() and 'GL Driver' not in l]
            print(('PASS ' if ok and not errors else 'FAIL ') + f'{set_} {mapname}  ({time.time()-t0:.1f}s)')
            for l in (bad + ['pageerror: ' + e for e in errors])[:12]:
                print('   ', l[:200])
            if not ok or errors:
                fails.append(set_)
                print('   last console lines:')
                for l in log[-15:]:
                    print('     ', l[:200])
            page.close()
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
