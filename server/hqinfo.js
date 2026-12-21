// What Brain 1's chat may read of Agent HQ (brain1chat.js): the whole
// picture at a glance, every screen's facts and checks (debugger.js gathers
// them, as for "Debug with AI"), the tasks, one task in full, the live feed
// and the studio. Those only read. And what it may change to fix what it
// finds (the hq_* actions): run a task again or stop it, let an agent rest
// or wake it, start or stop the Money engine, have the studio make a video,
// set who does the team's work by default. Each action asks the owner first,
// in the chat, and only from this PC.

import { AGENTS, getAgent } from './agents.js';
import { SECTIONS } from './debugger.js';
import { earningsText } from '../public/js/earnings.js';

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const when = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const ago = (ms) => {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const STATES = ['all', 'running', 'queued', 'waiting', 'failed', 'done', 'cancelled'];

// The actions (each one asked first: brain1chat.js asks before calling it).
export const HQ_ACTIONS = ['hq_retry_task', 'hq_cancel_task', 'hq_agent_rest', 'hq_engine', 'hq_studio_video', 'hq_default_worker'];
export function hqActionSpecs({ studio = false } = {}) {
  const agents = AGENTS.map((a) => a.id);
  return [
    { name: 'hq_retry_task', description: 'Run a failed or stopped task again, now (the owner is asked first). brain: who does it this time (leave it out for as before).', schema: { type: 'object', properties: { task_id: { type: 'string' }, brain: { type: 'string', enum: ['local', 'claude', 'gemini'] } }, required: ['task_id'] } },
    { name: 'hq_cancel_task', description: 'Stop a running or waiting task (the owner is asked first).', schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'hq_agent_rest', description: 'Let an agent rest (it takes no work) or wake it up again (the owner is asked first).', schema: { type: 'object', properties: { agent_id: { type: 'string', enum: agents }, rest: { type: 'boolean', description: 'true: rest; false: wake up' } }, required: ['agent_id', 'rest'] } },
    { name: 'hq_engine', description: "The Money engine: start it (every sector's jobs on their schedules), stop it, or run its waiting jobs now (the owner is asked first).", schema: { type: 'object', properties: { action: { type: 'string', enum: ['start', 'stop', 'now'] } }, required: ['action'] } },
    ...(studio ? [{ name: 'hq_studio_video', description: "Have the studio make a new video for one of its channels (the owner is asked first): the channel's id from hq_studio, and a topic if you have one.", schema: { type: 'object', properties: { channel_id: { type: 'string' }, topic: { type: 'string' } }, required: ['channel_id'] } }] : []),
    { name: 'hq_default_worker', description: "Set who does the team's work by default: the local AI, Claude or Gemini (the owner is asked first).", schema: { type: 'object', properties: { who: { type: 'string', enum: ['local', 'claude', 'gemini'] } }, required: ['who'] } },
  ];
}

export function hqToolSpecs({ studio = false, autonomy = false } = {}) {
  const agents = AGENTS.map((a) => a.id);
  return [
    { name: 'hq_overview', description: "Agent HQ at a glance, right now: each agent and what it does, the tasks (running, waiting, failed and done lately), the local AI, Brain 1, Claude's and Gemini's work today, the Money engine and its earnings, the studio, the browser and accounts, the server.", schema: { type: 'object', properties: {} } },
    { name: 'hq_screen', description: `What one of Agent HQ's screens shows, with Agent HQ's own checks of it (problems found, and their fix). Screens: localai (the local AI, models, memory, speed), team, agent (one agent: give agent_id), live, results, questlog (all tasks), engine (the Money engine), missions, research, training (self-improvement), usage (AI usage and cost), library, records, connections, settings, upgrade.`, schema: { type: 'object', properties: { screen: { type: 'string', enum: SECTIONS }, agent_id: { type: 'string', enum: agents } }, required: ['screen'] } },
    { name: 'hq_tasks', description: 'Tasks, newest first: id, agent, state, who does it (the local AI, Claude or Gemini), title, when, and the error of failed ones. Filter by state, agent, the last N hours and words.', schema: { type: 'object', properties: { status: { type: 'string', enum: STATES }, agent_id: { type: 'string', enum: agents }, hours: { type: 'number', description: 'Only tasks made or run in the last N hours' }, search: { type: 'string', description: 'Words in the task or its result' }, limit: { type: 'integer', minimum: 1, maximum: 100 } } } },
    { name: 'hq_task', description: 'One task in full: its text, state, agent, AI model, steps, tokens and time, its log (the newest lines), its result or its error, and its question to the user if it asks one.', schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'hq_activity', description: "The newest steps across the whole team (the live feed): when, who, and what (tools, notes, errors).", schema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 200 } } } },
    ...(studio ? [{ name: 'hq_studio', description: "The Money engine's studio: its channels (Instagram, TikTok, YouTube), the videos it planned, made and posted, their numbers (views, likes, comments) and what works best.", schema: { type: 'object', properties: {} } }] : []),
    ...(autonomy ? [{ name: 'hq_autonomy', description: "The autonomous team: the ventures the agents started and run by themselves (their numbers, steps and log), the ideas waiting, what waits for the owner (permissions, questions), the permissions and what the team learned.", schema: { type: 'object', properties: {} } }] : []),
  ];
}

