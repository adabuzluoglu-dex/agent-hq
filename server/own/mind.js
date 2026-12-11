// Our own AI's mind: a process of its own that learns in the background.
//
// Agent HQ starts it (own/index.js) and talks to it with messages:
//   { cmd: 'learn', ms }        learn for up to this long (or until 'pause')
//   { cmd: 'pause' }            stop learning now (a task started)
//   { cmd: 'score', id, text }  how surprising is this text to it? -> { id, loss }
//   { cmd: 'say', id, start }   write a few words on from a start -> { id, text }
//   { cmd: 'answer', id, prompt, turns, count }   answer a question or task,
//                               the way it saw the team answer them, after the
//                               conversation so far (turns: [{ q, a }]) ->
//                               { id, part } as it writes, then { id, text, tokens }
//   { cmd: 'snapshot', id, to } write the model in use (without what it needs
//                               to go on learning) to a file, for an export or
//                               a version -> { id, ok, meta }
//   { cmd: 'state' }            -> { ev: 'state', view }
//   { cmd: 'exit' }
// and it reports { ev: 'progress' | 'learned' | 'state' | 'error', ... }.
//
// What it learns from, all of it on this PC:
//   - the app's own words (the readme, the interface texts in every language,
//     the agents' descriptions): its first lessons in the user's languages
//   - the team's finished work (experience.jsonl): each task and the answer
//     the big local model wrote for it. The more the team works, the more it
//     has to learn from.
//   - its tutor's lessons (lessons.jsonl, own/tutor.js): Brain 1 or Brain 2
//     marks what it wrote and writes the better answer, and short lessons.
// Its files (in data/own): tokenizer.json, model.bin (+ model-next.bin while a
// bigger one grows), mind.json.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { Net, STAGES, flopsPerToken, paramCount, rng, surprise, write } from './net.js';
import { MARKS, Tokenizer, conversationTokens, trainBpe } from './bpe.js';
import { versionOf } from './package.js';

const VOCAB = 1024;
const [dataDir, appRoot] = process.argv.slice(2);
const DIR = path.join(dataDir, 'own');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const file = (name) => path.join(DIR, name);
const send = (msg) => {
  try {
    if (process.connected) process.send(msg);
  } catch {
    // Agent HQ is gone
  }
};
// (tests make it small and quick: "seed" only, fewer tokens)
const MAX_STAGE = Math.min(STAGES.length - 1, Number(process.env.HQ_OWN_MAX_STAGE ?? STAGES.length - 1));
// How many cores it learns on: half of them, up to 4 on a PC (it stays
// usable), and up to 32 on a server with 16 cores and more. Each one holds a
// copy of the gradients: together they take at most a quarter of the memory.
// HQ_OWN_THREADS sets it.
const THREADS = (() => {
  const cores = os.availableParallelism();
  const half = Math.floor(cores / 2);
  const byMemory = Math.max(1, Math.floor((os.totalmem() * 0.25) / (512 * 1024 ** 2)));
  const want = Number(process.env.HQ_OWN_THREADS) || Math.min(cores >= 16 ? 32 : 4, half, byMemory);
  return Math.max(1, Math.min(64, cores, want));
})();
const LEARNING_RATE = [3e-3, 2e-3, 1e-3, 6e-4, 4e-4, 3e-4];
// How often it looks at how much it knows, and on how much text: a bigger model
// takes longer to read, so it looks less often and at less (per stage).
const VAL_EVERY_MS = [30_000, 45_000, 60_000, 120_000, 180_000, 300_000].map((ms) => Number(process.env.HQ_OWN_VAL_MS) || ms);
const VAL_AT_STAGE = [6000, 3000, 1500, 1000, 800, 600];
// How often the model is written to disk while it learns: a bigger one is a
// bigger file (up to about 66 MB), so it's written less often. (Always when it rests or stops.)
const SAVE_EVERY_MS = [60_000, 180_000, 360_000, 600_000, 900_000, 1_200_000];
const VAL_TOKENS = 6000;
// what it never writes: the marks, and control characters (all but new line and tab)
const UNWRITTEN = [...Object.values(MARKS), ...Array.from({ length: 32 }, (_, b) => b + 4).filter((t) => t !== 4 + 10 && t !== 4 + 9), 4 + 127];
const MAX_TOKENS = 8_000_000; // of the team's work kept in view (the newest)
const MAX_PAGE_TOKENS = 4_000_000; // of the web pages it read (the newest)
const MAX_LIBRARY_TOKENS = 60_000_000; // of the bunker library's articles Agent HQ gave it (library.jsonl)
const MAX_LESSON_TOKENS = 3_000_000; // of its tutor's lessons (the newest), each read twice: they're written for it

