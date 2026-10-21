// The agents' engine for the web version (a page hosted on claude.ai, e.g.
// for iPad). Same api()/subscribe() shape as public/js/transport.js, but
// instead of a server the work happens right here in the page:
//   - agents think with Claude through the viewer's own Claude account
//     (the artifact `sample` capability), so no API key is needed;
//   - tasks and settings are saved in the artifact's database (`db`),
//     private to the viewer, so they survive reloads and sync between
//     devices.
// Limits compared with the server version: the page can't reach the web,
// agents work only while the page is open, and nothing runs on a timer.
import { AGENTS } from './agents.js';

export const features = {
  providers: false,
  repeat: false,
  files: false,
  ipad: false,
  tokens: false,
  hintKey: 'web.hint',
};

const MAX_PARALLEL = 2; // Claude answers a couple of calls at once per viewer
const MAX_LOG = 60;
const MAX_RESULT = 120_000;
const STALE_RUN_MS = 15 * 60_000;
const LANGUAGE_NAMES = { en: 'English', tr: 'Turkish (Türkçe)' };
const TIER_LABELS = { quick: 'fast', default: 'balanced', complex: 'deep' };

const state = {
  tasks: new Map(),
  settings: { language: 'en', modelTier: 'default', paused: false, agents: {} },
  live: Object.fromEntries(AGENTS.map((a) => [a.id, { status: 'idle', activity: '', taskId: null }])),
  // Queued work starts only after a tap in this visit (Claude is never
  // called on page load), then keeps going through the queue.
  armed: false,
  brain: 'pending', // pending | ready | none | blocked | limited
  saving: 'pending', // pending | ready | none
};
const running = new Map(); // agentId -> { task, ctl }
let listener = () => {};
let sample = null;
let col = null; // this viewer's private collection in the artifact db

const DEVICE = (() => {
  try {
    let id = localStorage.getItem('hq-device');
    if (!id) localStorage.setItem('hq-device', (id = crypto.randomUUID().slice(0, 8)));
    return id;
  } catch {
    return crypto.randomUUID().slice(0, 8);
  }
})();

// Identifies this page load, so the database echo of its own writes can be skipped.
const PAGE = crypto.randomUUID().slice(0, 8);

function emit(name, data) {
  listener(name, data);
}

function use(name) {
  return window.claude?.use ? window.claude.use(name).catch(() => null) : Promise.resolve(null);
}

// ---------- views sent to the interface ----------

const own = (id) => state.settings.agents[id] || {};
const nameOf = (a) => own(a.id).name || a.name;

function stats(agentId) {
  const s = { done: 0, failed: 0, inputTokens: 0, outputTokens: 0 };
  for (const t of state.tasks.values()) {
    if (t.agentId !== agentId) continue;
    if (t.status === 'done') s.done++;
    if (t.status === 'failed') s.failed++;
  }
  return s;
}

function agentView(a) {
  const { persona, ...rest } = a;
  return {
    ...rest,
    name: nameOf(a),
    live: state.live[a.id],
    brain: {
      provider: 'default',
      name: own(a.id).name || '',
      instructions: own(a.id).instructions || '',
      effective: { provider: state.brain === 'none' ? 'none' : 'claude', model: TIER_LABELS[state.settings.modelTier] },
    },
    stats: stats(a.id),
  };
}

function summary(task) {
  const { log, ...rest } = task;
  return { ...rest, resultTruncated: false, logCount: log.length };
}

function snapshot() {
  return {
    agents: AGENTS.map(agentView),
    tasks: [...state.tasks.values()].sort((a, b) => b.createdAt - a.createdAt).map(summary),
    settings: { language: state.settings.language, modelTier: state.settings.modelTier },
    paused: state.settings.paused,
  };
}

function notices() {
  const out = [];
  const waiting = [...state.tasks.values()].filter((t) => t.status === 'queued').length;
  if (state.brain === 'none') out.push({ key: 'web.noBrain', bad: true });
  else if (state.brain === 'blocked') out.push({ key: 'web.notAllowed', bad: true });
  else if (waiting && !state.settings.paused && (!state.armed || state.brain === 'limited')) {
    out.push({ key: state.brain === 'limited' ? 'web.limitedWaiting' : 'web.waiting', vars: { n: waiting }, action: 'resume', actionKey: 'web.resume' });
  }
  if (state.saving === 'none') out.push({ key: 'web.noSave' });
  return out;
}

