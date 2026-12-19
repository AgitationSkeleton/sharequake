// The room server against a local `wrangler dev`: rooms, the lobby, FTE's broker and the relay.
//   node test/run.mjs                      (starts wrangler dev on PORT, default 8811)
//   SERVER=http://127.0.0.1:8811 node test/run.mjs     use a server already running
//   WRANGLER_JS=path/to/wrangler/bin/wrangler.js       wrangler to use when not in node_modules

import { spawn } from 'node:child_process';
import http from 'node:http';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PORT || 8811);
const ORIGIN = 'http://127.0.0.1:8800';
let SERVER = process.env.SERVER;
let failures = 0;
const ok = (cond, what) => { if (!cond) failures++; console.log((cond ? 'ok   ' : 'FAIL ') + what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wrangler = null;
let out = '';
const serverLog = () => out;
const STATE = path.join(os.tmpdir(), `sq-wrangler-${process.pid}`);
// the owner's Discord log, caught here (DISCORD_WEBHOOK points at it; never the real one)
const HOOK_PORT = Number(process.env.HOOK_PORT || PORT + 100);
const hooks = [];
const hookServer = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { hooks.push(JSON.parse(b)); } catch { /* not ours */ } res.end(); }); });
await new Promise((r) => hookServer.listen(HOOK_PORT, '127.0.0.1', r));
if (!SERVER) {
  const local = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const js = existsSync(local) ? local : process.env.WRANGLER_JS;
  if (!js) { console.log('no wrangler: npm install, or set WRANGLER_JS'); process.exit(2); }
  wrangler = spawn(process.execPath, [js, 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', STATE, '--var', `DISCORD_WEBHOOK:http://127.0.0.1:${HOOK_PORT}/hook`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  wrangler.stdout.on('data', (d) => { out += d; });
  wrangler.stderr.on('data', (d) => { out += d; });
  SERVER = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(SERVER + '/health')).ok) break; } catch { /* starting */ }
    await sleep(500);
    if (i === 119) { console.log(out); process.exit(2); }
  }
}
const WS = SERVER.replace(/^http/, 'ws');

function open(url, protocol) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { protocols: protocol ? [protocol] : [], headers: { Origin: ORIGIN } });
    ws.binaryType = 'arraybuffer';
    ws.msgs = [];
    ws.onmessage = (e) => ws.msgs.push(typeof e.data === 'string' ? JSON.parse(e.data) : new Uint8Array(e.data));
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(e);
    ws.closed = new Promise((r) => { ws.onclose = (e) => r(e.code); });
  });
}
const until = async (f, ms = 3000) => { for (let t = 0; t < ms; t += 50) { const v = f(); if (v) return v; await sleep(50); } return null; };
const ofType = (ws, type) => ws.msgs.filter((m) => m.type === type);
const bin = (ws) => ws.msgs.filter((m) => m instanceof Uint8Array);

