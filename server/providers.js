import Anthropic from '@anthropic-ai/sdk';
import { attachmentText } from './uploads.js';
import { ProviderError, explainError, httpError } from './errors.js';
import { DEFAULT_LOCAL_URL, capabilities, kindOf, localBase, startOllama } from './local.js';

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
const lastStep = (ctx, n) => n > 0 && n === ctx.maxSteps - 1;
// A long answer that hits the length limit is continued in the next step
// (up to this size), so e-books and big guides arrive whole.
const CONTINUE = 'Your answer was cut off by the length limit. Continue exactly where it stopped, without repeating anything.';
const MAX_CARRIED = 400_000;
const canContinue = (ctx, n, carried) => n < ctx.maxSteps - 1 && carried.length < MAX_CARRIED;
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
    ctx.addUsage(res.model || model, res.usage || {});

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
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    const final = lastStep(ctx, step);
    if (final) {
      messages.push({ role: 'user', content: WRAP_UP });
      wrapUpNote(ctx);
    }
    let data;
    let toolsRefused = false;
    const release = ctx.slot ? await ctx.slot() : null;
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
    ctx.addUsage(model, { input_tokens: data.usage?.prompt_tokens || 0, output_tokens: data.usage?.completion_tokens || 0 });
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new ProviderError('err.empty');
    messages.push(msg);
    const calls = msg.tool_calls || [];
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
      const out = input ? await ctx.callTool(call.function.name, input) : { content: 'Arguments were not valid JSON', is_error: true };
      messages.push({ role: 'tool', tool_call_id: call.id, content: out.content });
    }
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

// One streamed reply from Ollama's own API (it takes the context size, which
// its OpenAI-style API ignores).
async function ollamaChat(base, body, ctx) {
  let res;
  try {
    res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, stream: true, keep_alive: '30m' }),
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
  let lastDraft = 0;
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
  return { content, thinking, calls, usage };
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
  const can = await capabilities(base, model); // null: unknown, try everything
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
  const options = { num_ctx: ctx.local?.context || 16384 };
  const research = ctx.webTools && ctx.research && (!useTools || ctx.local?.webBoost) ? await researchFirst(base, model, options, can?.includes('thinking'), ctx) : '';
  const messages = [
    { role: 'system', content: ctx.system },
    { role: 'user', content: text + research, ...(images.length ? { images: images.map((f) => f.base64) } : {}) },
  ];
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    const final = lastStep(ctx, step);
    if (final && messages.at(-1).role !== 'user') {
      messages.push({ role: 'user', content: WRAP_UP });
      wrapUpNote(ctx);
    }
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
    ctx.addUsage(model, reply.usage);
    if (reply.thinking.trim()) ctx.log('thought', reply.thinking.trim().slice(0, 1500));
    messages.push({ role: 'assistant', content: reply.content, ...(reply.calls.length ? { tool_calls: reply.calls } : {}) });
    if (!reply.calls.length) {
      const answer = visible(reply.content);
      if (!answer) throw new ProviderError('err.empty');
      ctx.onDraft?.(answer);
      return answer;
    }
    if (visible(reply.content)) ctx.log('thought', visible(reply.content).slice(0, 1500));
    for (const call of reply.calls) {
      const name = call.function?.name || '';
      let input = call.function?.arguments;
      if (typeof input === 'string') {
        try {
          input = JSON.parse(input || '{}');
        } catch {
          input = null;
        }
      }
      const out = input && typeof input === 'object' ? await ctx.callTool(name, input) : { content: 'Arguments were not valid JSON', is_error: true };
      messages.push({ role: 'tool', tool_name: name, content: out.content });
    }
  }
  throw new ProviderError('err.steps');
}

// Ollama by its own API; LM Studio, llama.cpp, Jan… by the OpenAI protocol.
async function runLocal(ctx) {
  const base = localBase(ctx.brain.baseUrl || DEFAULT_LOCAL_URL);
  localLimit = Math.max(1, Math.min(10, Number(ctx.local?.parallel) || 2));
  const apiKey = ctx.brain.apiKey || '';
  let kind = await kindOf(base, { apiKey });
  if (!kind && (await startOllama(base))) kind = await kindOf(base, { fresh: true, apiKey });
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
