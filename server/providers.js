import Anthropic from '@anthropic-ai/sdk';
import { attachmentText } from './uploads.js';
import { ProviderError, explainError, httpError } from './errors.js';
import { DEFAULT_LOCAL_URL, kindOf, localBase, modelInfo } from './local.js';

// Each provider runs one task to completion as a tool-use loop and returns
// the agent's final answer. They all talk to the runtime through `ctx`:
//   ctx.system, ctx.prompt, ctx.attachments, ctx.tools, ctx.maxSteps, ctx.signal
//   ctx.webTools (false = no web search/fetch), ctx.effort
//   ctx.callTool(name, input) -> { content, is_error? }
//   ctx.log(kind, text), ctx.setStatus(status, activity)
//   ctx.onDraft(text) while the answer is being written, ctx.onProgress(note)
//   ctx.addUsage(model, usage) and ctx.checkBudget() (throws when today's limit is reached)
//   ctx.local = { context, parallel } for AI that runs on this PC
// Failures are thrown as ProviderError (see errors.js).

// Models that support the dynamic-filtering web tools.
const NEW_WEB_TOOLS = /^claude-(fable-5(-1)?|opus-(5|5-5|4-[678])|sonnet-(5|5-5|4-6))$/;
// Server-side refusal fallbacks ("default" routing); Haiku has none.
const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
// Models that return their between-tool progress notes as thinking blocks;
// display "updates" makes those notes readable (otherwise they come back empty).
const UPDATES_MODELS = new Set(['claude-fable-5-1', 'claude-fable-5', 'claude-opus-5-5', 'claude-sonnet-5-5']);
const NO_EFFORT = /claude-(3|haiku-4|sonnet-4-5|opus-4-[01])/;
const MAX_TOKENS = 64000;
const SMALL_MAX_TOKENS = 8192; // for older models behind a custom endpoint

// Optional request features: after the API rejects one, it's switched off
// for that model for a while, so the agents keep working if the API changes.
const declined = new Map(); // model -> time optional features were declined
const DECLINE_MS = 60 * 60_000;

// The task message with the agent's files: PDFs and images as their own
// blocks, text files inlined. The file blocks are marked for prompt caching,
// since every step of the tool loop re-sends them.
function anthropicTaskContent(ctx) {
  const files = ctx.attachments || [];
  const blocks = [];
  for (const f of files) {
    if (f.kind === 'pdf') blocks.push({ type: 'document', title: f.name, source: { type: 'base64', media_type: 'application/pdf', data: f.base64 } });
    if (f.kind === 'image') blocks.push({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.base64 } });
  }
  if (blocks.length) blocks[blocks.length - 1].cache_control = { type: 'ephemeral' };
  return [...blocks, { type: 'text', text: ctx.prompt + attachmentText(files) }];
}

// A tool call cut off by the length limit has incomplete input: never run it.
const CUT_OFF = 'Your previous message was cut off by the length limit, so this tool call was not run. Continue in smaller steps.';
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
// Tokens written per second (0 when unknown), one decimal.
// Tokens a second; 0 when there's too little to measure (a few tokens, or an
// answer that came back in no time), which would give a meaningless number.
const speedOf = (tokens, ms) => (tokens >= 8 && ms >= 50 ? Math.round((tokens / (ms / 1000)) * 10) / 10 : 0);
const wrapUpNote = (ctx) => ctx.log('info', `Used ${ctx.maxSteps} steps (the limit in Settings), so it wrote its answer with what it had`);

function optionalFeatures(model, official) {
  if (!official) return {};
  const since = declined.get(model);
  if (since && Date.now() - since < DECLINE_MS) return {};
  const betas = ['context-management-2025-06-27'];
  const extra = {
    // the growing conversation is cached between the steps of the loop
    cache_control: { type: 'ephemeral' },
    // long research tasks shed old tool results instead of growing without end
    context_management: { edits: [{ type: 'clear_tool_uses_20250919' }] },
  };
  if (UPDATES_MODELS.has(model)) {
    betas.push('thinking-display-updates-2026-08-18');
    extra.thinking = { type: 'adaptive', display: 'updates' };
  }
  // If the model declines, let the API retry on Anthropic's recommended fallback model.
  if (FALLBACK_MODELS.has(model)) {
    betas.push('server-side-fallback-2026-07-01');
    extra.fallbacks = 'default';
  }
  return { betas, ...extra };
}

