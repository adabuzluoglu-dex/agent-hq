// Making a folder, with the folders above it that are missing.
//
// Node's own mkdir(path, { recursive: true }) can loop forever, a processor
// core at full speed (and the whole app frozen, for mkdirSync), when the
// system says "not found" for a folder whose parent is there: a name with a
// character Windows doesn't allow (D:\Notes? or C:\a:b), a system folder, a
// drive that isn't ready. These make the folders one at a time from the
// first one that exists, and stop at the first error.

import fs from 'node:fs';
import path from 'node:path';

const MAX_DEPTH = 64;

function plan(dir, statFn) {
  const missing = [];
  let at = path.resolve(String(dir));
  for (let i = 0; i <= MAX_DEPTH; i++) {
    let st = null;
    try {
      st = statFn(at);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (st) {
      if (!st.isDirectory()) throw Object.assign(new Error(`Not a folder: ${at}`), { code: 'ENOTDIR' });
      return missing.reverse();
    }
    missing.push(at);
    const up = path.dirname(at);
    if (up === at) throw Object.assign(new Error(`No such drive: ${at}`), { code: 'ENOENT' });
    at = up;
  }
  throw Object.assign(new Error(`Too deep: ${dir}`), { code: 'ENAMETOOLONG' });
}

export async function makeDir(dir) {
  const missing = [];
  let at = path.resolve(String(dir));
  for (let i = 0; ; i++) {
    if (i > MAX_DEPTH) throw Object.assign(new Error(`Too deep: ${dir}`), { code: 'ENAMETOOLONG' });
    const st = await fs.promises.stat(at).catch((err) => {
      if (err.code !== 'ENOENT') throw err;
      return null;
    });
    if (st) {
      if (!st.isDirectory()) throw Object.assign(new Error(`Not a folder: ${at}`), { code: 'ENOTDIR' });
      break;
    }
    missing.push(at);
    const up = path.dirname(at);
    if (up === at) throw Object.assign(new Error(`No such drive: ${at}`), { code: 'ENOENT' });
    at = up;
  }
  for (const d of missing.reverse()) {
    try {
      await fs.promises.mkdir(d);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

export function makeDirSync(dir) {
  for (const d of plan(dir, fs.statSync)) {
    try {
      fs.mkdirSync(d);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}
