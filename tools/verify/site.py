"""The published site (build/site, tools/build_site.py) as a visitor gets it, and offline.

    "C:/Program Files/Python313/python.exe" tools/verify/site.py [--gpu]

Serves build/site on its own; checks the stamped page boots to the title, the service worker
takes control, and then, with the browser offline, a reload still reaches the title screen (the
app from the worker, the shareware from the content cache).

SHAREQUAKE_SITE_URL=https://quake.viosarcade.xyz/ checks the deployed site instead of build/site.
"""
import argparse, functools, http.server, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from browser import launch  # noqa: E402
from shell import wait  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_SITE_PORT', '8806'))


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.wasm': 'application/wasm', '.js': 'text/javascript',
                      '.webmanifest': 'application/manifest+json'}

    def log_message(self, *a):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    url = os.environ.get('SHAREQUAKE_SITE_URL') or f'http://127.0.0.1:{PORT}/'
    site = os.path.join(ROOT, 'build', 'site')
    http.server.ThreadingHTTPServer.request_queue_size = 128   # (a browser opens many connections at once)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=site))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        ctx = b.new_context(viewport={'width': 960, 'height': 600})
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        title = lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!document.querySelector("#menu .item")')
        check('the stamped site boots to the title', wait(page, title, 90))
        check('the page is stamped (an import map, versioned files)', page.evaluate('!!document.querySelector("script[type=importmap]") && !!window.__files'))
        check('the service worker takes control', wait(page, lambda: page.evaluate('!!navigator.serviceWorker.controller'), 30))
        version = page.evaluate("import(document.querySelector('script[type=importmap]') ? JSON.parse(document.querySelector('script[type=importmap]').textContent).imports['./src/version.js'] : './src/version.js').then(m => m.VERSION)")
        check('src/version.js carries the version', version not in ('dev', None), version)
        page.wait_for_timeout(3000)             # (the worker finishes keeping the app's files)
        ctx.set_offline(True)
        page.reload()
        check('offline: a reload still reaches the title screen', wait(page, title, 90))
        check('no page errors', not errors, errors[0][:160] if errors else '')
        b.close()
    srv.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
