import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { AGENTS, AGENT_IDS, getAgent } from './agents.js';
import { Config } from './config.js';
import { Store, PRIORITIES } from './store.js';
import { Runtime } from './runtime.js';
import { agentDir, listNotes, noteFile, noteForViewer } from './tools.js';
import { lanUrls, loadAccessToken, printQr, qrSvg } from './connect.js';
import { MAX_FILE_BYTES, deleteUpload, listUploads, readUpload, saveUpload } from './uploads.js';
import { openBrowser, systemInfo } from './system.js';
import { Memory } from './memory.js';
import { Library } from './library.js';
import { testConnection } from './errors.js';
import { normalizeApps, runApp, stopAllApps } from './apps.js';
import { ImportError, createInOllama, goodModelName, receiveFile } from './importer.js';
import { downloadGguf, hashGguf, hfModelFiles, resolveModelRef, searchHf } from './anymodel.js';
import { normalizeSchedule } from './schedule.js';
import { sendNotification } from './notify.js';
import { createBackup, readBackup, restoreBackup } from './backup.js';
import { ACHIEVEMENTS } from './achievements.js';
import { benchModel, deleteModel, installOllama, loadedModels, localBase, localStatus, ollamaBinary, probeLocal, pullModel, runOptions, scanLocal, startOllama } from './local.js';
import { LocalHost } from './host.js';
import { localType, typesAt } from '../public/js/localtypes.js';

// What kind of local AI app is at this address: by its usual port, or by the
// protocol it answers (an Ollama on another port is still Ollama).
const guessType = (url, kind) => typesAt(url)[0]?.id || (kind === 'ollama' ? 'ollama' : 'custom');
import { connectionStatus, setAutostart, testConnection as testOne } from './connections.js';
import { STEPS, Upgrader } from './upgrade.js';
import { levelOf } from '../public/js/models.js';
import { cleanEarning, earningsCsv, earningsSummary, goalProgress } from '../public/js/earnings.js';
import { missionById, missionSteps } from '../public/js/missions.js';
import { journalOf } from '../public/js/journal.js';
import { ANGLES, DEPTHS } from './research.js';
import { SECTIONS, SectionDebugger } from './debugger.js';
import { SpeedTuner } from './speed.js';
import { COACH_PROVIDERS } from './config.js';
import { Coach, CoachError } from './coach.js';
import { Advisor } from './advisor.js';
import { LEARN_MINUTES, LIBRARY_FEED, OWN_JOBS, OwnAI, WEB_PER_DAY } from './own/index.js';
import { LESSONS_PER_DAY, TUTORS, Tutor } from './own/tutor.js';
import { MAX_IMPORT_BYTES } from './own/package.js';
import { OWN_MODEL, serveOwn } from './own/serve.js';
import { CLAUDE_CODE, ClaudeCode } from './claudecode.js';
import { manifesto } from './manifesto.js';
import { Bunker } from './bunker/index.js';
import { Documents } from './documents.js';
import { ImageAI } from './images.js';
import { Terminal, stopAllRuns } from './terminal.js';
import { Chats } from './chat.js';
import { findLocalAis, startLmStudio } from './finder.js';
import { LocalWeb } from './localweb.js';

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Agent HQ needs Node.js 20 or newer (this is ${process.version}). Get the LTS version from https://nodejs.org`);
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const WORKSPACE_DIR = path.join(DATA_DIR, 'workspace');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const PORT = Number(process.env.PORT) || 3000;
const config = new Config(DATA_DIR);
// --lan (`npm run ipad`), or the iPad window's choice (config.lan), makes the
// HQ reachable from other devices on your Wi-Fi.
const HOST = process.env.HOST || (process.argv.includes('--lan') || config.data.lan ? '0.0.0.0' : '127.0.0.1');
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const ACCESS_TOKEN = LOOPBACK ? process.env.ACCESS_TOKEN || '' : loadAccessToken(DATA_DIR);
const TOKEN_COOKIE = 'hq_token';
const MAX_BACKUP_BYTES = 600 * 1024 * 1024;
const MAX_CHAIN_STEPS = 5;

const store = new Store(DATA_DIR);
const memory = new Memory(path.join(DATA_DIR, 'memory'));
const library = new Library(path.join(DATA_DIR, 'library'));
// The host of the AI on this PC: starts it with Agent HQ and keeps it running (host.js).
const host = new LocalHost({ config, dataDir: DATA_DIR });
// Measures how each model runs fastest on this PC and keeps it loaded that way (speed.js).
const speed = new SpeedTuner({ config, host });
// Brain 1: Agent HQ's own brain on Claude or Gemini, which only checks and
// improves the local AI (coach.js). Brain 2, the local AI, does all the work.
const coach = new Coach({ config, store });
// Our own AI: a small language model written for Agent HQ from scratch, which learns
// on this PC from the team's work and takes over small decisions once it has earned them (own/).
const APP_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
})();
const own = new OwnAI({ config, store, dataDir: DATA_DIR, appRoot: ROOT, agents: AGENTS.map((a) => a.id), appVersion: APP_VERSION });
// Bunker mode: an offline library on a drive the user picks, for when the internet is gone (bunker/).
const bunker = new Bunker({ config, dataDir: DATA_DIR });
own.attachBunker(bunker);
// The documents folder: the user's own documents, which the agents may search and read (documents.js).
const documents = new Documents({ config, dataDir: DATA_DIR });
// Pictures: the image app on this PC (ComfyUI, or a Stable Diffusion WebUI) the agents make images with (images.js).
const images = new ImageAI({ config });
// The chat: the user talks with a local AI of their choice, which may use the terminal when allowed (chat.js).
// The PC's terminal, one for the Terminal page and the chat: the same folder, one list of what ran (terminal.js).
const terminal = new Terminal();
// Local Web: a search engine over what's downloaded to this PC (the offline library, your documents, the team library) (localweb.js).
const localWeb = new LocalWeb({ bunker, documents, library });
// Claude Code in the Chat, on the user's Claude key (Brain 1's): it writes code and runs commands on this PC (claudecode.js).
const claudeCode = new ClaudeCode({ config, dataDir: DATA_DIR, port: PORT, token: () => ACCESS_TOKEN, manifesto: ({ chat }) => manifesto(manifestoFacts(chat)) });
const chats = new Chats({ config, dataDir: DATA_DIR, teamModel: () => host.teamModel(), terminal, localWeb, claudeCode });
const runtime = new Runtime({
  store, config, memory, library, dataDir: DATA_DIR, workspaceDir: WORKSPACE_DIR, uploadsDir: UPLOADS_DIR, watchDir: path.join(DATA_DIR, 'watch'), host, speed, coach, own, bunker, documents, images,
});
// Our own AI's tutor: Brain 1 or Brain 2 develops it while it runs (own/tutor.js).
const tutor = new Tutor({ own, coach, runtime, config });
// "Best AI for this PC" on the Training page: Brain 1 or the local AI picks the model (advisor.js).
const advisor = new Advisor({ config, store, host, runtime });
runtime.advisor = advisor;

// The one-click upgrade of the AI on this PC (upgrade.js).
const upgrader = new Upgrader({ config, runtime, host });

// "Debug with AI" for the screens (debugger.js).
const debuggers = new SectionDebugger({
  runtime, config, store, host, upgrader, library, dataDir: DATA_DIR,
  usage: () => usageView(),
  stats: () => stats(),
  connections: () => connectionStatus({ config, root: ROOT, lan: !LOOPBACK }),
  earnings: () => ({ summary: earningsSummary(store.earnings), goal: goalProgress(config.data.incomeGoal, store.earnings) }),
});

// ---------- live updates (Server-Sent Events) ----------

const clients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(payload);
}
// …only to the pages open on this PC itself (the terminal's output)
function broadcastHere(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) if (res.fromThisPc) res.write(payload);
}
for (const event of ['agent', 'task', 'log', 'notes', 'draft', 'achievement', 'library', 'earnings', 'hours', 'training', 'growth']) runtime.on(event, (data) => broadcast(event, data));
runtime.on('health', (data) => broadcast('health', { health: data }));
runtime.on('coach', (data) => broadcast('coach', { ...data, view: coachView() }));
// the bunker: downloads, indexing, the internet going and coming back (at most once a second)
let bunkerTimer = null;
bunker.on('bunker', () => {
  if (bunkerTimer) return;
  bunkerTimer = setTimeout(async () => {
    bunkerTimer = null;
    broadcast('bunker', { view: await bunker.view().catch(() => null) });
  }, 1000);
  bunkerTimer.unref?.();
});
// the documents folder: a scan's progress (at most once a second), and when it's done
let docsTimer = null;
const tellDocs = () => broadcast('documents', { view: documents.view() });
documents.on('progress', () => {
  if (docsTimer) return;
  docsTimer = setTimeout(() => {
    docsTimer = null;
    tellDocs();
  }, 1000);
  docsTimer.unref?.();
});
documents.on('changed', tellDocs);
// the image app: found, gone, busy
images.on('changed', () => broadcast('images', { view: images.view() }));
chats.on('chat', (e) => broadcast('chat', e));
for (const event of ['entry', 'cwd', 'clear']) terminal.on(event, (data) => broadcastHere('terminal', { [event]: true, ...data }));
chats.on('list', () => broadcast('chat', { list: chats.list() }));
bunker.on('ready', ({ name, articles }) => {
  runtime.unlock('bunker_ready');
  broadcast('bunker', { packReady: { name, articles } });
});
// our own AI: what it learned, a job it took over or gave back (at most once a second)
let ownTold = 0;
let ownTimer = null;
own.on('own', (data) => {
  if (data?.change === 'took') runtime.unlock('own_job');
  if (data?.change === 'brain3') {
    runtime.unlock('three_brains');
    console.log(`Our own AI has read ${(own.mindView?.tokens || 0).toLocaleString('en')} tokens: it is Brain 3 now, a local AI of its own at http://localhost:${PORT}/own/v1`);
  }
  if (data?.change) return broadcast('own', { job: data.job, change: data.change, view: own.view() });
  if (ownTimer) return;
  ownTimer = setTimeout(() => {
    ownTimer = null;
    ownTold = Date.now();
    broadcast('own', { view: own.view() });
  }, Math.max(0, 1000 - (Date.now() - ownTold)));
  ownTimer.unref?.();
});
debuggers.on('debug', (data) => broadcast('debug', data));
// The local AI's state goes to the screens and, when it changes, to this window.
const firstLine = (text) => String(text || '').split('\n').filter(Boolean).pop() || '';
const HOST_LINES = {
  starting: () => 'starting Ollama…',
  loading: (s) => `loading ${s.model} into memory…`,
  ready: (s) => `ready: ${s.model} on ${s.app}${s.version ? ` ${s.version}` : ''}${s.loadMs ? ` (loaded in ${(s.loadMs / 1000).toFixed(1)} s)` : ''}`,
  notInstalled: () => "Ollama isn't installed on this PC. Open Agent HQ and click \"Set up the local AI\".",
  down: (s) => `not running${s.error ? ` (${firstLine(s.error).slice(0, 200)})` : ''}. Agent HQ keeps trying.`,
  needsKey: (s) => `the AI at ${s.url} wants an API key (add it in the Local AI page).`,
  noModel: () => 'running, but no model is downloaded yet. Open Agent HQ to download one.',
  modelMissing: (s) => (s.model ? `the model ${s.model} isn't downloaded. Open Agent HQ to download it or pick another.` : 'no model is chosen yet. Open Agent HQ to pick one.'),
  loadFailed: (s) => `couldn't load ${s.model}: ${firstLine(s.error).slice(0, 200)}`,
};
host.on('state', (state, before) => {
  broadcast('host', state);
  if (state.phase !== before && HOST_LINES[state.phase] && listening) console.log(`   Local AI: ${HOST_LINES[state.phase](state)}`);
  // back after it was gone: waiting tasks start at once
  if (state.phase === 'ready' && before !== 'ready') runtime.localBack();
});
// the setup that runs by itself on the first start (and any other), step by step in this window
host.on('firstStart', () => console.log('\n   First start: setting up the local AI by itself (Ollama and a model that suits this PC). Follow it in Agent HQ; it can take a while.'));
let setupTold = '';
host.on('state', (state) => {
  const su = state.setup;
  if (!su || !listening) return;
  const pct = su.step === 'fetch' && su.total ? Math.floor((su.done / su.total) * 10) * 10 : -1;
  const p = state.pulls?.[0];
  const pullPct = su.step === 'download' && p?.total ? Math.floor((p.completed / p.total) * 10) * 10 : -1;
  const key = `${su.step} ${pct} ${pullPct}`;
  if (key === setupTold) return;
  setupTold = key;
  const line = {
    install: 'installing Ollama (winget)…',
    fetch: `downloading Ollama's installer… ${pct >= 0 ? `${pct}%` : ''}`,
    installer: 'installing Ollama…',
    byHand: `Ollama couldn't be installed by itself: download it from ${su.url || 'ollama.com'} and run it; the setup goes on by itself.`,
    start: 'starting Ollama…',
    download: `downloading ${su.model}… ${pullPct >= 0 ? `${pullPct}%` : ''}`,
    load: `loading ${su.model} into memory…`,
    done: `done: ${su.model} runs on this PC.`,
    failed: `stopped: ${su.error}${su.detail ? ` (${su.detail})` : ''}`,
  }[su.step];
  if (line) console.log(`   Setup: ${line.trim()}`);
});
host.on('picked', () => broadcast('snapshot', snapshot()));
host.on('fitted', ({ model, ctx, from }) => console.log(`  Local AI: ${model} doesn't fit in memory reading ${from.toLocaleString('en-US')} tokens at once, so it reads ${ctx.toLocaleString('en-US')}`));
// a download's progress, as the setup and the Local AI page show it
let pullTold = 0;
host.on('pull', (p) => {
  if (!p.done && !p.error && !p.cancelled && Date.now() - pullTold < 300) return;
  pullTold = Date.now();
  broadcast('local', { phase: 'pull', ...p });
});
let listening = false;
upgrader.on('upgrade', (data) => broadcast('upgrade', data));
upgrader.on('changed', () => broadcast('snapshot', snapshot()));
setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 25000);

