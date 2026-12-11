// Our own AI: a small language model written for Agent HQ from scratch, which
// lives and learns on this PC only.
//
// It is not the model that does the team's tasks (that stays the big local
// model, Brain 2): a model that can do those can't be trained on a home PC.
// Ours starts knowing nothing and learns from the app's own words and from
// every task the team finishes. What it's for, today:
//
//   - It learns to read and write the team's language, a little more every
//     day the PC has a quiet moment (mind.js, net.js, bpe.js), and grows a
//     size when it has learned what its size can hold.
//   - It has instincts (instinct.js) trained on the team's history, and takes
//     small decisions off the big model's hands so the team gets faster:
//       plan   "Plan or go": a task it's sure is a quick one is answered
//              straight away, without the big model thinking out a plan first
//       ready  "Ready the next agent": while the team is idle, the big model
//              reads the instructions of the agent that works next (the one
//              you're writing to, the one whose task starts soon, or its
//              guess), so that task starts without the wait
//       lane   "Fast lane": with Brain 1 connected, an answer it's sure is
//              fine reaches you at once and Brain 1 checks it afterwards
//     Each job is earned: it watches first, Agent HQ acts on it only once it
//     has been right often enough, and takes the job back when it gets worse.
//   - Its tutor (tutor.js): Brain 1 (Claude or Gemini) or Brain 2 (the local
//     AI) develops it while it runs: asks it something, marks its answer,
//     writes the better one and short lessons it learns from, and picks what
//     it should read.
//   - Once it has read 10 million tokens it becomes Brain 3: a local AI of
//     its own, which the Chat (and any program that speaks the OpenAI way)
//     can talk to, at /own/v1 on Agent HQ's address.
//   - It can be exported as one file (package.js), with a version of it kept
//     at every step it takes, and one from elsewhere imported.
//
// Everything it keeps is in data/own. Nothing of it leaves the PC (an
// export goes where you save it).

import { EventEmitter } from 'node:events';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Job, Logit, OneOf, bucket, features } from './instinct.js';
import { Net } from './net.js';
import { MAX_VERSIONS, ImportError, importedMeta, manifest, modelForHere, packOwn, readOwnPackage, versionOf } from './package.js';
import { fetchUrl, webSearch } from '../tools.js';

const MIND = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mind.js');
const KEEP = 4500; // records of the team's work it learns from (the newest)
const SESSION_MS = 60_000;
const QUIET_MS = Number(process.env.HQ_OWN_QUIET_MS) || 30_000; // the team idle this long before it learns
const DAY = 86400_000;
export const OWN_JOBS = ['plan', 'ready', 'lane'];
export const LEARN_MINUTES = [0, 15, 60, 240, 1440];
export const WEB_PER_DAY = [0, 10, 20, 50];
export const LIBRARY_FEED = [0, 5_000_000, 20_000_000, 50_000_000];
// It becomes Brain 3, a local AI of its own, once it has read this many tokens.
export const BRAIN3_TOKENS = Number(process.env.HQ_BRAIN3_TOKENS) || 10_000_000;
const CHARS_PER_TOKEN = 2.6; // about, for the library's text with its tokenizer
const PAGES_KEEP = 1500; // web pages kept to learn from (the newest)
const PAGE_CHARS = 15_000;
const SELF_READ_EVERY_MS = 10 * 60_000; // it looks something up by itself at most this often
const SURE = { plan: 0.8, lane: 0.85 };
const FINE = 6; // a check of this or more: the answer was fine as it was (not sent back)
const today = () => new Date().toLocaleDateString('sv');
const keyOf = (task) => `${task.id}:${task.runs}`;

// What kind of task it is, in one word.
export function kindOf(task) {
  if (task.training) return 'training';
  if (task.study) return 'study';
  if (task.research) return 'research';
  if (task.team) return 'team';
  if (task.parentId) return 'part';
  if (task.engine) return 'engine';
  if (task.handoffFrom || task.then?.length) return 'chain';
  return 'plain';
}

