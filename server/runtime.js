import { EventEmitter } from 'node:events';
import { AGENTS, getAgent } from './agents.js';
import { runTool, toolStatus, toolsFor } from './tools.js';
import { runWithProvider } from './providers.js';
import { loadAttachments } from './uploads.js';
import { explainError } from './errors.js';
import { costOf } from '../public/js/models.js';

const LANGUAGE_NAMES = { en: 'English', tr: 'Turkish (Türkçe)', es: 'Spanish (Español)', de: 'German (Deutsch)' };
// When the AI is busy or unreachable, try again after 1, 5 and 15 minutes.
const RETRY_MINUTES = [1, 5, 15];

class BudgetReached extends Error {}

// Runs every agent's queue around the clock. Each agent works on one task at
// a time; all ten work in parallel. Recurring tasks re-queue themselves.
// Agents whose AI isn't connected, and everyone once the daily spending limit
// is reached, leave their tasks waiting in the queue.
//
// Events: 'agent' (live status), 'task' (task changed), 'log' (new log line),
// 'notes' (an agent's workspace changed), 'budget' (spending changed).
export class Runtime extends EventEmitter {
  constructor({ store, config, memory, dataDir, workspaceDir, uploadsDir }) {
    super();
    this.store = store;
    this.config = config;
    this.memory = memory;
    this.dataDir = dataDir;
    this.workspaceDir = workspaceDir;
    this.uploadsDir = uploadsDir;
    this.running = new Map(); // agentId -> { task, controller }
    this.live = Object.fromEntries(AGENTS.map((a) => [a.id, { status: 'idle', activity: '', taskId: null }]));
  }

  start() {
    this.timer = setInterval(() => this.tick(), 1000);
  }

  stop() {
    clearInterval(this.timer);
    for (const { controller } of this.running.values()) controller.abort();
  }

  budget() {
    const limit = Number(this.config.data.dailyBudget) || 0;
    const spentToday = this.store.spentToday();
    return { spentToday, limit, over: limit > 0 && spentToday >= limit };
  }

  tick() {
    if (this.store.paused || this.budget().over) return;
    for (const agent of AGENTS) {
      if (this.running.has(agent.id) || !this.config.resolveBrain(agent.id).ready) continue;
      const task = this.store.nextDue(agent.id);
      if (task) this.run(agent, task);
    }
  }

  setPaused(paused) {
    this.store.paused = paused;
    this.store.save();
    if (paused) {
      // stop in-flight work and put it back in the queue for later
      for (const { task, controller } of this.running.values()) {
        task.requeue = true;
        controller.abort();
      }
    }
  }

  setLive(agentId, status, activity = '') {
    const live = this.live[agentId];
    live.status = status;
    if (activity !== undefined) live.activity = String(activity).slice(0, 140);
    this.emit('agent', { id: agentId, ...live, stats: this.store.stats[agentId] });
  }

  addTask(opts) {
    const task = this.store.createTask(opts);
    this.emit('task', this.store.summary(task));
    return task;
  }

  // A follow-up ("make it shorter") to a finished task, for the same agent.
  followUp(task, prompt) {
    return this.addTask({ agentId: task.agentId, prompt, followUpOf: task.id, team: task.team });
  }

  cancelTask(id) {
    const task = this.store.tasks.get(id);
    if (!task) return null;
    const run = this.running.get(task.agentId);
    if (run?.task === task) run.controller.abort();
    else if (task.status === 'queued') task.status = 'cancelled';
    task.repeatMinutes = 0;
    this.store.save();
    this.emit('task', this.store.summary(task));
    return task;
  }

  deleteTask(id) {
    const task = this.store.tasks.get(id);
    if (!task) return false;
    this.cancelTask(id);
    this.store.tasks.delete(id);
    this.store.save();
    this.emit('task', { id, deleted: true, agentId: task.agentId });
    return true;
  }

  log(task, kind, text) {
    const entry = this.store.addLog(task, kind, text);
    this.emit('log', { taskId: task.id, agentId: task.agentId, entry });
  }

