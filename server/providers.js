import { attachmentText } from './uploads.js';
import { CoachError } from './coach.js';
import { geminiResults, geminiStep, shrinkGemini } from './gemini.js';
import { ProviderError, explainError, httpError } from './errors.js';
import { DEFAULT_LOCAL_URL, isLocalHost, isMemoryError, kindOf, loadedModels, localBase, modelInfo, runOptions, thinkFor, thinkRefused, unloadModel, warmUp } from './local.js';

// The AI on this PC runs one task to completion as a tool-use loop and
// returns the agent's final answer: Ollama by its own API (runOllama), any
// other local server by the OpenAI protocol (runOpenAI: LM Studio, llama.cpp,
// Jan, vLLM…). Both talk to the runtime through `ctx`:
//   ctx.system, ctx.prompt, ctx.attachments, ctx.tools, ctx.maxSteps, ctx.signal
//   ctx.webTools (false = no web search/fetch)
//   ctx.effort: when a model thinks first (local.js: thinkFor): 'low' never ("think": false
//     on every request), 'medium' at every step when it can, 'auto' to plan at the start of
//     a task (and by ctx.thinkHelps, what the exam found for this model: 'yes' = at every
//     step, 'worse' = never). The user's choice: no exam turns it on against 'low'.
//   ctx.callTool(name, input) -> { content, is_error? }
//   ctx.log(kind, text), ctx.setStatus(status, activity)
//   ctx.onDraft(text) while the answer is being written, ctx.onProgress(note)
//   ctx.addUsage(model, usage), ctx.onStep({ step, max, tps })
//   ctx.local = { context, parallel, webBoost, keepAlive, start(base), speed(model) }
//     speed(model): the model's speed profile (speed.js): how it's loaded on this PC
// Failures are thrown as ProviderError (see errors.js).

// The last step of a task: no more tools, the answer with what the agent has,
// instead of failing with nothing after all that work.
const WRAP_UP = 'You have reached the step limit for this task. Do not use any more tools: write your complete final answer now from what you have found and made, and say briefly what is still unfinished, if anything.';
// …and when a small model keeps making the same call.
const REPEAT_WRAP = 'You keep repeating the same step. Do not use any more tools: write your complete final answer now from what you have found and made, and say briefly what is still unfinished, if anything.';
const lastStep = (ctx, n) => n > 0 && n === ctx.maxSteps - 1;
// A long answer that hits the length limit is continued in the next step
// (up to this size), so e-books and big guides arrive whole.
const CONTINUE = 'Your answer was cut off by the length limit. Continue exactly where it stopped, without repeating anything.';
const MAX_CARRIED = 400_000;
const canContinue = (ctx, n, carried) => n < ctx.maxSteps - 1 && carried.length < MAX_CARRIED;
// Tokens a second; 0 when there's too little to measure (a few tokens, or an
// answer that came back in no time), which would give a meaningless number.
const speedOf = (tokens, ms) => (tokens >= 8 && ms >= 50 ? Math.round((tokens / (ms / 1000)) * 10) / 10 : 0);
const wrapUpNote = (ctx) => ctx.log('info', `Used ${ctx.maxSteps} steps (the limit in Settings), so it wrote its answer with what it had`);

