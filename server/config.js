import path from 'node:path';
import crypto from 'node:crypto';
import { cleanBusiness } from '../public/js/sectors.js';
import { DEFAULT_LOCAL_URL, KEEP_ALIVE, localBase } from './local.js';
import { LOCAL_TYPES } from '../public/js/localtypes.js';
import { readJsonFile, writeJsonFile } from './safefile.js';
import { DEFAULT_HOURS, cleanHours } from '../public/js/hours.js';
import { cleanGoal } from '../public/js/earnings.js';

// Settings that can be changed from the in-game Settings window. API keys may
// also come from the environment (ANTHROPIC_API_KEY / OPENAI_API_KEY).
const DEFAULTS = {
  defaultProvider: 'auto', // auto | local | anthropic | openai | compatible
  defaultModel: '',
  anthropicApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  compatibleBaseUrl: '',
  compatibleApiKey: '',
  effort: 'medium',
  maxSteps: 25,
  dailyBudget: 5, // US dollars per day; 0 = no limit
  // AI on this PC (local.js): where it listens, how much text a model reads
  // at once (tokens), and how many agents use it at the same time
  localUrl: DEFAULT_LOCAL_URL,
  localContext: 16384,
  localParallel: 2,
  // the host (host.js): start the local AI with Agent HQ, load the team's
  // model into memory at once, and how long a model stays there after its
  // last answer ('5m' | '30m' | '2h' | 'forever')
  localAutoStart: true,
  localPreload: true,
  localKeepAlive: '30m',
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
  // perDay: at most this many per agent a day; cloud: also agents on a paid AI
  training: { on: true, perDay: 1, cloud: false },
  // Connections (the setup's Connections step):
  searchProvider: 'builtin', // builtin (DuckDuckGo/Bing) | brave | tavily, for non-Claude AIs
  braveApiKey: '',
  tavilyApiKey: '',
  publishUrl: '', // the user's Zapier / Make / n8n webhook that posts content to their channels
  publishMode: 'ask', // ask: the user approves each post | auto
  workFolder: '', // agents' files are also copied here (e.g. a OneDrive folder)
  language: 'en',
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
  // per-agent overrides: { provider, model, effort, apiKey, baseUrl, instructions,
  // name, apps, abilities, paused, dailyBudget }
  agents: {},
};

export const PROVIDER_DEFAULT_MODELS = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-4.1',
  compatible: '',
  local: '',
};

