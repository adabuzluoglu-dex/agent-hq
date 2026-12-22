import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonFile, writeJsonFile } from './safefile.js';

// Who may use Agent HQ from other devices, and how much (the Server page).
//
// - This PC itself is always the owner: a request from 127.0.0.1 to
//   localhost needs nothing.
// - The access code (data/access-token: the iPad link's ?token=…) is the
//   owner's key, as before: it signs in as an admin.
// - People sign in with a name and a password (scrypt), optionally with a
//   second step (a 6-digit code from an authenticator app, TOTP); a session
//   is a cookie, signed out from the Server page or by its owner.
// - Programs use API keys ("ahq_…", kept only as their SHA-256): each with
//   a role, the models it may use, how many requests a minute, how many
//   tokens a day, and an end date.
//
// Roles, from least to most: api (only the model gateway: /v1 and /ollama),
// viewer (sees everything, changes nothing), operator (gives tasks, chats,
// gets models: everything but the server's settings and its keys), admin
// (everything; commands on the server, as the Terminal, only when "admins may
// run commands from other devices" is on, which only this PC can turn on).
//
// Failed sign-ins and wrong codes lock that address out for a while; the
// addresses that may connect at all can be limited (IP addresses and ranges);
// everything that changes something is written to the audit log.

export const ROLES = ['api', 'viewer', 'operator', 'admin'];
export const rank = (role) => ROLES.indexOf(role);

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 30; // "keep me signed in"
const SESSION_HOURS = 12; // otherwise
const MAX_SESSIONS = 300;
const MAX_USERS = 100;
const MAX_KEYS = 200;
const MAX_INVITES = 50;
const INVITE_DAYS = 30; // the longest an invite link may work
const AUDIT_MAX_BYTES = 5 * 1024 * 1024;
// Too many failures from one address: it waits.
const LOCK = { fails: 10, perUser: 5, windowMs: 15 * 60_000, forMs: 15 * 60_000 };

export const PRESETS = {
  lan: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', 'fe80::/10'],
  tailscale: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48'],
};

export const DEFAULT_SETTINGS = {
  remoteAdmin: false, // admins may run commands (Terminal, Claude Code, apps) from other devices
  allow: [], // IP addresses and ranges that may connect ([] = any); this PC always may
  metricsPublic: false, // /metrics without a key (still only from the allowed addresses)
  notifyLogins: true, // a phone notification when someone signs in from a new address
  https: { on: false, port: 3443, only: false, cert: 'self', certFile: '', keyFile: '', names: [] },
  gateway: { on: true, parallel: 4, queue: 32, cors: true },
};

export class AccessError extends Error {
  constructor(key, status = 400, vars = {}) {
    super(key);
    this.status = status;
    this.vars = vars;
  }
}

const now = () => Date.now();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomId = (bytes = 6) => {
  for (;;) {
    const id = crypto.randomBytes(bytes).toString('base64url');
    if (id[0] !== '-') return id; // (the agent command would take "-…" for an option)
  }
};
const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// '::ffff:192.168.1.5' → '192.168.1.5'
export function cleanIp(ip) {
  const s = String(ip || '');
  return s.startsWith('::ffff:') && net.isIPv4(s.slice(7)) ? s.slice(7) : s;
}
export const isLoopback = (ip) => ['127.0.0.1', '::1'].includes(cleanIp(ip)) || cleanIp(ip).startsWith('127.');

// '192.168.1.0/24', '10.1.2.3', 'fd7a:115c:a1e0::/48' → a normalized entry, or null.
export function parseRange(text) {
  const s = String(text || '').trim();
  const [addr, bits, extra] = s.split('/');
  if (extra !== undefined) return null;
  const v = net.isIP(addr);
  if (!v) return null;
  const max = v === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : Number(bits);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max || (bits !== undefined && !/^\d+$/.test(bits))) return null;
  return { text: prefix === max ? addr : `${addr}/${prefix}`, addr, prefix, type: v === 4 ? 'ipv4' : 'ipv6' };
}

function blockList(entries) {
  const list = new net.BlockList();
  for (const e of entries) {
    const r = parseRange(e);
    if (!r) continue;
    try {
      list.addSubnet(r.addr, r.prefix, r.type);
    } catch {
      // (an address net can't take: skipped)
    }
  }
  return list;
}

