"""Touch splitscreen's Orientation (headless Android phones, upright and on its side; touches through
CDP, never on real hardware).

    "C:/Program Files/Python313/python.exe" tools/verify/touchorient.py [--shots DIR]

Two players on Touch, Facing (settings.splitOrient; src/input/seatviews.js, the engine's
sharequake_split_orient):
- the Splitscreen screen has an Orientation row (Auto / Portrait / Landscape) beside Seats;
- a phone held upright, Auto: the views one above the other, player 2's at the top, turned (its
  controls turned with it), player 1's at the bottom; each player's turn stick turns only them;
- a phone on its side, Auto: side by side, player 2's half turned;
- on its side with Portrait chosen (no lock in a browser tab): still one above the other, as on an
  upright phone; upright with Landscape: side by side.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8885'))
ANDROID_UA = ('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
              'Chrome/131.0.0.0 Mobile Safari/537.36')
START = """([orient]) => import('/src/shell/settings.js').then((st) => {
  st.update({ seats: ['touch', 'touch', 'pad2', 'pad3'], splitLayout: 'facing', splitOrient: orient, touchScheme: 1, touchLayout: null });
  return import('/src/shell/main.js').then(m => m.startGame({
    game: 'dm', maps: ['lqdm2'], seats: [0, 1].map((i) => ({ name: 'P' + (i + 1), topColor: i * 4, bottomColor: i * 4, device: 'touch' })),
    args: ['+set','deathmatch','1','+set','qw_bot_quota','0','+set','qw_bot_nav_autogen','0','+set','cl_splitscreen','1','+map','lqdm2'] })); })"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    a = ap.parse_args()
    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p)
        for W, H, cases in ((390, 844, (('auto', 'stacked'), ('landscape', 'side'))),
                            (844, 390, (('auto', 'side'), ('portrait', 'stacked')))):
            ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, is_mobile=True, has_touch=True, user_agent=ANDROID_UA)
            ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
            ctx.add_init_script("navigator.getGamepads = () => [];")
            page = ctx.new_page()
            log, errors = [], []
            page.on('console', lambda m: log.append(m.text))
            page.on('pageerror', lambda e: errors.append(str(e)))
            cdp = ctx.new_cdp_session(page)
            touch = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in pts]})
            page.goto(f'http://127.0.0.1:{PORT}/index.html')
            wait(page, lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 90)
            shape = 'upright' if H > W else 'on its side'
            if W < H:
                page.evaluate("import('/src/shell/settings.js').then((st) => st.update({ seats: ['touch', 'touch', 'pad0', 'pad1'] }))")
                row = page.evaluate("""() => { const it = __shell.S.split().items().find((i) => i.label === 'Orientation');
                    return it ? it.options.map((o) => o[1]) : null; }""")
                check('Splitscreen: an Orientation row (Auto / Portrait / Landscape)', row == ['Auto', 'Portrait', 'Landscape'], row)

            for orient, want in cases:
                log.clear()
                page.evaluate(START, [orient])
                t0 = time.time()
                while time.time() - t0 < 90 and sum(('joined the server' in l or 'entered the game' in l) for l in log) < 2:
                    page.wait_for_timeout(300)
                wait(page, lambda: page.evaluate('[0, 1].every(s => __shell.engine.mod._sharequake_seat_ready(s))'), 30)
                page.wait_for_timeout(1500)
                st = page.evaluate("""() => ({ seats: __shell.touchSeats.seats.map((t) => { const r = t.canvas.getBoundingClientRect();
                    return { seat: t.seat, r: [r.left, r.top, r.width, r.height].map(Math.round), turned: !!t.turned }; }),
                    pass: __shell.engine.mod.sqCrtInfo?.facing?.rect || null, orient: __shell.touchSeats.orient,
                    fn: typeof __shell.engine.mod._sharequake_split_orient })""")
                s = {x['seat']: x for x in st['seats']}
                name = f'{shape}, {orient}'
                if want == 'stacked':
                    ok = s[1]['r'] == [0, 0, W, H // 2] and s[1]['turned'] and s[0]['r'][1] == H // 2 and s[0]['r'][2] == W and not s[0]['turned']
                    check(f'{name}: one view above the other, player 2 at the top turned, player 1 at the bottom', ok and st['pass'] == [0, 0, 1, 0.5], st)
                else:
                    ok = s[0]['r'] == [0, 0, W // 2, H] and s[1]['r'][0] == W // 2 and s[1]['turned'] and not s[0]['turned']
                    check(f'{name}: side by side, player 2\'s half turned', ok and st['pass'] == [0.5, 0, 1, 1], st)
                check(f'{name}: the engine lays its views out the same way (sharequake_split_orient)', st['fn'] == 'function', st['fn'])
                if a.shots:
                    os.makedirs(a.shots, exist_ok=True)
                    page.screenshot(path=os.path.join(a.shots, f'orient-{W}x{H}-{orient}.png'))

                # each player's turn stick, where it shows, turns only them
                def yaws():
                    return [page.evaluate(f'__shell.engine.mod._sharequake_seat_angle({i}, 1)') for i in range(2)]
                for seat in (0, 1):
                    t = page.evaluate("""(i) => { const tc = __shell.touchSeats.seats.find((t) => t.seat === i); const h = tc.huds.turnStick;
                        const r = tc.canvas.getBoundingClientRect(); const x = h.x + h.w / 2, y = h.y + h.h / 2;
                        return { x: tc.turned ? r.right - x : r.left + x, y: tc.turned ? r.bottom - y : r.top + y, w: h.w, turned: !!tc.turned }; }""", seat)
                    dx = t['w'] * 0.4 * (-1 if t['turned'] else 1)
                    y0 = yaws()
                    touch('touchStart', [(1, (t['x'], t['y']))])
                    for k in range(1, 8):
                        touch('touchMove', [(1, (t['x'] + dx * k / 7, t['y']))])
                        page.wait_for_timeout(30)
                    page.wait_for_timeout(800)
                    touch('touchEnd', [])
                    page.wait_for_timeout(400)
                    y1 = yaws()
                    d = [abs((y1[i] - y0[i] + 180) % 360 - 180) for i in range(2)]
                    check(f'{name}: player {seat + 1}\'s turn stick turns player {seat + 1} only', d[seat] > 15 and d[1 - seat] < 2, d)
            check(f'{shape}: no page errors', not errors, errors[:1])
            ctx.close()
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