function emitNotices() {
  emit('notices', notices());
}

function setLive(agentId, status, activity) {
  const live = state.live[agentId];
  live.status = status;
  if (activity !== undefined) live.activity = String(activity).replace(/\s+/g, ' ').slice(0, 140);
  emit('agent', { id: agentId, ...live, stats: stats(agentId) });
}

// ---------- saving (artifact db) ----------

// One write at a time per document; a change made while a write is in
// flight is folded into the next write.
const writers = new Map();
function persist(docId, body) {
  if (!col) return;
  let w = writers.get(docId);
  if (!w) writers.set(docId, (w = { busy: false, next: null }));
  w.next = body;
  if (w.busy) return;
  w.busy = true;
  (async () => {
    while (w.next) {
      const value = w.next;
      w.next = null;
      try {
        if (value === 'delete') await col.doc(docId).delete();
        else await col.doc(docId).set(value);
      } catch (e) {
        console.warn('Agent HQ: could not save', docId, e?.code, e?.message);
      }
    }
    w.busy = false;
  })();
}

const taskDocId = (id) => `task-${id}`;
let revision = 0;
function saveTask(task) {
  // `rev` lets the database echo of our own write be recognised and skipped.
  task.rev = `${PAGE}:${++revision}`;
  persist(taskDocId(task.id), { kind: 'task', ...task, result: task.result.slice(0, MAX_RESULT) });
}
function saveSettings() {
  persist('settings', { kind: 'settings', ...state.settings });
}

// Takes a task from the database; returns false when nothing changed.
function adoptRemoteTask(data) {
  const local = state.tasks.get(data.id);
  if (local && (local.rev === data.rev || String(data.rev).startsWith(`${PAGE}:`))) return false;
  const mine = running.get(data.agentId);
  if (mine?.task.id === data.id) return false; // this page is running it: local copy wins
  const task = { log: [], result: '', error: '', ...data };
  delete task.kind;
  // A run that was cut off (page closed, iPad asleep) can never finish.
  if (task.status === 'running' && (task.runner === DEVICE || Date.now() - task.startedAt > STALE_RUN_MS)) {
    task.status = 'failed';
    task.lastOutcome = 'failed';
    task.error = 'web.interrupted';
    saveTask(task);
  }
  state.tasks.set(task.id, task);
  return true;
}

async function initStorage() {
  const [db, user] = await Promise.all([use('db'), use('user')]);
  const uid = user ? await user.id().catch(() => null) : null;
  if (!db || !uid) {
    state.saving = 'none';
    emitNotices();
    return;
  }
  col = db.collection(`data/users/${uid}`);
  let first = true;
  col.onSnapshot(
    (snap) => {
      // Only changes from elsewhere (another device, an earlier visit) update
      // the screen; the echo of this page's own writes is skipped.
      let settingsChanged = false;
      const changed = [];
      for (const change of snap.docChanges()) {
        const data = change.doc.data();
        if (change.type === 'removed') {
          if (data?.kind === 'task' && state.tasks.has(data.id) && running.get(data.agentId)?.task.id !== data.id) {
            state.tasks.delete(data.id);
            changed.push({ id: data.id, deleted: true, agentId: data.agentId });
          }
          continue;
        }
        if (data?.kind === 'settings') {
          const { kind, ...settings } = data;
          const next = { ...state.settings, ...settings, agents: settings.agents || {} };
          if (JSON.stringify(next) !== JSON.stringify(state.settings)) {
            state.settings = next;
            settingsChanged = true;
          }
        } else if (data?.kind === 'task' && adoptRemoteTask(data)) changed.push(summary(state.tasks.get(data.id)));
      }
      state.saving = 'ready';
      if (first || settingsChanged) emit('snapshot', snapshot());
      else for (const task of changed) emit('task', task);
      first = false;
      emitNotices();
    },
    (e) => {
      console.warn('Agent HQ: saving stopped', e?.code);
      state.saving = 'none';
      emitNotices();
    },
  );
}

// ---------- running tasks ----------

function addLog(task, kind, text) {
  const entry = { t: Date.now(), kind, text: String(text).slice(0, 2000) };
  task.log.push(entry);
  if (task.log.length > MAX_LOG) task.log.splice(0, task.log.length - MAX_LOG);
  emit('log', { taskId: task.id, agentId: task.agentId, entry });
}

