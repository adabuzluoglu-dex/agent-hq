// Builds a ready-to-run package of Agent HQ for Windows, macOS or Linux, with
// the official build of Node.js for it, so the computer needs nothing
// installed to run it:
//
//   node scripts/build-package.js [--os windows|mac|linux] [--arch x64|arm64]
//
//   dist/AgentHQ-Windows-x64.zip       dist/AgentHQ-macOS-arm64.zip (Apple Silicon)
//   dist/AgentHQ-Linux-x64.tar.gz      dist/AgentHQ-macOS-x64.zip   (Intel)
//                                      dist/AgentHQ-Linux-arm64.tar.gz
//
// Inside, only what a person needs is at the top; the rest is in app/:
//
//   AgentHQ/
//     Start Agent HQ(.cmd/.command)   or, on Linux, agent-hq
//     Check the local AI(.cmd/.command)
//     READ ME.txt
//     app/   the program, Node.js, and (once it runs) its data
//
// Runs on any OS (the dependencies are plain JavaScript). Node.js is checked
// against the SHA-256 that nodejs.org publishes.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unzipSync, zipSync } from 'fflate';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_VERSION = '22.22.0'; // LTS
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const OS = arg('os', { win32: 'windows', darwin: 'mac' }[process.platform] || 'linux');
const ARCH = arg('arch', OS === 'mac' ? 'arm64' : 'x64');
if (!['windows', 'mac', 'linux'].includes(OS)) throw new Error(`Unknown --os ${OS}`);
if (!['x64', 'arm64'].includes(ARCH)) throw new Error(`Unknown --arch ${ARCH}`);

const NAME = { windows: 'Windows', mac: 'macOS', linux: 'Linux' }[OS];
const BUILD = path.join(ROOT, 'build', `${OS}-${ARCH}`);
const STAGE = path.join(BUILD, 'AgentHQ');
const APP = path.join(STAGE, 'app');
const CACHE = path.join(ROOT, 'build', 'cache');
const OUT = path.join(ROOT, 'dist', `AgentHQ-${NAME}-${ARCH}.${OS === 'linux' ? 'tar.gz' : 'zip'}`);
const NODE_DIST = `node-v${NODE_VERSION}-${{ windows: 'win', mac: 'darwin', linux: 'linux' }[OS]}-${ARCH}`;
const NODE_FILE = `${NODE_DIST}.${OS === 'windows' ? 'zip' : 'tar.gz'}`;

async function download(url, dest) {
  if (fs.existsSync(dest)) return fs.readFileSync(dest);
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} downloading ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
  return data;
}

// The files of a .tar (name -> data), as Node.js' tarballs are made (ustar,
// with pax or GNU records for long names).
export function untar(buf) {
  const out = {};
  let next = null; // a long name for the next entry
  for (let at = 0; at + 512 <= buf.length; ) {
    const h = buf.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const str = (o, n) => h.subarray(o, o + n).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(345, 155);
    const name = next || (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    next = null;
    const data = buf.subarray(at + 512, at + 512 + size);
    if (type === 'x') next = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1] || null;
    else if (type === 'L') next = data.toString('utf8').replace(/\0.*$/s, '');
    else if (type === '0' || type === '\0' || type === '7') out[name] = Buffer.from(data);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

// node(.exe) and its license from the official download, checked.
async function nodeRuntime() {
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const file = await download(`${base}/${NODE_FILE}`, path.join(CACHE, NODE_FILE));
  const sums = (await download(`${base}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-${NODE_VERSION}.txt`))).toString();
  const expected = sums.split('\n').find((l) => l.endsWith(` ${NODE_FILE}`))?.split(/\s+/)[0];
  const actual = crypto.createHash('sha256').update(file).digest('hex');
  if (!expected || expected !== actual) throw new Error(`Checksum mismatch for ${NODE_FILE}`);
  if (OS === 'windows') {
    const files = unzipSync(file, { filter: (f) => f.name === `${NODE_DIST}/node.exe` || f.name === `${NODE_DIST}/LICENSE` });
    return { bin: files[`${NODE_DIST}/node.exe`], license: files[`${NODE_DIST}/LICENSE`], at: 'node/node.exe' };
  }
  const files = untar(zlib.gunzipSync(file));
  if (!files[`${NODE_DIST}/bin/node`]) throw new Error(`No bin/node in ${NODE_FILE}`);
  return { bin: files[`${NODE_DIST}/bin/node`], license: files[`${NODE_DIST}/LICENSE`], at: 'node/bin/node' };
}

const countFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).length : 0);

