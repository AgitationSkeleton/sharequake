// High Scores (ShareDoom's scores.js, for Quake): finished single-player levels and deathmatch
// results, kept by the Scores Durable Object in its SQLite storage, with its tokens and
// per-address limits.
//
//   POST /scores/start   {game}                          -> {token}   a level or match starts
//   POST /scores         {kind: 'level', token, name, game, map, skill, time (s, 2 decimals), kills, secrets (%)}
//                        {kind: 'dm', token, name, game: 'dm', map, frags, deaths, win, secs, online?}
//                        -> {ok, id}
//   GET  /scores?table=level|dm&period=week|all[&game=&map=]
//        level: each player's best time per map -> {rows: [{id, name, game, map, skill, time, kills, secrets, t}]}
//        dm: per player -> {rows: [{name, wins, losses, frags, deaths, kd, games}]}
//   GET  /scores/admin?table=&name=&game=&map=          (Authorization: Bearer SCORES_ADMIN)
//   POST /scores/admin/remove {table, id} | {name} | {table, game, map} | {table, all: true}
//
// Checks: allowed Origin (POST); per address at most START_MAX starts and SUBMIT_MAX scores in
// WINDOW_MS; a known game and a plain map name; the token is ours, used once, at most a day old,
// and no level time or match length may exceed the time since it was made (plus SLACK_S); a level
// takes at least a second, percentages are 0-100, the skill 0-3; at most one frag per second.
// The name must fit the name rules (names.js, the NAME_RULES secret) or the score is refused.
// Cheated games, demos, splitscreen and team games are never sent (the page checks; flags refused).

import { DurableObject } from 'cloudflare:workers';
import { json, clientIp, ipKey, cleanName, allowedOrigin } from './http.js';
import { discord, plain, gameName } from './discord.js';
import { nameOk } from './names.js';

