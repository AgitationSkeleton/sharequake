"""Pin a curated mod: write content/mods/<id>.json, the list of the files the game takes from it.

    "C:/Program Files/Python313/python.exe" tools/pin_mod.py <id> [--archive FILE]

The mod is described in content/sources.json ("mods"). Nothing of the mod itself is stored: the
manifest holds names, sizes, offsets and sha1s, so the page can fetch exactly those files from the
original source at runtime and check every one (src/content/mods.js):

  zip archives (source.proxy: Quaddicted through the room server's /fetch, or source.runtime)
      members   the archive's entries the game uses: where their data starts, compressed size,
                method; the page asks for those bytes only (an HTTP Range request) and inflates them
      files     game path (in the mod's game directory) -> {member, size, sha1}; a pak named in
                "split" is not used whole: its entries become files of their own, {member, offset,
                size, sha1} (the page streams the member once and keeps every entry it wants)
  GitHub      (source.github: {repo, commit, dir}): files -> {url, size, sha1} at that commit

--archive: the archive on disk (else it is downloaded once into build/content-cache/, checked
against the pinned sha1/sha256). Which entries the game uses: "keep" (a regex on the entry's
path), minus "skip"; "strip" removes a leading folder from the paths.
"""
import argparse, hashlib, io, json, os, re, struct, sys, urllib.parse, urllib.request, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_content import Fetcher, sha1  # noqa: E402

OUT = os.path.join(ROOT, 'content', 'mods')
UA = 'ShareQuake content build'


def pak_entries(b):
    off, ln = struct.unpack('<ii', b[4:12])
    for i in range(off, off + ln, 64):
        n = b[i:i + 56].split(b'\0')[0].decode('latin1').replace('\\', '/').lower()
        o, s = struct.unpack('<ii', b[i + 56:i + 64])
        yield n, o, s


def zip_manifest(mod, data):
    keep = re.compile(mod.get('keep', '.'), re.I)
    skip = re.compile(mod['skip'], re.I) if mod.get('skip') else None
    split = {k.lower(): re.compile(v, re.I) for k, v in (mod.get('split') or {}).items()}
    strip = (mod.get('strip') or '').lower()
    members, files = [], {}
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            name = info.filename.replace('\\', '/')
            path = name.lower()
            if strip and path.startswith(strip):
                path = path[len(strip):]
            if path not in split and (not keep.search(path) or (skip and skip.search(path))):
                continue
            if info.compress_type not in (0, 8):
                sys.exit(f'{name}: zip method {info.compress_type} (only stored and deflated)')
            lh = data[info.header_offset:info.header_offset + 30]
            if lh[:4] != b'PK\x03\x04':
                sys.exit(f'{name}: no local header')
            start = info.header_offset + 30 + struct.unpack('<H', lh[26:28])[0] + struct.unpack('<H', lh[28:30])[0]
            body = z.read(info)
            m = len(members)
            members.append({'name': name, 'data': start, 'csize': info.compress_size, 'method': info.compress_type,
                            'size': info.file_size, 'sha1': sha1(body)})
            if path in split:
                for n, o, s in pak_entries(body):
                    if split[path].search(n) and not (skip and skip.search(n)):
                        files[n] = {'member': m, 'offset': o, 'size': s, 'sha1': sha1(body[o:o + s])}
            else:
                files[path] = {'member': m, 'size': info.file_size, 'sha1': sha1(body)}
    return {'members': members, 'files': dict(sorted(files.items()))}


def github_manifest(mod):
    g = mod['source']['github']
    api = f'https://api.github.com/repos/{g["repo"]}/git/trees/{g["commit"]}?recursive=1'
    tree = json.load(urllib.request.urlopen(urllib.request.Request(api, headers={'User-Agent': UA}), timeout=60))
    keep = re.compile(mod.get('keep', '.'), re.I)
    skip = re.compile(mod['skip'], re.I) if mod.get('skip') else None
    prefix = g['dir'].rstrip('/') + '/'
    F = Fetcher(None, False)
    files = {}
    for t in tree['tree']:
        if t['type'] != 'blob' or not t['path'].startswith(prefix):
            continue
        path = t['path'][len(prefix):].lower()
        if not keep.search(path) or (skip and skip.search(path)):
            continue
        url = f'https://raw.githubusercontent.com/{g["repo"]}/{g["commit"]}/{urllib.parse.quote(t["path"])}'
        b = F.get(url, None, None, path)
        # (git's own blob hash: the file is the one the commit names)
        if hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest() != t['sha']:
            sys.exit(f'{path}: not the blob the commit names')
        files[path] = {'url': url, 'size': len(b), 'sha1': sha1(b)}
    return {'files': dict(sorted(files.items()))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('id')
    ap.add_argument('--archive')
    a = ap.parse_args()
    src = json.load(open(os.path.join(ROOT, 'content', 'sources.json'), encoding='utf-8'))
    mod = next((m for m in src.get('mods', []) if m['id'] == a.id), None)
    if not mod:
        sys.exit(f'no mod {a.id} in content/sources.json')
    s = mod['source']
    if 'github' in s:
        man = github_manifest(mod)
    else:
        url = s.get('proxy') or s.get('runtime')
        if a.archive:
            data = open(a.archive, 'rb').read()
        else:
            data = Fetcher(None, False).get(url, s.get('sha1'), s.get('size'), a.id)
        if s.get('sha1') and sha1(data) != s['sha1']:
            sys.exit(f'sha1 {sha1(data)} != pinned {s["sha1"]}')
        if s.get('sha256') and hashlib.sha256(data).hexdigest() != s['sha256']:
            sys.exit('sha256 differs from the pinned one')
        if s.get('size') and len(data) != s['size']:
            sys.exit(f'size {len(data)} != pinned {s["size"]}')
        man = zip_manifest(mod, data)
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f'{a.id}.json')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(man, f, indent=0, separators=(',', ':'))
        f.write('\n')
    files = man['files']
    total = sum(v['size'] for v in files.values())
    print(f'{os.path.relpath(path, ROOT)}: {len(files)} files, {total / 1048576:.1f} MB'
          + (f', {len(man["members"])} archive entries ({sum(m["csize"] for m in man["members"]) / 1048576:.1f} MB to download)' if 'members' in man else ''))


if __name__ == '__main__':
    main()
