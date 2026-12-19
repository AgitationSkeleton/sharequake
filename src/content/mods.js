// Mods: curated ones (content/sources.json "mods", pinned by tools/pin_mod.py) and Quaddicted's
// database ("Available"). Nothing of a mod is on our site: its files come from the original archive
// when a game needs them, each one checked, and stay in the page's cache (offline play after that).
//
//   curated, from a zip (Quaddicted through the room server's /fetch, which never stores them): the
//     manifest says where each entry's bytes are in the archive; the page asks for just those bytes
//     (an HTTP Range request) and inflates them. A pak named in the manifest is split: one pass over
//     it keeps every entry the manifest lists (Arcane Dimensions' levels: a game holds the level it
//     is on, not all of them). Every file has its sha1.
//   curated, from GitHub (Block-Quake): one file each, at a pinned commit, by sha1.
//   Quaddicted (Available): the whole archive through /fetch, checked by the sha256 it is filed
//     under, unpacked as the database's install mapping says.
//
// Subscriptions: the mods the player keeps (localStorage), downloaded whole into the cache so they
// play offline; curated ones are always listed in the Curated tab as well.

import { job, proxyUrl, cachePut, cacheGet, fetchPinned } from './loader.js';
import { zipEntries, zipRead } from './zip.js';

// ---- curated mods ----------------------------------------------------------------------------

/** A level's own files (maps/<name>.bsp, .lit, ...): fetched when the game reaches it. Not b_*: pickups. */
const MAP_FILE = /^maps\/(?!b_)([^/]+)\.(bsp|lit|rtlights|ent|vis)$/;
export const mapOfFile = (path) => MAP_FILE.exec(path)?.[1] || null;

/** The curated mod (index.mods entry) by id, or null. */
export const curatedMod = (index, id) => (index.mods || []).find((m) => m.id === id) || null;

/** Whether a curated mod has this level among its files (so the game can fetch it as it is reached). */
export function modHasMap(mod, m) {
  return !!mod?.files?.[`maps/${m}.bsp`];
}

// one pass over a member at a time; its waiting files resolve as the pass reaches them
const passes = new Map();
const inflight = new Map();

/** The bytes of a member's range: Range request (a server that sends everything: skipped to it). */
async function memberStream(mod, member, label) {
  const url = mod.source.proxy ? proxyUrl(mod.source.proxy) : mod.source.runtime;
  const a = member.data, n = member.csize;
  const res = await fetch(url, { headers: { Range: `bytes=${a}-${a + n - 1}` } }).catch(() => null);
  if (!res || !(res.status === 206 || res.status === 200)) throw new Error(`${mod.title}: HTTP ${res ? res.status : 'unreachable'}`);
  const skip = res.status === 200 ? a : 0;
  const jb = job(label, n);
  let seen = 0, got = 0;
  const raw = res.body.pipeThrough(new TransformStream({
    transform(chunk, ctl) {
      const from = Math.max(0, skip - seen), to = Math.min(chunk.byteLength, skip + n - seen);
      seen += chunk.byteLength;
      if (to > from) { ctl.enqueue(chunk.subarray(from, to)); got += to - from; jb.set(got); }
      if (seen >= skip + n) ctl.terminate();
    },
    flush() { jb.end(); },
  }));
  const out = member.method === 8 ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw;
  return { stream: out, end: () => jb.end() };
}

