import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import { AGENTS } from './agents.js';
import { testConnection as testAi } from './errors.js';
import { testConnection as testOne } from './connections.js';
import {
  RECOMMENDED, bestModelFor, capabilities, detect, installOllama, latestOllamaVersion, listModels, localBase, ollamaBinary, olderVersion,
  pullModel, startOllama, strength,
} from './local.js';

// The one-click upgrade of the AI on this PC. In order:
//   internet  the agents can reach the web (offline mode off, a real search
//             works, and local models search the web before their tasks)
//   ollama    Ollama runs, and is updated when a newer version is out (Windows)
//   models    the models the agents use are updated to their newest version
//   stronger  the team moves to a stronger model when this PC can run one,
//             or to one that can use tools (web search, files, teammates)
//   study     every agent on the local AI studies its past work and your
//             feedback and writes lessons for its next tasks
// Progress goes out as "upgrade" events; the last run is kept in the config.

export const STEPS = ['internet', 'ollama', 'models', 'stronger', 'study'];
const WEEK_MS = 7 * 86400_000;

// Free space (GB) where Ollama keeps its models, or null when unknown.
function freeDiskGB() {
  try {
    const st = fs.statfsSync(process.env.OLLAMA_MODELS || os.homedir());
    return (st.bavail * st.bsize) / 1e9;
  } catch {
    return null;
  }
}

export class Upgrader extends EventEmitter {
  constructor({ config, runtime, host = null }) {
    super();
    this.config = config;
    this.runtime = runtime;
    this.host = host; // the local AI's host: it brings Ollama back up after an update
    this.steps = null; // the run in progress: [{ id, state, text, ... }]
  }

  get running() {
    return Boolean(this.steps);
  }

  // Ollama up again after an install or update (the host loads the model too).
  async startLocal(base) {
    if (this.host && this.host.enabled() && localBase(base) === this.host.url) {
      await this.host.restartAfterUpdate();
      return this.host.isUp();
    }
    return startOllama(base, { force: true });
  }

  localAgents() {
    return AGENTS.filter((a) => this.config.resolveBrain(a.id).provider === 'local');
  }

  // Agents on the team's main local AI (Ollama), not on another local app
  // added in the Local AIs window: model updates are for this one.
  mainAgents() {
    const main = localBase(this.config.data.localUrl);
    return this.localAgents().filter((a) => localBase(this.config.resolveBrain(a.id).baseUrl) === main);
  }

  // The models the agents use, most used first: [{ id, agents }].
  usedModels() {
    const counts = new Map();
    for (const a of this.mainAgents()) {
      const model = this.config.resolveBrain(a.id).model;
      if (model) counts.set(model, (counts.get(model) || 0) + 1);
    }
    return [...counts].map(([id, agents]) => ({ id, agents })).sort((a, b) => b.agents - a.agents);
  }

  // What a run would do now, for the upgrade window.
  async plan() {
    const d = this.config.data;
    const base = localBase(d.localUrl);
    const found = await detect(base);
    const installed = found?.kind === 'ollama' ? await listModels(base, 'ollama').catch(() => []) : [];
    const latest = found?.kind === 'ollama' || ollamaBinary() ? await latestOllamaVersion() : '';
    const models = await Promise.all(this.usedModels().map(async (m) => {
      const caps = found?.kind === 'ollama' ? await capabilities(base, m.id) : null;
      return { ...m, installed: installed.some((x) => x.id === m.id || x.id === `${m.id}:latest`), tools: caps ? caps.includes('tools') : null };
    }));
    const ramGB = os.totalmem() / 1024 ** 3;
    const main = this.teamModel();
    const toolsMissing = models.find((m) => m.id === main)?.tools === false;
    // a stronger recommended model that fits this PC (keeping image reading),
    // or any good one when the team's model can't use tools
    const rank = strength(main);
    const best = bestModelFor(ramGB, { vision: rank >= 0 && RECOMMENDED[rank].vision });
    const stronger = main && (rank >= 0 ? strength(best) > rank : toolsMissing) ? (rank >= 0 ? best : bestModelFor(ramGB)) : '';
    return {
      local: this.localAgents().length > 0,
      agents: this.localAgents().length,
      ramGB: Math.round(ramGB * 10) / 10,
      ollama: {
        running: found?.kind === 'ollama',
        other: found && found.kind !== 'ollama' ? found.kind : '',
        installed: Boolean(found?.kind === 'ollama' || ollamaBinary()),
        version: found?.version || '',
        latest,
        updatable: Boolean(found?.version && latest && olderVersion(found.version, latest)),
        canUpdate: process.platform === 'win32',
      },
      models,
      main,
      stronger: stronger ? { from: main, to: stronger, size: RECOMMENDED.find((m) => m.id === stronger)?.size || 0, toolsMissing } : null,
      offline: d.offline,
      webBoost: d.localWebBoost,
      study: this.studyAgents().length,
      options: d.upgradeOptions,
      auto: d.autoUpgrade,
      last: d.lastUpgrade,
      running: this.running,
      steps: this.steps,
    };
  }

