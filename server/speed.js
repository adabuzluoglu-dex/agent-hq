import os from 'node:os';
import { isLocalHost, isMemoryError, keepAliveValue, loadedModels, modelInfo, ollamaMessage, ownEngine, runOptions, unloadModel, userSetsEngine, warmUp } from './local.js';
import { holdEngine } from './providers.js';

// Speed tuning: how fast a model answers depends on how it's loaded on this
// PC, and the same model can be many times faster or slower:
//
//   - The text it reads at once (its context) needs memory. When the model
//     and its context don't fit on the graphics card together, a part of the
//     model runs on the processor, and it writes at a fraction of its speed.
//     (gemma4:12b comes with a context of 256,000 tokens: loaded like that it
//     doesn't fit on any home graphics card.)
//   - A model that is asked for with different loading options is loaded
//     again, which takes seconds to minutes each time.
//   - On the processor, the number of threads matters.
//   - An Ollama that Agent HQ started itself can keep the context in half
//     the memory, and serve fewer agents at once with all of the model on
//     the card instead of more agents with half of it on the processor.
//   - Two requests at once only help when the server really answers two at
//     a time. When it doesn't, they take turns, and each one pushes the
//     other's text out of the server's memory, so every step of every task
//     is read from the start again.
//   - Flash attention helps on most graphics cards and hurts on some (and on
//     some processors): an Ollama that Agent HQ started itself is started
//     once with it off and once with it on, the same model, context and
//     text, and the one that reads the prompt faster stays (unless it writes
//     at less than half the speed of the other).
//   - How many tokens of a prompt the model reads in one go (num_batch), when
//     the user switched that on: the size they chose is measured against 512
//     with a long prompt; when it reads slower or doesn't fit in memory, the
//     model goes without it (the switch stays on).
//
// The tuner measures: it loads the model with the context of the settings
// and with smaller ones, lets it write the same short text each time, reads
// how much of it ran on the graphics card and how many tokens a second it
// wrote, and keeps the largest context that is (nearly) as fast as the
// fastest. That is the model's speed profile; every request to the model is
// made with it (local.js: runOptions), so it's loaded once and stays loaded.
// It tunes again when something changes (the settings, Ollama, the PC's
// hardware), when the model's real speed drops, and once a week.
//
// A profile (config.data.modelSpeed[model]):
//   { ctx, threads, tps, promptTps, gpuPct, loadMs, sizeGB, at, wanted, signature, kv, parallel,
//     lanes, lanesTried: { one, two }     how many requests at once are worth sending (tokens a second in total)
//     flashTried: { off: { tps, promptTps }, on: { tps, promptTps } }, flashFor, flashError
//                                         the flash attention rounds (and the PC they were made on)
//     batch: { size, ok, tried: { 512: { promptTps, … }, size: { … } }, at }
//                                         num_batch: ok false = this model goes without it
//     before: { ctx, tps, gpuPct },      how it ran with the settings alone
//     tried: [{ ctx, threads, tps, gpuPct, ok, error, kv, parallel }],
//     provisional: true                   only made to fit in memory, not measured yet }

export const MIN_CTX = 8192; // an agent's instructions, tools and a task need about this much
const LADDER = [131072, 65536, 49152, 32768, 24576, 16384, 12288, 8192];
const WEEK = 7 * 86400_000;
const PROMPT = 'Write a numbered list of twelve practical tips for keeping a small online shop organised. One sentence each.';
const PROMPT_2 = 'Write a numbered list of twelve practical tips for planning a week of healthy meals. One sentence each.';

// The contexts to try for a setting: the setting itself, then smaller ones.
export function contextSteps(wanted, max = 0) {
  const top = Math.max(2048, Math.min(Number(wanted) || 16384, max || Infinity));
  return [top, ...LADDER.filter((c) => c < top && c >= MIN_CTX)].slice(0, 5);
}

