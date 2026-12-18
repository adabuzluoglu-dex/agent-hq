import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, getAgent } from './agents.js';
import { BUSINESS_FIELDS } from '../public/js/sectors.js';
import { growthOf } from './improve.js';

// "Debug with AI" for the screens of Agent HQ. Each screen (a section) has
//   - built-in checks: what's wrong and the fix one click away, worked out
//     by Agent HQ itself, so they also work when the AI doesn't
//     ([{ level: 'ok' | 'info' | 'warn' | 'bad', text: a translation key, vars, fix, detail }]);
//   - the facts behind them, which the team's model reads together with the
//     checks to explain what's happening, find what the checks missed and
//     say how to fix it (in the user's language, with fix buttons).
// One AI debug runs at a time (the local model has one thing to think about);
// a report is saved per screen, so it's still there after a reload.
//
// A fix is something the screens can do with one click:
//   install | download | start | update | key | settings     the local AI (as in the doctor)
//   pull:<model> | use:<model>                                download / use a model
//   resume | retry-failed | online | exam | review | engine-start | tune (the speed tuning)
//   wake:<agent> | train:<agent>
//   open:<place>                                              localai, settings, connections, engine, training, library,
//                                                             results, questlog, upgrade, records, usage, research, missions, live, team

export const SECTIONS = ['localai', 'team', 'agent', 'live', 'results', 'questlog', 'engine', 'missions', 'research', 'training', 'usage', 'library', 'records', 'connections', 'settings', 'upgrade'];
const PLACES = new Set(['localai', 'settings', 'connections', 'engine', 'training', 'library', 'results', 'questlog', 'upgrade', 'records', 'usage', 'research', 'missions', 'live', 'team']);
const AGENT_IDS = new Set(AGENTS.map((a) => a.id));
const MODEL_RE = /^[\w.:/-]{1,120}$/;

// Is this a fix the screens know how to do?
export function goodFix(fix) {
  const s = String(fix || '');
  if (['install', 'download', 'start', 'update', 'key', 'settings', 'resume', 'retry-failed', 'online', 'exam', 'review', 'engine-start', 'tune', 'coach', 'checkup'].includes(s)) return true;
  const [kind, arg = ''] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)];
  if (!s.includes(':')) return false;
  if (kind === 'pull' || kind === 'use') return MODEL_RE.test(arg) && !arg.includes('..');
  if (kind === 'wake' || kind === 'train') return AGENT_IDS.has(arg);
  if (kind === 'open') return PLACES.has(arg);
  return false;
}

// What each fix does, for the AI (so it only suggests buttons that exist).
const FIX_TEXT = {
  install: 'installs Ollama on this PC',
  download: 'opens the Ollama download page',
  start: 'starts (or restarts) the local AI',
  update: 'updates Ollama',
  key: 'asks for the API key of the local AI app',
  settings: 'opens the settings',
  resume: 'resumes all work (it was paused)',
  'retry-failed': 'sends every failed task back to work',
  online: 'switches Offline mode off (the agents can use the web again)',
  exam: "runs the team's exam now",
  review: 'reviews the newest finished work now',
  coach: "opens Brain 1's settings (Agent HQ's own brain on Claude or Gemini, which checks and improves the local AI)",
  checkup: "lets Brain 1 give the local model a check-up now",
  'engine-start': 'starts the Money engine',
  tune: "measures how the team's model runs fastest on this PC and keeps it that way (speed tuning)",
};
const fixText = (fix) => FIX_TEXT[fix]
  || (fix.startsWith('pull:') ? `downloads the model ${fix.slice(5)}`
    : fix.startsWith('use:') ? `makes ${fix.slice(4)} the team's model`
      : fix.startsWith('wake:') ? `wakes ${fix.slice(5)} up (it's resting)`
        : fix.startsWith('train:') ? `lets ${fix.slice(6)} practise now`
          : fix.startsWith('open:') ? `opens the ${fix.slice(5)} screen` : fix);

const MIN = 60_000;
const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / MIN);
  return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const clip = (s, n) => {
  const text = String(s || '').replace(/\s+/g, ' ').trim();
  return text.length > n ? `${text.slice(0, n - 1)}…` : text;
};
const taskLine = (t, name) => `- [${t.status}${t.lastOutcome && t.lastOutcome !== t.status ? `, last: ${t.lastOutcome}` : ''}] ${name(t.agentId)}: "${clip(t.digest?.title || t.prompt, 90)}"${t.error ? ` — error ${t.error}` : ''}${t.runs ? `, runs ${t.runs}` : ''}${t.attempts ? `, retries ${t.attempts}` : ''}${t.repeatMinutes || t.schedule ? ', recurring' : ''}${t.question && !t.question.answer ? ', WAITING FOR THE USER\'S ANSWER' : ''} (updated ${ago(t.finishedAt || t.startedAt || t.createdAt)})`;

// The error a failed task ended with, and the fix that usually helps.
function fixForError(error) {
  if (error === 'err.localDown' || error === 'err.network') return 'start';
  if (error === 'err.localModel' || error === 'err.localMemory' || error === 'err.localSlow') return 'open:localai';
  if (error === 'err.steps' || error === 'err.tooLarge') return 'settings';
  return 'retry-failed';
}

function countBy(list, key) {
  const out = new Map();
  for (const x of list) {
    const k = key(x);
    if (k) out.set(k, (out.get(k) || 0) + 1);
  }
  return [...out].sort((a, b) => b[1] - a[1]);
}

function tail(file, lines) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const size = Math.min(st.size, 64 * 1024);
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, st.size - size);
    fs.closeSync(fd);
    return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

export class SectionDebugger extends EventEmitter {
  // hq: { runtime, config, store, host, upgrader, library, dataDir, usage(), stats(), connections(), earnings() }
  constructor(hq) {
    super();
    this.hq = hq;
    this.queue = Promise.resolve();
    this.running = new Map(); // key -> { at, step: 'checks' | 'queued' | 'ai' }
  }

  get reports() {
    return (this.hq.store.debugReports ||= {});
  }

  keyOf(section, agentId) {
    return section === 'agent' ? `agent:${agentId}` : section;
  }

  view() {
    return { running: Object.fromEntries(this.running), reports: this.reports };
  }

