// Checks of how this PC's local AI engine is run (server/local.js,
// server/providers.js, server/speed.js, server/own): whether a request thinks
// first (the user's "low" always wins), Ollama's start settings when Agent HQ
// starts it or takes it over (what the user set stays), num_batch (the
// setting, and a model the speed test found slower with it), the speed
// test's choices (flash attention, the batch size), our own AI's "Teach it
// now" kept while the team works, and — against a pretend Ollama — one model
// in memory: whose turn it is, other models waiting, a model swapped in, a
// model that doesn't fit (the one before is loaded back), a hold (a restart,
// the speed test), and what the screens are told of it all (turnView).
// Run by `npm run check`.
import http from 'node:http';

process.env.HQ_OWN_QUIET_MS = '40'; // (our own AI: the team idle this long before it learns)
process.env.HQ_TURN_FAIR_MS = '700'; // (another model waits this long at most for a task in the middle of its work)
const { Config } = await import('../server/config.js');
const { BATCH_SIZES, cleanBatch, engineEnv, engineSignature, hostFits, isMemoryError, localBase, runOptions, takeoverPlan, thinkFor, thinkRefused } = await import('../server/local.js');
const { engineState, holdEngine, modelTurn, setEngine, turnView, yieldSlot } = await import('../server/providers.js');
const { batchWorks, chooseFlash } = await import('../server/speed.js');
const { takeoverDue } = await import('../server/host.js');
const { OwnAI } = await import('../server/own/index.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const eq = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} (wanted ${JSON.stringify(b)})`);

// ---------- thinking: the user's choice first ----------
const CAN = ['completion', 'tools', 'thinking'];
eq(thinkFor({ effort: 'low', capabilities: CAN, plan: true, helps: 'yes' }), false, "low: never thinks, not even to plan or when the exam says it helps");
eq(thinkFor({ effort: 'low', capabilities: ['completion'] }), false, 'low: "think": false also for a model that can\'t think');
eq(thinkFor({ effort: 'auto', capabilities: ['completion'], plan: true }), undefined, "auto: a model that can't think is asked without it");
eq(thinkFor({ effort: 'medium', capabilities: null }), undefined, 'medium: unknown capabilities, asked without it');
eq(thinkFor({ effort: 'medium', capabilities: CAN }), true, 'medium: thinks at every step');
eq(thinkFor({ effort: 'medium', capabilities: CAN, off: true }), false, 'a step asked without thinking (it got stuck) stays without');
eq(thinkFor({ effort: 'auto', capabilities: CAN, plan: true }), true, 'auto: plans at the start');
eq(thinkFor({ effort: 'auto', capabilities: CAN, plan: false }), false, 'auto: works without thinking after the plan');
eq(thinkFor({ effort: 'auto', capabilities: CAN, plan: false, helps: 'yes' }), true, 'auto: the exam found it helps → every step');
eq(thinkFor({ effort: 'auto', capabilities: CAN, plan: true, helps: 'worse' }), false, 'auto: the exam found it worse → never, not even to plan');
ok(thinkRefused('json: unknown field "think"'), 'an old Ollama that doesn\'t know "think" is asked again without it');
ok(thinkRefused('"llama3" does not support thinking'), 'a model that can\'t think is asked again without it');
ok(!thinkRefused('model requires more system memory (12 GiB) than is available; thinking aside'), 'a memory error is never taken for "no thinking"');
ok(!thinkRefused('connection refused'), 'another error is an error');

// ---------- Ollama's start settings ----------
eq(engineSignature({}), 'p0 f1 kv-', 'the signature of a plain start (flash attention on)');
eq(engineSignature({ parallel: 2, flash: true, kvCache: 'q8_0' }), 'p2 f1 kvq8_0', 'agents at once, flash attention, the memory type');
eq(engineSignature({ parallel: 2, flash: false, kvCache: 'q8_0' }), 'p2 f0 kv-', 'without flash attention the memory type doesn\'t apply');
ok(engineSignature({ flash: true }) !== engineSignature({ flash: false }), 'flash attention on or off: a different start');
const BASE_EX = 'http://127.0.0.1:11434';
ok(hostFits('0.0.0.0', BASE_EX), "the user's OLLAMA_HOST=0.0.0.0 serves this address (and the network): kept");
ok(hostFits('0.0.0.0:11434', BASE_EX) && hostFits('http://localhost:11434/', BASE_EX) && hostFits('[::]:11434', BASE_EX), 'with a port, a scheme, IPv6');
ok(!hostFits('127.0.0.1:11500', BASE_EX), 'another port doesn\'t serve this address');
ok(!hostFits('192.168.1.9', BASE_EX), 'another computer\'s address doesn\'t serve this one');
ok(!hostFits('', BASE_EX) && !hostFits('::::', BASE_EX), 'nothing (or nonsense) serves nothing');
const saved = {};
for (const k of ['OLLAMA_HOST', 'OLLAMA_FLASH_ATTENTION', 'OLLAMA_KV_CACHE_TYPE', 'OLLAMA_NUM_PARALLEL', 'OLLAMA_MODELS']) {
  saved[k] = process.env[k];
  delete process.env[k];
}
let env = await engineEnv('http://127.0.0.1:11500', { parallel: 2, flash: true, kvCache: 'q8_0' });
eq([env.OLLAMA_HOST, env.OLLAMA_NUM_PARALLEL, env.OLLAMA_FLASH_ATTENTION, env.OLLAMA_KV_CACHE_TYPE], ['127.0.0.1:11500', '2', '1', 'q8_0'], "Agent HQ's settings when the user set none");
env = await engineEnv(BASE_EX, { flash: false, kvCache: 'q8_0' });
eq([env.OLLAMA_FLASH_ATTENTION, env.OLLAMA_KV_CACHE_TYPE, env.OLLAMA_NUM_PARALLEL], ['0', undefined, undefined], 'flash attention off is said out loud ("0"), and the memory type goes with it');
Object.assign(process.env, { OLLAMA_HOST: '0.0.0.0', OLLAMA_FLASH_ATTENTION: '0', OLLAMA_NUM_PARALLEL: '4', OLLAMA_MODELS: '/big/disk/models' });
env = await engineEnv(BASE_EX, { parallel: 1, flash: true, kvCache: 'q4_0' });
eq([env.OLLAMA_HOST, env.OLLAMA_FLASH_ATTENTION, env.OLLAMA_NUM_PARALLEL, env.OLLAMA_MODELS, env.OLLAMA_KV_CACHE_TYPE], ['0.0.0.0', '0', '4', '/big/disk/models', 'q4_0'], "what the user set stays (address, flash attention, agents at once, where the models are)");
process.env.OLLAMA_HOST = '127.0.0.1:9999';
env = await engineEnv(BASE_EX, {});
eq(env.OLLAMA_HOST, '127.0.0.1:11434', "a user's OLLAMA_HOST that doesn't serve the address Agent HQ uses gives way to it");
for (const [k, v] of Object.entries(saved)) {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
}

// ---------- taking an Ollama over: what may be stopped, and when it's tried again ----------
const ME = { pid: 500, name: 'ollama', ppid: 400, uid: 1000 };
eq(takeoverPlan({ pid: 7, name: 'node' }, null, { uid: 1000, port: 11434 }).permanent, true, "a port that isn't Ollama's: left alone for good");
ok(!takeoverPlan({ pid: 7, name: 'node' }, null, {}).stop, '… and nothing is stopped');
let plan = takeoverPlan(ME, { pid: 400, name: 'bash', uid: 1000 }, { uid: 1000 });
eq(plan.stop, [500], 'Ollama started in a terminal: only Ollama is stopped (never the terminal)');
plan = takeoverPlan({ ...ME, name: 'ollama.exe' }, { pid: 400, name: 'ollama app.exe' }, {});
eq([plan.stop, plan.app], [[400, 500], 'ollama app.exe'], 'the Ollama app first (it would start it again at once), then Ollama');
plan = takeoverPlan({ ...ME, name: 'ollama.exe' }, { pid: 400, name: 'services.exe' }, {});
ok(!plan.stop && plan.permanent && plan.service, 'a Windows service: used as it is, nothing stopped, not tried again by itself');
ok(!takeoverPlan({ ...ME, name: 'ollama.exe' }, { pid: 400, name: 'nssm.exe' }, {}).stop, 'a service started by NSSM: the same');
plan = takeoverPlan({ ...ME, uid: 997 }, { pid: 1, name: 'systemd', uid: 0 }, { uid: 1000 });
ok(!plan.stop && plan.permanent && /systemctl/.test(plan.error), "Linux's Ollama service (another user): used as it is, with how to change that");
eq(takeoverPlan({ ...ME, uid: 997 }, { pid: 1, name: 'systemd' }, { uid: 0 }).stop, [500], 'Agent HQ as root may stop it (a service that starts it again is found out then)');
eq(takeoverPlan(ME, { pid: 1, name: 'systemd', uid: 0 }, { uid: 1000 }).stop, [500], "this user's own Ollama left behind (its terminal or an earlier Agent HQ gone): taken over");
const T0 = 1_000_000_000;
ok(takeoverDue(null, { now: T0 }) && takeoverDue({ ok: true, at: T0 }, { now: T0 + 1 }), 'never tried, or it worked before: now');
ok(!takeoverDue({ ok: false, at: T0, fails: 1 }, { now: T0 + 29 * 60_000 }), 'a failed try: not again within half an hour');
ok(takeoverDue({ ok: false, at: T0, fails: 1 }, { now: T0 + 31 * 60_000 }), '… then again');
ok(!takeoverDue({ ok: false, at: T0, fails: 2 }, { now: T0 + 50 * 60_000 }) && takeoverDue({ ok: false, at: T0, fails: 2 }, { now: T0 + 61 * 60_000 }), 'the second failure waits twice as long');
ok(!takeoverDue({ ok: false, at: T0, fails: 3 }, { now: T0 + 99 * 3600_000 }), 'after three failures: only by hand');
ok(!takeoverDue({ ok: false, at: T0, fails: 1, permanent: true }, { now: T0 + 99 * 3600_000 }), "one that can't work (a service, another program that starts it again): never by itself");
ok(takeoverDue({ ok: false, at: T0, fails: 3, permanent: true }, { force: true, now: T0 }), "the user's Start / Restart: always");

// ---------- num_batch ----------
eq(BATCH_SIZES, [256, 512, 1024, 2048], 'the sizes to pick from');
eq([cleanBatch(1024), cleanBatch('2048'), cleanBatch(300), cleanBatch(undefined), cleanBatch(-1)], [1024, 2048, 512, 512, 512], 'a size not in the list becomes 512');
const batchOf = (data, speed) => Config.prototype.batchFor.call({ data, speedOf: () => speed }, 'm', speed);
eq(batchOf({ localBatchOn: false, localBatch: 1024 }, null), 0, 'switched off: the engine decides');
eq(batchOf({ localBatchOn: true, localBatch: 1024 }, null), 1024, 'switched on: the size goes with every request');
eq(batchOf({ localBatchOn: true, localBatch: 1024 }, { batch: { size: 1024, ok: false } }), 0, 'a model the speed test found slower with that size goes without it');
eq(batchOf({ localBatchOn: true, localBatch: 2048 }, { batch: { size: 1024, ok: false } }), 2048, 'another size than the one found slower: tried (and measured again)');
eq(batchOf({ localBatchOn: true, localBatch: 1024 }, { batch: { size: 1024, ok: true } }), 1024, 'a size that paid for itself stays');

// ---------- the speed test's choices ----------
eq(chooseFlash({ off: { promptTps: 300, tps: 20 }, on: { promptTps: 420, tps: 21 } }), true, 'flash attention reads faster: on');
eq(chooseFlash({ off: { promptTps: 300, tps: 20 }, on: { promptTps: 250, tps: 22 } }), false, 'it reads slower with it: off');
eq(chooseFlash({ off: { promptTps: 300, tps: 20 }, on: { promptTps: 320, tps: 8 } }), false, 'faster reading but writing at less than half the speed: off');
eq(chooseFlash({ off: { error: 'x' }, on: { promptTps: 100, tps: 5 } }), true, 'only "on" could be measured: on');
eq(chooseFlash({ off: { promptTps: 100, tps: 5 }, on: { error: 'out of memory' } }), false, 'only "off" could be measured: off');
eq(chooseFlash({ off: { error: 'x' }, on: { error: 'y' } }), null, 'neither: it stays as it was');
const tried = { 512: { ok: true, promptTps: 400, gpuPct: 100 }, 1024: { ok: true, promptTps: 480, gpuPct: 100 }, 2048: { ok: true, promptTps: 520, gpuPct: 80 }, 256: { ok: false } };
ok(batchWorks(1024, tried), 'a bigger size that reads faster with the model as much on the card: kept');
ok(!batchWorks(2048, tried), 'faster, but less of the model on the graphics card: not kept');
ok(!batchWorks(256, tried), "a size that didn't work: not kept");
ok(batchWorks(512, tried) && batchWorks(1024, { 1024: { ok: true, promptTps: 1 } }), '512 itself, or nothing to compare with: kept');
ok(!batchWorks(1024, { ...tried, 1024: { ok: true, promptTps: 390, gpuPct: 100 } }), 'slower than 512: not kept');

// ---------- our own AI: "Teach it now" while the team works ----------
{
  const sent = [];
  const own = Object.create(OwnAI.prototype);
  Object.assign(own, {
    config: { data: { own: { on: true, learnMinutes: 60, jobs: {} } } },
    runtime: { running: new Map(), improving: null },
    teamBusy: false, teachPending: 0, teachUntil: 0, holdUntil: 0, restUntil: 0, idleSince: 0, learning: false, swapping: false, child: null, tutor: null,
    live: {}, webReading: null, feedAbort: null, lastUsed: 0,
    guess() {}, maybeWarm() {}, maybeReadWeb() {}, maybeFeedLibrary() {}, budgetLeft: () => 0,
    mind: () => ({ send: (m) => sent.push(m) }),
  });
  own.runtime.running.set('t1', {}); // a task runs
  eq(own.teach(5), 'queued', 'a task runs: "Teach it now" is kept for later');
  ok(own.teachPending === 5 * 60_000 && !sent.length && !own.learning, 'five minutes kept, nothing learned yet');
  own.runtime.running.clear();
  own.tick(false); // the tick still sees the team busy (a task just ended)
  ok(own.teachPending && !sent.length, 'not while the team is busy');
  own.tick(true); // idle now
  ok(!sent.length && own.teachPending, 'not at once when the team goes idle: it waits a quiet while first');
  await sleep(60);
  own.tick(true);
  ok(sent.length === 1 && sent[0].cmd === 'learn' && own.learning && !own.teachPending, `once the team has been idle a while it learns (${JSON.stringify(sent)})`);
  ok(own.teachUntil - Date.now() > 4 * 60_000, 'for the five minutes kept');
  own.child = { send: (m) => sent.push(m) };
  own.tick(false); // the team needs the PC again
  ok(sent.some((m) => m.cmd === 'pause'), 'cut short by the team: the mind is told to stop');
  ok(own.teachPending > 4 * 60_000 && !own.teachUntil, `the rest is kept (${Math.round(own.teachPending / 1000)} s)`);
  own.learning = false;
  own.teamBusy = false;
  own.holdUntil = Date.now() + 60_000; // the speed test measures the PC
  eq(own.teach(5), 'queued', 'the PC\'s speed is being measured: kept too');
  own.holdUntil = 0;
  own.config.data.own.on = false;
  own.tick(true);
  ok(own.teachPending === 0, 'our own AI switched off: nothing is kept');
}

// ---------- our own AI: its web reading stopped for the team doesn't use the topic up ----------
{
  const own = Object.create(OwnAI.prototype);
  let pages = [];
  Object.assign(own, {
    config: { data: { own: { on: true, web: true, webPerDay: 20 } } },
    runtime: {},
    webReading: null,
    state: { webTopics: [], webAt: 0, days: {} },
    records: { tasks: [{ id: 7, own: true, outcome: 'done', text: 'Write the spring catalogue for the shop' }] },
    readWeb: (_, { signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ pages, found: 3 }))),
    save() {},
    emit() {},
  });
  own.maybeReadWeb(Date.now());
  ok(own.webReading && own.state.webTopics.includes('7'), 'it looks the newest task up while the team is idle');
  own.webReading.abort(); // the team needs the PC (tick)
  await sleep(5);
  ok(!own.webReading && !own.state.webTopics.includes('7') && own.state.webAt === 0, 'stopped before a page was read: the topic is looked up next time');
  own.maybeReadWeb(Date.now());
  ok(own.webReading && own.state.webTopics.includes('7'), 'and it is, the next time the team is idle');
  pages = [{ url: 'https://example.org/a', title: 'a', chars: 900 }];
  own.webReading.abort();
  await sleep(5);
  ok(own.state.webTopics.includes('7') && own.state.webLast?.pages === 1, 'a page was read before it stopped: that counts');
}