// ---------- passwords and the second step (TOTP, RFC 6238) ----------

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64, SCRYPT).toString('hex');
  return { salt, hash };
}
export function checkPassword(password, { salt, hash }) {
  if (!salt || !hash) return false;
  return sameText(crypto.scryptSync(String(password), salt, 64, SCRYPT).toString('hex'), hash);
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function fromBase32(text) {
  const s = String(text).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('bad base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
export function totpCode(secret, step = Math.floor(now() / 30_000)) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  const n = ((mac[at] & 0x7f) << 24) | (mac[at + 1] << 16) | (mac[at + 2] << 8) | mac[at + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
// The step the code belongs to (this one, the one before or after), or -1.
export function totpStep(secret, code, at = now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return -1;
  const step = Math.floor(at / 30_000);
  for (const s of [step, step - 1, step + 1]) if (sameText(totpCode(secret, s), c)) return s;
  return -1;
}

// ---------- the user agent, in a few words ----------

export function deviceName(ua = '') {
  const s = String(ua);
  if (/^agent-hq-cli/i.test(s)) return 'agent command';
  if (/^curl\//i.test(s)) return 'curl';
  if (/python|openai\//i.test(s)) return 'Python program';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  const os = /iPad/.test(s) ? 'iPad' : /iPhone/.test(s) ? 'iPhone' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' · ') || s.slice(0, 40) || 'unknown';
}

// ---------- the store ----------

export class Access {
  constructor({ dataDir, ownerCode = () => '', notify = null }) {
    this.file = path.join(dataDir, 'access.json');
    this.auditFile = path.join(dataDir, 'audit.jsonl');
    this.ownerCode = ownerCode;
    this.notify = notify; // (title, text) → a phone notification, when they're set up
    this.fails = new Map(); // ip or name|ip → [times]
    this.locks = new Map(); // ip or name|ip → until
    this.recent = new Map(); // key id → [request times] (requests a minute)
    this.seenIps = new Set(); // addresses that signed in before (for "a new address" notices)
    this.failLog = []; // when sign-ins failed (from anywhere), for the alerts
    this.dirty = null;
    this.load();
  }

  load() {
    const got = readJsonFile(this.file)?.data || {};
    this.users = Array.isArray(got.users) ? got.users.filter((u) => u?.id && u.name) : [];
    this.keys = Array.isArray(got.keys) ? got.keys.filter((k) => k?.id && k.hash) : [];
    this.invites = Array.isArray(got.invites) ? got.invites.filter((i) => i?.id && i.hash && i.expiresAt > now()) : [];
    this.sessions = Array.isArray(got.sessions) ? got.sessions.filter((s) => s?.id && s.hash && s.expiresAt > now()) : [];
    this.settings = cleanSettings(got.settings);
    this.seenIps = new Set(Array.isArray(got.seenIps) ? got.seenIps.slice(-500) : []);
    this.allowList = blockList(this.settings.allow);
  }

  save() {
    clearTimeout(this.dirty);
    this.dirty = null;
    const body = JSON.stringify({ users: this.users, keys: this.keys, sessions: this.sessions, invites: this.invites, settings: this.settings, seenIps: [...this.seenIps].slice(-500) }, null, 2);
    writeJsonFile(this.file, body, { mode: 0o600 });
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // (Windows)
    }
  }
  // (last-seen times change on every request: written at most every 30 seconds)
  saveSoon() {
    if (!this.dirty) this.dirty = setTimeout(() => this.save(), 30_000);
    this.dirty.unref?.();
  }
  flush() {
    if (this.dirty) this.save();
  }

  // ---------- settings ----------

  setSettings(patch = {}, { here = false } = {}) {
    if ('remoteAdmin' in patch && !here) throw new AccessError('access.onlyHere', 403);
    const next = cleanSettings({ ...this.settings, ...patch, https: { ...this.settings.https, ...(patch.https || {}) }, gateway: { ...this.settings.gateway, ...(patch.gateway || {}) } });
    if (patch.allow) {
      const bad = (Array.isArray(patch.allow) ? patch.allow : []).filter((e) => !parseRange(e));
      if (bad.length) throw new AccessError('access.badRange', 400, { range: String(bad[0]).slice(0, 60) });
    }
    this.settings = next;
    this.allowList = blockList(next.allow);
    this.save();
    return this.settings;
  }

  // Would this list of addresses still let `ip` in? (so nobody locks themselves out)
  wouldAllow(list, ip) {
    const a = cleanIp(ip);
    if (isLoopback(a) || !list.length) return true;
    const v = net.isIP(a);
    return v ? blockList(list).check(a, v === 4 ? 'ipv4' : 'ipv6') : false;
  }

  // May this address connect at all? (this PC always may)
  ipAllowed(ip) {
    const a = cleanIp(ip);
    if (isLoopback(a) || !this.settings.allow.length) return true;
    const v = net.isIP(a);
    return v ? this.allowList.check(a, v === 4 ? 'ipv4' : 'ipv6') : false;
  }

  // ---------- lockouts ----------

  locked(ip, name = '') {
    const a = cleanIp(ip);
    if (isLoopback(a)) return 0;
    const until = Math.max(this.locks.get(a) || 0, name ? this.locks.get(`${name.toLowerCase()}|${a}`) || 0 : 0);
    return until > now() ? until : 0;
  }

  // A wrong password, code or key from this address.
  failed(ip, name = '') {
    const a = cleanIp(ip);
    if (isLoopback(a)) return;
    this.failLog.push(now());
    if (this.failLog.length > 2000) this.failLog = this.failLog.slice(-1000);
    const count = (id, limit) => {
      const list = (this.fails.get(id) || []).filter((t) => now() - t < LOCK.windowMs);
      list.push(now());
      this.fails.set(id, list);
      if (list.length >= limit) {
        this.locks.set(id, now() + LOCK.forMs);
        this.fails.delete(id);
        this.audit({ event: 'locked', ip: a, name, detail: id.includes('|') ? 'user' : 'address' });
        this.notify?.('🔒 Agent HQ', `Too many failed sign-ins from ${a}${name ? ` (as ${name})` : ''}: that address waits ${Math.round(LOCK.forMs / 60_000)} minutes.`);
      }
    };
    count(a, LOCK.fails);
    if (name) count(`${name.toLowerCase()}|${a}`, LOCK.perUser);
    if (this.fails.size > 5000) this.fails.clear(); // (a flood of addresses)
  }

  // Failed sign-ins (from other devices) in the last 15 minutes.
  recentFailures(ms = 15 * 60_000) {
    this.failLog = this.failLog.filter((t) => now() - t < 60 * 60_000);
    return this.failLog.filter((t) => now() - t < ms).length;
  }

  lockouts() {
    return [...this.locks.entries()].filter(([, until]) => until > now()).map(([id, until]) => {
      const [first, second] = id.split('|');
      return second ? { id, ip: second, name: first, until } : { id, ip: first, name: '', until };
    });
  }
  unlock(id) {
    if (id === '*') this.locks.clear();
    else this.locks.delete(id);
    this.fails.clear();
  }

  // ---------- who is this? ----------

  // { kind, id, name, role, sessionId?, keyId? } or null. creds: what the
  // request carried: { token, session, key }.
  identify({ token = '', session = '', key = '' }) {
    if (key) {
      const k = this.keyFor(key);
      if (k) return k;
    }
    if (session) {
      const s = this.sessionFor(session);
      if (s) return s;
    }
    if (token) {
      const owner = this.ownerCode();
      if (owner && sameText(token, owner)) return { kind: 'owner', id: 'owner', name: 'owner', role: 'admin' };
      if (token.startsWith('ahq_')) return this.keyFor(token);
    }
    return null;
  }

  keyFor(text) {
    if (!String(text).startsWith('ahq_')) return null;
    const hash = sha256(text);
    const k = this.keys.find((x) => sameText(x.hash, hash));
    if (!k || k.revoked || (k.expiresAt && k.expiresAt < now())) return null;
    if (k.userId && !this.users.some((u) => u.id === k.userId && !u.disabled)) return null;
    return { kind: 'key', id: k.id, name: k.name, role: k.role, keyId: k.id, key: k };
  }

  sessionFor(cookie) {
    const [id, secret] = String(cookie).split('.');
    if (!id || !secret) return null;
    const s = this.sessions.find((x) => x.id === id);
    if (!s || s.expiresAt < now() || !sameText(s.hash, sha256(secret))) return null;
    if (s.kind === 'owner') return { kind: 'owner', id: 'owner', name: 'owner', role: 'admin', sessionId: s.id, session: s };
    const u = this.users.find((x) => x.id === s.userId);
    if (!u || u.disabled) return null;
    return { kind: 'user', id: u.id, name: u.name, role: u.role, sessionId: s.id, session: s };
  }

  // A request that came in with this identity: last seen, requests a minute.
  touch(who, { ip, ua } = {}) {
    if (who.session) {
      const s = who.session;
      if (now() - (s.lastSeenAt || 0) > 60_000) {
        s.lastSeenAt = now();
        s.ip = cleanIp(ip);
        // "keep me signed in": the 30 days start again with every visit
        if (s.remember) s.expiresAt = now() + SESSION_DAYS * 86400_000;
        this.saveSoon();
      }
    }
    if (who.key) {
      const k = who.key;
      if (now() - (k.lastUsedAt || 0) > 60_000 || k.lastIp !== cleanIp(ip)) {
        k.lastUsedAt = now();
        k.lastIp = cleanIp(ip);
        k.lastUa = deviceName(ua);
        this.saveSoon();
      }
    }
  }

  // Requests a minute for an API key with a limit: false when it's over.
  rateOk(who) {
    const rpm = who.key?.rpm || 0;
    if (!rpm) return true;
    const list = (this.recent.get(who.keyId) || []).filter((t) => now() - t < 60_000);
    if (list.length >= rpm) {
      this.recent.set(who.keyId, list);
      return false;
    }
    list.push(now());
    this.recent.set(who.keyId, list);
    return true;
  }

  // ---------- signing in ----------

  // { session: cookie value, who, maxAge } or an AccessError. The access code
  // signs in too (name empty, the code as the password).
  login({ name = '', password = '', code = '', remember = false, ip = '', ua = '' }) {
    const nm = String(name || '').trim().slice(0, 40);
    if (this.locked(ip, nm)) throw new AccessError('access.locked', 429, { minutes: Math.ceil((this.locked(ip, nm) - now()) / 60_000) });
    let user = null;
    let kind = 'user';
    if (!nm) {
      const owner = this.ownerCode();
      if (!owner || !sameText(String(password), owner)) {
        this.failed(ip);
        this.audit({ event: 'login-failed', ip, ua: deviceName(ua), name: '(access code)' });
        throw new AccessError('access.wrong', 401);
      }
      kind = 'owner';
    } else {
      user = this.users.find((u) => u.name.toLowerCase() === nm.toLowerCase());
      // (the same work whether the name exists or not: nothing to learn from the time it takes)
      const ok = checkPassword(password, user || { salt: 'x'.repeat(32), hash: '0'.repeat(128) }) && user && !user.disabled;
      if (!ok) {
        this.failed(ip, nm);
        this.audit({ event: 'login-failed', ip, ua: deviceName(ua), name: nm });
        throw new AccessError('access.wrong', 401);
      }
      if (user.totp?.on) {
        if (!code) throw new AccessError('access.needCode', 401);
        const step = totpStep(user.totp.secret, code);
        if (step < 0 || step <= (user.totp.lastStep || 0)) {
          this.failed(ip, nm);
          this.audit({ event: 'login-failed', ip, ua: deviceName(ua), name: nm, detail: 'code' });
          throw new AccessError('access.wrongCode', 401);
        }
        user.totp.lastStep = step; // (a code works once)
      }
      user.lastLoginAt = now();
    }
    const secret = crypto.randomBytes(24).toString('base64url');
    const s = {
      id: randomId(9),
      hash: sha256(secret),
      kind,
      userId: user?.id || '',
      remember: Boolean(remember),
      createdAt: now(),
      lastSeenAt: now(),
      expiresAt: now() + (remember ? SESSION_DAYS * 86400_000 : SESSION_HOURS * 3600_000),
      ip: cleanIp(ip),
      ua: deviceName(ua),
    };
    this.sessions.push(s);
    // the oldest go first when there are too many
    this.sessions = this.sessions.filter((x) => x.expiresAt > now()).sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, MAX_SESSIONS);
    const who = kind === 'owner' ? { kind, id: 'owner', name: 'owner', role: 'admin' } : { kind, id: user.id, name: user.name, role: user.role };
    const a = cleanIp(ip);
    if (!isLoopback(a) && !this.seenIps.has(a)) {
      this.seenIps.add(a);
      if (this.settings.notifyLogins) this.notify?.('🔑 Agent HQ', `${who.name === 'owner' ? 'Someone with the access code' : who.name} signed in from a new address: ${a} (${s.ua}).`);
    }
    this.save();
    this.audit({ event: 'login', ip, ua: s.ua, who: who.name, role: who.role });
    return { session: `${s.id}.${secret}`, who, maxAge: remember ? SESSION_DAYS * 86400 : 0 };
  }

  // ---------- invite links ----------
  //
  // An admin makes a link for a person (or a few): it opens the sign-in
  // page, where they choose their own name and password, and the account
  // gets the role the admin chose. Nobody has to send a password around.
  // Only the code's hash is kept; it works until it expires or is used up,
  // and the admin can take it back. A wrong code counts as a failed sign-in.

  createInvite({ role = 'operator', note = '', days = 7, uses = 1 } = {}, by = '') {
    if (!ROLES.includes(role) || role === 'api') throw new AccessError('access.badRole');
    this.invites = this.invites.filter((i) => i.expiresAt > now() && i.used < i.uses);
    if (this.invites.length >= MAX_INVITES) throw new AccessError('access.tooMany', 409);
    const code = `hqi_${crypto.randomBytes(18).toString('base64url')}`;
    const inv = {
      id: randomId(6),
      hash: sha256(code),
      role,
      note: String(note || '').trim().slice(0, 60),
      uses: Math.max(1, Math.min(50, Math.round(Number(uses) || 1))),
      used: 0,
      names: [],
      createdBy: by,
      createdAt: now(),
      expiresAt: now() + Math.max(1, Math.min(INVITE_DAYS * 24, Math.round((Number(days) || 7) * 24))) * 3600_000,
    };
    this.invites.push(inv);
    this.save();
    this.audit({ event: 'invite-made', who: by, detail: `${role}${inv.note ? ` · ${inv.note}` : ''} · ${inv.uses}×` });
    return { ...this.inviteList().find((x) => x.id === inv.id), code };
  }

  inviteList() {
    return this.invites.filter((i) => i.expiresAt > now() && i.used < i.uses).map((i) => ({ id: i.id, role: i.role, note: i.note, uses: i.uses, used: i.used, names: i.names, createdBy: i.createdBy, createdAt: i.createdAt, expiresAt: i.expiresAt }));
  }

  revokeInvite(id, by = '') {
    const before = this.invites.length;
    this.invites = this.invites.filter((i) => i.id !== id);
    if (before === this.invites.length) throw new AccessError('access.noInvite', 404);
    this.save();
    this.audit({ event: 'invite-revoked', who: by, detail: id });
    return true;
  }

  // The invite a code belongs to, while it still works (else null).
  inviteFor(code) {
    const h = sha256(String(code || ''));
    return this.invites.find((i) => sameText(i.hash, h) && i.expiresAt > now() && i.used < i.uses) || null;
  }

  // Someone opened the link: what it offers (a wrong code counts as a failure).
  peekInvite(code, ip = '') {
    if (this.locked(ip)) throw new AccessError('access.locked', 429, { minutes: Math.ceil((this.locked(ip) - now()) / 60_000) });
    const inv = this.inviteFor(code);
    if (!inv) {
      this.failed(ip);
      throw new AccessError('access.badInvite', 404);
    }
    return { role: inv.role, note: inv.note, expiresAt: inv.expiresAt };
  }

  // …and made their account: it's signed in at once.
  acceptInvite({ code, name, password, remember = true, ip = '', ua = '' } = {}) {
    if (this.locked(ip)) throw new AccessError('access.locked', 429, { minutes: Math.ceil((this.locked(ip) - now()) / 60_000) });
    const inv = this.inviteFor(code);
    if (!inv) {
      this.failed(ip);
      this.audit({ event: 'invite-failed', ip, ua: deviceName(ua) });
      throw new AccessError('access.badInvite', 404);
    }
    const user = this.addUser({ name, password, role: inv.role }, `invite ${inv.id}${inv.createdBy ? ` (${inv.createdBy})` : ''}`);
    inv.used++;
    inv.names.push(user.name);
    if (inv.used >= inv.uses) this.invites = this.invites.filter((i) => i !== inv);
    this.save();
    this.audit({ event: 'invite-used', ip, ua: deviceName(ua), who: user.name, role: user.role, detail: inv.id });
    this.notify?.('👋 Agent HQ', `${user.name} made an account with an invite link (${user.role}).`);
    return this.login({ name: user.name, password, remember, ip, ua });
  }

  logout(sessionId) {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
    if (this.sessions.length !== before) this.save();
    return before !== this.sessions.length;
  }

  // Every session of a user (or the owner's), e.g. after a new password.
  endSessionsOf(userId, { except = '' } = {}) {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id === except || (userId === 'owner' ? s.kind !== 'owner' : s.userId !== userId));
    if (before !== this.sessions.length) this.save();
    return before - this.sessions.length;
  }

  sessionList() {
    return this.sessions.filter((s) => s.expiresAt > now()).sort((a, b) => b.lastSeenAt - a.lastSeenAt).map((s) => ({
      id: s.id,
      who: s.kind === 'owner' ? 'owner' : this.users.find((u) => u.id === s.userId)?.name || '?',
      role: s.kind === 'owner' ? 'admin' : this.users.find((u) => u.id === s.userId)?.role || '',
      ip: s.ip,
      device: s.ua,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      remember: s.remember,
    }));
  }

  // ---------- users ----------

  userList() {
    return this.users.map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt || 0,
      twoStep: Boolean(u.totp?.on),
      disabled: Boolean(u.disabled),
      sessions: this.sessions.filter((s) => s.userId === u.id && s.expiresAt > now()).length,
    }));
  }

  addUser({ name, password, role = 'operator' }, by = '') {
    const nm = String(name || '').trim();
    if (!/^[\p{L}\p{N}._-]{2,40}$/u.test(nm)) throw new AccessError('access.badName');
    if (this.users.some((u) => u.name.toLowerCase() === nm.toLowerCase())) throw new AccessError('access.nameTaken', 409);
    if (!ROLES.includes(role) || role === 'api') throw new AccessError('access.badRole');
    goodPassword(password);
    if (this.users.length >= MAX_USERS) throw new AccessError('access.tooMany', 409);
    const u = { id: randomId(6), name: nm, role, ...hashPassword(password), createdAt: now(), createdBy: by };
    this.users.push(u);
    this.save();
    this.audit({ event: 'user-added', who: by, detail: `${nm} (${role})` });
    return this.userList().find((x) => x.id === u.id);
  }

  updateUser(id, patch = {}, by = '') {
    const u = this.user(id);
    if (patch.role !== undefined) {
      if (!ROLES.includes(patch.role) || patch.role === 'api') throw new AccessError('access.badRole');
      if (u.role === 'admin' && patch.role !== 'admin') this.keepAnAdmin(u.id);
      u.role = patch.role;
    }
    if (patch.disabled !== undefined) {
      if (patch.disabled && u.role === 'admin') this.keepAnAdmin(u.id);
      u.disabled = Boolean(patch.disabled);
      if (u.disabled) this.endSessionsOf(u.id);
    }
    if (patch.password !== undefined) {
      goodPassword(patch.password);
      Object.assign(u, hashPassword(patch.password));
      this.endSessionsOf(u.id, { except: patch.keepSession || '' });
    }
    if (patch.twoStep === false && u.totp) delete u.totp;
    this.save();
    this.audit({ event: 'user-changed', who: by, detail: `${u.name}: ${Object.keys(patch).filter((k) => k !== 'keepSession').join(', ')}` });
    return this.userList().find((x) => x.id === u.id);
  }

  removeUser(id, by = '') {
    const u = this.user(id);
    if (u.role === 'admin') this.keepAnAdmin(u.id);
    this.users = this.users.filter((x) => x.id !== id);
    this.endSessionsOf(id);
    this.keys = this.keys.filter((k) => k.userId !== id); // (their own keys go with them)
    this.save();
    this.audit({ event: 'user-removed', who: by, detail: u.name });
    return true;
  }

  user(id) {
    const u = this.users.find((x) => x.id === id || x.name.toLowerCase() === String(id).toLowerCase());
    if (!u) throw new AccessError('access.noUser', 404);
    return u;
  }

  // The last admin account can't go (the access code still would, but
  // people forget where it is).
  keepAnAdmin(id) {
    if (!this.users.some((u) => u.id !== id && u.role === 'admin' && !u.disabled)) throw new AccessError('access.lastAdmin', 409);
  }

  // The second step: a secret to put in the authenticator app (shown as a QR
  // code), turned on once the first code from the app is right.
  startTwoStep(id) {
    const u = this.user(id);
    const secret = base32(crypto.randomBytes(20));
    u.totp = { ...(u.totp?.on ? u.totp : {}), pending: secret };
    this.save();
    return { secret, uri: `otpauth://totp/${encodeURIComponent(`Agent HQ:${u.name}`)}?secret=${secret}&issuer=${encodeURIComponent('Agent HQ')}&period=30&digits=6` };
  }
  confirmTwoStep(id, code) {
    const u = this.user(id);
    const secret = u.totp?.pending;
    if (!secret) throw new AccessError('access.noPending', 409);
    const step = totpStep(secret, code);
    if (step < 0) throw new AccessError('access.wrongCode', 400);
    u.totp = { on: true, secret, lastStep: step };
    this.save();
    this.audit({ event: 'two-step-on', who: u.name });
    return true;
  }

  // ---------- API keys ----------

  keyList() {
    return this.keys.map((k) => ({
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      role: k.role,
      models: k.models || [],
      rpm: k.rpm || 0,
      dailyTokens: k.dailyTokens || 0,
      expiresAt: k.expiresAt || 0,
      createdAt: k.createdAt,
      createdBy: k.createdBy || '',
      owner: k.userId ? this.users.find((u) => u.id === k.userId)?.name || '' : '',
      lastUsedAt: k.lastUsedAt || 0,
      lastIp: k.lastIp || '',
      lastUa: k.lastUa || '',
      expired: Boolean(k.expiresAt && k.expiresAt < now()),
    }));
  }

  // The key itself is shown once, here; only its SHA-256 is kept.
  createKey({ name, role = 'api', models = [], rpm = 0, dailyTokens = 0, days = 0, userId = '' } = {}, by = { role: 'admin', name: '' }) {
    const nm = String(name || '').trim().slice(0, 60);
    if (!nm) throw new AccessError('access.keyName');
    if (!ROLES.includes(role)) throw new AccessError('access.badRole');
    // (nobody makes a key that can do more than they can)
    if (rank(role) > rank(by.role)) throw new AccessError('access.denied', 403);
    if (this.keys.length >= MAX_KEYS) throw new AccessError('access.tooMany', 409);
    const secret = `ahq_${crypto.randomBytes(24).toString('base64url')}`;
    const k = {
      id: randomId(6),
      name: nm,
      prefix: `${secret.slice(0, 10)}…`,
      hash: sha256(secret),
      role,
      models: (Array.isArray(models) ? models : String(models).split(',')).map((m) => String(m).trim()).filter(Boolean).slice(0, 50),
      rpm: Math.max(0, Math.min(100_000, Math.round(Number(rpm) || 0))),
      dailyTokens: Math.max(0, Math.round(Number(dailyTokens) || 0)),
      expiresAt: Number(days) > 0 ? now() + Math.min(3650, Number(days)) * 86400_000 : 0,
      createdAt: now(),
      createdBy: by.name || '',
      userId: userId || '',
    };
    this.keys.push(k);
    this.save();
    this.audit({ event: 'key-created', who: by.name, detail: `${nm} (${role})` });
    return { key: secret, ...this.keyList().find((x) => x.id === k.id) };
  }

  revokeKey(id, by = '') {
    const k = this.keys.find((x) => x.id === id);
    if (!k) throw new AccessError('access.noKey', 404);
    this.keys = this.keys.filter((x) => x.id !== id);
    this.recent.delete(id);
    this.save();
    this.audit({ event: 'key-revoked', who: by, detail: k.name });
    return true;
  }

  // May this key use this model? (a list of names; a name without a tag
  // means every tag of it: "qwen3" lets qwen3:8b through)
  modelAllowed(who, model) {
    const list = who?.key?.models || [];
    if (!list.length || !model) return true;
    const m = String(model).toLowerCase();
    return list.some((x) => {
      const y = x.toLowerCase();
      return y === m || (!y.includes(':') && m.split(':')[0] === y) || (y.endsWith(':latest') && m === y.slice(0, -7));
    });
  }

  // ---------- the audit log ----------

  audit(entry) {
    const line = `${JSON.stringify({ at: now(), ...entry, ip: entry.ip ? cleanIp(entry.ip) : undefined })}\n`;
    try {
      fs.mkdirSync(path.dirname(this.auditFile), { recursive: true });
      try {
        if (fs.statSync(this.auditFile).size > AUDIT_MAX_BYTES) fs.renameSync(this.auditFile, `${this.auditFile.slice(0, -6)}.1.jsonl`);
      } catch {
        // (none yet)
      }
      fs.appendFileSync(this.auditFile, line, { mode: 0o600 });
    } catch {
      // (a full disk doesn't stop the request)
    }
  }

  // The newest entries first; q filters by any word in them.
  auditTail({ limit = 200, q = '' } = {}) {
    const read = (f) => {
      try {
        return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      } catch {
        return [];
      }
    };
    let lines = read(this.auditFile);
    if (lines.length < limit) lines = [...read(`${this.auditFile.slice(0, -6)}.1.jsonl`), ...lines];
    const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      if (words.length && !words.every((w) => lines[i].toLowerCase().includes(w))) continue;
      try {
        out.push(JSON.parse(lines[i]));
      } catch {
        // (a half-written line)
      }
    }
    return out;
  }
}

