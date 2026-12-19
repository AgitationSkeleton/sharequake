// A room: one Durable Object for each, named by the room's code. Two kinds of WebSocket reach it.
//
// 1. Members' pages: /rooms/<CODE>. JSON messages: the lobby (names, chat, the host's settings,
//    start). From the page:
//      hello {name, token, password}   first, always
//      chat {text}  ping {t}  leave {}  rejoin {}   (rejoin: into the game under way again)
//      ready {ready}   profile {name, top, bottom, skin}   (Options changed in the room: the player list follows)
//      settings {name, mode, game, ep, map, bots, botSkill, fraglimit, timelimit, autohop, weaponsStay, quadDrop, allowExit, readyUp, coop, coopEp, skill, modTitle}   (the host)
//               coop: shareware | librequake | prodigy | mod:<curated id> | qd:<Quaddicted sha256>
//      access {access, password}  kick {member}  start {}  ended {}                     (the host)
//    From the room:
//      welcome {you, room}  room {room}  chat {from, name, text}  joined {name}  left {name}  renamed {member, from, name}
//      start {resource, restart}   a game: the host's engine serves it, everyone connects to it
//      ended {}  host {member, name}  pong {t}  error {reason}  kicked {}
//    Close codes: 4001 password, 4002 full, 4003 kicked, 4008 no hello in time.
//
// 2. The engines: FTE's WebRTC broker, /<protocol>/<RESOURCE> with the WebSocket subprotocol
//    rtc_host (the host's engine, its server) or rtc_client (everyone else's). RESOURCE is the
//    room's code and a key made new for each game ("ABC234-0f1e2d3c"), sent only to the room's
//    members in `start`: a room code alone reaches no game. Frames are binary, as FTE's own broker
//    (engine/common/net_wins.c): [type][client lo][client hi][payload], types
//      0 PEERLOST  1 GREETING  2 NEWPEER  3 OFFER  4 CANDIDATE  5 ACCEPT  6 SERVERINFO  8 NAMEINUSE
//    and 0x40, the game's packets: ShareQuake relays the game here instead of over WebRTC (the
//    engine's [sharequake] relay mode, ftejslib.js), as ShareDoom's rooms do. A client sends
//    [t][ff ff][...], which the host gets as [t][client][...]; the host sends [t][client][...],
//    which that client gets as [t][ff ff][...].
//
// When the host leaves, the oldest member is the host from then on; a game under way ends and
// starts again on the new host (start {restart: true}).

import { DurableObject } from 'cloudflare:workers';
import { json, allowedOrigin, sha256Hex, cleanName, clientIp } from './http.js';
import { discord, plain, lasted, gameText, gameName } from './discord.js';

const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
export const RESOURCE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}-[0-9a-f]{8}$/;
const MAX_MEMBERS = 16;
const HELLO_MS = 10000;
const REPORT_MS = 15000;
const MAX_FRAME = 4096;          // a Quake packet is under 1450 bytes; offers fit too
const FRAMES_PER_S = 600;        // per broker socket and client (a client sends up to 150 a second: cl_netfps;
                                 // the host's one socket answers every client's, so its limit is this per client)
const JSON_PER_S = 30;            // a member's lobby messages a second (chat, settings, pings...)
const CHAT_BUDGET = 5, CHAT_WINDOW_MS = 5000;   // chat lines a member may send in that time
const MODES = new Set(['dm', 'team', 'tf', 'coop']);
const MOD_REF = /^(mod:[a-z0-9_]{1,24}|qd:[0-9a-f]{64})$/;
const ACCESS_NAMES = { public: 'public', password: 'with a password', invite: 'invite only' };
const SETTINGS_LOG_MS = 10000;   // settings go to the owner's log once they have settled this long
// The game as the owner's log says it: "Co-op, LibreQuake, skill 1", "Deathmatch, lqdm2, frag limit 25, 10 min"
const gameOf = (s) => (s.mode === 'coop' ? { mode: 'coop', map: `${MOD_REF.test(s.coop) ? s.modTitle || 'a mod' : gameName(s.coop)}, skill ${s.skill}` }
  : { mode: s.mode, map: s.map, fraglimit: s.fraglimit, timelimit: s.timelimit });

