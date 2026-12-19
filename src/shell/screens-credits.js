// Main menu > Credits: one scrolling page per part of the game, as ShareDoom's. The long lists come
// from the credits each part ships with (src/shell/credits-data.js, made by tools/gen_credits.mjs);
// the maps and skins from content/index.json (content/sources.json, each map's author from its
// original release). Where the rest comes from:
//   ShareQuake   README.md "Credits and licenses"; engine/UPSTREAM.md (fteqw-sv, its bots);
//                src/content/lha.js (the LHA decoder); tools/build_engine.sh (Emscripten, its zlib
//                port); client/, mobile/, server/package.json (Electron, Capacitor, Cloudflare Workers)
//   LibreQuake   full.zip docs/misc-docs/LibreProgsDeluxe.md and pop.lmp.md (its game code)
// Text is plain ASCII: the menu font is Quake's CONCHARS.

import {
  QUAKE_TEAM, QUAKE_THANKS, FTE_DEVELOPERS, FTE_CONTRIBUTORS, LQ_CONTRIBUTORS, LQ_MAPPERS, LQ_FREEDOOM,
  TF_CREDITS, PRODIGY_CREDITS,
} from './credits-data.js';
import { VERSION } from '../version.js';

const page = (title, items) => ({ title, page: true, items });
const H = (label) => ({ type: 'heading', label });
const P = (text, color) => ({ type: 'para', text, center: true, ...(color ? { color } : {}) });
const GAP = { type: 'gap' };
const RULE = { type: 'rule' };
/** "Name - what they did", or just the name. */
const who = ([name, did]) => P(did ? `${name} - ${did}` : name);

const known = (author) => !!author && author.toLowerCase() !== 'unknown';
const byAuthor = (title, author) => (known(author) ? `${title}  by ${author}` : `${title}  (author unknown)`);
/** A curated map's line: its title and authors, and who published it when the author is unknown. */
const mapLine = (m) => byAuthor(m.title, m.author) + (/uploaded to GameBanana by Vio/.test(m.license || '') ? ", uploaded to GameBanana by Vio" : '');

export function creditsScreens(app, go) {
  const index = app.index;

  const sharequake = () => page('ShareQuake', [
    P('Made by Vio.', 'gold'),
    P(VERSION === 'dev' ? 'Development copy.' : `Version ${VERSION}.`),
    RULE,
    H('Engine'),
    P('FTEQW by Spike and the FTE team, from the Quake source code by id Software.'),
    H('FTEQW developers'),
    ...FTE_DEVELOPERS.map(who),
    H('FTEQW contributors'),
    ...FTE_CONTRIBUTORS.map(who),
    H('Bots'),
    P('From fteqw-sv by Vio.'),
    H('Menus, touch controls, rooms, apps'),
    P('From ShareDoom by Vio. Touch controls after Doom Classic for iOS by id Software.'),
    H('Shareware unpacking'),
    P("LHA decoder after Haruhiko Okumura's ar002, as in LHa."),
    H('Built with'),
    P('Emscripten and WebAssembly. zlib by Jean-loup Gailly and Mark Adler.'),
    P('Desktop app: Electron. Android app: Capacitor. Online rooms: Cloudflare Workers.'),
  ]);

  const quake = () => page('Quake Shareware', [
    P('Quake (c) 1996 id Software.', 'gold'),
    P('The shareware episode, shared unmodified.'),
    RULE,
    // the credits on the shareware's own quit screen (end1.bin)
    ...QUAKE_TEAM.flatMap(([role, names]) => [H(role), P(names)]),
    H('Thanks'),
    P(QUAKE_THANKS),
  ]);

  const librequake = () => page('LibreQuake', [
    P('LibreQuake by its contributors.', 'gold'),
    P('Art, sound and maps BSD-3; game code GPL-2.'),
    P('github.com/lavenderdotpet/LibreQuake'),
    RULE,
    H('Contributors'),
    ...LQ_CONTRIBUTORS.map(who),
    H('Game code'),
    P('LibreProgsDeluxe, based on quakec-v1-01-clean: the Quake 1.01 GPL game code with fixes.'),
    P("pop.lmp made with MissLavender's pop.lmp generator."),
    RULE,
    H('Freedoom contributors'),
    P('LibreQuake includes art from Freedoom, whose credits list:'),
    GAP,
    ...LQ_FREEDOOM.map((n) => P(n)),
  ]);

  const teamFortress = () => page('Team Fortress', [
    P('Team Fortress by TeamFortress Software.', 'gold'),
    P('2.8 client data, 2.9 QuakeWorld game code.'),
    RULE,
    // the Credits section of TF 2.8's README.TXT: intros in gold, then the people they introduce
    ...TF_CREDITS.flatMap(([kind, text]) => (kind === 'h' ? [GAP, P(text, 'gold')] : kind === 'p' ? [GAP, P(text)] : [P(text)])),
  ]);

  const maps = () => page('Maps', [
    ...(index.packages.prodigy_se ? [
      H('Prodigy Special Edition'),
      P(`By ${PRODIGY_CREDITS.creator}.`),
      P('Additional credits:'),
      ...PRODIGY_CREDITS.additional.map((t) => P(t)),
      P('From Quaddicted.'),
    ] : []),
    // the Mods tab's curated mods (screens-mods.js): who made them, on what terms, from where
    ...(index.mods || []).filter((m) => !m.package).flatMap((m) => [
      H(m.title + (m.version ? ` ${m.version}` : '')),
      P(`By ${m.author}${m.year ? `, ${m.year}` : ''}.`),
      ...(m.license ? [P(m.license, 'gray')] : []),
    ]),
    H('Deathmatch'),
    ...index.maps.filter((m) => m.set === 'dm').map((m) => P(mapLine(m))),
    H('Team Fortress'),
    ...index.maps.filter((m) => m.set === 'tf').map((m) => P(mapLine(m))),
    H('LibreQuake'),
    P(`LibreQuake's maps are by its contributors; its credits name as mappers: ${LQ_MAPPERS.join(', ')}.`),
    RULE,
    P('From the QuakeWorld map database (maps.quakeworld.nu), Quaddicted, idgames2, FortressOne, GameBanana and GitHub. The Mods tab\'s Available list is Quaddicted\'s database.'),
  ]);

  const skins = () => {
    const tf = TF_CREDITS.findIndex(([, t]) => /skins for 90% of the classes/i.test(t));
    const tron = (index.skins || []).find((s) => s.id === 'tron');
    return page('Skins', [
      H('Team Fortress classes'),
      P('From Team Fortress 2.8 by TeamFortress Software.'),
      ...(tf >= 0 ? [P(TF_CREDITS[tf][1]), P(TF_CREDITS[tf + 1][1])] : []),
      ...(tron ? [
        H('TRON skins'),
        P(`${tron.title} by ${tron.author}. ${tron.license.replace(/\s*\(.*\)$/, '')}.`),
        P(tron.pcx.map((f) => f.replace(/\.pcx$/i, '')).join(', ')),
        P('From GameBanana.'),
      ] : []),
    ]);
  };

  return {
    credits: () => ({
      title: 'Credits',
      items: [
        { type: 'action', label: 'ShareQuake', run: () => go(sharequake()) },
        { type: 'action', label: 'Quake Shareware', run: () => go(quake()) },
        { type: 'action', label: 'LibreQuake', run: () => go(librequake()) },
        { type: 'action', label: 'Team Fortress', run: () => go(teamFortress()) },
        { type: 'action', label: 'Maps', run: () => go(maps()) },
        { type: 'action', label: 'Skins', run: () => go(skins()) },
      ],
    }),
  };
}
