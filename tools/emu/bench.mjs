// The real thing, minus the hardware: the shipped firmware file on Espressif's own
// ESP32-S3 emulator, installed by the real installer through the real esptool, with
// a virtual e-paper panel and button. See README.md.
//
//   node tools/emu/bench.mjs SCENARIO     install | rescue | air | odd
//
// Everything runs in a sealed network of its own. The names ntfy.sh, github.io and
// pool.ntp.org lead to stand-ins inside this file, and nothing can reach the real ones.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import https from 'node:https';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { Relay } from '../../twin/world.mjs';
import { Line, pack, unpack, newId, readKey } from '../../studio/line.js';
import { encode, decode } from '../../studio/reel.js';
import { make } from '../../studio/stories.js';

const ROOT = new URL('../..', import.meta.url).pathname, scenario = process.argv[2];
const need = n => { if (!process.env[n]) { console.error(`Set ${n}. See tools/emu/README.md.`); process.exit(2); } return process.env[n]; };
const EMU = need('GF_EMU'), PARTS = need('GF_PARTS'), OLD = need('GF_OLD'), HOME = need('GF_PYHOME');
if (!process.env.GF_SEALED) {                   // start again inside the sealed network
  const r = spawnSync('unshare', ['-n', '-m', 'sh', '-c', `mount --bind "$GF_RESOLV" /etc/resolv.conf && python3 -c "
import socket,fcntl,struct
s=socket.socket(); fcntl.ioctl(s,0x8914,struct.pack('16sh14x',b'lo',0x49))" && exec node "$0" "$1"`, new URL(import.meta.url).pathname, scenario],
    { stdio: 'inherit', env: { ...process.env, GF_SEALED: '1', GF_RESOLV: (() => { const f = path.join(mkdtempSync(path.join(tmpdir(), 'gf-')), 'resolv.conf'); writeFileSync(f, 'nameserver 127.0.0.1\n'); return f; })() } });
  process.exit(r.status ?? 1);
}
for (const k of Object.keys(process.env)) if (/_proxy$/i.test(k)) delete process.env[k];

// A Monday, eleven in the morning, whatever the hour here: the frame rests at night.
const real = Date.now.bind(Date), t0 = real(), START = Date.UTC(2026, 11, 28, 16, 0, 0), clock = () => START + real() - t0; Date.now = clock;
const T = mkdtempSync(path.join(tmpdir(), `gf-${scenario}-`)), at = f => path.join(T, f), sleep = ms => new Promise(r => setTimeout(r, ms));
const say = (...a) => console.log(`[${((real() - t0) / 1000).toFixed(0).padStart(3)}s ${scenario}]`, ...a);
const until = async (what, f, s = 90) => { const end = Date.now() + s * 1000; for (let why; ;) { try { const r = await f(); if (r) return r; } catch (e) { why = e; } if (Date.now() > end) throw Error(`waited ${s} s for ${what}${why ? ': ' + why.message : ''}`); await sleep(400); } };

