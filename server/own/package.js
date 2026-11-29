// Our own AI as one file: to take it to another PC, to keep a copy, or to
// bring in one that learned somewhere else.
//
// An export is a .zip:
//   own-ai.json      what it is (see manifest below), and a SHA-256 of each file
//   tokenizer.json   how it cuts text into its 1,024 pieces
//   model.bin        its numbers: the model in use (without what it needs to
//                    go on learning, which it makes again: a third of the size)
//   mind.json        what it knows of itself: its size, the tokens it read,
//                    how it measured over time, when it grew
//   lessons.jsonl    only when asked: its tutor's lessons (they quote the
//                    team's tasks, so they stay out unless you include them)
//
// A version is the same files, unzipped, in data/own/versions/<id>/: saved
// by itself when it grows a size, when it becomes Brain 3, before an import
// or a going back, and when you save one. The newest MAX_VERSIONS are kept.

import crypto from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { Net, STAGES } from './net.js';
import { Tokenizer } from './bpe.js';

export const FORMAT = 'agent-hq-own-ai';
export const FORMAT_VERSION = 1;
export const MAX_VERSIONS = 6;
export const MAX_IMPORT_BYTES = 400 * 1024 * 1024;
const VOCAB = 1024;
const NEEDED = ['own-ai.json', 'tokenizer.json', 'model.bin'];
const OPTIONAL = ['mind.json', 'lessons.jsonl'];

// Its version: the size it is (1 to 6) and the millions of tokens it has
// read, e.g. 4.12. It goes up as it learns, and with every size it grows.
export function versionOf(meta) {
  return `${(meta?.stage || 0) + 1}.${Math.floor(((meta?.tokensBefore || 0) + (meta?.tokens || 0)) / 1e6)}`;
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Which of its sizes a model's shape is (-1: none of them).
export function stageOf(cfg) {
  return STAGES.findIndex((s) => cfg && cfg.vocab === VOCAB && cfg.dim === s.dim && cfg.layers === s.layers && cfg.heads === s.heads && cfg.ctx === s.ctx);
}

// What own-ai.json says, from the snapshot's facts.
export function manifest(meta, files, { name = '', app = '', why = '', withLessons = false } = {}) {
  return {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    name: String(name || 'Our own AI').slice(0, 80),
    version: meta.version || versionOf(meta),
    stage: meta.stage,
    stageName: meta.stageName || STAGES[meta.stage]?.name || '',
    params: meta.params || 0,
    vocab: meta.vocab || VOCAB,
    context: meta.context || STAGES[meta.stage]?.ctx || 0,
    tokens: meta.tokens || 0,
    val: meta.val ?? null,
    bornAt: meta.bornAt || 0,
    savedAt: Date.now(),
    app,
    why,
    withLessons: Boolean(withLessons),
    files: Object.fromEntries(Object.entries(files).map(([n, buf]) => [n, sha256(buf)])),
  };
}

// The .zip of an export: { name: Buffer } with own-ai.json among them.
export function packOwn(files) {
  const tree = {};
  for (const [name, buf] of Object.entries(files)) tree[name] = [buf, { level: name === 'model.bin' ? 1 : 6 }];
  return Buffer.from(zipSync(tree));
}

export class ImportError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.detail = detail;
  }
}

