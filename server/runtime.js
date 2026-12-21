import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS, getAgent } from './agents.js';
import { FEATURES, agentDir, commandResult, featureTool, fetchUrl, runTool, toolStatus, toolsFor, webSearch } from './tools.js';
import { risky } from './terminal.js';
import { claudeError, geminiError, readAhead, runTask } from './providers.js';
import { geminiStep } from './gemini.js';
import { claudeSdk } from './cloudloop.js';
import { loadAttachments } from './uploads.js';
import { ProviderError, explainError } from './errors.js';
import { keepAliveValue, localBase, modelInfo, startOllama } from './local.js';
import { isRecurring, nextOccurrence, nextRun } from './schedule.js';
import { onTaskDone } from './achievements.js';
import { dailyMessage, sendNotification, taskMessage } from './notify.js';
import { ENGINE_JOBS, businessText, engineJob, engineJobSettings, engineRules } from '../public/js/sectors.js';
import { digest } from '../public/js/digest.js';
import { EARNING_SOURCES, earningsSummary, earningsText, goalProgress, goalText } from '../public/js/earnings.js';
import { inHours, nextStart } from '../public/js/hours.js';
import { ANGLES, DEPTHS, LEAD, QUICK_AGENT, REPORT_STEPS, partBrief, partTitle, reportBrief, reportTitle, searchesOf, sourcesOf } from './research.js';
import { EXAM, EXAM_EVERY_MS, PLAYBOOK_AFTER, PLAYBOOK_MS, TEMPERATURES, addExam, addReview, examText, growthOf, growthView, parsePlaybook, parseReview, playbookPrompt, reviewPrompt, reviewable, scoreExam } from './improve.js';
import { CoachError, REDO_BELOW, geminiDefault, checkRequest, checkable, checkupRequest, cleanCheck, cleanCheckup, cleanRules, playbookRequest, redoBrief, redoable } from './coach.js';
import { CLOUD_WORKERS, WORKERS as WORKER_CHOICES } from './config.js';
import { AGENT_SKILLS, CHECK_MS, IDLE_MS, XP, addXp, countTraining, record, rememberTraining, skillView, trainedSkill, trainingBrief, trainingTitle, trainingTopic, uncountTraining } from './training.js';

const LANGUAGE_NAMES = { en: 'English', tr: 'Turkish (Türkçe)', es: 'Spanish (Español)', de: 'German (Deutsch)' };
// Words of a task that may need the user's browser, or their accounts.
const BROWSER_WORDS = /\b(browser|chrome|web ?site|web page|log ?in|sign ?in|signed in|my account|gmail|inbox|instagram|facebook|twitter|tiktok|youtube|linkedin|pinterest|reddit|discord|whatsapp|telegram|etsy|amazon|ebay|shopify|trendyol|hepsiburada|github|notion|slack|canva|dropbox|outlook|icloud|spotify|netflix|twitch|click|fill (in|out)|form)\b|tarayıcı|web sitesi|sitesinde|siteye|sayfasında|hesab|giriş yap|oturum aç|tıkla|formu|doldur/i;
const ACCOUNT_WORDS = /\b(account|api|token|api key|bot)\b|hesap|anahtar/i;
// What the system prompt and use_feature say about each feature.
const FEATURE_HINTS = {
  browser: "You can use the user's Chrome (browser_open, browser_read, browser_click, browser_type…), where they are signed in to their accounts: for sites that need their account, and pages that only work in a real browser. Read the page, then click and type by its [n] numbers. Never ask for passwords: if a site wants a sign-in, ask the user to sign in on the Accounts page.",
  accounts: "accounts_list shows the user's connected accounts; account_api calls a service with their key (you never see it).",
  terminal: "run_command runs a command on the user's PC (they may have to allow it first).",
  localweb: "local_web_search and local_web_read search what's downloaded to this PC (works without the internet).",
};

