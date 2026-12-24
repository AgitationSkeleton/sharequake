// The shell's screens (menu.js items). Simple, like Quakespasm's menus: a few clear choices, the
// rest fixed in sharequake.cfg (src/engine/config.js).

import { settings, onSettings, ACTIONS, TF_ACTIONS, QUAKE_ONLY, PAD_ACTIONS, COLOURS, CROSSHAIR_STYLES, CROSSHAIR_COLOURS, TOUCH_BUTTONS, bindingsOf } from './settings.js';
import { crosshairIcon } from './crosshair.js';
import { listSaves, getSave, putSave, SLOTS, QUAKE_BOOK } from '../storage/saves.js';
import { Session, makeRoom, listRooms, brokerUrl, serverUrl, useLocal, isLocal, roomFetch } from '../online/session.js';
import { linkCaps, startHosting, stopHosting, hosting, hostingKind, scanRooms, linkRoot } from '../online/link.js';
import { lobbyScreen, findGameScreen, ROOM_MAX } from './lobby.js';
import { native, SITE, RELEASES } from '../offline/native.js';
import { scoresScreen } from './screens-scores.js';
import { crtItems } from './crt.js';
import { skinIcon } from './skinpic.js';
import { creditsScreens } from './screens-credits.js';
import { lqAllEntries, missing, fetchAll, mapKnown } from '../content/loader.js';
import { modsTab } from './screens-mods.js';
import { curatedMod, qdLookup, qdGame, subscriptions } from '../content/mods.js';
import { TfTouch } from '../input/tftouch.js';
import { gpuInfo } from '../engine/gpu.js';

const SKILLS = [[0, 'Easy'], [1, 'Normal'], [2, 'Hard'], [3, 'Nightmare']];
const BOT_SKILL = [[0.25, 'Easy'], [0.5, 'Normal'], [0.75, 'Hard'], [1, 'Nightmare']];

/** LibreQuake's single-player episodes, from the maps content/index.json lists. */
function lqEpisodes(index) {
  const eps = new Map();
  for (const m of Object.keys(index.librequake.maps)) {
    const r = /^lq_e(\d)m(\d+)$/.exec(m);
    if (r) eps.set(+r[1], [...(eps.get(+r[1]) || []), m]);
  }
  const names = { 0: 'Episode 0', 1: 'Episode 1', 2: 'Episode 2', 3: 'Episode 3', 4: 'Episode 4' };
  return [...eps.entries()].sort((a, b) => a[0] - b[0])
    .map(([n, maps]) => ({ n, name: names[n] || `Episode ${n}`, maps: maps.sort((a, b) => +a.split('m').pop() - +b.split('m').pop()) }));
}

