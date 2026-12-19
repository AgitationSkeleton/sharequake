"""Game rules (headless): the map rotation, Quad drop and the shareware look's words, through the shell.

    "C:/Program Files/Python313/python.exe" tools/verify/rules.py [--quick]

1. Rotation: a skirmish on Dimension of the Doomed from e1m2 plays e1m2, e1m3, e1m4 (each map ended
   at once by a tiny time limit: the game code changes the level, NextBot's mapcycle picks the next);
   from e1m7 it goes e1m8 then wraps to e1m1. The curated and TF lists' mapcycle.txt (rooms build the
   same, screens.js matchSpec) run in the list's order from the chosen map, wrapping round.
2. Quad drop: off by default (serverinfo dq 0, though LibreQuake's default.cfg sets 1): a player
   killed with the Quad keeps it to himself; on (the toggle): dq 1 and he drops it ("lost a Quad
   Damage").
3. The shareware look: LibreQuake's game code says Quake's words ("no weapon." for a weapon not
   carried), in deathmatch and in LibreQuake's single player; without the look, LibreQuake's
   ("Invalid weapon").
"""
import argparse, os, re, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8906'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--quick', action='store_true', help='skip the wrap-round run')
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
        ctx = b.new_context(viewport={'width': 960, 'height': 600})
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        pg = ctx.new_page()
        log, errors = [], []
        pg.on('console', lambda m: log.append(m.text))
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(pg, lambda: pg.evaluate('window.__shell && window.__shell.state === "title"'), 120)

        def setting(**kw):
            pg.evaluate("(p) => import('/src/shell/settings.js').then((m) => m.update(p))", kw)

        def skirmish(kind, **opts):
            """The skirmish screen's own items (as a player sets them), then its Start."""
            pg.evaluate("""([kind, o]) => {
                const s = window.__shell.S.skirmish(kind);
                for (const [label, v] of Object.entries(o)) s.items().find((i) => i.label === label).set(v);
                s.items().find((i) => i.label === 'Start').run();
            }""", [kind, opts])
            return wait(pg, lambda: pg.evaluate('window.__shell.state') == 'game' and pg.evaluate('!!window.__shell.engine'), 90)

        def command(c, ms=1200):
            n = len(log)
            pg.evaluate('(c) => window.__shell.engine.command(c)', c)
            pg.wait_for_timeout(ms)
            return log[n:]

        def entered():
            return wait(pg, lambda: any(re.search(r'(entered the game|joined the server)', l) for l in log[mark:]), 60)

        def to_title():
            pg.evaluate("import('/src/shell/main.js').then((m) => m.toTitle())")
            wait(pg, lambda: pg.evaluate('window.__shell.state') == 'title', 60)

        def rotation(count):
            """The maps played, in order, ending each one at once (timelimit 0.01 min)."""
            seen = []
            t0 = time.time()
            command('timelimit 0.01', 200)
            while len(seen) < count and time.time() - t0 < 180:
                for l in log[rot0[0]:]:
                    m = re.match(r'\[sq\] levelend map=(\w+)\.bsp', l)
                    if m:
                        seen.append(m.group(1))
                rot0[0] = len(log)
                pg.wait_for_timeout(500)
            command('timelimit 0', 200)
            return seen[:count]

        # ---- 1. the rotation ----
        global mark
        rot0 = [0]
        mark = len(log)
        check('a deathmatch skirmish on e1m2 starts', skirmish('dm', **{'Game': 'shareware', 'Episode': 'e1', 'Map': 'e1m2', 'Bots': 1, 'Frag limit': 0}) and entered())
        cycle = (pg.evaluate("new TextDecoder().decode(window.__shell.engine.readFile('qw/mapcycle.txt') || new Uint8Array())") or '').split()
        check('its mapcycle.txt: the episode in order from e1m2, wrapping round', cycle == [f'e1m{i}' for i in (2, 3, 4, 5, 6, 7, 8, 1)], cycle)
        rot0[0] = len(log)
        seen = rotation(3)
        check('ending each map: e1m2, then e1m3, then e1m4 (not back to e1m1)', seen == ['e1m2', 'e1m3', 'e1m4'], seen)
        to_title()
        if not a.quick:
            mark = len(log)
            skirmish('dm', **{'Map': 'e1m7'})
            entered()
            rot0[0] = len(log)
            seen = rotation(3)
            check('from e1m7: e1m7, e1m8, then round to e1m1', seen == ['e1m7', 'e1m8', 'e1m1'], seen)
            to_title()
        # the curated and TF lists: the order a room or skirmish writes (matchSpec), from the second map
        for kind, game, gamedir in (('dm', 'curated', 'qw'), ('tf', 'tf', 'fortress')):
            pool = pg.evaluate("""([kind, game]) => {
                const s = window.__shell.S.skirmish(kind);
                s.items().find((i) => i.label === 'Game').set(game);
                return s.items().find((i) => i.label === 'Map').options.map((o) => o[0]);
            }""", [kind, game])
            want = pool[1:] + pool[:1]
            mark = len(log)
            skirmish(kind, **{'Game': game, 'Map': pool[1], 'Bots': 0})
            pg.wait_for_timeout(1500)
            got = pg.evaluate("(d) => new TextDecoder().decode(window.__shell.engine.readFile(d + '/mapcycle.txt') || new Uint8Array())", gamedir) or ''
            to_title()
            check(f'{game}: mapcycle.txt runs the list in order from its second map, wrapping round', got.split() == want, f'{got.split()[:4]}... want {want[:4]}...')

        # ---- 2. Quad drop ----
        def quad_death():
            command('sv_cheats 1', 300)
            # sv_cheats is latched: it takes effect with the next map, so start this one again
            n0 = len(log)
            command('map_restart', 200)
            wait(pg, lambda: any(re.search(r'(entered the game|joined the server)', l) for l in log[n0:]), 60)
            pg.wait_for_timeout(1000)
            n0 = len(log)
            command('give self.super_damage_finished = 9999', 500)  # a literal: the evaluator assigns no expressions
            # a death by damage (PlayerDie): "kill" is a suicide frame, which never drops the Quad in
            # any Quake progs. One health, then a rocket at the feet.
            command('give 7', 200)
            command('give r 10', 200)
            command('impulse 7', 800)
            command('give h 1', 200)
            command('+lookdown', 1200)
            command('-lookdown', 100)
            command('+attack', 300)
            command('-attack', 2500)
            return [l for l in log[n0:] if 'lost a' in l]

        mark = len(log)
        skirmish('dm', **{'Bots': 0})
        entered()
        info = ' '.join(command('serverinfo'))
        check('Quad drop off by default: serverinfo dq 0', re.search(r'\bdq\s+0\b', info) is not None, re.search(r'\bdq\s+\S+', info))
        lost = quad_death()
        check('off: a player killed with the Quad does not drop it', not lost, lost[:1])
        to_title()
        mark = len(log)
        skirmish('dm', **{'Bots': 0, 'Quad drop': True})
        entered()
        info = ' '.join(command('serverinfo'))
        check('the Quad drop toggle on: serverinfo dq 1', re.search(r'\bdq\s+1\b', info) is not None, re.search(r'\bdq\s+\S+', info))
        lost = quad_death()
        check('on: he drops it ("lost a Quad Damage")', any('lost a Quad Damage' in l for l in lost), lost[:1])
        to_title()
        pg.evaluate("() => { const s = window.__shell.S.skirmish('dm'); s.items().find((i) => i.label === 'Quad drop').set(false); }")

        # ---- 3. the shareware look's words ----
        for look, want, other in ((True, 'no weapon.', 'Invalid weapon'), (False, 'Invalid weapon', 'no weapon.')):
            setting(look=look)
            mark = len(log)
            skirmish('dm', **{'Bots': 0})
            entered()
            said = []
            for _ in range(4):  # a moment after entering the game, an impulse can go unanswered
                said += command('impulse 7', 1500)
                if any(w in l for l in said for w in (want, other)):
                    break
            check(f'deathmatch, shareware look {"on" if look else "off"}: a weapon not carried says "{want}"',
                  any(want in l for l in said) and not any(other in l for l in said), [l for l in said if 'weapon' in l.lower()][:2])
            to_title()
        setting(look=True)
        mark = len(log)
        pg.evaluate("() => window.__shell.S.single().items().find((i) => i.label === 'LibreQuake').run()")
        pg.wait_for_timeout(500)
        pg.evaluate("() => window.__shell.menu.screen.items().find((i) => i.label === 'Introduction').run()")
        wait(pg, lambda: pg.evaluate('window.__shell.state') == 'game', 90)
        entered()
        pg.wait_for_timeout(2000)
        said = command('impulse 7', 1500)
        check('LibreQuake single player with the look: "no weapon." too', any('no weapon.' in l for l in said), [l for l in said if 'weapon' in l.lower()][:2])
        to_title()
        check('no page errors', not errors, errors[:1])
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
