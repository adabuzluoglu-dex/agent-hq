// Checks of ⚡ Power: one Agent HQ (the "mother") runs its agents' model
// requests on other PCs too (server/pool.js), and another Agent HQ lends its
// power to it (server/lend.js). The join key, the codes, the helpers' tokens;
// then end to end with two real Agent HQs and pretend Ollamas: joining over
// HTTPS (the certificate checked by the key's fingerprint), the team's model
// downloaded by the helper, agents' tasks spread over both PCs, this PC's
// settings kept to itself, pausing, a helper that dies in the middle of a
// step, coming back, being removed, an Ollama added by its address, and the
// `agent pool` / `agent join` commands. And the rest of Power: the model API
// and the Chat sent to a helper, the three routing modes, the speed test,
// the hour-by-hour history, what each PC writes right now, the helper's
// lending hours and its own work first, Wake-on-LAN, and /metrics.
// Run by `npm run check`.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, PoolError, instanceId, magicPacket, makeJoinKey, portableBody, readJoinKey } from '../server/pool.js';
import { inHours } from '../server/lend.js';
import { freePort } from './free-port.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-pool-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const throws = (fn, key, what) => {
  try {
    fn();
    ok(false, `${what}: no error`);
  } catch (err) {
    ok(err instanceof PoolError && err.message === key, `${what}: ${err.message}`);
  }
};
async function until(fn, ms = 15_000, step = 200) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step);
  }
}

// ---------- the join key ----------
{
  const key = makeJoinKey({ urls: ['https://192.168.1.5:3443', 'http://192.168.1.5:3000'], code: 'abc123', fingerprint: 'ab:cd:ef' });
  ok(key.startsWith('HQJ1.') && !/\s/.test(key), 'a join key is one line');
  const back = readJoinKey(`  ${key.slice(0, 20)}\n${key.slice(20)} `);
  ok(back && back.urls.length === 2 && back.code === 'abc123' && back.fingerprint === 'ABCDEF', 'read back (even broken over lines), the fingerprint bare');
  ok(readJoinKey('HQJ1.nonsense') === null && readJoinKey('') === null && readJoinKey('hello') === null, 'nonsense is no key');
  ok(readJoinKey(makeJoinKey({ urls: ['ftp://x', 'javascript:alert(1)'], code: 'c' })) === null, 'a key with no web address is no key');
  ok(readJoinKey(makeJoinKey({ urls: ['http://a:1/path'], code: 'c' })) === null, '…nor one with a path');
}

// ---------- what goes to another PC ----------
{
  const body = { model: 'qwen3:4b', messages: [], options: { num_ctx: 8192, num_thread: 12, num_gpu: 99, num_batch: 1024, use_mmap: false, temperature: 0.3, num_predict: 900 } };
  const out = portableBody(body);
  ok(out.options.num_ctx === 8192 && out.options.temperature === 0.3 && out.options.num_predict === 900, 'the request keeps what it asks for');
  ok(!('num_thread' in out.options) && !('num_gpu' in out.options) && !('num_batch' in out.options) && !('use_mmap' in out.options), '…but not this PC\'s own settings (threads, graphics card, batch)');
  ok(body.options.num_thread === 12, '…and the original is untouched');
}

