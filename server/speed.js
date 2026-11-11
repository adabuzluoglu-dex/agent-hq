import os from 'node:os';
import { isMemoryError, keepAliveValue, loadedModels, modelInfo, ollamaMessage, ownEngine, warmUp } from './local.js';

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
//     before: { ctx, tps, gpuPct },      how it ran with the settings alone
//     tried: [{ ctx, threads, tps, gpuPct, ok, error, kv, parallel }],
//     provisional: true                   only made to fit in memory, not measured yet }

export const MIN_CTX = 8192; // an agent's instructions, tools and a task need about this much
const LADDER = [131072, 65536, 49152, 32768, 24576, 16384, 12288, 8192];
const WEEK = 7 * 86400_000;
const PROMPT = 'Write a numbered list of twelve practical tips for keeping a small online shop organised. One sentence each.';

// The contexts to try for a setting: the setting itself, then smaller ones.
export function contextSteps(wanted, max = 0) {
  const top = Math.max(2048, Math.min(Number(wanted) || 16384, max || Infinity));
  return [top, ...LADDER.filter((c) => c < top && c >= MIN_CTX)].slice(0, 5);
}

// One measured answer of a model loaded with these options:
// { ok, tps, promptTps, loadMs, gpuPct, sizeGB, memory, error }
export async function measure(base, model, options, { keepAlive = '30m', signal, tokens = 96, think = null } = {}) {
  const timeout = AbortSignal.timeout(420_000);
  try {
    const res = await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: PROMPT, stream: false, keep_alive: keepAlive, ...(think === null ? {} : { think }), options: { ...options, num_predict: tokens, temperature: 0 } }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const text = await res.text();
    if (!res.ok) {
      const error = ollamaMessage(new Error(text));
      // an older Ollama doesn't know "think": once more without it
      if (think !== null && /think/i.test(text) && !isMemoryError(text)) return measure(base, model, options, { keepAlive, signal, tokens, think: null });
      return { ok: false, memory: isMemoryError(text), error: error.slice(0, 300) };
    }
    const data = JSON.parse(text);
    const sec = (ns) => (Number(ns) || 0) / 1e9;
    const tps = data.eval_count >= 8 && sec(data.eval_duration) > 0.02 ? data.eval_count / sec(data.eval_duration) : 0;
    const promptTps = data.prompt_eval_count && sec(data.prompt_eval_duration) > 0 ? data.prompt_eval_count / sec(data.prompt_eval_duration) : 0;
    const mem = (await loadedModels(base)).find((m) => m.id === model || m.id === `${model}:latest` || `${m.id}:latest` === model);
    return {
      ok: tps > 0,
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

export class SpeedTuner {
  constructor({ config, host }) {
    this.config = config;
    this.host = host;
    this.running = false;
  }

  profile(model) {
    return this.config.speedOf(model);
  }

  // What the measurements depend on: when it changes, they're made again.
  async signature() {
    const s = this.host.state;
    const hw = await this.host.hardware();
    const d = this.config.data;
    const server = s.ours ? `ours p${d.localParallel} kv${d.localKvCache || '-'} f${d.localFlash !== false ? 1 : 0}` : 'running already';
    return [s.version || '?', `${Math.round(hw.ramGB)} GB`, hw.gpus.map((g) => `${g.name} ${g.vramGB || 0}`).join(', ') || 'no card', server].join(' | ');
  }

  // Why a model should be tuned now ('' when it shouldn't):
  // first | setting | changed | slower | weekly
  async due(model, { recentTps = 0, now = Date.now() } = {}) {
    const s = this.host.state;
    if (!model || s.kind !== 'ollama' || s.phase !== 'ready') return '';
    const p = this.profile(model);
    // a tuning that failed isn't tried again every few seconds
    if (p?.failedAt && now - p.failedAt < 6 * 3600_000) return '';
    if (!p || p.provisional || !p.tps) return 'first';
    if (p.wanted !== this.config.data.localContext) return 'setting';
    if (p.signature !== (await this.signature())) return 'changed';
    if (recentTps && p.tps && recentTps < p.tps * 0.5 && now - p.at > 86400_000) return 'slower';
    if (now - p.at > WEEK) return 'weekly';
    return '';
  }

  // Measures and saves the model's speed profile. onStep({ step, ctx, threads, n, of, tps, gpuPct })
  // says where it is. Nothing else may use the model meanwhile (the runtime holds the tasks back).
  async tune(model, { onStep = () => {}, signal } = {}) {
    if (this.running) throw new Error('speed.busy2');
    const { host, config } = this;
    if (host.state.kind !== 'ollama' || !host.isUp()) throw new Error('speed.notOllama');
    this.running = true;
    try {
      const base = host.url;
      const d = config.data;
      const info = await modelInfo(base, model);
      const think = info.capabilities?.includes('thinking') ? false : null;
      const keepAlive = keepAliveValue(d.localKeepAlive);
      const wanted = info.contextLength ? Math.min(d.localContext, info.contextLength) : d.localContext;
      const all = [];
      const server = () => ({ kv: ownEngine() ? config.data.localKvCache || '' : '', parallel: ownEngine() ? config.data.localParallel : 0 });
      const run = async (options, step, extra = {}) => {
        onStep({ step, ctx: options.num_ctx, threads: options.num_thread || 0, ...extra });
        const m = await measure(base, model, options, { keepAlive, signal, think, tokens: extra.tokens || 96 });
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
        const failed = { ...(this.profile(model) || {}), failedAt: Date.now() };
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
      const profile = {
        ctx: best.ctx,
        threads: best.threads || 0,
        tps: best.tps,
        promptTps: best.promptTps || 0,
        gpuPct: best.gpuPct,
        sizeGB: best.sizeGB || 0,
        loadMs: best.loadMs || 0,
        at: Date.now(),
        wanted: config.data.localContext,
        signature: await this.signature(),
        ...server(),
        before: { ctx: before.ctx, tps: before.ok ? before.tps : 0, gpuPct: before.gpuPct ?? null, ok: before.ok, error: before.ok ? '' : before.error },
        tried: all.slice(0, 16).map(({ ctx, threads, tps, gpuPct, ok, error, memory, kv, parallel }) => ({ ctx, threads, tps: tps || 0, gpuPct: gpuPct ?? null, ok, kv, parallel, ...(ok ? {} : { error: String(error || '').slice(0, 160), memory }) })),
      };
      config.setSpeed(model, profile);
      // loaded the way it works from now on
      onStep({ step: 'load', ctx: profile.ctx, threads: profile.threads });
      await warmUp(base, model, d.localKeepAlive, { options: await host.optionsFor(model, base), signal });
      await host.ensure({ force: true });
      await host.settle();
      return profile;
    } finally {
      this.running = false;
    }
  }
}