  systemPrompt(agent, brain) {
    const name = this.config.data.agents[agent.id]?.name || agent.name;
    const lang = LANGUAGE_NAMES[this.config.data.language] || 'English';
    const team = AGENTS.filter((a) => a.id !== agent.id)
      .map((a) => `- ${a.id}: ${this.config.data.agents[a.id]?.name || a.name}, ${a.role}`)
      .join('\n');
    const memory = this.memory.read(agent.id).trim();
    return [
      `You are ${name}, the ${agent.role} on the user's personal AI team. You live and work in a virtual HQ with nine teammates.`,
      agent.persona,
      '',
      'How you work:',
      '- Work autonomously until the task is fully done. Do not ask the user questions; make sensible assumptions and state them.',
      '- You have internet access: search the web and open pages to get current, accurate information. Cite the URLs you used.',
      '- Save substantial deliverables (reports, drafts, code, plans) with save_note so the user can open them later.',
      '- If part of a big task clearly fits a teammate better, hand it over with delegate_task, then use wait_for_teammates to get their results.',
      '- When you learn something about the user that will matter later (preferences, goals, facts), save it with remember.',
      '- End with a clear, well-structured final answer: what you did, the results, and sources.',
      `- Write your answer in ${lang}.`,
      '',
      'Your teammates:',
      team,
      memory ? `\nYour memory (notes from earlier work, kept by you and the user):\n${memory}` : '',
      this.apps(agent.id).length ? `\nThe user gave you their own apps to use with run_app: ${this.apps(agent.id).map((a) => a.name).join(', ')}. Use them whenever a task calls for what they do.` : '',
      brain.instructions ? `\nExtra instructions from the user:\n${brain.instructions}` : '',
    ].join('\n');
  }

  apps(agentId) {
    return this.config.data.agents[agentId]?.apps || [];
  }

  taskPrompt(task) {
    const from = task.from === 'you' ? 'the user' : `your teammate ${getAgent(task.from)?.name || task.from}`;
    let prompt = `Task from ${from} (assigned ${new Date().toString()}):\n\n${task.prompt}`;
    const earlier = task.followUpOf && this.store.tasks.get(task.followUpOf);
    if (earlier) {
      prompt = `This is a follow-up to an earlier task of yours.\n\nEarlier task:\n${earlier.prompt}\n\nYour earlier answer:\n${earlier.result.slice(0, 12000)}\n\nThe user now asks (${new Date().toString()}):\n${task.prompt}`;
    }
    if (task.team) {
      prompt += '\n\nThis is a TEAM PROJECT and you lead it. Plan the work, hand the right parts to the right teammates with delegate_task (they work in parallel), call wait_for_teammates to collect their results, then combine everything into one polished final deliverable and save it with save_note.';
    }
    if (task.repeatMinutes && task.result) {
      prompt += `\n\nThis is a recurring task. Your previous result was:\n${task.result.slice(0, 3000)}\n\nFocus on what is new or changed since then.`;
    }
    return prompt;
  }

