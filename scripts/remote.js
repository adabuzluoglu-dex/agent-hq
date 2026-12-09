// The `agent` command on another computer: the Agent HQ servers it signs in
// to (remotes), their certificates, and asking for a password.
//
//   ~/.agent-hq/remotes.json    { current, remotes: { NAME: { url, key, keyId, who, ca, fingerprint, addedAt } } }
//   ~/.agent-hq/ca-NAME.pem     a server's own certificate authority, trusted
//                               once its fingerprint was checked (trust on first use)
//
// AGENT_HQ_CONFIG moves the folder. AGENT_HQ_URL and AGENT_HQ_KEY name a
// server without saving it (for scripts).
import fs from 'node:fs';
import { request } from '../server/httpc.js';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export const CONFIG_DIR = process.env.AGENT_HQ_CONFIG || path.join(os.homedir(), '.agent-hq');
const FILE = path.join(CONFIG_DIR, 'remotes.json');

export function loadRemotes() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { current: typeof j.current === 'string' ? j.current : '', remotes: j.remotes && typeof j.remotes === 'object' ? j.remotes : {} };
  } catch {
    return { current: '', remotes: {} };
  }
}

export function saveRemotes(store) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  try {
    fs.chmodSync(FILE, 0o600);
  } catch {
    // (Windows)
  }
}

// "https://ai.example.com:3443/" → "https://ai.example.com:3443"
export function cleanUrl(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  return `${u.protocol}//${u.host}`;
}

// A short name for a server: its host name ("ai.example.com", "192.168.1.5").
export function nameFor(url) {
  return new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/[^\w.-]+/g, '-').slice(0, 40) || 'server';
}

// Which server a command talks to: --remote NAME|URL, else AGENT_HQ_URL,
// else the one chosen with `agent remote use`, else this PC (null).
export function pickTarget(flag) {
  const store = loadRemotes();
  if (typeof flag === 'string' && flag) {
    if (flag === 'local' || flag === 'here') return null;
    const r = store.remotes[flag];
    if (r) return { name: flag, ...r };
    const url = cleanUrl(flag);
    const known = Object.entries(store.remotes).find(([, x]) => x.url === url);
    if (known) return { name: known[0], ...known[1] };
    return { name: nameFor(url), url, key: process.env.AGENT_HQ_KEY || '', ca: '' };
  }
  if (process.env.AGENT_HQ_URL) {
    const url = cleanUrl(process.env.AGENT_HQ_URL);
    const known = Object.entries(store.remotes).find(([, x]) => x.url === url);
    return { name: known?.[0] || nameFor(url), ...(known?.[1] || {}), url, key: process.env.AGENT_HQ_KEY || known?.[1]?.key || '', ca: process.env.AGENT_HQ_CA || known?.[1]?.ca || '' };
  }
  if (store.current && store.remotes[store.current]) return { name: store.current, ...store.remotes[store.current] };
  return null;
}

// ---------- talking to a server before its certificate is trusted ----------

// (request: one request with node's http/https, a certificate authority of
// its own; inspectTls: the server's certificate and its authority)
export { inspectTls, request } from '../server/httpc.js';

// Does the operating system already trust this server's certificate (a
// public one: Let's Encrypt, Cloudflare)?
export async function trustedAlready(url) {
  try {
    await request(`${url}/healthz`, { timeout: 8000 });
    return true;
  } catch (err) {
    if (/certificate|self.signed|CERT|unable to verify/i.test(`${err.code} ${err.message}`)) return false;
    throw err;
  }
}

export function saveCa(name, pem) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(CONFIG_DIR, `ca-${name.replace(/[^\w.-]+/g, '-')}.pem`);
  fs.writeFileSync(file, pem, { mode: 0o644 });
  return file;
}

// ---------- asking ----------

export function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// A password: what's typed isn't shown.
export function askHidden(question) {
  if (!process.stdin.isTTY) return ask(question);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) process.stderr.write(s);
      else if (s.includes('\n') || s.includes('\r')) process.stderr.write('\n');
    };
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}