// One measured answer of a model loaded with these options:
// { ok, tps, promptTps, loadMs, gpuPct, sizeGB, memory, error }
export async function measure(base, model, options, { keepAlive = '30m', signal, tokens = 96, think = null, prompt = PROMPT } = {}) {
  const timeout = AbortSignal.timeout(420_000);
  try {
    const res = await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false, keep_alive: keepAlive, ...(think === null ? {} : { think }), options: { ...options, num_predict: tokens, temperature: 0 } }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const text = await res.text();
    if (!res.ok) {
      const error = ollamaMessage(new Error(text));
      // an older Ollama doesn't know "think": once more without it
      if (think !== null && /think/i.test(text) && !isMemoryError(text)) return measure(base, model, options, { keepAlive, signal, tokens, think: null, prompt });
      return { ok: false, memory: isMemoryError(text), error: error.slice(0, 300) };
    }
    const data = JSON.parse(text);
    const sec = (ns) => (Number(ns) || 0) / 1e9;
    const tps = data.eval_count >= 8 && sec(data.eval_duration) > 0.02 ? data.eval_count / sec(data.eval_duration) : 0;
    const promptTps = data.prompt_eval_count && sec(data.prompt_eval_duration) > 0 ? data.prompt_eval_count / sec(data.prompt_eval_duration) : 0;
    const mem = (await loadedModels(base)).find((m) => m.id === model || m.id === `${model}:latest` || `${m.id}:latest` === model);
    return {
      ok: tps > 0,
      tokens: Number(data.eval_count) || 0,
      tps: Math.round(tps * 10) / 10,
      promptTps: Math.round(promptTps),
      loadMs: Math.round((Number(data.load_duration) || 0) / 1e6),
      gpuPct: mem ? mem.gpuPct : null,
      sizeGB: mem ? mem.sizeGB : 0,
      memory: false,
      error: tps > 0 ? '' : 'The model wrote nothing.',
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { ok: false, memory: false, error: err.name === 'TimeoutError' ? 'No answer within 7 minutes' : String(err.cause?.code || err.message).slice(0, 300) };
  }
}

// The best of the measured ways to load a model: the largest context that is
// at least 90% as fast as the fastest (context isn't given up for nothing).
export function choose(tried) {
  const ok = tried.filter((x) => x.ok);
  if (!ok.length) return null;
  const top = Math.max(...ok.map((x) => x.tps));
  return ok.filter((x) => x.tps >= top * 0.9).sort((a, b) => b.ctx - a.ctx || b.tps - a.tps)[0];
}

// A prompt long enough that how many of its tokens are read in one go
// (num_batch) matters: about this many tokens of plain, varied notes.
export function longPrompt(tokens) {
  const words = ['inventory', 'customer', 'delivery', 'invoice', 'supplier', 'refund', 'catalogue', 'discount', 'warehouse', 'review', 'shipping', 'payment'];
  const lines = [];
  let chars = 0;
  for (let i = 0; chars < tokens * 4; i++) {
    const line = `Note ${i + 1}: the ${words[i % 12]} record ${(i * 7) % 97} was checked against the ${words[(i * 5 + 3) % 12]} list on day ${(i % 28) + 1}.`;
    lines.push(line);
    chars += line.length + 1;
  }
  return `${lines.join('\n')}\n\nIn one sentence: what are these notes about?`;
}

const sameModel = (a, b) => a === b || `${a}:latest` === b || a === `${b}:latest`;

// Which flash attention to keep from the two rounds: the one that reads the
// prompt faster, unless flash attention writes at less than half the speed
// without it. Only one round worked: that one. None: what it was (null).
export function chooseFlash({ off, on } = {}) {
  const good = (r) => r && !r.error;
  if (good(off) && good(on)) return on.promptTps >= off.promptTps && on.tps >= off.tps * 0.5;
  if (good(on)) return true;
  if (good(off)) return false;
  return null;
}

// Does the chosen num_batch pay for itself against 512? It must have read
// the long prompt, not slower, and with no less of the model on the card.
export function batchWorks(size, tried) {
  const b = tried[size];
  const a = tried[512];
  if (!b?.ok) return false;
  if (size === 512 || !a?.ok) return true;
  return b.promptTps >= a.promptTps && (b.gpuPct ?? 100) >= (a.gpuPct ?? 100);
}

export class SpeedTuner {
  constructor({ config, host }) {
    this.config = config;
    this.host = host;
    this.running = false;
  }

