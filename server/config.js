import { cleanWardrobe } from '../public/js/characters.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanBusiness, cleanEngineJobs } from '../public/js/sectors.js';
import { cleanReport } from './reports.js';
import { DEFAULT_LOCAL_URL, KEEP_ALIVE, cleanBatch, localBase } from './local.js';
import { LOCAL_TYPES } from '../public/js/localtypes.js';
import { readJsonFile, writeJsonFile } from './safefile.js';
import { DEFAULT_HOURS, cleanHours } from '../public/js/hours.js';
import { cleanGoal } from '../public/js/earnings.js';
import { THEME_IDS } from '../public/js/themes.js';
import { BROWSER_DEFAULTS, cleanBrowser } from './browser.js';

// Claude, when it works for the team (an agent's or a task's choice): the
// model used unless the user picks another one from their account's list.
export const CLAUDE_MODEL = 'claude-opus-5-5';

const OLD_THEMES = { pastel: 'cozy', peach: 'cozy', lavender: 'cozy', neon: 'cyber' };

// Settings that can be changed from the in-game Settings window and the
// Local AI page. Every agent works with the AI on this PC.
const DEFAULTS = {
  defaultModel: '', // the team's model (the host picks one when it's empty and a model is downloaded)
  // models that can think before they answer: 'auto' = think to plan at the start of a
  // task, then work (and at every step only when the exam shows it helps the model);
  // 'medium' = think at every step; 'low' = never (fastest)
  effort: 'auto',
  maxSteps: 25,
  // AI on this PC (local.js): where it listens, how much text a model reads
  // at once (tokens), and how many agents use it at the same time
  localUrl: DEFAULT_LOCAL_URL,
  localContext: 16384,
  localParallel: 2,
  // the host (host.js): start the local AI with Agent HQ, load the team's
  // model into memory at once, and how long a model stays there after its
  // last answer ('5m' | '30m' | '2h' | 'forever')
  localAutoStart: true,
  autoSetup: true, // the first start sets up the local AI by itself (Ollama, a model)
  autoSetupAt: 0, // when it did (once only)
  lan: false, // open to the devices on the Wi-Fi (iPad mode); set by the iPad window, used at the next start
  localPreload: true,
  localKeepAlive: '30m',
  // an Ollama that Agent HQ starts itself: flash attention, and the memory type of the
  // context ('' = Ollama's own, 'q8_0' = half the memory; the speed tuning sets it)
  localFlash: true,
  localKvCache: '',
  // how many tokens of a prompt a model reads in one go (num_batch, sent with every request):
  // off = the engine's own; the size is kept while it's off (256 | 512 | 1024 | 2048)
  localBatchOn: false,
  localBatch: 512,
  // each model's speed profile on this PC, measured by the speed tuning (speed.js)
  modelSpeed: {},
  // other local AI apps the user added (Local AIs window): [{ id, name, type, url, apiKey }]
  localAis: [],
  offline: false, // no internet for the agents: no web search or page reading
  // local models search the web before each task (models without tool use always do)
  localWebBoost: false,
  // the one-click upgrade (upgrade.js): what it does, weekly by itself or not, and its last run
  upgradeOptions: { internet: true, ollama: true, models: true, stronger: true, study: true },
  autoUpgrade: false,
  lastUpgrade: null, // { at, summary: [{ id, state, text }] }
  // speed tests of local models (AI usage page): { model: { ok, tps, promptTps, loadMs, tools, at } }
  modelBench: {},
  // self-training (training.js): agents give themselves practice tasks when idle.
  // perDay: at most this many per agent a day
  training: { on: true, perDay: 1 },
  // self-improvement (improve.js): agents review their finished work, write
  // playbooks, and the team's model takes an exam weekly and is tuned by it
  // speed: the team's model is tuned for speed on this PC (speed.js)
  improve: { speed: true, reviews: true, playbooks: true, exams: true, tune: true },
  // Brain 1 (coach.js): Agent HQ's own brain on Claude or Gemini, which only
  // checks and improves the local AI (provider '' = not connected). Its keys
  // are coachClaudeKey and coachGeminiKey.
  // effort: how hard Brain 1 thinks ('auto' = each job its own level, coach.js)
  coach: { provider: '', model: '', effort: 'auto', jobs: { reviews: true, redo: true, playbooks: true, checkup: true, debug: true, teach: true }, perDay: 100 },
  coachClaudeKey: '',
  coachGeminiKey: '',
  // our own AI (own/index.js): a small model of our own that learns on this PC.
  // learnMinutes: how long it may learn a day while the team is idle (0 = not at
  // all, 1440 = whenever idle); jobs: the small decisions it may take over
  // bunker mode (bunker/index.js): the folder of the offline library (dir), a second
  // drive for big packs (spareDir), when the agents use it ('auto': when the internet
  // is down or Offline mode is on; 'always'; 'off'), and the drives' measured speed
  bunker: { dir: '', spareDir: '', mode: 'auto', measured: {} },
  documents: { folders: [] }, // the user's documents the agents may search (documents.js)
  images: { kind: 'auto', url: '', model: '' }, // the image app on this PC the agents make pictures with (images.js)
  // web: it learns from the web pages the team reads; webPerDay: pages it reads by itself a day
  // libraryFeed: tokens of the bunker library's articles it learns from (0 = none)
  own: { on: true, learnMinutes: 60, jobs: { plan: true, ready: true, lane: true }, web: true, webPerDay: 20, libraryFeed: 20_000_000, tutor: 'auto', lessonsPerDay: 10 },
  // Connections (the setup's Connections step):
  searchProvider: 'builtin', // builtin (DuckDuckGo/Bing) | brave | tavily
  braveApiKey: '',
  tavilyApiKey: '',
  publishUrl: '', // the user's Zapier / Make / n8n webhook that posts content to their channels
  publishMode: 'ask', // ask: the user approves each post | auto
  workFolder: '', // agents' files are also copied here (e.g. a OneDrive folder)
  language: 'en',
  theme: '', // the look (public/js/themes.js); '' until it's picked when Agent HQ first opens
  askTimeoutHours: 24, // how long an agent waits for your answer before it carries on
  // Messages to your phone or chat app when something happens (see notify.js),
  // and a summary of the day at notifyDailyAt (local time)
  notifyUrl: '',
  notifyOn: { done: true, failed: true, question: true, daily: false },
  notifyDailyAt: '20:00',
  lastDaily: '', // the day ('YYYY-MM-DD') the last summary was sent
  // the team starts tasks only in these hours (urgent ones at any time); see hours.js
  workHours: { ...DEFAULT_HOURS },
  // the monthly income goal of the earnings tracker; amount 0 = none
  incomeGoal: { amount: 0, currency: 'USD' },
  templates: [], // saved tasks: [{ id, name, prompt, agentId, priority }]
  // what the user told the Money engine about themselves (sectors.js BUSINESS_FIELDS)
  business: {},
  // the Money engine's jobs as the user set them (sectors.js cleanEngineJobs): on, who, schedule, notes
  engineJobs: {},
  // the user's Chrome for the team (browser.js): how Agent HQ connects to it and what the team may do there
  browser: { ...BROWSER_DEFAULTS },
  // commands the team runs in the PC's terminal (run_command): 'ask' = the user says yes to each, 'free'
  teamCommands: 'ask',
  // the team may turn on any other feature in the middle of a task (use_feature)
  anyFeature: true,
  // Claude doing the team's work (an agent's "worker", or a task's choice) with Brain 1's Claude key:
  // the model ('' = Brain 1's when it's on Claude, else the recommended one) and the most steps a day
  claudeWork: { model: '', perDay: 300 },
  // Gemini doing the team's work, the same way with Brain 1's Gemini key
  // (model '' = Brain 1's when it's on Gemini, else the account's newest flash model)
  geminiWork: { model: '', perDay: 300 },
  // who does the work when nothing else chose ('local' | 'claude' | 'gemini'): every agent
  // without a choice of its own, and so every feature that gives the team work
  defaultWorker: 'local',
  // a task the local AI couldn't do (out of steps, no answer, too big…) goes once to: 'off' | 'claude' | 'gemini'
  rescue: 'off',
  // Brain 1's morning report (reports.js): on, the time, its chat, the day it was written last
  brain1Report: { on: false, time: '08:00', chatId: '', last: '' },
  // per-agent overrides: { model, baseUrl (another local AI app), effort,
  // instructions, name, apps, abilities, paused, worker ('local' | 'claude' | 'gemini'), claudeModel, geminiModel }
  agents: {},
};

