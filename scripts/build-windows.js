// Builds the ready-to-run Windows package: dist/AgentHQ-Windows-<arch>.zip
// (and the unzipped folder in build/AgentHQ). It contains the app, its
// dependencies, the official Windows build of Node.js and double-click
// launchers, so a Windows 10/11 PC needs nothing installed.
//
//   node scripts/build-windows.js [--arch x64|arm64]
//
// Runs on any OS (the dependencies are plain JavaScript).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_VERSION = '22.22.0'; // LTS
const arch = process.argv.includes('--arch') ? process.argv[process.argv.indexOf('--arch') + 1] : 'x64';
if (!['x64', 'arm64'].includes(arch)) throw new Error(`Unknown --arch ${arch}`);

const BUILD = path.join(ROOT, 'build');
const STAGE = path.join(BUILD, 'AgentHQ');
const CACHE = path.join(BUILD, 'cache');
const OUT = path.join(ROOT, 'dist', `AgentHQ-Windows-${arch}.zip`);
const NODE_DIST = `node-v${NODE_VERSION}-win-${arch}`;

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

// node.exe from the official zip, checked against nodejs.org's published SHA-256.
async function nodeExe() {
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const zip = await download(`${base}/${NODE_DIST}.zip`, path.join(CACHE, `${NODE_DIST}.zip`));
  const sums = (await download(`${base}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-${NODE_VERSION}.txt`))).toString();
  const expected = sums.split('\n').find((l) => l.endsWith(` ${NODE_DIST}.zip`))?.split(/\s+/)[0];
  const actual = crypto.createHash('sha256').update(zip).digest('hex');
  if (!expected || expected !== actual) throw new Error(`Checksum mismatch for ${NODE_DIST}.zip`);
  const files = unzipSync(zip, { filter: (f) => f.name === `${NODE_DIST}/node.exe` || f.name === `${NODE_DIST}/LICENSE` });
  return { exe: files[`${NODE_DIST}/node.exe`], license: files[`${NODE_DIST}/LICENSE`] };
}

function copy(rel, to = rel) {
  fs.cpSync(path.join(ROOT, rel), path.join(STAGE, to), { recursive: true });
}

// Batch files must have Windows line endings, or cmd.exe can misread them.
function copyCrlf(rel, to) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(STAGE, to), text);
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

function zipFolder(dir) {
  const tree = {};
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const a = path.join(abs, entry.name);
      const r = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(a, r);
      else tree[r] = [fs.readFileSync(a), { level: entry.name === 'node.exe' ? 9 : 6 }];
    }
  };
  walk(dir, path.basename(dir));
  return zipSync(tree);
}

async function main() {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });

  for (const rel of ['server', 'public', 'package.json', 'package-lock.json', 'README.md']) copy(rel);
  // the command-line tools the Windows scripts run ("Check the local AI", "Improve the local AI", "Start with Windows")
  for (const rel of ['scripts/hq.js', 'scripts/doctor.js', 'scripts/improve.js', 'scripts/autostart.js']) copy(rel);
  for (const name of fs.readdirSync(path.join(ROOT, 'windows'))) copyCrlf(`windows/${name}`, name);

  console.log('Installing dependencies');
  execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: STAGE, stdio: 'inherit' });
  prune(path.join(STAGE, 'node_modules'));

  const { exe, license } = await nodeExe();
  fs.mkdirSync(path.join(STAGE, 'node'));
  fs.writeFileSync(path.join(STAGE, 'node', 'node.exe'), exe);
  fs.writeFileSync(path.join(STAGE, 'node', 'LICENSE.txt'), license);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, zipFolder(STAGE));
  console.log(`Built ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
}

await main();
