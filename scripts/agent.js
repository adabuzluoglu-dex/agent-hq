#!/usr/bin/env node
// Agent HQ on the command line, the way `ollama` works:
//
//   agent run qwen3:8b                 talk to a model (downloaded first when it isn't here)
//   agent run qwen3:8b "a question"    one answer, then done (also: echo text | agent run qwen3:8b)
//   agent pull hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M   get any model: a name, a Hugging Face
//                                      name or link, a .gguf link, or a .gguf file on this PC
//   agent search qwen coder            find models for local AI on Hugging Face
//   agent list / ps / show / rm / cp / create / stop MODEL
//   agent own                          our own AI (Brain 3): how far it is, learn, ask, export
//   agent agents / task NOVA "..."     the team
//   agent serve / start / stop / status / logs / open / doctor / setup / install
//
// It talks to the Agent HQ running on this PC, and starts it in the
// background when it isn't running. `agent help` lists everything.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, PORT, ROOT, logTail, openBrowser, running, start as startHq, stop as stopHq, token, url } from './launch.js';
import { say } from './hq.js';
import { selfRun } from '../server/selfrun.js';
import { hfModelFiles, resolveModelRef, searchHf } from '../server/anymodel.js';
import { CONFIG_DIR, ask, askHidden, cleanUrl, inspectTls, loadRemotes, nameFor, pickTarget, request, saveCa, saveRemotes, trustedAlready } from './remote.js';

// The Agent HQ it talks to: this PC's, or another computer's (agent login,
// agent remote use, --remote NAME, AGENT_HQ_URL).
let BASE = `http://127.0.0.1:${PORT}`;
let REMOTE = null; // { name, url, key, ca, who }
// Who we are to it: this PC's access code, or the key a sign-in gave us…
const authHeaders = () => (REMOTE ? (REMOTE.key ? { Authorization: `Bearer ${REMOTE.key}` } : {}) : { 'X-Access-Token': token() });
// …and to the local AI (on another computer: through its model API)
const aiHeaders = () => (REMOTE?.key ? { Authorization: `Bearer ${REMOTE.key}` } : {});
const OWN_MODEL = 'our-own-ai';
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
})();

// ---------- output ----------

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const errTty = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (on, a, b) => (s) => (on ? `\x1b[${a}m${s}\x1b[${b}m` : String(s));
const bold = paint(tty, 1, 22);
const dim = paint(tty, 2, 22);
const edim = paint(errTty, 2, 22);
const ered = paint(errTty, 31, 39);
const out = (s = '') => process.stdout.write(`${s}\n`);
const info = (s = '') => process.stderr.write(`${s}\n`);

class CliError extends Error {
  constructor(message, detail = '', code = 1) {
    super(message);
    this.detail = detail;
    this.code = code;
  }
}
// what the server answered, in words (its answers are keys of the interface's texts)
const words = (key, vars) => (typeof key === 'string' && /^[a-z][\w]*(\.[\w]+)+$/i.test(key) ? say(key, vars) : String(key || ''));

function gb(bytes) {
  if (!bytes) return '0 B';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}
function count(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n || 0);
}
function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}
function ago(at) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
  if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  return `${Math.round(s / (86400 * 30))} months ago`;
}
// a table, each column as wide as its widest cell
function table(rows, head) {
  const all = [head, ...rows];
  const widths = head.map((_, i) => Math.max(...all.map((r) => String(r[i] ?? '').length)));
  out(bold(head.map((h, i) => String(h).padEnd(widths[i])).join('   ').trimEnd()));
  for (const r of rows) out(r.map((c, i) => String(c ?? '').padEnd(widths[i])).join('   ').trimEnd());
}

// ---------- the command line ----------

// --flag, --flag=value, --flag value (for these), and the words
const TAKES_VALUE = new Set(['system', 'name', 'file', 'f', 'keepalive', 'limit', 'dir', 'version', 'from', 'as', 'key', 'password', 'code', 'user', 'role', 'models', 'rpm', 'daily', 'days', 'port', 'fingerprint', 'every', 'names', 'cert', 'keyfile', 'parallel', 'queue', 'lines', 'slots', 'uses', 'note', 'cpu', 'mem', 'disk', 'temp', 'minutes', 'failures', 'notify']);
export function parseArgs(list) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === '--') {
      positional.push(...list.slice(i + 1));
      break;
    }
    const m = /^--?([a-z][\w-]*)(?:=(.*))?$/is.exec(a);
    if (!m) {
      positional.push(a);
      continue;
    }
    let [, key, value] = m;
    key = key.toLowerCase();
    if (value === undefined && TAKES_VALUE.has(key) && i + 1 < list.length) value = list[++i];
    // (--file more than once: all of them, in opts.files)
    if (key === 'file' && typeof value === 'string') opts.files = [...(opts.files || []), value];
    opts[key] = value === undefined ? true : value;
  }
  return { words: positional, opts };
}

// ---------- Agent HQ ----------

// A connection that broke before the answer came (Wi-Fi, a server that restarts
// its HTTPS): what can safely be asked again is asked once more.
const BROKEN = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);

async function api(pathname, { method = 'GET', body, raw, timeout = 120_000 } = {}) {
  const ask = () =>
    fetch(BASE + pathname, {
      method,
      headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', ...authHeaders() },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
      duplex: raw ? 'half' : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  let res;
  try {
    res = await ask().catch(async (err) => {
      if (!['GET', 'DELETE'].includes(method) || !BROKEN.has(err?.cause?.code)) throw err;
      const again = await ask();
      // (gone already: the first try did it, only its answer was lost)
      return method === 'DELETE' && again.status === 404 ? new Response('{"ok":true}') : again;
    });
  } catch (err) {
    throw new CliError(`Agent HQ didn't answer at ${BASE}.`, err?.cause?.code || err?.message || '');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (REMOTE && res.status === 401) throw new CliError(`Not signed in to ${REMOTE.name} (or the key was revoked).`, `agent login ${REMOTE.url}`);
    if (REMOTE && data?.error === 'auth.adminOnly') throw new CliError(words(data.error), `${REMOTE.who?.name || 'this key'} is ${REMOTE.who?.role || 'not an admin'} on ${REMOTE.name}`);
    throw new CliError(words(data?.error, data?.vars) || `HTTP ${res.status}`, data?.detail || '');
  }
  return data;
}

// Agent HQ running (started in the background when it isn't).
async function ensureRunning() {
  if (REMOTE) return remoteUp();
  if (await running()) return;
  info(edim('Agent HQ isn\'t running: starting it in the background (agent stop stops it)…'));
  // (what the launcher says goes to stderr, so an answer piped on stays clean)
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => process.stderr.write(chunk, ...rest);
  let code;
  try {
    code = await startHq({ open: false, lan: false, owner: 0 });
  } finally {
    process.stdout.write = write;
  }
  if (code) throw new CliError('Agent HQ could not start.', `see ${path.join(DATA_DIR, 'agent-hq.log')}`);
}

// Another computer's Agent HQ answers, and we have a key for it.
async function remoteUp() {
  try {
    const res = await fetch(`${BASE}/healthz`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    const why = err?.cause?.code || err?.cause?.message || err?.message || '';
    if (/CERT|self.signed|certificate/i.test(why)) throw new CliError(`${REMOTE.name}'s certificate isn't trusted here.`, `agent login ${REMOTE.url} checks it and trusts it`);
    throw new CliError(`${REMOTE.name} (${BASE}) doesn't answer.`, why);
  }
  if (!REMOTE.key) throw new CliError(`Not signed in to ${REMOTE.name}.`, `agent login ${REMOTE.url}`);
}

const UP = new Set(['needsKey', 'noModel', 'modelMissing', 'loading', 'loadFailed', 'ready']);
// The local AI (Ollama) up: { url, kind, phase, model, ... } (the host's state).
async function localAi({ quiet = false } = {}) {
  await ensureRunning();
  let told = false;
  for (let i = 0; i < 180; i++) {
    const h = (await api('/api/state')).host || {};
    // (another computer's local AI: through its model API, with our key)
    if (UP.has(h.phase)) return REMOTE ? { ...h, url: h.kind === 'ollama' ? `${BASE}/ollama` : BASE } : h;
    if (h.phase === 'notInstalled' && REMOTE) throw new CliError(`Ollama, the local AI app, isn't installed on ${REMOTE.name}.`, 'an admin there sets it up: agent setup (or the Local AI page)');
    if (h.phase === 'notInstalled') {
      throw new CliError('Ollama, the local AI app, isn\'t installed.', process.platform === 'win32'
        ? 'agent setup installs it (and a model that suits this PC).'
        : process.platform === 'darwin'
          ? 'Install it from https://ollama.com/download, then try again (or: agent setup).'
          : 'Install it with: curl -fsSL https://ollama.com/install.sh | sh   then try again (or: agent setup).');
    }
    if (h.phase === 'down' && i > 6) throw new CliError('The local AI isn\'t running.', `${h.error ? `${String(h.error).split('\n')[0]} · ` : ''}agent doctor --fix starts it`);
    if (!told && !quiet && i > 2) {
      info(edim('Waiting for the local AI to start…'));
      told = true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new CliError('The local AI didn\'t start in time.', 'agent doctor shows why');
}

// Agent HQ's live events (server-sent): onEvent(name, data). ready resolves
// once it listens.
function listen(onEvent) {
  const ctrl = new AbortController();
  const ready = fetch(`${BASE}/api/events`, { headers: authHeaders(), signal: ctrl.signal });
  ready
    .then(async (res) => {
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const name = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (!name || !data) continue;
          try {
            onEvent(name, JSON.parse(data));
          } catch {
            // (one event that can't be read)
          }
        }
      }
    })
    .catch(() => {});
  return { ready, close: () => ctrl.abort() };
}

// ---------- models ----------

const plain = (id) => String(id || '').toLowerCase().replace(/:latest$/, '');
const sameModel = (a, b) => plain(a) === plain(b);
const isOwn = (m) => ['our-own-ai', 'own', 'brain3', 'brain-3'].includes(String(m || '').toLowerCase());

// A progress line that rewrites itself in a terminal (and prints now and
// then when the output is a file).
function progressLine() {
  let lastLen = 0;
  let lastPrinted = '';
  let lastAt = 0;
  return {
    show(text) {
      if (errTty) {
        const line = text.slice(0, Math.max(20, (process.stderr.columns || 100) - 1));
        process.stderr.write(`\r${line}${' '.repeat(Math.max(0, lastLen - line.length))}`);
        lastLen = line.length;
      } else if (text !== lastPrinted && Date.now() - lastAt > 5000) {
        info(text);
        lastPrinted = text;
        lastAt = Date.now();
      }
    },
    done(text) {
      if (errTty) process.stderr.write(`\r${' '.repeat(lastLen)}\r`);
      lastLen = 0;
      if (text) info(text);
    },
  };
}
function bar(done, total, width = 24) {
  const n = total ? Math.round((Math.min(done, total) / total) * width) : 0;
  return `▕${'█'.repeat(n)}${' '.repeat(width - n)}▏`;
}
function speedOf() {
  const seen = [];
  return (bytes) => {
    const now = Date.now();
    seen.push([now, bytes]);
    while (seen.length > 2 && now - seen[0][0] > 8000) seen.shift();
    const [t0, b0] = seen[0];
    return now - t0 > 500 ? Math.max(0, ((bytes - b0) / (now - t0)) * 1000) : 0;
  };
}

// Gets a model (anymodel.js says what the input is), with its progress:
// returns its name in Ollama.
async function pull(ref, { name = '' } = {}) {
  let input = String(ref || '').trim();
  // (a file here: from where it is, so Agent HQ finds it too)
  if (/\.gguf$/i.test(input) && !/^[a-z]+:\/\//i.test(input) && fs.existsSync(input)) input = path.resolve(input);
  const r = resolveModelRef(input);
  if (r.kind === 'bad') throw new CliError(words(r.error), `agent pull takes a name (qwen3:8b), a Hugging Face name or link (hf.co/user/repo:Q4_K_M), a link to a .gguf file, or a .gguf file on this PC`);
  if (r.kind === 'file' && !fs.existsSync(r.path)) throw new CliError(words('any.noFile'), r.path);
  const h0 = await localAi();
  if (REMOTE && r.kind === 'file') return pushFile(r.path, name || r.name, h0);
  const line = progressLine();
  let stopWaiting = null;
  const finished = new Promise((resolve, reject) => (stopWaiting = { resolve, reject }));
  let model = '';
  let kind = r.kind;
  const began = Date.now();
  const speed = speedOf();
  let status = '';
  const events = listen((event, data) => {
    if (!model) return;
    if (kind === 'ollama' && event === 'local' && data.phase === 'pull' && data.model === model) {
      if (data.done) return stopWaiting.resolve();
      if (data.cancelled) return stopWaiting.reject(new CliError('Cancelled.'));
      if (data.error) return stopWaiting.reject(new CliError(`Couldn't download ${model}.`, words(data.error)));
      if (data.status !== status) {
        if (status && !/^pulling [0-9a-f]/.test(status)) line.done(edim(status));
        else if (status) line.done();
        status = data.status || '';
      }
      const label = String(data.status || '').replace(/^pulling ([0-9a-f]{12})[0-9a-f]*/, 'pulling $1');
      if (data.total) {
        const pct = Math.floor((data.completed / data.total) * 100);
        const bps = speed(data.completed || 0);
        const left = bps > 0 ? ` ${duration(((data.total - data.completed) / bps) * 1000)}` : '';
        line.show(`${label} ${String(pct).padStart(3)}% ${bar(data.completed, data.total)} ${gb(data.completed)}/${gb(data.total)}${bps ? `  ${gb(bps)}/s${left}` : ''}`);
      } else line.show(label);
    }
    if (kind === 'ollama' && event === 'host' && data.pullError?.model === model && data.pullError.at >= began) {
      stopWaiting.reject(new CliError(`Couldn't download ${model}.`, words(data.pullError.error)));
    }
    if (kind !== 'ollama' && event === 'host' && data.importing?.name === model && data.importing.at >= began - 1000) {
      const j = data.importing;
      if (j.phase === 'done') return stopWaiting.resolve();
      if (j.phase === 'failed') return stopWaiting.reject(new CliError(`Couldn't bring in ${model}: ${words(j.error)}`, j.detail || ''));
      if (j.phase === 'downloading' || j.phase === 'reading') {
        const bps = speed(j.bytes || 0);
        const what = j.phase === 'downloading' ? 'downloading' : 'reading';
        line.show(j.total ? `${what} ${j.file} ${String(Math.floor((j.bytes / j.total) * 100)).padStart(3)}% ${bar(j.bytes, j.total)} ${gb(j.bytes)}/${gb(j.total)}${bps ? `  ${gb(bps)}/s` : ''}` : `${what} ${j.file} ${gb(j.bytes)}`);
      } else if (j.phase === 'sending') line.show('handing it to Ollama…');
      else if (j.phase === 'creating') line.show(`making the model: ${j.status || '…'}`);
    }
  });
  await events.ready.catch(() => {});
  const cancel = () => {
    line.done();
    info(edim('Stopping the download…'));
    const done = kind === 'ollama' ? api('/api/host/cancel', { method: 'POST', body: { model } }) : api('/api/host/import-cancel', { method: 'POST', body: {} });
    done.catch(() => {}).finally(() => process.exit(130));
  };
  process.once('SIGINT', cancel);
  try {
    const started = await api('/api/host/add', { method: 'POST', body: { ref: input, ...(name ? { name } : {}) } });
    model = started.model;
    kind = started.kind;
    info(kind === 'ollama' ? `pulling ${model}` : kind === 'url' ? `downloading ${r.file} → ${model}` : `importing ${r.path} → ${model}`);
    await finished;
    line.done();
    info('success');
    return model;
  } catch (err) {
    line.done();
    throw err;
  } finally {
    process.removeListener('SIGINT', cancel);
    events.close();
  }
}

// The model's name as Ollama has it, getting it first when it isn't here.
async function haveModel(ref, h) {
  let input = String(ref || '').trim();
  if (/\.gguf$/i.test(input) && !/^[a-z]+:\/\//i.test(input) && fs.existsSync(input)) input = path.resolve(input);
  const r = resolveModelRef(input);
  if (r.kind === 'bad') throw new CliError(words(r.error), input);
  const name = r.kind === 'ollama' ? r.model : r.name;
  const here = (h.models || []).find((id) => sameModel(id, name));
  if (here) return here;
  if (h.kind !== 'ollama') throw new CliError(`${name} isn't in ${h.app || 'the local AI app'}.`, 'download it there, or use Ollama as the local AI');
  return pull(input);
}

// ---------- talking to a model ----------

// <think>…</think> in the text, told apart from the answer
function thinkSplitter({ onThink, onText }) {
  let mode = 'text';
  let pending = '';
  const tail = (s, tag) => {
    for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (s.endsWith(tag.slice(0, k))) return k;
    return 0;
  };
  return {
    feed(s) {
      pending += s;
      for (;;) {
        const tag = mode === 'text' ? '<think>' : '</think>';
        const i = pending.indexOf(tag);
        if (i < 0) {
          const keep = tail(pending, tag);
          const now = pending.slice(0, pending.length - keep);
          pending = pending.slice(pending.length - keep);
          if (now) (mode === 'text' ? onText : onThink)(now);
          return;
        }
        const before = pending.slice(0, i);
        if (before) (mode === 'text' ? onText : onThink)(before);
        pending = pending.slice(i + tag.length);
        mode = mode === 'text' ? 'think' : 'text';
        if (mode === 'text') pending = pending.replace(/^\s+/, '');
      }
    },
    flush() {
      if (pending) (mode === 'text' ? onText : onThink)(pending);
      pending = '';
    },
  };
}

// The answer's words as they come: thinking (dim, "Thinking…"), then the text.
function writer({ hideThinking = false } = {}) {
  let thinking = false;
  let any = false;
  let lastChar = '\n';
  const write = (s) => {
    if (!s) return;
    process.stdout.write(s);
    lastChar = s[s.length - 1];
  };
  const endThinking = () => {
    if (!thinking) return;
    thinking = false;
    if (!hideThinking) write(dim(`${lastChar === '\n' ? '' : '\n'}...done thinking.\n\n`));
  };
  const split = thinkSplitter({
    onThink: (s) => {
      if (hideThinking) return void (thinking = true);
      if (!thinking) write(dim('Thinking...\n'));
      thinking = true;
      write(dim(s));
    },
    onText: (s) => {
      if (!s) return;
      endThinking();
      if (!any) s = s.replace(/^\s+/, '');
      if (s) any = true;
      write(s);
    },
  });
  return {
    think(s) {
      split.flush();
      if (!s) return;
      if (hideThinking) return void (thinking = true);
      if (!thinking) write(dim('Thinking...\n'));
      thinking = true;
      write(dim(s));
    },
    text: (s) => split.feed(s),
    end() {
      split.flush();
      endThinking();
      if (lastChar !== '\n') write('\n');
    },
  };
}

async function* lines(body) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      yield buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
    }
  }
  if (buf.trim()) yield buf;
}

async function failure(res) {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text);
    return String(j.error?.message || j.error || text);
  } catch {
    return text || `HTTP ${res.status}`;
  }
}