// The dependencies, each as one file. Installed as they come they are over
// 1,300 small files, deep in folders: Windows' "Extract All" is slow with
// them and can leave some out (a long path, an antivirus scan), and the
// folder takes long to delete. Each package becomes node_modules/<name>/
// index.js (with its license); the app imports them by the same names.
// qrcode-terminal, small and read with require(), stays as it is, without
// its tests and examples.
async function bundleDependencies(app) {
  const { build } = await import('esbuild');
  const nm = path.join(app, 'node_modules');
  const before = countFiles(nm);
  const deps = Object.keys(JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')).dependencies || {});
  const AS_IS = { 'qrcode-terminal': ['package.json', 'LICENSE', 'lib', 'vendor'] };
  const out = {};
  for (const name of deps.filter((n) => !AS_IS[n])) {
    const dir = path.join(nm, ...name.split('/'));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const bundle = (withDefault) =>
      build({
        stdin: { contents: `export * from ${JSON.stringify(name)};\n${withDefault ? `export { default } from ${JSON.stringify(name)};\n` : ''}`, resolveDir: app, loader: 'js' },
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node20',
        write: false,
        legalComments: 'eof',
        logLevel: 'silent',
        // (for the CommonJS parts, which may require() Node's own modules)
        banner: { js: "import { createRequire as __agentHqRequire } from 'node:module';\nconst require = __agentHqRequire(import.meta.url);" },
      });
    let result;
    try {
      result = await bundle(true);
    } catch {
      result = await bundle(false); // (no default export)
    }
    const license = fs.readdirSync(dir).find((f) => /^(LICEN[CS]E|COPYING)(\.(md|txt))?$/i.test(f));
    out[name] = { version: meta.version, license: meta.license, code: result.outputFiles[0].contents, licenseText: license ? fs.readFileSync(path.join(dir, license)) : null };
  }
  const asIs = {};
  for (const [name, keep] of Object.entries(AS_IS)) {
    const tmp = path.join(app, `.keep-${name.replace(/\//g, '-')}`);
    for (const k of keep) if (fs.existsSync(path.join(nm, name, k))) fs.cpSync(path.join(nm, name, k), path.join(tmp, k), { recursive: true });
    asIs[name] = tmp;
  }
  fs.rmSync(nm, { recursive: true, force: true });
  for (const [name, b] of Object.entries(out)) {
    const dir = path.join(nm, ...name.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name, version: b.version, license: b.license, type: 'module', main: 'index.js', exports: { '.': './index.js' } }, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'index.js'), b.code);
    if (b.licenseText) fs.writeFileSync(path.join(dir, 'LICENSE'), b.licenseText);
  }
  for (const [name, tmp] of Object.entries(asIs)) fs.renameSync(tmp, path.join(nm, ...name.split('/')));
  console.log(`Dependencies: ${before} files made into ${countFiles(nm)}`);
  await checkDependencies(app);
}

// The bundled dependencies load and do what the app asks of them.
async function checkDependencies(app) {
  const at = (name) => pathToFileURL(path.join(app, 'node_modules', name, 'index.js')).href;
  const fflate = await import(at('fflate'));
  const zipped = fflate.zipSync({ 'a.txt': fflate.strToU8('Agent HQ') });
  if (fflate.strFromU8(fflate.unzipSync(zipped)['a.txt']) !== 'Agent HQ') throw new Error('The bundled fflate does not work');
  const Anthropic = (await import(at('@anthropic-ai/sdk'))).default;
  if (typeof Anthropic !== 'function' || typeof new Anthropic({ apiKey: 'x', baseURL: 'http://127.0.0.1:9' }).messages?.create !== 'function') throw new Error('The bundled Claude SDK does not work');
  const require = createRequire(path.join(app, 'server', 'connect.js'));
  if (typeof require('qrcode-terminal').generate !== 'function' || typeof require('qrcode-terminal/vendor/QRCode') !== 'function') throw new Error('qrcode-terminal is incomplete');
}

// The list of the app's files (size and path), which the launcher checks at
// every start: a file left out when the package was extracted (or removed
// by an antivirus) is named, with what to do, instead of a cryptic error.
function writeFileList(app) {
  const lines = filesOf(app).map(([rel, abs]) => `${fs.statSync(abs).size}\t${rel.slice(path.basename(app).length + 1)}`);
  fs.writeFileSync(path.join(app, 'files.txt'), `${lines.join('\n')}\n`);
  return lines.length;
}

// Every file of the folder: [relative path, absolute path, executable?], in order.
function filesOf(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const a = path.join(abs, entry.name);
      const r = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(a, r);
      else out.push([r, a, (fs.statSync(a).mode & 0o111) !== 0]);
    }
  };
  walk(dir, path.basename(dir));
  return out;
}

// A zip; for macOS with Unix permissions, so the launchers and node can run
// once unzipped (Finder's Archive Utility keeps them).
function zipFolder(dir, { unix = false } = {}) {
  const tree = {};
  for (const [rel, abs, exec] of filesOf(dir)) {
    const opts = { level: /node(\.exe)?$/.test(rel) ? 9 : 6 };
    if (unix) Object.assign(opts, { os: 3, attrs: ((exec ? 0o100755 : 0o100644) << 16) >>> 0 });
    tree[rel] = [fs.readFileSync(abs), opts];
  }
  return zipSync(tree);
}

