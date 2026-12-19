// Content that may not be rehosted and whose host sends no CORS header (Quaddicted's files: Prodigy
// SE, "You can play Quake with it. You can't do anything else with it."; Arcane Dimensions; DM4 Jam;
// the releases the Mods tab lists from Quaddicted's database): fetched from its source on each
// request and streamed to the page, never stored here (no cache). Only the sources below.
//
//   GET /fetch?url=<url>     (a Range header goes along: the page takes the entries it needs out
//                             of a big archive, src/content/mods.js)
//
// The page checks every file against its pinned sha1 (curated) or the sha256 Quaddicted files it
// under (by-sha256/<2>/<64>/<name>), so this passes bytes through and judges nothing.

import { cors, json, allowedOrigin, clientIp } from './http.js';

// (requests a minute from one address: a game asks for a few ranges a level; the Origin check alone
// stops browsers on other sites, not a script that sends the header. Best effort: per isolate)
const PER_MINUTE = 120;
const buckets = new Map();
function limited(ip) {
  const now = Date.now(), b = buckets.get(ip) || { t: now, n: 0 };
  if (now - b.t > 60000) { b.t = now; b.n = 0; }
  b.n++;
  buckets.set(ip, b);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (now - v.t > 60000) buckets.delete(k);
  return b.n > PER_MINUTE;
}

const ALLOWED = new Set([
  'https://www.quaddicted.com/files/by-sha256/54/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/prodigy_se.zip',
  'https://www.quaddicted.com/files/by-sha256/7a/7ad993da6c760c446ca31fad71e9f5b6c9eee99b6354f161aa746b572fe70a7d/ad_v1_80p1final.zip',
  'https://www.quaddicted.com/files/by-sha256/ed/ed67bde135d884b0c161f4e78dc1c68f1796a6b047b535a20f568a9698904ec3/dm4jam.zip',
]);
// any Quaddicted release, by the sha256 it is filed under (the Mods tab's Available list)
const QUADDICTED = /^https:\/\/www\.quaddicted\.com\/files\/by-sha256\/([0-9a-f]{2})\/([0-9a-f]{64})\/[A-Za-z0-9._+()-]{1,100}\.zip$/;
const allowed = (u) => {
  if (ALLOWED.has(u)) return true;
  const m = QUADDICTED.exec(u);
  return !!m && m[2].startsWith(m[1]) && !u.includes('..');
};
const RANGE = /^bytes=\d{1,12}-\d{0,12}$/;

export async function handleFetch(request, env, url) {
  if (request.method !== 'GET') return json(env, request, { error: 'method' }, 405);
  // (only the game's own pages: not an open proxy for anyone's site)
  if (!allowedOrigin(env, request.headers.get('Origin'))) return json(env, request, { error: 'origin' }, 403);
  if (limited(clientIp(request))) return json(env, request, { error: 'rate' }, 429);
  const target = url.searchParams.get('url') || '';
  if (!allowed(target)) return json(env, request, { error: 'not a pass-through source' }, 403);
  const range = request.headers.get('Range');
  const headers = { 'User-Agent': 'ShareQuake' };
  if (range && RANGE.test(range)) headers.Range = range;
  const up = await fetch(target, { headers, cache: 'no-store' });
  if (!(up.ok || up.status === 206)) return json(env, request, { error: 'upstream', status: up.status }, 502);
  const pass = {};
  for (const h of ['Content-Length', 'Content-Range', 'Accept-Ranges']) if (up.headers.get(h)) pass[h] = up.headers.get(h);
  return new Response(up.body, {
    status: up.status === 206 ? 206 : 200,
    headers: cors(env, request, {
      'Content-Type': 'application/zip',
      'Cache-Control': 'no-store',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range',
      ...pass,
    }),
  });
}
