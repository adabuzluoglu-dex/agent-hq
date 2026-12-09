// Checks of Agent HQ as a server other devices connect to: accounts,
// passwords, roles, sessions, the second step (TOTP), lock-outs, the allowed
// addresses (server/access.js); the server's own HTTPS certificates
// (server/tls.js); and then, end to end against a real Agent HQ and a pretend
// Ollama: the sign-in page, who may do what, the Server page's API, the model
// gateway (OpenAI's and Ollama's ways, keys, model lists, limits), /metrics,
// HTTPS, and the `agent` command signing in from "another computer"
// (scripts/remote.js). Run by `npm run check`.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Access, AccessError, base32, checkPassword, cleanIp, deviceName, fromBase32, hashPassword, isLoopback, parseRange, rank, totpCode, totpStep } from '../server/access.js';
import { Tls, TlsError } from '../server/tls.js';
import { tailFile } from '../server/monitor.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-server-'));
// (the `agent` command's list of servers: here, not in the home folder)
process.env.AGENT_HQ_CONFIG = path.join(tmp, 'cli');
delete process.env.AGENT_HQ_URL;
delete process.env.AGENT_HQ_KEY;
delete process.env.AGENT_HQ_CA;
const { cleanUrl, inspectTls, loadRemotes, nameFor, pickTarget, request, saveRemotes } = await import('./remote.js');
const { remoteFlag, targetFor } = await import('./agent.js');

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const throws = (fn, key, what) => {
  try {
    fn();
    ok(false, `${what}: no error`);
  } catch (err) {
    ok(err instanceof AccessError && err.message === key, `${what}: ${err.message} (wanted ${key})`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the small pieces ----------
{
  const h = hashPassword('correct-horse-9');
  ok(checkPassword('correct-horse-9', h) && !checkPassword('correct-horse-8', h) && !checkPassword('x', {}), 'a password is checked against its scrypt hash');
  ok(hashPassword('same', 'a'.repeat(32)).hash === hashPassword('same', 'a'.repeat(32)).hash && hashPassword('same').salt !== hashPassword('same').salt, 'the same salt gives the same hash; a new salt every time');
  // RFC 6238's SHA-1 example: "12345678901234567890" at 59 seconds is 94287082
  const secret = base32(Buffer.from('12345678901234567890'));
  ok(secret === 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' && fromBase32(secret).toString() === '12345678901234567890', `base32 both ways (${secret})`);
  ok(totpCode(secret, 1) === '287082', `the RFC 6238 example code (${totpCode(secret, 1)})`);
  ok(totpStep(secret, '287082', 59_000) === 1 && totpStep(secret, '287 082', 60_000) === 1 && totpStep(secret, '287082', 120_000) === -1 && totpStep(secret, 'abc', 59_000) === -1, 'a code is good for its 30 seconds and the ones next to them');
  ok(cleanIp('::ffff:192.168.1.5') === '192.168.1.5' && cleanIp('::1') === '::1', 'IPv4 addresses written the IPv6 way');
  ok(isLoopback('127.0.0.1') && isLoopback('::ffff:127.0.0.1') && isLoopback('127.0.0.2') && isLoopback('::1') && !isLoopback('10.0.0.1'), 'this PC\'s own addresses');
  const pr = (s) => parseRange(s)?.text ?? null;
  ok(pr('192.168.1.0/24') === '192.168.1.0/24' && pr('10.1.2.3') === '10.1.2.3' && pr('10.1.2.3/32') === '10.1.2.3' && pr('fd7a:115c:a1e0::/48') === 'fd7a:115c:a1e0::/48', 'ranges and single addresses');
  ok([pr('10.0.0.0/33'), pr('300.1.1.1'), pr('10.0.0.0/8/1'), pr('host.lan'), pr('10.0.0.0/x'), pr('')].every((x) => x === null), 'what isn\'t an address or a range is refused');
  ok(rank('api') < rank('viewer') && rank('viewer') < rank('operator') && rank('operator') < rank('admin'), 'roles in order');
  ok(deviceName('agent-hq-cli/1.0') === 'agent command' && deviceName('curl/8.4.0') === 'curl' && deviceName('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1') === 'Safari · iPad' && deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36 Edg/120.0') === 'Edge · Windows', 'devices named from their user agents');
  const log = path.join(tmp, 'some.log');
  fs.writeFileSync(log, Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') + '\n');
  ok(JSON.stringify(tailFile(log, 3).lines) === '["line 47","line 48","line 49"]' && tailFile(path.join(tmp, 'none.log')).lines.length === 0, 'the last lines of a log');
}

// ---------- accounts, sessions, keys (server/access.js) ----------
{
  const dir = path.join(tmp, 'access');
  const notes = [];
  const access = new Access({ dataDir: dir, ownerCode: () => 'owner-code-1', notify: (t, x) => notes.push(x) });
  throws(() => access.addUser({ name: 'x', password: 'long-enough-1' }), 'access.badName', 'a one-letter name');
  throws(() => access.addUser({ name: 'ada', password: 'short' }), 'access.shortPassword', 'a short password');
  throws(() => access.addUser({ name: 'ada', password: 'long-enough-1', role: 'api' }), 'access.badRole', 'people aren\'t API keys');
  const boss = access.addUser({ name: 'boss', password: 'boss-password-1', role: 'admin' }, 'test');
  const ada = access.addUser({ name: 'Ada', password: 'correct-horse-9', role: 'operator' }, 'test');
  throws(() => access.addUser({ name: 'ADA', password: 'correct-horse-9' }), 'access.nameTaken', 'names are one of a kind, whatever the case');
  ok(access.userList().length === 2 && !JSON.stringify(access.userList()).includes('hash'), 'the list of people says nothing about their passwords');

  // signing in
  const ip = '203.0.113.5';
  const got = access.login({ name: 'ada', password: 'correct-horse-9', ip, ua: 'curl/8' });
  ok(got.who.name === 'Ada' && got.who.role === 'operator' && got.session.includes('.'), 'signing in with a name and password, any case');
  ok(notes.some((n) => n.includes('203.0.113.5')), 'a sign-in from a new address is a notification');
  const who = access.identify({ session: got.session });
  ok(who?.name === 'Ada' && who.kind === 'user' && who.sessionId, 'the session cookie says who it is');
  ok(!access.identify({ session: `${got.session.split('.')[0]}.wrong` }) && !access.identify({ session: 'nonsense' }), 'a session with the wrong secret is nobody');
  ok(access.identify({ token: 'owner-code-1' })?.kind === 'owner' && !access.identify({ token: 'owner-code-2' }), 'the access code is the owner');
  throws(() => access.login({ name: 'ada', password: 'wrong-password', ip }), 'access.wrong', 'a wrong password');
  throws(() => access.login({ name: 'nobody', password: 'wrong-password', ip }), 'access.wrong', 'a name that isn\'t there says the same');
  const owner = access.login({ name: '', password: 'owner-code-1', ip });
  ok(owner.who.kind === 'owner' && owner.who.role === 'admin', 'the access code signs in as the owner');

  // too many wrong passwords: the name from that address waits, other addresses don't
  const bad = '198.51.100.7';
  for (let i = 0; i < 5; i++) {
    try {
      access.login({ name: 'boss', password: `nope-${i}-xxxx`, ip: bad });
    } catch {
      // (wrong)
    }
  }
  throws(() => access.login({ name: 'boss', password: 'boss-password-1', ip: bad }), 'access.locked', 'after 5 wrong passwords the right one waits too');
  ok(access.login({ name: 'boss', password: 'boss-password-1', ip: '198.51.100.8' }).who.name === 'boss', 'another address still signs in');
  ok(access.lockouts().some((l) => l.ip === bad && l.name === 'boss'), 'the lock-out is listed');
  for (let i = 0; i < 12; i++) access.failed('127.0.0.1', 'boss');
  ok(!access.locked('127.0.0.1', 'boss'), 'this PC is never locked out');
  access.unlock('*');
  ok(!access.lockouts().length && access.login({ name: 'boss', password: 'boss-password-1', ip: bad }).who.name === 'boss', 'unlocked');

  // the second step
  const two = access.startTwoStep(ada.id);
  ok(two.uri.startsWith('otpauth://totp/') && two.uri.includes(two.secret), 'the authenticator app\'s link');
  throws(() => access.confirmTwoStep(ada.id, '000000' === totpCode(two.secret) ? '111111' : '000000'), 'access.wrongCode', 'a wrong first code');
  const step = Math.floor(Date.now() / 30_000);
  ok(access.confirmTwoStep(ada.id, totpCode(two.secret, step)) === true, 'the first right code turns it on');
  throws(() => access.login({ name: 'ada', password: 'correct-horse-9', ip }), 'access.needCode', 'now a code is needed');
  throws(() => access.login({ name: 'ada', password: 'correct-horse-9', code: totpCode(two.secret, step), ip }), 'access.wrongCode', 'a code works once');
  ok(access.login({ name: 'ada', password: 'correct-horse-9', code: totpCode(two.secret, step + 1), ip }).who.name === 'Ada', 'the next code signs in');
  access.unlock('*');

  // a new password ends the other sessions
  const keep = access.login({ name: 'boss', password: 'boss-password-1', ip });
  const other = access.login({ name: 'boss', password: 'boss-password-1', ip: '198.51.100.9' });
  access.updateUser(boss.id, { password: 'boss-password-2', keepSession: keep.session.split('.')[0] }, 'boss');
  ok(access.identify({ session: keep.session }) && !access.identify({ session: other.session }), 'a new password signs out everywhere else');
  // the last admin stays
  throws(() => access.updateUser(boss.id, { role: 'operator' }), 'access.lastAdmin', 'the last admin can\'t become an operator');
  throws(() => access.removeUser(boss.id), 'access.lastAdmin', 'the last admin can\'t go');
  throws(() => access.updateUser(boss.id, { disabled: true }), 'access.lastAdmin', 'the last admin can\'t be switched off');

  // API keys
  throws(() => access.createKey({ name: 'too much', role: 'admin' }, { role: 'operator', name: 'Ada' }), 'access.denied', 'nobody makes a key that can do more than they can');
  const k = access.createKey({ name: 'robot', role: 'api', models: 'qwen3, llama3.2:3b', rpm: 2 }, { role: 'admin', name: 'boss' });
  ok(k.key.startsWith('ahq_') && k.prefix.endsWith('…') && !JSON.stringify(access.keyList()).includes(k.key), 'a key is shown once, and only its hash is kept');
  const kw = access.identify({ key: k.key });
  ok(kw?.kind === 'key' && kw.role === 'api' && access.identify({ token: k.key })?.keyId === k.id, 'the key says who it is (also as a bearer token)');
  ok(access.modelAllowed(kw, 'qwen3:8b') && access.modelAllowed(kw, 'llama3.2:3b') && !access.modelAllowed(kw, 'llama3.2:1b') && !access.modelAllowed(kw, 'gemma3'), 'a key\'s models: a name without a tag means every tag');
  ok(access.rateOk(kw) && access.rateOk(kw) && !access.rateOk(kw), 'requests a minute');
  const mine = access.createKey({ name: 'ada\'s', role: 'operator', userId: ada.id }, { role: 'operator', name: 'Ada' });
  ok(access.identify({ key: mine.key })?.role === 'operator', 'a key of one\'s own');
  access.addUser({ name: 'second-admin', password: 'second-admin-1', role: 'admin' });
  access.updateUser(ada.id, { disabled: true });
  ok(!access.identify({ key: mine.key }), 'someone switched off: their keys stop too');
  access.keys.find((x) => x.id === k.id).expiresAt = Date.now() - 1000;
  ok(!access.identify({ key: k.key }), 'an expired key is nobody');
  access.revokeKey(mine.id, 'boss');
  ok(!access.keyList().some((x) => x.id === mine.id), 'a revoked key is gone');

  // the allowed addresses
  throws(() => access.setSettings({ allow: ['10.0.0.0/8', 'not-a-range'] }), 'access.badRange', 'a list with something that isn\'t a range');
  throws(() => access.setSettings({ remoteAdmin: true }), 'access.onlyHere', 'commands from elsewhere are switched on here only');
  access.setSettings({ allow: ['192.168.0.0/16', 'fd00::/8'] });
  ok(access.ipAllowed('192.168.4.20') && access.ipAllowed('::ffff:192.168.4.20') && access.ipAllowed('fd00::5') && !access.ipAllowed('10.0.0.5') && access.ipAllowed('127.0.0.1'), 'only the allowed addresses (and this PC)');
  ok(access.wouldAllow(['10.0.0.0/8'], '10.2.3.4') && !access.wouldAllow(['10.0.0.0/8'], '192.168.1.1') && access.wouldAllow([], '192.168.1.1') && access.wouldAllow(['10.0.0.0/8'], '::1'), 'would a list still let me in?');
  access.setSettings({ allow: [], https: { port: 4443 } });
  ok(access.settings.https.port === 4443 && access.settings.https.on === false && access.settings.gateway.on === true, 'settings change one part at a time');

  // the audit log, and everything is still there after a restart
  ok(access.auditTail({ q: 'login-failed boss' }).length >= 5 && access.auditTail({ limit: 3 }).length === 3, 'the audit log, newest first, searchable');
  access.flush();
  if (process.platform !== 'win32') ok((fs.statSync(path.join(dir, 'access.json')).mode & 0o777) === 0o600, 'only the owner may read the accounts file');
  const again = new Access({ dataDir: dir, ownerCode: () => '' });
  ok(again.users.length === 3 && again.identify({ session: keep.session })?.name === 'boss' && again.users.find((u) => u.name === 'Ada').totp?.on, 'people, sessions and the second step are kept');
}

// ---------- the server's own certificates (server/tls.js) ----------
{
  const tls = new Tls({ dataDir: path.join(tmp, 'tls') });
  const settings = { cert: 'self', names: ['hq.example.com', '203.0.113.9'] };
  const m = tls.material(settings);
  const cert = new crypto.X509Certificate(m.cert);
  const ca = new crypto.X509Certificate(m.ca);
  ok(m.source === 'self' && m.fresh && cert.verify(ca.publicKey) && cert.checkIssued(ca), 'the server\'s certificate is signed by its own authority');
  ok(ca.ca && !cert.ca, 'the authority is a CA, the server\'s certificate isn\'t');
  ok(cert.checkHost('hq.example.com') && cert.checkHost('localhost') && cert.checkIP('203.0.113.9') && cert.checkIP('127.0.0.1') && !cert.checkHost('other.example.com'), `it covers this server's names and addresses (${cert.subjectAltName})`);
  ok(new Date(cert.validTo) - Date.now() > 390 * 86400_000 && new Date(cert.validTo) - Date.now() < 400 * 86400_000, 'a certificate for 397 days (what browsers accept)');
  const m2 = tls.material(settings);
  ok(!m2.fresh && m2.fingerprint === m.fingerprint, 'the same certificate next time');
  const m3 = tls.material({ cert: 'self', names: [...settings.names, 'ai.example.org'] });
  ok(m3.fresh && m3.fingerprint !== m.fingerprint && m3.caFingerprint === m.caFingerprint, 'a new name: a new certificate from the same authority');
  ok(new Tls({ dataDir: path.join(tmp, 'tls') }).caCert() === m.ca, 'the authority is kept');
  try {
    tls.material({ cert: 'files', certFile: path.join(tmp, 'none.pem'), keyFile: path.join(tmp, 'none.key') });
    ok(false, 'missing certificate files: no error');
  } catch (err) {
    ok(err instanceof TlsError && err.message === 'tls.noFiles', `missing certificate files (${err.message})`);
  }
  fs.writeFileSync(path.join(tmp, 'c.pem'), m3.cert);
  fs.writeFileSync(path.join(tmp, 'k.pem'), m.key);
  try {
    tls.material({ cert: 'files', certFile: path.join(tmp, 'c.pem'), keyFile: path.join(tmp, 'k.pem') });
    ok(false, 'a key that isn\'t the certificate\'s: no error');
  } catch (err) {
    ok(err.message === 'tls.badFiles', `a key that isn't the certificate's (${err.message})`);
  }
  fs.writeFileSync(path.join(tmp, 'k.pem'), m3.key);
  const own = tls.material({ cert: 'files', certFile: path.join(tmp, 'c.pem'), keyFile: path.join(tmp, 'k.pem') });
  ok(own.source === 'files' && own.fingerprint === m3.fingerprint, 'a certificate of one\'s own (from files)');
}

// ---------- which server the `agent` command talks to ----------
{
  ok(cleanUrl('192.168.1.5:3000/') === 'http://192.168.1.5:3000' && cleanUrl('https://ai.example.com:3443/x?y') === 'https://ai.example.com:3443' && cleanUrl('') === '', 'a server\'s address, written one way');
  ok(nameFor('https://ai.example.com:3443') === 'ai.example.com' && nameFor('http://[fd7a::1]:3000') === 'fd7a-1', 'a server\'s short name');
  ok(JSON.stringify(remoteFlag(['list', '--remote', 'box'])) === '{"argv":["list"],"flag":"box"}' && JSON.stringify(remoteFlag(['--remote=box', 'ps'])) === '{"argv":["ps"],"flag":"box"}' && remoteFlag(['ps']).flag === '', '--remote anywhere on the line');
  ok(targetFor(['status']) === null, 'nothing chosen: this PC');
  saveRemotes({ current: 'box', remotes: { box: { url: 'https://box.lan:3443', key: 'ahq_x', who: { name: 'ada', role: 'operator' } }, nas: { url: 'http://192.168.1.9:3000', key: 'ahq_y' } } });
  ok(loadRemotes().current === 'box', 'the list of servers is kept');
  if (process.platform !== 'win32') ok((fs.statSync(path.join(process.env.AGENT_HQ_CONFIG, 'remotes.json')).mode & 0o777) === 0o600, 'only the owner may read the list (it holds keys)');
  ok(targetFor(['status'])?.url === 'https://box.lan:3443', 'the chosen server');
  ok(targetFor(['ps', '--remote', 'nas'])?.key === 'ahq_y' && targetFor(['ps', '--remote', 'http://192.168.1.9:3000/'])?.name === 'nas', '--remote by name or by address');
  ok(targetFor(['ps', '--remote', 'local']) === null && targetFor(['login', 'x']) === null && targetFor(['remote', 'list']) === null, '--remote local, and the commands about this computer');
  process.env.AGENT_HQ_URL = 'http://10.0.0.7:3000';
  process.env.AGENT_HQ_KEY = 'ahq_env';
  ok(pickTarget('')?.url === 'http://10.0.0.7:3000' && pickTarget('')?.key === 'ahq_env' && pickTarget('nas')?.key === 'ahq_y', 'AGENT_HQ_URL and AGENT_HQ_KEY (but --remote first)');
  delete process.env.AGENT_HQ_URL;
  delete process.env.AGENT_HQ_KEY;
  saveRemotes({ current: '', remotes: {} });
}

// ---------- end to end: a pretend Ollama ----------
const MODELS = ['qwen3:4b', 'qwen3:8b', 'llama3.2:3b'];
const ollama = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', async () => {
    const send = (o, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    const raw = Buffer.concat(chunks).toString('utf8');
    const q = raw ? JSON.parse(raw) : {};
    const u = req.url.split('?')[0];
    if (u === '/api/version') return send({ version: '0.30.0' });
    if (u === '/api/tags') return send({ models: MODELS.map((name) => ({ name, model: name, size: 2e9, details: {} })) });
    if (u === '/api/ps') return send({ models: [] });
    if (u === '/v1/models') return send({ object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'library' })) });
    if (u === '/api/chat') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      for (const w of ['Hello', ' there']) res.write(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: w }, done: false })}\n`);
      return res.end(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 11, eval_count: 7 })}\n`);
    }
    if (u === '/v1/chat/completions') {
      if (q.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {} , finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      return send({ id: 'x', object: 'chat.completion', model: q.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Hi!' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } });
    }
    if (u === '/api/pull') return send({ status: 'success' });
    send({ error: 'unknown' }, 404);
  });
});
await new Promise((r) => ollama.listen(0, '127.0.0.1', r));

