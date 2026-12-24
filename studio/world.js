// world.js: the things the sparrows live among.
import { Path, through, ellipse, poly, rect, roundRect, pen, chain, at, rot, scale, apply, hatch, stipple, hash, rng, lerp, clamp, ID, W, H } from './ink.js';
import { setLine, measure, wrap, ascent } from './type.js';

export const seasonOf = (d = new Date()) => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][d.getMonth()];

// ------------------------------------------------------------------ hearts
// One lopsided brush heart, never a symbol from a font.
export function heartPath(x, y, s, a = 0) {
  const m = chain(at(x, y), rot(a), scale(s / 20));
  return new Path(m).M(0, 17).C(-7, 10, -19, 3, -19, -7).C(-19, -15, -13, -19, -8, -18).C(-3, -17, -1, -13, .5, -9)
    .C(2, -14, 6, -19, 11, -18).C(17, -17, 20, -12, 19, -5).C(17, 4, 7, 11, 0, 17).Z();
}
export function heart(ink, x, y, s, { a = 0, open = false, ink: v = 1, line = 1.8 } = {}) {
  const p = heartPath(x, y, s, a);
  if (open) { ink.fill(p, { ink: 1 - v }); ink.stroke(p, line, { ink: v }); return; }
  ink.fill(p, { ink: v });
  if (s > 9) ink.stroke(new Path(chain(at(x, y), rot(a), scale(s / 20))).M(-13, -6).Q(-13.5, -12, -8.5, -13), Math.max(1.1, s / 11), { ink: 1 - v });
}