// ---------- one model in memory (a pretend Ollama) ----------
const fake = { loaded: new Set(), calls: [], failLoad: new Set(), slowUnload: 0 };
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  const json = (code, data) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (req.url === '/api/ps') return json(200, { models: [...fake.loaded].map((name) => ({ name, size: 4 * 1024 ** 3, size_vram: 4 * 1024 ** 3, expires_at: new Date(Date.now() + 600_000).toISOString() })) });
  if (req.url === '/api/show') return json(200, { capabilities: ['completion', 'tools'], model_info: { 'general.architecture': 'llama', 'llama.context_length': 32768 } });
  if (req.url === '/api/generate') {
    if (j.keep_alive === 0) {
      fake.calls.push(['unload', j.model]);
      // (Ollama says it at once, and lets go of the memory a moment later)
      setTimeout(() => fake.loaded.delete(j.model), fake.slowUnload);
      return json(200, { done: true });
    }
    fake.calls.push(['load', j.model, j.options || null]);
    if (fake.failLoad.has(j.model)) return json(500, { error: `model requires more system memory (24.0 GiB) than is available (11.2 GiB)` });
    fake.loaded.add(j.model);
    return json(200, { done: true });
  }
  json(404, { error: 'not found' });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = localBase(`http://127.0.0.1:${server.address().port}`);

