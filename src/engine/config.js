// The engine's configuration from the shell's settings: sharequake.cfg, run at start (+exec).
// Fixed defaults give the vanilla look with Quakespasm's smoothness; the rest
// follows the player's settings. FTE's own menus and first-run prompts stay out of sight: the shell
// is the menu.

import { ACTIONS, TF_ACTIONS, PAD_ACTIONS, bindingsOf, CROSSHAIR_COLOURS } from '../shell/settings.js';
import { LQ_LEVEL_TRACKS } from '../content/loader.js';
import { quakeKey } from '../shell/keys.js';

// Vanilla Quake's look: classic particles and explosions, no bloom, real-time lights, fog or
// coloured light extras; the original HUD and fonts. Quakespasm's smoothness: interpolated models
// and movement, an uncapped frame rate (vsync), widescreen FOV, the 2D scaled to the screen.
const FIXED = [
  'm_preset_chosen 1',              // (FTE asks for a graphics preset on a first run otherwise)
  'r_particledesc classic',
  'r_part_classic_square 1',
  'r_bloom 0',
  'r_shadow_realtime_dlight 0',
  'r_shadow_realtime_world 0',
  'r_shadow_realtime_dlight_shadows 0',
  'gl_flashblend 0',
  'r_dynamic 1',
  'r_stains 0',
  'r_coronas 0',
  'r_lavastyle 1', 'r_waterstyle 1', 'r_slimestyle 1', 'r_telestyle 1',   // classic warped liquids (0 is flat colour)
  'r_fullbrightSkins 0',
  'gl_specular 0',
  'r_deluxemapping 0',
  'r_nolerp 0', 'r_noframegrouplerp 0', 'cl_lerp_players 1', 'cl_lerp_smooth 1',   // interpolation on
  'r_lerpmuzzlehack 1',               // (muzzle flashes not stretched between frames by the interpolation)
  'vid_vsync 1', 'cl_maxfps 0',
  'scr_conscale 0', 'vid_conautoscale 0',
  'gl_texturemode2d GL_NEAREST',
  'r_font_linear 0',
  'cl_sbar 1', 'scr_sbaralpha 1', 'scr_centersbar 1',
  'con_notifylines 4',
  'cl_bob 0.02', 'cl_rollangle 2',
  'm_pitch 0.022',
  'sv_public 0', 'sv_port_rtc ""', 'net_ice_broker ""',    // no outside servers unless a room says so
  'cl_downloads 1', 'allow_download 0',                    // our games' content comes from the shell; a server the
                                                           // player joins may send its own maps (catalog maps: main.js)
  'cl_download_mapsrc ""',            // (FTE's Quake default, maps.quakeworld.nu, made `map x` ask "Download map x?" before
                                      // the shell could fetch it, and then failed: the shell's needMap fetches every map)
  'pausable 1',                       // local games pause under the shell's menu (online rooms: 0)
  'qw_bot_nav_autogen 0',             // no bot nav meshes unless a game has bots (skirmish, saver: 1): a
                                      // single-player level change spent minutes building one
];

/**
 * The game's own setup, set once at its start (the defaults above, then the game's command line):
 * a settings change in a game reruns the config without these (main.js). Rerun, `sv_port_rtc ""`
 * shut an online host's server, the room's broker told every client the host was gone and they all
 * dropped; `pausable 1` let an online game pause again; the nav setting is the game's.
 */
export const GAME_SETUP = /^(sv_public|sv_port_rtc|net_ice_broker|pausable|cl_downloads|allow_download|qw_bot_nav_autogen)\b/;

