// Descompressor LZMA ("LZMA1" em bruto), segundo a especificação de referência (LzmaSpec.cpp, domínio público).
// Usado para tirar o FM9-Edit.exe de dentro do instalador oficial (Inno Setup), sem Wine nem programas externos.

export function lzmaDecodeRaw(input, start, end, props, maxOut = 256 << 20) {
  let lc = props % 9;
  const rest = Math.floor(props / 9);
  const lp = rest % 5;
  const pb = Math.floor(rest / 5);
  if (pb > 4) throw new Error('lzma: bad properties');

  let out = new Uint8Array(Math.min(maxOut, Math.max(1 << 20, (end - start) * 3)));
  let outPos = 0;
  const grow = () => {
    if (out.length >= maxOut) throw new Error('lzma: output too large');
    const n = new Uint8Array(Math.min(maxOut, out.length * 2));
    n.set(out);
    out = n;
  };

  // ---- descodificador de intervalo
  let ip = start;
  let range = 0xffffffff;
  let code = 0;
  ip++; // primeiro byte é sempre 0
  for (let i = 0; i < 4; i++) code = ((code << 8) | input[ip++]) >>> 0;
  const next = () => (ip < end ? input[ip++] : (ip++, 0));

  const bit = (probs, i) => {
    const p = probs[i];
    const bound = (range >>> 11) * p;
    let b;
    if (code < bound) {
      range = bound;
      probs[i] = p + ((2048 - p) >>> 5);
      b = 0;
    } else {
      range = (range - bound) >>> 0;
      code = (code - bound) >>> 0;
      probs[i] = p - (p >>> 5);
      b = 1;
    }
    if (range < 0x1000000) {
      range = (range << 8) >>> 0;
      code = ((code << 8) | next()) >>> 0;
    }
    return b;
  };
  const direct = (n) => {
    let res = 0;
    for (; n > 0; n--) {
      range >>>= 1;
      let b = 0;
      if (code >= range) { code = (code - range) >>> 0; b = 1; }
      res = ((res << 1) | b) >>> 0;
      if (range < 0x1000000) {
        range = (range << 8) >>> 0;
        code = ((code << 8) | next()) >>> 0;
      }
    }
    return res;
  };
  const tree = (probs, base, numBits) => {
    let m = 1;
    for (let i = 0; i < numBits; i++) m = (m << 1) + bit(probs, base + m);
    return m - (1 << numBits);
  };
  const reverse = (probs, base, numBits) => {
    let m = 1, sym = 0;
    for (let i = 0; i < numBits; i++) {
      const b = bit(probs, base + m);
      m = (m << 1) + b;
      sym |= b << i;
    }
    return sym;
  };
  const probs = (n) => new Uint16Array(n).fill(1024);

  // ---- modelos
  const lit = probs(0x300 << (lc + lp));
  const isMatch = probs(12 << 4), isRep = probs(12), isRepG0 = probs(12), isRepG1 = probs(12), isRepG2 = probs(12);
  const isRep0Long = probs(12 << 4);
  const posSlot = probs(4 << 6), posDec = probs(115), align = probs(16);
  const lenCoder = () => ({ choice: probs(2), low: probs(16 << 3), mid: probs(16 << 3), high: probs(256) });
  const lenDec = lenCoder(), repLenDec = lenCoder();
  const decodeLen = (c, posState) => {
    if (bit(c.choice, 0) === 0) return tree(c.low, posState << 3, 3);
    if (bit(c.choice, 1) === 0) return 8 + tree(c.mid, posState << 3, 3);
    return 16 + tree(c.high, 0, 8);
  };

  const pbMask = (1 << pb) - 1, lpMask = (1 << lp) - 1;
  let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;

  try {
  while (ip <= end) {
    const posState = outPos & pbMask;
    if (bit(isMatch, (state << 4) + posState) === 0) {
      const prev = outPos > 0 ? out[outPos - 1] : 0;
      const base = 0x300 * (((outPos & lpMask) << lc) + (prev >>> (8 - lc)));
      let sym = 1;
      if (state >= 7) {
        let mb = out[outPos - rep0 - 1];
        do {
          const mbit = (mb >>> 7) & 1;
          mb <<= 1;
          const b = bit(lit, base + ((1 + mbit) << 8) + sym);
          sym = (sym << 1) | b;
          if (mbit !== b) break;
        } while (sym < 0x100);
      }
      while (sym < 0x100) sym = (sym << 1) | bit(lit, base + sym);
      if (outPos >= out.length) grow();
      out[outPos++] = sym - 0x100;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let len;
    if (bit(isRep, state) !== 0) {
      if (outPos === 0) throw new Error('lzma: data error');
      if (bit(isRepG0, state) === 0) {
        if (bit(isRep0Long, (state << 4) + posState) === 0) {
          state = state < 7 ? 9 : 11;
          if (outPos >= out.length) grow();
          out[outPos] = out[outPos - rep0 - 1];
          outPos++;
          continue;
        }
      } else {
        let dist;
        if (bit(isRepG1, state) === 0) dist = rep1;
        else {
          if (bit(isRepG2, state) === 0) dist = rep2;
          else { dist = rep3; rep3 = rep2; }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = dist;
      }
      len = decodeLen(repLenDec, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2; rep2 = rep1; rep1 = rep0;
      len = decodeLen(lenDec, posState);
      state = state < 7 ? 7 : 10;
      // distância
      const slot = tree(posSlot, Math.min(len, 3) << 6, 6);
      if (slot < 4) rep0 = slot;
      else {
        const nd = (slot >>> 1) - 1;
        let dist = ((2 | (slot & 1)) << nd) >>> 0;
        if (slot < 14) dist = (dist + reverse(posDec, dist - slot, nd)) >>> 0;
        else {
          dist = (dist + (direct(nd - 4) << 4)) >>> 0;
          dist = (dist + reverse(align, 0, 4)) >>> 0;
        }
        rep0 = dist;
      }
      if (rep0 === 0xffffffff) break; // marca de fim
      if (rep0 >= outPos) throw new Error('lzma: data error');
    }
    len += 2;
    while (outPos + len > out.length) grow();
    let src = outPos - rep0 - 1;
    for (let i = 0; i < len; i++) out[outPos++] = out[src++];
  }
  } catch (e) {
    // sem tamanho conhecido: o fim dos dados pode dar um erro nos últimos bytes, que se ignora
    if (ip < end - 16) throw e;
  }
  return out.subarray(0, outPos);
}