// ------------------------------------------------------------ the stand-ins
const dns = dgram.createSocket('udp4').on('message', (q, r) => { let i = 12; while (q[i]) i += q[i] + 1; const type = q.readUInt16BE(i + 1), head = Buffer.from(q.subarray(0, 12)); head.writeUInt16BE(0x8180, 2); head.writeUInt16BE(type === 1 ? 1 : 0, 6); head.writeUInt32BE(0, 8); const a = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 10, 0, 2, 1]); dns.send(Buffer.concat([head, q.subarray(12, i + 5), ...(type === 1 ? [a] : [])]), r.port, r.address); }).bind(53, '127.0.0.1');
const ntp = dgram.createSocket('udp4').on('message', (q, r) => { const b = Buffer.alloc(48), s = Math.floor(clock() / 1000) + 2208988800; b[0] = 0x24; b[1] = 1; q.copy(b, 24, 40, 48); for (const o of [16, 32, 40]) b.writeUInt32BE(s >>> 0, o); ntp.send(b, r.port, r.address); }).bind(123, '127.0.0.1');
const relay = new Relay(), shelf = { fault: '', served: [] }, strangers = new Set();
function serve(req, res) {
  const host = req.headers.host.split(':')[0], body = [];
  req.on('data', d => body.push(d)).on('end', () => {
    if (host === 'ntfy.sh') { const a = relay.answer('https://ntfy.sh' + req.url, clock(), { m: req.method, b: Buffer.concat(body).toString('base64') }); res.writeHead(a.s, { 'content-length': Buffer.byteLength(a.b) }); return res.end(a.b); }
    if (host === 'danzolo211.github.io') {
      const f = path.join(at('project'), decodeURI(req.url).replace('/Spotify_Frame/', '')); if (!existsSync(f)) { res.writeHead(404, { 'content-length': 0 }); return res.end(); }
      const b = Buffer.from(readFileSync(f)), bin = f.endsWith('.bin'); shelf.served.push(path.basename(f));
      if (shelf.fault === 'signature' && f.endsWith('.sig')) b[b.length - 1] ^= 1; if (shelf.fault === 'damage' && bin) b[b.length >> 1] ^= 1;
      res.writeHead(200, { 'content-length': b.length }); if (shelf.fault === 'cut' && bin) return res.write(b.subarray(0, 0x60000), () => res.destroy()); return res.end(b);
    }
    strangers.add(host); res.writeHead(404, { 'content-length': 0 }); res.end();
  });
}

// ------------------------------------------------------------ the frame
const board = at('board.json'); writeFileSync(board, JSON.stringify({ parts: { glass: { module: path.join(PARTS, 'panel.wasm'), pins: { CS: 10, CLK: 14, DIN: 21, DC: 11, RST: 12, BUSY: 13 } }, button: { module: path.join(PARTS, 'pushbutton.wasm'), pins: { A: 0 } } } }));
let emu, log = '';
async function power(flash, { download = false } = {}) {
  log = ''; const a = ['--chip', 'esp32s3', '--firmware', flash, '--psram-size', '8M', '--control-tcp', '127.0.0.1:5556', '--log-color', 'never', '--net', 'user,net=10.0.2.0/24' + (download ? '' : ',hostfwd=tcp:127.0.0.1:80-:80'), '--wifi-ssid', 'GraceFrameEmu', '--wifi-password', 'test-network-123', '--wifi-auth', 'wpa2-psk'];
  if (download) a.push('--strap-mode', '0x02', '--uart-tcp', '127.0.0.1:5555'); else a.push('--cosim-board', board);
  emu = spawn(EMU, a, { cwd: T, stdio: ['ignore', 'pipe', 'pipe'] }); emu.stdout.on('data', d => log += d); emu.stderr.on('data', () => {}); await until('the emulator', () => control('ping'), 20);
}
const control = line => new Promise((ok, no) => { const c = net.connect(5556, '127.0.0.1', () => c.write(line + '\n')); let b = ''; c.setTimeout(20000, () => c.destroy(Error('silent'))); c.on('data', d => { b += d; if (b.endsWith('\n')) { c.end(); b.startsWith('ok') ? ok(b.slice(3).trim() || 'ok') : no(Error(b.trim())); } }).on('error', no); });
async function off(save) { if (save) await control('read-region 0x0 0x1000000 ' + path.basename(save)); const e = emu; emu = 0; await new Promise(r => { e.on('exit', r); e.kill('SIGKILL'); }); }
const flash = f => readFileSync(f), web = (p, body) => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port: 80, path: p, method: body ? 'POST' : 'GET', timeout: 6000, headers: body ? { 'content-type': 'application/json' } : {} }, r => { const b = []; r.on('data', d => b.push(d)).on('end', () => { const x = Buffer.concat(b); try { ok(JSON.parse(x)); } catch { ok(x); } }); }); q.on('error', no).on('timeout', () => q.destroy(Error('slow'))); q.end(body && JSON.stringify(body)); });
const glass = async () => Buffer.from((await control('part glass render')), 'hex'), counts = async () => Object.fromEntries((await control('part glass state')).split(' ').map(x => x.split('=')));
const bits = async want => { const g = await glass(); let bad = 0; for (let i = 0; i < 15000; i++) for (let v = (g[i] ^ 255) ^ want[i]; v; v &= v - 1) bad++; return bad; };   // the reel's 1 is ink, the panel's 1 is paper
const still = async () => { for (let last; ;) { await sleep(2500); const g = (await glass()).toString('hex'), c = await counts(); if (g === last && c.busy === 'false') return; last = g; } };
const hold = async ms => { await control('part button input press'); await control(`part button input release after ${ms}`); await sleep(ms + 600); };
function picture(name) { return glass().then(g => { const f = path.join(process.env.GF_SHOTS || T, `emu-${name}.pbm`); writeFileSync(f, Buffer.concat([Buffer.from('P4\n400 300\n'), g.map(b => b ^ 255)])); }); }

