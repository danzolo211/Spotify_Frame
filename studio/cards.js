// cards.js: the quieter pages. Same interface as stories.js, a Film from plain
// facts, but the picture arrives almost whole and simply stays.
import { Ink, Path, W, H, pen, ellipse, rect, roundRect, chain, at, rot, scale, apply, hatch, stipple, hash, rng, lerp, clamp, through } from './ink.js';
import { sparrow } from './sparrow.js';
import { settable, measure, line, setLine, drawGlyph, wrap, fit, ascent, descent } from './type.js';
import { heart, branch, limb, leaf, blossom, tag, seasonOf, star, grass } from './world.js';
import { Film } from './reel.js';
import { Words, clean } from './stories.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// A sprig used as a printer's ornament.
export function sprig(ink, x, y, len = 60, { v = 1 } = {}) {
  for (const d of [-1, 1]) {
    ink.stroke(new Path().M(x + d * 9, y).Q(x + d * len * .55, y - 5, x + d * len, y + 1), t => 1.7 - t * .6, { ink: v });
    for (let k = 0; k < 3; k++) { const t = .3 + k * .25, px = x + d * len * t, py = y - 3; leaf(ink, px, py + 1, 11 - k, d > 0 ? -38 : -142, { dark: true }); leaf(ink, px + d * 3, py + 2, 10 - k, d > 0 ? 40 : 140, {}); }
    ink.fill(ellipse(x + d * (len + 3), y + 1.5, 1.8), { ink: v });
  }
  heart(ink, x, y, 6.5, { a: .08, ink: v });
}

// The first letter as a woodcut block, with a vine that grows a different way for
// each letter and each verse.
export function initial(ink, ch, x, y, s, seed = 1) {
  const box = rect(x, y, s, s); ink.fill(box); const clip = ink.mask(rect(x + 3, y + 3, s - 6, s - 6)), R = rng(seed * 97 + ch.charCodeAt(0));
  ink.stroke(rect(x + 2.5, y + 2.5, s - 5, s - 5), 1, { ink: 0 });
  for (let k = 0; k < 4; k++) {
    const cx = x + (k % 2 ? .82 : .18) * s, cy = y + (k > 1 ? .82 : .18) * s, a0 = R() * 6, dir = R() < .5 ? -1 : 1, p = new Path();
    for (let t = 0; t <= 1; t += .04) { const a = a0 + dir * t * 8, r = s * .24 * (1 - t * .86); const X = cx + Math.cos(a) * r, Y = cy + Math.sin(a) * r; t ? p.L(X, Y) : p.M(X, Y); }
    ink.stroke(p, 1.4, { ink: 0, clip });
    for (let j = 0; j < 4; j++) { const a = a0 + dir * j * 1.5, r = s * .24 * (1 - j * .17), X = cx + Math.cos(a) * r, Y = cy + Math.sin(a) * r; ink.fill(new Path(chain(at(X, Y), rot(a))).M(0, 0).Q(s * .05, -s * .05, s * .12, 0).Q(s * .05, s * .05, 0, 0).Z(), { ink: 0, clip }); }
  }
  // the letter sits on a cleared ground so it always reads first
  const size = s * 1.02, w = measure('fell', ch, size), g = line('fell', ch, x + (s - w) / 2, y + s * .5 + ascent('fell') * size * .5, size)[0];
  if (g) { ink.fill(pen(g.path, 7), { ink: 1, clip: ink.mask(rect(x + 3.5, y + 3.5, s - 7, s - 7)) }); drawGlyph(ink, g, { ink: 0, weight: 1.1 }); }
}

// Set text around a block in the top left corner.
function runAround(face, text, size, box, cut, lead) {
  const words = text.split(/\s+/).filter(Boolean), out = []; let i = 0, y = box.y + ascent(face) * size;
  while (i < words.length) {
    const beside = y - ascent(face) * size < cut.y + cut.h - 1, x = beside ? cut.x + cut.w : box.x, w = box.x + box.w - x; let j = i;
    while (j < words.length && measure(face, words.slice(i, j + 1).join(' '), size) <= w) j++;
    if (j === i || y + descent(face) * size > box.y + box.h) return null;
    out.push({ text: words.slice(i, j).join(' '), x, y }); y += lead; i = j;
  }
  return out;
}

