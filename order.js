import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decodePng} from './png.js';

const GRID = 40; // frames are box-downsampled to at most GRID x GRID before comparing

function thumbnail({width, height, rgb}) {
  const tw = Math.min(width, GRID), th = Math.min(height, GRID);
  const out = new Float32Array(tw * th * 3);
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.floor((ty * height) / th), y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / th));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor((tx * width) / tw), x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / tw));
      let r = 0, g = 0, b = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const o = (y * width + x) * 3;
        r += rgb[o]; g += rgb[o + 1]; b += rgb[o + 2];
      }
      const n = (y1 - y0) * (x1 - x0), o = (ty * tw + tx) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

function distanceMatrix(vecs) {
  const n = vecs.length, d = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = vecs[i], b = vecs[j];
    let s = 0;
    for (let k = 0; k < a.length; k++) { const t = a[k] - b[k]; s += t * t; }
    d[i * n + j] = d[j * n + i] = Math.sqrt(s);
  }
  return d;
}

// Shortest open Hamiltonian path via a closed tour with a zero-cost dummy node (index n).
function solvePath(d, n) {
  if (n <= 2) return [...Array(n).keys()];
  const m = n + 1;
  const D = (a, b) => (a === n || b === n ? 0 : d[a * n + b]);
  const len = t => { let s = 0; for (let i = 0; i < m; i++) s += D(t[i], t[(i + 1) % m]); return s; };

  function nearestNeighbour(start) {
    const used = new Uint8Array(n), t = [n, start];
    used[start] = 1;
    for (let k = 1; k < n; k++) {
      const c = t[t.length - 1];
      let best = -1, bd = Infinity;
      for (let j = 0; j < n; j++) if (!used[j] && d[c * n + j] < bd) { bd = d[c * n + j]; best = j; }
      used[best] = 1; t.push(best);
    }
    return t;
  }

  const rev = (t, i, j) => { for (; i < j; i++, j--) { const x = t[i]; t[i] = t[j]; t[j] = x; } };

  function twoOpt(t) {
    let improved = false;
    for (let i = 0; i < m - 1; i++) for (let j = i + 2; j < m; j++) {
      if (i === 0 && j === m - 1) continue;
      const a = t[i], b = t[i + 1], c = t[j], e = t[(j + 1) % m];
      if (D(a, c) + D(b, e) < D(a, b) + D(c, e) - 1e-9) { rev(t, i + 1, j); improved = true; }
    }
    return improved;
  }

  // Or-opt: move a segment of 1..3 nodes (either orientation) elsewhere.
  function orOpt(t) {
    let improved = false;
    for (let L = 1; L <= 3; L++) {
      for (let i = 0; i + L <= m; i++) {
        const prev = t[(i - 1 + m) % m], next = t[(i + L) % m];
        const s0 = t[i], s1 = t[i + L - 1];
        const gain = D(prev, s0) + D(s1, next) - D(prev, next);
        if (gain <= 1e-9) continue;
        let bestDelta = 1e-9, bj = -1, bflip = false;
        for (let j = 0; j < m; j++) {
          if (j >= i - 1 && j <= i + L - 1) continue; // edge (t[j], t[j+1]) touches the segment
          const p = t[j], q = t[(j + 1) % m];
          const c1 = D(p, s0) + D(s1, q) - D(p, q), c2 = D(p, s1) + D(s0, q) - D(p, q);
          if (gain - c1 > bestDelta) { bestDelta = gain - c1; bj = j; bflip = false; }
          if (gain - c2 > bestDelta) { bestDelta = gain - c2; bj = j; bflip = true; }
        }
        if (bj < 0) continue;
        const seg = t.slice(i, i + L);
        if (bflip) seg.reverse();
        const rest = t.slice(0, i).concat(t.slice(i + L));
        const anchor = t[bj];
        const at = rest.indexOf(anchor) + 1;
        const nt = rest.slice(0, at).concat(seg, rest.slice(at));
        for (let k = 0; k < m; k++) t[k] = nt[k];
        improved = true;
      }
    }
    return improved;
  }

  const polish = t => { while (twoOpt(t) | orOpt(t)); return t; };

  let best = null, bestLen = Infinity;
  const consider = t => { const l = len(t); if (l < bestLen - 1e-9) { bestLen = l; best = t.slice(); } };

  // Several constructive starts, then perturbation (double-bridge) within a time budget.
  const starts = Math.min(n, 8);
  for (let s = 0; s < starts; s++) consider(polish(nearestNeighbour(Math.floor((s * n) / starts))));
  const deadline = Date.now() + (n <= 300 ? 4000 : 1500);
  let cur = best.slice(), curLen = bestLen, seed = 12345;
  const rnd = k => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  while (m >= 8 && Date.now() < deadline) {
    const t = cur.slice();
    const p = [1 + rnd(m - 1), 1 + rnd(m - 1), 1 + rnd(m - 1)].sort((a, b) => a - b);
    if (p[0] === p[1] || p[1] === p[2]) continue;
    const nt = t.slice(0, p[0]).concat(t.slice(p[1], p[2]), t.slice(p[0], p[1]), t.slice(p[2]));
    polish(nt);
    const l = len(nt);
    if (l < curLen - 1e-9) { cur = nt; curLen = l; consider(nt); }
  }

  const k = best.indexOf(n);
  const path = [];
  for (let i = 1; i < m; i++) path.push(best[(k + i) % m]);
  return path;
}

// Similarity cannot tell forwards from backwards, so pick a direction with a weak prior:
// brightness tends to rise over a clip (fade-ins, and the example's colour ramp).
function orient(path, vecs) {
  if (path.length < 2) return path;
  const lum = vecs.map(v => { let s = 0; for (let k = 0; k < v.length; k += 3) s += 0.3 * v[k] + 0.59 * v[k + 1] + 0.11 * v[k + 2]; return s / (v.length / 3); });
  const n = path.length, mid = (n - 1) / 2;
  let trend = 0;
  for (let i = 0; i < n; i++) trend += (i - mid) * lum[path[i]];
  return trend < 0 ? path.reverse() : path;
}

const dir = process.argv[2] ?? '/frames';
const names = readdirSync(dir).filter(f => f.toLowerCase().endsWith('.png')).sort();
let order = names;
try {
  const vecs = names.map(f => thumbnail(decodePng(readFileSync(join(dir, f)))));
  const path = orient(solvePath(distanceMatrix(vecs), names.length), vecs);
  order = path.map(i => names[i]);
} catch (e) {
  console.error('falling back to name order:', e.message);
}
for (const name of order) console.log(name);
