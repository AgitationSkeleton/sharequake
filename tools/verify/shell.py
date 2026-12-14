"""Shell test (headless): the title screen, the menus and starting games, driven by the keyboard.

    "C:/Program Files/Python313/python.exe" tools/verify/shell.py [--shots DIR] [--gpu]

Checks: the title screen plays Quake's demo under the main menu; Skirmish starts a deathmatch
with bots; Esc opens the pause menu and pauses; Resume closes it; Quit to title goes back to the
demos; Single Player starts the shareware's start map; every engine before is stopped.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8800'))


def main():
    ap = argparse.ArgumentParser()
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

    def snap(page, name):
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            shot(page, os.path.join(a.shots, f'shell-{name}.png'))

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
        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(120)
        def choose(label):
            for _ in range(20):
                if selected() == label:
                    press('Enter')
                    return True
                press('ArrowDown')
            return False

        wait(page, lambda: state() == 'title' and labels(), 60)
        wait(page, lambda: any('Playing demo' in l for l in log), 20)
        check('title: main menu over the demo reel', labels()[:2] == ['Singleplayer', 'Multiplayer'] and any('Playing demo' in l for l in log), ', '.join(labels()))
        snap(page, 'title')
        wait(page, lambda: page.evaluate('document.querySelector("link[rel=icon]").dataset.face') == 'quake', 15)
        check('favicon: Quake\'s face once the shareware is here', page.evaluate('document.querySelector("link[rel=icon]").dataset.face') == 'quake' and page.evaluate('document.querySelector("link[rel=icon]").href.startsWith("data:image/png")'))

        choose('Singleplayer')
        page.wait_for_timeout(500)
        check('singleplayer: games, skirmish games, curated maps', all(x in labels() for x in ('Quake Shareware', 'LibreQuake', 'Deathmatch', 'Team Fortress', 'Maps', 'Load Game')) and 'Prodigy SE' not in ' '.join(labels()), ', '.join(labels()))
        choose('Deathmatch')
        page.wait_for_timeout(500)
        check('skirmish screen: game, episode, map', labels()[:3] == ['Game', 'Episode', 'Map'] and 'Start' in labels() and 'Autohop allowed' in labels(), ', '.join(labels()))
        sel_vals = page.evaluate('[...document.querySelectorAll("#menu .item .val canvas.vtext")].map(c => c.dataset.text)')
        check('skirmish default: Dimension of the Doomed, e1m2', sel_vals[:3] == ['Quake Shareware', 'Dimension of the Doomed', 'e1m2'], ', '.join(sel_vals[:3]))
        snap(page, 'skirmish')
        check('skirmish: Weapons stay, on by default', 'Weapons stay' in labels() and page.evaluate("__shell.menu.items.find(i => i.label === 'Weapons stay').get()"))
        n = len(log)
        choose('Start')
        wait(page, lambda: state() == 'game' and any('joined the server' in l or 'entered the game' in l for l in log[n:]), 90)
        check('skirmish starts a game', state() == 'game', state())
        ga = page.evaluate('__shell.game.args')
        check('Weapons stay (on): deathmatch 3 (id\'s QuakeWorld weapons-stay rules)', ga[ga.index('deathmatch') + 1] == '3', str(ga[:8]))
        check('the deathmatch is on the shareware e1m2', any('e1m2' in l.lower() for l in log[n:]), next((l for l in log[n:] if 'e1m' in l.lower()), 'no e1m2 in the log'))
        wait(page, lambda: any('connected' in l.lower() and 'bot' in l.lower() for l in log[n:]) or sum(' joined' in l or 'entered' in l for l in log[n:]) >= 3, 20)
        page.wait_for_timeout(3000)
        snap(page, 'game')
        engines = page.evaluate('document.querySelectorAll("#game .engine-canvas").length')
        check('one engine at a time', engines == 1, f'{engines} canvases')

        n = len(log)
        press('Escape')
        page.wait_for_timeout(600)
        check('Esc: pause menu', 'Resume' in labels() and page.evaluate('document.body.classList.contains("menu-open")'), ', '.join(labels()))
        notallowed = [l for l in log[n:] if "Can't pause" in l]
        check('the game pauses under the menu', not notallowed, notallowed[0] if notallowed else 'paused')
        snap(page, 'pause')
        choose('Resume')
        page.wait_for_timeout(600)
        check('Resume closes the menu', not page.evaluate('document.body.classList.contains("menu-open")') and state() == 'game')

        press('Escape')
        page.wait_for_timeout(400)
        choose('Quit Game')
        wait(page, lambda: state() == 'title' and labels() and any('Playing demo' in l for l in log[n:]), 60)
        check('Quit Game: back to the demos', state() == 'title' and 'Singleplayer' in labels())

        n = len(log)
        choose('Singleplayer')
        page.wait_for_timeout(500)
        choose('Quake Shareware')
        page.wait_for_timeout(400)
        check('shareware episodes: Introduction, Dimension of the Doomed', labels()[:2] == ['Introduction', 'Dimension of the Doomed'], ', '.join(labels()))
        choose('Dimension of the Doomed')
        page.wait_for_timeout(400)
        check('skill screen', labels()[:4] == ['Easy', 'Normal', 'Hard', 'Nightmare'], ', '.join(labels()))
        choose('Normal')
        wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 60)
        check('single player: shareware e1m1', state() == 'game' and any('entered the game' in l for l in log[n:]))
        page.wait_for_timeout(2500)
        snap(page, 'single')
        # save into slot 1, back to the title, load it again
        press('Escape')
        page.wait_for_timeout(400)
        choose('Save Game')
        page.wait_for_timeout(600)
        press('Enter')                       # slot 1 (the first row)
        wait(page, lambda: not page.evaluate('document.body.classList.contains("menu-open")'), 10)
        saved = page.evaluate("import('/src/storage/saves.js').then(m => m.listSaves()).then(l => l[0] && l[0].title)")
        check('save game: slot 1 kept', bool(saved), saved or 'empty')
        press('Escape')
        page.wait_for_timeout(400)
        choose('Quit Game')
        wait(page, lambda: state() == 'title' and labels(), 60)
        n = len(log)
        choose('Singleplayer')
        page.wait_for_timeout(500)
        choose('Load Game')
        page.wait_for_timeout(800)
        press('Enter')
        wait(page, lambda: state() == 'game' and any('loading game' in l.lower() or 'entered the game' in l.lower() for l in log[n:]), 60)
        loaded = [l for l in log[n:] if 'load' in l.lower()]
        check('load game: back in the saved game', state() == 'game' and loaded, loaded[0][:80] if loaded else 'no load')
        unknown = sorted({l for l in log if l.startswith('Unknown command')})
        check('sharequake.cfg: every setting known to the engine', not unknown, '; '.join(unknown)[:200])
        check('no page errors', not errors, errors[0][:200] if errors else '')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


def wait(page, f, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(300)
    return False


if __name__ == '__main__':
    main()
