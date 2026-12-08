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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, PORT, ROOT, logTail, openBrowser, running, start as startHq, stop as stopHq, token, url } from './launch.js';
import { say } from './hq.js';
import { hfModelFiles, resolveModelRef, searchHf } from '../server/anymodel.js';

const BASE = `http://127.0.0.1:${PORT}`;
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
const TAKES_VALUE = new Set(['system', 'name', 'file', 'f', 'keepalive', 'limit', 'dir', 'version', 'from']);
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
    opts[key] = value === undefined ? true : value;
  }
  return { words: positional, opts };
}

// ---------- Agent HQ ----------

async function api(pathname, { method = 'GET', body, raw, timeout = 120_000 } = {}) {
  let res;
  try {
    res = await fetch(BASE + pathname, {
      method,
      headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Access-Token': token() },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
      duplex: raw ? 'half' : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new CliError(`Agent HQ didn't answer at ${BASE}.`, err?.cause?.code || err?.message || '');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new CliError(words(data?.error) || `HTTP ${res.status}`, data?.detail || '');
  return data;
}

// Agent HQ running (started in the background when it isn't).
async function ensureRunning() {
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

const UP = new Set(['needsKey', 'noModel', 'modelMissing', 'loading', 'loadFailed', 'ready']);
// The local AI (Ollama) up: { url, kind, phase, model, ... } (the host's state).
async function localAi({ quiet = false } = {}) {
  await ensureRunning();
  let told = false;
  for (let i = 0; i < 180; i++) {
    const h = (await api('/api/state')).host || {};
    if (UP.has(h.phase)) return h;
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
  const ready = fetch(`${BASE}/api/events`, { headers: { 'X-Access-Token': token() }, signal: ctrl.signal });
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
  await localAi();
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
      headers: { 'Content-Type': 'application/json' },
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
  // the OpenAI way: our own AI at Agent HQ's /own/v1, or another local AI app
  const own = backend.kind === 'own';
  const res = await fetch(own ? `${BASE}/own/v1/chat/completions` : `${backend.base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(own ? { 'X-Access-Token': token() } : {}) },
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

async function ps() {
  await localAi({ quiet: true });
  const loaded = await api('/api/local/loaded');
  if (!loaded.length) {
    out('No model is in memory now.');
    return 0;
  }
  table(loaded.map((m) => [
    m.id,
    `${m.sizeGB} GB`,
    m.gpuPct >= 99 ? '100% GPU' : m.gpuPct <= 0 ? '100% CPU' : `${100 - m.gpuPct}%/${m.gpuPct}% CPU/GPU`,
    m.ctx ? m.ctx.toLocaleString('en-US') : '',
    m.until ? (m.until - Date.now() > 365 * 86400_000 ? 'Forever' : `${duration(Math.max(0, m.until - Date.now()))} from now`) : '',
  ]), ['NAME', 'SIZE', 'PROCESSOR', 'CONTEXT', 'UNTIL']);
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
    const res = await fetch(`${h.url}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.id }) }).catch(() => null);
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
  const res = await fetch(`${h.url}/api/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: from, destination: to }) });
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
    const res = await fetch(`${h.url}/api/create`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, from, ...extras, stream: false }) });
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
    if (tmp) await fetch(`${h.url}/api/delete`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: tmp }) }).catch(() => {});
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
      const res = await fetch(`${BASE}/api/own/export${opts.version ? `?version=${encodeURIComponent(opts.version)}` : ''}`, { headers: { 'X-Access-Token': token() } });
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
  table(st.agents.map((a) => [`${a.emoji || ''} ${a.name}`.trim(), a.id, a.role || a.title || '', a.live?.status || 'idle', String(a.live?.activity || '').slice(0, 60)]), ['AGENT', 'ID', 'ROLE', 'NOW', '']);
  return 0;
}

async function task(who, text, opts) {
  if (!who || !text) throw new CliError('agent task AGENT "what to do" [--wait]');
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
  const t = await api(`/api/agents/${agent.id}/tasks`, { method: 'POST', body: { prompt: text } });
  id = t.id;
  info(`📝 Given to ${bold(agent.name)} (task ${id}).`);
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

// ---------- Agent HQ itself ----------

async function status() {
  const now = await running();
  if (!now) {
    out('Agent HQ is not running (agent start starts it).');
    return 3;
  }
  const st = await api('/api/state');
  const h = st.host || {};
  const working = (st.agents || []).filter((a) => a.live?.status && a.live.status !== 'idle').length;
  out(`Agent HQ   ${url()}${now.lan ? ' (open to the other devices on the network)' : ''} · version ${VERSION}`);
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
  if (await running()) {
    const h = (await api('/api/state').catch(() => ({}))).host || {};
    if (h.kind === 'ollama') {
      const v = await fetch(`${h.url}/api/version`).then((r) => r.json()).catch(() => null);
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
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, `#!/bin/sh\n# ${SHIM_MARK} (agent help). agent install --remove takes it away.\nexec ${q(process.execPath)} ${q(path.join(ROOT, 'scripts', 'agent.js'))} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(target, 0o755);
  out(`agent is on the PATH: ${target}`);
  const onPath = (process.env.PATH || '').split(path.delimiter).some((p) => path.resolve(p || '.') === dir);
  if (!onPath) out(`(${dir} isn't on your PATH yet: add this line to ~/.profile or ~/.zshrc, then open a new terminal:\n   export PATH="${dir}:$PATH")`);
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
  task AGENT TEXT         give an agent a task (--wait: wait, and print the result)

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
  version

Agent HQ runs at ${url()} (PORT=3001 agent ... for another port).`;

// ---------- main ----------

export async function main(argv = process.argv.slice(2)) {
  const [cmd = 'help', ...rest] = argv;
  const { words: args, opts } = parseArgs(rest);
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
    case 'log':
      out(logTail(Number(args[0]) || 40) || 'Nothing written yet.');
      return 0;
    case 'open':
      if (!(await running())) await ensureRunning();
      openBrowser(url());
      out(`Opening ${url()}`);
      return 0;
    case 'setup':
      return setup(args[0] || '');
    case 'doctor':
    case 'check':
      return doctor(opts);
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    info(ered(`Error: ${err.message}`));
    if (err.detail) info(edim(`       ${err.detail}`));
    process.exitCode = err.code || 1;
  }
}
