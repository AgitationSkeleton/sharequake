"""Prebuilt bot nav meshes for every bot-playable map.

    "C:/Program Files/Python313/python.exe" tools/build_nav.py [--only map,map] [--gpu]

Run after tools/fetch_content.py. Each map is loaded once in the engine (headless, in its game
folder: qw for deathmatch, fortress for Team Fortress, pse for Prodigy SE), which generates the
mesh; the .qnav is read back and written to build/site/content/nav/<gamedir>/<map>.qnav, and
index.json gets a "nav" table. A mesh carries the BSP's checksum and the generator's version, so
the engine regenerates one that no longer fits; rebuild after changing a map or the bot code.
"""
import argparse, io, json, os, sys, threading, time, urllib.parse, zipfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'verify'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8796'))
SITE = os.path.join(ROOT, 'build', 'site', 'content')
CACHE = os.path.join(ROOT, 'build', 'content-cache')
WORK = os.path.join(ROOT, 'build', 'nav-work')


def zip_member(path, name):
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if n.lower().replace('\\', '/').endswith(name.lower()):
                return z.read(n)
    raise KeyError(name)


def work(rel, b):
    p = os.path.join(WORK, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'wb').write(b)
    return '/build/nav-work/' + rel


def jobs(index):
    """(gamedir, map, files {game path: url}, engine args) for each map."""
    base = {'id1/pak0.pak': '/build/site/content/lq/base.pak'}
    out = []
    for m in sorted(k for k in index['librequake']['maps'] if k.startswith('lqdm')):
        out.append(('qw', m, {**base, f'id1/maps/{m}.bsp': '/' + 'build/site/' + index['librequake']['maps'][m]['bsp']['url']}, '+set deathmatch 1'))
    tf = index['packages']['tf28']
    fpak = work('fortress/pak0.pak', zip_member(os.path.join(SITE, tf['url'][len('content/'):]), 'FORTRESS/PAK0.PAK'))
    fprogs = work('fortress/qwprogs.dat', zip_member(os.path.join(SITE, index['packages']['tf29qw']['url'][len('content/'):]), 'qwprogs.dat'))
    for m in index['maps']:
        bsp = f'/build/content-cache/{m["sha1"]}'
        if m['set'] == 'dm':
            out.append(('qw', m['map'], {**base, f'id1/maps/{m["map"]}.bsp': bsp}, '+set deathmatch 1'))
        else:
            out.append(('fortress', m['map'], {**base, 'fortress/pak0.pak': fpak, 'fortress/qwprogs.dat': fprogs,
                                               f'fortress/maps/{m["map"]}.bsp': bsp},
                        '-game fortress +set deathmatch 3 +set teamplay 21'))
    pse = index['packages'].get('prodigy_se')
    if pse:
        ppak = work('pse/pak0.pak', zip_member(os.path.join(CACHE, pse['sha1']), 'pak0.pak'))
        for m in pse['maps']:
            if m != 'start':
                out.append(('pse', m, {**base, 'pse/pak0.pak': ppak}, '-game pse +set deathmatch 1'))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only')
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--timeout', type=float, default=600)
    a = ap.parse_args()
    index = json.load(open(os.path.join(SITE, 'index.json'), encoding='utf-8'))
    nav_path = os.path.join(ROOT, 'content', 'nav', 'index.json')
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    nav = json.load(open(nav_path, encoding='utf-8')) if os.path.exists(nav_path) else {}
    fails = []
    todo = [j for j in jobs(index) if not a.only or j[1] in a.only.split(',')]
    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        for gamedir, m, files, extra in todo:
            page = new_page(b, viewport={'width': 320, 'height': 200})
            log = []
            page.on('console', lambda msg: log.append(msg.text))
            q = '&'.join('f=' + urllib.parse.quote(f'{k}|{v}') for k, v in files.items())
            args = f'{extra} +set qw_bot_nav_autogen 1 +map {m}'
            page.goto(f'http://127.0.0.1:{PORT}/dev/engine.html?set=none&{q}&args={urllib.parse.quote(args)}')
            t0 = time.time()
            path = None
            while time.time() - t0 < a.timeout:
                w = [l for l in log if l.startswith('nav: wrote ')]
                if w:
                    path = w[0].split()[2]
                    break
                if any('not found' in l.lower() or "couldn't load" in l.lower() for l in log):
                    break
                page.wait_for_timeout(500)
            gen = next((l for l in log if l.startswith(f'nav: {m}:')), '')
            data = page.evaluate('(p) => { const d = Module.readFile(p); return d ? Array.from(d) : null; }', path) if path else None
            if data:
                rel = f'nav/{gamedir}/{m}.qnav'
                out = os.path.join(ROOT, 'content', rel)
                os.makedirs(os.path.dirname(out), exist_ok=True)
                open(out, 'wb').write(bytes(data))
                import hashlib
                nav.setdefault(gamedir, {})[m] = {'url': 'content/' + rel, 'size': len(data), 'sha1': hashlib.sha1(bytes(data)).hexdigest()}
                print(f'OK   {gamedir}/{m}: {len(data) // 1024} KB, {time.time() - t0:.0f}s  ({gen[len("nav: "):][:90]})')
            else:
                fails.append(m)
                print(f'FAIL {gamedir}/{m} after {time.time() - t0:.0f}s')
                for l in log[-8:]:
                    print('       ', l[:160])
            page.close()
        b.close()
    os.makedirs(os.path.dirname(nav_path), exist_ok=True)
    json.dump(nav, open(nav_path, 'w', encoding='utf-8'), indent=1, sort_keys=True)
    print('run tools/fetch_content.py --offline to copy them into the site')
    print(f'{sum(len(v) for v in nav.values())} meshes' + (f'; FAILED: {", ".join(fails)}' if fails else ''))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
