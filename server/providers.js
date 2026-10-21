import Anthropic from '@anthropic-ai/sdk';
import { attachmentText } from './uploads.js';

// Each provider runs one task to completion as a tool-use loop and returns
// the agent's final answer. They all talk to the runtime through `ctx`:
//   ctx.system, ctx.prompt, ctx.attachments, ctx.tools, ctx.maxSteps, ctx.signal
//   ctx.callTool(name, input) -> { content, is_error? }
//   ctx.log(kind, text), ctx.setStatus(status, activity), ctx.addUsage(input, output)

// Models that support the dynamic-filtering web tools and server-side fallbacks.
const NEW_WEB_TOOLS = /^claude-(opus-(5|5-5|4-[678])|sonnet-(5|5-5|4-6))$/;
const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const NO_EFFORT = /claude-(3|haiku-4|sonnet-4-5|opus-4-[01])/;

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

async function runAnthropic(ctx) {
  const { model } = ctx.brain;
  const client = new Anthropic({
    ...(ctx.brain.apiKey ? { apiKey: ctx.brain.apiKey } : {}),
    ...(ctx.brain.baseUrl ? { baseURL: ctx.brain.baseUrl } : {}),
  });
  const newWeb = NEW_WEB_TOOLS.test(model);
  const params = {
    model,
    max_tokens: 16000,
    system: ctx.system,
    tools: [
      { type: newWeb ? 'web_search_20260209' : 'web_search_20250305', name: 'web_search', max_uses: 10 },
      { type: newWeb ? 'web_fetch_20260209' : 'web_fetch_20250910', name: 'web_fetch', max_uses: 10 },
      ...ctx.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })),
    ],
    messages: [{ role: 'user', content: anthropicTaskContent(ctx) }],
  };
  if (!NO_EFFORT.test(model)) params.output_config = { effort: ctx.effort };
  // If the model declines, let the API retry on Anthropic's recommended fallback model.
  if (FALLBACK_MODELS.has(model) && !ctx.brain.baseUrl) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }

  for (let step = 0; step < ctx.maxSteps; step++) {
    ctx.setStatus('thinking');
    const res = await client.beta.messages.create(params, { signal: ctx.signal });
    ctx.addUsage(res.usage?.input_tokens || 0, res.usage?.output_tokens || 0);

    if (res.stop_reason === 'refusal') {
      throw new Error(res.stop_details?.explanation || 'The model declined this task.');
    }
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    const toolUses = res.content.filter((b) => b.type === 'tool_use');
    for (const b of res.content) {
      if (b.type === 'server_tool_use') {
        const detail = b.input?.query || b.input?.url || '';
        ctx.setStatus(b.name === 'web_search' ? 'searching' : 'browsing', detail);
        ctx.log('tool', `${b.name}: ${detail}`);
      }
    }
    params.messages.push({ role: 'assistant', content: res.content });

    if (res.stop_reason === 'pause_turn') {
      if (text) ctx.log('thought', text);
      continue; // server-side tool loop paused; re-send to let it resume
    }
    if (res.stop_reason !== 'tool_use' || !toolUses.length) {
      if (res.stop_reason === 'max_tokens' && !text) throw new Error('Response was cut off (max_tokens).');
      return text;
    }
    if (text) ctx.log('thought', text);
    const results = await Promise.all(
      toolUses.map(async (u) => ({ type: 'tool_result', tool_use_id: u.id, ...(await ctx.callTool(u.name, u.input)) })),
    );
    params.messages.push({ role: 'user', content: results });
  }
  throw new Error(`Step limit reached (${ctx.maxSteps}). Raise "Max steps" in Settings for bigger tasks.`);
}

// OpenAI, OpenRouter, Groq, … — anything that speaks the
// OpenAI chat-completions protocol with function calling.
async function runOpenAICompatible(ctx) {
  const { model, apiKey } = ctx.brain;
  const baseUrl = (ctx.brain.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('No base URL configured for this provider.');
  if (!model) throw new Error('No model configured. Set one in the agent\'s Brain settings.');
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
    ctx.setStatus('thinking');
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctx.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, messages, tools }),
    });
    if (!res.ok) throw new Error(`${res.status} from ${baseUrl}: ${(await res.text()).slice(0, 400)}`);
    const data = await res.json();
    ctx.addUsage(data.usage?.prompt_tokens || 0, data.usage?.completion_tokens || 0);
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error('Empty response from model');
    messages.push(msg);
    const calls = msg.tool_calls || [];
    if (!calls.length) return (msg.content || '').trim();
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
  throw new Error(`Step limit reached (${ctx.maxSteps}). Raise "Max steps" in Settings for bigger tasks.`);
}

// Demo brain: no API key needed. Simulates the work so you can watch the
// office come alive, and writes a real note to the agent's workspace.
async function runMock(ctx) {
  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      ctx.signal.addEventListener('abort', () => (clearTimeout(t), reject(new Error('aborted'))), { once: true });
    });
  const topic = ctx.taskText.replace(/\s+/g, ' ').slice(0, 80);
  const steps = [
    ['thinking', 'Planning how to tackle the task'],
    ['searching', `web_search: ${topic}`],
    ['browsing', 'Reading the top results'],
    ['thinking', 'Comparing sources'],
  ];
  for (const [status, text] of steps) {
    ctx.setStatus(status, text);
    ctx.log(status === 'thinking' ? 'thought' : 'tool', text);
    await sleep(2500 + Math.random() * 3500);
  }
  const report = `# ${topic}\n\nThis is a demo result from ${ctx.agent.name}.\n\nConnect a real AI brain (Claude, OpenAI or another online AI) in Settings and ${ctx.agent.name} will actually research the web and complete this task.\n`;
  await ctx.callTool('save_note', { filename: 'demo-result.md', content: report });
  return `✅ (Demo mode) ${ctx.agent.name} pretended to work on: "${topic}".\n\nOpen ⚙️ Settings and add an Anthropic or OpenAI API key to give the team a real brain.`;
}

export function runWithProvider(ctx) {
  switch (ctx.brain.provider) {
    case 'anthropic':
      return runAnthropic(ctx);
    case 'openai':
    case 'compatible':
      return runOpenAICompatible(ctx);
    case 'mock':
      return runMock(ctx);
    default:
      throw new Error(`Unknown provider "${ctx.brain.provider}"`);
  }
}
