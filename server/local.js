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
// PC, and never more than the model was made for) and the processor threads
// the tuning chose. One answer for everyone, so Ollama loads the model once.
//   context  the "text read at once" setting
//   speed    the model's speed profile (speed.js), or null
export async function runOptions(url, model, { context = 16384, speed = null } = {}) {
  const info = await modelInfo(url, model);
  let ctx = Math.max(2048, Number(context) || 16384);
  if (speed?.ctx && speed.ctx < ctx) ctx = speed.ctx;
  if (info.contextLength) ctx = Math.min(ctx, info.contextLength);
  return { num_ctx: ctx, ...(speed?.threads ? { num_thread: speed.threads } : {}) };
}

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
    const noThink = caps?.includes('thinking') ? { think: false } : {};
    const gen = await getJson(`${base}/api/chat`, {
      method: 'POST',
      signal: sig,
      body: {
        model,
        stream: false,
        keep_alive: '30m',
        options: { ...options, num_predict: 160, temperature: 0.2 },
        ...noThink,
        messages: [{ role: 'user', content: 'Write five short, practical tips for selling a printable planner online. One line each.' }],
      },
    });
    const sec = (ns) => (Number(ns) || 0) / 1e9;
    const tps = gen.eval_count && sec(gen.eval_duration) ? gen.eval_count / sec(gen.eval_duration) : 0;
    const promptTps = gen.prompt_eval_count && sec(gen.prompt_eval_duration) ? gen.prompt_eval_count / sec(gen.prompt_eval_duration) : 0;
    // can it call a tool? (an agent needs that to search, save files and work with teammates)
    let tools = caps && !caps.includes('tools') ? false : null;
    if (tools === null) {
      try {
        const call = await getJson(`${base}/api/chat`, {
          method: 'POST',
          signal: sig,
          body: {
            model,
            stream: false,
            keep_alive: '30m',
            options: { ...options, num_predict: 200, temperature: 0 },
            ...noThink,
            tools: [{ type: 'function', function: { name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }],
            messages: [{ role: 'user', content: 'Use the web_search tool to look up the current price of gold.' }],
          },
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

// The Ollama server Agent HQ started itself: { pid, url, at }, or null when
// it was running already (the Ollama app, a service) or isn't running.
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

// Starts Ollama when it's installed but not running, and waits until it
// answers (a cold start on a slow disk can take half a minute).
//   logFile   Ollama's output goes here, so a failed start can be explained
//   parallel  how many agents it serves at the same time (OLLAMA_NUM_PARALLEL)
//   waitMs    how long to wait for it to answer
//   onWait    called about once a second while waiting, with the seconds so far
//   force     try even when a start failed a moment ago
// The host sets what every start uses (the log file, how many agents at once).
let startDefaults = () => ({});
export function setStartDefaults(fn) {
  startDefaults = fn;
}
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

async function startNow(url, { logFile = '', parallel = 0, waitMs = 60_000, onWait = null, flash = true, kvCache = '' } = {}) {
  const base = localBase(url);
  if (await detect(base)) return true;
  startError = '';
  const bin = ollamaBinary();
  if (!bin || !isLocalHost(base)) return false;
  let out = 'ignore';
  try {
    if (logFile) out = fs.openSync(logFile, 'w');
  } catch {
    out = 'ignore';
  }
  let child;
  let exited = null;
  try {
    const env = { ...process.env, OLLAMA_HOST: new URL(base).host };
    if (parallel > 0 && !process.env.OLLAMA_NUM_PARALLEL) env.OLLAMA_NUM_PARALLEL = String(parallel);
    // less memory for the text a model reads, so more of the model fits on the graphics card
    if (flash && !process.env.OLLAMA_FLASH_ATTENTION) env.OLLAMA_FLASH_ATTENTION = '1';
    if (flash && kvCache && !process.env.OLLAMA_KV_CACHE_TYPE) env.OLLAMA_KV_CACHE_TYPE = kvCache;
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
    await new Promise((r) => setTimeout(r, 400));
    if (await detect(base)) {
      // ours, unless it stopped at once because another Ollama had the port
      own = exited === null ? { pid: child.pid, url: base, at: Date.now() } : null;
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
// One that was running already is left alone.
export async function stopOllama() {
  const mine = own;
  own = null;
  if (!mine) return false;
  await killTree(mine.pid);
  // gone when the address stops answering
  for (let i = 0; i < 25; i++) {
    if (!(await detect(mine.url))) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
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
    fs.rm(part, { force: true }, () => {});
    throw err;
  }
  if ((total && done !== total) || done < 1024) {
    fs.rm(part, { force: true }, () => {});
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
