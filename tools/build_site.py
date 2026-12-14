"""Builds the published site: build/site/ (or --out DIR), the folder GitHub Pages serves and the
desktop (client/) and Android (mobile/) apps carry. (ShareDoom's build_site.py.)

    "C:/Program Files/Python313/python.exe" tools/build_site.py [--out DIR]
    ... tools/build_site.py --restamp DIR     re-stamp a built folder in place (tests)

Run tools/fetch_content.py first (it writes build/site/content/: the game's content and
index.json) and build the engine (tools/build_engine.sh: dist/engine/sharequake.js + .wasm).
This copies index.html, manifest.webmanifest, sw.js, src/, icons/ and the engine next to
content/ (kept as it is), then names every file of the app by its contents:

- index.html gets an import map that sends each module (src/**/*.js and the engine's JS) to its
  address with ?v=<sha256 prefix>, ?v= on its stylesheet and icons, and window.__files: the other
  files the page fetches (the engine's .wasm), which src/offline/files.js versions the same way.
- sw.js gets this version's id and its file list (sw.js says how it uses them). content/ is not
  in it: the page's content loader keeps what is played itself (src/content/loader.js).
- src/version.js gets the app's version (SHAREQUAKE_VERSION, else client/package.json, else
  0.0.0).

Why: GitHub Pages lets browsers keep a file for 10 minutes; with the contents in every address,
a deploy inside that window can never run some new files with some old ones.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
HASH = 12
START, END = '<!-- stamp: tools/build_site.py -->', '<!-- /stamp -->'
SW_BLOCK = re.compile(r'(// stamp: tools/build_site\.py\n)(.*?)(// /stamp\n)', re.S)
ENGINE = ['dist/engine/sharequake.js', 'dist/engine/sharequake.wasm']
CONTENT = os.path.join(ROOT, 'build', 'site', 'content')


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()[:HASH]


def copy_tree(out):
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):                  # everything but content/ (fetch_content.py's)
        if name == 'content':
            continue
        p = os.path.join(out, name)
        shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    if not os.path.isdir(os.path.join(out, 'content')):
        if not os.path.isfile(os.path.join(CONTENT, 'index.json')):
            sys.exit('no content: run tools/fetch_content.py first')
        shutil.copytree(CONTENT, os.path.join(out, 'content'))
    for f in ['index.html', 'manifest.webmanifest', 'sw.js']:
        shutil.copy2(os.path.join(ROOT, f), os.path.join(out, f))
    for d in ['src', 'icons']:
        shutil.copytree(os.path.join(ROOT, d), os.path.join(out, d))
    os.makedirs(os.path.join(out, 'dist', 'engine'))
    for f in ENGINE:
        src = os.path.join(ROOT, f)
        if not os.path.isfile(src):
            sys.exit(f'{f} is missing: build the engine first (tools/build_engine.sh)')
        shutil.copy2(src, os.path.join(out, f))
    open(os.path.join(out, '.nojekyll'), 'w').close()     # Pages: serve folders as they are
    version_js(out)


def app_version():
    v = os.environ.get('SHAREQUAKE_VERSION', '').strip().lstrip('v')
    pkg = os.path.join(ROOT, 'client', 'package.json')
    if not v and os.path.isfile(pkg):
        v = json.load(open(pkg, encoding='utf-8'))['version']
    v = v or '0.0.0'
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?', v):
        sys.exit(f'not a version: {v!r}')
    return v


def version_js(out):
    path = os.path.join(out, 'src', 'version.js')
    src = open(path, encoding='utf-8').read()
    new, n = re.subn(r"export const VERSION = '[^']*';", lambda m: f"export const VERSION = '{app_version()}';", src, count=1)
    if not n:
        sys.exit('src/version.js has no VERSION line')
    open(path, 'w', encoding='utf-8', newline='\n').write(new)


def listing(out):
    files = {}
    for dirpath, _, names in os.walk(out):
        for n in names:
            p = os.path.relpath(os.path.join(dirpath, n), out).replace('\\', '/')
            if p in ('index.html', 'sw.js', '.nojekyll') or p.startswith('content/'):
                continue
            files[p] = sha(os.path.join(dirpath, n))
    return dict(sorted(files.items()))


def stamp(out):
    files = listing(out)
    modules = [p for p in files if p.endswith('.js') and (p.startswith('src/') or p in ENGINE)]
    imports = {'./' + p: './' + p + '?v=' + files[p] for p in modules}
    fetched = {p: files[p] for p in files if p.endswith('.wasm')}
    block = '\n'.join([
        START,
        '<script type="importmap">' + json.dumps({'imports': imports}, separators=(',', ':')) + '</script>',
        '<script>window.__files=' + json.dumps(fetched, separators=(',', ':')) + ';</script>',
        END])
    path = os.path.join(out, 'index.html')
    html = open(path, encoding='utf-8').read()
    if START in html:
        html = re.sub(re.escape(START) + r'.*?' + re.escape(END), lambda m: block, html, flags=re.S)
    else:
        html = html.replace('<link rel="stylesheet"', block + '\n<link rel="stylesheet"', 1)

    def ver(m):
        p = m.group(2).split('?')[0]
        return m.group(1) + p + ('?v=' + files[p] if p in files else '') + m.group(3)
    html = re.sub(r'((?:href|src)=")([^":#]+?)(")', ver, html)
    open(path, 'w', encoding='utf-8', newline='\n').write(html)
    page_hash = sha(path)

    core = [p + '?v=' + h for p, h in files.items()]
    version = hashlib.sha256((page_hash + '\n'.join(core)).encode()).hexdigest()[:HASH]
    body = (f"const VERSION = '{version}';\nconst PAGE_HASH = '{page_hash}';\n"
            f"const CORE = {json.dumps(core, indent=0)};\nconst LAZY = [];\n")
    sw = os.path.join(out, 'sw.js')
    src = open(sw, encoding='utf-8').read()
    new, n = SW_BLOCK.subn(lambda m: m.group(1) + body + m.group(3), src, count=1)
    if not n:
        sys.exit('sw.js has no stamp block')
    open(sw, 'w', encoding='utf-8', newline='\n').write(new)
    size = sum(os.path.getsize(os.path.join(out, p)) for p in files)
    print(f'{os.path.relpath(out, ROOT)}: version {version}, {len(core)} app files, {size / 1e6:.1f} MB (+ content/)')
    return version


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, 'build', 'site'))
    ap.add_argument('--restamp', metavar='DIR', help='stamp an already built folder again')
    a = ap.parse_args()
    if a.restamp:
        stamp(os.path.abspath(a.restamp))
        return
    out = os.path.abspath(a.out)
    copy_tree(out)
    stamp(out)


if __name__ == '__main__':
    main()