export const EFFORTS = ['low', 'auto', 'medium'];
const SECRET_KEYS = ['notifyUrl', 'braveApiKey', 'tavilyApiKey', 'publishUrl', 'coachClaudeKey', 'coachGeminiKey'];
// Settings of the versions that also worked with online AI services: dropped when read.
const GONE = ['defaultProvider', 'anthropicApiKey', 'openaiApiKey', 'openaiBaseUrl', 'compatibleBaseUrl', 'compatibleApiKey', 'dailyBudget'];
const MAX_TEMPLATES = 60;

// What an agent is allowed to do. Each ability switches a group of tools on
// or off (see tools.js); all are on unless the user turns one off.
export const ABILITIES = ['web', 'watch', 'files', 'library', 'team', 'memory', 'calc', 'ask', 'apps', 'publish', 'earnings', 'documents', 'images', 'browser', 'accounts', 'terminal', 'localweb'];
export const WORKERS = ['local', 'claude', 'gemini'];
export const CLOUD_WORKERS = ['claude', 'gemini'];

// Claude's work settings: a model name (or '' for the default) and the steps a day.
export function cleanClaudeWork(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const model = String('model' in t ? t.model ?? '' : was.model || '').trim().slice(0, 120);
  const perDay = Number('perDay' in t ? t.perDay : was.perDay);
  return { model: /^[\w.:/-]*$/.test(model) ? model : '', perDay: Number.isFinite(perDay) && perDay > 0 ? Math.round(Math.min(5000, Math.max(10, perDay))) : 300 };
}