// One answer, streamed: { text, stats }. backend: { kind: 'ollama' | 'openai' | 'own', base, model }
async function answer(backend, messages, { think, signal, keepAlive, show }) {
  const began = Date.now();
  let text = '';
  if (backend.kind === 'ollama') {
    const res = await fetch(`${backend.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiHeaders() },
      body: JSON.stringify({ model: backend.model, messages, stream: true, ...(think === undefined ? {} : { think }), ...(keepAlive ? { keep_alive: keepAlive } : {}) }),
      signal,
    });
    if (!res.ok) throw new CliError(await failure(res));
    let stats = null;
    for await (const line of lines(res.body)) {
      if (!line.trim()) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.error) throw new CliError(String(j.error));
      if (j.message?.thinking) show.think(j.message.thinking);
      if (j.message?.content) {
        text += j.message.content;
        show.text(j.message.content);
      }
      if (j.done) stats = j;
    }
    show.end();
    return { text: text.replace(/^[\s\S]*?<\/think>\s*/, ''), stats: stats && { total: stats.total_duration / 1e6, load: stats.load_duration / 1e6, promptCount: stats.prompt_eval_count, promptMs: stats.prompt_eval_duration / 1e6, count: stats.eval_count, ms: stats.eval_duration / 1e6 } };
  }
  if (backend.kind === 'hq') return hqAnswer(backend, messages, { think, signal, show });
  // the OpenAI way: our own AI at Agent HQ's /own/v1, or another local AI app
  const own = backend.kind === 'own';
  const res = await fetch(own ? `${BASE}/own/v1/chat/completions` : `${backend.base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(own ? authHeaders() : aiHeaders()) },
    body: JSON.stringify({ model: backend.model, messages, stream: true, stream_options: { include_usage: true } }),
    signal,
  });
  if (!res.ok) throw new CliError(await failure(res));
  let pieces = 0;
  let usage = null;
  let first = 0;
  for await (const line of lines(res.body)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') break;
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    if (j.error) throw new CliError(String(j.error.message || j.error));
    const delta = j.choices?.[0]?.delta || {};
    if (delta.reasoning_content || delta.reasoning) show.think(delta.reasoning_content || delta.reasoning);
    if (delta.content) {
      if (!first) first = Date.now();
      text += delta.content;
      pieces++;
      show.text(delta.content);
    }
    if (j.usage) usage = j.usage;
  }
  show.end();
  const ms = Date.now() - (first || began);
  return { text, stats: { total: Date.now() - began, load: 0, promptCount: usage?.prompt_tokens || 0, promptMs: (first || Date.now()) - began, count: usage?.completion_tokens || pieces, ms } };
}

// "claude", "claude:claude-opus-5-5", "gemini", "gemini:gemini-3-flash" -> the chat's model, else ''
export function onlineModel(name) {
  const m = String(name || '').trim().match(/^(claude|gemini)(?::(\S*))?$/i);
  return m ? `${m[1].toLowerCase()}:${m[2] || ''}` : '';
}

// Claude or Gemini answering through Agent HQ: one chat on Agent HQ for the
// conversation (it keeps what was said), the newest message sent, the
// answer read as it grows. Only reading tools there: no terminal or
// browser from here (Local Web stays).
async function hqAnswer(backend, messages, { think, signal, show }) {
  const began = Date.now();
  const user = messages.filter((m) => m.role === 'user').at(-1)?.content || '';
  const system = messages.find((m) => m.role === 'system')?.content || '';
  if (!backend.chatId) {
    const chat = await api('/api/chat', { method: 'POST', body: { url: 'cloud', model: backend.model, terminal: 'off', browser: false, team: false, ...(think === false ? { think: false } : {}) } });
    backend.chatId = chat.id;
  }
  const text = !messages.some((m) => m.role === 'assistant') && system ? `${system}\n\n${user}` : user;
  const sent = await api(`/api/chat/${backend.chatId}/send`, { method: 'POST', body: { text } });
  const replyId = sent.messages?.at(-1)?.id;
  let shownThink = 0;
  let shownText = 0;
  let reply = null;
  for (;;) {
    if (signal?.aborted) {
      await api(`/api/chat/${backend.chatId}/stop`, { method: 'POST', body: {} }).catch(() => {});
      throw new CliError('Stopped.');
    }
    const chat = await api(`/api/chat/${backend.chatId}`);
    reply = chat.messages?.find((m) => m.id === replyId) || null;
    const thinking = (reply?.parts || []).filter((p) => p.type === 'thinking').map((p) => p.text).join('\n');
    const said = (reply?.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
    if (thinking.length > shownThink) {
      show.think(thinking.slice(shownThink));
      shownThink = thinking.length;
    }
    if (said.length > shownText) {
      show.text(said.slice(shownText));
      shownText = said.length;
    }
    if (!reply || reply.status !== 'streaming') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  show.end();
  if (reply?.status === 'error') throw new CliError(words(reply.error) || reply.error, reply.detail || '');
  if (reply?.model) backend.model = reply.model;
  const said = (reply?.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
  return { text: said, stats: { total: Date.now() - began, load: 0, promptCount: reply?.stats?.input || 0, promptMs: 0, count: reply?.stats?.output || 0, ms: reply?.stats?.ms || Date.now() - began } };
}

function printStats(s) {
  if (!s) return;
  const rate = (n, ms) => (ms > 0 ? `${((n / ms) * 1000).toFixed(2)} tokens/s` : '');
  const rows = [
    ['total duration', `${(s.total / 1000).toFixed(2)}s`],
    ['load duration', `${(s.load / 1000).toFixed(2)}s`],
    ['prompt eval count', `${s.promptCount || 0} token(s)`],
    ['prompt eval duration', `${(s.promptMs / 1000).toFixed(2)}s`],
    ['prompt eval rate', rate(s.promptCount, s.promptMs)],
    ['eval count', `${s.count || 0} token(s)`],
    ['eval duration', `${(s.ms / 1000).toFixed(2)}s`],
    ['eval rate', rate(s.count, s.ms)],
  ];
  for (const [k, v] of rows) info(edim(`${`${k}:`.padEnd(22)}${v}`));
}

const RUN_HELP = `Available commands:
  /set system <text>   the system message (how it should answer)
  /set think           let a thinking model think (/set nothink: don't)
  /set verbose         show how fast it answers (/set quiet: don't)
  /show info           what the model is
  /load <model>        talk to another model
  /clear               forget this conversation
  /bye                 leave (also Ctrl+D)
  /?, /help            this help

Use """ to begin a message of several lines, and """ again to end it.
Ctrl+C stops an answer.`;

async function run(ref, prompt, opts) {
  if (!ref) throw new CliError('Which model? agent run MODEL [PROMPT]', 'agent list shows the ones here; agent search WORDS finds more');
  let backend;
  const pick = async (name) => {
    if (isOwn(name)) {
      await ensureRunning();
      return { kind: 'own', base: BASE, model: OWN_MODEL };
    }
    // Claude or Gemini: through Agent HQ's chat (it holds the key), one chat for the conversation
    const online = onlineModel(name);
    if (online) {
      await ensureRunning();
      return { kind: 'hq', base: BASE, model: online, chatId: '' };
    }
    const h = await localAi();
    const model = await haveModel(name, h);
    return { kind: h.kind === 'ollama' ? 'ollama' : 'openai', base: h.url, model };
  };
  backend = await pick(ref);
  const settings = {
    system: typeof opts.system === 'string' ? opts.system : '',
    think: opts.think === true ? true : opts.nothink || opts.think === 'false' ? false : undefined,
    verbose: Boolean(opts.verbose),
    hideThinking: Boolean(opts.hidethinking),
    keepAlive: typeof opts.keepalive === 'string' ? opts.keepalive : '',
  };
  const withSystem = (msgs) => (settings.system ? [{ role: 'system', content: settings.system }, ...msgs] : msgs);

  // piped in: the text (and the prompt after it), one answer
  let piped = '';
  if (!process.stdin.isTTY) {
    for await (const chunk of process.stdin) piped += chunk;
    piped = piped.trim();
  }
  if (prompt || piped) {
    const text = [piped, prompt].filter(Boolean).join('\n\n');
    const show = writer({ hideThinking: settings.hideThinking || !process.stdout.isTTY });
    const ctrl = new AbortController();
    process.once('SIGINT', () => ctrl.abort());
    try {
      const r = await answer(backend, withSystem([{ role: 'user', content: text }]), { think: settings.think, signal: ctrl.signal, keepAlive: settings.keepAlive, show });
      if (settings.verbose) printStats(r.stats);
    } catch (err) {
      if (ctrl.signal.aborted) return 130;
      throw err;
    }
    return 0;
  }

  // a conversation
  let history = [];
  let busy = null;
  let block = null; // the lines of a """ message
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '>>> ', historySize: 200 });
  info(edim(`${backend.model}${backend.kind === 'own' ? ' (our own AI)' : ''} · /? for help · /bye or Ctrl+D to leave`));
  rl.prompt();
  const send = async (text) => {
    const ctrl = new AbortController();
    busy = ctrl;
    history.push({ role: 'user', content: text });
    const show = writer({ hideThinking: settings.hideThinking });
    try {
      const r = await answer(backend, withSystem(history), { think: settings.think, signal: ctrl.signal, keepAlive: settings.keepAlive, show });
      history.push({ role: 'assistant', content: r.text });
      if (settings.verbose) printStats(r.stats);
    } catch (err) {
      history.pop();
      if (ctrl.signal.aborted) out(dim('\n(stopped)'));
      else info(ered(`Error: ${err.message}`));
    }
    busy = null;
    out();
  };
  const command = async (line) => {
    const [cmd, ...rest] = line.slice(1).split(/\s+/);
    const arg = rest.join(' ').trim();
    switch (cmd.toLowerCase()) {
      case 'bye':
      case 'exit':
      case 'quit':
        rl.close();
        return;
      case '?':
      case 'help':
        out(RUN_HELP);
        return;
      case 'clear':
        history = [];
        if (backend.kind === 'hq') backend.chatId = '';
        out('Cleared: a new conversation.');
        return;
      case 'set': {
        const [what, ...value] = arg.split(/\s+/);
        if (what === 'system') {
          settings.system = value.join(' ').replace(/^"""|"""$/g, '').trim();
          out(settings.system ? 'Set the system message.' : 'No system message now.');
        } else if (what === 'think' || what === 'nothink') {
          settings.think = what === 'think';
          out(settings.think ? 'Thinking: on.' : 'Thinking: off.');
        } else if (what === 'verbose' || what === 'quiet') {
          settings.verbose = what === 'verbose';
          out(settings.verbose ? 'Verbose: on.' : 'Verbose: off.');
        } else out('Usage: /set system <text> | think | nothink | verbose | quiet');
        return;
      }
      case 'show':
        if (backend.kind === 'own') await ownStatus();
        else if (backend.kind === 'ollama') await show(backend.model);
        else out(backend.model);
        return;
      case 'load':
        if (!arg) return void out('Usage: /load <model>');
        try {
          backend = await pick(arg);
          history = [];
          out(`Talking to ${bold(backend.model)} now.`);
        } catch (err) {
          info(ered(`Error: ${err.message}${err.detail ? ` (${err.detail})` : ''}`));
        }
        return;
      default:
        out(`Unknown command '/${cmd}'. Type /? for help`);
    }
  };
  rl.on('SIGINT', () => {
    if (busy) return busy.abort();
    if (block) {
      block = null;
      out();
      return rl.prompt();
    }
    if (rl.line) {
      rl.write(null, { ctrl: true, name: 'u' });
      return;
    }
    out('\nUse Ctrl+D or /bye to exit.');
    rl.prompt();
  });
  let closed = false;
  rl.on('close', () => (closed = true));
  let queue = Promise.resolve();
  rl.on('line', (raw) => {
    if (busy) return; // (typed while it answers)
    queue = queue.then(async () => {
      let text = raw;
      if (block) {
        if (/"""\s*$/.test(text)) {
          block.push(text.replace(/"""\s*$/, ''));
          text = block.join('\n');
          block = null;
        } else {
          block.push(text);
          rl.setPrompt('... ');
          return rl.prompt();
        }
      } else if (text.trimStart().startsWith('"""')) {
        const rest = text.trimStart().slice(3);
        if (/"""\s*$/.test(rest) && rest.trim().length > 3) text = rest.replace(/"""\s*$/, '');
        else {
          block = [rest];
          rl.setPrompt('... ');
          return rl.prompt();
        }
      }
      rl.setPrompt('>>> ');
      const t = text.trim();
      if (!t) return rl.prompt();
      if (/^\/[a-z?]/i.test(t) && !t.includes('\n')) await command(t);
      else await send(text.trim());
      if (!closed) rl.prompt();
    });
  });
  await new Promise((resolve) => rl.on('close', resolve));
  busy?.abort();
  out();
  return 0;
}

// ---------- the other model commands ----------