const quote = (s) => '"' + String(s).replace(/["\\;\n\r]/g, '') + '"';

/**
 * The config text for one game. seat: 0 for the keyboard/mouse player; splitscreen seats get their
 * own names and colours (p2 setinfo ...).
 */
/**
 * gameColours: the game in progress sets the players' colours (Team Fortress, team deathmatch: the
 * team's): the config then leaves them alone (a settings change in the pause menu reruns it; TF
 * kicks a player whose pants colour changes). The saved colours are never touched: the next game
 * has them again.
 */
export function engineConfig(s, { seats = [], gameColours = false, tf = false } = {}) {
  const out = [...FIXED];
  out.push(`sensitivity ${(s.mouseSensitivity * 1.5).toFixed(1)}`);
  out.push(`m_pitch ${s.invertMouse ? -0.022 : 0.022}`);
  out.push(`cl_run ${s.alwaysRun ? 1 : 0}`, '+mlook');
  out.push(`fov ${s.fov}`, `viewsize ${s.viewSize}`);
  out.push(`gamma ${(1 - s.brightness * 0.05).toFixed(2)}`);
  out.push(`gl_texturemode ${s.smoothTextures ? 'GL_LINEAR_MIPMAP_LINEAR' : 'GL_NEAREST_MIPMAP_LINEAR'}`);
  out.push(`show_fps ${s.showFps ? 1 : 0}`, `v_damagecshift ${s.damageFlash === false ? 0 : 1}`);
  // the crosshair: off, or a style (settings.js CROSSHAIR_STYLES), colour, opacity and size; the engine
  // lets no server or mod change these (view.c: CVAR_NOTFROMSERVER), so it looks the same in every game
  const chSize = s.crosshairStyle === 1 ? [6, 8, 12, 16] : [3, 4, 6, 8];     // (the font's + is a character cell)
  out.push(`crosshair ${s.crosshair ? s.crosshairStyle : 0}`, 'crosshairimage ""',
    `crosshaircolor "${(CROSSHAIR_COLOURS.find(([id]) => id === s.crosshairColor) || CROSSHAIR_COLOURS[0])[2]}"`,
    `crosshairalpha ${(s.crosshairAlpha / 10).toFixed(1)}`, `crosshairsize ${chSize[s.crosshairSize - 1] || 4}`);
  // the held weapon: its own field of view (none: the view's), position and size
  out.push(`r_viewmodel_fov ${s.weaponFov ? s.weaponFov : '""'}`, `cl_gunx ${s.weaponSide}`, `cl_guny ${-s.weaponHeight}`,
    `cl_gunz ${s.weaponDepth}`, `r_viewmodel_scale ${(s.weaponSize / 100).toFixed(2)}`);
  // random music on maps with none of their own (m_mp3.c): LibreQuake's level tracks, the ones the game has
  out.push(`sq_music_random "${s.randomMusic ? LQ_LEVEL_TRACKS.join(' ') : ''}"`);
  out.push(`volume ${(s.sfxVolume / 10).toFixed(2)}`, `bgmvolume ${(s.musicVolume / 10).toFixed(2)}`);
  out.push(`name ${quote(s.playerName)}`);
  if (!gameColours) out.push(`topcolor ${s.topColor}`, `bottomcolor ${s.bottomColor}`);
  if (!tf) out.push(`skin ${quote(s.skin || '')}`);             // (TF: the class sets the skin; "": back to the default)

  // bindings: ours only (unbindall first, so FTE's and the game's defaults never surprise anyone);
  // Esc stays the shell's (main.js takes it before the engine sees it), ` stays the console
  out.push('unbindall', 'bind ` toggleconsole');
  const binds = bindingsOf(ACTIONS, s.bindings);
  for (const [id, , cmd] of ACTIONS) for (const code of binds[id]) {
    const k = quakeKey(code);
    if (k) out.push(`bind ${k === ';' ? 'SEMICOLON' : k} ${quote(cmd)}`);
  }
  // Team Fortress (tf: the game is TF): its own actions (settings.js TF_ACTIONS), bound after the
  // shared ones, so a key both lists have does TF's thing in TF and Quake's everywhere else
  if (tf) {
    const tfb = bindingsOf(TF_ACTIONS, s.tfBindings);
    for (const [id, , cmd] of TF_ACTIONS) for (const code of tfb[id]) {
      const k = quakeKey(code);
      if (k) out.push(`bind ${k === ';' ? 'SEMICOLON' : k} ${quote(cmd)}`);
    }
  }
  // FTE gives an unbound pad button a default of its own (keys.c: Start and Guide open its menu, A
  // switches weapon, the D-pad moves...), unbindall or not: every pad button gets a binding, a
  // do-nothing one where no action has it. (Start stays the shell's: main.js opens its menu.)
  out.push('alias sq_nop ""');
  const padBound = {};
  const pads = bindingsOf(PAD_ACTIONS, s.padBindings);
  for (const [id, , cmd] of PAD_ACTIONS) for (const code of pads[id]) {
    const k = quakeKey(code);
    if (k && k !== 'GP_START') padBound[k] = cmd;
  }
  for (const k of ['GP_A', 'GP_B', 'GP_X', 'GP_Y', 'GP_LSHOULDER', 'GP_RSHOULDER', 'GP_LTRIGGER', 'GP_RTRIGGER', 'GP_BACK', 'GP_START',
    'GP_LTHUMB', 'GP_RTHUMB', 'GP_DPAD_UP', 'GP_DPAD_DOWN', 'GP_DPAD_LEFT', 'GP_DPAD_RIGHT', 'GP_GUIDE']) {
    out.push(`bind ${k} ${quote(padBound[k] || 'sq_nop')}`);
  }
  // splitscreen: each seat's controller from the Splitscreen screen (seat.device: 'kbm', 'touch' or
  // 'padN', N the browser's gamepad index): FTE's device id N plays seat N+1, so pad N gets its seat's id up
  // front (no press needed). The browser's numbering seldom matches what the screen showed (a pad at
  // index 1 with none at 0, no pad listed before its first press, pads plugged in later), so a pad no
  // seat chose takes, on its first press, a seat whose own pad is missing or untouched; else it stays
  // out (in_padautoassign 2, gl_vidweb.c). Alone, any gamepad plays player 1 too, given its id by its
  // first press (FTE's own way).
  if (seats.length > 1) {
    out.push('in_skipplayerone 1', 'in_padautoassign 2');
    const dev = seats.map((p, i) => p.device || s.seats?.[i] || '');     // (a saved game's seats have none)
    const kbm = dev.indexOf('kbm');
    out.push(`in_deviceids keyboard ${Math.max(kbm, 0)} kb0`, `in_deviceids mouse ${Math.max(kbm, 0)} m0`);
    dev.forEach((d, i) => { const m = /^pad([0-3])$/.exec(d); if (m) out.push(`in_deviceids gamepad ${i} gp${m[1]}`); });
    // Touch: the seat's own touch controls drive a virtual pad of its own, at pad index 4 + seat (src/input/virtualpad.js seatPad)
    dev.forEach((d, i) => { if (d === 'touch') out.push(`in_deviceids gamepad ${i} gp${4 + i}`); });
  } else {
    out.push('in_skipplayerone 0', 'in_padautoassign 1');
  }
  // sticks (and the touch controls' virtual pad): turn speed and dead zone from the settings
  const turn = (0.3 + s.padTurn * 0.25).toFixed(2), look = (0.2 + s.padLook * 0.15).toFixed(2), dz = (0.05 + s.padDeadzone * 0.025).toFixed(3);
  out.push(`joyyawsensitivity ${turn}`, `joypitchsensitivity ${look}`, `joyyawthreshold ${dz}`, `joypitchthreshold ${dz}`,
    `joyforwardthreshold ${dz}`, `joysidethreshold ${dz}`);
  for (let i = 1; i < seats.length; i++) {
    const p = seats[i];
    out.push(`p${i + 1} setinfo name ${quote(p.name)}`);
    if (!gameColours) out.push(`p${i + 1} setinfo topcolor ${p.topColor}`, `p${i + 1} setinfo bottomcolor ${p.bottomColor}`);
    if (!tf) out.push(`p${i + 1} setinfo skin ${quote(p.skin || '')}`);
  }
  return out.join('\n') + '\n';
}

export { PAD_ACTIONS };