export function verseLayout(text, { min = 17, max = 30, box = { x: 24, y: 46, w: 352, h: 196 } } = {}) {
  const t = clean(text, 'fell').text.replace(/\s+/g, ' '); if (!t) return null;
  const quote = t.match(/^["\u201c\u2018']/)?.[0] ?? '', first = t.slice(quote.length)[0], rest = t.slice(quote.length + 1);
  for (let size = max; size >= min; size--) {
    const lead = size * 1.2, n = size > 23 ? 2 : 3, s = Math.round(ascent('fell') * size + lead * (n - 1) + 2);
    // the first word closes up to its big letter; later lines keep clear of it
    const l = runAround('fell', rest, size, box, { x: box.x, y: box.y, w: s + 9, h: s }, lead);
    if (l && l.length >= n) { const bottom = l.at(-1).y; const dy = Math.max(0, (box.h - (bottom - box.y) - size * .3) / 2); return { quote, size, lines: l.map(q => ({ ...q, y: q.y + dy })), s, first: first.toUpperCase(), x: box.x, y: box.y + dy, bottom: bottom + dy }; }
  }
  return null;
}

export const CARDS = {
  tag: {
    title: 'A tag on the branch', blurb: 'Your words, hung where she\u2019ll see it.', hint: 'Write something small', max: 170, sample: 'Coffee\u2019s on me Saturday. Wear the green sweater.',
    film(c) {
      const f = new Film(), y = 74, words = new Words(c.text, { box: [58, 122, 284, 138], max: 42, beats: 10 });
      const S = (swing, up) => i => { const top = branch(i, { y, season: c.season, twigs: false }); tag(i, 200 + swing, 106, 316, 172, { string: 24, a: swing * -.004, dx: -swing });
        sparrow(i, 'he', { x: 292, y: top(292) + 1, s: .68, face: -1, eye: up ? 'look-down' : 'happy', head: up ? 8 : 0 }); sparrow(i, 'she', { x: 348, y: top(348) + 1, s: .68, face: -1, eye: up ? 'open' : 'happy' }); };
      f.page(S(4, 1), .4); f.next(S(-2, 1), .3); const rest = S(0, 0); f.next(rest, .3);
      for (let k = 1; k <= words.beats; k++) f.next(i => { rest(i); words.draw(i, k); }, .05);
      if (!words.fits) f.lost = true; return f;
    },
  },
  press: {
    title: 'Letterpress', blurb: 'Printed, centred, a little formal. For the lines that matter.', hint: 'A line worth printing', max: 240, sample: 'Of all the rooms in the world, I like the ones you\u2019re in.',
    film(c) {
      const f = new Film(), w = new Words(c.text, { face: 'fell', box: [34, 52, 332, 196], max: 42, min: 17, lines: 9 });
      f.page(i => { sprig(i, 200, 28, 62); sprig(i, 200, 274, 62); w.draw(i); }, 0); return f;
    },
  },
  quiet: {
    title: 'Hardly a word', blurb: 'One small line and a great deal of white.', hint: 'thinking of you', max: 44, sample: 'thinking of you',
    film(c) {
      const f = new Film(), t = clean(c.text).text, size = 27, w = Math.min(330, measure('hand', t, size)); const k = size * Math.min(1, 330 / Math.max(1, measure('hand', t, size)));
      const S = (eye, words) => i => { const g = 268; i.stroke(new Path().M(248, g).Q(320, g - 2, 408, g + 1), 1.6); grass(i, g, 262, 400, 4, 7); const b = sparrow(i, 'he', { x: 326, y: g + 1, s: .82, face: -1, eye, head: eye === 'open' ? 0 : -4 });
        if (words) setLine(i, 'hand', t, 252, 178, k, { align: 'right', hand: .8 }); };
      f.page(S('open', 0), 1.4); f.next(S('happy', 1), 0); f.lost = k < 15; return f;
    },
  },
  postcard: {
    title: 'Postcard', blurb: 'Stamped, postmarked today, and addressed to her.', hint: 'Wish you were here', max: 150, sample: 'Saw a dog in a raincoat and wanted to tell you first.',
    film(c) {
      const f = new Film(), d = c.date, w = new Words(c.text, { box: [24, 34, 206, 226], max: 34, align: 'left', beats: 12, min: 18 }); const name = clean(c.name || 'you').text;
      const base = mark => i => {
        i.stroke(roundRect(8, 8, 384, 284, 5), 1.7); i.stroke(new Path().M(244, 34).L(244, 266), 1.2);
        for (const y of [178, 212, 246]) i.stroke(new Path().M(262, y).L(374, y), 1);
        setLine(i, 'hand', name, 266, 173, Math.min(34, 34 * 104 / Math.max(104, measure('hand', name, 34))), { hand: .8 });
        // the stamp: a sparrow, perforated
        const sx = 304, sy = 24, sw = 68, sh = 82; i.fill(rect(sx, sy, sw, sh)); i.fill(rect(sx + 1.6, sy + 1.6, sw - 3.2, sh - 3.2), { ink: 0 });
        const holes = []; for (let k = 0; k <= 8; k++) { const x = sx + k * sw / 8; holes.push([x, sy], [x, sy + sh]); } for (let k = 0; k <= 10; k++) { const y = sy + k * sh / 10; holes.push([sx, y], [sx + sw, y]); }
        for (const [x, y] of holes) { i.fill(ellipse(x, y, 3), { ink: 1 }); } for (const [x, y] of holes) i.fill(ellipse(x, y, 2.1), { ink: 0 });
        for (const [x, y, ww, hh] of [[sx - 5, sy - 5, sw + 10, 5], [sx - 5, sy + sh, sw + 10, 5], [sx - 5, sy - 5, 5, sh + 10], [sx + sw, sy - 5, 5, sh + 10]]) i.fill(rect(x, y, ww, hh), { ink: 0 });
        const win = rect(sx + 7, sy + 7, sw - 14, sh - 14); i.fill(win); const m = new Ink(); m.fill(win, {}); const b = new Ink(); sparrow(b, 'she', { x: sx + 36, y: sy + sh - 14, s: .54, face: -1 });
        i.fill(rect(sx + 9, sy + 9, sw - 18, sh - 18), { ink: 0 }); for (let n = 0; n < b.px.length; n++) if (m.px[n] && b.px[n]) i.px[n] = 1; i.stroke(new Path().M(sx + 9, sy + sh - 13).L(sx + sw - 9, sy + sh - 13), 1.4);
        setLine(i, 'fell', '1\u00a2', sx + 12, sy + 22, 13, {});
        if (mark) { const cx = 286, cy = 84; i.stroke(ellipse(cx, cy, 25), 1.5); i.stroke(ellipse(cx, cy, 15.5), 1);
          const dd = String(d.getDate()), mm = MONTHS[d.getMonth()]; setLine(i, 'fell', mm, cx, cy - 1, 11, { align: 'center', weight: .3 }); setLine(i, 'fell', dd, cx, cy + 9.5, 12, { align: 'center', weight: .3 });
          for (let k = 0; k < 4; k++) { const p = new Path(), y = cy - 12 + k * 8; for (let x = cx + 26; x < 392; x += 4) { const Y = y + Math.sin(x / 7) * 2.2; x === cx + 26 ? p.M(x, Y) : p.L(x, Y); } i.stroke(p, 1.1); } }
      };
      f.page(base(0), .8); for (let k = 1; k <= w.beats; k++) f.next(i => { base(0)(i); w.draw(i, k); }, .05); f.next(i => { base(1)(i); w.draw(i); }, 0); return f;
    },
  },
  verse: {
    title: 'A verse', blurb: 'An illuminated first letter, then the words a line at a time.', hint: 'Choose a verse, or write your own', max: 420, needsRef: true,
    sample: 'Are not two sparrows sold for a penny? Yet not one of them will fall to the ground apart from the will of your Father.', ref: 'Matthew 10:29',
    film(c) {
      const f = new Film(), L = verseLayout(c.text), ref = clean(c.ref || '', 'fellit').text; if (!L) return f.page(() => {}, 0), f.lost = true, f;
      const S = (n, bird) => i => { initial(i, L.first, L.x, L.y, L.s, L.lines.length);
        if (L.quote) setLine(i, 'fell', L.quote, L.x - 3, L.y + L.size * .72, L.size * 1.15, { align: 'right' });
        if (bird) { sparrow(i, 'he', { x: L.x + 17, y: L.y + 1, s: Math.min(.44, (L.y - 4) / 96), eye: 'look-down', head: 8, ...bird }); }
        L.lines.slice(0, n).forEach((l, k) => { const words = k && !l.text ? '' : l.text; setLine(i, 'fell', words, l.x + (k === 0 && /^[a-z\u2019']/.test(l.text) ? -4 : 0), l.y, L.size, {}); });
        if (n >= L.lines.length && ref) { setLine(i, 'fellit', ref, 376, 284, 19, { align: 'right' }); const w = measure('fellit', ref, 19); heart(i, 376 - w - 14, 278.5, 4.5, {}); } };
      const roomy = L.y > 30; f.page(S(0, roomy && {}), .8); for (let n = 1; n <= L.lines.length; n++) f.next(S(n, roomy && (n === L.lines.length ? { eye: 'happy', head: 0 } : { head: 8 })), .35); return f;
    },
  },
  long: {
    title: 'A longer letter', blurb: 'Several pages. The frame turns them for her, slowly.', hint: 'Take your time', max: 1700,
    sample: 'I was walking home past the bakery and they had the door open, and the whole street smelled like that morning we got lost.\n\nI didn\u2019t buy anything. I just stood there like an idiot, smiling at bread.\n\nI don\u2019t have a point. I wanted you to know that you turn up in the middle of ordinary days, and they stop being ordinary.',
    film(c) { const p = paginate(c.text, c.face || 'typed'), f = new Film({ pages: p.length > 1 });
      p.forEach((pg, n) => f.page(i => { let y = 26 + ascent(pg.face) * pg.size; for (const l of pg.lines) { setLine(i, pg.face, l, 30, y, pg.size, { hand: pg.face === 'hand' ? .8 : .35, seed: n * 40 + y }); y += l ? pg.lead : pg.lead * .62; }
        if (p.length > 1) for (let k = 0; k < p.length; k++) { const x = 200 + (k - (p.length - 1) / 2) * 16; heart(i, x, 288, k === n ? 5 : 3.6, { open: k !== n, line: 1 }); } }, p.length > 1 ? 45 : 0)); return f; },
  },
};

// Break a long letter into pages at paragraph or sentence ends, all at one size.
export function paginate(text, face = 'typed') {
  const t = clean(text, face).text.replace(/\u2665/g, '').replace(/\n{3,}/g, '\n\n'), box = { w: 340, h: 250 };
  const lay = (s, size) => { const lead = size * 1.32, l = []; for (const par of s.split('\n')) { if (!par.trim()) { l.push(''); continue; } let cur = ''; for (const w of par.trim().split(/ +/)) { const n = cur ? cur + ' ' + w : w; if (measure(face, n, size) <= box.w) cur = n; else { if (!cur) return null; l.push(cur); cur = w; } } l.push(cur); } return { l, lead }; };
  const tall = (l, lead) => l.reduce((h, x) => h + (x ? lead : lead * .62), 0);
  for (const size of face === 'hand' ? [25, 23, 21, 19] : [19, 18, 17, 16, 15]) {
    const r = lay(t, size); if (!r) continue; const pages = [];
    if (tall(r.l, r.lead) <= box.h) return [{ face, size, lead: r.lead, lines: r.l }];
    const split = max => { const out = []; let cur = [], h = 0; for (const x of r.l) { const d = x ? r.lead : r.lead * .62; if (h + d > max) { while (!cur.at(-1)) cur.pop(); out.push(cur); cur = []; h = 0; if (!x) continue; } cur.push(x); h += d; } if (cur.some(Boolean)) out.push(cur); return out; };
    pages.push(...split(box.h));
    // even the pages out rather than leaving two lines alone on the last
    for (let m = tall(r.l, r.lead) / pages.length; m < box.h; m += r.lead / 2) { const e = split(m); if (e.length === pages.length) { pages.splice(0, 99, ...e); break; } }
    if (pages.length <= (size > 17 ? 3 : 5)) return pages.map(lines => ({ face, size, lead: r.lead, lines }));
  }
  return [];
}

// His own hand: strokes as he drew them, [[x, y], ...] in page pixels, replayed in
// the order and roughly the pace he made them.
export function drawn(strokes, { width = 3.2, dark = false, beats = 26 } = {}) {
  const f = new Film({ dark }), v = dark ? 0 : 1, len = s => s.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - s[i][0], p[1] - s[i][1]), 14);
  strokes = strokes.filter(s => s.length); if (!strokes.length) return f.page(() => {}, 0);
  const total = strokes.reduce((n, s) => n + len(s), 0), n = Math.max(1, Math.min(beats, Math.ceil(total / 95))), ink = new Ink(); if (dark) ink.clear(1);
  const smooth = s => s.length < 3 ? new Path().M(...s[0]).L(...(s[1] ?? s[0])) : through(s);
  const paint = (s, upto) => { const w = s.w ?? width; if (s.erase) return ink.stroke(smooth(s), w * 4, { ink: 1 - v }); const p = smooth(s); if (upto < 1) { const pts = p.subs[0], k = Math.max(2, Math.ceil(pts.length * upto)); p.subs = [pts.slice(0, k)]; } ink.stroke(p, w, { ink: v }); };
  f.page(ink.clone(), .5); let done = 0, si = 0, part = 0;
  for (let b = 1; b <= n; b++) { const goal = total * b / n; while (si < strokes.length) { const L = len(strokes[si]); if (done + L <= goal + .01) { paint(strokes[si], 1); done += L; si++; } else { const u = (goal - done) / L; if (u > .15 && !strokes[si].erase) paint(strokes[si], u); break; } } f.next(ink.clone(), 0); }
  return f;
}

// ------------------------------------------------------------------ the tree
// Everything he has ever sent, as leaves. It only ever grows. Photographs flower.
// Positions come from the order things arrived, so her leaf never moves.
export function treePlan(n) {
  const limbs = [], R = rng(1029), leaves = [];
  const grow = (x, y, a, len, w, d) => { const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len, bend = (R() - .5) * len * .3; limbs.push({ x, y, x1, y1, cx: (x + x1) / 2 - Math.sin(a) * bend, cy: (y + y1) / 2 + Math.cos(a) * bend, w, d });
    if (d >= 2) for (let k = 0; k < 7; k++) { const t = .15 + k * .14, s = k % 2 ? 1 : -1; leaves.push({ x: lerp(x, x1, t), y: lerp(y, y1, t), a: a + s * (.7 + R() * .5), o: R() }); }
    if (d < 5) { const kids = d === 0 ? 3 : 2; for (let k = 0; k < kids; k++) { const sp = kids === 3 ? (k - 1) * .72 : (k ? 1 : -1) * (.36 + R() * .24); let b = a + sp + (R() - .5) * .16; b = lerp(b, -Math.PI / 2, .06); grow(x1, y1, b, len * (.7 + R() * .14), w * .66, d + 1); } } };
  grow(200, 270, -Math.PI / 2 + .02, 66, 15, 0);
  const inside = leaves.filter(l => l.x > 14 && l.x < 386 && l.y > 12 && l.y < 232).sort((a, b) => a.o - b.o);
  // spread the first leaves out instead of letting chance bunch them
  const out = [], pool = inside.slice(); while (pool.length && out.length < Math.max(n, 40)) { let best = 0, bd = -1; const look = Math.min(pool.length, 60); for (let i = 0; i < look; i++) { let d = 1e9; for (const o of out.slice(-40)) d = Math.min(d, Math.hypot(o.x - pool[i].x, o.y - pool[i].y)); if (d > bd) { bd = d; best = i; } } out.push(pool.splice(best, 1)[0]); }
  return { limbs, leaves: out.concat(pool), max: inside.length };
}
export function tree(ink, items, { season = 'summer', birds = true, plan = treePlan(items.length) } = {}) {
  const g = 270;
  for (const l of [...plan.limbs].sort((a, b) => b.d - a.d)) ink.stroke(new Path().M(l.x, l.y).Q(l.cx, l.cy, l.x1, l.y1), t => Math.max(1.1, lerp(l.w, l.w * .66, t)));
  const root = new Path().M(191, 262).Q(186, 270, 172, 274).L(228, 274).Q(212, 270, 209, 262).Z(); ink.fill(root);
  const m = ink.mask(new Path().M(190, 205).L(210, 205).L(212, 274).L(188, 274).Z()); for (const x of [195, 200, 205]) ink.stroke(new Path().M(x, 214).Q(x + 2, 240, x - 2, 270), 1, { ink: 0, clip: m });
  grass(ink, g + 4, 40, 360, 6, 8); ink.stroke(new Path().M(30, g + 5).Q(200, g + 2, 370, g + 5), 1.4);
  items.forEach((it, n) => { const l = plan.leaves[n % plan.leaves.length]; if (!l) return; const deg = l.a * 180 / Math.PI;
    it === 'photo' ? blossom(ink, l.x, l.y, 8.5, n) : it === 'love' ? heart(ink, l.x, l.y, 5.5, { a: hash(n, 1) - .5 }) : leaf(ink, l.x, l.y, 13 + hash(n, 2) * 3, deg, { dark: n % 2 === 0, lobed: season === 'autumn' }); });
  if (birds) { sparrow(ink, 'he', { x: 306, y: g + 5, s: .5, face: -1, eye: 'look-up', head: -10 }); sparrow(ink, 'she', { x: 344, y: g + 5, s: .5, face: -1, eye: 'look-up', head: -10 }); }
}

export function makeCard(kind, { text = '', date = new Date(), season = seasonOf(date), ...rest } = {}) { Words.overflow = false; const f = CARDS[kind].film({ text, date, season, ...rest }); f.lost = !!f.lost || Words.overflow; return f; }
