// The shareware's pak0.pak out of id's original quake106.zip (zip -> resource.1 LHA SFX -> lh5),
// with the same readers the browser uses, checked against the pinned sha1 (content/sources.json).
//   node tools/verify/lha.mjs <path to quake106.zip>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zipEntries, zipRead } from '../../src/content/zip.js';
import { lhaEntries, lhaRead } from '../../src/content/lha.js';

const zipBuf = readFileSync(process.argv[2]);
const ab = zipBuf.buffer.slice(zipBuf.byteOffset, zipBuf.byteOffset + zipBuf.byteLength);
const res = await zipRead(ab, zipEntries(ab).get('resource.1'));
const t0 = performance.now();
const files = lhaEntries(res);
console.log('resource.1:', [...files.values()].map((e) => `${e.name} ${e.method} ${e.size}`).join(', '));
const pak = lhaRead(res, files.get('id1/pak0.pak'));
const sha1 = createHash('sha1').update(pak).digest('hex');
console.log(`id1/pak0.pak ${pak.length} bytes, sha1 ${sha1}, ${(performance.now() - t0).toFixed(0)} ms`);
const want = '36b42dc7b6313fd9cabc0be8b9e9864840929735';
console.log(sha1 === want ? 'PASS shareware pak0.pak decoded byte for byte' : 'FAIL sha1 differs');
process.exit(sha1 === want ? 0 : 1);
