// Claude Code in the Chat: Anthropic's coding agent, on this PC, with the
// user's Claude API key (the one Brain 1 uses). It reads and writes files,
// runs commands and installs things, as the Chat's "Claude Code" AI.
//
// What runs: the Claude Code program itself, in its print mode
// (`claude -p --output-format stream-json`), one run per message, the
// conversation carried on with --resume. Its lines (the Agent SDK's
// messages) become the reply's parts: thinking, text, and each tool it uses.
//
// Where it comes from: the official npm package that holds the Claude Code
// program for this system (@anthropic-ai/claude-agent-sdk-<os>-<cpu>),
// downloaded from registry.npmjs.org when you ask, checked against the
// SHA-512 the registry publishes, and kept in data/claude-code. (It isn't in
// Agent HQ's own download: it is about 400 MB, and it's Anthropic's
// software, under Anthropic's terms.) A Claude Code already installed on
// this PC is used instead, when there is one.
//
// How much it may do (per chat):
//   full   everything, without asking (--permission-mode bypassPermissions)
//   edits  changes files by itself; a command asks first (acceptEdits)
//   ask    every command and change asks first (default)
//   plan   it only reads and makes a plan (plan)
// "Asks first" goes through a small MCP server of Agent HQ's
// (cc-approve.js, --permission-prompt-tool): the question shows in the
// chat, with Yes / Always / No, and only this PC may answer.
//
// With "the manifesto" on (manifesto.js), it's told first what Agent HQ is,
// what runs on this PC right now, and what it can and can't do here.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { killTree } from './local.js';

export const CLAUDE_CODE = 'claude-code'; // the chat's "url" for it
export const CC_MODES = ['full', 'edits', 'ask', 'plan'];
export const CC_DEFAULT_MODE = 'full';
export const CC_DEFAULT_MODEL = 'claude-opus-5-5';
const PERMISSION = { full: 'bypassPermissions', edits: 'acceptEdits', ask: 'default', plan: 'plan' };
const REGISTRY = process.env.HQ_NPM_REGISTRY || 'https://registry.npmjs.org';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASK_MS = 30 * 60_000;
const OUTPUT_KEPT = 200_000;
const clip = (s, n) => String(s ?? '').slice(0, n);
const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

export class CcError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = clip(detail, 400);
  }
}

// ---------- where the program is ----------

// The npm package with the Claude Code program for this OS and processor.
export function platformPackage(platform = process.platform, arch = process.arch) {
  if (!['win32', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) return '';
  return `@anthropic-ai/claude-agent-sdk-${platform}-${arch}`;
}

export const binaryName = (platform = process.platform) => (platform === 'win32' ? 'claude.exe' : 'claude');

// A Claude Code already on this PC: on the PATH, or where its own installer puts it.
export function findInstalled(env = process.env, platform = process.platform) {
  const name = binaryName(platform);
  const dirs = [...String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean), path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.claude', 'local')];
  for (const dir of dirs) {
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // not here
    }
  }
  return '';
}

// ---------- a .tar.gz, unpacked as it downloads ----------

