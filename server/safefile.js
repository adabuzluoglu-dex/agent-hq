import fs from 'node:fs';
import path from 'node:path';

// The HQ's own JSON files (tasks, settings) are read and written so that they
// are never lost: a write goes to a temporary file first, a copy of the last
// good version is kept next to it (<file>.prev), and a file that turns out to
// be damaged (a power cut in the middle of a write) is set aside and replaced
// by that copy, instead of the HQ starting empty and overwriting it.

// The file's data; null when there is none (first run). { restored } tells
// that the copy was used.
export function readJsonFile(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return { data: JSON.parse(fs.readFileSync(file, 'utf8')), restored: false };
  } catch (err) {
    const broken = `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      fs.renameSync(file, broken);
    } catch {
      // keep going: the copy below may still save the day
    }
    console.error(`\n⚠️  ${path.basename(file)} was damaged (${err.message}). It was kept as ${path.basename(broken)}.`);
    try {
      const data = JSON.parse(fs.readFileSync(`${file}.prev`, 'utf8'));
      fs.copyFileSync(`${file}.prev`, file);
      console.error(`   Agent HQ carried on from the copy saved at ${fs.statSync(`${file}.prev`).mtime.toLocaleString()}.`);
      return { data, restored: true };
    } catch {
      console.error('   There was no good copy, so Agent HQ starts fresh.');
      return null;
    }
  }
}

// keepCopyMs: how often the current version is first kept as <file>.prev.
export function writeJsonFile(file, body, { mode = 0o644, keepCopyMs = 0 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const prev = `${file}.prev`;
  if (fs.existsSync(file)) {
    let due = true;
    try {
      due = Date.now() - fs.statSync(prev).mtimeMs >= keepCopyMs;
    } catch {
      // no copy yet
    }
    if (due) {
      try {
        // only a version that reads back whole becomes the copy
        JSON.parse(fs.readFileSync(file, 'utf8'));
        fs.copyFileSync(file, prev);
      } catch {
        // the current file is damaged: keep the older copy
      }
    }
  }
  fs.writeFileSync(`${file}.tmp`, body, { mode });
  try {
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    // Windows can refuse the swap while antivirus scans the file; write directly instead.
    fs.writeFileSync(file, body, { mode });
    fs.rmSync(`${file}.tmp`, { force: true });
  }
}
