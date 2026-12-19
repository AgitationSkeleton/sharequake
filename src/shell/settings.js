// User settings: one validated JSON object in localStorage. Every field is checked on load, so a
// damaged or old record can never break the game. In a private window saving may fail; settings
// then last for the visit. (ShareDoom's settings.js, cut down to what Quake needs.)

import { bindable } from './keys.js';
import { CRT_PRESETS, CRT_LEVELS, CRT_CURVES, CRT_MASKS, CRT_GLOWS } from '../engine/crt.js';

const STORE = 'sharequake:settings';

/** Actions a player can bind: [id, label, Quake command, default 1st, 2nd, 3rd]. */
export const ACTIONS = [
  ['forward', 'Move forward', '+forward', 'KeyW', 'ArrowUp'],
  ['back', 'Move backward', '+back', 'KeyS', 'ArrowDown'],
  ['moveleft', 'Strafe left', '+moveleft', 'KeyA'],
  ['moveright', 'Strafe right', '+moveright', 'KeyD'],
  ['left', 'Turn left', '+left', 'ArrowLeft'],
  ['right', 'Turn right', '+right', 'ArrowRight'],
  ['attack', 'Fire', '+attack', 'Mouse0', 'ControlLeft'],
  ['jump', 'Jump / swim up', '+jump', 'Space', 'Mouse1'],
  ['movedown', 'Swim down', '+movedown', 'KeyC'],
  ['speed', 'Run (hold)', '+speed', 'ShiftLeft'],
  ['prevweapon', 'Previous weapon', 'impulse 12', 'KeyQ', 'WheelDown'],
  ['nextweapon', 'Next weapon', 'impulse 10', 'KeyE', 'WheelUp'],
  ['weapon1', 'Axe', 'impulse 1', 'Digit1'],
  ['weapon2', 'Shotgun', 'impulse 2', 'Digit2'],
  ['weapon3', 'Super shotgun', 'impulse 3', 'Digit3'],
  ['weapon4', 'Nailgun', 'impulse 4', 'Digit4'],
  ['weapon5', 'Super nailgun', 'impulse 5', 'Digit5'],
  ['weapon6', 'Grenade launcher', 'impulse 6', 'Digit6'],
  ['weapon7', 'Rocket launcher', 'impulse 7', 'Digit7'],
  ['weapon8', 'Thunderbolt', 'impulse 8', 'Digit8'],
  ['showscores', 'Scores', '+showscores', 'Tab'],
  ['say', 'Chat', 'messagemode', 'KeyT'],
  ['sayteam', 'Team chat', 'messagemode2', 'KeyY'],
  ['quicksave', 'Quick save', 'save quick', 'F6'],
  ['quickload', 'Quick load', 'load quick', 'F9'],
  // the gun on screen: unbound unless the player wants them
  ['viewhide', 'Hide viewmodel', 'r_drawviewmodel 0'],
  ['viewshow', 'Show viewmodel', 'r_drawviewmodel 1'],
  ['viewtoggle', 'Toggle viewmodel', 'toggle r_drawviewmodel'],
];
/** ACTIONS that mean nothing in Team Fortress (no saving in a match): the Quake screen only. */
export const QUAKE_ONLY = new Set(['quicksave', 'quickload']);

/**
 * Team Fortress's own actions: the aliases TF 2.9's qwprogs.dat stuffs into the client on joining
 * (TeamFortress_Alias; README.TXT "Command Summary"). Their keys take over the same keys of ACTIONS
 * while TF plays (config.js binds them last). Defaults: Team Fortress Classic's (tfc/gfx/shell/
 * kb_def.lst), else TF 2.9's own "Bind my keys for me!" layout (E R F V C Q X G Z) where TFC has
 * no key for it and the key is free; changing team has no command in TF (README: "Once players join
 * a team they cannot change to another team").
 */
