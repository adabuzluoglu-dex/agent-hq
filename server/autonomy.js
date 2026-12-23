// 🤖 Autonomy: the agents set up and run money-making work by themselves.
//
// The owner answers a long set of questions first (who they are, what they
// have, what they want, what never to do) and Claude or Gemini asks the
// follow-ups that matter most; the answers become the owner's brief. All the
// permissions live in one place: which online AI does the work and how much
// of it a day, and what the agents may do without asking (use the owner's
// Chrome and accounts, post and publish, write to people, change things
// through API keys, run commands, spend up to a monthly sum). Then the team
// works nonstop toward one goal, real and honest income for the owner:
//
//   ideas    an agent researches what people pay for now and proposes
//            ventures (propose_venture), scored honestly;
//   start    the best idea becomes a venture with an owner agent, who plans
//            it and queues the steps (venture_step) for itself and teammates;
//   steps    each step is a task on Claude or Gemini that ends with what it
//            learned; numbers and status go back with venture_update;
//   review   the lead (Sage) looks at every venture now and then: keep,
//            pivot or drop, and the team's lessons;
//   learn    every task's lessons go into its agent's memory (the notebook
//            every task reads) and the team's lessons, so the next ideas and
//            steps avoid what failed and build on what worked.
//
// Nobody waits for the owner: an agent's question goes to the owner's list
// (note_for_owner, or ask_user in this work) and the work goes on with a
// stated assumption; an action the permissions don't allow is skipped and
// shows up as a request the owner can allow with one click.

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS } from './agents.js';
import { isBank } from './browser.js';
import { risky } from './terminal.js';

export const LEAD = 'sage';
const MAX_IDEAS = 40;
const MAX_VENTURES = 50;
const MAX_LOG = 40; // per venture
const MAX_EVENTS = 200;
const MAX_QUESTIONS = 120;
const MAX_REQUESTS = 40;
const MAX_LESSONS = 60;
export const PENDING_STEPS = 3; // a venture's queued or running steps at most
const IDEAS_EVERY = 4 * 3600_000; // look for new ideas this often when the pool runs low
const REVIEW_EVERY = 20 * 3600_000;
const REVIEW_AFTER = 14; // …or after this many finished steps
const TICK_EVERY = 15_000;

// The questions asked first: [id, kind, options]. Their words are in the
// locales (auto.q.<id>, auto.q.<id>.ph, auto.q.<id>.o.<option>).
export const QUESTIONS = [
  ['who', 'text'],
  ['languages', 'text'],
  ['market', 'text'],
  ['capital', 'choice', ['none', 'small', 'medium', 'large', 'more']],
  ['monthly', 'text'],
  ['time', 'choice', ['zero', 'few', 'some', 'lots']],
  ['goal', 'text'],
  ['risk', 'choice', ['safe', 'balanced', 'bold']],
  ['accounts', 'multi', ['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'pinterest', 'facebook', 'etsy', 'gumroad', 'shopify', 'amazon', 'ebay', 'upwork', 'fiverr', 'medium', 'substack', 'website', 'stripe', 'paypal', 'revolut']],
  ['company', 'choice', ['none', 'freelancer', 'company']],
  ['paid', 'text'],
  ['niches', 'text'],
  ['avoid', 'text'],
  ['face', 'choice', ['yes', 'voice', 'no']],
  ['create', 'text'],
  ['physical', 'choice', ['yes', 'no']],
  ['assets', 'text'],
  ['models', 'multi', ['digital', 'freelance', 'content', 'affiliate', 'ecommerce', 'apps', 'services', 'local']],
  ['never', 'text'],
  ['report', 'choice', ['daily', 'weekly']],
  ['extra', 'text'],
];
// what must be answered before the work can start
export const REQUIRED = ['who', 'market', 'goal', 'risk', 'time'];

// How each answer reads in the brief the agents get (English, for the AI).
const LABELS = {
  who: 'Who they are, their skills and experience',
  languages: 'Languages they can work in',
  market: 'Country, market and currency',
  capital: 'Money they can invest at the start',
  monthly: 'What the team may spend a month (tools, ads)',
  time: 'Time they can give themselves',
  goal: 'Income goal',
  risk: 'Risk they accept',
  accounts: 'Accounts they already have',
  company: 'Business registration (can they invoice)',
  paid: 'How they can get paid',
  niches: 'Topics they know or love',
  avoid: 'Topics, industries or methods to avoid',
  face: 'Can their face, voice or name appear',
  create: 'What they can make themselves',
  physical: 'Physical products (store and ship)',
  assets: 'What they already have (audience, list, site, products, equipment)',
  models: 'Kinds of income that appeal to them',
  never: 'What the team must never do on their behalf',
  report: 'How often they want a report',
  extra: 'Anything else',
};
const OPTION_WORDS = {
  capital: { none: 'nothing', small: 'under 100', medium: '100 to 500', large: '500 to 2,000', more: 'over 2,000' },
  time: { zero: 'none: fully hands-off', few: '1 to 3 hours a week', some: '4 to 10 hours a week', lots: 'over 10 hours a week' },
  risk: { safe: 'safe and steady', balanced: 'balanced', bold: 'bold, experimental' },
  company: { none: 'none', freelancer: 'individual / sole trader', company: 'a company' },
  face: { yes: 'yes', voice: 'voice only', no: 'no, fully anonymous' },
  physical: { yes: 'yes', no: 'no' },
  report: { daily: 'daily', weekly: 'weekly' },
  models: { digital: 'digital products', freelance: 'freelancing', content: 'content and ads', affiliate: 'affiliate', ecommerce: 'e-commerce', apps: 'apps and tools', services: 'consulting / coaching', local: 'services for local businesses' },
};

// The permissions: all in one place.
export const PERM_DEFAULTS = {
  brain: 'claude', // the online AI that does the work: 'claude' | 'gemini'
  agents: [], // who takes part ([] = all ten)
  ventures: 3, // ventures going at once
  hours: 'always', // 'always' (24/7) | 'team' (the team's work hours)
  browser: 'read', // the owner's Chrome and accounts: 'off' | 'read' | 'act'
  post: false, // post and publish (posts, videos, listings, comments)
  message: false, // write to people (messages, emails, replies)
  api: false, // change things through the owner's API keys
  terminal: false, // run commands on this PC (risky ones never)
  spend: false, // buy, pay, subscribe…
  spendLimit: 0, // …up to this much a month (in the owner's currency)
};

export function cleanPerms(raw, was = PERM_DEFAULTS) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const pick = (k) => (k in r ? r[k] : was[k]);
  const ids = new Set(AGENTS.map((a) => a.id));
  const agents = Array.isArray(pick('agents')) ? [...new Set(pick('agents').map(String).filter((id) => ids.has(id)))] : [];
  const n = Math.round(Number(pick('ventures')));
  const limit = Number(pick('spendLimit'));
  return {
    brain: ['claude', 'gemini'].includes(pick('brain')) ? pick('brain') : 'claude',
    agents: agents.length === ids.size ? [] : agents,
    ventures: Number.isFinite(n) ? Math.min(6, Math.max(1, n)) : 3,
    hours: pick('hours') === 'team' ? 'team' : 'always',
    browser: ['off', 'read', 'act'].includes(pick('browser')) ? pick('browser') : 'read',
    post: pick('post') === true,
    message: pick('message') === true,
    api: pick('api') === true,
    terminal: pick('terminal') === true,
    spend: pick('spend') === true,
    spendLimit: Number.isFinite(limit) ? Math.max(0, Math.min(1_000_000, Math.round(limit))) : 0,
  };
}

export function cleanAnswers(raw) {
  const out = {};
  const r = raw && typeof raw === 'object' ? raw : {};
  for (const [id, kind, options] of QUESTIONS) {
    const v = r[id];
    if (kind === 'multi') {
      const list = (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter((x) => options.includes(x));
      if (list.length) out[id] = [...new Set(list)];
    } else if (kind === 'choice') {
      if (options.includes(v)) out[id] = v;
    } else {
      const s = String(v ?? '').trim().slice(0, 1200);
      if (s) out[id] = s;
    }
  }
  return out;
}

// The owner's answers as plain lines for the AI.
export function answersText(answers) {
  const lines = [];
  for (const [id, kind] of QUESTIONS) {
    const v = answers?.[id];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    const words = OPTION_WORDS[id] || {};
    const value = kind === 'multi' ? v.map((x) => words[x] || x).join(', ') : kind === 'choice' ? words[v] || v : v;
    lines.push(`- ${LABELS[id]}: ${value}`);
  }
  return lines.join('\n');
}

// A list of questions from an AI's answer: JSON when it gave JSON, else its lines.
export function parseQuestions(text) {
  const raw = String(text || '');
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      const list = Array.isArray(j.questions) ? j.questions : [];
      const out = list.map((q) => String(typeof q === 'object' ? q.question || q.text || '' : q).trim()).filter(Boolean);
      if (out.length) return out.slice(0, 12).map((q) => q.slice(0, 300));
    } catch {
      // (not JSON after all: the lines below)
    }
  }
  return raw.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((l) => l.length > 8 && l.endsWith('?')).slice(0, 12).map((q) => q.slice(0, 300));
}