// ------------------------------------------------------------------ branch
const LIMB = [[-20, 6], [48, -1], [118, 5], [196, 0], [268, 5], [342, -2], [424, 3]];
export function limb(y, x0 = 0) {
  const f = x => {
    const X = x - x0; let i = 0; while (i < LIMB.length - 2 && LIMB[i + 1][0] < X) i++;
    const t = clamp((X - LIMB[i][0]) / (LIMB[i + 1][0] - LIMB[i][0])), u = t * t * (3 - 2 * t);
    return y + lerp(LIMB[i][1], LIMB[i + 1][1], u);
  };
  return f;   // top edge of the branch at x: where feet go
}
export function branch(ink, { y = 246, season = 'summer', twigs = true, from = -20, to = 424, seed = 3, bare = false } = {}) {
  const top = limb(y), T = [], B = [], thick = x => lerp(15, 7.5, clamp((x - from) / (to - from)));
  for (let x = from; x <= to; x += 9) { T.push([x, top(x) + (hash(x, seed) - .5) * 1.3]); B.push([x, top(x) + thick(x) + (hash(x, seed, 9) - .5) * 2]); }
  const shape = through([...T, ...B.reverse()], { closed: true, tension: .4 });
  const R = rng(seed);
  // twigs first, so the limb covers their roots
  const tips = [];
  if (twigs) for (const [x, len, a, bend] of [[96, 34, 62, 10], [176, 26, 118, -8], [236, 40, 66, 12], [318, 32, 112, -10], [368, 36, 48, 8]]) {
    if (x < from || x > to) continue;
    const y0 = top(x) + thick(x) - 3, dx = Math.cos(a * Math.PI / 180) * len, dy = Math.sin(a * Math.PI / 180) * len;
    const p = new Path().M(x, y0).Q(x + dx * .5 + bend, y0 + dy * .5, x + dx, y0 + dy);
    ink.stroke(p, t => lerp(4.4, 1.5, t)); tips.push([x + dx, y0 + dy, a], [x + dx * .52 + bend * .5, y0 + dy * .52, a + 40]);
  }
  ink.fill(pen(shape, 2), { ink: 1 }); ink.fill(shape, { ink: 1 });
  const m = ink.mask(shape);
  // bark: long white grain, broken where the knots are
  for (let k = 0; k < 4; k++) {
    const p = new Path(); let on = false;
    for (let x = from; x <= to; x += 6) {
      const yy = top(x) + thick(x) * (.2 + k * .21) + Math.sin(x / 23 + k * 2) * 1.1;
      if (hash(x / 6 | 0, k, seed) > .24) { on ? p.L(x, yy) : p.M(x, yy); on = true; } else on = false;
    }
    ink.stroke(p, k === 0 ? 1.5 : 1, { ink: 0, clip: m });
  }
  for (const kx of [142, 288]) if (kx > from && kx < to) {
    const c = [kx, top(kx) + thick(kx) * .52];
    ink.fill(ellipse(...c, 5, 3.2), { ink: 1, clip: m }); ink.stroke(ellipse(...c, 5, 3.2), 1, { ink: 0, clip: m });
  }
  if (bare) return top;
  if (season === 'winter') {
    // snow lies along the top edge, thicker in the hollows
    for (const [a, b, h] of [[-16, 30, 4], [62, 112, 5], [126, 140, 3], [212, 258, 5], [276, 288, 3], [304, 346, 4.5], [376, 420, 4]]) {
      const pts = [[a, top(a) + 2]]; for (let i = 1; i < 6; i++) { const x = lerp(a, b, i / 6); pts.push([x, top(x) + 1 - h * Math.sin(Math.PI * i / 6) - hash(i, a, 2) * 1.6]); }
      pts.push([b, top(b) + 2]); for (let i = 5; i > 0; i--) { const x = lerp(a, b, i / 6); pts.push([x, top(x) + 4 + hash(i, b) * 2]); }
      const s = through(pts, { closed: true, tension: .5 }); ink.fill(pen(s, 2.4)); ink.fill(s, { ink: 0 });
    }
    for (const [x, yy] of tips.filter((_, i) => i % 2 === 0)) ink.fill(ellipse(x, yy + 1, 2.4, 2.4));
  } else tips.forEach(([x, yy, a], i) => {
    if (season === 'spring') { i % 2 ? blossom(ink, x + 3, yy + 2, 7.5, i) : bud(ink, x, yy + 1, i); }
    else if (season === 'summer') { leaf(ink, x, yy, 21, a - 8, { dark: i % 2 === 0 }); if (i % 2 === 0) leaf(ink, x - 2, yy - 5, 16, a + 62, { dark: false }); }
    else if (i % 3 !== 1) leaf(ink, x, yy, 18, a + 12, { dark: i % 2 === 0, lobed: true });
  });
  if (season === 'spring') for (const [x, d] of [[72, 4], [214, 5], [352, 4]]) blossom(ink, x, top(x) + d, 8, x);
  return top;
}
export function leaf(ink, x, y, len, deg, { dark = false, lobed = false } = {}) {
  const m = chain(at(x, y), rot(deg * Math.PI / 180)), w = len * .32;
  const p = lobed
    ? through([[0, 0], [len * .22, -w * .8], [len * .36, -w * .5], [len * .56, -w * 1.15], [len * .7, -w * .55], [len, 0], [len * .7, w * .55], [len * .56, w * 1.15], [len * .36, w * .5], [len * .22, w * .8]], { closed: true, m })
    : new Path(m).M(0, 0).C(len * .28, -w * 1.25, len * .72, -w, len, 0).C(len * .72, w, len * .28, w * 1.25, 0, 0).Z();
  ink.fill(pen(p, 2)); ink.fill(p, { ink: 0 });
  const c = ink.mask(p);
  if (dark) ink.fill(p, { pat: hatch(2.8, .9, 1.6) });
  else ink.fill(new Path(m).M(0, 0).L(len, 0).L(len, w * 2).L(0, w * 2).Z(), { clip: c, pat: hatch(3, .9, 1.25) });
  ink.stroke(new Path(m).M(-3, 0).L(len * .92, 0), 1.3, { ink: dark ? 1 : 1 });
}
export function blossom(ink, x, y, r, seed = 1) {
  const a0 = hash(seed, 3) * 6;
  const petals = [...Array(5)].map((_, i) => { const a = a0 + i * Math.PI * .4; return ellipse(x + Math.cos(a) * r * .56, y + Math.sin(a) * r * .56, r * .47, r * .4, ID); });
  for (const p of petals) ink.fill(pen(p, 2.4)); for (const p of petals) ink.fill(p, { ink: 0 });
  ink.fill(ellipse(x, y, r * .2)); for (let i = 0; i < 5; i++) { const a = a0 + i * Math.PI * .4; ink.stroke(new Path().M(x, y).L(x + Math.cos(a) * r * .42, y + Math.sin(a) * r * .42), 1); }
}
function bud(ink, x, y) { ink.fill(ellipse(x, y + 1, 3, 3.8)); ink.stroke(new Path().M(x, y).L(x, y + 3), 1, { ink: 0 }); }

