// Checks of the setup that runs by itself: Ollama's installer downloaded
// (with its progress; a download cut short is no installer), only a program
// Ollama signed is run, and the first start sets up the local AI once, only
// when it's needed. Run by `npm run check`.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { downloadOllamaSetup, installOllama, ollamaSpawnOptions, signatureOf, signedByOllama, windowsPowerShellEnv } from '../server/local.js';
import { launcherOf } from '../server/shortcut.js';
import { brokenImports, tarGz, untar } from './build-package.js';
import { missingFiles, missingMessage } from './launch.js';
import { appsRunning, runApp, stopAllApps } from '../server/apps.js';
import { createInOllama, goodModelName, modelNameFor, receiveFile } from '../server/importer.js';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { Config } from '../server/config.js';
import { LocalHost } from '../server/host.js';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const WIN = process.platform === 'win32';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-setup-'));

// ---------- a stand-in for Ollama's download address ----------
const SIZE = 3 * 1024 * 1024;
const body = Buffer.alloc(SIZE, 7);
let mode = 'whole';
const server = http.createServer((req, res) => {
  if (mode === 'missing') return res.writeHead(404).end('no');
  if (req.url === '/download/OllamaSetup.exe') return res.writeHead(302, { location: '/releases/OllamaSetup.exe' }).end();
  res.writeHead(200, { 'content-length': SIZE, 'content-type': 'application/octet-stream' });
  if (mode === 'cut') {
    res.write(body.subarray(0, SIZE / 3));
    return setTimeout(() => res.destroy(), 30);
  }
  // (in pieces, so the progress is seen. The last piece ends it: ended a beat
  // later, the next download came on the same connection before this one was
  // over, Node 24's fetch then missed that one being cut short for 5 minutes,
  // and Node 22's failed before any of it came, so the cut was never tested.)
  let at = 0;
  const next = () => {
    const piece = body.subarray(at, at + 512 * 1024);
    at += piece.length;
    if (at >= SIZE) return res.end(piece);
    res.write(piece);
    setTimeout(next, 120);
  };
  next();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.HQ_OLLAMA_SETUP_URL = `http://127.0.0.1:${server.address().port}/download/OllamaSetup.exe`;
try {
  const seen = [];
  const file = await downloadOllamaSetup((p) => seen.push(p), { dir: tmp });
  ok(fs.statSync(file).size === SIZE && path.basename(file) === 'OllamaSetup.exe', 'the installer is downloaded (through the redirect to its release)');
  ok(seen.length >= 2 && seen.at(-1).done === SIZE && seen.at(-1).total === SIZE && seen.some((p) => p.done < SIZE), `its progress is told as it comes (${seen.length} times)`);
  fs.rmSync(file);
  mode = 'cut';
  const cut = await downloadOllamaSetup(null, { dir: tmp }).catch((err) => err);
  ok(cut instanceof Error && !fs.existsSync(path.join(tmp, 'OllamaSetup.exe')) && !fs.existsSync(path.join(tmp, 'OllamaSetup.exe.part')), `a download cut short is no installer, and nothing is left (${cut?.message})`);
  mode = 'missing';
  const missing = await downloadOllamaSetup(null, { dir: tmp }).catch((err) => err);
  ok(missing?.message === 'local.downloadFailed', 'a download that isn\'t there says so');
} finally {
  server.close();
}

// ---------- only Ollama's own installer is run ----------
const unsigned = path.join(tmp, 'OllamaSetup.exe');
fs.writeFileSync(unsigned, 'MZ not really a program');
ok((await signedByOllama(unsigned)) === false, 'an unsigned file is not run');
if (WIN) {
  const notepad = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'notepad.exe');
  const sig = await signatureOf(notepad);
  ok(sig.status === 'Valid' && /Microsoft/i.test(sig.subject), `Windows' signature check is read (${sig.status} ${sig.subject.slice(0, 60)} ${sig.error || ''})`);
  ok((await signedByOllama(notepad)) === false, 'a program signed by someone else is not taken for Ollama\'s');
} else {
  ok((await installOllama(() => {}).catch((err) => err.message)) === 'local.installManual', 'outside Windows, Ollama is installed by hand (its own installer)');
}

ok(!('PSModulePath' in windowsPowerShellEnv({ PATH: 'x', PSModulePath: 'C:\\pwsh7\\Modules' })) && windowsPowerShellEnv({ PATH: 'x' }).PATH === 'x', "Windows PowerShell doesn't get PowerShell 7's module folders");

// ---------- the first start ----------
const was = { CI: process.env.CI, NO: process.env.AGENTHQ_NO_AUTOSETUP };
delete process.env.CI;
delete process.env.AGENTHQ_NO_AUTOSETUP;
try {
  const host = (phase, data = {}, kind = 'ollama') => {
    const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
    const config = new Config(dir);
    Object.assign(config.data, data);
    const h = new LocalHost({ config, dataDir: dir });
    h.state = { ...h.state, phase, kind };
    h.settle = async () => h.state;
    h.ran = 0;
    h.setup = async () => {
      h.ran++;
      return true;
    };
    return h;
  };
  const fresh = host('notInstalled');
  let told = 0;
  fresh.on('firstStart', () => told++);
  await fresh.firstStart();
  ok(fresh.ran === 1 && told === 1 && fresh.config.data.autoSetupAt > 0, 'a first start without Ollama sets everything up by itself');
  ok(new Config(fresh.dataDir).data.autoSetupAt > 0, '…and remembers it did');
  await fresh.firstStart();
  ok(fresh.ran === 1, 'only once');
  const noModel = host('noModel');
  await noModel.firstStart();
  ok(noModel.ran === 1, 'Ollama there but no model: the model is downloaded by itself');
  const ready = host('ready');
  await ready.firstStart();
  ok(ready.ran === 0 && ready.config.data.autoSetupAt > 0, 'ready already: nothing to do, and it stays that way');
  const off = host('notInstalled', { autoSetup: false });
  await off.firstStart();
  ok(off.ran === 0, 'switched off: nothing is installed by itself');
  const other = host('noModel', {}, 'openai');
  await other.firstStart();
  ok(other.ran === 0, 'another local AI app (LM Studio…): it isn\'t touched');
  process.env.CI = 'true';
  const ci = host('notInstalled');
  await ci.firstStart();
  ok(ci.ran === 0, 'not on a build machine');
} finally {
  if (was.CI === undefined) delete process.env.CI;
  else process.env.CI = was.CI;
  if (was.NO !== undefined) process.env.AGENTHQ_NO_AUTOSETUP = was.NO;
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------- no windows: how Ollama is started ----------
{
  const win = ollamaSpawnOptions({ A: '1' }, 7, 'win32');
  ok(win.detached === false && win.windowsHide === true && win.stdio.join() === 'ignore,pipe,pipe' && win.env.A === '1', 'Windows: Ollama gets a hidden console of its own (not detached, output through pipes), so the model runners it starts open no window');
  ok(ollamaSpawnOptions({}, 'ignore', 'win32').stdio.join() === 'ignore,ignore,ignore', '…and without a log, nothing at all');
  const nix = ollamaSpawnOptions({}, 7, 'linux');
  ok(nix.detached === true && nix.stdio[1] === 7, 'elsewhere: its own process group, writing to the log');
  ok(win.cwd === os.homedir() && nix.cwd === os.homedir(), 'Ollama works in the home folder, so it never keeps Agent HQ\'s folder from being deleted');
}

// ---------- the packages: the launcher next to the app, a .tar.gz that keeps the permissions ----------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-pack-'));
  fs.mkdirSync(path.join(tmp, 'AgentHQ', 'app'), { recursive: true });
  ok(launcherOf(path.join(tmp, 'AgentHQ', 'app')) === '', 'no launcher: Start with Windows isn\'t offered');
  fs.writeFileSync(path.join(tmp, 'AgentHQ', 'Start Agent HQ.cmd'), '@echo off');
  ok(launcherOf(path.join(tmp, 'AgentHQ', 'app')) === path.join(tmp, 'AgentHQ', 'Start Agent HQ.cmd'), 'the launcher next to the app folder is the one Start with Windows opens');
  fs.rmSync(tmp, { recursive: true, force: true });
  const long = `AgentHQ/app/node_modules/${'deep/'.repeat(24)}file.js`;
  const files = untar(zlib.gunzipSync(tarGz([['AgentHQ/agent-hq', Buffer.from('#!/bin/sh\n'), true], [long, Buffer.from('x'.repeat(1000)), false]])));
  ok(files['AgentHQ/agent-hq']?.toString() === '#!/bin/sh\n' && files[long]?.length === 1000, `a .tar.gz reads back whole, long names too (${Object.keys(files).length} files)`);
}

// ---------- the package: every file the app imports is in it ----------
{
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-imports-'));
  fs.mkdirSync(path.join(app, 'scripts'));
  fs.mkdirSync(path.join(app, 'server'));
  fs.writeFileSync(path.join(app, 'server', 'a.js'), "export const a = 1;\n");
  fs.writeFileSync(path.join(app, 'scripts', 'agent.js'), "import { a } from '../server/a.js';\nimport { b } from './remote.js';\nconst c = await import('./later.js');\nimport('node:fs');\n");
  const broken = brokenImports(app);
  ok(broken.length === 2 && broken.includes('scripts/agent.js → ./remote.js') && broken.includes('scripts/agent.js → ./later.js'), `a file the app imports but the package leaves out is caught (${broken})`);
  ok(!brokenImports(path.join(ROOT_DIR, 'server')).length && !brokenImports(path.join(ROOT_DIR, 'public')).length, `the app's own imports all resolve (${[...brokenImports(path.join(ROOT_DIR, 'server')), ...brokenImports(path.join(ROOT_DIR, 'public'))]})`);
  fs.rmSync(app, { recursive: true, force: true });
}

// ---------- the package's list of files: what wasn't extracted is named ----------
{
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-files-'));
  ok(missingFiles(app).length === 0, 'not a package (no files.txt): nothing to check');
  fs.mkdirSync(path.join(app, 'server'), { recursive: true });
  fs.writeFileSync(path.join(app, 'server', 'index.js'), '// here');
  fs.writeFileSync(path.join(app, 'files.txt'), '7\tserver/index.js\n1318228\tnode_modules/@anthropic-ai/sdk/index.js\n');
  const missing = missingFiles(app);
  ok(missing.join() === 'node_modules/@anthropic-ai/sdk/index.js', `a file the .zip didn't give is found (${missing.join()})`);
  ok(/Extract|extract/.test(missingMessage(missing)) && missingMessage(missing).includes(path.join('sdk', 'index.js')), 'and the message names it and says to extract again');
  fs.rmSync(app, { recursive: true, force: true });
}

// ---------- a model file (.gguf) brought into Ollama ----------
{
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const blobs = new Map();
  const created = [];
  let posts = 0;
  // a pretend Ollama: its blobs (checked against their SHA-256) and models made from them
  const fake = http.createServer(async (req, res) => {
    const m = req.url.match(/^\/api\/blobs\/sha256:([0-9a-f]{64})$/);
    if (m && req.method === 'HEAD') {
      res.writeHead(blobs.has(m[1]) ? 200 : 404);
      return res.end();
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (m && req.method === 'POST') {
      posts += 1;
      const good = sha(body) === m[1];
      if (good) blobs.set(m[1], body);
      res.writeHead(good ? 201 : 400, { 'Content-Type': 'application/json' });
      return res.end(good ? '' : '{"error":"digest mismatch"}');
    }
    if (req.url === '/api/create' && req.method === 'POST') {
      const j = JSON.parse(body.toString());
      created.push(j);
      const digest = Object.values(j.files || {})[0] || '';
      if (!blobs.has(digest.replace(/^sha256:/, ''))) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end('{"error":"blob not found"}');
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write('{"status":"parsing GGUF"}\n');
      if (j.model.startsWith('broken')) return res.end('{"error":"invalid file magic"}\n');
      res.write('{"status":"writing manifest"}\n');
      return res.end('{"status":"success"}\n');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-import-'));
  try {
    ok(modelNameFor('Qwen2.5-7B-Instruct-Q4_K_M.gguf') === 'qwen2.5-7b-instruct:q4_k_m' && modelNameFor('C:\\models\\Llama 3.2 3B.gguf') === 'llama-3.2-3b' && modelNameFor('phi-4-IQ3_XS.gguf') === 'phi-4:iq3_xs', `a name for it in Ollama, from its file's name (${modelNameFor('Qwen2.5-7B-Instruct-Q4_K_M.gguf')})`);
    ok(goodModelName('qwen2.5-7b:q4_k_m') && !goodModelName('Bad Name') && !goodModelName('../x') && !goodModelName(''), 'only names Ollama takes');
    const gguf = Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(5000)]);
    const got = await receiveFile(Readable.from([gguf.subarray(0, 2), gguf.subarray(2, 900), gguf.subarray(900)]), dir);
    ok(got.bytes === gguf.length && got.sha256 === sha(gguf) && fs.readFileSync(got.file).equals(gguf), 'the file comes in whole, with its SHA-256');
    let refused = '';
    await receiveFile(Readable.from([Buffer.from('PK\x03\x04 a zip, not a model'), crypto.randomBytes(500)]), dir).catch((err) => (refused = err.message));
    ok(refused === 'models.import.notGguf' && fs.readdirSync(dir).length === 1, 'anything that isn\'t a GGUF file is refused, and nothing of it kept');
    const seen = [];
    const out = await createInOllama({ base, file: got.file, sha256: got.sha256, name: 'my-model:q4_k_m', filename: 'My Model-Q4_K_M.gguf', onStatus: (st) => seen.push(st) });
    const made = created.at(-1);
    ok(out.model === 'my-model:q4_k_m' && blobs.has(got.sha256) && made.model === 'my-model:q4_k_m' && made.files['My_Model-Q4_K_M.gguf'] === `sha256:${got.sha256}`, 'Ollama gets the file as a blob, and makes the model from it');
    ok(seen.some((st) => st.phase === 'sending') && seen.some((st) => st.status === 'parsing GGUF'), 'its progress is told as it goes');
    await createInOllama({ base, file: got.file, sha256: got.sha256, name: 'my-model:copy', filename: 'x.gguf' });
    ok(posts === 1, 'a file Ollama has already isn\'t sent again');
    let failed = '';
    await createInOllama({ base, file: got.file, sha256: got.sha256, name: 'broken', filename: 'x.gguf' }).catch((err) => (failed = `${err.message}: ${err.detail}`));
    ok(failed === 'models.import.ollamaRefused: invalid file magic', `what Ollama says when it refuses is passed on (${failed})`);
  } finally {
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- closing: an agent's app (and what it started) stops with Agent HQ ----------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-apps-'));
  const data = path.join(dir, 'data');
  const pidFile = path.join(dir, 'child.pid');
  const win = process.platform === 'win32';
  const file = path.join(dir, win ? 'slow.cmd' : 'slow.sh');
  fs.writeFileSync(file, win ? '@echo off\r\nping -n 30 127.0.0.1 > nul\r\n' : `#!/bin/sh\nsleep 30 &\necho $! > "${pidFile}"\nsleep 30\n`, { mode: 0o755 });
  const app = { name: 'Slow', path: file, timeoutMinutes: 5 };
  const began = Date.now();
  const run = runApp(app, { args: [], input: '', dataDir: data });
  await new Promise((r) => setTimeout(r, win ? 1500 : 400));
  ok(appsRunning() === 1 && stopAllApps() === 1, 'a running app is known, and stopped when Agent HQ closes');
  const done = await run;
  ok(Date.now() - began < 15_000 && appsRunning() === 0, `…it ends at once (${((Date.now() - began) / 1000).toFixed(1)} s)`);
  if (!win) {
    const child = Number(fs.readFileSync(pidFile, 'utf8'));
    await new Promise((r) => setTimeout(r, 200));
    // its state: R, S… running or sleeping; Z killed but not yet reaped (where
    // nothing reaps orphans); '' gone. (/proc on Linux, ps on macOS)
    const state = (() => {
      try {
        return fs.readFileSync(`/proc/${child}/stat`, 'utf8').match(/\) (\w)/)?.[1] || '';
      } catch {
        try {
          return execFileSync('ps', ['-o', 'stat=', '-p', String(child)]).toString().trim().charAt(0);
        } catch {
          return '';
        }
      }
    })();
    const alive = state !== '' && state !== 'Z';
    ok(child > 0 && !alive, 'and so does what it started');
  }
  ok(done.exitCode !== 0, 'its run reports that it was stopped');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `${failures} checks of the setup failed` : 'OK: the setup by itself (Ollama\'s installer downloaded and checked, the first start sets up the local AI once), Ollama without windows, the packages and their list of files, a model file imported into Ollama, the agents\' apps stopped on closing');
process.exit(failures ? 1 : 0);
