// photo.js: photographs for a page with two colours (or four).
//
// What makes faces grainy on e-ink is not the dithering so much as what is fed
// to it: skin lands in the mid tones, where error diffusion is at its noisiest,
// and the light on a cheek becomes a scatter of dots. So the work happens before:
//
//   1. find the faces, and frame the picture around them
//   2. shrink in linear light, so fine detail keeps its true brightness
//   3. grey the way portrait film did, leaning on red, which is kind to all skin
//   4. set the exposure from the faces, not the background
//   5. split light from detail (a guided filter), calm the first, keep the second
//   6. diffuse the error, with clean whites and a little blue noise to break worms
//
// Nothing here moves, smooths over or repaints a feature; it is a darkroom.
// Everything runs on the phone. No picture is ever sent anywhere to be processed.
import { W, H, Ink, ellipse, Path, hash, clamp, lerp } from './ink.js';
import { Film } from './reel.js';
import { measure, setLine, wrap } from './type.js';
import { clean } from './stories.js';
import pico from './vendor/pico.js';

const toLinear = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const toTone = v => v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055;

// -------------------------------------------------------------------- faces
let classify = null;
export function loadFaceFinder(bytes) { classify = pico.unpack_cascade(new Int8Array(bytes)); }
export function findFaces(img) {
  if (!classify) return [];
  const k = Math.min(1, 520 / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k), g = new Uint8Array(w * h), step = 1 / k;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (Math.min(img.height - 1, y * step | 0) * img.width + Math.min(img.width - 1, x * step | 0)) * 4; g[y * w + x] = .3 * img.data[i] + .59 * img.data[i + 1] + .11 * img.data[i + 2]; }
  const d = pico.run_cascade({ pixels: g, nrows: h, ncols: w, ldim: w }, classify, { shiftfactor: .08, minsize: Math.max(18, Math.min(w, h) * .05), maxsize: Math.max(w, h), scalefactor: 1.08 });
  return pico.cluster_detections(d, .2).filter(q => q[3] > 12).map(([r, c, s, q]) => ({ x: c * step, y: r * step, r: s * step / 2, q })).sort((a, b) => b.r - a.r).filter((f, i, a) => f.r > a[0].r * .3);
}

// --------------------------------------------------------------------- crop
// The largest rectangle of this shape that treats the faces well.
export function autoCrop(img, faces, aspect, zoom) {
  const { width: iw, height: ih } = img; let w = Math.min(iw, ih * aspect), h = w / aspect;
  if (!faces.length) return fence(img, { x: (iw - w) / 2, y: (ih - h) * .42, w, h });
  const x0 = Math.min(...faces.map(f => f.x - f.r * 1.5)), x1 = Math.max(...faces.map(f => f.x + f.r * 1.5)), y0 = Math.min(...faces.map(f => f.y - f.r * 1.75)), y1 = Math.max(...faces.map(f => f.y + f.r * 2.1));
  // One or two people fill a good part of the page; a crowd stays a crowd.
  const room = zoom ?? (faces.length === 1 ? 1.45 : 1.18), nw = Math.max((x1 - x0) * room, (y1 - y0) * room * aspect, 340); w = Math.min(w, nw); h = w / aspect;
  return fence(img, { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h * .47, w, h });
}
export const fence = (img, c) => ({ w: c.w, h: c.h, x: clamp(c.x, 0, Math.max(0, img.width - c.w)), y: clamp(c.y, 0, Math.max(0, img.height - c.h)) });

