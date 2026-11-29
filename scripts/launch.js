// Starts Agent HQ in the background (no window stays open), opens it in the
// browser, and stops it. The launchers of the packages ("Start Agent HQ",
// "Check the local AI", the Linux "agent-hq" script) all run this.
//
//   node scripts/launch.js [start] [--no-open] [--lan]   start it (or just open it, when it runs)
//   node scripts/launch.js stop                           stop it (an Ollama it started stops too)
//   node scripts/launch.js status                         does it run, and where
//   node scripts/launch.js check                          start it if needed, then check the local AI
//   node scripts/launch.js restart [--no-open]            wait for the running one to stop, start again
//
// What the server writes goes to data/agent-hq.log (the one before it to
// data/agent-hq.old.log). When it can't start, the reason is shown, here and
// in the browser.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT) || 3000;
const LOG = path.join(DATA_DIR, 'agent-hq.log');
const START_WAIT_MS = 90_000;

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith('--')) || 'start';
const flag = (name) => args.includes(`--${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function token() {
  try {
    return fs.readFileSync(path.join(DATA_DIR, 'access-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

// The Agent HQ answering on this PC's port: { lan } or null.
async function running() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/connect`, { headers: { 'X-Access-Token': token() }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const j = await res.json();
    return typeof j.lan === 'boolean' ? { lan: j.lan } : null;
  } catch {
    return null;
  }
}

// Something else answering on the port (another program has it)?
async function portTaken() {
  try {
    await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch (err) {
    return !/ECONNREFUSED/.test(String(err?.cause?.code || err?.cause?.message || err?.message));
  }
}

function url() {
  return `http://localhost:${PORT}/`;
}

// The data of an earlier version that kept it next to the launchers
// (AgentHQ/data) moves into the app's folder (AgentHQ/app/data), when this
// version was unzipped over it.
function moveOldData() {
  const old = path.join(ROOT, '..', 'data');
  if (path.basename(ROOT) !== 'app' || fs.existsSync(DATA_DIR) || !fs.existsSync(path.join(old, 'config.json'))) return;
  try {
    fs.renameSync(old, DATA_DIR);
    console.log('Your data from the earlier version moved into the app folder.');
  } catch {
    // (it stays where it is; a fresh start)
  }
}

function openBrowser(target) {
  const [cmd, cmdArgs, opts] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', target], { windowsVerbatimArguments: true }]
      : process.platform === 'darwin'
        ? ['open', [target], {}]
        : ['xdg-open', [target], {}];
  try {
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true, windowsHide: true, ...opts }).on('error', () => {}).unref();
  } catch {
    // (the address is printed)
  }
}

function logTail(lines = 30) {
  try {
    return fs.readFileSync(LOG, 'utf8').trim().split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

// When it can't start: the reason in the console, and in the browser (the
// console may be minimized or gone).
function failed(reason, { log = true } = {}) {
  const tail = log ? logTail() : '';
  console.error(`\nAgent HQ couldn't start: ${reason}`);
  if (tail) console.error(`\nThe last lines of ${LOG}:\n${tail}`);
  if (flag('no-open') || flag('background')) return;
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const page = path.join(os.tmpdir(), 'agent-hq-could-not-start.html');
  try {
    fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>Agent HQ couldn't start</title>
<body style="font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;background:#0d1019;color:#e6e7ee">
<h1 style="font-size:22px">🏰 Agent HQ couldn't start</h1><p>${esc(reason)}</p>
${tail ? `<p>The last lines of its log (<code>${esc(LOG)}</code>):</p><pre style="white-space:pre-wrap;background:#06070c;padding:12px;border-radius:8px;font-size:12px">${esc(tail)}</pre>` : ''}
<p>Try again with <b>Start Agent HQ</b>. If it keeps happening, <b>Check the local AI</b> can help, or send this log to whoever helps you.</p></body>`);
    openBrowser(`file://${page.replace(/\\/g, '/')}`);
  } catch {
    // (it's in the console)
  }
}

async function start({ open = !flag('no-open') && !flag('background'), lan = flag('lan') } = {}) {
  moveOldData();
  const now = await running();
  if (now) {
    console.log(`Agent HQ is already running: ${url()}`);
    if (open) openBrowser(url());
    return 0;
  }
  if (await portTaken()) {
    failed(`another program uses port ${PORT}. Close it, or start Agent HQ on another port (set PORT=3001).`, { log: false });
    return 1;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    if (fs.existsSync(LOG)) fs.renameSync(LOG, path.join(DATA_DIR, 'agent-hq.old.log'));
  } catch {
    // (it's overwritten)
  }
  const out = fs.openSync(LOG, 'w');
  // Detached and without a window: it keeps running when this launcher (and
  // its console, if any) is gone.
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), ...(lan ? ['--lan'] : [])], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, AGENT_HQ_LAUNCHER: '1' },
  });
  let exited = null;
  child.on('exit', (code) => (exited = code ?? -1));
  child.on('error', (err) => (exited = err.message));
  child.unref();
  fs.closeSync(out);
  process.stdout.write('Starting Agent HQ');
  const began = Date.now();
  while (Date.now() - began < START_WAIT_MS) {
    await sleep(500);
    if (exited !== null) break;
    const up = await running();
    if (up) {
      console.log(`\nAgent HQ is running: ${url()}`);
      if (up.lan) console.log('It is open to the devices on your Wi-Fi: the 📱 button in Agent HQ shows the address and a QR code for them.');
      console.log('It runs in the background. To stop it: Settings › Stop Agent HQ.');
      if (open) openBrowser(url());
      return 0;
    }
    process.stdout.write('.');
  }
  console.log('');
  failed(exited !== null ? `it stopped right after starting (${exited}).` : `it didn't answer within ${START_WAIT_MS / 1000} seconds.`);
  return 1;
}

async function stop() {
  if (!(await running())) {
    console.log('Agent HQ is not running.');
    return 0;
  }
  try {
    await fetch(`http://127.0.0.1:${PORT}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Access-Token': token() }, body: '{}', signal: AbortSignal.timeout(5000) });
  } catch {
    // (it may close the connection as it goes)
  }
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (!(await running())) {
      console.log('Agent HQ has stopped.');
      return 0;
    }
  }
  console.error('Agent HQ is still running.');
  return 1;
}

async function status() {
  const now = await running();
  console.log(now ? `Agent HQ is running: ${url()}${now.lan ? ' (open to the devices on your Wi-Fi)' : ''}` : 'Agent HQ is not running.');
  return now ? 0 : 3;
}

// The app asked to start again (iPad mode on or off): once the running one is
// gone, start it with the saved choice.
async function restart() {
  for (let i = 0; i < 60 && (await running()); i++) await sleep(500);
  await sleep(500);
  return start({ open: flag('open'), lan: false });
}

async function check() {
  if (!(await running())) {
    const code = await start({ open: false });
    if (code) return code;
  }
  const doctor = spawn(process.execPath, [path.join(ROOT, 'scripts', 'doctor.js'), '--fix'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } });
  return new Promise((resolve) => doctor.on('exit', (code) => resolve(code ?? 1)));
}

const commands = { start, stop, status, restart, check };
if (!commands[command]) {
  console.log('Usage: launch.js [start|stop|status|check|restart] [--no-open] [--lan]');
  process.exit(2);
}
process.exitCode = await commands[command]();