  async run(agent, task) {
    const controller = new AbortController();
    this.running.set(agent.id, { task, controller });
    const brain = this.config.resolveBrain(agent.id);
    task.status = 'running';
    task.startedAt = Date.now();
    task.error = '';
    task.runs += 1;
    this.live[agent.id].taskId = task.id;
    this.log(task, 'info', `Run #${task.runs} started with ${brain.provider} / ${brain.model}${task.team ? ' (team project)' : ''}`);
    this.emit('task', this.store.summary(task));
    this.setLive(agent.id, 'thinking', task.prompt);
    const attachments = await loadAttachments(this.uploadsDir, agent.id).catch(() => []);
    if (attachments.length) {
      const names = [...new Set(attachments.map((f) => f.name.split('/')[0]))];
      this.log(task, 'info', `Reading attached files: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`);
    }

    const ctx = {
      agent,
      task,
      brain,
      agentName: this.config.data.agents[agent.id]?.name || agent.name,
      dataDir: this.dataDir,
      workspaceDir: this.workspaceDir,
      apps: this.apps(agent.id),
      signal: controller.signal,
      maxSteps: this.config.data.maxSteps,
      effort: brain.effort,
      attachments,
      system: this.systemPrompt(agent, brain),
      taskText: task.prompt,
      prompt: this.taskPrompt(task),
      tools: toolsFor(brain.provider, { delegated: Boolean(task.parentId), apps: this.apps(agent.id) }),
      log: (kind, text) => this.log(task, kind, text),
      setStatus: (status, activity) => this.setLive(agent.id, status, activity ?? this.live[agent.id].activity),
      addUsage: (model, usage) => {
        const cost = costOf(model, usage);
        this.store.bumpStat(agent.id, 'inputTokens', (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0));
        this.store.bumpStat(agent.id, 'outputTokens', usage.output_tokens || 0);
        this.store.bumpStat(agent.id, 'costUSD', cost);
        this.store.addSpend(cost);
        task.costUSD = (task.costUSD || 0) + cost;
        this.emit('budget', this.budget());
      },
      checkBudget: () => {
        if (this.budget().over) throw new BudgetReached();
      },
      delegate: (targetId, prompt) => this.addTask({ agentId: targetId, prompt, from: agent.id, parentId: task.id }),
      getTask: (id) => this.store.tasks.get(id),
      remember: (note) => this.memory.add(agent.id, note),
      onNotesChanged: () => this.emit('notes', { agentId: agent.id }),
      callTool: async (name, input) => {
        const detail = input?.app || input?.query || input?.url || input?.filename || input?.agent_id || input?.note || '';
        this.setLive(agent.id, toolStatus(name), detail);
        this.log(task, 'tool', `${name}: ${detail}`);
        const out = await runTool(name, input, ctx);
        if (out.is_error) this.log(task, 'error', out.content);
        return out;
      },
    };

    let retryIn = 0;
    try {
      const result = await runWithProvider(ctx);
      task.result = result || '(no answer)';
      task.status = 'done';
      task.lastOutcome = 'done';
      task.attempts = 0;
      this.log(task, 'result', `Finished${task.costUSD ? ` (cost so far $${task.costUSD.toFixed(3)})` : ''}`);
      this.store.bumpStat(agent.id, 'done');
      this.memory.addTask(agent.id, task);
      this.setLive(agent.id, 'done', task.prompt);
    } catch (err) {
      if (err instanceof BudgetReached) {
        task.status = 'queued';
        task.lastOutcome = 'paused';
        task.requeue = true; // not a recurring re-schedule
        this.log(task, 'info', 'Paused: the daily spending limit was reached. It continues when the limit allows.');
        this.setLive(agent.id, 'idle', '');
      } else if (controller.signal.aborted) {
        task.status = task.requeue ? 'queued' : 'cancelled';
        task.lastOutcome = task.requeue ? 'paused' : 'cancelled';
        this.log(task, 'info', task.requeue ? 'Paused' : 'Cancelled by you');
      } else {
        const e = explainError(err);
        task.error = e.key;
        if (e.detail) this.log(task, 'error', e.detail);
        task.attempts = (task.attempts || 0) + 1;
        if (e.transient && task.attempts <= RETRY_MINUTES.length) {
          retryIn = RETRY_MINUTES[task.attempts - 1];
          task.status = 'queued';
          task.lastOutcome = 'retrying';
          task.nextRunAt = Date.now() + retryIn * 60_000;
          this.log(task, 'info', `Will try again in ${retryIn} min (attempt ${task.attempts + 1} of ${RETRY_MINUTES.length + 1})`);
          this.setLive(agent.id, 'idle', '');
        } else {
          task.status = 'failed';
          task.lastOutcome = 'failed';
          task.attempts = 0;
          this.store.bumpStat(agent.id, 'failed');
          this.setLive(agent.id, 'error', e.key);
        }
      }
    } finally {
      const keepSchedule = task.requeue || retryIn;
      delete task.requeue;
      task.finishedAt = Date.now();
      if (task.repeatMinutes && task.status !== 'cancelled' && !keepSchedule) {
        task.status = 'queued';
        task.nextRunAt = Date.now() + task.repeatMinutes * 60_000;
      }
      this.running.delete(agent.id);
      this.live[agent.id].taskId = null;
      this.store.save();
      // A task deleted while it ran stays deleted.
      if (this.store.tasks.has(task.id)) this.emit('task', this.store.summary(task));
      this.setLive(agent.id, this.live[agent.id].status);
      // show the done/error bubble for a moment, then go back to idle
      setTimeout(() => {
        if (!this.running.has(agent.id)) this.setLive(agent.id, 'idle', '');
      }, 6000);
    }
  }
}


