// Claude or Gemini writing one reply in a chat, with tools: the Chat's own
// (chat.js: the terminal, Local Web, Chrome, the team) and Brain 1's
// (brain1chat.js: Agent HQ's live state). The thinking and the words come
// into the reply's parts as they are written; each tool call is run by the
// caller (run), which shows it as a card and asks the user first where it
// has to; its result goes back to the model, until the answer is written or
// the steps run out (the last step has no tools, so it answers with what it
// has).
//
// run(call, step) -> { content, isError, image? }   call: { id, name, args }
// count(input, output): one step's tokens (the day's meter of who pays)

import { geminiResults, geminiStep, shrinkGemini } from './gemini.js';
import { claudeError, geminiError } from './providers.js';

let sdk = null;
export const claudeSdk = async () => (sdk ||= (await import('@anthropic-ai/sdk')).default);
// Claude models that took no adaptive thinking, or no effort: asked without it from then on
const noThinking = new Set();
const noEffort = new Set();

export class CloudError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = detail;
  }
}

// "claude:claude-opus-5-5" -> { provider: 'claude', model: 'claude-opus-5-5' } ('' after the colon: the default)
export function cloudModel(value) {
  const m = String(value || '').match(/^(claude|gemini)(?::(.*))?$/);
  return m ? { provider: m[1], model: (m[2] || '').trim() } : { provider: '', model: '' };
}

// The conversation is read again at every step: it is cached up to its
// newest message (and the system prompt and tools before it), so a step
// pays full price only for what is new.
function markCache(messages) {
  for (const m of messages) if (Array.isArray(m.content)) for (const b of m.content) delete b.cache_control;
  const last = messages.at(-1);
  const block = Array.isArray(last?.content) ? last.content.at(-1) : null;
  if (block && ['text', 'tool_result', 'image', 'document'].includes(block.type)) block.cache_control = { type: 'ephemeral' };
}

// A tool's answer as Claude takes it: its text, and a picture after it when there is one.
const claudeResult = (out) => (out.image ? [{ type: 'text', text: out.content || '(empty)' }, { type: 'image', source: { type: 'base64', media_type: out.image.mime || 'image/png', data: out.image.base64 } }] : out.content || '(empty)');