// The lessons at the end of an answer ("## Lessons" and its bullets).
export function lessonsFrom(text) {
  const lines = String(text || '').split('\n');
  const start = lines.findIndex((l) => /^\s{0,3}#{1,6}\s*(?:\S+\s+)?(lessons|what i learned|dersler|öğrendiklerim)\b/i.test(l));
  if (start < 0) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s{0,3}#{1,6}\s/.test(line)) break;
    const item = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+(.+)/)?.[1];
    if (item) out.push(item.replace(/\*\*/g, '').trim().slice(0, 300));
  }
  return out.slice(0, 5);
}

// Which permission an action needs in this work, and whether it's allowed:
// { ok: true }, or { ok: false, perm } with the permission that would allow
// it ('' = never: deletes, risky commands, unknown actions).
const STRONG = /\b(delete|remove|unfollow|block|report|archive|log ?out|sign ?out|deactivate|close account)\b|sil|kaldır|takipten çık|engelle|şikayet|arşiv|çıkış yap|hesabı kapat/i;
const BUY = /\b(buy|pay|purchase|order|checkout|subscribe|upgrade|add to cart|place order|donate|tip)\b|satın|öde|sipariş|abone|yükselt|sepete|bağış/i;
const MESSAGE = /\b(message|messages|dm|direct|reply|replies|inbox|chat|email|e-mail|mail|send to|invite|connect)\b|mesaj|yanıtla|cevapla|e-posta|davet|bağlan/i;
const MESSAGE_HOSTS = /(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|mail\.yahoo\.com|messenger\.com|web\.whatsapp\.com|web\.telegram\.org|discord\.com|slack\.com)$/i;
const MESSAGE_PATHS = /\/(messages?|messaging|direct|inbox|chat)(\/|$)/i;
export function verdict(perms, info = {}) {
  const action = info.action;
  if (action === 'command') {
    if (!perms.terminal) return { ok: false, perm: 'terminal' };
    return risky(info.command) ? { ok: false, perm: '' } : { ok: true };
  }
  if (action === 'api') {
    if (/^delete$/i.test(info.method || '')) return { ok: false, perm: '' };
    return perms.api ? { ok: true } : { ok: false, perm: 'api' };
  }
  if (['click', 'type', 'enter', 'upload'].includes(action)) {
    // (a bank's page is only read in this work: no permission lets it move money there)
    if (isBank(info.url)) return { ok: false, perm: '' };
    if (perms.browser !== 'act') return { ok: false, perm: 'browser' };
    const label = String(info.label || '');
    let host = '';
    let route = '';
    try {
      const u = new URL(info.url || '');
      host = u.hostname;
      route = u.pathname;
    } catch {
      // (no address)
    }
    if (action === 'click' && STRONG.test(label)) return { ok: false, perm: '' };
    if (action === 'click' && BUY.test(label)) return perms.spend && perms.spendLimit > 0 ? { ok: true } : { ok: false, perm: 'spend' };
    if (action === 'upload') return perms.post ? { ok: true } : { ok: false, perm: 'post' };
    const writing = MESSAGE_HOSTS.test(host) || MESSAGE_PATHS.test(route) || (action === 'click' && MESSAGE.test(label));
    if (writing) return perms.message ? { ok: true } : { ok: false, perm: 'message' };
    return perms.post ? { ok: true } : { ok: false, perm: 'post' };
  }
  return { ok: false, perm: '' };
}

export class AutonomyError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = detail;
  }
}

const id = () => crypto.randomUUID().slice(0, 8);
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const ORDER = { active: 0, paused: 1, done: 2, dropped: 3 };

export class Autonomy extends EventEmitter {
  // runtime: the team (tasks, brains, the online AIs' day); memory: each
  // agent's notebook (memory.js); config: for the language and the hours.
  constructor({ dataDir, config, runtime, memory }) {
    super();
    this.dataFile = path.join(dataDir, 'autonomy.json');
    this.config = config;
    this.runtime = runtime;
    this.memory = memory;
    this.data = this.load();
    this.tickAt = 0;
    this.soonTimer = null;
  }