export class HqInfo {
  // hq: { runtime, store, config, host, coach, coachView(), browser, accounts, debuggers, words(key, vars), studio?, extras?() }
  constructor(hq) {
    this.hq = hq;
  }

  name(id) {
    return this.hq.config.data.agents?.[id]?.name || getAgent(id)?.name || id;
  }

  title(t) {
    return clip(t.digest?.title || t.prompt, 110);
  }

  // who does a task's work: the local AI, Claude or Gemini
  who(t) {
    if (t.perf?.claude || t.brain === 'claude') return 'Claude';
    if (t.perf?.gemini || t.brain === 'gemini') return 'Gemini';
    return t.perf?.model ? `local ${t.perf.model}` : 'local AI';
  }

  stateOf(t) {
    return t.question && !t.question.answer ? 'waiting' : t.status;
  }

  async overview() {
    const { runtime, store, config, host, coachView, browser, accounts, studio } = this.hq;
    const tasks = [...store.tasks.values()];
    const day = Date.now() - 86_400_000;
    const lines = [`# Agent HQ now (${when(Date.now())})`];
    if (store.paused) lines.push('⏸ All work is paused by the user.');
    if (config.data.offline) lines.push('📴 Offline mode is on.');
    lines.push('', '## Agents');
    for (const a of AGENTS) {
      const live = runtime.live?.[a.id] || {};
      const run = runtime.running?.get(a.id);
      const queued = tasks.filter((t) => t.agentId === a.id && t.status === 'queued').length;
      lines.push(`- ${this.name(a.id)} (${a.id}, ${a.role}): ${live.status || 'idle'}${run ? ` on task ${run.task.id} "${this.title(run.task)}" (step ${live.step || 0} of ${live.maxSteps || '?'}, ${this.who(run.task)})` : ''}${queued ? `; ${queued} queued` : ''}${config.agent(a.id).paused ? ' (resting)' : ''}`);
    }
    const count = (f) => tasks.filter(f).length;
    const failed = tasks.filter((t) => t.status === 'failed' && (t.finishedAt || t.createdAt) > day).sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
    const waiting = tasks.filter((t) => t.question && !t.question.answer);
    lines.push('', '## Tasks', `Running ${count((t) => t.status === 'running')}, queued ${count((t) => t.status === 'queued')}, waiting for the user ${waiting.length}, failed in the last 24 h ${failed.length}, done in the last 24 h ${count((t) => t.status === 'done' && (t.finishedAt || 0) > day)}, all kept ${tasks.length}.`);
    for (const t of waiting.slice(0, 5)) lines.push(`- waiting: ${t.id} ${this.name(t.agentId)} asks "${clip(t.question.text, 160)}"`);
    for (const t of failed.slice(0, 6)) lines.push(`- failed: ${t.id} ${this.name(t.agentId)} "${this.title(t)}": ${clip(t.error, 160)}`);
    const s = host?.status?.();
    if (s) lines.push('', '## The local AI', `${s.phase}${s.model ? `, team model ${s.model}` : ''}${s.app ? ` on ${s.app} ${s.version || ''}` : ''}${s.error ? ` — ${clip(s.error, 200)}` : ''}`);
    const c = coachView?.();
    if (c) lines.push('', '## Brain 1', `${c.provider ? `${c.provider} ${c.model || ''}` : 'not connected'}; ${c.on ? 'working' : `not checking now (${c.problem})`}; today ${c.today?.calls || 0} calls of ${c.perDay}.`);
    for (const p of ['claude', 'gemini']) {
      const v = runtime[`${p}View`]?.();
      if (v?.keySet) lines.push(`${p === 'claude' ? 'Claude' : 'Gemini'} doing the team's work: ${v.today.steps} of ${v.perDay} steps today, ${v.today.tasks} tasks${v.problem ? ` (${v.problem})` : ''}.`);
    }
    const going = runtime.engineTasks?.() || [];
    lines.push('', '## Money', `Money engine jobs going: ${going.length}.`, earningsText(store.earnings, { goal: config.data.incomeGoal }) || 'No income recorded yet.');
    if (studio) lines.push('', studio.overviewText());
    if (this.hq.autonomy) lines.push('', this.hq.autonomy.overviewText());
    if (browser) lines.push('', '## Browser and accounts', `${browser.connected ? `Chrome connected, ${browser.tabs.size} tabs in use` : 'Chrome not connected'}.`);
    if (accounts) {
      const v = accounts.view();
      const on = v.sites.filter((x) => x.on).map((x) => x.name);
      lines.push(`Signed in: ${on.length ? on.join(', ') : 'none seen yet'}. API keys: ${v.apis.filter((x) => x.set).map((x) => x.name).join(', ') || 'none'}.`);
    }
    const more = this.hq.extras ? await this.hq.extras().catch(() => '') : '';
    if (more) lines.push('', more);
    return lines.join('\n');
  }

