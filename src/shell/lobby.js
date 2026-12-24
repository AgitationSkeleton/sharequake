// The online room's lobby and Multiplayer > Find game, as ShareDoom's (its src/shell/lobby/): one
// screen of Quake boxes (menu.js `panels`, the layouts in style.css).
//
//   players   the room's people in their shirt and pants colours, each with a portrait of their skin
//             on the player model (as ShareDoom's status bar faces): host crown, Host / Ready / Not
//             ready, You; then the bots, who fill the free places (a person joining takes a bot's).
//             Every row's portrait sits in the same square slot, the picture filling it, the shirt and
//             pants colours in a strip under it
//   buttons   Join game / Start / Ready, Options, Leave, and why Start waits
//   chat      the room's chat log and a line to type in
//   map       the chosen game and map
//   room      the code, Copy link
//   settings  the game (mode, game, episode, map, bots, rules), then the room's privacy; the host
//             edits them, everyone else reads them
//
// Wide windows get three columns, phones one or two (the menu scrolls). The room's state and actions
// come from screens.js (L below).

import { clone, snapScale } from './theme.js';
import { skinIcon } from './skinpic.js';

const MODE_NAME = { dm: 'Deathmatch', team: 'Team deathmatch', tf: 'Team Fortress', coop: 'Co-op' };
const FACE_H = 18;                        // a player's portrait, in menu pixels, square (style.css .pface)
const FACE_FRAME = 0.4;                   // its part of the player model, from the top: head and shoulders
const BOT_COLOUR = 0;                     // the bots' portrait: the default skin in grey (their colours vary)
const ACCESS_NAME = { public: 'Public', password: 'Password', invite: 'Invite only' };
export const ROOM_MAX = 16;               // people in a room (server/src/room.js MAX_MEMBERS); bots never count

