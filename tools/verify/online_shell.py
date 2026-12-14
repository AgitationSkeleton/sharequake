"""Online through the shell (headless, all on this machine): two pages, the real menus.

    "C:/Program Files/Python313/python.exe" tools/verify/online_shell.py [--shots DIR] [--gpu]

Starts the room server (wrangler dev, its Discord log pointed at a catcher here: never the real
webhook) and gives the pages ?server= for it. Page A: Multiplayer > Host a game > Create room: the
address gets ?join=CODE; the lobby has ShareDoom's boxes in order (players, buttons, chat, map,
room, game settings). A copies the invite link; page B opens it and lands in the room (address too),
reads the host's settings, says it is ready (A's Start waits for that), opens Options from the room,
changes its name (A's player list follows) and comes back to the room, then leaves (the address
loses the code). A starts a game with 15 bots (the server full: A and 15 bots); B joins by typing
the code and drops into the game under way: a bot leaves for B, never "server is full". Chat from
B's engine reaches A's; A ends the game and B is back in the room.

SHAREQUAKE_LIVE=1 uses the deployed room server instead (the pages get ?server=live).
"""
import argparse, http.server, os, re, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8933'))
SPORT = int(os.environ.get('SHAREQUAKE_SERVER_PORT', '8934'))
HOOK = int(os.environ.get('SHAREQUAKE_HOOK_PORT', '8935'))     # the Discord log's catcher
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))