try {
  // ---- rooms ----
  const made = await (await fetch(SERVER + '/rooms', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test room' }) })).json();
  ok(/^[2-9A-HJ-NP-Z]{6}$/.test(made.code || ''), `room made (${made.code})`);
  const noOrigin = await fetch(SERVER + '/rooms', { method: 'POST' });
  ok(noOrigin.status === 403, 'rooms are made only from the game\'s pages');
  const a = await open(`${WS}/rooms/${made.code}`);
  a.send(JSON.stringify({ type: 'hello', name: 'Alpha', token: 't-a' }));
  const wa = await until(() => ofType(a, 'welcome')[0]);
  ok(wa && wa.room.host === wa.you, 'the first in is the host');
  const b = await open(`${WS}/rooms/${made.code}`);
  b.send(JSON.stringify({ type: 'hello', name: 'Alpha', token: 't-b' }));
  const wb = await until(() => ofType(b, 'welcome')[0]);
  ok(wb && wb.room.members.length === 2 && wb.room.members[1].name === 'Alpha-2', 'a second member, with a name of its own');
  a.send(JSON.stringify({ type: 'chat', text: 'hi <b>there</b>' }));
  const chat = await until(() => ofType(b, 'chat')[0]);
  ok(chat && chat.name === 'Alpha' && !chat.text.includes('<'), 'chat reaches the others, cleaned');
  // chat has a budget: five lines in five seconds; an 8 KB message is dropped
  for (let i = 0; i < 7; i++) a.send(JSON.stringify({ type: 'chat', text: `flood ${i}` }));
  a.send(JSON.stringify({ type: 'chat', text: 'x'.repeat(9000) }));
  await sleep(800);
  const flood = ofType(b, 'chat').filter((m) => /^flood /.test(m.text)).length;
  ok(flood === 4, `chat flood: the rest of five lines in five seconds pass, the others not (${flood} of 7 after one)`);
  ok(!ofType(b, 'chat').some((m) => m.text.length > 1000), 'a message over 8 KB is dropped');
  b.send(JSON.stringify({ type: 'settings', mode: 'tf' }));
  a.send(JSON.stringify({ type: 'settings', mode: 'team', game: 'curated', ep: 'dm', map: 'ztndm3', bots: 4, coopEp: 'e2', autohop: true, weaponsStay: false }));
  const set = await until(() => ofType(b, 'room').find((m) => m.room.settings.map === 'ztndm3'));
  ok(set && set.room.settings.mode === 'team' && set.room.settings.bots === 4 && set.room.settings.game === 'curated' && set.room.settings.ep === 'dm' && set.room.settings.coopEp === 'e2' && set.room.settings.autohop === true && set.room.settings.weaponsStay === false, 'only the host sets the game (game, episode, map, autohop, weapons stay)');
  await sleep(300);
  // Quad drop: off in a new room; the host turns it on; anything but true/false is ignored
  ok(wa.room.settings.quadDrop === false, 'a new room: Quad drop off');
  ok(wa.room.settings.allowExit === true, 'a new room: Allow exit on');
  ok(wa.room.settings.readyUp === true, 'a new room: Start: Everyone ready (unless made otherwise)');
  a.send(JSON.stringify({ type: 'settings', readyUp: false }));
  ok(await until(() => ofType(b, 'room').find((m) => m.room.settings.readyUp === false)), "the host makes Start the host's call: everyone sees it");
  a.send(JSON.stringify({ type: 'settings', readyUp: 'maybe' }));
  await sleep(200);
  a.send(JSON.stringify({ type: 'settings', readyUp: true }));
  ok(await until(() => ofType(b, 'room').find((m) => m.room.settings.readyUp === true)), 'and back (anything but true/false is ignored)');
  a.send(JSON.stringify({ type: 'settings', quadDrop: true }));
  ok(await until(() => ofType(b, 'room').find((m) => m.room.settings.quadDrop === true)), 'the host turns Quad drop on: everyone sees it');
  a.send(JSON.stringify({ type: 'settings', quadDrop: 'yes', bots: 5 }));
  const qd = await until(() => ofType(b, 'room').find((m) => m.room.settings.bots === 5));
  ok(qd && qd.room.settings.quadDrop === true, 'a bad Quad drop value is ignored');
  const list = await (await fetch(SERVER + '/lobbies')).json();
  ok(list.rooms.some((r) => r.code === made.code && r.players === 2 && r.game.map === 'ztndm3'), 'the master server lists the room');

  // ---- the lobby's player list: ready, a new name and colours from Options ----
  ok(wb.room.members[0].ready === true && wb.room.members[1].ready === false, 'the host is ready; the others not yet');
  b.send(JSON.stringify({ type: 'ready', ready: true }));
  ok(await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.ready)), 'a member says it is ready: everyone sees it');
  b.send(JSON.stringify({ type: 'profile', name: 'Bravo', top: 4, bottom: 13 }));
  const ren = await until(() => ofType(a, 'renamed')[0]);
  const prof = await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.name === 'Bravo'));
  ok(ren && ren.from === 'Alpha-2' && ren.name === 'Bravo' && prof && prof.room.members.find((x) => x.id === wb.you).top === 4, 'a new name and colours in the room: the player list follows');
  b.send(JSON.stringify({ type: 'profile', name: 'alpha', top: 99 }));
  const dup = await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.name === 'alpha-2'));
  ok(dup && dup.room.members.find((x) => x.id === wb.you).top === 4, 'a taken name gets a number; a bad colour is ignored');
  // the skin: the lobby draws it as the player's portrait; a bad one is ignored, '' is the game's own
  b.send(JSON.stringify({ type: 'profile', skin: 'purpletron' }));
  const sk = await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.skin === 'purpletron'));
  ok(sk && sk.room.members.find((x) => x.id === wa.you).skin === '', 'a skin from Options: everyone sees it; a member without one has the game\'s own (\'\')');
  b.send(JSON.stringify({ type: 'profile', skin: '../Evil Skin' }));
  b.send(JSON.stringify({ type: 'profile', skin: 'x'.repeat(33) }));
  b.send(JSON.stringify({ type: 'profile', top: 5 }));
  const badSkin = await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.top === 5));
  ok(badSkin && badSkin.room.members.find((x) => x.id === wb.you).skin === 'purpletron', 'a bad skin (not a skin id, too long) is ignored');
  b.send(JSON.stringify({ type: 'profile', skin: '' }));
  ok(await until(() => ofType(a, 'room').find((m) => m.room.members.find((x) => x.id === wb.you)?.skin === '' && m.room.members.find((x) => x.id === wb.you)?.top === 5)), 'back to the game\'s own skin');

  // ---- bots never fill a room: 15 bots and 16 people still get in ----
  const full = await (await fetch(SERVER + '/rooms', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bots room' }) })).json();
  const crowd = [];
  for (let i = 0; i < 16; i++) {
    const w = await open(`${WS}/rooms/${full.code}`);
    w.send(JSON.stringify({ type: 'hello', name: 'P' + i, token: 'tb-' + i }));
    await until(() => ofType(w, 'welcome')[0]);
    if (i === 0) w.send(JSON.stringify({ type: 'settings', bots: 15 }));
    crowd.push(w);
  }
  const last = crowd.at(-1);
  ok(ofType(last, 'welcome')[0]?.room.settings.bots === 15 && ofType(last, 'welcome')[0]?.room.members.length === 16, 'a room with 15 bots takes 16 people (bots hold no place in the room)');
  await sleep(300);
  const fl = (await (await fetch(SERVER + '/lobbies')).json()).rooms.find((r) => r.code === full.code);
  ok(fl && fl.players === 16 && fl.maxPlayers === 16 && fl.game.bots === 15, `Find game counts people only (${fl && fl.players}/${fl && fl.maxPlayers}, ${fl && fl.game.bots} bots)`);
  for (const w of crowd) w.close();

  // ---- a game: the broker and the relay ----
  a.send(JSON.stringify({ type: 'start' }));
  const sa = await until(() => ofType(a, 'start')[0]);
  const sb = await until(() => ofType(b, 'start')[0]);
  const said = (re) => until(() => hooks.find((h) => re.test(h.content)), 3000);
  if (wrangler) {
    ok(await said(/Room created:\*\* Test room by Alpha \(public\)/), 'the owner\'s log: the room made, by its first member');
    ok(await said(/Game started\*\* in Test room: 2 players \(Alpha, alpha\\-2\) \+ bots, Team DM, ztndm3/), 'the owner\'s log: the game started, with its players (their names now) and game' + (hooks.some((h) => /Game started/.test(h.content)) ? '' : ': ' + hooks.map((h) => h.content).join(' / ')));
    ok(hooks.every((h) => h.username === 'ShareQuake server' && h.allowed_mentions?.parse?.length === 0), 'the log pings no one');
  }
  ok(sa && sb && sa.resource === sb.resource && /^[A-Z0-9]{6}-[0-9a-f]{8}$/.test(sa.resource), `start: everyone gets the game (${sa?.resource})`);
  const bad = await open(`${WS}/FTE-Quake/${made.code}-00000000`, 'rtc_client');
  ok((await Promise.race([bad.closed, sleep(2000).then(() => 0)])) === 4000, 'a wrong game key reaches nothing');
  const host = await open(`${WS}/FTE-Quake/${sa.resource}`, 'rtc_host');
  const greet = await until(() => bin(host)[0]);
  ok(greet && greet[0] === 1 && new TextDecoder().decode(greet.subarray(3)).startsWith(sa.resource), 'the host engine is greeted with its resource');
  const host2 = await open(`${WS}/FTE-Quake/${sa.resource}`, 'rtc_host');
  ok((await until(() => bin(host2)[0]))?.[0] === 8, 'a second host for the game is refused (NAMEINUSE)');
  const cli = await open(`${WS}/FTE-Quake/${sa.resource}`, 'rtc_client');
  const npHost = await until(() => bin(host).find((f) => f[0] === 2));
  const npCli = await until(() => bin(cli).find((f) => f[0] === 2));
  ok(npHost && npCli && npCli[1] === 0xff && npCli[2] === 0xff, 'NEWPEER to both sides');
  const cl = npHost[1] | (npHost[2] << 8);
  cli.send(new Uint8Array([0x40, 0xff, 0xff, 1, 2, 3]));
  const toHost = await until(() => bin(host).find((f) => f[0] === 0x40));
  ok(toHost && (toHost[1] | (toHost[2] << 8)) === cl && toHost[3] === 1 && toHost.length === 6, 'a client\'s packet reaches the host, marked with its client number');
  host.send(new Uint8Array([0x40, cl & 0xff, cl >> 8, 9, 8]));
  const toCli = await until(() => bin(cli).find((f) => f[0] === 0x40));
  ok(toCli && toCli[1] === 0xff && toCli[3] === 9, 'the host\'s packet reaches that client');
  host.send(new Uint8Array([0x40, 77, 0, 5]));
  await sleep(300);
  ok(bin(cli).filter((f) => f[0] === 0x40).length === 1, 'packets for an unknown client go nowhere');

  // ---- the host leaves: the next member hosts, the game starts again ----
  const before = ofType(b, 'start').length;
  a.close();
  const hb = await until(() => ofType(b, 'host')[0]);
  ok(hb && hb.member === wb.you, 'the host left: the next member is the host');
  const restart = await until(() => ofType(b, 'start').length > before && ofType(b, 'start').at(-1));
  ok(restart && restart.restart && restart.resource !== sa.resource, 'the game starts again, with a new key, on the new host');
  ok((await Promise.race([cli.closed, sleep(3000).then(() => 0)])) !== 0, 'the old game\'s engines are disconnected');

  // ---- the pass-through ----
  const notListed = await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://example.com/x.zip'), { headers: { Origin: ORIGIN } });
  ok(notListed.status === 403, 'the pass-through takes only its listed sources');
  const noOrigin2 = await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://www.quaddicted.com/files/by-sha256/54/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/prodigy_se.zip'));
  ok(noOrigin2.status === 403, 'the pass-through serves only the game\'s pages');
  const fake = await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://www.quaddicted.com/files/by-sha256/00/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/prodigy_se.zip'), { headers: { Origin: ORIGIN } });
  ok(fake.status === 403, 'a Quaddicted address whose folder is not its sha256\'s is refused');
  const notZip = await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://www.quaddicted.com/files/by-sha256/54/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/x.exe'), { headers: { Origin: ORIGIN } });
  ok(notZip.status === 403, 'only zip archives pass through');
  // (one small ranged request to Quaddicted: the first 4 bytes of Prodigy SE's zip)
  const ranged = await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://www.quaddicted.com/files/by-sha256/54/549668ad72f070d8616913320623ec1d7fc5d7fb7fcf91fce88ea694ad22545b/prodigy_se.zip'), { headers: { Origin: ORIGIN, Range: 'bytes=0-3' } });
  const head = new Uint8Array(await ranged.arrayBuffer());
  ok(ranged.status === 206 && head.length === 4 && head[0] === 0x50 && head[1] === 0x4b, `a Range request passes through (${ranged.status}, ${head.length} bytes)`);
  // the pass-through's rate: past 120 requests a minute from one address, 429
  let lastStatus = 0;
  for (let i = 0; i < 125; i++) lastStatus = (await fetch(SERVER + '/fetch?url=' + encodeURIComponent('https://example.com/x.zip'), { headers: { Origin: ORIGIN } })).status;
  ok(lastStatus === 429, `the pass-through: too many requests from one address are refused (${lastStatus})`);
  b.close();

  // ---- High Scores ----
  const post = (path, body, origin = ORIGIN) => fetch(SERVER + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const t1 = await post('/scores/start', { game: 'shareware' });
  ok(t1.status === 200 && t1.j.token, 'a start token for a single-player level');
  await sleep(2100);
  const lv = await post('/scores', { kind: 'level', token: t1.j.token, name: 'Ranger', game: 'shareware', map: 'e1m1', skill: 1, time: 2.05, kills: 50, secrets: 100 });
  ok(lv.status === 200 && lv.j.ok, `a finished level is recorded (${JSON.stringify(lv.j)})`);
  const again = await post('/scores', { kind: 'level', token: t1.j.token, name: 'Ranger', game: 'shareware', map: 'e1m1', skill: 1, time: 2, kills: 50, secrets: 100 });
  ok(again.status === 403, 'a token is used once');
  const t2 = await post('/scores/start', { game: 'shareware' });
  const fast = await post('/scores', { kind: 'level', token: t2.j.token, name: 'Ranger', game: 'shareware', map: 'e1m2', skill: 1, time: 500, kills: 1, secrets: 0 });
  ok(fast.status === 400 && fast.j.error === 'time', 'a time longer than since the token was made is refused');
  const t3 = await post('/scores/start', { game: 'shareware' });
  const cheat = await post('/scores', { kind: 'level', token: t3.j.token, name: 'Ranger', game: 'shareware', map: 'e1m2', skill: 1, time: 1, kills: 1, secrets: 0, cheats: true });
  ok(cheat.status === 400, 'a cheated level is refused');
  const t4 = await post('/scores/start', { game: 'dm' });
  await sleep(1100);
  const dm = await post('/scores', { kind: 'dm', token: t4.j.token, name: 'Ranger', game: 'dm', map: 'lqdm2', frags: 1, deaths: 0, win: true, secs: 1 });
  ok(dm.status === 200, `a deathmatch result is recorded (${JSON.stringify(dm.j)})`);
  const noOrigin3 = await post('/scores/start', { game: 'dm' }, null);
  ok(noOrigin3.status === 403, 'scores are sent only from the game\'s pages');
  const levels = await (await fetch(SERVER + '/scores?table=level')).json();
  ok(levels.rows.some((r) => r.name === 'Ranger' && r.map === 'e1m1' && r.time === 2.05), 'the level table lists it');
  const dms = await (await fetch(SERVER + '/scores?table=dm')).json();
  ok(dms.rows.some((r) => r.name === 'Ranger' && r.wins === 1), 'the deathmatch table lists it');
} catch (e) {
  failures++;
  console.log('FAIL ' + (e.stack || e));
} finally {
  if (wrangler) wrangler.kill();
  hookServer.close();
  if (failures && process.env.SHOWLOG) console.log(serverLog());
  try { rmSync(STATE, { recursive: true, force: true }); } catch { /* busy */ }
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