// ---------- the mother's book ----------
{
  const dir = path.join(tmp, 'unit');
  fs.mkdirSync(dir);
  const id = instanceId(dir);
  ok(id && id === instanceId(dir), 'this Agent HQ has one id, kept');
  let changed = 0;
  const pool = new Pool({ dataDir: dir, id, wanted: () => ['qwen3:4b'], onTargets: () => changed++ });
  throws(() => pool.makeKey({ urls: [] }), 'pool.notOpen', 'no key while no other PC can reach this one');
  const { key, expiresAt } = pool.makeKey({ urls: ['http://10.0.0.2:3000'] });
  const { code } = readJoinKey(key);
  ok(expiresAt > Date.now() + 29 * 60_000, 'a code works for 30 minutes');
  throws(() => pool.join({ code: 'wrong', name: 'x', id: 'peer1' }), 'pool.badCode', 'a wrong code');
  throws(() => pool.join({ code, name: 'me', id }), 'pool.self', 'a PC can\'t join itself');
  const got = pool.join({ code, name: 'Gaming PC', id: 'peer1', ip: '10.0.0.9' });
  ok(got.token.startsWith('hqw_') && got.mother === id, 'joined: a token of its own');
  ok(!fs.readFileSync(path.join(dir, 'pool.json'), 'utf8').includes(got.token), 'only a hash of the token is kept');
  if (process.platform !== 'win32') ok((fs.statSync(path.join(dir, 'pool.json')).mode & 0o777) === 0o600, 'only the owner may read the book');
  const w = pool.byToken(got.token);
  ok(w && w.name === 'Gaming PC' && !pool.byToken('hqw_nope') && !pool.byToken(''), 'known by its token only');
  const again = pool.join({ code, name: 'Gaming PC 2', id: 'peer1' });
  ok(pool.data.workers.length === 1 && again.id === got.id && !pool.byToken(got.token) && pool.byToken(again.token), 'the same PC joining again keeps its place (and gets a new token)');
  ok(pool.targets().length === 0, 'not a target before it says it is ready');
  let r = pool.hello(w, { models: ['llama3.2:3b'], ready: true, slots: 3, name: 'Gaming PC' });
  ok(r.slots === 3 && !r.paused && r.want.includes('qwen3:4b'), 'it lends what it offers, and is asked for the team\'s model');
  ok(pool.targets().length === 1 && changed > 0, 'now a target');
  pool.updateWorker(w.id, { slots: 1 });
  ok(pool.hello(w, { models: ['qwen3:4b'], ready: true, slots: 3 }).slots === 1, 'the mother may take fewer places');
  ok(pool.hello(w, { models: ['qwen3:4b'], ready: true, slots: 3 }).want.length === 0, 'nothing more to download');
  pool.updateWorker(w.id, { paused: true });
  ok(pool.targets().length === 0 && pool.hello(w, { ready: true, slots: 3 }).paused, 'paused: no work');
  pool.updateWorker(w.id, { paused: false });
  pool.setOn(false);
  ok(pool.targets().length === 0, 'the pool off: no work');
  throws(() => pool.join({ code, name: 'y', id: 'peer2' }), 'pool.off', '…and nobody joins');
  pool.setOn(true);
  const reread = new Pool({ dataDir: dir, id });
  ok(reread.data.workers.length === 1 && reread.byToken(again.token), 'kept across restarts');
  pool.removeWorker(w.id, 'test');
  ok(!pool.byToken(again.token) && pool.data.workers.length === 0, 'removed: its token stops working');
  pool.stop?.();
  reread.stop?.();
}

// ---------- Wake-on-LAN, lending hours ----------
{
  const pkt = magicPacket('AA:bb:cc:dd:ee:01');
  ok(pkt.length === 102 && pkt.subarray(0, 6).every((b) => b === 0xff) && pkt.subarray(6, 12).equals(Buffer.from('aabbccddee01', 'hex')) && pkt.subarray(96).equals(Buffer.from('aabbccddee01', 'hex')), 'the magic packet: 6 × FF, then the address 16 times');
  throws(() => magicPacket('aa:bb'), 'pool.noMac', 'a broken address');
  const at = (day, hh, mm = 0) => new Date(2026, 0, 4 + day, hh, mm); // (4 January 2026 was a Sunday)
  ok(inHours(undefined) && inHours({ on: false, from: '09:00', to: '10:00' }), 'no hours: always');
  const office = { on: true, from: '09:00', to: '17:00', days: [1, 2, 3, 4, 5] };
  ok(inHours(office, at(1, 9)) && inHours(office, at(5, 16, 59)) && !inHours(office, at(1, 17)) && !inHours(office, at(1, 8, 59)) && !inHours(office, at(6, 12)), 'office hours, weekdays');
  const nights = { on: true, from: '22:00', to: '07:00', days: [5] }; // Friday night into Saturday
  ok(inHours(nights, at(5, 23)) && inHours(nights, at(6, 6, 59)) && !inHours(nights, at(6, 7)) && !inHours(nights, at(4, 23)) && !inHours(nights, at(5, 6)), 'over midnight: the night belongs to the day it began');
  ok(inHours({ on: true, from: '00:00', to: '00:00', days: [0, 6] }, at(6, 15)) && !inHours({ on: true, from: '00:00', to: '00:00', days: [0, 6] }, at(3, 15)), 'the whole day, weekends only');
}

