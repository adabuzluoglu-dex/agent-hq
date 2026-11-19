// "Best AI for this PC" (the Training page): an AI looks at this PC (memory,
// graphics card, processor, disk), the models it has and could download, how
// fast and how well each did here, and what the team works on, and says which
// local model the team should use. The user picks who looks: Brain 1 (Claude
// or Gemini, coach.js) or the local AI itself (the team's model, on this PC,
// so nothing leaves it).
//
// The AI's pick is checked against Agent HQ's own numbers: only a model from
// the list it was given counts, and one that doesn't fit this PC's memory or
// can't use tools is said so next to it.

import { AGENTS } from './agents.js';
import { growthOf } from './improve.js';
import { RECOMMENDED } from './local.js';
import { CoachError, jsonIn } from './coach.js';

const KEEP = 6; // answers kept
const MIN = 60_000;

export const ADVICE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    best: {
      type: 'object',
      properties: { model: { type: 'string' }, why: { type: 'string' } },
      required: ['model', 'why'],
      additionalProperties: false,
    },
    alternatives: {
      type: 'array',
      items: {
        type: 'object',
        properties: { model: { type: 'string' }, when: { type: 'string' } },
        required: ['model', 'when'],
        additionalProperties: false,
      },
    },
    tips: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'best', 'alternatives', 'tips'],
  additionalProperties: false,
};