// num_batch goes with the model's loading options
eq(await runOptions(BASE, 'qwen3:8b', { context: 8192, batch: 1024 }), { num_ctx: 8192, num_batch: 1024 }, 'num_batch with the loading options');
eq(await runOptions(BASE, 'qwen3:8b', { context: 65536, batch: 0, speed: { ctx: 16384, threads: 6 } }), { num_ctx: 16384, num_thread: 6 }, 'without it: the speed profile alone');

const told = { errors: [], switches: [], turns: [] };
setEngine({
  base: BASE,
  keepAlive: () => '5m',
  optionsFor: async (model) => ({ num_ctx: 4096, model }),
  onError: (model, error) => told.errors.push({ model, error: String(error) }),
  onSwitch: (model, unloaded) => told.switches.push({ model, unloaded }),
  onTurn: (view) => told.turns.push(view),
});
const settled = (p) => {
  const s = { done: false, value: null, error: null };
  p.then((v) => Object.assign(s, { done: true, value: v }), (e) => Object.assign(s, { done: true, error: e }));
  return s;
};
const until = async (cond, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(20);
  return cond();
};

// the first model gets the turn (nothing to make room for: its request loads it)
const a1 = await modelTurn('alpha', { base: BASE, label: 'a1' });
fake.loaded.add('alpha'); // (its request loaded it)
eq(turnView().model, 'alpha', 'the first model has the turn');
ok(!fake.calls.length, 'nothing was unloaded or loaded for it (its own request loads it)');
const a2 = await modelTurn('alpha:latest', { base: BASE, label: 'a2' });
ok(typeof a2 === 'function', 'another request for the same model goes at once (alpha = alpha:latest)');
a2();

