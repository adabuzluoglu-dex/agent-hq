import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_TYPES, localTypeUrl, typesAt } from '../public/js/localtypes.js';

// AI that runs on this PC: Ollama (recommended), or any local server that
// speaks the OpenAI protocol (LM Studio, llama.cpp, Jan). Nothing leaves the
// computer and nothing is paid per task. This module finds the local AI,
// lists, downloads, loads and removes models, starts and stops Ollama, and
// installs it on Windows. host.js keeps it running for the team.

export const DEFAULT_LOCAL_URL = 'http://127.0.0.1:11434';

// Where local AI apps listen out of the box (localtypes.js), one entry per
// address: "llama.cpp / LocalAI / llamafile" share port 8080.
const KNOWN = [...new Set(LOCAL_TYPES.map(localTypeUrl).filter(Boolean))].map((url) => ({ url, app: typesAt(url).map((x) => x.name).join(' / ') }));

// Models that work well as agents (they need tool use), the weakest first.
// size: download in GB; ram: memory the PC should have for it.
// moe: a "mixture of experts": only a small part of it works on each word,
// so it runs fast on a processor alone, given the memory to hold all of it
// (a server without a graphics card). big: shown only where it fits.
export const RECOMMENDED = [
  { id: 'qwen3:4b', size: 2.5, ram: 8 },
  { id: 'bonsai-2:9b', size: 3.2, ram: 8, vision: true },
  { id: 'qwen3:8b', size: 5.2, ram: 16 },
  { id: 'ornith-1.5:9b', size: 6.6, ram: 16, vision: true },
  { id: 'gemma4:12b', size: 8.0, ram: 16, vision: true },
  { id: 'qwen3:30b', size: 19, ram: 32, moe: true },
  { id: 'qwen3.8:27b', size: 18, ram: 32, vision: true },
  { id: 'gpt-oss:120b', size: 65, ram: 96, moe: true, big: true },
];

// How strong a model is in the recommended list (higher is stronger), or -1.
export function strength(model) {
  const id = String(model || '').replace(/:latest$/, '');
  return RECOMMENDED.findIndex((m) => m.id === id);
}

// The model to use with this much memory: the suggested one, or the one of
// the same size that also reads images, if asked.
export function bestModelFor(ramGB = os.totalmem() / 1024 ** 3, { vision = false } = {}) {
  const pick = suggestedModel(ramGB);
  if (!vision || RECOMMENDED.find((m) => m.id === pick)?.vision) return pick;
  return { 'qwen3:4b': 'bonsai-2:9b', 'qwen3:8b': 'ornith-1.5:9b' }[pick] || pick;
}

// The model for this PC: by its memory, and by its graphics card.
//   gpu: { any, vramGB, shared } (noteGpus), or null while the cards aren't known
// Without a graphics card that helps (none, or one with only a little memory
// of its own) the processor runs the model, and bigger ones write a word or
// two a second there: the small one keeps the team moving, unless there's
// memory for a mixture of experts, which runs about as fast as a small one
// (a server: 48 GB and more, and over 120 GB the biggest). With a card, the
// strongest one only where it fits in the card's own memory (Apple chips
// share the computer's).
let knownGpu = null;
export function noteGpus(list = []) {
  if (!list) return (knownGpu = null);
  const own = list.filter((g) => !g.shared).map((g) => g.vramGB || 0);
  const shared = list.some((g) => g.shared);
  knownGpu = { any: shared || own.some((v) => v >= 3.5), vramGB: Math.max(0, ...own), shared };
  return knownGpu;
}
export function suggestedModel(ramGB = os.totalmem() / 1024 ** 3, gpu = knownGpu) {
  if (ramGB < 12) return 'qwen3:4b';
  if (gpu && !gpu.any) return ramGB >= 120 ? 'gpt-oss:120b' : ramGB >= 48 ? 'qwen3:30b' : 'qwen3:4b';
  if (ramGB < 28) return 'qwen3:8b';
  if (gpu && !gpu.shared && gpu.vramGB < 20) return 'qwen3:8b';
  return 'qwen3.8:27b';
}

export const localBase = (url) => String(url || DEFAULT_LOCAL_URL).trim().replace(/\/+$/, '').replace(/\/v1$/, '');

async function getJson(url, { method = 'GET', body, timeout = 4000, signal, apiKey = '' } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal || AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(text.slice(0, 500) || `HTTP ${res.status}`), { status: res.status });
  return JSON.parse(text);
}

// What's listening at `url`: { kind: 'ollama' | 'openai', url, version } or null.
// apiKey: for servers started with one (vLLM, LocalAI…). A server that
// answers but wants a (different) key comes back as { …, needsKey: true }.
export async function detect(url, { apiKey = '' } = {}) {
  const base = localBase(url);
  try {
    const v = await getJson(`${base}/api/version`, { timeout: 2500, apiKey });
    if (v?.version) return { kind: 'ollama', url: base, version: v.version };
  } catch {
    // not Ollama
  }
  try {
    const m = await getJson(`${base}/v1/models`, { timeout: 2500, apiKey });
    if (Array.isArray(m?.data)) return { kind: 'openai', url: base, version: '' };
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { kind: 'openai', url: base, version: '', needsKey: true };
  }
  return null;
}

const kinds = new Map(); // base -> { kind, at }
export async function kindOf(url, { fresh = false, apiKey = '' } = {}) {
  const base = localBase(url);
  const known = kinds.get(base);
  if (!fresh && known && Date.now() - known.at < 60_000) return known.kind;
  const found = await detect(base, { apiKey });
  if (found) kinds.set(base, { kind: found.kind, at: Date.now() });
  else kinds.delete(base);
  return found?.kind || null;
}

