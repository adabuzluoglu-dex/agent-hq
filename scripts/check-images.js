// Checks of making pictures (server/images.js) against stand-ins for the two
// kinds of image app: ComfyUI and AUTOMATIC1111 / Forge. They answer like
// the real ones (their API's shapes) with small real PNGs.
// Run by `npm run check`.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ImageAI, cleanImageUrl, modelDefaults, sizeFor } from '../server/images.js';
import { runTool, toolsFor } from '../server/tools.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// A real PNG of one colour.
function png(w, h, [r, g, b]) {
  const crc = (buf) => {
    let c;
    let crcv = 0xffffffff;
    for (const byte of buf) {
      c = (crcv ^ byte) & 0xff;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcv = (crcv >>> 8) ^ c;
    }
    return (crcv ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0, ...Array(w).fill([r, g, b]).flat()]));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const body = (req) => new Promise((resolve) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => resolve(b ? JSON.parse(b) : {}));
});
const json = (res, code, o) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(o));
};
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

// ComfyUI: /object_info, /prompt, /history/<id>, /view
const comfySeen = [];
const comfy = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/object_info/CheckpointLoaderSimple') return json(res, 200, { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sd_xl_base_1.0.safetensors', 'dreamshaper_8.safetensors']] } } } });
  if (u.pathname === '/prompt' && req.method === 'POST') {
    const b = await body(req);
    comfySeen.push(b.prompt);
    return json(res, 200, { prompt_id: 'p1', number: 1, node_errors: {} });
  }
  if (u.pathname === '/history/p1') {
    const g = comfySeen[comfySeen.length - 1];
    const n = g?.['5']?.inputs?.batch_size || 1;
    return json(res, 200, { p1: { outputs: { 9: { images: Array.from({ length: n }, (_, i) => ({ filename: `AgentHQ_0000${i}.png`, subfolder: '', type: 'output' })) } }, status: { completed: true, status_str: 'success' } } });
  }
  if (u.pathname === '/view') {
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(png(8, 8, [255, 120, 40]));
  }
  json(res, 404, {});
});

// AUTOMATIC1111 / Forge: /sdapi/v1/sd-models, /sdapi/v1/txt2img, /sdapi/v1/progress
let a1111Seen = null;
const a1111 = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/sdapi/v1/sd-models') return json(res, 200, [{ title: 'sdxl_turbo.safetensors [abc]', model_name: 'sdxl_turbo' }]);
  if (u.pathname === '/sdapi/v1/progress') return json(res, 200, { progress: 0.5 });
  if (u.pathname === '/sdapi/v1/txt2img' && req.method === 'POST') {
    a1111Seen = await body(req);
    if (/forbidden/.test(a1111Seen.prompt)) return json(res, 500, { error: 'out of memory' });
    return json(res, 200, { images: Array.from({ length: a1111Seen.batch_size }, () => png(4, 4, [40, 200, 120]).toString('base64')), info: '{}' });
  }
  json(res, 404, {});
});

const comfyUrl = await listen(comfy);
const a1111Url = await listen(a1111);

// ---------- the small rules ----------
ok(cleanImageUrl('127.0.0.1:8188/') === 'http://127.0.0.1:8188', 'an address without http is completed');
ok(cleanImageUrl('ftp://x') === '' && cleanImageUrl('') === '', 'other schemes and nothing are refused');
ok(modelDefaults('sd_xl_base_1.0.safetensors').size === 1024 && modelDefaults('dreamshaper_8').size === 512, 'SDXL models draw at 1024, SD 1.5 at 512');
ok(modelDefaults('sdxl_turbo').steps <= 8 && modelDefaults('flux1-dev').cfg === 1, 'quick models take few steps; FLUX no guidance');
ok(modelDefaults('hyperRealism_30.safetensors').steps >= 20 && modelDefaults('aurora_v2').size === 512, 'a model only named like a quick or big one draws as it is');
ok(modelDefaults('Hyper-SDXL-8steps').steps <= 8 && modelDefaults('dreamshaper_8_lcm').steps <= 8 && modelDefaults('juggernautXL_lightning').size === 1024, 'Hyper-SD, LCM and Lightning models are quick ones');
const [pw, ph] = sizeFor('portrait', 1024);
ok(pw < ph && pw % 64 === 0 && ph % 64 === 0 && Math.abs(pw * ph - 1024 * 1024) < 1024 * 120, `portrait keeps about the model's area, in steps of 64 (${pw}×${ph})`);
ok(sizeFor('wide', 512)[0] > sizeFor('wide', 512)[1], 'wide is wider than tall');