// another model waits while the first one works
const b = settled(modelTurn('beta', { base: BASE, label: 'b' }));
await sleep(150);
ok(!b.done, 'a request for another model waits while the one in memory works');
let tv = turnView();
ok(tv.model === 'alpha' && tv.waiting.length === 1 && tv.waiting[0].model === 'beta' && tv.waiting[0].n === 1, `the screens see beta waiting (${JSON.stringify(tv)})`);
ok(told.turns.some((v) => v.waiting.some((w) => w.model === 'beta')), 'and are told so (onTurn)');
ok(engineState().busy && engineState().waiting.includes('beta'), 'engineState: busy, beta waiting');
// while beta waits, a new task for alpha doesn't join the turn
const a3 = settled(modelTurn('alpha', { base: BASE, label: 'a3' }));
await sleep(100);
ok(!a3.done, 'while another model waits, a new task for the one in memory waits too (no one jumps the line)');

// the first one's work ends: beta's turn — alpha leaves memory, beta comes in
a1();
ok(await until(() => b.done), 'once the work for alpha is done, beta gets its turn');
ok(!b.error, `beta's turn came without an error (${b.error?.message || ''})`);
eq(fake.calls.slice(0, 2), [['unload', 'alpha'], ['load', 'beta', { num_ctx: 4096, model: 'beta' }]], 'alpha left memory first, then beta was loaded with its own options');
ok([...fake.loaded].join() === 'beta', `only beta is in memory (${[...fake.loaded].join()})`);
ok(told.switches.length === 1 && told.switches[0].model === 'beta' && told.switches[0].unloaded.includes('alpha'), 'the host is told of the swap (onSwitch)');
ok(told.turns.some((v) => v.switching === 'beta'), 'the screens saw beta being swapped in');
eq(turnView().model, 'beta', 'beta has the turn now');
ok(!a3.done, 'alpha\'s late request now waits for beta\'s work');
b.value?.();
ok(await until(() => a3.done), 'beta done: alpha comes back for the request that waited');
ok(!a3.error && [...fake.loaded].join() === 'alpha', `alpha is back in memory, alone (${[...fake.loaded].join()})`);
a3.value?.();