// Writes the files of a gzipped tar under `prefix` (npm's "package/") into dir.
export async function extractTarGz(readable, dir, { prefix = 'package/' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  let buf = Buffer.alloc(0);
  let file = null; // { fd, left, pad }
  let longName = null;
  let pad = 0;
  let skip = 0;
  let done = false;
  const written = [];
  const consume = () => {
    for (;;) {
      if (done) return;
      if (file) {
        if (!buf.length) return;
        const take = Math.min(file.left, buf.length);
        if (file.fd !== null) fs.writeSync(file.fd, buf, 0, take);
        else if (file.collect) file.collect.push(buf.subarray(0, take));
        buf = buf.subarray(take);
        file.left -= take;
        if (file.left > 0) return;
        if (file.fd !== null) fs.closeSync(file.fd);
        if (file.collect) longName = Buffer.concat(file.collect).toString('utf8').replace(/\0.*$/s, '');
        if (file.pax) longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(Buffer.concat(file.collect).toString('utf8'))?.[1] || null;
        pad = file.pad;
        file = null;
      }
      if (pad) {
        const take = Math.min(pad, buf.length);
        buf = buf.subarray(take);
        pad -= take;
        if (pad) return;
      }
      if (skip) {
        const take = Math.min(skip, buf.length);
        buf = buf.subarray(take);
        skip -= take;
        if (skip) return;
      }
      if (buf.length < 512) return;
      const h = buf.subarray(0, 512);
      buf = buf.subarray(512);
      if (h.every((b) => b === 0)) {
        done = true;
        return;
      }
      const str = (o, n) => h.subarray(o, o + n).toString('utf8').replace(/\0.*$/s, '');
      const size = parseInt(str(124, 12).trim() || '0', 8);
      const mode = parseInt(str(100, 8).trim() || '644', 8);
      const type = String.fromCharCode(h[156] || 48);
      const ustarPrefix = str(345, 155);
      const name = longName || (ustarPrefix ? `${ustarPrefix}/${str(0, 100)}` : str(0, 100));
      longName = null;
      const blockPad = (512 - (size % 512)) % 512;
      if (type === 'L' || type === 'x') {
        file = { fd: null, left: size, pad: blockPad, collect: [], pax: type === 'x' };
        if (!size) file = null;
        continue;
      }
      const rel = name.startsWith(prefix) ? name.slice(prefix.length) : '';
      const target = path.resolve(dir, rel);
      const safe = rel && (target === path.resolve(dir) || target.startsWith(path.resolve(dir) + path.sep)) && !rel.split(/[\\/]/).includes('..');
      if ((type === '0' || type === '\0' || type === '7') && safe) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const fd = fs.openSync(target, 'w', mode & 0o777 || 0o644);
        written.push(rel);
        file = { fd, left: size, pad: blockPad };
        if (!size) {
          fs.closeSync(fd);
          file = null;
          pad = blockPad;
        }
      } else {
        skip = size + blockPad; // (folders, links, and anything outside the package)
      }
    }
  };
  await pipeline(readable, zlib.createGunzip(), new Writable({
    write(chunk, _enc, cb) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      try {
        consume();
        cb();
      } catch (err) {
        cb(err);
      }
    },
  }));
  return written;
}

// ---------- the reply: Claude Code's lines as the chat's parts ----------

// A short line saying what a tool does, for the chat (like a command).
export function toolLine(name, input = {}) {
  const i = input && typeof input === 'object' ? input : {};
  const file = i.file_path || i.path || i.notebook_path || '';
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return clip(i.command, 4000);
    case 'Read':
      return `Read ${file}`;
    case 'Write':
      return `Write ${file}`;
    case 'Edit':
    case 'MultiEdit':
      return `Edit ${file}`;
    case 'NotebookEdit':
      return `Edit notebook ${file}`;
    case 'Glob':
      return `Find files ${i.pattern || ''}${i.path ? ` in ${i.path}` : ''}`;
    case 'Grep':
      return `Search "${clip(i.pattern, 200)}"${i.path ? ` in ${i.path}` : ''}`;
    case 'WebFetch':
      return `Open ${i.url || ''}`;
    case 'WebSearch':
      return `Search the web: ${clip(i.query, 200)}`;
    case 'Task':
    case 'Agent':
      return `Helper: ${clip(i.description || i.prompt, 200)}`;
    case 'TodoWrite':
      return 'Update its to-do list';
    default:
      return `${name} ${clip(JSON.stringify(i), 300)}`;
  }
}

// The text of a tool's result (a string, or a list of text blocks).
export function resultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b) => (typeof b === 'string' ? b : b?.type === 'text' ? b.text : b?.type === 'image' ? '[image]' : '')).join('\n');
  return '';
}

