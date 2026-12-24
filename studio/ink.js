// ink.js: a tiny deterministic 1-bit drawing surface.
//
// Everything Grace Frame draws goes through here, in the phone and in Node, so a
// preview is the same bytes the panel receives. Shapes are filled by exact
// horizontal coverage over four sub-scanlines, then thresholded: no grey ever
// exists, which is what keeps lines crisp on an e-ink panel.

export const W = 400, H = 300;

// ---------------------------------------------------------------- matrices
export const ID = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const at = (x, y) => [1, 0, 0, 1, x, y];
export const rot = a => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const scale = (x, y = x) => [x, 0, 0, y, 0, 0];
export const chain = (...m) => m.reduce(mul, ID);
export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// ------------------------------------------------------------------- paths
// A path is a list of polylines. Curves are flattened as they are added.
export class Path {
  constructor(m = ID) { this.m = m; this.subs = []; this.cur = null; this.p = [0, 0]; }
  _put(x, y) { this.cur.push(apply(this.m, [x, y])); this.p = [x, y]; return this; }
  M(x, y) { this.cur = []; this.subs.push(this.cur); return this._put(x, y); }
  L(x, y) { return this._put(x, y); }
  Q(cx, cy, x, y) {
    const [a, b] = this.p, n = steps(Math.hypot(cx - a, cy - b) + Math.hypot(x - cx, y - cy));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      this._put(u * u * a + 2 * u * t * cx + t * t * x, u * u * b + 2 * u * t * cy + t * t * y);
    }
    return this;
  }
  C(c1x, c1y, c2x, c2y, x, y) {
    const [a, b] = this.p;
    const n = steps(Math.hypot(c1x - a, c1y - b) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t, A = u * u * u, B = 3 * u * u * t, C = 3 * u * t * t, D = t * t * t;
      this._put(A * a + B * c1x + C * c2x + D * x, A * b + B * c1y + C * c2y + D * y);
    }
    return this;
  }
  Z() { if (this.cur?.length) this.cur.push(this.cur[0]); return this; }
  add(other) { this.subs.push(...other.subs); return this; }
}
const steps = len => Math.max(3, Math.min(40, Math.ceil(len / 2.5)));

// Smooth curve through points (Catmull-Rom).
export function through(points, { closed = false, m = ID, tension = 0.5 } = {}) {
  const n = points.length, P = i => closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))];
  const path = new Path(m).M(...points[0]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)], k = tension / 3 * 2;
    path.C(p1[0] + (p2[0] - p0[0]) * k / 2, p1[1] + (p2[1] - p0[1]) * k / 2,
      p2[0] - (p3[0] - p1[0]) * k / 2, p2[1] - (p3[1] - p1[1]) * k / 2, p2[0], p2[1]);
  }
  return closed ? path.Z() : path;
}
export function ellipse(cx, cy, rx, ry = rx, m = ID, a0 = 0, a1 = Math.PI * 2) {
  const path = new Path(m), n = Math.max(10, Math.min(64, Math.ceil((rx + ry) * 1.6)));
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n, x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    i ? path.L(x, y) : path.M(x, y);
  }
  return path;
}
export const poly = (pts, m = ID) => {
  const p = new Path(m); pts.forEach((q, i) => i ? p.L(...q) : p.M(...q)); return p.Z();
};
export const rect = (x, y, w, h, m = ID) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], m);
export function roundRect(x, y, w, h, r, m = ID) {
  return new Path(m).M(x + r, y).L(x + w - r, y).Q(x + w, y, x + w, y + r).L(x + w, y + h - r)
    .Q(x + w, y + h, x + w - r, y + h).L(x + r, y + h).Q(x, y + h, x, y + h - r).L(x, y + r).Q(x, y, x + r, y).Z();
}

// An outline drawn with a pen whose width can change along its length: width is
// a number or t => number. This is what gives the drawings a hand.
export function pen(path, width) {
  const out = new Path(), wf = typeof width === 'function' ? width : () => width;
  for (const pts of path.subs) {
    if (pts.length === 1) { dot(out, pts[0], wf(0) / 2); continue; }
    let total = 0; const at = [0];
    for (let i = 1; i < pts.length; i++) at.push(total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], d = Math.hypot(x1 - x0, y1 - y0);
      if (d < 1e-6) continue;
      const r0 = wf(at[i - 1] / (total || 1)) / 2, r1 = wf(at[i] / (total || 1)) / 2;
      const nx = (y0 - y1) / d, ny = (x1 - x0) / d;
      // consistent winding so overlapping segments union under the nonzero rule
      out.subs.push([[x0 - nx * r0, y0 - ny * r0], [x1 - nx * r1, y1 - ny * r1],
        [x1 + nx * r1, y1 + ny * r1], [x0 + nx * r0, y0 + ny * r0], [x0 - nx * r0, y0 - ny * r0]]);
      dot(out, pts[i], r1); if (i === 1) dot(out, pts[0], r0);
    }
  }
  return out;
}
function dot(out, [x, y], r) {
  if (r <= 0.15) return;
  const n = Math.max(6, Math.min(20, Math.ceil(r * 4))), s = [];
  for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2; s.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
  out.subs.push(s);
}

