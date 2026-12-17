// Agent HQ's features for Claude Code: a small MCP server (JSON-RPC over
// standard input and output) that Claude Code starts with every chat
// (claudecode.js passes it with --mcp-config, as "hq": its tools are named
// mcp__hq__<tool>).
//
// The tools come from Agent HQ (GET /api/tools/mcp), and each call goes back
// to it (POST /api/tools/call), which runs it for the chat:
//   - the user's Chrome, in the chat's own tab (browser_open, browser_read,
//     browser_click, browser_type, browser_press, browser_scroll,
//     browser_back, browser_screenshot), signed in to the user's accounts;
//   - the accounts (accounts_list, and account_api with the user's keys,
//     which Claude Code never sees);
//   - Local Web, the user's documents and the team library;
//   - the team: give an agent a task (on the local AI or on Claude), see what
//     the team does, read a task's result.
// A click that sends, posts, buys or deletes asks the user in the chat first
// (Agent HQ's Accounts page says how much the AI may do there).
//
// Started by Claude Code, with AGENT_HQ_URL, AGENT_HQ_TOKEN, AGENT_HQ_CHAT
// and AGENT_HQ_TURN in its environment.

import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const URL_BASE = process.env.AGENT_HQ_URL || 'http://127.0.0.1:3000';
const TOKEN = process.env.AGENT_HQ_TOKEN || '';
const CHAT = process.env.AGENT_HQ_CHAT || '';
const TURN = process.env.AGENT_HQ_TURN || '';

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const headers = (token) => ({ 'Content-Type': 'application/json', ...(token ? { 'X-Access-Token': token } : {}) });

// The tools Agent HQ offers ([] when it can't be asked).
export async function listTools({ base = URL_BASE, token = TOKEN } = {}) {
  try {
    const res = await fetch(`${base}/api/tools/mcp`, { headers: headers(token), signal: AbortSignal.timeout(15_000) });
    const data = await res.json().catch(() => ({}));
    return res.ok && Array.isArray(data.tools) ? data.tools : [];
  } catch {
    return [];
  }
}

// One call, as an MCP result: text (and a picture for browser_screenshot).
export async function callTool(name, args, { base = URL_BASE, token = TOKEN, chat = CHAT, turn = TURN } = {}) {
  try {
    const res = await fetch(`${base}/api/tools/call`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ tool: String(name || ''), input: args && typeof args === 'object' ? args : {}, chat, turn }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { content: [{ type: 'text', text: `Agent HQ refused: ${data.error || `HTTP ${res.status}`}` }], isError: true };
    const content = [];
    if (data.image?.base64) content.push({ type: 'image', data: data.image.base64, mimeType: data.image.mime || 'image/png' });
    content.push({ type: 'text', text: String(data.content ?? '') || '(empty)' });
    return { content, ...(data.isError ? { isError: true } : {}) };
  } catch (err) {
    return { content: [{ type: 'text', text: `Agent HQ could not be asked (${err.message}).` }], isError: true };
  }
}

export async function handle(msg, { list = listTools, call = callTool } = {}) {
  if (!msg || typeof msg !== 'object' || msg.id === undefined) return null; // (a notification: nothing to answer)
  if (msg.method === 'initialize') {
    return { id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'hq', version: '1.0.0' } } };
  }
  if (msg.method === 'tools/list') return { id: msg.id, result: { tools: await list() } };
  if (msg.method === 'tools/call') return { id: msg.id, result: await call(msg.params?.name, msg.params?.arguments || {}) };
  if (msg.method === 'ping') return { id: msg.id, result: {} };
  return { id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const out = await handle(msg);
    if (out) send(out);
  });
}