async function sha1hex(buf) {
  const d = await crypto.subtle.digest('SHA-1', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A member used whole (a pak, a loose file): its bytes, checked. */
async function wholeMember(mod, m) {
  const member = mod.members[m];
  const { stream, end } = await memberStream(mod, member, member.name.split('/').pop());
  try {
    const out = new Uint8Array(member.size);
    let at = 0;
    const r = stream.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      if (at + value.byteLength > out.length) throw new Error(`${member.name}: longer than pinned`);
      out.set(value, at);
      at += value.byteLength;
    }
    if (at !== out.length) throw new Error(`${member.name}: ${at} bytes, pinned ${out.length}`);
    const h = await sha1hex(out);
    if (h !== member.sha1) throw new Error(`${member.name}: sha1 ${h}, pinned ${member.sha1}`);
    return out.buffer;
  } finally { end(); }
}

/**
 * One pass over a split pak (member m): every file the manifest lists in it goes into the cache as
 * the pass reaches it (checked); waiting[sha1] resolves then. Only one entry's bytes are held at once.
 */
function splitPass(mod, m) {
  const key = `${mod.id}:${m}`;
  if (passes.has(key)) return passes.get(key);
  const wanted = Object.values(mod.files).filter((f) => f.member === m && f.offset != null).sort((x, y) => x.offset - y.offset);
  const waiting = new Map();
  for (const f of wanted) {
    let res, rej;
    const p = new Promise((a, b) => { res = a; rej = b; });
    p.catch(() => {});
    waiting.set(f.sha1, { p, res, rej });
  }
  const run = (async () => {
    const member = mod.members[m];
    // (entries already in the cache are skipped: an interrupted pass picks up the rest)
    const todo = [];
    for (const f of wanted) {
      const hit = await cacheGet(f.sha1);
      if (hit) waiting.get(f.sha1).res(hit); else todo.push(f);
    }
    if (!todo.length) return;
    const last = todo[todo.length - 1].offset + todo[todo.length - 1].size;
    const { stream, end } = await memberStream(mod, member, `${mod.title} levels`);
    try {
      const r = stream.getReader();
      let pos = 0, i = 0, cur = null, buf = null;
      while (i < todo.length) {
        const { done, value } = await r.read();
        if (done) break;
        let at = 0;
        while (at < value.byteLength && i < todo.length) {
          const f = todo[i];
          if (pos + (value.byteLength - at) <= f.offset) { pos += value.byteLength - at; at = value.byteLength; break; }
          if (pos < f.offset) { at += f.offset - pos; pos = f.offset; }
          if (cur !== f) { cur = f; buf = new Uint8Array(f.size); }
          const take = Math.min(value.byteLength - at, f.offset + f.size - pos);
          buf.set(value.subarray(at, at + take), pos - f.offset);
          at += take; pos += take;
          if (pos === f.offset + f.size) {
            const h = await sha1hex(buf);
            const w = waiting.get(f.sha1);
            if (h !== f.sha1) w.rej(new Error(`${mod.title}: an entry's sha1 is ${h}, pinned ${f.sha1}`));
            else { await cachePut(f.sha1, buf.buffer); w.res(buf.buffer); }
            cur = null; buf = null; i++;
          }
        }
        if (pos >= last) break;
      }
      r.cancel().catch(() => {});
    } finally { end(); }
    for (const f of todo) waiting.get(f.sha1).rej(new Error(`${mod.title}: the archive ended early`));
  })();
  const pass = { waiting, run };
  run.catch((e) => { for (const w of waiting.values()) w.rej(e); }).finally(() => passes.delete(key));
  passes.set(key, pass);
  return pass;
}

/** One file of a curated mod (its game path in the mod's directory), from the cache or its source. */
export function modFile(mod, path) {
  const f = mod.files[path];
  if (!f) return Promise.reject(new Error(`${mod.title}: no ${path}`));
  if (f.url) return fetchPinned(f.sha1, f.url, null, f.size);
  if (inflight.has(f.sha1)) return inflight.get(f.sha1);
  const p = (async () => {
    const hit = await cacheGet(f.sha1);
    if (hit) return hit;
    if (f.offset != null) return splitPass(mod, f.member).waiting.get(f.sha1).p;
    const buf = await wholeMember(mod, f.member);
    await cachePut(f.sha1, buf);
    return buf;
  })();
  inflight.set(f.sha1, p);
  p.finally(() => inflight.delete(f.sha1)).catch(() => {});
  return p;
}

/**
 * A curated mod's files for a game, as Module.files (game path -> Promise<ArrayBuffer>):
 * its base (everything but levels) and these levels.
 */
export function curatedModFiles(mod, { maps = [], base = true } = {}) {
  const files = {};
  const want = new Set(maps);
  for (const path of Object.keys(mod.files)) {
    const m = mapOfFile(path);
    if (m ? want.has(m) : base) files[`${mod.gamedir}/${path}`] = modFile(mod, path);
  }
  return files;
}

/** Every file of a curated mod, into the cache (Subscribe: offline play). */
export async function fetchCuratedMod(mod) {
  for (const path of Object.keys(mod.files)) await modFile(mod, path);
}
/** Bytes of a curated mod not in the cache yet (0: all here). */
export async function curatedMissing(mod) {
  let n = 0;
  for (const f of Object.values(mod.files || {})) if (!await cacheGet(f.sha1, true)) n += f.size;
  return n;
}

// ---- Quaddicted ------------------------------------------------------------------------------
//
// The database's own API (https://www.quaddicted.com/api/v1/, read-only, CORS for any page): we ask
// it for releases, never for files. Its rules: tools built on it credit Quaddicted (the Available
// tab says where its list comes from).

export const QUADDICTED_API = 'https://www.quaddicted.com/api/v1/';
const FIELDS = 'sha256,tags,urls,bytes,description,install';
export const QD_MAX = 200 * 1048576;            // (bigger releases: not offered, a browser can't hold them)

/** A Quaddicted record as the Mods tab shows it: { ref, title, author, ... } (tags parsed). */
export function qdCard(r) {
  const tags = {};
  for (const t of r.tags || []) {
    const i = t.indexOf('=');
    if (i < 0) continue;
    const k = t.slice(0, i), v = t.slice(i + 1);
    (tags[k] ||= []).push(v);
  }
  const one = (k) => tags[k]?.[0] || '';
  const file = one('filename') || (r.urls || []).map((u) => u.split('/').pop()).find(Boolean) || '';
  const cl = one('commandline');
  const game = /(?:^|\s)-game\s+([A-Za-z0-9_.-]+)/.exec(cl)?.[1]?.toLowerCase() || '';
  const needs = [...(tags.dependency || []), ...(/(?:^|\s)-(hipnotic|rogue|quoth)\b/.exec(cl) ? [/-(hipnotic|rogue|quoth)/.exec(cl)[1]] : [])];
  const types = tags.type || [];
  const why = !/\.zip$/i.test(file) ? 'Not a zip archive'
    : (tags.game || ['quake']).every((g) => g !== 'quake') ? 'Not for Quake'
      : (tags.depends?.length || needs.length) ? `Needs ${needs[0] || 'another release'}`
        : r.bytes > QD_MAX ? 'Too big for the browser' : '';
  return {
    ref: `qd:${r.sha256}`, sha256: r.sha256, title: one('title') || file, author: (tags.author || []).join(', '),
    description: r.description || '', year: (one('release_date') || '').slice(0, 4), size: r.bytes || 0,
    file, url: `https://www.quaddicted.com/files/by-sha256/${r.sha256.slice(0, 2)}/${r.sha256}/${file}`,
    kind: types.includes('episode') || types.includes('mapjam') ? 'episode' : types.includes('mod') ? 'mod' : 'map',
    modes: tags.game_mode || [], starts: tags.startmap || [], gamedir: game, commandline: cl,
    install: r.install || null, zipbasedir: one('zipbasedir'), why,
    page: `https://www.quaddicted.com/db/canonical/${r.sha256}`,
  };
}

const quote = (w) => w.replace(/[^a-z0-9]/gi, '');
/**
 * Search the database: { q, type: 'all'|'episode'|'map'|'mod'|'dm', sort: 'new'|'old'|'big'|'small',
 * start, rows } -> cards. (No total count in the API: a full page means there may be more.)
 */
export async function qdSearch({ q = '', type = 'all', sort = 'new', start = 0, rows = 24 } = {}) {
  const parts = ['+tags:"game=quake"', `+bytes:[0 TO ${QD_MAX}]`];
  for (const w of q.toLowerCase().split(/\s+/).map(quote).filter(Boolean).slice(0, 6)) parts.push(`+tags:*${w}*`);
  if (type === 'dm') parts.push('+tags:"game_mode=deathmatch"');
  else if (type === 'episode') parts.push('+(tags:"type=episode" tags:"type=mapjam")');
  else if (type !== 'all') parts.push(`+tags:"type=${type}"`);
  const order = { new: 'release_date_dt DESC', old: 'release_date_dt ASC', big: 'bytes DESC', small: 'bytes ASC' }[sort] || 'release_date_dt DESC';
  const u = `${QUADDICTED_API}?q=${encodeURIComponent(parts.join(' '))}&fl=${FIELDS}&rows=${rows}&start=${start}&sort=${encodeURIComponent(order)}`;
  const res = await fetch(u).catch(() => null);
  if (!res || !res.ok) throw new Error(`Quaddicted did not answer${res ? ` (HTTP ${res.status})` : ''}`);
  const list = await res.json();
  return Array.isArray(list) ? list.filter((r) => /^[0-9a-f]{64}$/.test(r.sha256 || '')).map(qdCard) : [];
}

/** One release by its sha256 (a room's game names it so): its card, or null. */
export async function qdLookup(sha256) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
  const sub = subscriptions().find((s) => s.ref === `qd:${sha256}`);
  if (sub?.card) return sub.card;
  const res = await fetch(`${QUADDICTED_API}?q=${encodeURIComponent(`+sha256:${sha256}`)}&fl=${FIELDS}&rows=1`).catch(() => null);
  if (!res || !res.ok) return null;
  const list = await res.json();
  return Array.isArray(list) && list[0] ? qdCard(list[0]) : null;
}

