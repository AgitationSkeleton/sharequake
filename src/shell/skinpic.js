// Skin pictures for the menus: each player skin drawn on progs/player.mdl (standing, three-quarter
// view) by a small software rasterizer onto a 2D canvas, the way the game shows it:
//   - the model and palette come from the pak the menus already use (the shareware's with the
//     shareware look on, LibreQuake's base otherwise), so no id art is in the repository or builds;
//     a skin of its own (TF's, TRON's) is always drawn on id's model, as the game draws it (skin.c:
//     QuakeWorld skins are painted for id's player.mdl), LibreQuake's only if the shareware is missing
//   - 8-bit skins (the default one inside the model, TF's PCX) read their top-left corner texel for
//     texel and get the player's shirt and pants colours (Quake's ranges 1 and 6, 16-31 / 96-111)
//   - truecolour skins (the TRON TGA, skins.js) are mapped whole over the texture coordinates,
//     as FTE maps a hi-res skin, with their _luma pixels unlit
// One picture per skin, colours, look and size, drawn once and cached; the canvases handed out are
// painted when it is ready (the skin archives load lazily, the first time a picture needs them).
//
//   el = skinIcon(app, 'tf_scout', { h: 12, S })   // h in menu pixels, S the menu's scale

import { settings } from './settings.js';
import { snapScale } from './theme.js';
import { readPak } from '../content/pak.js';
import { readPcx } from '../content/skins.js';
import { gameFiles, sharewarePak, skinsOnly } from '../content/loader.js';

const STAND = 12;                 // the model's 13th frame: stand1 (id's), frame13 (LibreQuake's)
const FIRING = [107, 114];        // rockatt1, shotatt2: the muzzle flash out of the gun
const YAW = 55, PITCH = 12;       // the view: from the model's front-left, a little from above
const ASPECT = 0.75;              // picture width : height
const FRAME = 0.7;                // the part of the model's height in the picture (from the top)

// ---- the model ------------------------------------------------------------------------------

/** progs/player.mdl: its first skin, texture coordinates, triangles and one frame's vertices. */
export function readMdl(u8, frame = STAND) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (v.getUint32(0, true) !== 0x4f504449) throw new Error('not an MDL');
  const f = (o) => v.getFloat32(o, true), i32 = (o) => v.getInt32(o, true);
  const scale = [f(8), f(12), f(16)], origin = [f(20), f(24), f(28)];
  const nskins = i32(48), sw = i32(52), sh = i32(56), nv = i32(60), nt = i32(64), nf = i32(68);
  let p = 84, skin = null;
  for (let k = 0; k < nskins; k++) {
    const group = i32(p); p += 4;
    const n = group ? i32(p) : 1;
    if (group) p += 4 + 4 * n;
    for (let j = 0; j < n; j++) { if (!skin) skin = u8.slice(p, p + sw * sh); p += sw * sh; }
  }
  const st = new Int32Array(nv * 3);
  for (let k = 0; k < nv * 3; k++) st[k] = i32(p + k * 4);
  p += nv * 12;
  const tris = new Int32Array(nt * 4);
  for (let k = 0; k < nt * 4; k++) tris[k] = i32(p + k * 4);
  p += nt * 16;
  const at = [];                                    // each frame's vertices, by offset
  for (let k = 0; k < nf; k++) {
    const group = i32(p); p += 4;
    const count = group ? i32(p) : 1;
    if (group) p += 4 + 8 + 4 * count;
    for (let j = 0; j < count; j++) { p += 8 + 16; at.push(p); p += nv * 4; }   // (bounds, name)
  }
  const decode = (o) => {
    const out = new Float32Array(nv * 3);
    for (let q = 0; q < nv; q++) for (let a = 0; a < 3; a++) out[q * 3 + a] = u8[o + q * 4 + a] * scale[a] + origin[a];
    return out;
  };
  const verts = decode(at[Math.min(frame, at.length - 1)]);
  // the muzzle flash: triangles folded small inside the chest while standing that open out in the
  // firing frames (rockatt1, shotatt2); the picture leaves them out (in the game they show as a speck)
  const flash = new Uint8Array(nt);
  if (at.length > FIRING[1]) {
    const area = (V, t) => {
      const [a, b, c] = [tris[t * 4 + 1], tris[t * 4 + 2], tris[t * 4 + 3]].map((q) => q * 3);
      const u = [0, 1, 2].map((i) => V[b + i] - V[a + i]), w = [0, 1, 2].map((i) => V[c + i] - V[a + i]);
      return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    };
    const fire = FIRING.map((f) => decode(at[f]));
    for (let t = 0; t < nt; t++) {
      const a = area(verts, t);
      if (a < 1 && Math.max(...fire.map((V) => area(V, t))) > 2.5 * (a + 0.5)) flash[t] = 1;
    }
  }
  return { sw, sh, skin, st, tris, verts, nv, nt, flash };
}

