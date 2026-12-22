// How many lines of code Agent HQ has:  npm run lines
// Only what was written for it: libraries (vendor, node_modules), models and
// built packages would drown the number.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'vendor', 'models', 'build', 'dist', 'data', '.git']);
const CODE = new Set(['.js', '.mjs', '.cjs', '.css', '.html', '.py', '.sh', '.ps1', '.cmd', '.bat', '.command', '.yml']);
const PARTS = [
  ['Server', (f) => f.startsWith('server/')],
  ['Interface', (f) => f.startsWith('public/') && !f.includes('/world3d')],
  ['3D headquarters', (f) => f.startsWith('public/')],
  ['Tests', (f) => /^scripts\/check[^/]*\.js$/.test(f)],
  ['Commands and tools', (f) => f.startsWith('scripts/')],
  ['Website', (f) => f.startsWith('site/')],
  ['Packaging and the rest', () => true],
];
const rows = PARTS.map(([name]) => ({ name, files: 0, lines: 0 }));

(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.isFile() && CODE.has(path.extname(e.name))) {
      const row = rows[PARTS.findIndex(([, is]) => is(path.relative(ROOT, full).split(path.sep).join('/')))];
      row.files++;
      row.lines += fs.readFileSync(full, 'utf8').split('\n').filter((l) => l.trim()).length;
    }
  }
})(ROOT);

const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
const print = (name, files, lines) => console.log(`${name.padEnd(24)}${String(files).padStart(7)}${lines.toLocaleString('en-US').padStart(10)}`);
console.log(`${''.padEnd(24)}${'files'.padStart(7)}${'lines'.padStart(10)}`);
for (const r of rows) print(r.name, r.files, r.lines);
print('Total', sum('files'), sum('lines'));
console.log('(without empty lines, libraries and models)');
