"""Touch controls test (headless phone, touches simulated through CDP, never on real hardware).

    "C:/Program Files/Python313/python.exe" tools/verify/touch.py [--shots DIR] [--gpu] [--scheme 3]

A deathmatch on lqdm2 on a landscape phone: the controls show; a drag on the right turns the view;
the move stick moves the player; Fire fires (the weapon's ammo goes down); the Menu button opens
the pause menu, and no button is left held under it. Every slider on the Touch Controls screen
sets only its own value (Tilt move speed and Tilt turn speed used to zero each other).
--scheme 3 (Modern): the floating stick moves the player, a resting finger does not turn, the turn
follows the finger 1:1 (no acceleration), dragging Fire turns and fires, Jump holds and lets go,
Next weapon sends impulse 10, swiping up looks up.
Looking up and down in every layout (--scheme 0, 1, 2; the Modern one above): the turn stick held
down looks down and held up looks up (scheme 1), at the Look speed and the other way round with
Invert mouse Y; a swipe on free screen and Fire dragged look up and down (all of them).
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

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8805'))
W, H = 844, 390
VIEW = (0.15, 0.15, 0.85, 0.75)          # the 3D view, clear of the controls and the HUD
AMMO = (0.59, 0.94, 0.66, 1.0)           # the status bar's ammo count (its right end, on a phone's narrow bar)


def diff(a, b, box=None):
    """Mean pixel change; box in fractions of the picture (x0, y0, x1, y1)."""
    from PIL import Image, ImageChops, ImageStat
    ia, ib = Image.open(a).convert('L'), Image.open(b).convert('L')
    if box:
        w, h = ia.size
        px = (int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h))
        ia, ib = ia.crop(px), ib.crop(px)
    return ImageStat.Stat(ImageChops.difference(ia, ib)).mean[0]


def modern(page, touch, huds, check, shots, hold):
    """--scheme 3: the Modern layout's own checks."""
    check('Modern layout: floating stick, Fire, Jump, Next weapon', all(k in huds for k in ('moveStick', 'fire', 'jump', 'next', 'menu', 'map')),
          ', '.join(sorted(huds)))
    angle = lambda axis: page.evaluate(f'__shell.engine.mod._sharequake_view_angle({axis})')

    def turned(y0, y1):
        d = (y1 - y0) % 360
        return d - 360 if d > 180 else d

    def swipe(tid, x0, y0, dx, dy, rest=0):
        touch('touchStart', [(tid, (x0, y0))])
        page.wait_for_timeout(80)
        for k in range(1, 9):
            touch('touchMove', [(tid, (x0 + dx * k / 8, y0 + dy * k / 8))])
            page.wait_for_timeout(25)
        page.wait_for_timeout(150 + rest)
        touch('touchEnd', [])
        page.wait_for_timeout(250)

    # move: a thumb anywhere on the left half, pushed up: the stick appears under it
    s0 = os.path.join(shots, 'm0.png'); shot(page, s0)
    hold(2, W * 0.2, H * 0.55, 0, -50, 1200)
    s1 = os.path.join(shots, 'm1.png'); shot(page, s1)
    check('Modern: the floating stick moves the player', diff(s0, s1, VIEW) > 6, f'{diff(s0, s1, VIEW):.1f}')

    # swipe look is direct: a finger resting after a swipe turns nothing more (no ramp)
    lx, ly = W * 0.62, H * 0.4
    touch('touchStart', [(1, (lx, ly))])
    page.wait_for_timeout(80)
    for k in range(1, 9):
        touch('touchMove', [(1, (lx + 60 * k / 8, ly))])
        page.wait_for_timeout(25)
    page.wait_for_timeout(300)
    a0 = angle(1)
    page.wait_for_timeout(600)
    a1 = angle(1)
    touch('touchEnd', [])
    page.wait_for_timeout(250)
    check('Modern: a resting finger does not turn', abs(turned(a0, a1)) < 0.01, f'{a0:.2f} -> {a1:.2f}')

    # the same swipe twice as far turns twice as much (no acceleration), right to the right;
    # a swipe across the whole width is SWIPE_DEGREES (180) at Look speed 5
    def swipe_turn(dist):
        b0 = angle(1)
        swipe(1, lx - 60, ly, dist, 0)
        return -turned(b0, angle(1))          # (Quake's yaw grows to the left)
    t1, t2 = swipe_turn(40), swipe_turn(80)
    want = 40 * 180 / W
    check('Modern: turning follows the finger 1:1', 0.8 * want < t1 < 1.2 * want and 1.8 < t2 / t1 < 2.2,
          f'{t1:.2f} then {t2:.2f} degrees (want {want:.2f} then {2 * want:.2f})')

    # fire looks while dragged, and fires (the ammo count changes)
    f = huds['fire']
    h0 = os.path.join(shots, 'm2.png'); shot(page, h0)
    b0 = angle(1)
    touch('touchStart', [(3, (f['x'], f['y']))])
    page.wait_for_timeout(300)
    for k in range(1, 9):
        touch('touchMove', [(3, (f['x'] - 90 * k / 8, f['y']))])
        page.wait_for_timeout(40)
    page.wait_for_timeout(500)
    touch('touchEnd', [])
    page.wait_for_timeout(500)
    h1 = os.path.join(shots, 'm3.png'); shot(page, h1)
    t = turned(b0, angle(1))
    check('Modern: dragging Fire turns and fires', t > 0.8 * 90 * 180 / W and diff(h0, h1, AMMO) > 2,
          f'{t:.1f} degrees, ammo {diff(h0, h1, AMMO):.1f}')

    # next weapon: impulse 10
    page.evaluate("""(() => { const e = __shell.touch.eng; window.__cmds = [];
        const real = e.command; e.command = (t) => { window.__cmds.push(t); real(t); }; })()""")
    n = huds['next']
    touch('touchStart', [(4, (n['x'], n['y']))])
    page.wait_for_timeout(150)
    touch('touchEnd', [])
    page.wait_for_timeout(300)
    cmds = page.evaluate('window.__cmds')
    check('Modern: Next weapon sends impulse 10', cmds == ['impulse 10'], cmds)
    page.evaluate("__shell.engine.command('impulse 2')")      # (the shotgun again, for the Fire check after)

    # swiping up looks up (mouse look is always on: Quake's pitch goes negative looking up)
    p0 = angle(0)
    swipe(1, lx, ly + 60, 0, -80)
    p1 = angle(0)
    check('Modern: swiping up looks up', p1 < p0 - 5, f'pitch {p0:.1f} -> {p1:.1f}')

    # Invert up/down: the same swipe looks down; Invert across: a swipe right turns left
    sets = lambda v: page.evaluate("(v) => import('/src/shell/settings.js').then((m) => m.update(v))", v)
    sets({'touchInvertY': True})
    p0 = angle(0); swipe(1, lx, ly + 60, 0, -80); p1 = angle(0)
    check('Modern, Invert up/down: swiping up looks down', p1 > p0 + 5, f'pitch {p0:.1f} -> {p1:.1f}')
    sets({'touchInvertY': False, 'touchInvertX': True})
    y0 = angle(1); swipe(1, lx - 60, ly, 120, 0); y1 = angle(1)
    check('Modern, Invert across: swiping right turns left', turned(y0, y1) > 5, f'yaw {y0:.1f} -> {y1:.1f}')
    sets({'touchInvertX': False})
    # Lookspring "On letting go": after a swipe down the view eases back to level
    sets({'touchLookspring': 'release', 'touchSpringSpeed': 8})
    swipe(1, lx, ly - 40, 0, 80)
    page.wait_for_timeout(1500)
    p2 = angle(0)
    check('Lookspring on letting go: the view back to level', abs(p2) < 2, f'pitch {p2:.1f}')
    sets({'touchLookspring': 'off'})
    swipe(1, lx, ly - 40, 0, 80)
    page.wait_for_timeout(1500)
    p3 = angle(0)
    check('Lookspring off: the view stays where it was looked', abs(p3) > 5, f'pitch {p3:.1f}')
    page.evaluate('__shell.engine.touchLook(0, -__shell.engine.mod._sharequake_view_angle(0))')


