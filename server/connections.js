import fs from 'node:fs';
import path from 'node:path';
import { BUSINESS_FIELDS } from '../public/js/sectors.js';
import { postToAutomation, webSearch } from './tools.js';
import { autostartInfo } from './shortcut.js';
import { makeDirSync } from './safedir.js';

export { setAutostart } from './shortcut.js';

// The setup's Connections step: what the agents are connected to, a test for
// each connection, and starting Agent HQ with Windows (shortcut.js).

// Can the agents' files be copied into this folder?
export function folderStatus(dir) {
  if (!dir) return { set: false, ok: false, error: '' };
  if (!path.isAbsolute(dir)) return { set: true, ok: false, error: 'conn.folderAbsolute' };
  try {
    makeDirSync(dir);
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
    ai: { ready: brain.ready, model: brain.model, problem: brain.problem },
    business: { filled: BUSINESS_FIELDS.filter(([key]) => business[key]).length, total: BUSINESS_FIELDS.length },
    search: { provider: d.searchProvider, braveSet: Boolean(d.braveApiKey), tavilySet: Boolean(d.tavilyApiKey), offline: d.offline },
    notify: { set: Boolean(d.notifyUrl) },
    publish: { set: Boolean(d.publishUrl), mode: d.publishMode },
    folder: { path: d.workFolder, ...folderStatus(d.workFolder) },
    apps: { count: apps.reduce((n, x) => n + x, 0), agents: apps.filter(Boolean).length },
    devices: { lan },
    autostart: autostartInfo(root),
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
