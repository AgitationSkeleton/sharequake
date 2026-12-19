// The Mods tab, as ShareDoom's WADs workshop: cards in a grid of Quake boxes.
//
//   Curated     what we chose, from the original archives: Total Conversion, Episodes, DM Maps, Misc
//   Available   Quaddicted's database (its own API): search, type, order, more on scroll
//   Subscribed  the mods the player keeps (downloaded whole: they play offline)
//
// Every mod card has Subscribe / Unsubscribe; Enter, a click or a tap opens its page (Play, or in a
// room's lobby "Use in this room"). A DM map card plays it against bots (in a room: the room's map).
// Nothing here is on our site: src/content/mods.js fetches each mod from its source when it is played.
//
//   app.menu.push(modsTab(app, { mode: 'single' | 'lobby', play(card), useInRoom(card) }))
//
// A card: { key, kind: 'tc'|'episode'|'dm'|'misc'|'map'|'mod', ref ('mod:<id>' | 'qd:<sha256>' |
//   'map:<name>'), title, author, description, year, size, mod? (curated), map? (index.maps), card? (Quaddicted) }

import { clone } from './theme.js';
import { curatedMissing, qdSearch, subscriptions, subscribed, subscribe, unsubscribe } from '../content/mods.js';

const H = (label) => ({ type: 'heading', label, left: true });
const P = (text, extra = {}) => ({ type: 'para', text, ...extra });
const GAP = { type: 'gap' };
const RULE = { type: 'rule' };
const mb = (n) => (!n ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(n >= 100 * 1048576 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const PAGE = 24;
const CARD_W = 150;                        // the narrowest card, in menu pixels (style.css .mgrid)
const narrow = () => innerWidth < 640;
const KIND_NAME = { tc: 'Total conversion', episode: 'Episode', dm: 'Deathmatch', misc: 'Misc', map: 'Map', mod: 'Mod' };
const errText = (e) => e?.message || String(e);
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url || ''; } };

/** The curated catalogue as cards: mods (index.mods) and the deathmatch maps (index.maps, set dm). */
export function curatedCards(index) {
  const mods = (index.mods || []).map((m) => ({
    key: `mod:${m.id}`, ref: `mod:${m.id}`, kind: m.kind, title: m.title, author: m.author || '', year: m.year ? String(m.year) : '',
    description: m.description || '', size: m.download || 0, mod: m, version: m.version || '',
  }));
  const maps = (index.maps || []).filter((m) => m.set === 'dm').map((m) => ({
    key: `map:${m.map}`, ref: `map:${m.map}`, kind: 'dm', title: m.title, author: m.author && m.author.toLowerCase() !== 'unknown' ? m.author : '',
    description: m.title !== m.map ? `${m.map}.bsp` : '', year: m.year ? String(m.year) : '', size: m.size || 0, map: m,
  }));
  return [...mods, ...maps];
}
/** A Quaddicted card (mods.js qdCard) as the tab's card. */
const fromQd = (c) => ({ key: c.ref, ref: c.ref, kind: c.kind, title: c.title, author: c.author, description: c.description,
  year: c.year, size: c.size, card: c, why: c.why });

// repaint the open Mods screens when a download moves (at most once a frame)
let pending = false;
const repaint = (menu) => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; if (menu.screen?._mods) menu.render(); });
};