// Self-training settings: on/off and how many a day per agent (1-5).
function cleanTraining(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const yes = (v) => v === true || v === 'true' || v === 'on';
  return { on: 'on' in t ? yes(t.on) : true, perDay: Math.round(clampNumber(t.perDay, 1, 5, 1)) };
}

// Self-improvement switches: each one on unless switched off.
function cleanImprove(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const on = (k) => !(k in t) || t[k] === true || t[k] === 'true' || t[k] === 'on';
  return { speed: on('speed'), reviews: on('reviews'), playbooks: on('playbooks'), exams: on('exams'), tune: on('tune') };
}

// Brain 1 (coach.js): the online service it's on, its model, its jobs and the
// most questions it gets a day.
export const COACH_PROVIDERS = ['claude', 'gemini'];
// Brain 1's effort: 'auto' (each job its own: check-ups high, reviews and
// debugging medium, lessons for our own AI low) or one level for all of it
// and its chat. Claude takes the five levels (a model gets the nearest it
// has); Gemini takes low, medium or high (coach.js geminiLevel).
export const COACH_EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
export const COACH_JOBS = ['reviews', 'redo', 'playbooks', 'checkup', 'debug', 'teach'];

export function cleanCoach(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const pick = (k) => (k in t ? t[k] : was[k]);
  const provider = COACH_PROVIDERS.includes(pick('provider')) ? pick('provider') : '';
  const jobsIn = { ...(was.jobs || {}), ...(t.jobs && typeof t.jobs === 'object' ? t.jobs : {}) };
  const on = (k) => !(k in jobsIn) || jobsIn[k] === true || jobsIn[k] === 'true' || jobsIn[k] === 'on';
  const perDay = Number(pick('perDay'));
  // another service: the model chosen on the one before means nothing there
  const model = 'provider' in t && t.provider !== was.provider && !('model' in t) ? '' : String(pick('model') || '').trim().slice(0, 120);
  return {
    provider,
    model: /^[\w.:/-]*$/.test(model) ? model : '',
    effort: COACH_EFFORTS.includes(pick('effort')) ? pick('effort') : 'auto',
    jobs: Object.fromEntries(COACH_JOBS.map((k) => [k, on(k)])),
    perDay: Number.isFinite(perDay) && pick('perDay') !== '' && pick('perDay') !== null ? Math.round(Math.min(2000, Math.max(5, perDay))) : 100,
  };
}

// Bunker mode's settings (bunker/index.js checks the folders before they get here).
export function cleanBunker(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const pick = (k) => (k in t ? t[k] : was[k]);
  const dir = (v) => (typeof v === 'string' ? v.slice(0, 500) : '');
  const measured = {};
  const m = pick('measured');
  if (m && typeof m === 'object') {
    for (const [k, v] of Object.entries(m).slice(0, 40)) {
      if (v && typeof v === 'object' && ['nvme', 'ssd', 'hdd'].includes(v.kind)) measured[String(k).slice(0, 300)] = { kind: v.kind, syncMs: Number(v.syncMs) || 0, seqMBs: Number(v.seqMBs) || 0, at: Number(v.at) || 0 };
    }
  }
  // the copy of the library on the spare drive: where, when, how much
  const c = pick('copy');
  const copy = c && typeof c === 'object' && typeof c.dir === 'string' && c.dir
    ? { dir: c.dir.slice(0, 500), at: Number(c.at) || 0, packs: Number(c.packs) || 0, bytes: Number(c.bytes) || 0, auto: c.auto !== false }
    : null;
  return { dir: dir(pick('dir')), spareDir: dir(pick('spareDir')), mode: ['auto', 'always', 'off'].includes(pick('mode')) ? pick('mode') : 'auto', measured, copy };
}

// The documents folder (documents.js): the folders of the user's own
// documents that the agents may search and read.
export function cleanDocuments(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const list = Array.isArray(t.folders) ? t.folders : Array.isArray(was.folders) ? was.folders : [];
  const folders = [...new Set(list.filter((f) => typeof f === 'string' && f.trim()).map((f) => f.trim().slice(0, 500)))].slice(0, 10);
  return { folders };
}

