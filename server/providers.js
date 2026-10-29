import Anthropic from '@anthropic-ai/sdk';
import { attachmentText } from './uploads.js';
import { ProviderError, explainError, httpError } from './errors.js';

// Each provider runs one task to completion as a tool-use loop and returns
// the agent's final answer. They all talk to the runtime through `ctx`:
//   ctx.system, ctx.prompt, ctx.attachments, ctx.tools, ctx.maxSteps, ctx.signal
//   ctx.webTools (false = no web search/fetch), ctx.effort
//   ctx.callTool(name, input) -> { content, is_error? }
//   ctx.log(kind, text), ctx.setStatus(status, activity)
//   ctx.onDraft(text) while the answer is being written, ctx.onProgress(note)
//   ctx.addUsage(model, usage) and ctx.checkBudget() (throws when today's limit is reached)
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

  // One step: stream the response so long answers don't time out and the
  // writing can be watched live.
  async function step() {
    const stream = client.beta.messages.stream(request(), { signal: ctx.signal });
    let written = '';
    stream.on('text', (_delta, snapshot) => ctx.onDraft?.(written + snapshot));
    stream.on('contentBlock', (block) => {
      if (block.type === 'text') written += block.text;
    });
    stream.on('thinking', (_delta, snapshot) => ctx.onProgress?.(snapshot));
    return stream.finalMessage();
  }

  for (let n = 0; n < ctx.maxSteps; n++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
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
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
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
      if ((res.stop_reason === 'max_tokens' || res.stop_reason === 'model_context_window_exceeded') && !text) throw new ProviderError('err.cutOff');
      return text;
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
  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.checkBudget();
    ctx.setStatus('thinking');
    let data;
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: ctx.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, ...(tools.length ? { tools } : {}) }),
      });
      if (!res.ok) throw httpError(res.status, await res.text());
      data = await res.json();
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      throw explainError(err);
    }
    ctx.addUsage(model, { input_tokens: data.usage?.prompt_tokens || 0, output_tokens: data.usage?.completion_tokens || 0 });
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new ProviderError('err.empty');
    messages.push(msg);
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      const answer = (msg.content || '').trim();
      ctx.onDraft?.(answer);
      return answer;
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

export function runWithProvider(ctx) {
  switch (ctx.brain.provider) {
    case 'anthropic':
      return runAnthropic(ctx);
    case 'openai':
    case 'compatible':
      return runOpenAICompatible(ctx);
    default:
      throw new ProviderError('err.noProvider');
  }
}