  // The model the team uses by default (the one most agents use, if the
  // team default isn't local).
  teamModel() {
    const d = this.config.data;
    if (d.defaultProvider === 'local' && d.defaultModel) return d.defaultModel;
    return this.usedModels()[0]?.id || '';
  }

  // Agents on the local AI, not resting, with work to learn from.
  studyAgents() {
    return this.runtime.studyCandidates(this.localAgents().filter((a) => !this.config.agent(a.id).paused).map((a) => a.id));
  }

  // Runs the upgrade; resolves when it's done. options: which steps to run.
  async run(options = this.config.data.upgradeOptions) {
    if (this.running) throw new Error('upgrade.busy');
    const on = { ...this.config.data.upgradeOptions, ...options };
    this.steps = STEPS.map((id) => ({ id, state: on[id] ? 'waiting' : 'skipped', text: on[id] ? '' : 'upgrade.off' }));
    this.emit('upgrade', { steps: this.steps, running: true });
    try {
      for (const step of this.steps) {
        if (step.state === 'skipped') continue;
        this.set(step, 'running', `upgrade.${step.id}.running`);
        try {
          await this[step.id](step);
        } catch (err) {
          const known = /^(upgrade|local|err|conn)\./.test(err.message);
          this.set(step, 'failed', known ? err.message : 'upgrade.failed', { detail: known ? err.detail : err.message.slice(0, 300) });
        }
      }
    } finally {
      const summary = this.steps.map(({ id, state, text, vars }) => ({ id, state, text, vars }));
      this.config.data.lastUpgrade = { at: Date.now(), summary };
      this.config.save();
      this.steps = null;
      this.runtime.unlock('upgraded');
      this.emit('upgrade', { running: false, done: true, summary, at: this.config.data.lastUpgrade.at });
    }
    return this.config.data.lastUpgrade;
  }

  set(step, state, text, extra = {}) {
    Object.assign(step, { state, text, vars: undefined, detail: undefined, progress: undefined }, extra);
    this.emit('upgrade', { steps: this.steps, running: true });
  }

  // ---------- the steps ----------

  async internet(step) {
    const d = this.config.data;
    const changes = [];
    if (d.offline) changes.push('offline');
    // small local models do better with the web searched for them
    if (this.localAgents().length && !d.localWebBoost) changes.push('boost');
    if (changes.length) {
      this.config.update({ offline: false, ...(this.localAgents().length ? { localWebBoost: true } : {}) });
      this.emit('changed');
    }
    const test = await testOne('search', { config: this.config });
    if (test.ok) return this.set(step, 'done', changes.includes('offline') ? 'upgrade.internet.turnedOn' : 'upgrade.internet.ok', { vars: { n: test.found || 0 } });
    if (test.error === 'conn.searchFallback') return this.set(step, 'done', 'upgrade.internet.fallback', { vars: { n: test.found || 0 } });
    throw new Error('upgrade.internet.none');
  }

  async ollama(step) {
    const base = localBase(this.config.data.localUrl);
    let found = await detect(base);
    if (found && found.kind !== 'ollama') return this.set(step, 'skipped', 'upgrade.ollama.other');
    if (!found && !ollamaBinary()) {
      if (!this.localAgents().length) return this.set(step, 'skipped', 'upgrade.noLocal');
      if (process.platform !== 'win32') throw new Error('upgrade.ollama.install');
      this.set(step, 'running', 'upgrade.ollama.installing');
      await installOllama((line) => this.set(step, 'running', 'upgrade.ollama.installing', { detail: line }));
    }
    if (!found) {
      await this.startLocal(base);
      found = await detect(base);
      if (!found) throw new Error('err.localDown');
    }
    const latest = await latestOllamaVersion();
    if (!latest || !olderVersion(found.version, latest)) return this.set(step, 'done', 'upgrade.ollama.current', { vars: { version: found.version } });
    if (process.platform !== 'win32') return this.set(step, 'done', 'upgrade.ollama.manual', { vars: { version: found.version, latest } });
    this.set(step, 'running', 'upgrade.ollama.updating', { vars: { latest } });
    try {
      await installOllama((line) => this.set(step, 'running', 'upgrade.ollama.updating', { vars: { latest }, detail: line }), { upgrade: true });
    } catch {
      return this.set(step, 'done', 'upgrade.ollama.manual', { vars: { version: found.version, latest } });
    }
    await this.startLocal(base);
    const now = await detect(base);
    this.set(step, 'done', 'upgrade.ollama.updated', { vars: { version: now?.version || latest } });
  }

