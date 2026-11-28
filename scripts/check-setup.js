// Checks of the setup that runs by itself: Ollama's installer downloaded
// (with its progress; a download cut short is no installer), only a program
// Ollama signed is run, and the first start sets up the local AI once, only
// when it's needed. Run by `npm run check`.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { downloadOllamaSetup, installOllama, signatureOf, signedByOllama, windowsPowerShellEnv } from '../server/local.js';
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

console.log(failures ? `${failures} checks of the setup failed` : 'OK: the setup by itself (Ollama\'s installer downloaded and checked, the first start sets up the local AI once)');
process.exit(failures ? 1 : 0);
