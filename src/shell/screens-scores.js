// Main menu > High Scores (ShareDoom's screen, for Quake): the server's lists
// (server/src/scores.js), one line a score:
//
//    1. [face] VIO     e1m1 - Quake   K100 S50 Normal   0:42   3 Dec
//
// The face is Quake's status bar face. Tables: Levels, Deathmatch (wins, losses, K:D). Weekly or
// All Time, one game or all, and a search on names and maps.

import { clone } from './theme.js';
import { onlineUrl } from '../online/session.js';

const TABLES = [['level', 'Levels'], ['dm', 'Deathmatch']];
const PERIODS = [['week', 'Weekly'], ['all', 'All Time']];
const SKILL = ['Easy', 'Normal', 'Hard', 'Nightmare'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GAME_NAMES = { shareware: 'Quake', librequake: 'LibreQuake', prodigy: 'Prodigy SE', dm: 'Deathmatch' };
const GAMES = [['', 'All games'], ['shareware', 'Quake'], ['librequake', 'LibreQuake'], ['prodigy', 'Prodigy SE']];

const two = (n) => String(n).padStart(2, '0');
const clock = (secs) => {
  const s = Math.floor(secs), h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
const day = (t) => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]}`; };

export function scoresScreen(app) {
  const st = { table: 'level', period: 'week', game: '', search: '', rows: null, error: '', seq: 0 };
  const load = async () => {
    const seq = ++st.seq;
    st.rows = null;
    st.error = '';
    app.menu.render();
    try {
      const q = new URLSearchParams({ table: st.table, period: st.period, ...(st.game && st.table === 'level' ? { game: st.game } : {}) });
      const r = await fetch(`${onlineUrl()}/scores?${q}`);
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (seq === st.seq) st.rows = j.rows || [];
    } catch {
      if (seq === st.seq) st.error = 'No connection to the server.';
    }
    if (seq === st.seq) app.menu.render();
  };
  load();

  const narrow = () => innerWidth < 640;
  const mapTitle = (m) => app.index.maps.find((x) => x.map === m)?.title || '';
  const matches = (r) => {
    const q = st.search.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.map, r.map && mapTitle(r.map), GAME_NAMES[r.game]].some((s) => s && String(s).toLowerCase().includes(q));
  };

  const screen = {
    id: 'scores',
    title: 'High Scores',
    layout: () => (narrow() ? 'find find1' : 'find'),
    scale: () => (narrow() ? 2 : Math.max(2, Math.min(4, Math.floor(Math.min(innerWidth / 470, innerHeight / 300))))),
    panels: () => {
      const list = (st.rows || []).filter(matches);
      return [
        {
          id: 'controls', row: true, items: [
            { type: 'choice', label: 'Table', options: TABLES, get: () => st.table, set: (v) => { st.table = v; load(); } },
            { type: 'choice', label: 'Period', options: PERIODS, get: () => st.period, set: (v) => { st.period = v; load(); } },
            ...(st.table === 'level' ? [{ type: 'choice', label: 'Game', options: GAMES, get: () => st.game, set: (v) => { st.game = v; load(); } }] : []),
            { type: 'text', label: 'Search', max: 24, live: true, placeholder: 'Name, map', get: () => st.search, set: (v) => { st.search = v; app.menu.render(); } },
          ],
        },
        {
          id: 'rooms', items: [
            ...(st.rows === null ? [{ type: 'para', text: st.error || 'Loading...', color: st.error ? 'red' : 'gray', center: true }] : []),
            ...(st.rows && !list.length ? [{ type: 'para', text: st.rows.length ? 'Nothing matches.' : 'No scores yet.', color: 'gray', center: true }] : []),
            ...list.map((r) => (st.table === 'dm' ? dmRow(r, st.rows.indexOf(r)) : levelRow(r, st.rows.indexOf(r)))),
          ],
        },
      ];
    },
  };

  // One score: rank, face, name, then the cells (each [node, cls])
  const line = (sel, rank, txt, name, cells, t) => {
    const el = document.createElement('div');
    el.className = 'scorerow' + (st.table === 'dm' ? ' dm' : '') + (sel ? ' sel' : '');
    const add = (node, cls) => { const d = document.createElement('div'); d.className = cls; if (node) d.append(node); el.append(d); return d; };
    add(txt(`${rank + 1}.`, rank === 0 ? 'gold' : rank < 3 ? 'white' : 'gray'), 'srank');
    const face = t.pic('face1');
    const f = add(null, 'sface');
    if (face) f.append(clone(face));
    add(name, 'sname');
    for (const [node, cls] of cells) add(node, cls);
    return el;
  };

  function levelRow(r, rank) {
    return {
      type: 'custom', cls: 'room-row', score: r.id, run: () => {},
      render: ({ t, S, sel }) => {
        const txt = (s, color) => clone(t.smallText(String(s), { color }), S);
        const title = mapTitle(r.map);
        return line(sel, rank, txt, txt(r.name, sel ? 'white' : null), [
          [txt(`${r.map}${title ? ' ' + title : ''} - ${GAME_NAMES[r.game] || r.game}`, 'gold'), 'smap'],
          [txt(`K${r.kills} S${r.secrets} ${SKILL[r.skill] || ''}`, 'gray'), 'sstat'],
          [txt(clock(r.time), 'green'), 'stime'],
          [txt('', 'gray'), 'spar'],
          [txt(day(r.t), 'gray'), 'sday'],
        ], t);
      },
    };
  }

  function dmRow(r, rank) {
    return {
      type: 'custom', cls: 'room-row', score: r.name, run: () => {},
      render: ({ t, S, sel }) => {
        const txt = (s, color) => clone(t.smallText(String(s), { color }), S);
        return line(sel, rank, txt, txt(r.name, sel ? 'white' : null), [
          [txt(`${r.wins}W ${r.losses}L`, 'gold'), 'smap'],
          [txt(`${r.frags} frags ${r.deaths} deaths`, 'gray'), 'sstat'],
          [txt(`K:D ${Number(r.kd).toFixed(2)}`, 'green'), 'stime'],
          [txt(`${r.games} games`, 'gray'), 'sday'],
        ], t);
      },
    };
  }

  screen.state = st;
  return screen;
}