  tasks({ status = 'all', agent_id: agentId = '', hours = 0, search = '', limit = 30 } = {}) {
    const { store } = this.hq;
    const since = Number(hours) > 0 ? Date.now() - Number(hours) * 3_600_000 : 0;
    const words = String(search || '').toLowerCase().split(/\s+/).filter(Boolean);
    const list = [...store.tasks.values()]
      .filter((t) => (status === 'all' || !STATES.includes(status) ? true : this.stateOf(t) === status))
      .filter((t) => !agentId || t.agentId === agentId)
      .filter((t) => !since || Math.max(t.createdAt || 0, t.finishedAt || 0, t.startedAt || 0) >= since)
      .filter((t) => !words.length || words.every((w) => `${t.prompt} ${t.result || ''} ${t.digest?.title || ''}`.toLowerCase().includes(w)))
      .sort((a, b) => Math.max(b.createdAt, b.finishedAt || 0) - Math.max(a.createdAt, a.finishedAt || 0))
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 30)));
    if (!list.length) return 'No tasks match.';
    return list.map((t) => `- ${t.id} · ${this.name(t.agentId)} · ${this.stateOf(t)} · ${this.who(t)} · "${this.title(t)}"${t.engine ? ` · Money engine (${t.engine})` : ''}${t.studio ? ' · studio' : ''} · made ${ago(t.createdAt)}${t.finishedAt ? `, finished ${ago(t.finishedAt)}` : ''}${t.status === 'failed' && t.error ? ` · error: ${clip(t.error, 140)}` : ''}`).join('\n');
  }

  task(id) {
    const t = this.hq.store.tasks.get(String(id || ''));
    if (!t) return null;
    const p = t.perf || {};
    const log = (t.log || []).slice(-40).map((e) => `[${when(e.t)}] ${e.kind}: ${clip(e.text, 300)}`).join('\n');
    return [
      `# Task ${t.id}: ${this.title(t)}`,
      `Agent: ${this.name(t.agentId)} · state: ${this.stateOf(t)} · runs: ${t.runs || 0} · ${this.who(t)}${p.model ? ` (${p.model})` : ''}`,
      `Made ${when(t.createdAt)}${t.startedAt ? ` · started ${when(t.startedAt)}` : ''}${t.finishedAt ? ` · finished ${when(t.finishedAt)}` : ''}${t.nextRunAt ? ` · next run ${when(t.nextRunAt)}` : ''}`,
      p.steps ? `Steps ${p.steps}, tokens read ${p.input || 0}, written ${p.output || 0}, ${Math.round((p.ms || 0) / 1000)} s with the model${p.tps ? `, ${p.tps} tokens/s` : ''}` : '',
      t.engine ? `Money engine job: ${t.engine}` : '',
      t.question && !t.question.answer ? `It asks the user: ${t.question.text}` : '',
      '',
      '## The task',
      clip(t.prompt, 3000),
      '',
      t.status === 'failed' ? `## Error\n${t.error}` : '',
      t.result ? `## Result${t.result.length > 6000 ? ' (the first part)' : ''}\n${t.result.slice(0, 6000)}` : '',
      '',
      '## Log (newest last)',
      log || '(empty)',
    ].filter((l) => l !== '').join('\n');
  }

  activity(limit = 60) {
    const feed = (this.hq.runtime.feed || []).slice(-Math.max(1, Math.min(200, Number(limit) || 60)));
    if (!feed.length) return 'Nothing happened yet.';
    return feed.map((e) => `[${when(e.t)}] ${this.name(e.agentId)} (task ${e.taskId}) ${e.kind}: ${clip(e.text, 220)}`).join('\n');
  }

  async screen(section, agentId = '') {
    if (!SECTIONS.includes(section)) return null;
    const { facts, checks } = await this.hq.debuggers.gather(section, agentId);
    const words = this.hq.words || ((k) => k);
    const checkLines = checks.map((c) => `- ${c.level.toUpperCase()}: ${words(c.text, c.vars)}${c.fix ? ` (the fix: ${c.fix})` : ''}${c.detail ? ` — ${clip(c.detail, 200)}` : ''}`);
    return [`# The "${section}" screen${section === 'agent' ? ` of ${this.name(agentId)}` : ''}`, '', '## What it shows', facts.join('\n').slice(0, 16_000), '', "## Agent HQ's own checks", checkLines.join('\n') || '(none)'].join('\n');
  }

  // What the owner is asked before an action, in their language.
  question(name, args = {}) {
    const tr = this.hq.config.data.language === 'tr';
    const task = this.hq.store.tasks.get(String(args.task_id || ''));
    const title = task ? `"${clip(task.digest?.title || task.prompt, 70)}" (${getAgent(task.agentId)?.name || task.agentId})` : String(args.task_id || '');
    const who = { local: tr ? 'yerel yapay zekâ' : 'the local AI', claude: 'Claude', gemini: 'Gemini' };
    const agent = getAgent(String(args.agent_id || ''))?.name || args.agent_id;
    const channel = this.hq.studio?.channel(String(args.channel_id || ''))?.name || args.channel_id;
    switch (name) {
      case 'hq_retry_task':
        return tr ? `${title} görevi yeniden çalışsın mı${args.brain ? ` (bu sefer ${who[args.brain]} yapsın)` : ''}?` : `Run the task ${title} again${args.brain ? ` (${who[args.brain]} does it this time)` : ''}?`;
      case 'hq_cancel_task':
        return tr ? `${title} görevi durdurulsun mu?` : `Stop the task ${title}?`;
      case 'hq_agent_rest':
        return tr ? `${agent} ${args.rest ? 'dinlensin mi (iş almaz)' : 'uyansın mı'}?` : `${args.rest ? 'Let' : 'Wake'} ${agent}${args.rest ? ' rest (it takes no work)' : ' up'}?`;
      case 'hq_engine':
        return tr ? { start: 'Para motoru başlasın mı?', stop: 'Para motoru dursun mu?', now: 'Para motorunun bekleyen işleri şimdi çalışsın mı?' }[args.action] || 'Para motoru?' : { start: 'Start the Money engine?', stop: 'Stop the Money engine?', now: "Run the Money engine's waiting jobs now?" }[args.action] || 'The Money engine?';
      case 'hq_studio_video':
        return tr ? `Stüdyo "${channel}" kanalına yeni bir video yapsın mı${args.topic ? `: "${clip(args.topic, 80)}"` : ''}?` : `Have the studio make a new video for "${channel}"${args.topic ? `: "${clip(args.topic, 80)}"` : ''}?`;
      case 'hq_default_worker':
        return tr ? `Ekibin işini varsayılan olarak ${who[args.who] || args.who} yapsın mı?` : `Have ${who[args.who] || args.who} do the team's work by default?`;
      default:
        return name;
    }
  }

  // An action the owner allowed: done, and what came of it.
  act(name, args = {}) {
    const { runtime, store, config, studio } = this.hq;
    const changed = () => this.hq.changed?.();
    if (name === 'hq_retry_task' || name === 'hq_cancel_task') {
      const task = store.tasks.get(String(args.task_id || ''));
      if (!task) return { content: `There is no task ${args.task_id}.`, isError: true };
      if (name === 'hq_cancel_task') {
        if (!['running', 'queued', 'waiting'].includes(task.status)) return { content: `Task ${task.id} isn't running or waiting (it is ${task.status}).`, isError: true };
        runtime.cancelTask(task.id);
        return { content: `Stopped task ${task.id}.` };
      }
      if (task.status === 'running') return { content: `Task ${task.id} is running now.`, isError: true };
      if (['local', 'claude', 'gemini'].includes(args.brain)) task.brain = args.brain;
      runtime.retry(task);
      return { content: `Task ${task.id} is in the queue again${args.brain ? `, for ${args.brain}` : ''}; it starts when its agent is free.` };
    }
    if (name === 'hq_agent_rest') {
      const agent = getAgent(String(args.agent_id || ''));
      if (!agent) return { content: `There is no agent ${args.agent_id}.`, isError: true };
      config.updateAgent(agent.id, { paused: Boolean(args.rest) });
      changed();
      return { content: `${agent.name} ${args.rest ? 'rests now (takes no work)' : 'is awake and takes work again'}.` };
    }
    if (name === 'hq_engine') {
      if (args.action === 'start') return { content: `The Money engine started: ${runtime.startEngine().length} jobs added (jobs already going and those switched off aren't).` };
      if (args.action === 'stop') return { content: `The Money engine stopped: ${runtime.stopEngine()} jobs stopped.` };
      if (args.action === 'now') return { content: `${runtime.runEngineNow()} waiting jobs run now.` };
      return { content: 'action is start, stop or now.', isError: true };
    }
    if (name === 'hq_studio_video') {
      if (!studio) return { content: 'The studio is not set up.', isError: true };
      try {
        const v = studio.make(String(args.channel_id || ''), { topic: String(args.topic || '') });
        return { content: `The studio is making video ${v.id}${args.topic ? ` about "${clip(args.topic, 80)}"` : ''}; it shows on the studio page, and waits there for the owner's OK.` };
      } catch (err) {
        return { content: `The studio couldn't (${err.key || err.message}).`, isError: true };
      }
    }
    if (name === 'hq_default_worker') {
      if (!['local', 'claude', 'gemini'].includes(args.who)) return { content: 'who is local, claude or gemini.', isError: true };
      config.update({ defaultWorker: args.who });
      changed();
      const why = args.who === 'local' ? '' : runtime.cloudProblem(args.who);
      return { content: `The team's work goes to ${args.who} by default now.${why ? ` (Right now it can't: ${why}; until then the local AI works.)` : ''}` };
    }
    return null;
  }

  // A call from Brain 1's chat: its answer as text.
  async call(name, args = {}) {
    if (HQ_ACTIONS.includes(name)) return this.act(name, args);
    if (name === 'hq_overview') return { content: await this.overview() };
    if (name === 'hq_tasks') return { content: this.tasks(args) };
    if (name === 'hq_task') {
      const text = this.task(args.task_id);
      return text ? { content: text } : { content: `There is no task ${args.task_id}.`, isError: true };
    }
    if (name === 'hq_activity') return { content: this.activity(args.limit) };
    if (name === 'hq_screen') {
      if (args.screen === 'agent' && !getAgent(String(args.agent_id || ''))) return { content: 'Give agent_id for the agent screen.', isError: true };
      const text = await this.screen(String(args.screen || ''), String(args.agent_id || ''));
      return text ? { content: text } : { content: `There is no screen "${args.screen}". Screens: ${SECTIONS.join(', ')}.`, isError: true };
    }
    if (name === 'hq_studio') return this.hq.studio ? { content: this.hq.studio.reportText() } : { content: 'The studio is not set up.', isError: true };
    if (name === 'hq_autonomy') return this.hq.autonomy ? { content: this.hq.autonomy.reportText() } : { content: 'The autonomous team is not here.', isError: true };
    return null;
  }
}
