// Checks of the `agent` command (scripts/agent.js) and of getting any model
// (server/anymodel.js): what a name, a link or a file is, Hugging Face's
// answers read right, a Modelfile read the way Ollama writes one, and then
// the command itself, end to end, against a real Agent HQ and a pretend
// Ollama: pull (a name, a Hugging Face link, a .gguf on the web, one on this
// PC), run (one answer, piped text, a missing model downloaded first), list,
// ps, show, cp, rm, create, stop, own, agents. Run by `npm run check`.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hfModelFiles, quantOf, resolveModelRef, searchHf } from '../server/anymodel.js';
import { onlineModel, parseArgs, parseModelfile } from './agent.js';
import { freePort } from './free-port.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- what the input is ----------
{
  const r = (s) => resolveModelRef(s, { home: '/home/u' });
  const cases = [
    ['qwen3:8b', { kind: 'ollama', model: 'qwen3:8b' }],
    ['Llama3.2', { kind: 'ollama', model: 'llama3.2' }],
    ['ollama run hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M --verbose', { kind: 'ollama', model: 'hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M' }],
    ['hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF', { kind: 'ollama', model: 'hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF' }],
    ['https://huggingface.co/unsloth/Qwen3-4B-GGUF', { kind: 'ollama', model: 'hf.co/unsloth/Qwen3-4B-GGUF' }],
    ['https://huggingface.co/unsloth/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf', { kind: 'ollama', model: 'hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M' }],
    ['https://huggingface.co/unsloth/Qwen3-30B-A3B-GGUF/resolve/main/UD-Q4_K_XL/Qwen3-30B-A3B-UD-Q4_K_XL-00001-of-00002.gguf?download=true', { kind: 'ollama', model: 'hf.co/unsloth/Qwen3-30B-A3B-GGUF:UD-Q4_K_XL' }],
    ['https://huggingface.co/unsloth/Qwen3-235B-A22B-GGUF/tree/main/Q4_K_M', { kind: 'ollama', model: 'hf.co/unsloth/Qwen3-235B-A22B-GGUF:Q4_K_M' }],
    ['huggingface.co/user/repo:IQ3_XXS', { kind: 'ollama', model: 'hf.co/user/repo:IQ3_XXS' }],
    ['https://ollama.com/library/qwen3:8b', { kind: 'ollama', model: 'qwen3:8b' }],
    ['https://ollama.com/library/gemma3/tags', { kind: 'ollama', model: 'gemma3' }],
    ['ollama.com/someone/cool-model', { kind: 'ollama', model: 'someone/cool-model' }],
    ['https://huggingface.co/x/y/blob/main/model.gguf', { kind: 'url', url: 'https://huggingface.co/x/y/resolve/main/model.gguf', name: 'model', file: 'model.gguf' }],
    ['https://example.com/files/Mistral-7B-Instruct-v0.3-Q5_K_M.gguf', { kind: 'url', url: 'https://example.com/files/Mistral-7B-Instruct-v0.3-Q5_K_M.gguf', name: 'mistral-7b-instruct-v0.3:q5_k_m', file: 'Mistral-7B-Instruct-v0.3-Q5_K_M.gguf' }],
    ['~/models/Phi-4-Q8_0.gguf', { kind: 'file', path: path.join('/home/u', 'models/Phi-4-Q8_0.gguf'), name: 'phi-4:q8_0' }],
    ['C:\\Models\\phi.gguf', { kind: 'file', path: 'C:\\Models\\phi.gguf', name: 'phi' }],
    ['model.gguf', { kind: 'bad', error: 'any.fullPath' }],
    ['qwen 8b', { kind: 'bad', error: 'any.badName' }],
    ['https://huggingface.co/datasets/x/y', { kind: 'bad', error: 'any.hfNotModel' }],
    ['https://github.com/foo', { kind: 'bad', error: 'any.notAModel' }],
    ['', { kind: 'bad', error: 'any.empty' }],
    ['../etc', { kind: 'bad', error: 'any.badName' }],
  ];
  for (const [input, want] of cases) ok(same(r(input), want), `${JSON.stringify(input)} is ${JSON.stringify(want)} (${JSON.stringify(r(input))})`);
  ok(quantOf('Qwen3-4B-BF16.gguf') === 'BF16' && quantOf('gpt-oss-20b-mxfp4.gguf') === 'MXFP4' && quantOf('x-IQ4_XS-00002-of-00003.gguf') === 'IQ4_XS' && quantOf('model.gguf') === '', 'the size in a file\'s name');
}

