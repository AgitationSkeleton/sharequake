// Team Fortress on the touch controls (one player's: src/input/touch.js calls update() every frame):
//
//   - TF's menus are centerprints answered with impulses (TF 2.9 QuakeWorld progs: Menu_Team,
//     Menu_Class, Menu_Spy, Menu_Spy_Skin, Menu_Spy_Color, Menu_Engineer...). The engine keeps the
//     centerprint on screen as text (cl_screen.c sharequake_centerprint); when it is one of those
//     menus, a picker comes up over the game with tappable choices, and a choice sends the impulse
//     the menu asks for (its own numbers, read from the menu, so its variants all work):
//       team: Blue, Red (Yellow, Green on maps with them), Auto
//       class: each class's TF skin on the player model, in the player's team colours (skinpic.js)
//       spy (disguise): the nine classes in the colours of the team chosen on a row above (the enemy
//         team to start with, as TF2's), plus feign and reset; a pick runs TF's two menus in turn
//         (Change Skin, then Change Color)
//       engineer (build): the dispenser and the sentry gun drawn from TF's own models (its
//         fortress/pak0.pak, read at run time: nothing of TF's is in the repository), detonate options
//       any other TF menu (Action:, Use Dispenser:, Drop): its options as a list
//   - TF's binds as buttons in a row along the top: Reload, Grenade 1 and 2 (held: pull the pin,
//     let go to throw), Medic! (saveme), Class (changeclass: the class picker), and the class's own:
//     the spy's Disguise (the disguise picker) and Feign, the engineer's Build (the build picker),
//     the demoman's Detpack (held, +det5) and Detonate pipebombs, the sniper's Zoom (special), Discard.
//     The class: the skin TF gives the player at a spawn (its stuffcmd "skin tf_..."), or the class
//     details it prints then ("SPY Details:"); a spy's disguise changes the skin while alive, a new
//     class only comes with a spawn (the player's health, sharequake_stat, tells the two apart).

import { skinIcon, readMdl, drawModel } from '../shell/skinpic.js';
import { readPak } from '../content/pak.js';
import { tfPak, sharewarePak } from '../content/loader.js';

// [id, name, skin]: TF's classes, in its class menu's order (1..9)
const CLASSES = [['scout', 'Scout', 'tf_scout'], ['sniper', 'Sniper', 'tf_snipe'], ['soldier', 'Soldier', 'tf_sold'],
  ['demoman', 'Demoman', 'tf_demo'], ['medic', 'Medic', 'tf_medic'], ['hwguy', 'Heavy', 'tf_hwguy'],
  ['pyro', 'Pyro', 'tf_pyro'], ['spy', 'Spy', 'tf_spy'], ['engineer', 'Engineer', 'tf_eng']];
// a menu line's word -> class (the class menu's HWGuy, the spy's skin menu's Hvwep)
const WORD_CLASS = { scout: 'scout', sniper: 'sniper', soldier: 'soldier', demoman: 'demoman', medic: 'medic',
  hwguy: 'hwguy', hvwep: 'hwguy', pyro: 'pyro', spy: 'spy', engineer: 'engineer' };
const DETAILS = { SCOUT: 'scout', SNIPER: 'sniper', SOLDIER: 'soldier', 'DEMOLITIONS MAN': 'demoman', MEDIC: 'medic',
  'HEAVY WEAPONS GUY': 'hwguy', PYRO: 'pyro', SPY: 'spy', ENGINEER: 'engineer' };
const SKIN_CLASS = Object.fromEntries(CLASSES.map(([id, , skin]) => [skin, id]));
// TF's teams (TeamFortress_TeamGetColor): number, name, colour (shirt and pants), the team cvar
const TEAMS = [[1, 'Blue', 13, 'blue'], [2, 'Red', 4, 'red'], [3, 'Yellow', 12, 'yell'], [4, 'Green', 11, 'gren']];
const UI = { team: 0, skin: 1, top: 2, bottom: 3 };          // sharequake_userinfo's keys