function buildPrompt(agent, task) {
  const lang = LANGUAGE_NAMES[state.settings.language] || 'English';
  const team = AGENTS.filter((a) => a.id !== agent.id)
    .map((a) => `- ${nameOf(a)}, ${a.role}`)
    .join('\n');
  const extra = own(agent.id).instructions;
  return [
    `You are ${nameOf(agent)}, the ${agent.role} on the user's personal AI team. You work in a virtual office with nine teammates.`,
    agent.persona,
    '',
    'How you work:',
    '- Complete the task fully in this one reply. Do not ask the user questions; make sensible assumptions and state them briefly.',
    "- You can't browse the web here. Use what you already know, and say clearly when something may be out of date or should be checked.",
    '- Format the answer in Markdown with clear headings and lists. Be concrete and practical.',
    `- Write your answer in ${lang}.`,
    extra ? `\nExtra instructions from the user:\n${extra}` : '',
    '',
    'Your teammates, for context:',
    team,
    '',
    `Task (given ${new Date(task.createdAt).toLocaleString()}):`,
    task.prompt,
  ].join('\n');
}

const ERROR_KEYS = {
  not_granted: 'web.notAllowed',
  sampling_disabled: 'web.notAllowed',
  not_declared: 'web.notAllowed',
  capability_disabled: 'web.notAllowed',
  capability_removed: 'web.notAllowed',
  rate_limited: 'web.rateLimited',
  session_expired: 'web.signIn',
  refused: 'web.refused',
  prompt_too_large: 'web.tooLong',
};

async function run(agent, task) {
  const ctl = new AbortController();
  running.set(agent.id, { task, ctl });
  Object.assign(task, { status: 'running', startedAt: Date.now(), runner: DEVICE, error: '', result: '', runs: (task.runs || 0) + 1 });
  addLog(task, 'info', `Run #${task.runs} started`);
  saveTask(task);
  emit('task', summary(task));
  setLive(agent.id, 'thinking', task.prompt);

  let lastEmit = 0;
  try {
    const { text, truncated } = await sample(buildPrompt(agent, task), {
      signal: ctl.signal,
      modelTier: state.settings.modelTier,
      cache: false,
      onText: ({ text }) => {
        task.result = text;
        if (state.live[agent.id].status !== 'writing') {
          addLog(task, 'tool', 'Writing the answer');
          setLive(agent.id, 'writing');
        }
        const now = Date.now();
        if (now - lastEmit > 400) {
          lastEmit = now;
          const lastLine = text.trim().split('\n').pop();
          setLive(agent.id, 'writing', lastLine);
          emit('task', summary(task));
        }
      },
    });
    task.result = text + (truncated ? '\n\n…' : '');
    task.status = 'done';
    task.lastOutcome = 'done';
    addLog(task, 'result', truncated ? 'Finished (answer was cut short)' : 'Finished');
    setLive(agent.id, 'done', task.prompt);
    state.brain = 'ready';
  } catch (e) {
    if (e?.code === 'cancelled') {
      task.status = task.requeue ? 'queued' : 'cancelled';
      task.lastOutcome = task.requeue ? 'paused' : 'cancelled';
      task.result = task.requeue ? '' : e.text || task.result;
      addLog(task, 'info', task.requeue ? 'Paused' : 'Stopped by you');
      setLive(agent.id, 'idle', '');
    } else {
      const key = ERROR_KEYS[e?.code] || 'web.failed';
      task.status = 'failed';
      task.lastOutcome = 'failed';
      task.error = key;
      task.result = e?.text || '';
      addLog(task, 'error', `${e?.code || 'error'}: ${e?.message || ''}`);
      setLive(agent.id, 'error', '');
      // Stop the queue where trying again right away can't work.
      if (key === 'web.notAllowed') state.brain = 'blocked';
      if (key === 'web.rateLimited' || key === 'web.signIn') state.brain = 'limited';
    }
  } finally {
    delete task.requeue;
    task.finishedAt = Date.now();
    running.delete(agent.id);
    saveTask(task);
    emit('task', summary(task));
    setTimeout(() => {
      if (!running.has(agent.id)) setLive(agent.id, 'idle', '');
    }, 6000);
    emitNotices();
    pump();
  }
}

