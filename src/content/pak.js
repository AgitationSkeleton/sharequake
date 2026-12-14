// Quake .pak files: read the directory, write a new pak, and build the shareware overlay.
// A pak: "PACK", directory offset, directory length; 64-byte entries (56-byte name, offset, size).

const dec = new TextDecoder('latin1');

/** The entries of a pak: Map lower-case name -> Uint8Array view (no copy). */
export function readPak(buf) {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== 0x4b434150) throw new Error('not a pak file');
  const off = v.getInt32(4, true), len = v.getInt32(8, true);
  const out = new Map();
  for (let p = off; p < off + len; p += 64) {
    const raw = new Uint8Array(buf, p, 56);
    const name = dec.decode(raw.subarray(0, raw.indexOf(0) < 0 ? 56 : raw.indexOf(0))).toLowerCase();
    out.set(name, new Uint8Array(buf, v.getInt32(p + 56, true), v.getInt32(p + 60, true)));
  }
  return out;
}

/** A new pak from Map name -> Uint8Array. */
export function writePak(entries) {
  let size = 12;
  for (const d of entries.values()) size += d.length;
  const dirOff = size;
  size += entries.size * 64;
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  v.setUint32(0, 0x4b434150, true);
  v.setInt32(4, dirOff, true);
  v.setInt32(8, entries.size * 64, true);
  let p = 12, d = dirOff;
  for (const [name, data] of entries) {
    out.set(data, p);
    for (let i = 0; i < Math.min(name.length, 55); i++) out[d + i] = name.charCodeAt(i);
    v.setInt32(d + 56, p, true);
    v.setInt32(d + 60, data.length, true);
    p += data.length;
    d += 64;
  }
  return out.buffer;
}

// What the overlay never takes from the shareware: its game code, levels, configs and demos, so each
// set keeps its own. The pickups' boxes (maps/b_*.bsp: health, ammo, the exploding box) are art.
const NOT_ART = /^(progs\.dat|quake\.rc|default\.cfg|end1\.bin|demo\d*\.dem|maps\/(?!b_)[^/]*)$/;

/**
 * The shareware look over another set: the shareware pak's art and sound only, as a pak to mount
 * above the base. keep(name) can narrow it further (QTest: sounds and graphics, safe models).
 */
export function overlayPak(sharewareBuf, keep = () => true) {
  const picked = new Map();
  for (const [name, data] of readPak(sharewareBuf)) if (!NOT_ART.test(name) && keep(name)) picked.set(name, data);
  return writePak(picked);
}