// Pictures (images.js): which image app on this PC, at what address, which model.
export function cleanImages(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const pick = (k) => (k in t ? t[k] : was[k]);
  const kind = ['auto', 'comfyui', 'a1111', 'off'].includes(pick('kind')) ? pick('kind') : 'auto';
  const url = typeof pick('url') === 'string' ? pick('url').trim().slice(0, 200) : '';
  const model = typeof pick('model') === 'string' ? pick('model').slice(0, 300) : '';
  return { kind, url, model };
}

// Our own AI's switches (own/index.js).
export function cleanOwn(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = before && typeof before === 'object' ? before : {};
  const yes = (v, fallback) => (v === undefined ? fallback : v === true || v === 'true' || v === 'on');
  const jobs = { ...(was.jobs || {}), ...(t.jobs && typeof t.jobs === 'object' ? t.jobs : {}) };
  const minutes = Number('learnMinutes' in t ? t.learnMinutes : was.learnMinutes);
  const perDay = Number('webPerDay' in t ? t.webPerDay : was.webPerDay);
  const feed = Number('libraryFeed' in t ? t.libraryFeed : was.libraryFeed);
  const tutor = 'tutor' in t ? t.tutor : was.tutor;
  const lessons = Number('lessonsPerDay' in t ? t.lessonsPerDay : was.lessonsPerDay);
  return {
    on: yes('on' in t ? t.on : was.on, true),
    learnMinutes: [0, 15, 60, 240, 1440].includes(minutes) ? minutes : 60,
    web: yes('web' in t ? t.web : was.web, true),
    webPerDay: [0, 10, 20, 50].includes(perDay) ? perDay : 20,
    libraryFeed: [0, 5_000_000, 20_000_000, 50_000_000].includes(feed) ? feed : 20_000_000,
    jobs: Object.fromEntries(['plan', 'ready', 'lane'].map((k) => [k, yes(jobs[k], true)])),
    // its tutor (own/tutor.js): who teaches it, and how many lessons a day
    tutor: ['auto', 'coach', 'local', 'off'].includes(tutor) ? tutor : 'auto',
    lessonsPerDay: [0, 5, 10, 25, 50].includes(lessons) ? lessons : 10,
  };
}

