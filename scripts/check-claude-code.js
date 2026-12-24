// Checks of Claude Code in the Chat (server/claudecode.js, cc-approve.js,
// manifesto.js), without Anthropic's program or a key: a pretend `claude`
// writes the lines the real one writes in print mode (stream-json), and in
// "asks first" mode asks Agent HQ's own MCP server (cc-approve.js) whether
// it may run a command, as the real one does with --permission-prompt-tool.
// Its download is checked against a pretend npm registry.
// Run by `npm run check`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-cc-'));

// (the pretend registry: set before claudecode.js reads it)
const registry = http.createServer();
await new Promise((r) => registry.listen(0, '127.0.0.1', r));
process.env.HQ_NPM_REGISTRY = `http://127.0.0.1:${registry.address().port}`;

const { ClaudeCode, CLAUDE_CODE, applyLine, binaryName, extractTarGz, platformPackage, toolLine } = await import('../server/claudecode.js');
const { handle } = await import('../server/cc-approve.js');
const { manifesto } = await import('../server/manifesto.js');
const { Chats } = await import('../server/chat.js');
const { tarGz } = await import('./build-package.js');

// ---------- its lines as the chat's parts ----------
{
  const reply = { parts: [], status: 'streaming' };
  const s = { blocks: new Map(), tools: new Map(), session: '', message: '' };
  applyLine(reply, { type: 'system', subtype: 'init', session_id: 'abc', model: 'claude-opus-5-5', claude_code_version: '2.1.300' }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm1' } } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Look first.' } } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_stop', index: 0 } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Listing ' } } }, s);
  applyLine(reply, { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'files.' } } }, s);
  applyLine(reply, { type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'thinking', thinking: 'Look first.' }, { type: 'text', text: 'Listing files.' }, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls -la' } }] } }, s);
  applyLine(reply, { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'a.txt\nb.txt' }] }] } }, s);
  applyLine(reply, { type: 'assistant', parent_tool_use_id: 'tu9', message: { id: 'sub', content: [{ type: 'text', text: 'a helper\'s words' }] } }, s);
  applyLine(reply, { type: 'result', subtype: 'success', session_id: 'abc', is_error: false, num_turns: 2, duration_ms: 1500, total_cost_usd: 0.01234, usage: { input_tokens: 10, output_tokens: 20 } }, s);
  const [think, text, tool] = reply.parts;
  ok(think?.type === 'thinking' && think.text === 'Look first.' && think.done, 'its thinking, as it thinks');
  ok(text?.type === 'text' && text.text === 'Listing files.' && reply.parts.filter((p) => p.type === 'text').length === 1, 'its words, streamed, not twice');
  ok(tool?.type === 'tool' && tool.cc && tool.tool === 'Bash' && tool.command === 'ls -la' && tool.status === 'done' && tool.output === 'a.txt\nb.txt' && tool.code === 0, 'a command it ran, with what came back');
  ok(!reply.parts.some((p) => p.text === 'a helper\'s words'), 'a helper\'s own messages stay out of the reply');
  ok(s.session === 'abc' && reply.stats.cost === 0.0123 && reply.stats.turns === 2, 'its session (to go on with) and what the message cost');
  const bad = { parts: [], status: 'streaming' };
  applyLine(bad, { type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['too many turns'] }, { blocks: new Map(), tools: new Map() });
  ok(bad.status === 'error' && bad.error === 'cc.err.maxTurns' && bad.detail === 'too many turns', 'an error it ends with is shown');
  ok(toolLine('Edit', { file_path: 'C:\\x\\a.js' }) === 'Edit C:\\x\\a.js' && toolLine('WebSearch', { query: 'node 22' }) === 'Search the web: node 22' && toolLine('Bash', { command: 'npm test' }) === 'npm test', 'each tool in a line');
  ok(platformPackage('win32', 'x64') === '@anthropic-ai/claude-agent-sdk-win32-x64' && platformPackage('linux', 'ia32') === '' && binaryName('win32') === 'claude.exe', 'the package for each system');
}