  // Starts a debug of a screen; the report comes as a "debug" event.
  //   ai: false only runs the built-in checks
  start(section, { agentId = '', ai = true } = {}) {
    if (!SECTIONS.includes(section)) throw new Error('debug.unknown');
    if (section === 'agent' && !AGENT_IDS.has(agentId)) throw new Error('debug.unknown');
    const key = this.keyOf(section, agentId);
    if (this.running.has(key)) return { key, started: false };
    this.running.set(key, { at: Date.now(), step: 'checks' });
    this.emit('debug', { key, running: this.running.get(key) });
    this.run(key, section, agentId, ai).catch((err) => console.warn(`Debug ${key}: ${err.message}`));
    return { key, started: true };
  }

  async run(key, section, agentId, ai) {
    const started = Date.now();
    let report;
    try {
      const { facts, checks } = await this.gather(section, agentId);
      report = { key, section, agentId, at: Date.now(), checks: checks.map((c) => ({ ...c, fix: goodFix(c.fix) ? c.fix : '' })), text: '', fixes: [], model: '', ms: 0, aiError: '' };
      // the built-in checks are shown at once; the AI's report follows
      this.reports[key] = { ...report, pending: ai };
      this.emit('debug', { key, report: this.reports[key], running: ai ? { ...this.running.get(key), step: 'queued' } : null });
      if (ai) {
        const why = this.aiProblem();
        if (why) report.aiError = why;
        else {
          this.running.set(key, { at: started, step: 'queued' });
          // one at a time
          const turn = this.queue.then(async () => {
            this.running.set(key, { at: started, step: 'ai' });
            this.emit('debug', { key, running: this.running.get(key) });
            return this.askAi(section, agentId, facts, report.checks);
          });
          this.queue = turn.catch(() => {});
          try {
            const res = await turn;
            Object.assign(report, res);
          } catch (err) {
            report.aiError = /^(err|debug|host|coach)\./.test(err.key || err.message) ? err.key || err.message : 'debug.failed';
            report.aiDetail = String(err.detail || err.message || '').slice(0, 300);
          }
        }
      }
    } catch (err) {
      report = { key, section, agentId, at: Date.now(), checks: [{ level: 'bad', text: 'dbg.checksFailed', vars: {}, detail: String(err.message).slice(0, 300) }], text: '', fixes: [], model: '', ms: 0, aiError: '' };
    }
    report.ms = Date.now() - started;
    this.reports[key] = report;
    this.running.delete(key);
    this.hq.store.save();
    this.emit('debug', { key, report, running: null });
    return report;
  }

  // Why the AI can't look right now ('' when it can).
  aiProblem() {
    const { config, host } = this.hq;
    // Brain 1 (coach.js) looks when it's connected, or Claude or Gemini when
    // the team's work goes to it by default: they don't need the local AI
    if (this.hq.runtime.coach?.can('debug') || this.hq.runtime.defaultCloud?.()) return '';
    return this.localProblem();
  }

  // Why the local AI can't look right now ('' when it can).
  localProblem() {
    const { config, host } = this.hq;
    const brain = config.generalBrain();
    if (!brain.ready || !brain.model) return 'debug.noAi';
    if (host && !host.isUp()) return 'debug.aiDown';
    if (host && host.blocks(brain)) return 'debug.aiDown';
    // the model's speed is being measured: nothing else uses it meanwhile
    if (this.hq.runtime.improving?.kind === 'speed') return 'debug.tuning';
    return '';
  }

  async askAi(section, agentId, facts, checks) {
    const { runtime, config } = this.hq;
    const lang = runtime.languageName();
    const anyFailed = this.tasks().some((t) => t.status === 'failed');
    const fixes = [...new Set([...checks.map((c) => c.fix).filter(Boolean), 'settings', 'open:localai', ...(anyFailed ? ['retry-failed'] : [])])];
    const checkLines = checks.map((c) => `- ${c.level.toUpperCase()}: ${c.text}${Object.keys(c.vars || {}).length ? ` ${JSON.stringify(c.vars)}` : ''}${c.fix ? ` (fix button: ${c.fix})` : ''}${c.detail ? ` — ${clip(c.detail, 200)}` : ''}`).join('\n');
    const prompt = [
      `# The "${section}" screen${section === 'agent' ? ` of the agent ${agentId}` : ''}`,
      '',
      '## What the screen shows (the facts)',
      facts.join('\n').slice(0, 14000),
      '',
      '## Agent HQ\'s own checks',
      checkLines || '(none)',
      '',
      '## Fix buttons you may suggest',
      fixes.map((f) => `- ${f}: ${fixText(f)}`).join('\n'),
    ].join('\n');
    const system = [
      "You are the AI debugger of Agent HQ, an app where ten AI agents work on the user's tasks with an AI model that runs on the user's own PC (Ollama, or another local AI app). Agents search the web, read pages, save files, keep a team library, ask the user questions, delegate to teammates, remember lessons, calculate and run the user's own apps. Agent HQ starts the local AI by itself, keeps it running, and has screens for the local AI (models, memory, a doctor), the team, each agent, live work, finished work, the quest log, the Money engine, missions, the Research Lab, training and self-improvement (reviews, playbooks, a weekly exam), AI usage, the library, records, connections, settings and the one-click upgrade.",
      'The user pressed "Debug with AI" on one screen. You get what that screen shows and Agent HQ\'s own checks. Explain what is happening, find the problems (also ones the checks missed, but never invent facts), and say exactly how the user fixes each one in the app.',
      'Error codes: err.localDown = the local AI was not running; err.localModel = the model is not downloaded; err.localMemory = the model does not fit in memory; err.localSlow = no answer in time; err.steps = the agent used up its steps; err.tooLarge = too much text for the model; err.empty = the model returned nothing; err.request = the local AI rejected the request.',
      `Write in ${lang}, in Markdown, short and concrete, with these sections: **What's happening**, **Problems** (most important first; "None" when everything works), **How to fix it** (numbered steps). If everything works, say so and give at most two tips to get more out of this screen.`,
      'When one of the listed fix buttons fixes a problem, add it at the very end on its own line as <fix>code</fix> (only codes from the list, at most three).',
    ].join('\n\n');
    const brain = config.generalBrain();
    const started = Date.now();
    let text = '';
    let model = brain.model;
    let by = 'local';
    if (runtime.coach?.can('debug')) {
      try {
        const out = await runtime.coach.ask({ job: 'debug', system, prompt, effort: 'medium', signal: AbortSignal.timeout(15 * MIN) });
        ({ text, model } = out);
        by = runtime.coach.settings.provider;
      } catch (err) {
        // the local AI looks instead, when it can
        if (this.localProblem()) throw err;
      }
    }
    // Claude or Gemini, when the team's work goes to it by default; else the local AI
    const online = !text && runtime.defaultCloud?.();
    if (online) {
      try {
        ({ text, model } = await runtime.cloudThink({ provider: online, system, prompt, maxTokens: 4000, signal: AbortSignal.timeout(15 * MIN) }));
        by = online;
      } catch (err) {
        if (this.localProblem()) throw err;
      }
    }
    if (!text) ({ text } = await runtime.think({ prompt, system, maxSteps: 1, signal: AbortSignal.timeout(15 * MIN) }));
    const clean = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
    const found = [...clean.matchAll(/<fix>\s*([^<\s]+)\s*<\/fix>/g)].map((m) => m[1]).filter((f) => goodFix(f) && fixes.includes(f));
    if (!clean.replace(/<fix>[\s\S]*?<\/fix>/g, '').trim()) throw new Error('err.empty');
    runtime.unlock('debugger');
    return { text: clean.replace(/<fix>[\s\S]*?<\/fix>/g, '').trim().slice(0, 12000), fixes: [...new Set(found)].slice(0, 3), model, by, aiMs: Date.now() - started };
  }

