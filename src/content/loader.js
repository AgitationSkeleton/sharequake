// Content in the page: what a game needs, fetched from where content/index.json says, checked by
// sha1 and kept in Cache Storage (offline play for anything played once).
//
//   const files = await gameFiles(index, { game: 'dm', maps: ['ztndm3'], overlay: true, skins: ['tron'] });
//   Module.files = files;            // game path -> ArrayBuffer
//
// Sources, by what index.json gives an entry:
//   url      our site (content/...): shareware, TF and TRON archives, LibreQuake's pieces, nav meshes
//   runtime  the original database (maps.quakeworld.nu, GitHub raw): the browser fetches it itself
//   proxy    no CORS and no rehosting (Prodigy SE): the room server passes it through per request

import { readPak, writePak, overlayPak } from './pak.js';
import { zipEntries, zipRead } from './zip.js';
import { lhaEntries, lhaRead } from './lha.js';
import { skinAsMade } from './skins.js';
import { curatedMod, curatedModFiles, modHasMap, qdGame } from './mods.js';

const CACHE = 'sharequake-content-v1';
let base = '';                         // where content/ lives (the site root)
let proxy = '';                        // the room server's pass-through, e.g. https://sharequakeserver.../fetch?url=
let fallback = '';                     // the apps: the website, for content they leave out (mobile/web.mjs)
export function configure(opts) { base = opts.base ?? base; proxy = opts.proxy ?? proxy; fallback = opts.fallback ?? fallback; }
/** A source with no CORS that may not be rehosted, through the room server's pass-through. */
export const proxyUrl = (url) => proxy + encodeURIComponent(url);

// ---- progress: what is being downloaded or built, for the shell's loading bar ----
const jobs = new Map();
const watchers = new Set();
let jobIds = 0;
/** cb(jobs): jobs = [{ label, loaded, total }] (total 0: not known), on every change. Returns an unsubscribe. */
export function onProgress(cb) { watchers.add(cb); return () => watchers.delete(cb); }
const emit = () => { const list = [...jobs.values()]; for (const cb of watchers) cb(list); };
export function job(label, total = 0) {
  const j = { id: ++jobIds, label, loaded: 0, total };
  jobs.set(j.id, j);
  emit();
  return { set(loaded) { j.loaded = loaded; emit(); }, end() { jobs.delete(j.id); emit(); } };
}
const nameOf = (url) => decodeURIComponent(String(url).split('?')[0].split('/').pop() || 'file');

/** A response's bytes, read in pieces so the bar can move (the size from Content-Length, else the pin's). */
async function readBody(res, label, size) {
  const total = Number(res.headers.get('content-length')) || size || 0;
  const jb = job(label, total);
  try {
    if (!res.body || !res.body.getReader) return await res.arrayBuffer();
    const reader = res.body.getReader();
    const parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.byteLength;
      jb.set(n);
    }
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.byteLength; }
    return out.buffer;
  } finally { jb.end(); }
}

// ---- the worker (worker.js): unpacking off the page's thread ----
let worker = null, workerJobs = 0;
const waiting = new Map();
const moduleUrl = (rel) => (import.meta.resolve ? import.meta.resolve(rel) : new URL(rel, import.meta.url).href);
function inWorker(op, buf) {
  if (typeof Worker === 'undefined') return null;
  try {
    if (!worker) {
      worker = new Worker(moduleUrl('./worker.js'), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        if (w) data.error ? w.reject(new Error(data.error)) : w.resolve(data.buf);
      };
      worker.onerror = () => { for (const w of waiting.values()) w.reject(new Error('worker failed')); waiting.clear(); worker = null; };
    }
  } catch { return null; }
  const id = ++workerJobs;
  const urls = { zip: moduleUrl('./zip.js'), lha: moduleUrl('./lha.js'), pak: moduleUrl('./pak.js') };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, op, buf, urls });
  });
}
/** The worker's answer, or the same work here if there is no worker (or it failed). */
async function heavy(op, buf, here) {
  const w = inWorker(op, buf.slice(0));
  if (w) { try { return await w; } catch { /* do it here */ } }
  await new Promise((r) => setTimeout(r, 0));          // (let the page paint the bar first)
  return here();
}