// ---------- ComfyUI ----------
const config = { data: { images: { kind: 'comfyui', url: comfyUrl, model: '' } }, update(p) { Object.assign(this.data, p); } };
const ai = new ImageAI({ config });
await ai.detect();
ok(ai.ready && ai.found.kind === 'comfyui' && ai.found.models.length === 2, 'ComfyUI is found, with its models');
ok(ai.model() === 'sd_xl_base_1.0.safetensors', 'no model chosen: the first one');
let pics = await ai.generate({ prompt: 'a cozy reading nook, pastel', shape: 'landscape', count: 2 });
ok(pics.length === 2 && pics[0].png[1] === 0x50, 'two real PNGs come back');
const g = comfySeen[comfySeen.length - 1];
ok(g['4'].inputs.ckpt_name === 'sd_xl_base_1.0.safetensors' && g['5'].inputs.width > g['5'].inputs.height && g['5'].inputs.batch_size === 2, 'the workflow asks for the model, a landscape size and two pictures');
ok(g['6'].inputs.text.includes('reading nook') && g['7'].inputs.text.length > 10, 'the prompt and a negative prompt are in it');
config.data.images.model = 'dreamshaper_8.safetensors';
pics = await ai.generate({ prompt: 'a fox' });
ok(comfySeen[comfySeen.length - 1]['4'].inputs.ckpt_name === 'dreamshaper_8.safetensors' && pics[0].width === 512, 'the chosen model, at its own size');

// ---------- AUTOMATIC1111 / Forge, found by itself ----------
const config2 = { data: { images: { kind: 'auto', url: a1111Url, model: '' } }, update(p) { Object.assign(this.data, p); } };
const ai2 = new ImageAI({ config: config2 });
await ai2.detect();
ok(ai2.ready && ai2.found.kind === 'a1111', 'auto finds a Stable Diffusion WebUI at the address given');
const progress = [];
pics = await ai2.generate({ prompt: 'logo of a crystal', count: 3, shape: 'square' }, { onProgress: (p) => progress.push(p) });
ok(pics.length === 3 && a1111Seen.batch_size === 3 && a1111Seen.steps <= 8, 'three pictures, with a turbo model\'s few steps');
ok(a1111Seen.override_settings.sd_model_checkpoint === 'sdxl_turbo.safetensors [abc]', 'the model is named for the WebUI');
let failed = '';
try {
  await ai2.generate({ prompt: 'forbidden' });
} catch (err) {
  failed = err.message;
}
ok(failed === 'img.refused', `an error from the app is said so (${failed})`);

// nothing there: not ready, a clear reason
const config3 = { data: { images: { kind: 'comfyui', url: 'http://127.0.0.1:9', model: '' } }, update() {} };
const ai3 = new ImageAI({ config: config3 });
await ai3.detect();
ok(!ai3.ready, 'no app at the address: not ready');
failed = '';
try {
  await ai3.generate({ prompt: 'x' });
} catch (err) {
  failed = err.message;
}
ok(failed === 'img.notFound', 'making a picture then says the app is not found');
config3.data.images.kind = 'off';
await ai3.detect();
ok(!ai3.ready && !ai3.found, 'off: not even looked for');

// ---------- the agents' tool ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-img-'));
ok(toolsFor({ abilities: { images: true } }).some((t) => t.name === 'generate_image'), 'generate_image is one of the tools');
ok(!toolsFor({ abilities: { images: false } }).some((t) => t.name === 'generate_image'), 'and the Pictures ability switches it off');
const saved = [];
const ctx = { images: ai, workspaceDir: tmp, agent: { id: 'pixel', name: 'Pixel' }, agentName: 'Pixel', onFileSaved: (n) => saved.push(n), setStatus: () => {} };
let out = await runTool('generate_image', { prompt: 'planner cover, pastel', count: 2, name: 'planner cover' }, ctx);
ok(/Made 2 pictures/.test(out.content) && saved.length === 2 && saved.every((n) => /^planner-cover-\d\.png$/.test(n)), `the pictures are saved in the agent's files (${saved.join(', ')})`);
ok(fs.readFileSync(path.join(tmp, 'pixel', saved[0]))[1] === 0x50, 'as real PNG files');
out = await runTool('generate_image', { prompt: 'planner cover, pastel', count: 2, name: 'planner cover' }, ctx);
ok(saved.length === 4 && new Set(saved).size === 4, 'a second time, new names: nothing is overwritten');
out = await runTool('generate_image', { prompt: 'x' }, { ...ctx, images: null });
ok(/no image AI/.test(out.content), 'with no image app the agent is told to describe it in words');
out = await runTool('generate_image', { prompt: 'forbidden thing' }, { ...ctx, images: ai2 });
ok(/couldn't make the picture/.test(out.content) && !out.is_error, 'an app that refuses: the agent is told, and carries on');
fs.rmSync(tmp, { recursive: true, force: true });

comfy.close();
a1111.close();
console.log(failures ? `${failures} checks of pictures failed` : 'OK: pictures (ComfyUI, Stable Diffusion WebUI, the agents\' tool)');
process.exit(failures ? 1 : 0);