  load() {
    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
    } catch {
      // (first time)
    }
    const brief = raw.brief || {};
    return {
      on: raw.on === true,
      startedAt: Number(raw.startedAt) || 0,
      perms: cleanPerms(raw.perms),
      brief: {
        answers: cleanAnswers(brief.answers),
        followups: (Array.isArray(brief.followups) ? brief.followups : []).map((f) => ({ q: clip(f.q, 300), a: String(f.a || '').trim().slice(0, 1200) })).filter((f) => f.q).slice(0, 12),
        summary: String(brief.summary || '').slice(0, 6000),
        ready: brief.ready === true,
        updatedAt: Number(brief.updatedAt) || 0,
      },
      ideas: Array.isArray(raw.ideas) ? raw.ideas.slice(-MAX_IDEAS) : [],
      ventures: Array.isArray(raw.ventures) ? raw.ventures.slice(-MAX_VENTURES) : [],
      questions: Array.isArray(raw.questions) ? raw.questions.slice(-MAX_QUESTIONS) : [],
      requests: Array.isArray(raw.requests) ? raw.requests.slice(-MAX_REQUESTS) : [],
      lessons: Array.isArray(raw.lessons) ? raw.lessons.slice(-MAX_LESSONS) : [],
      events: Array.isArray(raw.events) ? raw.events.slice(-MAX_EVENTS) : [],
      stats: { done: 0, failed: 0, ideas: 0, ...(raw.stats || {}) },
      lastIdeasAt: Number(raw.lastIdeasAt) || 0,
      lastReviewAt: Number(raw.lastReviewAt) || 0,
      lastReportAt: Number(raw.lastReportAt) || 0,
      failStreak: Number(raw.failStreak) || 0,
      holdUntil: Number(raw.holdUntil) || 0,
      stepsSinceReview: Number(raw.stepsSinceReview) || 0,
      status: { state: 'off', why: '' },
    };
  }

  save() {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = `${this.dataFile}.tmp`;
    const { status, ...keep } = this.data;
    fs.writeFileSync(tmp, JSON.stringify(keep));
    fs.renameSync(tmp, this.dataFile);
  }

  changed() {
    this.save();
    this.emit('changed');
  }

  event(text, agentId = '') {
    this.data.events.push({ at: Date.now(), agentId, text: clip(text, 300) });
    if (this.data.events.length > MAX_EVENTS) this.data.events.splice(0, this.data.events.length - MAX_EVENTS);
  }

  // ---------- who, what, how much ----------

  // Who takes part: the agents the owner chose, except those sent to rest.
  participants() {
    const want = this.data.perms.agents;
    return AGENTS.map((a) => a.id).filter((a) => (!want.length || want.includes(a)) && !this.config.agent?.(a)?.paused);
  }

  nameOf(agentId) {
    return this.runtime.nameOf?.(agentId) || AGENTS.find((a) => a.id === agentId)?.name || agentId;
  }

  // Why the work can't go on right now ('' when it can).
  blocked() {
    if (!this.data.brief.ready) return 'auto.why.brief';
    const problem = this.runtime.cloudProblem(this.data.perms.brain);
    if (problem) return `auto.why.${problem.split('.')[1]}`;
    // (several tasks failed in a row, a wrong key or a broken AI: a pause, not a loop)
    if (this.data.holdUntil > Date.now()) return 'auto.why.failing';
    if (this.runtime.store?.paused) return 'auto.why.paused';
    if (this.data.perms.hours === 'team' && this.runtime.hoursOpen === false) return 'auto.why.hours';
    return '';
  }

  // Its tasks may start outside the team's work hours (24/7 chosen).
  anytime() {
    return this.data.on && this.data.perms.hours === 'always';
  }

  may(perm) {
    return Boolean(this.data.perms[perm]);
  }

  // ---------- the questions first ----------

  setAnswers(raw) {
    this.data.brief.answers = cleanAnswers(raw);
    this.data.brief.updatedAt = Date.now();
    this.changed();
    return this.data.brief.answers;
  }

  missing() {
    return REQUIRED.filter((q) => !this.data.brief.answers[q]);
  }

  languageName() {
    return this.runtime.languageName?.() || 'English';
  }

  // The online AI for the questions and the brief: the one chosen for the
  // work, else the other one when only it can answer now.
  thinker() {
    const want = this.data.perms.brain;
    const other = want === 'claude' ? 'gemini' : 'claude';
    return this.runtime.cloudProblem(want) && !this.runtime.cloudProblem(other) ? other : want;
  }

  // Claude or Gemini asks the follow-ups whose answers matter most.
  async followups({ signal } = {}) {
    if (this.missing().length) throw new AutonomyError('auto.err.missing', this.missing().join(', '));
    const provider = this.thinker();
    const system = `You help an autonomous team of AI agents start making money for their owner. From the owner's answers, ask the follow-up questions whose answers would most change which ventures fit them and how the team should run them (what they really have, limits, preferences, accounts, money, time, legal situation). Short, concrete, one thing each, not already answered. Write them in ${this.languageName()}. Reply with JSON only: {"questions": ["...", "..."]} with 6 to 10 questions.`;
    const prompt = `The owner's answers:\n${answersText(this.data.brief.answers)}`;
    let out;
    try {
      out = await this.runtime.cloudThink({ provider, system, prompt, maxTokens: 1500, signal });
    } catch (err) {
      throw new AutonomyError(err.key || 'auto.err.ai', err.message);
    }
    const questions = parseQuestions(out.text);
    if (!questions.length) throw new AutonomyError('auto.err.ai', 'no questions in the answer');
    this.data.brief.followups = questions.map((q) => ({ q, a: '' }));
    this.data.brief.updatedAt = Date.now();
    this.changed();
    return this.data.brief.followups;
  }

  // The answers to the follow-ups, then the brief (Claude or Gemini writes
  // it; without them, the answers as they are).
  async finishBrief(answers = [], { signal, ai = true } = {}) {
    if (this.missing().length) throw new AutonomyError('auto.err.missing', this.missing().join(', '));
    const list = Array.isArray(answers) ? answers : [];
    this.data.brief.followups = this.data.brief.followups.map((f, i) => ({ ...f, a: String(list[i] ?? f.a ?? '').trim().slice(0, 1200) }));
    const facts = this.factsText();
    let summary = '';
    if (ai) {
      const system = `Write the owner's brief that an autonomous team of AI agents will work from to make money for them. Plain Markdown, at most 2,500 characters, in ${this.languageName()}: who they are and their strengths; what they have (money, time, accounts, audience, skills, equipment); their market, languages and how they get paid; their goal and horizon; their limits and what must never be done; the directions that fit them best and why; the assumptions the team should make where answers are missing. Facts only from the answers; mark assumptions as such.`;
      try {
        summary = String((await this.runtime.cloudThink({ provider: this.thinker(), system, prompt: facts, maxTokens: 2500, signal })).text || '').trim();
      } catch (err) {
        throw new AutonomyError(err.key || 'auto.err.ai', err.message);
      }
    }
    this.data.brief.summary = (summary || facts).slice(0, 6000);
    this.data.brief.ready = true;
    this.data.brief.updatedAt = Date.now();
    this.event('The owner brief is ready');
    this.changed();
    return this.data.brief;
  }

  setSummary(text) {
    const s = String(text || '').trim().slice(0, 6000);
    if (!s) throw new AutonomyError('auto.err.emptyBrief');
    this.data.brief.summary = s;
    this.data.brief.ready = true;
    this.data.brief.updatedAt = Date.now();
    this.changed();
    return this.data.brief;
  }

  factsText() {
    const q = this.data.brief.followups.filter((f) => f.a).map((f) => `- ${f.q} → ${f.a}`);
    const later = this.data.questions.filter((x) => x.answer).slice(-12).map((x) => `- ${x.text} → ${x.answer}`);
    return [`The owner's answers:\n${answersText(this.data.brief.answers)}`, q.length ? `Follow-up questions:\n${q.join('\n')}` : '', later.length ? `Answers to the team's questions since:\n${later.join('\n')}` : ''].filter(Boolean).join('\n\n');
  }

  // ---------- the permissions ----------

  setPerms(patch) {
    const before = this.data.perms;
    this.data.perms = cleanPerms({ ...before, ...(patch || {}) }, before);
    // a request the new permissions cover is settled
    const covered = (r) => (r.perm === 'browser' ? this.data.perms.browser === 'act' : r.perm === 'spend' ? this.data.perms.spend && this.data.perms.spendLimit > 0 : Boolean(r.perm && this.data.perms[r.perm]));
    this.data.requests = this.data.requests.filter((r) => !covered(r));
    this.changed();
    return this.data.perms;
  }

  // ---------- on and off ----------

  start() {
    if (this.missing().length || !this.data.brief.ready) throw new AutonomyError('auto.err.noBrief');
    const problem = this.runtime.cloudProblem(this.data.perms.brain);
    // (today's limit used up: it starts, and the work begins with the new day)
    if (problem && !problem.endsWith('.limit')) throw new AutonomyError(`auto.why.${problem.split('.')[1]}`);
    this.data.on = true;
    this.data.startedAt = Date.now();
    this.data.failStreak = 0;
    this.data.holdUntil = 0;
    // (the first review comes after a day's work, or enough steps)
    this.data.lastReviewAt ||= Date.now();
    this.event('Autonomous work started');
    this.changed();
    this.tick(Date.now(), { force: true });
    return true;
  }

  stop() {
    this.data.on = false;
    this.data.status = { state: 'off', why: '' };
    // the work that waits stops; what's running finishes
    let n = 0;
    for (const t of this.runtime.store.tasks.values()) {
      if (t.autonomy && t.status === 'queued') {
        this.runtime.cancelTask(t.id);
        n++;
      }
    }
    this.event(`Autonomous work stopped${n ? ` (${n} waiting tasks cancelled)` : ''}`);
    this.changed();
    return n;
  }

  // ---------- the loop ----------

  tasks() {
    return [...this.runtime.store.tasks.values()].filter((t) => t.autonomy && (t.status === 'queued' || t.status === 'running'));
  }

  active() {
    return this.data.ventures.filter((v) => v.status === 'active');
  }

  venture(vid) {
    return this.data.ventures.find((v) => v.id === vid);
  }

  // Every 15 seconds: the review when it's due, new ideas when few are left,
  // a venture started from the best idea while there's room, and work for
  // every agent that has none (its venture's plan or next step, or help for
  // another). One task of this work per agent at a time; a venture has at
  // most PENDING_STEPS going.
  tick(now = Date.now(), { force = false } = {}) {
    if (!this.data.on) return;
    if (!force && now - this.tickAt < TICK_EVERY) return;
    this.tickAt = now;
    const why = this.blocked();
    const status = why ? { state: 'waiting', why } : { state: 'working', why: '' };
    if (status.state !== this.data.status.state || status.why !== this.data.status.why) {
      this.data.status = status;
      this.emit('changed');
    }
    if (why) return;
    const going = this.tasks();
    const busy = new Set(going.map((t) => t.agentId));
    const people = this.participants();
    let created = 0;
    if (!people.length) return;
    // a venture whose owner no longer takes part gets a new one
    for (const v of this.active()) {
      if (people.includes(v.owner)) continue;
      v.owner = people.includes(LEAD) ? LEAD : people[0];
      created++;
    }
    const add = (opts) => {
      if (busy.has(opts.agentId)) return null;
      const task = this.queue(opts);
      busy.add(opts.agentId);
      created++;
      return task;
    };
    // the review (the lead): every day or after enough steps
    const lead = people.includes(LEAD) ? LEAD : people[0];
    const reviewing = going.some((t) => t.autonomy.kind === 'review');
    if (!reviewing && this.data.ventures.length && this.data.stepsSinceReview > 0 && (now - this.data.lastReviewAt > REVIEW_EVERY || this.data.stepsSinceReview >= REVIEW_AFTER)) {
      if (add({ agentId: lead, kind: 'review', prompt: "Review the ventures: keep, pivot or drop each one, and write the team's lessons." })) this.data.lastReviewAt = now;
    }
    // new ideas: when the pool is low and nobody is looking
    const fresh = this.data.ideas.filter((i) => i.status === 'new');
    const looking = going.some((t) => t.autonomy.kind === 'ideas');
    if (!looking && fresh.length < 3 && (now - this.data.lastIdeasAt > IDEAS_EVERY || (!fresh.length && this.active().length < this.data.perms.ventures))) {
      const thinker = ['scout', 'nova', LEAD, 'atlas'].find((a) => people.includes(a) && !busy.has(a)) || people.find((a) => !busy.has(a));
      if (thinker && add({ agentId: thinker, kind: 'ideas', prompt: 'Find new money-making ventures for the owner and propose them with propose_venture.' })) this.data.lastIdeasAt = now;
    }
    // a venture from the best idea while there's room
    while (this.active().length < this.data.perms.ventures) {
      const best = this.data.ideas.filter((i) => i.status === 'new').sort((a, b) => b.score - a.score)[0];
      if (!best) break;
      this.startIdea(best.id, { auto: true });
      created++;
    }
    // every agent with nothing to do gets something: its own venture's plan
    // or next step, else help for the venture with the least going on
    for (const agentId of people) {
      if (busy.has(agentId)) continue;
      const mine = this.active().find((v) => v.owner === agentId && !this.pending(v.id).length);
      if (mine) {
        if (mine.planned) add({ agentId, kind: 'step', ventureId: mine.id, prompt: `Continue the venture "${mine.title}": decide the most valuable next step toward income and do it now.` });
        else add({ agentId, kind: 'plan', ventureId: mine.id, prompt: `Start the venture "${mine.title}": make its plan and take its first step.` });
        continue;
      }
      // (helpers join once the owner has planned it)
      const help = this.active().filter((v) => v.owner !== agentId && v.planned).sort((a, b) => this.pending(a.id).length - this.pending(b.id).length || a.updatedAt - b.updatedAt)[0];
      if (help && this.pending(help.id).length < PENDING_STEPS) {
        add({ agentId, kind: 'step', ventureId: help.id, prompt: `Help the venture "${help.title}" (its owner is ${this.nameOf(help.owner)}): pick the most useful thing you can do for it with your skills and do it now.` });
      }
    }
    if (created) this.changed();
  }

  // The venture's steps that are queued or running.
  pending(ventureId) {
    return this.tasks().filter((t) => t.autonomy.ventureId === ventureId);
  }

  // A task of this work: on the chosen online AI, with its context.
  queue({ agentId, kind, prompt, ventureId = '', from = '', why = '' }) {
    return this.runtime.addTask({
      agentId,
      prompt,
      from: from || 'you',
      brain: this.data.perms.brain,
      browser: this.data.perms.browser !== 'off',
      autonomy: { kind, ventureId, why: clip(why, 400), by: from || '' },
    });
  }

  // An idea becomes a venture; its owner plans it (the loop gives the owner
  // the plan as soon as it's free).
  startIdea(ideaId, { auto = false } = {}) {
    const idea = this.data.ideas.find((i) => i.id === ideaId);
    if (!idea || idea.status !== 'new') throw new AutonomyError('auto.err.noIdea');
    const people = this.participants();
    const owner = people.includes(idea.owner) ? idea.owner : people.includes(idea.by) ? idea.by : people[0];
    const v = {
      id: id(),
      title: idea.title,
      idea: idea.idea,
      money: idea.money,
      owner,
      status: 'active',
      planned: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fromIdea: idea.id,
      income: 0,
      cost: 0,
      steps: 0,
      fails: 0,
      metrics: [],
      log: [],
      lessons: [],
      reason: '',
    };
    idea.status = 'started';
    idea.ventureId = v.id;
    this.data.ventures.push(v);
    this.trimVentures();
    this.event(`${auto ? 'Started' : 'You started'} the venture "${v.title}" (owner: ${this.nameOf(owner)})`, owner);
    this.changed();
    if (!auto) this.tick(Date.now(), { force: true });
    return v;
  }

  trimVentures() {
    if (this.data.ventures.length <= MAX_VENTURES) return;
    const old = this.data.ventures.filter((v) => v.status === 'done' || v.status === 'dropped').sort((a, b) => a.updatedAt - b.updatedAt);
    while (this.data.ventures.length > MAX_VENTURES && old.length) {
      const v = old.shift();
      this.data.ventures.splice(this.data.ventures.indexOf(v), 1);
    }
  }

  // The owner's say on a venture or an idea.
  ventureAction(vid, action) {
    const v = this.venture(vid);
    if (!v) throw new AutonomyError('auto.err.noVenture');
    if (action === 'pause' && v.status === 'active') v.status = 'paused';
    else if (action === 'resume' && v.status === 'paused') {
      v.status = 'active';
      v.fails = 0;
    } else if (action === 'drop' && (v.status === 'active' || v.status === 'paused')) {
      v.status = 'dropped';
      v.reason = v.reason || 'Stopped by the owner';
    } else throw new AutonomyError('auto.err.badAction');
    if (v.status !== 'active') for (const t of this.pending(v.id)) if (t.status === 'queued') this.runtime.cancelTask(t.id);
    v.updatedAt = Date.now();
    this.event(`You ${action === 'drop' ? 'stopped' : action === 'pause' ? 'paused' : 'resumed'} "${v.title}"`);
    this.changed();
    return v;
  }

  dropIdea(ideaId) {
    const idea = this.data.ideas.find((i) => i.id === ideaId);
    if (!idea || idea.status !== 'new') throw new AutonomyError('auto.err.noIdea');
    idea.status = 'dropped';
    this.changed();
    return idea;
  }

  // ---------- what an agent does through its tools ----------

  propose(agentId, input, task = null) {
    const title = clip(input.title, 120);
    if (!title) return 'Give the venture a title.';
    const known = [...this.data.ideas, ...this.data.ventures].find((x) => x.title.toLowerCase() === title.toLowerCase());
    if (known) return `The team already has "${known.title}": propose something different.`;
    const owners = new Set(AGENTS.map((a) => a.id));
    const steps = (Array.isArray(input.first_steps) ? input.first_steps : String(input.first_steps || '').split('\n')).map((s) => clip(s, 200)).filter(Boolean).slice(0, 6);
    const idea = {
      id: id(),
      title,
      idea: clip(input.idea, 900),
      money: clip(input.money, 400),
      firstSteps: steps,
      cost: clip(input.cost, 120),
      firstIncome: clip(input.first_income, 120),
      risk: clip(input.risk, 200),
      needs: clip(input.needs, 300),
      owner: owners.has(String(input.owner || '')) ? String(input.owner) : agentId,
      score: Math.max(1, Math.min(10, Math.round(Number(input.score) || 5))),
      by: agentId,
      at: Date.now(),
      status: 'new',
      taskId: task?.id || '',
    };
    this.data.ideas.push(idea);
    if (this.data.ideas.length > MAX_IDEAS) {
      // (the oldest that went nowhere make room)
      const out = this.data.ideas.findIndex((i) => i.status !== 'new');
      this.data.ideas.splice(out >= 0 ? out : 0, 1);
    }
    this.data.stats.ideas += 1;
    this.event(`${this.nameOf(agentId)} proposed "${title}" (${idea.score}/10)`, agentId);
    this.changed();
    return `Proposed "${title}" (score ${idea.score}/10). The team starts the best ideas when there's room.`;
  }

  step(agentId, input, task = null) {
    const v = this.venture(String(input.venture_id || task?.autonomy?.ventureId || ''));
    if (!v) return `There is no venture "${input.venture_id}". The ventures: ${this.active().map((x) => `${x.id} (${x.title})`).join(', ') || 'none'}.`;
    if (v.status !== 'active') return `The venture "${v.title}" is ${v.status}: no steps for it now.`;
    const text = String(input.task || '').trim().slice(0, 2000);
    if (!text) return 'Say what the step is.';
    if (!this.data.on) return 'Autonomous work is stopped: the step was not queued.';
    const people = this.participants();
    const who = people.includes(String(input.agent || '')) ? String(input.agent) : agentId;
    if (this.pending(v.id).length >= PENDING_STEPS) return `"${v.title}" already has ${PENDING_STEPS} steps going: finish those first.`;
    const t = this.queue({ agentId: who, kind: 'step', ventureId: v.id, prompt: text, from: agentId === who ? '' : agentId, why: input.why });
    this.event(`${this.nameOf(agentId)} queued a step for ${who === agentId ? 'itself' : this.nameOf(who)}: ${clip(text, 120)}`, agentId);
    this.changed();
    return `Queued for ${this.nameOf(who)} (task ${t.id}).`;
  }

  update(agentId, input, task = null) {
    const v = this.venture(String(input.venture_id || task?.autonomy?.ventureId || ''));
    if (!v) return `There is no venture "${input.venture_id}".`;
    const parts = [];
    const income = money(input.income);
    const cost = money(input.cost);
    if (income > 0) {
      v.income = Math.round((v.income + income) * 100) / 100;
      parts.push(`income +${income}`);
    }
    if (cost > 0) {
      v.cost = Math.round((v.cost + cost) * 100) / 100;
      parts.push(`cost +${cost}`);
    }
    const metric = clip(input.metric, 200);
    if (metric) {
      v.metrics.push({ at: Date.now(), text: metric });
      v.metrics = v.metrics.slice(-20);
      parts.push(metric);
    }
    const status = String(input.status || '');
    if (['active', 'paused', 'done', 'dropped'].includes(status) && status !== v.status) {
      v.status = status;
      if (status === 'active') v.fails = 0;
      if (status === 'done' || status === 'dropped') v.reason = clip(input.note, 400);
      parts.push(`now ${status}`);
      if (status !== 'active') for (const t of this.pending(v.id)) if (t.status === 'queued' && t.id !== task?.id) this.runtime.cancelTask(t.id);
    }
    const lesson = clip(input.lesson, 300);
    if (lesson) this.learn(agentId, [lesson], v);
    const note = clip(input.note, 400);
    const text = [note, parts.join(', ')].filter(Boolean).join(' · ');
    v.log.push({ at: Date.now(), agentId, kind: 'update', text, taskId: task?.id || '', ok: true });
    v.log = v.log.slice(-MAX_LOG);
    v.updatedAt = Date.now();
    this.event(`${this.nameOf(agentId)} updated "${v.title}": ${clip(text, 160)}`, agentId);
    this.changed();
    return `Updated "${v.title}"${parts.length ? `: ${parts.join(', ')}` : ''}.`;
  }

  // A question for the owner: on their list, nobody waits for it.
  ask(agentId, text, task = null) {
    const q = clip(text, 600);
    if (!q) return 'Write the question.';
    const dup = this.data.questions.find((x) => !x.answer && x.text === q);
    if (!dup) {
      this.data.questions.push({ id: id(), agentId, ventureId: task?.autonomy?.ventureId || '', text: q, at: Date.now(), answer: '', answeredAt: 0, taskId: task?.id || '' });
      if (this.data.questions.length > MAX_QUESTIONS) this.data.questions.splice(0, this.data.questions.length - MAX_QUESTIONS);
      this.event(`${this.nameOf(agentId)} asked you: ${clip(q, 140)}`, agentId);
      this.changed();
      this.emit('question', { agentId, text: q });
    }
    return "Autonomous work doesn't wait for the owner: your question is on their list and their answer will reach the brief later. Decide now with what you know, state your assumption and carry on.";
  }

  answer(qid, text) {
    const q = this.data.questions.find((x) => x.id === qid);
    if (!q) throw new AutonomyError('auto.err.noQuestion');
    const a = String(text || '').trim().slice(0, 1200);
    if (!a) throw new AutonomyError('auto.err.emptyAnswer');
    q.answer = a;
    q.answeredAt = Date.now();
    // (what the owner said goes to the agent who asked, too)
    this.memory?.add(q.agentId, `The owner answered "${clip(q.text, 160)}": ${clip(a, 300)}`);
    this.event(`You answered ${this.nameOf(q.agentId)}: ${clip(a, 120)}`);
    this.changed();
    return q;
  }

  // The verdict on an action in this work (runtime.approve); a refused one
  // becomes a request the owner can allow.
  verdict(agentId, task, info, question) {
    const v = verdict(this.data.perms, info);
    if (!v.ok) this.request(agentId, task, v.perm, question);
    return v.ok;
  }

  request(agentId, task, perm, text) {
    const what = clip(text, 300);
    const dup = this.data.requests.find((r) => r.perm === perm && r.text === what);
    if (dup) {
      dup.count += 1;
      dup.at = Date.now();
    } else {
      this.data.requests.push({ id: id(), agentId, ventureId: task?.autonomy?.ventureId || '', perm, text: what, at: Date.now(), count: 1 });
      if (this.data.requests.length > MAX_REQUESTS) this.data.requests.shift();
      this.event(`${this.nameOf(agentId)} wasn't allowed to: ${clip(what, 140)}`, agentId);
      this.emit('request', { agentId, perm, text: what });
    }
    this.changed();
  }

  // The owner's say on a request: allow its permission, or dismiss it.
  settleRequest(rid, allow) {
    const r = this.data.requests.find((x) => x.id === rid);
    if (!r) throw new AutonomyError('auto.err.noRequest');
    if (allow && r.perm === 'spend' && !this.data.perms.spendLimit) throw new AutonomyError('auto.err.spendLimit');
    this.data.requests = this.data.requests.filter((x) => x.id !== rid);
    if (allow && r.perm) this.setPerms(r.perm === 'browser' ? { browser: 'act' } : { [r.perm]: true });
    else this.changed();
    return this.data.perms;
  }

  // ---------- learning ----------

  learn(agentId, lessons, venture = null) {
    const fresh = lessons.map((l) => clip(l, 300)).filter(Boolean);
    if (!fresh.length) return;
    this.memory?.addLessons?.(agentId, fresh);
    for (const text of fresh) {
      if (this.data.lessons.some((l) => l.text === text)) continue;
      this.data.lessons.push({ at: Date.now(), agentId, text, ventureId: venture?.id || '' });
      if (venture) venture.lessons = [...(venture.lessons || []), text].slice(-12);
    }
    if (this.data.lessons.length > MAX_LESSONS) this.data.lessons.splice(0, this.data.lessons.length - MAX_LESSONS);
  }

  // A task of this work ended: its result in the venture's log, its lessons learned.
  taskEnded(task) {
    const a = task?.autonomy;
    if (!a || !['done', 'failed', 'cancelled'].includes(task.status)) return;
    if (task.autonomyNoted === task.runs + task.status) return;
    task.autonomyNoted = task.runs + task.status;
    if (task.status === 'cancelled') return;
    const v = a.ventureId ? this.venture(a.ventureId) : null;
    const ok = task.status === 'done';
    const title = task.digest?.title || clip(task.prompt, 120);
    const summary = task.digest?.summary || '';
    if (ok) {
      this.data.stats.done += 1;
      this.data.failStreak = 0;
      this.learn(task.agentId, lessonsFrom(task.result), v);
    } else {
      this.data.stats.failed += 1;
      // three failures in a row: the team waits 5, 10, 20… up to 60 minutes before trying again
      this.data.failStreak += 1;
      if (this.data.failStreak >= 3) {
        const mins = Math.min(60, 5 * 2 ** (this.data.failStreak - 3));
        this.data.holdUntil = Date.now() + mins * 60_000;
        this.event(`${this.data.failStreak} tasks failed in a row (${clip(task.error || 'an error', 80)}): the team waits ${mins} min`);
      }
    }
    if (a.kind === 'step' || a.kind === 'plan') this.data.stepsSinceReview += 1;
    if (a.kind === 'review' && ok) {
      this.data.stepsSinceReview = 0;
      // the review is the owner's report too: on their phone, as often as they chose
      const every = this.data.brief.answers.report === 'weekly' ? 7 * 86_400_000 : 20 * 3600_000;
      if (Date.now() - this.data.lastReportAt >= every) {
        this.data.lastReportAt = Date.now();
        this.emit('report', { title, summary, taskId: task.id });
      }
    }
    if (v) {
      if (ok && a.kind === 'plan') v.planned = true;
      v.steps += ok ? 1 : 0;
      v.fails = ok ? 0 : (v.fails || 0) + 1;
      v.log.push({ at: Date.now(), agentId: task.agentId, kind: a.kind, text: ok ? clip(`${title}${summary ? `: ${summary}` : ''}`, 400) : `Failed: ${clip(task.error || 'the step failed', 200)}`, taskId: task.id, ok });
      v.log = v.log.slice(-MAX_LOG);
      v.updatedAt = Date.now();
      // three failed steps in a row: the venture rests until the review (or the owner) looks at it
      if (v.fails >= 3 && v.status === 'active') {
        v.status = 'paused';
        v.reason = 'Three steps failed in a row';
        for (const t of this.pending(v.id)) if (t.status === 'queued') this.runtime.cancelTask(t.id);
        this.event(`"${v.title}" paused: three steps failed in a row`, task.agentId);
      }
    }
    this.event(`${this.nameOf(task.agentId)} ${ok ? 'finished' : 'failed'}: ${clip(title, 140)}`, task.agentId);
    this.changed();
    // (the agent that just finished gets its next work at once, not at the next round)
    this.soon();
  }

  soon() {
    if (!this.data.on || this.soonTimer) return;
    this.soonTimer = setTimeout(() => {
      this.soonTimer = null;
      try {
        this.tick(Date.now(), { force: true });
      } catch (err) {
        console.warn(`Autonomy: ${err.message}`);
      }
    }, 100);
    this.soonTimer.unref?.();
  }

  // ---------- what an agent reads in this work ----------

  promptFor(task) {
    const a = task.autonomy || {};
    const p = this.data.perms;
    const v = a.ventureId ? this.venture(a.ventureId) : null;
    const lines = [];
    lines.push("## Autonomous work\nYou are part of the owner's autonomous team. The one goal: real, honest income for the owner. Nobody approves your steps and nobody waits for answers: decide, act and finish. Produce finished work (files with save_note, real posts or listings where allowed), not advice.");
    lines.push(`## The owner\n${this.data.brief.summary || answersText(this.data.brief.answers)}`);
    const answered = this.data.questions.filter((q) => q.answer).slice(-8).map((q) => `- ${q.text} → ${q.answer}`);
    if (answered.length) lines.push(`Their answers to the team's questions:\n${answered.join('\n')}`);
    const allowed = [
      p.browser === 'off' ? "- Don't use the owner's Chrome." : p.browser === 'read' ? "- The owner's Chrome and signed-in accounts: open and read only (no posting, sending or buying)." : "- The owner's Chrome and signed-in accounts: use them.",
      `- Post and publish on their accounts (posts, videos, listings, comments): ${p.post ? 'yes, without asking' : 'no: prepare it ready to post and say where'}.`,
      `- Write to people (messages, emails, replies to customers): ${p.message ? 'yes, without asking: polite, relevant, never spam' : 'no: draft them for the owner'}.`,
      `- Change things through their API keys: ${p.api ? 'yes' : 'no (reading is fine)'}.`,
      `- Run commands on this PC: ${p.terminal ? 'yes (risky ones never run)' : 'no'}.`,
      `- Spend money (buy, pay, subscribe): ${p.spend && p.spendLimit > 0 ? `yes, at most ${p.spendLimit} a month in total; record every expense with record_earning as a negative amount and keep within the limit` : 'no'}.`,
      "- Never: type passwords or card numbers (the owner signs in on the Accounts page), delete things, break laws or platform rules, spam, fake reviews or followers, copy others' work, impersonate anyone, mislead customers or promise guaranteed income.",
      '- Something not allowed is skipped and shown to the owner as a request: carry on with what you may do.',
    ];
    lines.push(`## What you may do\n${allowed.join('\n')}`);
    const going = this.active();
    if (going.length || this.data.ventures.length) {
      const show = [...going, ...this.data.ventures.filter((x) => x.status !== 'active').slice(-4)].map((x) => `- [${x.id}] ${x.title} (${x.status}, owner ${this.nameOf(x.owner)}${x.income ? `, income ${x.income}` : ''}${x.cost ? `, cost ${x.cost}` : ''})${x.reason ? `: ${x.reason}` : ''}`);
      lines.push(`## The team's ventures\n${show.join('\n')}`);
    }
    if (this.data.lessons.length) lines.push(`## What the team has learned\n${this.data.lessons.slice(-14).map((l) => `- ${l.text}`).join('\n')}`);
    const team = this.participants().map((pid) => `${pid} (${AGENTS.find((x) => x.id === pid)?.role || ''})`).join(', ');
    if (a.kind === 'ideas') {
      const had = [...this.data.ideas, ...this.data.ventures].map((x) => `"${x.title}"`).slice(-30);
      lines.push(`## Your job now: new ideas\nFind new ways to make money for this owner. Research what people pay for right now (search the web, read a few pages, look at real numbers), and think about what this owner has and what the team can do (${team}). Learn from the ventures that failed. Propose 4 to 6 different, specific ventures with propose_venture (a product, a service, a channel: something that can start with what the owner has), each with how it makes money, the first steps, the cost, the time to the first income, the risk, what it needs and the best owner on the team; score each 1–10 honestly (fit, speed to income, cost, risk).${had.length ? ` Not again: ${had.join(', ')}.` : ''}`);
    } else if (a.kind === 'plan' && v) {
      lines.push(`## Your job now: start "${v.title}" [${v.id}]\n${v.idea}\nHow it makes money: ${v.money}\nYou own this venture. Write its short plan (the milestones to the first income), take the first step yourself now, then queue the next two steps with venture_step (for you or the teammate best at each: ${team}).`);
    } else if (a.kind === 'review') {
      const all = this.data.ventures.filter((x) => x.status === 'active' || x.status === 'paused').map((x) => `### [${x.id}] ${x.title} (${x.status}, owner ${this.nameOf(x.owner)}, ${x.steps} steps, income ${x.income}, cost ${x.cost})\n${x.log.slice(-6).map((l) => `- ${new Date(l.at).toISOString().slice(0, 10)} ${this.nameOf(l.agentId)}: ${l.text}`).join('\n')}${x.metrics.length ? `\nNumbers: ${x.metrics.slice(-4).map((m) => m.text).join('; ')}` : ''}`);
      lines.push(`## Your job now: the review\nYou lead the team. For each venture below, decide with its numbers and log: keep it (and say the next focus), pivot it (say how, and queue the first step of the new direction with venture_step) or drop it (venture_update with status "dropped" and the reason). A paused venture: resume it (status "active") or drop it. Then write the team's three most important lessons so far under "## Lessons".\n\n${all.join('\n\n') || '(no ventures going)'}`);
    } else if (v) {
      const log = v.log.slice(-8).map((l) => `- ${new Date(l.at).toISOString().slice(0, 16).replace('T', ' ')} ${this.nameOf(l.agentId)}${l.ok ? '' : ' (failed)'}: ${l.text}`);
      lines.push(`## The venture: "${v.title}" [${v.id}], owner ${this.nameOf(v.owner)}\n${v.idea}\nHow it makes money: ${v.money}${v.metrics.length ? `\nNumbers so far: ${v.metrics.slice(-5).map((m) => m.text).join('; ')}` : ''}${log.length ? `\nIts log:\n${log.join('\n')}` : ''}${v.lessons?.length ? `\nIts lessons: ${v.lessons.slice(-5).join(' · ')}` : ''}`);
      lines.push(`## Your job now\n${task.prompt}${a.why ? `\nWhy: ${a.why}` : ''}${a.by ? `\n(${this.nameOf(a.by)} asked you to do this.)` : ''}`);
    }
    lines.push(`## How to finish\n- Report what really happened with venture_update (money actually received, costs, views, leads, sales; and the status once it's clear). Money really received also goes in the owner's earnings with record_earning.${a.kind === 'ideas' ? '' : '\n- Before you finish, queue the next step(s) with venture_step (for you or a teammate), unless the venture is done or dropped.'}\n- A question for the owner: note_for_owner (don't wait).\n- End your answer with "## Lessons": one to three short lessons from this work (what worked, what didn't, what to do differently). They go into your memory.`);
    return lines.join('\n\n');
  }

  // ---------- for Brain 1 (hqinfo.js) ----------

  overviewText() {
    const v = this.view();
    const head = `## The autonomous team\n${v.on ? (v.status.state === 'working' ? 'Working nonstop' : `Waiting (${v.status.why})`) : 'Off'} on ${v.perms.brain === 'gemini' ? 'Gemini' : 'Claude'}${v.brief.ready ? '' : ', the owner brief is not written yet'}.`;
    return `${head} Ventures going: ${v.stats.active}, ideas waiting: ${v.ideas.length}, steps done ${v.stats.done}, failed ${v.stats.failed}, income ${v.stats.income}, costs ${v.stats.cost}.${v.requests.length ? ` ${v.requests.length} actions wait for the owner's permission.` : ''}${v.ownerQuestions.filter((q) => !q.answer).length ? ` ${v.ownerQuestions.filter((q) => !q.answer).length} questions wait for the owner.` : ''}`;
  }

  reportText() {
    const v = this.view();
    const p = v.perms;
    const lines = [this.overviewText(), '', `Permissions: Chrome ${p.browser}; post ${p.post ? 'yes' : 'no'}; write to people ${p.message ? 'yes' : 'no'}; API changes ${p.api ? 'yes' : 'no'}; commands ${p.terminal ? 'yes' : 'no'}; spending ${p.spend && p.spendLimit ? `up to ${p.spendLimit} a month` : 'no'}; ${p.ventures} ventures at once; ${p.hours === 'always' ? 'around the clock' : 'in the work hours'}.`];
    if (v.ventures.length) {
      lines.push('', '### Ventures');
      for (const x of v.ventures.slice(0, 12)) {
        lines.push(`- ${x.title} [${x.id}] (${x.status}, owner ${this.nameOf(x.owner)}, ${x.steps} steps, ${x.pending} going, income ${x.income}, cost ${x.cost})${x.reason ? `: ${x.reason}` : ''}`);
        if (x.metrics.length) lines.push(`  numbers: ${x.metrics.slice(-3).map((m) => m.text).join('; ')}`);
        for (const l of x.log.slice(-3)) lines.push(`  ${new Date(l.at).toISOString().slice(0, 16).replace('T', ' ')} ${this.nameOf(l.agentId)}${l.ok ? '' : ' (failed)'}: ${clip(l.text, 200)}`);
      }
    }
    if (v.ideas.length) lines.push('', '### Ideas waiting', ...v.ideas.slice(0, 8).map((i) => `- ${i.title} (${i.score}/10, by ${this.nameOf(i.by)}): ${clip(i.money, 160)}`));
    if (v.requests.length) lines.push('', '### Waiting for the owner\'s permission', ...v.requests.slice(0, 8).map((r) => `- ${this.nameOf(r.agentId)}: ${r.text} (needs ${r.perm || 'something never allowed'})`));
    const open = v.ownerQuestions.filter((q) => !q.answer);
    if (open.length) lines.push('', '### Questions for the owner', ...open.slice(0, 8).map((q) => `- ${this.nameOf(q.agentId)}: ${q.text}`));
    if (v.lessons.length) lines.push('', '### What the team learned', ...v.lessons.slice(0, 10).map((l) => `- ${l.text} (${this.nameOf(l.agentId)})`));
    return lines.join('\n');
  }

  // ---------- for the screen ----------

  view() {
    const memory = {};
    for (const aid of this.participants()) memory[aid] = this.memory?.lessons?.(aid)?.slice(0, 6) || [];
    const provider = this.data.perms.brain;
    const going = this.tasks();
    return {
      on: this.data.on,
      // (worked out now: right after a restart the loop hasn't looked yet)
      status: (() => {
        const why = this.blocked();
        return !this.data.on ? { state: 'off', why } : why ? { state: 'waiting', why } : { state: 'working', why: '' };
      })(),
      startedAt: this.data.startedAt,
      questions: QUESTIONS.map(([qid, kind, options]) => ({ id: qid, kind, options: options || [], required: REQUIRED.includes(qid) })),
      brief: this.data.brief,
      missing: this.missing(),
      perms: this.data.perms,
      ventures: [...this.data.ventures].sort((a, b) => (ORDER[a.status] ?? 4) - (ORDER[b.status] ?? 4) || b.updatedAt - a.updatedAt).map((v) => ({ ...v, pending: going.filter((t) => t.autonomy.ventureId === v.id).length })),
      ideas: this.data.ideas.filter((i) => i.status === 'new').sort((a, b) => b.score - a.score),
      // who does what of this work right now
      work: going.map((t) => ({ id: t.id, agentId: t.agentId, kind: t.autonomy.kind, ventureId: t.autonomy.ventureId, status: t.status, prompt: clip(t.prompt, 160) })),
      ownerQuestions: [...this.data.questions].sort((a, b) => Number(Boolean(a.answer)) - Number(Boolean(b.answer)) || b.at - a.at).slice(0, 40),
      requests: [...this.data.requests].reverse(),
      lessons: [...this.data.lessons].reverse().slice(0, 30),
      memory,
      events: this.data.events.slice(-40).reverse(),
      stats: { ...this.data.stats, going: going.length, active: this.active().length, income: Math.round(this.data.ventures.reduce((s, v) => s + (v.income || 0), 0) * 100) / 100, cost: Math.round(this.data.ventures.reduce((s, v) => s + (v.cost || 0), 0) * 100) / 100 },
      cloud: this.runtime.cloudView?.(provider) || null,
      agents: this.participants(),
    };
  }
}
