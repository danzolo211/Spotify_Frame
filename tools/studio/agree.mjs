// Do the phone and the frame read the same reel the same way? Writes one reel of every
// kind, plus damaged ones, asks both decoders, and compares every picture.
//   node tools/studio/agree.mjs FOLDER FUZZ_BINARY
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { crc32 } from 'node:zlib';
import { compose, SHELF, KINDS } from '../../studio/compose.js';
import { encode, decode } from '../../studio/reel.js';
import { make } from '../../studio/stories.js';
const [dir, bin] = process.argv.slice(2);
for (const k of SHELF) writeFileSync(`${dir}/${k}.reel`, (await compose({ kind: k, text: KINDS[k].sample ?? '', ref: 'Psalm 1', name: 'you', items: Array(30).fill('leaf'), date: 1.78e12 })).bytes);
const grey = make('hello', { text: 'grey' }); grey.grey = new Uint8Array(30000).map((_, i) => i * 7); writeFileSync(dir + '/grey.reel', await encode(grey));
const a = readFileSync(dir + '/kiss.reel'); for (let i = 0; i < 24; i++) { const b = Buffer.from(a.subarray(0, i > 19 ? 300 * (i - 19) : a.length)); if (i < 20) b[[0, 4, 4, 5, 5, 6, 8, 9, 11, 12, 15, 16, 17, 40, 90, 200, 400, 800, 1200, b.length - 1][i]] ^= 1 << i % 8; writeFileSync(`${dir}/bad${i}.reel`, b); }
const files = readdirSync(dir).filter(f => f.endsWith('.reel')).map(f => `${dir}/${f}`), theirs = execFileSync(bin, files).toString().trim().split('\n'); let bad = 0, refused = 0;
for (const [i, f] of files.entries()) { let mine; try { const d = await decode(new Uint8Array(readFileSync(f))); let c = 0; for (const q of d.frames) c = crc32(q.bits, c); if (d.grey) c = crc32(d.grey, c); mine = `${d.frames.length} ${c}`; } catch (e) { mine = 'refused'; refused++; } const frame = theirs[i].slice(f.length + 1); if (mine === 'refused' ? !frame.startsWith('refused') : mine !== frame) { bad++; console.log('DIFFER', f, '| phone:', mine, '| frame:', frame); } }
console.log(`${files.length} reels, ${refused} refused by both, ${bad} read differently`); process.exit(bad ? 1 : 0);
