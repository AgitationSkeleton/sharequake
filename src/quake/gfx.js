// Quake's 2D art, decoded in the page for the shell (theme.js): gfx.wad (WAD2) lumps, .lmp pictures,
// the CONCHARS font and the game palette, drawn onto canvases. The shell's menus look like Quake's
// because they are drawn from the same pictures, in the same palette.

const dec = new TextDecoder('latin1');

/** WAD2 (gfx.wad): Map lower-case lump name -> { type, data: Uint8Array }. */
export function readWad2(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dec.decode(u8.subarray(0, 4)) !== 'WAD2') throw new Error('not a WAD2 file');
  const n = v.getInt32(4, true), dir = v.getInt32(8, true);
  const out = new Map();
  for (let i = 0; i < n; i++) {
    const p = dir + i * 32;
    const off = v.getInt32(p, true), size = v.getInt32(p + 8, true), type = u8[p + 12];
    const raw = u8.subarray(p + 16, p + 32);
    const name = dec.decode(raw.subarray(0, raw.indexOf(0) < 0 ? 16 : raw.indexOf(0))).toLowerCase();
    out.set(name, { type, data: u8.subarray(off, off + size) });
  }
  return out;
}

/** A .lmp picture (or a WAD2 'qpic' lump): { w, h, px } (palette indices, 255 = transparent). */
export function readPic(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const w = v.getInt32(0, true), h = v.getInt32(4, true);
  return { w, h, px: u8.subarray(8, 8 + w * h) };
}

/** Indexed pixels -> a canvas, in the given palette (768 bytes). Index 255 is see-through. */
export function toCanvas({ w, h, px }, pal, { transparent = 255 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const k = px[i];
    if (k === transparent) continue;
    img.data[i * 4] = pal[k * 3]; img.data[i * 4 + 1] = pal[k * 3 + 1]; img.data[i * 4 + 2] = pal[k * 3 + 2]; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * The console font: CONCHARS from gfx.wad, 128x128, 16x16 glyphs of 8x8; index 0 is transparent in it.
 * Characters 128-255 are the gold/brown "high" set Quake uses for menu values and headings.
 */
export class ConFont {
  constructor(conchars, pal) {
    // (gfx.wad's CONCHARS lump is raw 128x128, without a qpic header)
    const px = conchars.length === 128 * 128 ? conchars : conchars.subarray(conchars.length - 128 * 128);
    this.sheet = toCanvas({ w: 128, h: 128, px }, pal, { transparent: 0 });
    this.cache = new Map();
  }

  /** Text as a canvas, 8 px a character; gold: the high set (Quake's menu value colour). */
  text(s, { gold = false } = {}) {
    const key = (gold ? '1' : '0') + s;
    if (this.cache.has(key)) return this.cache.get(key);
    const c = document.createElement('canvas');
    c.width = Math.max(1, s.length * 8); c.height = 8;
    const g = c.getContext('2d');
    for (let i = 0; i < s.length; i++) {
      let ch = s.charCodeAt(i) & 255;
      if (gold && ch < 128 && ch !== 32) ch |= 128;
      g.drawImage(this.sheet, (ch & 15) * 8, (ch >> 4) * 8, 8, 8, i * 8, 0, 8, 8);
    }
    this.cache.set(key, c);
    return c;
  }
}
