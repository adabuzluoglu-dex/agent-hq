import path from 'node:path';
import { readJsonFile, writeJsonFile } from './safefile.js';
import { OWN_MODEL, serveOwn } from './own/serve.js';
import { rank } from './access.js';
import { modelTurn, takeHelper } from './providers.js';
import { POOL_PATHS } from './pool.js';

// The model gateway: every model on this server, for programs on other
// devices, the way they already talk to a local AI.
//
//   /v1/models, /v1/chat/completions, /v1/completions, /v1/embeddings
//       the OpenAI way (the OpenAI SDKs, LangChain, Continue, Open WebUI…),
//       our own AI as the model "our-own-ai" once it is Brain 3
//   /ollama/api/…   Ollama's own API (chat, generate, embed, tags, show, ps;
//       pull, copy, create and blobs for operators; delete for admins)
//
// Each request comes with an API key (Authorization: Bearer ahq_…, or
// X-API-Key), or from a signed-in page of this server, or from this PC
// itself. The key's limits hold (its models, requests a minute, tokens a
// day); at most `parallel` answers are written at once and the others wait
// in line (up to `queue` of them); what each key used is counted per day.

const DAYS_KEPT = 90;
const RECENT = 100;
const WAIT_MS = 10 * 60_000; // longest wait in line
const MAX_BODY = 64 * 1024 * 1024; // (images in a chat)
// The requests that write with a model: on this PC's Ollama they wait for
// their model's turn (one model in memory, providers.js: modelTurn).
// Embeddings and the lists don't.
const WRITES = new Set(['chat', 'generate', 'chat/completions', 'completions']);

// Ollama's endpoints, and who may use them.
const OLLAMA_ROUTES = {
  chat: { method: 'POST', role: 'api', work: true },
  generate: { method: 'POST', role: 'api', work: true },
  embed: { method: 'POST', role: 'api', work: true },
  embeddings: { method: 'POST', role: 'api', work: true },
  tags: { method: 'GET', role: 'api' },
  show: { method: 'POST', role: 'api' },
  ps: { method: 'GET', role: 'api' },
  version: { method: 'GET', role: 'api' },
  pull: { method: 'POST', role: 'operator', admin: true },
  copy: { method: 'POST', role: 'operator', admin: true },
  create: { method: 'POST', role: 'operator', admin: true },
  blobs: { method: '*', role: 'operator', raw: true },
  delete: { method: 'DELETE', role: 'admin', admin: true },
};
const V1_ROUTES = {
  models: { method: 'GET' },
  'chat/completions': { method: 'POST', work: true },
  completions: { method: 'POST', work: true },
  embeddings: { method: 'POST', work: true },
};

const today = () => new Date().toLocaleDateString('sv');

export class Gateway {
  constructor({ access, host, own, dataDir, onAudit = () => {} }) {
    this.access = access;
    this.host = host;
    this.own = own;
    this.file = path.join(dataDir, 'gateway.json');
    this.onAudit = onAudit;
    // ⚡ Power (server/pool.js): set by index.js once the pool is made. A
    // request that uses a model can then be answered by a helper PC.
    this.pool = null;
    const saved = readJsonFile(this.file)?.data || {};
    this.days = saved.days && typeof saved.days === 'object' ? saved.days : {};
    this.active = 0;
    this.line = []; // waiting: [{ go, give up }]
    this.recent = []; // the latest requests, newest first
    this.served = 0;
    this.saveTimer = null;
  }

  get settings() {
    return this.access.settings.gateway;
  }

  // ---------- counting ----------

