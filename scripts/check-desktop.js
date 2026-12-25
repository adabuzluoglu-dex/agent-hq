// Checks the Windows program (desktop/) and its installer as far as that can
// be done on any system: the logo files, the words, the data folder, bringing
// over the data of an unzipped Agent HQ, and running Agent HQ beside the
// window. The rest runs on a real Windows (scripts/check-installer.ps1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dataDirOf } from '../server/datadir.js';
import { selfRun } from '../server/selfrun.js';
import { launcherOf, loginItem } from '../server/shortcut.js';
import { plist } from './build-installer.js';
import { copyOldData, findOldData } from '../desktop/old-data.js';
import { portFree, Server } from '../desktop/server.js';
import { ALL, DIFFERENT, words } from '../desktop/words.js';
import { freePort } from './free-port.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => path.join(ROOT, p);
const read = (p) => fs.readFileSync(at(p), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-desktop-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (yes, what) => {
  if (yes) return;
  failures++;
  console.error(`FAILED: ${what}`);
};
const put = (file, text = '{}') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// ---------- the logo ----------
{
  const ico = fs.readFileSync(at('desktop/art/icon.ico'));
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256);
  ok([16, 24, 32, 48, 256].every((s) => sizes.includes(s)), `the program's icon has the sizes Windows asks for (${sizes})`);
  const whole = Array.from({ length: sizes.length }, (_, i) => ico.readUInt32LE(6 + i * 16 + 8) + ico.readUInt32LE(6 + i * 16 + 12)).every((end) => end <= ico.length);
  ok(whole, 'the icon file is whole');
  for (const [file, w, h] of [['installer-side.bmp', 328, 628], ['installer-header.bmp', 300, 114]]) {
    const b = fs.readFileSync(at(`desktop/art/${file}`));
    ok(b.toString('latin1', 0, 2) === 'BM' && b.readInt32LE(18) === w && b.readInt32LE(22) === h && b.readUInt16LE(28) === 24, `${file} is a picture the installer can show`);
  }
  const icns = fs.readFileSync(at('desktop/art/icon.icns'));
  const names = [];
  let end = 8;
  for (; end < icns.length; end += icns.readUInt32BE(end + 4)) names.push(icns.toString('latin1', end, end + 4));
  ok(icns.toString('latin1', 0, 4) === 'icns' && icns.readUInt32BE(4) === icns.length && end === icns.length && ['ic07', 'ic08', 'ic09', 'ic10'].every((n) => names.includes(n)), `macOS' icon file is whole (${names})`);
  const logo = read('public/icons/logo.svg');
  ok(logo === read('desktop/art/logo.svg') && read('public/icons/logo-small.svg') === read('site/icon.svg'), 'the interface, the program and the website have the same logo');
  for (const icon of JSON.parse(read('public/manifest.webmanifest')).icons) {
    const png = fs.readFileSync(at(`public${icon.src}`));
    ok(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` === icon.sizes, `${icon.src} is ${icon.sizes}`);
  }
  for (const page of ['public/index.html', 'public/login.html']) ok(read(page).includes('/icons/logo.svg') && !read(page).includes('🏰'), `${page} shows the logo`);
}

// ---------- the words ----------
{
  ok(Object.keys(ALL.en).join() === Object.keys(ALL.tr).join() && Object.values(ALL).every((l) => Object.values(l).every(Boolean)), 'the program has the same words in English and Turkish');
  ok(words('tr-TR')('quit') === ALL.tr.quit && words('de')('quit') === ALL.en.quit && words('en')('oldText', { dir: 'C:\\X', day: 'D' }).includes('C:\\X'), "Windows' language decides, with English for the rest");
  ok(Object.values(DIFFERENT).every((d) => Object.keys(d.en).join() === Object.keys(d.tr).join() && Object.keys(d.en).every((k) => ALL.en[k])) && !/Windows/.test(words('en', 'darwin')('autostart')) && words('tr', 'linux')('quit') === ALL.tr.quit, 'macOS and Linux have their own words where they differ');
  const main = read('desktop/main.js');
  const used = [...main.matchAll(/\b(?:t|add)\('(\w+)'/g)].map((m) => m[1]);
  ok(used.length > 20 && used.every((k) => ALL.en[k]), `every word the program uses is there (${used.filter((k) => !ALL.en[k])})`);
  const nsi = read('desktop/installer.nsi');
  const lang = (l) => [...nsi.matchAll(new RegExp(`^LangString (\\w+) \\$\\{LANG_${l}\\}`, 'gm'))].map((m) => m[1]).join();
  ok(lang('ENGLISH') && lang('ENGLISH') === lang('TURKISH'), "the installer's texts are in both languages");
  const needed = [...nsi.matchAll(/\$\((\w+)\)/g)].map((m) => m[1]);
  ok(needed.every((k) => lang('ENGLISH').split(',').includes(k)), 'and none is missing');
  ok(!/RMDir[^\n]*(LOCALAPPDATA|APPDATA)/.test(nsi), "the installer never removes the person's data");
}

// ---------- where the data is ----------
{
  const app = path.join(tmp, 'Programs', 'Agent HQ', 'app');
  fs.mkdirSync(app, { recursive: true });
  const env = { LOCALAPPDATA: path.join(tmp, 'Local'), HOME: tmp };
  ok(dataDirOf(app, env, 'win32') === path.join(app, 'data'), 'from a folder: the data is beside the app');
  put(path.join(app, 'installed.json'));
  ok(dataDirOf(app, env, 'win32') === path.join(tmp, 'Local', 'Agent HQ', 'data'), 'installed: outside the program, so an update keeps it');
  ok(dataDirOf(app, env, 'darwin') === path.join(tmp, 'Library', 'Application Support', 'Agent HQ', 'data') && dataDirOf(app, env, 'linux') === path.join(tmp, '.local', 'share', 'agent-hq', 'data') && dataDirOf(app, { ...env, XDG_DATA_HOME: path.join(tmp, 'x') }, 'linux') === path.join(tmp, 'x', 'agent-hq', 'data'), "…where macOS and Linux keep a program's data");
  ok(dataDirOf(app, { ...env, DATA_DIR: tmp }) === path.resolve(tmp), 'DATA_DIR wins');
  put(path.join(app, '..', 'Start Agent HQ.cmd'));
  put(path.join(app, '..', 'Agent HQ.exe'));
  ok(path.basename(launcherOf(app)) === 'Agent HQ.exe', 'Start with Windows opens the installed program');
  const inMac = path.join(tmp, 'Agent HQ.app', 'Contents', 'Resources', 'hq', 'app');
  put(path.join(inMac, 'installed.json'));
  const onMac = loginItem(inMac, { env, platform: 'darwin' });
  ok(onMac.file.endsWith('com.agenthq.app.plist') && onMac.text.includes(`<string>${path.join(tmp, 'Agent HQ.app', 'Contents', 'MacOS', 'Agent HQ')}</string><string>--background</string>`), `at sign-in, macOS opens the program (${onMac.text})`);
  const onLinux = loginItem(app, { env: { ...env, APPIMAGE: '/home/a b/$x.AppImage' }, platform: 'linux' });
  ok(onLinux.text.includes('Exec="/home/a b/\\$x.AppImage" --background'), `and Linux the AppImage, whatever its name (${onLinux.text})`);
  ok(!loginItem(path.join(tmp, 'pc'), { env, platform: 'darwin' }) && !loginItem(app, { env, platform: 'linux' }), "it isn't offered where there's no program");
  if (process.platform === 'linux') ok(selfRun('/r', 'agent', ['ps'], { APPIMAGE: '/a' }).flat().join(' ') === '/a agent ps' && selfRun('/r', 'launch', ['restart'], { APPIMAGE: '/a' }).flat().join(' ') === '/a --launch restart', "an AppImage's scripts go through its file");
  ok(selfRun('/r', 'server', [], {}).flat().join(' ') === `${process.execPath} ${path.join('/r', 'server', 'index.js')}`, 'elsewhere through Node.js');
  const info = plist('<plist><dict>\n\t<key>A</key>\n\t<string>x</string>\n</dict>\n</plist>\n', { A: 'y & z', B: '1' });
  ok(info.includes('<key>A</key>\n\t<string>y &amp; z</string>') && /<key>B<\/key>\s*<string>1<\/string>\s*<\/dict>\s*<\/plist>/.test(info), "the program's Info.plist gets its values");
}

// ---------- the Agent HQ from before ----------
{
  const pc = path.join(tmp, 'pc');
  const used = (dir, when) => {
    put(path.join(pc, dir, 'app', 'server', 'runtime.js'));
    put(path.join(pc, dir, 'app', 'data', 'config.json'), `{"from":"${path.basename(dir)}"}`);
    put(path.join(pc, dir, 'app', 'data', 'uploads', 'nova', 'a b.txt'), 'hello');
    put(path.join(pc, dir, 'app', 'data', 'agent-hq.log'), 'log');
    for (const f of ['config.json', 'agent-hq.log']) fs.utimesSync(path.join(pc, dir, 'app', 'data', f), when, when);
  };
  used('Desktop/AgentHQ', 1_700_000_000);
  used('Downloads/AgentHQ-Windows-x64/AgentHQ', 1_750_000_000);
  put(path.join(pc, 'Desktop', 'Other', 'data', 'config.json')); // (another program's)
  put(path.join(pc, 'Desktop', 'Unused', 'app', 'server', 'runtime.js')); // (never started)
  const found = findOldData([path.join(pc, 'Desktop'), path.join(pc, 'Downloads'), pc, path.join(pc, 'none')]);
  ok(found.length === 2 && path.basename(path.dirname(found[0].dir)) === 'AgentHQ-Windows-x64', `the ones that were used, the last used first (${found.map((f) => f.dir)})`);
  const to = path.join(tmp, 'new', 'data');
  await copyOldData(found[0].data, to);
  ok(read2(path.join(to, 'config.json')).includes('AgentHQ') && read2(path.join(to, 'uploads', 'nova', 'a b.txt')) === 'hello' && !fs.existsSync(path.join(to, 'agent-hq.log')), 'its data comes along');
  ok(fs.existsSync(path.join(found[0].data, 'config.json')) && !fs.existsSync(`${to}-copying`), 'the old folder stays as it was');
  const refused = await copyOldData(found[1].data, to).then(() => '', (err) => err.message);
  ok(refused && read2(path.join(to, 'config.json')) === read2(path.join(found[0].data, 'config.json')), 'data that is there already is never replaced');
}
function read2(file) {
  return fs.readFileSync(file, 'utf8');
}

// ---------- Agent HQ beside the window ----------
{
  process.env.HQ_CLAUDE_URL = process.env.HQ_GEMINI_URL = 'http://127.0.0.1:9';
  process.env.HQ_OWN = 'off';
  const port = await freePort();
  const s = new Server({ app: ROOT, node: process.execPath, dataDir: path.join(tmp, 'run'), port });
  const heard = [];
  for (const e of ['up', 'gone', 'failed']) s.on(e, (x) => heard.push(x ? `${e}: ${x}` : e));
  ok(await portFree(port), 'the port is free before');
  await s.start();
  ok(heard.join() === 'up' && (await s.answers()) && !(await portFree(port)), `it starts (${heard})`);
  // it falls: it's started again
  const pid = (await (await s.request('/api/server/metrics')).json().catch(() => ({}))).process?.pid;
  if (pid) {
    process.kill(pid, 'SIGKILL');
    for (let i = 0; i < 60 && heard.length < 2; i++) await sleep(500);
    ok(heard.join() === 'up,up' && (await s.answers()), `a fall is put right (${heard})`);
  } else ok(false, 'the process id of Agent HQ is known');
  // starting again by itself (the iPad setting) isn't a fall
  await s.request('/api/restart', { method: 'POST', body: '{}' });
  await sleep(1500);
  for (let i = 0; i < 60 && !(await s.answers()); i++) await sleep(500);
  ok((await s.answers()) && heard.length === 2, `starting again by itself is waited for (${heard})`);
  await sleep(1500);
  // stopped in the interface: the window is told
  await s.request('/api/quit', { method: 'POST', body: '{}' });
  for (let i = 0; i < 40 && !heard.includes('gone'); i++) await sleep(500);
  ok(heard.at(-1) === 'gone', `Stop Agent HQ closes the program (${heard})`);
  for (let i = 0; i < 40 && !(await portFree(port)); i++) await sleep(250);

  // the window's program ends without a goodbye: Agent HQ doesn't stay behind
  const code = `import { Server } from ${JSON.stringify(new URL('../desktop/server.js', import.meta.url).href)};
const s = new Server(${JSON.stringify({ app: ROOT, node: process.execPath, dataDir: path.join(tmp, 'run'), port })});
s.on('up', () => { console.log('up'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 300); });
s.start();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await new Promise((r) => child.on('exit', r));
  for (let i = 0; i < 60 && !(await portFree(port)); i++) await sleep(500);
  ok(out.includes('up') && (await portFree(port)), 'when the window dies, Agent HQ stops too');
}

fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log(failures ? `${failures} checks of the Windows program failed` : 'OK: the Windows program and its installer');
process.exit(failures ? 1 : 0);