// Applies one of Claude Code's lines to the reply. `s` is the turn's own
// state ({ blocks: Map, tools: Map, session, cost }). Returns true when the
// reply changed.
export function applyLine(reply, msg, s) {
  if (!msg || typeof msg !== 'object') return false;
  const now = Date.now();
  if (msg.type === 'system' && msg.subtype === 'init') {
    s.session = msg.session_id || s.session;
    s.model = msg.model || '';
    s.version = msg.claude_code_version || '';
    return false;
  }
  if (msg.type === 'stream_event' && msg.event && !msg.parent_tool_use_id) {
    const e = msg.event;
    if (e.type === 'message_start') {
      s.message = e.message?.id || id();
      return false;
    }
    const key = `${s.message}:${e.index}`;
    if (e.type === 'content_block_start') {
      const b = e.content_block || {};
      if (b.type === 'text') {
        const part = { type: 'text', text: b.text || '', step: 0 };
        reply.parts.push(part);
        s.blocks.set(key, part);
        return true;
      }
      if (b.type === 'thinking') {
        const part = { type: 'thinking', text: b.thinking || '', done: false, ms: 0, at: now, step: 0 };
        reply.parts.push(part);
        s.blocks.set(key, part);
        return true;
      }
      return false;
    }
    if (e.type === 'content_block_delta') {
      const part = s.blocks.get(key);
      if (!part) return false;
      if (e.delta?.type === 'text_delta') part.text += e.delta.text || '';
      else if (e.delta?.type === 'thinking_delta') part.text += e.delta.thinking || '';
      else return false;
      return true;
    }
    if (e.type === 'content_block_stop') {
      const part = s.blocks.get(key);
      if (part?.type === 'thinking') {
        part.done = true;
        part.ms = now - part.at;
        return true;
      }
    }
    return false;
  }
  if (msg.type === 'assistant' && msg.message && !msg.parent_tool_use_id) {
    let changed = false;
    const mid = msg.message.id || '';
    (msg.message.content || []).forEach((b, index) => {
      const key = `${mid}:${index}`;
      if (b.type === 'text') {
        const part = s.blocks.get(key);
        if (part) {
          if (b.text && part.text !== b.text) part.text = b.text;
        } else if (b.text) {
          // (the text came without its stream: shown whole)
          const p = { type: 'text', text: b.text, step: 0 };
          reply.parts.push(p);
          s.blocks.set(key, p);
        }
        changed = true;
      } else if (b.type === 'thinking') {
        const part = s.blocks.get(key);
        if (part) part.done = true;
        else if (b.thinking) reply.parts.push({ type: 'thinking', text: b.thinking, done: true, ms: 0, step: 0 });
        changed = true;
      } else if (b.type === 'tool_use' && !s.tools.has(b.id)) {
        const part = { type: 'tool', id: id(), callId: b.id, tool: b.name, step: 0, command: toolLine(b.name, b.input), why: '', status: 'running', output: '', code: null, cwd: '', ms: 0, at: now, risky: false, cc: true };
        reply.parts.push(part);
        s.tools.set(b.id, part);
        changed = true;
      }
    });
    return changed;
  }
  if (msg.type === 'user' && Array.isArray(msg.message?.content)) {
    let changed = false;
    for (const b of msg.message.content) {
      if (b?.type !== 'tool_result') continue;
      const part = s.tools.get(b.tool_use_id);
      if (!part) continue;
      const text = resultText(b.content);
      part.output = (part.output + text).slice(-OUTPUT_KEPT);
      if (part.status !== 'denied') part.status = 'done';
      part.code = b.is_error ? 1 : 0;
      part.ms = now - part.at;
      changed = true;
    }
    return changed;
  }
  if (msg.type === 'result') {
    s.session = msg.session_id || s.session;
    s.result = msg;
    reply.stats = { ms: msg.duration_ms || 0, cost: Math.round((msg.total_cost_usd || 0) * 10000) / 10000, turns: msg.num_turns || 0, input: msg.usage?.input_tokens || 0, output: msg.usage?.output_tokens || 0 };
    if (msg.is_error || msg.subtype !== 'success') {
      reply.status = 'error';
      reply.error = msg.subtype === 'error_max_turns' ? 'cc.err.maxTurns' : 'cc.err.failed';
      reply.detail = clip((msg.errors || []).join(' · ') || msg.result || msg.subtype, 400);
    }
    for (const p of reply.parts) {
      if (p.type === 'thinking') p.done = true;
      if (p.type === 'tool' && (p.status === 'running' || p.status === 'asking')) p.status = 'done';
    }
    return true;
  }
  return false;
}

// ---------- Claude Code, for the Chat ----------

export class ClaudeCode {
  constructor({ config, dataDir, port = 3000, token = () => '', manifesto = null }) {
    this.config = config;
    this.dir = path.join(dataDir, 'claude-code');
    this.port = port;
    this.token = token;
    this.manifesto = manifesto; // () => the manifesto's text
    this.installing = null; // { at, bytes, total, phase, error }
    this.asks = new Map(); // ask id -> { chatId, resolve }
    this.turns = new Map(); // chat id -> { reply, s, chat, emit }
  }

