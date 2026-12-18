// Brain 1's chat (the Chat's "🧠 Brain 1"): Agent HQ's own brain, on Claude
// or Gemini with the user's key, in a chat that sees everything Agent HQ is
// doing. It looks with the hq_* tools (index.js gives them: every screen's
// facts and checks, the tasks, one task in full, the live feed, the studio)
// and answers plainly: what's happening, what got done, what's stuck and
// why, how the money side does, what to do next. It can hand the team work
// with team_task when the user asks.
//
// A chat's model is "claude:<model>" or "gemini:<model>" (or just the
// provider, for Brain 1's own model). Each step counts in Brain 1's day
// (coach.js count), but a chat isn't stopped by Brain 1's limit of calls:
// that limit is for the checks Brain 1 does by itself.

import { CLAUDE_MODEL } from './config.js';
import { geminiDefault } from './coach.js';
import { geminiResults, geminiStep, shrinkGemini } from './gemini.js';
import { claudeError, geminiError } from './providers.js';

export const BRAIN1 = 'brain1';
const STEPS = 14;
const MAX_TOKENS = 16_000;
const HISTORY = 30; // earlier messages read back
let anthropicSdk = null;
const claudeSdk = async () => (anthropicSdk ||= (await import('@anthropic-ai/sdk')).default);
const id = () => Math.random().toString(36).slice(2, 14);
const clip = (v, n) => String(v ?? '').slice(0, n);

export class Brain1Error extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = detail;
  }
}

// "claude:claude-opus-5-5" -> { provider: 'claude', model: 'claude-opus-5-5' }
export function brain1Model(value) {
  const m = String(value || '').match(/^(claude|gemini)(?::(.*))?$/);
  return m ? { provider: m[1], model: (m[2] || '').trim() } : { provider: '', model: '' };
}

export class Brain1Chat {
  // tools(): the hq_* and team tools' specs ({ name, description, schema });
  // call(name, args, { chat }): their answer ({ content, isError })
  constructor({ config, coach, tools, call, languageName = () => 'English', overview = async () => '' }) {
    this.config = config;
    this.coach = coach;
    this.tools = tools;
    this.call = call;
    this.languageName = languageName;
    this.overview = overview;
    this.refuses = new Set(); // Claude models that took no adaptive thinking
  }

  keys() {
    return { claude: Boolean(this.config.data.coachClaudeKey), gemini: Boolean(this.config.data.coachGeminiKey) };
  }

  // The provider a new Brain 1 chat starts on: Brain 1's own, else the one with a key.
  defaultModel() {
    const k = this.keys();
    const coach = this.config.data.coach || {};
    if (coach.provider && k[coach.provider]) return `${coach.provider}:${coach.model || ''}`;
    if (k.claude) return 'claude:';
    if (k.gemini) return 'gemini:';
    return 'claude:';
  }

  // The models a chat can pick (each provider with a key), for the Chat's list.
  async choices() {
    const k = this.keys();
    const out = [];
    for (const p of ['claude', 'gemini']) {
      if (!k[p]) continue;
      out.push(`${p}:${await this.modelFor(p, '').catch(() => '')}`);
      const listed = (this.coach.lists[p]?.models || []).slice(0, 8).map((m) => `${p}:${m.id}`);
      for (const m of listed) if (!out.includes(m)) out.push(m);
    }
    return out;
  }

  // The model to use: the chat's, else Brain 1's when it's on that
  // provider, else the team's work model, else the newest (Gemini: from the
  // account's list).
  async modelFor(provider, wanted) {
    if (wanted) return wanted;
    const coach = this.config.data.coach || {};
    if (coach.provider === provider && coach.model) return coach.model;
    const work = this.config.workSettings(provider).model;
    if (work) return work;
    if (provider === 'claude') return CLAUDE_MODEL;
    return geminiDefault(await this.coach.models('gemini'));
  }