// ---------------------------------------------------------------- letters
export function envelope(ink, x, y, w = 40, { a = 0, seal = true, open = 0 } = {}) {
  const h = w * .64, m = chain(at(x, y), rot(a)), L = -w / 2, T = -h / 2;
  const box = rect(L, T, w, h, m);
  if (open) {
    const f = new Path(m).M(L, T).L(0, T - h * .62 * open).L(-L, T).Z();
    ink.fill(pen(f, 1.8)); ink.fill(f, { ink: 0 }); ink.fill(f, { pat: hatch(3, .8, 1) });
  }
  ink.fill(pen(box, 2.2)); ink.fill(box, { ink: 0 });
  ink.stroke(new Path(m).M(L, -T).L(-w * .1, h * .06).M(-L, -T).L(w * .1, h * .06), 1.1);
  if (!open) ink.stroke(new Path(m).M(L, T).L(0, h * .16).L(-L, T), 1.6);
  if (seal && !open) { const c = apply(m, [0, h * .1]); heart(ink, c[0], c[1], w * .2, { a }); }
}
// A paper tag that hangs from the branch by a loop of string.
export function tag(ink, x, y, w, h, { string = 16, a = 0, dx = 0 } = {}) {
  const m = chain(at(x, y), rot(a)), c = 11;
  const p = new Path(m).M(-w / 2 + c, 0).L(w / 2 - c, 0).L(w / 2, c).L(w / 2, h).L(-w / 2, h).L(-w / 2, c).Z();
  ink.stroke(new Path(m).M(0, 9).C(-7, -2, -5 + dx, -string * .7, dx, -string).M(0, 9).C(7, -2, 5 + dx, -string * .7, dx, -string), 1.1);
  ink.fill(pen(p, 2.4)); ink.fill(p, { ink: 0 });
  ink.fill(ellipse(0, 9, 4.2, 4.2, m)); ink.fill(ellipse(0, 9, 2, 2, m), { ink: 0 });
  // the shaded edge that lifts it off the page
  ink.stroke(new Path(m).M(w / 2 + 2.4, c + 3).L(w / 2 + 2.4, h + 2.4).L(-w / 2 + 4, h + 2.4), 1.6);
  return { x: -w / 2, y: 0, w, h, m };
}

// ---------------------------------------------------------------- speaking
export function bubble(ink, text, tip, { size = 27, face = 'hand', side = 1, dy = 40, dx = 26, pad = 11, max = 190, dark = false, heartAfter = false } = {}) {
  const lines = wrap(face, text, size, max) ?? [text], lead = size * 1.02;
  const w = Math.max(...lines.map(l => measure(face, l, size))) + pad * 2 + (heartAfter ? size * .85 : 0), h = ascent(face) * size + (lines.length - 1) * lead + pad * 1.75;
  let x = tip[0] + side * dx - (side < 0 ? w : 0), y = tip[1] - dy - h;
  x = clamp(x, 7, ink.w - w - 7); y = clamp(y, 7, ink.h - h - 7);
  const v = dark ? 1 : 0;
  // hand-drawn: each side bows a touch
  const r = Math.min(15, h / 2.4), b = 2;
  const body = new Path().M(x + r, y).Q(x + w / 2, y - b, x + w - r, y + .6).Q(x + w + .6, y, x + w, y + r).Q(x + w + b, y + h / 2, x + w - .4, y + h - r).Q(x + w, y + h, x + w - r, y + h)
    .Q(x + w / 2, y + h + b, x + r, y + h - .4).Q(x, y + h, x + .4, y + h - r).Q(x - b, y + h / 2, x, y + r).Q(x, y, x + r, y).Z();
  const bx = clamp(tip[0] + side * (dx * .55 + 6), x + r + 4, x + w - r - 12), t = [tip[0] + side * 5, tip[1] - 7];
  const tail = new Path().M(bx - 6, y + h - 3).Q(lerp(bx, t[0], .4) - 3, lerp(y + h, t[1], .6), ...t).Q(lerp(bx, t[0], .4) + 7, lerp(y + h, t[1], .45), bx + 7, y + h - 3).Z();
  ink.fill(pen(body, 3.6)); ink.fill(pen(tail, 3.6)); ink.fill(body, { ink: v }); ink.fill(tail, { ink: v });
  lines.forEach((l, i) => setLine(ink, face, l, x + pad, y + pad * .82 + ascent(face) * size + i * lead, size, { hand: .8, ink: 1 - v, seed: 5 + i }));
  if (heartAfter) heart(ink, x + w - pad - size * .28, y + h / 2 + 1, size * .29, { a: .12, ink: 1 - v });
  return { x, y, w, h };
}

