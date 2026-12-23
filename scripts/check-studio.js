// Checks of Gemini doing the team's work and making media (server/gemini.js,
// providers.js runGemini), of the Money engine's studio: videos for
// Instagram, TikTok and YouTube Shorts, made, posted and followed by the team
// (server/studio.js, server/media.js), and of its autonomous team: ventures
// found, started and run by the agents within the owner's permissions
// (server/autonomy.js).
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
import { zipSync } from 'fflate';
import { geminiImage, geminiSchema, geminiSpeech, geminiVideo, mediaModels, pcmToWav } from '../server/gemini.js';
import { runTool, toolsFor } from '../server/tools.js';
import { ABILITIES } from '../server/config.js';
import { runTask } from '../server/providers.js';
import { Studio, cleanChannel, cleanScript, countOf, overlayHtml, scoreOf } from '../server/studio.js';
import { composeArgs, ffmpegBuild, ffmpegCandidates, findFfmpeg, h264Of, installFfmpeg, mediaSeconds, run } from '../server/media.js';
import { HqInfo, hqToolSpecs } from '../server/hqinfo.js';
import { cleanEngineJobs, engineJob, engineJobSettings } from '../public/js/sectors.js';
import { findBrowsers } from '../server/browser.js';
import { freePort } from './free-port.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20_000, every = 200) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await pause(every);
  }
  return false;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-studio-'));
process.on('exit', () => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // (a browser profile Windows still holds: the temp folder is cleaned later)
  }
});
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// (the browser in the checks: hidden, and on Linux without the sandbox a test machine may not allow)
const FLAGS = process.platform === 'linux' ? '--no-sandbox --password-store=basic' : process.platform === 'darwin' ? '--use-mock-keychain' : '';

// ---------- a pretend Gemini API ----------
// `answer(body, n, model)` gives the generateContent answer of a text model;
// `clip` is what Veo's video download gives (a real MP4 when the checks made one).
function fakeGemini(answer = () => ({ text: 'ok' }), { clip = Buffer.from('MP4DATA') } = {}) {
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
      return send(polls % 2 ? { name: 'operations/vid-1', done: false } : { name: 'operations/vid-1', done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `http://127.0.0.1:${server.address().port}/v1beta/files/vid-1:download?alt=media` } }] } } });
    }
    if (url.pathname === '/v1beta/files/vid-1:download') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(clip);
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

