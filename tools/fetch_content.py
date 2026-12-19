"""Build the site's content folder from content/sources.json.

    "C:/Program Files/Python313/python.exe" tools/fetch_content.py [--seed DIR] [--offline]

1. Downloads every pinned source into build/content-cache/ (by sha1) and checks it. --seed (default:
   the local data folder, ../../data) is searched first for files with the same size and sha1, so
   nothing big is downloaded twice; --offline fails instead of downloading.
2. Writes build/site/content/:
     pkg/<archive>          the original archives the site serves unmodified (shareware, TF, TRON
                            skins, the build-time maps' zips)
     lq/base.pak            LibreQuake without its single-player maps and music (repacked: BSD-3/GPL-2)
     lq/maps/<map>.bsp|lit  LibreQuake's maps, one download each
     lq/music/trackNN.ogg   LibreQuake's music
     lq/docs/...            LibreQuake's licence files
     lq/quake/*progs.dat    LibreQuake's game code with Quake's words (content/progs/quake: the shareware look)
     nav/<gamedir>/<map>    the bots' prebuilt nav meshes, copied from content/nav/ (tools/build_nav.py)
     index.json             what the shell needs: every package, map and skin, where it comes from
                            (our pkg/ or lq/, the original database at runtime, or the Worker's
                            pass-through) and its sha1
Maps fetched at runtime (maps.quakeworld.nu, GitHub) and Prodigy SE (pass-through) are downloaded to
the cache too, for tools/build_nav.py, but never written to the site.
"""
import argparse, hashlib, io, json, os, struct, sys, urllib.request, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'build', 'content-cache')
SITE = os.path.join(ROOT, 'build', 'site', 'content')
UA = 'ShareQuake content build'


def sha1(b):
    return hashlib.sha1(b).hexdigest()


class Fetcher:
    def __init__(self, seed, offline):
        self.offline = offline
        self.seeds = {}
        if seed and os.path.isdir(seed):
            for d, _, fs in os.walk(seed):
                for f in fs:
                    p = os.path.join(d, f)
                    self.seeds.setdefault(os.path.getsize(p), []).append(p)
        os.makedirs(CACHE, exist_ok=True)

    def get(self, url, want_sha1=None, size=None, label=''):
        """The bytes at url (cached by sha1 when known, else by url)."""
        key = want_sha1 or hashlib.sha1(url.encode()).hexdigest()
        path = os.path.join(CACHE, key)
        if os.path.exists(path):
            b = open(path, 'rb').read()
            if not want_sha1 or sha1(b) == want_sha1:
                return b
        if want_sha1 and size in self.seeds:
            for p in self.seeds[size]:
                b = open(p, 'rb').read()
                if sha1(b) == want_sha1:
                    print(f'  seed  {label or url}  <- {os.path.relpath(p, os.path.dirname(ROOT))}')
                    open(path, 'wb').write(b)
                    return b
        if self.offline:
            raise SystemExit(f'offline: {label or url} is not cached')
        print(f'  fetch {label or url}  <- {url}')
        req = urllib.request.Request(url, headers={'User-Agent': UA})
        b = urllib.request.urlopen(req, timeout=120).read()
        if want_sha1 and sha1(b) != want_sha1:
            raise SystemExit(f'{label or url}: sha1 {sha1(b)} != pinned {want_sha1}')
        open(path, 'wb').write(b)
        return b


def zip_member(zbytes, name):
    with zipfile.ZipFile(io.BytesIO(zbytes)) as z:
        for n in z.namelist():
            if n.lower() == name.lower() or n.lower().endswith('/' + name.lower()):
                return z.read(n)
    raise KeyError(name)


def read_pak(b):
    off, ln = struct.unpack('<ii', b[4:12])
    out = {}
    for i in range(off, off + ln, 64):
        n = b[i:i + 56].split(b'\0')[0].decode('latin1').lower()
        o, s = struct.unpack('<ii', b[i + 56:i + 64])
        out[n] = b[o:o + s]
    return out


def write_pak(entries):
    body, dir_ = bytearray(), bytearray()
    for n, d in entries.items():
        dir_ += n.encode('latin1')[:55].ljust(56, b'\0') + struct.pack('<ii', 12 + len(body), len(d))
        body += d
    return b'PACK' + struct.pack('<ii', 12 + len(body), len(dir_)) + bytes(body) + bytes(dir_)