// ---- assets ---------------------------------------------------------------------------------

const models = new Map();         // look -> Promise<{ mdl, pal }>
function modelFor(app, look) {
  if (!models.has(look)) {
    const p = (async () => {
      const buf = look ? await sharewarePak(app.index)
        : await (await gameFiles(app.index, { game: 'librequake', maps: [], overlay: false })).files['id1/pak0.pak'];
      const pak = readPak(buf);
      const mdl = pak.get('progs/player.mdl'), pal = pak.get('gfx/palette.lmp');
      if (!mdl || !pal) throw new Error('no player model');
      return { mdl: readMdl(mdl.slice()), pal: pal.slice() };
    })();
    p.catch(() => models.delete(look));
    models.set(look, p);
  }
  return models.get(look);
}

const families = new Map();       // 'tf' | 'tron' -> Promise<files>
function skinFamily(app, fam) {
  if (!families.has(fam)) {
    const p = skinsOnly(app.index, [fam]);
    p.catch(() => families.delete(fam));
    families.set(fam, p);
  }
  return families.get(fam);
}

/** Which skin set a skin id is in: '' (the model's own), 'tf' or 'tron'. */
function familyOf(app, id) {
  if (!id) return '';
  for (const s of app.index.skins || []) {
    if (s.id === id) return s.from === 'tf28' ? 'tf' : s.id;
    if (Array.isArray(s.pcx) && s.pcx.some((p) => p.replace(/\.pcx$/i, '').toLowerCase() === id)) return s.id;
  }
  return null;
}

/** An uncompressed 24-bit TGA (skins.js writes these) -> { w, h, rgb }. */
function readTga(u8) {
  const w = u8[12] | (u8[13] << 8), h = u8[14] | (u8[15] << 8), top = u8[17] & 0x20;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = top ? y : h - 1 - y;
    for (let x = 0; x < w; x++) {
      const s = 18 + u8[0] + (sy * w + x) * 3, d = (y * w + x) * 3;
      rgb[d] = u8[s + 2]; rgb[d + 1] = u8[s + 1]; rgb[d + 2] = u8[s];
    }
  }
  return { w, h, rgb };
}

/** Quake's player colour translation: shirt over 16-31, pants over 96-111 (R_TranslatePlayerSkin). */
function translation(top, bottom) {
  const t = new Uint8Array(256).map((_, i) => i);
  const T = (top & 15) * 16, B = (bottom & 15) * 16;
  for (let j = 0; j < 16; j++) {
    t[16 + j] = T < 128 ? T + j : T + 15 - j;
    t[96 + j] = B < 128 ? B + j : B + 15 - j;
  }
  return t;
}

/** The model a skin is drawn on: id's (the shareware's) for a skin of its own, else the look's. */
async function modelOf(app, id, look) {
  const fam = familyOf(app, id);
  if (look || fam === '' || fam === null) return (await modelFor(app, look)).mdl;
  try { return (await modelFor(app, true)).mdl; } catch { return (await modelFor(app, look)).mdl; }
}

/**
 * A skin as the rasterizer samples it: { w, h, rgb, glow (1 = unlit), whole }.
 * whole: mapped over the texture coordinates (truecolour); else texel for texel from the corner.
 */
async function texture(app, id, look, top, bottom) {
  const { mdl, pal } = await modelFor(app, look);
  const fam = familyOf(app, id);
  if (fam === 'tf' || fam === '' || fam === null) {
    let idx = mdl.skin, w = mdl.sw, h = mdl.sh;
    if (fam === 'tf') {
      const files = await skinFamily(app, 'tf');
      const buf = files[`id1/skins/${id}.pcx`];
      if (buf) { const p = readPcx(new Uint8Array(buf)); idx = p.px; w = p.w; h = p.h; }
    }
    const tr = translation(top, bottom);
    const rgb = new Uint8Array(w * h * 3), glow = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const c = tr[idx[i]];
      rgb.set(pal.subarray(c * 3, c * 3 + 3), i * 3);
      glow[i] = c >= 224 ? 1 : 0;
    }
    return { w, h, rgb, glow, whole: false };
  }
  const files = await skinFamily(app, fam);
  const base = files[`id1/skins/${id}.tga`], luma = files[`id1/skins/${id}_luma.tga`];
  if (!base) throw new Error(`no skin ${id}`);
  const b = readTga(new Uint8Array(base));
  const glow = new Uint8Array(b.w * b.h);
  if (luma) {
    const l = readTga(new Uint8Array(luma));
    if (l.w === b.w && l.h === b.h) for (let i = 0; i < glow.length; i++) glow[i] = l.rgb[i * 3] | l.rgb[i * 3 + 1] | l.rgb[i * 3 + 2] ? 1 : 0;
  }
  return { w: b.w, h: b.h, rgb: b.rgb, glow, whole: true };
}