// ------------------------------------------------------------ his laptop
function project(old) {
  const p = at('project'); mkdirSync(p); for (const f of ['Install.ps1', 'tools/install', 'tools/release']) cpSync(path.join(ROOT, f), path.join(p, f), { recursive: true });
  execFileSync(path.join(HOME, 'python/bin/python'), ['-B', path.join(ROOT, 'tools/emu/trust.py'), path.join(ROOT, 'firmware'), path.join(p, 'firmware'), 'ntfy.sh', 'danzolo211.github.io']);
  mkdirSync(at('home')); symlinkSync(path.join(HOME, 'python'), at('home/python'));
  if (old) { mkdirSync(path.join(p, 'Spotify_Frame')); cpSync(path.join(OLD, 'secrets.h'), path.join(p, 'Spotify_Frame/secrets.h')); }
  https.createServer({ cert: readFileSync(path.join(p, 'firmware/server.pem')), key: readFileSync(path.join(p, 'firmware/server-key.pem')) }, serve).on('tlsClientError', e => say('TLS', e.message)).listen(443, '127.0.0.1');
}
// Runs Install.ps1 and answers its questions the way a person would.
function installer(args, answers) {
  const p = spawn('pwsh', ['-NoProfile', '-File', at('project/Install.ps1'), ...args], { env: { ...process.env, GRACEFRAME_HOME: at('home') } }); let out = '', from = 0; const todo = [...answers]; let busy = false;
  const look = async () => { if (busy) return; busy = true; while (todo.length) { const m = out.slice(from).match(todo[0][0]); if (!m) break; from += m.index + m[0].length; const [, a] = todo.shift(); const v = typeof a === 'function' ? await a() : a; if (v !== undefined) p.stdin.write(v + '\n'); } busy = false; };
  const hear = d => { out += d; if (process.env.GF_LOUD) process.stdout.write(d); look(); }; p.stdout.on('data', hear); p.stderr.on('data', hear);
  const tick = setInterval(look, 300); return new Promise(r => p.on('exit', code => { clearInterval(tick); r({ code, out, left: todo.map(x => String(x[0])) }); }));
}
const PORT = ['-Port', 'socket://127.0.0.1:5555', '-Address', '127.0.0.1'];
const fine = (r, code = 0) => { if (r.code !== code || r.left.length) { console.log(r.out); throw Error(`the installer ended with ${r.code}; unasked: ${r.left}`); } return r; };
const region = (b, a, n) => createHash('sha256').update(b.subarray(a, a + n)).digest('hex');

