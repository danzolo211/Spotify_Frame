// line.js: the sealed line between a phone and the frame. The other end is
// Spotify_Frame/relay.cpp, and the format is described in relay.h.
// Two mailboxes: words go through the first that takes them, and everybody looks in both.
// The same two are in Spotify_Frame/config.h and in the first lines of send/ and keep/index.html.
export const RELAYS = ['https://ntfy.hostux.net', 'https://ntfy.adminforge.de'];
const PART = 3000, te = new TextEncoder(), td = new TextDecoder(), S = globalThis.crypto.subtle;

export const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const newId = () => b64(crypto.getRandomValues(new Uint8Array(8)));
export const now = () => Math.floor(Date.now() / 1000);

// The key out of whatever was scanned or pasted; null if there is none.
export function readKey(text) {
  const m = String(text ?? '').match(/(?:[#&?]k=|^\s*)([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/); if (!m) return null;
  try { return unb64(m[1]).length === 32 ? m[1] : null; } catch { return null; }
}

// A moment as the frame stores it: a length, a little JSON, then the reel.
export function pack(meta, reel) {
  const m = te.encode(JSON.stringify(meta)); if (m.length > 2048) throw Error('Too many words for one moment.');
  const out = new Uint8Array(2 + m.length + reel.length); out[0] = m.length & 255; out[1] = m.length >> 8; out.set(m, 2); out.set(reel, 2 + m.length); return out;
}
export function unpack(item) { const n = item[0] | item[1] << 8; return { meta: JSON.parse(td.decode(item.subarray(2, 2 + n))), reel: item.slice(2 + n) }; }

export class Line {
  // flip: speak as the frame does (tests and the demo)
  static async open(key, { relays = RELAYS, fetch = globalThis.fetch.bind(globalThis), flip = false, source } = {}) {
    const l = new Line(); l.source = source ?? ((topic, on, relay) => { if (typeof EventSource === 'undefined') return null; const e = new EventSource(`${relay}/${topic}/sse`); e.onmessage = e.onopen = on; return e; }); l.key = key; l.relays = relays; l.sore = relays.map(() => 0); l.turn = Promise.resolve(); l.fetch = (u, o) => fetch(u, { signal: AbortSignal.timeout(10000), ...o }); l.parts = new Map();
    const base = await S.importKey('raw', unb64(key), 'HKDF', false, ['deriveBits']);
    const bits = async (info, n) => new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('graceframe/1'), info: te.encode(info) }, base, n * 8));
    const topic = async d => 'gf' + b64(await bits(d + ' topic', 16)), aes = async d => S.importKey('raw', await bits(d + ' key', 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const [o, i] = flip ? ['up', 'down'] : ['down', 'up'];
    l.out = { topic: await topic(o), key: await aes(o) }; l.in = { topic: await topic(i), key: await aes(i) }; return l;
  }
  async seal(id, part, parts, data) {
    const p = new Uint8Array(10 + data.length); p.set(id); p[8] = part; p[9] = parts; p.set(data, 10);
    const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, this.out.key, p)), box = new Uint8Array(13 + c.length);
    box[0] = 1; box.set(iv, 1); box.set(c, 13); return b64(box);
  }
  async send(payload, { id = newId(), progress, from = 0 } = {}) {
    const raw = unb64(id), n = Math.ceil(payload.length / PART);
    for (let k = from; k < n; k++) {
      const body = await this.seal(raw, k, n, payload.subarray(k * PART, (k + 1) * PART));
      let r; for (const i of this.relays.map((_, i) => i).sort((a, b) => this.sore[a] - this.sore[b])) {   // one that just failed goes last for a while
        try { r = await this.fetch(`${this.relays[i]}/${this.out.topic}`, { method: 'POST', body }); } catch { r = { ok: false, status: r?.status ?? 0 }; }
        this.sore[i] = r.ok ? 0 : Date.now(); if (r.ok) break;
      }
      if (!r.ok) throw Object.assign(Error(r.status === 429 ? 'The relay asked us to slow down.' : r.status ? 'The relay refused it.' : 'No connection.'), { status: r.status, sent: k });
      progress?.((k + 1) / n);
    }
    return id;
  }
  tell(o) { return this.send(te.encode(JSON.stringify({ t: now(), ...o }))); }
  sendItem(item, o) { const p = new Uint8Array(item.length + 1); p[0] = 71; p.set(item, 1); return this.send(p, { ...o, id: unpack(item).meta.id }); }

  // One message off the relay: { json } | { item } | null while parts are missing
  async receive(text) {
    let box; try { box = unb64(text); } catch { return null; } if (box.length < 40 || box[0] !== 1) return null;
    let p; try { p = new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: box.subarray(1, 13) }, this.in.key, box.subarray(13))); } catch { return null; }
    const id = b64(p.subarray(0, 8)), k = p[8], n = p[9], data = p.slice(10); if (!n || n > 22 || k >= n) return null;
    let whole = data;
    if (n > 1) {
      const a = this.parts.get(id) ?? { n, at: Date.now(), got: [] }; this.parts.set(id, a); if (a.n !== n) return null; a.got[k] = data; a.at = Date.now();
      for (let i = 0; i < n; i++) if (!a.got[i]) return null;
      this.parts.delete(id); whole = new Uint8Array(a.got.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a.got) { whole.set(x, o); o += x.length; }
    }
    try { return whole[0] === 123 ? { json: JSON.parse(td.decode(whole)) } : whole[0] === 71 ? { item: whole.slice(1) } : null; } catch { return null; }
  }
  // Everything since a bookmark ('' for all they still have). A bookmark is one message id for each mailbox.
  async poll(since, handle) {
    const marks = String(since ?? '').split(','), read = async (relay, i) => {
      const r = await this.fetch(`${relay}/${this.in.topic}/json?poll=1&since=${marks[i] || 'all'}`, { cache: 'no-store' }); if (!r.ok) throw Object.assign(Error('relay'), { status: r.status });
      const text = await r.text(), mine = this.turn.then(async () => { for (const l of text.split('\n')) { if (!l) continue; let m; try { m = JSON.parse(l); } catch { continue; } if (m.event !== 'message') continue; const got = await this.receive(m.message); if (got) await handle(got, m); marks[i] = m.id; } });
      this.turn = mine.catch(() => {}); return mine;               // never two at once
    };
    const done = await Promise.allSettled(this.relays.map(read)); if (done.every(d => d.status === 'rejected')) throw done[0].reason;
    return this.relays.map((_, i) => marks[i] ?? '').join(',');
  }
  // Keep listening while the app is open. Returns a function that stops.
  listen(since, handle, status = () => {}) {
    let on = true, timer, es = [], busy = false, again = false;
    const pull = async () => { if (!on) return; if (busy) { again = true; return; } busy = true; clearTimeout(timer);
      try { since = await this.poll(since, handle); status(true); } catch { status(false); }
      busy = false; if (again) { again = false; pull(); } else if (on) timer = setTimeout(pull, es.length && es.every(e => e?.readyState === 1) ? 60000 : 12000); };
    const shut = () => { es.forEach(e => e?.close()); es = []; }, open = () => { shut(); es = this.relays.map(r => this.source(this.in.topic, pull, r)); };
    const wake = () => { if (document.visibilityState === 'visible') { open(); pull(); } else shut(); };
    globalThis.document?.addEventListener('visibilitychange', wake); open(); pull();
    return () => { on = false; clearTimeout(timer); shut(); globalThis.document?.removeEventListener('visibilitychange', wake); };
  }
}