// ---------- end to end: pretend Ollamas ----------
function pretendOllama(name, models, delay) {
  const o = { name, models: [...models], delay, chats: [], pulls: [], open: 0, v1: [] };
  o.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', async () => {
      const send = (x, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
      const raw = Buffer.concat(chunks).toString('utf8');
      let q = {};
      try {
        q = raw ? JSON.parse(raw) : {};
      } catch {
        // (not JSON)
      }
      const u = req.url.split('?')[0];
      if (u === '/api/version') return send({ version: '0.30.0' });
      if (u === '/api/tags') return send({ models: o.models.map((m) => ({ name: m, model: m, size: 2e9, details: { parameter_size: '4B', quantization_level: 'Q4_K_M' } })) });
      if (u === '/api/ps') return send({ models: [] });
      if (u === '/v1/models') return send({ object: 'list', data: o.models.map((id) => ({ id, object: 'model' })) });
      if (u === '/v1/chat/completions') {
        o.v1.push(q);
        return send({ id: 'x', object: 'chat.completion', model: q.model, choices: [{ index: 0, message: { role: 'assistant', content: `Hi from ${name}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 } });
      }
      if (u === '/api/show') {
        if (!o.models.includes(q.model || q.name)) return send({ error: 'model not found' }, 404);
        return send({ capabilities: ['completion', 'tools'], details: { family: 'qwen3', parameter_size: '4B', quantization_level: 'Q4_K_M' }, model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 } });
      }
      if (u === '/api/pull') {
        o.pulls.push(q.model || q.name);
        if (!o.models.includes(q.model || q.name)) o.models.push(q.model || q.name);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`);
        return res.end(`${JSON.stringify({ status: 'success' })}\n`);
      }
      if (u === '/api/generate') return send({ model: q.model, response: '', done: true });
      if (u === '/api/chat') {
        if (!o.models.includes(q.model)) return send({ error: `model "${q.model}" not found, try pulling it first` }, 404);
        o.chats.push(q);
        o.open++;
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: 'Done ' }, done: false })}\n`);
        const wait = o.delay;
        await sleep(wait);
        o.open--;
        if (res.destroyed) return;
        res.write(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: `by ${name}.` }, done: false })}\n`);
        return res.end(`${JSON.stringify({ model: q.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 30, eval_count: 20, eval_duration: Math.max(1, wait) * 1e6, total_duration: (wait + 5) * 1e6 })}\n`);
      }
      send({ error: 'unknown' }, 404);
    });
  });
  return o;
}
const mom = pretendOllama('mother', ['qwen3:4b'], 1500);
const kid = pretendOllama('helper', ['llama3.2:3b'], 150);
const far = pretendOllama('far', ['qwen3:4b'], 150);
for (const o of [mom, kid, far]) await new Promise((r) => o.server.listen(0, '127.0.0.1', r));
const urlOf = (o) => `http://127.0.0.1:${o.server.address().port}`;

const quiet = { autoSetup: false, localAutoStart: false, localPreload: false, own: { on: false }, training: { on: false, perDay: 0 }, improve: { speed: false, reviews: false, playbooks: false, exams: false, tune: false }, autoUpgrade: false };
function dataDir(name, cfg) {
  const d = path.join(tmp, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ ...quiet, ...cfg }));
  return d;
}
const momData = dataDir('mother', { localUrl: urlOf(mom), defaultModel: 'qwen3:4b', localParallel: 1, modelSpeed: { 'qwen3:4b': { threads: 3, at: Date.now() } } });
const kidData = dataDir('helper', { localUrl: urlOf(kid), localParallel: 2, modelSpeed: { 'qwen3:4b': { threads: 5, at: Date.now() } } });
const port = await freePort();
const kidPort = await freePort();
const OWNER = 'owner-code-123456';
const start = (p, data, extra = {}) => spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(p), DATA_DIR: data, AGENTHQ_NO_AUTOSETUP: '1', NO_COLOR: '1', ...extra }, stdio: 'ignore' });
const mother = start(port, momData, { HOST: '0.0.0.0', ACCESS_TOKEN: OWNER });
let helper = start(kidPort, kidData, { HOST: '127.0.0.1' });