// The question for the user's yes or no (approve), in their language.
function approvalQuestion(info, question, tr) {
  const host = (() => {
    try {
      return new URL(info.url).host;
    } catch {
      return '';
    }
  })();
  switch (info.action) {
    case 'click':
      return tr ? `${host ? `${host} sayfasında ` : ''}"${info.label || 'bu düğme'}" tıklansın mı?` : `Click "${info.label || 'this button'}"${host ? ` on ${host}` : ''}?`;
    case 'type':
      return tr ? `${host ? `${host} sayfasında ` : ''}yazılanlar gönderilsin mi?\n${question}` : question;
    case 'enter':
      return tr ? `${host ? `${host} sayfasında ` : ''}Enter'a basılsın mı (gönderir)?` : question;
    case 'upload':
      return tr ? `${info.label || 'Dosya'}${host ? ` ${host} sayfasına` : ''} yüklensin mi?` : question;
    case 'api':
      return tr ? `${info.service} hesabında değişiklik yapılsın mı? ${info.method} ${info.path}` : question;
    case 'command':
      return tr ? `Bu komut bilgisayarında çalışsın mı?${info.why ? ` (${info.why})` : ''}\n${info.command}` : `Run this command on your PC?${info.why ? ` (${info.why})` : ''}\n${info.command}`;
    default:
      return question;
  }
}
// When the AI is busy or unreachable, try again after 1, 5 and 15 minutes.
// Claude and Gemini: online brains (no local model needed, no use_feature, not checked by Brain 1 again)
const isCloud = (provider) => CLOUD_WORKERS.includes(provider);
// the clicks a studio post may make without asking again (posting), and those it never may
const STUDIO_CLICKS = /\b(share|post|publish|upload|next|continue|done|ok)\b|paylaş|yayınla|gönder|ileri|devam|bitti|tamam|yükle/i;
const STRONG_CLICKS = /\b(delete|remove|buy|pay|purchase|order|subscribe|unfollow|block|report|archive|log ?out|sign ?out)\b|sil|kaldır|satın|öde|sipariş|abone|engelle|şikayet|arşiv|çıkış/i;
const RETRY_MINUTES = [1, 5, 15];
const DRAFT_EVERY_MS = 400;
const PROGRESS_EVERY_MS = 700;
const FINISHED = ['done', 'failed', 'cancelled'];
const HISTORY = 30; // earlier results kept per task (recurring runs, retries)
const FEED = 200; // steps kept for the live activity feed
const HISTORY_CHARS = 40_000;
// An offline library address as words: bunker://pack/Water_purification → Water purification.
function libraryArticle(url) {
  const last = String(url).replace(/[?#].*$/, '').split('/').filter(Boolean).pop() || String(url);
  try {
    return decodeURIComponent(last).replace(/_/g, ' ');
  } catch {
    return last.replace(/_/g, ' ');
  }
}


// Runs every agent's queue around the clock. Each agent works on one task at
// a time; all ten work in parallel. Recurring tasks re-queue themselves.
// Agents whose AI isn't connected, agents the user sent to rest, and everyone
// once the daily spending limit is reached, leave their tasks waiting.
//
// Events: 'agent' (live status), 'task' (task changed), 'log' (new log line),
// 'notes' (an agent's workspace changed),
// 'draft' (the answer being written), 'achievement' (unlocked), 'library'.
export class Runtime extends EventEmitter {
  constructor({ store, config, memory, library, dataDir, workspaceDir, uploadsDir, taskFilesDir = '', watchDir, host = null, speed = null, coach = null, own = null, bunker = null, documents = null, images = null, browser = null, accounts = null, localWeb = null, terminal = null }) {
    super();
    // the user's Chrome (browser.js) and accounts (accounts.js), Local Web
    // (localweb.js) and the PC's terminal (terminal.js): the team uses them too
    this.browser = browser;
    this.accounts = accounts;
    this.localWeb = localWeb;
    this.terminal = terminal;
    // bunker mode (bunker/index.js): the offline library the agents use when the internet is down
    this.bunker = bunker;
    // the user's own documents the agents may search (documents.js)
    this.documents = documents;
    // the image app on this PC the agents make pictures with (images.js)
    this.images = images;
    // our own AI (own/index.js): a small model of our own that learns on this PC
    // and takes small decisions off the big model's hands once it has earned them
    this.own = own;
    own?.attach(this);
    // Brain 1 (coach.js): Agent HQ's own brain on Claude or Gemini, which
    // checks the local AI's work and makes it better (never does a task)
    this.coach = coach;
    this.coaching = null; // { kind: 'review' | 'playbook' | 'checkup', agentId, taskId } while Brain 1 works in the background
    this.coachCheckAt = 0;
    this.coachMissed = {}; // background jobs Brain 1 couldn't do: key -> when (tried again later)
    this.host = host; // the local AI's host (host.js)
    // what the weekly exam found about thinking for a model (the host's own questions use it too; the user's "low" still wins)
    if (host) host.thinkHelps = (model) => growthOf(this.store).tuning[model]?.thinking?.helps || '';
    this.speed = speed; // the speed tuner (speed.js)
    this.recentSpeed = {}; // model -> the tokens a second of its latest answers in real work
    this.store = store;
    this.config = config;
    this.memory = memory;
    this.library = library;
    this.dataDir = dataDir;
    this.workspaceDir = workspaceDir;
    this.uploadsDir = uploadsDir;
    this.taskFilesDir = taskFilesDir || path.join(dataDir, 'task-files'); // the files given with one task (uploads.js)
    this.watchDir = watchDir;
    this.running = new Map(); // agentId -> { task, controller }
    this.debugging = new Set(); // task ids the AI debugger is looking at
    this.answers = new Map(); // task id -> resolve(answer) while an agent waits for the user
    this.drafts = new Map(); // task id -> the answer being written right now
    this.health = null; // { error, agentId, at }: the AI isn't answering (a temporary problem)
    // live status; while a task runs also: step, maxSteps, tps (tokens/second), model, local
    this.live = Object.fromEntries(AGENTS.map((a) => [a.id, { status: 'idle', activity: '', taskId: null }]));
    // the team's latest steps across all tasks, for the live activity feed
    this.feed = feedFrom(store);
    // when each agent last worked (self-training starts after a quiet spell)
    this.idleSince = Object.fromEntries(AGENTS.map((a) => [a.id, Date.now()]));
    this.trainCheckAt = 0;
    this.improveCheckAt = 0;
    this.bootAt = Date.now(); // the first exam by itself waits until Agent HQ has run a while
    this.improving = null; // { kind: 'speed' | 'review' | 'playbook' | 'exam', agentId, model, step, of } while one runs
  }

  start() {
    this.timer = setInterval(() => this.tick(), 1000);
    // housekeeping: old tasks' logs are trimmed now and then
    this.compactTimer = setInterval(() => {
      this.store.compact();
      this.store.save();
    }, 3600_000);
  }

  stop() {
    clearInterval(this.timer);
    clearInterval(this.compactTimer);
    // work in progress goes back in the queue for the next start
    for (const { task, controller } of this.running.values()) {
      task.requeue = true;
      controller.abort();
    }
  }

  // Why an agent can't start work right now, or null.
  agentProblem(agentId) {
    if (this.config.agent(agentId).paused) return 'resting';
    // (an agent Claude or Gemini works for needs no local model)
    if (!this.config.resolveBrain(agentId).ready && !isCloud(this.brainFor(agentId).provider)) return 'no AI model chosen';
    return null;
  }

  // Why an agent's tasks wait for the local AI right now (the host's phase:
  // 'starting', 'loading', 'down'…), or null. They stay in the queue and
  // start by themselves once it's ready.
  hostWait(agentId, task = null) {
    const brain = this.brainFor(agentId, task);
    return this.host && brain.provider === 'local' ? this.host.blocks(brain) : null;
  }

  // ---------- who does the work: the local AI, Claude or Gemini ----------

  // The brain a task runs on: the task's own choice ('local' | 'claude' |
  // 'gemini'), else its agent's (Settings of the agent: the team's local AI,
  // a model of its own, Claude or Gemini). Claude and Gemini need Brain 1's
  // key for them and have a limit of steps a day; without those the local AI
  // does the work (fellBack says why).
  brainFor(agentId, task = null) {
    const choice = (v) => (WORKER_CHOICES.includes(v) ? v : '');
    // the task's choice, the agent's own, else whoever does the team's work by default
    const want = choice(task?.brain) || choice(this.config.agent(agentId).worker) || choice(this.config.data.defaultWorker) || 'local';
    if (want === 'local') return this.config.resolveBrain(agentId);
    const why = this.cloudProblem(want);
    return why ? { ...this.config.resolveBrain(agentId), fellBack: why } : this.config.cloudBrain(want, agentId);
  }

  // Why Claude or Gemini can't do work now ('' when it can).
  cloudProblem(provider) {
    if (!(provider === 'gemini' ? this.config.data.coachGeminiKey : this.config.data.coachClaudeKey)) return `${provider}.noKey`;
    if (this.config.data.offline) return `${provider}.offline`;
    if (this.workToday(provider).steps >= this.config.workSettings(provider).perDay) return `${provider}.limit`;
    return '';
  }

  claudeProblem() {
    return this.cloudProblem('claude');
  }

  // Who takes over a task the local AI couldn't do ('' = nobody): the
  // user's choice (Who does it › When the local AI can't), when it can work
  // now. Only for work the local AI did; training is the local AI's own.
  rescuer(task, brain) {
    const p = this.config.data.rescue;
    if (!CLOUD_WORKERS.includes(p) || brain?.provider !== 'local' || task.training || task.study) return '';
    return this.cloudProblem(p) ? '' : p;
  }

  // Claude or Gemini when the team's work goes to it by default and it can
  // work now ('' otherwise): the helpers that aren't tasks (Debug with AI)
  // ask it before the local AI.
  defaultCloud() {
    const p = this.config.data.defaultWorker;
    return CLOUD_WORKERS.includes(p) && !this.cloudProblem(p) ? p : '';
  }

  // A step of Claude's or Gemini's work outside a task (the Chat, the
  // studio, a helper): counted in its day like the team's.
  countCloud(provider, input = 0, output = 0) {
    const d = this.workToday(provider);
    d.steps += 1;
    d.input += input;
    d.output += output;
  }

  // One answer from Claude or Gemini, no tools: the work's key and model,
  // counted in its day. -> { text, model }
  async cloudThink({ provider, system = '', prompt, maxTokens = 4000, signal }) {
    const brain = this.config.cloudBrain(provider, '');
    if (!brain.apiKey) throw new CoachError(`${provider}.noKey`);
    if (provider === 'gemini') {
      const model = brain.model || (await this.geminiModelFor(brain));
      let res;
      try {
        res = await geminiStep({ apiKey: brain.apiKey, baseURL: brain.baseURL, model, system, contents: [{ role: 'user', parts: [{ text: prompt }] }], thinking: false, maxTokens: Math.max(maxTokens, 2000), signal });
      } catch (err) {
        throw geminiError(err);
      }
      this.countCloud('gemini', res.input, res.output);
      return { text: res.text, model };
    }
    const Anthropic = await claudeSdk();
    const client = new Anthropic({ apiKey: brain.apiKey, ...(brain.baseURL ? { baseURL: brain.baseURL } : {}), timeout: 10 * 60_000, maxRetries: 2 });
    let res;
    try {
      res = await client.messages.create({ model: brain.model, max_tokens: maxTokens, ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }] }, { signal });
    } catch (err) {
      throw claudeError(Anthropic, err);
    }
    const u = res.usage || {};
    this.countCloud('claude', (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.output_tokens || 0);
    return { text: (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''), model: brain.model };
  }

  // Claude's or Gemini's steps and tokens of today (work only; Brain 1's checks count apart).
  workToday(provider) {
    const g = growthOf(this.store);
    const day = new Date().toLocaleDateString('sv');
    const key = provider === 'gemini' ? 'geminiWork' : 'claudeWork';
    g[key] ||= {};
    for (const d of Object.keys(g[key]).sort().slice(0, -30)) delete g[key][d];
    return (g[key][day] ||= { steps: 0, input: 0, output: 0, tasks: 0 });
  }

  claudeToday() {
    return this.workToday('claude');
  }

  cloudView(provider) {
    const today = this.workToday(provider);
    const s = this.config.workSettings(provider);
    const keySet = Boolean(provider === 'gemini' ? this.config.data.coachGeminiKey : this.config.data.coachClaudeKey);
    return { ...s, today, left: Math.max(0, s.perDay - today.steps), problem: this.cloudProblem(provider), keySet, model: this.config.cloudBrain(provider, '').model || (provider === 'gemini' ? this.geminiDefaultModel : '') || '' };
  }

  claudeView() {
    return this.cloudView('claude');
  }

  geminiView() {
    return this.cloudView('gemini');
  }

  // Gemini's model when none is chosen: the account's newest flash model,
  // from the service's list (Brain 1 keeps it for ten minutes).
  async geminiModelFor(brain) {
    if (brain.model) return brain.model;
    const models = await this.coach.models('gemini', brain.apiKey);
    this.geminiDefaultModel = geminiDefault(models);
    return this.geminiDefaultModel;
  }

  // The local AI is up again: tasks that were waiting to try again start now.
  localBack() {
    const now = Date.now();
    for (const task of this.store.tasks.values()) {
      if (task.status !== 'queued' || task.lastOutcome !== 'retrying' || !['err.localDown', 'err.network'].includes(task.error) || !(task.nextRunAt > now)) continue;
      task.nextRunAt = now;
      this.log(task, 'info', 'The local AI is running again: trying now');
      this.emit('task', this.store.summary(task));
    }
    if (this.health && ['err.localDown', 'err.network'].includes(this.health.error)) this.setHealth(null);
  }

  // Starts the local AI at an address for a task that found it gone.
  async startLocal(base) {
    if (this.host && localBase(base) === this.host.url) {
      await this.host.ensure();
      return this.host.isUp();
    }
    return startOllama(base);
  }

  tick() {
    const open = inHours(this.config.data.workHours);
    if (open !== this.hoursOpen) {
      // the screens say when the team rests and when it starts again
      if (this.hoursOpen !== undefined) this.emit('hours', this.hoursState());
      this.hoursOpen = open;
    }
    this.maybeSendDaily();
    if (this.store.paused) return;
    // while the model's speed is being measured it's loaded in different ways: tasks start right after
    if (this.improving?.kind === 'speed') return;
    for (const agent of AGENTS) {
      if (this.running.has(agent.id)) continue;
      // (an agent without a local model still does the tasks given to Claude or Gemini)
      const problem = this.agentProblem(agent.id);
      if (problem === 'resting') continue;
      // (a task Claude does doesn't wait for the local AI)
      const waits = Boolean(this.hostWait(agent.id));
      const hours = !open || waits ? (t) => (open || this.startsAnytime(t)) && (!waits || !this.hostWait(agent.id, t)) : null;
      // (the autonomous team's tasks run only on their online AI: they wait while it can't, autonomy.js)
      const allowed = problem || hours || this.autonomy
        ? (t) => (!hours || hours(t)) && (!problem || isCloud(this.brainFor(agent.id, t).provider)) && (!t.autonomy || !this.cloudProblem(t.brain || 'claude'))
        : null;
      const task = this.store.nextDue(agent.id, allowed);
      if (task) this.run(agent, task).catch((err) => console.error(`${agent.id}: unexpected error while running a task:`, err));
    }
    if (open) this.maybeTrain();
    if (open) this.maybeImprove();
    this.maybeCoach();
    // our own AI learns, and reads ahead for the next agent, while nothing of the team runs or waits
    this.own?.tick(!this.running.size && !this.improving && !this.debugging.size && !this.trainingGoing() && !this.workWaiting());
  }

  // ---------- getting better over time (improve.js) ----------

  // Is there work an agent could start right now? (A resting agent's queue,
  // or one waiting for the local AI, doesn't keep the others from practising.)
  workWaiting() {
    return AGENTS.some((a) => !this.agentProblem(a.id) && !this.hostWait(a.id) && this.store.nextDue(a.id));
  }

  languageName() {
    return LANGUAGE_NAMES[this.config.data.language] || 'English';
  }

  // Every 20 seconds, when no real work waits: one improvement step — a
  // review of finished work, a playbook, or the weekly exam.
  maybeImprove(now = Date.now()) {
    if (now - this.improveCheckAt < 20_000 || this.improving) return;
    this.improveCheckAt = now;
    const on = this.config.data.improve || {};
    if (this.store.paused || this.running.size || this.trainingGoing()) return;
    if (this.workWaiting()) return;
    if (this.host && !this.host.isUp()) return;
    const g = growthOf(this.store);
    // first of all: is the team's model loaded the fastest way for this PC?
    // (whether it's time to measure is asked on the side; the answer is used at the next look)
    if (on.speed !== false && this.speed && this.host?.state.phase === 'ready' && this.host.state.kind === 'ollama') {
      const model = this.host.state.model;
      const known = this.speedWhy?.model === model ? this.speedWhy : null;
      if (known?.why) {
        this.speedWhy = null;
        return void this.tuneSpeed(model, known.why).catch((err) => console.warn(`Speed tuning: ${err.message}${err.detail ? ` (${err.detail})` : ''}`));
      }
      if (!this.speedAsking && (!known || now - known.at > 60_000)) {
        this.speedAsking = this.speed.due(model, { recentTps: this.recentTps(model) })
          .then((why) => {
            this.speedWhy = { model, why, at: Date.now() };
            if (why) this.improveCheckAt = 0; // start right away
          })
          .catch(() => {
            this.speedWhy = { model, why: '', at: Date.now() };
          })
          .finally(() => {
            this.speedAsking = null;
          });
        if (!known) return; // known in a moment
      }
    }
    // (with Brain 1 connected, it checks the work and writes the playbooks: maybeCoach)
    if (on.reviews && !this.coach?.can('reviews')) {
      const done = new Set(g.reviews.map((r) => `${r.taskId}:${r.runs}`));
      const next = [...this.store.tasks.values()]
        .filter((t) => reviewable(t, done) && !this.agentProblem(t.agentId) && !this.hostWait(t.agentId))
        .sort((a, b) => (b.lastDoneAt || b.finishedAt) - (a.lastDoneAt || a.finishedAt))[0];
      if (next) return void this.reviewTask(next).catch((err) => console.warn(`Review: ${err.message}`));
    }
    if (on.playbooks && !this.coach?.can('playbooks')) {
      const agent = AGENTS.find((a) => (g.lessonsSince[a.id] || 0) >= PLAYBOOK_AFTER && now - (g.playbookAt[a.id] || 0) > PLAYBOOK_MS && !this.agentProblem(a.id) && !this.hostWait(a.id));
      if (agent) return void this.writePlaybook(agent.id).catch((err) => console.warn(`Playbook: ${err.message}`));
    }
    if (on.exams) {
      const model = this.config.generalBrain().model;
      const last = g.exams.find((e) => e.model === model);
      if (model && now - this.bootAt > 10 * 60_000 && !this.hostWait('') && (!last || now - last.at > EXAM_EVERY_MS)) return void this.runExam({ model, tune: on.tune }).catch((err) => console.warn(`Exam: ${err.message}`));
    }
  }

  // One answer from a model, outside of any task (reviews, playbooks, exams).
  //   noLoad: only with the model that's in memory now on this PC (no model is loaded for it)
  async think({ agentId = '', model, prompt, system = '', tools = [], maxSteps = 2, temperature, signal, effort = 'low', maxTokens = 1536, noLoad = false }) {
    const brain = { ...this.config.resolveBrain(agentId), ...(model ? { model } : {}) };
    const ctx = {
      brain,
      noSwitch: noLoad,
      effort, // 'low': a short, direct answer
      maxTokens,
      local: this.localSettings(),
      signal: signal || AbortSignal.timeout(10 * 60_000),
      maxSteps,
      tools,
      webTools: false,
      attachments: [],
      temperature,
      system: system || 'You are a careful assistant. Follow the instructions exactly.',
      prompt,
      taskText: prompt,
      log: () => {},
      setStatus: () => {},
      calls: [],
      callTool: async (name, input) => {
        ctx.calls.push(name);
        return runTool(name, input, { abilities: { calc: true } });
      },
      addUsage: (m, usage) => {
        ctx.usage.output += usage.output_tokens || 0;
        ctx.usage.ms += usage.ms || 0;
        this.store.addUsage({ model: m, input: usage.input_tokens || 0, output: usage.output_tokens || 0, ms: usage.ms || 0, evalMs: usage.evalMs || 0 });
      },
      usage: { output: 0, ms: 0 },
    };
    const text = await runTask(ctx);
    return { text, calls: ctx.calls, usage: ctx.usage };
  }

  // ---------- Brain 1 (coach.js) ----------

  // Every half minute: what Brain 1 does in the background. Finished work no
  // one checked yet (it finished while Brain 1 was away), a playbook that is
  // due, and the weekly check-up of the local model. None of it uses the
  // local AI, so it doesn't wait for the team to be idle.
  maybeCoach(now = Date.now()) {
    if (!this.coach || this.coaching || now - this.coachCheckAt < 30_000) return;
    this.coachCheckAt = now;
    if (this.coach.problem()) return;
    const missed = (key) => now - (this.coachMissed[key] || 0) < 30 * 60_000;
    const g = growthOf(this.store);
    if (this.coach.can('reviews')) {
      // (only work finished since Brain 1 was connected, in the last 6 hours: connecting
      // doesn't spend questions on old work, which the local AI reviewed already)
      const since = Math.max(this.coach.state().connectedAt || 0, now - 6 * 3600_000);
      const done = new Set(g.reviews.map((r) => `${r.taskId}:${r.runs}`));
      const next = [...this.store.tasks.values()]
        .filter((t) => (t.lastDoneAt || t.finishedAt || 0) > since && reviewable(t, done) && checkable(t) && t.status !== 'running' && !missed(`review:${t.id}:${t.runs}`))
        .sort((a, b) => (b.lastDoneAt || b.finishedAt) - (a.lastDoneAt || a.finishedAt))[0];
      if (next) return void this.reviewTask(next).catch((err) => this.coachMissedJob(`review:${next.id}:${next.runs}`, err));
    }
    if (this.coach.can('playbooks')) {
      const agent = AGENTS.find((a) => (g.lessonsSince[a.id] || 0) >= PLAYBOOK_AFTER && now - (g.playbookAt[a.id] || 0) > PLAYBOOK_MS && !missed(`playbook:${a.id}`));
      if (agent) return void this.writePlaybook(agent.id).catch((err) => this.coachMissedJob(`playbook:${agent.id}`, err));
    }
    if (this.coach.can('checkup') && !this.coach.checkupDue(now) && this.checkupReady() && !missed('checkup')) {
      return void this.coachCheckup('weekly').catch((err) => this.coachMissedJob('checkup', err));
    }
  }

  coachMissedJob(key, err) {
    this.coachMissed[key] = Date.now();
    if (err?.key !== 'coach.stopped') console.warn(`Brain 1 (${key}): ${err?.key || err?.message}${err?.detail ? ` (${err.detail})` : ''}`);
  }

  // One background job of Brain 1 at a time; the screens see what it does.
  async coachJob(state, fn) {
    if (this.coaching) throw new CoachError('coach.busyJob');
    this.coaching = { ...state, at: Date.now() };
    this.emit('coach', { running: this.coaching });
    try {
      return await fn();
    } finally {
      this.coaching = null;
      this.emit('coach', { running: null });
    }
  }

  // Who did the work, as Brain 1 is told.
  workerOf(agentId, model) {
    const agent = getAgent(agentId);
    return { name: this.nameOf(agentId), role: agent?.role || 'agent', model: model || this.config.resolveBrain(agentId).model };
  }

  // Brain 1's check of one answer (null when it couldn't).
  async coachCheck(task, answer, { model, redo = false, signal } = {}) {
    const out = await this.coach.ask({ job: 'reviews', ...checkRequest({ task, answer, who: this.workerOf(task.agentId, model), lang: this.languageName(), redo }), effort: 'medium', signal });
    const check = cleanCheck(out.data);
    if (!check) throw new CoachError('coach.badAnswer', out.text.slice(0, 200));
    return { ...check, coachModel: out.model };
  }

  // Before the user sees a finished answer, Brain 1 checks it. Weak work
  // (REDO_BELOW or lower, and something the local model can fix) goes back
  // to the agent once with Brain 1's notes, and the better answer is kept.
  // Brain 1 never writes the answer: only the score, the notes and a lesson.
  // Returns { text, check, first }: the answer to keep, its check (or null),
  // and the first try's score when there was a second.
  async checkWork(task, agent, ctx, result) {
    const answer = String(result || '');
    // (work Claude or Gemini did isn't checked by Brain 1 again)
    if (isCloud(ctx.brain?.provider) || !this.coach?.can('reviews') || !checkable(task) || answer.trim().length < 20) return { text: result, check: null, first: null };
    const signal = ctx.signal;
    const { provider } = this.coach.settings;
    const label = provider === 'claude' ? 'Claude' : 'Gemini';
    // a task that handed out parts would hand them out again
    const canRedo = this.coach.can('redo') && redoable(task) && ![...this.store.tasks.values()].some((t) => t.parentId === task.id);
    // (what our own AI needs to know about the work to say whether it's fine)
    const work = { steps: task.perf?.steps || 0, tools: (task.log || []).filter((e) => e.kind === 'tool' && e.t >= task.startedAt).length, wrapped: (task.log || []).some((e) => e.t >= task.startedAt && /wrote its answer with what it had/.test(e.text)), loops: (task.log || []).some((e) => e.t >= task.startedAt && /got stuck/.test(e.text)) };
    // the fast lane: our own AI is sure the answer is fine and has earned the say,
    // so it reaches the user now and Brain 1 checks it afterwards (maybeCoach)
    if (this.own?.lane(task, answer, work)) {
      this.own.keepForLater(task);
      this.log(task, 'info', `Our own AI is sure this answer is fine, so you see it now; Brain 1 (${label}) checks it afterwards`);
      return { text: result, check: null, first: null };
    }
    this.setLive(agent.id, 'checking', `Brain 1 (${label}) is checking the work`);
    this.log(task, 'info', `Brain 1 (${label}) is checking the answer before you see it`);
    let check;
    const asked = Date.now();
    try {
      check = await this.coachCheck(task, answer, { model: ctx.brain.model, redo: canRedo, signal });
      this.own?.checked(task, answer, check.score, { ms: Date.now() - asked, ...work });
    } catch (err) {
      if (signal.aborted) throw err;
      this.log(task, 'info', `Brain 1 couldn't check it (${err.key || err.message}); it's reviewed later`);
      return { text: result, check: null, first: null };
    }
    this.log(task, 'info', `Brain 1: ${check.score}/10. ${check.score >= 8 ? check.good : check.better}`.trim());
    if (!(canRedo && check.redo && check.score <= REDO_BELOW)) return { text: result, check, first: null };
    this.log(task, 'info', `Sent back to ${this.nameOf(agent.id)} once, with Brain 1's notes:\n${check.notes.map((n) => `- ${n}`).join('\n')}`);
    this.setLive(agent.id, 'thinking', "Improving the answer with Brain 1's notes");
    let second = '';
    try {
      second = String((await runTask({ ...ctx, prompt: `${ctx.prompt}\n\n${redoBrief(check, answer)}`, maxSteps: Math.max(4, Math.ceil(ctx.maxSteps / 2)), research: null })) || '').trim();
    } catch (err) {
      if (signal.aborted) throw err;
      this.log(task, 'info', `The second try stopped (${explainError(err).key}); the first answer is kept`);
      return { text: result, check, first: null };
    }
    if (second.length < 20) return { text: result, check, first: null };
    this.setLive(agent.id, 'checking', `Brain 1 (${label}) is checking the second try`);
    let check2 = null;
    try {
      check2 = await this.coachCheck(task, second, { model: ctx.brain.model, signal });
    } catch (err) {
      if (signal.aborted) throw err;
    }
    if (check2 && check2.score < check.score) {
      this.log(task, 'info', `Brain 1: the second try scored ${check2.score}/10, so the first answer is kept`);
      return { text: result, check, first: null };
    }
    this.log(task, 'info', check2 ? `Brain 1: the second try scored ${check2.score}/10 (was ${check.score}/10)` : 'The second try is kept (Brain 1 could not check it again)');
    // the lesson of the first check is the one that says what went wrong
    return { text: second, check: check2 ? { ...check2, lesson: check.lesson || check2.lesson } : null, first: { score: check.score, lesson: check.lesson } };
  }

  // A check of Brain 1's goes where the agents' own reviews go: the scores
  // over time, the lesson into the agent's memory.
  recordCheck(task, check, { model, first = null, late = false } = {}) {
    const entry = {
      at: Date.now(), taskId: task.id, runs: task.runs, agentId: task.agentId, model: model || this.config.resolveBrain(task.agentId).model,
      title: (task.digest?.title || task.prompt).slice(0, 120),
      score: check.score, good: check.good, better: check.better, lesson: check.lesson,
      by: 'coach', coach: this.coach?.settings.provider || '', coachModel: check.coachModel || '',
      ...(first ? { redone: true, before: first.score } : {}),
    };
    addReview(this.store, entry);
    const lesson = first?.lesson || check.lesson;
    if (lesson) this.memory.addLessons(task.agentId, [lesson]);
    task.check = { score: check.score, good: check.good, better: check.better, by: entry.coach, model: entry.coachModel, at: entry.at, ...(first ? { before: first.score } : {}), ...(late ? { late: true } : {}) };
    addXp(this.store, task.agentId, AGENT_SKILLS[task.agentId]?.[0], check.score >= 8 ? 6 : 3);
    const g = growthOf(this.store);
    if (g.reviews.filter((r) => !r.failed).length >= 10) this.unlock('self_critic');
    this.unlock('two_brains');
    if (first && check.score > first.score) this.unlock('second_try');
    this.store.save();
    this.own?.reviewed(entry);
    this.emit('growth', { reviewed: entry });
    return entry;
  }

  // Brain 1 checks finished work the user has seen already (no second try).
  async coachReview(task) {
    if (!task.result) throw new CoachError('coach.nothing');
    const runs = task.runs;
    const model = task.perf?.model || this.config.resolveBrain(task.agentId).model;
    let check;
    try {
      check = await this.coachCheck(task, task.result, { model });
    } catch (err) {
      // an answer that is no check, or a refusal: this run isn't asked again
      if (['coach.badAnswer', 'coach.refused', 'coach.tooLong', 'coach.empty'].includes(err.key)) {
        addReview(this.store, { at: Date.now(), taskId: task.id, runs, agentId: task.agentId, model, title: (task.digest?.title || task.prompt).slice(0, 120), score: 0, failed: true, by: 'coach' });
      }
      throw err;
    }
    if (task.runs !== runs || !this.store.tasks.has(task.id)) return null; // it ran again (or was deleted) meanwhile
    this.own?.checked(task, task.result, check.score, { steps: task.perf?.steps || 0 });
    const entry = this.recordCheck(task, check, { model, late: true });
    this.emit('task', this.store.summary(task));
    return entry;
  }

  async coachPlaybook(agentId) {
    const g = growthOf(this.store);
    const reviews = g.reviews.filter((r) => r.agentId === agentId && !r.failed).slice(0, 12).map((r) => ({ title: r.title, score: r.score, good: r.good, better: r.better, liked: this.store.tasks.get(r.taskId)?.rating > 0 }));
    const out = await this.coach.ask({ job: 'playbooks', ...playbookRequest({ who: this.workerOf(agentId), lessons: this.memory.lessons(agentId), reviews, lang: this.languageName() }) });
    const rules = cleanRules(out.data);
    g.playbookAt[agentId] = Date.now();
    if (rules.length) {
      this.memory.setPlaybook(agentId, rules);
      g.lessonsSince[agentId] = 0;
      addXp(this.store, agentId, AGENT_SKILLS[agentId]?.[0], 20);
      this.unlock('playbook');
    }
    this.store.save();
    this.emit('growth', { playbook: agentId, rules, by: 'coach' });
    return rules;
  }

  // Enough new to look at since the last check-up: a few checked answers or an exam.
  checkupReady() {
    const g = growthOf(this.store);
    const since = this.coach.state().checkups[0]?.at || 0;
    return g.reviews.filter((r) => r.at > since && !r.failed).length >= 3 || g.exams.some((e) => e.at > since);
  }

  // What Brain 1 reads in a check-up: how the local model does (no task texts).
  checkupFacts() {
    const g = growthOf(this.store);
    const model = this.config.generalBrain().model;
    const s = this.host?.state || {};
    const p = model ? this.config.speedOf(model) : null;
    const d = this.config.data;
    const exams = g.exams.filter((e) => e.model === model).slice(0, 3);
    const reviews = g.reviews.filter((r) => !r.failed).slice(0, 40);
    const avg = (list) => (list.length ? (list.reduce((n, r) => n + r.score, 0) / list.length).toFixed(1) : '-');
    const recent = [...this.store.tasks.values()].filter((t) => (t.finishedAt || 0) > Date.now() - 14 * 86400_000);
    const errors = {};
    let loops = 0;
    let steps = 0;
    for (const t of recent) {
      if (t.status === 'failed' && t.error) errors[t.error] = (errors[t.error] || 0) + 1;
      loops += (t.log || []).filter((e) => /got stuck (repeating|again)/.test(e.text)).length;
      if (t.error === 'err.steps') steps += 1;
    }
    const week = Object.entries(this.store.usage.days || {}).sort().slice(-7).map(([, day]) => day[model]).filter(Boolean);
    const calls = week.reduce((n, u) => n + (u.calls || 0), 0);
    const speedMs = week.reduce((n, u) => n + (u.speedMs || 0), 0);
    const speedTokens = week.reduce((n, u) => n + (u.speedTokens || 0), 0);
    const notes = this.coach.state().notes;
    return [
      `# Check-up of the local model ${model || '(none chosen)'}`,
      `Local AI: ${s.app || s.kind || 'unknown'}${s.version ? ` ${s.version}` : ''}, ${s.phase || 'unknown'}.`,
      `Settings: thinking ${d.effort} (auto = plans first, medium = every step, low = never), text read at once ${d.localContext} tokens, at most ${d.maxSteps} steps a task, ${d.localParallel} answers at once.`,
      p ? `Speed on this PC: ${p.tps || '?'} tokens/s writing, ${p.promptTps || '?'} tokens/s reading, ${p.gpuPct ?? '?'}% on the graphics card, context ${p.ctx || '?'} tokens${p.provisional ? ' (fitted after a memory error, not measured yet)' : ''}. In real work lately: ${this.recentTps(model) || '?'} tokens/s.` : 'Speed: not measured on this PC yet.',
      `Last 7 days: ${calls} answers${speedMs >= 2000 ? `, ${(speedTokens / (speedMs / 1000)).toFixed(1)} tokens/s on average` : ''}.`,
      g.tuning[model]?.thinking ? `Thinking test: ${g.tuning[model].thinking.score}/${g.tuning[model].thinking.of} with thinking at every step, ${(g.tuning[model].thinking.ms / 1000).toFixed(0)} s vs ${(g.tuning[model].thinking.plainMs / 1000).toFixed(0)} s without (helps: ${g.tuning[model].thinking.helps}).` : '',
      g.tuning[model] ? `Temperature the exam chose: ${g.tuning[model].temperature ?? "the model's own"}.` : '',
      '',
      '## Exams (newest first; the same questions each time)',
      exams.map((e) => `- ${new Date(e.at).toISOString().slice(0, 10)}: ${e.score}/${e.of}${e.options?.temperature != null ? ` at temperature ${e.options.temperature}` : ''}. Wrong: ${e.results.filter((r) => !r.ok).map((r) => `${r.id} (answered: ${String(r.answer || '').replace(/\s+/g, ' ').slice(0, 160)})`).join('; ') || 'none'}`).join('\n') || '- no exam yet',
      '',
      `## Checked work (newest first; average ${avg(reviews)} of 10)`,
      reviews.map((r) => `- ${r.agentId} "${r.title}": ${r.score}/10${r.redone ? ` (after a second try; first ${r.before})` : ''}. Better: ${r.better || '-'}`).join('\n') || '- none yet',
      '',
      '## Problems in the last 14 days',
      `Failed tasks by error: ${Object.entries(errors).map(([k, n]) => `${k} ${n}x`).join(', ') || 'none'}. The model got stuck repeating itself ${loops} times. Ran out of steps: ${steps} tasks. Finished tasks: ${recent.filter((t) => t.lastOutcome === 'done').length}.`,
      notes.length ? `\n## Your notes from the last check-up (the model reads them now)\n${notes.map((n) => `- ${n}`).join('\n')}\nKeep the ones that still help, change or drop the others.` : '',
    ].filter((l) => l !== '').join('\n');
  }

  // Brain 1 looks at how the local model is doing and writes coach notes,
  // which the model reads with every task from then on.
  async coachCheckup(why = 'manual') {
    if (!this.coach) throw new CoachError('coach.off');
    return this.coachJob({ kind: 'checkup' }, async () => {
      const model = this.config.generalBrain().model;
      const out = await this.coach.ask({ job: 'checkup', ...checkupRequest({ facts: this.checkupFacts(), lang: this.languageName() }), effort: 'high' });
      const report = cleanCheckup(out.data);
      if (!report) throw new CoachError('coach.badAnswer', out.text.slice(0, 200));
      const entry = { at: Date.now(), why, model, coach: this.coach.settings.provider, coachModel: out.model, ...report };
      this.coach.addCheckup(entry);
      this.unlock('two_brains');
      this.emit('coach', { checkup: entry });
      this.emit('growth', { checkup: true });
      return entry;
    });
  }

  // Brain 1's notes for a model (written for the team's model at the check-up).
  coachNotes(model) {
    if (!this.coach) return [];
    const s = this.coach.state();
    const notesFor = s.checkups[0]?.model || '';
    return !notesFor || !model || notesFor === model || notesFor.replace(/:latest$/, '') === String(model).replace(/:latest$/, '') ? s.notes : [];
  }

  // ---------- our own AI: reading ahead for the agent that works next ----------

  // Can the big model read ahead now? (Ollama, ready, the team's model in memory, nothing running.)
  canWarm() {
    const s = this.host?.state;
    if (!s || s.phase !== 'ready' || s.kind !== 'ollama' || this.running.size || this.improving || this.store.paused) return false;
    const model = this.config.generalBrain().model;
    return Boolean(model) && (s.loaded || []).some((m) => m.id === model || m.id === `${model}:latest` || `${m.id}:latest` === model);
  }

  // The big model reads this agent's instructions and tools now (as its next
  // task will send them: the task's own, when it's known), so that task starts
  // without the wait for them. Resolves to { tokens, ms } or null.
  async warm(agentId, task = null, signal = undefined) {
    const agent = getAgent(agentId);
    if (!agent || this.agentProblem(agentId) || this.hostWait(agentId)) return null;
    const brain = this.brainFor(agentId, task);
    if (brain.own || brain.provider !== 'local') return null; // a model or a local AI app of its own (or Claude): not the one in memory
    const library = this.libraryFor();
    const abilities = this.abilitiesFor(agentId, library);
    const focus = this.focusFor(task || { prompt: '' }, agent, abilities);
    return readAhead({
      brain,
      effort: brain.effort,
      thinkHelps: growthOf(this.store).tuning[brain.model]?.thinking?.helps || '',
      local: this.localSettings(),
      temperature: this.tuned(brain.model),
      signal: signal || AbortSignal.timeout(120_000),
      system: this.systemPrompt(agent, brain, focus, library),
      tools: this.taskTools(agent, task, focus, abilities, brain),
    });
  }

  // ---------- bunker mode: the offline library ----------

  // The library for the agents' web tools, or null when there's none (or it's
  // switched off). only: the agents have no internet (Offline mode, or the
  // bunker set to "always"), so web search and page reading are the library's.
  libraryFor() {
    const b = this.bunker;
    if (!b || b.settings.mode === 'off' || !b.ready) return null;
    return {
      only: b.settings.mode === 'always' || Boolean(this.config.data.offline),
      search: (q) => `Results from the offline library on this PC (no internet needed; read one with fetch_url and its bunker:// address):\n\n${b.searchText(q)}`,
      read: (ref) => b.readText(ref),
      map: (url) => b.mapUrl(url),
      down: () => b.noteOnline(false),
      downNow: () => b.downNow,
      titles: () => b.packTitles(),
    };
  }

  // An agent's abilities: in Offline mode with a library, it still searches and reads (the library).
  abilitiesFor(agentId, library = this.libraryFor()) {
    const a = this.config.abilities(agentId);
    if (library?.only && this.config.data.offline && this.config.agent(agentId).abilities?.web !== false) a.web = true;
    return a;
  }

  // ---------- speed tuning (speed.js) ----------

  // The middle of the model's latest speeds in real work (0: too few to say).
  recentTps(model) {
    const list = (this.recentSpeed[model] || []).filter((x) => Date.now() - x.at < 6 * 3600_000).map((x) => x.tps).sort((a, b) => a - b);
    return list.length >= 5 ? list[Math.floor(list.length / 2)] : 0;
  }

  // Measures how the model runs fastest on this PC and keeps it that way.
  // Tasks wait meanwhile (tick), and start right after.
  async tuneSpeed(model = this.host?.state.model, why = 'manual') {
    this.own?.hold(10 * 60_000); // the PC's speed is measured: our own AI doesn't learn meanwhile
    if (!this.speed || !model) throw new Error('speed.notOllama');
    if (this.improving) throw new Error('growth.busy');
    if (this.running.size) throw new Error('speed.busyTasks');
    const before = this.speed.profile(model);
    this.setImproving({ kind: 'speed', model, why, step: 'start' });
    try {
      const profile = await this.speed.tune(model, {
        why,
        only: why === 'batch' ? 'batch' : '', // num_batch switched on or its size changed: only that is measured
        onStep: (s) => {
          this.own?.hold(10 * 60_000); // (a tuning with Ollama started again twice takes longer than the first hold)
          this.setImproving({ kind: 'speed', model, why, ...s });
        },
      });
      const g = growthOf(this.store);
      const entry = {
        at: profile.at, model, why, ctx: profile.ctx, threads: profile.threads, tps: profile.tps, gpuPct: profile.gpuPct, kv: profile.kv, parallel: profile.parallel,
        // what it was: the last tuning's result, or (the first time) how it ran with the settings alone
        from: before && !before.provisional && before.tps ? { ctx: before.ctx, tps: before.tps, gpuPct: before.gpuPct } : profile.before,
      };
      g.speed = [entry, ...(g.speed || [])].slice(0, 40);
      this.recentSpeed[model] = [];
      this.store.save();
      this.unlock('tuned_up');
      this.emit('growth', { speed: entry });
      return profile;
    } catch (err) {
      // not tried again every few seconds (speed.js: due)
      this.config.setSpeed(model, { ...(this.config.speedOf(model) || {}), failedAt: Date.now() });
      this.emit('growth', { speedFailed: { model, error: /^(speed|err|growth)\./.test(err.message) ? err.message : 'speed.failed', detail: String(err.detail || '').slice(0, 200) } });
      throw err;
    } finally {
      this.setImproving(null);
    }
  }

  // An agent studies (activity) or stops studying (null), unless it's busy
  // with a real task: then its live status stays the task's.
  studying(agentId, activity) {
    if (this.running.has(agentId)) return;
    if (activity) this.setLive(agentId, 'studying', activity);
    else if (this.live[agentId]?.status === 'studying') this.setLive(agentId, 'idle', '');
  }

  setImproving(state) {
    this.improving = state;
    this.emit('growth', { running: state });
  }

  // Finished work is checked again: by Brain 1 when it's connected, else the
  // agent reads its own work with the local AI.
  async reviewTask(task) {
    if (this.coach?.can('reviews')) return this.coachJob({ kind: 'review', agentId: task.agentId, taskId: task.id }, () => this.coachReview(task));
    return this.localReview(task);
  }

  // An agent reads its own finished work again and scores it.
  async localReview(task) {
    const agentId = task.agentId;
    const lang = LANGUAGE_NAMES[this.config.data.language] || 'English';
    this.setImproving({ kind: 'review', agentId, taskId: task.id });
    this.studying(agentId, `Reviewing: ${(task.digest?.title || task.prompt).slice(0, 80)}`);
    try {
      // (a short instruction: a review doesn't need the agent's tools, teammates and memory, only who reviews)
      const { text } = await this.think({ agentId, prompt: reviewPrompt(task, lang), system: `You are ${this.nameOf(agentId)}, the ${getAgent(agentId).role} on the user's AI team. You review your own finished work, strictly and honestly, to get better at it.` });
      const review = parseReview(text);
      const g = growthOf(this.store);
      const entry = review
        ? { at: Date.now(), taskId: task.id, runs: task.runs, agentId, model: this.config.resolveBrain(agentId).model, title: (task.digest?.title || task.prompt).slice(0, 120), ...review }
        : { at: Date.now(), taskId: task.id, runs: task.runs, agentId, model: this.config.resolveBrain(agentId).model, title: (task.digest?.title || task.prompt).slice(0, 120), score: 0, failed: true };
      if (review) {
        addReview(this.store, entry);
        this.own?.reviewed(entry);
        if (review.lesson) this.memory.addLessons(agentId, [review.lesson]);
        addXp(this.store, agentId, AGENT_SKILLS[agentId]?.[0], review.score >= 8 ? 6 : 3);
        if (g.reviews.filter((r) => !r.failed).length >= 10) this.unlock('self_critic');
      } else {
        // an answer that isn't a review: not tried again for this run of the task
        g.reviews.unshift(entry);
        g.reviews.length = Math.min(g.reviews.length, 300);
        this.store.save();
      }
      this.emit('growth', { reviewed: entry });
      return entry;
    } finally {
      this.studying(agentId, null);
      this.setImproving(null);
    }
  }

  // An agent's playbook: written by Brain 1 when it's connected, else by the
  // agent itself with the local AI.
  async writePlaybook(agentId) {
    if (this.coach?.can('playbooks')) return this.coachJob({ kind: 'playbook', agentId }, () => this.coachPlaybook(agentId));
    return this.localPlaybook(agentId);
  }

  // An agent rewrites its lessons and its best work into a short playbook.
  async localPlaybook(agentId) {
    const g = growthOf(this.store);
    const lang = LANGUAGE_NAMES[this.config.data.language] || 'English';
    this.setImproving({ kind: 'playbook', agentId });
    this.studying(agentId, 'Writing its playbook');
    try {
      const best = g.reviews.filter((r) => r.agentId === agentId && r.score >= 7).slice(0, 6).map((r) => ({
        title: r.title,
        score: r.score,
        good: r.good,
        liked: this.store.tasks.get(r.taskId)?.rating > 0,
      }));
      const { text } = await this.think({ agentId, prompt: playbookPrompt({ name: this.nameOf(agentId), lessons: this.memory.lessons(agentId), best, lang }) });
      const rules = parsePlaybook(text);
      g.playbookAt[agentId] = Date.now();
      if (rules.length) {
        this.memory.setPlaybook(agentId, rules);
        g.lessonsSince[agentId] = 0;
        addXp(this.store, agentId, AGENT_SKILLS[agentId]?.[0], 20);
        this.unlock('playbook');
      }
      this.store.save();
      this.emit('growth', { playbook: agentId, rules });
      return rules;
    } finally {
      this.studying(agentId, null);
      this.setImproving(null);
    }
  }

  // The exam for a model: every question, checked by itself. With tune, it
  // runs with each temperature and the best one is kept for the model.
  async runExam({ model = this.config.generalBrain().model, tune = false } = {}) {
    if (!model) throw new Error('err.noModel');
    if (this.improving) throw new Error('growth.busy');
    // with tune: the model's own settings (null), a careful and a creative temperature
    const temps = tune ? TEMPERATURES : [this.tuned(model) ?? null];
    const calc = toolsFor({ abilities: { calc: true } }).filter((t) => t.name === 'calculate');
    const brain = { ...this.config.generalBrain(), model };
    const canThink = tune && Boolean((await modelInfo(localBase(brain.baseUrl), model)).capabilities?.includes('thinking'));
    const runs = [];
    let step = 0;
    const of = (temps.length + (canThink ? 1 : 0)) * EXAM.length;
    this.setImproving({ kind: 'exam', model, step, of, tune });
    // the exam once, with one way of answering
    const sit = async (temperature, effort) => {
      const results = [];
      for (const q of EXAM) {
        this.setImproving({ kind: 'exam', model, step: ++step, of, tune, question: q.id, thinking: effort !== 'low' });
        const started = Date.now();
        let answer = '';
        let error = '';
        let calls = [];
        try {
          ({ text: answer, calls } = await this.think({ model, prompt: examText(q), tools: q.tools ? calc : [], maxSteps: q.tools ? 3 : 1, temperature: Number.isFinite(temperature) ? temperature : undefined, effort, maxTokens: effort === 'low' ? 1024 : 3072 }));
        } catch (err) {
          error = String(err.key || err.message).slice(0, 120);
        }
        const ok = !error && q.check(answer) && (!q.tools || calls.includes('calculate'));
        results.push({ id: q.id, skill: q.skill, ok, ms: Date.now() - started, answer: answer.slice(0, 300), error, usedTool: q.tools ? calls.includes('calculate') : undefined });
      }
      const ms = Math.round(results.reduce((n, r) => n + r.ms, 0) / results.length);
      return { temperature: Number.isFinite(temperature) ? temperature : null, results, ms, ...scoreExam(results) };
    };
    try {
      for (const temperature of temps) runs.push(await sit(temperature, 'low'));
      // the best run counts (ties: the model's own settings, then the careful temperature)
      const best = runs.reduce((a, b) => (b.score > a.score ? b : a));
      const g = growthOf(this.store);
      // does thinking first make this model better, and what does it cost? (auto thinking goes by it)
      let thinking = null;
      if (canThink) {
        const withIt = await sit(best.temperature, 'medium');
        thinking = { score: withIt.score, of: withIt.of, ms: withIt.ms, plainMs: best.ms, helps: withIt.score > best.score ? 'yes' : withIt.score < best.score ? 'worse' : 'same' };
      }
      const exam = { at: Date.now(), model, temperature: best.temperature, score: best.score, of: best.of, ms: best.ms, results: best.results, tried: runs.map((r) => ({ temperature: r.temperature, score: r.score })), ...(thinking ? { thinking } : {}) };
      addExam(this.store, exam);
      if (exam.score === exam.of) this.unlock('top_marks');
      if (tune) {
        g.tuning[model] = { temperature: best.temperature, score: best.score, of: best.of, at: Date.now(), tried: exam.tried, ...(thinking ? { thinking } : g.tuning[model]?.thinking ? { thinking: g.tuning[model].thinking } : {}) };
        this.store.save();
      }
      this.emit('growth', { exam });
      return exam;
    } finally {
      this.setImproving(null);
    }
  }

  // The temperature the exam found best for a model (undefined: the model's own).
  tuned(model) {
    const t = growthOf(this.store).tuning[model]?.temperature;
    return Number.isFinite(t) ? t : undefined;
  }

  growthView() {
    const model = this.config.generalBrain().model;
    const g = growthOf(this.store);
    // the model's real speed in the agents' work, day by day
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const date = d.toLocaleDateString('sv');
      const u = this.store.usage.days[date]?.[model];
      days.push({ date, tps: u?.speedMs >= 2000 ? Math.round((u.speedTokens / (u.speedMs / 1000)) * 10) / 10 : null, answers: u?.calls || 0 });
    }
    const s = this.host?.state;
    return {
      ...growthView(this.store, { agents: AGENTS.map((a) => a.id), playbooks: Object.fromEntries(AGENTS.map((a) => [a.id, this.memory.playbook(a.id)])) }),
      settings: this.config.data.improve,
      running: this.improving,
      coach: this.coach ? { ...this.coach.view(), running: this.coaching } : null,
      own: this.own ? this.own.view() : null,
      advice: this.advisor ? { ...this.advisor.view(), error: this.adviceError || null } : null,
      model,
      speed: {
        can: Boolean(this.speed && s?.kind === 'ollama'),
        ready: s?.phase === 'ready',
        ours: Boolean(s?.ours),
        profile: model ? this.config.speedOf(model) : null,
        history: (g.speed || []).filter((x) => x.model === model).slice(0, 12),
        days,
        recent: this.recentTps(model),
        loaded: (s?.loaded || []).find((m) => m.id === model || m.id === `${model}:latest`) || null,
        context: this.config.data.localContext,
        keepAlive: this.config.data.localKeepAlive,
        effort: this.config.data.effort,
        flash: this.config.data.localFlash !== false, // (the speed tuning chose it: speed.js flashTest)
        thinking: g.tuning[model]?.thinking || null,
      },
    };
  }

  // ---------- self-training (training.js) ----------

  // Why an agent can't train by itself right now, or null.
  trainingProblem(agentId, { manual = false } = {}) {
    const t = this.config.data.training || {};
    if (!manual && !t.on) return 'off';
    const problem = this.agentProblem(agentId);
    if (problem) return problem === 'resting' ? 'resting' : 'noAi';
    if (this.hostWait(agentId)) return 'noAi';
    if (!manual && (record(this.store, agentId).count || 0) >= (t.perDay || 1)) return 'doneToday';
    return null;
  }

  // Once a minute: an agent that has been idle a while (and isn't needed)
  // gives itself a training task. One training at a time for the team, and
  // none while real work waits.
  maybeTrain(now = Date.now()) {
    if (now - this.trainCheckAt < CHECK_MS) return;
    this.trainCheckAt = now;
    if (!this.config.data.training?.on || this.trainingGoing()) return;
    if (this.workWaiting()) return;
    for (const agent of AGENTS) {
      if (this.running.has(agent.id) || now - (this.idleSince[agent.id] || now) < IDLE_MS) continue;
      if (this.trainingProblem(agent.id)) continue;
      if ([...this.store.tasks.values()].some((t) => t.agentId === agent.id && t.status === 'queued')) continue;
      this.startTraining(agent.id);
      return;
    }
  }

  trainingGoing() {
    return [...this.store.tasks.values()].some((t) => t.training && (t.status === 'queued' || t.status === 'running'));
  }

  // When the next agent trains by itself, for the Training page:
  // { agentId, inMs } | { why: 'off' | 'paused' | 'hours' | 'busy' | 'going' | 'noAi' | 'doneToday' }
  trainingNext(now = Date.now()) {
    if (!this.config.data.training?.on) return { why: 'off' };
    if (this.store.paused) return { why: 'paused' };
    if (!inHours(this.config.data.workHours)) return { why: 'hours' };
    if (this.trainingGoing()) return { why: 'going' };
    if (this.workWaiting() || this.running.size) return { why: 'busy' };
    const free = AGENTS.filter((a) => !this.trainingProblem(a.id) && ![...this.store.tasks.values()].some((t) => t.agentId === a.id && t.status === 'queued'));
    if (!free.length) return { why: AGENTS.every((a) => ['noAi', 'resting'].includes(this.trainingProblem(a.id))) ? 'noAi' : 'doneToday' };
    const next = free.map((a) => ({ agentId: a.id, inMs: Math.max(0, IDLE_MS - (now - (this.idleSince[a.id] || now))) })).sort((a, b) => a.inMs - b.inMs)[0];
    return next;
  }

  // A training task for one agent (by itself, or "Train now" from the user).
  startTraining(agentId, { manual = false } = {}) {
    countTraining(this.store, agentId);
    const task = this.addTask({ agentId, prompt: trainingTitle(this.config.data.language, this.nameOf(agentId)), training: true, priority: manual ? 'high' : 'normal' });
    this.emit('training', { agentId });
    return task;
  }

  // What the agent reads when its training starts.
  trainingPrompt(task) {
    const mine = [...this.store.tasks.values()]
      .filter((t) => t.agentId === task.agentId && t.id !== task.id && !t.training && !t.parentId && t.result && (t.status === 'done' || t.lastDoneAt))
      .sort((a, b) => (b.lastDoneAt || b.finishedAt) - (a.lastDoneAt || a.finishedAt))
      .slice(0, 6)
      .map((t) => `- "${(t.digest?.title || t.prompt).replace(/\s+/g, ' ').slice(0, 100)}"${t.rating > 0 ? ' (the user liked it)' : t.rating < 0 ? " (the user wasn't happy)" : ''}${t.feedback ? `: "${t.feedback.slice(0, 200)}"` : ''}`);
    const lessons = this.memory.lessons(task.agentId);
    const earlier = (this.store.skills[task.agentId]?.history || []).slice(0, 6).map((h) => `- ${h.title || h.skill}`);
    const abilities = this.config.abilities(task.agentId);
    return trainingBrief({
      agent: { web: abilities.web },
      name: this.nameOf(task.agentId),
      skills: skillView(this.store, task.agentId),
      recent: mine.join('\n'),
      lessons: lessons.map((l) => `- ${l}`).join('\n'),
      earlier: earlier.join('\n'),
      business: businessText(this.config.data.business),
      goal: goalText(this.config.data.incomeGoal, this.store.earnings),
      library: abilities.library,
    });
  }

  // A finished training: its lessons join the agent's memory, the skill grows.
  finishTraining(task) {
    const lines = task.result.split('\n');
    const start = lines.findIndex((l) => /^\s{0,3}#{1,6}\s.*\b(lessons?|dersler?)\b/i.test(l));
    const lessons = [];
    if (start >= 0) {
      for (const line of lines.slice(start + 1)) {
        if (/^\s{0,3}#{1,6}\s/.test(line)) break;
        const item = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+(.+)/)?.[1];
        if (item) lessons.push(item.replace(/\*\*/g, '').trim());
      }
    }
    if (lessons.length) {
      this.memory.addLessons(task.agentId, lessons.slice(0, 5));
      this.log(task, 'info', `Saved ${Math.min(5, lessons.length)} new lessons to its memory`);
      this.unlock('self_taught');
    }
    record(this.store, task.agentId).failed = null;
    const skill = trainedSkill(task.result, task.agentId);
    const gain = addXp(this.store, task.agentId, skill, XP.training);
    const title = trainingTopic(task.result) || task.digest?.title || '';
    rememberTraining(this.store, task.agentId, { skill: gain?.skill || skill, title, taskId: task.id, lessons: lessons.length });
    if (gain) this.log(task, 'info', `Trained ${gain.skill}: +${XP.training} XP${gain.levelUp ? ' (a new level!)' : ''}`);
    const total = Object.values(this.store.skills).reduce((n, r) => n + (r.history?.length || 0), 0);
    if (total >= 10) this.unlock('diligent');
    this.emit('training', { agentId: task.agentId, skill: gain?.skill, levelUp: Boolean(gain?.levelUp) });
  }

  // A training that didn't finish doesn't count as today's training, and the
  // Training page says why it stopped.
  failedTraining(task) {
    uncountTraining(this.store, task.agentId, { taskId: task.id, error: task.error || '', at: Date.now(), cancelled: task.status === 'cancelled' });
    this.emit('training', { agentId: task.agentId, failed: true });
  }

  // Fewer tools, chosen for the task. A local model reads its tools again with
  // every step (time), and a small one picks wrongly or gets stuck when it has
  // many to choose from. What a task clearly has no use for is left out: the
  // team (unless it's a team job, the lead's, or names a teammate), the
  // library (unless there's something in it, or the task is about it), page
  // watching (unless it repeats or is about changes), and recording earnings
  // (unless it's about money coming in). Every tool still works when asked for.
  focusFor(task, agent, abilities) {
    if (this.config.data.localLeanTools === false) {
      const all = { ...abilities, documents: abilities.documents && (this.documents?.count() || 0) > 0, images: abilities.images && Boolean(this.images?.ready) };
      for (const f of ['browser', 'accounts', 'terminal', 'localweb']) all[f] = abilities[f] && this.featureOk(f, agent.id, task);
      return all;
    }
    const earlier = task.followUpOf && this.store.tasks.get(task.followUpOf);
    const text = `${task.prompt}\n${earlier?.prompt || ''}`.slice(0, 6000);
    const has = (re) => re.test(text);
    const mate = AGENTS.some((a) => a.id !== agent.id && new RegExp(`\\b${this.nameOf(a.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
    return {
      ...abilities,
      library: abilities.library && (Boolean(task.training) || this.library.list().length > 0 || has(/librar|kütüphane|checklist|template|guide|şablon|rehber/i)),
      team: abilities.team && (Boolean(task.team) || agent.id === LEAD || mate || has(/\bteam\b|teammate|delegate|hand (it )?(over|off)|together with|ekip|takım|arkadaş/i)),
      earnings: abilities.earnings && (Boolean(task.engine) || agent.id === 'ledger' || has(/\bsold\b|\bsale|earn|income|\bpaid\b|payment|revenue|invoice|satt|satış|kazan|gelir|ödeme|fatura/i)),
      watch: abilities.watch && (Boolean(task.repeatMinutes || task.schedule) || has(/watch|monitor|track|chang|price|alert|notify me|let me know when|izle|takip|değiş|fiyat|haber ver/i)),
      // the user's documents: when there are some, and the task may be about them
      // pictures: when an image app answers, for the designer, or a task that asks for one
      // the user's Chrome and accounts: a task given for the browser, or one about a site or an account
      browser: abilities.browser && this.featureOk('browser', agent.id, task) && (Boolean(task.browser) || has(BROWSER_WORDS) || this.namesAccount(text)),
      accounts: abilities.accounts && this.featureOk('accounts', agent.id, task) && (Boolean(task.browser) || has(BROWSER_WORDS) || has(ACCOUNT_WORDS) || this.namesAccount(text)),
      // the PC's terminal: a task about commands, programs, files and folders on this PC
      terminal: abilities.terminal && this.featureOk('terminal', agent.id, task) && has(/\b(terminal|command|cmd|powershell|bash|shell|script|install|uninstall|folder|directory|disk space|process(es)?|my (pc|computer)|on this (pc|computer))\b|komut|terminal|betik|kurulum|kur\b|klasör|dizin|disk|süreç|bilgisayarım/i),
      // Local Web: offline, or a task about what's downloaded here
      localweb: abilities.localweb && this.featureOk('localweb', agent.id, task) && (Boolean(this.config.data.offline) || has(/local web|offline|wikipedia|downloaded|yerel web|çevrimdışı|indirilen/i)),
      images: abilities.images && Boolean(this.images?.ready) && (agent.id === 'pixel' || has(/image|picture|photo|illustrat|drawing|draw |logo|poster|cover|thumbnail|banner|mockup|artwork|wallpaper|icon|görsel|resim|fotoğraf|illüstrasyon|çizim|çiz |afiş|kapak|küçük resim|afiş|banner|maket|ikon|duvar kağıdı/i)),
      documents: abilities.documents && (this.documents?.count() || 0) > 0 && (Boolean(task.research) || has(/document|\bfiles?\b|pdf|contract|invoice|receipt|report|statement|letter|notes|manual|policy|my (cv|resume)|belge|doküman|döküman|dosya|evrak|sözleşme|fatura|makbuz|rapor|ekstre|dekont|mektup|not(lar|um)|kılavuz|poliçe|özgeçmiş/i)),
    };
  }

  // Can this feature work for this agent and task here? (It's set up on this PC.)
  featureOk(feature, agentId, task = null) {
    switch (feature) {
      case 'browser':
        return Boolean(this.browser) && (this.browser.connected || this.browser.settings.mode === 'attach' || this.browser.found().length > 0);
      case 'accounts':
        return Boolean(this.accounts);
      case 'terminal':
        return Boolean(this.terminal);
      case 'localweb': {
        if (!this.localWeb) return false;
        const o = this.localWeb.overview();
        return o.articles > 0 || o.documents > 0 || o.library > 0;
      }
      case 'documents':
        return (this.documents?.count() || 0) > 0;
      case 'images':
        return Boolean(this.images?.ready);
      case 'publish':
        return Boolean(this.config.data.publishUrl);
      case 'apps':
        return this.apps(agentId).length > 0;
      case 'team':
        return !task?.parentId;
      default:
        return true; // (web, files, memory… need nothing set up)
    }
  }

  // Does the task name a site the user is signed in to (or has a key for)?
  // (whole words of 3 letters or more: "X (Twitter)" is found by "twitter", not by any x)
  namesAccount(text) {
    if (!this.accounts) return false;
    const low = String(text || '').toLowerCase();
    const named = (name) =>
      String(name)
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 3)
        .some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(low));
    const v = this.accounts.view();
    return v.sites.some((x) => (x.on || x.manual) && x.allowed && named(x.name)) || v.apis.some((a) => a.set && a.allowed && named(a.name));
  }

  // The tools a task is offered: those of its focus, and use_feature for every
  // other feature the user allows (so the agent can use any of them, any time).
  taskTools(agent, task, focus, abilities, brain = null) {
    const delegated = Boolean(task?.parentId);
    const tools = toolsFor({ delegated, apps: this.apps(agent.id), abilities: focus, publishing: Boolean(this.config.data.publishUrl) });
    const more = Object.keys(FEATURES).filter((f) => abilities[f] !== false && !focus[f] && this.featureOk(f, agent.id, task));
    if (more.length && this.config.data.anyFeature !== false && !isCloud(brain?.provider)) tools.push(featureTool(more));
    // a studio task (posting a video, reading its numbers) tells the studio with its own tools
    if (task?.studio) tools.push(...toolsFor({ only: 'studio' }));
    // the autonomous team's: ideas, steps, updates, questions for the owner
    if (task?.autonomy && this.autonomy) {
      tools.push(...toolsFor({ only: 'autonomy' }));
      // (the owner's Chrome only when its permission says so)
      if (this.autonomy.data.perms.browser === 'off') return tools.filter((t) => !t.name.startsWith('browser_'));
    }
    return tools;
  }

  // The user's yes or no for something an agent wants to do (a click that
  // sends or buys, a request that changes something, a command): asked in
  // the task, in the user's language.
  async approve(agent, task, controller, question, info = {}) {
    // the autonomous team's work: its permissions answer (one place, set
    // beforehand), nobody is asked; what isn't allowed becomes a request
    if (task.autonomy && this.autonomy) {
      const ok = this.autonomy.verdict(agent.id, task, info, question);
      this.log(task, 'info', ok ? `Allowed by your autonomy permissions: ${question}` : `Not allowed by your autonomy permissions (shown to you as a request): ${question}`);
      return ok;
    }
    // a studio post the user approved (or a channel set to post by itself):
    // its video's upload and its share click on that site aren't asked
    // again; nothing else is let through
    const trusted = task.studio?.trusted || [];
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return '';
      }
    };
    const studioClick = info.action === 'click' && STUDIO_CLICKS.test(info.label || '') && !STRONG_CLICKS.test(info.label || '');
    const studioFile = info.action === 'upload' && Boolean(info.file) && (task.studio?.files || []).some((f) => real(f) && real(f) === real(info.file));
    if (trusted.length && (studioClick || studioFile)) {
      try {
        const host = new URL(info.url || '').hostname;
        if (trusted.some((h) => host === h || host.endsWith(`.${h}`))) {
          this.log(task, 'info', `Allowed without asking (you approved this post): ${question}`);
          return true;
        }
      } catch {
        // no address: asked as usual
      }
    }
    const tr = this.config.data.language === 'tr';
    const yes = tr ? 'Evet, yap' : 'Yes, do it';
    const no = tr ? 'Hayır' : 'No';
    const answer = await this.askUser(agent, task, controller, approvalQuestion(info, question, tr), [yes, no]);
    const ok = answer !== null && (answer === yes || /^\s*(yes|evet|ok|okay|tamam|allow|izin ver|do it|yap|run|çalıştır)\b/i.test(answer));
    this.log(task, 'info', ok ? `You allowed it: ${question}` : `You didn't allow it: ${question}`);
    return ok;
  }

  // run_command for an agent: in the shared terminal, after the user's yes
  // (unless they let the team run commands by itself; a risky one asks always).
  async teamCommand(agent, task, controller, { command, why = '' }) {
    const cmd = String(command || '').trim().slice(0, 16_000);
    if (!cmd) return 'Give the command to run.';
    // (the autonomous team's commands: always through approve, where its terminal permission answers)
    if (task.autonomy || this.config.data.teamCommands !== 'free' || risky(cmd)) {
      const ok = await this.approve(agent, task, controller, `Run on your PC: ${cmd}`, { action: 'command', command: cmd, why: String(why || '').slice(0, 300) });
      if (!ok) return 'The user did not allow this command, so it did not run. Continue without it, or say in your answer what you wanted to run.';
    }
    const r = await this.terminal.run(cmd, { by: 'agent', chatId: agent.id, chatTitle: this.nameOf(agent.id), timeoutMs: 10 * 60_000 });
    return commandResult(r, this.terminal.cwd);
  }

  // ---------- the Research Lab (research.js) ----------

  // A research project: each angle goes to its agent; the report (the lead,
  // or one agent for a quick project) starts when they are all finished.
  startResearch({ question, depth = 'standard', angles = null, priority = 'normal', brain = '' }) {
    const lang = this.config.data.language;
    const d = DEPTHS[depth] ? depth : 'standard';
    const chosen = (Array.isArray(angles) && d !== 'quick' ? angles.filter((a) => ANGLES[a]) : DEPTHS[d].angles).slice(0, 7);
    const quick = !chosen.length;
    const report = this.addTask({
      agentId: quick ? QUICK_AGENT : LEAD,
      prompt: reportTitle(lang, question),
      research: { question, depth: quick ? 'quick' : d, role: 'report', angles: chosen },
      maxSteps: quick ? DEPTHS.quick.steps : REPORT_STEPS,
      priority,
      brain,
    });
    const parts = chosen.map((angle, i) => this.addTask({
      agentId: ANGLES[angle].agentId,
      prompt: partTitle(lang, angle, question),
      research: { question, depth: d, role: 'part', angle, n: i + 1, of: chosen.length },
      parentId: report.id,
      from: LEAD,
      maxSteps: DEPTHS[d].steps,
      priority,
      brain,
    }));
    if (parts.length) {
      report.after = parts.map((p) => p.id);
      this.store.save();
      this.emit('task', this.store.summary(report));
    }
    return { report, parts };
  }

  // The Research Lab page: projects, newest first, with their angles and sources.
  researchView() {
    const all = [...this.store.tasks.values()];
    return all
      .filter((t) => t.research?.role === 'report')
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30)
      .map((r) => {
        const parts = all.filter((t) => t.parentId === r.id && t.research?.role === 'part').sort((a, b) => (a.research.n || 0) - (b.research.n || 0));
        const tasks = [...parts, r];
        return {
          id: r.id,
          question: r.research.question,
          depth: r.research.depth,
          status: r.status,
          createdAt: r.createdAt,
          finishedAt: r.lastDoneAt || r.finishedAt || 0,
          digest: r.digest || null,
          error: r.error || '',
          parts: parts.map((p) => ({ id: p.id, agentId: p.agentId, angle: p.research.angle, status: p.status, steps: p.perf?.steps || 0, sources: sourcesOf([p]).length, title: p.digest?.title || '' })),
          sources: sourcesOf(tasks),
          searches: searchesOf(tasks).slice(0, 12),
        };
      });
  }

  // A finished report goes into the team library (unless the agent saved it).
  saveReport(task) {
    const title = (task.digest?.title || task.research.question).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70);
    const name = `Research - ${title}`;
    // the agent saved it itself during this run (any "Research – …" document written since it started)
    const saved = this.library.list().some((d) => /^research\s*[–-]/i.test(d.name) && (d.updated || 0) >= (task.startedAt || 0));
    if (!saved) {
      try {
        this.library.write(name, task.result, { by: task.agentId });
        this.log(task, 'info', `Saved the report to the team library as "${name}"`);
        this.emit('library', {});
      } catch (err) {
        this.log(task, 'error', `Couldn't save the report to the library: ${err.message}`);
      }
    }
    this.unlock('deep_diver');
  }

  // The Training page: every agent's skills, trainings and lessons.
  trainingView() {
    return {
      settings: this.config.data.training,
      going: [...this.store.tasks.values()].filter((t) => t.training && (t.status === 'queued' || t.status === 'running')).map((t) => ({ id: t.id, agentId: t.agentId, status: t.status })),
      next: this.trainingNext(), // who trains next by itself and when, or why nobody does
      idleMinutes: Math.round(IDLE_MS / 60_000),
      agents: AGENTS.map((a) => {
        const r = record(this.store, a.id);
        return {
          id: a.id,
          skills: skillView(this.store, a.id),
          trainedToday: r.count || 0,
          lastAt: r.lastAt || 0,
          history: r.history || [],
          lessons: this.memory.lessons(a.id),
          model: this.config.resolveBrain(a.id).model,
          problem: this.trainingProblem(a.id),
          cant: this.trainingProblem(a.id, { manual: true }), // why "Train now" can't start it, or null
          failed: r.failed || null, // its last training stopped: { taskId, error, at }
          idleFor: this.running.has(a.id) ? 0 : Date.now() - (this.idleSince[a.id] || Date.now()),
        };
      }),
    };
  }

  // Work hours as the screens show them.
  hoursState(now = Date.now()) {
    const hours = this.config.data.workHours;
    return { ...hours, open: inHours(hours, now), next: nextStart(hours, now) };
  }

  // Outside work hours only urgent tasks start, and the parts of a task that
  // is already running (its lead would otherwise wait for them all night).
  startsAnytime(task) {
    return task.priority === 'urgent' || (Boolean(task.parentId) && this.store.tasks.get(task.parentId)?.status === 'running')
      // (the autonomous work, when the owner chose around the clock)
      || (Boolean(task.autonomy) && Boolean(this.autonomy?.anytime()));
  }

  // "Try again": a failed or stopped task goes back in the queue, now.
  retry(task) {
    if (!task || task.status === 'running') return false;
    Object.assign(task, { status: 'queued', nextRunAt: Date.now(), attempts: 0, error: '', lastOutcome: '' });
    this.store.save();
    this.emit('task', this.store.summary(task));
    return true;
  }

  // ---------- the daily summary to the phone ----------

  // Once a day, at the time set in Settings (or as soon as the server runs
  // after it, the same day).
  maybeSendDaily(now = Date.now()) {
    const { notifyUrl, notifyOn, notifyDailyAt, lastDaily } = this.config.data;
    if (!notifyUrl || !notifyOn?.daily) return;
    const today = new Date(now).toLocaleDateString('sv');
    if (lastDaily === today) return;
    const [h, m] = String(notifyDailyAt || '20:00').split(':').map(Number);
    const d = new Date(now);
    if (d.getHours() * 60 + d.getMinutes() < h * 60 + m) return;
    this.config.data.lastDaily = today; // once, even if the phone can't be reached
    this.config.save();
    this.sendDaily(now).catch((err) => console.warn(`Daily summary failed: ${err.message}`));
  }

  async sendDaily(now = Date.now()) {
    if (!this.config.data.notifyUrl) throw new Error('notify.noUrl');
    await sendNotification(this.config.data.notifyUrl, dailyMessage(this.dailySummary(now)));
  }

  // What the team did today.
  dailySummary(now = Date.now()) {
    const date = new Date(now).toLocaleDateString('sv');
    const d = new Date(now);
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const tasks = [...this.store.tasks.values()].filter((t) => !t.parentId);
    const name = (id) => this.config.agent(id).name || getAgent(id)?.name || id;
    const results = tasks
      .filter((t) => t.result && (t.lastDoneAt || (t.status === 'done' && t.finishedAt)) >= dayStart)
      .sort((a, b) => (b.lastDoneAt || b.finishedAt) - (a.lastDoneAt || a.finishedAt))
      .map((t) => ({ title: t.digest?.title || t.prompt.replace(/\s+/g, ' ').slice(0, 100), name: name(t.agentId) }));
    const sum = earningsSummary(this.store.earnings, now);
    const counts = this.store.daily[date] || { cost: 0, done: 0, failed: 0 };
    return {
      date,
      done: counts.done || 0,
      failed: counts.failed || 0,
      cost: counts.cost || 0,
      results,
      unread: tasks.filter((t) => t.unread).length,
      questions: [...this.store.tasks.values()].filter((t) => t.question && !t.question.answer).length,
      earned: Object.fromEntries(sum.order.map((c) => [c, { today: sum.currencies[c].today, month: sum.currencies[c].month }])),
      goal: goalProgress(this.config.data.incomeGoal, this.store.earnings, now),
      paused: this.store.paused,
    };
  }

  // "Try all again" on the results board: every failed task (one agent's, or
  // everyone's). Parts of a team task are left to their lead.
  retryFailed(agentId = null) {
    const failed = [...this.store.tasks.values()].filter((t) => t.status === 'failed' && !t.parentId && (!agentId || t.agentId === agentId));
    return failed.filter((task) => this.retry(task)).length;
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

  // Waits (up to `ms`) until no agent is mid-run, e.g. before restoring a backup.
  async settle(ms = 10_000) {
    const until = Date.now() + ms;
    while (this.running.size && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  }

  // A temporary AI problem (down, overloaded, no network) and when it was
  // last seen; cleared by the next task that finishes.
  setHealth(error, agentId = null) {
    if (!error && !this.health) return;
    this.health = error ? { error, agentId, at: Date.now() } : null;
    this.emit('health', this.health);
  }

  setLive(agentId, status, activity = '') {
    const live = this.live[agentId];
    live.status = status;
    if (status === 'idle' || status === 'resting') live.place = '';
    if (activity !== undefined) live.activity = String(activity).replace(/\s+/g, ' ').slice(0, 140);
    this.emit('agent', { id: agentId, ...live, stats: this.store.stats[agentId] });
  }

  // opts: { agentId, prompt, repeatMinutes, schedule, startAt, priority, then, from, parentId, team, followUpOf, handoffFrom, chainStep, chainLength }
  addTask(opts) {
    const first = { ...opts };
    // a clock schedule starts at its next time unless a start time was given
    if (first.schedule && !first.startAt) first.startAt = nextRun(first.schedule);
    if (first.then?.length && !first.chainLength) Object.assign(first, { chainStep: 1, chainLength: 1 + first.then.length });
    const task = this.store.createTask(first);
    for (const old of this.store.takePruned()) this.emit('task', { id: old.id, deleted: true, agentId: old.agentId });
    this.emit('task', this.store.summary(task));
    return task;
  }

  // A file an agent may put into a web page (browser_upload): one given with
  // the task (a studio video, a file the user attached) or one in the
  // agent's own files. '' when it may not.
  uploadable(agent, task, raw) {
    const want = String(raw || '').trim().replace(/^["']|["']$/g, '');
    if (!want) return '';
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return '';
      }
    };
    const roots = [agentDir(this.workspaceDir, agent.id), path.join(this.uploadsDir, agent.id), ...this.givenBoxes(task).map((box) => path.join(this.taskFilesDir, box))].map(real).filter(Boolean);
    const given = (task.studio?.files || []).map(real).filter(Boolean);
    const inside = (p) => p && (given.includes(p) || roots.some((r) => p.startsWith(r + path.sep)));
    if (path.isAbsolute(want)) {
      const p = real(want);
      return inside(p) ? p : '';
    }
    for (const r of roots) {
      const p = real(path.join(r, want));
      if (inside(p) && fs.statSync(p).isFile()) return p;
    }
    return '';
  }

  // The boxes of files a task gets: its own, then those of the task it is a
  // part, a follow-up or the next step of (the team project's files reach the
  // teammates Sage hands parts to; "make it shorter" still has the files).
  givenBoxes(task) {
    const out = [];
    const seen = new Set();
    for (let t = task; t && !seen.has(t.id) && seen.size < 8; ) {
      seen.add(t.id);
      if (t.box && t.attached?.length && !out.includes(t.box)) out.push(t.box);
      const up = t.parentId || t.followUpOf || t.handoffFrom;
      t = up ? this.store.tasks.get(up) : null;
    }
    return out;
  }

  // A follow-up ("make it shorter") to a finished task, for the same agent.
  followUp(task, prompt) {
    return this.addTask({ agentId: task.agentId, prompt, followUpOf: task.id, team: task.team, priority: task.priority, brain: task.brain || '', browser: Boolean(task.browser) });
  }

  cancelTask(id) {
    const task = this.store.tasks.get(id);
    if (!task) return null;
    const run = this.running.get(task.agentId);
    if (run?.task === task) run.controller.abort();
    else if (task.status === 'queued') {
      task.status = 'cancelled';
      if (task.training) this.failedTraining(task);
    }
    task.repeatMinutes = 0;
    task.schedule = null;
    task.then = [];
    // the parts a team lead handed out stop too
    for (const child of this.store.tasks.values()) {
      if (child.parentId === id && !FINISHED.includes(child.status)) this.cancelTask(child.id);
    }
    this.store.save();
    this.emit('task', this.store.summary(task));
    return task;
  }

  localSettings() {
    return {
      context: this.config.data.localContext,
      speed: (model) => this.config.speedOf(model), // how the model is loaded on this PC (speed.js)
      load: (model) => this.config.loadSettings(model), // all of it: context, speed profile, num_batch (local.js: runOptions)
      // how many requests at once: the setting, or one when the speed tuning found that two only take turns
      parallel: Math.min(this.config.data.localParallel, this.config.speedOf(this.config.generalBrain().model)?.lanes || this.config.data.localParallel),
      webBoost: Boolean(this.config.data.localWebBoost),
      keepAlive: keepAliveValue(this.config.data.localKeepAlive),
      start: (base) => this.startLocal(base),
    };
  }

  // Web research done for an agent before it starts (local models that can't
  // use tools, or with "search the web before each task" on): a search and
  // the text of the top pages.
  async research(query, { signal, search, library = null }) {
    const found = await webSearch({ query }, { signal, search, offline: library });
    const urls = [...found.matchAll(/^ {3}((?:https?|bunker):\/\/\S+)$/gm)].map((m) => m[1]).slice(0, 2);
    const pages = await Promise.all(urls.map((url) => fetchUrl({ url }, { signal, offline: library }).then((text) => {
      this.own?.readToolPage(text, 'team'); // (our own AI learns from the whole page)
      return text.slice(0, 4000);
    }).catch(() => '')));
    return [found, ...pages.filter(Boolean)].join('\n\n---\n\n').slice(0, 14_000);
  }

  // ---------- the upgrade: agents study their own work ----------

  // The agents with something to learn from: finished results or a memory.
  studyCandidates(agentIds) {
    const tasks = [...this.store.tasks.values()];
    return agentIds.filter((id) => getAgent(id) && (tasks.some((t) => t.agentId === id && t.digest && !t.study) || this.memory.read(id).trim()));
  }

  // Each agent reads its recent results and the user's feedback and writes
  // lessons for its next tasks (they go into its memory).
  startStudy(agentIds) {
    const lang = this.config.data.language === 'tr' ? 'tr' : 'en';
    const created = [];
    for (const id of agentIds) {
      if (!getAgent(id)) continue;
      const tasks = [...this.store.tasks.values()];
      if (tasks.some((t) => t.study && t.agentId === id && (t.status === 'queued' || t.status === 'running'))) continue;
      const recent = tasks.filter((t) => t.agentId === id && t.digest && !t.study).sort((a, b) => (b.lastDoneAt || 0) - (a.lastDoneAt || 0)).slice(0, 12);
      if (!recent.length && !this.memory.read(id).trim()) continue; // nothing to learn from yet
      const list = recent.map((t) => `- "${t.digest.title}"${t.rating > 0 ? ' (the user liked it)' : t.rating < 0 ? " (the user wasn't happy with it)" : ''}${t.feedback ? `: ${t.feedback}` : ''}`).join('\n');
      created.push(this.addTask({ agentId: id, prompt: studyPrompt(lang, list), priority: 'high', study: true }));
    }
    return created;
  }

  // A finished study: its lessons replace the agent's earlier ones.
  learnFrom(task) {
    const lines = task.result.split('\n');
    const start = lines.findIndex((l) => /^\s{0,3}#{1,6}\s.*\b(lessons?|dersler?)\b/i.test(l));
    if (start < 0) return 0;
    const lessons = [];
    for (const line of lines.slice(start + 1)) {
      if (/^\s{0,3}#{1,6}\s/.test(line)) break;
      const item = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+(.+)/)?.[1];
      if (item) lessons.push(item.replace(/\*\*/g, '').trim());
    }
    if (lessons.length) {
      this.memory.setLessons(task.agentId, lessons);
      this.log(task, 'info', `Saved ${lessons.length} lessons to its memory`);
      this.unlock('self_taught');
    }
    return lessons.length;
  }

  // ---------- the Money engine ----------

  // Engine tasks that are still going (recurring ones stay queued between runs).
  engineTasks() {
    return [...this.store.tasks.values()].filter((t) => t.engine && (t.status === 'queued' || t.status === 'running'));
  }

  // A job's prompt: its words in the user's language, and the user's notes for it.
  enginePrompt(job) {
    const s = engineJobSettings(this.config.data.engineJobs, job);
    const text = job.prompt[this.config.data.language] || job.prompt.en;
    return s.notes ? `${text}\n\nThe user's notes for this job: ${s.notes}` : text;
  }

  // One click: every chosen agent starts its sector's jobs on their schedules
  // (the jobs the user switched off stay off). Jobs that are already going
  // aren't added twice.
  startEngine(agentIds = null) {
    const going = new Set(this.engineTasks().map((t) => t.engine));
    const created = [];
    for (const job of ENGINE_JOBS) {
      if ((agentIds && !agentIds.includes(job.agentId)) || going.has(job.id)) continue;
      const s = engineJobSettings(this.config.data.engineJobs, job);
      if (!s.on) continue;
      created.push(this.addTask({
        agentId: job.agentId,
        prompt: this.enginePrompt(job),
        schedule: s.schedule,
        startAt: job.startNow ? Date.now() : 0,
        engine: job.id,
        brain: s.brain,
      }));
    }
    return created;
  }

  // The user changed a job's settings: the jobs that are going follow them
  // (its words and notes, who does it, its schedule; one switched off stops).
  applyEngineSettings() {
    let changed = 0;
    for (const t of this.engineTasks()) {
      const job = engineJob(t.engine);
      if (!job) continue;
      const s = engineJobSettings(this.config.data.engineJobs, job);
      if (!s.on) {
        this.cancelTask(t.id);
        changed++;
        continue;
      }
      const before = JSON.stringify([t.prompt, t.brain, t.schedule]);
      t.prompt = this.enginePrompt(job);
      t.brain = s.brain;
      if (JSON.stringify(t.schedule) !== JSON.stringify(s.schedule)) {
        t.schedule = s.schedule;
        if (t.status === 'queued') t.nextRunAt = nextRun(s.schedule);
      }
      if (JSON.stringify([t.prompt, t.brain, t.schedule]) !== before) {
        changed++;
        this.emit('task', this.store.summary(t));
      }
    }
    if (changed) this.store.save();
    return changed;
  }

  stopEngine() {
    const tasks = this.engineTasks();
    for (const t of tasks) this.cancelTask(t.id);
    return tasks.length;
  }

  // Every waiting engine job runs now instead of at its next time.
  runEngineNow() {
    const tasks = this.engineTasks().filter((t) => t.status === 'queued');
    for (const t of tasks) {
      t.nextRunAt = Date.now();
      this.emit('task', this.store.summary(t));
    }
    this.store.save();
    return tasks.length;
  }

  deleteTask(id) {
    const task = this.store.tasks.get(id);
    if (!task) return false;
    this.cancelTask(id);
    this.store.tasks.delete(id);
    this.drafts.delete(id);
    this.store.save();
    this.emit('task', { id, deleted: true, agentId: task.agentId });
    return true;
  }

  // Deletes finished one-off tasks (of one agent, or everyone's).
  clearFinished(agentId = null) {
    const gone = this.store.finishedTasks(agentId);
    for (const t of gone) this.store.tasks.delete(t.id);
    this.store.save();
    for (const t of gone) this.emit('task', { id: t.id, deleted: true, agentId: t.agentId });
    return gone.length;
  }

  // The user's answer to an agent's question.
  answer(id, text) {
    const task = this.store.tasks.get(id);
    if (!task?.question || task.question.answer) return false;
    const answer = String(text).trim().slice(0, 4000);
    if (!answer) return false;
    task.question.answer = answer;
    task.question.answeredAt = Date.now();
    (task.qa ||= []).push({ q: task.question.text, a: answer, at: Date.now() });
    this.log(task, 'info', `You answered: ${answer.slice(0, 300)}`);
    const resolve = this.answers.get(id);
    if (resolve) resolve(answer);
    else delete task.question; // the run that asked is gone; the next run gets the answer in its prompt
    this.store.save();
    this.emit('task', this.store.summary(task));
    this.unlock('conversation');
    return true;
  }

  // ---------- finished work: new results, checklists, feedback ----------

  // The user opened a result (or marked everything as seen).
  markSeen(ids) {
    const changed = [];
    for (const id of ids) {
      const task = this.store.tasks.get(id);
      if (!task?.unread) continue;
      task.unread = false;
      changed.push(task);
    }
    if (!changed.length) return 0;
    this.store.save();
    for (const task of changed) this.emit('task', this.store.summary(task));
    return changed.length;
  }

  // ⭐ A starred result is kept: never pruned or cleared away.
  star(id, starred) {
    const task = this.store.tasks.get(id);
    if (!task) return null;
    task.starred = Boolean(starred);
    this.store.save();
    this.emit('task', this.store.summary(task));
    return task;
  }

  // Money the user made, from the earnings tracker or an agent's record_earning.
  addEarning(entry) {
    const saved = this.store.addEarning(entry);
    this.emit('earnings', {});
    if (this.store.earnings.length === 1) this.unlock('first_coin');
    this.checkGoal();
    return saved;
  }

  // 🎯 the trophy for reaching the monthly income goal
  checkGoal() {
    if (goalProgress(this.config.data.incomeGoal, this.store.earnings)?.reached) this.unlock('goal_reached');
  }

  // The ticks on a result's "next steps" checklist.
  setChecks(id, checked) {
    const task = this.store.tasks.get(id);
    if (!task) return null;
    const count = task.digest?.steps?.length || 0;
    task.checked = [...new Set((Array.isArray(checked) ? checked : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < count))].sort((a, b) => a - b);
    if (count && task.checked.length === count) this.unlock('go_getter');
    this.store.save();
    this.emit('task', this.store.summary(task));
    return task;
  }

  // 👍 / 👎 on a result, with an optional note. The agent remembers it, so
  // its next tasks follow what the user liked and avoid what they didn't.
  rate(id, rating, note = '') {
    const task = this.store.tasks.get(id);
    if (!task) return null;
    const value = rating > 0 ? 1 : rating < 0 ? -1 : 0;
    const text = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    const changed = value !== (task.rating || 0) || text !== (task.feedback || '');
    task.rating = value;
    task.feedback = text;
    if (changed && value && this.config.abilities(task.agentId).memory) {
      const title = task.digest?.title || task.prompt.slice(0, 80);
      this.memory.add(task.agentId, `The user ${value > 0 ? 'liked' : "wasn't happy with"} your result "${title}"${text ? `: ${text}` : ''}`);
    }
    if (changed && value > 0) {
      this.unlock('crowd_pleaser');
      addXp(this.store, task.agentId, AGENT_SKILLS[task.agentId]?.[0], XP.liked);
    }
    this.store.save();
    this.emit('task', this.store.summary(task));
    return task;
  }

  log(task, kind, text) {
    const entry = this.store.addLog(task, kind, text);
    this.feed.push({ ...entry, taskId: task.id, agentId: task.agentId });
    if (this.feed.length > FEED) this.feed.splice(0, this.feed.length - FEED);
    this.emit('log', { taskId: task.id, agentId: task.agentId, entry });
  }

  // ---------- achievements & notifications ----------

  unlock(id) {
    if (this.store.achievements[id]) return;
    this.store.achievements[id] = Date.now();
    this.store.save();
    this.emit('achievement', { id, at: this.store.achievements[id] });
  }

  notifyUser(event, task) {
    const { notifyUrl, notifyOn } = this.config.data;
    if (!notifyUrl || !notifyOn?.[event] || task.parentId || task.autonomy) return;
    const name = this.config.agent(task.agentId).name || getAgent(task.agentId)?.name || task.agentId;
    sendNotification(notifyUrl, taskMessage(event, task, name)).catch((err) => console.warn(`Notification failed: ${err.message}`));
  }

  // ---------- prompts ----------

  apps(agentId) {
    return this.config.data.agents[agentId]?.apps || [];
  }

  systemPrompt(agent, brain, abilities, library = null) {
    const name = this.config.data.agents[agent.id]?.name || agent.name;
    const lang = LANGUAGE_NAMES[this.config.data.language] || 'English';
    const team = AGENTS.filter((a) => a.id !== agent.id)
      .map((a) => `- ${a.id}: ${this.config.data.agents[a.id]?.name || a.name}, ${a.role}`)
      .join('\n');
    const memory = abilities.memory ? this.memory.read(agent.id).trim() : '';
    const playbook = this.memory.playbook(agent.id);
    const coachNotes = this.coachNotes(brain.model);
    const docs = abilities.library ? this.library.list() : [];
    return [
      `You are ${name}, the ${agent.role} on the user's personal AI team. You live and work in a virtual guild hall with nine teammates.`,
      agent.persona,
      '',
      'How you work:',
      '- Work autonomously until the task is fully done. For a task with several parts, start with a short plan and work through it step by step.',
      abilities.ask
        ? "- If you truly can't do the task well without the user (a decision only they can make, information only they have), ask with ask_user. Otherwise don't ask: make sensible assumptions and state them."
        : "- Do not ask the user questions; make sensible assumptions and state them.",
      abilities.web
        ? library?.only
          ? `- There is no internet now, but this PC has an offline library (${library.titles().join(', ')}): web_search searches it and fetch_url reads its pages (bunker:// addresses). Look facts up there, cite the bunker:// addresses you used, and say when something may be out of date.`
          : `- You have internet access: search the web and open pages to get current, accurate information. Cite the URLs you used.${library ? ' If the internet is down, web_search and fetch_url use the offline library on this PC instead.' : ''}`
        : "- You have no internet access for this task; work from what you know and say when something may be out of date.",
      abilities.files ? '- Save substantial deliverables (reports, drafts, code, plans) with save_note so the user can open them later.' : '',
      abilities.calc ? '- Use calculate for any arithmetic whose result matters.' : '',
      abilities.library ? '- The team library holds knowledge shared by the whole team. Check it when a task may build on it, and save lasting knowledge there with library_write.' : '',
      abilities.team ? '- If part of a big task clearly fits a teammate better, hand it over with delegate_task, then use wait_for_teammates to get their results.' : '',
      abilities.earnings ? '- When the user tells you they were paid (a sale, a paid job), record it with record_earning.' : '',
      abilities.memory ? '- When you learn something about the user that will matter later (preferences, goals, facts), save it with remember. Follow what your memory says the user liked or disliked before.' : '',
      abilities.browser ? `- ${FEATURE_HINTS.browser}` : '',
      abilities.accounts ? `- ${FEATURE_HINTS.accounts}` : '',
      abilities.terminal ? `- ${FEATURE_HINTS.terminal}` : '',
      abilities.localweb ? `- ${FEATURE_HINTS.localweb}` : '',
      this.config.data.anyFeature !== false && !isCloud(brain.provider) ? "- More of Agent HQ's features (the browser, the user's accounts, the terminal, Local Web, documents, pictures, the library, teammates…) are one use_feature call away when the task needs them." : '',
      '- Before your final answer, check your work against the task: is every part done, are the facts and numbers right, and is it ready to use as it is (no placeholders like [Your name] left for the user to fill in unless they must)? Fix what is missing first.',
      '',
      'Your final answer (Markdown) — the user sees it as a result card, so use this shape:',
      '1. A first line "# <title>": a specific title of what you delivered (not "Result" or "Done").',
      '2. Then one short paragraph (1–3 sentences) with the outcome: the most important finding, number or decision.',
      '3. Then the deliverable itself, complete, with headings, lists or tables where they help.',
      '4. When the user has something to do with it, a section "## ✅ Next steps" with a short numbered list of concrete actions (where, how, roughly how long).',
      abilities.web ? '5. A short "## Sources" list with the URLs you used, when you used any.' : '',
      `- Write your answer in ${lang} (headings included).`,
      '',
      ...(abilities.team ? ['Your teammates:', team] : []),
      playbook.length ? `\nYour playbook (rules you distilled from your own best work; follow them in every task):\n${playbook.map((r) => `- ${r}`).join('\n')}` : '',
      coachNotes.length ? `\nNotes from the team's coach, who checks the team's work (follow them in every task):\n${coachNotes.map((r) => `- ${r}`).join('\n')}` : '',
      memory ? `\nYour memory (notes from earlier work, kept by you and the user; lines with "Lesson:" are rules you wrote for yourself from your past work, so follow them):\n${memory}` : '',
      docs.length ? `\nDocuments in the team library: ${docs.slice(0, 40).map((d) => d.name).join(', ')}${docs.length > 40 ? ` and ${docs.length - 40} more` : ''}` : '',
      abilities.publish && this.config.data.publishUrl ? '\nThe user connected a publishing automation: use publish to post finished content to their channels when a task calls for publishing or posting.' : '',
      abilities.apps && this.apps(agent.id).length ? `\nThe user gave you their own apps to use with run_app: ${this.apps(agent.id).map((a) => a.name).join(', ')}. Use them whenever a task calls for what they do.` : '',
      brain.instructions ? `\nExtra instructions from the user:\n${brain.instructions}` : '',
      businessText(this.config.data.business) ? `\n${businessText(this.config.data.business)}` : '',
    ].filter((line) => line !== '').join('\n');
  }

  nameOf(agentId) {
    return this.config.agent(agentId).name || getAgent(agentId)?.name || agentId;
  }

  // Sub-tasks this task handed out since it last finished successfully, so a
  // run that was interrupted (restart, retry) collects them instead of
  // handing the same work out again.
  openChildren(task) {
    return [...this.store.tasks.values()].filter((t) => t.parentId === task.id && t.status !== 'cancelled' && t.createdAt > (task.lastDoneAt || 0));
  }

  taskPrompt(task) {
    const from = task.from !== 'you' ? `your teammate ${this.nameOf(task.from)}` : task.autonomy ? 'the autonomous work (no one waits for you)' : 'the user';
    const now = new Date().toString();
    let prompt = `Task from ${from} (assigned ${now}):\n\n${task.prompt}`;
    const earlier = task.followUpOf && this.store.tasks.get(task.followUpOf);
    if (earlier) {
      const files = earlier.files?.length ? `\n\nFiles you saved for it (read them with read_note when you need them): ${earlier.files.join(', ')}` : '';
      prompt = `This is a follow-up to an earlier task of yours.\n\nEarlier task:\n${earlier.prompt}\n\nYour earlier answer:\n${earlier.result.slice(0, 12000)}${files}\n\nThe user now asks (${now}):\n${task.prompt}`;
    }
    const previous = task.handoffFrom && this.store.tasks.get(task.handoffFrom);
    if (previous) {
      prompt = `This is step ${task.chainStep} of ${task.chainLength} in a hand-off chain the user set up. Your teammate ${this.nameOf(previous.agentId)} finished the step before yours.\n\nTheir step:\n${previous.prompt}\n\nTheir result:\n${previous.result.slice(0, 15000)}\n\nYour step (${now}):\n${task.prompt}`;
    }
    if (task.training) prompt += `\n\n${this.trainingPrompt(task)}`;
    if (task.research?.role === 'part') prompt += `\n\n${partBrief(task.research.question, task.research.angle, task.research.n, task.research.of)}`;
    if (task.research?.role === 'report') {
      const parts = [...this.store.tasks.values()]
        .filter((t) => t.parentId === task.id && t.research?.role === 'part')
        .sort((a, b) => (a.research.n || 0) - (b.research.n || 0))
        .map((t) => ({ ...t, name: this.nameOf(t.agentId) }));
      prompt += `\n\n${reportBrief(task.research.question, task.research.depth, parts)}`;
    }
    const job = task.engine && engineJob(task.engine);
    if (job) {
      prompt += `\n\n${engineRules(job, { tools: true, web: this.config.abilities(task.agentId).web })}`;
      // what really made money so far: the whole picture for the money keeper
      // and the lead, each sector's own numbers for the others
      // (and everyone sees the monthly goal, if the user set one)
      const { earnings } = this.store;
      const goal = this.config.data.incomeGoal;
      const earned = ['ledger', 'sage'].includes(task.agentId) ? earningsText(earnings, { goal })
        : EARNING_SOURCES.includes(task.agentId) ? earningsText(earnings, { sector: task.agentId, goal })
          : goalText(goal, earnings);
      if (earned) prompt += `\n\n${earned}`;
    }
    if (task.team) {
      prompt += '\n\nThis is a TEAM PROJECT and you lead it. Plan the work, hand the right parts to the right teammates with delegate_task (they work in parallel), call wait_for_teammates to collect their results, then combine everything into one polished final deliverable and save it with save_note.';
    }
    const children = task.research ? [] : this.openChildren(task);
    if (children.length) {
      prompt += `\n\nYou already handed out these parts earlier in this task (they keep running, don't hand them out again):\n${children.map((c) => `- ${this.nameOf(c.agentId)} (task ${c.id}, ${c.status}): ${c.prompt.slice(0, 200)}`).join('\n')}\nCall wait_for_teammates to collect their results.`;
    }
    if (task.qa?.length) {
      prompt += `\n\nEarlier in this task you asked the user, and they answered:\n${task.qa.map((x) => `Q: ${x.q}\nA: ${x.a}`).join('\n\n')}`;
    }
    if (isRecurring(task) && task.result) {
      const earlierTitles = (task.history || []).slice(0, 8).map((h) => h.digest?.title).filter(Boolean);
      prompt += `\n\nThis is a recurring task (run ${task.runs}). Your previous result was:\n${task.result.slice(0, 3000)}`;
      if (task.files?.length) prompt += `\n\nFiles you saved last time: ${task.files.join(', ')}`;
      if (earlierTitles.length) prompt += `\n\nTitles of your results before that:\n${earlierTitles.map((x) => `- ${x}`).join('\n')}`;
      prompt += '\n\nFocus on what is new or changed since then, and don\'t repeat the same ideas, products or topics: bring something fresh each time.';
    }
    if (task.rating < 0 && task.feedback) {
      prompt += `\n\nThe user's feedback on your last result: ${task.feedback}`;
    }
    // the autonomous work: the goal, the owner's brief, the permissions, the ventures and lessons
    if (task.autonomy && this.autonomy) prompt += `\n\n${this.autonomy.promptFor(task)}`;
    return prompt;
  }

  // ---------- the AI debugger ----------

  // The team's general AI reads a task's prompt, activity log, error and
  // result, and explains what went wrong and how to fix it. Its report is
  // kept on the task (task.debug).
  async debugTask(task) {
    if (this.debugging.has(task.id)) throw new Error('debug.busy');
    // Brain 1 debugs when it's connected (it doesn't need the local AI); else the local AI
    const viaCoach = Boolean(this.coach?.can('debug'));
    const brain = this.config.generalBrain();
    if (!viaCoach && this.improving?.kind === 'speed') throw new Error('debug.tuning');
    if (!viaCoach && !brain.ready) throw new Error('debug.noAi');
    this.debugging.add(task.id);
    const agent = getAgent(task.agentId);
    const own = this.config.data.agents[agent.id] || {};
    const agentBrain = this.config.resolveBrain(agent.id);
    const abilities = this.config.abilities(agent.id);
    const lang = LANGUAGE_NAMES[this.config.data.language] || 'English';
    const earlier = task.followUpOf && this.store.tasks.get(task.followUpOf);
    const children = [...this.store.tasks.values()].filter((t) => t.parentId === task.id);
    const report = [
      `# Task ${task.id}`,
      `Agent: ${own.name || agent.name} (${agent.id}, ${agent.role})${own.paused ? ' - resting (paused by the user)' : ''}`,
      `Agent's AI: the model ${agentBrain.model || '(none chosen)'} on the local AI at ${agentBrain.baseUrl}${agentBrain.effort === 'low' ? ', thinking switched off' : ''}${agentBrain.problem ? `, NOT READY: ${agentBrain.problem}` : ''}`,
      this.host ? `The local AI right now: ${this.host.state.phase}${this.host.state.error ? ` (${this.host.state.error.slice(0, 200)})` : ''}; models downloaded: ${this.host.state.models.join(', ') || 'none'}` : '',
      `Abilities switched off: ${Object.entries(abilities).filter(([, on]) => !on).map(([k]) => k).join(', ') || 'none'}`,
      own.instructions ? `Agent's extra instructions from the user:\n${own.instructions}` : '',
      this.apps(agent.id).length ? `Apps the agent may run with run_app:\n${this.apps(agent.id).map((a) => `- ${a.name}: ${a.path} (time limit ${a.timeoutMinutes} min)${a.description ? ` — ${a.description}` : ''}`).join('\n')}` : 'Apps: none',
      `Status: ${task.status}${task.lastOutcome ? ` (last outcome: ${task.lastOutcome})` : ''}, priority ${task.priority}, runs: ${task.runs}, retry attempts: ${task.attempts || 0}${task.repeatMinutes ? `, repeats every ${task.repeatMinutes} min` : ''}${task.schedule ? `, schedule ${JSON.stringify(task.schedule)}` : ''}${task.team ? ', team project' : ''}${task.parentId ? `, delegated by ${task.from}` : ''}${task.chainLength ? `, hand-off chain step ${task.chainStep}/${task.chainLength}` : ''}`,
      task.error ? `Error code shown to the user: ${task.error}` : '',
      `Text the model reads at once: ${this.config.data.localContext} tokens; all work paused by the user: ${this.store.paused}`,
      '',
      '## Task prompt',
      task.prompt,
      earlier ? `\n## This is a follow-up to\n${earlier.prompt.slice(0, 2000)}` : '',
      children.length ? `\n## Sub-tasks it delegated\n${children.map((c) => `- ${c.agentId}: ${c.status}${c.error ? ` (${c.error})` : ''} — ${c.prompt.slice(0, 200)}`).join('\n')}` : '',
      task.qa?.length ? `\n## Questions it asked the user\n${task.qa.map((x) => `Q: ${x.q}\nA: ${x.a}`).join('\n')}` : '',
      '',
      '## Activity log (oldest first)',
      task.log.slice(-150).map((e) => `${new Date(e.t).toISOString().slice(11, 19)} [${e.kind}] ${e.text}`).join('\n') || '(empty)',
      '',
      '## Result',
      task.result ? task.result.slice(0, 15000) : '(no result)',
    ].filter((line) => line !== '').join('\n');
    const controller = new AbortController();
    // a model on a slow PC needs its time
    const timer = setTimeout(() => controller.abort(), 20 * 60_000);
    const ctx = {
      brain,
      effort: brain.effort,
      local: this.localSettings(),
      signal: controller.signal,
      maxSteps: 4,
      tools: [],
      webTools: false,
      attachments: [],
      system: [
        "You are the AI debugger of Agent HQ, an app where ten AI agents work on the user's tasks with an AI model that runs on the user's own PC (Ollama, or another local AI app). Agents use web search, save notes, keep a team library, ask the user questions, delegate to teammates, remember things, calculate, watch pages for changes and run the user's own apps (.bat/.cmd/.exe/.ps1) with run_app. The user can switch abilities off per agent, send an agent to rest, choose the model in the Local AI page (which also has a doctor that checks the local AI), and set how much text a model reads at once.",
        'You get one task: its prompt, settings, activity log, error and result. Work out what went wrong (or what could be better if it succeeded) and how the user can fix it.',
        'Error codes: err.localDown = the local AI was not running (Agent HQ starts it again and retries); err.localModel = the model is not downloaded; err.localMemory = the model does not fit in the memory of the PC (a smaller model, or less text read at once, fixes it); err.localSlow = no answer in time (a smaller model or a shorter task helps); err.overloaded = the process of the model stopped, retried automatically; err.tooLarge = the task and its files were too much text for the model; err.steps = the agent used up its steps (Settings > max steps); err.empty = the model returned nothing (small models do this with long or unclear tasks); err.request = the local AI rejected the request. For apps: a non-zero exit code, a time limit stop, arguments refused for unsafe characters, or a missing file.',
        `Write in ${lang}, in Markdown, short and concrete, with these sections: **What happened**, **Why**, **How to fix it** (numbered steps the user can do in the app, or changes to their .bat file or task text). If the task succeeded and nothing went wrong, say so in one sentence and give at most two tips.`,
        'If a reworded task would work better, end with the improved task text inside <retry>…</retry> (in the language the user wrote the task in). Do not invent log lines.',
      ].join('\n\n'),
      prompt: report,
      log: () => {},
      setStatus: () => {},
      callTool: async () => ({ content: 'No tools are available.', is_error: true }),
      addUsage: (model, usage) => this.store.addUsage({ model, input: usage.input_tokens || 0, output: usage.output_tokens || 0, ms: usage.ms || 0, evalMs: usage.evalMs || 0 }),
    };
    try {
      let text = '';
      let model = brain.model;
      let by = 'local';
      if (viaCoach) {
        try {
          const out = await this.coach.ask({ job: 'debug', system: ctx.system, prompt: report, effort: 'medium', signal: controller.signal });
          text = out.text;
          model = out.model;
          by = this.coach.settings.provider;
        } catch (err) {
          // the local AI looks instead, when it can
          if (controller.signal.aborted || !brain.ready || this.improving?.kind === 'speed') throw err;
        }
      }
      if (!text) text = await runTask(ctx);
      const retry = text.match(/<retry>([\s\S]*?)<\/retry>/)?.[1]?.trim() || '';
      task.debug = { text: text.replace(/<retry>[\s\S]*?<\/retry>/, '').trim(), retry, at: Date.now(), model, by };
      this.store.save();
      if (this.store.tasks.has(task.id)) this.emit('task', this.store.summary(task));
      this.unlock('debugger');
      return task.debug;
    } catch (err) {
      if (controller.signal.aborted) throw new Error('debug.timeout');
      if (err instanceof CoachError) throw err;
      throw explainError(err);
    } finally {
      clearTimeout(timer);
      this.debugging.delete(task.id);
    }
  }

  // ---------- running a task ----------

  // ask_user: shows the question to the user and waits for the answer.
  askUser(agent, task, controller, question, options) {
    task.question = { text: question, options, askedAt: Date.now() };
    this.log(task, 'info', `Asked you: ${question}`);
    this.store.save();
    this.emit('task', this.store.summary(task));
    this.setLive(agent.id, 'asking', question);
    this.notifyUser('question', task);
    const hours = Number(this.config.data.askTimeoutHours) || 24;
    return new Promise((resolve, reject) => {
      const done = (value) => {
        clearTimeout(timer);
        this.answers.delete(task.id);
        controller.signal.removeEventListener('abort', onAbort);
        if (value === null) {
          this.log(task, 'info', `No answer after ${hours} hours; carrying on`);
          delete task.question;
          this.emit('task', this.store.summary(task));
        } else delete task.question;
        this.setLive(agent.id, 'thinking', '');
        resolve(value);
      };
      const timer = setTimeout(() => done(null), hours * 3600_000);
      const onAbort = () => {
        clearTimeout(timer);
        this.answers.delete(task.id);
        reject(new Error('aborted'));
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });
      this.answers.set(task.id, done);
    });
  }

  async run(agent, task) {
    const controller = new AbortController();
    this.running.set(agent.id, { task, controller });
    // a rescue (the local AI couldn't do it): this one run goes to Claude or Gemini
    const rescue = task.rescueBrain || '';
    delete task.rescueBrain;
    let brain = this.brainFor(agent.id, rescue ? { ...task, brain: rescue } : task);
    // Gemini without a chosen model: the account's newest flash model (the local AI if the service can't say)
    if (brain.provider === 'gemini' && !brain.model) {
      try {
        brain = { ...brain, model: await this.geminiModelFor(brain) };
      } catch (err) {
        brain = { ...this.config.resolveBrain(agent.id), fellBack: err.key === 'coach.badKey' ? 'gemini.badKey' : 'gemini.noModel' };
      }
      if (!brain.model) brain = { ...this.config.resolveBrain(agent.id), fellBack: 'gemini.noModel' };
    }
    // the autonomous team works only on Claude or Gemini (autonomy.js): when
    // neither can take it now (no model for the key…), it waits, never going
    // to the local AI by itself
    if (task.autonomy && !isCloud(brain.provider)) {
      this.running.delete(agent.id);
      task.nextRunAt = Date.now() + 30 * 60_000;
      this.log(task, 'info', `Waits 30 min: the autonomous work runs only on Claude or Gemini, and it can't now (${brain.fellBack || 'no online AI'})`);
      this.store.save();
      this.emit('task', this.store.summary(task));
      return;
    }
    const claude = isCloud(brain.provider); // (Claude or Gemini: an online brain)
    const cloudName = brain.provider === 'gemini' ? 'Gemini' : 'Claude';
    const library = this.libraryFor();
    const abilities = this.abilitiesFor(agent.id, library);
    // the tools this task is offered (Claude and Gemini handle many tools well: all they may use)
    const focus = claude ? Object.fromEntries(Object.entries(abilities).map(([k, v]) => [k, v && this.featureOk(k, agent.id, task)])) : this.focusFor(task, agent, abilities);
    task.status = 'running';
    task.startedAt = Date.now();
    task.error = '';
    task.runs += 1;
    const saved = new Set(); // files the agent saves in this run
    Object.assign(this.live[agent.id], { taskId: task.id, step: 0, maxSteps: task.maxSteps || this.config.data.maxSteps, tps: 0, model: brain.model, local: !claude });
    task.perf = { steps: 0, input: 0, output: 0, ms: 0, tps: 0, model: brain.model, local: !claude, ...(claude ? { [brain.provider]: true } : {}) };
    if (brain.fellBack) {
      const [who, why] = brain.fellBack.split('.');
      const name = who === 'gemini' ? 'Gemini' : 'Claude';
      this.log(task, 'info', `${name} can't do it now (${{ noKey: `there's no ${name} key in Brain 1's settings`, offline: 'Offline mode is on', limit: `today's ${name} limit is used up`, badKey: `the ${name} key doesn't work`, noModel: `no ${name} model could be found for the key` }[why] || brain.fellBack}), so the local AI does it`);
    }
    if (claude) this.workToday(brain.provider).tasks += 1;
    this.log(task, 'info', `Run #${task.runs} started with ${brain.model}${claude ? ` (${cloudName})` : ' on this PC'}${task.team ? ' (team project)' : ''}${task.chainLength ? ` (step ${task.chainStep} of ${task.chainLength})` : ''}`);
    this.emit('task', this.store.summary(task));
    this.setLive(agent.id, 'thinking', task.prompt);
    // the files given with this task (and with the tasks it grew out of), then the agent's own
    const given = this.givenBoxes(task).map((box) => ({ dir: this.taskFilesDir, box }));
    const attachments = abilities.files || given.length ? await loadAttachments(this.uploadsDir, agent.id, { given, own: abilities.files }).catch(() => []) : [];
    if (attachments.length) {
      const names = [...new Set(attachments.map((f) => f.name.split('/')[0]))];
      this.log(task, 'info', `Reading attached files: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`);
    }

    // our own AI's say on the task, where it has earned one (quick: no plan first)
    const hint = (await this.own?.before(task, { files: attachments.length, web: abilities.web }).catch(() => null)) || {};
    let lastDraft = 0;
    let lastProgress = 0;
    const auto = task.autonomy ? this.autonomy || null : null;
    const ctx = {
      agent,
      task,
      brain,
      quick: Boolean(hint.quick),
      onFirst: (info) => {
        Object.assign((task.perf ||= {}), { thinkMs: info.thinkMs || 0, planSkipped: Boolean(info.skippedPlan) });
        this.own?.first(task, info);
      },
      abilities,
      agentName: this.nameOf(agent.id),
      dataDir: this.dataDir,
      workspaceDir: this.workspaceDir,
      watchDir: this.watchDir,
      library: this.library,
      documents: this.documents,
      images: this.images?.ready ? this.images : null,
      apps: this.apps(agent.id),
      signal: controller.signal,
      maxSteps: task.maxSteps || this.config.data.maxSteps,
      effort: brain.effort,
      thinkHelps: growthOf(this.store).tuning[brain.model]?.thinking?.helps || '',
      local: this.localSettings(),
      temperature: this.tuned(brain.model),
      attachments,
      webTools: abilities.web,
      askTimeoutHours: Number(this.config.data.askTimeoutHours) || 24,
      system: this.systemPrompt(agent, brain, focus, library),
      // the bunker's offline library for web_search and fetch_url (ctx.library is the team library)
      offline: library,
      taskText: task.prompt,
      prompt: this.taskPrompt(task),
      tools: this.taskTools(agent, task, focus, abilities, brain),
      focus,
      // the user's Chrome: this task's own tab; accounts; Local Web; the terminal
      // (the autonomous team's tasks: their permissions decide, never the usual
      // browser setting: 'act' sends every click that sends, posts or buys
      // through approve, where autonomy.js answers; else the tab only reads)
      chrome: this.browser ? this.browser.session(`task:${task.id}`, { label: `${agent.emoji || '🤖'} ${this.nameOf(agent.id)}: ${String(task.prompt).slice(0, 40)}`, approve: (q, info) => this.approve(agent, task, controller, q, info), policy: auto ? (auto.data.perms.browser === 'act' ? 'ask' : 'read') : null }) : null,
      accounts: this.accounts,
      // the studio (studio.js): its tools on its own tasks; the files a page may get (browser_upload)
      studio: task.studio ? this.studio : null,
      autonomy: auto,
      uploadable: (file) => this.uploadable(agent, task, file),
      localWeb: this.localWeb,
      policy: auto ? 'ask' : this.browser?.settings.policy || 'ask',
      approve: (q, info) => this.approve(agent, task, controller, q, info),
      runCommand: this.terminal ? (input) => this.teamCommand(agent, task, controller, input) : null,
      // Claude's or Gemini's steps of the day (its limit), counted as they go
      cloudLeft: () => Math.max(0, this.config.workSettings(brain.provider).perDay - this.workToday(brain.provider).steps),
      onCloudStep: ({ input, output }) => {
        const d = this.workToday(brain.provider);
        d.steps += 1;
        d.input += input;
        d.output += output;
      },
      // use_feature: another feature's tools from the next step on
      useFeature: (raw) => {
        const f = String(raw || '').trim().toLowerCase().replace(/[\s_-]+/g, '').replace(/^localweb$/, 'localweb');
        const name = Object.keys(FEATURES).find((k) => k === f || k.replace(/[\s_-]+/g, '') === f);
        if (!name) return `There is no feature "${raw}". Features: ${Object.keys(FEATURES).join(', ')}.`;
        if (abilities[name] === false) return `The user switched the "${name}" ability off for you, so it can't be used. Do the task without it, or tell the user why you need it.`;
        if (!this.featureOk(name, agent.id, task)) return { browser: "There's no Chrome (or Edge, Brave, Chromium) on this PC yet: tell the user to connect one on the Accounts page.", localweb: 'Nothing is downloaded for Local Web on this PC.', documents: "The user hasn't chosen a documents folder.", images: "There's no image AI on this PC yet.", publish: "Publishing isn't connected.", apps: "The user hasn't given you any apps.", team: 'Delegated tasks can\'t hand work on.' }[name] || `${name} isn't available here.`;
        const add = toolsFor({ delegated: Boolean(task.parentId), apps: this.apps(agent.id), only: name, publishing: Boolean(this.config.data.publishUrl) }).filter((t) => !ctx.tools.some((x) => x.name === t.name));
        focus[name] = true;
        if (!add.length) return `${name} is on already: use its tools.`;
        ctx.tools.splice(ctx.tools.findIndex((t) => t.name === 'use_feature') >>> 0, 0, ...add);
        this.log(task, 'info', `Turned on ${name} for this task`);
        return `Turned on ${name}. Its tools are yours now: ${add.map((t) => t.name).join(', ')}.${FEATURE_HINTS[name] ? ` ${FEATURE_HINTS[name]}` : ''}`;
      },
      // the user's connections (Connections step of the setup)
      search: { provider: this.config.data.searchProvider, key: this.config.data.searchProvider === 'brave' ? this.config.data.braveApiKey : this.config.data.tavilyApiKey },
      publishing: this.config.data.publishUrl ? { url: this.config.data.publishUrl, mode: this.config.data.publishMode } : null,
      workFolder: this.config.data.workFolder,
      // web research before starting, for local models (providers.js decides when)
      research: task.study ? null : (query) => this.research(query, { signal: controller.signal, search: ctx.search, library }),
      delegated: this.openChildren(task).map((c) => c.id),
      log: (kind, text) => this.log(task, kind, text),
      setStatus: (status, activity) => this.setLive(agent.id, status, activity ?? this.live[agent.id].activity),
      // (⚡ Power: the PC this step runs on, '' for this one; shown on the agent's card)
      onPlace: (pc) => {
        if (this.live[agent.id].place === pc) return;
        this.live[agent.id].place = pc;
        this.setLive(agent.id, this.live[agent.id].status, this.live[agent.id].activity);
      },
      onDraft: (text) => {
        this.drafts.set(task.id, text);
        const now = Date.now();
        if (now - lastDraft < DRAFT_EVERY_MS) return;
        lastDraft = now;
        if (this.live[agent.id].status !== 'writing') this.setLive(agent.id, 'writing', task.prompt);
        this.emit('draft', { taskId: task.id, agentId: agent.id, text: text.slice(-20000) });
      },
      onProgress: (note) => {
        const now = Date.now();
        if (!note.trim() || now - lastProgress < PROGRESS_EVERY_MS) return;
        lastProgress = now;
        this.setLive(agent.id, this.live[agent.id].status, note);
      },
      addUsage: (model, usage) => {
        const input = usage.input_tokens || 0;
        this.store.bumpStat(agent.id, 'inputTokens', input);
        this.store.bumpStat(agent.id, 'outputTokens', usage.output_tokens || 0);
        this.store.addUsage({ model, input, output: usage.output_tokens || 0, ms: usage.ms || 0, evalMs: usage.evalMs || 0 });
        const perf = (task.perf ||= { steps: 0, input: 0, output: 0, ms: 0, tps: 0 });
        perf.input += input;
        perf.output += usage.output_tokens || 0;
        perf.ms += usage.ms || 0;
      },
      // each answer of the model: the step it's on and how fast it writes
      onStep: ({ step, max, tps }) => {
        const perf = (task.perf ||= { steps: 0, input: 0, output: 0, ms: 0, tps: 0 });
        perf.steps = step;
        if (tps) perf.tps = tps;
        // the model's real speed, alone on the PC (the speed tuning looks at it)
        if (tps && this.running.size === 1) this.recentSpeed[brain.model] = [...(this.recentSpeed[brain.model] || []), { tps, at: Date.now() }].slice(-12);
        Object.assign(this.live[agent.id], { step, maxSteps: max, ...(tps ? { tps } : {}) });
        this.setLive(agent.id, this.live[agent.id].status, this.live[agent.id].activity);
      },
      // (the parts of a task given to Claude, or for the browser, are done the same way)
      delegate: (targetId, prompt) => this.addTask({ agentId: targetId, prompt, from: agent.id, parentId: task.id, priority: 'high', brain: task.brain || '', browser: Boolean(task.browser) }),
      teammateProblem: (id) => this.agentProblem(id),
      getTask: (id) => this.store.tasks.get(id),
      remember: (note) => this.memory.add(agent.id, note),
      recordEarning: (entry) => this.addEarning(entry),
      askUser: (question, options) => this.askUser(agent, task, controller, question, options),
      onNotesChanged: () => this.emit('notes', { agentId: agent.id }),
      onFileSaved: (name) => saved.add(name),
      onLibraryChanged: () => {
        this.emit('library', {});
        if (this.library.list().length >= 5) this.unlock('librarian');
      },
      onPageChanged: () => this.unlock('watchman'),
      onAppRun: () => this.unlock('tinkerer'),
      callTool: async (name, input) => {
        const detail = input?.app || input?.query || input?.url || input?.filename || (name === 'generate_image' ? input?.prompt : '') || input?.name || input?.agent_id || input?.note || input?.question || input?.expression || input?.document || '';
        // (the offline library: 📚 on the map, and an article's name rather than its bunker:// address)
        const fromLibrary = ['web_search', 'fetch_url'].includes(name) && ctx.offline && (ctx.offline.only || ctx.offline.downNow() || /^bunker:\/\//i.test(String(input?.url || '')));
        this.setLive(agent.id, fromLibrary ? 'studying' : toolStatus(name), fromLibrary && input?.url ? libraryArticle(input.url) : detail);
        this.log(task, 'tool', `${name}: ${String(detail).slice(0, 300)}`);
        const out = await runTool(name, input, ctx);
        if (out.is_error) this.log(task, 'error', out.content);
        // a page the agent read: our own AI learns from it too (own/index.js)
        else if (name === 'fetch_url') this.own?.readToolPage(out.content, 'team');
        return out;
      },
    };

    let retryIn = 0;
    try {
      // Brain 2 (the local AI) does the work; Brain 1 checks it before the user sees it
      const checked = await this.checkWork(task, agent, ctx, await runTask(ctx));
      const result = checked.text;
      this.archiveResult(task);
      delete task.check;
      task.result = result || '(no answer)';
      task.digest = digest(task.result, task.prompt);
      task.files = [...saved];
      task.checked = [];
      task.rating = 0;
      task.feedback = '';
      // a new result to look at, unless it's a part for a teammate or the
      // middle step of a hand-off chain (their final result is what counts)
      // (a training is the agent's own: it shows on the Training page instead)
      task.unread = !task.parentId && !task.then?.length && !task.training && !task.autonomy;
      task.status = 'done';
      task.lastOutcome = 'done';
      task.lastDoneAt = Date.now();
      task.attempts = 0;
      this.setHealth(null);
      if (checked.check) this.recordCheck(task, checked.check, { model: brain.model, first: checked.first });
      this.log(task, 'result', 'Finished');
      this.store.bumpStat(agent.id, 'done');
      this.store.countOutcome('done');
      if (task.study) this.learnFrom(task);
      else if (task.training) this.finishTraining(task);
      else {
        if (task.research?.role === 'report') this.saveReport(task);
        if (abilities.memory) this.memory.addTask(agent.id, task);
        addXp(this.store, agent.id, AGENT_SKILLS[agent.id]?.[0], XP.done);
      }
      // the last step of a mission
      if (task.mission && !task.then?.length) this.unlock('mission_complete');
      this.setLive(agent.id, 'done', task.prompt);
      this.handOff(task);
      for (const id of onTaskDone(task, this.store)) this.unlock(id);
      this.notifyUser('done', task);
    } catch (err) {
      if (controller.signal.aborted) {
        task.status = task.requeue ? 'queued' : 'cancelled';
        task.lastOutcome = task.requeue ? 'paused' : 'cancelled';
        this.log(task, 'info', task.requeue ? 'Paused' : 'Cancelled by you');
        if (task.training && !task.requeue) this.failedTraining(task);
      } else {
        const e = explainError(err);
        task.error = e.key;
        if (e.detail) this.log(task, 'error', e.detail);
        task.attempts = (task.attempts || 0) + 1;
        // the AI service or the local AI isn't answering: the user should know why nothing happens
        if (e.transient) this.setHealth(e.key, agent.id);
        // the local AI went away under a task: the host looks at once (and starts it again)
        if (e.key === 'err.localDown' && this.host) this.host.watch().catch(() => {});
        if (e.transient && task.attempts <= RETRY_MINUTES.length) {
          retryIn = RETRY_MINUTES[task.attempts - 1];
          // (a rescue that hit a busy moment stays with its rescuer)
          if (rescue) task.rescueBrain = rescue;
          task.status = 'queued';
          task.lastOutcome = 'retrying';
          task.nextRunAt = Date.now() + retryIn * 60_000;
          this.log(task, 'info', `Will try again in ${retryIn} min (attempt ${task.attempts + 1} of ${RETRY_MINUTES.length + 1})`);
          this.setLive(agent.id, 'idle', '');
        } else if (!rescue && this.rescuer(task, brain)) {
          // the local AI couldn't do it: Claude (or Gemini) does it now, once
          const by = this.rescuer(task, brain);
          task.rescueBrain = by;
          task.rescues = (task.rescues || 0) + 1;
          task.status = 'queued';
          task.lastOutcome = 'retrying';
          task.attempts = 0;
          task.nextRunAt = Date.now();
          retryIn = 1;
          this.log(task, 'info', `The local AI couldn't do it (${e.key}), so ${by === 'gemini' ? 'Gemini' : 'Claude'} takes it over now`);
          this.setLive(agent.id, 'idle', '');
        } else {
          task.status = 'failed';
          task.lastOutcome = 'failed';
          task.attempts = 0;
          task.unread = !task.parentId && !task.training && !task.autonomy;
          if (task.training) this.failedTraining(task);
          this.store.bumpStat(agent.id, 'failed');
          this.store.countOutcome('failed');
          this.setLive(agent.id, 'error', e.key);
          this.notifyUser('failed', task);
        }
      }
    } finally {
      // what our own AI learns from the task (done, failed or cancelled; not one that runs again)
      this.own?.after(task, task.lastOutcome);
      const keepSchedule = task.requeue || retryIn;
      delete task.requeue;
      delete task.question;
      this.answers.delete(task.id);
      this.drafts.delete(task.id);
      task.finishedAt = Date.now();
      if (isRecurring(task) && task.status !== 'cancelled' && !keepSchedule) {
        task.status = 'queued';
        task.nextRunAt = nextOccurrence(task);
      }
      this.running.delete(agent.id);
      this.idleSince[agent.id] = Date.now();
      // its browser tab closes (unless the user keeps them to look at)
      if (this.browser && !this.browser.settings.keepTabs) this.browser.release(`task:${task.id}`).catch(() => {});
      Object.assign(this.live[agent.id], { taskId: null, step: 0, maxSteps: 0, tps: 0 });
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

  // A new run replaces the result: the one before goes into the task's
  // history, so yesterday's article or last week's plan isn't lost.
  archiveResult(task) {
    if (!task.result || !task.lastDoneAt) return;
    (task.history ||= []).unshift({
      at: task.lastDoneAt,
      result: task.result.slice(0, HISTORY_CHARS),
      digest: task.digest || digest(task.result, task.prompt),
      files: task.files || [],
      rating: task.rating || 0,
    });
    task.history.length = Math.min(task.history.length, HISTORY);
  }

  // Hand-off chains: the next step goes to the next agent with this result.
  handOff(task) {
    if (!task.then?.length) return;
    const [next, ...rest] = task.then;
    if (!getAgent(next.agentId)) return;
    const created = this.addTask({
      agentId: next.agentId,
      prompt: next.prompt,
      from: task.agentId,
      handoffFrom: task.id,
      then: rest,
      priority: task.priority,
      chainStep: (task.chainStep || 1) + 1,
      chainLength: task.chainLength || 1 + task.then.length,
      mission: task.mission ? { ...task.mission, step: (task.mission.step || 1) + 1 } : null,
      brain: task.brain || '',
      browser: Boolean(task.browser),
    });
    task.handedTo = created.id;
    this.log(task, 'info', `Handed the result to ${this.nameOf(next.agentId)} (task ${created.id})`);
  }
}

// The live feed after a restart: the newest log lines of all tasks.
function feedFrom(store) {
  const out = [];
  for (const t of store.tasks.values()) for (const e of t.log.slice(-30)) out.push({ ...e, taskId: t.id, agentId: t.agentId });
  return out.sort((a, b) => a.t - b.t).slice(-FEED);
}

// The task an agent gets when it upgrades itself.
function studyPrompt(lang, recent) {
  if (lang === 'tr') {
    return [
      'Kendini geliştir: kendi geçmiş işlerini ve kullanıcının geri bildirimlerini incele ve sonraki görevlerini daha iyi yapmanı sağlayacak dersler yaz.',
      '',
      recent ? `Son sonuçların:\n${recent}` : 'Henüz sonucun yok; hafızana bak.',
      '',
      'Cevabını şu şekilde yaz:',
      '# Öğrendiklerim',
      'Kısa bir paragraf: işlerinde neyin iyi gittiği, neyin daha iyi olabileceği.',
      '## Dersler',
      '3–6 madde: her biri gelecekteki işlerin için somut bir kural (örn. "Etsy ilanlarında her zaman ..."). Kullanıcının beğendiklerine ve beğenmediklerine dayan. Hafızandaki eski derslerden hâlâ geçerli olanları da koru.',
      '## ✅ Sonraki adımlar',
      '1–3 madde: seni daha iyi yapmak için kullanıcının verebileceği şeyler (dosyalar, bilgiler, bir bağlantı).',
    ].join('\n');
  }
  return [
    'Upgrade yourself: study your own past work and the user\'s feedback, and write lessons that will make your next tasks better.',
    '',
    recent ? `Your recent results:\n${recent}` : "You don't have results yet; look at your memory.",
    '',
    'Write your answer like this:',
    '# What I learned',
    'One short paragraph: what went well in your work and what could be better.',
    '## Lessons',
    '3–6 bullet points, each a concrete rule for your future work (e.g. "In Etsy listings, always ..."), based on what the user liked and didn\'t. Keep the lessons from your memory that still hold.',
    '## ✅ Next steps',
    '1–3 things the user could give you to make you better (files, facts, a connection).',
  ].join('\n');
}
