import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';

// Talking to another Agent HQ (the `agent` command on another computer, and
// a PC lending its power to a mother PC): node's http/https, because fetch
// can't take a certificate authority of its own, and an Agent HQ's HTTPS
// certificate comes from its own authority (trusted once its fingerprint is
// checked).

const isAddress = (h) => /^[\d.]+$/.test(h) || h.includes(':');
const tlsOptions = (u, ca, insecure) => (u.protocol === 'https:' ? { ca: ca || undefined, rejectUnauthorized: !insecure, servername: isAddress(u.hostname) ? undefined : u.hostname } : {});

// One request, the whole answer read: { status, headers, text, json, peer }.
export function request(url, { method = 'GET', headers = {}, body, ca, insecure = false, timeout = 20_000, agent = `agent-hq-cli (${os.platform()})`, signal } = {}) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': agent, ...headers },
      ...tlsOptions(u, ca, insecure),
      timeout,
      signal,
    }, (res) => {
      // (the certificate while the connection is still open)
      const peer = res.socket?.getPeerCertificate ? res.socket.getPeerCertificate(true) : null;
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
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
    if (body) req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    req.end();
  });
}

// A request whose body is sent as it comes (an answer streamed to the mother
// PC): returns { req, done } — write to req, end it; done resolves to
// { status, text } once the other side answered.
export function upload(url, { method = 'POST', headers = {}, ca, timeout = 30 * 60_000, agent = 'agent-hq' } = {}) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : http;
  let req;
  const done = new Promise((resolve, reject) => {
    req = mod.request(u, { method, headers: { 'User-Agent': agent, 'Transfer-Encoding': 'chunked', ...headers }, ...tlsOptions(u, ca, false), timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
  });
  done.catch(() => {}); // (the caller looks at it when it wants)
  return { req, done };
}

// The server's certificate, and its authority when it made it itself:
// { selfMade, caPem, caFingerprint, fingerprint, subject, validTo, signedByCa }.
export async function inspectTls(url, { agent } = {}) {
  const got = await request(`${url}/auth/ca`, { insecure: true, ...(agent ? { agent } : {}) });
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

// "AB:CD:…" or "abcd…" → "ABCD…" (fingerprints compared the same way).
export const bareFingerprint = (fp) => String(fp || '').toUpperCase().replace(/[^0-9A-F]/g, '');