export const TF_ACTIONS = [
  ['special', 'Special skill', 'special', 'Mouse1', 'Backslash'],      // TFC +attack2: MOUSE2, \
  ['reload', 'Reload', 'reload', 'KeyR'],                              // TFC +reload: r
  ['gren1', 'Grenade 1', '+gren1', 'KeyF'],            // TFC +gren1: f
  ['gren2', 'Grenade 2', '+gren2', 'KeyG'],            // TFC +gren2: g
  ['changeclass', 'Change class', 'changeclass', 'KeyB'],              // TFC changeclass: b
  ['saveme', 'Call for medic', 'saveme', 'KeyZ'],                      // TFC saveme: z
  ['discard', 'Discard ammo', 'discard', 'KeyX'],                      // TFC discard: x
  ['dropitems', 'Drop flag', 'dropitems', 'KeyC'],             // TFC dropitems: c
  ['flaginfo', 'Flag info', 'flaginfo', 'KeyI'],                       // TFC flaginfo: i (TF 2.9: q)
  ['det5', 'Detpack 5 s', '+det5', 'KeyM'],                     // TFC +det5: m
  ['det20', 'Detpack 20 s', '+det20'],
  ['det50', 'Detpack 50 s', '+det50'],
  ['detpipe', 'Det. pipebombs', 'detpipe', 'KeyV'],                // TF 2.9: v (TFC: special)
  ['feign', 'Feign death', 'feign', 'KeyH'],                           // TFC feign: h
  ['sfeign', 'Silent feign', 'sfeign', 'KeyJ'],                // TFC sfeign: j
  ['disguise', 'Disguise', 'disguise'],                                // (TFC: special)
  ['build', 'Build', 'build'],                                         // (TFC: special)
  ['autozoom', 'Sniper autozoom', 'autozoom'],
  ['autoscan', 'Scanner on/off', 'autoscan'],                          // (TF 2.9: x, TFC's discard)
  ['dropammo', 'Drop ammo', 'dropammo'],                               // (TF 2.9: c, TFC's dropitems)
  ['inv', 'Inventory', 'inv'],                                         // (TF 2.9: z, TFC's saveme)
  ['showclasses', 'Team classes', 'showclasses'],                      // (TF 2.9: g, TFC's gren2)
  ['maphelp', 'Map help', 'maphelp'],
];

/** Gamepad actions (standard mapping buttons, 'PadN'): as ShareDoom's PsyDoomX layout where it fits. */
export const PAD_ACTIONS = [
  ['attack', 'Fire', '+attack', 'Pad7'],
  ['jump', 'Jump / swim up', '+jump', 'Pad0', 'Pad6'],
  ['movedown', 'Swim down', '+movedown', 'Pad1'],
  ['prevweapon', 'Previous weapon', 'impulse 12', 'Pad4', 'Pad2'],
  ['nextweapon', 'Next weapon', 'impulse 10', 'Pad5', 'Pad3'],
  ['showscores', 'Scores', '+showscores', 'Pad8'],
];
export const PAD_START = 9;              // Start: always the menu, never bindable

/** Quake's player colours (0-13), named as Quake's own setup menu shows them. */
export const COLOURS = ['White', 'Brown', 'Light blue', 'Green', 'Red', 'Olive', 'Orange', 'Peach',
  'Purple', 'Magenta', 'Beige', 'Light green', 'Yellow', 'Blue'];

/**
 * The crosshairs: FTE's crosshair numbers (r_2d.c crosshair_pixels; 20 is ours, a simple + drawn the
 * same in every game, the default), and 1, the + of the game's own font (it differs between games).
 */
export const CROSSHAIR_STYLES = [[20, 'Simple +'], [1, 'Font +'], [3, 'Open +'], [14, 'Large +'], [2, 'Dotted +'],
  [4, 'X'], [5, 'Wide X'], [6, 'Diamond'], [7, 'Small diamond'], [8, 'Four dots'], [9, 'Three dots'], [16, 'Dot'],
  [10, 'Star'], [11, 'Large star'], [12, 'Horizontal line'], [13, 'Vertical line'], [15, 'Corner'], [17, 'Hook'],
  [18, 'Circle'], [19, 'Tripoint']];