// The models installed in the local AI: [{ id, size (bytes), params }].
export async function listModels(url, kind, { apiKey = '' } = {}) {
  const base = localBase(url);
  if (kind === 'ollama') {
    const { models = [] } = await getJson(`${base}/api/tags`, { apiKey });
    return models.map((m) => ({ id: m.name, size: m.size || 0, params: m.details?.parameter_size || '', digest: m.digest || '' }));
  }
  const { data = [] } = await getJson(`${base}/v1/models`, { apiKey });
  return data.map((m) => ({ id: m.id, size: 0, params: '' }));
}

// Installed under this name? Ollama stores "qwen3" as "qwen3:latest".
export function hasModel(models, id) {
  return models.some((m) => m.id === id || m.id === `${id}:latest`);
}

// What an Ollama model is and can do (from /api/show), cached:
//   capabilities: ['completion', 'tools', 'vision', 'thinking', …] or null when unknown
//   contextLength: the most text (tokens) it was made to read at once, or 0
//   family, params ("8.2B"), quantization ("Q4_K_M")
// Other servers and older Ollama: everything unknown.
const infos = new Map();
export async function modelInfo(url, model) {
  const key = `${localBase(url)} ${model}`;
  if (infos.has(key)) return infos.get(key);
  let info = { capabilities: null, contextLength: 0, family: '', params: '', quantization: '' };
  try {
    const show = await getJson(`${localBase(url)}/api/show`, { method: 'POST', body: { model }, timeout: 10_000 });
    const meta = show.model_info || {};
    const ctxKey = Object.keys(meta).find((k) => k.endsWith('.context_length'));
    info = {
      capabilities: Array.isArray(show.capabilities) ? show.capabilities : null,
      contextLength: Number(ctxKey && meta[ctxKey]) || 0,
      family: show.details?.family || meta['general.architecture'] || '',
      params: show.details?.parameter_size || '',
      quantization: show.details?.quantization_level || '',
    };
  } catch {
    // unknown: the model may not be installed yet, or this isn't Ollama
    return info;
  }
  infos.set(key, info);
  return info;
}
// How a model is loaded, for every request to it: how much text it reads at
// once (the setting, or less when the speed tuning found that faster on this
// PC, and never more than the model was made for), the processor threads
// the tuning chose, and how many tokens of a prompt it reads in one go when
// the user switched that on. One answer for everyone, so Ollama loads the
// model once (a request with other loading options loads it again).
//   context  the "text read at once" setting
//   speed    the model's speed profile (speed.js), or null
//   batch    num_batch for every request, or 0 to leave it to the engine (config.loadSettings)
export async function runOptions(url, model, { context = 16384, speed = null, batch = 0 } = {}) {
  const info = await modelInfo(url, model);
  let ctx = Math.max(2048, Number(context) || 16384);
  if (speed?.ctx && speed.ctx < ctx) ctx = speed.ctx;
  if (info.contextLength) ctx = Math.min(ctx, info.contextLength);
  return { num_ctx: ctx, ...(speed?.threads ? { num_thread: speed.threads } : {}), ...(BATCH_SIZES.includes(Number(batch)) ? { num_batch: Number(batch) } : {}) };
}

// The sizes the user can pick for num_batch (Settings › how the local AI runs).
export const BATCH_SIZES = [256, 512, 1024, 2048];
export const cleanBatch = (n) => (BATCH_SIZES.includes(Number(n)) ? Number(n) : 512);

// Whether one request to a local model thinks first: true, false, or
// undefined (the request goes without "think"). The user's choice (effort:
// the agent's own, else the team's; config.resolveBrain) is stronger than
// anything the model or an exam says:
//   low     never: "think": false on every request, whether the model can think or not
//   medium  at every step, when the model can think (one that can't is asked without it)
//   auto    to plan at the start of a task (plan), then work; the exam's finding
//           for this model (helps: 'yes' = at every step, 'worse' = never) decides the rest
//   off     this step is asked without thinking (a model that got stuck thinking or looping)
export function thinkFor({ effort = 'auto', capabilities = null, plan = false, helps = '', off = false } = {}) {
  if (effort === 'low') return false;
  if (!Array.isArray(capabilities) || !capabilities.includes('thinking')) return undefined;
  if (off) return false;
  if (effort === 'medium') return true;
  if (helps === 'yes') return true;
  if (helps === 'worse') return false;
  return Boolean(plan);
}
// An Ollama that says it doesn't know "think" (an old one), or that this model can't.
export const thinkRefused = (text) => /think/i.test(String(text || '')) && !isMemoryError(text);

export async function capabilities(url, model) {
  return (await modelInfo(url, model)).capabilities;
}
// After a model is downloaded again (upgrade), its details may have changed.
export function forgetModelInfo(url, model) {
  infos.delete(`${localBase(url)} ${model}`);
}

// The models Ollama holds in memory right now: [{ id, sizeGB, vramGB, until }].
export async function loadedModels(url) {
  try {
    const { models = [] } = await getJson(`${localBase(url)}/api/ps`, { timeout: 3000 });
    return models.map((m) => ({
      id: m.name || m.model,
      sizeGB: Math.round(((m.size || 0) / 1024 ** 3) * 10) / 10,
      vramGB: Math.round(((m.size_vram || 0) / 1024 ** 3) * 10) / 10,
      gpuPct: m.size ? Math.round(((m.size_vram || 0) / m.size) * 100) : 0,
      ctx: Number(m.context_length) || 0, // the context it's loaded with (newer Ollama says)
      until: Date.parse(m.expires_at) || 0,
    }));
  } catch {
    return [];
  }
}

