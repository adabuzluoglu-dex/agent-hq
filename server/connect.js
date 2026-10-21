import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
const qrcodeTerminal = require('qrcode-terminal');

// When the HQ is reachable from other devices (iPad, phone) every API call
// needs this token. It is generated once and kept in the data folder so the
// link on your iPad keeps working after restarts.
export function loadAccessToken(dataDir) {
  if (process.env.ACCESS_TOKEN) return process.env.ACCESS_TOKEN;
  const file = path.join(dataDir, 'access-token');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved) return saved;
  } catch {
    // first run
  }
  const token = crypto.randomBytes(12).toString('base64url');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, token, { mode: 0o600 });
  return token;
}

// http://<this computer's Wi-Fi/LAN address>:<port>/?token=…
export function lanUrls(port, token) {
  const urls = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      // virtual adapters (Docker, VMs) are rarely what the iPad can reach
      const virtual = /^(docker|br-|veth|vbox|vmnet|utun|tun)/i.test(name);
      urls.push({ url: `http://${a.address}:${port}/?token=${encodeURIComponent(token)}`, name, virtual });
    }
  }
  return urls.sort((a, b) => a.virtual - b.virtual).map(({ url, name }) => ({ url, name }));
}

export function qrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) rects += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  }
  const size = n + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${rects}" fill="#000"/></svg>`;
}

export function printQr(text) {
  return new Promise((resolve) => qrcodeTerminal.generate(text, { small: true }, (out) => resolve(out)));
}
