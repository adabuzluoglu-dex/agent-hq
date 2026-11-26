// The chat: the user talks with a local AI of their choice (any app on this
// PC: Ollama, LM Studio, llama.cpp, Jan…), and sees it think and answer as
// it writes, the way a chat with Claude looks. It can use the PC's terminal
// when the user lets it: each command is shown, and asks first (unless the
// user said "always" for that chat; risky commands ask even then).
//
// A chat: { id, title, createdAt, updatedAt, url, model, think, terminal, cwd, messages }
//   terminal: 'off' (no terminal), 'ask' (each command asks), 'auto' (runs them)
// A message: { id, role: 'user', text, at }
//         or { id, role: 'assistant', at, url, model, status, error, parts, stats }
//   status: 'streaming' | 'done' | 'stopped' | 'error'
//   parts, in order: { type: 'thinking', text, ms, done, step }
//                    { type: 'text', text, step }
//                    { type: 'tool', id, step, command, why, status, output, code, cwd, ms, risky }
//     a tool's status: 'asking' | 'running' | 'done' | 'denied' | 'stopped'
// Saved in data/chats, one file per chat.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { capabilities, kindOf, keepAliveValue, localBase, runOptions } from './local.js';
import { conversationTokens, fitContext, textToolCalls } from './providers.js';
import { homeDir, risky, runCommand, screenText, shell, startFolder, stopRun } from './terminal.js';

const MAX_CHATS = 300;
const MAX_MESSAGES = 400;
const MAX_STEPS = 16; // model replies in one turn (each command is one more)
const MAX_TEXT = 60_000; // characters a user may send at once
const STEP_MS = 20 * 60_000; // one reply from a slow PC
const COMMAND_MS = 5 * 60_000; // a command the AI runs
const ASK_MS = 30 * 60_000; // how long a question waits for the user's answer
const TOOL_CHARS = 12_000; // of a command's output, what the AI reads
const SHOWN_OUTPUT = 200_000; // of a command's output, what the chat keeps
const EMIT_MS = 120;

const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

class ChatError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.detail = detail;
  }
}

// ---------- what the AI is told ----------

function systemPrompt(chat, { tools }) {
  const lines = [
    `You are a helpful, friendly assistant in Agent HQ, running on the user's own PC with a local AI model (${chat.model}). Nothing leaves the PC.`,
    `Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}. The user's computer: ${os.type()} (${process.platform}), home folder ${homeDir()}.`,
    "Answer in the language the user writes in. Use Markdown when it helps: short paragraphs, lists, code blocks with the language named.",
  ];
  if (tools) {
    lines.push(
      `You can run commands in the PC's terminal (${shell()}) with the run_command tool, one at a time; you get their output. The user sees every command${chat.terminal === 'auto' ? '' : ' and allows each one before it runs'}.`,
      'Use it when it really helps: to look something up on this PC, check the local AI (for example "ollama list"), or make a change the user asked for. Say in one short sentence what a command does. Prefer commands that only read; never delete, overwrite or install anything unless the user clearly asked for it. There is no keyboard input, so avoid programs that wait for typing.',
      `${shell() === 'PowerShell' ? 'Write PowerShell commands (Windows).' : 'Write bash commands.'} If a command fails, read the error and try a corrected one, or tell the user what went wrong.`,
    );
  }
  return lines.join('\n');
}

const TERMINAL_TOOL = {
  name: 'run_command',
  description: "Run one command in the terminal of the user's PC and get its output (and exit code). The user sees the command and may have to allow it first.",
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'The command line to run' },
      why: { type: 'string', description: 'One short sentence for the user: what this command does' },
    },
    required: ['command'],
  },
};

