import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { inspect } from 'node:util';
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
import { MAX_FILE_BYTES, MAX_GIVEN, STAGED_BOX, deleteUpload, listUploads, moveUploads, pruneBoxes, pruneStaged, readUpload, saveUpload } from './uploads.js';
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
import { Pictures } from './pictures.js';
import { Terminal, stopAllRuns } from './terminal.js';
import { Chats } from './chat.js';
import { findLocalAis, startLmStudio } from './finder.js';
import { LocalWeb } from './localweb.js';
import { Access, AccessError, PRESETS, ROLES, checkPassword, cleanIp, deviceName, isLoopback, rank } from './access.js';
import { Tls, TlsError } from './tls.js';
import { Gateway } from './gateway.js';
import { Monitor, tailFile } from './monitor.js';
import { Alerts } from './alerts.js';
import { FIXES, checkup } from './checkup.js';
import { addresses, installService, removeService, serviceStatus, tailscale } from './service.js';
import { Pool, PoolError, instanceId } from './pool.js';
import { Lender } from './lend.js';
import { bareFingerprint } from './httpc.js';
import { modelTurn, activity as placeActivity, poolChanged, setPool } from './providers.js';
import { Browser, BrowserError } from './browser.js';
import { AccountError, Accounts } from './accounts.js';
import { BROWSER_TOOLS, CLOUD, TEAM_TOOLS } from './chat.js';
import { BRAIN1, Brain1Chat } from './brain1chat.js';
import { HQ_ACTIONS, HqInfo, hqActionSpecs, hqToolSpecs } from './hqinfo.js';
import { DailyReport } from './reports.js';
import { Studio, StudioError } from './studio.js';
import { Autonomy, AutonomyError } from './autonomy.js';
import { MediaError } from './media.js';
import { runTool, toolSpecs } from './tools.js';

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Agent HQ needs Node.js 20 or newer (this is ${process.version}). Get the LTS version from https://nodejs.org`);
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// What this Agent HQ writes, kept in memory too: Server › Logs shows it when
// nothing saves it to a file (started in a terminal rather than the launcher).
const STARTED_AT = Date.now();
const ownLines = [];
for (const level of ['log', 'warn', 'error']) {
  const write = console[level].bind(console);
  console[level] = (...args) => {
    write(...args);
    const text = args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.stack || a.message : inspect(a, { depth: 2, breakLength: 160 }))).join(' ');
    const at = new Date().toISOString().replace('T', ' ').slice(0, 19);
    for (const line of text.split('\n')) ownLines.push(`${at} ${line}`);
    if (ownLines.length > 3000) ownLines.splice(0, ownLines.length - 3000);
  };
}
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const WORKSPACE_DIR = path.join(DATA_DIR, 'workspace');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
// Files given with one task, or with one chat message (uploads.js): the
// browser sends each ahead into the staging box, the task or message takes them.
const TASK_FILES_DIR = path.join(DATA_DIR, 'task-files');
const CHAT_FILES_DIR = path.join(DATA_DIR, 'chat-files');
const STAGED_DIR = path.join(DATA_DIR, 'uploads-staged');
const PORT = Number(process.env.PORT) || 3000;
const config = new Config(DATA_DIR);
// --lan (`npm run ipad`), or the iPad window's choice (config.lan), makes the
// HQ reachable from other devices on your Wi-Fi.
const HOST = process.env.HOST || (process.argv.includes('--lan') || config.data.lan ? '0.0.0.0' : '127.0.0.1');
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
// The access code: the owner's key from other devices (the iPad link's
// ?token=…, and signing in with it). It exists also when Agent HQ listens only
// to this PC, for HTTPS and the `agent` command on other computers.
const ACCESS_TOKEN = loadAccessToken(DATA_DIR);
const TOKEN_COOKIE = 'hq_token';
const SESSION_COOKIE = 'hq_session';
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
// …and whatever makes pictures: that image app, else Gemini's image model (pictures.js): the team and the Chat
const pictures = new Pictures({ images, config, coach });
// The chat: the user talks with a local AI of their choice, which may use the terminal when allowed (chat.js).
// The PC's terminal, one for the Terminal page and the chat: the same folder, one list of what ran (terminal.js).
const terminal = new Terminal();
// Local Web: a search engine over what's downloaded to this PC (the offline library, your documents, the team library) (localweb.js).
const localWeb = new LocalWeb({ bunker, documents, library });
// Claude Code in the Chat, on the user's Claude key (Brain 1's): it writes code and runs commands on this PC (claudecode.js).
const claudeCode = new ClaudeCode({ config, dataDir: DATA_DIR, port: PORT, token: () => ACCESS_TOKEN, manifesto: ({ chat }) => manifesto(manifestoFacts(chat)) });
// The user's Chrome (browser.js) and their internet accounts (accounts.js): the team, the Chat
// and Claude Code use them, each in a tab of its own (the Accounts page).
const browser = new Browser({ config, dataDir: DATA_DIR, hqPort: PORT, onChange: () => broadcastSoon('browser') });
const accounts = new Accounts({ dataDir: DATA_DIR, browser, onChange: () => broadcastSoon('accounts') });
// the chat's AI gives the team tasks with the same tools as Claude Code (mcpTools, mcpCall)
const chatTeam = {
  tools: () => mcpTools().filter((t) => TEAM_TOOLS.includes(t.name)).map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema })),
  call: (name, args) => mcpCall({ tool: name, input: args }),
};
// Claude and Gemini in the Chat (url "cloud", model "claude:<id>" or "gemini:<id>"): the
// team's work key and model, each step counted in its day (the Who does it meter)
const cloudChat = {
  apiKey: (p) => (p === 'gemini' ? config.data.coachGeminiKey : config.data.coachClaudeKey) || '',
  baseURL: (p) => coach.urls[p] || '',
  model: async (p, wanted) => wanted || (p === 'gemini' ? await runtime.geminiModelFor(config.cloudBrain('gemini', '')) : config.cloudBrain('claude', '').model),
  count: (p, input, output) => runtime.countCloud(p, input, output),
  offline: () => Boolean(config.data.offline),
};
const chats = new Chats({ config, dataDir: DATA_DIR, filesDir: CHAT_FILES_DIR, teamModel: () => host.teamModel(), terminal, localWeb, claudeCode, browser, accounts, team: chatTeam, cloud: cloudChat, pictures });
const runtime = new Runtime({
  store, config, memory, library, dataDir: DATA_DIR, workspaceDir: WORKSPACE_DIR, uploadsDir: UPLOADS_DIR, taskFilesDir: TASK_FILES_DIR, watchDir: path.join(DATA_DIR, 'watch'), host, speed, coach, own, bunker, documents, images: pictures,
  browser, accounts, localWeb, terminal,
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

// Brain 1's chat (brain1chat.js): Brain 1 on Claude or Gemini in the Chat,
// reading everything Agent HQ does (hqinfo.js) and handing the team work
// with the same team tools as the chat's and Claude Code's.
const hqInfo = new HqInfo({
  runtime, store, config, host, coach, browser, accounts, debuggers,
  coachView: () => coachView(),
  words: (key, vars = {}) => String(locale('en')[key] || key).replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)),
});
// The Money engine's studio (studio.js): videos for Instagram, TikTok and
// YouTube Shorts, made by the team, posted in the user's Chrome, followed.
const studio = new Studio({ dataDir: DATA_DIR, config, runtime, coach, browser, images, accounts });
runtime.studio = studio;
hqInfo.hq.studio = studio;
// (Brain 1 changed something: the screens show it)
hqInfo.hq.changed = () => broadcast('snapshot', snapshot());
let studioTimer = null;
studio.on('changed', () => {
  if (studioTimer) return;
  studioTimer = setTimeout(() => {
    studioTimer = null;
    broadcast('studio', {});
  }, 400);
  studioTimer.unref?.();
});
runtime.on('task', (t) => {
  if (t?.deleted) studio.taskGone(t.id);
  else if (t?.studio) studio.taskEnded(store.tasks.get(t.id) || t);
});
studio.tools().catch(() => {});
setInterval(() => {
  try {
    studio.tick();
  } catch (err) {
    console.warn(`Studio: ${err.message}`);
  }
}, 60_000).unref();

// The autonomous team (autonomy.js): the agents find, start and run
// money-making ventures by themselves on Claude or Gemini, within the
// permissions the owner set in one place (the Money engine's 🤖 tab).
const autonomy = new Autonomy({ dataDir: DATA_DIR, config, runtime, memory });
runtime.autonomy = autonomy;
hqInfo.hq.autonomy = autonomy;
let autonomyTimer = null;
autonomy.on('changed', () => {
  if (autonomyTimer) return;
  autonomyTimer = setTimeout(() => {
    autonomyTimer = null;
    broadcast('autonomy', {});
  }, 400);
  autonomyTimer.unref?.();
});
// (its results go to the ventures' logs and the agents' memories)
runtime.on('task', (t) => {
  if (t?.autonomy && !t.deleted) autonomy.taskEnded(store.tasks.get(t.id) || t);
});
// a question for the owner reaches their phone too, when notifications are on for questions
autonomy.on('question', ({ agentId, text }) => {
  const { notifyUrl, notifyOn } = config.data;
  if (!notifyUrl || !notifyOn?.question) return;
  const name = config.agent(agentId).name || getAgent(agentId)?.name || agentId;
  sendNotification(notifyUrl, { event: 'question', title: `🤖 ${name} asks you`, text: `${text}\n\n(The work goes on meanwhile. Answer in Agent HQ: Money engine › Autonomous.)` }).catch((err) => console.warn(`Notification failed: ${err.message}`));
});
// …and the lead's review, as the owner's report (daily or weekly, their choice)
autonomy.on('report', ({ title, summary }) => {
  const { notifyUrl, notifyOn } = config.data;
  if (!notifyUrl || !notifyOn?.done) return;
  sendNotification(notifyUrl, { event: 'done', title: `🤖 The autonomous team's report: ${String(title).slice(0, 120)}`, text: `${summary}\n\n(Agent HQ: Money engine › Autonomous.)` }).catch((err) => console.warn(`Notification failed: ${err.message}`));
});
setInterval(() => {
  try {
    autonomy.tick();
  } catch (err) {
    console.warn(`Autonomy: ${err.message}`);
  }
}, 5000).unref();

chats.brain1 = new Brain1Chat({
  config,
  coach,
  languageName: () => runtime.languageName(),
  overview: () => hqInfo.overview(),
  tools: () => [...hqToolSpecs({ studio: Boolean(hqInfo.hq.studio), autonomy: Boolean(hqInfo.hq.autonomy) }), ...hqActionSpecs({ studio: Boolean(hqInfo.hq.studio) }), ...mcpTools().filter((t) => TEAM_TOOLS.includes(t.name)).map((t) => ({ name: t.name, description: t.description, schema: t.inputSchema }))],
  call: async (name, args) => (await hqInfo.call(name, args)) || (TEAM_TOOLS.includes(name) ? mcpCall({ tool: name, input: args }) : { content: `There is no tool "${name}".`, isError: true }),
  // its actions (retry a task, rest an agent, the Money engine…): the owner is asked first
  asks: (name) => HQ_ACTIONS.includes(name),
  question: (name, args) => hqInfo.question(name, args),
});

