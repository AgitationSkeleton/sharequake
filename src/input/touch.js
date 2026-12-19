// In-game touch controls: ShareDoom's (src/input/touch.js there), which match id Software's Doom
// Classic for iOS (DOOM-IOS2: hud.c, iphone_loop.c, iphone_async.cpp), with a Jump button added
// for Quake. The output goes to the engine as a virtual gamepad (virtualpad.js): the sticks to its
// axes, fire, jump and scores to its buttons, weapon picks to impulse commands. Quake has no
// automap and no use key: the Map button shows the scores, and there is no tap-to-use.
//
// (ShareDoom's notes:)
// Same layout (a 480x320 virtual screen: positions scale per axis, sizes by
// the smaller ratio), same three schemes, same stick maths (centre on touch,
// edge clamping, dead band, ramped turning), same touch ownership rules, fire
// that works under a held finger, tap-to-use in the upper middle, auto-use,
// the weapon picker on the status bar's middle, automap drag and pinch, and
// the death / intermission taps. The drawings are our own simple shapes: the
// iOS button pictures are not part of the GPL code.
//
// Scheme 3, "Modern", is ours (as ShareDoom's) and not in iOS: for players used to today's mobile
// shooters. A move stick that appears where the left thumb lands (and follows it past its edge),
// swipe-to-look on the right half (the finger's motion turns the view directly, through the
// engine's sharequake_touch_look: no stick, no ramp), a fire button that looks as it is dragged,
// a held jump button and a next-weapon button. See modern().
//
// Touch splitscreen (src/input/touchseats.js): one TouchControls per touch seat, each a whole set
// of controls on its own layer over its seat's part of the screen (turned round for the Facing
// layout), driving its own virtual pad, which config.js pins to that seat; weapon picks go to the
// seat (FTE's p2 impulse ...) and swipe look to its view (sharequake_seat_touch_look).

const VW = 480, VH = 320;
const BOTTOM = VH - 44;                 // above the status bar
const TURBO = 0x32;                     // iOS TURBOTHRESHOLD
const DEADBAND = 0.05;                  // stickDeadBand
const TILT_DEADBAND = 0.08;             // tiltDeadBand
const TURN_DEADBAND = 0.02;             // the turn stick's own (iOS: none)
const RAMP_SCALE = 0.01 * Math.pow(1.047, 100) / (Math.pow(1.047, 100) - 1);   // ramp top as iOS's
const TILT_AVERAGES = 3;                // tiltAverages
const MODERN_DEADBAND = 0.08;           // the floating stick's, of its radius
const SWIPE_DEGREES = 180;              // a swipe across the whole width turns this far at Look speed 5
const PITCH_DEADBAND = 0.12;            // the turn stick's y axis (looking up and down): wider, so turning does not tilt the view
const STICK_TURN_RATE = 45;            // degrees a second the turn stick turns at full tilt, Look speed across 5 (measured: touch.py)
const PITCH_SPEED = 120;                // degrees a second the turn stick looks up or down at full tilt, at Look speed 5
const FIRESTICK_TURN = 160;             // degrees a second the fire stick turns at full tilt, at Look speed across 5
const FIRESTICK_PITCH = 100;            // ... and looks up or down, at Look speed up/down 5
const FIRESTICK_DEADBAND = 0.1;         // of its radius: a thumb that just lands fires without turning
const HIDEABLE = new Set(['fire', 'jump', 'next', 'map', 'weaponSelect']);   // (Touch buttons; Menu always shows)
const GS_LEVEL = 0, GS_FINALE = 2;
const PST_DEAD = 1;

import { virtualPad, BUTTON } from './virtualpad.js';
import { TfTouch } from './tftouch.js';

// The weapon picker: each weapon's view model drawn as you hold it (src/shell/weaponpic.js, from the
// game's own paks), in ShareDoom's grid. The player's stats come from the engine (sharequake_stat).
const STAT_HEALTH = 0, STAT_SHELLS = 6, STAT_NAILS = 7, STAT_ROCKETS = 8, STAT_CELLS = 9, STAT_ITEMS = 15;
// Quake's (and LibreQuake's): [name, view model, impulse, item bit (STAT_ITEMS), ammo stat, ammo needed]
const QUAKE_WEAPONS = [
  ['axe', 'progs/v_axe.mdl', 1, 4096, -1, 0], ['shotgun', 'progs/v_shot.mdl', 2, 1, STAT_SHELLS, 1],
  ['super shotgun', 'progs/v_shot2.mdl', 3, 2, STAT_SHELLS, 2], ['nailgun', 'progs/v_nail.mdl', 4, 4, STAT_NAILS, 1],
  ['super nailgun', 'progs/v_nail2.mdl', 5, 8, STAT_NAILS, 2], ['grenades', 'progs/v_rock.mdl', 6, 16, STAT_ROCKETS, 1],
  ['rockets', 'progs/v_rock2.mdl', 7, 32, STAT_ROCKETS, 1], ['thunderbolt', 'progs/v_light.mdl', 8, 64, STAT_CELLS, 1],
];
// Team Fortress's (2.8 / 2.9 QuakeWorld progs: W_SetCurrentAmmo's models, W_ChangeWeapon's impulses,
// TeamFortress_SetEquipment's weapons per class): [name, view model, impulse, ammo stat, ammo needed]
const TF_WEAPONS = {
  axe: ['axe', 'progs/v_axe.mdl', 1, -1, 0], knife: ['knife', 'progs/v_knife.mdl', 1, -1, 0],
  spanner: ['spanner', 'progs/v_span.mdl', 1, -1, 0], medikit: ['medikit', 'progs/v_medi.mdl', 176, -1, 0],
  shotgun: ['shotgun', 'progs/v_shot.mdl', 2, STAT_SHELLS, 1], sshotgun: ['super shotgun', 'progs/v_shot2.mdl', 3, STAT_SHELLS, 2],
  nailgun: ['nailgun', 'progs/v_nail.mdl', 4, STAT_NAILS, 1], snailgun: ['super nailgun', 'progs/v_nail2.mdl', 5, STAT_NAILS, 2],
  sniper: ['sniper rifle', 'progs/v_srifle.mdl', 2, STAT_SHELLS, 1], auto: ['auto rifle', 'progs/v_srifle.mdl', 3, STAT_SHELLS, 1],
  rockets: ['rockets', 'progs/v_rock2.mdl', 7, STAT_ROCKETS, 1], grenades: ['grenades', 'progs/v_rock.mdl', 6, STAT_ROCKETS, 1],
  pipebombs: ['pipebombs', 'progs/v_rock.mdl', 7, STAT_ROCKETS, 1], cannon: ['assault cannon', 'progs/v_asscan.mdl', 7, STAT_SHELLS, 1],
  flamer: ['flamethrower', 'progs/v_rock.mdl', 6, STAT_CELLS, 1], incendiary: ['incendiary', 'progs/v_rock2.mdl', 7, STAT_ROCKETS, 1],
  tranq: ['tranquiliser', 'progs/v_shot.mdl', 2, -1, 0], railgun: ['railgun', 'progs/v_rail.mdl', 2, -1, 0],
};
const TF_CLASSES = {
  scout: ['axe', 'shotgun', 'nailgun'], sniper: ['axe', 'sniper', 'auto', 'nailgun'],
  soldier: ['axe', 'shotgun', 'sshotgun', 'rockets'], demoman: ['axe', 'shotgun', 'grenades', 'pipebombs'],
  medic: ['medikit', 'shotgun', 'sshotgun', 'snailgun'], hwguy: ['axe', 'shotgun', 'sshotgun', 'cannon'],
  pyro: ['axe', 'shotgun', 'flamer', 'incendiary'], spy: ['knife', 'tranq', 'sshotgun', 'nailgun'],
  engineer: ['spanner', 'railgun', 'sshotgun'], civilian: ['axe'],
};
// the class TF's skin stuffcmd names (TeamFortress_GetSkin; 'base': civilian), and the view models
// only one class holds (a map's own class skins, sk_t1_scout..., name no class)
const TF_SKINS = { tf_scout: 'scout', tf_snipe: 'sniper', tf_sold: 'soldier', tf_demo: 'demoman', tf_medic: 'medic',
  tf_hwguy: 'hwguy', tf_pyro: 'pyro', tf_spy: 'spy', tf_eng: 'engineer', base: 'civilian' };
const TF_MODEL_CLASS = { 'progs/v_srifle.mdl': 'sniper', 'progs/v_asscan.mdl': 'hwguy', 'progs/v_medi.mdl': 'medic',
  'progs/v_bio.mdl': 'medic', 'progs/v_span.mdl': 'engineer', 'progs/v_rail.mdl': 'engineer',
  'progs/v_knife.mdl': 'spy', 'progs/v_knife2.mdl': 'spy' };
const SPY_MODELS = new Set(['progs/v_knife.mdl', 'progs/v_knife2.mdl', 'progs/v_shot.mdl', 'progs/v_shot2.mdl', 'progs/v_nail.mdl']);

