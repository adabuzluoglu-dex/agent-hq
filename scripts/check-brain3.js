// Checks of our own AI as a whole (server/own): it learns in its own process,
// becomes Brain 3 once it has read enough (here: 4,000 tokens, not
// 10 million), answers the OpenAI way at /own/v1, keeps versions, is exported
// as one file and imported on "another PC" (a second data folder), refuses a
// damaged file, and its tutor (Brain 1 or Brain 2, pretend ones here) teaches
// it lessons it learns from. Run by `npm run check`.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// (small and quick: the first size only, one core, Brain 3 after 4,000 tokens)
Object.assign(process.env, { HQ_OWN_MAX_STAGE: '0', HQ_OWN_THREADS: '1', HQ_BRAIN3_TOKENS: '4000', HQ_TUTOR_EVERY_MS: '1000' });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { OwnAI, BRAIN3_TOKENS } = await import('../server/own/index.js');
const { readOwnPackage, packOwn, versionOf, stageOf } = await import('../server/own/package.js');
const { Tutor, cleanLesson, gradeTrend } = await import('../server/own/tutor.js');
const { serveOwn, promptOf, turnsOf } = await import('../server/own/serve.js');
const { MARKS, Tokenizer, conversationTokens, trainBpe } = await import('../server/own/bpe.js');
const { cleanOwn } = await import('../server/config.js');
const { unzipSync, zipSync } = await import('fflate');

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function makeOwn(dataDir, own = {}) {
  const config = { data: { own: cleanOwn({ web: false, ...own }), offline: true, coach: { provider: '' } }, update() {} };
  const store = { tasks: new Map(), growth: {} };
  return new OwnAI({ config, store, dataDir, appRoot: ROOT, agents: ['nova'], appVersion: 'test' });
}

// it learns for a while; resolves when its mind says it has
function learnFor(own, ms) {
  return new Promise((resolve) => {
    const started = own.learn(ms);
    if (!started) return resolve(false);
    const t = setInterval(() => {
      if (!own.learning) {
        clearInterval(t);
        resolve(true);
      }
    }, 100);
  });
}

async function until(test, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await pause(150);
  }
  return false;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-brain3-'));