// Brain 1's morning report (reports.js): at the time the user chose, in a chat of its own
const dailyReport = new DailyReport({
  config,
  chats,
  ready: () => !config.data.offline && Object.values(chats.brain1.keys()).some(Boolean),
  ask: () => locale(config.data.language)['b1.reportAsk'] || locale('en')['b1.reportAsk'],
  title: () => locale(config.data.language)['b1.reportsTitle'] || "📰 Brain 1's reports",
});
setInterval(() => dailyReport.tick(), 60_000).unref();

// ---------- the server for other devices (the Server page) ----------

// Who may come in, and as what (access.js); a security notice goes to the
// phone when notifications are set up.
const access = new Access({
  dataDir: DATA_DIR,
  ownerCode: () => ACCESS_TOKEN,
  notify: (title, text) => {
    if (config.data.notifyUrl) sendNotification(config.data.notifyUrl, { event: 'security', title, text, task: null }).catch(() => {});
  },
});
// HTTPS, with this server's own certificates (tls.js), on a port of its own.
const tls = new Tls({ dataDir: DATA_DIR });
// The model gateway: the models for programs elsewhere, the OpenAI and the Ollama way (gateway.js).
const gateway = new Gateway({ access, host, own, dataDir: DATA_DIR, onAudit: (who, req, what) => access.audit({ event: 'gateway', who: who.name, role: who.role, ip: clientIp(req), detail: what }) });
// How the server is doing (monitor.js): processor, memory, disks, network, graphics cards.
const monitor = new Monitor({
  dataDir: DATA_DIR,
  modelsDir: process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models'),
  extra: () => ({
    localAi: { phase: host.state.phase, model: host.teamModel(), kind: host.state.kind, version: host.state.version || '', loaded: host.state.loaded || [], turn: host.state.turn || null },
    tasks: { running: [...store.tasks.values()].filter((t) => t.status === 'running').length, queued: [...store.tasks.values()].filter((t) => t.status === 'queued').length },
    devices: devices().length,
    gateway: { active: gateway.active, waiting: gateway.line.length, lastMinute: gateway.recent.filter((r) => Date.now() - r.at < 60_000).length },
  }),
});
// The server watching itself (alerts.js): too busy, too full, too hot, a
// helper gone, many failed sign-ins; on the phone when that's set up.
const alerts = new Alerts({
  dataDir: DATA_DIR,
  send: (title, text) => {
    if (config.data.notifyUrl) sendNotification(config.data.notifyUrl, { event: 'alert', title, text, task: null }).catch(() => {});
  },
  audit: (e) => access.audit(e),
  disks: () => monitor.disks(),
  failures: () => access.recentFailures(),
  words: (key, vars = {}) => {
    const v = { ...vars, ...(vars.free ? { free: `${(vars.free / 1e9).toFixed(1)} GB` } : {}) };
    return String(locale(config.data.language)[key] || locale('en')[key] || key).replace(/\{(\w+)\}/g, (m, k) => (v[k] ?? m));
  },
});

// ---------- the power of other PCs (Server › ⚡ Power) ----------

// This PC as the mother (pool.js: other PCs run its agents' requests too),
// and this PC lending its power to another one (lend.js).
const INSTANCE_ID = instanceId(DATA_DIR);
let hwCache = null;
async function poolHardware() {
  if (hwCache && Date.now() - hwCache.at < 120_000) return hwCache.hw;
  const h = await host.hardware().catch(() => ({}));
  const cpus = os.cpus();
  const hw = {
    cpu: String(cpus[0]?.model || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    cores: cpus.length,
    ramGB: h.ramGB || Math.round(os.totalmem() / 1024 ** 3),
    gpus: (h.gpus || []).filter((g) => !g.shared).map((g) => ({ name: String(g.name || '').slice(0, 60), vramGB: g.vramGB || 0 })).slice(0, 8),
    vramGB: h.vramGB || 0,
    os: `${os.type()} ${os.arch()}`,
    host: os.hostname(),
  };
  hwCache = { at: Date.now(), hw };
  return hw;
}
// the team's models: the PCs that help download them (when their owners allow it)
function poolModels() {
  const set = new Set();
  const main = host.teamModel();
  if (main) set.add(main);
  for (const a of AGENTS) {
    const b = config.resolveBrain(a.id);
    if (b.provider === 'local' && b.model && localBase(b.baseUrl) === host.url) set.add(b.model);
  }
  return [...set].slice(0, 5);
}
// A helper that went away (or came back after a while): in the audit log,
// and on the phone when notifications are set up and Power's switch is on.
function poolEvent(e) {
  access.audit({ event: `pool-${e.type}`, detail: e.why ? `${e.name}: ${e.why}` : e.name });
  alerts.helper(e);
  if (!pool.data.notify || !config.data.notifyUrl) return;
  const tr = config.data.language === 'tr';
  const title = e.type === 'offline' ? (tr ? `⚡ ${e.name} çevrimdışı` : `⚡ ${e.name} went offline`) : tr ? `⚡ ${e.name} geri geldi` : `⚡ ${e.name} is back`;
  const text = e.type === 'offline'
    ? tr ? 'Bu yardımcı PC artık cevap vermiyor; işleri diğer PC\'lere gidiyor.' : 'This helper PC stopped answering; its work goes to the other PCs.'
    : tr ? 'Bu yardımcı PC yeniden güç veriyor.' : 'This helper PC lends its power again.';
  sendNotification(config.data.notifyUrl, { event: 'pool', title, text, task: null }).catch(() => {});
}
const pool = new Pool({ dataDir: DATA_DIR, id: INSTANCE_ID, wanted: poolModels, onTargets: () => poolChanged(), audit: (e) => access.audit(e), onEvent: (e) => poolEvent(e) });
setPool(pool);
// (the model API and the Chat can send their requests to helpers too)
gateway.pool = pool;
chats.pool = pool;
poolHardware().then((hw) => (pool.localHw = hw), () => {});
// (its own agents first: it lends as many fewer places as they use)
const lender = new Lender({ dataDir: DATA_DIR, host, config, id: INSTANCE_ID, version: APP_VERSION, hardware: poolHardware, ownBusy: () => (placeActivity().local || []).length });

// The addresses a PC that joins may use (HTTPS first; only HTTPS when other
// devices may only use that), and this PC's certificate authority.
async function joinUrls() {
  const reach = await reachableAt();
  const only = access.settings.https.only && httpsState.running;
  const order = (u) => (u.kind === 'tailscale' ? 0 : 2) + (u.scheme === 'https' ? 0 : 1);
  return [...reach.urls].filter((u) => !only || u.scheme === 'https').sort((a, b) => order(a) - order(b)).map((u) => u.url.replace(/\/+$/, '')).slice(0, 8);
}
function caFingerprint() {
  if (!httpsState.running || access.settings.https.cert !== 'self') return '';
  try {
    return bareFingerprint(new crypto.X509Certificate(tls.caCert()).fingerprint256);
  } catch {
    return '';
  }
}

// /pool/…: the PCs that lend their power (their own token, not a person's sign-in).
async function poolRoute(req, res, url, ip) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1).map((p) => decodeURIComponent(p));
  const method = req.method;
  try {
    if (parts[0] === 'join' && method === 'POST') {
      const body = await readJson(req, 64 * 1024);
      try {
        const got = pool.join({ code: String(body.code || ''), name: body.name, hw: body.hw, id: String(body.id || ''), ip });
        return send(res, 200, { ...got, name: os.hostname() });
      } catch (err) {
        if (err.message === 'pool.badCode') access.failed(ip);
        throw err;
      }
    }
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1] || '';
    const w = pool.byToken(token);
    if (!w) {
      if (token) access.failed(ip);
      return send(res, 401, { error: 'pool.unknown' });
    }
    if (parts[0] === 'hello' && method === 'POST') return send(res, 200, pool.hello(w, await readJson(req, 256 * 1024), ip));
    if (parts[0] === 'work' && !parts[1] && method === 'GET') return pool.work(w, req, res);
    if (parts[0] === 'work' && parts[1] && !parts[2] && method === 'POST') return pool.result(w, parts[1], req, res);
    if (parts[0] === 'work' && parts[1] && parts[2] === 'fail' && method === 'POST') return send(res, 200, { ok: pool.fail(w, parts[1], await readJson(req, 64 * 1024)) });
    if (parts[0] === 'leave' && method === 'POST') return send(res, 200, { ok: pool.leave(w) });
    return send(res, 404, { error: 'Not found' });
  } catch (err) {
    if (err instanceof PoolError) return send(res, err.status, { error: err.message, vars: err.vars });
    throw err;
  }
}

// ---------- live updates (Server-Sent Events) ----------

const clients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(payload);
}
// …only to the pages that may run commands (this PC, or an admin when that's
// allowed from other devices): the terminal's output
function broadcastHere(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) if (res.fromThisPc) res.write(payload);
}
// The Accounts page's live state (the browser's tabs, the accounts), at
// most twice a second, only to the pages on this PC (tabs show what's open).
const soonTimers = new Map();
function broadcastSoon(event) {
  if (soonTimers.has(event)) return;
  const timer = setTimeout(() => {
    soonTimers.delete(event);
    broadcastHere(event, event === 'browser' ? browser.view() : accounts.view());
  }, 500);
  timer.unref?.();
  soonTimers.set(event, timer);
}
// The devices with Agent HQ open right now (one per page).
function devices() {
  return [...clients].map((r) => r.device).filter(Boolean);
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
    browser: (() => {
      const v = accounts.view();
      return {
        name: browser.using?.name || browser.found()[0]?.name || '',
        connected: browser.connected,
        policy: browser.settings.policy,
        accounts: v.sites.filter((x) => (x.on || x.manual) && x.allowed).map((x) => x.name),
        keys: v.apis.filter((x) => x.set && x.allowed).map((x) => x.id),
      };
    })(),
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
    // Claude doing the team's work: its key, today's steps and limit (runtime.js brainFor)
    claude: runtime.claudeView(),
    gemini: runtime.geminiView(),
    // who does the team's work when nothing else chose (Accounts › Who does it)
    defaultWorker: config.data.defaultWorker,
    rescue: config.data.rescue, // a task the local AI couldn't do goes once to Claude or Gemini
    // the user's Chrome: found, connected, the tabs the team uses (browser.js)
    browser: { connected: browser.connected, found: browser.found().length > 0, tabs: browser.tabs.size, policy: browser.settings.policy, worker: browser.settings.worker },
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

// ---------- who is asking (access.js) ----------
//
// The HQ holds your API keys and can run commands, so a request is only
// served when it comes from this PC itself (127.0.0.1, to localhost), or with
// a valid key: a signed-in session, the access code, or an API key.

// A request a reverse proxy on this PC passed on (nginx, Caddy, Cloudflare
// Tunnel, tailscale serve) is from elsewhere, whatever its address says.
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'tailscale-user-login', 'x-forwarded-host'];
const proxied = (req) => PROXY_HEADERS.some((h) => req.headers[h]);

