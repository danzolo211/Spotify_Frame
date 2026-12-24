// The frame's own drawings, baked into Spotify_Frame/scenes_data.cpp.
//   node tools/studio/bake.mjs [CONTACT_SHEET_PREFIX]
import { readFileSync, writeFileSync } from 'node:fs';
import { Ink, W, H, rect, ellipse, Path, hatch } from '../../studio/ink.js';
import { make, grow } from '../../studio/stories.js';
import { setLine } from '../../studio/type.js';
import { moon, heart } from '../../studio/world.js';
import { Film, encode, decode } from '../../studio/reel.js';
import { sheet, png } from './png.js';
import { sparrow } from '../../studio/sparrow.js';

const root = new URL('../../', import.meta.url).pathname, SEASONS = ['winter', 'spring', 'summer', 'autumn'];
const verses = Object.fromEntries([...readFileSync(root + 'Spotify_Frame/verses_more.h', 'utf8').matchAll(/\{("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*"), "\w+"\}/g)].map(m => [JSON.parse(m[1]), JSON.parse(m[2])]));
const NIGHT = [['Psalm 4:8', 'Lamentations 3:26', 'John 1:5', 'Psalm 121:3'], ['Psalm 3:5', 'Psalm 121:8', 'Psalm 36:5', 'Exodus 14:14'], ['Proverbs 3:24', 'Psalm 23:2', 'Psalm 148:3', 'Psalm 73:23'], ['Psalm 63:6', 'Psalm 116:7', 'Matthew 10:31', 'Psalm 121:5']];

const night = (season, ref) => { if (!verses[ref]) throw Error('no ' + ref);
  return make('goodnight', { text: verses[ref], season, moon: false, words: { face: 'fell', max: 25, min: 15, box: [22, 20, 236, 96], leading: 1.14 },
    under: (i, w) => setLine(i, 'fellit', ref, 141, Math.max(w.bottom + 21, 60), 16, { align: 'center', ink: 0 }) }); };

function chart() {
  const f = new Film(), i = new Ink(), g = new Uint8Array(W * H);
  i.stroke(rect(3, 3, 394, 294), 1.4);
  setLine(i, 'fell', 'Grace Frame', 20, 36, 26); setLine(i, 'fellit', 'Everything here should be crisp and even.', 20, 56, 15);
  for (let k = 0; k < 8; k++) i.fill(rect(20 + k * 24, 70, 22, 34), { pat: (x, y) => ((x * 5 + y * 3) % 16) / 16 < (k + 1) / 9 });
  for (let k = 0; k < 6; k++) i.stroke(new Path().M(20, 118 + k * 7).L(210, 118 + k * 7), .6 + k * .55);
  i.fill(rect(20, 166, 90, 40), { pat: (x, y) => (x + y) & 1 }); i.fill(rect(118, 166, 92, 40), { pat: hatch(4, .78, 1.2) });
  setLine(i, 'typed', 'The quick brown fox', 20, 230, 16); setLine(i, 'hand', 'jumps over the lazy dog', 20, 256, 24); setLine(i, 'fell', 'small words are easy to read from across the bed', 20, 280, 13);
  heart(i, 372, 28, 12, {});
  i.px.forEach((v, n) => { g[n] = v * 3; });
  // On the four-tone refresh: four flat steps, then a smooth sphere.
  for (let k = 0; k < 4; k++) for (let y = 70; y < 130; y++) for (let x = 232 + k * 38; x < 270 + k * 38; x++) { g[y * W + x] = k; i.px[y * W + x] = k === 0 ? 0 : k === 3 ? 1 : ((x & 1) + 2 * (y & 1)) < k * 1.4 ? 1 : 0; }
  const B = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let y = 140; y < 284; y++) for (let x = 236; x < 380; x++) { const u = (x - 308) / 68, v = (y - 212) / 68, r = u * u + v * v; if (r > 1) continue;
    const l = Math.max(0, u * -.45 + v * -.55 + Math.sqrt(1 - r) * .7), t = 1 - Math.min(1, l * 1.05), d = (B[(y & 3) * 4 + (x & 3)] + .5) / 16; i.px[y * W + x] = t > d ? 1 : 0; g[y * W + x] = Math.min(3, Math.floor(t * 3 + d)); }
  f.page(i, 0); f.grey = new Uint8Array(30000); g.forEach((v, n) => { f.grey[n >> 2] |= v << (6 - (n & 3) * 2); });
  return f;
}

