// Weapon pictures for the touch weapon picker (src/input/touch.js), as ShareDoom's shows each
// weapon's first-person sprite: each weapon's view model (progs/v_*.mdl) drawn as the game shows it
// in your hands, from the eye, at rest (its first frame), by a small software rasterizer:
//   - the models and palette come from the game's own paks at run time, so no id or TF art is in the
//     repository or builds: the shareware's with the shareware look on (and in the shareware game),
//     LibreQuake's otherwise; Team Fortress's own weapons (medikit, sniper rifle, assault cannon...)
//     from its fortress/pak0.pak, its others from the base as the game finds them
//   - the view: Quake's (the model at the eye, looking down +x; fov 90 across a 4:3 screen), with the
//     triangles clipped at the near plane and textures mapped in perspective; texels 224-255 unlit
//   - the picture is that screen cut to the weapon (it runs off the screen's bottom and right edge, as
//     in the game), so the tiles show the weapon big
// One picture per model and pak set, drawn once and cached; weaponPic returns null until it is ready.
//
//   c = weaponPic(app, 'progs/v_shot.mdl')     // a canvas, or null (drawing: ask again next frame)

import { settings } from './settings.js';
import { readMdl } from './skinpic.js';
import { readPak } from '../content/pak.js';
import { gameFiles, sharewarePak, tfPak } from '../content/loader.js';

const SW = 480, SH = 360;            // the screen it is drawn on (4:3)
const NEAR = 1;                      // the near plane, in Quake units ahead of the eye
const UP = 2;                        // V_CalcRefdef's fudge at the default view size: the gun 2 units up

// ---- paks -----------------------------------------------------------------------------------

const paks = new Map();              // 'sw' | 'lq' | 'tf' -> Promise<Map name -> Uint8Array>
function pak(app, which) {
  if (!paks.has(which)) {
    const p = (async () => {
      const buf = which === 'sw' ? await sharewarePak(app.index)
        : which === 'tf' ? await tfPak(app.index)
          : await (await gameFiles(app.index, { game: 'librequake', maps: [], overlay: false })).files['id1/pak0.pak'];
      return readPak(buf);
    })();
    p.catch(() => paks.delete(which));
    paks.set(which, p);
  }
  return paks.get(which);
}

/** Where a game's weapons come from: base 'sw' | 'lq' (models and palette), tf: TF's pak first. */
export function weaponSource(app, game = app.game) {
  const base = game?.game === 'shareware' || settings.look ? 'sw' : 'lq';
  return { base, tf: game?.game === 'tf' };
}

// ---- the rasterizer -------------------------------------------------------------------------

/**
 * A view model drawn as the game shows it in your hands: W x H RGBA of the whole (4:3) screen,
 * transparent but for the weapon. mdl: readMdl's; pal: gfx/palette.lmp.
 */
