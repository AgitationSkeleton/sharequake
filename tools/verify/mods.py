"""Mods test (headless): the Mods tab and the mods it starts.

    "C:/Program Files/Python313/python.exe" tools/verify/mods.py [--skip ad,room] [--shots DIR]

Needs tools/fetch_content.py (index.json's mods) first. Checks:
  - Singleplayer has Mods (no Maps); its tabs Curated / Available / Subscribed; Curated's sections
    Total Conversion (Block-Quake), Episodes (Prodigy SE, Arcane Dimensions, DM4 Jam), DM Maps, Misc
  - a curated DM map's card opens skirmish on it, and the game starts there
  - `map <name>` to a curated map the game has not got fetches it (FTE's "Download map?" prompt never
    comes up: cl_download_mapsrc is empty) and the game goes there; the same for a LibreQuake level
  - Prodigy SE, DM4 Jam and Arcane Dimensions start their first map from the Mods tab (AD: its base
    paks and the start level only, not its other levels)
  - Available lists what Quaddicted's API answers (mocked here: never the real database), the search
    goes into the query; a release that needs another one can't be subscribed; Subscribe downloads it
    (through /fetch, mocked: a LibreQuake map in a zip) and the subscription outlasts a reload; it
    then plays with the network gone
  - a room (local wrangler dev, its Discord log caught here) in co-op on a curated mod: the member's
    page fetches the mod itself and joins the host's game

The pass-through (/fetch) is tools/devserver.py's: its dev cache (build/content-cache/proxy-*) means
the big archives come from Quaddicted once, not on every run.
"""
import argparse, hashlib, http.server, io, json, os, re, shutil, subprocess, sys, tempfile, threading, time, urllib.parse, zipfile
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8914'))
SPORT = int(os.environ.get('SHAREQUAKE_SERVER_PORT', '8915'))
HOOK = int(os.environ.get('SHAREQUAKE_HOOK_PORT', '8916'))
WRANGLER = os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js')
INGAME = ('entered the game', 'joined the server')

# the shell, driven through its own menu objects (no real input): the current screen's items
JS_ITEMS = '''() => { const m = window.__shell.menu, s = m.screen; if (!s) return [];
  const its = s.panels ? s.panels().flatMap((p) => p.items.map((i) => ({ ...i, _panel: p.id })))
    : (typeof s.items === 'function' ? s.items() : s.items);
  return its.filter(Boolean).map((i) => ({ type: i.type, label: i.label || i.text || '', card: i.card || '', tab: i.tab || '', panel: i._panel || '' })); }'''
JS_RUN = '''([key, val]) => { const m = window.__shell.menu, s = m.screen;
  const its = (s.panels ? s.panels().flatMap((p) => p.items) : (typeof s.items === 'function' ? s.items() : s.items)).filter(Boolean);
  const it = its.find((i) => i[key] === val);
  if (!it) return false;
  if (it.type === 'dropdown' || it.type === 'choice' || it.type === 'text') return false;
  it.run(); return true; }'''


