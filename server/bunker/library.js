// The bunker's database: the knowledge packs, their articles, and a
// full-text index over them, in one SQLite file on the bunker drive
// (bunker.db). SQLite comes with Node (node:sqlite); its FTS5 index finds
// articles by their words and ranks them (BM25), titles counting most.
//
//   packs  one row per knowledge pack: where its file is, how far its
//          download and its indexing got
//   docs   one row per article: its pack, address, title, where it is in the
//          pack's file (cluster, blob), and its first sentences (lead)
//   fts    the word index (contentless: the text itself stays in the pack's
//          file, only the index is in the database)

let sqlite = null;

// node:sqlite says once that it's experimental: that line isn't for the user.
export async function loadSqlite() {
  if (sqlite) return sqlite;
  const emit = process.emitWarning;
  process.emitWarning = function quiet(warning, ...rest) {
    if (/SQLite/i.test(String(warning?.message ?? warning))) return;
    return emit.call(process, warning, ...rest);
  };
  try {
    sqlite = await import('node:sqlite');
  } finally {
    process.emitWarning = emit;
  }
  return sqlite;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS packs (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  book TEXT, flavour TEXT, title TEXT, description TEXT, language TEXT, category TEXT,
  url TEXT, file TEXT, size INTEGER DEFAULT 0, have INTEGER DEFAULT 0, articles INTEGER DEFAULT 0,
  state TEXT DEFAULT 'queued', error TEXT DEFAULT '', detail TEXT DEFAULT '',
  verified INTEGER DEFAULT 0, phase TEXT DEFAULT '', cur_cluster INTEGER DEFAULT -1, cur_blob INTEGER DEFAULT -1,
  indexed INTEGER DEFAULT 0, total INTEGER DEFAULT 0, added_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY, pack INTEGER NOT NULL, path TEXT NOT NULL, title TEXT NOT NULL,
  cluster INTEGER NOT NULL, blob INTEGER NOT NULL, lead TEXT, len INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS docs_order ON docs(pack, cluster, blob);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(title, body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export async function openDb(file, { readOnly = false } = {}) {
  const { DatabaseSync } = await loadSqlite();
  const db = new DatabaseSync(file, { readOnly });
  db.exec('PRAGMA busy_timeout = 10000');
  if (!readOnly) {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec(SCHEMA);
    // (a database from before articles had their length)
    if (!db.prepare('PRAGMA table_info(docs)').all().some((c) => c.name === 'len')) db.exec('ALTER TABLE docs ADD COLUMN len INTEGER DEFAULT 0');
  }
  db.exec('PRAGMA cache_size = -65536');
  return db;
}

// The index drops the marks on letters (ç, ş, ö, ü, ğ: "goz" finds "göz"), but
// to it the Turkish dotless ı is a letter of its own, so "yanik" wouldn't find
// "yanık": the text in the index and the searches are both written with i.
export const foldText = (text) => String(text || '').replace(/[ıİ]/g, 'i');

// The words of a search, ready for FTS5 (each quoted, so nothing in them is syntax).
export function searchTerms(query) {
  const words = (foldText(query).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [])
    .filter((w) => w.length > 1 || /\d/.test(w))
    .slice(0, 12);
  return [...new Set(words)].map((w) => `"${w}"`);
}

// Articles for a search: every word first, then any of them when that finds too few.
// The word index's ranking (BM25) favours short pages a little too much (a
// page of links with the right title), so fuller articles get a small lift.
// [{ id, pack, packName, packTitle, path, title, lead, score }]
export function search(db, query, { limit = 8, packs = null } = {}) {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const only = Array.isArray(packs) && packs.length ? ` AND d.pack IN (${packs.map((n) => Number(n) || 0).join(',')})` : '';
  const stmt = (match, n) => db.prepare(`
    SELECT d.id, d.pack, p.name AS packName, p.title AS packTitle, d.path, d.title, d.lead, d.len, bm25(fts, 10.0, 1.0) AS score
    FROM fts JOIN docs d ON d.id = fts.rowid JOIN packs p ON p.id = d.pack
    WHERE fts MATCH ?${only} ORDER BY score LIMIT ?`).all(match, n);
  const wide = Math.max(limit * 4, 30);
  let rows = stmt(terms.join(' '), wide);
  if (rows.length < Math.ceil(limit / 2) && terms.length > 1) {
    const seen = new Set(rows.map((r) => r.id));
    for (const r of stmt(terms.join(' OR '), wide)) if (!seen.has(r.id)) rows.push(r);
  }
  return rows
    .map(({ len, ...r }) => ({ ...r, score: Math.round(-r.score * (1 + 0.12 * Math.log1p((len || 0) / 1500)) * 100) / 100 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function packRows(db) {
  return db.prepare('SELECT * FROM packs ORDER BY added_at, id').all();
}

export function packByName(db, name) {
  return db.prepare('SELECT * FROM packs WHERE name = ?').get(name) || null;
}

export function setPack(db, id, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  db.prepare(`UPDATE packs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => patch[k]), Date.now(), id);
}

// Takes a pack's articles out of the index and the database.
export function forgetPack(db, id) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM fts WHERE rowid IN (SELECT id FROM docs WHERE pack = ?)').run(id);
    db.prepare('DELETE FROM docs WHERE pack = ?').run(id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function stats(db) {
  // (the articles of the packs that are ready, and those indexed so far of one being indexed)
  const row = db.prepare("SELECT COUNT(*) AS packs, COALESCE(SUM(CASE WHEN state = 'ready' THEN 1 ELSE 0 END), 0) AS ready, COALESCE(SUM(CASE WHEN state = 'ready' THEN articles WHEN state = 'indexing' THEN indexed ELSE 0 END), 0) AS articles FROM packs").get();
  return { packs: row.packs, ready: row.ready, articles: row.articles };
}
