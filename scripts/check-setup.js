// Checks of the setup that runs by itself: Ollama's installer downloaded
// (with its progress; a download cut short is no installer), only a program
// Ollama signed is run, and the first start sets up the local AI once, only
// when it's needed. Run by `npm run check`.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { downloadOllamaSetup, installOllama, ollamaSpawnOptions, signatureOf, signedByOllama, windowsPowerShellEnv } from '../server/local.js';
import { launcherOf } from '../server/shortcut.js';
import { tarGz, untar } from './build-package.js';
import { missingFiles, missingMessage } from './launch.js';
import { Config } from '../server/config.js';
import { LocalHost } from '../server/host.js';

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
  // (in pieces, so the progress is seen)
  let at = 0;
  const next = () => {
    if (at >= SIZE) return res.end();
    res.write(body.subarray(at, at + 512 * 1024));
    at += 512 * 1024;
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

console.log(failures ? `${failures} checks of the setup failed` : 'OK: the setup by itself (Ollama\'s installer downloaded and checked, the first start sets up the local AI once), Ollama without windows, the packages and their list of files');
process.exit(failures ? 1 : 0);