// -------------------------------------------------------------------- sky
// The real moon. Phase 0 = new, .5 = full; computed from the date alone.
export function moonPhase(date = new Date()) {
  const days = date.getTime() / 864e5 - 10962.7597;          // from the new moon of 6 Jan 2000 18:14 UTC
  const p = days / 29.530588853; return p - Math.floor(p);
}
export function moon(ink, x, y, r, phase, { ink: v = 0 } = {}) {
  // drawn in light on a dark page. The lit limb is a half circle, the terminator an ellipse.
  const c = Math.cos(phase * 2 * Math.PI), lit = new Path(), wax = phase < .5, n = 40;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + Math.PI * i / n; const X = Math.cos(a) * r * (wax ? 1 : -1); i ? lit.L(x + X, y + Math.sin(a) * r) : lit.M(x + X, y + Math.sin(a) * r); }
  for (let i = n; i >= 0; i--) { const a = -Math.PI / 2 + Math.PI * i / n; lit.L(x + Math.cos(a) * r * c * (wax ? 1 : -1), y + Math.sin(a) * r); }
  lit.Z();
  ink.fill(lit, { ink: v });
  const m = ink.mask(lit);
  // the seas, stippled the way an engraver would
  const seas = [[-.3, -.36, .3, .24], [.12, -.42, .24, .18], [.38, -.12, .22, .24], [-.52, .04, .22, .36], [.2, .08, .2, .16], [-.12, .34, .2, .14]];
  for (const [sx, sy, rx, ry] of seas) ink.fill(ellipse(x + sx * r, y + sy * r, rx * r, ry * r), { ink: 1 - v, clip: m, pat: (px, py) => ((px + py) & 1) === 0 && hash(px, py, 5) < .8 });
  for (const [sx, sy, q] of [[-.05, .68, .09], [.45, .45, .07], [-.4, .55, .05]]) ink.stroke(ellipse(x + sx * r, y + sy * r, q * r), 1, { ink: 1 - v, clip: m });
  // earthshine: a broken ring so the rest of the moon is still there
  ink.stroke(ellipse(x, y, r - .5), 1, { ink: v, pat: (px, py) => hash(px, py, 11) < .34 });
}
export function star(ink, x, y, r, v = 0) {
  if (r < 1.6) { ink.fill(rect(Math.round(x), Math.round(y), 1, 1), { ink: v }); return; }
  const p = new Path().M(x, y - r).Q(x + r * .12, y - r * .12, x + r, y).Q(x + r * .12, y + r * .12, x, y + r).Q(x - r * .12, y + r * .12, x - r, y).Q(x - r * .12, y - r * .12, x, y - r).Z();
  ink.fill(p, { ink: v, threshold: .4 });
}
export function stars(ink, n, seed, box = [0, 0, W, 170], v = 0) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) star(ink, box[0] + R() * box[2], box[1] + R() * box[3], R() < .12 ? 4 + R() * 2.5 : R() < .4 ? 1.9 : 1, v);
}

