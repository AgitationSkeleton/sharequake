// Generate src/shell/credits-data.js (the Credits pages' lists) from the credits that ship with
// each part of the game, as ShareDoom's tools/gen_credits.py does from Freedoom's CREDITS file.
// Names, nicknames and what they did only: e-mail and web addresses are left out.
//
//   node tools/gen_credits.mjs
//
// Run after tools/fetch_content.py (it reads the pinned archives from build/content-cache/, found by
// their sha1 in content/sources.json). Sources:
//   QUAKE_TEAM, QUAKE_THANKS  quake106.zip -> resource.1 -> ID1/PAK0.PAK -> end1.bin (the text
//                             screen shown on quitting the shareware) and README.TXT's first paragraph
//   FTE_DEVELOPERS/_CONTRIBUTORS  engine/documentation/Credits.md (FTEQW's own credits)
//   LQ_CONTRIBUTORS, LQ_MAPPERS   LibreQuake full.zip -> full/id1/docs/CREDITS
//   LQ_FREEDOOM               full.zip -> full/id1/docs/freedoom-docs/CREDITS (Freedoom art LibreQuake uses)
//   TF_CREDITS                tf28.zip -> FORTRESS/README.TXT, its "Credits" section (tf29qw's
//                             README.TXT has the same section, 2.8 -> 2.9)
//   PRODIGY_CREDITS           prodigy_se.zip -> P_se.txt.txt ("Creator", "Additional Credits to")
// The Quake menu font (CONCHARS) is ASCII only: accents are folded away (Keränen -> Keranen).

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { zipEntries, zipRead } = await import(pathToFileURL(path.join(ROOT, 'src/content/zip.js')));
const { lhaEntries, lhaRead } = await import(pathToFileURL(path.join(ROOT, 'src/content/lha.js')));

const sources = JSON.parse(readFileSync(path.join(ROOT, 'content/sources.json'), 'utf8'));
const pkg = (id) => sources.packages.find((p) => p.id === id);
const latin1 = new TextDecoder('latin1'), utf8 = new TextDecoder('utf-8');

/** A cached archive's bytes, by its package id. */
function archive(id) {
  const b = readFileSync(path.join(ROOT, 'build/content-cache', pkg(id).sha1));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
async function member(buf, name) {
  const e = zipEntries(buf).get(name.toLowerCase());
  if (!e) throw new Error(`${name} not in archive`);
  return zipRead(buf, e);
}
/** Plain ASCII for CONCHARS. */
const ascii = (s) => s.replace(/\s+/g, ' ').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
/** "Name (Nick)" as ShareDoom shows Freedoom's people. */
const person = (name, nick) => ascii(name && nick && nick.toLowerCase() !== name.toLowerCase() ? `${name} (${nick})` : name || nick || '');

/** Blocks of "X: value" lines (Freedoom's and LibreQuake's CREDITS format). */
function fieldBlocks(text) {
  return text.replace(/\r/g, '').split(/\n\s*\n/).map((block) => {
    const f = {};
    for (const line of block.split('\n')) {
      const m = /^([A-Z]): ?(.*)$/.exec(line);
      if (m && !(m[1] in f)) f[m[1]] = m[2].trim();
    }
    return f;
  });
}

// ---- Quake: id's own credits, from the shareware's end screen ----
const swZip = archive('q1sw');
const res = await member(swZip, 'resource.1');
const lha = lhaEntries(res);
const pak = lhaRead(res, lha.get('id1/pak0.pak'));
const pv = new DataView(pak.buffer, pak.byteOffset, pak.byteLength);
let end1 = null;
for (let i = 0, dir = pv.getInt32(4, true), n = pv.getInt32(8, true) / 64; i < n; i++) {
  const o = dir + i * 64;
  if (latin1.decode(pak.subarray(o, o + 56)).split('\0')[0] === 'end1.bin') end1 = pak.subarray(pv.getInt32(o + 56, true), pv.getInt32(o + 56, true) + pv.getInt32(o + 60, true));
}
if (!end1) throw new Error('end1.bin not in the shareware pak');
// an 80x25 text screen: character, attribute
const rows = [];
for (let r = 0; r < 25; r++) {
  let s = '';
  for (let c = 0; c < 80; c++) { const ch = end1[(r * 80 + c) * 2]; s += ch >= 32 && ch < 127 ? String.fromCharCode(ch) : ' '; }
  rows.push(s.trim());
}
const QUAKE_TEAM = [];
const first = rows.findIndex((r) => r.startsWith('Programming:'));
const last = rows.findIndex((r) => r.startsWith('Sound Effects:'));
if (first < 0 || last < first) throw new Error('end1.bin: credits rows not found');
for (const row of rows.slice(first, last + 1)) {
  for (const part of row.split(/\s{3,}/)) {
    const m = /^([^:]+):\s*(.+)$/.exec(part);
    if (m) QUAKE_TEAM.push([m[1].trim(), ascii(m[2])]);
  }
}
const readme = latin1.decode(lhaRead(res, lha.get('readme.txt'))).replace(/\r/g, '');
const QUAKE_THANKS = ascii(readme.split('\n\n').find((p) => p.startsWith('This file details')) || '')
  .replace(/^This file details[^.]*\.\s*/, '');
if (!/Trent Reznor/.test(QUAKE_THANKS)) throw new Error('README.TXT: thanks paragraph not found');

// ---- FTEQW ----
const fteMd = readFileSync(path.join(ROOT, 'engine/documentation/Credits.md'), 'utf8').replace(/\r/g, '');
const fteSection = (title) => {
  const body = fteMd.split(/^### /m).find((s) => s.startsWith(title)) || '';
  return [...body.matchAll(/^- \*\*\[?([^\]*]+)\]?(?:\([^)]*\))?\*\*(?:\s*-\s*(.*))?$/gm)].map((m) => [ascii(m[1]), ascii(m[2] || '')]);
};
const FTE_DEVELOPERS = fteSection('Developers'), FTE_CONTRIBUTORS = fteSection('Contributors');