// An export (or a version's files) checked from end to end before anything
// is replaced: { manifest, files, stage, cfg }. Throws ImportError.
export function readOwnPackage(input) {
  let files = input;
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    if (input.length > MAX_IMPORT_BYTES) throw new ImportError('own.import.tooBig');
    try {
      files = unzipSync(input, { filter: (f) => [...NEEDED, ...OPTIONAL].includes(f.name.split('/').pop()) });
    } catch (err) {
      throw new ImportError('own.import.notZip', err.message);
    }
    // (a folder around them is fine: the files are found by name)
    files = Object.fromEntries(Object.entries(files).map(([n, b]) => [n.split('/').pop(), Buffer.from(b)]));
  }
  for (const n of NEEDED) if (!files[n]) throw new ImportError('own.import.notOurs', n);
  let man;
  try {
    man = JSON.parse(files['own-ai.json'].toString('utf8'));
  } catch {
    throw new ImportError('own.import.notOurs', 'own-ai.json');
  }
  if (man?.format !== FORMAT) throw new ImportError('own.import.notOurs', 'format');
  if (!(man.formatVersion >= 1) || man.formatVersion > FORMAT_VERSION) throw new ImportError('own.import.newer', String(man.formatVersion));
  // every file as it was written
  for (const [n, want] of Object.entries(man.files || {})) {
    if (!files[n]) {
      if (NEEDED.includes(n)) throw new ImportError('own.import.damaged', n);
      continue;
    }
    if (sha256(files[n]) !== want) throw new ImportError('own.import.damaged', n);
  }
  for (const n of NEEDED.slice(1)) if (!man.files?.[n]) throw new ImportError('own.import.damaged', n);
  let tok;
  try {
    tok = JSON.parse(files['tokenizer.json'].toString('utf8'));
    new Tokenizer(tok); // (it must work)
  } catch (err) {
    throw new ImportError('own.import.badTokenizer', err.message);
  }
  if (tok.vocab !== VOCAB || !Array.isArray(tok.merges)) throw new ImportError('own.import.badTokenizer', `vocab ${tok.vocab}`);
  let net;
  try {
    net = Net.fromBuffer(files['model.bin']);
  } catch (err) {
    throw new ImportError('own.import.badModel', err.message);
  }
  const stage = stageOf(net.cfg);
  if (stage < 0) throw new ImportError('own.import.badModel', JSON.stringify(net.cfg));
  for (const x of net.p) {
    if (!Number.isFinite(x)) throw new ImportError('own.import.badModel', 'not a number in it');
  }
  let mind = null;
  if (files['mind.json']) {
    try {
      mind = JSON.parse(files['mind.json'].toString('utf8'));
    } catch {
      mind = null; // (made again from the manifest)
    }
  }
  return { manifest: man, files, stage, cfg: net.cfg, net, mind };
}

// What its mind.json becomes once it's imported here: its own record, as the
// model in use (not growing), to be measured again on this PC's text.
export function importedMeta(pkg, { from = '' } = {}) {
  const m = pkg.mind && typeof pkg.mind === 'object' ? pkg.mind : {};
  const man = pkg.manifest;
  const tokens = Number(man.tokens) || 0;
  const meta = {
    version: 1,
    bornAt: Number(m.bornAt || man.bornAt) || Date.now(),
    stage: pkg.stage,
    steps: Number(m.steps) || 0,
    tokens: Number(m.tokens) || 0,
    tokensBefore: Number(m.tokensBefore) || 0,
    ms: Number(m.ms) || 0,
    firstVal: m.firstVal ?? null,
    birthVal: m.birthVal ?? man.firstVal ?? null,
    val: null,
    bestVal: null,
    bestAt: 0,
    loss: m.loss ?? null,
    tps: 0,
    stalledAt: null,
    evals: Array.isArray(m.evals) ? m.evals.slice(-80) : [],
    sample: typeof m.sample === 'string' ? m.sample : '',
    next: null,
    grown: Array.isArray(m.grown) ? m.grown : [],
    importedAt: Date.now(),
    importedFrom: String(from || man.name || '').slice(0, 120),
  };
  // the tokens it read, as the export says (when its own record was left out or doesn't add up)
  if (meta.tokensBefore + meta.tokens !== tokens && tokens > 0) {
    meta.tokensBefore = Math.max(0, tokens - meta.tokens);
  }
  if (m.stage !== undefined && Number(m.stage) !== meta.stage) {
    // (its record is of another size than its model: the model counts)
    meta.tokensBefore += meta.tokens;
    meta.tokens = 0;
    meta.steps = 0;
  }
  return meta;
}

// The model to write here: its numbers, from step 0 (it warms up again, as
// what it needs to go on learning is made anew).
export function modelForHere(net) {
  net.t = 0;
  net.m = null;
  net.v = null;
  return net.toBuffer({ learning: false });
}