const data = path.join(tmp, 'data');
fs.mkdirSync(data);
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ localUrl: `http://127.0.0.1:${ollama.address().port}`, autoSetup: false, own: { on: false } }));
const port = 4500 + Math.floor(Math.random() * 400);
const httpsPort = port + 500;
const OWNER = 'owner-code-123456';
// (0.0.0.0: so another address of this computer can play "another computer")
const env = { ...process.env, PORT: String(port), HOST: '0.0.0.0', DATA_DIR: data, ACCESS_TOKEN: OWNER, AGENTHQ_NO_AUTOSETUP: '1', NO_COLOR: '1' };
const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env, stdio: 'ignore' });
const BASE = `http://127.0.0.1:${port}`;

// A request from this PC, or (with `ip`) from another device through a proxy
// on this PC: the server takes the proxy's word for the address.
async function call(p, { method = 'GET', body, ip = '', cookie = '', key = '', headers = {} } = {}) {
  const h = { ...headers };
  if (ip) h['X-Forwarded-For'] = ip;
  if (cookie) h.Cookie = cookie;
  if (key) h.Authorization = `Bearer ${key}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(`${BASE}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // (not JSON)
  }
  return { status: r.status, json, text, headers: r.headers };
}
async function signIn(name, password, ip, extra = {}) {
  const r = await call('/auth/login', { method: 'POST', body: { name, password, ...extra }, ip });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { ...r, cookie };
}
const agentCli = (args, cliEnv = {}) =>
  new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(ROOT, 'scripts', 'agent.js'), ...args], { env: { ...process.env, PORT: String(port), NO_COLOR: '1', ...cliEnv }, timeout: 60_000, cwd: tmp }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
    child.stdin.end();
  });