async function call(base, p, { method = 'GET', body, key = '' } = {}) {
  const headers = { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  const r = await fetch(`${base}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // (not JSON)
  }
  return { status: r.status, json, text };
}
const M = (p, o) => call(`http://127.0.0.1:${port}`, p, o);
const H = (p, o) => call(`http://127.0.0.1:${kidPort}`, p, o);
const up = (base) => until(() => fetch(`${base}/healthz`).then((r) => r.ok, () => false), 30_000, 250);
const agentCli = (args, cliEnv = {}) =>
  new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(ROOT, 'scripts', 'agent.js'), ...args], { env: { ...process.env, PORT: String(port), NO_COLOR: '1', AGENT_HQ_CONFIG: path.join(tmp, 'cli'), ...cliEnv }, timeout: 60_000, cwd: tmp }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
    child.stdin.end();
  });
const show = (r) => `exit ${r.code}; ${r.stdout.slice(0, 400)} | ${r.stderr.slice(-400)}`.replace(/\n/g, '⏎');
const helperRow = async () => (await M('/api/server/pool')).json?.workers?.find((w) => w.kind === 'agent-hq');
// tasks for the agents, all at once, and their ends
async function giveTasks(ids, prompt) {
  const made = [];
  for (const id of ids) made.push((await M(`/api/agents/${id}/tasks`, { method: 'POST', body: { prompt: `${prompt} (${id})` } })).json?.id);
  return made;
}
async function finished(taskIds, ms = 40_000) {
  let tasks = [];
  await until(async () => {
    tasks = await Promise.all(taskIds.map(async (t) => (await M(`/api/tasks/${t}`)).json));
    return tasks.every((t) => t && ['done', 'failed', 'canceled'].includes(t.status));
  }, ms, 300);
  return tasks;
}

