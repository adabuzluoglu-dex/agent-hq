import fs from 'node:fs';
import path from 'node:path';

// Settings that can be changed from the in-game Settings window. API keys may
// also come from the environment (ANTHROPIC_API_KEY / OPENAI_API_KEY).
const DEFAULTS = {
  defaultProvider: 'auto', // auto | anthropic | openai | compatible
  defaultModel: '',
  anthropicApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  compatibleBaseUrl: '',
  compatibleApiKey: '',
  effort: 'medium',
  maxSteps: 25,
  dailyBudget: 5, // US dollars per day; 0 = no limit
  language: 'en',
  agents: {}, // per-agent overrides: { provider, model, effort, apiKey, baseUrl, instructions, name, apps }
};

export const PROVIDER_DEFAULT_MODELS = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-4.1',
  compatible: '',
};

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SECRET_KEYS = ['anthropicApiKey', 'openaiApiKey', 'compatibleApiKey'];

export class Config {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'config.json');
    this.data = structuredClone(DEFAULTS);
    try {
      Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch {
      // first run: keep defaults
    }
    this.dropLocalModels();
    this.dropDemoMode();
  }

  // The demo brain is gone: agents only work with a real AI.
  dropDemoMode() {
    if (this.data.defaultProvider === 'mock') this.data.defaultProvider = 'auto';
    for (const own of Object.values(this.data.agents)) if (own.provider === 'mock') own.provider = 'default';
  }

  // Local models (Ollama) are no longer supported: anything saved with them
  // falls back to the team default.
  dropLocalModels() {
    delete this.data.ollamaBaseUrl;
    if (this.data.defaultProvider === 'ollama') {
      this.data.defaultProvider = 'auto';
      this.data.defaultModel = '';
    }
    for (const own of Object.values(this.data.agents)) {
      if (own.provider !== 'ollama') continue;
      own.provider = 'default';
      delete own.model;
      delete own.baseUrl;
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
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
      if (key === 'agents' || !(key in patch)) continue;
      const value = patch[key];
      if (SECRET_KEYS.includes(key)) {
        if (value === null) this.data[key] = '';
        else if (typeof value === 'string' && value.trim()) this.data[key] = value.trim();
      } else if (key === 'maxSteps') {
        this.data.maxSteps = Math.min(100, Math.max(1, parseInt(value, 10) || DEFAULTS.maxSteps));
      } else if (key === 'dailyBudget') {
        const n = Number(value);
        if (Number.isFinite(n)) this.data.dailyBudget = Math.min(10000, Math.max(0, Math.round(n * 100) / 100));
      } else if (typeof value === 'string') {
        this.data[key] = value.trim();
      }
    }
    this.save();
  }

  updateAgent(id, patch) {
    const current = this.data.agents[id] || {};
    for (const key of ['provider', 'model', 'effort', 'baseUrl', 'instructions', 'name']) {
      if (typeof patch[key] === 'string') current[key] = patch[key].trim();
    }
    if (current.effort && !EFFORTS.includes(current.effort)) delete current.effort;
    if (patch.apiKey === null) delete current.apiKey;
    else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) current.apiKey = patch.apiKey.trim();
    this.data.agents[id] = current;
    this.save();
  }

  // The user's own programs this agent may run (already checked by normalizeApps).
  setApps(id, apps) {
    const current = this.data.agents[id] || {};
    if (apps.length) current.apps = apps;
    else delete current.apps;
    this.data.agents[id] = current;
    this.save();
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
      if (SECRET_KEYS.includes(key)) out[key + 'Set'] = Boolean(value);
      else out[key] = value;
    }
    out.anthropicApiKeyFromEnv = !this.data.anthropicApiKey && Boolean(process.env.ANTHROPIC_API_KEY);
    out.openaiApiKeyFromEnv = !this.data.openaiApiKey && Boolean(process.env.OPENAI_API_KEY);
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
      effective: { provider: brain.provider, model: brain.model, effort: brain.effort, ready: brain.ready, problem: brain.problem },
    };
  }
}
