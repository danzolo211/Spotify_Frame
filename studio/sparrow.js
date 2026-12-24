// sparrow.js: the two sparrows.
//
// "Are not two sparrows sold for a penny? Yet not one of them will fall to the
// ground outside your Father's care." (Matthew 10:29)
//
// He wears the black cap and bib of a cock house sparrow; she has the plain crown
// and the long pale brow of a hen. Those are the real birds' markings, and they
// are what lets anyone tell the two apart in pure black and white.
//
// Real sparrows move in hops and head-snaps rather than smooth arcs, so two or
// three drawings a second (all this panel can give) is how they truly look.

import { Path, through, ellipse, poly, pen, chain, at, rot, scale, apply, hatch, stipple, hash, clamp, ID } from './ink.js';

const R = Math.PI / 180;

export const POSE = {
  x: 0, y: 0, s: 1, face: 1,       // feet position, size, 1 = looks right
  view: 'side',                    // side | front | back
  tilt: 0,                         // whole body, degrees (positive leans forward)
  head: 0,                         // head nod, degrees (positive looks down)
  neck: [0, 0],                    // head offset
  eye: 'open',                     // open | wide | happy | closed | look-up | look-down | wink
  beak: 'shut',                    // shut | open | sing | kiss
  wing: 'fold',                    // fold | wave | wave2 | up | down | glide | hug | tuck
  tail: 0,                         // degrees, positive lifts
  puff: 0,                         // 0..1 fluffed up (cold, or delighted)
  blush: false, legs: true, crouch: 0,
  hold: null,                      // (ink, matrix) => draws something in the beak
};

export function sparrow(ink, who, pose = {}) {
  const p = { ...POSE, ...pose };
  const base = chain(at(p.x, p.y), scale(p.s * p.face, p.s));
  return (p.view === 'front' ? front : p.view === 'back' ? back : side)(ink, who, p, base);
}