const TOKEN_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * 24 * 3600 * 1000;
const SLACK_S = 10;
const WINDOW_MS = 10 * 60000;
const START_MAX = 120;
const SUBMIT_MAX = 40;
const KEEP_ROWS = 50000;
const GAMES = { level: ['shareware', 'librequake', 'prodigy'], dm: ['dm'] };
const SKILL = ['Easy', 'Normal', 'Hard', 'Nightmare'];
const MAP_RE = /^[a-z0-9_]{1,32}$/;
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const clock = (secs) => {
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = Math.floor(secs % 60);
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const bad = (error, status = 400) => ({ status, data: { error } });

export class Scores extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.hits = new Map();
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS levels (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT, map TEXT,
      name TEXT, skill INTEGER, time INTEGER, kills INTEGER, secrets INTEGER, t INTEGER)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS levels_map ON levels (game, map, time)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS dm (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT, map TEXT, name TEXT,
      frags INTEGER, deaths INTEGER, win INTEGER, secs INTEGER, online INTEGER, t INTEGER)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS dm_name ON dm (name, t)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (nonce TEXT PRIMARY KEY, t INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
  }

  async key() {
    if (this._key) return this._key;
    let row = [...this.sql.exec("SELECT v FROM meta WHERE k = 'hmac'")][0];
    if (!row) {
      const raw = hex(crypto.getRandomValues(new Uint8Array(32)));
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('hmac', ?)", raw);
      row = { v: raw };
    }
    const bytes = new Uint8Array(row.v.match(/../g).map((h) => parseInt(h, 16)));
    this._key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return this._key;
  }
  async sign(text) { return hex(await crypto.subtle.sign('HMAC', await this.key(), new TextEncoder().encode(text))).slice(0, 32); }
  limited(kind, ip, max) {
    const now = Date.now(), k = kind + ':' + ip;
    const times = (this.hits.get(k) || []).filter((t) => now - t < WINDOW_MS);
    if (times.length >= max) { this.hits.set(k, times); return true; }
    times.push(now);
    this.hits.set(k, times);
    if (this.hits.size > 20000) for (const [h, v] of this.hits) if (!v.some((t) => now - t < WINDOW_MS)) this.hits.delete(h);
    return false;
  }

  async start(ip, body) {
    if (this.limited('sstart', ip, START_MAX)) return bad('slow down', 429);
    const game = String(body && body.game || '');
    if (![...GAMES.level, ...GAMES.dm].includes(game)) return bad('game');
    const t = Date.now(), nonce = hex(crypto.getRandomValues(new Uint8Array(9)));
    return { status: 200, data: { token: `${t}.${nonce}.${await this.sign(`s.${t}.${nonce}.${game}`)}` } };
  }

  async useToken(token, game) {
    const m = /^(\d{10,16})\.([0-9a-f]{18})\.([0-9a-f]{32})$/.exec(String(token || ''));
    if (!m || (await this.sign(`s.${m[1]}.${m[2]}.${game}`)) !== m[3]) return { error: 'token' };
    const now = Date.now(), issued = Number(m[1]);
    if (now - issued > TOKEN_MS || issued > now + 5000) return { error: 'token expired' };
    if ([...this.sql.exec('SELECT nonce FROM used WHERE nonce = ?', 's' + m[2])].length) return { error: 'token used' };
    return { nonce: 's' + m[2], elapsed: (now - issued) / 1000 };
  }

  async submit(ip, b) {
    if (this.limited('score', ip, SUBMIT_MAX)) return bad('slow down', 429);
    if (!b || typeof b !== 'object') return bad('bad request');
    if (b.cheats || b.demo || b.splitscreen || b.team) return bad('not recorded');
    const kind = b.kind === 'dm' ? 'dm' : b.kind === 'level' ? 'level' : null;
    if (!kind) return bad('kind');
    const game = String(b.game || ''), map = String(b.map || '').toLowerCase();
    if (!GAMES[kind].includes(game) || !MAP_RE.test(map)) return bad('map');
    const name = cleanName(b.name, 15);
    if (!name || String(b.name).length > 40) return bad('name');
    let time = 0;
    if (kind === 'level') {
      time = Math.round(Number(b.time) * 100);
      if (!intIn(time, 100, 24 * 3600 * 100) || !intIn(b.skill, 0, 3) || !intIn(b.kills, 0, 100) || !intIn(b.secrets, 0, 100)) return bad('values');
    } else {
      if (!intIn(b.frags, 0, 999) || !intIn(b.deaths, 0, 999) || !intIn(b.secs, 1, 24 * 3600) || typeof b.win !== 'boolean') return bad('values');
      if (b.frags > b.secs) return bad('values');
    }
    const tk = await this.useToken(b.token, game);
    if (tk.error) return bad(tk.error, 403);
    const secs = kind === 'level' ? time / 100 : b.secs;
    if (secs > tk.elapsed + SLACK_S) return bad('time');
    if (!nameOk(this.env, name)) return bad('name');
    const now = Date.now();
    this.sql.exec('INSERT INTO used (nonce, t) VALUES (?, ?)', tk.nonce, now);
    let id, text;
    if (kind === 'level') {
      this.sql.exec('INSERT INTO levels (game, map, name, skill, time, kills, secrets, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        game, map, name, b.skill, time, b.kills, b.secrets, now);
      id = [...this.sql.exec('SELECT last_insert_rowid() AS id')][0].id;
      this.sql.exec('DELETE FROM levels WHERE id <= ?', id - KEEP_ROWS);
      text = `Level finished: ${plain(name)}, ${gameName(game)} ${map} in ${clock(time / 100)}, ${SKILL[b.skill]}, K ${b.kills}% S ${b.secrets}%`;
    } else {
      this.sql.exec('INSERT INTO dm (game, map, name, frags, deaths, win, secs, online, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        game, map, name, b.frags, b.deaths, b.win ? 1 : 0, b.secs, b.online ? 1 : 0, now);
      id = [...this.sql.exec('SELECT last_insert_rowid() AS id')][0].id;
      this.sql.exec('DELETE FROM dm WHERE id <= ?', id - KEEP_ROWS);
      text = `Deathmatch: ${plain(name)} ${b.win ? 'won' : 'lost'} on ${map}, ${b.frags} frags, ${b.deaths} deaths${b.online ? ' (online)' : ' (bots)'}`;
    }
    discord(this.env, this.ctx, text, { silent: true });
    return { status: 200, data: { ok: true, id } };
  }

  list(q) {
    const table = q.table === 'dm' ? 'dm' : 'level';
    const since = q.period === 'week' ? Date.now() - WEEK_MS : 0;
    const game = [...GAMES.level, ...GAMES.dm].includes(q.game) ? q.game : null;
    const map = game && MAP_RE.test(String(q.map || '')) ? String(q.map) : null;
    if (table === 'dm') {
      const rows = [...this.sql.exec(`SELECT name, SUM(win) AS wins, COUNT(*) - SUM(win) AS losses, SUM(frags) AS frags,
        SUM(deaths) AS deaths, COUNT(*) AS games FROM dm WHERE t >= ? ${game ? 'AND game = ?' : ''} ${map ? 'AND map = ?' : ''}
        GROUP BY name ORDER BY wins DESC, (CAST(SUM(frags) AS REAL) / MAX(1, SUM(deaths))) DESC LIMIT 100`,
        ...[since, game, map].filter((v) => v !== null))]
        .map((r) => ({ ...r, kd: Math.round((r.frags / Math.max(1, r.deaths)) * 100) / 100 }));
      return { status: 200, data: { table, period: since ? 'week' : 'all', rows } };
    }
    const rows = [...this.sql.exec(`SELECT id, name, game, map, skill, MIN(time) AS time, kills, secrets, t FROM levels
      WHERE t >= ? ${game ? 'AND game = ?' : ''} ${map ? 'AND map = ?' : ''}
      GROUP BY name, game, map ORDER BY game, map, time LIMIT 200`, ...[since, game, map].filter((v) => v !== null))]
      .map((r) => ({ ...r, time: r.time / 100 }));
    return { status: 200, data: { table, period: since ? 'week' : 'all', rows } };
  }

  admin(op, a) {
    const table = a.table === 'dm' ? 'dm' : a.table === 'level' ? 'level' : null;
    const tbl = (t) => (t === 'dm' ? 'dm' : 'levels');
    if (op === 'list') {
      const out = {};
      for (const tb of table ? [table] : ['level', 'dm']) {
        const cond = ['1 = 1'], args = [];
        if (a.name) { cond.push('name = ?'); args.push(String(a.name)); }
        if (a.game) { cond.push('game = ?'); args.push(String(a.game)); }
        if (a.map) { cond.push('map = ?'); args.push(String(a.map)); }
        out[tb] = [...this.sql.exec(`SELECT * FROM ${tbl(tb)} WHERE ${cond.join(' AND ')} ORDER BY t DESC LIMIT 500`, ...args)].map((r) => ({ ...r }));
      }
      return { status: 200, data: out };
    }
    if (op === 'backdate' && this.env.SCORES_TEST === '1' && table) {
      this.sql.exec(`UPDATE ${tbl(table)} SET t = t - ? WHERE id = ?`, Number(a.days) * 24 * 3600 * 1000 || 0, Number(a.id));
      return { status: 200, data: { ok: true } };
    }
    if (op !== 'remove') return bad('op', 404);
    const del = (q, ...args) => this.sql.exec(q, ...args).rowsWritten || 0;
    let removed = 0;
    if (a.id != null && table) removed = del(`DELETE FROM ${tbl(table)} WHERE id = ?`, Number(a.id));
    else if (a.name) removed = del('DELETE FROM levels WHERE name = ?', String(a.name)) + del('DELETE FROM dm WHERE name = ?', String(a.name));
    else if (table && a.game && a.map) removed = del(`DELETE FROM ${tbl(table)} WHERE game = ? AND map = ?`, String(a.game), String(a.map));
    else if (table && a.all === true) removed = del(`DELETE FROM ${tbl(table)}`);
    else return bad('what');
    return { status: 200, data: { removed } };
  }
}

async function adminOk(env, request) {
  const want = env.SCORES_ADMIN;
  const got = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!want || !got) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(got)), crypto.subtle.digest('SHA-256', enc.encode(want))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export async function handleScores(request, env, url) {
  const stub = env.SCORES.get(env.SCORES.idFromName('global'));
  const p = url.pathname;
  if (p === '/scores/admin' || p === '/scores/admin/remove' || p === '/scores/admin/backdate') {
    if (!(await adminOk(env, request))) return json(env, request, { error: 'forbidden' }, 403);
    if (p === '/scores/admin' && request.method === 'GET') {
      const r = await stub.admin('list', Object.fromEntries(url.searchParams));
      return json(env, request, r.data, r.status);
    }
    if (request.method !== 'POST') return json(env, request, { error: 'method' }, 405);
    let body;
    try { body = JSON.parse(await request.text()); } catch { return json(env, request, { error: 'bad json' }, 400); }
    const r = await stub.admin(p.endsWith('/backdate') ? 'backdate' : 'remove', body || {});
    return json(env, request, r.data, r.status);
  }
  if (request.method === 'GET' && p === '/scores') {
    const r = await stub.list(Object.fromEntries(url.searchParams));
    return json(env, request, r.data, r.status);
  }
  if (request.method !== 'POST') return json(env, request, { error: 'method' }, 405);
  if (!allowedOrigin(env, request.headers.get('Origin'))) return json(env, request, { error: 'origin' }, 403);
  const text = await request.text();
  if (text.length > 2000) return json(env, request, { error: 'too big' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json(env, request, { error: 'bad json' }, 400); }
  const ip = ipKey(clientIp(request));
  const r = p === '/scores/start' ? await stub.start(ip, body) : p === '/scores' ? await stub.submit(ip, body) : { status: 404, data: { error: 'not found' } };
  return json(env, request, r.data, r.status);
}