async function runAnthropic(ctx) {
  const { model } = ctx.brain;
  const official = !ctx.brain.baseUrl;
  const client = new Anthropic({
    ...(ctx.brain.apiKey ? { apiKey: ctx.brain.apiKey } : {}),
    ...(official ? {} : { baseURL: ctx.brain.baseUrl }),
  });
  const newWeb = NEW_WEB_TOOLS.test(model);
  const base = {
    model,
    max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: ctx.system, cache_control: { type: 'ephemeral' } }],
    tools: [
      ...(ctx.webTools === false
        ? []
        : [
            { type: newWeb ? 'web_search_20260209' : 'web_search_20250305', name: 'web_search', max_uses: 10 },
            { type: newWeb ? 'web_fetch_20260209' : 'web_fetch_20250910', name: 'web_fetch', max_uses: 10 },
          ]),
      ...ctx.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })),
    ],
    messages: [{ role: 'user', content: anthropicTaskContent(ctx) }],
  };
  if (!NO_EFFORT.test(model)) base.output_config = { effort: ctx.effort };
  let extras = optionalFeatures(model, official);
  const request = () => ({ ...base, ...extras });

  let carried = ''; // the part of an answer written before it hit the length limit
  // One step: stream the response so long answers don't time out and the
  // writing can be watched live.
  async function step() {
    const stream = client.beta.messages.stream(request(), { signal: ctx.signal });
    let written = '';
    stream.on('text', (_delta, snapshot) => ctx.onDraft?.(carried + written + snapshot));
    stream.on('contentBlock', (block) => {
      if (block.type === 'text') written += block.text;
    });
    stream.on('thinking', (_delta, snapshot) => ctx.onProgress?.(snapshot));
    return stream.finalMessage();
  }

  for (let n = 0; n < ctx.maxSteps; n++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    if (lastStep(ctx, n)) {
      const last = base.messages.at(-1);
      if (last.role === 'user' && Array.isArray(last.content)) last.content.push({ type: 'text', text: WRAP_UP });
      else base.messages.push({ role: 'user', content: [{ type: 'text', text: WRAP_UP }] });
      base.tool_choice = { type: 'none' };
      wrapUpNote(ctx);
    }
    let res;
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        res = await step();
        break;
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        // A 400 that names one of the optional features: try once more without them.
        const message = String(err?.error?.error?.message || err?.message || '');
        if (attempt === 0 && err instanceof Anthropic.BadRequestError) {
          if (Object.keys(extras).length && /beta|context_management|display|thinking|fallback|cache_control|clear_tool/i.test(message)) {
            declined.set(model, Date.now());
            extras = {};
            ctx.log('info', `The AI service declined an optional feature (${message.slice(0, 160)}); continuing without it`);
            continue;
          }
          if (/max_tokens/i.test(message) && base.max_tokens > SMALL_MAX_TOKENS) {
            base.max_tokens = SMALL_MAX_TOKENS;
            continue;
          }
        }
        throw explainError(err);
      }
    }
    const ms = Date.now() - started;
    ctx.addUsage(res.model || model, { ...(res.usage || {}), ms });
    ctx.onStep?.({ step: n + 1, max: ctx.maxSteps, tps: speedOf(res.usage?.output_tokens, ms) });

    if (res.stop_reason === 'refusal') throw new ProviderError('err.refused', { detail: res.stop_details?.explanation || '' });
    const raw = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const text = raw.trim();
    const toolUses = res.content.filter((b) => b.type === 'tool_use');
    for (const b of res.content) {
      if (b.type === 'server_tool_use') {
        const detail = b.input?.query || b.input?.url || '';
        ctx.setStatus(b.name === 'web_search' ? 'searching' : 'browsing', detail);
        ctx.log('tool', `${b.name}: ${detail}`);
      }
      // progress notes between tool calls (display "updates")
      if (b.type === 'thinking' && b.thinking?.trim()) ctx.log('thought', b.thinking.trim());
    }
    // The conversation only ever grows (earlier turns are never edited), which
    // keeps the prompt cache and the models' thinking blocks valid.
    base.messages.push({ role: 'assistant', content: res.content });

    if (res.stop_reason === 'pause_turn') {
      if (text) ctx.log('thought', text);
      continue; // server-side tool loop paused; re-send to let it resume
    }
    if (res.stop_reason !== 'tool_use' || !toolUses.length) {
      if (res.stop_reason === 'max_tokens' && text && canContinue(ctx, n, carried)) {
        carried += raw; // untrimmed: the next part may start mid-sentence
        base.messages.push({ role: 'user', content: [{ type: 'text', text: CONTINUE }] });
        ctx.log('info', 'The answer hit the length limit; it carries on writing');
        continue;
      }
      if ((res.stop_reason === 'max_tokens' || res.stop_reason === 'model_context_window_exceeded') && !text && !carried) throw new ProviderError('err.cutOff');
      return carried ? (carried + raw).trim() : text;
    }
    if (text) ctx.log('thought', text);
    const cutOff = res.stop_reason === 'max_tokens';
    const results = await Promise.all(
      toolUses.map(async (u) => ({
        type: 'tool_result',
        tool_use_id: u.id,
        ...(cutOff ? { content: CUT_OFF, is_error: true } : await ctx.callTool(u.name, u.input)),
      })),
    );
    base.messages.push({ role: 'user', content: results });
  }
  throw new ProviderError('err.steps');
}