async function runOpenAI(ctx) {
  const { model, apiKey } = ctx.brain;
  const baseUrl = (ctx.brain.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) throw new ProviderError('err.noBaseUrl');
  if (!model) throw new ProviderError('err.noModel');
  // (read at every step: use_feature adds tools in the middle of a task)
  const toolDefs = () => ctx.tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.schema },
  }));
  // Images go in as data URLs; these APIs can't read PDFs, so those are only named.
  const files = ctx.attachments || [];
  const images = files.filter((f) => f.kind === 'image');
  const text = ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf')) +
    (files.some((f) => f.kind === 'pdf') ? `\n\n(The user also attached PDFs this local AI can't open: ${files.filter((f) => f.kind === 'pdf').map((f) => f.name).join(', ')}.)` : '');
  const messages = [
    { role: 'system', content: ctx.system },
    {
      role: 'user',
      content: images.length
        ? [{ type: 'text', text }, ...images.map((f) => ({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.base64}` } }))]
        : text,
    },
  ];
  // A server whose model can't use tools: the web is searched for it before
  // it starts, and its tools are left out.
  let useTools = ctx.tools.length > 0 && !NO_TOOLS.has(`${baseUrl} ${model}`);
  const addResearch = async () => {
    const notes = ctx.webTools && ctx.research ? await searchForTask(ctx) : '';
    if (!notes) return;
    const user = messages[1];
    if (typeof user.content === 'string') user.content += notes;
    else user.content[0].text += notes;
  };
  if (!useTools || ctx.local?.webBoost) await addResearch();
  let carried = '';
  const guard = loopGuard();
  let forceFinal = false;
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.setStatus('thinking');
    const names = new Set(ctx.tools.map((t) => t.name));
    const final = lastStep(ctx, step) || forceFinal;
    if (final && messages.at(-1).role !== 'user') {
      messages.push({ role: 'user', content: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else wrapUpNote(ctx);
    }
    // the server reads only so much at once (the setting): make room first
    const shortened = fitContext(messages, Number(ctx.local?.context) || 16384);
    if (shortened) ctx.log('info', `Made room in the AI's memory: shortened ${shortened} older part${shortened === 1 ? '' : 's'} of the work so the instructions and the task stay in view`);
    let data;
    let toolsRefused = false;
    const release = await localSlot(ctx.signal, ctx, { label: ctx.agentName || '' });
    const started = Date.now();
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: ctx.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, ...(Number.isFinite(ctx.temperature) ? { temperature: ctx.temperature } : {}), ...(useTools ? { tools: toolDefs(), ...(final ? { tool_choice: 'none' } : {}) } : {}) }),
      });
      if (!res.ok) {
        const body = await res.text();
        // the model or the server can't take tools: carry on without them
        if (useTools && step === 0 && res.status >= 400 && /tool|function/i.test(body)) toolsRefused = true;
        else throw httpError(res.status, body);
      } else data = await res.json();
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      throw localError(err);
    } finally {
      release();
    }
    if (toolsRefused) {
      NO_TOOLS.add(`${baseUrl} ${model}`);
      useTools = false;
      ctx.log('info', `${model} can't use tools here, so it works without files or teammates (Agent HQ searches the web for it). Pick a model with tool support for the full agent.`);
      if (!ctx.local?.webBoost) await addResearch();
      step--;
      continue;
    }
    const ms = Date.now() - started;
    ctx.addUsage(model, { input_tokens: data.usage?.prompt_tokens || 0, output_tokens: data.usage?.completion_tokens || 0, ms });
    ctx.onStep?.({ step: step + 1, max: ctx.maxSteps, tps: speedOf(data.usage?.completion_tokens, ms) });
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new ProviderError('err.empty');
    let calls = msg.tool_calls || [];
    // a model that writes its tool call out as text: still a tool call
    if (!calls.length && useTools && !final) {
      const written = textToolCalls(msg.content, names);
      if (written.length) {
        calls = written.map((c, i) => ({ id: `text_call_${step}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
        msg.content = '';
        msg.tool_calls = calls;
        ctx.log('info', `Understood ${written.map((c) => c.name).join(', ')} written out as text, and ran it`);
      }
    }
    messages.push(msg);
    if (!calls.length) {
      const answer = (msg.content || '').trim();
      if (data.choices[0].finish_reason === 'length' && answer && canContinue(ctx, step, carried)) {
        carried += msg.content;
        messages.push({ role: 'user', content: CONTINUE });
        ctx.log('info', 'The answer hit the length limit; it carries on writing');
        continue;
      }
      const whole = carried ? (carried + (msg.content || '')).trim() : answer;
      ctx.onDraft?.(whole);
      return whole;
    }
    if (msg.content) ctx.log('thought', msg.content);
    if (calls.some((c) => LONG_WAITS.has(c.function?.name))) yieldSlot(ctx);
    for (const call of calls) {
      let input;
      try {
        input = JSON.parse(call.function?.arguments || '{}');
      } catch {
        input = null;
      }
      const repeated = input ? guard.check(call.function.name, input) : null;
      const out = !input ? { content: 'Arguments were not valid JSON', is_error: true } : repeated || (await ctx.callTool(call.function.name, input));
      messages.push({ role: 'tool', tool_call_id: call.id, content: out.content });
    }
    if (guard.stuck) forceFinal = true;
  }
  throw new ProviderError('err.steps');
}

// ---------- AI on this PC ----------

// A few agents at a time use the local AI; the others wait their turn, so
// the PC stays usable and each answer comes at a sensible speed.
//
// The local AI keeps the text it read last in memory (a prompt cache, one for
// each request it answers at a time): the next request only has to read what
// differs. A task's next step is its last step plus a little, so it's read in
// no time, as long as nothing else used that place in between. When agents
// take turns step by step, every step makes the model read its whole task
// again. So a place is kept for the task that used it last while its tool runs
// (a few seconds): it comes back and reads on. Other tasks get the place when
// the task is finished, waits for the user or for teammates (yieldSlot), stays
// away longer than a tool takes, or when they have waited long enough.
const SLOT_GRACE_MS = 6000; // how long a place waits for its task to come back
const SLOT_FAIR_MS = 120_000; // a waiting task isn't kept out longer than this by one that keeps coming back
let localLimit = 2;
// The places: this PC's (target 'local') and, with the power of other PCs
// (pool.js, Server › ⚡ Power), each helper's. A task keeps to the place it
// used last, also on another PC: that PC still has its text in memory.
const slots = []; // { busy, owner, freedAt, target, gone, label, model, since }
const localQueue = []; // { owner, go, since, model, remote, ask, label }
let slotTimer = null;
let pool = null; // the mother's pool of helpers (server/pool.js), when there is one
let helpers = new Map(); // helper id → { name, models: Set, loaded: Set, guess, caps }
export function setPool(p) {
  pool = p;
}
// A helper came or went, or changed its places: look at the line again.
export function poolChanged() {
  nextLocal();
}
function syncSlots() {
  const want = new Map([['local', localLimit]]);
  helpers = new Map();
  for (const t of pool?.targets() || []) {
    want.set(t.id, t.slots);
    helpers.set(t.id, { name: t.name, models: new Set(t.models), loaded: new Set(t.loaded || []), guess: t.guess || 0.9, caps: t.caps || [] });
  }
  const have = new Map();
  for (let i = slots.length - 1; i >= 0; i--) {
    const x = slots[i];
    const n = (have.get(x.target) || 0) + 1;
    if (x.gone || n > (want.get(x.target) || 0)) {
      // (a place on a PC that left, or one place too many: gone once it's free)
      x.gone = true;
      if (!x.busy) slots.splice(i, 1);
      continue;
    }
    have.set(x.target, n);
  }
  for (const [target, n] of want) {
    for (let i = have.get(target) || 0; i < n; i++) slots.push({ busy: false, owner: null, freedAt: 0, target, gone: false });
  }
}
const hasModel = (target, model) => {
  const m = helpers.get(target)?.models;
  return Boolean(m && model && (m.has(model) || m.has(`${model}:latest`)));
};
// How fast a place answers this model (tokens a second): measured, or a guess
// next to this PC's (pool.guess: a little below, so this PC goes first, or
// well above for a graphics card where this PC has none). A helper with the
// model in memory already counts a little faster (no loading first). The
// pool's mode can put this PC last ('helpers') or first ('here').
function scoreOf(target, model) {
  const own = pool?.speedOf('local', model) || 0;
  const mode = pool?.data?.mode || 'fastest';
  if (target === 'local') return mode === 'helpers' ? 1e-6 : mode === 'here' ? 1e9 : (own || 1) + 0.01;
  const h = helpers.get(target);
  const base = pool?.speedOf(target, model) || (own || 1) * (h?.guess || 0.9);
  return base * (h?.loaded.has(model) || h?.loaded.has(`${model}:latest`) ? 1.15 : 1);
}
// What runs on each PC right now: { local: [{ label, model, since }], helperId: […] }
export function activity() {
  const out = {};
  for (const x of slots) if (x.busy) (out[x.target] ||= []).push({ label: x.label || '', model: x.model || '', since: x.since || 0 });
  return out;
}
// A free helper place for one request from outside the agents' line (the
// Chat page, the model API): only when a helper has the model, and it's
// faster than this PC or this PC's places are all taken (opts.http: the
// helper must run more than /api/chat). Resolves at once: a release (with
// .target and .pc), or null to run here as before.
export function takeHelper(model, { label = '', http = false } = {}) {
  if (!pool || !model) return null;
  syncSlots();
  const now = Date.now();
  const free = slots.filter((x) => !x.busy && !x.gone && x.target !== 'local' && hasModel(x.target, model) && (!http || helpers.get(x.target)?.caps.includes('http')) && (!x.owner || now - x.freedAt >= SLOT_GRACE_MS));
  if (!free.length) return null;
  const best = free.reduce((a, b) => (scoreOf(b.target, model) > scoreOf(a.target, model) ? b : a));
  const localFull = !slots.some((x) => x.target === 'local' && !x.busy && !x.gone);
  if (!localFull && scoreOf(best.target, model) <= scoreOf('local', model)) return null;
  best.busy = true;
  best.owner = null;
  Object.assign(best, { label, model, since: now });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    best.busy = false;
    best.freedAt = Date.now();
    nextLocal();
  };
  release.target = best.target;
  release.pc = helpers.get(best.target)?.name || 'another PC';
  release.forget = () => {};
  return release;
}
function freeSlotFor(req, now, localOk = true) {
  const free = slots.filter((x) => !x.busy && !x.gone && (x.target === 'local' ? localOk : req.remote && hasModel(x.target, req.model)));
  // the place this task used last: its text is still known there
  const mine = free.find((x) => x.owner === req.owner);
  if (mine) return mine;
  const best = (list) => list.reduce((a, b) => (scoreOf(b.target, req.model) > scoreOf(a.target, req.model) ? b : a), list[0]) || null;
  // or the fastest one nobody is coming back to
  const open = free.filter((x) => !x.owner || now - x.freedAt >= SLOT_GRACE_MS);
  if (open.length) return best(open);
  // or any, once this task has waited its fair time
  return now - req.since >= SLOT_FAIR_MS ? best(free) : null;
}

// ---------- one model in memory ----------
//
// On this PC's Ollama (the host's address) one model is in memory at a time:
// the model of the work at hand. Two would share the graphics card's memory,
// and then each runs partly on the processor, at a fraction of its speed.
// The local AI has a "turn" for one model: its requests go (as many at once
// as there are places), requests for another model wait. Tasks that want the
// same model stay together: while another model waits, no new task joins the
// turn, and the tasks in it (its members) work on to their end. The turn goes
// to the other model once nothing of the current one runs and its members are
// finished or away (waiting for the user or for teammates, or quiet longer
// than a tool takes). Then the other models leave memory, and the waiting one
// is loaded with its own options (runOptions); already there, nothing is
// unloaded or loaded again. A model that can't be loaded: the one before is
// loaded back, the host says why, and the requests for it fail with the
// reason. Only requests that may run elsewhere (on a helper PC) don't wait.
// Nothing of this for an address on another computer, another local AI app
// or a helper PC: it's this PC's Ollama only.
// A task in the turn keeps it while it works, but not without end: once
// another model's work has waited this long, the turn goes to it after the
// answers being written now (the task carries on after that one's work,
// with its model loaded back). One swap every few minutes at most.
const MEMBER_MS = SLOT_FAIR_MS; // a task that didn't ask for this long isn't waited for
const TURN_FAIR_MS = Number(process.env.HQ_TURN_FAIR_MS) || 180_000;
const FAILED_MS = 60_000; // a model that couldn't be loaded isn't tried again at once
// kind: what answers at base ('ollama', or 'openai' for LM Studio, llama.cpp…: no turns there)
let engine = { base: '', kind: '', keepAlive: () => '30m', optionsFor: null, onError: null, onSwitch: null, onTurn: null };
const turn = { model: '', inflight: 0, members: new Map(), switching: '', holds: 0, holdWhy: [], failed: null, since: 0 };

// The host says where this PC's Ollama is and how a model is loaded there.
//   base: its address; keepAlive(); optionsFor(model) -> runOptions;
//   onError(model, error): a model couldn't be loaded; onSwitch(model, unloaded)
//   onTurn(view): what the screens show of the turn changed (turnView)
export function setEngine(e) {
  const moved = 'base' in e && e.base !== engine.base;
  engine = { ...engine, ...e };
  if (moved) {
    turn.model = '';
    turn.members.clear();
    noteTurn();
  }
}

// What the screens show of the turn: { model (whose turn it is, '' = none yet),
// since (when it got it), switching (a model being brought into memory),
// held (why the engine is held: 'restart', 'tune', 'takeover'), waiting:
// [{ model, n, since }] (other models' requests waiting for their turn) }.
// Only what a person reads: not every request that starts or ends.
export function turnView() {
  const waiting = new Map();
  for (const r of localQueue) {
    if (!r.gated || same(r.model, turn.model)) continue;
    const w = waiting.get(r.model) || { model: r.model, n: 0, since: r.since };
    w.n++;
    w.since = Math.min(w.since, r.since);
    waiting.set(r.model, w);
  }
  return {
    model: turn.model,
    since: turn.model ? turn.since : 0,
    switching: turn.switching,
    held: turn.holds ? turn.holdWhy[turn.holdWhy.length - 1] || 'hold' : '',
    waiting: [...waiting.values()].sort((a, b) => a.since - b.since),
  };
}
let turnShown = '';
function noteTurn() {
  if (!engine.onTurn) return;
  const view = turnView();
  const key = JSON.stringify(view);
  if (key === turnShown) return;
  turnShown = key;
  try {
    engine.onTurn(view);
  } catch {
    // (a screen's trouble isn't the turn's)
  }
}
const gatedBase = (base) => Boolean(engine.base) && (!engine.kind || engine.kind === 'ollama') && localBase(base || '') === engine.base && isLocalHost(engine.base);
const same = (a, b) => Boolean(a && b) && (a === b || `${a}:latest` === b || a === `${b}:latest`);
const freshMember = (owner, now) => turn.members.has(owner) && now - turn.members.get(owner) < MEMBER_MS;
const anyMember = (now) => [...turn.members.values()].some((at) => now - at < MEMBER_MS);
// another model's work waits (requests that never bring their model in don't count: they don't get a turn)
const othersWaiting = () => localQueue.filter((r) => r.gated && !r.noSwitch && !same(r.model, turn.model));
const otherWaits = () => othersWaiting().length > 0;
const otherWaitedLong = (now) => othersWaiting().some((r) => now - r.since >= TURN_FAIR_MS);

// May this request use this PC's Ollama now? 'go' | 'wait' | 'switch' (its
// model gets the turn: start that) | 'adopt' (the same, only when it's in
// memory already) | 'fail' (its model just failed to load, or it may not
// bring its model in while another one has the turn)
function turnFor(req, now) {
  if (!req.gated) return 'go';
  if (turn.holds || turn.switching) return 'wait';
  // the model in memory: on, unless another model waits (then only the tasks in the middle of their
  // work go on, and not even they once it has waited TURN_FAIR_MS)
  if (turn.model && same(req.model, turn.model)) return !otherWaits() || (freshMember(req.owner, now) && !otherWaitedLong(now)) ? 'go' : 'wait';
  // a request that may not load a model (reading ahead, our own AI's tutor): another model has the
  // turn, so it can't be answered now (it isn't kept waiting for nothing, nor in anyone's way)
  if (req.noSwitch && turn.model) return 'fail';
  if (turn.inflight || (anyMember(now) && now - req.since < TURN_FAIR_MS)) return 'wait';
  // no model has the turn yet: its model gets it only if it's in memory already (switchTo: adopt)
  if (req.noSwitch) return 'adopt';
  if (turn.failed && same(turn.failed.model, req.model) && now - turn.failed.at < FAILED_MS) return 'fail';
  return 'switch';
}

function grantTurn(req, now) {
  turn.inflight++;
  turn.members.set(req.owner, now);
}

function endTurn(owner, keep) {
  turn.inflight = Math.max(0, turn.inflight - 1);
  if (!keep) turn.members.delete(owner);
  else if (turn.members.has(owner)) turn.members.set(owner, Date.now());
}

function loadError(model, error) {
  const detail = String(error || `${model} couldn't be loaded`).slice(0, 400);
  return isMemoryError(detail) ? new ProviderError('err.localMemory', { detail }) : new ProviderError('err.overloaded', { transient: true, detail });
}

// The turn goes to this model: the others leave memory, it's loaded (a
// moment later, by its first request, when nothing had to make room).
//   adopt: only when it's in memory already (nothing is loaded for it)
function switchTo(model, { adopt = false } = {}) {
  turn.switching = model;
  noteTurn();
  (async () => {
    const base = engine.base;
    const loaded = await loadedModels(base);
    const others = loaded.filter((m) => !same(m.id, model));
    const there = loaded.some((m) => same(m.id, model));
    if (adopt && !there) {
      for (const r of localQueue.filter((x) => x.gated && x.noSwitch && same(x.model, model))) {
        localQueue.splice(localQueue.indexOf(r), 1);
        r.fail(new Error('another model has the turn'));
      }
      return;
    }
    for (const m of others) await unloadModel(base, m.id);
    // (Ollama lets go of the memory a moment after it says so)
    for (let i = 0; others.length && i < 40; i++) {
      const left = await loadedModels(base);
      if (!left.some((m) => others.some((o) => same(o.id, m.id)))) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (others.length && !there) {
      const res = await warmUp(base, model, engine.keepAlive(), { options: await engine.optionsFor?.(model).catch(() => null) });
      if (!res.ok) {
        // not left without a model: the one that was there comes back
        const back = others[0].id;
        await warmUp(base, back, engine.keepAlive(), { options: await engine.optionsFor?.(back).catch(() => null) });
        turn.model = back;
        turn.since = Date.now();
        turn.failed = { model, error: res.error, at: Date.now() };
        engine.onError?.(model, res.error);
        for (const r of localQueue.filter((x) => x.gated && same(x.model, model))) {
          localQueue.splice(localQueue.indexOf(r), 1);
          r.fail(loadError(model, res.error));
        }
        return;
      }
    }
    if (!same(turn.model, model)) turn.since = Date.now();
    turn.model = model;
    turn.failed = null;
    if (others.length) engine.onSwitch?.(model, others.map((m) => m.id));
  })()
    .catch(() => {
      turn.model = ''; // (looked at again with the next request)
    })
    .finally(() => {
      turn.switching = '';
      turn.members.clear();
      // the tasks that waited for this model are its turn now
      const now = Date.now();
      for (const r of localQueue) if (r.gated && same(r.model, turn.model)) turn.members.set(r.owner, now);
      nextLocal();
    });
}

// This PC's Ollama to one caller alone (a restart, the speed tuning): new
// requests wait, and it resolves once nothing runs there; release() lets them
// go on (whatever is in memory then is looked at again first).
//   why: what holds it, for the screens ('restart', 'tune', 'takeover')
export function holdEngine({ signal, why = 'hold' } = {}) {
  turn.holds++;
  turn.holdWhy.push(why);
  noteTurn();
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    turn.holds = Math.max(0, turn.holds - 1);
    const i = turn.holdWhy.lastIndexOf(why);
    if (i >= 0) turn.holdWhy.splice(i, 1);
    turn.model = '';
    turn.members.clear();
    nextLocal();
  };
  return new Promise((resolve, reject) => {
    const look = () => {
      if (signal?.aborted) {
        release();
        return reject(signal.reason || new Error('aborted'));
      }
      if (!turn.inflight && !turn.switching) return resolve(release);
      setTimeout(look, 200);
    };
    look();
  });
}

// What this PC's Ollama is doing: { model (its turn, '' = not known), busy (requests
// running, a model being swapped in, or tasks in the middle of their work), held
// (a restart or the speed tuning has it), waiting (models asked for) }
export function engineState(now = Date.now()) {
  return {
    model: turn.model,
    busy: Boolean(turn.inflight || turn.switching || anyMember(now)),
    held: turn.holds > 0,
    waiting: [...new Set(localQueue.filter((r) => r.gated).map((r) => r.model))],
  };
}

// A turn on this PC's Ollama for one request from outside the agents' places
// (the Chat page, the "Try it" box, the model API, loading a model): it waits
// while another model's work runs, and its model is loaded first, as for a
// task. keep: the caller comes back for more (yieldSlot(owner) when it's done).
// noSwitch: only with the model in memory now (it fails instead of loading it).
// Resolves to release(); an address that isn't this PC's Ollama goes at once.
export function modelTurn(model, { signal, owner = null, label = '', base = engine.base, keep = false, noSwitch = false } = {}) {
  if (!model || !gatedBase(base)) return Promise.resolve(Object.assign(() => {}, { target: 'local', pc: '', forget: () => {} }));
  return localSlot(signal, owner, { model, label, base, lane: false, keep, noSwitch });
}

function nextLocal() {
  clearTimeout(slotTimer);
  slotTimer = null;
  syncSlots();
  const now = Date.now();
  for (let i = 0; i < localQueue.length;) {
    const req = localQueue[i];
    const step = turnFor(req, now);
    if (step === 'fail') {
      localQueue.splice(i, 1);
      req.fail(req.noSwitch ? new Error('another model has the turn') : loadError(req.model, turn.failed?.error));
      continue;
    }
    if (step === 'switch' || step === 'adopt') switchTo(req.model, { adopt: step === 'adopt' });
    const localOk = step === 'go';
    if (!req.lane) {
      if (!localOk) {
        i++;
        continue;
      }
      localQueue.splice(i, 1);
      if (req.gated) grantTurn(req, now);
      req.go(null);
      continue;
    }
    const slot = freeSlotFor(req, now, localOk);
    if (!slot) {
      // a helper without this model: it downloads it (when its owner allows that)
      if (req.remote && req.ask && req.model && helpers.size && ![...helpers.keys()].every((id) => hasModel(id, req.model))) pool?.ask(req.model);
      i++;
      continue;
    }
    localQueue.splice(i, 1);
    slot.busy = true;
    slot.owner = req.owner;
    slot.gated = slot.target === 'local' && req.gated;
    if (slot.gated) grantTurn(req, now);
    Object.assign(slot, { label: req.label, model: req.model, since: now });
    req.go(slot);
  }
  if (localQueue.length) {
    const waits = [];
    // someone still waits for a place that is kept for its task: look again when the keeping ends
    const kept = slots.filter((x) => !x.busy && x.owner && !x.gone);
    if (kept.length) waits.push(...kept.map((x) => x.freedAt + SLOT_GRACE_MS - now), ...localQueue.map((r) => r.since + SLOT_FAIR_MS - now));
    // another model waits for tasks of this one that are away: look again when they count as gone
    if (!turn.switching && !turn.holds && !turn.inflight && otherWaits()) {
      waits.push(...[...turn.members.values()].map((at) => at + MEMBER_MS - now).filter((ms) => ms > 0));
      // (or when one of them has waited its fair time)
      waits.push(...othersWaiting().map((r) => r.since + TURN_FAIR_MS - now).filter((ms) => ms > 0));
    }
    if (waits.length) {
      slotTimer = setTimeout(nextLocal, Math.max(50, Math.min(...waits)));
      slotTimer.unref?.();
    }
  }
  noteTurn();
}
// A turn for one request of a task (owner: anything that is the same for all
// steps of the task). Resolves to release(), with release.target ('local' or
// a helper's id) and release.pc. opts.remote: it may run on a helper (an
// Ollama request), opts.model: the model it needs there. opts.base: the
// address it's for (this PC's Ollama: one model in memory, see above);
// opts.lane: false for a request that doesn't take one of the agents' places
// (modelTurn); opts.noSwitch: it fails instead of bringing its model in.
function localSlot(signal, owner = null, { model = '', remote = false, label = '', ask = true, base = '', lane = true, keep = true, noSwitch = false } = {}) {
  return new Promise((resolve, reject) => {
    let released = false;
    const req = { owner: owner || {}, since: Date.now(), model, remote: remote && Boolean(pool), label, ask, gated: gatedBase(base) && Boolean(model), lane, noSwitch };
    const done = () => signal?.removeEventListener('abort', onAbort);
    req.fail = (err) => {
      done();
      reject(err);
    };
    req.go = (slot) => {
      done();
      const gated = slot ? slot.gated : req.gated;
      const release = () => {
        if (released) return;
        released = true;
        if (slot) {
          slot.busy = false;
          slot.freedAt = Date.now();
        }
        if (gated) endTurn(req.owner, keep);
        nextLocal();
      };
      release.target = slot ? slot.target : 'local';
      release.pc = !slot || slot.target === 'local' ? '' : helpers.get(slot.target)?.name || 'another PC';
      // (that place didn't work out: the task doesn't come back to it)
      release.forget = () => {
        if (slot && slot.owner === req.owner) slot.owner = null;
      };
      resolve(release);
    };
    const onAbort = () => {
      const i = localQueue.indexOf(req);
      if (i >= 0) localQueue.splice(i, 1);
      reject(signal.reason || new Error('aborted'));
      nextLocal(); // (a model that waited may have been all that held another one back)
    };
    localQueue.push(req);
    signal?.addEventListener('abort', onAbort, { once: true });
    nextLocal();
  });
}
// The task doesn't come back soon (it's finished, or waits for the user or
// for teammates): its place is free for the others at once, and it no longer
// keeps its model's turn.
export function yieldSlot(owner) {
  let any = turn.members.delete(owner);
  for (const slot of slots) {
    if (slot.owner === owner && !slot.busy) {
      slot.owner = null;
      any = true;
    }
  }
  if (any) nextLocal();
}
// Tools an agent waits in for a long time.
const LONG_WAITS = new Set(['ask_user', 'wait_for_teammates']);

const STEP_MS = 20 * 60_000; // one reply from a slow PC
// The most a model writes in one step (its thinking included). A longer answer
// carries on in the next step; a model that lost its way doesn't write for an hour.
const STEP_TOKENS = 4096;

// A model that is stuck writes the same piece again and again until its memory
// is full (small models do this, mostly with many tools to choose from). The
// length of the piece when the text ends in one piece of 8 to 300 characters
// written over and over (6 times in a row, 10 for a short piece), else 0.
// Lines of a form or an empty table repeat by design: a piece without words
// doesn't count.
export function repeatedTail(text) {
  const tail = text.length > 3000 ? text.slice(-3000) : text;
  if (tail.length < 96) return 0;
  for (let p = 8; p <= 300; p++) {
    const need = p < 30 ? 10 : 6;
    if (p * need > tail.length) break;
    const unit = tail.slice(-p);
    if ((unit.match(/[\p{L}\p{N}]/gu) || []).length < 4) continue;
    let n = 1;
    while (n < need && tail.slice(-(n + 1) * p, -n * p) === unit) n++;
    if (n >= need) return p;
  }
  return 0;
}
// The text without the repeats at its end (one copy stays).
function withoutRepeats(text, p) {
  const unit = text.slice(-p);
  let out = text;
  while (out.length >= 2 * p && out.slice(-2 * p, -p) === unit) out = out.slice(0, -p);
  return out;
}
const NO_TOOLS = new Set(); // local models that turned out not to support tools
const NO_THINK = new Set(); // local models (or an old Ollama) that won't take "think": asked without it

// The local AI isn't running: wait and retry (and try to start Ollama).
function localError(err) {
  if (err instanceof ProviderError) return err;
  const code = err?.cause?.code || err?.code || '';
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH/.test(code) || /fetch failed/i.test(err?.message || '')) {
    return new ProviderError('err.localDown', { transient: true, detail: code || err.message });
  }
  if (err?.name === 'TimeoutError') return new ProviderError('err.localSlow', { transient: true });
  return explainError(err);
}

// Thinking models may put their reasoning in <think> tags.
const visible = (text) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();

// ---------- helping small local models along ----------

// A rough count of the tokens a message takes (about 3 characters each in
// English and Turkish, a fixed amount for an image).
const tokensOf = (m) =>
  Math.ceil(((typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content || '').length) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0)) / 3.2) +
  (m.images?.length || 0) * 800 + 4;
export const conversationTokens = (messages) => messages.reduce((n, m) => n + tokensOf(m), 0);

// A local AI reads at most `limit` tokens at once. When the conversation
// grows past that, Ollama quietly drops its start, which is the agent's
// instructions and the task. Before that happens, older tool results (then
// older notes, then the middle of the task) are shortened instead; the
// instructions are never touched. Returns how many messages were shortened.
export function fitContext(messages, limit, reserve = 1536) {
  const budget = Math.max(1024, limit - reserve); // room left for the answer
  let total = conversationTokens(messages);
  if (total <= budget) return 0;
  let cut = 0;
  const cutText = (text, keep) => (text.length > keep + 100 ? `${text.slice(0, keep)}\n[… shortened to fit the AI's memory: ${text.length - keep} more characters were here]` : text);
  // long text the agent sent with a tool (a whole file it saved, say)
  const cutArgs = (args, keep) => Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? cutText(v, keep) : v]));
  const cutCall = (c, keep) => {
    const fn = c.function || {};
    if (typeof fn.arguments === 'string') {
      try {
        return { ...c, function: { ...fn, arguments: JSON.stringify(cutArgs(JSON.parse(fn.arguments), keep)) } };
      } catch {
        return c;
      }
    }
    return fn.arguments && typeof fn.arguments === 'object' ? { ...c, function: { ...fn, arguments: cutArgs(fn.arguments, keep) } } : c;
  };
  const shrink = (m, keep) => {
    const before = tokensOf(m);
    if (typeof m.content === 'string') m.content = cutText(m.content, keep);
    if (Array.isArray(m.tool_calls)) m.tool_calls = m.tool_calls.map((c) => cutCall(c, keep));
    const after = tokensOf(m);
    if (after < before) {
      total -= before - after;
      cut++;
    }
  };
  const work = messages.slice(2); // everything after the instructions and the task
  // 1) older results and calls, oldest first (the newest two stay whole)
  for (const m of work.slice(0, -2)) {
    if (total <= budget) break;
    shrink(m, m.role === 'tool' ? 600 : 300);
  }
  // 2) still too long: shorter still, up to the newest message
  for (const m of work.slice(0, -1)) {
    if (total <= budget) break;
    shrink(m, 200);
  }
  // 3) the newest result alone is too big: keep what fits
  if (total > budget && work.length) {
    const last = work.at(-1);
    shrink(last, Math.max(1200, Math.floor((budget - (total - tokensOf(last))) * 3.2)));
  }
  // 4) the task itself (research notes, attached files): keep its start and end
  const task = messages[1];
  if (total > budget && task && typeof task.content === 'string' && task.content.length > 2400) {
    const room = Math.max(1800, Math.floor((budget - (total - tokensOf(task))) * 3.2));
    if (room < task.content.length) {
      const before = tokensOf(task);
      const head = Math.floor(room * 0.75);
      task.content = `${task.content.slice(0, head)}\n[… the middle was shortened to fit the AI's memory …]\n${task.content.slice(-(room - head))}`;
      total -= before - tokensOf(task);
      cut++;
    }
  }
  return cut;
}