const line = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (id) => String(id || '').trim().toLowerCase().replace(/^["'`]|["'`]$/g, '').replace(/:latest$/, '');
const round1 = (n) => Math.round(n * 10) / 10;

// The memory a model needs, when the list doesn't say (about right for the
// models in the list: 2.5 GB → 8, 5.2 → 12, 8 → 17, 18 → 33).
const ramNeedOf = (sizeGB) => Math.round(sizeGB * 1.6 + 4);

// Does a model fit this PC? 'yes' | 'tight' | 'no' (the Local AI page's rule).
export function fitOf(sizeGB, ramNeed, hw) {
  const ram = hw?.ramGB || 0;
  const vram = hw?.vramGB || 0;
  if (!sizeGB) return 'unknown';
  if ((ramNeed || ramNeedOf(sizeGB)) - 1.5 <= ram || sizeGB * 1.2 + 1 <= vram) return 'yes';
  return sizeGB * 1.3 + 2 <= ram ? 'tight' : 'no';
}

// The models it may choose from: the recommended ones and every chat model
// on this PC, with what Agent HQ knows of each. Map: normalized id -> model
export function candidatesOf({ installed = [], hw = {} }) {
  const list = new Map();
  for (const r of RECOMMENDED) {
    list.set(norm(r.id), { id: r.id, sizeGB: r.size, ramGB: r.ram, vision: Boolean(r.vision), tools: true, installed: false, recommended: true });
  }
  for (const m of installed) {
    if (m.embedding) continue;
    const k = norm(m.id);
    const known = list.get(k);
    const sizeGB = known?.sizeGB || round1((m.size || 0) / 1e9);
    list.set(k, {
      ...(known || { recommended: false, ramGB: 0 }),
      id: known?.id || m.id,
      sizeGB,
      installed: true,
      tools: m.tools ?? known?.tools ?? null,
      vision: m.vision ?? known?.vision ?? null,
      thinking: m.thinking ?? null,
      params: m.params || '',
      quantization: m.quantization || '',
      team: Boolean(m.team),
      users: (m.users || []).length,
    });
  }
  for (const c of list.values()) {
    c.ramGB = c.ramGB || ramNeedOf(c.sizeGB || 0);
    c.fit = fitOf(c.sizeGB, c.ramGB, hw);
  }
  return list;
}

// What the AI is told (no task texts, no files: numbers and model names).
export function adviceRequest({ facts, lang }) {
  const system = [
    "You choose the best local AI model for Agent HQ on the user's PC. Agent HQ runs ten AI agents on one model that runs on this PC (Ollama): they research the web, read pages, write reports and plans, save files, delegate to each other and use tools. A model that can't use tools can't do the agents' work.",
    'You get this PC (memory, graphics card, processor, disk), the candidate models with their size, the memory they need, whether they fit, and what was measured here (writing speed, exam scores, scores of checked work), and what the team works on.',
    'Rules:',
    '- Choose only from the candidates, writing the model exactly as its id is written there.',
    '- A model marked "fits: no" can never be the best. A "tight" one only when the measured numbers show it runs well here.',
    '- Measured numbers on this PC count more than what you know in general. Say when a candidate has not been measured here yet.',
    '- Speed matters: below about 8 tokens/s of writing the team waits a long time for every step; below 4 it is painful.',
    '- The language the user works in matters: mention it when a model is weak or strong in it.',
    '- If the model in use now is already the best choice, choose it and say so.',
    'Answer with one JSON object with exactly these fields:',
    '- "summary": two or three sentences for the user: what to use and the main reason.',
    '- "best": { "model": the candidate id, "why": two to four sentences with the numbers that decided it }.',
    '- "alternatives": up to three other candidates, each { "model": id, "when": when it is the better choice (for example: when you need images read, when speed matters more than quality, after more memory) }.',
    '- "tips": up to four short, concrete settings tips for this PC (text read at once, thinking, answers at once, the speed tuning, closing other programs). Only what the numbers support.',
    `Write in ${lang}. Do not invent numbers.`,
  ].join('\n');
  return { system, prompt: facts, schema: ADVICE_SCHEMA };
}

// The AI's answer, checked: null when it has nothing usable.
export function cleanAdvice(data, candidates, text = '') {
  const find = (id) => candidates.get(norm(id)) || null;
  const pick = (c, extra) => ({ model: c.id, installed: c.installed, fit: c.fit, sizeGB: c.sizeGB, ramGB: c.ramGB, tools: c.tools, vision: c.vision, team: Boolean(c.team), ...extra });
  let best = data?.best && find(data.best.model) ? pick(find(data.best.model), { why: line(data.best.why, 900) }) : null;
  let summary = line(data?.summary, 700);
  // an answer that isn't JSON (a small local model): the first candidate it names
  if (!best && !data && text) {
    const plain = String(text).replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
    let first = null;
    for (const c of candidates.values()) {
      const at = plain.toLowerCase().indexOf(norm(c.id));
      if (at >= 0 && (!first || at < first.at)) first = { at, c };
    }
    if (first) best = pick(first.c, { why: '' });
    summary = line(plain, 700);
  }
  if (!best && !summary) return null;
  const seen = new Set(best ? [norm(best.model)] : []);
  const alternatives = (Array.isArray(data?.alternatives) ? data.alternatives : [])
    .map((a) => ({ c: find(a?.model), when: line(a?.when, 300) }))
    .filter(({ c }) => c && !seen.has(norm(c.id)) && seen.add(norm(c.id)))
    .slice(0, 3)
    .map(({ c, when }) => pick(c, { when }));
  const tips = (Array.isArray(data?.tips) ? data.tips : []).map((x) => line(x, 260)).filter((x) => x.length > 3).slice(0, 4);
  // a name it gave that isn't a candidate: said, not used
  const unknown = data?.best?.model && !find(data.best.model) ? line(data.best.model, 80) : '';
  return { summary, best, alternatives, tips, unknown };
}

export class Advisor {
  constructor({ config, store, host, runtime }) {
    this.config = config;
    this.store = store;
    this.host = host;
    this.runtime = runtime;
    this.running = null; // { by, at }
  }

  history() {
    const g = growthOf(this.store);
    return (g.advice ||= []);
  }

  // Why Brain 1 can't be asked ('' when it can).
  coachProblem() {
    return this.runtime.coach ? this.runtime.coach.problem('checkup') : 'coach.off';
  }

  // Why the local AI can't be asked ('' when it can).
  localProblem() {
    const brain = this.config.generalBrain();
    if (!brain.ready || !brain.model) return 'advice.noLocal';
    if (this.host && !this.host.isUp()) return 'advice.localDown';
    if (this.host && this.host.blocks(brain)) return 'advice.localDown';
    if (this.runtime.improving?.kind === 'speed') return 'advice.tuning';
    return '';
  }

  view() {
    const coach = this.runtime.coach?.settings || {};
    return {
      last: this.history()[0] || null,
      older: this.history().slice(1, KEEP).map(({ at, by, advisor, best }) => ({ at, by, advisor, best: best?.model || '' })),
      running: this.running,
      coach: { problem: this.coachProblem(), provider: coach.provider || '', model: coach.model || '' },
      local: { problem: this.localProblem(), model: this.config.generalBrain().model || '' },
    };
  }

  // This PC, the models, the numbers and the team's work, as text.
  async facts() {
    const overview = this.host ? await this.host.overview() : { hardware: {}, models: [] };
    const hw = overview.hardware || {};
    const candidates = candidatesOf({ installed: overview.models || [], hw });
    const g = growthOf(this.store);
    const d = this.config.data;
    const team = this.config.generalBrain().model || '';
    const usage = this.store.usage?.models || {};
    const tps = (u) => (u?.speedMs >= 2000 ? round1(u.speedTokens / (u.speedMs / 1000)) : 0);
    const measured = (id) => {
      const k = norm(id);
      const u = Object.entries(usage).find(([m]) => norm(m) === k)?.[1];
      const exam = g.exams.find((e) => norm(e.model) === k);
      const reviews = g.reviews.filter((r) => !r.failed && norm(r.model) === k).slice(0, 50);
      const speed = this.config.speedOf(id) || this.config.speedOf(`${id}:latest`);
      const bench = d.modelBench?.[id] || d.modelBench?.[`${id}:latest`];
      const parts = [];
      if (speed?.tps) parts.push(`speed test here: ${speed.tps} tokens/s writing${speed.promptTps ? `, ${speed.promptTps} reading` : ''}${speed.gpuPct != null ? `, ${speed.gpuPct}% on the graphics card` : ''}${speed.ctx ? `, ${speed.ctx} tokens at once` : ''}`);
      else if (bench?.tps) parts.push(`speed test here: ${bench.tps} tokens/s`);
      if (u?.calls) parts.push(`real work here: ${u.calls} answers${tps(u) ? ` at ${tps(u)} tokens/s` : ''}`);
      if (exam) parts.push(`exam: ${exam.score}/${exam.of} (${new Date(exam.at).toISOString().slice(0, 10)})`);
      if (reviews.length) parts.push(`checked work: ${(reviews.reduce((n, r) => n + r.score, 0) / reviews.length).toFixed(1)}/10 over ${reviews.length} results`);
      return parts.length ? parts.join('; ') : 'not measured on this PC';
    };
    const tasks = [...this.store.tasks.values()].filter((t) => (t.createdAt || 0) > Date.now() - 30 * 86400_000);
    const failed = {};
    let web = 0;
    let images = 0;
    for (const t of tasks) {
      if (t.status === 'failed' && t.error) failed[t.error] = (failed[t.error] || 0) + 1;
      if ((t.log || []).some((e) => /^(web_search|fetch_url)/.test(e.text || ''))) web += 1;
      if ((t.attachments || []).some((a) => /image/.test(a.kind || a.type || ''))) images += 1;
    }
    const byAgent = AGENTS.map((a) => [a.name, tasks.filter((t) => t.agentId === a.id).length]).filter(([, n]) => n).sort((x, y) => y[1] - x[1]);
    const gpus = (hw.gpus || []).map((x) => `${x.name}${x.vramGB ? ` (${x.vramGB} GB${x.shared ? ' shared' : ''})` : ''}`).join(', ');
    const text = [
      '# This PC',
      `Memory: ${hw.ramGB ?? '?'} GB (${hw.freeRamGB ?? '?'} GB free now). Processor: ${hw.cpu || '?'}, ${hw.cores || '?'} threads.`,
      `Graphics card: ${gpus || 'none found (the processor runs the model)'}${hw.vramGB ? `; ${hw.vramGB} GB of its own memory` : ''}.`,
      `Free disk for models: ${hw.diskFreeGB ?? '?'} GB.`,
      `Local AI app: ${this.host?.state?.app || this.host?.state?.kind || '?'} ${this.host?.state?.version || ''}.`,
      `Agent HQ's own pick by memory alone: ${hw.suggested || '?'}.`,
      '',
      '# Now',
      `The team's model: ${team || 'none chosen'}. Settings: thinking "${d.effort}", ${d.localContext} tokens read at once, ${d.localParallel} answers at once, at most ${d.maxSteps} steps a task.`,
      `The user works in ${this.runtime.languageName()}.`,
      '',
      '# Candidates (id | size | memory it needs | fits this PC | can do | on this PC | measured here)',
      ...[...candidates.values()].map((c) => `- ${c.id} | ${c.sizeGB || '?'} GB | ${c.ramGB} GB | fits: ${c.fit} | ${[c.tools === false ? 'NO tools' : c.tools ? 'tools' : 'tools unknown', c.vision ? 'reads images' : '', c.thinking ? 'thinks' : ''].filter(Boolean).join(', ')} | ${c.installed ? `downloaded${c.team ? ', the team uses it' : ''}` : 'not downloaded'} | ${measured(c.id)}`),
      '',
      '# The team\'s work (last 30 days)',
      `${tasks.length} tasks; ${tasks.filter((t) => t.status === 'done' || t.lastDoneAt).length} finished; ${web} used the web; ${images} came with images.`,
      byAgent.length ? `Most work: ${byAgent.slice(0, 5).map(([n, k]) => `${n} ${k}`).join(', ')}.` : '',
      `Failed tasks by error: ${Object.entries(failed).map(([k, n]) => `${k} ${n}x`).join(', ') || 'none'} (err.localMemory = didn't fit in memory, err.localSlow = no answer in time, err.steps = ran out of steps).`,
    ].filter((l) => l !== '').join('\n');
    return { text, candidates, hw };
  }

  // Asks Brain 1 ('coach') or the local AI ('local'). Resolves to the entry kept.
  async ask(by) {
    if (!['coach', 'local'].includes(by)) throw new CoachError('advice.badWho');
    if (this.running) throw new CoachError('advice.busy');
    const why = by === 'coach' ? this.coachProblem() : this.localProblem();
    if (why) throw new CoachError(why);
    this.running = { by, at: Date.now() };
    this.runtime.emit('growth', { advice: true });
    const started = Date.now();
    try {
      const { text: facts, candidates, hw } = await this.facts();
      const req = adviceRequest({ facts, lang: this.runtime.languageName() });
      let data = null;
      let text = '';
      let advisor = '';
      let who = by;
      if (by === 'coach') {
        const out = await this.runtime.coach.ask({ job: 'checkup', ...req, effort: 'high', signal: AbortSignal.timeout(10 * MIN) });
        ({ data, text } = out);
        advisor = out.model;
        who = this.runtime.coach.settings.provider;
      } else {
        advisor = this.config.generalBrain().model;
        const prompt = `${req.prompt}\n\nAnswer with the JSON object only, no other text.`;
        const out = await this.runtime.think({ prompt, system: req.system, maxSteps: 1, maxTokens: 1800, effort: 'low', signal: AbortSignal.timeout(15 * MIN) });
        text = String(out.text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
        data = jsonIn(text);
      }
      const advice = cleanAdvice(data, candidates, text);
      if (!advice) throw new CoachError('advice.noAnswer', String(text).slice(0, 200));
      const entry = {
        at: Date.now(),
        by: who,
        advisor,
        current: this.config.generalBrain().model || '',
        pc: { ramGB: hw.ramGB, vramGB: hw.vramGB, gpu: (hw.gpus || []).find((x) => !x.shared)?.name || (hw.gpus || [])[0]?.name || '', cores: hw.cores },
        numbers: hw.suggested || '',
        ms: Date.now() - started,
        ...advice,
      };
      const list = this.history();
      list.unshift(entry);
      list.length = Math.min(list.length, KEEP);
      this.store.save();
      return entry;
    } finally {
      this.running = null;
      this.runtime.emit('growth', { advice: true });
    }
  }
}
