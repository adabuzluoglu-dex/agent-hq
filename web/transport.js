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
import { CLAUDE_MODELS, fileKind, modelName } from './models.js';
import { binaryNote, decodeText, kindOf, officeText, readZip, sizeLabel } from './extract.js';
import { ENGINE_JOBS, businessText, cleanBusiness, engineJob, engineRules } from './sectors.js';
import { digest } from './digest.js';
import { EARNING_SOURCES, cleanEarning, cleanGoal, earningsSummary, earningsText, goalProgress, goalText } from './earnings.js';
import { missionById, missionSteps } from './missions.js';
import { journalOf } from './journal.js';

export const features = {
  providers: false,
  repeat: false,
  files: false,
  uploads: true,
  uploadMax: 50 * 1024 * 1024,
  system: false,
  models: true,
  ipad: false,
  tokens: false,
  setup: false, // always connected through the viewer's Claude account
  team: false, // a hosted page only calls Claude on a tap, so no autonomous team runs
  memory: true,
  notifications: false,
  download: false, // claude.ai pages can't start downloads
  apps: false, // a web page can't run programs on your computer
  debugger: false, // needs the server's general AI connection
  priority: true,
  schedule: false, // nothing runs on a timer in a web page
  chains: true,
  templates: true,
  questlog: true,
  library: false,
  records: false,
  rest: true,
  abilities: false,
  agentBudget: false,
  notify: false,
  backup: false,
  clear: true,
  search: false, // the quest log searches the tasks in the page instead
  engine: true, // the Money engine: here one round of every sector per click
  connections: false, // nothing to connect: the page runs on the viewer's Claude account
  upgrade: false, // no AI on the viewer's computer here
  workHours: false, // the team works while the page is open
  research: false, // the Research Lab needs teammates working together (full version)
  training: false, // self-training runs on the AI on a PC (full version)
  usage: false, // per-model usage needs the full version
  host: false, // no AI on the viewer's computer here
  hintKey: 'web.hint',
};

const MAX_PARALLEL = 2; // Claude answers a couple of calls at once per viewer
const MAX_LOG = 60;
const MAX_RESULT = 120_000;
const STALE_RUN_MS = 15 * 60_000;
const LANGUAGE_NAMES = { en: 'English', tr: 'Turkish (Türkçe)' };
const EFFORTS = ['low', 'medium', 'high'];
const MAX_FILES = 20;
const UPLOAD_LIMIT = features.uploadMax;
const FILE_TEXT_BYTES = 200_000; // one file's text, to fit a database document
const PROMPT_FILE_BYTES = 200_000; // all files' text in one task (Claude reads at most 256 KiB)
const IMAGE_BYTES = 170_000; // shrunk JPEG per image
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const FFLATE = 'https://cdn.jsdelivr.net/npm/fflate@0.8.3/umd/index.js';
const PRIORITY_RANK = { normal: 0, high: 1, urgent: 2 };
const FINISHED = ['done', 'failed', 'cancelled'];
const MAX_TEMPLATES = 40;
const HISTORY = 5; // earlier results kept per task (after a retry)
const HISTORY_CHARS = 20_000;
const MAX_CHAIN_STEPS = 3;

