import fs from 'node:fs';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { makeDirSync } from './safedir.js';

// Backups: one .zip with the tasks, results, memories, library, the files
// agents made and (optionally) the files you gave them. API keys are left
// out unless asked for, so a backup can be shared or moved safely.
const MANIFEST = 'agent-hq-backup.json';
// (own: our own AI, what it has learned and its model)
const FOLDERS = ['memory', 'library', 'workspace', 'watch', 'own'];
// (with "files": the agents' files and the files given with tasks)
const FILE_FOLDERS = ['uploads', 'task-files'];
const MAX_TOTAL = 1024 * 1024 * 1024; // 1 GB unpacked

function addFolder(out, root, rel) {
  const dir = path.join(root, rel);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) addFolder(out, root, child);
    else if (e.isFile() && !e.name.endsWith('.tmp')) out[child] = new Uint8Array(fs.readFileSync(path.join(root, child)));
  }
}

export function createBackup({ dataDir, store, config, withKeys = false, withFiles = false }) {
  store.flush();
  const files = {
    [MANIFEST]: strToU8(JSON.stringify({ app: 'agent-hq', version: 2, createdAt: new Date().toISOString(), withKeys, withFiles }, null, 2)),
    'config.json': strToU8(JSON.stringify(config.exportData(withKeys), null, 2)),
  };
  try {
    files['state.json'] = new Uint8Array(fs.readFileSync(path.join(dataDir, 'state.json')));
  } catch {
    // nothing saved yet
  }
  // the accounts (accounts.js): the sites and what the team may use; their API keys only with the keys
  try {
    const acc = JSON.parse(fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8'));
    if (!withKeys) for (const k of Object.values(acc.keys || {})) if (k && typeof k === 'object') k.key = '';
    files['accounts.json'] = strToU8(JSON.stringify(acc, null, 2));
  } catch {
    // none yet
  }
  for (const folder of [...FOLDERS, ...(withFiles ? FILE_FOLDERS : [])]) addFolder(files, dataDir, folder);
  const total = Object.values(files).reduce((s, f) => s + f.length, 0);
  if (total > MAX_TOTAL) throw new Error('backup.tooBig');
  return Buffer.from(zipSync(files, { level: 6 }));
}

// Checks a backup zip and returns its files: { 'state.json': Uint8Array, … }.
export function readBackup(buffer) {
  let total = 0;
  let files;
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter: (f) => {
        total += f.originalSize;
        if (total > MAX_TOTAL) throw new Error('backup.tooBig');
        return true;
      },
    });
  } catch (err) {
    throw new Error(err.message === 'backup.tooBig' ? 'backup.tooBig' : 'backup.notZip');
  }
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(files[MANIFEST]));
  } catch {
    throw new Error('backup.notBackup');
  }
  if (manifest?.app !== 'agent-hq') throw new Error('backup.notBackup');
  const out = {};
  for (const [raw, data] of Object.entries(files)) {
    const name = raw.replace(/\\/g, '/');
    if (name === MANIFEST || name.endsWith('/')) continue;
    const parts = name.split('/');
    if (parts.some((p) => !p || p === '.' || p === '..') || path.isAbsolute(name)) throw new Error('backup.badPath');
    const ok = name === 'state.json' || name === 'config.json' || name === 'accounts.json' || (parts.length > 1 && [...FOLDERS, ...FILE_FOLDERS].includes(parts[0]));
    if (ok) out[name] = data;
  }
  return { manifest, files: out };
}

// Writes a checked backup into the data folder, replacing what it contains.
// API keys missing from the backup are kept from the current settings.
export function restoreBackup({ dataDir, config }, { files }) {
  const folders = new Set(Object.keys(files).filter((n) => n.includes('/')).map((n) => n.split('/')[0]));
  for (const folder of folders) fs.rmSync(path.join(dataDir, folder), { recursive: true, force: true });
  for (const [name, data] of Object.entries(files)) {
    if (name === 'config.json' || name === 'accounts.json') continue;
    // (a name Windows doesn't allow, from a backup made on another system, gets _ for those characters)
    const parts = name.split('/').map((p) => (process.platform === 'win32' ? p.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '_') : p));
    const dest = path.join(dataDir, ...parts);
    if (!dest.startsWith(path.resolve(dataDir) + path.sep)) throw new Error('backup.badPath');
    makeDirSync(path.dirname(dest));
    fs.writeFileSync(dest, data);
  }
  if (files['config.json']) {
    const incoming = JSON.parse(new TextDecoder().decode(files['config.json']));
    const current = config.exportData(true);
    // keys and links that are already set here stay, when the backup has none
    // (Brain 1's keys too: Claude doing the team's work needs its key)
    for (const key of ['notifyUrl', 'braveApiKey', 'tavilyApiKey', 'publishUrl', 'coachClaudeKey', 'coachGeminiKey']) incoming[key] ||= current[key] || '';
    incoming.agents ||= {};
    for (const ai of incoming.localAis || []) {
      ai.apiKey ||= (current.localAis || []).find((x) => x.url === ai.url)?.apiKey || '';
    }
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(incoming, null, 2), { mode: 0o600 });
  }
  if (files['accounts.json']) {
    const incoming = JSON.parse(new TextDecoder().decode(files['accounts.json']));
    let current = {};
    try {
      current = JSON.parse(fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8'));
    } catch {
      // none here yet
    }
    // API keys set here stay, when the backup has none
    incoming.keys ||= {};
    for (const [id, k] of Object.entries(current.keys || {})) {
      if (!k?.key) continue;
      if (!incoming.keys[id]) incoming.keys[id] = k;
      else if (!incoming.keys[id].key) incoming.keys[id].key = k.key;
    }
    fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify(incoming, null, 2), { mode: 0o600 });
  }
}
