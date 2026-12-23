"""The lobby's player portraits: each person's skin on the player model (headless, all on this machine).

    "C:/Program Files/Python313/python.exe" tools/verify/lobbyskins.py [--shots DIR]

Starts the room server (wrangler dev, its Discord log pointed at a catcher here: never the real
webhook) and gives the pages ?server= for it. A (the TRON skin purpletron) hosts a room, B (the
game's own skin, in its own colours) joins. Checks: the room carries each member's skin; every row
of each page's player list has a portrait whose pixels are skinpic.js's picture of that skin in that
member's colours (drawn afresh from the page's own settings, not the room's); the portraits differ
(purpletron, the default skin in B's colours, the default skin in other colours); B changes its skin
in Options (tf_scout) and A's list follows; the bots' row has the game's skin in grey. Then the
rows' layout on a desktop, a 125% display and a phone: every row's portrait in the same square slot,
the picture filling its width and never cut off by it, no text running out of its row (the bots' note wraps).
"""
import argparse, http.server, os, shutil, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8936'))
SPORT = int(os.environ.get('SHAREQUAKE_SERVER_PORT', '8937'))
HOOK = int(os.environ.get('SHAREQUAKE_HOOK_PORT', '8938'))     # the Discord log's catcher
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))
PEOPLE = {'Alpha': {'skin': 'purpletron', 'topColor': 4, 'bottomColor': 13},
          'Bravo': {'skin': '', 'topColor': 12, 'bottomColor': 3}}

# each player row's portrait against skinpic.js's own picture of the given skin and colours
PORTRAITS = """async (want) => {
  const { skinIcon } = await import('/src/shell/skinpic.js');
  const app = window.__shell, S = app.menu.screen.scale();
  const out = [];
  for (const bar of document.querySelectorAll('#menu .pslot')) {
    const c = bar.querySelector('.pface canvas');
    const r = { name: bar.dataset.name || null, bots: bar.dataset.bots || null, has: !!c };
    if (c) {
      for (let i = 0; i < 100 && !c.dataset.ready && !c.dataset.failed; i++) await new Promise((k) => setTimeout(k, 50));
      r.skin = c.dataset.skin; r.ready = !!c.dataset.ready; r.failed = c.dataset.failed || null;
      const w = r.bots ? { skin: '', topColor: 0, bottomColor: 0 } : want[r.name];
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      r.opaque = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) r.opaque++;
      r.size = [c.width, c.height];
      r.hash = [...d].reduce((h, v) => (h * 31 + v) >>> 0, 7);
      if (w) {
        const ref = skinIcon(app, w.skin, { h: 18, S, top: w.topColor, bottom: w.bottomColor, frame: 0.4, aspect: 1 });
        for (let i = 0; i < 100 && !ref.dataset.ready && !ref.dataset.failed; i++) await new Promise((k) => setTimeout(k, 50));
        const e = ref.getContext('2d').getImageData(0, 0, ref.width, ref.height).data;
        let same = 0;
        if (e.length === d.length) for (let i = 0; i < d.length; i++) if (Math.abs(d[i] - e[i]) <= 2) same++;
        r.match = e.length === d.length ? same / d.length : 0;
        // the same skin in other colours: must not match (the colours are the member's)
        const other = skinIcon(app, w.skin, { h: 18, S, top: (w.topColor + 5) % 14, bottom: (w.bottomColor + 5) % 14, frame: 0.4, aspect: 1 });
        for (let i = 0; i < 100 && !other.dataset.ready && !other.dataset.failed; i++) await new Promise((k) => setTimeout(k, 50));
        const o = other.getContext('2d').getImageData(0, 0, other.width, other.height).data;
        let diff = 0;
        if (o.length === d.length) for (let i = 0; i < d.length; i++) if (Math.abs(d[i] - o[i]) > 2) diff++;
        r.otherColoursDiffer = diff > 0;
      }
    }
    out.push(r);
  }
  return out;
}"""

# each row's slot, picture and text, in CSS pixels
LAYOUT = """() => [...document.querySelectorAll('#menu .pslot')].map((b) => {
  const r = (e) => { const q = e.getBoundingClientRect(); return { x: q.left, y: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height }; };
  const f = b.querySelector('.pface'), c = f && f.querySelector('canvas');
  return { row: b.dataset.name || 'bots ' + b.dataset.bots, bar: r(b), face: f && r(f), pic: c && r(c),
           text: [...b.querySelectorAll('.pinfo canvas')].map(r), note: [...b.querySelectorAll('.pnote canvas')].length, notes: [...b.querySelectorAll('.pnote canvas')].map(r) };
})"""


