// reel.js: what the phone actually sends.
//
// A reel is a short flip book: finished 1-bit pictures and the time to hold each.
// The frame never interprets a "scene", it only turns pages, so a new story ships
// from here without touching the firmware, and a preview is the very same bytes.
//
//   0  "GFR1"
//   4  u8  flags        1 = dark page   2 = has a 4-grey rest   4 = pages (keep turning)
//   5  u8  frames       1..MAX_FRAMES
//   6  u16 reserved     0
//   8  u32 body length  after inflating
//  12  u32 crc32        of the inflated body
//  16  raw deflate of the body:
//        per frame: u8 kind (0 = page, full refresh; 1 = change, partial refresh)
//                   u8 x0  u8 bytes wide   (x in units of 8 pixels)
//                   u16 y0  u16 rows  u16 hold in 1/100 s
//                   rows * bytes, XORed onto the picture so far (a page starts white)
//        then, with flag 2: 30000 bytes, two bits per pixel, 0 white .. 3 black
//
// The last picture is what stays. All numbers little endian.

import { W, H, Ink } from './ink.js';

export const LIMIT = { frames: 48, partials: 40, pages: 6, body: 480000, packed: 60000, hold: 6000, seconds: 90 };
export const FLAG = { dark: 1, grey: 2, pages: 4 };
const STRIDE = W / 8, HEAD = 16;

export class Film {
  constructor({ dark = false, pages = false } = {}) { this.dark = dark; this.pages = pages; this.frames = []; this.grey = null; }
  // draw: (ink) => void, or a finished Ink
  _add(kind, draw, hold) {
    let ink = draw;
    if (typeof draw === 'function') { ink = new Ink(); if (this.dark) ink.clear(1); draw(ink); }
    this.frames.push({ kind, ink, hold: Math.max(0, Math.round(hold * 100)) }); return this;
  }
  page(draw, hold = 1) { return this._add(0, draw, hold); }
  next(draw, hold = 0) {
    this._add(1, draw, hold);
    // a drawing identical to the last one is just a longer pause
    const [a, b] = this.frames.slice(-2);
    if (this.frames.length > 1 && a.ink.px.every((v, i) => v === b.ink.px[i])) { this.frames.pop(); a.hold += b.hold + 45; }
    return this;
  }
  get last() { return this.frames.at(-1).ink; }
}

const deflate = async bytes => {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
};
const inflate = async (bytes, max) => {
  const r = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), out = new Uint8Array(max); let n = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; if (n + value.length > max) { r.cancel().catch(() => {}); throw Error('reel: longer than it says'); } out.set(value, n); n += value.length; }
  return out.subarray(0, n);
};
let table;
export function crc32(b) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
  let c = ~0; for (const v of b) c = table[(c ^ v) & 255] ^ c >>> 8; return ~c >>> 0;
}

export async function encode(film) {
  const parts = []; let prev = new Uint8Array(STRIDE * H);
  for (const f of film.frames) {
    const now = f.ink.pack(); if (f.kind === 0) prev = new Uint8Array(STRIDE * H);
    let x0 = STRIDE, x1 = -1, y0 = H, y1 = -1;
    if (f.kind === 0) { x0 = 0; x1 = STRIDE - 1; y0 = 0; y1 = H - 1; }
    else for (let y = 0; y < H; y++) for (let x = 0; x < STRIDE; x++) if (now[y * STRIDE + x] !== prev[y * STRIDE + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = Math.max(0, x1 - x0 + 1), h = Math.max(0, y1 - y0 + 1);
    if (!w) { x0 = 0; y0 = 0; }
    const b = new Uint8Array(9 + w * h), v = new DataView(b.buffer);
    b[0] = f.kind; b[1] = x0; b[2] = w; v.setUint16(3, y0, true); v.setUint16(5, h, true); v.setUint16(7, Math.min(f.hold, LIMIT.hold), true);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y0 + y) * STRIDE + x0 + x; b[9 + y * w + x] = now[i] ^ prev[i]; }
    parts.push(b); prev = now;
  }
  if (film.grey) parts.push(film.grey);
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { body.set(p, o); o += p.length; }
  const z = await deflate(body), out = new Uint8Array(HEAD + z.length), v = new DataView(out.buffer);
  out.set([71, 70, 82, 49, (film.dark ? 1 : 0) | (film.grey ? 2 : 0) | (film.pages ? 4 : 0), film.frames.length]);
  v.setUint32(8, body.length, true); v.setUint32(12, crc32(body), true); out.set(z, HEAD);
  await decode(out);                       // never send something the frame would refuse
  return out;
}

// The same checks, in the same order, as reel.cpp on the frame.
export async function decode(bytes) {
  const no = why => { throw Error('reel: ' + why); };
  if (bytes.length < HEAD + 2 || bytes.length > LIMIT.packed) no('size');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (v.getUint32(0, true) !== 0x31524647) no('not a reel');
  const flags = bytes[4], count = bytes[5], size = v.getUint32(8, true);
  if (flags & ~7 || v.getUint16(6, true)) no('from a newer studio');
  if (!count || count > LIMIT.frames) no('frame count');
  if (size < 9 || size > LIMIT.body) no('body size');
  const body = await inflate(bytes.subarray(HEAD), size);
  if (body.length !== size) no('cut short');
  if (crc32(body) !== v.getUint32(12, true)) no('damaged');
  const b = new DataView(body.buffer, body.byteOffset, body.length), frames = [];
  let o = 0, pic = new Uint8Array(STRIDE * H), partials = 0, pages = 0, time = 0;
  for (let n = 0; n < count; n++) {
    if (o + 9 > size) no('cut short');
    const kind = body[o], x0 = body[o + 1], w = body[o + 2], y0 = b.getUint16(o + 3, true), h = b.getUint16(o + 5, true), hold = b.getUint16(o + 7, true); o += 9;
    if (kind > 1 || (n === 0 && kind !== 0)) no('frame kind');
    if (x0 + w > STRIDE || y0 + h > H || (kind === 0 && (w !== STRIDE || h !== H))) no('rectangle');
    if (hold > LIMIT.hold) no('hold');
    if (o + w * h > size) no('cut short');
    kind ? partials++ : pages++; time += hold + (kind ? 45 : 150);
    if (partials > LIMIT.partials || pages > LIMIT.pages) no('refresh budget');
    pic = kind ? pic.slice() : new Uint8Array(STRIDE * H);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pic[(y0 + y) * STRIDE + x0 + x] ^= body[o + y * w + x];
    o += w * h; frames.push({ kind, hold: hold / 100, x0, w, y0, h, bits: pic });
  }
  if (time > LIMIT.seconds * 100 && !(flags & 4)) no('too long');
  let grey = null; if (flags & 2) { if (o + 30000 > size) no('cut short'); grey = body.slice(o, o + 30000); o += 30000; }
  if (o !== size) no('trailing data');
  return { dark: !!(flags & 1), pages: !!(flags & 4), frames, grey };
}
