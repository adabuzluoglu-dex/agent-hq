// Agent HQ itself beside the window. It is the same as in the .zip package:
// its own Node.js, started by its own launcher (scripts/launch.js), which
// knows what to say when it can't start. The window's process id goes along,
// so that Agent HQ stops when the window's program is gone, whatever happens.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Can we have this port? Not when something answers there, nor when it can't
// be listened on. (Both are asked: Windows lets two programs listen when one
// is open to the network and the other only to this PC.)
export const portFree = async (port) => {
  const taken = await new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const end = (yes) => (s.destroy(), resolve(yes));
    s.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1000, () => end(false));
  });
  return !taken && new Promise((resolve) => {
    const s = net.createServer().once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
};

// Emits 'up' (it answers), 'gone' (stopped on purpose: Settings › Stop Agent HQ), 'failed' (text).
export class Server extends EventEmitter {
  constructor({ app, node, dataDir, port }) {
    super();
    Object.assign(this, { app, node, dataDir, port, stopping: false, falls: [] });
  }

  get base() {
    return `http://127.0.0.1:${this.port}`;
  }

  token() {
    try {
      return fs.readFileSync(path.join(this.dataDir, 'access-token'), 'utf8').trim();
    } catch {
      return '';
    }
  }

  request(pathname, opts = {}) {
    return fetch(this.base + pathname, { signal: AbortSignal.timeout(3000), ...opts, headers: { 'Content-Type': 'application/json', 'X-Access-Token': this.token(), ...opts.headers } });
  }

  // Is an Agent HQ answering there (this one, or another)?
  async answers() {
    try {
      return (await (await this.request('/healthz')).json()).version !== undefined;
    } catch {
      return false;
    }
  }

  env() {
    const env = { ...process.env, DATA_DIR: this.dataDir, PORT: String(this.port), AGENT_HQ_OWNER_PID: String(process.pid) };
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[k];
    // (opened from the Finder or a menu, not a terminal: without the folders where Ollama, ffmpeg and the like are)
    if (process.platform !== 'win32') {
      const has = (env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin').split(':');
      env.PATH = [...has, ...['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')].filter((d) => !has.includes(d))].join(':');
    }
    return env;
  }

  async start() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const said = await new Promise((resolve) => {
      let out = '';
      const p = spawn(this.node, [path.join(this.app, 'scripts', 'launch.js'), 'start', '--no-open'], { cwd: this.app, env: this.env(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('error', (err) => resolve({ code: 1, out: err.message }));
      p.on('exit', (code) => resolve({ code, out }));
    });
    if (this.stopping) return;
    if (said.code !== 0) return void this.emit('failed', said.out.replace(/^Starting Agent HQ\.*/m, '').trim());
    this.emit('up');
    this.follow();
  }

  // Its live events, only for whether it goes: stopped on purpose, starting
  // again by itself (the iPad setting), or fallen, and then it's started again.
  async follow() {
    let why = '';
    try {
      const res = await fetch(`${this.base}/api/events`, { headers: { 'X-Access-Token': this.token() } });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop();
        for (const b of blocks) {
          if (/^event: closing$/m.test(b)) why = /"restart":true/.test(b) ? 'restart' : 'stop';
        }
      }
    } catch {
      // (it went away)
    }
    if (this.stopping) return;
    if (why === 'stop') return void this.emit('gone');
    for (let i = 0; i < (why === 'restart' ? 120 : 6); i++) {
      await sleep(500);
      if (this.stopping) return;
      if (await this.answers()) return void this.follow();
    }
    // five falls in two minutes: it won't come back by itself
    this.falls = [...this.falls.filter((t) => Date.now() - t < 120_000), Date.now()];
    if (this.falls.length >= 5) return void this.emit('failed', this.log());
    await this.start();
  }

  log(lines = 12) {
    try {
      return fs.readFileSync(path.join(this.dataDir, 'agent-hq.log'), 'utf8').trim().split(/\r?\n/).slice(-lines).join('\n');
    } catch {
      return '';
    }
  }

  // Asks whatever Agent HQ is there to stop, and waits until it has.
  async stop(ms = 15_000) {
    this.stopping = true;
    await this.request('/api/quit', { method: 'POST', body: '{}' }).catch(() => {});
    for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await portFree(this.port)) return true;
    return false;
  }
}