// ---------- Hugging Face's answers ----------
{
  const fake = (body) => async (url) => ({ ok: true, status: 200, json: async () => body(url) });
  let asked = '';
  const results = await searchHf('qwen coder', {
    fetchImpl: fake((url) => {
      asked = url;
      return [{ id: 'unsloth/Qwen3-Coder-GGUF', downloads: 1200, likes: 30, lastModified: '2026-10-01T00:00:00Z', pipeline_tag: 'text-generation' }, { id: 'not a repo' }];
    }),
  });
  ok(/filter=gguf/.test(asked) && /search=qwen\+coder/.test(asked) && /sort=downloads/.test(asked), `the search asks for GGUF models, the most downloaded first (${asked})`);
  ok(results.length === 1 && results[0].model === 'hf.co/unsloth/Qwen3-Coder-GGUF' && results[0].downloads === 1200, 'its results, without the odd one');
  const m = await hfModelFiles('unsloth/Big-GGUF', {
    fetchImpl: fake(() => ({
      gguf: { total: 235e9, context_length: 40960, architecture: 'qwen3moe' },
      siblings: [
        { rfilename: 'README.md', size: 10 },
        { rfilename: 'Q4_K_M/Big-Q4_K_M-00001-of-00002.gguf', size: 50e9 },
        { rfilename: 'Q4_K_M/Big-Q4_K_M-00002-of-00002.gguf', size: 40e9 },
        { rfilename: 'Big-Q2_K.gguf', lfs: { size: 60e9 } },
        { rfilename: 'mmproj-F16.gguf', size: 1e9 },
      ],
    })),
  });
  ok(m.quants.length === 2 && m.quants[0].quant === 'Q2_K' && m.quants[1].quant === 'Q4_K_M' && m.quants[1].bytes === 90e9 && m.quants[1].files === 2 && m.quants[1].model === 'hf.co/unsloth/Big-GGUF:Q4_K_M', `the sizes, a split one as one (${JSON.stringify(m.quants)})`);
  ok(m.vision && m.params === 235e9 && m.context === 40960 && m.arch === 'qwen3moe', 'what the model is, and that it reads images');
}

