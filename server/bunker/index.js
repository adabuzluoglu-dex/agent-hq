// Bunker mode: Agent HQ ready for the internet going away.
//
// The bunker is a folder on a drive the user picks (Agent HQ measures the
// drives and recommends the fastest). In it:
//   packs/       offline knowledge packs from the Kiwix library (Wikipedia
//                in English and Turkish, a medical encyclopedia, emergency
//                guides, repair guides…), downloaded with resume, so a
//                connection that drops or a restart doesn't lose anything
//   bunker.db    the library's database: every article, and a word index
//                over all of them (library.js), built by indexer.js
//   catalog.json the last list of packs, so it's known offline too
// When the internet is down (or Offline mode is on), the agents' web search
// and page reading use the library instead (tools.js), so the local model
// can still look things up. Our own AI reads from it as well.

import { EventEmitter } from 'node:events';
import { fork } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Zim } from './zim.js';
import { forgetPack, openDb, packByName, packRows, search, setPack, stats } from './library.js';
import { articleText } from './text.js';
import { isNetworkError } from './neterr.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INDEXER = path.join(HERE, 'indexer.js');
// (another address for tests)
const catalogUrl = () => process.env.HQ_KIWIX_CATALOG || 'https://opds.library.kiwix.org/catalog/v2/entries';
export const FOLDER = 'AgentHQ-Bunker';
export const MODES = ['auto', 'always', 'off'];
const GB = 1024 ** 3;
const RETRY_MINUTES = [0.5, 1, 2, 5, 10, 15];
const PAGE_CHARS = 15_000;

// The bunker kit: what's worth having when the internet is down. The newest
// file of each is looked up in the live Kiwix catalog (and kept for offline use).
//   pick: chosen at first (they fit together in about 70 GB)
export const KIT = [
  { name: 'ready.gov_en_all', flavour: '', group: 'survive', pick: true },
  { name: 'mdwiki_en_all', flavour: 'maxi', group: 'survive', pick: true },
  { name: 'libretexts.org_en_med', flavour: '', group: 'survive', pick: true },
  { name: 'appropedia_en_all', flavour: 'maxi', group: 'survive', pick: true },
  { name: 'ifixit_en_all', flavour: '', group: 'survive', pick: true },
  { name: 'nhs.uk_en_medicines', flavour: '', group: 'survive', pick: true },
  { name: 'wikipedia_tr_all', flavour: 'nopic', group: 'know', pick: true },
  { name: 'wikipedia_en_all', flavour: 'nopic', group: 'know', pick: true },
  { name: 'wikivoyage_en_all', flavour: 'nopic', group: 'know', pick: true },
  { name: 'wikibooks_en_all', flavour: 'nopic', group: 'know', pick: true },
  { name: 'wiktionary_en_all', flavour: 'nopic', group: 'more', pick: false },
  { name: 'gutenberg_en_all', flavour: '', group: 'more', pick: false },
];

// ---------- the Kiwix catalog (OPDS) ----------

const unxml = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function parseCatalog(xml) {
  const out = [];
  for (const e of String(xml).match(/<entry>[\s\S]*?<\/entry>/g) || []) {
    const tag = (t) => unxml(e.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] || '');
    const link = e.match(/<link[^>]+rel="http:\/\/opds-spec\.org\/acquisition\/open-access"[^>]*>/)?.[0] || '';
    const href = link.match(/href="([^"]+)"/)?.[1] || '';
    const size = Number(link.match(/length="(\d+)"/)?.[1] || 0);
    if (!href) continue;
    const url = unxml(href).replace(/\.meta4$/, '');
    out.push({
      book: tag('name'), flavour: tag('flavour'), title: tag('title'), description: tag('summary'), language: tag('language'),
      category: tag('category'), articles: Number(tag('articleCount')) || 0, updated: tag('updated'), size, url,
      name: path.basename(new URL(url).pathname).replace(/\.zim$/, ''),
    });
  }
  return out;
}

async function catalogQuery(params, signal) {
  const res = await fetch(`${catalogUrl()}?${new URLSearchParams({ count: '40', ...params })}`, { signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(30_000)]) });
  if (!res.ok) throw new Error(`catalog HTTP ${res.status}`);
  return parseCatalog(await res.text());
}

