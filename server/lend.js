import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './safefile.js';
import { bareFingerprint, inspectTls, request, upload } from './httpc.js';
import { POOL_PATHS, PoolError, portableBody, readJoinKey } from './pool.js';

// This PC lends its power to a mother PC (Server › ⚡ Power › Lend this PC):
// it joins with the mother's join key, then keeps asking the mother for work
// (one question at a time for each place it lends), runs each request on
// its own local AI (Ollama) and streams the answer back. Only the AI's own
// answering endpoints are run this way (pool.js POOL_PATHS: Ollama's chat,
// generate and embed, and the same three the OpenAI way), and downloads of
// the team's models when its owner allows them: the mother can't do
// anything else on this PC.
//
// This PC's own work comes first: while its own agents use some of its
// places, it lends that many fewer (ownFirst). And it can lend only at set
// hours (hours: { on, from: 'HH:MM', to: 'HH:MM', days: [0-6, Sunday 0] },
// e.g. nights and weekends); outside them it lends nothing.
//
// data/lend.json: { url, urls, token, id, mother, ca, fingerprint, name,
// slots, allowPull, paused, joinedAt, ownFirst, hours }

const HELLO_MS = 10_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

// Lending hours: is this moment inside them? (from > to: over midnight,
// e.g. 22:00–07:00; the day is the one the stretch began on.)
export function inHours(hours, at = new Date()) {
  if (!hours?.on) return true;
  const from = minutesOf(hours.from);
  const to = minutesOf(hours.to);
  const now = at.getHours() * 60 + at.getMinutes();
  const days = Array.isArray(hours.days) && hours.days.length ? hours.days : [0, 1, 2, 3, 4, 5, 6];
  const today = at.getDay();
  if (from === to) return days.includes(today);
  if (from < to) return days.includes(today) && now >= from && now < to;
  if (now >= from) return days.includes(today);
  return now < to && days.includes((today + 6) % 7);
}

// This PC's network cards (for Wake-on-LAN from the mother).
function macAddresses() {
  const out = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (!a.internal && a.mac && a.mac !== '00:00:00:00:00:00') out.add(a.mac.toLowerCase());
  }
  return [...out].slice(0, 6);
}
const MODEL_NAME = /^(?!.*\.\.)[\w./:@-]{1,200}$/;
const ollamaUp = (state) => state.kind === 'ollama' && !['checking', 'down', 'notInstalled', 'needsKey'].includes(state.phase);

export class Lender {
  // ownBusy(): how many of this PC's own places its own agents use now (providers.js)
  constructor({ dataDir, host, config, id, version, hardware, ownBusy = () => 0 }) {
    this.file = path.join(dataDir, 'lend.json');
    this.ownBusy = ownBusy;
    this.host = host;
    this.config = config;
    this.id = id;
    this.version = version;
    this.hardware = hardware;
    this.data = readJsonFile(this.file)?.data || null;
    this.run = 0; // which run the loops belong to (a new one when they should start again)
    this.loops = 0;
    this.active = new Map(); // job id → { model, since, ctrl }
    this.stats = { done: 0, failed: 0, tokens: 0, since: Date.now() };
    this.state = { connected: false, error: '', removed: false, lastHello: 0, motherSlots: 0, motherPaused: false };
    if (this.data?.token) this.start();
  }