// OpenAI, OpenRouter, Groq, … — anything that speaks the
// OpenAI chat-completions protocol with function calling.
async function runOpenAICompatible(ctx) {
  const { model, apiKey } = ctx.brain;
  const baseUrl = (ctx.brain.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) throw new ProviderError('err.noBaseUrl');
  if (!model) throw new ProviderError('err.noModel');
  const tools = ctx.tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.schema },
  }));
  // Images go in as data URLs; these APIs can't read PDFs, so those are only named.
  const files = ctx.attachments || [];
  const images = files.filter((f) => f.kind === 'image');
  const text = ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf')) +
    (files.some((f) => f.kind === 'pdf') ? `\n\n(The user also attached PDFs you can't open with this AI provider: ${files.filter((f) => f.kind === 'pdf').map((f) => f.name).join(', ')}.)` : '');
  const messages = [
    { role: 'system', content: ctx.system },
    {
      role: 'user',
      content: images.length
        ? [{ type: 'text', text }, ...images.map((f) => ({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.base64}` } }))]
        : text,
    },
  ];
  // A local server (LM Studio, llama.cpp…) whose model can't use tools: the
  // web is searched for it before it starts, and its tools are left out.
  const local = Boolean(ctx.slot);
  let useTools = tools.length > 0 && !(local && NO_TOOLS.has(`${baseUrl} ${model}`));
  const addResearch = async () => {
    const notes = ctx.webTools && ctx.research ? await searchForTask(ctx) : '';
    if (!notes) return;
    const user = messages[1];
    if (typeof user.content === 'string') user.content += notes;
    else user.content[0].text += notes;
  };
  if (local && (!useTools || ctx.local?.webBoost)) await addResearch();
  let carried = '';
  const names = new Set(ctx.tools.map((t) => t.name));
  const guard = loopGuard();
  let forceFinal = false;
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    const final = lastStep(ctx, step) || forceFinal;
    if (final && messages.at(-1).role !== 'user') {
      messages.push({ role: 'user', content: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else wrapUpNote(ctx);
    }
    // a local server reads only so much at once (the setting): make room first
    if (local) {
      const shortened = fitContext(messages, Number(ctx.local?.context) || 16384);
      if (shortened) ctx.log('info', `Made room in the AI's memory: shortened ${shortened} older part${shortened === 1 ? '' : 's'} of the work so the instructions and the task stay in view`);
    }
    let data;
    let toolsRefused = false;
    const release = ctx.slot ? await ctx.slot() : null;
    const started = Date.now();
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: ctx.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, ...(useTools ? { tools, ...(final ? { tool_choice: 'none' } : {}) } : {}) }),
      });
      if (!res.ok) {
        const body = await res.text();
        // the local model or server can't take tools: carry on without them
        if (local && useTools && step === 0 && res.status >= 400 && /tool|function/i.test(body)) toolsRefused = true;
        else throw httpError(res.status, body);
      } else data = await res.json();
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      throw ctx.slot ? localError(err) : explainError(err);
    } finally {
      release?.();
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
    ctx.addUsage(model, { input_tokens: data.usage?.prompt_tokens || 0, output_tokens: data.usage?.completion_tokens || 0, ms, local });
    ctx.onStep?.({ step: step + 1, max: ctx.maxSteps, tps: speedOf(data.usage?.completion_tokens, ms) });
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new ProviderError('err.empty');
    let calls = msg.tool_calls || [];
    // a local model that writes its tool call out as text: still a tool call
    if (local && !calls.length && useTools && !final) {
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
    for (const call of calls) {
      let input;
      try {
        input = JSON.parse(call.function?.arguments || '{}');
      } catch {
        input = null;
      }
      const repeated = input && local ? guard.check(call.function.name, input) : null;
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
let localLimit = 2;
let localActive = 0;
const localQueue = [];
function nextLocal() {
  while (localActive < localLimit && localQueue.length) {
    localActive++;
    localQueue.shift()();
  }
}
function localSlot(signal) {
  return new Promise((resolve, reject) => {
    let released = false;
    const go = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(() => {
        if (released) return;
        released = true;
        localActive--;
        nextLocal();
      });
    };
    const onAbort = () => {
      const i = localQueue.indexOf(go);
      if (i >= 0) localQueue.splice(i, 1);
      reject(signal.reason || new Error('aborted'));
    };
    localQueue.push(go);
    signal?.addEventListener('abort', onAbort, { once: true });
    nextLocal();
  });
}

const STEP_MS = 20 * 60_000; // one reply from a slow PC
const NO_TOOLS = new Set(); // local models that turned out not to support tools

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
async function ollamaChat(base, body, ctx) {
  let res;
  try {
    res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, stream: true, keep_alive: ctx.local?.keepAlive ?? '30m' }),
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(STEP_MS)]),
    });
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    throw localError(err);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (/does not support tools/i.test(text)) throw Object.assign(new Error(text), { noTools: true });
    if (res.status === 404 || /model .*not found|try pulling/i.test(text)) throw new ProviderError('err.localModel', { detail: text.slice(0, 300) });
    throw httpError(res.status, text);
  }
  let content = '';
  let thinking = '';
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const timing = { totalMs: 0, evalMs: 0, promptMs: 0, loadMs: 0 };
  const started = Date.now();
  let lastDraft = 0;
  let lastThought = 0;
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
        if (m.thinking) thinking += m.thinking;
        if (m.tool_calls?.length) calls.push(...m.tool_calls);
        if (data.done) {
          usage.input_tokens = data.prompt_eval_count || 0;
          usage.output_tokens = data.eval_count || 0;
          const ms = (ns) => Math.round((Number(ns) || 0) / 1e6);
          Object.assign(timing, { evalMs: ms(data.eval_duration), promptMs: ms(data.prompt_eval_duration), loadMs: ms(data.load_duration) });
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
    }
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    throw localError(err);
  }
  timing.totalMs = Date.now() - started;
  return { content, thinking, calls, usage, timing };
}