const oldFlash = () => { cpSync(path.join(OLD, 'flash.bin'), at('flash.bin')); return at('flash.bin'); };
const running = async (seq, s = 90) => until(`update ${seq} to run`, async () => { const d = await web('/api/install-check'); return d.refreshes >= 3 && d.sequence === seq && d; }, s);
async function installed() {                     // the same result as the installer, without the wait
  const f = oldFlash(); execFileSync(path.join(HOME, 'python/bin/python'), ['-B', path.join(ROOT, 'tools/emu/ready.py'), f, at('project')], { env: { ...process.env, GRACEFRAME_HOME: at('home') } }); await power(f); return f;
}
async function phone(key) { const line = await Line.open(key, { fetch: async (u, o = {}) => { const r = relay.answer(u, clock(), { m: o.method || 'GET', b: o.body && Buffer.from(o.body).toString('base64') }); return { ok: r.s === 200, status: r.s, text: async () => r.b }; } }); const p = { line, seen: '', events: [], items: [] }; p.read = async () => { p.seen = await line.poll(p.seen, m => m.json ? p.events.push(m.json) : p.items.push(unpack(m.item))); return p.events; }; p.heard = (e, i, s = 60) => until(`"${e}"`, async () => (await p.read()).find(x => x.e === e && x.i === i), s); p.send = async (k, reel) => { const i = newId(); await line.sendItem(pack({ id: i, k, m: Math.floor(clock() / 1000), x: 'words' }, reel)); return i; }; return p; }
async function scan() {                          // read the pairing code off the glass, as a camera would
  const jsQR = createRequire(import.meta.url)(path.join(ROOT, 'studio/vendor/jsqr.js')), g = await glass(), px = new Uint8ClampedArray(400 * 300 * 4); for (let i = 0; i < 120000; i++) px.fill(g[i >> 3] >> 7 - i % 8 & 1 ? 255 : 0, i * 4, i * 4 + 4);
  return (jsQR.default ?? jsQR)(px, 400, 300)?.data;
}
const hello = await encode(make('hello', { text: 'hi, you' })), kiss = await encode(make('kiss', { text: 'for you' })), end = async r => (await decode(r)).frames.at(-1).bits;