class Hook(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


def wait(page, f, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(400)
    return False


def mock_release():
    """A Quaddicted release for the mocked database: LibreQuake's lqdm1 (BSD-3) as sqtest.bsp in a zip."""
    bsp = open(os.path.join(ROOT, 'build', 'site', 'content', 'lq', 'maps', 'lqdm1.bsp'), 'rb').read()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('sqtest.bsp', bsp)
        z.writestr('sqtest.txt', 'ShareQuake test release\n')
    data = buf.getvalue()
    h = hashlib.sha256(data).hexdigest()
    rec = {'sha256': h, 'bytes': len(data), 'description': 'A test release for the Mods tab.',
           'install': {'extractmapping': {'/': '/id1/maps/', '/sqtest.txt': ''}},
           'tags': ['filename=sqtest.zip', 'title=ShareQuake Test Release', 'author=Tester', 'release_date=2026-12-01',
                    'type=map', 'game_mode=singleplayer', 'startmap=sqtest', 'game=quake'],
           'urls': [f'https://www.quaddicted.com/files/by-sha256/{h[:2]}/{h}/sqtest.zip']}
    needs = {'sha256': 'ab' * 32, 'bytes': 1000, 'description': 'Needs Quoth.', 'install': {'extract': '{base}/qtest/'},
             'tags': ['filename=needsquoth.zip', 'title=Needs Quoth Pack', 'author=Someone', 'type=map', 'dependency=quoth',
                      'commandline=-game qtest', 'game=quake'],
             'urls': []}
    return data, rec, needs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--skip', default='')
    ap.add_argument('--shots')
    a = ap.parse_args()
    skip = set(filter(None, a.skip.split(',')))
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    hook = srv_proc = None
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-mods-{os.getpid()}')
    if 'room' not in skip:
        hook = http.server.ThreadingHTTPServer(('127.0.0.1', HOOK), Hook)
        threading.Thread(target=hook.serve_forever, daemon=True).start()
        srv_proc = subprocess.Popen(['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state,
                                     '--var', f'DISCORD_WEBHOOK:http://127.0.0.1:{HOOK}/hook'],
                                    cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    zbytes, rec, needs = mock_release()
    api_queries, fetches = [], []
    offline = {'on': False}

    def api(route):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(route.request.url).query)
        api_queries.append(q.get('q', [''])[0])
        qq = q.get('q', [''])[0]
        body = [rec] if f'sha256:{rec["sha256"]}' in qq else [rec, needs] if 'sha256:' not in qq else []
        route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps(body))

    def proxy(route):
        url = urllib.parse.parse_qs(urllib.parse.urlsplit(route.request.url).query).get('url', [''])[0]
        if rec['sha256'] in url:
            fetches.append(url)
            if offline['on']:
                return route.abort()
            return route.fulfill(status=200, content_type='application/zip', body=zbytes)
        if offline['on']:
            return route.abort()
        return route.continue_()

    with sync_playwright() as p:
        # (a real profile, in a temporary folder: a private context's storage quota can't hold Arcane
        # Dimensions; browser.py's flags, headless as always, and nolock.js on every page)
        prof = tempfile.mkdtemp(prefix='sq-mods-profile-')
        ctx = p.chromium.launch_persistent_context(prof, headless=True, viewport={'width': 1280, 'height': 800}, args=[
            '--autoplay-policy=no-user-gesture-required', '--disable-features=PointerLockOptions,KeyboardLockAPI'])
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        b = ctx
        ctx.route('https://www.quaddicted.com/api/**', api)
        ctx.route(re.compile(r'.*/fetch\?url=.*'), proxy)
        page = ctx.new_page()
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        base = f'http://127.0.0.1:{PORT}/index.html?server=http://127.0.0.1:{SPORT}'
        page.goto(base)
        state_ = lambda pg=page: pg.evaluate('window.__shell && window.__shell.state')
        items = lambda pg=page: pg.evaluate(JS_ITEMS)
        run = lambda key, val, pg=page: pg.evaluate(JS_RUN, [key, val])
        title = lambda pg=page: pg.evaluate('window.__shell.menu.screen?.title || ""')
        files = lambda pg=page: pg.evaluate('window.__shell.engine ? window.__shell.engine.mod.fileNames() : []')
        ingame = lambda since, pg=page, lg=log: state_(pg) == 'game' and any(w in l for l in lg[since:] for w in INGAME)

        def to_mods():
            page.evaluate('window.__shell.menu.stack = [window.__shell.S.main()]; window.__shell.menu.render()')
            run('label', 'Singleplayer')
            page.wait_for_timeout(200)
            run('label', 'Mods')
            page.wait_for_timeout(300)

        def start_card(key, timeout):
            to_mods()
            run('card', key)
            page.wait_for_timeout(200)
            n = len(log)
            run('label', 'Play')
            page.wait_for_timeout(200)
            run('label', 'Normal')
            ok = wait(page, lambda: ingame(n), timeout)
            return ok, n

        check('boots to the title', wait(page, lambda: state_() == 'title' and items(), 90))
        run('label', 'Singleplayer')
        page.wait_for_timeout(300)
        labels = [i['label'] for i in items()]
        check('Singleplayer has Mods, not Maps', 'Mods' in labels and 'Maps' not in labels, ', '.join(labels))
        run('label', 'Mods')
        page.wait_for_timeout(500)
        its = items()
        tabs = [i['tab'] for i in its if i['tab']]
        heads = [i['label'] for i in its if i['type'] == 'heading']
        check('Mods: tabs Curated, Available, Subscribed', title() == 'Mods' and tabs == ['curated', 'available', 'subscribed'], f'{title()} {tabs}')
        check('Curated: Total Conversion, Episodes, DM Maps, Misc', heads == ['Total Conversion', 'Episodes', 'DM Maps', 'Misc'], str(heads))
        seq = [(i['type'], i['label'] or i['card']) for i in its if i['panel'] == 'cards']
        sect = {}
        cur = None
        for t, v in seq:
            if t == 'heading':
                cur = v
            elif t == 'custom' and cur:
                sect.setdefault(cur, []).append(v)
        check('Total Conversion: Block-Quake', sect.get('Total Conversion') == ['mod:blockquake'], str(sect.get('Total Conversion')))
        check('Episodes: Prodigy SE, Arcane Dimensions, DM4 Jam', sorted(sect.get('Episodes', [])) == ['mod:ad', 'mod:dm4jam', 'mod:prodigy'], str(sect.get('Episodes')))
        check('DM Maps: the curated deathmatch maps', len(sect.get('DM Maps', [])) >= 10 and 'map:ztndm3' in sect.get('DM Maps', []), str(len(sect.get('DM Maps', []))))
        check('cards drawn', page.evaluate('document.querySelectorAll("#menu .mcard").length') >= 14)
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            shot(page, os.path.join(a.shots, 'mods-curated.png'))

        # ---- a curated DM map: its card opens skirmish on it ----
        run('card', 'map:ztndm3')
        page.wait_for_timeout(200)
        run('label', 'Play against bots')
        page.wait_for_timeout(300)
        check('DM map card: skirmish on that map', title() == 'Deathmatch' and page.evaluate('window.__shell.menu.screen.items().find((i) => i.label === "Map").get()') == 'ztndm3')
        n = len(log)
        run('label', 'Start')
        check('skirmish on the curated map starts', wait(page, lambda: ingame(n) and 'id1/maps/ztndm3.bsp' in files(), 180))
        n = len(log)
        page.evaluate('window.__shell.engine.command("map dm4ish")')
        ok = wait(page, lambda: 'id1/maps/dm4ish.bsp' in files() and ingame(n), 180)
        check('`map` to a curated map not loaded: fetched, no prompt, played', ok,
              next((l for l in log[n:] if "Can't find" in l or 'Could not' in l or 'Download map' in l), '') + ' | ' + ' / '.join(log[n:][-4:]))
        check('nothing from FTE\'s map source', page.evaluate('window.__shell.engine.mod && true') and not any('maps.quakeworld.nu/all/dm4ish' in l and 'Download' in l for l in log))

        # ---- LibreQuake: `map` to a level not fetched yet ----
        n = len(log)
        page.evaluate('''import('/src/shell/main.js').then((m) => m.startGame({ game: 'librequake', maps: ['lq_e1m1', 'start'],
            args: ['+set', 'deathmatch', '0', '+set', 'coop', '0', '+skill', '1', '+map', 'lq_e1m1'] }))''')
        wait(page, lambda: ingame(n) and 'id1/maps/lq_e1m1.bsp' in files(), 180)
        n = len(log)
        page.evaluate('window.__shell.engine.command("map lq_e1m4")')
        ok = wait(page, lambda: 'id1/maps/lq_e1m4.bsp' in files() and ingame(n), 180)
        check('LibreQuake `map lq_e1m4`: fetched and played, no prompt', ok, ' / '.join(log[n:][-4:]))

        # ---- curated episodes from the Mods tab ----
        for key, want, timeout in [('mod:prodigy', ['pse/pak0.pak'], 240), ('mod:dm4jam', ['dm4jam/maps/start.bsp', 'dm4jam/gfx/conback.lmp'], 400),
                                   ('mod:ad', ['ad/pak0.pak', 'ad/pak2.pak', 'ad/maps/start.bsp'], 900)]:
            if key[4:] in skip:
                continue
            ok, n = start_card(key, timeout)
            fl = files()
            extra = ''
            if key == 'mod:ad':
                others = [f for f in fl if f.startswith('ad/maps/') and f.count('/') == 2 and f.endswith('.bsp') and f != 'ad/maps/start.bsp']
                ok = ok and not others
                extra = f'; other levels in the game: {others[:3]}'
            check(f'{key}: starts its first map', ok and all(w in fl for w in want),
                  f'{sum(1 for f in fl if f.startswith(key[4:] + "/") or f.startswith("pse/"))} files{extra}; ' + ' / '.join(log[n:][-3:]))
            if a.shots and ok:
                page.wait_for_timeout(3000)
                shot(page, os.path.join(a.shots, f'mods-{key[4:]}.png'))

        # ---- Available: Quaddicted's database (mocked) ----
        page.evaluate('import("/src/shell/main.js").then((m) => m.toTitle())')
        wait(page, lambda: state_() == 'title', 60)
        to_mods()
        run('tab', 'available')
        ok = wait(page, lambda: any(i['card'] == f'qd:{rec["sha256"]}' for i in items()), 30)
        check('Available: the database\'s releases as cards', ok and any('game=quake' in q for q in api_queries), str(api_queries[-1:]))
        page.evaluate('''() => { const t = window.__shell.menu.screen.panels().flatMap((p) => p.items).find((i) => i.label === 'Search'); t.set('sqtest'); }''')
        check('Available: the search goes into the query', wait(page, lambda: any('*sqtest*' in q for q in api_queries), 10), str(api_queries[-1:]))
        wait(page, lambda: any(i['card'] == f'qd:{rec["sha256"]}' for i in items()), 10)
        if a.shots:
            page.wait_for_timeout(500)
            shot(page, os.path.join(a.shots, 'mods-available.png'))
        why = page.evaluate('''(h) => import('/src/content/mods.js').then((m) => m.qdCard(h).why)''', needs)
        check('a release that needs another one: not playable', why.startswith('Needs'), why)
        page.evaluate(f'''() => document.querySelector('#menu .mcard[data-key="qd:{rec["sha256"]}"] .msub').click()''')
        ok = wait(page, lambda: page.evaluate(f'''() => JSON.parse(localStorage.getItem('sharequake:mods') || '[]').some((s) => s.ref === 'qd:{rec["sha256"]}')'''), 60)
        check('Subscribe: downloaded through /fetch, listed', ok and len(fetches) >= 1, f'{len(fetches)} fetches')
        page.reload()
        wait(page, lambda: state_() == 'title' and items(), 90)
        to_mods()
        run('tab', 'subscribed')
        page.wait_for_timeout(300)
        check('subscriptions outlast a reload (Subscribed tab)', any(i['card'] == f'qd:{rec["sha256"]}' for i in items()))
        offline['on'] = True
        before = len(fetches)
        run('card', f'qd:{rec["sha256"]}')
        page.wait_for_timeout(200)
        n = len(log)
        run('label', 'Play')
        page.wait_for_timeout(200)
        run('label', 'Normal')
        ok = wait(page, lambda: ingame(n) and any(f.endswith('/maps/sqtest.bsp') for f in files()), 120)
        check('a subscribed release plays with the network gone', ok, ' / '.join(log[n:][-3:]))
        offline['on'] = False
        check('no page errors', not errors, '; '.join(errors[:3]))

        # ---- a room in co-op on a curated mod: the member fetches it itself ----
        if 'room' not in skip:
            up = wait(page, lambda: page.evaluate(f'fetch("http://127.0.0.1:{SPORT}/health").then((r) => r.ok).catch(() => false)'), 60)
            check('room server (wrangler dev) up', up)
            page.evaluate('import("/src/shell/main.js").then((m) => m.toTitle())')
            wait(page, lambda: state_() == 'title', 60)
            page.evaluate('window.__shell.menu.stack = [window.__shell.S.main()]; window.__shell.menu.push(window.__shell.S.host())')
            run('label', 'Create room')
            got = wait(page, lambda: page.evaluate('!!window.__shell.session?.room && window.__shell.session.isHost'), 30)
            code = page.evaluate('window.__shell.session?.room?.code') if got else None
            check('host: a room', bool(code), str(code))
            page.evaluate('window.__shell.session.settings({ mode: "coop", coop: "mod:dm4jam", coopEp: "", modTitle: "DM4 Jam", skill: 1 })')
            wait(page, lambda: page.evaluate('window.__shell.session.room.settings.coop') == 'mod:dm4jam', 10)
            p2 = ctx.new_page()
            log2, err2 = [], []
            p2.on('console', lambda m: log2.append(m.text))
            p2.on('pageerror', lambda e: err2.append(str(e)))
            p2.goto(base + f'&join={code}')
            inroom = wait(p2, lambda: p2.evaluate('!!window.__shell?.session?.room'), 60)
            lines = p2.evaluate('window.__shell.menu.screen?.panels ? JSON.stringify(window.__shell.menu.screen.panels().find((x) => x.id === "map")?.items || []) : ""') if inroom else ''
            check('member: in the room, the Map box names the mod', inroom and 'DM4 Jam' in (lines or ''), (lines or '')[:160])
            p2.evaluate('window.__shell.session.send({ type: "ready", ready: true })')
            page.wait_for_timeout(1000)
            n1, n2 = len(log), len(log2)
            page.evaluate('window.__shell.session.start()')
            ok1 = wait(page, lambda: ingame(n1) and 'dm4jam/maps/start.bsp' in files(), 300)
            # (in the game: its console says so, or its player has health; DM4 Jam's co-op prints no
            # "entered the game" for a member)
            ok2 = wait(p2, lambda: state_(p2) == 'game' and (any(w in l for l in log2[n2:] for w in INGAME)
                                                            or (p2.evaluate('window.__shell.engine?.stat(0, 0)') or 0) > 0), 300)
            f2 = files(p2)
            check('room: the host plays the mod', ok1)
            check('room: the member fetched the mod itself and joined', ok2 and 'dm4jam/maps/start.bsp' in f2 and 'dm4jam/gfx/conback.lmp' in f2,
                  f'{sum(1 for f in f2 if f.startswith("dm4jam/"))} dm4jam files; ingame {ok2}; start.bsp {"dm4jam/maps/start.bsp" in f2}; conback {"dm4jam/gfx/conback.lmp" in f2}; '
                  + ' / '.join(l for l in log2[n2:] if 'entered' in l or 'joined' in l or 'rror' in l)[:300] + ' | ' + ' / '.join(log2[n2:][-4:]))
            check('member: no page errors', not err2, '; '.join(err2[:3]))
            p2.close()
        b.close()
        shutil.rmtree(prof, ignore_errors=True)
    if srv_proc:                       # (wrangler and the workerd it started: this run's only)
        if os.name == 'nt':
            subprocess.run(['taskkill', '/PID', str(srv_proc.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            srv_proc.terminate()
    if hook:
        hook.shutdown()
    shutil.rmtree(state, ignore_errors=True)
    web.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
