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
import { fileURLToPath } from 'node:url';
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

// What the app never reads from its dependencies: type definitions, source
// maps, change logs, and the Claude SDK's TypeScript sources (it runs from
// its .mjs files). The licenses stay.
function prune(dir) {
  let files = 0;
  let bytes = 0;
  const drop = (p) => {
    const st = fs.statSync(p);
    bytes += st.isDirectory() ? 0 : st.size;
    fs.rmSync(p, { recursive: true, force: true });
    files += 1;
  };
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'src' && path.basename(d) === 'sdk' && path.basename(path.dirname(d)) === '@anthropic-ai') {
          for (const f of fs.readdirSync(p, { recursive: true })) bytes += fs.statSync(path.join(p, f)).isFile() ? fs.statSync(path.join(p, f)).size : 0;
          drop(p);
        } else walk(p);
      } else if (/\.(d\.ts|d\.mts|d\.cts|map)$/.test(entry.name) || /^CHANGELOG\.md$/i.test(entry.name)) drop(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  console.log(`Left out ${files} files the app doesn't use (${(bytes / 1024 / 1024).toFixed(1)} MB)`);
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

function copy(rel, to = rel) {
  fs.cpSync(path.join(ROOT, rel), path.join(APP, to), { recursive: true });
}

async function main() {
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(APP, { recursive: true });

  // the app
  for (const rel of ['server', 'public', 'package.json', 'package-lock.json', 'README.md', 'LICENSE']) copy(rel);
  for (const rel of ['scripts/launch.js', 'scripts/hq.js', 'scripts/doctor.js', 'scripts/improve.js']) copy(rel);
  console.log('Installing dependencies');
  execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: APP, stdio: 'inherit' });
  prune(path.join(APP, 'node_modules'));
  const node = await nodeRuntime();
  fs.mkdirSync(path.dirname(path.join(APP, node.at)), { recursive: true });
  fs.writeFileSync(path.join(APP, node.at), node.bin, { mode: 0o755 });
  fs.writeFileSync(path.join(APP, 'node', 'LICENSE.txt'), node.license);

  // the launchers and the read-me, at the top (Windows' with Windows line endings)
  for (const name of fs.readdirSync(path.join(ROOT, 'packaging', OS))) {
    const src = path.join(ROOT, 'packaging', OS, name);
    let text = fs.readFileSync(src, 'utf8');
    if (OS === 'windows') text = text.replace(/\r?\n/g, '\r\n');
    const exec = OS !== 'windows' && (/\.command$/.test(name) || name === 'agent-hq');
    fs.writeFileSync(path.join(STAGE, name), text, { mode: exec ? 0o755 : 0o644 });
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  if (OS === 'linux') fs.writeFileSync(OUT, tarGz(filesOf(STAGE).map(([rel, abs, exec]) => [rel, fs.readFileSync(abs), exec])));
  else fs.writeFileSync(OUT, zipFolder(STAGE, { unix: OS === 'mac' }));
  console.log(`Built ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
