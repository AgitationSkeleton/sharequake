// Options > Video > CRT filter (ShareDoom's): the menu rows, and keeping the running engine in step
// (src/engine/crt.js draws it inside the engine's WebGL context, in game and on the title screen).
// The filter is only drawn: touch areas, the canvas size and input stay as they are. (FTE always
// draws with WebGL, so there is no CSS stand-in as ShareDoom has for SDL's software renderer.)

import { settings, onSettings, update } from './settings.js';
import { crtConfig, CRT_PRESETS, CRT_PRESET_VALUES, CRT_LEVELS, CRT_CURVES, CRT_MASKS, CRT_GLOWS } from '../engine/crt.js';

export function initCrt(app) {
  let last = null, lastEng = null;
  const crt = {};
  crt.apply = () => {
    let cfg = crtConfig(settings);
    // touch splitscreen's Facing layout (src/input/touchseats.js): the same pass turns player 2's
    // view round, with or without the filter
    const facing = app.touchSeats?.facing ? 2 : 0;
    if (facing) cfg = { ...(cfg || { scan: 0, curve: null, mask: 0, glow: 0 }), facing, orient: app.touchSeats.orient || 'auto' };
    const eng = app.engine;
    // (any setting change comes here: only a change to the filter reaches the engine)
    const key = JSON.stringify(cfg);
    if (key === last && eng === lastEng) return;
    last = key; lastEng = eng;
    if (eng?.running) eng.setCrt(cfg);
  };
  /** A new engine: the filter as set. */
  crt.started = () => crt.apply();
  onSettings(() => crt.apply());
  return crt;
}

/** The Video screen's rows. */
export function crtItems() {
  const items = [{ type: 'dropdown', label: 'CRT filter',
    options: settings.crtPreset === 'custom' ? [...CRT_PRESETS, ['custom', 'Custom']] : CRT_PRESETS,
    get: () => settings.crtPreset, set: (v) => update({ crtPreset: v, ...(CRT_PRESET_VALUES[v] || {}) }) }];
  if (settings.crtPreset === 'off') return items;
  // a changed detail: the preset it now matches, or Custom
  const detail = (label, options, key) => ({ type: 'choice', label, options, get: () => settings[key],
    set: (v) => {
      const next = { ...settings, [key]: v };
      const match = Object.entries(CRT_PRESET_VALUES).find(([, p]) => Object.entries(p).every(([k, x]) => next[k] === x));
      update({ [key]: v, crtPreset: match ? match[0] : 'custom' });
    } });
  items.push(detail('Scanlines', CRT_LEVELS, 'crtScan'), detail('Curvature', CRT_CURVES, 'crtCurve'),
    detail('Mask', CRT_MASKS, 'crtMask'), detail('Glow', CRT_GLOWS, 'crtGlow'));
  return items;
}