async function sha1hex(buf) {
  const d = await crypto.subtle.digest('SHA-1', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The cache's copy of a pinned file (key: its sha1, or 'sha256-<hash>'), or null. probe: true/false only. */
export async function cacheGet(key, probe = false) {
  try {
    const cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
    const hit = cache && await cache.match(new Request(`/_content/${key}`));
    return !hit ? null : probe ? true : await hit.arrayBuffer();
  } catch { return null; }                 // (a cache that can't answer: fetch it again)
}
/**
 * Keep a checked file in the cache. A full cache (a private window's small quota, a full disk) only
 * means it downloads again next time: the game goes on with the bytes it has.
 */
let cacheFull = false;
export async function cachePut(key, buf) {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
  try {
    if (cache) await cache.put(new Request(`/_content/${key}`), new Response(buf));
  } catch (e) {
    if (!cacheFull) console.warn(`content cache: ${e?.message || e} (not kept for next time)`);
    cacheFull = true;
  }
}

const inflight = new Map();
/** The bytes for a sha1: from the cache, else from url, checked. */
export function fetchPinned(sha1, url, onProgress, size = 0) {
  if (inflight.has(sha1)) return inflight.get(sha1);
  const p = (async () => {
    const key = new Request(`/_content/${sha1}`);
    const cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
    const hit = cache && await cache.match(key);
    if (hit) return hit.arrayBuffer();
    let res = await fetch(url).catch(() => null);
    // (the Android app leaves LibreQuake's single-player maps and music out: from the website then)
    if ((!res || !res.ok) && fallback && base && url.startsWith(base)) res = await fetch(fallback + url.slice(base.length));
    if (!res || !res.ok) throw new Error(`${url}: HTTP ${res ? res.status : 'unreachable'}`);
    const buf = await readBody(res, nameOf(url), size);
    const got = await sha1hex(buf);
    if (got !== sha1) throw new Error(`${url}: sha1 ${got}, pinned ${sha1}`);
    await keep(cache, key, buf);
    onProgress?.(url, buf.byteLength);
    return buf;
  })();
  inflight.set(sha1, p);
  p.catch(() => inflight.delete(sha1));
  return p;
}

const siteUrl = (u) => base + u;
const entryBytes = (e) => fetchPinned(e.sha1, e.runtime ?? (e.proxy ? proxy + encodeURIComponent(e.proxy) : siteUrl(e.url)), null, e.size);

/** A derived file (unpacked or repacked), cached under its own name so it is built once. */
async function derived(name, build) {
  const key = new Request(`/_derived/${name}`);
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
  const hit = cache && await cache.match(key);
  if (hit) return hit.arrayBuffer();
  const jb = job(`Preparing ${name.replace(/^[0-9a-f]{40}-?/, '').replace(/\.pak$/, '') || 'files'}`);
  let buf;
  try { buf = await build(); } finally { jb.end(); }
  await keep(cache, key, buf);
  return buf;
}
/**
 * Into the cache, if it will take it: a full one (a phone's or a private window's small quota, a full
 * disk) must not stop the game, which has the bytes already (a room's member whose Team Fortress
 * content did not fit was left on the lobby: the game's start failed on cache.put).
 */
async function keep(cache, key, buf) {
  try { if (cache) await cache.put(key, new Response(buf)); } catch (e) {
    if (!cacheFull) console.warn(`content cache: ${e?.message || e} (not kept for next time)`);
    cacheFull = true;
  }
}

const zipMember = async (zipBuf, path) => {
  const e = zipEntries(zipBuf).get(path.toLowerCase());
  if (!e) throw new Error(`${path} not in archive`);
  const u = await zipRead(zipBuf, e);
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
};

/** The shareware's id1/pak0.pak, out of id's quake106.zip (zip -> LHA self-extractor -> pak). */
export function sharewarePak(index) {
  const p = index.packages.q1sw;
  return derived(`${p.member_sha1}-shareware.pak`, async () => {
    const zip = await entryBytes(p);
    return heavy('sharewarePak', zip, async () => {
      const res = new Uint8Array(await zipMember(zip, 'resource.1'));
      const pak = lhaRead(res, lhaEntries(res).get('id1/pak0.pak'));
      return pak.buffer.slice(pak.byteOffset, pak.byteOffset + pak.byteLength);
    });
  });
}

/**
 * id's progs/player.mdl, out of the shareware's pak: the model QuakeWorld skins (TF's classes, the
 * TRON skins) are painted for. LibreQuake's player.mdl lays its skin out differently, so in its games
 * this goes along as progs/qplayer.mdl and the engine draws every player with a skin of their own on
 * it (skin.c, Skin_PlayerModel); the default skin keeps LibreQuake's model. Null without the shareware.
 */
export function quakePlayer(index) {
  return derived(`${index.packages.q1sw.member_sha1}-qplayer.mdl`, async () => {
    const d = readPak(await sharewarePak(index)).get('progs/player.mdl');
    if (!d) throw new Error('no progs/player.mdl in the shareware');
    return d.slice().buffer;
  }).catch(() => null);
}

/** LibreQuake's progs.dat and qwprogs.dat built with Quake's words (tools/build_quake_progs.py), as a pak. */
async function quakeProgsPak(index) {
  const list = await Promise.all(Object.entries(index.librequake.quakeProgs)
    .map(async ([n, e]) => [n, new Uint8Array(await fetchPinned(e.sha1, siteUrl(e.url), null, e.size))]));
  return writePak(new Map(list));
}

/** The shareware look over another set: its art and sound only (pak.js). */
export function overlay(index, keep) {
  return derived(`overlay2-${index.packages.q1sw.member_sha1}${keep ? '-' + keep.name : ''}.pak`,
    async () => { const sw = await sharewarePak(index); return keep ? overlayPak(sw, keep) : heavy('overlay', sw, () => overlayPak(sw)); });
}

/** A curated map's .bsp: straight from its database, or out of its original zip (our pkg/). */
async function curatedMap(index, m) {
  if (m.runtime) return entryBytes(m);
  const zip = await fetchPinned(m.pkg.sha1, siteUrl(m.pkg.url));
  return zipMember(zip, m.member);
}

/** Extra files some maps bring along (border1's truck sounds). */
async function curatedExtras(index, m, gamedir, files) {
  if (!m.extra) return;
  const zip = await fetchPinned(m.pkg.sha1, siteUrl(m.pkg.url));
  for (const [name, path] of Object.entries(m.extra)) files[`${gamedir}/${path}`] = zipMember(zip, name);
}

/** TF 2.8's fortress pak (inside its zip) and TF 2.9's QuakeWorld progs. */
export const tfPak = (index) => derived('tf28-fortress-pak0.pak', async () => zipMember(await entryBytes(index.packages.tf28), 'fortress/pak0.pak'));
const tfProgs = (index) => derived('tf29qw-qwprogs.dat', async () => zipMember(await entryBytes(index.packages.tf29qw), 'qwprogs.dat'));

/** Player skins: the nine TF class skins (from TF's pak) and the TRON skins drawn as made. */
async function skinFiles(index, which, files) {
  if (which.includes('tf')) {
    const tf = readPak(await tfPak(index));
    for (const [n, d] of tf) if (n.startsWith('skins/tf_')) files[`id1/${n}`] = d.slice().buffer;
  }
  if (which.includes('tron')) {
    const s = index.skins.find((k) => k.id === 'tron');
    const zip = await fetchPinned(s.sha1, siteUrl(s.url));
    for (const pcx of s.pcx) {
      const made = skinAsMade(new Uint8Array(await zipMember(zip, `skins/${pcx}`)), null);
      const n = pcx.replace(/\.pcx$/i, '').toLowerCase();
      files[`id1/skins/${n}.tga`] = made.base.buffer;
      files[`id1/skins/${n}_luma.tga`] = made.luma.buffer;
    }
  }
}
/** The skin files alone (game path -> ArrayBuffer), for the menu's skin pictures (skinpic.js). */
export async function skinsOnly(index, which) { const files = {}; await skinFiles(index, which, files); return files; }

/**
 * Everything one game needs, as Module.files (game path -> Promise<ArrayBuffer>).
 *   game: 'shareware' | 'librequake' | 'dm' | 'tf' | 'prodigy' | 'mod'
 *   mod: the Mods tab's choice (game 'mod'): a curated mod's id, or 'qd:<sha256>' with card (mods.js)
 *   maps: the maps to have on hand (a rotation, an episode); overlay: the shareware look (default on)
 *   skins: ['tf', 'tron']; music: CD track numbers to load (LibreQuake's .ogg)
 *   base: false gives only the maps' own files (a map fetched while the game runs, see mapKnown)
 * Returns { files, gamedir, args } (args: the engine arguments the game needs, e.g. -game fortress).
 */
export async function gameFiles(index, { game, maps = [], from = '', overlay: look = true, skins = [], music = [], base: withBase = true, mod = null, card = null }) {
  const files = {};
  // a mod: a curated one (index.mods) or a Quaddicted release (its card); the shareware under it, or LibreQuake
  const cur = game === 'mod' && !String(mod || '').startsWith('qd:') ? curatedMod(index, mod) : null;
  if (game === 'mod' && !cur && !card) throw new Error(`no mod ${mod}`);
  const onShareware = game === 'shareware' || cur?.base === 'shareware';
  const lq = index.librequake;
  const lqMap = (m) => {
    const e = lq.maps[m];
    if (!e) throw new Error(`no LibreQuake map ${m}`);
    files[`id1/maps/${m}.bsp`] = fetchPinned(e.bsp.sha1, siteUrl(e.bsp.url), null, e.bsp.size);
    if (e.lit) files[`id1/maps/${m}.lit`] = fetchPinned(e.lit.sha1, siteUrl(e.lit.url), null, e.lit.size);
  };
  // a shareware map in another game (a deathmatch or TF skirmish on it): out of the shareware's pak
  let swRead = null;
  const swMap = (m) => {
    files[`id1/maps/${m}.bsp`] = (async () => {
      swRead = swRead || sharewarePak(index).then((b) => readPak(b));
      const d = (await swRead).get(`maps/${m}.bsp`);
      if (!d) throw new Error(`no shareware map ${m}`);
      return d.slice().buffer;
    })();
  };
  // a map from the deathmatch lists (LibreQuake's, the curated ones, or the shareware's)
  const anyMap = (m) => {
    if (from === 'sw') return swMap(m);
    if (lq.maps[m]) return lqMap(m);
    const c = index.maps.find((k) => k.map === m && k.set === 'dm');
    if (!c) throw new Error(`no deathmatch map ${m}`);
    files[`id1/maps/${m}.bsp`] = curatedMap(index, c);
  };
  const nav = (gamedir, m) => {
    const e = index.nav?.[gamedir]?.[m];
    if (e) files[`${gamedir}/nav/${m}.qnav`] = fetchPinned(e.sha1, siteUrl(e.url));
  };
  let gamedir = 'id1', args = [];

  if (!withBase) {
    // (only the maps' files: the paks, progs and skins are in the game already)
  } else if (onShareware) {
    files['id1/pak0.pak'] = sharewarePak(index);
  } else {
    files['id1/pak0.pak'] = fetchPinned(lq.base.sha1, siteUrl(lq.base.url));
    if (look) files['id1/pak1.pak'] = overlay(index);
    // with the shareware look, LibreQuake's game code says Quake's words ("no weapon.", not "Invalid
    // weapon"): its progs built for Quake, over its own (pak2 before pak1 and pak0). TF and Prodigy
    // bring game code of their own
    if (look && lq.quakeProgs && game !== 'tf' && game !== 'prodigy') files['id1/pak2.pak'] = quakeProgsPak(index);
    // id's player model for players with a QuakeWorld skin (quakePlayer). Not in TF: its own
    // player.mdl is id's (the same texture layout, its class skins added)
    if (game !== 'tf') { const q = await quakePlayer(index); if (q) files['id1/progs/qplayer.mdl'] = q; }
  }

  if (game === 'librequake') {
    for (const m of maps) lqMap(m);
    for (const m of maps) nav('qw', m);
  } else if (game === 'dm') {
    gamedir = 'qw';
    for (const m of maps) { anyMap(m); if (from !== 'sw') nav('qw', m); }
  } else if (game === 'tf') {
    gamedir = 'fortress';
    args = ['-game', 'fortress'];
    if (withBase) {
      files['fortress/pak0.pak'] = tfPak(index);
      files['fortress/qwprogs.dat'] = tfProgs(index);
    }
    for (const m of maps) {
      const c = index.maps.find((k) => k.map === m && k.set === 'tf');
      if (!c) { anyMap(m); continue; }               // (TF on a deathmatch or single-player map)
      files[`fortress/maps/${m}.bsp`] = curatedMap(index, c);
      await curatedExtras(index, c, 'fortress', files);
      nav('fortress', m);
    }
  } else if (game === 'prodigy') {
    gamedir = 'pse';
    args = ['-game', 'pse'];
    const p = index.packages.prodigy_se;
    if (withBase) files['pse/pak0.pak'] = derived(`${p.sha1}-pak0.pak`, async () => zipMember(await entryBytes(p), 'pak0.pak'));
    for (const m of p.maps) nav('pse', m);
  } else if (game === 'mod' && cur) {
    gamedir = cur.gamedir;
    args = ['-game', gamedir];
    Object.assign(files, curatedModFiles(cur, { maps: maps.filter((m) => modHasMap(cur, m)), base: withBase }));
  } else if (game === 'mod') {
    const g = await qdGame(card);
    gamedir = g.gamedir;
    args = ['-game', gamedir];
    if (withBase) Object.assign(files, g.files);
  }

  if (skins.length && withBase) await skinFiles(index, skins, files);
  // music: LibreQuake's CD tracks, the ones the game's maps ask for (their worldspawn "sounds");
  // music === 'maps' works them out (the shareware's maps too: its own music is on the CD, not here)
  let tracks = Array.isArray(music) ? music : [];
  if (music === 'maps') {
    const names = Object.keys(files).filter((f) => /\/maps\/[^/]+\.bsp$/.test(f));
    const bsps = await Promise.all(names.map((f) => Promise.resolve(files[f]).catch(() => null)));
    if (game === 'shareware' && withBase) {
      const pak = readPak(await files['id1/pak0.pak']);
      for (const m of ['start', ...Array.from({ length: 8 }, (_, i) => `e1m${i + 1}`)]) { const d = pak.get(`maps/${m}.bsp`); if (d) bsps.push(d); }
    }
    tracks = [...new Set(bsps.filter(Boolean).map(cdTrack).filter((t) => t > 1))];
  }
  for (const t of tracks) {
    const name = `track${String(t).padStart(2, '0')}.ogg`;
    const e = lq.music[name];
    if (e) files[`id1/music/${name}`] = fetchPinned(e.sha1, siteUrl(e.url), null, e.size);
  }
  return { files, gamedir, args };
}

/**
 * Whether gameFiles can fetch a map for this game on its own (the engine asks for maps it has not
 * got as level changes reach them; the shareware's and Prodigy's are in their paks already).
 */
export function mapKnown(index, { game, from = '', mod = null }, m) {
  const lq = !!index.librequake.maps[m];
  const dm = index.maps.some((k) => k.map === m && k.set === 'dm');
  if (game === 'librequake') return lq;
  if (game === 'dm') return from === 'sw' ? false : lq || dm;
  if (game === 'tf') return from === 'sw' ? false : lq || dm || index.maps.some((k) => k.map === m && k.set === 'tf');
  if (game === 'mod') return modHasMap(curatedMod(index, mod), m);      // (a Quaddicted release: all its levels at the start)
  return false;
}

/** The single-player maps and music of LibreQuake: what "Download all" fetches. */
export function lqAllEntries(index) {
  const lq = index.librequake;
  const out = [];
  for (const [m, e] of Object.entries(lq.maps)) {
    if (/^lqdm/.test(m) || m === 'dev') continue;
    out.push(e.bsp);
    if (e.lit) out.push(e.lit);
  }
  for (const e of Object.values(lq.music)) out.push(e);
  return out;
}
/**
 * LibreQuake's level music: the CD tracks its own levels play (their worldspawn "sounds": 4 to 11; 2
 * and 3 are its title and intermission music). The shell's random music picks from these.
 */
export const LQ_LEVEL_TRACKS = [4, 5, 6, 7, 8, 9, 10, 11];
/**
 * Random music's files: { files: the level tracks already in the cache (game path -> bytes promise),
 * more(): downloads one more of them (a random one not in the cache yet) -> [path, ArrayBuffer], or
 * null when every track is here }. Nothing big downloads up front: one track at most per call of more().
 */
export async function randomMusicFiles(index) {
  const lq = index.librequake;
  const all = LQ_LEVEL_TRACKS.map((t) => `track${String(t).padStart(2, '0')}.ogg`).filter((n) => lq.music[n]);
  const gone = new Set(await missing(all.map((n) => lq.music[n])));
  const files = {};
  for (const n of all) {
    const e = lq.music[n];
    if (!gone.has(e)) files[`id1/music/${n}`] = fetchPinned(e.sha1, siteUrl(e.url), null, e.size);
  }
  const todo = all.filter((n) => gone.has(lq.music[n]));
  const more = !todo.length ? null : async () => {
    const n = todo[Math.floor(Math.random() * todo.length)], e = lq.music[n];
    return [`id1/music/${n}`, await fetchPinned(e.sha1, siteUrl(e.url), null, e.size)];
  };
  return { files, more };
}
/** Which of these entries are not in the cache yet. */
export async function missing(entries) {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null;
  if (!cache) return entries;
  const out = [];
  for (const e of entries) if (!await cache.match(new Request(`/_content/${e.sha1}`))) out.push(e);
  return out;
}
/** Fetch entries into the cache, one at a time (the loading bar shows each). */
export async function fetchAll(entries) {
  for (const e of entries) await fetchPinned(e.sha1, siteUrl(e.url), null, e.size);
}

/** A map's CD track: its worldspawn's "sounds" (BSP 29: lump 0 is the entities). 0 if none. */
export function cdTrack(bsp) {
  try {
    const u = bsp instanceof Uint8Array ? bsp : new Uint8Array(bsp);
    const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
    const ofs = v.getInt32(4, true), len = v.getInt32(8, true);
    const text = new TextDecoder('latin1').decode(u.subarray(ofs, Math.min(ofs + len, ofs + 4096)));
    const world = text.slice(0, text.indexOf('}') + 1);
    const m = /"sounds"\s+"(\d+)"/.exec(world);
    return m ? +m[1] : 0;
  } catch { return 0; }
}

// (for tests: the pak helpers, so a page can inspect what it built)
export { readPak, writePak };