// ---------- the command line and a Modelfile ----------
{
  const a = parseArgs(['qwen3:8b', 'what', 'is', 'this', '--verbose', '--system', 'Be brief.', '--keepalive=5m', '-f', 'Modelfile']);
  ok(same(a.words, ['qwen3:8b', 'what', 'is', 'this']) && a.opts.verbose === true && a.opts.system === 'Be brief.' && a.opts.keepalive === '5m' && a.opts.f === 'Modelfile', `the words and the options (${JSON.stringify(a)})`);
  const t = parseArgs(['nova', 'read', 'these', '--claude', '--browser', '--file', 'a.pdf', '--file=b.txt']);
  ok(same(t.words, ['nova', 'read', 'these']) && t.opts.claude === true && t.opts.browser === true && same(t.opts.files, ['a.pdf', 'b.txt']), `agent task: who does it, Chrome, and every --file (${JSON.stringify(t)})`);
  ok(onlineModel('claude') === 'claude:' && onlineModel('Gemini:gemini-3-flash') === 'gemini:gemini-3-flash' && onlineModel('claude:claude-opus-5-5') === 'claude:claude-opus-5-5' && onlineModel('qwen3:8b') === '' && onlineModel('claudette') === '', 'agent run claude / gemini[:model]: through Agent HQ; any other name is a local model');
  const spec = parseModelfile(['# a helper', 'FROM qwen3:8b', 'PARAMETER temperature 0.2', 'PARAMETER num_ctx 8192', 'PARAMETER stop "<|im_end|>"', 'PARAMETER stop </s>', 'SYSTEM """You are short.', 'Very short."""', 'MESSAGE user Hi', 'MESSAGE assistant Hello.', 'TEMPLATE "{{ .Prompt }}"'].join('\r\n'));
  ok(spec.from === 'qwen3:8b' && spec.parameters.temperature === 0.2 && spec.parameters.num_ctx === 8192 && same(spec.parameters.stop, ['<|im_end|>', '</s>']), `FROM and PARAMETER, numbers as numbers, stop as a list (${JSON.stringify(spec.parameters)})`);
  ok(spec.system === 'You are short.\nVery short.' && spec.template === '{{ .Prompt }}' && same(spec.messages, [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello.' }]), `SYSTEM over two lines, TEMPLATE, MESSAGE (${JSON.stringify(spec)})`);
  let refused = '';
  try {
    parseModelfile('SYSTEM hi');
  } catch (err) {
    refused = err.message;
  }
  ok(/FROM/.test(refused), 'a Modelfile without FROM is refused');
}

// ---------- end to end: a pretend Ollama ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-cli-'));
const models = new Map([['qwen3:4b', 2.5e9]]); // name -> size
const blobs = new Set();
const seen = { pulls: [], chats: [], creates: [], copies: [], deletes: [], unloads: [] };
const loaded = new Set();
const ollama = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', async () => {
    const send = (o, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    const raw = Buffer.concat(chunks);
    const q = raw.length && req.headers['content-type']?.includes('json') ? JSON.parse(raw.toString('utf8')) : {};
    const u = req.url;
    if (u === '/api/version') return send({ version: '0.30.0' });
    if (u === '/api/tags') return send({ models: [...models].map(([name, size]) => ({ name, model: name, size, details: { parameter_size: '4B' } })) });
    if (u === '/api/ps') return send({ models: [...loaded].map((name) => ({ name, size: 3e9, size_vram: 0, context_length: 8192, expires_at: new Date(Date.now() + 1800e3).toISOString() })) });
    if (u === '/api/show') {
      if (!models.has(q.model) && !models.has(`${q.model}:latest`)) return send({ error: 'not found' }, 404);
      return send({ details: { parameter_size: '4.0B', quantization_level: 'Q4_K_M', family: 'qwen3' }, model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960, 'qwen3.embedding_length': 2560 }, capabilities: ['completion', 'tools', 'thinking'], parameters: 'temperature 0.6\ntop_p 0.95', license: 'Apache License\nVersion 2.0' });
    }
    if (u === '/api/generate') {
      if (q.keep_alive === 0) {
        seen.unloads.push(q.model);
        loaded.delete(q.model);
      } else loaded.add(q.model);
      return send({ done: true });
    }
    if (u === '/api/pull') {
      seen.pulls.push(q.model);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      if (q.model === 'nope:1b') return res.end(`${JSON.stringify({ error: 'pull model manifest: file does not exist' })}\n`);
      res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`);
      for (let done = 0; done <= 4; done++) {
        res.write(`${JSON.stringify({ status: 'pulling 3f7b9c1d2e4a5b6c', digest: 'sha256:3f7b', total: 4e6, completed: done * 1e6 })}\n`);
        await new Promise((r) => setTimeout(r, 60));
      }
      models.set(q.model.includes(':') ? q.model : `${q.model}:latest`, 4e6);
      res.end(`${JSON.stringify({ status: 'verifying sha256 digest' })}\n${JSON.stringify({ status: 'writing manifest' })}\n${JSON.stringify({ status: 'success' })}\n`);
      return;
    }
    if (u === '/api/chat') {
      seen.chats.push(q);
      loaded.add(q.model);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const last = q.messages.at(-1)?.content || '';
      const line = (m) => res.write(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: '', ...m }, done: false })}\n`);
      line({ thinking: 'Two and two…' });
      for (const w of last.includes('2+2') ? ['It ', 'is ', '4.'] : ['Got: ', last.replace(/\s+/g, ' ').slice(0, 80)]) {
        line({ content: w });
        await new Promise((r) => setTimeout(r, 10));
      }
      res.end(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: '' }, done: true, total_duration: 5e8, load_duration: 1e8, prompt_eval_count: 12, prompt_eval_duration: 5e7, eval_count: 3, eval_duration: 3e8 })}\n`);
      return;
    }
    if (u === '/api/copy') {
      seen.copies.push(q);
      if (!models.has(q.source)) return send({ error: 'not found' }, 404);
      models.set(q.destination, models.get(q.source));
      return send({});
    }
    if (u === '/api/delete') {
      seen.deletes.push(q.model);
      if (!models.delete(q.model) && !models.delete(`${q.model}:latest`)) return send({ error: 'not found' }, 404);
      return send({});
    }
    if (u.startsWith('/api/blobs/')) {
      const digest = u.slice('/api/blobs/'.length);
      if (req.method === 'HEAD') return res.writeHead(blobs.has(digest) ? 200 : 404).end();
      ok(`sha256:${crypto.createHash('sha256').update(raw).digest('hex')}` === digest, 'the file Ollama is handed is the file whose SHA-256 it is told');
      blobs.add(digest);
      return res.writeHead(201).end();
    }
    if (u === '/api/create') {
      seen.creates.push(q);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      if (q.from && !models.has(q.from) && !models.has(`${q.from}:latest`)) return res.end(`${JSON.stringify({ error: `model "${q.from}" not found` })}\n`);
      models.set(q.model.includes(':') ? q.model : `${q.model}:latest`, 5e6);
      res.end(`${JSON.stringify({ status: 'parsing GGUF' })}\n${JSON.stringify({ status: 'success' })}\n`);
      return;
    }
    send({ error: 'unknown' }, 404);
  });
});
await new Promise((r) => ollama.listen(0, '127.0.0.1', r));
// a .gguf on the web
const GGUF = Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(300_000)]);
const files = http.createServer((req, res) => {
  if (req.url === '/m/Tiny-Model-Q4_0.gguf') return res.writeHead(200, { 'content-length': GGUF.length }).end(GGUF);
  if (req.url === '/m/not-a-model.gguf') return res.writeHead(200).end('<html>nope</html>');
  res.writeHead(404).end();
});
await new Promise((r) => files.listen(0, '127.0.0.1', r));

// a pretend Claude API (for agent run claude, through Agent HQ's chat): it answers what it was told
const claudeApi = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const q = JSON.parse(raw || '{}');
  const said = q.messages?.at(-1)?.content?.at?.(-1)?.text || '';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
  ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: q.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
  ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  for (const w of ['Hello ', 'from ', `Claude: ${said}`]) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: w } });
  ev('content_block_stop', { index: 0 });
  ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
  ev('message_stop', {});
  res.end();
});
await new Promise((r) => claudeApi.listen(0, '127.0.0.1', r));

const data = path.join(tmp, 'data');
fs.mkdirSync(data);
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ localUrl: `http://127.0.0.1:${ollama.address().port}`, autoSetup: false, own: { on: false }, coachClaudeKey: 'sk-test' }));
const port = await freePort();
const env = { ...process.env, PORT: String(port), DATA_DIR: data, AGENTHQ_NO_AUTOSETUP: '1', NO_COLOR: '1', HQ_CLAUDE_URL: `http://127.0.0.1:${claudeApi.address().port}` };
const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env, stdio: 'ignore' });
const agent = (args, { input = '', timeout = 60_000, more = {} } = {}) =>
  new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(ROOT, 'scripts', 'agent.js'), ...args], { env: { ...env, ...more }, timeout, cwd: tmp }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
    child.stdin.end(input);
  });
