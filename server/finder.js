// Finding the local AI on this PC, wherever it is: every program listening
// on this computer is asked whether it is a local AI (Ollama's API or the
// OpenAI protocol), on any port, not only the usual ones; the local AI apps
// that are installed but not running are found where they install
// themselves; and the model files (GGUF) they downloaded are counted.
//
// findLocalAis() -> {
//   running:   [{ url, kind, type, name, version, models, needsKey, process }]
//   installed: [{ type, name, path, running, canStart }]
//   files:     [{ type, name, dir, count, bytes }]
//   ms
// }
// Nothing is sent anywhere: the questions go to 127.0.0.1 only.

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_TYPES, localType, localTypeUrl, typesAt } from '../public/js/localtypes.js';

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const PROBE_MS = 1500;
const PARALLEL = 16;
const MAX_PORTS = 300;

const run = (cmd, args, timeout = 8000) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout || '')));
  });

// Programs that listen on a port but are never a local AI (the system's own).
const NOT_AI = /^(system|svchost|lsass|wininit|services|spoolsv|searchindexer|mdnsresponder|rapportd|controlce|launchd|sshd|cupsd|systemd.*|dnsmasq|avahi.*|chrome|msedge|firefox|code|teams|onedrive|dropbox|spotify|steam.*|discord|slack|zoom.*)(\.exe)?$/i;

// ---------- what listens on this PC ----------

// [{ port, host, pid, process }] for the ports open on this computer
// (bound to 127.0.0.1, ::1, or every address).
export async function listeningPorts() {
  const local = (h) => /^(127\.0\.0\.1|0\.0\.0\.0|\*|::|::1|\[::\]|\[::1\]|localhost)$/.test(h);
  const out = [];
  if (WIN) {
    const text = await run('netstat', ['-ano', '-p', 'TCP']);
    const text6 = await run('netstat', ['-ano', '-p', 'TCPv6']);
    for (const line of `${text}\n${text6}`.split(/\r?\n/)) {
      const m = line.match(/^\s*TCP\s+(\[[^\]]+\]|[\d.]+):(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
      if (m && local(m[1])) out.push({ host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]), pid: Number(m[3]) });
    }
    const names = new Map();
    for (const line of (await run('tasklist', ['/FO', 'CSV', '/NH'])).split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)"/);
      if (m) names.set(Number(m[2]), m[1]);
    }
    for (const p of out) p.process = names.get(p.pid) || '';
  } else if (MAC) {
    for (const line of (await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'])).split('\n').slice(1)) {
      const m = line.match(/^(\S+)\s+(\d+)\s+.*TCP\s+(\[[^\]]+\]|[^\s:]+|\*):(\d+)\s+\(LISTEN\)/);
      if (m && local(m[3])) out.push({ process: m[1].replace(/\\x20/g, ' '), pid: Number(m[2]), host: m[3].replace(/^\[|\]$/g, ''), port: Number(m[4]) });
    }
  } else {
    const ss = await run('ss', ['-ltnpH']);
    if (ss) {
      for (const line of ss.split('\n')) {
        const m = line.match(/^\S+\s+\d+\s+\d+\s+(\[[^\]]+\]|[^\s]+?):(\d+)\s+\S+(?:\s+users:\(\("([^"]+)",pid=(\d+))?/);
        if (m && local(m[1].replace(/%\S+$/, ''))) out.push({ host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]), process: m[3] || '', pid: Number(m[4]) || 0 });
      }
    } else {
      // no "ss": the kernel's own table (without the programs' names)
      for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
        let text = '';
        try {
          text = fs.readFileSync(file, 'utf8');
        } catch {
          continue;
        }
        for (const line of text.split('\n').slice(1)) {
          const f = line.trim().split(/\s+/);
          if (f[3] !== '0A') continue; // LISTEN
          const [addr, port] = f[1].split(':');
          const loop = /^(0100007F|00000000|0{32}|0{24}01000000)$/i.test(addr);
          if (loop) out.push({ host: /^0+$/.test(addr) ? '0.0.0.0' : '127.0.0.1', port: parseInt(port, 16), pid: 0, process: '' });
        }
      }
    }
  }
  // one entry a port
  const seen = new Map();
  for (const p of out) if (!seen.has(p.port) || (!seen.get(p.port).process && p.process)) seen.set(p.port, p);
  return [...seen.values()].sort((a, b) => a.port - b.port);
}

// ---------- is it a local AI? ----------

async function getJson(url, ms = PROBE_MS) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, data };
}

