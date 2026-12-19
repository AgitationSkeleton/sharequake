// ShareQuake's shell: the title screen (Quake's own demos playing under the menu), the menus, and
// starting games. Every game is a fresh engine instance (src/engine/engine.js) with its content
// assembled by src/content/loader.js and its settings as sharequake.cfg (src/engine/config.js).

import { Menu } from './menu.js';
import { buildTheme } from './theme.js';
import { play } from './sound.js';
import { settings, update, onSettings } from './settings.js';
import { screens } from './screens.js';
import { Engine, preloadEngine } from '../engine/engine.js';
import { engineConfig, GAME_SETUP } from '../engine/config.js';
import { configure, gameFiles, sharewarePak, fetchPinned, onProgress, mapKnown, randomMusicFiles } from '../content/loader.js';
import { TouchControls } from '../input/touch.js';
import { TouchSeats } from '../input/touchseats.js';
import { TfTouch } from '../input/tftouch.js';
import { holdOrientation } from '../input/orientation.js';
import { weaponPic } from './weaponpic.js';
import { initOffline } from '../offline/offline.js';
import { initRecords } from './records.js';
import { Saver } from './saver.js';
import { initFavicon } from './favicon.js';
import { initCrt } from './crt.js';
import { native, SITE, devPage } from '../offline/native.js';
import { lightVideo, LIGHT_WIDTH, gpuInfo } from '../engine/gpu.js';

const host = document.getElementById('game');
const menuRoot = document.getElementById('menu');
const enc = new TextEncoder();

export const app = {
  index: null, theme: null, engine: null, state: 'boot', game: null,
  menu: null, S: null,
};
window.__shell = app;               // (tests)

const uiSound = (name) => settings.uiSounds && play(app.theme?.sounds[name], settings.sfxVolume / 10 * 0.7, name);

// ---- content -----------------------------------------------------------------

/** Where the site's content/ is: next to the page, or (dev) build/site/content/. */
async function loadIndex() {
  for (const base of ['', 'build/site/']) {
    try {
      const r = await fetch(base + 'content/index.json');
      if (r.ok) { setBase(new URL(base || '.', location.href).href); configure({ base: contentBase(), proxy: PROXY, fallback: native() ? SITE : '' }); return r.json(); }
    } catch { /* next */ }
  }
  throw new Error('content/index.json not found');
}
// the room server's pass-through for sources that may not be rehosted (Prodigy SE)
const PROXY = devPage() ? '/fetch?url=' : 'https://sharequakeserver.viosarcade.xyz/fetch?url=';

// ---- games -------------------------------------------------------------------

/**
 * Start a game. spec: { game, maps, skins, music, args, seats } (screens.js builds it).
 * The engine gets the content, sharequake.cfg and the command line; the shell's menu closes.
 */