function goodPassword(password) {
  const p = String(password || '');
  if (p.length < 8 || p.length > 200) throw new AccessError('access.shortPassword');
}

function cleanSettings(raw = {}) {
  const d = DEFAULT_SETTINGS;
  const r = raw && typeof raw === 'object' ? raw : {};
  const h = r.https && typeof r.https === 'object' ? r.https : {};
  const g = r.gateway && typeof r.gateway === 'object' ? r.gateway : {};
  const port = (v, def) => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 65535 ? Number(v) : def);
  const int = (v, def, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : def);
  const names = (Array.isArray(h.names) ? h.names : []).map((n) => String(n).trim().toLowerCase()).filter((n) => /^[a-z0-9.*:-]{1,253}$/.test(n)).slice(0, 20);
  return {
    remoteAdmin: typeof r.remoteAdmin === 'boolean' ? r.remoteAdmin : d.remoteAdmin,
    allow: [...new Set((Array.isArray(r.allow) ? r.allow : []).map((e) => parseRange(e)?.text).filter(Boolean))].slice(0, 100),
    metricsPublic: typeof r.metricsPublic === 'boolean' ? r.metricsPublic : d.metricsPublic,
    notifyLogins: typeof r.notifyLogins === 'boolean' ? r.notifyLogins : d.notifyLogins,
    https: {
      on: typeof h.on === 'boolean' ? h.on : d.https.on,
      port: port(h.port, d.https.port),
      only: typeof h.only === 'boolean' ? h.only : d.https.only,
      cert: h.cert === 'files' ? 'files' : 'self',
      certFile: typeof h.certFile === 'string' ? h.certFile.trim().slice(0, 500) : '',
      keyFile: typeof h.keyFile === 'string' ? h.keyFile.trim().slice(0, 500) : '',
      names: [...new Set(names)],
    },
    gateway: {
      on: typeof g.on === 'boolean' ? g.on : d.gateway.on,
      parallel: int(g.parallel, d.gateway.parallel, 1, 64),
      queue: int(g.queue, d.gateway.queue, 0, 1000),
      cors: typeof g.cors === 'boolean' ? g.cors : d.gateway.cors,
    },
  };
}
