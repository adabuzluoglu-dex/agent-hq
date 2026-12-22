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
import { randomId, Access, AccessError, base32, checkPassword, cleanIp, deviceName, fromBase32, hashPassword, isLoopback, parseRange, rank, totpCode, totpStep } from '../server/access.js';
import { Alerts } from '../server/alerts.js';
import { FIXES, checkup } from '../server/checkup.js';
import { Tls, TlsError, derInteger, makeCertificate } from '../server/tls.js';
import { tailFile } from '../server/monitor.js';
import { freePort } from './free-port.js';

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

// ---------- invite links (server/access.js) ----------
{
  const dir = path.join(tmp, 'invites');
  const notes = [];
  const access = new Access({ dataDir: dir, ownerCode: () => '', notify: (t, x) => notes.push(x) });
  access.addUser({ name: 'boss', password: 'boss-password-1', role: 'admin' });
  throws(() => access.createInvite({ role: 'api' }, 'boss'), 'access.badRole', 'an invite never makes an API key');
  const inv = access.createInvite({ role: 'viewer', note: 'Ayşe', days: 2, uses: 2 }, 'boss');
  ok(inv.code.startsWith('hqi_') && inv.uses === 2 && inv.role === 'viewer' && inv.note === 'Ayşe' && Math.abs(inv.expiresAt - Date.now() - 2 * 86400_000) < 5000, 'an invite: a code, its role, uses and end');
  ok(!JSON.stringify(access.inviteList()).includes(inv.code), 'the list never shows the code again');
  const ip = '203.0.113.40';
  ok(access.peekInvite(inv.code, ip).role === 'viewer', 'opening the link says what it offers');
  const before = access.recentFailures();
  throws(() => access.peekInvite('hqi_wrong', ip), 'access.badInvite', 'a wrong code');
  ok(access.recentFailures() === before + 1, 'a wrong code counts as a failed sign-in');
  const got = access.acceptInvite({ code: inv.code, name: 'Ayse', password: 'ayse-password-1', ip, ua: 'curl/8' });
  ok(got.who.name === 'Ayse' && got.who.role === 'viewer' && access.identify({ session: got.session })?.name === 'Ayse', 'the new account is signed in at once, with the invite\'s role');
  ok(notes.some((n) => n.includes('Ayse')), 'the admins hear about it');
  throws(() => access.acceptInvite({ code: inv.code, name: 'ayse', password: 'ayse-password-1', ip }), 'access.nameTaken', 'a name is still one of a kind');
  throws(() => access.acceptInvite({ code: inv.code, name: 'Bora', password: 'short', ip }), 'access.shortPassword', 'and a password still long enough');
  ok(access.inviteList()[0]?.used === 1 && access.inviteList()[0].names[0] === 'Ayse', 'the list shows who used it (and a refused account used nothing)');
  access.acceptInvite({ code: inv.code, name: 'Bora', password: 'bora-password-1', ip });
  ok(!access.inviteList().length, 'used up: gone from the list');
  throws(() => access.peekInvite(inv.code, ip), 'access.badInvite', 'a used-up link doesn\'t work');
  const two = access.createInvite({ role: 'operator' }, 'boss');
  access.revokeInvite(two.id, 'boss');
  throws(() => access.peekInvite(two.code, ip), 'access.badInvite', 'a revoked link doesn\'t work');
  throws(() => access.revokeInvite(two.id), 'access.noInvite', 'revoked twice');
  const guesser = '198.51.100.44';
  const three = access.createInvite({ role: 'operator', days: 1 }, 'boss');
  for (let i = 0; i < 10; i++) {
    try {
      access.peekInvite(`hqi_guess-${i}`, guesser);
    } catch {
      // (wrong)
    }
  }
  throws(() => access.peekInvite(three.code, guesser), 'access.locked', 'guessing codes locks that address out, even for a right one');
  ok(access.peekInvite(three.code, '127.0.0.1').role === 'operator', 'this PC is never locked out');
  ok(access.auditTail({ q: 'invite-made' }).length === 3 && access.auditTail({ q: 'invite-used' }).length === 2 && access.auditTail({ q: 'invite-revoked' }).length === 1, 'invites in the audit log');
  access.flush();
  ok(!fs.readFileSync(path.join(dir, 'access.json'), 'utf8').includes(three.code), 'only the code\'s hash is kept');
  const again = new Access({ dataDir: dir, ownerCode: () => '' });
  ok(again.inviteList().length === 1 && again.peekInvite(three.code, '127.0.0.1').role === 'operator', 'open invites are kept over a restart');
}