const scenes = {
  SCENE_HELLO: make('hello', { text: 'Hello! I made it.', season: 'spring' }), SCENE_CHART: chart(),
  SCENE_NIGHT: SEASONS.map((s, k) => NIGHT[k].map(r => night(s, r))),
  SCENE_MORNING: SEASONS.map(season => make('morning', { text: 'Good morning', season })),
  SCENE_VISIT: ['kiss', 'hug', 'flower', 'umbrella', 'peek', 'crown'].map(k => make(k, { text: '', season: 'summer' })),
};
let out = '// Made by tools/studio/bake.mjs; do not edit.\n#include "scenes.h"\n#include <Arduino.h>\n\n', total = 0, n = 0; const shots = {};
const bytes = (b, name) => { total += b.length; let s = `static const uint8_t ${name}[] PROGMEM = {\n`; for (let i = 0; i < b.length; i += 32) s += Array.from(b.subarray(i, i + 32)).join(',') + ',\n'; return s + '};\n'; };
async function emit(film, label) { if (film.lost) throw Error(label + ' does not fit'); const b = await encode(film), d = await decode(b), name = 'd' + n++; out += bytes(b, name); (shots[label.split(' ')[0]] ??= []).push(...(label.startsWith('VISIT') ? d.frames : [d.frames.at(-1)]).map(q => Ink.unpack(q.bits))); console.log(label.padEnd(16), String(b.length).padStart(6)); return `{${name}, sizeof ${name}}`; }
const line = [];
line.push(`extern const Scene SCENE_HELLO = ${await emit(scenes.SCENE_HELLO, 'OTHER hello')};`, `extern const Scene SCENE_CHART = ${await emit(scenes.SCENE_CHART, 'OTHER chart')};`);
const nights = []; for (const [k, s] of scenes.SCENE_NIGHT.entries()) { const r = []; for (const [j, f] of s.entries()) r.push(await emit(f, `NIGHT ${SEASONS[k]} ${j}`)); nights.push(`  {${r.join(', ')}}`); }
line.push(`extern const Scene SCENE_NIGHT[4][NIGHTS_PER_SEASON] = {\n${nights.join(',\n')}};`);
for (const k of ['MORNING', 'VISIT']) { const r = []; for (const [j, f] of scenes['SCENE_' + k].entries()) r.push(await emit(f, `${k} ${j}`)); line.push(`extern const Scene SCENE_${k}[${k === 'VISIT' ? 'VISITS' : 4}] = {${r.join(', ')}};`); }
// thirty moons, twelve bytes by eighty-eight rows, at (280, 28)
const MX = 280, MY = 28, moons = [];
for (let k = 0; k < 30; k++) { const i = new Ink(); i.clear(1); moon(i, 326, 72, 42, k / 30); const p = i.pack(), b = []; for (let y = 0; y < 88; y++) for (let x = 0; x < 12; x++) b.push(~p[(MY + y) * 50 + MX / 8 + x] & 255); total += b.length; moons.push('{' + b.join(',') + '}'); if (k % 5 === 1) (shots.OTHER).push(i); }
line.push(`extern const uint8_t SCENE_MOON[MOON_PHASES][MOON_BYTES * MOON_ROWS] PROGMEM = {\n${moons.join(',\n')}};`, `extern const uint8_t SCENE_MOON_X = ${MX / 8}, SCENE_MOON_Y = ${MY};`);
writeFileSync(root + 'Spotify_Frame/scenes_data.cpp', out + '\n' + line.join('\n') + '\n');
console.log(total, 'bytes in all');
// The same verses for his app to choose from.
writeFileSync(root + 'studio/verses.json', '[\n' + [...readFileSync(root + 'Spotify_Frame/verses_more.h', 'utf8').matchAll(/\{("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*"), ("\w+")\}/g)].map(m => '[' + m.slice(1, 4).join(',') + ']').join(',\n') + '\n]\n');
// Icons: the two of them, on the wall.
for (const [app, who] of [['send', ['he']], ['keep', ['he', 'she']]]) { const N = 512, i = new Ink(N, N), g = new Uint8Array(N * N * 3), set = (n, c) => g.set(c, n * 3); for (let n = 0; n < N * N; n++) set(n, [183, 198, 187]); const two = who.length > 1; for (const w of who) sparrow(i, w, { x: two ? (w === 'he' ? 176 : 336) : 252, y: 366, s: two ? 1.75 : 2.6, face: w === 'he' ? 1 : -1, eye: 'happy' }); const solid = i.clone(); grow(solid, 3); for (let n = 0; n < N * N; n++) if (solid.px[n]) set(n, i.px[n] ? [31, 35, 34] : [246, 246, 241]); writeFileSync(`${root}${app}/icon.png`, png(N, N, g, 3)); }
if (process.argv[2]) for (const [k, s] of Object.entries(shots)) sheet(`${process.argv[2]}-${k}.png`, s, 4, 1);
