// Read an LHA archive (lh5/lh0), including one inside a DOS self-extractor: the Quake shareware
// zip (quake106.zip) holds its files in resource.1, an "LHA's SFX". This is the classic lh5 decoder
// (Haruhiko Okumura's ar002, as in LHa): 8 KB window, blocks of canonical Huffman codes.

const dec = new TextDecoder('latin1');

// lh5: 13-bit window
const DICBIT = 13, NC = 255 + 256 + 2 - 3, CBIT = 9, NP = DICBIT + 1, PBIT = 4, NT = 16 + 3, TBIT = 5;
const NPT = Math.max(NT, NP);

function lh5(src, size) {
  const out = new Uint8Array(size);
  let ip = 0, bitbuf = 0, subbitbuf = 0, bitcount = 0;
  const fillbuf = (n) => {
    bitbuf = (bitbuf << n) & 0xffff;
    while (n > bitcount) {
      n -= bitcount;
      bitbuf = (bitbuf | (subbitbuf << n)) & 0xffff;
      subbitbuf = ip < src.length ? src[ip++] : 0;
      bitcount = 8;
    }
    bitcount -= n;
    bitbuf = (bitbuf | (subbitbuf >> bitcount)) & 0xffff;
  };
  const getbits = (n) => { const x = bitbuf >> (16 - n); fillbuf(n); return x; };

  const left = new Uint16Array(2 * NC - 1), right = new Uint16Array(2 * NC - 1);
  const cLen = new Uint8Array(NC), ptLen = new Uint8Array(NPT);
  const cTable = new Uint16Array(4096), ptTable = new Uint16Array(256);

  function makeTable(nchar, bitlen, tablebits, table) {
    const count = new Uint16Array(17), weight = new Uint32Array(17), start = new Uint32Array(18);
    for (let i = 0; i < nchar; i++) count[bitlen[i]]++;
    for (let i = 1; i <= 16; i++) start[i + 1] = start[i] + (count[i] << (16 - i));
    if ((start[17] & 0xffff) !== 0) throw new Error('lha: bad Huffman table');
    const jut = 16 - tablebits;
    for (let i = 1; i <= tablebits; i++) { start[i] >>>= jut; weight[i] = 1 << (tablebits - i); }
    for (let i = tablebits + 1; i <= 16; i++) weight[i] = 1 << (16 - i);
    let i = start[tablebits + 1] >>> jut;
    if (i !== (1 << 16) >>> jut) { const k = 1 << tablebits; while (i !== k) table[i++] = 0; }
    let avail = nchar;
    const mask = 1 << (15 - tablebits);
    for (let ch = 0; ch < nchar; ch++) {
      const len = bitlen[ch];
      if (!len) continue;
      const next = start[len] + weight[len];
      if (len <= tablebits) {
        for (let j = start[len]; j < next; j++) table[j] = ch;
      } else {
        let k = start[len];
        // walk/extend the tree below table[k >> jut]
        let arr = table, idx = k >>> jut;
        for (let n = len - tablebits; n > 0; n--) {
          if (arr[idx] === 0) { right[avail] = left[avail] = 0; arr[idx] = avail++; }
          const node = arr[idx];
          if (k & mask) { arr = right; } else { arr = left; }
          idx = node;
          k = (k << 1) & 0xffff;
        }
        arr[idx] = ch;
      }
      start[len] = next;
    }
  }

  function readPtLen(nn, nbit, special) {
    const n = getbits(nbit);
    if (n === 0) {
      const c = getbits(nbit);
      ptLen.fill(0, 0, nn);
      ptTable.fill(c);
      return;
    }
    let i = 0;
    while (i < n) {
      let c = bitbuf >> 13;
      if (c === 7) {
        let m = 1 << 12;
        while (m & bitbuf) { m >>= 1; c++; }
      }
      fillbuf(c < 7 ? 3 : c - 3);
      ptLen[i++] = c;
      if (i === special) {
        let z = getbits(2);
        while (--z >= 0) ptLen[i++] = 0;
      }
    }
    while (i < nn) ptLen[i++] = 0;
    makeTable(nn, ptLen, 8, ptTable);
  }

  function readCLen() {
    const n = getbits(CBIT);
    if (n === 0) {
      const c = getbits(CBIT);
      cLen.fill(0);
      cTable.fill(c);
      return;
    }
    let i = 0;
    while (i < n) {
      let c = ptTable[bitbuf >> 8];
      if (c >= NT) {
        let m = 1 << 7;
        do { c = (bitbuf & m) ? right[c] : left[c]; m >>= 1; } while (c >= NT);
      }
      fillbuf(ptLen[c]);
      if (c <= 2) {
        if (c === 0) c = 1;
        else if (c === 1) c = getbits(4) + 3;
        else c = getbits(CBIT) + 20;
        while (--c >= 0) cLen[i++] = 0;
      } else cLen[i++] = c - 2;
    }
    while (i < NC) cLen[i++] = 0;
    makeTable(NC, cLen, 12, cTable);
  }

  let blocksize = 0;
  const decodeC = () => {
    if (blocksize === 0) {
      blocksize = getbits(16);
      readPtLen(NT, TBIT, 3);
      readCLen();
      readPtLen(NP, PBIT, -1);
    }
    blocksize--;
    let j = cTable[bitbuf >> 4];
    if (j >= NC) {
      let m = 1 << 3;
      do { j = (bitbuf & m) ? right[j] : left[j]; m >>= 1; } while (j >= NC);
    }
    fillbuf(cLen[j]);
    return j;
  };
  const decodeP = () => {
    let j = ptTable[bitbuf >> 8];
    if (j >= NP) {
      let m = 1 << 7;
      do { j = (bitbuf & m) ? right[j] : left[j]; m >>= 1; } while (j >= NP);
    }
    fillbuf(ptLen[j]);
    if (j !== 0) j = (1 << (j - 1)) + getbits(j - 1);
    return j;
  };

  fillbuf(16);
  let op = 0;
  while (op < size) {
    const c = decodeC();
    if (c < 256) { out[op++] = c; continue; }
    let len = c - 253;                  // (c - 256) + 3
    let from = op - decodeP() - 1;
    if (from < 0) throw new Error('lha: bad match distance');
    while (len-- > 0 && op < size) out[op++] = out[from++];
  }
  return out;
}