// ---------------------------------------------------------------- weather
export function rain(ink, phase, clip, density = 1) {
  const p = new Path();
  for (let i = 0; i < 64 * density; i++) {
    const x = hash(i, 1, 21) * 470 - 20, len = 10 + hash(i, 2, 21) * 12;
    let y = (hash(i, 3, 21) * 330 + phase * 74) % 330 - 20; const X = x - y * .16;
    // a drop is either whole or absent: never sliced by the edge of a shelter
    const ok = (a, b) => { a |= 0; b |= 0; return !clip || a < 0 || b < 0 || a >= W || b >= H || clip[b * W + a]; };
    if (ok(X, y) && ok(X - len * .16, y + len) && ok(X - len * .08, y + len / 2)) p.M(X, y).L(X - len * .16, y + len);
  }
  ink.stroke(p, 1.15, { clip });
}
export function snow(ink, phase, clip, v = 1, n = 46) {
  for (let i = 0; i < n; i++) {
    const y = (hash(i, 3, 8) * 320 + phase * (16 + hash(i, 4, 8) * 14)) % 320 - 8, x = hash(i, 1, 8) * 400 + Math.sin(y / 26 + i) * 5;
    ink.fill(ellipse(x, y, hash(i, 2, 8) < .3 ? 2.4 : 1.4), { ink: v, clip });
  }
}
// A burdock leaf makes a good umbrella if you are small enough.
export function leafUmbrella(ink, x, y, w = 128, a = 0) {
  const m = chain(at(x, y), rot(a)), h = w * .34;
  ink.stroke(new Path(m).M(2, -h * .75).C(5, -6, -3, 20, 2, 48), 3.4);
  const p = new Path(m).M(-w / 2, -2).C(-w * .46, -h * .72, -w * .2, -h * 1.22, 4, -h * 1.12).C(w * .28, -h * 1.12, w * .48, -h * .62, w / 2 + 8, 5)
    .Q(w * .4, -5, w * .32, 2).Q(w * .22, -7, w * .13, 1).Q(2, -8, -w * .1, 1).Q(-w * .2, -7, -w * .3, 2).Q(-w * .4, -6, -w / 2, -2).Z();
  ink.fill(pen(p, 2.6)); ink.fill(p, { ink: 0 });
  const c = ink.mask(p);
  ink.fill(p, { clip: c, pat: (X, Y) => hatch(3.2, .35, 1.9)(X, Y) });
  for (const e of [[-w * .46, -4], [-w * .28, 0], [-w * .1, 0], [w * .14, 0], [w * .32, 1], [w * .49, 4]]) ink.stroke(new Path(m).M(4, -h * 1.1).Q(e[0] * .7, -h * .74, ...e), 1.8, { ink: 0, clip: c });
}

// A telephone wire, for being far apart on.
export function wire(ink, y0, sag, { x0 = -10, x1 = 410, weight = 1.8 } = {}) {
  const f = x => y0 + sag * (1 - ((x - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2);
  const p = new Path().M(x0, f(x0)); for (let x = x0 + 6; x <= x1; x += 6) p.L(x, f(x)); ink.stroke(p, weight); return f;
}

// ---------------------------------------------------------------- flowers
// Growth 0..1: shoot, leaves, bud, open. Every stage only adds ink.
export function daisy(ink, x, y, h, g, { lean = 0 } = {}) {
  const t = clamp(g / .45), top = [x + lean * t, y - h * t];
  if (g > 0) ink.stroke(new Path().M(x, y).Q(x - 3, y - h * t * .5, ...top), 2.4);
  if (g > .3) leaf(ink, x - 1, y - h * .3, 22 * clamp((g - .3) / .2, .4), -152, { dark: true });
  if (g > .42) leaf(ink, x, y - h * .46, 19 * clamp((g - .42) / .2, .4), -32, {});
  if (g > .45 && g < .72) { ink.fill(ellipse(top[0], top[1] - 3, 5.5, 7.5)); ink.stroke(new Path().M(top[0] - 2, top[1] - 7).L(top[0] - 1, top[1]), 1, { ink: 0 }); }
  if (g >= .72) {
    const o = clamp((g - .72) / .28, .45), n = 11, r = h * .3 * o;
    const pet = [...Array(n)].map((_, i) => { const m = chain(at(top[0], top[1] - 2), rot(i / n * Math.PI * 2 + .2)); return new Path(m).M(2, -1.5).C(r * .5, -r * .3, r * .95, -r * .24, r, 0).C(r * .95, r * .24, r * .5, r * .3, 2, 1.5).Z(); });
    for (const p of pet) { ink.fill(pen(p, 2)); ink.fill(p, { ink: 0 }); }
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + .2; ink.stroke(new Path().M(top[0] + Math.cos(a) * r * .34, top[1] - 2 + Math.sin(a) * r * .34).L(top[0] + Math.cos(a) * r * .66, top[1] - 2 + Math.sin(a) * r * .66), 1); }
    ink.fill(ellipse(top[0], top[1] - 2, r * .29)); ink.fill(ellipse(top[0] - r * .08, top[1] - 2 - r * .08, r * .08), { ink: 0 });
  }
  return top;
}
export function grass(ink, y, x0, x1, seed = 5, h = 9) {
  const R = rng(seed), p = new Path();
  for (let x = x0; x < x1; x += 3 + R() * 7) { const b = (R() - .5) * 7, l = h * (.5 + R() * .8); p.M(x, y + 1).Q(x + b * .3, y - l * .6, x + b, y - l); }
  ink.stroke(p, t => 1.7 - t * .8);
}