// --------------------------------------------------------------------- tone
function shrink(img, c, w, h) {
  const out = new Float32Array(w * h), D = img.data, L = toLinear, sx = c.w / w, sy = c.h / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X0 = c.x + x * sx, X1 = X0 + sx, Y0 = c.y + y * sy, Y1 = Y0 + sy; let s = 0, n = 0;
    for (let v = Y0 | 0; v < Y1; v++) for (let u = X0 | 0; u < X1; u++) {
      const a = Math.min(X1, u + 1) - Math.max(X0, u), b = Math.min(Y1, v + 1) - Math.max(Y0, v), k = a * b; if (k <= 0) continue;
      const i = (Math.min(img.height - 1, v) * img.width + Math.min(img.width - 1, u)) * 4; s += k * (.42 * L[D[i]] + .48 * L[D[i + 1]] + .10 * L[D[i + 2]]); n += k;
    }
    out[y * w + x] = toTone(s / n);
  }
  return out;
}
function box(a, w, h, r) {                       // running mean, both ways
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) { let s = 0, n = 0; for (let x = -r; x < w; x++) { if (x + r < w) { s += a[y * w + x + r]; n++; } if (x - r - 1 >= 0) { s -= a[y * w + x - r - 1]; n--; } if (x >= 0) t[y * w + x] = s / n; } }
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = -r; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; n++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; n--; } if (y >= 0) o[y * w + x] = s / n; } }
  return o;
}
// He, Sun and Tang's guided filter: smooths light, stops at edges.
function guided(a, w, h, r, eps) {
  const m = box(a, w, h, r), v = box(a.map(x => x * x), w, h, r), A = new Float32Array(a.length), B = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) { const s = Math.max(0, v[i] - m[i] * m[i]); A[i] = s / (s + eps); B[i] = m[i] * (1 - A[i]); }
  const p = box(A, w, h, r), q = box(B, w, h, r); return a.map((x, i) => p[i] * x + q[i]);
}
const quantile = (a, q) => { const s = Float32Array.from(a).sort(); return s[clamp(Math.round(q * (s.length - 1)), 0, s.length - 1)]; };

// Returns tones 0 (black) .. 1 (paper), and how much each pixel belongs to a face.
export function develop(img, crop, { w = W, h = H, faces = [], light = 0, contrast = 0, quiet = .5, levels = 4 } = {}) {
  // Two tones need more help than four: skin nearer to paper, features cut deeper.
  const two = levels === 2;
  let L = shrink(img, crop, w, h); const k = w / crop.w;
  const near = faces.map(f => ({ x: (f.x - crop.x) * k, y: (f.y - crop.y) * k, r: f.r * k })).filter(f => f.x > 0 && f.y > 0 && f.x < w && f.y < h);
  const face = new Float32Array(w * h), body = new Float32Array(w * h).fill(near.length ? 0 : 1), skin = [];
  for (const f of near) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x - f.x) / (f.r * 1.05), dy = (y - f.y) / (f.r * 1.3), d = Math.hypot(dx, dy), i = y * w + x; face[i] = Math.max(face[i], clamp((1.25 - d) / .5));
    if (Math.hypot(x - f.x, y - f.y) < f.r * .55) skin.push(L[i]);
    // roughly where hair and shoulders are: this only decides what counts as background
    const by = (y - f.y) / f.r, half = by < 1 ? 1.5 : Math.min(3.4, 1.1 + (by - .8) * 1.5); body[i] = Math.max(body[i], by > -1.9 ? clamp((half + .6 - Math.abs(x - f.x) / f.r) / .9) * clamp((by + 2.1) / .5) : 0);
  }
  // noise first, gently, while the tones are still true
  const calm = guided(L, w, h, 2, .0006); L = L.map((v, i) => lerp(calm[i], v, .55));
  // Exposure: stretch to the picture's own black and white, then bring the faces
  // most of the way to where they print cleanly. Some of the difference between
  // people is always kept: a face is lit, never lightened to match another.
  const lo = quantile(L, .008), hi = Math.max(lo + .2, quantile(L, .992)); L = L.map(v => clamp((v - lo) / (hi - lo), 0, 1.05));
  const mid = skin.length > 20 ? (quantile(skin, .5) - lo) / (hi - lo) : quantile(L, .5), want = (skin.length > 20 ? lerp(clamp(mid, .12, .9), two ? .8 : .68, two ? .74 : .66) : lerp(clamp(mid, .15, .85), two ? .6 : .55, .55)) + light * .16;
  const gamma = clamp(Math.log(clamp(want, .2, .9)) / Math.log(clamp(mid, .05, .95)), .3, 1.7); L = L.map(v => Math.max(0, v) ** gamma);
  const base = guided(L, w, h, Math.round(w / 26), .012), fine = guided(L, w, h, 3, .002), out = new Float32Array(w * h), push = 1 + contrast * .35;
  for (let i = 0; i < L.length; i++) {
    const f = face[i], b = body[i], m = base[i], s = (two ? lerp(m, m * m * (3 - 2 * m), .62) - .5 : (m - .5) * .96) * (1 + contrast * .22) + (two ? .5 : .51), big = fine[i] - base[i], small = L[i] - fine[i];
    // the background keeps its shapes and loses its fuss
    const calmBack = near.length ? lerp(1 - quiet * .75, 1, b) : 1; let v = s + big * (lerp(1.32, two ? 1.9 : 1.32, f) * push) * calmBack + small * lerp(two ? 2 : 1.5, two ? 3 : 1.8, f) * push * lerp(calmBack, 1, .2);
    if (near.length && quiet > .5) v = lerp(v + quiet * .16 * (1 - v) * clamp((v - .15) / .3), v, b);
    out[i] = v;
  }
  return { tone: out, face, body, w, h, faces: near };
}

