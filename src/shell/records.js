// High Scores from games played here (ShareDoom's records.js, for Quake; the server:
// server/src/scores.js; the screen: screens-scores.js).
//
// The engine says when a level starts and ends ("[sq] levelstart", "[sq] levelend ...": its log,
// engine/client/cl_parse.c). A finished level of a single-player game goes to the server: map,
// time, kills and secrets %, skill. A finished deathmatch map (a skirmish against bots, or an
// online room) goes as a result: frags, deaths, won or not. Each level or match gets its own start
// token when it begins (the server checks the time claimed against it).
//
// Never recorded: co-op, splitscreen, team games and Team Fortress, the screensaver, levels where
// a cheat was used (the engine says so), and players who kept the default name.

import { settings } from './settings.js';
import { serverUrl } from '../online/session.js';

const pct = (n, total) => (total > 0 ? Math.min(100, Math.round((100 * n) / total)) : 100);

export function initRecords(app) {
  let run = null;
  const log = { posted: [], replies: [], tokens: 0, errors: [] };
  const api = async (path, body) => {
    const r = await fetch(serverUrl() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
  };
  const named = () => settings.playerName && settings.playerName !== 'Player';

  async function newToken(r) {
    r.token = null;
    try {
      const res = await api('/scores/start', { game: r.game });
      if (res.ok && res.json.token && run === r) { r.token = res.json.token; log.tokens++; }
    } catch (e) { log.errors.push(String(e)); }
  }

  async function submit(r, body) {
    if (!r.token || !named()) return;
    body = { ...body, token: r.token, name: settings.playerName, game: r.game };
    r.token = null;
    log.posted.push(body);
    try { log.replies.push((await api('/scores', body)).json); } catch (e) { log.errors.push(String(e)); }
  }

  function ended(r, line) {
    const v = Object.fromEntries(line.slice('[sq] levelend '.length).split(' ').map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
    if (v.cheats !== '0') return;
    const map = String(v.map || '').replace(/\.bsp$/, '').toLowerCase();
    const [kills, monsters] = String(v.kills).split('/').map(Number);
    const [secrets, totalSecrets] = String(v.secrets).split('/').map(Number);
    const time = Number(v.time);
    if (r.kind === 'level') {
      if (v.dm !== '0' || v.coop !== '0') return;
      submit(r, { kind: 'level', map, skill: Math.max(0, Math.min(3, Number(v.skill) || 0)), time: Math.round(time * 100) / 100,
        kills: pct(kills, monsters), secrets: pct(secrets, totalSecrets) });
      return;
    }
    if (v.dm === '0' || v.teamplay !== '0') return;
    const frags = new Map(String(v.frags || '').split(',').filter(Boolean).map((p) => p.split(':').map(Number)));
    const me = Number(v.me);
    const others = [...frags.entries()].filter(([i]) => i !== me).map(([, f]) => f);
    if (!frags.has(me) || !others.length) return;
    submit(r, { kind: 'dm', map, frags: Math.max(0, frags.get(me)), deaths: Number(v.deaths) || 0, win: frags.get(me) > Math.max(...others),
      secs: Math.max(1, Math.round(time)), ...(r.online ? { online: true } : {}) });
  }

  app.records = {
    log,
    /** A game started (main.js startGame). */
    start(spec) {
      run = null;
      if (!spec || spec.saver || (spec.seats || []).length > 1) return;
      const args = spec.args || [];
      const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
      if (spec.game === 'dm') {
        if (arg('teamplay') && arg('teamplay') !== '0') return;
        run = { kind: 'dm', game: 'dm', online: !!spec.online, token: null };
      } else if (['shareware', 'librequake', 'prodigy'].includes(spec.game) && arg('coop') !== '1' && !spec.online) {
        run = { kind: 'level', game: spec.game, token: null };
      }
    },
    stop() { run = null; },
    /** Every line of the engine's log (main.js). */
    line(t) {
      const r = run;
      if (!r || !t.startsWith('[sq] ')) return;
      if (t.startsWith('[sq] levelstart')) newToken(r);
      else if (t.startsWith('[sq] levelend ')) ended(r, t);
    },
  };
}