const PROVIDERS = ['auto', 'local', 'anthropic', 'openai', 'compatible'];
const AGENT_PROVIDERS = ['default', 'local', 'anthropic', 'openai', 'compatible'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SECRET_KEYS = ['anthropicApiKey', 'openaiApiKey', 'compatibleApiKey', 'notifyUrl', 'braveApiKey', 'tavilyApiKey', 'publishUrl'];
const MAX_TEMPLATES = 60;

// What an agent is allowed to do. Each ability switches a group of tools on
// or off (see tools.js); all are on unless the user turns one off.
export const ABILITIES = ['web', 'watch', 'files', 'library', 'team', 'memory', 'calc', 'ask', 'apps', 'publish', 'earnings'];

// Self-training settings: on/off, how many a day per agent (1-5), and
// whether agents on a paid AI train too.
function cleanTraining(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const yes = (v) => v === true || v === 'true' || v === 'on';
  return { on: 'on' in t ? yes(t.on) : true, perDay: Math.round(clampNumber(t.perDay, 1, 5, 1)), cloud: yes(t.cloud) };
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
    if (!this.data.modelBench || typeof this.data.modelBench !== 'object' || Array.isArray(this.data.modelBench)) this.data.modelBench = {};
    if (!KEEP_ALIVE.includes(this.data.localKeepAlive)) this.data.localKeepAlive = DEFAULTS.localKeepAlive;
    this.data.incomeGoal = cleanGoal(this.data.incomeGoal);
    this.migrateOllama();
    this.dropDemoMode();
  }

  // The demo brain is gone: agents only work with a real AI.
  dropDemoMode() {
    if (this.data.defaultProvider === 'mock') this.data.defaultProvider = 'auto';
    for (const own of Object.values(this.data.agents)) if (own.provider === 'mock') own.provider = 'default';
  }

  // Settings from the first version, which had an "ollama" provider, become
  // the local AI.
  migrateOllama() {
    if (this.data.ollamaBaseUrl) this.data.localUrl = localBase(this.data.ollamaBaseUrl);
    delete this.data.ollamaBaseUrl;
    if (this.data.defaultProvider === 'ollama') this.data.defaultProvider = 'local';
    for (const own of Object.values(this.data.agents)) {
      if (own.provider !== 'ollama') continue;
      own.provider = 'local';
      delete own.baseUrl;
    }
  }

  save() {
    // the keys live here: a copy of the last good version is kept (safefile.js)
    writeJsonFile(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600, keepCopyMs: 10 * 60_000 });
  }

  anthropicKey() {
    return this.data.anthropicApiKey || process.env.ANTHROPIC_API_KEY || '';
  }

  openaiKey() {
    return this.data.openaiApiKey || process.env.OPENAI_API_KEY || '';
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
      } else if (key === 'dailyBudget') {
        const n = Number(value);
        if (Number.isFinite(n)) this.data.dailyBudget = Math.min(10000, Math.max(0, Math.round(n * 100) / 100));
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
      } else if (key === 'workFolder') {
        if (typeof value === 'string') this.data.workFolder = value.trim().replace(/^"(.*)"$/, '$1');
      } else if (key === 'offline' || key === 'localWebBoost' || key === 'autoUpgrade' || key === 'localAutoStart' || key === 'localPreload') {
        this.data[key] = value === true || value === 'true' || value === 'on';
      } else if (key === 'localKeepAlive') {
        if (KEEP_ALIVE.includes(value)) this.data.localKeepAlive = value;
      } else if (key === 'upgradeOptions') {
        if (value && typeof value === 'object') for (const k of Object.keys(DEFAULTS.upgradeOptions)) if (k in value) this.data.upgradeOptions[k] = Boolean(value[k]);
      } else if (key === 'lastUpgrade' || key === 'lastDaily' || key === 'modelBench') {
        // written by the server itself, not from Settings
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
      } else if (key === 'defaultProvider') {
        if (PROVIDERS.includes(value)) this.data.defaultProvider = value;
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
    for (const key of ['model', 'baseUrl', 'instructions', 'name']) {
      if (typeof patch[key] === 'string') current[key] = patch[key].trim().slice(0, { instructions: 8000, name: 24 }[key] || 300);
    }
    if (typeof patch.provider === 'string' && AGENT_PROVIDERS.includes(patch.provider)) current.provider = patch.provider;
    if (typeof patch.effort === 'string') current.effort = EFFORTS.includes(patch.effort) ? patch.effort : '';
    if (!current.effort) delete current.effort;
    if (patch.apiKey === null) delete current.apiKey;
    else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) current.apiKey = patch.apiKey.trim();
    if (typeof patch.paused === 'boolean') current.paused = patch.paused;
    if ('dailyBudget' in patch) {
      const n = clampNumber(patch.dailyBudget, 0, 10000, 0);
      if (n) current.dailyBudget = Math.round(n * 100) / 100;
      else delete current.dailyBudget;
    }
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

  // The team's general AI connection from Settings, ignoring any agent's own brain.
  generalBrain() {
    return this.resolveBrain('');
  }

  // Which provider/model/key an agent actually uses right now.
  resolveBrain(agentId) {
    const own = this.data.agents[agentId] || {};
    let provider = own.provider && own.provider !== 'default' ? own.provider : this.data.defaultProvider;
    if (provider === 'auto') {
      provider = this.anthropicKey() ? 'anthropic' : this.openaiKey() ? 'openai' : this.data.compatibleBaseUrl ? 'compatible' : 'none';
    }
    const usesDefault = !own.provider || own.provider === 'default';
    const model = own.model || (usesDefault && this.data.defaultModel) || PROVIDER_DEFAULT_MODELS[provider] || '';
    let apiKey = own.apiKey || '';
    let baseUrl = own.baseUrl || '';
    if (provider === 'anthropic') apiKey ||= this.anthropicKey();
    if (provider === 'openai') {
      apiKey ||= this.openaiKey();
      baseUrl ||= this.data.openaiBaseUrl;
    }
    if (provider === 'compatible') {
      apiKey ||= this.data.compatibleApiKey;
      baseUrl ||= this.data.compatibleBaseUrl;
    }
    if (provider === 'local') {
      baseUrl ||= this.data.localUrl || DEFAULT_LOCAL_URL;
      apiKey ||= this.localAiAt(baseUrl)?.apiKey || '';
    }
    const effort = own.effort || this.data.effort || 'medium';
    // Without these an agent can't work; its tasks wait until the AI is connected.
    const problem =
      provider === 'none' ? 'noProvider'
        : (provider === 'anthropic' || provider === 'openai') && !apiKey ? 'noKey'
          : provider === 'compatible' && !baseUrl ? 'noBaseUrl'
            : !model ? 'noModel'
              : null;
    return { provider, model, effort, apiKey, baseUrl, instructions: own.instructions || '', ready: !problem, problem };
  }

  publicSettings() {
    const out = {};
    for (const [key, value] of Object.entries(this.data)) {
      if (key === 'agents') continue;
      if (key === 'localAis') out.localAis = value.map(({ apiKey, ...x }) => ({ ...x, apiKeySet: Boolean(apiKey) }));
      else if (SECRET_KEYS.includes(key)) out[key + 'Set'] = Boolean(value);
      else out[key] = value;
    }
    out.anthropicApiKeyFromEnv = !this.data.anthropicApiKey && Boolean(process.env.ANTHROPIC_API_KEY);
    out.openaiApiKeyFromEnv = !this.data.openaiApiKey && Boolean(process.env.OPENAI_API_KEY);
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
      provider: own.provider || 'default',
      model: own.model || '',
      effort: own.effort || '',
      baseUrl: own.baseUrl || '',
      instructions: own.instructions || '',
      name: own.name || '',
      apiKeySet: Boolean(own.apiKey),
      apps: own.apps || [],
      abilities: this.abilities(id),
      paused: Boolean(own.paused),
      dailyBudget: own.dailyBudget || 0,
      effective: { provider: brain.provider, model: brain.model, effort: brain.effort, ready: brain.ready, problem: brain.problem },
    };
  }

  // For backups: everything except secrets, unless asked.
  exportData(withSecrets = false) {
    const out = structuredClone(this.data);
    if (!withSecrets) {
      for (const key of SECRET_KEYS) out[key] = '';
      for (const own of Object.values(out.agents)) delete own.apiKey;
      for (const ai of out.localAis || []) ai.apiKey = '';
    }
    return out;
  }
}
