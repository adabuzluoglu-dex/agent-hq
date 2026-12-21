import path from 'node:path';
import crypto from 'node:crypto';
import { isRecurring } from './schedule.js';
import { digest } from '../public/js/digest.js';
import { readJsonFile, writeJsonFile } from './safefile.js';

const MAX_TASKS = 600;
const HARD_MAX_TASKS = 1200; // results never opened are dropped too past this
const MAX_LOG = 200;
const OLD_LOG = 40; // log lines kept for a task finished more than a few days ago
const OLD_AFTER_MS = 3 * 86400_000;
const MAX_EARNINGS = 2000;
const KEEP_DAYS = 90;
export const PRIORITIES = { normal: 0, high: 1, urgent: 2 };
const FINISHED = ['done', 'failed', 'cancelled'];

// Tasks and their logs, persisted to data/state.json so the team picks up
// where it left off after a restart.
export class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'state.json');
    this.saveTimer = null;
    this.pruned = [];
    this.load();
  }

  load() {
    this.tasks = new Map();
    this.paused = false;
    this.stats = {}; // agentId -> { done, failed, inputTokens, outputTokens }
    this.daily = {}; // 'YYYY-MM-DD' (local date) -> { done, failed }
    this.achievements = {}; // achievement id -> unlocked at (ms)
    this.earnings = []; // money the user made: [{ id, amount, currency, source, note, at }]
    // AI use per model: { models: { model: totals }, days: { 'YYYY-MM-DD': { model: totals } } }
    this.usage = { models: {}, days: {} };
    this.skills = {}; // agentId -> { skill: xp } from self-training (training.js)
    this.growth = {}; // self-review, exams, tuning, playbooks (improve.js)
    this.debugReports = {}; // the latest "Debug with AI" report of each screen (debugger.js)
    const saved = readJsonFile(this.file);
    if (!saved) return; // first run
    try {
      const raw = saved.data;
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
      this.achievements = raw.achievements || {};
      this.earnings = Array.isArray(raw.earnings) ? raw.earnings : [];
      if (raw.usage?.models && raw.usage?.days) this.usage = raw.usage;
      if (raw.skills && typeof raw.skills === 'object') this.skills = raw.skills;
      if (raw.growth && typeof raw.growth === 'object') this.growth = raw.growth;
      if (raw.debugReports && typeof raw.debugReports === 'object') this.debugReports = raw.debugReports;
      this.compact();
    } catch (err) {
      console.error(`Some saved tasks couldn't be read: ${err.message}`);
    }
  }

  // Saved within a second of the first change. (A timer that every change
  // pushed back would never fire while the agents keep working.)
  save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 800);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const body = JSON.stringify({
      tasks: [...this.tasks.values()],
      paused: this.paused,
      stats: this.stats,
      daily: this.daily,
      achievements: this.achievements,
      earnings: this.earnings,
      usage: this.usage,
      skills: this.skills,
      growth: this.growth,
      debugReports: this.debugReports,
    });
    // a copy of the last good version is kept every hour (safefile.js)
    writeJsonFile(this.file, body, { keepCopyMs: 3600_000 });
  }

  createTask({
    agentId, prompt, repeatMinutes = 0, schedule = null, startAt = 0, from = 'you', parentId = null, team = false,
    followUpOf = null, priority = 'normal', then = [], handoffFrom = null, chainStep = 0, chainLength = 0, engine = '', study = false,
    training = false, research = null, after = [], maxSteps = 0, mission = null, attached = [], box = '', brain = '', browser = false, studio = null,
    autonomy = null,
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
      training, // a practice task the agent gave itself (training.js)
      research, // a Research Lab project: { question, depth, angle?, role: 'part' | 'report' }
      after: Array.isArray(after) ? after : [], // starts only once these tasks have finished
      maxSteps: Number(maxSteps) || 0, // its own step limit (0: the one in Settings)
      mission, // the ready-made mission it belongs to: { id, run }
      // files the user gave with this task: [{ id, name, kind, size }] in data/task-files/<box>/
      // (the agent gets them, and so do the tasks that grow out of it: uploads.js)
      attached: Array.isArray(attached) ? attached : [],
      box: attached?.length ? String(box) : '',
      // who does it: '' = its agent's choice, 'local' (the AI on this PC), 'claude' or 'gemini' (runtime.js brainFor)
      brain: ['local', 'claude', 'gemini'].includes(brain) ? brain : '',
      // given for the user's browser and accounts (the Accounts page): their tools come first
      browser: Boolean(browser),
      // the studio's (studio.js): posting a video or reading its numbers: { kind, videoId, channelId, files, trusted }
      ...(studio && typeof studio === 'object' ? { studio } : {}),
      // the autonomous team's (autonomy.js): { kind: 'ideas' | 'plan' | 'step' | 'review', ventureId, why, by }
      ...(autonomy && typeof autonomy === 'object' ? { autonomy } : {}),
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
  // allowed(task): only tasks that may start now (outside work hours).
  nextDue(agentId, allowed = null) {
    const now = Date.now();
    let best = null;
    for (const t of this.tasks.values()) {
      if (t.agentId !== agentId || t.status !== 'queued' || t.nextRunAt > now) continue;
      if (allowed && !allowed(t)) continue;
      if (this.waiting(t)) continue;
      const rank = PRIORITIES[t.priority] || 0;
      const bestRank = best ? PRIORITIES[best.priority] || 0 : -1;
      if (!best || rank > bestRank || (rank === bestRank && t.nextRunAt < best.nextRunAt)) best = t;
    }
    return best;
  }

  // True while a task still waits for the tasks it starts after (the
  // Research Lab's report waits for its research parts). A task that was
  // deleted counts as finished.
  waiting(task) {
    return (task.after || []).some((id) => {
      const t = this.tasks.get(id);
      return t && !FINISHED.includes(t.status);
    });
  }

  static today() {
    return new Date().toLocaleDateString('sv'); // YYYY-MM-DD in local time
  }

  day(date = Store.today()) {
    return (this.daily[date] ||= { done: 0, failed: 0 });
  }

  countOutcome(outcome) {
    if (outcome !== 'done' && outcome !== 'failed') return;
    this.day()[outcome] += 1;
    this.trimDays();
    this.save();
  }

  // One answer from a model: tokens and time, per model and per day.
  // { model, input, output, ms, evalMs }
  addUsage(u) {
    if (!u.model) return;
    const add = (t) => {
      t.calls = (t.calls || 0) + 1;
      t.input = (t.input || 0) + (u.input || 0);
      t.output = (t.output || 0) + (u.output || 0);
      t.ms = (t.ms || 0) + (u.ms || 0);
      // writing speed: only answers whose writing time is known count
      if (u.output && (u.evalMs || u.ms)) {
        t.speedTokens = (t.speedTokens || 0) + u.output;
        t.speedMs = (t.speedMs || 0) + (u.evalMs || u.ms);
      }
      return t;
    };
    const m = add((this.usage.models[u.model] ||= {}));
    m.local = true; // (models of online services, from earlier versions, are kept without it)
    m.lastAt = Date.now();
    const day = (this.usage.days[Store.today()] ||= {});
    add((day[u.model] ||= {}));
    this.trimDays();
    this.save();
  }

  trimDays() {
    for (const map of [this.daily, this.usage.days]) {
      for (const d of Object.keys(map).sort().slice(0, -KEEP_DAYS)) delete map[d];
    }
  }

  bumpStat(agentId, field, amount = 1) {
    const s = (this.stats[agentId] ||= { done: 0, failed: 0, inputTokens: 0, outputTokens: 0 });
    s[field] = (s[field] || 0) + amount;
    this.save();
  }

  // Drop the oldest finished one-off tasks once we keep too many. Starred
  // results are kept, and so are results the user hasn't opened yet, up to a
  // limit: past HARD_MAX_TASKS the oldest of those go too, or a team that
  // works day and night for someone who never looks would fill the disk.
  prune() {
    if (this.tasks.size <= MAX_TASKS) return;
    const oldest = (keepUnread) => [...this.tasks.values()]
      .filter((t) => !isRecurring(t) && FINISHED.includes(t.status) && !t.starred && !(keepUnread && t.unread))
      .sort((a, b) => a.createdAt - b.createdAt);
    const drop = (list, over) => {
      for (const t of list.slice(0, over)) {
        this.tasks.delete(t.id);
        this.pruned.push(t);
      }
    };
    drop(oldest(true), this.tasks.size - MAX_TASKS);
    if (this.tasks.size > HARD_MAX_TASKS) drop(oldest(false), this.tasks.size - HARD_MAX_TASKS);
  }

  // The tasks prune() dropped since the last call (so the screens drop them too).
  takePruned() {
    const gone = this.pruned;
    this.pruned = [];
    return gone;
  }

  // Finished one-off tasks (of one agent, or everyone's) that can be cleared
  // away. Starred results stay.
  finishedTasks(agentId = null) {
    return [...this.tasks.values()].filter((t) => (!agentId || t.agentId === agentId) && !isRecurring(t) && FINISHED.includes(t.status) && !t.starred);
  }

  // Keeps the saved file small: tasks that finished days ago keep only their
  // last log lines (their results stay whole).
  compact(now = Date.now()) {
    for (const t of this.tasks.values()) {
      if (t.status === 'running' || t.log.length <= OLD_LOG || now - (t.finishedAt || now) < OLD_AFTER_MS) continue;
      t.log.splice(0, t.log.length - OLD_LOG);
    }
  }

  // ---------- the earnings tracker ----------

  addEarning(entry) {
    const e = { id: crypto.randomUUID().slice(0, 8), ...entry };
    this.earnings = [...this.earnings, e].sort((a, b) => a.at - b.at).slice(-MAX_EARNINGS);
    this.save();
    return e;
  }

  removeEarning(id) {
    const before = this.earnings.length;
    this.earnings = this.earnings.filter((e) => e.id !== id);
    this.save();
    return this.earnings.length < before;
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