async function list() {
  await localAi({ quiet: true });
  const o = await api('/api/host');
  if (!o.models.length) {
    out(`No models yet. Get one: agent pull ${o.state.suggested?.id || 'qwen3:4b'}`);
    return 0;
  }
  table(o.models.map((m) => [
    m.id,
    m.size ? gb(m.size) : '',
    m.params || '',
    m.quantization || '',
    [m.team ? '⭐ team' : '', m.loaded ? '🧠 in memory' : '', m.users.length && !m.team ? `${m.users.length} agent(s)` : '', m.embedding ? 'embedding' : ''].filter(Boolean).join(' · '),
  ]), ['NAME', 'SIZE', 'PARAMS', 'QUANT', '']);
  return 0;
}

// One model in memory on this PC's Ollama (providers.js): whose turn it is and who waits.
const HELD = { restart: 'Ollama is starting again', tune: 'the speed test has it to itself', takeover: 'Agent HQ is taking over Ollama' };
function turnLines(h) {
  const tv = h.kind === 'ollama' && h.here !== false ? h.turn : null;
  if (!tv) return [];
  const lines = [];
  if (tv.held) lines.push(`⏸  held: ${HELD[tv.held] || 'for a moment'} (answers wait)`);
  else if (tv.switching) lines.push(`🔄 swapping ${tv.switching} into memory…`);
  else if (tv.model && h.model && !sameModel(tv.model, h.model)) lines.push(`🔁 ${tv.model} has the turn for other work; ${h.model} comes back after it`);
  for (const w of tv.waiting || []) lines.push(`⏳ ${w.model}: ${w.n} waiting for its turn (${duration(Math.max(0, Date.now() - w.since))})`);
  return lines;
}

async function ps() {
  const h = await localAi({ quiet: true });
  const loaded = await api('/api/local/loaded');
  const turn = turnLines(h);
  if (!loaded.length) {
    out('No model is in memory now.');
    for (const line of turn) out(line);
    return 0;
  }
  table(loaded.map((m) => [
    m.id,
    `${m.sizeGB} GB`,
    m.gpuPct >= 99 ? '100% GPU' : m.gpuPct <= 0 ? '100% CPU' : `${100 - m.gpuPct}%/${m.gpuPct}% CPU/GPU`,
    m.ctx ? m.ctx.toLocaleString('en-US') : '',
    m.until ? (m.until - Date.now() > 365 * 86400_000 ? 'Forever' : `${duration(Math.max(0, m.until - Date.now()))} from now`) : '',
  ]), ['NAME', 'SIZE', 'PROCESSOR', 'CONTEXT', 'UNTIL']);
  if (turn.length) {
    out();
    for (const line of turn) out(line);
  }
  return 0;
}

async function show(ref) {
  if (!ref) throw new CliError('Which model? agent show MODEL');
  if (isOwn(ref)) return ownStatus();
  const h = await localAi({ quiet: true });
  const o = await api('/api/host');
  const m = o.models.find((x) => sameModel(x.id, ref));
  if (!m) throw new CliError(`${ref} isn't here.`, `agent pull ${ref} gets it`);
  let j = null;
  if (h.kind === 'ollama') {
    const res = await fetch(`${h.url}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...aiHeaders() }, body: JSON.stringify({ model: m.id }) }).catch(() => null);
    j = res?.ok ? await res.json() : null;
  }
  const mi = j?.model_info || {};
  const arch = mi['general.architecture'] || m.family || '';
  const section = (title, rows) => {
    rows = rows.filter((r) => r[1] !== undefined && r[1] !== '' && r[1] !== null && r[1] !== 0);
    if (!rows.length) return;
    out(`  ${bold(title)}`);
    const w = Math.max(...rows.map((r) => r[0].length));
    for (const [k, v] of rows) out(k ? `    ${k.padEnd(w + 4)}${v}` : `    ${v}`);
    out();
  };
  out();
  section('Model', [
    ['architecture', arch],
    ['parameters', j?.details?.parameter_size || m.params],
    ['context length', mi[`${arch}.context_length`] || m.contextLength],
    ['embedding length', mi[`${arch}.embedding_length`]],
    ['quantization', j?.details?.quantization_level || m.quantization],
    ['size', m.size ? gb(m.size) : ''],
  ]);
  if (j?.capabilities?.length) {
    out(`  ${bold('Capabilities')}`);
    for (const c of j.capabilities) out(`    ${c}`);
    out();
  }
  if (j?.parameters) section('Parameters', j.parameters.split('\n').filter(Boolean).map((l) => {
    const [k, ...v] = l.trim().split(/\s+/);
    return [k, v.join(' ')];
  }));
  if (j?.system) section('System', [['', j.system.split('\n')[0].slice(0, 200)]]);
  section('In Agent HQ', [
    ['the team\'s model', m.team ? 'yes' : ''],
    ['in memory', m.loaded ? `${m.loaded.sizeGB} GB` : ''],
    ['used by', m.users.length ? m.users.join(', ') : ''],
    ['speed', m.speed?.tps ? `${m.speed.tps} tokens/s` : m.bench?.tps ? `${m.bench.tps} tokens/s` : ''],
  ]);
  if (j?.license) section('License', [['', j.license.split('\n').find((l) => l.trim())?.trim().slice(0, 120) || '']]);
  return 0;
}

async function remove(models) {
  if (!models.length) throw new CliError('Which model? agent rm MODEL');
  await localAi({ quiet: true });
  for (const model of models) {
    await api('/api/host/remove', { method: 'POST', body: { model } });
    out(`deleted '${model}'`);
  }
  return 0;
}

async function copy(from, to) {
  if (!from || !to) throw new CliError('agent cp FROM TO');
  const h = await localAi({ quiet: true });
  if (h.kind !== 'ollama') throw new CliError('Copying a model needs Ollama as the local AI.');
  const res = await fetch(`${h.url}/api/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...aiHeaders() }, body: JSON.stringify({ source: from, destination: to }) });
  if (!res.ok) throw new CliError(`Couldn't copy ${from}: ${await failure(res)}`);
  out(`copied '${from}' to '${to}'`);
  return 0;
}

async function unload(model) {
  await localAi({ quiet: true });
  await api('/api/host/unload', { method: 'POST', body: { model } });
  out(`${model} is out of memory now.`);
  return 0;
}

async function use(ref) {
  if (!ref) throw new CliError('Which model? agent use MODEL');
  const h = await localAi();
  const model = await haveModel(ref, h);
  await api('/api/host/use', { method: 'POST', body: { model }, timeout: 15 * 60_000 });
  out(`⭐ ${bold(model)} is the team's model now.`);
  return 0;
}

// A Modelfile, the way Ollama writes one: FROM, PARAMETER, SYSTEM, TEMPLATE,
// MESSAGE, LICENSE (values in """ … """ may take several lines).
export function parseModelfile(text) {
  const spec = { from: '', parameters: {}, system: undefined, template: undefined, license: undefined, messages: [] };
  const src = String(text || '').replace(/\r\n/g, '\n');
  const re = /^[ \t]*([A-Za-z]+)[ \t]+("""[\s\S]*?"""|[^\n]*)/gm;
  let m;
  while ((m = re.exec(src))) {
    const key = m[1].toUpperCase();
    let value = m[2].trim();
    if (value.startsWith('"""')) value = value.slice(3, -3).replace(/^\n|\n$/g, '');
    else if (/^".*"$/.test(value)) value = value.slice(1, -1);
    if (key === 'FROM') spec.from = value;
    else if (key === 'PARAMETER') {
      const [, name, v] = /^(\S+)\s+([\s\S]*)$/.exec(value) || [];
      if (!name) continue;
      const val = /^".*"$/.test(v.trim()) ? v.trim().slice(1, -1) : v.trim();
      const num = Number(val);
      const typed = val !== '' && Number.isFinite(num) ? num : val === 'true' ? true : val === 'false' ? false : val;
      if (name === 'stop') (spec.parameters.stop ||= []).push(String(val));
      else spec.parameters[name] = typed;
    } else if (key === 'SYSTEM') spec.system = value;
    else if (key === 'TEMPLATE') spec.template = value;
    else if (key === 'LICENSE') spec.license = value;
    else if (key === 'MESSAGE') {
      const [, role, content] = /^(\w+)\s+([\s\S]*)$/.exec(value) || [];
      if (role) spec.messages.push({ role, content: content.replace(/^"""|"""$/g, '') });
    } else if (key === 'ADAPTER') throw new CliError('ADAPTER isn\'t supported here: make the model with ollama create.');
    else if (!key.startsWith('#')) throw new CliError(`Unknown instruction in the Modelfile: ${key}`);
  }
  if (!spec.from) throw new CliError('The Modelfile has no FROM line (FROM qwen3:8b, or FROM ./model.gguf).');
  return spec;
}

async function create(name, opts) {
  if (!name) throw new CliError('agent create NAME -f Modelfile   (or: agent create NAME --from model.gguf)');
  name = name.toLowerCase();
  const file = opts.f || opts.file || (fs.existsSync('Modelfile') ? 'Modelfile' : '');
  let spec;
  let dir = process.cwd();
  if (typeof opts.from === 'string') spec = { from: opts.from, parameters: {}, messages: [] };
  else {
    if (!file) throw new CliError('Which Modelfile? agent create NAME -f Modelfile');
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      throw new CliError(`Can't read ${file}.`);
    }
    spec = parseModelfile(text);
    dir = path.dirname(path.resolve(file));
  }
  const extras = { system: spec.system, template: spec.template, license: spec.license, ...(Object.keys(spec.parameters).length ? { parameters: spec.parameters } : {}), ...(spec.messages.length ? { messages: spec.messages } : {}) };
  const hasExtras = Object.values(extras).some((v) => v !== undefined);
  const h = await localAi();
  if (h.kind !== 'ollama') throw new CliError('Making a model needs Ollama as the local AI.');
  // FROM a file: imported (under the name itself when there's nothing more to it)
  let from = spec.from;
  const isFile = /\.gguf$/i.test(from) && !/^[a-z]+:\/\//i.test(from);
  let tmp = '';
  if (isFile) {
    const abs = path.resolve(dir, from.replace(/^~(?=[\\/])/, os.homedir()));
    if (!fs.existsSync(abs)) throw new CliError(words('any.noFile'), abs);
    if (!hasExtras) {
      await pull(abs, { name });
      out(`created '${name}'`);
      return 0;
    }
    tmp = `agenthq-import-${Date.now().toString(36)}`;
    from = await pull(abs, { name: tmp });
  } else {
    from = await haveModel(from, h);
  }
  try {
    info(`creating ${bold(name)} from ${from}`);
    const res = await fetch(`${h.url}/api/create`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...aiHeaders() }, body: JSON.stringify({ model: name, from, ...extras, stream: false }) });
    if (!res.ok) throw new CliError(`Ollama couldn't make ${name}: ${await failure(res)}`);
    // (its answer: one line, or several when it streams anyway; an error may come in it)
    const said = (await res.text()).split('\n').filter((l) => l.trim()).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return {};
      }
    });
    const error = said.find((j) => j.error)?.error;
    if (error) throw new CliError(`Ollama couldn't make ${name}: ${error}`);
  } finally {
    if (tmp) await fetch(`${h.url}/api/delete`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...aiHeaders() }, body: JSON.stringify({ model: tmp }) }).catch(() => {});
  }
  out(`created '${name}'`);
  return 0;
}

// ---------- Hugging Face ----------

function hfIdOf(ref) {
  const s = String(ref || '').trim();
  const r = resolveModelRef(s);
  if (r.kind === 'ollama' && r.model.startsWith('hf.co/')) return r.model.slice(6).replace(/:.*$/, '');
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return s;
  throw new CliError(`${s} isn't a Hugging Face model.`, 'agent sizes USER/REPO, e.g. agent sizes unsloth/Qwen3-4B-GGUF');
}

async function search(query, opts) {
  if (!query) throw new CliError('agent search WORDS, e.g. agent search qwen coder');
  const results = await searchHf(query, { limit: Number(opts.limit) || 20 }).catch((err) => {
    throw new CliError(words(err.message), err.detail || '');
  });
  if (!results.length) {
    out(`Nothing on Hugging Face for "${query}".`);
    return 0;
  }
  table(results.map((m) => [m.id, count(m.downloads), String(m.likes), ago(m.updated), m.gated ? 'gated' : '']), ['NAME', 'DOWNLOADS', 'LIKES', 'UPDATED', '']);
  out();
  out(dim('agent pull hf.co/NAME    gets one (its usual size)'));
  out(dim('agent sizes NAME         the sizes it comes in, and which fit this PC'));
  return 0;
}

// how it fits in this PC's memory: the file, plus about a fifth for its working memory
function fits(bytes, ramGB = os.totalmem() / 1024 ** 3) {
  const need = (bytes * 1.2) / 1024 ** 3 + 1;
  return need <= ramGB * 0.75 ? 'fits' : need <= ramGB ? 'tight' : 'too big';
}

async function sizes(ref) {
  const id = hfIdOf(ref);
  const m = await hfModelFiles(id).catch((err) => {
    throw new CliError(words(err.message), err.detail || '');
  });
  if (!m.quants.length) {
    out(`${id} has no .gguf files.`);
    return 0;
  }
  const ram = os.totalmem() / 1024 ** 3;
  out(`${bold(id)}${m.arch ? ` · ${m.arch}` : ''}${m.params ? ` · ${count(m.params)} parameters` : ''}${m.context ? ` · reads ${m.context.toLocaleString('en-US')} tokens` : ''}${m.vision ? ' · reads images' : ''}`);
  out();
  table(m.quants.map((q) => [q.quant, gb(q.bytes), q.files > 1 ? `${q.files} files` : '', `${fits(q.bytes, ram)} (${Math.round(ram)} GB here)`]), ['SIZE', 'DOWNLOAD', '', 'MEMORY']);
  out();
  const pick = m.quants.find((q) => q.quant === 'Q4_K_M') || m.quants[Math.floor(m.quants.length / 2)];
  out(dim(`agent pull ${pick.model}`));
  return 0;
}

// ---------- our own AI ----------

async function ownStatus() {
  await ensureRunning();
  const v = await api('/api/own');
  const mind = v.mind || {};
  const b3 = v.brain3 || {};
  out(`${bold('Our own AI')} ${v.on ? '' : dim('(switched off: agent own on)')}`);
  if (!mind.stageName) {
    out('  It hasn\'t started yet: it starts when Agent HQ has a quiet moment.');
    return 0;
  }
  const rows = [
    ['size', `${mind.stageName} (${mind.stage + 1} of ${mind.stages}) · ${count(mind.params)} parameters · reads ${mind.context} tokens at once`],
    ['has read', `${count(mind.tokens)} tokens${mind.tps ? ` · ${count(mind.tps)} tokens/s here (${mind.threads} threads)` : ''}`],
    ['Brain 3', b3.is ? `yes: agent run ${OWN_MODEL}` : `at ${count(b3.at)} tokens (${Math.min(99, Math.floor(((b3.tokens || 0) / (b3.at || 1)) * 100))}%)`],
    ['how well', mind.val ? `${mind.val.toFixed(3)} (lower is better; it started at ${Number(mind.firstVal || 0).toFixed(3)})` : ''],
    ['learning', v.learning ? (v.teaching ? 'now (you asked)' : 'now') : mind.resting ? 'resting' : 'waiting for a quiet moment'],
    ['each day', v.learnMinutes >= 1440 ? 'all day' : v.learnMinutes ? `${v.learnMinutes} minutes (${duration(v.learnedTodayMs || 0)} today)` : 'only when you ask'],
    ['next size', mind.nextStage ? `${mind.nextStage.name}, after reading ${count(mind.nextStage.needs)} tokens of text` : mind.next ? `${mind.next.stageName} is learning beside it` : 'it is as big as it grows'],
    ['versions', `${(v.versions || []).length} kept`],
  ].filter((r) => r[1]);
  for (const [k, val] of rows) out(`  ${k.padEnd(11)}${val}`);
  return 0;
}