  count(who, { input = 0, output = 0, ms = 0, error = false }) {
    const day = (this.days[today()] ||= {});
    const id = who.keyId || (who.kind === 'pc' ? 'this-pc' : `${who.kind}:${who.name}`);
    const k = (day[id] ||= { name: who.name, requests: 0, input: 0, output: 0, ms: 0, errors: 0 });
    k.requests++;
    k.input += input;
    k.output += output;
    k.ms += ms;
    if (error) k.errors++;
    this.served++;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 5000);
    this.saveTimer.unref?.();
  }
  save() {
    const keep = Object.keys(this.days).sort().slice(-DAYS_KEPT);
    this.days = Object.fromEntries(keep.map((d) => [d, this.days[d]]));
    writeJsonFile(this.file, JSON.stringify({ days: this.days }));
  }
  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.save();
    }
  }
  tokensToday(keyId) {
    const k = this.days[today()]?.[keyId];
    return k ? k.input + k.output : 0;
  }

  // The Server page: now, the last 30 days per key, the latest requests.
  view() {
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const date = d.toLocaleDateString('sv');
      const all = Object.values(this.days[date] || {});
      days.push({ date, requests: all.reduce((n, k) => n + k.requests, 0), tokens: all.reduce((n, k) => n + k.input + k.output, 0), errors: all.reduce((n, k) => n + k.errors, 0) });
    }
    const perKey = {};
    for (const [date, keys] of Object.entries(this.days)) {
      if (date < days[0].date) continue;
      for (const [id, k] of Object.entries(keys)) {
        const p = (perKey[id] ||= { id, name: k.name, requests: 0, input: 0, output: 0, ms: 0, errors: 0, today: 0 });
        p.name = k.name;
        p.requests += k.requests;
        p.input += k.input;
        p.output += k.output;
        p.ms += k.ms;
        p.errors += k.errors;
        if (date === today()) p.today = k.input + k.output;
      }
    }
    const lastMinute = this.recent.filter((r) => Date.now() - r.at < 60_000).length;
    return { settings: this.settings, active: this.active, waiting: this.line.length, served: this.served, lastMinute, days, keys: Object.values(perKey).sort((a, b) => b.requests - a.requests), recent: this.recent.slice(0, 50) };
  }

  // ---------- a place in line ----------

  async slot(signal) {
    if (this.active < this.settings.parallel) {
      this.active++;
      return () => this.release();
    }
    if (this.line.length >= this.settings.queue) return null;
    return new Promise((resolve) => {
      const entry = {
        go: () => {
          clearTimeout(timer);
          this.active++;
          resolve(() => this.release());
        },
      };
      const leave = () => {
        clearTimeout(timer);
        this.line = this.line.filter((x) => x !== entry);
        resolve(null);
      };
      const timer = setTimeout(leave, WAIT_MS);
      signal?.addEventListener('abort', leave, { once: true });
      this.line.push(entry);
    });
  }
  release() {
    this.active = Math.max(0, this.active - 1);
    const next = this.line.shift();
    if (next) next.go();
  }

  // ---------- CORS (programs in a browser on other sites, with a key) ----------

  cors(req, res) {
    if (!this.settings.cors || !req.headers.origin) return;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, HEAD, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  // ---------- a request ----------

  // who: from index.js (null: no key). Answers in the API's own error shape.
  async handle(req, res, url, who) {
    const openai = url.pathname.startsWith('/v1/');
    const oops = (status, message, type, extra = {}) => {
      if (res.headersSent) return res.end();
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(openai ? { error: { message, type } } : { error: message }));
    };
    this.cors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    if (!who) return oops(401, 'An API key is needed: Authorization: Bearer ahq_… (Agent HQ › Server › API keys).', 'invalid_api_key', { 'WWW-Authenticate': 'Bearer' });
    if (!this.settings.on && who.kind !== 'pc') return oops(403, 'The model gateway is switched off on this server (Agent HQ › Server).', 'gateway_off');

    const route = openai ? url.pathname.slice(4).replace(/\/+$/, '') : url.pathname.replace(/^\/ollama\/api\/?/, '').replace(/\/+$/, '');
    const name = openai ? route : route.split('/')[0];
    const spec = openai ? V1_ROUTES[route] : OLLAMA_ROUTES[name];
    if (!spec) return oops(404, `Unknown endpoint: ${url.pathname}`, 'not_found');
    if (spec.method !== '*' && req.method !== spec.method && !(req.method === 'HEAD' && spec.raw)) return oops(405, `Use ${spec.method} for ${url.pathname}.`, 'method_not_allowed');
    if (rank(who.role) < rank(spec.role || 'api')) return oops(403, `This key may not use ${url.pathname} (it needs the ${spec.role} role).`, 'permission_denied');
    if (!openai && this.host.state.kind && this.host.state.kind !== 'ollama') return oops(409, 'The local AI on this server is not Ollama: use the /v1 endpoints.', 'not_ollama');
    if (who.key && !this.access.rateOk(who)) return oops(429, `Too many requests: this key may make ${who.key.rpm} a minute.`, 'rate_limit_exceeded', { 'Retry-After': '20' });
    if (who.key?.dailyTokens && this.tokensToday(who.keyId) >= who.key.dailyTokens) return oops(429, `This key has used its ${who.key.dailyTokens.toLocaleString('en')} tokens for today.`, 'quota_exceeded', { 'Retry-After': String(secondsToMidnight()) });

    // the request's body (a model file's bytes go through as they come)
    let body = null;
    if (!spec.raw && req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        body = JSON.parse((await readAll(req, MAX_BODY)).toString('utf8') || '{}');
      } catch (err) {
        return oops(err.status || 400, err.status ? 'The request is too big.' : 'The request is not JSON.', 'invalid_request_error');
      }
    }
    const model = String(body?.model || body?.name || body?.source || '').trim();
    if (spec.work && !model) return oops(400, 'Say which model: "model".', 'invalid_request_error');
    if (model && !this.access.modelAllowed(who, model)) return oops(403, `This key may not use the model ${model}.`, 'model_not_allowed');
    if (spec.admin) this.onAudit(who, req, `${req.method} ${url.pathname}${model ? ` ${model}` : ''}`);

    // the lists of models: only those this key may use (and our own AI, once it is Brain 3)
    if ((openai && route === 'models') || (!openai && route === 'tags')) return this.models(res, who, openai, oops);
    // our own AI (Brain 3) answers itself
    if (openai && model === OWN_MODEL) {
      const own = new URL(`/own/v1/${route}`, 'http://x');
      const started = Date.now();
      await serveOwn(req, res, own, { own: this.own, readJson: async () => body });
      this.note(who, req, { route: `/v1/${route}`, model, status: res.statusCode, ms: Date.now() - started });
      return;
    }

    const ctrl = new AbortController();
    res.on('close', () => !res.writableFinished && ctrl.abort());
    let done = null;
    if (spec.work) {
      done = await this.slot(ctrl.signal);
      if (!done) {
        if (ctrl.signal.aborted) return;
        return oops(503, 'The server is busy: too many requests are waiting. Try again in a moment.', 'server_busy', { 'Retry-After': '10' });
      }
    }
    const started = Date.now();
    let status = 0;
    let usage = { input: 0, output: 0 };
    let helper = null; // ⚡ the helper PC's place, when one answers this
    let turn = null; // this model's turn on this PC's Ollama
    try {
      // ⚡ Power: a helper PC with this model answers, when one is free and
      // faster than this PC (or this PC's places are all taken). The answer
      // comes back the same way, as it is made. If the helper can't, this PC
      // answers after all: the key's owner never sees the difference.
      const poolPath = openai ? `/v1/${route}` : `/api/${route}`;
      let up = null;
      if (spec.work && this.pool && !url.search && POOL_PATHS.has(poolPath)) {
        const label = `🔑 ${who.name}`;
        helper = takeHelper(model, { label, http: poolPath !== '/api/chat' });
        if (helper) {
          try {
            up = await this.pool.request(helper.target, poolPath, body, ctrl.signal, { label });
            // (it lacks the model after all, or broke: this PC answers)
            if (up.status === 404 || up.status >= 500) {
              if (up.body?.cancel) await up.body.cancel().catch(() => {});
              else up.body?.destroy?.();
              up = null;
            }
          } catch {
            if (ctrl.signal.aborted) return;
            up = null;
          }
          if (!up) {
            helper();
            helper = null;
          }
        }
      }
      const base = this.host.url.replace(/\/+$/, '');
      const target = openai ? `${base}/v1/${route}` : `${base}/api/${route}${url.search}`;
      const init = { method: req.method, headers: {}, signal: ctrl.signal };
      if (spec.raw) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          init.body = req;
          init.duplex = 'half';
          init.headers['Content-Type'] = 'application/octet-stream';
          if (req.headers['content-length']) init.headers['Content-Length'] = req.headers['content-length'];
        }
      } else if (body) {
        init.body = JSON.stringify(body);
        init.headers['Content-Type'] = 'application/json';
      }
      // (a request that only takes a model out of memory doesn't need its turn)
      if (!up && WRITES.has(route) && !(body?.keep_alive === 0 || body?.keep_alive === '0')) {
        try {
          turn = await modelTurn(model, { signal: ctrl.signal, label: `🔑 ${who.name}` });
        } catch (err) {
          if (ctrl.signal.aborted) return;
          status = 503;
          return oops(503, `The model ${model} couldn't be loaded on this server: ${String(err.detail || err.message).slice(0, 200)}`, 'model_load_failed', { 'Retry-After': '30' });
        }
      }
      try {
        up ||= await fetch(target, init);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        status = 502;
        return oops(502, `The local AI on this server doesn't answer (${err.cause?.code || err.message}). Agent HQ starts it again by itself; try again in a moment.`, 'local_ai_down');
      }
      status = up.status;
      const type = up.headers.get('content-type') || 'application/json';
      res.writeHead(up.status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      if (!up.body) return res.end();
      // pass it on as it comes, and read what it used on the way
      const meter = new Meter(openai, type);
      for await (const chunk of up.body) {
        meter.feed(chunk);
        if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
      }
      res.end();
      usage = meter.result();
      // (the page's chart of steps per PC, Server › ⚡ Power)
      if (spec.work && up.ok) this.pool?.count(helper ? helper.target : 'local', usage.output);
    } catch (err) {
      if (!ctrl.signal.aborted && !res.headersSent) oops(500, err.message, 'server_error');
      else res.end();
    } finally {
      turn?.();
      done?.();
      helper?.();
      this.note(who, req, { route: openai ? `/v1/${route}` : `/ollama/api/${route}`, model, status: status || res.statusCode, ms: Date.now() - started, ...usage, aborted: ctrl.signal.aborted, pc: helper?.pc || '' });
    }
  }

  async models(res, who, openai, oops) {
    const base = this.host.url.replace(/\/+$/, '');
    let list = [];
    let failed = '';
    try {
      const r = await fetch(openai ? `${base}/v1/models` : `${base}/api/tags`, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      list = openai ? j.data || [] : j.models || [];
    } catch (err) {
      failed = err.cause?.code || err.message;
    }
    list = list.filter((m) => this.access.modelAllowed(who, openai ? m.id : m.name || m.model));
    if (openai && this.own.isBrain3 && this.access.modelAllowed(who, OWN_MODEL)) {
      list.push({ id: OWN_MODEL, object: 'model', created: Math.floor((this.own.mindView?.bornAt || Date.now()) / 1000), owned_by: 'agent-hq' });
    }
    if (failed && !list.length) return oops(502, `The local AI on this server doesn't answer (${failed}).`, 'local_ai_down');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(openai ? { object: 'list', data: list } : { models: list }));
  }

  note(who, req, r) {
    const error = !r.status || r.status >= 400;
    if (r.route !== 'models' && !/\/(tags|ps|version|show)$/.test(r.route)) this.count(who, { input: r.input || 0, output: r.output || 0, ms: r.ms, error });
    this.recent.unshift({ at: Date.now(), who: who.name, kind: who.kind, model: r.model, route: r.route, status: r.status, ms: r.ms, input: r.input || 0, output: r.output || 0, ip: String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''), aborted: Boolean(r.aborted), pc: r.pc || '' });
    if (this.recent.length > RECENT) this.recent.length = RECENT;
  }
}

