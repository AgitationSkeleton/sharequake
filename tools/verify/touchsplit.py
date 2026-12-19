"""Touch splitscreen test (headless Android phone: touch emulation, an Android user agent; touches
through CDP, never on real hardware).

    "C:/Program Files/Python313/python.exe" tools/verify/touchsplit.py [--shots DIR] [--gpu]

Checks:
- the Splitscreen screen on a touch screen: "Touch" is a controller choice beside Keyboard + mouse
  and the pads; both players start on Touch (no pad, controllers never changed); two Touch players
  are no "same controller" problem; a Seats row (Facing / Same way) for two players with Touch;
  Keyboard + mouse can be chosen on Android; every row and the "same controller" notice fit
  their box on the phone;
- 2 players on Touch, Same way: a set of controls over each seat's half; player 1's turn stick
  turns player 1 only, player 2's turns player 2 only, and both at once (two fingers, one in each
  half, in one touch event) turn both; each seat's pad is pinned to its seat; a turn stick held down
  looks its player down only (pitch: sharequake_seat_angle axis 0);
- Facing (switched on in the same game): player 2's half of the picture is the Same way picture
  turned 180 degrees (pixels), player 1's is unchanged; player 2's controls are turned too (its
  turn stick, touched where it now shows, turns player 2 only);
- the Modern layout (swipe look, the engine's sharequake_seat_touch_look), a game started Facing:
  the pass and the controls are turned from the start; a swipe in player 2's half turns player 2
  only, one in each half at once turns both; a swipe down in player 2's half looks player 2 down only;
- Keyboard + mouse and Touch together: the keyboard turns player 1, touch player 2.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8884'))
W, H = 844, 390
ANDROID_UA = ('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
              'Chrome/131.0.0.0 Mobile Safari/537.36')

START = """([devices, layout, scheme]) => import('/src/shell/settings.js').then((st) => {
  st.update({ seats: [...devices, 'pad2', 'pad3'].slice(0, 4), splitLayout: layout, touchScheme: scheme, touchLayout: null });
  return import('/src/shell/main.js').then(m => m.startGame({
    game: 'dm', maps: ['lqdm2'], seats: devices.map((d, i) => ({ name: 'P' + (i + 1), topColor: i * 4, bottomColor: i * 4, device: d })),
    args: ['+set','deathmatch','1','+set','qw_bot_quota','0','+set','qw_bot_nav_autogen','0','+set','cl_splitscreen', String(devices.length - 1),'+map','lqdm2'] })); })"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots', default=os.path.join(os.environ.get('TEMP', '.'), 'sharequake-touchsplit'))
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    os.makedirs(a.shots, exist_ok=True)
    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, is_mobile=True, has_touch=True,
                            user_agent=ANDROID_UA)
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script("navigator.getGamepads = () => [];")      # (no real pad on the machine)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        cdp = ctx.new_cdp_session(page)

        def touch(kind, pts):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in pts]})

        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(page, lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 90)

        # ---- the Splitscreen screen on a touch screen ----
        page.evaluate("import('/src/shell/settings.js').then((st) => st.update({ seats: ['kbm', 'pad0', 'pad1', 'pad2'] }))")
        rows = page.evaluate("""() => { const sc = __shell.S.split(); return sc.items().filter((it) => /^(Player \\d|Seats)$/.test(it.label))
            .map((it) => ({ label: it.label, value: it.get(), options: it.options.map((o) => o[1]), ids: it.options.map((o) => o[0]) })); }""")
        p1 = rows[0] if rows else {'options': [], 'value': None}
        check('Android: an Android user agent and a touch screen', page.evaluate('/Android/.test(navigator.userAgent) && navigator.maxTouchPoints > 0'))
        check('"Touch screen" and "Keyboard + mouse" are controller choices', 'Touch screen' in p1['options'] and 'Keyboard + mouse' in p1['options'], str(p1['options']))
        check('both players start on Touch (touch screen, no pad)', [r['value'] for r in rows if r['label'].startswith('Player')] == ['touch', 'touch'],
              str([r['value'] for r in rows]))
        lay = next((r for r in rows if r['label'] == 'Seats'), None)
        check('a Seats row: Facing / Same way', lay is not None and lay['options'] == ['Facing', 'Same way'], str(lay))
        # two Touch players: Start on the screen itself starts the game (no "same controller"), with a set of controls each
        page.evaluate("""() => import('/src/shell/settings.js').then((st) => { st.update({ seats: ['touch', 'touch', 'pad1', 'pad2'] });
            __shell.menu.reset(__shell.S.split()); __shell.S.split().items().find((it) => it.label === 'Start').run(); })""")
        started = wait(page, lambda: page.evaluate('__shell.state === "game" && __shell.touchSeats.seats.length === 2'), 90)
        check('two Touch players: Start starts the game, a set of controls each', started,
              page.evaluate('__shell.menu.screen?.title + " " + __shell.state'))
        page.evaluate("() => __shell.S && import('/src/shell/main.js').then((m) => m.toTitle?.())")
        wait(page, lambda: page.evaluate('__shell.state === "title"'), 60)
        # keyboard + mouse on Android: chosen through the row itself
        kbm = page.evaluate("""() => { const it = __shell.S.split().items().find((x) => x.label === 'Player 1'); it.set('kbm');
            return import('/src/shell/settings.js').then((st) => st.settings.seats[0]); }""")
        check('Keyboard + mouse can be chosen on Android', kbm == 'kbm', kbm)

        # every row fits its box on the phone, and so does the "same controller" notice
        def fits(sel_items):
            return page.evaluate("""() => { const box = document.querySelector('#menu .box, #menu .page, #menu') .getBoundingClientRect();
                const bad = [];
                for (const el of document.querySelectorAll('#menu .item, #menu .para')) {
                  const r = el.getBoundingClientRect();
                  if (r.width === 0) continue;
                  for (const c of el.querySelectorAll('canvas, span, div')) {
                    const q = c.getBoundingClientRect();
                    if (q.width && (q.left < box.left - 1 || q.right > box.right + 1 || q.right > innerWidth || q.left < 0)) { bad.push((el.textContent || el.dataset.text || c.className || '?').slice(0, 40)); break; }
                  }
                }
                return bad; }""")
        page.evaluate("() => { __shell.menu.reset(__shell.S.split()); document.body.classList.add('menu-open'); }")
        page.wait_for_timeout(300)
        bad = fits(None)
        check('the Splitscreen rows fit their box on the phone', not bad, ', '.join(bad))
        shot(page, os.path.join(a.shots, 'screen.png'))
        page.evaluate("""() => import('/src/shell/settings.js').then((st) => { st.update({ seats: ['pad0', 'pad0', 'pad1', 'pad2'] });
            __shell.menu.reset(__shell.S.split()); __shell.S.split().items().find((it) => it.label === 'Start').run(); })""")
        page.wait_for_timeout(300)
        text = page.evaluate("[...document.querySelectorAll('#menu .para')].map((e) => e.textContent || '').join(' ') + ' ' + JSON.stringify(__shell.menu.screen.items.map((i) => i.text || ''))")
        bad = fits(None)
        check('the "same controller" notice shows and fits its box', 'same controller' in text and not bad, ', '.join(bad) or text[:80])
        shot(page, os.path.join(a.shots, 'notice.png'))

        # ---- helpers for the game ----
        def yaw(seat):
            return page.evaluate(f'__shell.engine.mod._sharequake_seat_angle({seat}, 1)')

        def start(devices, layout, scheme):
            log.clear()
            page.evaluate(START, [devices, layout, scheme])
            t0 = time.time()
            while time.time() - t0 < 90 and sum(('joined the server' in l or 'entered the game' in l) for l in log) < len(devices):
                page.wait_for_timeout(300)
            wait(page, lambda: page.evaluate(f'[...Array({len(devices)}).keys()].every(s => __shell.engine.mod._sharequake_seat_ready(s))'), 30)
            page.wait_for_timeout(1500)
            return sum(('joined the server' in l or 'entered the game' in l) for l in log) >= len(devices)

        def hud(seat, name):
            """A seat's control's centre in page coordinates (a turned seat's layer is turned)."""
            return page.evaluate("""([i, name]) => { const tc = __shell.touchSeats.seats.find((t) => t.seat === i); const h = tc.huds[name];
                const r = tc.canvas.getBoundingClientRect(); const x = h.x + h.w / 2, y = h.y + h.h / 2;
                return { x: tc.turned ? r.right - x : r.left + x, y: tc.turned ? r.bottom - y : r.top + y, w: h.w, turned: !!tc.turned,
                         r: [r.left, r.top, r.width, r.height] }; }""", [seat, name])

        def angles():
            return [yaw(0), yaw(1)]

        def turned(before):
            now = angles()
            return [abs((now[s] - before[s] + 180) % 360 - 180) for s in range(2)]

        def hold(points, ms):
            """points: [(id, x0, y0, dx, dy)]: all held at once, moved together, held, let go."""
            touch('touchStart', [(i, (x, y)) for i, x, y, _, _ in points])
            for k in range(1, 8):
                touch('touchMove', [(i, (x + dx * k / 7, y + dy * k / 7)) for i, x, y, dx, dy in points])
                page.wait_for_timeout(30)
            page.wait_for_timeout(ms)
            touch('touchEnd', [])
            page.wait_for_timeout(400)

        def drives(name, points, want):
            b0 = angles()
            hold(points, 900)
            d = turned(b0)
            ok = all((d[s] > 15) if s in want else (d[s] < 2) for s in range(2))
            check(name, ok, 'turned ' + ', '.join(f'p{s + 1} {x:.0f}' for s, x in enumerate(d)))

        def pitches():
            return [page.evaluate(f'__shell.engine.mod._sharequake_seat_angle({s}, 0)') for s in range(2)]

        def looks(name, points, want):
            """want: the seats that should look down (pitch up: Quake's grows looking down)."""
            p0 = pitches()
            hold(points, 700)
            d = [p - q for p, q in zip(pitches(), p0)]
            ok = all((d[s] > 8) if s in want else (abs(d[s]) < 1) for s in range(2))
            check(name, ok, 'pitch ' + ', '.join(f'p{s + 1} {x:+.1f}' for s, x in enumerate(d)))

        def stick_down(seat, ident):
            t = hud(seat, 'turnStick')
            return (ident, t['x'], t['y'], 0, t['w'] * 0.4 * (-1 if t['turned'] else 1))   # (down on the seat's own screen)

        def stick(seat, ident, sign=1):
            t = hud(seat, 'turnStick')
            dx = t['w'] * 0.4 * sign * (-1 if t['turned'] else 1)      # (right on the seat's own screen)
            return (ident, t['x'], t['y'], dx, 0)

        # ---- 2 players on Touch, Same way, dual sticks ----
        check('two Touch seats joined (Same way)', start(['touch', 'touch'], 'same', 1))
        info = page.evaluate("""() => ({ n: __shell.touchSeats.seats.length, on: __shell.touchSeats.seats.map((t) => t.canvas.classList.contains('on')),
            rects: __shell.touchSeats.seats.map((t) => { const r = t.canvas.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }),
            pads: navigator.getGamepads().filter(Boolean).map((p) => p.index), single: __shell.touch.active,
            cfg: __shell.engine.readFile ? null : null })""")
        check('a set of controls over each seat\'s half', info['n'] == 2 and all(info['on']) and info['rects'] == [[0, 0, W // 2, H], [W // 2, 0, W // 2, H]],
              str(info['rects']))
        check('each seat its own virtual pad (indexes 4 and 5), no one-player pad', info['pads'] == [4, 5] and not info['single'], str(info['pads']))
        shot(page, os.path.join(a.shots, 'same.png'))
        drives("player 1's turn stick turns player 1 only", [stick(0, 1)], {0})
        drives("player 2's turn stick turns player 2 only", [stick(1, 2)], {1})
        drives('both turn sticks at once (one finger in each half) turn both', [stick(0, 1), stick(1, 2)], {0, 1})
        looks("player 1's turn stick held down looks player 1 down only", [stick_down(0, 1)], {0})
        looks("player 2's turn stick held down looks player 2 down only", [stick_down(1, 2)], {1})

        # ---- Facing, in the same game: the picture's right half turned round, the controls too ----
        page.wait_for_timeout(800)
        s_same = os.path.join(a.shots, 'facing0.png'); shot(page, s_same)
        page.evaluate("() => { __shell.touchSeats.facing = true; __shell.crt.apply(); }")
        page.wait_for_timeout(800)
        s_face = os.path.join(a.shots, 'facing1.png'); shot(page, s_face)
        from PIL import Image, ImageChops, ImageStat
        A, B = Image.open(s_same).convert('L'), Image.open(s_face).convert('L')
        w, h = A.size
        # (the controls' layer is drawn over the picture: compare the 3D view's middle, away from them)
        def crop(img, x0, x1):
            return img.crop((int(x0 * w), int(0.12 * h), int(x1 * w), int(0.72 * h)))
        mean = lambda x, y: ImageStat.Stat(ImageChops.difference(x, y)).mean[0]
        right_same, right_face = A.crop((w // 2, 0, w, h)), B.crop((w // 2, 0, w, h))
        rot = right_same.rotate(180)
        box = (int(0.1 * (w // 2)), int(0.3 * h), int(0.9 * (w // 2)), int(0.6 * h))  # (a band clear of both controls' layouts)
        d_rot, d_plain = mean(rot.crop(box), right_face.crop(box)), mean(right_same.crop(box), right_face.crop(box))
        left = mean(crop(A, 0.1, 0.4), crop(B, 0.1, 0.4))
        info = page.evaluate('__shell.engine.mod.sqCrtInfo')
        check('Facing: player 2\'s half is the Same way picture turned 180 degrees', d_rot < 6 and d_plain > d_rot * 2,
              f'turned {d_rot:.1f}, as it was {d_plain:.1f}; pass {info}')
        check("Facing: player 1's half unchanged", left < 6, f'{left:.1f}')
        t2 = hud(1, 'turnStick')
        check("Facing: player 2's controls turned round", t2['turned'] and page.evaluate(
            "getComputedStyle(__shell.touchSeats.seats[1].canvas).transform") != 'none', str(t2))
        drives("Facing: player 2's turn stick (where it now shows) turns player 2 only", [stick(1, 2)], {1})
        drives('Facing: both at once turn both', [stick(0, 1), stick(1, 2)], {0, 1})
        page.evaluate("() => { __shell.touchSeats.facing = false; __shell.crt.apply(); }")

        # ---- the Modern layout: swipe look per seat (sharequake_seat_touch_look) ----
        check('two Touch seats joined (Modern layout, Facing from the start)', start(['touch', 'touch'], 'facing', 3))
        has = page.evaluate('typeof __shell.engine.mod._sharequake_seat_touch_look')
        check('the engine has sharequake_seat_touch_look', has == 'function', has)
        page.wait_for_timeout(500)
        f = page.evaluate('({ pass: __shell.engine.mod.sqCrtInfo?.facing || null, turned: __shell.touchSeats.seats.map((t) => !!t.turned) })')
        check('a game started with Facing: the pass turns player 2, its controls turned', f['pass'] is not None and f['turned'] == [False, True], str(f))
        # (player 2's half is turned: its own right side, the look side, is the page's left of that half)
        drives("Modern: a swipe in player 2's half turns player 2 only", [(2, W * 0.6, H * 0.6, -70, 0)], {1})
        drives("Modern: a swipe in player 1's half turns player 1 only", [(1, W * 0.35, H * 0.4, 70, 0)], {0})
        drives('Modern: a swipe in each half at once turns both', [(1, W * 0.35, H * 0.4, 70, 0), (2, W * 0.6, H * 0.6, -70, 0)], {0, 1})
        # (player 2 is turned: up the page is down on its screen)
        looks("Modern: a swipe down in player 2's half looks player 2 down only", [(2, W * 0.6, H * 0.6, 0, -70)], {1})

        # ---- Keyboard + mouse for player 1, Touch for player 2 ----
        check('Keyboard + mouse and Touch seats joined', start(['kbm', 'touch'], 'same', 1))
        n = page.evaluate('__shell.touchSeats.seats.map((t) => t.seat)')
        check('only the Touch seat has controls', n == [1], str(n))
        b0 = angles()
        page.keyboard.down('ArrowRight'); page.wait_for_timeout(900); page.keyboard.up('ArrowRight'); page.wait_for_timeout(300)
        d = turned(b0)
        check('the keyboard turns player 1 only', d[0] > 15 and d[1] < 2, f'p1 {d[0]:.0f}, p2 {d[1]:.0f}')
        drives("the Touch seat's turn stick turns player 2 only", [stick(1, 2)], {1})
        check('no page errors', not errors, errors[0][:200] if errors else '')
        b.close()
    web.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