// The address of the device asking (the proxy's word for it, when a proxy on this PC passed it on).
function clientIp(req) {
  const ip = cleanIp(req.socket.remoteAddress);
  if (isLoopback(ip) && proxied(req)) {
    const fwd = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers['cf-connecting-ip'] || '').split(',')[0].trim();
    return cleanIp(fwd) || 'proxy';
  }
  return ip;
}

// A request from this PC itself (not another device, not through a proxy).
function fromThisPc(req) {
  return isLoopback(req.socket.remoteAddress) && !proxied(req);
}
function localRequest(req) {
  const hostName = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return fromThisPc(req) && ['localhost', '127.0.0.1', '::1'].includes(hostName);
}

function cookieOf(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}

// What the request carries: the access code, an API key, a session cookie.
// cookies: false for requests from other sites (the gateway's CORS).
function credentials(req, url, { cookies = true } = {}) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1] || '';
  const header = String(req.headers['x-access-token'] || '');
  const apiKey = String(req.headers['x-api-key'] || '');
  const query = url.searchParams.get('token') || '';
  const key = [apiKey, bearer, header, query].find((x) => x.startsWith('ahq_')) || '';
  const token = [header, query, bearer].find((x) => x && !x.startsWith('ahq_')) || (cookies ? cookieOf(req, TOKEN_COOKIE) : '');
  return { key, token, session: cookies ? cookieOf(req, SESSION_COOKIE) : '' };
}

// { kind: 'pc'|'owner'|'user'|'key', name, role, here, … } or null.
function whoIs(req, url, opts) {
  if (req.who !== undefined) return req.who;
  if (localRequest(req)) return (req.who = { kind: 'pc', id: 'pc', name: 'this PC', role: 'admin', here: true });
  const c = credentials(req, url, opts);
  const who = access.identify(c);
  if (who) {
    access.touch(who, { ip: clientIp(req), ua: req.headers['user-agent'] });
    return (req.who = { ...who, here: false });
  }
  // a wrong key or code counts as a failed sign-in (an old session cookie doesn't)
  if (c.key || c.token) access.failed(clientIp(req));
  return (req.who = null);
}

// May this request run commands on the server (the Terminal, the chat's
// terminal tool, Claude Code, the agents' programs, installing)? This PC
// may; an admin elsewhere only when that's switched on (on this PC).
function mayCommand(req) {
  const who = req.who;
  return Boolean(who && (who.here || (who.role === 'admin' && access.settings.remoteAdmin)));
}

// What only admins may change: the server itself, its keys and settings, backups.
function adminOnly(a, b, method) {
  if (['server', 'backup', 'quit', 'restart', 'console', 'connections'].includes(a)) return true;
  if (a === 'settings' && method !== 'GET') return true;
  if (a === 'coach' && method !== 'GET') return true;
  return false;
}

// null when the request may go on; else { status, error }.
function guard(req, url) {
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    try {
      if (new URL(origin).host !== req.headers.host) return { status: 403, error: 'Cross-origin request blocked' };
    } catch {
      return { status: 403, error: 'Bad origin' };
    }
  }
  // JSON, or raw bytes for file uploads. Both make browsers check with the
  // server before a cross-site request, which this server never allows.
  if (req.method !== 'GET' && req.method !== 'DELETE' && !/application\/(json|octet-stream)/.test(req.headers['content-type'] || '')) {
    return { status: 415, error: 'Content-Type must be application/json' };
  }
  const who = whoIs(req, url);
  if (!who) return { status: 401, error: 'auth.required' };
  const [a, b] = url.pathname.split('/').filter(Boolean).slice(1);
  if (a === 'me') return null; // (everyone may see and change their own account)
  if (who.role === 'api') return { status: 403, error: 'auth.apiOnly' };
  if (who.role === 'viewer' && req.method !== 'GET') return { status: 403, error: 'auth.readOnly' };
  if (rank(who.role) < rank('admin') && adminOnly(a, b, req.method)) return { status: 403, error: 'auth.adminOnly' };
  return null;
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
  '.webp': 'image/webp',
  '.bin': 'application/octet-stream',
};