/** The crosshair's colours: [id, name, crosshaircolor]. */
export const CROSSHAIR_COLOURS = [['white', 'White', '255 255 255'], ['red', 'Red', '255 48 48'], ['green', 'Green', '48 255 48'],
  ['yellow', 'Yellow', '255 255 48'], ['orange', 'Orange', '255 150 24'], ['cyan', 'Cyan', '48 255 255'],
  ['blue', 'Blue', '80 120 255'], ['magenta', 'Magenta', '255 48 255'], ['black', 'Black', '0 0 0']];
/** The settings' version: older records are migrated in validate(). */
const VERSION = 2;

export const DEFAULTS = Object.freeze({
  playerName: 'Player',
  topColor: 0,
  bottomColor: 0,
  skin: '',                  // '' = the game's default look; else a skin id (content/index.json skins)
  look: true,                // the shareware look over LibreQuake and QTest

  // controls
  mouseSensitivity: 5,       // 1..20 -> sensitivity 1.5..30 (x1.5)
  invertMouse: false,
  alwaysRun: true,
  bindings: null,            // { action: [code, code, code] }; null = ACTIONS' defaults
  tfBindings: null,          // TF_ACTIONS' keys (Team Fortress only); null = their defaults
  padBindings: null,
  padDeadzone: 4,            // 0..10 -> 0..30 %
  padTurn: 5,                // 1..10
  padLook: 5,
  // touch controls: ShareDoom's (Doom Classic for iOS) with a Jump button (src/input/touch.js)
  touchControls: 'auto',     // auto = on touch screens
  touchScheme: 1,            // 0 single thumbpad, 1 dual thumbpad, 2 direction wheel, 3 modern (ours)
  touchMoveSize: 128,        // stickMove 64..128
  touchTurnSize: 128,        // stickTurn 64..128
  touchOpacity: 10,          // the controls' opacity in tenths (1..10)
  tiltMove: 0,               // 0 off, 1..10 -> iOS 120..300
  tiltTurn: 0,               // 0 off, 1..10 -> iOS 1700..3500
  touchLook: 5,              // (the old single touch look speed: the two below start from it)
  touchLookH: 5,             // touch look speed across (swipes, Fire dragged, the turn stick), 1..10
  touchLookV: 5,             // touch look speed up and down, 1..10
  touchInvertX: false,       // touch look turned round across
  touchInvertY: false,       // touch look turned round up and down (was Invert mouse Y's)
  touchLookspring: 'off',    // touch: the view back to level: off, 'release' (on letting go), '1', '2' (seconds after)
  touchSpringSpeed: 5,       // how fast the lookspring levels the view, 1..10
  tfButtons: {},             // Team Fortress touch buttons: { id: { on, size, at: [x, y] } } (src/input/tftouch.js)
  touchButtons: {},          // the touch controls' own: { name: { on, size } } (TOUCH_BUTTONS; places: touchLayout)
  touchFireStick: 'off',     // a stick that aims and fires: off, 'extra', 'swap' (in the right stick's place, or Fire's)
  centerSticks: true,
  rampTurn: true,
  drawControls: true,
  touchLayout: null,         // { scheme, spots: { name: [x, y] } } from the layout editor

  // video: vanilla look, Quakespasm's smoothness
  fov: 90,                   // 70..130, widescreen-corrected like Quakespasm
  brightness: 5,             // 0..10 -> gamma 1.0..0.5
  smoothTextures: false,     // classic pixels (nearest) or smooth (linear) texture filtering
  videoQuality: 'auto',      // auto = light on a software renderer (src/engine/gpu.js), high, low
  showFps: false,
  crosshair: false,          // off by default; when on, its look (config.js):
  crosshairStyle: 20,        // CROSSHAIR_STYLES
  crosshairColor: 'white',   // CROSSHAIR_COLOURS
  crosshairAlpha: 10,        // opacity in tenths (1..10)
  crosshairSize: 2,          // 1 small, 2 normal, 3 large, 4 huge
  weaponFov: 0,              // the held weapon's field of view: 0 the view's, else 50..130
  weaponSide: 0,             // its position, -10..10 units each: right, up, forward
  weaponHeight: 0,
  weaponDepth: 0,
  weaponSize: 100,           // percent, 50..100, about where it is held (r_viewmodel_scale, cl_ents.c; bigger
                             // would back it into the eye: a lower Weapon FOV draws it bigger instead)
  damageFlash: true,         // the red flash when hurt (a player's request: some find it too much)
  viewSize: 100,             // 30..120 (100 = full view with the status bar, 110/120 less HUD)
  crtPreset: 'off',          // CRT filter (src/engine/crt.js): off, scan, crt, glow, custom; then its details
  crtScan: 'med', crtCurve: 'light', crtMask: 'aperture', crtGlow: 'low',

  // sound
  sfxVolume: 7,              // 0..10
  musicVolume: 6,
  uiSounds: true,
  lqMusic: true,             // LibreQuake's music in the Quake shareware (it has none of its own here)
  randomMusic: true,         // maps with no music of their own: LibreQuake's level music at random (main.js)

  // splitscreen: the device of each seat: 'kbm', 'padN' or 'touch' (touch screens: src/input/touchseats.js)
  seats: ['kbm', 'pad0', 'pad1', 'pad2'],
  splitOrient: 'auto',       // two players on one touch screen: 'auto' (the screen's way: upright, stacked), 'portrait' (stacked), 'landscape' (side by side)
  splitLayout: 'facing',     // two players on one touch screen: 'facing' (player 2 turned round, at the far end) or 'same'

  // last choices
  lastGame: null,            // { game, map, skill } of the last single-player start
  skirmish: null,            // the skirmish screen's last settings
});