// What the AI reads of a command's result: how it ended, where, and its
// output (the start and the end of a long one).
function toolResult(part) {
  if (part.status === 'denied') return 'The user did not allow this command, so it did not run. Ask or continue without it.';
  if (part.status === 'stopped') return `The command was stopped before it finished.\nOutput so far:\n${clipOutput(part.output)}`;
  const out = clipOutput(screenText(part.output || '')).trim();
  return `Exit code: ${part.code}\nFolder: ${part.cwd}\n${out ? `Output:\n${out}` : '(no output)'}`;
}
function clipOutput(text) {
  if (text.length <= TOOL_CHARS) return text;
  const head = Math.floor(TOOL_CHARS * 0.35);
  return `${text.slice(0, head)}\n[… ${text.length - TOOL_CHARS} characters left out …]\n${text.slice(-(TOOL_CHARS - head))}`;
}

// ---------- <think> in the text (models that write their thinking inline) ----------

// Splits streamed text into thinking and answer, tag by tag; a tag cut in
// two by the stream waits for its other half.
export class ThinkSplitter {
  constructor() {
    this.inThink = false;
    this.seenOpen = false;
    this.held = '';
    this.answer = '';
    this.thinking = '';
  }

  push(text) {
    let s = this.held + text;
    this.held = '';
    for (;;) {
      const tag = this.inThink ? '</think>' : '<think>';
      const at = s.indexOf(tag);
      // "</think>" with no "<think>" before it: what came first was thinking
      const close = !this.inThink && !this.seenOpen ? s.indexOf('</think>') : -1;
      if (close >= 0 && (at < 0 || close < at)) {
        this.thinking += this.answer + s.slice(0, close);
        this.answer = '';
        this.seenOpen = true;
        s = s.slice(close + 8);
        continue;
      }
      if (at < 0) {
        // keep back the start of a tag that may be coming
        let keep = 0;
        for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) {
          if (tag.startsWith(s.slice(-n)) || (!this.inThink && !this.seenOpen && '</think>'.startsWith(s.slice(-n)))) {
            keep = n;
            break;
          }
        }
        const take = s.slice(0, s.length - keep);
        this.held = s.slice(s.length - keep);
        if (this.inThink) this.thinking += take;
        else this.answer += take;
        return;
      }
      if (this.inThink) this.thinking += s.slice(0, at);
      else this.answer += s.slice(0, at);
      this.inThink = !this.inThink;
      this.seenOpen = true;
      s = s.slice(at + tag.length);
    }
  }

  end() {
    if (this.inThink) this.thinking += this.held;
    else this.answer += this.held;
    this.held = '';
  }
}

// ---------- talking to the local AI ----------

async function* lines(body) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, i).trim();
      rest = rest.slice(i + 1);
      if (line) yield line;
    }
  }
  if (rest.trim()) yield rest.trim();
}

const httpProblem = async (res) => {
  const text = await res.text().catch(() => '');
  let detail = text;
  try {
    const j = JSON.parse(text);
    detail = j.error?.message || j.error || j.message || text;
  } catch {
    // plain text
  }
  return String(detail || `HTTP ${res.status}`).slice(0, 400);
};

// One reply from Ollama: on({ thinking, content, calls }) as it comes.
async function ollamaStep({ base, model, messages, tools, think, options, keepAlive, signal, on }) {
  const body = { model, messages, stream: true, keep_alive: keepAlive, ...(options ? { options } : {}), ...(tools ? { tools } : {}), ...(think === null ? {} : { think }) };
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) throw Object.assign(new ChatError('chat.err.ai', await httpProblem(res)), { status: res.status });
  const usage = { input: 0, output: 0, evalMs: 0 };
  for await (const line of lines(res.body)) {
    const data = JSON.parse(line);
    if (data.error) throw new ChatError('chat.err.ai', String(data.error));
    const m = data.message || {};
    const calls = (m.tool_calls || []).map((c) => ({ id: '', name: c.function?.name, args: c.function?.arguments }));
    on({ thinking: m.thinking || '', content: m.content || '', calls });
    if (data.done) Object.assign(usage, { input: data.prompt_eval_count || 0, output: data.eval_count || 0, evalMs: Math.round((data.eval_duration || 0) / 1e6) });
  }
  return usage;
}

