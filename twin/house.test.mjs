// Living in someone's house: routers, power cuts, a wrong password, months of being ignored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Frame, closeAll, EPOCH } from './frame.mjs';
import { song, lrc } from './world.mjs';
import { Line, pack, newId } from '../studio/line.js';
import { encode } from '../studio/reel.js';
import { make } from '../studio/stories.js';

test.afterEach(closeAll);
const mode = async f => (await f.status).mode, KEY = randomBytes(32);
const sane = async f => { const g = await f.glass(); assert.equal(g.ghosts, 0); assert.equal(g.overlaps, 0); assert.deepEqual(f.events.filter(e => /timeout|unknown|watchdog|refused/.test(e.ev)), []); return g; };

test('power comes back before the Wi-Fi does', async () => {
  const f = await new Frame().start({ online: false }); await f.run(60000); assert.equal(await mode(f), 'verse', 'it should show a verse, not a setup page'); assert.ok(!f.events.some(e => e.ev === 'portal'));
  await f.set({ online: true }); await f.run(90000); const s = await f.status; assert.equal(s.device.spotify_link, 'ok'); f.world.spotify.play(song('x', 'Back Again', 200000), f.elapsed + f.now); await f.run(20000); assert.equal(await mode(f), 'spotify'); await sane(f);
});
test('the router was replaced: setup is offered, and given up again', async () => {
  const f = await new Frame().start({ pass: 'a new password' }); await f.run(14 * 60000); assert.ok(!f.events.some(e => e.ev === 'portal')); await f.run(4 * 60000); assert.ok(f.events.some(e => e.ev === 'portal'), 'no way back for her');
  const r = await f.web('POST', '/save?ssid=Twin+Wi-Fi&pass=a+new+password'); void r; await f.run(120000); assert.ok(f.restarts.length >= 1); f.cfg.pass = 'a new password'; await f.run(30000); await sane(f);
});
test('nobody answers the setup page: back to verses', async () => { const f = await new Frame({ cfg: { pass: 'other' } }).start(); await f.run(16 * 60000 + 11 * 60000); assert.equal(f.restarts.length, 1); assert.equal(await mode(f), 'verse'); await sane(f); });
test('a new frame, with nothing to join, asks to be set up', async () => { const f = new Frame(); writeFileSync(f.dir + '/nvs/gf_fallback', '{}'); await f.start(); await f.run(15000); assert.ok(f.events.some(e => e.ev === 'portal')); });
test('a mistyped password reopens setup with an explanation', async () => { const f = await new Frame({ nvs: { gf: { wifi_ssid: 'Twin Wi-Fi', wifi_pass: 'wrong', wifi_pending: true } } }).start(); await f.run(40000); assert.ok(f.events.some(e => e.ev === 'portal')); assert.match((await f.web('GET', '/')).text, /didn&rsquo;t connect/); });
test('Wi-Fi flapping all day', async () => { const f = await new Frame({ cfg: { stride: 12 } }).start(); await f.run(30000); for (let i = 0; i < 60; i++) { await f.set({ online: i % 2 === 1 }); await f.run(60000 + i * 13000); } await f.set({ online: true }); await f.run(120000); assert.equal(await mode(f), 'verse'); assert.equal((await f.status).device.spotify_link, 'ok'); assert.equal(f.restarts.length, 0); await sane(f); });
test('fifty power cuts at awkward moments', async () => {
  const f = new Frame({ nvs: { gf_relay: { key: KEY } } }); const reel = await encode(make('kiss', { text: 'still here' })); const relay = f.world.relay, line = await Line.open(KEY.toString('base64url'), { fetch: async (u, o = {}) => { const r = relay.answer(u, 0, { m: o.method || 'GET', b: o.body && Buffer.from(o.body).toString('base64') }); return { ok: r.s === 200, status: r.s, text: async () => r.b }; } });
  let sent = 0; for (let i = 0; i < 50; i++) { await f.start(); if (i % 5 === 0) { sent++; await line.sendItem(pack({ id: newId(), k: 'kiss', m: f.time(), x: 'n' + i }, reel)); } await f.run(900 + (i * 2741) % 31000); await f.cut(3000); }
  await f.start(); await f.run(90000); assert.equal((await f.web('GET', '/api/stage')).json.moments, sent); const s = await f.status; assert.ok(['verse', 'note'].includes(s.mode)); assert.ok(s.device.verses > 400); await sane(f);
});
test('no data partition at all: the firmware still speaks', async () => { const f = new Frame(); rmSync(f.dir + '/fs', { recursive: true }); writeFileSync(f.dir + '/fs', ''); await f.start(); await f.run(60000); assert.ok((await f.web('GET', '/api/status')).status === 200); });
test('goodnight, the moon, and good morning', async () => {
  const f = await new Frame({ epoch: Date.UTC(2026, 5, 11, 2, 50) / 1000, nvs: { gf_stage: { motion: true } } }).start(); await f.run(300000); assert.equal(await mode(f), 'verse'); await f.run(900000); assert.equal(await mode(f), 'scene'); let g = await f.glass(); assert.ok(g.px.reduce((n, v) => n + (v ? 1 : 0), 0) > 80000, 'the night page should be dark');
  const night = g.px.slice(); await f.run(3 * 3600000); g = await f.glass(); assert.deepEqual(g.px, night, 'it should lie still all night'); await f.run(4.8 * 3600000); assert.equal(await mode(f), 'scene'); await f.run(1200000); assert.equal(await mode(f), 'verse'); await sane(f);
});
test('quiet hours with music still playing', async () => { const f = await new Frame({ epoch: Date.UTC(2026, 5, 11, 2, 50) / 1000 }).start(); f.world.spotify.play(song('n', 'Night Owl', 3600000), 0); await f.run(1200000); assert.equal(await mode(f), 'spotify'); f.world.spotify.playing = false; f.world.spotify.device = false; await f.run(600000); assert.equal(await mode(f), 'scene'); await sane(f); });
const months = (name, epoch, days) => test(name, { timeout: 200000 }, async () => {
  const f = await new Frame({ epoch, cfg: { stride: 50 }, nvs: { gf_relay: { key: KEY }, gf_stage: { motion: true, grey: true, visits: true } } }).start(), S = f.world.spotify, relay = f.world.relay;
  const line = await Line.open(KEY.toString('base64url'), { fetch: async (u, o = {}) => { const r = relay.answer(u, 0, { m: o.method || 'GET', b: o.body && Buffer.from(o.body).toString('base64') }); return { ok: r.s === 200, status: r.s, text: async () => r.b }; } });
  const reels = [await encode(make('kiss', { text: 'x' })), await encode(make('hello', { text: 'hello you' }))]; let sent = 0; const a = song('s1', 'One', 200000), b = song('s2', 'Two', 200000, a); a.next = b; f.world.lyrics.by.One = lrc('One', 200000);
  for (let d = 0; d < days; d++) { await f.run(9 * 3600000); sent++; await line.sendItem(pack({ id: newId(), k: 'kiss', m: f.time(), x: 'day ' + d }, reels[d & 1])); await f.run(3 * 3600000); S.device = true; S.play(a, f.elapsed + f.now); await f.run(5400000); S.playing = false; S.device = false; await f.run(3.5 * 3600000); if (d % 3 === 2) { await f.set({ online: false }); await f.run(1800000); await f.set({ online: true }); } else await f.run(1800000); await f.run(6.5 * 3600000); }
  const g = await sane(f), st = (await f.web('GET', '/api/stage')).json; assert.equal(st.moments, sent); assert.equal(f.restarts.length, 0); assert.ok(g.worstLoop < 30000, 'loop stalled ' + g.worstLoop); const perYear = Math.round((g.full + g.part + g.greys) / days * 365);
  console.log(`# ${days} days: ${g.full} full, ${g.part} partial, ${g.greys} four-tone; about ${perYear} a year; ${(g.written / days / 1024).toFixed(0)} KB of flash a day; slowest loop ${g.worstLoop} ms`);
});
months('ten summer days', EPOCH, 10);
months('the week the clocks change', Date.UTC(2026, 9, 29, 12) / 1000, 7);
