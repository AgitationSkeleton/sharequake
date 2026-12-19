"""Online test (headless, all on this machine): two engines play through the room server.

    "C:/Program Files/Python313/python.exe" tools/verify/online.py [--shots DIR] [--gpu]

Starts the room server (wrangler dev, server/), makes a room with two members (dev/ctl.html),
starts the game: one page's engine hosts it (sv_port_rtc /<resource>), the others connect
(connect /<resource>); every packet goes through the room (relay mode, no WebRTC). Checks the
players are in the same game, chat goes both ways, and then that they stay in it for a minute
(--stay, seconds), the joiners moving all the while: no engine says it lost the game, each joiner's
view keeps moving to the end (a client cut off from its server stops), the host still lists them and
chat still goes both ways after it. Then every page is hidden (--hidden, seconds; tools/verify/hidden.js:
as another tab in front, or a minimised window) and the same holds: the game goes on.
--joiners N: how many pages join the host's (default 2: three players).
WRANGLER_JS: wrangler's bin/wrangler.js (default: server/node_modules, npm install in server/).
The room server's Discord log goes to a catcher here (DISCORD_WEBHOOK), never the real one.
"""
import argparse, http.server, os, re, subprocess, sys, threading, time, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8803'))
SPORT = int(os.environ.get('SHAREQUAKE_SERVER_PORT', '8922'))  # (never 8812: the dev's own wrangler)
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))
HOOK = int(os.environ.get('SHAREQUAKE_HOOK_PORT', str(SPORT + 100)))     # the Discord log's catcher
# an engine that lost its game says one of these (cl_main.c, net_wins.c, sv_main.c)
DROPPED = re.compile(r'timed out|connection lost|disconnect|broker closing|overflowed|left the game|server is not running', re.I)