// One reply from an app that speaks the OpenAI protocol (LM Studio, llama.cpp, Jan…).
async function openaiStep({ base, model, messages, tools, think, apiKey, signal, on }) {
  const body = { model, messages, stream: true, stream_options: { include_usage: true }, ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: t.function })) } : {}) };
  // (Qwen 3 and similar think unless told not to: llama.cpp and vLLM pass this on)
  if (think === false) body.chat_template_kwargs = { enable_thinking: false };
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw Object.assign(new ChatError('chat.err.ai', await httpProblem(res)), { status: res.status });
  const calls = []; // by index, the pieces put together
  const usage = { input: 0, output: 0, evalMs: 0 };
  for await (const line of lines(res.body)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') break;
    const data = JSON.parse(payload);
    if (data.error) throw new ChatError('chat.err.ai', String(data.error.message || data.error));
    if (data.usage) Object.assign(usage, { input: data.usage.prompt_tokens || 0, output: data.usage.completion_tokens || 0 });
    const d = data.choices?.[0]?.delta || {};
    for (const c of d.tool_calls || []) {
      const at = c.index ?? calls.length;
      calls[at] ||= { id: '', name: '', args: '' };
      if (c.id) calls[at].id = c.id;
      if (c.function?.name) calls[at].name += c.function.name;
      if (c.function?.arguments) calls[at].args += c.function.arguments;
    }
    on({ thinking: d.reasoning_content || d.reasoning || '', content: d.content || '', calls: [] });
  }
  const done = calls.filter(Boolean).map((c) => {
    let args = {};
    try {
      args = c.args ? JSON.parse(c.args) : {};
    } catch {
      args = { command: c.args };
    }
    return { id: c.id, name: c.name, args };
  });
  if (done.length) on({ thinking: '', content: '', calls: done });
  return usage;
}

const toolsUnsupported = (err) => /tool|function|jinja/i.test(err.detail || '') && (err.status === 400 || err.status === 500 || /does not support tools/i.test(err.detail || ''));
const thinkUnsupported = (err) => /think/i.test(err.detail || '') && err.status === 400;

// ---------- the chats ----------

export class Chats extends EventEmitter {
  constructor({ dataDir, config, teamModel = () => '' }) {
    super();
    this.dir = path.join(dataDir, 'chats');
    this.config = config;
    this.teamModel = teamModel;
    this.chats = new Map();
    this.turns = new Map(); // chat id -> { controller, waiting: Map(toolId -> resolve), run }
    this.noTools = new Set(); // "url model" of models that turned out not to take tools
    this.noThink = new Set(); // …and not to take the thinking switch
  }

  async open() {
    await fs.promises.mkdir(this.dir, { recursive: true });
    for (const name of await fs.promises.readdir(this.dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const chat = JSON.parse(await fs.promises.readFile(path.join(this.dir, name), 'utf8'));
        if (!chat?.id || !Array.isArray(chat.messages)) continue;
        // a reply cut off by a restart is kept as it was, marked stopped
        for (const m of chat.messages) {
          if (m.role === 'assistant' && m.status === 'streaming') m.status = 'stopped';
          for (const p of m.parts || []) if (p.type === 'tool' && (p.status === 'asking' || p.status === 'running')) p.status = 'stopped';
        }
        this.chats.set(chat.id, chat);
      } catch {
        // a damaged file is left alone
      }
    }
  }

  stop() {
    for (const chatId of this.turns.keys()) this.stopTurn(chatId);
  }

  // ---------- reading ----------