// What answers at this address: { kind, version, models, needsKey, owner } or null.
export async function probe(base) {
  try {
    const v = await getJson(`${base}/api/version`);
    if (v.status === 200 && typeof v.data?.version === 'string') {
      const tags = await getJson(`${base}/api/tags`, 4000).catch(() => null);
      return { kind: 'ollama', version: v.data.version, models: (tags?.data?.models || []).map((m) => m.name).filter(Boolean), needsKey: false, owner: '' };
    }
  } catch (err) {
    // nothing at all there (refused, or not HTTP): no need to ask again
    if (/ECONNREFUSED|ECONNRESET|EPIPE|HPE_|other side closed/i.test(`${err.cause?.code || ''} ${err.cause?.message || ''} ${err.message}`)) return null;
  }
  try {
    const m = await getJson(`${base}/v1/models`);
    if (m.status === 401 || m.status === 403) return { kind: 'openai', version: '', models: [], needsKey: true, owner: '' };
    if (m.status === 200 && Array.isArray(m.data?.data)) {
      return { kind: 'openai', version: '', models: m.data.data.map((x) => String(x.id || '')).filter(Boolean), needsKey: false, owner: String(m.data.data[0]?.owned_by || '') };
    }
  } catch {
    // not one either
  }
  return null;
}

// The kind of app, from the program's name, what it said about itself, or its port.
export function guessApp({ process: proc = '', owner = '', kind = '', port = 0 }) {
  const name = `${proc} ${owner}`.toLowerCase();
  const by = [
    [/ollama/, 'ollama'],
    [/lm ?studio|lmstudio|\blms\b|llmster/, 'lmstudio'],
    [/koboldcpp|kobold/, 'koboldcpp'],
    [/llamafile/, 'llamafile'],
    [/llama-server|llama\.cpp|llamacpp|llama_cpp/, 'llamacpp'],
    [/\bjan\b|jan\.exe|cortex/, 'jan'],
    [/gpt4all|nomic/, 'gpt4all'],
    [/msty/, 'msty'],
    [/local-?ai/, 'localai'],
    [/vllm/, 'vllm'],
    [/text-generation|oobabooga|textgen/, 'textgen'],
  ];
  for (const [re, id] of by) if (re.test(name)) return id;
  const at = typesAt(`http://127.0.0.1:${port}`);
  if (at.length === 1) return at[0].id;
  if (at.length && kind) return at.find((x) => x.protocol === kind)?.id || at[0].id;
  return kind === 'ollama' ? 'ollama' : 'custom';
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const item = items[i++];
        out.push(await fn(item));
      }
    }),
  );
  return out;
}

// Every local AI that answers on this PC, on any port.
export async function runningAis({ skipPorts = [] } = {}) {
  let ports = await listeningPorts().catch(() => []);
  // (no list of ports to be had: the usual addresses, at least)
  if (!ports.length) ports = LOCAL_TYPES.filter((x) => x.port).map((x) => ({ port: x.port, host: '127.0.0.1', process: '', pid: 0 }));
  const skip = new Set(skipPorts.map(Number));
  ports = ports.filter((p) => !skip.has(p.port) && p.port >= 1024 && !NOT_AI.test(p.process || '')).slice(0, MAX_PORTS);
  const found = await pool(ports, PARALLEL, async (p) => {
    const host = p.host === '::1' ? '[::1]' : '127.0.0.1';
    const url = `http://${host}:${p.port}`;
    const r = await probe(url).catch(() => null);
    if (!r) return null;
    const type = guessApp({ ...p, ...r });
    // (a program that wants a password for everything isn't taken for a
    // local AI unless its port or its name says it is one)
    if (r.needsKey && type === 'custom') return null;
    return { url, kind: r.kind, type, name: localType(type).name || '', version: r.version, models: r.models, needsKey: r.needsKey, process: p.process || '', port: p.port };
  });
  return found.filter(Boolean).sort((a, b) => a.port - b.port);
}

// ---------- installed, maybe not running ----------

const home = os.homedir();
const env = (k) => process.env[k] || '';
const exists = (p) => {
  try {
    return Boolean(p) && fs.existsSync(p);
  } catch {
    return false;
  }
};

// A program on the PATH (ollama, llama-server, lms…).
function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of WIN ? ['.exe', '.cmd', '.bat', ''] : ['']) {
      const file = path.join(dir, name + ext);
      if (exists(file)) return file;
    }
  }
  return '';
}

