// Gemini (Google's API, with the user's own key from Brain 1's settings)
// for more than Brain 1's checks:
//
//   - the team's work: an agent's or a task's "who does it" can be Gemini
//     (providers.js runGemini), with the same tools as the local AI
//   - Brain 1's chat (brain1chat.js) when Brain 1 is on Gemini
//   - media for the studio (studio.js): pictures (Gemini's image models or
//     Imagen), a voice for a script (its speech models) and short video
//     clips (Veo)
//
// Nothing is assumed about the account's model names beyond their family:
// the list comes from the service (geminiAllModels), and the newest model of
// each kind is the default.

import { geminiBase, geminiCall, GEMINI_DECLINED, CoachError } from './coach.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- the account's models, by kind ----------

// Every model the key can use, with what it can do.
export async function geminiAllModels({ apiKey, baseURL, signal }) {
  const out = [];
  let token = '';
  for (let page = 0; page < 5; page++) {
    const data = await geminiCall(`${geminiBase(baseURL)}/v1beta/models?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { apiKey, signal });
    for (const m of Array.isArray(data.models) ? data.models : []) {
      const id = String(m?.name || '').replace(/^models\//, '');
      if (id) out.push({ id, name: m.displayName || id, methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [] });
    }
    token = data.nextPageToken || '';
    if (!token) break;
  }
  return out;
}

// A model's version number (gemini-2.5-…, veo-3.1-…, imagen-4.0-…) for "the newest first".
const versionOf = (id) => Number(String(id).match(/-(\d+(?:\.\d+)?)/)?.[1]) || 0;
const early = (id) => (/preview|exp|latest/i.test(id) ? 1 : 0);
const newest = (list) => [...list].sort((a, b) => versionOf(b.id) - versionOf(a.id) || early(a.id) - early(b.id) || a.id.localeCompare(b.id))[0]?.id || '';

// The model of each kind the studio uses unless the user picks another:
// pictures (a Gemini image model, else Imagen), speech (a TTS model) and
// video (Veo).
export function mediaModels(models) {
  const can = (m, method) => m.methods.includes(method);
  const image = models.filter((m) => /^gemini.*image/i.test(m.id) && can(m, 'generateContent') && !/thinking/i.test(m.id));
  const imagen = models.filter((m) => /^imagen/i.test(m.id) && (can(m, 'predict') || !m.methods.length));
  const speech = models.filter((m) => /tts/i.test(m.id) && can(m, 'generateContent'));
  const video = models.filter((m) => /^veo/i.test(m.id) && (can(m, 'predictLongRunning') || !m.methods.length));
  return {
    image: newest(image) || newest(imagen),
    speech: newest(speech.filter((m) => /flash/i.test(m.id))) || newest(speech),
    video: newest(video.filter((m) => /fast/i.test(m.id))) || newest(video),
    lists: { image: [...image, ...imagen].map((m) => m.id), speech: speech.map((m) => m.id), video: video.map((m) => m.id) },
  };
}

// ---------- tools, as Gemini's function declarations ----------

// Our tools' JSON Schemas in the part of OpenAPI's schema that Gemini takes:
// types, descriptions, properties, required, items, string enums, a few
// bounds. Everything else (additionalProperties, $schema, const…) is left out.
export function geminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const out = {};
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  if (type) out.type = type;
  if (typeof schema.description === 'string') out.description = schema.description.slice(0, 1000);
  if (Array.isArray(schema.enum) && type === 'string') out.enum = schema.enum.filter((v) => typeof v === 'string');
  for (const k of ['minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength']) if (typeof schema[k] === 'number') out[k] = schema[k];
  if (type === 'object' || schema.properties) {
    out.type = 'object';
    out.properties = Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, geminiSchema(v)]));
    const required = (Array.isArray(schema.required) ? schema.required : []).filter((k) => k in out.properties);
    if (required.length) out.required = required;
  }
  if (type === 'array') out.items = geminiSchema(schema.items || { type: 'string' });
  return out;
}

export const geminiTools = (tools) => (tools.length ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: String(t.description || '').slice(0, 4000), parameters: geminiSchema(t.schema || t.parameters) })) }] : undefined);

// ---------- one answer (with tools) ----------

// What fields a model refused (an older model and thinking, or a thinking level): asked again without them.
const refuses = new Map(); // model -> Set('thinking' | 'level')

// One generateContent call. `contents` is the conversation in Gemini's own
// form (the model's turns are kept as they came, with their thought
// signatures, which newer models need back). Returns the model's turn and
// what it holds.
// level: how hard it thinks ('low' | 'medium' | 'high'; '' = the model decides).
export async function geminiStep({ apiKey, baseURL, model, system, contents, tools = [], final = false, maxTokens = 16_000, thinking = true, level = '', signal }) {
  const id = String(model).replace(/^models\//, '');
  const refused = refuses.get(id) || new Set();
  refuses.set(id, refused);
  const decl = geminiTools(tools);
  const body = (withThinking, withLevel) => ({
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    ...(decl ? { tools: decl, ...(final ? { toolConfig: { functionCallingConfig: { mode: 'NONE' } } } : {}) } : {}),
    generationConfig: { maxOutputTokens: maxTokens, ...(withThinking ? { thinkingConfig: { includeThoughts: true, ...(withLevel ? { thinkingLevel: level } : {}) } } : {}) },
  });
  const url = `${geminiBase(baseURL)}/v1beta/models/${encodeURIComponent(id)}:generateContent`;
  let data;
  let useThinking = thinking && !refused.has('thinking');
  let useLevel = useThinking && Boolean(level) && !refused.has('level');
  for (;;) {
    try {
      data = await geminiCall(url, { apiKey, signal, body: body(useThinking, useLevel) });
      break;
    } catch (err) {
      // a model that takes no thinking level, or doesn't think at all: asked again without it, and remembered
      if (err.key !== 'coach.request' || !/think/i.test(err.detail)) throw err;
      if (useLevel) {
        refused.add('level');
        useLevel = false;
      } else if (useThinking) {
        refused.add('thinking');
        useThinking = false;
      } else throw err;
    }
  }
  if (data.promptFeedback?.blockReason) throw new CoachError('coach.refused', data.promptFeedback.blockReason);
  const first = data.candidates?.[0];
  const parts = Array.isArray(first?.content?.parts) ? first.content.parts : [];
  if (!parts.length && GEMINI_DECLINED.includes(first?.finishReason)) throw new CoachError('coach.refused', first.finishReason);
  const u = data.usageMetadata || {};
  return {
    content: { role: 'model', parts: parts.length ? parts : [{ text: '' }] },
    text: parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join(''),
    thought: parts.filter((p) => p.thought && typeof p.text === 'string').map((p) => p.text).join('\n').trim(),
    calls: parts.filter((p) => p.functionCall?.name).map((p) => ({ id: p.functionCall.id || '', name: p.functionCall.name, args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {} })),
    finish: first?.finishReason || '',
    model: data.modelVersion || id,
    input: u.promptTokenCount || 0,
    output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
  };
}

// The answers to the model's calls, as the next user turn: each function's
// response, and the pictures a tool gave (a page's screenshot) after them.
export function geminiResults(results) {
  const parts = [];
  const pictures = [];
  for (const r of results) {
    parts.push({ functionResponse: { ...(r.id ? { id: r.id } : {}), name: r.name, response: r.error ? { error: r.content } : { result: r.content } } });
    if (r.image) pictures.push({ text: `(The picture ${r.name} gave:)` }, { inlineData: { mimeType: r.image.mime || 'image/png', data: r.image.base64 } });
  }
  return { role: 'user', parts: [...parts, ...pictures] };
}

// Earlier tool results are shortened when they add up to a lot, and only the
// newest pictures are kept (as for Claude).
export function shrinkGemini(contents, { keepChars = 600_000, keepPictures = 3 } = {}) {
  let pictures = 0;
  let chars = 0;
  for (let i = contents.length - 1; i > 0; i--) {
    const c = contents[i];
    if (c.role !== 'user') continue;
    c.parts = c.parts.map((p) => {
      if (p.inlineData && /^image\//.test(p.inlineData.mimeType || '')) return ++pictures > keepPictures ? { text: '[a picture you saw earlier]' } : p;
      const r = p.functionResponse?.response;
      const text = typeof r?.result === 'string' ? r.result : typeof r?.error === 'string' ? r.error : null;
      if (text !== null) {
        chars += text.length;
        if (chars > keepChars && text.length > 400) return { functionResponse: { ...p.functionResponse, response: { result: `${text.slice(0, 300)}\n…[shortened: an earlier result]` } } };
      }
      return p;
    });
  }
}

// ---------- pictures ----------

// One picture for a prompt: a Gemini image model (generateContent with an
// image answer) or Imagen (predict). aspect: '9:16', '1:1', '16:9'…
export async function geminiImage({ apiKey, baseURL, model, prompt, aspect = '9:16', signal }) {
  const id = String(model || '').replace(/^models\//, '');
  if (!id) throw new CoachError('coach.noModel', 'No image model');
  if (/^imagen/i.test(id)) {
    const data = await geminiCall(`${geminiBase(baseURL)}/v1beta/models/${encodeURIComponent(id)}:predict`, { apiKey, signal, body: { instances: [{ prompt: String(prompt).slice(0, 4000) }], parameters: { sampleCount: 1, aspectRatio: aspect } } });
    const p = data.predictions?.[0];
    if (!p?.bytesBase64Encoded) throw new CoachError('coach.refused', p?.raiFilteredReason || 'No picture came back');
    return { buffer: Buffer.from(p.bytesBase64Encoded, 'base64'), mime: p.mimeType || 'image/png', model: id };
  }
  const ask = (config) => geminiCall(`${geminiBase(baseURL)}/v1beta/models/${encodeURIComponent(id)}:generateContent`, { apiKey, signal, body: { contents: [{ role: 'user', parts: [{ text: String(prompt).slice(0, 4000) }] }], generationConfig: config } });
  let data;
  try {
    data = await ask({ responseModalities: ['IMAGE', 'TEXT'], imageConfig: { aspectRatio: aspect } });
  } catch (err) {
    // (a model that takes no aspect ratio: asked again without it)
    if (err.key !== 'coach.request') throw err;
    data = await ask({ responseModalities: ['IMAGE', 'TEXT'] });
  }
  const part = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
  if (!part) throw new CoachError('coach.refused', data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || 'No picture came back');
  return { buffer: Buffer.from(part.inlineData.data, 'base64'), mime: part.inlineData.mimeType || 'image/png', model: id };
}

// ---------- a voice ----------

// The voices Gemini's speech models have (its docs list these 30).
export const GEMINI_VOICES = ['Kore', 'Puck', 'Charon', 'Zephyr', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'];

// Raw 16-bit PCM in a WAV file.
export function pcmToWav(pcm, { rate = 24_000, channels = 1, bits = 16 } = {}) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE((rate * channels * bits) / 8, 28);
  head.writeUInt16LE((channels * bits) / 8, 32);
  head.writeUInt16LE(bits, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

// A script read aloud: a WAV file. `style` is said before the text ("Say
// cheerfully:"), as Gemini's speech models take it.
export async function geminiSpeech({ apiKey, baseURL, model, text, voice = 'Kore', style = '', signal }) {
  const id = String(model || '').replace(/^models\//, '');
  if (!id) throw new CoachError('coach.noModel', 'No speech model');
  const say = `${style ? `${String(style).trim()}: ` : ''}${String(text).slice(0, 5000)}`;
  const data = await geminiCall(`${geminiBase(baseURL)}/v1beta/models/${encodeURIComponent(id)}:generateContent`, {
    apiKey,
    signal,
    body: {
      contents: [{ role: 'user', parts: [{ text: say }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_VOICES.includes(voice) ? voice : 'Kore' } } } },
    },
  });
  const part = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
  if (!part) throw new CoachError('coach.refused', data.candidates?.[0]?.finishReason || 'No voice came back');
  const mime = String(part.inlineData.mimeType || '');
  const raw = Buffer.from(part.inlineData.data, 'base64');
  if (/wav/i.test(mime)) return { buffer: raw, mime: 'audio/wav', model: id };
  const rate = Number(mime.match(/rate=(\d+)/)?.[1]) || 24_000;
  return { buffer: pcmToWav(raw, { rate }), mime: 'audio/wav', model: id, seconds: raw.length / 2 / rate };
}

// ---------- a video clip (Veo) ----------

// A short clip for a prompt (and, if given, a picture to start from). Veo
// works for a while: the operation is asked about every few seconds until
// it's done (onProgress gets the seconds waited). Returns the MP4.
export async function geminiVideo({ apiKey, baseURL, model, prompt, aspect = '9:16', image = null, signal, onProgress, pollMs = 10_000, maxMs = 8 * 60_000 }) {
  const id = String(model || '').replace(/^models\//, '');
  if (!id) throw new CoachError('coach.noModel', 'No video model');
  const instance = { prompt: String(prompt).slice(0, 4000), ...(image ? { image: { bytesBase64Encoded: image.base64, mimeType: image.mime || 'image/png' } } : {}) };
  const base = geminiBase(baseURL);
  let op = await geminiCall(`${base}/v1beta/models/${encodeURIComponent(id)}:predictLongRunning`, { apiKey, signal, body: { instances: [instance], parameters: { aspectRatio: aspect } } });
  const started = Date.now();
  while (!op.done) {
    if (signal?.aborted) throw new CoachError('coach.stopped');
    if (Date.now() - started > maxMs) throw new CoachError('coach.timeout', 'The video took too long');
    await sleep(pollMs);
    onProgress?.(Math.round((Date.now() - started) / 1000));
    op = await geminiCall(`${base}/v1beta/${String(op.name).replace(/^\/+/, '')}`, { apiKey, signal });
  }
  if (op.error) throw new CoachError(op.error.code === 400 ? 'coach.refused' : 'coach.request', op.error.message || 'The video failed');
  const r = op.response || {};
  const sample = (r.generateVideoResponse?.generatedSamples || r.generatedVideos || r.videos || [])[0];
  const video = sample?.video || sample;
  if (video?.bytesBase64Encoded) return { buffer: Buffer.from(video.bytesBase64Encoded, 'base64'), mime: 'video/mp4', model: id };
  const uri = video?.uri;
  if (!uri) throw new CoachError('coach.refused', r.generateVideoResponse?.raiMediaFilteredReasons?.[0] || 'No video came back');
  // the file is fetched with the same key
  let res;
  try {
    res = await fetch(uri, { headers: { 'x-goog-api-key': apiKey }, redirect: 'follow', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]) : AbortSignal.timeout(5 * 60_000) });
  } catch (err) {
    throw new CoachError('coach.offline', err.cause?.message || err.message, { transient: true });
  }
  if (!res.ok) throw new CoachError('coach.request', `The video couldn't be downloaded (HTTP ${res.status})`);
  return { buffer: Buffer.from(await res.arrayBuffer()), mime: 'video/mp4', model: id };
}