export function screens(app, { startGame, toTitle, openMenu, closeMenu, update }) {
  const S = {};
  const index = app.index;
  const go = (screen) => app.menu.push(screen);

  // ---- main: ShareDoom's ----
  S.main = () => ({
    logo: true,
    noBack: true,
    items: [
      { type: 'action', label: 'Singleplayer', run: () => go(S.single()) },
      { type: 'action', label: 'Multiplayer', run: () => go(S.multiplayer()) },
      { type: 'action', label: 'Screensaver', run: () => app.startSaver() },
      { type: 'action', label: 'High Scores', run: () => go(scoresScreen(app)) },
      { type: 'action', label: 'Options', run: () => go(S.options()) },
      { type: 'action', label: 'Credits', run: () => go(S.credits()) },
    ],
  });

  // ---- singleplayer: as ShareDoom's: the games (game, episode, skill), the deathmatch games
  // (skirmish against bots), then the curated maps and Load Game ----
  const sp = { skill: settings.lastGame?.skill ?? 1 };
  // Every game's episodes (map sets), for Singleplayer, skirmish and splitscreen alike. src 'sw':
  // the maps come out of the shareware's pak (content/loader.js).
  const SW_E1 = Array.from({ length: 8 }, (_, i) => `e1m${i + 1}`);
  const lqSorted = (re) => Object.keys(index.librequake.maps).filter((m) => re.test(m)).sort((a, b) => +a.replace(/\D+/g, '') - +b.replace(/\D+/g, ''));
  const CATALOG = () => {
    const lqSp = lqEpisodes(index);
    return {
      shareware: { title: 'Quake Shareware', eps: [
        { id: 'start', name: 'Introduction', src: 'sw', intro: true, maps: ['start'] },
        { id: 'e1', name: 'Dimension of the Doomed', src: 'sw', maps: SW_E1 },
      ] },
      librequake: { title: 'LibreQuake', eps: [
        { id: 'start', name: 'Introduction', intro: true, maps: ['start'] },
        ...lqSp.map((e) => ({ id: `e${e.n}`, name: e.name, maps: e.maps })),
        { id: 'dm', name: 'Deathmatch', dm: true, maps: lqSorted(/^lqdm\d+$/) },
      ] },
      curated: { title: 'Curated maps', eps: [{ id: 'dm', name: 'Deathmatch', dm: true, maps: index.maps.filter((m) => m.set === 'dm').map((m) => m.map) }] },
      tf: { title: 'Team Fortress', eps: [{ id: 'tf', name: 'Team Fortress', maps: index.maps.filter((m) => m.set === 'tf').map((m) => m.map) }] },
    };
  };
  // single player: maps in play order (the first now, the rest as the game reaches them: main.js);
  // an episode ends back in the hub, the introduction (the hub itself) leads anywhere
  const GAMES = () => {
    const cat = CATALOG();
    return ['shareware', 'librequake'].map((id) => ({
      id, title: cat[id].title,
      episodes: cat[id].eps.filter((e) => !e.dm).map((e) => ({
        ...e, first: e.maps[0],
        maps: id === 'shareware' ? [] : e.intro ? ['start'] : [...e.maps, 'start'].filter((m) => index.librequake.maps[m]),
      })),
    }));
  };
  S.single = () => ({
    titlePic: 'ttl_sgl',
    title: 'Singleplayer',
    items: () => [
      ...GAMES().map((g) => ({
        type: 'action', label: g.title,
        run: () => (g.episodes.length > 1 ? go(S.episodes(g)) : go(S.skill(g, g.episodes[0]))),
      })),
      { type: 'gap' },
      { type: 'action', label: 'Deathmatch', value: 'Bots', run: () => go(S.skirmish('dm')) },
      { type: 'action', label: 'Team Fortress', value: 'Bots', run: () => go(S.skirmish('tf')) },
      { type: 'gap' },
      { type: 'action', label: 'Mods', run: () => go(S.mods()) },
      { type: 'action', label: 'Load Game', run: () => openSaves('load', QUAKE_BOOK) },
    ],
  });
  S.episodes = (g) => {
    // LibreQuake's maps download as they are reached; "Download all" fetches them now (offline play)
    const dl = g.id === 'librequake' ? downloadAll() : null;
    return {
      title: 'Which Episode?',
      // (the introduction is where Quake chooses the skill: its halls)
      items: () => [
        ...g.episodes.map((ep) => ({ type: 'action', label: ep.name,
          run: () => (ep.intro ? startSP({ game: g.id, maps: ep.maps }, ep.first) : go(S.skill(g, ep))) })),
        ...(dl ? [{ type: 'gap' }, dl.item()] : []),
      ],
    };
  };
  // the cache check runs once per visit; the item shows what is left, then "Done"
  function downloadAll() {
    const all = lqAllEntries(index);
    const st = { left: null, busy: false };
    const mb = (es) => `${Math.ceil(es.reduce((n, e) => n + (e.size || 0), 0) / 1048576)} MB`;
    missing(all).then((l) => { st.left = l; app.menu.render(); }).catch(() => {});
    return {
      item: () => ({
        type: 'action', label: 'Download all',
        value: st.busy ? 'Downloading' : st.left == null ? '' : st.left.length ? mb(st.left) : 'Done',
        disabled: st.busy || (st.left != null && !st.left.length),
        run: async () => {
          if (st.busy) return;
          st.busy = true; app.menu.render(); app.showLoading?.(true);
          try { await fetchAll(st.left ?? all); } catch (e) { console.warn(e); }
          st.busy = false; app.showLoading?.(false);
          st.left = await missing(all).catch(() => st.left);
          app.menu.render();
        },
      }),
    };
  }
  S.skill = (g, ep) => ({
    title: 'Choose Skill Level',
    big: true,
    items: SKILLS.map(([v, label]) => ({ type: 'action', label, run: () => { sp.skill = v; startSP({ game: g.id, maps: ep.maps }, ep.first); } })),
    selectIndex: sp.skill,
  });
  function startSP(spec, map) {
    update({ lastGame: { game: spec.game, map, skill: sp.skill } });
    return startGame({ ...spec, args: ['+set', 'deathmatch', '0', '+set', 'coop', '0', '+skill', String(sp.skill), '+map', map] });
  }


  // ---- Mods (ShareDoom's WADs workshop, screens-mods.js): curated mods and deathmatch maps, and
  // Quaddicted's database. A mod plays as its own game directory over LibreQuake (or the shareware) ----
  S.mods = (opts = {}) => modsTab(app, { mode: 'single', play: (c) => playCard(c), loadGame: (c) => openSaves('load', c.ref), ...opts });
  function playCard(c) {
    if (c.map) { Object.assign(sk.dm, { game: 'curated', ep: 'dm', map: c.map.map }); return go(S.skirmish('dm')); }
    return go(S.modSkill(c));
  }
  S.modSkill = (c) => ({
    title: 'Choose Skill Level',
    big: true,
    items: SKILLS.map(([v, label]) => ({ type: 'action', label, run: async () => {
      sp.skill = v;
      let m;
      try { m = await modSpec(c.ref, c.card); } catch (e) { return go({ title: c.title.slice(0, 22), items: [P(e?.message || String(e))] }); }
      startSP({ game: m.game, mod: m.mod, card: m.card, maps: m.maps, modRef: c.ref }, m.first);
    } })),
    selectIndex: sp.skill,
  });
  /**
   * A mod's game (Singleplayer, splitscreen co-op, a room): { game, mod, card, maps, first, title }.
   * ref: 'prodigy' | 'mod:<curated id>' | 'qd:<sha256>' (a Quaddicted release: downloaded here first,
   * to know its levels; a room's member looks it up in the database by its sha256).
   */
  async function modSpec(ref, card = null) {
    const prodigy = { game: 'prodigy', maps: [], first: 'start', title: 'Prodigy SE' };
    if (ref === 'prodigy') return prodigy;
    if (ref.startsWith('mod:')) {
      const m = curatedMod(index, ref.slice(4));
      if (!m) throw new Error('That mod is not in this version of ShareQuake.');
      if (m.package) return prodigy;
      return { game: 'mod', mod: m.id, maps: [m.start], first: m.start, title: m.title };
    }
    if (!ref.startsWith('qd:')) throw new Error(`No such game: ${ref}`);
    app.showLoading?.(true);
    try {
      card = card || await qdLookup(ref.slice(3));
      if (!card) throw new Error("Quaddicted's database does not list that release.");
      if (card.why) throw new Error(`${card.title}: ${card.why}.`);
      const g = await qdGame(card);
      return { game: 'mod', mod: ref, card, maps: [g.start], first: g.start, title: card.title };
    } finally { app.showLoading?.(false); }
  }
  const isModRef = (g) => /^(mod|qd):/.test(String(g || ''));

  // ---- skirmish (and splitscreen versus): a game, its episode and a map, against bots ----
  const saved = settings.skirmish || {};
  const sk = {
    bots: 3, botSkill: 0.5, fraglimit: 25, scorelimit: 0, timelimit: 10, autohop: false, weaponsStay: true, quadDrop: false, allowExit: true,
    ...saved,
    dm: { game: 'shareware', ep: 'e1', map: 'e1m2', mode: 'dm', ...(saved.dm || {}) },
    tf: { game: 'tf', ep: 'tf', map: '2fort5r', play: 'tf', ...(saved.tf || {}) },
  };
  const mapTitle = (m) => { const c = index.maps.find((x) => x.map === m); return c && c.title !== m ? `${m}  ${c.title}` : m; };
  const LIMITS = [[0, 'None'], [10, '10'], [25, '25'], [50, '50'], [100, '100']];
  const SKIRMISH_GAMES = { dm: ['shareware', 'librequake', 'curated'], tf: ['tf', 'shareware', 'librequake', 'curated'] };
  /** The skirmish's game, episode and map, made valid (a saved one may name something gone). */
  function skPick(kind) {
    const c = sk[kind], cat = CATALOG(), games = SKIRMISH_GAMES[kind];
    if (!games.includes(c.game)) c.game = games[0];
    const g = cat[c.game];
    const ep = g.eps.find((e) => e.id === c.ep) || g.eps[0];
    c.ep = ep.id;
    if (!ep.maps.includes(c.map)) c.map = ep.maps[0];
    return { c, cat, games, g, ep };
  }
  function skirmishItems(kind, seats) {
    const { c, cat, games, g, ep } = skPick(kind);
    const r = () => app.menu.render();
    const coop = kind === 'tf' && c.game !== 'tf' && c.play === 'coop';
    return [
      { type: 'dropdown', label: 'Game', options: games.map((id) => [id, cat[id].title]), get: () => c.game,
        set: (v) => { c.game = v; c.ep = cat[v].eps[0].id; c.map = cat[v].eps[0].maps[0]; r(); } },
      ...(g.eps.length > 1 ? [{ type: 'dropdown', label: 'Episode', options: g.eps.map((e) => [e.id, e.name]), get: () => c.ep,
        set: (v) => { c.ep = v; c.map = g.eps.find((e) => e.id === v).maps[0]; r(); } }] : []),
      { type: 'dropdown', label: 'Map', options: ep.maps.map((m) => [m, mapTitle(m)]), get: () => c.map, set: (v) => { c.map = v; } },
      ...(kind === 'dm' ? [{ type: 'choice', label: 'Mode', options: [['dm', 'Deathmatch'], ['team', 'Team deathmatch']], get: () => c.mode, set: (v) => { c.mode = v; } }] : []),
      ...(kind === 'tf' && c.game !== 'tf' ? [{ type: 'choice', label: 'Play', options: [['tf', 'Team Fortress'], ['coop', 'Co-op']], get: () => c.play, set: (v) => { c.play = v; r(); } }] : []),
      { type: 'slider', label: 'Bots', min: 0, max: 15, get: () => sk.bots, set: (v) => { sk.bots = v; } },
      { type: 'choice', label: 'Bot skill', options: BOT_SKILL, get: () => sk.botSkill, set: (v) => { sk.botSkill = v; } },
      ...(kind === 'dm' ? [{ type: 'choice', label: 'Frag limit', options: LIMITS, get: () => sk.fraglimit, set: (v) => { sk.fraglimit = v; } }] : []),
      // (TF's own rule: the map ends when a player's score, frags plus capture points, reaches it)
      ...(kind === 'tf' && !coop ? [{ type: 'choice', label: 'Score limit', options: LIMITS, get: () => sk.scorelimit, set: (v) => { sk.scorelimit = v; } }] : []),
      ...(coop ? [] : [{ type: 'choice', label: 'Time limit', options: [[0, 'None'], [5, '5 min'], [10, '10 min'], [20, '20 min'], [30, '30 min']], get: () => sk.timelimit, set: (v) => { sk.timelimit = v; } }]),
      ...(kind === 'dm' ? [{ type: 'toggle', label: 'Weapons stay', get: () => !!sk.weaponsStay, set: (v) => { sk.weaponsStay = v; } }] : []),
      ...(kind === 'dm' ? [{ type: 'toggle', label: 'Quad drop', get: () => !!sk.quadDrop, set: (v) => { sk.quadDrop = v; } }] : []),
      ...(coop ? [] : [{ type: 'toggle', label: 'Allow exit', get: () => sk.allowExit !== false, set: (v) => { sk.allowExit = v; } }]),
      { type: 'toggle', label: 'Autohop allowed', get: () => !!sk.autohop, set: (v) => { sk.autohop = v; } },
      { type: 'gap' },
      { type: 'action', label: 'Start', run: () => {
        update({ skirmish: { ...sk } });
        const why = seats > 1 && seatProblem(seats);
        return why ? go({ title: 'Splitscreen', items: [P(why)] }) : startGame(skirmishSpec(kind, seats));
      } },
    ];
  }
  /** The skirmish's game: its episode's maps in rotation from the chosen one. */
  function skirmishSpec(kind, seats = 1) {
    const { c, ep } = skPick(kind);
    return matchSpec({ tf: kind === 'tf', coop: kind === 'tf' && c.game !== 'tf' && c.play === 'coop', team: c.mode === 'team',
      from: ep.src, map: c.map, pool: ep.maps, rules: kind === 'tf' ? { ...sk, fraglimit: sk.scorelimit } : sk, seats });
  }
  /**
   * A deathmatch / team / TF game (skirmish, splitscreen, a room's host): the maps in rotation, in the
   * episode's (list's) order from the chosen one, wrapping round: e1m2, e1m3 ... e1m8, e1m1, e1m2 ...
   * (NextBot's qw_bot_mapcycle takes the map after the current one in mapcycle.txt: nb_bot.c)
   */
  function matchSpec({ tf, coop = false, team = false, from, map, pool, rules, seats = 1, extraArgs = [], after = [] }) {
    const at = pool.indexOf(map);
    const rotation = at < 0 ? [map, ...pool] : [...pool.slice(at), ...pool.slice(0, at)];
    const gamedir = tf ? 'fortress' : 'qw';
    const args = [
      ...(tf ? [] : ['+set', 'sv_progs', 'qwprogs']),     // (QuakeWorld game code: the bots', spectators, player ids)
      // (deathmatch 3: weapons stay, everything respawns, as id's QuakeWorld rules and LibreQuake's; TF's own 3)
      '+set', 'deathmatch', coop ? '0' : tf || rules.weaponsStay ? '3' : '1', '+set', 'coop', coop ? '1' : '0',
      '+set', 'teamplay', tf ? '21' : team ? '2' : '0',
      '+set', 'fraglimit', String(coop ? 0 : rules.fraglimit || 0), '+set', 'timelimit', String(coop ? 0 : rules.timelimit),
      '+set', 'maxclients', '16',
      '+set', 'qw_bot_quota', String(rules.bots), '+set', 'qw_bot_quota_mode', '0', '+set', 'qw_bot_skill', String(rules.botSkill),
      '+set', 'qw_bot_mapcycle', '1', '+set', 'qw_bot_nav_autogen', '1',
      // (holding jump jumps again on landing: FTE's pm_autobunny, QuakeWorld physics)
      '+set', 'pm_autobunny', rules.autohop ? '1' : '0',
      // (a player killed with the Quad drops it for the time left: LibreQuake's qwprogs read serverinfo
      // dq, its default.cfg sets 1; off unless the game asks. TF's game code has no Quad)
      ...(tf ? [] : ['+serverinfo', 'dq', rules.quadDrop ? '1' : '0']),
      // (Allow exit, as ShareDoom's: off, a level's exit does nothing: pr_cmds.c sv_allowexit)
      '+set', 'sv_allowexit', coop || rules.allowExit !== false ? '1' : '0',
      ...(seats > 1 ? ['+set', 'cl_splitscreen', String(seats - 1)] : []),
      ...extraArgs,
      '+map', map,
      ...after,
    ];
    return {
      game: tf ? 'tf' : 'dm', from, maps: rotation, args, seats: seatPlayers(seats),
      teamGame: tf || team,             // (the game sets the colours: Options greys them, config.js leaves them)
      extraFiles: { [`${gamedir}/mapcycle.txt`]: rotation.join('\n') + '\n' },
    };
  }

  S.skirmish = (kind) => ({ title: kind === 'tf' ? 'Team Fortress' : 'Deathmatch', items: () => skirmishItems(kind, 1) });

  // ---- splitscreen ----
  const split = { players: 2, kind: 'dm', coop: 'shareware', coopEp: 'e1' };
  // each seat's controller (settings.seats: 'kbm', 'padN', N the browser's gamepad index, or 'touch':
  // its own touch controls on its part of the screen, src/input/touchseats.js; config.js gives the
  // engine the mapping), as ShareDoom's splitscreen. Keyboard + mouse is offered everywhere (a phone
  // or tablet can have them plugged in); Touch on touch screens.
  const seatPlayers = (n) => Array.from({ length: n }, (_, i) => ({
    name: i ? `${settings.playerName}-${i + 1}` : settings.playerName,
    topColor: (settings.topColor + i * 4) % 14, bottomColor: (settings.bottomColor + i * 4) % 14, skin: settings.skin,
    device: settings.seats[i],
  }));
  const connectedPads = () => [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter((p) => p && p.connected !== false);
  const padLabel = (k) => `Gamepad ${k + 1}${connectedPads().some((p) => p.index === k) ? '' : ' (none)'}`;
  const seatProblem = (n) => {
    const d = settings.seats.slice(0, n);
    return d.some((x, i) => x !== 'touch' && d.indexOf(x) !== i) ? 'Two players have the same controller. Give every player their own.' : null;
  };
  const touchScreen = () => navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
  const seatOptions = (i) => [['kbm', 'Keyboard + mouse'], ...[0, 1, 2, 3].map((k) => [`pad${k}`, padLabel(k)]),
    ...(touchScreen() || settings.seats[i] === 'touch' ? [['touch', 'Touch screen']] : [])];   // (ShareDoom's labels: Touch screen, Seats)
  // a touch screen with no pad and the controllers never changed: both players on Touch to begin with
  const touchDefaults = () => {
    if (touchScreen() && !connectedPads().length && settings.seats.join() === 'kbm,pad0,pad1,pad2') update({ seats: ['touch', 'touch', 'pad0', 'pad1'] });
  };
  // (a pad plugged in or out while the screen is up: its "(none)" comes and goes)
  for (const ev of ['gamepadconnected', 'gamepaddisconnected']) {
    window.addEventListener(ev, () => { if (app.menu.screen?.title === 'Splitscreen' && !app.menu.popup) app.menu.render(); });
  }
  S.split = () => (touchDefaults(), {
    title: 'Splitscreen',
    items: () => [
      { type: 'choice', label: 'Players', options: [[2, '2'], [3, '3'], [4, '4']], get: () => split.players, set: (v) => { split.players = v; app.menu.render(); } },
      ...Array.from({ length: split.players }, (_, i) => ({
        type: 'choice', label: `Player ${i + 1}`, options: seatOptions(i),
        get: () => settings.seats[i], set: (v) => { const d = [...settings.seats]; d[i] = v; update({ seats: d }); app.menu.render(); },
      })),
      // two players on one touch screen: face each other from either end (player 2 turned round), or not
      ...(split.players === 2 && settings.seats.slice(0, 2).includes('touch') ? [
        { type: 'choice', label: 'Seats', options: [['facing', 'Facing'], ['same', 'Same way']], get: () => settings.splitLayout,
          set: (v) => update({ splitLayout: v }), hint: 'Facing: player 2 plays from the far end' },
        // the phone upright, a player at either end (two views stacked), or on its side (side by side)
        { type: 'choice', label: 'Orientation', options: [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']],
          get: () => settings.splitOrient, set: (v) => update({ splitOrient: v }),
          hint: 'Portrait: the phone upright, the views one above the other' }] : []),
      { type: 'choice', label: 'Play', options: [['dm', 'Deathmatch'], ['tf', 'Team Fortress'], ['coop', 'Co-op']], get: () => split.kind, set: (v) => { split.kind = v; app.menu.render(); } },
      { type: 'gap' },
      ...(split.kind === 'coop' ? [
        { type: 'choice', label: 'Game', options: COOP_GAMES(),
          get: () => split.coop, set: (v) => { split.coop = v; split.coopEp = coopEps()[0]?.id; app.menu.render(); } },
        ...(coopEps().length > 1 ? [{ type: 'dropdown', label: 'Episode', options: coopEps().map((e) => [e.id, e.name]),
          get: () => (coopEps().some((e) => e.id === split.coopEp) ? split.coopEp : coopEps()[0].id), set: (v) => { split.coopEp = v; } }] : []),
        { type: 'choice', label: 'Skill', options: SKILLS, get: () => sp.skill, set: (v) => { sp.skill = v; } },
        { type: 'action', label: 'Start', run: () => { const why = seatProblem(split.players); return why ? go({ title: 'Splitscreen', items: [P(why)] }) : startCoop(split.players); } },
      ] : skirmishItems(split.kind, split.players)),
    ],
  });
  // (co-op: the games, then the curated mods and the Quaddicted releases the player subscribed to)
  const COOP_GAMES = () => [['shareware', 'Quake'], ['librequake', 'LibreQuake'], ...(index.packages.prodigy_se ? [['prodigy', 'Prodigy SE']] : []),
    ...(index.mods || []).filter((m) => !m.package && m.kind !== 'dm').map((m) => [`mod:${m.id}`, m.title]),
    ...subscriptions().filter((x) => x.ref.startsWith('qd:')).map((x) => [x.ref, String(x.title || 'Mod').slice(0, 30)])];
  const coopEps = () => GAMES().find((g) => g.id === split.coop)?.episodes || [];
  async function startCoop(seats) {
    const g = split.coop;
    if (isModRef(g)) {
      let m;
      try { m = await modSpec(g); } catch (e) { return go({ title: 'Splitscreen', items: [P(e?.message || String(e))] }); }
      return startGame({
        game: m.game, mod: m.mod, card: m.card, maps: m.maps, seats: seatPlayers(seats),
        args: ['+set', 'coop', '1', '+set', 'deathmatch', '0', '+set', 'cl_splitscreen', String(seats - 1), '+skill', String(sp.skill), '+map', m.first],
      });
    }
    const eps = coopEps();
    const ep = eps.find((e) => e.id === split.coopEp) || eps[0];
    const maps = ep ? ep.maps : [];
    const first = ep ? ep.first : 'start';
    return startGame({
      game: g, maps, seats: seatPlayers(seats),
      args: ['+set', 'coop', '1', '+set', 'deathmatch', '0', '+set', 'cl_splitscreen', String(seats - 1), '+skill', String(sp.skill), '+map', first],
    });
  }

  // ---- multiplayer: ShareDoom's (Host a game, Join by code, Find game, Splitscreen) ----
  //   ?join=CODE   a room's link: on page load, straight into that room (asks for its password
  //                if it has one); the address shows it while the page is in a room (not in the apps)
  const ACCESS = [['public', 'Public'], ['password', 'Password'], ['invite', 'Invite only']];
  const HOST_KEY = 'sharequake:host';
  // A room's start: everyone else says they are ready first, or the host starts whenever they like
  const START_RULES = [[true, 'Everyone ready'], [false, "Host's call"]];
  const loadHost = () => { try { return JSON.parse(localStorage.getItem(HOST_KEY) || '{}') || {}; } catch { return {}; } };
  const savedHost = loadHost();
  const host = {
    name: typeof savedHost.name === 'string' && savedHost.name ? savedHost.name.slice(0, 24) : `${settings.playerName}'s room`,
    access: ACCESS.some(([a]) => a === savedHost.access) ? savedHost.access : 'public',
    readyUp: savedHost.readyUp !== false,
    password: '', status: '',
  };
  // the host's last game: a new room starts with it (sent once the room lets us in)
  const saveHost = (patch) => { try { localStorage.setItem(HOST_KEY, JSON.stringify({ ...loadHost(), ...patch })); } catch { /* private window */ } };
  const P = (text, color) => ({ type: 'para', text, center: true, ...(color ? { color } : {}) });
  const setStatus = (t) => { host.status = t || ''; app.menu.render(); };
  const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
  const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 6);
  const PARAMS = new URLSearchParams(location.search);
  let multiplayerScreen = null;
  S.multiplayer = () => (multiplayerScreen = {
    title: 'Multiplayer',
    items: [
      { type: 'action', label: 'Host a game', run: () => { host.status = ''; online(); go(S.host()); } },
      { type: 'action', label: 'Join by code', run: () => { host.status = ''; online(); go(S.join()); } },
      { type: 'action', label: 'Find game', run: () => { host.status = ''; online(); go(findGameScreen(finder)); } },
      { type: 'action', label: 'LAN', run: () => { host.status = ''; go(S.local('lan')); } },
      { type: 'action', label: 'Bluetooth', run: () => { host.status = ''; go(S.local('bt')); } },
      { type: 'action', label: 'Splitscreen', run: () => go(S.split()) },
    ],
  });
  // A new room: its name and privacy; the game is chosen in the room.
  S.host = (kind = 'online') => ({
    title: kind === 'online' ? 'Host a Game' : `Host a ${KIND_NAME[kind]} Game`,
    items: () => {
      const access = accessOf(kind, host.access);
      return [
        { type: 'text', label: 'Room name', max: 24, get: () => host.name, set: (v) => { host.name = v.trim() || host.name; } },
        { type: 'dropdown', label: 'Privacy', options: accessOptions(kind), get: () => access, set: (v) => { host.access = v; app.menu.render(); } },
        ...(access === 'password' ? [{ type: 'text', label: 'Password', max: 16, get: () => host.password, set: (v) => { host.password = v; } }] : []),
        { type: 'dropdown', label: 'Start', options: START_RULES, get: () => host.readyUp !== false, set: (v) => { host.readyUp = v; } },
        { type: 'gap' },
        { type: 'action', label: 'Create room', run: () => hostRoom(kind) },
        P(host.status || (kind === 'bt' ? BT_HOST_NOTE() : 'You choose the game in the room.'), host.status ? 'red' : 'gray'),
      ];
    },
  });
  // ---- local games: LAN and Bluetooth (docs/LINK.md). The same rooms, served by the host's own
  // app (src/online/link.js), found on the network or nearby instead of by code. The apps only.
  const KIND_NAME = { lan: 'LAN', bt: 'Bluetooth' };
  const accessOptions = (kind) => (kind === 'online' ? ACCESS : ACCESS.filter(([a]) => a !== 'invite'));
  const accessOf = (kind, a) => (accessOptions(kind).some(([x]) => x === a) ? a : 'public');
  const caps = { lan: false, bt: false, web: false, btWhy: '', known: false };
  const checkCaps = () => linkCaps().then((c) => { Object.assign(caps, { web: false }, c, { known: true }); app.menu.render(); });
  const BT_HOST_NOTE = () => (/Android/i.test(navigator.userAgent) ? 'Nearby devices find your room once you allow it.'
    : 'Pair the devices first, or keep Bluetooth settings open while others look.');
  /** Rooms from here on are online ones. */
  function online() { if (!app.session) useLocal(null); }
  S.local = (kind) => {
    checkCaps();
    return {
      title: KIND_NAME[kind],
      items: () => {
        if (!caps.known) return [P('...', 'gray')];
        if (caps.web) {
          return [
            P(`${KIND_NAME[kind]} games need the ShareQuake app.`, 'gray'),
            { type: 'action', label: 'Get the app', run: () => window.open(RELEASES, '_blank', 'noopener') },
          ];
        }
        if (!caps[kind]) return [P(kind === 'bt' ? caps.btWhy || 'Bluetooth is not available here.' : 'The local network is not available here.', 'gray')];
        return [
          { type: 'action', label: 'Host a game', run: () => { host.status = ''; go(S.host(kind)); } },
          { type: 'action', label: 'Find game', run: () => { host.status = ''; go(findGameScreen(localFinder(kind))); } },
          P(kind === 'lan' ? 'Everyone on the same Wi-Fi or network.' : 'Devices within Bluetooth range.', 'gray'),
        ];
      },
    };
  };
  let localScan = null;              // (the local Find game looking now: it stops once a room is joined)
  /** Find game for local rooms: the list fills as hosts are found; no codes. */
  function localFinder(kind) {
    let rooms = [], stop = null, waiting = null;
    const F = {
      app, local: kind, status: () => host.status, mapTitle: (m) => mapTitle(m), cleanCode,
      list: () => {
        localScan = F;
        if (!stop) {
          stop = scanRooms(kind, (r) => {
            rooms = r;
            if (waiting) { waiting(r); waiting = null; } else F.update?.(r);
          });
          stop.catch((e) => { setStatus(e.message); stop = null; });
        }
        return stop.then(() => new Promise((res) => {
          if (rooms.length) return res(rooms);
          waiting = res;
          setTimeout(() => { if (waiting === res) { waiting = null; res(rooms); } }, kind === 'bt' ? 12000 : 3000);
        }));
      },
      join: (code, pw, r) => { if (r) useLocal(r.server); F.leaving(r?.server); joinCode(code, pw); },
      passwordScreen: (code, r) => { if (r) useLocal(r.server); return passwordScreen(code); },
      leaving: (keep) => { stop?.then((f) => f(keep)).catch(() => {}); stop = null; if (localScan === F) localScan = null; },
    };
    return F;
  }
  S.join = () => {
    const j = { code: '', password: '' };
    return {
      title: 'Join by Code',
      items: () => [
        { type: 'text', label: 'Room code', max: 6, get: () => j.code, set: (v) => { j.code = cleanCode(v); } },
        { type: 'text', label: 'Password', max: 16, get: () => j.password, set: (v) => { j.password = v; } },
        { type: 'action', label: 'Join', run: () => joinCode(j.code, j.password) },
        { type: 'gap' },
        P(host.status || 'Enter the six-letter code from the host.', host.status ? 'red' : 'gray'),
      ],
    };
  };
  const passwordScreen = (code) => {
    const j = { password: '' };
    return {
      title: 'Password',
      items: () => [
        P(`Room ${code} needs a password.`, 'gray'),
        { type: 'text', label: 'Password', max: 16, get: () => j.password, set: (v) => { j.password = v; } },
        { type: 'action', label: 'Join', run: () => joinRoom(code, j.password) },
        ...(host.status ? [P(host.status, 'red')] : []),
      ],
    };
  };
  const finder = {
    app, list: () => listRooms(), join: (code, pw) => joinCode(code, pw), passwordScreen, status: () => host.status,
    mapTitle: (m) => mapTitle(m), cleanCode,
  };
  async function hostRoom(kind = 'online') {
    const access = accessOf(kind, host.access);
    if (access === 'password' && !host.password) return setStatus('Set a password, or choose another privacy.');
    saveHost({ name: host.name, access: host.access, readyUp: host.readyUp !== false });
    setStatus('Making the room...');
    try {
      if (kind === 'online') useLocal(null);
      else {
        await startHosting(kind, host.name);
        useLocal(linkRoot('self'));
      }
      const code = await makeRoom({ name: host.name, access, password: host.password, readyUp: host.readyUp !== false });
      host.status = '';
      joinRoom(code, host.password, { made: true });
    } catch (e) {
      if (kind !== 'online') { stopHosting(); useLocal(null); }
      setStatus(e.message);
    }
  }
  /** A code typed, picked or from a link: is there such a room, and does it want a password? */
  async function joinCode(code, password) {
    code = cleanCode(code);
    if (!CODE_RE.test(code)) return setStatus('A room code has six letters and digits.');
    setStatus('Joining...');
    let info = null;
    try { info = await (await roomFetch(serverUrl() + '/rooms/' + code)).json(); } catch { /* the server did not answer */ }
    if (!info) return setStatus(isLocal() ? 'The host did not answer.' : 'The room server did not answer.');
    if (info.exists === false) return setStatus(`No room ${code}: it may have closed.`);
    if (info.members >= ROOM_MAX) return setStatus('That room is full.');
    host.status = '';
    if (info.access === 'password' && !password) return go(passwordScreen(code));
    joinRoom(code, password);
  }

  /** Into a room: its lobby screen, and its games as they start. */
  function joinRoom(code, password, { made = false } = {}) {
    app.session?.leave();
    localScan?.leaving(isLocal() ? serverUrl() : null);
    let first = true;
    const s = (app.session = new Session(code, { name: settings.playerName, password }, {
      room: (r) => {
        if (app.session !== s) return;
        showAddress(r.code);
        if (first && s.you != null) {
          first = false;
          // our colours and skin for the player list; a room we made starts with our last game
          s.send({ type: 'profile', top: settings.topColor, bottom: settings.bottomColor, skin: settings.skin || '' });
          const last = loadHost().game;
          if (made && s.isHost && last && typeof last === 'object') s.settings(last);
        }
        if (s.isHost) saveHost({ game: r.settings });
        rerenderRoom(s);
      },
      chat: () => rerenderRoom(s),
      // (a member whose game can't start was left on the lobby without a word: say why)
      start: (m) => startRoomGame(s, m).catch((e) => {
        console.warn('room game', e);
        lobbyState.status = `Could not start the game: ${e?.message || e}`;
        if (app.session === s) rerenderRoom(s);
      }),
      ended: () => { if (app.session === s && app.state === 'game') backToRoom(s); },
      closed: (_, why) => {
        if (app.session !== s) return;
        app.session = null;
        endLocal();
        showAddress(null);
        const message = { title: 'Room closed', items: [P(why)] };
        if (app.state === 'game') toTitle().then(() => { app.menu.stack = [S.main(), multiplayerScreen || S.multiplayer()]; go(message); });
        else { app.menu.stack = [S.main(), multiplayerScreen || S.multiplayer()]; go(message); }
      },
    }));
    // the room's other messages, for the lobby: a new name from someone's Options
    s.ws.addEventListener('message', (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m?.type === 'renamed') s.note(`${m.from} is now ${m.name}`);
    });
    copied = false;
    lobbyState.status = '';
    lobbyState.access = null;
    lobbyState.password = password || '';
    showLobby();
  }
  const rerenderRoom = (s) => { if (app.menu.screen?.room === s && !app.menu.popup) app.menu.render(); };
  function showLobby() {
    app.menu.stack = [S.main(), multiplayerScreen || S.multiplayer()];
    go(lobbyScreenOf);
  }
  async function backToRoom(s) {
    await toTitle();
    if (app.session === s) showLobby();
  }
  /** Out of the room (Leave, the pause menu's Leave room): the address loses the code too. */
  function leaveRoom() {
    const s = app.session;
    app.session = null;
    showAddress(null);
    s?.leave();
    endLocal();
  }
  /** Out of a local room: a room this page hosted closes for everyone; rooms are online again. */
  function endLocal() {
    if (hosting()) stopHosting();
    useLocal(null);
  }

  // The address bar shows the room's link (?join=CODE) while this page is in a room, so the address
  // itself can be shared; gone again when it leaves. Not in the apps (no address bar).
  function showAddress(code) {
    if (!/^https?:$/.test(location.protocol) || native() || (code && isLocal())) return;
    const params = new URLSearchParams(location.search);
    if (code) params.set('join', code);
    else params.delete('join');
    const q = params.toString();
    const want = location.pathname + (q ? '?' + q : '') + location.hash;
    if (want !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', want);
  }
  /** The room's invite link: the site's address (the apps: the website's) with ?join=CODE. */
  function inviteLink(code) {
    const u = new URL(/^https?:$/.test(location.protocol) && !native() ? location.href : SITE);
    u.search = '';
    u.hash = '';
    u.searchParams.set('join', code);
    // (a test page's own room server goes along; the real site's links never carry one)
    if (PARAMS.get('server') && u.origin === location.origin) u.searchParams.set('server', PARAMS.get('server'));
    return u.toString();
  }
  let copied = false;
  async function copyLink() {
    const s = app.session;
    if (!s?.room) return;
    const link = inviteLink(s.room.code);
    app.lastInviteLink = link;              // (tests)
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      s.note('Invite link copied.');
    } catch {
      s.note(link);                         // (no clipboard: the link in the chat, to copy by hand)
    }
    rerenderRoom(s);
  }
  /** ?join=CODE: into that room once the title is up (main.js boot). */
  S.fromLink = () => {
    const code = cleanCode(PARAMS.get('join'));
    if (!code) return;
    // (gone from the address until the room lets us in: showAddress puts it back then, and a
    // refused join leaves a clean address)
    showAddress(null);
    app.menu.stack = [S.main()];
    go(multiplayerScreen || S.multiplayer());
    go(S.join());
    joinCode(code, '');
  };
  // Options changed in a room (its Options button, or the pause menu's): the room's player list
  // shows the new name, colours and skin (the engine gets them from the config, main.js)
  let profileTimer = 0;
  onSettings((_, patch) => {
    if (!app.session || !['playerName', 'topColor', 'bottomColor', 'skin'].some((k) => k in patch)) return;
    clearTimeout(profileTimer);
    profileTimer = setTimeout(() => app.session?.send({ type: 'profile', name: settings.playerName, top: settings.topColor, bottom: settings.bottomColor, skin: settings.skin || '' }), 300);
  });

  // ---- a room's game: the same choices as skirmish and co-op. The host's settings say which;
  // everyone works the game out from them the same way (roomPick), so a joiner loads what the host
  // serves. Online games bring all their maps along (no fetching mid-game: each player needs them).
  const ROOM_GAMES = { dm: SKIRMISH_GAMES.dm, team: SKIRMISH_GAMES.dm, tf: SKIRMISH_GAMES.tf };
  const lqAllSp = () => ['start', ...lqEpisodes(index).flatMap((e) => e.maps), 'lq_end'].filter((m) => index.librequake.maps[m]);
  function roomPick(st) {
    if (st.mode === 'coop') {
      const game = COOP_GAMES().some(([g]) => g === st.coop) || isModRef(st.coop) ? st.coop : 'shareware';
      const eps = GAMES().find((g) => g.id === game)?.episodes || [];          // (Prodigy: one, its own)
      const ep = eps.find((e) => e.id === st.coopEp) || eps[0] || null;
      // (the introduction is the hub: online, every map of the game, as no map is fetched mid-game)
      const maps = !ep ? [] : ep.intro && game === 'librequake' ? lqAllSp() : ep.maps;
      return { game, eps, ep, maps, first: ep ? ep.first : 'start' };
    }
    const cat = CATALOG(), games = ROOM_GAMES[st.mode] || ROOM_GAMES.dm;
    const game = games.includes(st.game) ? st.game : games[0];
    const g = cat[game];
    const ep = g.eps.find((e) => e.id === st.ep) || g.eps[0];
    const map = ep.maps.includes(st.map) ? st.map : ep.maps[0];
    return { cat, games, game, g, ep, map };
  }

  /** The room's game: the host's engine serves it (through the room's broker), everyone else joins. */
  async function startRoomGame(s, m) {
    const st = m.settings;
    const iHost = m.host === s.you || (m.host === undefined && s.isHost);
    lobbyState.status = '';                  // (the last game's "Could not ..." goes)
    // (com_protocolname: the game's name the joiner announces and the host's server checks; the same
    // fixed one on every engine, see joinWatch)
    const broker = ['+set', 'net_ice_broker', brokerUrl(), '+set', 'pausable', '0', '+set', 'com_protocolname', 'FTE-Quake'];
    const join = ['+connect', '/' + m.resource], serve = ['+set', 'sv_port_rtc', '/' + m.resource];
    let spec;
    if (st.mode === 'coop') {
      let { game, maps, first } = roomPick(st);
      // a mod: every member fetches it from its source the same way (never from another member)
      let mod = {};
      if (isModRef(game)) {
        const m = await modSpec(game);
        ({ maps, first } = m);
        game = m.game;
        mod = { mod: m.mod, card: m.card };
      }
      spec = { game, maps, ...mod, seats: seatPlayers(1),
        args: [...broker, ...(iHost ? ['+set', 'coop', '1', '+set', 'deathmatch', '0', '+skill', String(st.skill), '+map', first, ...serve] : join)] };
    } else {
      const { ep, map } = roomPick(st);
      spec = matchSpec({ tf: st.mode === 'tf', team: st.mode === 'team', from: ep.src, map, pool: ep.maps, rules: st,
        extraArgs: broker, after: serve });
      if (!iHost) spec = { ...spec, args: [...broker, ...join], extraFiles: {} };
    }
    if (!iHost) await new Promise((r) => setTimeout(r, m.dropin ? 0 : 2500));     // (the host's server first)
    const game = { ...spec, relay: true, online: true };
    const eng = await startGame(game);
    if (eng && !iHost) joinWatch(s, game);
    return eng;
  }
  /**
   * A member's engine the host's server turns away keeps trying (FTE prints the server's reason and
   * connects again, for ever): back to the room then, with the reason in the lobby. (A joiner whose
   * engine announced another game name got "Game mismatch: This is a FTE-Quake server but you are
   * using FTE" and sat on the console; the room's games now take every ShareQuake engine, sv_main.c.)
   */
  const REFUSED = /^(Game mismatch: .+|Unable to connect to .+giving up|You were banned.*|Bad challenge\.?)$/;
  function joinWatch(s, game) {
    app.onLog = (t) => {
      if (app.game !== game || app.session !== s) { app.onLog = null; return; }
      const why = String(t).trim();
      if (!REFUSED.test(why)) return;
      app.onLog = null;
      lobbyState.status = `Could not join the game: ${why}`;
      backToRoom(s);
    };
  }

  // ---- the room's lobby (lobby.js: ShareDoom's boxes) ----
  const lobbyState = { status: '' };
  const LIMIT_TIMES = [[0, 'None'], [5, '5 min'], [10, '10 min'], [20, '20 min'], [30, '30 min']];
  const MODES = [['dm', 'Deathmatch'], ['team', 'Team deathmatch'], ['tf', 'Team Fortress'], ['coop', 'Co-op']];
  // (the Game box is narrow: long names short in the row, whole in the list)
  const GAME_SHORT = { shareware: 'Shareware', librequake: 'LibreQuake', curated: 'Curated', tf: 'TF' };
  const epShort = (v, o) => (o && o[1].length <= 14 ? o[1] : String(v).toUpperCase());
  /** The room's game, as the host edits it and everyone else reads it (readonly). */
  function roomSettingItems(r, ro) {
    const s = app.session, st = r.settings;
    const set = (k) => (v) => s.settings({ [k]: v });
    const pick = roomPick(st);
    const dd = (label, options, get, setter, extra) => ({ type: 'dropdown', label, options, get, set: setter, readonly: ro, ...extra });
    const items = [
      // (Team Fortress starts on its own maps; back from it, on the skirmish's default)
      dd('Mode', MODES, () => st.mode, (v) => s.settings(v === 'tf' ? { mode: v, game: 'tf', ep: 'tf', map: CATALOG().tf.eps[0].maps[0], fraglimit: 0 }
        : st.mode === 'tf' && v !== 'coop' ? { mode: v, game: 'shareware', ep: 'e1', map: 'e1m2' } : { mode: v })),
    ];
    if (st.mode === 'coop') {
      items.push(
        dd('Game', coopOptions(st), () => pick.game, (v) => s.settings({ coop: v, coopEp: GAMES().find((g) => g.id === v)?.episodes[0]?.id || '',
          modTitle: isModRef(v) ? coopOptions(st).find(([g]) => g === v)?.[1] || '' : '' })),
        ...(ro ? [] : [{ type: 'action', label: 'Browse mods', run: () => go(S.mods({ mode: 'lobby', useInRoom: (c) => useInRoom(c) })) }]),
        ...(pick.eps.length > 1 ? [dd('Episode', pick.eps.map((e) => [e.id, e.name]), () => pick.ep.id, set('coopEp'), { short: epShort })] : []),
        dd('Skill', SKILLS, () => st.skill, set('skill')),
      );
    } else {
      items.push(
        dd('Game', pick.games.map((id) => [id, pick.cat[id].title]), () => pick.game, (v) => { const e = pick.cat[v].eps[0]; s.settings({ game: v, ep: e.id, map: e.maps[0] }); },
          { short: (v) => GAME_SHORT[v] || v }),
        ...(pick.g.eps.length > 1 ? [dd('Episode', pick.g.eps.map((e) => [e.id, e.name]), () => pick.ep.id,
          (v) => s.settings({ ep: v, map: pick.g.eps.find((e) => e.id === v).maps[0] }), { short: epShort })] : []),
        dd('Map', pick.ep.maps.map((m) => [m, mapTitle(m)]), () => pick.map, set('map'), { short: (v) => v }),
        dd('Bots', Array.from({ length: 16 }, (_, n) => [n, n ? String(n) : 'None']), () => st.bots, set('bots')),
        dd('Bot skill', BOT_SKILL, () => st.botSkill, set('botSkill')),
        dd(st.mode === 'tf' ? 'Score limit' : 'Frag limit', LIMITS, () => st.fraglimit, set('fraglimit')),
        dd('Time limit', LIMIT_TIMES, () => st.timelimit, set('timelimit')),
        ...(st.mode !== 'tf' ? [{ type: 'toggle', label: 'Weapons stay', readonly: ro, get: () => !!st.weaponsStay, set: set('weaponsStay') }] : []),
        ...(st.mode !== 'tf' ? [{ type: 'toggle', label: 'Quad drop', readonly: ro, get: () => !!st.quadDrop, set: set('quadDrop') }] : []),
        { type: 'toggle', label: 'Allow exit', readonly: ro, get: () => st.allowExit !== false, set: set('allowExit') },
        dd('Start', START_RULES, () => st.readyUp !== false, set('readyUp')),
        { type: 'toggle', label: 'Autohop allowed', readonly: ro, get: () => !!st.autohop, set: set('autohop') },
      );
    }
    items.push({ type: 'heading', label: 'Room', left: true });
    items.push(dd('Privacy', isLocal() ? accessOptions('lan') : ACCESS, () => (s.isHost && lobbyState.access) || r.access, (v) => setAccess(v), { readonly: !s.isHost }));
    if (s.isHost && ((lobbyState.access || r.access) === 'password')) {
      items.push({ type: 'text', label: 'Password', max: 16, get: () => lobbyState.password || '', set: (v) => { lobbyState.password = v; setAccess('password'); } });
    }
    return items;
  }
  // the coop games, and the room's mod when this page does not list it (a member's view of the host's choice)
  const coopOptions = (st) => {
    const o = COOP_GAMES();
    return isModRef(st.coop) && !o.some(([g]) => g === st.coop) ? [...o, [st.coop, st.modTitle || 'A mod']] : o;
  };
  /** The Mods tab's "Use in this room": a mod for co-op, a DM map for the room's deathmatch. */
  function useInRoom(c) {
    const s = app.session;
    if (!s?.isHost) return;
    if (c.map) s.settings({ ...(s.room?.settings.mode === 'dm' || s.room?.settings.mode === 'team' ? {} : { mode: 'dm' }), game: 'curated', ep: 'dm', map: c.map.map });
    else s.settings({ mode: 'coop', coop: c.ref === 'mod:prodigy' ? 'prodigy' : c.ref, coopEp: '', modTitle: c.title.slice(0, 40) });
    showLobby();
  }
  function setAccess(a) {
    lobbyState.access = a;
    if (a === 'password' && !lobbyState.password) { lobbyState.status = 'Type a password for the room.'; app.menu.render(); return; }
    lobbyState.status = '';
    app.session?.send({ type: 'access', access: a, password: a === 'password' ? lobbyState.password : undefined });
    app.menu.render();
  }
  /** The Map box: the game and the level, from the room's settings. */
  function roomMapLines(st) {
    const pick = roomPick(st);
    if (st.mode === 'coop') {
      return [[coopOptions(st).find(([g]) => g === pick.game)?.[1] || pick.game, 'gold'], [pick.ep?.name || '', null],
        [`Co-op - ${SKILLS.find(([k]) => k === st.skill)?.[1] || ''}`, 'gray']];
    }
    const c = index.maps.find((x) => x.map === pick.map);
    return [
      ...(c && c.title !== pick.map ? [[c.title, 'gold'], [`${pick.map} - ${pick.cat[pick.game].title}`, null]]
        : [[pick.map, 'gold'], [pick.cat[pick.game].title, null]]),
      ...(c?.author ? [[`by ${c.author}${c.year ? ', ' + c.year : ''}`, 'gray']] : []),
      [MODES.find(([m]) => m === st.mode)?.[1] || '', 'gray'],
    ];
  }
  // (Start: Everyone ready, or the host's call: settings.readyUp, chosen with the room)
  const startProblem = (r) => (r.settings?.readyUp !== false && r.members.some((m) => m.id !== r.host && !m.ready) ? 'Waiting for everyone to be ready.' : '');
  const kickScreen = (m) => ({
    title: 'Kick',
    items: [
      P(`Ask ${m.name} to leave the room?`),
      { type: 'action', label: 'Kick', run: () => { app.session?.send({ type: 'kick', member: m.id }); app.menu.pop(); } },
      { type: 'action', label: 'Cancel', run: () => app.menu.pop() },
    ],
  });
  const lobbyScreenOf = lobbyScreen({
    app,
    session: () => app.session,
    settingItems: roomSettingItems,
    mapLines: roomMapLines,
    startProblem,
    start: () => { const s = app.session; if (s?.room && !startProblem(s.room)) s.start(); },
    ready: (on) => app.session?.send({ type: 'ready', ready: !!on }),
    joinGame: () => app.session?.send({ type: 'rejoin' }),
    options: () => go(S.options()),
    leave: (pop) => { leaveRoom(); if (pop) app.menu.pop(); },
    copyLink: () => copyLink(),
    copied: () => copied,
    local: () => (isLocal() ? (/^link:\/\/bt\//.test(serverUrl()) || hostingKind() === 'bt' ? 'Bluetooth' : 'LAN') : null),
    kick: (m) => go(kickScreen(m)),
    chat: (text) => app.session?.say(text),
    status: () => lobbyState.status,
    playing: () => app.state === 'game',
  });
  S.room = () => lobbyScreenOf;

  // ---- options: ShareDoom's (the player first, then Video, Sound, Controls) ----
  const opt = (label, key, extra) => ({ label, get: () => settings[key], set: (v) => update({ [key]: v }), ...extra });
  // the player colours: each name drawn in its colour; greyed while a team game (TF, team deathmatch)
  // sets them (the saved ones are kept for the next game: config.js gameColours)
  const teamColours = () => app.state === 'game' && !!app.game?.teamGame;
  const colourOf = (i) => app.theme?.playerColour?.(i) || null;
  // the skin: greyed in Team Fortress, where the class sets it (config.js leaves it out there)
  const tfSkin = () => app.state === 'game' && app.game?.game === 'tf';
  S.options = () => ({
    titlePic: 'p_option',
    title: 'Options',
    items: () => [
      { type: 'text', ...opt('Player name', 'playerName'), max: 15 },
      { type: 'dropdown', ...opt('Shirt colour', 'topColor'), options: COLOURS.map((c, i) => [i, c]), color: colourOf, disabled: teamColours() },
      { type: 'dropdown', ...opt('Pants colour', 'bottomColor'), options: COLOURS.map((c, i) => [i, c]), color: colourOf, disabled: teamColours() },
      ...(teamColours() ? [{ type: 'info', lines: ['Set by your team'], color: 'gray' }] : []),
      { type: 'dropdown', ...opt('Skin', 'skin'), options: skinOptions(), icon: (v, size) => skinIcon(app, v, size), disabled: tfSkin() },
      ...(tfSkin() ? [{ type: 'info', lines: ['Set by your class'], color: 'gray' }] : []),
      { type: 'toggle', ...opt('Shareware look', 'look'), hint: 'Quake shareware art over LibreQuake' },
      { type: 'gap' },
      { type: 'action', label: 'Video', run: () => go(S.video()) },
      { type: 'action', label: 'Sound', run: () => go(S.sound()) },
      { type: 'action', label: 'Controls', run: () => go(S.controls()) },
    ],
  });
  function skinOptions() {
    const out = [['', 'Default']];
    for (const s of index.skins) {
      if (s.from === 'tf28') out.push([s.id, `TF ${s.id.slice(3)}`]);
      else for (const p of s.pcx) out.push([p.replace(/\.pcx$/i, '').toLowerCase(), `${p.replace(/\.pcx$/i, '')} (${s.title.split(' ')[0]})`]);
    }
    return out;
  }
  S.controls = () => ({
    title: 'Controls',
    items: [
      { type: 'slider', ...opt('Mouse speed', 'mouseSensitivity'), min: 1, max: 20 },
      { type: 'toggle', ...opt('Invert mouse Y', 'invertMouse') },
      { type: 'toggle', ...opt('Always run', 'alwaysRun') },
      { type: 'gap' },
      { type: 'action', label: 'Quake keys', run: () => go(S.bindings()) },
      { type: 'action', label: 'Team Fortress keys', run: () => go(S.tfBindings()) },
      { type: 'action', label: 'Gamepad', run: () => go(S.gamepad()) },
      { type: 'action', label: 'Touch controls', run: () => go(S.touch()) },
    ],
  });
  S.gamepad = () => ({
    title: 'Gamepad',
    items: [
      { type: 'slider', ...opt('Stick dead zone', 'padDeadzone'), min: 0, max: 10 },
      { type: 'slider', ...opt('Stick turn speed', 'padTurn'), min: 1, max: 10 },
      { type: 'slider', ...opt('Stick look speed', 'padLook'), min: 1, max: 10 },
    ],
  });
  // Touch controls: ShareDoom's screen (as Doom Classic for iOS's Controls and Settings), less Auto
  // use and the scoreboard button (Quake: the Map button shows the scores)
  const size = (v) => 64 + v * 8;                 // stick size 64..128 in 9 steps
  const sizeStep = (v) => Math.round((v - 64) / 8);
  const askMotion = async () => {
    // iOS Safari only reports tilt after asking, from a tap.
    const DM = window.DeviceMotionEvent;
    if (DM?.requestPermission) { try { await DM.requestPermission(); } catch { /* denied */ } }
  };
  // Team Fortress's touch buttons (src/input/tftouch.js): each shown or hidden, and its size. They
  // move in "Move the controls" during a Team Fortress game.
  S.tfButtons = () => ({
    title: 'Team Fortress Buttons',
    items: () => [
      ...TfTouch.allButtons().map(([id, label]) => ({
        type: 'choice', label, options: [['off', 'Hidden'], ['0.75', 'Small'], ['1', 'Normal'], ['1.35', 'Large']],
        get: () => { const b = settings.tfButtons?.[id] || {}; return b.on === false ? 'off' : String(b.size || 1); },
        set: (v) => {
          const b = { ...(settings.tfButtons?.[id] || {}) };
          if (v === 'off') b.on = false; else { b.on = true; b.size = Number(v); }
          update({ tfButtons: { ...settings.tfButtons, [id]: b } });
        },
      })),
      { type: 'gap' },
      { type: 'para', text: 'Move them in Move the controls, in a game.', color: 'gray' },
      { type: 'action', label: 'Reset', run: () => { update({ tfButtons: {} }); app.menu.render(); } },
    ],
  });

  // The touch controls' own buttons (src/input/touch.js): each shown or hidden, and its size. They
  // move in "Move the controls". (Menu always shows: it is the way out.)
  S.touchButtons = () => ({
    title: 'Touch Buttons',
    items: () => [
      ...TOUCH_BUTTONS.map(([id, label]) => ({
        type: 'choice', label,
        disabled: id === 'fireStick' && settings.touchFireStick === 'off',
        options: [...(id === 'fireStick' ? [] : [['off', 'Hidden']]), ['0.75', 'Small'], ['1', 'Normal'], ['1.35', 'Large']],
        get: () => { const b = settings.touchButtons?.[id] || {}; return b.on === false ? 'off' : String(b.size || 1); },
        set: (v) => {
          const b = { ...(settings.touchButtons?.[id] || {}) };
          if (v === 'off') b.on = false; else { b.on = true; b.size = Number(v); }
          update({ touchButtons: { ...settings.touchButtons, [id]: b } });
        },
      })),
      { type: 'gap' },
      { type: 'action', label: 'Reset', run: () => { update({ touchButtons: {} }); app.menu.render(); } },
    ],
  });

  S.touch = () => ({
    title: 'Touch Controls',
    items: () => [
      { type: 'choice', label: 'Touch controls', options: [['auto', 'On touch screens'], ['on', 'Always'], ['off', 'Off']],
        get: () => settings.touchControls, set: (v) => update({ touchControls: v }) },
      { type: 'choice', label: 'Layout',
        options: [[0, 'Single thumbpad'], [1, 'Dual thumbpad'], [2, 'Direction wheel'], [3, 'Modern (swipe look)']],
        get: () => settings.touchScheme, set: (v) => update({ touchScheme: v, touchLayout: null }) },
      // (a stick that aims and fires: src/input/touch.js fireStick)
      { type: 'choice', label: 'Fire stick', options: [['off', 'Off'], ['extra', 'Extra'], ['swap', 'As right stick']],
        get: () => settings.touchFireStick, set: (v) => update({ touchFireStick: v }) },
      { type: 'action', label: 'Move the controls', run: () => app.editTouchLayout() },
      { type: 'action', label: 'Buttons', run: () => go(S.touchButtons()) },
      { type: 'action', label: 'Team Fortress buttons', run: () => go(S.tfButtons()) },
      { type: 'gap' },
      { type: 'slider', label: 'Move stick size', min: 0, max: 8,
        get: () => sizeStep(settings.touchMoveSize), set: (v) => update({ touchMoveSize: size(v) }) },
      { type: 'slider', label: 'Turn stick size', min: 0, max: 8, disabled: settings.touchScheme === 3,
        get: () => sizeStep(settings.touchTurnSize), set: (v) => update({ touchTurnSize: size(v) }) },
      { type: 'slider', label: 'Look speed across', min: 1, max: 10,
        get: () => settings.touchLookH, set: (v) => update({ touchLookH: v }) },
      { type: 'slider', label: 'Look speed up/down', min: 1, max: 10,
        get: () => settings.touchLookV, set: (v) => update({ touchLookV: v }) },
      { type: 'toggle', label: 'Invert across', get: () => settings.touchInvertX, set: (v) => update({ touchInvertX: v }) },
      { type: 'toggle', label: 'Invert up/down', get: () => settings.touchInvertY, set: (v) => update({ touchInvertY: v }) },
      // (the view back to level when nothing looks up or down: as Quake's lookspring)
      { type: 'choice', label: 'Lookspring', options: [['off', 'Off'], ['release', 'On letting go'], ['1', 'After 1 second'], ['2', 'After 2 seconds']],
        get: () => settings.touchLookspring, set: (v) => update({ touchLookspring: v }) },
      { type: 'slider', label: 'Lookspring speed', min: 1, max: 10, disabled: settings.touchLookspring === 'off',
        get: () => settings.touchSpringSpeed, set: (v) => update({ touchSpringSpeed: v }) },
      // (each slider sets only its own value)
      { type: 'slider', label: 'Tilt move speed', min: 0, max: 10, get: () => settings.tiltMove,
        set: (v) => { if (v && !settings.tiltMove) askMotion(); update({ tiltMove: v }); } },
      { type: 'slider', label: 'Tilt turn speed', min: 0, max: 10, get: () => settings.tiltTurn,
        set: (v) => { if (v && !settings.tiltTurn) askMotion(); update({ tiltTurn: v }); } },
      { type: 'gap' },
      { type: 'toggle', label: 'Center sticks', disabled: settings.touchScheme === 3, get: () => settings.centerSticks, set: (v) => update({ centerSticks: v }) },
      { type: 'toggle', label: 'Ramp turn', disabled: settings.touchScheme === 3, get: () => settings.rampTurn, set: (v) => update({ rampTurn: v }) },
      { type: 'toggle', label: 'Show controls', get: () => settings.drawControls, set: (v) => update({ drawControls: v }) },
      { type: 'slider', label: 'Controls opacity', min: 1, max: 10, get: () => settings.touchOpacity, set: (v) => update({ touchOpacity: v }) },
    ],
  });

  // Key bindings: two screens. The shared actions (ACTIONS less QUAKE_ONLY) are one setting shown in
  // both; Team Fortress's own (TF_ACTIONS) take over their keys in TF only (config.js binds them last).
  const bindItem = (table, key, [id, label]) => ({
    type: 'bind', label, get: () => bindingsOf(table, settings[key])[id],
    set: (slot, code) => { const n = { ...bindingsOf(table, settings[key]) }; n[id] = [...n[id]]; n[id][slot] = code; update({ [key]: n }); },
  });
  S.bindings = () => ({
    title: 'Quake Keys',
    items: () => ACTIONS.map((a) => bindItem(ACTIONS, 'bindings', a)),
  });
  S.tfBindings = () => ({
    title: 'Team Fortress Keys',
    items: () => [
      { type: 'heading', label: 'Team Fortress', left: true },
      ...TF_ACTIONS.map((a) => bindItem(TF_ACTIONS, 'tfBindings', a)),
      { type: 'heading', label: 'Shared with Quake', left: true },
      { type: 'para', text: 'These win over the Quake keys in Team Fortress.', color: 'gray' },
      ...ACTIONS.filter(([id]) => !QUAKE_ONLY.has(id)).map((a) => bindItem(ACTIONS, 'bindings', a)),
    ],
  });
  S.video = () => ({
    title: 'Video',
    items: () => [
      { type: 'slider', ...opt('Field of view', 'fov'), min: 70, max: 130 },
      { type: 'slider', ...opt('Brightness', 'brightness'), min: 0, max: 10 },
      { type: 'choice', ...opt('Screen size', 'viewSize'), options: [[100, 'Status bar'], [110, 'Small HUD'], [120, 'No HUD']] },
      { type: 'choice', ...opt('Textures', 'smoothTextures'), options: [[false, 'Classic'], [true, 'Smooth']] },
      { type: 'toggle', label: 'Crosshair', get: () => settings.crosshair, set: (v) => { update({ crosshair: v }); app.menu.render(); } },
      ...(settings.crosshair ? [
        { type: 'dropdown', ...opt('Crosshair style', 'crosshairStyle'), options: CROSSHAIR_STYLES,
          icon: (v, o) => crosshairIcon(app.theme, v, settings.crosshairColor, o) },
        { type: 'dropdown', ...opt('Crosshair colour', 'crosshairColor'), options: CROSSHAIR_COLOURS.map(([id, name]) => [id, name]),
          color: (v) => { const c = CROSSHAIR_COLOURS.find(([id]) => id === v); return c && v !== 'black' ? '#' + c[2].split(' ').map((n) => (+n).toString(16).padStart(2, '0')).join('') : null; } },
        { type: 'slider', ...opt('Crosshair opacity', 'crosshairAlpha'), min: 1, max: 10 },
        { type: 'choice', ...opt('Crosshair size', 'crosshairSize'), options: [[1, 'Small'], [2, 'Normal'], [3, 'Large'], [4, 'Huge']] },
      ] : []),
      { type: 'choice', ...opt('Weapon FOV', 'weaponFov'), options: [[0, 'Same as view'], ...[60, 70, 80, 90, 100, 110, 120].map((f) => [f, String(f)])] },
      { type: 'slider', ...opt('Weapon side', 'weaponSide'), min: -10, max: 10 },
      { type: 'slider', ...opt('Weapon height', 'weaponHeight'), min: -10, max: 10 },
      { type: 'slider', ...opt('Weapon depth', 'weaponDepth'), min: -10, max: 10 },
      { type: 'choice', ...opt('Weapon size', 'weaponSize'), options: [50, 60, 70, 80, 90, 100].map((p) => [p, `${p}%`]), hint: 'A lower Weapon FOV draws it bigger' },
      { type: 'toggle', ...opt('Damage flash', 'damageFlash') },
      { type: 'toggle', ...opt('Show FPS', 'showFps') },
      // (Light draws a smaller picture the screen scales up, for machines without a graphics driver;
      // Auto: light on a software renderer, src/engine/gpu.js. From the next game.)
      { type: 'choice', label: 'Quality', options: [['auto', `Auto (${gpuInfo().software ? 'light' : 'full'})`], ['high', 'Full'], ['low', 'Light']],
        get: () => settings.videoQuality, set: (v) => update({ videoQuality: v }) },
      ...crtItems(),
    ],
  });
  S.sound = () => ({
    title: 'Sound Volume',
    items: [
      { type: 'slider', ...opt('Sound volume', 'sfxVolume'), min: 0, max: 10 },
      { type: 'slider', ...opt('Music volume', 'musicVolume'), min: 0, max: 10 },
      { type: 'toggle', ...opt('Shareware music', 'lqMusic'), hint: "LibreQuake's soundtrack in the Quake shareware" },
      { type: 'toggle', ...opt('Random music', 'randomMusic'), hint: "LibreQuake's level music on maps with no music" },
      { type: 'toggle', ...opt('Menu sounds', 'uiSounds') },
    ],
  });

  // ---- saved games (single player and co-op) ----
  // Quake's own games share a page of slots; a mod (Arcane Dimensions, Block-Quake, one from
  // Quaddicted...) has a page of its own, opened from its pause menu and its page in Mods
  const bookOf = (g) => (g?.game === 'mod' && g.modRef ? g.modRef : QUAKE_BOOK);   // (a mod's ref: mod:ad, qd:<sha256>)
  const canSave = () => !app.session && !app.game?.saver
    && (['shareware', 'librequake', 'prodigy'].includes(app.game?.game) || (app.game?.game === 'mod' && !!app.game.modRef));
  async function openSaves(mode, book = bookOf(app.game)) {
    const slots = await listSaves(book);
    go({
      titlePic: mode === 'save' ? 'p_save' : 'p_load',
      title: mode === 'save' ? 'Save Game' : 'Load Game',
      items: slots.map((v, i) => ({
        type: 'action', label: v ? v.title || `Slot ${i + 1}` : '- empty -', disabled: mode === 'load' && !v,
        value: v ? new Date(v.time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
        run: () => (mode === 'save' ? saveTo(i, book) : loadFrom(i, book)),
      })),
    });
  }
  app.openSaves = openSaves;            // (screens-mods.js: a mod's page; tests)
  async function saveTo(slot, book = QUAKE_BOOK) {
    const eng = app.engine;
    const name = `s${slot}`;
    // FTE writes it within a frame or two: fte/sN.sav (or under the game's own folder); a big
    // level (Arcane Dimensions') takes some seconds. The slot's old file goes first, so the one
    // read is this save's.
    for (const f of eng.mod.fileNames().filter((x) => x.endsWith(`/${name}.sav`))) eng.mod.removeFile(f);
    eng.command(`save ${name}`);
    // (taken once its size holds still for a moment: never half written)
    let path = null, bytes = null, last = -1;
    for (let t = 0; t < 300; t++) {
      await new Promise((r) => setTimeout(r, 100));
      path = eng.mod.fileNames().find((f) => f.endsWith(`/${name}.sav`));
      bytes = path && eng.readFile(path);
      if (bytes && bytes.length === last) break;
      last = bytes ? bytes.length : -1;
    }
    if (!bytes) return go({ title: 'Save Game', items: [P('The game could not be saved.')] });
    const g = app.game;
    await putSave(slot, { bytes, path, spec: { game: g.game, maps: g.maps || [], seats: g.seats,
      ...(g.game === 'mod' ? { mod: g.mod, card: g.card, modRef: g.modRef } : {}) } }, book);
    app.menu.pop();
    closeMenu();
  }
  async function loadFrom(slot, book = QUAKE_BOOK) {
    const v = await getSave(slot, book);
    if (!v) return;
    // (the saved map comes first: maps after it are fetched as the game reaches them)
    const lines = new TextDecoder('latin1').decode(v.bytes.subarray ? v.bytes.subarray(0, 8192) : new Uint8Array(v.bytes).subarray(0, 8192)).split('\n');
    const map = lines.find((l) => /^[\w+-]+$/.test(l.trim()) && mapKnown(index, v.spec, l.trim()))?.trim();
    return startGame({ ...v.spec, need: map ? [map] : [], extraBytes: { [v.path]: v.bytes }, args: ['+load', `s${slot}`] });
  }

  // ---- in a game ----
  S.pause = () => ({
    title: 'Paused',
    noBack: true,
    items: [
      { type: 'action', label: 'Resume', run: () => closeMenu() },
      { type: 'action', label: 'Options', run: () => go(S.options()) },
      ...(canSave() ? [
        { type: 'action', label: 'Save Game', run: () => openSaves('save') },
        { type: 'action', label: 'Load Game', run: () => openSaves('load') },
      ] : []),
      ...(app.session ? [
        { type: 'action', label: app.session.isHost ? 'Return to Lobby' : 'Back to the Room', run: () => { const s = app.session; if (s.isHost) s.ended(); backToRoom(s); } },
        { type: 'action', label: 'Leave room', run: () => { leaveRoom(); toTitle(); } },
      ] : [
        { type: 'action', label: 'Quit Game', run: () => toTitle() },
      ]),
    ],
    onBack: () => { closeMenu(); return false; },
  });

  // ---- credits: one page per game, as ShareDoom's (src/shell/screens-credits.js) ----
  S.credits = creditsScreens(app, go).credits;

  return S;
}
