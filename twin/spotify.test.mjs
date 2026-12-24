// Spotify durability. Run against any build: GF_TWIN=... node --test twin/spotify.test.mjs
// GF_GOLDEN=write records what the Now Playing screen draws; otherwise it must match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Frame, closeAll } from './frame.mjs';
import { song, lrc } from './world.mjs';

test.afterEach(closeAll);
const GOLD = new URL('spotify.golden.json', import.meta.url).pathname, writing = process.env.GF_GOLDEN === 'write';
const gold = writing ? {} : JSON.parse(readFileSync(GOLD));
const sha = b => createHash('sha256').update(b).digest('hex').slice(0, 16);
const A = song('a', 'Paper Lanterns', 210000), B = song('b', 'Harbour Lights', 180000), C = song('c', 'Late Train Home', 240000);
async function up(o = {}) { const f = await new Frame(o).start(); for (const s of [A, B, C]) f.world.lyrics.by[s.title] = lrc(s.title, s.ms); await f.run(25000); assert.equal((await f.status).mode, 'verse'); return f; }
const t = f => f.elapsed + f.now, mode = async f => (await f.status).mode;
async function done(f) { const g = await f.glass(); await f.stop(); f.clean(); assert.equal(g.ghosts, 0, 'a partial refresh started from a picture that was not on the glass'); assert.equal(g.overlaps, 0, 'wrote to a busy panel'); assert.deepEqual(f.events.filter(e => /timeout|unknown|watchdog|refused/.test(e.ev)), []); return g; }
// every picture the panel shows from now on, as fingerprints
async function film(f, ms) { await f.record(true); const n = f.refreshes.length; await f.run(ms); await f.record(false); return f.refreshes.slice(n); }
const same = (name, rs) => { const got = rs.filter(r => r.glass).map(r => r.kind[0] + sha(r.glass)); if (writing) { gold[name] = got; writeFileSync(GOLD, JSON.stringify(gold, null, 1) + '\n'); } else assert.deepEqual(got, gold[name], name + ': Now Playing no longer draws exactly what 2.0 drew'); };

