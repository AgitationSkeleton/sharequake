// Screensaver (Main menu > Screensaver; ShareDoom's, for Quake): bot matches watched from the
// spectator's seat. A roll picks deathmatch (LibreQuake's and the curated maps) or Team Fortress,
// shuffles that set into a map rotation and starts it with bots; the server changes map by itself
// (mapcycle.txt, SAVER_MINUTES a map) and the camera follows the action (FTE's autotrack). A
// caption names each map as it starts. No input reaches the game; Esc, Start or a tap pauses
// (the pause menu: back to the title). Nothing is saved or sent (no high scores).

import { clone } from './theme.js';

export const SAVER_WEIGHTS = { lqdm: 40, dm: 35, tf: 25 };   // how often each set is picked
export const SAVER_MINUTES = 4;
export const SAVER_CAPTION_MS = 5000;

const shuffle = (a, rand) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** A roll: { set, game, maps (the rotation), bots, skill }. */
export function rollSaver(index, rand = Math.random) {
  const total = Object.values(SAVER_WEIGHTS).reduce((a, b) => a + b, 0);
  let x = rand() * total, set = 'lqdm';
  for (const [k, w] of Object.entries(SAVER_WEIGHTS)) { if ((x -= w) < 0) { set = k; break; } }
  const maps = set === 'lqdm' ? Object.keys(index.librequake.maps).filter((m) => m.startsWith('lqdm'))
    : index.maps.filter((m) => m.set === (set === 'tf' ? 'tf' : 'dm')).map((m) => m.map);
  return { set, game: set === 'tf' ? 'tf' : 'dm', maps: shuffle(maps.slice(), rand), bots: set === 'tf' ? 8 : 5, skill: rand() < 0.5 ? 0.5 : 0.75 };
}

export class Saver {
  constructor(app, start) {
    this.app = app;
    this.start = start;
    this.stopped = false;
    this.onTap = (e) => { if (e.pointerType === 'touch' && app.state === 'game' && !document.body.classList.contains('menu-open')) app.pause(); };
    document.getElementById('game')?.addEventListener('pointerdown', this.onTap);
  }

  async play(roll = rollSaver(this.app.index)) {
    this.roll = roll;
    this.at = -1;
    const tf = roll.game === 'tf';
    const gamedir = tf ? 'fortress' : 'qw';
    const args = [
      ...(tf ? [] : ['+set', 'sv_progs', 'qwprogs']),     // (QuakeWorld game code: spectators, bots)
      '+set', 'deathmatch', tf ? '3' : '1', '+set', 'teamplay', tf ? '21' : '0',
      '+set', 'fraglimit', '0', '+set', 'timelimit', String(SAVER_MINUTES), '+set', 'maxclients', '16',
      '+set', 'qw_bot_quota', String(roll.bots), '+set', 'qw_bot_quota_mode', '0', '+set', 'qw_bot_skill', String(roll.skill),
      '+set', 'qw_bot_mapcycle', '1', '+set', 'qw_bot_nav_autogen', '1',
      '+setinfo', 'spectator', '1', '+set', 'cl_autotrack', 'auto',
      '+map', roll.maps[0],
    ];
    return this.start({ game: roll.game, maps: roll.maps, args, saver: true, extraFiles: { [`${gamedir}/mapcycle.txt`]: roll.maps.join('\n') + '\n' } });
  }

  /** The engine's log: each new level gets its caption. */
  line(t) {
    if (this.stopped || !t.startsWith('[sq] levelstart') || !this.roll) return;
    this.at = (this.at + 1) % this.roll.maps.length;
    this.caption(this.roll.maps[this.at]);
    // the camera: FTE's auto camera follows the best player (it needs player ids: QuakeWorld game
    // code, sv_progs qwprogs). Reset it to auto in case anything changed it (never "press Fire":
    // pressed while it locks on, that switches it to the manual camera)
    clearTimeout(this.camTimer);
    this.camTimer = setTimeout(() => { if (!this.stopped) this.app.engine?.command('autotrack'); }, 2000);
  }

  caption(map) {
    const t = this.app.theme;
    if (!t) return;
    const title = this.app.index.maps.find((m) => m.map === map)?.title || '';
    const mode = this.roll.game === 'tf' ? 'Team Fortress' : 'Deathmatch';
    let el = document.getElementById('saverinfo');
    if (!el) {
      el = document.createElement('div');
      el.id = 'saverinfo';
      document.body.appendChild(el);
    }
    const scale = Math.max(1, Math.round((this.app.menu.scale || 2) * 0.6));
    el.replaceChildren(...[title ? `${map}: ${title}` : map, `${mode} - bots`].map((s, i) => {
      const c = clone(t.smallText(s, { color: i ? 'gray' : 'white' }), scale);
      c.style.display = 'block';
      return c;
    }));
    el.dataset.text = `${map} | ${mode}`;     // (tests)
    el.classList.add('show');
    clearTimeout(this.captionTimer);
    this.captionTimer = setTimeout(() => el.classList.remove('show'), SAVER_CAPTION_MS);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.captionTimer);
    clearTimeout(this.camTimer);
    document.getElementById('saverinfo')?.classList.remove('show');
    document.getElementById('game')?.removeEventListener('pointerdown', this.onTap);
  }
}