  // ---------- what each screen shows, and the built-in checks ----------

  async gather(section, agentId) {
    const facts = [];
    const checks = [];
    const add = (level, text, vars = {}, fix = '', detail = '') => checks.push({ level, text, vars, fix, ...(detail ? { detail: String(detail).slice(0, 300) } : {}) });
    const g = this[`gather_${section}`];
    await g.call(this, { facts, add, agentId });
    // everything the screen depends on: is the AI there at all?
    if (section !== 'localai') this.aiFacts(facts, add);
    if (!checks.some((c) => c.level !== 'ok')) add('ok', 'dbg.allGood');
    const seen = new Set();
    const unique = checks.filter((c) => {
      const k = `${c.text}|${JSON.stringify(c.vars)}|${c.fix}`;
      return !seen.has(k) && seen.add(k);
    });
    // the worst first
    const rank = { bad: 0, warn: 1, info: 2, ok: 3 };
    return { facts, checks: section === 'localai' ? unique : unique.sort((a, b) => rank[a.level] - rank[b.level]) };
  }

  name(id) {
    return this.hq.config.data.agents?.[id]?.name || getAgent(id)?.name || id;
  }

  tasks() {
    return [...this.hq.store.tasks.values()];
  }

  aiFacts(facts, add) {
    const { host, config, store } = this.hq;
    const s = host?.status();
    if (s) {
      facts.push('', `## The local AI: ${s.phase}${s.model ? `, team model ${s.model}` : ''}${s.app ? `, ${s.app} ${s.version || ''}` : ''}${s.error ? ` — ${clip(s.error, 200)}` : ''}`);
      if (s.phase !== 'ready' && s.enabled) add(['starting', 'loading', 'checking'].includes(s.phase) ? 'info' : 'bad', 'dbg.aiNotReady', { phase: s.phase }, s.phase === 'notInstalled' ? (s.canInstall ? 'install' : 'download') : s.phase === 'down' ? 'start' : s.phase === 'modelMissing' && s.model ? `pull:${s.model}` : 'open:localai');
    }
    if (store.paused) add('warn', 'dbg.pausedAll', {}, 'resume');
    if (!config.generalBrain().ready) add('bad', 'dbg.noModel', {}, 'open:localai');
  }

  async gather_localai({ facts, add }) {
    const { host, dataDir } = this.hq;
    const doc = await host.doctor({ test: true });
    for (const c of doc.checks) add(c.level, c.text, c.vars, c.fix || '', c.detail || '');
    const ov = await host.overview().catch(() => null);
    const s = doc.state;
    const hw = doc.hardware;
    facts.push(
      `State: ${s.phase}${s.error ? ` (${clip(s.error, 300)})` : ''}; address ${s.url}; ${s.app || 'no app'} ${s.version || ''}; started by Agent HQ: ${s.ours}; installed: ${s.installed}; start with Agent HQ: ${s.autoStart}`,
      `Team model: ${s.model || '(none)'}; downloads: ${s.pulls.map((p) => `${p.model} ${p.total ? Math.round((p.completed / p.total) * 100) : 0}%`).join(', ') || 'none'}${s.pullError ? `; last failed download: ${s.pullError.model} (${clip(s.pullError.error, 150)})` : ''}`,
      `This PC: ${hw.ramGB} GB memory (${hw.freeRamGB} GB free), ${hw.cores} cores (${hw.cpu}), graphics: ${hw.gpus.map((x) => `${x.name} ${x.vramGB || '?'} GB`).join(', ') || 'none found'}, ${hw.diskFreeGB ?? '?'} GB free for models; suggested model ${hw.suggested}`,
    );
    if (ov) facts.push('', '## Models on this PC', ...ov.models.map((m) => `- ${m.id}: ${(m.size / 1e9).toFixed(1)} GB, ${m.params || '?'} ${m.quantization || ''}, reads ${m.contextLength || '?'} tokens, tools ${m.tools}, images ${m.vision}${m.loaded ? `, IN MEMORY (${m.loaded.vramGB} of ${m.loaded.sizeGB} GB on the graphics card)` : ''}${m.team ? ', TEAM MODEL' : ''}${m.users.length ? `, used by ${m.users.join(', ')}` : ''}${m.bench?.tps ? `, speed test ${m.bench.tps} tokens/s` : ''}`));
    if (s.setup) facts.push(`Last setup: step ${s.setup.step}${s.setup.error ? ` (${s.setup.error}${s.setup.detail ? `: ${clip(s.setup.detail, 200)}` : ''})` : ''}, ${ago(s.setup.at)}`);
    const log = tail(path.join(dataDir, 'ollama.log'), 25);
    if (log) facts.push('', '## The end of Ollama\'s log', log.slice(-3000));
  }