// effort: how hard it thinks ('' = the model's own default).
export async function claudeReply({ apiKey, baseURL = '', model, system, messages, tools = [], think = true, effort = '', maxTokens = 16_000, steps = 16, signal, reply, emit, emitSoon = emit, run, count = () => {} }) {
  const Anthropic = await claudeSdk();
  const client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}), timeout: 10 * 60_000, maxRetries: 2 });
  const specs = tools.map((t) => ({ name: t.name, description: String(t.description || '').slice(0, 4000), input_schema: t.schema || t.parameters || { type: 'object', properties: {} } }));
  const usage = { input: 0, output: 0, steps: 0 };
  for (let step = 0; step < steps; step++) {
    const final = step === steps - 1;
    const thinking = think && !noThinking.has(model) ? { type: 'adaptive' } : null;
    markCache(messages);
    const params = {
      model,
      max_tokens: maxTokens,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages,
      ...(specs.length ? { tools: specs, ...(final ? { tool_choice: { type: 'none' } } : {}) } : {}),
      ...(thinking ? { thinking } : {}),
      ...(effort && !noEffort.has(model) ? { output_config: { effort } } : {}),
    };
    let thought = null;
    let text = null;
    let res;
    try {
      const stream = client.messages.stream(params, { signal });
      stream.on('thinking', (delta) => {
        if (!thought) reply.parts.push((thought = { type: 'thinking', text: '', done: false, ms: 0, at: Date.now(), step }));
        thought.text += delta;
        emitSoon();
      });
      stream.on('text', (delta) => {
        if (thought && !thought.done) {
          thought.done = true;
          thought.ms = Date.now() - thought.at;
        }
        if (!text) reply.parts.push((text = { type: 'text', text: '', step }));
        text.text += delta;
        emitSoon();
      });
      res = await stream.finalMessage();
    } catch (err) {
      if (signal?.aborted) throw err;
      // a model that takes no effort level: this step again, without it
      if (params.output_config && err instanceof Anthropic.BadRequestError && /effort/i.test(err.message)) {
        noEffort.add(model);
        for (const p of [thought, text]) if (p) reply.parts.splice(reply.parts.indexOf(p), 1);
        step--;
        continue;
      }
      // a model that takes no adaptive thinking: this step again, without it
      if (thinking && err instanceof Anthropic.BadRequestError && /thinking/i.test(err.message)) {
        noThinking.add(model);
        for (const p of [thought, text]) if (p) reply.parts.splice(reply.parts.indexOf(p), 1);
        step--;
        continue;
      }
      throw claudeError(Anthropic, err);
    }
    if (thought && !thought.done) {
      thought.done = true;
      thought.ms = Date.now() - thought.at;
    }
    const u = res.usage || {};
    const input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    usage.input += input;
    usage.output += u.output_tokens || 0;
    usage.steps += 1;
    count(input, u.output_tokens || 0);
    const blocks = res.content || [];
    const said = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (said && !text) reply.parts.push((text = { type: 'text', text: said, step }));
    else if (text) text.text = said || text.text;
    if (text && !text.text.trim()) reply.parts.splice(reply.parts.indexOf(text), 1);
    emit();
    if (res.stop_reason === 'refusal') throw new CloudError('err.claudeRefused');
    // cut off by its length: a call it was writing may be cut too, so none is run
    const calls = res.stop_reason === 'max_tokens' ? [] : blocks.filter((b) => b.type === 'tool_use');
    if (!calls.length) {
      if (res.stop_reason === 'max_tokens' && !reply.parts.some((p) => p.type === 'text' && p.text.trim())) throw new CloudError('err.claudeCut');
      return usage;
    }
    messages.push({ role: 'assistant', content: blocks });
    const results = [];
    for (const c of calls) {
      if (signal?.aborted) return usage;
      const out = await run({ id: c.id, name: c.name, args: c.input && typeof c.input === 'object' ? c.input : {} }, step);
      results.push({ type: 'tool_result', tool_use_id: c.id, content: claudeResult(out), ...(out.isError ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
  return usage;
}

// level: how hard it thinks ('low' | 'medium' | 'high'; '' = the model decides).
export async function geminiReply({ apiKey, baseURL = '', model, system, contents, tools = [], think = true, level = '', steps = 16, signal, reply, emit, run, count = () => {} }) {
  const usage = { input: 0, output: 0, steps: 0 };
  for (let step = 0; step < steps; step++) {
    const final = step === steps - 1;
    shrinkGemini(contents);
    let res;
    try {
      res = await geminiStep({ apiKey, baseURL, model, system, contents, tools, final, thinking: think, level, signal });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw geminiError(err);
    }
    usage.input += res.input;
    usage.output += res.output;
    usage.steps += 1;
    count(res.input, res.output);
    if (res.thought) reply.parts.push({ type: 'thinking', text: res.thought, done: true, ms: 0, step });
    if (res.text.trim()) reply.parts.push({ type: 'text', text: res.text, step });
    contents.push(res.content);
    emit();
    if (!res.calls.length || final) {
      if (!reply.parts.some((p) => p.type === 'text' && p.text.trim())) throw new CloudError('err.geminiRefused', res.finish);
      return usage;
    }
    const results = [];
    for (const c of res.calls) {
      if (signal?.aborted) return usage;
      const out = await run({ id: c.id || '', name: c.name, args: c.args && typeof c.args === 'object' ? c.args : {} }, step);
      results.push({ id: c.id, name: c.name, content: out.content, error: out.isError, image: out.image });
    }
    contents.push(geminiResults(results));
  }
  return usage;
}