const BUDGETS = { 0: 0, 15: 15, 60: 60, 240: 240, 1440: 1440, off: 0, hour: 60, day: 1440, 'all-day': 1440 };
async function own(sub, rest, opts) {
  await ensureRunning();
  switch ((sub || 'status').toLowerCase()) {
    case 'status':
      return ownStatus();
    case 'on':
    case 'off':
      await api('/api/own', { method: 'PUT', body: { on: sub === 'on' } });
      out(`Our own AI is ${sub} now.`);
      return 0;
    case 'learn':
    case 'train': {
      const minutes = Math.min(60, Math.max(1, Number(rest[0]) || 15));
      await api('/api/own/teach', { method: 'POST', body: { minutes } });
      out(`It learns now, for ${minutes} minutes (agent own shows how it goes).`);
      return 0;
    }
    case 'budget':
    case 'daily': {
      const minutes = BUDGETS[String(rest[0] || '').toLowerCase()];
      if (minutes === undefined) throw new CliError('agent own budget 0|15|60|240|1440   (minutes a day it may learn; 1440 = all day)');
      await api('/api/own', { method: 'PUT', body: { learnMinutes: minutes } });
      out(minutes >= 1440 ? 'It may learn all day now.' : minutes ? `It may learn ${minutes} minutes a day now.` : 'It learns only when you ask now.');
      return 0;
    }
    case 'read': {
      const what = rest.join(' ').trim();
      if (!what) throw new CliError('agent own read URL|TOPIC');
      const r = await api('/api/own/read', { method: 'POST', body: /^https?:\/\//i.test(what) ? { url: what } : { topic: what }, timeout: 5 * 60_000 });
      const pages = Array.isArray(r.pages) ? r.pages : [];
      out(pages.length ? `It read ${pages.length} page(s):\n${pages.map((p) => `  ${p.title || p.url}`).join('\n')}` : 'It found nothing new to read there.');
      return 0;
    }
    case 'ask': {
      const prompt = rest.join(' ').trim();
      if (!prompt) throw new CliError('agent own ask TEXT');
      const r = await api('/api/own/answer', { method: 'POST', body: { prompt } });
      out(r.text);
      return 0;
    }
    case 'versions': {
      const { versions } = await api('/api/own/versions');
      if (!versions.length) {
        out('No versions kept yet.');
        return 0;
      }
      table(versions.map((x) => [x.id, `v${x.version}`, x.stageName, count(x.params), count(x.tokens), x.val ? x.val.toFixed(3) : '', ago(x.savedAt), x.why || '']), ['ID', 'VERSION', 'SIZE', 'PARAMS', 'READ', 'LOSS', 'SAVED', 'WHY']);
      return 0;
    }
    case 'save': {
      const { version } = await api('/api/own/versions', { method: 'POST', body: {} });
      out(`Kept as version ${version.id}.`);
      return 0;
    }
    case 'export': {
      const res = await fetch(`${BASE}/api/own/export${opts.version ? `?version=${encodeURIComponent(opts.version)}` : ''}`, { headers: authHeaders() });
      if (!res.ok) throw new CliError(words((await res.json().catch(() => ({}))).error) || `HTTP ${res.status}`);
      const named = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') || '')?.[1] || 'our-own-ai.zip';
      const to = path.resolve(rest[0] || named);
      fs.writeFileSync(to, Buffer.from(await res.arrayBuffer()));
      out(`Saved ${to}`);
      return 0;
    }
    case 'import': {
      const file = rest[0];
      if (!file || !fs.existsSync(file)) throw new CliError('agent own import FILE.zip');
      const r = await api(`/api/own/import?name=${encodeURIComponent(path.basename(file))}`, { method: 'POST', raw: fs.readFileSync(file) });
      out(`Our own AI is ${r.imported?.stageName || 'the imported one'} now (the one before is kept as a version).`);
      return 0;
    }
    default:
      throw new CliError(`Unknown: agent own ${sub}`, 'agent own [status|on|off|learn MIN|budget MIN|read URL|ask TEXT|versions|save|export [FILE]|import FILE]');
  }
}

// ---------- the team ----------

async function agents() {
  await ensureRunning();
  const st = await api('/api/state');
  table(st.agents.map((a) => [`${a.emoji || ''} ${a.name}`.trim(), a.id, a.role || a.title || '', a.live?.status || 'idle', `${a.live?.place ? `⚡ ${a.live.place} · ` : ''}${String(a.live?.activity || '').slice(0, 60)}`]), ['AGENT', 'ID', 'ROLE', 'NOW', '']);
  return 0;
}

async function task(who, text, opts) {
  if (!who || !text) throw new CliError('agent task AGENT "what to do" [--wait] [--claude|--gemini|--local] [--browser] [--file PATH]...');
  await ensureRunning();
  const st = await api('/api/state');
  const agent = st.agents.find((a) => a.id === who.toLowerCase() || a.name.toLowerCase() === who.toLowerCase());
  if (!agent) throw new CliError(`No agent called ${who}.`, `the agents: ${st.agents.map((a) => a.name).join(', ')}`);
  let finish = null;
  const done = new Promise((resolve) => (finish = resolve));
  let id = '';
  const events = opts.wait ? listen((event, data) => {
    if (event === 'task' && data.id === id && ['done', 'failed', 'cancelled'].includes(data.status)) finish(data);
  }) : null;
  if (events) await events.ready.catch(() => {});
  // who does it (Claude or the local AI), the user's Chrome, and files that go with it
  const body = { prompt: text };
  if (opts.claude) body.brain = 'claude';
  else if (opts.gemini) body.brain = 'gemini';
  else if (opts.local) body.brain = 'local';
  if (opts.browser) body.browser = true;
  const files = opts.files || [];
  if (files.length) {
    body.files = [];
    for (const file of files) {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new CliError(`There is no file ${file}.`);
      const up = await api(`/api/files?name=${encodeURIComponent(path.basename(file))}`, { method: 'POST', raw: fs.readFileSync(file) });
      body.files.push(up.id);
    }
  }
  const t = await api(`/api/agents/${agent.id}/tasks`, { method: 'POST', body });
  id = t.id;
  const extras = [body.brain === 'claude' ? '✳️ Claude' : body.brain === 'gemini' ? '✦ Gemini' : body.brain === 'local' ? 'the local AI' : '', body.browser ? '🧭 Chrome' : '', files.length ? `📎 ${files.length} file${files.length > 1 ? 's' : ''}` : ''].filter(Boolean);
  info(`📝 Given to ${bold(agent.name)} (task ${id})${extras.length ? `: ${extras.join(', ')}` : ''}.`);
  if (!events) return 0;
  info(edim('Waiting for it to be done (Ctrl+C stops waiting; the task goes on)…'));
  const end = await done;
  events.close();
  const full = await api(`/api/tasks/${id}`).catch(() => end);
  if (end.status !== 'done') {
    info(ered(`The task ${end.status}${full.error ? `: ${words(full.error)}` : ''}.`));
    return 1;
  }
  out(full.result || end.result || '');
  return 0;
}

// ---------- 🧭 the user's Chrome and accounts ----------

async function chrome(sub) {
  await ensureRunning();
  if (sub === 'start' || sub === 'stop') {
    await api(`/api/browser/${sub}`, { method: 'POST', body: {} });
    if (sub === 'stop') {
      info('🧭 Chrome is closed (it starts again when the team needs it).');
      return 0;
    }
  } else if (sub) throw new CliError('agent chrome [start|stop]');
  const b = await api('/api/browser');
  const name = b.using?.name || b.found?.[0]?.name || 'Chrome';
  out(b.connected ? `🧭 ${bold(name)} is connected${b.version ? dim(` (${b.version})`) : ''}${b.headless ? dim(', hidden') : ''}.` : b.found?.length || b.settings?.mode === 'attach' ? `🧭 ${name} is not running now; it starts when the team needs it (agent chrome start).` : '🧭 No Chrome, Edge, Brave or Chromium found on this PC.');
  if (b.error) out(ered(`   ${words(b.error)}`));
  out(dim(`   Asking first: ${b.settings?.policy || 'ask'} · who does the browser work: ${b.settings?.worker || 'auto'}`));
  const tabs = b.tabs || [];
  if (tabs.length) {
    out('');
    out(bold('Tabs in use'));
    for (const tab of tabs) out(`  ${tab.label || tab.owner}  ${dim(tab.title || '')} ${dim(tab.url || '')}`);
  } else if (b.here === false) out(dim('   (The tabs show only on the PC itself.)'));
  return 0;
}

async function accountsList() {
  await ensureRunning();
  const a = await api('/api/accounts');
  const signed = a.sites.filter((s) => s.on);
  out(bold(`🔑 Signed in (${signed.length} of ${a.sites.length} sites)`));
  for (const s of signed) out(`  ${s.icon} ${s.name.padEnd(16)} ${s.allowed ? 'the team may use it' : dim('not for the team')}`);
  if (!signed.length) out(dim('  None yet: sign in on the 🧭 Accounts page, in the Chrome Agent HQ uses.'));
  const keys = a.apis.filter((k) => k.set);
  out('');
  out(bold(`🗝️ API keys (${keys.length})`));
  for (const k of keys) out(`  ${k.icon} ${k.name.padEnd(16)} ${dim(k.hint)} ${k.allowed ? 'the team may use it' : dim('not for the team')}`);
  if (!keys.length) out(dim('  None yet.'));
  return 0;
}

// ---------- Agent HQ itself ----------

async function status() {
  if (REMOTE) await ensureRunning();
  const now = REMOTE ? { lan: true } : await running();
  if (!now) {
    out('Agent HQ is not running (agent start starts it).');
    return 3;
  }
  const st = await api('/api/state');
  const h = st.host || {};
  const working = (st.agents || []).filter((a) => a.live?.status && a.live.status !== 'idle').length;
  const who = REMOTE ? REMOTE.who || (await api('/auth/me').catch(() => ({}))).who || {} : null;
  out(REMOTE ? `Agent HQ   ${BASE} (${REMOTE.name}) · signed in as ${who.name || '?'} (${who.role || '?'})` : `Agent HQ   ${url()}${now.lan ? ' (open to the other devices on the network)' : ''} · version ${VERSION}`);
  out(`Local AI   ${h.app || 'Ollama'} at ${h.url || '?'} · ${h.phase || '?'}${h.model ? ` · team's model ${h.model}` : ''}`);
  if (h.pulls?.length) out(`Downloads  ${h.pulls.map((p) => `${p.model} ${p.total ? `${Math.floor((p.completed / p.total) * 100)}%` : ''}`).join(', ')}`);
  out(`Agents     ${working} working, ${(st.agents || []).length - working} idle`);
  return 0;
}

async function serve(opts) {
  if (await running()) {
    out(`Agent HQ is already running: ${url()} (agent stop stops it).`);
    return 1;
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), ...(opts.lan ? ['--lan'] : [])], { cwd: ROOT, stdio: 'inherit' });
  process.on('SIGINT', () => {}); // (the server gets it too, and stops by itself)
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 0)));
}

async function setup(model) {
  await ensureRunning();
  info(`Setting up the local AI${model ? ` with ${model}` : ''} (Ollama, a model, loaded into memory)…`);
  await api('/api/host/setup', { method: 'POST', body: model ? { model } : {} });
  let last = '';
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = (await api('/api/state')).host || {};
    const su = s.setup || {};
    const p = s.pulls?.[0];
    const line = su.step === 'download' && p?.total ? `downloading ${su.model} ${Math.floor((p.completed / p.total) * 100)}%` : `${su.step || '…'}${su.model ? ` ${su.model}` : ''}${su.detail ? `: ${String(su.detail).slice(0, 80)}` : ''}`;
    if (line !== last) info(edim(line));
    last = line;
    if (su.step === 'done') {
      out(`Done: ${su.model} runs on this PC. Try: agent run ${su.model}`);
      return 0;
    }
    if (su.step === 'failed') throw new CliError(`The setup stopped: ${words(su.error)}`, su.detail || '');
    if (su.step === 'byHand') info(`Install Ollama from ${su.url || 'https://ollama.com/download'}; the setup goes on by itself.`);
  }
}

async function doctor(opts) {
  await ensureRunning();
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'doctor.js'), ...(opts.fix ? ['--fix'] : [])], { stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } });
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

async function version() {
  out(`agent version ${VERSION}`);
  if (REMOTE) {
    const v = await fetch(`${BASE}/healthz`).then((r) => r.json()).catch(() => null);
    out(`${REMOTE.name}: Agent HQ ${v?.version || '?'}`);
    return 0;
  }
  if (await running()) {
    const h = (await api('/api/state').catch(() => ({}))).host || {};
    if (h.kind === 'ollama') {
      const v = await fetch(`${h.url}/api/version`, { headers: aiHeaders() }).then((r) => r.json()).catch(() => null);
      if (v?.version) out(`ollama version ${v.version}`);
    }
  }
  return 0;
}

// ---------- on the PATH ----------

const SHIM_MARK = "Agent HQ's command";
function installCli(opts) {
  const remove = Boolean(opts.remove);
  const pkg = path.basename(ROOT) === 'app' ? path.dirname(ROOT) : '';
  if (process.platform === 'win32') {
    // the folder with agent.cmd (the package's, or one made for it here)
    let dir = pkg && fs.existsSync(path.join(pkg, 'agent.cmd')) ? pkg : path.join(DATA_DIR, 'bin');
    if (dir !== pkg && !remove) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'agent.cmd'), `@echo off\r\nrem ${SHIM_MARK}\r\n"${process.execPath}" "${path.join(ROOT, 'scripts', 'agent.js')}" %*\r\n`);
    }
    dir = path.resolve(dir);
    const script = remove
      ? "$d=$env:AGENTHQ_BIN; $p=[Environment]::GetEnvironmentVariable('Path','User'); if(-not $p){exit 0}; $n=($p -split ';' | Where-Object { $_ -and ($_.TrimEnd('\\') -ne $d.TrimEnd('\\')) }) -join ';'; [Environment]::SetEnvironmentVariable('Path',$n,'User')"
      : "$d=$env:AGENTHQ_BIN; $p=[Environment]::GetEnvironmentVariable('Path','User'); if(-not $p){$p=''}; if(($p -split ';' | ForEach-Object { $_.TrimEnd('\\') }) -contains $d.TrimEnd('\\')){exit 0}; $n=(($p.TrimEnd(';')),$d | Where-Object { $_ }) -join ';'; [Environment]::SetEnvironmentVariable('Path',$n,'User')";
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, AGENTHQ_BIN: dir }, stdio: 'inherit', windowsHide: true });
    if (r.status !== 0) throw new CliError('Couldn\'t change the PATH.', `add ${dir} to your PATH by hand`);
    out(remove ? `agent is off the PATH (${dir}).` : `agent is on the PATH (${dir}).\nOpen a new Command Prompt or PowerShell window and type: agent help`);
    return 0;
  }
  const writable = (d) => {
    try {
      fs.accessSync(d, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };
  const home = path.join(os.homedir(), '.local', 'bin');
  const dir = opts.dir ? path.resolve(String(opts.dir)) : writable('/usr/local/bin') ? '/usr/local/bin' : home;
  const target = path.join(dir, 'agent');
  const ours = () => {
    try {
      return fs.readFileSync(target, 'utf8').includes(SHIM_MARK);
    } catch {
      return null; // (not there)
    }
  };
  if (remove) {
    if (ours()) fs.rmSync(target);
    out(`agent is off the PATH (${target}).`);
    return 0;
  }
  if (ours() === false && !opts.force) throw new CliError(`${target} is another program's.`, 'agent install --force replaces it, or --dir DIR puts it elsewhere');
  const q = (s) => `"${String(s).replace(/(["$`\\])/g, '\\$1')}"`;
  const [command, commandArgs] = selfRun(ROOT, 'agent');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, `#!/bin/sh\n# ${SHIM_MARK} (agent help). agent install --remove takes it away.\nexec ${[command, ...commandArgs].map(q).join(' ')} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(target, 0o755);
  out(`agent is on the PATH: ${target}`);
  const onPath = (process.env.PATH || '').split(path.delimiter).some((p) => path.resolve(p || '.') === dir);
  if (!onPath) out(`(${dir} isn't on your PATH yet: add this line to ~/.profile or ~/.zshrc, then open a new terminal:\n   export PATH="${dir}:$PATH")`);
  return 0;
}

// ---------- another computer's Agent HQ ----------

