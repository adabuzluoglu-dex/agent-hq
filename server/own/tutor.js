// Our own AI's tutor: Brain 1 (Claude or Gemini) or Brain 2 (the local AI)
// develops it while it runs.
//
// A lesson, while the team is idle (a few a day, as many as you allow):
//   1. a question: one of the team's recent tasks (or, before there are any,
//      something an assistant of this team should know)
//   2. our own AI answers it, the way it learned to
//   3. the tutor marks that answer (0 to 10), writes the better answer, two
//      or three short lessons on what it got wrong or needs to know, and up
//      to two topics worth reading about
//   4. the lesson goes into data/own/lessons.jsonl, which our own AI learns
//      from (twice over: it's written for it), and it reads the topics on the
//      web when it may (its web reading, from: 'tutor')
// The marks over time show whether it gets better.
//
// Brain 1 teaches with its own switch ("Teach our own AI") and within its
// calls a day; what it's sent: the question (a task's text) and what our own
// AI wrote. Brain 2 teaches on this PC, nothing leaves it. Neither ever does
// a task of the team's: the better answers are for our own AI to learn from.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jsonIn } from '../coach.js';

export const TUTORS = ['auto', 'coach', 'local', 'off'];
export const LESSONS_PER_DAY = [0, 5, 10, 25, 50];
const EVERY_MS = Number(process.env.HQ_TUTOR_EVERY_MS) || 10 * 60_000; // a lesson at most this often
const QUIET_MS = Number(process.env.HQ_OWN_QUIET_MS) || 30_000; // the team idle this long first
const AFTER_FAIL_MS = 30 * 60_000;
const KEEP_LESSONS = 5000; // the newest lessons kept in lessons.jsonl (it reads the newest 3 million tokens of them)
const today = () => new Date().toLocaleDateString('sv');
const clip = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);

export const LESSON_SCHEMA = {
  type: 'object',
  properties: {
    score: { type: 'integer' },
    better: { type: 'string' },
    lessons: { type: 'array', items: { type: 'string' } },
    read: { type: 'array', items: { type: 'string' } },
  },
  required: ['score', 'better', 'lessons', 'read'],
  additionalProperties: false,
};

export const TUTOR_SYSTEM = [
  'You are the tutor of a very small language model that Agent HQ trains from scratch on the user\'s own PC ("our own AI").',
  'It learns only from text. Each lesson you write is text it will learn from, so write the way you want it to write: short, clear, correct sentences in the language of the question.',
  'You mark what it wrote honestly (0 = nothing useful, 10 = as good as a careful expert\'s short answer). It is small: judge the content, and expect little at first.',
  'Answer with JSON only.',
].join(' ');

// What the tutor is asked in one lesson.
export function lessonPrompt({ question, answer, stage, tokens }) {
  return [
    `Our own AI is at size "${stage}" and has read ${Math.round(tokens / 1000).toLocaleString('en')} thousand tokens.`,
    '',
    'The question it was given:',
    clip(question, 1500),
    '',
    'What it wrote:',
    clip(answer, 1500) || '(nothing)',
    '',
    'Reply with JSON: {"score": 0-10, "better": "the better answer, at most 120 words, in the question\'s language", "lessons": ["2 or 3 short texts, 1 to 3 sentences each, that teach what it got wrong or what it needs to know to answer well"], "read": ["0 to 2 short web search topics that would teach it what it lacks"]}',
  ].join('\n');
}

// The tutor's reply, made safe to keep.
export function cleanLesson(data) {
  if (!data || typeof data !== 'object') return null;
  const score = Math.max(0, Math.min(10, Math.round(Number(data.score))));
  const better = clip(data.better, 1500);
  if (!Number.isFinite(score) || better.length < 3) return null;
  const list = (v, n, max) => (Array.isArray(v) ? v : []).map((x) => clip(x, max)).filter((x) => x.length > 3).slice(0, n);
  return { score, better, lessons: list(data.lessons, 3, 600), read: list(data.read, 2, 100) };
}

// The average of the newest marks, and whether they go up (the newest five
// against the five before them).
export function gradeTrend(grades) {
  const s = grades.map((g) => g.score);
  const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  const last = s.slice(-5);
  const before = s.slice(-10, -5);
  return { average: avg(s.slice(-10)), last: avg(last), before: avg(before), up: before.length >= 3 && last.length >= 3 ? avg(last) - avg(before) : null };
}

export class Tutor {
  constructor({ own, coach, runtime, config }) {
    this.own = own;
    this.coach = coach;
    this.runtime = runtime;
    this.config = config;
    this.busy = null; // the lesson going on: { abort }
    own.tutor = this;
  }