test('a song appears within ten seconds, and every pixel is as 2.0 drew it', async () => {
  const f = await up(); f.world.spotify.play(A, t(f)); const t0 = t(f), rs = await film(f, 75000), first = rs.find(r => r.kind === 'full' && r.glass);
  assert.ok(first && first.at - t0 < 10000, `took ${first?.at - t0} ms`); assert.equal(await mode(f), 'spotify'); same('play', rs); await done(f);
});
test('lyrics land on the beat', async () => {
  const f = await up(); f.world.spotify.play(A, t(f)); await f.run(12000); let off = []; const start = t(f);
  for (let i = 0; i < 60; i++) { await f.run(1000); const s = await f.status; if (s.lyrics.state === 'ready') off.push(Math.abs(s.track.progress - f.world.spotify.progress(t(f)))); }
  assert.ok(off.length > 50); assert.ok(Math.max(...off) < 12000); const s = await f.status; assert.equal(s.lyrics.state, 'ready'); await done(f);
});
test('pause, resume, and pictures for both', async () => {
  const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); S.pause(t(f)); const p = await film(f, 15000); assert.ok(p.some(r => r.kind === 'full')); assert.equal((await f.status).track.playing, false); same('pause', p);
  S.resume(t(f)); const r = await film(f, 15000); assert.equal((await f.status).track.playing, true); same('resume', r); await done(f);
});
test('seek forward and back', async () => {
  const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); S.seek(t(f), 120000); const a = await film(f, 20000); assert.ok(Math.abs((await f.status).track.progress - S.progress(t(f))) < 11000); same('seek-forward', a);
  S.seek(t(f), 15000); const b = await film(f, 20000); assert.ok((await f.status).track.progress < 45000); same('seek-back', b); await done(f);
});
test('the next song starts by itself', async () => { const f = await up(); f.world.spotify.play({ ...A, ms: 60000, next: B }, t(f)); await f.run(55000); const r = await film(f, 30000); assert.equal((await f.status).track.title, B.title); same('next', r); await done(f); });
test('skipping through songs never shows the ones passed over', async () => {
  const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(20000); await f.record(true); const n = f.refreshes.length; for (let i = 0; i < 12; i++) { S.play(song('skip' + i, 'Skipped ' + i, 200000), t(f)); await f.run(1100); } S.play(C, t(f)); await f.run(14000);
  assert.equal((await f.status).track.title, C.title); assert.ok(f.refreshes.slice(n).filter(r => r.kind === 'full').length <= 4, 'the panel flashed through a skip storm'); await done(f);
});
test('music ends, verses return after the idle time', async () => { const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(40000); S.playing = false; S.device = false; await f.run(120000); assert.equal(await mode(f), 'spotify'); await f.run(90000); assert.equal(await mode(f), 'verse'); await done(f); });
test('a note during a song is shown, then the song returns', async () => { const f = await up(); f.world.spotify.play(A, t(f)); await f.run(30000); const n = await f.web('POST', '/api/note', { text: 'look up', from: 'Test', minutes: 1 }); assert.equal(n.status, 200, n.text); await f.run(8000); assert.equal(await mode(f), 'note'); await f.run(75000); assert.equal(await mode(f), 'spotify'); await done(f); });
for (const [name, m] of [['server errors', 'down'], ['a dead connection', 'dead'], ['rate limiting', 'limit'], ['half a reply', 'garbage']]) test(`${name} for two minutes, then it recovers`, async () => {
  const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); S.mode = m; await f.run(120000); S.mode = 'ok'; await f.run(45000); const s = await f.status; assert.equal(s.mode, 'spotify'); assert.ok(Math.abs(s.track.progress - S.progress(t(f))) < 12000); await done(f);
});
test('an expired token is renewed without her noticing', async () => { const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); const n = S.tokens; S.mode = 'expired'; await f.run(30000); assert.ok(S.tokens > n); assert.equal(await mode(f), 'spotify'); await done(f); });
test('revoked credentials are reported, not guessed at', async () => { const f = await new Frame(); f.world.spotify.mode = 'revoked'; await f.start(); await f.run(60000); assert.equal((await f.status).device.spotify_link, 'failed'); assert.equal(await mode(f), 'verse'); await done(f); });
test('no lyrics, slow lyrics', async () => { const f = await up(); f.world.lyrics.mode = 'hang'; f.world.spotify.play(A, t(f)); await f.run(60000); assert.equal(await mode(f), 'spotify'); assert.equal((await f.status).track.playing, true); await done(f); });
test('Wi-Fi drops mid-song and returns', async () => { const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); await f.set({ online: false }); await f.run(60000); await f.set({ online: true }); await f.run(60000); assert.equal(await mode(f), 'spotify'); assert.equal((await f.status).track.title, A.title); await done(f); });
test('if Spotify stays unreachable after a song, verses still come back', async () => {
  const f = await up(), S = f.world.spotify; S.play(A, t(f)); await f.run(30000); S.mode = 'down'; await f.run(3600000); assert.equal(await mode(f), 'verse', 'an hour after contact was lost the frame is still showing a song'); await done(f);
});
test('Spotify off, then on, leaves her music alone', async () => { const f = await up(); f.world.spotify.play(A, t(f)); await f.run(20000); await f.web('POST', '/api/settings', { spotify_on: false }); await f.run(8000); assert.equal(await mode(f), 'verse'); await f.web('POST', '/api/settings', { spotify_on: true }); await f.run(15000); assert.equal(await mode(f), 'spotify'); assert.deepEqual(f.world.log.filter(r => /me\/player\/(play|pause|next)/.test(r)), []); await done(f); });
test('a day of listening', { timeout: 300000 }, async () => {
  const f = await up({ cfg: { stride: 12 } }), S = f.world.spotify; const list = [...Array(40)].map((_, i) => song('d' + i, 'Song number ' + i, 150000 + i * 4000)); list.forEach((s, i) => { s.next = list[(i + 1) % 40]; f.world.lyrics.by[s.title] = lrc(s.title, s.ms); }); S.play(list[0], t(f));
  for (let h = 0; h < 24; h++) { await f.run(3600000); if (h % 6 === 3) { S.pause(t(f)); await f.run(600000); S.resume(t(f)); await f.run(20000); } let s = await f.status; if (s.track.title !== S.track.title) { await f.run(12000); s = await f.status; } assert.equal(s.mode, 'spotify', 'hour ' + h); assert.equal(s.track.title, S.track.title); }
  const g = await done(f); assert.equal(f.restarts.length, 0); console.log(`# 24 h: ${g.full} full, ${g.part} partial refreshes, ${S.polls} polls, slowest loop ${g.worstLoop} ms`);
});
