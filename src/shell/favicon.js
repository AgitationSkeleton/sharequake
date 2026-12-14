// The page's icon, as ShareDoom's: the status-bar face looking straight ahead (FACE1).
//   - Before the shareware is downloaded: LibreQuake's face (icons/favicon.png, drawn at build time by
//     tools/gen_icons.py: no id art is ever in the repository or the builds).
//   - Once it is: Quake's own face, drawn at runtime out of the downloaded shareware pak, except while
//     LibreQuake is played without the shareware look (LibreQuake's face again).
// Scaled by whole numbers (nearest neighbour) so the pixels stay crisp.

import { sharewarePak, readPak } from '../content/loader.js';
import { settings, onSettings } from './settings.js';

let quake = null;                // { icon, touch } data URLs, once drawn
const built = {};                // the page's own links, to go back to

/** FACE1 out of a pak's gfx.wad, as a canvas (palette: the pak's gfx/palette.lmp). */
function faceOf(pak) {
  const files = readPak(pak);
  const wad = files.get('gfx.wad'), pal = files.get('gfx/palette.lmp');
  if (!wad || !pal) return null;
  const v = new DataView(wad.buffer, wad.byteOffset, wad.byteLength);
  const n = v.getInt32(4, true), dir = v.getInt32(8, true);
  for (let i = 0; i < n; i++) {
    const e = dir + i * 32;
    const name = String.fromCharCode(...wad.subarray(e + 16, e + 32)).replace(/\0.*$/, '').toUpperCase();
    if (name !== 'FACE1') continue;
    const at = v.getInt32(e, true), w = v.getInt32(at, true), h = v.getInt32(at + 4, true);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h);
    for (let p = 0; p < w * h; p++) {
      const k = wad[at + 8 + p];
      img.data.set(k === 255 ? [0, 0, 0, 0] : [pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2], 255], p * 4);
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  return null;
}

function scaled(face, size, bg) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (bg) {                                    // (tools/gen_icons.py's tile)
    const grad = g.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, 'rgb(128,92,52)');
    grad.addColorStop(1, 'rgb(58,38,20)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  const k = Math.max(1, Math.floor((size * (bg ? 0.8 : 1)) / Math.max(face.width, face.height)));
  g.imageSmoothingEnabled = false;
  g.drawImage(face, Math.floor((size - face.width * k) / 2), Math.floor((size - face.height * k) / 2), face.width * k, face.height * k);
  return c.toDataURL('image/png');
}

function link(rel) {
  let el = document.querySelector(`link[rel="${rel}"]`);
  if (!el) { el = document.createElement('link'); el.rel = rel; document.head.append(el); }
  if (!(rel in built)) built[rel] = el.getAttribute('href');
  return el;
}

function refresh(app) {
  const lq = app.game?.game === 'librequake' && !settings.look;
  const use = quake && !lq ? quake : null;
  const icon = link('icon'), touch = link('apple-touch-icon');
  icon.href = use ? use.icon : built.icon;
  touch.href = use ? use.touch : built['apple-touch-icon'];
  icon.dataset.face = use ? 'quake' : 'librequake';      // (tests)
}

/** After the title screen has started (it plays the shareware, so the pak is downloaded by then). */
export async function initFavicon(app) {
  const go = () => refresh(app);
  onSettings(go);
  new MutationObserver(go).observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
  try {
    const face = faceOf(await sharewarePak(app.index));
    if (face) quake = { icon: scaled(face, 48, false), touch: scaled(face, 180, true) };
  } catch { /* keep LibreQuake's */ }
  go();
}