const state = {
  tasks: new Map(),
  files: new Map(), // files the user attached to agents (id -> file)
  // model: '' means automatic (Claude's balanced model); effort: '' means Claude decides
  settings: { language: 'en', model: '', effort: '', paused: false, agents: {}, templates: [], business: {} },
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

const modelOf = (id) => own(id).model || state.settings.model;
const effortOf = (id) => own(id).effort || state.settings.effort;

function agentView(a) {
  const { persona, ...rest } = a;
  const model = modelOf(a.id);
  return {
    ...rest,
    name: nameOf(a),
    live: state.live[a.id],
    brain: {
      provider: 'default',
      name: own(a.id).name || '',
      instructions: own(a.id).instructions || '',
      model: own(a.id).model || '',
      effort: own(a.id).effort || '',
      paused: Boolean(own(a.id).paused),
      effective: { provider: state.brain === 'none' ? 'none' : 'claude', model: model ? modelName(model) : '', effort: effortOf(a.id) },
    },
    files: filesOf(a.id).length,
    stats: stats(a.id),
  };
}

function filesOf(agentId) {
  return [...state.files.values()].filter((f) => f.agentId === agentId).sort((a, b) => a.createdAt - b.createdAt);
}

// In memory a file is { id, agentId, name, type: image|pdf|text, size, createdAt,
// text? | image? (base64 JPEG), truncated }; in the database it also has kind: 'file'.
const fileInfo = ({ id, agentId, name, type, size, createdAt, truncated }) => ({ id, agentId, name, kind: type, size, createdAt, truncated });

function summary(task) {
  const { log, history, ...rest } = task;
  return { ...rest, resultTruncated: false, logCount: log.length, history: (history || []).map(({ result, digest: d, ...h }) => ({ ...h, digest: d && { title: d.title, summary: d.summary, steps: [] } })) };
}

function snapshot() {
  return {
    agents: AGENTS.map(agentView),
    tasks: [...state.tasks.values()].sort((a, b) => b.createdAt - a.createdAt).map(summary),
    settings: { language: state.settings.language, model: state.settings.model, effort: state.settings.effort, templates: state.settings.templates || [], business: state.settings.business || {}, incomeGoal: cleanGoal(state.settings.incomeGoal) },
    paused: state.settings.paused,
    // the latest steps of all tasks, for the live feed
    feed: [...state.tasks.values()].flatMap((t) => t.log.slice(-20).map((e) => ({ ...e, taskId: t.id, agentId: t.agentId }))).sort((x, y) => x.t - y.t).slice(-80),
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
  // results saved before the result cards existed get a title and summary
  if (task.result && !task.digest && task.status === 'done') task.digest = digest(task.result, task.prompt);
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
      const filesChanged = new Set();
      for (const change of snap.docChanges()) {
        const data = change.doc.data();
        if (change.type === 'removed') {
          if (data?.kind === 'task' && state.tasks.has(data.id) && running.get(data.agentId)?.task.id !== data.id) {
            state.tasks.delete(data.id);
            changed.push({ id: data.id, deleted: true, agentId: data.agentId });
          }
          if (data?.kind === 'file' && state.files.delete(data.id)) filesChanged.add(data.agentId);
          continue;
        }
        if (data?.kind === 'file') {
          if (!state.files.has(data.id)) filesChanged.add(data.agentId);
          const { kind, ...file } = data;
          state.files.set(data.id, file);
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
      else {
        for (const task of changed) emit('task', task);
        for (const agentId of filesChanged) emitFiles(agentId);
      }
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

// Cuts text to at most `bytes` bytes of UTF-8.
function clip(text, bytes) {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= bytes) return { text, cut: false };
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (enc.encode(text.slice(0, mid)).length <= bytes) lo = mid;
    else hi = mid - 1;
  }
  return { text: text.slice(0, lo), cut: true };
}

// What an engine job reads about the money made: the whole picture for the
// money keeper and the lead, each sector's own numbers for the others, and
// the monthly goal for everyone.
function engineEarnings(agentId) {
  const list = state.settings.earnings || [];
  const goal = state.settings.incomeGoal;
  if (['ledger', 'sage'].includes(agentId)) return earningsText(list, { goal });
  if (EARNING_SOURCES.includes(agentId)) return earningsText(list, { sector: agentId, goal });
  return goalText(goal, list);
}

// The text part of the agent's files, shared fairly within the prompt budget.
function filesForPrompt(files, imagesSent) {
  if (!files.length) return '';
  const texts = files.filter((f) => f.text);
  const share = Math.floor(PROMPT_FILE_BYTES / Math.max(1, texts.length));
  const parts = files.map((f) => {
    if (f.image) return `- ${f.name} (image${imagesSent.includes(f) ? ', attached' : ", couldn't be attached this time"})`;
    if (!f.text) return `- ${f.name}: ${f.note || binaryNote(f.name, f.size)}`;
    const { text, cut } = clip(f.text, share);
    return `<file name="${f.name}"${f.type === 'pdf' ? ' type="text of a PDF"' : ''}>\n${text}${cut || f.truncated ? '\n…[the rest of this file is cut off]' : ''}\n</file>`;
  });
  return `\n\nFiles the user gave you to work with (use them whenever they're relevant):\n${parts.join('\n')}`;
}

function buildPrompt(agent, task, files = [], imagesSent = []) {
  const lang = LANGUAGE_NAMES[state.settings.language] || 'English';
  const team = AGENTS.filter((a) => a.id !== agent.id)
    .map((a) => `- ${nameOf(a)}, ${a.role}`)
    .join('\n');
  const extra = own(agent.id).instructions;
  const memory = (own(agent.id).memory || '').trim();
  const earlier = task.followUpOf && state.tasks.get(task.followUpOf);
  const previous = task.handoffFrom && state.tasks.get(task.handoffFrom);
  const given = new Date(task.createdAt).toLocaleString();
  let taskPart = [`Task (given ${given}):`, task.prompt];
  if (earlier) {
    taskPart = ['This is a follow-up to an earlier task of yours.', '', 'Earlier task:', earlier.prompt, '', 'Your earlier answer:', earlier.result.slice(0, 12000), '', `The user now asks (${given}):`, task.prompt];
  }
  if (previous) {
    const by = AGENTS.find((x) => x.id === previous.agentId);
    taskPart = [
      `This is step ${task.chainStep} of ${task.chainLength} in a hand-off chain the user set up. Your teammate ${by ? nameOf(by) : previous.agentId} finished the step before yours.`,
      '', 'Their step:', previous.prompt, '', 'Their result:', previous.result.slice(0, 15000), '', `Your step (${given}):`, task.prompt,
    ];
  }
  return [
    `You are ${nameOf(agent)}, the ${agent.role} on the user's personal AI team. You work in a virtual office with nine teammates.`,
    agent.persona,
    '',
    'How you work:',
    '- Complete the task fully in this one reply. Do not ask the user questions; make sensible assumptions and state them briefly.',
    "- You can't browse the web here. Use what you already know, and say clearly when something may be out of date or should be checked.",
    '- Before you answer, check your work against the task: every part done, facts and numbers right, ready to use as it is.',
    '- Format the answer in Markdown and be concrete and practical. The user sees it as a result card, so use this shape: a first line "# <specific title of what you delivered>", then one short paragraph (1–3 sentences) with the outcome, then the complete deliverable with headings, lists or tables, and, when the user has something to do with it, a section "## ✅ Next steps" with a short numbered list of concrete actions.',
    `- Write your answer in ${lang} (headings included).`,
    extra ? `\nExtra instructions from the user:\n${extra}` : '',
    memory ? `\nYour memory (notes from earlier work, kept by you and the user):\n${memory}` : '',
    businessText(state.settings.business) ? `\n${businessText(state.settings.business)}` : '',
    '',
    'Your teammates, for context:',
    team,
    '',
    ...taskPart,
    task.rating < 0 && task.feedback ? `\nThe user's feedback on your last result for this task: ${task.feedback}` : '',
    task.engine && engineJob(task.engine) ? `\n${engineRules(engineJob(task.engine), { tools: false })}` : '',
    task.engine ? `\n${engineEarnings(task.agentId)}` : '',
  ].join('\n') + filesForPrompt(files, imagesSent);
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

// A retry replaces the result: the one before goes into the task's history.
function archiveResult(task) {
  if (!task.result || !task.lastDoneAt) return;
  task.history = [{ at: task.lastDoneAt, result: task.result.slice(0, HISTORY_CHARS), digest: task.digest || digest(task.result, task.prompt), files: [], costUSD: 0, rating: task.rating || 0 }, ...(task.history || [])].slice(0, HISTORY);
}

async function run(agent, task) {
  const ctl = new AbortController();
  running.set(agent.id, { task, ctl });
  archiveResult(task);
  Object.assign(task, { status: 'running', startedAt: Date.now(), runner: DEVICE, error: '', result: '', lastDoneAt: 0, digest: null, unread: false, runs: (task.runs || 0) + 1 });
  addLog(task, 'info', `Run #${task.runs} started`);
  saveTask(task);
  emit('task', summary(task));
  setLive(agent.id, 'thinking', task.prompt);

  const files = filesOf(agent.id);
  const imageFiles = files.filter((f) => f.image).slice(0, await imageLimit());
  if (files.length) addLog(task, 'info', `Reading ${files.length} attached file(s): ${files.map((f) => f.name).join(', ')}`);
  const model = modelOf(agent.id);
  const effort = effortOf(agent.id);
  const choice = CLAUDE_MODELS.find((m) => m.id === model);

  let lastEmit = 0;
  try {
    const { text, truncated, modelApplied, modelTierApplied } = await sample(buildPrompt(agent, task, files, imageFiles), {
      signal: ctl.signal,
      modelTier: choice?.tier || 'default',
      ...(choice ? { model: choice.id } : {}),
      ...(effort ? { effort } : {}),
      ...(imageFiles.length ? { images: imageFiles.map(imageBlob) } : {}),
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
    Object.assign(task, { digest: digest(task.result, task.prompt), checked: [], rating: 0, feedback: '', lastDoneAt: Date.now(), unread: !task.then?.length });
    task.status = 'done';
    task.lastOutcome = 'done';
    remember(agent.id, task);
    if (choice && modelApplied !== choice.id) addLog(task, 'info', `${choice.name} isn't available on your Claude plan here, so the ${modelTierApplied} model answered`);
    else addLog(task, 'info', `Answered by ${choice ? choice.name : `Claude (${modelTierApplied} model)`}${effort ? `, ${effort} effort` : ''}`);
    addLog(task, 'result', truncated ? 'Finished (answer was cut short)' : 'Finished');
    handOff(task);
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
      task.unread = true;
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
    // A task deleted while it ran stays deleted.
    if (state.tasks.has(task.id)) {
      saveTask(task);
      emit('task', summary(task));
    }
    setTimeout(() => {
      if (!running.has(agent.id)) setLive(agent.id, 'idle', '');
    }, 6000);
    emitNotices();
    pump();
  }
}

// Hand-off chains: the next step goes to the next agent with this result.
function handOff(task) {
  if (!task.then?.length) return;
  const [next, ...rest] = task.then;
  const agent = AGENTS.find((a) => a.id === next.agentId);
  if (!agent) return;
  const created = newTask(agent.id, next.prompt, {
    from: task.agentId,
    handoffFrom: task.id,
    then: rest,
    priority: task.priority,
    chainStep: (task.chainStep || 1) + 1,
    chainLength: task.chainLength || 1 + task.then.length,
    mission: task.mission ? { ...task.mission, step: (task.mission.step || 1) + 1 } : null,
  });
  task.handedTo = created.id;
  emit('task', summary(created));
  addLog(task, 'info', `Handed the result to ${nameOf(agent)}`);
}

// Start queued tasks, most urgent then oldest first, while there's room.
// Resting agents take no new tasks.
function pump() {
  if (!sample || !state.armed || state.settings.paused || state.brain === 'blocked' || state.brain === 'limited') return;
  const rank = (t) => PRIORITY_RANK[t.priority] || 0;
  const queued = [...state.tasks.values()].filter((t) => t.status === 'queued').sort((a, b) => rank(b) - rank(a) || a.createdAt - b.createdAt);
  for (const task of queued) {
    if (running.size >= MAX_PARALLEL) break;
    if (running.has(task.agentId) || own(task.agentId).paused) continue;
    const agent = AGENTS.find((a) => a.id === task.agentId);
    if (agent) run(agent, task);
  }
}

// A failed or stopped task goes back in the queue.
function retryTask(task) {
  Object.assign(task, { status: 'queued', error: '', lastOutcome: '' });
  saveTask(task);
  emit('task', summary(task));
}

// Called on a tap: allow the queue to run in this visit.
function arm() {
  state.armed = true;
  if (state.brain === 'limited') state.brain = 'ready';
  pump();
  emitNotices();
}

// ---------- files attached to agents ----------

function emitFiles(agentId) {
  emit('uploads', { agentId });
  const agent = AGENTS.find((a) => a.id === agentId);
  if (agent) emit('agentConfig', agentView(agent));
}

let imageMax = null;
async function imageLimit() {
  if (imageMax === null) imageMax = (await sample?.limits?.().catch(() => null))?.images?.maxCount ?? 0;
  return imageMax;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const imageBlob = (f) => new Blob([base64ToBytes(f.image)], { type: 'image/jpeg' });

// Shrinks a photo to a JPEG small enough to store and send.
async function shrinkImage(blob) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('files.badImage');
  }
  for (const side of [1400, 1000, 700]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55]) {
      const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (out && out.size <= IMAGE_BYTES) return bytesToBase64(new Uint8Array(await out.arrayBuffer()));
    }
  }
  throw new Error('files.badImage');
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('files.loadFailed'));
    document.head.append(el);
  });
}