// Where each app puts itself: [type, [paths…], [commands on the PATH…]].
function places() {
  const la = env('LOCALAPPDATA');
  const pf = env('ProgramFiles');
  if (WIN) {
    return [
      ['ollama', [path.join(la, 'Programs', 'Ollama', 'ollama.exe')], ['ollama']],
      ['lmstudio', [path.join(la, 'Programs', 'LM Studio', 'LM Studio.exe'), path.join(la, 'LM-Studio', 'LM Studio.exe'), path.join(pf, 'LM Studio', 'LM Studio.exe')], ['lms']],
      ['jan', [path.join(la, 'Programs', 'jan', 'Jan.exe'), path.join(la, 'Programs', 'Jan', 'Jan.exe')], []],
      ['gpt4all', [path.join(home, 'gpt4all', 'bin', 'chat.exe'), path.join(pf, 'gpt4all', 'bin', 'chat.exe')], []],
      ['msty', [path.join(la, 'Programs', 'Msty', 'Msty.exe')], []],
      ['llamacpp', [], ['llama-server']],
      ['koboldcpp', [], ['koboldcpp']],
      ['llamafile', [], ['llamafile']],
      ['localai', [], ['local-ai']],
    ];
  }
  if (MAC) {
    return [
      ['ollama', ['/Applications/Ollama.app'], ['ollama']],
      ['lmstudio', ['/Applications/LM Studio.app'], ['lms']],
      ['jan', ['/Applications/Jan.app'], []],
      ['gpt4all', ['/Applications/gpt4all/bin/gpt4all.app', '/Applications/GPT4All.app'], []],
      ['msty', ['/Applications/Msty.app'], []],
      ['llamacpp', [], ['llama-server']],
      ['koboldcpp', [], ['koboldcpp']],
      ['llamafile', [], ['llamafile']],
      ['localai', [], ['local-ai']],
    ];
  }
  return [
    ['ollama', [], ['ollama']],
    ['lmstudio', [path.join(home, '.lmstudio', 'bin', 'lms')], ['lms']],
    ['jan', ['/opt/Jan/jan', path.join(home, 'Applications', 'Jan.AppImage')], ['jan']],
    ['gpt4all', [path.join(home, 'gpt4all', 'bin', 'chat')], []],
    ['llamacpp', [], ['llama-server']],
    ['koboldcpp', [], ['koboldcpp']],
    ['llamafile', [], ['llamafile']],
    ['localai', [], ['local-ai']],
    ['vllm', [], ['vllm']],
  ];
}

// LM Studio's command line (lms), which can start its server.
export function lmsBinary() {
  const own = path.join(home, '.lmstudio', 'bin', WIN ? 'lms.exe' : 'lms');
  const older = path.join(home, '.cache', 'lm-studio', 'bin', WIN ? 'lms.exe' : 'lms');
  return [own, older].find(exists) || onPath('lms');
}

export function installedAis() {
  const out = [];
  for (const [type, paths, commands] of places()) {
    const at = paths.find(exists) || commands.map(onPath).find(Boolean);
    if (at) out.push({ type, name: localType(type).name, path: at, canStart: type === 'ollama' || (type === 'lmstudio' && Boolean(lmsBinary())) });
  }
  return out;
}

// ---------- model files on disk ----------

// The folders where the apps keep their models: [type, dir].
function modelFolders() {
  const la = env('LOCALAPPDATA');
  const ad = env('APPDATA');
  const support = path.join(home, 'Library', 'Application Support');
  return [
    ['ollama', path.join(env('OLLAMA_MODELS') || path.join(home, '.ollama', 'models'), 'manifests')],
    ['lmstudio', path.join(home, '.lmstudio', 'models')],
    ['lmstudio', path.join(home, '.cache', 'lm-studio', 'models')],
    ['jan', WIN ? path.join(ad, 'Jan', 'data', 'models') : MAC ? path.join(support, 'Jan', 'data', 'models') : path.join(home, '.config', 'Jan', 'data', 'models')],
    ['jan', path.join(home, 'jan', 'models')],
    ['gpt4all', WIN ? path.join(la, 'nomic.ai', 'GPT4All') : MAC ? path.join(support, 'nomic.ai', 'GPT4All') : path.join(home, '.local', 'share', 'nomic.ai', 'GPT4All')],
  ];
}

// Counts the model files under a folder (a few levels deep): GGUF files, or
// for Ollama the models listed in its manifests.
function countModels(type, dir) {
  let count = 0;
  let bytes = 0;
  const walk = (d, depth) => {
    if (depth > 5 || count > 2000) return;
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (type === 'ollama' ? e.isFile() : /\.(gguf|bin|safetensors)$/i.test(e.name)) {
        count++;
        if (type !== 'ollama') {
          try {
            bytes += fs.statSync(full).size;
          } catch {
            // (gone meanwhile)
          }
        }
      }
    }
  };
  walk(dir, 0);
  return { count, bytes };
}

export function modelFiles() {
  const out = [];
  const seen = new Set();
  for (const [type, dir] of modelFolders()) {
    if (!dir || seen.has(dir) || !exists(dir)) continue;
    seen.add(dir);
    const { count, bytes } = countModels(type, dir);
    if (count) out.push({ type, name: localType(type).name, dir, count, bytes });
  }
  return out;
}

// ---------- all of it ----------

export async function findLocalAis({ skipPorts = [] } = {}) {
  const started = Date.now();
  const [running, installed, files] = await Promise.all([runningAis({ skipPorts }), Promise.resolve().then(installedAis), Promise.resolve().then(modelFiles)]);
  const up = new Set(running.map((r) => r.type));
  return { running, installed: installed.map((x) => ({ ...x, running: up.has(x.type) })), files, ms: Date.now() - started };
}

// Starts LM Studio's server (its "lms" command line); resolves once it
// answers at its usual address, or false.
export async function startLmStudio() {
  const lms = lmsBinary();
  if (!lms) return false;
  try {
    const child = spawn(lms, ['server', 'start'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.homedir() }); // (not in Agent HQ's folder, which it would keep from being deleted)
    child.on('error', () => {});
    child.unref();
  } catch {
    return false;
  }
  const url = localTypeUrl(localType('lmstudio'));
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await probe(url).catch(() => null)) return true;
  }
  return false;
}
