// Builds the Windows program and its installer:
//
//   node scripts/build-installer.js [--fast]
//
//   dist/AgentHQ-Setup-x64.exe     (--fast: bigger, in seconds, for trying it out)
//
// It is the .zip package (scripts/build-package.js, made first if it isn't
// there) with a window around it: Electron, whose .exe gets Agent HQ's name
// and logo, and desktop/. Works on Windows and Linux; it needs NSIS
// (Windows: winget install NSIS.NSIS, Linux: apt install nsis).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(ROOT, 'desktop');
const NAME = 'Agent HQ';
// The window's engine. A new version means a new fingerprint (SHASUMS256.txt of its release).
const ELECTRON = '45.8.2';
const FINGERPRINT = '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3';
const fast = process.argv.includes('--fast');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const STAGE = path.join(ROOT, 'build', 'installer', NAME);
const OUT = path.join(ROOT, 'dist', 'AgentHQ-Setup-x64.exe');

function makensis() {
  const places = process.platform === 'win32' ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((d) => path.join(d, 'NSIS', 'makensis.exe')) : [];
  for (const bin of [...places, 'makensis']) {
    try {
      execFileSync(bin, [process.platform === 'win32' ? '/VERSION' : '-VERSION'], { stdio: 'pipe' });
      return bin;
    } catch {
      // (not there)
    }
  }
  throw new Error('NSIS is needed to make the installer (Windows: winget install NSIS.NSIS, Linux: apt install nsis)');
}

async function electron() {
  const file = path.join(ROOT, 'build', 'cache', `electron-v${ELECTRON}-win32-x64.zip`);
  const good = () => fs.existsSync(file) && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === FINGERPRINT;
  if (!good()) {
    const url = `https://github.com/electron/electron/releases/download/v${ELECTRON}/${path.basename(file)}`;
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} downloading ${url}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    if (!good()) throw new Error('The downloaded Electron does not match its fingerprint');
  }
  return unzipSync(fs.readFileSync(file));
}

// electron.exe becomes Agent HQ.exe: its icon, name and version, as Windows shows them.
function dress(bytes) {
  const exe = NtExecutable.from(bytes, { ignoreCert: true });
  const res = NtExecutableResource.from(exe);
  const icon = Data.IconFile.from(fs.readFileSync(path.join(DESKTOP, 'art', 'icon.ico')));
  for (const g of Resource.IconGroupEntry.fromEntries(res.entries)) Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, icon.icons.map((i) => i.data));
  const [info] = Resource.VersionInfo.fromEntries(res.entries);
  const [a, b, c] = version.split('.').map(Number);
  info.setFileVersion(a, b, c, 0, 1033);
  info.setProductVersion(a, b, c, 0, 1033);
  for (const lang of info.getAllLanguagesForStringValues()) info.removeAllStringValues(lang);
  info.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: NAME, FileDescription: NAME, CompanyName: NAME, LegalCopyright: 'MIT License', OriginalFilename: `${NAME}.exe`, InternalName: 'agent-hq', FileVersion: version, ProductVersion: version });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  return Buffer.from(exe.generate());
}

const nsis = makensis();
const pkg = path.join(ROOT, 'build', 'windows-x64', 'AgentHQ');
if (!fs.existsSync(path.join(pkg, 'app', 'files.txt')) || !process.argv.includes('--reuse')) execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-package.js'), '--os', 'windows', '--arch', 'x64'], { stdio: 'inherit' });

fs.rmSync(STAGE, { recursive: true, force: true });
for (const [name, data] of Object.entries(await electron())) {
  // (the browser's own few words in the two languages; the compiler of WebGPU, which nothing here uses)
  if (name.endsWith('/') || /^locales\/(?!(tr|en-US)\.pak$)/.test(name) || ['resources/default_app.asar', 'dxcompiler.dll', 'dxil.dll', 'version'].includes(name)) continue;
  const to = path.join(STAGE, { 'electron.exe': `${NAME}.exe`, LICENSE: 'LICENSE.electron.txt' }[name] || name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, name === 'electron.exe' ? dress(data) : data);
}
const shell = path.join(STAGE, 'resources', 'app');
fs.mkdirSync(path.join(shell, 'art'), { recursive: true });
for (const f of ['main.js', 'server.js', 'old-data.js', 'words.js', 'strip.html', 'splash.html', 'art/icon.ico', 'art/icon.png', 'art/logo.svg']) fs.copyFileSync(path.join(DESKTOP, f), path.join(shell, f));
fs.writeFileSync(path.join(shell, 'package.json'), `${JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')), version }, null, 2)}\n`);
// (never a data folder: this package may have been started here, to try it)
fs.cpSync(path.join(pkg, 'app'), path.join(STAGE, 'app'), { recursive: true, filter: (f) => path.relative(path.join(pkg, 'app'), f) !== 'data' });
fs.copyFileSync(path.join(pkg, 'agent.cmd'), path.join(STAGE, 'agent.cmd'));
// (the app's own mark that it's installed, so that its data is elsewhere: server/datadir.js)
fs.writeFileSync(path.join(STAGE, 'app', 'installed.json'), `${JSON.stringify({ version })}\n`);

const size = fs.readdirSync(STAGE, { recursive: true }).reduce((n, f) => n + fs.statSync(path.join(STAGE, f)).size, 0);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
console.log(`Packing ${(size / 1024 / 1024).toFixed(0)} MB${fast ? '' : ' (a few minutes)'}`);
const flag = process.platform === 'win32' ? '/' : '-';
execFileSync(nsis, [`${flag}V2`, `${flag}INPUTCHARSET`, 'UTF8', ...(fast ? [`${flag}DFAST`] : []), `${flag}DVERSION=${version}`, `${flag}DS=${path.sep}`, `${flag}DSOURCE=${STAGE}`, `${flag}DOUT=${OUT}`, `${flag}DART=${path.join(DESKTOP, 'art')}`, `${flag}DSIZE=${Math.round(size / 1024)}`, path.join(DESKTOP, 'installer.nsi')], { stdio: 'inherit' });
console.log(`Built ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
