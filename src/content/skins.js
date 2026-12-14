// Player skins drawn as their makers made them.
//
// Quake reads a skin's PCX as indices into the game palette: it ignores the file's own palette,
// draws indices 224-255 fullbright and recolours 16-31 / 96-111 with the player's shirt and pants
// colours. A skin made in an image editor with its own palette and its own colours (the TRON skins)
// comes out wrong. Here such a skin becomes FTE truecolour skin files instead:
//   skins/<name>.tga       every pixel in the PCX's own palette (the fullbright ones too)
//   skins/<name>_luma.tga  the fullbright pixels (224-255) only, black elsewhere: they glow
// and no _shirt/_pants layers, so player colours never tint it. FTE picks these up before the .pcx
// (skin.c, gl_load24bit), with the [sharequake] fix that loads _luma by its own name.
//
// QuakeWorld skins are 320x200 PCX files of which the player model uses the top-left 296x194 (its
// skin size): the 8-bit path reads only that corner. A truecolour skin is mapped whole over the
// model's texture coordinates, so the TGA must be that corner alone: a 320x200 one is squeezed
// 8% and every part samples art from beside it (the TRON skins' gun showed the muzzle flash drawn
// next to it in the skin; the flash's own triangles only open out of the gun in the firing frames).
export const MODEL_SKIN = { w: 296, h: 194 };   // progs/player.mdl's skinwidth x skinheight

/** Decode an 8-bit PCX: { w, h, px (indices), pal (768 bytes, the file's own) }. */
export function readPcx(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8[0] !== 10 || u8[3] !== 8 || u8[65] !== 1) throw new Error('not an 8-bit PCX');
  const w = v.getUint16(8, true) - v.getUint16(4, true) + 1;
  const h = v.getUint16(10, true) - v.getUint16(6, true) + 1;
  const bpl = v.getUint16(66, true);
  const rows = new Uint8Array(bpl * h);
  let i = 128, o = 0;
  while (o < rows.length && i < u8.length) {
    const c = u8[i++];
    if (c >= 0xc0) { const n = c & 0x3f, b = u8[i++]; rows.fill(b, o, Math.min(o + n, rows.length)); o += n; } else rows[o++] = c;
  }
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) px.set(rows.subarray(y * bpl, y * bpl + w), y * w);
  const pal = u8.length >= 769 && u8[u8.length - 769] === 12 ? u8.slice(u8.length - 768) : null;
  return { w, h, px, pal };
}

/** An uncompressed 24-bit TGA (top-left origin) from RGB triples. */
function tga(w, h, rgb) {
  const out = new Uint8Array(18 + w * h * 3);
  out[2] = 2;                                   // uncompressed true-colour
  out[12] = w & 255; out[13] = w >> 8; out[14] = h & 255; out[15] = h >> 8;
  out[16] = 24; out[17] = 0x20;                 // 24 bits, origin top-left
  for (let i = 0, o = 18; i < w * h; i++, o += 3) {
    out[o] = rgb[i * 3 + 2]; out[o + 1] = rgb[i * 3 + 1]; out[o + 2] = rgb[i * 3];   // BGR
  }
  return out;
}

/**
 * A PCX skin -> { base, luma } TGA files (Uint8Array), drawn with its own palette, cut to the
 * model's skin size (the top-left corner of a QuakeWorld 320x200 skin; see above).
 * gamePal: the game's palette (gfx/palette.lmp), used if the PCX has none.
 */
export function skinAsMade(pcxBytes, gamePal, size = MODEL_SKIN) {
  const { w: pw, h: ph, px, pal } = readPcx(pcxBytes);
  const P = pal || gamePal;
  const w = Math.min(pw, size.w), h = Math.min(ph, size.h);
  const base = new Uint8Array(w * h * 3), luma = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = px[y * pw + x], c = p * 3;
      base[i * 3] = P[c]; base[i * 3 + 1] = P[c + 1]; base[i * 3 + 2] = P[c + 2];
      if (p >= 224) { luma[i * 3] = P[c]; luma[i * 3 + 1] = P[c + 1]; luma[i * 3 + 2] = P[c + 2]; }
    }
  }
  return { base: tga(w, h, base), luma: tga(w, h, luma) };
}
