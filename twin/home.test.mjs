// The page the frame serves at home, in a real browser, from the real firmware.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { Frame, closeAll } from './frame.mjs';
import { song } from './world.mjs';
const { chromium } = createRequire((process.env.NODE_PATH || '/usr/lib/node_modules') + '/x.js')('playwright'), browser = await chromium.launch();
test.after(() => browser.close()); test.afterEach(closeAll);
async function house(o = {}) {
  const key = randomBytes(32), f = await new Frame({ epoch: Math.floor(Date.now() / 1000) - 30, nvs: { gf: { quiet_s: 0, quiet_e: 0 }, gf_relay: { key } }, ...o }).start(); await f.run(30000); let line = Promise.resolve(); const turn = fn => (line = line.then(fn, fn)), raw = { web: f.web.bind(f), run: f.run.bind(f) }; f.web = (...a) => turn(() => raw.web(...a)); f.quiet = turn; f.run = ms => turn(() => raw.run(ms));      // one thing at a time
  const s = http.createServer((q, r) => { const b = []; q.on('data', d => b.push(d)).on('end', () => { turn(async () => { const a = await raw.web(q.method, q.url, b.length ? Buffer.concat(b).toString() : undefined, q.headers.origin ? { Origin: 'http://graceframe.local' } : {}); r.writeHead(a.status, { 'content-type': a.type, 'cache-control': 'no-store' }).end(a.body); await raw.run(400); }).catch(() => r.destroy()); }); }); await new Promise(r => s.listen(0, r));
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1, isMobile: true, hasTouch: true, serviceWorkers: 'block' }), p = await c.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept()); await p.goto(`http://localhost:${s.address().port}/`); await p.getByText('Screen image received').waitFor();
  const wide = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'scrolls sideways'), shot = n => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/home-${n}.png` }), tab = async n => { await p.click(`[data-pg=${n}]`); await p.locator('#pg-' + n).waitFor(); await p.waitForTimeout(300); await wide(); };
  return { f, p, errors, tab, shot, key, after: async () => { assert.deepEqual(errors, []); await c.close(); s.close(); await line; await f.stop(); } };
}
test('verses, scenes, favourites, settings', { timeout: 60000 }, async () => {
  const { f, p, tab, shot, after } = await house(); await shot('now'); const before = await p.textContent('#vRef'); await p.click('#btnNew'); await p.waitForFunction(b => document.querySelector('#vRef').textContent !== b, before); assert.match(await p.textContent('#vFrom'), /Version|Bible/); await p.click('#vHeart'); await p.locator('#vHeart.on').waitFor();
  await tab('verses'); await p.fill('#q', 'sparrows'); await p.getByText('Matthew 10:31').first().waitFor(); await shot('verses'); await tab('gallery'); await p.locator('#bgGrid button').nth(5).waitFor(); await shot('scenes'); await tab('settings'); await p.fill('#sName', 'Someone'); await p.click('#btnSaveSettings'); await p.waitForTimeout(900); assert.equal((await f.web('GET', '/api/status')).json.settings.her_name, 'Someone'); await shot('settings'); await after();
});
test('pairing, display trials and switches', { timeout: 60000 }, async () => {
  const { f, p, tab, shot, key, after } = await house(); await tab('moments'); await p.getByText('None yet').waitFor(); await shot('moments'); await p.click('[data-pair=her]'); await p.waitForTimeout(600); await f.run(3000); assert.equal((await f.web('GET', '/api/status')).json.mode, 'pairing'); assert.ok(!(await p.content()).includes(key.toString('base64url'))); await f.run(200000); assert.equal((await f.web('GET', '/api/status')).json.mode, 'verse');
  await tab('settings'); await p.click('[data-try=motion]'); await p.waitForTimeout(600); await f.quiet(() => f.record()); await f.run(20000); assert.ok(f.refreshes.filter(r => r.kind === 'part').length > 4); let st = (await f.web('GET', '/api/stage')).json; assert.equal(st.motion, false, 'trying it must not switch it on'); await f.run(150000); await p.click('[data-try=grey]'); await p.waitForTimeout(600); await f.run(9000); assert.equal((await f.quiet(() => f.glass())).greys, 1);
  await p.locator('[data-stage=motion]').check(); await p.locator('[data-stage=grey]').check(); await p.waitForTimeout(900); st = (await f.web('GET', '/api/stage')).json; assert.ok(st.motion && st.grey); await f.quiet(async () => { await f.cut(); await f.start(); }); await f.run(20000); st = (await f.web('GET', '/api/stage')).json; assert.ok(st.motion && st.grey, 'forgotten after a power cut'); await after();
});
test('a song on the page', { timeout: 60000 }, async () => { const { f, p, shot, after } = await house(); f.world.spotify.play(song('q', 'Morning Light', 200000), f.elapsed + f.now); await f.run(15000); await p.locator('#tTitle').getByText('Morning Light').waitFor(); await shot('song'); await after(); });
