"""Team Fortress keys, viewmodel actions, TF score limit and TF's fov (headless).

    "C:/Program Files/Python313/python.exe" tools/verify/tfbinds.py [--shots DIR] [--no-game]

Checks: an old settings record (no TF keys, no viewmodel actions) loads cleanly; Options >
Controls has a Quake keys and a Team Fortress keys screen; the viewmodel actions are in the shared
list and unbound; a shared key changed in one screen shows in the other; the TF actions are bound
only in a TF game's config, over the shared keys they share; the TF skirmish screen has a Score
limit that reaches the server's command line (fraglimit); in a TF game the player's fov survives
TF's "fov 90" (stuffed by the server at a respawn) and comes back after a server zoom.
"""
import argparse, os, re, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8860'))

# a settings record from before the TF keys: one shared binding changed, nothing else
OLD = '{"playerName":"Tester","fov":110,"bindings":{"jump":["Space","Mouse1",""],"forward":["KeyW","ArrowUp",""]}}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--no-game', action='store_true', help='menus and config only (no TF game)')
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
            shot(page, os.path.join(a.shots, f'tfbinds-{name}.png'))

    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        page.evaluate(f"localStorage.setItem('sharequake:settings', {OLD!r})")
        page.reload()

        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')
        # a bind row's three keys, as the menu has them (item.get())
        row = lambda label: page.evaluate('''(l) => { const s = window.__shell.menu.screen; const it = (typeof s.items === 'function' ? s.items() : s.items).find(i => i.label === l); return it ? it.get() : null; }''', label)
        # every row's label (long ones wrap and draw differently: from the items, not the page)
        rows = lambda: page.evaluate('''() => { const s = window.__shell.menu.screen; return (typeof s.items === 'function' ? s.items() : s.items).filter(i => i.type === 'bind').map(i => i.label); }''')
        stg = lambda expr: page.evaluate(f"import('/src/shell/settings.js').then(m => {expr})")

        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(120)

        def select(label):
            for _ in range(60):
                if selected() == label:
                    return True
                press('ArrowDown')
            return False

        def choose(label):
            ok = select(label)
            if ok:
                press('Enter')
                page.wait_for_timeout(400)
            return ok

        wait(page, lambda: state() == 'title' and labels(), 60)

        # ---- old settings migrate ----
        mig = stg('({ tf: m.settings.tfBindings, jump: m.bindingsOf(m.ACTIONS, m.settings.bindings).jump, view: m.bindingsOf(m.ACTIONS, m.settings.bindings).viewtoggle, reload: m.bindingsOf(m.TF_ACTIONS, m.settings.tfBindings).reload, fov: m.settings.fov })')
        check('old settings: kept, TF keys and viewmodel actions at their defaults',
              mig['tf'] is None and mig['jump'] == ['Space', 'Mouse1', ''] and mig['view'] == ['', '', ''] and mig['reload'] == ['KeyR', '', ''] and mig['fov'] == 110, str(mig))

        # ---- the two screens ----
        choose('Options')
        choose('Controls')
        check('Controls: Quake keys and Team Fortress keys', 'Quake keys' in labels() and 'Team Fortress keys' in labels(), ', '.join(labels()))
        choose('Quake keys')
        q = rows()
        check('Quake keys: the shared and Quake-only actions, no TF ones',
              all(x in q for x in ('Move forward', 'Jump / swim up', 'Quick save')) and 'Reload' not in q and 'Grenade 1' not in q, ', '.join(q))
        vm = {x: row(x) for x in ('Hide viewmodel', 'Show viewmodel', 'Toggle viewmodel')}
        check('viewmodel actions: there, unbound', all(v == ['', '', ''] for v in vm.values()), str(vm))
        snap(page, 'quake')
        # change Move forward's first key to O here...
        select('Move forward')
        press('Enter')
        page.wait_for_timeout(300)
        press('KeyO')
        page.wait_for_timeout(300)
        check('Quake keys: Move forward rebound to O', row('Move forward')[0] == 'KeyO', str(row('Move forward')))
        press('Escape')
        page.wait_for_timeout(400)
        choose('Team Fortress keys')
        t = rows()
        check('Team Fortress keys: TF actions and the shared ones, no Quick save',
              all(x in t for x in ('Reload', 'Grenade 1', 'Grenade 2', 'Change class', 'Call for medic', 'Special skill', 'Move forward', 'Toggle viewmodel')) and 'Quick save' not in t, ', '.join(t))
        # ...and it shows on the TF screen (one setting)
        check('shared key: the change shows on the Team Fortress screen', row('Move forward')[0] == 'KeyO', str(row('Move forward')))
        tfdef = {x: row(x) for x in ('Reload', 'Grenade 1', 'Grenade 2', 'Special skill', 'Change class', 'Call for medic', 'Detpack 5 s')}
        check('TF defaults: TFC\'s (R, F, G, Mouse R / \\, B, Z, M)',
              tfdef == {'Reload': ['KeyR', '', ''], 'Grenade 1': ['KeyF', '', ''], 'Grenade 2': ['KeyG', '', ''],
                        'Special skill': ['Mouse1', 'Backslash', ''], 'Change class': ['KeyB', '', ''], 'Call for medic': ['KeyZ', '', ''],
                        'Detpack 5 s': ['KeyM', '', '']}, str(tfdef))
        snap(page, 'tf')
        # a TF key changed here stays TF's
        select('Reload')
        press('Enter')
        page.wait_for_timeout(300)
        press('KeyK')
        page.wait_for_timeout(300)
        rel = stg('({ tf: m.bindingsOf(m.TF_ACTIONS, m.settings.tfBindings).reload, shared: Object.values(m.bindingsOf(m.ACTIONS, m.settings.bindings)).flat().includes("KeyK") })')
        check('TF key: saved in the TF list only', rel['tf'][0] == 'KeyK' and not rel['shared'], str(rel))
        press('Escape', 3)
        page.wait_for_timeout(400)

        # ---- the configs: TF keys only in a TF game, over the shared ones ----
        cfg = lambda tf: page.evaluate(f"Promise.all([import('/src/engine/config.js'), import('/src/shell/settings.js')]).then(([c, s]) => c.engineConfig(s.settings, {{ tf: {str(tf).lower()} }}))").split('\n')
        dm, tf = cfg(False), cfg(True)
        last = lambda lines, key: [l for l in lines if l.startswith(f'bind {key} ')][-1:] or ['']
        check('Quake config: no TF actions', not any(re.search(r'"(reload|\+gren1|\+gren2|special|changeclass|saveme)"', l) for l in dm), '')
        check('Quake config: Mouse R jumps, F is free', last(dm, 'MOUSE2')[0] == 'bind MOUSE2 "+jump"' and last(dm, 'f') == [''], f'{last(dm, "MOUSE2")} {last(dm, "f")}')
        check('TF config: TF actions bound (K reload, F/G grenades)', last(tf, 'k')[0] == 'bind k "reload"' and last(tf, 'f')[0] == 'bind f "+gren1"' and last(tf, 'g')[0] == 'bind g "+gren2"', f'{last(tf, "k")} {last(tf, "f")} {last(tf, "g")}')
        check('TF config: Mouse R does TF\'s special (bound after the shared jump)', last(tf, 'MOUSE2')[0] == 'bind MOUSE2 "special"', str(last(tf, 'MOUSE2')))
        check('TF config: shared keys still there (O forward, Space jump)', last(tf, 'o')[0] == 'bind o "+forward"' and last(tf, 'SPACE')[0] == 'bind SPACE "+jump"', f'{last(tf, "o")} {last(tf, "SPACE")}')
        check('configs: viewmodel actions unbound by default', not any('r_drawviewmodel' in l for l in dm + tf))
        sk = page.evaluate("Promise.all([import('/src/engine/config.js'), import('/src/shell/settings.js')]).then(([c, s]) => [false, true].map((tf) => c.engineConfig({ ...s.settings, skin: 'tron_blue' }, { tf, seats: [{}, { name: 'P2', skin: 'tron_red' }] }).split('\\n').filter((l) => /(^|setinfo )skin /.test(l))))")
        check('skin: set in Quake, left to the class in TF (seats too)', len(sk[0]) == 2 and sk[1] == [], str(sk))
        # a viewmodel binding, once set, is in both
        stg('m.update({ bindings: { ...m.bindingsOf(m.ACTIONS, m.settings.bindings), viewtoggle: ["KeyP", "", ""] } })')
        dm, tf = cfg(False), cfg(True)
        check('Toggle viewmodel bound: in both configs', last(dm, 'p')[0] == 'bind p "toggle r_drawviewmodel"' and last(tf, 'p')[0] == 'bind p "toggle r_drawviewmodel"', f'{last(dm, "p")} {last(tf, "p")}')

        # ---- TF skirmish: Score limit ----
        wait(page, lambda: state() == 'title' and 'Singleplayer' in labels(), 10)
        choose('Singleplayer')
        choose('Team Fortress')
        sk = labels()
        check('TF skirmish: a Score limit', 'Score limit' in sk and 'Time limit' in sk, ', '.join(sk))
        select('Score limit')
        press('ArrowRight', 2)            # None -> 10 -> 25
        select('Bots')
        press('ArrowLeft', 15)            # no bots: a quick start
        snap(page, 'skirmish')
        if not a.no_game:
            n = len(log)
            choose('Start')
            wait(page, lambda: state() == 'game' and any('entered the game' in l or 'joined the server' in l for l in log[n:]), 120)
            args = page.evaluate('window.__shell.game && window.__shell.game.args') or []
            fl = args[args.index('fraglimit') + 1] if 'fraglimit' in args else None
            check('TF skirmish: Score limit 25 on the command line (fraglimit 25)', fl == '25', str(fl))
            check('TF game started', state() == 'game', state())
            cmd = lambda c: page.evaluate('(c) => window.__shell.engine.command(c)', c)

            def cvar(name):
                k = len(log)
                cmd(name)
                page.wait_for_timeout(700)
                # (a cvar the server holds prints the player's value, then 'Effective value is "..."')
                eff = [re.search(r'Effective value is "([^"]*)"', l) for l in log[k:]]
                if any(eff):
                    return next(m for m in eff if m).group(1)
                for l in log[k:]:
                    m = re.search(r'"%s" is "([^"]*)"' % name, l)
                    if m:
                        return m.group(1)
                return None
            page.wait_for_timeout(3000)
            check('server fraglimit is 25', cvar('fraglimit') == '25')
            check('TF game: the player\'s fov (110)', cvar('fov') == '110', str(cvar('fov')))
            k = len(log)
            cmd('bind k')
            cmd('bind f')
            page.wait_for_timeout(800)
            bound = ' | '.join(l for l in log[k:] if '"k"' in l or '"f"' in l)
            check('TF game: the engine has the TF keys (k reload, f +gren1)', 'reload' in bound and '+gren1' in bound, bound[:160])
            # join a team and a class (TF's menus answer impulses), die, respawn: TF stuffs "fov 90"
            cmd('developer 1')
            k = len(log)
            for c in ('impulse 5', 'wait', 'impulse 1'):          # Auto team, then Scout
                cmd(c)
                page.wait_for_timeout(1500)
            page.wait_for_timeout(3000)
            cmd('kill')
            page.wait_for_timeout(6000)
            for _ in range(3):
                cmd('+jump')
                page.wait_for_timeout(300)
                cmd('-jump')
                page.wait_for_timeout(1500)
            page.wait_for_timeout(2000)
            ignored = [l for l in log[k:] if 'reset of fov' in l]
            cmd('developer 0')
            check('TF respawn: fov kept (110)', cvar('fov') == '110', f'TF\'s reset seen and ignored: {len(ignored)}x' if ignored else 'no fov reset seen from TF')
            # the server's own: a reset to 90 is ignored, a zoom applies and gives the fov back after
            name = page.evaluate("import('/src/shell/settings.js').then(m => m.settings.playerName)")
            cmd(f'stuffcmd {name} fov 90')
            page.wait_for_timeout(800)
            check('server "fov 90": the player\'s fov stays', cvar('fov') == '110', str(cvar('fov')))
            cmd(f'stuffcmd {name} fov 30')
            page.wait_for_timeout(800)
            z = cvar('fov')
            cmd(f'stuffcmd {name} fov 90')
            page.wait_for_timeout(800)
            check('server zoom (fov 30) applies, then "fov 90" gives the player\'s back', z == '30' and cvar('fov') == '110', f'{z} then {cvar("fov")}')
            # Options in a TF game: the skin greyed, with the reason
            page.evaluate("window.__shell.pause()")
            page.wait_for_timeout(300)
            page.evaluate("window.__shell.menu.push(window.__shell.S.options())")
            page.wait_for_timeout(300)
            rows = page.evaluate('''[...document.querySelectorAll("#menu .item")].map(r => [r.querySelector(".ltext")?.dataset.text || r.textContent, r.classList.contains("disabled")])''')
            skin = [d for t, d in rows if t == 'Skin']
            note = page.evaluate('window.__shell.menu.items.some(i => i.type === "info" && i.lines.join(" ").includes("class sets the skin"))')
            check('TF game: the skin option greyed, with a note', skin == [True] and note, str(rows[:7]))
            snap(page, 'tfgame')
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
