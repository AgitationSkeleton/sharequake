// The shell's look, drawn at runtime from a Quake pak (the shareware's by default; LibreQuake's with
// the shareware look off): CONCHARS for text, the gfx/*.lmp pictures for titles and plaques, the six
// menudot frames for the cursor, the box_* pieces for panels, misc/menu1-3.wav for sounds.
// Same interface as ShareDoom's theme.js, which menu.js draws through.

import { readPak } from '../content/pak.js';
import { readWad2, readPic, toCanvas, ConFont } from '../quake/gfx.js';

/** A Quake .wav (8- or 16-bit PCM, mono) -> { rate, samples: Float32Array } for sound.js. */
export function readWav(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 12, rate = 11025, bits = 8, ch = 1, data = null;
  while (p + 8 <= u8.length) {
    const id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]), len = v.getUint32(p + 4, true);
    if (id === 'fmt ') { ch = v.getUint16(p + 10, true); rate = v.getUint32(p + 12, true); bits = v.getUint16(p + 22, true); }
    if (id === 'data') { data = u8.subarray(p + 8, Math.min(u8.length, p + 8 + len)); break; }
    p += 8 + len + (len & 1);
  }
  if (!data) return null;
  const n = Math.floor(data.length / (bits / 8) / ch);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = bits === 16 ? v.getInt16(data.byteOffset - u8.byteOffset + i * 2 * ch, true) / 32768 : (data[i * ch] - 128) / 128;
  }
  return { rate, samples };
}

// Colour names menu.js uses -> how CONCHARS draws them
const TINTS = { gray: 'rgba(0,0,0,.45)', green: 'rgba(40,255,60,.55)', red: 'rgba(255,40,20,.5)' };

/**
 * A theme from a pak's bytes (ArrayBuffer). name: shown nowhere, for caching.
 */
