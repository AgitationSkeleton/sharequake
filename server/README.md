# ShareQuake room server

A Cloudflare Worker with Durable Objects. Games run in the host's browser; this only connects
players.

- **Lobby** (`lobby.js`): the list of public rooms (`/lobbies`).
- **Room** (`room.js`): a room's members, settings and chat, and the broker the engines use to
  connect (FTE's WebRTC broker protocol). Game packets go through the room's WebSocket when a
  direct connection can't be made.
- **Scores** (`scores.js`): the high-score tables (`/scores`), SQLite.
- **Pass-through** (`fetch.js`): content that may not be rehosted, fetched from its source on
  request.
- **Site** (`site.js`): on the website's domain, the repository's GitHub Pages site.

## Running

```
npm install
npx wrangler dev          # http://127.0.0.1:8787
node test/run.mjs         # the tests, against wrangler dev
npx wrangler deploy
```

- **Variables** (`wrangler.jsonc`): `ALLOWED_ORIGINS` (the pages that may use it), `SITE_HOST`
  and `SITE_ORIGIN`.
- **Secrets**: `NAME_RULES` (the name rules, JSON), `SCORES_ADMIN` and optionally
  `DISCORD_WEBHOOK` (room events), each with `npx wrangler secret put <NAME>`.
