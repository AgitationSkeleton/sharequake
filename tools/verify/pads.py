"""Gamepad test (headless, fake pads in the page): splitscreen controllers and the Start button.

    "C:/Program Files/Python313/python.exe" tools/verify/pads.py

navigator.getGamepads is replaced by scripted pads (a real pad on the machine is never seen).
Checks:
- the Splitscreen screen: each player's Controller choice, "(none)" for a pad not plugged in, and
  "Two players have the same controller" when two seats share one;
- 3-player splitscreen with pads 0, 1 and 2 plugged in and the seats Keyboard + mouse, Gamepad 2,
  Gamepad 1: without any button press, pad 1's stick turns player 2 only, pad 0's player 3 only,
  pad 2 (no seat chose it) nobody; the keyboard turns player 1 only;
- 2-player splitscreen with the keyboard on player 2 and Gamepad 1 on player 1: each drives its seat;
- Start opens the shell's pause menu;
- the browser's pad numbers not matching the screen's choices (in_padautoassign 2, gl_vidweb.c):
  a pad at index 1 while the seat chose Gamepad 1 (index 0, plugged in but never touched) takes the
  seat on its first press (or stick push), and the idle pad then turns nobody; a pad plugged in after the game
  started, which the browser lists only after its first button press, takes a seat whose pad is
  missing; two pads at indexes 1 and 2 for seats Gamepad 1 + Gamepad 2 each drive one player.
"""
import os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8801'))

FAKE_PADS = """
(() => {
  const pads = [];
  const mk = (i) => ({ index: i, id: 'Fake pad ' + i, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) });
  window.__padConnect = (i) => { pads[i] = mk(i); };
  window.__padDisconnect = (i) => { pads[i] = undefined; };
  // as browsers do: no pad is listed until a button is pressed on one
  let hidden = false;
  window.__padsHide = () => { hidden = true; };
  window.__padSet = (i, { axes, buttons } = {}) => {
    const p = pads[i]; if (!p) return;
    p.axes = axes || [0, 0, 0, 0];
    p.buttons.forEach((b, k) => { const on = !!(buttons && buttons[k]); b.pressed = on; b.value = on ? 1 : 0; });
    p.timestamp++;
  };
  navigator.getGamepads = () => {
    if (hidden && pads.some((p) => p && p.buttons.some((b) => b.pressed))) hidden = false;
    return hidden ? [null, null, null, null] : [pads[0] || null, pads[1] || null, pads[2] || null, pads[3] || null];
  };
})();
"""