  // The user's Claude API key (Brain 1's), when there is one.
  key() {
    return this.config.data.coachClaudeKey || '';
  }

  model() {
    const c = this.config.data.coach || {};
    return c.provider === 'claude' && /^claude-/.test(c.model || '') ? c.model : CC_DEFAULT_MODEL;
  }

  installed() {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(this.dir, 'installed.json'), 'utf8'));
      if (v.bin && fs.statSync(v.bin).isFile()) return v;
    } catch {
      // not yet
    }
    return null;
  }

  // The program to run: ours (downloaded), or one already on this PC.
  binary() {
    if (process.env.HQ_CLAUDE_BIN) return process.env.HQ_CLAUDE_BIN;
    return this.installed()?.bin || findInstalled();
  }

  status() {
    const ours = this.installed();
    const found = ours ? '' : findInstalled();
    return {
      ready: Boolean(this.binary() && this.key()),
      program: ours ? 'installed' : found || process.env.HQ_CLAUDE_BIN ? 'found' : 'missing',
      version: ours?.version || '',
      bin: this.binary(),
      key: Boolean(this.key()),
      model: this.model(),
      package: platformPackage(),
      installing: this.installing,
      modes: CC_MODES,
      defaultMode: CC_DEFAULT_MODE,
    };
  }

  // Downloads the Claude Code program for this PC, checked, into data/claude-code.
  async install({ onProgress = () => {} } = {}) {
    if (this.installing && !this.installing.error && this.installing.phase !== 'done') throw new CcError('cc.err.installing');
    const pkg = platformPackage();
    if (!pkg) throw new CcError('cc.err.platform', `${process.platform}-${process.arch}`);
    const job = { at: Date.now(), bytes: 0, total: 0, phase: 'looking', error: '' };
    this.installing = job;
    const show = (patch) => {
      Object.assign(job, patch);
      onProgress({ ...job });
    };
    show({});
    const part = path.join(this.dir, 'download.tgz.part');
    try {
      const metaRes = await fetch(`${REGISTRY}/${pkg.replace('/', '%2f')}/latest`, { signal: AbortSignal.timeout(30_000) });
      if (!metaRes.ok) throw new CcError('cc.err.registry', `${metaRes.status}`);
      const meta = await metaRes.json();
      const tarball = meta?.dist?.tarball;
      const integrity = String(meta?.dist?.integrity || '');
      if (!tarball || !/^sha512-/.test(integrity) || (!/^https:\/\//.test(tarball) && !REGISTRY.startsWith('http://127.0.0.1'))) throw new CcError('cc.err.registry', 'no tarball or checksum');
      fs.mkdirSync(this.dir, { recursive: true });
      show({ phase: 'downloading' });
      const res = await fetch(tarball);
      if (!res.ok || !res.body) throw new CcError('cc.err.download', `${res.status}`);
      const total = Number(res.headers.get('content-length')) || 0;
      const hash = crypto.createHash('sha512');
      const out = fs.createWriteStream(part);
      let shown = 0;
      for await (const chunk of res.body) {
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        job.bytes += chunk.length;
        if (Date.now() - shown > 500) {
          shown = Date.now();
          show({ total });
        }
      }
      await new Promise((r, j) => out.end((err) => (err ? j(err) : r())));
      if (`sha512-${hash.digest('base64')}` !== integrity) throw new CcError('cc.err.checksum');
      show({ phase: 'unpacking' });
      const target = path.join(this.dir, String(meta.version || 'latest').replace(/[^\w.-]/g, '_'));
      fs.rmSync(target, { recursive: true, force: true });
      await extractTarGz(fs.createReadStream(part), target);
      const bin = path.join(target, binaryName());
      if (!fs.existsSync(bin)) throw new CcError('cc.err.noBinary', binaryName());
      if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
      fs.writeFileSync(path.join(this.dir, 'installed.json'), JSON.stringify({ version: meta.version, bin, package: pkg, at: Date.now() }));
      // (older versions go)
      for (const d of fs.readdirSync(this.dir)) {
        const p = path.join(this.dir, d);
        if (p !== target && fs.statSync(p).isDirectory() && d !== 'turns') fs.rmSync(p, { recursive: true, force: true });
      }
      show({ phase: 'done' });
      return this.status();
    } catch (err) {
      show({ phase: 'failed', error: err instanceof CcError ? err.key : 'cc.err.download', detail: clip(err.detail || err.message, 300) });
      throw err instanceof CcError ? err : new CcError('cc.err.download', err.message);
    } finally {
      fs.rmSync(part, { force: true });
    }
  }

  // The mode a run gets: the chat's. (Claude Code refuses "full" as root,
  // e.g. Agent HQ on a Linux server as root: there it changes files by
  // itself and asks before a command.)
  modeOf(chat) {
    const mode = CC_MODES.includes(chat.cc?.mode) ? chat.cc.mode : CC_DEFAULT_MODE;
    return mode === 'full' && process.getuid?.() === 0 ? 'edits' : mode;
  }

  // The command line of one run.
  args(chat, { mcpConfig = '', manifestoFile = '', filesDir = '' } = {}) {
    const mode = this.modeOf(chat);
    const out = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', chat.model || this.model(), '--permission-mode', PERMISSION[mode]];
    if (chat.cc?.session) out.push('--resume', chat.cc.session);
    if (manifestoFile) out.push('--append-system-prompt-file', manifestoFile);
    // Agent HQ's features (hq-mcp.js: the user's Chrome and accounts, Local Web, the team…),
    // and for "ask first" modes the small server that brings its questions to the chat
    if (mcpConfig) out.push('--mcp-config', mcpConfig);
    if (mcpConfig && (mode === 'ask' || mode === 'edits')) out.push('--permission-prompt-tool', 'mcp__agenthq__approve');
    // the folder of the files sent in the chat: it may read them there
    if (filesDir) out.push('--add-dir', filesDir);
    return out;
  }

  // One message to Claude Code, its reply into `reply` (the chat's parts).
  // files: the paths of the files sent with the message (it reads them with its own tools).
  async answer(chat, reply, turn, { emit, emitSoon, fromThisPc, files = [], filesDir = '' }) {
    if (!fromThisPc) throw new CcError('cc.err.onlyHere');
    const key = this.key();
    if (!key) throw new CcError('cc.err.noKey');
    const bin = this.binary();
    if (!bin) throw new CcError('cc.err.notInstalled');
    const said = chat.messages.findLast((m) => m.role === 'user')?.text || '';
    const text = files.length
      ? `${said || 'Look at the attached files.'}\n\n${files.length === 1 ? 'The user attached a file' : 'The user attached files'} (read ${files.length === 1 ? 'it' : 'them'} with your Read tool):\n${files.map((f) => `- ${f}`).join('\n')}`
      : said;
    const turnId = id();
    const turnDir = path.join(this.dir, 'turns');
    fs.mkdirSync(turnDir, { recursive: true });
    let manifestoFile = '';
    if (chat.cc?.manifesto !== false && this.manifesto) {
      manifestoFile = path.join(turnDir, `manifesto-${turnId}.md`);
      fs.writeFileSync(manifestoFile, this.manifesto({ chat }));
    }
    // the small MCP servers: Agent HQ's features (hq), and the one that brings its questions to the chat (agenthq)
    const env = { AGENT_HQ_URL: `http://127.0.0.1:${this.port}`, AGENT_HQ_TOKEN: this.token() || '', AGENT_HQ_CHAT: chat.id, AGENT_HQ_TURN: turnId };
    const mode = this.modeOf(chat);
    const mcpConfig = JSON.stringify({
      mcpServers: {
        hq: { type: 'stdio', command: process.execPath, args: [path.join(HERE, 'hq-mcp.js')], env, timeout: ASK_MS },
        ...(mode === 'ask' || mode === 'edits' ? { agenthq: { type: 'stdio', command: process.execPath, args: [path.join(HERE, 'cc-approve.js')], env, timeout: ASK_MS } } : {}),
      },
    });
    const s = { blocks: new Map(), tools: new Map(), session: chat.cc?.session || '', message: '', result: null };
    if (this.modeOf(chat) !== (chat.cc?.mode || CC_DEFAULT_MODE)) reply.ccNote = 'cc.rootNoFull';
    this.turns.set(chat.id, { reply, s, chat, emit, turnId, turn });
    // (a .js program, as the checks use, runs with this Node.js)
    const [cmd, pre] = /\.[cm]?js$/i.test(bin) ? [process.execPath, [bin]] : [bin, []];
    const child = spawn(cmd, [...pre, ...this.args(chat, { mcpConfig, manifestoFile, filesDir })], {
      cwd: chat.cwd && fs.existsSync(chat.cwd) ? chat.cwd : os.homedir(),
      env: { ...process.env, ANTHROPIC_API_KEY: key, AGENT_HQ_URL: `http://127.0.0.1:${this.port}` },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const stop = () => killTree(child.pid);
    turn.controller.signal.addEventListener('abort', stop, { once: true });
    let err = '';
    child.stderr.on('data', (d) => {
      err = `${err}${d}`.slice(-4000);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    let buf = '';
    const decoder = new TextDecoder();
    const handle = (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (applyLine(reply, msg, s)) {
        if (msg.type === 'stream_event') emitSoon();
        else emit();
      }
      if (s.session && chat.cc?.session !== s.session) chat.cc = { ...(chat.cc || {}), session: s.session };
    };
    try {
      await new Promise((resolve, reject) => {
        child.stdout.on('data', (chunk) => {
          buf += decoder.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            handle(buf.slice(0, i));
            buf = buf.slice(i + 1);
          }
        });
        child.on('error', (e) => reject(new CcError('cc.err.start', e.message)));
        child.on('close', (code) => {
          handle(buf);
          if (turn.controller.signal.aborted) return resolve();
          if (!s.result && code) return reject(new CcError(/api key|authentication|401/i.test(err) ? 'cc.err.badKey' : 'cc.err.failed', err.trim().split('\n').slice(-3).join(' ') || `exit ${code}`));
          resolve();
        });
      });
    } finally {
      turn.controller.signal.removeEventListener('abort', stop);
      this.turns.delete(chat.id);
      for (const [askId, a] of this.asks) {
        if (a.chatId === chat.id) {
          a.resolve('deny');
          this.asks.delete(askId);
        }
      }
      if (manifestoFile) fs.rmSync(manifestoFile, { force: true });
    }
    reply.model = s.model || reply.model;
    if (s.version) reply.ccVersion = s.version;
  }

  // A question from cc-approve.js (Claude Code wants to use a tool): it shows
  // in the chat and waits for Yes / Always / No. Resolves { behavior, message }.
  async approve({ chatId, turnId, toolName, input, toolUseId }) {
    const t = this.turns.get(chatId);
    if (!t || t.turnId !== turnId) return { behavior: 'deny', message: 'This chat is no longer waiting.' };
    const { reply, s, chat, emit } = t;
    if ((chat.cc?.allowed || []).includes(toolName)) return { behavior: 'allow' };
    let part = s.tools.get(toolUseId);
    if (!part) {
      part = { type: 'tool', id: id(), callId: toolUseId || '', tool: toolName, step: 0, command: toolLine(toolName, input), why: '', status: 'asking', output: '', code: null, cwd: '', ms: 0, at: Date.now(), risky: false, cc: true };
      reply.parts.push(part);
      if (toolUseId) s.tools.set(toolUseId, part);
    }
    part.status = 'asking';
    emit();
    const answer = await new Promise((resolve) => {
      this.asks.set(part.id, { chatId, resolve });
      setTimeout(() => resolve('deny'), ASK_MS).unref();
    });
    this.asks.delete(part.id);
    if (answer === 'always') chat.cc = { ...(chat.cc || {}), allowed: [...new Set([...(chat.cc?.allowed || []), toolName])].slice(0, 40) };
    if (answer === 'deny' || answer === 'stopped') {
      part.status = 'denied';
      emit();
      return { behavior: 'deny', message: 'The user said no.' };
    }
    part.status = 'running';
    part.at = Date.now();
    emit();
    return { behavior: 'allow' };
  }

  // The user's answer in the chat: 'allow', 'always' or 'deny'. False when nothing waits for it.
  decide(chatId, toolId, decision) {
    const a = this.asks.get(toolId);
    if (!a || a.chatId !== chatId) return false;
    a.resolve(decision === 'always' ? 'always' : decision === 'deny' ? 'deny' : 'allow');
    return true;
  }
}