export async function startGame(spec, { title = false } = {}) {
  const ticket = (app.starting = {});
  app.engine?.stop();
  app.engine = null;
  showLoading(true);
  try { return await startGameNow(spec, title, ticket); }
  finally { if (ticket === app.starting) showLoading(false); }
}
/** LibreQuake's music: its own games always, the shareware (its title too) when the option is on. */
const musicFor = (spec) => spec.music ?? ((spec.game === 'librequake' || spec.game === 'mod' || (spec.game === 'shareware' && settings.lqMusic)) ? 'maps' : []);
async function startGameNow(spec, title, ticket) {
  // maps are fetched as the game reaches them (the first one now, the next one in the background,
  // the rest when a level change asks): rooms bring every map along, as each player needs them
  const lazy = !spec.online && !spec.saver;
  const all = spec.maps || [];
  const now = lazy ? [...new Set([...all.filter((m, i) => i === 0 || !mapKnown(app.index, spec, m)), ...(spec.need || [])])] : all;
  const { files, args } = await gameFiles(app.index, {
    game: spec.game, maps: now, from: spec.from || '', skins: spec.skins || skinsFor(),
    overlay: settings.look, music: musicFor(spec), mod: spec.mod, card: spec.card,
  });
  const rm = title ? null : await randomMusic(spec);
  for (const [path, v] of Object.entries(rm?.files || {})) files[path] ??= v;
  files['id1/sharequake.cfg'] = enc.encode(engineConfig(settings, { seats: spec.seats || [], tf: spec.game === 'tf' })).buffer;
  for (const [path, text] of Object.entries(spec.extraFiles || {})) files[path] = enc.encode(text).buffer;
  for (const [path, bytes] of Object.entries(spec.extraBytes || {})) files[path] = bytes.slice().buffer;   // (a saved game)
  if (ticket !== app.starting) return null;
  const holder = {};
  const eng = await Engine.start({
    host, files,
    needMap: mapFetcher(spec, holder),
    // (Video > Quality: light on a software renderer, src/engine/gpu.js: a smaller canvas)
    maxWidth: lightVideo(settings.videoQuality) ? LIGHT_WIDTH : 0,
    args: [...args, '+exec', 'sharequake.cfg', ...(spec.args || [])],
    onLog: (t) => { console.log(t); app.records?.line(t); app.saver?.line(t); app.onLog?.(t); },   // (the console too, as the engine always printed there)
    onQuit: () => { if (app.engine === eng) toTitle(); },
    relay: !!spec.relay,
  });
  if (ticket !== app.starting) { eng.stop(); return null; }
  holder.eng = eng;
  app.engine = eng;
  app.crt?.started();
  if (lazy && !title) prefetchAfter(spec, null);
  if (rm?.more && !spec.saver) addMusic(eng, rm.more);
  app.game = title ? null : spec;
  app.records?.start(title ? null : spec);
  if (!spec.saver) stopSaver();
  if (title) {
    eng.inputOff = true;
    app.touch?.stop();
    app.touchSeats?.stop();
    holdOrientation(null);
    setState('title');
  } else if (spec.saver) {
    // the screensaver: watched, never played (no input reaches the engine; Esc, Start or a tap pauses)
    closeMenu();
    eng.inputOff = true;
    app.touch?.stop();
    app.touchSeats?.stop();
    setState('game');
  } else {
    closeMenu();
    setState('game');
    // the on-screen controls: one player's (they show on a touch screen, or when asked), or in
    // splitscreen a set for each player who chose Touch (src/input/touchseats.js; Facing turns
    // player 2's view round: the CRT pass draws it, crt.js)
    const seats = spec.seats || [];
    app.tfTouch?.reset();
    if (seats.length <= 1) { app.touchSeats.stop(); app.touch.start(); }
    else {
      app.touch.stop();
      app.touchSeats.start(seats.map((p, i) => p.device || settings.seats[i]), settings.splitLayout === 'facing', settings.splitOrient);
    }
    // touch splitscreen's Orientation: the device held that way where it can be, the engine's two
    // views laid out for it in any case (view.c sharequake_split_orient; seatviews.js)
    const orient = app.touchSeats.active ? app.touchSeats.orient : 'auto';
    holdOrientation(app.touchSeats.active && seats.length === 2 ? orient : null);
    eng.mod._sharequake_split_orient?.(orient === 'landscape' ? 1 : orient === 'portrait' ? 2 : 0);
    app.crt?.apply();
  }
  return eng;
}

// ---- maps fetched as the game reaches them ----------------------------------------------------

/** The map's own files (BSP, lighting, nav mesh, its music), from the cache or the network. */
async function mapFiles(spec, name) {
  const { files } = await gameFiles(app.index, { game: spec.game, maps: [name], from: spec.from || '', base: false, music: musicFor(spec), mod: spec.mod, card: spec.card });
  const out = {};
  for (const [path, v] of Object.entries(files)) {
    try { out[path] = await v; } catch (e) { if (path.endsWith('.bsp')) throw e; }   // (a missing extra is no reason to stop)
  }
  return out;
}
/**
 * The engine's needMap: fetch, add, rerun the level change (the game carries on meanwhile). Every
 * game: single player, skirmish, a room's host (its maps come along at the start, any other one the
 * game changes to is fetched the same way) and the screensaver. A server the player connected to
 * (cl_parse.c: cmd 'reconnect': a room's member) gets the map from this game's own set (a mod's
 * level), else from the catalog's, never from the server. FTE's own "Download map?" prompt never
 * shows: config.js leaves it no source (cl_download_mapsrc).
 */