  save() {
    if (this.data) writeJsonFile(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    else fs.rmSync(this.file, { force: true });
  }

  get agent() {
    return `agent-hq-lend/${this.version} (${os.platform()})`;
  }
  // The places this PC lends: its own setting, else as many as it runs at once itself.
  offered() {
    const own = Math.max(1, Math.min(16, Number(this.data?.slots) || Number(this.config.data.localParallel) || 1));
    return this.state.motherSlots ? Math.min(own, this.state.motherSlots) : own;
  }
  // …less what this PC's own work uses now, and none outside the lending hours.
  slots() {
    if (!inHours(this.data?.hours)) return 0;
    if (this.data?.ownFirst === false) return this.offered();
    return Math.max(0, this.offered() - this.ownNow());
  }
  ownNow() {
    try {
      return Math.max(0, Number(this.ownBusy()) || 0);
    } catch {
      return 0;
    }
  }
  // Why it lends fewer places than it offers, for the mother's page.
  note() {
    if (!this.data) return '';
    if (!inHours(this.data.hours)) return 'pool.hours';
    if (this.data.ownFirst !== false && this.ownNow() > 0 && this.slots() < this.offered()) return 'pool.ownWork';
    return '';
  }

  // ---------- joining ----------

  // input: a join key ("HQJ1.…"), or { url, code, fingerprint }
  async join(input, { name = os.hostname(), slots = 0, allowPull = true } = {}) {
    const key = typeof input === 'string' ? readJoinKey(input) : input?.url ? { urls: [String(input.url).replace(/\/+$/, '')], code: String(input.code || ''), fingerprint: bareFingerprint(input.fingerprint) } : null;
    if (!key || !key.code) throw new PoolError('pool.badKey');
    let lastError = 'pool.noAnswer';
    let detail = '';
    // its addresses, HTTPS first: the first one that answers
    const urls = [...key.urls].sort((a, b) => Number(b.startsWith('https:')) - Number(a.startsWith('https:')));
    for (const url of urls) {
      try {
        let ca = '';
        let fingerprint = '';
        if (url.startsWith('https:')) {
          const t = await inspectTls(url, { agent: this.agent });
          if (t.selfMade) {
            if (!t.signedByCa) throw new PoolError('pool.badCert');
            fingerprint = bareFingerprint(t.caFingerprint);
            // (the key says whose certificate it must be: nobody in between)
            if (!key.fingerprint || key.fingerprint !== fingerprint) throw new PoolError('pool.fingerprint', 409);
            ca = t.caPem;
          }
        }
        const hw = await this.hardware().catch(() => null);
        const r = await request(`${url}/pool/join`, { method: 'POST', body: { code: key.code, name, hw, id: this.id }, ca: ca || undefined, agent: this.agent, timeout: 10_000 });
        if (r.status !== 200 || !r.json?.token) throw new PoolError(r.json?.error || `HTTP ${r.status}`, r.status);
        this.stop();
        this.data = { url, urls: key.urls, token: r.json.token, id: r.json.id, mother: String(r.json.name || new URL(url).hostname).slice(0, 60), ca, fingerprint, name, slots: Math.max(0, Math.min(16, Number(slots) || 0)), allowPull: allowPull !== false, paused: false, joinedAt: Date.now() };
        this.save();
        this.state = { connected: false, error: '', removed: false, lastHello: 0, motherSlots: 0, motherPaused: false };
        this.stats = { done: 0, failed: 0, tokens: 0, since: Date.now() };
        this.start();
        return this.view();
      } catch (err) {
        if (err instanceof PoolError && ['pool.badCode', 'pool.self', 'pool.off', 'pool.fingerprint', 'pool.tooMany'].includes(err.message)) throw err;
        lastError = err instanceof PoolError ? err.message : 'pool.noAnswer';
        detail = `${url}: ${err.code || err.message}`;
      }
    }
    throw new PoolError(lastError, 502, { detail });
  }

  async leave() {
    if (!this.data) return false;
    const d = this.data;
    this.stop();
    await request(`${d.url}/pool/leave`, { method: 'POST', body: {}, ca: d.ca || undefined, agent: this.agent, headers: { Authorization: `Bearer ${d.token}` }, timeout: 5000 }).catch(() => null);
    this.data = null;
    this.save();
    this.state = { connected: false, error: '', removed: false, lastHello: 0, motherSlots: 0, motherPaused: false };
    return true;
  }

  update(patch = {}) {
    if (!this.data) throw new PoolError('pool.notJoined', 409);
    if (typeof patch.paused === 'boolean') this.data.paused = patch.paused;
    if (typeof patch.allowPull === 'boolean') this.data.allowPull = patch.allowPull;
    if (patch.slots !== undefined) this.data.slots = Math.max(0, Math.min(16, Math.round(Number(patch.slots) || 0)));
    if (typeof patch.ownFirst === 'boolean') this.data.ownFirst = patch.ownFirst;
    if (patch.hours && typeof patch.hours === 'object') {
      const h = patch.hours;
      const days = Array.isArray(h.days) ? [...new Set(h.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : this.data.hours?.days || [0, 1, 2, 3, 4, 5, 6];
      const from = HHMM.test(h.from) ? h.from : this.data.hours?.from || '18:00';
      const to = HHMM.test(h.to) ? h.to : this.data.hours?.to || '08:00';
      if (h.on && !days.length) throw new PoolError('pool.noDays');
      this.data.hours = { on: Boolean(h.on), from, to, days };
    }
    this.save();
    this.hello().catch(() => {});
    this.fit();
    return this.view();
  }

  // ---------- running ----------

  start() {
    this.stop();
    this.run++;
    const run = this.run;
    const beat = async () => {
      while (run === this.run) {
        await this.hello().catch(() => {});
        await sleep(HELLO_MS);
      }
    };
    beat();
    this.fit();
  }

  stop() {
    this.run++;
    this.loops = 0;
    for (const a of this.active.values()) a.ctrl.abort();
  }

  // As many loops asking for work as places it lends.
  fit() {
    if (!this.data?.token || this.state.removed) return;
    const run = this.run;
    while (this.loops < this.slots()) {
      this.loops++;
      this.loop(run, this.loops).catch(() => {});
    }
  }

  async loop(run, n) {
    let backoff = 1000;
    while (run === this.run && this.data?.token) {
      // (fewer places now: this loop ends)
      if (n > this.slots()) {
        this.loops--;
        return;
      }
      if (this.data.paused || this.state.motherPaused || !this.state.connected || !ollamaUp(this.host.state)) {
        await sleep(2000);
        continue;
      }
      let r;
      const asked = Date.now();
      const d = this.data;
      try {
        r = await request(`${d.url}/pool/work`, { ...this.auth(d), timeout: 40_000 });
      } catch (err) {
        this.state.error = err.code || err.message;
        await sleep(backoff);
        backoff = Math.min(30_000, backoff * 2);
        continue;
      }
      backoff = 1000;
      if (run !== this.run) {
        // (it left or joined elsewhere meanwhile: a job that came is given back)
        if (r.status === 200 && r.json?.id && d.token) request(`${d.url}/pool/work/${encodeURIComponent(r.json.id)}/fail`, { method: 'POST', body: { status: 503, error: 'pool.gone' }, ...this.auth(d), timeout: 5000 }).catch(() => null);
        return;
      }
      if (r.status === 204) {
        if (Date.now() - asked < 1000) await sleep(1000);
        continue;
      }
      if (r.status === 401) {
        this.removed();
        return;
      }
      if (r.status !== 200 || !r.json?.id) {
        await sleep(3000);
        continue;
      }
      await this.runJob(r.json);
    }
  }

  auth(d = this.data) {
    return { ca: d.ca || undefined, agent: this.agent, headers: { Authorization: `Bearer ${d.token}` } };
  }

  // The mother removed this PC (its token no longer works): it forgets it.
  removed() {
    this.stop();
    this.data = null;
    this.save();
    this.state = { ...this.state, removed: true, connected: false };
  }

  async hello() {
    const d = this.data;
    if (!d?.token || this.state.removed) return;
    const h = this.host.state;
    const body = {
      name: d.name || os.hostname(),
      hw: await this.hardware().catch(() => null),
      models: h.kind === 'ollama' ? h.models || [] : [],
      loaded: (h.loaded || []).map((m) => ({ id: m.id, sizeGB: m.sizeGB, vramGB: m.vramGB })),
      ready: ollamaUp(h) && !d.paused,
      kind: h.kind || '',
      version: this.version,
      slots: d.paused ? 0 : this.slots(),
      // (what it can run: Ollama's chat, and the other answering endpoints)
      caps: ['chat', 'http'],
      macs: macAddresses(),
      note: this.note(),
      ownBusy: this.ownNow(),
      pulls: (h.pulls || []).map((p) => ({ model: p.model, pct: p.total ? Math.floor((p.completed / p.total) * 100) : 0 })),
      error: !ollamaUp(h) ? (h.kind && h.kind !== 'ollama' ? 'pool.notOllama' : 'pool.aiDown') : '',
      lent: { done: this.stats.done, failed: this.stats.failed, tokens: this.stats.tokens, now: this.active.size },
    };
    let r;
    try {
      r = await request(`${d.url}/pool/hello`, { method: 'POST', body, ...this.auth(d), timeout: 10_000 });
    } catch (err) {
      this.state.connected = false;
      this.state.error = err.code || err.message;
      return;
    }
    if (d !== this.data) return; // (it left or joined elsewhere meanwhile)
    if (r.status === 401) return this.removed();
    if (r.status !== 200) {
      this.state.connected = false;
      this.state.error = r.json?.error || `HTTP ${r.status}`;
      return;
    }
    this.state.connected = true;
    this.state.error = '';
    this.state.lastHello = Date.now();
    this.state.motherSlots = Math.max(0, Number(r.json.slots) || 0);
    this.state.motherPaused = Boolean(r.json.paused);
    this.fit();
    // the team's models this PC doesn't have: downloaded, when its owner allows it
    if (d.allowPull && ollamaUp(h)) {
      for (const model of (r.json.want || []).slice(0, 2)) {
        if (typeof model === 'string' && MODEL_NAME.test(model) && !(h.pulls || []).some((p) => p.model === model)) this.host.pull(model);
      }
    }
  }

  // One request: on this PC's Ollama, the answer streamed to the mother.
  async runJob(job) {
    const ctrl = new AbortController();
    const model = String(job.body?.model || '');
    this.active.set(job.id, { model, since: Date.now(), ctrl });
    const base = this.host.url;
    // (the mother as it was when the job came: this PC may leave meanwhile)
    const d = this.data;
    const fail = (status, error) => request(`${d.url}/pool/work/${encodeURIComponent(job.id)}/fail`, { method: 'POST', body: { status, error }, ...this.auth(d), timeout: 10_000 }).catch(() => null);
    try {
      // 'chat': an agent's step (Ollama's /api/chat, streamed). 'http': one
      // of the other answering endpoints, as asked (the model API, the Chat).
      const http = job.op === 'http';
      const where = http ? String(job.path || '') : '/api/chat';
      if (!['chat', 'http'].includes(job.op) || !POOL_PATHS.has(where) || !model || !MODEL_NAME.test(model)) {
        this.stats.failed++;
        return void (await fail(400, 'pool.badJob'));
      }
      const body = portableBody(job.body);
      // (this PC's own speed settings for the model, when it measured them; Ollama's own endpoints only)
      const threads = this.config.speedOf?.(model)?.threads;
      if (threads && where.startsWith('/api/')) body.options = { ...(body.options || {}), num_thread: threads };
      if (!http) body.stream = true;
      let res;
      try {
        res = await fetch(`${base}${where}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
      } catch (err) {
        this.stats.failed++;
        return void (await fail(503, `This PC's local AI doesn't answer (${err.cause?.code || err.message})`));
      }
      // (an agent's step that failed: the mother tries elsewhere; the model
      // API's error answers go back as they are, the way the AI said them)
      if (!res.ok && !http) {
        this.stats.failed++;
        return void (await fail(res.status, await res.text().catch(() => '')));
      }
      const type = res.headers.get('content-type') || (http && where.startsWith('/v1/') ? 'application/json' : 'application/x-ndjson');
      const up = upload(`${d.url}/pool/work/${encodeURIComponent(job.id)}`, { ...this.auth(d), headers: { ...this.auth(d).headers, 'Content-Type': 'application/octet-stream', 'X-Pool-Status': String(res.status), 'X-Pool-Type': type } });
      // the mother stopped listening (the agent was stopped): this PC stops too
      up.req.on('close', () => ctrl.abort());
      up.done.catch(() => ctrl.abort());
      let tail = '';
      try {
        for await (const chunk of res.body) {
          if (!up.req.write(chunk)) await new Promise((r) => up.req.once('drain', r));
          tail = (tail + Buffer.from(chunk).toString('utf8')).slice(-2000);
        }
        up.req.end();
        await up.done;
        const last = tail.trim().split('\n').pop().replace(/^data:\s*/, '');
        try {
          const j = JSON.parse(last);
          this.stats.tokens += j.eval_count || j.usage?.completion_tokens || 0;
        } catch {
          // (not the last line)
        }
        if (res.ok) this.stats.done++;
        else this.stats.failed++;
      } catch {
        this.stats.failed++;
        up.req.destroy();
      }
    } finally {
      this.active.delete(job.id);
    }
  }

  view() {
    if (!this.data) return { joined: false, removed: this.state.removed };
    return {
      joined: true,
      url: this.data.url,
      mother: this.data.mother,
      name: this.data.name,
      fingerprint: this.data.fingerprint,
      secure: this.data.url.startsWith('https:'),
      joinedAt: this.data.joinedAt,
      paused: Boolean(this.data.paused),
      allowPull: this.data.allowPull !== false,
      slots: this.slots(),
      slotsSet: this.data.slots || 0,
      offered: this.offered(),
      ownFirst: this.data.ownFirst !== false,
      ownBusy: this.ownNow(),
      hours: this.data.hours || { on: false, from: '18:00', to: '08:00', days: [0, 1, 2, 3, 4, 5, 6] },
      inHours: inHours(this.data.hours),
      note: this.note(),
      connected: this.state.connected,
      removed: this.state.removed,
      error: this.state.error,
      motherPaused: this.state.motherPaused,
      lastHello: this.state.lastHello,
      ready: ollamaUp(this.host.state),
      kind: this.host.state.kind || '',
      running: [...this.active.values()].map((a) => ({ model: a.model, since: a.since })),
      ...this.stats,
    };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());