// A few facts about an answer, for the "is it fine?" instinct.
export function answerFacts(answer, promptLength) {
  const a = String(answer || '');
  const heads = (a.match(/^#{1,4} /gm) || []).length;
  return {
    len: a.length,
    heads,
    table: /^\|.+\|$/m.test(a),
    sources: /^#{1,4} .*(sources|kaynak)/im.test(a) || /https?:\/\//.test(a),
    next: /next steps|sonraki ad[ıi]m/i.test(a),
    blanks: /\[(your|the|insert|company|name|ad[ıi]n)[^\]]{0,30}\]|\{\{[^}]+\}\}|lorem ipsum/i.test(a),
    cut: !/[.!?:)\]|*`"”…]\s*$/.test(a.trim()),
    ratio: promptLength ? a.length / promptLength : 0,
  };
}

const planFacts = (r) => [
  `agent:${r.agent}`, `kind:${r.kind}`, `len:${bucket(r.text.length, [80, 200, 500, 1200, 3000])}`, `lines:${bucket(r.text.split('\n').length, [2, 5, 12])}`,
  r.text.includes('?') ? 'asks' : '', r.files ? 'files' : '', r.web ? 'web' : 'noweb', `fam:${r.fam === null || r.fam === undefined ? 'x' : bucket(r.fam, [3, 4, 5, 6])}`,
];
const laneFacts = (c) => [
  `agent:${c.agent}`, `kind:${c.kind}`, `alen:${bucket(c.stats.len, [200, 600, 1500, 4000, 9000])}`, `heads:${bucket(c.stats.heads, [1, 3, 6])}`,
  c.stats.table ? 'table' : '', c.stats.sources ? 'sources' : '', c.stats.next ? 'next' : '', c.stats.blanks ? 'blanks' : '', c.stats.cut ? 'cut' : '',
  `ratio:${bucket(c.stats.ratio, [1, 4, 12, 40])}`, `steps:${bucket(c.steps || 0, [2, 4, 8, 15])}`, `tools:${bucket(c.tools || 0, [1, 3, 6])}`, c.wrapped ? 'wrapped' : '', c.loops ? 'loops' : '',
];

// What a version or an export is, in a few facts.
const summaryOf = (man) => ({ version: man.version, stage: man.stage, stageName: man.stageName, params: man.params, tokens: man.tokens, val: man.val, savedAt: man.savedAt, why: man.why || '', name: man.name || '' });

export class OwnAI extends EventEmitter {
  constructor({ config, store, dataDir, appRoot, agents, appVersion = '' }) {
    super();
    this.appVersion = appVersion;
    this.swapping = false; // its files are being replaced (an import, going back): no mind meanwhile
    this.config = config;
    this.store = store;
    this.dataDir = dataDir;
    this.appRoot = appRoot;
    this.agents = agents; // ids
    this.dir = path.join(dataDir, 'own');
    this.runtime = null;
    this.child = null;
    this.mindReady = false;
    this.mindView = null;
    this.learning = false;
    this.asked = new Map(); // id -> resolve, for questions to the mind
    this.askId = 0;
    this.idleSince = 0;
    this.restUntil = 0; // the mind said there's nothing new to learn: asked again then
    this.holdUntil = 0; // something measures the PC's speed: no learning meanwhile
    this.teamBusy = false; // the team works or has work waiting (tick): it doesn't learn, read or feed meanwhile
    this.teachPending = 0; // "Teach it now" minutes (ms) kept for when the team is idle again
    this.feedAbort = null; // the library feeding going on (stopped when the team needs the PC)
    this.lastUsed = 0;
    this.pending = new Map(); // task key -> what the instincts said before the task
    this.records = { tasks: [], checks: [], scores: new Map() };
    this.models = { plan: null, lane: null, next: null };
    this.dirty = true;
    this.live = { warmed: null, warming: null, abort: null, signal: null, guess: null, guessedIdle: false };
    this.load();
  }

  attach(runtime) {
    this.runtime = runtime;
  }

  // The bunker's offline library: it reads articles from it too (feedLibrary).
  attachBunker(bunker) {
    this.bunker = bunker;
  }

  libraryFile() {
    return path.join(this.dir, 'library.jsonl');
  }

  // The library articles it has already (their keys), from its file.
  libraryKeys() {
    if (!this.libKeys) {
      this.libKeys = new Set();
      try {
        for (const line of fs.readFileSync(this.libraryFile(), 'utf8').split('\n')) {
          const m = line.match(/^\{"key":"([^"]+)"/);
          if (m) this.libKeys.add(m[1]);
        }
      } catch {
        // none yet
      }
    }
    return this.libKeys;
  }

  // While the team is idle: a few library articles at a time into what it
  // learns from, until it has the amount set (libraryFeed, in tokens). Each
  // article once: a small library is read whole, and then it waits for more
  // (a new pack) instead of reading the same articles again.
  maybeFeedLibrary(now) {
    const want = Number(this.settings.libraryFeed ?? 20_000_000);
    const lib = (this.state.library ||= { chars: 0, docs: 0 });
    if (lib.chars / CHARS_PER_TOKEN > want * 1.02) return void this.trimLibrary(want);
    if (!want || this.feeding || !this.bunker?.ready || now - (this.fedAt || 0) < 4000 || lib.chars / CHARS_PER_TOKEN >= want) return;
    // (where its walk over the library is: when the library changes, a new
    // walk starts, and what it has already isn't taken again)
    const walk = (lib.walk ||= { articles: 0, size: 0, pos: 0, done: false });
    const articles = this.bunker.articles;
    if (walk.done && walk.articles === articles) return; // read whole: until the library changes
    this.feeding = true;
    this.fedAt = now;
    const from = walk.articles === articles && walk.size ? walk.pos : 0;
    const abort = new AbortController();
    this.feedAbort = abort;
    this.bunker.walk(from, 40, { signal: abort.signal })
      .then(({ docs, next, size, stopped }) => {
        // (stopped for the team: the walk stays where it was, and it's read again later)
        if (!size || stopped || abort.signal.aborted) return;
        if (walk.articles !== articles || walk.size !== size) {
          Object.assign(walk, { articles, size, pos: 0, done: false });
          if (from !== 0) return; // (those were places of the old walk)
        }
        walk.pos = next;
        if (next >= size) {
          walk.done = true;
          this.save();
          this.emit('own', {});
        }
        const keys = this.libraryKeys();
        const fresh = docs.filter((d) => !keys.has(d.key) && keys.add(d.key));
        if (!fresh.length) return;
        fs.mkdirSync(this.dir, { recursive: true });
        fs.appendFileSync(this.libraryFile(), fresh.map((d) => JSON.stringify(d)).join('\n') + '\n');
        lib.chars += fresh.reduce((n, d) => n + d.title.length + d.text.length, 0);
        lib.docs += fresh.length;
        lib.at = Date.now();
        this.restUntil = 0; // something new to learn from
        this.save();
        this.emit('own', {});
      })
      .catch(() => {})
      .finally(() => {
        this.feeding = false;
        if (this.feedAbort === abort) this.feedAbort = null;
      });
  }

  // Less to learn from than before (the setting went down): the first articles are kept.
  trimLibrary(want) {
    const lib = this.state.library;
    try {
      if (!want) fs.rmSync(this.libraryFile(), { force: true });
      else {
        const keep = [];
        let chars = 0;
        for (const line of fs.readFileSync(this.libraryFile(), 'utf8').split('\n')) {
          if (!line) continue;
          const n = line.length;
          if ((chars + n) / CHARS_PER_TOKEN > want) break;
          chars += n;
          keep.push(line);
        }
        fs.writeFileSync(`${this.libraryFile()}.tmp`, keep.length ? `${keep.join('\n')}\n` : '');
        fs.renameSync(`${this.libraryFile()}.tmp`, this.libraryFile());
      }
      const kept = want ? fs.readFileSync(this.libraryFile(), 'utf8').split('\n').filter(Boolean) : [];
      this.state.library = { chars: kept.reduce((n, l) => n + l.length, 0), docs: kept.length, at: Date.now() };
      this.libKeys = null; // (read again from the file)
    } catch {
      this.state.library = { chars: 0, docs: 0 };
    }
    void lib;
    this.restUntil = 0;
    this.save();
  }

  get settings() {
    return this.config.data.own || { on: true, learnMinutes: 60, jobs: {} };
  }

  get enabled() {
    return this.settings.on !== false && process.env.HQ_OWN !== 'off';
  }

  jobOn(id) {
    return this.enabled && this.settings.jobs?.[id] !== false;
  }

  // ---------- what it keeps ----------

  load() {
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(path.join(this.dir, 'own.json'), 'utf8'));
    } catch {
      // its first day
    }
    this.state = { days: {}, think: { n: 0, ms: 0 }, check: { n: 0, ms: 0 }, plan: { skipped: { n: 0, sum: 0 }, thought: { n: 0, sum: 0 } }, ...saved };
    this.state.ready = { warms: 0, hits: 0, wrong: 0, unkept: 0, row: 0, savedMs: 0, learned: [], rule: [], backAt: 0, backUntil: 0, backWhy: '', ...(saved.ready || {}) };
    this.jobs = {
      plan: new Job('plan', saved.jobs?.plan, { examples: 20, need: 30, takeAt: 0.9, dropAt: 0.8 }),
      lane: new Job('lane', saved.jobs?.lane, { examples: 30, need: 40, takeAt: 0.95, dropAt: 0.9 }),
    };
    this.mindView = saved.mind || null;
    this.state.webTopics ||= [];
    this.pages = [];
    try {
      for (const line of fs.readFileSync(path.join(this.dir, 'pages.jsonl'), 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const p = JSON.parse(line);
          if (p.t === 'page') this.pages.push({ url: p.url, title: p.title, at: p.at, from: p.from, chars: p.text?.length || 0 });
        } catch {
          // a line cut off by a crash
        }
      }
    } catch {
      // nothing read yet
    }
    let raw = '';
    try {
      raw = fs.readFileSync(path.join(this.dir, 'experience.jsonl'), 'utf8');
    } catch {
      // nothing yet
    }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try {
        this.take(JSON.parse(line));
      } catch {
        // a line cut off by a crash
      }
    }
  }

  take(e) {
    const { tasks, checks, scores } = this.records;
    // (the answers are for the mind, which reads them from the file: not kept in memory here)
    if (e.t === 'task') tasks.push({ ...e, answer: undefined });
    else if (e.t === 'check') checks.push(e);
    else if (e.t === 'review') scores.set(`${e.id}:${e.runs}`, e.score);
    this.dirty = true;
  }

  record(e) {
    this.take(e);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(path.join(this.dir, 'experience.jsonl'), `${JSON.stringify(e)}\n`);
      this.appended = (this.appended || 0) + 1;
      if (this.appended % 200 === 0) this.trim();
    } catch (err) {
      console.warn(`Our own AI couldn't write down what it saw: ${err.message}`);
    }
    this.restUntil = 0; // something new to learn from
  }

  // The file is written anew now and then, with the newest records only.
  trim() {
    const { tasks, checks, scores } = this.records;
    if (tasks.length <= KEEP * 1.2 && checks.length <= KEEP * 1.2) return;
    const name = path.join(this.dir, 'experience.jsonl');
    const lines = fs.readFileSync(name, 'utf8').split('\n').filter(Boolean);
    const keep = { task: KEEP, check: KEEP, review: KEEP * 2 };
    const kept = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const kind = lines[i].match(/^\{"t":"(\w+)"/)?.[1];
      if (!kind || !(keep[kind] > 0)) continue;
      keep[kind] -= 1;
      kept.push(lines[i]);
    }
    fs.writeFileSync(`${name}.tmp`, `${kept.reverse().join('\n')}\n`);
    fs.renameSync(`${name}.tmp`, name);
    tasks.splice(0, Math.max(0, tasks.length - KEEP));
    checks.splice(0, Math.max(0, checks.length - KEEP));
    const have = new Set(tasks.map((t) => `${t.id}:${t.runs}`));
    for (const k of [...scores.keys()]) if (!have.has(k)) scores.delete(k);
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 3000);
    this.saveTimer.unref?.();
  }

  saveNow() {
    clearTimeout(this.saveTimer);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const data = { ...this.state, jobs: { plan: this.jobs.plan.s, lane: this.jobs.lane.s }, mind: this.mindView };
      const tmp = path.join(this.dir, 'own.json.tmp');
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, path.join(this.dir, 'own.json'));
    } catch (err) {
      console.warn(`Our own AI couldn't save its notes: ${err.message}`);
    }
  }

  // ---------- its instincts, learned again when there's something new ----------

  fit() {
    if (!this.dirty) return;
    this.dirty = false;
    const { tasks, checks } = this.records;
    const done = tasks.filter((t) => t.outcome === 'done');
    this.models.plan = done.length >= 8 ? new Logit().fit(done.map((r) => ({ x: features(r.text, planFacts(r)), y: r.quick ? 1 : 0 }))) : null;
    this.jobs.plan.seen(done.length);
    this.models.lane = checks.length >= 12 ? new Logit().fit(checks.map((c) => ({ x: features(c.text, laneFacts(c)), y: c.score >= FINE ? 1 : 0 }))) : null;
    this.jobs.lane.seen(checks.length);
    // who works next: from the tasks the user gave, in their order
    const mine = tasks.filter((t) => t.own);
    const examples = [];
    for (let i = 1; i < mine.length; i++) examples.push({ x: this.nextFeatures(mine.slice(Math.max(0, i - 20), i), mine[i].at), y: mine[i].agent });
    this.models.next = examples.length >= 10 ? new OneOf(this.agents).fit(examples.slice(-600)) : null;
  }

  nextFeatures(before, at) {
    const d = new Date(at);
    const last = before.at(-1)?.agent || '';
    const count = {};
    for (const t of before) count[t.agent] = (count[t.agent] || 0) + 1;
    const often = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a]) => `often:${a}`);
    return features('', [`hour:${d.getHours()}`, `part:${bucket(d.getHours(), [6, 12, 18])}`, `dow:${d.getDay()}`, `last:${last}`, `last2:${last}_${before.at(-2)?.agent || ''}`, ...often], { pairs: false });
  }

  // ---------- its mind (the process that learns) ----------

  mind() {
    if (this.child || !this.enabled || this.swapping) return this.child;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const child = fork(MIND, [this.dataDir, this.appRoot], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: process.env });
      this.child = child;
      this.mindReady = false;
      let said = '';
      child.stderr?.on('data', (d) => {
        said = `${said}${d}`.slice(-2000);
      });
      child.on('message', (m) => this.heard(m));
      child.on('exit', (code) => {
        if (this.child !== child) return;
        this.child = null;
        this.mindReady = false;
        this.learning = false;
        for (const resolve of this.asked.values()) resolve(null);
        this.asked.clear();
        if (code && said.trim()) console.warn(`Our own AI's mind stopped: ${said.trim().split('\n').pop().slice(0, 200)}`);
        this.emit('own', {});
      });
      child.on('error', () => {});
    } catch (err) {
      console.warn(`Our own AI's mind couldn't start: ${err.message}`);
      this.child = null;
    }
    return this.child;
  }

  heard(m) {
    if (m.id && this.asked.has(m.id)) {
      this.asked.get(m.id)(m);
      if (m.part === undefined) this.asked.delete(m.id); // (a piece of an answer: more comes)
      return;
    }
    if (m.view) {
      const grewBefore = this.mindView?.grown ?? null;
      this.mindView = m.view;
      this.promote(m.view);
      // it grew a size: that one is kept as a version
      if (grewBefore !== null && m.view.grown > grewBefore) this.saveVersion('grew').catch((err) => console.warn(`Our own AI couldn't keep a version: ${err.message}`));
    }
    if (m.ready) this.mindReady = true;
    if (m.ev === 'learned') {
      this.learning = false;
      const day = (this.state.days[today()] ||= { learnMs: 0 });
      day.learnMs += m.tokens ? m.ms : 0;
      for (const date of Object.keys(this.state.days).sort().slice(0, -30)) delete this.state.days[date];
      // nothing new to learn at its size: it looks again in half an hour (or when the team has worked)
      if (m.resting) this.restUntil = Date.now() + 30 * 60_000;
      this.save();
    }
    if (m.ev === 'error') console.warn(`Our own AI: ${m.error}`);
    if (m.ev) this.emit('own', { mind: this.mindView });
  }

  ask(cmd, extra = {}, ms = 2000) {
    const child = this.mind();
    if (!child) return Promise.resolve(null);
    this.lastUsed = Date.now();
    return new Promise((resolve) => {
      const id = ++this.askId;
      const timer = setTimeout(() => {
        this.asked.delete(id);
        resolve(null);
      }, ms);
      this.asked.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      try {
        child.send({ cmd, id, ...extra });
      } catch {
        clearTimeout(timer);
        this.asked.delete(id);
        resolve(null);
      }
    });
  }

  // An answer of its own to a question or task, the way it saw the team
  // answer them. onPart gets each piece as it's written. null when its mind
  // can't answer (switched off, or not in time).
  answer(prompt, { turns = [], count = 160, temperature = 0.7, onPart = null, ms = 90_000 } = {}) {
    const child = this.mind();
    if (!child) return Promise.resolve(null);
    this.lastUsed = Date.now();
    return new Promise((resolve) => {
      const id = ++this.askId;
      const timer = setTimeout(() => {
        this.asked.delete(id);
        resolve(null);
      }, ms);
      this.asked.set(id, (m) => {
        if (!m) {
          clearTimeout(timer);
          return resolve(null);
        }
        if (m.part !== undefined) return onPart?.(m.part);
        clearTimeout(timer);
        resolve(m.error ? null : { text: m.text || '', tokens: m.tokens || 0 });
      });
      try {
        child.send({ cmd: 'answer', id, prompt: String(prompt || '').slice(-4000), turns: (Array.isArray(turns) ? turns : []).slice(-8), count, temperature });
      } catch {
        clearTimeout(timer);
        this.asked.delete(id);
        resolve(null);
      }
    });
  }

  // ---------- Brain 3 ----------

  // It has read enough to be Brain 3 (once, until a smaller one is imported).
  promote(view) {
    const tokens = view?.tokens || 0;
    if (tokens >= BRAIN3_TOKENS && !this.state.brain3) {
      this.state.brain3 = { at: Date.now(), tokens, version: view.version || '' };
      this.save();
      this.emit('own', { change: 'brain3' });
      this.saveVersion('brain3').catch(() => {});
    } else if (tokens < BRAIN3_TOKENS && this.state.brain3 && view.importedAt && view.importedAt > this.state.brain3.at) {
      delete this.state.brain3; // (a smaller one came in: it becomes Brain 3 again when it has read enough)
      this.save();
    }
  }

  get isBrain3() {
    return this.enabled && Boolean(this.state.brain3) && (this.mindView?.tokens || 0) >= BRAIN3_TOKENS;
  }

  brain3View() {
    const tokens = this.mindView?.tokens || 0;
    return { at: BRAIN3_TOKENS, tokens, is: this.isBrain3, since: this.state.brain3?.at || 0 };
  }

  // ---------- versions, export and import ----------

  versionsDir() {
    return path.join(this.dir, 'versions');
  }

  // The model in use as files, now: its mind writes a snapshot of it (or,
  // when its mind isn't there, its files on disk are read).
  async snapshotFiles() {
    const read = (name) => fs.readFileSync(path.join(this.dir, name));
    let model = null;
    let meta = null;
    let record = null;
    if (this.mind()) {
      const tmp = path.join(this.dir, `snapshot-${process.pid}-${Date.now()}.bin`);
      const m = await this.ask('snapshot', { to: tmp }, 60_000);
      try {
        if (m?.ok) {
          model = fs.readFileSync(tmp);
          ({ meta, record } = m);
        }
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (!model) {
      let buf;
      try {
        buf = read('model.bin');
      } catch {
        throw new ImportError('own.export.nothing');
      }
      model = Net.fromBuffer(buf).toBuffer({ learning: false });
      try {
        record = JSON.parse(read('mind.json').toString('utf8'));
      } catch {
        record = {};
      }
      record = { ...record, next: null };
      const v = this.mindView || {};
      meta = { bornAt: record.bornAt, stage: record.stage || 0, stageName: v.stageName, params: v.params, vocab: 1024, context: v.context, tokens: (record.tokensBefore || 0) + (record.tokens || 0), val: record.bestVal ?? record.val ?? null, version: versionOf(record), sample: record.sample || '' };
    }
    return { files: { 'tokenizer.json': read('tokenizer.json'), 'model.bin': model, 'mind.json': Buffer.from(JSON.stringify(record)) }, meta };
  }

  // Keeps a version of it as it is now (the newest MAX_VERSIONS are kept).
  async saveVersion(why = 'saved') {
    if (this.savingVersion) await this.savingVersion.catch(() => {});
    const run = (async () => {
      const { files, meta } = await this.snapshotFiles();
      const man = manifest(meta, files, { why, app: this.appVersion });
      const id = `${Date.now().toString(36)}-${String(man.version).replace(/\W/g, '-')}`;
      const dir = path.join(this.versionsDir(), id);
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
      fs.writeFileSync(path.join(dir, 'own-ai.json'), JSON.stringify(man, null, 2));
      for (const old of this.versions().slice(MAX_VERSIONS)) fs.rmSync(path.join(this.versionsDir(), old.id), { recursive: true, force: true });
      this.emit('own', {});
      return { id, ...summaryOf(man) };
    })();
    this.savingVersion = run;
    try {
      return await run;
    } finally {
      if (this.savingVersion === run) this.savingVersion = null;
    }
  }

  // The versions kept, the newest first.
  versions() {
    let ids = [];
    try {
      ids = fs.readdirSync(this.versionsDir());
    } catch {
      return [];
    }
    const out = [];
    for (const id of ids) {
      try {
        const man = JSON.parse(fs.readFileSync(path.join(this.versionsDir(), id, 'own-ai.json'), 'utf8'));
        out.push({ id, ...summaryOf(man), bytes: fs.statSync(path.join(this.versionsDir(), id, 'model.bin')).size });
      } catch {
        // a version cut off while it was written
      }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }

  versionFiles(id) {
    if (!/^[\w-]{1,80}$/.test(String(id))) throw new ImportError('own.version.notFound');
    const dir = path.join(this.versionsDir(), id);
    const files = {};
    try {
      for (const name of fs.readdirSync(dir)) files[name] = fs.readFileSync(path.join(dir, name));
    } catch {
      throw new ImportError('own.version.notFound');
    }
    return files;
  }

  // One file to take it elsewhere: the model in use now (id ''), or a kept
  // version. withLessons: its tutor's lessons come along.
  async exportZip({ id = '', withLessons = false, name = '' } = {}) {
    let files;
    let meta;
    if (id) {
      files = this.versionFiles(id);
      meta = JSON.parse(files['own-ai.json'].toString('utf8'));
      delete files['own-ai.json'];
    } else ({ files, meta } = await this.snapshotFiles());
    if (withLessons) {
      try {
        files['lessons.jsonl'] = fs.readFileSync(path.join(this.dir, 'lessons.jsonl'));
      } catch {
        // no lessons yet
      }
    }
    const man = manifest(meta, files, { name, app: this.appVersion, why: id ? meta.why : 'export', withLessons: Boolean(files['lessons.jsonl']) });
    return { zip: packOwn({ 'own-ai.json': Buffer.from(JSON.stringify(man, null, 2)), ...files }), manifest: man };
  }

  // Waits until its mind has written what it learned and gone.
  stopAndWait(ms = 20_000) {
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // gone
        }
        resolve();
      }, ms);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      this.stop();
    });
  }

  // Another model takes its place (an import, or going back to a version):
  // the one in use is kept as a version first, so you can go back to it.
  async useFiles(pkg, { from = '', why = 'import' } = {}) {
    if (this.swapping) throw new ImportError('own.import.busy');
    // (a model that has learned something: on disk, or only in its mind so far)
    if ((this.mindView?.tokens || 0) > 0 || fs.existsSync(path.join(this.dir, 'model.bin'))) await this.saveVersion(why === 'restore' ? 'beforeRestore' : 'beforeImport');
    this.swapping = true;
    try {
      this.pause();
      this.live.abort?.abort();
      await this.stopAndWait();
      fs.mkdirSync(this.dir, { recursive: true });
      const write = (name, data) => {
        fs.writeFileSync(path.join(this.dir, `${name}.tmp`), data);
        fs.renameSync(path.join(this.dir, `${name}.tmp`), path.join(this.dir, name));
      };
      write('tokenizer.json', pkg.files['tokenizer.json']);
      write('model.bin', modelForHere(pkg.net));
      write('mind.json', JSON.stringify(importedMeta(pkg, { from })));
      fs.rmSync(path.join(this.dir, 'model-next.bin'), { force: true });
      if (pkg.files['lessons.jsonl']) this.mergeLessons(pkg.files['lessons.jsonl']);
      this.state.imported = { at: Date.now(), from: String(from).slice(0, 120), version: pkg.manifest.version, why };
      // (what it is, until its mind says more)
      const man = pkg.manifest;
      this.mindView = { bornAt: man.bornAt, stage: pkg.stage, stageName: man.stageName, stages: 6, params: man.params, tokens: man.tokens, version: man.version, evals: [], val: null, firstVal: null, docs: {}, importedAt: Date.now(), importedFrom: String(from).slice(0, 120), grown: (pkg.mind?.grown || []).length };
      this.restUntil = 0;
      this.saveNow();
    } finally {
      this.swapping = false;
    }
    this.reload();
    this.mind(); // (it starts again with the new files, and says what it is when it's ready)
    this.emit('own', {});
    return summaryOf(pkg.manifest);
  }

  async importZip(buf, { name = '' } = {}) {
    const pkg = readOwnPackage(buf);
    return this.useFiles(pkg, { from: name || pkg.manifest.name, why: 'import' });
  }

  async restoreVersion(id) {
    const pkg = readOwnPackage(this.versionFiles(id));
    return this.useFiles(pkg, { from: `${pkg.manifest.version}`, why: 'restore' });
  }

  deleteVersion(id) {
    this.versionFiles(id); // (it must be one)
    fs.rmSync(path.join(this.versionsDir(), id), { recursive: true, force: true });
    this.emit('own', {});
    return true;
  }

  // Lessons that came with an import: the ones not here yet are added.
  mergeLessons(buf) {
    const file = path.join(this.dir, 'lessons.jsonl');
    let have = new Set();
    try {
      have = new Set(fs.readFileSync(file, 'utf8').split('\n').map((l) => l.match(/"id":"([\w-]+)"/)?.[1]).filter(Boolean));
    } catch {
      // none yet
    }
    const add = buf.toString('utf8').split('\n').filter((l) => {
      const id = l.match(/"id":"([\w-]+)"/)?.[1];
      return id && !have.has(id) && /^\{"t":"lesson"/.test(l);
    });
    if (add.length) {
      fs.appendFileSync(file, `${add.join('\n')}\n`);
      const t = (this.state.tutor ||= {});
      t.count = (t.count || 0) + add.length;
      this.save();
    }
    return add.length;
  }

  // How surprising a task's text is to it (lower: more like what the team does). null when it can't say in time.
  async familiarity(text) {
    if (!this.mindReady || this.learning) {
      this.mind(); // there for the next one
      return null;
    }
    const m = await this.ask('score', { text: String(text).slice(0, 600) }, 250);
    return m && Number.isFinite(m.loss) ? Math.round(m.loss * 100) / 100 : null;
  }

  // A few words of its own ("what it writes now").
  async say(start = '') {
    const m = await this.ask('say', { start: String(start).slice(0, 200), count: 48 }, 8000);
    return m?.text || '';
  }

  learnedToday() {
    return this.state.days[today()]?.learnMs || 0;
  }

  budgetLeft() {
    const minutes = Number(this.settings.learnMinutes ?? 60);
    return Math.max(0, minutes * 60_000 - this.learnedToday());
  }

  // Learn now, for up to ms (the "Teach it now" button: outside the day's budget).
  learn(ms = SESSION_MS) {
    if (this.busyNow() || Date.now() < this.holdUntil) return false; // the team needs the PC (or its speed is measured)
    const child = this.mind();
    if (!child || this.learning) return false;
    this.learning = true;
    this.lastUsed = Date.now();
    try {
      child.send({ cmd: 'learn', ms });
    } catch {
      this.learning = false;
      return false;
    }
    this.emit('own', {});
    return true;
  }

  // Stops learning: the mind ends the step in hand (and its cores' share of
  // it) and starts no new one; "learning" goes false when it says it stopped.
  // The rest of a "Teach it now" is kept for when the team is idle again.
  pause() {
    if (this.learning && this.child) {
      try {
        this.child.send({ cmd: 'pause' });
      } catch {
        // gone already
      }
    }
    const left = (this.teachUntil || 0) - Date.now();
    if (left > 1000) this.teachPending = Math.max(this.teachPending || 0, left);
    this.teachUntil = 0;
  }

  // Does the team need the PC now? (tick says it every second; a task that
  // was just added or started counts before the next tick)
  busyNow() {
    const r = this.runtime;
    return this.teamBusy || Boolean(r && (r.running?.size || r.improving));
  }

  // Something is measuring the PC's speed: it keeps still for a while.
  hold(ms = 120_000) {
    this.holdUntil = Date.now() + ms;
    this.pause();
  }

  // "Teach it now": it learns for these minutes, as long as the team stays idle.
  // While the team works (or the PC's speed is measured) it's kept: it
  // starts once the team has been idle for QUIET_MS (tick). → true | 'queued' | false
  teach(minutes = 5) {
    if (!this.enabled) return false;
    const ms = Math.min(60, Math.max(1, minutes)) * 60_000;
    this.restUntil = 0;
    if (this.busyNow() || Date.now() < this.holdUntil) {
      this.teachPending = ms;
      this.teachUntil = 0;
      this.emit('own', {});
      return 'queued';
    }
    this.teachPending = 0;
    this.teachUntil = Date.now() + ms;
    return this.learn(Math.min(SESSION_MS, ms)) || this.learning;
  }

  // Every second, from the runtime: idle = nothing of the team runs or waits.
  // When the team needs the PC (a task runs or waits, an improvement, the
  // speed measured), this alone stops all of its own work at once: learning
  // (pause), its reading on the web, the library feeding, and the tutor's
  // question to the local AI (tutor.tick). It starts again after QUIET_MS idle.
  tick(idle) {
    const now = Date.now();
    if (!this.enabled) {
      this.teachPending = 0;
      if (this.child) this.stop();
      return;
    }
    this.teamBusy = !idle;
    this.tutor?.tick(idle, now, this.idleSince);
    if (!idle) {
      if (this.learning || now < (this.teachUntil || 0)) this.pause();
      this.webReading?.abort(); // (its own reading and the tutor's; a page the user gave it is read anyway)
      this.feedAbort?.abort(); // before the next article is read
      this.idleSince = 0;
      this.live.guessedIdle = false;
      return;
    }
    if (!this.idleSince) {
      this.idleSince = now;
      this.guess(now);
    }
    this.maybeWarm(now);
    if (now - this.idleSince >= QUIET_MS) this.maybeReadWeb(now);
    if (now - this.idleSince >= QUIET_MS) this.maybeFeedLibrary(now);
    if (this.learning || now < this.holdUntil || this.swapping || this.tutor?.busy?.who === 'local') return;
    // "Teach it now" pressed while the team worked (or cut short by it): now that it's been idle a while
    if (this.teachPending && now - this.idleSince >= QUIET_MS) {
      this.teachUntil = now + this.teachPending;
      this.teachPending = 0;
      this.restUntil = 0;
    }
    const teaching = now < (this.teachUntil || 0);
    if (teaching) return void this.learn(Math.min(SESSION_MS, this.teachUntil - now));
    if (now - this.idleSince >= QUIET_MS && now >= this.restUntil && this.budgetLeft() > 1000) return void this.learn(Math.min(SESSION_MS, this.budgetLeft()));
    // nothing to do for a while: the mind's process rests too (it comes back when needed)
    if (this.child && this.mindReady && now - this.lastUsed > 5 * 60_000 && now - this.idleSince > 5 * 60_000) this.stop();
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.mindReady = false;
    this.learning = false;
    if (!child) return;
    try {
      child.send({ cmd: 'exit' });
    } catch {
      // gone already
    }
    // (it writes what it learned first; a big model takes a moment)
    setTimeout(() => child.kill(), 8000).unref?.();
  }

  shutdown() {
    this.live.abort?.abort();
    this.webReading?.abort();
    this.saveNow();
    this.stop();
  }

  // Its files were replaced (a backup was restored): it starts from what's there now.
  reload() {
    clearTimeout(this.saveTimer);
    this.stop();
    this.pending.clear();
    this.records = { tasks: [], checks: [], scores: new Map() };
    this.dirty = true;
    this.load();
    this.emit('own', {});
  }

  // ---------- what it reads on the web ----------

  get webOn() {
    return this.enabled && this.settings.web !== false && !this.config.data.offline;
  }

  pagesToday(from = null) {
    const day = this.state.days[today()]?.pages || {};
    return from ? day[from] || 0 : Object.values(day).reduce((a, b) => a + b, 0);
  }

  // A page to learn from (the text of a page an agent read, or one it read itself).
  // from: 'team' | 'self' | 'you'. Returns the page kept, or null.
  readPage({ url, title = '', text = '' }, from = 'team') {
    if (!this.enabled || (from !== 'you' && !this.webOn)) return null;
    const body = String(text || '').replace(/\n?…\[truncated\]\s*$/, '').trim();
    if (!/^https?:\/\//i.test(String(url || '')) || body.length < 300) return null;
    // the same page within a week: nothing new
    if (this.pages.some((p) => p.url === url && Date.now() - p.at < 7 * DAY)) return null;
    const page = { t: 'page', at: Date.now(), url: String(url).slice(0, 500), title: String(title || '').slice(0, 200), from, text: body.slice(0, PAGE_CHARS) };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(path.join(this.dir, 'pages.jsonl'), `${JSON.stringify(page)}\n`);
    } catch (err) {
      console.warn(`Our own AI couldn't keep a page it read: ${err.message}`);
      return null;
    }
    this.pages.push({ url: page.url, title: page.title, at: page.at, from, chars: page.text.length });
    if (this.pages.length > PAGES_KEEP * 1.2) this.trimPages();
    const day = (this.state.days[today()] ||= { learnMs: 0 });
    day.pages ||= {};
    day.pages[from] = (day.pages[from] || 0) + 1;
    this.restUntil = 0; // something new to learn from
    this.save();
    this.emit('own', {});
    return page;
  }

  // The output of the fetch_url tool ("URL: …\nTitle: …\n\ntext"), as a page.
  readToolPage(output, from = 'team') {
    const m = String(output || '').match(/^URL: (\S+)\nTitle: ([^\n]*)\n\n([\s\S]*)$/);
    return m ? this.readPage({ url: m[1], title: m[2], text: m[3] }, from) : null;
  }

  trimPages() {
    const name = path.join(this.dir, 'pages.jsonl');
    try {
      const lines = fs.readFileSync(name, 'utf8').split('\n').filter(Boolean).slice(-PAGES_KEEP);
      fs.writeFileSync(`${name}.tmp`, `${lines.join('\n')}\n`);
      fs.renameSync(`${name}.tmp`, name);
      this.pages = this.pages.slice(-PAGES_KEEP);
    } catch (err) {
      console.warn(`Our own AI couldn't tidy its pages: ${err.message}`);
    }
  }

  // Reads a page (url) or looks a topic up and reads the top pages (topic).
  // Returns { pages: [{ url, title, chars }], found } (found: pages the search gave).
  async readWeb({ url = '', topic = '' }, { from = 'you', signal } = {}) {
    if (this.config.data.offline) throw new Error('own.offline');
    const d = this.config.data;
    const search = { provider: d.searchProvider, key: d.searchProvider === 'brave' ? d.braveApiKey : d.tavilyApiKey };
    const sig = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(90_000)]);
    let urls = [];
    if (url) urls = [url];
    else {
      const found = await webSearch({ query: String(topic).slice(0, 200) }, { signal: sig, search });
      urls = [...found.matchAll(/^ {3}(https?:\/\/\S+)$/gm)].map((m) => m[1]).slice(0, from === 'self' ? 2 : 3);
    }
    const got = await Promise.allSettled(urls.map((u) => fetchUrl({ url: u }, { signal: sig })));
    const pages = [];
    for (const r of got) {
      if (r.status !== 'fulfilled') continue;
      const page = this.readToolPage(r.value, from);
      if (page) pages.push({ url: page.url, title: page.title, chars: page.text.length });
    }
    return { pages, found: urls.length };
  }

  // While the team is idle: it looks up what the team works on (a few pages a day).
  maybeReadWeb(now) {
    if (!this.webOn || this.webReading || !this.runtime) return;
    const perDay = Number(this.settings.webPerDay ?? 20);
    if (!perDay || this.pagesToday('self') >= perDay || now - (this.state.webAt || 0) < SELF_READ_EVERY_MS) return;
    // the newest task of the user's it hasn't looked up yet: its first line is the topic
    const used = new Set(this.state.webTopics);
    const rec = this.records.tasks.findLast((t) => t.own && t.outcome === 'done' && !used.has(`${t.id}`));
    if (!rec) return;
    const topic = String(rec.text).split('\n').find((l) => l.trim().length > 8)?.replace(/[#*`>_[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    const key = `${rec.id}`;
    const lastAt = this.state.webAt || 0;
    this.state.webTopics = [...this.state.webTopics, key].slice(-300);
    this.state.webAt = now;
    if (!topic) return;
    const abort = new AbortController();
    this.webReading = abort;
    // stopped because the team needs the PC before a page was read: the topic
    // isn't used up, it's looked up the next time the team is idle a while
    const putBack = () => {
      this.state.webTopics = this.state.webTopics.filter((k) => k !== key);
      this.state.webAt = lastAt;
    };
    this.readWeb({ topic }, { from: 'self', signal: abort.signal })
      .then((r) => {
        if (abort.signal.aborted && !r.pages.length) return void putBack();
        this.state.webLast = { at: Date.now(), topic, pages: r.pages.length };
        this.save();
      })
      .catch(() => {
        if (abort.signal.aborted) putBack();
      })
      .finally(() => {
        if (this.webReading === abort) this.webReading = null;
        this.emit('own', {});
      });
  }

  // ---------- job: plan or go ----------

  // Before a task starts. Returns { quick }: true = our AI is sure it's a quick
  // one and has earned the say, so the big model answers without planning first.
  async before(task, { files = 0, web = false } = {}) {
    if (!this.enabled) return {};
    this.live.abort?.abort(); // the local AI is needed now
    this.webReading?.abort(); // and so is the connection
    this.pause(); // and so is the PC: no learning while the team works
    this.scoreGuess(task);
    const fam = await this.familiarity(task.prompt);
    this.fit();
    const rec = { agent: task.agentId, kind: kindOf(task), text: String(task.prompt).slice(0, 2000), files: files > 0, web, fam };
    const p = this.models.plan ? this.models.plan.prob(features(rec.text, planFacts(rec))) : null;
    const sure = p !== null && p >= SURE.plan;
    const quick = sure && this.jobs.plan.doing && this.jobOn('plan');
    this.pending.set(keyOf(task), { rec, p, sure, quick, at: Date.now() });
    if (this.pending.size > 200) this.pending.delete(this.pending.keys().next().value);
    return { quick };
  }

  // After the big model's first step of a task: did it think, how long did it read.
  first(task, info) {
    if (!this.enabled) return;
    const p = this.pending.get(keyOf(task));
    if (p) p.first = info;
    this.judgeWarm(task, info);
  }

  // A task ended: what our AI learns from it.
  after(task, outcome) {
    if (!this.enabled) return;
    const key = keyOf(task);
    const p = this.pending.get(key);
    this.pending.delete(key);
    if (!p || !task.prompt) return;
    const tools = (task.log || []).filter((e) => e.kind === 'tool' && e.t >= (task.startedAt || 0)).length;
    const steps = task.perf?.steps || 0;
    const answer = outcome === 'done' ? String(task.result || '') : '';
    const quick = outcome === 'done' && steps <= 1 && tools === 0 && answer.length <= 2500;
    const first = p.first || {};
    const skipped = Boolean(first.skippedPlan);
    this.record({
      t: 'task', at: Date.now(), id: task.id, runs: task.runs, outcome, ...p.rec, answer: answer.slice(0, 6000), steps, tools, quick,
      thought: Boolean(first.thought), thinkMs: first.thinkMs || 0, skipped, own: task.from === 'you' && !task.training && !task.study && !task.engine && !task.parentId,
    });
    if (outcome !== 'done') return void this.save();
    // how long planning takes on a quick task (what skipping it saves)
    if (quick && first.thought && first.thinkMs > 0) {
      this.state.think.n += 1;
      this.state.think.ms += first.thinkMs;
    }
    if (p.sure) {
      const change = this.jobs.plan.score(quick);
      if (change) this.emit('own', { job: 'plan', change });
    }
    if (skipped) this.jobs.plan.did(this.state.think.n ? this.state.think.ms / this.state.think.n : 0);
    this.save();
    this.emit('own', {});
  }

  // A review of finished work (by Brain 1 or the agent itself): did the work get
  // worse where planning was skipped? Then the job goes back.
  reviewed(entry) {
    if (!this.enabled || entry.failed || !entry.score) return;
    const key = `${entry.taskId}:${entry.runs}`;
    this.record({ t: 'review', at: Date.now(), id: entry.taskId, runs: entry.runs, score: entry.score });
    const rec = this.records.tasks.findLast((t) => `${t.id}:${t.runs}` === key);
    if (!rec || !rec.quick) return;
    const side = rec.skipped ? this.state.plan.skipped : rec.thought ? this.state.plan.thought : null;
    if (!side) return;
    side.n += 1;
    side.sum += entry.score;
    const { skipped, thought } = this.state.plan;
    if (this.jobs.plan.doing && skipped.n >= 8 && thought.n >= 8 && skipped.sum / skipped.n < thought.sum / thought.n - 1) {
      this.jobs.plan.handBack('scores', { forMs: 14 * DAY });
      this.state.plan.skipped = { n: 0, sum: 0 };
      this.emit('own', { job: 'plan', change: 'back' });
    }
    this.save();
  }

  // ---------- job: the fast lane past Brain 1's check ----------

  // An answer is finished and Brain 1 would check it now. true = our AI is sure
  // it's fine and has earned the say: it goes to the user at once, checked after.
  lane(task, answer, { steps = 0, tools = 0, wrapped = false, loops = false } = {}) {
    if (!this.enabled) return false;
    this.fit();
    const c = { agent: task.agentId, kind: kindOf(task), text: String(task.prompt).slice(0, 600), stats: answerFacts(answer, String(task.prompt).length), steps, tools, wrapped, loops };
    const p = this.models.lane ? this.models.lane.prob(features(c.text, laneFacts(c))) : null;
    const sure = p !== null && p >= SURE.lane;
    const fast = sure && this.jobs.lane.doing && this.jobOn('lane');
    const entry = this.pending.get(keyOf(task)) || {};
    this.pending.set(keyOf(task), { ...entry, lane: { c, p, sure, fast } });
    if (fast) this.jobs.lane.did(this.state.check.n ? this.state.check.ms / this.state.check.n : 0);
    return fast;
  }

  // Brain 1 checked an answer (before the user saw it, taking ms, or afterwards).
  checked(task, answer, score, { ms = 0, steps = 0, tools = 0 } = {}) {
    if (!this.enabled || !(score >= 1)) return;
    const key = keyOf(task);
    const held = this.pending.get(key)?.lane || this.late?.get(key);
    this.late?.delete(key);
    const c = held?.c || { agent: task.agentId, kind: kindOf(task), text: String(task.prompt).slice(0, 600), stats: answerFacts(answer, String(task.prompt).length), steps, tools };
    this.record({ t: 'check', at: Date.now(), id: task.id, runs: task.runs, ...c, score });
    if (ms > 0) {
      this.state.check.n += 1;
      this.state.check.ms += ms;
    }
    if (held?.sure) {
      const change = this.jobs.lane.score(score >= FINE);
      if (change) this.emit('own', { job: 'lane', change });
    }
    const p = this.pending.get(key);
    if (p) delete p.lane;
    this.save();
  }

  // (a fast-laned answer is checked later: what was guessed about it is kept until then)
  keepForLater(task) {
    const lane = this.pending.get(keyOf(task))?.lane;
    if (!lane) return;
    this.late ||= new Map();
    this.late.set(keyOf(task), lane);
    if (this.late.size > 300) this.late.delete(this.late.keys().next().value);
  }

  // ---------- job: ready the next agent ----------

  // The user is writing a task for this agent.
  signal(agentId) {
    if (!this.jobOn('ready') || !this.agents.includes(agentId)) return;
    this.live.signal = { agentId, at: Date.now() };
  }

  readyBack() {
    return Date.now() < (this.state.ready.backUntil || 0);
  }

  // The team just went idle: who works next? (its own guess, and the simple rule "the same agent again")
  guess(now) {
    this.fit();
    const mine = this.records.tasks.filter((t) => t.own);
    if (!mine.length) return void (this.live.guess = null);
    const rule = mine.at(-1).agent;
    const best = this.models.next ? this.models.next.best(this.nextFeatures(mine.slice(-20), now)) : null;
    this.live.guess = { rule, learned: best?.label || '', p: best?.p || 0 };
  }

  // A task of the user's starts: was the guess right?
  scoreGuess(task) {
    const g = this.live.guess;
    this.live.guess = null;
    if (!g || task.from !== 'you' || task.training || task.study || task.engine || task.parentId) return;
    const r = this.state.ready;
    r.rule = [...r.rule, g.rule === task.agentId ? 1 : 0].slice(-60);
    if (g.learned) r.learned = [...r.learned, g.learned === task.agentId ? 1 : 0].slice(-60);
  }

  // Who to make ready now: { agentId, task, why } or null.
  target(now) {
    const s = this.live.signal;
    if (s && now - s.at < 120_000) return { agentId: s.agentId, task: null, why: 'typing' };
    const soon = [...this.store.tasks.values()].filter((t) => t.status === 'queued' && t.nextRunAt > now && t.nextRunAt - now < 180_000).sort((a, b) => a.nextRunAt - b.nextRunAt)[0];
    if (soon) return { agentId: soon.agentId, task: soon, why: 'soon' };
    const g = this.live.guess;
    if (!g || this.live.guessedIdle || now - this.idleSince < 5000) return null;
    const share = (h) => (h.length >= 15 ? h.reduce((a, b) => a + b, 0) / h.length : 0);
    const r = this.state.ready;
    const [learned, rule] = [share(r.learned), share(r.rule)];
    // its own guess when that has been right more often than the simple rule; neither when both are mostly wrong
    if (g.learned && learned >= 0.4 && learned >= rule) return { agentId: g.learned, task: null, why: 'guess' };
    if (rule >= 0.4) return { agentId: g.rule, task: null, why: 'guess' };
    return null;
  }

  maybeWarm(now) {
    if (!this.jobOn('ready') || this.readyBack() || this.live.warming || !this.runtime?.canWarm()) return;
    const t = this.target(now);
    if (!t) return;
    const w = this.live.warmed;
    if (w && w.agentId === t.agentId && now - w.at < 10 * 60_000) return; // ready already
    if (t.why === 'guess') this.live.guessedIdle = true;
    if (t.why === 'typing') this.live.signal = null;
    const abort = new AbortController();
    this.live.abort = abort;
    this.live.warming = this.runtime.warm(t.agentId, t.task, abort.signal)
      .then((r) => {
        if (!r || abort.signal.aborted) return;
        this.live.warmed = { agentId: t.agentId, at: Date.now(), tokens: r.tokens, ms: r.ms, why: t.why };
        this.state.ready.warms += 1;
        this.save();
        this.emit('own', {});
      })
      .catch(() => {})
      .finally(() => {
        this.live.warming = null;
        if (this.live.abort === abort) this.live.abort = null;
      });
  }

  // The first step of a task: had the local AI kept what it read ahead for this agent?
  judgeWarm(task, info) {
    const w = this.live.warmed;
    this.live.warmed = null; // whatever was kept ready, this task has taken its place
    if (!w || Date.now() - w.at > 30 * 60_000 || !w.tokens || !info?.promptTokens) return;
    const r = this.state.ready;
    if (w.agentId !== task.agentId) {
      r.wrong += 1;
      return void this.save();
    }
    // kept: the task's first step read (much) less than the instructions alone are long,
    // or took (much) less time than reading that many tokens takes
    const own = (info.userChars || 0) / 3;
    const kept = info.promptTokens <= 0.5 * w.tokens + 1.5 * own || (info.promptMs > 0 && info.promptMs <= 0.5 * info.promptTokens * (w.ms / w.tokens));
    if (kept) {
      r.hits += 1;
      r.row = 0;
      r.savedMs += Math.round(w.ms);
    } else {
      r.unkept += 1;
      r.row += 1;
      // five times in a row the local AI app didn't keep it: no use (asked again in a week)
      if (r.row >= 5) Object.assign(r, { backAt: Date.now(), backUntil: Date.now() + 7 * DAY, backWhy: 'unkept', row: 0 });
    }
    this.save();
    this.emit('own', {});
  }

  // ---------- what the screens show ----------

  view() {
    const s = this.settings;
    const r = this.state.ready;
    const share = (h) => (h.length ? Math.round((h.reduce((a, b) => a + b, 0) / h.length) * 100) : null);
    const done = this.records.tasks.filter((t) => t.outcome === 'done').length;
    const plan = { ...this.jobs.plan.view(), on: s.jobs?.plan !== false, examples: done, perMs: this.state.think.n ? Math.round(this.state.think.ms / this.state.think.n) : 0 };
    const lane = { ...this.jobs.lane.view(), on: s.jobs?.lane !== false, examples: this.records.checks.length, perMs: this.state.check.n ? Math.round(this.state.check.ms / this.state.check.n) : 0 };
    const ready = {
      id: 'ready', on: s.jobs?.ready !== false, phase: this.readyBack() ? 'back' : 'doing', backWhy: r.backWhy, backAt: r.backAt, acted: r.warms, hits: r.hits, wrong: r.wrong, unkept: r.unkept, savedMs: r.savedMs,
      guessRight: share(r.learned), ruleRight: share(r.rule), guesses: r.learned.length, now: this.live.warmed ? { agentId: this.live.warmed.agentId, why: this.live.warmed.why } : null,
    };
    return {
      on: this.enabled,
      brain3: this.brain3View(),
      tutor: this.tutor ? this.tutor.view() : null,
      versions: this.versions().slice(0, MAX_VERSIONS),
      imported: this.state.imported || null,
      learnMinutes: Number(s.learnMinutes ?? 60),
      mind: this.mindView,
      learning: this.learning,
      teaching: Date.now() < (this.teachUntil || 0),
      teachQueued: this.teachPending ? Math.round(this.teachPending / 60_000) : 0, // minutes kept for when the team is idle
      learnedTodayMs: this.learnedToday(),
      tasks: this.records.tasks.length,
      checks: this.records.checks.length,
      jobs: [plan, ready, lane],
      savedMs: plan.savedMs + ready.savedMs + lane.savedMs,
      library: {
        feed: Number(s.libraryFeed ?? 20_000_000),
        has: Boolean(this.bunker?.ready),
        tokens: Math.round((this.state.library?.chars || 0) / CHARS_PER_TOKEN),
        docs: this.state.library?.docs || 0,
        whole: Boolean(this.state.library?.walk?.done), // it has read what the library has
      },
      web: {
        on: s.web !== false,
        offline: Boolean(this.config.data.offline),
        perDay: Number(s.webPerDay ?? 20),
        pages: this.pages.length,
        today: { team: this.pagesToday('team'), self: this.pagesToday('self'), you: this.pagesToday('you'), tutor: this.pagesToday('tutor') },
        reading: Boolean(this.webReading),
        last: this.state.webLast || null,
        latest: this.pages.slice(-6).reverse().map(({ url, title, at, from }) => ({ url, title, at, from })),
      },
    };
  }
}
