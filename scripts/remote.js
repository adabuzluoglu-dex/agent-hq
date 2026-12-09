// The `agent` command on another computer: the Agent HQ servers it signs in
// to (remotes), their certificates, and asking for a password.
//
//   ~/.agent-hq/remotes.json    { current, remotes: { NAME: { url, key, keyId, who, ca, fingerprint, addedAt } } }
//   ~/.agent-hq/ca-NAME.pem     a server's own certificate authority, trusted
//                               once its fingerprint was checked (trust on first use)
//
// AGENT_HQ_CONFIG moves the folder. AGENT_HQ_URL and AGENT_HQ_KEY name a
// server without saving it (for scripts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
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

// One request with node's http/https (fetch can't take a certificate
// authority of its own): { status, headers, text, json, peer }.
export function request(url, { method = 'GET', headers = {}, body, ca, insecure = false, timeout = 20_000 } = {}) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': `agent-hq-cli (${os.platform()})`, ...headers },
      ...(u.protocol === 'https:' ? { ca: ca || undefined, rejectUnauthorized: !insecure, servername: net(u.hostname) ? undefined : u.hostname } : {}),
      timeout,
    }, (res) => {
      // (the certificate while the connection is still open)
      const peer = res.socket?.getPeerCertificate ? res.socket.getPeerCertificate(true) : null;
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // (not JSON)
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json, peer: peer && peer.raw ? peer : null });
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const net = (h) => /^[\d.]+$/.test(h) || h.includes(':');

// The server's certificate, and its authority when it made it itself:
// { selfMade, caPem, caFingerprint, fingerprint, subject, validTo, signedByCa }.
export async function inspectTls(url) {
  const got = await request(`${url}/auth/ca`, { insecure: true });
  const peer = got.peer;
  const server = peer?.raw ? new crypto.X509Certificate(peer.raw) : null;
  const out = { selfMade: false, caPem: '', caFingerprint: '', fingerprint: server?.fingerprint256 || '', subject: server?.subject?.replace(/\n/g, ', ') || '', validTo: server?.validTo || '', signedByCa: false };
  if (got.status === 200 && /BEGIN CERTIFICATE/.test(got.text)) {
    const ca = new crypto.X509Certificate(got.text);
    out.selfMade = true;
    out.caPem = got.text;
    out.caFingerprint = ca.fingerprint256;
    out.signedByCa = Boolean(server && server.checkIssued(ca) && server.verify(ca.publicKey));
  }
  return out;
}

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