  get settings() {
    const o = this.config.data.own || {};
    return { tutor: TUTORS.includes(o.tutor) ? o.tutor : 'auto', perDay: LESSONS_PER_DAY.includes(Number(o.lessonsPerDay)) ? Number(o.lessonsPerDay) : 10 };
  }

  state() {
    const s = (this.own.state.tutor ||= {});
    s.days ||= {};
    s.grades ||= [];
    s.used ||= [];
    return s;
  }

  lessonsToday() {
    return this.state().days[today()] || 0;
  }

  // Brain 2 can teach: the local AI answers, with a model to answer with.
  localUp() {
    const phase = this.runtime?.host?.state?.phase;
    // (no word from the host: tried, and a failure waits half an hour)
    return !phase || ['ready', 'loading', 'modelMissing'].includes(phase);
  }

  // Brain 2 teaches with the model that is in memory now: its lesson never
  // loads a model of its own (the team's model has to be the one loaded).
  localLoaded() {
    const host = this.runtime?.host;
    if (!host?.state || host.state.kind !== 'ollama') return true; // (another local AI app: it loads what it's asked for itself)
    const model = this.runtime.config?.resolveBrain?.('')?.model || '';
    return Boolean(model) && (host.state.loaded || []).some((m) => m.id === model || m.id === `${model}:latest` || `${m.id}:latest` === model);
  }

  // Who teaches now: 'coach' (Brain 1), 'local' (Brain 2), or '' (no one can).
  who() {
    const { tutor } = this.settings;
    if (tutor === 'off') return '';
    const coach = this.coach?.can('teach');
    if (tutor === 'coach') return coach ? 'coach' : '';
    if (tutor === 'local') return this.localUp() ? 'local' : '';
    return coach ? 'coach' : this.localUp() ? 'local' : '';
  }

  // Every second, with the team's idle state (from own.tick).
  tick(idle, now = Date.now(), idleSince = 0) {
    if (!idle) {
      if (this.busy?.who === 'local') this.busy.abort.abort(); // the local AI is needed now (Brain 1 finishes its lesson)
      return;
    }
    if (this.busy || !this.own.enabled || this.own.swapping || !idleSince || now - idleSince < QUIET_MS) return;
    const s = this.state();
    const { perDay } = this.settings;
    if (!perDay || this.lessonsToday() >= perDay) return;
    if (now - (s.lastAt || 0) < EVERY_MS || now < (s.failedUntil || 0)) return;
    const who = this.who();
    if (!this.own.mindView || !who) return;
    if (who === 'local' && (this.own.busyNow?.() || !this.localLoaded())) return; // (waits for the team's model to be in memory, alone)
    this.lesson().catch(() => {});
  }

  // A question for it: a recent task of the team's it wasn't asked yet, or
  // (none yet) something about the team itself.
  question() {
    const s = this.state();
    const used = new Set(s.used);
    const tasks = this.own.records.tasks.filter((t) => t.outcome === 'done' && t.text && !t.training && !used.has(`${t.id}`)).slice(-200);
    if (tasks.length) {
      const t = tasks[Math.floor(Math.random() * tasks.length)];
      s.used = [...s.used, `${t.id}`].slice(-500);
      return clip(t.text, 1200);
    }
    const starters = [
      'What is Agent HQ, and what do its agents do?',
      'Explain in a few sentences how a small team can plan its week.',
      'What should a good answer to a task contain?',
      'Agent HQ nedir ve ajanları ne yapar?',
      'Bir görevi iyi yapmak için ilk adımlar nelerdir?',
    ];
    return starters[(s.count || 0) % starters.length];
  }

