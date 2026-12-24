"""Local games (LAN and Bluetooth, docs/LINK.md) through the shell, headless: two pages whose native
layer is tools/verify/fakelink.js, the network between them tools/verify/linkrelay.mjs.

    "C:/Program Files/Python313/python.exe" tools/verify/lan.py [--kinds lan,bt] [--shots DIR]

For each kind: page A hosts from Multiplayer > LAN (or Bluetooth) > Host a game, with the room
server in its own page; the room box says "LAN game" (no code, no link, nothing in the address).
Page B finds it in Find game (no code field), joins by picking it, says it is ready; A starts a
deathmatch with a bot; both engines play it (the game's packets through the link), B's chat reaches
A. A ends the game (both back in the room), then leaves: B is told the host left. A password room
asks B for its password. A page with no native layer (the website) says the app is needed.
"""
import argparse, os, subprocess, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8943'))
RELAY = int(os.environ.get('SHAREQUAKE_RELAY_PORT', '8944'))
KIND_NAME = {'lan': 'LAN', 'bt': 'Bluetooth'}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--kinds', default='lan,bt')
    ap.add_argument('--shots')
    ap.add_argument('--real', action='store_true', help="LAN through the desktop app's client/link.js (TCP and UDP on 127.0.0.1)")
    a = ap.parse_args()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info != '' else ''), flush=True)
        if not ok:
            fails.append(name)

    relay = subprocess.Popen(['node', os.path.join(HERE, 'linkrelay.mjs'), str(RELAY), *(['--real'] if a.real else [])], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{PORT}/index.html'
    try:
        time.sleep(1)
        with sync_playwright() as p:
            b = launch(p)

            def page(name, linked=True):
                ctx = b.new_context(viewport={'width': 1280, 'height': 720})
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                if os.environ.get('LINKDEBUG'):
                    ctx.add_init_script('window.__linkDebug = true;')
                if linked:
                    ctx.add_init_script(f"window.__linkRelay = {{ url: 'ws://127.0.0.1:{RELAY}', id: '{name}' }};")
                    ctx.add_init_script(path=os.path.join(HERE, 'fakelink.js'))
                ctx.add_init_script(f"if (!localStorage.getItem('sharequake:settings')) localStorage.setItem('sharequake:settings', JSON.stringify({{playerName: '{name}'}}))")
                pg = ctx.new_page()
                log = []
                pg.on('console', lambda m, log=log: log.append(m.text))
                pg.on('pageerror', lambda e, log=log: log.append('PAGEERROR ' + str(e)))
                pg.goto(base)
                wait(pg, lambda: pg.evaluate('window.__shell && window.__shell.state === "title" && !!document.querySelector("#menu .item")'), 90)
                return pg, log

            def sel_label(pg):
                return pg.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')

            def choose(pg, label):
                for _ in range(40):
                    if sel_label(pg) == label:
                        pg.keyboard.press('Enter')
                        pg.wait_for_timeout(300)
                        return True
                    pg.keyboard.press('ArrowDown')
                    pg.wait_for_timeout(60)
                return False

            def to_menu(pg, *labels):
                pg.evaluate('window.__shell.menu.stack.length > 1 && (window.__shell.menu.stack.length = 1, window.__shell.menu.render())')
                pg.wait_for_timeout(200)
                return all(choose(pg, l) for l in labels)

            def click(pg, panel, label):
                pg.click(f'#menu [data-panel="{panel}"] .item:has(.ltext[data-text="{label}"])')
                pg.wait_for_timeout(300)

            def texts(pg):
                return pg.evaluate('''(() => { const m = window.__shell.menu, sc = m.screen || {};
                    const items = sc.panels ? sc.panels().flatMap(p => p.items) : (m.items || []);
                    return items.map(i => i && (i.text || i.label)).filter(Boolean).map(String); })()''')

            def panel_labels(pg, pid):
                return pg.evaluate('(id) => [...document.querySelectorAll(`#menu [data-panel="${id}"] .item .ltext`)].map(e => e.dataset.text)', pid)

            def in_lobby(pg):
                return pg.evaluate('!!(window.__shell.menu.screen && window.__shell.menu.screen.lobby)')

            def members(pg):
                return pg.evaluate('(window.__shell.session?.room?.members || []).map(m => m.name)')

            # ---- the website: no native layer ----
            W, _ = page('Web', linked=False)
            to_menu(W, 'Multiplayer', 'LAN')
            W.wait_for_timeout(500)
            t = texts(W)
            check('the website: LAN says the app is needed, with a link', any('need the ShareQuake app' in x for x in t) and 'Get the app' in t, t)
            W.context.close()

            A, la = page('Alpha')
            B, lb = page('Bravo')
            for kind in a.kinds.split(','):
                K = KIND_NAME[kind]
                # ---- A hosts ----
                to_menu(A, 'Multiplayer', K, 'Host a game')
                opts = A.evaluate('[...document.querySelectorAll("#menu .item")].map(e => e.textContent)')
                check(f'{K}: no "Invite only" among the privacy choices', not any('Invite only' in o for o in opts))
                choose(A, 'Create room')
                ok = wait(A, lambda: in_lobby(A) and A.evaluate('!!window.__shell.session?.room'), 15)
                check(f'{K}: A hosts a room in its own page', ok, A.evaluate('window.__shell.menu.screen?.title') + ' ' + ' | '.join(la[-5:]))
                A.wait_for_timeout(500)
                room_box = A.evaluate('window.__shell.menu.screen.panels().find(p => p.id === "room").items.map(i => i.text || i.label)')
                check(f'{K}: the room box says "{K} game" (no code, no link)', f'{K} game' in room_box and 'Copy link' not in room_box, room_box)
                check(f'{K}: no code in the address', 'join=' not in A.url, A.url)
                A.evaluate("window.__shell.session.settings({ mode: 'dm', game: 'shareware', ep: 'e1', map: 'e1m3', bots: 1, fraglimit: 0, timelimit: 0 })")

                # ---- B finds it and joins ----
                to_menu(B, 'Multiplayer', K, 'Find game')
                labels = panel_labels(B, 'controls')
                check(f'{K}: Find game has no code field', 'Code' not in labels and 'Search' in labels, labels)
                found = wait(B, lambda: B.evaluate('document.querySelectorAll("#menu .roomcard").length') >= 1, 30 if kind == 'bt' else 15)
                check(f'{K}: B finds A\'s room', found, texts(B)[:12])
                if a.shots:
                    os.makedirs(a.shots, exist_ok=True)
                    shot(B, os.path.join(a.shots, f'{kind}-find.png'))
                if found:
                    B.evaluate('document.querySelector("#menu .roomcard").click()')
                joined = wait(B, lambda: in_lobby(B) and sorted(members(B)) == ['Alpha', 'Bravo'], 20)
                check(f'{K}: B joins by picking it', joined, f'{members(B)} {texts(B)} ' + ' | '.join(l for l in lb[-8:]))
                check(f'{K}: A sees B', wait(A, lambda: 'Bravo' in members(A), 10), members(A))
                check(f'{K}: B sees the host\'s settings', wait(B, lambda: B.evaluate('window.__shell.session?.room?.settings?.map') == 'e1m3', 10))
                B.evaluate("window.__shell.session.say('hi from bravo')")
                check(f'{K}: lobby chat reaches A', wait(A, lambda: any(m.get('text') == 'hi from bravo' for m in A.evaluate('window.__shell.session.chat')), 10))
                if a.shots:
                    shot(A, os.path.join(a.shots, f'{kind}-lobby.png'))

                # ---- a game ----
                click(B, 'buttons', 'Ready')
                wait(A, lambda: A.evaluate('window.__shell.session.room.members.every(m => m.ready)'), 10)
                ma, mb = len(la), len(lb)
                click(A, 'buttons', 'Start')
                check(f'{K}: A\'s engine hosts the game', wait(A, lambda: A.evaluate('window.__shell.state') == 'game', 90))
                ok = wait(A, lambda: any('Bravo' in l and ('entered the game' in l or 'joined the server' in l) for l in la[ma:]), 120)
                if os.environ.get('LINKDEBUG'):
                    print('A:', [l.strip() for l in la[ma:] if l.strip()][:60])
                    print('B:', [l.strip() for l in lb[mb:] if l.strip()][:60])
                check(f'{K}: B plays in A\'s game (its packets through the link)', ok and B.evaluate('window.__shell.state') == 'game',
                      B.evaluate('window.__shell.state') + ' / ' + ' | '.join(l.strip() for l in lb[mb:] if l.strip())[-400:])
                B.wait_for_timeout(2000)
                B.evaluate("window.__shell.engine.command('say hello over the link')")
                check(f'{K}: B\'s chat in the game reaches A', wait(A, lambda: any('hello over the link' in l for l in la[ma:]), 15))
                if a.shots:
                    shot(B, os.path.join(a.shots, f'{kind}-game.png'))
                A.evaluate('window.__shell.session.ended()')
                check(f'{K}: A ends the game: both back in the room', wait(B, lambda: B.evaluate('window.__shell.state') == 'title' and in_lobby(B), 30)
                      and wait(A, lambda: A.evaluate('window.__shell.state') == 'title' and in_lobby(A), 30))

                # ---- the host leaves: the room closes for B ----
                click(A, 'buttons', 'Leave')
                closed = wait(B, lambda: B.evaluate('!window.__shell.session') and any('host left' in x.lower() for x in texts(B)), 10)
                check(f'{K}: A leaves: B is told the host left', closed, texts(B)[:6])
                check(f'{K}: A is no longer hosting', not A.evaluate("import('/src/online/link.js').then(m => m.hosting())"))

                # ---- a password room ----
                A.evaluate("localStorage.setItem('sharequake:host', JSON.stringify({ access: 'password' }))")
                A.reload()
                wait(A, lambda: A.evaluate('window.__shell && window.__shell.state === "title"'), 60)
                to_menu(A, 'Multiplayer', K, 'Host a game')
                choose(A, 'Password')
                A.keyboard.type('swordfish')
                A.keyboard.press('Enter')
                A.wait_for_timeout(200)
                choose(A, 'Create room')
                wait(A, lambda: in_lobby(A) and A.evaluate('!!window.__shell.session?.room'), 15)
                to_menu(B, 'Multiplayer', K, 'Find game')
                wait(B, lambda: B.evaluate('document.querySelectorAll("#menu .roomcard").length') >= 1, 30)
                B.evaluate('document.querySelector("#menu .roomcard").click()')
                asked = wait(B, lambda: B.evaluate('window.__shell.menu.screen?.title') == 'Password', 10)
                check(f'{K}: a password room asks for it', asked, B.evaluate('window.__shell.menu.screen?.title'))
                choose(B, 'Password')
                B.keyboard.type('swordfish')
                B.keyboard.press('Enter')
                B.wait_for_timeout(200)
                choose(B, 'Join')
                check(f'{K}: with the password B gets in', wait(B, lambda: in_lobby(B) and 'Alpha' in members(B), 15), members(B))
                click(B, 'buttons', 'Leave')
                click(A, 'buttons', 'Leave')
                A.evaluate("localStorage.setItem('sharequake:host', JSON.stringify({ access: 'public' }))")
                A.reload()
                wait(A, lambda: A.evaluate('window.__shell && window.__shell.state === "title"'), 60)
            errs = [l for l in la + lb if l.startswith('PAGEERROR')]
            check('no page errors', not errs, errs[:3])
            b.close()
    finally:
        relay.terminate()
        web.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED: ' + '; '.join(fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
