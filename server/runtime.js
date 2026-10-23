import { EventEmitter } from 'node:events';
import { AGENTS, getAgent } from './agents.js';
import { runTool, toolStatus, toolsFor } from './tools.js';
import { runWithProvider } from './providers.js';
import { loadAttachments } from './uploads.js';

const LANGUAGE_NAMES = { en: 'English', tr: 'Turkish (Türkçe)', es: 'Spanish (Español)', de: 'German (Deutsch)' };

// Runs every agent's queue around the clock. Each agent works on one task at
// a time; all ten work in parallel. Recurring tasks re-queue themselves.
//
// Events: 'agent' (live status), 'task' (task changed), 'log' (new log line),
// 'notes' (an agent's workspace changed).
export class Runtime extends EventEmitter {
  constructor({ store, config, workspaceDir, uploadsDir }) {
    super();
    this.store = store;
    this.config = config;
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

  tick() {
    if (this.store.paused) return;
    for (const agent of AGENTS) {
      if (this.running.has(agent.id)) continue;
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
    return [
      `You are ${name}, the ${agent.role} on the user's personal AI team. You live and work in a virtual HQ with nine teammates.`,
      agent.persona,
      '',
      'How you work:',
      '- Work autonomously until the task is fully done. Do not ask the user questions; make sensible assumptions and state them.',
      '- You have internet access: search the web and open pages to get current, accurate information. Cite the URLs you used.',
      '- Save substantial deliverables (reports, drafts, code, plans) with save_note so the user can open them later.',
      '- If part of a big task clearly fits a teammate better, you may hand it over with delegate_task.',
      '- End with a clear, well-structured final answer: what you did, the results, and sources.',
      `- Write your answer in ${lang}.`,
      '',
      'Your teammates:',
      team,
      brain.instructions ? `\nExtra instructions from the user:\n${brain.instructions}` : '',
    ].join('\n');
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
    this.log(task, 'info', `Run #${task.runs} started with ${brain.provider}${brain.model ? ` / ${brain.model}` : ''}`);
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
      workspaceDir: this.workspaceDir,
      signal: controller.signal,
      maxSteps: this.config.data.maxSteps,
      effort: brain.effort,
      attachments,
      system: this.systemPrompt(agent, brain),
      taskText: task.prompt,
      prompt: `Task from ${task.from === 'you' ? 'the user' : `your teammate ${getAgent(task.from)?.name || task.from}`} (assigned ${new Date().toString()}):\n\n${task.prompt}` +
        (task.repeatMinutes && task.result ? `\n\nThis is a recurring task. Your previous result was:\n${task.result.slice(0, 3000)}\n\nFocus on what is new or changed since then.` : ''),
      tools: toolsFor(brain.provider),
      log: (kind, text) => this.log(task, kind, text),
      setStatus: (status, activity) => this.setLive(agent.id, status, activity ?? this.live[agent.id].activity),
      addUsage: (inTok, outTok) => {
        this.store.bumpStat(agent.id, 'inputTokens', inTok);
        this.store.bumpStat(agent.id, 'outputTokens', outTok);
      },
      delegate: (targetId, prompt) => this.addTask({ agentId: targetId, prompt, from: agent.id, parentId: task.id }),
      onNotesChanged: () => this.emit('notes', { agentId: agent.id }),
      callTool: async (name, input) => {
        const detail = input?.query || input?.url || input?.filename || input?.agent_id || '';
        this.setLive(agent.id, toolStatus(name), detail);
        this.log(task, 'tool', `${name}: ${detail}`);
        const out = await runTool(name, input, ctx);
        if (out.is_error) this.log(task, 'error', out.content);
        return out;
      },
    };

    try {
      const result = await runWithProvider(ctx);
      task.result = result || '(no answer)';
      task.status = 'done';
      task.lastOutcome = 'done';
      this.log(task, 'result', 'Finished');
      this.store.bumpStat(agent.id, 'done');
      this.setLive(agent.id, 'done', task.prompt);
    } catch (err) {
      if (controller.signal.aborted) {
        task.status = task.requeue ? 'queued' : 'cancelled';
        task.lastOutcome = task.requeue ? 'paused' : 'cancelled';
        this.log(task, 'info', task.requeue ? 'Paused' : 'Cancelled by you');
      } else {
        task.status = 'failed';
        task.lastOutcome = 'failed';
        task.error = err?.message || String(err);
        this.log(task, 'error', task.error);
        this.store.bumpStat(agent.id, 'failed');
        this.setLive(agent.id, 'error', task.error);
      }
    } finally {
      const pausedMidRun = task.requeue;
      delete task.requeue;
      task.finishedAt = Date.now();
      if (task.repeatMinutes && task.status !== 'cancelled' && !pausedMidRun) {
        task.status = 'queued';
        task.nextRunAt = Date.now() + task.repeatMinutes * 60_000;
      }
      this.running.delete(agent.id);
      this.live[agent.id].taskId = null;
      this.store.save();
      this.emit('task', this.store.summary(task));
      this.setLive(agent.id, this.live[agent.id].status);
      // show the done/error bubble for a moment, then go back to idle
      setTimeout(() => {
        if (!this.running.has(agent.id)) this.setLive(agent.id, 'idle', '');
      }, 6000);
    }
  }
}
