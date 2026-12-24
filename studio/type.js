// type.js: outline type set directly into one bit.
import { Path, pen, hash, ID, chain, at, rot, scale } from './ink.js';
import FACES from './faces.js';

// Which characters can be set. Anything else is swapped for a near neighbour or
// dropped, never drawn as a box.
const NEAR = { '\u2032': '\u2019', '\u2033': '\u201d', '\u2010': '-', '\u2011': '-', '\u2012': '\u2013', '\u2212': '-', '\u00a0': ' ', '\u2022': '\u00b7', '\t': ' ' };
export function settable(face, text) {
  const g = FACES[face].glyphs; let out = '', lost = [];
  for (let ch of text.normalize('NFC')) {
    if (ch === '\n' || g[ch]) { out += ch; continue; }
    ch = NEAR[ch] ?? ch;
    if (g[ch]) { out += ch; continue; }
    if (/[\u200d\ufe0e\ufe0f\r]/.test(ch)) continue;
    const plain = ch.normalize('NFD').replace(/\p{M}/gu, '');
    if (plain && [...plain].every(c => g[c])) out += plain; else lost.push(ch);
  }
  return { text: out, lost };
}

export function measure(face, text, size, track = 0) {
  const f = FACES[face]; let w = 0, prev = '';
  for (const ch of text) { const g = f.glyphs[ch]; if (!g) continue; w += g[0] + (f.kern[prev + ch] || 0) + track; prev = ch; }
  return (w - (text ? track : 0)) * size / 1000;
}

function glyphPath(d, m) {
  const p = new Path(m);
  if (d) for (const sub of d.split('|')) {
    const n = sub.split(' '); p.M(+n[0], +n[1]);
    for (let i = 2; i < n.length; i += 2) p.L(+n[i], +n[i + 1]);
    p.Z();
  }
  return p;
}

// Place a line. Returns glyph boxes too, so words can arrive one at a time.
// `hand` adds the small irregularities of a real pen: each letter sits a hair
// off the line, and the same letter never sits exactly the same way twice.
export function line(face, text, x, y, size, { track = 0, hand = 0, seed = 1, slope = 0 } = {}) {
  const f = FACES[face], k = size / 1000, out = []; let cx = x, prev = '';
  let n = 0;
  for (const ch of text) {
    const g = f.glyphs[ch]; if (!g) continue;
    cx += (f.kern[prev + ch] || 0) * k;
    const j = hand ? [(hash(n, seed, 1) - .5) * hand, (hash(n, seed, 2) - .5) * hand * 1.4, (hash(n, seed, 3) - .5) * hand * .035] : [0, 0, 0];
    const yy = y + (cx - x) * slope;
    out.push({ ch, x: cx, w: g[0] * k, path: glyphPath(g[1], chain(at(cx + j[0], yy + j[1]), rot(j[2]), scale(k))) });
    cx += (g[0] + track) * k; prev = ch; n++;
  }
  return out;
}
export function setLine(ink, face, text, x, y, size, o = {}) {
  const { align = 'left', weight = 0, ...rest } = o, w = measure(face, text, size, o.track);
  const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  for (const g of line(face, text, x0, y, size, rest)) drawGlyph(ink, g, { weight, ...o });
  return { x: x0, w };
}
export function drawGlyph(ink, g, { ink: v = 1, weight = 0, threshold = .5, clip, pat } = {}) {
  ink.fill(g.path, { ink: v, threshold, clip, pat });
  if (weight) ink.fill(pen(g.path, weight), { ink: v, clip, pat });
}

// Balanced wrapping: minimise raggedness rather than filling greedily, so a
// short message never leaves one orphaned word.
export function wrap(face, text, size, width, { track = 0, max = 99 } = {}) {
  const lines = [];
  for (const para of text.split('\n')) {
    const words = para.split(/ +/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    const n = words.length, w = (i, j) => measure(face, words.slice(i, j).join(' '), size, track);
    const best = Array(n + 1).fill(Infinity), cut = Array(n + 1).fill(0); best[n] = 0;
    for (let i = n - 1; i >= 0; i--) for (let j = i + 1; j <= n; j++) {
      const len = w(i, j); if (len > width) { if (j === i + 1) return null; break; }
      const cost = ((width - len) / width) ** 2 * (j === n ? .5 : 1) + 1.1 + best[j];
      if (cost < best[i]) { best[i] = cost; cut[i] = j; }
    }
    // even the lines out: shrink the measure while the line count holds
    const count = m => { let c = 0, i = 0; while (i < n) { let j = i + 1; if (w(i, j) > m) return 99; while (j < n && w(i, j + 1) <= m) j++; c++; i = j; } return c; };
    let c = 0; for (let i = 0; i < n; i = cut[i]) c++;
    let lo = 0, hi = width; for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; count(mid) <= c ? hi = mid : lo = mid; }
    for (let i = 0; i < n;) { let j = i + 1; while (j < n && w(i, j + 1) <= hi + .01) j++; lines.push(words.slice(i, j).join(' ')); i = j; }
  }
  while (lines.length && !lines.at(-1)) lines.pop();
  return lines.length <= max ? lines : null;
}

// Largest size at which text fits a box.
export function fit(face, text, box, { min = 14, max = 60, leading = 1.12, track = 0, lines = 12 } = {}) {
  for (let size = max; size >= min; size -= size > 30 ? 2 : 1) {
    const l = wrap(face, text, size, box.w, { track, max: lines });
    if (l && ascent(face) * size + (l.length - 1) * size * leading + descent(face) * size <= box.h) return { size, lines: l, leading: size * leading, face, track };
  }
  return null;
}
const METRICS = {};
function metric(face) {
  if (METRICS[face]) return METRICS[face];
  let top = 0, bot = 0;
  for (const ch of 'bdhklHTE') { for (const s of glyphPath(FACES[face].glyphs[ch][1], ID).subs) for (const [, y] of s) top = Math.min(top, y); }
  for (const ch of 'pqgy') { for (const s of glyphPath(FACES[face].glyphs[ch][1], ID).subs) for (const [, y] of s) bot = Math.max(bot, y); }
  return METRICS[face] = [-top / 1000, bot / 1000];
}
export const ascent = f => metric(f)[0], descent = f => metric(f)[1];
export const faces = () => Object.keys(FACES);