try {
  ok(await up(`http://127.0.0.1:${port}`), 'the mother started');
  ok(await up(`http://127.0.0.1:${kidPort}`), 'the helper started');

  let r = await M('/api/server/pool');
  ok(r.status === 200 && r.json.on === true && r.json.workers.length === 0 && r.json.local?.slots === 1, `the mother's pool: on, nobody yet (${r.text.slice(0, 200)})`);
  ok(!r.json.lend?.joined, 'the mother lends to nobody');
  // HTTPS on, so the helper checks the mother's certificate by the key's fingerprint
  r = await M('/api/server/settings', { method: 'PUT', body: { https: { on: true, port: await freePort() } } });
  ok(r.status === 200, `HTTPS on at the mother (${r.text.slice(0, 200)})`);
  await until(async () => (await M('/api/server')).json?.listen?.https?.running, 10_000);
  r = await M('/api/server/pool/key', { method: 'POST', body: {} });
  if (r.status === 409 && r.json?.error === 'pool.notOpen') {
    console.log('(the helper end to end: skipped, this computer has no network address another PC could use)');
  } else {
    ok(r.status === 200 && r.json.key?.startsWith('HQJ1.'), `a join key (${r.text.slice(0, 200)})`);
    const key = r.json.key;
    const parsed = readJoinKey(key);
    ok(parsed.urls[0].startsWith('https://') && parsed.fingerprint.length === 64, `HTTPS first, with the fingerprint of the mother's certificate authority (${parsed.urls.join(' ')})`);

    // ---- joining ----
    r = await H('/api/server/lend', { method: 'POST', body: { key: 'HQJ1.broken' } });
    ok(r.status === 400 && r.json?.error === 'pool.badKey', `a broken key (${r.text.slice(0, 200)})`);
    r = await H('/api/server/lend', { method: 'POST', body: { key: makeJoinKey({ urls: parsed.urls, code: 'not-the-code', fingerprint: parsed.fingerprint }) } });
    ok(r.status === 401 && r.json?.error === 'pool.badCode', `a wrong code (${r.text.slice(0, 200)})`);
    r = await H('/api/server/lend', { method: 'POST', body: { key: makeJoinKey({ urls: parsed.urls.filter((u) => u.startsWith('https:')), code: parsed.code, fingerprint: '00'.repeat(32) }) } });
    ok(r.status >= 400 && /pool\.(fingerprint|badCert|noAnswer)/.test(r.json?.error || ''), `a certificate that isn't the one in the key is not trusted (${r.text.slice(0, 200)})`);
    r = await M('/api/server/lend', { method: 'POST', body: { key } });
    ok(r.status === 409 && r.json?.error === 'pool.self', `the mother can't join itself (${r.text.slice(0, 200)})`);
    r = await H('/api/server/lend', { method: 'POST', body: { key, name: 'Gaming PC' } });
    ok(r.status === 200 && r.json.url?.startsWith('https://'), `the helper joined, over HTTPS (${r.text.slice(0, 300)})`);
    const lendFile = fs.readFileSync(path.join(kidData, 'lend.json'), 'utf8');
    ok(!lendFile.includes(parsed.code), 'the helper keeps its token, not the code');
    let row = await until(async () => {
      const w = await helperRow();
      return w?.online && w.ready && w.models.includes('qwen3:4b') ? w : null;
    }, 30_000);
    ok(row, `the helper is online, ready, and downloaded the team's model (${JSON.stringify(await helperRow()).slice(0, 400)})`);
    ok(kid.pulls.includes('qwen3:4b'), 'the team\'s model was pulled on the helper (its owner allows downloads)');
    ok(row?.name === 'Gaming PC' && row.slots === 2 && row.hw?.cores > 0, 'its name, places and hardware');
    r = await H('/api/server/lend');
    ok(r.json?.joined && r.json.connected && r.json.mother, `the helper's side: joined and connected (${r.text.slice(0, 300)})`);

    // ---- tasks spread over both PCs ----
    const t1 = await giveTasks(['nova', 'atlas', 'quill', 'byte'], 'Say hello');
    let tasks = await finished(t1);
    ok(tasks.every((t) => t?.status === 'done'), `four tasks done (${tasks.map((t) => `${t?.status}:${String(t?.result || t?.error || '').slice(0, 60)}`).join(' | ')})`);
    ok(kid.chats.length >= 1 && mom.chats.length >= 1, `the work was spread: ${mom.chats.length} on the mother, ${kid.chats.length} on the helper`);
    ok(tasks.some((t) => /by helper/.test(t?.result || '')), 'an answer came from the helper');
    ok(mom.chats.every((q) => q.options?.num_thread === 3), 'the mother runs with its own threads');
    ok(kid.chats.length && kid.chats.every((q) => q.options?.num_thread === 5 && q.options.num_ctx > 0 && !('num_gpu' in q.options)), `…and the helper with its own, not the mother's (${JSON.stringify(kid.chats[0]?.options)})`);
    row = await helperRow();
    ok(row.done >= 1 && row.tokens > 0 && row.speed?.['qwen3:4b'] > 0, `the mother counts the helper's work and speed (${JSON.stringify({ done: row.done, tokens: row.tokens, speed: row.speed })})`);
    r = await H('/api/server/lend');
    ok(r.json?.done >= 1, 'the helper counts what it lent');

    // ---- the hours' history, for the page's chart ----
    let pv = (await M('/api/server/pool')).json;
    const sum = (h) => (h || []).reduce((a, x) => a + x.steps, 0);
    const hrow = pv.workers.find((w) => w.kind === 'agent-hq');
    ok(hrow.history?.length === 24 && sum(hrow.history) >= 1 && sum(pv.local.history) >= 1 && hrow.history.at(-1).tokens > 0, `the last 24 hours, hour by hour, on each PC (${sum(pv.local.history)} here, ${sum(hrow.history)} there)`);
    ok(hrow.canWake === hrow.canWake && Array.isArray(hrow.running) && Array.isArray(pv.local.running), 'what each PC writes right now');

    // ---- the speed test ----
    r = await M('/api/server/pool/measure', { method: 'POST', body: {} });
    const mres = r.json?.results || [];
    const here = mres.find((x) => x.id === 'local');
    const there = mres.find((x) => x.name === 'Gaming PC');
    ok(r.status === 200 && r.json.model === 'qwen3:4b' && here?.tps > 0 && there?.tps > here.tps, `the speed test: the team's model on both PCs, the helper faster (${r.text.slice(0, 300)})`);
    pv = (await M('/api/server/pool')).json;
    ok(pv.measured?.model === 'qwen3:4b' && !pv.measuring && pv.workers.find((w) => w.kind === 'agent-hq')?.speed?.['qwen3:4b'] === there?.tps, 'kept, and the measured speed is the helper\'s speed now');
    r = await M('/api/server/pool/measure', { method: 'POST', body: { model: '' } });
    ok(r.status === 200 || r.json?.error === 'pool.noModel', 'no model named: the team\'s');

    // ---- the model API and the Chat, on a helper ----
    r = await M('/api/server/keys', { method: 'POST', body: { name: 'robot', role: 'api' } });
    const robot = r.json?.key;
    ok(r.status === 201 && robot, `an API key (${r.text.slice(0, 200)})`);
    r = await M('/api/server/pool', { method: 'PUT', body: { mode: 'helpers' } });
    ok(r.status === 200 && r.json.mode === 'helpers', 'routing: helpers first');
    r = await M('/api/server/pool', { method: 'PUT', body: { mode: 'nonsense' } });
    ok(r.json?.mode === 'helpers', 'an unknown mode changes nothing');
    const askApi = () => M('/v1/chat/completions', { method: 'POST', key: robot, body: { model: 'qwen3:4b', messages: [{ role: 'user', content: 'hi' }] } });
    r = await askApi();
    ok(r.status === 200 && /Hi from helper/.test(r.json?.choices?.[0]?.message?.content || '') && kid.v1.length === 1 && !mom.v1.length, `the model API answered by the helper (${r.text.slice(0, 200)})`);
    ok(!('num_thread' in (kid.v1[0]?.options || {})), 'with the request as the program sent it');
    let gv = (await M('/api/server/gateway')).json;
    ok(gv.recent?.[0]?.pc === 'Gaming PC' && gv.recent[0].output === 4, `the gateway's list says which PC answered (${JSON.stringify(gv.recent?.[0])})`);
    // Ollama's own way, streamed, and seen while it runs
    kid.delay = 1500;
    const streaming = M('/ollama/api/chat', { method: 'POST', key: robot, body: { model: 'qwen3:4b', messages: [{ role: 'user', content: 'hi' }] } });
    // (from this PC itself, a key's request counts as this PC's)
    const seen = await until(async () => (await helperRow())?.running?.find((x) => x.label.startsWith('🔑') && x.path === '/api/chat'), 10_000, 100);
    ok(seen && seen.model === 'qwen3:4b', `what the helper writes right now: whose, which model (${JSON.stringify(seen)})`);
    r = await streaming;
    ok(r.status === 200 && /by helper/.test(r.text) && /"done":true/.test(r.text), `Ollama's own API, streamed from the helper (${r.text.slice(0, 200)})`);
    kid.delay = 150;
    // the Chat page
    r = await M('/api/chat', { method: 'POST', body: { url: urlOf(mom), model: 'qwen3:4b', terminal: false } });
    const chatId = r.json?.id;
    ok(r.status === 201 && chatId, `a chat (${r.text.slice(0, 200)})`);
    const kidChats = kid.chats.length;
    r = await M(`/api/chat/${chatId}/send`, { method: 'POST', body: { text: 'Hello?' } });
    const reply = await until(async () => {
      const c = (await M(`/api/chat/${chatId}`)).json;
      const last = c?.messages?.at(-1);
      return last?.role === 'assistant' && last.status !== 'streaming' ? last : null;
    }, 20_000);
    ok(reply?.status !== 'error' && reply?.pc === 'Gaming PC' && kid.chats.length > kidChats && JSON.stringify(reply.parts).includes('by helper'), `the Chat's answer written on the helper (${JSON.stringify(reply).slice(0, 300)})`);
    // this PC first: the helper only takes what doesn't fit here
    r = await M('/api/server/pool', { method: 'PUT', body: { mode: 'here' } });
    r = await askApi();
    ok(r.status === 200 && /Hi from mother/.test(r.json?.choices?.[0]?.message?.content || '') && mom.v1.length === 1, `routing: this PC first (${r.text.slice(0, 200)})`);
    let c0 = await agentCli(['pool', 'mode', 'fastest']);
    ok(c0.code === 0 && (await M('/api/server/pool')).json.mode === 'fastest', `agent pool mode (${show(c0)})`);
    c0 = await agentCli(['pool', 'mode', 'sideways']);
    ok(c0.code !== 0, 'agent pool mode: only the three');

    // ---- the helper lends only at its hours, and its own work first ----
    const nowH = new Date().getHours();
    const hh = (h) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
    r = await H('/api/server/lend', { method: 'PATCH', body: { hours: { on: true, from: hh(nowH + 2), to: hh(nowH + 3), days: [0, 1, 2, 3, 4, 5, 6] } } });
    ok(r.status === 200 && r.json.slots === 0 && !r.json.inHours && r.json.note === 'pool.hours' && r.json.hours.from === hh(nowH + 2), `outside its hours it lends nothing (${r.text.slice(0, 300)})`);
    row = await until(async () => {
      const w = await helperRow();
      return w?.note === 'pool.hours' ? w : null;
    }, 15_000);
    ok(row?.slots === 0, `…and the mother hears it (${JSON.stringify(row).slice(0, 200)})`);
    await M('/api/server/pool', { method: 'PUT', body: { mode: 'helpers' } });
    const kidV1 = kid.v1.length;
    r = await askApi();
    ok(r.status === 200 && kid.v1.length === kidV1, 'so even helpers-first runs here then');
    r = await H('/api/server/lend', { method: 'PATCH', body: { hours: { on: true, from: '09:00', to: '10:00', days: [] } } });
    ok(r.status === 400 && r.json?.error === 'pool.noDays', 'hours need a day');
    c0 = await agentCli(['lend', 'hours', 'off'], { PORT: String(kidPort) });
    ok(c0.code === 0 && (await H('/api/server/lend')).json.hours.on === false, `agent lend hours off (${show(c0)})`);
    c0 = await agentCli(['lend', 'own-first', 'off'], { PORT: String(kidPort) });
    ok(c0.code === 0 && (await H('/api/server/lend')).json.ownFirst === false, `agent lend own-first off (${show(c0)})`);
    await H('/api/server/lend', { method: 'PATCH', body: { ownFirst: true } });
    row = await until(async () => {
      const w = await helperRow();
      return w?.slots === 2 && !w.note ? w : null;
    }, 15_000);
    ok(row, 'back to lending at any hour');
    await M('/api/server/pool', { method: 'PUT', body: { mode: 'fastest' } });

    // ---- Wake-on-LAN, notifications, /metrics ----
    r = await M(`/api/server/pool/workers/${row.id}/wake`, { method: 'POST', body: {} });
    ok(row.canWake ? r.status === 200 && r.json.macs >= 1 : r.status === 409 && r.json?.error === 'pool.noMac', `waking a helper (its network cards ${row.canWake ? 'known' : 'unknown here'}: ${r.text.slice(0, 200)})`);
    r = await M('/api/server/pool', { method: 'PUT', body: { notify: false } });
    ok(r.json?.notify === false, 'notifications about helpers can be switched off');
    await M('/api/server/pool', { method: 'PUT', body: { notify: true } });
    const metrics = await fetch(`http://127.0.0.1:${port}/metrics`).then((x) => x.text());
    ok(/agenthq_pool_helper_up\{pc="Gaming PC",kind="agent-hq"\} 1/.test(metrics) && /agenthq_pool_helper_tokens_per_second\{pc="Gaming PC"/.test(metrics), 'the helpers in /metrics');
    c0 = await agentCli(['pool', 'measure']);
    ok(c0.code === 0 && /Gaming PC/.test(c0.stdout) && /tok\/s/.test(c0.stdout), `agent pool measure (${show(c0)})`);
    c0 = await agentCli(['top', '--once']);
    ok(c0.code === 0 && /⚡ Gaming PC/.test(c0.stdout) && /place\(s\)|working/.test(c0.stdout), `agent top shows the helper PCs (${show(c0)})`);

    // ---- paused: the mother does it alone ----
    await M(`/api/server/pool/workers/${row.id}`, { method: 'PATCH', body: { paused: true } });
    const before = kid.chats.length;
    tasks = await finished(await giveTasks(['nova', 'atlas'], 'Paused'));
    ok(tasks.every((t) => t?.status === 'done') && kid.chats.length === before, 'paused: nothing goes to the helper');
    await M(`/api/server/pool/workers/${row.id}`, { method: 'PATCH', body: { paused: false } });
    await until(async () => (await helperRow())?.ready && !(await helperRow()).paused, 15_000);

    // ---- the helper dies in the middle of a step ----
    kid.delay = 8000;
    const t3 = await giveTasks(['nova', 'atlas', 'quill'], 'Long one');
    const started = await until(() => kid.open > 0, 20_000, 100);
    ok(started, 'a step is running on the helper');
    helper.kill('SIGKILL');
    tasks = await finished(t3, 60_000);
    ok(tasks.every((t) => t?.status === 'done'), `the steps ran again on the mother, and the tasks were done (${tasks.map((t) => `${t?.status}:${String(t?.result || t?.error || '').slice(0, 60)}`).join(' | ')})`);
    row = await until(async () => {
      const w = await helperRow();
      return w && !w.online ? w : null;
    }, 45_000, 500);
    ok(row && !row.online, 'the helper is seen as gone');

    // ---- it comes back by itself (its token kept) ----
    kid.delay = 150;
    helper = start(kidPort, kidData, { HOST: '127.0.0.1' });
    ok(await up(`http://127.0.0.1:${kidPort}`), 'the helper started again');
    row = await until(async () => {
      const w = await helperRow();
      return w?.online && w.ready ? w : null;
    }, 30_000);
    ok(row, 'and joined again by itself');

    // ---- the CLI ----
    let c = await agentCli(['pool']);
    ok(c.code === 0 && /Gaming PC/.test(c.stdout) && /online/i.test(c.stdout), `agent pool lists the helpers (${show(c)})`);
    c = await agentCli(['pool', 'pause', 'Gaming PC']);
    ok(c.code === 0 && (await helperRow())?.paused, `agent pool pause (${show(c)})`);
    c = await agentCli(['pool', 'resume', 'Gaming PC']);
    ok(c.code === 0 && !(await helperRow())?.paused, `agent pool resume (${show(c)})`);
    c = await agentCli(['pool', 'key']);
    ok(c.code === 0 && /HQJ1\.[A-Za-z0-9_-]{20,}/.test(c.stdout), `agent pool key (${show(c)})`);
    c = await agentCli(['join', 'HQJ1.broken'], { PORT: String(kidPort) });
    ok(c.code !== 0, `agent join with a broken key fails (${show(c)})`);

    // ---- removed by the mother ----
    c = await agentCli(['pool', 'remove', 'Gaming PC']);
    ok(c.code === 0 && !(await helperRow()), `agent pool remove (${show(c)})`);
    r = await until(async () => {
      const v = (await H('/api/server/lend')).json;
      return v && !v.joined ? v : null;
    }, 30_000);
    ok(r && r.removed, `the helper hears it was removed (${JSON.stringify(r).slice(0, 200)})`);
  }

  // ---- an Ollama on another PC, by its address ----
  r = await M('/api/server/pool/ollamas', { method: 'POST', body: { url: 'http://127.0.0.1:1', name: 'Nothing' } });
  ok(r.status >= 400 && r.json?.error === 'pool.noOllama', `no Ollama there (${r.text.slice(0, 200)})`);
  r = await M('/api/server/pool/ollamas', { method: 'POST', body: { url: urlOf(far), name: 'Far box', slots: 2 } });
  ok(r.status === 201 && r.json.id, `an Ollama added by its address (${r.text.slice(0, 200)})`);
  const farId = r.json.id;
  r = await M('/api/server/pool/ollamas', { method: 'POST', body: { url: urlOf(far) } });
  ok(r.status === 409 && r.json?.error === 'pool.already', 'not twice');
  await until(async () => (await M('/api/server/pool')).json?.workers?.find((w) => w.id === farId)?.ready, 30_000);
  const tasks = await finished(await giveTasks(['nova', 'atlas', 'quill'], 'Far away'));
  ok(tasks.every((t) => t?.status === 'done') && far.chats.length >= 1, `tasks ran on the Ollama by address too (${far.chats.length} there; ${tasks.map((t) => t?.status).join(' ')})`);
  ok(far.chats.every((q) => !('num_thread' in (q.options || {}))), 'without this PC\'s own settings');
  r = await M(`/api/server/pool/workers/${farId}`, { method: 'DELETE' });
  ok(r.status === 200 && !(await M('/api/server/pool')).json.workers.length, 'and removed');

  // ---- the pool off ----
  r = await M('/api/server/pool', { method: 'PUT', body: { on: false } });
  ok(r.status === 200 && r.json.on === false, 'the pool switched off');
  r = await M('/pool/join', { method: 'POST', body: { code: 'x' } });
  ok(r.status === 403 && r.json?.error === 'pool.off', 'nobody joins then');
  r = await M('/pool/hello', { method: 'POST', body: {} });
  ok(r.status === 401, 'and /pool/ needs a helper\'s token');
} finally {
  mother.kill();
  helper.kill();
  for (const o of [mom, kid, far]) o.server.close();
  await sleep(400);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}

if (failures) {
  console.error(`\n${failures} power check(s) failed.`);
  process.exit(1);
}
console.log('Power checks passed: join keys, helpers joining over HTTPS, the team\'s model downloaded, tasks spread over PCs, a helper dying, an Ollama by address, the agent pool commands.');