// ----------------------------------------------------------------- surface
export class Ink {
  constructor(w = W, h = H) { this.w = w; this.h = h; this.px = new Uint8Array(w * h); }
  clone() { const c = new Ink(this.w, this.h); c.px.set(this.px); return c; }
  clear(v = 0) { this.px.fill(v); return this; }
  invert() { for (let i = 0; i < this.px.length; i++) this.px[i] ^= 1; return this; }

  // Visit every pixel a path covers by at least half.
  cover(path, visit, threshold = 0.5) {
    const { w, h } = this, edges = [];
    let top = Infinity, bottom = -Infinity;
    for (const pts of path.subs) {
      const n = pts.length; if (n < 2) continue;
      for (let i = 0; i < n; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
        if (y0 === y1) continue;
        const d = y0 < y1 ? 1 : -1, a = d > 0 ? [x0, y0, x1, y1] : [x1, y1, x0, y0];
        if (!(a[3] > 0 && a[1] < h)) continue;
        edges.push({ y0: a[1], y1: a[3], x: a[0], k: (a[2] - a[0]) / (a[3] - a[1]), d });
        top = Math.min(top, a[1]); bottom = Math.max(bottom, a[3]);
      }
    }
    if (!edges.length) return;
    edges.sort((a, b) => a.y0 - b.y0);
    const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(h - 1, Math.ceil(bottom)), SUB = 4;
    const row = new Float32Array(w + 1);
    let live = [], next = 0;
    for (let y = y0; y <= y1; y++) {
      let lo = w, hi = -1;
      for (let s = 0; s < SUB; s++) {
        const sy = y + (s + 0.5) / SUB;
        while (next < edges.length && edges[next].y0 <= sy) live.push(edges[next++]);
        live = live.filter(e => e.y1 > sy);
        if (!live.length) continue;
        const xs = live.map(e => [e.x + (sy - e.y0) * e.k, e.d]).sort((a, b) => a[0] - b[0]);
        let wind = 0, from = 0;
        for (const [x, d] of xs) {
          if (wind === 0) from = x;
          wind += d;
          if (wind === 0 && x > from) {
            const a = Math.max(0, from), b = Math.min(w, x);
            if (b <= a) continue;
            const ia = Math.floor(a), ib = Math.min(w - 1, Math.floor(b));
            if (ia < lo) lo = ia; if (ib > hi) hi = ib;
            if (ia === ib) row[ia] += b - a;
            else { row[ia] += ia + 1 - a; for (let i = ia + 1; i < ib; i++) row[i] += 1; row[ib] += b - ib; }
          }
        }
      }
      for (let x = lo; x <= hi; x++) {
        if (row[x] >= threshold * SUB) visit(x, y, y * w + x);
        row[x] = 0;
      }
    }
  }
  mask(path) { const m = new Uint8Array(this.w * this.h); this.cover(path, (x, y, i) => { m[i] = 1; }); return m; }

  // opts: ink 1|0, pat (x,y)=>bool, clip mask, threshold
  fill(path, { ink = 1, pat, clip, threshold } = {}) {
    this.cover(path, (x, y, i) => { if ((!clip || clip[i]) && (!pat || pat(x, y))) this.px[i] = ink; }, threshold);
    return this;
  }
  stroke(path, width = 1.6, opts = {}) { return this.fill(pen(path, width), opts); }

  // Packed panel format: 1 bit per pixel, most significant bit first, 1 = black.
  pack() {
    const out = new Uint8Array(this.w * this.h >> 3);
    for (let i = 0; i < this.px.length; i++) if (this.px[i]) out[i >> 3] |= 0x80 >> (i & 7);
    return out;
  }
  static unpack(bytes, w = W, h = H) {
    const c = new Ink(w, h);
    for (let i = 0; i < c.px.length; i++) c.px[i] = bytes[i >> 3] >> (7 - (i & 7)) & 1;
    return c;
  }
  blit(src, x0, y0, { ink, over = true } = {}) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const X = x + x0, Y = y + y0; if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
      const v = src.px[y * src.w + x];
      if (over ? v : true) this.px[Y * this.w + X] = ink ?? v;
    }
    return this;
  }
}

// --------------------------------------------------------------- engraving
// Line and stipple textures, all fixed to the page so they never crawl between
// frames (a crawling texture would make every partial refresh repaint it).
export const hatch = (gap, angle = 0.8, weight = 1, phase = 0) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return (x, y) => { const v = ((x * s + y * c + phase) % gap + gap) % gap; return v < weight; };
};
export const cross = (a, b) => (x, y) => a(x, y) || b(x, y);
export const stipple = density => (x, y) => hash(x, y) < density;
export const hash = (x, y, seed = 7) => {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296;
};
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