// A .gguf file on this computer into another computer's Ollama: sent as a
// blob through its model API, then made into a model.
async function pushFile(file, name, h) {
  if (h.kind !== 'ollama') throw new CliError('Sending a model file needs Ollama as the local AI there.');
  const size = fs.statSync(file).size;
  const line = progressLine();
  const hash = crypto.createHash('sha256');
  let read = 0;
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk);
    read += chunk.length;
    line.show(`checking ${path.basename(file)} ${String(Math.floor((read / size) * 100)).padStart(3)}% ${bar(read, size)}`);
  }
  const digest = `sha256:${hash.digest('hex')}`;
  line.done();
  const blob = `${h.url}/api/blobs/${digest}`;
  const have = await fetch(blob, { method: 'HEAD', headers: aiHeaders() }).catch(() => null);
  if (!have?.ok) {
    const speed = speedOf();
    let sent = 0;
    const stream = fs.createReadStream(file);
    stream.on('data', (c) => {
      sent += c.length;
      const bps = speed(sent);
      line.show(`sending ${String(Math.floor((sent / size) * 100)).padStart(3)}% ${bar(sent, size)} ${gb(sent)}/${gb(size)}${bps ? `  ${gb(bps)}/s` : ''}`);
    });
    const res = await fetch(blob, { method: 'POST', headers: { ...aiHeaders(), 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) }, body: stream, duplex: 'half' });
    line.done();
    if (!res.ok) throw new CliError(`Couldn't send ${path.basename(file)}: ${await failure(res)}`);
  }
  const model = String(name || path.basename(file, '.gguf')).toLowerCase();
  info(`making ${bold(model)} on ${REMOTE.name}…`);
  const res = await fetch(`${h.url}/api/create`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...aiHeaders() }, body: JSON.stringify({ model, files: { [path.basename(file)]: digest }, stream: false }) });
  const said = await res.text();
  if (!res.ok || /"error"/.test(said)) throw new CliError(`Ollama couldn't make ${model}: ${said.match(/"error"\s*:\s*"([^"]+)"/)?.[1] || res.status}`);
  info('success');
  return model;
}

// agent login URL: sign in to another computer's Agent HQ, once. It keeps a
// key of its own (revoked from the Server page, or with agent logout).
async function login(target, opts) {
  if (!target) throw new CliError('Which server? agent login https://192.168.1.5:3443   (or: agent login NAME)', 'the Server page shows its addresses');
  const store = loadRemotes();
  let url = store.remotes[target]?.url || cleanUrl(target);
  const name = typeof opts.as === 'string' && opts.as ? opts.as : store.remotes[target] ? target : nameFor(url);
  // (plain http that the server sends on to https: there)
  if (url.startsWith('http:')) {
    const r = await request(`${url}/auth/me`).catch((err) => {
      throw new CliError(`${url} doesn't answer.`, err.code || err.message);
    });
    if ([301, 302, 307, 308].includes(r.status) && /^https:/.test(r.headers.location || '')) url = cleanUrl(r.headers.location);
    else info(edim(`⚠️  ${url} isn't encrypted: the password and the work travel as plain text (turn on HTTPS on the Server page).`));
  }
  // HTTPS with the server's own certificate: trusted once its fingerprint is checked
  let ca = '';
  let caFile = '';
  let fingerprint = '';
  if (url.startsWith('https:') && !(await trustedAlready(url))) {
    const t = await inspectTls(url).catch((err) => {
      throw new CliError(`${url} doesn't answer.`, err.code || err.message);
    });
    if (!t.selfMade || !t.signedByCa) throw new CliError(`${url}'s certificate isn't trusted, and it isn't one Agent HQ made.`, 'install its certificate authority on this computer, or use a trusted certificate there');
    fingerprint = t.caFingerprint;
    const known = store.remotes[name]?.fingerprint;
    if (known && known !== fingerprint) {
      info(ered(`The certificate of ${name} changed since you signed in last time!`));
      info(`  before: ${known}\n  now:    ${fingerprint}`);
    }
    const expected = typeof opts.fingerprint === 'string' ? opts.fingerprint.toUpperCase().replace(/[^0-9A-F]/g, '') : '';
    if (expected) {
      if (fingerprint.replace(/:/g, '') !== expected) throw new CliError('That fingerprint doesn\'t match the server\'s.', fingerprint);
    } else if (!Object.values(store.remotes).some((x) => x.fingerprint === fingerprint) && !opts.yes) {
      info(`${bold(name)} uses a certificate it made itself.`);
      info(`  its authority's fingerprint: ${bold(fingerprint)}`);
      info(edim('  Compare it with Server › Access › CA fingerprint on that computer.'));
      if (!process.stdin.isTTY) throw new CliError('Not trusted without checking.', 'agent login URL --fingerprint FP (or --yes) to trust it');
      const yes = await ask('Trust it? [y/N] ');
      if (!/^y(es)?$|^e(vet)?$/i.test(yes)) throw new CliError('Not signed in.', '', 1);
    }
    ca = t.caPem;
    caFile = saveCa(name, ca);
  }
  // a key given (made on the Server page): checked, and kept
  if (typeof opts.key === 'string' && opts.key) {
    const r = await request(`${url}/auth/me`, { headers: { Authorization: `Bearer ${opts.key}` }, ca });
    if (!r.json?.signedIn) throw new CliError('That key doesn\'t work there.', 'make one on the Server page › API keys');
    return keep({ url, key: opts.key, keyId: '', who: r.json.who });
  }
  const me = (await request(`${url}/auth/me`, { ca })).json || {};
  let user = typeof opts.name === 'string' ? opts.name : typeof opts.user === 'string' ? opts.user : null;
  if (user === null) user = me.accounts === false ? '' : await ask(`Name${me.accounts === false ? '' : ' (empty: the access code)'}: `);
  let password = typeof opts.password === 'string' ? opts.password : process.env.AGENT_HQ_PASSWORD || '';
  if (!password) password = await askHidden(user ? 'Password: ' : 'Access code: ');
  let code = typeof opts.code === 'string' ? opts.code : '';
  for (let tries = 0; tries < 3; tries++) {
    const r = await request(`${url}/auth/login`, { method: 'POST', body: { name: user, password, code, cli: os.hostname() }, ca });
    if (r.status === 200 && r.json?.key) return keep({ url, key: r.json.key, keyId: r.json.keyId, who: r.json.who });
    const err = r.json?.error || `HTTP ${r.status}`;
    if ((err === 'access.needCode' || err === 'access.wrongCode') && process.stdin.isTTY && tries < 2) {
      if (err === 'access.wrongCode') info(ered(words(err)));
      code = (await ask('Code from your authenticator app: ')).replace(/\s/g, '');
      continue;
    }
    throw new CliError(words(err, r.json?.vars));
  }
  throw new CliError('Not signed in.');

  function keep({ url: u, key, keyId, who }) {
    const s = loadRemotes();
    s.remotes[name] = { url: u, key, keyId, who: who ? { name: who.name, role: who.role, kind: who.kind } : null, ca: caFile, fingerprint, addedAt: Date.now() };
    if (!opts.keep) s.current = name;
    saveRemotes(s);
    out(`✅ Signed in to ${bold(name)} (${u}) as ${who?.name || '?'} (${who?.role || '?'}).`);
    if (!opts.keep) out(edim(`   agent commands go there now (agent remote use local: back to this PC).`));
    return 0;
  }
}

async function logout(target) {
  const s = loadRemotes();
  const name = target || s.current;
  const r = s.remotes[name];
  if (!r) throw new CliError(target ? `No server called ${target}.` : 'Not signed in anywhere.', 'agent remote lists them');
  // (its key is revoked there too, when the server still answers)
  await request(`${r.url}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${r.key}` }, body: { revoke: true }, ca: r.ca && fs.existsSync(r.ca) ? fs.readFileSync(r.ca) : undefined }).catch(() => null);
  delete s.remotes[name];
  if (s.current === name) s.current = '';
  saveRemotes(s);
  if (r.ca) fs.rmSync(r.ca, { force: true });
  out(`Signed out of ${name}.`);
  return 0;
}

async function remotes(sub, args, opts) {
  const s = loadRemotes();
  switch (sub || 'list') {
    case 'list':
    case 'ls': {
      const rows = Object.entries(s.remotes).map(([n, r]) => [n === s.current ? `* ${n}` : `  ${n}`, r.url, r.who ? `${r.who.name} (${r.who.role})` : '', r.ca ? '🔒 own CA' : r.url.startsWith('https') ? '🔒' : '⚠️ http']);
      rows.unshift([!s.current ? '* local' : '  local', `http://127.0.0.1:${PORT}`, 'this PC', '']);
      table(rows, ['NAME', 'URL', 'SIGNED IN AS', '']);
      out(edim(`\n(${path.join(CONFIG_DIR, 'remotes.json')})`));
      return 0;
    }
    case 'use':
    case 'switch': {
      const n = args[0];
      if (!n || n === 'local' || n === 'here') s.current = '';
      else if (!s.remotes[n]) throw new CliError(`No server called ${n}.`, 'agent remote lists them; agent login URL adds one');
      else s.current = n;
      saveRemotes(s);
      out(s.current ? `agent commands go to ${bold(s.current)} (${s.remotes[s.current].url}).` : 'agent commands go to this PC.');
      return 0;
    }
    case 'add':
      return login(args[1] || args[0], { ...opts, as: args[1] ? args[0] : opts.as });
    case 'remove':
    case 'rm':
      return logout(args[0]);
    default:
      throw new CliError(`agent remote list | use NAME | add [NAME] URL | remove NAME`);
  }
}

// ---------- the server itself (admins) ----------