// ---------- drives ----------

const LINUX_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'ntfs', 'ntfs3', 'fuseblk', 'vfat', 'exfat', 'f2fs', 'zfs', 'jfs', 'reiserfs', 'hfsplus', 'apfs']);

async function space(dir) {
  try {
    const s = await fs.promises.statfs(dir);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

// The drives (or mounted disks) a bunker can go on, with their free space.
export async function listDrives() {
  const roots = [];
  if (process.platform === 'win32') {
    for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') roots.push(`${l}:\\`);
  } else {
    roots.push('/');
    try {
      const seen = new Set();
      for (const line of fs.readFileSync('/proc/mounts', 'utf8').split('\n')) {
        const [dev, mount, type] = line.split(' ');
        if (!mount || !LINUX_FS.has(type) || seen.has(dev)) continue;
        const m = mount.replace(/\\040/g, ' ');
        if (/^\/(proc|sys|dev|run|snap|boot|var\/lib\/docker)(\/|$)/.test(m)) continue;
        seen.add(dev);
        roots.push(m);
      }
    } catch {
      // not Linux: macOS volumes
      try {
        for (const v of fs.readdirSync('/Volumes')) roots.push(path.join('/Volumes', v));
      } catch {
        // none
      }
    }
  }
  const out = [];
  for (const root of [...new Set(roots)]) {
    const s = await space(root);
    if (s && s.total > 0) out.push({ path: root, ...s });
  }
  return out;
}

// How fast a drive is for the bunker. Two measurements with the data forced
// onto the disk (not the PC's memory): small writes each made safe at once
// (an HDD needs a few milliseconds per write for its head to move, an SSD
// well under one), and a large write. Returns { kind: 'nvme' | 'ssd' | 'hdd', syncMs, seqMBs }.
export async function measureDrive(dir) {
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `.agenthq-speed-${process.pid}.tmp`);
  const fh = await fs.promises.open(file, 'w+');
  try {
    const chunk = Buffer.alloc(4 * 1024 * 1024, 7);
    const total = 128 * 1024 * 1024;
    let t = process.hrtime.bigint();
    for (let at = 0; at < total; at += chunk.length) await fh.write(chunk, 0, chunk.length, at);
    await fh.sync();
    const seqMBs = Math.round((total / 1e6) / (Number(process.hrtime.bigint() - t) / 1e9));
    const small = Buffer.alloc(4096, 3);
    const times = [];
    for (let i = 0; i < 40; i++) {
      const at = Math.floor(Math.random() * (total / 4096 - 1)) * 4096;
      t = process.hrtime.bigint();
      await fh.write(small, 0, 4096, at);
      await fh.datasync();
      times.push(Number(process.hrtime.bigint() - t) / 1e6);
    }
    times.sort((a, b) => a - b);
    const syncMs = Math.round(times[Math.floor(times.length / 2)] * 100) / 100;
    const kind = syncMs >= 3 ? 'hdd' : seqMBs >= 1000 ? 'nvme' : 'ssd';
    return { kind, syncMs, seqMBs, at: Date.now() };
  } finally {
    await fh.close().catch(() => {});
    await fs.promises.rm(file, { force: true }).catch(() => {});
  }
}

// ---------- is the internet there? ----------

export { isNetworkError };

function reachable(host, port = 443, ms = 4000) {
  return new Promise((resolve) => {
    dns.lookup(host, (err, address) => {
      if (err) return resolve(false);
      const s = net.connect({ host: address, port, timeout: ms });
      const done = (ok) => {
        s.destroy();
        resolve(ok);
      };
      s.once('connect', () => done(true));
      s.once('timeout', () => done(false));
      s.once('error', () => done(false));
    });
  });
}

// ---------- the bunker ----------

export class Bunker extends EventEmitter {
  constructor({ config, dataDir }) {
    super();
    this.config = config;
    this.dataDir = dataDir;
    this.db = null;
    this.dbDir = '';
    this.zims = new Map(); // pack name -> open Zim (the latest few)
    this.dl = null; // the download running: { name, abort, speed, ... }
    this.indexer = null; // { name, child, step, done, total }
    this.retryAt = {}; // pack name -> when a download is tried again
    this.catalogCache = null;
    this.net = { online: null, at: 0, downSince: 0 };
    this.timer = null;
  }

  get settings() {
    return { dir: '', spareDir: '', mode: 'auto', measured: {}, ...(this.config.data.bunker || {}) };
  }

  // ---------- its folder and database ----------

  async open() {
    const dir = this.settings.dir;
    if (!dir) return this.closeDb();
    if (this.db && this.dbDir === dir) return this.db;
    this.closeDb();
    try {
      await fs.promises.mkdir(path.join(dir, 'packs'), { recursive: true });
      this.db = await openDb(path.join(dir, 'bunker.db'));
      this.dbDir = dir;
      this.missing = false;
      // a download or an index that was going when Agent HQ stopped goes on
      for (const p of packRows(this.db)) if (['downloading', 'verifying', 'indexing'].includes(p.state)) setPack(this.db, p.id, { state: p.state === 'downloading' ? 'queued' : 'downloaded' });
    } catch (err) {
      this.db = null;
      this.missing = true; // the drive isn't there (unplugged?) or can't be written
      // (or this Node.js has no SQLite: it came unflagged in Node.js 22.13)
      this.missingWhy = err.code === 'ERR_UNKNOWN_BUILTIN_MODULE' || /node:sqlite/.test(err.message) ? 'bunker.needNode' : err.message;
    }
    return this.db;
  }

  closeDb() {
    this.stopIndexer();
    this.dl?.abort.abort();
    for (const z of this.zims.values()) z.close();
    this.zims.clear();
    try {
      this.db?.close();
    } catch {
      // already closed
    }
    this.db = null;
    this.dbDir = '';
    return null;
  }

  async start() {
    await this.open();
    this.timer = setInterval(() => this.tick().catch((err) => console.warn(`Bunker: ${err.message}`)), 5000);
    this.timer.unref?.();
    this.tick().catch(() => {});
  }

  stop() {
    clearInterval(this.timer);
    this.closeDb();
  }

  // The bunker's settings changed (folder, spare folder, mode).
  async update(patch) {
    const s = this.settings;
    const next = { ...s };
    for (const key of ['dir', 'spareDir']) {
      if (typeof patch[key] !== 'string') continue;
      const v = patch[key].trim().replace(/^"(.*)"$/, '$1');
      if (v && !path.isAbsolute(v)) throw new Error('bunker.badDir');
      if (v) {
        // a drive's root gets a folder of its own
        const target = /^[A-Za-z]:\\?$/.test(v) || v === '/' || path.dirname(v) === v ? path.join(v, FOLDER) : v;
        try {
          await fs.promises.mkdir(target, { recursive: true });
          const probe = path.join(target, `.agenthq-write-${process.pid}`);
          await fs.promises.writeFile(probe, 'ok');
          await fs.promises.rm(probe, { force: true });
        } catch {
          throw new Error('bunker.cantWrite');
        }
        next[key] = target;
      } else next[key] = '';
    }
    if (MODES.includes(patch.mode)) next.mode = patch.mode;
    this.config.update({ bunker: next });
    if (next.dir !== s.dir) await this.open();
    this.changed();
    return this.view();
  }

  changed() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.emit('bunker', {}), 300);
    this.changeTimer.unref?.();
  }

  // Is there a library to use now? (a pack indexed, its drive there)
  // Something the user has to see to: the drive isn't there, or a pack failed.
  get trouble() {
    if (!this.settings.dir) return false;
    if (!this.db) return true;
    try {
      return this.db.prepare("SELECT 1 FROM packs WHERE state = 'error' LIMIT 1").get() !== undefined;
    } catch {
      return false;
    }
  }

  get ready() {
    if (!this.db) return false;
    try {
      return this.db.prepare("SELECT 1 FROM packs WHERE state = 'ready' LIMIT 1").get() !== undefined;
    } catch {
      return false;
    }
  }

  // ---------- drives ----------

  async drives() {
    const list = await listDrives();
    const measured = this.settings.measured || {};
    const s = this.settings;
    const on = (dir) => dir && list.filter((d) => dir.toLowerCase().startsWith(d.path.toLowerCase())).sort((a, b) => b.path.length - a.path.length)[0]?.path;
    const app = on(path.resolve(this.dataDir));
    return list.map((d) => ({ ...d, measured: measured[d.path] || null, app: d.path === app, bunker: d.path === on(s.dir), spare: d.path === on(s.spareDir) }));
  }

  async measure(drive) {
    const list = await listDrives();
    const d = list.find((x) => x.path === drive);
    if (!d) throw new Error('bunker.noDrive');
    // (the drive Agent HQ is on: its data folder; another drive: the bunker's folder on it)
    const app = path.resolve(this.dataDir);
    const dir = app.toLowerCase().startsWith(d.path.toLowerCase()) && (await listDrives()).filter((x) => app.toLowerCase().startsWith(x.path.toLowerCase())).sort((a, b) => b.path.length - a.path.length)[0]?.path === d.path ? this.dataDir : path.join(d.path, FOLDER);
    if (d.free < 300 * 1024 * 1024) throw new Error('bunker.noSpace');
    const result = await measureDrive(dir);
    this.config.update({ bunker: { ...this.settings, measured: { ...this.settings.measured, [d.path]: result } } });
    this.changed();
    return result;
  }

  // ---------- the catalog ----------

  catalogFile() {
    return this.settings.dir ? path.join(this.settings.dir, 'catalog.json') : path.join(this.dataDir, 'bunker-catalog.json');
  }

  // The kit, resolved against the live catalog (the saved one when offline).
  async kit({ fresh = false } = {}) {
    if (!fresh && this.catalogCache && Date.now() - this.catalogCache.at < 6 * 3600_000) return this.catalogCache;
    let items = null;
    let offline = false;
    try {
      const found = await Promise.all(KIT.map((k) => catalogQuery({ name: k.name }).then((rows) => {
        const pick = rows.filter((r) => r.book === k.name && (r.flavour || '') === k.flavour).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0];
        return pick ? { ...pick, group: k.group, pick: k.pick } : null;
      })));
      items = found.filter(Boolean);
      if (!items.length) throw new Error('empty catalog');
      fs.promises.writeFile(this.catalogFile(), JSON.stringify({ at: Date.now(), items })).catch(() => {});
      this.noteOnline(true);
    } catch (err) {
      if (isNetworkError(err)) this.noteOnline(false);
      try {
        items = JSON.parse(await fs.promises.readFile(this.catalogFile(), 'utf8')).items;
        offline = true;
      } catch {
        throw new Error('bunker.noCatalog');
      }
    }
    this.catalogCache = { at: Date.now(), items, offline };
    return this.catalogCache;
  }

  // More packs from the catalog, by words.
  async findPacks(q) {
    try {
      this.found = (await catalogQuery({ q: String(q).slice(0, 100) })).slice(0, 30);
    } catch (err) {
      if (isNetworkError(err)) {
        this.noteOnline(false);
        throw new Error('bunker.noInternet');
      }
      throw err;
    }
    return this.found;
  }

  // Adds packs by their names: only ones this Agent HQ found in the catalog itself.
  async addByName(names) {
    const known = [...(this.catalogCache?.items || []), ...(this.found || [])];
    const items = [...new Set((Array.isArray(names) ? names : []).map(String))].map((n) => known.find((k) => k.name === n)).filter(Boolean);
    if (!items.length) throw new Error('bunker.unknownPack');
    return this.add(items);
  }

  // ---------- downloads ----------

  placeFor(size, name) {
    const s = this.settings;
    const need = size * 1.4 + GB; // the file, its index, and room to spare
    const dirs = [s.dir, s.spareDir].filter(Boolean);
    return Promise.all(dirs.map(async (d) => ({ d, sp: await space(d) }))).then((all) => {
      const fit = all.find((x) => x.sp && x.sp.free >= need);
      return fit ? path.join(fit.d, 'packs', `${name}.zim`) : null;
    });
  }

  // Adds packs to download (items from the catalog: { name, url, size, title, … }).
  async add(items) {
    const db = await this.open();
    if (!db) throw new Error(this.settings.dir ? 'bunker.missing' : 'bunker.noDir');
    const added = [];
    for (const it of items) {
      if (!it?.url || !/^https?:\/\//.test(it.url) || !/^[\w.-]+$/.test(it.name || '')) continue;
      const known = packByName(db, it.name);
      if (known) {
        if (['error', 'paused'].includes(known.state)) setPack(db, known.id, { state: known.have >= known.size && known.size ? 'downloaded' : 'queued', error: '', detail: '' });
        continue;
      }
      const file = await this.placeFor(Number(it.size) || 0, it.name);
      if (!file) throw Object.assign(new Error('bunker.noSpace'), { detail: `${(it.size / GB).toFixed(1)} GB` });
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      db.prepare('INSERT INTO packs (name, book, flavour, title, description, language, category, url, file, size, articles, state, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(it.name, it.book || '', it.flavour || '', String(it.title || it.name).slice(0, 200), String(it.description || '').slice(0, 500), it.language || '', it.category || '', it.url, file, Number(it.size) || 0, Number(it.articles) || 0, 'queued', Date.now(), Date.now());
      added.push(it.name);
    }
    this.changed();
    this.tick().catch(() => {});
    return added;
  }

  async pause(name) {
    const p = this.db && packByName(this.db, name);
    if (!p) throw new Error('bunker.noPack');
    if (this.dl?.name === name) this.dl.abort.abort();
    if (this.indexer?.name === name) this.stopIndexer();
    setPack(this.db, p.id, { state: 'paused' });
    this.changed();
  }

  async resume(name) {
    const p = this.db && packByName(this.db, name);
    if (!p) throw new Error('bunker.noPack');
    // (all of it in the .part file but not yet renamed: the download finishes it)
    const done = p.size && p.have >= p.size && fs.existsSync(p.file);
    setPack(this.db, p.id, { state: p.phase === 'done' ? 'ready' : done ? 'downloaded' : 'queued', error: '', detail: '' });
    delete this.retryAt[name];
    this.changed();
    this.tick().catch(() => {});
  }

  // Removes a pack: its file, its articles and their index.
  async remove(name) {
    const p = this.db && packByName(this.db, name);
    if (!p) throw new Error('bunker.noPack');
    // (Windows doesn't delete a file that is still open: the download, the
    // indexer and the reader let go of it first)
    const dl = this.dl?.name === name ? this.dl : null;
    dl?.abort.abort();
    const indexing = this.indexer?.name === name ? this.stopIndexer() : null;
    const z = this.zims.get(name);
    this.zims.delete(name);
    await Promise.all([dl?.finished, indexing, z?.close()]);
    forgetPack(this.db, p.id);
    this.db.prepare('DELETE FROM packs WHERE id = ?').run(p.id);
    for (const f of [p.file, `${p.file}.part`]) await fs.promises.rm(f, { force: true }).catch(() => {});
    this.changed();
  }

  // One download at a time, with resume: what's there already is kept, and
  // the server is asked for the rest. A dropped connection waits and goes on.
  async download(p) {
    const abort = new AbortController();
    const part = `${p.file}.part`;
    let have = 0;
    try {
      have = (await fs.promises.stat(part)).size;
    } catch {
      // a new download
    }
    let finish;
    const finished = new Promise((r) => (finish = r));
    this.dl = { name: p.name, abort, have, size: p.size, speed: 0, startedAt: Date.now(), finished };
    setPack(this.db, p.id, { state: 'downloading', error: '', detail: '' });
    this.changed();
    let out = null;
    try {
      const sp = await space(path.dirname(p.file));
      if (sp && p.size && sp.free < (p.size - have) * 1.05 + 256 * 1024 * 1024) throw Object.assign(new Error('bunker.noSpace'), { detail: `${((p.size - have) / GB).toFixed(1)} GB` });
      const res = await fetch(p.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: abort.signal, redirect: 'follow' });
      if (res.status === 416 && p.size && have >= p.size) {
        // all of it was there already
      } else {
        if (!res.ok) throw Object.assign(new Error('bunker.downloadFailed'), { detail: `HTTP ${res.status}` });
        if (have && res.status !== 206) have = 0; // the server sent it all again: start over
        const total = res.status === 206 ? have + Number(res.headers.get('content-length') || 0) : Number(res.headers.get('content-length') || 0);
        if (total && (!p.size || Math.abs(total - p.size) > 0)) setPack(this.db, p.id, { size: total });
        out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
        let lastSave = Date.now();
        let window = { at: Date.now(), bytes: have };
        for await (const chunk of res.body) {
          if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
          have += chunk.length;
          const now = Date.now();
          if (now - window.at >= 2000) {
            const speed = ((have - window.bytes) / (now - window.at)) * 1000;
            this.dl.speed = this.dl.speed ? this.dl.speed * 0.6 + speed * 0.4 : speed;
            window = { at: now, bytes: have };
            this.dl.have = have;
            this.changed();
          }
          if (now - lastSave > 10_000) {
            lastSave = now;
            setPack(this.db, p.id, { have });
          }
        }
        await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
        out = null;
      }
      const size = (await fs.promises.stat(part)).size;
      const want = this.db.prepare('SELECT size FROM packs WHERE id = ?').get(p.id).size;
      if (want && size < want) throw Object.assign(new Error('bunker.downloadCut'), { network: true });
      await fs.promises.rename(part, p.file);
      setPack(this.db, p.id, { have: size, size, state: 'downloaded' });
      delete this.retryAt[p.name];
      this.noteOnline(true);
    } catch (err) {
      if (out) await new Promise((r) => out.end(r));
      const stat = await fs.promises.stat(part).catch(() => null);
      const patch = { have: stat?.size || have };
      if (abort.signal.aborted && this.db) {
        // paused or removed (or the bunker moved): nothing to report
      } else if (err.network || isNetworkError(err)) {
        // the connection is gone: it waits and goes on from where it was
        const tries = (this.retryAt[p.name]?.tries || 0) + 1;
        this.retryAt[p.name] = { tries, at: Date.now() + RETRY_MINUTES[Math.min(tries, RETRY_MINUTES.length) - 1] * 60_000 };
        this.noteOnline(false);
        Object.assign(patch, { state: 'waiting', error: 'bunker.waitingNet', detail: '' });
      } else Object.assign(patch, { state: 'error', error: /^bunker\./.test(err.message) ? err.message : 'bunker.downloadFailed', detail: String(err.detail || err.message).slice(0, 200) });
      if (this.db) setPack(this.db, p.id, patch);
    } finally {
      if (this.dl?.abort === abort) this.dl = null;
      finish();
      this.changed();
    }
  }

  // ---------- the index ----------

  startIndexer(p) {
    const child = fork(INDEXER, [path.join(this.dbDir, 'bunker.db'), String(p.id)], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const job = { name: p.name, id: p.id, child, step: 'verify', done: 0, total: 0, startedAt: Date.now() };
    this.indexer = job;
    let said = '';
    child.stderr?.on('data', (d) => {
      said = `${said}${d}`.slice(-1500);
    });
    child.on('message', (m) => {
      if (m.ev === 'progress') Object.assign(job, { step: m.step, done: m.done, total: m.total });
      if (m.ev === 'error' && this.db) setPack(this.db, p.id, { state: 'error', error: m.error, detail: m.detail || '' });
      if (m.ev === 'done') {
        // an older edition of the same book goes once the new one is ready
        // (it would only take up room and answer searches twice)
        const older = this.db?.prepare("SELECT name FROM packs WHERE book = ? AND book <> '' AND flavour = ? AND id <> ? AND added_at <= ?").all(p.book, p.flavour || '', p.id, p.added_at || Date.now()) || [];
        for (const o of older) this.remove(o.name).catch((err) => console.warn(`Bunker: ${err.message}`));
        this.emit('ready', { name: p.name, articles: m.articles });
      }
      this.changed();
    });
    child.on('exit', (code) => {
      if (this.indexer === job) this.indexer = null;
      if (code && !job.stopping && this.db) {
        const row = this.db.prepare('SELECT state FROM packs WHERE id = ?').get(p.id);
        if (row && row.state !== 'error') setPack(this.db, p.id, { state: 'error', error: 'bunker.indexFailed', detail: said.trim().split('\n').pop()?.slice(0, 200) || `exit ${code}` });
      }
      this.changed();
    });
  }

  // Stops the indexer; the promise is kept when it has gone (15 s at most).
  stopIndexer() {
    const job = this.indexer;
    if (!job) return Promise.resolve();
    job.stopping = true;
    const gone = new Promise((resolve) => (job.child.exitCode !== null || job.child.signalCode ? resolve() : job.child.once('exit', resolve)));
    try {
      job.child.send({ cmd: 'stop' });
    } catch {
      // gone already
    }
    const kill = setTimeout(() => job.child.kill(), 15_000);
    kill.unref?.();
    gone.then(() => clearTimeout(kill));
    this.indexer = null;
    return gone;
  }

  // Every 5 seconds: the next download, the next index (and, while the
  // internet is gone, a look once a minute whether it's back).
  async tick() {
    if (this.net.online === false) this.online().catch(() => {});
    if (!this.settings.dir) return;
    const db = this.db || (await this.open());
    if (!db) return this.changed();
    const rows = packRows(db);
    if (!this.dl) {
      const next = rows.find((p) => p.state === 'queued' || (p.state === 'waiting' && Date.now() >= (this.retryAt[p.name]?.at || 0)));
      if (next) this.download(next).catch((err) => console.warn(`Bunker download: ${err.message}`));
    }
    if (!this.indexer) {
      const next = rows.find((p) => p.state === 'downloaded' || (p.state === 'indexing' && p.phase !== 'done') || p.state === 'verifying');
      if (next) this.startIndexer(next);
    }
  }

  // ---------- the internet ----------

  noteOnline(ok) {
    const was = this.net.online;
    this.net.online = ok;
    this.net.at = Date.now();
    if (!ok && was !== false) this.net.downSince = Date.now();
    if (ok) this.net.downSince = 0;
    if (was !== ok) this.changed();
  }

  // Is the internet there? (looked at once a minute at most)
  async online() {
    if (Date.now() - this.net.at < 60_000 && this.net.online !== null) return this.net.online;
    const ok = (await reachable('opds.library.kiwix.org')) || (await reachable('one.one.one.one'));
    this.noteOnline(ok);
    return ok;
  }

  // The internet failed recently: the agents go straight to the library for a while.
  get downNow() {
    return this.net.online === false && Date.now() - this.net.at < 120_000;
  }

  // ---------- reading the library ----------

  async zimOf(p) {
    let z = this.zims.get(p.name);
    if (!z) {
      z = await Zim.open(p.file);
      this.zims.set(p.name, z);
      if (this.zims.size > 6) {
        const [k, old] = this.zims.entries().next().value;
        this.zims.delete(k);
        old.close();
      }
    }
    return z;
  }

  search(query, opts = {}) {
    if (!this.db) return [];
    return search(this.db, query, opts);
  }

  // Search results as the agents' web search gives them.
  searchText(query, { limit = 8 } = {}) {
    const rows = this.search(query, { limit });
    if (!rows.length) return `Nothing about "${query}" in the offline library on this PC. Try other words (the library is ${this.packTitles().join(', ')}).`;
    return rows.map((r, i) => `${i + 1}. ${r.title} (${r.packTitle})\n   bunker://${r.packName}/${r.path}\n   ${r.lead || ''}`).join('\n\n');
  }

  packTitles() {
    if (!this.db) return [];
    return this.db.prepare("SELECT title, language FROM packs WHERE state = 'ready' ORDER BY id").all().map((p) => `${p.title}${p.language ? ` (${p.language})` : ''}`);
  }

  // A library address for a web address, when the library has that page
  // (Wikipedia and the other sites its packs come from).
  mapUrl(url) {
    if (!this.db) return null;
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    const wiki = u.hostname.match(/^([a-z-]+)\.(m\.)?(wikipedia|wikivoyage|wikibooks|wiktionary)\.org$/);
    if (wiki && u.pathname.startsWith('/wiki/')) {
      const book = `${wiki[3]}_${wiki[1]}_all`;
      const p = this.db.prepare("SELECT name FROM packs WHERE book = ? AND state = 'ready' ORDER BY id DESC").get(book);
      if (p) return `bunker://${p.name}/${decodeURIComponent(u.pathname.slice(6)).replace(/ /g, '_')}`;
    }
    // a site copied whole (its pages are at host/path)
    const p = this.db.prepare("SELECT name FROM packs WHERE state = 'ready' AND book NOT LIKE 'wiki%' ORDER BY id").all();
    for (const row of p) {
      const doc = this.db.prepare('SELECT 1 FROM docs d JOIN packs k ON k.id = d.pack WHERE k.name = ? AND d.path = ? LIMIT 1').get(row.name, `${u.host}${u.pathname}`);
      if (doc) return `bunker://${row.name}/${u.host}${u.pathname}`;
    }
    return null;
  }

  // An article of the library as text: { title, text, pack, ref } or null.
  async read(ref) {
    const m = String(ref).match(/^bunker:\/\/([^/]+)\/(.+)$/);
    if (!m || !this.db) return null;
    const p = packByName(this.db, m[1]);
    // (a pack being indexed is checked and whole already: what search finds of it can be read)
    if (!p || !['ready', 'indexing'].includes(p.state)) return null;
    const z = await this.zimOf(p);
    let e = await z.find(z.contentNs, m[2]);
    if (!e) {
      // addresses with spaces or encoded letters
      const alt = decodeURIComponent(m[2]).replace(/ /g, '_');
      if (alt !== m[2]) e = await z.find(z.contentNs, alt);
    }
    const c = e && (await z.content(e));
    if (!c || !/html|text/.test(c.mime)) return null;
    const text = /html/.test(c.mime) ? articleText(c.data.toString('utf8')).text : c.data.toString('utf8');
    return { title: c.entry.title, text, pack: p.title, ref: `bunker://${p.name}/${c.entry.url}` };
  }

  // A page of the library as the agents' page reader gives it.
  async readText(ref) {
    const a = await this.read(ref);
    if (!a) return `Not in the offline library: ${ref}. Use web_search to search the library.`;
    const clipped = a.text.length > PAGE_CHARS ? `${a.text.slice(0, PAGE_CHARS)}\n…[truncated]` : a.text;
    return `URL: ${a.ref}\nTitle: ${a.title} (offline library: ${a.pack})\n\n${clipped}`;
  }

  // A few random articles' text (our own AI reads the library this way).
  async sample(n = 20) {
    if (!this.db || !this.ready) return [];
    const max = this.db.prepare('SELECT MAX(id) AS m FROM docs').get().m || 0;
    const pick = this.db.prepare("SELECT d.id, d.path, p.name FROM docs d JOIN packs p ON p.id = d.pack WHERE d.id >= ? AND p.state = 'ready' AND d.lead <> '' ORDER BY d.id LIMIT 1");
    const out = [];
    for (let i = 0; i < n * 2 && out.length < n; i++) {
      const row = pick.get(1 + Math.floor(Math.random() * max));
      if (!row) continue;
      const a = await this.read(`bunker://${row.name}/${row.path}`).catch(() => null);
      if (a && a.text.length > 400) out.push({ key: `lib:${row.name}:${row.id}`, title: a.title, text: a.text.slice(0, 20_000) });
    }
    return out;
  }

  // ---------- what the screens show ----------

  async view() {
    const s = this.settings;
    const packs = this.db ? packRows(this.db) : [];
    const bunkerSpace = s.dir ? await space(s.dir) : null;
    const spareSpace = s.spareDir ? await space(s.spareDir) : null;
    return {
      dir: s.dir, spareDir: s.spareDir, mode: s.mode, missing: Boolean(s.dir && !this.db), missingWhy: this.missingWhy || '',
      space: bunkerSpace, spareSpace, measured: s.measured || {},
      online: this.net.online, onlineAt: this.net.at, downSince: this.net.downSince,
      offlineMode: Boolean(this.config.data.offline),
      ready: this.ready,
      library: this.db ? stats(this.db) : { packs: 0, ready: 0, articles: 0 },
      dbBytes: s.dir ? await fs.promises.stat(path.join(s.dir, 'bunker.db')).then((st) => st.size).catch(() => 0) : 0,
      packs: packs.map((p) => ({
        name: p.name, book: p.book, flavour: p.flavour, title: p.title, language: p.language, size: p.size, have: this.dl?.name === p.name ? this.dl.have : p.have,
        state: p.state, error: p.error, detail: p.detail, articles: p.articles, indexed: p.indexed, total: p.total, file: p.file,
        spare: Boolean(s.spareDir && p.file?.startsWith(s.spareDir)),
        speed: this.dl?.name === p.name ? Math.round(this.dl.speed) : 0,
        retryAt: this.retryAt[p.name]?.at || 0,
        step: this.indexer?.name === p.name ? { step: this.indexer.step, done: this.indexer.done, total: this.indexer.total } : null,
      })),
    };
  }
}