  profile(model) {
    return this.config.speedOf(model);
  }

  // The PC and its Ollama (without the start settings): a flash attention
  // test made on another one is made again.
  async machine() {
    const hw = await this.host.hardware();
    return [this.host.state.version || '?', `${Math.round(hw.ramGB)} GB`, hw.gpus.map((g) => `${g.name} ${g.vramGB || 0}`).join(', ') || 'no card'].join(' | ');
  }

  // What the measurements depend on: when it changes, they're made again.
  async signature() {
    const s = this.host.state;
    const d = this.config.data;
    const server = s.ours ? `ours p${d.localParallel} kv${d.localKvCache || '-'} f${d.localFlash !== false ? 1 : 0}` : `running already p${d.localParallel}`;
    return [await this.machine(), server].join(' | ');
  }

  // Why a model should be tuned now ('' when it shouldn't):
  // first | setting | changed | batch | slower | weekly
  //   batch: num_batch was switched on (or its size changed) and isn't measured for this model yet
  async due(model, { recentTps = 0, now = Date.now() } = {}) {
    const s = this.host.state;
    const d = this.config.data;
    if (!model || s.kind !== 'ollama' || s.phase !== 'ready') return '';
    const p = this.profile(model);
    // a tuning that failed isn't tried again every few seconds
    if (p?.failedAt && now - p.failedAt < 6 * 3600_000) return '';
    if (!p || p.provisional || !p.tps) return 'first';
    if (p.wanted !== d.localContext) return 'setting';
    if (p.signature !== (await this.signature())) return 'changed';
    if (d.localBatchOn && p.batch?.size !== d.localBatch) return 'batch';
    if (recentTps && p.tps && recentTps < p.tps * 0.5 && now - p.at > 86400_000) return 'slower';
    if (now - p.at > WEEK) return 'weekly';
    return '';
  }