// ---------- helpers ----------

// What the manifesto says of Agent HQ right now (manifesto.js), for one chat.
function manifestoFacts(chat) {
  const h = host.status();
  const tasks = [...store.tasks.values()];
  const c = config.data.coach || {};
  return {
    version: APP_VERSION,
    port: PORT,
    root: ROOT,
    dataDir: DATA_DIR,
    workspaceDir: WORKSPACE_DIR,
    documentsDir: (config.data.documents?.folders || [])[0] || '',
    workFolder: config.data.workFolder || '',
    lan: !LOOPBACK,
    offline: Boolean(config.data.offline),
    platform: process.platform,
    cwd: chat?.cwd || '',
    mode: claudeCode.modeOf(chat || {}),
    host: { app: h.app || 'Ollama', url: h.url, phase: h.phase, model: host.teamModel(), models: h.models || [] },
    agents: AGENTS.map((a) => ({ id: a.id, name: agentView(a).name, role: a.role, status: runtime.live[a.id]?.status || 'idle' })),
    tasks: { running: tasks.filter((t) => t.status === 'running').length, queued: tasks.filter((t) => t.status === 'queued').length, waiting: tasks.filter((t) => t.status === 'waiting').length },
    brain1: c.provider ? { provider: c.provider, model: c.model } : null,
    brain3: own.enabled ? { tokens: own.mindView?.tokens || 0, is: own.isBrain3 } : null,
  };
}

function agentView(agent) {
  const cfg = config.publicAgentConfig(agent.id);
  return {
    ...agent,
    name: cfg.name || agent.name,
    persona: undefined,
    live: runtime.live[agent.id],
    brain: cfg,
    stats: store.stats[agent.id] || { done: 0, failed: 0, inputTokens: 0, outputTokens: 0 },
    files: uploadCount(agent.id),
  };
}

function uploadCount(agentId) {
  try {
    return fs.readdirSync(path.join(UPLOADS_DIR, agentId)).filter((n) => n.includes('--')).length;
  } catch {
    return 0;
  }
}

// Brain 1 as the screens see it (no keys)
function coachView() {
  return { ...coach.view(), running: runtime.coaching };
}

function snapshot() {
  return {
    agents: AGENTS.map(agentView),
    tasks: [...store.tasks.values()].sort((a, b) => b.createdAt - a.createdAt).map((t) => store.summary(t)),
    settings: config.publicSettings(),
    paused: store.paused,
    achievements: store.achievements,
    libraryCount: library.list().length,
    health: runtime.health,
    improving: runtime.improving, // a self-improvement step that runs now (speed tuning holds tasks back)
    coach: coachView(), // Brain 1: Agent HQ's own brain on Claude or Gemini (coach.js)
    own: { on: own.enabled, learning: own.learning }, // our own AI (own/index.js); the Training page asks for the rest
    bunker: { set: Boolean(config.data.bunker?.dir), ready: bunker.ready, online: bunker.net.online, mode: config.data.bunker?.mode || 'auto', trouble: bunker.trouble }, // bunker mode (bunker/)
    documents: { folders: documents.folders.length, files: documents.count() }, // the documents folder (documents.js)
    images: { ready: images.ready, kind: images.found?.kind || '' }, // pictures: the image app on this PC (images.js)
    host: host.status(), // the local AI: starting, loading, ready… (host.js)
    hours: runtime.hoursState(), // work hours: { on, from, to, open, next }
    feed: runtime.feed.slice(-80), // the team's latest steps (live activity feed)
    // true once a model is chosen for the team (or for an agent)
    aiReady: AGENTS.some((a) => config.resolveBrain(a.id).ready),
  };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// The interface's words in one language (for files the server writes, like
// the earnings CSV), English when the language is unknown.
const locales = new Map();
function locale(lang) {
  const code = /^[a-z]{2}$/.test(String(lang)) ? lang : 'en';
  if (!locales.has(code)) {
    try {
      locales.set(code, JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'locales', `${code}.json`), 'utf8')));
    } catch {
      locales.set(code, code === 'en' ? {} : locale('en'));
    }
  }
  return locales.get(code);
}