// A shape plus its outline, white inside: lets head and body read as one bird.
function silhouette(ink, shapes, line) {
  for (const s of shapes) ink.fill(pen(s, line * 2), { ink: 1 });
  for (const s of shapes) ink.fill(s, { ink: 0 });
}
const inside = (ink, shapes) => {
  const m = new Uint8Array(ink.w * ink.h);
  for (const s of shapes) ink.cover(s, (x, y, i) => { m[i] = 1; });
  return m;
};
// Soft broken edge of feathers: little ticks that follow the outline.
function ticks(ink, m, pts, len, dir, clip, w = 1) {
  for (const [x, y] of pts) {
    const a = dir * R, path = new Path(m).M(x, y).L(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ink.stroke(path, t => w * (1 - t * .5), { ink: 1, clip });
  }
}

// ------------------------------------------------------------------- side
function side(ink, who, p, base) {
  const he = who === 'he', s = p.s, line = clamp(1.7 * Math.sqrt(s), 1.15, 2.6);
  const drop = p.crouch * 7, fat = 1 + p.puff * .13;
  const B = chain(base, at(0, -20 + drop), rot(p.tilt * R));
  // -- tail
  const T = chain(B, at(-31, -16), rot((-16 - p.tail) * R * -1 + 0));
  const tail = new Path(T).M(6, -7).C(-10, -5, -24, -3, -35, 1).L(-37, 7).L(-33, 7.5).L(-33, 11).C(-20, 10, -8, 10, 7, 9).Z();
  ink.fill(pen(tail, line)); ink.fill(tail, { ink: 0 });
  ink.fill(tail, { ink: 1, pat: he ? (() => true) : undefined });
  for (const k of [2.2, 5.8]) ink.stroke(new Path(T).M(-31, k + 1).Q(-15, k, 0, k - 1), 1, { ink: 0 });

  // -- far leg, near leg
  if (p.legs) leg(ink, base, -4, drop, line, -1);
  // -- body and head
  const body = through([[-33, -21], [-25, -34], [-8, -44], [13, -43], [27 * (1 + p.puff * .08), -29], [28 * fat, -11], [17, 5 + p.puff * 3], [-3, 9 + p.puff * 4], [-22, 3], [-33, -10]].map(([x, y]) => [x * (x < 0 ? 1 + p.puff * .05 : 1), y]), { closed: true, m: B });
  const H = chain(B, at(15 + p.neck[0], -47 + p.neck[1]), rot(p.head * R));
  const hs = 1 + p.puff * .04;
  const head = through([[-22, 5], [-20.5, -9], [-10, -20.5], [4, -22.5], [17, -15.5], [22.5, -3], [19, 10], [7, 18], [-9, 18]].map(([x, y]) => [x * hs, y * hs]), { closed: true, m: H });
  silhouette(ink, p.beak === 'none' ? [body] : [body, head], line);
  const clip = inside(ink, [body, head]), headClip = inside(ink, [head]);

  // -- breast: a few strokes of shade, more when fluffed
  ticks(ink, B, [[-6, 4], [2, 5.5], [10, 4], [17, 0], [22, -6], [-14, 2]], 5, -128, clip, 1.1);
  ticks(ink, B, [[6, -3], [14, -6], [-2, -2]], 4, -128, clip, 1);
  if (p.puff > .3) ticks(ink, B, [[24, -16], [20, -22], [12, -14], [4, -10], [22, 2]], 4.5, -120, clip, 1);

  // -- back: dark streaks from nape to tail
  const mantle = through([[-34, -19], [-26, -33], [-10, -43], [4, -46], [2, -36], [-12, -31], [-24, -20]], { closed: true, m: B });
  ink.fill(mantle, { clip, pat: he ? hatch(3.4, .5, 2.2) : hatch(3.6, .5, 1.35) });

  wingSide(ink, B, p, he, line, clip);

  // -- head markings
  if (he) {
    // cap sweeps from the beak over the crown to the nape
    const cap = through([[17, -13], [20, -8], [11, -10.5], [0, -10], [-9, -4], [-15, 6], [-23, 14], [-28, 0], [-22, -16], [-8, -27], [8, -27]], { closed: true, m: H });
    ink.fill(cap, { clip: headClip });
    ink.stroke(new Path(H).M(9, -17.5).Q(-2, -19.5, -11, -12.5), 1, { ink: 0, clip: headClip });
    ink.stroke(new Path(H).M(-3, -14).Q(-12, -10.5, -17, -1), 1, { ink: 0, clip: headClip });
    // bib runs from the chin down the breast
    const bib = through([[21, 3], [14, 4.5], [9, 10], [7, 19], [10, 27], [18, 27], [25, 18], [26, 8]], { closed: true, m: H });
    ink.fill(bib, { clip });
    ink.stroke(new Path(H).M(20, 2.5).L(11, 1), 1.5, { clip: headClip });          // lores
  } else {
    const crown = through([[18, -14], [10, -15.5], [0, -14.5], [-9, -9], [-15, 0], [-21, 9], [-27, -2], [-21, -16], [-8, -27], [9, -27]], { closed: true, m: H });
    ink.fill(crown, { clip: headClip, pat: hatch(3, -.55, 1.55) });
    // a fine line behind the eye makes the pale brow
    ink.stroke(new Path(H).M(1, -2.5).Q(-8, -2, -16, 6.5), t => 2.1 - t, { clip: headClip });
    ticks(ink, H, [[12, 13], [6, 15.5], [16, 9]], 3.2, 140, clip, 1);
  }
  beakSide(ink, H, p, line);
  eye(ink, H, 8.2, -4.2, p.eye, 1, s);
  if (p.blush) for (let i = 0; i < 3; i++) ink.stroke(new Path(H).M(1 + i * 3.4, 8.6).L(-.8 + i * 3.4, 12.6), 1.1, { clip: headClip });
  if (p.legs) leg(ink, base, 7, drop, line, 1);
  if (p.wing === 'hug') wingHug(ink, B, he, line);
  const tip = apply(H, [36, 1]);
  if (p.hold) p.hold(ink, tip, p);
  return { beak: tip, head: apply(H, [0, -2]), top: apply(H, [0, -26]), breast: apply(B, [24, -12]), wing: apply(B, [-6, -18]) };
}

function leg(ink, base, x, drop, line, near) {
    const m = chain(base, at(x, 0));
  ink.stroke(new Path(m).M(-2.5, -15 + drop).L(1.5, -1), line * .95);
  ink.stroke(new Path(m).M(-5, 0).L(8, -.2), line * .85);
  ink.stroke(new Path(m).M(1.5, -.6).L(6.4, -3), line * .7);
}

function beakSide(ink, H, p, line) {
  const open = { shut: 0, open: 8, sing: 15, kiss: 0 }[p.beak] ?? 0;
  if (p.beak === 'none') return;
  if (open) {
    const up = chain(H, at(20, -1), rot(-open * R)), lo = chain(H, at(19.5, 2.5), rot(open * 1.25 * R));
    ink.fill(new Path(up).M(-1, -5.6).Q(9, -4.6, 14, 1.2).L(-1, 1.8).Z());
    ink.fill(new Path(lo).M(-1, -1).L(10.5, -.6).Q(5, 4.4, -1.5, 3.6).Z());
  } else {
    const k = p.beak === 'kiss' ? 2 : 0;
    ink.fill(new Path(H).M(19.5, -6.6).Q(30 + k, -5.4, 35 + k, 1.4).Q(28, 6, 19, 5.4).Z());
    ink.stroke(new Path(H).M(20.5, .5).Q(27, -.4, 32, 1.1), 1, { ink: 0 });
  }
}

export function eye(ink, H, x, y, kind, dir = 1, s = 1) {
  const m = chain(H, at(x, y)), w = clamp(2 * Math.sqrt(s), 1.4, 2.8) / 1;
  if (kind === 'happy') return ink.fill(pen(ellipse(0, 2.4, 4.4, 4.6, m, Math.PI * 1.08, Math.PI * 1.92), w), {});
  if (kind === 'closed') return ink.fill(pen(ellipse(0, -1.6, 4.4, 3.6, m, Math.PI * .1, Math.PI * .9), w), {});
  if (kind === 'wink') return ink.fill(pen(new Path(m).M(-4, 1.8).L(1.5, 0).L(-3.6, -2), w));
  const r = kind === 'wide' ? 5.6 : 4.7;
  ink.fill(ellipse(0, 0, r + 1.7, r + 1.7, m), { ink: 0 });
  ink.fill(ellipse(0, 0, r, r * 1.04, m), { ink: 1 });
  const g = { 'look-up': [.6, -2.4], 'look-down': [1, 1.2], 'look-back': [-1.9, -1.2] }[kind] ?? [1.5, -1.6];
  ink.fill(ellipse(g[0], g[1], Math.max(1.35, 1 / s), Math.max(1.35, 1 / s), m), { ink: 0, threshold: .34 });
}

// Folded wing: dark, cut with white feather lines, one white bar at the shoulder.
function wingSide(ink, B, p, he, line, clip) {
  const kind = p.wing;
  if (kind === 'hug') return;
  if (kind === 'fold' || kind === 'tuck') {
    const wing = through([[8, -31], [14, -20], [8, -7], [-10, -2], [-30, -7], [-45, -13.5], [-33, -21], [-18, -31], [-4, -36]], { closed: true, m: B, tension: .5 });
    ink.fill(pen(wing, 3.4), { ink: 0, clip });
    ink.fill(pen(wing, line));
    ink.fill(wing, { ink: 0 });
    const wc = inside(ink, [wing]);
    ink.fill(wing, { clip: wc, pat: he ? null : hatch(3.2, .32, 1.75) });
    const cut = he ? 0 : 1;
    if (he) {
      for (const [a, b, c] of [[[-39, -13], [-22, -8.5], [2, -10]], [[-36, -16], [-20, -13], [5, -15.5]], [[-31, -19.5], [-17, -17.5], [6, -20]]])
        ink.stroke(new Path(B).M(...a).Q(...b, ...c), 1, { ink: cut, clip: wc });
    } else {
      ink.stroke(new Path(B).M(-40, -13).Q(-20, -6.5, 4, -10), 1.2, { clip: wc });
      ink.stroke(new Path(B).M(-34, -18).Q(-17, -14, 7, -17), 1.2, { clip: wc });
    }
    // shoulder scallops and the white wing bar
    ink.stroke(new Path(B).M(11, -17).Q(-2, -20, -9, -34), 2.6, { ink: 0, clip: wc });
    ink.stroke(new Path(B).M(13, -22).Q(4, -24, -1, -35), 1, { ink: 0, clip: wc });
    return;
  }
  // A raised wing is one blade: leading edge first, then feather tips back to
  // the shoulder, cut with white lines the way a wood engraver would.
  const W = {
    wave: { lead: [[2, -27], [-3, -44], [-8, -62], [-17, -78]], tips: [[-27, -70], [-36, -59], [-41, -47], [-40, -35], [-31, -26]], back: [-14, -20] },
    wave2: { lead: [[4, -27], [2, -45], [4, -63], [2, -82]], tips: [[-10, -77], [-21, -67], [-29, -55], [-32, -41], [-28, -29]], back: [-13, -20] },
    up: { lead: [[6, -28], [0, -50], [-9, -72], [-24, -92]], tips: [[-36, -83], [-46, -71], [-52, -57], [-52, -43], [-42, -31]], back: [-20, -19] },
    down: { lead: [[7, -26], [9, -8], [4, 12], [-9, 30]], tips: [[-20, 24], [-29, 14], [-35, 3], [-36, -9], [-31, -19]], back: [-20, -28] },
    glide: { lead: [[8, -30], [-12, -40], [-36, -44], [-62, -42]], tips: [[-61, -32], [-54, -24], [-45, -18], [-34, -14], [-23, -13]], back: [-10, -15] },
  }[kind];
  blade(ink, B, W, he, line);
}
function blade(ink, m, { lead, tips, back }, he, line) {
  const root = lead[0], path = through(lead, { m });
  const edge = [lead.at(-1), ...tips], out = path.subs[0], P = new Path(m);
  for (let i = 1; i < edge.length; i++) {
    const [ax, ay] = edge[i - 1], [bx, by] = edge[i], mx = (ax + bx) / 2, my = (ay + by) / 2;
    const ux = mx - root[0], uy = my - root[1], d = Math.hypot(ux, uy);
    if (i === 1) P.M(ax, ay);
    // each feather bulges outward, then nicks back in
    P.Q(ax + (bx - ax) * .35 + ux / d * 7, ay + (by - ay) * .35 + uy / d * 7, bx, by);
  }
  out.push(...P.subs[0].slice(1), apply(m, back), out[0]);
  ink.fill(pen(path, line * 1.15)); ink.fill(path, { ink: 0 });
  const wc = inside(ink, [path]);
  ink.fill(path, { pat: he ? null : hatch(3.2, .32, 1.7) });
  for (let i = 1; i < edge.length - 1; i++) {
    const [x, y] = edge[i], q = .4;
    if (!he) ink.stroke(new Path(m).M(x, y).Q(x + (root[0] - x) * .5 + 2, y + (root[1] - y) * .45, x + (root[0] - x) * (1 - q * .55), y + (root[1] - y) * (1 - q * .55)), 3.4, { ink: 0, clip: wc });
    ink.stroke(new Path(m).M(x, y).Q(x + (root[0] - x) * .5 + 2, y + (root[1] - y) * .45, x + (root[0] - x) * (1 - q * .55), y + (root[1] - y) * (1 - q * .55)), 1.15, { ink: he ? 0 : 1, clip: wc });
  }
  // coverts: a pale bar across the shoulder
  const c = lead[1], b = back;
  ink.stroke(new Path(m).M(c[0], c[1]).Q((c[0] + b[0]) / 2 + 3, (c[1] + b[1]) / 2 + 5, b[0] - 7, b[1] - 3), 2.2, { ink: 0, clip: wc });
}
function wingHug(ink, B, he, line) {
  const wing = through([[-2, -34], [12, -33], [28, -26], [40, -14], [45, -3], [36, -3], [22, -8], [6, -12], [-6, -20]], { closed: true, m: B });
  ink.fill(pen(wing, 4), { ink: 0 }); ink.fill(pen(wing, line)); ink.fill(wing, { ink: 0 });
  const wc = inside(ink, [wing]);
  ink.fill(wing, { pat: he ? null : hatch(3.2, .32, 1.75) });
  for (const [a, b, c] of [[[41, -5], [28, -14], [4, -19]], [[38, -11], [26, -20], [4, -24]], [[31, -19], [20, -26], [3, -29]]])
    ink.stroke(new Path(B).M(...a).Q(...b, ...c), 1.1, { ink: he ? 0 : 1, clip: wc });
}

// ------------------------------------------------------------------ front
function front(ink, who, p, base) {
  const he = who === 'he', s = p.s, line = clamp(1.7 * Math.sqrt(s), 1.15, 2.6), drop = p.crouch * 7;
  const f = 1 + p.puff * .12;
  const B = chain(base, at(0, -11 + drop), rot(p.tilt * R));
  if (p.legs && drop < 9) for (const x of [-9, 9]) {
    const m = chain(base, at(x, 0));
    ink.stroke(new Path(m).M(0, -12 + drop).L(0, -1), line);
    for (const t of [-5, 0, 5]) ink.stroke(new Path(m).M(0, -1.4).L(t, 1.4), line * .75);
  }
  const body = through([[-20, -48], [-32 * f, -36], [-37 * f, -19], [-27 * f, -2], [0, 4 + p.puff * 2], [27 * f, -2], [37 * f, -19], [32 * f, -36], [20, -48]], { closed: true, m: B });
  const H = chain(B, at(p.neck[0], -48 + p.neck[1]), rot(p.head * R));
  const head = through([[-25, 4], [-24, -11], [-13, -23], [0, -26], [13, -23], [24, -11], [25, 4], [15, 17], [0, 20], [-15, 17]], { closed: true, m: H });
  const wing = (d, spread) => {
    const w = spread
      ? through([[d * 25, -42], [d * 41, -53], [d * 52, -69], [d * 58, -58], [d * 55, -40], [d * 43, -25], [d * 28, -20]], { closed: true, m: B })
      : through([[d * 24, -41], [d * 36 * f, -35], [d * 41 * f, -18], [d * 35 * f, -3], [d * 29 * f, -13], [d * 27, -28]], { closed: true, m: B });
    return w;
  };
  const spreadL = p.wing === 'wave' || p.wing === 'up', spreadR = p.wing === 'up' || p.wing === 'wave2';
  const wings = [wing(-1, spreadL), wing(1, spreadR)];
  const drawWing = (w, d, spread) => {
    ink.fill(pen(w, line * 1.2)); ink.fill(w, { ink: 0 });
    const wc = inside(ink, [w]);
    ink.fill(w, { pat: he ? null : hatch(3.2, d * .5 + 1.2, 1.6) });
    const lines = spread ? [[[30, -33], [43, -43], [53, -61]], [[29, -28], [43, -35], [56, -49]]] : [[[31, -36], [36, -22], [34, -6]], [[28, -32], [32, -21], [31, -10]]];
    for (const [a, b, c] of lines) ink.stroke(new Path(B).M(d * a[0], a[1]).Q(d * b[0], b[1], d * c[0], c[1]), 1.1, { ink: he ? 0 : 1, clip: wc });
  };
  if (spreadL) drawWing(wings[0], -1, true); if (spreadR) drawWing(wings[1], 1, true);
  silhouette(ink, [body, head], line);
  const clip = inside(ink, [body, head]), hc = inside(ink, [head]);
  if (!spreadL) drawWing(wings[0], -1, false); if (!spreadR) drawWing(wings[1], 1, false);
  ticks(ink, B, [[-12, -2], [-4, 0], [5, 0], [13, -2], [-19, -8], [19, -8], [-8, -9], [8, -9], [0, -8]], 4.4, -90, clip, 1.1);
  for (const d of [-1, 1]) ink.fill(through([[d * 30 * f, -34], [d * 22, -22], [d * 21, -8], [d * 29 * f, 2], [d * 40 * f, -14]], { closed: true, m: B }), { clip, pat: he ? hatch(3.6, d * .9, 1.2) : hatch(4.4, d * .9, 1) });
  if (he) {
    const cap = through([[-26, 2], [-20, -5], [-10, -10], [0, -5], [10, -10], [20, -5], [26, 2], [27, -16], [12, -29], [-12, -29], [-27, -16]], { closed: true, m: H });
    ink.fill(cap, { clip: hc });
    for (const d of [-1, 1]) ink.stroke(new Path(H).M(d * 4, -20).Q(d * 14, -18, d * 19, -9), 1, { ink: 0, clip: hc });
    const bib = through([[-5, 9], [0, 8], [5, 9], [9, 15], [10, 22], [5, 27], [0, 29], [-5, 27], [-10, 22], [-9, 15]], { closed: true, m: H });
    ink.fill(bib, { clip });
  } else {
    const crown = through([[-9, -16], [0, -10], [9, -16], [18, -14], [24, -9], [14, -26], [-14, -26], [-24, -9], [-18, -14]], { closed: true, m: H });
    ink.fill(crown, { clip: hc, pat: (x, y) => hatch(3, .55, 1.5)(x, y) });
    for (const d of [-1, 1]) ink.stroke(new Path(H).M(d * 16, -2).Q(d * 21, -1, d * 25, 5), t => 2 - t, { clip: hc });
    ticks(ink, H, [[-6, 19], [0, 21], [6, 19], [-10, 24], [10, 24], [0, 27]], 3.2, 90, clip, 1);
  }
  const bo = p.beak === 'open' || p.beak === 'sing';
  ink.fill(new Path(H).M(-7, 0).Q(0, -5.6, 7, 0).Q(4.6, 6, 0, bo ? 7 : 10.5).Q(-4.6, 6, -7, 0).Z());
  if (bo) ink.fill(new Path(H).M(-4, 8.4).Q(0, 16.5, 4, 8.4).Z()); else ink.stroke(new Path(H).M(-5, 2).Q(0, 4.8, 5, 2), 1, { ink: 0 });
  eye(ink, H, -13, -3, p.eye === 'wink' ? 'open' : p.eye, 1, s);
  eye(ink, H, 13, -3, p.eye, 1, s);
  if (p.blush) for (const d of [-1, 1]) for (let i = 0; i < 3; i++) ink.stroke(new Path(H).M(d * 17 + (i - 1) * 3.2 + 1, 5).L(d * 17 + (i - 1) * 3.2 - 1, 9), 1.1, { clip: hc });
  const tip = apply(H, [0, 6]);
  if (p.hold) p.hold(ink, tip, p);
  return { beak: tip, head: apply(H, [0, -4]), top: apply(H, [0, -28]), breast: apply(B, [0, -20]) };
}

// ------------------------------------------------------------------- back
// Seen from behind, looking out at something bigger than both of them.
function back(ink, who, p, base) {
  const he = who === 'he', s = p.s, line = clamp(1.7 * Math.sqrt(s), 1.15, 2.6);
  const f = 1 + p.puff * .1, B = chain(base, at(0, -6), rot(p.tilt * R));
  const tail = new Path(B).M(-7, -8).L(-8, 24).L(-2.5, 21).L(0, 25).L(3, 21).L(8, 24).L(7, -8).Z();
  const body = through([[-20, -56], [-31 * f, -36], [-34 * f, -18], [-24 * f, 0], [0, 4], [24 * f, 0], [34 * f, -18], [31 * f, -36], [20, -56]], { closed: true, m: B });
  const H = chain(B, at(p.neck[0], -55 + p.neck[1]), rot(p.head * R));
  const head = through([[-24, 4], [-23, -11], [-13, -22], [0, -25], [13, -22], [23, -11], [24, 4], [14, 16], [0, 18], [-14, 16]], { closed: true, m: H });
  silhouette(ink, [body, head], line);
  const clip = inside(ink, [body, head]), hc = inside(ink, [head]);
  ink.fill(body, { clip, pat: he ? hatch(3.4, 1.5707, 2.1) : hatch(3.6, 1.5707, 1.25) });
  for (const d of [-1, 1]) {
    const w = through([[d * 20, -50], [d * 35 * f, -34], [d * 37 * f, -16], [d * 24 * f, 2], [d * 2, 11], [d * 7, -6], [d * 13, -28]], { closed: true, m: B });
    ink.fill(pen(w, 3), { ink: 0 }); ink.fill(pen(w, line)); ink.fill(w, { ink: 0 });
    const wc = inside(ink, [w]);
    ink.fill(w, { pat: he ? null : hatch(3.2, d * .5 + 1.2, 1.7) });
    for (const [a, b, c] of [[[30, -34], [31, -12], [9, 6]], [[25, -38], [25, -16], [9, 0]], [[20, -40], [19, -20], [10, -6]]])
      ink.stroke(new Path(B).M(d * a[0], a[1]).Q(d * b[0], b[1], d * c[0], c[1]), 1.1, { ink: he ? 0 : 1, clip: wc });
    ink.stroke(new Path(B).M(d * 14, -34).Q(d * 24, -32, d * 34, -24), 2.4, { ink: 0, clip: wc });
  }
  ink.fill(pen(tail, line)); ink.fill(tail, { ink: 0 }); ink.fill(tail, { pat: he ? null : hatch(3.2, 1.5707, 1.6) });
  ink.stroke(new Path(B).M(0, 0).L(0, 21), 1, { ink: he ? 0 : 1 });
  ink.fill(pen(head, 2.6), { ink: 0, clip }); ink.fill(head, { ink: 0 });
  if (he) {
    ink.fill(head, {});
    for (const [d, y] of [[-1, 0], [1, 0]]) ink.stroke(new Path(H).M(d * 7, -20).Q(d * 14, -6, d * 9, 13), 1, { ink: 0, clip: hc });
    for (const d of [-1, 1]) ink.fill(through([[d * 25, -4], [d * 19, 2], [d * 17, 11], [d * 22, 16], [d * 28, 8]], { closed: true, m: H }), { ink: 0, clip: hc });
  } else {
    ink.fill(head, { pat: hatch(3, 1.5707, 1.5) });
    for (const d of [-1, 1]) ink.fill(through([[d * 25, -12], [d * 20, -8], [d * 17, 6], [d * 20, 15], [d * 28, 8]], { closed: true, m: H }), { ink: 0, clip: hc });
  }
  ink.stroke(head, line);
  return { beak: apply(H, [0, 0]), head: apply(H, [0, -4]), top: apply(H, [0, -28]), breast: apply(B, [0, -20]) };
}