def pitch_checks(page, touch, huds, check, hold, scheme):
    """Looking up and down in the layouts with sticks and the wheel (Quake's pitch grows looking down)."""
    pitch = lambda: page.evaluate('__shell.engine.mod._sharequake_view_angle(0)')
    stg = lambda patch: page.evaluate(f"import('/src/shell/settings.js').then((m) => m.update({patch}))")

    def looked(x, y, dx, dy, ms=600):
        # (from level each time, never up against the limit: straight onto the view, as a swipe does)
        page.evaluate('__shell.engine.touchLook(0, -__shell.engine.mod._sharequake_view_angle(0))')
        page.wait_for_timeout(150)
        p0 = pitch()
        hold(6, x, y, dx, dy, ms)
        return pitch() - p0

    if scheme == 1:
        t = huds['turnStick']
        down = looked(t['x'], t['y'], 0, t['w'] * 0.4)
        up = looked(t['x'], t['y'], 0, -t['w'] * 0.4)
        check('the turn stick held down looks down, held up looks up', down > 8 and up < -8, f'{down:+.1f} then {up:+.1f} degrees')
        side = looked(t['x'], t['y'], t['w'] * 0.4, t['w'] * 0.03)
        check('turning (the thumb a little low) does not tilt the view', abs(side) < 1, f'{side:+.1f} degrees')
        # (short holds: at 10 a long one reaches Quake's pitch limit, 80 degrees)
        stg('{ touchLookV: 2 }')
        slow = looked(t['x'], t['y'], 0, t['w'] * 0.4, 150)
        stg('{ touchLookV: 10 }')
        fast = looked(t['x'], t['y'], 0, t['w'] * 0.4, 150)
        check('Look speed up/down sets how fast the turn stick looks up and down', slow > 2 and fast > 3 * slow, f'{slow:+.1f} at 2, {fast:+.1f} at 10')
        stg('{ touchLookV: 5, touchInvertY: true }')
        inv = looked(t['x'], t['y'], 0, t['w'] * 0.4)
        stg('{ touchInvertY: false }')
        check('Invert up/down: the turn stick held down looks up', inv < -8, f'{inv:+.1f} degrees')
        # (the speed across scales the turn stick's turn: 2 against 10)
        stg('{ touchLookH: 2 }')
        y0 = page.evaluate('__shell.engine.mod._sharequake_view_angle(1)')
        looked(t['x'], t['y'], t['w'] * 0.4, 0, 900)
        ts = abs(((page.evaluate('__shell.engine.mod._sharequake_view_angle(1)') - y0 + 180) % 360) - 180)
        stg('{ touchLookH: 10 }')
        y0 = page.evaluate('__shell.engine.mod._sharequake_view_angle(1)')
        looked(t['x'], t['y'], t['w'] * 0.4, 0, 900)
        tf = abs(((page.evaluate('__shell.engine.mod._sharequake_view_angle(1)') - y0 + 180) % 360) - 180)
        stg('{ touchLookH: 5 }')
        check('Look speed across sets how fast the turn stick turns', ts > 1 and tf > 2 * ts, f'{ts:.1f} at 2, {tf:.1f} at 10')
    # a swipe on free screen (between the controls), and Fire dragged: up and down as the Modern layout's
    fx, fy = W * 0.45, H * 0.45
    up = looked(fx, fy, 0, -60, 200)
    down = looked(fx, fy, 0, 60, 200)
    check('a swipe on free screen looks up and down', up < -5 and down > 5, f'{up:+.1f} then {down:+.1f} degrees')
    f = huds['fire']
    page.evaluate('__shell.engine.touchLook(0, -__shell.engine.mod._sharequake_view_angle(0))')
    page.wait_for_timeout(150)
    p0 = pitch()
    touch('touchStart', [(3, (f['x'], f['y']))])
    page.wait_for_timeout(100)
    for k in range(1, 8):
        touch('touchMove', [(3, (f['x'], f['y'] + 50 * k / 7))])
        page.wait_for_timeout(30)
    page.wait_for_timeout(200)
    touch('touchEnd', [])
    page.wait_for_timeout(400)
    fd = pitch() - p0
    check('Fire dragged down looks down (and fires)', fd > 5, f'{fd:+.1f} degrees')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots', default=os.path.join(os.environ.get('TEMP', '.'), 'sharequake-touch'))
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--scheme', type=int, default=1, choices=(0, 1, 2, 3))
    a = ap.parse_args()
    os.makedirs(a.shots, exist_ok=True)
    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2, is_mobile=True, has_touch=True)
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script("navigator.getGamepads = () => [];")      # (no real pad on the machine)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        cdp = ctx.new_cdp_session(page)
        touch = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in pts]})
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(page, lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 60)

        # Options > Controls > Touch controls: moving any slider leaves every other one alone
        bad = page.evaluate("""(async () => {
            const s = await import('/src/shell/settings.js');
            const keep = Object.fromEntries(['touchMoveSize', 'touchTurnSize', 'tiltMove', 'tiltTurn', 'touchOpacity', 'touchLook'].map((k) => [k, s.settings[k]]));
            s.update({ touchScheme: %d, tiltMove: 4, tiltTurn: 6 });
            const m = __shell.menu;
            m.push(__shell.S.touch());
            const sliders = () => m.items.filter((i) => i.type === 'slider');
            const vals = () => Object.fromEntries(sliders().map((i) => [i.label, i.get()]));
            const bad = [];
            for (const it of sliders()) {
              if (it.disabled) continue;
              const before = vals();
              m.adjust(it, it.get() < it.max ? 1 : -1);
              const after = vals();
              if (after[it.label] === before[it.label]) bad.push(it.label + ' did not move');
              for (const k of Object.keys(before)) if (k !== it.label && after[k] !== before[k]) bad.push(it.label + ' changed ' + k);
            }
            m.pop();
            s.update(keep);
            return bad;
        })()""" % a.scheme)
        check('touch sliders: each sets only its own value', not bad, ', '.join(bad))
        page.evaluate(f"import('/src/shell/settings.js').then((m) => m.update({{ touchScheme: {a.scheme}, touchLayout: null }}))")
        page.evaluate("""import('/src/shell/main.js').then(m => m.startGame({ game: 'dm', maps: ['lqdm2'],
            args: ['+set','deathmatch','1','+set','qw_bot_nav_autogen','0','+map','lqdm2'] }))""")
        wait(page, lambda: any(('joined the server' in l or 'entered the game' in l) for l in log), 60)
        page.wait_for_timeout(2500)
        check('touch controls on during the game', page.evaluate('document.body.classList.contains("touch-active")'))
        s0 = os.path.join(a.shots, 't0.png'); shot(page, s0)

        huds = page.evaluate('''(() => { const h = window.__shell.touch.huds, out = {};
            for (const [k, v] of Object.entries(h)) out[k] = { x: v.x + v.w / 2, y: v.y + v.h / 2, w: v.w };
            return out; })()''')
        def hold(tid, x0, y0, dx, dy, ms):
            touch('touchStart', [(tid, (x0, y0))])
            for k in range(1, 8):
                touch('touchMove', [(tid, (x0 + dx * k / 7, y0 + dy * k / 7))])
                page.wait_for_timeout(30)
            page.wait_for_timeout(ms)
            touch('touchEnd', [])
            page.wait_for_timeout(400)

        if a.scheme == 3:
            modern(page, touch, huds, check, a.shots, hold)
        else:
            pitch_checks(page, touch, huds, check, hold, a.scheme)
        if a.scheme == 1:
            check('dual thumbpad by default, with a Jump button', all(k in huds for k in ('forwardStick', 'turnStick', 'fire', 'jump', 'menu', 'map')),
                  ', '.join(sorted(huds)))

            # look: the turn thumbpad (right), held off centre to the right
            t = huds['turnStick']
            hold(1, t['x'], t['y'], t['w'] * 0.4, 0, 700)
            s1 = os.path.join(a.shots, 't1.png'); shot(page, s1)
            check('the turn thumbpad turns the view', diff(s0, s1, VIEW) > 8, f'{diff(s0, s1, VIEW):.1f}')

            # move: the move thumbpad (left), held forward
            m = huds['forwardStick']
            hold(2, m['x'], m['y'], 0, -m['w'] * 0.4, 1200)
            s2 = os.path.join(a.shots, 't2.png'); shot(page, s2)
            check('the move thumbpad moves the player', diff(s1, s2, VIEW) > 6, f'{diff(s1, s2, VIEW):.1f}')

        # fire: tap Fire three times, the ammo count on the HUD changes
        f = huds['fire']
        hud0 = os.path.join(a.shots, 't3.png'); shot(page, hud0)
        for _ in range(3):
            touch('touchStart', [(3, (f['x'], f['y']))])
            page.wait_for_timeout(150)
            touch('touchEnd', [])
            page.wait_for_timeout(500)
        hud1 = os.path.join(a.shots, 't4.png'); shot(page, hud1)
        check('Fire fires (the ammo count on the HUD changes)', diff(hud0, hud1, AMMO) > 2, f'{diff(hud0, hud1, AMMO):.1f}')

        # jump: held, the pad's jump button is down; let go, up
        j = huds['jump']
        touch('touchStart', [(5, (j['x'], j['y']))])
        page.wait_for_timeout(200)
        down = page.evaluate('navigator.getGamepads().filter(Boolean).some(p => p.id.includes("touch") && p.buttons[0].pressed)')
        touch('touchEnd', [])
        page.wait_for_timeout(200)
        up = page.evaluate('navigator.getGamepads().filter(Boolean).some(p => p.id.includes("touch") && p.buttons[0].pressed)')
        check('Jump is held while touched', down and not up)

        # Touch buttons: each hidden or sized (Scoreboard hidden, Jump large; Menu always there)
        sets = lambda v: page.evaluate("(v) => import('/src/shell/settings.js').then((m) => m.update(v))", v)
        huds_now = lambda: page.evaluate('''(() => { const h = window.__shell.touch.huds, out = {};
            for (const [k, v] of Object.entries(h)) out[k] = { x: v.x + v.w / 2, y: v.y + v.h / 2, w: v.w };
            return out; })()''')
        sets({'touchButtons': {'map': {'on': False}, 'jump': {'size': 1.35}}})
        page.wait_for_timeout(400)
        h2 = huds_now()
        check('Touch buttons: Scoreboard hidden, Jump larger, Menu there', 'map' not in h2 and 'menu' in h2 and h2['jump']['w'] > huds['jump']['w'] * 1.25,
              ', '.join(sorted(h2)))

        # the fire stick: held, it fires; pushed right, it keeps turning right (Quake's yaw shrinks)
        yaw = lambda: page.evaluate('__shell.engine.mod._sharequake_view_angle(1)')
        for mode in ('extra', 'swap'):
            sets({'touchButtons': {}, 'touchFireStick': mode})
            page.wait_for_timeout(400)
            h3 = huds_now()
            fs = h3.get('fireStick')
            gone = {1: 'turnStick', 2: 'turnRotor'}.get(a.scheme, 'fire')
            check(f'Fire stick {mode}: there' + (f', in place of {gone}' if mode == 'swap' else ', the rest as they were'),
                  bool(fs) and ((gone not in h3) if mode == 'swap' else all(k in h3 for k in huds)), ', '.join(sorted(h3)))
            if not fs:
                continue
            a0 = os.path.join(a.shots, f'fs0-{mode}.png'); shot(page, a0)
            y0 = yaw()
            touch('touchStart', [(7, (fs['x'], fs['y']))])
            page.wait_for_timeout(100)
            for k in range(1, 8):
                touch('touchMove', [(7, (fs['x'] + fs['w'] * 0.45 * k / 7, fs['y']))])
                page.wait_for_timeout(30)
            page.wait_for_timeout(900)
            touch('touchEnd', [])
            page.wait_for_timeout(500)
            a1 = os.path.join(a.shots, f'fs1-{mode}.png'); shot(page, a1)
            d = ((yaw() - y0 + 180) % 360) - 180
            check(f'Fire stick {mode}: held it fires, pushed right it turns right', d < -20 and diff(a0, a1, AMMO) > 2,
                  f'{d:+.1f} degrees, ammo {diff(a0, a1, AMMO):.1f}')
        sets({'touchFireStick': 'off'})
        page.wait_for_timeout(400)

        # menu: the menu button opens the pause menu; nothing is held under it
        M = huds['menu']
        touch('touchStart', [(4, (M['x'], M['y']))])
        page.wait_for_timeout(100)
        touch('touchEnd', [])
        page.wait_for_timeout(500)
        labels = page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        check('the Menu button opens the pause menu', 'Resume' in labels, ', '.join(labels))
        held = page.evaluate('navigator.getGamepads().filter(Boolean).flatMap(p => p.buttons.filter(b => b.pressed)).length')
        check('nothing held under the menu', held == 0, f'{held} buttons')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