// How long a model stays in memory after its last answer: Ollama's
// keep_alive for the setting ('5m', '30m', '2h', or 'forever').
export const KEEP_ALIVE = ['5m', '30m', '2h', 'forever'];
export const keepAliveValue = (setting) => (setting === 'forever' ? -1 : KEEP_ALIVE.includes(setting) ? setting : '30m');

// Loads a model into memory ahead of its first task (Ollama), so the first
// answer doesn't wait for it: { ok, ms, error }. A model that doesn't fit
// in this PC's memory fails here, with Ollama's reason.
// options: how it's loaded (runOptions): the same as every request that follows,
// or Ollama loads it twice (and a model with a huge context of its own, like
// gemma4's 256K, doesn't fit in memory at all without one).
export async function warmUp(url, model, keepAlive = '30m', { signal, options = null } = {}) {
  const started = Date.now();
  try {
    const timeout = AbortSignal.timeout(300_000);
    await getJson(`${localBase(url)}/api/generate`, { method: 'POST', body: { model, keep_alive: keepAliveValue(keepAlive), ...(options ? { options } : {}) }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    return { ok: true, ms: Date.now() - started, error: '' };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: ollamaMessage(err) };
  }
}

// Takes a model out of memory now (it loads again when it's next needed).
export async function unloadModel(url, model) {
  try {
    await getJson(`${localBase(url)}/api/generate`, { method: 'POST', body: { model, keep_alive: 0 }, timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

// Removes a downloaded model from this PC (Ollama).
export async function deleteModel(url, model) {
  const res = await fetch(`${localBase(url)}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(ollamaMessage(new Error(await res.text())) || `HTTP ${res.status}`);
  forgetModelInfo(url, model);
}

// The text of an Ollama error: {"error":"..."} or the message as it is.
export function ollamaMessage(err) {
  const raw = String(err?.message || err || '');
  try {
    return String(JSON.parse(raw).error || raw).slice(0, 400);
  } catch {
    return raw.slice(0, 400);
  }
}
// Ollama says a model needs more memory than this PC has free.
export const isMemoryError = (text) => /requires more system memory|not enough memory|out of memory|insufficient memory|cudamalloc failed|failed to allocate/i.test(String(text || ''));

// A short, fixed test of a local model: how fast it loads and writes, and
// whether it can call a tool. { ok, loadMs, promptTps, tps, tools, error }
export async function benchModel(url, model, { signal, options = {} } = {}) {
  const base = localBase(url);
  const timeout = AbortSignal.timeout(180_000);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const caps = await capabilities(base, model);
    // (a speed test: never with thinking; an old Ollama that doesn't know "think" is asked without it)
    let noThink = { think: false };
    const chat = async (body) => {
      try {
        return await getJson(`${base}/api/chat`, { method: 'POST', signal: sig, body: { ...body, ...noThink } });
      } catch (err) {
        if (!('think' in noThink) || err.status !== 400 || !thinkRefused(err.message)) throw err;
        noThink = {};
        return getJson(`${base}/api/chat`, { method: 'POST', signal: sig, body });
      }
    };
    const gen = await chat({
      model,
      stream: false,
      keep_alive: '30m',
      options: { ...options, num_predict: 160, temperature: 0.2 },
      messages: [{ role: 'user', content: 'Write five short, practical tips for selling a printable planner online. One line each.' }],
    });
    const sec = (ns) => (Number(ns) || 0) / 1e9;
    const tps = gen.eval_count && sec(gen.eval_duration) ? gen.eval_count / sec(gen.eval_duration) : 0;
    const promptTps = gen.prompt_eval_count && sec(gen.prompt_eval_duration) ? gen.prompt_eval_count / sec(gen.prompt_eval_duration) : 0;
    // can it call a tool? (an agent needs that to search, save files and work with teammates)
    let tools = caps && !caps.includes('tools') ? false : null;
    if (tools === null) {
      try {
        const call = await chat({
          model,
          stream: false,
          keep_alive: '30m',
          options: { ...options, num_predict: 200, temperature: 0 },
          tools: [{ type: 'function', function: { name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }],
          messages: [{ role: 'user', content: 'Use the web_search tool to look up the current price of gold.' }],
        });
        tools = Boolean(call.message?.tool_calls?.length) || /"name"\s*:\s*"web_search"|<tool_call>/.test(call.message?.content || '');
      } catch (err) {
        tools = /does not support tools/i.test(err.message) ? false : null;
      }
    }
    return { ok: true, loadMs: Math.round((Number(gen.load_duration) || 0) / 1e6), promptTps: Math.round(promptTps), tps: Math.round(tps * 10) / 10, tools, at: Date.now() };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? 'slow' : String(err.message || err).slice(0, 200), at: Date.now() };
  }
}

export function ollamaBinary() {
  const win = process.platform === 'win32';
  const names = win ? ['ollama.exe'] : ['ollama'];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (win) {
    // the installer's own folder (for this user), and an install for all users
    dirs.push(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama'));
    dirs.push(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama'));
  }
  else if (process.platform === 'darwin') dirs.push('/Applications/Ollama.app/Contents/Resources', path.join(os.homedir(), 'Applications', 'Ollama.app', 'Contents', 'Resources'), '/opt/homebrew/bin', '/usr/local/bin');
  else dirs.push('/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local', 'bin'));
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        // not here
      }
    }
  }
  return null;
}

export const isLocalHost = (base) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(localBase(base));

// The port an address listens on ("http://127.0.0.1:11434" -> 11434).
export function portOf(base) {
  try {
    const u = new URL(localBase(base));
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch {
    return 0;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The Ollama server Agent HQ started itself: { pid, url, at, sig }, or null
// when it isn't running, or another program started it (the Ollama app, a
// service) and it couldn't be taken over. sig: the settings it was started
// with (engineSignature), so a change of them is known to need a restart.
let own = null;
export const ownEngine = () => own;
let startError = ''; // why the last start didn't work, in Ollama's words
export const lastStartError = () => startError;

// The last lines Ollama wrote while starting (its log in the data folder).
function logTail(file, bytes = 3000) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.slice(-bytes).split(/\r?\n/).filter(Boolean).slice(-8).join('\n');
  } catch {
    return '';
  }
}

// A program's output, as text ('' when it can't run or takes too long).
function run(cmd, args, timeoutMs = 8000, { env } = {}) {
  return new Promise((resolve) => {
    let text = '';
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, cwd: os.homedir(), stdio: ['ignore', 'pipe', 'ignore'], ...(env ? { env } : {}) });
    } catch {
      return resolve('');
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // gone already
      }
      resolve(text);
    }, timeoutMs);
    child.stdout.on('data', (d) => (text += d.toString('utf8')));
    child.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
}

// Windows PowerShell, its output in UTF-8 (a user name or a folder with "ğ" in it comes through whole).
function powershell(script, timeoutMs = 12_000) {
  const encoded = Buffer.from(`[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], timeoutMs, { env: windowsPowerShellEnv() });
}

// What Ollama is started with: agents at once, flash attention, and the
// memory type of the text a model reads (only with flash attention). Two
// starts with the same signature run the same way.
export function engineSignature({ parallel = 0, flash = true, kvCache = '' } = {}) {
  return `p${Number(parallel) || 0} f${flash === false ? 0 : 1} kv${flash !== false && kvCache ? kvCache : '-'}`;
}

// The OLLAMA_* settings the user made for their account and this computer
// (Windows keeps them apart from any program): the Ollama app started at
// sign-in has them, also when Agent HQ was opened before they were made.
// Read once; the user's own over the computer's.
let savedEnv = null;
export async function userOllamaEnv() {
  if (savedEnv) return savedEnv;
  const out = {};
  if (process.platform === 'win32') {
    const text = await powershell("foreach ($t in 'Machine', 'User') { $v = [Environment]::GetEnvironmentVariables($t); foreach ($k in $v.Keys) { if ($k -like 'OLLAMA_*') { Write-Output ($t + \"`t\" + $k + \"`t\" + $v[$k]) } } }");
    for (const line of text.split(/\r?\n/)) {
      const [, name, value] = line.split('\t');
      if (name && value !== undefined) out[name.trim().toUpperCase()] = value.trim();
    }
  }
  savedEnv = out;
  return out;
}

// Did the user set this Ollama setting themselves (for Agent HQ or for their
// account)? Then Agent HQ doesn't change it, and doesn't measure it either.
export async function userSetsEngine(name) {
  if (process.env[name]) return true;
  return Boolean((await userOllamaEnv().catch(() => ({})))[name]);
}

// Does the user's own OLLAMA_HOST serve this address? (0.0.0.0:11434 serves
// 127.0.0.1:11434, and the other devices on the network too: it stays.)
export function hostFits(value, base) {
  const v = String(value || '').trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
  const m = v.match(/^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/);
  if (!v || !m) return false;
  const host = m[1].replace(/^\[|\]$/g, '').toLowerCase();
  let here = '';
  try {
    here = new URL(localBase(base)).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return false;
  }
  return (Number(m[2]) || 11434) === portOf(base) && ['', '0.0.0.0', '::', '127.0.0.1', '::1', 'localhost', here].includes(host);
}

// The environment Ollama is started with. What the user set stays (Agent HQ's
// own environment first, then the account's): where the models are kept,
// the address when it serves this one, and the settings below. Agent HQ adds
// only what isn't set. Flash attention is set either way ('0' or '1'): an
// Ollama left to itself turns it on for some models and not for others.
export async function engineEnv(base, { parallel = 0, flash = true, kvCache = '' } = {}) {
  const saved = await userOllamaEnv().catch(() => ({}));
  const env = { ...process.env };
  for (const [k, v] of Object.entries(saved)) if (!env[k]) env[k] = v;
  env.OLLAMA_HOST = hostFits(env.OLLAMA_HOST, base) ? env.OLLAMA_HOST : new URL(base).host;
  if (parallel > 0 && !env.OLLAMA_NUM_PARALLEL) env.OLLAMA_NUM_PARALLEL = String(parallel);
  // less memory for the text a model reads, so more of the model fits on the graphics card
  if (!env.OLLAMA_FLASH_ATTENTION) env.OLLAMA_FLASH_ATTENTION = flash === false ? '0' : '1';
  if (flash !== false && kvCache && !env.OLLAMA_KV_CACHE_TYPE) env.OLLAMA_KV_CACHE_TYPE = kvCache;
  return env;
}

// The process that listens on a port of this PC, or 0 (none, or it can't be found out).
export async function listenerPid(port) {
  port = Number(port);
  if (!port) return 0;
  if (process.platform === 'win32') {
    // (read by its columns, not its words: Windows writes "LISTENING" in its own language)
    const text = (await run('netstat', ['-ano', '-p', 'TCP'])) + (await run('netstat', ['-ano', '-p', 'TCPv6']));
    for (const line of text.split(/\r?\n/)) {
      const c = line.trim().split(/\s+/);
      if (c.length >= 5 && /^TCP/i.test(c[0]) && c[1].endsWith(`:${port}`) && /^(0\.0\.0\.0|\[::\]):0$/.test(c[2])) return Number(c[c.length - 1]) || 0;
    }
    return 0;
  }
  const pid = Number((await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])).trim().split(/\s+/)[0]);
  if (pid) return pid;
  return Number((await run('ss', ['-ltnpH', `sport = :${port}`])).match(/pid=(\d+)/)?.[1]) || 0;
}

// What a process is: { pid, name, ppid, uid } (name '' when it's gone or can't be
// found out; uid, the user it runs as, only outside Windows).
export async function processInfo(pid) {
  pid = Number(pid);
  if (!pid) return { pid: 0, name: '', ppid: 0 };
  if (process.platform === 'win32') {
    const out = await powershell(`$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { Write-Output ([string]$p.Name + '|' + [string]$p.ParentProcessId) }`);
    const [name = '', ppid = ''] = out.trim().split('|');
    return { pid, name: name.trim(), ppid: Number(ppid) || 0 };
  }
  const m = (await run('ps', ['-o', 'uid=,ppid=,comm=', '-p', String(pid)])).trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
  return m ? { pid, name: path.basename(m[3].trim()), ppid: Number(m[2]), uid: Number(m[1]) } : { pid, name: '', ppid: 0 };
}

// Windows' own starters of services: an Ollama started by one of them is a service.
const SERVICE_PARENT = /^(services\.exe|nssm(\.exe)?|winsw[\w.-]*|srvany[\w.-]*)$/i;

// What may be done about the process listening on Ollama's port (pure: the
// checks call it). me: the listener (processInfo); parent: its parent, or null;
// uid: the user Agent HQ runs as (undefined on Windows). Only Ollama's own
// processes, and only ones this user may stop and that nothing starts again
// by itself: a system service (Windows' services, or Ollama running as another
// user, as Linux's installer sets it up) is used as it is. A refusal is
// "permanent": trying again later wouldn't change it (only the user can).
//   -> { stop: [pids, the app first], app } or { error, permanent, service }
export function takeoverPlan(me, parent, { uid, port = 11434 } = {}) {
  if (!/ollama/i.test(me.name || '')) return { permanent: true, error: `Port ${port} belongs to ${me.name || `process ${me.pid}`}, not to Ollama: it was left alone.` };
  if (uid !== undefined && uid !== 0 && me.uid !== undefined && me.uid !== uid) {
    return { permanent: true, service: true, error: 'Ollama runs here as another user (a system service, as Linux\'s Ollama installer sets it up), so Agent HQ can\'t start it again with its own speed settings and uses it as it is. To have Agent HQ run Ollama itself, stop that service (for example: sudo systemctl disable --now ollama).' };
  }
  if (parent && SERVICE_PARENT.test(parent.name || '')) {
    return { permanent: true, service: true, error: `Ollama runs here as a Windows service (${parent.name}), so Agent HQ can't start it again with its own speed settings and uses it as it is. To have Agent HQ run Ollama itself, stop that service and set it to start by hand.` };
  }
  const app = parent && /ollama/i.test(parent.name || '') ? parent : null;
  return { stop: app ? [app.pid, me.pid] : [me.pid], app: app?.name || '' };
}

// Starts Ollama when it's installed but not running, and waits until it
// answers (a cold start on a slow disk can take half a minute).
//   logFile   Ollama's output goes here, so a failed start can be explained
//   parallel  how many agents it serves at the same time (OLLAMA_NUM_PARALLEL)
//   flash     flash attention (OLLAMA_FLASH_ATTENTION: '1', or '0' when false)
//   kvCache   the memory type of the text a model reads ('' = Ollama's own)
//   waitMs    how long to wait for it to answer
//   onWait    called about once a second while waiting, with the seconds so far
//   force     try even when a start failed a moment ago
// The host sets what every start uses (the log file, how many agents at once).
let startDefaults = () => ({});
export function setStartDefaults(fn) {
  startDefaults = fn;
}
export const startSettings = () => startDefaults();
let starting = null;
let failedAt = 0;
export function startOllama(url, options = {}) {
  const opts = { ...startDefaults(), ...options };
  // one start at a time: a second caller waits for the first
  if (starting) return starting;
  // a start that just failed isn't repeated by every task that comes along
  if (!opts.force && Date.now() - failedAt < 20_000) return detect(localBase(url)).then(Boolean);
  starting = startNow(url, opts)
    .then((ok) => {
      failedAt = ok ? 0 : Date.now();
      return ok;
    })
    .finally(() => {
      starting = null;
    });
  return starting;
}

async function startNow(url, opts) {
  const base = localBase(url);
  if (await detect(base)) return true;
  startError = '';
  if (!ollamaBinary() || !isLocalHost(base)) return false;
  return spawnEngine(base, opts);
}

// Starts `ollama serve` for this address and waits until it answers.
async function spawnEngine(base, { logFile = '', parallel = 0, waitMs = 60_000, onWait = null, flash = true, kvCache = '' } = {}) {
  const bin = ollamaBinary();
  if (!bin) return false;
  const env = await engineEnv(base, { parallel, flash, kvCache });
  let out = 'ignore';
  try {
    if (logFile) out = fs.openSync(logFile, 'w');
  } catch {
    out = 'ignore';
  }
  let child;
  let exited = null;
  try {
    child = spawn(bin, ['serve'], ollamaSpawnOptions(env, out));
    if (process.platform === 'win32' && typeof out === 'number') {
      // (its words go to the log through pipes: see ollamaSpawnOptions)
      const log = fs.createWriteStream(null, { fd: fs.openSync(logFile, 'a') });
      child.stdout?.pipe(log);
      child.stderr?.pipe(log);
    }
    child.on('error', (err) => {
      exited = -1;
      startError = err.message;
    });
    child.on('exit', (code) => {
      exited = code ?? -1;
      // (it stopped by itself, or something stopped it: it's not ours any more. Its number may be
      // given to another program later, which then must never be taken for it and stopped.)
      if (own?.pid === child.pid) own = null;
    });
    child.unref();
  } catch (err) {
    startError = err.message;
    return false;
  } finally {
    if (typeof out === 'number') fs.closeSync(out); // Ollama keeps its own handle
  }
  const began = Date.now();
  let told = 0;
  while (Date.now() - began < waitMs) {
    await sleep(400);
    if (await detect(base)) {
      // ours, unless it stopped at once because another Ollama had the port
      // (or another one answers there while ours is still coming up)
      const there = exited === null ? await listenerPid(portOf(base)) : 0;
      own = exited === null && (!there || there === child.pid) ? { pid: child.pid, url: base, at: Date.now(), sig: engineSignature({ parallel, flash, kvCache }) } : null;
      return true;
    }
    // it stopped by itself: wait a little longer (another Ollama may be coming up), then give up
    if (exited !== null && Date.now() - began > 6000) break;
    const sec = Math.floor((Date.now() - began) / 1000);
    if (onWait && sec > told) onWait((told = sec));
  }
  startError ||= logTail(logFile) || (exited !== null ? `Ollama stopped right after starting (code ${exited})` : `Ollama didn't answer within ${Math.round(waitMs / 1000)} seconds`);
  // still there but not answering: it isn't left behind (the next try starts a new one)
  if (exited === null) killTree(child.pid);
  return false;
}

// How Ollama is started, so no window ever shows. On Windows it gets a
// console of its own that is never shown (started without being detached,
// its output through pipes): the model runners it starts share that hidden
// console. (Started detached it would have no console at all, and then
// every runner, a console program, opens a black window of its own when a
// model loads.) Not detached, it also stops with Agent HQ. Elsewhere it gets
// its own process group, which is stopped as one. It works in the home
// folder, not in Agent HQ's: a program working in a folder keeps Windows
// from deleting that folder.
export function ollamaSpawnOptions(env, out = 'ignore', platform = process.platform) {
  const cwd = os.homedir();
  if (platform === 'win32') return { detached: false, stdio: ['ignore', out === 'ignore' ? 'ignore' : 'pipe', out === 'ignore' ? 'ignore' : 'pipe'], windowsHide: true, env, cwd };
  return { detached: true, stdio: ['ignore', out, out], windowsHide: true, env, cwd };
}

// Ends a process and the processes it started.
export function killTree(pid) {
  return new Promise((resolve) => {
    try {
      if (process.platform === 'win32') {
        const k = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        k.on('error', resolve);
        k.on('close', resolve);
        return;
      }
      try {
        process.kill(-pid, 'SIGTERM'); // its whole group (it was started detached)
      } catch {
        process.kill(pid, 'SIGTERM');
      }
    } catch {
      // gone already
    }
    resolve();
  });
}

// Stops the Ollama that Agent HQ started (with the model processes it runs).
// One that was running already is left alone (stopForeignOllama stops that one).
export async function stopOllama() {
  const mine = own;
  own = null;
  if (!mine) return false;
  await killTree(mine.pid);
  // gone when the address stops answering
  for (let i = 0; i < 25; i++) {
    if (!(await detect(mine.url))) return true;
    await sleep(200);
  }
  return false;
}

// Stops the Ollama that answers at an address of this PC that Agent HQ didn't
// start: the process listening on its port, and the Ollama app above it,
// which would start it again at once (its tray icon does that). Only Ollama's
// own processes: a port that belongs to another program is left alone, and
// nothing is done at all for an address on another computer.
// -> { ok, error, pid, name, app }
export async function stopForeignOllama(url) {
  const base = localBase(url);
  if (!isLocalHost(base)) return { ok: false, error: 'Ollama on another computer is never stopped by Agent HQ.' };
  if (own?.url === base) return { ok: await stopOllama(), pid: 0, name: 'ollama', app: '' };
  const port = portOf(base);
  const pid = await listenerPid(port);
  if (!pid) return { ok: false, error: `The program listening on port ${port} couldn't be found, so the Ollama there couldn't be stopped and started again by Agent HQ.` };
  const me = await processInfo(pid);
  const parent = me.ppid && me.ppid !== process.pid ? await processInfo(me.ppid) : null;
  const plan = takeoverPlan(me, parent, { uid: typeof process.getuid === 'function' ? process.getuid() : undefined, port });
  if (!plan.stop) return { ok: false, pid, name: me.name, error: plan.error, permanent: plan.permanent, service: Boolean(plan.service) };
  for (const p of plan.stop) await killTree(p); // (the app first, then the server in case it outlives it)
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    if (!(await detect(base)) && !(await listenerPid(port))) return { ok: true, pid, name: me.name, app: plan.app };
    await sleep(300);
  }
  const again = await listenerPid(port);
  if (again && again !== pid) {
    const who = await processInfo(again);
    return { ok: false, pid, name: me.name, permanent: true, error: `Ollama was started again by another program as soon as it stopped (${who.name || 'a process'}, ${again}): a service or the Ollama app keeps it running, so Agent HQ couldn't start it with its own settings. Stop that one, and Agent HQ starts Ollama itself.` };
  }
  return { ok: false, pid, name: me.name, permanent: true, error: `Ollama (${me.name}, process ${pid}) didn't stop: it may run as another user or as a service, which Agent HQ isn't allowed to stop.` };
}

// Takes over the Ollama at an address of this PC that another program
// started (the Ollama app, a command window): it's stopped and started again
// by Agent HQ, with the user's own Ollama settings and Agent HQ's (flash
// attention, the memory type of the text a model reads, agents at once), so
// those work and the speed tuning can measure them.
// -> { ok, error, took: { pid, name, app } }
export async function takeOverOllama(url, options = {}) {
  const base = localBase(url);
  if (!isLocalHost(base)) return { ok: false, error: 'Ollama on another computer is never stopped by Agent HQ.' };
  if (own?.url === base) return { ok: true, already: true };
  if (!ollamaBinary()) return { ok: false, error: "Ollama's program wasn't found on this PC, so Agent HQ couldn't start it again itself." };
  while (starting) await starting.catch(() => {});
  const opts = { ...startDefaults(), ...options };
  const job = (async () => {
    const stopped = await stopForeignOllama(base);
    if (!stopped.ok) return stopped;
    startError = '';
    const ok = await spawnEngine(base, opts);
    if (ok && own?.url === base) return { ok: true, took: { pid: stopped.pid, name: stopped.name, app: stopped.app } };
    return { ok: false, error: ok ? 'Another Ollama took the address again before the one Agent HQ started answered.' : lastStartError() || "Ollama didn't start again." };
  })();
  starting = job.then((r) => r.ok).finally(() => {
    starting = null;
  });
  return job;
}

// What's at one local AI address: running or not, its protocol and models.
export async function probeLocal(url, { apiKey = '' } = {}) {
  const base = localBase(url);
  const found = await detect(base, { apiKey });
  const models = found && !found.needsKey ? await listModels(base, found.kind, { apiKey }).catch(() => []) : [];
  return { url: base, running: Boolean(found), kind: found?.kind || null, version: found?.version || '', needsKey: Boolean(found?.needsKey), models: models.map((m) => m.id) };
}

// Every local AI app listening at its usual address on this PC.
export async function scanLocal() {
  const found = await Promise.all(KNOWN.map(async (k) => ({ ...(await probeLocal(k.url)), app: k.app, types: typesAt(k.url).map((x) => x.id) })));
  return found.filter((f) => f.running);
}

// Everything the setup window shows about the local AI.
export async function localStatus(url) {
  const base = localBase(url);
  const found = await detect(base);
  const others = [];
  if (!found) {
    for (const k of KNOWN) {
      if (k.url === base) continue;
      const d = await detect(k.url);
      if (d) others.push({ ...d, app: k.app });
    }
  }
  const models = found ? await listModels(base, found.kind).catch(() => []) : [];
  const ramGB = os.totalmem() / 1024 ** 3;
  return {
    url: base,
    running: Boolean(found),
    kind: found?.kind || null,
    version: found?.version || '',
    models,
    others,
    ollamaInstalled: Boolean(ollamaBinary()),
    canInstall: process.platform === 'win32',
    ramGB: Math.round(ramGB * 10) / 10,
    noGpu: Boolean(knownGpu && !knownGpu.any), // (the processor runs the model here)
    suggested: suggestedModel(ramGB),
    recommended: RECOMMENDED,
  };
}

// Downloads an Ollama model; onProgress({ status, completed, total }).
export async function pullModel(url, model, onProgress, signal) {
  const res = await fetch(`${localBase(url)}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: true }),
    signal,
  });
  if (!res.ok) throw new Error((await res.text()).slice(0, 300) || `HTTP ${res.status}`);
  const decoder = new TextDecoder();
  let buffer = '';
  let ok = false;
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const data = JSON.parse(line);
      if (data.error) throw new Error(data.error);
      if (data.status === 'success') ok = true;
      onProgress({ status: data.status || '', completed: data.completed || 0, total: data.total || 0 });
    }
  }
  if (!ok) throw new Error('The download stopped before it finished.');
  infos.clear(); // a new or updated model: its details are read again
}

// The newest Ollama release ("0.31.2"), or '' when it can't be found out.
// Kept for a few hours (a failed check for a few minutes).
let latest = { version: '', at: 0, ok: false };
export async function latestOllamaVersion() {
  if (Date.now() - latest.at < (latest.ok ? 6 * 3600_000 : 10 * 60_000)) return latest.version;
  let version = '';
  try {
    const res = await fetch('https://api.github.com/repos/ollama/ollama/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AgentHQ' },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) version = String((await res.json()).tag_name || '').replace(/^v/, '');
  } catch {
    // offline, or GitHub unreachable
  }
  latest = { version, at: Date.now(), ok: Boolean(version) };
  return version;
}

// Is version a older than b? ("0.30.1" < "0.31.0")
export function olderVersion(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  }
  return false;
}

// Installs Ollama on Windows with winget, Windows' own app installer (it
// installs for this user, no administrator needed). onLine(text) gets the
// progress. upgrade: update an installed Ollama instead. Without winget (or
// when it can't), Ollama's own installer is downloaded (onFetch: its
// progress), checked and run quietly (onInstaller: then). Only when that
// fails too does this throw local.noWinget / local.installByHand: the user
// then runs the installer from ollama.com (OLLAMA_DOWNLOAD).
export async function installOllama(onLine, { upgrade = false, onFetch = null, onInstaller = null } = {}) {
  if (process.platform !== 'win32') throw new Error('local.installManual');
  let reason = '';
  try {
    await winget(onLine, upgrade);
    return;
  } catch (err) {
    // "already installed" counts as done
    if (!upgrade && ollamaBinary()) return;
    reason = err.message === 'local.noWinget' ? 'local.noWinget' : 'local.installByHand';
  }
  if (upgrade) throw new Error(reason);
  // no winget here (or it couldn't): Ollama's own installer, downloaded and
  // run without its windows (it installs for this user: no administrator)
  try {
    const file = await downloadOllamaSetup(onFetch);
    if (!(await signedByOllama(file))) throw new Error('local.notSigned');
    onInstaller?.();
    await runOllamaSetup(file);
    fs.rm(file, { force: true }, () => {});
    if (ollamaBinary()) return;
  } catch {
    // (the user is shown the download instead)
  }
  throw new Error(reason);
}

// Ollama's installer for Windows, straight from Ollama (the address leads on
// to its newest release). A check points HQ_OLLAMA_SETUP_URL at a copy.
const ollamaSetupUrl = () => process.env.HQ_OLLAMA_SETUP_URL || 'https://ollama.com/download/OllamaSetup.exe';

// Downloads it to the temporary folder: onProgress({ done, total }) now and
// then; resolves the file. A download cut short is no installer.
export async function downloadOllamaSetup(onProgress, { dir = os.tmpdir(), timeoutMs = 2 * 60 * 60_000 } = {}) {
  const file = path.join(dir, 'OllamaSetup.exe');
  const part = `${file}.part`;
  const res = await fetch(ollamaSetupUrl(), { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body) throw new Error('local.downloadFailed');
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let told = 0;
  const out = fs.createWriteStream(part);
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      done += chunk.length;
      if (Date.now() - told > 500) {
        told = Date.now();
        onProgress?.({ done, total });
      }
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    // (gone before it fails: nothing is left, and a try again at once keeps its own file)
    fs.rmSync(part, { force: true });
    throw err;
  }
  if ((total && done !== total) || done < 1024) {
    fs.rmSync(part, { force: true });
    throw new Error('local.downloadFailed');
  }
  fs.renameSync(part, file);
  onProgress?.({ done, total: total || done });
  return file;
}

// Windows says who made a program: only an installer that Ollama signed, and
// whose signature is whole, is run.
export async function signedByOllama(file) {
  const { status, subject } = await signatureOf(file);
  return status === 'Valid' && /\bO=Ollama\b|CN=Ollama\b/i.test(subject);
}

// A program's signature as Windows checks it: { status ('Valid', 'NotSigned'…), subject }.
export async function signatureOf(file) {
  if (process.platform !== 'win32') return { status: '', subject: '' };
  // (sent encoded: quotes on a command line don't reach PowerShell whole)
  const ps = `$s = Get-AuthenticodeSignature -LiteralPath '${String(file).replace(/'/g, "''")}'; Write-Output ([string]$s.Status + '|' + [string]$s.SignerCertificate.Subject)`;
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  let error = '';
  const out = await new Promise((resolve) => {
    let text = '';
    try {
      const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, env: windowsPowerShellEnv(), cwd: os.homedir() });
      child.stdout.on('data', (d) => (text += d));
      child.stderr.on('data', (d) => (error += d));
      child.on('error', (err) => {
        error += err.message;
        resolve('');
      });
      child.on('close', () => resolve(text));
    } catch (err) {
      error = err.message;
      resolve('');
    }
  });
  const [status = '', subject = ''] = out.trim().split('|');
  return { status, subject, error: error.trim().slice(0, 300) };
}