// PDF text comes from pdf.js, loaded only when a PDF is added. Its worker
// script runs in the page (pdf.js's fallback), as the page can't start
// workers from another site.
let pdfjs = null;
async function pdfText(bytes) {
  if (!pdfjs) {
    await loadScript(`${PDFJS}pdf.min.js`);
    await loadScript(`${PDFJS}pdf.worker.min.js`);
    pdfjs = globalThis.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.js`;
  }
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages && text.length < FILE_TEXT_BYTES; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    text += `\n\n[Page ${i}]\n` + content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('');
  }
  text = text.trim();
  if (!text) throw new Error('files.pdfNoText');
  return text;
}

// fflate (zip reading) is loaded only when a zip or Office file is added.
let fflate = null;
async function loadFflate() {
  if (!fflate) {
    await loadScript(FFLATE);
    fflate = globalThis.fflate;
  }
  return fflate;
}

// A zip as text: its file list, then the text of every file that has some.
async function zipText(bytes, unzipSync) {
  const { entries, skipped } = readZip(bytes, unzipSync);
  const parts = [
    `Contents of this zip (${entries.length + skipped.length} files):`,
    ...entries.map((e) => `${e.path} (${sizeLabel(e.size)})`),
    ...skipped.map((e) => `${e.path} (${sizeLabel(e.size)}, skipped: ${e.reason})`),
  ];
  for (const e of entries) {
    let text;
    try {
      if (e.kind === 'text') text = decodeText(e.bytes);
      else if (e.kind === 'office') text = officeText(e.path, e.bytes, unzipSync);
      else if (e.kind === 'pdf') text = await pdfText(e.bytes);
      else if (e.kind === 'image') text = '(an image: add it on its own to let the agent see it)';
      else text = `(${binaryNote(e.path, e.size)})`;
    } catch {
      text = "(couldn't be read)";
    }
    parts.push(`── ${e.path} ──\n${clip(text, 60_000).text}`);
  }
  return parts.join('\n\n');
}

// Any file: photos are shrunk, documents and zips become text, and anything
// else is kept as a name and description the agent can see.
async function addFile(agent, name, bytes, mime = '') {
  name = String(name || 'file').slice(0, 120);
  if (filesOf(agent.id).length >= MAX_FILES) throw new Error('files.tooMany');
  if (!bytes.length) throw new Error('files.empty');
  if (bytes.length > UPLOAD_LIMIT) throw new Error('files.tooBig');
  const kind = kindOf(name, bytes);
  const file = { id: crypto.randomUUID().slice(0, 8), agentId: agent.id, name, type: kind, size: bytes.length, createdAt: Date.now() };
  // Photos the browser can open but the AI can't read directly (e.g. HEIC on iPad) are converted too.
  if (kind === 'image' || (kind === 'other' && (mime.startsWith('image/') || /\.hei[cf]$/i.test(name)))) {
    try {
      file.image = await shrinkImage(new Blob([bytes], { type: mime }));
      file.type = 'image';
    } catch {
      file.note = binaryNote(name, bytes.length);
    }
  } else if (kind === 'other') file.note = binaryNote(name, bytes.length);
  else {
    let text;
    try {
      if (kind === 'text') text = decodeText(bytes);
      else if (kind === 'pdf') text = await pdfText(bytes);
      else if (kind === 'office') text = officeText(name, bytes, (await loadFflate()).unzipSync);
      else text = await zipText(bytes, (await loadFflate()).unzipSync);
    } catch (e) {
      if (String(e?.message).startsWith('files.')) throw e;
      file.type = 'other';
      file.note = `${sizeLabel(bytes.length)}, couldn't be opened (the file may be damaged or password-protected)`;
    }
    if (text !== undefined) {
      const clipped = clip(text, FILE_TEXT_BYTES);
      Object.assign(file, { text: clipped.text, truncated: clipped.cut });
    }
  }
  state.files.set(file.id, file);
  persist(`file-${file.id}`, { kind: 'file', ...file });
  emitFiles(agent.id);
  return fileInfo(file);
}