const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const str = (v, max, d) => (typeof v === 'string' && v.length <= max ? v : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);

function binds(raw, table) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [id] of table) {
    const b = raw[id];
    if (Array.isArray(b)) out[id] = [0, 1, 2].map((i) => (typeof b[i] === 'string' && (b[i] === '' || bindable(b[i])) ? b[i] : ''));
  }
  return out;
}

export function validate(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  // (version 1, unnumbered, had the crosshair on by default: the new default, off, for everyone once)
  const old = !(Number.isInteger(r.version) && r.version >= 2);
  return {
    version: VERSION,
    playerName: str(r.playerName, 15, d.playerName).replace(/[^\x20-\x7e]/g, '') || d.playerName,
    topColor: int(r.topColor, 0, 13, d.topColor),
    bottomColor: int(r.bottomColor, 0, 13, d.bottomColor),
    skin: str(r.skin, 32, d.skin),
    look: bool(r.look, d.look),
    lqMusic: bool(r.lqMusic, d.lqMusic),
    randomMusic: bool(r.randomMusic, d.randomMusic),
    mouseSensitivity: int(r.mouseSensitivity, 1, 20, d.mouseSensitivity),
    invertMouse: bool(r.invertMouse, d.invertMouse),
    alwaysRun: bool(r.alwaysRun, d.alwaysRun),
    bindings: binds(r.bindings, ACTIONS),
    tfBindings: binds(r.tfBindings, TF_ACTIONS),
    padBindings: binds(r.padBindings, PAD_ACTIONS),
    padDeadzone: int(r.padDeadzone, 0, 10, d.padDeadzone),
    padTurn: int(r.padTurn, 1, 10, d.padTurn),
    padLook: int(r.padLook, 1, 10, d.padLook),
    touchControls: ['auto', 'on', 'off'].includes(r.touchControls) ? r.touchControls : d.touchControls,
    touchScheme: int(r.touchScheme, 0, 3, d.touchScheme),
    touchMoveSize: int(r.touchMoveSize, 64, 128, d.touchMoveSize),
    touchTurnSize: int(r.touchTurnSize, 64, 128, d.touchTurnSize),
    touchOpacity: int(r.touchOpacity, 1, 10, d.touchOpacity),
    // (iOS let only one of these be on; here they are independent, so changing one never resets the other)
    tiltMove: int(r.tiltMove, 0, 10, 0),
    tiltTurn: int(r.tiltTurn, 0, 10, 0),
    touchLook: int(r.touchLook, 1, 10, d.touchLook),
    touchLookH: int(r.touchLookH, 1, 10, int(r.touchLook, 1, 10, d.touchLookH)),
    touchLookV: int(r.touchLookV, 1, 10, int(r.touchLook, 1, 10, d.touchLookV)),
    touchInvertX: bool(r.touchInvertX, false),
    touchInvertY: bool(r.touchInvertY, bool(r.invertMouse, false)),
    touchLookspring: ['off', 'release', '1', '2'].includes(r.touchLookspring) ? r.touchLookspring : d.touchLookspring,
    touchSpringSpeed: int(r.touchSpringSpeed, 1, 10, d.touchSpringSpeed),
    centerSticks: bool(r.centerSticks, d.centerSticks),
    rampTurn: bool(r.rampTurn, d.rampTurn),
    drawControls: bool(r.drawControls, d.drawControls),
    touchLayout: cleanLayout(r.touchLayout),
    tfButtons: cleanTfButtons(r.tfButtons),
    touchButtons: cleanTouchButtons(r.touchButtons),
    touchFireStick: oneOf(r.touchFireStick, ['off', 'extra', 'swap'], d.touchFireStick),
    fov: int(r.fov, 70, 130, d.fov),
    brightness: int(r.brightness, 0, 10, d.brightness),
    smoothTextures: bool(r.smoothTextures, d.smoothTextures),
    videoQuality: oneOf(r.videoQuality, ['auto', 'high', 'low'], d.videoQuality),
    showFps: bool(r.showFps, d.showFps),
    crosshair: old ? d.crosshair : bool(r.crosshair, d.crosshair),
    crosshairStyle: oneOf(r.crosshairStyle, CROSSHAIR_STYLES.map(([id]) => id), d.crosshairStyle),
    crosshairColor: oneOf(r.crosshairColor, CROSSHAIR_COLOURS.map(([id]) => id), d.crosshairColor),
    crosshairAlpha: int(r.crosshairAlpha, 1, 10, d.crosshairAlpha),
    crosshairSize: int(r.crosshairSize, 1, 4, d.crosshairSize),
    weaponFov: r.weaponFov === 0 ? 0 : int(r.weaponFov, 50, 130, d.weaponFov),
    weaponSide: int(r.weaponSide, -10, 10, d.weaponSide),
    weaponHeight: int(r.weaponHeight, -10, 10, d.weaponHeight),
    weaponDepth: int(r.weaponDepth, -10, 10, d.weaponDepth),
    weaponSize: int(r.weaponSize, 50, 100, d.weaponSize),
    damageFlash: bool(r.damageFlash, d.damageFlash),
    viewSize: [30, 40, 50, 60, 70, 80, 90, 100, 110, 120].includes(r.viewSize) ? r.viewSize : d.viewSize,
    crtPreset: oneOf(r.crtPreset, [...CRT_PRESETS.map(([id]) => id), 'custom'], d.crtPreset),
    crtScan: oneOf(r.crtScan, CRT_LEVELS.map(([id]) => id), d.crtScan),
    crtCurve: oneOf(r.crtCurve, CRT_CURVES.map(([id]) => id), d.crtCurve),
    crtMask: oneOf(r.crtMask, CRT_MASKS.map(([id]) => id), d.crtMask),
    crtGlow: oneOf(r.crtGlow, CRT_GLOWS.map(([id]) => id), d.crtGlow),
    sfxVolume: int(r.sfxVolume, 0, 10, d.sfxVolume),
    musicVolume: int(r.musicVolume, 0, 10, d.musicVolume),
    uiSounds: bool(r.uiSounds, d.uiSounds),
    seats: Array.isArray(r.seats) && r.seats.length === 4 && r.seats.every((s) => /^(kbm|pad[0-3]|touch|none)$/.test(s)) ? r.seats.slice() : d.seats.slice(),
    splitLayout: oneOf(r.splitLayout, ['facing', 'same'], d.splitLayout),
    splitOrient: oneOf(r.splitOrient, ['auto', 'portrait', 'landscape'], d.splitOrient),
    lastGame: r.lastGame && typeof r.lastGame === 'object' ? { game: str(r.lastGame.game, 20, ''), map: str(r.lastGame.map, 32, ''), skill: int(r.lastGame.skill, 0, 3, 1) } : null,
    skirmish: r.skirmish && typeof r.skirmish === 'object' ? r.skirmish : null,
  };
}

