import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isRecurring } from './schedule.js';
import { digest } from '../public/js/digest.js';

const MAX_TASKS = 600;
const MAX_LOG = 200;
const KEEP_DAYS = 90;
export const PRIORITIES = { normal: 0, high: 1, urgent: 2 };
const FINISHED = ['done', 'failed', 'cancelled'];

// Tasks and their logs, persisted to data/state.json so the team picks up
// where it left off after a restart.
export class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'state.json');
    this.saveTimer = null;
    this.load();
  }

  load() {
    this.tasks = new Map();
    this.paused = false;
    this.stats = {}; // agentId -> { done, failed, inputTokens, outputTokens, costUSD }
    this.daily = {}; // 'YYYY-MM-DD' (local date) -> { cost, done, failed }
    this.agentSpend = {}; // 'YYYY-MM-DD' -> { agentId: dollars }
    this.achievements = {}; // achievement id -> unlocked at (ms)
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const t of raw.tasks || []) {
        // a task that was mid-run when the server stopped goes back in the queue
        if (t.status === 'running') t.status = 'queued';
        // a question asked by a run that no longer exists is asked again if needed
        if (t.question && !t.question.answer) delete t.question;
        t.priority ||= 'normal';
        t.log ||= [];
        // results from before the result cards existed get a title and summary
        if (t.result && !t.digest) t.digest = digest(t.result, t.prompt);
        this.tasks.set(t.id, t);
      }
      this.paused = Boolean(raw.paused);
      this.stats = raw.stats || {};
      this.daily = raw.daily || {};
      // older versions kept only the money spent per day
      for (const [day, cost] of Object.entries(raw.spend || {})) this.day(day).cost ||= cost;
      this.agentSpend = raw.agentSpend || {};
      this.achievements = raw.achievements || {};
    } catch {
      // first run
    }
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 800);
  }

  flush() {
    clearTimeout(this.saveTimer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const body = JSON.stringify({
      tasks: [...this.tasks.values()],
      paused: this.paused,
      stats: this.stats,
      daily: this.daily,
      agentSpend: this.agentSpend,
      achievements: this.achievements,
    });
    fs.writeFileSync(this.file + '.tmp', body);
    try {
      fs.renameSync(this.file + '.tmp', this.file);
    } catch {
      // Windows can refuse the swap while antivirus scans the file; write directly instead.
      fs.writeFileSync(this.file, body);
      fs.rmSync(this.file + '.tmp', { force: true });
    }
  }

  createTask({
    agentId, prompt, repeatMinutes = 0, schedule = null, startAt = 0, from = 'you', parentId = null, team = false,
    followUpOf = null, priority = 'normal', then = [], handoffFrom = null, chainStep = 0, chainLength = 0, engine = '', study = false,
  }) {
    const now = Date.now();
    const task = {
      id: crypto.randomUUID().slice(0, 8),
      agentId,
      prompt,
      from,
      parentId,
      team,
      followUpOf,
      priority: PRIORITIES[priority] !== undefined ? priority : 'normal',
      status: 'queued',
      repeatMinutes: repeatMinutes > 0 ? repeatMinutes : 0,
      schedule,
      // the next steps of a hand-off chain: [{ agentId, prompt }]
      then: Array.isArray(then) ? then : [],
      handoffFrom,
      chainStep,
      chainLength,
      engine, // the Money engine job this task runs (sectors.js), or ''
      study, // the agent studies its own past work and writes lessons (the upgrade)
      nextRunAt: Math.max(now, Number(startAt) || 0),
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      runs: 0,
      result: '',
      error: '',
      qa: [], // questions the agent asked you, with your answers
      log: [],
    };
    this.tasks.set(task.id, task);
    this.prune();
    this.save();
    return task;
  }

  addLog(task, kind, text) {
    const entry = { t: Date.now(), kind, text: String(text).slice(0, 4000) };
    task.log.push(entry);
    if (task.log.length > MAX_LOG) task.log.splice(0, task.log.length - MAX_LOG);
    this.save();
    return entry;
  }

  // The task an agent should do next: the most urgent due task, oldest first.
  nextDue(agentId) {
    const now = Date.now();
    let best = null;
    for (const t of this.tasks.values()) {
      if (t.agentId !== agentId || t.status !== 'queued' || t.nextRunAt > now) continue;
      const rank = PRIORITIES[t.priority] || 0;
      const bestRank = best ? PRIORITIES[best.priority] || 0 : -1;
      if (!best || rank > bestRank || (rank === bestRank && t.nextRunAt < best.nextRunAt)) best = t;
    }
    return best;
  }

  static today() {
    return new Date().toLocaleDateString('sv'); // YYYY-MM-DD in local time
  }

  day(date = Store.today()) {
    return (this.daily[date] ||= { cost: 0, done: 0, failed: 0 });
  }

  spentToday() {
    return this.daily[Store.today()]?.cost || 0;
  }

  agentSpentToday(agentId) {
    return this.agentSpend[Store.today()]?.[agentId] || 0;
  }

  addSpend(dollars, agentId = null) {
    if (!dollars) return;
    const today = Store.today();
    this.day(today).cost += dollars;
    if (agentId) {
      const spend = (this.agentSpend[today] ||= {});
      spend[agentId] = (spend[agentId] || 0) + dollars;
    }
    this.trimDays();
    this.save();
  }

  countOutcome(outcome) {
    if (outcome !== 'done' && outcome !== 'failed') return;
    this.day()[outcome] += 1;
    this.trimDays();
    this.save();
  }

  trimDays() {
    for (const map of [this.daily, this.agentSpend]) {
      for (const d of Object.keys(map).sort().slice(0, -KEEP_DAYS)) delete map[d];
    }
  }

  bumpStat(agentId, field, amount = 1) {
    const s = (this.stats[agentId] ||= { done: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUSD: 0 });
    s[field] = (s[field] || 0) + amount;
    this.save();
  }

  // Drop the oldest finished one-off tasks once we keep too many.
  prune() {
    if (this.tasks.size <= MAX_TASKS) return;
    const finished = [...this.tasks.values()]
      .filter((t) => !isRecurring(t) && FINISHED.includes(t.status))
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const t of finished.slice(0, this.tasks.size - MAX_TASKS)) this.tasks.delete(t.id);
  }

  // Finished one-off tasks (of one agent, or everyone's) that can be cleared away.
  finishedTasks(agentId = null) {
    return [...this.tasks.values()].filter((t) => (!agentId || t.agentId === agentId) && !isRecurring(t) && FINISHED.includes(t.status));
  }

  // Full-text search over task prompts, results and errors.
  search(query, limit = 80) {
    const words = String(query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out = [];
    for (const t of [...this.tasks.values()].sort((a, b) => b.createdAt - a.createdAt)) {
      const text = `${t.prompt}\n${t.result}\n${t.error}\n${(t.history || []).map((h) => h.result).join('\n')}`;
      const hay = text.toLocaleLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      const at = hay.indexOf(words[0]);
      out.push({ ...this.summary(t), snippet: text.slice(Math.max(0, at - 60), at + 180).replace(/\s+/g, ' ').trim() });
      if (out.length >= limit) break;
    }
    return out;
  }

  summary(task) {
    const { log, debug, draft, qa, history, ...rest } = task;
    return {
      ...rest,
      result: rest.result.slice(0, 600),
      resultTruncated: rest.result.length > 600,
      // earlier results as cards: no text or checklist (the full task has them)
      history: (history || []).map(({ result, digest: d, ...h }) => ({ ...h, digest: d && { title: d.title, summary: d.summary, steps: [] } })),
      logCount: log.length,
      debugged: Boolean(debug),
      qaCount: qa?.length || 0,
    };
  }
}
