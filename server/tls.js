import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

// HTTPS for the other devices, with certificates Agent HQ makes itself (no
// OpenSSL needed): a private certificate authority of this server's own
// ("Agent HQ CA", 10 years), and from it the server's certificate (about a
// year, made again by itself before it runs out, or when the server gets an
// address or a name it doesn't cover yet). A device that installs the CA's
// certificate once (the Server page offers it, with its fingerprint to
// compare) trusts this server without warnings; the `agent` command does
// that for itself when it connects. Or the user's own certificate files
// (Let's Encrypt, a company CA), read again when they change.
//
// The keys are elliptic-curve P-256; the certificates are written in DER by
// hand below (X.509 v3, ECDSA with SHA-256).

export class TlsError extends Error {
  constructor(key, vars = {}) {
    super(key);
    this.vars = vars;
  }
}

// ---------- DER, the bytes a certificate is made of ----------

const lenOf = (n) => {
  if (n < 128) return Buffer.from([n]);
  const bytes = [];
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 255);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), lenOf(body.length), body]);
const seq = (...items) => tlv(0x30, Buffer.concat(items));
const set = (...items) => tlv(0x31, Buffer.concat(items));
// A positive INTEGER in its shortest form, as DER wants it: no 0 byte in front
// unless the next one starts with a 1 bit (a random serial can start with 0:
// written as it was, one certificate in about 256 couldn't be read)
export function derInteger(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0 && !(buf[i + 1] & 0x80)) i++;
  const body = buf.subarray(i);
  return tlv(0x02, body[0] & 0x80 ? Buffer.concat([Buffer.from([0]), body]) : body);
}
const integer = derInteger;
const small = (n) => integer(Buffer.from([n]));
const bool = (b) => tlv(0x01, Buffer.from([b ? 0xff : 0]));
const octets = (buf) => tlv(0x04, buf);
const bits = (buf, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const explicit = (n, body) => tlv(0xa0 | n, body);
const implicit = (n, buf) => tlv(0x80 | n, buf);
function oid(text) {
  const parts = text.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (const p of parts.slice(2)) {
    const chunk = [p & 0x7f];
    for (let x = p >>> 7; x > 0; x >>>= 7) chunk.unshift((x & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}
function time(date) {
  const iso = date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z'; // YYYYMMDDHHMMSSZ
  return date.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(iso.slice(2))) : tlv(0x18, Buffer.from(iso));
}

const OID = {
  ecdsaSha256: '1.2.840.10045.4.3.2',
  cn: '2.5.4.3',
  org: '2.5.4.10',
  basic: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  san: '2.5.29.17',
  ski: '2.5.29.14',
  aki: '2.5.29.35',
  serverAuth: '1.3.6.1.5.5.7.3.1',
};

const nameOf = (cn) => seq(set(seq(oid(OID.org), utf8('Agent HQ'))), set(seq(oid(OID.cn), utf8(cn))));
const ext = (id, value, critical = false) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const keyId = (publicKey) => crypto.createHash('sha1').update(publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)).digest();
function ipBytes(ip) {
  if (net.isIPv4(ip)) return Buffer.from(ip.split('.').map(Number));
  // IPv6: expand "::" and write the 8 groups
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const groups = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16) || 0, i * 2));
  return out;
}
const pem = (label, der) => `-----BEGIN ${label}-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;

// A certificate: subject `cn`, signed by `issuer` ({ cn, key, publicKey });
// ca: true for the authority itself.
export function makeCertificate({ cn, publicKey, issuer, ca = false, days, dns = [], ips = [] }) {
  const notBefore = new Date(Date.now() - 60 * 60_000); // (an hour back: clocks differ a little)
  const notAfter = new Date(Date.now() + days * 86400_000);
  const serial = crypto.randomBytes(16);
  serial[0] &= 0x7f;
  const exts = [
    ext(OID.basic, ca ? seq(bool(true), small(0)) : seq(), true),
    // CA: digitalSignature, keyCertSign, cRLSign · server: digitalSignature
    ext(OID.keyUsage, ca ? bits(Buffer.from([0x86]), 1) : bits(Buffer.from([0x80]), 7), true),
    ext(OID.ski, octets(keyId(publicKey))),
  ];
  if (!ca) {
    exts.push(ext(OID.extKeyUsage, seq(oid(OID.serverAuth))));
    exts.push(ext(OID.aki, seq(implicit(0, keyId(issuer.publicKey)))));
    const names = [...dns.map((d) => implicit(2, Buffer.from(d, 'ascii'))), ...ips.map((ip) => implicit(7, ipBytes(ip)))];
    exts.push(ext(OID.san, seq(...names)));
  }
  const algorithm = seq(oid(OID.ecdsaSha256));
  const tbs = seq(
    explicit(0, small(2)), // v3
    integer(serial),
    algorithm,
    nameOf(issuer.cn),
    seq(time(notBefore), time(notAfter)),
    nameOf(cn),
    publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, seq(...exts)),
  );
  const signature = crypto.sign('sha256', tbs, { key: issuer.key, dsaEncoding: 'der' });
  return pem('CERTIFICATE', seq(tbs, algorithm, bits(signature)));
}

const newKey = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const fingerprint = (certPem) => new crypto.X509Certificate(certPem).fingerprint256;

// ---------- this server's names and addresses ----------

// What a device may type to reach this server: its name, name.local, its
// addresses (and Tailscale's, which are on an interface too), and the
// extra names and addresses from the Server page (a domain, a public address).
export function ownNames(extra = [], more = {}) {
  const dns = new Set(['localhost']);
  const ips = new Set(['127.0.0.1', '::1']);
  const host = os.hostname().toLowerCase();
  if (/^[a-z0-9.-]+$/.test(host)) {
    dns.add(host);
    if (!host.includes('.')) dns.add(`${host}.local`);
  }
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.internal) continue;
      if (a.family === 'IPv6' && /^fe80/i.test(a.address)) continue; // (link-local: different on every device)
      ips.add(a.address.split('%')[0]);
    }
  }
  for (const d of more.dns || []) if (d) dns.add(String(d).replace(/\.$/, '').toLowerCase());
  for (const ip of more.ips || []) if (net.isIP(ip)) ips.add(ip);
  for (const e of extra) {
    if (net.isIP(e)) ips.add(e);
    else if (/^[a-z0-9*.-]+$/i.test(e)) dns.add(e.toLowerCase());
  }
  return { dns: [...dns], ips: [...ips] };
}

// ---------- the store: data/tls ----------

export class Tls {
  constructor({ dataDir }) {
    this.dir = path.join(dataDir, 'tls');
    this.cached = null;
  }

  file(name) {
    return path.join(this.dir, name);
  }
  write(name, text) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file(name), text, { mode: name.includes('key') ? 0o600 : 0o644 });
  }
  read(name) {
    try {
      return fs.readFileSync(this.file(name), 'utf8');
    } catch {
      return '';
    }
  }

  // The authority, made the first time (it stays: devices trust it).
  ca() {
    let key = this.read('ca-key.pem');
    let cert = this.read('ca-cert.pem');
    try {
      if (key && cert && new Date(new crypto.X509Certificate(cert).validTo) > new Date(Date.now() + 30 * 86400_000)) {
        return { cn: subjectCn(cert), key: crypto.createPrivateKey(key), publicKey: crypto.createPublicKey(cert), cert };
      }
    } catch {
      // damaged: made again
    }
    const pair = newKey();
    const cn = `Agent HQ CA (${os.hostname().slice(0, 40)})`;
    cert = makeCertificate({ cn, publicKey: pair.publicKey, issuer: { cn, key: pair.privateKey, publicKey: pair.publicKey }, ca: true, days: 3650 });
    key = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
    this.write('ca-key.pem', key);
    this.write('ca-cert.pem', cert);
    this.write('server-cert.pem', ''); // (the old server certificate was from another authority)
    return { cn, key: pair.privateKey, publicKey: pair.publicKey, cert };
  }

  // { key, cert, ca, source, fingerprint, caFingerprint, notAfter, dns, ips }
  // for the HTTPS server. settings: the Server page's https settings.
  material(settings, more = {}) {
    if (settings.cert === 'files') {
      let key;
      let cert;
      try {
        key = fs.readFileSync(settings.keyFile, 'utf8');
        cert = fs.readFileSync(settings.certFile, 'utf8');
      } catch (err) {
        throw new TlsError('tls.noFiles', { detail: err.message });
      }
      let x509;
      try {
        x509 = new crypto.X509Certificate(cert);
        if (!x509.checkPrivateKey(crypto.createPrivateKey(key))) throw new Error('the key is not this certificate\'s');
      } catch (err) {
        throw new TlsError('tls.badFiles', { detail: err.message });
      }
      return { key, cert, ca: '', source: 'files', fingerprint: x509.fingerprint256, caFingerprint: '', notAfter: Date.parse(x509.validTo), subject: x509.subject.replace(/\n/g, ', '), names: sanOf(x509) };
    }
    const want = ownNames(settings.names, more);
    const ca = this.ca();
    let key = this.read('server-key.pem');
    let cert = this.read('server-cert.pem');
    let fresh = false;
    try {
      if (!key || !cert) throw new Error('none');
      const x = new crypto.X509Certificate(cert);
      const has = new Set(sanOf(x).map(canon));
      const covers = want.dns.every((d) => has.has(`DNS:${d}`)) && want.ips.every((ip) => has.has(`IP:${ipBytes(ip).toString('hex')}`));
      if (!covers || new Date(x.validTo) < new Date(Date.now() + 30 * 86400_000) || !x.verify(ca.publicKey)) throw new Error('renew');
    } catch {
      const pair = newKey();
      cert = makeCertificate({ cn: want.dns.find((d) => d !== 'localhost') || 'localhost', publicKey: pair.publicKey, issuer: ca, days: 397, dns: want.dns, ips: want.ips });
      key = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
      this.write('server-key.pem', key);
      this.write('server-cert.pem', cert);
      fresh = true;
    }
    const x = new crypto.X509Certificate(cert);
    return { key, cert, ca: ca.cert, source: 'self', fresh, fingerprint: x.fingerprint256, caFingerprint: fingerprint(ca.cert), notAfter: Date.parse(x.validTo), subject: x.subject.replace(/\n/g, ', '), names: sanOf(x) };
  }

  caCert() {
    return this.read('ca-cert.pem') || this.ca().cert;
  }
}

function subjectCn(certPem) {
  return /CN=([^\n]+)/.exec(new crypto.X509Certificate(certPem).subject)?.[1] || 'Agent HQ CA';
}
function sanOf(x509) {
  return String(x509.subjectAltName || '').split(/,\s*/).filter(Boolean);
}
// 'DNS:host' / 'IP Address:0:0:0:0:0:0:0:1' → one way of writing each
function canon(entry) {
  const ip = /^IP Address:(.+)$/.exec(entry)?.[1];
  if (ip && net.isIP(ip)) return `IP:${ipBytes(ip).toString('hex')}`;
  return entry.toLowerCase().replace(/^dns:/, 'DNS:');
}