function serveStatic(req, res, url) {
  let file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(url.pathname)));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Forbidden' });
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  fs.readFile(file, (err, body) => {
    if (err) return send(res, 404, { error: 'Not found' });
    // (the people of the 3D view are big and asked for by version: the browser keeps them)
    const keep = url.pathname.startsWith('/models/') && url.searchParams.has('v');
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': keep ? 'private, max-age=31536000, immutable' : 'no-cache' };
    // Opening the HQ link with ?token=… remembers it, so an iPad Home Screen
    // icon keeps working without the token in the address.
    if (ACCESS_TOKEN && url.searchParams.get('token') === ACCESS_TOKEN) {
      headers['Set-Cookie'] = `${TOKEN_COOKIE}=${encodeURIComponent(ACCESS_TOKEN)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict${req.socket.encrypted ? '; Secure' : ''}`;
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
  // who does it: the local AI or Claude ('' / 'auto': the agent's own choice)
  if (['local', 'claude', 'gemini'].includes(body.brain)) opts.brain = body.brain;
  if (body.browser === true) opts.browser = true;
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

// ---------- the user's Chrome and accounts (browser.js, accounts.js) ----------

// The studio's routes: what it has (anyone who may see settings), and the
// changes (only who may command: this PC, or an admin from elsewhere when
// allowed). The video and its cover, with ranges, for the screen's player.
async function studioRoute(req, res, parts, may) {
  const [, b, c, d] = parts;
  const method = req.method;
  if (!b && method === 'GET') {
    await studio.tools().catch(() => {});
    await studio.geminiMedia().catch(() => null);
    return send(res, 200, studio.view());
  }
  if (b === 'videos' && c && (d === 'video' || d === 'cover') && method === 'GET') {
    const file = studio.file(c, d);
    if (!file) return send(res, 404, { error: 'studio.noVideo' });
    return sendRanged(req, res, file, d === 'video' ? 'video/mp4' : 'image/jpeg');
  }
  if (!may) return send(res, 403, { error: 'term.onlyHere' });
  const body = method === 'GET' || method === 'DELETE' ? {} : await readJson(req);
  if (b === 'ffmpeg' && c === 'install' && method === 'POST') {
    studio.install();
    return send(res, 202, { started: true });
  }
  if (b === 'channels') {
    if (!c && method === 'POST') return send(res, 201, studio.addChannel(body));
    if (c && !d && method === 'PUT') return send(res, 200, studio.updateChannel(c, body));
    if (c && !d && method === 'DELETE') return send(res, 200, { deleted: studio.removeChannel(c) });
    if (c && d === 'make' && method === 'POST') return send(res, 202, studio.make(c, { topic: body.topic || '' }));
    // its topic list: set by the user, or found by its agent (a task)
    if (c && d === 'topics' && method === 'PUT') return send(res, 200, studio.setTopics(c, body.topics));
    if (c && d === 'find-topics' && method === 'POST') return send(res, 202, { taskId: studio.findTopics(c).id });
  }
  if (b === 'videos' && c) {
    if (!d && method === 'PUT') return send(res, 200, studio.edit(c, body));
    if (!d && method === 'DELETE') return send(res, 200, { deleted: studio.remove(c) });
    if (d === 'approve' && method === 'POST') return send(res, 200, studio.approve(c));
    if (d === 'reject' && method === 'POST') return send(res, 200, studio.reject(c));
    if (d === 'post' && method === 'POST') {
      const task = studio.post(c);
      return send(res, 202, { taskId: task.id });
    }
    if (d === 'posted' && method === 'POST') return send(res, 200, { text: studio.markPosted(c, String(body.url || '')) });
    if (d === 'remake' && method === 'POST') return send(res, 202, studio.remake(c));
    if (d === 'stats' && method === 'POST') {
      const task = studio.checkStats(c);
      return send(res, 202, { taskId: task.id });
    }
  }
  return send(res, 404, { error: 'Not found' });
}

// The autonomous team (autonomy.js): the questions, the brief, the
// permissions, the ventures and ideas, the team's questions and requests.
// Everyone who may read sees it; changes only from this PC (or an admin,
// when that's allowed), as they decide what the team may do on the
// owner's accounts and money.
async function autonomyRoute(req, res, parts, may) {
  const [, b, c] = parts;
  const method = req.method;
  const view = () => ({ ...autonomy.view(), here: may });
  if (!b && method === 'GET') return send(res, 200, view());
  if (!may) return send(res, 403, { error: 'term.onlyHere' });
  const body = method === 'GET' || method === 'DELETE' ? {} : await readJson(req);
  // the permissions, and the online AI's steps a day (the same setting as Accounts › Who does it)
  if (b === 'settings' && method === 'PUT') {
    if (body.perms) autonomy.setPerms(body.perms);
    const perDay = Number(body.perDay);
    if (Number.isFinite(perDay) && perDay > 0) config.update({ [autonomy.data.perms.brain === 'gemini' ? 'geminiWork' : 'claudeWork']: { perDay } });
    autonomy.tick(Date.now(), { force: true });
    return send(res, 200, view());
  }
  if (b === 'answers' && method === 'PUT') {
    autonomy.setAnswers(body.answers);
    return send(res, 200, view());
  }
  // Claude or Gemini asks the follow-up questions, then writes the brief
  if (b === 'followups' && method === 'POST') {
    if (body.answers) autonomy.setAnswers(body.answers);
    await autonomy.followups();
    return send(res, 200, view());
  }
  if (b === 'brief' && method === 'POST') {
    if (body.answers) autonomy.setAnswers(body.answers);
    await autonomy.finishBrief(Array.isArray(body.followups) ? body.followups : [], { ai: body.ai !== false });
    return send(res, 200, view());
  }
  if (b === 'brief' && method === 'PUT') {
    autonomy.setSummary(body.summary);
    return send(res, 200, view());
  }
  if (b === 'start' && method === 'POST') {
    autonomy.start();
    return send(res, 200, view());
  }
  if (b === 'stop' && method === 'POST') {
    autonomy.stop();
    return send(res, 200, view());
  }
  if (b === 'questions' && c && method === 'POST') {
    autonomy.answer(c, body.answer);
    return send(res, 200, view());
  }
  if (b === 'requests' && c && method === 'POST') {
    autonomy.settleRequest(c, body.allow === true);
    autonomy.tick(Date.now(), { force: true });
    return send(res, 200, view());
  }
  if (b === 'ventures' && c && method === 'POST') {
    autonomy.ventureAction(c, String(body.action || ''));
    autonomy.tick(Date.now(), { force: true });
    return send(res, 200, view());
  }
  if (b === 'ideas' && c && method === 'POST') {
    if (body.action === 'start') autonomy.startIdea(c);
    else if (body.action === 'drop') autonomy.dropIdea(c);
    else return send(res, 400, { error: 'auto.err.badAction' });
    return send(res, 200, view());
  }
  return send(res, 404, { error: 'Not found' });
}

// A file with HTTP ranges (the video player seeks with them).
function sendRanged(req, res, file, type) {
  const size = fs.statSync(file).size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  return fs.createReadStream(file).pipe(res);
}

// The Accounts page: what's set up is shown to anyone who may see the settings;
// everything that opens, signs in, reads pages or keys works only from this PC.
async function accountsRoute(req, res, parts, here) {
  const [a, b, c, d] = parts;
  const method = req.method;
  if (a === 'browser' && !b && method === 'GET') {
    // (the tabs show what's open in the user's accounts: only this PC sees them)
    const v = browser.view();
    return send(res, 200, { ...v, ...(here ? {} : { tabs: [], profile: '', detail: '' }), claude: runtime.claudeView(), gemini: runtime.geminiView(), defaultWorker: config.data.defaultWorker, teamCommands: config.data.teamCommands, anyFeature: config.data.anyFeature !== false, here });
  }
  if (a === 'accounts' && !b && method === 'GET') {
    if (here && browser.connected) await accounts.check().catch(() => {});
    return send(res, 200, { ...accounts.view(), here });
  }
  if (!here) return send(res, 403, { error: 'term.onlyHere' });
  if (a === 'browser') {
    if (b === 'start' && method === 'POST') {
      await browser.ensure();
      await accounts.check().catch(() => {});
      return send(res, 200, browser.view());
    }
    if (b === 'stop' && method === 'POST') {
      await browser.stop();
      return send(res, 200, browser.view());
    }
    if (b === 'front' && method === 'POST') {
      const body = await readJson(req);
      return send(res, 200, { ok: await browser.front(String(body.owner || '')) });
    }
    if (b === 'settings' && method === 'PUT') {
      const body = await readJson(req);
      const before = browser.settings;
      config.update({ browser: body });
      const after = browser.settings;
      // another browser, or another way to it: the next use connects anew
      if (browser.connected && ['mode', 'kind', 'path', 'address', 'visible'].some((k) => before[k] !== after[k])) await browser.stop();
      broadcast('settings', { settings: config.publicSettings() });
      return send(res, 200, browser.view());
    }
    if (b === 'tabs' && c && d === 'shot' && method === 'GET') {
      if (!browser.tabs.has(c)) return send(res, 404, { error: 'browser.err.noTab' });
      const shot = await browser.screenshot(c, { format: 'jpeg', quality: 60, front: false });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      return res.end(shot.data);
    }
    if (b === 'tabs' && c && !d && method === 'DELETE') return send(res, 200, { ok: await browser.release(c) });
  }
  if (a === 'accounts') {
    const body = method === 'POST' || method === 'PUT' ? await readJson(req, 64 * 1024) : {};
    if (b === 'check' && method === 'POST') {
      await accounts.check({ start: true });
      return send(res, 200, accounts.view());
    }
    if (b === 'sites' && !c && method === 'POST') return send(res, 200, accounts.addSite(body));
    if (b === 'sites' && c && !d && method === 'PUT') return send(res, 200, accounts.setSite(c, { allowed: typeof body.allowed === 'boolean' ? body.allowed : undefined, manual: typeof body.manual === 'boolean' ? body.manual : undefined }));
    if (b === 'sites' && c && !d && method === 'DELETE') return send(res, 200, { ok: accounts.removeSite(c) });
    if (b === 'sites' && c && d === 'connect' && method === 'POST') return send(res, 200, await accounts.connect(c));
    if (b === 'sites' && c && d === 'forget' && method === 'POST') return send(res, 200, await accounts.forget(c));
    if (b === 'keys' && c && !d && method === 'PUT') return send(res, 200, accounts.setKey(c, typeof body.key === 'string' ? body.key : '', { allowed: typeof body.allowed === 'boolean' ? body.allowed : undefined }));
    if (b === 'keys' && c && !d && method === 'DELETE') return send(res, 200, { ok: accounts.removeKey(c) });
    if (b === 'keys' && c && d === 'test' && method === 'POST') return send(res, 200, await accounts.test(c));
    if (b === 'apis' && !c && method === 'POST') return send(res, 200, accounts.addApi(body));
    if (b === 'apis' && c && !d && method === 'DELETE') return send(res, 200, { ok: accounts.removeApi(c) });
  }
  if (a === 'tools') {
    if (b === 'mcp' && method === 'GET') return send(res, 200, { tools: mcpTools() });
    if (b === 'call' && method === 'POST') return send(res, 200, await mcpCall(await readJson(req, 512 * 1024)));
  }
  return send(res, 404, { error: 'Not found' });
}

// Agent HQ's tools for Claude Code (hq-mcp.js): the user's Chrome and
// accounts in the chat's own tab, Local Web, documents, the team library,
// and the team itself.
const MCP_TOOLS = [...BROWSER_TOOLS, 'browser_screenshot', 'local_web_search', 'local_web_read', 'search_documents', 'read_document', 'library_search', 'library_read'];
function mcpTools() {
  const team = AGENTS.map((a) => a.id);
  return [
    ...toolSpecs(MCP_TOOLS).map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
    {
      name: 'team_task',
      description: `Give one of Agent HQ's agents a task: it runs in their queue (on the local AI, or on Claude or Gemini when you say so) and team_result gives its result. The agents: ${AGENTS.map((a) => `${a.id} (${agentView(a).name}, ${a.role})`).join(', ')}.`,
      inputSchema: {
        type: 'object',
        properties: {
          agent_id: { type: 'string', enum: team },
          task: { type: 'string', description: 'Clear, complete instructions' },
          brain: { type: 'string', enum: ['auto', 'local', 'claude', 'gemini'], description: "Who does it: the agent's own choice (auto), the local AI, Claude or Gemini" },
          browser: { type: 'boolean', description: "It's work in the user's browser and accounts" },
        },
        required: ['agent_id', 'task'],
      },
    },
    { name: 'team_tasks', description: 'What the team does now: each agent and what it works on, and the newest tasks with their state.', inputSchema: { type: 'object', properties: {} } },
    { name: 'team_result', description: "A task's result, or its state while it isn't done.", inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  ];
}

function teamText() {
  const name = (id) => agentView(getAgent(id) || { id }).name || id;
  const agents = AGENTS.map((a) => {
    const run = runtime.running.get(a.id);
    return `- ${name(a.id)} (${a.id}, ${a.role}): ${run ? `working on task ${run.task.id}: ${clip(run.task.prompt, 120)}` : runtime.live[a.id]?.status || 'idle'}`;
  });
  const recent = [...store.tasks.values()].sort((x, y) => y.createdAt - x.createdAt).slice(0, 12).map((t) => `- ${t.id} · ${name(t.agentId)}: ${t.status}${t.brain ? ` (${t.brain})` : ''} · ${clip(t.prompt, 100)}`);
  return `The team:\n${agents.join('\n')}\n\nThe newest tasks:\n${recent.join('\n') || '(none)'}`;
}

async function mcpCall({ tool, input, chat: chatId = '', turn = '' } = {}) {
  const name = String(tool || '');
  const args = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (name === 'team_task') {
    const agent = getAgent(String(args.agent_id || ''));
    const prompt = clip(args.task, 20_000);
    if (!agent || !prompt) return { content: `Give agent_id (one of ${AGENTS.map((a) => a.id).join(', ')}) and the task.`, isError: true };
    const t = runtime.addTask({ agentId: agent.id, prompt, ...(['local', 'claude', 'gemini'].includes(args.brain) ? { brain: args.brain } : {}), ...(args.browser === true ? { browser: true } : {}) });
    return { content: `Queued task ${t.id} for ${agentView(agent).name}. team_result gives its result when it's done.` };
  }
  if (name === 'team_tasks') return { content: teamText() };
  if (name === 'team_result') {
    const t = store.tasks.get(String(args.task_id || ''));
    if (!t) return { content: 'There is no such task.', isError: true };
    if (t.status === 'done') return { content: `Task ${t.id} (${agentView(getAgent(t.agentId) || {}).name}) is done:\n\n${t.result}` };
    return { content: `Task ${t.id}: ${t.status}${t.error ? ` (${t.error})` : ''}${t.question ? `; it waits for the user's answer to: ${t.question.text}` : ''}${t.status === 'running' && runtime.live[t.agentId] ? `; step ${runtime.live[t.agentId].step || 0}` : ''}` };
  }
  if (!MCP_TOOLS.includes(name)) return { content: `Unknown tool "${name}".`, isError: true };
  const chatTitle = chats.get(chatId)?.title || 'Claude Code';
  const owner = `chat:${chatId || 'claude-code'}`;
  // the user's yes or no in the chat (Claude Code's own question card)
  const approve = async (question, info = {}) => (await claudeCode.approve({ chatId, turnId: turn, toolName: `mcp__hq__${name}`, input: { ...info, question }, toolUseId: '' })).behavior === 'allow';
  if (name === 'browser_screenshot') {
    const shot = await browser.screenshot(owner, { label: `✳️ ${chatTitle}` });
    return { content: `What the chat's tab shows now: ${shot.title || shot.url} (${shot.width}×${shot.height}).`, image: { mime: shot.mime, base64: shot.data.toString('base64') } };
  }
  const ctx = { chrome: browser.session(owner, { label: `✳️ ${chatTitle}`, approve }), accounts, policy: browser.settings.policy, approve, localWeb, documents, library };
  const out = await runTool(name, args, ctx);
  return { content: out.content, isError: Boolean(out.is_error), ...(out.image ? { image: out.image } : {}) };
}

// The files the browser sent ahead (POST /api/files) for a task or a chat
// message: moved into its box, what it keeps [{ id, name, kind, size }].
const givenIds = (ids) => (Array.isArray(ids) ? ids.map(String).filter((x) => /^[\w-]{1,40}$/.test(x)).slice(0, MAX_GIVEN) : []);
async function takeGiven(ids, dir, box) {
  const wanted = givenIds(ids);
  return wanted.length ? moveUploads(STAGED_DIR, wanted, dir, box) : [];
}
// A task with files keeps them in a box of its own.
async function taskWithFiles(body) {
  const box = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const attached = await takeGiven(body.files, TASK_FILES_DIR, box);
  return attached.length ? { attached, box } : {};
}
// The boxes nothing uses any more (a task deleted or pruned, a chat removed)
// and the staged files nobody sent go, at the start and every hour.
async function tidyGiven() {
  await pruneBoxes(TASK_FILES_DIR, new Set([...store.tasks.values()].map((t) => t.box).filter(Boolean))).catch(() => {});
  await pruneBoxes(CHAT_FILES_DIR, new Set(chats.list().map((c) => c.id))).catch(() => {});
  await pruneStaged(STAGED_DIR).catch(() => {});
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
    res.fromThisPc = mayCommand(req);
    const who = req.who;
    res.device = { id: Math.random().toString(36).slice(2, 10), who: who.name, role: who.role, kind: who.kind, ip: clientIp(req), device: deviceName(req.headers['user-agent']), since: Date.now(), sessionId: who.sessionId || '', secure: Boolean(req.socket.encrypted) };
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (a === 'state' && method === 'GET') return send(res, 200, snapshot());
  // the user's Chrome and accounts (the Accounts page), and Agent HQ's tools for Claude Code
  if (a === 'browser' || a === 'accounts' || a === 'tools') {
    try {
      return await accountsRoute(req, res, parts, mayCommand(req));
    } catch (err) {
      if (err instanceof BrowserError || err instanceof AccountError) return send(res, 400, { error: err.key, detail: err.message });
      throw err;
    }
  }
  // the studio (the Money engine's videos)
  if (a === 'studio') {
    try {
      return await studioRoute(req, res, parts, mayCommand(req));
    } catch (err) {
      if (err instanceof StudioError || err instanceof MediaError) return send(res, 400, { error: err.key, detail: err.detail || '' });
      throw err;
    }
  }
  // the autonomous team (the Money engine's 🤖 tab)
  if (a === 'autonomy') {
    try {
      return await autonomyRoute(req, res, parts, mayCommand(req));
    } catch (err) {
      if (err instanceof AutonomyError) return send(res, 400, { error: err.key, detail: err.detail || '' });
      throw err;
    }
  }
  if (a === 'system' && method === 'GET') return send(res, 200, systemInfo(DATA_DIR));
  if (a === 'stats' && method === 'GET') return send(res, 200, stats());
  if (a === 'search' && method === 'GET') return send(res, 200, store.search(url.searchParams.get('q') || ''));

  if (a === 'connect' && method === 'GET') {
    const here = mayCommand(req);
    if (LOOPBACK) return send(res, 200, { lan: false, here });
    return send(res, 200, { lan: true, here, urls: lanUrls(PORT, ACCESS_TOKEN).map((u) => ({ ...u, qr: qrSvg(u.url) })) });
  }

  // Stopping Agent HQ (Settings › Stop Agent HQ), and starting it again open
  // to the devices on the Wi-Fi or only to this PC (the iPad window): only
  // from this PC. It starts again through the launcher, in the background.
  if (a === 'quit' && method === 'POST') {
    if (!mayCommand(req)) return send(res, 403, { error: 'term.onlyHere' });
    send(res, 200, { ok: true });
    broadcast('closing', { restart: false });
    setTimeout(shutdown, 300);
    return;
  }
  // The Agent HQ window (the console) that started it: "/background" there
  // keeps it running once the window is closed.
  if (a === 'console' && method === 'POST') {
    if (!mayCommand(req)) return send(res, 403, { error: 'term.onlyHere' });
    const body = await readJson(req);
    if (body.background === true) {
      ownerPid = 0;
      delete process.env.AGENT_HQ_OWNER_PID; // (not passed on when it starts again)
    }
    return send(res, 200, { owned: Boolean(ownerPid) });
  }
  if (a === 'restart' && method === 'POST') {
    if (rank(req.who.role) < rank('admin')) return send(res, 403, { error: 'auth.adminOnly' });
    const body = await readJson(req);
    if (typeof body.lan === 'boolean') {
      config.data.lan = body.lan;
      config.save();
    }
    try {
      restartSelf();
    } catch (err) {
      return send(res, 500, { error: err.message });
    }
    return send(res, 200, { ok: true });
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
    const task = runtime.addTask({ agentId: 'sage', prompt, team: true, priority, startAt, ...(await taskWithFiles(body)) });
    return send(res, 201, store.summary(task));
  }

  if (a === 'settings' && method === 'PUT') {
    const body = await readJson(req);
    const before = `${config.data.localUrl} ${host.teamModel()} ${config.data.localPreload} ${config.data.localAutoStart} ${config.data.localContext}`;
    config.update(body);
    if ('engineJobs' in body) runtime.applyEngineSettings();
    if ('coach' in body || 'coachClaudeKey' in body || 'coachGeminiKey' in body || 'offline' in body) {
      coach.changed();
      broadcast('coach', { view: coachView() });
    }
    // another local AI address or model, or the host's switches: it follows
    if (before !== `${config.data.localUrl} ${host.teamModel()} ${config.data.localPreload} ${config.data.localAutoStart} ${config.data.localContext}`) host.ensure();
    // Ollama's start settings (flash attention, the memory type of the text read, agents at once):
    // an Ollama Agent HQ started starts again with them, after the answers being written now
    if ('localFlash' in body || 'localKvCache' in body || 'localParallel' in body) host.applyEngineSettings().catch((err) => console.warn(`Ollama didn't start again with its new settings: ${err.message}`));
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
      accounts.load();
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
      const { report, parts } = runtime.startResearch({ question, depth, angles, priority: PRIORITIES[body.priority] !== undefined ? body.priority : 'normal', brain: taskOptions(body).brain || '' });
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
      // who does it: the agents' own choice, the local AI, Claude or Gemini (the next steps keep it)
      ...(taskOptions(body).brain ? { brain: taskOptions(body).brain } : {}),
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
      // (one model in memory on this PC: it waits for its turn, the others leave memory first)
      modelTurn(model, { base: benchBase, label: '⏱' })
        .then(async (release) => {
          try {
            return await benchModel(benchBase, model, { options: await runOptions(benchBase, model, config.loadSettings(model)) });
          } finally {
            release();
          }
        })
        .then((result) => {
          config.setBench(model, result);
          broadcast('local', { phase: 'bench', model, result });
        })
        // (its turn didn't come: the model couldn't be loaded in place of the one before)
        .catch((err) => broadcast('local', { phase: 'bench', model, result: { ok: false, error: String(err.detail || err.message || err).slice(0, 300) } }))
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
      if (rank(req.who.role) < rank('operator')) return send(res, 403, { error: 'auth.readOnly' });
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
      if (r.kind === 'file' && !mayCommand(req)) return send(res, 403, { error: 'term.onlyHere' });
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
    const here = mayCommand(req);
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
        // and Claude and Gemini themselves, with the chat's tools (the user's keys; models "claude:<id>", "gemini:<id>")
        const online = [];
        for (const p of ['claude', 'gemini']) {
          const key = Boolean(cloudChat.apiKey(p));
          const first = key ? await cloudChat.model(p, '').catch(() => '') : '';
          // (the models the key may use: Brain 1's list of them, asked once in ten minutes)
          const listed = key && !config.data.offline ? (await coach.models(p, undefined, { signal: AbortSignal.timeout(5000) }).catch(() => [])).slice(0, 10).map((m) => m.id) : [];
          const models = [...new Set([first, ...listed].filter(Boolean))].map((m) => `${p}:${m}`);
          online.push({ url: CLOUD, name: p === 'gemini' ? 'Gemini' : 'Claude', type: p, kind: 'cloud', running: key, models: models.length ? models : [`${p}:`], key });
        }
        // and Brain 1, on Claude or Gemini with the user's key (models as "claude:<id>", "gemini:<id>")
        const b1keys = chats.brain1.keys();
        const brain1 = [{ url: BRAIN1, name: 'Brain 1', type: 'brain1', kind: 'brain1', running: b1keys.claude || b1keys.gemini, models: await chats.brain1.choices().catch(() => []), keys: b1keys }];
        // and Brain 3, our own AI, once it is one
        const brain3 = own.isBrain3 ? [{ url: `http://127.0.0.1:${PORT}/own`, name: 'Our own AI · Brain 3', type: 'custom', kind: 'openai', running: true, models: [OWN_MODEL], own: true }] : [];
        return send(res, 200, {
          ais: [...probed.map((x) => ({ ...x, type: x.type || guessType(x.url, x.kind), main: x.url === main })), ...extra.map((r) => ({ url: localBase(r.url), name: r.name, type: r.type, kind: r.kind, running: true, models: r.models, found: true })), ...brain3, ...online, ...brain1, ...claude],
          teamModel: host.teamModel(),
        });
      }
      const chat = b ? chats.get(b) : null;
      if (!chat) return send(res, 404, { error: 'chat.err.notFound' });
      if (!c && method === 'GET') return send(res, 200, chat);
      if (!c && method === 'PUT') return send(res, 200, chats.update(b, await settings()));
      if (!c && method === 'DELETE') return send(res, 200, { deleted: chats.remove(b) });
      if (c === 'send' && method === 'POST') {
        const body = await readJson(req);
        chats.check(b, { text: body.text, files: givenIds(body.files).length });
        const files = await takeGiven(body.files, CHAT_FILES_DIR, b);
        return send(res, 202, chats.send(b, { text: body.text, files, fromThisPc: here }));
      }
      // a file sent in the chat, for the viewer
      if (c === 'files' && d && method === 'GET') {
        const file = await readUpload(CHAT_FILES_DIR, b, d);
        if (!file) return send(res, 404, { error: 'File not found' });
        // ?raw=1: a picture as itself (the chat's pictures are <img> tags)
        const pic = url.searchParams.get('raw') === '1' && /^data:(image\/(?:png|jpeg|webp|gif));base64,(.*)$/s.exec(file.dataUrl || '');
        if (pic) {
          const data = Buffer.from(pic[2], 'base64');
          res.writeHead(200, { 'Content-Type': pic[1], 'Content-Length': data.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
          return res.end(data);
        }
        return send(res, 200, file);
      }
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
    const here = mayCommand(req);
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
      // while the team works it's kept for later: it starts once the team has been idle a while (own/index.js: teach)
      const started = own.teach(Number(body.minutes) || 5);
      return send(res, 202, { started: started === true, queued: started === 'queued', view: own.view() });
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
      if (!mayCommand(req)) return send(res, 403, { error: 'term.onlyHere' });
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
    // a Claude or Gemini key for the team's work and the studio, saved when it
    // works (its models can be listed), without changing what Brain 1 is on
    if (b === 'key' && method === 'POST') {
      const body = await readJson(req);
      if (!COACH_PROVIDERS.includes(body.provider)) return send(res, 400, { error: 'coach.off' });
      const key = String(body.key || '').trim().slice(0, 400);
      if (!key) return send(res, 400, { error: 'coach.noKey' });
      try {
        const models = await coach.models(body.provider, key, { fresh: true });
        if (!models.length) throw new CoachError('coach.noModels');
        config.update({ [keyName(body.provider)]: key });
        coach.changed();
        broadcast('coach', { view: coachView() });
        broadcast('snapshot', snapshot());
        return send(res, 200, { ok: true, models: models.length });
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
      if (typeof body.effort === 'string') patch.effort = body.effort;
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
      const task = runtime.addTask({ agentId: agent.id, prompt, ...taskOptions(body), ...(await taskWithFiles(body)) });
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
      if (!mayCommand(req)) return send(res, 403, { error: 'term.onlyHere' });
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

  // A file for a task or a chat message, sent before the task or the message
  // exists: it waits in the staging box until that takes it (uploads.js).
  if (a === 'files' && !b && method === 'POST') {
    const name = url.searchParams.get('name') || 'file';
    if (Number(req.headers['content-length']) > MAX_FILE_BYTES) {
      res.setHeader('Connection', 'close');
      return send(res, 413, { error: `${name} is too big (max ${MAX_FILE_BYTES / 1024 / 1024} MB).` });
    }
    try {
      return send(res, 201, await saveUpload(STAGED_DIR, STAGED_BOX, name, await readBody(req, MAX_FILE_BYTES), { staged: true }));
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  }
  if (a === 'files' && b && !c && method === 'DELETE') return send(res, 200, { deleted: await deleteUpload(STAGED_DIR, STAGED_BOX, b) });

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
    // a file given with the task (or with the task it grew out of), for the viewer
    if (c === 'given' && d && method === 'GET') {
      for (const box of runtime.givenBoxes(task)) {
        const file = await readUpload(TASK_FILES_DIR, box, d);
        if (file) return send(res, 200, file);
      }
      return send(res, 404, { error: 'File not found' });
    }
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

// ---------- signing in (/auth), the account (/api/me), the server (/api/server) ----------

function setCookie(res, req, name, value, maxAge) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (req.socket.encrypted) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
}

const accessFail = (res, err) => {
  if (err instanceof AccessError || err instanceof PoolError) return send(res, err.status, { error: err.message, vars: err.vars, ...(err.vars?.detail ? { detail: err.vars.detail } : {}) });
  throw err;
};

// What a signed-in page needs to know about itself.
function meView(req) {
  const who = req.who;
  const user = who?.kind === 'user' ? access.userList().find((u) => u.id === who.id) : null;
  return {
    signedIn: Boolean(who),
    who: who ? { kind: who.kind, name: who.name, role: who.role } : null,
    here: Boolean(who?.here),
    mayCommand: mayCommand(req),
    twoStep: Boolean(user?.twoStep),
    secure: Boolean(req.socket.encrypted),
    remote: !LOOPBACK || httpsRunning(),
    version: APP_VERSION,
  };
}

async function auth(req, res, url) {
  const route = url.pathname.replace(/^\/auth\/?/, '');
  if (route === 'me' && req.method === 'GET') {
    whoIs(req, url);
    return send(res, 200, { ...meView(req), accounts: access.users.length > 0 });
  }
  // the certificate authority of this server's HTTPS (public: devices install it to trust the server)
  if (route === 'ca' && req.method === 'GET') {
    if (access.settings.https.cert !== 'self') return send(res, 404, { error: 'tls.notSelf' });
    return sendFile(res, 'agent-hq-ca.crt', 'application/x-x509-ca-cert', Buffer.from(tls.caCert()));
  }
  // an invite link opened: what it offers (the sign-in page asks for a name and a password then)
  if (route === 'invite' && req.method === 'GET') {
    if (!access.ipAllowed(clientIp(req))) return send(res, 403, { error: 'access.notAllowed' });
    try {
      return send(res, 200, access.peekInvite(url.searchParams.get('code') || '', clientIp(req)));
    } catch (err) {
      return accessFail(res, err);
    }
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const blocked = guardOrigin(req);
  if (blocked) return send(res, 403, { error: blocked });
  if (!access.ipAllowed(clientIp(req))) return send(res, 403, { error: 'access.notAllowed' });
  if (route === 'login') {
    const body = await readJson(req);
    try {
      const got = access.login({ name: body.name, password: body.password, code: body.code, remember: body.remember !== false, ip: clientIp(req), ua: req.headers['user-agent'] });
      // the `agent` command signs in for a key of its own (revoked from the Server page)
      if (typeof body.cli === 'string' && body.cli) {
        access.logout(got.session.split('.')[0]);
        const userId = got.who.kind === 'user' ? got.who.id : '';
        const key = access.createKey({ name: `agent command · ${body.cli.slice(0, 40)}`, role: got.who.role, userId }, got.who);
        return send(res, 200, { who: got.who, key: key.key, keyId: key.id });
      }
      setCookie(res, req, SESSION_COOKIE, got.session, got.maxAge || undefined);
      return send(res, 200, { who: got.who });
    } catch (err) {
      return accessFail(res, err);
    }
  }
  // …and the account made from it, signed in at once
  if (route === 'invite') {
    const body = await readJson(req);
    try {
      const got = access.acceptInvite({ code: body.code, name: body.name, password: body.password, remember: body.remember !== false, ip: clientIp(req), ua: req.headers['user-agent'] });
      setCookie(res, req, SESSION_COOKIE, got.session, got.maxAge || undefined);
      return send(res, 200, { who: got.who });
    } catch (err) {
      return accessFail(res, err);
    }
  }
  if (route === 'logout') {
    whoIs(req, url);
    const body = await readJson(req).catch(() => ({}));
    if (req.who?.sessionId) access.logout(req.who.sessionId);
    // (the agent command signing out: its key stops working)
    if (req.who?.kind === 'key' && body?.revoke) access.revokeKey(req.who.keyId, req.who.name);
    if (req.who && !req.who.here) access.audit({ event: 'logout', who: req.who.name, ip: clientIp(req) });
    setCookie(res, req, SESSION_COOKIE, '', 0);
    setCookie(res, req, TOKEN_COOKIE, '', 0);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

function guardOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return null;
  try {
    return new URL(origin).host === req.headers.host ? null : 'Cross-origin request blocked';
  } catch {
    return 'Bad origin';
  }
}

// /api/me: one's own account (a name and password: people, not the access code).
async function meApi(req, res, parts) {
  const [, b, c] = parts;
  const who = req.who;
  const method = req.method;
  if (!b && method === 'GET') return send(res, 200, meView(req));
  if (who.kind !== 'user') return send(res, 409, { error: 'access.noAccount' });
  try {
    if (b === 'password' && method === 'POST') {
      const body = await readJson(req);
      const user = access.user(who.id);
      if (!checkPassword(body.old, user)) {
        access.failed(clientIp(req), who.name);
        return send(res, 401, { error: 'access.wrong' });
      }
      access.updateUser(who.id, { password: body.password, keepSession: who.sessionId || '' }, who.name);
      return send(res, 200, { ok: true });
    }
    if (b === 'two-step' && c === 'start' && method === 'POST') {
      const got = access.startTwoStep(who.id);
      return send(res, 200, { ...got, qr: qrSvg(got.uri) });
    }
    if (b === 'two-step' && c === 'confirm' && method === 'POST') return send(res, 200, { ok: access.confirmTwoStep(who.id, (await readJson(req)).code) });
    if (b === 'two-step' && c === 'off' && method === 'POST') {
      if (!checkPassword((await readJson(req)).password, access.user(who.id))) return send(res, 401, { error: 'access.wrong' });
      access.updateUser(who.id, { twoStep: false }, who.name);
      return send(res, 200, { ok: true });
    }
    if (b === 'sessions' && method === 'GET') return send(res, 200, access.sessionList().filter((x) => x.who === who.name));
  } catch (err) {
    return accessFail(res, err);
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- HTTPS: a second port, with this server's own certificate ----------

let httpsServer = null;
let httpsState = { running: false, port: 0, error: '', detail: '', info: null };
const httpsRunning = () => httpsState.running;

async function startHttps() {
  const h = access.settings.https;
  if (httpsServer) {
    await new Promise((r) => httpsServer.close(() => r()));
    httpsServer = null;
  }
  httpsState = { running: false, port: h.port, error: '', detail: '', info: null };
  if (!h.on) return httpsState;
  let material;
  try {
    const ts = await tailscale().catch(() => null);
    material = tls.material(h, { dns: ts?.name ? [ts.name] : [], ips: ts?.ips || [] });
  } catch (err) {
    httpsState = { ...httpsState, error: err instanceof TlsError ? err.message : 'tls.failed', detail: err.vars?.detail || err.message };
    return httpsState;
  }
  const { key, cert, ...info } = material;
  return new Promise((resolve) => {
    const srv = https.createServer({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => handle(req, res));
    srv.on('error', (err) => {
      httpsState = { ...httpsState, running: false, error: err.code === 'EADDRINUSE' ? 'tls.portBusy' : 'tls.failed', detail: err.message };
      console.warn(`HTTPS: ${err.message}`);
      resolve(httpsState);
    });
    srv.listen(h.port, '0.0.0.0', () => {
      httpsServer = srv;
      httpsState = { running: true, port: h.port, error: '', detail: '', info: { ...info, ca: undefined } };
      console.log(`🔒 HTTPS for other devices: https://<this server>:${h.port}/ (certificate ${info.fingerprint.slice(0, 23)}…)`);
      resolve(httpsState);
    });
  });
}
// once a day: a certificate about to run out, or a new address, gets a new certificate
setInterval(async () => {
  if (!httpsServer) return;
  try {
    const ts = await tailscale().catch(() => null);
    const m = tls.material(access.settings.https, { dns: ts?.name ? [ts.name] : [], ips: ts?.ips || [] });
    if (m.fresh || m.fingerprint !== httpsState.info?.fingerprint) {
      httpsServer.setSecureContext({ key: m.key, cert: m.cert, minVersion: 'TLSv1.2' });
      const { key, cert, ca, ...info } = m;
      httpsState.info = info;
    }
  } catch (err) {
    console.warn(`HTTPS certificate: ${err.message}`);
  }
}, 6 * 3600_000).unref();

// Every address this server answers on, for the Server page and the QR codes.
async function reachableAt() {
  const ts = await tailscale().catch(() => ({ installed: false, running: false, name: '', ips: [] }));
  const list = addresses();
  const urls = [];
  const add = (hostName, kind) => {
    const h = hostName.includes(':') ? `[${hostName}]` : hostName;
    if (!LOOPBACK) urls.push({ kind, scheme: 'http', url: `http://${h}:${PORT}/` });
    if (httpsState.running) urls.push({ kind, scheme: 'https', url: `https://${h}:${httpsState.port}/` });
  };
  if (ts.name) add(ts.name, 'tailscale');
  for (const a of list) if (a.kind !== 'virtual') add(a.address, a.kind);
  return { addresses: list, tailscale: ts, urls, hostname: os.hostname() };
}

async function serverOverview() {
  return {
    version: APP_VERSION,
    settings: access.settings,
    presets: PRESETS,
    roles: ROLES,
    listen: { http: { host: HOST, port: PORT, lan: !LOOPBACK, lanSaved: Boolean(config.data.lan) }, https: httpsState },
    reach: await reachableAt(),
    counts: { users: access.users.length, keys: access.keys.length, sessions: access.sessionList().length, devices: devices().length, lockouts: access.lockouts().length, alerts: alerts.active().length, invites: access.inviteList().length },
    service: await serviceStatus({ root: ROOT, dataDir: DATA_DIR, port: PORT }).then(({ text, ...rest }) => rest).catch(() => null),
    accessCode: ACCESS_TOKEN ? `${ACCESS_TOKEN.slice(0, 3)}…` : '',
  };
}

// The check-up's snapshot of how this server is set up (checkup.js reads it).
async function securityCheckup() {
  const day = Date.now() - 86400_000;
  const failures24h = access.auditTail({ limit: 5000, q: 'login-failed' }).filter((e) => e.at >= day).length;
  const pv = pool.view();
  const service = await serviceStatus({ root: ROOT, dataDir: DATA_DIR, port: PORT }).catch(() => null);
  return checkup({
    lan: !LOOPBACK,
    port: PORT,
    https: { on: access.settings.https.on, running: Boolean(httpsState.running), only: access.settings.https.only, port: httpsState.port || access.settings.https.port },
    allow: access.settings.allow,
    remoteAdmin: access.settings.remoteAdmin,
    metricsPublic: access.settings.metricsPublic,
    notifyLogins: access.settings.notifyLogins,
    notifyUrl: Boolean(config.data.notifyUrl),
    users: access.userList(),
    keys: access.keyList(),
    gateway: access.settings.gateway,
    failures24h,
    lockouts: access.lockouts().length,
    pool: { on: pv.on, helpers: pv.workers.filter((w) => w.kind === 'agent-hq').length },
    invites: access.inviteList(),
    service: service ? { installed: Boolean(service.installed) } : null,
  });
}

const LOGS = { app: () => path.join(DATA_DIR, 'agent-hq.log'), ollama: () => path.join(DATA_DIR, 'ollama.log'), audit: () => path.join(DATA_DIR, 'audit.jsonl') };

// /api/server: the Server page (admins only: guard()).
async function serverApi(req, res, url, parts) {
  const [, b, c, d, e] = parts;
  const method = req.method;
  const who = req.who;
  const by = who.name;
  try {
    if (!b && method === 'GET') return send(res, 200, { ...(await serverOverview()), you: { ip: clientIp(req), name: who.name, kind: who.kind, here: who.here, mayCommand: mayCommand(req), sessionId: who.sessionId || '' } });
    if (b === 'metrics' && method === 'GET') return send(res, 200, monitor.view(url.searchParams.get('range') === '24h' ? '24h' : '1h'));
    if (b === 'settings' && method === 'PUT') {
      const body = await readJson(req);
      const before = JSON.stringify(access.settings.https);
      if (Array.isArray(body.allow) && !who.here && !access.wouldAllow(body.allow.filter((e) => typeof e === 'string'), clientIp(req))) {
        return send(res, 409, { error: 'access.wouldLockOut', vars: { ip: clientIp(req) } });
      }
      access.setSettings(body, { here: who.here });
      access.audit({ event: 'settings', who: by, ip: clientIp(req), detail: Object.keys(body).join(', ') });
      if (JSON.stringify(access.settings.https) !== before) await startHttps();
      return send(res, 200, await serverOverview());
    }
    // open to the network (or only to this PC): Agent HQ starts again
    if (b === 'open' && method === 'POST') {
      const body = await readJson(req);
      config.data.lan = Boolean(body.lan);
      config.save();
      access.audit({ event: 'open', who: by, ip: clientIp(req), detail: body.lan ? 'network' : 'this PC only' });
      send(res, 200, { ok: true, restarting: true });
      restartSelf();
      return;
    }
    if (b === 'restart' && method === 'POST') {
      access.audit({ event: 'restart', who: by, ip: clientIp(req) });
      send(res, 200, { ok: true });
      restartSelf();
      return;
    }
    if (b === 'users') {
      if (!c && method === 'GET') return send(res, 200, access.userList());
      if (!c && method === 'POST') return send(res, 201, access.addUser(await readJson(req), by));
      if (c && method === 'PATCH') {
        const out = access.updateUser(c, await readJson(req), by);
        for (const r of clients) if (r.device && !access.sessions.some((s) => s.id === r.device.sessionId) && r.device.kind === 'user') r.end();
        return send(res, 200, out);
      }
      if (c && method === 'DELETE') {
        access.removeUser(c, by);
        for (const r of clients) if (r.device?.kind === 'user' && !access.sessions.some((s) => s.id === r.device.sessionId)) r.end();
        return send(res, 200, { ok: true });
      }
    }
    // the security check-up, and its one-click fixes
    if (b === 'checkup') {
      if (!c && method === 'GET') return send(res, 200, await securityCheckup());
      if (c === 'fix' && method === 'POST') {
        const { id } = await readJson(req);
        if (!FIXES.includes(id)) return send(res, 400, { error: 'checkup.badFix' });
        const patch = {
          'https-on': { https: { on: true } },
          'https-only': { https: { only: true } },
          'allow-lan': { allow: [...PRESETS.lan, ...PRESETS.tailscale] },
          'remote-admin-off': { remoteAdmin: false },
          'metrics-private': { metricsPublic: false },
          'notify-logins': { notifyLogins: true },
          'cors-off': { gateway: { cors: false } },
        }[id];
        if (patch.allow && !who.here && !access.wouldAllow(patch.allow, clientIp(req))) return send(res, 409, { error: 'access.wouldLockOut', vars: { ip: clientIp(req) } });
        if (id === 'https-only' && !httpsState.running) return send(res, 409, { error: 'checkup.httpsFirst' });
        const before = JSON.stringify(access.settings.https);
        // (switching commands from elsewhere off is always allowed; on, only on this PC)
        access.setSettings(patch, { here: who.here || id === 'remote-admin-off' });
        access.audit({ event: 'checkup-fix', who: by, ip: clientIp(req), detail: id });
        if (JSON.stringify(access.settings.https) !== before) await startHttps();
        return send(res, 200, await securityCheckup());
      }
    }
    // alerts: the list, and their limits
    if (b === 'alerts') {
      if (!c && method === 'GET') return send(res, 200, alerts.view());
      if (!c && method === 'PUT') {
        const out = alerts.setSettings(await readJson(req));
        access.audit({ event: 'alerts', who: by, ip: clientIp(req), detail: JSON.stringify(out.settings) });
        return send(res, 200, out);
      }
      if (c && method === 'DELETE') return send(res, 200, { removed: alerts.dismiss(c) });
    }
    // invite links: a person makes their own account, with the role chosen here
    if (b === 'invites') {
      if (!c && method === 'GET') return send(res, 200, access.inviteList());
      if (!c && method === 'POST') {
        const inv = access.createInvite(await readJson(req), by);
        const links = (await reachableAt()).urls.map((u) => `${u.url.replace(/\/+$/, '')}/login.html?invite=${inv.code}`);
        return send(res, 201, { ...inv, links });
      }
      if (c && method === 'DELETE') return send(res, 200, { ok: access.revokeInvite(c, by) });
    }
    if (b === 'keys') {
      if (!c && method === 'GET') return send(res, 200, access.keyList());
      if (!c && method === 'POST') return send(res, 201, access.createKey(await readJson(req), who));
      if (c && method === 'DELETE') return send(res, 200, { ok: access.revokeKey(c, by) });
    }
    if (b === 'sessions') {
      if (!c && method === 'GET') return send(res, 200, access.sessionList().map((x) => ({ ...x, current: x.id === who.sessionId })));
      if (c && method === 'DELETE') {
        const ended = c === 'others' ? access.sessions.filter((x) => x.id !== who.sessionId).map((x) => x.id) : [c];
        for (const id of ended) access.logout(id);
        for (const r of clients) if (r.device?.sessionId && ended.includes(r.device.sessionId)) r.end();
        access.audit({ event: 'sessions-ended', who: by, ip: clientIp(req), detail: String(ended.length) });
        return send(res, 200, { ended: ended.length });
      }
    }
    if (b === 'devices') {
      if (!c && method === 'GET') return send(res, 200, devices());
      if (c && method === 'DELETE') {
        let n = 0;
        for (const r of clients) {
          if (r.device?.id !== c) continue;
          if (r.device.sessionId) access.logout(r.device.sessionId);
          r.end();
          n++;
        }
        access.audit({ event: 'device-signed-out', who: by, ip: clientIp(req), detail: c });
        return send(res, 200, { ended: n });
      }
    }
    if (b === 'lockouts') {
      if (!c && method === 'GET') return send(res, 200, access.lockouts());
      if (c && method === 'DELETE') {
        access.unlock(c);
        return send(res, 200, { ok: true });
      }
    }
    if (b === 'audit' && method === 'GET') return send(res, 200, access.auditTail({ limit: Math.min(1000, Number(url.searchParams.get('limit')) || 200), q: url.searchParams.get('q') || '' }));
    if (b === 'logs' && method === 'GET') {
      const which = LOGS[url.searchParams.get('file')] ? url.searchParams.get('file') : 'app';
      const lines = Math.min(5000, Number(url.searchParams.get('lines')) || 300);
      if (which === 'app' && !(fs.statSync(LOGS.app(), { throwIfNoEntry: false })?.mtimeMs >= STARTED_AT)) {
        return send(res, 200, { file: which, lines: ownLines.slice(-lines), size: 0, at: Date.now(), memory: true });
      }
      return send(res, 200, { file: which, ...tailFile(LOGS[which](), lines) });
    }
    if (b === 'gateway' && method === 'GET') return send(res, 200, gateway.view());
    // ⚡ Power: this PC as the mother, and this PC lending its power
    if (b === 'pool') {
      if (!c && method === 'GET') {
        const v = pool.view();
        const urls = await joinUrls();
        // (what each PC is doing right now: the agents' steps on this PC come from providers.js)
        const busyHere = placeActivity().local || [];
        return send(res, 200, { ...v, local: { ...v.local, name: os.hostname(), slots: runtime.localSettings().parallel, hw: await poolHardware(), model: host.teamModel(), models: host.state.models || [], ready: host.state.phase === 'ready', kind: host.state.kind || '', running: busyHere }, lend: lender.view(), open: urls.length > 0, secure: urls.some((u) => u.startsWith('https:')), notifyReady: Boolean(config.data.notifyUrl) });
      }
      if (!c && method === 'PUT') {
        const body = await readJson(req);
        const v = pool.settings({ on: body.on, mode: body.mode, notify: body.notify });
        access.audit({ event: 'pool', who: by, ip: clientIp(req), detail: `on: ${v.on}, mode: ${v.mode}, notify: ${v.notify}` });
        return send(res, 200, v);
      }
      // the speed test: one short answer on every PC, timed (the team's model unless one is named)
      if (c === 'measure' && method === 'POST') {
        const body = await readJson(req);
        const model = String(body.model || host.teamModel() || '').trim();
        const local = host.state.kind === 'ollama' && host.state.phase === 'ready'
          ? (b2, signal) => fetch(`${host.url.replace(/\/+$/, '')}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b2), signal })
          : null;
        return send(res, 200, await pool.measure(model, { local, by }));
      }
      if (c === 'workers' && d && e === 'wake' && method === 'POST') {
        const out = await pool.wake(d);
        access.audit({ event: 'pool-wake', who: by, ip: clientIp(req), detail: d });
        return send(res, 200, out);
      }
      if (c === 'key' && method === 'POST') {
        const got = pool.makeKey({ urls: await joinUrls(), fingerprint: caFingerprint() });
        access.audit({ event: 'pool-key', who: by, ip: clientIp(req) });
        return send(res, 200, got);
      }
      if (c === 'workers' && d && method === 'PATCH') return send(res, 200, { ok: pool.updateWorker(d, await readJson(req)) });
      if (c === 'workers' && d && method === 'DELETE') return send(res, 200, { ok: pool.removeWorker(d, by) });
      if (c === 'ollamas' && !d && method === 'POST') {
        const body = await readJson(req);
        const o = await pool.addOllama({ url: String(body.url || ''), name: String(body.name || ''), slots: body.slots });
        access.audit({ event: 'pool-ollama', who: by, ip: clientIp(req), detail: o.url });
        return send(res, 201, o);
      }
    }
    if (b === 'lend') {
      if (!c && method === 'GET') return send(res, 200, lender.view());
      if (!c && method === 'POST') {
        const body = await readJson(req);
        const input = typeof body.key === 'string' && body.key.trim() ? body.key : { url: String(body.url || ''), code: String(body.code || ''), fingerprint: String(body.fingerprint || '') };
        const out = await lender.join(input, { name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 40) : os.hostname(), slots: body.slots, allowPull: body.allowPull !== false });
        access.audit({ event: 'lend-join', who: by, ip: clientIp(req), detail: out.url });
        return send(res, 200, out);
      }
      if (!c && method === 'PATCH') return send(res, 200, lender.update(await readJson(req)));
      if (!c && method === 'DELETE') {
        await lender.leave();
        access.audit({ event: 'lend-leave', who: by, ip: clientIp(req) });
        return send(res, 200, { ok: true });
      }
    }
    if (b === 'qr' && method === 'GET') return send(res, 200, { svg: qrSvg(String(url.searchParams.get('text') || '').slice(0, 600)) });
    if (b === 'tls') {
      if (!c && method === 'GET') return send(res, 200, httpsState);
      if (c === 'ca' && method === 'GET') return sendFile(res, 'agent-hq-ca.crt', 'application/x-x509-ca-cert', Buffer.from(tls.caCert()));
      if (c === 'renew' && method === 'POST') {
        fs.rmSync(path.join(DATA_DIR, 'tls', 'server-cert.pem'), { force: true });
        return send(res, 200, await startHttps());
      }
    }
    if (b === 'service') {
      const opts = { root: ROOT, dataDir: DATA_DIR, port: PORT };
      if (!c && method === 'GET') return send(res, 200, await serviceStatus(opts));
      if (!mayCommand(req)) return send(res, 403, { error: 'srv.svc.onlyHere' });
      if (c === 'install' && method === 'POST') {
        const out = await installService(opts, { start: false });
        access.audit({ event: 'service-installed', who: by, ip: clientIp(req), detail: out.ok ? 'ok' : 'failed' });
        return send(res, 200, out);
      }
      if (c === 'remove' && method === 'POST') {
        const out = await removeService(opts);
        access.audit({ event: 'service-removed', who: by, ip: clientIp(req) });
        return send(res, 200, out);
      }
    }
  } catch (err) {
    return accessFail(res, err);
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- every request ----------

const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' };
// (the sign-in page and what it needs, without signing in)
const OPEN_FILES = /^\/(login\.html|style\.css|favicon\.ico|manifest\.webmanifest|icons\/.*|fonts\/.*|locales\/[a-z]{2}\.json|js\/(i18n|login)\.js)$/;

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const secure = Boolean(req.socket.encrypted);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    // a health check for monitors and load balancers (says nothing private)
    if (url.pathname === '/healthz') return send(res, 200, { ok: true, version: APP_VERSION, uptime: Math.round(process.uptime()), localAi: host.state.phase });
    const ip = clientIp(req);
    const local = localRequest(req);
    if (!local && !access.ipAllowed(ip)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Agent HQ: this address may not connect (Server › Security › Allowed addresses).');
    }
    if (!local && access.locked(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '900' });
      return res.end(JSON.stringify({ error: 'access.locked', vars: { minutes: Math.ceil((access.locked(ip) - Date.now()) / 60_000) } }));
    }
    // "other devices only over HTTPS": plain HTTP from elsewhere goes to the HTTPS port
    if (!secure && !local && !fromThisPc(req) && access.settings.https.only && httpsState.running) {
      const hostName = (req.headers.host || 'localhost').replace(/:\d+$/, '');
      res.writeHead(308, { Location: `https://${hostName}:${httpsState.port}${req.url}` });
      return res.end();
    }
    if (url.pathname.startsWith('/auth/')) return await auth(req, res, url);
    // the PCs that lend this one their power
    if (url.pathname.startsWith('/pool/')) return await poolRoute(req, res, url, ip);
    // the model gateway (OpenAI's and Ollama's ways)
    if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/ollama/')) {
      const sameSite = !req.headers.origin || !guardOrigin(req);
      return await gateway.handle(req, res, url, whoIs(req, url, { cookies: sameSite }));
    }
    // for a monitoring system (Prometheus): with a key that may see, or open when that's on
    if (url.pathname === '/metrics' && req.method === 'GET') {
      const who = whoIs(req, url);
      if (!access.settings.metricsPublic && (!who || rank(who.role) < rank('viewer'))) return send(res, 401, { error: 'auth.required' });
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(monitor.prometheus(prometheusExtra()));
    }
    if (url.pathname.startsWith('/api/')) {
      const blocked = guard(req, url);
      if (blocked) return send(res, blocked.status, { error: blocked.error });
      const parts = url.pathname.split('/').filter(Boolean).slice(1).map((p) => decodeURIComponent(p));
      // remote changes go into the audit log
      if (req.method !== 'GET' && (!req.who.here || parts[0] === 'server')) {
        res.on('finish', () => access.audit({ event: 'api', who: req.who.name, role: req.who.role, ip, method: req.method, path: url.pathname.slice(0, 200), status: res.statusCode }));
      }
      if (parts[0] === 'me') return await meApi(req, res, parts);
      if (parts[0] === 'server') return await serverApi(req, res, url, parts);
      return await api(req, res, url);
    }
    // Brain 3, our own AI, as a local AI that answers the OpenAI way (own/serve.js)
    if (url.pathname.startsWith('/own/v1/')) {
      const blocked = guard(req, url);
      if (blocked) return send(res, blocked.status, { error: { message: blocked.error, type: 'forbidden' } });
      return await serveOwn(req, res, url, { own, readJson });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    // other devices sign in first (the iPad link's ?token=… signs in by itself)
    if (!local && !OPEN_FILES.test(url.pathname)) {
      const who = whoIs(req, url);
      if (!who && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(302, { Location: `/login.html${url.search ? `?next=${encodeURIComponent(url.pathname + url.search)}` : ''}` });
        return res.end();
      }
    }
    serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) send(res, 400, { error: err.message });
  }
}

// What Agent HQ adds to /metrics: the team's tasks, the local AI, the gateway.
function prometheusExtra() {
  const tasks = [...store.tasks.values()];
  const byStatus = {};
  for (const t of tasks) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
  const gv = gateway.view();
  return {
    tasks: { help: 'Tasks by status.', values: Object.entries(byStatus).map(([st, n]) => [`status="${st}"`, n]) },
    local_ai_up: { help: 'The local AI is ready.', values: [['', host.state.phase === 'ready' ? 1 : 0]] },
    models_loaded: { help: 'Models in memory.', values: [['', (host.state.loaded || []).length]] },
    clients_connected: { help: 'Pages open right now.', values: [['', devices().length]] },
    gateway_active: { help: 'Gateway answers being written now.', values: [['', gv.active]] },
    gateway_waiting: { help: 'Gateway requests waiting in line.', values: [['', gv.waiting]] },
    gateway_requests_total: { help: 'Gateway requests since Agent HQ started.', type: 'counter', values: [['', gv.served]] },
    gateway_tokens_today: { help: 'Tokens through the gateway today, per key.', values: gv.keys.map((k) => [`key="${String(k.name).replace(/["\\\n]/g, '_')}"`, k.today]) },
    own_tokens_read: { help: 'Tokens our own AI has read.', type: 'counter', values: [['', own.mindView?.tokens || 0]] },
    alerts_active: { help: 'Alerts open now.', values: [['', alerts.active().length]] },
    ...poolMetrics(),
  };
}
// ⚡ Power in /metrics: each helper PC's state, places, work and speed.
function poolMetrics() {
  const v = pool.view();
  if (!v.workers.length && !v.on) return {};
  const pc = (w) => `pc="${String(w.name).replace(/["\\\n]/g, '_')}",kind="${w.kind}"`;
  return {
    pool_on: { help: 'Power (helper PCs) is switched on.', values: [['', v.on ? 1 : 0]] },
    pool_helpers_online: { help: 'Helper PCs online and ready.', values: [['', v.workers.filter((w) => w.online && !w.paused).length]] },
    pool_helper_up: { help: 'This helper PC is online.', values: v.workers.map((w) => [pc(w), w.online ? 1 : 0]) },
    pool_helper_slots: { help: 'Places this helper PC lends.', values: v.workers.map((w) => [pc(w), w.paused ? 0 : w.slots]) },
    pool_helper_busy: { help: 'Answers this helper PC writes now.', values: v.workers.map((w) => [pc(w), w.busy]) },
    pool_helper_steps_total: { help: 'Steps this helper PC has done.', type: 'counter', values: v.workers.map((w) => [pc(w), w.done]) },
    pool_helper_failed_total: { help: 'Steps this helper PC could not do.', type: 'counter', values: v.workers.map((w) => [pc(w), w.failed]) },
    pool_helper_tokens_total: { help: 'Tokens this helper PC has written.', type: 'counter', values: v.workers.map((w) => [pc(w), w.tokens]) },
    pool_helper_tokens_per_second: { help: 'This helper PC\'s speed, per model.', values: v.workers.flatMap((w) => Object.entries(w.speed).map(([m, t]) => [`${pc(w)},model="${m.replace(/["\\\n]/g, '_')}"`, Math.round(t * 10) / 10])) },
  };
}

const server = http.createServer(handle);

const OPEN_BROWSER = process.argv.includes('--open');
const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
const localUrl = `http://${shownHost}:${PORT}/${!LOOPBACK && ACCESS_TOKEN ? `?token=${ACCESS_TOKEN}` : ''}`;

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
  chats.open().catch((err) => console.warn(`Chat: ${err.message}`)).then(() => tidyGiven());
  setInterval(() => tidyGiven(), 3600_000).unref();
  // the local AI comes up now: started if it isn't running, the team's model loaded into memory
  host.start();
  setInterval(() => upgrader.maybeRunWeekly(), 15 * 60_000);
  monitor.start();
  alerts.start(monitor);
  startHttps().catch((err) => console.warn(`HTTPS: ${err.message}`));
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

// Starting again: as a service, the service starts it again (it ends with
// an error code for that); otherwise through the launcher, in the background.
function restartSelf() {
  if (!process.env.AGENT_HQ_SERVICE) {
    spawn(process.execPath, [path.join(ROOT, 'scripts', 'launch.js'), 'restart', '--no-open'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, PORT: String(PORT) } }).unref();
  }
  broadcast('closing', { restart: true });
  setTimeout(() => shutdown(process.env.AGENT_HQ_SERVICE ? 75 : 0), 300);
}

// Closing: work in progress goes back in the queue, the models leave memory
// and an Ollama that Agent HQ started stops with it.
let closing = false;
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  stopAllRuns(); // the commands still running in the terminal
  stopAllApps(); // and the agents' apps (a "Test" run too)
  browser.shutdown(); // the Chrome Agent HQ started (one it connected to stays open)
  runtime.stop();
  pool.stop();
  lender.stop();
  own.shutdown();
  bunker.stop();
  documents.stop().catch(() => {});
  images.stop();
  chats.stop();
  store.flush();
  access.flush();
  gateway.flush();
  monitor.stop();
  httpsServer?.close();
  await Promise.race([host.shutdown(), new Promise((r) => setTimeout(r, 6000))]).catch(() => {});
  process.exit(typeof code === 'number' ? code : 0);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
process.on('SIGHUP', () => shutdown()); // the window was closed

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