/**
 * ShareDoom's engine calls, done the Quake way (the virtual pad and console commands). status()
 * reports a level in play: Quake respawns and leaves intermissions with Fire, which works anywhere.
 */
class QuakeTouchEngine {
  /** pad: the virtual pad (virtualpad.js); seat: a splitscreen seat (0..3) or null (one player). */
  constructor(command, look, pad = virtualPad, seat = null, info = {}) {
    this.command = command; this.look = look; this.running = true; this.turnKick = 0;
    this.pad = pad;
    this.seat = seat;
    this.info = info;                // { stat(seat, n), seatText(seat, which), game() }: the touch hooks
    this.prefix = seat === null ? '' : `p${seat + 1} `;                // (FTE: a command for that seat)
  }
  status() { return new Array(32).fill(0); }

  /**
   * The weapons the picker shows, for this game and player: [{ name, model, impulse, owned, empty }].
   * Quake: all eight, owned as STAT_ITEMS says (all of them with an engine that cannot tell);
   * Team Fortress: the player's class's.
   */
  weapons() {
    const seat = this.seat ?? 0;
    const stat = (n) => this.info.stat?.(seat, n) ?? null;
    const ammo = (k, need) => k >= 0 && stat(k) !== null && stat(k) < need;
    if (this.info.game?.()?.game === 'tf') {
      return (TF_CLASSES[this.tfClass()] || TF_CLASSES.civilian).map((k) => {
        const [name, model, impulse, a, need] = TF_WEAPONS[k];
        return { name, model, impulse, owned: true, empty: ammo(a, need) };
      });
    }
    const items = stat(STAT_ITEMS);
    return QUAKE_WEAPONS.map(([name, model, impulse, bit, a, need]) => {
      const owned = items === null || !!(items & bit);
      return { name, model, impulse, owned, empty: owned && ammo(a, need) };
    });
  }

  /**
   * The player's Team Fortress class: from the skin TF gives them (its stuffcmd "skin tf_..."), else
   * from a view model only one class holds. A spy in disguise wears another class's skin: once a
   * spy (its skin, or the knife in hand), still a spy while holding a spy's weapons, until death.
   */
  tfClass() {
    const seat = this.seat ?? 0;
    const text = (w) => (this.info.seatText?.(seat, w) || '').toLowerCase();
    const skin = text(0), vm = text(1);
    let cls = TF_SKINS[skin] || TF_MODEL_CLASS[vm] || null;
    const health = this.info.stat?.(seat, STAT_HEALTH);
    if (health !== null && health !== undefined && health <= 0) this.spy = false;
    if (cls === 'spy' || TF_MODEL_CLASS[vm] === 'spy') this.spy = true;
    else if (this.spy && vm && !SPY_MODELS.has(vm)) this.spy = false;     // (holding what no spy holds)
    if (this.spy) cls = 'spy';
    if (cls) this.lastClass = cls;
    return cls || this.lastClass || 'civilian';
  }

  touchActive(on) { if (on) this.pad.start(); else this.pad.stop(); }
  touchPress(what, arg) {
    if (what === 2) this.command(`${this.prefix}impulse ${arg}`);    // a weapon from the picker (its impulse)
    else if (what === 3) this.pad.tap(BUTTON.fire);                   // (an intermission tap)
    else if (what === 4) this.command(`${this.prefix}impulse 10`);    // next weapon
  }
  /** forward, side: Doom move units (TURBO = full); turn: Doom angleturn a tic (1500 = full). */
  touchAxes(forward, side, turn, fire) {
    const kick = this.turnKick;
    this.turnKick = 0;
    this.pad.axes(side / TURBO, -forward / TURBO, -(turn + kick) / 1500, 0);
    this.pad.button(BUTTON.fire, !!fire);
  }
  touchJump(on) { this.pad.button(BUTTON.jump, on); }
  touchAddTurn(t) { this.turnKick += t; }                             // the direction wheel
  /** Swipe look (the Modern layout): degrees straight onto the view; yaw + right, pitch + down. */
  touchAddLook(yaw, pitch) { this.look?.(yaw, pitch); }
  automap() { this.scores = !this.scores; this.pad.button(BUTTON.scores, this.scores); }   // (the Map button: scores)
  automapTouch() {}
}

/** Control positions for a scheme, as iOS HudSetForScheme: centre x, y and size. */
export function schemeLayout(scheme, wide) {
  const S = wide ? 64 : 128, H = S / 2;
  const L = {
    weaponSelect: [240, 284, 64],      // (the status bar face: a generous target to open the picker)
  };
  // (Quake: a Jump button beside Fire in every scheme)
  if (scheme === 1) {          // dual stick
    Object.assign(L, {
      forwardStick: [H, BOTTOM - H, S], sideStick: [H, BOTTOM - H, S],
      turnStick: [VW - H, BOTTOM - H, S], fire: [VW - 40, 40, 80], jump: [VW - 112, 32, 56],
      menu: [48 + 24, 24, 48], map: [24, 24, 48],
    });
  } else if (scheme === 2) {   // rotor
    Object.assign(L, {
      forwardStick: [H, BOTTOM - H, S], sideStick: [H, BOTTOM - H, S],
      turnRotor: [VW - H, BOTTOM - H, S], fire: [VW - 40, 40, 80], jump: [VW - 112, 32, 56],
      menu: [48 + 24, 24, 48], map: [24, 24, 48],
    });
  } else if (scheme === 3) {   // Modern (ours, not in iOS): floating move stick, swipe look
    Object.assign(L, {
      moveStick: [88, BOTTOM - 80, S],   // where the floating stick rests when no thumb is down
      fire: [VW - 72, BOTTOM - 84, 88], jump: [VW - 32, BOTTOM - 168, 48], next: [VW - 160, BOTTOM - 36, 48],
      menu: [48 + 24, 24, 48], map: [24, 24, 48],
    });
  } else {                     // 0: single stick, turn on its x axis
    Object.assign(L, {
      forwardStick: [H, BOTTOM - H, S], turnStick: [H, BOTTOM - H, S],
      fire: [VW - 40, BOTTOM - H, 80], jump: [VW - 40, BOTTOM - H - 76, 56], menu: [VW - 24, 24, 48], map: [24, 24, 48],
    });
  }
  return L;
}

const DEAD = -1;