class Hook(http.server.BaseHTTPRequestHandler):
    """Takes the room server's Discord log and drops it (nothing leaves this machine)."""
    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    a = ap.parse_args()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-lobbyskins-{os.getpid()}')
    server = f'http://127.0.0.1:{SPORT}'
    hook = http.server.ThreadingHTTPServer(('127.0.0.1', HOOK), Hook)
    threading.Thread(target=hook.serve_forever, daemon=True).start()
    srv_proc = subprocess.Popen(
        ['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state,
         '--var', f'DISCORD_WEBHOOK:http://127.0.0.1:{HOOK}/hook'],
        cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    query = f'?server={server}'
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(server + '/health', timeout=5).status == 200:
                    break
            except Exception:
                time.sleep(0.5)
        web = devserver.serve(PORT)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{PORT}/index.html'
        with sync_playwright() as p:
            b = launch(p)
            pages = {}
            errors = []
            for name, st in PEOPLE.items():
                ctx = b.new_context(viewport={'width': 1280, 'height': 720})
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                rec = dict(st, playerName=name)
                ctx.add_init_script(f"if (!localStorage.getItem('sharequake:settings')) localStorage.setItem('sharequake:settings', JSON.stringify({rec!r}))")
                pg = ctx.new_page()
                pg.on('pageerror', lambda e: errors.append(str(e)))
                pages[name] = pg
            A, B = pages['Alpha'], pages['Bravo']

            def booted(pg):
                return wait(pg, lambda: pg.evaluate('window.__shell && window.__shell.state === "title" && !!document.querySelector("#menu .item")'), 90)

            def choose(pg, label):
                for _ in range(40):
                    if pg.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""') == label:
                        pg.keyboard.press('Enter')
                        pg.wait_for_timeout(300)
                        return True
                    pg.keyboard.press('ArrowDown')
                    pg.wait_for_timeout(60)
                return False

            in_lobby = lambda pg: pg.evaluate('!!(window.__shell.menu.screen && window.__shell.menu.screen.lobby)')
            members = lambda pg: pg.evaluate('window.__shell.session?.room?.members || []')

            A.goto(base + query)
            booted(A)
            check('A\'s settings: the purpletron skin', A.evaluate("import('/src/shell/settings.js').then(m => m.settings.skin)") == 'purpletron')
            choose(A, 'Multiplayer')
            choose(A, 'Host a game')
            choose(A, 'Create room')
            code = A.evaluate('window.__shell.session?.room?.code') if wait(A, lambda: A.evaluate('!!window.__shell.session?.room?.code'), 15) else None
            check('A hosts a room', bool(code), str(code))
            B.goto(base + query + f'&join={code}')
            booted(B)
            check('B joins it', wait(B, lambda: len(members(B)) == 2 and in_lobby(B), 40),
                  f"{[m['name'] for m in members(B)]}, screen {B.evaluate('window.__shell.menu.screen?.title')!r}")
            want = {n: s for n, s in PEOPLE.items()}
            ok = wait(A, lambda: {m['name']: m.get('skin') for m in members(A)} == {'Alpha': 'purpletron', 'Bravo': ''}, 10)
            check('the room carries each member\'s skin', ok, str([(m['name'], m.get('skin'), m.get('top'), m.get('bottom')) for m in members(A)]))
            A.evaluate("window.__shell.session.settings({ bots: 2 })")
            A.wait_for_timeout(800)

            def rows_ok(pg, who, want):
                rows = pg.evaluate(PORTRAITS, want)
                people = [r for r in rows if r['name']]
                check(f'{who}: a portrait in every player row', len(people) == 2 and all(r['has'] and r['ready'] for r in people), str(rows))
                for r in people:
                    w = want[r['name']]
                    check(f"{who}: {r['name']}'s portrait is skinpic's {w['skin'] or 'default'} skin in their colours",
                          r.get('skin') == w['skin'] and r.get('match', 0) > 0.99 and r.get('opaque', 0) > 40 and r.get('otherColoursDiffer') == (w['skin'] == '' or w['skin'].startswith('tf_')),
                          f"skin {r.get('skin')!r}, match {r.get('match', 0):.3f}, {r.get('opaque')} px, size {r.get('size')}, other colours differ {r.get('otherColoursDiffer')}")
                bots = [r for r in rows if r['bots']]
                check(f'{who}: the bots\' row has the game\'s skin in grey', bots and all(r['has'] and r.get('ready') and r.get('skin') == '' and r.get('match', 0) > 0.99 for r in bots), str(bots))
                return {r['name']: r for r in people}

            ra = rows_ok(A, 'A', want)
            rb = rows_ok(B, 'B', want)
            check('the two portraits differ (purpletron, the default skin)', ra['Alpha']['hash'] != ra['Bravo']['hash'])
            check('both pages draw the same portraits', all(ra[n]['hash'] == rb[n]['hash'] for n in ra), str({n: (ra[n]['hash'], rb[n]['hash']) for n in ra}))
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(A, os.path.join(a.shots, 'lobbyskins-A.png'))

            # ---- B picks another skin in Options: A's list follows ----
            B.evaluate("import('/src/shell/settings.js').then(m => m.update({ skin: 'tf_scout' }))")
            ok = wait(A, lambda: any(m['name'] == 'Bravo' and m.get('skin') == 'tf_scout' for m in members(A)), 10)
            check('B\'s new skin from Options reaches the room', ok, str(members(A)))
            A.wait_for_timeout(800)
            want['Bravo'] = dict(PEOPLE['Bravo'], skin='tf_scout')
            ra2 = rows_ok(A, 'A after B\'s change', want)
            check('B\'s portrait changed', ra2.get('Bravo', {}).get('hash') != ra['Bravo']['hash'])
            if a.shots:
                shot(A, os.path.join(a.shots, 'lobbyskins-A2.png'))

            # ---- the rows' layout: desktop, a 125% display, a phone (each joins the room: more rows) ----
            for tag, vw, vh, dpr in (('desktop', 1280, 720, 1), ('125%', 1536, 864, 1.25), ('phone', 360, 640, 3)):
                ctx = b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=dpr)
                ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
                ctx.add_init_script("if (!localStorage.getItem('sharequake:settings')) localStorage.setItem('sharequake:settings', JSON.stringify({ playerName: 'WWWWWWWWWWWWWWW' }))")
                pg = ctx.new_page()
                pg.on('pageerror', lambda e: errors.append(str(e)))
                pg.goto(base + query + f'&join={code}')
                booted(pg)
                wait(pg, lambda: in_lobby(pg) and pg.evaluate('document.querySelectorAll("#menu .pslot").length === 4 && document.querySelectorAll("#menu .pface canvas[data-ready]").length === 4'), 30)
                rows = pg.evaluate(LAYOUT)
                faces = [r for r in rows if r['face']]
                eq = lambda a, b: abs(a - b) < 0.6
                f0 = faces[0]['face'] if faces else None
                check(f'{tag}: a portrait slot in every row, all at the same place and size',
                      len(faces) == len(rows) == 4 and all(r['pic'] and eq(r['face']['x'], f0['x']) and eq(r['face']['w'], f0['w']) and eq(r['face']['h'], f0['h']) for r in faces),
                      str([(r['row'], r['face']) for r in rows]))
                check(f'{tag}: each picture square, the slot\'s width, never cut off by it',
                      all(r['pic']['x'] >= r['face']['x'] - 0.6 and r['pic']['r'] <= r['face']['r'] + 0.6 and r['pic']['y'] >= r['face']['y'] - 0.6
                          and r['pic']['b'] <= r['face']['b'] + 0.6 and eq(r['pic']['w'], r['face']['w']) and eq(r['pic']['w'], r['pic']['h']) for r in faces),
                      str([(r['row'], r['face'], r['pic']) for r in faces]))
                check(f'{tag}: no text runs out of its row (a 15-letter name, the bots\' note)',
                      all(t['r'] <= r['bar']['r'] - 0.5 and t['b'] <= r['bar']['b'] + 0.5 for r in rows for t in r['text']),
                      str([(r['row'], round(r['bar']['r']), [round(t['r']) for t in r['text']]) for r in rows]))
                check(f'{tag}: the bots\' note is there (Leave if full), on one line', any(r['note'] == 3 and len({round(t['y']) for t in r['notes']}) == 1 for r in rows),
                      str([r['notes'] for r in rows if r['note']]))
                if a.shots:
                    pg.query_selector('#menu [data-panel="players"]').screenshot(path=os.path.join(a.shots, f'lobbyskins-rows-{tag.strip("%")}.png'))
                ctx.close()
            check('no page errors', not errors, '; '.join(errors[:3]))
            b.close()
    finally:
        # (wrangler runs workerd under it: the whole tree goes)
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(srv_proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) if os.name == 'nt' else srv_proc.terminate()
        hook.shutdown()
        time.sleep(1)
        shutil.rmtree(state, ignore_errors=True)       # (the room server's local state)
    print('ALL PASS' if not fails else f'{len(fails)} FAILED: ' + '; '.join(fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