const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(v)}%`);
const meter = (frac, width = 20) => {
  const f = Math.max(0, Math.min(1, frac || 0));
  const full = Math.round(f * width);
  const s = `${'█'.repeat(full)}${'░'.repeat(width - full)}`;
  return tty ? `\x1b[${f > 0.9 ? 31 : f > 0.75 ? 33 : 36}m${s}\x1b[39m` : s;
};

// agent top: the server's processor, memory, graphics cards, disks and AI, live.
async function top(opts) {
  await ensureRunning();
  const once = Boolean(opts.once) || !process.stdout.isTTY;
  const draw = async () => {
    const m = await api('/api/server/metrics');
    const n = m.now;
    const lines = [];
    const where = REMOTE ? `${REMOTE.name} (${BASE})` : 'this PC';
    lines.push(`${bold('Agent HQ')} on ${where} · ${m.machine.hostname} · ${m.machine.os} · up ${duration(m.machine.uptime * 1000)} · ${new Date().toLocaleTimeString()}`);
    lines.push('');
    lines.push(`CPU    ${meter(n.cpu / 100)} ${pct(n.cpu).padStart(4)}  ${m.machine.cores} cores · load ${n.load.join(' ')}${n.temp !== null ? ` · ${n.temp}°C` : ''}`);
    lines.push(`Memory ${meter(n.mem.used / n.mem.total)} ${pct((n.mem.used / n.mem.total) * 100).padStart(4)}  ${gb(n.mem.used)} of ${gb(n.mem.total)}${n.mem.swapTotal ? ` · swap ${gb(n.mem.swapUsed)}` : ''}`);
    for (const g of n.gpus || []) lines.push(`GPU ${String(g.index)}  ${meter((g.util || 0) / 100)} ${pct(g.util).padStart(4)}  ${g.name} · ${gb(g.memUsed)} of ${gb(g.memTotal)}${g.temp !== null ? ` · ${g.temp}°C` : ''}${g.power !== null ? ` · ${Math.round(g.power)} W` : ''}`);
    for (const d of m.disks || []) lines.push(`Disk   ${meter(1 - d.free / d.total)} ${pct((1 - d.free / d.total) * 100).padStart(4)}  ${gb(d.free)} free of ${gb(d.total)} (${d.labels.join(' + ')})`);
    if (n.net.rx !== null) lines.push(`Net    ↓ ${gb(n.net.rx)}/s  ↑ ${gb(n.net.tx)}/s`);
    lines.push('');
    const ai = m.localAi || {};
    lines.push(`Local AI   ${ai.phase || '?'}${ai.model ? ` · team's model ${ai.model}` : ''}${(ai.loaded || []).length ? ` · in memory: ${ai.loaded.map((x) => x.id || x).join(', ')}` : ''}`);
    for (const line of turnLines({ ...ai, here: true })) lines.push(`           ${line}`);
    lines.push(`Agent HQ   ${gb(n.proc.rss)} · ${n.proc.cpu}% CPU · delay ${n.proc.lagMs} ms · tasks ${m.tasks?.running || 0} running, ${m.tasks?.queued || 0} waiting · ${m.devices || 0} device(s) open`);
    lines.push(`Model API  ${m.gateway?.active || 0} answering, ${m.gateway?.waiting || 0} waiting, ${m.gateway?.lastMinute || 0} in the last minute`);
    if (n.cores?.length > 1) {
      const bars = ' ▁▂▃▄▅▆▇█';
      lines.push(`Cores      ${n.cores.map((c) => bars[Math.min(8, Math.round((c / 100) * 8))]).join('')}`);
    }
    // ⚡ the helper PCs, and 🚨 what's wrong (each only when there is something to say)
    const [p, al] = await Promise.all([api('/api/server/pool').catch(() => null), api('/api/server/alerts').catch(() => null)]);
    if (p?.on && p.workers?.length) {
      lines.push('');
      for (const w of p.workers) {
        const busy = (w.running || []).length;
        lines.push(`⚡ ${w.name.padEnd(14).slice(0, 14)} ${helperState(w).padEnd(9)} ${busy ? `${busy} of ${w.slots} working` : `${w.slots} place(s)`}${w.speed && Object.keys(w.speed).length ? ` · ${Object.entries(w.speed).map(([m, v]) => `${m} ${tps(v)}`).slice(0, 2).join(', ')}` : ''}${w.done ? ` · ${w.done} done` : ''}`);
      }
    }
    if (al?.active?.length) {
      lines.push('');
      for (const a of al.active) lines.push(ered(`🚨 ${words(`alert.${a.kind}.title`, { ...a.vars, ...(a.vars.free ? { free: gb(a.vars.free) } : {}) })} (${ago(a.at)})`));
    }
    return lines.join('\n');
  };
  if (once) {
    out(await draw());
    return 0;
  }
  const every = Math.max(1, Number(opts.every) || 2) * 1000;
  let stop = false;
  process.once('SIGINT', () => {
    stop = true;
  });
  process.stdout.write('\x1b[?25l');
  try {
    while (!stop) {
      const text = await draw().catch((err) => `${ered(err.message)}${err.detail ? `\n${edim(err.detail)}` : ''}`);
      process.stdout.write(`\x1b[H\x1b[2J${text}\n\n${dim('Ctrl+C: leave')}\n`);
      for (let t = 0; t < every && !stop; t += 200) await new Promise((r) => setTimeout(r, 200));
    }
  } finally {
    process.stdout.write('\x1b[?25h');
  }
  return 0;
}

async function serverCmd(sub, args, opts) {
  await ensureRunning();
  const put = (body) => api('/api/server/settings', { method: 'PUT', body });
  const onOff = (v) => {
    if (/^(on|yes|true|1|aç|ac)$/i.test(v || '')) return true;
    if (/^(off|no|false|0|kapat)$/i.test(v || '')) return false;
    throw new CliError('on or off?');
  };
  switch (sub || 'status') {
    case 'status':
    case 'info': {
      const o = await api('/api/server');
      const h = o.listen.https;
      out(`${bold('Agent HQ')} ${o.version} on ${o.reach.hostname}${REMOTE ? ` (${REMOTE.name})` : ''}`);
      out(`Network    ${o.listen.http.lan ? `open to other devices, port ${o.listen.http.port}` : 'only this PC'}`);
      out(`HTTPS      ${h.running ? `on, port ${h.port}${o.settings.https.only ? ' (other devices only over HTTPS)' : ''}` : h.error ? `off: ${words(h.error)}` : 'off'}`);
      if (h.info) out(`           ${h.info.source === 'self' ? 'its own certificate' : 'your certificate'} until ${new Date(h.info.notAfter).toLocaleDateString()} · CA ${h.info.caFingerprint || '–'}`);
      out(`Tailscale  ${o.reach.tailscale?.running ? `on: ${o.reach.tailscale.name || o.reach.tailscale.ips?.[0]}` : o.reach.tailscale?.installed ? 'installed, not connected' : 'not installed'}`);
      out(`Service    ${o.service ? `${o.service.kind}: ${o.service.installed ? (o.service.active ? 'running' : 'installed') : 'not installed'}` : '–'}`);
      out(`Allowed    ${o.settings.allow.length ? o.settings.allow.join(', ') : 'any address (after signing in)'}`);
      out(`Security   admins from elsewhere may run commands: ${o.settings.remoteAdmin ? 'yes' : 'no'} · sign-in notices: ${o.settings.notifyLogins ? 'on' : 'off'} · /metrics open: ${o.settings.metricsPublic ? 'yes' : 'no'}`);
      out(`People     ${o.counts.users} · keys ${o.counts.keys} · signed-in devices ${o.counts.sessions} · open now ${o.counts.devices}${o.counts.lockouts ? ` · ${ered(`${o.counts.lockouts} locked out`)}` : ''}`);
      if (o.reach.urls.length) {
        out('Addresses');
        for (const u of o.reach.urls) out(`           ${u.url}  ${dim(u.kind)}`);
      }
      return 0;
    }
    case 'open':
    case 'close': {
      await api('/api/server/open', { method: 'POST', body: { lan: sub === 'open' } });
      out(sub === 'open' ? 'Agent HQ starts again, open to the other devices on the network (they sign in).' : 'Agent HQ starts again, only for this PC.');
      return 0;
    }
    case 'restart':
      await api('/api/server/restart', { method: 'POST', body: {} });
      out('Agent HQ is starting again.');
      return 0;
    case 'https': {
      const patch = {};
      if (args[0]) patch.on = onOff(args[0]);
      if (opts.port) patch.port = Number(opts.port);
      if (opts.only !== undefined) patch.only = opts.only !== 'false' && opts.only !== 'off';
      if (typeof opts.cert === 'string' && typeof opts.keyfile === 'string') Object.assign(patch, { cert: 'files', certFile: path.resolve(opts.cert), keyFile: path.resolve(opts.keyfile) });
      if (opts.self) patch.cert = 'self';
      if (typeof opts.names === 'string') patch.names = opts.names.split(/[\s,]+/).filter(Boolean);
      const o = await put({ https: patch });
      const h = o.listen.https;
      out(h.running ? `🔒 HTTPS is on, port ${h.port}. CA fingerprint: ${h.info?.caFingerprint || '–'}` : h.error ? ered(`HTTPS: ${words(h.error)}${h.detail ? ` (${h.detail})` : ''}`) : 'HTTPS is off.');
      return h.error ? 1 : 0;
    }
    case 'ca': {
      const res = await fetch(`${BASE}/auth/ca`);
      if (!res.ok) throw new CliError(words('tls.notSelf'));
      process.stdout.write(await res.text());
      return 0;
    }
    case 'renew':
      await api('/api/server/tls/renew', { method: 'POST', body: {} });
      out('A new certificate is in use.');
      return 0;
    case 'allow': {
      const o = await api('/api/server');
      let list = [...o.settings.allow];
      const [how, ...ranges] = args;
      if (!how || how === 'list') {
        out(list.length ? list.join('\n') : 'Any address may try to sign in (agent server allow add RANGE limits it).');
        return 0;
      }
      if (how === 'add') list.push(...ranges.flatMap((r) => o.presets[r] || [r]));
      else if (how === 'remove' || how === 'rm') list = list.filter((x) => !ranges.includes(x));
      else if (how === 'clear' || how === 'any') list = [];
      else if (o.presets[how]) list.push(...o.presets[how]);
      else throw new CliError('agent server allow list | add RANGE... | remove RANGE... | clear | lan | tailscale');
      list = [...new Set(list)];
      await put({ allow: list });
      out(list.length ? `Allowed: ${list.join(', ')}` : 'Any address may try to sign in.');
      return 0;
    }
    case 'remote-admin':
      await put({ remoteAdmin: onOff(args[0]) });
      out(`Admins on other devices ${onOff(args[0]) ? 'may' : 'may not'} run commands.`);
      return 0;
    case 'notify':
      await put({ notifyLogins: onOff(args[0]) });
      out(`Sign-in notices are ${onOff(args[0]) ? 'on' : 'off'}.`);
      return 0;
    case 'metrics':
      await put({ metricsPublic: onOff(args[0]) });
      out(`/metrics ${onOff(args[0]) ? 'answers without a key' : 'needs a key'}.`);
      return 0;
    case 'gateway':
    case 'api': {
      const patch = {};
      if (args[0]) patch.on = onOff(args[0]);
      if (opts.parallel) patch.parallel = Number(opts.parallel);
      if (opts.queue !== undefined) patch.queue = Number(opts.queue);
      if (opts.cors !== undefined) patch.cors = opts.cors !== 'false' && opts.cors !== 'off';
      if (Object.keys(patch).length) await put({ gateway: patch });
      const g = await api('/api/server/gateway');
      out(`Model API ${g.settings.on ? 'on' : 'off'} · ${g.settings.parallel} at once, ${g.settings.queue} may wait · CORS ${g.settings.cors ? 'on' : 'off'}`);
      out(`Now: ${g.active} answering, ${g.waiting} waiting · ${g.lastMinute} in the last minute · ${g.served} since starting`);
      out(`Addresses: ${BASE}/v1 (OpenAI's way) · ${BASE}/ollama (Ollama's way)`);
      if (g.keys.length) table(g.keys.map((k) => [k.name, String(k.requests), count(k.input + k.output), count(k.today), String(k.errors)]), ['KEY', 'REQUESTS', 'TOKENS', 'TODAY', 'ERRORS']);
      return 0;
    }
    case 'lockouts': {
      if (args[0] === 'unlock' || args[0] === 'clear') {
        await api(`/api/server/lockouts/${encodeURIComponent(args[1] || '*')}`, { method: 'DELETE' });
        out('Let in again.');
        return 0;
      }
      const l = await api('/api/server/lockouts');
      if (!l.length) out('Nobody is locked out.');
      else table(l.map((x) => [x.id, x.ip, x.name || '', new Date(x.until).toLocaleTimeString()]), ['ID', 'ADDRESS', 'NAME', 'UNTIL']);
      return 0;
    }
    // 🛡️ the security check-up: each setting the way an attacker reads it
    case 'checkup':
    case 'check': {
      let c;
      if (args[0] === 'fix') {
        if (!args[1]) throw new CliError('agent server checkup fix ID', `IDs: https-on, https-only, allow-lan, remote-admin-off, metrics-private, notify-logins, cors-off`);
        c = await api('/api/server/checkup/fix', { method: 'POST', body: { id: args[1] } });
        out(`🛠️  Fixed: ${words(`checkup.fix.${args[1]}`)}`);
      } else c = await api('/api/server/checkup');
      if (opts.json) {
        out(JSON.stringify(c, null, 2));
        return 0;
      }
      const icon = { ok: '✅', info: 'ℹ️ ', warn: '⚠️ ', bad: '⛔' };
      out(`${bold(`🛡️  Security check-up: ${c.score}/100`)} (${c.grade}) · ${words(`checkup.grade.${c.grade}`, { n: c.items.filter((i) => i.level === 'bad' || i.level === 'warn').length })}`);
      for (const i of c.items) {
        if (i.level === 'ok' && !opts.all) continue;
        out(`${icon[i.level]} ${words(`checkup.${i.id}.${i.level}`, i.vars)}`);
        out(dim(`   ${words(`checkup.${i.id}.${i.level}Hint`, i.vars)}`));
        if (i.fix) out(`   → agent server checkup fix ${i.fix}`);
      }
      const fine = c.items.filter((i) => i.level === 'ok').length;
      if (fine && !opts.all) out(dim(`✅ ${fine} more are fine (--all shows them)`));
      return c.items.some((i) => i.level === 'bad') ? 2 : 0;
    }
    // 🚨 alerts: CPU, memory, heat, disks, helpers, password guessing
    case 'alerts':
    case 'alert': {
      const [how] = args;
      let v;
      if (how === 'on' || how === 'off') v = await api('/api/server/alerts', { method: 'PUT', body: { on: how === 'on' } });
      else if (how === 'clear') {
        const r = await api('/api/server/alerts/*', { method: 'DELETE' });
        out(`${r.removed} old alert(s) cleared.`);
        return 0;
      } else if (how === 'dismiss') {
        await api(`/api/server/alerts/${encodeURIComponent(args[1] || '')}`, { method: 'DELETE' });
        out('Dismissed.');
        return 0;
      } else if (how === 'limits' || ['cpu', 'mem', 'disk', 'temp', 'minutes', 'failures', 'notify'].some((k) => opts[k] !== undefined)) {
        const body = {};
        for (const k of ['cpu', 'mem', 'disk', 'temp', 'minutes', 'failures']) if (opts[k] !== undefined) body[k] = Number(opts[k]);
        if (opts.notify !== undefined) body.notify = opts.notify !== 'false' && opts.notify !== 'off';
        v = await api('/api/server/alerts', { method: Object.keys(body).length ? 'PUT' : 'GET', ...(Object.keys(body).length ? { body } : {}) });
      } else if (how) throw new CliError('agent server alerts [on|off|clear|dismiss ID|limits --cpu N --mem N --disk N --temp N --minutes N --failures N --notify on|off]');
      else v = await api('/api/server/alerts');
      const st = v.settings;
      out(`🚨 Alerts ${st.on ? 'on' : 'off'} · messages ${st.notify ? 'on' : 'off'} · CPU ${st.cpu}% · memory ${st.mem}% · heat ${st.temp} °C for ${st.minutes} min · disks ${st.disk}% · ${st.failures} failed sign-ins in 15 min`);
      const vars = (a) => ({ ...a.vars, ...(a.vars.free ? { free: gb(a.vars.free) } : {}) });
      if (!v.active.length) out(st.on ? 'All quiet.' : '');
      else table(v.active.map((a) => [a.id, a.level === 'bad' ? '⛔' : '⚠️', words(`alert.${a.kind}.title`, vars(a)), ago(a.at)]), ['ID', '', 'OPEN', 'SINCE']);
      const old = v.list.filter((a) => a.endedAt).slice(0, Number(opts.limit) || 5);
      if (old.length) {
        out(dim('Earlier:'));
        for (const a of old) out(dim(`  ${new Date(a.at).toLocaleString()}  ${words(`alert.${a.kind}.title`, vars(a))}`));
      }
      return 0;
    }
    default:
      throw new CliError(`Unknown: agent server ${sub}`, 'agent help server');
  }
}

async function userCmd(sub, args, opts) {
  await ensureRunning();
  const users = () => api('/api/server/users');
  const find = async (n) => {
    const u = (await users()).find((x) => x.name.toLowerCase() === String(n || '').toLowerCase() || x.id === n);
    if (!u) throw new CliError(`No one called ${n}.`, 'agent user list');
    return u;
  };
  const patch = async (n, body) => api(`/api/server/users/${encodeURIComponent((await find(n)).id)}`, { method: 'PATCH', body });
  const newPassword = async () => {
    if (typeof opts.password === 'string') return opts.password;
    const a = await askHidden('New password: ');
    if (process.stdin.isTTY && (await askHidden('Again: ')) !== a) throw new CliError('The two don\'t match.');
    return a;
  };
  switch (sub || 'list') {
    case 'list':
    case 'ls': {
      const l = await users();
      if (!l.length) out('No accounts yet (only the access code signs in). agent user add NAME');
      else table(l.map((u) => [u.name, u.role, u.disabled ? 'paused' : '', u.twoStep ? '2-step' : '', u.lastLoginAt ? ago(u.lastLoginAt) : 'never', String(u.sessions)]), ['NAME', 'ROLE', '', '', 'LAST SIGN-IN', 'DEVICES']);
      return 0;
    }
    case 'add': {
      if (!args[0]) throw new CliError('agent user add NAME [--role viewer|operator|admin] [--password P]');
      const u = await api('/api/server/users', { method: 'POST', body: { name: args[0], role: typeof opts.role === 'string' ? opts.role : 'operator', password: await newPassword() } });
      out(`${u.name} (${u.role}) can sign in now.`);
      return 0;
    }
    case 'role':
      await patch(args[0], { role: args[1] });
      out(`${args[0]} is ${args[1]} now.`);
      return 0;
    case 'password':
    case 'passwd':
      await patch(args[0], { password: await newPassword() });
      out(`New password set; ${args[0]}'s devices are signed out.`);
      return 0;
    case 'disable':
    case 'pause':
      await patch(args[0], { disabled: true });
      out(`${args[0]} can't sign in now.`);
      return 0;
    case 'enable':
      await patch(args[0], { disabled: false });
      out(`${args[0]} can sign in again.`);
      return 0;
    case 'reset-2fa':
    case 'reset-two-step':
      await patch(args[0], { twoStep: false });
      out(`Two-step sign-in is off for ${args[0]}.`);
      return 0;
    case 'remove':
    case 'rm':
    case 'delete':
      await api(`/api/server/users/${encodeURIComponent((await find(args[0])).id)}`, { method: 'DELETE' });
      out(`${args[0]} is deleted.`);
      return 0;
    // 🔗 an invite link: the person chooses their own name and password
    case 'invite': {
      const inv = await api('/api/server/invites', { method: 'POST', body: { role: typeof opts.role === 'string' ? opts.role : 'operator', days: Number(opts.days) || 7, uses: Number(opts.uses) || 1, note: typeof opts.note === 'string' ? opts.note : '' } });
      if (!process.stdout.isTTY) {
        out(inv.links[0] || inv.code);
        return 0;
      }
      out(`🔗 An invite for a new ${inv.role} (${inv.uses === 1 ? 'one person' : `${inv.uses} people`}), until ${new Date(inv.expiresAt).toLocaleString()}. Shown once:`);
      for (const l of inv.links.length ? inv.links : [inv.code]) out(`   ${l}`);
      out(dim('Send the address the other device can reach. agent user invites lists them, agent user uninvite ID takes one back.'));
      return 0;
    }
    case 'invites': {
      const l = await api('/api/server/invites');
      if (!l.length) out('No open invites. agent user invite --role viewer');
      else table(l.map((i) => [i.id, i.role, `${i.used}/${i.uses}`, new Date(i.expiresAt).toLocaleString(), i.note || '', i.names.join(', ')]), ['ID', 'ROLE', 'USED', 'UNTIL', 'NOTE', 'WHO']);
      return 0;
    }
    case 'uninvite':
    case 'revoke-invite':
      await api(`/api/server/invites/${encodeURIComponent(args[0] || '')}`, { method: 'DELETE' });
      out('That invite link no longer works.');
      return 0;
    default:
      throw new CliError(`agent user list | add NAME | role NAME ROLE | password NAME | disable NAME | enable NAME | reset-2fa NAME | remove NAME | invite [--role R --days N --uses N --note T] | invites | uninvite ID`);
  }
}

async function keyCmd(sub, args, opts) {
  await ensureRunning();
  switch (sub || 'list') {
    case 'list':
    case 'ls': {
      const l = await api('/api/server/keys');
      if (!l.length) out('No keys yet. agent key create NAME');
      else table(l.map((k) => [k.id, k.name, k.role, k.prefix, [k.models.length ? k.models.join(',') : '', k.rpm ? `${k.rpm}/min` : '', k.dailyTokens ? `${count(k.dailyTokens)}/day` : ''].filter(Boolean).join(' · '), k.expired ? 'expired' : k.expiresAt ? `until ${new Date(k.expiresAt).toLocaleDateString()}` : '', k.lastUsedAt ? ago(k.lastUsedAt) : 'unused']), ['ID', 'NAME', 'ROLE', 'KEY', 'LIMITS', '', 'USED']);
      return 0;
    }
    case 'create':
    case 'new':
    case 'add': {
      if (!args[0]) throw new CliError('agent key create NAME [--role api|viewer|operator|admin] [--models a,b] [--rpm N] [--daily TOKENS] [--days N]');
      const k = await api('/api/server/keys', { method: 'POST', body: { name: args[0], role: typeof opts.role === 'string' ? opts.role : 'api', models: typeof opts.models === 'string' ? opts.models : '', rpm: Number(opts.rpm) || 0, dailyTokens: Number(opts.daily) || 0, days: Number(opts.days) || 0 } });
      if (!process.stdout.isTTY) {
        out(k.key);
        return 0;
      }
      out(`🔑 ${bold(k.name)} (${k.role}): ${bold(k.key)}`);
      out(edim('   Shown only this once. Use it as the API key:'));
      out(edim(`   OpenAI's way:  base URL ${BASE}/v1`));
      out(edim(`   Ollama's way:  ${BASE}/ollama  (header Authorization: Bearer KEY)`));
      return 0;
    }
    case 'revoke':
    case 'rm':
    case 'remove':
    case 'delete': {
      const l = await api('/api/server/keys');
      const k = l.find((x) => x.id === args[0] || x.name === args[0] || x.prefix === args[0] || (args[0] && args[0].startsWith(x.prefix.replace(/…$/, ''))));
      if (!k) throw new CliError(`No key ${args[0] || ''}.`, 'agent key list');
      await api(`/api/server/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
      out(`${k.name} no longer works.`);
      return 0;
    }
    default:
      throw new CliError('agent key list | create NAME | revoke ID|NAME');
  }
}

// ⚡ Power: the PCs that lend their power to this one (this PC is the mother)…
const hwLine = (hw) => (hw ? [hw.gpus?.length ? hw.gpus.map((g) => `${g.name}${g.vramGB ? ` ${g.vramGB} GB` : ''}`).join(', ') : '', hw.cores ? `${hw.cores} cores` : '', hw.ramGB ? `${hw.ramGB} GB` : ''].filter(Boolean).join(' · ') : '');
const tps = (v) => (v ? `${v >= 10 ? Math.round(v) : v.toFixed(1)} tok/s` : '');
function helperState(w) {
  if (w.paused) return 'paused';
  if (!w.online) return w.lastSeen ? `offline (${ago(w.lastSeen)})` : 'offline';
  if (!w.ready) return w.error ? `not ready: ${words(w.error)}` : 'not ready';
  return w.busy ? `online, ${w.busy} busy` : 'online';
}
async function findHelper(nameOrId) {
  const p = await api('/api/server/pool');
  const want = String(nameOrId || '').toLowerCase();
  const w = p.workers.find((x) => x.id === nameOrId) || p.workers.find((x) => x.name.toLowerCase() === want) || p.workers.filter((x) => x.name.toLowerCase().startsWith(want)).at(want ? 0 : 99);
  if (!w) throw new CliError(`No helper PC ${nameOrId || ''}.`, 'agent pool lists them');
  return w;
}
async function poolCmd(sub, args, opts) {
  await ensureRunning();
  switch (sub || 'list') {
    case 'list':
    case 'ls':
    case 'status': {
      const p = await api('/api/server/pool');
      const team = p.local.model || '';
      out(`${bold('⚡ Power')}: ${p.on ? 'on' : 'off'}${team ? ` · the team's model: ${team}` : ''}`);
      const rows = [[p.local.name || 'this PC', 'this PC', p.local.ready ? 'online' : 'not ready', p.local.slots, team && p.local.models?.includes(team) ? 'yes' : '', tps(p.local.speed?.[team]), p.local.done || 0, hwLine(p.local.hw)]];
      for (const w of p.workers) rows.push([w.name, w.kind === 'ollama' ? 'Ollama' : 'Agent HQ', helperState(w), w.slots, team ? (w.models.includes(team) || w.models.includes(`${team}:latest`) ? 'yes' : w.pulls?.some((x) => x.model === team) ? 'downloading' : 'no') : '', tps(w.speed?.[team]), w.done, w.kind === 'ollama' ? w.url : hwLine(w.hw)]);
      table(rows, ['PC', 'KIND', 'STATE', 'PLACES', 'HAS MODEL', 'SPEED', 'DONE', 'HARDWARE']);
      out(edim(`\nRouting: ${POOL_MODES[p.mode] || p.mode}${p.notify ? ' · notifies when a helper comes or goes' : ''}`));
      // what each PC writes right now
      const now = [...(p.local.running || []).map((r) => [p.local.name || 'this PC', r]), ...p.workers.flatMap((w) => (w.running || []).map((r) => [w.name, r]))];
      if (now.length) {
        out(bold('\nRight now'));
        for (const [pc, r] of now) out(`  ${pc}: ${r.label || 'a request'} · ${r.model}${r.path && r.path !== '/api/chat' ? ` · ${r.path}` : ''} · ${Math.round((Date.now() - r.since) / 1000)} s`);
      }
      for (const w of p.workers) if (w.online && w.note) out(edim(`  ${w.name}: ${words(w.note, { n: w.ownBusy || 0 })}`));
      if (!p.workers.length) out(edim(p.open ? '\nNo helpers yet. agent pool key makes a join key for another PC (agent join KEY there).' : '\nNo other PC can reach this one yet: agent server open (or HTTPS, or Tailscale) first.'));
      if (p.lend?.joined) out(`\nThis PC also lends its power to ${bold(p.lend.mother || p.lend.url)} (${p.lend.connected ? 'connected' : 'not connected'}).`);
      return 0;
    }
    case 'key':
    case 'join-key':
    case 'invite': {
      const k = await api('/api/server/pool/key', { method: 'POST', body: {} });
      if (!process.stdout.isTTY) {
        out(k.key);
        return 0;
      }
      out(`🔗 Join key (works for 30 minutes, until ${new Date(k.expiresAt).toLocaleTimeString()}):\n\n${bold(k.key)}\n`);
      out(edim('On the other PC (with Agent HQ and Ollama): agent join KEY, or Server › ⚡ Power › Lend this PC\'s power.'));
      out(edim('It sees the requests it runs (the agents\' text), so add only PCs you trust.'));
      return 0;
    }
    case 'on':
    case 'off':
      await api('/api/server/pool', { method: 'PUT', body: { on: sub === 'on' } });
      out(sub === 'on' ? 'Helper PCs may join and work for this one.' : 'Helper PCs get no more work, and nobody joins.');
      return 0;
    case 'pause':
    case 'resume': {
      const w = await findHelper(args.join(' '));
      await api(`/api/server/pool/workers/${encodeURIComponent(w.id)}`, { method: 'PATCH', body: { paused: sub === 'pause' } });
      out(sub === 'pause' ? `${w.name} gets no more work for now.` : `${w.name} works for this PC again.`);
      return 0;
    }
    case 'places':
    case 'slots': {
      const n = Number(args.at(-1));
      if (!Number.isInteger(n) || n < 0) throw new CliError('agent pool places NAME N   (0: as many as it offers)');
      const w = await findHelper(args.slice(0, -1).join(' '));
      await api(`/api/server/pool/workers/${encodeURIComponent(w.id)}`, { method: 'PATCH', body: { slots: n } });
      out(`${w.name}: ${n ? `at most ${n} at a time` : 'as many as it offers'}.`);
      return 0;
    }
    case 'remove':
    case 'rm':
    case 'kick': {
      const w = await findHelper(args.join(' '));
      await api(`/api/server/pool/workers/${encodeURIComponent(w.id)}`, { method: 'DELETE' });
      out(`${w.name} was removed${w.kind === 'agent-hq' ? ' (it needs a new join key to come back)' : ''}.`);
      return 0;
    }
    case 'add': {
      if (!args[0]) throw new CliError('agent pool add URL [--name NAME] [--slots N]   (an Ollama on another PC, started with OLLAMA_HOST=0.0.0.0)');
      const o = await api('/api/server/pool/ollamas', { method: 'POST', body: { url: args[0], name: typeof opts.name === 'string' ? opts.name : '', slots: Number(opts.slots) || 1 } });
      out(`${o.name} (${o.url}) was added: ${o.models?.length || 0} model(s) there.`);
      return 0;
    }
    // the speed test: one short answer on every PC, timed
    case 'measure':
    case 'bench':
    case 'speed': {
      const model = args[0] || '';
      if (process.stdout.isTTY) out(edim('Measuring on every PC at once (a model that has to load first takes longer)…'));
      const m = await api('/api/server/pool/measure', { method: 'POST', body: model ? { model } : {} });
      const best = Math.max(...m.results.map((r) => r.tps || 0), 0);
      table([...m.results].sort((a, b) => (b.tps || 0) - (a.tps || 0)).map((r) => [r.name || 'this PC', r.tps ? tps(r.tps) : words(r.error) || r.error, r.ms ? `${(r.ms / 1000).toFixed(1)} s` : '', r.tps && best ? '█'.repeat(Math.max(1, Math.round((r.tps / best) * 20))) : '']), ['PC', `SPEED (${m.model})`, 'TOOK', '']);
      return 0;
    }
    // where the agents' steps go first
    case 'mode':
    case 'routing': {
      if (!POOL_MODES[args[0]]) throw new CliError('agent pool mode fastest | helpers | here', Object.entries(POOL_MODES).map(([k, v]) => `${k}: ${v}`).join('\n'));
      await api('/api/server/pool', { method: 'PUT', body: { mode: args[0] } });
      out(`Routing: ${POOL_MODES[args[0]]}.`);
      return 0;
    }
    case 'notify': {
      if (!['on', 'off'].includes(args[0])) throw new CliError('agent pool notify on | off');
      await api('/api/server/pool', { method: 'PUT', body: { notify: args[0] === 'on' } });
      out(args[0] === 'on' ? 'A phone notification when a helper goes offline or comes back (when notifications are set up: Settings).' : 'No notifications about helpers.');
      return 0;
    }
    // Wake-on-LAN: a helper that sleeps
    case 'wake': {
      const w = await findHelper(args.join(' '));
      const r = await api(`/api/server/pool/workers/${encodeURIComponent(w.id)}/wake`, { method: 'POST', body: {} });
      out(`⏰ Wake-up sent to ${w.name} (${r.sent} packet(s)). It answers within a minute or two when its network card allows waking.`);
      return 0;
    }
    default:
      throw new CliError('agent pool [list] | key | on | off | pause NAME | resume NAME | places NAME N | remove NAME | add URL | measure [MODEL] | mode fastest|helpers|here | notify on|off | wake NAME');
  }
}

// …and this PC lending its power to another one.
async function joinCmd(args, opts) {
  await ensureRunning();
  if (!args[0]) throw new CliError('agent join KEY   (or: agent join URL CODE)', 'the key comes from the other PC: agent pool key, or Server › ⚡ Power there');
  const body = /^HQJ1\./i.test(args[0]) ? { key: args.join('') } : { url: args[0], code: args[1] || (typeof opts.code === 'string' ? opts.code : ''), fingerprint: typeof opts.fingerprint === 'string' ? opts.fingerprint : '' };
  const r = await api('/api/server/lend', { method: 'POST', body: { ...body, name: typeof opts.name === 'string' ? opts.name : '', slots: Number(opts.slots) || 0, allowPull: !opts['no-pull'] } });
  out(`⚡ This PC now lends its power to ${bold(r.mother || r.url)}.`);
  out(edim(`It runs that PC's agents' requests on its own AI${opts['no-pull'] ? '' : ', and downloads the team\'s model when it is missing'}. agent leave stops it.`));
  return 0;
}
const POOL_MODES = { fastest: 'the fastest PC first (this one or a helper)', helpers: 'helpers first, this PC only when they are all busy', here: 'this PC first, helpers only when it is full' };
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
async function lendCmd(sub, args = [], opts = {}) {
  await ensureRunning();
  // lending hours: agent lend hours 22:00-07:00 [--days mon,tue,…] | off
  if (sub === 'hours') {
    if (args[0] === 'off' || args[0] === 'always') {
      await api('/api/server/lend', { method: 'PATCH', body: { hours: { on: false } } });
      out('This PC lends its power at any hour.');
      return 0;
    }
    const m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(args[0] || '');
    if (!m) throw new CliError('agent lend hours FROM-TO [--days mon,tue,wed,thu,fri,sat,sun] | off', 'e.g. agent lend hours 22:00-07:00, or 09:00-17:00 --days sat,sun');
    const pad = (x) => x.padStart(5, '0');
    const days = typeof opts.days === 'string' ? opts.days.toLowerCase().split(/[\s,]+/).map((d) => DAY_NAMES.indexOf(d.slice(0, 3))).filter((d) => d >= 0) : undefined;
    const v = await api('/api/server/lend', { method: 'PATCH', body: { hours: { on: true, from: pad(m[1]), to: pad(m[2]), ...(days ? { days } : {}) } } });
    out(`This PC lends its power from ${v.hours.from} to ${v.hours.to} on ${v.hours.days.length === 7 ? 'every day' : v.hours.days.map((d) => DAY_NAMES[d]).join(', ')}${v.inHours ? ' (that is now)' : ' (not now)'}.`);
    return 0;
  }
  // its own work first: agent lend own-first on | off
  if (sub === 'own-first') {
    if (!['on', 'off'].includes(args[0])) throw new CliError('agent lend own-first on | off');
    await api('/api/server/lend', { method: 'PATCH', body: { ownFirst: args[0] === 'on' } });
    out(args[0] === 'on' ? 'This PC lends one place fewer for each one its own agents use.' : 'This PC lends all its places, whatever its own agents do.');
    return 0;
  }
  if (sub === 'pause' || sub === 'resume') {
    await api('/api/server/lend', { method: 'PATCH', body: { paused: sub === 'pause' } });
    out(sub === 'pause' ? 'This PC lends no power for now.' : 'This PC lends its power again.');
    return 0;
  }
  if (sub === 'leave' || sub === 'stop') return leaveCmd();
  const v = await api('/api/server/lend');
  if (!v.joined) {
    out(v.removed ? 'The other PC removed this one. A new join key joins again.' : 'This PC lends its power to no other PC. agent join KEY');
    return 0;
  }
  out(`⚡ Lending to ${bold(v.mother || v.url)}: ${v.paused ? 'paused' : v.connected ? 'connected' : `not connected${v.error ? ` (${words(v.error)})` : ''}`}`);
  out(`   ${v.slots} of ${v.offered ?? v.slots} place(s) lent now · ${v.done || 0} done · ${count(v.tokens || 0)} tokens written · downloads ${v.allowPull ? 'allowed' : 'not allowed'}${v.running?.length ? ` · ${v.running.length} running now` : ''}`);
  out(edim(`   own work first: ${v.ownFirst !== false ? 'yes' : 'no'} · hours: ${v.hours?.on ? `${v.hours.from}–${v.hours.to}${v.hours.days.length === 7 ? '' : ` (${v.hours.days.map((d) => DAY_NAMES[d]).join(', ')})`}` : 'any'}${v.note ? ` · ${words(v.note, { n: v.ownBusy || 0 })}` : ''}`));
  return 0;
}
async function leaveCmd() {
  await ensureRunning();
  await api('/api/server/lend', { method: 'DELETE' });
  out('This PC no longer lends its power.');
  return 0;
}

async function sessionsCmd(sub, args) {
  await ensureRunning();
  if (sub === 'end' || sub === 'signout') {
    const r = await api(`/api/server/sessions/${encodeURIComponent(args[0] || 'others')}`, { method: 'DELETE' });
    out(`${r.ended} signed out.`);
    return 0;
  }
  const l = await api('/api/server/sessions');
  if (!l.length) out('No signed-in devices.');
  else table(l.map((x) => [x.id, x.who, x.role, x.device, x.ip, ago(x.lastSeenAt)]), ['ID', 'WHO', 'ROLE', 'DEVICE', 'ADDRESS', 'SEEN']);
  return 0;
}

async function devicesCmd(sub, args) {
  await ensureRunning();
  if (sub === 'end' || sub === 'signout') {
    const r = await api(`/api/server/devices/${encodeURIComponent(args[0] || '')}`, { method: 'DELETE' });
    out(`${r.ended} signed out.`);
    return 0;
  }
  const l = await api('/api/server/devices');
  if (!l.length) out('No device has Agent HQ open.');
  else table(l.map((d) => [d.id, d.who, d.role, d.device, d.ip, d.secure ? '🔒' : '', ago(d.since)]), ['ID', 'WHO', 'ROLE', 'DEVICE', 'ADDRESS', '', 'SINCE']);
  return 0;
}

async function auditCmd(query, opts) {
  await ensureRunning();
  const l = await api(`/api/server/audit?limit=${Number(opts.limit) || 50}&q=${encodeURIComponent(query || '')}`);
  if (!l.length) out('Nothing.');
  for (const e of [...l].reverse()) out(`${dim(new Date(e.at).toLocaleString())}  ${/failed|locked/.test(e.event) ? ered(e.event) : bold(e.event)}  ${[e.who || e.name, e.ip, e.method && `${e.method} ${e.path} ${e.status || ''}`, e.detail].filter(Boolean).join(' · ')}`);
  return 0;
}

// agent service install: Agent HQ starts with the machine (systemd, launchd).
async function serviceCmd(sub) {
  if (REMOTE) {
    await ensureRunning();
    if (sub === 'install' || sub === 'remove') {
      const r = await api(`/api/server/service/${sub}`, { method: 'POST', body: {} });
      out(r.ok === false ? ered(`Couldn't: ${(r.steps || []).filter((x) => !x.ok).map((x) => `${x.step}: ${words(x.detail)}`).join('; ')}`) : `Done (${sub}).`);
      return r.ok === false ? 1 : 0;
    }
    const st = await api('/api/server/service');
    out(`${st.kind}: ${st.installed ? (st.active ? 'running' : 'installed') : 'not installed'}${st.file ? ` (${st.file})` : ''}`);
    return 0;
  }
  const { installService, removeService, serviceStatus } = await import('../server/service.js');
  const o = { root: ROOT, dataDir: DATA_DIR, port: PORT };
  if (sub === 'install') {
    // (the one running now stops: the service starts it on the same port)
    if (await running()) {
      info(edim('Stopping the Agent HQ that runs now, so the service can start it…'));
      await stopHq();
    }
    const r = await installService(o, { start: true });
    for (const st of r.steps) out(`${st.ok ? '✅' : '❌'} ${st.step}${st.detail ? `  ${dim(words(st.detail).split('\n')[0].slice(0, 120))}` : ''}`);
    if (r.ok) out(`Agent HQ starts with the machine now (${r.kind}). agent service remove takes it away.`);
    return r.ok ? 0 : 1;
  }
  if (sub === 'remove' || sub === 'uninstall') {
    const r = await removeService(o);
    out(r.ok === false ? 'Couldn\'t remove it all.' : 'The service is removed.');
    return r.ok === false ? 1 : 0;
  }
  const st = await serviceStatus(o);
  out(`${st.kind}${st.scope ? ` (${st.scope})` : ''}: ${st.installed ? (st.active ? 'running' : 'installed, not running') : 'not installed'}`);
  if (st.file) out(dim(st.file));
  if (st.linger === false && st.installed) out('It starts once you sign in: sudo loginctl enable-linger $USER to start at boot.');
  if (sub === 'show' && st.text) out(`\n${st.text}`);
  return 0;
}

// ---------- help ----------

const HELP = `Agent HQ on the command line: the local AI's models, our own AI and the team.

Usage:
  agent <command> [arguments]

Models:
  run MODEL [PROMPT]      talk to a model (it's downloaded first when it isn't here)
                          --verbose  how fast it answers   --system TEXT   --think / --nothink
                          --hidethinking   --keepalive 30m    (echo TEXT | agent run MODEL works too)
  run claude | gemini     talk to Claude or Gemini through Agent HQ (your key; a model after a colon:
                          agent run claude:claude-opus-5-5)
  pull MODEL|LINK|FILE    get any model:
                            qwen3:8b                             Ollama's library
                            hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M   Hugging Face (any GGUF model)
                            https://huggingface.co/...           its link (a file's link picks that size)
                            https://.../model.gguf               a .gguf file on the web
                            ./model.gguf                         a .gguf file on this PC   (--name NAME)
  search WORDS            find models for local AI on Hugging Face (--limit N)
  sizes USER/REPO         the sizes a Hugging Face model comes in, and which fit this PC
  list, ls                the models here
  ps                      the models in memory now
  show MODEL              what a model is
  stop MODEL              take a model out of memory
  rm MODEL...             delete models
  cp FROM TO              copy a model under another name
  create NAME -f FILE     make a model from a Modelfile (FROM, SYSTEM, PARAMETER, TEMPLATE, MESSAGE)
  use MODEL               make it the team's model

Our own AI (it learns on this PC, and becomes Brain 3: agent run ${OWN_MODEL}):
  own                     how far it is
  own learn [MINUTES]     learn now (up to 60 minutes)
  own budget MINUTES      how long a day it may learn: 0, 15, 60, 240 or 1440 (all day)
  own read URL|TOPIC      something for it to read
  own ask TEXT            a question for it
  own on | off
  own versions | save | export [FILE] | import FILE

The team:
  agents                  the agents and what they're doing
  task AGENT TEXT         give an agent a task (--wait: wait, and print the result;
                          --claude, --gemini or --local: who does it; --browser: in your Chrome
                          and accounts; --file PATH, more than once: files with it)
  chrome [start|stop]     🧭 the Chrome the team uses: connected, the tabs in use
  accounts                🔑 the sites you're signed in to there, and the API keys

Agent HQ:
  serve [--lan]           run Agent HQ here, in this window (Ctrl+C stops it)
  start [--lan] [--open]  start it in the background
  stop                    stop it
  status                  does it run, the local AI, the downloads
  logs [N]                the last lines it wrote
  open                    open it in the browser
  setup [MODEL]           set up the local AI (Ollama and a model that suits this PC)
  doctor [--fix]          check the local AI from end to end
  install [--remove]      put "agent" on this PC's PATH, to use it from any folder
  service install|remove|status   start Agent HQ with the machine (systemd, launchd)
  version

The server (admins; here or on another computer):
  top [--once]            the processor, memory, graphics cards, disks and AI, live
  server                  how other devices reach it: network, HTTPS, Tailscale, the service
  server open | close     open it to the other devices on the network, or only this PC
  server https on|off     encryption on a second port (--port 3443 --only --names a,b
                          --cert FILE --keyfile FILE for your own certificate)
  server allow [add|remove RANGE...|lan|tailscale|clear]   the addresses that may connect
  server remote-admin on|off   may admins on other devices run commands
  server gateway [on|off] the model API (/v1, /ollama): --parallel N --queue N --cors
  server lockouts [unlock ID]   addresses locked out after wrong passwords
  server checkup [--all]  🛡️ the security check-up: a score, what's open, how to fix it
  server checkup fix ID   mend one (https-on, https-only, allow-lan, remote-admin-off,
                          metrics-private, notify-logins, cors-off)
  server alerts [on|off|clear]   🚨 CPU, memory, heat, disks, helpers, password guessing
  server alerts limits --cpu N --mem N --disk N --temp N --minutes N --failures N
  server ca | renew | restart | notify on|off | metrics on|off
  user list | add NAME [--role R] | role NAME R | password NAME | disable | enable | remove
  user invite [--role R] [--days N] [--uses N] [--note T]   🔗 a link: they pick name + password
  user invites | uninvite ID
  key list | create NAME [--role api] [--models a,b] [--rpm N] [--daily TOKENS] [--days N]
  key revoke ID|NAME
  sessions [end ID|others]   devices signed in       devices [end ID]   open now
  audit [WORDS] [--limit N]  who signed in, what changed
  logs [ollama|audit] [N]

⚡ Power: other PCs run this one's agents too (more at once, and on the fastest PC):
  pool                    this PC and its helper PCs: state, places, speed, work done
  pool key                a join key for another PC (works 30 minutes)
  pool on | off           helpers may join and work, or not
  pool pause | resume NAME    pool places NAME N    pool remove NAME
  pool add URL            an Ollama on another PC by its address (--name N --slots N)
  pool measure [MODEL]    the speed test: one short answer on every PC, timed
  pool mode MODE          fastest (default) | helpers (helpers first) | here (this PC first)
  pool notify on | off    a phone notification when a helper goes or comes back
  pool wake NAME          wake a sleeping helper (Wake-on-LAN, same network)
  join KEY                lend this PC's power to another one (--slots N --no-pull --name N)
  lend [pause|resume]     how lending goes          leave   stop lending
  lend hours 22:00-07:00  lend only then (--days mon,tue,… ; lend hours off: any time)
  lend own-first on|off   lend one place fewer for each one this PC's own agents use

Another computer's Agent HQ:
  login URL               sign in there (name and password, or --key KEY); its own
                          certificate is trusted once you check its fingerprint
  logout [NAME]           sign out (its key is revoked there)
  remote [list]           the servers signed in to (* the one commands go to)
  remote use NAME|local   send the commands there, or to this PC again
  --remote NAME|URL       one command to another server (AGENT_HQ_URL and AGENT_HQ_KEY too)
  Models, run, own, agents, task, status and the server commands all work there:
  agent run MODEL talks to that computer's AI through its model API.

Agent HQ runs at ${url()} (PORT=3001 agent ... for another port).`;

// ---------- main ----------

// --remote NAME|URL anywhere on the line: which Agent HQ (taken out of it).
export function remoteFlag(argv) {
  const list = [...argv];
  for (let i = 0; i < list.length; i++) {
    const m = /^--remote(?:=(.*))?$/.exec(list[i]);
    if (!m) continue;
    const value = m[1] ?? list[i + 1] ?? '';
    list.splice(i, m[1] === undefined ? 2 : 1);
    return { argv: list, flag: value };
  }
  return { argv: list, flag: '' };
}
// (commands about this computer itself, or about the servers list)
const NO_TARGET = new Set(['login', 'logout', 'remote', 'remotes', 'serve', 'start', 'install', 'uninstall', 'help', '--help', '-h', 'service']);
export function targetFor(argv) {
  const { argv: list, flag } = remoteFlag(argv);
  const cmd = String(list[0] || 'help').toLowerCase();
  if (NO_TARGET.has(cmd) && !(cmd === 'service' && flag)) return null;
  return pickTarget(flag);
}

export async function main(argv = process.argv.slice(2)) {
  const target = targetFor(argv);
  REMOTE = target;
  BASE = target ? target.url : `http://127.0.0.1:${PORT}`;
  const [cmd = 'help', ...rest] = remoteFlag(argv).argv;
  const { words: args, opts } = parseArgs(rest);
  const here = (what) => {
    if (REMOTE) throw new CliError(`${what} works on this computer only, and agent commands go to ${REMOTE.name} now.`, `agent --remote local ${cmd}   (or: agent remote use local)`);
  };
  switch (cmd.toLowerCase()) {
    case 'run':
    case 'chat':
      return run(args[0], args.slice(1).join(' ').trim(), opts);
    case 'pull':
    case 'get':
    case 'add':
      if (!args.length) throw new CliError('Which model? agent pull MODEL|LINK|FILE');
      for (const ref of args) await pull(ref, { name: typeof opts.name === 'string' ? opts.name : '' });
      return 0;
    case 'search':
      return search(args.join(' ').trim(), opts);
    case 'sizes':
    case 'files':
    case 'quants':
      return sizes(args[0]);
    case 'list':
    case 'ls':
      return list();
    case 'ps':
      return ps();
    case 'show':
      return show(args[0]);
    case 'rm':
    case 'remove':
    case 'delete':
      return remove(args);
    case 'cp':
    case 'copy':
      return copy(args[0], args[1]);
    case 'create':
      return create(args[0], opts);
    case 'use':
      return use(args[0]);
    case 'stop':
      if (args[0]) return unload(args[0]);
      here('Stopping Agent HQ');
      return stopHq();
    case 'own':
    case 'brain3':
      return own(args[0], args.slice(1), opts);
    case 'train':
    case 'learn':
      return own('learn', args, opts);
    case 'agents':
      return agents();
    case 'task':
      return task(args[0], args.slice(1).join(' ').trim(), opts);
    case 'chrome':
    case 'browser':
      return chrome(args[0]);
    case 'accounts':
      return accountsList();
    case 'serve':
      return serve(opts);
    case 'start': {
      const code = await startHq({ open: Boolean(opts.open), lan: Boolean(opts.lan), owner: 0 });
      if (!code) out('agent stop stops it.');
      return code;
    }
    case 'status':
      return status();
    case 'logs':
    case 'log': {
      const which = ['ollama', 'audit'].includes(args[0]) ? args.shift() : typeof opts.file === 'string' ? opts.file : 'app';
      const n = Number(args[0]) || 40;
      if (REMOTE || which !== 'app') {
        await ensureRunning();
        const l = await api(`/api/server/logs?file=${which}&lines=${n}`);
        out(l.lines.join('\n') || 'Nothing written yet.');
        return 0;
      }
      out(logTail(n) || 'Nothing written yet.');
      return 0;
    }
    case 'open':
      if (REMOTE) {
        openBrowser(BASE);
        out(`Opening ${BASE}`);
        return 0;
      }
      if (!(await running())) await ensureRunning();
      openBrowser(url());
      out(`Opening ${url()}`);
      return 0;
    case 'setup':
      return setup(args[0] || '');
    case 'doctor':
    case 'check':
      here('agent doctor');
      return doctor(opts);
    case 'login':
      return login(args[0], opts);
    case 'logout':
      return logout(args[0]);
    case 'remote':
    case 'remotes':
      return remotes(args[0], args.slice(1), opts);
    case 'top':
      return top(opts);
    case 'server':
      return serverCmd(args[0], args.slice(1), opts);
    case 'user':
    case 'users':
      return userCmd(args[0], args.slice(1), opts);
    case 'key':
    case 'keys':
      return keyCmd(args[0], args.slice(1), opts);
    case 'pool':
    case 'power':
      return poolCmd(args[0], args.slice(1), opts);
    case 'join':
      return joinCmd(args, opts);
    case 'leave':
      return leaveCmd();
    case 'lend':
      return lendCmd(args[0], args.slice(1), opts);
    case 'sessions':
      return sessionsCmd(args[0], args.slice(1));
    case 'devices':
      return devicesCmd(args[0], args.slice(1));
    case 'audit':
      return auditCmd(args.join(' '), opts);
    case 'service':
      if (remoteFlag(argv).flag) {
        REMOTE = pickTarget(remoteFlag(argv).flag);
        BASE = REMOTE ? REMOTE.url : BASE;
      }
      return serviceCmd(args[0] || 'status');
    case 'install':
      return installCli(opts);
    case 'uninstall':
      return installCli({ ...opts, remove: true });
    case 'version':
    case '--version':
    case '-v':
      return version();
    case 'help':
    case '--help':
    case '-h':
      out(HELP);
      return 0;
    default:
      throw new CliError(`Unknown command: ${cmd}`, 'agent help lists them');
  }
}

// A server with a certificate it made itself: node takes extra authorities
// only when it starts, so the command starts again with it.
async function withServerCa() {
  if (process.env.AGENT_HQ_CA_SET) return null;
  let t = null;
  try {
    t = targetFor(process.argv.slice(2));
  } catch {
    return null;
  }
  if (!t?.ca || !fs.existsSync(t.ca)) return null;
  let file = t.ca;
  const before = process.env.NODE_EXTRA_CA_CERTS;
  if (before && path.resolve(before) !== path.resolve(t.ca) && fs.existsSync(before)) {
    file = path.join(CONFIG_DIR, `bundle-${path.basename(t.ca)}`);
    fs.writeFileSync(file, `${fs.readFileSync(before, 'utf8')}\n${fs.readFileSync(t.ca, 'utf8')}`);
  }
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, NODE_EXTRA_CA_CERTS: file, AGENT_HQ_CA_SET: '1' } });
  process.on('SIGINT', () => {}); // (the command gets it, and stops what it does)
  return new Promise((resolve) => child.on('exit', (code, signal) => resolve(code ?? (signal ? 130 : 1))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // (piped into head, less…: done when it stops reading)
  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0);
  });
  try {
    const again = await withServerCa();
    process.exitCode = again ?? (await main());
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    info(ered(`Error: ${err.message}`));
    if (err.detail) info(edim(`       ${err.detail}`));
    process.exitCode = err.code || 1;
  }
}