  // One lesson now. Returns the lesson kept, or throws.
  async lesson({ force = false } = {}) {
    if (this.busy) throw new Error('own.tutor.busy');
    const who = this.who();
    if (!who) throw new Error('own.tutor.noOne');
    if (!force && this.lessonsToday() >= this.settings.perDay) throw new Error('own.tutor.limit');
    // Brain 2 is the team's local AI: not while the team works, and only with the model in memory now
    if (who === 'local' && this.own.busyNow?.()) throw new Error('own.busy');
    if (who === 'local' && !this.localLoaded()) throw new Error('own.tutor.notLoaded');
    const abort = new AbortController();
    this.busy = { abort, who, at: Date.now() };
    this.own.emit('own', {});
    const s = this.state();
    s.lastAt = Date.now();
    try {
      const question = this.question();
      if (who === 'local') this.own.pause(); // (the local AI and our own AI's learning don't share the PC)
      const mine = await this.own.answer(question, { count: 120 });
      if (!mine) throw new Error('own.notReady');
      const v = this.own.mindView || {};
      const prompt = lessonPrompt({ question, answer: mine.text, stage: v.stageName || 'seed', tokens: v.tokens || 0 });
      let data;
      let model = '';
      if (who === 'coach') {
        const out = await this.coach.ask({ job: 'teach', system: TUTOR_SYSTEM, prompt, schema: LESSON_SCHEMA, effort: 'low', signal: abort.signal });
        data = out.data;
        model = out.model || '';
      } else {
        const out = await this.runtime.think({ prompt, system: TUTOR_SYSTEM, effort: 'low', maxTokens: 1200, temperature: 0.3, noLoad: true, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8 * 60_000)]) });
        data = jsonIn(out.text);
        model = this.runtime.config?.resolveBrain?.('')?.model || '';
      }
      const clean = cleanLesson(data);
      if (!clean) throw new Error('own.tutor.badAnswer');
      const lesson = { t: 'lesson', id: crypto.randomUUID().replace(/-/g, '').slice(0, 12), at: Date.now(), by: who, model, version: v.version || '', prompt: question, own: clip(mine.text, 1500), ...clean };
      fs.mkdirSync(this.own.dir, { recursive: true });
      fs.appendFileSync(path.join(this.own.dir, 'lessons.jsonl'), `${JSON.stringify({ t: lesson.t, id: lesson.id, at: lesson.at, by: lesson.by, model: lesson.model, version: lesson.version, score: lesson.score, prompt: lesson.prompt, own: lesson.own, better: lesson.better, notes: lesson.lessons, read: lesson.read })}\n`);
      s.days[today()] = (s.days[today()] || 0) + 1;
      for (const d of Object.keys(s.days).sort().slice(0, -30)) delete s.days[d];
      s.count = (s.count || 0) + 1;
      if (s.count % 200 === 0) this.trim();
      s.grades = [...s.grades, { at: lesson.at, score: lesson.score, by: who }].slice(-60);
      s.last = { at: lesson.at, by: who, model, score: lesson.score, prompt: clip(question, 300), own: clip(mine.text, 400), better: clip(clean.better, 600), lessons: clean.lessons, read: clean.read };
      s.failedUntil = 0;
      s.error = '';
      this.own.restUntil = 0; // something new to learn from
      this.own.save();
      // what it lacks, read on the web (when it may read there)
      if (clean.read.length && this.own.webOn && !this.own.webReading) {
        const perDay = Number(this.own.settings.webPerDay ?? 20);
        if (perDay && this.own.pagesToday('tutor') < perDay) {
          // (its web reading: stopped when the team needs the PC, own.tick)
          const reading = new AbortController();
          this.own.webReading = reading;
          this.own.readWeb({ topic: clean.read[0] }, { from: 'tutor', signal: reading.signal })
            .catch(() => {})
            .finally(() => {
              if (this.own.webReading === reading) this.own.webReading = null;
            });
        }
      }
      return lesson;
    } catch (err) {
      // (stopped for the team, or another model had the local AI's turn: not a failure, the next lesson comes in its time)
      const notNow = abort.signal.aborted || /another model has the turn/.test(String(err?.message || ''));
      s.error = notNow ? '' : String(err?.key || err?.message || err).slice(0, 120);
      s.failedUntil = notNow ? 0 : Date.now() + AFTER_FAIL_MS;
      this.own.save();
      throw err;
    } finally {
      this.busy = null;
      this.own.emit('own', {});
    }
  }

  // The file is written anew now and then, with the newest lessons only.
  trim() {
    const name = path.join(this.own.dir, 'lessons.jsonl');
    try {
      const lines = fs.readFileSync(name, 'utf8').split('\n').filter(Boolean);
      if (lines.length <= KEEP_LESSONS) return;
      fs.writeFileSync(`${name}.tmp`, `${lines.slice(-KEEP_LESSONS).join('\n')}\n`);
      fs.renameSync(`${name}.tmp`, name);
    } catch {
      // (tried again 200 lessons later)
    }
  }

  view() {
    const s = this.state();
    const { tutor, perDay } = this.settings;
    const lessons = s.count || 0;
    return {
      tutor,
      perDay,
      who: this.who(),
      coach: Boolean(this.coach?.settings?.provider),
      today: this.lessonsToday(),
      lessons,
      teaching: this.busy ? this.busy.who : '',
      last: s.last || null,
      grades: s.grades.slice(-30),
      trend: gradeTrend(s.grades),
      error: s.error || '',
    };
  }
}