function mapFetcher(gameSpec, holder) {
  const busy = new Set();
  return (name, cmd) => {
    const outside = cmd === 'reconnect';
    const spec = !outside || mapKnown(app.index, gameSpec, name) ? gameSpec
      : { game: app.index.maps.some((k) => k.map === name && k.set === 'tf') ? 'tf' : 'dm', from: '' };
    if (!mapKnown(app.index, spec, name)) return false;
    if (busy.has(name)) return true;
    busy.add(name);
    const bar = holder.eng && holder.eng === app.engine;
    if (bar) showLoading(true);
    mapFiles(spec, name).then((files) => {
      const eng = holder.eng;
      if (!eng?.running) return;
      for (const [path, bytes] of Object.entries(files)) eng.addFile(path, bytes);
      eng.command(`fs_flush\n${cmd}`);
      if (outside) return;
      if (!(spec.maps ||= []).includes(name)) spec.maps.push(name);
      prefetchAfter(spec, name);
    }).catch((e) => {
      console.warn(e);
      holder.eng?.command(`echo Could not download ${name}: check the connection`);
    }).finally(() => {
      busy.delete(name);
      if (bar && app.engine === holder.eng) showLoading(false);
    });
    return true;
  };
}
/** Warm the cache with the map after this one (spec.maps is the play order), so it starts at once. */
function prefetchAfter(spec, current) {
  const order = spec.order || spec.maps || [];
  const next = current == null ? order[1] : order[(order.indexOf(current) + 1) % order.length];
  if (next && next !== current && mapKnown(app.index, spec, next)) mapFiles(spec, next).catch(() => {});
}

/**
 * Random music (settings.randomMusic; the engine plays it on maps with no music of their own,
 * m_mp3.c): LibreQuake's level tracks already downloaded go along with the game, and one more
 * downloads in the background while it runs (not for the screensaver), so the choice grows as games
 * are played and no big download is forced. Not in the shareware with its LibreQuake music turned off.
 */
async function randomMusic(spec) {
  if (!settings.randomMusic || (spec.game === 'shareware' && !settings.lqMusic)) return null;
  try { return await randomMusicFiles(app.index); } catch { return null; }
}
/**
 * Shareware music (settings.lqMusic) turned on or off while the shareware runs (the title's demos, a
 * game): its LibreQuake tracks go in, and the engine starts the map's track as soon as it finds it
 * (snd_dma.c: Media_NextTrack, every frame while nothing plays); or they come out and the music fades.
 * (Random music's tracks are the same files: the shareware has none without this option either.)
 */
function sharewareMusic(eng) {
  if (!eng?.running || (app.game ? app.game.game !== 'shareware' : app.state !== 'title')) return;
  if (!settings.lqMusic) {
    for (const t of LQ_ALL_TRACKS) eng.removeFile(`id1/music/track${String(t).padStart(2, '0')}.ogg`);
    eng.command('fs_flush;music_next');            // (fades the track out; the map's own comes back with its file)
    return;
  }
  gameFiles(app.index, { game: 'shareware', maps: app.game?.maps || [], music: 'maps' })
    .then(({ files }) => Promise.all(Object.entries(files).filter(([path]) => path.startsWith('id1/music/'))
      .map(([path, v]) => Promise.resolve(v).then((b) => eng.addFile(path, b)).catch(() => {}))))
    .then(() => { if (eng.running && settings.lqMusic) eng.command('fs_flush'); })
    .catch(() => { /* offline: no music */ });
}
const LQ_ALL_TRACKS = Array.from({ length: 98 }, (_, i) => i + 2);
function addMusic(eng, more) {
  more().then(([path, bytes]) => {
    if (!eng.running) return;
    eng.addFile(path, bytes);
    eng.command('fs_flush');
  }).catch(() => { /* offline: the tracks there are */ });
}

/** The skins every game carries: the TF class skins and the TRON skins. */
const skinsFor = () => ['tf', 'tron'];

// Screensaver (saver.js): bot matches watched from the spectator's seat
app.saver = null;
function stopSaver() { app.saver?.stop(); app.saver = null; }
app.startSaver = () => {
  stopSaver();
  app.saver = new Saver(app, (spec) => startGame(spec));
  return app.saver.play();
};
app.pause = () => openMenu(app.S.pause());
app.showLoading = (on) => showLoading(on);

/** The title screen: Quake's own demos under the main menu. */
export async function toTitle() {
  app.game = null;
  // (cl_demoreel: FTE plays the demo reel when it starts with no game, instead of opening its menu)
  await startGame({ game: 'shareware', args: ['+set', 'cl_demoreel', '1', '+closemenu'] }, { title: true });
  openMenu(app.S.main());
}

