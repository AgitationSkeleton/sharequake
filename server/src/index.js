// ShareQuake's server: one Cloudflare Worker.
//
//   /lobbies                 the online game's master server: every listed room (lobby.js)
//   /rooms, /rooms/<CODE>    make a room; a member's WebSocket to it (room.js)
//   /<protocol>/<RESOURCE>   FTE's WebRTC broker for a room's game (rtc_host / rtc_client
//                            WebSockets), which also relays the game's packets (room.js)
//   /fetch?url=              content that may not be rehosted, passed through on request (fetch.js)
//   /scores...               High Scores (scores.js)
//   /health                  that the server is up
// On quake.viosarcade.xyz (SITE_HOST) it serves the website instead (site.js).

import { preflight, json, text } from './http.js';
import { handleLobbies } from './lobby.js';
import { handleRooms, handleBroker, RESOURCE_RE } from './room.js';
import { handleFetch } from './fetch.js';
import { handleScores } from './scores.js';
import { handleSite } from './site.js';

export { Lobby } from './lobby.js';
export { Room } from './room.js';
export { Scores } from './scores.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // the website's own domain: the site (site.js), nothing else
    if (env.SITE_HOST && url.hostname === env.SITE_HOST) return handleSite(request, env, url);
    if (request.method === 'OPTIONS') return preflight(env, request);
    try {
      if (url.pathname === '/lobbies') return await handleLobbies(request, env);
      if (url.pathname === '/rooms' || url.pathname.startsWith('/rooms/')) return await handleRooms(request, env, url);
      if (url.pathname === '/fetch') return await handleFetch(request, env, url);
      if (url.pathname === '/scores' || url.pathname.startsWith('/scores/')) return await handleScores(request, env, url);
      if (url.pathname === '/health') return json(env, request, { ok: true, time: Date.now() });
      if (url.pathname === '/') return text(env, request, 'ShareQuake server. The game is at https://quake.viosarcade.xyz/\n');
      // FTE's broker: /<protocol name>/<resource> (its URL is net_ice_broker/com_protocolname/room)
      const m = /^\/([A-Za-z0-9_.-]{1,40})\/([^/]+)$/.exec(url.pathname);
      if (m && RESOURCE_RE.test(m[2])) return await handleBroker(request, env, m[2]);
      return json(env, request, { error: 'not found' }, 404);
    } catch (e) {
      // (what went wrong stays in the server's own log: no internals in a reply)
      console.error(e);
      return json(env, request, { error: 'server' }, 500);
    }
  },
};
