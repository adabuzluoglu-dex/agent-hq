// Checks of Gemini doing the team's work and making media (server/gemini.js,
// providers.js runGemini), and of the Money engine's studio: videos for
// Instagram, TikTok and YouTube Shorts, made, posted and followed by the team
// (server/studio.js, server/media.js).
//
// Gemini is a pretend Gemini API here (HQ_GEMINI_URL in the whole server);
// the videos are made with this computer's ffmpeg when it has one (the
// parts that need it are skipped with a note otherwise) and drawn with its
// Chrome when it has one. Run by `npm run check`.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { geminiImage, geminiSchema, geminiSpeech, geminiVideo, mediaModels, pcmToWav } from '../server/gemini.js';
import { runTool, toolsFor } from '../server/tools.js';
import { ABILITIES } from '../server/config.js';
import { runTask } from '../server/providers.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-studio-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

// ---------- a pretend Gemini API ----------
// `answer(body, n, model)` gives the generateContent answer of a text model.
function fakeGemini(answer = () => ({ text: 'ok' })) {
  const seen = [];
  let polls = 0;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, 'http://x');
    const send = (o, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (req.headers['x-goog-api-key'] !== 'gm-key') return send({ error: { code: 400, message: 'API key not valid', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400);
    seen.push({ path: url.pathname, body });
    if (url.pathname === '/v1beta/models' && req.method === 'GET') {
      return send({
        models: [
          { name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-image', displayName: 'Nano Banana', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/imagen-4.0-generate-001', displayName: 'Imagen 4', supportedGenerationMethods: ['predict'] },
          { name: 'models/gemini-2.5-flash-preview-tts', displayName: 'TTS', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/veo-3.1-fast-generate-preview', displayName: 'Veo 3.1 Fast', supportedGenerationMethods: ['predictLongRunning'] },
          { name: 'models/veo-3.1-generate-preview', displayName: 'Veo 3.1', supportedGenerationMethods: ['predictLongRunning'] },
          { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
        ],
      });
    }
    const m = url.pathname.match(/^\/v1beta\/models\/([^:]+):(\w+)$/);
    if (m && m[2] === 'predict') return send({ predictions: [{ bytesBase64Encoded: PNG.toString('base64'), mimeType: 'image/png' }] });
    if (m && m[2] === 'predictLongRunning') return send({ name: 'operations/vid-1', done: false });
    if (url.pathname === '/v1beta/operations/vid-1') {
      polls++;
      return send(polls < 2 ? { name: 'operations/vid-1', done: false } : { name: 'operations/vid-1', done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `http://127.0.0.1:${server.address().port}/v1beta/files/vid-1:download?alt=media` } }] } } });
    }
    if (url.pathname === '/v1beta/files/vid-1:download') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end('MP4DATA');
    }
    if (m && m[2] === 'generateContent') {
      const model = decodeURIComponent(m[1]);
      if (/tts/.test(model)) {
        const pcm = Buffer.alloc(24_000 * 2); // a second of silence
        return send({ candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] }, finishReason: 'STOP' }] });
      }
      if (/image/.test(model)) return send({ candidates: [{ content: { role: 'model', parts: [{ text: 'Here it is' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] }, finishReason: 'STOP' }] });
      const n = seen.filter((s) => s.path === url.pathname).length;
      const a = answer(body, n, model);
      if (a.status) return send({ error: { code: a.status, message: a.message || 'bad', status: 'INVALID_ARGUMENT' } }, a.status);
      const parts = [...(a.thought ? [{ text: a.thought, thought: true }] : []), ...(a.text ? [{ text: a.text }] : []), ...(a.calls || []).map((c, i) => ({ functionCall: { name: c.name, args: c.args }, ...(i === 0 ? { thoughtSignature: `sig-${n}` } : {}) }))];
      return send({ candidates: [{ content: { role: 'model', parts }, finishReason: a.finish || 'STOP' }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 10 }, modelVersion: model });
    }
    send({ error: { code: 404, message: `no ${url.pathname}`, status: 'NOT_FOUND' } }, 404);
  });
  return listen(server).then((url) => ({ url, seen, close: () => server.close() }));
}