// ---- the loading bar: what is downloading or being unpacked while a game starts ----------------
const loadingEl = document.getElementById('loading');
let loadingOn = false, loadingJobs = [], loadingFrame = 0;
function paintLoading() {
  loadingFrame = 0;
  if (!loadingEl) return;
  const known = loadingJobs.filter((j) => j.total > 0);
  const total = known.reduce((n, j) => n + j.total, 0), got = known.reduce((n, j) => n + Math.min(j.loaded, j.total), 0);
  const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
  const first = loadingJobs[0];
  const text = !first ? 'Starting...'
    : known.length ? `Downloading ${first.label}${loadingJobs.length > 1 ? ` and ${loadingJobs.length - 1} more` : ''}  ${mb(got)} / ${mb(total)} MB`
      : `${first.label}...`;
  loadingEl.querySelector('.ltext').textContent = text;
  loadingEl.classList.toggle('unknown', !total);
  loadingEl.querySelector('.lbar > div').style.width = total ? `${Math.round((got / total) * 100)}%` : '';
}
onProgress((list) => { loadingJobs = list; if (loadingOn && !loadingFrame) loadingFrame = requestAnimationFrame(paintLoading); });
function showLoading(on) {
  loadingOn = on;
  document.body.classList.toggle('loading', on);
  if (on) paintLoading();
}

// ---- menu / pause --------------------------------------------------------------

function setState(s) {
  app.state = s;
  document.body.dataset.state = s;
}

export function openMenu(screen) {
  document.body.classList.add('menu-open');
  if (app.engine) {
    app.engine.inputOff = true;
    // (online games go on under the menu: the others are still playing)
    if (app.state === 'game' && !app.game?.online) { app.engine.command('pause 1'); app.paused = true; }   // (sv_user.c: 1 sets, never toggles)
  }
  if (document.pointerLockElement) document.exitPointerLock();
  app.menu.reset(screen);
}

/**
 * Mouse look: the raw mouse (no OS acceleration, and none of Chrome's stray jumps from it), else the
 * plain lock. A failed request leaves it to a click on the game (FTE asks the same way).
 */
function lockMouse(canvas) {
  try {
    const p = canvas.requestPointerLock({ unadjustedMovement: true });
    p?.catch?.((e) => { if (e?.name === 'NotSupportedError') { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* a click locks */ } } });
  } catch {
    try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* a click locks */ }
  }
}

export function closeMenu() {
  document.body.classList.remove('menu-open');
  menuRoot.replaceChildren();
  app.menu.stack = [];
  if (app.engine) {
    app.engine.inputOff = !!app.saver;              // (the screensaver takes no input)
    if (app.paused) { app.engine.command('pause 0'); app.paused = false; }
    app.engine.canvas.focus();
    // the engine's console left open under the menu (` there goes to the engine): close it, or it
    // would let go of the mouse straight away and the lost lock would pause the game again
    const conUp = engineConsoleUp();
    if (conUp) app.engine.command('toggleconsole');
    // back to mouse look at once (Resume is a click or key press, which lets the page ask): without
    // this the game waited for a click on it first. Not for the screensaver, touch play or a pad.
    if (app.state === 'game' && !app.saver && !touchOnly() && !padResume) {
      if (!conUp) lockMouse(app.engine.canvas);
      else {                                       // (once the engine has shut the console: a few frames)
        let n = 0;
        const later = () => {
          if (!app.engine || menuOpen()) return;
          if (app.engine.mod?.sqWantLock !== 0) lockMouse(app.engine.canvas);
          else if (++n < 60) requestAnimationFrame(later);
        };
        requestAnimationFrame(later);
      }
    }
  }
  padResume = false;
  app.consoleOpen = false;
}
let padResume = false;          // (set when a gamepad's button closes the menu)
for (const ev of ['keydown', 'pointerdown']) window.addEventListener(ev, () => { padResume = false; }, true);