// What an answer used, read from it as it goes by: OpenAI's usage (or, when
// a stream has none, its text's length ÷ 4), Ollama's counts.
class Meter {
  constructor(openai, type) {
    this.openai = openai;
    this.stream = /event-stream|ndjson/.test(type);
    this.json = !this.stream && /json/.test(type);
    this.rest = '';
    this.whole = '';
    this.input = 0;
    this.output = 0;
    this.chars = 0;
    this.decoder = new TextDecoder();
  }
  feed(chunk) {
    const text = this.decoder.decode(chunk, { stream: true });
    if (this.json) {
      if (this.whole.length < 4 * 1024 * 1024) this.whole += text;
      return;
    }
    if (!this.stream) return;
    this.rest += text;
    const lines = this.rest.split('\n');
    this.rest = lines.pop();
    for (const line of lines) this.line(line);
  }
  line(raw) {
    const s = raw.replace(/^data:\s*/, '').trim();
    if (!s || s === '[DONE]' || s[0] !== '{') return;
    try {
      this.take(JSON.parse(s));
    } catch {
      // (not JSON)
    }
  }
  take(o) {
    if (o.usage) {
      this.input = o.usage.prompt_tokens || this.input;
      this.output = o.usage.completion_tokens || this.output;
    }
    if (o.prompt_eval_count) this.input = o.prompt_eval_count;
    if (o.eval_count) this.output = o.eval_count;
    for (const c of o.choices || []) this.chars += String(c.delta?.content || c.text || c.message?.content || '').length;
    if (o.message?.content && !o.done) this.chars += o.message.content.length;
    if (o.response && !o.done) this.chars += o.response.length;
  }
  result() {
    if (this.rest) this.line(this.rest);
    if (this.json && this.whole) {
      try {
        this.take(JSON.parse(this.whole));
      } catch {
        // (not JSON after all)
      }
    }
    return { input: this.input, output: this.output || Math.round(this.chars / 4) };
  }
}

function readAll(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error('too big'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function secondsToMidnight() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return Math.max(60, Math.round((d - Date.now()) / 1000));
}
