"""Where do bots get stuck (headless): a deathmatch with qw_bot_debug 1, the "[nb] <bot> stuck at x y z" lines clustered.

    "C:/Program Files/Python313/python.exe" tools/verify/stuck.py [--set lq|sw] [--map e1m5] [--bots 6] [--play 120]
        [--near "x y z"] [--max N]

--near reports the stuck events within 256 units of a point (a spot a player reported), and --max fails the run
when more than N stuck events happen there.
"""
import argparse, math, os, re, sys, threading, time, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8793'))


def extract_sw_map(m):
    import struct
    pak = open(os.path.join(devserver.DATA, 'q1', 'shareware', 'ID1', 'PAK0.PAK'), 'rb').read()
    _, off, ln = struct.unpack_from('<4sii', pak, 0)
    for i in range(ln // 64):
        name, fo, fl = struct.unpack_from('<56sii', pak, off + i * 64)
        if name.split(b'\0')[0].decode('latin1') == f'maps/{m}.bsp':
            out = os.path.join(HERE, '..', '..', 'build', 'probe')
            os.makedirs(out, exist_ok=True)
            open(os.path.join(out, f'{m}.bsp'), 'wb').write(pak[fo:fo + fl])
            return
    sys.exit(f'no maps/{m}.bsp in the shareware pak')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--set', default='lq', help='lq: a LibreQuake map; sw: a shareware map (e1m5), played as the shell plays it')
    ap.add_argument('--map', default='e1m5')
    ap.add_argument('--bots', type=int, default=6)
    ap.add_argument('--play', type=float, default=120)
    ap.add_argument('--near')
    ap.add_argument('--max', type=int)
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 640, 'height': 400})
        log = []
        page.on('console', lambda m: log.append(m.text))
        args = (f'+set deathmatch 1 +set fraglimit 0 +set timelimit 0 +set qw_bot_debug 1 +set qw_bot_quota {a.bots} '
                f'+set qw_bot_quota_mode 0 +map {a.map}')
        if a.set == 'sw':
            # a deathmatch on a shareware map: LibreQuake's game code with the map out of the shareware pak
            # (src/content/loader.js swMap); the plain shareware progs have no bot support
            maps = '&f=' + urllib.parse.quote(f'id1/maps/{a.map}.bsp|/build/probe/{a.map}.bsp')
            extract_sw_map(a.map)
        else:
            maps = f'&maps={a.map}'
        page.goto(f'http://127.0.0.1:{PORT}/dev/engine.html?set=lq{maps}&args={urllib.parse.quote(args)}')
        t0 = time.time()
        while time.time() - t0 < 120 and not any('entered the game' in l or 'joined the server' in l for l in log):
            page.wait_for_timeout(500)
        # also sample positions: a bot standing in one spot for 10 s+ that the stuck check doesn't see
        # (waiting at a lift, or a goal it thinks it has reached)
        row = re.compile(r'^\s*\d+\s+(.+?)\s+team.*? hp\s+(-?\d+).*? at\s+(-?\d+)\s+(-?\d+)\s+(-?\d+).*\[(.*)\]')
        # a big map's nav mesh takes minutes to generate in the page: wait for the bots to be in
        while time.time() - t0 < 360 and not any(row.match(l) for l in log):
            try:
                page.evaluate("Module.command('qw_bot_status')")
            except Exception:
                pass
            page.wait_for_timeout(3000)
        if not any(row.match(l) for l in log):
            print(f'FAIL {a.map}: no bots in the game after {time.time() - t0:.0f} s')
            sys.exit(1)
        still, loiter = {}, []
        t1 = time.time()
        while time.time() - t1 < a.play:
            n = len(log)
            page.evaluate("Module.command('qw_bot_status')")
            page.wait_for_timeout(2000)
            now = time.time() - t1
            for l in log[n:]:
                m = row.match(l)
                if not m or int(m.group(2)) <= 0:
                    continue
                name, pos, what = m.group(1), tuple(int(m.group(i)) for i in (3, 4, 5)), m.group(6)
                s0 = still.get(name)
                if s0 and math.dist(s0[0], pos) < 48:
                    if now - s0[1] >= 10 and not s0[2]:
                        loiter.append((name, pos, what))
                        s0[2] = True
                else:
                    still[name] = [pos, now, False]
        b.close()
    pts = []
    for l in log:
        m = re.search(r'\[nb\] (.+?) stuck at (-?\d+) (-?\d+) (-?\d+)', l)
        if m:
            pts.append((m.group(1), int(m.group(2)), int(m.group(3)), int(m.group(4))))
    clusters = []
    for name, x, y, z in pts:
        for c in clusters:
            if math.dist(c['at'], (x, y, z)) < 96:
                c['n'] += 1
                c['bots'].add(name)
                break
        else:
            clusters.append({'at': (x, y, z), 'n': 1, 'bots': {name}})
    clusters.sort(key=lambda c: -c['n'])
    print(f'{a.map}: {len(pts)} stuck events in {a.play:.0f} s')
    for c in clusters[:15]:
        print(f"  {c['n']:3d} at {c['at'][0]:6d} {c['at'][1]:6d} {c['at'][2]:6d}  ({', '.join(sorted(c['bots']))})")
    print(f"{sum(1 for l in log if row.match(l))} position samples")
    print(f'{len(loiter)} times a bot stood 10 s+ in one spot')
    for name, pos, what in loiter[:20]:
        print(f'  {pos[0]:6d} {pos[1]:6d} {pos[2]:6d}  {name} [{what}]')
    if a.near:
        q = tuple(float(v) for v in a.near.split())
        n = sum(1 for _, x, y, z in pts if math.dist(q, (x, y, z)) < 256)
        n += sum(1 for _, pos, _ in loiter if math.dist(q, pos) < 256)
        print(f'near {a.near}: {n} stuck events')
        if a.max is not None:
            print('PASS' if n <= a.max else 'FAIL', f'at most {a.max} stuck events near the spot')
            sys.exit(0 if n <= a.max else 1)


if __name__ == '__main__':
    main()
