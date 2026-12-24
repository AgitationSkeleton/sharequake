"""Bot test (headless): a LibreQuake deathmatch with NextBot bots in the browser.

    "C:/Program Files/Python313/python.exe" tools/verify/bots.py [--map lqdm1] [--bots 3] [--shots DIR] [--gpu]

Checks: the nav mesh is generated in the page, the bots join, move and score frags.
"""
import argparse, os, re, sys, threading, time, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8793'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--map', default='lqdm1')
    ap.add_argument('--tf', action='store_true', help='Team Fortress (2fort5r etc.): teamplay, bots pick teams and classes')
    ap.add_argument('--bots', type=int, default=3)
    ap.add_argument('--play', type=float, default=40, help='seconds of play')
    ap.add_argument('--melee', action='store_true', help='qw_bot_meleeonly 1: axe fights')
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

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        if a.tf:
            args = f'-game fortress +set deathmatch 3 +set teamplay 21 +set fraglimit 0 +set timelimit 0 +set qw_bot_quota {a.bots} +set qw_bot_quota_mode 0 +map {a.map}'
            url = f'dev/engine.html?set=tf&tfmaps={a.map}'
        else:
            args = f'+set deathmatch 1 +set fraglimit 0 +set timelimit 0 +set qw_bot_quota {a.bots} +set qw_bot_quota_mode 0 +set qw_bot_meleeonly {int(a.melee)} +map {a.map}'
            url = f'dev/engine.html?set=lq&maps={a.map}'
        page.goto(f'http://127.0.0.1:{PORT}/{url}&args={urllib.parse.quote(args)}')
        t0 = time.time()
        while time.time() - t0 < 120 and not any('entered the game' in l or 'joined the server' in l for l in log):
            page.wait_for_timeout(500)
        nav = [l for l in log if l.startswith('nav:')]
        check('map loaded', any('entered the game' in l or 'joined the server' in l for l in log), f'{time.time() - t0:.1f}s')
        check('nav mesh generated in the page', any('areas' in l for l in nav), nav[0][:100] if nav else 'none')

        def status():
            n = len(log)
            page.evaluate("Module.command('qw_bot_status')")
            page.wait_for_timeout(1500)
            return log[n:]

        page.wait_for_timeout(5000)
        s1 = status()
        page.wait_for_timeout(a.play * 1000)
        s2 = status()
        print('   qw_bot_status, end:')
        for l in s2[:12]:
            print('     ', l[:160])
        # qw_bot_status: "<n> <name> team <t> cls <c> hp <hp> fr <frags> at <x> <y> <z> ..."
        row = re.compile(r'^\s*\d+\s+.+?\s+team\s+-?\d+\s+cls')
        bots_lines = [l for l in s2 if row.search(l)]
        check('bots in the game', len(bots_lines) >= a.bots, f'{len(bots_lines)} bots')
        check('the bots moved', s1 != s2)
        n = len(log)
        page.evaluate("Module.command('qw_bot_aimstats')")
        page.wait_for_timeout(1000)
        aims = {}
        for l in log[n:]:
            m = re.match(r'aimstats (\w+): (\d+) shots, (\d+) on target, (\d+) over the head', l)
            if m:
                aims[m.group(1)] = tuple(int(x) for x in m.groups()[1:])
                print('   ', l)
        # the view ray of a trigger pull should mostly be on the enemy, and rarely over its head
        kind = 'melee' if a.melee else 'ranged'
        shots, hits, over = aims.get(kind, (0, 0, 0))
        if not a.tf:  # (TF's attack actions aren't sampled)
            check(f'{kind} aim on target', shots >= 10 and hits >= shots * (0.5 if a.melee else 0.3),
              f'{hits}/{shots} on target')
            check(f'{kind} aim not over heads', shots >= 10 and over <= shots * 0.15, f'{over}/{shots} over the head')
        frag = [l for l in log if re.search(r'(was|by|ate|fragged|killed|died|rides|telefragged|blew)', l)]
        check('frags happened (obituaries)', len(frag) > 0, f'{len(frag)} obituaries, e.g. {frag[0][:60] if frag else "-"}')
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            shot(page, os.path.join(a.shots, f'bots-{a.map}.png'))
        check('no page errors', not errors, errors[0][:120] if errors else '')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
