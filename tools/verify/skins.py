"""Skins test (headless): the skin pictures in Options and the TRON skins' muzzle-flash fix.

    "C:/Program Files/Python313/python.exe" tools/verify/skins.py [--shots DIR]

Checks: the Options Skin row shows a picture of the chosen skin (drawn on the shareware's
player.mdl, one canvas pixel per device pixel); every entry of the Skin list has one; the pictures
differ between skins and follow the shirt colour for the default skin; a long skin name still fits
its row on a narrow window. TRON: the skins' TGAs are the model's 296x194 corner of their 320x200
PCX, so no gun triangle samples the muzzle flash painted beside the gun (it did with the whole
320x200 stretched over the model).
A skin of its own goes on id's player.mdl: TF's player.mdl is id's layout (no change in TF);
LibreQuake's is not, so its games carry id's model (progs/qplayer.mdl, out of the shareware) and the
engine draws a player with a TF or TRON skin on it, with the default skin on LibreQuake's ([sq] lines
from skin.c), with the shareware look off; the menu pictures use the same model.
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

# In the page: the TRON skin's texels under the model's non-flash triangles in the lower half of the
# skin (the gun, arms and legs; the face has red in it), counted where they are flame-coloured, for
# the TGA as built now and for the old stretched 320x200 one.
TRON_UV = r'''async () => {
  const L = await import('/src/content/loader.js');
  const P = await import('/src/shell/skinpic.js');
  const K = await import('/src/content/skins.js');
  const idx = window.__shell.index;
  const pak = L.readPak(await L.sharewarePak(idx));
  const mdl = P.readMdl(pak.get('progs/player.mdl').slice());
  const files = await L.skinsOnly(idx, ['tron']);
  const tga = new Uint8Array(files['id1/skins/tron.tga']);
  const tw = tga[12] | tga[13] << 8, th = tga[14] | tga[15] << 8;
  const now = (x, y) => { const o = 18 + (y * tw + x) * 3; return [tga[o + 2], tga[o + 1], tga[o]]; };
  // the old way: the PCX whole (320x200), in its own palette
  const s = idx.skins.find((k) => k.id === 'tron');
  const zipBuf = await L.fetchPinned(s.sha1, s.url);
  const Z = await import('/src/content/zip.js');
  const e = Z.zipEntries(zipBuf).get('skins/tron.pcx');
  const pcx = K.readPcx(await Z.zipRead(zipBuf, e));
  const old = (x, y) => { const c = pcx.px[y * pcx.w + x] * 3; return [pcx.pal[c], pcx.pal[c + 1], pcx.pal[c + 2]]; };
  const flame = ([r, g, b]) => r > 60 && r > g * 1.4 && r > b * 1.4;
  const count = (W, H, get) => {
    let n = 0, all = 0;
    const { st, tris, nt, sw, sh, flash } = mdl;
    for (let t = 0; t < nt; t++) {
      if (flash[t]) continue;
      const front = tris[t * 4];
      const v = [1, 2, 3].map((k) => tris[t * 4 + k]);
      const U = v.map((q) => st[q * 3 + 1] + (st[q * 3] && !front ? sw / 2 : 0)), V = v.map((q) => st[q * 3 + 2]);
      if (Math.min(...V) < 100) continue;
      const den = (U[1] - U[0]) * (V[2] - V[0]) - (V[1] - V[0]) * (U[2] - U[0]);
      if (!den) continue;
      for (let y = Math.floor(Math.min(...V)); y <= Math.ceil(Math.max(...V)); y++) {
        for (let x = Math.floor(Math.min(...U)); x <= Math.ceil(Math.max(...U)); x++) {
          const px = x + 0.5, py = y + 0.5;
          const a = ((U[1] - px) * (V[2] - py) - (V[1] - py) * (U[2] - px)) / den;
          const b = ((U[2] - px) * (V[0] - py) - (V[2] - py) * (U[0] - px)) / den;
          if (a < 0 || b < 0 || a + b > 1) continue;
          all++;
          if (flame(get(Math.min(W - 1, Math.floor(px * W / sw)), Math.min(H - 1, Math.floor(py * H / sh))))) n++;
        }
      }
    }
    return [n, all];
  };
  const flashTris = [...mdl.flash].reduce((a, b) => a + b, 0);
  return { tw, th, mw: mdl.sw, mh: mdl.sh, now: count(tw, th, now), old: count(pcx.w, pcx.h, old), flashTris };
}'''

# In the page: the player models' texture layouts (TF's, LibreQuake's, id's) and what each game carries
MODELS = r'''async () => {
  const L = await import('/src/content/loader.js');
  const P = await import('/src/shell/skinpic.js');
  const idx = window.__shell.index;
  const id = L.readPak(await L.sharewarePak(idx)).get('progs/player.mdl');
  const tf = await L.gameFiles(idx, { game: 'tf', maps: [] });
  const lq = await L.gameFiles(idx, { game: 'librequake', maps: [], overlay: false });
  const lay = (u8) => { const m = P.readMdl(u8.slice()); return [m.sw, m.sh, m.nv, m.nt, [...m.st].join(), [...m.tris].join()].join('|'); };
  const tfMdl = L.readPak(await tf.files['fortress/pak0.pak']).get('progs/player.mdl');
  const lqMdl = L.readPak(await lq.files['id1/pak0.pak']).get('progs/player.mdl');
  const q = lq.files['id1/progs/qplayer.mdl'] ? new Uint8Array(await lq.files['id1/progs/qplayer.mdl']) : null;
  return { tfSame: lay(tfMdl) === lay(id), lqSame: lay(lqMdl) === lay(id), tfQ: 'id1/progs/qplayer.mdl' in tf.files,
           lqQ: !!q, qIsId: !!q && q.length === id.length && q.every((b, i) => b === id[i]) };
}'''
# the skin pictures with the shareware look on and off: [on, off] data URLs per skin
SKINPICS = r'''async () => {
  const P = await import('/src/shell/skinpic.js');
  const app = window.__shell, out = {};
  for (const id of ['tron', '']) {
    out[id] = [];
    for (const look of [true, false]) {
      const el = P.skinIcon(app, id, { h: 24, S: 1, look, top: 0, bottom: 0 });
      for (let i = 0; i < 300 && !el.dataset.ready && !el.dataset.failed; i++) await new Promise((r) => setTimeout(r, 100));
      out[id].push(el.dataset.ready ? el.toDataURL() : 'failed ' + (el.dataset.failed || 'timeout'));
    }
  }
  return out;
}'''

PICS = r'''(sel) => [...document.querySelectorAll(sel)].map((c) => ({
  skin: c.dataset.skin, ready: !!c.dataset.ready, failed: c.dataset.failed || '',
  w: c.width, h: c.height, cw: c.getBoundingClientRect().width, ch: c.getBoundingClientRect().height,
  url: c.dataset.ready ? c.toDataURL() : '',
  lit: c.dataset.ready ? (() => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 0; return n / (c.width * c.height); })() : 0,
}))'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    def snap(page, name):
        if a.shots:
            os.makedirs(a.shots, exist_ok=True)
            shot(page, os.path.join(a.shots, f'skins-{name}.png'))

    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 960, 'height': 600}, device_scale_factor=2)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        wait(page, lambda: page.evaluate('!!(window.__shell && window.__shell.state == "title" && document.querySelector("#menu .item"))'), 90)

        # ---- the TRON fix ----
        r = page.evaluate(TRON_UV)
        check('TRON TGA: the model\'s skin size (the corner of the 320x200 PCX)', (r['tw'], r['th']) == (r['mw'], r['mh']) == (296, 194), f"{r['tw']}x{r['th']}, model {r['mw']}x{r['mh']}")
        check('player.mdl: the muzzle flash found (its folded triangles)', 8 <= r['flashTris'] <= 20, f"{r['flashTris']} triangles")
        check('TRON: no flame texels under the gun and body (lower skin)', r['now'][0] == 0, f"{r['now'][0]} of {r['now'][1]}")
        check('TRON: the old stretched skin had them (the check sees the bug)', r['old'][0] > 20, f"{r['old'][0]} of {r['old'][1]}")

        # ---- the pictures ----
        page.evaluate('''() => { const m = window.__shell.menu; m.items.find((i) => i.label === 'Options').run(); }''')
        page.wait_for_timeout(300)
        page.evaluate('''() => { const m = window.__shell.menu; m.select(m.items.findIndex((i) => i.label === 'Skin'), false); }''')
        wait(page, lambda: page.evaluate('!!document.querySelector("#menu .item.sel canvas.skinpic[data-ready]")'), 60)
        row = page.evaluate(PICS, '#menu .item.sel .val canvas.skinpic')
        check('Skin row: a picture beside the value', len(row) == 1 and row[0]['ready'] and row[0]['lit'] > 0.15, str([(x['skin'], x['ready'], round(x['lit'], 2), x['failed']) for x in row]))
        if row:
            x = row[0]
            check('picture: one canvas pixel per device pixel, a row high', abs(x['cw'] * 2 - x['w']) < 0.01 and abs(x['ch'] * 2 - x['h']) < 0.01 and x['h'] == 12 * 2 * page.evaluate('window.__shell.menu.scale'), f"{x['w']}x{x['h']} at {x['cw']}x{x['ch']} css")
            rh = page.evaluate('document.querySelector("#menu .item.sel").getBoundingClientRect().height')
            check('picture fits the row height', x['ch'] <= rh + 0.5, f"{x['ch']} in {rh}")
        snap(page, 'options')

        page.keyboard.press('Enter')
        page.wait_for_timeout(300)
        wait(page, lambda: page.evaluate('[...document.querySelectorAll(".dpopup canvas.skinpic")].every((c) => c.dataset.ready || c.dataset.failed)'), 90)
        pics = page.evaluate(PICS, '.dpopup .opt canvas.skinpic')
        nopts = page.evaluate('document.querySelectorAll(".dpopup .opt").length')
        bad = [x['skin'] for x in pics if not x['ready'] or x['lit'] < 0.15]
        check('Skin list: every entry has a picture', nopts >= 17 and len(pics) == nopts and not bad, f'{len(pics)} of {nopts}; bad {bad}')
        by = {x['skin']: x['url'] for x in pics}
        check('pictures differ between skins', len(set(by.values())) == len(by) and by.get('tron') != by.get('tf_scout'), f'{len(set(by.values()))} different of {len(by)}')
        snap(page, 'list')
        page.keyboard.press('Escape')
        page.wait_for_timeout(200)

        # the default skin takes the shirt colour
        before = page.evaluate(PICS, '#menu .item.sel .val canvas.skinpic')[0]['url']
        page.evaluate('''() => { const m = window.__shell.menu; m.items.find((i) => i.label === 'Shirt colour').set(4); m.render(); }''')
        page.wait_for_timeout(200)
        wait(page, lambda: page.evaluate('!!document.querySelector("#menu .item.sel canvas.skinpic[data-ready]")'), 20)
        after = page.evaluate(PICS, '#menu .item.sel .val canvas.skinpic')[0]['url']
        check('default skin picture follows the shirt colour', before and after and before != after)
        page.evaluate('''() => { const m = window.__shell.menu; m.items.find((i) => i.label === 'Shirt colour').set(0); m.render(); }''')

        # a long name on a narrow window: still inside its row (cut with "..." or on its own line)
        page.set_viewport_size({'width': 380, 'height': 600})
        page.evaluate('''() => { const m = window.__shell.menu; m.items.find((i) => i.label === 'Skin').set('purpletron'); m.fit(); m.render(); }''')
        wait(page, lambda: page.evaluate('!!document.querySelector("#menu .item.sel canvas.skinpic[data-ready]")'), 30)
        fit = page.evaluate('''() => {
          const it = document.querySelector('#menu .item.sel'), r = it.getBoundingClientRect();
          const lab = it.querySelector('.lab canvas').getBoundingClientRect(), val = it.querySelector('.val').getBoundingClientRect();
          const pic = it.querySelector('.val canvas.skinpic').getBoundingClientRect(), txt = it.querySelector('.val canvas.vtext');
          const t = txt.getBoundingClientRect();
          const stacked = it.classList.contains('stack');
          return { inside: t.right <= r.right + 1 && t.left >= val.left - 1 && pic.left >= val.left - 1,
                   apart: stacked || pic.left >= lab.right, cut: !!txt.dataset.cut, stacked, text: txt.dataset.text };
        }''')
        check('narrow window: the Skin row\'s picture and name fit', fit['inside'] and fit['apart'], str(fit))
        snap(page, 'narrow')
        page.evaluate('''() => window.__shell.menu.items.find((i) => i.label === 'Skin').set('')''')
        page.set_viewport_size({'width': 960, 'height': 600})

        # ---- a skin of its own on id's player.mdl (QuakeWorld skins are painted for its layout) ----
        m = page.evaluate(MODELS)
        check('LibreQuake\'s player.mdl is laid out differently from id\'s (the bug\'s cause)', not m['lqSame'], str(m))
        check('TF\'s player.mdl is id\'s layout (its class skins match it): no qplayer.mdl in TF', m['tfSame'] and not m['tfQ'], str(m))
        check('LibreQuake games carry id\'s model as progs/qplayer.mdl (out of the shareware)', m['lqQ'] and m['qIsId'], str(m))
        # the menu pictures: a skin of its own drawn on id's model with either look; the default skin on the look's
        pics = page.evaluate(SKINPICS)
        check('picture: TRON the same with the shareware look off (id\'s model)', pics['tron'][0] == pics['tron'][1] and pics['tron'][0], '')
        check('picture: the default skin on LibreQuake\'s model with the look off', pics[''][0] != pics[''][1])
        log = []
        page.on('console', lambda msg: log.append(msg.text))
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ look: false, skin: 'tf_scout' }))")
        n = len(log)
        page.evaluate("import('/src/shell/main.js').then((m) => m.startGame({ game: 'librequake', maps: ['start'], args: ['+map', 'start', '+chase_active', '1'] }))")
        wait(page, lambda: any('entered the game' in l for l in log[n:]), 90)
        sw = lambda name, mdl, t=20: wait(page, lambda: any(f'[sq] player 0 skin {name}: {mdl}' in l for l in log[n:]), t)
        check('game: TF scout skin on id\'s model (qplayer.mdl), shareware look off', sw('tf_scout', 'progs/qplayer.mdl'), next((l for l in log[n:] if '[sq] player' in l), 'none'))
        page.wait_for_timeout(1500)
        snap(page, 'game-tf_scout')
        n = len(log)
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ skin: '' }))")
        check('game: back to the default skin, LibreQuake\'s model', sw('(default)', 'progs/player.mdl'), next((l for l in log[n:] if '[sq] player' in l), 'none'))
        page.wait_for_timeout(1500)
        snap(page, 'game-default')
        n = len(log)
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ skin: 'tron' }))")
        check('game: TRON skin on id\'s model', sw('tron', 'progs/qplayer.mdl'), next((l for l in log[n:] if '[sq] player' in l), 'none'))
        page.wait_for_timeout(1500)
        snap(page, 'game-tron')
        page.evaluate("import('/src/shell/settings.js').then((m) => m.update({ look: true, skin: '' }))")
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