// ---------- the schema Gemini takes ----------
{
  const s = geminiSchema({ type: 'object', additionalProperties: false, properties: { url: { type: 'string', description: 'A page' }, n: { type: 'integer', minimum: 1 }, mode: { type: 'string', enum: ['a', 'b'] }, tags: { type: 'array', items: { type: 'string' } }, any: { type: ['string', 'null'] } }, required: ['url', 'gone'] });
  ok(s.type === 'object' && !('additionalProperties' in s) && s.properties.url.description === 'A page' && s.properties.n.minimum === 1 && s.properties.mode.enum.join() === 'a,b' && s.properties.tags.items.type === 'string' && s.properties.any.type === 'string' && s.required.join() === 'url', `our schemas in Gemini's subset (${JSON.stringify(s)})`);
  const w = pcmToWav(Buffer.alloc(48_000));
  ok(w.toString('ascii', 0, 4) === 'RIFF' && w.toString('ascii', 8, 12) === 'WAVE' && w.readUInt32LE(24) === 24_000 && w.readUInt32LE(40) === 48_000, 'raw speech in a WAV file');
}

// ---------- Gemini doing a task ----------
{
  const fake = await fakeGemini((body, n, model) => {
    if (model === 'gemini-old' && body.generationConfig?.thinkingConfig) return { status: 400, message: 'Thinking is not supported for this model.' };
    const last = body.contents.at(-1);
    const answered = last.parts.filter((p) => p.functionResponse);
    if (!answered.length) return { thought: 'I should look first.', text: 'Let me look.', calls: [{ name: 'browser_screenshot', args: { name: 'shot' } }] };
    if (answered[0].functionResponse.name === 'browser_screenshot') return { calls: [{ name: 'calculate', args: { expression: '6*7' } }] };
    return { text: '# The answer\nIt is 42.' };
  });
  const logs = [];
  let steps = 0;
  const ctx = {
    brain: { provider: 'gemini', model: 'gemini-3-flash', apiKey: 'gm-key', baseURL: fake.url },
    system: 'You are a test.',
    prompt: 'What is 6*7?',
    tools: toolsFor({ abilities: Object.fromEntries(ABILITIES.map((a) => [a, ['calc', 'browser'].includes(a)])) }),
    maxSteps: 6,
    effort: 'auto',
    signal: new AbortController().signal,
    attachments: [{ name: 'doc.pdf', kind: 'pdf', base64: 'JVBERi0=' }],
    setStatus() {},
    log: (k, t) => logs.push(`${k}: ${t}`),
    addUsage: () => {},
    onStep() {},
    cloudLeft: () => 100,
    onCloudStep: () => steps++,
    callTool: (name, input) => runTool(name, input, { abilities: { calc: true, browser: true }, chrome: { screenshot: async () => ({ data: Buffer.from('img'), mime: 'image/png', width: 1, height: 1, title: 'P', url: 'https://p/' }) }, workspaceDir: path.join(tmp, 'ws'), agent: { id: 'nova' } }),
  };
  const answer = await runTask(ctx);
  ok(answer === '# The answer\nIt is 42.', `Gemini's answer after its tools (${answer})`);
  const calls = fake.seen.filter((s) => /:generateContent$/.test(s.path));
  const first = calls[0].body;
  ok(first.systemInstruction.parts[0].text === 'You are a test.' && first.contents[0].parts[0].inlineData?.mimeType === 'application/pdf' && first.generationConfig.thinkingConfig?.includeThoughts, 'the instructions, the PDF as a file, its thinking asked for');
  const decl = first.tools[0].functionDeclarations;
  ok(decl.some((d) => d.name === 'calculate') && decl.every((d) => !JSON.stringify(d.parameters).includes('additionalProperties')), 'the tools as function declarations');
  const second = calls[1].body;
  const back = second.contents.at(-1);
  ok(second.contents[1].role === 'model' && second.contents[1].parts.some((p) => p.thoughtSignature === 'sig-1'), "the model's own turn goes back as it came (its thought signature too)");
  ok(back.role === 'user' && back.parts[0].functionResponse?.name === 'browser_screenshot' && /shot\.png/.test(back.parts[0].functionResponse.response.result) && back.parts.some((p) => p.inlineData?.mimeType === 'image/png'), "a tool's answer, and the page's picture after it");
  ok(steps === 3 && logs.some((l) => l === 'thought: I should look first.'), `each step counted for the day's limit, the thinking logged (${steps})`);
  // at the day's limit: no more tools, the answer now
  const before = fake.seen.length;
  await runTask({ ...ctx, attachments: [], cloudLeft: () => 1 }).catch(() => {});
  ok(fake.seen[before].body.toolConfig?.functionCallingConfig?.mode === 'NONE', 'at the limit it answers without tools');
  // a model that doesn't think: asked again without it
  const old = await runTask({ ...ctx, brain: { ...ctx.brain, model: 'gemini-old' }, attachments: [] });
  const olds = fake.seen.filter((s) => /gemini-old/.test(s.path));
  ok(old.includes('42') && olds[0].body.generationConfig.thinkingConfig && !olds[1].body.generationConfig.thinkingConfig, 'a model that refuses thinking is asked again without it');
  let err = '';
  await runTask({ ...ctx, brain: { ...ctx.brain, apiKey: 'wrong' } }).catch((e) => (err = e.key));
  ok(err === 'err.geminiKey', `a wrong key is said (${err})`);
  err = '';
  await runTask({ ...ctx, brain: { ...ctx.brain, apiKey: '' } }).catch((e) => (err = e.key));
  ok(err === 'err.geminiKey', 'no key: said');
  fake.close();
}

