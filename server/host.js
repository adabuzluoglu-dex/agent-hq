import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { AGENTS } from './agents.js';
import {
  OLLAMA_DOWNLOAD, RECOMMENDED, detect, engineSignature, hasModel, installOllama, isLocalHost, isMemoryError, keepAliveValue, lastStartError, latestOllamaVersion, listModels, loadedModels, localBase, modelInfo,
  noteGpus, olderVersion, ollamaBinary, ollamaMessage, ownEngine, pullModel, runOptions, setStartDefaults, startOllama, startSettings, stopOllama, suggestedModel, takeOverOllama, thinkFor, thinkRefused, unloadModel, warmUp,
} from './local.js';
import { engineState, holdEngine, modelTurn, setEngine } from './providers.js';
import { contextSteps } from './speed.js';
import { freeDiskGB, gpuInfo, memoryInfo } from './system.js';
import { typesAt } from '../public/js/localtypes.js';

// The host of the AI on this PC. Agent HQ doesn't wait for the user to start
// their local AI: from the moment it opens, the host
//   - finds the local AI at its address, and starts Ollama when it's
//     installed but not running (waiting as long as a cold start takes),
//   - picks a model when none was chosen yet and one is installed,
//   - loads the team's model into memory, so the first task starts at once,
//   - keeps watching: an AI that stops is started again, a model installed
//     or removed outside Agent HQ is noticed,
//   - and says at every moment where things stand (the "host" event), so the
//     screens never have to guess why nothing happens.
// Tasks for the local AI wait while it comes up (runtime.js asks blocks()).
// It also downloads models (state.pulls has the progress) and does the whole
// first-time setup in one go: install Ollama, start it, download the model
// for this PC and load it (state.setup has the step).
//
// state.phase:
//   checking      just opened: looking for the local AI
//   starting      Ollama was started and hasn't answered yet (state.waited seconds)
//   notInstalled  nothing answers and Ollama isn't on this PC
//   down          nothing answers (Ollama didn't start, or the AI is on another PC)
//   needsKey      it answers, but wants an API key
//   noModel       it runs, but no model is downloaded
//   modelMissing  it runs, but the team's model isn't downloaded
//   loading       the team's model is being loaded into memory
//   loadFailed    the model couldn't be loaded (state.memory: it doesn't fit)
//   ready         it runs and the team's model is there

const WATCH_MS = 15_000;
const START_WAIT_MS = 90_000;
const RELOAD_AFTER_FAIL_MS = 5 * 60_000;
const TAKEOVER_RETRY_MS = 30 * 60_000; // a takeover that didn't work is tried again after this, then twice as long… (or by hand)
const TAKEOVER_TRIES = 3; // after so many it's only tried by hand (the doctor's "Start", Restart)
// the engine answers in these phases
const UP = new Set(['needsKey', 'noModel', 'modelMissing', 'loading', 'loadFailed', 'ready']);

const sameModel = (a, b) => a === b || `${a}:latest` === b || a === `${b}:latest`;
const isLoaded = (loaded, model) => loaded.some((m) => sameModel(m.id, model));

// After the last try to take Ollama over (host.takeover, or null): try now?
// (pure: the checks call it) Again after TAKEOVER_RETRY_MS, then twice that…,
// never by itself when it can't work or after TAKEOVER_TRIES.
export function takeoverDue(last, { force = false, now = Date.now() } = {}) {
  if (force || !last || last.ok) return true;
  const fails = last.fails || 1;
  if (last.permanent || fails >= TAKEOVER_TRIES) return false;
  return now - last.at > TAKEOVER_RETRY_MS * 2 ** (fails - 1);
}

export class LocalHost extends EventEmitter {
  constructor({ config, dataDir }) {
    super();
    this.config = config;
    this.dataDir = dataDir;
    this.logFile = path.join(dataDir, 'ollama.log');
    this.busy = null; // the bring-up in progress
    this.timer = null;
    this.failed = null; // { model, at }: a load that didn't work isn't repeated every few seconds
    this.warmed = ''; // the model that was loaded into memory at least once
    // whoever starts Ollama (the host, the setup, the upgrade) starts it the same way
    setStartDefaults(() => ({ logFile: this.logFile, parallel: Number(config.data.localParallel) || 0, waitMs: START_WAIT_MS, flash: config.data.localFlash !== false, kvCache: config.data.localKvCache || '' }));
    // one model in memory on this PC's Ollama (providers.js): where it is, how a model is loaded there
    setEngine({
      base: this.url,
      keepAlive: () => keepAliveValue(this.config.data.localKeepAlive),
      optionsFor: (model) => this.optionsFor(model),
      // a model that couldn't be loaded when it was its turn (the one before was loaded back)
      onError: (model, error) => {
        this.set({ error: `${model}: ${String(error || '').slice(0, 280)}`, switchError: { model, error: String(error || '').slice(0, 300), memory: isMemoryError(error), at: Date.now() } });
        this.emit('switchFailed', { model, error });
        this.refreshLoaded();
      },
      onSwitch: () => this.refreshLoaded(),
    });
    this.takeover = null; // the last try to take over an Ollama another program started: { ok, error, at, took }
    this.tuning = false; // the speed tuning runs (it starts Ollama again itself)
    this.state = {
      phase: 'checking',
      url: this.url,
      kind: null, // 'ollama' | 'openai'
      app: '', // "Ollama", "LM Studio"…
      version: '',
      installed: Boolean(ollamaBinary()), // Ollama is on this PC
      ours: false, // Agent HQ started it (so it can restart and stop it)
      model: '',
      models: [], // downloaded models
      loaded: [], // in memory now: [{ id, sizeGB, vramGB, until }]
      error: '',
      memory: false, // the error is "doesn't fit in memory"
      waited: 0,
      loadMs: 0,
      since: Date.now(),
      pulls: [], // downloads in progress: [{ model, status, completed, total }]
      pullError: null, // the last download that failed: { model, error, at }
      setup: null, // the one-click setup: { step: 'install' | 'start' | 'download' | 'load' | 'done' | 'failed', detail, model, error, at }
      takeover: null, // taking over an Ollama another program started: { ok, error, at, took: { pid, name, app } }
      switchError: null, // the last model that couldn't be loaded in its turn: { model, error, memory, at }
      turn: null, // whose turn it is on this PC's Ollama, and who waits (providers.js: turnView)
    };
    // (the screens follow the turn: a model swapped in, models waiting, a restart or the speed tuning holding it)
    setEngine({ onTurn: (turn) => this.set({ turn }) });
    this.pulls = new Map(); // model -> { model, status, completed, total, ctrl }
    this.setupRun = null;
  }