// ---- the rasterizer -------------------------------------------------------------------------

/**
 * The model drawn into W x H RGBA (transparent around it): its head and upper body, fitted from the top.
 * crop false: the whole width (another model: TF's sentry gun and dispenser, src/input/tftouch.js).
 */
export function drawModel(mdl, tex, W, H, { yaw = YAW, pitch = PITCH, frame = FRAME, crop = true, aspect = ASPECT } = {}) {
  const { verts, st, tris, nv, nt, sw, sh } = mdl;
  const cy = Math.cos(yaw * Math.PI / 180), sy = Math.sin(yaw * Math.PI / 180);
  const cp = Math.cos(pitch * Math.PI / 180), sp = Math.sin(pitch * Math.PI / 180);
  // view space: x right, y up, z towards the viewer (Quake: x forward, y left, z up)
  const X = new Float32Array(nv), Y = new Float32Array(nv), Z = new Float32Array(nv);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < nv; i++) {
    const qx = verts[i * 3], qy = verts[i * 3 + 1], qz = verts[i * 3 + 2];
    const d = qx * cy - qy * sy, r = qx * sy + qy * cy;       // turned about z (d: away from the viewer)
    X[i] = -r; Y[i] = qz * cp + d * sp; Z[i] = qz * sp - d * cp;    // tilted: seen a little from above
  }
  // framed as a portrait: the head and the upper body (what is above FRAME of the height), the gun's barrel cut off
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < nv; i++) { z0 = Math.min(z0, verts[i * 3 + 2]); z1 = Math.max(z1, verts[i * 3 + 2]); }
  for (let i = 0; i < nv; i++) {
    if (verts[i * 3 + 2] < z0 + (z1 - z0) * (1 - frame)) continue;
    x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]);
  }
  if (crop) x0 = Math.max(x0, x1 - (y1 - y0) * aspect * 1.15);  // (wider than the picture: keep the back, cut the gun barrel in front)
  // vertex normals (faces summed) for a soft light from the upper left front
  const N = new Float32Array(nv * 3);
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 4 + 1], b = tris[t * 4 + 2], c = tris[t * 4 + 3];
    const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { N[k * 3] += nx; N[k * 3 + 1] += ny; N[k * 3 + 2] += nz; }
  }
  const L = [-0.45, 0.55, 0.7], ll = Math.hypot(...L);
  const shade = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const n = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
    const d = (N[i * 3] * L[0] + N[i * 3 + 1] * L[1] + N[i * 3 + 2] * L[2]) / (n * ll);
    shade[i] = 0.65 + 0.5 * Math.max(0, -d);                  // (faces wind clockwise: the normal points in)
  }
  const k = Math.min((W - 1) / (x1 - x0), (H - 1) / (y1 - y0));
  const ox = (W - (x1 - x0) * k) / 2 - x0 * k, oy = 0.5 + y1 * k;
  const SX = new Float32Array(nv), SY = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { SX[i] = X[i] * k + ox; SY[i] = oy - Y[i] * k; }

  const out = new Uint8ClampedArray(W * H * 4), zb = new Float32Array(W * H).fill(-Infinity);
  const fx = tex.whole ? tex.w / sw : 1, fy = tex.whole ? tex.h / sh : 1;
  for (let t = 0; t < nt; t++) {
    if (mdl.flash?.[t]) continue;
    const front = tris[t * 4], vi = [tris[t * 4 + 1], tris[t * 4 + 2], tris[t * 4 + 3]];
    const [a, b, c] = vi;
    const den = (SX[b] - SX[a]) * (SY[c] - SY[a]) - (SY[b] - SY[a]) * (SX[c] - SX[a]);
    if (den >= 0) continue;                                   // its back (Quake's triangles are clockwise)
    const U = vi.map((q) => st[q * 3 + 1] + (st[q * 3] && !front ? sw / 2 : 0)), V = vi.map((q) => st[q * 3 + 2]);
    const minx = Math.max(0, Math.floor(Math.min(SX[a], SX[b], SX[c]))), maxx = Math.min(W - 1, Math.ceil(Math.max(SX[a], SX[b], SX[c])));
    const miny = Math.max(0, Math.floor(Math.min(SY[a], SY[b], SY[c]))), maxy = Math.min(H - 1, Math.ceil(Math.max(SY[a], SY[b], SY[c])));
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((SX[b] - px) * (SY[c] - py) - (SY[b] - py) * (SX[c] - px)) / den;
        const w1 = ((SX[c] - px) * (SY[a] - py) - (SY[c] - py) * (SX[a] - px)) / den;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * Z[a] + w1 * Z[b] + w2 * Z[c], o = y * W + x;
        if (z <= zb[o]) continue;
        zb[o] = z;
        const s = Math.min(tex.w - 1, Math.max(0, Math.floor((w0 * U[0] + w1 * U[1] + w2 * U[2]) * fx)));
        const tt = Math.min(tex.h - 1, Math.max(0, Math.floor((w0 * V[0] + w1 * V[1] + w2 * V[2]) * fy)));
        const ti = tt * tex.w + s;
        const l = tex.glow[ti] ? 1 : w0 * shade[a] + w1 * shade[b] + w2 * shade[c];
        out[o * 4] = tex.rgb[ti * 3] * l; out[o * 4 + 1] = tex.rgb[ti * 3 + 1] * l; out[o * 4 + 2] = tex.rgb[ti * 3 + 2] * l; out[o * 4 + 3] = 255;
      }
    }
  }
  // a thin grey rim around the figure, so a dark skin (TRON's black) still reads on the dark menus
  const rim = new Uint8ClampedArray(out);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = y * W + x;
      if (out[o * 4 + 3]) continue;
      const near = (x > 0 && out[(o - 1) * 4 + 3]) || (x < W - 1 && out[(o + 1) * 4 + 3]) || (y > 0 && out[(o - W) * 4 + 3]) || (y < H - 1 && out[(o + W) * 4 + 3]);
      if (near) { rim[o * 4] = rim[o * 4 + 1] = rim[o * 4 + 2] = 72; rim[o * 4 + 3] = 255; }
    }
  }
  return rim;
}