class Hook(http.server.BaseHTTPRequestHandler):
    """Takes the room server's Discord log and drops it (nothing leaves this machine)."""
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
    a = ap.parse_args()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-online-{os.getpid()}')
    live = os.environ.get('SHAREQUAKE_LIVE') == '1'
    server = f'http://127.0.0.1:{SPORT}'
    health = 'https://sharequakeserver.viosarcade.xyz/health' if live else server + '/health'
    hook = None if live else http.server.ThreadingHTTPServer(('127.0.0.1', HOOK), Hook)
    if hook:
        threading.Thread(target=hook.serve_forever, daemon=True).start()
    srv_proc = None if live else subprocess.Popen(
        ['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state,
         '--var', f'DISCORD_WEBHOOK:http://127.0.0.1:{HOOK}/hook'],
        cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    query = '?server=live' if live else f'?server={server}'
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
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
        base = f'http://127.0.0.1:{PORT}/index.html'
        with sync_playwright() as p:
            b = launch(p, gpu=a.gpu)
            pages, logs = [], []
            for name in ('Alpha', 'Bravo'):
                ctx = b.new_context(viewport={'width': 1280, 'height': 720})
                ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=f'http://127.0.0.1:{PORT}')
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                ctx.add_init_script(f"if (!localStorage.getItem('sharequake:settings')) localStorage.setItem('sharequake:settings', JSON.stringify({{playerName: '{name}'}}))")
                pg = ctx.new_page()
                log = []
                pg.on('console', lambda m, log=log: log.append(m.text))
                pages.append(pg)
                logs.append(log)
            A, B = pages

            def booted(pg):
                return wait(pg, lambda: pg.evaluate('window.__shell && window.__shell.state === "title" && !!document.querySelector("#menu .item")'), 90)

            A.goto(base + query)
            booted(A)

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

            def click(pg, panel, label):
                """A synthetic click in the page (headless; never the real mouse) on a lobby item."""
                pg.click(f'#menu [data-panel="{panel}"] .item:has(.ltext[data-text="{label}"])')
                pg.wait_for_timeout(300)

            def panels(pg):
                return pg.evaluate('''[...document.querySelectorAll("#menu .panels > .panel")].map(p => ({
                    id: p.dataset.panel,
                    labels: [...p.querySelectorAll(".item .ltext")].map(e => e.dataset.text),
                    readonly: [...p.querySelectorAll(".item.readonly .ltext")].map(e => e.dataset.text),
                    disabled: [...p.querySelectorAll(".item.disabled .ltext")].map(e => e.dataset.text),
                    tags: [...p.querySelectorAll(".pslot")].map(s => [s.dataset.name || ("bots " + s.dataset.bots), [...s.querySelectorAll(".ptag")].map(t => t.dataset.tag)]),
                }))''')

            def panel(pg, pid):
                return next((x for x in panels(pg) if x['id'] == pid), {'labels': [], 'readonly': [], 'disabled': [], 'tags': []})

            def in_lobby(pg):
                return pg.evaluate('!!(window.__shell.menu.screen && window.__shell.menu.screen.lobby)')

            def join_param(pg):
                return pg.evaluate('new URLSearchParams(location.search).get("join")')

            # ---- A hosts: the code in the address, ShareDoom's lobby ----
            choose(A, 'Multiplayer')
            choose(A, 'Host a game')
            choose(A, 'Create room')
            code = None
            if wait(A, lambda: A.evaluate('window.__shell.session && window.__shell.session.room && window.__shell.session.room.code'), 15):
                code = A.evaluate('window.__shell.session.room.code')
            check('A hosts a room from the Multiplayer screen', bool(code), code or 'no room')
            check('hosting puts the code in the address (?join=CODE)', wait(A, lambda: join_param(A) == code, 5), A.url)
            wait(A, lambda: in_lobby(A) and len(panels(A)) == 6, 10)
            order = [x['id'] for x in panels(A)]
            check('the lobby\'s boxes, in ShareDoom\'s order', order == ['players', 'buttons', 'chat', 'map', 'room', 'settings'], ', '.join(order))
            check('the host\'s buttons: Start, Options, Leave', panel(A, 'buttons')['labels'] == ['Start', 'Options', 'Leave'], panel(A, 'buttons')['labels'])
            check('the room box: Copy link', panel(A, 'room')['labels'] == ['Copy link'], panel(A, 'room')['labels'])
            want = ['Mode', 'Game', 'Episode', 'Map', 'Bots', 'Bot skill', 'Frag limit', 'Time limit', 'Weapons stay', 'Autohop allowed', 'Privacy']
            check('the game box: the room\'s settings in order, then its privacy', panel(A, 'settings')['labels'] == want, panel(A, 'settings')['labels'])
            check('the host edits them', not panel(A, 'settings')['readonly'], panel(A, 'settings')['readonly'])
            check('the player list: the host, crowned, Host and You', panel(A, 'players')['tags'][:1] == [['Alpha', ['host', 'you']]]
                  and A.evaluate('!!document.querySelector("#menu .pslot .crown")'), panel(A, 'players')['tags'])
            check('the chat line', panel(A, 'chat')['labels'] == ['>'], panel(A, 'chat')['labels'])
            click(A, 'room', 'Copy link')
            link = A.evaluate('window.__shell.lastInviteLink || ""')
            check('Copy link: the room\'s invite link', link.startswith(base + '?join=' + code), link)
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(A, os.path.join(a.shots, 'lobby-host.png'))

            # ---- B opens the link: straight into the room ----
            B.goto(link)
            booted(B)
            ok2 = wait(B, lambda: B.evaluate('(window.__shell.session?.room?.members || []).length') == 2 and in_lobby(B), 20)
            check('opening the link lands B in the room', ok2, ', '.join(m['name'] for m in (B.evaluate('window.__shell.session?.room?.members || []') or [])))
            check('B\'s address shows the code too', wait(B, lambda: join_param(B) == code, 5), B.url)
            A.evaluate("window.__shell.session.settings({ mode: 'dm', game: 'shareware', ep: 'e1', map: 'e1m3', bots: 2 })")
            check('B sees the host\'s settings', wait(B, lambda: B.evaluate('window.__shell.session.room.settings.map') == 'e1m3', 10))
            B.wait_for_timeout(400)
            st_b = panel(B, 'settings')
            check('B reads the settings (all read-only)', st_b['labels'] == want and st_b['readonly'] == want, st_b)
            check('B\'s buttons: Ready, Options, Leave', panel(B, 'buttons')['labels'] == ['Ready', 'Options', 'Leave'], panel(B, 'buttons')['labels'])
            pl = panel(B, 'players')['tags']
            check('B\'s player list: Alpha the host, Bravo not ready (you), then the bots',
                  pl == [['Alpha', ['host']], ['Bravo', ['notready', 'you']], ['bots 2', []]], pl)
            check('A\'s Start waits until B is ready', wait(A, lambda: 'Start' in panel(A, 'buttons')['disabled'], 5), panel(A, 'buttons'))
            click(B, 'buttons', 'Ready')
            check('B says it is ready: A sees it and may start',
                  wait(A, lambda: ['Bravo', ['ready']] in panel(A, 'players')['tags'] and 'Start' not in panel(A, 'buttons')['disabled'], 5), panel(A, 'players')['tags'])
            if a.shots:
                shot(B, os.path.join(a.shots, 'lobby-joiner.png'))

            # ---- Options from the room, and back ----
            click(B, 'buttons', 'Options')
            check('Options opens from the room', wait(B, lambda: B.evaluate('window.__shell.menu.screen?.title') == 'Options', 5))
            check('Options says the room sees a new name', B.evaluate('window.__shell.menu.items.some(i => i.type === "info" && /everyone sees your new name/.test(i.lines[0]))'))
            choose(B, 'Player name')
            B.keyboard.press('Control+A')
            B.keyboard.type('Charlie')
            B.keyboard.press('Enter')
            B.wait_for_timeout(300)
            check('a new name in Options: the room\'s player list follows',
                  wait(A, lambda: any(t[0] == 'Charlie' for t in panel(A, 'players')['tags']), 8), panel(A, 'players')['tags'])
            B.keyboard.press('Escape')
            check('back from Options: B is in the room again', wait(B, lambda: in_lobby(B) and len(panels(B)) == 6, 5), B.evaluate('window.__shell.menu.screen?.title'))

            # ---- B leaves: the address loses the code ----
            click(B, 'buttons', 'Leave')
            check('leaving clears the code from the address', wait(B, lambda: join_param(B) is None and not B.evaluate('!!window.__shell.session'), 5), B.url)
            check('A sees B leave', wait(A, lambda: A.evaluate('window.__shell.session.room.members.length') == 1, 8))

            # ---- A plays with 15 bots: the server full; B joins and a bot makes room ----
            A.evaluate("window.__shell.session.settings({ bots: 15, fraglimit: 0, timelimit: 0 })")
            wait(A, lambda: A.evaluate('window.__shell.session.room.settings.bots') == 15, 5)
            n0 = len(logs[0])
            click(A, 'buttons', 'Start')
            check('A\'s engine hosts the game', wait(A, lambda: A.evaluate('window.__shell.state') == 'game', 60))
            A.wait_for_timeout(1500)
            A.evaluate("window.__shell.engine.command('qw_bot_verbose 1')")
            # (bots come one a second: the last of the 16 places is slot 15)
            bots_in = wait(A, lambda: any('added (slot 15' in l for l in logs[0][n0:]), 60)
            check('the server fills: A and 15 bots (16 of 16)', bots_in, next((l.strip() for l in reversed(logs[0][n0:]) if ' added (slot' in l), 'no bot added'))
            A.wait_for_timeout(1500)
            check('the game is on the chosen episode\'s map (shareware e1m3)', any('e1m3' in l.lower() or 'necropolis' in l.lower() for l in logs[0][n0:]), next((l for l in logs[0][n0:] if 'e1m' in l.lower()), 'no e1m3 in the log'))
            m0, b0 = len(logs[0]), len(logs[1])
            choose(B, 'Multiplayer')
            choose(B, 'Join by code')
            choose(B, 'Room code')
            B.keyboard.type(code or '')
            B.keyboard.press('Enter')
            B.wait_for_timeout(300)
            choose(B, 'Join')
            check('B joins by typing the code (the address gets it again)', wait(B, lambda: join_param(B) == code, 15), B.url)
            joined = wait(A, lambda: any('Charlie' in l and ('connected' in l or 'entered' in l) for l in logs[0][m0:]), 90)
            check('B drops into the full game: a bot makes room', joined and any('to make room for a player' in l for l in logs[0][m0:]),
                  next((l for l in logs[0][m0:] if 'make room' in l), 'no bot left'))
            full = [l for l in logs[0][m0:] + logs[1][b0:] if 'server is full' in l or 'full connect' in l]
            check('nobody is refused with "server is full"', not full, full[:2])
            wait(B, lambda: B.evaluate('window.__shell.state') == 'game', 30)
            B.wait_for_timeout(3000)
            back = sum(1 for l in logs[0][m0:] if l.strip().startswith('bot ') and ' added' in l)
            botlines = [l.strip() for l in logs[0][m0:] if l.strip().startswith('bot ') or 'Charlie' in l or 'full' in l]
            check('the bots stay one fewer while B plays (no bot comes back over the limit)', back == 0, f'{back} added: ' + ' | '.join(botlines[:24]))
            B.evaluate("window.__shell.engine.command('say hello alpha')")
            check('B\'s chat reaches A in the game', wait(A, lambda: any('hello alpha' in l for l in logs[0]), 15))
            # ---- a setting changed in the game (the pause menu's Options), by the host and by B: the
            # shell reruns the config; the game's own setup (the host's sv_port_rtc, pausable...) stays,
            # and both play on together for a minute, B running about ----
            s0, sb = len(logs[0]), len(logs[1])
            for pg in (A, B):
                pg.evaluate("import('/src/shell/settings.js').then((m) => m.update({ fov: m.settings.fov === 100 ? 105 : 100 }))")
            spots, t0 = [], time.time()
            while time.time() - t0 < 60:
                go = int(time.time() - t0) % 4 < 2
                B.evaluate("window.__shell.engine.command('%s')" % ('+forward;+right' if go else '-forward;-right;+back'))
                spots.append((time.time() - t0, tuple(round(v) for v in B.evaluate('[6, 7, 8].map((i) => window.__shell.engine.mod._sharequake_view_angle(i))'))))
                A.wait_for_timeout(1000)
            B.evaluate("window.__shell.engine.command('-forward;-right;-back')")
            lost = [l for l in logs[0][s0:] + logs[1][sb:] if re.search(r'timed out|connection lost|disconnect|broker closing|left the game', l, re.I)]
            check('after a settings change in the game, A and B stay in it for 60 s', not lost and A.evaluate('window.__shell.state') == 'game' and B.evaluate('window.__shell.state') == 'game',
                  lost[0][:160] if lost else A.evaluate('window.__shell.state') + '/' + B.evaluate('window.__shell.state'))
            moves = [t for (_, p), (t, q) in zip(spots, spots[1:]) if sum((x - y) ** 2 for x, y in zip(p, q)) > 64]
            check('B keeps moving all the while', len(moves) >= 10 and sum(t > 30 for t in moves) >= 2, f'moved in {len(moves)} of {len(spots) - 1} seconds')
            B.evaluate("window.__shell.engine.command('say still here')")
            check('B\'s chat still reaches A after it', wait(A, lambda: any('still here' in l for l in logs[0][s0:]), 15))
            if a.shots:
                shot(B, os.path.join(a.shots, 'online-game-b.png'))
            A.evaluate("window.__shell.session.ended()")
            back = wait(B, lambda: B.evaluate('window.__shell.state') == 'title' and in_lobby(B), 30)
            check('the host ends the game: B is back in the room', back)
            check('after the game B says ready again', wait(B, lambda: ['Charlie', ['notready', 'you']] in panel(B, 'players')['tags'], 5), panel(B, 'players')['tags'])
            b.close()
    finally:
        if srv_proc:
            srv_proc.terminate()
        if hook:
            hook.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
