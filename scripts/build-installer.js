// Builds Agent HQ as a program with a window of its own, and what installs it:
//
//   node scripts/build-installer.js [--os windows|mac|linux] [--arch x64|arm64] [--fast] [--reuse]
//
//   windows   dist/AgentHQ-Setup-x64.exe               a setup wizard (needs NSIS; on Windows or Linux)
//   mac       dist/AgentHQ-macOS-<arch>.dmg            a disk image (on a Mac: it signs and packs with Apple's own tools, and dmgbuild)
//   linux     dist/AgentHQ-Linux-<x86_64|aarch64>.AppImage   one file that runs (needs squashfs-tools; on Linux)
//
//   --fast    bigger, in seconds, for trying it out
//   --reuse   the package in build/ as it is, instead of a new one
//
// Each is the package of scripts/build-package.js for that system, unchanged,
// with a window around it: Electron, wearing Agent HQ's name and logo, and
// desktop/. (Windows: winget install NSIS.NSIS. Linux: apt install nsis
// squashfs-tools. macOS: pip install dmgbuild.)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(ROOT, 'desktop');
const CACHE = path.join(ROOT, 'build', 'cache');
const NAME = 'Agent HQ';
const has = (k) => process.argv.includes(`--${k}`);
const value = (k, fallback) => (has(k) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : fallback);
const OS = value('os', { win32: 'windows', darwin: 'mac' }[process.platform] || 'linux');
const ARCH = value('arch', OS === 'windows' ? 'x64' : process.arch);
const fast = has('fast');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// The window's engine. A new version means new fingerprints (SHASUMS256.txt of its release).
const ELECTRON = '45.8.2';
const FINGERPRINT = {
  'win32-x64': '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3',
  'darwin-x64': '5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f',
  'darwin-arm64': '4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e',
  'linux-x64': 'fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3',
  'linux-arm64': '95495383472fad0dd0ad369db46ec53b59ec74b47ce44efc3f67011b8b31eecc',
};
// The small program at the head of an AppImage, which opens the rest of the file.
const RUNTIME = {
  x64: ['x86_64', '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d'],
  arm64: ['aarch64', '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444'],
};
const target = `${{ windows: 'win32', mac: 'darwin', linux: 'linux' }[OS]}-${ARCH}`;
if (!FINGERPRINT[target]) throw new Error(`There is no program for ${OS} ${ARCH}`);
const STAGE = path.join(ROOT, 'build', 'program', target);

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const works = (cmd, args) => {
  try {
    execFileSync(cmd, args, { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
};
async function download(url, file, sha256) {
  const good = () => fs.existsSync(file) && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sha256;
  if (good()) return file;
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} downloading ${url}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  if (!good()) throw new Error(`${path.basename(file)} does not match its fingerprint`);
  return file;
}
const electron = () => download(`https://github.com/electron/electron/releases/download/v${ELECTRON}/electron-v${ELECTRON}-${target}.zip`, path.join(CACHE, `electron-v${ELECTRON}-${target}.zip`), FINGERPRINT[target]);
const sizeOf = (dir) => fs.readdirSync(dir, { recursive: true }).reduce((n, f) => n + fs.lstatSync(path.join(dir, f)).size, 0);

// The window's own files, into Electron's resources/app.
function addShell(resources) {
  const to = path.join(resources, 'app');
  fs.mkdirSync(path.join(to, 'art'), { recursive: true });
  for (const f of ['main.js', 'server.js', 'old-data.js', 'words.js', 'strip.html', 'splash.html', 'art/icon.ico', 'art/icon.png', 'art/logo.svg']) fs.copyFileSync(path.join(DESKTOP, f), path.join(to, f));
  fs.writeFileSync(path.join(to, 'package.json'), `${JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')), version }, null, 2)}\n`);
}
// Agent HQ itself, as in the package, into `dir`.
function addAgentHq(dir) {
  const pkg = path.join(ROOT, 'build', `${OS}-${ARCH}`, 'AgentHQ');
  if (!has('reuse') || !fs.existsSync(path.join(pkg, 'app', 'files.txt'))) run(process.execPath, [path.join(ROOT, 'scripts', 'build-package.js'), '--os', OS, '--arch', ARCH]);
  // (never a data folder: this package may have been started here, to try it)
  fs.cpSync(path.join(pkg, 'app'), path.join(dir, 'app'), { recursive: true, filter: (f) => path.relative(path.join(pkg, 'app'), f) !== 'data' });
  const cli = OS === 'windows' ? 'agent.cmd' : 'agent';
  fs.copyFileSync(path.join(pkg, cli), path.join(dir, cli));
  // (the app's own mark that it's installed, so that its data is elsewhere: server/datadir.js)
  fs.writeFileSync(path.join(dir, 'app', 'installed.json'), `${JSON.stringify({ version })}\n`);
}
const KEEP_LOCALE = /^(tr|en-US)\.pak$/; // (the browser's own few words, in the two languages)

// ---------- Windows ----------

function makensis() {
  const places = process.platform === 'win32' ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((d) => path.join(d, 'NSIS', 'makensis.exe')) : [];
  const bin = [...places, 'makensis'].find((b) => works(b, [process.platform === 'win32' ? '/VERSION' : '-VERSION']));
  if (!bin) throw new Error('NSIS is needed to make the installer (Windows: winget install NSIS.NSIS, Linux: apt install nsis)');
  return bin;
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
async function windows() {
  const nsis = makensis();
  const dir = path.join(STAGE, NAME);
  for (const [name, data] of Object.entries(unzipSync(fs.readFileSync(await electron())))) {
    const locale = /^locales\/(.+)$/.exec(name)?.[1];
    // (and the compiler of WebGPU, which nothing here uses)
    if (name.endsWith('/') || (locale && !KEEP_LOCALE.test(locale)) || ['resources/default_app.asar', 'dxcompiler.dll', 'dxil.dll', 'version'].includes(name)) continue;
    const to = path.join(dir, { 'electron.exe': `${NAME}.exe`, LICENSE: 'LICENSE.electron.txt' }[name] || name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, name === 'electron.exe' ? dress(data) : data);
  }
  addShell(path.join(dir, 'resources'));
  addAgentHq(dir);
  const out = path.join(ROOT, 'dist', 'AgentHQ-Setup-x64.exe');
  const flag = process.platform === 'win32' ? '/' : '-';
  const define = { VERSION: version, S: path.sep, SOURCE: dir, OUT: out, ART: path.join(DESKTOP, 'art'), SIZE: Math.round(sizeOf(dir) / 1024), ...(fast ? { FAST: 1 } : {}) };
  run(nsis, [`${flag}V2`, `${flag}INPUTCHARSET`, 'UTF8', ...Object.entries(define).map(([k, v]) => `${flag}D${k}=${v}`), path.join(DESKTOP, 'installer.nsi')]);
  return out;
}

// ---------- macOS ----------

// Sets text values of an Info.plist (the ones that aren't there are added).
export function plist(text, values) {
  for (const [key, value] of Object.entries(values)) {
    const line = `<key>${key}</key>\n\t<string>${String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`;
    const old = new RegExp(`<key>${key}</key>\\s*<string>[^<]*</string>`);
    text = old.test(text) ? text.replace(old, () => line) : text.replace(/<\/dict>\s*<\/plist>\s*$/, () => `\t${line}\n</dict>\n</plist>\n`);
  }
  return text;
}
async function mac() {
  if (process.platform !== 'darwin') throw new Error('The macOS program can only be made on a Mac');
  if (!works('dmgbuild', ['--help'])) throw new Error('dmgbuild is needed to make the .dmg (pip install dmgbuild)');
  run('unzip', ['-q', await electron(), '-d', STAGE]);
  const bundle = path.join(STAGE, `${NAME}.app`);
  fs.renameSync(path.join(STAGE, 'Electron.app'), bundle);
  const contents = path.join(bundle, 'Contents');
  const resources = path.join(contents, 'Resources');
  fs.renameSync(path.join(contents, 'MacOS', 'Electron'), path.join(contents, 'MacOS', NAME));
  const info = path.join(contents, 'Info.plist');
  // (the archive Electron's own start page was in isn't there: nor is its fingerprint)
  fs.writeFileSync(info, plist(fs.readFileSync(info, 'utf8').replace(/\s*<key>ElectronAsarIntegrity<\/key>\s*<dict>[\s\S]*?<\/dict>\s*<\/dict>/, ''), {
    CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleExecutable: NAME, CFBundleIdentifier: 'com.agenthq.app', CFBundleIconFile: 'icon.icns',
    CFBundleShortVersionString: version, CFBundleVersion: version, NSHumanReadableCopyright: 'MIT License', LSApplicationCategoryType: 'public.app-category.productivity',
    NSDesktopFolderUsageDescription: 'Agent HQ looks here for an Agent HQ you used before, to bring its data over.',
    NSDownloadsFolderUsageDescription: 'Agent HQ looks here for an Agent HQ you used before, to bring its data over.',
  }));
  // (Electron finds its helpers by their file names, which stay; what people see in the Activity Monitor is Agent HQ)
  const frameworks = path.join(contents, 'Frameworks');
  for (const h of fs.readdirSync(frameworks).filter((f) => /^Electron Helper.*\.app$/.test(f))) {
    const file = path.join(frameworks, h, 'Contents', 'Info.plist');
    fs.writeFileSync(file, plist(fs.readFileSync(file, 'utf8'), { CFBundleDisplayName: h.replace('Electron', NAME).replace(/\.app$/, '') }));
  }
  const words = path.join(frameworks, 'Electron Framework.framework', 'Versions', 'A', 'Resources');
  for (const f of fs.readdirSync(words)) if (f.endsWith('.lproj') && !/^(en|tr)\.lproj$/.test(f)) fs.rmSync(path.join(words, f), { recursive: true });
  fs.rmSync(path.join(resources, 'electron.icns'));
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
  fs.copyFileSync(path.join(DESKTOP, 'art', 'icon.icns'), path.join(resources, 'icon.icns'));
  addShell(resources);
  fs.mkdirSync(path.join(resources, 'hq'));
  addAgentHq(path.join(resources, 'hq'));
  // Signed by nobody in particular ("-"): a Mac with Apple's processor starts nothing that isn't signed at all.
  run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
  run('codesign', ['--verify', '--deep', '--strict', bundle]);
  const out = path.join(ROOT, 'dist', `AgentHQ-macOS-${ARCH}.dmg`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { force: true });
  run('dmgbuild', ['-s', path.join(DESKTOP, 'dmg.py'), '-D', `app=${bundle}`, '-D', `art=${path.join(DESKTOP, 'art')}`, NAME, out]);
  return out;
}

// ---------- Linux ----------

async function linux() {
  if (!works('mksquashfs', ['-version'])) throw new Error('squashfs-tools are needed to make the AppImage (apt install squashfs-tools)');
  const [arch, sha256] = RUNTIME[ARCH];
  const runtime = await download(`https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-${arch}`, path.join(CACHE, `runtime-${arch}`), sha256);
  const dir = path.join(STAGE, 'AppDir');
  run('unzip', ['-q', await electron(), '-d', dir]);
  fs.renameSync(path.join(dir, 'electron'), path.join(dir, 'agent-hq'));
  fs.renameSync(path.join(dir, 'LICENSE'), path.join(dir, 'LICENSE.electron.txt'));
  // (the sandbox's helper only works when root owns it, which nothing in an AppImage can be)
  for (const f of ['chrome-sandbox', 'version', 'resources/default_app.asar']) fs.rmSync(path.join(dir, f), { force: true });
  for (const f of fs.readdirSync(path.join(dir, 'locales'))) if (!KEEP_LOCALE.test(f)) fs.rmSync(path.join(dir, 'locales', f));
  addShell(path.join(dir, 'resources'));
  addAgentHq(dir);
  fs.copyFileSync(path.join(DESKTOP, 'AppRun'), path.join(dir, 'AppRun'));
  fs.chmodSync(path.join(dir, 'AppRun'), 0o755);
  for (const f of ['agent-hq.png', '.DirIcon']) fs.copyFileSync(path.join(DESKTOP, 'art', 'icon.png'), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'agent-hq.desktop'), `[Desktop Entry]\nType=Application\nName=${NAME}\nComment=Your AI team, on your own PC\nExec=AppRun\nIcon=agent-hq\nTerminal=false\nCategories=Office;Utility;\nX-AppImage-Version=${version}\n`);
  const squash = path.join(STAGE, 'files.squashfs');
  run('mksquashfs', [dir, squash, '-root-owned', '-noappend', '-quiet', '-no-progress', '-comp', 'zstd', '-Xcompression-level', fast ? '3' : '19', '-b', '1M']);
  const out = path.join(ROOT, 'dist', `AgentHQ-Linux-${arch}.AppImage`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([fs.readFileSync(runtime), fs.readFileSync(squash)]), { mode: 0o755 });
  fs.chmodSync(out, 0o755);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  const out = await { windows, mac, linux }[OS]();
  console.log(`Built ${path.relative(ROOT, out)} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MB)`);
}
