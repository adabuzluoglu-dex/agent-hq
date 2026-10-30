import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUSINESS_FIELDS } from '../public/js/sectors.js';
import { postToAutomation, webSearch } from './tools.js';

// The setup's Connections step: what the agents are connected to, a test for
// each connection, and starting Agent HQ with Windows.

const startupShortcut = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Agent HQ.lnk');

// Only the Windows package has the launcher a startup shortcut opens.
export function autostartInfo(root) {
  const launcher = path.join(root, 'Start Agent HQ.cmd');
  if (process.platform !== 'win32') return { supported: false, enabled: false, reason: 'notWindows' };
  if (!fs.existsSync(launcher)) return { supported: false, enabled: false, reason: 'notPackage' };
  return { supported: true, enabled: fs.existsSync(startupShortcut()), reason: '' };
}

// Same shortcut as "Start with Windows.cmd": minimized, without opening the browser.
export function setAutostart(root, on) {
  if (!autostartInfo(root).supported) return Promise.reject(new Error('conn.autostartUnsupported'));
  if (!on) {
    fs.rmSync(startupShortcut(), { force: true });
    return Promise.resolve();
  }
  const q = (s) => s.replace(/'/g, "''");
  const script = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\\Agent HQ.lnk'); $s.TargetPath = '${q(path.join(root, 'Start Agent HQ.cmd'))}'; $s.Arguments = '--background'; $s.WorkingDirectory = '${q(root)}'; $s.WindowStyle = 7; $s.Save()`;
  return new Promise((resolve, reject) => {
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    child.on('error', () => reject(new Error('conn.autostartFailed')));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('conn.autostartFailed'))));
  });
}

// Can the agents' files be copied into this folder?
export function folderStatus(dir) {
  if (!dir) return { set: false, ok: false, error: '' };
  if (!path.isAbsolute(dir)) return { set: true, ok: false, error: 'conn.folderAbsolute' };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return { set: true, ok: true, error: '' };
  } catch (err) {
    return { set: true, ok: false, error: 'conn.folderError', detail: err.code || err.message };
  }
}

export function connectionStatus({ config, root, lan }) {
  const d = config.data;
  const brain = config.generalBrain(); // the team's AI
  const business = d.business || {};
  const apps = Object.values(d.agents).map((a) => (a.apps || []).length);
  return {
    ai: { ready: brain.ready, provider: brain.provider, model: brain.model, problem: brain.problem },
    business: { filled: BUSINESS_FIELDS.filter(([key]) => business[key]).length, total: BUSINESS_FIELDS.length },
    search: { provider: d.searchProvider, braveSet: Boolean(d.braveApiKey), tavilySet: Boolean(d.tavilyApiKey), offline: d.offline },
    notify: { set: Boolean(d.notifyUrl) },
    publish: { set: Boolean(d.publishUrl), mode: d.publishMode },
    folder: { path: d.workFolder, ...folderStatus(d.workFolder) },
    apps: { count: apps.reduce((n, x) => n + x, 0), agents: apps.filter(Boolean).length },
    devices: { lan },
    autostart: autostartInfo(root),
    budget: { limit: d.dailyBudget },
  };
}

// Tries a connection for real: a search, a test post, a file in the folder.
export async function testConnection(kind, { config }) {
  const d = config.data;
  if (kind === 'search') {
    const key = d.searchProvider === 'brave' ? d.braveApiKey : d.tavilyApiKey;
    if (d.searchProvider !== 'builtin' && !key) return { ok: false, error: 'conn.searchNoKey' };
    const text = await webSearch({ query: 'best time to post on Instagram' }, { search: { provider: d.searchProvider, key } });
    const fellBack = text.startsWith('(');
    const found = (text.match(/^\d+\. /gm) || []).length;
    if (!found) return { ok: false, error: 'conn.searchNothing' };
    return { ok: !fellBack, error: fellBack ? 'conn.searchFallback' : '', detail: fellBack ? text.slice(1, text.indexOf(')')) : '', found };
  }
  if (kind === 'publish') {
    if (!d.publishUrl) return { ok: false, error: 'conn.publishNoUrl' };
    try {
      await postToAutomation(d.publishUrl, { app: 'agent-hq', test: true, channel: 'test', title: 'Agent HQ test', text: 'This is a test from Agent HQ: your publishing automation works.' });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: 'conn.publishFailed', detail: err.message };
    }
  }
  if (kind === 'folder') {
    const status = folderStatus(d.workFolder);
    if (!status.set) return { ok: false, error: 'conn.folderNotSet' };
    if (!status.ok) return status;
    try {
      fs.writeFileSync(path.join(d.workFolder, 'About this folder (Agent HQ).txt'), 'Agent HQ copies the files your agents make into this folder, one folder per agent.\r\n');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: 'conn.folderError', detail: err.code || err.message };
    }
  }
  return { ok: false, error: 'Unknown connection' };
}
