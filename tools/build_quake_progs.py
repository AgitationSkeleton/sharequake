"""LibreQuake's game code with Quake's own words: content/progs/quake/progs.dat and qwprogs.dat.

    "C:/Program Files/Python313/python.exe" tools/build_quake_progs.py [LibreQuake source zip]

LibreQuake's qcsrc builds two ways: with -D__LIBREQUAKE__ (its release's progs: "Invalid weapon",
"the Crusher Sigil", "joined the server") or without it, for Quake's own data ("no weapon.", "Quad
Damage", "entered the game": localized_text.qc). The shareware look (Options) plays LibreQuake's game
code with Quake's words, so the shell mounts these over LibreQuake's progs (src/content/loader.js).
Kept from LibreQuake's build: its episode endings and runes (lq_e0m7's ending, the epilogue texts),
which belong to its own levels.

The source: LibreQuake's GitHub archive of the release content/sources.json pins (v0.09-beta: its
qcsrc is the same as main's of 2026-11; default ../../sources/LibreQuake-main.zip). The compiler is
FTE's own (engine/engine/qclib), built with emsdk into build/fteqcc/ and run with node, so nothing
needs installing. GPL-2, like LibreQuake's progs. Run at low priority (Windows:
cmd //c start "" //LOW //B //WAIT ...). The outputs are committed; tools/fetch_content.py publishes them.
"""
import glob, os, shutil, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, 'build')
OUT = os.path.join(ROOT, 'content', 'progs', 'quake')
QCLIB = os.path.join(ROOT, 'engine', 'engine', 'qclib')
QCC_SOURCES = ['qccmain.c', 'qcc_pr_comp.c', 'qcc_pr_lex.c', 'packager.c', 'decomp.c', 'comprout.c', 'hash.c',
               'qcc_cmdlib.c', 'qcd_main.c', 'qcctui.c']


def emsdk():
    for d in [os.environ.get('EMSDK', ''), os.path.join(ROOT, '..', '..', 'tools', 'emsdk'),
              os.path.join(ROOT, '..', '..', '..', 'doom-browser', 'tools', 'emsdk')]:
        if d and os.path.isdir(os.path.join(d, 'upstream')):
            return os.path.abspath(d)
    raise SystemExit('no emsdk: set EMSDK')


def fteqcc():
    """FTE's qcc as node + wasm (its deep recursion needs a big stack: the default 64 KB crashes)."""
    out = os.path.join(BUILD, 'fteqcc', 'fteqcc.js')
    if os.path.exists(out):
        return out
    os.makedirs(os.path.dirname(out), exist_ok=True)
    em = emsdk()
    env = dict(os.environ, EM_CONFIG=os.path.join(em, '.emscripten'),
               PATH=os.path.join(em, 'upstream', 'emscripten') + os.pathsep + os.environ['PATH'])
    emcc = os.path.join(em, 'upstream', 'emscripten', 'emcc.exe' if os.name == 'nt' else 'emcc')
    subprocess.run([emcc, '-O2', '-w', *QCC_SOURCES, '-sUSE_ZLIB=1', '-sNODERAWFS=1', '-sALLOW_MEMORY_GROWTH=1',
                    '-sEXIT_RUNTIME=1', '-sSTACK_SIZE=16MB', '-sINITIAL_MEMORY=64MB', '-lm', '-o', out],
                   cwd=QCLIB, env=env, check=True)
    return out


def main():
    src_zip = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '..', '..', 'sources', 'LibreQuake-main.zip')
    work = os.path.join(BUILD, 'lq-qcsrc')
    shutil.rmtree(work, ignore_errors=True)
    with zipfile.ZipFile(src_zip) as z:
        for n in z.namelist():
            rel = n.split('/', 1)[1] if '/' in n else ''
            if rel.startswith('qcsrc/') and not n.endswith('/'):
                p = os.path.join(work, rel)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                open(p, 'wb').write(z.read(n))
    qc = os.path.join(work, 'qcsrc')
    # LibreQuake's own episode endings stay: the first __LIBREQUAKE__ block of localized_text.qc (the
    # epilogues) and of client.qc (lq_e0m7 in the endings' table)
    for name in ('localized_text.qc', 'client.qc'):
        p = os.path.join(qc, name)
        t = open(p, 'rb').read()
        assert b'#ifdef __LIBREQUAKE__' in t, name
        open(p, 'wb').write(t.replace(b'#ifdef __LIBREQUAKE__', b'#if 1 // ShareQuake: LibreQuake\'s own ending', 1))
    qcc = fteqcc()
    os.makedirs(os.path.join(work, 'lq1'), exist_ok=True)
    for extra in ([], ['-D__QW__']):
        subprocess.run(['node', qcc, '-srcfile', 'progs.src', '-O3', *extra], cwd=qc, check=True)
    os.makedirs(OUT, exist_ok=True)
    for f in glob.glob(os.path.join(work, 'lq1', '*progs.dat')):
        shutil.copy(f, OUT)
        print(os.path.relpath(os.path.join(OUT, os.path.basename(f)), ROOT), os.path.getsize(f))


if __name__ == '__main__':
    main()
