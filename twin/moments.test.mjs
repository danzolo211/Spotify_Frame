// Moments, end to end: a phone seals a story, the frame stores it, shows it, answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Frame, closeAll, EPOCH } from './frame.mjs';
import { song } from './world.mjs';
import { Line, pack, unpack, newId } from '../studio/line.js';
import { encode, decode } from '../studio/reel.js';
import { make, STORIES } from '../studio/stories.js';
import { makeCard } from '../studio/cards.js';
import { Ink } from '../studio/ink.js';

test.afterEach(closeAll);
const KEY = randomBytes(32), key = KEY.toString('base64url');
const reels = { hello: await encode(make('hello', { text: 'hi, you' })), kiss: await encode(make('kiss', { text: 'for you' })), night: await encode(make('goodnight', { text: 'Goodnight, love' })), long: await encode(makeCard('long', { text: 'A long letter with many words in it. '.repeat(40) })) };
const lastOf = async r => (await decode(r)).frames.at(-1).bits;
const t = f => f.elapsed + f.now;

class Phone {
  constructor(f, line) { this.f = f; this.line = line; this.seen = ''; this.events = []; this.items = []; }
  static async on(f, k = key) { const fetch = async (u, o = {}) => { const r = f.world.mail(u, 0, { m: o.method || 'GET', b: o.body && Buffer.from(o.body).toString('base64') }); return { ok: r.s === 200, status: r.s, text: async () => r.b }; }; return new Phone(f, await Line.open(k, { fetch })); }
  async send(kind, reel, o = {}) { const id = o.id ?? newId(); await this.line.sendItem(pack({ id, k: kind, m: this.f.time(), x: o.x ?? 'words', ...(o.s && { s: o.s }), ...(o.h && { h: o.h }), ...(o.n && { n: true }) }, reel)); return id; }
  tell(o) { return this.line.tell({ t: this.f.time(), ...o }); }
  async read() { this.seen = await this.line.poll(this.seen, m => { m.json ? this.events.push(m.json) : this.items.push(unpack(m.item)); }); return this.events; }
  has(e, i) { return this.events.find(x => x.e === e && x.i === i); }
}
async function up({ motion = true, grey = false, epoch = EPOCH, ...o } = {}) {
  const f = new Frame({ epoch, ...o, nvs: { gf_relay: { key: KEY }, gf_stage: { motion, grey }, ...o.nvs } }); await f.start(); const p = await Phone.on(f); await f.run(30000); return [f, p];
}
const mode = async f => (await f.status).mode;
async function same(f, bits, what) { const g = await f.glass(), a = Ink.unpack(bits).px; let bad = 0; for (let i = 0; i < a.length; i++) if ((g.px[i] ? 1 : 0) !== a[i]) bad++; assert.equal(bad, 0, `${what ?? 'the glass'} differs in ${bad} pixels`); return g; }
async function scripture(f) {
  const s = await f.status;
  assert.equal(s.mode, 'verse');
  assert.ok(s.verse?.text, 'no verse selected');
  const screen = (await f.web('GET', '/api/screen')).body;
  assert.equal(screen.length, 15000);
  assert.ok(screen.some(x => x !== 0) && screen.some(x => x !== 255), 'blank screen');
  await same(f, screen, 'Scripture and its phone mirror');
}
function refreshMatches(r, bits) {
  if (!r.glass) return false;
  const pixels = Buffer.from(r.glass, 'base64');
  const expected = Ink.unpack(bits).px;
  for (let i = 0; i < expected.length; i++) if (+!!(pixels[i >> 2] >> (6 - (i & 3) * 2) & 3) !== expected[i]) return false;
  return true;
}
async function done(f) { const g = await f.glass(); assert.equal(g.ghosts, 0); assert.equal(g.overlaps, 0); assert.deepEqual(f.events.filter(e => /timeout|unknown|watchdog|refused/.test(e.ev)), []); assert.deepEqual(f.world.unknown, []); await f.stop(); return g; }

