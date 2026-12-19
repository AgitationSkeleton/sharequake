"""Two fingers at once on the touch controls (headless phone; touches simulated through CDP, never
on real hardware).

    "C:/Program Files/Python313/python.exe" tools/verify/touchmulti.py [--scheme 1|2]

The turn stick (scheme 1) or the direction wheel (scheme 2) is held and turned by one thumb while
another finger presses, holds and lets go of Fire over and over, lands in the same instant as the
thumb, and stays down while the thumb lifts and lands again. Fire never claims its touches, and the
stick's doubled box reaches the fire button: the stick used to take the fire finger (it jumped to
the fire button and stopped turning) whenever it was free. Checks, sampled every frame: the stick
only ever follows the thumb, never the fire finger; the view keeps turning the whole time; Fire
fires.

(ShareDoom's tools/verify/touchmulti.py, on a ShareQuake deathmatch on lqdm2.) (The turn stick's stall check: scheme 1 only.)
"""
import argparse, math, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, NOLOCK  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8807'))

W, H = 844, 390          # a phone in landscape


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--scheme', type=int, default=1, choices=(1, 2))
    a = ap.parse_args()
    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p)
        ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2, is_mobile=True, has_touch=True)
        ctx.add_init_script(path=NOLOCK)
        ctx.add_init_script("navigator.getGamepads = () => [];")      # (no real pad on the machine)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        errors = []
        page.on('pageerror', lambda e: errors.append(e.stack or str(e)))
        cdp = ctx.new_cdp_session(page)

        def touch(kind, points):
            # (CDP: touchStart presses the listed points not already down, touchEnd lets go of the listed
            # ones, touchMove moves them: each finger by its id)
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in points]})

        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        page.wait_for_function('window.__shell && window.__shell.state === "title" && !!window.__shell.S', timeout=60000)
        page.evaluate(f"import('/src/shell/settings.js').then((m) => m.update({{ touchScheme: {a.scheme}, touchLayout: null, touchControls: 'auto', tiltMove: 0, tiltTurn: 0 }}))")
        page.evaluate("""import('/src/shell/main.js').then(m => m.startGame({ game: 'dm', maps: ['lqdm2'],
            args: ['+set','deathmatch','1','+set','qw_bot_nav_autogen','0','+map','lqdm2'] }))""")
        t0 = time.time()
        while time.time() - t0 < 60 and not any(('joined the server' in l or 'entered the game' in l) for l in log):
            time.sleep(0.3)
        time.sleep(2.5)
        check('touch controls active', page.evaluate('__shell.touch.active'))
        stick = 'turnStick' if a.scheme == 1 else 'turnRotor'
        hud = page.evaluate(f"""(() => {{ const h = __shell.touch.huds, s = h.{stick}, f = h.fire;
            return {{ sx: s.x + s.w / 2, sy: s.y + s.h / 2, sw: s.w, fx: f.x + f.w / 2, fy: f.y + f.h / 2, fw: f.w, fh: f.h,
                      top: s.y - s.h / 2, fbottom: f.y + f.h * 1.5 }}; }})()""")
        # the fire finger: on Fire's lower edge, where Fire's box and the stick's doubled box overlap
        # (else at Fire's centre: the layout has no overlap)
        F = (hud['fx'], (hud['top'] + hud['fbottom']) / 2 if hud['top'] < hud['fbottom'] else hud['fy'])
        T = (hud['sx'], hud['sy'])
        print(f'stick at {T[0]:.0f},{T[1]:.0f}; fire finger at {F[0]:.0f},{F[1]:.0f}')

        # every frame: whose touch the stick follows (where it went down) and the view's angle
        page.evaluate(f"""(() => {{ window.__samples = [];
            const loop = () => {{ const s = __shell.touch.huds.{stick}, t = s.touch;
              window.__samples.push([performance.now(), t ? t.startX : null, t ? t.startY : null,
                __shell.engine.mod._sharequake_view_angle(1), !!__shell.touch.huds.fire.active, window.__phase || '', t ? t.x : null]);
              requestAnimationFrame(loop); }};
            requestAnimationFrame(loop); }})()""")
        phase = lambda n: page.evaluate(f'window.__phase = {n!r}')

        # the thumb: turns right (the stick held right of where it landed; the wheel circled)
        state = {'k': 0}

        def thumb_at():
            if a.scheme == 1:
                return (T[0] + min(state['k'], 6) * hud['sw'] * 0.07, T[1])
            r, ang = hud['sw'] * 0.3, state['k'] * math.pi / 14
            return (T[0] + r * math.cos(ang), T[1] + r * math.sin(ang))

        def turn(n, fire=None, sleep=0.03):
            for _ in range(n):
                state['k'] += 1
                pts = [(1, thumb_at())] + ([(2, fire)] if fire else [])
                touch('touchMove', pts)
                time.sleep(sleep)

        # 1: thumb and fire finger land in the same instant (the fire finger first)
        phase('together')
        state['k'] = 0
        touch('touchStart', [(2, F), (1, thumb_at())])
        turn(30, fire=F)
        # 2: fire let go and pressed again, over and over, the thumb still turning
        phase('taps')
        for _ in range(6):
            touch('touchEnd', [(2, F)])
            turn(4)
            touch('touchStart', [(2, F)])
            turn(4, fire=F)
        # 3: fire held; the thumb lifts for a moment and lands again
        phase('regrip')
        for _ in range(3):
            touch('touchEnd', [(1, thumb_at())])
            time.sleep(0.12)
            state['k'] = 0
            touch('touchStart', [(1, thumb_at())])
            turn(16, fire=F)
        touch('touchEnd', [(1, thumb_at()), (2, F)])
        time.sleep(0.3)
        phase('')
        smp = page.evaluate('window.__samples')

        held = [s for s in smp if s[1] is not None and s[5]]
        stolen = [s for s in held if math.hypot(s[1] - F[0], s[2] - F[1]) < math.hypot(s[1] - T[0], s[2] - T[1])]
        check('the stick never takes the fire finger', held and not stolen,
              f'{len(stolen)} of {len(held)} frames on the fire finger')

        # the view keeps turning: in every phase, and no 0.4 s stretch (thumb down and moving) without a turn
        def turned(rows):
            if len(rows) < 2:
                return 0
            d = (rows[-1][3] - rows[0][3]) % 360
            return min(d, 360 - d)
        for name in ('together', 'taps', 'regrip'):
            rows = [s for s in smp if s[5] == name]
            check(f'{name}: the view turns', turned(rows) > 8, f'{turned(rows):.1f} degrees')
        # (from when the thumb is fully out: a slow machine takes a while to move it out of the dead band)
        full = T[0] + 6 * hud['sw'] * 0.07 - 1
        rows = [s for s in smp if s[5] in ('together', 'taps') and s[6] is not None and s[6] >= full]
        stalls, i = 0, 0
        for j in range(len(rows)):
            while rows[j][0] - rows[i][0] > 400:
                i += 1
            if rows[j][0] - rows[i][0] > 350 and turned(rows[i:j + 1]) < 0.01:
                stalls += 1
        if a.scheme == 1:      # (the wheel turns only while the thumb moves: a slow test machine pauses it)
            check('no stall in the turn while fire is pressed and let go', stalls == 0, f'{stalls} stalled frames')
        check('Fire fired', any(s[4] for s in smp))
        check('no page errors', not errors, errors[:1])
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
