"""Allow exit (headless): ShareDoom's rule in ShareQuake's deathmatch, skirmish and rooms.

    "C:/Program Files/Python313/python.exe" tools/verify/allowexit.py

The skirmish screen has the Allow exit toggle (on by default); the engine has sv_allowexit and takes
it from the command line (off: a trigger_changelevel's touch does nothing and the player reads "Exits
are off in this game", pr_cmds.c; checked by hand: a headless player can't be put in a trigger).
"""
import os, re, struct, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8905'))
MAP = 'lq_e1m1'


def exit_spot(path):
    """Inside the first trigger_changelevel's brush model, near its floor."""
    b = open(path, 'rb').read()
    lump = lambda i: struct.unpack_from('<ii', b, 4 + 8 * i)
    eo, el = lump(0)
    ents = b[eo:eo + el].decode('latin-1')
    for blk in re.findall(r'\{([^}]*)\}', ents):
        kv = dict(re.findall(r'"([^"]*)"\s+"([^"]*)"', blk))
        if kv.get('classname') == 'trigger_changelevel' and kv.get('model', '').startswith('*'):
            n = int(kv['model'][1:])
            mo, _ = lump(14)
            mn = struct.unpack_from('<3f', b, mo + 64 * n)
            mx = struct.unpack_from('<3f', b, mo + 64 * n + 12)
            return [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, mn[2] + 32], kv.get('map', '')     # (low in it: tall triggers reach the ceiling)
    return None, ''


def main():
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''), flush=True)
        if not ok:
            fails.append(name)

    spot, nextmap = exit_spot(os.path.join(ROOT, 'build', 'site', 'content', 'lq', 'maps', MAP + '.bsp'))
    check(f'{MAP} has an exit', spot is not None, f'{spot} -> {nextmap}')
    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        log = []
        page.on('console', lambda m: log.append(m.text))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        t0 = time.time()
        while time.time() - t0 < 60 and page.evaluate('!(window.__shell && window.__shell.state === "title")'):
            page.wait_for_timeout(300)

        labels = page.evaluate("__shell.S.skirmish('dm').items().map(i => i.label)")
        check('skirmish: an Allow exit toggle', 'Allow exit' in labels, ', '.join(l for l in labels if l))
        on = page.evaluate("__shell.S.skirmish('dm').items().find(i => i.label === 'Allow exit').get()")
        check('Allow exit is on by default', on is True, str(on))

        def cvar_after(allow):
            log.clear()
            page.evaluate("""(allow) => import('/src/shell/main.js').then(m => m.startGame({ game: 'librequake', maps: ['%s'],
                args: ['+set', 'deathmatch', '1', '+set', 'sv_allowexit', allow ? '1' : '0', '+map', '%s'] }))""" % (MAP, MAP), allow)
            t0 = time.time()
            while time.time() - t0 < 90 and not any('entered the game' in l for l in log):
                page.wait_for_timeout(300)
            n = len(log)
            page.evaluate('c => __shell.engine.command(c)', 'sv_allowexit')
            page.wait_for_timeout(600)
            m = [re.search(r'"sv_allowexit" is "([^"]*)"', l) for l in log[n:]]
            return next((x.group(1) for x in m if x), None)

        # (the refusal itself: pr_cmds.c SV_ExitRefused, on a trigger_changelevel's touch; a headless
        # player can't be placed in a trigger reliably: setpos doesn't hold, so it's checked by hand)
        check('the engine knows sv_allowexit: off', cvar_after(False) == '0')
        check('and on', cvar_after(True) == '1')
        a = page.evaluate("""() => { const it = __shell.S.skirmish('dm').items(); it.find(i => i.label === 'Allow exit').set(false);
            return 0; }""")
        b.close()
    srv.shutdown()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