/** A colour (#rrggbb) darkened to k (0..1): the player bars stay dark enough for the text. */
function dim(hex, k) {
  if (!hex) return null;
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${Math.round(((n >> 16) & 255) * k)}, ${Math.round(((n >> 8) & 255) * k)}, ${Math.round((n & 255) * k)})`;
}

/**
 * @param {object} L  screens.js: app, session() (the Session), settingItems(room, readonly),
 *   mapLines(settings) -> [[text, color]], start(), startProblem(room), ready(on), joinGame(),
 *   options(), leave(), copyLink(), copied(), kick(member), chat(text), status(), playing()
 */
export function lobbyScreen(L) {
  const { app } = L;
  const ui = { chatDraft: '' };

  const layoutOf = () => {
    const w = innerWidth, h = innerHeight;
    const s3 = Math.floor(Math.min(w / 640, h / 330));
    if (s3 >= 2) return { name: 'lobby3', S: Math.min(4, s3) };
    if (w >= 800) return { name: 'lobby2', S: 2 };
    return { name: 'lobby1', S: 2 };
  };
  // panel widths inside the frames, in menu pixels (for wrapping)
  const innerOf = (lay, id) => {
    if (lay.name === 'lobby3') return { players: 196, chat: 196, map: 150, room: 150, settings: 196, buttons: 360 }[id];
    if (lay.name === 'lobby2') return Math.floor((innerWidth / lay.S - 60) / 2) - 4;
    return Math.floor(innerWidth / lay.S) - 34;
  };

  const screen = {
    lobby: true,
    get room() { return L.session(); },                // (screens.js re-renders the screen of its session)
    get title() { return L.session()?.room?.name || 'Lobby'; },
    layout: () => layoutOf().name,
    scale: () => layoutOf().S,
    onBack: () => { L.leave(); return true; },
    panels: () => {
      const s = L.session();
      const room = s?.room;
      const lay = layoutOf();
      if (!room) return [{ id: 'players', items: [{ type: 'para', text: `Joining room ${s?.code || ''}...`, color: 'gray', center: true }] }];
      return [
        { id: 'players', title: `Players ${room.members.length}/${ROOM_MAX}`, inner: innerOf(lay, 'players'), items: playerItems(s, room) },
        { id: 'buttons', row: true, inner: innerOf(lay, 'buttons'), items: buttonItems(s, room) },
        { id: 'chat', title: 'Chat', cls: 'chatbox', inner: innerOf(lay, 'chat'), items: chatItems(s, room, innerOf(lay, 'chat')) },
        { id: 'map', title: 'Map', inner: innerOf(lay, 'map'), items: mapItems(room) },
        { id: 'room', title: 'Room', tag: ACCESS_NAME[room.access] || '', row: true, cls: 'roombox', inner: innerOf(lay, 'room'), items: roomItems(s, room) },
        { id: 'settings', title: 'Game', inner: innerOf(lay, 'settings'), items: settingItems(s, room) },
      ];
    },
  };

  // ---- players ---------------------------------------------------------------------------------
  const colourOf = (i) => (Number.isInteger(i) ? app.theme?.playerColour?.(i) : null);

  function playerItems(s, room) {
    const rows = room.members.map((m) => {
      const kickable = s.isHost && m.id !== s.you;
      return {
        type: 'custom', cls: 'pslot-row',
        run: kickable ? () => L.kick(m) : undefined,
        render: ({ t, S, sel }) => memberBar(t, S, sel, s, room, m),
      };
    });
    // the bots: as many as the host set, in the places people leave free (never more than fit)
    const st = room.settings || {};
    const bots = st.mode === 'coop' ? 0 : Math.max(0, Math.min(st.bots || 0, ROOM_MAX - room.members.length));
    if (bots) rows.push({ type: 'custom', cls: 'pslot-row', render: ({ t, S }) => botBar(t, S, bots, st) });
    return rows;
  }

  function memberBar(t, S, sel, s, room, m) {
    const bar = document.createElement('div');
    bar.className = 'pslot compact human' + (sel ? ' sel' : '');
    bar.dataset.member = m.id;
    bar.dataset.name = m.name;
    const top = colourOf(m.top), bottom = colourOf(m.bottom);
    bar.style.setProperty('--pc', dim(top, 0.32) || 'rgb(70, 50, 30)');
    bar.style.setProperty('--pd', dim(bottom || top, 0.18) || 'rgb(40, 28, 16)');
    bar.style.setProperty('--st', top || '#7a5a3a');
    bar.style.setProperty('--sb', bottom || top || '#4a3420');
    const info = document.createElement('div');
    info.className = 'pinfo';
    const name = document.createElement('div');
    name.className = 'pname';
    const txt = (str, color) => clone(t.smallText(String(str), { color }), S);
    name.append(txt(m.name, null));
    if (m.id === room.host) name.append(crown(S));
    const tags = document.createElement('div');
    tags.className = 'ptags';
    const tag = (str, color, key) => { const c = txt(str, color); c.classList.add('ptag'); c.dataset.tag = key; tags.append(c); };
    if (m.id === room.host) tag('Host', 'gold', 'host');
    else if (m.ready) tag('Ready', 'green', 'ready');
    else tag('Not ready', 'gray', 'notready');
    if (m.id === s.you) tag('You', null, 'you');
    info.append(name, tags);
    const shirt = Number.isInteger(m.top) ? m.top : 0, pants = Number.isInteger(m.bottom) ? m.bottom : shirt;
    bar.append(portrait(typeof m.skin === 'string' ? m.skin : '', shirt, pants, S), info);
    return bar;
  }

  /**
   * A skin on the player model, head and shoulders (skinpic.js), in the given colours: ShareDoom's face
   * beside each player. The member's own skin, else the game's (''); the model as this page looks. The
   * same square slot in every row (style.css .pface), the picture filling it: a square picture, so the
   * head is in the middle (skinpic.js keeps the back and cuts the gun's barrel to the picture's width).
   * The slot takes the picture's own size: the picture is drawn in whole device pixels per menu pixel
   * (snapScale), which at a fractional display scale (125%: S 2 -> 2.4) is bigger than S menu pixels,
   * and a slot of S menu pixels cut it off.
   */
  function portrait(skin, top, bottom, S) {
    const box = document.createElement('div');
    box.className = 'pface';
    const u = snapScale(S);
    box.style.width = `${FACE_H * u}px`;
    box.style.height = `${(FACE_H + 2) * u}px`;         // (and the colours' strip under the picture)
    box.style.setProperty('--strip', `${2 * u}px`);
    box.append(skinIcon(app, skin, { h: FACE_H, S, top, bottom, frame: FACE_FRAME, aspect: 1 }));
    return box;
  }

  function botBar(t, S, n, st) {
    const bar = document.createElement('div');
    bar.className = 'pslot compact bot';
    bar.dataset.bots = n;
    bar.style.setProperty('--pc', 'rgb(46, 46, 46)');
    bar.style.setProperty('--pd', 'rgb(24, 24, 24)');
    const info = document.createElement('div');
    info.className = 'pinfo';
    const name = document.createElement('div');
    name.className = 'pname';
    name.append(clone(t.smallText(n === 1 ? '1 bot' : `${n} bots`, {}), S));
    const tags = document.createElement('div');
    tags.className = 'ptags';
    const skill = { 0.25: 'Easy', 0.5: 'Normal', 0.75: 'Hard', 1: 'Nightmare' }[st.botSkill] || '';
    tags.append(clone(t.smallText('Bot', { color: 'gold' }), S));
    if (skill) tags.append(clone(t.smallText(skill, { color: 'gray' }), S));
    // a person joining a full game takes a bot's place (nb_bot.c NB_MakeRoomForHuman). Short enough for
    // one line on a phone; word by word all the same, so it wraps rather than being cut off
    const note = document.createElement('div');
    note.className = 'ptags pnote';
    for (const w of 'Leave if full'.split(' ')) note.append(clone(t.smallText(w, { color: 'gray' }), S));
    info.append(name, tags, note);
    bar.append(portrait('', BOT_COLOUR, BOT_COLOUR, S), info);
    return bar;
  }

  // ---- chat ------------------------------------------------------------------------------------
  function chatItems(s, room, inner) {
    return [
      { type: 'custom', render: ({ t, S }) => chatLog(t, S, s, room, inner) },
      {
        type: 'text', label: '>', wide: true, cls: 'chatline', max: 120, placeholder: 'Say something',
        get: () => ui.chatDraft, set: (v) => { ui.chatDraft = v; },
        submit: (v) => { ui.chatDraft = ''; L.chat(v); },
      },
    ];
  }

  function chatLog(t, S, s, room, inner) {
    const box = document.createElement('div');
    box.className = 'chatlog';
    const nameColour = (name) => colourOf(room.members.find((m) => m.name === name)?.top) || 'gold';
    for (const e of s.chat) {
      const name = e.name ? `${e.name}: ` : '';
      const lines = app.menu.wrap(t, name + e.text, inner);
      lines.forEach((line, k) => {
        const row = document.createElement('div');
        row.className = 'cline' + (e.name ? '' : ' sys');
        let rest = line;
        if (k === 0 && name && rest.startsWith(name.trim())) {
          row.append(clone(t.smallText(name, { color: nameColour(e.name) }), S));
          rest = rest.slice(name.length);
        }
        if (rest) row.append(clone(t.smallText(rest, { color: e.name ? null : 'gray' }), S));
        box.append(row);
      });
    }
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });   // (newest at the bottom, in view)
    return box;
  }

  // ---- map -------------------------------------------------------------------------------------
  function mapItems(room) {
    return L.mapLines(room.settings || {}).map(([text, color]) => ({ type: 'para', text, color, center: true }));
  }

  // ---- room: the code, its link ----------------------------------------------------------------
  function roomItems(s, room) {
    // (a local game: found on the network or nearby, never by code)
    const local = L.local?.();
    if (local) return [{ type: 'para', text: `${local} game`, color: 'gold', center: true }];
    return [
      {
        type: 'custom', cls: 'code-row',
        render: ({ t, S }) => {
          const d = document.createElement('div');
          d.className = 'roomcode';
          d.dataset.code = room.code;
          d.append(clone(t.smallText(room.code || s.code || '', { color: 'red' }), S * 2));
          return d;
        },
      },
      { type: 'action', label: L.copied() ? 'Link copied' : 'Copy link', id: 'copy-link', run: () => L.copyLink() },
    ];
  }

  // ---- settings --------------------------------------------------------------------------------
  function settingItems(s, room) {
    return L.settingItems(room, !s.isHost || room.inGame);
  }

  // ---- buttons ---------------------------------------------------------------------------------
  function buttonItems(s, room) {
    const items = [];
    const playing = L.playing();
    if (room.inGame && !playing) items.push({ type: 'action', label: 'Join game', run: () => L.joinGame() });
    const why = !room.inGame && s.isHost ? L.startProblem(room) : '';
    if (!room.inGame && s.isHost) items.push({ type: 'action', label: 'Start', disabled: !!why, run: () => L.start() });
    const me = room.members.find((m) => m.id === s.you);
    // (no Ready where the host starts whenever they like)
    if (!s.isHost && room.settings?.readyUp !== false) items.push({ type: 'toggle', label: 'Ready', get: () => !!me?.ready, set: (v) => L.ready(v) });
    items.push({ type: 'action', label: 'Options', run: () => L.options() });
    items.push({ type: 'action', label: 'Leave', run: () => L.leave(true) });
    const lines = [];
    if (why) lines.push([why, 'gray']);
    if (!room.inGame && !s.isHost) lines.push([room.settings?.readyUp === false ? 'The host starts the game.' : me?.ready ? 'Waiting for the host to start.' : 'Say you are ready, then the host starts.', 'gray']);
    if (room.inGame && !playing) lines.push(['A game is under way: you can drop in.', 'gray']);
    if (L.status()) lines.push([L.status(), 'red']);
    for (const [text, color] of lines) items.push({ type: 'para', text, color, center: true });
    return items;
  }

  return screen;
}

/** A small gold crown for the host (drawn here, not taken from any game): ShareDoom's. */
function crown(S) {
  const c = document.createElement('canvas');
  const rows = ['1.1.1', '11111', '11111', '22222'];
  c.width = 5; c.height = 4;
  const g = c.getContext('2d');
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === '.') return;
    g.fillStyle = ch === '1' ? '#f0c040' : '#b8740c';
    g.fillRect(x, y, 1, 1);
  }));
  c.className = 'crown';
  c.style.width = 5 * S + 'px';
  c.style.height = 4 * S + 'px';
  return c;
}

// ---- Multiplayer > Find game ---------------------------------------------------------------------
//
//   Vio's room                                   2/16
//   Deathmatch - e1m3  Necropolis                IN GAME
//   Host Vio - 3 bots                            PASSWORD
//
// Above the list: a live search, a room code with Join, and Refresh. GET /lobbies entries:
// { code, name, hostName, access, inGame, players, maxPlayers, game: { mode, map, bots } }.

/**
 * @param {object} F { app, list() -> rooms, join(code, password), passwordScreen(code), status(),
 *   mapTitle(map), cleanCode(text) }
 */
export function findGameScreen(F) {
  const { app } = F;
  const st = { rooms: null, error: '', search: '', code: '', rtt: 0 };
  const local = F.local ? { lan: 'LAN', bt: 'Bluetooth' }[F.local] : null;
  // (local rooms: the list follows the hosts as they are found and lost)
  F.update = (rooms) => { st.rooms = rooms; app.menu.render(); };

  const refresh = async () => {
    st.rooms = null;
    st.error = '';
    app.menu.render();
    const t0 = performance.now();
    try {
      st.rooms = await F.list();
      st.rtt = local ? 0 : Math.round(performance.now() - t0);
    } catch (e) { st.error = local ? e?.message || 'Could not look for games.' : 'The room server did not answer.'; }
    app.menu.render();
  };
  refresh();

  const narrow = () => innerWidth < 640;
  const gameLine = (g) => (g ? `${MODE_NAME[g.mode] || g.mode || ''} - ${g.mode === 'coop' ? g.map || '' : F.mapTitle(g.map || '')}` : '');
  const hostLine = (r) => [r.hostName ? `Host ${r.hostName}` : '', r.game?.mode !== 'coop' && r.game?.bots ? `${r.game.bots} bot${r.game.bots > 1 ? 's' : ''}` : ''].filter(Boolean).join(' - ');
  const matches = (r) => {
    const q = st.search.trim().toLowerCase();
    return !q || [r.name, r.hostName, gameLine(r.game), r.code].some((x) => x && String(x).toLowerCase().includes(q));
  };
  const full = () => ({
    title: 'Room Full',
    items: [
      { type: 'para', text: 'That room is full.', center: true },
      { type: 'action', label: 'OK', run: () => app.menu.pop() },
    ],
  });

  const screen = {
    title: local ? `Find ${local} Game` : 'Find Game',
    finder: true,
    onBack: () => { F.leaving?.(); },
    layout: () => (narrow() ? 'find find1' : 'find'),
    scale: () => (narrow() ? 2 : Math.max(2, Math.min(4, Math.floor(Math.min(innerWidth / 470, innerHeight / 300))))),
    panels: () => {
      const list = (st.rooms || []).filter(matches);
      return [
        {
          id: 'controls', row: true, items: [
            { type: 'text', label: 'Search', max: 24, live: true, placeholder: 'Name, game, map', get: () => st.search, set: (v) => { st.search = v; app.menu.render(); } },
            ...(local ? [] : [
              { type: 'text', label: 'Code', max: 6, get: () => st.code, set: (v) => { st.code = F.cleanCode(v); }, submit: (v) => { st.code = F.cleanCode(v); F.join(st.code, ''); } },
              { type: 'action', label: 'Join', run: () => F.join(st.code, '') },
            ]),
            { type: 'action', label: 'Refresh', run: refresh },
          ],
        },
        {
          id: 'rooms', items: [
            ...(st.rooms === null ? [{ type: 'para', text: st.error || (local ? `Looking for ${local} games...` : 'Looking for rooms...'), color: st.error ? 'red' : 'gray', center: true }] : []),
            ...(st.rooms && !st.rooms.length ? [{ type: 'para', text: local ? `No ${local} games found yet. Host one!` : 'No public rooms right now. Host one!', color: 'gray', center: true }] : []),
            ...(st.rooms?.length && !list.length ? [{ type: 'para', text: 'No rooms match.', color: 'gray', center: true }] : []),
            ...list.map((r) => row(r)),
            ...(F.status() ? [{ type: 'para', text: F.status(), color: 'red', center: true }] : []),
          ],
        },
      ];
    },
  };

  function row(r) {
    const max = r.maxPlayers || ROOM_MAX;
    const players = r.players ?? 0;                   // (people: bots make room for them)
    const isFull = players >= max;
    return {
      type: 'custom', cls: 'room-row', room: r.code, full: isFull,
      run: () => (isFull ? app.menu.push(full()) : r.access === 'password' ? app.menu.push(F.passwordScreen(r.code, r)) : F.join(r.code, '', r)),
      render: ({ t, S, sel }) => {
        const txt = (s, color) => clone(t.smallText(String(s), { color }), S);
        const el = document.createElement('div');
        el.className = 'roomcard nothumb' + (sel ? ' sel' : '') + (isFull ? ' full' : '');
        el.dataset.code = r.code;
        const mid = document.createElement('div');
        mid.className = 'rtext';
        const l1 = document.createElement('div'); l1.className = 'rl1';
        l1.append(txt(r.name || 'Room', sel ? null : 'gold'));
        const l2 = document.createElement('div'); l2.className = 'rl2';
        l2.append(txt(gameLine(r.game), null));
        const l3 = document.createElement('div'); l3.className = 'rl3';
        l3.append(txt(hostLine(r), 'gray'));
        mid.append(l1, l2, l3);
        const side = document.createElement('div');
        side.className = 'rside';
        const count = document.createElement('div');
        count.className = 'rcount';
        count.append(txt(`${players}/${max}`, isFull ? 'red' : null));
        const ping = document.createElement('div');
        ping.className = 'rnet';
        if (st.rtt) ping.append(txt(`${st.rtt}ms`, 'gray'));
        const tags = document.createElement('div');
        tags.className = 'rtags';
        if (r.inGame) tags.append(txt('In game', 'gold'));
        if (r.access === 'password') tags.append(txt('Password', 'gray'));
        side.append(count, ping, tags);
        el.append(mid, side);
        return el;
      },
    };
  }

  screen.state = st;
  return screen;
}
