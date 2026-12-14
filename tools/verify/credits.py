"""Credits test (headless): Main menu > Credits, every page, driven by the keyboard.

    "C:/Program Files/Python313/python.exe" tools/verify/credits.py [--shots DIR] [--gpu]

Each page must list several lines and name people known to be in its sources (FTEQW's Credits.md,
the shareware's quit screen, LibreQuake's and Freedoom's CREDITS, TF 2.8's README, the curated
maps' and skins' entries in content/index.json); its text must be plain ASCII (the CONCHARS menu
font has nothing else) and no drawn line may be wider than the page.
"""
import argparse, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8800'))

# page -> (fewest lines of text, names it must show)
PAGES = {
    'ShareQuake': (20, ['Made by Vio.', 'Spike - Creator of FTEQW', 'eukara', 'Molgrum', 'fteqw-sv by Vio', 'Emscripten']),
    'Quake Shareware': (10, ['John Carmack, Michael Abrash, John Cash', 'American McGee', 'Adrian Carmack, Kevin Cloud', 'Trent Reznor']),
    'LibreQuake': (60, ['ZungryWare', 'MissLavender', 'Millenia3D', 'LibreProgsDeluxe', 'Andrew Stine (Linguica)']),
    'Team Fortress': (15, ['Robin "Bro" Walker', 'John "Jojie" Cook', 'Ian "Scuba" Caughley', 'Keith "Gudlyf" McDuffee', 'Alexandre Brouaux']),
    'Maps': (20, ['Dario Casali', 'Yahn Bernier', 'The Edge  by id Software', 'Aardappel', 'Two Forts', 'Greenwood']),
    'Skins': (5, ['Peter Wilson, Nick Wilson', 'by Vio', 'RINZLER']),
}

# the current page's text (headings and paragraphs, as the screen gives them) and its drawn rows
PAGE_JS = '''() => {
  const s = window.__shell.menu.screen;
  const items = typeof s.items === 'function' ? s.items() : s.items;
  const text = items.map((it) => it.type === 'heading' ? it.label : it.type === 'para' ? it.text : it.type === 'info' ? it.lines.join('\\n') : '').filter(Boolean);
  const rows = [...document.querySelectorAll('#menu .para > div, #menu .heading')];
  const box = document.querySelector('#menu .items');
  const right = box ? box.getBoundingClientRect().right : 0;
  const wide = rows.filter((r) => [...r.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().right > right + 1)).length;
  return { title: s.title, page: !!s.page, text, rows: rows.length, wide };
}'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')

        state = lambda: page.evaluate('window.__shell && window.__shell.state')
        labels = lambda: page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
        selected = lambda: page.evaluate('(document.querySelector("#menu .item.sel .ltext") || {}).dataset?.text || ""')

        def press(key, n=1):
            for _ in range(n):
                page.keyboard.press(key)
                page.wait_for_timeout(120)

        def choose(label):
            for _ in range(20):
                if selected() == label:
                    press('Enter')
                    return True
                press('ArrowDown')
            return False

        wait(page, lambda: state() == 'title' and labels(), 60)
        choose('Credits')
        page.wait_for_timeout(400)
        check('Credits: one entry per part of the game', all(x in labels() for x in PAGES), ', '.join(labels()))

        for name, (fewest, names) in PAGES.items():
            if not choose(name):
                check(f'{name}: opens', False, 'not in the Credits menu')
                continue
            page.wait_for_timeout(500)
            info = page.evaluate(PAGE_JS)
            joined = '\n'.join(info['text'])
            check(f'{name}: a text page', info['page'] and info['title'] == name, info['title'])
            check(f'{name}: at least {fewest} lines', info['rows'] >= fewest, f"{info['rows']} rows")
            missing = [n for n in names if n not in joined]
            check(f'{name}: names its people', not missing, 'missing ' + ', '.join(missing) if missing else ', '.join(names))
            bad = sorted({c for c in joined if not (' ' <= c <= '~') and c != '\n'})
            check(f'{name}: plain ASCII', not bad, repr(''.join(bad)))
            check(f'{name}: every line fits the page', info['wide'] == 0, f"{info['wide']} too wide")
            if name == 'Maps':
                check('Maps: q1edge is "The Edge"', 'Conversion' not in joined)
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                slug = name.lower().replace(' ', '-')
                shot(page, os.path.join(a.shots, f'credits-{slug}.png'))
                if info['rows'] > 30:            # and scrolled down the list
                    press('ArrowDown', 12)
                    page.wait_for_timeout(300)
                    shot(page, os.path.join(a.shots, f'credits-{slug}-scrolled.png'))
            press('Escape')
            page.wait_for_timeout(400)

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