// ---- LibreQuake ----
const lqZip = archive('librequake');
const lqCredits = utf8.decode(await member(lqZip, 'full/id1/docs/CREDITS'));
const LQ_CONTRIBUTORS = [], LQ_MAPPERS = [];
for (const f of fieldBlocks(lqCredits)) {
  if (f.N === 'RealName' || !(f.N || f.S) || !f.C) continue;     // the template, the heading
  const who = person(f.N, f.S);
  LQ_CONTRIBUTORS.push([who, ascii(f.C)]);
  if (/\bmaps\b/i.test(f.C)) LQ_MAPPERS.push(f.S ? ascii(f.S) : who);
}
const fdCredits = utf8.decode(await member(lqZip, 'full/id1/docs/freedoom-docs/CREDITS'));
const LQ_FREEDOOM = [];
for (const f of fieldBlocks(fdCredits)) {
  const who = person(f.N, f.S);
  if (who && !LQ_FREEDOOM.includes(who)) LQ_FREEDOOM.push(who);
}

// ---- Team Fortress: the README's Credits section, as blocks ----
const tfReadme = latin1.decode(await member(archive('tf28'), 'FORTRESS/README.TXT')).replace(/\r/g, '');
const tfLines = tfReadme.split('\n');
const ci = tfLines.findIndex((l) => l.trim() === 'Credits');
const tfBody = [];
for (let i = ci + 2; i < tfLines.length && !/^=-{10,}/.test(tfLines[i]); i++) tfBody.push(tfLines[i]);
// paragraphs: unindented lines are text (an intro ending in ':' heads the indented lines after it);
// indented lines are entries, a deeper-indented line continues the entry above it
const noMail = (s) => s.replace(/\s*\((?:[^)]*@[^)]*|email\?)\)/g, '');
const TF_CREDITS = [];
for (const para of tfBody.join('\n').split(/\n\s*\n/)) {
  let text = '', entries = [], indent = -1;
  for (const raw of para.split('\n')) {
    if (!raw.trim()) continue;
    const ind = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    const line = ascii(noMail(raw).replace(/\s*\t\s*/g, '  ').replace(/\s{2,}-\s*/, ' - '));
    if (ind === 0) text += (text ? ' ' : '') + line;
    else if (indent < 0 || ind <= indent) { entries.push(line); indent = ind; }
    else entries[entries.length - 1] += ' ' + line;
  }
  text = text.replace(/ ,/g, ',');
  if (text) TF_CREDITS.push([entries.length ? 'h' : 'p', text]);
  for (const e of entries) TF_CREDITS.push(['l', e]);
}

// ---- Prodigy SE ----
const pse = latin1.decode(await member(archive('prodigy_se'), 'P_se.txt.txt')).replace(/\r/g, '');
const PRODIGY_CREDITS = { creator: ascii(/^Creator\s*:\s*(.+)$/m.exec(pse)[1]), additional: [] };
{
  const lines = pse.split('\n');
  let i = lines.findIndex((l) => l.startsWith('Additional Credits to'));
  let cur = null;
  for (; i < lines.length && lines[i].trim(); i++) {
    const m = /^(?:Additional Credits to)?\s*:\s*(.+)$/.exec(lines[i]);
    if (m) { cur = ascii(m[1]); PRODIGY_CREDITS.additional.push(cur); } else PRODIGY_CREDITS.additional[PRODIGY_CREDITS.additional.length - 1] += ' ' + ascii(lines[i]);
  }
}

const data = { QUAKE_TEAM, QUAKE_THANKS, FTE_DEVELOPERS, FTE_CONTRIBUTORS, LQ_CONTRIBUTORS, LQ_MAPPERS, LQ_FREEDOOM, TF_CREDITS, PRODIGY_CREDITS };
let out = '// Generated by tools/gen_credits.mjs from the credits each part of the game ships with (see that\n'
  + '// file for where each list comes from). Do not edit.\n';
for (const [k, v] of Object.entries(data)) out += `export const ${k} = ${JSON.stringify(v, null, 0)};\n`;
writeFileSync(path.join(ROOT, 'src/shell/credits-data.js'), out.replace(/\],\[/g, '],\n  [').replace(/= \[\[/g, '= [\n  ['));
for (const [k, v] of Object.entries(data)) console.log(k, Array.isArray(v) ? v.length : typeof v === 'string' ? v.length + ' chars' : JSON.stringify(v));