test('sent, received, played, shown, and said so truthfully', async () => {
  const [f, p] = await up(), id = await p.send('hello', reels.hello); await p.read(); assert.ok(!p.has('got', id), 'claimed to have it before it did');
  await f.record(); await f.run(22000); await p.read(); assert.ok(p.has('got', id)); await f.run(30000); await p.read(); assert.ok(p.has('shown', id));
  const parts = f.refreshes.filter(r => r.kind === 'part'); assert.ok(parts.length >= 8, 'it did not move'); assert.equal(f.refreshes.filter(r => r.lying).length, 0);
  const final = await lastOf(reels.hello), last = f.refreshes.findLastIndex(r => refreshMatches(r, final));
  assert.ok(last >= 0, 'the finished story never reached the glass');
  const clean = f.refreshes.slice(last + 1).find(r => r.kind === 'full');
  assert.ok(clean && clean.at - f.refreshes[last].at < 12000, 'Scripture did not return promptly');
  await scripture(f); await done(f);
});
for (const [kind, story] of Object.entries(STORIES)) test('Scripture returns after ' + kind, async () => {
  const [f, p] = await up(), reel = await encode(make(kind, { text: story.sample }));
  await f.record(); const id = await p.send(kind, reel, { h: 1440 }); await f.run(120000); await p.read();
  assert.ok(p.has('shown', id));
  const final = await lastOf(reel), last = f.refreshes.findLastIndex(r => refreshMatches(r, final));
  assert.ok(last >= 0, 'the finished picture never reached the glass');
  const clean = f.refreshes.slice(last + 1).find(r => r.kind === 'full');
  assert.ok(clean && clean.at - f.refreshes[last].at < 12000, 'Scripture did not return promptly');
  await scripture(f); await done(f);
});
test('with motion off, the finished picture briefly appears then Scripture returns', async () => {
  const [f, p] = await up({ motion: false }); await f.record(); await p.send('kiss', reels.kiss); await f.run(40000);
  assert.deepEqual(f.refreshes.map(r => r.kind), ['full', 'full']);
  assert.ok(refreshMatches(f.refreshes[0], await lastOf(reels.kiss)));
  await scripture(f); await done(f);
});
test('several at once take turns, in order', async () => {
  const [f, p] = await up(), ids = []; for (const k of ['hello', 'kiss', 'hello']) { ids.push(await p.send(k, reels[k])); await f.run(1000); }
  await f.run(400000); await p.read(); const shown = p.events.filter(e => e.e === 'shown'); assert.deepEqual(shown.map(e => e.i), ids); for (let i = 1; i < 3; i++) assert.ok(shown[i].d - shown[i - 1].d >= 80); await done(f);
});
test('one written for later waits, even through a power cut', async () => {
  let [f, p] = await up(); const s = f.time() + 3 * 3600, id = await p.send('hello', reels.hello, { s }); await f.run(60000); await p.read(); assert.ok(p.has('got', id)); assert.ok(!p.has('shown', id));
  const st = p.events.findLast(e => e.e === 'state'); await f.run(3600000); await f.cut(600000); await f.start(); await f.run(3600000); await p.read(); assert.ok(!p.has('shown', id));
  const list = p.events.findLast(e => e.e === 'state').list.find(x => x.i === id); assert.deepEqual(Object.keys(list).sort(), ['i', 's'], 'a surprise gave itself away'); void st;
  await f.run(2 * 3600000); await p.read(); const e = p.has('shown', id); assert.ok(e && Math.abs(e.d - s) < 90, `shown ${e?.d - s} s off`); await done(f);
});
test('at night it waits for morning, unless it is a goodnight', async () => {
  const [f, p] = await up({ epoch: Date.UTC(2026, 5, 11, 4, 30) / 1000 }); assert.equal(await mode(f), 'scene'); const a = await p.send('hello', reels.hello), b = await p.send('goodnight', reels.night, { n: true });
  await f.run(120000); await p.read(); assert.ok(p.has('shown', b)); assert.ok(!p.has('shown', a)); await f.run(7 * 3600000); await p.read(); const e = p.has('shown', a); assert.ok(e); assert.ok(new Date(e.d * 1000).getUTCHours() >= 11); await done(f);
});
test('sent while the frame was unplugged', async () => { const [f, p] = await up(); await f.cut(1000); const id = await p.send('kiss', reels.kiss); f.elapsed += 5 * 3600000; await f.start(); await f.run(60000); await p.read(); assert.ok(p.has('shown', id)); await done(f); });
test('power cut in the middle of a story, then again while it rests', async () => {
  const [f, p] = await up(), id = await p.send('hello', reels.hello); await f.run(19000); await f.cut(); await f.start(); await f.run(60000); await p.read(); assert.ok(p.has('shown', id)); await scripture(f);
  await f.cut(); await f.start(); await f.record(); await f.run(40000); await scripture(f); assert.equal(f.refreshes.filter(r => r.kind === 'part').length, 0, 'it should come back without a performance'); await done(f);
});
test('upgrading from an old story hold does not restore it', async () => {
  const [f, p] = await up({ motion: false }), id = await p.send('kiss', reels.kiss);
  await f.run(60000); await p.read(); assert.ok(p.has('shown', id)); await f.cut();
  // Recreate the 2.2.1 persisted row: completed story with a 4-hour hold.
  const path = f.dir + '/fs/gf/table', table = readFileSync(path);
  assert.equal(table.toString('ascii', 0, 4), 'GFM1');
  assert.equal(table.readUInt16LE(6), 1);
  table.writeUInt32LE(f.time() + 14400, 12 + 36); // Moment.until
  let sum = 2166136261; for (const b of table.subarray(12)) sum = Math.imul(sum ^ b, 16777619) >>> 0;
  table.writeUInt32LE(sum, 8); writeFileSync(path, table);
  await f.start(); await f.record(); await f.run(60000); await scripture(f);
  assert.equal((await f.web('GET', '/api/stage')).json.moments, 1, 'keepsake must survive');
  assert.equal(f.refreshes.filter(r => r.kind === 'part').length, 0); await done(f);
});
test('the same moment twice is shown once', async () => { const [f, p] = await up(), id = newId(); await p.send('kiss', reels.kiss, { id }); await f.run(60000); await p.send('kiss', reels.kiss, { id }); await f.run(120000); await p.read(); assert.equal((await f.web('GET', '/api/stage')).json.moments, 1); await done(f); });
test('half of it arrives, the rest hours later', async () => {
  const [f, p] = await up(), id = newId(), item = pack({ id, k: 'kiss', m: f.time(), x: '' }, reels.kiss), send = p.line.fetch; let n = 0; p.line.fetch = (u, o) => ++n > 2 ? Promise.reject(Error('offline')) : send(u, o);
  await assert.rejects(p.line.sendItem(item)); await f.run(1800000); await f.cut(); await f.start(); await f.run(60000); p.line.fetch = send; await p.line.sendItem(item, { from: 2 }); await f.run(60000); await p.read(); assert.ok(p.has('shown', id)); await done(f);
});
test('a heart from the app, a heart from the button, a replay', async () => {
  const [f, p] = await up(), id = await p.send('kiss', reels.kiss); await f.run(35000); await p.tell({ c: 'heart', i: id, on: true }); await f.run(15000); await p.read(); assert.ok(p.has('heart', id)); await p.tell({ c: 'heart', i: id, on: false }); await f.run(20000);
  const press = async ms => { await f.set({ pin: { 0: 0 } }); await f.run(ms); await f.set({ pin: { 0: 1 } }); await f.run(1500); }; p.events = []; await press(1500); await f.run(6000); await p.read(); assert.equal(p.events.findLast(e => e.e === 'heart').on, 1); await scripture(f);
  await f.record(); await press(200); await f.run(25000); assert.ok(f.refreshes.filter(r => r.kind === 'part').length > 5, 'no replay'); await done(f);
});
test('take it back before she sees it; too late after', async () => { const [f, p] = await up(), id = await p.send('hello', reels.hello, { s: f.time() + 7200 }); await f.run(30000); await p.tell({ c: 'cancel', i: id }); await f.run(30000); await p.read(); assert.ok(p.has('gone', id)); await f.run(7200000); await p.read(); assert.ok(!p.has('shown', id)); const b = await p.send('kiss', reels.kiss); await f.run(60000); await p.tell({ c: 'cancel', i: b }); await f.run(30000); p.events = p.events.slice(-3); await p.read(); assert.ok(p.has('shown', b)); assert.ok(!p.has('gone', b)); await done(f); });
test('she can fetch what she has seen, and nothing she has not', async () => { const [f, p] = await up(), a = await p.send('kiss', reels.kiss), b = await p.send('hello', reels.hello, { s: f.time() + 9000 }); await f.run(60000); await p.tell({ c: 'fetch', i: [a, b] }); await f.run(40000); await p.read(); assert.deepEqual(p.items.map(i => i.meta.id), [a, a], 'once by itself when it was shown, once when asked for'); for (const i of p.items) assert.deepEqual(Buffer.from(i.reel), Buffer.from(reels.kiss)); await done(f); });
test('during a song it shows, then gives the music back', async () => { const [f, p] = await up(); f.world.spotify.play(song('m', 'A Very Long Song', 3600000), t(f)); await f.run(20000); assert.equal(await mode(f), 'spotify'); await f.record(); await p.send('kiss', reels.kiss); await f.run(60000); await f.run(20000); assert.equal(await mode(f), 'spotify'); assert.equal((await f.status).track.title, 'A Very Long Song'); await done(f); });
test('a long letter turns its own pages', async () => { const [f, p] = await up({ motion: false }), d = await decode(reels.long); await f.record(); await p.send('long', reels.long); await f.run(30000 + d.frames.length * 62000); const n = f.refreshes.filter(r => r.kind === 'full').length; assert.ok(n >= d.frames.length && n <= d.frames.length + 6, n + ' pages'); await done(f); });
test('four tones when allowed, then a clean page after', async () => {
  const [f, p] = await up({ motion: false, grey: true }); const film = make('hello', { text: 'grey' }); film.grey = new Uint8Array(30000).map((_, i) => [0, 85, 170, 255][i >> 6 & 3]); await p.send('photo', await encode(film)); await f.run(40000); let g = await f.glass(); assert.equal(g.greys, 1); const raw = film.grey; for (let i = 0; i < 120000; i += 7) assert.equal(g.px[i], raw[i >> 2] >> (6 - (i & 3) * 2) & 3);
  await p.send('kiss', reels.kiss); await f.run(200000); await scripture(f); await done(f);
});
test('a written card keeps the selected duration, then Scripture returns', async () => {
  const [f, p] = await up({ motion: false }); const card = await encode(makeCard('tag', { text: 'Thinking of you' }));
  await p.send('tag', card, { h: 60 }); await f.run(120000);
  assert.equal(await mode(f), 'note');
  await same(f, await lastOf(card));
  await f.run(3600000); await scripture(f); await done(f);
});
test('strangers, vandals and nonsense are ignored', async () => {
  const [f, p] = await up(), topic = p.line.out.topic, R = f.world.relay, other = await Phone.on(f, randomBytes(32).toString('base64url')); other.line.out.topic = topic; await other.send('hello', reels.hello);
  for (const m of ['', 'hello', '{"gf":1,"text":"hi"}', 'A'.repeat(4000), Buffer.from([1, ...randomBytes(60)]).toString('base64url')]) R.publish(topic, m);
  const bad = Buffer.from(reels.kiss); bad[200] ^= 1; const id = await p.send('kiss', bad); await p.line.send(new TextEncoder().encode('{"c":"set","quiet":"no","t":' + f.time() + '}')); await p.line.send(new TextEncoder().encode('{"c":')); await p.line.send(new Uint8Array([71, 255, 255, 1])); await p.tell({ c: 'heart', i: '../../../etc' }); await p.tell({ c: 'push', r: 'her', to: 'https://evil.example/x' });
  await f.run(60000); await p.read(); assert.ok(p.has('refused', id)); assert.equal((await f.web('GET', '/api/stage')).json.moments, 0); assert.equal(await mode(f), 'verse'); assert.equal((await f.web('GET', '/api/stage')).json.push_her, false); await done(f);
});
test('the relay is down for hours', async () => { const [f, p] = await up(); f.world.relay.mode = f.world.backup.mode = 'dead'; await f.run(2 * 3600000); assert.equal(await mode(f), 'verse'); f.world.relay.mode = f.world.backup.mode = 'ok'; const id = await p.send('kiss', reels.kiss); await f.run(660000); await p.read(); assert.ok(p.has('shown', id)); await done(f); });
for (const how of ['down', 'dead', 'limit']) test('either mailbox may fail: ' + how, async () => {
  const [f, p] = await up(), { relay, backup } = f.world;
  relay.mode = how; const a = await p.send('kiss', reels.kiss); await f.run(240000); await p.read(); assert.ok(p.has('shown', a), 'through the second');
  relay.mode = 'ok'; backup.mode = how; await f.run(200000); const b = await p.send('hello', reels.hello); await f.run(240000); await p.read(); assert.ok(p.has('shown', b), 'through the first');
  backup.mode = 'ok'; await f.run(200000); const n = relay.published + backup.published; await f.run(1200000); await p.read();
  assert.ok(relay.published + backup.published - n < 4, 'says nothing twice'); assert.equal(p.events.filter(e => e.e === 'shown').length, 2); await done(f);
});
test('a long letter split between the mailboxes, and a power cut', async () => {
  const [f, p] = await up(), { relay } = f.world, send = p.line.fetch; let k = 0; p.line.fetch = (u, o) => { if (o?.method === 'POST' && ++k === 2) relay.mode = 'down'; return send(u, o); };
  const id = await p.send('long', reels.long); assert.ok(k > 2); relay.mode = 'ok'; await f.run(240000); await p.read(); assert.ok(p.has('shown', id));
  await f.cut(); await f.start(); await f.run(200000); await p.read(); assert.equal(p.events.filter(e => e.e === 'shown' && e.i === id).length, 1); await done(f);
});
test('push: only after it is on the glass, without a word of it', async () => {
  const [f, p] = await up(); await p.tell({ c: 'push', r: 'her', to: 'https://web.push.apple.com/QTest' }); await f.run(30000); assert.equal(f.world.push.sent.length, 0); await p.send('hello', reels.hello, { x: 'secret words' }); await f.run(60000); await p.read(); const [s] = f.world.push.sent; assert.equal(f.world.push.sent.length, 1); assert.ok(!s.body); assert.match(s.h.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  const [h, c, sig] = s.h.Authorization.slice(8).split(',')[0].split('.'), pub = s.h.Authorization.split('k=')[1], raw = Buffer.from(pub, 'base64url'); const k = await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, Buffer.from(sig, 'base64url'), Buffer.from(h + '.' + c)));
  const claims = JSON.parse(Buffer.from(c, 'base64url')); assert.equal(claims.aud, 'https://web.push.apple.com'); assert.ok(claims.exp - f.time() < 86400); f.world.push.status = 410; await f.run(1000000); await p.send('kiss', reels.kiss); await f.run(200000); assert.equal((await f.web('GET', '/api/stage')).json.push_her, false); await done(f);
});
test('pairing: the code is on the glass and nowhere else', async () => { const [f] = await up(); await f.web('POST', '/api/pair', { who: 'her' }); await f.run(4000); assert.equal((await f.web('GET', '/api/screen')).status, 403); assert.ok(!(await f.web('GET', '/api/status')).text.includes(key)); await f.run(190000); assert.equal(await mode(f), 'verse'); assert.equal((await f.web('GET', '/api/screen')).status, 200); await done(f); });
test('other web pages cannot give it orders', async () => { const [f] = await up(); for (const h of [{ Origin: 'https://evil.example' }, { Host: 'evil.example' }, { Origin: 'null' }]) assert.equal((await f.web('POST', '/api/wifi/forget', {}, h)).status, 403); assert.equal((await f.web('POST', '/api/refresh', {}, { Origin: 'http://graceframe.local' })).status, 200); assert.equal((await f.web('POST', '/api/refresh', {}, { Host: '192.168.1.77' })).status, 200); await done(f); });
test('the code goes away when its own phone says hello, and not for the other one', async () => {
  const [f, p] = await up(); await f.web('POST', '/api/pair', { who: 'him' }); await f.run(5000); await p.tell({ c: 'hello', r: 'her' }); await f.run(20000); assert.equal(await mode(f), 'pairing');
  await p.tell({ c: 'hello', r: 'him' }); await f.run(20000); assert.equal(await mode(f), 'verse'); const id = await p.send('hello', reels.hello); await f.run(60000); await p.read(); assert.ok(p.has('shown', id));
  await f.web('POST', '/api/pair', { who: 'him' }); await f.run(60000); assert.equal(await mode(f), 'pairing', 'an old hello closed a new code'); await done(f);
});
test('the disk fills; nothing is lost that was there', async () => { const [f, p] = await up(), a = await p.send('kiss', reels.kiss); await f.run(60000); await f.set({ full: true }); const b = await p.send('hello', reels.hello); await f.run(120000); await p.read(); assert.equal(p.has('refused', b)?.why, 'storage'); await f.set({ full: false }); await p.send('hello', reels.hello, { id: b }); await f.run(120000); await p.read(); assert.ok(p.has('shown', b)); await f.cut(); await f.start(); await f.run(30000); assert.equal((await f.web('GET', '/api/stage')).json.moments, 2); void a; await done(f); });
test('a damaged table is rebuilt from the moments themselves', async () => { const [f, p] = await up(); await p.send('kiss', reels.kiss); await f.run(60000); await f.cut(); writeFileSync(f.dir + '/fs/gf/table', 'junk'); await f.start(); await f.run(60000); assert.equal((await f.web('GET', '/api/stage')).json.moments, 1); assert.equal(await mode(f), 'verse', 'an old moment must not play itself again'); const d = f.dir + '/fs/gf/i/'; writeFileSync(d + readdirSync(d)[0], 'junk'); assert.equal((await f.web('POST', '/api/replay', {})).status, 409); await f.run(5000); assert.equal(await mode(f), 'verse'); await done(f); });
test('too cold, or too often: still pictures only', async () => { const [f, p] = await up(); await f.set({ temp: 10 }); await f.record(); await p.send('hello', reels.hello); await f.run(60000); assert.equal(f.refreshes.filter(r => r.kind === 'part').length, 0); await f.set({ temp: 40 }); for (let i = 0; i < 25; i++) { await p.send('hello', reels.hello); await f.run(110000); } const hour = f.refreshes.filter(r => r.kind === 'part' && r.at > t(f) - 3600000).length; assert.ok(hour <= 170, hour + ' partial refreshes in an hour'); await done(f); });