START = """([seats, devices]) => import('/src/shell/settings.js').then((st) => { st.update({ seats: devices });
  return import('/src/shell/main.js').then(m => m.startGame({
    game: 'dm', maps: ['lqdm2'], seats: seats.map((n, i) => ({ name: n, topColor: i * 4, bottomColor: i * 4, device: devices[i] })),
    args: ['+set','deathmatch','1','+set','qw_bot_quota','0','+set','qw_bot_nav_autogen','0','+set','cl_splitscreen', String(seats.length - 1),'+map','lqdm2'] })); })"""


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
        ctx = b.new_context(viewport={'width': 960, 'height': 600})
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script(FAKE_PADS)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        t0 = time.time()
        while time.time() - t0 < 60 and page.evaluate('!(window.__shell && window.__shell.state === "title" && window.__shell.S)'):
            page.wait_for_timeout(300)
        for k in (0, 1, 2):
            page.evaluate(f'__padConnect({k})')

        # ---- the Splitscreen screen ----
        rows = page.evaluate("""() => import('/src/shell/settings.js').then((st) => {
            st.update({ seats: ['kbm', 'pad0', 'pad1', 'pad2'] });
            const sc = __shell.S.split(); const items = sc.items();
            return items.filter((it) => /^Player \\d$/.test(it.label)).map((it) => ({ label: it.label, value: it.get(), options: it.options.map((o) => o[1]) })); })""")
        check('a Controller choice per player (2 by default)', [r['label'] for r in rows] == ['Player 1', 'Player 2'], str([r['label'] for r in rows]))
        check('defaults: keyboard + mouse, then the pads in order', [r['value'] for r in rows] == ['kbm', 'pad0'], str([r['value'] for r in rows]))
        opts = rows[0]['options'] if rows else []
        check('pad labels, "(none)" when not plugged in', opts == ['Keyboard + mouse', 'Gamepad 1', 'Gamepad 2', 'Gamepad 3', 'Gamepad 4 (none)'], str(opts))
        dup = page.evaluate("""() => import('/src/shell/settings.js').then((st) => {
            st.update({ seats: ['pad0', 'pad0', 'pad1', 'pad2'] });
            __shell.menu.reset(__shell.S.split());
            const start = __shell.S.split().items().find((it) => it.label === 'Start'); start.run();
            const text = __shell.menu.screen.items.map((it) => it.text || '').join(' ');
            st.update({ seats: ['kbm', 'pad0', 'pad1', 'pad2'] });
            return { text, state: __shell.state }; })""")
        check('two players with one controller: refused', 'same controller' in dup['text'], dup['text'])

        def yaw(seat):
            return page.evaluate(f'__shell.engine.mod._sharequake_seat_angle({seat}, 1)')

        def turned(n, act):
            before = [yaw(s) for s in range(n)]
            act(True)
            page.wait_for_timeout(1000)
            act(False)
            page.wait_for_timeout(300)
            return [abs((yaw(s) - before[s] + 180) % 360 - 180) for s in range(n)]

        def stick(k):
            return lambda on: page.evaluate(f'__padSet({k}, {{axes: [0, 0, {1 if on else 0}, 0]}})')

        def key(on):
            (page.keyboard.down if on else page.keyboard.up)('ArrowRight')

        def start(seats, devices):
            log.clear()
            page.evaluate(START, [seats, devices])
            t0 = time.time()
            while time.time() - t0 < 60 and sum(('joined the server' in l or 'entered the game' in l) for l in log) < len(seats):
                page.wait_for_timeout(300)
            page.wait_for_timeout(1500)
            return sum(('joined the server' in l or 'entered the game' in l) for l in log) >= len(seats)

        def drives(name, n, act, seat):
            d = turned(n, act)
            others = [x for s, x in enumerate(d) if s != seat]
            check(f'{name} turns player {seat + 1} only' if seat is not None else f'{name} turns nobody',
                  (d[seat] > 20 if seat is not None else True) and all(x < 2 for x in others),
                  'turned ' + ', '.join(f'p{s + 1} {x:.0f}' for s, x in enumerate(d)))

        # ---- 3 players: keyboard, Gamepad 2, Gamepad 1; pad 2 plugged in but chosen by nobody ----
        check('three seats joined', start(['One', 'Two', 'Three'], ['kbm', 'pad1', 'pad0', 'pad2']))
        drives('pad 2 (Gamepad 2), no press first,', 3, stick(1), 1)
        drives('pad 1 (Gamepad 1)', 3, stick(0), 2)
        drives('pad 3 (no seat)', 3, stick(2), None)
        drives('the keyboard', 3, key, 0)

        # ---- 2 players: Gamepad 1 on player 1, the keyboard on player 2 ----
        check('two seats joined', start(['One', 'Two'], ['pad0', 'kbm', 'pad1', 'pad2']))
        drives('pad 1 on player 1', 2, stick(0), 0)
        drives('the keyboard on player 2', 2, key, 1)

        page.evaluate('__padSet(0, {buttons: {9: true}})')
        page.wait_for_timeout(500)
        page.evaluate('__padSet(0, {})')
        page.wait_for_timeout(400)
        menu = page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        check('Start opens the pause menu', 'Resume' in menu, ', '.join(menu))

        def press(k, b=0):
            page.evaluate(f'__padSet({k}, {{buttons: {{{b}: true}}}})')
            page.wait_for_timeout(300)
            page.evaluate(f'__padSet({k}, {{}})')
            page.wait_for_timeout(300)

        # ---- the browser's numbers are not the screen's: a pad at index 1, an idle one at 0 ----
        check('2 seats (keyboard, Gamepad 1) joined', start(['One', 'Two'], ['kbm', 'pad0', 'pad1', 'pad2']))
        page.evaluate('__padDisconnect(2)')
        drives('pad at index 1 (a stick push is its first press)', 2, stick(1), 1)
        drives('the idle pad at index 0 (its seat taken)', 2, stick(0), None)
        drives('the keyboard', 2, key, 0)

        # ---- no pad at the start, the browser hiding pads until a press, one plugged in later at index 2 ----
        for k in (0, 1, 2):
            page.evaluate(f'__padDisconnect({k})')
        page.evaluate('__padsHide()')
        check('2 seats with no pad plugged in joined', start(['One', 'Two'], ['kbm', 'pad0', 'pad1', 'pad2']))
        page.evaluate('__padConnect(2)')
        drives('a pad plugged in later, hidden until pressed,', 2, stick(2), None)
        press(2)
        drives('the pad plugged in later, after its first press,', 2, stick(2), 1)

        # ---- two pads at indexes 1 and 2 (none at 0) for the seats Gamepad 1 and Gamepad 2 ----
        page.evaluate('__padConnect(1)')
        check('2 seats (Gamepad 1, Gamepad 2) joined', start(['One', 'Two'], ['pad0', 'pad1', 'kbm', 'pad2']))
        press(2)
        drives('pad at index 2 (Gamepad 1 missing: it takes player 1)', 2, stick(2), 0)
        drives('pad at index 1 (Gamepad 2)', 2, stick(1), 1)
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
