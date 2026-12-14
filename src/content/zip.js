// Read a .zip in the browser: the central directory, then each wanted entry, stored or deflated
// (DecompressionStream 'deflate-raw'). Enough for the original archives ShareQuake serves unmodified.

const dec = new TextDecoder('latin1');

/** Map lower-case path -> { name, method, csize, size, offset } from a zip's central directory. */
export function zipEntries(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad zip directory');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
    // data starts after the local header, whose name/extra lengths can differ from the central one's
    const offset = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (!name.endsWith('/')) out.set(name.toLowerCase(), { name, method, csize, size, offset });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

/** One entry's bytes (Uint8Array). */
export async function zipRead(buf, entry) {
  const data = new Uint8Array(buf, entry.offset, entry.csize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error(`zip method ${entry.method} not supported: ${entry.name}`);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