// Small models sometimes write a tool call as text instead of making it:
// <tool_call>{…}</tool_call>, a bare JSON object (maybe in a code block), or
// name({…}). Those are understood as calls of the tools that exist.
export function textToolCalls(content, names) {
  const text = visible(String(content || ''));
  if (!text) return [];
  const found = [];
  const parse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const add = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) return obj.forEach(add);
    const name = obj.name || obj.tool || obj.function?.name;
    let args = obj.arguments ?? obj.parameters ?? obj.args ?? obj.input ?? obj.function?.arguments ?? {};
    if (typeof args === 'string') args = parse(args);
    if (names.has(name) && args && typeof args === 'object' && !Array.isArray(args)) found.push({ name, args });
  };
  for (const m of text.matchAll(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g)) add(parse(m[1]));
  if (!found.length) {
    const fenced = text.match(/^```(?:json|tool_call|tool)?\s*([\s\S]*?)\s*```$/);
    const body = (fenced ? fenced[1] : text).trim();
    if (/^[[{]/.test(body)) add(parse(body));
  }
  if (!found.length) {
    const m = text.match(/^([a-z_]+)\s*\(\s*(\{[\s\S]*\})\s*\)$/);
    if (m && names.has(m[1])) {
      const args = parse(m[2]);
      if (args && typeof args === 'object') found.push({ name: m[1], args });
    }
  }
  return found.slice(0, 5);
}

// Small models sometimes make the same call again and again. A repeat isn't
// run (the model is told to use what it has); after three, it writes its answer.
const REPEATABLE = new Set(['wait_for_teammates']);
export function loopGuard() {
  const seen = new Map();
  let repeats = 0;
  return {
    check(name, input) {
      if (REPEATABLE.has(name)) return null;
      const key = `${name} ${JSON.stringify(input)}`;
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n === 1) return null;
      repeats++;
      return { content: `You already called ${name} with exactly these arguments; its result is above. Don't repeat it: use what you have, try something different, or write your final answer.`, is_error: true };
    },
    get stuck() {
      return repeats >= 3;
    },
  };
}