const clampNumber = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export class Config {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'config.json');
    this.load();
  }

  load() {
    this.data = structuredClone(DEFAULTS);
    const saved = readJsonFile(this.file); // null on the first run: keep the defaults
    if (saved?.data && typeof saved.data === 'object') Object.assign(this.data, saved.data);
    if (!this.data.agents || typeof this.data.agents !== 'object') this.data.agents = {};
    if (!Array.isArray(this.data.templates)) this.data.templates = [];
    if (!Array.isArray(this.data.localAis)) this.data.localAis = [];
    this.data.notifyOn = { ...DEFAULTS.notifyOn, ...(this.data.notifyOn || {}) };
    this.data.upgradeOptions = { ...DEFAULTS.upgradeOptions, ...(this.data.upgradeOptions || {}) };
    this.data.workHours = cleanHours(this.data.workHours);
    this.data.training = cleanTraining(this.data.training);
    this.data.improve = cleanImprove(this.data.improve);
    this.data.coach = cleanCoach(this.data.coach);
    this.data.own = cleanOwn(this.data.own);
    this.data.bunker = cleanBunker(this.data.bunker);
    this.data.documents = cleanDocuments(this.data.documents);
    this.data.images = cleanImages(this.data.images);
    this.data.browser = cleanBrowser(this.data.browser);
    this.data.claudeWork = cleanClaudeWork(this.data.claudeWork);
    this.data.geminiWork = cleanClaudeWork(this.data.geminiWork);
    if (!WORKERS.includes(this.data.defaultWorker)) this.data.defaultWorker = 'local';
    if (!['off', ...CLOUD_WORKERS].includes(this.data.rescue)) this.data.rescue = 'off';
    this.data.brain1Report = cleanReport(this.data.brain1Report);
    this.data.engineJobs = cleanEngineJobs(this.data.engineJobs);
    if (!['ask', 'free'].includes(this.data.teamCommands)) this.data.teamCommands = 'ask';
    this.data.anyFeature = this.data.anyFeature !== false;
    if (!this.data.modelBench || typeof this.data.modelBench !== 'object' || Array.isArray(this.data.modelBench)) this.data.modelBench = {};
    if (!this.data.modelSpeed || typeof this.data.modelSpeed !== 'object' || Array.isArray(this.data.modelSpeed)) this.data.modelSpeed = {};
    if (!['', 'q8_0', 'q4_0', 'f16'].includes(this.data.localKvCache)) this.data.localKvCache = '';
    if (!KEEP_ALIVE.includes(this.data.localKeepAlive)) this.data.localKeepAlive = DEFAULTS.localKeepAlive;
    this.data.localBatchOn = this.data.localBatchOn === true;
    this.data.localBatch = cleanBatch(this.data.localBatch);
    this.data.incomeGoal = cleanGoal(this.data.incomeGoal);
    // the looks were colour schemes before they were kinds of games: the
    // nearest new one, or none (the picker opens again)
    if (!THEME_IDS.includes(this.data.theme)) this.data.theme = OLD_THEMES[this.data.theme] || '';
    if (!EFFORTS.includes(this.data.effort)) this.data.effort = this.data.effort === 'low' ? 'low' : 'auto';
    // "think at every step" was the only choice next to "never" before; the new default plans first, then works
    if (saved?.data && !saved.data.effortChoice) {
      if (this.data.effort === 'medium') this.data.effort = 'auto';
    }
    this.data.effortChoice = true;
    this.localOnly();
  }

  // Agent HQ runs on the AI on this PC only. Settings from versions that
  // also worked with online AI services are brought over: their API keys and
  // spending limits are dropped, and a team or an agent that was on an
  // online AI is on the local one from now on (the host picks a model).
  localOnly() {
    const d = this.data;
    if (d.ollamaBaseUrl) d.localUrl = localBase(d.ollamaBaseUrl); // the very first version
    delete d.ollamaBaseUrl;
    const wasLocal = ['local', 'ollama'].includes(d.defaultProvider) || d.defaultProvider === undefined;
    if (!wasLocal) d.defaultModel = ''; // an online model's name means nothing here
    for (const key of GONE) delete d[key];
    for (const own of Object.values(d.agents)) {
      if ('provider' in own) {
        // an entry of an earlier version: its own local AI or model is kept,
        // its own online AI isn't (it's on the team's from now on)
        const mine = own.provider === 'local' || own.provider === 'ollama';
        if (own.provider !== 'local') delete own.baseUrl;
        if (!mine && !(own.provider === 'default' && wasLocal)) delete own.model;
        delete own.provider;
      } else if (!wasLocal) delete own.model; // a model of the online AI the team was on
      if (!EFFORTS.includes(own.effort)) delete own.effort;
      delete own.apiKey;
      delete own.dailyBudget;
    }
  }

  save() {
    // the keys live here: a copy of the last good version is kept (safefile.js)
    writeJsonFile(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600, keepCopyMs: 10 * 60_000 });
  }

  // Applies a partial update. For secrets: a non-empty string sets the key,
  // null clears it, anything else leaves it untouched.
  update(patch) {
    for (const key of Object.keys(DEFAULTS)) {
      if (['agents', 'templates', 'localAis'].includes(key) || !(key in patch)) continue;
      const value = patch[key];
      if (SECRET_KEYS.includes(key)) {
        if (value === null) this.data[key] = '';
        else if (typeof value === 'string' && value.trim()) this.data[key] = value.trim();
      } else if (key === 'maxSteps') {
        this.data.maxSteps = Math.round(clampNumber(parseInt(value, 10), 1, 100, DEFAULTS.maxSteps));
      } else if (key === 'askTimeoutHours') {
        this.data.askTimeoutHours = clampNumber(value, 0.25, 168, DEFAULTS.askTimeoutHours);
      } else if (key === 'notifyOn') {
        if (value && typeof value === 'object') for (const k of Object.keys(DEFAULTS.notifyOn)) if (k in value) this.data.notifyOn[k] = Boolean(value[k]);
      } else if (key === 'localUrl') {
        if (typeof value === 'string') this.data.localUrl = value.trim() ? localBase(value) : DEFAULT_LOCAL_URL;
      } else if (key === 'localContext') {
        this.data.localContext = Math.round(clampNumber(parseInt(value, 10), 2048, 262144, DEFAULTS.localContext));
      } else if (key === 'localParallel') {
        this.data.localParallel = Math.round(clampNumber(parseInt(value, 10), 1, 10, DEFAULTS.localParallel));
      } else if (key === 'searchProvider') {
        if (['builtin', 'brave', 'tavily'].includes(value)) this.data.searchProvider = value;
      } else if (key === 'publishMode') {
        if (['ask', 'auto'].includes(value)) this.data.publishMode = value;
      } else if (key === 'theme') {
        if (THEME_IDS.includes(value)) this.data.theme = value;
      } else if (key === 'workFolder') {
        if (typeof value === 'string') this.data.workFolder = value.trim().replace(/^"(.*)"$/, '$1');
      } else if (key === 'browser') {
        if (value && typeof value === 'object') this.data.browser = cleanBrowser(value, this.data.browser);
      } else if (key === 'claudeWork' || key === 'geminiWork') {
        if (value && typeof value === 'object') this.data[key] = cleanClaudeWork(value, this.data[key]);
      } else if (key === 'defaultWorker') {
        if (WORKERS.includes(value)) this.data.defaultWorker = value;
      } else if (key === 'rescue') {
        if (['off', ...CLOUD_WORKERS].includes(value)) this.data.rescue = value;
      } else if (key === 'brain1Report') {
        if (value && typeof value === 'object') this.data.brain1Report = cleanReport(value, this.data.brain1Report);
      } else if (key === 'teamCommands') {
        if (['ask', 'free'].includes(value)) this.data.teamCommands = value;
      } else if (key === 'offline' || key === 'localWebBoost' || key === 'autoUpgrade' || key === 'localAutoStart' || key === 'localPreload' || key === 'localFlash' || key === 'autoSetup' || key === 'localBatchOn' || key === 'anyFeature') {
        this.data[key] = value === true || value === 'true' || value === 'on';
      } else if (key === 'localKeepAlive') {
        if (KEEP_ALIVE.includes(value)) this.data.localKeepAlive = value;
      } else if (key === 'upgradeOptions') {
        if (value && typeof value === 'object') for (const k of Object.keys(DEFAULTS.upgradeOptions)) if (k in value) this.data.upgradeOptions[k] = Boolean(value[k]);
      } else if (key === 'localBatch') {
        this.data.localBatch = cleanBatch(parseInt(value, 10));
      } else if (key === 'localKvCache') {
        if (['', 'q8_0', 'q4_0', 'f16'].includes(value)) this.data.localKvCache = value;
      } else if (key === 'lastUpgrade' || key === 'lastDaily' || key === 'modelBench' || key === 'modelSpeed' || key === 'effortChoice') {
        // written by the server itself, not from Settings
      } else if (key === 'bunker') {
        if (value && typeof value === 'object') this.data.bunker = cleanBunker(value, this.data.bunker);
      } else if (key === 'documents') {
        if (value && typeof value === 'object') this.data.documents = cleanDocuments(value, this.data.documents);
      } else if (key === 'images') {
        if (value && typeof value === 'object') this.data.images = cleanImages(value, this.data.images);
      } else if (key === 'own') {
        if (value && typeof value === 'object') this.data.own = cleanOwn(value, this.data.own);
      } else if (key === 'coach') {
        if (value && typeof value === 'object') this.data.coach = cleanCoach(value, this.data.coach);
      } else if (key === 'improve') {
        if (value && typeof value === 'object') this.data.improve = cleanImprove({ ...this.data.improve, ...value });
      } else if (key === 'training') {
        if (value && typeof value === 'object') this.data.training = cleanTraining({ ...this.data.training, ...value });
      } else if (key === 'workHours') {
        this.data.workHours = cleanHours(value, this.data.workHours);
      } else if (key === 'incomeGoal') {
        if (value && typeof value === 'object') this.data.incomeGoal = cleanGoal(value);
      } else if (key === 'notifyDailyAt') {
        if (typeof value === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(value.trim())) this.data.notifyDailyAt = value.trim().padStart(5, '0');
      } else if (key === 'business') {
        this.data.business = cleanBusiness(value);
      } else if (key === 'engineJobs') {
        if (value && typeof value === 'object') this.data.engineJobs = cleanEngineJobs({ ...this.data.engineJobs, ...value });
      } else if (key === 'effort') {
        if (EFFORTS.includes(value)) this.data.effort = value;
      } else if (typeof value === 'string') {
        this.data[key] = value.trim();
      }
    }
    this.save();
  }

  agent(id) {
    return this.data.agents[id] || {};
  }

  updateAgent(id, patch) {
    const current = { ...this.agent(id) };
    for (const key of ['model', 'instructions', 'name']) {
      if (typeof patch[key] === 'string') current[key] = patch[key].trim().slice(0, { instructions: 8000, name: 24 }[key] || 300);
    }
    // its own local AI app (another address than the team's), or '' for the team's
    if (typeof patch.baseUrl === 'string') current.baseUrl = patch.baseUrl.trim() ? localBase(patch.baseUrl).slice(0, 300) : '';
    // "the team's AI": no model and no address of its own
    if (patch.provider === 'default') {
      current.model = '';
      current.baseUrl = '';
    }
    for (const key of ['model', 'baseUrl']) if (!current[key]) delete current[key];
    if (typeof patch.effort === 'string') current.effort = EFFORTS.includes(patch.effort) ? patch.effort : '';
    if (!current.effort) delete current.effort;
    // who does its work: the local AI (the team's or its own), Claude or Gemini;
    // none ('') = whoever does the team's work by default (defaultWorker)
    if (typeof patch.worker === 'string') current.worker = WORKERS.includes(patch.worker) ? patch.worker : '';
    if (!WORKERS.includes(current.worker)) delete current.worker;
    for (const key of ['claudeModel', 'geminiModel']) {
      if (typeof patch[key] === 'string') current[key] = /^[\w.:/-]{0,120}$/.test(patch[key].trim()) ? patch[key].trim() : '';
      if (!current[key]) delete current[key];
    }
    if (Array.isArray(patch.wardrobe)) current.wardrobe = cleanWardrobe(patch.wardrobe);
    if (current.wardrobe?.length && current.name) current.wardrobe[0].name = current.name;
    if (typeof patch.paused === 'boolean') current.paused = patch.paused;
    if (patch.abilities && typeof patch.abilities === 'object') {
      const off = ABILITIES.filter((a) => patch.abilities[a] === false);
      if (off.length) current.abilities = Object.fromEntries(off.map((a) => [a, false]));
      else delete current.abilities;
    }
    this.data.agents[id] = current;
    this.save();
  }

  // Which abilities an agent has (all on unless switched off).
  abilities(id) {
    const off = this.agent(id).abilities || {};
    const on = Object.fromEntries(ABILITIES.map((a) => [a, off[a] !== false]));
    if (this.data.offline) on.web = false; // offline: nobody uses the internet
    if (!on.web) on.watch = false; // watching pages needs the internet too
    return on;
  }

  // The user's own programs this agent may run (already checked by normalizeApps).
  setApps(id, apps) {
    const current = this.data.agents[id] || {};
    if (apps.length) current.apps = apps;
    else delete current.apps;
    this.data.agents[id] = current;
    this.save();
  }

  // A model's speed test (AI usage page); the 40 newest are kept.
  setBench(model, result) {
    const all = { ...this.data.modelBench, [model]: result };
    this.data.modelBench = Object.fromEntries(Object.entries(all).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 40));
    this.save();
  }

  // A model's speed profile on this PC (speed.js), or null.
  speedOf(model) {
    const all = this.data.modelSpeed || {};
    return all[model] || all[String(model).replace(/:latest$/, '')] || all[`${model}:latest`] || null;
  }

  // null removes it; the 20 newest are kept
  setSpeed(model, profile) {
    const all = { ...this.data.modelSpeed };
    if (profile) all[model] = profile;
    else delete all[model];
    this.data.modelSpeed = Object.fromEntries(Object.entries(all).sort((a, b) => (b[1]?.at || b[1]?.failedAt || 0) - (a[1]?.at || a[1]?.failedAt || 0)).slice(0, 20));
    this.save();
  }

  // How a model is loaded (local.js: runOptions): the settings and its speed profile.
  loadSettings(model) {
    const speed = this.speedOf(model);
    return { context: this.data.localContext, speed, batch: this.batchFor(model, speed) };
  }

  // num_batch for this model's requests, or 0 (the engine's own): the setting when it's
  // on, unless the speed tuning found that size slower or too big for this model here
  // (that's for this model only; the switch stays the user's).
  batchFor(model, speed = this.speedOf(model)) {
    if (!this.data.localBatchOn) return 0;
    const size = this.data.localBatch;
    return speed?.batch && speed.batch.size === size && speed.batch.ok === false ? 0 : size;
  }

  // ---------- local AI apps the user added ----------

  addLocalAi({ name, type, url, apiKey }) {
    const base = localBase(url);
    if (!/^https?:\/\/[^\s/]+/i.test(base)) throw new Error('localais.badUrl');
    if (base === localBase(this.data.localUrl) || this.data.localAis.some((x) => x.url === base)) throw new Error('localais.exists');
    const kind = LOCAL_TYPES.some((x) => x.id === type) ? type : 'custom';
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      name: String(name || '').trim().slice(0, 40) || LOCAL_TYPES.find((x) => x.id === kind)?.name || base,
      type: kind,
      url: base,
      apiKey: String(apiKey || '').trim().slice(0, 300),
    };
    this.data.localAis = [...this.data.localAis, entry].slice(-20);
    this.save();
    return entry;
  }

  removeLocalAi(id) {
    const before = this.data.localAis.length;
    this.data.localAis = this.data.localAis.filter((x) => x.id !== id);
    this.save();
    return this.data.localAis.length < before;
  }

  // The added local AI at this address, if any (for its API key).
  localAiAt(url) {
    const base = localBase(url);
    return this.data.localAis.find((x) => x.url === base) || null;
  }

  // ---------- saved tasks ----------

  addTemplate({ name, prompt, agentId, priority }) {
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    const template = {
      id: crypto.randomUUID().slice(0, 8),
      name: (text(name) || text(prompt)).slice(0, 80) || 'Task',
      prompt: text(prompt).slice(0, 20000),
      agentId: String(agentId || ''),
      priority: ['normal', 'high', 'urgent'].includes(priority) ? priority : 'normal',
    };
    if (!template.prompt) throw new Error('Task text is required');
    this.data.templates = [...this.data.templates, template].slice(-MAX_TEMPLATES);
    this.save();
    return template;
  }

  removeTemplate(id) {
    const before = this.data.templates.length;
    this.data.templates = this.data.templates.filter((t) => t.id !== id);
    this.save();
    return this.data.templates.length < before;
  }

  claudeWorkSettings() {
    return cleanClaudeWork(this.data.claudeWork);
  }

  geminiWorkSettings() {
    return cleanClaudeWork(this.data.geminiWork);
  }

  workSettings(provider) {
    return provider === 'gemini' ? this.geminiWorkSettings() : this.claudeWorkSettings();
  }

  // Gemini doing an agent's work (with Brain 1's Gemini key): the agent's own
  // Gemini model, else the work model, else Brain 1's when it's on Gemini.
  // '' = the account's newest flash model (the runtime asks the service).
  geminiBrain(agentId) {
    const own = this.data.agents[agentId] || {};
    const coach = this.data.coach?.provider === 'gemini' ? this.data.coach.model : '';
    const model = own.geminiModel || this.geminiWorkSettings().model || coach || '';
    const effort = own.effort || this.data.effort || 'medium';
    return { provider: 'gemini', model, effort, apiKey: this.data.coachGeminiKey || '', baseURL: process.env.HQ_GEMINI_URL || '', own: true, instructions: own.instructions || '', ready: true, problem: null };
  }

  cloudBrain(provider, agentId) {
    return provider === 'gemini' ? this.geminiBrain(agentId) : this.claudeBrain(agentId);
  }

  // Claude doing an agent's work (with Brain 1's Claude key): the agent's own
  // Claude model, else the work model, else Brain 1's when it's on Claude.
  claudeBrain(agentId) {
    const own = this.data.agents[agentId] || {};
    const coach = this.data.coach?.provider === 'claude' ? this.data.coach.model : '';
    const model = own.claudeModel || this.claudeWorkSettings().model || coach || CLAUDE_MODEL;
    const effort = own.effort || this.data.effort || 'medium';
    return { provider: 'claude', model, effort, apiKey: this.data.coachClaudeKey || '', baseURL: process.env.HQ_CLAUDE_URL || '', own: true, instructions: own.instructions || '', ready: true, problem: null };
  }

  // The team's AI from Settings, ignoring any agent's own model.
  generalBrain() {
    return this.resolveBrain('');
  }

  // The model and the local AI an agent works with right now: its own model
  // or local AI app when it has one, else the team's.
  resolveBrain(agentId) {
    const own = this.data.agents[agentId] || {};
    const model = own.model || this.data.defaultModel || '';
    const baseUrl = localBase(own.baseUrl || this.data.localUrl || DEFAULT_LOCAL_URL);
    const apiKey = this.localAiAt(baseUrl)?.apiKey || '';
    const effort = own.effort || this.data.effort || 'medium';
    // Without a model an agent can't work; its tasks wait until one is chosen.
    const problem = model ? null : 'noModel';
    return { provider: 'local', model, effort, apiKey, baseUrl, own: Boolean(own.model || own.baseUrl), instructions: own.instructions || '', ready: !problem, problem };
  }

  publicSettings() {
    const out = {};
    for (const [key, value] of Object.entries(this.data)) {
      if (key === 'agents') continue;
      if (key === 'localAis') out.localAis = value.map(({ apiKey, ...x }) => ({ ...x, apiKeySet: Boolean(apiKey) }));
      else if (SECRET_KEYS.includes(key)) out[key + 'Set'] = Boolean(value);
      else out[key] = value;
    }
    // Enough to recognise the notification and publishing targets without revealing their tokens.
    for (const [key, host] of [['notifyUrl', 'notifyHost'], ['publishUrl', 'publishHost']]) {
      try {
        out[host] = this.data[key] ? new URL(this.data[key]).host : '';
      } catch {
        out[host] = '';
      }
    }
    return out;
  }

  publicAgentConfig(id) {
    const own = this.data.agents[id] || {};
    const brain = this.resolveBrain(id);
    return {
      // 'default': the team's model; 'local': a model or a local AI app of its own
      provider: brain.own ? 'local' : 'default',
      model: own.model || '',
      effort: own.effort || '',
      baseUrl: own.baseUrl || '',
      instructions: own.instructions || '',
      wardrobe: cleanWardrobe(own.wardrobe),
      name: own.name || '',
      apps: own.apps || [],
      abilities: this.abilities(id),
      paused: Boolean(own.paused),
      // '' = the team's default (defaultWorker)
      worker: WORKERS.includes(own.worker) ? own.worker : '',
      claudeModel: own.claudeModel || '',
      geminiModel: own.geminiModel || '',
      effective: { provider: 'local', model: brain.model, baseUrl: brain.baseUrl, effort: brain.effort, ready: brain.ready, problem: brain.problem },
    };
  }

  // For backups: everything except secrets, unless asked.
  exportData(withSecrets = false) {
    const out = structuredClone(this.data);
    if (!withSecrets) {
      for (const key of SECRET_KEYS) out[key] = '';
      for (const ai of out.localAis || []) ai.apiKey = '';
    }
    return out;
  }
}