const a = makeOwn(path.join(tmp, 'a'));
const b = makeOwn(path.join(tmp, 'b'));
let server;
try {
  // ---------- it learns, and becomes Brain 3 ----------
  ok(await until(() => {
    a.mind();
    return a.mindReady;
  }, 60_000), 'its mind starts');
  ok(!a.isBrain3 && a.brain3View().at === BRAIN3_TOKENS, 'not Brain 3 before it has read enough');
  await learnFor(a, 4000);
  for (let i = 0; i < 4 && (a.mindView?.tokens || 0) < BRAIN3_TOKENS; i++) await learnFor(a, 3000);
  const tokens = a.mindView?.tokens || 0;
  ok(tokens >= BRAIN3_TOKENS, `it learned (${tokens} tokens)`);
  ok(a.isBrain3 && a.brain3View().is && a.state.brain3?.at > 0, 'and is Brain 3 now');
  ok(a.mindView.version === versionOf({ stage: 0, tokens }), `its version (${a.mindView.version})`);

  // ---------- it answers: here, and the OpenAI way ----------
  const parts = [];
  const said = await a.answer('What does the team do today?', { count: 40, onPart: (p) => parts.push(p) });
  ok(said && typeof said.text === 'string' && said.tokens > 0, `it answers a question (${said?.tokens} tokens: ${JSON.stringify(said?.text?.slice(0, 60))})`);
  ok(parts.length >= 1 && parts.join('').trim() === said.text, `…in pieces, as it writes (${parts.length})`);
  ok(promptOf([{ role: 'system', content: 'x' }, { role: 'user', content: [{ type: 'text', text: 'Merhaba' }] }]) === 'Merhaba', 'it answers what the user wrote last');
  // the conversation so far: each user message with its answer, the system message aside
  const convo = [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello!' }, { role: 'user', content: 'Plan my week' }, { role: 'assistant', content: 'Monday: …' }, { role: 'user', content: 'And Friday?' }];
  ok(JSON.stringify(turnsOf(convo)) === JSON.stringify([{ q: 'Hi', a: 'Hello!' }, { q: 'Plan my week', a: 'Monday: …' }]) && promptOf(convo) === 'And Friday?', 'it reads the conversation so far, and what to answer now');
  const tk = new Tokenizer(trainBpe(['Hi Hello Plan my week Monday And Friday '.repeat(30)], 300));
  const all = conversationTokens(tk, 'And Friday?', turnsOf(convo));
  ok(all[0] === MARKS.task && all.at(-1) === MARKS.answer && all.filter((x) => x === MARKS.end).length === 2 && all.filter((x) => x === MARKS.task).length === 3, 'the conversation is written as tasks and their answers, then the question');
  const fits = conversationTokens(tk, 'And Friday?', turnsOf(convo), tk.encode('And Friday?').length + 2 + tk.encode('Plan my week').length + tk.encode('Monday: …').length + 4);
  ok(fits.filter((x) => x === MARKS.task).length === 2 && fits.length < all.length, 'only the newest turns that fit in what it can see');
  const withTalk = await a.answer('And Friday?', { turns: turnsOf(convo), count: 20 });
  ok(withTalk && withTalk.tokens > 0, 'it answers after a conversation');
  const readJson = (req) => new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(s || '{}'));
      } catch (err) {
        reject(err);
      }
    });
  });
  server = http.createServer((req, res) => serveOwn(req, res, new URL(req.url, 'http://x'), { own: a, readJson }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/own/v1`;
  const models = await (await fetch(`${base}/models`)).json();
  ok(models.data?.[0]?.id === 'our-own-ai', 'it is listed as a model, the OpenAI way');
  const one = await (await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'our-own-ai', messages: [{ role: 'user', content: 'Hello team' }], max_tokens: 30 }) })).json();
  ok(typeof one.choices?.[0]?.message?.content === 'string' && one.choices[0].finish_reason === 'stop', 'a chat answer, the OpenAI way');
  const streamed = await (await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'our-own-ai', stream: true, messages: [{ role: 'user', content: 'Hello team' }], max_tokens: 30 }) })).text();
  ok(/^data: \{.*"chat\.completion\.chunk"/m.test(streamed) && streamed.trim().endsWith('data: [DONE]'), 'and streamed, piece by piece');

  // ---------- versions, export ----------
  ok(await until(() => a.versions().some((v) => v.why === 'brain3')), 'becoming Brain 3 kept a version of it');
  const saved = await a.saveVersion('saved');
  ok(saved.id && a.versions()[0].id === saved.id && a.versions()[0].tokens >= BRAIN3_TOKENS, `a version saved now is the newest (${a.versions().length} kept)`);
  const { zip, manifest } = await a.exportZip({ name: 'Test AI' });
  const pkg = readOwnPackage(zip);
  ok(pkg.manifest.tokens === manifest.tokens && manifest.tokens >= BRAIN3_TOKENS && pkg.stage === 0 && stageOf(pkg.cfg) === 0, `an export reads back, checked (${(zip.length / 1024).toFixed(0)} KB, version ${manifest.version})`);
  ok(!unzipSync(zip)['lessons.jsonl'], 'its lessons stay out unless asked for');

  // ---------- a damaged file is refused ----------
  const files = unzipSync(zip);
  const bad = Buffer.from(files['model.bin']);
  bad[bad.length - 5] ^= 0xff;
  const refused = (buf) => {
    try {
      readOwnPackage(buf);
      return '';
    } catch (err) {
      return err.message;
    }
  };
  ok(refused(packOwn({ ...Object.fromEntries(Object.entries(files).map(([n, v]) => [n, Buffer.from(v)])), 'model.bin': bad })) === 'own.import.damaged', 'a damaged model is refused');
  ok(refused(Buffer.from('not a zip')) === 'own.import.notZip', 'something that is not a zip is refused');
  ok(refused(Buffer.from(zipSync({ 'notes.txt': new TextEncoder().encode('hi') }))) === 'own.import.notOurs', 'a zip of something else is refused');

  // ---------- imported on another PC ----------
  const got = await b.importZip(zip, { name: 'from-a.zip' });
  ok(got.tokens === manifest.tokens, 'imported on another PC');
  ok(await until(() => b.mindReady && (b.mindView?.tokens || 0) === manifest.tokens), `…it is the same AI there (${b.mindView?.tokens} tokens, version ${b.mindView?.version})`);
  ok(b.mindView?.importedFrom === 'from-a.zip' && b.state.imported?.version === manifest.version, 'it knows where it came from');
  ok(b.isBrain3, 'it has read enough: Brain 3 there too');
  ok(b.versions().every((v) => v.why !== 'beforeImport'), 'nothing to keep before the first import on a PC where it never learned');
  const there = await b.answer('What does the team do today?', { count: 20 });
  ok(there && there.tokens > 0, 'and it answers there');
  // (a session right after an import first measures where it stands; on a slow
  // CPU that can take the whole session, so it gets a few)
  for (let i = 0; i < 3 && (b.mindView?.tokens || 0) <= manifest.tokens; i++) await learnFor(b, 3000);
  ok((b.mindView?.tokens || 0) > manifest.tokens, `and goes on learning there (${manifest.tokens} -> ${b.mindView?.tokens}, ${b.mindView?.resting || 'learning'})`);

  // a second import there: the one it replaces is kept first (it learned meanwhile, in its mind)
  await b.importZip(zip, { name: 'again.zip' });
  ok(b.versions().some((v) => v.why === 'beforeImport' && v.tokens > manifest.tokens), 'the one an import replaces is kept as a version first');

  // ---------- going back to a version ----------
  const first = a.versions().at(-1);
  await a.restoreVersion(first.id);
  ok(await until(() => a.mindReady && a.mindView?.tokens === first.tokens), `going back to a version (${first.version})`);
  ok(a.versions().some((v) => v.why === 'beforeRestore'), 'what it was is kept, to come back to');

  // ---------- its tutor ----------
  ok(cleanLesson({ score: 14, better: 'A good answer.', lessons: ['One.', 'Two lessons here.', 'x'], read: ['topic one'] }).score === 10 && cleanLesson({ score: 3 }) === null, 'a tutor\'s reply is made safe');
  ok(gradeTrend([1, 2, 2, 3, 3, 5, 6, 6, 7, 8].map((score) => ({ score }))).up > 0, 'better marks show as going up');
  const asked = [];
  const coach = { settings: { provider: 'claude' }, can: (job) => job === 'teach', ask: async ({ job, prompt, schema }) => (asked.push({ job, prompt, schema }), { data: { score: 3, better: 'Agent HQ is a team of AI agents that work on your tasks on your own PC.', lessons: ['Agent HQ runs on your own PC.', 'Its agents work on tasks.'], read: ['AI agents'] }, model: 'claude-test' }) };
  const runtime = { host: { state: { phase: 'ready' } }, config: { resolveBrain: () => ({ model: 'local-test' }) }, think: async () => ({ text: '```json\n{"score": 5, "better": "The team plans its week and works on the tasks.", "lessons": ["A plan comes first."], "read": []}\n```' }) };
  const tutor = new Tutor({ own: a, coach, runtime, config: a.config });
  ok(tutor.who() === 'coach', 'Brain 1 teaches when it is connected (auto)');
  const l1 = await tutor.lesson();
  ok(l1.score === 3 && l1.by === 'coach' && asked[0]?.job === 'teach' && asked[0].prompt.includes('What it wrote'), 'a lesson from Brain 1: our AI answered, the tutor marked it and wrote the better answer');
  a.config.data.own = cleanOwn({ ...a.config.data.own, tutor: 'local' });
  ok(tutor.who() === 'local', 'Brain 2 teaches when chosen');
  const l2 = await tutor.lesson();
  ok(l2.score === 5 && l2.by === 'local', 'a lesson from Brain 2 (its JSON read from the text)');
  const lessons = fs.readFileSync(path.join(a.dir, 'lessons.jsonl'), 'utf8').trim().split('\n');
  ok(lessons.length === 2 && tutor.view().lessons === 2 && tutor.view().today === 2 && tutor.view().last.score === 5, 'the lessons are kept, and counted');
  await learnFor(a, 1500);
  ok((a.mindView?.docs?.lessons || 0) >= 2, `it learns from them (${a.mindView?.docs?.lessons} lesson texts in what it reads)`);
  a.config.data.own = cleanOwn({ ...a.config.data.own, tutor: 'off' });
  ok(tutor.who() === '', 'no tutor when it is switched off');
  const withLessons = await a.exportZip({ withLessons: true });
  ok(Boolean(unzipSync(withLessons.zip)['lessons.jsonl']) && withLessons.manifest.withLessons, 'its lessons come along when asked for');
  ok(b.mergeLessons(Buffer.from(unzipSync(withLessons.zip)['lessons.jsonl'])) === 2 && b.mergeLessons(Buffer.from(unzipSync(withLessons.zip)['lessons.jsonl'])) === 0, '…and are added once on the other PC');
} catch (err) {
  failures++;
  console.error('FAILED:', err);
} finally {
  server?.close();
  await Promise.all([a.stopAndWait(), b.stopAndWait()]);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `${failures} checks of Brain 3 and our own AI's files failed` : 'OK: our own AI as Brain 3 (it learns, answers the OpenAI way and after a conversation, versions, export, import, a damaged file refused, its tutor)');
process.exit(failures ? 1 : 0);