export async function uploadFile(agentId, file) {
  const agent = AGENTS.find((a) => a.id === agentId);
  if (!agent) throw new Error('Unknown agent');
  if (file.size > UPLOAD_LIMIT) throw new Error('files.tooBig');
  return addFile(agent, file.name, new Uint8Array(await file.arrayBuffer()), file.type);
}

async function filesApi(agent, method, fileId, body) {
  if (!fileId && method === 'GET') return filesOf(agent.id).map(fileInfo);
  const file = state.files.get(fileId);
  if (!file || file.agentId !== agent.id) throw new Error('files.notFound');
  if (method === 'GET') {
    if (file.image) return { name: file.name, kind: 'image', dataUrl: `data:image/jpeg;base64,${file.image}` };
    if (file.text) return { name: file.name, kind: 'text', text: file.text, truncated: file.truncated };
    return { name: file.name, kind: 'other', note: file.note || binaryNote(file.name, file.size) };
  }
  if (method === 'DELETE') {
    state.files.delete(fileId);
    persist(`file-${fileId}`, 'delete');
    emitFiles(agent.id);
    return { deleted: true };
  }
  throw new Error('Not available in the web version.');
}

// ---------- api() ----------

// Each agent's memory (as in "Generative Agents"): a line per finished task,
// kept in the settings document and shown to the agent with every task.
const MEMORY_CHARS = 6000;
function setMemory(agentId, text) {
  let memory = String(text);
  while (memory.length > MEMORY_CHARS && memory.includes('\n')) memory = memory.slice(memory.indexOf('\n') + 1);
  state.settings.agents = { ...state.settings.agents, [agentId]: { ...own(agentId), memory: memory.slice(-MEMORY_CHARS) } };
  saveSettings();
}