async function sha256hex(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The release's archive, through /fetch, checked by its sha256; kept in the cache. */
const qdArchives = new Map();
export function qdArchive(card) {
  const key = `sha256-${card.sha256}`;
  if (qdArchives.has(key)) return qdArchives.get(key);
  const p = (async () => {
    const hit = await cacheGet(key);
    if (hit) return hit;
    const res = await fetch(proxyUrl(card.url)).catch(() => null);
    if (!res || !res.ok) throw new Error(`${card.title}: HTTP ${res ? res.status : 'unreachable'}`);
    const jb = job(card.file, card.size);
    let buf;
    try {
      const r = res.body.getReader(), parts = [];
      let n = 0;
      for (;;) {
        const { done, value } = await r.read();
        if (done) break;
        parts.push(value); n += value.byteLength; jb.set(n);
        if (n > QD_MAX) throw new Error(`${card.title}: too big`);
      }
      const out = new Uint8Array(n);
      let at = 0;
      for (const x of parts) { out.set(x, at); at += x.byteLength; }
      buf = out.buffer;
    } finally { jb.end(); }
    const h = await sha256hex(buf);
    if (h !== card.sha256) throw new Error(`${card.title}: sha256 ${h.slice(0, 12)}..., filed as ${card.sha256.slice(0, 12)}...`);
    await cachePut(key, buf);
    return buf;
  })();
  qdArchives.set(key, p);
  p.catch(() => {}).finally(() => qdArchives.delete(key));
  return p;
}

/** Where an archive entry goes, from Quake's folder ("id1/maps/x.bsp"), or null (left out). */
export function qdInstallPath(card, name) {
  const n = '/' + name.replace(/\\/g, '/').replace(/^\/+/, '');
  const ins = card.install || {};
  if (ins.extractmapping && typeof ins.extractmapping === 'object') {
    let best = null;
    for (const k of Object.keys(ins.extractmapping)) if ((n === k || (k.endsWith('/') && n.startsWith(k))) && (!best || k.length > best.length)) best = k;
    if (best == null) return null;
    const to = ins.extractmapping[best];
    if (!to) return null;
    return (to + n.slice(best.length)).replace(/^\/+/, '').replace(/^\{base\}\/?/, '');
  }
  const base = typeof ins.extract === 'string' ? ins.extract.replace(/^\{base\}\/?/, '') : card.zipbasedir || '';
  return (base.replace(/^\/+/, '') + n.slice(1)).replace(/\/+/g, '/');
}

/** A Quaddicted release's game: { gamedir, files (game path -> bytes), maps, start }. */
export async function qdGame(card) {
  const zip = await qdArchive(card);
  const entries = zipEntries(zip);
  const placed = [];
  for (const e of entries.values()) {
    const to = qdInstallPath(card, e.name);
    if (to && /^[a-z0-9_.-]+\/./i.test(to)) placed.push([to.toLowerCase(), e]);
  }
  // the game directory: the release's own (-game x), else the one folder it fills, else one of ours
  // over id1 (a map pack installs into id1: ours keeps id1 itself as it is)
  const tops = new Set(placed.map(([p]) => p.split('/')[0]));
  const own = card.gamedir || (tops.size === 1 && !tops.has('id1') ? [...tops][0] : '');
  const gamedir = /^[a-z0-9_.-]{1,32}$/.test(own) && own !== 'id1' ? own : `qd_${card.sha256.slice(0, 8)}`;
  const files = {}, maps = [];
  for (const [p, e] of placed) {
    const [top, ...rest] = p.split('/');
    if (top !== 'id1' && top !== gamedir) continue;          // (another mod's folder: not ours to fill)
    const path = `${gamedir}/${rest.join('/')}`;
    if (/\.(map|jmf|rmf)$/i.test(path)) continue;                // (level sources: not for playing)
    files[path] = zipRead(zip, e).then((u) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
    const m = /^[^/]+\/maps\/([^/]+)\.bsp$/.exec(path)?.[1];
    if (m && !m.startsWith('b_')) maps.push(m);
  }
  if (!maps.length) throw new Error(`${card.title}: no levels in the archive`);
  const start = card.starts.find((s) => maps.includes(s.toLowerCase()))?.toLowerCase() || (maps.includes('start') ? 'start' : maps.sort()[0]);
  return { gamedir, files, maps: maps.sort(), start };
}

// ---- subscriptions -----------------------------------------------------------------------------

const SUBS = 'sharequake:mods';
/** The mods the player keeps: [{ ref: 'mod:<id>' | 'qd:<sha256>', title, added, card? }]. */
export function subscriptions() {
  try { const v = JSON.parse(localStorage.getItem(SUBS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const saveSubs = (list) => { try { localStorage.setItem(SUBS, JSON.stringify(list)); } catch { /* private window */ } };
export const subscribed = (ref) => subscriptions().some((s) => s.ref === ref);

/** Keep a mod: download all of it now (offline play), then list it. */
export async function subscribe(index, ref, card = null) {
  if (ref.startsWith('mod:')) {
    const mod = curatedMod(index, ref.slice(4));
    if (!mod) throw new Error('No such mod.');
    if (mod.package) await prodigyArchive(index, mod);
    else {
      await fetchCuratedMod(mod);
      if (await curatedMissing(mod)) throw new Error('Not enough storage on this device to keep it.');
    }
    card = { title: mod.title };
  } else {
    if (!card) card = await qdLookup(ref.slice(3));
    if (!card) throw new Error('Quaddicted does not list it.');
    if (card.why) throw new Error(card.why);
    await qdArchive(card);
    if (!await cacheGet(`sha256-${card.sha256}`, true)) throw new Error('Not enough storage on this device to keep it.');
  }
  const list = subscriptions().filter((s) => s.ref !== ref);
  list.push({ ref, title: card.title, added: Date.now(), ...(ref.startsWith('qd:') ? { card } : {}) });
  saveSubs(list);
}
/** Forget a mod: off the list and out of the cache. */
export async function unsubscribe(index, ref) {
  saveSubs(subscriptions().filter((s) => s.ref !== ref));
  if (ref.startsWith('qd:')) await cacheDrop(`sha256-${ref.slice(3)}`);
  else {
    const mod = curatedMod(index, ref.slice(4));
    for (const f of Object.values(mod?.files || {})) await cacheDrop(f.sha1);
  }
}
async function cacheDrop(key) {
  if (typeof caches === 'undefined') return;
  const c = await caches.open('sharequake-content-v1');
  await c.delete(new Request(`/_content/${key}`));
}
// (Prodigy SE is the loader's own package: subscribing keeps its archive)
async function prodigyArchive(index, mod) {
  const p = index.packages[mod.package];
  await fetchPinned(p.sha1, proxyUrl(p.proxy), null, p.size);
}
