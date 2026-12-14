"""Online through the shell (headless, all on this machine): two pages, the real menus.

    "C:/Program Files/Python313/python.exe" tools/verify/online_shell.py [--shots DIR] [--gpu]

Starts the room server (wrangler dev). Page A: Online > Host; page B: Online > Room code (typed)
> Join. Both see each other in the room; A changes the map and B sees it; A presses Start: A's
engine hosts, B's joins it through the room; chat from B's engine reaches A's. Then A ends the
game and both are back in the room.

SHAREQUAKE_LIVE=1 uses the deployed room server instead (the pages get ?server=live).
"""
import argparse, os, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8804'))
SPORT = 8812          # (session.js uses this port for a local page)
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-online-{os.getpid()}')
    live = os.environ.get('SHAREQUAKE_LIVE') == '1'
    health = 'https://sharequakeserver.viosarcade.xyz/health' if live else f'http://127.0.0.1:{SPORT}/health'
    srv_proc = None if live else subprocess.Popen(['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state],
                                cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(health, timeout=5).status == 200:
                    break
            except Exception:
                time.sleep(0.5)
        web = devserver.serve(PORT)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = launch(p, gpu=a.gpu)
            pages, logs = [], []
            for name in ('Alpha', 'Bravo'):
                ctx = b.new_context(viewport={'width': 960, 'height': 600})
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                ctx.add_init_script(f"localStorage.setItem('sharequake:settings', JSON.stringify({{playerName: '{name}'}}))")
                pg = ctx.new_page()
                log = []
                pg.on('console', lambda m, log=log: log.append(m.text))
                pg.goto(f'http://127.0.0.1:{PORT}/index.html' + ('?server=live' if live else ''))
                pages.append(pg)
                logs.append(log)
            A, B = pages
            for pg in pages:
                wait(pg, lambda pg=pg: pg.evaluate('window.__shell && window.__shell.state === "title" && !!document.querySelector("#menu .item")'), 60)

            def labels(pg):
                return pg.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')

            def choose(pg, label):
                for _ in range(30):
                    if pg.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""') == label:
                        pg.keyboard.press('Enter')
                        pg.wait_for_timeout(300)
                        return True
                    pg.keyboard.press('ArrowDown')
                    pg.wait_for_timeout(80)
                return False

            choose(A, 'Multiplayer')
            choose(A, 'Host a game')
            choose(A, 'Create room')
            code = None
            if wait(A, lambda: A.evaluate('window.__shell.session && window.__shell.session.room && window.__shell.session.room.code'), 15):
                code = A.evaluate('window.__shell.session.room.code')
            check('A hosts a room from the Online screen', bool(code), code or 'no room')
            choose(B, 'Multiplayer')
            choose(B, 'Join by code')
            choose(B, 'Room code')
            B.keyboard.type(code or '')
            B.keyboard.press('Enter')
            B.wait_for_timeout(300)
            choose(B, 'Join')
            ok2 = wait(B, lambda: B.evaluate('(window.__shell.session?.room?.members || []).length') == 2, 15)
            check('B joins by typing the code', ok2, ', '.join(m['name'] for m in (B.evaluate('window.__shell.session?.room?.members || []') or [])))
            A.evaluate("window.__shell.session.settings({ mode: 'dm', game: 'shareware', ep: 'e1', map: 'e1m3', bots: 0 })")
            check('B sees the host\'s settings', wait(B, lambda: B.evaluate('window.__shell.session.room.settings.map') == 'e1m3', 10))
            B.wait_for_timeout(300)
            check('the room offers game, episode and map', all(x in labels(B) for x in ('Mode', 'Game', 'Episode', 'Map')), ', '.join(labels(B)))
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(B, os.path.join(a.shots, 'online-room.png'))
            n0, n1 = len(logs[0]), len(logs[1])
            choose(A, 'Start')
            check('A\'s engine hosts the game', wait(A, lambda: A.evaluate('window.__shell.state') == 'game', 60))
            joined = wait(A, lambda: any('Bravo' in l and 'connected' in l for l in logs[0][n0:]), 60)
            check('B\'s engine joins it through the room', joined, next((l for l in logs[0][n0:] if 'Bravo' in l), ''))
            check('the game is on the chosen episode\'s map (shareware e1m3)', any('e1m3' in l.lower() or 'necropolis' in l.lower() for l in logs[0][n0:]), next((l for l in logs[0][n0:] if 'e1m' in l.lower()), 'no e1m3 in the log'))
            wait(B, lambda: B.evaluate('window.__shell.state') == 'game', 30)
            B.wait_for_timeout(3000)
            B.evaluate("window.__shell.engine.command('say hello alpha')")
            check('B\'s chat reaches A in the game', wait(A, lambda: any('hello alpha' in l for l in logs[0]), 15))
            if a.shots:
                shot(B, os.path.join(a.shots, 'online-game-b.png'))
            A.evaluate("window.__shell.session.ended()")
            back = wait(B, lambda: B.evaluate('window.__shell.state') == 'title' and B.evaluate('!!(window.__shell.menu.screen && window.__shell.menu.screen.room)'), 30)
            check('the host ends the game: B is back in the room', back)
            b.close()
    finally:
        if srv_proc:
            srv_proc.terminate()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
