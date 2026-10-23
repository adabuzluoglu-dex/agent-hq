import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_TASKS = 600;
const MAX_LOG = 200;

// Tasks and their logs, persisted to data/state.json so the team picks up
// where it left off after a restart.
export class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'state.json');
    this.tasks = new Map();
    this.paused = false;
    this.stats = {}; // agentId -> { done, failed, inputTokens, outputTokens, costUSD }
    this.spend = {}; // 'YYYY-MM-DD' (local date) -> dollars spent that day
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const t of raw.tasks || []) {
        // a task that was mid-run when the server stopped goes back in the queue
        if (t.status === 'running') t.status = 'queued';
        this.tasks.set(t.id, t);
      }
      this.paused = Boolean(raw.paused);
      this.stats = raw.stats || {};
      this.spend = raw.spend || {};
    } catch {
      // first run
    }
    this.saveTimer = null;
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 800);
  }

  flush() {
    clearTimeout(this.saveTimer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const body = JSON.stringify({ tasks: [...this.tasks.values()], paused: this.paused, stats: this.stats, spend: this.spend });
    fs.writeFileSync(this.file + '.tmp', body);
    try {
      fs.renameSync(this.file + '.tmp', this.file);
    } catch {
      // Windows can refuse the swap while antivirus scans the file; write directly instead.
      fs.writeFileSync(this.file, body);
      fs.rmSync(this.file + '.tmp', { force: true });
    }
  }

  createTask({ agentId, prompt, repeatMinutes = 0, from = 'you', parentId = null, team = false, followUpOf = null }) {
    const task = {
      id: crypto.randomUUID().slice(0, 8),
      agentId,
      prompt,
      from,
      parentId,
      team,
      followUpOf,
      status: 'queued',
      repeatMinutes: repeatMinutes > 0 ? repeatMinutes : 0,
      nextRunAt: Date.now(),
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      runs: 0,
      result: '',
      error: '',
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

  nextDue(agentId) {
    const now = Date.now();
    let best = null;
    for (const t of this.tasks.values()) {
      if (t.agentId !== agentId || t.status !== 'queued' || t.nextRunAt > now) continue;
      if (!best || t.nextRunAt < best.nextRunAt) best = t;
    }
    return best;
  }

  static today() {
    return new Date().toLocaleDateString('sv'); // YYYY-MM-DD in local time
  }

  spentToday() {
    return this.spend[Store.today()] || 0;
  }

  addSpend(dollars) {
    if (!dollars) return;
    const day = Store.today();
    this.spend[day] = (this.spend[day] || 0) + dollars;
    // keep 90 days
    for (const d of Object.keys(this.spend).sort().slice(0, -90)) delete this.spend[d];
    this.save();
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
      .filter((t) => !t.repeatMinutes && ['done', 'failed', 'cancelled'].includes(t.status))
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const t of finished.slice(0, this.tasks.size - MAX_TASKS)) this.tasks.delete(t.id);
  }

  summary(task) {
    const { log, debug, ...rest } = task;
    return { ...rest, result: rest.result.slice(0, 600), resultTruncated: rest.result.length > 600, logCount: log.length, debugged: Boolean(debug) };
  }
}
