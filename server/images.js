// Pictures: the agents make images with an image AI that runs on this PC,
// the way the text comes from the local AI. Two kinds of app are used, both
// free, both found by themselves at their usual addresses:
//
//   ComfyUI          (comfy.org; the desktop app, or the portable one)  http://127.0.0.1:8188
//   AUTOMATIC1111 / Forge / SD.Next  (started with --api)                http://127.0.0.1:7860
//
// Agent HQ only asks the app for a picture and saves what comes back (a
// PNG) in the agent's files: nothing is installed, and nothing goes online.
// The model is the app's own (a "checkpoint"); the size and the number of
// steps follow what the model is made for (SDXL 1024 px, SD 1.5 512 px, the
// quick "turbo" models a few steps).

import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';

export const IMAGE_APPS = {
  comfyui: { url: 'http://127.0.0.1:8188' },
  a1111: { url: 'http://127.0.0.1:7860' },
};
const DETECT_MS = 2500;
const GENERATE_MS = 10 * 60 * 1000; // a big model on a processor is slow
const NEGATIVE = 'blurry, low quality, distorted, deformed, extra fingers, watermark, signature, text artifacts';

class ImageError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.detail = detail;
  }
}

// Only this PC (or the local network the user typed): the image app is a local one.
export function cleanImageUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s || (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s))) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`);
    if (!/^https?:$/.test(u.protocol)) return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

// What a model is made for, from its name: size, steps, guidance.
export function modelDefaults(name) {
  const n = String(name || '').toLowerCase();
  const xl = /xl|pony|illustrious|noob|juggernaut|playground|sd3|flux|aura.?flow/.test(n);
  // (the few-step kinds; not "hyperrealism" or "aurora", ordinary models)
  const quick = /turbo|lightning|(?:^|[^a-z])lcm(?:[^a-z]|$)|hyper.?sd|schnell|\d.?steps?(?:[^a-z]|$)/.test(n);
  const flux = /flux/.test(n);
  return {
    size: xl ? 1024 : 512,
    steps: quick ? 6 : flux ? 20 : 25,
    cfg: flux ? 1 : quick ? 1.5 : 6.5,
    sampler: quick ? 'euler_ancestral' : 'euler',
    scheduler: flux ? 'simple' : 'normal',
  };
}

// The width and height for a shape, near the model's own size, in steps of 64.
export function sizeFor(shape, base) {
  const r = { square: [1, 1], portrait: [3, 4], landscape: [4, 3], tall: [9, 16], wide: [16, 9] }[shape] || [1, 1];
  const area = base * base;
  const w = Math.sqrt((area * r[0]) / r[1]);
  const h = area / w;
  const round = (v) => Math.max(256, Math.round(v / 64) * 64);
  return [round(w), round(h)];
}

async function getJson(url, { timeout = DETECT_MS, signal } = {}) {
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout) });
  if (!res.ok) throw new ImageError('img.http', `HTTP ${res.status}`);
  return res.json();
}

async function postJson(url, body, { timeout = GENERATE_MS, signal } = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) throw new ImageError('img.refused', text.slice(0, 300) || `HTTP ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new ImageError('img.refused', text.slice(0, 300));
  }
}

const isPng = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

// ---------- the two kinds of app ----------

