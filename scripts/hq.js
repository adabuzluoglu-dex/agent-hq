// Talks to the Agent HQ that runs on this PC, for the command-line scripts
// (doctor.js, improve.js). It finds the port (PORT, or 3000) and, when Agent
// HQ runs in iPad mode, the access token in its data folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDirOf } from '../server/datadir.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = dataDirOf(ROOT);

export function option(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const PORT = Number(option('port', process.env.PORT || 3000));
const BASE = `http://127.0.0.1:${PORT}`;
function token() {
  if (process.env.ACCESS_TOKEN) return process.env.ACCESS_TOKEN;
  try {
    return fs.readFileSync(path.join(DATA_DIR, 'access-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

export async function hq(pathname, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(BASE + pathname, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Access-Token': token() },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10 * 60_000),
    });
  } catch {
    console.error(`\nAgent HQ isn't running at ${BASE}. Start it first (Start Agent HQ), then run this again.`);
    process.exit(2);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

// The English texts of the interface, to print what the server says in words.
let words = null;
export function say(key, vars = {}) {
  if (!words) {
    try {
      words = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'locales', 'en.json'), 'utf8'));
    } catch {
      words = {};
    }
  }
  const text = Object.hasOwn(words, key) ? words[key] : key;
  return String(text).replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