  // Measures and saves the model's speed profile. onStep({ step, ctx, threads, n, of, tps, gpuPct })
  // says where it is. Nothing else may use the model meanwhile: the runtime
  // holds the tasks back, and this PC's Ollama is held (providers.js:
  // holdEngine) so no other request (the chat, apps through the gateway)
  // loads another model in the middle.
  //   why   the reason (due); 'manual' and 'weekly' measure flash attention again
  //   only  'batch': only num_batch is measured (the rest of the profile stays)
  async tune(model, { onStep = () => {}, signal, why = '', only = '' } = {}) {
    if (this.running) throw new Error('speed.busy2');
    const { host, config } = this;
    if (host.state.kind !== 'ollama' || !host.isUp()) throw new Error('speed.notOllama');
    this.running = true;
    host.tuning = true; // (Ollama isn't taken over or started again by the host meanwhile)
    let release = null;
    try {
      release = await holdEngine({ signal, why: 'tune' });
      const base = host.url;
      const d = config.data;
      const prev = this.profile(model);
      // one model in memory: the others leave it first (only on this PC; another computer's Ollama is left as it is)
      if (isLocalHost(base)) {
        for (const m of await loadedModels(base)) if (!sameModel(m.id, model)) await unloadModel(base, m.id);
      }
      const info = await modelInfo(base, model);
      const think = info.capabilities?.includes('thinking') ? false : null; // measured without thinking
      const keepAlive = keepAliveValue(d.localKeepAlive);
      const wanted = info.contextLength ? Math.min(d.localContext, info.contextLength) : d.localContext;
      const all = [];
      const server = () => ({ kv: ownEngine() ? config.data.localKvCache || '' : '', parallel: ownEngine() ? config.data.localParallel : 0 });

      // num_batch: the size chosen against 512, once each, with a long prompt
      const batchTest = async (opts) => {
        const size = config.data.localBatch;
        const sizes = size === 512 ? [512] : [512, size];
        const prompt = longPrompt(Math.max(1024, Math.min(Math.floor(opts.num_ctx * 0.6), size * 3)));
        const tried = {};
        for (const [i, n] of sizes.entries()) {
          onStep({ step: 'batch', ctx: opts.num_ctx, batch: n, n: i + 1, of: sizes.length });
          // (another num_batch loads the model again: nothing of the prompt before is reused)
          const m = await measure(base, model, { ...opts, num_batch: n }, { keepAlive, signal, think, tokens: 24, prompt: `(${Date.now()})\n${prompt}` });
          const ok = Boolean(m.promptTps > 0 && !m.memory);
          tried[n] = { promptTps: m.promptTps || 0, tps: m.tps || 0, gpuPct: m.gpuPct ?? null, ok, ...(ok ? {} : { error: String(m.error || '').slice(0, 160), memory: Boolean(m.memory) }) };
          onStep({ step: 'batch', ctx: opts.num_ctx, batch: n, n: i + 1, of: sizes.length, promptTps: tried[n].promptTps, gpuPct: tried[n].gpuPct, failed: !ok });
        }
        return { size, ok: batchWorks(size, tried), tried, at: Date.now() };
      };

      if (only === 'batch') {
        if (!prev?.ctx || prev.provisional || !d.localBatchOn) throw new Error('speed.failed');
        const opts = await runOptions(base, model, { context: d.localContext, speed: prev });
        const profile = { ...prev, batch: await batchTest(opts) };
        delete profile.failedAt;
        config.setSpeed(model, profile);
        return await this.finish(base, model, profile, { onStep, signal, release: () => (release?.(), (release = null)) });
      }

      // flash attention: off and on (only an Ollama Agent HQ started, and not when the user set it for Ollama themselves)
      let flashRun = null;
      const machine = await this.machine();
      const flashDue = ownEngine()?.url === base && !(await userSetsEngine('OLLAMA_FLASH_ATTENTION')) && (why === 'manual' || why === 'weekly' || !prev?.flashTried || prev.flashFor !== machine);
      if (flashDue) flashRun = await this.flashTest(base, model, { onStep, signal, think, keepAlive });

      // num_batch goes with every measurement when it's switched on (config.batchFor: not when this model was found to do without)
      const batchNow = config.batchFor(model, prev);
      const withBatch = (o) => (batchNow ? { ...o, num_batch: batchNow } : o);
      const run = async (options, step, extra = {}) => {
        onStep({ step, ctx: options.num_ctx, threads: options.num_thread || 0, ...extra });
        const m = await measure(base, model, withBatch(options), { keepAlive, signal, think, tokens: extra.tokens || 96 });
        const row = { ctx: options.num_ctx, threads: options.num_thread || 0, ...server(), ...m };
        all.push(row);
        onStep({ step, ctx: row.ctx, threads: row.threads, ...extra, tps: row.tps || 0, gpuPct: row.gpuPct, failed: !row.ok });
        return row;
      };
      // 1. the context: from the setting down, until all of the model runs on the graphics card
      const ladder = async () => {
        const rows = [];
        const steps = contextSteps(wanted);
        for (const [i, ctx] of steps.entries()) {
          const row = await run({ num_ctx: ctx }, 'context', { n: i + 1, of: steps.length });
          rows.push(row);
          if (row.ok && row.gpuPct !== null && row.gpuPct >= 99) break;
          // no graphics card in play: a smaller context doesn't make it faster
          if (rows.length >= 2 && rows.every((r) => r.ok && !r.gpuPct)) break;
        }
        return rows;
      };
      let rows = await ladder();
      const before = rows[0];
      let best = choose(rows);
      // 2. an Ollama of our own: the context in half the memory, then fewer agents at once
      if (ownEngine() && best && best.gpuPct !== null && best.gpuPct > 0 && (best.gpuPct < 99 || best.ctx < wanted)) {
        const variants = [];
        if (d.localFlash !== false && !d.localKvCache && !process.env.OLLAMA_KV_CACHE_TYPE) variants.push({ localKvCache: 'q8_0' });
        if (d.localParallel > 1 && !process.env.OLLAMA_NUM_PARALLEL) variants.push({ localParallel: 1 });
        for (const change of variants) {
          if (best.gpuPct >= 99 && best.ctx >= wanted) break;
          const old = Object.fromEntries(Object.keys(change).map((k) => [k, config.data[k]]));
          onStep({ step: 'server', change: Object.keys(change)[0] });
          config.update(change);
          await host.restart({ load: false });
          if (!host.isUp()) {
            config.update(old);
            await host.restart({ load: false });
            break;
          }
          const again = await ladder();
          const next = choose(again);
          // fewer agents at once must pay for itself; half the context memory only has to help
          const need = 'localParallel' in change ? 1.6 : 1.1;
          if (next && (next.tps >= best.tps * need || (next.ctx > best.ctx && next.tps >= best.tps * 0.95))) {
            best = next;
            rows = again;
          } else {
            config.update(old);
            await host.restart({ load: false });
          }
        }
      }
      if (!best) {
        const fail = all.find((x) => x.memory) || all[0];
        const failed = { ...(prev || {}), failedAt: Date.now(), ...(flashRun ? { flashTried: flashRun.tried, flashFor: machine, flashError: flashRun.error } : {}) };
        config.setSpeed(model, failed);
        throw Object.assign(new Error(fail?.memory ? 'speed.noFit' : 'speed.failed'), { detail: fail?.error || '' });
      }
      // 3. on the processor (or partly): the number of threads
      if (best.gpuPct === null || best.gpuPct < 95) {
        const logical = os.cpus().length;
        const counts = [...new Set([logical >= 4 ? Math.floor(logical / 2) : 0, logical])].filter((n) => n >= 2);
        for (const [i, n] of counts.entries()) {
          const row = await run({ num_ctx: best.ctx, num_thread: n }, 'threads', { n: i + 1, of: counts.length, tokens: 64 });
          if (row.ok && row.tps > best.tps * 1.1) best = row;
        }
      }
      // 4. num_batch, when the user switched it on: the chosen size against 512
      const batch = d.localBatchOn ? await batchTest({ num_ctx: best.ctx, ...(best.threads ? { num_thread: best.threads } : {}) }) : null;
      // 5. two requests at once: does this PC write more in total, or do they only take turns?
      // (measured by the clock: the same short text once alone, then twice at the same time)
      const setting = Math.max(1, Number(config.data.localParallel) || 1);
      let lanes = setting;
      let lanesTried = null;
      if (setting > 1) {
        if (best.gpuPct !== null && best.gpuPct < 50) lanes = 1; // on the processor, two at once only share it
        else {
          onStep({ step: 'lanes', ctx: best.ctx });
          const lanesBatch = batch ? (batch.ok ? batch.size : 0) : batchNow;
          const opts = { num_ctx: best.ctx, ...(best.threads ? { num_thread: best.threads } : {}), ...(lanesBatch ? { num_batch: lanesBatch } : {}) };
          const timed = async (prompts) => {
            const t0 = Date.now();
            const rs = await Promise.all(prompts.map((prompt) => measure(base, model, opts, { keepAlive, signal, think, tokens: 64, prompt })));
            const sec = (Date.now() - t0) / 1000;
            return { ok: rs.every((r) => r.ok), sec, tps: sec > 0 ? rs.reduce((n, r) => n + (r.tokens || 0), 0) / sec : 0 };
          };
          await measure(base, model, opts, { keepAlive, signal, think, tokens: 8 }); // loaded this way first
          const one = await timed([PROMPT]);
          const two = await timed([PROMPT, PROMPT_2]);
          // (answers that came back in no time can't be compared)
          if (one.ok && two.ok && one.sec >= 0.25) {
            lanes = two.tps >= one.tps * 1.25 ? setting : 1;
            lanesTried = { one: Math.round(one.tps * 10) / 10, two: Math.round(two.tps * 10) / 10 };
          }
        }
      }
      // the flash attention rounds of this tuning, or the ones made before on this PC
      const flash = flashRun
        ? { flashTried: flashRun.tried, flashFor: machine, ...(flashRun.error ? { flashError: flashRun.error } : {}) }
        : prev?.flashTried
          ? { flashTried: prev.flashTried, flashFor: prev.flashFor, ...(prev.flashError ? { flashError: prev.flashError } : {}) }
          : {};
      const profile = {
        lanes,
        ...(lanesTried ? { lanesTried } : {}),
        ctx: best.ctx,
        threads: best.threads || 0,
        tps: best.tps,
        promptTps: best.promptTps || 0,
        gpuPct: best.gpuPct,
        sizeGB: best.sizeGB || 0,
        loadMs: best.loadMs || 0,
        at: Date.now(),
        wanted: config.data.localContext,
        signature: await this.signature(), // (with the flash attention chosen above)
        ...server(),
        ...flash,
        ...(batch ? { batch } : {}),
        before: { ctx: before.ctx, tps: before.ok ? before.tps : 0, gpuPct: before.gpuPct ?? null, ok: before.ok, error: before.ok ? '' : before.error },
        tried: all.slice(0, 16).map(({ ctx, threads, tps, gpuPct, ok, error, memory, kv, parallel }) => ({ ctx, threads, tps: tps || 0, gpuPct: gpuPct ?? null, ok, kv, parallel, ...(ok ? {} : { error: String(error || '').slice(0, 160), memory }) })),
      };
      config.setSpeed(model, profile);
      return await this.finish(base, model, profile, { onStep, signal, release: () => (release?.(), (release = null)) });
    } finally {
      release?.();
      host.tuning = false;
      this.running = false;
    }
  }