// ------------------------------------------------------------ the scenarios
const all = {
  // The evening itself: old program, installer, first checks, phones, power cut.
  async install() {
    project(true); const f = oldFlash(), before = flash(f); await power(f, { download: true }); let him, id;
    const r = await installer(PORT, [
      [/ones it was built with/, undefined], [/Type INSTALL/, 'INSTALL'],
      [/every byte of the frame/, async () => { const now = at('after.bin'); await control('read-region 0x0 0x1000000 after.bin'); const a = flash(now); assert.equal(region(a, 0x9000, 0x5000), region(before, 0x9000, 0x5000), 'settings changed'); assert.equal(region(a, 0x610000, 0x9e0000), region(before, 0x610000, 0x9e0000), 'storage changed'); assert.equal(region(a, 0x10000, 0x300000), region(before, 0x10000, 0x300000), 'old program changed'); assert.equal(region(a, 0, 0x9000), region(before, 0, 0x9000)); }],
      [/Restart the frame now/, async () => { await off(f); await power(f); say('restarted into the new program'); }],
      [/Ready for updates over Wi-Fi/, async () => { await picture('first-verse'); }],
      [/first checks together/, 'y'],
      [/test card is up/, async () => { await still(); await picture('chart'); return 'y'; }],
      [/two clear, even greys/, async () => { await still(); assert.ok(+(await counts()).grey >= 1, 'no four-tone refresh'); return 'n'; }],
      [/Two birds just moved/, async () => { await still(); assert.ok(+(await counts()).partial >= 8, 'nothing moved'); await picture('birds'); return 'y'; }],
      [/does your phone say it was shown/, async () => {
        const s = await web('/api/stage'); assert.deepEqual([s.grey, s.motion], [false, true]);
        await hold(4500); await until('her code', async () => /keep\//.test(await scan() ?? '')); await picture('pairing'); await hold(4500); const url = await until('his code', async () => { const u = await scan(); return /send\//.test(u ?? '') && u; });
        him = await phone(readKey(url)); say('paired from the code on the glass'); id = await him.send('hello', hello); await him.heard('got', id); await him.heard('shown', id, 90); await until('the finished picture', async () => await bits(await end(hello)) === 0, 60); await picture('story'); return 'y'; }],
      [/sent in their app/, 'y'], [/phone buzz/, 'n'], [/return to a verse/, 'y'],
      [/Press Enter once it has power/, async () => { await off(f); await power(f); return ''; }],
      [/Everything that matters works/, undefined]]);
    fine(r); const st = await web('/api/settings'), sp = await web('/api/status'); assert.equal(st.her_name, 'Someone'); say('settings survived', JSON.stringify({ name: st.her_name, verse_min: st.verse_min, quiet: [st.quiet_start, st.quiet_end] }), 'spotify', JSON.stringify(sp.spotify ?? sp.sp ?? {}).slice(0, 160));
    await until('the story to come back after the power cut', async () => await bits(await end(hello)) === 0, 60); await hold(1200); await him.heard('heart', id, 60); say('a long press left a heart');
    await off(f); assert.ok(flash(f).includes('gf_fallback'), 'private settings were not kept'); for (const w of ['NOTES_TOPIC', 'fixture-topic']) assert.ok(!r.out.includes(w)); for (const w of ['fixture-refresh', 'fedcba98', 'test-network']) assert.ok(!r.out.includes(w), 'the installer printed something private');
  },
  // Cable pulled while writing, then again, then both ways back.
  async rescue() {
    project(true); const f = oldFlash(), before = flash(f); await power(f, { download: true });
    const p = installer(PORT, [[/Type INSTALL/, 'INSTALL'], [/Leave the cable in/, async () => { await sleep(4000); await off(f + '.cut').catch(() => {}); if (emu) await off(); }]]); let r = await p; assert.equal(r.code, 1); assert.match(r.out, /being written to[\s\S]*Undo|lost/); say('the cable came out while writing');
    assert.ok(existsSync(f + '.cut')); const half = flash(f + '.cut'); assert.notEqual(region(half, 0x310000, 0x300000), region(before, 0x310000, 0x300000), 'it was not caught writing'); assert.equal(region(half, 0, 0x310000), region(before, 0, 0x310000));
    await power(f + '.cut'); await until('the old program', async () => (await web('/api/status')).mode); await until('its verse', async () => +(await counts()).full >= 3); await off(); say('the old program still starts');
    cpSync(f + '.cut', f); await power(f, { download: true }); fine(await installer(PORT, [[/Type INSTALL/, 'INSTALL'], [/Restart the frame now/, async () => { await off(f); await power(f); }], [/first checks together/, 'n']])); await web('/api/settings', { her_name: 'Changed since' }); await sleep(3000); await off(f); say('a second try worked');
    await power(f, { download: true }); fine(await installer([...PORT, '-Undo'], [[/Type UNDO/, 'UNDO'], [/earlier program starts/, undefined]])); await off(f); await power(f); await until('the old program', async () => (await web('/api/settings')).her_name === 'Changed since'); await until('no trace of the new one', async () => !(await web('/api/install-check')).version); await off(f); say('undone, settings kept');
    await power(f, { download: true }); fine(await installer([...PORT, '-Restore'], [[/Type RESTORE/, 'RESTORE'], [/Every byte matches/, undefined]])); await off(f); assert.equal(region(flash(f), 0, 1 << 24), region(half, 0, 1 << 24)); say('restored exactly');
  },
  // Boards and settings that are not what the installer expects.
  async odd() {
    project(false); const f = oldFlash(), good = flash(f); const put = b => { writeFileSync(f, b); return power(f, { download: true }); };
    const refuse = async (what, b, words, answers = []) => { await put(b); const r = await installer(PORT, answers); assert.equal(r.code, 1, r.out); assert.match(r.out, words); await off(f); assert.equal(region(flash(f), 0, 1 << 24), region(b, 0, 1 << 24), what + ': it wrote something'); say('refused, unchanged:', what); };
    await refuse('no secrets.h', good, /no secrets\.h to carry it over/);
    const blank = Buffer.alloc(1 << 24, 255); blank.set(good.subarray(0, 0x8000)); await refuse('an empty board', blank, /laid out differently/);
    mkdirSync(at('project/Spotify_Frame')); writeFileSync(at('project/Spotify_Frame/secrets.h'), readFileSync(path.join(OLD, 'secrets.h'), 'utf8').replace('fixture-refresh', 'another-refresh'));
    await refuse('other private settings, answered no', good, /differ between secrets\.h[\s\S]*Spotify sign-in/, [[/Use the ones in secrets/, 'n']]);
    await refuse('no at the last question', good, /Stopped before writing/, [[/Use the ones/, 'y'], [/Type INSTALL/, 'no thanks']]);
    // Startup code from another version: keep it (no wireless updates), then replace it.
    cpSync(path.join(OLD, 'secrets.h'), at('project/Spotify_Frame/secrets.h')); const b = Buffer.from(good), boot = Buffer.from(b.subarray(0, 0x8000)), seal = execFileSync(path.join(HOME, 'python/bin/python'), ['-B', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools/install'))}); import blanks; b=bytearray(sys.stdin.buffer.read()); i=b.index(b'v5.'); b[i:i+3]=b'v4.'; sys.stdout.buffer.write(blanks.seal(bytes(b)))`], { input: boot, maxBuffer: 1 << 20 }); b.set(seal);
    await put(b); fine(await installer(PORT, [[/Replace the startup code/, 'n'], [/Type INSTALL/, 'INSTALL'], [/Restart the frame now/, async () => { await off(f); await power(f); }], [/Updates over Wi-Fi are off/, undefined], [/first checks/, 'n']])); await off(f); assert.equal(region(flash(f), 0, 0x8000), region(b, 0, 0x8000)); say('kept the other startup code, updates off');
    await power(f, { download: true }); fine(await installer(PORT, [[/running version 2\.1/, undefined], [/Replace the startup code/, 'y'], [/Type INSTALL/, 'INSTALL'], [/Restart the frame now/, async () => { await off(f); await power(f); }], [/Ready for updates over Wi-Fi/, undefined], [/first checks/, 'n']])); await off(f); assert.equal(region(flash(f), 0, 0x8000), region(good, 0, 0x8000)); say('replaced it, updates on, installed over itself');
  },
  // Updates over the air, good and bad, with a power cut during the trial.
  async air() {
    project(true); const f = await installed(); await running(2); await web('/api/settings', { spotify_on: false }); await running(2); const up = () => web('/api/update'), check = () => web('/api/update/check', {}), phase = (p, s = 120) => until('update ' + p, async () => { const u = await up(); return p.split('|').includes(u.phase) && u; }, s);
    assert.ok((await up()).configured); await check(); assert.equal((await phase('failed|up_to_date')).sequence, 2); say('nothing published: it carries on');
    fine(await installer(['-Release'], [[/seen this exact version/, 'y'], [/offered it/, 'y'], [/Signed\. The three/, undefined]])); const signed = readFileSync(at('project/ota/firmware-3.bin')); for (const w of ['fixture-refresh', '0123456789abcdef0123456789abcdef', 'test-network']) assert.ok(!signed.includes(w), 'the update carries something private');
    for (const [fault, words] of [['signature', /authentic/], ['cut', /download/i], ['damage', /verif/i]]) { shelf.fault = fault; await check(); await sleep(1500); const u = await phase('failed'); assert.match(u.message, words); assert.equal(u.sequence, 2); say('refused:', fault, '-', u.message); } shelf.fault = '';
    await check(); await phase('staged'); await web('/api/update/install', {}); const u = await until('the trial', async () => { const u = await up(); return u.sequence === 3 && u; }, 90); say('running update 3 on trial', u.phase); await until('it to be accepted', async () => { const u = await up(); return u.sequence === 3 && !u.trial && u.phase === 'idle'; }, 120); say('accepted'); await picture('after-update');
    const s = await web('/api/settings'); assert.equal(s.her_name, 'Someone');
    fine(await installer(['-Release'], [[/seen this/, 'y'], [/offered it/, 'y'], [/Signed/, undefined]])); await check(); await phase('staged'); await web('/api/update/install', {}); await until('trial of 4', async () => (await up()).sequence === 4, 90); await off(f); await power(f); await running(3); say('power cut during the trial of 4: back to 3'); await check(); const b = await phase('failed'); assert.match(b.message, /block/i); say('and it will not try 4 again:', b.message); await off();
  },
};
let bad = 0;
try { await all[scenario](); assert.deepEqual([...strangers].filter(h => !/spotify|lrclib|google|gstatic/.test(h)), []); say('PASSED'); } catch (e) { bad = 1; say('FAILED', e.stack); if (emu) { try { say('glass', await control('part glass state'), await web('/api/update').catch(e => e.message)); await picture('failed-' + scenario); } catch { } } console.log(log.slice(-4000)); }
if (emu) emu.kill('SIGKILL'); if (!bad) rmSync(T, { recursive: true, force: true }); else say('left in', T); process.exit(bad);