  list() {
    return [...this.chats.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, model: c.model, url: c.url, count: c.messages.length, busy: this.turns.has(c.id) }));
  }

  get(chatId) {
    const chat = this.chats.get(chatId);
    return chat ? { ...chat, busy: this.turns.has(chat.id) } : null;
  }

  // ---------- changing ----------

  create({ url, model, think, terminal } = {}) {
    const now = Date.now();
    const chat = {
      id: id(),
      title: '',
      createdAt: now,
      updatedAt: now,
      url: localBase(url || this.config.data.localUrl),
      model: clip(model, 200) || this.teamModel() || this.config.data.defaultModel || '',
      think: think !== false,
      terminal: ['off', 'ask', 'auto'].includes(terminal) ? terminal : 'ask',
      cwd: homeDir(),
      messages: [],
    };
    this.chats.set(chat.id, chat);
    // the oldest go when there are too many
    if (this.chats.size > MAX_CHATS) for (const old of this.list().slice(MAX_CHATS)) this.remove(old.id);
    this.save(chat);
    this.emit('list');
    return chat;
  }

  update(chatId, patch = {}) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new ChatError('chat.err.notFound');
    if (typeof patch.title === 'string') chat.title = patch.title.trim().slice(0, 120);
    if (typeof patch.url === 'string' && patch.url.trim()) chat.url = localBase(patch.url);
    if (typeof patch.model === 'string' && patch.model.trim()) chat.model = patch.model.trim().slice(0, 200);
    if (typeof patch.think === 'boolean') chat.think = patch.think;
    if (['off', 'ask', 'auto'].includes(patch.terminal)) chat.terminal = patch.terminal;
    this.save(chat);
    this.emit('list');
    this.emit('chat', { chatId, settings: { title: chat.title, url: chat.url, model: chat.model, think: chat.think, terminal: chat.terminal } });
    return this.get(chatId);
  }

  remove(chatId) {
    this.stopTurn(chatId);
    const had = this.chats.delete(chatId);
    try {
      fs.rmSync(path.join(this.dir, `${chatId}.json`), { force: true });
    } catch {
      // (gone already, or locked: it isn't listed any more either way)
    }
    if (had) this.emit('list');
    return had;
  }

  save(chat) {
    const file = path.join(this.dir, `${chat.id}.json`);
    const tmp = `${file}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(chat));
      fs.renameSync(tmp, file);
    } catch {
      // (the disk may be full: kept in memory for now)
    }
  }

  // ---------- a turn: the user's message and the AI's reply ----------

  // fromThisPc: the message was sent on the PC itself (only then may the AI
  // use the terminal: never because someone wrote from another device).
  send(chatId, { text, fromThisPc = false } = {}) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new ChatError('chat.err.notFound');
    if (this.turns.has(chatId)) throw new ChatError('chat.err.busy');
    const said = clip(text, MAX_TEXT).trim();
    if (!said) throw new ChatError('chat.err.empty');
    if (!chat.model) throw new ChatError('chat.err.noModel');
    const now = Date.now();
    chat.messages.push({ id: id(), role: 'user', text: said, at: now, fromThisPc });
    if (!chat.title) chat.title = said.replace(/\s+/g, ' ').slice(0, 60);
    const reply = { id: id(), role: 'assistant', at: now, url: chat.url, model: chat.model, status: 'streaming', error: '', parts: [], stats: null };
    chat.messages.push(reply);
    if (chat.messages.length > MAX_MESSAGES) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
    chat.updatedAt = now;
    this.save(chat);
    this.emit('list');
    this.emit('chat', { chatId, message: chat.messages.at(-2) });
    this.emit('chat', { chatId, message: reply });
    const turn = { controller: new AbortController(), waiting: new Map(), run: '' };
    this.turns.set(chatId, turn);
    this.answer(chat, reply, turn, { tools: fromThisPc && chat.terminal !== 'off' })
      .catch((err) => {
        if (turn.controller.signal.aborted) {
          reply.status = 'stopped';
          return;
        }
        reply.status = 'error';
        reply.error = err instanceof ChatError ? err.message : 'chat.err.ai';
        reply.detail = err.detail || err.message || '';
      })
      .finally(() => {
        for (const p of reply.parts) {
          if (p.type === 'thinking') p.done = true;
          if (p.type === 'tool' && (p.status === 'asking' || p.status === 'running')) p.status = 'stopped';
        }
        if (reply.status === 'streaming') reply.status = 'done';
        this.turns.delete(chatId);
        chat.updatedAt = Date.now();
        this.save(chat);
        this.emitNow(chatId, reply);
        this.emit('list');
      });
    return this.get(chatId);
  }

  // Again: the last reply is written anew.
  retry(chatId, { fromThisPc = false } = {}) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new ChatError('chat.err.notFound');
    if (this.turns.has(chatId)) throw new ChatError('chat.err.busy');
    const lastUser = chat.messages.findLastIndex((m) => m.role === 'user');
    if (lastUser < 0) throw new ChatError('chat.err.empty');
    const [said] = chat.messages.splice(lastUser);
    return this.send(chatId, { text: said.text, fromThisPc });
  }

  stopTurn(chatId) {
    const turn = this.turns.get(chatId);
    if (!turn) return false;
    turn.controller.abort();
    if (turn.run) stopRun(turn.run);
    for (const resolve of turn.waiting.values()) resolve('stopped');
    return true;
  }

  // The user's answer to "may I run this?": 'allow', 'always' or 'deny'.
  decide(chatId, toolId, decision, { fromThisPc = false } = {}) {
    if (!fromThisPc) throw new ChatError('term.onlyHere');
    const turn = this.turns.get(chatId);
    const resolve = turn?.waiting.get(toolId);
    if (!resolve) throw new ChatError('chat.err.noQuestion');
    if (decision === 'always') this.update(chatId, { terminal: 'auto' });
    resolve(decision === 'deny' ? 'deny' : 'allow');
    return true;
  }

  // ---------- live updates ----------

  emitSoon(chatId, message) {
    const turn = this.turns.get(chatId);
    if (!turn) return this.emitNow(chatId, message);
    if (turn.timer) return;
    turn.timer = setTimeout(() => {
      turn.timer = null;
      this.emitNow(chatId, message);
    }, EMIT_MS);
  }

  emitNow(chatId, message) {
    const turn = this.turns.get(chatId);
    if (turn?.timer) {
      clearTimeout(turn.timer);
      turn.timer = null;
    }
    this.emit('chat', { chatId, message });
  }

  // ---------- the reply ----------

  async answer(chat, reply, turn, { tools }) {
    const signal = turn.controller.signal;
    const base = localBase(chat.url);
    const apiKey = this.config.localAiAt?.(base)?.apiKey || '';
    const kind = await kindOf(base, { apiKey });
    if (!kind) throw new ChatError('chat.err.down', base);
    const key = `${base} ${chat.model}`;
    let caps = null;
    let options = null;
    if (kind === 'ollama') {
      caps = await capabilities(base, chat.model);
      options = await runOptions(base, chat.model, this.config.loadSettings?.(chat.model) || {});
    }
    // the switches the model takes (Ollama says; the others are tried and remembered)
    let useTools = tools && !this.noTools.has(key) && (!caps || caps.includes('tools'));
    const thinks = caps ? caps.includes('thinking') : true;
    let think = kind === 'ollama' ? (thinks ? chat.think : null) : chat.think ? null : false;
    if (this.noThink.has(key)) think = null;
    reply.terminal = tools ? (useTools ? 'on' : 'unsupported') : 'off';
    const started = Date.now();
    const usage = { input: 0, output: 0, evalMs: 0 };
    for (let step = 0; step < MAX_STEPS; step++) {
      const messages = this.conversation(chat, reply, { tools: useTools, kind });
      const split = new ThinkSplitter();
      let thinkPart = null;
      let textPart = null;
      let thinkText = ''; // this step's thinking (a part once there's more than spaces)
      let thinkFrom = 0;
      const calls = [];
      const on = ({ thinking, content, calls: got }) => {
        let more = thinking || '';
        if (content) {
          const before = split.thinking.length;
          split.push(content);
          more += split.thinking.slice(before);
          if (split.answer.trim() && !textPart) {
            textPart = { type: 'text', text: '', step };
            reply.parts.push(textPart);
          }
          if (textPart) textPart.text = split.answer;
        }
        if (more) {
          thinkFrom ||= Date.now();
          thinkText += more;
          if (!thinkPart && thinkText.trim()) {
            thinkPart = { type: 'thinking', text: '', ms: 0, done: false, step };
            // (before this step's answer, if that began first)
            reply.parts.splice(textPart ? reply.parts.indexOf(textPart) : reply.parts.length, 0, thinkPart);
          }
          if (thinkPart) thinkPart.text = thinkText.trim();
        }
        // the thinking is over once the answer (or a command) begins
        if (thinkPart && !thinkPart.done && (textPart?.text || got.length)) {
          thinkPart.done = true;
          thinkPart.ms = Date.now() - thinkFrom;
        }
        calls.push(...got);
        this.emitSoon(chat.id, reply);
      };
      const ask = { base, model: chat.model, messages, tools: useTools ? [{ type: 'function', function: TERMINAL_TOOL }] : null, think, options, apiKey, keepAlive: keepAliveValue(this.config.data.localKeepAlive), signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_MS)]), on };
      let got;
      try {
        got = await (kind === 'ollama' ? ollamaStep(ask) : openaiStep(ask));
      } catch (err) {
        if (signal.aborted) throw err;
        // a model without tools, or without the thinking switch: once more without them
        const nothingYet = !reply.parts.some((p) => p.step === step);
        if (nothingYet && useTools && err instanceof ChatError && toolsUnsupported(err)) {
          this.noTools.add(key);
          useTools = false;
          reply.terminal = 'unsupported';
          step--;
          continue;
        }
        // (or, for the other apps, a server that refuses the "don't think" field, however it says so)
        if (nothingYet && think !== null && err instanceof ChatError && (thinkUnsupported(err) || (kind !== 'ollama' && think === false && err.status === 400))) {
          this.noThink.add(key);
          think = null;
          step--;
          continue;
        }
        if (err instanceof ChatError) throw err;
        throw new ChatError(/fetch failed|ECONNREFUSED|ECONNRESET|socket/i.test(`${err.message} ${err.cause?.code || ''}`) ? 'chat.err.down' : 'chat.err.ai', err.cause?.code || err.message);
      }
      split.end();
      if (textPart) textPart.text = split.answer.trim() ? split.answer : textPart.text;
      if (thinkPart && !thinkPart.done) {
        thinkPart.done = true;
        thinkPart.ms = Date.now() - thinkFrom;
      }
      // a small model that wrote its command as text instead of making the call
      if (useTools && !calls.length && textPart) {
        const written = textToolCalls(textPart.text, new Set([TERMINAL_TOOL.name]));
        if (written.length) {
          calls.push(...written.map((c) => ({ id: '', name: c.name, args: c.args })));
          textPart.text = '';
        }
      }
      // (an empty text part, a model that wrote only a call, isn't kept)
      if (textPart && !textPart.text.trim()) reply.parts.splice(reply.parts.indexOf(textPart), 1);
      usage.input += got.input;
      usage.output += got.output;
      usage.evalMs += got.evalMs;
      const commands = useTools ? calls.filter((c) => c.name === TERMINAL_TOOL.name && typeof c.args?.command === 'string' && c.args.command.trim()) : [];
      if (!commands.length) break;
      // the commands, one by one, each asked first when it has to be
      for (const c of commands.slice(0, 3)) {
        if (signal.aborted) break;
        await this.command(chat, reply, turn, c, step);
      }
      this.emitNow(chat.id, reply);
    }
    const ms = Date.now() - started;
    const writing = usage.evalMs || ms; // (apps other than Ollama don't say how long the writing took)
    reply.stats = { ms, input: usage.input, output: usage.output, tps: writing > 200 && usage.output ? Math.round((usage.output / (writing / 1000)) * 10) / 10 : 0 };
  }

  // One command the AI asked for: asked, run, its result kept for the AI.
  async command(chat, reply, turn, call, step) {
    const command = String(call.args.command).trim().slice(0, 4000);
    const part = { type: 'tool', id: id(), callId: call.id || '', step, command, why: clip(call.args.why, 300), status: 'asking', output: '', code: null, cwd: chat.cwd || homeDir(), ms: 0, risky: risky(command) };
    reply.parts.push(part);
    if (chat.terminal !== 'auto' || part.risky) {
      this.emitNow(chat.id, reply);
      const answer = await new Promise((resolve) => {
        turn.waiting.set(part.id, resolve);
        setTimeout(() => resolve('deny'), ASK_MS).unref();
      });
      turn.waiting.delete(part.id);
      if (answer === 'stopped') {
        part.status = 'stopped';
        return;
      }
      if (answer === 'deny') {
        part.status = 'denied';
        this.emitNow(chat.id, reply);
        return;
      }
    }
    part.status = 'running';
    this.emitNow(chat.id, reply);
    const runId = `c${id()}`;
    turn.run = runId;
    try {
      const r = await runCommand(command, {
        cwd: startFolder(chat.cwd),
        id: runId,
        timeoutMs: COMMAND_MS,
        onData: (d) => {
          if (part.output.length < SHOWN_OUTPUT) part.output += d;
          this.emitSoon(chat.id, reply);
        },
      });
      part.code = r.exitCode;
      part.ms = r.ms;
      part.status = r.stopped ? 'stopped' : 'done';
      if (r.timedOut) part.output += `\n[stopped after ${COMMAND_MS / 60_000} minutes]`;
      part.cwd = r.cwd;
      chat.cwd = r.cwd;
    } catch (err) {
      part.status = 'done';
      part.code = 1;
      part.output = err.message;
    } finally {
      turn.run = '';
    }
  }

  // The conversation as the AI reads it: the instructions, then every
  // message (the replies with their commands and results; earlier thinking
  // is left out), shortened from the start when it's longer than the AI reads.
  conversation(chat, current, { tools, kind = 'ollama' }) {
    const openai = kind !== 'ollama';
    const out = [{ role: 'system', content: systemPrompt(chat, { tools }) }];
    for (const m of chat.messages) {
      if (m.role === 'user') {
        out.push({ role: 'user', content: m.text });
        continue;
      }
      if (m !== current && m.status === 'error' && !m.parts.length) continue;
      const steps = [...new Set(m.parts.map((p) => p.step))];
      for (const step of steps) {
        const parts = m.parts.filter((p) => p.step === step);
        const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
        const calls = parts.filter((p) => p.type === 'tool' && p.status !== 'asking' && p.status !== 'running');
        if (!text && !calls.length) continue;
        const msg = { role: 'assistant', content: text };
        if (calls.length) {
          // (each protocol its own way: OpenAI's with ids and the arguments as text)
          msg.tool_calls = calls.map((p) =>
            openai
              ? { id: p.callId || p.id, type: 'function', function: { name: TERMINAL_TOOL.name, arguments: JSON.stringify({ command: p.command }) } }
              : { function: { name: TERMINAL_TOOL.name, arguments: { command: p.command } } },
          );
        }
        out.push(msg);
        for (const p of calls) out.push(openai ? { role: 'tool', content: toolResult(p), tool_call_id: p.callId || p.id } : { role: 'tool', content: toolResult(p), tool_name: TERMINAL_TOOL.name });
      }
    }
    // longer than the AI reads at once: the oldest turns go first, then long results are shortened
    const limit = Math.max(4096, Number(this.config.data.localContext) || 16384);
    while (conversationTokens(out) > limit - 1536 && out.filter((m) => m.role === 'user').length > 1) {
      const next = out.findIndex((m, i) => i > 1 && m.role === 'user');
      out.splice(1, next - 1);
    }
    fitContext(out, limit);
    return out;
  }
}

export { ChatError };