// ---------- the security check-up (server/checkup.js) ----------
{
  const old = Date.now() - 100 * 86400_000;
  const open = checkup({ lan: true, port: 3000, https: { running: false }, allow: [], users: [{ name: 'boss', role: 'admin' }], remoteAdmin: true, metricsPublic: true, notifyUrl: true, notifyLogins: false, keys: [{ name: 'old', role: 'admin', createdAt: old }], gateway: { on: true, cors: true }, failures24h: 60, lockouts: 2, pool: { on: true, helpers: 2 }, invites: [{ role: 'admin' }], service: { installed: false } });
  const item = (c, id) => c.items.find((i) => i.id === id) || {};
  ok(open.grade === 'weak' && open.score === 3 && open.items[0].id === 'https' && item(open, 'https').level === 'bad' && item(open, 'https').fix === 'https-on', `wide open: weak, plain HTTP first (${open.score})`);
  ok(['allow', 'twoStep', 'remoteAdmin', 'metrics', 'notify', 'keys', 'failures', 'pool', 'invites'].every((id) => item(open, id).level === 'warn'), `each open door is a warning (${open.items.map((i) => `${i.id}:${i.level}`)})`);
  ok(item(open, 'twoStep').vars.names === 'boss' && item(open, 'keys').vars.stale === 'old' && item(open, 'failures').vars.locked === 2, 'the warnings name who and what');
  ok(item(open, 'cors').level === 'info' && item(open, 'service').level === 'info' && item(open, 'open').level === 'info', 'worth knowing, not wrong');
  ok(open.items.every((i) => !i.fix || FIXES.includes(i.fix)) && item(open, 'allow').fix === 'allow-lan' && item(open, 'remoteAdmin').fix === 'remote-admin-off', 'every fix is one the server knows');
  ok(open.items.every((i, n) => !n || ['bad', 'warn', 'info', 'ok'].indexOf(open.items[n - 1].level) <= ['bad', 'warn', 'info', 'ok'].indexOf(i.level)), 'the worst first');
  const half = checkup({ lan: true, port: 3000, https: { running: true, only: false, port: 3443 }, allow: ['192.168.0.0/16'], users: [{ name: 'boss', role: 'admin', twoStep: true }], remoteAdmin: false, metricsPublic: false, notifyUrl: false, keys: [], failures24h: 1 });
  ok(half.grade === 'great' && half.score === 92 && item(half, 'https').level === 'warn' && item(half, 'https').fix === 'https-only' && item(half, 'notify').level === 'info' && !item(half, 'notify').fix, `HTTPS but not only HTTPS (${half.score})`);
  const safe = checkup({ lan: true, port: 3000, https: { running: true, only: true, port: 3443 }, allow: ['192.168.0.0/16'], users: [{ name: 'boss', role: 'admin', twoStep: true }, { name: 'off', role: 'admin', disabled: true }], remoteAdmin: false, metricsPublic: false, notifyUrl: true, notifyLogins: true, keys: [{ name: 'ci', role: 'api', expiresAt: Date.now() + 86400_000, createdAt: old }], gateway: { on: true, cors: false }, failures24h: 0, pool: { on: true, helpers: 1 }, invites: [], service: { installed: true } });
  ok(safe.score === 100 && safe.grade === 'great' && safe.items.every((i) => (i.level === 'ok' || i.id === 'open') && !i.fix), `locked well: 100 (${safe.items.filter((i) => i.level !== 'ok').map((i) => i.id)})`);
  const here = checkup({ lan: false, port: 3000, users: [{ name: 'boss', role: 'admin' }], remoteAdmin: true });
  ok(here.score === 100 && !['https', 'allow', 'metrics', 'accounts'].some((id) => item(here, id).id) && item(here, 'twoStep').level === 'info' && item(here, 'remoteAdmin').level === 'info', 'only this PC: the network checks don\'t apply');
}