const show = (r) => `exit ${r.code}; ${r.stdout.slice(0, 300)} | ${r.stderr.slice(-300)}`.replace(/\n/g, '⏎');

try {
  for (let i = 0; i < 80; i++) {
    const st = await fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.json(), () => null);
    if (st?.host?.phase === 'ready' || st?.host?.phase === 'modelMissing' || st?.host?.phase === 'noModel') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  let r = await agent(['status']);
  ok(r.code === 0 && /Local AI/.test(r.stdout) && /Ollama/.test(r.stdout), `agent status (${show(r)})`);
  r = await agent(['list']);
  ok(r.code === 0 && /^NAME\s+SIZE/m.test(r.stdout) && /qwen3:4b\s+2\.5 GB/.test(r.stdout), `agent list (${show(r)})`);

  // a connection that breaks before the answer: asked once more, and a delete that had worked is no error
  {
    const asked = [];
    const shaky = http.createServer((req, res) => {
      if (req.url === '/healthz') return res.end('{"ok":true}');
      const what = `${req.method} ${req.url}`;
      asked.push(what);
      if (asked.filter((x) => x === what).length === 1) return req.socket.resetAndDestroy();
      res.statusCode = req.method === 'DELETE' ? 404 : 200;
      res.end(req.method === 'DELETE' ? '{"error":"access.noKey"}' : '[{"id":"k1","name":"ci-bot","prefix":"ahq_x","models":[]}]');
    });
    await new Promise((r) => shaky.listen(0, '127.0.0.1', r));
    r = await agent(['key', 'revoke', 'ci-bot'], { more: { AGENT_HQ_URL: `http://127.0.0.1:${shaky.address().port}`, AGENT_HQ_KEY: 'ahq_test' } });
    ok(r.code === 0 && /no longer works/.test(r.stdout) && asked.length === 4, `a broken connection is tried once more (${show(r)} ${asked.join(', ')})`);
    shaky.close();
  }

  // Claude and Gemini through Agent HQ's chat (it holds the keys)
  r = await agent(['run', 'claude', 'Say hi']);
  ok(r.code === 0 && /Hello from Claude: Say hi/.test(r.stdout), `agent run claude (${show(r)})`);
  r = await agent(['run', 'gemini', 'Say hi']);
  ok(r.code === 1 && /Gemini needs your Gemini key/.test(r.stderr), `agent run gemini without its key says so (${show(r)})`);

  // pull: a name, one that isn't there, a Hugging Face link
  r = await agent(['pull', 'tiny:1b']);
  ok(r.code === 0 && /success/.test(r.stderr) && models.has('tiny:1b'), `agent pull tiny:1b (${show(r)})`);
  r = await agent(['pull', 'nope:1b']);
  ok(r.code === 1 && /Couldn't download nope:1b/.test(r.stderr) && /file does not exist/.test(r.stderr), `a model that isn't there says so (${show(r)})`);
  r = await agent(['pull', 'https://huggingface.co/unsloth/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf']);
  ok(r.code === 0 && seen.pulls.includes('hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M'), `a Hugging Face file's link: that size, from Hugging Face (${show(r)} ${seen.pulls})`);
  r = await agent(['pull', 'qwen 8b']);
  ok(r.code === 1 && /Error/.test(r.stderr), `nonsense is refused (${show(r)})`);

  // a .gguf on the web, and one on this PC
  r = await agent(['pull', `http://127.0.0.1:${files.address().port}/m/Tiny-Model-Q4_0.gguf`]);
  ok(r.code === 0 && models.has('tiny-model:q4_0') && seen.creates.some((c) => c.model === 'tiny-model:q4_0' && Object.values(c.files || {})[0]?.startsWith('sha256:')), `a .gguf on the web: downloaded, then imported (${show(r)})`);
  ok(!fs.readdirSync(path.join(data, 'imports')).length, 'the downloaded copy is gone once Ollama has it');
  r = await agent(['pull', `http://127.0.0.1:${files.address().port}/m/not-a-model.gguf`]);
  ok(r.code === 1 && /isn't a \.gguf/.test(r.stderr), `a page that isn't a model file is refused (${show(r)})`);
  const local = path.join(tmp, 'My-Model-Q8_0.gguf');
  fs.writeFileSync(local, GGUF);
  r = await agent(['pull', 'My-Model-Q8_0.gguf', '--name', 'mine:q8']);
  ok(r.code === 0 && models.has('mine:q8') && fs.existsSync(local), `a .gguf on this PC, under the name given, and the file stays (${show(r)})`);

  // run: one answer, piped text, a model that isn't here yet
  r = await agent(['run', 'qwen3:4b', 'what is 2+2?']);
  ok(r.code === 0 && r.stdout.trim() === 'It is 4.', `agent run MODEL PROMPT: the answer alone (no thinking) when it goes to a file (${show(r)})`);
  ok(seen.chats.at(-1)?.model === 'qwen3:4b' && seen.chats.at(-1).messages.at(-1).content === 'what is 2+2?' && seen.chats.at(-1).stream === true, 'it asks Ollama, streamed');
  r = await agent(['run', 'qwen3:4b', 'summarize', '--system', 'Be brief.', '--verbose'], { input: 'a long text\nof two lines\n' });
  const asked = seen.chats.at(-1);
  ok(r.code === 0 && asked.messages[0].role === 'system' && asked.messages[0].content === 'Be brief.' && asked.messages[1].content === 'a long text\nof two lines\n\nsummarize', `piped text and a system message (${show(r)} ${JSON.stringify(asked?.messages)})`);
  ok(/eval rate:\s+10\.00 tokens\/s/.test(r.stderr), `--verbose says how fast (${show(r)})`);
  r = await agent(['run', 'fresh:2b', 'what is 2+2?']);
  ok(r.code === 0 && models.has('fresh:2b') && r.stdout.trim() === 'It is 4.' && /success/.test(r.stderr), `a model that isn't here is downloaded first (${show(r)})`);

  // show, ps, cp, rm, stop
  r = await agent(['show', 'qwen3:4b']);
  ok(r.code === 0 && /architecture\s+qwen3/.test(r.stdout) && /context length\s+40960/.test(r.stdout) && /thinking/.test(r.stdout) && /Apache License/.test(r.stdout), `agent show (${show(r)})`);
  r = await agent(['ps']);
  ok(r.code === 0 && /qwen3:4b/.test(r.stdout) && /100% CPU/.test(r.stdout), `agent ps (${show(r)})`);
  r = await agent(['cp', 'qwen3:4b', 'copy:1']);
  ok(r.code === 0 && models.has('copy:1'), `agent cp (${show(r)})`);
  r = await agent(['rm', 'copy:1']);
  ok(r.code === 0 && !models.has('copy:1') && seen.deletes.includes('copy:1'), `agent rm (${show(r)})`);
  r = await agent(['stop', 'qwen3:4b']);
  ok(r.code === 0 && seen.unloads.includes('qwen3:4b'), `agent stop MODEL takes it out of memory (${show(r)})`);

  // create, from a model and from a file
  fs.writeFileSync(path.join(tmp, 'Modelfile'), 'FROM qwen3:4b\nPARAMETER temperature 0.3\nSYSTEM You answer in one line.\n');
  r = await agent(['create', 'helper', '-f', 'Modelfile']);
  const made = seen.creates.find((c) => c.model === 'helper');
  ok(r.code === 0 && made?.from === 'qwen3:4b' && made.system === 'You answer in one line.' && made.parameters?.temperature === 0.3, `agent create from a model (${show(r)} ${JSON.stringify(made)})`);
  fs.writeFileSync(path.join(tmp, 'Modelfile.file'), 'FROM ./My-Model-Q8_0.gguf\nSYSTEM Short.\n');
  r = await agent(['create', 'filed', '-f', 'Modelfile.file']);
  const filed = seen.creates.find((c) => c.model === 'filed');
  ok(r.code === 0 && models.has('filed:latest') && filed?.system === 'Short.' && /^agenthq-import-/.test(filed.from || '') && !models.has(`${filed.from}:latest`), `agent create from a .gguf: imported, made, the step between removed (${show(r)} ${JSON.stringify(filed)})`);

  // our own AI, the team, help
  r = await agent(['own']);
  ok(r.code === 0 && /Our own AI/.test(r.stdout), `agent own (${show(r)})`);
  r = await agent(['agents']);
  ok(r.code === 0 && /^AGENT/m.test(r.stdout) && r.stdout.trim().split('\n').length >= 11, `agent agents (${show(r)})`);
  r = await agent(['help']);
  ok(r.code === 0 && /agent run MODEL|run MODEL \[PROMPT\]/.test(r.stdout) && /pull MODEL\|LINK\|FILE/.test(r.stdout), 'agent help');
  r = await agent(['frobnicate']);
  ok(r.code === 1 && /Unknown command/.test(r.stderr), 'an unknown command says so');
} finally {
  server.kill();
  ollama.close();
  files.close();
  claudeApi.close();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} check(s) of the agent command failed.`);
  process.exit(1);
}
console.log('The agent command: all checks passed.');
