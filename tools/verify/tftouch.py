"""Team Fortress on touch (headless phone; touches simulated through CDP, never on real hardware).

    "C:/Program Files/Python313/python.exe" tools/verify/tftouch.py [--shots DIR]

A TF skirmish (2fort5r, no bots) on a landscape phone with the touch controls (src/input/tftouch.js):
TF's team menu brings up the team picker; tapping Red sends its impulse and the player joins the red
team; the class picker follows, its pictures the class skins in red; tapping Spy spawns a red spy;
the TF buttons send their commands (Grenade 1 held: +gren1 then -gren1; Reload; Medic!); the spy's
Disguise button brings up the disguise picker, its team row on the enemy's (blue) and its pictures
in blue, and tapping Soldier runs TF's two disguise menus: the player wears the soldier's skin in
blue; Class brings up the class picker again, the engineer's Build button the build picker with the
sentry gun and dispenser drawn from TF's models, and a pick sends its impulse.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8806'))
W, H = 844, 390


def wait(f, timeout, page):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            v = f()
            if v:
                return v
        except Exception:
            pass
        page.wait_for_timeout(250)
    return None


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
        ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2, is_mobile=True, has_touch=True)
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script("navigator.getGamepads = () => [];")
        page = ctx.new_page()
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        cdp = ctx.new_cdp_session(page)
        touch = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in pts]})

        def snap(name):
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                page.screenshot(path=os.path.join(a.shots, f'tftouch-{name}.png'))

        def tap_at(x, y, hold=120):
            touch('touchStart', [(7, (x, y))])
            page.wait_for_timeout(hold)
            touch('touchEnd', [])
            page.wait_for_timeout(250)

        def tap_el(sel):
            r = page.evaluate('(s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }', sel)
            if r:
                tap_at(*r)
            return r

        def tap_button(bid, hold=120):
            r = page.evaluate('(id) => { const b = __shell.tfTouch.buttons.get(id); if (!b) return null; const c = __shell.touch.canvas.getBoundingClientRect(); return [c.x + b.x + b.w / 2, c.y + b.y + b.h / 2]; }', bid)
            if r:
                tap_at(*r, hold)
            return r

        picker = lambda: page.evaluate('(document.querySelector(".tf-pick") || {}).dataset?.kind || null')
        info = lambda k: page.evaluate('(k) => __shell.tfTouch.userinfo(k)', k)
        cmds = lambda: page.evaluate('window.__cmds.slice()')
        buttons = lambda: page.evaluate('[...__shell.tfTouch.buttons.keys()]')
        cmd = lambda c: page.evaluate('(c) => __shell.engine.command(c)', c)

        def tint(sel):
            """Red-ish and blue-ish pixels over the pictures in a picker (its team colours)."""
            return page.evaluate('''(s) => { let r = 0, b = 0;
                for (const c of document.querySelectorAll(s)) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                  for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; if (d[i] > d[i + 2] + 40) r++; else if (d[i + 2] > d[i] + 40) b++; } }
                return [r, b]; }''', sel)

        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 60, page)
        page.evaluate("""import('/src/shell/settings.js').then((m) => m.update({ touchScheme: 1, touchLayout: null, touchControls: 'auto',
            skirmish: { ...(m.settings.skirmish || {}), bots: 0 } }))""")
        # Singleplayer > Team Fortress > Start (the menus by keys: headless, the page's own events)
        labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')

        def choose(label):
            for _ in range(40):
                if selected() == label:
                    break
                page.keyboard.press('ArrowDown')
                page.wait_for_timeout(100)
            page.keyboard.press('Enter')
            page.wait_for_timeout(400)
        wait(lambda: 'Singleplayer' in labels(), 30, page)
        choose('Singleplayer')
        choose('Team Fortress')
        for _ in range(40):
            if selected() == 'Bots':
                break
            page.keyboard.press('ArrowDown')
            page.wait_for_timeout(100)
        for _ in range(16):
            page.keyboard.press('ArrowLeft')
            page.wait_for_timeout(40)
        n = len(log)
        choose('Start')
        ok = wait(lambda: page.evaluate('window.__shell.state') == 'game' and any('entered the game' in l or 'joined the server' in l for l in log[n:]), 120, page)
        check('TF game started, touch controls on', bool(ok) and page.evaluate('document.body.classList.contains("touch-active")'))
        page.evaluate("""(() => { window.__cmds = []; const e = __shell.touch.eng; const real = e.command;
            e.command = (t) => { window.__cmds.push(t); real(t); }; })()""")

        # ---- team ----
        k = wait(lambda: picker() == 'team', 30, page)
        snap('team')
        teams = page.evaluate('[...document.querySelectorAll(".tf-pick .tf-tile")].map(t => t.dataset.team)')
        check("TF's team menu brings up the team picker (Blue, Red)", k and all(t in teams for t in ('blue', 'red')), teams)
        tp = page.evaluate('[...document.querySelectorAll(".tf-pick .tf-tile")].map(t => !!t.querySelector("canvas.skinpic") && !t.querySelector(".tf-swatch"))')
        check('teams: the default player in each team\'s colours, no colour blocks', tp and all(tp), tp)
        tap_el('.tf-pick .tf-tile[data-team="red"]')
        k = wait(lambda: picker() == 'class', 15, page)
        check('Red sends its impulse (2); the player is on the red team', 'impulse 2' in cmds() and wait(lambda: info('team') == 'red', 5, page),
              f'{cmds()} team {info("team")!r}')

        # ---- class ----
        check('the class picker follows', bool(k), picker())
        wait(lambda: page.evaluate('[...document.querySelectorAll(".tf-pick canvas.skinpic")].every(c => c.dataset.ready)'), 20, page)
        snap('class')
        skins = page.evaluate('[...document.querySelectorAll(".tf-pick canvas.skinpic")].map(c => c.dataset.skin)')
        check('class pictures: the nine TF class skins', all(s in skins for s in ('tf_scout', 'tf_snipe', 'tf_sold', 'tf_demo', 'tf_medic', 'tf_hwguy', 'tf_pyro', 'tf_spy', 'tf_eng')), skins)
        r, bl = tint('.tf-pick canvas.skinpic')
        check('class pictures in the red team\'s colours', r > 3 * bl and r > 500, f'red {r}, blue {bl}')
        rnd = page.evaluate('''(() => { const t = [...document.querySelectorAll(".tf-pick .tf-tile")].find((x) => /random/i.test(x.textContent));
          return t ? { glyph: !!t.querySelector('canvas.tf-glyph'), swatch: !!t.querySelector('.tf-swatch') } : null; })()''')
        check('Random class: a question mark in Quake\'s font, not a colour swatch', rnd and rnd['glyph'] and not rnd['swatch'], rnd)
        geo = page.evaluate('''(() => { const rows = [...document.querySelectorAll(".tf-pick .tf-row")].filter((r) => r.querySelector(".tf-tile"));
          const vw = document.querySelector(".tf-pick").getBoundingClientRect();
          return rows.map((r) => [...r.querySelectorAll(".tf-tile")].map((t) => { const b = t.getBoundingClientRect(), l = t.querySelector("span").getBoundingClientRect();
            return [Math.round(b.left - vw.left), Math.round(vw.right - b.right), Math.round(b.width), Math.round(b.height), Math.round(l.top - b.top)]; })); })()''')
        flat = [t for r in geo for t in r]
        even = len({t[2] for t in flat}) == 1 and len({t[3] for t in flat}) == 1 and len({t[4] for t in flat}) == 1
        centred = all(abs(r[0][0] - r[-1][1]) <= 2 for r in geo)
        check('class tiles: all one size, names level, each row centred', even and centred, geo)
        page.evaluate('window.__cmds.length = 0')
        tap_el('.tf-pick .tf-tile[data-cls="spy"]')
        check('Spy sends its impulse (8)', 'impulse 8' in cmds(), cmds())
        spy = wait(lambda: info('skin') == 'tf_spy', 15, page)
        check('the player spawns a red spy', spy and info('team') == 'red' and info('bottom') == '4', f'{info("skin")} {info("team")} {info("bottom")}')
        page.wait_for_timeout(1500)
        check('no picker once in the game', picker() is None, picker())
        bs = wait(lambda: 'disguise' in buttons() and buttons(), 10, page) or buttons()
        check('TF buttons for a spy: Reload, Gren 1, Gren 2, Medic!, Class, Disguise, Feign', all(x in bs for x in ('reload', 'gren1', 'gren2', 'saveme', 'class', 'disguise', 'feign')), bs)
        snap('spy')

        # ---- the buttons, each hidden or sized in Options, and moved in the layout editor ----
        box = lambda bid: page.evaluate('(id) => { const b = __shell.tfTouch.buttons.get(id); return b ? [b.x, b.y, b.w, b.h] : null; }', bid)
        g0 = box('gren1')
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ tfButtons: { feign: { on: false }, gren1: { on: true, size: 1.35 } } }))")
        page.wait_for_timeout(600)
        g1 = box('gren1')
        check('Team Fortress buttons: Feign hidden, Gren 1 Large', 'feign' not in buttons() and g0 and g1 and g1[2] > g0[2] * 1.25, (buttons(), g0, g1))
        moved = page.evaluate('''() => { const tc = __shell.touch, b = __shell.tfTouch.buttons.get('gren1');
          tc.edit(() => {});
          const x = b.x + b.w / 2, y = b.y + b.h / 2;
          tc.editDown(x, y); tc.editMove({ x: x + tc.w * 0.2, y: y + tc.h * 0.3 }); tc.editUp(); tc.closeEditor();
          return (window.__shell.app || window.__shell).S ? null : null; }''')
        page.wait_for_timeout(600)
        at = page.evaluate("import('/src/shell/settings.js').then((m) => m.settings.tfButtons.gren1 && m.settings.tfButtons.gren1.at)")
        g2 = box('gren1')
        check('Team Fortress buttons: dragged in the layout editor, Gren 1 stays where it was put', at and g2 and g2[0] > g1[0] + 20 and g2[1] > g1[1] + 20, (at, g1, g2))
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ tfButtons: {} }))")
        page.wait_for_timeout(600)

        # ---- the buttons ----
        page.evaluate('window.__cmds.length = 0')
        tap_button('gren1', 400)
        page.wait_for_timeout(300)
        tap_button('reload')
        tap_button('saveme')
        c = cmds()
        check('Gren 1 held: +gren1, let go: -gren1; Reload: reload; Medic!: saveme',
              c[:2] == ['+gren1', '-gren1'] and 'reload' in c and 'saveme' in c, c)
        page.wait_for_timeout(2500)          # (the grenade goes off)

        # ---- disguise ----
        page.evaluate('window.__cmds.length = 0')
        tap_button('disguise')
        k = wait(lambda: picker() == 'spy', 10, page)
        check('Disguise brings up the disguise picker', bool(k) and 'disguise' in cmds(), f'{picker()} {cmds()}')
        on = page.evaluate('(document.querySelector(".tf-pick .tf-teams .tf-tile.on") || {}).dataset?.team')
        check('disguise: the enemy team (blue) chosen to start', on == 'blue', on)
        wait(lambda: page.evaluate('[...document.querySelectorAll(".tf-pick canvas.skinpic")].every(c => c.dataset.ready)'), 20, page)
        snap('disguise')
        r, bl = tint('.tf-pick canvas.skinpic')
        check('disguise pictures in the blue team\'s colours', bl > 1.5 * r and bl > 500, f'red {r}, blue {bl}')
        tap_el('.tf-pick .tf-tile[data-cls="soldier"]')
        dis = wait(lambda: info('skin') == 'tf_sold' and info('bottom') == '13', 25, page)
        check('Soldier, blue: the spy wears the soldier\'s skin in blue (TF\'s Change Skin, then Change Color)', dis,
              f'skin {info("skin")} colour {info("bottom")}; {cmds()}')
        page.wait_for_timeout(800)
        check('no picker after the disguise', picker() is None, picker())

        # ---- class again: the engineer, and his Build ----
        page.evaluate('window.__cmds.length = 0')
        tap_button('class')
        k = wait(lambda: picker() == 'class', 10, page)
        check('Class brings up the class picker', bool(k) and 'changeclass' in cmds(), f'{picker()} {cmds()}')
        tap_el('.tf-pick .tf-tile[data-cls="engineer"]')
        check('Engineer sends its impulse (9)', 'impulse 9' in cmds(), cmds())
        page.wait_for_timeout(1000)
        cmd('kill')
        page.wait_for_timeout(2500)
        f = page.evaluate('(() => { const h = __shell.touch.huds.fire, c = __shell.touch.canvas.getBoundingClientRect(); return [c.x + h.x + h.w / 2, c.y + h.y + h.h / 2]; })()')
        eng = None
        for _ in range(6):
            tap_at(*f, 150)
            eng = wait(lambda: info('skin') == 'tf_eng', 2, page)
            if eng:
                break
        check('respawned an engineer', eng, info('skin'))
        bs = wait(lambda: 'build' in buttons() and buttons(), 10, page) or buttons()
        check('TF buttons for an engineer: Build (no Disguise)', 'build' in bs and 'disguise' not in bs, bs)
        page.evaluate('window.__cmds.length = 0')
        tap_button('build')
        k = wait(lambda: picker() == 'build', 10, page)
        check('Build brings up the build picker', bool(k) and 'build' in cmds(), f'{picker()} {cmds()}')
        # (the menu offers what the engineer's metal allows: the dispenser at the start)
        ready = wait(lambda: page.evaluate('(() => { const c = [...document.querySelectorAll(".tf-pick canvas.tf-build")]; return c.length && c.every(x => x.dataset.ready) ? c.map(x => x.dataset.build) : null; })()'), 20, page)
        check('build picker: its buildings drawn from TF\'s models', ready and 'dispenser' in ready,
              page.evaluate('[...document.querySelectorAll(".tf-pick canvas.tf-build")].map(x => x.dataset.build + ":" + (x.dataset.ready || x.dataset.failed))'))
        both = page.evaluate('''import('/src/input/tftouch.js').then(async (m) => {
            const c = ['sentry', 'dispenser'].map((w) => m.buildingPic(__shell, w, 80));
            for (let i = 0; i < 100 && !c.every((x) => x.dataset.ready || x.dataset.failed); i++) await new Promise((r) => setTimeout(r, 100));
            return c.map((x) => { const d = x.getContext('2d').getImageData(0, 0, x.width, x.height).data; let n = 0;
              for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return [x.dataset.build, x.dataset.ready || x.dataset.failed, n]; }); })''')
        check('the sentry gun (base and turret) and the dispenser pictures drawn', all(r[1] == '1' and r[2] > 500 for r in both), both)
        snap('build')
        page.evaluate('window.__cmds.length = 0')
        tap_el('.tf-pick .tf-tile[data-build="dispenser"]')
        check('Dispenser sends its impulse (1)', 'impulse 1' in cmds(), cmds())
        page.wait_for_timeout(1500)
        check('no picker after building', picker() is None, picker())
        check('no page errors', not errors, errors[:1])
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
