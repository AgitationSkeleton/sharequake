// A member's connection to a room on the room server (server/src/room.js): the lobby's JSON
// messages. The game itself goes through the room's broker (the engines' own WebSockets).

import { devPage } from '../offline/native.js';
import { linkFetch, setLinkRoot, BROKER_HOST } from './link.js';

// A local game's room server (LAN or Bluetooth, docs/LINK.md): a link:// address while the page
// hosts or joins one, else null (the room server online).
let localRoot = null;
/** Rooms from here on are at `root` (a link:// address), or online again (null). */
export function useLocal(root) { localRoot = root || null; setLinkRoot(localRoot); }
export const isLocal = () => !!localRoot;

/** The room server: a local game's; else the local one (tools/verify, wrangler dev) on a local
 *  page, else ours. ?server=live takes ours from a local page too (tools/verify against the deployed server). */
export function serverUrl() {
  return localRoot || onlineUrl();
}
/** Our server online, whatever game is on (high scores, mods, the master server). */
export function onlineUrl() {
  const q = new URLSearchParams(location.search).get('server');
  if (q === 'live') return 'https://sharequakeserver.viosarcade.xyz';
  if (q && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(q)) return q;
  return devPage() ? 'http://127.0.0.1:8812' : 'https://sharequakeserver.viosarcade.xyz';
}
/** The broker address the engine takes (net_ice_broker): ws(s)://host:port. */
export const brokerUrl = () => (localRoot ? 'ws://' + BROKER_HOST : serverUrl().replace(/^http/, 'ws'));
/** fetch() that also reaches a local game's room server. */
export const roomFetch = (url, init) => linkFetch(url, init);

export async function makeRoom({ name, access, password, readyUp }) {
  const r = await roomFetch(serverUrl() + '/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, access, password, readyUp }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.code) throw new Error(j.error === 'rate' ? 'Too many rooms made from here; try again later.' : 'The room server could not make a room.');
  return j.code;
}

export async function listRooms(q = '') {
  const r = await roomFetch(serverUrl() + '/lobbies' + (q ? '?q=' + encodeURIComponent(q) : ''));
  return r.ok ? (await r.json()).rooms || [] : [];
}

const TOKEN_KEY = 'sharequake:token';
function token() {
  let t = null;
  try { t = localStorage.getItem(TOKEN_KEY); } catch { /* private window */ }
  if (!t) {
    t = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(TOKEN_KEY, t); } catch { /* this visit only */ }
  }
  return t;
}

export class Session {
  /**
   * @param {string} code
   * @param {{name: string, password?: string}} who
   * @param {object} on  { room(room), chat(msg), start(msg), ended(), host(msg), closed(code, reason), notice(text) }
   */
  constructor(code, who, on) {
    this.code = code;
    this.on = on;
    this.room = null;
    this.you = null;
    this.chat = [];
    this.ws = new WebSocket(serverUrl().replace(/^http/, 'ws') + '/rooms/' + code);
    this.ws.onopen = () => this.send({ type: 'hello', name: who.name, token: token(), password: who.password || '' });
    // a ping now and then: the room's socket says nothing during a game (the game goes through the
    // engines' own sockets), and an idle socket can be closed on the way, which would end the game here
    this.pinger = setInterval(() => this.send({ type: 'ping', t: Date.now() }), 25000);
    this.ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      switch (m.type) {
        case 'welcome': this.you = m.you; this.room = m.room; on.room?.(m.room); break;
        case 'room': this.room = m.room; on.room?.(m.room); break;
        case 'chat': this.chat.push(m); if (this.chat.length > 50) this.chat.shift(); on.chat?.(m); break;
        case 'joined': this.note(`${m.name} joined`); break;
        case 'left': this.note(`${m.name} left`); break;
        case 'start': on.start?.(m); break;
        case 'ended': on.ended?.(); break;
        case 'host': this.note(`${m.name} is the host now`); on.host?.(m); break;
        case 'kicked': this.note('You were removed from the room'); break;
      }
    };
    this.ws.onclose = (e) => {
      const why = { 4001: 'Wrong password', 4002: 'The room is full', 4003: 'You were removed from the room', 4008: 'The room did not answer', 4010: 'The host left, so the room closed' }[e.code]
        || (e.code === 1006 && localRoot ? 'Lost the connection to the host' : 'The room closed');
      on.closed?.(e.code, why);
    };
  }

  note(text) { this.chat.push({ name: '', text }); if (this.chat.length > 50) this.chat.shift(); this.on.chat?.({ name: '', text }); }
  get isHost() { return !!this.room && this.room.host === this.you; }
  send(msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  say(text) { this.send({ type: 'chat', text }); }
  settings(s) { this.send({ type: 'settings', ...s }); }
  start() { this.send({ type: 'start' }); }
  ended() { this.send({ type: 'ended' }); }
  leave() { try { this.send({ type: 'leave' }); this.ws.close(1000); } catch { /* gone */ } }
}