// Start queued tasks, oldest first, while there's room.
function pump() {
  if (!sample || !state.armed || state.settings.paused || state.brain === 'blocked' || state.brain === 'limited') return;
  const queued = [...state.tasks.values()].filter((t) => t.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
  for (const task of queued) {
    if (running.size >= MAX_PARALLEL) break;
    if (running.has(task.agentId)) continue;
    const agent = AGENTS.find((a) => a.id === task.agentId);
    if (agent) run(agent, task);
  }
}

// Called on a tap: allow the queue to run in this visit.
function arm() {
  state.armed = true;
  if (state.brain === 'limited') state.brain = 'ready';
  pump();
  emitNotices();
}

// ---------- api() ----------

function newTask(agentId, prompt) {
  const task = {
    id: crypto.randomUUID().slice(0, 8),
    agentId,
    prompt: String(prompt).trim().slice(0, 20000),
    from: 'you',
    status: 'queued',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    runs: 0,
    result: '',
    error: '',
    log: [],
  };
  state.tasks.set(task.id, task);
  saveTask(task);
  return task;
}

function cancel(task) {
  const r = running.get(task.agentId);
  if (r?.task === task) r.ctl.abort();
  else if (task.status === 'queued') {
    task.status = 'cancelled';
    saveTask(task);
    emit('task', summary(task));
    emitNotices();
  }
}

export async function api(path, { method = 'GET', body = {} } = {}) {
  const [a, b, c] = path.split('/').filter(Boolean).slice(1); // drop "api"
  if (a === 'state') return snapshot();

  if (a === 'agents' && b) {
    const agent = AGENTS.find((x) => x.id === b);
    if (!agent) throw new Error('Unknown agent');
    if (c === 'tasks' && method === 'POST') {
      if (!String(body.prompt || '').trim()) throw new Error('Write a task first.');
      const task = newTask(agent.id, body.prompt);
      arm();
      return summary(task);
    }
    if (c === 'config' && method === 'PUT') {
      const next = { ...own(agent.id) };
      for (const k of ['name', 'instructions']) if (typeof body[k] === 'string') next[k] = body[k].trim().slice(0, k === 'name' ? 24 : 4000);
      state.settings.agents = { ...state.settings.agents, [agent.id]: next };
      saveSettings();
      return agentView(agent);
    }
  }

  if (a === 'settings' && method === 'PUT') {
    if (LANGUAGE_NAMES[body.language]) state.settings.language = body.language;
    if (TIER_LABELS[body.modelTier]) state.settings.modelTier = body.modelTier;
    saveSettings();
    emit('snapshot', snapshot());
    return snapshot().settings;
  }

  if (a === 'pause' && method === 'POST') {
    state.settings.paused = Boolean(body.paused);
    saveSettings();
    if (state.settings.paused) {
      for (const { task, ctl } of running.values()) {
        task.requeue = true;
        ctl.abort();
      }
    } else arm();
    emit('paused', { paused: state.settings.paused });
    emitNotices();
    return { paused: state.settings.paused };
  }

  if (a === 'resume' && method === 'POST') {
    arm();
    return {};
  }

  if (a === 'tasks' && b) {
    const task = state.tasks.get(b);
    if (!task) throw new Error('This task no longer exists.');
    if (!c && method === 'GET') return { ...task, log: [...task.log] };
    if (c === 'cancel') {
      cancel(task);
      return summary(task);
    }
    if (c === 'retry') {
      if (task.status === 'running') throw new Error('This task is already running.');
      Object.assign(task, { status: 'queued', error: '', createdAt: task.createdAt });
      saveTask(task);
      emit('task', summary(task));
      arm();
      return summary(task);
    }
    if (!c && method === 'DELETE') {
      cancel(task);
      state.tasks.delete(task.id);
      persist(taskDocId(task.id), 'delete');
      emit('task', { id: task.id, deleted: true, agentId: task.agentId });
      emitNotices();
      return { deleted: true };
    }
  }
  throw new Error('Not available in the web version.');
}

// ---------- subscribe() ----------

export function subscribe(on) {
  listener = on;
  on('snapshot', snapshot());
  on('connected');
  emitNotices();
  use('sample').then((s) => {
    sample = s;
    state.brain = s ? 'ready' : 'none';
    for (const a of AGENTS) emit('agentConfig', agentView(a));
    emitNotices();
    pump();
  });
  initStorage();
}