const menuOpen = () => document.body.classList.contains('menu-open');
/** Touch play with no mouse player (touch controls, or touch splitscreen without a Keyboard + mouse seat): no pointer lock. */
const touchOnly = () => !!app.touch?.active || (!!app.touchSeats?.active && !app.touchSeats.kbm);
/** The engine's console is down (the engine then frees the mouse itself: ftejslib.js sqWantLock). */
const engineConsoleUp = () => app.state === 'game' && app.engine?.mod?.sqWantLock === 0;

// Esc is the shell's: taken in the capture phase on window, before the engine's own listeners
// (document/canvas) can open FTE's menu. In a game it opens the pause menu; in a menu, the menu has it.
window.addEventListener('keydown', (e) => {
  if (app.touch?.editing) {                    // (the touch layout editor: Esc closes it)
    if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); app.touch.closeEditor(); }
    return;
  }
  if (menuOpen()) {
    if (e.code === 'Backquote') return;
    if (app.menu.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    return;
  }
  // the console: FTE lets the mouse go while it is down, which must not pause the game; Esc closes it
  if (e.code === 'Backquote' && app.state === 'game' && !e.repeat) {
    app.consoleOpen = !app.consoleOpen;
    if (!app.consoleOpen && !touchOnly()) setTimeout(() => { if (app.engine) lockMouse(app.engine.canvas); }, 0);
    return;
  }
  if (e.code === 'Escape' && app.state === 'game' && (app.consoleOpen || engineConsoleUp())) {
    e.preventDefault();
    e.stopImmediatePropagation();
    app.consoleOpen = false;
    app.engine?.command('toggleconsole');
    lockMouse(app.engine.canvas);
    return;
  }
  // back on the keyboard after the pad (a pad's Resume leaves the mouse free): any key in the game
  // takes the mouse again, so keyboard + mouse and a gamepad can take turns (a click does too: FTE)
  if (e.code !== 'Escape' && app.state === 'game' && app.engine && !app.saver && !touchOnly() &&
      !document.pointerLockElement && !app.consoleOpen && !engineConsoleUp()) lockMouse(app.engine.canvas);
  if (e.code === 'Escape' && app.state === 'game') {
    e.preventDefault();
    e.stopImmediatePropagation();
    openMenu(app.S.pause());
  }
}, true);

// Losing the pointer lock in a game (the browser takes Esc for that itself) pauses too.
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && engineConsoleUp()) { app.consoleOpen = true; return; }   // (the console took it)
  if (!document.pointerLockElement && app.state === 'game' && !menuOpen() && app.engine && !app.consoleOpen) openMenu(app.S.pause());
});

// Start on any gamepad opens the pause menu in a game (the engine has Start unbound: config.js);
// in a menu, menu.js reads the pads.
const startHeld = new Set();
function padLoop(now) {
  if (menuOpen()) {
    for (const p of navigator.getGamepads ? navigator.getGamepads() : []) if (p?.buttons.some((b) => b.pressed)) padResume = true;
    app.menu.pollPads(now);
  }
  else if (app.state === 'game') {
    for (const p of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!p) continue;
      const down = !!p.buttons[9]?.pressed;
      if (down && !startHeld.has(p.index)) { app.menu.holdPads(); openMenu(app.S.pause()); }
      if (down) startHeld.add(p.index); else startHeld.delete(p.index);
    }
  }
  requestAnimationFrame(padLoop);
}

// ---- boot ---------------------------------------------------------------------

// The shell's look: the shareware's art (Quake's own menus); LibreQuake's with the shareware look off.
async function loadTheme() {
  const lq = app.index.librequake.base;
  const pak = settings.look ? await sharewarePak(app.index) : await fetchPinned(lq.sha1, new URL(lq.url, contentBase()).href);
  app.theme = buildTheme(settings.look ? 'shareware' : 'librequake', pak);
}
let siteBase = '';
const contentBase = () => siteBase;
const setBase = (b) => { siteBase = b; };

