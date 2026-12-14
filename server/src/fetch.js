// Content that may not be rehosted and whose host sends no CORS header (Prodigy SE from Quaddicted:
// "You can play Quake with it. You can't do anything else with it."): fetched from its source on
// each request and streamed to the page, never stored here (no cache). Only the exact URLs below.
//
//   GET /fetch?url=<url>

import { cors, json, allowedOrigin } from './http.js';

const ALLOWED = new Set([
  'https://www.quaddicted.com/files/by-sha256/54/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/prodigy_se.zip',
]);

export async function handleFetch(request, env, url) {
  if (request.method !== 'GET') return json(env, request, { error: 'method' }, 405);
  // (only the game's own pages: not an open proxy for anyone's site)
  if (!allowedOrigin(env, request.headers.get('Origin'))) return json(env, request, { error: 'origin' }, 403);
  const target = url.searchParams.get('url') || '';
  if (!ALLOWED.has(target)) return json(env, request, { error: 'not a pass-through source' }, 403);
  const up = await fetch(target, { headers: { 'User-Agent': 'ShareQuake' }, cache: 'no-store' });
  if (!up.ok) return json(env, request, { error: 'upstream', status: up.status }, 502);
  return new Response(up.body, {
    status: 200,
    headers: cors(env, request, {
      'Content-Type': 'application/zip',
      'Cache-Control': 'no-store',
      ...(up.headers.get('Content-Length') ? { 'Content-Length': up.headers.get('Content-Length') } : {}),
    }),
  });
}