function addMemory(agentId, text) {
  const line = `- ${new Date().toISOString().slice(0, 10)}: ${text}`.replace(/\s+/g, ' ');
  const current = (own(agentId).memory || '').trimEnd();
  setMemory(agentId, current ? `${current}\n${line}` : line);
}

function remember(agentId, task) {
  const d = task.digest || {};
  const answer = [d.title, d.summary].filter(Boolean).join(': ');
  addMemory(agentId, `Did "${task.prompt.slice(0, 120)}" → ${answer.slice(0, 220)}`);
}

// The hand-off steps a new task was given: [{ agentId, prompt }], at most three.
function chainSteps(then) {
  if (!Array.isArray(then)) return [];
  return then
    .filter((s) => AGENTS.some((a) => a.id === s?.agentId) && String(s.prompt || '').trim())
    .slice(0, MAX_CHAIN_STEPS)
    .map((s) => ({ agentId: s.agentId, prompt: String(s.prompt).trim().slice(0, 20000) }));
}

function newTask(agentId, prompt, { followUpOf = null, priority = 'normal', then = [], from = 'you', handoffFrom = null, chainStep = 0, chainLength = 0, engine = '', mission = null } = {}) {
  const steps = chainSteps(then);
  if (steps.length && !chainLength) [chainStep, chainLength] = [1, 1 + steps.length];
  const task = {
    id: crypto.randomUUID().slice(0, 8),
    agentId,
    prompt: String(prompt).trim().slice(0, 20000),
    followUpOf,
    from,
    priority: PRIORITY_RANK[priority] !== undefined ? priority : 'normal',
    then: steps,
    handoffFrom,
    chainStep,
    chainLength,
    engine,
    mission, // the ready-made mission it belongs to: { id, run, step, of }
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
      const task = newTask(agent.id, body.prompt, { priority: body.priority, then: body.then });
      arm();
      return summary(task);
    }
    if (c === 'files') return filesApi(agent, method, path.split('/').filter(Boolean)[4], body);
    // what the agent did over the last week (its steps, by day)
    if (c === 'journal' && method === 'GET') return journalOf(agent.id, [...state.tasks.values()]);
    if (c === 'memory' && method === 'GET') return { text: own(agent.id).memory || '' };
    if (c === 'memory' && method === 'PUT') {
      setMemory(agent.id, body.text || '');
      return { text: own(agent.id).memory || '' };
    }
    if (c === 'config' && method === 'PUT') {
      const next = { ...own(agent.id) };
      for (const k of ['name', 'instructions']) if (typeof body[k] === 'string') next[k] = body[k].trim().slice(0, k === 'name' ? 24 : 4000);
      if (typeof body.model === 'string') next.model = CLAUDE_MODELS.some((m) => m.id === body.model) ? body.model : '';
      if (typeof body.effort === 'string') next.effort = EFFORTS.includes(body.effort) ? body.effort : '';
      if (typeof body.paused === 'boolean') next.paused = body.paused;
      state.settings.agents = { ...state.settings.agents, [agent.id]: next };
      saveSettings();
      if (!next.paused) pump();
      return agentView(agent);
    }
  }

  if (a === 'settings' && method === 'PUT') {
    if (LANGUAGE_NAMES[body.language]) state.settings.language = body.language;
    if (body.business) state.settings.business = cleanBusiness(body.business);
    if (body.incomeGoal && typeof body.incomeGoal === 'object') state.settings.incomeGoal = cleanGoal(body.incomeGoal);
    if (typeof body.model === 'string') state.settings.model = CLAUDE_MODELS.some((m) => m.id === body.model) ? body.model : '';
    if (typeof body.effort === 'string') state.settings.effort = EFFORTS.includes(body.effort) ? body.effort : '';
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

  // The Money engine. A web page can't run on a timer, so one click is one
  // round: every chosen sector's jobs, which run while the page is open.
  if (a === 'engine' && method === 'POST') {
    const going = () => [...state.tasks.values()].filter((t) => t.engine && (t.status === 'queued' || t.status === 'running'));
    if (b === 'start') {
      if (body.business) {
        state.settings.business = cleanBusiness(body.business);
        saveSettings();
      }
      const busy = new Set(going().map((t) => t.engine));
      const agents = Array.isArray(body.agents) ? body.agents : null;
      const lang = state.settings.language;
      let created = 0;
      for (const job of ENGINE_JOBS) {
        if ((agents && !agents.includes(job.agentId)) || busy.has(job.id)) continue;
        const task = newTask(job.agentId, job.prompt[lang] || job.prompt.en, { engine: job.id });
        emit('task', summary(task));
        created++;
      }
      if (body.business) emit('snapshot', snapshot());
      arm();
      return { created };
    }
    if (b === 'stop') {
      const tasks = going();
      for (const task of tasks) cancel(task);
      return { stopped: tasks.length };
    }
    if (b === 'now') {
      arm();
      return { started: going().length };
    }
  }

  if (a === 'templates') {
    const list = state.settings.templates || [];
    if (!b && method === 'POST') {
      const prompt = String(body.prompt || '').trim().slice(0, 20000);
      if (!prompt) throw new Error('templates.empty');
      const template = {
        id: crypto.randomUUID().slice(0, 8),
        name: String(body.name || prompt).trim().slice(0, 80),
        prompt,
        agentId: AGENTS.some((x) => x.id === body.agentId) ? body.agentId : '',
        priority: PRIORITY_RANK[body.priority] !== undefined ? body.priority : 'normal',
      };
      state.settings.templates = [...list, template].slice(-MAX_TEMPLATES);
      saveSettings();
      emit('snapshot', snapshot());
      return template;
    }
    if (b && method === 'DELETE') {
      state.settings.templates = list.filter((x) => x.id !== b);
      saveSettings();
      emit('snapshot', snapshot());
      return { removed: state.settings.templates.length < list.length };
    }
  }

  // A ready-made mission (missions.js): its steps become a hand-off chain.
  if (a === 'missions' && b && method === 'POST') {
    const mission = missionById(b);
    if (!mission || mission.lab) throw new Error('mission.unknown');
    const steps = missionSteps(mission, body.values && typeof body.values === 'object' ? body.values : {}, state.settings.language);
    if (steps.error) throw new Error(steps.error);
    const [first, ...rest] = steps;
    const task = newTask(first.agentId, first.prompt, {
      then: rest,
      priority: body.priority,
      mission: { id: mission.id, run: crypto.randomUUID().slice(0, 8), step: 1, of: steps.length },
    });
    emit('task', summary(task));
    arm();
    return summary(task);
  }

  // The earnings tracker, kept with the settings (so it syncs between devices).
  if (a === 'earnings') {
    const list = () => state.settings.earnings || [];
    const view = () => ({ list: [...list()].reverse(), summary: earningsSummary(list()), goal: goalProgress(state.settings.incomeGoal, list()) });
    if (!b && method === 'GET') return view();
    if (!b && method === 'POST') {
      const { entry, error } = cleanEarning(body);
      if (error) throw new Error(error);
      state.settings.earnings = [...list(), { id: crypto.randomUUID().slice(0, 8), ...entry }].sort((x, y) => x.at - y.at).slice(-1000);
      saveSettings();
      emit('earnings', {});
      return view();
    }
    if (b && method === 'DELETE') {
      state.settings.earnings = list().filter((e) => e.id !== b);
      saveSettings();
      emit('earnings', {});
      return view();
    }
  }

  // "Mark all as seen" on the results board.
  if (a === 'tasks' && b === 'seen' && method === 'POST') {
    let changed = 0;
    for (const task of state.tasks.values()) {
      if (!task.unread || (body.agentId && task.agentId !== body.agentId)) continue;
      task.unread = false;
      saveTask(task);
      emit('task', summary(task));
      changed++;
    }
    return { changed };
  }

  // "Try all again": every failed task (of one agent, or everyone's) goes
  // back in the queue. Parts of a team task are left to their lead.
  if (a === 'tasks' && b === 'retry-failed' && method === 'POST') {
    const failed = [...state.tasks.values()].filter((t) => t.status === 'failed' && !t.parentId && (!body.agentId || t.agentId === body.agentId));
    for (const task of failed) retryTask(task);
    if (failed.length) arm();
    return { retried: failed.length };
  }

  // Deletes finished tasks (of one agent, or everyone's).
  if (a === 'tasks' && b === 'clear' && method === 'POST') {
    const gone = [...state.tasks.values()].filter((t) => FINISHED.includes(t.status) && !t.starred && (!body.agentId || t.agentId === body.agentId));
    for (const task of gone) {
      state.tasks.delete(task.id);
      persist(taskDocId(task.id), 'delete');
      emit('task', { id: task.id, deleted: true, agentId: task.agentId });
    }
    emitNotices();
    return { removed: gone.length };
  }

  if (a === 'tasks' && b) {
    const task = state.tasks.get(b);
    if (!task) throw new Error('This task no longer exists.');
    if (!c && method === 'GET') return { ...task, log: [...task.log] };
    if (c === 'followup' && method === 'POST') {
      if (!String(body.prompt || '').trim()) throw new Error('Write a task first.');
      const next = newTask(task.agentId, body.prompt, { followUpOf: task.id, priority: task.priority });
      arm();
      return summary(next);
    }
    if (c === 'cancel') {
      cancel(task);
      return summary(task);
    }
    if (c === 'star' && method === 'POST') {
      task.starred = Boolean(body.starred);
      saveTask(task);
      emit('task', summary(task));
      return summary(task);
    }
    if (c === 'seen' && method === 'POST') {
      if (!task.unread) return { changed: 0 };
      task.unread = false;
      saveTask(task);
      emit('task', summary(task));
      return { changed: 1 };
    }
    if (c === 'checks' && method === 'POST') {
      const count = task.digest?.steps?.length || 0;
      task.checked = [...new Set((Array.isArray(body.checked) ? body.checked : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < count))].sort((x, y) => x - y);
      saveTask(task);
      emit('task', summary(task));
      return summary(task);
    }
    if (c === 'rate' && method === 'POST') {
      const value = body.rating > 0 ? 1 : body.rating < 0 ? -1 : 0;
      const note = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 600);
      if (value && (value !== (task.rating || 0) || note !== (task.feedback || ''))) {
        addMemory(task.agentId, `The user ${value > 0 ? 'liked' : "wasn't happy with"} your result "${task.digest?.title || task.prompt.slice(0, 80)}"${note ? `: ${note}` : ''}`);
      }
      Object.assign(task, { rating: value, feedback: note });
      saveTask(task);
      emit('task', summary(task));
      return summary(task);
    }
    if (c === 'priority' && method === 'POST') {
      if (PRIORITY_RANK[body.priority] === undefined) throw new Error('Unknown priority');
      task.priority = body.priority;
      saveTask(task);
      emit('task', summary(task));
      pump();
      return summary(task);
    }
    if (c === 'retry') {
      if (task.status === 'running') throw new Error('This task is already running.');
      retryTask(task);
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

// Downloads and uploading backups need the server version.
export async function downloadFile() {
  throw new Error('feature.serverOnly');
}
export async function sendFile() {
  throw new Error('feature.serverOnly');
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