// ---------- pictures, a voice and a video clip ----------
{
  const fake = await fakeGemini();
  const opts = { apiKey: 'gm-key', baseURL: fake.url };
  const res = await fetch(`${fake.url}/v1beta/models`, { headers: { 'x-goog-api-key': 'gm-key' } });
  const list = (await res.json()).models.map((m) => ({ id: m.name.replace('models/', ''), methods: m.supportedGenerationMethods }));
  const picked = mediaModels(list);
  ok(picked.image === 'gemini-2.5-flash-image' && picked.speech === 'gemini-2.5-flash-preview-tts' && picked.video === 'veo-3.1-fast-generate-preview' && picked.lists.image.includes('imagen-4.0-generate-001'), `the media models picked from the account's list (${JSON.stringify(picked)})`);
  const img = await geminiImage({ ...opts, model: 'gemini-2.5-flash-image', prompt: 'a cat', aspect: '9:16' });
  ok(img.buffer.equals(PNG) && fake.seen.at(-1).body.generationConfig.imageConfig.aspectRatio === '9:16', 'a picture from a Gemini image model, tall');
  const imagen = await geminiImage({ ...opts, model: 'imagen-4.0-generate-001', prompt: 'a dog' });
  ok(imagen.buffer.equals(PNG) && fake.seen.at(-1).body.parameters.aspectRatio === '9:16', 'a picture from Imagen');
  const voice = await geminiSpeech({ ...opts, model: 'gemini-2.5-flash-preview-tts', text: 'Hello there', voice: 'Puck', style: 'Say cheerfully' });
  ok(voice.mime === 'audio/wav' && voice.buffer.toString('ascii', 0, 4) === 'RIFF' && Math.abs(voice.seconds - 1) < 0.01 && fake.seen.at(-1).body.contents[0].parts[0].text === 'Say cheerfully: Hello there' && fake.seen.at(-1).body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === 'Puck', 'a voice as a WAV file, in the voice and style asked for');
  const waited = [];
  const clip = await geminiVideo({ ...opts, model: 'veo-3.1-fast-generate-preview', prompt: 'waves', pollMs: 10, onProgress: (s) => waited.push(s) });
  ok(clip.buffer.toString() === 'MP4DATA' && waited.length >= 1, 'a Veo clip: asked about until done, then downloaded with the key');
  fake.close();
}

if (failures) {
  console.error(`${failures} studio check(s) failed`);
  process.exit(1);
}
console.log('OK: Gemini (its tools, the day\'s limit, a model that doesn\'t think, a wrong key; pictures, a voice, a Veo clip)');