// One streamed reply from Ollama's own API (it takes the context size, which
// its OpenAI-style API ignores).
// A request that ran on a helper PC and didn't work out: the step runs again elsewhere.
const elsewhere = (why) => Object.assign(new Error(String(why || 'the other PC stopped answering')), { elsewhere: true });

async function ollamaChat(base, body, ctx, target = 'local') {
  let res;
  const stop = new AbortController(); // ends a reply that repeats itself
  const remote = target !== 'local' && Boolean(pool);
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(STEP_MS), stop.signal]);
  const ask = { ...body, stream: true, keep_alive: ctx.local?.keepAlive ?? '30m' };
  try {
    res = remote
      ? await pool.chat(target, ask, signal, { label: ctx.agentName || 'Agent HQ' })
      : await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask), signal });
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (remote) throw elsewhere(err.message);
    throw localError(err);
  }
  if (!res.ok && remote) {
    const text = await res.text().catch(() => '');
    // (a model the helper doesn't have, its AI down, too little memory there…)
    if (!/does not support tools/i.test(text)) throw elsewhere(`${res.status} ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (/does not support tools/i.test(text)) throw Object.assign(new Error(text), { noTools: true });
    // (an Ollama or a model that won't take "think": asked again without it, not an error)
    if (res.status === 400 && 'think' in body && thinkRefused(text)) throw Object.assign(new Error(text), { noThink: true });
    if (res.status === 404 || /model .*not found|try pulling/i.test(text)) throw new ProviderError('err.localModel', { detail: text.slice(0, 300) });
    throw httpError(res.status, text);
  }
  let content = '';
  let thinking = '';
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const timing = { totalMs: 0, evalMs: 0, promptMs: 0, loadMs: 0, thinkMs: 0 };
  let thinkFrom = 0; // when it started thinking, and when the answer (or a tool call) began
  let thinkTo = 0;
  let doneReason = '';
  let finished = false;
  const started = Date.now();
  let lastDraft = 0;
  let lastThought = 0;
  let looped = false;
  let checkedAt = 0;
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (!line) continue;
        const data = JSON.parse(line);
        if (data.error) throw new ProviderError('err.request', { detail: String(data.error) });
        const m = data.message || {};
        if (m.content) content += m.content;
        if (m.thinking) {
          thinking += m.thinking;
          thinkFrom ||= Date.now();
        }
        if (m.tool_calls?.length) calls.push(...m.tool_calls);
        if (thinkFrom && !thinkTo && (m.content || m.tool_calls?.length)) thinkTo = Date.now();
        if (data.done) {
          finished = true;
          doneReason = data.done_reason || '';
          usage.input_tokens = data.prompt_eval_count || 0;
          usage.output_tokens = data.eval_count || 0;
          const ms = (ns) => Math.round((Number(ns) || 0) / 1e6);
          Object.assign(timing, { evalMs: ms(data.eval_duration), promptMs: ms(data.prompt_eval_duration), loadMs: ms(data.load_duration) });
        }
        // stuck writing the same piece again and again? (looked at every few hundred characters)
        if (content.length + thinking.length - checkedAt > 300) {
          checkedAt = content.length + thinking.length;
          const p = repeatedTail(content) || 0;
          const q = p ? 0 : repeatedTail(thinking);
          if (p || q) {
            looped = true;
            if (p) content = withoutRepeats(content, p);
            else thinking = withoutRepeats(thinking, q);
            stop.abort();
            break;
          }
        }
        // what a thinking model is working out, as it thinks (shown as its activity)
        if (m.thinking && Date.now() - lastThought > 700) {
          lastThought = Date.now();
          ctx.onProgress?.(thinking.slice(-200));
        }
        // the answer as it's written (once it's clearly an answer, not a note before a tool call)
        if (!calls.length && content.length > 200 && Date.now() - lastDraft > 400) {
          lastDraft = Date.now();
          ctx.onDraft?.(visible(content));
        }
      }
      if (looped) break;
    }
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (!looped) throw remote ? elsewhere(err.message) : localError(err);
  }
  // (the other PC's answer was cut off before its end)
  if (remote && !finished && !looped) throw elsewhere('the answer was cut off');
  timing.totalMs = Date.now() - started;
  timing.thinkMs = thinkFrom ? (thinkTo || Date.now()) - thinkFrom : 0;
  return { content, thinking, calls: looped ? [] : calls, usage, timing, doneReason, looped };
}

// Reading ahead: while the team is idle, the model reads the instructions and
// tools of the agent that works next (ctx as for a task of that agent, without
// a task). Ollama keeps what it read, so that agent's next task starts without
// the wait for it. Returns { tokens, ms } (what it read and how long it took),
// or null when it couldn't.
export async function readAhead(ctx) {
  try {
    const base = localBase(ctx.brain.baseUrl || DEFAULT_LOCAL_URL);
    const { model } = ctx.brain;
    if (!model || (await kindOf(base, { apiKey: ctx.brain.apiKey || '' })) !== 'ollama') return null;
    const info = await modelInfo(base, model);
    const can = info.capabilities;
    const useTools = ctx.tools.length > 0 && (!can || can.includes('tools')) && !NO_TOOLS.has(model);
    // never a second model in memory: only for the model that's there, alone
    if (gatedBase(base)) {
      const loaded = await loadedModels(base);
      if (!loaded.some((m) => same(m.id, model)) || loaded.some((m) => !same(m.id, model))) return null;
    }
    // (asked the way the first step of a task is asked, so the same text is read)
    const think = NO_THINK.has(model) ? undefined : thinkFor({ effort: ctx.effort, capabilities: can, plan: true, helps: ctx.thinkHelps });
    const load = await runOptions(base, model, ctx.local?.load?.(model) || { context: Number(ctx.local?.context) || 16384, speed: ctx.local?.speed?.(model) || null });
    const tools = ctx.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
    const release = await localSlot(ctx.signal, ctx, { model, base, label: ctx.agentName || '', noSwitch: true });
    try {
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, stream: false, keep_alive: ctx.local?.keepAlive ?? '30m',
          messages: [{ role: 'system', content: ctx.system }, { role: 'user', content: '.' }],
          options: { ...load, num_predict: 1, ...(Number.isFinite(ctx.temperature) ? { temperature: ctx.temperature } : {}) },
          ...(useTools ? { tools } : {}), ...(think === undefined ? {} : { think }),
        }),
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return { tokens: data.prompt_eval_count || 0, ms: Math.round((Number(data.prompt_eval_duration) || 0) / 1e6) };
    } finally {
      release();
      yieldSlot(ctx);
    }
  } catch {
    return null; // stopped for a task, or the local AI went away
  }
}

// Web research before the task, for a local model that can't search by
// itself (or with "search the web before each task" on): the model writes a
// search query, the HQ searches and reads the top pages, and the findings go
// into the task.
const QUERY_PROMPT = 'Write one web search query (at most 10 words) that would find the most useful current information for the task below. Answer with the query only, nothing else.';
async function researchFirst(base, model, options, think, ctx) {
  let query = '';
  const release = await localSlot(ctx.signal, ctx.owner || ctx, { model, base, remote: !ctx.localOnly, label: ctx.agentName || '' });
  try {
    const reply = await ollamaChat(base, { model, messages: [{ role: 'user', content: `${QUERY_PROMPT}\n\nTask:\n${String(ctx.taskText || '').slice(0, 2000)}` }], options, ...(think === undefined ? {} : { think }) }, { ...ctx, onDraft: null }, release.target);
    ctx.addUsage(model, reply.usage);
    query = visible(reply.content).split('\n').map((l) => l.replace(/^[\s"'`*#\-\d.)]+|["'`*]+$/g, '').trim()).find((l) => l.length > 2) || '';
  } catch (err) {
    if (ctx.signal.aborted) throw err;
  } finally {
    release();
  }
  // a model that won't write a query: the start of the task will do
  if (!query) query = String(ctx.taskText || '').replace(/[#*`>]/g, ' ').split(/(?<=[.!?:])\s|\n/)[0];
  query = query.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!query) return '';
  ctx.setStatus('searching', query);
  ctx.log('tool', `web_search (before starting): ${query}`);
  try {
    const notes = await ctx.research(query);
    return notes ? `\n\nWeb research done for you before you started (current information from the internet; use it where it helps and cite the URLs you rely on):\n${notes}` : '';
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    ctx.log('error', `Web research failed: ${err.message}`);
    return '';
  }
}

// Web research before the task without asking the model for a query: the
// start of the task is the search (servers where a quick extra call is costly).
async function searchForTask(ctx) {
  const query = String(ctx.taskText || '').replace(/[#*`>]/g, ' ').split(/(?<=[.!?:])\s|\n/)[0].replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!query) return '';
  ctx.setStatus('searching', query);
  ctx.log('tool', `web_search (before starting): ${query}`);
  try {
    const notes = await ctx.research(query);
    return notes ? `\n\nWeb research done for you before you started (current information from the internet; use it where it helps and cite the URLs you rely on):\n${notes}` : '';
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    ctx.log('error', `Web research failed: ${err.message}`);
    return '';
  }
}

async function runOllama(ctx, base) {
  const { model } = ctx.brain;
  if (!model) throw new ProviderError('err.noModel');
  const info = await modelInfo(base, model);
  const can = info.capabilities; // null: unknown, try everything
  let useTools = ctx.tools.length > 0 && (!can || can.includes('tools')) && !NO_TOOLS.has(model);
  const vision = !can || can.includes('vision');
  // a model that can think before it answers: at every step ('medium'), never ('low'),
  // or to plan at the start of the task and then work ('auto'; at every step when the
  // exam showed that thinking makes this model better, never when it made it worse)
  const canThink = Boolean(can?.includes('thinking'));
  let thinkOff = false;
  // (ctx.quick: our own AI, own/index.js, is sure this is a quick task and has earned
  // the say, so the model doesn't think out a plan first)
  const skipsPlan = canThink && Boolean(ctx.quick) && ctx.effort !== 'low' && ctx.effort !== 'medium' && ctx.thinkHelps !== 'yes' && ctx.thinkHelps !== 'worse';
  // (local.js: thinkFor; the user's 'low' sends "think": false with every request, the plan step's too)
  const thinkAt = (step) => (NO_THINK.has(model) ? undefined : thinkFor({ effort: ctx.effort, capabilities: can, plan: step === 0 && !skipsPlan, helps: ctx.thinkHelps, off: thinkOff }));
  if (skipsPlan) ctx.log('info', `Our own AI is sure this is a quick one, so ${model} answers straight away (no plan first)`);
  const noToolsNote = () => ctx.log('info', `${model} can't use tools, so it works without files or teammates${ctx.webTools ? ' (Agent HQ searches the web for it before it starts)' : ' or web search'}. Pick a model with tool support (for example qwen3), or run ⚡ Upgrade, for the full agent.`);
  if (ctx.tools.length && !useTools) noToolsNote();
  // (read at every step: use_feature adds tools in the middle of a task)
  const toolDefs = () => ctx.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  const files = ctx.attachments || [];
  const images = vision ? files.filter((f) => f.kind === 'image') : [];
  const unread = files.filter((f) => f.kind === 'pdf' || (f.kind === 'image' && !vision)).map((f) => f.name);
  const text = ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf' && f.kind !== 'image')) +
    (unread.length ? `\n\n(The user also attached files this local model can't open: ${unread.join(', ')}.)` : '');
  // How much the model reads at once: the setting, but never more than the
  // model was made for (more only costs memory and confuses it).
  // (and the same for every request, with what the speed tuning chose for
  // this PC: a model asked for in another way is loaded again)
  const wanted = Number(ctx.local?.context) || 16384;
  const load = await runOptions(base, model, ctx.local?.load?.(model) || { context: wanted, speed: ctx.local?.speed?.(model) || null });
  const numCtx = load.num_ctx;
  if (info.contextLength && info.contextLength < wanted) ctx.log('info', `${model} reads at most ${info.contextLength.toLocaleString('en-US')} tokens at once, so that's its memory for this task`);
  // the model's own settings, found by the exam (improve.js), or the ones asked for
  const options = { ...load, num_predict: ctx.maxTokens || STEP_TOKENS, ...(Number.isFinite(ctx.temperature) ? { temperature: ctx.temperature } : {}) };
  const research = ctx.webTools && ctx.research && (!useTools || ctx.local?.webBoost) ? await researchFirst(base, model, options, NO_THINK.has(model) ? undefined : thinkFor({ effort: ctx.effort, capabilities: can, helps: ctx.thinkHelps }), ctx) : '';
  const messages = [
    { role: 'system', content: ctx.system },
    { role: 'user', content: text + research, ...(images.length ? { images: images.map((f) => f.base64) } : {}) },
  ];
  const guard = loopGuard();
  let forceFinal = false;
  let carried = ''; // an answer cut off by the length limit, so far
  let loops = 0; // replies that were stopped because they repeated themselves
  let firstTold = false;
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.setStatus('thinking');
    const names = new Set(ctx.tools.map((t) => t.name));
    const final = lastStep(ctx, step) || forceFinal;
    if (final && messages.at(-1).role !== 'user') {
      messages.push({ role: 'user', content: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else wrapUpNote(ctx);
    }
    const shortened = fitContext(messages, numCtx);
    if (shortened) ctx.log('info', `Made room in the AI's memory: shortened ${shortened} older part${shortened === 1 ? '' : 's'} of the work so the instructions and the task stay in view`);
    // (ctx.noSwitch: only with the model in memory now, nothing loaded for it: our own AI's tutor)
    const release = await localSlot(ctx.signal, ctx, { model, base, remote: !ctx.localOnly, label: ctx.agentName || '', noSwitch: Boolean(ctx.noSwitch) });
    const ranOn = release.target;
    ctx.onPlace?.(release.pc || '');
    let reply;
    try {
      const think = thinkAt(step);
      reply = await ollamaChat(base, { model, messages, options, ...(useTools && !final ? { tools: toolDefs() } : {}), ...(think === undefined ? {} : { think }) }, ctx, ranOn);
      if (ranOn !== 'local' && !ctx.helpedBy?.has(ranOn)) {
        ctx.helpedBy = new Set([...(ctx.helpedBy || []), ranOn]);
        ctx.log('info', `This step ran on ${release.pc}, a PC that lends its power to this one`);
      }
    } catch (err) {
      if (err.elsewhere) {
        // the other PC didn't answer: the step runs again (here, after a few tries)
        release.forget();
        ctx.remoteFails = (ctx.remoteFails || 0) + 1;
        if (ctx.remoteFails >= 3) ctx.localOnly = true;
        ctx.log('info', `${release.pc} didn't answer (${String(err.message).slice(0, 120)}), so this step runs again ${ctx.localOnly ? 'on this PC' : 'elsewhere'}`);
        step--;
        continue;
      }
      if (err.noThink) {
        NO_THINK.add(model);
        step--;
        continue;
      }
      if (!err.noTools) throw err;
      // the model can't use tools after all: carry on without them
      NO_TOOLS.add(model);
      useTools = false;
      noToolsNote();
      step--;
      continue;
    } finally {
      release();
    }
    if (reply.looped) {
      // stuck repeating itself: asked again with a penalty for repeats, then without
      // tools, and in the end what it wrote before the loop is its answer
      loops++;
      const sofar = visible(reply.content);
      if (loops >= 3 || (final && loops >= 2)) {
        const whole = `${carried}${sofar}`.trim();
        if (whole.length < 200) throw new ProviderError('err.loop');
        ctx.log('info', `${model} got stuck repeating itself again; its answer ends where the repeats began`);
        ctx.onDraft?.(whole);
        return whole;
      }
      ctx.log('info', loops === 1 ? `${model} got stuck repeating itself, so it was stopped and asked again` : `${model} got stuck again: it writes its answer now, without tools`);
      options.repeat_penalty = 1.2;
      thinkOff = true;
      if (loops >= 2) forceFinal = true;
      continue;
    }
    ctx.addUsage(model, { ...reply.usage, ms: reply.timing.totalMs, evalMs: reply.timing.evalMs });
    pool?.noteSpeed(ranOn, model, speedOf(reply.usage.output_tokens, reply.timing.evalMs || reply.timing.totalMs), reply.usage.output_tokens);
    // the task's first step: did it think, how much did it read and how long did that take
    if (!firstTold) {
      firstTold = true;
      ctx.onFirst?.({ thought: Boolean(reply.thinking.trim()), thinkMs: reply.timing.thinkMs, promptTokens: reply.usage.input_tokens, promptMs: reply.timing.promptMs, userChars: text.length + research.length, skippedPlan: skipsPlan });
    }
    // the first answer after the model was loaded into memory: say how long that took
    if (reply.timing.loadMs > 3000) ctx.log('info', `${model} was loaded into memory first (${(reply.timing.loadMs / 1000).toFixed(0)} s)`);
    ctx.onStep?.({ step: step + 1, max: ctx.maxSteps, tps: speedOf(reply.usage.output_tokens, reply.timing.evalMs || reply.timing.totalMs) });
    if (reply.thinking.trim()) ctx.log('thought', reply.thinking.trim().slice(0, 1500));
    let calls = reply.calls;
    // a tool call written out as text is still a tool call
    if (!calls.length && useTools && !final) {
      const written = textToolCalls(reply.content, names);
      if (written.length) {
        calls = written.map((c) => ({ function: { name: c.name, arguments: c.args } }));
        ctx.log('info', `Understood ${written.map((c) => c.name).join(', ')} written out as text, and ran it`);
      }
    }
    messages.push({ role: 'assistant', content: calls === reply.calls ? reply.content : '', ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) {
      const answer = visible(reply.content);
      // all of the step went into thinking: once more, without
      if (!answer && reply.doneReason === 'length' && canThink && !thinkOff && step < ctx.maxSteps - 1) {
        thinkOff = true;
        messages.pop();
        ctx.log('info', `${model} used the whole step to think, so it answers this one straight away`);
        continue;
      }
      // a long answer that filled the model's memory or hit its length limit carries on in the next step
      if (reply.doneReason === 'length' && answer && canContinue(ctx, step, carried)) {
        carried += answer;
        messages.push({ role: 'user', content: CONTINUE });
        ctx.log('info', 'The answer hit the length limit; it carries on writing');
        continue;
      }
      const whole = carried ? `${carried}${answer}`.trim() : answer;
      if (!whole) throw new ProviderError('err.empty');
      ctx.onDraft?.(whole);
      return whole;
    }
    if (calls === reply.calls && visible(reply.content)) ctx.log('thought', visible(reply.content).slice(0, 1500));
    if (calls.some((c) => LONG_WAITS.has(c.function?.name))) yieldSlot(ctx);
    for (const call of calls) {
      const name = call.function?.name || '';
      let input = call.function?.arguments;
      if (typeof input === 'string') {
        try {
          input = JSON.parse(input || '{}');
        } catch {
          input = null;
        }
      }
      const valid = input && typeof input === 'object';
      const out = !valid ? { content: 'Arguments were not valid JSON', is_error: true } : guard.check(name, input) || (await ctx.callTool(name, input));
      messages.push({ role: 'tool', tool_name: name, content: out.content });
    }
    if (guard.stuck) forceFinal = true;
  }
  throw new ProviderError('err.steps');
}

// ---------- Claude, when it does the work (an agent's or a task's choice) ----------

let anthropicSdk = null;
const claudeSdk = async () => (anthropicSdk ||= (await import('@anthropic-ai/sdk')).default);
const CLAUDE_TOKENS = 16_000;
// the agent's effort ('low' | 'auto' | 'medium') as Claude's
const CLAUDE_EFFORT = { low: 'low', auto: 'medium', medium: 'high' };
const CLAUDE_KEEP_CHARS = 600_000; // what earlier tool results may add up to before the oldest are shortened
const CLAUDE_KEEP_PICTURES = 3;
const claudeRefuses = new Map(); // model -> Set of fields it refused ('thinking', 'effort')

export function claudeError(Anthropic, err) {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return err;
  if (err instanceof Anthropic.AuthenticationError) return new ProviderError('err.claudeKey', { detail: err.message });
  if (err instanceof Anthropic.PermissionDeniedError) return new ProviderError('err.claudeAccess', { detail: err.message });
  if (err instanceof Anthropic.NotFoundError) return new ProviderError('err.claudeModel', { detail: err.message });
  if (err instanceof Anthropic.RateLimitError) return new ProviderError('err.claudeBusy', { transient: true, detail: err.message });
  if (err instanceof Anthropic.APIConnectionError) return new ProviderError('err.claudeOffline', { transient: true, detail: err.cause?.message || err.message });
  if (err instanceof Anthropic.APIError && err.status >= 500) return new ProviderError('err.claudeBusy', { transient: true, detail: err.message });
  return new ProviderError('err.claude', { detail: err?.message || String(err) });
}

// Earlier tool results are shortened when they add up to a lot (a long
// browsing session), and only the newest pictures are kept.
function shrinkClaude(messages) {
  let pictures = 0;
  let chars = 0;
  for (let i = messages.length - 1; i > 0; i--) {
    const m = messages[i];
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const block of m.content) {
      if (block.type !== 'tool_result' || !Array.isArray(block.content)) {
        if (block.type === 'tool_result' && typeof block.content === 'string') {
          chars += block.content.length;
          if (chars > CLAUDE_KEEP_CHARS && block.content.length > 400) block.content = `${block.content.slice(0, 300)}\n…[shortened: an earlier result]`;
        }
        continue;
      }
      block.content = block.content.map((c) => {
        if (c.type === 'image') return ++pictures > CLAUDE_KEEP_PICTURES ? { type: 'text', text: '[a picture you saw earlier]' } : c;
        if (c.type === 'text') {
          chars += c.text.length;
          if (chars > CLAUDE_KEEP_CHARS && c.text.length > 400) return { type: 'text', text: `${c.text.slice(0, 300)}\n…[shortened: an earlier result]` };
        }
        return c;
      });
    }
  }
}

// The newest message is where the cache reads up to (with the system prompt and tools before it).
function cacheMark(messages) {
  for (const m of messages) if (Array.isArray(m.content)) for (const b of m.content) delete b.cache_control;
  const last = messages.at(-1);
  if (Array.isArray(last?.content) && last.content.length) last.content.at(-1).cache_control = { type: 'ephemeral' };
}

async function runClaude(ctx) {
  const Anthropic = await claudeSdk();
  const { model, apiKey } = ctx.brain;
  if (!apiKey) throw new ProviderError('err.claudeKey');
  const client = new Anthropic({ apiKey, ...(ctx.brain.baseURL ? { baseURL: ctx.brain.baseURL } : {}), timeout: 10 * 60_000, maxRetries: 2 });
  // pictures and PDFs it reads itself; text files go in as text
  const files = ctx.attachments || [];
  const first = [];
  for (const f of files) {
    if (f.kind === 'image' && f.base64) first.push({ type: 'image', source: { type: 'base64', media_type: f.mime || 'image/png', data: f.base64 } });
    else if (f.kind === 'pdf' && f.base64) first.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.base64 }, title: String(f.name).slice(0, 200) });
  }
  first.push({ type: 'text', text: ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf' && f.kind !== 'image')) });
  const messages = [{ role: 'user', content: first }];
  const system = [{ type: 'text', text: ctx.system, cache_control: { type: 'ephemeral' } }];
  const refused = claudeRefuses.get(model) || new Set();
  claudeRefuses.set(model, refused);
  const guard = loopGuard();
  let forceFinal = false;
  let carried = '';
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.setStatus('thinking');
    const left = (ctx.cloudLeft || ctx.claudeLeft)?.() ?? Infinity;
    const final = lastStep(ctx, step) || forceFinal || left <= 1;
    const tail = messages.at(-1);
    if (final && step > 0 && tail.role === 'user' && Array.isArray(tail.content) && !tail.content.some((b) => b.type === 'text' && [WRAP_UP, REPEAT_WRAP].includes(b.text))) {
      tail.content.push({ type: 'text', text: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else if (left <= 1) ctx.log('info', "Today's Claude limit is nearly used up, so it writes its answer now with what it has");
      else wrapUpNote(ctx);
    }
    shrinkClaude(messages);
    cacheMark(messages);
    const tools = ctx.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
    const params = {
      model,
      max_tokens: CLAUDE_TOKENS,
      system,
      messages,
      ...(tools.length ? { tools, ...(final ? { tool_choice: { type: 'none' } } : {}) } : {}),
      ...(refused.has('thinking') ? {} : { thinking: { type: 'adaptive' } }),
      ...(refused.has('effort') ? {} : { output_config: { effort: CLAUDE_EFFORT[ctx.effort] || 'medium' } }),
    };
    const started = Date.now();
    let res;
    try {
      res = await client.messages.stream(params, { signal: ctx.signal }).finalMessage();
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
      // an older model that doesn't take one of these: asked again without it
      if (err instanceof Anthropic.BadRequestError && /thinking|effort|output_config/i.test(err.message) && !(refused.has('thinking') && refused.has('effort'))) {
        refused.add(/thinking/i.test(err.message) ? 'thinking' : 'effort');
        step--;
        continue;
      }
      throw claudeError(Anthropic, err);
    }
    const ms = Date.now() - started;
    const u = res.usage || {};
    const input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    ctx.addUsage(res.model || model, { input_tokens: input, output_tokens: u.output_tokens || 0, ms });
    (ctx.onCloudStep || ctx.onClaudeStep)?.({ input, output: u.output_tokens || 0 });
    ctx.onStep?.({ step: step + 1, max: ctx.maxSteps, tps: speedOf(u.output_tokens, ms) });
    if (res.stop_reason === 'refusal') throw new ProviderError('err.claudeRefused', { detail: res.stop_details?.category || '' });
    const blocks = res.content || [];
    messages.push({ role: 'assistant', content: blocks });
    const thought = blocks.filter((b) => b.type === 'thinking' && b.thinking).map((b) => b.thinking).join('\n').trim();
    if (thought) ctx.log('thought', thought.slice(0, 1500));
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const calls = blocks.filter((b) => b.type === 'tool_use');
    if (!calls.length) {
      if (res.stop_reason === 'max_tokens' && text && canContinue(ctx, step, carried)) {
        carried += text;
        messages.push({ role: 'user', content: [{ type: 'text', text: CONTINUE }] });
        ctx.log('info', 'The answer hit the length limit; it carries on writing');
        continue;
      }
      const whole = `${carried}${text}`.trim();
      if (!whole) throw new ProviderError('err.empty');
      ctx.onDraft?.(whole);
      return whole;
    }
    if (text.trim()) ctx.log('thought', text.trim().slice(0, 1500));
    const results = [];
    for (const call of calls) {
      const input = call.input && typeof call.input === 'object' ? call.input : {};
      const out = guard.check(call.name, input) || (await ctx.callTool(call.name, input));
      const content = out.image ? [{ type: 'image', source: { type: 'base64', media_type: out.image.mime || 'image/png', data: out.image.base64 } }, { type: 'text', text: out.content }] : [{ type: 'text', text: out.content || '(empty)' }];
      results.push({ type: 'tool_result', tool_use_id: call.id, content, ...(out.is_error ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
    if (guard.stuck) forceFinal = true;
  }
  throw new ProviderError('err.steps');
}

// ---------- Gemini, when it does the work ----------

// Brain 1's Gemini errors (coach.js) as a task's.
export function geminiError(err) {
  if (err instanceof ProviderError) return err;
  if (!(err instanceof CoachError)) return new ProviderError('err.gemini', { detail: err?.message || String(err) });
  const map = {
    'coach.badKey': ['err.geminiKey'],
    'coach.noAccess': ['err.geminiAccess'],
    'coach.noModel': ['err.geminiModel'],
    'coach.rateLimit': ['err.geminiBusy', true],
    'coach.busy': ['err.geminiBusy', true],
    'coach.offline': ['err.geminiOffline', true],
    'coach.timeout': ['err.geminiOffline', true],
    'coach.refused': ['err.geminiRefused'],
  };
  const [key, transient] = map[err.key] || ['err.gemini'];
  return new ProviderError(key, { transient: Boolean(transient), detail: err.detail || err.key });
}

// The same loop as Claude's, in Gemini's form: the task's pictures and PDFs
// go in as files, each call's answer as a function response, a page's
// picture after it; the model's own turns are kept as they came (newer
// models need their thought signatures back).
async function runGemini(ctx) {
  const { model, apiKey, baseURL } = ctx.brain;
  if (!apiKey) throw new ProviderError('err.geminiKey');
  if (!model) throw new ProviderError('err.geminiModel');
  const files = ctx.attachments || [];
  const first = [];
  for (const f of files) {
    if ((f.kind === 'image' || f.kind === 'pdf') && f.base64) first.push({ inlineData: { mimeType: f.kind === 'pdf' ? 'application/pdf' : f.mime || 'image/png', data: f.base64 } });
  }
  first.push({ text: ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf' && f.kind !== 'image')) });
  const contents = [{ role: 'user', parts: first }];
  const guard = loopGuard();
  let forceFinal = false;
  let carried = '';
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.setStatus('thinking');
    const left = ctx.cloudLeft?.() ?? Infinity;
    const final = lastStep(ctx, step) || forceFinal || left <= 1;
    const tail = contents.at(-1);
    if (final && step > 0 && tail.role === 'user' && !tail.parts.some((p) => [WRAP_UP, REPEAT_WRAP].includes(p.text))) {
      tail.parts.push({ text: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else if (left <= 1) ctx.log('info', "Today's Gemini limit is nearly used up, so it writes its answer now with what it has");
      else wrapUpNote(ctx);
    }
    shrinkGemini(contents);
    const started = Date.now();
    let res;
    try {
      res = await geminiStep({ apiKey, baseURL, model, system: ctx.system, contents, tools: ctx.tools, final, signal: ctx.signal });
    } catch (err) {
      if (ctx.signal?.aborted) throw err;
      throw geminiError(err);
    }
    const ms = Date.now() - started;
    ctx.addUsage(res.model || model, { input_tokens: res.input, output_tokens: res.output, ms });
    ctx.onCloudStep?.({ input: res.input, output: res.output });
    ctx.onStep?.({ step: step + 1, max: ctx.maxSteps, tps: speedOf(res.output, ms) });
    contents.push(res.content);
    if (res.thought) ctx.log('thought', res.thought.slice(0, 1500));
    if (!res.calls.length || final) {
      if (res.finish === 'MAX_TOKENS' && res.text && canContinue(ctx, step, carried)) {
        carried += res.text;
        contents.push({ role: 'user', parts: [{ text: CONTINUE }] });
        ctx.log('info', 'The answer hit the length limit; it carries on writing');
        continue;
      }
      const whole = `${carried}${res.text}`.trim();
      if (!whole) {
        if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(res.finish)) throw new ProviderError('err.geminiRefused', { detail: res.finish });
        throw new ProviderError('err.empty');
      }
      ctx.onDraft?.(whole);
      return whole;
    }
    if (res.text.trim()) ctx.log('thought', res.text.trim().slice(0, 1500));
    const results = [];
    for (const call of res.calls) {
      const out = guard.check(call.name, call.args) || (await ctx.callTool(call.name, call.args));
      results.push({ id: call.id, name: call.name, content: out.content || '(empty)', error: Boolean(out.is_error), image: out.image || null });
    }
    contents.push(geminiResults(results));
    if (guard.stuck) forceFinal = true;
  }
  throw new ProviderError('err.steps');
}

// Runs a task: on Claude or Gemini when that's the brain chosen for it, else
// on the AI on this PC: Ollama by its own API; LM Studio, llama.cpp, Jan… by
// the OpenAI protocol.
export async function runTask(ctx) {
  if (ctx.brain?.provider === 'claude') return runClaude(ctx);
  if (ctx.brain?.provider === 'gemini') return runGemini(ctx);
  const base = localBase(ctx.brain.baseUrl || DEFAULT_LOCAL_URL);
  localLimit = Math.max(1, Math.min(10, Number(ctx.local?.parallel) || 2));
  const apiKey = ctx.brain.apiKey || '';
  let kind = await kindOf(base, { apiKey });
  // gone since the task was given out: the host starts it again
  if (!kind && ctx.local?.start && (await ctx.local.start(base))) kind = await kindOf(base, { fresh: true, apiKey });
  if (!kind) throw new ProviderError('err.localDown', { transient: true });
  try {
    if (kind === 'ollama') return await runOllama(ctx, base);
    const own = { ...ctx, brain: { ...ctx.brain, baseUrl: `${base}/v1`, apiKey } };
    try {
      return await runOpenAI(own);
    } finally {
      yieldSlot(own);
    }
  } finally {
    // finished (or failed): nobody comes back to its place
    yieldSlot(ctx);
  }
}