/** A TF menu in a centerprint's text: { kind, opts: [{ n, label }] } or null. */
export function parseMenu(text) {
  if (!text) return null;
  const opts = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d)\s+(\S.*?)\s*$/.exec(line);
    if (m) opts.push({ n: +m[1], label: m[2] });
  }
  const has = (re) => opts.some((o) => re.test(o.label));
  let kind = null;
  if (/Choose Your Team/.test(text)) kind = 'team';
  else if (/Choose Your Class/.test(text)) kind = 'class';
  else if (/Change Skin to:/.test(text)) kind = 'spyskin';
  else if (/Change Color to the Same Color/.test(text)) kind = 'spycolor';
  else if (/^\s*Action:/.test(text) && has(/Change Skin/)) kind = 'spy';
  else if (/^\s*Action:/.test(text) && has(/Build|Detonate/)) kind = 'build';
  else if (/^\s*(Action:|Use Dispenser:|Drop)/.test(text) && opts.length >= 2) kind = 'menu';
  return kind ? { kind, opts } : null;
}

const impulse = (n) => `impulse ${n === 0 ? 10 : n}`;     // (the menus' 0: impulse 10)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class TfTouch {
  /** app: the shell (engine, game, index, touch); host: the game area (the pickers go over it). */
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.buttons = new Map();        // id -> hud (touch.js holdButton's)
    this.seq = -1;                   // the engine's centerprint count when last read
    this.text = '';
    this.menu = null;                // the TF menu on screen: { kind, opts, seq }
    this.answered = -1;              // the centerprint answered last (its picker stays down)
    this.answeredAt = 0;
    this.script = null;              // a choice going through more than one menu (the spy's disguise)
    this.pick = null;                // the picker on screen: { kind, el }
    this.cls = null;                 // the player's class (poll)
    this.skin = null;
    this.deadAt = null;
    this.disguiseTeam = null;
    this.looping = false;
    style();
  }

  /** On for the one-player touch controls in a Team Fortress game. */
  wanted(tc) { return tc.seat === null && this.app.game?.game === 'tf' && !!this.app.engine?.running; }

  get picking() { return !!this.pick || !!this.script; }

  /** A new game: forget the last one's state. */
  reset() {
    this.seq = -1; this.text = ''; this.menu = null; this.answered = -1; this.cls = null; this.skin = null; this.deadAt = null;
    this.disguiseTeam = null; this.script = null; this.close();
    for (const b of this.buttons.values()) if (b.held) this.app.engine?.command(`-${b.cmd.slice(1)}`);
    this.buttons.clear();
  }

  // ---- the engine ------------------------------------------------------------------------------

  mod() { return this.app.engine?.running ? this.app.engine.mod : null; }

  /** A string the engine hands out a character at a time. */
  static read(f, ...args) {
    let s = '';
    for (let i = 0; i < 1024; i++) {
      const c = f(...args, i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  userinfo(key) {
    const m = this.mod();
    return m?._sharequake_userinfo ? TfTouch.read(m._sharequake_userinfo, 0, UI[key]) : '';
  }

  /** The centerprint on screen, and what TF menu it is (this.menu). */
  poll() {
    const m = this.mod();
    if (!m?._sharequake_centerprint) { this.menu = null; return; }
    const seq = m._sharequake_centerprint(0, -1);
    const up = !!m._sharequake_centerprint(0, 0);
    if (seq !== this.seq) {
      this.seq = seq;
      this.text = TfTouch.read(m._sharequake_centerprint, 0);
      const d = /^\s*([A-Z][A-Z ]+?) Details:/.exec(this.text);
      if (d && DETAILS[d[1]]) this.cls = DETAILS[d[1]];
    }
    const menu = up ? parseMenu(this.text) : null;
    this.menu = menu ? { ...menu, seq } : null;
    // the class, from the skin: a new skin after a death (or the first) is a new class; while alive
    // a spy's skin is his disguise
    // (TF's skin for the new class comes a moment after the spawn: a few seconds' grace)
    const hp = m._sharequake_stat ? m._sharequake_stat(0, 0) : null;
    if (hp !== null && hp <= 0) this.deadAt = performance.now();
    const skin = this.userinfo('skin');
    if (skin !== this.skin) {
      const c = SKIN_CLASS[skin];
      const spawned = performance.now() - (this.deadAt ?? -1e9) < 5000;
      if (c && (spawned || !this.cls || this.cls !== 'spy')) this.cls = c;
      this.skin = skin;
    }
  }

  /** The player's class (poll), else the touch engine's guess. */
  playerClass(tc) {
    return this.cls || tc.eng.tfClass?.() || null;
  }

  /** The player's team number (1..4), from the team TF sets, or 0. */
  team() {
    const t = this.userinfo('team').toLowerCase();
    const row = TEAMS.find((r) => r[3] === t || r[1].toLowerCase() === t);
    return row ? row[0] : 0;
  }

  cmd(tc, text) { tc.eng.command(text); }

  // ---- every frame (touch.js) --------------------------------------------------------------------

  /** Polls TF's menus, runs the buttons; returns the buttons' boxes (touch.js leaves their touches alone). */
  update(tc, eng, s) {
    this.tc = tc;
    this.idle = 0;
    this.loop();
    this.poll();
    this.picker(tc);
    if (this.picking) return [];
    return this.runButtons(tc, s);
  }

  /** Between frames of the controls (paused, dead): let go of held buttons; keep the picker in step. */
  loop() {
    if (this.looping) return;
    this.looping = true;
    const step = () => {
      const tc = this.tc;
      if (!tc || !this.wanted(tc) || !tc.active || !tc.running) { this.looping = false; this.releaseAll(tc); this.close(); return; }
      // (no frame of the controls for a while: paused, dead, the weapon picker: let go, hide the picker)
      const stale = ++this.idle > 3;          // (frames, not time: a slow frame is no pause)
      if (stale) this.releaseAll(tc);
      if (this.pick) this.pick.el.style.display = stale ? 'none' : '';
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  releaseAll(tc) {
    for (const b of this.buttons.values()) {
      if (b.held) { b.held = false; if (tc) this.cmd(tc, `-${b.cmd.slice(1)}`); }
      b.touch = null;
    }
  }

  /** The buttons for a class: [id, label, command] (a + command is held). */
  /** Every button any class has, for Options: [id, label]. */
  static allButtons() {
    return [['reload', 'Reload'], ['gren1', 'Gren 1'], ['gren2', 'Gren 2'], ['saveme', 'Medic!'], ['class', 'Class'],
      ['special', 'Special (zoom, medikit...)'], ['disguise', 'Disguise'], ['feign', 'Feign'], ['build', 'Build'],
      ['det5', 'Detpack'], ['detpipe', 'Det pipes'], ['discard', 'Discard']];
  }

  static buttonsFor(cls) {
    const out = [['reload', 'Reload', 'reload'], ['gren1', 'Gren 1', '+gren1'], ['gren2', 'Gren 2', '+gren2'],
      ['saveme', 'Medic!', 'saveme'], ['class', 'Class', 'changeclass']];
    const own = {
      spy: [['disguise', 'Disguise', 'disguise'], ['feign', 'Feign', 'feign']],
      engineer: [['build', 'Build', 'build']],
      demoman: [['det5', 'Detpack', '+det5'], ['detpipe', 'Det pipes', 'detpipe']],
      sniper: [['special', 'Zoom', 'special']],
      medic: [['special', 'Medikit', 'special']],
      hwguy: [['special', 'Cannon', 'special']],
      scout: [['special', 'Scanner', 'special']],
    }[cls] || [];
    return [...out, ...own, ['discard', 'Discard', 'discard']];
  }

  /**
   * Where a class's buttons go: [{ id, label, cmd, x, y, w, h }] in the controls' pixels, those shown
   * only (Options > Touch Controls > Team Fortress buttons: each shown or hidden, its size, and its
   * place from the layout editor, settings.tfButtons). Unmoved: two rows along the top, between
   * Menu / Scores on the left and Jump / Fire on the right.
   */
  static layout(tc, s, cls) {
    const own = s.tfButtons || {};
    const list = TfTouch.buttonsFor(cls).filter(([id]) => own[id]?.on !== false);
    const m = tc.vm(), perRow = 5;
    return list.map(([id, label, cmd], i) => {
      const size = 34 * m * (own[id]?.size || 1);
      const row = (i / perRow) | 0, col = i % perRow;
      const [vx, vy] = Array.isArray(own[id]?.at) ? own[id].at : [122 + col * 40, 22 + row * 40];
      // (always whole on the screen: a Large one on the top row, one moved to an edge)
      const x = Math.min(Math.max(0, tc.vx(vx) - size / 2), tc.w - size), y = Math.min(Math.max(0, tc.vy(vy) - size / 2), tc.h - size);
      return { id, label, cmd, x, y, w: size, h: size };
    });
  }

  runButtons(tc, s) {
    const list = TfTouch.layout(tc, s, this.playerClass(tc));
    const ids = new Set(list.map((b) => b.id));
    for (const [id, b] of this.buttons) if (!ids.has(id)) { if (b.held) this.cmd(tc, `-${b.cmd.slice(1)}`); this.buttons.delete(id); }
    const boxes = [];
    list.forEach(({ id, label, cmd, x, y, w, h }) => {
      const b = this.buttons.get(id) || { name: `tf-${id}`, id, touch: null, held: false };
      this.buttons.set(id, b);
      Object.assign(b, { label, cmd, x, y, w, h });
      boxes.push(b);
      const t = tc.holdButton(b);
      if (cmd.startsWith('+')) {
        if (t && !b.held) { b.held = true; this.cmd(tc, cmd); }
        else if (!t && b.held) { b.held = false; this.cmd(tc, `-${cmd.slice(1)}`); }
      } else if (b.fresh) this.cmd(tc, cmd);
      this.drawButton(tc, b);
    });
    return boxes;
  }

  drawButton(tc, b) {
    const g = tc.ctx, r = b.w / 2;
    const col = b.pressed ? 'rgba(255,128,128,.8)' : 'rgba(255,255,255,.45)';
    g.save();
    g.beginPath();
    if (g.roundRect) g.roundRect(b.x, b.y, b.w, b.h, r * 0.3); else g.rect(b.x, b.y, b.w, b.h);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fill();
    g.strokeStyle = col; g.lineWidth = Math.max(2, r * 0.08); g.stroke();
    const lab = tc.hooks.smallText?.(b.label);
    if (lab) {
      // the label fitted inside, a line of Quake's small font
      const lh = Math.min(b.h * 0.3, (b.w * 0.86) * lab.height / lab.width), lw = lab.width / lab.height * lh;
      g.imageSmoothingEnabled = false;
      g.drawImage(lab, b.x + (b.w - lw) / 2, b.y + (b.h - lh) / 2, lw, lh);
    }
    g.restore();
  }

  // ---- the pickers --------------------------------------------------------------------------------

  /** Up for a TF menu on screen that has not been answered (or answered over a second ago). */
  picker(tc) {
    const menu = this.menu, now = performance.now();
    if (this.script) return;
    if (menu) this.menuAt = now;
    // (TF puts its menus up again every so often: a moment between two is no reason to close)
    if (!menu) { if (this.pick && now - (this.menuAt || 0) > 1200) this.close(); return; }
    if (menu.seq <= this.answered || now - this.answeredAt < 700) return;
    if (menu.kind === 'spyskin' || menu.kind === 'spycolor') {
      // (one of the spy's two menus reached some other way: the disguise picker answers both)
      if (this.pick?.kind !== 'spy') this.open(tc, 'spy', menu);
      return;
    }
    const kind = menu.kind;
    const key = `${kind}|${menu.opts.map((o) => o.n).join('|')}`;
    if (this.pick?.key === key) return;
    this.open(tc, kind, menu, key);
  }

  close() {
    if (!this.pick) return;
    this.pick.el.remove();
    this.pick = null;
  }

  /** Answer the menu: the picker goes, and stays down for this menu. */
  answer(tc, text) {
    this.answered = this.seq;
    this.answeredAt = performance.now();
    this.close();
    if (text) this.cmd(tc, text);
  }

  open(tc, kind, menu, key = kind) {
    this.close();
    const el = document.createElement('div');
    el.className = 'tf-pick';
    el.dataset.kind = kind;
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'contextmenu']) el.addEventListener(ev, (e) => e.stopPropagation());
    // a tap: where the finger (or mouse) lifts, on a tile (not click: TF puts its menu up again
    // every so often, and a tile rebuilt under the finger lost the click)
    el.addEventListener('pointerup', (e) => {
      const b = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.tf-tile');
      if (b?.tap && el.contains(b)) { e.preventDefault(); b.tap(); }
    });
    this.host.append(el);
    this.pick = { kind, el, key, shownAt: performance.now() };
    const r = this.host.getBoundingClientRect();
    this.unit = Math.max(8, Math.min(r.height / 4.2, r.width / 7.2));   // a tile's picture height, in CSS pixels
    if (kind === 'team') this.teamPicker(tc, el, menu);
    else if (kind === 'class') this.classPicker(tc, el, menu);
    else if (kind === 'spy') this.spyPicker(tc, el, menu);
    else if (kind === 'build') this.buildPicker(tc, el, menu);
    else this.listPicker(tc, el, menu);
  }

  title(el, text) {
    const t = document.createElement('div');
    t.className = 'tf-title';
    t.textContent = text;
    el.append(t);
  }

  row(el, cls = '') {
    const r = document.createElement('div');
    r.className = `tf-row ${cls}`;
    el.append(r);
    return r;
  }

  /** A tappable tile: a picture (a canvas, or a colour) over a name. */
  tile(row, name, pic, onTap, data = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tf-tile';
    Object.assign(b.dataset, data);
    if (pic) b.append(pic);
    const l = document.createElement('span');
    l.textContent = name;
    b.append(l);
    b.tap = onTap;
    row.append(b);
    return b;
  }

  /** A character of Quake's small font (gfx conchars, through the touch controls), h pixels tall. */
  glyph(tc, ch, h) {
    const src = tc.hooks.smallText?.(ch);
    if (!src) return null;
    const c = document.createElement('canvas');
    const k = Math.max(1, Math.floor(h / src.height));
    c.width = src.width * k; c.height = src.height * k;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(src, 0, 0, c.width, c.height);
    c.className = 'tf-glyph';
    c.style.width = `${(h * src.width) / src.height}px`; c.style.height = `${h}px`;
    c.style.imageRendering = 'pixelated';
    return c;
  }

  /**
   * A picture in a box of a set size (every tile of a picker the same, whatever its picture), centred.
   * A question mark (Random, Auto) in Quake's font, smaller than the box, when pic is '?'.
   */
  boxed(tc, pic, w, h) {
    const box = document.createElement('div');
    box.className = 'tf-pic';
    box.style.width = `${w}px`; box.style.height = `${h}px`;
    if (pic === '?') pic = this.glyph(tc, '?', Math.round(Math.min(w, h) * 0.5)) || null;
    if (pic) box.append(pic);
    return box;
  }

  teamPicker(tc, el, menu) {
    this.title(el, 'Choose your team');
    const row = this.row(el, 'tf-even');
    const ph = Math.round(this.unit * 0.9), pw = Math.round(ph * 0.8);
    el.style.setProperty('--tf-tile-w', `${Math.round(this.unit * 1.05)}px`);
    const teams = menu.opts.filter((o) => o.n >= 1 && o.n <= 5 && !/bind/i.test(o.label));
    this.teamCount = teams.filter((o) => o.n <= 4).length || this.teamCount;
    for (const o of teams) {
      const t = TEAMS.find((x) => x[0] === o.n);
      const name = t ? t[1] : /auto/i.test(o.label) ? 'Auto' : o.label;
      // (a team: the default player in its colours, as the class picker's; Auto: a question mark)
      const pic = this.boxed(tc, t ? skinIcon(this.app, '', { h: ph, top: t[2], bottom: t[2], frame: 0.7 }) : '?', pw, ph);
      this.tile(row, name, pic, () => this.answer(tc, impulse(o.n)), { n: o.n, team: name.toLowerCase() });
    }
  }

  /** The player's colours (TF's team colours once in a team), for the class pictures. */
  colours() {
    const top = parseInt(this.userinfo('top'), 10), bottom = parseInt(this.userinfo('bottom'), 10);
    if (Number.isFinite(bottom)) return [Number.isFinite(top) ? top : bottom, bottom];
    const t = TEAMS.find((x) => x[0] === this.team());
    return t ? [t[2], t[2]] : [0, 0];
  }

  classPicker(tc, el, menu) {
    this.title(el, 'Choose your class');
    const [top, bottom] = this.colours();
    const opts = menu.opts;
    const half = Math.ceil(opts.length / 2);
    const rows = [this.row(el, 'tf-even'), this.row(el, 'tf-even')];
    // every tile the same: the class picture (or Random's question mark, smaller) in a box of one size
    const ph = Math.round(this.unit * 0.9), pw = Math.round(ph * 0.8);
    el.style.setProperty('--tf-tile-w', `${Math.round(this.unit * 1.05)}px`);
    opts.forEach((o, i) => {
      const word = o.label.split(/\s+/)[0].toLowerCase();
      const cls = CLASSES.find((c) => c[0] === WORD_CLASS[word]);
      const pic = cls ? skinIcon(this.app, cls[2], { h: ph, top, bottom, frame: 0.7 }) : /random/i.test(o.label) ? '?' : null;
      this.tile(rows[i < half ? 0 : 1], cls ? cls[1] : /random/i.test(o.label) ? 'Random' : o.label, this.boxed(tc, pic, pw, ph),
        () => this.answer(tc, impulse(o.n)), { n: o.n, cls: cls ? cls[0] : word });
    });
  }

  /** The spy's disguise: a team row (TF2's), the nine classes in that team's colours, feign and reset. */
  spyPicker(tc, el, menu) {
    this.title(el, 'Disguise');
    const mine = this.team();
    const count = Math.max(2, this.teamCount || 2);
    if (!this.disguiseTeam) this.disguiseTeam = mine === 1 ? 2 : mine === 2 ? 1 : 2;      // (the enemy's, to start)
    const teamRow = this.row(el, 'tf-teams');
    const grid = [this.row(el, 'tf-even'), this.row(el, 'tf-even')];
    el.style.setProperty('--tf-tile-w', `${Math.round(this.unit * 1.0)}px`);
    const draw = () => {
      teamRow.querySelectorAll('.tf-tile').forEach((b) => b.classList.toggle('on', +b.dataset.n === this.disguiseTeam));
      grid.forEach((r) => { r.textContent = ''; });
      const colour = TEAMS.find((t) => t[0] === this.disguiseTeam)[2];
      CLASSES.forEach(([id, name, skin], i) => {
        const pic = skinIcon(this.app, skin, { h: Math.round(this.unit * 0.8), top: colour, bottom: colour, frame: 0.7 });
        this.tile(grid[i < 5 ? 0 : 1], name, pic, () => this.disguise(tc, i + 1, this.disguiseTeam), { n: i + 1, cls: id });
      });
    };
    for (const [n, name, colour] of TEAMS.slice(0, count)) {
      this.tile(teamRow, name + (n === mine ? ' (own)' : ''), skinIcon(this.app, '', { h: Math.round(this.unit * 0.4), top: colour, bottom: colour, frame: 0.35 }),
        () => { this.disguiseTeam = n; draw(); }, { n, team: name.toLowerCase() });
    }
    const opts = menu.kind === 'spy' ? menu.opts : [];
    const extra = this.row(el, 'tf-small');
    for (const o of opts.filter((x) => /Feign|Reset/.test(x.label))) {
      this.tile(extra, o.label, null, () => this.answer(tc, impulse(o.n)), { n: o.n });
    }
    const none = opts.find((x) => /Nothing/.test(x.label));
    this.tile(extra, 'Cancel', null, () => this.answer(tc, none ? impulse(none.n) : ''), { n: none ? none.n : '' });
    draw();
  }

  /** Disguise as class c (1..9) of team t: TF's Change Skin menu, then its Change Color one. */
  async disguise(tc, c, t) {
    this.answer(tc, '');
    const run = (this.script = {});
    const step = async (want, text, open) => {
      // the menu wanted on screen (opening it first if asked), then the answer
      if (open && this.menu?.kind !== want) {
        this.cmd(tc, open);
        if (!await this.waitMenu(want, run)) return false;
      }
      if (this.menu?.kind !== want && !await this.waitMenu(want, run)) return false;
      const seq = this.menu.seq;
      this.cmd(tc, text);
      await this.waitAnswered(seq, run);
      return this.script === run;
    };
    try {
      if (await step('spy', impulse(1), 'disguise') && await step('spyskin', impulse(c))) {
        // (TF takes a moment going undercover: the disguise menu asked for meanwhile calls it off)
        await this.waitText(/now disguised/i, run);
        if (this.script === run && await step('spy', impulse(2), 'disguise')) await step('spycolor', impulse(t));
      }
    } finally {
      if (this.script === run) this.script = null;
      this.answered = this.seq;
      this.answeredAt = performance.now();
    }
  }

  /** Until a TF menu of a kind is on screen (true), or 3 seconds (false). */
  async waitMenu(kind, run) {
    for (let t = performance.now(); performance.now() - t < 3000 && this.script === run;) {
      this.poll();
      if (this.menu?.kind === kind) return true;
      await sleep(50);
    }
    return false;
  }

  /** Until a centerprint says something (true), or 8 seconds (false). */
  async waitText(re, run) {
    for (let t = performance.now(); performance.now() - t < 8000 && this.script === run;) {
      this.poll();
      if (re.test(this.text)) return true;
      await sleep(50);
    }
    return false;
  }

  /** Until the menu answered is gone (TF clears it, or puts up the next), at most 2 seconds. */
  async waitAnswered(seq, run) {
    for (let t = performance.now(); performance.now() - t < 2000 && this.script === run;) {
      this.poll();
      if (!this.menu || this.menu.seq !== seq) return;
      await sleep(50);
    }
  }

  buildPicker(tc, el, menu) {
    this.title(el, 'Build');
    const row = this.row(el), extra = this.row(el, 'tf-small');
    for (const o of menu.opts) {
      const what = /Sentry/i.test(o.label) ? 'sentry' : /Dispenser/i.test(o.label) ? 'dispenser' : null;
      if (/^Build/i.test(o.label) && what) {
        this.tile(row, what === 'sentry' ? 'Sentry gun' : 'Dispenser', buildingPic(this.app, what, this.unit * 1.1),
          () => this.answer(tc, impulse(o.n)), { n: o.n, build: what });
      } else if (!/Nothing/.test(o.label)) {
        this.tile(extra, o.label.replace('Remotely ', ''), null, () => this.answer(tc, impulse(o.n)), { n: o.n });
      }
    }
    const none = menu.opts.find((x) => /Nothing/.test(x.label));
    this.tile(extra, 'Cancel', null, () => this.answer(tc, none ? impulse(none.n) : ''), { n: none ? none.n : '' });
  }

  /** Any other TF menu: its options as a list. */
  listPicker(tc, el, menu) {
    const head = this.text.split('\n')[0].trim().replace(/:$/, '');
    this.title(el, head || 'Choose');
    const list = this.row(el, 'tf-list');
    for (const o of menu.opts) this.tile(list, o.label, null, () => this.answer(tc, impulse(o.n)), { n: o.n });
  }
}

// ---- pictures ---------------------------------------------------------------------------------

const buildings = new Map();       // 'sentry' | 'dispenser' -> Promise<{ canvas }>
/**
 * TF's sentry gun (its base and turret together) or dispenser, from TF's own models, as a canvas
 * h CSS pixels high (painted when drawn; a plain shape if TF's pak cannot be read).
 */
export function buildingPic(app, what, h) {
  const dpr = window.devicePixelRatio || 1;
  const H = Math.round(h * dpr), W = Math.round(H * 1.2);
  const el = document.createElement('canvas');
  el.width = W; el.height = H;
  el.style.width = `${W / dpr}px`; el.style.height = `${H / dpr}px`;
  el.className = 'tf-build';
  el.dataset.build = what;
  if (!buildings.has(what)) {
    const p = (async () => {
      const tf = readPak(await tfPak(app.index));
      const pal = readPak(await sharewarePak(app.index)).get('gfx/palette.lmp');
      const parts = what === 'sentry' ? ['progs/turrbase.mdl', 'progs/turrgun.mdl'] : ['progs/disp.mdl'];
      const mdls = parts.map((n) => { const d = tf.get(n); if (!d) throw new Error(`no ${n}`); return readMdl(d.slice(), 0); });
      return { mdl: merge(mdls), pal: pal.slice() };
    })();
    p.catch(() => buildings.delete(what));
    buildings.set(what, p);
  }
  buildings.get(what).then(({ mdl, pal }) => {
    const tex = { w: mdl.sw, h: mdl.sh, rgb: new Uint8Array(mdl.sw * mdl.sh * 3), glow: new Uint8Array(mdl.sw * mdl.sh), whole: false };
    for (let i = 0; i < mdl.sw * mdl.sh; i++) {
      const c = mdl.skin[i];
      tex.rgb.set(pal.subarray(c * 3, c * 3 + 3), i * 3);
      tex.glow[i] = c >= 224 ? 1 : 0;
    }
    el.getContext('2d').putImageData(new ImageData(drawModel(mdl, tex, W, H, { yaw: 40, pitch: 18, frame: 1, crop: false }), W, H), 0, 0);
    el.dataset.ready = '1';
  }, (e) => {
    el.dataset.failed = String(e?.message || e);
    plainBuilding(el.getContext('2d'), what, W, H);
  });
  return el;
}

/**
 * Models (readMdl's) as one: each triangle its own three corners (the seam's back half already
 * moved over), the skins stacked into one texture, each next model set on top of the one before
 * (the sentry's turret on its base).
 */
function merge(mdls) {
  const sw = Math.max(...mdls.map((m) => m.sw)), sh = mdls.reduce((a, m) => a + m.sh, 0);
  const nt = mdls.reduce((a, m) => a + m.nt, 0), nv = nt * 3;
  const skin = new Uint8Array(sw * sh), verts = new Float32Array(nv * 3), st = new Int32Array(nv * 3), tris = new Int32Array(nt * 4);
  let v = 0, t = 0, top = 0, z = null;
  for (const m of mdls) {
    for (let y = 0; y < m.sh; y++) skin.set(m.skin.subarray(y * m.sw, (y + 1) * m.sw), (top + y) * sw);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < m.nv; i++) { lo = Math.min(lo, m.verts[i * 3 + 2]); hi = Math.max(hi, m.verts[i * 3 + 2]); }
    const dz = z === null ? 0 : z - lo - 2;          // (sat on the one below, a little sunk in)
    for (let k = 0; k < m.nt; k++) {
      const front = m.tris[k * 4];
      tris[t * 4] = 1;
      for (let j = 0; j < 3; j++) {
        const q = m.tris[k * 4 + 1 + j];
        verts[v * 3] = m.verts[q * 3]; verts[v * 3 + 1] = m.verts[q * 3 + 1]; verts[v * 3 + 2] = m.verts[q * 3 + 2] + dz;
        st[v * 3] = 0;
        st[v * 3 + 1] = m.st[q * 3 + 1] + (m.st[q * 3] && !front ? m.sw / 2 : 0);
        st[v * 3 + 2] = m.st[q * 3 + 2] + top;
        tris[t * 4 + 1 + j] = v++;
      }
      t++;
    }
    z = hi + dz;
    top += m.sh;
  }
  return { sw, sh, skin, st, tris, verts, nv, nt, flash: null };
}

/** A plain drawing (no TF pak to read): a box with a gun on top, or a box with a cross. */
function plainBuilding(g, what, W, H) {
  g.fillStyle = '#777'; g.strokeStyle = '#ddd'; g.lineWidth = Math.max(1, W / 40);
  if (what === 'sentry') {
    g.fillRect(W * 0.3, H * 0.6, W * 0.4, H * 0.3); g.strokeRect(W * 0.3, H * 0.6, W * 0.4, H * 0.3);
    g.fillRect(W * 0.35, H * 0.35, W * 0.3, H * 0.22); g.fillRect(W * 0.6, H * 0.42, W * 0.3, H * 0.07);
  } else {
    g.fillRect(W * 0.25, H * 0.25, W * 0.5, H * 0.65); g.strokeRect(W * 0.25, H * 0.25, W * 0.5, H * 0.65);
    g.fillStyle = '#c33'; g.fillRect(W * 0.45, H * 0.38, W * 0.1, H * 0.3); g.fillRect(W * 0.38, H * 0.48, W * 0.24, H * 0.1);
  }
}

let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
#game .tf-pick { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 1.2vmin; background: rgba(0,0,0,.55); touch-action: none; user-select: none;
  font: bold clamp(10px, 3.2vmin, 18px) sans-serif; color: #e9dcc0; }
#game .tf-pick .tf-title { font-size: 130%; letter-spacing: .05em; text-shadow: 0 2px 0 #000; }
#game .tf-pick .tf-row { display: flex; gap: 1.2vmin; justify-content: center; flex-wrap: wrap; }
#game .tf-pick .tf-tile { display: flex; flex-direction: column; align-items: center; gap: .4vmin; padding: .8vmin 1vmin;
  min-width: 9vmin; background: rgba(40,32,24,.85); border: 2px solid rgba(233,220,192,.35); border-radius: 1vmin;
  color: inherit; font: inherit; cursor: pointer; }
#game .tf-pick .tf-tile:active, #game .tf-pick .tf-tile.on { border-color: #ffb060; background: rgba(90,60,30,.9); }
#game .tf-pick .tf-small .tf-tile, #game .tf-pick .tf-teams .tf-tile { flex-direction: row; padding: .8vmin 1.6vmin; }
#game .tf-pick .tf-list { flex-direction: column; align-items: stretch; }
#game .tf-pick .tf-pic { display: flex; align-items: center; justify-content: center; }
#game .tf-pick .tf-pic > canvas { max-width: 100%; max-height: 100%; }
#game .tf-pick .tf-even .tf-tile { width: var(--tf-tile-w); min-width: 0; box-sizing: border-box; }
#game .tf-pick .tf-even .tf-tile span { white-space: nowrap; font-size: min(100%, calc(var(--tf-tile-w) / 6.2)); }
`;
  document.head.append(s);
}