/**
 * The files of an LHA archive (or a self-extractor holding one): Map lower-case path ->
 * { name, method, csize, size, offset }. Header levels 0, 1 and 2.
 */
export function lhaEntries(u8) {
  // the archive starts at the first header: "-lh?-" two bytes in
  let p = 0;
  while (p < u8.length - 21 && !(u8[p + 2] === 45 && u8[p + 3] === 108 && u8[p + 4] === 104 && u8[p + 6] === 45 && u8[p + 20] <= 2)) p++;
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = new Map();
  while (p < u8.length && u8[p] !== 0) {
    const method = dec.decode(u8.subarray(p + 2, p + 7));
    const csize = v.getUint32(p + 7, true), size = v.getUint32(p + 11, true), level = u8[p + 20];
    let name = '', data;
    if (level === 0 || level === 1) {
      const hsize = u8[p], nlen = u8[p + 21];
      name = dec.decode(u8.subarray(p + 22, p + 22 + nlen));
      data = p + 2 + hsize;
      let skip = 0;
      if (level === 1) {              // extended headers follow, counted in csize
        let ext = v.getUint16(p + hsize, true), q = data;
        while (ext) {
          if (u8[q] === 2) name = dec.decode(u8.subarray(q + 1, q + ext - 2)).replace(/\xff/g, '/') + name;   // directory
          skip += ext; q += ext;
          ext = v.getUint16(q - 2, true);
        }
      }
      out.set(name.replace(/\\/g, '/').toLowerCase(), { name, method, csize: csize - skip, size, offset: data + skip });
      p = data + csize;
    } else {
      const hsize = v.getUint16(p, true);
      let q = p + 24, ext = v.getUint16(p + 24, true), dir = '';
      q += 2;
      while (ext) {
        const type = u8[q];
        if (type === 1) name = dec.decode(u8.subarray(q + 1, q + ext - 2));
        if (type === 2) dir = dec.decode(u8.subarray(q + 1, q + ext - 2)).replace(/\xff/g, '/');
        q += ext;
        ext = v.getUint16(q - 2, true);
      }
      name = dir + name;
      out.set(name.replace(/\\/g, '/').toLowerCase(), { name, method, csize, size, offset: p + hsize });
      p += hsize + csize;
    }
  }
  return out;
}

/** One entry's bytes. */
export function lhaRead(u8, e) {
  const src = u8.subarray(e.offset, e.offset + e.csize);
  if (e.method === '-lh0-') return src.slice();
  if (e.method === '-lh5-') return lh5(src, e.size);
  throw new Error(`lha: method ${e.method} not supported (${e.name})`);
}