// ---- pictures -------------------------------------------------------------------------------

const pictures = new Map();       // key -> Promise<canvas>
function picture(app, id, look, top, bottom, W, H, frame = FRAME, crop = true, aspect = ASPECT) {
  const fam = familyOf(app, id);
  const coloured = fam === '' || fam === 'tf' || fam === null;     // (8-bit skins take the colours)
  const key = [look ? 1 : 0, id, coloured ? `${top}.${bottom}` : '', W, H, frame, crop ? 1 : 0, aspect].join('|');
  if (!pictures.has(key)) {
    const p = (async () => {
      const mdl = await modelOf(app, id, look);
      const tex = await texture(app, id, look, top, bottom);
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      c.getContext('2d').putImageData(new ImageData(drawModel(mdl, tex, W, H, { frame, crop, aspect }), W, H), 0, 0);
      return c;
    })();
    p.catch(() => pictures.delete(key));
    pictures.set(key, p);
  }
  return pictures.get(key);
}

/**
 * A canvas with the skin's picture, h menu pixels high at the menu's scale S, drawn one canvas
 * pixel per device pixel (crisp at any scale); painted as soon as the picture is ready.
 * opts.top / opts.bottom: the colours (default: the player's); opts.look: the model's pak; opts.frame:
 * the part of the model's height shown, from the top (default 0.7; the lobby's portraits: head and
 * shoulders, src/shell/lobby.js); opts.aspect: the picture's width : height (default 0.75); opts.crop
 * false: the figure's whole width, centred (default: its back kept, the gun's barrel cut off).
 */
export function skinIcon(app, id, { h = 12, S = 1, top = settings.topColor, bottom = settings.bottomColor, look = settings.look, frame = FRAME, aspect = ASPECT, crop = true } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const unit = Math.max(1, Math.round(snapScale(S) * dpr));       // device pixels per menu pixel
  const H = h * unit, W = Math.max(1, Math.round(h * aspect)) * unit;
  const el = document.createElement('canvas');
  el.width = W; el.height = H;
  el.className = 'skinpic';
  el.dataset.skin = id;
  el.style.width = W / dpr + 'px';
  el.style.height = H / dpr + 'px';
  picture(app, id, !!look, top, bottom, W, H, frame, crop, aspect).then((c) => {
    el.getContext('2d').drawImage(c, 0, 0);
    el.dataset.ready = '1';
  }, (e) => { el.dataset.failed = String(e && e.message || e); });
  return el;
}