try {
  // the PC's other work comes first (set before the threads start: they take it over)
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch {
  // not allowed here: it still only learns while the team is idle
}

function writeSafe(name, data) {
  const tmp = file(`${name}.tmp`);
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file(name));
}

const readJson = (name, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
};

// ---------- what it reads ----------

// The app's own words, in pieces of about 1500 characters.
function seedDocs() {
  const docs = [];
  const pieces = (name, text) => {
    const parts = String(text).split(/\n(?=#{1,4} )|\n\n+/);
    let buf = '';
    let n = 0;
    for (const part of parts) {
      if (buf.length + part.length > 1500 && buf) {
        docs.push({ key: `seed:${name}:${n++}`, text: buf });
        buf = '';
      }
      buf += (buf ? '\n\n' : '') + part;
    }
    if (buf.trim()) docs.push({ key: `seed:${name}:${n}`, text: buf });
  };
  const read = (rel) => {
    try {
      return fs.readFileSync(path.join(appRoot, rel), 'utf8');
    } catch {
      return '';
    }
  };
  pieces('readme', read('README.md'));
  let locales = [];
  try {
    locales = fs.readdirSync(path.join(appRoot, 'public', 'locales')).filter((f) => f.endsWith('.json'));
  } catch {
    // none
  }
  for (const f of locales) {
    try {
      const values = Object.values(JSON.parse(read(`public/locales/${f}`))).filter((v) => typeof v === 'string' && v.length > 12);
      pieces(`words-${f}`, values.join('\n\n'));
    } catch {
      // not JSON
    }
  }
  return docs;
}

// The team's finished work: { key, task, answer } from experience.jsonl.
function workDocs() {
  let raw = '';
  try {
    raw = fs.readFileSync(file('experience.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const docs = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e.t === 'task' && e.text && e.answer) docs.push({ key: `work:${e.id}:${e.runs}`, task: e.text, answer: e.answer });
    } catch {
      // a line cut off by a crash
    }
  }
  return docs;
}

// Articles of the bunker's offline library (library.jsonl, written by own/index.js).
function libraryDocs() {
  let raw = '';
  try {
    raw = fs.readFileSync(file('library.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const a = JSON.parse(line);
      if (a.key && a.text) out.push({ key: a.key, text: `${a.title ? `${a.title}\n\n` : ''}${a.text}` });
    } catch {
      // a line cut off by a crash
    }
  }
  return out;
}

// Its tutor's lessons (lessons.jsonl): the better answer to what it was asked,
// as a task and its answer, and the short lessons, as texts.
function lessonDocs() {
  let raw = '';
  try {
    raw = fs.readFileSync(file('lessons.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const l = JSON.parse(line);
      if (l.t !== 'lesson' || !l.id) continue;
      if (l.prompt && l.better) out.push({ key: `lesson:${l.id}`, task: l.prompt, answer: l.better });
      (l.notes || []).forEach((text, i) => text && out.push({ key: `lesson:${l.id}:${i}`, text }));
    } catch {
      // a line cut off by a crash
    }
  }
  return out;
}

// The web pages it read (pages.jsonl): the newest text of each address.
function pageDocs() {
  let raw = '';
  try {
    raw = fs.readFileSync(file('pages.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const byUrl = new Map();
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const p = JSON.parse(line);
      if (p.t === 'page' && p.url && p.text) byUrl.set(p.url, p);
    } catch {
      // a line cut off by a crash
    }
  }
  return [...byUrl.values()].sort((a, b) => a.at - b.at).map((p) => ({ key: `page:${hash(p.url)}:${hash(p.text.slice(0, 3000))}`, text: `${p.title ? `${p.title}\n\n` : ''}${p.text}` }));
}

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

// ---------- the mind ----------

const mind = {
  tok: null,
  meta: null,
  net: null, // the model that learns
  voice: null, // its best state so far: what scores and writes
  cache: new Map(), // doc key -> its tokens
  train: null, // Int32Array on shared memory
  val: null,
  docs: { seed: 0, work: 0 },
  workers: [],
  learning: false,
  stop: false,
};

function newMeta() {
  return { version: 1, bornAt: Date.now(), stage: 0, steps: 0, tokens: 0, ms: 0, firstVal: null, birthVal: null, val: null, bestVal: null, bestAt: 0, loss: null, tps: 0, stalledAt: null, evals: [], sample: '', next: null, grown: [] };
}

function tokenizer() {
  if (mind.tok) return mind.tok;
  let saved = readJson('tokenizer.json', null);
  if (!saved?.merges?.length) {
    // its birth: the pieces of text it will read in, learned from the app's words and the team's work so far
    const texts = [...seedDocs().map((d) => d.text), ...workDocs().slice(-400).map((d) => `${d.task}\n${d.answer}`)];
    saved = trainBpe(texts, VOCAB);
    writeSafe('tokenizer.json', JSON.stringify(saved));
  }
  mind.tok = new Tokenizer(saved);
  return mind.tok;
}

// Everything it reads, as two rows of tokens: one to learn from, one it
// never learns from (every twelfth piece), to see honestly how much it knows.
function gather() {
  const tok = tokenizer();
  const seeds = seedDocs();
  let work = workDocs();
  const tokensOf = (d) => {
    let t = mind.cache.get(d.key);
    if (!t) {
      t = d.task !== undefined
        ? [MARKS.task, ...tok.encode(d.task.slice(0, 2000)), MARKS.answer, ...tok.encode(d.answer.slice(0, 6000)), MARKS.end]
        : [MARKS.doc, ...tok.encode(d.text)];
      t = Uint16Array.from(t); // (token numbers fit in 16 bits: half the memory)
      mind.cache.set(d.key, t);
    }
    return t;
  };
  // the newest work first, up to the limit
  let total = 0;
  const kept = [];
  for (let i = work.length - 1; i >= 0; i--) {
    const t = tokensOf(work[i]);
    if (total + t.length > MAX_TOKENS) break;
    total += t.length;
    kept.push(work[i]);
  }
  work = kept.reverse();
  // and the newest web pages it read, up to their own limit
  let pages = pageDocs();
  let pageTokens = 0;
  const pagesKept = [];
  for (let i = pages.length - 1; i >= 0; i--) {
    const t = tokensOf(pages[i]);
    if (pageTokens + t.length > MAX_PAGE_TOKENS) break;
    pageTokens += t.length;
    pagesKept.push(pages[i]);
  }
  pages = pagesKept.reverse();
  // and the library's articles, up to theirs
  let lib = libraryDocs();
  let libTokens = 0;
  const libKept = [];
  for (const d of lib) {
    const t = tokensOf(d);
    if (libTokens + t.length > MAX_LIBRARY_TOKENS) break;
    libTokens += t.length;
    libKept.push(d);
  }
  lib = libKept;
  // and its tutor's lessons, the newest first
  const lessons = lessonDocs();
  let lessonTokens = 0;
  const lessonsKept = [];
  for (let i = lessons.length - 1; i >= 0; i--) {
    const t = tokensOf(lessons[i]);
    if (lessonTokens + t.length > MAX_LESSON_TOKENS) break;
    lessonTokens += t.length;
    lessonsKept.push(lessons[i]);
  }
  const train = [];
  const val = [];
  for (const d of [...seeds, ...work, ...pages, ...lib]) (hash(d.key) % 12 === 0 ? val : train).push(tokensOf(d));
  // (all of them to learn from, twice over: the honest measure stays on the rest)
  for (const d of lessonsKept.reverse()) train.push(tokensOf(d), tokensOf(d));
  const flat = (lists, shared) => {
    const n = lists.reduce((s, l) => s + l.length, 0);
    const out = new Uint16Array(shared ? new SharedArrayBuffer(Math.max(4, n * 2)) : Math.max(1, n));
    let at = 0;
    for (const l of lists) {
      out.set(l, at);
      at += l.length;
    }
    return out.subarray(0, n);
  };
  mind.docs = { seed: seeds.length, work: work.length, pages: pages.length, library: lib.length, libraryTokens: libTokens, lessons: lessonsKept.length };
  // nothing new to read since the last look: the rows stay as they are
  const n = train.reduce((s, l) => s + l.length, 0);
  if (mind.train && mind.train.length === n) return false;
  mind.train = flat(train, true);
  mind.val = flat(val, false).subarray(0, VAL_TOKENS * 4);
  return true;
}

function stopWorkers() {
  for (const w of mind.workers) w.thread.terminate();
  mind.workers = [];
}

function startWorkers() {
  stopWorkers();
  mind.net.share();
  if (THREADS < 2) return;
  try {
    for (let i = 1; i < THREADS; i++) {
      const g = new SharedArrayBuffer(mind.net.lay.size * 4);
      const thread = new Worker(path.join(HERE, 'learn-worker.js'), { workerData: { cfg: mind.net.cfg, p: mind.net.p.buffer, g, data: mind.train.buffer } });
      const w = { thread, g: new Float32Array(g), resolve: null, reject: null };
      thread.on('message', (m) => w.resolve?.(m.loss));
      thread.on('error', (err) => {
        // one core fewer: the rest go on (the step it was in is thrown away)
        mind.workers = mind.workers.filter((x) => x !== w);
        w.reject?.(err);
      });
      mind.workers.push(w);
    }
  } catch {
    stopWorkers();
  }
}

const cfgOf = (stage) => ({ vocab: VOCAB, dim: STAGES[stage].dim, layers: STAGES[stage].layers, heads: STAGES[stage].heads, ctx: STAGES[stage].ctx });

function load() {
  fs.mkdirSync(DIR, { recursive: true });
  tokenizer();
  mind.meta = readJson('mind.json', null) || newMeta();
  const { meta } = mind;
  const read = (name) => {
    try {
      return Net.fromBuffer(fs.readFileSync(file(name)));
    } catch {
      return null;
    }
  };
  // the model in use, and the bigger one growing next to it (if any)
  const main = read('model.bin');
  const next = meta.next ? read('model-next.bin') : null;
  if (!main) {
    Object.assign(meta, newMeta(), { bornAt: meta.bornAt || Date.now() });
    mind.net = new Net(cfgOf(0), { seed: (Date.now() % 1e9) | 1 });
    mind.voice = mind.net;
  } else if (meta.next && next) {
    mind.voice = main;
    mind.net = next;
  } else {
    meta.next = null;
    mind.net = main;
    mind.voice = copyOf(main);
  }
  gather();
}

// a copy that only reads (the best state so far)
function copyOf(net) {
  const out = new Net(net.cfg, { arrays: { p: Float32Array.from(net.p), g: new Float32Array(1) } });
  out.t = net.t;
  return out;
}

function save() {
  const { meta } = mind;
  writeSafe(meta.next ? 'model-next.bin' : 'model.bin', mind.net.toBuffer());
  writeSafe('mind.json', JSON.stringify(meta));
  mind.savedAt = Date.now();
  mind.unsaved = false;
}

// After a session: the model itself only when it's due (see SAVE_EVERY_MS), its numbers always.
function saveIfDue(force = false) {
  const stage = (mind.meta.next || mind.meta).stage;
  mind.unsaved = true;
  if (force || !mind.savedAt || Date.now() - mind.savedAt >= SAVE_EVERY_MS[stage]) save();
  else writeSafe('mind.json', JSON.stringify(mind.meta));
}

// The loss on text it never learned from (the first `tokens` of it).
function valLoss(net, tokens = VAL_TOKENS) {
  const T = net.cfg.ctx;
  const data = mind.val.length > T + 1 ? mind.val : mind.train;
  const most = Math.min(tokens, data.length - 1);
  let loss = 0;
  let n = 0;
  for (let at = 0; at + T + 1 <= data.length && n < most; at += T) {
    loss += net.sequence(data.subarray(at, at + T), data.subarray(at + 1, at + T + 1), T, { learn: false });
    n += T;
  }
  return n ? loss / n : null;
}

// What the model in training has become, measured on text it never learned from.
function measure() {
  const { meta } = mind;
  const now = meta.next || meta;
  const val = valLoss(mind.net, VAL_AT_STAGE[now.stage]);
  if (val === null) return;
  now.val = Math.round(val * 1000) / 1000;
  if (now.firstVal === null || now.firstVal === undefined) now.firstVal = now.val;
  if (!meta.next && (meta.birthVal === null || meta.birthVal === undefined)) meta.birthVal = now.val; // what it knew when it was born: nothing
  now.evals = [...(now.evals || []), { at: Date.now(), tokens: now.tokens, val: now.val }].slice(-80);
  const better = now.bestVal === null || now.bestVal === undefined || val < now.bestVal * 0.995;
  if (better) {
    now.bestVal = now.val;
    now.bestAt = now.tokens;
    now.stalledAt = null;
    if (!meta.next) mind.voice = copyOf(mind.net);
  }
  // four times through everything without getting better: it has learned what there is, at this size
  // (HQ_OWN_TEST_STALL: for tests, the model in use counts as that from its third look on)
  const forTest = process.env.HQ_OWN_TEST_STALL && !meta.next && now.evals.length >= 3;
  if (forTest || (!better && now.tokens - now.bestAt > Math.max(300_000, mind.train.length * 4))) now.stalledAt = { tokens: now.tokens, corpus: mind.train.length };
  // the bigger one knows more than the one in use (on the same text): it takes its place
  // (it must have learned for that, and be clearly ahead: not a lucky first look)
  if (meta.next && typeof meta.next.toBeat === 'number' && meta.next.tokens >= 20_000 && val < meta.next.toBeat * 0.99) {
    meta.grown = [...(meta.grown || []), { at: Date.now(), stage: meta.stage, val: meta.val, tokens: meta.tokens }];
    const next = meta.next;
    Object.assign(meta, { stage: next.stage, steps: next.steps, tokens: next.tokens, firstVal: next.firstVal, val: next.val, bestVal: next.bestVal, bestAt: next.bestAt, loss: next.loss, stalledAt: null, evals: next.evals, next: null, tokensBefore: (meta.tokensBefore || 0) + meta.tokens });
    writeSafe('model.bin', mind.net.toBuffer());
    fs.rmSync(file('model-next.bin'), { force: true });
    mind.voice = copyOf(mind.net);
  }
}

// Is there something to learn right now? ('' when there is.)
function resting() {
  const { meta } = mind;
  const now = meta.next || meta;
  if (mind.train.length < 2000) return 'little'; // hardly any text yet
  if (!now.stalledAt) return '';
  // more of the team's work to read since then (a tenth more): on it goes
  if (mind.train.length >= now.stalledAt.corpus * 1.1) {
    now.stalledAt = null;
    return '';
  }
  return 'learned';
}

// It stopped getting better at its size, and there's enough text for a bigger one.
// It grows when there's enough text for a bigger one and either it stopped
// getting better at its size, or it has read 20 tokens for each of its numbers
// (about what a model of its size is worth learning from; more helps it less
// than more numbers would).
function readEnough() {
  return mind.meta.tokens >= 20 * paramCount(cfgOf(mind.meta.stage));
}

function maybeGrow() {
  const { meta } = mind;
  if (meta.next || (!meta.stalledAt && !readEnough())) return false;
  const up = meta.stage + 1;
  if (up > MAX_STAGE || mind.train.length < STAGES[up].minCorpus * (Number(process.env.HQ_OWN_CORPUS_SCALE) || 1)) return false;
  // (what it has to beat: the one in use, on the text the bigger one is measured on)
  meta.next = { stage: up, steps: 0, tokens: 0, firstVal: null, val: null, bestVal: null, bestAt: 0, loss: null, stalledAt: null, evals: [], startedAt: Date.now(), toBeat: valLoss(mind.voice, VAL_AT_STAGE[up]) };
  mind.net = new Net(cfgOf(up), { seed: (Date.now() % 1e9) | 1 });
  save(); // there from now on, also after a restart
  return true;
}

function sample() {
  const tok = tokenizer();
  const starts = ['The team', 'Agent HQ', 'Bu bilgisayar', 'Your agents', 'Görev'];
  const start = starts[Math.floor(Math.random() * starts.length)];
  const out = write(mind.voice, [MARKS.doc, ...tok.encode(start)], 36, { temperature: 0.7, banned: UNWRITTEN });
  return `${start}${tok.decode(out)}`.replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
}

function view() {
  const { meta } = mind;
  const stage = STAGES[meta.stage];
  const cfg = cfgOf(meta.stage);
  return {
    bornAt: meta.bornAt, stage: meta.stage, stageName: stage.name, stages: STAGES.length, params: paramCount(cfg), context: cfg.ctx, vocab: VOCAB,
    steps: meta.steps, tokens: (meta.tokensBefore || 0) + meta.tokens, ms: meta.ms, loss: meta.loss, val: meta.val, firstVal: meta.birthVal ?? meta.firstVal,
    evals: (meta.evals || []).slice(-40).map((e) => ({ at: e.at, val: e.val })), tps: meta.tps, threads: THREADS,
    corpus: mind.train.length, docs: mind.docs, sample: meta.sample, resting: resting(), learning: mind.learning,
    next: meta.next ? { stage: meta.next.stage, stageName: STAGES[meta.next.stage].name, params: paramCount(cfgOf(meta.next.stage)), val: meta.next.val, toBeat: Math.round(meta.next.toBeat * 1000) / 1000, tokens: meta.next.tokens } : null,
    nextStage: !meta.next && meta.stage < MAX_STAGE ? { name: STAGES[meta.stage + 1].name, needs: STAGES[meta.stage + 1].minCorpus } : null,
    // how far growing is, at this PC's speed: the tokens it reads before the
    // next size starts, and that size's speed and what it has to read
    projection: !meta.next && meta.stage < MAX_STAGE ? (() => {
      const up = cfgOf(meta.stage + 1);
      return {
        stageName: STAGES[meta.stage + 1].name, params: paramCount(up), corpusNeed: STAGES[meta.stage + 1].minCorpus,
        untilGrow: Math.max(0, 20 * paramCount(cfg) - meta.tokens),
        tps: meta.tps ? Math.max(1, Math.round((meta.tps * flopsPerToken(cfg)) / flopsPerToken(up))) : 0,
        toLearn: 20 * paramCount(up),
      };
    })() : null,
    biggest: paramCount(cfgOf(MAX_STAGE)),
    grown: (meta.grown || []).length,
    version: versionOf(meta),
    importedAt: meta.importedAt || 0,
    importedFrom: meta.importedFrom || '',
  };
}

// An answer, the way it saw the team's tasks answered: the task, then its
// answer, until it marks the end. The conversation so far comes first, each
// turn a task and its answer, as many as fit in what it can see (the
// newest; its context is small). Written in small pieces, so they can be
// shown as it writes.
function answer(msg) {
  const tok = tokenizer();
  const count = Math.min(400, Math.max(8, Number(msg.count) || 160));
  // (what it reads at once: half its context, so the other half is left for writing)
  const start = conversationTokens(tok, msg.prompt, msg.turns, Math.max(8, Math.floor(mind.voice.cfg.ctx / 2)));
  const banned = UNWRITTEN.filter((t) => t !== MARKS.end);
  const out = [];
  let shown = '';
  while (out.length < count) {
    const want = Math.min(24, count - out.length);
    const more = write(mind.voice, [...start, ...out], want, { temperature: Number(msg.temperature) || 0.7, stop: MARKS.end, banned });
    out.push(...more);
    const text = tok.decode(out).replace(/\uFFFD/g, '');
    if (text.length > shown.length) send({ id: msg.id, part: text.slice(shown.length) });
    shown = text;
    if (more.length < want) break; // it marked the end
  }
  send({ id: msg.id, text: shown.trim(), tokens: out.length });
}

// The model in use, to a file: what an export or a saved version holds. (Not
// the model that grows next to it, if any: that one isn't ready.)
function snapshot(msg) {
  const to = String(msg.to || '');
  if (!to) throw new Error('no file to write to');
  fs.writeFileSync(to, mind.voice.toBuffer({ learning: false }));
  const { meta } = mind;
  const cfg = cfgOf(meta.stage);
  send({
    id: msg.id,
    ok: true,
    meta: {
      bornAt: meta.bornAt, stage: meta.stage, stageName: STAGES[meta.stage].name, params: paramCount(cfg), vocab: VOCAB, context: cfg.ctx,
      tokens: (meta.tokensBefore || 0) + meta.tokens, val: meta.bestVal ?? meta.val, firstVal: meta.birthVal ?? meta.firstVal, steps: meta.steps, ms: meta.ms,
      grown: meta.grown || [], version: versionOf(meta), sample: meta.sample || '',
    },
    // its whole record (mind.json), as the model in use
    record: { ...meta, next: null },
  });
}

// One step: a batch of pieces of text, shared out over the cores.
async function step(random) {
  const net = mind.net;
  const T = net.cfg.ctx;
  const data = mind.train;
  const shares = mind.workers.length + 1;
  const B = Math.max(4, shares * 2);
  const scale = 1 / (B * T);
  const offsets = Array.from({ length: B }, () => Math.floor(random() * (data.length - T - 1)));
  const jobs = mind.workers.map((w, i) => new Promise((resolve, reject) => {
    Object.assign(w, { resolve, reject });
    w.thread.postMessage({ offsets: offsets.filter((_, k) => k % shares === i + 1), T, scale });
  }));
  let loss = 0;
  for (const at of offsets.filter((_, k) => k % shares === 0)) loss += net.sequence(data.subarray(at, at + T), data.subarray(at + 1, at + T + 1), T, { scale });
  for (const l of await Promise.all(jobs)) loss += l;
  for (const w of mind.workers) {
    const { g } = net;
    for (let i = 0; i < g.length; i++) g[i] += w.g[i];
  }
  const now = mind.meta.next || mind.meta;
  const lr = LEARNING_RATE[now.stage] * Math.min(1, (net.t + 1) / 100);
  net.step(lr);
  return { loss: loss / (B * T), tokens: B * T };
}

// Time to go (switched off, or Agent HQ closes): what it learned is written first.
// In the middle of learning, the step in hand ends, then the session writes the model and leaves.
function leave() {
  mind.stop = true;
  mind.leaving = true;
  if (mind.learning) return;
  stopWorkers();
  try {
    if (mind.unsaved) save();
  } finally {
    process.exit(0);
  }
}

async function learn(ms) {
  if (mind.learning) return;
  mind.learning = true;
  mind.stop = false;
  const started = Date.now();
  const { meta } = mind;
  let learned = 0;
  let why = '';
  try {
    const changed = gather();
    why = resting();
    if ((why === 'learned' || (!why && readEnough())) && maybeGrow()) why = '';
    if (!why) {
      if (changed || !mind.workers.length || mind.workersFor !== mind.net) {
        startWorkers();
        mind.workersFor = mind.net;
      }
      const random = rng((Date.now() % 1e9) | 1);
      const now = () => meta.next || meta;
      if (now().val === null || now().val === undefined) measure();
      let lastVal = Date.now();
      let lastSay = Date.now();
      while (!mind.stop && Date.now() - started < ms) {
        const r = await step(random);
        const n = now();
        n.steps += 1;
        n.tokens += r.tokens;
        learned += r.tokens;
        n.loss = Math.round((n.loss === null || n.loss === undefined ? r.loss : n.loss * 0.95 + r.loss * 0.05) * 1000) / 1000;
        // paused (the team needs the PC): the step in hand is done, no new one (nor a look at itself) starts
        if (mind.stop) break;
        if (Date.now() - lastVal > VAL_EVERY_MS[n.stage]) {
          measure();
          meta.sample = sample(); // what it writes now
          lastVal = Date.now();
          if (resting()) break;
        }
        if (Date.now() - lastSay > 3000) {
          lastSay = Date.now();
          meta.tps = Math.round(learned / ((Date.now() - started) / 1000));
          send({ ev: 'progress', view: view() });
        }
        // (messages from Agent HQ are read between steps)
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (learned) {
        // (stopped for a task: no long look at itself now, the PC is needed)
        if (!mind.stop) measure();
        meta.tps = Math.round(learned / Math.max(0.001, (Date.now() - started) / 1000));
        meta.ms += Date.now() - started;
        if (!mind.stop || !meta.sample) meta.sample = sample();
        why = resting();
        saveIfDue(Boolean(why) || Boolean(mind.leaving)); // (resting now, or leaving: written for sure)
      }
      why = resting();
    }
  } catch (err) {
    send({ ev: 'error', error: String(err?.message || err).slice(0, 300) });
  }
  mind.learning = false;
  send({ ev: 'learned', ms: Date.now() - started, tokens: learned, resting: why, view: view() });
  if (mind.leaving) {
    stopWorkers();
    setTimeout(() => process.exit(0), 30);
  }
}

process.on('message', (msg) => {
  try {
    if (msg.cmd === 'learn') learn(Math.max(1000, Number(msg.ms) || 60_000));
    else if (msg.cmd === 'pause') mind.stop = true;
    else if (msg.cmd === 'state') {
      gather();
      send({ ev: 'state', view: view() });
    } else if (msg.cmd === 'score') {
      const tokens = [MARKS.task, ...tokenizer().encode(String(msg.text || '').slice(0, 600))];
      send({ id: msg.id, loss: surprise(mind.voice, tokens, { max: 48 }) });
    } else if (msg.cmd === 'say') {
      const tok = tokenizer();
      const start = String(msg.start || '').slice(0, 200);
      const out = write(mind.voice, [MARKS.doc, ...tok.encode(start)], Math.min(120, Number(msg.count) || 40), { temperature: 0.7, banned: UNWRITTEN });
      send({ id: msg.id, text: `${start}${tok.decode(out)}`.replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim() });
    } else if (msg.cmd === 'answer') answer(msg);
    else if (msg.cmd === 'snapshot') snapshot(msg);
    else if (msg.cmd === 'exit') leave();
  } catch (err) {
    send({ id: msg.id, ev: msg.id ? undefined : 'error', error: String(err?.message || err).slice(0, 300) });
  }
});
// Agent HQ is gone: so is its mind
process.on('disconnect', leave);

try {
  load();
  send({ ev: 'state', view: view(), ready: true });
} catch (err) {
  send({ ev: 'error', error: String(err?.message || err).slice(0, 300), fatal: true });
  process.exit(1);
}
