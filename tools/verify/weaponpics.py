"""Touch weapon picker with first-person weapon pictures (headless).

    "C:/Program Files/Python313/python.exe" tools/verify/weaponpics.py [--shots DIR] [--no-tf]

Checks: every view model renders (src/shell/weaponpic.js) from the shareware's pak (shareware look
on) and LibreQuake's (off), the two sets differ, and TF's own (medikit, sniper rifle, assault cannon,
knife, spanner, railgun) from its pak; in a shareware game the picker shows eight tiles with the
shareware pictures, the weapons the player lacks black and unselectable, all of them after impulse 9;
the tiles' pixels are the pictures; tapping a tile sends its impulse and the player holds that weapon;
in a LibreQuake game (look off) LibreQuake's pictures; in Team Fortress only the class's weapons for
each class (from TF's skin stuffcmd), a disguised spy keeps a spy's, tapping sends TF's impulses.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8931'))
W, H = 960, 640

QUAKE = ['progs/v_axe.mdl', 'progs/v_shot.mdl', 'progs/v_shot2.mdl', 'progs/v_nail.mdl', 'progs/v_nail2.mdl',
         'progs/v_rock.mdl', 'progs/v_rock2.mdl', 'progs/v_light.mdl']
TF_OWN = ['progs/v_medi.mdl', 'progs/v_srifle.mdl', 'progs/v_asscan.mdl', 'progs/v_knife.mdl', 'progs/v_span.mdl', 'progs/v_rail.mdl']
# TF classes: the class menu's impulse, the skin, the picker's names
CLASSES = [
    (1, 'tf_scout', ['AXE', 'SHOTGUN', 'NAILGUN']),
    (2, 'tf_snipe', ['AXE', 'SNIPER RIFLE', 'AUTO RIFLE', 'NAILGUN']),
    (3, 'tf_sold', ['AXE', 'SHOTGUN', 'SUPER SHOTGUN', 'ROCKETS']),
    (4, 'tf_demo', ['AXE', 'SHOTGUN', 'GRENADES', 'PIPEBOMBS']),
    (5, 'tf_medic', ['MEDIKIT', 'SHOTGUN', 'SUPER SHOTGUN', 'SUPER NAILGUN']),
    (6, 'tf_hwguy', ['AXE', 'SHOTGUN', 'SUPER SHOTGUN', 'ASSAULT CANNON']),
    (7, 'tf_pyro', ['AXE', 'SHOTGUN', 'FLAMETHROWER', 'INCENDIARY']),
    (8, 'tf_spy', ['KNIFE', 'TRANQUILISER', 'SUPER SHOTGUN', 'NAILGUN']),
    (9, 'tf_eng', ['SPANNER', 'RAILGUN', 'SUPER SHOTGUN']),
]

# a picture's signature: its size and a few averaged colours (to tell two renders apart)
SIG = """async ([models, look, tf]) => {
  const W = await import('/src/shell/weaponpic.js');
  const app = window.__shell, out = {};
  for (const m of models) {
    try {
      const c = await W.weaponPicture(app, m, { base: look ? 'sw' : 'lq', tf });
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0, r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { n++; r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      out[m] = { w: c.width, h: c.height, n, rgb: n ? [r / n, g / n, b / n].map(Math.round) : null };
    } catch (e) { out[m] = { error: String(e.message || e) }; }
  }
  return out;
}"""

# the picker as drawn: each tile's name, impulse, ownership, and how its picture's box compares with
# the picture itself (the touch layer's pixels there against the picture scaled the same way)
TILES = """async () => {
  const t = window.__shell.touch, W = await import('/src/shell/weaponpic.js');
  const g = t.ctx, out = [];
  for (const tile of t.tiles || []) {
    const r = { name: tile.name, model: tile.model, impulse: tile.impulse, owned: tile.owned, empty: tile.empty, pic: !!tile.pic };
    if (tile.pic) {
      const p = tile.pic, x = Math.round(p.x), y = Math.round(p.y), w = Math.max(1, Math.floor(p.w)), h = Math.max(1, Math.floor(p.h));
      const shown = g.getImageData(x, y, w, h).data;
      const pic = W.weaponPic(window.__shell, tile.model);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const cg = c.getContext('2d'); cg.imageSmoothingEnabled = true; cg.imageSmoothingQuality = 'high';
      cg.drawImage(pic, p.x - x, p.y - y, p.w, p.h);
      const want = cg.getImageData(0, 0, w, h).data;
      let n = 0, close = 0, dark = 0;
      for (let i = 0; i < want.length; i += 4) {
        if (want[i + 3] < 255) continue;
        n++;
        const d = Math.abs(shown[i] - want[i]) + Math.abs(shown[i + 1] - want[i + 1]) + Math.abs(shown[i + 2] - want[i + 2]);
        if (d < 40) close++;
        if (shown[i] + shown[i + 1] + shown[i + 2] < 60) dark++;      // (black at 0.7 over the dark tile)
      }
      r.match = n ? close / n : 0; r.black = n ? dark / n : 0; r.px = n; r.source = pic.dataset.source;
    }
    out.push(r);
  }
  return out;
}"""


def wait(page, f, timeout):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(250)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--no-tf', action='store_true')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    def snap(page, name):
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            shot(page, os.path.join(a.shots, f'weaponpics-{name}.png'))

    with sync_playwright() as p:
        b = launch(p)
        ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, is_mobile=True, has_touch=True)
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script("navigator.getGamepads = () => [];")      # (no real pad on the machine)
        page = ctx.new_page()
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        cdp = ctx.new_cdp_session(page)
        touch = lambda kind, pts: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in pts]})
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(page, lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 90)
        stg = lambda js: page.evaluate(f"import('/src/shell/settings.js').then((m) => m.update({js}))")
        stg("{ touchScheme: 1, touchLayout: null, touchControls: 'on' }")
        cmd = lambda c: page.evaluate('(c) => window.__shell.engine.command(c)', c)
        held = lambda: page.evaluate('window.__shell.engine.seatText(0, 1)')
        skin = lambda: page.evaluate('window.__shell.engine.seatText(0, 0)')

        # ---- the pictures themselves ----
        sw = page.evaluate(SIG, [QUAKE, True, False])
        lq = page.evaluate(SIG, [QUAKE, False, False])
        bad = [m for m in QUAKE if 'error' in sw[m] or 'error' in lq[m] or sw[m]['n'] < 500 or lq[m]['n'] < 500]
        check('every Quake view model renders, shareware and LibreQuake', not bad, ', '.join(f'{m}: {sw[m]} {lq[m]}' for m in bad))
        same = [m for m in QUAKE if 'error' not in sw[m] and 'error' not in lq[m] and (sw[m]['w'], sw[m]['h'], sw[m]['rgb']) == (lq[m]['w'], lq[m]['h'], lq[m]['rgb'])]
        check('shareware and LibreQuake pictures differ', not same, ', '.join(same))
        print('    shareware: ' + ', '.join(f"{m[8:-4]} {v.get('w')}x{v.get('h')}" for m, v in sw.items()))
        print('    librequake: ' + ', '.join(f"{m[8:-4]} {v.get('w')}x{v.get('h')}" for m, v in lq.items()))
        tf = page.evaluate(SIG, [TF_OWN, False, True])
        bad = [m for m in TF_OWN if 'error' in tf[m] or tf[m]['n'] < 500]
        check("TF's own view models render from its pak", not bad, ', '.join(f'{m}: {tf[m]}' for m in bad))
        sig = [(v.get('w'), v.get('h'), str(v.get('rgb'))) for v in sw.values()]
        check('each weapon its own picture', len(set(sig)) == len(sig), str(sig))
        if a.shots:   # a sheet of every picture, for a look
            page.evaluate("""async ([q, t]) => {
              const W = await import('/src/shell/weaponpic.js');
              const s = document.createElement('div'); s.id = 'sheet';
              s.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#333;display:flex;flex-wrap:wrap;gap:6px;padding:6px;align-content:flex-start';
              for (const [list, src] of [[q, { base: 'sw', tf: false }], [q, { base: 'lq', tf: false }], [t, { base: 'lq', tf: true }]])
                for (const m of list) { const c = await W.weaponPicture(window.__shell, m, src); c.style.height = '120px'; c.style.background = '#556'; s.append(c); }
              document.body.append(s);
            }""", [QUAKE, TF_OWN])
            page.wait_for_timeout(300)
            snap(page, 'sheet')
            page.evaluate("document.getElementById('sheet').remove()")

        def open_picker():
            page.evaluate('window.__shell.touch.weaponSelect = false')
            hud = page.evaluate('(() => { const h = window.__shell.touch.huds.weaponSelect; return { x: h.x + h.w / 2, y: h.y + h.h / 2 }; })()')
            touch('touchStart', [(7, (hud['x'], hud['y']))])
            page.wait_for_timeout(120)
            touch('touchEnd', [])
            ok = wait(page, lambda: page.evaluate('window.__shell.touch.weaponSelect'), 3)
            wait(page, lambda: all(t['pic'] for t in page.evaluate(TILES)), 20)
            page.wait_for_timeout(200)
            return ok

        def tap_tile(name):
            t = next((t for t in page.evaluate('(window.__shell.touch.tiles || []).map(t => ({ name: t.name, x: t.x + t.w / 2, y: t.y + t.h / 2 }))') if t['name'] == name), None)
            if not t:
                return False
            touch('touchStart', [(8, (t['x'], t['y']))])
            page.wait_for_timeout(120)
            touch('touchEnd', [])
            page.wait_for_timeout(300)
            return True

        def quake_game(game, look, args, label):
            stg(f'{{ look: {"true" if look else "false"} }}')
            n = len(log)
            page.evaluate(f"""import('/src/shell/main.js').then(m => m.startGame({{ game: '{game}', maps: ['{args[-1]}'], args: {args!r} }}))""")
            wait(page, lambda: page.evaluate('window.__shell.state') == 'game' and any('entered the game' in l or 'joined the server' in l or 'progs/player.mdl' in l for l in log[n:]), 120)
            page.wait_for_timeout(3000)
            page.evaluate("""(() => { const e = window.__shell.touch.eng; window.__cmds = [];
                if (!e.__real) { e.__real = e.command; e.command = (t) => { window.__cmds.push(t); e.__real(t); }; } })()""")
            check(f'{label}: touch controls on', page.evaluate('document.body.classList.contains("touch-active")'))
            check(f'{label}: the engine reports the player (STAT_ITEMS, view model)', page.evaluate('window.__shell.engine.stat(0, 15)') is not None and held().startswith('progs/v_'), f'{page.evaluate("window.__shell.engine.stat(0, 15)")} {held()}')
            open_picker()
            tiles = page.evaluate(TILES)
            names = [t['name'] for t in tiles]
            check(f'{label}: eight tiles, with a picture each', len(tiles) == 8 and all(t['pic'] for t in tiles), ', '.join(names))
            src = 'sw' if look or game == 'shareware' else 'lq'
            check(f'{label}: the pictures are the ' + ('shareware' if src == 'sw' else "LibreQuake") + "'s", all((t.get('source') or '').startswith(src + '|') for t in tiles), str({t['name']: t.get('source') for t in tiles}))
            own = [t['name'] for t in tiles if t['owned']]
            check(f'{label}: at the start only the axe and shotgun are owned', own == ['axe', 'shotgun'], ', '.join(own))
            lacks = [t for t in tiles if not t['owned']]
            check(f'{label}: weapons the player lacks are black', all(t['black'] > 0.9 for t in lacks), str([round(t['black'], 2) for t in lacks]))
            snap(page, f'{label}-start')
            cmds0 = len(page.evaluate('window.__cmds'))
            tap_tile('rockets')
            check(f'{label}: a weapon the player lacks cannot be picked', len(page.evaluate('window.__cmds')) == cmds0, str(page.evaluate('window.__cmds')[cmds0:]))
            page.evaluate('window.__shell.touch.weaponSelect = false')
            cmd('impulse 9')
            page.wait_for_timeout(800)
            open_picker()
            tiles = page.evaluate(TILES)
            check(f'{label}: impulse 9: all eight owned', all(t['owned'] for t in tiles), ', '.join(t['name'] for t in tiles if not t['owned']))
            check(f"{label}: each tile shows its weapon's picture", all(t['match'] > 0.85 for t in tiles), str({t['name']: round(t['match'], 2) for t in tiles}))
            snap(page, f'{label}-all')
            want = {'rockets': ('impulse 7', 'progs/v_rock2.mdl'), 'super nailgun': ('impulse 5', 'progs/v_nail2.mdl'), 'axe': ('impulse 1', 'progs/v_axe.mdl')}
            for name, (imp, model) in want.items():
                open_picker()
                k = len(page.evaluate('window.__cmds'))
                tap_tile(name)
                ok = wait(page, lambda: held() == model, 4)
                sent = page.evaluate('window.__cmds')[k:]
                check(f'{label}: tapping {name} sends {imp} and the player holds it', sent == [imp] and ok and not page.evaluate('window.__shell.touch.weaponSelect'), f'{sent} {held()}')
            page.evaluate('window.__shell.touch.weaponSelect = false')

        quake_game('shareware', True, ['+skill', '1', '+map', 'e1m1'], 'shareware')
        quake_game('librequake', False, ['+skill', '1', '+map', 'start'], 'librequake')

        if not a.no_tf:
            stg('{ look: false }')
            n = len(log)
            page.evaluate("""import('/src/shell/main.js').then(m => m.startGame({ game: 'tf', maps: ['2fort5r'],
                args: ['+set', 'deathmatch', '3', '+set', 'teamplay', '21?TeamFortress', '+maxplayers', '8', '+map', '2fort5r'] }))""")
            wait(page, lambda: page.evaluate('window.__shell.state') == 'game' and any('entered the game' in l or 'joined the server' in l for l in log[n:]), 180)
            page.wait_for_timeout(3000)
            page.evaluate("""(() => { const e = window.__shell.touch.eng; window.__cmds = [];
                if (!e.__real) { e.__real = e.command; e.command = (t) => { window.__cmds.push(t); e.__real(t); }; } })()""")
            name = page.evaluate("import('/src/shell/settings.js').then(m => m.settings.playerName)")
            cmd('impulse 5')                   # auto team
            page.wait_for_timeout(1500)
            first = True
            for imp, sk, names in CLASSES:
                if not first:
                    cmd('changeclass')
                    page.wait_for_timeout(800)
                cmd(f'impulse {imp}')
                page.wait_for_timeout(1200)
                if not first:
                    cmd('kill')
                    page.wait_for_timeout(5500)
                    for _ in range(2):
                        cmd('+jump'); page.wait_for_timeout(300); cmd('-jump'); page.wait_for_timeout(1200)
                first = False
                wait(page, lambda: skin() == sk and page.evaluate('window.__shell.engine.stat(0, 0)') > 0, 15)
                open_picker()
                tiles = page.evaluate(TILES)
                got = [t['name'].upper() for t in tiles]
                check(f'TF {sk}: the class\'s weapons', got == names and all(t['pic'] and t['match'] > 0.85 for t in tiles),
                      f"skin {skin()!r}, held {held()!r}: {got} {[round(t.get('match', 0), 2) for t in tiles]}")
                snap(page, f'tf-{sk}')
                # the class's last weapon: its impulse, held
                last = tiles[-1] if tiles else None
                if last:
                    k = len(page.evaluate('window.__cmds'))
                    tap_tile(last['name'])
                    page.wait_for_timeout(1200)
                    sent = page.evaluate('window.__cmds')[k:]
                    check(f'TF {sk}: tapping {last["name"]} sends impulse {last["impulse"]}, held {last["model"]}', sent == [f'impulse {last["impulse"]}'] and held() == last['model'], f'{sent} {held()}')
                page.evaluate('window.__shell.touch.weaponSelect = false')
                if sk == 'tf_spy':
                    # in disguise (TF's own stuffcmd: the skin of another class), still a spy's weapons
                    cmd(f'stuffcmd "{name}" skin tf_scout')
                    page.wait_for_timeout(1500)
                    open_picker()
                    got = [t['name'].upper() for t in page.evaluate(TILES)]
                    check("TF spy in disguise (a scout's skin): still the spy's weapons", skin() == 'tf_scout' and got == names, f'skin {skin()!r}: {got}')
                    page.evaluate('window.__shell.touch.weaponSelect = false')
                    cmd(f'stuffcmd "{name}" skin tf_spy')
                    page.wait_for_timeout(800)

        check('no page errors', not errors, '; '.join(errors[:3]))
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED: ' + '; '.join(fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