// ---------------------------------------------------------------- halftones
// Error diffusion between `levels` tones. Returns 0 (paper) .. levels - 1 (ink).
export function diffuse(t, w, h, levels = 2) {
  const e = new Float32Array((w + 4) * (h + 2)), out = new Uint8Array(w * h), n = levels - 1, W4 = w + 4;
  // What a tone reads as on the panel. Two-tone dots are averaged by the eye in
  // linear light; pure linear would be far too dark on paper this grey, so meet halfway.
  const lin = levels === 2 ? v => lerp(v, v ** 2.2, .3) : v => v;
  for (let y = 0; y < h; y++) { const d = y & 1 ? -1 : 1; for (let j = 0; j < w; j++) {
    const x = d > 0 ? j : w - 1 - j, i = y * w + x, k = y * W4 + x + 2; let v = t[i];
    // clean paper in the highlights, solid ink in the shadows: no stray dots on a cheek
    v = levels === 2 ? (v > .93 ? 1 : v < .1 ? 0 : v) : v > .97 ? 1 : v < .075 ? 0 : v; const p = lin(clamp(v)), want = p + e[k];
    const edge = (hash(x, y, 11) - .5) * (levels === 2 ? .22 : .10) * (1 - Math.abs(p * 2 - 1)), q = v === 1 ? n : v === 0 ? 0 : clamp(Math.round((want + edge) * n), 0, n); out[i] = n - q;
    const err = v === 1 || v === 0 ? 0 : clamp(want - q / n, -.6, .6); e[k + d] += err * 7 / 16; e[k + W4 - d] += err * 3 / 16; e[k + W4] += err * 5 / 16; e[k + W4 + d] += err / 16;
  } }
  return out;
}
// Engraving: the light decides how thick each line is cut.
export function engrave(t, w, h, { gap = 4, angle = .62 } = {}) {
  const c = Math.cos(angle), s = Math.sin(angle), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = clamp(t[y * w + x]), i = y * w + x, bend = Math.sin(y / 46) * 3 + (v - .5) * 3;
    const a = Math.abs((((x * s + y * c + bend) / gap % 1) + 1) % 1 - .5) * 2, b = Math.abs((((x * s - y * c) / gap % 1) + 1) % 1 - .5) * 2, k = 1 - v;
    out[i] = v < .03 ? 1 : a < k * 1.5 - .1 ? 1 : k > .62 && b < (k - .62) * 2 ? 1 : 0; }
  return out;
}

// ------------------------------------------------------------------ layouts
export const LOOKS = { natural: 'Natural', quiet: 'Quiet background', engraved: 'Engraved' };
export const SHAPES = { full: { title: 'Whole page', box: [0, 0, 400, 300] }, print: { title: 'With a note', box: [22, 18, 356, 222] }, oval: { title: 'Cameo', box: [98, 14, 204, 240] } };
export const shapeAspect = s => SHAPES[s].box[2] / SHAPES[s].box[3];

