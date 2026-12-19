# ShareQuake assets: inventory and licences

Local reference copies live outside the repository and are never committed.
What ships, and from where, is pinned in [../content/sources.json](../content/sources.json); how
it is used is in the [README](../README.md).

## data\q1

| Folder | What | Size | Licence | Use |
|---|---|---|---|---|
| `shareware\` | Quake 1.06 shareware: `quake106.zip`, the installed `ID1\PAK0.PAK` (339 files: e1m1–e1m8, start, models, sounds, `progs.dat`, demos), DOS exe and docs | pak 17.8 MB, zip 8.7 MB | id shareware licence: free, unmodified, whole archive only, no commercial use | Shareware set; the overlay for LibreQuake and QTest, built in the browser |
| `librequake\full\id1\` | LibreQuake: `pak0.pak` (start, lq_e0m1–lq_e1m8, base assets, `progs.dat`, `qwprogs.dat`), `pak1.pak` (lq_e2–e4, lq_end), `maps\lqdm1–13` (+7 `.lit`), `music\track02–11.ogg`, configs for FTE and Ironwail | 195 MB paks, 23 MB lqdm, 28 MB music | BSD-3 (models, textures, sounds, maps); GPL-2 (QuakeC, `progs.dat`, `qwprogs.dat`, `pop.lmp`) | Base set; repacked into a base pack plus per-map files |
| `qtest\` | QTest 1 (24 Feb 1996): `qtest1.zip`, `ID1.PAK` (144 files: test1–test3, BSP v23, MDL v3, progs v3) | pak 7.4 MB, zip 4.1 MB | id QTest licence: free electronic distribution, compressed, `LICENSE.TXT` alongside, no modification | QTest set; served as the original zip |
| `team fortress\` | TF 2.8 (`tf28.zip`: `FORTRESS\PAK0.PAK` with the nine class skins, progs, docs) and TF 2.9 QW (`tf29qw.zip`: `qwprogs.dat`) | 4.0 + 0.6 MB | TeamFortress Software: free electronic distribution with README unmodified and archive complete; no compilation CDs; no commercial servers | TF mode; the nine skins |
| `registered\` | Registered Quake `Id1` PAK0/PAK1, `hipnotic`, `rogue` | — | Commercial | **Never shipped.** A player's own copies only, through a future import |
| `q2\`, `q3\` | Empty | | | |

Notes:
- The shareware and LibreQuake share 329 asset paths; QTest and the shareware share 41.
- LibreQuake has no maps named e1m*, so the shareware's maps never collide with it.

## data\q1_maps

25 files, 24 maps (`q1_q3dm17.bsp` = `q1dm17.bsp`). Per-map author, year, original archive,
fetch URL, SHA-1 and readme terms are in `sources.json`.

- **qw\ (DM):** campgrounds, dcdm3, dcdm5, dm4ish, dm7, e1m2ish, p_se_3, q1dm17, q1edge,
  q3dm6ish, wiseau, ztndm3, ztndm4, ztndm5, ztndm6; aerowalk (fetched at runtime from
  maps.quakeworld.nu, as the others above)
- **fortress\ (TF):** 2fort5r, 4f4, bam4, border1 (+ `sound/items/yh.wav`), canalzon, hunted,
  well6, xpress2, xpress3

What ships differs from these local copies in three places:
- **Public releases instead of the local copies:** e1m2ish, bam4 and well6.
- **campgrounds and wiseau:** from the user's public REDchanit FastDL repo, credited to "Unknown".
- **p_se_3:** comes in as part of the whole Prodigy SE episode (start, p_se_1–4, p_se_3b,
  p_se_xxx).

Readme terms vary:
- **Free distribution:** Aardappel's maps.
- **Internet/BBS only, or no modification:** Casali, McWhorter, Soder, ztn, Bladez.
- **No terms stated:** most TF maps.
- **No readme terms:** dm7 (Acrophobia), which id released on its FTP site.
- **Prodigy SE:** "You can play Quake with it. You can't do anything else with it" (never stored by us).

Maps are fetched from their original databases where possible.

## Skins

- **Team Fortress classes (9):** `tf_scout`, `tf_snipe`, `tf_sold`, `tf_demo`, `tf_medic`,
  `tf_hwguy`, `tf_pyro`, `tf_spy` and `tf_eng`, all `.pcx` in `tf28.zip`'s `fortress/pak0.pak`.
  Credited in the TF README mostly to Peter and Nick Wilson.
- **TRON Skins for QuakeWorld (7)** by Vio: ARES, CLU, GRNPROGRAM, PROGRAM, PURPLETRON, RINZLER
  and TRON. GameBanana mod 631103 under CC BY-NC-ND 4.0. GRNPROGRAM uses its own palette; all use
  the fullbright range.

## sources\ (engine and reference code, zips)

| Zip | What | Licence | Role |
|---|---|---|---|
| `agitationskeleton fteqw-sv-master with bots.zip` | FTEQW plus NextBot-style server bots (DM, TF 2.8/2.9, FortressOne), web target intact | GPL-2+ | **Engine base** |
| `fteqw-master.zip` | Upstream FTEQW | GPL-2+ | Reference for upstream changes |
| `ironwail`, `Quakespasm-qsrebase`, `vkQuake` | NetQuake engines | GPL-2 | Reference only |
| `quakejs-master`, `quakejs-rootless-master`, `WebQuake-master`, `netquake.io-master` | Earlier browser Quakes | Various | Reference only (packaging ideas) |
| `Quake-master`, `Quake1-master` | id's Quake / QuakeWorld source | GPL-2 | Reference (QW progs source) |
| `quake-mod-frikbot-waypoints-master`, `quake-mod-scarlet-master` | QuakeC bot mods | Check if ever used | Not needed (native bots) |
| `LibreQuake-main.zip` | LibreQuake source tree | BSD-3 / GPL-2 | Rebuilding progs if needed |
| `OpenArena-legacy`, `Quake-2-master`, `Quake-III-Arena-master` | Other games | GPL-2 | Out of scope |

## Rules

- No game data, maps or skins in git; `.gitignore` covers paks, BSPs, zips and audio.
- Shareware, QTest and TF are served only as their original, unmodified archives. Overlays and
  extraction happen in the browser.
- LibreQuake may be repacked; keep its licence files with it.
- Curated maps are fetched from their original sources and pinned by SHA-1.
- Secrets (webhooks, admin tokens, keystores) stay outside the repo, as in ShareDoom.