  async models(step) {
    const base = localBase(this.config.data.localUrl);
    const models = this.usedModels();
    if (!models.length) return this.set(step, 'skipped', 'upgrade.noLocal');
    if ((await detect(base))?.kind !== 'ollama') return this.set(step, 'skipped', 'upgrade.models.notOllama');
    const before = await listModels(base, 'ollama');
    const digest = (list, id) => list.find((x) => x.id === id || x.id === `${id}:latest`)?.digest || '';
    const updated = [];
    const failed = [];
    for (const [i, m] of models.entries()) {
      try {
        await this.pull(step, base, m.id, { n: i + 1, of: models.length });
        if (digest(before, m.id) !== digest(await listModels(base, 'ollama'), m.id)) updated.push(m.id);
      } catch (err) {
        // e.g. a model made on this PC, which isn't in Ollama's library
        failed.push(`${m.id} (${err.message.slice(0, 120)})`);
      }
    }
    if (failed.length === models.length) throw new Error(`upgrade.models.failed`);
    const text = updated.length ? 'upgrade.models.updated' : 'upgrade.models.current';
    this.set(step, 'done', text, { vars: { models: (updated.length ? updated : models.map((m) => m.id)).join(', ') }, detail: failed.length ? failed.join('; ') : undefined });
  }

  async stronger(step) {
    const plan = await this.plan();
    if (!plan.local) return this.set(step, 'skipped', 'upgrade.noLocal');
    if (!plan.stronger) return this.set(step, 'done', 'upgrade.stronger.best', { vars: { model: plan.main, ram: Math.round(plan.ramGB) } });
    if (!plan.ollama.running) return this.set(step, 'skipped', 'upgrade.models.notOllama');
    const { from, to, size } = plan.stronger;
    const free = freeDiskGB();
    if (free !== null && free < size * 1.2 + 1) {
      return this.set(step, 'failed', 'upgrade.stronger.noSpace', { vars: { to, need: Math.ceil(size * 1.2 + 1), free: Math.floor(free) } });
    }
    await this.pull(step, localBase(this.config.data.localUrl), to, { n: 1, of: 1 });
    // check it answers before the team moves over
    const test = await testAi({ provider: 'local', baseUrl: localBase(this.config.data.localUrl), model: to });
    if (!test.ok) throw new Error(test.error || 'upgrade.failed');
    // the team default moves; agents with a model of their own keep it
    if (this.config.data.defaultProvider === 'local' || this.config.data.defaultModel === from) this.config.update({ defaultModel: to });
    for (const a of AGENTS) {
      const own = this.config.agent(a.id);
      if (own.provider === 'local' && own.model === from) this.config.updateAgent(a.id, { model: to });
    }
    this.emit('changed');
    this.set(step, 'done', 'upgrade.stronger.moved', { vars: { from, to } });
  }

  async study(step) {
    const ids = this.studyAgents();
    if (!this.localAgents().length) return this.set(step, 'skipped', 'upgrade.noLocal');
    const created = this.runtime.startStudy(ids);
    const text = !created.length ? 'upgrade.study.nothing' : created.length === 1 ? 'upgrade.study.startedOne' : 'upgrade.study.started';
    this.set(step, 'done', text, { vars: { n: created.length, name: this.runtime.nameOf(created[0]?.agentId || '') } });
  }

  // A model download, with its progress on the step.
  async pull(step, base, model, { n, of }) {
    let last = 0;
    await pullModel(base, model, (p) => {
      if (Date.now() - last < 400) return;
      last = Date.now();
      this.set(step, 'running', 'upgrade.models.pulling', { vars: { model, n, of }, progress: p.total ? { completed: p.completed, total: p.total } : null, detail: p.status });
    });
  }

  // Weekly by itself (when switched on): once a week, while no agent is busy.
  maybeRunWeekly() {
    const d = this.config.data;
    if (!d.autoUpgrade || this.running || this.runtime.running.size) return;
    if (Date.now() - (d.lastUpgrade?.at || 0) < WEEK_MS) return;
    this.run().catch((err) => console.warn(`Weekly upgrade failed: ${err.message}`));
  }
}
