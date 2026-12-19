// The chat: the user talks with a local AI of their choice (any app on this
// PC: Ollama, LM Studio, llama.cpp, Jan…), or with Claude or Gemini online
// (the user's key), and sees it think and answer as it writes. It can use the PC's terminal
// when the user lets it: each command is shown, and asks first (unless the
// user said "always" for that chat; risky commands ask even then).
//
// A chat: { id, title, createdAt, updatedAt, url, model, think, terminal, cwd, messages }
//   terminal: 'off' (no terminal), 'ask' (each command asks), 'auto' (runs them)
// A message: { id, role: 'user', text, at, files? }
//   files: [{ id, name, kind, size }] the user sent with it, in data/chat-files/<chat>/
//   (uploads.js: text and documents go into the message, pictures to a model
//   that sees, and Claude Code gets the files' paths and reads them itself)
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
import { conversationTokens, fitContext, modelTurn, takeHelper, textToolCalls, yieldSlot } from './providers.js';
import { Terminal, homeDir, risky, screenText, shell, stopRun } from './terminal.js';
import { CC_DEFAULT_MODE, CC_MODES, CLAUDE_CODE } from './claudecode.js';
import { BRAIN1 } from './brain1chat.js';
import { claudeReply, cloudModel, geminiReply } from './cloudloop.js';
import { MAX_GIVEN, attachmentText, filesForAi } from './uploads.js';
import { runTool, toolSpecs } from './tools.js';

// A chat with Claude or Gemini (online, with the user's key) and the same
// tools as a local AI's: its model is "claude:<id>" or "gemini:<id>".
export const CLOUD = 'cloud';
const CLOUD_HISTORY = 80; // earlier messages Claude or Gemini reads back
// Claude's and Gemini's errors as a chat says them (a task's words say "the task tries again")
const CHAT_ERRORS = {
  'err.claudeBusy': 'chat.err.claudeBusy',
  'err.claudeOffline': 'chat.err.claudeDown',
  'err.claude': 'chat.err.claudeFailed',
  'err.claudeRefused': 'chat.err.claudeRefused',
  'err.geminiBusy': 'chat.err.geminiBusy',
  'err.geminiOffline': 'chat.err.geminiDown',
  'err.gemini': 'chat.err.geminiFailed',
  'err.geminiRefused': 'chat.err.geminiRefused',
};
const CLOUD_RESULT = 20_000; // of an earlier tool result, what goes back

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
const IMAGE_TURNS = 3; // the user's latest messages whose pictures the AI is shown again

const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

class ChatError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.detail = detail;
  }
}

// ---------- what the AI is told ----------

function systemPrompt(chat, { tools, terminal = null, web = false, browser = false, team = false, cloud = null, pictures = false }) {
  const lines = [
    cloud
      ? `You are ${cloud.provider === 'gemini' ? 'Gemini' : 'Claude'} (${cloud.model}), a helpful, friendly assistant in Agent HQ, an app on the user's own PC. You run online with the user's own ${cloud.provider === 'gemini' ? 'Gemini' : 'Claude'} key; the tools you use (the terminal, Local Web, the browser, the team) run on the user's PC.`
      : `You are a helpful, friendly assistant in Agent HQ, running on the user's own PC with a local AI model (${chat.model}). Nothing leaves the PC.`,
    `Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}. The user's computer: ${os.type()} (${process.platform}), home folder ${homeDir()}.`,
    "Answer in the language the user writes in. Use Markdown when it helps: short paragraphs, lists, code blocks with the language named.",
  ];
  if (web) {
    lines.push("You can look things up in Local Web, the articles downloaded to this PC (an offline Wikipedia and more) and the user's documents: search_local_web to search, read_local_page to read a page. Use it for facts you aren't sure of, and name the page each fact comes from (its title).");
  }
  if (browser) {
    lines.push(
      "You can use the user's Chrome, where they are signed in to their accounts: browser_open opens a page and gives it to you as text, with everything you can click or type into marked [n]; browser_click, browser_type, browser_press, browser_scroll and browser_back work with those numbers (always the newest ones). accounts_list shows their connected accounts, account_api calls a service's API with their key (you never see it).",
      "The user sees each step in the chat. Clicks that send, post, buy or delete something ask the user first. Never type passwords or card numbers: if a site wants a sign-in, ask the user to sign in on the Accounts page.",
    );
  }
  if (pictures) {
    lines.push('You can make pictures with make_picture (the user sees each one in the chat). Make one only when the user asks for a picture, and say in a sentence what you made.');
  }
  if (team) {
    lines.push("You can work with Agent HQ's team of ten agents: team_task gives one of them a task (it runs in their queue, on the local AI or on Claude; say browser: true for work in the user's Chrome and accounts), team_tasks shows what the team does, team_result gives a task's result. Give a task when the user asks for it, or for long work the team does better (research, writing, watching a site); say which agent got it.");
  }
  if (tools) {
    lines.push(
      `You can run commands in the PC's terminal (${shell()}) with the run_command tool, one at a time; you get their output. The user sees every command${chat.terminal === 'auto' ? '' : ' and allows each one before it runs'}.`,
      'Use it when it really helps: to look something up on this PC, check the local AI (for example "ollama list"), or make a change the user asked for. Say in one short sentence what a command does. Prefer commands that only read; never delete, overwrite or install anything unless the user clearly asked for it. There is no keyboard input, so avoid programs that wait for typing.',
      `${shell() === 'PowerShell' ? 'Write PowerShell commands (Windows).' : 'Write bash commands.'} If a command fails, read the error and try a corrected one, or tell the user what went wrong.`,
    );
    // the terminal is shared with the user's Terminal page: where it is, and what ran last
    if (terminal) {
      lines.push(`The terminal is shared with the user, who can type in it too. It is now in the folder ${terminal.cwd}.`);
      const recent = terminal.recent();
      if (recent.length) {
        lines.push(
          'The newest commands in it (the user may ask about them):',
          ...recent.map((r) => `- ${r.by === 'you' ? 'The user ran' : 'You ran'} \`${r.command}\` in ${r.cwd}: exit code ${r.code}${r.output ? `, output ending with:\n${r.output.split('\n').map((l) => `    ${l}`).join('\n')}` : ', no output'}`),
        );
      }
    }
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

// Local Web: the articles downloaded to this PC (and the user's documents), searched and read.
const WEB_TOOLS = [
  {
    name: 'search_local_web',
    description: "Search Local Web: the articles downloaded to this PC (an offline Wikipedia, travel, medical and repair guides…) and the user's own documents. Gives each page's title, address and a snippet.",
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'A few search words' } }, required: ['query'] },
  },
  {
    name: 'read_local_page',
    description: 'Read a page of Local Web by its address (bunker://…, doc:…, lib:…) from search_local_web.',
    parameters: { type: 'object', properties: { address: { type: 'string', description: 'The page address from the search results' } }, required: ['address'] },
  },
];
// The user's Chrome and accounts (browser.js, accounts.js): the chat's own tab.
export const BROWSER_TOOLS = ['browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_press', 'browser_scroll', 'browser_back', 'accounts_list', 'account_api'];
// The team (index.js gives them, as for Claude Code): a task for an agent, what the team does, a task's result.
export const TEAM_TOOLS = ['team_task', 'team_tasks', 'team_result'];
// A picture made in the chat (pictures.js: the image AI on this PC, or Gemini's)
const PICTURE_TOOL = {
  name: 'make_picture',
  description: "Make a picture when the user asks for one (an illustration, a photo-like image, a cover, a logo idea, a social post): it's shown in the chat and kept with the chat's files. Write the prompt in English, as a description of the picture: subject, style, colours, light, composition.",
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What the picture shows, in English, as a description' },
      shape: { type: 'string', enum: ['square', 'portrait', 'landscape', 'tall', 'wide'], description: 'square (posts), portrait, landscape, tall (stories, 9:16), wide (banners, 16:9)' },
    },
    required: ['prompt'],
  },
};
const toolNames = ({ browser = false, team = false, pictures = false } = {}) => new Set([TERMINAL_TOOL.name, ...WEB_TOOLS.map((t) => t.name), ...(browser ? BROWSER_TOOLS : []), ...(team ? TEAM_TOOLS : []), ...(pictures ? [PICTURE_TOOL.name] : [])]);
const toolList = ({ terminal, web, browser = false, team = null, pictures = false }) => [...(terminal ? [TERMINAL_TOOL] : []), ...(web ? WEB_TOOLS : []), ...(browser ? toolSpecs(BROWSER_TOOLS) : []), ...(team || []), ...(pictures ? [PICTURE_TOOL] : [])].map((f) => ({ type: 'function', function: f }));
// (what is kept of a browser call's arguments, for the screen and the conversation)
const cleanArgs = (args) => Object.fromEntries(Object.entries(args && typeof args === 'object' ? args : {}).slice(0, 8).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 2000) : v]));
// (what a model passes as the address, whatever it calls it)
const addressOf = (args) => String(args?.address || args?.ref || args?.url || args?.page || '').trim();

