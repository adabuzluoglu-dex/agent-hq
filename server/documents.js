// The documents folder: folders of the user's own documents (PDFs, Word,
// Excel, PowerPoint, text…) that the agents may search and read, on this PC,
// without the internet. Their text goes into one SQLite file in the data
// folder (documents.db) with a word index (FTS5), cut into parts of about a
// page, so a search finds the right page and an agent reads only that.
//
//   files  one row per document: where it is, its size and date (to see
//          when it changes), its pages, and why it couldn't be read
//   parts  its text in parts (a PDF page, a slide, ~1800 characters)
//   fts    the word index over the parts (contentless: the text is in parts)
//
// The folders are scanned when Agent HQ starts, every 15 minutes and on
// demand; a scan reads only what is new or changed, and forgets what's gone.
// The documents are only read, never changed. The agents reach them only
// through search_documents and read_document (tools.js), by the index.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { foldText, loadSqlite, searchTerms } from './bunker/library.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Folder names: on Windows C:\Docs and c:\docs are the same folder.
const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const inside = (child, parent) => key(child).startsWith(key(parent) + path.sep);

// Folders that hold the system or programs, not anyone's documents.
function systemFolder(dir) {
  const k = key(dir);
  const under = (p) => k === key(p) || k.startsWith(key(p) + path.sep);
  if (process.platform === 'win32') {
    const env = process.env;
    return [env.SystemRoot || 'C:\\Windows', env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData', env.APPDATA, env.LOCALAPPDATA]
      .filter(Boolean).some(under);
  }
  // (not /srv: on a server, that's where data is kept)
  return ['/proc', '/sys', '/dev', '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/boot', '/run', '/var', '/opt', '/System', '/Library', '/Applications', '/private', '/cores'].some(under);
}

// What can be read, by extension.
export const DOC_KINDS = {
  pdf: 'pdf',
  docx: 'office', xlsx: 'office', pptx: 'office', odt: 'office', ods: 'office', odp: 'office',
  html: 'html', htm: 'html',
  txt: 'text', md: 'text', markdown: 'text', csv: 'text', tsv: 'text', json: 'text', log: 'text', xml: 'text', yaml: 'text', yml: 'text', ini: 'text', srt: 'text',
};
const MAX_BYTES = { pdf: 80 * 1024 * 1024, office: 40 * 1024 * 1024, html: 10 * 1024 * 1024, text: 10 * 1024 * 1024 };
const MAX_FILES = 20_000;
const MAX_DEPTH = 24;
const MAX_TEXT = 3_000_000; // characters kept of one document
const PART = 1800;
const READ_CHARS = 12_000; // what an agent reads at once
const EVERY = 15 * 60 * 1000;
const FILE_TIMEOUT = 90_000;
// folders that are never documents: hidden ones, programs' and the system's
const SKIP_DIR = /^(\.|\$|node_modules$|__pycache__$|AppData$|System Volume Information$|Windows$|Program Files|ProgramData$|venv$|\.venv$)/i;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, folder TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  size INTEGER DEFAULT 0, mtime INTEGER DEFAULT 0, pages INTEGER DEFAULT 0, chars INTEGER DEFAULT 0,
  note TEXT DEFAULT '', indexed_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS parts (id INTEGER PRIMARY KEY, file INTEGER NOT NULL, n INTEGER NOT NULL, page INTEGER DEFAULT 0, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS parts_file ON parts(file, n);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(name, body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
`;

// A document's text in parts: each PDF page or slide on its own, cut further
// at paragraph or sentence ends when it's long.
export function splitParts(text) {
  const parts = [];
  const pages = [];
  const re = /^\[(?:Page|Slide) (\d+)\]$/gm;
  let m;
  let last = null;
  while ((m = re.exec(text))) {
    if (last) pages.push({ page: last.page, text: text.slice(last.end, m.index) });
    last = { page: Number(m[1]), end: m.index + m[0].length };
  }
  if (last) pages.push({ page: last.page, text: text.slice(last.end) });
  else pages.push({ page: 0, text });
  for (const p of pages) {
    let rest = p.text.replace(/\n{3,}/g, '\n\n').trim();
    if (!rest || rest === '(no text on this page)') continue;
    while (rest.length > PART * 1.25) {
      let cut = rest.lastIndexOf('\n\n', PART);
      if (cut < PART * 0.5) cut = rest.lastIndexOf('\n', PART);
      if (cut < PART * 0.5) cut = rest.lastIndexOf('. ', PART) + 1;
      if (cut < PART * 0.5) cut = rest.lastIndexOf(' ', PART);
      if (cut < PART * 0.5) cut = PART;
      parts.push({ page: p.page, text: rest.slice(0, cut).trim() });
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push({ page: p.page, text: rest });
  }
  return parts;
}

// The text with the marks taken off its letters, one character for one,
// so a match in it is at the same place in the text (for the snippets).
function foldChars(text) {
  let out = '';
  for (const ch of text) {
    let base = ch === 'ı' || ch === 'İ' ? 'i' : ch.normalize('NFD')[0].toLowerCase();
    if (base.length !== ch.length) base = ch;
    out += base;
  }
  return out;
}

export function snippetOf(text, query, max = 260) {
  const words = (foldText(query).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []).map((w) => foldChars(w)).filter((w) => w.length > 1);
  const folded = foldChars(text);
  let at = -1;
  for (const w of words) {
    const i = folded.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  if (at < 0) return flat(text.slice(0, max)) + (text.length > max ? '…' : '');
  const from = Math.max(0, at - Math.round(max * 0.35));
  const to = Math.min(text.length, from + max);
  return `${from > 0 ? '…' : ''}${flat(text.slice(from, to))}${to < text.length ? '…' : ''}`;
}

// One worker thread reads the documents, one after another.
class Reader {
  constructor() {
    this.worker = null;
    this.waiting = new Map();
    this.n = 0;
  }

  start() {
    // (each worker's events concern only that worker: one given up on, and
    // ending a moment later, mustn't touch the next one's documents; and a
    // document that wants too much memory stops the reader, not the app)
    const w = new Worker(path.join(HERE, 'documents-worker.js'), { resourceLimits: { maxOldGenerationSizeMb: 768 } });
    this.worker = w;
    w.unref();
    w.on('message', (msg) => {
      const entry = this.waiting.get(msg.id);
      if (!entry || entry.w !== w) return;
      this.waiting.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    });
    const fail = (err) => {
      for (const [id, entry] of this.waiting) {
        if (entry.w !== w) continue;
        this.waiting.delete(id);
        clearTimeout(entry.timer);
        entry.resolve({ text: '', pages: 0, note: 'unreadable', error: String(err?.message || 'the reader stopped') });
      }
      if (this.worker === w) this.worker = null;
    };
    w.on('error', fail);
    w.on('exit', () => fail(new Error('the reader stopped')));
  }

  read(file, kind, name, timeout = FILE_TIMEOUT) {
    if (!this.worker) this.start();
    const id = ++this.n;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        // a document that takes too long: give up on it, and on the worker with it
        this.waiting.delete(id);
        resolve({ text: '', pages: 0, note: 'too-slow' });
        const w = this.worker;
        this.worker = null;
        w?.terminate().catch(() => {});
      }, timeout);
      this.waiting.set(id, { resolve, timer, w: this.worker });
      this.worker.postMessage({ id, file, kind, name });
    });
  }

  stop() {
    const w = this.worker;
    this.worker = null;
    return w?.terminate().catch(() => {});
  }
}

export class Documents extends EventEmitter {
  constructor({ config, dataDir }) {
    super();
    this.config = config;
    this.dataDir = path.resolve(dataDir);
    this.file = path.join(dataDir, 'documents.db');
    this.db = null;
    this.reader = new Reader();
    this.scanning = null;
    this.queued = null;
    this.progress = { done: 0, total: 0, current: '' };
    this.lastScan = 0;
    this.lastError = '';
    this.folderState = new Map(); // folder -> '' | why it can't be read
  }

  get folders() {
    return this.config.data.documents?.folders || [];
  }

  async open() {
    if (this.db) return this.db;
    const { DatabaseSync } = await loadSqlite();
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA busy_timeout = 10000');
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec(SCHEMA);
    return this.db;
  }

  // Scans when Agent HQ starts (after a moment) and every 15 minutes.
  start() {
    const later = setTimeout(() => this.scan().catch(() => {}), 8000);
    later.unref?.();
    this.timer = setInterval(() => this.scan().catch(() => {}), EVERY);
    this.timer.unref?.();
  }

  async stop() {
    clearInterval(this.timer);
    await this.reader.stop();
    try {
      this.db?.close();
    } catch {
      // already closed
    }
    this.db = null;
  }

  count() {
    if (!this.db) return 0;
    try {
      return this.db.prepare("SELECT COUNT(*) AS n FROM files WHERE note IN ('', 'partly-scanned')").get().n;
    } catch {
      return 0;
    }
  }

  // ---------- the folders ----------

  async addFolder(raw) {
    const given = (typeof raw === 'string' ? raw : '').trim().replace(/^"(.*)"$/, '$1');
    if (!given) throw new Error('docs.noFolder');
    // "~" and "~/Documents" mean the user's own home, as in a terminal
    const home = /^~(?=$|[\\/])/.test(given) ? os.homedir() + given.slice(1) : given;
    // (a whole path: ".." or a bare name would mean somewhere next to Agent HQ itself)
    if (!path.isAbsolute(home) || home.includes('\0')) throw new Error('docs.notAbsolute');
    const dir = path.resolve(home);
    if (systemFolder(dir) || key(dir) === key(this.dataDir) || inside(dir, this.dataDir)) throw new Error('docs.system');
    let st;
    try {
      st = await fs.promises.stat(dir);
    } catch {
      throw new Error('docs.notFound');
    }
    if (!st.isDirectory()) throw new Error('docs.notFolder');
    if (path.parse(dir).root === dir) throw new Error('docs.wholeDrive');
    const folders = this.folders;
    if (folders.some((f) => key(f) === key(dir))) return this.view();
    if (folders.some((f) => inside(dir, f))) throw new Error('docs.inside');
    if (folders.length >= 10) throw new Error('docs.tooMany');
    // (a folder that holds folders already added takes their place)
    const kept = folders.filter((f) => !inside(f, dir));
    this.config.update({ documents: { folders: [...kept, dir] } });
    this.emit('changed');
    this.scan().catch(() => {});
    return this.view();
  }

  async removeFolder(raw) {
    const dir = path.resolve(String(raw || ''));
    const removed = this.folders.filter((f) => key(f) === key(dir)).map((f) => path.resolve(f));
    this.config.update({ documents: { folders: this.folders.filter((f) => key(f) !== key(dir)) } });
    await this.open();
    const gone = removed.flatMap((f) => this.db.prepare('SELECT id FROM files WHERE folder = ?').all(f));
    this.forget(gone.map((r) => r.id));
    this.emit('changed');
    return this.view();
  }

  forget(ids) {
    if (!ids.length) return;
    const parts = this.db.prepare('SELECT id FROM parts WHERE file = ?');
    const delFts = this.db.prepare('DELETE FROM fts WHERE rowid = ?');
    const delParts = this.db.prepare('DELETE FROM parts WHERE file = ?');
    const delFile = this.db.prepare('DELETE FROM files WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      for (const id of ids) {
        for (const p of parts.all(id)) delFts.run(p.id);
        delParts.run(id);
        delFile.run(id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---------- scanning ----------

  // The documents in a folder, with their size and date.
  async walk(folder) {
    const out = [];
    const visit = async (dir, depth) => {
      if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (depth === 0) throw err;
        return;
      }
      for (const e of entries) {
        if (out.length >= MAX_FILES) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          // (Agent HQ's own data, when it's inside a folder of documents: not the user's documents)
          if (!SKIP_DIR.test(e.name) && key(full) !== key(this.dataDir)) await visit(full, depth + 1);
          continue;
        }
        if (!e.isFile() || e.name.startsWith('~$') || e.name.startsWith('.')) continue;
        const kind = DOC_KINDS[path.extname(e.name).slice(1).toLowerCase()];
        if (!kind) continue;
        try {
          const st = await fs.promises.stat(full);
          out.push({ path: full, folder, name: e.name, kind, size: st.size, mtime: Math.round(st.mtimeMs) });
        } catch {
          // gone, or not ours to read
        }
      }
    };
    await visit(folder, 0);
    return out;
  }

  // Reads what is new or changed in the folders, and forgets what's gone.
  // A scan asked for during a scan runs once that one ends (and the promise
  // it returns is for that next scan, so it sees what changed meanwhile).
  scan() {
    if (this.scanning) {
      this.queued ||= this.scanning.catch(() => {}).then(() => {
        this.queued = null;
        return this.scan();
      });
      return this.queued;
    }
    this.scanning = this.runScan().finally(() => {
      this.scanning = null;
      this.lastScan = Date.now();
      this.progress = { done: 0, total: 0, current: '' };
      this.emit('changed');
    });
    return this.scanning;
  }

  async runScan() {
    await this.open();
    this.lastError = '';
    const found = [];
    for (const folder of this.folders.map((f) => path.resolve(f))) {
      try {
        found.push(...(await this.walk(folder)));
        this.folderState.set(folder, '');
      } catch (err) {
        this.folderState.set(folder, err.code === 'ENOENT' ? 'docs.folderGone' : err.code === 'EACCES' || err.code === 'EPERM' ? 'docs.folderDenied' : 'docs.folderFailed');
      }
    }
    const known = new Map(this.db.prepare('SELECT id, path, folder, size, mtime FROM files').all().map((r) => [r.path, r]));
    // gone: documents deleted, and those of folders taken off the list (but
    // not those of a folder that can't be reached right now: a drive unplugged)
    const here = new Set(found.map((f) => f.path));
    const listed = new Set(this.folders.map((f) => path.resolve(f)));
    const unreachable = new Set([...this.folderState].filter(([, why]) => why).map(([f]) => f));
    const gone = [];
    for (const r of known.values()) {
      if (!listed.has(r.folder)) gone.push(r.id);
      else if (!unreachable.has(r.folder) && !here.has(r.path)) gone.push(r.id);
    }
    this.forget(gone);
    const todo = found.filter((f) => {
      const k = known.get(f.path);
      return !k || k.size !== f.size || k.mtime !== f.mtime;
    });
    this.progress = { done: 0, total: todo.length, current: '' };
    this.emit('changed');
    for (const f of todo) {
      if (!this.db) return;
      // (a folder taken off the list meanwhile: its documents aren't read)
      if (!this.folders.some((x) => key(x) === key(f.folder))) continue;
      this.progress.current = f.name;
      this.emit('progress');
      await this.index(f);
      this.progress.done++;
      this.emit('progress');
    }
  }

  async index(f) {
    let r;
    if (f.size > MAX_BYTES[f.kind]) r = { text: '', pages: 0, note: 'too-big' };
    else r = await this.reader.read(f.path, f.kind, f.name);
    if (!this.db) return;
    const text = String(r.text || '').slice(0, MAX_TEXT);
    const parts = r.note === 'scanned' || r.note === 'password' ? [] : splitParts(text);
    const note = r.note || (!parts.length ? 'empty' : '');
    const old = this.db.prepare('SELECT id FROM files WHERE path = ?').get(f.path);
    if (old) this.forget([old.id]);
    const name = foldText(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    this.db.exec('BEGIN');
    try {
      const { lastInsertRowid: id } = this.db.prepare('INSERT INTO files (path, folder, name, kind, size, mtime, pages, chars, note, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(f.path, f.folder, f.name, f.kind, f.size, f.mtime, r.pages || 0, text.length, note, Date.now());
      const addPart = this.db.prepare('INSERT INTO parts (file, n, page, text) VALUES (?, ?, ?, ?)');
      const addFts = this.db.prepare('INSERT INTO fts (rowid, name, body) VALUES (?, ?, ?)');
      parts.forEach((p, n) => {
        const { lastInsertRowid: pid } = addPart.run(id, n, p.page, p.text);
        addFts.run(pid, name, foldText(p.text));
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.lastError = err.message;
    }
    // (a pause between documents, so the PC stays quick)
    await new Promise((resolve) => setTimeout(resolve, 15));
  }

  // ---------- searching and reading ----------

  // The best parts for a search, one a document: [{ id, name, path, page, pages, snippet }].
  search(query, { limit = 8 } = {}) {
    if (!this.db) return [];
    const terms = searchTerms(query);
    if (!terms.length) return [];
    const stmt = this.db.prepare(`
      SELECT p.id AS part, p.file, p.page, p.text, f.name, f.path, f.pages, bm25(fts, 4.0, 1.0) AS score
      FROM fts JOIN parts p ON p.id = fts.rowid JOIN files f ON f.id = p.file
      WHERE fts MATCH ? ORDER BY score LIMIT ?`);
    let rows = stmt.all(terms.join(' '), limit * 6);
    if (rows.length < limit && terms.length > 1) {
      const seen = new Set(rows.map((r) => r.part));
      for (const r of stmt.all(terms.join(' OR '), limit * 6)) if (!seen.has(r.part)) rows.push(r);
    }
    const out = [];
    const files = new Set();
    for (const r of rows) {
      if (files.has(r.file)) continue;
      files.add(r.file);
      out.push({ id: r.file, name: r.name, path: r.path, page: r.page, pages: r.pages, snippet: snippetOf(r.text, query) });
      if (out.length >= limit) break;
    }
    return out;
  }

  // A document by its number, its name or its path.
  find(ref) {
    if (!this.db) return null;
    const s = String(ref ?? '').trim().replace(/^doc(ument)?\s*#?/i, '');
    if (/^\d+$/.test(s)) {
      const row = this.db.prepare('SELECT * FROM files WHERE id = ?').get(Number(s));
      if (row) return row;
    }
    return this.db.prepare('SELECT * FROM files WHERE path = ? OR name = ? ORDER BY id DESC LIMIT 1').get(s, s)
      || this.db.prepare('SELECT * FROM files WHERE name LIKE ? ORDER BY id DESC LIMIT 1').get(`%${s.replace(/[%_]/g, '')}%`)
      || null;
  }

  // Text to read: from a page (a PDF page or a slide) or, in documents without
  // pages, from a part, up to READ_CHARS; and where to go on from.
  readText(ref, page = 0) {
    const f = this.find(ref);
    if (!f) return null;
    const rows = this.db.prepare('SELECT n, page, text FROM parts WHERE file = ? ORDER BY n').all(f.id);
    const paged = rows.some((r) => r.page > 0);
    let start = 0;
    const want = Number(page) || 0;
    if (want > 0) {
      start = paged ? rows.findIndex((r) => r.page >= want) : Math.min(rows.length - 1, want - 1);
      if (start < 0) start = rows.length;
    }
    let text = '';
    let i = start;
    let lastPage = 0;
    for (; i < rows.length; i++) {
      const r = rows[i];
      const head = paged && r.page !== lastPage ? `${text ? '\n\n' : ''}[Page ${r.page}]\n` : text ? '\n\n' : '';
      if (text && text.length + head.length + r.text.length > READ_CHARS) break;
      text += head + r.text;
      lastPage = r.page;
    }
    const next = i < rows.length ? (paged ? rows[i].page : i + 1) : 0;
    return { file: f, text, paged, next, parts: rows.length, from: paged ? rows[start]?.page || want : start + 1 };
  }

  // ---------- for the agents (tools.js) ----------

  searchText(query) {
    const hits = this.search(query, { limit: 8 });
    if (!hits.length) return `Nothing in the user's documents matches "${query}". Try other words (a name, a number, a word that would be in the document).`;
    return `From the user's own documents on this PC (read one with read_document and its number; say which document and page a fact comes from):\n\n${hits
      .map((h, i) => `${i + 1}. [document ${h.id}] ${h.name}${h.page ? `, page ${h.page}${h.pages ? ` of ${h.pages}` : ''}` : ''}\n   ${h.path}\n   ${h.snippet}`)
      .join('\n\n')}`;
  }

  readForAgent(ref, page) {
    const r = this.readText(ref, page);
    if (!r) return `There is no document "${ref}" in the user's documents. Use search_documents to find it, and its number.`;
    const { file: f } = r;
    if (f.note === 'scanned') return `${f.name} is a scanned document (its pages are pictures), so there is no text to read.`;
    if (f.note === 'password') return `${f.name} needs a password to open, so its text can't be read.`;
    if (!r.text) return `${f.name} has no text${page ? ` from ${r.paged ? 'page' : 'part'} ${page} on` : ''}.`;
    const where = r.paged ? `page ${r.from}${f.pages ? ` of ${f.pages}` : ''}` : `part ${r.from} of ${r.parts}`;
    const more = r.next ? `\n\n[More of it: read_document with page ${r.next}]` : '';
    return `Document ${f.id}: ${f.name} (${f.path}), from ${where}\n\n${r.text}${more}`;
  }

  // ---------- for the screen ----------

  view() {
    const folders = this.folders.map((f) => {
      const dir = path.resolve(f);
      let files = 0;
      try {
        files = this.db ? this.db.prepare('SELECT COUNT(*) AS n FROM files WHERE folder = ?').get(dir).n : 0;
      } catch {
        // (no database yet)
      }
      return { path: f, files, problem: this.folderState.get(dir) || '' };
    });
    let totals = { files: 0, pages: 0, chars: 0 };
    let skipped = [];
    let kinds = {};
    if (this.db) {
      try {
        totals = this.db.prepare("SELECT COUNT(*) AS files, COALESCE(SUM(pages), 0) AS pages, COALESCE(SUM(chars), 0) AS chars FROM files WHERE note IN ('', 'partly-scanned')").get();
        skipped = this.db.prepare("SELECT id, name, path, note FROM files WHERE note NOT IN ('', 'partly-scanned') ORDER BY name LIMIT 50").all();
        for (const r of this.db.prepare("SELECT kind, COUNT(*) AS n FROM files WHERE note IN ('', 'partly-scanned') GROUP BY kind").all()) kinds[r.kind] = r.n;
      } catch {
        // (a database being built)
      }
    }
    return {
      folders,
      files: totals.files,
      pages: totals.pages,
      chars: totals.chars,
      kinds,
      skipped,
      scanning: Boolean(this.scanning),
      progress: { ...this.progress },
      lastScan: this.lastScan,
      error: this.lastError,
      suggest: this.suggestions(),
    };
  }

  // The usual places for documents on this PC, to add with one click.
  suggestions() {
    const home = os.homedir();
    const added = new Set(this.folders.map((f) => path.resolve(f)));
    const out = [];
    for (const rel of ['Documents', 'Belgeler', 'OneDrive/Documents', 'OneDrive/Belgeler', 'Desktop', 'Masaüstü', 'OneDrive/Desktop', 'Downloads', 'İndirilenler']) {
      const dir = path.join(home, ...rel.split('/'));
      if (added.has(dir) || out.some((o) => o.path === dir)) continue;
      try {
        if (fs.statSync(dir).isDirectory()) out.push({ path: dir, name: rel.split('/').pop() });
      } catch {
        // not on this PC
      }
    }
    return out.slice(0, 4);
  }
}