async function boot() {
  preloadEngine();
  initOffline();               // the published site plays offline once installed (sw.js)
  app.menu = new Menu(menuRoot, { theme: () => app.theme, sound: uiSound });
  initRecords(app);
  const touchHooks = {
    settings: () => settings,
    command: (t) => app.engine?.command(t),
    look: (yaw, pitch) => app.engine?.touchLook(yaw, pitch),
    // the view's pitch for the touch lookspring (single player: the engine's first view; null else)
    viewPitch: (seat) => (seat === null || seat === undefined) && app.engine?.running ? app.engine.mod._sharequake_view_angle(0) : null,
    seatLook: (seat, yaw, pitch) => app.engine?.seatTouchLook(seat, yaw, pitch),
    pic: (n) => app.theme?.pic(n),
    smallText: (s, o) => app.theme?.smallText(s, o),
    onMenu: () => openMenu(app.S.pause()),
    sound: uiSound,
    saveLayout: (l) => update({ touchLayout: l }),
    // a Team Fortress button's settings, merged (null clears one: { at: null } puts it back in the grid)
    saveTfButton: (id, v) => {
      const cur = { ...(settings.tfButtons?.[id] || {}), ...v };
      for (const k of Object.keys(cur)) if (cur[k] === null) delete cur[k];
      update({ tfButtons: { ...settings.tfButtons, [id]: cur } });
    },
    // Team Fortress's pickers and buttons (src/input/tftouch.js): the one-player controls in a TF game
    tf: (tc) => (app.tfTouch?.wanted(tc) ? app.tfTouch : null),
    // the weapon picker: the player's stats and class (the engine's), each weapon's picture (weaponpic.js)
    stat: (seat, n) => app.engine?.stat(seat, n) ?? null,
    seatText: (seat, which) => app.engine?.seatText(seat, which) ?? '',
    game: () => app.game,
    weaponPic: (model) => weaponPic(app, model),
    // a mouse clicked on the touch controls (a phone or tablet with a mouse plugged in): the mouse
    // plays. The one-player controls hide until the next touch (unless set to Always).
    mouse: () => {
      if (app.state !== 'game' || menuOpen() || !app.engine || app.saver) return;
      if (app.touch.active && settings.touchControls !== 'on') app.touch.setActive(false);
      lockMouse(app.engine.canvas);
    },
  };
  app.touch = new TouchControls(host, touchHooks);
  app.touchSeats = new TouchSeats(host, touchHooks);
  app.tfTouch = new TfTouch(app, host);
  app.editTouchLayout = () => app.touch.edit(() => app.menu.render());
  addEventListener('resize', () => app.menu.fit());
  app.index = await loadIndex();
  await loadTheme();
  document.body.classList.add('ready');
  app.S = screens(app, { startGame, toTitle, openMenu, closeMenu, update });
  // options changed in a game (the pause menu) apply to it at once: the engine runs the new config
  let pending = 0;
  app.crt = initCrt(app);
  onSettings((_, patch) => {
    if ('look' in patch) loadTheme().then(() => app.menu.render());     // the menus restyle at once
    if (patch.randomMusic && app.engine && app.game && !app.game.saver) {  // (turned on in a game: its tracks now)
      const eng = app.engine;
      randomMusic(app.game).then((rm) => {
        if (!rm || !eng.running) return;
        Promise.all(Object.entries(rm.files).map(([path, v]) => Promise.resolve(v).then((b) => eng.addFile(path, b)).catch(() => {})))
          .then(() => (rm.more ? addMusic(eng, rm.more) : eng.command('fs_flush')));
      });
    }
    if ('lqMusic' in patch) sharewareMusic(app.engine);
    if (Object.keys(patch).every((k) => k.startsWith('crt'))) return;  // (the CRT filter: crt.js, no config to rerun)
    clearTimeout(pending);
    pending = setTimeout(() => {
      if (!app.engine) return;
      const cfg = engineConfig(settings, { seats: app.game?.seats || [], gameColours: !!app.game?.teamGame, tf: app.game?.game === 'tf' }).split('\n');
      if (app.state === 'game') app.engine.command(cfg.filter((l) => !GAME_SETUP.test(l)).join(';'));   // (the game's own setup stays: an online host's server, its nav...)
      // the title's demos: the sound volumes too (the menus over it are where they are set)
      else if (app.state === 'title') app.engine.command(cfg.filter((l) => /^(volume|bgmvolume) /.test(l)).join(';'));
    }, 150);
  });
  app.menu.fit();
  requestAnimationFrame(padLoop);
  await toTitle();
  initFavicon(app);            // (Quake's face, now the shareware is here)
  app.S.fromLink();            // ?join=CODE: straight into that room
}

boot().catch((e) => {
  console.error('boot failed: ' + (e.stack || e));
  menuRoot.textContent = 'ShareQuake could not start: ' + e.message;
});
