import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './safefile.js';

// The power of other PCs (Server › ⚡ Power): this Agent HQ, the "mother",
// sends its agents' model requests to other PCs too, so more agents work at
// the same time, and work goes to the fastest PC that is free (one with a
// graphics card answers many times faster than a processor).
//
// Two kinds of helpers:
//
// - Another Agent HQ that lends its power (server/lend.js): it joins with a
//   join key made here (this PC's addresses, a code that works for 30
//   minutes, and the fingerprint of this PC's certificate authority), and
//   then asks for work: the mother never connects to it. So its Ollama stays
//   private to it, and it works from behind any router, as long as it can
//   reach the mother. The protocol, all under /pool/ with its own token:
//
//     POST /pool/join        { code, name, hw, id }   → { id, token, mother }
//     POST /pool/hello       what it has and does, every 10 s → { slots, paused, want }
//     GET  /pool/work        waits up to 25 s for a request → a job, or 204
//     POST /pool/work/ID     the answer, streamed as Ollama writes it (ndjson)
//     POST /pool/work/ID/fail { status, error }
//     POST /pool/leave
//
// - An Ollama on another PC, by its address (OLLAMA_HOST=0.0.0.0 there):
//   the mother calls it directly.
//
// One request always runs on one PC (a model split over PCs through the
// network would be slower than on one). Each task keeps to the PC that
// answered its last step: that PC still has the task's text in memory.

const CODE_MS = 30 * 60_000;
const OFFLINE_MS = 35_000;
const PICKUP_MS = 20_000;
const POLL_MS = 25_000;
const MAX_WORKERS = 64;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const randomId = (bytes = 6) => crypto.randomBytes(bytes).toString('base64url');
const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const clipName = (s, fallback = 'PC') => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || fallback;

export class PoolError extends Error {
  constructor(key, status = 400, vars = {}) {
    super(key);
    this.status = status;
    this.vars = vars;
  }
}

// ---------- the join key: everything a PC needs to join, in one line ----------

// "HQJ1." + base64url({ u: [addresses], c: code, f: fingerprint })
export function makeJoinKey({ urls, code, fingerprint = '' }) {
  return `HQJ1.${Buffer.from(JSON.stringify({ u: urls, c: code, f: fingerprint })).toString('base64url')}`;
}
export function readJoinKey(text) {
  const s = String(text || '').trim().replace(/\s+/g, '');
  const m = /^HQJ1\.([A-Za-z0-9_-]+)$/.exec(s);
  if (!m) return null;
  try {
    const j = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    const urls = (Array.isArray(j.u) ? j.u : []).filter((u) => typeof u === 'string' && /^https?:\/\/[^\s/]+$/.test(u)).slice(0, 12);
    if (!urls.length || typeof j.c !== 'string' || !j.c) return null;
    return { urls, code: j.c.slice(0, 40), fingerprint: typeof j.f === 'string' ? j.f.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() : '' };
  } catch {
    return null;
  }
}

// This Agent HQ's own id (a PC can't join itself).
export function instanceId(dataDir) {
  const file = path.join(dataDir, 'instance-id');
  try {
    const id = fs.readFileSync(file, 'utf8').trim();
    if (id) return id;
  } catch {
    // (first start)
  }
  const id = randomId(9);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, id);
  } catch {
    // (a read-only folder: a new id every start)
  }
  return id;
}

// Options that are about one PC's hardware (threads, graphics card layers):
// the PC that runs the request decides those for itself.
const MACHINE_OPTIONS = ['num_thread', 'num_gpu', 'main_gpu', 'num_batch', 'low_vram', 'use_mmap', 'use_mlock', 'numa'];
export function portableBody(body) {
  const out = { ...body };
  if (out.options && typeof out.options === 'object') {
    out.options = { ...out.options };
    for (const k of MACHINE_OPTIONS) delete out.options[k];
  }
  return out;
}

// ---------- the mother ----------

export class Pool {
  // wanted(): the models the team uses (helpers download them when they may)
  constructor({ dataDir, id, wanted = () => [], onTargets = () => {}, audit = () => {} }) {
    this.file = path.join(dataDir, 'pool.json');
    this.id = id;
    this.wanted = wanted;
    this.onTargets = onTargets;
    this.audit = audit;
    this.live = new Map(); // worker or Ollama id → what it has and does now
    this.jobs = new Map(); // job id → { id, workerId, op, body, resolve, reject, started, timer, signal }
    this.local = { speed: new Map(), done: 0, tokens: 0 };
    this.asked = new Set(); // models a request wanted that a helper didn't have
    const got = readJsonFile(this.file)?.data || {};
    this.data = {
      on: got.on !== false,
      workers: Array.isArray(got.workers) ? got.workers.filter((w) => w?.id && w.hash) : [],
      ollamas: Array.isArray(got.ollamas) ? got.ollamas.filter((o) => o?.id && o.url) : [],
      codes: Array.isArray(got.codes) ? got.codes.filter((c) => c?.hash && c.expiresAt > Date.now()) : [],
    };
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref?.();
    this.pollOllamas();
  }