export function buildTheme(name, pakBuf) {
  const pak = readPak(pakBuf);
  const pal = pak.get('gfx/palette.lmp');
  const wad = readWad2(pak.get('gfx.wad'));
  const font = new ConFont(wad.get('conchars').data, pal);
  const picCache = new Map(), textCache = new Map();

  const pic = (name) => {
    const key = name.toLowerCase().replace(/^gfx\//, '').replace(/\.lmp$/, '');
    if (!picCache.has(key)) {
      const lmp = pak.get(`gfx/${key}.lmp`);
      const w = !lmp && wad.get(key);
      picCache.set(key, lmp ? toCanvas(readPic(lmp), pal) : w && w.type === 0x42 ? toCanvas(readPic(w.data), pal) : null);
    }
    return picCache.get(key);
  };

  const tinted = (c, color) => {
    if (typeof color === 'string' && color[0] === '#') {
      // any colour (the player colours' names): the white text multiplied by it, its shading kept
      const out = document.createElement('canvas');
      out.width = c.width; out.height = c.height;
      const g = out.getContext('2d');
      g.drawImage(c, 0, 0);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(c, 0, 0);
      return out;
    }
    if (!TINTS[color]) return c;
    const out = document.createElement('canvas');
    out.width = c.width; out.height = c.height;
    const g = out.getContext('2d');
    g.drawImage(c, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = TINTS[color];
    g.fillRect(0, 0, c.width, c.height);
    return out;
  };

  const small = (s, opt = {}) => {
    const key = (opt.color || '') + '|' + s;
    if (!textCache.has(key)) {
      const gold = opt.color === 'gold' || opt.color === 'red';
      textCache.set(key, tinted(font.text(s, { gold }), opt.color));
    }
    return textCache.get(key);
  };

  // big text: CONCHARS doubled, as Quake draws titles it has no picture for
  const big = (s, opt = {}) => {
    const key = 'B' + (opt.color || '') + '|' + s;
    if (!textCache.has(key)) {
      const c = small(s, opt);
      const out = document.createElement('canvas');
      out.width = c.width * 2; out.height = c.height * 2;
      const g = out.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(c, 0, 0, out.width, out.height);
      textCache.set(key, out);
    }
    return textCache.get(key);
  };

  /** Quake's slider: CONCHARS 128, 129 x cells, 130, and the knob 131 at frac (0..1). */
  const slider = (cells, frac) => {
    const c = document.createElement('canvas');
    c.width = 8 * (cells + 2); c.height = 8;
    const g = c.getContext('2d');
    const ch = (code, x) => g.drawImage(font.sheet, (code & 15) * 8, (code >> 4) * 8, 8, 8, x, 0, 8, 8);
    ch(128, 0);
    for (let i = 0; i < cells; i++) ch(129, 8 + i * 8);
    ch(130, 8 + cells * 8);
    ch(131, Math.round(8 + (cells - 1) * 8 * Math.min(1, Math.max(0, frac))));
    return c;
  };

  // the panels' frame: Quake's text box (M_DrawTextBox's box_* pieces), as a CSS border-image
  // of 24x24 with an 8-pixel border
  const frameUrl = () => {
    const c = document.createElement('canvas');
    c.width = 24; c.height = 24;
    const g = c.getContext('2d');
    const put = (n, x, y, w = 8, h = 8) => { const p = pic(n); if (p) g.drawImage(p, 0, 0, Math.min(w, p.width), Math.min(h, p.height), x, y, w, h); };
    put('box_tl', 0, 0); put('box_tm', 8, 0); put('box_tr', 16, 0);
    put('box_ml', 0, 8); put('box_mm', 8, 8); put('box_mr', 16, 8);
    put('box_bl', 0, 16); put('box_bm', 8, 16); put('box_br', 16, 16);
    return `url(${c.toDataURL()})`;
  };

  // a player colour (0-13) as CSS: a bright shade from its palette row (rows 8 and up run dark to
  // light, the others light to dark: the brightest third of either), readable on the menus' dark
  const playerColour = (i) => {
    if (!pal || i < 0 || i > 13) return null;
    const row = Array.from({ length: 16 }, (_, k) => [pal[(i * 16 + k) * 3], pal[(i * 16 + k) * 3 + 1], pal[(i * 16 + k) * 3 + 2]]);
    row.sort((a, b) => (a[0] * 3 + a[1] * 6 + a[2]) - (b[0] * 3 + b[1] * 6 + b[2]));
    let [r, g, b] = row[12];
    const top = Math.max(r, g, b, 1), lift = Math.min(1.6, 255 / top);   // (as bright as it goes, same hue)
    [r, g, b] = [r, g, b].map((v) => Math.round(Math.min(255, v * lift)));
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  };

  const wav = (n) => { const d = pak.get(`sound/${n}`); return d ? readWav(d) : null; };
  const t = {
    name, pak, pal, font,
    big: { height: 16 }, small: { height: 8 },
    bigText: (s, opt) => big(s, opt),
    smallText: (s, opt) => small(s, opt),
    pic,
    playerColour,
    slider,
    logo: big('ShareQuake', { color: 'gold' }),
    skull: [1, 2, 3, 4, 5, 6].map((i) => pic(`menudot${i}`)).filter(Boolean),
    frame: frameUrl(),
    background: pic('box_mm')?.toDataURL() || '',
    sounds: {
      move: wav('misc/menu1.wav'),
      select: wav('misc/menu2.wav'),
      open: wav('misc/menu2.wav'),
      back: wav('misc/menu3.wav'),
      adjust: wav('misc/menu3.wav'),
    },
  };
  return t;
}

/**
 * Copy a cached canvas so it can be placed in the DOM more than once, scaled to whole DEVICE pixels:
 * with Windows display scaling (125%, 150%...) a CSS scale would give art pixels uneven widths.
 */
export function snapScale(scale) {
  const dpr = window.devicePixelRatio || 1;
  return Math.max(1, Math.round(scale * dpr)) / dpr;
}
export function clone(c, scale = 1) {
  const out = document.createElement('canvas');
  out.width = c.width;
  out.height = c.height;
  out.getContext('2d').drawImage(c, 0, 0);
  const s = snapScale(scale);
  out.style.width = c.width * s + 'px';
  out.style.height = c.height * s + 'px';
  return out;
}