const LAYOUT_SPOTS = ['forwardStick', 'sideStick', 'turnStick', 'turnRotor', 'fire', 'jump', 'menu', 'map', 'weaponSelect',
  'moveStick', 'next', 'fireStick'];
/** The touch controls each shown or hidden and sized (Touch buttons): [name, label]. Menu always shows. */
export const TOUCH_BUTTONS = [['fire', 'Fire'], ['jump', 'Jump'], ['next', 'Next weapon'], ['map', 'Scoreboard'],
  ['weaponSelect', 'Weapon picker'], ['fireStick', 'Fire stick']];
/** settings.touchButtons, checked: known names; on a boolean, size 0.5..2. */
function cleanTouchButtons(t) {
  const out = {};
  if (!t || typeof t !== 'object') return out;
  for (const [id] of TOUCH_BUTTONS) {
    const v = t[id];
    if (!v || typeof v !== 'object') continue;
    const o = {};
    if (typeof v.on === 'boolean') o.on = v.on;
    if (Number.isFinite(+v.size)) o.size = Math.min(2, Math.max(0.5, +v.size));
    if (Object.keys(o).length) out[id] = o;
  }
  return out;
}
/** settings.tfButtons, checked: known ids only; on a boolean, size 0.5..2, at a point on the 480x320 controls. */
function cleanTfButtons(t) {
  const out = {};
  if (!t || typeof t !== 'object') return out;
  for (const id of ['reload', 'gren1', 'gren2', 'saveme', 'class', 'special', 'disguise', 'feign', 'build', 'det5', 'detpipe', 'discard']) {
    const v = t[id];
    if (!v || typeof v !== 'object') continue;
    const o = {};
    if (typeof v.on === 'boolean') o.on = v.on;
    if (Number.isFinite(+v.size)) o.size = Math.min(2, Math.max(0.5, +v.size));
    if (Array.isArray(v.at) && v.at.length === 2 && v.at.every((n) => Number.isFinite(+n))) o.at = [Math.min(480, Math.max(0, +v.at[0])), Math.min(320, Math.max(0, +v.at[1]))];
    if (Object.keys(o).length) out[id] = o;
  }
  return out;
}

function cleanLayout(l) {
  if (!l || typeof l !== 'object' || ![0, 1, 2, 3].includes(l.scheme) || typeof l.spots !== 'object') return null;
  const spots = {};
  for (const k of LAYOUT_SPOTS) {
    const p = l.spots[k];
    if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) {
      spots[k] = [Math.min(480, Math.max(0, p[0])), Math.min(320, Math.max(0, p[1]))];
    }
  }
  return { scheme: l.scheme, spots };
}

function load() {
  try { return validate(JSON.parse(localStorage.getItem(STORE) || 'null')); } catch { return validate(null); }
}

/** The live settings object (mutated in place by update(), so imports stay current). */
export const settings = load();
const listeners = new Set();
export const onSettings = (f) => { listeners.add(f); return () => listeners.delete(f); };

export function update(patch) {
  Object.assign(settings, validate({ ...settings, ...patch }));
  try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* private window: this visit only */ }
  for (const f of listeners) f(settings, patch);
}

/** A binding table with the defaults filled in. */
export function bindingsOf(table, saved) {
  const out = {};
  for (const [id, , , ...def] of table) out[id] = saved?.[id] || [def[0] || '', def[1] || '', def[2] || ''];
  return out;
}