// What the AI reads of a command's result: how it ended, where, and its
// output (the start and the end of a long one).
function toolResult(part) {
  if (part.status === 'denied') return 'The user did not allow this command, so it did not run. Ask or continue without it.';
  if (part.status === 'stopped') return `The command was stopped before it finished.\nOutput so far:\n${clipOutput(part.output)}`;
  const out = clipOutput(screenText(part.output || '')).trim();
  return `Exit code: ${part.code}\nFolder: ${part.cwd}\n${out ? `Output:\n${out}` : '(no output)'}`;
}
// What a step's card gave the AI (a command, a Local Web search or page, the
// browser or the team), and what it was called with: for the conversation.
function partResult(p) {
  if (p.type === 'tool') return toolResult(p);
  if (p.type === 'picture') return p.forModel || (p.status === 'stopped' ? 'It was stopped.' : '');
  if (p.type === 'browser') return p.forModel || (p.status === 'denied' ? 'The user did not allow it.' : 'It was stopped.');
  return p.forModel || '';
}
function argsOf(p) {
  if (p.type === 'tool') return { command: p.command };
  if (p.type === 'picture') return { prompt: p.prompt, shape: p.shape };
  if (p.type === 'web') return p.name === 'search_local_web' ? { query: p.query } : { address: p.address };
  return p.args || {};
}
const callName = (p) => (p.type === 'tool' ? 'run_command' : p.type === 'picture' ? PICTURE_TOOL.name : p.name);
// the kinds of step a reply's tool calls leave
const STEP_KINDS = ['tool', 'web', 'browser', 'picture'];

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
// via(body, signal): ⚡ Power, a helper PC's Ollama answers instead of this
// PC's (pool.chat: the same answer, line by line, over the network).
async function ollamaStep({ base, model, messages, tools, think, options, keepAlive, signal, on, via = null }) {
  const body = { model, messages, stream: true, keep_alive: keepAlive, ...(options ? { options } : {}), ...(tools ? { tools } : {}), ...(think === null ? {} : { think }) };
  const res = via ? await via(body, signal) : await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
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
const visionUnsupported = (err) => /image|vision|multimodal|multi-modal/i.test(err.detail || '') && [400, 422, 500].includes(err.status);

// ---------- the chats ----------

export class Chats extends EventEmitter {
  // cloud: Claude and Gemini for the chat (index.js): { apiKey(p), baseURL(p),
  // model(p, wanted) -> the model to use, count(p, input, output), offline() }
  // pictures: what makes them (pictures.js), for make_picture
  constructor({ dataDir, config, filesDir = '', teamModel = () => '', terminal = null, localWeb = null, claudeCode = null, browser = null, accounts = null, team = null, brain1 = null, cloud = null, pictures = null }) {
    super();
    this.cloud = cloud;
    this.pictures = pictures;
    // the user's Chrome and accounts: the chat's AI uses them in a tab of its own
    this.browser = browser;
    this.team = team; // { tools(): [function specs], call(name, args, { chat }) → { content, isError } }
    this.brain1 = brain1; // Brain 1's chat (brain1chat.js): a chat whose AI is "brain1"
    this.accounts = accounts;
    this.filesDir = filesDir || path.join(dataDir, 'chat-files'); // the files sent in the chats, a folder per chat
    this.claudeCode = claudeCode; // (Claude Code, the chat's other kind of AI: claudecode.js)
    this.pool = null; // (⚡ Power: helper PCs that can write answers too; set by index.js)
    this.localWeb = localWeb; // (Local Web, for the AI's search and reading)
    this.terminal = terminal || new Terminal(); // (the PC's terminal, shared with the Terminal page)
    this.dir = path.join(dataDir, 'chats');
    this.config = config;
    this.teamModel = teamModel;
    this.chats = new Map();
    this.turns = new Map(); // chat id -> { controller, waiting: Map(toolId -> resolve), run }
    this.noTools = new Set(); // "url model" of models that turned out not to take tools
    this.noThink = new Set(); // …and not to take the thinking switch
    this.noVision = new Set(); // …and not to take pictures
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
          for (const p of m.parts || []) if (['tool', 'browser', 'picture'].includes(p.type) && (p.status === 'asking' || p.status === 'running')) p.status = 'stopped';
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

  create({ url, model, think, terminal, web, browser, team, ccMode, ccManifesto } = {}) {
    const now = Date.now();
    const cc = url === CLAUDE_CODE;
    const b1 = url === BRAIN1;
    const online = url === CLOUD;
    const chat = {
      id: id(),
      title: '',
      createdAt: now,
      updatedAt: now,
      url: cc ? CLAUDE_CODE : b1 ? BRAIN1 : online ? CLOUD : localBase(url || this.config.data.localUrl),
      model: (online && !cloudModel(model).provider ? '' : clip(model, 200)) || (cc ? this.claudeCode?.model() : '') || (b1 ? this.brain1?.defaultModel() || 'claude:' : '') || (online ? (this.cloud?.apiKey('claude') || !this.cloud?.apiKey('gemini') ? 'claude:' : 'gemini:') : '') || this.teamModel() || this.config.data.defaultModel || '',
      // Claude Code's own: how much it may do, the manifesto first, its session to go on with
      cc: { mode: CC_MODES.includes(ccMode) ? ccMode : CC_DEFAULT_MODE, manifesto: ccManifesto !== false, session: '', allowed: [] },
      think: think !== false,
      terminal: ['off', 'ask', 'auto'].includes(terminal) ? terminal : 'ask',
      web: web !== false,
      browser: browser !== false,
      team: team !== false,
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
    if (typeof patch.url === 'string' && patch.url.trim()) chat.url = [CLAUDE_CODE, BRAIN1, CLOUD].includes(patch.url) ? patch.url : localBase(patch.url);
    chat.cc ||= { mode: CC_DEFAULT_MODE, manifesto: true, session: '', allowed: [] };
    if (CC_MODES.includes(patch.ccMode)) chat.cc.mode = patch.ccMode;
    if (typeof patch.ccManifesto === 'boolean') chat.cc.manifesto = patch.ccManifesto;
    if (typeof patch.model === 'string' && patch.model.trim()) chat.model = patch.model.trim().slice(0, 200);
    if (typeof patch.think === 'boolean') chat.think = patch.think;
    if (['off', 'ask', 'auto'].includes(patch.terminal)) chat.terminal = patch.terminal;
    if (typeof patch.web === 'boolean') chat.web = patch.web;
    if (typeof patch.browser === 'boolean') chat.browser = patch.browser;
    if (typeof patch.team === 'boolean') chat.team = patch.team;
    this.save(chat);
    this.emit('list');
    this.emit('chat', { chatId, settings: { title: chat.title, url: chat.url, model: chat.model, think: chat.think, terminal: chat.terminal, web: chat.web !== false, browser: chat.browser !== false, team: chat.team !== false, cc: chat.cc } });
    return this.get(chatId);
  }

  remove(chatId) {
    this.stopTurn(chatId);
    this.browser?.release(`chat:${chatId}`).catch(() => {});
    const had = this.chats.delete(chatId);
    try {
      fs.rmSync(path.join(this.dir, `${chatId}.json`), { force: true });
      fs.rmSync(path.join(this.filesDir, chatId), { recursive: true, force: true });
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
  // Whether a message can be sent now (before its files are taken: index.js).
  check(chatId, { text, files = 0 } = {}) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new ChatError('chat.err.notFound');
    if (this.turns.has(chatId)) throw new ChatError('chat.err.busy');
    if (!clip(text, MAX_TEXT).trim() && !files) throw new ChatError('chat.err.empty');
    if (!chat.model) throw new ChatError('chat.err.noModel');
    return chat;
  }

  // files: what the message brings, already in this chat's folder ([{ id, name, kind, size }]).
  send(chatId, { text, files = [], fromThisPc = false } = {}) {
    const given = (Array.isArray(files) ? files : [])
      .filter((f) => f?.id && f?.name)
      .slice(0, MAX_GIVEN)
      .map((f) => ({ id: String(f.id), name: String(f.name), kind: String(f.kind || ''), size: Number(f.size) || 0 }));
    const chat = this.check(chatId, { text, files: given.length });
    const said = clip(text, MAX_TEXT).trim();
    const now = Date.now();
    chat.messages.push({ id: id(), role: 'user', text: said, at: now, fromThisPc, ...(given.length ? { files: given } : {}) });
    if (!chat.title) chat.title = (said || `📎 ${given.map((f) => f.name).join(', ')}`).replace(/\s+/g, ' ').slice(0, 60);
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
    const answered = chat.url === BRAIN1
      ? this.brain1 ? this.brain1.answer(chat, reply, turn, { emit: () => this.emitNow(chatId, reply), emitSoon: () => this.emitSoon(chatId, reply), fromThisPc }) : Promise.reject(new ChatError('chat.err.ai'))
      : chat.url === CLAUDE_CODE
      ? this.claudeCode.answer(chat, reply, turn, { emit: () => this.emitNow(chatId, reply), emitSoon: () => this.emitSoon(chatId, reply), fromThisPc, files: this.filePaths(chat, given), filesDir: given.length ? path.join(this.filesDir, chat.id) : '' })
      : (chat.url === CLOUD ? this.cloudAnswer : this.answer).call(this, chat, reply, turn, { terminal: fromThisPc && chat.terminal !== 'off', web: chat.web !== false && this.hasWeb(), browser: fromThisPc && chat.browser !== false && this.hasBrowser(), team: chat.team !== false && Boolean(this.team), pictures: Boolean(this.pictures?.ready) });
    answered
      .catch((err) => {
        if (turn.controller.signal.aborted) {
          reply.status = 'stopped';
          return;
        }
        reply.status = 'error';
        reply.error = err instanceof ChatError ? err.message : CHAT_ERRORS[err?.key] || err?.key || 'chat.err.ai';
        reply.detail = err.detail || err.message || '';
      })
      .finally(() => {
        yieldSlot(turn); // (stopped or failed too: the model's turn isn't held for this reply any more)
        for (const p of reply.parts) {
          if (p.type === 'thinking') p.done = true;
          if (['tool', 'browser', 'picture'].includes(p.type) && (p.status === 'asking' || p.status === 'running')) p.status = 'stopped';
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
    return this.send(chatId, { text: said.text, files: said.files || [], fromThisPc });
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
    if (this.chats.get(chatId)?.url === CLAUDE_CODE) {
      if (!this.claudeCode?.decide(chatId, toolId, decision)) throw new ChatError('chat.err.noQuestion');
      return true;
    }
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

  // Local Web has something to search (articles, documents or the team library).
  hasWeb() {
    try {
      const o = this.localWeb?.overview?.();
      return Boolean(o && (o.articles || o.documents || o.library));
    } catch {
      return false;
    }
  }

  // Chrome is there (open, or one to start or connect to).
  hasBrowser() {
    const b = this.browser;
    return Boolean(b && (b.connected || b.settings.mode === 'attach' || b.found().length));
  }

  async answer(chat, reply, turn, { terminal: termWanted, web: webWanted, browser: browserWanted = false, team: teamWanted = false, pictures: picturesWanted = false }) {
    const tools = termWanted || webWanted || browserWanted || teamWanted || picturesWanted;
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
    // the team's thinking set to "low": no thinking on this PC's AI, whatever the chat's own switch says
    if (kind === 'ollama' && this.config.data.effort === 'low') think = false;
    if (this.noThink.has(key)) think = null;
    reply.terminal = termWanted ? (useTools ? 'on' : 'unsupported') : 'off';
    reply.tools = tools ? (useTools ? 'on' : 'unsupported') : 'off';
    const names = toolNames({ browser: browserWanted, team: teamWanted, pictures: picturesWanted });
    // the files sent in the chat, as the AI reads them; pictures for a model that sees
    // (Ollama says which do; another app is tried and remembered)
    let vision = caps ? caps.includes('vision') : !this.noVision.has(key);
    const given = await this.givenFiles(chat);
    const started = Date.now();
    const usage = { input: 0, output: 0, evalMs: 0 };
    for (let step = 0; step < MAX_STEPS; step++) {
      const messages = this.conversation(chat, reply, { tools: useTools && termWanted, web: useTools && webWanted, browser: useTools && browserWanted, team: useTools && teamWanted, pictures: useTools && picturesWanted, kind, given, vision });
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
      const ask = { base, model: chat.model, messages, tools: useTools ? toolList({ terminal: termWanted, web: webWanted, browser: browserWanted, team: teamWanted ? this.team.tools() : null, pictures: picturesWanted }) : null, think, options, apiKey, keepAlive: keepAliveValue(this.config.data.localKeepAlive), signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_MS)]), on };
      // ⚡ Power: a helper PC answers this step, when one with this model is
      // free and faster than this PC (Server › ⚡ Power). The commands and
      // Local Web still run here: the helper only writes the answer.
      let helper = kind === 'ollama' && this.pool && !this.noHelper ? takeHelper(chat.model, { label: '💬 Chat' }) : null;
      if (helper) {
        const target = helper.target;
        ask.via = (body, sig) => this.pool.chat(target, body, sig, { label: '💬 Chat' });
      }
      let got;
      try {
        got = await (kind === 'ollama' ? this.localStep(ask, helper, turn) : openaiStep(ask));
        if (helper) reply.pc = helper.pc;
      } catch (err) {
        if (signal.aborted) throw err;
        const nothingYet = !reply.parts.some((p) => p.step === step);
        // the helper couldn't: this PC answers this step after all
        if (helper && nothingYet) {
          helper();
          helper = null;
          this.noHelper = true;
          setTimeout(() => (this.noHelper = false), 60_000).unref?.();
          step--;
          continue;
        }
        // a model without tools, or without the thinking switch: once more without them
        if (nothingYet && useTools && err instanceof ChatError && toolsUnsupported(err)) {
          this.noTools.add(key);
          useTools = false;
          reply.terminal = termWanted ? 'unsupported' : 'off';
          reply.tools = 'unsupported';
          step--;
          continue;
        }
        // (or, for the other apps, a server that refuses the "don't think" field, however it says so)
        // (or an app whose model can't take the pictures: they're named instead)
        if (nothingYet && vision && !caps && err instanceof ChatError && visionUnsupported(err) && messages.some((m) => m.images?.length || Array.isArray(m.content))) {
          this.noVision.add(key);
          vision = false;
          step--;
          continue;
        }
        if (nothingYet && think !== null && err instanceof ChatError && (thinkUnsupported(err) || (kind !== 'ollama' && think === false && err.status === 400))) {
          this.noThink.add(key);
          think = null;
          step--;
          continue;
        }
        if (err instanceof ChatError) throw err;
        throw new ChatError(/fetch failed|ECONNREFUSED|ECONNRESET|socket/i.test(`${err.message} ${err.cause?.code || ''}`) ? 'chat.err.down' : 'chat.err.ai', err.cause?.code || err.message);
      } finally {
        helper?.();
      }
      if (helper) this.pool.count(helper.target, got.output);
      split.end();
      if (textPart) textPart.text = split.answer.trim() ? split.answer : textPart.text;
      if (thinkPart && !thinkPart.done) {
        thinkPart.done = true;
        thinkPart.ms = Date.now() - thinkFrom;
      }
      // a small model that wrote its command as text instead of making the call
      if (useTools && !calls.length && textPart) {
        const written = textToolCalls(textPart.text, names);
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
      // the calls it may make: commands (asked first when they have to be), and Local Web
      const usable = !useTools
        ? []
        : calls.filter((c) =>
            c.name === TERMINAL_TOOL.name
              ? termWanted && typeof c.args?.command === 'string' && c.args.command.trim()
              : c.name === 'search_local_web'
                ? webWanted && String(c.args?.query || '').trim()
                : c.name === 'read_local_page'
                  ? webWanted && addressOf(c.args)
                  : TEAM_TOOLS.includes(c.name)
                    ? teamWanted
                    : c.name === PICTURE_TOOL.name
                      ? picturesWanted && String(c.args?.prompt || '').trim()
                      : browserWanted && BROWSER_TOOLS.includes(c.name),
          );
      if (!usable.length) break;
      for (const c of usable.slice(0, 4)) {
        if (signal.aborted) break;
        if (c.name === TERMINAL_TOOL.name) await this.command(chat, reply, turn, c, step);
        else if (BROWSER_TOOLS.includes(c.name)) await this.browserCall(chat, reply, turn, c, step);
        else if (TEAM_TOOLS.includes(c.name)) await this.teamCall(chat, reply, c, step);
        else if (c.name === PICTURE_TOOL.name) await this.pictureCall(chat, reply, c, step);
        else await this.webCall(chat, reply, c, step);
      }
      this.emitNow(chat.id, reply);
    }
    yieldSlot(turn); // (the model's turn is the next one's: this reply holds it no more)
    const ms = Date.now() - started;
    const writing = usage.evalMs || ms; // (apps other than Ollama don't say how long the writing took)
    reply.stats = { ms, input: usage.input, output: usage.output, tps: writing > 200 && usage.output ? Math.round((usage.output / (writing / 1000)) * 10) / 10 : 0 };
  }

  // A reply from Claude or Gemini (online, with the user's key), with the
  // same tools as a local AI's: the terminal (asked first), Local Web,
  // Chrome (a click that sends asks first) and the team, each a card as it
  // runs. It counts in Claude's or Gemini's day (the Who does it meter), but
  // the day's limit doesn't stop a chat: that limit is for the team's work.
  async cloudAnswer(chat, reply, turn, allowed) {
    const { provider, model: wanted } = cloudModel(chat.model);
    if (!provider || !this.cloud) throw new ChatError('chat.err.noModel');
    const apiKey = this.cloud.apiKey(provider);
    if (!apiKey) throw new ChatError(provider === 'gemini' ? 'chat.err.noGeminiKey' : 'chat.err.noClaudeKey');
    if (this.cloud.offline()) throw new ChatError('chat.err.offline');
    let model;
    try {
      model = await this.cloud.model(provider, wanted);
    } catch (err) {
      throw new ChatError(err.key || 'chat.err.ai', err.detail || err.message);
    }
    if (!model) throw new ChatError('chat.err.noModel');
    reply.model = `${provider}:${model}`;
    const { terminal, web, browser, team, pictures } = allowed;
    const tools = [...(terminal ? [TERMINAL_TOOL] : []), ...(web ? WEB_TOOLS : []), ...(browser ? toolSpecs(BROWSER_TOOLS) : []), ...(team ? this.team.tools() : []), ...(pictures ? [PICTURE_TOOL] : [])];
    reply.terminal = terminal ? 'on' : 'off';
    reply.tools = tools.length ? 'on' : 'off';
    const system = systemPrompt(chat, { tools: terminal, web, browser, team, pictures, terminal: terminal ? this.terminal : null, cloud: { provider, model } });
    const given = await this.givenFiles(chat, { cloud: true });
    const signal = turn.controller.signal;
    const emit = () => this.emitNow(chat.id, reply);
    const emitSoon = () => this.emitSoon(chat.id, reply);
    const run = (call, step) => this.cloudTool(chat, reply, turn, call, step, allowed);
    const count = (input, output) => this.cloud.count(provider, input, output);
    const started = Date.now();
    const known = new Set(tools.map((t) => t.name));
    const usage =
      provider === 'claude'
        ? await claudeReply({ apiKey, baseURL: this.cloud.baseURL(provider), model, system, messages: this.claudeHistory(chat, reply, given, known), tools, think: chat.think !== false, steps: MAX_STEPS, signal, reply, emit, emitSoon, run, count })
        : await geminiReply({ apiKey, baseURL: this.cloud.baseURL(provider), model, system, contents: this.geminiHistory(chat, reply, given), tools, think: chat.think !== false, steps: MAX_STEPS, signal, reply, emit, run, count });
    reply.stats = { ms: Date.now() - started, input: usage.input, output: usage.output, tps: 0, turns: usage.steps };
  }

  // One tool call of Claude or Gemini: run the way a local AI's is (its card,
  // asking first), and what it gave, for the model.
  async cloudTool(chat, reply, turn, call, step, allowed) {
    const args = call.args || {};
    const c = { id: call.id || '', name: call.name, args };
    const before = reply.parts.length;
    if (call.name === TERMINAL_TOOL.name) {
      if (!allowed.terminal) return { content: "The terminal is off in this chat (or the message wasn't sent on the PC itself).", isError: true };
      if (typeof args.command !== 'string' || !args.command.trim()) return { content: 'Give the command to run.', isError: true };
      await this.command(chat, reply, turn, c, step);
    } else if (call.name === 'search_local_web' || call.name === 'read_local_page') {
      if (!allowed.web) return { content: 'Local Web is off in this chat.', isError: true };
      if (call.name === 'search_local_web' ? !String(args.query || '').trim() : !addressOf(args)) return { content: call.name === 'search_local_web' ? 'Give a few search words.' : 'Give the page address from search_local_web.', isError: true };
      await this.webCall(chat, reply, c, step);
    } else if (TEAM_TOOLS.includes(call.name)) {
      if (!allowed.team) return { content: 'The team is off in this chat.', isError: true };
      await this.teamCall(chat, reply, c, step);
    } else if (call.name === PICTURE_TOOL.name) {
      if (!allowed.pictures) return { content: "Nothing can make pictures here: there's no image AI on this PC and no Gemini key.", isError: true };
      if (!String(args.prompt || '').trim()) return { content: 'Describe the picture in prompt.', isError: true };
      await this.pictureCall(chat, reply, c, step);
    } else if (BROWSER_TOOLS.includes(call.name)) {
      if (!allowed.browser) return { content: "Chrome is off in this chat (or the message wasn't sent on the PC itself).", isError: true };
      await this.browserCall(chat, reply, turn, c, step);
    } else return { content: `There is no tool called ${call.name}.`, isError: true };
    const part = reply.parts[before];
    this.emitNow(chat.id, reply);
    return part ? { content: clip(partResult(part), 60_000) || '(empty)', isError: part.status === 'error' } : { content: '(nothing happened)', isError: true };
  }

  // The chat so far as Claude reads it: the user's messages (their files'
  // text, and the pictures of the newest few), and every reply's steps with
  // their tool calls and results, whoever wrote them (a local AI, Claude or
  // Gemini). Earlier thinking is left out. A call of a tool this chat no
  // longer offers is told as text instead.
  claudeHistory(chat, current, given, known) {
    const out = [];
    const add = (role, blocks) => {
      if (!blocks.length) return;
      const last = out.at(-1);
      if (last?.role === role) last.content.push(...blocks);
      else out.push({ role, content: blocks });
    };
    const toolId = (p) => (/^[\w-]{1,64}$/.test(p.callId || '') ? p.callId : `hq_${p.id}`);
    const messages = chat.messages.filter((m) => m !== current && m.id !== current.id).slice(-CLOUD_HISTORY);
    const withPictures = messages.filter((m) => m.role === 'user' && given?.get(m.id)?.some((p) => p.kind === 'image')).slice(-IMAGE_TURNS);
    for (const m of messages) {
      if (m.role === 'user') {
        const parts = given?.get(m.id) || [];
        const shown = withPictures.includes(m) ? parts.filter((p) => p.kind === 'image') : [];
        const unseen = parts.filter((p) => p.kind === 'image' && !shown.includes(p)).map((p) => p.name);
        const text = `${m.text || '(The user sent only files.)'}${attachmentText(parts.filter((p) => p.kind === 'text' || p.kind === 'listed'))}${unseen.length ? `\n\n(Pictures shown earlier in the chat: ${unseen.join(', ')}.)` : ''}`;
        add('user', [...shown.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data: p.base64 } })), { type: 'text', text }]);
        continue;
      }
      if (m.status === 'error' && !m.parts.length) continue;
      for (const step of [...new Set(m.parts.map((p) => p.step ?? 0))]) {
        const parts = m.parts.filter((p) => (p.step ?? 0) === step);
        const calls = parts.filter((p) => STEP_KINDS.includes(p.type) && p.status !== 'asking' && p.status !== 'running');
        const told = calls.filter((p) => !known.has(callName(p))).map((p) => `(Earlier: ${callName(p)} ${JSON.stringify(argsOf(p)).slice(0, 300)} gave: ${clip(partResult(p), 1500)})`);
        const text = [...parts.filter((p) => p.type === 'text').map((p) => p.text), ...told].join('\n').trim();
        const used = calls.filter((p) => known.has(callName(p)));
        add('assistant', [...(text ? [{ type: 'text', text }] : []), ...used.map((p) => ({ type: 'tool_use', id: toolId(p), name: callName(p), input: argsOf(p) }))]);
        if (used.length) add('user', used.map((p) => ({ type: 'tool_result', tool_use_id: toolId(p), content: clip(partResult(p), CLOUD_RESULT) || '(empty)' })));
      }
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }

  // …and as Gemini reads it: the same, with earlier tool steps told as text
  // (a call Gemini didn't write itself would need its thought signature).
  geminiHistory(chat, current, given) {
    const out = [];
    const add = (role, parts) => {
      if (!parts.length) return;
      const last = out.at(-1);
      if (last?.role === role) last.parts.push(...parts);
      else out.push({ role, parts });
    };
    const messages = chat.messages.filter((m) => m !== current && m.id !== current.id).slice(-CLOUD_HISTORY);
    const withPictures = messages.filter((m) => m.role === 'user' && given?.get(m.id)?.some((p) => p.kind === 'image')).slice(-IMAGE_TURNS);
    for (const m of messages) {
      if (m.role === 'user') {
        const parts = given?.get(m.id) || [];
        const shown = withPictures.includes(m) ? parts.filter((p) => p.kind === 'image') : [];
        const unseen = parts.filter((p) => p.kind === 'image' && !shown.includes(p)).map((p) => p.name);
        const text = `${m.text || '(The user sent only files.)'}${attachmentText(parts.filter((p) => p.kind === 'text' || p.kind === 'listed'))}${unseen.length ? `\n\n(Pictures shown earlier in the chat: ${unseen.join(', ')}.)` : ''}`;
        add('user', [{ text }, ...shown.map((p) => ({ inlineData: { mimeType: p.mime || 'image/png', data: p.base64 } }))]);
        continue;
      }
      if (m.status === 'error' && !m.parts.length) continue;
      const lines = [];
      for (const p of m.parts) {
        if (p.type === 'text' && p.text.trim()) lines.push(p.text);
        else if (STEP_KINDS.includes(p.type) && p.status !== 'asking' && p.status !== 'running') lines.push(`(Earlier step: ${callName(p)} ${JSON.stringify(argsOf(p)).slice(0, 300)} gave: ${clip(partResult(p), 1500)})`);
      }
      if (lines.length) add('model', [{ text: lines.join('\n\n') }]);
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }

  // One step on Ollama. On this PC's Ollama one model is in memory at a
  // time (providers.js: modelTurn): the step waits for this model's turn
  // (the other models leave memory first), and the reply keeps the turn
  // between its steps. A helper PC's answer doesn't need it.
  async localStep(ask, helper, owner) {
    if (helper) return ollamaStep(ask);
    const release = await modelTurn(ask.model, { base: ask.base, signal: ask.signal, owner, label: '💬 Chat', keep: true });
    try {
      return await ollamaStep(ask);
    } finally {
      release();
    }
  }

  // A search or a page in Local Web for the AI (it only reads: nothing is asked).
  async webCall(chat, reply, call, step) {
    const search = call.name === 'search_local_web';
    const part = { type: 'web', id: id(), callId: call.id || '', step, name: call.name, query: search ? String(call.args.query).trim().slice(0, 300) : '', address: search ? '' : addressOf(call.args).slice(0, 600), status: 'running', results: [], title: '', forModel: '' };
    reply.parts.push(part);
    this.emitNow(chat.id, reply);
    try {
      if (search) {
        const { results } = this.localWeb.search(part.query, { source: 'all' });
        part.results = results.slice(0, 8).map((r) => ({ title: r.title, ref: r.ref, site: r.site, source: r.source || '', kind: r.kind }));
        part.forModel = this.localWeb.searchText(part.query);
      } else {
        const page = await this.localWeb.read(part.address);
        part.title = page?.title || '';
        part.forModel = page ? this.localWeb.pageText(page) : `There is no page "${part.address}" in Local Web. Search first with search_local_web.`;
        if (page) part.address = page.ref;
      }
    } catch (err) {
      part.forModel = `Local Web couldn't do that: ${err.message}`;
    }
    part.status = 'done';
  }

  // A step in the user's Chrome (or with their accounts), in the chat's own
  // tab: shown as it goes; a click that sends, buys or deletes asks first.
  async browserCall(chat, reply, turn, call, step) {
    const part = { type: 'browser', id: id(), callId: call.id || '', step, name: call.name, args: cleanArgs(call.args), status: 'running', title: '', url: '', note: '', question: '', forModel: '' };
    reply.parts.push(part);
    this.emitNow(chat.id, reply);
    const approve = async (question) => {
      part.status = 'asking';
      part.question = clip(question, 600);
      this.emitNow(chat.id, reply);
      const answer = await new Promise((resolve) => {
        turn.waiting.set(part.id, resolve);
        setTimeout(() => resolve('deny'), ASK_MS).unref();
      });
      turn.waiting.delete(part.id);
      part.status = answer === 'stopped' ? 'stopped' : answer === 'deny' ? 'denied' : 'running';
      this.emitNow(chat.id, reply);
      return part.status === 'running';
    };
    const ctx = {
      chrome: this.browser ? this.browser.session(`chat:${chat.id}`, { label: `💬 ${chat.title || 'Chat'}`, approve }) : null,
      accounts: this.accounts,
      policy: this.browser?.settings.policy || 'ask',
      approve,
      signal: turn.controller.signal,
    };
    const out = await runTool(call.name, part.args, ctx);
    part.forModel = out.content;
    const page = /^Page: (.*)\nURL: (.*)$/m.exec(out.content);
    if (page) {
      part.title = clip(page[1], 200);
      part.url = clip(page[2], 600);
    }
    const first = out.content.split('\n')[0];
    if (/^(Clicked|Typed|Chose|Pressed|Scrolled|Went back|Closed|Back at)/.test(first)) part.note = clip(first, 300);
    if (part.status === 'running') part.status = out.is_error ? 'error' : 'done';
    if (out.is_error) part.note = clip(out.content.replace(/^Error: /, ''), 300);
  }

  // The team (a task for an agent, what the team does, a result): shown as a
  // step card like the browser's, and kept in the conversation the same way.
  async teamCall(chat, reply, call, step) {
    const part = { type: 'browser', id: id(), callId: call.id || '', step, name: call.name, args: cleanArgs(call.args), status: 'running', title: '', url: '', note: '', question: '', forModel: '' };
    reply.parts.push(part);
    this.emitNow(chat.id, reply);
    let out;
    try {
      out = await this.team.call(call.name, part.args, { chat });
    } catch (err) {
      out = { content: `Error: ${err.message}`, isError: true };
    }
    part.forModel = clip(String(out.content || ''), 20_000);
    if (call.name === 'team_task') part.title = clip(part.forModel.split('\n')[0], 200);
    part.status = out.isError ? 'error' : 'done';
    if (out.isError) part.note = clip(part.forModel.replace(/^Error: /, ''), 300);
  }

  // A picture the AI asked for: made (the image AI on this PC, or Gemini),
  // kept with the chat's files, and shown in the chat as it comes.
  async pictureCall(chat, reply, call, step) {
    const shape = ['square', 'portrait', 'landscape', 'tall', 'wide'].includes(call.args?.shape) ? call.args.shape : 'square';
    const part = { type: 'picture', id: id(), callId: call.id || '', step, prompt: clip(String(call.args?.prompt || ''), 1500), shape, status: 'running', file: null, model: '', note: '', forModel: '' };
    reply.parts.push(part);
    this.emitNow(chat.id, reply);
    try {
      const [pic] = await this.pictures.generate({ prompt: part.prompt, shape, count: 1 });
      const fileId = id();
      const name = `${(part.prompt.split(/[,.]/)[0].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'picture').slice(0, 40)}.${pic.ext || 'png'}`;
      const dir = path.join(this.filesDir, chat.id);
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, `${fileId}--${name}`), pic.png);
      part.file = { id: fileId, name, kind: 'image', size: pic.png.length, width: pic.width, height: pic.height };
      part.model = pic.model || '';
      part.status = 'done';
      part.forModel = `Made the picture ${name}${pic.width ? ` (${pic.width}×${pic.height})` : ''}${pic.model ? ` with ${pic.model}` : ''}; the user sees it in the chat.`;
    } catch (err) {
      part.status = 'error';
      part.note = clip(err.detail || err.message, 300);
      part.forModel = `The picture couldn't be made (${part.note || err.message}). Say so, and offer to describe it instead.`;
    }
  }

  // One command the AI asked for: asked, run, its result kept for the AI.
  async command(chat, reply, turn, call, step) {
    const command = String(call.args.command).trim().slice(0, 4000);
    const part = { type: 'tool', id: id(), callId: call.id || '', step, command, why: clip(call.args.why, 300), status: 'asking', output: '', code: null, cwd: this.terminal.cwd, ms: 0, risky: risky(command) };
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
    part.cwd = this.terminal.cwd;
    this.emitNow(chat.id, reply);
    const runId = `c${id()}`;
    turn.run = runId;
    part.termId = runId; // (its line in the Terminal page)
    try {
      const r = await this.terminal.run(command, {
        by: 'chat',
        chatId: chat.id,
        chatTitle: chat.title,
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
    } catch (err) {
      part.status = 'done';
      part.code = 1;
      part.output = err.message;
    } finally {
      turn.run = '';
    }
  }

  // Where a message's files are, for Claude Code (it reads them itself).
  filePaths(chat, files) {
    return (files || []).map((f) => path.join(this.filesDir, chat.id, `${f.id}--${f.name}`));
  }

  // The files of the chat's messages as the AI reads them: message id ->
  // [{ name, kind: 'text'|'image'|'listed', ... }] (uploads.js; each
  // message's text within about half of what the AI reads at once).
  async givenFiles(chat, { cloud = false } = {}) {
    const out = new Map();
    const limit = Math.max(4096, Number(this.config.data.localContext) || 16384);
    // (Claude and Gemini read far more at once than a model on this PC)
    const maxText = cloud ? 150_000 : Math.min(150_000, Math.floor(limit * 3.2 * 0.5));
    for (const m of chat.messages) {
      if (m.role !== 'user' || !m.files?.length) continue;
      try {
        out.set(m.id, await filesForAi([{ dir: this.filesDir, box: chat.id, ids: m.files.map((f) => f.id) }], { maxText }));
      } catch {
        out.set(m.id, m.files.map((f) => ({ name: f.name, kind: 'listed', note: "couldn't be read" })));
      }
    }
    return out;
  }

  // The conversation as the AI reads it: the instructions, then every
  // message (the replies with their commands and results; earlier thinking
  // is left out), shortened from the start when it's longer than the AI reads.
  conversation(chat, current, { tools, web = false, browser = false, team = false, pictures = false, kind = 'ollama', given = null, vision = false }) {
    const openai = kind !== 'ollama';
    const out = [{ role: 'system', content: systemPrompt(chat, { tools, web, browser, team, pictures, terminal: tools ? this.terminal : null }) }];
    // (the pictures of the user's latest few messages with pictures: older ones are only named)
    const withPictures = chat.messages.filter((m) => m.role === 'user' && given?.get(m.id)?.some((p) => p.kind === 'image')).slice(-IMAGE_TURNS);
    for (const m of chat.messages) {
      if (m.role === 'user') {
        const parts = given?.get(m.id) || [];
        if (!parts.length) {
          out.push({ role: 'user', content: m.text });
          continue;
        }
        const pictures = parts.filter((p) => p.kind === 'image');
        const shown = vision && withPictures.includes(m) ? pictures : [];
        const unseen = pictures.filter((p) => !shown.includes(p)).map((p) => p.name);
        const note = unseen.length
          ? `\n\n(${vision ? 'Pictures shown earlier in the chat' : "Pictures the user sent that this model can't see"}: ${unseen.join(', ')}.${vision ? '' : ' Say so if they matter.'})`
          : '';
        const text = `${m.text || '(The user sent only files.)'}${attachmentText(parts.filter((p) => p.kind === 'text' || p.kind === 'listed'))}${shown.length ? `\n\n(Pictures attached: ${shown.map((p) => p.name).join(', ')})` : ''}${note}`;
        // (the pictures go as Ollama's "images" here; the OpenAI way, after the fitting below)
        out.push({ role: 'user', content: text, ...(shown.length ? { images: shown.map((p) => p.base64), mimes: shown.map((p) => p.mime) } : {}) });
        continue;
      }
      if (m !== current && m.status === 'error' && !m.parts.length) continue;
      const steps = [...new Set(m.parts.map((p) => p.step))];
      for (const step of steps) {
        const parts = m.parts.filter((p) => p.step === step);
        const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
        // the calls that were made (a command, a Local Web search or page), each with what it gave
        const calls = parts
          .filter((p) => STEP_KINDS.includes(p.type) && p.status !== 'asking' && p.status !== 'running')
          .map((p) =>
            p.type === 'tool'
              ? { p, name: TERMINAL_TOOL.name, args: { command: p.command }, result: toolResult(p) }
              : { p, name: callName(p), args: argsOf(p), result: partResult(p) },
          );
        if (!text && !calls.length) continue;
        const msg = { role: 'assistant', content: text };
        if (calls.length) {
          // (each protocol its own way: OpenAI's with ids and the arguments as text)
          msg.tool_calls = calls.map((c) =>
            openai
              ? { id: c.p.callId || c.p.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }
              : { function: { name: c.name, arguments: c.args } },
          );
        }
        out.push(msg);
        for (const c of calls) out.push(openai ? { role: 'tool', content: c.result, tool_call_id: c.p.callId || c.p.id } : { role: 'tool', content: c.result, tool_name: c.name });
      }
    }
    // longer than the AI reads at once: the oldest turns go first, then long results are shortened
    const limit = Math.max(4096, Number(this.config.data.localContext) || 16384);
    while (conversationTokens(out) > limit - 1536 && out.filter((m) => m.role === 'user').length > 1) {
      const next = out.findIndex((m, i) => i > 1 && m.role === 'user');
      out.splice(1, next - 1);
    }
    fitContext(out, limit);
    // pictures: Ollama takes them as "images"; the OpenAI protocol as parts of the message
    for (const m of out) {
      if (!m.images) continue;
      const { images, mimes } = m;
      delete m.mimes;
      if (openai) {
        delete m.images;
        m.content = [{ type: 'text', text: m.content }, ...images.map((b64, i) => ({ type: 'image_url', image_url: { url: `data:${mimes[i] || 'image/png'};base64,${b64}` } }))];
      }
    }
    return out;
  }
}

export { ChatError };