export function drawViewModel(mdl, pal, W = SW, H = SH) {
  const { verts, st, tris, nv, nt, sw, sh, skin } = mdl;
  const fx = W / 2, fy = (H / 2) / 0.75;                 // tan(45 degrees) across, 0.75 of it down (4:3)
  // vertex normals (faces summed) for a soft light from over the shoulder
  const N = new Float32Array(nv * 3);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [tris[t * 4 + 1], tris[t * 4 + 2], tris[t * 4 + 3]];
    const u = [0, 1, 2].map((i) => verts[b * 3 + i] - verts[a * 3 + i]), w = [0, 1, 2].map((i) => verts[c * 3 + i] - verts[a * 3 + i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const k of [a, b, c]) for (let i = 0; i < 3; i++) N[k * 3 + i] += n[i];
  }
  const L = [-0.5, -0.35, 0.8], ll = Math.hypot(...L);
  const shade = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const n = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
    const d = (N[i * 3] * L[0] + N[i * 3 + 1] * L[1] + N[i * 3 + 2] * L[2]) / (n * ll);
    // (faces wind clockwise: the normal points in). Lit as a well-lit room lights a held weapon:
    // above the palette's own colours, as Quake's overbright model light (up to 2x) does
    shade[i] = 1.1 + 0.6 * Math.max(0, -d);
  }
  const out = new Uint8ClampedArray(W * H * 4), zb = new Float32Array(W * H);   // (1/depth: 0 is far)
  for (let t = 0; t < nt; t++) {
    const front = tris[t * 4];
    // the corners in view space: x ahead, y left, z up (the model sits at the eye, UP units up)
    let poly = [1, 2, 3].map((k) => {
      const q = tris[t * 4 + k];
      return {
        x: verts[q * 3], y: verts[q * 3 + 1], z: verts[q * 3 + 2] + UP, l: shade[q],
        s: st[q * 3 + 1] + (st[q * 3] && !front ? sw / 2 : 0) + 0.5, t: st[q * 3 + 2] + 0.5,
      };
    });
    if (poly.every((p) => p.x < NEAR)) continue;
    if (poly.some((p) => p.x < NEAR)) poly = clipNear(poly);
    const P = poly.map((p) => ({ ...p, sx: fx - (p.y / p.x) * fx, sy: H / 2 - (p.z / p.x) * fy, w: 1 / p.x }));
    for (let k = 1; k + 1 < P.length; k++) raster(P[0], P[k], P[k + 1]);
  }

  function raster(A, B, C) {
    // (both sides: the depth buffer keeps what is nearest. Culling by winding dropped front faces:
    // the screen's y runs down, the model's up, and Quake's view models are not all one winding)
    const den = (B.sx - A.sx) * (C.sy - A.sy) - (B.sy - A.sy) * (C.sx - A.sx);
    if (Math.abs(den) < 1e-9) return;
    const minx = Math.max(0, Math.floor(Math.min(A.sx, B.sx, C.sx))), maxx = Math.min(W - 1, Math.ceil(Math.max(A.sx, B.sx, C.sx)));
    const miny = Math.max(0, Math.floor(Math.min(A.sy, B.sy, C.sy))), maxy = Math.min(H - 1, Math.ceil(Math.max(A.sy, B.sy, C.sy)));
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((B.sx - px) * (C.sy - py) - (B.sy - py) * (C.sx - px)) / den;
        const w1 = ((C.sx - px) * (A.sy - py) - (C.sy - py) * (A.sx - px)) / den;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const iw = w0 * A.w + w1 * B.w + w2 * C.w, o = y * W + x;
        if (iw <= zb[o]) continue;
        zb[o] = iw;
        const s = (w0 * A.s * A.w + w1 * B.s * B.w + w2 * C.s * C.w) / iw;
        const tt = (w0 * A.t * A.w + w1 * B.t * B.w + w2 * C.t * C.w) / iw;
        const ti = Math.min(sh - 1, Math.max(0, Math.floor(tt))) * sw + Math.min(sw - 1, Math.max(0, Math.floor(s)));
        const c = skin[ti];
        const l = c >= 224 ? 1 : (w0 * A.l * A.w + w1 * B.l * B.w + w2 * C.l * C.w) / iw;
        out[o * 4] = pal[c * 3] * l; out[o * 4 + 1] = pal[c * 3 + 1] * l; out[o * 4 + 2] = pal[c * 3 + 2] * l; out[o * 4 + 3] = 255;
      }
    }
  }
  return out;
}

/** A polygon cut to what is in front of the near plane (Sutherland-Hodgman, one plane). */
function clipNear(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ina = a.x >= NEAR, inb = b.x >= NEAR;
    if (ina) out.push(a);
    if (ina !== inb) {
      const f = (NEAR - a.x) / (b.x - a.x);
      const m = {};
      for (const k of ['x', 'y', 'z', 'l', 's', 't']) m[k] = a[k] + (b[k] - a[k]) * f;
      out.push(m);
    }
  }
  return out;
}

/** The screen cut to the weapon: { x, y, w, h } of its pixels, or null if none show. */
export function weaponBox(rgba, W = SW, H = SH) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!rgba[(y * W + x) * 4 + 3]) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// ---- pictures -------------------------------------------------------------------------------

const pictures = new Map();          // key -> { canvas } once drawn, or { failed }
const drawing = new Map();           // key -> Promise

/** A weapon's view model as a picture: Promise<canvas> (cut to the weapon). */
export function weaponPicture(app, model, src = weaponSource(app)) {
  const key = `${src.base}|${src.tf ? 'tf' : ''}|${model}`;
  if (!drawing.has(key)) {
    const p = (async () => {
      const base = await pak(app, src.base);
      const tf = src.tf ? await pak(app, 'tf') : null;
      const data = tf?.get(model) || base.get(model);
      const pal = base.get('gfx/palette.lmp');
      if (!data || !pal) throw new Error(`no ${model}`);
      const rgba = drawViewModel(readMdl(data.slice(), 0), pal);
      const box = weaponBox(rgba);
      if (!box) throw new Error(`${model} shows nothing`);
      const full = document.createElement('canvas');
      full.width = SW; full.height = SH;
      full.getContext('2d').putImageData(new ImageData(rgba, SW, SH), 0, 0);
      const c = document.createElement('canvas');
      c.width = box.w; c.height = box.h;
      c.getContext('2d').drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      c.dataset.model = model;
      c.dataset.source = key;
      // where the screen's edges cut it (the tile lines those edges up with its own)
      c.edges = { right: box.x + box.w >= SW, bottom: box.y + box.h >= SH };
      pictures.set(key, { canvas: c });
      return c;
    })();
    p.catch((e) => { pictures.set(key, { failed: String(e?.message || e) }); });
    drawing.set(key, p);
  }
  return drawing.get(key);
}

/** The picture if it is ready, else null (and it starts drawing): for a canvas drawn every frame. */
export function weaponPic(app, model, src = weaponSource(app)) {
  const key = `${src.base}|${src.tf ? 'tf' : ''}|${model}`;
  const got = pictures.get(key);
  if (got) return got.canvas || null;
  weaponPicture(app, model, src).catch(() => {});
  return null;
}