  // The model is loaded the way it works from now on, then Ollama is let go
  // (the work that waited goes first) and the host looks again.
  async finish(base, model, profile, { onStep, signal, release }) {
    const { host, config } = this;
    onStep({ step: 'load', ctx: profile.ctx, threads: profile.threads });
    await warmUp(base, model, config.data.localKeepAlive, { options: await host.optionsFor(model, base), signal });
    release();
    host.tuning = false;
    await host.ensure({ force: true });
    await host.settle();
    return profile;
  }

  // Flash attention off, then on: Ollama is started again for each round
  // (OLLAMA_FLASH_ATTENTION=0, then 1), the same model with the same context
  // writes the same text without thinking. The choice is kept as the
  // setting (localFlash) and Ollama runs with it afterwards. A round that
  // doesn't work (an Ollama too old for it, a processor without it, too
  // little memory) counts as not working; when neither works the setting
  // stays as it was. → { tried: { off, on }, flash, error }
  async flashTest(base, model, { onStep, signal, think, keepAlive }) {
    const { host, config } = this;
    const was = config.data.localFlash !== false;
    const opts = await runOptions(base, model, config.loadSettings(model));
    const tried = {};
    let done = false;
    try {
      for (const [i, [name, flash]] of [['off', false], ['on', true]].entries()) {
        onStep({ step: 'flash', flash: name, ctx: opts.num_ctx, n: i + 1, of: 2 });
        config.update({ localFlash: flash });
        let m;
        try {
          await host.restart({ load: false });
          m = host.isUp() && ownEngine()?.url === base
            ? await measure(base, model, opts, { keepAlive, signal, think, tokens: 96 })
            : { ok: false, error: host.state.error || host.state.phase || 'Ollama did not start' };
        } catch (err) {
          if (signal?.aborted) throw err;
          m = { ok: false, error: String(err.message || err) };
        }
        tried[name] = { tps: m.ok ? m.tps : 0, promptTps: m.ok ? m.promptTps || 0 : 0, ...(m.ok ? {} : { error: String(m.error || 'failed').slice(0, 160) }) };
        onStep({ step: 'flash', flash: name, ctx: opts.num_ctx, n: i + 1, of: 2, tps: tried[name].tps, promptTps: tried[name].promptTps, failed: !m.ok });
      }
      const chosen = chooseFlash(tried);
      const flash = chosen === null ? was : chosen;
      config.update({ localFlash: flash });
      // the last round ran with it on: started again only when it's off now (or Ollama isn't up)
      if (!flash || !host.isUp() || ownEngine()?.url !== base) await host.restart({ load: false });
      done = true;
      return { tried, flash, error: chosen === null ? tried.on?.error || tried.off?.error || 'failed' : '' };
    } finally {
      // stopped in the middle: the setting as it was (the host starts Ollama with it when the tuning is over)
      if (!done) config.update({ localFlash: was });
    }
  }
}