// ---------- the studio's pieces ----------
{
  const c = cleanChannel({ platform: 'tiktok', name: '  @coffee.daily ', niche: 'home coffee', seconds: '45', voice: 'gemini', voiceName: 'Puck', visuals: 'veo', brain: 'gemini', agentId: 'nova', perWeek: '5', times: '9:05, 18:30 25:00 x', autopilot: 'on', autoPost: true, accent: '#AABBCC' });
  ok(c.platform === 'tiktok' && c.name === '@coffee.daily' && c.seconds === 45 && c.voice === 'gemini' && c.voiceName === 'Puck' && c.visuals === 'veo' && c.brain === 'gemini' && c.agentId === 'nova' && c.perWeek === 5 && c.times.join() === '09:05,18:30' && c.autopilot && c.autoPost && c.on && c.accent === '#AABBCC', `a channel's settings cleaned (${JSON.stringify(c)})`);
  const d = cleanChannel({ platform: 'myspace', seconds: 999, voice: 'robot', agentId: '../x', perWeek: 99, accent: 'red', style: 'spam', autoPost: 'yes please' });
  ok(d.platform === 'instagram' && d.name === 'Instagram' && d.seconds === 30 && d.voice === 'auto' && d.agentId === 'echo' && d.perWeek === 21 && d.times.join() === '18:00' && /^#[0-9a-f]{6}$/i.test(d.accent) && d.style === 'tips' && !d.autopilot && !d.autoPost, 'unknown values fall back to the safe ones (and it never posts by itself unless asked)');
  const e = cleanChannel({ niche: 'tea' }, c);
  ok(e.id === c.id && e.niche === 'tea' && e.platform === 'tiktok' && e.autoPost === true && e.createdAt === c.createdAt, 'a change keeps the rest of the channel');
  // what the sites show, as numbers (English and Turkish ways of writing them)
  const counts = [['1.2K', 1200], ['1.2K views', 1200], ['1,2 B', 1200], ['15 bin', 15000], ['15 beğeni', 15], ['3,4 Mn', 3_400_000], ['1,234', 1234], ['1.234.567', 1_234_567], ['1.234,5', 1235], [42, 42], ['x', null], [-3, null]];
  const wrong = counts.filter(([v, want]) => countOf(v) !== want);
  ok(!wrong.length, `the numbers sites show (${wrong.map(([v]) => `${v} -> ${countOf(v)}`).join(', ')})`);
  ok(scoreOf({ stats: [{ views: 100, likes: 10, comments: 2, shares: 1 }] }) === 100 + 50 + 24 + 15 && scoreOf({ stats: [] }) === null, "a video's score");
  // a script as the brain wrote it, made into scenes
  ok(cleanScript({ scenes: [{ text: 'only one' }] }) === null, 'one scene is not a video');
  const s = cleanScript({ title: '', scenes: [{ text: 'Hook *here*', say: 'Hi', visual: 'a cup', seconds: 2 }, { onScreen: 'Two', narration: 'Two said', seconds: 6 }, { text: '' }, { say: 'only said' }], caption: 'Cap', hashtags: '#coffee, #brew!! tips' }, { seconds: 30 });
  ok(s.scenes.length === 3 && s.scenes[1].text === 'Two' && s.scenes[1].say === 'Two said' && s.scenes[2].say === 'only said' && s.hashtags.join() === 'coffee,brew,tips' && s.hook === 'Hook *here*' && s.title === 'Hook *here*', `the scenes, whatever the brain called their parts (${JSON.stringify(s)})`);
  ok(s.scenes.every((x) => x.seconds >= 2 && x.seconds <= 10) && s.scenes.reduce((n, x) => n + x.seconds, 0) > 12, 'the scenes stretched toward the length asked for, each 2-10 s');
  const o = overlayHtml({ text: 'Make *cold brew* <at home>', index: 1, count: 4, accent: '#ff0000', handle: '@me' });
  ok(o.includes('<mark style="background:#ff0000">cold brew</mark>') && o.includes('&lt;at home&gt;') && (o.match(/<i class="on">/g) || []).length === 2 && o.includes('background:transparent') && o.includes('@me'), 'the words over a scene: the starred words marked, the rest escaped, the progress bar');
  // ffmpeg's command for a video: the inputs in order, the soft cuts, the voices at their places
  const a = composeArgs({ scenes: [{ seconds: 3, still: '/a.png', overlay: '/a-words.png' }, { seconds: 4, clip: '/b.mp4' }, { seconds: 2.5, still: '/c.png' }], voices: [{ start: 0.15, file: '/v1.wav' }, { start: 2.8, file: '/v2.wav' }], music: '/m.mp3', out: '/o.mp4' });
  const inputs = a.args.filter((x, i) => a.args[i - 1] === '-i');
  ok(inputs.join() === '/a.png,/a-words.png,/b.mp4,/c.png,/v1.wav,/v2.wav,/m.mp3', `the inputs in order (${inputs.join()})`);
  const fc = a.args[a.args.indexOf('-filter_complex') + 1];
  ok(Math.abs(a.seconds - 8.8) < 1e-6 && /xfade=transition=fade:duration=0.35:offset=2.650/.test(fc) && /offset=6.300/.test(fc), `the scenes fade into each other (${a.seconds} s)`);
  ok(/adelay=2800\|2800/.test(fc) && /amix=inputs=3:duration=longest:normalize=0/.test(fc) && /volume=0.14/.test(fc) && /afade=t=out:st=7.300/.test(fc) && /\[1:v\]overlay=0:0/.test(fc) && /tpad=stop_mode=clone/.test(fc) && /zoompan/.test(fc), 'the voices at their places, the music quiet under them, the words over the scene, a short clip held');
  ok(a.args.includes('libx264') && a.args.includes('+faststart') && a.args.includes('1080x1920') === false && fc.includes('s=1080x1920'), 'H.264 for the sites, ready to play while it loads, 1080×1920');
  const quiet = composeArgs({ scenes: [{ seconds: 2, still: '/a.png' }, { seconds: 2, still: '/b.png' }], out: '/o.mp4', h264: 'h264_mf' });
  ok(quiet.args.includes('anullsrc=channel_layout=stereo:sample_rate=44100') && quiet.args.includes('8M') && !quiet.args.includes('-crf'), 'no voice and no music: a silent sound track (the sites want one); a system encoder gets a bit rate');
  // where ffmpeg is looked for, and which build is downloaded
  const win = ffmpegCandidates({ dataDir: 'C:\\hq', env: { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\u' });
  ok(win.some((p) => p.endsWith(path.join('WinGet', 'Links', 'ffmpeg.exe'))) && win.some((p) => p.endsWith(path.join('tools', 'ffmpeg', 'bin', 'ffmpeg.exe'))), "Windows: Agent HQ's own ffmpeg, then winget's");
  ok(ffmpegCandidates({ dataDir: '/hq', env: {}, platform: 'darwin' }).includes('/opt/homebrew/bin/ffmpeg'), "macOS: Homebrew's");
  ok(ffmpegBuild('win32', 'x64').endsWith('win64-gpl.zip') && ffmpegBuild('linux', 'arm64').includes('linuxarm64') && ffmpegBuild('darwin', 'arm64') === '', 'the build for each system');
  ok(h264Of(' V....D libx264   H.264\n V....D h264_nvenc') === 'libx264' && h264Of(' V....D h264_mf  H264 via MediaFoundation') === 'h264_mf' && h264Of(' V....D mpeg4') === '', 'the best H.264 encoder an ffmpeg has');
}

// ---------- the Money engine's job settings ----------
{
  const jobs = cleanEngineJobs({ 'scout-radar': { on: false, brain: 'gemini', schedule: { kind: 'weekly', time: '08:15', day: 9 }, notes: '  only Etsy  ' }, nope: { on: false }, 'nova-product': { brain: 'robot', schedule: { kind: 'hourly', time: '25:00' } } });
  ok(JSON.stringify(jobs) === JSON.stringify({ 'scout-radar': { on: false, brain: 'gemini', schedule: { kind: 'weekly', time: '08:15', day: 6 }, notes: 'only Etsy' } }), `a job's settings cleaned (${JSON.stringify(jobs)})`);
  const s = engineJobSettings(jobs, engineJob('scout-radar'));
  ok(s.on === false && s.brain === 'gemini' && s.custom && s.schedule.time === '08:15' && s.notes === 'only Etsy', 'a job as the user set it');
  const d = engineJobSettings(jobs, engineJob('nova-product'));
  ok(d.on && d.brain === '' && !d.custom && d.schedule === engineJob('nova-product').schedule && d.notes === '', "a job left alone: on, the agent's own brain, its own schedule");
}

// ---------- ffmpeg installed from a pretend host (the Linux and Windows builds) ----------
{
  const FAKE = '#!/bin/sh\ncase "$*" in\n  *-encoders*) echo " V....D libx264  H.264"; echo " A....D aac  AAC" ;;\n  *) echo "ffmpeg version 9.9-test Copyright" ;;\nesac\n';
  const files = {};
  let sums = '';
  const host = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.split('/').pop());
    if (name === 'checksums.sha256') return res.end(sums);
    if (!files[name]) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-length': files[name].length });
    res.end(files[name]);
  });
  const BUILDS = await listen(host);
  const sha = async (buf) => (await import('node:crypto')).createHash('sha256').update(buf).digest('hex');
  // Windows: a zip, of which only ffmpeg.exe and ffprobe.exe come out
  const zipName = 'ffmpeg-master-latest-win64-gpl.zip';
  files[zipName] = Buffer.from(zipSync({ 'ffmpeg-master-latest-win64-gpl/bin/ffmpeg.exe': Buffer.from('FAKE-EXE'), 'ffmpeg-master-latest-win64-gpl/bin/ffprobe.exe': Buffer.from('FAKE-PROBE'), 'ffmpeg-master-latest-win64-gpl/doc/readme.txt': Buffer.from('docs') }));
  sums = `${await sha(files[zipName])}  ${zipName}\n0000  other.zip\n`;
  const winData = path.join(tmp, 'ff-win');
  const lines = [];
  await installFfmpeg({ dataDir: winData, platform: 'win32', arch: 'x64', buildsUrl: BUILDS, managers: false, onLine: (l) => lines.push(l) }).catch(() => null);
  const bin = path.join(winData, 'tools', 'ffmpeg', 'bin');
  ok(fs.existsSync(path.join(bin, 'ffmpeg.exe')) && fs.readFileSync(path.join(bin, 'ffmpeg.exe'), 'utf8') === 'FAKE-EXE' && fs.existsSync(path.join(bin, 'ffprobe.exe')) && !fs.existsSync(path.join(winData, 'tools', 'ffmpeg', zipName)) && lines.some((l) => l.includes(zipName)), 'Windows: the checked zip gives ffmpeg.exe and ffprobe.exe (the zip is removed)');
  // a download that doesn't match its checksum is thrown away
  sums = `${'a'.repeat(64)}  ${zipName}\n`;
  let err = '';
  await installFfmpeg({ dataDir: path.join(tmp, 'ff-bad'), platform: 'win32', arch: 'x64', buildsUrl: BUILDS, managers: false }).catch((e) => (err = e.key));
  ok(err === 'media.badDownload' && !fs.existsSync(path.join(tmp, 'ff-bad', 'tools', 'ffmpeg', zipName)), `a download that doesn't match its checksum is refused (${err})`);
  sums = '';
  err = '';
  await installFfmpeg({ dataDir: path.join(tmp, 'ff-none'), platform: 'win32', arch: 'x64', buildsUrl: BUILDS, managers: false }).catch((e) => (err = e.key));
  ok(err === 'media.noChecksum', `no checksum: nothing is downloaded (${err})`);
  // Linux: a tar.xz (made here with tar, when this is Linux)
  if (process.platform === 'linux' && (await run('tar', ['--version']).catch(() => ({ code: 1 }))).code === 0) {
    const src = path.join(tmp, 'ff-src', 'ffmpeg-master-latest-linux64-gpl');
    fs.mkdirSync(path.join(src, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(src, 'bin', 'ffmpeg'), FAKE, { mode: 0o755 });
    fs.writeFileSync(path.join(src, 'bin', 'ffprobe'), FAKE, { mode: 0o755 });
    fs.writeFileSync(path.join(src, 'LICENSE.txt'), 'GPL');
    const tarName = 'ffmpeg-master-latest-linux64-gpl.tar.xz';
    const made = await run('tar', ['-cJf', path.join(tmp, tarName), '-C', path.dirname(src), path.basename(src)]);
    if (made.code === 0) {
      files[tarName] = fs.readFileSync(path.join(tmp, tarName));
      sums = `${await sha(files[tarName])}  ${tarName}\n`;
      const linData = path.join(tmp, 'ff-linux');
      const found = await installFfmpeg({ dataDir: linData, platform: 'linux', arch: 'x64', buildsUrl: BUILDS, managers: false }).catch((e) => ({ error: `${e.key} ${e.detail || e.message}` }));
      ok(found?.version === '9.9-test' && found.h264 === 'libx264' && found.path === path.join(linData, 'tools', 'ffmpeg', 'bin', 'ffmpeg') && !fs.existsSync(path.join(linData, 'tools', 'ffmpeg', 'LICENSE.txt')), `Linux: the checked tar.xz gives a working ffmpeg (${JSON.stringify(found)})`);
      const again = await findFfmpeg({ dataDir: linData, env: {} });
      ok(again?.version === '9.9-test', 'and it is found again at the next start');
    } else console.log('(the Linux build: skipped, this tar makes no .tar.xz)');
  }
  host.close();
}

// ---------- the studio here: a video made, its post, its numbers, the autopilot ----------
// (a pretend team: the local AI writes the scripts, tasks are only recorded)
function pretendRuntime(write) {
  const tasks = new Map();
  let n = 0;
  return {
    asked: [],
    store: { paused: false, tasks },
    brainFor: () => ({ provider: 'local' }),
    async think({ prompt, system }) {
      this.asked.push({ prompt, system });
      return { text: write(prompt, system, this.asked.length) };
    },
    addTask(opts) {
      const t = { id: `t${++n}`, status: 'queued', result: '', error: '', ...opts };
      tasks.set(t.id, t);
      return t;
    },
    workToday: () => null,
  };
}
const SCRIPT = (title) => JSON.stringify({
  title,
  hook: 'Stop wasting coffee',
  scenes: [
    { text: 'Stop *wasting* coffee', say: 'Stop wasting coffee.', visual: 'a cup of coffee on a wooden table, morning light', seconds: 3 },
    { text: 'Grind it *fresh*', say: 'Grind your beans fresh.', visual: 'a hand grinder with beans', seconds: 3 },
    { text: 'Follow for more', say: 'Follow for more.', visual: 'a smiling barista', seconds: 2 },
  ],
  caption: 'Three tips for better coffee at home.\nFollow for more!',
  hashtags: ['coffee', 'barista'],
});
const ff = await findFfmpeg({ dataDir: tmp, env: process.env });
{
  if (!ff) console.log("(the studio's videos: skipped, this computer has no ffmpeg with H.264)");
  else {
    // a short real clip for Veo to give back
    const clipFile = path.join(tmp, 'veo.mp4');
    await run(ff.path, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30', '-t', '1.5', '-pix_fmt', 'yuv420p', '-c:v', ff.h264, clipFile]);
    const fake = await fakeGemini(undefined, { clip: fs.existsSync(clipFile) ? fs.readFileSync(clipFile) : Buffer.from('x') });
    const runtime = pretendRuntime((prompt, system, n) => (n === 1 ? 'Sure! Here is a great idea for a video.' : SCRIPT(`Better coffee ${n}`)));
    const config = { data: { language: 'en', coachGeminiKey: 'gm-key' } };
    const dataDir = path.join(tmp, 'studio-here');
    const studio = new Studio({ dataDir, config, runtime, coach: { urls: { gemini: fake.url } }, env: { ...process.env, HQ_STUDIO_START: '' } });
    studio.veoPollMs = 20;
    const ch = studio.addChannel({ platform: 'tiktok', name: '@coffee.daily', niche: 'home coffee', hashtags: '#homecafe', voiceName: 'Puck' });
    studio.channel(ch.id).seconds = 6; // (short videos, for the checks)
    const t0 = Date.now();
    const v = studio.make(ch.id, { topic: 'better coffee' });
    await studio.queue;
    const made = studio.video(v.id);
    ok(made.status === 'ready' && made.title === 'Better coffee 2' && made.scenes.length === 3 && made.hashtags.includes('homecafe'), `a video written and made (${made.status} ${made.error || ''} ${made.detail || ''})`);
    ok(made.log.some((l) => /asked again/.test(l.text)) && /You write short vertical videos \(9:16\) for TikTok/.test(runtime.asked[0].system) && /The topic: better coffee/.test(runtime.asked[0].prompt) && /Always include these tags: #homecafe/.test(runtime.asked[0].prompt), 'the brain was told the channel, the topic and the tags, and asked again when the JSON was missing');
    ok(made.made?.visuals === 'gemini' && made.made.voice === 'gemini' && !made.made.veo && made.made.words === false, `pictures and voices by Gemini, no words over them without Chrome (${JSON.stringify(made.made)})`);
    const pics = fake.seen.filter((x) => /image:generateContent$/.test(x.path));
    const voices = fake.seen.filter((x) => /tts:generateContent$/.test(x.path));
    ok(pics.length === 3 && pics.every((x) => x.body.generationConfig.imageConfig.aspectRatio === '9:16' && /no text/.test(x.body.contents[0].parts[0].text)) && voices.length === 3 && voices[0].body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === 'Puck', 'a tall picture for each scene, each line read in the channel\'s voice');
    const file = studio.file(v.id, 'video');
    const info = file ? (await run(ff.path, ['-hide_banner', '-i', file])).err : '';
    const secs = file ? await mediaSeconds(ff.path, file) : 0;
    ok(/Video: h264/.test(info) && /1080x1920/.test(info) && /Audio: aac/.test(info) && Math.abs(secs - made.seconds) < 0.4 && studio.file(v.id, 'cover'), `an MP4 the sites take: H.264 1080×1920 with AAC sound, ${secs.toFixed(1)} s, a cover (${Date.now() - t0} ms)`);
    // a Veo clip to open with, no voice
    studio.updateChannel(ch.id, { visuals: 'veo', voice: 'none' });
    studio.channel(ch.id).seconds = 6;
    const v2 = studio.make(ch.id);
    await studio.queue;
    const m2 = studio.video(v2.id);
    const info2 = m2.status === 'ready' ? (await run(ff.path, ['-hide_banner', '-i', studio.file(v2.id, 'video')])).err : '';
    ok(m2.status === 'ready' && m2.made?.veo && m2.made.voice === 'none' && /Audio: aac/.test(info2) && fake.seen.some((x) => /veo-3.1-fast-generate-preview:predictLongRunning$/.test(x.path)), `a Veo clip opens the video; without a voice it still has a (silent) sound track (${m2.status} ${m2.error || ''} ${m2.detail || ''})`);
    // posting: not approved, it ends without posting, it waits as it was
    const task = studio.post(v.id);
    ok(task.studio?.kind === 'post' && task.studio.files[0] === file && !task.studio.trusted && task.browser && task.agentId === 'echo' && /browser_upload/.test(task.prompt) && task.prompt.includes(file) && task.prompt.includes('#homecafe'), 'posting is a browser task with the file, the caption and the steps (its share click asks: not approved)');
    ok(studio.video(v.id).status === 'posting', 'the video is being posted');
    studio.taskEnded({ ...task, status: 'done', result: "I couldn't find the Post button." });
    const back = studio.video(v.id);
    ok(back.status === 'ready' && back.error === 'studio.notConfirmed' && /Post button/.test(back.detail), `a post that didn't happen: the video waits as it was, not approved (${back.status})`);
    // approved: its share click won't ask; the post's link from the right site only
    studio.approve(v.id);
    const task2 = studio.post(v.id);
    ok(task2.studio.trusted?.join() === 'tiktok.com', 'approved: the share click on TikTok is let through');
    ok(/isn't the one/.test(studio.posted(v.id, 'https://www.tiktok.com/@coffee.daily/video/1', 'someone-else')), 'only its own task says it is posted');
    studio.posted(v.id, 'https://www.tiktok.com/@coffee.daily/video/7', task2.id);
    let p = studio.video(v.id);
    ok(p.status === 'posted' && p.postUrl === 'https://www.tiktok.com/@coffee.daily/video/7' && p.checks.length === 3 && !p.error, 'posted, with its link, its numbers to be read a day, three days and a week later');
    studio.data.videos.push({ ...p, id: 'other1', postUrl: '' });
    studio.posted('other1', 'https://evil.example/x');
    ok(studio.video('other1').postUrl === '', "a link that isn't TikTok's isn't kept");
    studio.remove('other1');
    ok(/Recorded the numbers/.test(studio.stats(v.id, { views: '1,2 B', likes: 30, comments: '4', note: 'They ask for the grinder' })) && studio.video(v.id).stats.at(-1).views === 1200 && /No numbers/.test(studio.stats(v.id, {})), 'its numbers recorded (1,2 B is 1200)');
    // the next script knows what did best, and Brain 1 sees it all
    const req = studio.scriptRequest({ id: 'new' }, studio.channel(ch.id));
    ok(/What did best so far.*"Better coffee 2".*1200 views/.test(req.prompt) && /Recent videos \(don't repeat them\)/.test(req.prompt), 'the next script is written knowing what did best');
    const hq = new HqInfo({ studio });
    const report = (await hq.call('hq_studio')).content;
    ok(hqToolSpecs({ studio }).some((t) => t.name === 'hq_studio') && /TikTok "@coffee.daily"/.test(report) && /Better coffee 2.*posted.*1200 views/.test(report), 'Brain 1 reads the studio (hq_studio)');
    // a stats check is due a day later; the task to read them goes to the channel's agent
    studio.tick(Date.now() + 25 * 3_600_000);
    p = studio.video(v.id);
    const statsTask = runtime.store.tasks.get(p.statsTask);
    ok(statsTask?.studio?.kind === 'stats' && /Read the numbers/.test(statsTask.prompt) && p.checks[0].done && !p.checks[1].done, 'a day later: a task reads its numbers');
    // a deleted posting task: the video waits again
    const t3 = studio.post(v2.id);
    studio.taskGone(t3.id);
    ok(studio.video(v2.id).status === 'ready' && studio.video(v2.id).error === 'studio.postFailed', 'its posting task deleted: the video waits again');
    // what's on disk survives a restart
    const again = new Studio({ dataDir, config, runtime, coach: { urls: { gemini: fake.url } } });
    ok(again.data.videos.length === studio.data.videos.length && again.channel(ch.id)?.name === '@coffee.daily', 'kept on disk');
    fake.close();
  }
}

// ---------- the autopilot (no video made: only what it decides) ----------
{
  const runtime = pretendRuntime(() => SCRIPT('x'));
  const studio = new Studio({ dataDir: path.join(tmp, 'studio-auto'), config: { data: { language: 'en' } }, runtime, coach: {} });
  studio.build = async () => {}; // (what is made isn't the point here)
  const c = studio.addChannel({ platform: 'instagram', name: 'Auto', autopilot: true, perWeek: 3, times: ['18:00'] });
  const at = (day, h, m = 0) => new Date(2026, 5, day, h, m).getTime();
  studio.tick(at(10, 9));
  studio.tick(at(10, 9, 1));
  studio.tick(at(10, 9, 2));
  ok(studio.data.videos.filter((v) => v.channelId === c.id).length === 2, 'the autopilot keeps two videos coming, one at a time');
  // two ready, approved, with their files: posted at the channel's time, not before
  for (const v of studio.data.videos) {
    Object.assign(v, { status: 'approved', files: { video: 'video.mp4' } });
    fs.mkdirSync(studio.videoDir(v.id), { recursive: true });
    fs.writeFileSync(path.join(studio.videoDir(v.id), 'video.mp4'), 'mp4');
  }
  ok(!studio.postDue(studio.channel(c.id), at(10, 17, 59)) && studio.postDue(studio.channel(c.id), at(10, 18, 0)), "it posts when the channel's time has come");
  studio.tick(at(10, 18, 5));
  const posting = studio.data.videos.filter((v) => v.status === 'posting');
  const pt = runtime.store.tasks.get(posting[0]?.postTask);
  ok(posting.length === 1 && pt?.studio?.trusted?.join() === 'instagram.com' && pt.priority === 'high', 'one video posted at its time (approved: its share click is let through)');
  // the post didn't happen: not tried again for a few hours
  pt.status = 'failed';
  pt.error = 'The page said: try again later';
  studio.tick(at(10, 18, 6));
  ok(!studio.data.videos.some((v) => v.status === 'posting'), 'a post that failed: the autopilot waits (no task every minute)');
  // posted today: none more today; three a week: every other day at most
  const first = posting[0];
  Object.assign(studio.video(first.id), { status: 'posted', postedAt: at(10, 18, 6), postFailedAt: 0 });
  const ch = studio.channel(c.id);
  ok(!studio.postDue(ch, at(10, 20)) && !studio.postDue(ch, at(11, 19)) && studio.postDue(ch, at(12, 19)), 'once a day at most, spread over the week');
  studio.updateChannel(c.id, { perWeek: 0 });
  ok(!studio.postDue(studio.channel(c.id), at(12, 19)), 'zero a week: never');
  // at most four made a day per channel
  studio.updateChannel(c.id, { perWeek: 3 });
  const before = studio.data.videos.length;
  for (const v of studio.data.videos) v.status = 'rejected';
  studio.data.made[`${c.id}:${new Date().toLocaleDateString('sv')}`] = 4;
  studio.tick(at(12, 9));
  ok(studio.data.videos.length === before, 'four a day at most');
  // a channel's topic list: the next videos take them in order; its agent adds more (studio_topics)
  const tc = studio.addChannel({ platform: 'tiktok', name: 'Topics', niche: 'home coffee', topics: 'Cold brew in 3 steps\nWhy espresso is sour\nCold brew in 3 steps' });
  ok(tc.topics.join('|') === 'Cold brew in 3 steps|Why espresso is sour', `the list keeps each topic once (${tc.topics.join('|')})`);
  const tv = studio.make(tc.id);
  ok(tv.topic === 'Cold brew in 3 steps' && studio.channel(tc.id).topics.join('|') === 'Why espresso is sour' && tv.log.some((l) => /From the topic list/.test(l.text)), 'a video with no topic takes the next one from the list');
  ok(/Added 1 topic/.test(studio.addTopics(tc.id, ['Grind size explained', 'Why espresso is sour'])) && studio.channel(tc.id).topics.length === 2, 'topics added, none twice');
  const found = studio.findTopics(tc.id);
  ok(found.studio?.kind === 'topics' && found.studio.channelId === tc.id && /home coffee/.test(found.prompt) && found.prompt.includes(`channel_id "${tc.id}"`) && /Grind size explained/.test(found.prompt) && studio.findingTopics(tc.id), "its agent's task to find topics: the niche, what's in the list already, the channel's id");
  let busy = '';
  try {
    studio.findTopics(tc.id);
  } catch (err) {
    busy = err.key;
  }
  ok(busy === 'studio.busy', 'one search for topics at a time');
  const out = await runTool('studio_topics', { channel_id: tc.id, topics: ['Latte art for beginners'] }, { studio, abilities: {} });
  ok(/Added 1 topic/.test(out.content || out) && studio.channel(tc.id).topics.includes('Latte art for beginners'), `the agent adds what it found with studio_topics (${out.content || out})`);
  found.status = 'done';
  // an autopilot channel with few topics: its agent looks for more, once a week
  studio.updateChannel(tc.id, { autopilot: true, perWeek: 0 });
  const ch2 = studio.channel(tc.id);
  ch2.topics = ['only one'];
  ch2.topicsAt = 0;
  studio.data.made = { [`${c.id}:${new Date().toLocaleDateString('sv')}`]: 9, [`${tc.id}:${new Date().toLocaleDateString('sv')}`]: 9 };
  runtime.store.paused = false;
  const tasksBefore = runtime.store.tasks.size;
  studio.tick(Date.now());
  ok(runtime.store.tasks.size === tasksBefore + 1 && [...runtime.store.tasks.values()].at(-1).studio?.kind === 'topics' && studio.channel(tc.id).topicsAt > 0, 'few topics left: the autopilot has its agent look for more');
  studio.tick(Date.now() + 60_000);
  ok(runtime.store.tasks.size === tasksBefore + 1, '…not again the same week');
  // paused Agent HQ: nothing
  runtime.store.paused = true;
  studio.data.made = {};
  const beforePause = studio.data.videos.length;
  studio.tick(at(12, 9));
  ok(studio.data.videos.length === beforePause, 'paused: the autopilot waits too');
}

// ---------- the whole server: a video made with Chrome's words over it, posted on a pretend site, its numbers read ----------
const chrome = findBrowsers({ env: process.env }).find(Boolean);
if (!ff || !chrome) console.log(`(the studio in the whole server: skipped, this computer has no ${!ff ? 'ffmpeg' : 'Chrome, Edge, Brave or Chromium'})`);
else {
  // a pretend video site: an upload page with a hidden file box, a caption and Share
  const got = [];
  const site = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const page = (title, body) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<html><head><title>${title}</title></head><body>${body}</body></html>`);
    };
    if (u.pathname === '/upload') return page('Upload a video', '<h1>Upload</h1><form method="post" action="/share" enctype="multipart/form-data"><input type="file" name="video" accept="video/*" style="display:none"><label>Caption <textarea name="caption"></textarea></label><button type="submit">Share</button></form>');
    if (u.pathname === '/share' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      const caption = (raw.toString('latin1').match(/name="caption"\r\n\r\n([\s\S]*?)\r\n--/) || [])[1] || '';
      got.push({ size: raw.length, mp4: raw.includes(Buffer.from('ftypisom')) || raw.includes(Buffer.from('ftyp')), caption: Buffer.from(caption, 'latin1').toString('utf8') });
      return page('Shared', `<p>Your reel was shared.</p><p>Its link: http://127.0.0.1:${site.address().port}/p/p${got.length}</p>`);
    }
    if (u.pathname.startsWith('/p/')) return page('Your post', '<h1>Cold brew</h1><p>Views 1,2 B</p><p>Likes 30</p><p>Comments 4</p>');
    res.writeHead(404);
    res.end('no');
  });
  const SITE = await listen(site);
  // the local AI: writes the script, posts in the browser, reads the numbers
  const ollama = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const q = body ? JSON.parse(body) : {};
    const send = (o, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (req.url === '/api/version') return send({ version: '0.30.0' });
    if (req.url === '/api/tags') return send({ models: [{ name: 'tester:8b', size: 1 }] });
    if (req.url === '/api/ps') return send({ models: [] });
    if (req.url === '/api/show') return send({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
    if (req.url === '/api/generate') return send({ model: q.model, response: '', done: true });
    if (req.url !== '/api/chat') return send({ error: 'unknown' }, 404);
    const msgs = q.messages || [];
    const system = msgs.find((m) => m.role === 'system')?.content || '';
    const user = msgs.find((m) => m.role === 'user')?.content || '';
    const tools = msgs.filter((m) => m.role === 'tool');
    const last = tools.at(-1)?.content || '';
    const n = tools.length;
    const call = (name, args) => ({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 10, eval_duration: 2e8, total_duration: 3e8 });
    const say = (text) => ({ message: { role: 'assistant', content: text }, done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 10, eval_duration: 2e8, total_duration: 3e8 });
    const ref = (re) => Number((last.match(re) || [])[1]);
    let out;
    const post = user.match(/Post the studio's video (\w+)/);
    const nums = user.match(/Read the numbers of the studio's video (\w+)/);
    if (/You write short vertical videos/.test(system)) out = say(SCRIPT('Cold brew in 3 steps'));
    else if (/RESCUE-ME/.test(user)) out = say('');
    else if (post) {
      if (n === 0) out = call('browser_open', { url: user.match(/Open (\S+) with browser_open/)[1] });
      else if (n === 1) out = call('browser_upload', { file: user.match(/The file: (.+)/)[1].trim() });
      else if (/did not allow/.test(last)) out = say("# Not posted\nYou didn't allow the upload, so I stopped.");
      else if (n === 2) out = call('browser_type', { ref: ref(/\[(\d+)\] textbox "Caption"/), text: user.split('"""')[1].trim() });
      else if (n === 3) out = call('browser_click', { ref: ref(/\[(\d+)\] button "Share"/) });
      else if (n === 4) out = call('studio_posted', { video_id: post[1], url: (last.match(/https?:\/\/127\.0\.0\.1:\d+\/p\/\w+/) || [''])[0] });
      else out = say('# Posted\nThe video is on the site.');
    } else if (nums) {
      if (n === 0) out = call('browser_open', { url: user.match(/Open (\S+) with browser_open/)[1] });
      else if (n === 1) out = call('studio_stats', { video_id: nums[1], views: (last.match(/Views ([\d.,]+ ?\w*)/) || [])[1] || '', likes: 30, comments: 4, note: 'They ask for the grinder' });
      else out = say('# Numbers\nRecorded.');
    } else out = say('# Radar\nNothing new today.');
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.end(`${JSON.stringify(out)}\n`);
  });
  const OLLAMA = await listen(ollama);
  const gemini = await fakeGemini();
  const data = path.join(tmp, 'server');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
    localUrl: OLLAMA, defaultModel: 'tester:8b', theme: 'classic', language: 'en', autoSetup: false, autoSetupAt: 1, localAutoStart: false, localPreload: false,
    own: { on: false }, training: { on: false, perDay: 1 }, improve: { speed: false, reviews: false, playbooks: false, exams: false, tune: false },
    browser: { visible: false, allowLocal: true, policy: 'ask' }, coachGeminiKey: 'gm-key',
  }));
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, HQ_OWN: 'off', AGENTHQ_NO_AUTOSETUP: '1', HQ_CHROME_BIN: chrome.path, HQ_CHROME_FLAGS: FLAGS, HQ_CLAUDE_URL: 'http://127.0.0.1:9', HQ_GEMINI_URL: gemini.url, HQ_STUDIO_START: `${SITE}/upload` }, stdio: 'ignore' });
  const HQ = `http://127.0.0.1:${port}`;
  const api = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(`${HQ}${p}`, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null;
    try {
      json = JSON.parse(buf.toString());
    } catch {
      // (not JSON)
    }
    return { status: r.status, json, buf, headers: r.headers };
  };
  const video = async (id) => (await api('/api/studio')).json?.videos?.find((v) => v.id === id);
  const taskDone = async (id, ms = 60_000) => {
    let t = null;
    await until(async () => {
      t = (await api(`/api/tasks/${id}`)).json;
      return t && (['done', 'failed', 'cancelled'].includes(t.status) || t.question);
    }, ms, 300);
    return t;
  };
  try {
    ok(await until(() => fetch(`${HQ}/healthz`).then((r) => r.ok, () => false), 30_000, 250), 'Agent HQ started');
    let r = await api('/api/studio');
    ok(r.json?.ffmpeg?.found && r.json.browser && r.json.voice?.gemini && r.json.media?.image === 'gemini-2.5-flash-image', `the studio sees ffmpeg, Chrome and Gemini (${JSON.stringify({ ffmpeg: r.json?.ffmpeg, media: r.json?.media })})`);
    r = await api('/api/studio/channels', { method: 'POST', body: { platform: 'tiktok', name: '@coffee.daily', niche: 'home coffee', agentId: 'echo', hashtags: '#homecafe' } });
    const ch = r.json;
    ok(r.status === 201 && ch?.id && ch.platform === 'tiktok', 'a channel added');
    r = await api(`/api/studio/channels/${ch.id}/make`, { method: 'POST', body: { topic: 'cold brew' } });
    const vid = r.json?.id;
    ok(r.status === 202 && vid, 'a video asked for');
    let v = null;
    await until(async () => {
      v = await video(vid);
      return v && !['writing', 'making'].includes(v.status);
    }, 120_000, 500);
    ok(v?.status === 'ready' && v.title === 'Cold brew in 3 steps' && v.made?.words && v.made.visuals === 'gemini' && v.made.voice === 'gemini', `made, with Chrome's words over each scene (${v?.status} ${v?.error || ''} ${v?.detail || ''} ${JSON.stringify(v?.made)})`);
    r = await api(`/api/studio/videos/${vid}/video`, { headers: { Range: 'bytes=0-99' } });
    ok(r.status === 206 && r.buf.length === 100 && /^bytes 0-99\/\d+$/.test(r.headers.get('content-range') || '') && r.headers.get('content-type') === 'video/mp4', `the player gets the video in parts (${r.status} ${r.headers.get('content-range')})`);
    r = await api(`/api/studio/videos/${vid}/cover`);
    ok(r.status === 200 && r.headers.get('content-type') === 'image/jpeg' && r.buf[0] === 0xff && r.buf[1] === 0xd8, 'and its cover');
    // posted without the user's approval: the upload asks first; a no, and the video waits as it was
    r = await api(`/api/studio/videos/${vid}/post`, { method: 'POST', body: {} });
    let t = await taskDone(r.json?.taskId);
    ok(t?.question && /video\.mp4/.test(t.question.text) && t.question.options.length === 2, `not approved: the upload asks first (${t?.question?.text || t?.status})`);
    if (t?.question) {
      await api(`/api/tasks/${t.id}/answer`, { method: 'POST', body: { answer: t.question.options[1] } });
      t = await taskDone(t.id);
    }
    await until(async () => (await video(vid))?.status !== 'posting', 10_000);
    v = await video(vid);
    ok(t?.status === 'done' && v?.status === 'ready' && v.error === 'studio.notConfirmed' && !got.length, `a no: nothing reached the site, the video waits, not approved (${v?.status} ${v?.error})`);
    // approved: posted without asking again (the upload and the share click on that site only)
    r = await api(`/api/studio/videos/${vid}/approve`, { method: 'POST', body: {} });
    ok(r.json?.status === 'approved', 'approved');
    r = await api(`/api/studio/videos/${vid}/post`, { method: 'POST', body: {} });
    t = await taskDone(r.json?.taskId);
    ok(t?.status === 'done' && !t.question, `approved: posted without asking (${t?.status} ${t?.question?.text || ''} ${t?.error || ''})`);
    v = await video(vid);
    const full = (await api(`/api/tasks/${t?.id}`)).json;
    const allowed = (full?.log || []).filter((e) => /Allowed without asking/.test(e.text));
    ok(v?.status === 'posted' && v.postUrl === `${SITE}/p/p1` && allowed.length === 2, `posted with its link; its upload and share click let through (${v?.status} ${v?.postUrl} ${allowed.length})`);
    const caption = `${v?.caption}\n\n${(v?.hashtags || []).map((x) => `#${x}`).join(' ')}`;
    ok(got.length === 1 && got[0].mp4 && got[0].size > 20_000 && got[0].caption.replace(/\s+/g, ' ').trim() === caption.replace(/\s+/g, ' ').trim(), `the site got the MP4 and the caption (${JSON.stringify({ ...got[0], caption: got[0]?.caption.slice(0, 60) })})`);
    // its numbers, read by an agent on the post's page
    r = await api(`/api/studio/videos/${vid}/stats`, { method: 'POST', body: {} });
    t = await taskDone(r.json?.taskId);
    v = await video(vid);
    ok(t?.status === 'done' && v?.stats?.at(-1)?.views === 1200 && v.stats.at(-1).likes === 30 && v.score > 1200, `its numbers read and recorded (${JSON.stringify(v?.stats)})`);
    // the local AI can't (an empty answer): Gemini takes the task over, once
    r = await api('/api/settings', { method: 'PUT', body: { rescue: 'gemini' } });
    ok(r.status === 200 && (await api('/api/state')).json.rescue === 'gemini', 'rescue by Gemini is on');
    r = await api('/api/agents/byte/tasks', { method: 'POST', body: { prompt: 'RESCUE-ME: say ok' } });
    let rescued = null;
    await until(async () => {
      rescued = (await api(`/api/tasks/${r.json.id}`)).json;
      return rescued && ['done', 'failed'].includes(rescued.status);
    }, 60_000, 300);
    ok(rescued?.status === 'done' && rescued.perf?.gemini && rescued.result === 'ok' && (rescued.log || []).some((e) => /couldn't do it \(err\.empty\), so Gemini takes it over now/.test(e.text)) && rescued.rescues === 1 && !rescued.brain, `a task the local AI couldn't do: Gemini did it, this once (${rescued?.status} ${rescued?.error || ''} ${(rescued?.log || []).map((e) => e.text).slice(-3).join(' | ')})`);
    await api('/api/settings', { method: 'PUT', body: { rescue: 'off' } });
    r = await api('/api/agents/byte/tasks', { method: 'POST', body: { prompt: 'RESCUE-ME again' } });
    await until(async () => ['done', 'failed'].includes((await api(`/api/tasks/${r.json.id}`)).json?.status), 60_000, 300);
    ok((await api(`/api/tasks/${r.json.id}`)).json.status === 'failed', 'rescue off: it fails as before');
    // the Money engine's job settings: notes in the job's task, a job switched off never starts, one switched off later stops
    r = await api('/api/settings', { method: 'PUT', body: { engineJobs: { 'scout-radar': { notes: 'Only Etsy shops', brain: 'local' }, 'nova-product': { on: false } } } });
    ok(r.status === 200, 'job settings saved');
    r = await api('/api/engine/start', { method: 'POST', body: { agents: ['scout', 'nova'] } });
    const tasks = (await api('/api/state')).json.tasks.filter((x) => x.engine);
    const radar = tasks.find((x) => x.engine === 'scout-radar');
    ok(r.json?.created === 1 && radar && /The user's notes for this job: Only Etsy shops/.test(radar.prompt) && !tasks.some((x) => x.engine === 'nova-product'), `the engine starts the jobs that are on, with the user's notes (${r.json?.created})`);
    await api('/api/settings', { method: 'PUT', body: { engineJobs: { 'scout-radar': { on: false } } } });
    ok(await until(async () => (await api(`/api/tasks/${radar?.id}`)).json?.status === 'cancelled', 10_000), 'a job switched off stops');
  } catch (err) {
    failures++;
    console.error(`FAILED: the studio in the whole server: ${err.stack || err.message}`);
  } finally {
    await api('/api/browser/stop', { method: 'POST', body: {} }).catch(() => {});
    server.kill();
    ollama.close();
    site.close();
    gemini.close();
  }
}

// ---------- 🤖 the autonomous team (autonomy.js): its rules, its loop, its learning ----------
{
  const { Autonomy, PERM_DEFAULTS, answersText, cleanPerms, lessonsFrom, parseQuestions, verdict } = await import('../server/autonomy.js');
  const { Memory } = await import('../server/memory.js');
  // the permissions, safe by default and cleaned
  const p0 = cleanPerms({});
  ok(p0.brain === 'claude' && p0.browser === 'read' && !p0.post && !p0.message && !p0.spend && !p0.terminal && p0.ventures === 3 && p0.hours === 'always', 'autonomy: safe permissions by default');
  const p1 = cleanPerms({ brain: 'gemini', ventures: 99, browser: 'nope', spendLimit: -5, agents: ['nova', 'nobody', 'nova'] });
  ok(p1.brain === 'gemini' && p1.ventures === 6 && p1.browser === 'read' && p1.spendLimit === 0 && p1.agents.join() === 'nova', `autonomy: the permissions cleaned (${JSON.stringify(p1)})`);
  // what each action needs
  const all = { ...PERM_DEFAULTS, browser: 'act', post: true, message: true, api: true, terminal: true, spend: true, spendLimit: 50 };
  const none = { ...PERM_DEFAULTS };
  const v = (perms, info) => {
    const r = verdict(perms, info);
    return r.ok ? 'ok' : `no:${r.perm}`;
  };
  const share = { action: 'click', label: 'Share', url: 'https://www.instagram.com/' };
  ok(v(none, { action: 'command', command: 'ls' }) === 'no:terminal' && v(all, { action: 'command', command: 'ls' }) === 'ok' && v(all, { action: 'command', command: 'rm -rf /' }) === 'no:', 'autonomy: commands need the terminal permission, risky ones never run');
  ok(v(none, { action: 'api', method: 'POST' }) === 'no:api' && v(all, { action: 'api', method: 'POST' }) === 'ok' && v(all, { action: 'api', method: 'DELETE' }) === 'no:', 'autonomy: changes through API keys need their permission, deletes never');
  ok(v(none, share) === 'no:browser' && v({ ...none, browser: 'act' }, share) === 'no:post' && v(all, share) === 'ok', 'autonomy: posting needs Chrome to act and the post permission');
  ok(v({ ...all, message: false }, { action: 'click', label: 'Send', url: 'https://mail.google.com/mail/u/0/' }) === 'no:message' && v({ ...all, message: false }, { action: 'enter', url: 'https://www.instagram.com/direct/t/1' }) === 'no:message', 'autonomy: writing to people needs the message permission');
  ok(v({ ...all, spendLimit: 0 }, { action: 'click', label: 'Buy now', url: 'https://shop.example/' }) === 'no:spend' && v(all, { action: 'click', label: 'Buy now', url: 'https://shop.example/' }) === 'ok' && v(all, { action: 'click', label: 'Delete post', url: 'https://x.com/' }) === 'no:', 'autonomy: buying needs a monthly limit, deleting never');
  ok(v({ ...all, post: false }, { action: 'upload', label: 'v.mp4', url: 'https://www.tiktok.com/upload' }) === 'no:post' && v(all, { action: 'something' }) === 'no:', 'autonomy: an upload is a post; an unknown action never');
  ok(['click', 'type', 'enter', 'upload'].every((action) => v(all, { action, label: 'Continue', url: 'https://app.revolut.com/transfers' }) === 'no:'), 'autonomy: a bank is only read, whatever is allowed');
  // the answers, the follow-ups, the lessons
  ok(lessonsFrom('Done.\n\n## Lessons\n- Etsy buyers want printables\n- **Short** titles sell\n\n## Next\n- not this').join('|') === 'Etsy buyers want printables|Short titles sell', 'autonomy: the lessons at the end of an answer');
  ok(lessonsFrom('## Dersler\n1. Kısa başlıklar satar').join() === 'Kısa başlıklar satar' && !lessonsFrom('no lessons here').length, 'autonomy: lessons in Turkish too, none when there are none');
  ok(parseQuestions('Sure: {"questions": ["Do you have an Etsy shop?", "How much can you spend?"]}').length === 2 && parseQuestions('1. Do you have a PayPal account?\n2. Can you ship abroad?\nThanks').length === 2, 'autonomy: the follow-up questions, as JSON or as lines');
  ok(/Income goal: 1000 USD a month/.test(answersText({ goal: '1000 USD a month' })) && /Risk they accept: bold, experimental/.test(answersText({ risk: 'bold' })), 'autonomy: the answers as the AI reads them');

  // the loop with a pretend team
  const tasks = new Map();
  let n = 0;
  const runtime = {
    store: { tasks, paused: false },
    hoursOpen: true,
    problem: '',
    cloudProblem() {
      return this.problem;
    },
    async cloudThink({ system }) {
      return { text: /follow-up questions/.test(system) ? '{"questions": ["Do you have an Etsy shop?", "Can you take payments by PayPal?"]}' : '# The owner\nA designer in Türkiye.' };
    },
    cloudView: () => ({ perDay: 300, left: 300, keySet: true, problem: '' }),
    addTask(opts) {
      const t = { id: `t${++n}`, status: 'queued', runs: 0, result: '', ...opts };
      tasks.set(t.id, t);
      return t;
    },
    cancelTask(id) {
      const t = tasks.get(id);
      if (t) t.status = 'cancelled';
    },
    nameOf: (id) => id,
    languageName: () => 'English',
  };
  const memory = new Memory(path.join(tmp, 'auto-memory'));
  const dataDir = path.join(tmp, 'auto');
  const auto = new Autonomy({ dataDir, config: { data: {} }, runtime, memory });
  const fails = (fn) => {
    try {
      fn();
      return '';
    } catch (e) {
      return e.key;
    }
  };
  const going = () => [...tasks.values()].filter((t) => t.status === 'queued' || t.status === 'running');
  ok(fails(() => auto.start()) === 'auto.err.noBrief', 'autonomy: it never starts without the owner brief');
  auto.setAnswers({ who: 'A designer', market: 'Türkiye, TRY', goal: '20,000 TRY a month', risk: 'balanced', time: 'few', accounts: ['etsy', 'nope'] });
  ok(!auto.missing().length && auto.data.brief.answers.accounts.join() === 'etsy', 'autonomy: the answers kept (only known options)');
  await auto.followups();
  ok(auto.data.brief.followups.length === 2 && auto.data.brief.followups[0].q === 'Do you have an Etsy shop?', 'autonomy: the AI asks its follow-ups');
  await auto.finishBrief(['Yes, a small one', '']);
  ok(auto.data.brief.ready && /designer/.test(auto.data.brief.summary) && auto.data.brief.followups[0].a === 'Yes, a small one', 'autonomy: the brief written');
  runtime.problem = 'claude.noKey';
  ok(fails(() => auto.start()) === 'auto.why.noKey', 'autonomy: no key, no start');
  runtime.problem = '';
  auto.setPerms({ agents: ['scout', 'nova', 'sage', 'pixel'], ventures: 2 });
  auto.start();
  const ideas = going().find((t) => t.autonomy.kind === 'ideas');
  ok(ideas?.agentId === 'scout' && ideas.brain === 'claude' && going().length === 1, `autonomy: it starts with ideas (${JSON.stringify(going().map((t) => t.autonomy.kind))})`);
  ok(/Proposed "Printable planners"/.test(auto.propose('scout', { title: 'Printable planners', idea: 'On Etsy', money: '5 USD each', score: 8, owner: 'nova' }, ideas)), 'autonomy: an idea proposed');
  auto.propose('scout', { title: 'Logo packs', idea: 'Fiverr gigs', money: '30 USD a gig', score: 6, owner: 'pixel' }, ideas);
  auto.propose('scout', { title: 'Low idea', idea: 'x', money: 'y', score: 2 }, ideas);
  ok(/already has/.test(auto.propose('scout', { title: 'printable PLANNERS', idea: 'x', money: 'y', score: 9 })), 'autonomy: the same idea twice is refused');
  Object.assign(ideas, { status: 'done', runs: 1, result: 'Proposed three.\n\n## Lessons\n- Printables need no stock' });
  auto.taskEnded(ideas);
  ok(memory.lessons('scout')[0] === 'Printables need no stock' && auto.data.lessons.length === 1, "autonomy: the lessons go into the agent's memory and the team's");
  auto.tick(Date.now(), { force: true });
  const ventures = auto.data.ventures;
  ok(ventures.length === 2 && ventures[0].title === 'Printable planners' && ventures[0].owner === 'nova' && ventures[1].owner === 'pixel', `autonomy: the best ideas become ventures with their owners (${ventures.map((x) => x.title)})`);
  const plans = going().filter((t) => t.autonomy.kind === 'plan');
  ok(plans.length === 2 && plans.every((t) => t.agentId === auto.venture(t.autonomy.ventureId).owner) && !going().some((t) => ['sage', 'scout'].includes(t.agentId)), 'autonomy: the owners plan first, the helpers wait for the plan');
  const plan = plans.find((t) => t.agentId === 'nova');
  const pv = auto.venture(plan.autonomy.ventureId);
  ok(/Queued for sage/.test(auto.step('nova', { venture_id: pv.id, task: 'Write 5 listings', agent: 'sage' }, plan)), 'autonomy: a step queued for a teammate');
  auto.step('nova', { venture_id: pv.id, task: 'Make the covers' }, plan);
  ok(/already has 3 steps/.test(auto.step('nova', { venture_id: pv.id, task: 'One too many' }, plan)), 'autonomy: a venture has at most three steps going');
  auto.update('nova', { venture_id: pv.id, note: 'First sale', income: '12.5', metric: '40 views, 1 sale', lesson: 'Bundles sell better' }, plan);
  ok(pv.income === 12.5 && pv.metrics[0].text === '40 views, 1 sale' && memory.lessons('nova')[0] === 'Bundles sell better', 'autonomy: real numbers and a lesson recorded');
  ok(/doesn't wait/.test(auto.ask('nova', 'Can I use your shop name?', plan)) && auto.data.questions.length === 1, 'autonomy: a question for the owner, and nobody waits');
  auto.answer(auto.data.questions[0].id, 'Yes');
  ok(/The owner answered "Can I use your shop name\?": Yes/.test(memory.read('nova')), "autonomy: the owner's answer reaches the agent's memory");
  ok(auto.verdict('nova', plan, { action: 'click', label: 'Publish', url: 'https://www.etsy.com/your/shops/me/listing-editor' }, 'Click "Publish" on etsy.com?') === false && auto.data.requests[0]?.perm === 'browser', 'autonomy: Chrome only reads: the click refused, a request made');
  auto.settleRequest(auto.data.requests[0].id, true);
  ok(auto.data.perms.browser === 'act' && !auto.data.requests.length, 'autonomy: allowing the request lets Chrome act');
  ok(auto.verdict('nova', plan, { action: 'click', label: 'Publish', url: 'https://www.etsy.com/x' }, 'q') === false && auto.data.requests[0]?.perm === 'post', 'autonomy: posting still needs its own permission');
  ok(fails(() => auto.settleRequest(auto.data.requests[0].id, false)) === '' && !auto.data.requests.length && !auto.data.perms.post, 'autonomy: a request dismissed');
  ok(fails(() => auto.settleRequest('nope', true)) === 'auto.err.noRequest', 'autonomy: an unknown request');
  // the plan done: the helpers join; three failed steps in a row pause a venture
  Object.assign(plan, { status: 'done', runs: 1, result: 'Plan made.' });
  auto.taskEnded(plan);
  auto.tick(Date.now(), { force: true });
  ok(pv.planned && going().some((t) => t.agentId === 'scout' && t.autonomy.ventureId === pv.id), 'autonomy: once planned, a free teammate helps');
  const p = auto.promptFor({ ...plan, autonomy: { kind: 'step', ventureId: pv.id, by: 'nova' }, prompt: 'Write 5 listings' });
  ok(/## Autonomous work/.test(p) && /A designer in Türkiye/.test(p) && /Post and publish on their accounts .*: no/.test(p) && /Bundles sell better/.test(p) && /\(nova asked you to do this\.\)/.test(p) && /## Lessons/.test(p), 'autonomy: a task reads the goal, the brief, the permissions, the lessons and its job');
  for (const t of going().filter((x) => x.autonomy.ventureId === pv.id)) {
    Object.assign(t, { status: 'failed', runs: 1, error: 'err.x' });
    auto.taskEnded(t);
  }
  ok(pv.status === 'paused' && pv.fails === 3, `autonomy: three failed steps in a row pause the venture (${pv.status}, ${pv.fails})`);
  ok(auto.blocked() === 'auto.why.failing' && auto.data.failStreak === 3 && auto.data.events.some((e) => /3 tasks failed in a row/.test(e.text)), 'autonomy: failures in a row make the team wait, not loop');
  auto.ventureAction(pv.id, 'resume');
  ok(pv.status === 'active' && !pv.fails, 'autonomy: the owner resumes it');
  ok(fails(() => auto.ventureAction(pv.id, 'resume')) === 'auto.err.badAction', 'autonomy: only what makes sense');
  auto.tick(Date.now(), { force: true });
  const waiting = going().filter((t) => t.status === 'queued').length;
  ok(waiting > 0 && auto.stop() === waiting && !going().length, 'autonomy: stopping cancels the waiting work');
  auto.start();
  ok(!auto.data.failStreak && !auto.blocked(), 'autonomy: starting again tries again at once');
  auto.stop();
  auto.setPerms({ agents: ['scout', 'sage', 'pixel'] });
  auto.start();
  ok(pv.owner === 'sage', `autonomy: a venture whose owner left the team gets a new one (${pv.owner})`);
  auto.stop();
  const again = new Autonomy({ dataDir, config: { data: {} }, runtime, memory });
  ok(!again.data.on && again.data.ventures.length === 2 && again.data.brief.ready && again.data.perms.browser === 'act' && again.data.stats.done === 2, `autonomy: everything kept on disk (${JSON.stringify(again.data.stats)})`);
}

// ---------- the autonomous team in the whole server, on a pretend Gemini, with no local AI ----------
{
  const seenTools = {};
  const gemini = await fakeGemini((body) => {
    const system = (body.systemInstruction?.parts || []).map((x) => x.text).join('');
    const user = (body.contents[0]?.parts || []).map((x) => x.text || '').join('');
    const done = body.contents.flatMap((c) => c.parts).filter((x) => x.functionResponse).length;
    if (/follow-up questions/.test(system)) return { text: '{"questions": ["Do you have an Etsy shop?", "Can you take payments by PayPal?"]}' };
    if (/Write the owner's brief/.test(system)) return { text: '# The owner\nA designer in Türkiye who sells printables.' };
    if (/Your job now: new ideas/.test(user)) {
      seenTools.ideas ||= (body.tools?.[0]?.functionDeclarations || []).map((d) => d.name);
      seenTools.prompt ||= user;
      return done ? { text: 'Proposed two.\n\n## Lessons\n- People pay for printables' } : { calls: [{ name: 'propose_venture', args: { title: 'Printable planners', idea: 'Etsy printables', money: '5 USD each', score: 8, owner: 'nova' } }, { name: 'propose_venture', args: { title: 'Logo packs', idea: 'Fiverr gigs', money: '30 USD a gig', score: 5, owner: 'sage' } }] };
    }
    const start = user.match(/Your job now: start "[^"]+" \[(\w+)\]/);
    if (start) {
      if (!done) return { calls: [{ name: 'venture_step', args: { venture_id: start[1], task: 'Write 5 listings', agent: 'sage' } }, { name: 'venture_update', args: { venture_id: start[1], note: 'First sale', income: 12, metric: '40 views, 1 sale' } }, { name: 'note_for_owner', args: { question: 'Can I use your shop name?' } }, { name: 'run_command', args: { command: 'echo hi', why: 'a test' } }] };
      return { text: '# Plan\nMade.\n\n## Lessons\n- Bundles sell better' };
    }
    return { text: 'Done.\n\n## Lessons\n- Short titles sell' };
  });
  const data = path.join(tmp, 'auto-server');
  fs.mkdirSync(data, { recursive: true });
  // (no local AI at all: the agents work on Gemini only)
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
    localUrl: 'http://127.0.0.1:9', defaultModel: '', theme: 'classic', language: 'en', autoSetup: false, autoSetupAt: 1, localAutoStart: false, localPreload: false,
    own: { on: false }, training: { on: false, perDay: 1 }, improve: { speed: false, reviews: false, playbooks: false, exams: false, tune: false },
    coachGeminiKey: 'gm-key',
  }));
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, HQ_OWN: 'off', AGENTHQ_NO_AUTOSETUP: '1', HQ_CLAUDE_URL: 'http://127.0.0.1:9', HQ_GEMINI_URL: gemini.url }, stdio: ['ignore', 'ignore', 'inherit'] });
  const HQ = `http://127.0.0.1:${port}`;
  const api = async (p, { method = 'GET', body } = {}) => {
    const r = await fetch(`${HQ}${p}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null;
    try {
      json = await r.json();
    } catch {
      // (not JSON)
    }
    return { status: r.status, json };
  };
  const view = async () => (await api('/api/autonomy')).json;
  try {
    ok(await until(async () => (await api('/api/autonomy').catch(() => ({}))).status === 200, 20_000), 'autonomy: the server answers');
    let r = await view();
    ok(r.status.state === 'off' && r.missing.join() === 'who,market,goal,risk,time' && r.questions.length === 21 && r.here === true, `autonomy: off, with its questions (${r.missing})`);
    r = await api('/api/autonomy/start', { method: 'POST', body: {} });
    ok(r.status === 400 && r.json.error === 'auto.err.noBrief', 'autonomy: no start without the brief');
    r = await api('/api/autonomy/followups', { method: 'POST', body: { answers: { who: 'A designer', market: 'Türkiye, TRY', goal: '20,000 TRY a month', risk: 'balanced', time: 'few' } } });
    ok(r.status === 200 && r.json.brief.followups.length === 2, `autonomy: Gemini's follow-up questions (${r.status} ${JSON.stringify(r.json)?.slice(0, 200)})`);
    r = await api('/api/autonomy/brief', { method: 'POST', body: { followups: ['Yes', 'Yes, PayPal'] } });
    ok(r.status === 200 && r.json.brief.ready && /printables/.test(r.json.brief.summary), 'autonomy: Gemini writes the brief');
    r = await api('/api/autonomy/settings', { method: 'PUT', body: { perms: { brain: 'gemini', agents: ['scout', 'nova', 'sage'], ventures: 1, browser: 'off' }, perDay: 200 } });
    ok(r.status === 200 && r.json.perms.brain === 'gemini' && r.json.perms.ventures === 1 && r.json.cloud.perDay === 200, 'autonomy: the permissions and the day\'s steps saved');
    r = await api('/api/autonomy/start', { method: 'POST', body: {} });
    ok(r.status === 200 && r.json.on, `autonomy: started (${r.status} ${r.json?.error || ''})`);
    // the ideas, a venture, its plan with a step, numbers, a question and a command it may not run
    ok(await until(async () => (await view()).ventures.some((x) => x.planned), 60_000, 300), 'autonomy: an idea became a venture and its owner planned it, on Gemini without a local AI');
    r = await view();
    const pv = r.ventures[0];
    ok(pv?.title === 'Printable planners' && pv.owner === 'nova' && pv.income === 12 && pv.metrics[0]?.text === '40 views, 1 sale', `autonomy: the venture's numbers (${JSON.stringify(pv)?.slice(0, 300)})`);
    ok(r.ownerQuestions[0]?.text === 'Can I use your shop name?' && r.requests.some((x) => x.perm === 'terminal' && /echo hi/.test(x.text)), `autonomy: a question for the owner, and the command shown as a request (${JSON.stringify(r.requests)})`);
    ok(seenTools.ideas?.includes('propose_venture') && seenTools.ideas.includes('venture_update') && !seenTools.ideas.some((x) => x.startsWith('browser_')) && /## Autonomous work/.test(seenTools.prompt) && /sells printables/.test(seenTools.prompt), `autonomy: the task's tools and prompt (${seenTools.ideas?.length})`);
    ok(/Bundles sell better/.test(fs.readFileSync(path.join(data, 'memory', 'nova.md'), 'utf8')) && /People pay for printables/.test(fs.readFileSync(path.join(data, 'memory', 'scout.md'), 'utf8')), "autonomy: the lessons in the agents' memories");
    const state = (await api('/api/state')).json;
    const planTask = state.tasks.find((x) => x.autonomy?.kind === 'plan');
    const full = (await api(`/api/tasks/${planTask?.id}`)).json;
    ok(full?.log?.some((l) => /Not allowed by your autonomy permissions/.test(l.text)) && !full.unread, 'autonomy: the command refused by the permissions, nobody asked; no unread flag');
    // the owner allows it; then stops the work
    const req = r.requests.find((x) => x.perm === 'terminal');
    r = await api(`/api/autonomy/requests/${req.id}`, { method: 'POST', body: { allow: true } });
    ok(r.status === 200 && r.json.perms.terminal === true && !r.json.requests.some((x) => x.perm === 'terminal'), 'autonomy: the request allowed');
    r = await api(`/api/autonomy/questions/${(await view()).ownerQuestions[0].id}`, { method: 'POST', body: { answer: 'Yes' } });
    ok(r.status === 200 && r.json.ownerQuestions[0].answer === 'Yes', 'autonomy: the owner answers');
    r = await api('/api/autonomy/stop', { method: 'POST', body: {} });
    const left = (await api('/api/state')).json.tasks.filter((x) => x.autonomy && x.status === 'queued');
    ok(r.status === 200 && !r.json.on && !left.length, `autonomy: stopped, nothing waits (${left.length})`);
  } catch (err) {
    failures++;
    console.error(`FAILED: the autonomous team in the whole server: ${err.stack || err.message}`);
  } finally {
    server.kill();
    gemini.close();
  }
}

if (failures) {
  console.error(`${failures} studio check(s) failed`);
  process.exit(1);
}
console.log('OK: Gemini (its tools, the day\'s limit, a model that doesn\'t think, a wrong key; pictures, a voice, a Veo clip); the studio (channels, scripts, ffmpeg found and installed, videos made, posting, numbers, the autopilot); the engine\'s job settings; the autonomous team (its permissions, questions, brief, ventures, steps, requests, lessons and memory, on Gemini without a local AI)');
process.exit(0);