// ---------- its permission prompt: Agent HQ's small MCP server ----------
{
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  let asked = null;
  const call = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'rm x' }, tool_use_id: 't1' } } }, { askFn: async (a) => ((asked = a), { behavior: 'deny', message: 'No.' }) });
  ok(init.result.protocolVersion === '2025-06-18' && list.result.tools[0].name === 'approve' && (await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })) === null, 'it speaks MCP');
  ok(asked?.tool_name === 'Bash' && call.result.content.length === 1 && call.result.content[0].type === 'text' && JSON.parse(call.result.content[0].text).behavior === 'deny', 'it answers with one text block, as Claude Code asks for');
}

// ---------- the manifesto ----------
{
  const text = manifesto({ version: '0.13.0', port: 3999, root: '/opt/agenthq/app', dataDir: '/opt/agenthq/app/data', workspaceDir: '/opt/agenthq/app/data/workspace', platform: 'linux', mode: 'full', host: { app: 'Ollama', url: 'http://127.0.0.1:11434', phase: 'ready', model: 'qwen3:8b', models: ['qwen3:8b'] }, agents: [{ id: 'nova', name: 'Nova', role: 'researcher', status: 'working' }], tasks: { running: 1, queued: 2, waiting: 0 }, brain1: { provider: 'claude', model: 'claude-opus-5-5' }, brain3: { tokens: 1234, is: false } });
  ok(/# Agent HQ: your manifesto/.test(text) && text.includes('http://127.0.0.1:3999/api/agents/nova/tasks') && text.includes('qwen3:8b') && text.includes('Nova (nova, researcher, now working)'), 'the manifesto says what runs here, and how to drive it');
  ok(/What you can do here/.test(text) && /What you can't, or must not, do/.test(text) && /can't see the screen/.test(text) && /FULL CONTROL/.test(text), '…and what it can and can\'t do, and its mode');
  const win = manifesto({ port: 3000, root: 'C:\\AgentHQ\\app', dataDir: 'C:\\AgentHQ\\app\\data', workspaceDir: 'x', platform: 'win32', mode: 'ask' });
  ok(win.includes('Invoke-RestMethod') && win.includes('PowerShell') && /ASK:/.test(win), 'on Windows, in PowerShell');
  const repo = path.resolve(path.dirname(process.argv[1]), '..');
  ok(manifesto({ port: 3000, root: repo, platform: 'linux' }).includes(`${repo}/docs/guide.md`) && text.includes('/opt/agenthq/app/README.md'), 'the guide it points at: docs/guide.md from source, README.md in a package');
}

// ---------- its program: downloaded, checked, unpacked ----------
{
  const bin = binaryName();
  const good = tarGz([[`package/${bin}`, Buffer.from('#!/bin/sh\necho claude\n'), true], ['package/package.json', Buffer.from('{}'), false], ['package/../../evil.txt', Buffer.from('no'), false]]);
  const sha = (b) => `sha512-${crypto.createHash('sha512').update(b).digest('base64')}`;
  let served = good;
  let integrity = sha(good);
  registry.on('request', (req, res) => {
    const base = `http://127.0.0.1:${registry.address().port}`;
    if (req.url.endsWith('/latest')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ name: platformPackage(), version: '9.9.9', dist: { tarball: `${base}/cc.tgz`, integrity, unpackedSize: 100 } }));
    }
    if (req.url === '/cc.tgz') {
      res.writeHead(200, { 'Content-Length': served.length });
      return res.end(served);
    }
    res.writeHead(404);
    res.end();
  });
  const cc = new ClaudeCode({ config: { data: {} }, dataDir: path.join(tmp, 'data') });
  const seen = [];
  const st = await cc.install({ onProgress: (p) => seen.push(p.phase) });
  const installed = cc.installed();
  ok(installed?.version === '9.9.9' && fs.existsSync(installed.bin) && st.version === '9.9.9', `downloaded and unpacked (${seen.join(' › ')})`);
  if (process.platform !== 'win32') ok((fs.statSync(installed.bin).mode & 0o111) !== 0, 'and it can run');
  ok(!fs.existsSync(path.join(tmp, 'evil.txt')) && !fs.existsSync(path.join(tmp, 'data', 'evil.txt')), 'a file pointing outside its folder is left out');
  served = Buffer.concat([good.subarray(0, good.length - 1), Buffer.from([good.at(-1) ^ 1])]);
  let refused = '';
  await cc.install().catch((err) => (refused = err.message));
  ok(refused === 'cc.err.checksum' && cc.installed()?.version === '9.9.9', 'a download that doesn\'t match its checksum isn\'t used (the one before stays)');
  integrity = sha(good);
  served = good;
  // a long name (GNU) inside a .tar.gz, read in small pieces
  const longName = `package/${'deep/'.repeat(30)}file.txt`;
  const deep = tarGz([[longName, Buffer.from('x'.repeat(2000)), false]]);
  const files = await extractTarGz(Readable.from(Array.from({ length: Math.ceil(deep.length / 97) }, (_, i) => deep.subarray(i * 97, (i + 1) * 97))), path.join(tmp, 'deep'));
  ok(files.length === 1 && fs.readFileSync(path.join(tmp, 'deep', longName.slice(8)), 'utf8').length === 2000, 'long names, in small pieces');
}

