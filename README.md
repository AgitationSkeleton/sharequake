<p align="center">
  <img src="docs/media/sharequake-title@2x.png" alt="ShareQuake" width="624">
</p>

<p align="center">Quake in the browser, for one to four players on a screen and up to sixteen online.</p>

<p align="center"><a href="https://quake.viosarcade.xyz"><b>Play at quake.viosarcade.xyz</b></a> · <a href="../../releases/latest">Downloads</a></p>

ShareQuake runs FTEQW as WebAssembly, with server-side bots from
[fteqw-sv](https://github.com/AgitationSkeleton/fteqw-sv), and simple Quake-styled menus around it.
It looks like vanilla Quake, with Quakespasm's smoothing. It has splitscreen for up to 4 players,
online rooms with join codes, bots in deathmatch and Team Fortress, and online high scores. It
installs on PC and Android and plays offline.

It is the Quake sibling of [ShareDoom](https://github.com/AgitationSkeleton/sharedoom).

![LibreQuake, E3M1](docs/media/play-librequake.png)

## Play

- **Single player:** the Quake shareware (Episode 1) and LibreQuake's episodes. Dario Casali's
  Prodigy Special Edition is under Singleplayer > Maps.
- **Shareware look:** LibreQuake is drawn with the shareware's art (and its pickup boxes) by
  default; turn that off in Options > Shareware look for LibreQuake's own. The menus follow it:
  they are drawn from the game's own font, pictures and sounds.
- **Skirmish:** deathmatch, team deathmatch or Team Fortress against up to 15 bots, at 4 skill
  levels, on the shareware's, LibreQuake's or the curated maps, with a frag (or score) and time
  limit, weapons stay, autohop, Quad drop and Allow exit options. The maps loop, carrying on from
  the one you chose.
- **Saves:** Load Game is under Singleplayer; Save Game is in the pause menu. F6 / F9 quick save
  and load. Each mod keeps its own saved games, loaded from its page under Mods.
- **Screensaver:** from the main menu, bots play deathmatch or Team Fortress, watched from a
  spectator's camera that follows the action. A caption names each map.
- **Music:** LibreQuake's soundtrack, also in the shareware (Options > Sound), and LibreQuake's
  level music at random on maps with none of their own.

<p>
  <img src="docs/media/menu-main.png" width="49%" alt="Main menu">
  <img src="docs/media/menu-singleplayer.png" width="49%" alt="Singleplayer">
</p>
<p>
  <img src="docs/media/deathmatch-bots.png" width="49%" alt="Bots in deathmatch on a LibreQuake map, from the screensaver's camera">
  <img src="docs/media/options-skin.png" width="49%" alt="Options: the player's skin">
</p>

### Maps

- **Deathmatch:** LibreQuake's lqdm maps; Dario Casali's dcdm3 and dcdm5; Aardappel's DM4-ish,
  E1M2-ish and Q3DM6-ish; id's Acrophobia (dm7) and The Edge; The Longest Yard; ztn's Blood Run,
  The Steeler, Painkiller and The Vomitorium; Preacher's Aerowalk; Campgrounds; Wiseau.
- **Team Fortress:** 2fort5r, 4f4, BaM, Cross the Border, The Canal Zone, The Hunted
  President, The Well, and Xpress 2 and 3.

Maps and packages are downloaded from their original sources, each pinned by checksum
(`content/sources.json`), and kept for offline play. Maps download as the game reaches them;
Singleplayer > LibreQuake > Download all fetches the rest at once, for playing offline.
Prodigy SE is passed through from Quaddicted on request and never stored on the site.

### Mods

Main menu > Mods works like ShareDoom's workshop:

- **Curated:** Arcane Dimensions, DM4 Jam, Prodigy SE and Block-Quake, fetched from their
  original archives as you play (a level when you reach it) and kept for offline play.
- **Available:** Quaddicted's database, to browse and subscribe to.
- **Subscribed:** the mods you keep, downloaded whole for offline play.

## Team Fortress

Team Fortress 2.9 (the 2.8 client with the 2.9 QuakeWorld progs): its nine classes, against bots
or online, on the Team Fortress maps above. It can also be played on the deathmatch maps, or as
co-op on Quake's and LibreQuake's maps. Its own commands (special skill, reload, grenades,
detpacks, feign death and the rest) have their own key bindings, by default on Team Fortress
Classic's keys.

![Team Fortress on 2fort5r, from the screensaver](docs/media/team-fortress.png)

## High Scores

Main menu > High Scores lists finished levels (time, kills, secrets, skill) and deathmatch
results (frags, deaths, wins), weekly or all time, per game, with a search.

Scores come from single-player games and deathmatch under your player name. Splitscreen,
co-op, team games and games with cheats don't count.

## Multiplayer

- **Online rooms:** host a game and share its 6-character code. Rooms can be public,
  password-protected or invite-only, with up to 16 players and bots. The room has chat and the
  game's rules; players can join a game already running, and the host can start when everyone is ready or
  whenever they choose. Find game lists the public rooms.
  Games run on the host's browser; the room server only connects players.
- **Modes:** deathmatch, team deathmatch, Team Fortress and co-op.
- **Splitscreen:** 2 to 4 players on one screen, versus (deathmatch or Team Fortress, with bots)
  or co-op. Each player picks keyboard and mouse, a gamepad or, on a touch screen, Touch: a set
  of touch controls on their own part of the screen. Two players on one phone or tablet can sit
  Facing each other (player 2's view and controls turned round, as ePSXe for Android had) or
  play the Same way, or hold the phone upright with a player at each end (Orientation: Portrait).
- **Skins:** the nine Team Fortress class skins and Vio's TRON skins, each shown beside its
  name in Options.

<p>
  <img src="docs/media/lobby.png" width="49%" alt="An online room">
  <img src="docs/media/splitscreen-4p.png" width="49%" alt="4-player splitscreen">
</p>
<p>
  <img src="docs/media/menu-splitscreen.png" width="49%" alt="Splitscreen setup">
</p>

## Look

- **CRT filter:** scanlines, curvature, aperture or slot mask, and glow, in one WebGL pass over
  the whole picture (splitscreen too). Options > Video > CRT filter.
- **Video:** field of view, brightness, classic or smooth textures, screen size, a crosshair
  (20 styles, colour, opacity, size), the held weapon's field of view, position and size, and
  the damage flash.

<p>
  <img src="docs/media/crt.png" width="49%" alt="CRT filter">
  <img src="docs/media/menu-video-crt.png" width="49%" alt="Video options">
</p>

## Install

- **Web:** your browser's Install / Add to Home Screen. On iPhone and iPad: Safari, Share,
  Add to Home Screen. Once installed it plays offline.
- **Windows, macOS, Linux:** the desktop app from the [releases page](../../releases/latest).
  The Windows installer and the AppImage update themselves.
  On Linux, in a Wayland session the app runs on XWayland, where mouse look works (it restarts
  itself with `--ozone-platform=x11`); `SHAREQUAKE_WAYLAND=1` keeps native Wayland. If the mouse still
  escapes the window, run it in gamescope: `gamescope -f --force-grab-cursor -- ./ShareQuake-*.AppImage`.
- **Android:** the APK from the releases page.
- **Windows XP, Vista, 7 and 8:** the Windows XP edition from the releases page, which runs
  ShareQuake in [Supermium](https://github.com/win32ss/supermium) (a separate download; its README explains).

<p>
  <img src="docs/media/play-phone.png" width="49%" alt="Touch controls on a phone">
  <img src="docs/media/menu-main-phone.png" width="49%" alt="Main menu on a phone">
</p>

## Controls

All bindings can be changed in Options > Controls (Quake keys, Team Fortress keys, Gamepad,
Touch controls).

- **Keyboard and mouse:** WASD to move, mouse to look, left click or Ctrl to fire, Space or
  right click to jump, C to swim down, Shift to run, 1-8 or Q/E or the wheel for weapons,
  Tab for scores, T to chat, F6 / F9 to quick save and load, Esc for the menu.
- **Touch:** ShareDoom's touch controls (the schemes from Doom Classic for iOS) with a Jump
  button; dual thumbpad by default. The layout can be edited, and tilt can move or turn.
  A fourth, Modern (ShareDoom's own), plays like today's mobile shooters: a move stick where
  the left thumb lands, swipe to look on the right, fire that looks while dragged, jump and
  next-weapon buttons. Every scheme looks up and down (the turn stick's up and down, a swipe, Fire
  dragged). In Team Fortress, touch has the team and class pickers, the Spy's disguises, the
  Engineer's build menu and a button for each class's actions, each of which can be hidden,
  resized and moved.
- **Gamepad:** sticks move and look, RT fires, A or LT jumps, B swims down, LB/X and RB/Y change
  weapon, Back shows scores, Start opens the menu. The Android app takes Bluetooth and USB pads,
  and a keyboard and mouse plugged in.

## Building

You need [emsdk](https://emscripten.org/docs/getting_started/downloads.html) 7.0.3 (as in CI)
and Python 3.13 or later.

```
EMSDK=/path/to/emsdk sh tools/build_engine.sh rel   # dist/engine/sharequake.{js,wasm}
python tools/fetch_content.py --seed ""            # build/site/content: the packages and maps
python tools/devserver.py                           # http://localhost:8792, no caching
python tools/build_site.py                          # build/site/: what Pages and the apps ship
```

- **Desktop app** (Electron): `client/`, see [client/README.md](client/README.md).
- **Android app** (Capacitor): `mobile/`, see [mobile/README.md](mobile/README.md).
- **Room server** (Cloudflare Worker): `server/`, see [server/README.md](server/README.md).
- **Releases:** pushing a `v*` tag builds every app and publishes a release
  (`.github/workflows/app.yml`).
- **Tests:** headless browser checks in `tools/verify/` (Playwright); `server/test/run.mjs`.

This repository carries the history of [fte-team/fteqw](https://github.com/fte-team/fteqw) (by
way of fteqw-sv), with its own layout: the engine is under `engine/` ([fteqw-sv](https://github.com/AgitationSkeleton/fteqw-sv),
FTEQW with bots), with ShareQuake's changes marked `[sharequake]`; the web shell is under `src/`.

## Credits and licenses

ShareQuake is made by Vio and licensed under the GNU GPL version 3. The engine is GPL version 2
or later. The in-game Credits list everyone in full.

- **FTEQW** by Spike and the FTE team; **Quake** source code by id Software.
- **Bots** from fteqw-sv by Vio.
- **Quake shareware** © id Software, downloaded unmodified from its archive.
- **LibreQuake** by its contributors (BSD-3; game code GPL-2). The app icon is its status-bar face.
- **Team Fortress** by TeamFortress Software.
- **Prodigy Special Edition**, dcdm3 and dcdm5 by Dario Casali.
- **Maps** by their authors, credited in the game where they are chosen and in
  `content/sources.json`.
- **TRON skins** and **Wiseau** via Vio's GameBanana.
- **Menus, touch controls, CRT filter, online rooms and apps** from ShareDoom by Vio. Touch
  controls after Doom Classic for iOS by id Software.