export class TouchControls {
  /**
   * @param {HTMLElement} host   the game area
   * @param {object} hooks { settings(), command(text), pic(name), smallText(s, opt), onMenu(), sound(name),
   *                         saveLayout(layout) }
   * @param {object} [seat] touch splitscreen (touchseats.js): { seat (0..3), pad (its virtual pad),
   *                         view() -> { x, y, w, h, turned }: its part of the host, in fractions }
   */
  constructor(host, hooks, seat = null) {
    this.host = host;
    this.seat = seat ? seat.seat : null;
    this.view = seat?.view;
    this.eng = new QuakeTouchEngine((t) => hooks.command(t), (y, p) => hooks.look?.(y, p), seat?.pad, this.seat, hooks);
    this.hooks = { ...hooks, engine: () => this.eng };
    this.canvas = document.createElement('canvas');
    this.canvas.className = this.seat === null ? 'touch-layer' : 'touch-layer touch-seat';
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.touches = new Map();        // pointerId -> touch
    this.huds = {};
    this.active = false;             // touch controls in use for this game
    this.running = false;
    this.weaponSelect = false;
    this.tilt = 0;
    this.tiltHistory = [];
    this.automap = { prev: null, pinch: null };
    this.sprites = new Map();
    this.editing = null;

    const opt = { passive: false };
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e), opt);
    c.addEventListener('pointermove', (e) => this.move(e), opt);
    c.addEventListener('pointerup', (e) => this.up(e), opt);
    c.addEventListener('pointercancel', (e) => this.up(e), opt);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    this.frame = this.frame.bind(this);
    if (this.seat !== null) return;               // (a seat's controls: on for the whole game, no tilt: the device is shared)
    window.addEventListener('devicemotion', (e) => this.motion(e));
    // The layer ignores pointers until touch controls are on, so the first touch
    // is seen here, on the game area.
    host.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || this.active || !this.running) return;
      this.sawTouch = true;
      if (this.wanted()) this.setActive(true);
    }, { capture: true });
  }

  // ---- lifecycle -----------------------------------------------------------

  /** A game started. Touch controls run if the device or the setting asks. */
  start() {
    this.running = true;
    this.weaponSelect = false;
    this.touches.clear();
    this.sprites.clear();
    this.layout(true);
    this.setActive(this.wanted());
    this.loop();
  }

  stop() {
    this.running = false;
    this.setActive(false);
    this.clear();
  }

  wanted() {
    if (this.seat !== null) return true;          // (its player chose Touch)
    const mode = this.hooks.settings().touchControls;
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return this.sawTouch || matchMedia('(pointer: coarse)').matches;
  }

  setActive(on) {
    this.active = on;
    if (this.seat === null) document.body.classList.toggle('touch-active', on && this.running);
    else this.canvas.classList.toggle('on', on && this.running);
    const eng = this.hooks.engine();
    if (eng) {
      eng.touchActive(on);
      eng.touchPress(5, this.hooks.settings().autoUse ? 1 : 0);
      if (!on) eng.touchAxes(0, 0, 0, 0);
    }
    if (!on) this.clear();
  }

  clear() { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  // ---- geometry ------------------------------------------------------------

  layout(force) {
    if (this.seat !== null) this.place();
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!force && r.width === this.w && r.height === this.h && this.dpr === dpr && this.layoutKey === this.key()) return;
    this.w = r.width; this.h = r.height; this.dpr = dpr; this.layoutKey = this.key();
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = this.hooks.settings();
    // iOS uses the small sticks when the display is at least 1024 wide (iPad).
    const base = fireStickLayout(schemeLayout(s.touchScheme, r.width >= 1024), s);
    const custom = s.touchLayout && s.touchLayout.scheme === s.touchScheme ? s.touchLayout.spots : {};
    const own = s.touchButtons || {};
    this.huds = {};
    for (const [name, [cx, cy, size]] of Object.entries(base)) {
      if (HIDEABLE.has(name) && own[name]?.on === false && !this.editing) continue;     // (Touch buttons: hidden)
      const [x, y] = custom[name] || [cx, cy];
      this.huds[name] = this.spot(name, x, y, size * (own[name]?.size || 1));
    }
  }

  /** A seat's layer over its part of the game area, turned round for Facing (seatviews.js). */
  place() {
    const v = this.view();
    const k = `${v.x} ${v.y} ${v.w} ${v.h} ${v.turned}`;
    if (this.placed === k) return;
    this.placed = k;
    const pc = (f) => `${f * 100}%`;
    Object.assign(this.canvas.style, { inset: 'auto', left: pc(v.x), top: pc(v.y), width: pc(v.w), height: pc(v.h),
      transform: v.turned ? 'rotate(180deg)' : '' });
    this.turned = v.turned;
  }

  key() {
    const s = this.hooks.settings();
    return `${s.touchScheme}|${JSON.stringify(s.touchLayout)}|${JSON.stringify(s.touchButtons)}|${s.touchFireStick}|${!!this.editing}`;
  }

  /** iOS SetHudSpot: x, y scale per axis; the size by the smaller ratio. */
  spot(name, vx, vy, size) {
    const xr = this.w / VW, yr = this.h / VH, m = Math.min(xr, yr);
    const dw = size * m;
    const old = this.huds[name];
    return {
      name, vx, vy, size,
      x: vx * xr - dw / 2, y: vy * yr - dw / 2, w: dw, h: dw,
      touch: old?.touch || null, downX: 0, downY: 0, scale: 1, drawState: old?.drawState || 0,
      touchState: null, atLimit: false,
      originX: old?.originX ?? 0, originY: old?.originY ?? 0,
    };
  }

  vx(x) { return (x * this.w) / VW; }
  vy(y) { return (y * this.h) / VH; }
  vm() { return Math.min(this.w / VW, this.h / VH); }

  // ---- pointer tracking (iOS gameTouches) ----------------------------------

  point(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return this.turned ? [r.width - x, r.height - y] : [x, y];     // (a turned seat: its own way up)
  }

  down(e) {
    // the mouse plays the normal way: a click on the layer goes to the game (keyboard + mouse on a
    // touch screen: a phone or tablet with a mouse plugged in; main.js hooks.mouse)
    if (e.pointerType === 'mouse') { this.hooks.mouse?.(); return; }
    e.preventDefault();
    if (!this.sawTouch) { this.sawTouch = true; if (this.running && !this.active && this.wanted()) this.setActive(true); }
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* (a pointer already gone) */ }
    if (this.seat !== null && this.active) this.eng.pad.wake();   // (its seat's pad stays in use: virtualpad.js)
    const [x, y] = this.point(e);
    this.touches.set(e.pointerId, { id: e.pointerId, x, y, down: true, stateCount: 0, owner: null, startX: x, startY: y });
    if (this.editing) this.editDown(x, y);
  }

  move(e) {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    e.preventDefault();
    [t.x, t.y] = this.point(e);
    if (this.editing) this.editMove(t);
  }

  up(e) {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    e.preventDefault();
    t.down = false;
    if (this.editing) this.editUp();
  }

  /** Free (unclaimed) touch in a rectangle (TouchInBounds). */
  touchIn(x, y, w, h) {
    for (const t of this.touches.values()) {
      if (t.owner || !t.down) continue;
      if (t.x >= x && t.x < x + w && t.y >= y && t.y < y + h) return t;
    }
    return null;
  }

  /** Any touch, even one owned by another control (AnyTouchInBounds). */
  anyTouchIn(x, y, w, h) {
    for (const t of this.touches.values()) {
      if (t.down && t.x >= x && t.x < x + w && t.y >= y && t.y < y + h) return t;
    }
    return null;
  }

  /** A free touch that went down this frame inside a virtual rect (TouchPressed). */
  touchPressed(vx, vy, vw, vh) {
    const x = this.vx(vx), y = this.vy(vy), w = this.vx(vw), h = this.vy(vh);
    for (const t of this.touches.values()) {
      if (!t.down || t.owner || t.stateCount !== 1) continue;
      if (t.x >= x && t.x < x + w && t.y >= y && t.y < y + h) return true;
    }
    return false;
  }

  /**
   * iOS UpdateHudTouch: claim a touch in the doubled box, follow it until release. Only a touch
   * that went down in the box (the nearest its centre), and never one that went down on Fire or
   * Jump (outside the stick's own box): those never claim their touches, so the turn stick, whose
   * doubled box reaches the Fire button, took the fire finger whenever it was free (a thumb
   * lifted for a moment, or thumb and fire finger landing in the same frame): it jumped to the
   * fire button and stopped turning, the real thumb ignored, until fire was let go.
   */
  updateHud(hud) {
    if (!hud) return null;
    if (hud.touch && !hud.touch.down) hud.touch = null;
    if (!hud.touch) {
      const bx = hud.x - hud.w / 2, by = hud.y - hud.h / 2, cx = hud.x + hud.w / 2, cy = hud.y + hud.h / 2;
      let t = null, best = Infinity;
      for (const c of this.touches.values()) {
        if (c.owner || !c.down || !inside(c.startX, c.startY, bx, by, hud.w * 2, hud.h * 2)) continue;
        if (this.onButton(c) && !inside(c.startX, c.startY, hud.x, hud.y, hud.w, hud.h)) continue;
        const d = Math.hypot(c.startX - cx, c.startY - cy);
        if (d < best) { best = d; t = c; }
      }
      if (t) {
        hud.touch = t;
        t.owner = hud;
        // Clamp the centre so a touch at the screen edge still has full range.
        const hw = hud.w / 2, hh = hud.h / 2;
        hud.downX = Math.min(Math.max(t.x, hw), this.w - hw);
        hud.downY = Math.min(Math.max(t.y, hh), this.h - hh);
      }
    }
    return hud.touch;
  }

  /** A touch that went down on Fire, Jump or a Team Fortress button (where they look for their touches). */
  onButton(t) {
    const f = this.huds.fire, j = this.huds.jump, x = t.startX, y = t.startY;
    if (f && inside(x, y, f.x - f.w / 2, f.y - f.h / 2, f.w * 2, f.h * 2)) return true;
    if (j && inside(x, y, j.x - j.w / 4, j.y - j.h / 4, j.w * 1.5, j.h * 1.5)) return true;
    const fs = this.huds.fireStick;
    if (fs && inside(x, y, fs.x, fs.y, fs.w, fs.h)) return true;
    return (this.extraHuds || []).some((b) => inside(x, y, b.x, b.y, b.w, b.h));
  }

  /** A touch that went down on any control (else it is free to swipe the view round). */
  onControl(t) {
    if (this.onButton(t)) return true;
    for (const hud of Object.values(this.huds)) {
      const big = hud === this.huds.forwardStick || hud === this.huds.sideStick || hud === this.huds.turnStick || hud === this.huds.turnRotor;
      if (big ? inside(t.startX, t.startY, hud.x - hud.w / 2, hud.y - hud.h / 2, hud.w * 2, hud.h * 2)
        : inside(t.startX, t.startY, hud.x, hud.y, hud.w, hud.h)) return true;
    }
    return false;
  }

  /**
   * Look up and down in the layouts with sticks and the wheel (mouse look is always on: config.js
   * +mlook): the turn stick's y axis, held (a rate, Look speed and Invert mouse Y apply); and, as
   * the Modern layout's, a swipe on free screen and Fire dragged (they turn as well).
   */
  lookControls(eng, s, single) {
    const H = this.huds;
    let looking = false;              // (any vertical look this frame: the lookspring waits)
    if (H.turnStick && !single && H.turnStick.touch) {
      const rate = PITCH_SPEED * lookV(s);
      const p = this.pitchHit(H.turnStick) * rate * this.dt;
      if (p) { eng.touchAddLook(0, s.touchInvertY ? -p : p); looking = true; }
    }
    const lk = (this.lookHud ??= { name: 'look', touch: null });
    if (lk.touch && !lk.touch.down) lk.touch = null;
    if (!lk.touch) {
      for (const t of this.touches.values()) {
        if (t.owner || !t.down || t.stateCount !== 1 || this.onControl(t)) continue;
        lk.touch = t; t.owner = lk; t.lx = t.x; t.ly = t.y;
        break;
      }
    }
    if (lk.touch) this.swipe(lk.touch, s);
    const f = H.fire;
    for (const t of f ? this.touches.values() : []) {
      if (t.owner || !t.down || !inside(t.startX, t.startY, f.x - f.w / 2, f.y - f.h / 2, f.w * 2, f.h * 2)) continue;
      if (t.lx === undefined) { t.lx = t.x; t.ly = t.y; }
      this.swipe(t, s);                                      // (Fire and aim)
    }
    if (this.pitch || lk.touch || H.fireStick?.touch) looking = true;     // (a finger on the look area holds the view)
    if (this.yaw || this.pitch) eng.touchAddLook(this.yaw || 0, this.pitch || 0);
    this.yaw = this.pitch = 0;
    this.lookspring(eng, s, looking);
  }

  /**
   * Lookspring: once nothing has looked up or down for a while (Off, on letting go, or after 1 or 2
   * seconds), the view eases back to level at the Lookspring speed. Single player and one-seat
   * touch: the engine reports that view's pitch (hooks.viewPitch).
   */
  lookspring(eng, s, looking) {
    const now = performance.now();
    if (looking || !s.touchLookspring || s.touchLookspring === 'off') { this.lastLook = now; return; }
    const delay = s.touchLookspring === 'release' ? 0 : Number(s.touchLookspring) * 1000;
    if (now - (this.lastLook ?? now) < delay) return;
    const pitch = this.hooks.viewPitch?.(this.seat);
    if (pitch === null || pitch === undefined || Math.abs(pitch) < 0.05) return;
    // eased: a share of what is left each frame (speed 5: most of the way in about a third of a second)
    const k = Math.min(1, (s.touchSpringSpeed ?? 5) * 1.6 * this.dt);
    eng.touchAddLook(0, -pitch * k);
  }

  /** The turn stick's y axis: -1..1 (+ down), with its own wider dead band and the turn's ramp. */
  pitchHit(hud) {
    const t = hud.touch, s = this.hooks.settings();
    const cy = s.centerSticks ? hud.downY : hud.y + hud.h / 2;
    let f = (t.y - cy) / (hud.h * 0.5 * hud.scale);
    if (Math.abs(f) <= PITCH_DEADBAND) return 0;
    f = Math.max(-1, Math.min(1, (f - Math.sign(f) * PITCH_DEADBAND) / (0.95 - PITCH_DEADBAND)));
    if (s.rampTurn) f = Math.sign(f) * (Math.pow(1.047, Math.abs(f) * 100) - 1) * RAMP_SCALE;
    return f;
  }

  /** iOS HandleButton: true when a free touch is released inside the button. */
  button(hud) {
    if (!hud) return false;
    for (const t of this.touches.values()) {
      if (t.owner && t.owner !== hud) continue;
      const inside = t.x >= hud.x && t.x < hud.x + hud.w && t.y >= hud.y && t.y < hud.y + hud.h;
      if (t.down && inside) { t.owner = hud; hud.pressed = true; }
      if (!t.down && t.owner === hud) { hud.pressed = false; if (inside) return true; }
    }
    if (![...this.touches.values()].some((t) => t.owner === hud && t.down)) hud.pressed = false;
    return false;
  }

  // ---- stick maths (iphone_async.cpp) ---------------------------------------

  axisHit(hud) {
    if (!hud) return 0;
    hud.atLimit = false;
    const t = hud.touch;
    if (!t) return 0;
    const s = this.hooks.settings();
    const cx = s.centerSticks ? hud.downX : hud.x + hud.w / 2;
    const cy = s.centerSticks ? hud.downY : hud.y + hud.h / 2;
    const w = hud.w * 0.5 * hud.scale, h = hud.h * 0.5 * hud.scale;
    const xAxis = hud !== this.huds.forwardStick;
    let f = xAxis ? (t.x - cx) / w : (t.y - cy) / h;
    // The turn stick: a small dead band of its own (none let a thumb a hair off centre turn the
    // view for good, above all on the single stick, where it rides along with moving forward).
    const turnHud = hud === this.huds.turnStick;
    const single = turnHud && this.huds.forwardStick && hud.touch === this.huds.forwardStick.touch;
    const dead = turnHud ? (single ? DEADBAND : TURN_DEADBAND) : DEADBAND;
    if (f > dead) f -= dead;
    else if (f < -dead) f += dead;
    else return 0;
    f /= 0.95 - dead;
    if (f > 1) { f = 1; hud.atLimit = true; } else if (f < -1) { f = -1; hud.atLimit = true; }
    if (hud === this.huds.turnStick && s.rampTurn) {
      // iOS's curve, 0.01 * 1.047^(100f), starts at 0.01 rather than 0 (15 angle units a tic
      // for the least touch, a slow endless turn); this one runs from 0 to the same top
      const r = (Math.pow(1.047, Math.abs(f) * 100) - 1) * RAMP_SCALE;
      f = f > 0 ? r : -r;
    }
    return f;
  }

  rotor(hud) {
    if (!hud) return 0;
    const t = hud.touch;
    if (!t) { hud.touchState = null; return 0; }
    const a = Math.atan2(t.y - (hud.y + hud.h / 2), t.x - (hud.x + hud.w / 2));
    if (hud.touchState === null) { hud.touchState = a; return 0; }
    let d = a - hud.touchState;
    if (d >= Math.PI) d -= 2 * Math.PI; else if (d <= -Math.PI) d += 2 * Math.PI;
    hud.touchState = a;
    hud.drawState += d;
    return d / (2 * Math.PI);
  }

  // Tilt: the gravity component along the device's long axis, averaged.
  motion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.y === null) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    // In landscape, tilting the right side down gives positive tilt ("right").
    let v = angle === 90 ? -g.y : angle === 270 || angle === -90 ? g.y : g.x;
    v /= 9.81;
    this.tiltHistory.push(v);
    if (this.tiltHistory.length > TILT_AVERAGES) this.tiltHistory.shift();
    this.tilt = this.tiltHistory.reduce((a, b) => a + b, 0) / this.tiltHistory.length;
  }

  static deadBand(f, d) {
    if (f < 0) return -TouchControls.deadBand(-f, d);
    if (f > 1) return 1;
    if (f < d) return 0;
    return (f - d) / (1 - d);
  }

  // ---- per-frame update ----------------------------------------------------

  /** Keep one frame loop going (never two: each would count every touch twice). */
  loop() {
    if (this.looping) return;
    this.looping = true;
    requestAnimationFrame(this.frame);
  }

  frame() {
    if (!this.running) { this.looping = false; return; }
    requestAnimationFrame(this.frame);
    const op = this.editing ? '1' : String((this.hooks.settings().touchOpacity ?? 10) / 10);
    if (this.canvas.style.opacity !== op) this.canvas.style.opacity = op;
    for (const t of this.touches.values()) t.stateCount++;
    try {
      if (this.editing) this.drawEditor();
      else if (this.active) this.update();
    } finally {
      for (const [id, t] of this.touches) if (!t.down) this.touches.delete(id);
    }
  }

  update() {
    const now = performance.now();
    this.dt = Math.min(0.1, Math.max(0, (now - (this.lastFrame ?? now)) / 1000));   // (seconds since the last frame, for held look)
    this.lastFrame = now;
    this.jumpWanted = false;
    try {
      this.updateControls();
    } finally {
      // (every way out but the live gameplay controls lets go of jump)
      if (!this.jumpWanted) this.hooks.engine()?.touchJump?.(false);
    }
  }

  updateControls() {
    const eng = this.hooks.engine();
    if (!eng?.running || document.body.dataset.state !== 'game' || document.body.classList.contains('menu-open')) {
      // paused or between games: let go of everything (net games keep running)
      if (eng?.running && this.sending) { eng.touchAxes(0, 0, 0, 0); this.sending = false; }
      this.clear();
      return;
    }
    this.sending = true;
    this.layout(false);
    const st = eng.status();
    const gamestate = st[0], automap = st[1], menuactive = st[2], demo = st[3];
    const dead = st[5] === PST_DEAD;
    const s = this.hooks.settings();
    const H = this.huds;
    const g = this.ctx;
    this.clear();

    if (gamestate !== GS_LEVEL) {
      // intermission and text screens: every new tap continues
      if ([...this.touches.values()].some((t) => t.down && t.stateCount === 1)) eng.touchPress(3, 0);
      eng.touchAxes(0, 0, 0, 0);
      if (gamestate === GS_FINALE) { this.drawButton(H.menu, 'menu'); if (this.button(H.menu)) this.hooks.onMenu(); }
      return;
    }
    if (menuactive || demo) { eng.touchAxes(0, 0, 0, 0); return; }

    if (automap) {
      eng.touchAxes(0, 0, 0, 0);
      this.drawButton(H.map, 'map');
      if (this.button(H.map)) { eng.automap(false); return; }
      this.automapControls(eng);
      return;
    }

    if (dead) {
      eng.touchAxes(0, 0, 0, 0);
      this.weaponSelect = false;          // (a picker left open when you died: shut)
      this.drawButton(H.menu, 'menu');
      if (this.button(H.menu)) { this.hooks.onMenu(); return; }
      // iOS: 96x96 respawn button (net games at y 90, single player at 80). One object from frame
      // to frame: button() knows a press by the hud that owns its touch, so a new object each
      // frame never saw its press end and the tap did nothing.
      const net = st[21];
      const m = this.vm();
      const btn = (this.respawnBtn ??= { name: 'respawn' });
      Object.assign(btn, { x: this.vx(240) - 48 * m, y: this.vy(net ? 90 : 80), w: 96 * m, h: 96 * m });
      this.drawButton(btn, 'respawn');
      if (this.button(btn)) eng.touchPress(1, 0);
      return;
    }

    if (this.weaponSelect && !H.weaponSelect) this.weaponSelect = false;
    if (this.weaponSelect) {
      eng.touchAxes(0, 0, 0, 0);
      for (const hud of Object.values(H)) if (hud.touch || hud === H.weaponSelect) this.updateHud(hud);
      const t = H.weaponSelect.touch;
      if (t && t.down && t.stateCount === 1) {
        // re-tapping the spot closes the picker and cycles to the next weapon
        this.weaponSelect = false;
        t.stateCount++;
        eng.touchPress(4, 0);
      } else {
        this.drawWeaponSelect(eng);
        return;
      }
    }

    // Team Fortress (tftouch.js): its buttons claim their touches before the sticks and look do;
    // while its team / class / disguise / build picker is up, the controls let go
    const tf = this.hooks.tf?.(this);
    this.extraHuds = tf ? tf.update(this, eng, s) : null;
    if (tf?.picking) { eng.touchAxes(0, 0, 0, 0); return; }

    if (H.moveStick) { this.modern(eng, s); return; }

    // gameplay controls (the fire stick first: a touch that lands on it is its)
    const fsFire = this.fireStick(s);
    this.updateHud(H.forwardStick);
    this.updateHud(H.sideStick);
    this.updateHud(H.turnStick);
    this.updateHud(H.turnRotor);
    this.updateHud(H.weaponSelect);
    const ws = H.weaponSelect?.touch;
    if (ws && ws.down && ws.stateCount === 1) this.weaponSelect = true;

    // one touch drives both elements of a combined stick
    for (const other of [H.sideStick, H.turnStick]) {
      if (other && H.forwardStick && other.vx === H.forwardStick.vx && other.vy === H.forwardStick.vy) {
        other.touch = H.forwardStick.touch;
        other.downX = H.forwardStick.downX;
        other.downY = H.forwardStick.downY;
      }
    }

    // fire never claims a touch
    const f = H.fire;
    const fireBtn = !!(f && this.anyTouchIn(f.x - f.w / 2, f.y - f.h / 2, f.w * 2, f.h * 2));
    if (f) f.active = fireBtn;
    const fire = fireBtn || fsFire;

    if (H.forwardStick) H.forwardStick.scale = s.touchMoveSize / 128;
    if (H.sideStick) H.sideStick.scale = s.touchMoveSize / 128;
    if (H.turnStick) H.turnStick.scale = s.touchTurnSize / 128;
    let forward = -TURBO * this.axisHit(H.forwardStick);
    let side = TURBO * this.axisHit(H.sideStick);
    // (the turn stick at Look speed across 5 turns as it always did, Invert across turns it round.
    // The pad's axis stops at full tilt: above 5 the rest is turned straight onto the view)
    const rawTurn = -1500 * this.axisHit(H.turnStick) * (s.touchInvertX ? -1 : 1), fH = lookH(s);
    let turn = rawTurn * Math.min(1, fH);
    if (fH > 1 && rawTurn) this.yaw = (this.yaw || 0) + (fH - 1) * (-rawTurn / 1500) * STICK_TURN_RATE * this.dt;
    const rot = this.rotor(H.turnRotor);
    if (rot) eng.touchAddTurn(Math.round(-50000 * rot));     // rotorTurn
    const tiltMove = s.tiltMove ? 100 + s.tiltMove * 20 : 0;
    const tiltTurn = s.tiltTurn ? 1500 + s.tiltTurn * 200 : 0;
    side += tiltMove * TouchControls.deadBand(this.tilt, TILT_DEADBAND);
    turn -= tiltTurn * TouchControls.deadBand(this.tilt, TILT_DEADBAND);
    forward = Math.max(-TURBO, Math.min(TURBO, Math.round(forward)));
    side = Math.max(-TURBO, Math.min(TURBO, Math.round(side)));
    eng.touchAxes(forward, side, Math.round(turn), fire ? 1 : 0);
    const single = H.turnStick && H.forwardStick && H.turnStick.vx === H.forwardStick.vx && H.turnStick.vy === H.forwardStick.vy;
    this.lookControls(eng, s, single);

    // Jump (Quake): held like Fire, it never claims a touch either (hold it to swim up)
    const j = H.jump;
    const jump = !!(j && this.anyTouchIn(j.x - j.w / 4, j.y - j.h / 4, j.w * 1.5, j.h * 1.5));
    if (j) j.active = jump;
    this.jumpWanted = jump;
    eng.touchJump?.(jump);

    if (s.drawControls) {
      this.drawStick(H.forwardStick, H.turnStick && H.turnStick.vx === H.forwardStick.vx ? 'single' : 'move');
      if (H.turnStick && H.turnStick.vx !== H.forwardStick.vx) this.drawStick(H.turnStick, 'turn');
      if (H.turnRotor) this.drawRotor(H.turnRotor);
    }
    this.drawButton(f, 'fire', fireBtn);
    this.drawFireStick(H.fireStick);
    this.drawButton(H.jump, 'jump', jump);
    this.drawButton(H.menu, 'menu');
    this.drawButton(H.map, 'scores', eng.scores);
    if (this.button(H.menu)) this.hooks.onMenu();
    if (this.button(H.map)) eng.automap(true);
  }

  // ---- the fire stick (Touch controls > Fire stick) --------------------------

  /**
   * A stick that aims and fires: a touch that lands on it fires until it lifts, and pushed away from
   * where it landed it turns and looks up and down, at rates (a held push keeps turning), gently
   * near the centre (the push squared) for fine aim. Look speeds and inverts apply. Returns true
   * while it fires.
   */
  fireStick(s) {
    const hud = this.huds.fireStick;
    if (!hud) return false;
    hud.atLimit = false;
    if (hud.touch && !hud.touch.down) hud.touch = null;
    if (!hud.touch) {
      for (const t of this.touches.values()) {
        if (t.owner || !t.down || !inside(t.startX, t.startY, hud.x, hud.y, hud.w, hud.h)) continue;
        hud.touch = t; t.owner = hud;
        hud.downX = t.startX; hud.downY = t.startY;
        break;
      }
    }
    const t = hud.touch;
    if (!t) return false;
    const r = hud.w / 2;
    let fx = (t.x - hud.downX) / r, fy = (t.y - hud.downY) / r;
    const len = Math.hypot(fx, fy);
    if (len > 1) { fx /= len; fy /= len; hud.atLimit = true; }
    const m = Math.min(1, len);
    if (m > FIRESTICK_DEADBAND) {
      const k = ((m - FIRESTICK_DEADBAND) / (1 - FIRESTICK_DEADBAND)) ** 2 / m;     // (squared: fine near the centre)
      const yaw = fx * k * FIRESTICK_TURN * lookH(s) * this.dt, pitch = fy * k * FIRESTICK_PITCH * lookV(s) * this.dt;
      this.yaw = (this.yaw || 0) + (s.touchInvertX ? -yaw : yaw);
      this.pitch = (this.pitch || 0) + (s.touchInvertY ? -pitch : pitch);
    }
    return true;
  }

  /** The fire stick: a ring with the fire mark, and a knob under the thumb while held. */
  drawFireStick(hud) {
    if (!hud) return;
    const g = this.ctx;
    const r = hud.w / 2, held = !!hud.touch?.down && !this.editing;
    const cx = hud.x + r, cy = hud.y + r;
    const col = held ? (hud.atLimit ? 'rgba(128,255,128,.75)' : 'rgba(255,128,128,.8)') : 'rgba(255,255,255,.45)';
    g.save();
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, r * 0.06);
    g.beginPath(); g.arc(cx, cy, r * 0.96, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(cx, cy, r * 0.3, 0, Math.PI * 2); g.stroke();
    g.beginPath();
    for (const [a, b] of [[0.42, 0.75]]) {
      g.moveTo(cx - r * b, cy); g.lineTo(cx - r * a, cy); g.moveTo(cx + r * a, cy); g.lineTo(cx + r * b, cy);
      g.moveTo(cx, cy - r * b); g.lineTo(cx, cy - r * a); g.moveTo(cx, cy + r * a); g.lineTo(cx, cy + r * b);
    }
    g.stroke();
    if (held) {
      const dx = hud.touch.x - hud.downX, dy = hud.touch.y - hud.downY, len = Math.hypot(dx, dy);
      const k = len > r ? r / len : 1;
      g.globalAlpha = 0.7;
      g.beginPath(); g.arc(cx + dx * k, cy + dy * k, r * 0.3, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  // ---- the Modern layout (scheme 3: ours, not in iOS) ------------------------

  /**
   * A button held by a touch that went down on it, until that touch lifts. The touch stays the
   * button's even if it slides off (so fire keeps firing while the finger looks around).
   * Returns the touch, or null; hud.fresh is true in the frame it went down.
   */
  holdButton(hud) {
    if (!hud) return null;
    hud.fresh = false;
    if (hud.touch && !hud.touch.down) hud.touch = null;
    if (!hud.touch) {
      // (a touch that went down on it this frame: not just the first free one there, which could
      // be an older one that was never claimed, and the new press was lost behind it)
      for (const t of this.touches.values()) {
        if (t.owner || !t.down || t.stateCount !== 1 || !inside(t.x, t.y, hud.x, hud.y, hud.w, hud.h)) continue;
        hud.touch = t; t.owner = hud; hud.fresh = true;
        t.lx = t.x; t.ly = t.y;
        break;
      }
    }
    hud.pressed = !!hud.touch;
    return hud.touch;
  }

  /** A free touch that went down in one half of the screen (left: the move stick; right: look). */
  touchFrom(left) {
    for (const t of this.touches.values()) {
      if (t.owner || !t.down) continue;
      if ((t.startX < this.w / 2) === left) return t;
    }
    return null;
  }

  /** Swipe look: how far a touch moved since last frame, in degrees (the same scale both ways). */
  swipe(t, s) {
    const dx = t.x - (t.lx ?? t.x), dy = t.y - (t.ly ?? t.y);
    t.lx = t.x; t.ly = t.y;
    const kh = (SWIPE_DEGREES * lookH(s)) / this.w, kv = (SWIPE_DEGREES * lookV(s)) / this.w;
    this.yaw = (this.yaw || 0) + (s.touchInvertX ? -dx : dx) * kh;
    this.pitch = (this.pitch || 0) + (s.touchInvertY ? -dy : dy) * kv;
  }

  modern(eng, s) {
    const H = this.huds;
    this.updateHud(H.weaponSelect);
    const ws = H.weaponSelect?.touch;
    if (ws && ws.down && ws.stateCount === 1) this.weaponSelect = true;

    // buttons first: a touch that lands on one is that button's
    const fsFire = this.fireStick(s);
    const fireT = this.holdButton(H.fire);
    const jumpT = this.holdButton(H.jump);
    this.holdButton(H.next);
    if (H.next?.fresh) eng.touchPress(4, 0);
    // (menu and scores sit in the left half: they claim their touches before the move stick can)
    const menu = this.button(H.menu), map = this.button(H.map);
    this.jumpWanted = !!jumpT;
    eng.touchJump(!!jumpT);

    // the floating move stick: centred where the left thumb lands, dragged along past its edge
    const mv = H.moveStick;
    if (mv.touch && !mv.touch.down) mv.touch = null;
    if (!mv.touch) {
      const t = this.touchFrom(true);
      if (t) {
        mv.touch = t; t.owner = mv;
        const r = this.moveRadius(s);
        mv.originX = Math.min(Math.max(t.x, r), this.w - r);
        mv.originY = Math.min(Math.max(t.y, r), this.h - r);
      }
    }
    let forward = 0, side = 0;
    mv.atLimit = false;
    if (mv.touch) {
      const r = this.moveRadius(s);
      let dx = mv.touch.x - mv.originX, dy = mv.touch.y - mv.originY;
      const len = Math.hypot(dx, dy);
      if (len > r) {
        // follow the thumb: the centre slides so the thumb stays on the rim
        mv.originX += (dx * (len - r)) / len; mv.originY += (dy * (len - r)) / len;
        dx = (dx * r) / len; dy = (dy * r) / len;
        mv.atLimit = true;
      }
      const f = len / r;
      if (f > MODERN_DEADBAND) {
        const mag = Math.min(1, (f - MODERN_DEADBAND) / (1 - MODERN_DEADBAND));
        // the square of the stick: full deflection on a diagonal runs and strafes at full speed,
        // as a keyboard does
        const ux = dx / Math.hypot(dx, dy), uy = dy / Math.hypot(dx, dy);
        const sq = mag / Math.max(Math.abs(ux), Math.abs(uy));
        forward = -TURBO * Math.max(-1, Math.min(1, uy * sq));
        side = TURBO * Math.max(-1, Math.min(1, ux * sq));
      }
    }

    // swipe look: one free touch on the right half, and the fire button's own touch
    const lk = (this.lookHud ??= { name: 'look', touch: null });
    if (lk.touch && !lk.touch.down) lk.touch = null;
    if (!lk.touch) {
      const t = this.touchFrom(false);
      if (t) { lk.touch = t; t.owner = lk; t.lx = t.x; t.ly = t.y; }
    }
    if (lk.touch) this.swipe(lk.touch, s);
    if (fireT) this.swipe(fireT, s);
    const looking = !!(this.pitch || lk.touch || fireT || fsFire);
    if (this.yaw || this.pitch) eng.touchAddLook(this.yaw || 0, this.pitch || 0);
    this.yaw = this.pitch = 0;
    this.lookspring(eng, s, looking);

    // tilt, as in the other layouts
    const tiltMove = s.tiltMove ? 100 + s.tiltMove * 20 : 0;
    const tiltTurn = s.tiltTurn ? 1500 + s.tiltTurn * 200 : 0;
    side += tiltMove * TouchControls.deadBand(this.tilt, TILT_DEADBAND);
    const tturn = -tiltTurn * TouchControls.deadBand(this.tilt, TILT_DEADBAND);
    forward = Math.max(-TURBO, Math.min(TURBO, Math.round(forward)));
    side = Math.max(-TURBO, Math.min(TURBO, Math.round(side)));
    eng.touchAxes(forward, side, Math.round(tturn), fireT || fsFire ? 1 : 0);

    if (s.drawControls) this.drawFloatStick(mv, s);
    this.drawButton(H.fire, 'fire', !!fireT);
    this.drawFireStick(H.fireStick);
    this.drawButton(H.jump, 'jump', !!jumpT);
    this.drawButton(H.next, 'next');
    this.drawButton(H.menu, 'menu');
    this.drawButton(H.map, 'scores', eng.scores);
    if (menu) this.hooks.onMenu();
    if (map) eng.automap(true);
  }

  /** The floating stick's radius in page pixels (Move stick size). */
  moveRadius(s) { return ((s.touchMoveSize ?? 128) / 2) * this.vm(); }

  /** The floating stick: a faint ring where it rests, or a ring and knob under the thumb. */
  drawFloatStick(hud, s) {
    if (!hud) return;
    const g = this.ctx;
    const r = this.moveRadius(s);
    const held = !!hud.touch?.down && !this.editing;
    const cx = held ? hud.originX : hud.x + hud.w / 2, cy = held ? hud.originY : hud.y + hud.h / 2;
    const col = this.tint(hud);
    g.save();
    if (!held) g.globalAlpha = 0.6;
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, r * 0.06);
    g.beginPath(); g.arc(cx, cy, r * 0.96, 0, Math.PI * 2); g.stroke();
    // four small ticks on the rim
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r * 0.74, cy + Math.sin(a) * r * 0.74);
      g.lineTo(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86);
      g.stroke();
    }
    let kx = cx, ky = cy;
    if (held) {
      const dx = hud.touch.x - cx, dy = hud.touch.y - cy, len = Math.hypot(dx, dy);
      const k = len > r ? r / len : 1;
      kx = cx + dx * k; ky = cy + dy * k;
    }
    g.globalAlpha *= held ? 0.8 : 0.5;
    g.beginPath(); g.arc(kx, ky, r * 0.36, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  automapControls(eng) {
    const free = [...this.touches.values()].filter((t) => t.down && (!t.owner || t.owner === DEAD));
    free.forEach((t) => { t.owner = DEAD; });
    const am = this.automap;
    if (free.length !== 1) am.prev = null;
    if (free.length !== 2) am.pinch = null;
    if (free.length === 1) {
      const t = free[0];
      if (am.prev) eng.automapTouch((t.x - am.prev[0]) / this.w, (t.y - am.prev[1]) / this.h, 1);
      am.prev = [t.x, t.y];
    } else if (free.length === 2) {
      const d = Math.hypot(free[1].x - free[0].x, free[1].y - free[0].y);
      if (am.pinch) eng.automapTouch(0, 0, d / am.pinch);
      am.pinch = d;
    }
  }

  // ---- weapon picker (DrawWeaponSelect) -----------------------------------

  // ShareDoom's: tiles of 120x80 in rows of three (a short last row centred), the name on top and the
  // weapon as you hold it below (weaponpic.js); one you lack black, one out of ammo on red. In Team
  // Fortress, the player's class's weapons. this.tiles: what was drawn (tools/verify/weaponpics.py).
  drawWeaponSelect(eng) {
    const g = this.ctx;
    const list = eng.weapons();
    const m = this.vm();
    this.tiles = [];
    for (let i = 0; i < list.length; i++) {
      const { name, model, impulse, owned, empty } = list[i];
      const row = (i / 3) | 0, inRow = Math.min(3, list.length - row * 3);
      const bx = (i % 3) + (3 - inRow) / 2;
      const x = this.vx(bx * 160 + 20), y = this.vy(row * 88), w = this.vx(120), h = this.vy(80);
      const pressed = owned && this.anyTouchIn(x, y, w, h);
      // (dark tiles: the names, in Quake's light small font, read against them)
      g.fillStyle = !owned ? 'rgba(16,16,16,.85)' : pressed ? 'rgba(110,110,110,.85)' : empty ? 'rgba(120,0,0,.8)' : 'rgba(28,24,20,.78)';
      roundRect(g, x, y, w, h, 8 * m);
      g.fill();
      let top = y + 4 * m;
      const label = this.hooks.smallText(name.toUpperCase());
      if (label) {
        let lh = 8 * m * 1.2, lw = (label.width / label.height) * lh;
        if (lw > w - 8 * m) { lh *= (w - 8 * m) / lw; lw = w - 8 * m; }      // (a long name: smaller)
        g.imageSmoothingEnabled = false;
        // a dark band under the name, then the name with a shadow: legible over any weapon picture
        g.fillStyle = 'rgba(0,0,0,.6)';
        g.fillRect(x + 3 * m, top - 1 * m, w - 6 * m, lh + 2 * m);
        g.globalAlpha = owned ? 0.9 : 0.5;
        g.filter = 'brightness(0)';
        g.drawImage(label, x + (w - lw) / 2 + 1.2 * m, top + 1.2 * m, lw, lh);
        g.filter = 'none';
        g.globalAlpha = owned ? 1 : 0.55;
        g.drawImage(label, x + (w - lw) / 2, top, lw, lh);
        g.globalAlpha = 1;
        top += lh + 2 * m;
      }
      // the weapon, fitted into the rest of the tile, standing on its bottom edge
      const pic = this.hooks.weaponPic?.(model);
      let drawn = null;
      if (pic) {
        const bw = w - 12 * m, bh = y + h - 3 * m - top;
        const k = Math.min(bw / pic.width, bh / pic.height);
        const pw = pic.width * k, ph = pic.height * k;
        drawn = { x: x + (w - pw) / 2, y: y + h - 3 * m - ph, w: pw, h: ph };
        // (ShareDoom, as iOS: full colour if owned, black if not)
        g.filter = owned ? 'none' : 'brightness(0)';
        g.globalAlpha = owned ? 1 : 0.7;
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(pic, drawn.x, drawn.y, pw, ph);
        g.globalAlpha = 1;
        g.filter = 'none';
      }
      this.tiles.push({ name, model, impulse, owned, empty, x, y, w, h, pic: drawn });
      // released on an owned weapon: select it
      for (const t of this.touches.values()) {
        if (!t.down && owned && t.x >= x && t.x < x + w && t.y >= y && t.y < y + h && t.owner !== this.huds.weaponSelect) {
          this.weaponSelect = false;
          eng.touchPress(2, impulse);
        }
      }
    }
  }

  // ---- drawing -------------------------------------------------------------

  tint(hud, active) {
    if (hud.atLimit) return 'rgba(128,255,128,.75)';     // green at full deflection
    if (hud.touch || active) return 'rgba(255,128,128,.75)';  // red while held
    return 'rgba(255,255,255,.45)';
  }

  drawStick(hud, kind) {
    if (!hud) return;
    const s = this.hooks.settings();
    const g = this.ctx;
    const w = hud.w * hud.scale;
    let cx = hud.x + hud.w / 2, cy = hud.y + hud.h / 2;
    if (s.centerSticks && hud.touch) { cx = hud.touch.x; cy = hud.touch.y; }   // iOS draws it under the finger
    const r = w / 2;
    const col = this.tint(hud);
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, r * 0.06);
    g.beginPath(); g.arc(cx, cy, r * 0.96, 0, Math.PI * 2); g.stroke();
    const arrow = (ang) => {
      const ax = cx + Math.cos(ang) * r * 0.72, ay = cy + Math.sin(ang) * r * 0.72, a = r * 0.16;
      g.beginPath();
      g.moveTo(ax + Math.cos(ang) * a, ay + Math.sin(ang) * a);
      g.lineTo(ax + Math.cos(ang + 2.3) * a, ay + Math.sin(ang + 2.3) * a);
      g.lineTo(ax + Math.cos(ang - 2.3) * a, ay + Math.sin(ang - 2.3) * a);
      g.closePath(); g.fill();
    };
    if (kind !== 'turn') { arrow(-Math.PI / 2); arrow(Math.PI / 2); }
    if (kind !== 'move' || this.huds.sideStick) { arrow(0); arrow(Math.PI); }
    if (kind === 'turn' || kind === 'single') {
      // curved hints for turning
      g.beginPath(); g.arc(cx, cy, r * 0.45, Math.PI * 0.8, Math.PI * 1.2); g.stroke();
      g.beginPath(); g.arc(cx, cy, r * 0.45, -Math.PI * 0.2, Math.PI * 0.2); g.stroke();
    }
  }

  drawRotor(hud) {
    const g = this.ctx;
    const cx = hud.x + hud.w / 2, cy = hud.y + hud.h / 2, r = hud.w / 2;
    const col = this.tint(hud);
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, r * 0.06);
    g.beginPath(); g.arc(cx, cy, r * 0.96, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = hud.drawState + (i * Math.PI) / 4;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62);
      g.lineTo(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86);
      g.stroke();
    }
    g.beginPath(); g.arc(cx + Math.cos(hud.drawState) * r * 0.74, cy + Math.sin(hud.drawState) * r * 0.74, r * 0.1, 0, Math.PI * 2); g.fill();
  }

  drawButton(hud, icon, active) {
    if (!hud) return;
    const g = this.ctx;
    const { x, y, w, h } = hud;
    const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
    const col = active || hud.pressed ? 'rgba(255,128,128,.8)' : 'rgba(255,255,255,.45)';
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, r * 0.08);
    if (icon === 'fire') {
      g.beginPath(); g.arc(cx, cy, r * 0.9, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(cx, cy, r * 0.42, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      g.moveTo(cx - r * 0.7, cy); g.lineTo(cx - r * 0.2, cy); g.moveTo(cx + r * 0.2, cy); g.lineTo(cx + r * 0.7, cy);
      g.moveTo(cx, cy - r * 0.7); g.lineTo(cx, cy - r * 0.2); g.moveTo(cx, cy + r * 0.2); g.lineTo(cx, cy + r * 0.7);
      g.stroke();
      return;
    }
    roundRect(g, x + w * 0.08, y + h * 0.08, w * 0.84, h * 0.84, r * 0.25);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fill(); g.stroke();
    g.fillStyle = col;
    if (icon === 'menu') {
      for (let i = -1; i <= 1; i++) g.fillRect(cx - r * 0.42, cy + i * r * 0.3 - r * 0.06, r * 0.84, r * 0.12);
    } else if (icon === 'scores') {
      // a table: three rows, a number column
      for (let i = 0; i < 3; i++) {
        const ry = cy + (i - 1) * r * 0.36;
        g.beginPath(); g.moveTo(cx - r * 0.5, ry); g.lineTo(cx + r * 0.15, ry); g.stroke();
        g.beginPath(); g.arc(cx + r * 0.42, ry, r * 0.07, 0, Math.PI * 2); g.fill();
      }
    } else if (icon === 'map') {
      g.beginPath();
      g.moveTo(cx - r * 0.45, cy - r * 0.35); g.lineTo(cx - r * 0.15, cy - r * 0.45); g.lineTo(cx + r * 0.15, cy - r * 0.35);
      g.lineTo(cx + r * 0.45, cy - r * 0.45); g.lineTo(cx + r * 0.45, cy + r * 0.35); g.lineTo(cx + r * 0.15, cy + r * 0.45);
      g.lineTo(cx - r * 0.15, cy + r * 0.35); g.lineTo(cx - r * 0.45, cy + r * 0.45); g.closePath(); g.stroke();
    } else if (icon === 'jump') {
      g.beginPath();
      g.moveTo(cx, cy - r * 0.5); g.lineTo(cx + r * 0.42, cy + r * 0.05); g.lineTo(cx + r * 0.16, cy + r * 0.05);
      g.lineTo(cx + r * 0.16, cy + r * 0.45); g.lineTo(cx - r * 0.16, cy + r * 0.45); g.lineTo(cx - r * 0.16, cy + r * 0.05);
      g.lineTo(cx - r * 0.42, cy + r * 0.05); g.closePath(); g.fill();
    } else if (icon === 'next') {
      // next weapon: two chevrons pointing right
      for (const ox of [-0.18, 0.14]) {
        g.beginPath();
        g.moveTo(cx + (ox - 0.14) * r, cy - r * 0.38); g.lineTo(cx + (ox + 0.18) * r, cy); g.lineTo(cx + (ox - 0.14) * r, cy + r * 0.38);
        g.stroke();
      }
    } else if (icon === 'respawn') {
      g.beginPath(); g.arc(cx, cy, r * 0.5, Math.PI * 0.25, Math.PI * 1.85); g.stroke();
      const a = Math.PI * 0.25, ax = cx + Math.cos(a) * r * 0.5, ay = cy + Math.sin(a) * r * 0.5;
      g.beginPath(); g.moveTo(ax + r * 0.18, ay); g.lineTo(ax - r * 0.05, ay - r * 0.2); g.lineTo(ax - r * 0.08, ay + r * 0.12); g.closePath(); g.fill();
    }
  }

  // ---- layout editor (iOS HudEditFrame) -------------------------------------

  /** Open the drag-to-place editor over everything; calls done() when closed. */
  edit(done) {
    this.editing = { done, drag: null, wasRunning: this.running, wasActive: this.active };
    this.running = true;
    this.layout(true);
    document.body.classList.add('touch-editing');
    this.loop();
  }

  editButtons() {
    const m = this.vm();
    return {
      done: { x: this.vx(240) - 70 * m, y: this.vy(160) - 22 * m, w: 64 * m, h: 44 * m },
      reset: { x: this.vx(240) + 6 * m, y: this.vy(160) - 22 * m, w: 64 * m, h: 44 * m },
    };
  }

  editDown(x, y) {
    const b = this.editButtons();
    const hit = (r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    if (hit(b.done)) return this.closeEditor(true);
    if (hit(b.reset)) {
      this.hooks.saveLayout(null);
      for (const t of this.editTfBoxes()) this.hooks.saveTfButton?.(t.id, { at: null });
      if (this.editing) this.editing.tf = null;
      this.layout(true); this.hooks.sound('back'); return;
    }
    for (const hud of [...this.editTfBoxes(), ...Object.values(this.huds)]) {
      if (hud.name === 'weaponSelect') continue;
      if (x >= hud.x && x < hud.x + hud.w && y >= hud.y && y < hud.y + hud.h) {
        this.editing.drag = { hud, dx: hud.x - x, dy: hud.y - y };
        this.hooks.sound('select');
        return;
      }
    }
  }

  /**
   * In a Team Fortress game the editor moves the class's TF buttons too (tftouch.js layout; their
   * places are settings.tfButtons', apart from the layout's). Kept while a drag runs.
   */
  editTfBoxes() {
    if (!this.editing) return [];
    if (this.editing.tf) return this.editing.tf;
    const tf = this.hooks.tf?.(this);
    if (!tf) return (this.editing.tf = []);
    return (this.editing.tf = TfTouch.layout(this, this.hooks.settings(), tf.playerClass(this)).map((b) => ({ ...b, name: `tf-${b.id}`, tf: true })));
  }

  editMove(t) {
    const d = this.editing?.drag;
    if (!d) return;
    const hud = d.hud;
    hud.x = Math.min(Math.max(0, t.x + d.dx), this.w - hud.w);
    hud.y = Math.min(Math.max(0, t.y + d.dy), this.h - hud.h);
    // magnet: the paired stick follows when dropped on the same spot
    const partner = this.hooks.settings().touchScheme === 0 ? this.huds.turnStick : this.huds.sideStick;
    if (hud === this.huds.forwardStick && partner) { partner.x = hud.x; partner.y = hud.y; }
  }

  editUp() {
    if (!this.editing?.drag) return;
    const hud = this.editing.drag.hud;
    this.editing.drag = null;
    this.hooks.sound('adjust');
    if (hud.tf) {             // (a TF button: its own place in settings.tfButtons)
      this.hooks.saveTfButton?.(hud.id, { at: [((hud.x + hud.w / 2) * VW) / this.w, ((hud.y + hud.h / 2) * VH) / this.h] });
      return;
    }
    const spots = {};
    for (const hud of Object.values(this.huds)) {
      spots[hud.name] = [((hud.x + hud.w / 2) * VW) / this.w, ((hud.y + hud.h / 2) * VH) / this.h];
    }
    this.hooks.saveLayout({ scheme: this.hooks.settings().touchScheme, spots });
    this.layoutKey = this.key();
  }

  closeEditor() {
    const ed = this.editing, done = ed?.done;
    this.editing = null;
    document.body.classList.remove('touch-editing');
    this.clear();
    // Back as they were: a game's controls (opened from its pause menu) keep running in their new
    // places; from the title menus they stop. (They used to stop whenever the game was paused,
    // and stayed hidden after resuming until the next game.)
    if (ed?.wasRunning && document.body.dataset.state !== 'title') {
      this.running = true;
      this.touches.clear();
      this.layout(true);
      this.setActive(ed.wasActive);
      this.loop();
    } else {
      this.running = false;
    }
    this.hooks.sound('back');
    done?.();
  }

  drawEditor() {
    const g = this.ctx;
    this.layout(false);
    this.clear();
    g.fillStyle = 'rgb(32,32,32)';
    g.fillRect(0, 0, this.w, this.h);
    const title = this.hooks.smallText('Drag the controls');
    if (title) {
      const lh = 8 * this.vm() * 1.5, lw = (title.width / title.height) * lh;
      g.imageSmoothingEnabled = false;
      g.drawImage(title, (this.w - lw) / 2, this.vy(14), lw, lh);
    }
    g.fillStyle = 'rgba(255,255,255,.08)';
    g.fillRect(0, this.vy(BOTTOM), this.w, this.h - this.vy(BOTTOM));   // status bar area
    const H = this.huds;
    const single = H.turnStick && H.forwardStick && H.turnStick.x === H.forwardStick.x && H.turnStick.y === H.forwardStick.y;
    this.drawStick(H.forwardStick, single ? 'single' : 'move');
    if (H.turnStick && !single) this.drawStick(H.turnStick, 'turn');
    if (H.turnRotor) this.drawRotor(H.turnRotor);
    this.drawFloatStick(H.moveStick, this.hooks.settings());
    this.drawButton(H.fire, 'fire');
    this.drawFireStick(H.fireStick);
    this.drawButton(H.jump, 'jump');
    this.drawButton(H.next, 'next');
    this.drawButton(H.menu, 'menu');
    this.drawButton(H.map, 'scores');
    const tf = this.hooks.tf?.(this);
    for (const t of this.editTfBoxes()) tf?.drawButton(this, t);
    const b = this.editButtons();
    for (const [k, r] of Object.entries(b)) {
      roundRect(g, r.x, r.y, r.w, r.h, 6); g.fillStyle = 'rgba(0,0,0,.5)'; g.fill();
      g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 2; g.stroke();
      const lab = this.hooks.smallText(k === 'done' ? 'Done' : 'Reset');
      if (lab) {
        const lh = r.h * 0.36, lw = (lab.width / lab.height) * lh;
        g.drawImage(lab, r.x + (r.w - lw) / 2, r.y + (r.h - lh) / 2, lw, lh);
      }
    }
  }
}

function inside(px, py, x, y, w, h) { return px >= x && px < x + w && py >= y && py < y + h; }

/**
 * The fire stick in a scheme's layout (settings.touchFireStick): 'extra', a stick of its own to the
 * left of the right-hand controls; 'swap', in the right stick's place (Dual thumbpad's turn stick,
 * the direction wheel), or Fire's where there is none (Single thumbpad, Modern).
 */
export function fireStickLayout(L, s) {
  const mode = s.touchFireStick;
  if (mode !== 'extra' && mode !== 'swap') return L;
  const out = { ...L };
  if (mode === 'extra') {
    out.fireStick = [290, 150, 96];
    return out;
  }
  const single = L.turnStick && L.forwardStick && L.turnStick[0] === L.forwardStick[0] && L.turnStick[1] === L.forwardStick[1];
  const from = L.turnRotor ? 'turnRotor' : L.turnStick && !single ? 'turnStick' : 'fire';
  const [x, y, size] = L[from];
  const d = Math.max(size, 96), h = d / 2;
  out.fireStick = [Math.min(Math.max(x, h), VW - h), Math.min(Math.max(y, h), BOTTOM - h), d];   // (whole on the screen)
  delete out[from];
  return out;
}

// Look speeds as factors (5: 1x): Horizontal and Vertical look speed (settings.js)
const lookH = (s) => (s.touchLookH ?? s.touchLook ?? 5) / 5;
const lookV = (s) => (s.touchLookV ?? s.touchLook ?? 5) / 5;

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

function canvasOf(img) {  // (ShareDoom's, for WAD sprites: unused here)
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(img.width, img.height);
  new Uint32Array(id.data.buffer).set(img.rgba);
  ctx.putImageData(id, 0, 0);
  return c;
}