def put(rel, b):
    p = os.path.join(SITE, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'wb').write(b)
    return {'url': 'content/' + rel.replace('\\', '/'), 'sha1': sha1(b), 'size': len(b)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', default=os.path.normpath(os.path.join(ROOT, '..', '..', 'data')))
    ap.add_argument('--offline', action='store_true')
    a = ap.parse_args()
    src = json.load(open(os.path.join(ROOT, 'content', 'sources.json'), encoding='utf-8'))
    F = Fetcher(a.seed, a.offline)
    index = {'packages': {}, 'librequake': {}, 'maps': [], 'skins': []}

    print('packages')
    for p in src['packages']:
        url = p['fetch'].get('build') or p['fetch'].get('proxy')
        if not url:
            print(f'  skip  {p["id"]} (no source yet)')
            continue
        b = F.get(url, p.get('sha1'), p.get('size'), p['id'])
        entry = {'title': p['title'], 'license': p['license'], 'sha1': sha1(b), 'size': len(b)}
        if 'proxy' in p['fetch']:
            entry['proxy'] = url                     # the Worker passes it through; never on our site
        elif p['id'] == 'librequake':
            continue                                 # repacked below
        else:
            entry.update(put(f'pkg/{p["archive"]}', b))
        for k in ('maps', 'modes', 'member', 'member_path', 'member_sha1'):
            if k in p:
                entry[k] = p[k]
        index['packages'][p['id']] = entry

    print('librequake')
    lq = next(p for p in src['packages'] if p['id'] == 'librequake')
    full = F.get(lq['fetch']['build'], lq['sha1'], lq['size'], 'librequake')
    with zipfile.ZipFile(io.BytesIO(full)) as z:
        # (paths start with the package's name: full/id1/...)
        names = {n.lower().split('/', 1)[1]: n for n in z.namelist() if '/' in n}
        pak = {}
        for k in ('id1/pak0.pak', 'id1/pak1.pak'):
            pak.update(read_pak(z.read(names[k])))
        base, maps = {}, {}
        for n, d in pak.items():
            stem, ext = os.path.splitext(n)
            if n.startswith('maps/') and ext in ('.bsp', '.lit') and not os.path.basename(n).startswith('b_'):
                maps.setdefault(os.path.basename(stem), {})[ext[1:]] = d
            else:
                base[n] = d
        info = {'version': lq.get('version'), 'base': put('lq/base.pak', write_pak(base)), 'maps': {}, 'music': {}, 'docs': []}
        for n in sorted(names):                      # the loose DM maps (lqdm1-13) and the music
            if n.startswith('id1/maps/') and n.endswith(('.bsp', '.lit')):
                stem, ext = os.path.splitext(os.path.basename(n))
                maps.setdefault(stem, {})[ext[1:]] = z.read(names[n])
            elif n.startswith('id1/music/') and n.endswith('.ogg'):
                info['music'][os.path.basename(n)] = put(f'lq/music/{os.path.basename(n)}', z.read(names[n]))
            elif n.startswith('id1/docs/') and not n.endswith('/') and ('copying' in n or 'licen' in n or 'credits' in n):
                info['docs'].append(put('lq/docs/' + n[len('id1/docs/'):], z.read(names[n]))['url'])
        for m, parts in sorted(maps.items()):
            info['maps'][m] = {k: put(f'lq/maps/{m}.{k}', d) for k, d in parts.items()}
        # its game code with Quake's own words, for the shareware look (tools/build_quake_progs.py)
        qp = os.path.join(ROOT, 'content', 'progs', 'quake')
        if os.path.isdir(qp):
            info['quakeProgs'] = {n: put(f'lq/quake/{n}', open(os.path.join(qp, n), 'rb').read())
                                  for n in ('progs.dat', 'qwprogs.dat') if os.path.exists(os.path.join(qp, n))}
        index['librequake'] = info
        print(f'  base.pak {info["base"]["size"] // 1024} KB; {len(maps)} maps; {len(info["music"])} music tracks')

    print('maps')
    for m in src['maps']:
        f = m['fetch']
        e = {k: m[k] for k in ('map', 'set', 'title', 'author', 'year', 'sha1', 'size', 'license') if k in m}
        if 'runtime' in f:
            b = F.get(f['runtime'], m['sha1'], m['size'], m['map'])
            e['runtime'] = f['runtime']
        else:
            z = F.get(f['build'], f.get('archive_sha1'), None, m['map'] + ' (zip)')
            b = zip_member(z, f['member'])
            name = os.path.basename(f['build'])
            e['pkg'] = put(f'pkg/{name}', z)
            e['member'] = f['member']
            if 'extra' in f:
                e['extra'] = f['extra']
        if sha1(b) != m['sha1']:
            raise SystemExit(f'{m["map"]}: sha1 {sha1(b)} != pinned {m["sha1"]}')
        open(os.path.join(CACHE, m['sha1']), 'wb').write(b)   # (for build_nav.py)
        index['maps'].append(e)
    print(f'  {len(index["maps"])} maps checked')

    print('skins')
    for s in src['skins']:
        if 'fetch' in s:
            b = F.get(s['fetch']['build'], s.get('sha1'), s.get('size'), s['id'])
            index['skins'].append({'id': s['id'], 'title': s['title'], 'author': s['author'], 'license': s['license'],
                                   'pcx': s['pcx'], **put(f'pkg/{s["archive"]}', b)})
        else:
            index['skins'].append({'id': s['id'], 'pcx': s['pcx'], 'from': 'tf28'})

    # the mods (the Mods tab): their manifests (tools/pin_mod.py), never their files
    print('mods')
    index['mods'] = []
    for m in src.get('mods', []):
        e = {k: m[k] for k in ('id', 'kind', 'title', 'version', 'author', 'year', 'gamedir', 'start', 'base', 'maps',
                               'description', 'license', 'page', 'desktop', 'package') if k in m}
        if 'package' in m:
            p = index['packages'].get(m['package'])
            if not p:
                print(f'  skip  {m["id"]} (no package {m["package"]})')
                continue
            e.update({'download': p['size'], 'maps': m.get('maps') or p.get('maps', []), 'license': p['license']})
        else:
            man_path = os.path.join(ROOT, 'content', 'mods', f'{m["id"]}.json')
            if not os.path.exists(man_path):
                print(f'  skip  {m["id"]} (not pinned: tools/pin_mod.py {m["id"]})')
                continue
            man = json.load(open(man_path, encoding='utf-8'))
            s = m['source']
            if 'github' in s:
                e['source'] = {'runtime': True}
                e['download'] = sum(f['size'] for f in man['files'].values())
            else:
                e['source'] = {('proxy' if 'proxy' in s else 'runtime'): s.get('proxy') or s.get('runtime'), 'size': s['size']}
                e['members'] = man['members']
                e['download'] = sum(x['csize'] for x in man['members'])
            e['files'] = man['files']
            e['bytes'] = sum(f['size'] for f in man['files'].values())
            if 'maps' not in e:
                e['maps'] = sorted({os.path.splitext(os.path.basename(f))[0] for f in man['files']
                                    if f.startswith('maps/') and f.count('/') == 1 and f.endswith('.bsp') and not os.path.basename(f).startswith('b_')})
        index['mods'].append(e)
        print(f'  {m["id"]}: {len(e.get("maps", []))} maps, {e.get("download", 0) / 1048576:.0f} MB to download')

    nav_index = os.path.join(ROOT, 'content', 'nav', 'index.json')
    if os.path.exists(nav_index):
        index['nav'] = json.load(open(nav_index, encoding='utf-8'))
        for g, ms in index['nav'].items():
            for m, e in ms.items():
                put(f'nav/{g}/{m}.qnav', open(os.path.join(ROOT, 'content', 'nav', g, f'{m}.qnav'), 'rb').read())
        print(f'nav: {sum(len(v) for v in index["nav"].values())} meshes')
    os.makedirs(SITE, exist_ok=True)
    json.dump(index, open(os.path.join(SITE, 'index.json'), 'w', encoding='utf-8'), indent=1)
    total = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(SITE) for f in fs)
    print(f'build/site/content: {total / 1048576:.1f} MB')


if __name__ == '__main__':
    main()
