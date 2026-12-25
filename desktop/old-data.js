// The Agent HQ someone used before from its unzipped folder: found, and its
// data copied into the installed program's folder. The old one is only read.
import fs from 'node:fs';
import path from 'node:path';

const SKIP = /^(node_modules|windows|program files.*|programdata|appdata|\$.*|\..*|system volume information|perflogs|recovery|library|snap)$/i;

// The folders with an Agent HQ that was used, at most `deep` levels down: [{ dir, data, at }], the last used first.
export function findOldData(roots, { deep = 3, not = '' } = {}) {
  const found = new Map();
  const began = Date.now();
  const look = (dir, left) => {
    if (Date.now() - began > 6000) return; // (a huge disk must not hold the start up)
    for (const app of [path.join(dir, 'app'), dir]) {
      const config = path.join(app, 'data', 'config.json');
      if (!fs.existsSync(config) || !fs.existsSync(path.join(app, 'server', 'autonomy.js')) && !fs.existsSync(path.join(app, 'server', 'runtime.js'))) continue;
      const data = path.join(app, 'data');
      if (path.resolve(data) !== path.resolve(not || '/')) found.set(path.resolve(data), { dir, data, at: Math.max(...['config.json', 'tasks.json', 'agent-hq.log'].map((f) => mtime(path.join(data, f)))) });
      return;
    }
    if (!left) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // (not ours to read)
    }
    for (const e of entries) if (e.isDirectory() && !SKIP.test(e.name)) look(path.join(dir, e.name), left - 1);
  };
  for (const root of new Set(roots.filter(Boolean))) look(root, deep);
  return [...found.values()].sort((a, b) => b.at - a.at);
}
function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// Copied beside the new place first: a copy that breaks off never looks like the data.
export async function copyOldData(from, to) {
  const half = `${to}-copying`;
  await fs.promises.rm(half, { recursive: true, force: true });
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  try {
    await fs.promises.cp(from, half, { recursive: true, filter: (f) => !/^(agent-hq(\.old)?\.log|imports|uploads-staged)$/.test(path.relative(from, f)) });
    // (an empty folder may be there already; one with data is never replaced)
    if (fs.existsSync(path.join(to, 'config.json'))) throw new Error('There is data here already.');
    await fs.promises.rm(to, { recursive: true, force: true });
    await fs.promises.rename(half, to);
  } catch (err) {
    await fs.promises.rm(half, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}
