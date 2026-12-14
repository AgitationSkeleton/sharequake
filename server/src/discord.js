// The server's log for its owner: a message to a Discord channel's webhook for each lobby event
// worth knowing -- a room made, its settings changed, a game started, someone dropping into or
// out of a game under way (sent silent: no notification), the room closed. The
// webhook is the DISCORD_WEBHOOK secret (`wrangler secret put DISCORD_WEBHOOK`), never in the
// repository: whoever has it can post to the channel. Without it nothing is sent. A message
// that fails is let go: the game never waits on it, and nothing about it is printed.

import { visible } from './http.js';

// Names as they are, not as Discord's formatting would take them: one line (no control
// characters, no bidi overrides), every markdown character escaped.
export function plain(s) {
  return visible(String(s == null ? '' : s)).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/[\\*_~`|>#[\]()<:@-]/g, '\\$&').slice(0, 100);
}

// How long, for people: "12 min", "1 h 5 min", "40 s".
export function lasted(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}

const GAMES = { shareware: 'Quake', librequake: 'LibreQuake', prodigy: 'Prodigy SE', dm: 'Deathmatch maps', tf: 'Team Fortress' };
const MODES = { coop: 'Co-op', dm: 'Deathmatch', team: 'Team DM', tf: 'Team Fortress' };

// "Deathmatch, lqdm2, frag limit 25, 10 min"
export function gameText(game) {
  const g = game || {};
  const parts = [MODES[g.mode] || g.mode || 'Deathmatch'];
  if (g.map) parts.push(g.map);
  if (g.fraglimit) parts.push((g.mode === 'tf' ? 'score limit ' : 'frag limit ') + g.fraglimit);
  if (g.timelimit) parts.push(g.timelimit + ' min');
  return plain(parts.join(', '));
}
export const gameName = (id) => GAMES[id] || id;

// One message. ctx: whatever can keep the Worker (or the Durable Object) running until it is
// sent (its waitUntil). opts.silent: Discord's silent message (no push or sound).
export function discord(env, ctx, text, opts = {}) {
  if (!env || !env.DISCORD_WEBHOOK) return;
  const send = fetch(env.DISCORD_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // (no one is pinged, whatever a name says)
    body: JSON.stringify({
      username: 'ShareQuake server', content: String(text).slice(0, 1900), allowed_mentions: { parse: [] },
      ...(opts.silent ? { flags: 4096 } : {}),
    }),
  }).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(send);
}