const show = (r) => `exit ${r.code}; ${r.stdout.slice(0, 400)} | ${r.stderr.slice(-400)}`.replace(/\n/g, '⏎');

try {
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    up = await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false);
    if (!up) await sleep(250);
  }
  ok(up, 'Agent HQ started');
  const ip = '203.0.113.7';

  // ---- before signing in ----
  let r = await call('/healthz', { ip: '192.0.2.99' });
  ok(r.status === 200 && r.json?.ok && !('host' in r.json), '/healthz answers anyone, and says nothing private');
  r = await call('/api/state', { ip });
  ok(r.status === 401 && r.json?.error === 'auth.required', 'another device needs to sign in');
  r = await call('/', { ip });
  ok(r.status === 302 && r.headers.get('location') === '/login.html', `the HQ itself sends it to the sign-in page (${r.status} ${r.headers.get('location')})`);
  for (const f of ['/login.html', '/js/login.js', '/js/i18n.js', '/locales/tr.json', '/style.css']) {
    r = await call(f, { ip });
    ok(r.status === 200 && r.text.length > 100, `${f} without signing in`);
  }
  r = await call('/api/state');
  ok(r.status === 200, 'this PC needs no sign-in');
  r = await call('/auth/me', { ip });
  ok(r.json?.signedIn === false && r.json.accounts === false && r.json.remote === true, 'who am I: nobody yet, no accounts yet');

  // ---- people, made on this PC ----
  for (const [name, role, password] of [['boss', 'admin', 'boss-password-1'], ['ada', 'operator', 'correct-horse-9'], ['vic', 'viewer', 'viewer-password-1']]) {
    r = await call('/api/server/users', { method: 'POST', body: { name, role, password } });
    ok(r.status === 201 && r.json?.name === name, `${name} (${role}) added (${r.status} ${r.text.slice(0, 80)})`);
  }
  r = await call('/auth/login', { method: 'POST', body: { name: 'boss', password: 'wrong-password' }, ip });
  ok(r.status === 401 && r.json?.error === 'access.wrong', 'a wrong password');
  const boss = await signIn('boss', 'boss-password-1', ip);
  ok(boss.status === 200 && /^hq_session=/.test(boss.cookie) && /HttpOnly/.test(boss.headers.get('set-cookie')) && /SameSite=Strict/i.test(boss.headers.get('set-cookie')), 'signed in: an HttpOnly, SameSite cookie');
  const ada = await signIn('ada', 'correct-horse-9', ip);
  const vic = await signIn('vic', 'viewer-password-1', ip);
  const owner = await signIn('', OWNER, ip);
  ok(owner.status === 200 && owner.json?.who?.kind === 'owner', 'the access code signs in as the owner');
  r = await call('/auth/me', { ip, cookie: ada.cookie });
  ok(r.json?.signedIn && r.json.who.name === 'ada' && r.json.who.role === 'operator' && !r.json.here && !r.json.mayCommand, 'who am I: ada, an operator, from elsewhere, no commands');

  // ---- who may do what ----
  r = await call('/api/state', { ip, cookie: vic.cookie });
  ok(r.status === 200, 'a viewer sees the HQ');
  r = await call('/api/team/tasks', { method: 'POST', body: { prompt: 'hi' }, ip, cookie: vic.cookie });
  ok(r.status === 403 && r.json?.error === 'auth.readOnly', 'a viewer changes nothing');
  r = await call('/api/server', { ip, cookie: ada.cookie });
  ok(r.status === 403 && r.json?.error === 'auth.adminOnly', 'the Server page is for admins');
  r = await call('/api/me', { ip, cookie: vic.cookie });
  ok(r.status === 200 && r.json?.who?.name === 'vic', 'everyone sees their own account');
  r = await call('/api/terminal/run', { method: 'POST', body: { command: 'echo hi' }, ip, cookie: boss.cookie });
  ok(r.status === 403 && r.json?.error === 'term.onlyHere', 'an admin elsewhere runs no commands (unless that\'s switched on here)');
  r = await call('/api/state', { ip, headers: { Origin: 'https://evil.example' }, cookie: boss.cookie });
  ok(r.status === 403, 'requests from other sites are refused');

  // ---- the Server page ----
  r = await call('/api/server', { ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json?.you?.ip === ip && r.json.you.name === 'boss' && r.json.you.mayCommand === false && r.json.counts.users === 3 && r.json.listen.http.lan === true, `the Server page's overview (${r.text.slice(0, 120)})`);
  r = await call('/api/server/settings', { method: 'PUT', body: { remoteAdmin: true }, ip, cookie: boss.cookie });
  ok(r.status === 403 && r.json?.error === 'access.onlyHere', 'commands from elsewhere are switched on at this PC only');
  r = await call('/api/server/settings', { method: 'PUT', body: { allow: ['10.0.0.0/8'] }, ip, cookie: boss.cookie });
  ok(r.status === 409 && r.json?.error === 'access.wouldLockOut', 'nobody locks themselves out');
  r = await call('/api/server/settings', { method: 'PUT', body: { allow: ['203.0.113.0/24'] }, ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json?.settings?.allow?.[0] === '203.0.113.0/24', 'only some addresses may connect');
  r = await call('/api/state', { ip: '198.51.100.20', cookie: boss.cookie });
  ok(r.status === 403 && /may not connect/.test(r.text), 'another address is turned away');
  r = await call('/api/server/settings', { method: 'PUT', body: { allow: [] } });
  ok(r.status === 200 && !r.json.settings.allow.length, 'this PC may always change it back');
  r = await call('/api/server/users/boss', { method: 'DELETE', ip, cookie: boss.cookie });
  ok(r.status === 409 && r.json?.error === 'access.lastAdmin', 'the last admin stays');
  r = await call('/api/server/qr?text=https://hq.example:3443/', { ip, cookie: boss.cookie });
  ok(r.status === 200 && /^<svg/.test(r.json?.svg || ''), 'a QR code for an address');
  r = await call('/api/server/metrics', { ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json && typeof r.json === 'object', 'the processor and memory history');
  r = await call('/api/server/logs?file=app&lines=50', { ip, cookie: boss.cookie });
  ok(r.status === 200 && Array.isArray(r.json?.lines), 'the app\'s log');
  r = await call('/api/server/sessions', { ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json.filter((s) => s.current).length === 1 && r.json.some((s) => s.who === 'ada'), 'who is signed in, and which one is me');

  // ---- lock-outs ----
  const bad = '203.0.113.66';
  for (let i = 0; i < 5; i++) await call('/auth/login', { method: 'POST', body: { name: 'ada', password: `wrong-${i}-xxxx` }, ip: bad });
  r = await call('/auth/login', { method: 'POST', body: { name: 'ada', password: 'correct-horse-9' }, ip: bad });
  ok(r.status === 429 && r.json?.error === 'access.locked', 'after 5 wrong passwords that address waits');
  r = await call('/api/server/lockouts', { ip, cookie: boss.cookie });
  const lock = r.json?.find?.((l) => l.ip === bad);
  ok(lock?.name === 'ada', 'the Server page lists it');
  r = await call(`/api/server/lockouts/${encodeURIComponent(lock?.id || '')}`, { method: 'DELETE', ip, cookie: boss.cookie });
  r = await call('/auth/login', { method: 'POST', body: { name: 'ada', password: 'correct-horse-9' }, ip: bad });
  ok(r.status === 200, 'unlocked from the Server page');

  // ---- the second step, from one's own account ----
  r = await call('/api/me/two-step/start', { method: 'POST', body: {}, ip, cookie: vic.cookie });
  const secret = r.json?.secret;
  ok(r.status === 200 && secret && /^<svg/.test(r.json.qr), 'the second step: a secret and its QR code');
  const step = Math.floor(Date.now() / 30_000);
  r = await call('/api/me/two-step/confirm', { method: 'POST', body: { code: totpCode(secret, step) }, ip, cookie: vic.cookie });
  ok(r.status === 200, 'the first code turns it on');
  r = await call('/auth/login', { method: 'POST', body: { name: 'vic', password: 'viewer-password-1' }, ip });
  ok(r.status === 401 && r.json?.error === 'access.needCode', 'now signing in needs a code');
  r = await call('/auth/login', { method: 'POST', body: { name: 'vic', password: 'viewer-password-1', code: totpCode(secret, step + 1) }, ip });
  ok(r.status === 200, 'with the next code it signs in');
  r = await call('/api/me/password', { method: 'POST', body: { old: 'wrong-password', password: 'viewer-password-2' }, ip, cookie: vic.cookie });
  ok(r.status === 401, 'a new password needs the old one');
  r = await call('/api/me/password', { method: 'POST', body: { old: 'viewer-password-1', password: 'viewer-password-2' }, ip, cookie: vic.cookie });
  ok(r.status === 200, 'a new password');
  r = await call('/api/me', { ip, cookie: vic.cookie });
  ok(r.status === 200, 'the session that changed it stays signed in');

  // ---- the model gateway ----
  r = await call('/v1/models', { ip });
  ok(r.status === 401 && r.json?.error?.type === 'invalid_api_key' && /Bearer/.test(r.headers.get('www-authenticate') || ''), 'the gateway needs a key');
  r = await call('/api/server/keys', { method: 'POST', body: { name: 'robot', role: 'api', models: 'qwen3', rpm: 5 }, ip, cookie: boss.cookie });
  const robot = r.json?.key;
  ok(r.status === 201 && robot?.startsWith('ahq_'), 'an API key for a program');
  r = await call('/api/state', { ip, key: robot });
  ok(r.status === 403 && r.json?.error === 'auth.apiOnly', 'an API key is for the models only');
  r = await call('/v1/models', { ip, key: robot });
  const ids = (r.json?.data || []).map((m) => m.id);
  ok(r.status === 200 && ids.length === 2 && ids.every((x) => x.startsWith('qwen3:')), `the key sees only its models (${ids})`);
  r = await call('/v1/chat/completions', { method: 'POST', body: { model: 'llama3.2:3b', messages: [{ role: 'user', content: 'hi' }] }, ip, key: robot });
  ok(r.status === 403 && r.json?.error?.type === 'model_not_allowed', 'nor uses any other');
  r = await call('/v1/chat/completions', { method: 'POST', body: { model: 'qwen3:8b', messages: [{ role: 'user', content: 'hi' }] }, ip, key: robot });
  ok(r.status === 200 && r.json?.choices?.[0]?.message?.content === 'Hi!', 'OpenAI\'s way: an answer');
  r = await call('/ollama/api/chat', { method: 'POST', body: { model: 'qwen3:4b', messages: [{ role: 'user', content: 'hi' }] }, ip, key: robot });
  ok(r.status === 200 && r.text.trim().split('\n').length === 3 && /Hello/.test(r.text), 'Ollama\'s way: the answer as it comes');
  r = await call('/ollama/api/pull', { method: 'POST', body: { model: 'qwen3:14b' }, ip, key: robot });
  ok(r.status === 403, 'an API key downloads no models');
  r = await call('/v1/chat/completions', { method: 'POST', body: { model: 'qwen3:8b', messages: [] }, ip, key: robot });
  r = await call('/v1/chat/completions', { method: 'POST', body: { model: 'qwen3:8b', messages: [] }, ip, key: robot });
  ok(r.status === 429 && r.json?.error?.type === 'rate_limit_exceeded' && r.headers.get('retry-after'), `five requests a minute, then it waits (${r.status})`);
  r = await call('/api/server/gateway', { ip, cookie: boss.cookie });
  const row = r.json?.keys?.find?.((k) => k.name === 'robot');
  ok(r.status === 200 && row && row.today >= 12 + 18, `what each key used today (${JSON.stringify(row)})`);
  ok(r.json?.recent?.some((x) => x.route === '/ollama/api/chat' && x.input === 11 && x.output === 7), 'the newest requests, with the tokens read from the answer');
  r = await call('/v1/models', { ip, key: 'ahq_not-a-key' });
  ok(r.status === 401, 'a wrong key');
  r = await call('/api/server/settings', { method: 'PUT', body: { gateway: { on: false } } });
  r = await call('/v1/models', { ip, cookie: vic.cookie });
  ok(r.status === 403 && r.json?.error?.type === 'gateway_off', 'the gateway can be switched off');
  await call('/api/server/settings', { method: 'PUT', body: { gateway: { on: true } } });

  // ---- /metrics ----
  r = await call('/metrics', { ip });
  ok(r.status === 401, '/metrics needs a key');
  r = await call('/metrics', { ip, cookie: vic.cookie });
  ok(r.status === 200 && /^agenthq_up 1$/m.test(r.text) && /agenthq_gateway_requests_total/.test(r.text), '/metrics for Prometheus');

  // ---- the audit log ----
  r = await call('/api/server/audit?q=login-failed', { ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json.length >= 6 && r.json.every((e) => e.event === 'login-failed'), 'the audit log, searched');
  r = await call('/api/server/audit?q=key-created robot', { ip, cookie: boss.cookie });
  ok(r.json?.[0]?.who === 'boss', 'who made the key');

  // ---- HTTPS on a second port ----
  r = await call('/api/server/settings', { method: 'PUT', body: { https: { on: true, port: httpsPort, names: ['127.0.0.2', 'hq.test'] } } });
  const hs = r.json?.listen?.https;
  ok(r.status === 200 && hs?.running && hs.info?.fingerprint, `HTTPS is on (${JSON.stringify(hs).slice(0, 200)})`);
  const caPem = (await call('/auth/ca', { ip })).text;
  ok(/BEGIN CERTIFICATE/.test(caPem), 'anyone can fetch the certificate authority (to trust it)');
  const tlsUrl = `https://127.0.0.1:${httpsPort}`;
  r = await request(`${tlsUrl}/healthz`, { ca: caPem });
  ok(r.status === 200 && r.json?.ok && r.headers['strict-transport-security'], 'HTTPS works with the server\'s authority');
  let refused = '';
  await request(`${tlsUrl}/healthz`).catch((err) => (refused = err.code || err.message));
  ok(refused, `and isn't trusted without it (${refused})`);
  const t = await inspectTls(tlsUrl);
  ok(t.selfMade && t.signedByCa && t.caFingerprint === new crypto.X509Certificate(caPem).fingerprint256, 'the command can tell it\'s Agent HQ\'s own certificate');
  r = await call('/api/server/settings', { method: 'PUT', body: { https: { only: true } } });
  r = await call('/api/state', { ip });
  ok(r.status === 308 && r.headers.get('location') === `https://127.0.0.1:${httpsPort}/api/state`, `"other devices only over HTTPS": plain HTTP goes there (${r.status} ${r.headers.get('location')})`);
  r = await call('/api/state');
  ok(r.status === 200, 'this PC still may');
  await call('/api/server/settings', { method: 'PUT', body: { https: { only: false } } });

  // ---- the agent command, from "another computer" ----
  // (another address of this computer: 127.0.0.2, or a network address)
  const candidates = ['127.0.0.2', ...Object.values(os.networkInterfaces()).flat().filter((a) => a && !a.internal && a.family === 'IPv4').map((a) => a.address)];
  let elsewhere = '';
  for (const c of candidates) {
    const me = await fetch(`http://${c}:${port}/auth/me`, { signal: AbortSignal.timeout(2000) }).then((x) => x.json(), () => null);
    if (me && me.here === false) {
      elsewhere = c;
      break;
    }
  }
  if (!elsewhere) console.log('(the agent command from another computer: skipped, no other address of this computer answers)');
  else {
    const cli = { AGENT_HQ_CONFIG: path.join(tmp, 'cli') };
    await call('/api/server/settings', { method: 'PUT', body: { https: { names: ['127.0.0.2', 'hq.test', elsewhere] } } });
    const caFp = (await call('/api/server')).json?.listen?.https?.info?.caFingerprint || '';
    let c = await agentCli(['login', `https://${elsewhere}:${httpsPort}`, '--name', 'ada', '--password', 'correct-horse-9'], cli);
    ok(c.code !== 0 && /Not trusted without checking/.test(c.stderr), `a certificate isn't trusted without checking it (${show(c)})`);
    c = await agentCli(['login', `https://${elsewhere}:${httpsPort}`, '--as', 'box', '--name', 'ada', '--password', 'wrong-password', '--fingerprint', caFp], cli);
    ok(c.code !== 0 && /password/i.test(c.stderr), `a wrong password says so (${show(c)})`);
    c = await agentCli(['login', `https://${elsewhere}:${httpsPort}`, '--as', 'box', '--name', 'ada', '--password', 'correct-horse-9', '--fingerprint', caFp], cli);
    ok(c.code === 0 && /Signed in to box/.test(c.stdout) && /ada \(operator\)/.test(c.stdout), `agent login over HTTPS, the fingerprint checked (${show(c)})`);
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'cli', 'remotes.json'), 'utf8'));
    ok(saved.current === 'box' && saved.remotes.box.key.startsWith('ahq_') && fs.existsSync(saved.remotes.box.ca), 'the server, its key and its authority are kept');
    c = await agentCli(['status'], cli);
    ok(c.code === 0 && /signed in as ada \(operator\)/.test(c.stdout) && /Agents/.test(c.stdout), `agent status on the other computer (${show(c)})`);
    c = await agentCli(['agents'], cli);
    ok(c.code === 0 && c.stdout.split('\n').length > 3, `agent agents (${show(c)})`);
    c = await agentCli(['user', 'list'], cli);
    ok(c.code !== 0 && /admin/i.test(c.stderr), `an operator can't see the accounts (${show(c)})`);
    c = await agentCli(['ps', '--remote', 'local'], { ...cli, PORT: '1' });
    ok(!/signed in as/.test(c.stdout), '--remote local talks to this PC');
    c = await agentCli(['login', `https://${elsewhere}:${httpsPort}`, '--as', 'adm', '--name', 'boss', '--password', 'boss-password-1', '--keep'], cli);
    ok(c.code === 0 && /boss \(admin\)/.test(c.stdout), `a second server entry, trusted by the same fingerprint (${show(c)})`);
    c = await agentCli(['user', 'list', '--remote', 'adm'], cli);
    ok(c.code === 0 && /ada/.test(c.stdout) && /vic/.test(c.stdout), `agent user list as an admin (${show(c)})`);
    c = await agentCli(['key', 'create', 'ci-bot', '--models', 'qwen3', '--remote', 'adm'], cli);
    const made = c.stdout.trim();
    ok(c.code === 0 && made.startsWith('ahq_'), `agent key create prints just the key when piped (${show(c)})`);
    r = await call('/v1/models', { ip, key: made });
    ok(r.status === 200, 'and the key works');
    c = await agentCli(['key', 'revoke', 'ci-bot', '--remote', 'adm'], cli);
    r = await call('/v1/models', { ip, key: made });
    ok(c.code === 0 && r.status === 401, `agent key revoke (${show(c)})`);
    c = await agentCli(['server', 'status', '--remote', 'adm'], cli);
    ok(c.code === 0 && /https/i.test(c.stdout), `agent server status (${show(c)})`);
    const boxKey = saved.remotes.box.key;
    c = await agentCli(['logout', 'box'], cli);
    r = await call('/api/me', { ip, key: boxKey });
    ok(c.code === 0 && r.status === 401 && !loadRemotes().remotes.box, `agent logout: the key stops working there (${show(c)})`);
    c = await agentCli(['status'], { ...cli, AGENT_HQ_URL: `https://${elsewhere}:${httpsPort}`, AGENT_HQ_KEY: 'ahq_wrong' });
    ok(c.code !== 0, `a wrong key from the environment is refused (${show(c)})`);
  }

  // ---- signing out ----
  r = await call('/auth/logout', { method: 'POST', body: {}, cookie: ada.cookie, ip });
  r = await call('/api/state', { ip, cookie: ada.cookie });
  ok(r.status === 401, 'signed out');
} finally {
  server.kill();
  ollama.close();
  await sleep(300);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}

if (failures) {
  console.error(`\n${failures} server check(s) failed.`);
  process.exit(1);
}
console.log('Server checks passed: accounts, the second step, lock-outs, addresses, HTTPS, the gateway, /metrics, the agent command from elsewhere.');
