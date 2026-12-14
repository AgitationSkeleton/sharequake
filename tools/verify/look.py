"""Look and sound options test (headless): the crosshair, the player colours, random music.

    "C:/Program Files/Python313/python.exe" tools/verify/look.py

Checks: the crosshair is off by default (and an old saved record with it on migrates to off, its
other settings kept); its style, colour, opacity and size reach the engine's cvars; r_lerpmuzzlehack
is 1; the player colour names are drawn in their colours; in a team deathmatch the colour options
are greyed and a settings change leaves the game's colours alone, and the next game has the saved
ones again; random music starts on a map with no music when the option is on, and not when it is off.
"""
import os, re, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8870'))

# LibreQuake's start map asks for no music (worldspawn "sounds" 0)
START_NOMUSIC = """() => import('/src/shell/main.js').then(m => m.startGame({ game: 'librequake', maps: ['start'], args: ['+map', 'start'] }))"""
# a team deathmatch, as the skirmish screen starts one (no bots)
START_TEAM = """(mode) => { const it = window.__shell.S.skirmish('dm').items();
  const set = (l, v) => { const x = it.find(i => i.label === l); if (x) x.set(v); };
  set('Mode', mode); set('Bots', 0);
  it.find(i => i.label === 'Start').run(); }"""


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
        page = new_page(b, viewport={'width': 960, 'height': 600})
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        ev = page.evaluate
        state = lambda: ev('window.__shell && window.__shell.state')

        def boot():
            page.goto(f'http://127.0.0.1:{PORT}/index.html')
            wait(page, lambda: state() == 'title' and ev('!!window.__shell.S'), 60)

        def cvar(name):
            """The engine's value of a cvar (it prints '"name" is "value"')."""
            n = len(log)
            ev(f'window.__shell.engine.command("{name}")')
            pat = re.compile(r'"%s" is "([^"]*)"' % re.escape(name))
            for _ in range(30):
                for l in log[n:]:
                    m = pat.search(l)
                    if m:
                        return m.group(1)
                page.wait_for_timeout(100)
            return None

        def game(start, arg=None, entered=True):
            n = len(log)
            ev(start, arg) if arg is not None else ev(start)
            wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 90)
            page.wait_for_timeout(1500)
            return n

        # ---- settings: an old record (version 1: crosshair on by default) migrates ----
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        ev("""localStorage.setItem('sharequake:settings', JSON.stringify({ playerName: 'Old', topColor: 4, bottomColor: 12, crosshair: true, fov: 100 }))""")
        boot()
        s = ev("import('/src/shell/settings.js').then(m => ({ ...m.settings }))")
        check('migration: the old record\'s crosshair (the old default, on) is off now', s['crosshair'] is False, s.get('crosshair'))
        check('migration: the rest is kept', s['playerName'] == 'Old' and s['topColor'] == 4 and s['bottomColor'] == 12 and s['fov'] == 100,
              f"{s['playerName']} {s['topColor']} {s['bottomColor']} {s['fov']}")
        check('migration: random music on, version 2', s.get('randomMusic') is True and s.get('version') == 2)
        ev("localStorage.removeItem('sharequake:settings')")
        boot()
        d = ev("import('/src/shell/settings.js').then(m => ({ ...m.settings }))")
        check('defaults: crosshair off, simple +, random music on',
              d['crosshair'] is False and d['crosshairStyle'] == 20 and d['randomMusic'] is True, f"{d['crosshair']} {d['crosshairStyle']} {d['randomMusic']}")
        cfg = ev("import('/src/engine/config.js').then(m => import('/src/shell/settings.js').then(s => m.engineConfig(s.settings)))")
        check('config: crosshair 0, r_lerpmuzzlehack 1, random music tracks',
              '\ncrosshair 0\n' in cfg and '\nr_lerpmuzzlehack 1\n' in cfg and 'sq_music_random "4 5 6 7 8 9 10 11"' in cfg)

        # ---- a game on a map with no music: crosshair cvars, random music ----
        n = game(START_NOMUSIC)
        check('engine: crosshair 0 by default', cvar('crosshair') == '0')
        check('engine: r_lerpmuzzlehack 1', cvar('r_lerpmuzzlehack') == '1')
        ok = wait(page, lambda: any('[sq] music random' in l for l in log[n:]), 90)
        check('random music starts on a map with no music', ok, next((l for l in log[n:] if '[sq] music random' in l), 'none'))
        ev("import('/src/shell/settings.js').then(m => m.update({ crosshair: true, crosshairStyle: 14, crosshairColor: 'red', crosshairAlpha: 5, crosshairSize: 3 }))")
        page.wait_for_timeout(800)
        got = [cvar('crosshair'), cvar('crosshaircolor'), cvar('crosshairalpha'), cvar('crosshairsize')]
        check('options reach the engine: style, colour, opacity, size', got == ['14', '255 48 48', '0.5', '6'], str(got))
        ev("import('/src/shell/settings.js').then(m => m.update({ crosshairStyle: 20, crosshairSize: 2 }))")
        page.wait_for_timeout(800)
        check('the simple + (ours, 20) at its size', [cvar('crosshair'), cvar('crosshairsize')] == ['20', '4'])
        # the Video screen shows the crosshair's details only when it is on
        ev("window.__shell.menu.reset(window.__shell.S.video())")
        page.wait_for_timeout(300)
        labels = ev('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        icon = ev('!!document.querySelector("#menu .item canvas.crosshairpic")')
        check('Video: crosshair style (with its picture), colour, opacity, size',
              all(x in labels for x in ('Crosshair style', 'Crosshair colour', 'Crosshair opacity', 'Crosshair size')) and icon, ', '.join(labels))

        # ---- player colours: the names drawn in their colours ----
        ev("import('/src/shell/settings.js').then(m => m.update({ topColor: 4, bottomColor: 13 }))")
        ev("window.__shell.menu.reset(window.__shell.S.options())")
        page.wait_for_timeout(300)
        vals = ev('''[...document.querySelectorAll("#menu .item")].filter(r => /colour/.test(r.querySelector(".ltext")?.dataset.text || ""))
            .map(r => r.querySelector(".vtext")?.dataset.color || "")''')
        want = ev('[4, 13].map(i => window.__shell.theme.playerColour(i))')
        check('colour names drawn in their colours (the row)', vals == want and all(v.startswith('#') for v in vals), f'{vals} vs {want}')
        # the list: every colour its own
        ev('''(() => { const m = window.__shell.menu; const i = m.items.findIndex(x => x.label === 'Shirt colour'); m.sel = i; m.openPopup(i); })()''')
        page.wait_for_timeout(300)
        opts = ev('[...document.querySelectorAll(".dpopup .opt canvas")].map(c => c.dataset.color || "")')
        check('colour names drawn in their colours (the list)', len(opts) == 14 and len(set(opts)) == 14 and all(opts), f'{len(set(opts))} colours')
        rgb = ev('''(() => { const c = [...document.querySelectorAll(".dpopup .opt canvas")][4]; const g = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
            let r = 0, gg = 0, b = 0; for (let i = 0; i < g.length; i += 4) if (g[i + 3] > 128) { r += g[i]; gg += g[i + 1]; b += g[i + 2]; } return [r, gg, b]; })()''')
        check('Red is drawn red', rgb[0] > rgb[1] * 1.5 and rgb[0] > rgb[2] * 1.5, str(rgb))
        ev('window.__shell.menu.closePopup ? window.__shell.menu.closePopup() : null')
        ev("window.__shell.menu.reset(window.__shell.S.pause())")
        ev("document.body.classList.remove('menu-open')")

        # ---- a team deathmatch: the game's colours win, the saved ones stay ----
        game(START_TEAM, 'team')
        check('team deathmatch: a team game', ev('!!(window.__shell.game && window.__shell.game.teamGame)'))
        ev('window.__shell.engine.command("color 3 3")')            # (as TF's team assignment does)
        page.wait_for_timeout(500)
        ev("import('/src/shell/settings.js').then(m => m.update({ fov: 95 }))")   # a settings change reruns the config
        page.wait_for_timeout(800)
        tb = [cvar('topcolor'), cvar('bottomcolor')]
        check('team game: a settings change leaves the game\'s colours', tb == ['3', '3'], str(tb))
        s = ev("import('/src/shell/settings.js').then(m => [m.settings.topColor, m.settings.bottomColor])")
        check('team game: the saved colours are untouched', s == [4, 13], str(s))
        ev("window.__shell.pause()")
        page.wait_for_timeout(300)
        ev("window.__shell.menu.push(window.__shell.S.options())")
        page.wait_for_timeout(300)
        rows = ev('''[...document.querySelectorAll("#menu .item")].map(r => [r.querySelector(".ltext")?.dataset.text || r.textContent, r.classList.contains("disabled")])''')
        dis = {t: d for t, d in rows if t in ('Shirt colour', 'Pants colour')}
        info = ev('window.__shell.menu.items.some(i => i.type === "info" && i.lines.join(" ").includes("team"))')
        check('team game: the colour options are greyed', dis == {'Shirt colour': True, 'Pants colour': True}, str(rows[:5]))
        check('team game: a note says why', bool(info))
        sk = [d for t, d in rows if t == 'Skin']
        check('team deathmatch: the skin is still the player\'s (greyed in TF only)', sk == [False], str(rows[:7]))
        ev("window.__shell.menu.reset(window.__shell.S.pause())")
        # the next game (not a team one): the saved colours again
        game(START_TEAM, 'dm')
        tb = [cvar('topcolor'), cvar('bottomcolor')]
        check('after the team game: the saved colours again', tb == ['4', '13'], str(tb))
        check('deathmatch: not a team game, colours not greyed', not ev('!!window.__shell.game.teamGame'))

        # ---- random music off: none ----
        ev("import('/src/shell/settings.js').then(m => m.update({ randomMusic: false }))")
        n = game(START_NOMUSIC)
        page.wait_for_timeout(12000)
        check('random music off: none plays', not any('[sq] music random' in l for l in log[n:]) and cvar('sq_music_random') == '')

        unknown = sorted({l for l in log if l.startswith('Unknown command')})
        check('every setting known to the engine', not unknown, '; '.join(unknown)[:200])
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