// ---------- alerts (server/alerts.js) ----------
{
  const dir = path.join(tmp, 'alerts');
  fs.mkdirSync(dir);
  const sent = [];
  let disks = [{ labels: ['C:'], total: 1000e9, free: 500e9 }];
  let fails = 0;
  const audit = [];
  const al = new Alerts({ dataDir: dir, send: (t) => sent.push(t), audit: (e) => audit.push(e), disks: () => disks, failures: () => fails, words: (k, v) => `${k} ${v.value ?? v.name ?? v.count ?? ''}` });
  ok(al.view().settings.cpu === 95 && al.view().settings.on && !al.active().length, 'alerts: on, with their limits, none yet');
  ok(al.setSettings({ minutes: 2, cpu: 90, temp: 5, failures: 99999 }).settings.temp === 50 && al.settings.failures === 1000, 'limits stay sensible');
  al.setSettings({ temp: 80, failures: 20 });
  let at = Date.now();
  const feed = (n, sample) => {
    for (let i = 0; i < n; i++) {
      al.observe({ mem: { total: 100, used: 40 }, ...sample, at });
      at += 30_000;
    }
  };
  feed(3, { cpu: 99 });
  ok(!al.active().length, 'a short peak (a model loading) is no alert');
  feed(3, { cpu: 99 });
  const cpu = al.active().find((a) => a.kind === 'cpu');
  ok(cpu?.vars.value === 99 && cpu.vars.limit === 90 && cpu.vars.minutes === 2 && sent.length === 1 && sent[0] === '🚨 alert.cpu.title 99', `CPU over the limit for 2 minutes: one alert, one message (${JSON.stringify(sent)})`);
  ok(audit.some((e) => e.event === 'alert' && /cpu/.test(e.detail)), 'and a line in the audit log');
  feed(4, { cpu: 97 });
  ok(al.active().length === 1 && sent.length === 1 && al.active()[0].vars.value === 97, 'still high: the same alert with the newest value, no new message');
  feed(2, { cpu: 30 });
  ok(!al.active().length && al.list[0].endedAt > 0, 'back to normal: it ends');
  feed(2, { cpu: 99 });
  feed(1, { cpu: 40 });
  feed(3, { cpu: 99 });
  ok(!al.active().length, 'one dip inside the window: no alert');
  feed(5, { cpu: 10, gpus: [{ temp: 91 }] });
  ok(al.active().find((a) => a.kind === 'temp')?.level === 'bad', 'a hot graphics card: a red alert');
  feed(2, { cpu: 10, gpus: [{ temp: 60 }] });
  disks = [{ labels: ['C:'], total: 1000e9, free: 30e9 }];
  feed(1, { cpu: 10 });
  const disk = al.active().find((a) => a.kind === 'disk');
  ok(disk?.subject === 'C:' && disk.vars.value === 97 && disk.vars.free === 30e9 && !al.active().some((a) => a.kind === 'temp'), 'a full disk: at once, by its name');
  disks = [{ labels: ['C:'], total: 1000e9, free: 400e9 }];
  fails = 25;
  feed(1, { cpu: 10 });
  ok(!al.active().some((a) => a.kind === 'disk') && al.active().some((a) => a.kind === 'signins' && a.vars.count === 25), 'room again; many failed sign-ins');
  fails = 3;
  feed(1, { cpu: 10 });
  al.helper({ type: 'offline', id: 'w1', name: 'Mini PC' });
  ok(al.active().length === 1 && al.active()[0].kind === 'helper' && al.active()[0].vars.name === 'Mini PC', 'a helper PC went away');
  al.helper({ type: 'online', id: 'w1', name: 'Mini PC' });
  ok(!al.active().length, 'and came back');
  // dismissed while still too hot: hidden, and it doesn't ring again
  feed(5, { cpu: 99 });
  const n = sent.length;
  ok(al.dismiss(al.active()[0].id) === 1 && !al.active().length, 'dismissed');
  feed(3, { cpu: 99 });
  ok(!al.active().length && sent.length === n, 'a dismissed alert doesn\'t ring again while it lasts');
  feed(2, { cpu: 20 });
  ok(!al.list.some((a) => a.hidden), 'and leaves quietly when it ends');
  const ended = al.list.filter((a) => a.endedAt).length;
  ok(ended >= 4 && al.dismiss('*') === ended && !al.list.length, 'clearing the old ones');
  feed(5, { cpu: 99 });
  al.setSettings({ on: false });
  ok(!al.active().length, 'switched off: what was open ends');
  feed(5, { cpu: 99 });
  ok(!al.active().length, 'and nothing new comes');
  al.setSettings({ on: true, notify: false });
  const quiet = sent.length;
  feed(5, { cpu: 99 });
  ok(al.active().length === 1 && sent.length === quiet, 'messages off: the alert is listed, nothing is sent');
  const back = new Alerts({ dataDir: dir });
  ok(back.settings.cpu === 90 && back.settings.notify === false && back.active().length === 1, 'limits and alerts are kept over a restart');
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
  // a serial (random) that starts with 0 is written in its shortest form: else ~1 in 256 can't be read
  const hex = (b) => derInteger(Buffer.from(b)).toString('hex');
  ok(hex([0x00, 0x05]) === '020105' && hex([0x00, 0x00, 0x85]) === '02020085' && hex([0x85]) === '02020085' && hex([0x7f, 0x00]) === '02027f00' && hex([0x00]) === '020100', 'integers in their shortest form');
  {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const issuer = { cn: 'Check CA', key: pair.privateKey, publicKey: pair.publicKey };
    let unreadable = 0;
    for (let i = 0; i < 1500; i++) {
      try {
        new crypto.X509Certificate(makeCertificate({ cn: 'check', publicKey: pair.publicKey, issuer, ca: true, days: 30 }));
      } catch {
        unreadable++;
      }
    }
    ok(unreadable === 0, `1500 certificates, every one can be read (${unreadable} couldn't)`);
  }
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
const port = await freePort();
const httpsPort = await freePort();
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
  let elsewhereRan = false;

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

  // ---- files given with a task (sent ahead, then named by the task) ----
  const upload = (name, data, cookie) => fetch(`${BASE}/api/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Forwarded-For': ip, Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body: data }).then(async (x) => ({ status: x.status, json: await x.json().catch(() => null) }));
  r = await upload('notes.txt', 'the code is MUZ-42', vic.cookie);
  ok(r.status === 403, 'a viewer sends no files');
  const sent = await upload('notes.txt', 'the code is MUZ-42', ada.cookie);
  const spare = await upload('spare.txt', 'not wanted', ada.cookie);
  ok(sent.status === 201 && sent.json?.id && sent.json.kind === 'text', `a file sent ahead waits for its task (${sent.status} ${JSON.stringify(sent.json)})`);
  r = await call(`/api/files/${spare.json?.id}`, { method: 'DELETE', ip, cookie: ada.cookie });
  ok(r.json?.deleted === true, 'a file taken back before sending goes');
  r = await call('/api/agents/nova/tasks', { method: 'POST', body: { prompt: 'What is the code?', files: [sent.json?.id, '../../x', spare.json?.id] }, ip, cookie: ada.cookie });
  const given = r.json?.attached;
  ok(r.status === 201 && given?.length === 1 && given[0].name === 'notes.txt' && r.json.box, `the task takes it, and only it (${r.status} ${JSON.stringify(given)})`);
  r = await call(`/api/tasks/${r.json?.id}/given/${sent.json?.id}`, { ip, cookie: vic.cookie });
  ok(r.status === 200 && r.json?.text === 'the code is MUZ-42', 'anyone who sees the task sees its file');
  r = await call('/api/agents/nova/tasks', { method: 'POST', body: { prompt: 'Again?', files: [sent.json?.id] }, ip, cookie: ada.cookie });
  ok(r.status === 201 && !r.json?.attached?.length, 'a file goes with one task only');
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
  elsewhereRan = Boolean(elsewhere);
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

  // ---- the security check-up, invite links, alerts ----
  r = await call('/api/server/checkup', { ip, cookie: boss.cookie });
  const chk = r.json;
  ok(r.status === 200 && Number.isInteger(chk?.score) && chk.items.find((i) => i.id === 'https')?.level === 'warn' && chk.items.find((i) => i.id === 'https').fix === 'https-only', `the check-up: HTTPS is on, but not only (${r.text.slice(0, 200)})`);
  // (`agent login` as boss made an admin key, when that part ran)
  ok(chk?.items?.find((i) => i.id === 'keys')?.level === (elsewhereRan ? 'warn' : 'ok') && chk.items.find((i) => i.id === 'failures')?.vars.n >= 6, `it reads the keys and the failed sign-ins of the day (${JSON.stringify(chk?.items?.filter((i) => ['keys', 'failures'].includes(i.id)))})`);
  r = await call('/api/server/checkup', { ip, cookie: ada.cookie });
  ok(r.status === 403, 'the check-up is for admins');
  r = await call('/api/server/checkup/fix', { method: 'POST', body: { id: 'rm -rf' }, ip, cookie: boss.cookie });
  ok(r.status === 400 && r.json?.error === 'checkup.badFix', 'only the known fixes');
  await call('/api/server/settings', { method: 'PUT', body: { metricsPublic: true } });
  r = await call('/api/server/checkup', { ip, cookie: boss.cookie });
  ok(r.json?.items?.find((i) => i.id === 'metrics')?.level === 'warn', '/metrics without a key: a warning');
  r = await call('/api/server/checkup/fix', { method: 'POST', body: { id: 'metrics-private' }, ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json.items.find((i) => i.id === 'metrics')?.level === 'ok' && r.json.score > chk.score - 1, 'one click mends it, and the check-up runs again');
  r = await call('/metrics', { ip });
  ok(r.status === 401, 'and /metrics needs a key again');
  r = await call('/api/server/checkup/fix', { method: 'POST', body: { id: 'allow-lan' }, ip, cookie: boss.cookie });
  ok(r.status === 409 && r.json?.error === 'access.wouldLockOut', 'a fix that would lock the admin out is refused');
  r = await call('/api/server/audit?q=checkup-fix', { ip, cookie: boss.cookie });
  ok(r.json?.[0]?.detail === 'metrics-private' && r.json[0].who === 'boss', 'fixes are in the audit log');

  const guest = '203.0.113.90';
  r = await call('/api/server/invites', { method: 'POST', body: { role: 'viewer', note: 'tablet', days: 1, uses: 1 }, ip, cookie: boss.cookie });
  const invite = r.json;
  ok(r.status === 201 && invite?.code?.startsWith('hqi_') && invite.links.length && invite.links.every((l) => l.endsWith(`/login.html?invite=${invite.code}`)), `an invite link, for each address (${r.text.slice(0, 200)})`);
  r = await call('/api/server/invites', { method: 'POST', body: { role: 'viewer' }, ip, cookie: ada.cookie });
  ok(r.status === 403, 'only admins invite');
  r = await call(`/auth/invite?code=${invite.code}`, { ip: guest });
  ok(r.status === 200 && r.json?.role === 'viewer' && r.json.note === 'tablet' && !('code' in r.json), 'the sign-in page reads the invite, signed out');
  r = await call('/auth/invite?code=hqi_nope', { ip: guest });
  ok(r.status === 404 && r.json?.error === 'access.badInvite', 'a wrong code');
  r = await call('/auth/invite', { method: 'POST', body: { code: invite.code, name: 'tab', password: 'short' }, ip: guest });
  ok(r.status === 400 && r.json?.error === 'access.shortPassword', 'the password rules still hold');
  r = await call('/auth/invite', { method: 'POST', body: { code: invite.code, name: 'tab', password: 'tablet-password-1' }, ip: guest });
  const tab = (r.headers.get('set-cookie') || '').split(';')[0];
  ok(r.status === 200 && r.json?.who?.name === 'tab' && r.json.who.role === 'viewer' && /^hq_session=/.test(tab), `an account from the invite, signed in at once (${r.text.slice(0, 120)})`);
  r = await call('/api/state', { ip: guest, cookie: tab });
  ok(r.status === 200, 'and it sees the HQ');
  r = await call('/auth/invite', { method: 'POST', body: { code: invite.code, name: 'tab2', password: 'tablet-password-1' }, ip: guest });
  ok(r.status === 404, 'a link for one person works once');
  r = await call('/auth/login', { method: 'POST', body: { name: 'tab', password: 'tablet-password-1' }, ip: guest });
  ok(r.status === 200, 'from then on: name and password');
  r = await call('/api/server/invites', { method: 'POST', body: { role: 'admin', uses: 3 }, ip, cookie: boss.cookie });
  const adminInvite = r.json;
  r = await call('/api/server/invites', { ip, cookie: boss.cookie });
  ok(r.json?.length === 1 && r.json[0].role === 'admin' && r.json[0].uses === 3 && !JSON.stringify(r.json).includes('hqi_'), 'the open invites, without their codes');
  r = await call('/api/server', { ip, cookie: boss.cookie });
  ok(r.json?.counts?.invites === 1 && 'alerts' in r.json.counts, 'the overview counts invites and alerts');
  r = await call('/api/server/checkup', { ip, cookie: boss.cookie });
  ok(r.json?.items?.find((i) => i.id === 'invites')?.level === 'warn', 'an open admin invite is a warning');
  r = await call(`/api/server/invites/${adminInvite?.id}`, { method: 'DELETE', ip, cookie: boss.cookie });
  ok(r.status === 200, 'revoked');
  r = await call(`/auth/invite?code=${adminInvite?.code}`, { ip: guest });
  ok(r.status === 404, 'a revoked link doesn\'t work');
  r = await call('/api/server/audit?q=invite', { ip, cookie: boss.cookie });
  ok(['invite-made', 'invite-used', 'invite-failed', 'invite-revoked'].every((ev) => r.json?.some?.((e) => e.event === ev)), 'invites in the audit log');

  r = await call('/api/server/alerts', { ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json?.settings?.on === true && Array.isArray(r.json.active), 'the alerts and their limits');
  r = await call('/api/server/alerts', { method: 'PUT', body: { cpu: 80, disk: 99, minutes: 3 }, ip, cookie: boss.cookie });
  ok(r.status === 200 && r.json.settings.cpu === 80 && r.json.settings.disk === 99 && r.json.settings.minutes === 3, 'limits changed');
  r = await call('/api/server/alerts', { method: 'PUT', body: { cpu: 10 }, ip, cookie: ada.cookie });
  ok(r.status === 403, 'by admins only');
  r = await call('/api/server/alerts/*', { method: 'DELETE', ip, cookie: boss.cookie });
  ok(r.status === 200 && typeof r.json?.removed === 'number', 'the old ones cleared');
  r = await call('/metrics', { ip, cookie: vic.cookie });
  ok(/^agenthq_alerts_active \d+$/m.test(r.text), '/metrics counts the open alerts');

  // …and the same from the agent command (an admin: this PC, or `adm` when that part ran)
  let cmd = await agentCli(['server', 'checkup', '--all']);
  ok(cmd.code === 0 && /Security check-up: \d+\/100/.test(cmd.stdout) && /✅/.test(cmd.stdout) && /agent server checkup fix https-only/.test(cmd.stdout), `agent server checkup (${show(cmd)})`);
  cmd = await agentCli(['server', 'checkup', 'fix', 'nonsense']);
  ok(cmd.code !== 0, `agent server checkup fix: only known fixes (${show(cmd)})`);
  cmd = await agentCli(['user', 'invite', '--role', 'viewer', '--days', '1', '--note', 'phone']);
  const link = cmd.stdout.trim();
  ok(cmd.code === 0 && /^https?:\/\/.+\/login\.html\?invite=hqi_[\w-]+$/.test(link), `agent user invite prints just the link when piped (${show(cmd)})`);
  r = await call(`/auth/invite?code=${link.split('invite=')[1]}`, { ip: guest });
  ok(r.status === 200 && r.json?.note === 'phone', 'and the link works');
  cmd = await agentCli(['user', 'invites']);
  const invId = (await call('/api/server/invites')).json?.[0]?.id;
  ok(cmd.code === 0 && /viewer/.test(cmd.stdout) && /phone/.test(cmd.stdout) && invId && cmd.stdout.includes(invId), `agent user invites (${show(cmd)})`);
  // (an id never starts with a dash: the command would take it for an option)
  ok(Array.from({ length: 2000 }, () => randomId()).every((id) => /^[A-Za-z0-9_][\w-]{7}$/.test(id)), 'ids never start with a dash');
  cmd = await agentCli(['user', 'uninvite', invId]);
  ok(cmd.code === 0 && !(await call('/api/server/invites')).json?.length, `agent user uninvite (${show(cmd)})`);
  cmd = await agentCli(['server', 'alerts', 'limits', '--cpu', '85', '--notify', 'off']);
  ok(cmd.code === 0 && /CPU 85%/.test(cmd.stdout) && /messages off/.test(cmd.stdout), `agent server alerts limits (${show(cmd)})`);
  cmd = await agentCli(['server', 'alerts', 'off']);
  ok(cmd.code === 0 && /Alerts off/.test(cmd.stdout) && (await call('/api/server/alerts')).json?.settings?.on === false, `agent server alerts off (${show(cmd)})`);
  await agentCli(['server', 'alerts', 'on']);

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
console.log('Server checks passed: accounts, the second step, lock-outs, addresses, invite links, the check-up, alerts, HTTPS, the gateway, /metrics, the agent command from elsewhere.');
