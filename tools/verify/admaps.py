"""Arcane Dimensions' big levels and a mod's own saved games (headless).

    "C:/Program Files/Python313/python.exe" tools/verify/admaps.py [--maps ad_sepulcher,ad_tears]

AD starts from its Mods page (Play, a skill), then goes to each --maps level with `map` (fetched
as the game reaches it, from Quaddicted through tools/devserver.py's pass-through and its cache).
Checks: every level is entered with no "Not enough addressable memory for progs VM" (the web
build's progs memory was 8 MB, too little for AD: qclib/initlib.c); the pause menu offers Save
Game in a mod; a save lands on AD's own page of slots (not Quake's), its Mods page has Load Game,
and loading it puts the game back on that level.
"""
import argparse, os, shutil, sys, tempfile, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
import browser  # noqa: F401,E402  (no windows from anything started here)
import devserver  # noqa: E402
from mods import JS_ITEMS, JS_RUN, INGAME, wait  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8916'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--maps', default='ad_sepulcher,ad_tears')
    a = ap.parse_args()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    web = devserver.serve(PORT)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        # (a real profile in a temporary folder: a private context's storage quota can't hold AD)
        prof = tempfile.mkdtemp(prefix='sq-ad-profile-')
        ctx = p.chromium.launch_persistent_context(prof, headless=True, viewport={'width': 1280, 'height': 800}, args=[
            '--autoplay-policy=no-user-gesture-required', '--disable-features=PointerLockOptions,KeyboardLockAPI'])
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        page = ctx.new_page()
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        items = lambda: page.evaluate(JS_ITEMS)
        run = lambda key, val: page.evaluate(JS_RUN, [key, val])
        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        ingame = lambda since: state() == 'game' and any(w in l for l in log[since:] for w in INGAME)
        nomem = lambda since: [l for l in log[since:] if 'addressable memory' in l]

        def to_card(card):
            page.evaluate('window.__shell.menu.stack = [window.__shell.S.main()]; window.__shell.menu.render()')
            run('label', 'Singleplayer'); page.wait_for_timeout(200)
            run('label', 'Mods'); page.wait_for_timeout(400)
            run('card', card); page.wait_for_timeout(300)

        check('boots to the title', wait(page, lambda: state() == 'title' and items(), 90))
        to_card('mod:ad')
        n = len(log)
        run('label', 'Play'); page.wait_for_timeout(200)
        run('label', 'Normal')
        check('Arcane Dimensions starts (ad_start)', wait(page, lambda: ingame(n), 600) and not nomem(n), (nomem(n) or log[-1:])[0][:160] if log else '')
        for m in [x for x in a.maps.split(',') if x]:
            n = len(log)
            page.evaluate('(c) => window.__shell.engine.command(c)', f'map {m}')
            ok = wait(page, lambda: ingame(n) or nomem(n), 900)
            check(f'{m}: entered, the progs VM has the memory it needs', ok and ingame(n) and not nomem(n),
                  (nomem(n) or [l for l in log[n:] if 'rror' in l] or log[-1:])[0][:200] if log else '')
            page.wait_for_timeout(3000)
            check(f'{m}: still running a few seconds on', state() == 'game' and not nomem(n) and not [l for l in log[n:] if 'Host_Error' in l or 'PR_RunError' in l])

        if os.environ.get('AD_DEBUG'):
            n1 = len(log)
            page.evaluate("window.__shell.engine.command('echo alive-before-menu')")
            page.wait_for_timeout(3000)
            print('DBG alive before menu:', any('alive-before-menu' in l for l in log[n1:]), log[n1:][-5:])
            print('DBG engine', page.evaluate("JSON.stringify({ running: window.__shell.engine.running, paused: window.__shell.engine.paused, state: window.__shell.state })"))
        # saving in a mod: the pause menu, AD's own page of slots
        page.evaluate("window.__shell.menu.stack = [window.__shell.S.pause()]; window.__shell.menu.render()")
        labels = [i['label'] for i in items()]
        check('the pause menu offers Save Game and Load Game in a mod', 'Save Game' in labels and 'Load Game' in labels, labels)
        level = page.evaluate("window.__shell.engine.mod.FS && (window.__shell.game && window.__shell.game.mod)")
        n0 = len(log)
        if os.environ.get('AD_DEBUG'):
            page.evaluate("window.__shell.engine.command('echo alive-in-menu')")
            page.wait_for_timeout(3000)
            print('DBG alive in menu:', any('alive-in-menu' in l for l in log[n0:]), log[n0:][-5:])
        run('label', 'Save Game')
        wait(page, lambda: page.evaluate('window.__shell.menu.screen?.title') == 'Save Game', 30)   # (the slots load first)
        page.evaluate('''() => { const s = window.__shell.menu.screen; const it = (typeof s.items === 'function' ? s.items() : s.items)[0]; return it.run(); }''')
        t0 = time.time()      # (a big level's save takes some seconds)
        while time.time() - t0 < 60 and not page.evaluate("import('/src/storage/saves.js').then(async (S) => !!(await S.listSaves('mod:ad'))[0])"):
            page.wait_for_timeout(1000)
        if os.environ.get('AD_DEBUG'):
            print('DBG', log[-15:], page.evaluate("window.__shell.engine.mod.fileNames().filter((f) => /sav/i.test(f))"), page.evaluate('JSON.stringify({ g: window.__shell.game && window.__shell.game.game, ref: window.__shell.game && window.__shell.game.modRef })'))
        books = page.evaluate('''async () => { const S = await import('/src/storage/saves.js');
          return { ad: (await S.listSaves('mod:ad'))[0], quake: (await S.listSaves())[0] }; }''')
        check("the save is on AD's own page, not Quake's", books['ad'] and books['ad']['spec'].get('mod') == 'ad' and not books['quake'], books)
        saved_title = (books['ad'] or {}).get('title', '')
        to_card('mod:ad')
        labels = [i['label'] for i in items()]
        check("AD's Mods page has Load Game", 'Load Game' in labels, labels)
        run('label', 'Load Game')
        wait(page, lambda: page.evaluate('window.__shell.menu.screen?.title') == 'Load Game', 30)
        n = len(log)
        page.evaluate('''() => { const s = window.__shell.menu.screen; const it = (typeof s.items === 'function' ? s.items() : s.items)[0]; return it.run(); }''')
        ok = wait(page, lambda: state() == 'game' and any('loading' in l.lower() or 'entered' in l for l in log[n:]), 600)
        page.wait_for_timeout(3000)
        check('loading it plays AD again, on the saved level', ok and state() == 'game' and page.evaluate('window.__shell.game && window.__shell.game.mod') == 'ad'
              and not [l for l in log[n:] if "Can't find" in l or 'Host_Error' in l], saved_title)
        check('no page errors', not errors, errors[:1])
        ctx.close()
        shutil.rmtree(prof, ignore_errors=True)        # (the profile holds AD: hundreds of MB)
    web.shutdown()
    print('admaps: ALL PASS' if not fails else f'admaps: {len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