// img: { data, width, height } (RGBA). Returns a Film, with .preview pieces.
export function photo(img, { shape = 'full', look = 'natural', crop, faces = findFaces(img), light = 0, contrast = 0, caption = '', grey = true, steps = 9 } = {}) {
  const [bx, by, bw, bh] = SHAPES[shape].box, c = crop ?? autoCrop(img, faces, bw / bh), set = { w: bw, h: bh, faces, light, contrast, quiet: look === 'quiet' ? 1 : shape === 'oval' ? .8 : .28 }, d = develop(img, c, { ...set, levels: 2 });
  const inside = shape === 'oval' ? (x, y) => Math.hypot((x - bw / 2 + .5) / (bw / 2 - 5), (y - bh / 2 + .5) / (bh / 2 - 5)) : null;
  const edge = t => !inside ? t : t.map((v, i) => { const r = inside(i % bw, i / bw | 0); return r > 1 ? 1 : lerp(v, 1, clamp((r - .82) / .18) ** 2 * (1 - d.face[i])); });
  const t = edge(d.tone), two = look === 'engraved' ? engrave(t, bw, bh) : diffuse(t, bw, bh, 2), four = grey && look !== 'engraved' ? diffuse(edge(develop(img, c, set).tone), bw, bh, 4) : null;
  const words = clean(caption); let room = 0, drawWords = () => {};
  if (words.text && shape !== 'full') { let size = 30, lines; const top = by + bh, space = H - top - 6, wide = shape === 'oval' ? 340 : 350;
    for (; size > 15; size--) { lines = wrap('hand', words.text, size, wide); if (lines && lines.length * size * 1.02 <= space) break; } room = !lines || size <= 15 ? -1 : 1;
    if (room > 0) { const h = lines.length * size * 1.02, y0 = top + (space - h) / 2 + size * .82; drawWords = i => lines.forEach((l, n) => setLine(i, 'hand', l, 200, y0 + n * size * 1.02, size, { align: 'center' })); } }
  const border = i => { if (shape === 'print') { i.stroke(new Path().M(bx - 1.5, by - 1.5).L(bx + bw + 1.5, by - 1.5).L(bx + bw + 1.5, by + bh + 1.5).L(bx - 1.5, by + bh + 1.5).Z(), 1); }
    if (shape === 'oval') { i.stroke(ellipse(bx + bw / 2, by + bh / 2, bw / 2 - 1, bh / 2 - 1), 2.2); i.stroke(ellipse(bx + bw / 2, by + bh / 2, bw / 2 - 5, bh / 2 - 5), .8); } };
  // Develop like a print in the tray: the deepest shadows come up first. Every
  // step only adds ink, so nothing ghosts.
  const film = new Film(), order = t.map((v, i) => clamp(v) * .82 + hash(i % bw, i / bw | 0, 5) * .18);
  const at = (k, last) => i => { border(i); for (let n = 0; n < two.length; n++) if (two[n] && (last || order[n] < k)) i.px[(by + (n / bw | 0)) * W + bx + n % bw] = 1; if (last > 1) drawWords(i); };
  film.page(at(.12), .5); for (let k = 1; k < steps - 1; k++) film.next(at(.12 + .88 * (k / (steps - 1)) ** 1.15), .05); film.next(at(1, 1), .7); if (room > 0) film.next(at(1, 2), 0);
  if (four) { const last = film.last, g = new Uint8Array(30000); for (let n = 0; n < W * H; n++) { const x = n % W, y = n / W | 0, i = x >= bx && x < bx + bw && y >= by && y < by + bh && (!inside || inside(x - bx, y - by) < .985); const v = i ? four[(y - by) * bw + x - bx] : last.px[n] * 3; g[n >> 2] |= v << (6 - (n & 3) * 2); } film.grey = g; }
  film.lost = room < 0; film.words = words; film.crop = c; film.faces = faces; return film;
}
// The largest reel that still travels: fewer steps, then no fourth tone.
export async function encodePhoto(img, opts, encode) {
  for (const o of [{ steps: 9 }, { steps: 6 }, { steps: 4 }, { steps: 3, grey: false }]) try { return { film: photo(img, { ...opts, ...o }), ...o, bytes: await encode(photo(img, { ...opts, ...o })) }; } catch (e) { if (!/size/.test(e.message)) throw e; }
  throw Error('This picture is too detailed to send.');
}
// How it used to look: scale, grey, Floyd-Steinberg.
export function plain(img, crop) { const L = develop0(img, crop), e = new Float32Array((W + 2) * (H + 1)), o = new Ink(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * (W + 2) + x + 1, v = L[y * W + x] + e[k], b = v < .5; if (b) o.px[y * W + x] = 1; const r = v - (b ? 0 : 1); e[k + 1] += r * 7 / 16; e[k + W + 1] += r * 3 / 16; e[k + W + 2] += r * 5 / 16; e[k + W + 3] += r / 16; } return o; }
function develop0(img, c) { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (Math.min(img.height - 1, c.y + (y + .5) * c.h / H | 0) * img.width + Math.min(img.width - 1, c.x + (x + .5) * c.w / W | 0)) * 4; o[y * W + x] = (.299 * img.data[i] + .587 * img.data[i + 1] + .114 * img.data[i + 2]) / 255; } return o; }