// The environment for Windows PowerShell (5.1): without PowerShell 7's module
// folders, which it would inherit when Agent HQ is started from PowerShell 7
// and then fail to load its own modules (the signature check among them).
export function windowsPowerShellEnv(env = process.env) {
  const out = { ...env };
  for (const k of Object.keys(out)) if (k.toLowerCase() === 'psmodulepath') delete out[k];
  return out;
}

// Runs the installer without its windows; resolves once it's done.
export function runOllamaSetup(file, { timeoutMs = 20 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'], { windowsHide: true, stdio: 'ignore', cwd: os.homedir() }); // (the Ollama app it starts must not work in Agent HQ's folder: see ollamaSpawnOptions)
    } catch (err) {
      return reject(err);
    }
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('local.installFailed'));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('local.installFailed'));
    });
  });
}

export const OLLAMA_DOWNLOAD = 'https://ollama.com/download/windows';

function winget(onLine, upgrade) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('winget', [upgrade ? 'upgrade' : 'install', '--id', 'Ollama.Ollama', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { windowsHide: true, cwd: os.homedir() });
    } catch {
      return reject(new Error('local.noWinget'));
    }
    const lines = (buf) => {
      for (const line of buf.toString().split(/\r?\n|\r/)) {
        const text = line.replace(/[^\x20-\x7e\u00a0-\uffff]/g, '').trim();
        if (text.length > 2) onLine(text.slice(0, 200));
      }
    };
    child.stdout.on('data', lines);
    child.stderr.on('data', lines);
    child.on('error', (err) => reject(new Error(err.code === 'ENOENT' ? 'local.noWinget' : err.message)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('local.installFailed'))));
  });
}
