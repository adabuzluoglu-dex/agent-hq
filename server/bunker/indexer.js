// Builds the bunker's index for one knowledge pack, in a process of its own
// (bunker/index.js starts it). Three steps, each one resumable:
//   verify  the downloaded file against the checksum stored in it
//   list    every article of the pack into the database (address, title,
//           where it is in the file)
//   text    the article text into the word index, in the order the file
//           stores it (each block of the file is unpacked once); the place it
//           got to is saved with every batch, so a restart goes on from there
// Messages to Agent HQ: { ev: 'progress', step, done, total } | { ev: 'done' } |
// { ev: 'error', error, detail }. It stops cleanly on { cmd: 'stop' }.

import os from 'node:os';
import { Zim, ZimError } from './zim.js';
import { foldText, openDb, setPack } from './library.js';
import { NOT_ARTICLE, articleText, leadFromHtml, leadOf } from './text.js';

const [dbFile, packIdArg] = process.argv.slice(2);
const packId = Number(packIdArg);
const send = (m) => {
  try {
    if (process.connected) process.send(m);
  } catch {
    // Agent HQ is gone
  }
};
let stopping = false;
process.on('message', (m) => {
  if (m?.cmd === 'stop') stopping = true;
});
process.on('disconnect', () => {
  stopping = true;
});

try {
  // the PC's other work comes first
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch {
  // not allowed: it runs at normal priority
}

const LIST_BATCH = 20_000;
const TEXT_BATCH = 1_500;
const BODY_MAX = 30_000; // characters of an article that go into the index

async function main() {
  const db = await openDb(dbFile);
  const pack = db.prepare('SELECT * FROM packs WHERE id = ?').get(packId);
  if (!pack) throw new ZimError('bunker.noPack');
  const zim = await Zim.open(pack.file);
  try {
    // 1. the file is whole
    if (!pack.verified) {
      setPack(db, packId, { state: 'verifying' });
      let last = 0;
      const ok = await zim.verify((f) => {
        if (Date.now() - last > 1000) {
          last = Date.now();
          send({ ev: 'progress', step: 'verify', done: Math.round(f * 1000), total: 1000 });
        }
      });
      if (!ok) throw new ZimError('bunker.corrupt');
      setPack(db, packId, { verified: 1 });
      if (stopping) return;
    }
    // 2. its articles
    const fresh = db.prepare('SELECT phase FROM packs WHERE id = ?').get(packId);
    if (fresh.phase !== 'text') {
      setPack(db, packId, { state: 'indexing', phase: 'list' });
      db.prepare('DELETE FROM fts WHERE rowid IN (SELECT id FROM docs WHERE pack = ?)').run(packId);
      db.prepare('DELETE FROM docs WHERE pack = ?').run(packId);
      const insert = db.prepare('INSERT INTO docs (pack, path, title, cluster, blob) VALUES (?, ?, ?, ?, ?)');
      let n = 0;
      let seen = 0;
      let pending = 0;
      db.exec('BEGIN');
      for await (const batch of zim.entries()) {
        for (const e of batch) {
          seen++;
          if (e.ns !== zim.contentNs || e.mime !== zim.html || e.cluster < 0 || NOT_ARTICLE.test(e.url)) continue;
          insert.run(packId, e.url, e.title.slice(0, 300), e.cluster, e.blob);
          n++;
          if (++pending >= LIST_BATCH) {
            db.exec('COMMIT');
            db.exec('BEGIN');
            pending = 0;
          }
        }
        send({ ev: 'progress', step: 'list', done: seen, total: zim.entryCount });
        if (stopping) {
          db.exec('ROLLBACK');
          return;
        }
      }
      db.exec('COMMIT');
      setPack(db, packId, { phase: 'text', total: n, indexed: 0, cur_cluster: -1, cur_blob: -1 });
    }
    // 3. their text, block by block
    setPack(db, packId, { state: 'indexing' });
    const next = db.prepare('SELECT id, cluster, blob, title FROM docs WHERE pack = ? AND (cluster > ? OR (cluster = ? AND blob > ?)) ORDER BY cluster, blob LIMIT ?');
    const toFts = db.prepare('INSERT INTO fts (rowid, title, body) VALUES (?, ?, ?)');
    const setLead = db.prepare('UPDATE docs SET lead = ?, len = ? WHERE id = ?');
    let { cur_cluster: cc, cur_blob: cb, indexed, total } = db.prepare('SELECT cur_cluster, cur_blob, indexed, total FROM packs WHERE id = ?').get(packId);
    for (;;) {
      if (stopping) return;
      const rows = next.all(packId, cc, cc, cb, TEXT_BATCH);
      if (!rows.length) break;
      db.exec('BEGIN');
      try {
        for (const r of rows) {
          let text = '';
          let lead = '';
          try {
            const html = (await zim.blob(r.cluster, r.blob)).toString('utf8');
            text = articleText(html).text;
            lead = leadFromHtml(html);
          } catch (err) {
            if (err.key === 'bunker.zimXz') throw err;
            // one broken article doesn't stop the pack
          }
          if (text.length >= 80) {
            toFts.run(r.id, foldText(r.title), foldText(text.slice(0, BODY_MAX)));
            setLead.run(lead || leadOf(text, r.title), text.length, r.id);
          } else setLead.run('', text.length, r.id);
          indexed++;
        }
        const last = rows[rows.length - 1];
        cc = last.cluster;
        cb = last.blob;
        setPack(db, packId, { cur_cluster: cc, cur_blob: cb, indexed });
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      send({ ev: 'progress', step: 'text', done: indexed, total });
    }
    // the index in one piece (faster searches). It needs room for a second
    // copy of the index while it works: without that room, the index is left
    // in pieces, which works too, a little slower.
    send({ ev: 'progress', step: 'optimize', done: 0, total: 1 });
    try {
      db.exec("INSERT INTO fts (fts) VALUES ('optimize')");
    } catch {
      // left as it is
    }
    const articles = db.prepare("SELECT COUNT(*) AS n FROM docs WHERE pack = ? AND lead <> ''").get(packId).n;
    setPack(db, packId, { state: 'ready', phase: 'done', articles, error: '', detail: '' });
    send({ ev: 'done', articles });
  } finally {
    await zim.close();
    db.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    // (a full drive says so: SQLite "database or disk is full", or ENOSPC)
    const full = err.code === 'ENOSPC' || err.errcode === 13 || /disk is full|ENOSPC/i.test(String(err.message));
    send({ ev: 'error', error: err.key || (full ? 'bunker.noSpace' : 'bunker.indexFailed'), detail: String(err.detail || err.message || err).slice(0, 300) });
    setTimeout(() => process.exit(1), 50);
  });