const ICE = { PEERLOST: 0, GREETING: 1, NEWPEER: 2, NAMEINUSE: 8, DATA: 0x40 };
const enc = new TextEncoder();
const frame = (type, cl, text = '') => {
  const t = enc.encode(text);
  const f = new Uint8Array(3 + t.length + 1);
  f[0] = type; f[1] = cl & 0xff; f[2] = (cl >> 8) & 0xff;
  f.set(t, 3);
  return f;
};

/** Binary messages in order, as Uint8Array (ArrayBuffer, or a Blob where a runtime gives those). */
function binary(ws, f) {
  let chain = Promise.resolve();
  ws.addEventListener('message', (e) => {
    if (typeof e.data === 'string') return;
    if (e.data instanceof Blob || typeof e.data.arrayBuffer === 'function') {
      chain = chain.then(() => e.data.arrayBuffer()).then((b) => f(new Uint8Array(b))).catch(() => {});
    } else chain = chain.then(() => f(new Uint8Array(e.data)));
  });
}

function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** POST /rooms {name, access, password} -> {code}; GET /rooms/<CODE> (WebSocket) -> the room. */
export async function handleRooms(request, env, url) {
  if (url.pathname === '/rooms' && request.method === 'POST') {
    if (!allowedOrigin(env, request.headers.get('Origin'))) return json(env, request, { error: 'origin' }, 403);
    const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));
    if (!(await lobby.allowMake(clientIp(request)))) return json(env, request, { error: 'rate' }, 429);
    let body = {};
    try { body = await request.json(); } catch { /* defaults */ }
    for (let tries = 0; tries < 5; tries++) {
      const code = newCode();
      const stub = env.ROOM.get(env.ROOM.idFromName(code));
      if (await stub.create(code, body)) return json(env, request, { code });
    }
    return json(env, request, { error: 'busy' }, 503);
  }
  const m = /^\/rooms\/([^/]+)$/.exec(url.pathname);
  if (m && CODE_RE.test(m[1])) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      const info = await env.ROOM.get(env.ROOM.idFromName(m[1])).info();
      return json(env, request, info.exists ? info : { exists: false }, info.exists ? 200 : 404);
    }
    if (!allowedOrigin(env, request.headers.get('Origin'))) return new Response('origin', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(request);
  }
  return json(env, request, { error: 'not found' }, 404);
}