const comfy = {
  async models(url) {
    const info = await getJson(`${url}/object_info/CheckpointLoaderSimple`);
    const list = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    return Array.isArray(list) ? list.map(String) : [];
  },
  async generate(url, { prompt, negative, width, height, steps, cfg, sampler, scheduler, seed, count, model }, { signal, onProgress }) {
    const graph = {
      3: { class_type: 'KSampler', inputs: { seed, steps, cfg, sampler_name: sampler, scheduler, denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
      4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: model } },
      5: { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: count } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['4', 1] } },
      7: { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['4', 1] } },
      8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
      9: { class_type: 'SaveImage', inputs: { filename_prefix: 'AgentHQ', images: ['8', 0] } },
    };
    const queued = await postJson(`${url}/prompt`, { prompt: graph, client_id: `agent-hq-${crypto.randomUUID()}` }, { timeout: 30_000, signal });
    if (queued.error || queued.node_errors && Object.keys(queued.node_errors).length) throw new ImageError('img.refused', JSON.stringify(queued.error || queued.node_errors).slice(0, 300));
    const id = queued.prompt_id;
    const until = Date.now() + GENERATE_MS;
    let waited = 0;
    while (Date.now() < until) {
      if (signal?.aborted) throw signal.reason || new Error('aborted');
      await new Promise((r) => setTimeout(r, waited < 10 ? 500 : 1500));
      waited++;
      onProgress?.(Math.min(0.95, waited / 60));
      const history = await getJson(`${url}/history/${id}`, { timeout: 10_000, signal }).catch(() => null);
      const run = history?.[id];
      if (!run) continue;
      if (run.status?.status_str === 'error') throw new ImageError('img.failed', JSON.stringify(run.status.messages || '').slice(0, 300));
      const images = Object.values(run.outputs || {}).flatMap((o) => o.images || []);
      if (!images.length && !run.status?.completed) continue;
      const out = [];
      for (const img of images.filter((i) => i.type === 'output').slice(0, count)) {
        const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
        const res = await fetch(`${url}/view?${q}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000) });
        const buf = Buffer.from(await res.arrayBuffer());
        if (isPng(buf)) out.push(buf);
      }
      if (out.length) return out;
      if (run.status?.completed) throw new ImageError('img.empty');
    }
    throw new ImageError('img.timeout');
  },
};

const a1111 = {
  async models(url) {
    const list = await getJson(`${url}/sdapi/v1/sd-models`);
    return Array.isArray(list) ? list.map((m) => String(m.title || m.model_name)) : [];
  },
  async generate(url, { prompt, negative, width, height, steps, cfg, seed, count, model }, { signal, onProgress }) {
    // progress, while it works (its own question to the app)
    let done = false;
    const watch = (async () => {
      while (!done) {
        await new Promise((r) => setTimeout(r, 1500));
        const p = await getJson(`${url}/sdapi/v1/progress?skip_current_image=true`, { timeout: 4000 }).catch(() => null);
        if (!done && typeof p?.progress === 'number') onProgress?.(Math.min(0.95, p.progress));
      }
    })();
    try {
      const r = await postJson(`${url}/sdapi/v1/txt2img`, {
        prompt,
        negative_prompt: negative,
        width,
        height,
        steps,
        cfg_scale: cfg,
        seed,
        batch_size: count,
        n_iter: 1,
        sampler_name: 'Euler a',
        override_settings: model ? { sd_model_checkpoint: model } : {},
        send_images: true,
        save_images: false,
      }, { signal });
      const out = (r.images || []).map((b64) => Buffer.from(String(b64).replace(/^data:image\/\w+;base64,/, ''), 'base64')).filter(isPng);
      if (!out.length) throw new ImageError('img.empty');
      return out.slice(0, count);
    } finally {
      done = true;
      await watch.catch(() => {});
    }
  },
};
const APPS = { comfyui: comfy, a1111 };

// ---------- the image AI as Agent HQ sees it ----------

export class ImageAI extends EventEmitter {
  constructor({ config }) {
    super();
    this.config = config;
    this.found = null; // { kind, url, models } when an image app answers
    this.checkedAt = 0;
    this.busy = 0;
  }

  get settings() {
    return { kind: 'auto', url: '', model: '', ...(this.config.data.images || {}) };
  }

  get ready() {
    return Boolean(this.found && this.found.models.length && this.settings.kind !== 'off');
  }

  // Looks for the image app: the one set, or (auto) the usual addresses.
  async detect() {
    const s = this.settings;
    this.checkedAt = Date.now();
    if (s.kind === 'off') {
      this.found = null;
      this.emit('changed');
      return null;
    }
    const tries = s.kind === 'auto'
      ? [...(s.url ? [['comfyui', s.url], ['a1111', s.url]] : []), ['comfyui', IMAGE_APPS.comfyui.url], ['a1111', IMAGE_APPS.a1111.url]]
      : [[s.kind, s.url || IMAGE_APPS[s.kind]?.url]];
    let found = null;
    let lastError = '';
    for (const [kind, raw] of tries) {
      const url = cleanImageUrl(raw);
      if (!url || !APPS[kind]) continue;
      try {
        const models = await APPS[kind].models(url);
        found = { kind, url, models };
        break;
      } catch (err) {
        lastError = err.detail || err.message;
      }
    }
    const was = JSON.stringify(this.found);
    this.found = found;
    this.lastError = found ? '' : lastError;
    if (JSON.stringify(found) !== was) this.emit('changed');
    return found;
  }

  // Looks again now and then (the app may be started after Agent HQ).
  start() {
    const look = () => this.detect().catch(() => {});
    setTimeout(look, 4000).unref?.();
    this.timer = setInterval(look, 5 * 60_000);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  model() {
    const want = this.settings.model;
    const models = this.found?.models || [];
    return models.includes(want) ? want : models[0] || '';
  }

  view() {
    const s = this.settings;
    return {
      kind: s.kind,
      url: s.url,
      model: this.model(),
      chosen: s.model,
      found: this.found ? { kind: this.found.kind, url: this.found.url, models: this.found.models.slice(0, 200) } : null,
      ready: this.ready,
      error: this.lastError || '',
      checkedAt: this.checkedAt,
      busy: this.busy,
    };
  }

  // Pictures for a prompt: [{ png, width, height, seed }].
  // shape: square | portrait | landscape | tall | wide; count 1..4
  async generate({ prompt, negative = '', shape = 'square', count = 1, seed = null }, { signal, onProgress } = {}) {
    if (!this.found || Date.now() - this.checkedAt > 60_000) await this.detect();
    if (!this.ready) throw new ImageError(this.found ? 'img.noModel' : 'img.notFound', this.lastError);
    const model = this.model();
    const d = modelDefaults(model);
    const [width, height] = sizeFor(shape, d.size);
    const n = Math.max(1, Math.min(4, Number(count) || 1));
    const s = Number.isInteger(seed) && seed >= 0 ? seed : crypto.randomInt(0, 2 ** 31);
    const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    if (!clean(prompt)) throw new ImageError('img.noPrompt');
    this.busy++;
    this.emit('changed');
    try {
      const pngs = await APPS[this.found.kind].generate(this.found.url, {
        prompt: clean(prompt),
        negative: clean(negative) || NEGATIVE,
        width,
        height,
        steps: d.steps,
        cfg: d.cfg,
        sampler: d.sampler,
        scheduler: d.scheduler,
        seed: s,
        count: n,
        model,
      }, { signal, onProgress });
      return pngs.map((png, i) => ({ png, width, height, seed: s + i, model }));
    } catch (err) {
      if (err instanceof ImageError) throw err;
      if (signal?.aborted) throw err;
      // the app stopped answering in the middle: look for it again next time
      this.found = null;
      throw new ImageError('img.failed', err.message);
    } finally {
      this.busy--;
      this.emit('changed');
    }
  }
}

export { ImageError };