// A .tar.gz (ustar), with the permissions.
export function tarGz(entries) {
  const blocks = [];
  const octal = (n, len) => `${n.toString(8).padStart(len - 1, '0')}\0`;
  const dirs = new Set();
  const header = (name, size, mode, type) => {
    let base = name;
    let prefix = '';
    if (Buffer.byteLength(base) > 100) {
      // (a longer name: its folders go in the prefix)
      let i = name.indexOf('/');
      while (i >= 0 && Buffer.byteLength(name.slice(i + 1)) > 100) i = name.indexOf('/', i + 1);
      if (i < 0 || Buffer.byteLength(name.slice(0, i)) > 155) throw new Error(`Name too long for a tar: ${name}`);
      prefix = name.slice(0, i);
      base = name.slice(i + 1);
    }
    const h = Buffer.alloc(512);
    h.write(base, 0, 100, 'utf8');
    h.write(octal(mode, 8), 100, 'ascii');
    h.write(octal(0, 8), 108, 'ascii');
    h.write(octal(0, 8), 116, 'ascii');
    h.write(octal(size, 12), 124, 'ascii');
    h.write(octal(Math.floor(Date.now() / 1000), 12), 136, 'ascii');
    h.fill(0x20, 148, 156);
    h.write(type, 156, 'ascii');
    h.write('ustar\0', 257, 'ascii');
    h.write('00', 263, 'ascii');
    h.write(prefix, 345, 155, 'utf8');
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    return h;
  };
  for (const [rel, data, exec] of entries) {
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = `${parts.slice(0, i).join('/')}/`;
      if (!dirs.has(d)) {
        dirs.add(d);
        blocks.push(header(d, 0, 0o755, '5'));
      }
    }
    blocks.push(header(rel, data.length, exec ? 0o755 : 0o644, '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks), { level: 9 });
}

// Every import of the app's own code (a path starting with ./ or ../, also
// dynamic ones) finds its file in the package: a script left out of the list
// above would only fail on the user's computer.
export function brokenImports(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(abs);
      } else if (/\.m?js$/.test(e.name)) {
        const text = fs.readFileSync(abs, 'utf8');
        for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+)['"]/gm)) {
          if (!fs.existsSync(path.resolve(path.dirname(abs), m[1]))) out.push(`${path.relative(dir, abs).replace(/\\/g, '/')} → ${m[1]}`);
        }
      }
    }
  };
  walk(dir);
  return out;
}

function copy(rel, to = rel) {
  fs.cpSync(path.join(ROOT, rel), path.join(APP, to), { recursive: true });
}

async function main() {
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(APP, { recursive: true });

  // the app
  for (const rel of ['server', 'public', 'package.json', 'package-lock.json', 'LICENSE']) copy(rel);
  copy('docs/guide.md', 'README.md'); // (the launchers' READ ME and Claude Code's manifesto point at the guide there)
  for (const rel of ['scripts/launch.js', 'scripts/console.js', 'scripts/hq.js', 'scripts/doctor.js', 'scripts/improve.js', 'scripts/agent.js', 'scripts/remote.js']) copy(rel);
  const broken = brokenImports(APP);
  if (broken.length) throw new Error(`Files the app imports but the package leaves out:\n  ${broken.join('\n  ')}`);
  console.log('Installing dependencies');
  execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: APP, stdio: 'inherit' });
  await bundleDependencies(APP);
  fs.rmSync(path.join(APP, 'package-lock.json')); // (it was for npm ci; node_modules is bundled now)
  const node = await nodeRuntime();
  fs.mkdirSync(path.dirname(path.join(APP, node.at)), { recursive: true });
  fs.writeFileSync(path.join(APP, node.at), node.bin, { mode: 0o755 });
  fs.writeFileSync(path.join(APP, 'node', 'LICENSE.txt'), node.license);
  console.log(`The app has ${writeFileList(APP)} files`);

  // the launchers and the read-me, at the top (Windows' with Windows line endings)
  for (const name of fs.readdirSync(path.join(ROOT, 'packaging', OS))) {
    const src = path.join(ROOT, 'packaging', OS, name);
    let text = fs.readFileSync(src, 'utf8');
    if (OS === 'windows') text = text.replace(/\r?\n/g, '\r\n');
    const exec = OS !== 'windows' && (/\.command$/.test(name) || name === 'agent-hq' || name === 'agent');
    fs.writeFileSync(path.join(STAGE, name), text, { mode: exec ? 0o755 : 0o644 });
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  if (OS === 'linux') fs.writeFileSync(OUT, tarGz(filesOf(STAGE).map(([rel, abs, exec]) => [rel, fs.readFileSync(abs), exec])));
  else fs.writeFileSync(OUT, zipFolder(STAGE, { unix: OS === 'mac' }));
  console.log(`Built ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
