"""Content test (headless): every kind of game comes together from the built content.

    "C:/Program Files/Python313/python.exe" tools/verify/content.py [--shots DIR] [--gpu] [--only name,...]

Needs tools/fetch_content.py and tools/build_nav.py first. Checks, through src/content/loader.js:
the shareware out of id's own zip, LibreQuake with the overlay, curated deathmatch maps fetched
from their database with bots on prebuilt nav meshes (no generation in the page), TF with bots,
Prodigy SE through the pass-through, TF and TRON skins, and that a second load comes from the cache.
"""
import argparse, os, sys, threading, time, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8797'))
BOTS = '+set qw_bot_quota 3 +set qw_bot_quota_mode 0 +set fraglimit 0 +set timelimit 0'
CASES = [
    # name, query, engine args, what must appear in the console
    ('shareware', 'game=shareware', '+map e1m1', ['entered the game']),
    ('librequake', 'game=librequake&maps=lq_e1m1&music=2', '+set qw_bot_nav_autogen 0 +map lq_e1m1', ['entered the game']),
    ('dm', 'game=dm&maps=ztndm3,lqdm1&skins=tf,tron', f'+set deathmatch 1 {BOTS} +set qw_bot_nav_autogen 0 +setinfo skin tron +map ztndm3', ['entered the game']),
    ('aerowalk', 'game=dm&maps=aerowalk', f'+set deathmatch 1 {BOTS} +set qw_bot_nav_autogen 0 +map aerowalk', ['entered the game']),
    ('tf', 'game=tf&maps=2fort5r,border1', f'+set deathmatch 3 +set teamplay 21 {BOTS} +set qw_bot_nav_autogen 0 +map border1', ['entered the game']),
    ('prodigy', 'game=prodigy', '+set coop 1 +set qw_bot_nav_autogen 0 +map p_se_1', ['joined the server']),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--only')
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
        ctx = b.new_context(viewport={'width': 960, 'height': 600})   # one context: one Cache Storage
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        for name, query, args, want in CASES:
            if a.only and name not in a.only.split(','):
                continue
            for run in ('first', 'cached'):
                page = ctx.new_page()
                log, errors = [], []
                page.on('console', lambda m: log.append(m.text))
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(f'http://127.0.0.1:{PORT}/dev/play.html?{query}&args={urllib.parse.quote(args)}')
                t0 = time.time()
                while time.time() - t0 < 120 and not all(any(w in l for l in log) for w in want):
                    if any(l.startswith('content failed') for l in log):
                        break
                    page.wait_for_timeout(500)
                ms = page.evaluate('window.__content ? window.__content.ms : -1')
                missing = [w for w in want if not any(w in l for l in log)]
                bad = [l for l in log if l.startswith('content failed')] + errors
                check(f'{name} ({run}): loads', not missing and not bad,
                      f'content {ms} ms, game {time.time() - t0:.1f}s' + (f'; missing {missing}' if missing else '') + (f'; {bad[0][:160]}' if bad else ''))
                if run == 'first' and 'qw_bot_quota' in args:
                    # bots on the shipped mesh: nothing generated, nothing rejected, and qw_bot_status
                    # reports the mesh ("nav: <map> N areas") and the bots on it
                    gen = [l for l in log if l.startswith('nav:') and ('nodes ->' in l or 'regenerate' in l)]
                    import re
                    for _ in range(4):          # (bots join one after another: ask again until all are in)
                        page.wait_for_timeout(3000)
                        n = len(log)
                        page.evaluate("Module.command('qw_bot_status')")
                        page.wait_for_timeout(1500)
                        st = log[n:]
                        mesh = next((l for l in st if l.startswith('nav: ')), '')
                        bots = [l for l in st if re.search(r'^\s*\d+\s+.+?\s+team\s+-?\d+\s+cls', l)]
                        if len(bots) >= 3:
                            break
                    check(f'{name}: bots on the shipped nav mesh', not gen and mesh and len(bots) >= 3,
                          (gen[0][:90] if gen else mesh) + f'; {len(bots)} bots')
                    if a.shots:
                        os.makedirs(a.shots, exist_ok=True)
                        page.wait_for_timeout(2000)
                        shot(page, os.path.join(a.shots, f'content-{name}.png'))
                page.close()
        ctx.close()
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