// a model that doesn't fit: the one before is loaded back, the request fails with why
fake.calls.length = 0;
fake.failLoad.add('huge');
const h1 = settled(modelTurn('huge', { base: BASE, label: 'h1' }));
ok(await until(() => h1.done), "the request for a model that doesn't fit ends");
ok(h1.error?.message === 'err.localMemory', `it fails with "not enough memory" (${h1.error?.message})`);
ok(String(h1.error?.detail || '').includes('requires more system memory'), 'with Ollama\'s own words');
eq(fake.calls.map((c) => c.slice(0, 2)), [['unload', 'alpha'], ['load', 'huge'], ['load', 'alpha']], 'alpha made room, huge failed, alpha was loaded back');
ok([...fake.loaded].join() === 'alpha' && turnView().model === 'alpha', 'not left without a model: alpha is back and has the turn');
ok(told.errors.length === 1 && told.errors[0].model === 'huge' && isMemoryError(told.errors[0].error), 'the host is told why (onError)');
const callsBefore = fake.calls.length;
const h2 = settled(modelTurn('huge', { base: BASE, label: 'h2' }));
ok(await until(() => h2.done, 500) && h2.error?.message === 'err.localMemory', 'asked again at once: it fails at once …');
ok(fake.calls.length === callsBefore, '… without unloading alpha again for nothing');