function sendFile(res, name, type, data) {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
  res.end(data);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error(`The file is too big (max ${Math.round(maxBytes / 1024 / 1024)} MB).`));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJson(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        // every route takes an object; null, a list or a bare value counts as empty
        resolve(body && typeof body === 'object' && !Array.isArray(body) ? body : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// The HQ holds your API keys and can spend them, so only accept requests from
// the HQ page itself (and, when exposed beyond localhost, with ACCESS_TOKEN).
function guard(req, url) {
  const hostName = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (LOOPBACK && !['localhost', '127.0.0.1', '::1'].includes(hostName)) return 'Unknown host';
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    try {
      if (new URL(origin).host !== req.headers.host) return 'Cross-origin request blocked';
    } catch {
      return 'Bad origin';
    }
  }
  // JSON, or raw bytes for file uploads. Both make browsers check with the
  // server before a cross-site request, which this server never allows.
  if (req.method !== 'GET' && req.method !== 'DELETE' && !/application\/(json|octet-stream)/.test(req.headers['content-type'] || '')) {
    return 'Content-Type must be application/json';
  }
  // (in iPad mode this PC itself, by its own name, needs no code: as when
  // Agent HQ only listens to this PC; the other devices do)
  const local = fromThisPc(req) && ['localhost', '127.0.0.1', '::1'].includes(hostName);
  if (ACCESS_TOKEN && !local && givenToken(req, url) !== ACCESS_TOKEN) return 'Access token required';
  return null;
}

// A request from this PC itself (not another device on the Wi-Fi): only
// these may run commands.
function fromThisPc(req) {
  const ip = String(req.socket.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function givenToken(req, url) {
  const cookie = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE}=([^;]+)`));
  // (programs that talk to Brain 3 the OpenAI way send it as their API key)
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1] || '';
  return req.headers['x-access-token'] || url.searchParams.get('token') || (cookie ? decodeURIComponent(cookie[1]) : '') || bearer;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, url) {
  let file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(url.pathname)));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Forbidden' });
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  fs.readFile(file, (err, body) => {
    if (err) return send(res, 404, { error: 'Not found' });
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    // Opening the HQ link with ?token=… remembers it, so an iPad Home Screen
    // icon keeps working without the token in the address.
    if (ACCESS_TOKEN && url.searchParams.get('token') === ACCESS_TOKEN) {
      headers['Set-Cookie'] = `${TOKEN_COOKIE}=${encodeURIComponent(ACCESS_TOKEN)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`;
    }
    res.writeHead(200, headers);
    res.end(body);
  });
}

// ---------- reading task options from a request ----------

// Text fields are strings; anything else (a number, an object) counts as empty.
const clip = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');

function taskOptions(body) {
  const opts = {
    priority: PRIORITIES[body.priority] !== undefined ? body.priority : 'normal',
    repeatMinutes: Math.max(0, Math.min(60 * 24 * 7, Number(body.repeatMinutes) || 0)),
    schedule: normalizeSchedule(body.schedule),
  };
  if (opts.schedule) opts.repeatMinutes = 0;
  const startAt = Number(body.startAt) || 0;
  if (startAt > Date.now()) opts.startAt = Math.min(startAt, Date.now() + 366 * 86400_000);
  if (Array.isArray(body.then)) {
    opts.then = body.then
      .filter((s) => AGENT_IDS.has(s?.agentId) && clip(s.prompt, 8000))
      .slice(0, MAX_CHAIN_STEPS)
      .map((s) => ({ agentId: s.agentId, prompt: clip(s.prompt, 8000) }));
  }
  return opts;
}

// The AI usage page: every model the team used on this PC (answers, tokens,
// time, writing speed, and what the same tokens would have cost with an
// online AI service), 30 days of tokens, each agent's model, the models in
// memory and the speed tests.
// What online AI services charge, roughly, for a strong model: US dollars
// per million tokens read and written. The "saved" number is worked out with it.
const ONLINE_PRICE = { input: 3, output: 15 };
const savedBy = (input = 0, output = 0) => (input * ONLINE_PRICE.input + output * ONLINE_PRICE.output) / 1e6;
async function usageView() {
  const speed = (m) => (m.speedMs ? Math.round((m.speedTokens / (m.speedMs / 1000)) * 10) / 10 : 0);
  // (models of online services, used with earlier versions, aren't shown)
  const ran = Object.entries(store.usage.models).filter(([, m]) => m.local !== false);
  const models = ran
    .map(([id, m]) => ({
      id,
      calls: m.calls || 0,
      input: m.input || 0,
      output: m.output || 0,
      ms: m.ms || 0,
      tps: speed(m),
      saved: savedBy(m.input, m.output),
      lastAt: m.lastAt || 0,
      bench: config.data.modelBench?.[id] || null,
    }))
    .sort((x, y) => y.lastAt - x.lastAt);
  const mine = new Set(ran.map(([id]) => id));
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const date = d.toLocaleDateString('sv');
    const day = { date, input: 0, output: 0, calls: 0, ms: 0 };
    for (const [id, t] of Object.entries(store.usage.days[date] || {})) {
      if (!mine.has(id)) continue;
      day.input += t.input || 0;
      day.output += t.output || 0;
      day.calls += t.calls || 0;
      day.ms += t.ms || 0;
    }
    days.push(day);
  }
  const agents = AGENTS.map((ag) => {
    const s = store.stats[ag.id] || {};
    const brain = config.resolveBrain(ag.id);
    return { id: ag.id, model: brain.model, own: brain.own, tokens: (s.inputTokens || 0) + (s.outputTokens || 0), done: s.done || 0 };
  });
  const sum = (key) => models.reduce((n, m) => n + (m[key] || 0), 0);
  return {
    models,
    days,
    agents,
    totals: { calls: sum('calls'), input: sum('input'), output: sum('output'), ms: sum('ms'), saved: sum('saved') },
    onlinePrice: ONLINE_PRICE,
    local: { url: localBase(config.data.localUrl), loaded: await loadedModels(config.data.localUrl), bench: config.data.modelBench || {} },
  };
}

function stats() {
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const date = d.toLocaleDateString('sv');
    const used = Object.values(store.usage.days[date] || {});
    days.push({
      date,
      done: store.daily[date]?.done || 0,
      failed: store.daily[date]?.failed || 0,
      // the AI's work that day: tokens read and written, and the time it took
      tokens: used.reduce((n, t) => n + (t.input || 0) + (t.output || 0), 0),
      minutes: Math.round(used.reduce((n, t) => n + (t.ms || 0), 0) / 60_000),
    });
  }
  const agents = AGENTS.map((a) => {
    const s = store.stats[a.id] || {};
    return { id: a.id, done: s.done || 0, failed: s.failed || 0, tokens: (s.inputTokens || 0) + (s.outputTokens || 0), level: levelOf(s.done) };
  });
  const tasks = [...store.tasks.values()];
  return {
    days,
    agents,
    open: tasks.filter((t) => t.status === 'queued' || t.status === 'running').length,
    recurring: tasks.filter((t) => t.repeatMinutes || t.schedule).length,
    library: library.list().length,
    achievements: ACHIEVEMENTS.map((a) => ({ ...a, at: store.achievements[a.id] || null })),
  };
}

// ---------- API ----------

const localJobs = new Set(); // model downloads and the Ollama install in progress

// A .gguf from the web (downloaded into data/imports first) or from this PC
// (read where it is), brought into Ollama; shown as the host's "importing".
let importCtrl = null;
async function importFrom(r, name) {
  const ctrl = new AbortController();
  importCtrl = ctrl;
  const job = { name, file: r.file || path.basename(r.path), from: r.kind, phase: r.kind === 'url' ? 'downloading' : 'reading', bytes: 0, total: 0, status: '', error: '', at: Date.now() };
  let shown = 0;
  const show = (patch, now = false) => {
    Object.assign(job, patch);
    if (!now && Date.now() - shown < 500) return;
    shown = Date.now();
    host.set({ importing: { ...job } });
  };
  show({}, true);
  let got = null;
  try {
    const progress = { onTotal: (total) => show({ total }, true), onBytes: (bytes) => show({ bytes }), signal: ctrl.signal };
    got = r.kind === 'url' ? await downloadGguf(r.url, path.join(DATA_DIR, 'imports'), progress) : await hashGguf(r.path, progress);
    show({ bytes: got.bytes, total: got.bytes }, true);
    await createInOllama({ base: host.url, file: got.file, sha256: got.sha256, name, filename: r.file || r.path, onStatus: (st) => show(st, true), signal: ctrl.signal });
    show({ phase: 'done', status: '' }, true);
    host.watch().catch(() => {}); // (its list of models, with the new one)
  } catch (err) {
    const key = ctrl.signal.aborted ? 'any.cancelled' : err instanceof ImportError ? err.key : 'models.import.failed';
    show({ phase: 'failed', error: key, detail: err instanceof ImportError ? err.detail : String(err?.message || '').slice(0, 300) }, true);
  } finally {
    if (got && r.kind === 'url') fs.rmSync(got.file, { force: true }); // (a file on this PC stays, of course)
    if (importCtrl === ctrl) importCtrl = null;
  }
}
let lastFind = { at: 0, running: [] }; // the last deep search for local AI (finder.js), for the chat's choices

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1).map((p) => decodeURIComponent(p)); // drop "api"
  const [a, b, c, d] = parts;
  const method = req.method;

  if (a === 'events' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
    res.fromThisPc = fromThisPc(req);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (a === 'state' && method === 'GET') return send(res, 200, snapshot());
  if (a === 'system' && method === 'GET') return send(res, 200, systemInfo(DATA_DIR));
  if (a === 'stats' && method === 'GET') return send(res, 200, stats());
  if (a === 'search' && method === 'GET') return send(res, 200, store.search(url.searchParams.get('q') || ''));

  if (a === 'connect' && method === 'GET') {
    const here = fromThisPc(req);
    if (LOOPBACK) return send(res, 200, { lan: false, here });
    return send(res, 200, { lan: true, here, urls: lanUrls(PORT, ACCESS_TOKEN).map((u) => ({ ...u, qr: qrSvg(u.url) })) });
  }

  // Stopping Agent HQ (Settings › Stop Agent HQ), and starting it again open
  // to the devices on the Wi-Fi or only to this PC (the iPad window): only
  // from this PC. It starts again through the launcher, in the background.
  if (a === 'quit' && method === 'POST') {
    if (!fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
    send(res, 200, { ok: true });
    broadcast('closing', { restart: false });
    setTimeout(shutdown, 300);
    return;
  }
  // The Agent HQ window (the console) that started it: "/background" there
  // keeps it running once the window is closed.
  if (a === 'console' && method === 'POST') {
    if (!fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
    const body = await readJson(req);
    if (body.background === true) {
      ownerPid = 0;
      delete process.env.AGENT_HQ_OWNER_PID; // (not passed on when it starts again)
    }
    return send(res, 200, { owned: Boolean(ownerPid) });
  }
  if (a === 'restart' && method === 'POST') {
    if (!fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
    const body = await readJson(req);
    if (typeof body.lan === 'boolean') {
      config.data.lan = body.lan;
      config.save();
    }
    try {
      spawn(process.execPath, [path.join(ROOT, 'scripts', 'launch.js'), 'restart', '--no-open'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, PORT: String(PORT) } }).unref();
    } catch (err) {
      return send(res, 500, { error: err.message });
    }
    send(res, 200, { ok: true });
    broadcast('closing', { restart: true });
    setTimeout(shutdown, 300);
    return;
  }

  // The team's local AI and model, checked first (is it there, is the model
  // downloaded?). The setup and the Local AI page save their choice with it.
  if (a === 'setup' && method === 'POST') {
    const body = await readJson(req);
    const baseUrl = localBase(body.baseUrl || config.data.localUrl);
    const model = String(body.model || '').trim();
    const result = await testConnection({ baseUrl, model, apiKey: config.localAiAt(baseUrl)?.apiKey || '' });
    if (!result.ok) return send(res, 400, { error: result.error, detail: result.detail });
    config.update({ localUrl: baseUrl, defaultModel: model });
    host.ensure(); // the chosen model goes into memory
    broadcast('snapshot', snapshot());
    return send(res, 200, { ok: true, name: result.name });
  }

  // A whole-team project: Sage plans it, hands parts to teammates and combines their results.
  if (a === 'team' && b === 'tasks' && method === 'POST') {
    const body = await readJson(req);
    const prompt = clip(body.prompt, 20000);
    if (!prompt) return send(res, 400, { error: 'Task text is required' });
    const { priority, startAt } = taskOptions(body);
    const task = runtime.addTask({ agentId: 'sage', prompt, team: true, priority, startAt });
    return send(res, 201, store.summary(task));
  }

  if (a === 'settings' && method === 'PUT') {
    const body = await readJson(req);
    const before = `${config.data.localUrl} ${host.teamModel()} ${config.data.localPreload} ${config.data.localAutoStart} ${config.data.localContext}`;
    config.update(body);
    if ('coach' in body || 'coachClaudeKey' in body || 'coachGeminiKey' in body || 'offline' in body) {
      coach.changed();
      broadcast('coach', { view: coachView() });
    }
    // another local AI address or model, or the host's switches: it follows
    if (before !== `${config.data.localUrl} ${host.teamModel()} ${config.data.localPreload} ${config.data.localAutoStart} ${config.data.localContext}`) host.ensure();
    if (body.incomeGoal) {
      runtime.checkGoal();
      broadcast('earnings', {});
    }
    broadcast('snapshot', snapshot());
    return send(res, 200, config.publicSettings());
  }

  // The summary of the day, sent now ("Send it now" in Settings).
  if (a === 'notify' && b === 'daily' && method === 'POST') {
    try {
      await runtime.sendDaily();
      return send(res, 200, { ok: true });
    } catch (err) {
      return send(res, 400, { error: err.message.startsWith('notify.') ? err.message : 'notify.failed', vars: { detail: err.message } });
    }
  }

  if (a === 'notify' && b === 'test' && method === 'POST') {
    if (!config.data.notifyUrl) return send(res, 400, { error: 'notify.noUrl' });
    try {
      await sendNotification(config.data.notifyUrl, { event: 'test', title: '🏰 Agent HQ', text: 'Notifications work! Your agents will tell you here when they finish a task or need you.', task: null });
      return send(res, 200, { ok: true });
    } catch (err) {
      return send(res, 400, { error: err.message.startsWith('notify.') ? err.message : 'notify.failed', vars: { detail: err.message } });
    }
  }

  if (a === 'templates') {
    if (!b && method === 'POST') {
      try {
        const template = config.addTemplate(await readJson(req));
        broadcast('snapshot', snapshot());
        return send(res, 201, template);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (b && method === 'DELETE') {
      const removed = config.removeTemplate(b);
      broadcast('snapshot', snapshot());
      return send(res, 200, { removed });
    }
  }

  if (a === 'library') {
    if (!b && method === 'GET') return send(res, 200, library.list());
    if (b && method === 'GET') {
      const doc = library.read(b);
      return doc ? send(res, 200, doc) : send(res, 404, { error: 'library.notFound' });
    }
    if (b && method === 'PUT') {
      try {
        const { content } = await readJson(req, 512 * 1024);
        const saved = library.write(b, typeof content === 'string' ? content : '', { by: 'you' });
        broadcast('library', {});
        return send(res, 200, saved);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (b && method === 'DELETE') {
      const removed = library.remove(b);
      broadcast('library', {});
      return send(res, 200, { removed });
    }
  }

  if (a === 'backup') {
    if (method === 'GET') {
      try {
        const zip = createBackup({ dataDir: DATA_DIR, store, config, withKeys: url.searchParams.get('keys') === '1', withFiles: url.searchParams.get('files') === '1' });
        return sendFile(res, `agent-hq-backup-${new Date().toLocaleDateString('sv')}.zip`, 'application/zip', zip);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (method === 'POST') {
      const backup = readBackup(await readBody(req, MAX_BACKUP_BYTES));
      // stop the agents, swap the data in, then pick up where the backup left off
      const wasPaused = store.paused;
      runtime.setPaused(true);
      await runtime.settle();
      try {
        restoreBackup({ dataDir: DATA_DIR, config }, backup);
      } catch (err) {
        runtime.setPaused(wasPaused);
        throw err;
      }
      config.load();
      store.load();
      own.reload();
      if (wasPaused) store.paused = true;
      store.save();
      broadcast('snapshot', snapshot());
      return send(res, 200, { ok: true, tasks: store.tasks.size });
    }
  }

  // The setup's Connections step: everything the agents are connected to,
  // a real test of each, and starting Agent HQ with Windows.
  if (a === 'connections') {
    if (!b && method === 'GET') return send(res, 200, connectionStatus({ config, root: ROOT, lan: !LOOPBACK }));
    if (b === 'test' && method === 'POST') return send(res, 200, await testOne(String((await readJson(req)).kind || ''), { config }));
    if (b === 'autostart' && method === 'POST') {
      try {
        setAutostart(ROOT, Boolean((await readJson(req)).enabled));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      return send(res, 200, connectionStatus({ config, root: ROOT, lan: !LOOPBACK }));
    }
  }

  // The Local AIs window: the team's local AI and the other local AI apps
  // the user added, each with whether it runs, its models and who uses it;
  // scanning this PC for more; and giving one to the team or to an agent.
  if (a === 'local' && ['ais', 'scan', 'probe', 'use', 'find', 'startapp'].includes(b)) {
    const users = (url) => AGENTS.filter((ag) => localBase(config.resolveBrain(ag.id).baseUrl) === url).map((ag) => ag.id);
    const main = localBase(config.data.localUrl);
    const view = async () => {
      const main = localBase(config.data.localUrl); // it may have just changed
      const [mainProbe, ...rest] = await Promise.all([probeLocal(main, { apiKey: config.localAiAt(main)?.apiKey }), ...config.data.localAis.map((x) => probeLocal(x.url, { apiKey: x.apiKey }))]);
      return {
        main: { ...mainProbe, type: config.localAiAt(main)?.type || guessType(main, mainProbe.kind), name: config.localAiAt(main)?.name || '', users: users(main), teamLocal: true },
        list: config.data.localAis.filter((x) => x.url !== main).map(({ apiKey, ...x }) => ({ ...x, apiKeySet: Boolean(apiKey), ...rest[config.data.localAis.findIndex((y) => y.id === x.id)], users: users(x.url) })),
      };
    };
    if (b === 'ais' && !c && method === 'GET') return send(res, 200, await view());
    if (b === 'ais' && !c && method === 'POST') {
      try {
        config.addLocalAi(await readJson(req));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      broadcast('snapshot', snapshot());
      return send(res, 201, await view());
    }
    if (b === 'ais' && c && method === 'DELETE') {
      const gone = config.data.localAis.find((x) => x.id === c);
      if (gone) {
        // agents that used it go back to the team's AI
        for (const id of users(gone.url)) if (config.agent(id).baseUrl) config.updateAgent(id, { provider: 'default' });
        config.removeLocalAi(c);
        broadcast('snapshot', snapshot());
      }
      return send(res, 200, await view());
    }
    // The deep search: every program listening on this PC asked whether it is
    // a local AI (any port), the apps installed but not running, the model
    // files on disk (finder.js).
    if (b === 'find' && method === 'GET') {
      const known = new Set([main, ...config.data.localAis.map((x) => x.url)]);
      const found = await findLocalAis({ skipPorts: [PORT] });
      return send(res, 200, { ...found, running: found.running.map((r) => ({ ...r, known: known.has(localBase(r.url)) })) });
    }
    if (b === 'startapp' && method === 'POST') {
      const { type } = await readJson(req);
      if (type === 'lmstudio') return send(res, 200, { started: await startLmStudio() });
      if (type === 'ollama') {
        const started = host.enabled() ? (await host.ensure({ force: true }), host.isUp()) : await startOllama(config.data.localUrl, { force: true });
        return send(res, 200, { started });
      }
      return send(res, 400, { error: 'finder.cantStart' });
    }
    if (b === 'scan' && method === 'GET') {
      const known = new Set([main, ...config.data.localAis.map((x) => x.url)]);
      return send(res, 200, (await scanLocal()).filter((f) => !known.has(f.url)));
    }
    if (b === 'probe' && method === 'POST') {
      const body = await readJson(req);
      return send(res, 200, await probeLocal(body.url, { apiKey: String(body.apiKey || '') || config.localAiAt(body.url)?.apiKey }));
    }
    if (b === 'use' && method === 'POST') {
      const body = await readJson(req);
      const url = localBase(body.url);
      const model = String(body.model || '').trim();
      const result = await testConnection({ baseUrl: url, model, apiKey: config.localAiAt(url)?.apiKey || '' });
      if (!result.ok) return send(res, 400, { error: result.error, detail: result.detail });
      if (AGENT_IDS.has(body.agentId)) {
        config.updateAgent(body.agentId, { baseUrl: url === main ? '' : url, model });
      } else {
        config.update({ localUrl: url, defaultModel: model });
        host.ensure(); // the host follows the team to its new local AI
        // the team's local AI so far stays in the list, to go back to
        if (url !== main && !config.localAiAt(main)) {
          try {
            const type = guessType(main, (await probeLocal(main)).kind);
            config.addLocalAi({ type, url: main, name: type === 'custom' ? '' : localType(type).name });
          } catch {
            // already there
          }
        }
      }
      broadcast('snapshot', snapshot());
      return send(res, 200, await view());
    }
  }

  // AI on this PC: what's running and installed, start Ollama, download a
  // model, or install Ollama (Windows). Downloads and installs report their
  // progress as "local" events.
  // AI usage: tokens, time, speed and what it saved, per model, day and agent.
  if (a === 'usage' && method === 'GET') return send(res, 200, await usageView());

  // The Research Lab: projects (GET), or a new one (POST { question, depth, angles }).
  if (a === 'research' && !b) {
    if (method === 'GET') return send(res, 200, runtime.researchView());
    if (method === 'POST') {
      const body = await readJson(req);
      const question = clip(body.question, 2000);
      if (!question) return send(res, 400, { error: 'research.noQuestion' });
      const depth = DEPTHS[body.depth] ? body.depth : 'standard';
      const angles = Array.isArray(body.angles) ? body.angles.filter((x) => typeof x === 'string' && ANGLES[x]) : null;
      if (depth !== 'quick' && angles && !angles.length) return send(res, 400, { error: 'research.noAngles' });
      const { report, parts } = runtime.startResearch({ question, depth, angles, priority: PRIORITIES[body.priority] !== undefined ? body.priority : 'normal' });
      return send(res, 201, { report: store.summary(report), parts: parts.map((p) => store.summary(p)) });
    }
  }

  // A ready-made mission (missions.js): its steps become a hand-off chain.
  if (a === 'missions' && b && method === 'POST') {
    const mission = missionById(b);
    if (!mission || mission.lab) return send(res, 404, { error: 'mission.unknown' });
    const body = await readJson(req);
    const steps = missionSteps(mission, body.values && typeof body.values === 'object' ? body.values : {}, config.data.language);
    if (steps.error) return send(res, 400, { error: steps.error, field: steps.field });
    const [first, ...rest] = steps;
    const task = runtime.addTask({
      agentId: first.agentId,
      prompt: first.prompt,
      then: rest,
      priority: PRIORITIES[body.priority] !== undefined ? body.priority : 'normal',
      mission: { id: mission.id, run: Math.random().toString(36).slice(2, 10), step: 1, of: steps.length },
      ...(mission.schedule ? { schedule: mission.schedule } : {}),
    });
    return send(res, 201, store.summary(task));
  }

  // Getting better over time (improve.js): reviews, playbooks, the exam and
  // the tuning — what they found (GET), and running them now.
  if (a === 'growth') {
    if (!b && method === 'GET') return send(res, 200, runtime.growthView());
    // which AI suits this PC best: Brain 1 or the local AI looks (it answers by the 'growth' event)
    if (b === 'advice' && method === 'POST') {
      const body = await readJson(req);
      const by = body.by === 'local' ? 'local' : 'coach';
      if (advisor.running) return send(res, 409, { error: 'advice.busy' });
      const why = by === 'coach' ? advisor.coachProblem() : advisor.localProblem();
      if (why) return send(res, 409, { error: why });
      advisor.ask(by).then((entry) => {
        broadcast('growth', { advice: { at: entry.at, best: entry.best?.model || '' } });
      }).catch((err) => {
        runtime.adviceError = { at: Date.now(), by, error: err.key || 'advice.failed', detail: String(err.detail || err.message || '').slice(0, 200) };
        broadcast('growth', { adviceError: runtime.adviceError });
      });
      runtime.adviceError = null;
      return send(res, 202, { started: true, by });
    }
    if (method === 'POST' && runtime.improving) return send(res, 409, { error: 'growth.busy' });
    if (b === 'exam' && method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || '').trim() || config.generalBrain().model;
      if (!model) return send(res, 400, { error: 'err.noModel' });
      if (!/^[\w.:/-]{1,120}$/.test(model) || model.includes('..')) return send(res, 400, { error: 'local.badModel' });
      runtime.runExam({ model, tune: body.tune === true }).catch((err) => console.warn(`Exam: ${err.message}`));
      return send(res, 202, { started: true });
    }
    // measure how the team's model runs fastest on this PC, and keep it that way
    if (b === 'speed' && method === 'POST') {
      if (host.state.kind !== 'ollama' || host.state.phase !== 'ready') return send(res, 409, { error: 'speed.notOllama' });
      if (runtime.running.size) return send(res, 409, { error: 'speed.busyTasks' });
      runtime.tuneSpeed(host.state.model, 'manual').catch((err) => console.warn(`Speed tuning: ${err.message}${err.detail ? ` (${err.detail})` : ''}`));
      return send(res, 202, { started: true, model: host.state.model });
    }
    if (b === 'playbook' && c && method === 'POST') {
      if (!AGENT_IDS.has(c)) return send(res, 404, { error: 'Unknown agent' });
      runtime.writePlaybook(c).catch((err) => console.warn(`Playbook: ${err.message}`));
      return send(res, 202, { started: true });
    }
    // the newest finished work that isn't reviewed yet, now
    if (b === 'review' && method === 'POST') {
      const body = await readJson(req);
      const task = body.taskId ? store.tasks.get(String(body.taskId)) : null;
      if (body.taskId && !task) return send(res, 404, { error: 'Task not found' });
      // (the newest one that isn't reviewed yet: the same result isn't reviewed twice)
      const reviewed = new Set((store.growth?.reviews || []).map((r) => `${r.taskId}:${r.runs}`));
      const pick = task || [...store.tasks.values()].filter((t) => t.result && !t.parentId && !t.training && !t.study && t.status !== 'running' && (t.status === 'done' || t.lastDoneAt) && !reviewed.has(`${t.id}:${t.runs}`)).sort((x, y) => (y.lastDoneAt || y.finishedAt) - (x.lastDoneAt || x.finishedAt))[0];
      if (!pick) return send(res, 400, { error: 'growth.nothingToReview' });
      runtime.reviewTask(pick).catch((err) => console.warn(`Review: ${err.message}`));
      return send(res, 202, { started: true, taskId: pick.id });
    }
  }

  // Self-training: every agent's skills and trainings; "Train now".
  if (a === 'training') {
    if (!b && method === 'GET') return send(res, 200, runtime.trainingView());
    if (b && method === 'POST') {
      const training = new Set(runtime.trainingView().going.map((g) => g.agentId));
      const ids = b === 'all' ? AGENTS.map((ag) => ag.id).filter((id) => !training.has(id)) : AGENT_IDS.has(b) ? [b] : null;
      if (!ids) return send(res, 404, { error: 'Unknown agent' });
      if (b !== 'all' && training.has(b)) return send(res, 409, { error: 'training.going' });
      const started = [];
      for (const id of ids) {
        const problem = runtime.trainingProblem(id, { manual: true });
        if (b !== 'all' && problem) return send(res, 409, { error: `training.${problem}` });
        if (!problem) started.push(runtime.startTraining(id, { manual: true }).id);
      }
      return send(res, 201, { started });
    }
  }

  if (a === 'local') {
    if (b === 'status' && method === 'GET') return send(res, 200, await localStatus(url.searchParams.get('url') || config.data.localUrl));
    // what's in the local AI's memory right now
    if (b === 'loaded' && method === 'GET') return send(res, 200, await loadedModels(url.searchParams.get('url') || config.data.localUrl));
    // load a model now, so its first task doesn't wait
    if (b === 'warm' && method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || host.teamModel() || '').trim();
      if (!/^[\w.:/-]{1,120}$/.test(model)) return send(res, 400, { error: 'local.badModel' });
      try {
        const done = await host.load(model);
        return send(res, 200, { warm: true, ms: done.ms });
      } catch (err) {
        return send(res, 200, { warm: false, error: err.message, detail: err.detail || '' });
      }
    }
    // a short speed and tool test of one model; the result comes as a 'local' event
    if (b === 'bench' && method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || '').trim();
      if (!/^[\w.:/-]{1,120}$/.test(model) || model.includes('..')) return send(res, 400, { error: 'local.badModel' });
      if (localJobs.has(`bench ${model}`)) return send(res, 200, { started: false });
      localJobs.add(`bench ${model}`);
      own.hold(3 * 60_000); // a speed test: our own AI doesn't learn meanwhile
      broadcast('local', { phase: 'bench', model, running: true });
      const benchBase = localBase(body.url || config.data.localUrl);
      runOptions(benchBase, model, config.loadSettings(model))
        .then((options) => benchModel(benchBase, model, { options }))
        .then((result) => {
          config.setBench(model, result);
          broadcast('local', { phase: 'bench', model, result });
        })
        .finally(() => localJobs.delete(`bench ${model}`));
      return send(res, 202, { started: true });
    }
    if (b === 'start' && method === 'POST') {
      const base = localBase((await readJson(req)).url || config.data.localUrl);
      // the team's own local AI is the host's to start
      const started = base === host.url && host.enabled() ? (await host.ensure({ force: true }), host.isUp()) : await startOllama(base, { force: true });
      return send(res, 200, { started, ...(await localStatus(base)) });
    }
    if (b === 'pull' && method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || '').trim();
      if (!/^[\w.:/-]{1,120}$/.test(model) || model.includes('..')) return send(res, 400, { error: 'local.badModel' });
      const base = localBase(body.url || config.data.localUrl);
      // the team's local AI: the host downloads it (and shows the progress everywhere)
      if (base === host.url) {
        const started = host.pull(model);
        return send(res, started ? 202 : 200, { started });
      }
      if (localJobs.has(`pull ${model}`)) return send(res, 200, { started: false });
      localJobs.add(`pull ${model}`);
      let last = 0;
      pullModel(base, model, (p) => {
        if (Date.now() - last < 300) return;
        last = Date.now();
        broadcast('local', { phase: 'pull', model, ...p });
      })
        .then(() => broadcast('local', { phase: 'pull', model, done: true }))
        .catch((err) => broadcast('local', { phase: 'pull', model, error: err.message.slice(0, 300) }))
        .finally(() => localJobs.delete(`pull ${model}`));
      return send(res, 202, { started: true });
    }
    if (b === 'install' && method === 'POST') {
      if (localJobs.has('install')) return send(res, 200, { started: false });
      localJobs.add('install');
      installOllama((line) => broadcast('local', { phase: 'install', line }))
        .catch((err) => {
          if (!ollamaBinary()) throw err; // "already installed" counts as done
        })
        .then(() => (host.enabled() ? host.ensure({ force: true }) : startOllama(config.data.localUrl, { force: true })))
        .then(() => broadcast('local', { phase: 'install', done: true }))
        .catch((err) => broadcast('local', { phase: 'install', error: err.message.startsWith('local.') ? err.message : 'local.installFailed' }))
        .finally(() => localJobs.delete('install'));
      return send(res, 202, { started: true });
    }
  }

  // The local AI's host: its state and this PC (GET), start, restart, load a
  // model into memory or take it out, remove a model, and the doctor.
  if (a === 'host') {
    if (!b && method === 'GET') return send(res, 200, await host.overview());
    // A model file (.gguf) brought into Ollama (importer.js). The file is the
    // body; its progress shows as the host's "importing".
    if (b === 'import' && method === 'POST') {
      if (!fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
      const name = String(url.searchParams.get('name') || '').trim().toLowerCase();
      const filename = String(url.searchParams.get('file') || 'model.gguf').slice(0, 200);
      if (!goodModelName(name)) return send(res, 400, { error: 'models.import.badName' });
      if (host.state.importing && !['done', 'failed'].includes(host.state.importing.phase)) return send(res, 409, { error: 'models.import.busy' });
      if (host.state.kind !== 'ollama') return send(res, 409, { error: 'models.import.noOllama' });
      const total = Number(req.headers['content-length']) || 0;
      const job = { name, file: filename, phase: 'receiving', bytes: 0, total, status: '', error: '', at: Date.now() };
      let shown = 0;
      const show = (patch, now = false) => {
        Object.assign(job, patch);
        if (!now && Date.now() - shown < 500) return;
        shown = Date.now();
        host.set({ importing: { ...job } });
      };
      show({}, true);
      let got = null;
      try {
        got = await receiveFile(req, path.join(DATA_DIR, 'imports'), { onBytes: (bytes) => show({ bytes }) });
        show({ bytes: got.bytes, total: got.bytes }, true);
        await createInOllama({ base: host.url, file: got.file, sha256: got.sha256, name, filename, onStatus: (st) => show(st, true) });
        show({ phase: 'done', status: '' }, true);
        host.watch().catch(() => {}); // (its list of models, with the new one)
        return send(res, 200, { model: name, bytes: got.bytes });
      } catch (err) {
        const key = err instanceof ImportError ? err.key : 'models.import.failed';
        show({ phase: 'failed', error: key, detail: err instanceof ImportError ? err.detail : String(err?.message || '').slice(0, 300) }, true);
        if (!res.headersSent) return send(res, 400, { error: key, detail: err.detail || '' });
        return;
      } finally {
        if (got) fs.rmSync(got.file, { force: true });
      }
    }
    if (b === 'doctor' && method === 'GET') return send(res, 200, await host.doctor({ test: url.searchParams.get('test') !== '0' }));
    // Any model, from a name, a link or a .gguf file (anymodel.js): Ollama's
    // and Hugging Face's are downloaded by Ollama (the host's downloads); a
    // .gguf on the web is downloaded here, then imported; one on this PC is
    // imported from where it is. Its progress shows as the host's "importing".
    if (b === 'add' && method === 'POST') {
      const body = await readJson(req);
      const r = resolveModelRef(String(body.ref || '').slice(0, 2000));
      if (r.kind === 'bad') return send(res, 400, { error: r.error });
      if (r.kind === 'ollama') {
        if (host.state.kind !== 'ollama') return send(res, 409, { error: 'any.noOllama' });
        return send(res, 202, { kind: 'ollama', model: r.model, started: host.pull(r.model) });
      }
      if (r.kind === 'file' && !fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
      if (r.kind === 'url' && config.data.offline) return send(res, 409, { error: 'any.offline' });
      if (host.state.importing && !['done', 'failed'].includes(host.state.importing.phase)) return send(res, 409, { error: 'models.import.busy' });
      if (host.state.kind !== 'ollama') return send(res, 409, { error: 'models.import.noOllama' });
      const name = String(body.name || r.name).trim().toLowerCase();
      if (!goodModelName(name)) return send(res, 400, { error: 'models.import.badName' });
      importFrom(r, name);
      return send(res, 202, { kind: r.kind, model: name, started: true });
    }
    if (b === 'import-cancel' && method === 'POST') {
      const had = Boolean(importCtrl);
      importCtrl?.abort();
      return send(res, 200, { cancelled: had });
    }
    // Hugging Face: the models for local AI that match the words, and the sizes one comes in
    if ((b === 'search' || b === 'files') && method === 'GET') {
      if (config.data.offline) return send(res, 409, { error: 'any.offline' });
      try {
        if (b === 'search') return send(res, 200, { results: await searchHf(url.searchParams.get('q') || '', { limit: Number(url.searchParams.get('limit')) || 20 }) });
        return send(res, 200, { ...(await hfModelFiles(url.searchParams.get('id') || '')), ramGB: Math.round(os.totalmem() / 1024 ** 3) });
      } catch (err) {
        return send(res, /notFound|badName/.test(err.message) ? 404 : 502, { error: /^any\./.test(err.message) ? err.message : 'any.hfFailed', detail: err.detail || '' });
      }
    }
    if (method === 'POST') {
      const body = await readJson(req);
      const model = String(body.model || '').trim();
      const goodModel = /^[\w.:/-]{1,120}$/.test(model) && !model.includes('..');
      if (b === 'start') {
        await host.ensure({ force: true });
        return send(res, 200, host.status());
      }
      if (b === 'restart') {
        await host.restart();
        return send(res, 200, host.status());
      }
      // the whole first-time setup in one go; its steps come as "host" events
      if (b === 'setup') {
        if (model && !goodModel) return send(res, 400, { error: 'local.badModel' });
        host.setup(model);
        return send(res, 202, host.status());
      }
      // a question to one model, answered at once
      if (b === 'try') {
        const prompt = clip(body.prompt, 4000);
        if (!goodModel || !prompt) return send(res, 400, { error: goodModel ? 'Task text is required' : 'local.badModel' });
        return send(res, 200, await host.ask(model, prompt));
      }
      // this model for the team (downloaded first when it isn't there)
      if (b === 'use') {
        if (!goodModel) return send(res, 400, { error: 'local.badModel' });
        await host.use(model);
        broadcast('snapshot', snapshot());
        return send(res, 200, host.status());
      }
      if (b === 'pull' || b === 'cancel') {
        if (!goodModel) return send(res, 400, { error: 'local.badModel' });
        if (b === 'pull') return send(res, 202, { started: host.pull(model) });
        return send(res, 200, { cancelled: host.cancelPull(model) });
      }
      if (b === 'load' || b === 'unload' || b === 'remove') {
        if (!goodModel) return send(res, 400, { error: 'local.badModel' });
        try {
          if (b === 'load') await host.load(model);
          else if (b === 'unload') await host.unload(model);
          else {
            await deleteModel(host.url, model);
            await host.ensure();
          }
          return send(res, 200, host.status());
        } catch (err) {
          return send(res, 400, { error: /^(host|local)\./.test(err.message) ? err.message : 'host.failed', detail: err.detail || err.message });
        }
      }
    }
  }

  // The one-click upgrade: what it would do (GET), or start it (POST, with the
  // steps to run; they're remembered for next time and the weekly upgrade).
  // Debug with AI for a screen: GET the latest reports (and what's running),
  // POST /api/debug/<screen> { agentId, ai } to start one (the report comes as a "debug" event).
  // Bunker mode: the drives, the folder, the packs, searching and reading the library.
  // pictures: the image app on this PC (images.js)
  if (a === 'images') {
    if (!b && method === 'GET') return send(res, 200, images.view());
    if (!b && method === 'PUT') {
      config.update({ images: await readJson(req) });
      await images.detect().catch(() => {});
      broadcast('snapshot', snapshot());
      return send(res, 200, images.view());
    }
    if (b === 'detect' && method === 'POST') {
      await images.detect().catch(() => {});
      return send(res, 200, images.view());
    }
    // a small picture made for real, to see that it works
    if (b === 'test' && method === 'POST') {
      const body = await readJson(req);
      try {
        const [pic] = await images.generate({ prompt: String(body.prompt || 'a cozy medieval guild hall at night, warm torch light, isometric, detailed illustration').slice(0, 500), shape: 'square', count: 1 });
        return send(res, 200, { ok: true, model: pic.model, width: pic.width, height: pic.height, dataUrl: `data:image/png;base64,${pic.png.toString('base64')}` });
      } catch (err) {
        return send(res, 200, { ok: false, error: /^img\./.test(err.message) ? err.message : 'img.failed', detail: String(err.detail || err.message).slice(0, 300) });
      }
    }
  }

  // the documents folder (documents.js)
  // The chat: conversations with a local AI the user picks (any of the local
  // AI apps Agent HQ knows), its thinking and answers streaming in as 'chat'
  // events. The AI may use the terminal only for messages sent on this PC.
  if (a === 'chat') {
    const here = fromThisPc(req);
    const chatError = (err) => send(res, err.message === 'chat.err.notFound' ? 404 : 400, { error: err.message, detail: err.detail || '' });
    try {
      if (!b && method === 'GET') return send(res, 200, { list: chats.list(), here });
      // (whether the AI may use the terminal is set on the PC itself only)
      const settings = async () => {
        const body = await readJson(req);
        if (!here) delete body.terminal;
        return body;
      };
      if (!b && method === 'POST') return send(res, 201, chats.create(await settings()));
      // the local AIs and their models, to pick from
      if (b === 'ais' && method === 'GET') {
        const main = localBase(config.data.localUrl);
        const all = [{ url: main, name: config.localAiAt(main)?.name || '', type: config.localAiAt(main)?.type || '' }, ...config.data.localAis.filter((x) => x.url !== main).map((x) => ({ url: x.url, name: x.name, type: x.type }))];
        const probed = await Promise.all(all.map(async (x) => ({ ...x, ...(await probeLocal(x.url, { apiKey: config.localAiAt(x.url)?.apiKey })) })));
        // and the ones the deep search found on other ports (searched again on request)
        if (url.searchParams.get('deep') === '1' || Date.now() - lastFind.at > 10 * 60_000) {
          lastFind = { at: Date.now(), running: (await findLocalAis({ skipPorts: [PORT] }).catch(() => ({ running: [] }))).running };
        }
        const extra = lastFind.running.filter((r) => !r.needsKey && r.models.length && !all.some((x) => x.url === localBase(r.url)));
        // and Claude Code, on the user's Claude key (set up from the chat when it isn't yet)
        const cc = claudeCode.status();
        const claude = [{ url: CLAUDE_CODE, name: 'Claude Code', type: 'claude-code', kind: 'claude-code', running: true, models: [cc.model], cc }];
        // and Brain 3, our own AI, once it is one
        const brain3 = own.isBrain3 ? [{ url: `http://127.0.0.1:${PORT}/own`, name: 'Our own AI · Brain 3', type: 'custom', kind: 'openai', running: true, models: [OWN_MODEL], own: true }] : [];
        return send(res, 200, {
          ais: [...probed.map((x) => ({ ...x, type: x.type || guessType(x.url, x.kind), main: x.url === main })), ...extra.map((r) => ({ url: localBase(r.url), name: r.name, type: r.type, kind: r.kind, running: true, models: r.models, found: true })), ...brain3, ...claude],
          teamModel: host.teamModel(),
        });
      }
      const chat = b ? chats.get(b) : null;
      if (!chat) return send(res, 404, { error: 'chat.err.notFound' });
      if (!c && method === 'GET') return send(res, 200, chat);
      if (!c && method === 'PUT') return send(res, 200, chats.update(b, await settings()));
      if (!c && method === 'DELETE') return send(res, 200, { deleted: chats.remove(b) });
      if (c === 'send' && method === 'POST') return send(res, 202, chats.send(b, { text: (await readJson(req)).text, fromThisPc: here }));
      if (c === 'retry' && method === 'POST') return send(res, 202, chats.retry(b, { fromThisPc: here }));
      if (c === 'stop' && method === 'POST') return send(res, 200, { stopped: chats.stopTurn(b) });
      // Claude Code asks (through cc-approve.js) whether a tool may run: it waits for the user's answer
      if (c === 'cc-approve' && method === 'POST') {
        if (!here) return send(res, 403, { error: 'term.onlyHere' });
        const body = await readJson(req);
        return send(res, 200, await claudeCode.approve({ chatId: b, turnId: String(body.turn || ''), toolName: String(body.toolName || ''), input: body.input && typeof body.input === 'object' ? body.input : {}, toolUseId: String(body.toolUseId || '') }));
      }
      if (c === 'decide' && method === 'POST') {
        const body = await readJson(req);
        return send(res, 200, { ok: chats.decide(b, String(body.toolId || ''), String(body.decision || ''), { fromThisPc: here }) });
      }
    } catch (err) {
      return chatError(err);
    }
  }

  // The terminal: commands on this PC, in one terminal shared by the
  // Terminal page and the chat (terminal.js). Only the PC itself may use or
  // see it (not the iPad, whatever its access token): the output comes as
  // 'terminal' events to the pages open on this PC.
  if (a === 'terminal') {
    const here = fromThisPc(req);
    if (method === 'GET' && !b) return send(res, 200, here ? { ...terminal.view(), here } : { here, shell: terminal.view().shell });
    if (!here) return send(res, 403, { error: 'term.onlyHere' });
    if (b === 'run' && method === 'POST') {
      const body = await readJson(req);
      const command = String(body.command || '').trim();
      if (!command) return send(res, 400, { error: 'term.empty' });
      // (it runs on: its output and its end come as events)
      const done = terminal.run(command, { by: 'you' });
      done.catch(() => {});
      await new Promise((r) => setImmediate(r));
      const entry = terminal.entries.at(-1);
      try {
        // a command refused before it starts (too long, too many running) says so here
        await Promise.race([done, new Promise((r) => setTimeout(r, 50))]);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      return send(res, 202, { id: entry?.command === command ? entry.id : '' });
    }
    if (b === 'stop' && method === 'POST') return send(res, 200, { stopped: terminal.stop(String((await readJson(req)).id || '')) });
    if (b === 'clear' && method === 'POST') {
      terminal.clear();
      return send(res, 200, terminal.view());
    }
    if (b === 'cd' && method === 'POST') return send(res, 200, { cwd: terminal.cd(String((await readJson(req)).cwd || '')) });
  }

  // Local Web: searching and reading what's downloaded to this PC, like the web.
  if (a === 'web' && method === 'GET') {
    if (!b) return send(res, 200, localWeb.overview());
    if (b === 'search') return send(res, 200, localWeb.search(url.searchParams.get('q') || '', { source: url.searchParams.get('source') || 'all', page: url.searchParams.get('page') || 1 }));
    if (b === 'read') {
      const page = await localWeb.read(url.searchParams.get('ref') || '');
      return page ? send(res, 200, page) : send(res, 404, { error: 'web.notFound' });
    }
    if (b === 'browse') return send(res, 200, localWeb.browse({ pack: url.searchParams.get('pack') || '', after: url.searchParams.get('after') || 0, n: url.searchParams.get('n') || 50 }));
    if (b === 'random') return send(res, 200, { ref: localWeb.random(url.searchParams.get('pack') || '') });
  }

  if (a === 'documents') {
    const fail = (err) => send(res, 400, { error: /^docs\./.test(err.message) ? err.message : 'docs.failed', detail: /^docs\./.test(err.message) ? '' : String(err.message).slice(0, 200) });
    await documents.open().catch(() => {});
    if (!b && method === 'GET') return send(res, 200, documents.view());
    if (b === 'folders' && method === 'POST') {
      try {
        const view = await documents.addFolder((await readJson(req)).path);
        broadcast('snapshot', snapshot());
        return send(res, 200, view);
      } catch (err) {
        return fail(err);
      }
    }
    if (b === 'folders' && method === 'DELETE') {
      try {
        const view = await documents.removeFolder((await readJson(req)).path);
        broadcast('snapshot', snapshot());
        return send(res, 200, view);
      } catch (err) {
        return fail(err);
      }
    }
    if (b === 'scan' && method === 'POST') {
      documents.scan().catch(() => {});
      return send(res, 202, documents.view());
    }
    if (b === 'search' && method === 'GET') return send(res, 200, { results: documents.search(url.searchParams.get('q') || '', { limit: 20 }) });
    if (b === 'file' && method === 'GET') {
      const r = documents.readText(url.searchParams.get('id') || '', Number(url.searchParams.get('page')) || 0);
      if (!r) return send(res, 404, { error: 'docs.missing' });
      return send(res, 200, { id: r.file.id, name: r.file.name, path: r.file.path, pages: r.file.pages, note: r.file.note, paged: r.paged, from: r.from, next: r.next, parts: r.parts, text: r.text });
    }
  }

  if (a === 'bunker') {
    const fail = (status, err) => {
      const key = /^bunker\./.test(err.message) ? err.message : /disk is full|ENOSPC/i.test(err.message) ? 'bunker.noSpace' : 'bunker.failed';
      send(res, status, { error: key, detail: String(err.detail || (/^bunker\./.test(err.message) ? '' : err.message)).slice(0, 200) });
    };
    if (!b && method === 'GET') return send(res, 200, await bunker.view());
    if (!b && method === 'PUT') {
      const body = await readJson(req);
      try {
        const view = await bunker.update(body);
        broadcast('snapshot', snapshot());
        return send(res, 200, view);
      } catch (err) {
        return fail(400, err);
      }
    }
    if (b === 'drives' && method === 'GET') return send(res, 200, await bunker.drives());
    if (b === 'measure' && method === 'POST') {
      const body = await readJson(req);
      try {
        return send(res, 200, await bunker.measure(String(body.drive || '')));
      } catch (err) {
        return fail(400, err);
      }
    }
    if (b === 'kit' && method === 'GET') {
      try {
        return send(res, 200, await bunker.kit({ fresh: url.searchParams.get('fresh') === '1' }));
      } catch (err) {
        return fail(502, err);
      }
    }
    if (b === 'find' && method === 'GET') {
      try {
        return send(res, 200, { items: await bunker.findPacks(url.searchParams.get('q') || '') });
      } catch (err) {
        return fail(502, err);
      }
    }
    if (b === 'packs' && !c && method === 'POST') {
      const body = await readJson(req);
      try {
        const added = await bunker.addByName(body.names);
        return send(res, 200, { added, view: await bunker.view() });
      } catch (err) {
        return fail(400, err);
      }
    }
    if (b === 'packs' && c && method === 'POST' && ['pause', 'resume'].includes(d)) {
      try {
        await bunker[d](c);
        return send(res, 200, await bunker.view());
      } catch (err) {
        return fail(400, err);
      }
    }
    if (b === 'packs' && c && method === 'DELETE') {
      try {
        await bunker.remove(c);
        return send(res, 200, await bunker.view());
      } catch (err) {
        return fail(400, err);
      }
    }
    if (b === 'search' && method === 'GET') {
      const t0 = Date.now();
      const results = bunker.search(url.searchParams.get('q') || '', { limit: 20 });
      return send(res, 200, { results, ms: Date.now() - t0 });
    }
    if (b === 'read' && method === 'GET') {
      const article = await bunker.read(url.searchParams.get('ref') || '').catch(() => null);
      return article ? send(res, 200, article) : send(res, 404, { error: 'bunker.notFound' });
    }
    if (b === 'online' && method === 'GET') return send(res, 200, { online: await bunker.online() });
    if (b === 'copy' && method === 'POST') {
      try {
        await bunker.askCopy();
        return send(res, 200, await bunker.view());
      } catch (err) {
        return fail(400, err);
      }
    }
  }

  // Our own AI: what it is and does, its switches, "teach it now", a few words of its own.
  if (a === 'own') {
    if (!b && method === 'GET') return send(res, 200, own.view());
    if (!b && method === 'PUT') {
      const body = await readJson(req);
      const patch = {};
      if (typeof body.on === 'boolean') patch.on = body.on;
      if (LEARN_MINUTES.includes(Number(body.learnMinutes))) patch.learnMinutes = Number(body.learnMinutes);
      if (body.jobs && typeof body.jobs === 'object') patch.jobs = Object.fromEntries(OWN_JOBS.filter((k) => typeof body.jobs[k] === 'boolean').map((k) => [k, body.jobs[k]]));
      if (typeof body.web === 'boolean') patch.web = body.web;
      if (WEB_PER_DAY.includes(Number(body.webPerDay))) patch.webPerDay = Number(body.webPerDay);
      if (LIBRARY_FEED.includes(Number(body.libraryFeed))) patch.libraryFeed = Number(body.libraryFeed);
      if (TUTORS.includes(body.tutor)) patch.tutor = body.tutor;
      if (LESSONS_PER_DAY.includes(Number(body.lessonsPerDay))) patch.lessonsPerDay = Number(body.lessonsPerDay);
      config.update({ own: patch });
      if (!own.enabled) own.stop();
      broadcast('own', { view: own.view() });
      return send(res, 200, own.view());
    }
    if (b === 'teach' && method === 'POST') {
      const body = await readJson(req);
      if (!own.enabled) return send(res, 409, { error: 'own.off' });
      if (runtime.running.size || runtime.improving) return send(res, 409, { error: 'own.busy' });
      own.teach(Number(body.minutes) || 5);
      return send(res, 202, { started: true, view: own.view() });
    }
    // something for it to read: a page (url) or a topic it looks up (the top pages)
    if (b === 'read' && method === 'POST') {
      const body = await readJson(req);
      if (!own.enabled) return send(res, 409, { error: 'own.off' });
      if (config.data.offline) return send(res, 409, { error: 'own.offline' });
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 200) : '';
      if (url && !/^https?:\/\/\S+$/i.test(url)) return send(res, 400, { error: 'own.badUrl' });
      if (!url && topic.length < 3) return send(res, 400, { error: 'own.noTopic' });
      try {
        const r = await own.readWeb(url ? { url } : { topic }, { from: 'you' });
        return send(res, 200, { ...r, view: own.view() });
      } catch (err) {
        return send(res, 502, { error: /^own\./.test(err.message) ? err.message : 'own.readFailed', detail: String(err.message).slice(0, 200) });
      }
    }
    if (b === 'say' && method === 'POST') {
      const body = await readJson(req);
      if (!own.enabled) return send(res, 409, { error: 'own.off' });
      const text = await own.say(String(body.start || ''));
      return text ? send(res, 200, { text }) : send(res, 503, { error: 'own.notReady' });
    }
    // a question for it, answered the way it learned (the "Ask it" box)
    if (b === 'answer' && method === 'POST') {
      const body = await readJson(req);
      if (!own.enabled) return send(res, 409, { error: 'own.off' });
      const prompt = String(body.prompt || '').trim().slice(0, 2000);
      if (!prompt) return send(res, 400, { error: 'own.noQuestion' });
      const out = await own.answer(prompt, { count: 200 });
      return out ? send(res, 200, out) : send(res, 503, { error: 'own.notReady' });
    }
    // its tutor: a lesson now (it goes on in the background; the result comes as an "own" event)
    if (b === 'lesson' && method === 'POST') {
      if (!own.enabled) return send(res, 409, { error: 'own.off' });
      if (tutor.busy) return send(res, 409, { error: 'own.tutor.busy' });
      if (!tutor.who()) return send(res, 409, { error: 'own.tutor.noOne' });
      if (runtime.running.size || runtime.improving) return send(res, 409, { error: 'own.busy' });
      tutor.lesson({ force: true }).then((l) => broadcast('own', { lesson: { score: l.score, by: l.by }, view: own.view() })).catch((err) => broadcast('own', { lessonFailed: err.key || err.message, view: own.view() }));
      return send(res, 202, { started: true, view: own.view() });
    }
    // its versions: kept by itself as it grows, or now; going back to one; one less
    if (b === 'versions') {
      try {
        if (!c && method === 'GET') return send(res, 200, { versions: own.versions() });
        if (!c && method === 'POST') {
          const v = await own.saveVersion('saved');
          return send(res, 201, { version: v, view: own.view() });
        }
        if (c && d === 'restore' && method === 'POST') {
          const v = await own.restoreVersion(c);
          broadcast('own', { view: own.view() });
          return send(res, 200, { restored: v, view: own.view() });
        }
        if (c && !d && method === 'DELETE') {
          own.deleteVersion(c);
          return send(res, 200, { deleted: true, view: own.view() });
        }
      } catch (err) {
        return send(res, /notFound/.test(err.message) ? 404 : 400, { error: err.message, detail: err.detail || '' });
      }
    }
    // it, as one file: the model in use now, or a version (?version=id); with its lessons (?lessons=1)
    if (b === 'export' && method === 'GET') {
      try {
        const { zip, manifest } = await own.exportZip({ id: url.searchParams.get('version') || '', withLessons: url.searchParams.get('lessons') === '1' });
        return sendFile(res, `our-own-ai-${manifest.stageName}-v${manifest.version}-${new Date().toLocaleDateString('sv')}.zip`, 'application/zip', zip);
      } catch (err) {
        return send(res, /notFound/.test(err.message) ? 404 : 400, { error: err.message, detail: err.detail || '' });
      }
    }
    // one from elsewhere takes its place (the one in use is kept as a version first)
    if (b === 'import' && method === 'POST') {
      try {
        const buf = await readBody(req, MAX_IMPORT_BYTES);
        const v = await own.importZip(buf, { name: String(url.searchParams.get('name') || '').slice(0, 120) });
        broadcast('own', { view: own.view() });
        return send(res, 200, { imported: v, view: own.view() });
      } catch (err) {
        return send(res, 400, { error: /^own\./.test(err.message) ? err.message : 'own.import.failed', detail: err.detail || err.message || '' });
      }
    }
  }

  // Claude Code in the Chat (claudecode.js): how it is, getting it, its manifesto.
  if (a === 'claude-code') {
    if (!b && method === 'GET') return send(res, 200, claudeCode.status());
    if (b === 'install' && method === 'POST') {
      if (!fromThisPc(req)) return send(res, 403, { error: 'term.onlyHere' });
      let told = 0;
      claudeCode.install({ onProgress: (p) => {
        if (p.phase === 'downloading' && Date.now() - told < 700) return;
        told = Date.now();
        broadcast('claudecode', claudeCode.status());
      } }).then(() => broadcast('claudecode', claudeCode.status())).catch(() => broadcast('claudecode', claudeCode.status()));
      return send(res, 202, claudeCode.status());
    }
    if (b === 'manifesto' && method === 'GET') {
      const chat = chats.get(url.searchParams.get('chat') || '') || { cc: { mode: url.searchParams.get('mode') || 'full' } };
      return send(res, 200, { text: manifesto(manifestoFacts(chat)) });
    }
  }

  // Brain 1: connect Claude or Gemini, its settings, a check-up now, its notes.
  // A key comes from the screen to this PC only; it is never sent back.
  if (a === 'coach') {
    const keyName = (p) => (p === 'claude' ? 'coachClaudeKey' : 'coachGeminiKey');
    const failed = (err) => send(res, err instanceof CoachError && !err.transient ? 400 : 502, { error: err.key || 'coach.failed', detail: err.detail || '' });
    if (!b && method === 'GET') return send(res, 200, coachView());
    // the models a key can use (the key given, or the saved one)
    if (b === 'models' && method === 'POST') {
      const body = await readJson(req);
      if (!COACH_PROVIDERS.includes(body.provider)) return send(res, 400, { error: 'coach.off' });
      try {
        const models = await coach.models(body.provider, String(body.key || '').trim() || coach.key(body.provider), { fresh: true });
        return send(res, 200, { models: models.map(({ id, name }) => ({ id, name })) });
      } catch (err) {
        return failed(err);
      }
    }
    // tries the key and the model with one short question; saved when it works
    if (b === 'connect' && method === 'POST') {
      const body = await readJson(req);
      if (!COACH_PROVIDERS.includes(body.provider)) return send(res, 400, { error: 'coach.off' });
      const key = String(body.key || '').trim().slice(0, 400);
      try {
        const result = await coach.test({ provider: body.provider, key, model: String(body.model || '') });
        config.update({ coach: { provider: body.provider, model: result.model }, ...(key ? { [keyName(body.provider)]: key } : {}) });
        coach.markConnected();
        broadcast('coach', { view: coachView() });
        return send(res, 200, { ...result, view: coachView() });
      } catch (err) {
        return failed(err);
      }
    }
    if (b === 'settings' && method === 'PUT') {
      const body = await readJson(req);
      const patch = {};
      if (typeof body.model === 'string') patch.model = body.model;
      if (body.jobs && typeof body.jobs === 'object') patch.jobs = body.jobs;
      if (body.perDay !== undefined) patch.perDay = body.perDay;
      config.update({ coach: patch });
      coach.changed();
      broadcast('coach', { view: coachView() });
      return send(res, 200, coachView());
    }
    // Brain 1 off; with forget, its keys are deleted from this PC too
    if (b === 'disconnect' && method === 'POST') {
      const body = await readJson(req);
      config.update({ coach: { provider: '' }, ...(body.forget ? { coachClaudeKey: null, coachGeminiKey: null } : {}) });
      coach.changed();
      broadcast('coach', { view: coachView() });
      return send(res, 200, coachView());
    }
    if (b === 'checkup' && method === 'POST') {
      const why = coach.problem('checkup');
      if (why) return send(res, 409, { error: why });
      if (runtime.coaching) return send(res, 409, { error: 'coach.busyJob' });
      runtime.coachCheckup('manual').catch((err) => console.warn(`Brain 1 check-up: ${err.key || err.message}${err.detail ? ` (${err.detail})` : ''}`));
      return send(res, 202, { started: true });
    }
    // the coach notes the local model reads: cleared, or one taken out
    if (b === 'notes' && method === 'DELETE') {
      const n = url.searchParams.get('n');
      coach.setNotes(n === null ? [] : coach.notes().filter((_, i) => i !== Number(n)));
      broadcast('coach', { view: coachView() });
      return send(res, 200, coachView());
    }
  }

  if (a === 'debug') {
    if (!b && method === 'GET') return send(res, 200, debuggers.view());
    if (b && method === 'GET') {
      const key = b === 'agent' ? `agent:${url.searchParams.get('agent') || ''}` : b;
      return send(res, 200, { report: debuggers.reports[key] || null, running: debuggers.running.get(key) || null });
    }
    if (b && method === 'POST') {
      if (!SECTIONS.includes(b)) return send(res, 404, { error: 'debug.unknown' });
      const body = await readJson(req);
      try {
        return send(res, 202, debuggers.start(b, { agentId: String(body.agentId || ''), ai: body.ai !== false }));
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
  }

  if (a === 'upgrade') {
    if (method === 'GET') return send(res, 200, await upgrader.plan());
    if (method === 'POST') {
      const body = await readJson(req);
      if (body.options && typeof body.options === 'object') config.update({ upgradeOptions: Object.fromEntries(STEPS.map((k) => [k, Boolean(body.options[k])])) });
      if (typeof body.auto === 'boolean') config.update({ autoUpgrade: body.auto });
      if (!body.run) return send(res, 200, await upgrader.plan());
      if (upgrader.running) return send(res, 409, { error: 'upgrade.busy' });
      upgrader.run().catch((err) => console.warn(`Upgrade failed: ${err.message}`));
      return send(res, 202, { started: true });
    }
  }

  // The Money engine: start every sector with one click, stop it, or run it now.
  if (a === 'engine' && method === 'POST') {
    const body = await readJson(req);
    if (b === 'start') {
      const agents = Array.isArray(body.agents) ? body.agents.filter((id) => AGENT_IDS.has(id)) : null;
      if (body.business) config.update({ business: body.business });
      const created = runtime.startEngine(agents);
      if (body.business) broadcast('snapshot', snapshot());
      return send(res, 200, { created: created.length });
    }
    if (b === 'stop') return send(res, 200, { stopped: runtime.stopEngine() });
    if (b === 'now') return send(res, 200, { started: runtime.runEngineNow() });
  }

  if (a === 'pause' && method === 'POST') {
    const body = await readJson(req);
    runtime.setPaused(Boolean(body.paused));
    broadcast('paused', { paused: store.paused });
    return send(res, 200, { paused: store.paused });
  }

  if (a === 'agents' && b) {
    if (!AGENT_IDS.has(b)) return send(res, 404, { error: 'Unknown agent' });
    const agent = getAgent(b);
    // the user is writing a task for this agent: our own AI lets the big model read the agent's instructions ahead
    if (c === 'ready' && method === 'POST') {
      own.signal(agent.id);
      return send(res, 200, { ok: true });
    }
    if (c === 'tasks' && method === 'POST') {
      const body = await readJson(req);
      const prompt = clip(body.prompt, 20000);
      if (!prompt) return send(res, 400, { error: 'Task text is required' });
      const task = runtime.addTask({ agentId: agent.id, prompt, ...taskOptions(body) });
      return send(res, 201, store.summary(task));
    }
    if (c === 'config' && method === 'PUT') {
      config.updateAgent(agent.id, await readJson(req));
      const view = agentView(agent);
      broadcast('agentConfig', view);
      return send(res, 200, view);
    }
    if (c === 'files') {
      if (!d && method === 'GET') return send(res, 200, await listUploads(UPLOADS_DIR, agent.id));
      if (!d && method === 'POST') {
        if (Number(req.headers['content-length']) > MAX_FILE_BYTES) {
          res.setHeader('Connection', 'close');
          return send(res, 413, { error: `${url.searchParams.get('name') || 'The file'} is too big (max ${MAX_FILE_BYTES / 1024 / 1024} MB).` });
        }
        const file = await saveUpload(UPLOADS_DIR, agent.id, url.searchParams.get('name') || 'file', await readBody(req, MAX_FILE_BYTES));
        broadcast('uploads', { agentId: agent.id });
        broadcast('agentConfig', agentView(agent));
        return send(res, 201, file);
      }
      if (d && method === 'GET') {
        const file = await readUpload(UPLOADS_DIR, agent.id, d);
        return file ? send(res, 200, file) : send(res, 404, { error: 'File not found' });
      }
      if (d && method === 'DELETE') {
        const deleted = await deleteUpload(UPLOADS_DIR, agent.id, d);
        broadcast('uploads', { agentId: agent.id });
        broadcast('agentConfig', agentView(agent));
        return send(res, 200, { deleted });
      }
    }
    if (c === 'apps') {
      if (!d && method === 'PUT') {
        try {
          config.setApps(agent.id, normalizeApps((await readJson(req)).apps, DATA_DIR));
        } catch (err) {
          return send(res, 400, { error: err.message, vars: err.vars });
        }
        const view = agentView(agent);
        broadcast('agentConfig', view);
        return send(res, 200, view);
      }
      // "Test" in the Apps tab: runs a saved app with the given input.
      if (d === 'test' && method === 'POST') {
        const body = await readJson(req);
        const app = runtime.apps(agent.id).find((x) => x.name === body.name);
        if (!app) return send(res, 404, { error: 'apps.err.unknown' });
        try {
          const run = await runApp(app, {
            args: Array.isArray(body.args) ? body.args : [],
            input: body.input,
            dataDir: DATA_DIR,
            env: { AGENT_ID: agent.id, AGENT_NAME: agentView(agent).name, AGENT_WORKSPACE: agentDir(WORKSPACE_DIR, agent.id) },
          });
          broadcast('notes', { agentId: agent.id });
          return send(res, 200, run);
        } catch (err) {
          return send(res, 400, { error: err.message.startsWith('apps.err.') ? err.message : 'apps.err.start', vars: { name: app.name, ...err.vars, detail: err.message } });
        }
      }
    }
    // What the agent did over the last week: its steps, newest first, and a
    // count per day (results, searches, pages read, files saved).
    if (c === 'journal' && method === 'GET') return send(res, 200, journalOf(agent.id, [...store.tasks.values()]));
    if (c === 'memory') {
      if (method === 'GET') return send(res, 200, { text: memory.read(agent.id) });
      if (method === 'PUT') {
        const { text } = await readJson(req);
        memory.write(agent.id, typeof text === 'string' ? text : '');
        return send(res, 200, { text: memory.read(agent.id) });
      }
    }
    if (c === 'notes' && method === 'GET') {
      if (!d) return send(res, 200, await listNotes(WORKSPACE_DIR, agent.id));
      if (url.searchParams.get('download') === '1') {
        const file = await noteFile(WORKSPACE_DIR, agent.id, d);
        return file ? sendFile(res, file.name, 'application/octet-stream', file.data) : send(res, 404, { error: 'Note not found' });
      }
      const view = await noteForViewer(WORKSPACE_DIR, agent.id, d, unzipSync);
      return view ? send(res, 200, view) : send(res, 404, { error: 'Note not found' });
    }
  }

  // The earnings tracker: money the user made, with totals.
  if (a === 'earnings') {
    const view = () => ({ list: [...store.earnings].reverse(), summary: earningsSummary(store.earnings), goal: goalProgress(config.data.incomeGoal, store.earnings) });
    if (!b && method === 'GET') return send(res, 200, view());
    // for a spreadsheet
    if (b === 'csv' && method === 'GET') {
      const words = locale(url.searchParams.get('lang') || config.data.language);
      const csv = earningsCsv(store.earnings, {
        source: (id) => words[id === 'other' ? 'earn.other' : `sector.${id}`] || id,
        by: (id) => (AGENT_IDS.has(id) ? agentView(getAgent(id)).name : id),
        head: words['earn.csvHead'],
      });
      return sendFile(res, `agent-hq-earnings-${new Date().toLocaleDateString('sv')}.csv`, 'text/csv; charset=utf-8', Buffer.from(csv, 'utf8'));
    }
    if (!b && method === 'POST') {
      const { entry, error } = cleanEarning(await readJson(req));
      if (error) return send(res, 400, { error });
      runtime.addEarning(entry);
      return send(res, 201, view());
    }
    if (b && method === 'DELETE') {
      store.removeEarning(b);
      broadcast('earnings', {});
      return send(res, 200, view());
    }
  }

  // Every result as Markdown files in a zip, one folder per agent.
  if (a === 'results' && b === 'export' && method === 'GET') {
    const files = {};
    const used = new Set();
    const safe = (s) => String(s).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'result';
    const add = (task, at, title, text, earlier) => {
      const who = agentView(getAgent(task.agentId)).name;
      let name = `${safe(who)}/${new Date(at).toLocaleDateString('sv')} ${safe(title)}${earlier ? ' (earlier)' : ''}`;
      for (let i = 2; used.has(name); i++) name = `${name.replace(/ \(\d+\)$/, '')} (${i})`;
      used.add(name);
      files[`${name}.md`] = strToU8(`<!-- ${who} · ${new Date(at).toLocaleString()} · ${task.prompt.replace(/\s+/g, ' ').slice(0, 300).replace(/-->/g, '')} -->\n\n${text}\n`);
    };
    for (const t of store.tasks.values()) {
      if (t.result && (t.lastDoneAt || t.status === 'done')) add(t, t.lastDoneAt || t.finishedAt || t.createdAt, t.digest?.title || t.prompt, t.result, false);
      for (const h of t.history || []) add(t, h.at, h.digest?.title || t.prompt, h.result, true);
    }
    if (!Object.keys(files).length) return send(res, 404, { error: 'results.nothingToExport' });
    return sendFile(res, `agent-hq-results-${new Date().toLocaleDateString('sv')}.zip`, 'application/zip', Buffer.from(zipSync(files, { level: 6 })));
  }

  // "Mark all as seen" on the results board (of one agent, or everyone's).
  if (a === 'tasks' && b === 'seen' && method === 'POST') {
    const body = await readJson(req);
    const ids = [...store.tasks.values()].filter((t) => t.unread && (!AGENT_IDS.has(body.agentId) || t.agentId === body.agentId)).map((t) => t.id);
    return send(res, 200, { changed: runtime.markSeen(ids) });
  }

  if (a === 'tasks' && b === 'clear' && method === 'POST') {
    const body = await readJson(req);
    return send(res, 200, { removed: runtime.clearFinished(AGENT_IDS.has(body.agentId) ? body.agentId : null) });
  }

  // "Try all again" for the failed tasks (of one agent, or everyone's).
  if (a === 'tasks' && b === 'retry-failed' && method === 'POST') {
    const body = await readJson(req);
    return send(res, 200, { retried: runtime.retryFailed(AGENT_IDS.has(body.agentId) ? body.agentId : null) });
  }

  if (a === 'tasks' && b) {
    const task = store.tasks.get(b);
    if (!task) return send(res, 404, { error: 'Unknown task' });
    if (!c && method === 'GET') return send(res, 200, { ...task, draft: runtime.drafts.get(task.id) || '' });
    if (!c && method === 'DELETE') return send(res, 200, { deleted: runtime.deleteTask(b) });
    if (c === 'cancel' && method === 'POST') return send(res, 200, store.summary(runtime.cancelTask(b)));
    if (c === 'answer' && method === 'POST') {
      const ok = runtime.answer(b, (await readJson(req)).answer);
      return ok ? send(res, 200, store.summary(task)) : send(res, 409, { error: 'answer.notWaiting' });
    }
    if (c === 'followup' && method === 'POST') {
      const prompt = clip((await readJson(req)).prompt, 20000);
      if (!prompt) return send(res, 400, { error: 'Task text is required' });
      return send(res, 201, store.summary(runtime.followUp(task, prompt)));
    }
    if (c === 'seen' && method === 'POST') return send(res, 200, { changed: runtime.markSeen([task.id]) });
    if (c === 'star' && method === 'POST') return send(res, 200, store.summary(runtime.star(task.id, (await readJson(req)).starred)));
    if (c === 'checks' && method === 'POST') return send(res, 200, store.summary(runtime.setChecks(task.id, (await readJson(req)).checked)));
    if (c === 'rate' && method === 'POST') {
      const body = await readJson(req);
      return send(res, 200, store.summary(runtime.rate(task.id, Number(body.rating) || 0, body.note)));
    }
    if (c === 'priority' && method === 'POST') {
      const { priority } = await readJson(req);
      if (PRIORITIES[priority] === undefined) return send(res, 400, { error: 'Unknown priority' });
      task.priority = priority;
      store.save();
      runtime.emit('task', store.summary(task));
      return send(res, 200, store.summary(task));
    }
    // The AI debugger, using the team's general AI connection.
    if (c === 'debug' && method === 'POST') {
      if (task.status === 'running') return send(res, 409, { error: 'debug.running' });
      try {
        return send(res, 200, await runtime.debugTask(task));
      } catch (err) {
        return send(res, 400, { error: err.key || err.message, detail: err.detail || '' });
      }
    }
    if (c === 'retry' && method === 'POST') {
      if (!runtime.retry(task)) return send(res, 409, { error: 'Task is running' });
      return send(res, 200, store.summary(task));
    }
  }

  return send(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const blocked = guard(req, url);
      if (blocked) return send(res, 403, { error: blocked });
      return await api(req, res, url);
    }
    // Brain 3, our own AI, as a local AI that answers the OpenAI way (own/serve.js)
    if (url.pathname.startsWith('/own/v1/')) {
      const blocked = guard(req, url);
      if (blocked) return send(res, 403, { error: { message: blocked, type: 'forbidden' } });
      return await serveOwn(req, res, url, { own, readJson });
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) send(res, 400, { error: err.message });
  }
});

