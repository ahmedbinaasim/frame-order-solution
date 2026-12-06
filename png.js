// Minimal dependency-free PNG decoder. Returns {width, height, rgb: Float32Array(w*h*3)} in 0..255,
// alpha composited over mid-gray. Supports all colour types, bit depths 1-16, and Adam7.
import {inflateSync} from 'node:zlib';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4};
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

export function decodePng(buf) {
  for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error('not a PNG');
  let pos = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0;
  let plte = null, trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; ctype = data[9]; interlace = data[12];
    } else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const ch = CHANNELS[ctype];
  if (!ch) throw new Error('bad colour type');
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = Math.max(1, (ch * depth) >> 3); // bytes per pixel for filtering
  const rgb = new Float32Array(w * h * 3);
  const maxv = (1 << depth) - 1;

  const sample = (row, x, c) => { // read sample c of pixel x from an unfiltered row
    if (depth === 8) return row[x * ch + c];
    if (depth === 16) return (row[(x * ch + c) * 2] << 8) | row[(x * ch + c) * 2 + 1];
    const bit = (x * ch + c) * depth;
    return (row[bit >> 3] >> (8 - depth - (bit & 7))) & maxv;
  };
  const to8 = v => (depth === 8 ? v : (v * 255) / maxv);

  function put(x, y, row, px) {
    let r, g, b, a = 255;
    if (ctype === 3) {
      const idx = sample(row, px, 0);
      r = plte[idx * 3]; g = plte[idx * 3 + 1]; b = plte[idx * 3 + 2];
      if (trns && idx < trns.length) a = trns[idx];
    } else if (ctype === 0 || ctype === 4) {
      r = g = b = to8(sample(row, px, 0));
      if (ctype === 4) a = to8(sample(row, px, 1));
    } else {
      r = to8(sample(row, px, 0)); g = to8(sample(row, px, 1)); b = to8(sample(row, px, 2));
      if (ctype === 6) a = to8(sample(row, px, 3));
    }
    if (a < 255) {
      const t = a / 255;
      r = r * t + 128 * (1 - t); g = g * t + 128 * (1 - t); b = b * t + 128 * (1 - t);
    }
    const o = (y * w + x) * 3;
    rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
  }

  let off = 0;
  function pass(pw, ph, place) {
    if (!pw || !ph) return;
    const stride = Math.ceil((pw * ch * depth) / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const ft = raw[off++];
      const cur = new Uint8Array(raw.buffer, raw.byteOffset + off, stride).slice();
      off += stride;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let add = 0;
        if (ft === 1) add = a;
        else if (ft === 2) add = b;
        else if (ft === 3) add = (a + b) >> 1;
        else if (ft === 4) {
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        cur[i] = (cur[i] + add) & 255;
      }
      for (let x = 0; x < pw; x++) place(x, y, cur);
      prev = cur;
    }
  }

  if (!interlace) pass(w, h, (x, y, row) => put(x, y, row, x));
  else {
    for (const [x0, y0, dx, dy] of ADAM7) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      pass(pw, ph, (x, y, row) => put(x0 + x * dx, y0 + y * dy, row, x));
    }
  }
  return {width: w, height: h, rgb};
}