  get url() {
    return localBase(this.config.data.localUrl);
  }

  // Is anyone on the local AI at all? (always, once every agent is)
  enabled() {
    return this.config.generalBrain().provider === 'local' || AGENTS.some((a) => this.config.resolveBrain(a.id).provider === 'local');
  }

  // The model the team works with.
  teamModel() {
    const main = this.config.generalBrain();
    if (main.provider === 'local') return main.model || '';
    // the team's default is something else: the model most local agents use
    const counts = new Map();
    for (const a of AGENTS) {
      const b = this.config.resolveBrain(a.id);
      if (b.provider === 'local' && b.model && localBase(b.baseUrl) === this.url) counts.set(b.model, (counts.get(b.model) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }

  status() {
    const s = this.state;
    const pick = suggestedModel();
    return {
      ...s,
      enabled: this.enabled(),
      autoStart: this.config.data.localAutoStart !== false,
      here: isLocalHost(s.url), // on this PC (not another computer on the network)
      canInstall: process.platform === 'win32',
      // the model for this PC, and a smaller one when the team's doesn't fit
      suggested: { id: pick, size: RECOMMENDED.find((m) => m.id === pick)?.size || 0 },
      smaller: s.phase === 'loadFailed' && s.memory ? smaller(s.model, { suggested: pick }) : '',
    };
  }

  set(patch) {
    const before = this.state.phase;
    const next = { ...this.state, ...patch };
    if (next.phase !== before) next.since = Date.now();
    // only tell the screens when something they show has changed
    const changed = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next;
    if (changed) this.emit('state', this.status(), before);
    return this.state;
  }

  // Starts looking after the local AI: now, and every few seconds from here on.
  start() {
    if (this.timer) return;
    // (the graphics cards decide which model suits this PC: known before any is picked)
    this.cards = gpuInfo().then(noteGpus).catch(() => null);
    this.ensure().then(() => this.firstStart()).catch(() => {});
    this.timer = setInterval(() => this.watch().catch(() => {}), WATCH_MS);
    this.timer.unref?.();
  }

  // Brings the local AI up (start, model, memory); one at a time.
  //   force: also when starting by itself is switched off, or a start just failed
  //   load:  false leaves the model out of memory
  ensure(opts = {}) {
    if (!this.enabled()) return Promise.resolve(this.state);
    if (this.busy) {
      // asked again while it's busy (settings changed meanwhile): once more when it's done
      this.again = { ...(this.again || {}), ...opts };
      return this.busy;
    }
    this.busy = this.bringUp(opts)
      .catch((err) => this.set({ phase: UP.has(this.state.phase) ? this.state.phase : 'down', error: String(err?.message || err).slice(0, 300) }))
      .finally(() => {
        this.busy = null;
        if (this.again) {
          const next = this.again;
          this.again = null;
          this.ensure(next);
        }
      });
    return this.busy;
  }

  async bringUp({ force = false, load = true } = {}) {
    const d = this.config.data;
    const base = this.url;
    const apiKey = this.config.localAiAt(base)?.apiKey || '';
    if (base !== this.state.url) {
      this.set({ url: base, phase: 'checking', kind: null, models: [], loaded: [], error: '', ours: false, takeover: null });
      setEngine({ base });
      this.takeover = null;
    }
    let found = await detect(base, { apiKey });
    // an Ollama on this PC that another program started: taken over (stopped and started
    // again by Agent HQ), so flash attention, the memory type and agents at once work
    if (found?.kind === 'ollama' && this.wantsTakeover(base, { force })) {
      await this.takeOver(base);
      found = await detect(base, { apiKey });
    }
    // (model turns are for Ollama: another local AI app keeps as many models as it likes)
    if (found) setEngine({ kind: found.kind });
    const installed = Boolean(ollamaBinary());
    if (!found) {
      const gone = { kind: null, version: '', models: [], loaded: [], ours: false, installed, memory: false };
      if (!isLocalHost(base)) return this.set({ ...gone, phase: 'down', error: '' });
      if (!installed) return this.set({ ...gone, phase: 'notInstalled', error: '' });
      if (d.localAutoStart === false && !force) return this.set({ ...gone, phase: 'down', error: '' });
      this.set({ ...gone, phase: 'starting', waited: 0, error: '' });
      const ok = await startOllama(base, { force, onWait: (sec) => this.set({ waited: sec }) });
      found = ok ? await detect(base, { apiKey }) : null;
      if (!found) return this.set({ ...gone, phase: 'down', error: lastStartError() || (this.takeover && !this.takeover.ok ? this.takeover.error : '') });
    }
    const common = {
      kind: found.kind,
      version: found.version || '',
      app: appName(found.kind, base),
      ours: ownEngine()?.url === base,
      takeover: this.takeover,
      installed: installed || found.kind === 'ollama',
      error: '',
      memory: false,
      waited: 0,
    };
    if (found.needsKey) return this.set({ ...common, phase: 'needsKey', models: [], loaded: [] });
    const models = await listModels(base, found.kind, { apiKey }).catch(() => []);
    const ids = models.map((m) => m.id);
    let model = this.teamModel();
    // nothing chosen yet, but models are there: take the best one for this PC
    if (!model && ids.length && this.config.generalBrain().provider === 'local') {
      model = await pickModel(base, found.kind, models);
      if (model) {
        this.config.update({ defaultModel: model });
        this.emit('picked', model);
      }
    }
    if (!ids.length) return this.set({ ...common, phase: 'noModel', model, models: ids, loaded: [] });
    if (!model || !hasModel(models, model)) return this.set({ ...common, phase: 'modelMissing', model, models: ids, loaded: found.kind === 'ollama' ? await loadedModels(base) : [] });
    if (found.kind !== 'ollama') return this.set({ ...common, phase: 'ready', model, models: ids, loaded: [] });
    // into memory, so the first task doesn't wait for it
    let loaded = await loadedModels(base);
    const wanted = load && d.localPreload !== false;
    const failedLately = this.failed && this.failed.model === model && Date.now() - this.failed.at < RELOAD_AFTER_FAIL_MS && !force;
    // in memory, but loaded another way than Agent HQ uses it (by another program, or before a
    // setting changed)? Then it's loaded our way now, and not in the middle of the first task.
    const mine = loaded.find((m) => sameModel(m.id, model));
    const ours = wanted && mine?.ctx ? await this.optionsFor(model, base) : null;
    const refit = ours && mine.ctx !== ours.num_ctx && this.refitted !== `${model} ${mine.ctx}` ? `${model} ${mine.ctx}` : '';
    // one model in memory: the team's isn't loaded next to another one, nor while another
    // model's work runs or waits (that work loads its own model, in its turn)
    const engine = engineState();
    const elsewhere = isLocalHost(base) && (loaded.some((m) => !sameModel(m.id, model)) || engine.busy || engine.held || engine.waiting.some((m) => !sameModel(m, model)));
    if (refit && !elsewhere) this.refitted = refit;
    if (wanted && (!mine || refit) && !elsewhere) {
      if (failedLately) return this.set({ ...common, phase: 'loadFailed', model, models: ids, loaded, error: this.failed.error, memory: this.failed.memory });
      // (a model that was loaded and left memory by itself after a quiet spell loads again with its next task)
      if (!refit && this.state.phase === 'ready' && this.warmed === model && !force) return this.set({ ...common, phase: 'ready', model, models: ids, loaded });
      this.set({ ...common, phase: 'loading', model, models: ids, loaded });
      // (in the model's turn: if other work came in meanwhile, it goes first and loads its own)
      const turnOf = await modelTurn(model, { signal: AbortSignal.timeout(3000), label: '🧠' }).catch(() => null);
      if (!turnOf) return this.set({ ...common, phase: 'ready', model, models: ids, loaded: await loadedModels(base) });
      const res = await this.loadFitting(base, model).finally(() => turnOf());
      if (!res.ok) {
        // gone while loading? then it's down, and the next look starts it again
        if (!(await detect(base, { apiKey }))) return this.set({ ...common, phase: 'down', kind: null, models: [], loaded: [], error: res.error });
        this.failed = { model, at: Date.now(), error: res.error, memory: isMemoryError(res.error) };
        return this.set({ ...common, phase: 'loadFailed', model, models: ids, loaded: await loadedModels(base), error: res.error, memory: this.failed.memory });
      }
      this.failed = null;
      this.warmed = model;
      loaded = await loadedModels(base);
      return this.set({ ...common, phase: 'ready', model, models: ids, loaded, loadMs: res.ms });
    }
    if (isLoaded(loaded, model)) {
      this.failed = null;
      this.warmed = model;
    }
    return this.set({ ...common, phase: 'ready', model, models: ids, loaded });
  }

  // The options every request to a model is made with (local.js: runOptions).
  optionsFor(model, base = this.url) {
    return runOptions(base, model, this.config.loadSettings(model));
  }

  // ---------- an Ollama of our own ----------

  // Should the Ollama at this address be taken over now? Only Ollama on this
  // PC that Agent HQ didn't start, with "start the local AI with Agent HQ" on,
  // while nothing runs on it (force: the user asked, or the doctor's "Start").
  // A try that didn't work isn't repeated soon (every try stops the Ollama
  // there for a moment), and not at all by itself when it can't work (a
  // service, another user's Ollama, a program that starts it again at once)
  // or after TAKEOVER_TRIES: then the Ollama there is used as it is.
  wantsTakeover(base = this.url, { force = false } = {}) {
    if (!isLocalHost(base) || ownEngine()?.url === base || this.config.data.localAutoStart === false || this.tuning || this.closing) return false;
    if (!ollamaBinary()) return false;
    if (engineState().busy) return false;
    return takeoverDue(this.takeover, { force });
  }

  // Takes over the Ollama another program started (the Ollama app, a command
  // window): it's stopped and started again by Agent HQ (local.js:
  // takeOverOllama), with the user's own Ollama settings and Agent HQ's. What
  // didn't work is said (state.takeover, the doctor), never passed over.
  async takeOver(base = this.url) {
    const release = await holdEngine({ why: 'takeover' }); // (answers in the middle finish first)
    try {
      this.set({ phase: 'starting', waited: 0, loaded: [], error: '' });
      const res = await takeOverOllama(base, { onWait: (sec) => this.set({ waited: sec }) });
      this.takeover = {
        ok: Boolean(res.ok),
        error: res.ok ? '' : String(res.error || '').slice(0, 400),
        at: Date.now(),
        took: res.took || null,
        permanent: !res.ok && Boolean(res.permanent), // (not tried again by itself: only by hand)
        service: Boolean(res.service),
        fails: res.ok ? 0 : (this.takeover?.ok === false ? this.takeover.fails || 1 : 0) + 1,
      };
      this.warmed = '';
      this.refitted = '';
      this.set({ takeover: this.takeover, ours: ownEngine()?.url === base });
      if (res.ok) this.emit('takenOver', res.took);
      else console.warn(`Agent HQ couldn't take over the Ollama that was running: ${this.takeover.error}`);
      return this.takeover;
    } finally {
      release();
    }
  }

  // Do Ollama's start settings (flash attention, the memory type of the text a
  // model reads, agents at once) still match the ones it runs with?
  engineCurrent() {
    const mine = ownEngine();
    return !mine || mine.url !== this.url || mine.sig === engineSignature(startSettings());
  }

  // Those settings changed: Ollama starts again with them (they only take
  // effect at a start). Answers that are being written finish first, and no
  // new one starts meanwhile; tasks carry on afterwards. While the speed
  // tuning runs (it starts Ollama again itself) it waits for the next look.
  // Not for an Ollama Agent HQ didn't start, nor one on another computer.
  applyEngineSettings() {
    if (this.engineCurrent() || this.tuning || this.closing) return Promise.resolve(false);
    this.applying ||= (async () => {
      try {
        if (this.busy) await this.busy.catch(() => {});
        if (this.engineCurrent()) return false;
        await this.restart();
        return true;
      } finally {
        this.applying = null;
      }
    })();
    return this.applying;
  }

  // What's in memory now, for the screens.
  async refreshLoaded() {
    if (this.state.kind !== 'ollama') return;
    this.set({ loaded: await loadedModels(this.url) });
  }

  // Loads a model into memory the way it's used. When it doesn't fit with
  // the context of the settings, smaller contexts are tried: a model that
  // reads less at once is better than one that doesn't run. What fits is
  // kept as its (provisional) speed profile until the speed tuning measures.
  async loadFitting(base, model) {
    const keep = this.config.data.localKeepAlive;
    const options = await this.optionsFor(model, base);
    let res = await warmUp(base, model, keep, { options });
    if (res.ok || !isMemoryError(res.error)) return res;
    for (const ctx of [...contextSteps(options.num_ctx).slice(1), 4096].filter((c) => c < options.num_ctx)) {
      const smaller = await warmUp(base, model, keep, { options: { ...options, num_ctx: ctx } });
      if (smaller.ok) {
        this.config.setSpeed(model, { ...(this.config.speedOf(model) || {}), ctx, provisional: true, at: Date.now(), wanted: this.config.data.localContext, fittedFrom: options.num_ctx });
        this.emit('fitted', { model, ctx, from: options.num_ctx });
        return smaller;
      }
      if (!isMemoryError(smaller.error)) break;
      res = smaller;
    }
    return res;
  }

  // Every few seconds: is it still there, and is the picture still right?
  async watch() {
    if (this.busy || !this.enabled()) return;
    const base = this.url;
    const { phase } = this.state;
    if (base !== this.state.url) return void this.ensure();
    const found = await detect(base, { apiKey: this.config.localAiAt(base)?.apiKey || '' });
    if (this.busy) return;
    if (!found) {
      if (UP.has(phase)) {
        this.set({ phase: 'down', kind: null, loaded: [], ours: false, error: '' });
        this.emit('lost');
      }
      return void this.ensure(); // starts it again (startOllama paces itself)
    }
    if (phase !== 'ready' || this.teamModel() !== this.state.model) return void this.ensure();
    // another program started Ollama again meanwhile (or it was busy at the last look): taken over now
    if (found.kind === 'ollama' && this.wantsTakeover(base)) return void this.ensure();
    // its start settings changed and it couldn't start again then: now, if nothing runs
    if (!this.engineCurrent() && !engineState().busy) return void this.applyEngineSettings();
    // ready: models in memory, and models downloaded or removed meanwhile
    const [loaded, models] = await Promise.all([
      found.kind === 'ollama' ? loadedModels(base) : [],
      listModels(base, found.kind, { apiKey: this.config.localAiAt(base)?.apiKey || '' }).catch(() => null),
    ]);
    if (this.busy) return;
    if (models && !hasModel(models, this.state.model)) return void this.ensure();
    this.set({ loaded, ...(models ? { models: models.map((m) => m.id) } : {}) });
  }

  // Does the local AI answer right now?
  isUp() {
    return UP.has(this.state.phase);
  }

  // Why an agent with this brain can't start a task right now (a phase), or
  // null when it can. Its task stays in the queue meanwhile.
  blocks(brain) {
    if (brain.provider !== 'local' || localBase(brain.baseUrl) !== this.state.url) return null;
    const { phase, model, models } = this.state;
    if (!UP.has(phase) || phase === 'needsKey') return phase;
    if (!brain.model) return null; // "no model chosen" is said elsewhere
    if (sameModel(brain.model, model)) return phase === 'ready' ? null : phase;
    // an agent with a model of its own: it must be downloaded
    return models.some((id) => sameModel(id, brain.model)) ? null : 'modelMissing';
  }

  // Waits until the bring-up in progress (and one asked for meanwhile) is over.
  async settle() {
    while (this.busy) await this.busy.catch(() => {});
    return this.state;
  }

  // ---------- downloading models ----------

  // Downloads a model; a missing team model is loaded once it's there.
  // Returns false when it's being downloaded already.
  pull(model) {
    if (this.pulls.has(model)) return false;
    const ctrl = new AbortController();
    const job = { model, status: '', completed: 0, total: 0, at: Date.now(), ctrl };
    this.pulls.set(model, job);
    this.set({ pullError: this.state.pullError?.model === model ? null : this.state.pullError });
    this.showPulls();
    let shown = 0;
    job.done = pullModel(this.url, model, (p) => {
      Object.assign(job, { status: p.status, completed: p.completed, total: p.total });
      this.emit('pull', { model, ...p });
      if (Date.now() - shown < 500) return;
      shown = Date.now();
      this.showPulls();
    }, ctrl.signal)
      .then(() => {
        this.pulls.delete(model);
        this.showPulls();
        this.emit('pull', { model, done: true });
        this.ensure(); // a model that was missing is there now
        return true;
      })
      .catch((err) => {
        this.pulls.delete(model);
        const cancelled = ctrl.signal.aborted;
        const error = ollamaMessage(err).slice(0, 300);
        this.showPulls(cancelled ? null : { model, error, at: Date.now() });
        this.emit('pull', cancelled ? { model, cancelled: true } : { model, error });
        return false;
      });
    return true;
  }

  cancelPull(model) {
    const job = this.pulls.get(model);
    if (job) job.ctrl.abort();
    return Boolean(job);
  }

  showPulls(failed) {
    this.set({ pulls: [...this.pulls.values()].map(({ ctrl, done, ...job }) => job), ...(failed ? { pullError: failed } : {}) });
  }

  // The first time Agent HQ starts, everything it needs is set up by itself:
  // Ollama installed and started, the model for this PC downloaded and
  // loaded (the one-click setup, without the click). It's shown in the setup
  // window and here; Stop in the window or Settings › "Set up by itself"
  // (autoSetup) stop it. Only once: after that it's the user's to start.
  async firstStart() {
    const c = this.config.data;
    if (c.autoSetup === false || c.autoSetupAt || process.env.CI || process.env.AGENTHQ_NO_AUTOSETUP) return false;
    await this.settle();
    const phase = this.state.phase;
    // (another local AI app the user chose, or one that wants a key: theirs to set up)
    if (!['notInstalled', 'noModel', 'modelMissing'].includes(phase) || this.state.kind === 'openai') {
      if (phase === 'ready') this.markFirstStart();
      return false;
    }
    this.markFirstStart();
    this.emit('firstStart', { phase });
    return this.setup('');
  }

  markFirstStart() {
    this.config.data.autoSetupAt = Date.now();
    this.config.save();
  }

  // ---------- the one-click setup ----------

  // Everything a new user needs, in one go: Ollama installed (Windows) and
  // started, the model for this PC downloaded, and loaded into memory.
  // state.setup says which step it's at; a problem ends it with the reason.
  //   model: the model the user chose ('' = the one that suits this PC)
  setup(model = '') {
    this.setupRun ||= this.runSetup(model).finally(() => {
      this.setupRun = null;
    });
    return this.setupRun;
  }

  async runSetup(chosen = '') {
    const step = (s) => this.set({ setup: { detail: '', model: '', error: '', ...s, at: Date.now() } });
    try {
      step({ step: 'start' });
      noteGpus(await gpuInfo().catch(() => []));
      await this.settle();
      await this.ensure({ force: true });
      await this.settle();
      if (this.state.phase === 'notInstalled') {
        if (process.platform !== 'win32') throw new Error('local.installManual');
        step({ step: 'install' });
        try {
          await installOllama((line) => step({ step: 'install', detail: line }), {
            // (no winget: Ollama's installer is downloaded, then run)
            onFetch: ({ done, total }) => step({ step: 'fetch', done, total }),
            onInstaller: () => step({ step: 'installer' }),
          });
        } catch (err) {
          if (!/^local\.(noWinget|installByHand)$/.test(err.message)) throw err;
          // winget isn't on this PC or couldn't: the user runs the installer
          // from ollama.com, and the setup goes on by itself once it's there
          step({ step: 'byHand', url: OLLAMA_DOWNLOAD, error: err.message });
          if (!(await this.waitForInstall())) throw new Error('local.installByHand');
        }
        this.set({ installed: Boolean(ollamaBinary()) });
        step({ step: 'start' });
        await this.ensure({ force: true });
        await this.settle();
      }
      if (!this.isUp()) throw Object.assign(new Error(this.state.phase === 'notInstalled' ? 'local.installFailed' : 'err.localDown'), { detail: this.state.error });
      if (this.state.phase === 'needsKey') throw new Error('err.localKey');
      // the model the user chose becomes the team's (downloaded below when it isn't here)
      if (chosen && !sameModel(chosen, this.teamModel())) {
        this.config.update({ defaultModel: chosen });
        this.failed = null;
        await this.ensure({ force: true });
        await this.settle();
      }
      if (this.state.phase === 'noModel' || this.state.phase === 'modelMissing') {
        // the team's own missing model, or the one that suits this PC
        const model = this.state.phase === 'modelMissing' && this.state.model ? this.state.model : suggestedModel();
        step({ step: 'download', model });
        this.pull(model);
        const ok = await this.pulls.get(model)?.done;
        if (!ok) throw Object.assign(new Error('host.downloadFailed'), { detail: this.state.pullError?.error || '' });
        if (!this.teamModel() && this.config.generalBrain().provider === 'local') this.config.update({ defaultModel: model });
        step({ step: 'load', model });
        await this.settle();
        await this.ensure({ force: true });
        await this.settle();
      }
      if (this.state.phase === 'loadFailed') throw Object.assign(new Error(this.state.memory ? 'host.noMemory' : 'host.loadFailed'), { detail: this.state.error });
      if (this.state.phase !== 'ready') throw Object.assign(new Error('host.failed'), { detail: this.state.error });
      step({ step: 'done', model: this.state.model });
      return true;
    } catch (err) {
      step({ step: 'failed', error: /^(host|local|err)\./.test(err.message) ? err.message : 'host.failed', detail: String(err.detail || (/^(host|local|err)\./.test(err.message) ? '' : err.message)).slice(0, 400) });
      return false;
    }
  }

  // While the user installs Ollama by hand: true once it's on this PC (or
  // already running: its installer starts it), false after `ms`.
  async waitForInstall(ms = 30 * 60_000) {
    const until = Date.now() + ms;
    while (Date.now() < until && !this.closing) {
      if (ollamaBinary() || (await detect(localBase(this.config.data.localUrl)))) return true;
      await new Promise((r) => setTimeout(r, 3000));
    }
    return false;
  }

  // A question to one model, straight away (the "Try it" box): { ok, text, tps, ms, loadMs, error }.
  async ask(model, prompt) {
    const s = this.state;
    if (!this.isUp() || s.phase === 'needsKey') return { ok: false, error: 'err.localDown' };
    const apiKey = this.config.localAiAt(s.url)?.apiKey || '';
    const headers = { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
    const started = Date.now();
    try {
      if (s.kind === 'ollama') {
        const caps = (await modelInfo(s.url, model)).capabilities;
        // thinking as the user chose it (the team's), for one answer: 'auto' plans no task here
        const think = this.thinkOf(model, caps);
        const body = { model, stream: false, keep_alive: keepAliveValue(this.config.data.localKeepAlive), options: { ...(await this.optionsFor(model, s.url)), num_predict: 600 }, messages: [{ role: 'user', content: prompt }] };
        const signal = AbortSignal.timeout(300_000);
        // (one model in memory: in its turn)
        const release = await modelTurn(model, { signal, label: '💬' });
        let res;
        let text;
        try {
          res = await fetch(`${s.url}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ ...body, ...(think === undefined ? {} : { think }) }), signal });
          text = await res.text();
          // (an Ollama that won't take "think": asked without it)
          if (!res.ok && think !== undefined && res.status === 400 && thinkRefused(text)) {
            res = await fetch(`${s.url}/api/chat`, { method: 'POST', headers, body: JSON.stringify(body), signal });
            text = await res.text();
          }
        } finally {
          release();
        }
        if (!res.ok) return { ok: false, error: isMemoryError(text) ? 'host.noMemory' : 'host.failed', detail: ollamaMessage(new Error(text)), ms: Date.now() - started };
        const data = JSON.parse(text);
        const sec = (Number(data.eval_duration) || 0) / 1e9;
        this.set({ loaded: await loadedModels(s.url) });
        return {
          ok: true,
          text: String(data.message?.content || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim(),
          tps: data.eval_count >= 8 && sec > 0.05 ? Math.round((data.eval_count / sec) * 10) / 10 : 0,
          loadMs: Math.round((Number(data.load_duration) || 0) / 1e6),
          ms: Date.now() - started,
        };
      }
      const res = await fetch(`${s.url}/v1/chat/completions`, { method: 'POST', headers, body: JSON.stringify({ model, max_tokens: 600, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(300_000) });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: 'host.failed', detail: ollamaMessage(new Error(text)), ms: Date.now() - started };
      return { ok: true, text: String(JSON.parse(text).choices?.[0]?.message?.content || '').trim(), tps: 0, loadMs: 0, ms: Date.now() - started };
    } catch (err) {
      // (its turn came, but it couldn't be loaded: the model before it is back in memory)
      if (err.key === 'err.localMemory' || err.key === 'err.overloaded') return { ok: false, error: err.key === 'err.localMemory' ? 'host.noMemory' : 'host.loadFailed', detail: String(err.detail || '').slice(0, 300), ms: Date.now() - started };
      return { ok: false, error: err.name === 'TimeoutError' ? 'err.localSlow' : 'err.localDown', detail: String(err.cause?.code || err.message).slice(0, 200), ms: Date.now() - started };
    }
  }

  // Whether a single answer of a model thinks: by the team's thinking setting
  // (local.js: thinkFor), as one step that isn't the plan of a task.
  thinkOf(model, capabilities) {
    const brain = this.config.generalBrain();
    return thinkFor({ effort: brain.effort, capabilities, helps: this.thinkHelps?.(model) || '' });
  }

  // Makes a model the team's; it's downloaded first when it isn't on this PC.
  async use(model) {
    this.config.update({ defaultModel: model });
    this.failed = null;
    await this.settle();
    await this.ensure({ force: true });
    await this.settle();
    if (this.state.phase === 'modelMissing' && sameModel(this.state.model, model)) this.pull(model);
    return this.state;
  }

  // Stops and starts the local AI (only one Agent HQ started itself).
  //   load: false leaves the model out of memory (the speed tuning loads it its own way)
  // An Ollama on this PC that another program started is taken over (local.js).
  // Answers that are being written finish first; none starts meanwhile.
  async restart({ load = true } = {}) {
    if (this.busy) await this.busy.catch(() => {});
    const release = await holdEngine({ why: 'restart' });
    try {
      if (ownEngine()) {
        this.set({ phase: 'starting', loaded: [], waited: 0, error: '' });
        await stopOllama();
      } else this.takeover = null; // (tried again now)
      this.failed = null;
      this.warmed = '';
      await this.ensure({ force: true, load: false });
      await this.settle();
    } finally {
      release();
    }
    // the model goes into memory in its turn (the work waiting now first)
    if (load) await this.ensure({ force: true });
    return this.settle();
  }

  // Ollama was installed or updated: start it and load the model again.
  async restartAfterUpdate() {
    if (this.busy) await this.busy.catch(() => {});
    this.failed = null;
    this.warmed = '';
    this.set({ installed: Boolean(ollamaBinary()) });
    return this.ensure({ force: true });
  }

  // Loads a model into memory now, or takes it out.
  // (one model in memory: it waits for its turn, and the others leave memory first)
  async load(model) {
    const release = await modelTurn(model, { label: '🧠' });
    let res;
    try {
      res = sameModel(model, this.state.model)
        ? await this.loadFitting(this.url, model)
        : await warmUp(this.url, model, this.config.data.localKeepAlive, { options: await this.optionsFor(model) });
    } finally {
      release();
    }
    if (sameModel(model, this.state.model)) this.failed = res.ok ? null : { model, at: Date.now(), error: res.error, memory: isMemoryError(res.error) };
    if (res.ok && sameModel(model, this.state.model)) this.warmed = this.state.model;
    this.set({ loaded: await loadedModels(this.url) });
    if (!res.ok) throw Object.assign(new Error(isMemoryError(res.error) ? 'host.noMemory' : 'host.loadFailed'), { detail: res.error });
    this.ensure();
    return res;
  }

  async unload(model) {
    const ok = await unloadModel(this.url, model);
    this.set({ loaded: await loadedModels(this.url) });
    return ok;
  }

  // Agent HQ is closing: the models leave memory, and an Ollama it started stops.
  async shutdown() {
    this.closing = true;
    clearInterval(this.timer);
    this.timer = null;
    if (!ownEngine()) return;
    try {
      const loaded = await loadedModels(this.url);
      await Promise.race([Promise.all(loaded.map((m) => unloadModel(this.url, m.id))), new Promise((r) => setTimeout(r, 3000))]);
    } catch {
      // closing anyway
    }
    await stopOllama();
  }

  // ---------- the Local AI page ----------

  // Everything the Local AI page shows: the host, this PC, and every model
  // downloaded here with what it is, what it can do, whether it's in memory,
  // who uses it and how fast it ran in its speed test.
  async overview() {
    const s = this.state;
    const up = UP.has(s.phase) && s.phase !== 'needsKey';
    const apiKey = this.config.localAiAt(s.url)?.apiKey || '';
    const [hardware, list, loaded] = await Promise.all([
      this.hardware(),
      up ? listModels(s.url, s.kind, { apiKey }).catch(() => []) : [],
      up && s.kind === 'ollama' ? loadedModels(s.url) : [],
    ]);
    const bench = this.config.data.modelBench || {};
    const users = (id) => AGENTS.filter((a) => {
      const b = this.config.resolveBrain(a.id);
      return localBase(b.baseUrl) === s.url && sameModel(b.model, id);
    }).map((a) => a.id);
    const models = await Promise.all(list.map(async (m) => {
      const info = s.kind === 'ollama' ? await modelInfo(s.url, m.id) : { capabilities: null, contextLength: 0, family: '', params: '', quantization: '' };
      const inMemory = loaded.find((x) => sameModel(x.id, m.id)) || null;
      return {
        id: m.id,
        size: m.size || 0,
        params: info.params || m.params || '',
        quantization: info.quantization || '',
        family: info.family || '',
        contextLength: info.contextLength || 0,
        tools: info.capabilities ? info.capabilities.includes('tools') : null,
        vision: info.capabilities ? info.capabilities.includes('vision') : null,
        thinking: info.capabilities ? info.capabilities.includes('thinking') : null,
        embedding: info.capabilities ? info.capabilities.includes('embedding') && !info.capabilities.includes('completion') : /embed/i.test(m.id),
        loaded: inMemory,
        team: sameModel(m.id, s.model),
        users: users(m.id),
        bench: bench[m.id] || bench[m.id.replace(/:latest$/, '')] || null,
        speed: this.config.speedOf(m.id),
        recommended: RECOMMENDED.find((r) => sameModel(r.id, m.id)) || null,
      };
    }));
    models.sort((a, b) => Number(b.team) - Number(a.team) || b.users.length - a.users.length || a.id.localeCompare(b.id));
    return { state: this.status(), hardware, models, loaded };
  }

  // ---------- what this PC can run ----------

  // Memory, processor, graphics cards and disk space, for the Local AI page.
  async hardware() {
    const mem = memoryInfo();
    const gpus = await gpuInfo();
    noteGpus(gpus);
    const modelsDir = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
    const vramGB = Math.max(0, ...gpus.filter((g) => !g.shared).map((g) => g.vramGB || 0));
    return {
      ...mem,
      gpus,
      vramGB,
      diskFreeGB: freeDiskGB(modelsDir) ?? freeDiskGB(os.homedir()),
      modelsDir,
      suggested: suggestedModel(mem.ramGB),
      recommended: RECOMMENDED.map((m) => ({ ...m, fits: fits(m, mem.ramGB, vramGB) })).filter((m) => !m.big || m.fits !== 'no'),
    };
  }

  // ---------- the doctor ----------

  // Checks the local AI from end to end and says what to do about each
  // problem: [{ id, level: 'ok' | 'info' | 'warn' | 'bad', text (a key), vars, fix, detail }].
  // fix: 'install' | 'start' | 'update' | 'pull:<model>' | 'use:<model>' | 'settings' | 'key'
  async doctor({ test = true } = {}) {
    await this.ensure({ force: true });
    if (this.busy) await this.busy.catch(() => {});
    const s = this.state;
    const d = this.config.data;
    const out = [];
    const add = (id, level, text, vars = {}, extra = {}) => out.push({ id, level, text, vars, ...extra });
    // (the newest version is asked for on the internet: meanwhile the PC is looked at)
    const latestAsked = s.kind === 'ollama' && s.version ? latestOllamaVersion().catch(() => '') : Promise.resolve('');
    const hw = await this.hardware();
    const win = process.platform === 'win32';

    // 1. the engine
    if (s.phase === 'notInstalled') add('engine', 'bad', 'doctor.notInstalled', {}, { fix: win ? 'install' : 'download' });
    else if (s.phase === 'down' && !isLocalHost(s.url)) add('engine', 'bad', 'doctor.remoteDown', { url: s.url }, { fix: 'settings' });
    else if (s.phase === 'down' || s.phase === 'starting' || s.phase === 'checking') add('engine', 'bad', 'doctor.notRunning', {}, { fix: 'start', detail: s.error });
    else if (s.phase === 'needsKey') add('engine', 'bad', 'doctor.needsKey', { url: s.url }, { fix: 'key' });
    else add('engine', 'ok', s.ours ? 'doctor.runningOurs' : 'doctor.running', { app: s.app, version: s.version || '' });
    // an Ollama another program started, that Agent HQ couldn't take over: said, with why
    if (s.takeover && !s.takeover.ok && !s.ours && isLocalHost(s.url)) add('takeover', 'warn', 'doctor.takeoverFailed', {}, { fix: 'start', detail: s.takeover.error });
    if (s.switchError && Date.now() - s.switchError.at < 3600_000) add('switch', 'warn', 'doctor.switchFailed', { model: s.switchError.model }, { detail: s.switchError.error });
    const up = UP.has(s.phase) && s.phase !== 'needsKey';

    // 2. its version
    if (up && s.kind === 'ollama' && s.version) {
      const latest = await latestAsked;
      if (latest && olderVersion(s.version, latest)) add('version', 'warn', 'doctor.outdated', { version: s.version, latest }, { fix: win ? 'update' : 'download' });
      else if (latest) add('version', 'ok', 'doctor.upToDate', { version: s.version });
    }

    // 3. the model
    let info = null;
    let size = 0;
    if (up) {
      const models = await listModels(s.url, s.kind, { apiKey: this.config.localAiAt(s.url)?.apiKey || '' }).catch(() => []);
      const mine = models.find((m) => sameModel(m.id, s.model));
      size = mine?.size || 0;
      const better = models.map((m) => m.id).filter((id) => !/embed/i.test(id) && !sameModel(id, s.model));
      if (!models.length) add('model', 'bad', 'doctor.noModel', { model: hw.suggested }, { fix: `pull:${hw.suggested}` });
      else if (!s.model) add('model', 'bad', 'doctor.noModelChosen', {}, { fix: `use:${better[0] || models[0].id}` });
      else if (!mine) add('model', 'bad', 'doctor.modelMissing', { model: s.model }, { fix: `pull:${s.model}`, alt: better[0] ? `use:${better[0]}` : '' });
      else {
        add('model', 'ok', 'doctor.model', { model: s.model, size: (size / 1e9).toFixed(1) });
        if (s.kind === 'ollama') info = await modelInfo(s.url, s.model);
      }
    }

    // 4. can it use tools? (an agent needs them to search, save files and work together)
    if (info?.capabilities && !info.capabilities.includes('tools')) add('tools', 'warn', 'doctor.noTools', { model: s.model, better: hw.suggested }, { fix: `pull:${hw.suggested}` });
    else if (info?.capabilities) add('tools', 'ok', 'doctor.tools', { model: s.model });

    // 5. does it fit in this PC's memory?
    if (size) {
      const need = Math.round((size / 1024 ** 3) * 1.2 * 10) / 10 + 1; // the model, and room to think
      const alt = smaller(s.model, hw);
      if (s.phase === 'loadFailed' && s.memory) add('memory', 'bad', alt ? 'doctor.noMemory' : 'doctor.noMemorySmallest', { model: s.model, need, ram: hw.ramGB, better: alt }, { fix: alt ? `pull:${alt}` : 'settings', detail: s.error });
      else if (need > hw.ramGB && need > hw.vramGB) add('memory', 'warn', alt ? 'doctor.tight' : 'doctor.tightSmallest', { model: s.model, need, ram: hw.ramGB, better: alt }, { fix: alt ? `pull:${alt}` : 'settings' });
      else add('memory', 'ok', 'doctor.fits', { model: s.model, need, ram: hw.ramGB });
    }
    if (s.phase === 'loadFailed' && !s.memory) add('load', 'bad', 'doctor.loadFailed', { model: s.model }, { fix: 'start', detail: s.error });

    // 6. does it answer, and how fast?
    if (test && (s.phase === 'ready' || s.phase === 'loading')) {
      let res;
      if (s.kind === 'ollama') {
        // (one model in memory: in its turn; the team's thinking setting, as for any answer)
        const release = await modelTurn(s.model, { signal: AbortSignal.timeout(240_000), label: '🩺' }).catch(() => null);
        try {
          res = release ? await quickAnswer(s.url, s.kind, s.model, this.config.localAiAt(s.url)?.apiKey || '', await this.optionsFor(s.model, s.url), this.thinkOf(s.model, (await modelInfo(s.url, s.model)).capabilities)) : { ok: false, error: 'No answer within 4 minutes: other work had the local AI all that time.', ms: 240_000 };
        } finally {
          release?.();
        }
      } else res = await quickAnswer(s.url, s.kind, s.model, this.config.localAiAt(s.url)?.apiKey || '', {});
      const alt = smaller(s.model, hw);
      if (!res.ok && isMemoryError(res.error)) add('answer', 'bad', alt ? 'doctor.noMemory' : 'doctor.noMemorySmallest', { model: s.model, need: '', ram: hw.ramGB, better: alt }, { fix: alt ? `pull:${alt}` : 'settings', detail: res.error });
      else if (!res.ok) add('answer', 'bad', 'doctor.noAnswer', { model: s.model }, { fix: 'start', detail: res.error });
      else if (res.tps && res.tps < 4) add('answer', 'warn', alt ? 'doctor.slow' : 'doctor.slowSmallest', { model: s.model, tps: res.tps, better: alt }, { fix: alt ? `pull:${alt}` : 'settings' });
      else add('answer', 'ok', res.tps ? 'doctor.answers' : 'doctor.answersNoSpeed', { model: s.model, tps: res.tps, sec: (res.ms / 1000).toFixed(1) });
    }

    // 7. processor or graphics card?
    if (up && s.kind === 'ollama') {
      const m = (await loadedModels(s.url)).find((x) => sameModel(x.id, s.model));
      if (m && m.sizeGB > 0) {
        const pct = Math.round((m.vramGB / m.sizeGB) * 100);
        if (pct >= 95) add('gpu', 'ok', 'doctor.gpu', { gpu: hw.gpus[0]?.name || 'GPU' });
        else if (pct > 5) add('gpu', 'info', 'doctor.gpuPart', { pct, gpu: hw.gpus[0]?.name || 'GPU' });
        else add('gpu', 'info', hw.gpus.length ? 'doctor.cpuWithCard' : 'doctor.cpuOnly', { gpu: hw.gpus[0]?.name || '' });
      }
    }

    // 7b. tuned for speed on this PC?
    if (up && s.kind === 'ollama' && s.model && s.phase === 'ready') {
      const sp = this.config.speedOf(s.model);
      if (!sp || sp.provisional) add('speed', 'info', sp?.provisional ? 'doctor.fitted' : 'doctor.notTuned', { model: s.model, ctx: sp?.ctx || 0, from: sp?.fittedFrom || 0 }, { fix: 'tune' });
      else if (sp.gpuPct !== null && sp.gpuPct > 0 && sp.gpuPct < 99) add('speed', 'warn', 'doctor.partGpu', { model: s.model, pct: sp.gpuPct, tps: sp.tps }, { fix: 'tune' });
      else add('speed', 'ok', 'doctor.tuned', { model: s.model, tps: sp.tps, ctx: sp.ctx });
    }

    // 8. room on the disk for more models
    if (hw.diskFreeGB !== null && hw.diskFreeGB < 8) add('disk', 'warn', 'doctor.disk', { free: hw.diskFreeGB });

    // 9. one model for everyone is fastest: different models are swapped in and out of memory
    const used = new Set(AGENTS.map((a) => this.config.resolveBrain(a.id)).filter((b) => b.provider === 'local' && b.model && localBase(b.baseUrl) === s.url).map((b) => b.model));
    if (used.size > 2) add('swap', 'warn', 'doctor.manyModels', { n: used.size }, { fix: 'settings' });

    // 10. the internet for research
    if (d.offline) add('web', 'info', 'doctor.offline', {}, { fix: 'settings' });
    return { at: Date.now(), checks: out, ok: !out.some((c) => c.level === 'bad'), state: this.status(), hardware: hw };
  }
}

// "Ollama" or the app that listens at this address.
function appName(kind, base) {
  if (kind === 'ollama') return 'Ollama';
  return typesAt(base).map((x) => x.name)[0] || 'Local AI';
}

// Does a recommended model fit this PC? 'yes' | 'tight' | 'no'
function fits(m, ramGB, vramGB) {
  // (a "16 GB" PC reports a little less)
  if (m.ram - 1.5 <= ramGB || m.size * 1.2 + 1 <= vramGB) return 'yes';
  return m.size * 1.3 + 2 <= ramGB ? 'tight' : 'no';
}

// The recommended model one size smaller than this one, or '' when it's
// already the smallest.
function smaller(model, hw) {
  const plain = RECOMMENDED.filter((m) => !m.vision);
  const i = RECOMMENDED.findIndex((m) => sameModel(m.id, model));
  if (i >= 0) return RECOMMENDED.slice(0, i).filter((m) => !m.vision).pop()?.id || '';
  // not one of ours: the one suggested for this PC, or the smallest
  const pick = plain.find((m) => m.id === hw.suggested) || plain[0];
  return sameModel(pick.id, model) ? '' : pick.id;
}

// The best installed model for this PC when the user hasn't chosen one: the
// strongest recommended one that fits, else one that can use tools, else the
// first that isn't an embedding model.
async function pickModel(base, kind, models) {
  const ramGB = os.totalmem() / 1024 ** 3;
  const ids = models.map((m) => m.id);
  const has = (id) => ids.find((x) => sameModel(x, id));
  const good = RECOMMENDED.filter((m) => m.ram <= ramGB + 1 && has(m.id)).pop();
  if (good) return has(good.id);
  const chat = ids.filter((id) => !/embed|bge-|minilm/i.test(id));
  if (kind === 'ollama') {
    for (const id of chat.slice(0, 8)) {
      const info = await modelInfo(base, id);
      if (info.capabilities?.includes('tools')) return id;
    }
  }
  return chat[0] || ids[0] || '';
}

// One very short answer from the model: { ok, tps, ms, error }.
// think: as the user's thinking setting says for one answer (host.thinkOf), undefined = left out.
async function quickAnswer(base, kind, model, apiKey, options = {}, think = false) {
  const started = Date.now();
  const headers = { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
  try {
    if (kind === 'ollama') {
      const res = await fetch(`${base}/api/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, prompt: 'Answer with the single word: ready', stream: false, ...(think === undefined ? {} : { think }), options: { ...options, num_predict: 24, temperature: 0 } }),
        signal: AbortSignal.timeout(240_000),
      });
      const text = await res.text();
      if (!res.ok) {
        // an older Ollama doesn't know "think": once more without it
        if (think !== undefined && thinkRefused(text)) return quickAnswerPlain(base, model, headers, started, options);
        return { ok: false, error: ollamaMessage(new Error(text)), ms: Date.now() - started };
      }
      const data = JSON.parse(text);
      const sec = (Number(data.eval_duration) || 0) / 1e9;
      return { ok: true, tps: data.eval_count >= 4 && sec > 0.05 ? Math.round((data.eval_count / sec) * 10) / 10 : 0, ms: Date.now() - started };
    }
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Answer with the single word: ready' }], max_tokens: 24, temperature: 0 }),
      signal: AbortSignal.timeout(240_000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: ollamaMessage(new Error(text)), ms: Date.now() - started };
    return { ok: true, tps: 0, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? 'No answer within 4 minutes' : String(err.cause?.code || err.message).slice(0, 300), ms: Date.now() - started };
  }
}

async function quickAnswerPlain(base, model, headers, started, options = {}) {
  try {
    const res = await fetch(`${base}/api/generate`, { method: 'POST', headers, body: JSON.stringify({ model, prompt: 'Answer with the single word: ready', stream: false, options: { ...options, num_predict: 24, temperature: 0 } }), signal: AbortSignal.timeout(240_000) });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: ollamaMessage(new Error(text)), ms: Date.now() - started };
    const data = JSON.parse(text);
    const sec = (Number(data.eval_duration) || 0) / 1e9;
    return { ok: true, tps: data.eval_count >= 4 && sec > 0.05 ? Math.round((data.eval_count / sec) * 10) / 10 : 0, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, error: String(err.cause?.code || err.message).slice(0, 300), ms: Date.now() - started };
  }
}