// Web research before the task, for a local model that can't search by
// itself (or with "search the web before each task" on): the model writes a
// search query, the HQ searches and reads the top pages, and the findings go
// into the task.
const QUERY_PROMPT = 'Write one web search query (at most 10 words) that would find the most useful current information for the task below. Answer with the query only, nothing else.';
async function researchFirst(base, model, options, thinks, ctx) {
  let query = '';
  const release = await localSlot(ctx.signal);
  try {
    const reply = await ollamaChat(base, { model, messages: [{ role: 'user', content: `${QUERY_PROMPT}\n\nTask:\n${String(ctx.taskText || '').slice(0, 2000)}` }], options, ...(thinks ? { think: false } : {}) }, { ...ctx, onDraft: null });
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
  const think = can?.includes('thinking') ? ctx.effort !== 'low' : undefined;
  const noToolsNote = () => ctx.log('info', `${model} can't use tools, so it works without files or teammates${ctx.webTools ? ' (Agent HQ searches the web for it before it starts)' : ' or web search'}. Pick a model with tool support (for example qwen3), or run ⚡ Upgrade, for the full agent.`);
  if (ctx.tools.length && !useTools) noToolsNote();
  const tools = ctx.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  const files = ctx.attachments || [];
  const images = vision ? files.filter((f) => f.kind === 'image') : [];
  const unread = files.filter((f) => f.kind === 'pdf' || (f.kind === 'image' && !vision)).map((f) => f.name);
  const text = ctx.prompt + attachmentText(files.filter((f) => f.kind !== 'pdf' && f.kind !== 'image')) +
    (unread.length ? `\n\n(The user also attached files this local model can't open: ${unread.join(', ')}.)` : '');
  // How much the model reads at once: the setting, but never more than the
  // model was made for (more only costs memory and confuses it).
  const wanted = Number(ctx.local?.context) || 16384;
  const numCtx = info.contextLength ? Math.min(wanted, info.contextLength) : wanted;
  if (info.contextLength && info.contextLength < wanted) ctx.log('info', `${model} reads at most ${info.contextLength.toLocaleString('en-US')} tokens at once, so that's its memory for this task`);
  const options = { num_ctx: numCtx };
  const research = ctx.webTools && ctx.research && (!useTools || ctx.local?.webBoost) ? await researchFirst(base, model, options, can?.includes('thinking'), ctx) : '';
  const messages = [
    { role: 'system', content: ctx.system },
    { role: 'user', content: text + research, ...(images.length ? { images: images.map((f) => f.base64) } : {}) },
  ];
  const names = new Set(ctx.tools.map((t) => t.name));
  const guard = loopGuard();
  let forceFinal = false;
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    const final = lastStep(ctx, step) || forceFinal;
    if (final && messages.at(-1).role !== 'user') {
      messages.push({ role: 'user', content: forceFinal ? REPEAT_WRAP : WRAP_UP });
      if (forceFinal) ctx.log('info', 'It kept repeating the same steps, so it writes its answer now with what it has');
      else wrapUpNote(ctx);
    }
    const shortened = fitContext(messages, numCtx);
    if (shortened) ctx.log('info', `Made room in the AI's memory: shortened ${shortened} older part${shortened === 1 ? '' : 's'} of the work so the instructions and the task stay in view`);
    const release = await localSlot(ctx.signal);
    let reply;
    try {
      reply = await ollamaChat(base, { model, messages, options, ...(useTools && !final ? { tools } : {}), ...(think === undefined ? {} : { think }) }, ctx);
    } catch (err) {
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
    ctx.addUsage(model, { ...reply.usage, ms: reply.timing.totalMs, evalMs: reply.timing.evalMs, local: true });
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
      if (!answer) throw new ProviderError('err.empty');
      ctx.onDraft?.(answer);
      return answer;
    }
    if (calls === reply.calls && visible(reply.content)) ctx.log('thought', visible(reply.content).slice(0, 1500));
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

// Ollama by its own API; LM Studio, llama.cpp, Jan… by the OpenAI protocol.
async function runLocal(ctx) {
  const base = localBase(ctx.brain.baseUrl || DEFAULT_LOCAL_URL);
  localLimit = Math.max(1, Math.min(10, Number(ctx.local?.parallel) || 2));
  const apiKey = ctx.brain.apiKey || '';
  let kind = await kindOf(base, { apiKey });
  // gone since the task was given out: the host starts it again
  if (!kind && ctx.local?.start && (await ctx.local.start(base))) kind = await kindOf(base, { fresh: true, apiKey });
  if (!kind) throw new ProviderError('err.localDown', { transient: true });
  if (kind === 'ollama') return runOllama(ctx, base);
  return runOpenAICompatible({ ...ctx, slot: () => localSlot(ctx.signal), brain: { ...ctx.brain, baseUrl: `${base}/v1`, apiKey } });
}

export function runWithProvider(ctx) {
  switch (ctx.brain.provider) {
    case 'local':
      return runLocal(ctx);
    case 'anthropic':
      return runAnthropic(ctx);
    case 'openai':
    case 'compatible':
      return runOpenAICompatible(ctx);
    default:
      throw new ProviderError('err.noProvider');
  }
}