/** The broker: a game's engines, by resource (room code + game key). */
export async function handleBroker(request, env, resource) {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
  if (!allowedOrigin(env, request.headers.get('Origin'))) return new Response('origin', { status: 403 });
  return env.ROOM.get(env.ROOM.idFromName(resource.slice(0, 6))).fetch(request);
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;                 // null: no such room
    this.members = new Map();         // id -> { id, name, ws, token, joined }
    this.nextId = 1;
    this.host = null;                 // the host's broker socket (rtc_host)
    this.clients = new Map();         // client number -> broker socket (rtc_client)
  }

  // ---- RPC from the Worker and the master server ----
  async create(code, opts = {}) {
    if (this.room) return false;
    this.room = {
      code,
      name: cleanName(opts.name, 30) || 'Quake',
      access: ['public', 'password', 'invite'].includes(opts.access) ? opts.access : 'public',
      passwordHash: opts.access === 'password' && opts.password ? await sha256Hex(code + ':' + String(opts.password).slice(0, 64)) : null,
      hostId: null,
      // (readyUp: the start waits for everyone to be ready, or is the host's call; chosen with the room)
      settings: { mode: 'dm', game: 'shareware', ep: 'e1', map: 'e1m2', bots: 3, botSkill: 0.5, fraglimit: 25, timelimit: 10, autohop: false, weaponsStay: true, quadDrop: false, allowExit: true, readyUp: opts.readyUp !== false, coop: 'shareware', coopEp: 'e1', skill: 1 },
      inGame: false,
      key: null,
      created: Date.now(),
    };
    await this.ctx.storage.setAlarm(Date.now() + 60000);     // a room nobody enters closes
    return true;
  }

  async info() {
    if (!this.room) return { exists: false };
    const { code, name, access, inGame, settings } = this.room;
    return { exists: true, code, name, access, inGame, members: this.members.size, game: { mode: settings.mode, map: settings.map } };
  }

  async alarm() {
    if (!this.room) return;
    if (!this.members.size) return this.close(this.room.announced ? 'empty' : 'unused');
    this.report();
    await this.ctx.storage.setAlarm(Date.now() + REPORT_MS);
  }

  // ---- WebSockets ----
  async fetch(request) {
    if (!this.room) return new Response('no such room', { status: 404 });
    const url = new URL(request.url);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    try { server.binaryType = 'arraybuffer'; } catch { /* (older runtimes: Blobs, see binary()) */ }
    if (url.pathname.startsWith('/rooms/')) {
      this.member(server, request);
      return new Response(null, { status: 101, webSocket: client });
    }
    // the broker: the subprotocol says host or client; the resource must be this room's game
    const protos = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map((s) => s.trim());
    const kind = protos.includes('rtc_host') ? 'rtc_host' : protos.includes('rtc_client') ? 'rtc_client' : null;
    const resource = url.pathname.split('/').pop();
    const headers = kind ? { 'Sec-WebSocket-Protocol': kind } : {};
    if (!kind || !this.room.inGame || resource !== `${this.room.code}-${this.room.key}`) {
      setTimeout(() => server.close(4000, 'no such game'), 0);
      return new Response(null, { status: 101, webSocket: client, headers });
    }
    if (kind === 'rtc_host') this.brokerHost(server, resource); else this.brokerClient(server);
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  // ---- members ----
  member(ws, request) {
    const m = { id: this.nextId++, name: null, ws, token: null, joined: Date.now() };
    const helloTimer = setTimeout(() => { if (!m.name) ws.close(4008, 'no hello'); }, HELLO_MS);
    // (a member's JSON messages: at most 8 KB each and JSON_PER_S a second; past that the socket closes,
    // as ShareDoom's rooms do. Its chat has a budget of its own: CHAT_BUDGET lines in CHAT_WINDOW_MS)
    const jsonLimit = this.limiter(() => JSON_PER_S / FRAMES_PER_S);
    ws.addEventListener('message', async (e) => {
      if (typeof e.data !== 'string') return;
      if (e.data.length > 8192) return;
      if (!jsonLimit()) { try { ws.close(4007, 'rate'); } catch { /* gone */ } return; }
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (!m.name) {
        if (msg.type !== 'hello') return;
        clearTimeout(helloTimer);
        return this.hello(m, msg);
      }
      this.onMessage(m, msg);
    });
    const gone = () => { clearTimeout(helloTimer); this.leave(m); };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
  }

  async hello(m, msg) {
    const r = this.room;
    if (r.passwordHash && this.members.size > 0) {     // (the maker, first in, set it)
      const h = await sha256Hex(r.code + ':' + String(msg.password || '').slice(0, 64));
      if (h !== r.passwordHash) { m.ws.close(4001, 'password'); return; }
    }
    if (this.members.size >= MAX_MEMBERS) { m.ws.close(4002, 'full'); return; }
    m.name = this.uniqueName(cleanName(msg.name, 15) || 'Player');
    m.token = typeof msg.token === 'string' ? msg.token.slice(0, 64) : hex(16);
    this.colours(m, msg);
    this.members.set(m.id, m);
    if (!r.hostId || !this.members.has(r.hostId)) r.hostId = m.id;
    if (!r.announced) {
      r.announced = true;
      r.loggedSettings = JSON.stringify([r.name, r.access, r.settings]);
      discord(this.env, this.ctx, `\u{1F195} **Room created:** ${plain(r.name)} by ${plain(m.name)} (${ACCESS_NAMES[r.access]}): ${gameText(gameOf(r.settings))}${r.settings.mode !== 'coop' && r.settings.bots ? `, ${r.settings.bots} bots` : ''}`);
    } else if (r.inGame) {
      discord(this.env, this.ctx, `\u{2795} ${plain(m.name)} joined the game in ${plain(r.name)}`, { silent: true });
    }
    this.send(m, { type: 'welcome', you: m.id, room: this.view() });
    this.broadcast({ type: 'joined', name: m.name }, m);
    this.changed();
    // a game under way: the newcomer joins it
    if (r.inGame) this.send(m, { type: 'start', resource: `${r.code}-${r.key}`, settings: r.settings, host: r.hostId, dropin: true });
  }

  /**
   * A member's shirt and pants (Quake's colours 0-13) and skin (a skin id, content/index.json; '' the
   * game's own): the lobby's player list draws them, the skin as a portrait (src/shell/skinpic.js).
   */
  colours(m, msg) {
    if (Number.isInteger(msg.top) && msg.top >= 0 && msg.top <= 13) m.top = msg.top;
    if (Number.isInteger(msg.bottom) && msg.bottom >= 0 && msg.bottom <= 13) m.bottom = msg.bottom;
    if (typeof msg.skin === 'string' && /^[a-z0-9_]{0,32}$/.test(msg.skin)) m.skin = msg.skin;
  }

  uniqueName(name, self = null) {
    const taken = new Set([...this.members.values()].filter((x) => x !== self).map((x) => x.name?.toLowerCase()));
    let n = name, i = 2;
    while (taken.has(n.toLowerCase())) n = `${name.slice(0, 12)}-${i++}`;
    return n;
  }

  onMessage(m, msg) {
    const r = this.room;
    const isHost = m.id === r.hostId;
    switch (msg.type) {
      case 'ping': return this.send(m, { type: 'pong', t: msg.t });
      case 'chat': {
        const now = Date.now();
        m.chat = (m.chat || []).filter((t) => now - t < CHAT_WINDOW_MS);
        if (m.chat.length >= CHAT_BUDGET) return;
        m.chat.push(now);
        const text = cleanName(msg.text, 160);
        if (text) this.broadcast({ type: 'chat', from: m.id, name: m.name, text });
        return;
      }
      case 'leave': return m.ws.close(1000, 'left');
      case 'ready': {
        m.ready = !!msg.ready;
        return this.changed();
      }
      case 'profile': {                // Options in the room: a new name, colours or skin
        const name = cleanName(msg.name, 15);
        const before = m.name;
        if (name && name !== m.name) m.name = this.uniqueName(name, m);
        this.colours(m, msg);
        if (m.name !== before) this.broadcast({ type: 'renamed', member: m.id, from: before, name: m.name });
        return this.changed();
      }
      case 'settings': {
        if (!isHost || r.inGame) return;
        const s = r.settings;
        if (typeof msg.name === 'string') r.name = cleanName(msg.name, 30) || r.name;
        if (MODES.has(msg.mode)) s.mode = msg.mode;
        if (['shareware', 'librequake', 'curated', 'tf'].includes(msg.game)) s.game = msg.game;
        if (typeof msg.ep === 'string' && /^[a-z0-9_]{1,16}$/.test(msg.ep)) s.ep = msg.ep;
        if (typeof msg.map === 'string' && /^[a-z0-9_]{1,32}$/.test(msg.map)) s.map = msg.map;
        if (typeof msg.coopEp === 'string' && /^[a-z0-9_]{0,16}$/.test(msg.coopEp)) s.coopEp = msg.coopEp;
        if (Number.isInteger(msg.bots) && msg.bots >= 0 && msg.bots <= 15) s.bots = msg.bots;
        if ([0.25, 0.5, 0.75, 1].includes(msg.botSkill)) s.botSkill = msg.botSkill;
        if (Number.isInteger(msg.fraglimit) && msg.fraglimit >= 0 && msg.fraglimit <= 200) s.fraglimit = msg.fraglimit;
        if (Number.isInteger(msg.timelimit) && msg.timelimit >= 0 && msg.timelimit <= 60) s.timelimit = msg.timelimit;
        if (typeof msg.autohop === 'boolean') s.autohop = msg.autohop;
        if (typeof msg.weaponsStay === 'boolean') s.weaponsStay = msg.weaponsStay;
        if (typeof msg.quadDrop === 'boolean') s.quadDrop = msg.quadDrop;
        if (typeof msg.allowExit === 'boolean') s.allowExit = msg.allowExit;
        if (typeof msg.readyUp === 'boolean') s.readyUp = msg.readyUp;
        // (a mod from the Mods tab: a curated one's id, or a Quaddicted release by its sha256; every
        // member's page fetches it from its source itself, never from another member)
        if (['shareware', 'librequake', 'prodigy'].includes(msg.coop) || MOD_REF.test(String(msg.coop))) s.coop = msg.coop;
        if (typeof msg.modTitle === 'string') s.modTitle = cleanName(msg.modTitle, 40) || '';
        if (Number.isInteger(msg.skill) && msg.skill >= 0 && msg.skill <= 3) s.skill = msg.skill;
        this.logSettingsSoon();
        return this.changed();
      }
      case 'access': {
        if (!isHost) return;
        if (['public', 'password', 'invite'].includes(msg.access)) r.access = msg.access;
        if (r.access === 'password' && msg.password) sha256Hex(r.code + ':' + String(msg.password).slice(0, 64)).then((h) => { r.passwordHash = h; });
        if (r.access !== 'password') r.passwordHash = null;
        this.logSettingsSoon();
        return this.changed();
      }
      case 'kick': {
        if (!isHost || msg.member === m.id) return;
        const k = this.members.get(msg.member);
        if (k) { this.send(k, { type: 'kicked' }); k.ws.close(4003, 'kicked'); }
        return;
      }
      case 'rejoin': {                 // back in the room during a game: into it again
        if (r.inGame) this.send(m, { type: 'start', resource: `${r.code}-${r.key}`, settings: r.settings, host: r.hostId, dropin: true });
        return;
      }
      case 'start': {
        if (!isHost || r.inGame) return;
        return this.startGame(false);
      }
      case 'ended': {
        if (!isHost || !r.inGame) return;
        return this.endGame();
      }
    }
  }

  startGame(restart) {
    const r = this.room;
    r.inGame = true;
    r.key = hex(4);
    if (!restart) {
      r.games = (r.games || 0) + 1;
      for (const x of this.members.values()) x.ready = false;     // (the next game: everyone says so again)
      const names = [...this.members.values()].map((x) => plain(x.name));
      const s = r.settings;
      discord(this.env, this.ctx, `\u{25B6}\u{FE0F} **Game started** in ${plain(r.name)}: ${names.length} ${names.length === 1 ? 'player' : 'players'} (${names.join(', ')})${s.mode !== 'coop' && s.bots ? ' + bots' : ''}, ${gameText(gameOf(s))}`);
    }
    this.broadcast({ type: 'start', resource: `${r.code}-${r.key}`, settings: r.settings, restart, host: r.hostId });
    this.changed();
  }

  endGame() {
    const r = this.room;
    r.inGame = false;
    r.key = null;
    try { this.host?.close(1000, 'game over'); } catch { /* gone */ }
    for (const c of this.clients.values()) try { c.close(1000, 'game over'); } catch { /* gone */ }
    this.host = null;
    this.clients.clear();
    this.broadcast({ type: 'ended' });
    this.changed();
  }

  leave(m) {
    if (!this.members.has(m.id)) return;
    this.members.delete(m.id);
    const r = this.room;
    this.broadcast({ type: 'left', name: m.name });
    if (!this.members.size) { this.endGameQuiet(); return this.close('empty'); }
    if (r.inGame) discord(this.env, this.ctx, `\u{2796} ${plain(m.name)} left the game in ${plain(r.name)}`, { silent: true });
    if (m.id === r.hostId) {
      // the oldest member is the host now; a game under way starts again on their engine
      const next = [...this.members.values()].sort((a, b) => a.joined - b.joined)[0];
      r.hostId = next.id;
      const wasInGame = r.inGame;
      if (wasInGame) this.endGameQuiet();
      this.broadcast({ type: 'host', member: next.id, name: next.name });
      discord(this.env, this.ctx, `\u{1F451} ${plain(next.name)} is the host of ${plain(r.name)} now (${plain(m.name)} left)`, { silent: true });
      if (wasInGame) this.startGame(true);
    }
    this.changed();
  }

  endGameQuiet() {
    const r = this.room;
    r.inGame = false;
    r.key = null;
    try { this.host?.close(1000, 'host left'); } catch { /* gone */ }
    for (const c of this.clients.values()) try { c.close(1000, 'host left'); } catch { /* gone */ }
    this.host = null;
    this.clients.clear();
  }

  // ---- the broker ----
  brokerHost(ws, resource) {
    if (this.host) {
      ws.send(frame(ICE.NAMEINUSE, 0xffff, resource));
      setTimeout(() => ws.close(4005, 'host already'), 0);
      return;
    }
    this.host = ws;
    ws.send(frame(ICE.GREETING, 0xffff, resource));
    for (const [cl, c] of this.clients) this.assign(cl, c);
    const limit = this.limiter(() => Math.max(1, this.clients.size));
    binary(ws, (d) => {
      if (d.byteLength < 3 || d.byteLength > MAX_FRAME || !limit()) return;
      if (d[0] === 6) return;                         // SERVERINFO: nothing to advertise to
      const cl = d[1] | (d[2] << 8);
      const c = this.clients.get(cl);
      if (!c) return;
      d[1] = 0xff; d[2] = 0xff;                         // (from the host)
      try { c.send(d); } catch { /* gone */ }
    });
    const gone = () => {
      if (this.host !== ws) return;
      this.host = null;
      for (const [cl, c] of this.clients) try { c.send(frame(ICE.PEERLOST, 0xffff, 'host gone')); } catch { /* gone */ }
    };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
  }

  brokerClient(ws) {
    let cl = 0;
    while (this.clients.has(cl)) cl++;
    if (cl >= 1024) { ws.close(4002, 'full'); return; }
    this.clients.set(cl, ws);
    if (this.host) this.assign(cl, ws);
    const limit = this.limiter();
    binary(ws, (d) => {
      if (d.byteLength < 3 || d.byteLength > MAX_FRAME || !limit() || !this.host) return;
      d[1] = cl & 0xff; d[2] = cl >> 8;                 // (from this client)
      try { this.host.send(d); } catch { /* gone */ }
    });
    const gone = () => {
      if (this.clients.get(cl) !== ws) return;
      this.clients.delete(cl);
      try { this.host?.send(frame(ICE.PEERLOST, cl, 'client gone')); } catch { /* gone */ }
    };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
  }

  /** Tell the host and a client about each other (NEWPEER: peer name, then the relays, none). */
  assign(cl, ws) {
    const host = new Uint8Array([ICE.NEWPEER, cl & 0xff, cl >> 8, ...enc.encode(`client${cl}`), 0, 0]);
    const client = new Uint8Array([ICE.NEWPEER, 0xff, 0xff, 0, 0]);
    try { this.host.send(host); } catch { /* gone */ }
    try { ws.send(client); } catch { /* gone */ }
  }

  limiter(per = () => 1) {
    let n = 0, t0 = Date.now();
    return () => {
      const now = Date.now();
      if (now - t0 >= 1000) { n = 0; t0 = now; }
      return ++n <= FRAMES_PER_S * per();
    };
  }

  // ---- state out ----
  view() {
    const r = this.room;
    return {
      code: r.code, name: r.name, access: r.access, inGame: r.inGame, host: r.hostId, settings: r.settings,
      members: [...this.members.values()].map((m) => ({ id: m.id, name: m.name, ready: m.id === r.hostId || !!m.ready, top: m.top ?? null, bottom: m.bottom ?? null, skin: m.skin || '' })),
    };
  }

  changed() {
    this.broadcast({ type: 'room', room: this.view() });
    this.report();
  }

  report() {
    const r = this.room;
    if (!r) return;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('global'));
    const host = this.members.get(r.hostId);
    lobby.update(r.access === 'invite' || !this.members.size ? { code: r.code, closed: true } : {
      code: r.code, name: r.name, hostName: host?.name || '', access: r.access, inGame: r.inGame,
      game: { mode: r.settings.mode, map: r.settings.map, bots: r.settings.bots },
      players: this.members.size, maxPlayers: MAX_MEMBERS, created: r.created,
    }).catch(() => {});
  }

  close(reason) {
    const r = this.room;
    if (!r) return;
    clearTimeout(this.settingsTimer);
    if (r.announced) {
      const played = r.games ? ', ' + r.games + (r.games === 1 ? ' game' : ' games') + ' played' : '';
      const why = { empty: 'nobody left in it', unused: 'nobody came in' }[reason] || reason || 'closed';
      discord(this.env, this.ctx, `\u{1F6AA} **Room closed:** ${plain(r.name)} (${why}; open ${lasted(Date.now() - r.created)}${played})`);
    }
    this.env.LOBBY.get(this.env.LOBBY.idFromName('global')).update({ code: r.code, closed: true }).catch(() => {});
    this.room = null;
    this.ctx.storage.deleteAlarm().catch(() => {});
  }

  // the owner's log of settings, once they settle
  logSettingsSoon() {
    clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => {
      const r = this.room;
      if (!r || !r.announced) return;
      const said = JSON.stringify([r.name, r.access, r.settings]);
      if (said === r.loggedSettings) return;
      r.loggedSettings = said;
      const s = r.settings;
      discord(this.env, this.ctx, `\u{2699}\u{FE0F} **Settings updated** in ${plain(r.name)} (${ACCESS_NAMES[r.access]}): ${gameText(gameOf(s))}${s.mode !== 'coop' && s.bots ? `, ${s.bots} bots` : ''}`);
    }, SETTINGS_LOG_MS);
  }

  send(m, msg) { try { m.ws.send(JSON.stringify(msg)); } catch { /* gone */ } }
  broadcast(msg, except) { for (const m of this.members.values()) if (m !== except) this.send(m, msg); }
}
