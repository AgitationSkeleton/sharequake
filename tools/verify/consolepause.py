"""Console + pause test (headless), and maps for servers the player joins.

    "C:/Program Files/Python313/python.exe" tools/verify/consolepause.py

Pointer lock is stubbed (headless Chrome has none): requestPointerLock locks at once, exitPointerLock
unlocks, both fire pointerlockchange as a browser does.

Checks: the console opened with ` doesn't pause the game; "pause" typed in the console, then the
pause menu and Resume: the game runs again (pause toggled, so Resume used to pause it again); the
engine's console still down when the menu closes is shut and the mouse locked again; Esc closes a
console the shell didn't see open; Resume with a pad's A leaves the mouse free, and a key press in the
game takes it again (keyboard + mouse and a gamepad take turns); a server's map that the catalog has (dm4ish) is fetched and added when the engine's
client asks (cl_parse.c, cmd 'reconnect'), and one it doesn't have is left to the server.
"""
import os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402
from pads import FAKE_PADS  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8845'))

STUB = """(() => {
  let locked = null;
  const fire = () => setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0);
  Object.defineProperty(Document.prototype, 'pointerLockElement', { get() { return locked; }, configurable: true });
  Element.prototype.requestPointerLock = function () { if (locked !== this) { locked = this; fire(); } return Promise.resolve(); };
  Document.prototype.exitPointerLock = function () { if (locked) { locked = null; fire(); } };
})();"""


def main():
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 960, 'height': 720})
        page.add_init_script(STUB)
        page.add_init_script(FAKE_PADS)
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')

        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        sel = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')
        menu = lambda: page.evaluate('document.body.classList.contains("menu-open")')
        locked = lambda: page.evaluate('!!document.pointerLockElement')
        want = lambda: page.evaluate('window.__shell.engine && window.__shell.engine.mod.sqWantLock')

        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(150)

        def choose(label):
            for _ in range(30):
                if sel() == label:
                    press('Enter')
                    page.wait_for_timeout(300)
                    return True
                press('ArrowDown')
            return False

        wait(page, lambda: state() == 'title' and sel(), 60)
        for l in ('Singleplayer', 'Quake Shareware', 'Dimension of the Doomed', 'Normal'):
            choose(l)
        wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log), 90)
        check('single player starts', state() == 'game')
        page.wait_for_timeout(1500)
        page.mouse.click(480, 360)                  # (a click on the game locks the mouse: FTE asks)
        page.wait_for_timeout(800)
        check('mouse locked in the game', locked() and want() == 1, f'locked {locked()} want {want()}')

        # ` in the game: the console, no pause menu; ` again: back to the game, locked
        press('Backquote')
        page.wait_for_timeout(800)
        check('console: engine frees the mouse, no pause menu', want() == 0 and not locked() and not menu(), f'want {want()} locked {locked()} menu {menu()}')
        press('Backquote')
        page.wait_for_timeout(800)
        check('console closed: locked again', want() == 1 and locked() and not menu(), f'want {want()} locked {locked()} menu {menu()}')

        # "pause" typed in the console, the console shut, then the pause menu and Resume
        press('Backquote')
        page.wait_for_timeout(500)
        page.keyboard.type('pause')
        press('Enter')
        page.wait_for_timeout(500)
        press('Backquote')
        page.wait_for_timeout(500)
        pauses = lambda: [l for l in log if 'paused the game' in l]
        check('console "pause" pauses', pauses() and 'unpaused' not in pauses()[-1], (pauses() or ['-'])[-1])
        press('Escape')
        page.wait_for_timeout(500)
        check('Esc: pause menu', menu())
        if sel() != 'Resume':
            choose('Resume')
        else:
            press('Enter')
        page.wait_for_timeout(2000)
        check('Resume: the menu stays shut', not menu(), f'menu {menu()}')
        check('Resume: the game runs again', pauses() and 'unpaused' in pauses()[-1], (pauses() or ['-'])[-1])
        check('Resume: mouse locked', want() == 1 and locked(), f'want {want()} locked {locked()}')

        # the engine's console down when the menu closes: Resume shuts it and locks the mouse
        press('Escape')
        page.wait_for_timeout(500)
        page.evaluate("window.__shell.engine.command('toggleconsole')")
        page.wait_for_timeout(800)
        check('console down under the menu', want() == 0, f'want {want()}')
        if sel() != 'Resume':
            choose('Resume')
        else:
            press('Enter')
        page.wait_for_timeout(2000)
        check('Resume: no pause menu again', not menu(), f'menu {menu()}')
        check('Resume: console shut, mouse locked', want() == 1 and locked(), f'want {want()} locked {locked()}')

        # a console the shell missed: Esc closes it rather than opening the pause menu
        page.evaluate("window.__shell.engine.command('toggleconsole')")
        page.wait_for_timeout(800)
        page.evaluate("window.__shell.consoleOpen = false")
        press('Escape')
        page.wait_for_timeout(800)
        check('Esc closes a console the shell missed', want() == 1 and not menu(), f'want {want()} menu {menu()}')

        # the pad's Resume leaves the mouse free; a key press takes it again
        page.evaluate('__padConnect(0)')
        press('Escape')
        page.wait_for_timeout(500)
        if sel() != 'Resume':
            choose('Resume')
            press('Escape')
            page.wait_for_timeout(500)
        page.evaluate('__padSet(0, {buttons: {0: true}})')
        page.wait_for_timeout(300)
        page.evaluate('__padSet(0, {})')
        page.wait_for_timeout(800)
        check('pad A resumes: the mouse is left free', not menu() and not locked(), f'menu {menu()} locked {locked()}')
        press('KeyW')
        page.wait_for_timeout(500)
        check('a key in the game takes the mouse again', locked() and not menu(), f'locked {locked()} menu {menu()}')

        # a joined server's map: the catalog's comes from the shell, an unknown one is the server's
        known = page.evaluate("window.__shell.engine.mod.needMap('dm4ish', 'reconnect')")
        unknown = page.evaluate("window.__shell.engine.mod.needMap('zz_no_such_map', 'reconnect')")
        check('server map in the catalog: the shell fetches it', known is True or known == 1, str(known))
        check('server map not in the catalog: left to the server', not unknown, str(unknown))
        ok = wait(page, lambda: page.evaluate("window.__shell.engine.mod.hasFile('id1/maps/dm4ish.bsp')"), 60)
        check('dm4ish added to the game files', ok)

        check('no page errors', not errors, '; '.join(errors[:3]))
        b.close()
    srv.shutdown()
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