  gather_team({ facts, add }) {
    const { runtime, store } = this.hq;
    const tasks = this.tasks();
    const day = Date.now() - 86400_000;
    facts.push('## The team');
    for (const a of AGENTS) {
      const live = runtime.live[a.id] || {};
      const problem = runtime.agentProblem(a.id);
      const wait = runtime.hostWait(a.id);
      const mine = tasks.filter((t) => t.agentId === a.id);
      const failed = mine.filter((t) => t.status === 'failed' && (t.finishedAt || 0) > day);
      facts.push(`- ${this.name(a.id)} (${a.role}): ${live.status || 'idle'}${live.activity ? ` "${clip(live.activity, 80)}"` : ''}; model ${this.hq.config.resolveBrain(a.id).model || '(none)'}; queued ${mine.filter((t) => t.status === 'queued').length}; failed today ${failed.length}${problem ? `; CAN'T WORK: ${problem}` : ''}${wait ? `; waits for the local AI (${wait})` : ''}`);
      if (problem === 'resting') add('info', 'dbg.agentResting', { name: this.name(a.id) }, `wake:${a.id}`);
      else if (problem && this.hq.config.generalBrain().ready) add('bad', 'dbg.agentNoModel', { name: this.name(a.id) }, 'open:localai');
    }
    const failed = tasks.filter((t) => t.status === 'failed' && (t.finishedAt || 0) > day);
    if (failed.length) add('warn', 'dbg.failedRecently', { n: failed.length }, 'retry-failed');
    const asking = tasks.filter((t) => t.question && !t.question.answer);
    if (asking.length) add('warn', 'dbg.questions', { n: asking.length }, 'open:questlog');
    const hours = runtime.hoursState();
    if (hours.on && !hours.open) add('info', 'dbg.hoursClosed', { from: hours.from, to: hours.to }, 'settings');
    facts.push(`All work paused: ${store.paused}; work hours: ${hours.on ? `${hours.from}-${hours.to}, now ${hours.open ? 'open' : 'closed'}` : 'off'}`);
  }

  gather_agent({ facts, add, agentId }) {
    const { runtime, config, store } = this.hq;
    const a = getAgent(agentId);
    const own = config.data.agents?.[agentId] || {};
    const brain = config.resolveBrain(agentId);
    const abilities = config.abilities(agentId);
    const live = runtime.live[agentId] || {};
    const mine = this.tasks().filter((t) => t.agentId === agentId).sort((x, y) => (y.finishedAt || y.createdAt) - (x.finishedAt || x.createdAt));
    const off = Object.entries(abilities).filter(([, on]) => !on).map(([k]) => k);
    const playbook = runtime.memory.playbook(agentId);
    const lessons = runtime.memory.lessons(agentId);
    const stats = store.stats[agentId] || {};
    facts.push(
      `## ${this.name(agentId)} (${a.role})`,
      `Now: ${live.status || 'idle'}${live.activity ? ` "${clip(live.activity, 100)}"` : ''}${own.paused ? '; RESTING (paused by the user)' : ''}`,
      `Model: ${brain.model || '(none)'}${brain.own ? ' (its own)' : ' (the team\'s)'} on ${brain.baseUrl}; thinking ${brain.effort === 'low' ? 'off' : 'on'}${brain.problem ? `; NOT READY: ${brain.problem}` : ''}`,
      `Abilities switched off: ${off.join(', ') || 'none'}`,
      own.instructions ? `Extra instructions from the user: ${clip(own.instructions, 600)}` : '',
      `Tasks done ${stats.done || 0}, failed ${stats.failed || 0}; lessons in memory ${lessons.length}; playbook rules ${playbook.length}`,
      '',
      '## Its latest tasks',
      ...mine.slice(0, 12).map((t) => taskLine(t, (id) => this.name(id))),
    );
    const apps = runtime.apps(agentId);
    if (apps.length) facts.push('', '## Its apps', ...apps.map((x) => `- ${x.name}: ${x.path}`));
    for (const x of apps) if (x.path && !fs.existsSync(x.path)) add('warn', 'dbg.appMissing', { name: x.name, path: x.path });
    const problem = runtime.agentProblem(agentId);
    if (problem === 'resting') add('warn', 'dbg.agentResting', { name: this.name(agentId) }, `wake:${agentId}`);
    else if (problem) add('bad', 'dbg.agentNoModel', { name: this.name(agentId) }, 'open:localai');
    const wait = runtime.hostWait(agentId);
    if (wait === 'modelMissing' && brain.model) add('bad', 'dbg.agentModelMissing', { name: this.name(agentId), model: brain.model }, `pull:${brain.model}`);
    else if (wait) add('warn', 'dbg.agentWaits', { name: this.name(agentId), phase: wait }, 'open:localai');
    const last = mine.filter((t) => t.status === 'done' || t.status === 'failed').slice(0, 10);
    const failed = last.filter((t) => t.status === 'failed');
    if (last[0]?.status === 'failed' && failed.length < 3) add('warn', 'dbg.agentLastFailed', { name: this.name(agentId), error: last[0].error || '' }, fixForError(last[0].error));
    if (failed.length >= 3) {
      const [top] = countBy(failed, (t) => t.error);
      add('warn', 'dbg.agentFailing', { name: this.name(agentId), n: failed.length, of: last.length, error: top?.[0] || '' }, fixForError(top?.[0]));
    }
    if (off.length) add('info', 'dbg.abilitiesOff', { name: this.name(agentId), list: off.join(', ') });
    if (!playbook.length && lessons.length >= 3) add('info', 'dbg.noPlaybook', { name: this.name(agentId) }, 'review');
  }

  gather_live({ facts, add }) {
    const { runtime } = this.hq;
    const now = Date.now();
    facts.push('## Working now');
    for (const [id, { task }] of runtime.running) {
      const lastLog = task.log?.at(-1)?.t || task.startedAt;
      const live = runtime.live[id] || {};
      facts.push(`- ${this.name(id)}: "${clip(task.prompt, 90)}", step ${live.step || 0} of ${live.maxSteps || '?'}, ${live.tps || 0} tokens/s, running ${Math.round((now - task.startedAt) / MIN)} min, last step ${ago(lastLog)}`);
      if (now - lastLog > 15 * MIN) add('warn', 'dbg.stuck', { name: this.name(id), min: Math.round((now - lastLog) / MIN) }, 'open:localai');
    }
    if (!runtime.running.size) facts.push('(nobody)');
    const due = this.tasks().filter((t) => t.status === 'queued' && (t.nextRunAt || 0) <= now);
    const waits = due.filter((t) => runtime.hostWait(t.agentId));
    if (waits.length) add('warn', 'dbg.waitsForAi', { n: waits.length, phase: runtime.hostWait(waits[0].agentId) }, 'open:localai');
    const resting = due.filter((t) => runtime.agentProblem(t.agentId) === 'resting');
    for (const [id, n] of countBy(resting, (t) => t.agentId)) add('info', 'dbg.queuedResting', { name: this.name(id), n }, `wake:${id}`);
    facts.push('', `Due tasks waiting: ${due.length}`, '', '## The latest steps of the team', ...runtime.feed.slice(-25).map((e) => `- ${new Date(e.t || now).toISOString().slice(11, 16)} ${this.name(e.agentId)}: ${clip(e.text, 120)}`));
  }

  gather_results({ facts, add }) {
    const tasks = this.tasks();
    const done = tasks.filter((t) => t.status === 'done' || t.lastDoneAt);
    const failed = tasks.filter((t) => t.status === 'failed');
    facts.push(`Finished results: ${done.length}, not opened yet: ${done.filter((t) => t.unread).length}, failed tasks: ${failed.length}`, '', '## Failed tasks', ...failed.slice(0, 20).map((t) => taskLine(t, (id) => this.name(id))));
    for (const [error, n] of countBy(failed, (t) => t.error || 'err.unknown').slice(0, 4)) add('warn', 'dbg.failedWith', { n, error }, fixForError(error));
    if (failed.length) add('info', 'dbg.retryAll', { n: failed.length }, 'retry-failed');
    const thumbsDown = done.filter((t) => t.rating < 0);
    if (thumbsDown.length) facts.push('', '## Results the user gave a thumbs down', ...thumbsDown.slice(0, 8).map((t) => `${taskLine(t, (id) => this.name(id))}${t.feedback ? ` — feedback: ${clip(t.feedback, 150)}` : ''}`));
  }

  gather_questlog({ facts, add }) {
    const { runtime } = this.hq;
    const tasks = this.tasks();
    const now = Date.now();
    const by = (s) => tasks.filter((t) => t.status === s);
    facts.push(`Queued ${by('queued').length}, running ${by('running').length}, done ${by('done').length}, failed ${by('failed').length}, recurring ${tasks.filter((t) => t.repeatMinutes || t.schedule).length}`, '', '## Open tasks', ...tasks.filter((t) => t.status === 'queued' || t.status === 'running').slice(0, 25).map((t) => `${taskLine(t, (id) => this.name(id))}${t.nextRunAt > now ? `, next run in ${Math.round((t.nextRunAt - now) / MIN)} min` : ''}`));
    const asking = tasks.filter((t) => t.question && !t.question.answer);
    if (asking.length) add('warn', 'dbg.questions', { n: asking.length }, 'open:results');
    const retrying = tasks.filter((t) => t.status === 'queued' && t.lastOutcome === 'retrying');
    if (retrying.length) add('info', 'dbg.retrying', { n: retrying.length, error: retrying[0].error || '' }, fixForError(retrying[0].error));
    const stale = tasks.filter((t) => t.status === 'queued' && (t.nextRunAt || 0) < now - 30 * MIN && !runtime.running.has(t.agentId));
    for (const t of stale.slice(0, 3)) {
      const problem = runtime.agentProblem(t.agentId);
      const why = problem === 'resting' ? 'resting' : problem ? 'noModel' : runtime.hostWait(t.agentId) || (this.hq.store.paused ? 'paused' : runtime.hoursState().open ? 'waiting' : 'hours');
      add('warn', 'dbg.staleTask', { name: this.name(t.agentId), min: Math.round((now - t.nextRunAt) / MIN), why }, why === 'resting' ? `wake:${t.agentId}` : why === 'paused' ? 'resume' : why === 'hours' ? 'settings' : 'open:localai');
    }
  }

  gather_engine({ facts, add }) {
    const { runtime, config, earnings } = this.hq;
    const going = runtime.engineTasks();
    const all = this.tasks().filter((t) => t.engine);
    const business = config.data.business || {};
    const filled = BUSINESS_FIELDS.filter(([key]) => business[key]).length;
    const money = earnings();
    facts.push(
      `Money engine jobs going: ${going.length}; profile filled: ${filled} of ${BUSINESS_FIELDS.length} fields; offline mode: ${config.data.offline}`,
      `Earnings: ${JSON.stringify(money.summary).slice(0, 600)}; goal: ${JSON.stringify(money.goal).slice(0, 200)}`,
      '', '## Its jobs', ...all.slice(0, 20).map((t) => `${taskLine(t, (id) => this.name(id))} [job ${t.engine}]`),
    );
    if (!going.length) add('info', 'dbg.engineOff', {}, 'engine-start');
    if (filled < 3) add('warn', 'dbg.profileEmpty', { filled, total: BUSINESS_FIELDS.length }, 'open:engine');
    if (config.data.offline) add('warn', 'dbg.offlineWeb', {}, 'online');
    const failed = all.filter((t) => t.status === 'failed' || (t.lastOutcome === 'failed'));
    for (const [id, n] of countBy(failed, (t) => t.agentId).slice(0, 3)) add('warn', 'dbg.sectorFailing', { name: this.name(id), n, error: failed.find((t) => t.agentId === id)?.error || '' }, fixForError(failed.find((t) => t.agentId === id)?.error));
    if (going.length && !(this.hq.store.earnings || []).length) add('info', 'dbg.noEarnings');
  }

  gather_missions({ facts, add }) {
    const chains = new Map();
    for (const t of this.tasks()) if (t.mission?.run) (chains.get(t.mission.run) || chains.set(t.mission.run, []).get(t.mission.run)).push(t);
    facts.push('## Missions started');
    for (const [run, steps] of [...chains].slice(-10)) {
      steps.sort((a, b) => (a.mission.step || 0) - (b.mission.step || 0));
      facts.push(`- mission ${steps[0].mission.id} (${run}): ${steps.map((t) => `step ${t.mission.step}/${t.mission.of} ${t.status}${t.error ? ` ${t.error}` : ''}`).join(', ')}`);
      const bad = steps.find((t) => t.status === 'failed');
      if (bad) add('warn', 'dbg.missionFailed', { mission: steps[0].mission.id, step: bad.mission.step, error: bad.error || '' }, fixForError(bad.error));
    }
    if (!chains.size) {
      facts.push('(none yet)');
      add('info', 'dbg.noMissions');
    }
  }

  gather_research({ facts, add }) {
    const { runtime, config } = this.hq;
    const errorOf = (id) => this.hq.store.tasks.get(id)?.error || '';
    const list = runtime.researchView().map((r) => ({ ...r, parts: r.parts.map((p) => ({ ...p, error: errorOf(p.id) })) }));
    facts.push(`Offline mode: ${config.data.offline}; web search: ${config.data.searchProvider || 'built-in'}`, '', '## Research', ...list.slice(0, 8).map((r) => `- "${clip(r.question, 100)}": report ${r.status}${r.error ? ` (${r.error})` : ''}, ${r.sources.length} sources, ${r.searches.length} searches; parts: ${r.parts.map((p) => `${this.name(p.agentId)} (${p.angle}) ${p.status}${p.error ? ` ${p.error}` : ''}, ${p.sources} sources`).join('; ')}`));
    if (config.data.offline) add('bad', 'dbg.offlineWeb', {}, 'online');
    for (const r of list.slice(0, 5)) {
      const bad = (r.parts || []).filter((p) => p.status === 'failed');
      if (bad.length) add('warn', 'dbg.researchFailed', { question: clip(r.question, 60), n: bad.length, error: bad[0].error || '' }, fixForError(bad[0].error));
      const noSources = (r.parts || []).filter((p) => p.status === 'done' && p.sources === 0);
      if (noSources.length) add('warn', 'dbg.noSources', { question: clip(r.question, 60), n: noSources.length }, 'open:connections');
    }
    if (!list.length) add('info', 'dbg.noResearch');
  }

  gather_training({ facts, add }) {
    const { runtime, config, store } = this.hq;
    const tv = runtime.trainingView();
    const gv = runtime.growthView();
    const g = growthOf(store);
    const on = config.data.improve || {};
    facts.push(
      `Self-training: ${tv.settings?.on ? `on, ${tv.settings.perDay} per agent per day` : 'off'}; going now: ${tv.going.length}`,
      `Getting better by itself: reviews ${on.reviews !== false}, playbooks ${on.playbooks !== false}, weekly exam ${on.exams !== false}, tuning ${on.tune !== false}; running now: ${gv.running ? JSON.stringify(gv.running) : 'nothing'}`,
      `Team review score: ${gv.team.score || '-'} from ${gv.team.reviews} reviews; reviews that failed (the model didn't answer as asked): ${g.reviews.filter((r) => r.failed).length}`,
      '', '## Exams', ...gv.exams.slice(0, 4).map((e) => `- ${e.model}: ${e.score}/${e.of} ${ago(e.at)}${e.temperature != null ? `, temperature ${e.temperature}` : ''}; wrong: ${e.results.filter((r) => !r.ok).map((r) => `${r.id}${r.error ? ` (${r.error})` : ''}`).join(', ') || 'none'}`),
      '', '## Each agent', ...gv.agents.map((x) => `- ${this.name(x.id)}: score ${x.reviews ? x.score : '-'} from ${x.reviews} reviews, trend ${x.trend || 0}, playbook rules ${x.playbook.length}${x.latest[0]?.lesson ? `, latest lesson: ${clip(x.latest[0].lesson, 120)}` : ''}`),
    );
    // the speed of the team's model on this PC
    const sp = gv.speed;
    if (sp?.can) {
      const p = sp.profile;
      facts.push('', `## Speed of ${gv.model} on this PC`,
        p?.tps ? `Tuned ${ago(p.at)}: ${p.tps} tokens/s, reads ${p.ctx} tokens at once (the setting is ${sp.context}), ${p.gpuPct ?? '?'}% of it on the graphics card${p.threads ? `, ${p.threads} threads` : ''}${p.kv ? `, context memory ${p.kv}` : ''}; before tuning: ${p.before?.ok ? `${p.before.tps} tokens/s, ${p.before.gpuPct ?? '?'}% on the card` : `it didn't load (${clip(p.before?.error, 120)})`}` : p?.provisional ? `Not measured yet; it only fits in memory reading ${p.ctx} tokens at once (the setting is ${p.fittedFrom || sp.context})` : 'Not tuned yet',
        `Real speed in the agents' latest work: ${sp.recent || 'too few answers to say'} tokens/s; thinking setting: ${sp.effort}${sp.thinking ? `; the exam with thinking: ${sp.thinking.score}/${sp.thinking.of}, ${sp.thinking.plainMs ? (sp.thinking.ms / sp.thinking.plainMs).toFixed(1) : '?'}x the time (${sp.thinking.helps})` : ''}`,
        `Tried: ${(p?.tried || []).map((x) => `${x.ctx}${x.threads ? `/${x.threads} threads` : ''}: ${x.ok ? `${x.tps} tokens/s at ${x.gpuPct ?? '?'}% on the card` : 'did not fit'}`).join('; ') || '-'}`);
      if (!p?.tps && sp.ready) add('warn', p?.provisional ? 'doctor.fitted' : 'doctor.notTuned', { model: gv.model, ctx: p?.ctx || 0, from: p?.fittedFrom || 0 }, 'tune');
      else if (p?.tps && p.gpuPct !== null && p.gpuPct > 0 && p.gpuPct < 99) add('warn', 'doctor.partGpu', { model: gv.model, pct: p.gpuPct, tps: p.tps }, 'open:localai');
      else if (p?.tps && sp.recent && sp.recent < p.tps * 0.5) add('warn', 'dbg.slower', { model: gv.model, tps: sp.recent, was: p.tps }, 'tune');
      if (on.speed === false) add('info', 'dbg.loopOff.speed');
      if (sp.effort === 'medium' && sp.thinking && sp.thinking.helps !== 'yes') add('info', 'dbg.thinkCost', { model: gv.model, x: sp.thinking.plainMs ? (sp.thinking.ms / sp.thinking.plainMs).toFixed(1) : '?' }, 'settings');
    }
    this.coachFacts(facts, add, { checkup: true });
    this.ownFacts(facts);
    for (const a of tv.agents.filter((x) => x.failed)) add('warn', 'dbg.trainingFailed', { name: this.name(a.id), error: a.failed.error || 'err.unknown' }, `train:${a.id}`);
    if (tv.next?.why && !['off', 'doneToday', 'going'].includes(tv.next.why)) facts.push(`Nobody trains by itself right now: ${tv.next.why}`);
    if (!tv.settings?.on) add('info', 'dbg.trainingOff');
    for (const k of ['reviews', 'playbooks', 'exams', 'tune']) if (on[k] === false) add('info', `dbg.loopOff.${k}`);
    const exam = gv.exams.find((e) => e.model === gv.model);
    if (!exam && gv.model) add('info', 'dbg.noExam', { model: gv.model }, 'exam');
    else if (exam && exam.score < exam.of) add(exam.score <= exam.of / 2 ? 'warn' : 'info', 'dbg.examWrong', { model: exam.model, score: exam.score, of: exam.of, wrong: exam.results.filter((r) => !r.ok).map((r) => r.id).join(', ') }, exam.score <= exam.of / 2 ? 'open:localai' : 'exam');
    const lastTen = g.reviews.slice(0, 10);
    if (lastTen.filter((r) => r.failed).length >= 3) add('warn', 'dbg.reviewsFail', { n: lastTen.filter((r) => r.failed).length }, 'open:localai');
    if (gv.team.reviews >= 5 && gv.team.score && gv.team.score < 5) add('warn', 'dbg.lowScores', { score: gv.team.score }, 'open:localai');
  }

  async gather_usage({ facts, add }) {
    const u = await this.hq.usage();
    facts.push(`Totals: ${u.totals.calls} answers, ${u.totals.input} tokens read, ${u.totals.output} written, ${Math.round(u.totals.ms / MIN)} min`, '', '## Models', ...u.models.map((m) => `- ${m.id}: ${m.calls} answers, ${m.tps} tokens/s, last used ${ago(m.lastAt)}${m.bench?.tps ? `, speed test ${m.bench.tps} tokens/s` : ''}`), '', `In memory now: ${u.local.loaded.map((m) => m.id).join(', ') || 'nothing'}`);
    for (const m of u.models.filter((x) => x.tps && x.tps < 4 && Date.now() - x.lastAt < 7 * 86400_000).slice(0, 2)) add('warn', 'dbg.slowModel', { model: m.id, tps: m.tps }, 'open:localai');
    if (!u.totals.calls) add('info', 'dbg.noUsage');
    const recent = u.models.filter((m) => Date.now() - m.lastAt < 86400_000);
    if (recent.length > 2) add('info', 'dbg.manyModels', { n: recent.length }, 'settings');
  }

  gather_library({ facts, add }) {
    const docs = this.hq.library.list();
    facts.push(`## ${docs.length} documents`, ...docs.slice(0, 40).map((d) => `- ${d.name} (${Math.round((d.size || 0) / 1024)} KB, by ${d.by || 'the user'}, ${ago(d.updated)})`));
    if (!docs.length) add('info', 'dbg.libraryEmpty');
    for (const d of docs.filter((x) => (x.size || 0) > 60 * 1024).slice(0, 3)) add('info', 'dbg.bigDoc', { name: d.name, kb: Math.round(d.size / 1024) });
  }

  gather_records({ facts, add }) {
    const s = this.hq.stats();
    const done = s.days.reduce((n, d) => n + d.done, 0);
    const failed = s.days.reduce((n, d) => n + d.failed, 0);
    facts.push(`Last 30 days: ${done} done, ${failed} failed, ${s.days.reduce((n, d) => n + d.minutes, 0)} minutes of AI work; open tasks ${s.open}; recurring ${s.recurring}`, '', '## Agents', ...s.agents.map((a) => `- ${this.name(a.id)}: ${a.done} done, ${a.failed} failed, level ${a.level}`));
    if (done + failed >= 8 && failed / (done + failed) > 0.25) add('warn', 'dbg.failRate', { pct: Math.round((failed / (done + failed)) * 100) }, 'open:results');
    if (!done && !failed) add('info', 'dbg.noRecords');
  }

  gather_connections({ facts, add }) {
    const c = this.hq.connections();
    facts.push(`## Connections`, '```json', JSON.stringify(c, null, 1).slice(0, 4000), '```');
    if (c.search?.offline) add('warn', 'dbg.offlineWeb', {}, 'online');
    if (!c.notify?.set) add('info', 'dbg.noNotify', {}, 'open:connections');
    if (c.folder?.set && !c.folder.ok) add('warn', 'dbg.folderError', { error: c.folder.error || '' }, 'open:connections');
    if (c.business && c.business.filled < 3) add('info', 'dbg.profileEmpty', c.business, 'open:engine');
    this.coachFacts(facts, add);
  }

  // Our own AI: how big it is, what it has learned, and its jobs.
  ownFacts(facts) {
    const v = this.hq.runtime.own?.view();
    if (!v) return;
    if (!v.on) return void facts.push('', '## Our own AI', 'Switched off.');
    const m = v.mind;
    facts.push('', '## Our own AI (a small language model of our own, trained only on this PC from the team\'s work; it does not do tasks)',
      m ? `Stage ${m.stageName} (${m.stage + 1} of ${m.stages}), ${m.params} numbers; has read ${m.tokens} tokens; loss on text it never learned from ${m.firstVal ?? '?'} at birth, ${m.val ?? '?'} now (lower is better); ${v.learning ? 'learning now' : m.resting === 'learned' ? 'has learned what its size can hold for now' : 'learns while the team is idle'}; learned ${Math.round(v.learnedTodayMs / 60000)} of at most ${v.learnMinutes} minutes today` : 'Not born yet (it is born the first time the team is idle).',
      `It has seen ${v.tasks} finished tasks and ${v.checks} checks by Brain 1.`,
      ...v.jobs.map((j) => `- job "${j.id}": ${j.on ? j.phase : 'switched off'}${j.right !== null && j.right !== undefined ? `, right ${j.right}% of its last ${j.sure} sure guesses` : ''}${j.acted ? `, used ${j.acted} times, saved ${Math.round(j.savedMs / 1000)} s` : ''}${j.backWhy ? ` (taken back: ${j.backWhy})` : ''}`));
  }

  // Brain 1: what it's on, whether it works, and what it did lately.
  coachFacts(facts, add, { checkup = false } = {}) {
    const cv = this.hq.runtime.coach?.view();
    if (!cv) return;
    if (!cv.provider) {
      facts.push('', "## Brain 1 (Agent HQ's own brain)", 'Not connected. Claude or Gemini can be connected with an API key to check every answer of the local AI, send weak work back once, write the playbooks and give the local model check-ups.');
      return;
    }
    const jobs = Object.entries(cv.jobs).map(([k, on]) => `${k} ${on ? 'on' : 'off'}`).join(', ');
    facts.push('', "## Brain 1 (Agent HQ's own brain)",
      `On ${cv.provider === 'claude' ? 'Claude' : 'Gemini'}, model ${cv.model || '(none chosen)'}; ${cv.on ? 'working' : `not working right now: ${cv.problem}`}; jobs: ${jobs}`,
      `Today: ${cv.today.calls} of at most ${cv.perDay} questions, ${cv.today.input} tokens read, ${cv.today.output} written`,
      cv.last ? `Last question ${ago(cv.last.at)} (${cv.last.job}): ${cv.last.ok ? `answered in ${Math.round((cv.last.ms || 0) / 1000)} s` : `failed: ${cv.last.error}${cv.last.detail ? ` (${clip(cv.last.detail, 160)})` : ''}`}` : 'Not asked anything yet',
      cv.checkups[0] ? `Last check-up ${ago(cv.checkups[0].at)} of ${cv.checkups[0].model}: ${clip(cv.checkups[0].summary, 400)}` : 'No check-up yet',
      cv.notes.length ? `Coach notes the local model reads with every task:\n${cv.notes.map((n) => `- ${n}`).join('\n')}` : 'No coach notes yet');
    if (['coach.badKey', 'coach.noAccess', 'coach.noModel', 'coach.noKey', 'coach.noModelChosen'].includes(cv.problem)) add('warn', 'dbg.coachBroken', { problem: cv.problem }, 'coach');
    else if (cv.problem === 'coach.limit') add('info', 'dbg.coachLimit', { n: cv.perDay }, 'coach');
    else if (cv.problem === 'coach.offlineMode') add('info', 'dbg.coachOffline', {}, 'online');
    else if (cv.last && !cv.last.ok && Date.now() - cv.last.at < 3600_000) add('warn', 'dbg.coachFailing', { error: cv.last.error }, 'coach');
    if (checkup && cv.on && cv.jobs.checkup && !cv.checkups.length) add('info', 'dbg.noCheckup', {}, 'checkup');
  }

  async gather_settings({ facts, add }) {
    const { config, host } = this.hq;
    const d = config.data;
    const hw = await host.hardware();
    let ctxMax = 0;
    const ov = host.isUp() ? await host.overview().catch(() => null) : null;
    const team = ov?.models.find((m) => m.team);
    if (team) ctxMax = team.contextLength || 0;
    facts.push(
      `Language ${d.language}; team model ${d.defaultModel || '(none)'}; thinking ${d.effort}; max steps per task ${d.maxSteps}`,
      `Local AI at ${d.localUrl}; text read at once ${d.localContext} tokens${ctxMax ? ` (the model can read ${ctxMax})` : ''}; agents at the same time ${d.localParallel || 'automatic'}; keep in memory ${d.localKeepAlive}; start with Agent HQ ${d.localAutoStart !== false}; load at once ${d.localPreload !== false}`,
      `Offline mode ${d.offline}; web search ${d.searchProvider}; work hours ${d.workHours?.on ? `${d.workHours.from}-${d.workHours.to}` : 'off'}; an agent waits ${d.askTimeoutHours} h for an answer`,
      `This PC: ${hw.ramGB} GB memory, ${hw.cores} cores, graphics ${hw.vramGB} GB`,
    );
    if (ctxMax && d.localContext > ctxMax) add('warn', 'dbg.contextTooBig', { ctx: d.localContext, max: ctxMax }, 'settings');
    if (d.localContext >= 32768 && hw.ramGB < 24) add('warn', 'dbg.contextMemory', { ctx: d.localContext, ram: hw.ramGB }, 'settings');
    if ((Number(d.localParallel) || 0) > 2 && hw.ramGB < 24) add('warn', 'dbg.parallelHigh', { n: d.localParallel, ram: hw.ramGB }, 'settings');
    if (d.maxSteps < 8) add('warn', 'dbg.fewSteps', { n: d.maxSteps }, 'settings');
    if (d.offline) add('info', 'dbg.offlineWeb', {}, 'online');
  }

  async gather_upgrade({ facts, add }) {
    const p = await this.hq.upgrader.plan();
    facts.push(
      `Ollama: running ${p.ollama.running}, installed ${p.ollama.installed}, version ${p.ollama.version || '?'}, newest ${p.ollama.latest || '?'}`,
      `Team model ${p.main || '(none)'}; models used: ${p.models.map((m) => `${m.id} (downloaded ${m.installed}, tools ${m.tools})`).join(', ')}`,
      `A stronger model for this PC: ${p.stronger ? `${p.stronger.to} (${p.stronger.size} GB)` : 'none'}; offline ${p.offline}; upgrades by itself weekly: ${p.auto}`,
      `Last upgrade: ${p.last ? JSON.stringify(p.last).slice(0, 800) : 'never'}`,
    );
    if (p.ollama.updatable) add('warn', 'doctor.outdated', { version: p.ollama.version, latest: p.ollama.latest }, p.ollama.canUpdate ? 'update' : 'download');
    if (p.stronger) add('info', 'dbg.stronger', { from: p.stronger.from, to: p.stronger.to, size: p.stronger.size }, `pull:${p.stronger.to}`);
    for (const m of p.models.filter((x) => x.tools === false)) add('warn', 'doctor.noTools', { model: m.id, better: p.stronger?.to || '' }, p.stronger ? `pull:${p.stronger.to}` : 'open:localai');
    for (const m of p.models.filter((x) => !x.installed)) add('bad', 'doctor.modelMissing', { model: m.id }, `pull:${m.id}`);
    for (const st of (p.last?.summary || []).filter((x) => x.state === 'failed')) add('warn', 'dbg.upgradeStepFailed', { step: st.id, error: st.text || '' }, 'open:upgrade');
  }
}