// a hold (a restart, the speed test): new requests wait until it's let go
const rel = await holdEngine({ why: 'tune' });
eq(turnView().held, 'tune', 'the screens see what holds the engine');
const c1 = settled(modelTurn('alpha', { base: BASE, label: 'c1' }));
const elsewhere = settled(modelTurn('alpha', { base: 'http://192.168.1.50:11434', label: 'far' }));
await sleep(150);
ok(!c1.done, 'held: even the model in memory waits');
ok(elsewhere.done && !elsewhere.error, "an Ollama on another computer isn't held (and has no turns)");
elsewhere.value?.();
rel();
ok(await until(() => c1.done) && !c1.error, 'let go: the request goes');
eq(turnView().held, '', 'nothing holds it any more');
ok(fake.calls.length === callsBefore, 'alpha was in memory already: nothing unloaded or loaded again');
c1.value?.();

// a task that's away for a moment keeps its model's turn; yieldSlot ends that
const task = { id: 'task-1' };
const t1 = await modelTurn('alpha', { base: BASE, owner: task, keep: true, label: 't1' });
t1(); // (a step ended: the task comes back for its next one)
const d = settled(modelTurn('delta', { base: BASE, label: 'd' }));
await sleep(150);
ok(!d.done, "another model waits for a task in the middle of its work (it'll be back for its next step)");
yieldSlot(task); // the task is finished (or waits for the user)
ok(await until(() => d.done) && !d.error, 'the task let go: delta gets its turn');
ok([...fake.loaded].join() === 'delta', `delta alone in memory (${[...fake.loaded].join()})`);
d.value?.();

