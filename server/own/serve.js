// Brain 3: our own AI as a local AI of its own, once it has read 10 million
// tokens. It answers the way the OpenAI API does, at /own/v1 on Agent HQ's
// address, so Agent HQ's Chat, and any program on this PC that can talk to
// a local AI that way (as to LM Studio or llama.cpp), can use it:
//
//   GET  /own/v1/models             -> { data: [{ id: 'our-own-ai' }] }
//   POST /own/v1/chat/completions   { messages, stream?, max_tokens?, temperature? }
//
// It answers the last message written to it, the way it learned the team's
// tasks are answered, after the conversation so far (as much of it as fits
// in what it can see). It's small: no tools, no thinking, a short answer.
// Before it is Brain 3, it says how far it is.

import crypto from 'node:crypto';
import { BRAIN3_TOKENS } from './index.js';

export const OWN_MODEL = 'our-own-ai';

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const oops = (res, status, message, type = 'invalid_request_error') => json(res, status, { error: { message, type } });

// The text of a message (a string, or OpenAI's list of parts).
export function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : p?.type === 'text' ? p.text || '' : '')).join('\n');
  return '';
}

// The conversation before the last message: [{ q, a }], each a user's
// message and the answer to it (the newest 8; the system message aside).
export function turnsOf(messages) {
  const list = (Array.isArray(messages) ? messages : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant'));
  let last = list.length - 1;
  while (last >= 0 && list[last].role !== 'user') last--;
  const turns = [];
  for (let i = 0; i < last; i++) {
    if (list[i].role !== 'user') continue;
    const reply = list[i + 1]?.role === 'assistant' ? textOf(list[i + 1].content).trim() : '';
    const q = textOf(list[i].content).trim();
    if (q) turns.push({ q, a: reply });
  }
  return turns.slice(-8);
}

// What it's asked: the last thing the user wrote.
export function promptOf(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.role === 'user') {
      const text = textOf(list[i].content).trim();
      if (text) return text;
    }
  }
  return '';
}

export async function serveOwn(req, res, url, { own, readJson }) {
  const route = url.pathname.replace(/^\/own\/v1/, '').replace(/\/+$/, '');
  const notYet = () => {
    const tokens = own.mindView?.tokens || 0;
    return oops(res, 503, own.enabled
      ? `Our own AI becomes Brain 3 once it has read ${BRAIN3_TOKENS.toLocaleString('en')} tokens; it has read ${tokens.toLocaleString('en')}.`
      : 'Our own AI is switched off (Agent HQ › Training › Our own AI).', 'not_ready');
  };
  if (route === '/models' && req.method === 'GET') {
    if (!own.isBrain3) return notYet();
    const v = own.mindView || {};
    return json(res, 200, { object: 'list', data: [{ id: OWN_MODEL, object: 'model', created: Math.floor((v.bornAt || Date.now()) / 1000), owned_by: 'agent-hq', meta: { version: v.version, size: v.stageName, params: v.params, tokens: v.tokens } }] });
  }
  if (route === '/chat/completions' && req.method === 'POST') {
    if (!own.isBrain3) return notYet();
    let body;
    try {
      body = await readJson(req);
    } catch {
      return oops(res, 400, 'The request is not JSON.');
    }
    const prompt = promptOf(body.messages);
    if (!prompt) return oops(res, 400, 'No message from the user to answer.');
    const count = Math.min(400, Math.max(8, Number(body.max_tokens || body.max_completion_tokens) || 200));
    const temperature = Math.min(2, Math.max(0.05, Number(body.temperature) || 0.7));
    const id = `chatcmpl-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const created = Math.floor(Date.now() / 1000);
    const usage = (tokens) => ({ prompt_tokens: Math.ceil(prompt.length / 3), completion_tokens: tokens, total_tokens: Math.ceil(prompt.length / 3) + tokens });
    const turns = turnsOf(body.messages);
    if (!body.stream) {
      const out = await own.answer(prompt, { turns, count, temperature });
      if (!out) return oops(res, 503, 'Our own AI could not answer just now.', 'not_ready');
      return json(res, 200, { id, object: 'chat.completion', created, model: OWN_MODEL, choices: [{ index: 0, message: { role: 'assistant', content: out.text }, finish_reason: 'stop' }], usage: usage(out.tokens) });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const chunk = (delta, finish = null, extra = {}) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: OWN_MODEL, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
    chunk({ role: 'assistant', content: '' });
    const out = await own.answer(prompt, { turns, count, temperature, onPart: (part) => part && chunk({ content: part }) });
    if (!out) {
      res.write(`data: ${JSON.stringify({ error: { message: 'Our own AI could not answer just now.', type: 'not_ready' } })}\n\n`);
    } else {
      chunk({}, 'stop', body.stream_options?.include_usage ? { usage: usage(out.tokens) } : {});
    }
    res.write('data: [DONE]\n\n');
    return res.end();
  }
  return oops(res, 404, `Unknown address: ${url.pathname}`);
}