export function modsTab(app, { mode = 'single', play = null, useInRoom = null, tab = 'curated', loadGame = null } = {}) {
  const menu = app.menu, index = app.index;
  const busy = new Map();                 // ref -> 'subscribing' | 'removing'
  const missingOf = new Map();            // curated ref -> bytes still to download (for the card)
  const st = { tab, q: '', type: 'all', sort: 'new', results: [], more: false, loading: false, error: '', gen: 0 };
  const all = curatedCards(index);
  for (const c of all) if (c.mod?.files) curatedMissing(c.mod).then((n) => { missingOf.set(c.ref, n); repaint(menu); }).catch(() => {});

  // -- Available: ask Quaddicted, a page at a time
  let timer = 0;
  async function load(more = false) {
    const gen = more ? st.gen : ++st.gen;
    if (st.loading && more) return;
    st.loading = true; st.error = '';
    if (!more) { st.results = []; st.more = false; }
    menu.render();
    try {
      const r = await qdSearch({ q: st.q, type: st.type, sort: st.sort, start: more ? st.results.length : 0, rows: PAGE });
      if (gen !== st.gen) return;
      const have = new Set(st.results.map((x) => x.ref));
      st.results = [...(more ? st.results : []), ...r.filter((x) => !have.has(x.ref))];
      st.more = r.length === PAGE;
    } catch (e) { if (gen === st.gen) st.error = errText(e); }
    if (gen === st.gen) { st.loading = false; menu.render(); }
  }
  const reload = (delay = 0) => { clearTimeout(timer); timer = setTimeout(() => load(false), delay); };

  async function doSubscribe(c) {
    if (busy.has(c.ref) || c.kind === 'dm' && c.map) return;
    busy.set(c.ref, 'subscribing');
    menu.render();
    try { await subscribe(index, c.ref, c.card || null); missingOf.set(c.ref, 0); } catch (e) {
      menu.push(message("Can't subscribe", [`${c.title}:`, errText(e)]));
    }
    busy.delete(c.ref);
    menu.render();
  }
  async function doUnsubscribe(c) {
    busy.set(c.ref, 'removing');
    menu.render();
    try { await unsubscribe(index, c.ref); if (c.mod) missingOf.set(c.ref, c.size); } catch (e) { menu.push(message('Unsubscribe', [errText(e)])); }
    busy.delete(c.ref);
    menu.render();
  }
  const message = (title, lines, extra = []) => ({ title, _mods: true, items: [...lines.map((l) => P(l, { center: true })), ...extra] });
  const confirmRemove = (c) => ({
    title: 'Unsubscribe?', _mods: true,
    items: [
      P(`Unsubscribe from ${c.title}? Its files are removed from this device.`, { center: true }),
      GAP,
      { type: 'action', label: 'Unsubscribe', run: () => { menu.pop(); doUnsubscribe(c); } },
      { type: 'action', label: 'Cancel', run: () => menu.pop() },
    ],
  });
  const pickLabel = (c) => (mode === 'lobby' ? 'Use in this room' : c.kind === 'dm' && c.map ? 'Play against bots' : 'Play');
  const pick = (c) => (mode === 'lobby' ? useInRoom?.(c) : play?.(c));

  // -- one card
  function cardItem(c) {
    return {
      type: 'custom', cls: 'mod-card', card: c.key,
      run: () => menu.push(detail(c)),
      render: ({ t, S, sel }) => {
        const k = S >= 3 ? S - 1 : S;               // (card text a step smaller on big screens)
        const txt = (s, color, scale = k) => clone(t.smallText(String(s), { color }), scale);
        const subbed = subscribed(c.ref);
        const el = document.createElement('div');
        el.className = 'mcard' + (sel ? ' sel' : '') + (subbed ? ' subscribed' : '');
        el.dataset.key = c.key;
        const row = (cls, ...nodes) => { const d = document.createElement('div'); d.className = cls; d.append(...nodes.filter(Boolean)); return d; };
        const width = Math.floor((CARD_W - 16) * S / k);
        const cut = (s) => { const l = menu.wrap(t, s, width); return l.length > 1 ? l[0].replace(/[\s,;:(/-]+$/, '') + '...' : s; };
        const title = row('mt', txt(cut(c.title), sel ? 'white' : 'gold'));
        const author = row('ma', txt(c.author ? cut('by ' + c.author) : '', 'gray'));
        const lines = menu.wrap(t, c.description || '', width);
        const two = lines.slice(0, 2);
        if (lines.length > 2 && two[1]) two[1] = two[1].replace(/\s*\S*$/, '') + '...';
        const desc = row('md', ...two.map((l) => row('ml', txt(l, 'white'))));
        const left = missingOf.get(c.ref);
        const meta = row('mm', c.year ? txt(c.year, 'white') : null, c.size ? txt(mb(c.size), 'white') : null);
        const mark = subbed ? txt('Subscribed', 'green') : left === 0 ? txt('On this device', 'gray') : null;
        const tags = row('mf', txt(KIND_NAME[c.kind] || c.kind, 'gold'), c.why ? txt(c.why, 'red') : mark || (c.mod?.desktop ? txt('Desktop', 'red') : null));
        const b = busy.get(c.ref);
        const btn = document.createElement('button');
        btn.className = 'msub';
        btn.type = 'button';
        let label, color;
        if (c.kind === 'dm' && c.map) { label = mode === 'lobby' ? 'Use' : 'Play'; color = 'gold'; }
        else if (b) { label = b === 'removing' ? 'Removing' : 'Getting'; color = 'gray'; btn.disabled = true; }
        else if (subbed) { label = 'Unsubscribe'; color = 'red'; }
        else if (c.why) { label = 'Subscribe'; color = 'gray'; btn.disabled = true; }
        else { label = 'Subscribe'; color = 'green'; }
        btn.append(txt(label, color));
        btn.setAttribute('aria-label', label);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (b || btn.disabled) return;
          if (c.kind === 'dm' && c.map) pick(c);
          else if (subbed) menu.push(confirmRemove(c));
          else doSubscribe(c);
        });
        el.append(title, author, desc, meta, tags, row('mb', btn));
        return el;
      },
    };
  }

  // -- a card's page: everything about it, Play / Use in this room, Subscribe
  function detail(c) {
    return {
      title: c.title.slice(0, 22), page: true, _mods: true,
      items: () => {
        const b = busy.get(c.ref);
        const subbed = subscribed(c.ref);
        const m = c.mod, q = c.card;
        const left = missingOf.get(c.ref);
        return [
          P(c.title + (c.version ? ` ${c.version}` : ''), { center: true, color: 'gold' }),
          c.author ? P(`By ${c.author}.`, { center: true }) : null,
          P([c.year, KIND_NAME[c.kind], c.size ? `${mb(c.size)} download` : '', m?.bytes ? `${mb(m.bytes)} unpacked` : ''].filter(Boolean).join('  -  '), { center: true }),
          m?.desktop ? P('Big: for a desktop computer, not a phone. The first game downloads all of it.', { center: true, color: 'red' }) : null,
          c.why ? P(`${c.why}: it can't be played here.`, { center: true, color: 'red' }) : null,
          subbed ? P('Subscribed: kept on this device.', { center: true, color: 'green' }) : left === 0 ? P('On this device.', { center: true, color: 'gray' }) : null,
          RULE,
          c.why ? null : { type: 'action', label: pickLabel(c), run: () => pick(c) },
          // (its own saved games: a mod's are kept apart from Quake's and every other mod's)
          c.why || (c.kind === 'dm' && c.map) || !loadGame || mode !== 'single' ? null : { type: 'action', label: 'Load Game', run: () => loadGame(c) },
          c.kind === 'dm' && c.map ? null
            : b ? { type: 'action', label: b === 'removing' ? 'Removing...' : 'Downloading...', disabled: true }
              : subbed ? { type: 'action', label: 'Unsubscribe', run: () => menu.push(confirmRemove(c)) }
                : c.why ? null : { type: 'action', label: 'Subscribe', run: () => doSubscribe(c), hint: 'Download it all now, for offline play' },
          RULE,
          c.description ? P(c.description) : null,
          q?.modes?.length ? P(`Modes: ${q.modes.join(', ')}`, { color: 'gray' }) : null,
          q?.starts?.length ? P(`Start: ${q.starts.slice(0, 6).join(', ')}`, { color: 'gray' }) : null,
          m?.maps?.length > 1 ? P(`${m.maps.length} levels`, { color: 'gray' }) : null,
          m?.license || c.map?.license ? P(m?.license || c.map.license, { color: 'gray' }) : null,
          m?.page ? P(host(m.page), { color: 'gray' }) : null,
          q ? P(`Quaddicted: ${q.file}`, { color: 'gray' }) : null,
          m?.base === 'shareware' ? P('Plays over the Quake shareware.', { color: 'gray' }) : m || q ? P("Plays over LibreQuake: its monsters and art where the mod uses id's.", { color: 'gray' }) : null,
        ].filter(Boolean);
      },
    };
  }

  // -- the screen
  const TABS = [['curated', 'Curated'], ['available', 'Available'], ['subscribed', 'Subscribed']];
  const tabItem = ([id, label]) => ({
    type: 'custom', cls: 'mod-tab', tab: id,
    run: () => { if (st.tab !== id) { st.tab = id; if (id === 'available' && !st.results.length) load(false); menu.render(); } },
    render: ({ t, S, sel }) => {
      const el = document.createElement('div');
      el.className = 'mtab' + (st.tab === id ? ' on' : '') + (sel ? ' sel' : '');
      el.dataset.tab = id;
      el.append(clone(t.smallText(label, { color: st.tab === id ? 'gold' : sel ? 'white' : 'gray' }), S));
      return el;
    },
  });

  const SECTIONS = [['tc', 'Total Conversion'], ['episode', 'Episodes'], ['dm', 'DM Maps'], ['misc', 'Misc']];
  function cards() {
    if (st.tab === 'curated') {
      return SECTIONS.flatMap(([kind, label]) => {
        const list = all.filter((c) => c.kind === kind);
        return [H(label), ...(list.length ? list.map(cardItem) : [P('Nothing here yet.', { color: 'gray' })])];
      });
    }
    if (st.tab === 'subscribed') {
      const subs = subscriptions();
      const list = subs.map((s) => (s.ref.startsWith('qd:') ? (s.card ? fromQd(s.card) : null) : all.find((c) => c.ref === s.ref))).filter(Boolean);
      return list.length ? list.map(cardItem) : [P('No subscriptions yet. Subscribe to a mod to keep it on this device.', { center: true, color: 'gray' })];
    }
    const out = st.results.map((x) => cardItem(fromQd(x)));
    if (st.loading && !st.results.length) out.push(P("Asking Quaddicted's database...", { center: true, color: 'gray' }));
    if (st.error) out.push(P(st.error, { center: true, color: 'red' }));
    if (!st.loading && !st.error && !st.results.length) out.push(P('Nothing found.', { center: true, color: 'gray' }));
    if (st.more) {
      out.push({
        type: 'custom', cls: 'mod-more', more: true, run: () => load(true),
        render: ({ t, S, sel }) => {
          const el = document.createElement('div');
          el.className = 'mmore' + (sel ? ' sel' : '');
          el.append(clone(t.smallText(st.loading ? 'Loading...' : 'More', { color: sel ? 'white' : 'gold' }), S));
          // (infinite scroll: the next page when this comes into view)
          if (typeof IntersectionObserver !== 'undefined') {
            const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting) && !st.loading) { io.disconnect(); load(true); } });
            requestAnimationFrame(() => (el.isConnected ? io.observe(el) : null));
          }
          return el;
        },
      });
    }
    return out;
  }

  const screen = {
    title: 'Mods', _mods: true, spatial: true,
    layout: () => (narrow() ? 'mods mods1' : 'mods'),
    scale: () => (narrow() ? 2 : Math.max(2, Math.min(4, Math.floor(Math.min(innerWidth / 480, innerHeight / 300))))),
    panels: () => {
      const ps = [{ id: 'tabs', row: true, items: TABS.map(tabItem) }];
      if (st.tab === 'available') {
        ps.push({
          id: 'controls', row: true, items: [
            { type: 'text', label: 'Search', max: 30, live: true, placeholder: 'Title, author, file', get: () => st.q, set: (v) => { st.q = v; reload(400); } },
            { type: 'dropdown', label: 'Type', options: [['all', 'All'], ['episode', 'Episodes'], ['map', 'Maps'], ['mod', 'Mods'], ['dm', 'Deathmatch']], get: () => st.type, set: (v) => { st.type = v; reload(); } },
            { type: 'dropdown', label: 'Order', options: [['new', 'Newest'], ['old', 'Oldest'], ['big', 'Largest'], ['small', 'Smallest']], get: () => st.sort, set: (v) => { st.sort = v; reload(); } },
          ],
        });
      }
      const note = st.tab === 'available' ? "From Quaddicted.com's database of Quake releases. Thank you, Quaddicted."
        : st.tab === 'curated' ? 'Fetched from their original archives when played; never stored on our site.' : '';
      ps.push({ id: 'cards', cls: 'mgrid', items: [...(note ? [P(note, { center: true, color: 'gray' })] : []), ...cards()] });
      return ps;
    },
  };
  if (st.tab === 'available') load(false);
  screen.state = st;
  return screen;
}