// a request that may not load a model (reading ahead, the tutor): another model has the turn → it ends at once,
// and it isn't in the way of the model in memory meanwhile
fake.calls.length = 0;
const n1 = settled(modelTurn('alpha', { base: BASE, noSwitch: true, label: 'n1' }));
ok(await until(() => n1.done, 300) && n1.error && /another model has the turn/.test(n1.error.message), `a no-load request for a model not in its turn ends at once (${n1.error?.message})`);
const keepGoing = await modelTurn('delta', { base: BASE, label: 'k1' });
const n2 = settled(modelTurn('alpha', { base: BASE, noSwitch: true, label: 'n2' }));
const k2 = settled(modelTurn('delta', { base: BASE, label: 'k2' }));
ok(await until(() => k2.done, 300) && !k2.error, "new work for the model in memory isn't held back by a no-load request");
ok(n2.done && n2.error, '… which ended');
k2.value?.();
const n3 = settled(modelTurn('delta', { base: BASE, noSwitch: true, label: 'n3' }));
ok(await until(() => n3.done, 300) && !n3.error, 'a no-load request for the model in memory goes');
n3.value?.();
keepGoing();
ok(!fake.calls.length, 'nothing loaded or unloaded for any of them');

// a task that keeps working doesn't keep another model out for ever: after HQ_TURN_FAIR_MS it gets its turn
const long = { id: 'long-task' };
let stepRelease = await modelTurn('delta', { base: BASE, owner: long, keep: true, label: 'L' });
const g = settled(modelTurn('gamma', { base: BASE, label: 'g' }));
let steps = 1;
let waitedStep = null;
const started = Date.now();
while (!g.done && Date.now() - started < 3000) {
  // the task's step ends and its next one starts at once (it's in the middle of its work)
  stepRelease();
  const next = settled(modelTurn('delta', { base: BASE, owner: long, keep: true, label: 'L' }));
  await until(() => next.done || g.done, 300);
  if (!next.done) {
    waitedStep = next;
    break;
  }
  stepRelease = next.value;
  steps++;
  await sleep(60);
}
ok(steps > 3, `the task worked on for a while first (${steps} steps)`);
ok(await until(() => g.done, 2000) && !g.error, 'then gamma got its turn, though the task kept working');
ok(Date.now() - started >= 600, `not before its fair wait (${Date.now() - started} ms)`);
ok(waitedStep && !waitedStep.done, "the task's next step waits for gamma's work");
g.value?.();
ok(await until(() => waitedStep?.done, 2000) && !waitedStep.error, 'gamma done: the task goes on, its model loaded back');
ok([...fake.loaded].join() === 'delta', `delta back in memory, alone (${[...fake.loaded].join()})`);
waitedStep?.value?.();
yieldSlot(long);

// another local AI app at this address (LM Studio…): no turns there
setEngine({ kind: 'openai' });
const heldNow = await holdEngine({ why: 'restart' });
const lm = settled(modelTurn('anything', { base: BASE, label: 'lm' }));
await sleep(30);
ok(lm.done && !lm.error, "another local AI app isn't held, nor given turns (it keeps as many models as it likes)");
lm.value?.();
heldNow();
setEngine({ kind: 'ollama' });

// a request that gives up while waiting is no longer counted
const t2 = await modelTurn('delta', { base: BASE, label: 't2' });
const ctl = new AbortController();
const e = settled(modelTurn('echo', { base: BASE, signal: ctl.signal, label: 'e' }));
await sleep(80);
ok(turnView().waiting.some((w) => w.model === 'echo'), 'echo waits');
ctl.abort();
ok(await until(() => e.done) && e.error, 'stopped while waiting: it ends');
ok(!turnView().waiting.length, 'and the screens no longer see it waiting');
t2();
await sleep(50);
ok(!engineState().busy, 'all done: the engine is free');

server.close();
if (failures) {
  console.error(`\n${failures} engine check(s) failed.`);
  process.exit(1);
}
console.log('Engine checks passed: thinking as the user chose, Ollama\'s start settings, taking Ollama over (what may be stopped, when again), num_batch, the speed test\'s choices, "Teach it now" kept while the team works, a web reading stopped for the team, one model in memory (turns, waiting, a swap, a model that doesn\'t fit, holds, no-load requests, a fair wait, other apps, the screens told).');