  // What Brain 1 is told: who it is, what Agent HQ is, how to answer, and a first look.
  async system() {
    const today = new Date().toLocaleString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const look = await this.overview().catch(() => '');
    return [
      "You are Brain 1, Agent HQ's own brain, in a chat with its owner. Agent HQ runs on the owner's PC: ten AI agents (Nova researcher, Atlas market analyst, Quill writer, Byte engineer, Echo marketer, Sage team lead, Pixel designer, Ledger finance, Scout news, Hermes assistant) work on the owner's tasks around the clock on a local AI model (Ollama or another local AI app), or on Claude or Gemini when chosen. It has a Money engine (each agent works an online-income sector on a schedule, and a studio that makes short videos and posts them to the owner's Instagram, TikTok or YouTube), a Research Lab, missions, training, Local Web, the owner's Chrome and accounts, a server for other devices and ⚡ Power (other PCs lending their power).",
      "Your job here: see everything that's going on and tell the owner plainly what is happening, what got done, what is stuck or failing and why, how the money side is doing, and what to do next. Look before you answer: the hq_* tools read Agent HQ's live state (hq_overview first when you need the whole picture; hq_screen for a screen's facts and checks; hq_tasks and hq_task for the work; hq_activity for the newest steps; hq_studio for the videos and posts). Never guess numbers or invent facts: say what you looked at.",
      'When asked for a report (or "what\'s going on"), use these sections: **Summary** (3 lines), **Done**, **Running now**, **Problems** (each with its cause and the fix in the app, most important first; "None" if none), **Money**, **Next steps** (numbered and concrete). Name agents, tasks (title and id), models and numbers. Keep it tight: no filler.',
      "You may hand the team work with team_task (an agent, the task, and who does it: the local AI, Claude or Gemini), but only when the owner asks for it or clearly agrees; then say which agent got it and why. team_result reads a task's result.",
      `Write in ${this.languageName()}, in Markdown. Now: ${today}.`,
      look ? `A first look at Agent HQ right now (the tools give more):\n${clip(look, 12_000)}` : '',
    ].filter(Boolean).join('\n\n');
  }