// ---------- in the Chat, with a pretend Claude Code ----------
const FAKE = `#!/usr/bin/env node
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const args = process.argv.slice(2);
const get = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : ''; };
let prompt = '';
for await (const d of process.stdin) prompt += d;
const out = (o) => process.stdout.write(JSON.stringify({ session_id: session, ...o }) + '\\n');
const session = get('--resume') || 'sess-1';
const manifestoFile = get('--append-system-prompt-file');
const told = manifestoFile && fs.existsSync(manifestoFile) && fs.readFileSync(manifestoFile, 'utf8').includes('Agent HQ: your manifesto');
out({ type: 'system', subtype: 'init', model: get('--model'), claude_code_version: '9.9.9', permissionMode: get('--permission-mode'), tools: ['Bash'] });
out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: 'm1' } } });
out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Listing.' } } });
out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'text', text: 'Listing.' }, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }] } });
let answer = { behavior: 'allow' };
if (args.includes('--permission-prompt-tool')) {
  const cfg = JSON.parse(get('--mcp-config')).mcpServers.agenthq;
  const mcp = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  const replies = new Map();
  mcp.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.get(m.id)?.(m); } });
  const rpc = (id, method, params) => new Promise((r) => { replies.set(id, r); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n'); });
  await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } });
  const r = await rpc(2, 'tools/call', { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu1' } });
  answer = JSON.parse(r.result.content[0].text);
  mcp.kill();
}
out({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: answer.behavior === 'allow' ? 'a.txt' : 'Permission denied: ' + answer.message, is_error: answer.behavior !== 'allow' }] } });
out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm2', content: [{ type: 'text', text: 'prompt=' + prompt.trim() + ' mode=' + get('--permission-mode') + ' resume=' + (get('--resume') || '-') + ' manifesto=' + (told ? 'yes' : 'no') + ' key=' + (process.env.ANTHROPIC_API_KEY ? 'set' : 'none') + ' adddir=' + (get('--add-dir') || '-') }] } });
out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, duration_ms: 900, total_cost_usd: 0.002, usage: { input_tokens: 5, output_tokens: 7 } });
`;
{
  const fake = path.join(tmp, 'fake-claude.mjs');
  fs.writeFileSync(fake, FAKE);
  process.env.HQ_CLAUDE_BIN = fake;
  const config = { data: { localUrl: 'http://127.0.0.1:9', coachClaudeKey: 'sk-test', coach: { provider: 'claude', model: 'claude-opus-5-5' } } };
  const api = http.createServer();
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const cc = new ClaudeCode({ config, dataDir: path.join(tmp, 'data2'), port: api.address().port, manifesto: () => '# Agent HQ: your manifesto\nhello' });
  // (Agent HQ's own route for the MCP server's question)
  api.on('request', async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const b = JSON.parse(body || '{}');
    const chatId = decodeURIComponent(req.url.split('/')[3]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(await cc.approve({ chatId, turnId: b.turn, toolName: b.toolName, input: b.input, toolUseId: b.toolUseId })));
  });
  const chats = new Chats({ dataDir: path.join(tmp, 'data2'), config, claudeCode: cc });
  await chats.open();
  const done = (chatId) => new Promise((resolve) => {
    const check = () => {
      if (!chats.turns.has(chatId)) {
        chats.off('chat', check);
        resolve(chats.get(chatId).messages.at(-1));
      }
    };
    chats.on('chat', check);
    check();
  });
  // (as root, Claude Code allows no full control: Agent HQ asks before commands then)
  const realUid = process.getuid;
  process.getuid = () => 0;
  ok(cc.modeOf({ cc: { mode: 'full' } }) === 'edits' && cc.modeOf({ cc: { mode: 'plan' } }) === 'plan', 'as root, "full control" asks before commands');
  process.getuid = () => 1000; // (the checks below as a normal user, whoever runs them)
  const c1 = chats.create({ url: CLAUDE_CODE });
  ok(c1.url === CLAUDE_CODE && c1.model === 'claude-opus-5-5' && c1.cc.mode === 'full' && c1.cc.manifesto, 'a Claude Code chat: full control and the manifesto, by default');
  chats.send(c1.id, { text: 'list my files', fromThisPc: true });
  const r1 = await done(c1.id);
  const said = r1.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
  ok(r1.status === 'done' && said.includes('prompt=list my files') && said.includes('mode=bypassPermissions') && said.includes('manifesto=yes') && said.includes('key=set'), `it ran with full control, the manifesto and the key (${said.slice(0, 120)})`);
  ok(r1.parts.some((p) => p.type === 'tool' && p.cc && p.command === 'ls' && p.status === 'done' && p.output === 'a.txt') && r1.stats.cost === 0.002, 'its command and its cost show in the chat');
  ok(chats.get(c1.id).cc.session === 'sess-1', 'its session is kept');
  chats.send(c1.id, { text: 'and now?', fromThisPc: true });
  const r2 = await done(c1.id);
  ok(r2.parts.some((p) => p.type === 'text' && p.text.includes('resume=sess-1')), 'the next message goes on with the same session');
  // asks first: the question shows in the chat, and the answer goes back
  const c2 = chats.create({ url: CLAUDE_CODE, ccMode: 'ask', ccManifesto: false });
  chats.send(c2.id, { text: 'delete it', fromThisPc: true });
  let asking = null;
  for (let i = 0; i < 100 && !asking; i++) {
    await pause(100);
    asking = chats.get(c2.id).messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking');
  }
  ok(Boolean(asking) && asking.command === 'ls', 'in "asks first" mode, its command waits for the user, in the chat');
  let refused = '';
  try {
    chats.decide(c2.id, asking?.id, 'allow', { fromThisPc: false });
  } catch (err) {
    refused = err.message;
  }
  ok(refused === 'term.onlyHere', 'only this PC may answer');
  chats.decide(c2.id, asking?.id, 'deny', { fromThisPc: true });
  const r3 = await done(c2.id);
  const said3 = r3.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
  ok(r3.parts.some((p) => p.type === 'tool' && p.status === 'denied') && said3.includes('mode=default') && said3.includes('manifesto=no'), 'a "no" goes back to it (and no manifesto when it\'s off)');
  // files sent with the message: their paths in the prompt, their folder readable
  const filesDir = path.join(tmp, 'data2', 'chat-files', c1.id);
  fs.mkdirSync(filesDir, { recursive: true });
  fs.writeFileSync(path.join(filesDir, 'ab12--plan.md'), '# plan');
  chats.send(c1.id, { text: '', files: [{ id: 'ab12', name: 'plan.md', kind: 'text', size: 6 }], fromThisPc: true });
  const r5 = await done(c1.id);
  const said5 = r5.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
  ok(said5.includes('Look at the attached files') && said5.includes(path.join(filesDir, 'ab12--plan.md')) && said5.includes(`adddir=${filesDir}`), `Claude Code gets the file's path and may read its folder (${said5.slice(0, 200)})`);
  ok(said3.includes('adddir=-'), 'no folder added without files');
  // from another device: no
  chats.send(c1.id, { text: 'hi', fromThisPc: false });
  const r4 = await done(c1.id);
  ok(r4.status === 'error' && r4.error === 'cc.err.onlyHere', 'not from another device');
  api.close();
  process.getuid = realUid;
}

registry.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `${failures} checks of Claude Code in the Chat failed` : 'OK: Claude Code in the Chat (its lines as the chat\'s parts, asking first through Agent HQ\'s MCP server, the manifesto, its download checked)');
process.exit(failures ? 1 : 0);
