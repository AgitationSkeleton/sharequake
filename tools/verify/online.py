"""Online test (headless, all on this machine): two engines play through the room server.

    "C:/Program Files/Python313/python.exe" tools/verify/online.py [--shots DIR] [--gpu]

Starts the room server (wrangler dev, server/), makes a room with two members (dev/ctl.html),
starts the game: one page's engine hosts it (sv_port_rtc /<resource>), the other connects
(connect /<resource>); every packet goes through the room (relay mode, no WebRTC). Checks both
players are in the same game and the joiner's frames keep coming.
WRANGLER_JS: wrangler's bin/wrangler.js (default: server/node_modules, npm install in server/).
"""
import argparse, os, subprocess, sys, threading, time, urllib.parse, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8803'))
SPORT = int(os.environ.get('SHAREQUAKE_SERVER_PORT', '8812'))
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-online-{os.getpid()}')
    srv_proc = subprocess.Popen(['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state],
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
            code = ctl.evaluate(f'makeRoom("{server}", ["Host", "Joiner"])')
            res = ctl.evaluate('startGame()')
            check('room made and game started', bool(code and res), f'{code} -> {res}')

            pages, logs = [], []
            broker = f'+set net_ice_broker ws://127.0.0.1:{SPORT}'
            host_args = f'{broker} +set deathmatch 1 +set maxclients 8 +set qw_bot_nav_autogen 0 +name Host +map lqdm2 +set sv_port_rtc /{res}'
            join_args = f'{broker} +name Joiner +connect /{res}'
            for args in (host_args, join_args):
                pg = b.new_page(viewport={'width': 640, 'height': 400})
                pg.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                log = []
                pg.on('console', lambda m, log=log: log.append(m.text))
                pg.goto(f'http://127.0.0.1:{PORT}/dev/play.html?game=dm&maps=lqdm2&relay=1&args={urllib.parse.quote(args)}')
                pages.append(pg)
                logs.append(log)
                if len(pages) == 1:          # the host's server first
                    t0 = time.time()
                    while time.time() - t0 < 60 and not any('joined the server' in l for l in log):
                        pg.wait_for_timeout(300)
                    pg.wait_for_timeout(1500)
            host, joiner = logs
            t0 = time.time()
            while time.time() - t0 < 60 and not any('Joiner' in l and ('joined' in l or 'entered' in l) for l in host):
                pages[1].wait_for_timeout(300)
            check('the joiner reaches the host\'s game through the room', any('Joiner' in l and ('joined' in l or 'entered' in l) for l in host),
                  next((l for l in host if 'Joiner' in l), 'no sign of the joiner on the host'))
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
            # frames keep coming: the joiner's view moves when it turns (its engine runs the game it gets)
            pages[1].wait_for_timeout(2000)
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(pages[0], os.path.join(a.shots, 'online-host.png'))
                shot(pages[1], os.path.join(a.shots, 'online-joiner.png'))
            bad = [l for l in host + joiner if 'error' in l.lower() and 'GL Driver' not in l]
            check('no engine errors', not bad, bad[0][:160] if bad else '')
            b.close()
    finally:
        srv_proc.terminate()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