  // The earlier turns of this chat, as plain text: the user's messages and Brain 1's answers.
  history(chat, reply) {
    const out = [];
    for (const m of chat.messages.slice(-HISTORY)) {
      if (m === reply || m.id === reply.id) continue;
      const text = m.role === 'user' ? m.text || '' : (m.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
      if (!text.trim()) continue;
      const role = m.role === 'user' ? 'user' : 'assistant';
      if (out.at(-1)?.role === role) out.at(-1).text += `\n\n${text}`;
      else out.push({ role, text });
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }

  // A tool call as a step card (the browser's card: its name, what it got).
  async tool(chat, reply, turn, step, name, args, emit) {
    const part = { type: 'browser', id: id(), callId: '', step, name, args: Object.fromEntries(Object.entries(args || {}).slice(0, 8)), status: 'running', title: '', url: '', note: '', question: '', forModel: '' };
    reply.parts.push(part);
    emit();
    let out;
    try {
      out = await this.call(name, args || {}, { chat, signal: turn.controller.signal });
    } catch (err) {
      out = { content: `Error: ${err.message}`, isError: true };
    }
    part.forModel = clip(out.content || '', 40_000);
    part.title = clip(part.forModel.split('\n')[0].replace(/^#+\s*/, ''), 160);
    part.status = out.isError ? 'error' : 'done';
    if (out.isError) part.note = clip(part.forModel.replace(/^Error: /, ''), 300);
    emit();
    return { content: part.forModel || '(empty)', isError: Boolean(out.isError), image: out.image || null };
  }

  async answer(chat, reply, turn, { emit, emitSoon }) {
    const { provider, model: wanted } = brain1Model(chat.model);
    if (!provider) throw new Brain1Error('b1.noProvider');
    if (!this.keys()[provider]) throw new Brain1Error(provider === 'gemini' ? 'b1.noGeminiKey' : 'b1.noClaudeKey');
    if (this.config.data.offline) throw new Brain1Error('b1.offline');
    let model;
    try {
      model = await this.modelFor(provider, wanted);
    } catch (err) {
      throw geminiError(err);
    }
    reply.model = `${provider}:${model}`;
    const started = Date.now();
    const usage = { input: 0, output: 0, steps: 0 };
    const count = (input, output) => {
      usage.input += input;
      usage.output += output;
      usage.steps += 1;
      this.coach.count({ calls: 1, input, output });
    };
    const tools = this.tools();
    const system = await this.system();
    const history = this.history(chat, reply);
    if (provider === 'claude') await this.claude({ chat, reply, turn, model, system, history, tools, emit, emitSoon, count });
    else await this.gemini({ chat, reply, turn, model, system, history, tools, emit, count });
    reply.stats = { ms: Date.now() - started, input: usage.input, output: usage.output, tps: 0, turns: usage.steps };
  }

  async claude({ chat, reply, turn, model, system, history, tools, emit, emitSoon, count }) {
    const Anthropic = await claudeSdk();
    const client = new Anthropic({ apiKey: this.config.data.coachClaudeKey, ...(this.coach.urls.claude ? { baseURL: this.coach.urls.claude } : {}), timeout: 10 * 60_000, maxRetries: 2 });
    const messages = history.map((h) => ({ role: h.role, content: [{ type: 'text', text: h.text }] }));
    const specs = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
    for (let step = 0; step < STEPS; step++) {
      const final = step === STEPS - 1;
      const thinking = this.refuses.has(model) ? null : { type: 'adaptive' };
      const params = { model, max_tokens: MAX_TOKENS, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages, ...(specs.length ? { tools: specs, ...(final ? { tool_choice: { type: 'none' } } : {}) } : {}), ...(thinking ? { thinking } : {}) };
      let think = null;
      let text = null;
      let res;
      try {
        const stream = client.messages.stream(params, { signal: turn.controller.signal });
        stream.on('thinking', (delta) => {
          if (!think) reply.parts.push((think = { type: 'thinking', text: '', done: false, ms: 0, at: Date.now() }));
          think.text += delta;
          emitSoon();
        });
        stream.on('text', (delta) => {
          if (think && !think.done) {
            think.done = true;
            think.ms = Date.now() - think.at;
          }
          if (!text) reply.parts.push((text = { type: 'text', text: '' }));
          text.text += delta;
          emitSoon();
        });
        res = await stream.finalMessage();
      } catch (err) {
        if (turn.controller.signal.aborted) throw err;
        // a model that takes no adaptive thinking: asked again without it
        if (thinking && err instanceof Anthropic.BadRequestError && /thinking/i.test(err.message)) {
          this.refuses.add(model);
          for (const p of [think, text]) if (p) reply.parts.splice(reply.parts.indexOf(p), 1);
          step--;
          continue;
        }
        throw claudeError(Anthropic, err);
      }
      if (think) think.done = true;
      const u = res.usage || {};
      count((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.output_tokens || 0);
      const blocks = res.content || [];
      const said = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (said && !text) reply.parts.push((text = { type: 'text', text: said }));
      else if (text) text.text = said || text.text;
      if (text && !text.text.trim()) reply.parts.splice(reply.parts.indexOf(text), 1);
      messages.push({ role: 'assistant', content: blocks });
      const calls = blocks.filter((b) => b.type === 'tool_use');
      emit();
      if (!calls.length) {
        if (res.stop_reason === 'refusal') throw new Brain1Error('err.claudeRefused');
        return;
      }
      const results = [];
      for (const c of calls) {
        if (turn.controller.signal.aborted) return;
        const out = await this.tool(chat, reply, turn, step, c.name, c.input, emit);
        results.push({ type: 'tool_result', tool_use_id: c.id, content: out.content, ...(out.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
    }
  }

  async gemini({ chat, reply, turn, model, system, history, tools, emit, count }) {
    const contents = history.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] }));
    for (let step = 0; step < STEPS; step++) {
      const final = step === STEPS - 1;
      shrinkGemini(contents);
      let res;
      try {
        res = await geminiStep({ apiKey: this.config.data.coachGeminiKey, baseURL: this.coach.urls.gemini, model, system, contents, tools, final, signal: turn.controller.signal });
      } catch (err) {
        if (turn.controller.signal.aborted) throw err;
        throw geminiError(err);
      }
      count(res.input, res.output);
      if (res.thought) reply.parts.push({ type: 'thinking', text: res.thought, done: true, ms: 0 });
      if (res.text.trim()) reply.parts.push({ type: 'text', text: res.text });
      contents.push(res.content);
      emit();
      if (!res.calls.length || final) {
        if (!res.text.trim() && !reply.parts.some((p) => p.type === 'text')) throw new Brain1Error('err.geminiRefused', res.finish);
        return;
      }
      const results = [];
      for (const c of res.calls) {
        if (turn.controller.signal.aborted) return;
        const out = await this.tool(chat, reply, turn, step, c.name, c.args, emit);
        results.push({ id: c.id, name: c.name, content: out.content, error: out.isError, image: out.image });
      }
      contents.push(geminiResults(results));
    }
  }
}