  save() {
    this.data.codes = this.data.codes.filter((c) => c.expiresAt > Date.now());
    writeJsonFile(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
  }

  stop() {
    clearInterval(this.timer);
    for (const l of this.live.values()) for (const w of l.waiters || []) w.end();
  }

  liveOf(id) {
    let l = this.live.get(id);
    if (!l) {
      l = { online: false, lastSeen: 0, hw: null, models: [], loaded: [], offered: 0, ready: false, kind: '', version: '', ip: '', pulls: [], busy: 0, waiters: [], queue: [], done: 0, failed: 0, tokens: 0, speed: new Map(), error: '' };
      this.live.set(id, l);
    }
    return l;
  }

  // ---------- joining ----------

  // A join key (shown once): this PC's addresses, a new code, its CA's fingerprint.
  makeKey({ urls, fingerprint = '' }) {
    if (!urls.length) throw new PoolError('pool.notOpen', 409);
    const code = randomId(9);
    const expiresAt = Date.now() + CODE_MS;
    this.data.codes = [...this.data.codes.filter((c) => c.expiresAt > Date.now()), { hash: sha256(code), expiresAt }].slice(-20);
    this.save();
    return { key: makeJoinKey({ urls, code, fingerprint }), expiresAt };
  }

  join({ code, name, hw, id, ip }) {
    if (!this.data.on) throw new PoolError('pool.off', 403);
    const ok = this.data.codes.some((c) => c.expiresAt > Date.now() && sameText(c.hash, sha256(code)));
    if (!ok) throw new PoolError('pool.badCode', 401);
    if (id && id === this.id) throw new PoolError('pool.self', 409);
    if (this.data.workers.length >= MAX_WORKERS) throw new PoolError('pool.tooMany', 409);
    // the same PC joining again (its id): it gets a new token, keeps its place
    const token = `hqw_${crypto.randomBytes(24).toString('base64url')}`;
    let w = id ? this.data.workers.find((x) => x.peer === id) : null;
    if (w) Object.assign(w, { hash: sha256(token), name: clipName(name, w.name), ip });
    else {
      w = { id: randomId(6), peer: String(id || '').slice(0, 40), name: clipName(name), hash: sha256(token), createdAt: Date.now(), paused: false, slots: 0, ip };
      this.data.workers.push(w);
    }
    this.save();
    const l = this.liveOf(w.id);
    Object.assign(l, { hw: hw && typeof hw === 'object' && JSON.stringify(hw).length < 4000 ? hw : null, ip, lastSeen: Date.now(), online: true });
    this.audit({ event: 'pool-join', ip, detail: w.name });
    return { id: w.id, token, mother: this.id };
  }

  byToken(token) {
    if (!String(token).startsWith('hqw_')) return null;
    const h = sha256(token);
    return this.data.workers.find((w) => sameText(w.hash, h)) || null;
  }

  // ---------- a helper says what it has and does ----------

  hello(w, body = {}, ip = '') {
    const l = this.liveOf(w.id);
    const was = l.online && l.ready;
    const models = Array.isArray(body.models) ? body.models.filter((m) => typeof m === 'string').slice(0, 300) : [];
    Object.assign(l, {
      online: true,
      lastSeen: Date.now(),
      ip,
      hw: body.hw && typeof body.hw === 'object' && JSON.stringify(body.hw).length < 4000 ? body.hw : l.hw,
      models,
      loaded: Array.isArray(body.loaded) ? body.loaded.slice(0, 20) : [],
      offered: Math.max(0, Math.min(16, Math.round(Number(body.slots) || 0))),
      ready: Boolean(body.ready),
      kind: String(body.kind || ''),
      version: String(body.version || '').slice(0, 20),
      pulls: Array.isArray(body.pulls) ? body.pulls.slice(0, 10) : [],
      lent: body.lent && typeof body.lent === 'object' ? body.lent : null,
      error: String(body.error || '').slice(0, 200),
    });
    if (clipName(body.name, w.name) !== w.name && !w.renamed) {
      w.name = clipName(body.name, w.name);
      this.save();
    }
    if (!was && l.ready) this.onTargets();
    return { slots: this.slotsOf(w), paused: w.paused || !this.data.on, want: this.wantedBy(l) };
  }

  // The places a helper lends: what it offers, or fewer when the mother says so.
  slotsOf(w) {
    const l = this.liveOf(w.id);
    return w.slots ? Math.min(w.slots, l.offered || w.slots) : l.offered;
  }

  // The team's models this helper doesn't have yet.
  wantedBy(l) {
    const want = new Set([...this.wanted(), ...this.asked].filter(Boolean));
    const has = (m) => l.models.includes(m) || l.models.includes(`${m}:latest`);
    return [...want].filter((m) => !has(m)).slice(0, 5);
  }

  // ---------- work ----------

  // GET /pool/work: a job for this helper, as soon as there is one (or 204).
  work(w, req, res) {
    const l = this.liveOf(w.id);
    l.lastSeen = Date.now();
    l.online = true;
    const job = l.queue.shift();
    if (job) return this.hand(job, res);
    const waiter = {
      res,
      end: () => {
        clearTimeout(waiter.timer);
        l.waiters = l.waiters.filter((x) => x !== waiter);
        if (!res.headersSent) res.writeHead(204).end();
      },
    };
    waiter.timer = setTimeout(waiter.end, POLL_MS);
    l.waiters.push(waiter);
    req.on('close', () => {
      clearTimeout(waiter.timer);
      l.waiters = l.waiters.filter((x) => x !== waiter);
    });
  }

  hand(job, res) {
    job.handed = true;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ id: job.id, op: job.op, body: job.body }));
  }

  // POST /pool/work/ID: the answer, passed on to the agent as it comes.
  result(w, id, req, res) {
    const job = this.jobs.get(id);
    if (!job || job.workerId !== w.id || job.started) {
      res.writeHead(410, { 'Content-Type': 'application/json' });
      return res.end('{"error":"pool.gone"}');
    }
    job.started = true;
    job.req = req;
    clearTimeout(job.timer);
    const l = this.liveOf(w.id);
    l.lastSeen = Date.now();
    let finished = false;
    const finish = (status) => {
      if (finished) return;
      finished = true;
      this.jobs.delete(id);
      l.busy = Math.max(0, l.busy - 1);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 200 ? '{"ok":true}' : '{"error":"pool.cancelled"}');
    };
    req.on('end', () => {
      l.done++;
      finish(200);
    });
    req.on('error', () => finish(499));
    req.on('close', () => finish(req.complete ? 200 : 499));
    // the agent stopped reading (stopped, or the answer repeated itself): the helper stops too
    const gone = () => {
      finish(499);
      req.destroy();
    };
    if (job.signal?.aborted) return gone();
    job.signal?.addEventListener('abort', gone, { once: true });
    job.resolve({ ok: true, status: 200, body: req, text: async () => '' });
  }

  fail(w, id, { status = 500, error = '' } = {}) {
    const job = this.jobs.get(id);
    if (!job || job.workerId !== w.id) return false;
    clearTimeout(job.timer);
    this.jobs.delete(id);
    const l = this.liveOf(w.id);
    l.busy = Math.max(0, l.busy - 1);
    l.failed++;
    const s = Math.max(400, Math.min(599, Number(status) || 500));
    job.resolve({ ok: false, status: s, body: null, text: async () => String(error || '').slice(0, 2000) });
    return true;
  }

  leave(w) {
    this.removeWorker(w.id, w.name);
    return true;
  }

  // ---------- what the agents' requests use (providers.js) ----------

  // The helpers that can take work now: [{ id, name, slots, models, remote: true }].
  targets() {
    if (!this.data.on) return [];
    const out = [];
    for (const w of this.data.workers) {
      const l = this.live.get(w.id);
      if (!l?.online || !l.ready || w.paused) continue;
      const slots = this.slotsOf(w);
      if (slots > 0) out.push({ id: w.id, name: w.name, slots, models: l.models, remote: true, guess: this.guess(l.hw) });
    }
    for (const o of this.data.ollamas) {
      const l = this.live.get(o.id);
      if (!l?.online || o.paused) continue;
      out.push({ id: o.id, name: o.name, slots: o.slots || 1, models: l.models, remote: true, guess: 0.9 });
    }
    return out;
  }

  // Before a helper's speed is measured: how fast it likely is, next to this
  // PC (a graphics card where this PC has none: much faster; the other way
  // round: slower; else a little below, so this PC goes first).
  guess(hw) {
    const gpu = (h) => Number(h?.vramGB) >= 4;
    if (!hw || !this.localHw) return 0.9;
    if (gpu(hw) && !gpu(this.localHw)) return 3;
    if (!gpu(hw) && gpu(this.localHw)) return 0.3;
    return 0.9;
  }

  // A request wanted a model this helper doesn't have: helpers that may
  // download get it with their next hello.
  ask(model) {
    if (model && !this.asked.has(model)) {
      this.asked.add(model);
      if (this.asked.size > 10) this.asked.delete(this.asked.values().next().value);
    }
  }

  // Ollama's /api/chat on a helper: a Response-like { ok, status, body, text() }.
  chat(id, body, signal) {
    const o = this.data.ollamas.find((x) => x.id === id);
    if (o) {
      const l = this.liveOf(id);
      l.busy++;
      return fetch(`${o.url}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(portableBody(body)), signal })
        .then((res) => res, (err) => {
          if (!signal?.aborted) this.offline(id, err.cause?.code || err.message);
          throw err;
        })
        .finally(() => {
          l.busy = Math.max(0, l.busy - 1);
          l.done++;
        });
    }
    const w = this.data.workers.find((x) => x.id === id);
    if (!w) return Promise.reject(new PoolError('pool.gone', 410));
    const l = this.liveOf(id);
    return new Promise((resolve, reject) => {
      const job = { id: randomId(9), workerId: id, op: 'chat', body: portableBody(body), signal, started: false, handed: false };
      job.resolve = resolve;
      job.reject = reject;
      // nobody picked it up: that helper is gone (its requests go elsewhere)
      job.timer = setTimeout(() => {
        // (picked up: loading the model can take minutes, the request's own time limit applies)
        if (job.handed || job.started) return;
        this.jobs.delete(job.id);
        l.queue = l.queue.filter((x) => x !== job);
        l.busy = Math.max(0, l.busy - 1);
        // (still saying hello: only busier than it said; else it's gone)
        if (Date.now() - l.lastSeen > 15_000) this.offline(id, 'no answer');
        reject(new PoolError('pool.noPickup', 503));
      }, PICKUP_MS);
      signal?.addEventListener('abort', () => {
        if (job.started) return;
        clearTimeout(job.timer);
        this.jobs.delete(job.id);
        l.queue = l.queue.filter((x) => x !== job);
        l.busy = Math.max(0, l.busy - 1);
        reject(signal.reason || new Error('aborted'));
      }, { once: true });
      this.jobs.set(job.id, job);
      l.busy++;
      const waiter = l.waiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        this.hand(job, waiter.res);
      } else l.queue.push(job);
    });
  }

  // How fast a PC answered (tokens a second while writing), for choosing.
  noteSpeed(id, model, tps, tokens = 0) {
    if (!(tps > 0)) return;
    const l = id === 'local' ? this.local : this.live.get(id);
    if (!l) return;
    const before = l.speed.get(model);
    l.speed.set(model, before ? before * 0.7 + tps * 0.3 : tps);
    l.tokens += tokens;
    if (id === 'local') l.done++;
  }
  speedOf(id, model) {
    const l = id === 'local' ? this.local : this.live.get(id);
    return l?.speed.get(model) || 0;
  }

  offline(id, why = '') {
    const l = this.live.get(id);
    if (!l) return;
    const was = l.online;
    l.online = false;
    l.error = why;
    for (const w of l.waiters) w.end();
    // its requests: those not started go elsewhere, those writing stop (and go elsewhere)
    for (const job of [...this.jobs.values()]) {
      if (job.workerId !== id) continue;
      clearTimeout(job.timer);
      this.jobs.delete(job.id);
      if (job.started) job.req?.destroy(new Error('the PC went away'));
      else job.reject(new PoolError('pool.noPickup', 503));
    }
    l.queue = [];
    l.busy = 0;
    if (was) this.onTargets();
  }

  tick() {
    for (const w of this.data.workers) {
      const l = this.live.get(w.id);
      if (l?.online && Date.now() - l.lastSeen > OFFLINE_MS) this.offline(w.id, 'gone quiet');
    }
    if (Date.now() - (this.polled || 0) > 20_000) this.pollOllamas();
  }

  // An Ollama by its address: does it answer, and with which models?
  async pollOllamas() {
    this.polled = Date.now();
    await Promise.all(this.data.ollamas.map(async (o) => {
      const l = this.liveOf(o.id);
      try {
        const r = await fetch(`${o.url}/api/tags`, { signal: AbortSignal.timeout(4000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        const was = l.online;
        Object.assign(l, { online: true, ready: true, lastSeen: Date.now(), models: (j.models || []).map((m) => m.name || m.model).filter(Boolean), kind: 'ollama', error: '' });
        if (!was) this.onTargets();
      } catch (err) {
        if (l.online || !l.error) this.offline(o.id, err.cause?.code || err.message);
      }
    }));
  }

  // ---------- the admins' side (Server › ⚡ Power) ----------

  setOn(on) {
    this.data.on = Boolean(on);
    this.save();
    if (!this.data.on) for (const l of this.live.values()) for (const w of l.waiters) w.end();
    this.onTargets();
  }

  updateWorker(id, patch = {}) {
    const w = this.data.workers.find((x) => x.id === id) || this.data.ollamas.find((x) => x.id === id);
    if (!w) throw new PoolError('pool.noWorker', 404);
    if (typeof patch.paused === 'boolean') w.paused = patch.paused;
    if (patch.slots !== undefined) w.slots = Math.max(0, Math.min(16, Math.round(Number(patch.slots) || 0)));
    if (typeof patch.name === 'string' && patch.name.trim()) {
      w.name = clipName(patch.name);
      w.renamed = true;
    }
    this.save();
    this.onTargets();
    return true;
  }

  removeWorker(id, by = '') {
    const w = this.data.workers.find((x) => x.id === id);
    const o = this.data.ollamas.find((x) => x.id === id);
    if (!w && !o) throw new PoolError('pool.noWorker', 404);
    this.offline(id, 'removed');
    this.live.delete(id);
    this.data.workers = this.data.workers.filter((x) => x.id !== id);
    this.data.ollamas = this.data.ollamas.filter((x) => x.id !== id);
    this.save();
    this.audit({ event: 'pool-removed', who: by, detail: (w || o).name });
    this.onTargets();
    return true;
  }

  async addOllama({ url, name = '', slots = 1 }) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(String(url).trim()) ? String(url).trim() : `http://${String(url).trim()}`);
    } catch {
      throw new PoolError('pool.badUrl');
    }
    if (!u.port && u.protocol === 'http:') u.port = '11434';
    const base = `${u.protocol}//${u.host}`;
    if (this.data.ollamas.some((o) => o.url === base)) throw new PoolError('pool.already', 409);
    const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(6000) }).catch((err) => ({ ok: false, why: err.cause?.code || err.message }));
    if (!r.ok) throw new PoolError('pool.noOllama', 502, { url: base, detail: r.why || `HTTP ${r.status}` });
    const o = { id: randomId(6), name: clipName(name, u.hostname), url: base, slots: Math.max(1, Math.min(16, Math.round(Number(slots) || 1))), paused: false, createdAt: Date.now() };
    this.data.ollamas.push(o);
    this.save();
    await this.pollOllamas();
    return o;
  }

  view() {
    const row = (x, kind) => {
      const l = this.live.get(x.id) || this.liveOf(x.id);
      return {
        id: x.id,
        kind,
        name: x.name,
        url: x.url || '',
        ip: l.ip || x.ip || '',
        paused: Boolean(x.paused),
        slots: kind === 'ollama' ? x.slots || 1 : this.slotsOf(x),
        slotsSet: x.slots || 0,
        offered: l.offered,
        online: l.online,
        ready: l.ready,
        lastSeen: l.lastSeen,
        hw: l.hw,
        models: l.models,
        loaded: l.loaded,
        pulls: l.pulls,
        busy: l.busy,
        done: l.done,
        failed: l.failed,
        tokens: l.tokens,
        speed: Object.fromEntries(l.speed),
        version: l.version,
        error: l.error,
        want: kind === 'agent-hq' ? this.wantedBy(l) : [],
        createdAt: x.createdAt || 0,
      };
    };
    return {
      on: this.data.on,
      id: this.id,
      local: { done: this.local.done, tokens: this.local.tokens, speed: Object.fromEntries(this.local.speed) },
      workers: [...this.data.workers.map((w) => row(w, 'agent-hq')), ...this.data.ollamas.map((o) => row(o, 'ollama'))],
      codes: this.data.codes.filter((c) => c.expiresAt > Date.now()).length,
      wanted: [...new Set([...this.wanted(), ...this.asked])].filter(Boolean),
    };
  }
}
