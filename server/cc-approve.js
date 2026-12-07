// Agent HQ's permission prompt for Claude Code: a small MCP server (JSON-RPC
// over standard input and output) that Claude Code starts for a chat whose
// Claude Code asks first (claudecode.js passes it with --mcp-config and
// --permission-prompt-tool mcp__agenthq__approve).
//
// When Claude Code wants to use a tool that needs a yes, it calls this
// server's one tool, "approve", with the tool's name and input. The question
// goes to Agent HQ (POST /api/chat/<chat>/cc-approve), which shows it in the
// chat and waits for Yes / Always / No; the answer goes back as Claude Code
// asks for it: one text block, {"behavior":"allow"} or
// {"behavior":"deny","message":"…"}.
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

const TOOL = {
  name: 'approve',
  description: "Asks the user in Agent HQ's chat whether a tool may be used.",
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string', description: 'The tool that wants to run' },
      input: { type: 'object', description: 'Its input' },
      tool_use_id: { type: 'string', description: 'The id of the tool call' },
    },
    required: ['tool_name'],
  },
};

// The user's answer, from Agent HQ (a "no" when Agent HQ can't be asked).
export async function ask(args, { base = URL_BASE, token = TOKEN, chat = CHAT, turn = TURN } = {}) {
  try {
    const res = await fetch(`${base}/api/chat/${encodeURIComponent(chat)}/cc-approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Access-Token': token } : {}) },
      body: JSON.stringify({ turn, toolName: String(args?.tool_name || args?.toolName || ''), input: args?.input && typeof args.input === 'object' ? args.input : {}, toolUseId: String(args?.tool_use_id || args?.toolUseId || '') }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.behavior === 'allow') return { behavior: 'allow' };
    return { behavior: 'deny', message: String(data.message || data.error || 'Not allowed.') };
  } catch (err) {
    return { behavior: 'deny', message: `Agent HQ could not be asked (${err.message}).` };
  }
}

export async function handle(msg, { askFn = ask } = {}) {
  if (!msg || typeof msg !== 'object' || msg.id === undefined) return null; // (a notification: nothing to answer)
  if (msg.method === 'initialize') {
    return { id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'agenthq', version: '1.0.0' } } };
  }
  if (msg.method === 'tools/list') return { id: msg.id, result: { tools: [TOOL] } };
  if (msg.method === 'tools/call') {
    if (msg.params?.name !== 'approve') return { id: msg.id, error: { code: -32602, message: `Unknown tool: ${msg.params?.name}` } };
    const answer = await askFn(msg.params?.arguments || {});
    return { id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(answer) }] } };
  }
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