const OPEN_BROWSER = process.argv.includes('--open');
const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
const localUrl = `http://${shownHost}:${PORT}/${ACCESS_TOKEN ? `?token=${ACCESS_TOKEN}` : ''}`;

// Started twice (e.g. the Windows launcher double-clicked again)? Then just
// open the copy that's already running.
server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  const running = await fetch(`http://127.0.0.1:${PORT}/api/state`, { headers: ACCESS_TOKEN ? { 'X-Access-Token': ACCESS_TOKEN } : {} })
    .then((r) => r.json())
    .then((j) => Array.isArray(j.agents))
    .catch(() => false);
  if (running) {
    console.log(`\n🏰 AI Agent HQ is already running at ${localUrl}`);
    if (OPEN_BROWSER) openBrowser(localUrl);
    process.exit(0);
  }
  console.error(`\nPort ${PORT} is used by another program. Close it, or start Agent HQ on another port, e.g.:  set PORT=3001`);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  listening = true;
  fs.rmSync(path.join(DATA_DIR, 'imports'), { recursive: true, force: true }); // (a model file left half-imported by a crash)
  runtime.start();
  bunker.start().catch((err) => console.warn(`Bunker: ${err.message}`));
  documents.open().then(() => documents.start()).catch((err) => console.warn(`Documents: ${err.message}`));
  images.start();
  chats.open().catch((err) => console.warn(`Chat: ${err.message}`));
  // the local AI comes up now: started if it isn't running, the team's model loaded into memory
  host.start();
  setInterval(() => upgrader.maybeRunWeekly(), 15 * 60_000);
  console.log(`\n🏰 AI Agent HQ is open at ${localUrl}`);
  if (process.env.AGENT_HQ_LAUNCHER) console.log('   It runs in the background. To stop it: Settings › Stop Agent HQ (or the launcher\'s "stop").');
  else console.log('   Keep this window open: the agents work while it runs. Close it (or press Ctrl+C) to stop them.');
  if (OPEN_BROWSER) openBrowser(localUrl);
  if (!LOOPBACK) {
    const urls = lanUrls(PORT, ACCESS_TOKEN);
    if (urls.length) {
      console.log('\n📱 On your iPad (same Wi-Fi), scan this QR code with the Camera app, or open:');
      for (const u of urls) console.log(`   ${u.url}   (${u.name})`);
      console.log('\n' + (await printQr(urls[0].url)));
    }
  }
});

// Closing: work in progress goes back in the queue, the models leave memory
// and an Ollama that Agent HQ started stops with it.
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  stopAllRuns(); // the commands still running in the terminal
  stopAllApps(); // and the agents' apps (a "Test" run too)
  runtime.stop();
  own.shutdown();
  bunker.stop();
  documents.stop().catch(() => {});
  images.stop();
  chats.stop();
  store.flush();
  await Promise.race([host.shutdown(), new Promise((r) => setTimeout(r, 6000))]).catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown); // the window was closed

// Started from the Agent HQ window (the console): it stops when that window
// is closed (or its program ends), so nothing is left running unseen that
// holds the folder. Started in the background (Start with Windows, the Linux
// "start", or "/background" in the window), it runs until it's stopped.
let ownerPid = Number(process.env.AGENT_HQ_OWNER_PID) || 0;
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};
setInterval(() => {
  if (!ownerPid || closing || isRunning(ownerPid)) return;
  console.log('The Agent HQ window was closed: Agent HQ stops.');
  shutdown();
}, 2000).unref();
// The agents work around the clock: an unexpected error in the background is
// logged, not allowed to stop everything.
process.on('unhandledRejection', (err) => console.error('Unexpected error (Agent HQ keeps running):', err));
