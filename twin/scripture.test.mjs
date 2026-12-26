// Exercise the same UTF-8 verse data and baked Latin-1 display fonts as the frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Frame, closeAll } from './frame.mjs';

test.afterEach(closeAll);
const all = JSON.parse(readFileSync(new URL('../studio/verses.json', import.meta.url), 'utf8'));
const plain = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/—/g, '-');
const variants = all.map(([r,t,c], index) => ({r,t,c,index})).filter(v => /[^\x00-\x7f]/.test(v.t + v.r));

test('every bundled non-ASCII verse draws exactly like its display-safe punctuation', async () => {
  const f = new Frame(), root = f.dir + '/fs/';
  const original = readFileSync(root + 'verses.jsonl', 'utf8').trimEnd().split('\n');
  const rows = [...original, ...variants.map(({r,t,c}) => JSON.stringify({r:plain(r),t:plain(t),c}))];
  const index = Buffer.alloc(4 + 4 * rows.length);
  index.writeUInt32LE(rows.length, 0);
  let at = 0;
  rows.forEach((row,i) => { index.writeUInt32LE(at, (i+1)*4); at += Buffer.byteLength(row) + 1; });
  writeFileSync(root + 'verses.jsonl', rows.join('\n') + '\n');
  writeFileSync(root + 'verses.idx', index);
  await f.start(); await f.run(30000);
  assert.ok(variants.some(v => v.r === 'Joshua 21:45'));
  async function select(id, expected) {
    assert.equal((await f.web('POST','/api/verse/show',{id})).status,200);
    await f.run(4000);
    const s = await f.status;
    assert.equal(s.mode,'verse');
    assert.equal(s.verse.id,id);
    assert.equal(s.verse.text,expected,'phone API must retain the original text encoding');
    return (await f.web('GET','/api/bgs')).json.items.filter(b => !b.special && b.fits).map(b => b.i);
  }
  async function screen(i) {
    assert.equal((await f.web('POST','/api/bg/show',{i})).status,200);
    await f.run(4000);
    const data = (await f.web('GET','/api/screen')).body;
    assert.equal(data.length,15000);
    return data;
  }
  // Put the actual reported verse first, then cover every other affected verse.
  const ordered = [...variants].sort((a,b) => Number(b.r === 'Joshua 21:45') - Number(a.r === 'Joshua 21:45'));
  for (const v of ordered) {
    const asciiId = original.length + variants.indexOf(v), embeddedId = rows.length + v.index;
    const a = await select(asciiId, plain(v.t)), img = await screen(a[0]);
    const b = await select(embeddedId, v.t);
    assert.deepEqual(b,a,v.r + ' should have identical fitting backgrounds');
    assert.deepEqual(await screen(a[0]), img, v.r + ' punctuation was not rendered as the intended characters');
  }
  assert.ok(variants.length > 30);
  await f.stop();
});