class Hook(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--joiners', type=int, default=2)
    ap.add_argument('--stay', type=int, default=60)
    ap.add_argument('--hidden', type=int, default=30)
    a = ap.parse_args()
    hook = http.server.ThreadingHTTPServer(('127.0.0.1', HOOK), Hook)
    threading.Thread(target=hook.serve_forever, daemon=True).start()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-online-{os.getpid()}')
    srv_proc = subprocess.Popen(['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state,
                                 '--var', f'DISCORD_WEBHOOK:http://127.0.0.1:{HOOK}/hook'],
                                cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    server = f'http://127.0.0.1:{SPORT}'
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(server + '/health', timeout=2).status == 200:
                    break
            except Exception:
                time.sleep(0.5)
        web = devserver.serve(PORT)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = launch(p, gpu=a.gpu)
            ctl = b.new_page()
            ctl.goto(f'http://127.0.0.1:{PORT}/dev/ctl.html')
            joiners = [f'Joiner{i + 1}' if a.joiners > 1 else 'Joiner' for i in range(a.joiners)]
            code = ctl.evaluate(f'makeRoom("{server}", {["Host"] + joiners!r})')
            res = ctl.evaluate('startGame()')
            check('room made and game started', bool(code and res), f'{code} -> {res}')

            pages, logs = [], []
            broker = f'+set net_ice_broker ws://127.0.0.1:{SPORT}'
            host_args = f'{broker} +set deathmatch 1 +set maxclients 8 +set qw_bot_nav_autogen 0 +name Host +map lqdm2 +set sv_port_rtc /{res}'
            for args in [host_args] + [f'{broker} +name {j} +connect /{res}' for j in joiners]:
                pg = b.new_page(viewport={'width': 640, 'height': 400})
                pg.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                pg.add_init_script(path=os.path.join(HERE, 'hidden.js'))
                log = []
                pg.on('console', lambda m, log=log: log.append(m.text))
                pg.goto(f'http://127.0.0.1:{PORT}/dev/play.html?game=dm&maps=lqdm2&relay=1&args={urllib.parse.quote(args)}')
                pages.append(pg)
                logs.append(log)
                if len(pages) == 1:          # the host's server first
                    t0 = time.time()
                    while time.time() - t0 < 60 and not any(('joined the server' in l or 'entered the game' in l) for l in log):
                        pg.wait_for_timeout(300)
                    pg.wait_for_timeout(1500)
            host, joiner = logs[0], logs[1]
            inside = lambda j: any(j in l and ('joined' in l or 'entered' in l) for l in host)
            t0 = time.time()
            while time.time() - t0 < 90 and not all(inside(j) for j in joiners):
                pages[1].wait_for_timeout(300)
            for j in joiners:
                check(f'{j} reaches the host\'s game through the room', inside(j), next((l for l in host if j in l), f'no sign of {j} on the host'))
            # in the game both ways: the joiner's chat reaches the host, the host's reaches the joiner
            t0 = time.time()
            while time.time() - t0 < 30 and not any('Torture Pit' in l for l in joiner):     # (lqdm2's title, shown on entering)
                pages[1].wait_for_timeout(300)
            pages[1].wait_for_timeout(1500)
            pages[1].evaluate("Module.command('say hello from the joiner')")
            t0 = time.time()
            while time.time() - t0 < 15 and not any('hello from the joiner' in l for l in host):
                pages[0].wait_for_timeout(300)
            check('the joiner\'s chat reaches the host', any('hello from the joiner' in l for l in host))
            pages[0].evaluate("Module.command('say hi back from the host')")
            t0 = time.time()
            while time.time() - t0 < 15 and not any('hi back from the host' in l for l in joiner):
                pages[1].wait_for_timeout(300)
            check('the host\'s chat reaches the joiner', any('hi back from the host' in l for l in joiner))
            # a minute in the game: the joiners run and turn; nobody's engine loses the game. Then the
            # same with every page hidden (a real browser gives a hidden page no animation frames)
            def play(secs, what):
                marks = [len(l) for l in logs]
                seen = {j: [] for j in joiners}
                t0 = time.time()
                while time.time() - t0 < secs:
                    go = int(time.time() - t0) % 4 < 2
                    for j, pg in zip(joiners, pages[1:]):
                        pg.evaluate("Module.command('%s')" % ('+forward;+right' if go else '-forward;-right;+back'))
                        pos = pg.evaluate('[6, 7, 8].map((i) => window.__engine.mod._sharequake_view_angle(i))')
                        seen[j].append((time.time() - t0, tuple(round(v) for v in pos)))
                    pages[0].wait_for_timeout(1000)
                for pg in pages[1:]:
                    pg.evaluate("Module.command('-forward;-right;-back')")
                lost = [f'{n}: {l}' for n, lg, m in zip(['Host'] + joiners, logs, marks) for l in lg[m:] if DROPPED.search(l)]
                check(f'everyone stays in the game for {secs} s{what}', not lost, lost[0][:160] if lost else '')
                for j in joiners:
                    # (a client cut off from its server stops: its prediction runs out within a second)
                    moves = [t for (_, p), (t, q) in zip(seen[j], seen[j][1:]) if sum((x - y) ** 2 for x, y in zip(p, q)) > 64]
                    late = [t for t in moves if t > secs / 2]
                    check(f'{j} keeps moving to the end{what}', len(moves) >= secs // 6 and len(late) >= 2,
                          f'moved in {len(moves)} of {len(seen[j]) - 1} seconds, {len(late)} in the second half: ' + ' '.join(str(p) for _, p in seen[j][-6:]))
            play(a.stay, '')
            if a.hidden:
                for pg in pages:
                    pg.evaluate('window.__hide(true)')
                play(a.hidden, ' (every page hidden)')
                for pg in pages:
                    pg.evaluate('window.__hide(false)')
                pages[0].wait_for_timeout(1000)
            n0 = len(host)
            pages[0].evaluate("Module.command('status')")
            pages[0].wait_for_timeout(1500)
            listed = host[n0:]
            check('the host still lists every joiner', all(any(j in l for l in listed) for j in joiners), ' | '.join(l.strip() for l in listed[-6:]))
            pages[-1].evaluate("Module.command('say still here')")
            t0 = time.time()
            while time.time() - t0 < 15 and not any('still here' in l for l in host[n0:]):
                pages[0].wait_for_timeout(300)
            check('chat still reaches the host after it', any('still here' in l for l in host[n0:]))
            pages[0].evaluate("Module.command('say and the host too')")
            t0 = time.time()
            while time.time() - t0 < 15 and not all(any('and the host too' in l for l in lg) for lg in logs[1:]):
                pages[0].wait_for_timeout(300)
            check('chat still reaches every joiner after it', all(any('and the host too' in l for l in lg) for lg in logs[1:]))
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(pages[0], os.path.join(a.shots, 'online-host.png'))
                for j, pg in zip(joiners, pages[1:]):
                    shot(pg, os.path.join(a.shots, f'online-{j.lower()}.png'))
            bad = [l for lg in logs for l in lg if 'error' in l.lower() and 'GL Driver' not in l]
            check('no engine errors', not bad, bad[0][:160] if bad else '')
            b.close()
    finally:
        srv_proc.terminate()
        hook.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
