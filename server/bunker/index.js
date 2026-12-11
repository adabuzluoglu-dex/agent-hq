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

import { EventEmitter, once } from 'node:events';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fork } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Zim } from './zim.js';
import { forgetPack, loadSqlite, openDb, packByName, packRows, search, setPack, stats } from './library.js';
import { articleText } from './text.js';
import { isNetworkError } from './neterr.js';
import { makeDir } from '../safedir.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INDEXER = path.join(HERE, 'indexer.js');
// (another address for tests)
const catalogUrl = () => process.env.HQ_KIWIX_CATALOG || 'https://opds.library.kiwix.org/catalog/v2/entries';
export const FOLDER = 'AgentHQ-Bunker';
export const COPY_FOLDER = 'library-copy'; // the copy of the library, in the spare folder
export const MODES = ['auto', 'always', 'off'];
const INDEX_SHARE = 0.35; // a pack's word index and article list: about a third of its size
const GB = 1024 ** 3;
const sizeText = (bytes) => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1048576))} MB`);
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
  await makeDir(dir);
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
    // (a hard disk: a small safe write waits for the disk to turn, and it
    // writes 100-250 MB/s; on Windows an SSD's safe write can take a few ms too)
    const kind = syncMs >= 6 || (syncMs >= 2.5 && seqMBs < 300) ? 'hdd' : seqMBs >= 1000 ? 'nvme' : 'ssd';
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
    this.unsaved = {}; // pack id -> a change the database couldn't take yet (a full drive)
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
      // (the folder is made when it's chosen: when it's gone, its drive isn't
      // there, and a new empty library mustn't be made in its place)
      await fs.promises.access(dir);
      await makeDir(path.join(dir, 'packs'));
      this.db = await openDb(path.join(dir, 'bunker.db'));
      this.dbDir = dir;
      this.missing = false;
      // a download or an index that was going when Agent HQ stopped goes on
      for (const p of packRows(this.db)) if (['downloading', 'verifying', 'indexing'].includes(p.state)) setPack(this.db, p.id, { state: p.state === 'downloading' ? 'queued' : 'downloaded' });
      this.findMovedPacks();
    } catch (err) {
      this.db = null;
      if (!this.missing) this.changed();
      this.missing = true; // the drive isn't there (unplugged?) or can't be written
      // (or this Node.js has no SQLite: it came unflagged in Node.js 22.13)
      this.missingWhy = err.code === 'ERR_UNKNOWN_BUILTIN_MODULE' || /node:sqlite/.test(err.message) ? 'bunker.needNode' : err.code === 'ENOENT' ? 'bunker.missing' : err.message;
    }
    return this.db;
  }

  // The library's drive went away while it was open (unplugged, or the folder
  // was moved): it lets go of it, and looks for it again every few seconds.
  async lost() {
    if (!this.db) return;
    this.closeDb();
    this.missing = true;
    this.missingWhy = 'bunker.missing';
    this.changed();
  }

  // The library folder was moved or copied (to a new drive, say): its packs
  // are found in its packs folder (or the spare's) by their file names.
  findMovedPacks() {
    const s = this.settings;
    for (const p of packRows(this.db)) {
      if (!p.file || fs.existsSync(p.file) || fs.existsSync(`${p.file}.part`)) continue;
      const name = path.basename(p.file.replace(/\\/g, '/'));
      for (const d of [s.dir, s.spareDir].filter(Boolean)) {
        const there = path.join(d, 'packs', name);
        if (fs.existsSync(there) || fs.existsSync(`${there}.part`)) {
          setPack(this.db, p.id, { file: there });
          break;
        }
      }
    }
  }

  closeDb() {
    this.stopIndexer();
    this.dl?.abort.abort();
    this.copyJob?.abort.abort();
    for (const z of this.zims.values()) z.close();
    this.zims.clear();
    try {
      this.db?.close();
    } catch {
      // already closed
    }
    this.db = null;
    this.dbDir = '';
    this.unsaved = {};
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
          await makeDir(target);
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
    if (typeof patch.copyAuto === 'boolean' && next.copy) next.copy = { ...next.copy, auto: patch.copyAuto };
    this.config.update({ bunker: next });
    if (next.dir !== s.dir) await this.open();
    this.changed();
    return this.view();
  }

  // Saves a change to a pack, or keeps it here when the database can't be
  // written (its drive is full): the page shows it, and it's saved once there
  // is room again (tick).
  // strict: the user asked for it, so a change that can't be saved is an
  // error to show (and what it changes replaces what was kept).
  savePack(id, patch, { strict = false } = {}) {
    try {
      if (!this.db) throw new Error('no database');
      setPack(this.db, id, { ...(this.unsaved[id] || {}), ...patch });
      delete this.unsaved[id];
    } catch (err) {
      if (strict) {
        for (const k of Object.keys(patch)) delete this.unsaved[id]?.[k];
        throw err;
      }
      this.unsaved[id] = { ...(this.unsaved[id] || {}), ...patch };
    }
  }

  // The packs as saved, with the changes that couldn't be saved yet.
  packList() {
    return packRows(this.db).map((p) => (this.unsaved[p.id] ? { ...p, ...this.unsaved[p.id] } : p));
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

  // How many articles the library has (the packs that are ready).
  get articles() {
    try {
      return this.db ? stats(this.db).articles : 0;
    } catch {
      return 0;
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
    const made = !(await fs.promises.access(dir).then(() => true, () => false));
    const result = await measureDrive(dir).finally(() => (made ? fs.promises.rmdir(dir).catch(() => {}) : null));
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

  // Where a pack goes: the library folder when it has room for the file, its
  // part of the index and 1 GB to spare, after what is still to come of the
  // packs already added; else the spare folder (its index still goes in the
  // library folder's database). null: room nowhere.
  async placeFor(size, name) {
    const s = this.settings;
    const rows = this.db ? packRows(this.db) : [];
    const inDir = (p, d) => Boolean(d && p.file && p.file.toLowerCase().startsWith(d.toLowerCase()));
    const toCome = (d) => rows.filter((p) => inDir(p, d) && p.state !== 'ready').reduce((n, p) => n + Math.max(0, (p.size || 0) - (p.have || 0)), 0);
    const indexToCome = rows.filter((p) => p.state !== 'ready').reduce((n, p) => n + (p.size || 0) * INDEX_SHARE, 0);
    const main = s.dir ? await space(s.dir) : null;
    if (!main) return null;
    const mainLeft = main.free - toCome(s.dir) - indexToCome - size * INDEX_SHARE - GB;
    if (mainLeft >= size) return path.join(s.dir, 'packs', `${name}.zim`);
    if (s.spareDir && mainLeft >= 0) {
      const spare = await space(s.spareDir);
      if (spare && spare.free - toCome(s.spareDir) - GB >= size) return path.join(s.spareDir, 'packs', `${name}.zim`);
    }
    return null;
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
        const k = { ...known, ...(this.unsaved[known.id] || {}) };
        if (['error', 'paused'].includes(k.state)) this.savePack(known.id, { state: k.have >= k.size && k.size && fs.existsSync(k.file) ? 'downloaded' : 'queued', error: '', detail: '' }, { strict: true });
        continue;
      }
      const file = await this.placeFor(Number(it.size) || 0, it.name);
      if (!file) throw Object.assign(new Error('bunker.noSpace'), { detail: sizeText(it.size) });
      await makeDir(path.dirname(file));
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
    this.savePack(p.id, { state: 'paused' }, { strict: true });
    this.changed();
  }

  async resume(name) {
    const saved = this.db && packByName(this.db, name);
    if (!saved) throw new Error('bunker.noPack');
    const p = { ...saved, ...(this.unsaved[saved.id] || {}) };
    // (all of it in the .part file but not yet renamed: the download finishes it)
    const done = p.size && p.have >= p.size && fs.existsSync(p.file);
    this.savePack(p.id, { state: p.phase === 'done' ? 'ready' : done ? 'downloaded' : 'queued', error: '', detail: '' }, { strict: true });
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
    delete this.unsaved[p.id];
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
    this.savePack(p.id, { state: 'downloading', error: '', detail: '' });
    this.changed();
    let out = null;
    try {
      const sp = await space(path.dirname(p.file));
      if (sp && p.size && sp.free < (p.size - have) * 1.05 + 256 * 1024 * 1024) throw Object.assign(new Error('bunker.noSpace'), { detail: sizeText(p.size - have) });
      const res = await fetch(p.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: abort.signal, redirect: 'follow' });
      if (res.status === 416 && p.size && have >= p.size) {
        // all of it was there already
      } else {
        if (!res.ok) throw Object.assign(new Error('bunker.downloadFailed'), { detail: `HTTP ${res.status}` });
        if (have && res.status !== 206) have = 0; // the server sent it all again: start over
        const total = res.status === 206 ? have + Number(res.headers.get('content-length') || 0) : Number(res.headers.get('content-length') || 0);
        if (total && (!p.size || Math.abs(total - p.size) > 0)) this.savePack(p.id, { size: total });
        out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
        // (a write that fails, a full disk above all, ends the download: it
        // must never be an 'error' nobody listens to, which stops Agent HQ)
        let failed = null;
        out.on('error', (err) => {
          failed = failed || err;
        });
        let lastSave = Date.now();
        let window = { at: Date.now(), bytes: have };
        for await (const chunk of res.body) {
          if (failed) throw failed;
          if (!out.write(chunk)) await once(out, 'drain');
          if (failed) throw failed;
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
            this.savePack(p.id, { have });
          }
        }
        await new Promise((resolve, reject) => out.end((err) => (err || failed ? reject(err || failed) : resolve())));
        out = null;
      }
      const size = (await fs.promises.stat(part)).size;
      const want = this.db.prepare('SELECT size FROM packs WHERE id = ?').get(p.id).size;
      if (want && size < want) throw Object.assign(new Error('bunker.downloadCut'), { network: true });
      await fs.promises.rename(part, p.file);
      this.savePack(p.id, { have: size, size, state: 'downloaded' });
      delete this.retryAt[p.name];
      this.noteOnline(true);
    } catch (err) {
      if (out && !out.closed) {
        // (closed, whether it failed or not)
        const closed = once(out, 'close').catch(() => {});
        out.destroy();
        await closed;
      }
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
      } else {
        const full = err.code === 'ENOSPC' || /ENOSPC|no space/i.test(String(err.message));
        Object.assign(patch, { state: 'error', error: /^bunker\./.test(err.message) ? err.message : full ? 'bunker.noSpace' : 'bunker.downloadFailed', detail: String(err.detail || err.message).slice(0, 200) });
      }
      if (this.db) this.savePack(p.id, patch);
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
      if (m.ev === 'error' && this.db) this.savePack(p.id, { state: 'error', error: m.error, detail: m.detail || '' });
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
        if (row && row.state !== 'error' && this.unsaved[p.id]?.state !== 'error') this.savePack(p.id, { state: 'error', error: 'bunker.indexFailed', detail: said.trim().split('\n').pop()?.slice(0, 200) || `exit ${code}` });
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
    if (this.db && !(await fs.promises.access(this.dbDir).then(() => true, () => false))) return this.lost();
    const db = this.db || (await this.open());
    if (!db) return;
    for (const id of Object.keys(this.unsaved)) this.savePack(Number(id), {});
    let rows;
    try {
      rows = this.packList();
    } catch {
      return this.lost(); // (the database can't be read: its drive is going)
    }
    if (!this.dl) {
      const next = rows.find((p) => p.state === 'queued' || (p.state === 'waiting' && Date.now() >= (this.retryAt[p.name]?.at || 0)));
      if (next) this.download(next).catch((err) => console.warn(`Bunker download: ${err.message}`));
    }
    // (not while the copy takes its snapshot of the database: an indexer
    // writing all the time would make the snapshot start over and over)
    if (!this.indexer && this.copyJob?.step !== 'database') {
      const next = rows.find((p) => p.state === 'downloaded' || (p.state === 'indexing' && p.phase !== 'done') || p.state === 'verifying');
      if (next) this.startIndexer(next);
    }
    // the copy on the spare drive: when asked for, or by itself when it's
    // behind and the drives have nothing else to do (never while a pack is
    // indexed: the database changes all the time then)
    const s = this.settings;
    const usingCopy = s.dir && path.resolve(this.copyDir() || '.').toLowerCase() === path.resolve(s.dir).toLowerCase();
    if (!this.copyJob && !this.indexer && s.spareDir && !usingCopy && (this.copyWanted || (s.copy?.auto && !this.dl && this.copyBehind()))) {
      if (this.copyError && !this.copyWanted && Date.now() - this.copyError.at < 30 * 60_000) return; // (it failed: not again at once)
      this.copyWanted = false;
      this.copyToSpare().catch((err) => console.warn(`Bunker copy: ${err.message}`));
    }
  }

  // ---------- a copy of the library on the spare drive ----------
  //
  // The packs and the database, copied into the spare folder (the hard disk,
  // say), and kept up to date: if the library's drive fails, the copy is
  // used instead (Use the copy). Packs that are on the spare drive already
  // aren't copied again: the copy's database points at them where they are.

  // "Copy now": the copy starts at the next tick (when no pack is being indexed).
  async askCopy() {
    const s = this.settings;
    if (!s.spareDir) throw new Error('bunker.noSpare');
    if (!(await this.open())) throw new Error(s.dir ? 'bunker.missing' : 'bunker.noDir');
    if (!this.ready) throw new Error('bunker.nothingToCopy');
    this.copyWanted = true;
    this.copyError = null;
    this.changed();
    this.tick().catch(() => {});
  }

  copyDir() {
    return this.settings.spareDir ? path.join(this.settings.spareDir, COPY_FOLDER) : '';
  }

  // Is the copy behind the library? (a pack ready since it was made, or one gone)
  copyBehind() {
    const c = this.settings.copy;
    if (!c?.dir || !this.db) return false;
    try {
      const ready = this.packList().filter((p) => p.state === 'ready');
      return ready.length !== c.packs || ready.some((p) => (p.updated_at || 0) > c.at);
    } catch {
      return false;
    }
  }

  async copyToSpare() {
    if (this.copyJob) throw new Error('bunker.copying');
    const s = this.settings;
    if (!s.spareDir) throw new Error('bunker.noSpare');
    const db = await this.open();
    if (!db) throw new Error(s.dir ? 'bunker.missing' : 'bunker.noDir');
    const ready = this.packList().filter((p) => p.state === 'ready');
    if (!ready.length) throw new Error('bunker.nothingToCopy');
    const target = this.copyDir();
    const under = (file, dir) => path.resolve(file).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
    if (under(target, s.dir) || path.resolve(target).toLowerCase() === path.resolve(s.dir).toLowerCase()) throw new Error('bunker.badSpare');
    const job = { done: 0, total: 0, step: 'files', file: '', abort: new AbortController(), startedAt: Date.now() };
    this.copyJob = job;
    this.changed();
    try {
      await makeDir(path.join(target, 'packs'));
      // what is copied: the packs that aren't on the spare drive already (a file
      // there of the same size is taken as copied)
      const plan = ready.map((p) => {
        const onSpare = under(p.file, s.spareDir) && !under(p.file, target);
        return { p, onSpare, dest: onSpare ? p.file : path.join(target, 'packs', path.basename(p.file.replace(/\\/g, '/'))) };
      });
      const todo = [];
      for (const x of plan) {
        if (x.onSpare) continue;
        const size = (await fs.promises.stat(x.p.file)).size;
        const there = await fs.promises.stat(x.dest).catch(() => null);
        if (!there || there.size !== size) todo.push({ ...x, size });
      }
      job.total = todo.reduce((n, x) => n + x.size, 0);
      const dbBytes = await fs.promises.stat(path.join(s.dir, 'bunker.db')).then((st) => st.size, () => 0);
      const room = await space(target);
      if (room && room.free < job.total + dbBytes * 1.1 + 256 * 1024 * 1024) throw Object.assign(new Error('bunker.noSpace'), { detail: sizeText(job.total + dbBytes) });
      for (const x of todo) {
        job.file = x.p.title;
        const part = `${x.dest}.part`;
        const count = new Transform({
          transform: (chunk, _enc, done) => {
            job.done += chunk.length;
            if (Date.now() - (job.toldAt || 0) > 1000) {
              job.toldAt = Date.now();
              this.changed();
            }
            done(null, chunk);
          },
        });
        await pipeline(fs.createReadStream(x.p.file, { highWaterMark: 4 * 1024 * 1024 }), count, fs.createWriteStream(part), { signal: job.abort.signal });
        await fs.promises.rename(part, x.dest);
      }
      // the database: a snapshot made while it's in use (SQLite's backup, a
      // little at a time), with the places of the packs in the copy
      job.step = 'database';
      job.file = '';
      this.changed();
      const { backup } = await loadSqlite();
      const tmp = path.join(target, 'bunker.db.tmp');
      for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) await fs.promises.rm(f, { force: true });
      await backup(db, tmp, { rate: 2000 });
      if (job.abort.signal.aborted) throw new Error('aborted');
      const copy = await openDb(tmp);
      try {
        const setFile = copy.prepare('UPDATE packs SET file = ? WHERE id = ?');
        for (const x of plan) setFile.run(x.dest, x.p.id);
        // packs that weren't ready yet: waiting in the copy, to be downloaded there if it's ever used
        for (const r of packRows(copy)) {
          if (r.state !== 'ready') copy.prepare("UPDATE packs SET state = 'paused', file = ?, have = 0, verified = 0, phase = '', cur_cluster = -1, cur_blob = -1, indexed = 0 WHERE id = ?").run(path.join(target, 'packs', path.basename(String(r.file).replace(/\\/g, '/'))), r.id);
        }
        copy.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        copy.close();
      }
      for (const f of ['bunker.db', 'bunker.db-wal', 'bunker.db-shm']) await fs.promises.rm(path.join(target, f), { force: true });
      await fs.promises.rename(tmp, path.join(target, 'bunker.db'));
      for (const f of [`${tmp}-wal`, `${tmp}-shm`]) await fs.promises.rm(f, { force: true });
      // packs in the copy that the library doesn't have anymore (an older edition, a removed pack)
      const keep = new Set(plan.filter((x) => !x.onSpare).map((x) => path.basename(x.dest)));
      for (const f of await fs.promises.readdir(path.join(target, 'packs'))) {
        if (!keep.has(f)) await fs.promises.rm(path.join(target, 'packs', f), { force: true });
      }
      const bytes = (await Promise.all(plan.map((x) => fs.promises.stat(x.dest).then((st) => st.size, () => 0)))).reduce((a, b) => a + b, 0);
      this.config.update({ bunker: { ...this.settings, copy: { dir: target, at: Date.now(), packs: ready.length, bytes, auto: s.copy?.auto !== false } } });
      this.copyError = null;
    } catch (err) {
      if (!job.abort.signal.aborted) {
        const full = err.code === 'ENOSPC' || /ENOSPC|disk is full/i.test(String(err.message));
        this.copyError = { error: /^bunker\./.test(err.message) ? err.message : full ? 'bunker.noSpace' : 'bunker.copyFailed', detail: String(err.detail || err.message).slice(0, 200), at: Date.now() };
      }
      throw err;
    } finally {
      this.copyJob = null;
      this.changed();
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

  // The pack's file, open (the six used last stay open).
  async zimOf(p) {
    let z = this.zims.get(p.name);
    if (z) {
      this.zims.delete(p.name);
      this.zims.set(p.name, z);
      return z;
    }
    z = await Zim.open(p.file);
    this.zims.set(p.name, z);
    if (this.zims.size > 6) {
      const [k, old] = this.zims.entries().next().value;
      this.zims.delete(k);
      old.close();
    }
    return z;
  }

  search(query, opts = {}) {
    if (!this.db) return [];
    try {
      return search(this.db, query, opts);
    } catch {
      return []; // (the database can't be read now: its drive is going)
    }
  }

  // Search results as the agents' web search gives them.
  searchText(query, { limit = 8 } = {}) {
    const rows = this.search(query, { limit });
    if (!rows.length) return `Nothing about "${query}" in the offline library on this PC. Try other words (the library is ${this.packTitles().join(', ')}).`;
    return rows.map((r, i) => `${i + 1}. ${r.title} (${r.packTitle})\n   bunker://${r.packName}/${r.path}\n   ${r.lead || ''}`).join('\n\n');
  }

  packTitles() {
    if (!this.db) return [];
    try {
      return this.db.prepare("SELECT title, language FROM packs WHERE state = 'ready' ORDER BY id").all().map((p) => `${p.title}${p.language ? ` (${p.language})` : ''}`);
    } catch {
      return [];
    }
  }

  // A library address for a web address, when the library has that page
  // (Wikipedia and the other sites its packs come from).
  mapUrl(url) {
    try {
      return this.mapUrlOf(url);
    } catch {
      return null; // (the database can't be read now)
    }
  }

  mapUrlOf(url) {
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

  // An article of the library as its page: { title, html, pack (its row), path, ref } or null
  // (Local Web shows it with its links; read() below gives its text).
  async page(ref) {
    const m = String(ref).match(/^bunker:\/\/([^/]+)\/(.+)$/);
    if (!m || !this.db) return null;
    let p;
    try {
      p = packByName(this.db, m[1]);
    } catch {
      return null;
    }
    if (!p || !['ready', 'indexing'].includes(p.state)) return null;
    try {
      const z = await this.zimOf(p);
      let e = await z.find(z.contentNs, m[2]);
      if (!e) {
        let alt = m[2];
        try {
          alt = decodeURIComponent(m[2]);
        } catch {
          // left as it is
        }
        alt = alt.replace(/ /g, '_');
        if (alt !== m[2]) e = await z.find(z.contentNs, alt);
      }
      const c = e && (await z.content(e));
      if (!c || !/html|text/.test(c.mime)) return null;
      return { title: c.entry.title || c.entry.url, isHtml: /html/.test(c.mime), raw: c.data.toString('utf8'), pack: p, path: c.entry.url, ref: `bunker://${p.name}/${c.entry.url}` };
    } catch {
      this.zims.get(p.name)?.close();
      this.zims.delete(p.name);
      return null;
    }
  }

  // An article of the library as text: { title, text, pack, ref } or null.
  async read(ref) {
    const m = String(ref).match(/^bunker:\/\/([^/]+)\/(.+)$/);
    if (!m || !this.db) return null;
    let p;
    try {
      p = packByName(this.db, m[1]);
    } catch {
      return null;
    }
    // (a pack being indexed is checked and whole already: what search finds of it can be read)
    if (!p || !['ready', 'indexing'].includes(p.state)) return null;
    try {
      const z = await this.zimOf(p);
      let e = await z.find(z.contentNs, m[2]);
      if (!e) {
        // addresses with spaces or encoded letters ("100%" isn't an encoded one)
        let alt = m[2];
        try {
          alt = decodeURIComponent(m[2]);
        } catch {
          // left as it is
        }
        alt = alt.replace(/ /g, '_');
        if (alt !== m[2]) e = await z.find(z.contentNs, alt);
      }
      const c = e && (await z.content(e));
      if (!c || !/html|text/.test(c.mime)) return null;
      const text = /html/.test(c.mime) ? articleText(c.data.toString('utf8')).text : c.data.toString('utf8');
      return { title: c.entry.title, text, pack: p.title, ref: `bunker://${p.name}/${c.entry.url}` };
    } catch {
      // its file can't be read (a drive unplugged, a file damaged): not in the library now
      this.zims.get(p.name)?.close();
      this.zims.delete(p.name);
      return null;
    }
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
    try {
      return await this.sampleOf(n);
    } catch {
      return [];
    }
  }

  // The library's articles, each once, in an order that jumps around it
  // (place k of the walk is article 1 + k*step mod size, with a step that is
  // prime to the size: every article comes once, and each handful mixes
  // packs and topics). Our own AI reads the library this way.
  //   from: where the walk is; n: about how many places to go
  //   signal: stopped (the team needs the PC): no next article is read, and
  //           nothing of this walk counts ({ stopped: true }, next stays from)
  //   -> { docs: [{ key, title, text }], next, size }
  async walk(from, n = 25, { signal } = {}) {
    try {
      if (!this.db || !this.ready) return { docs: [], next: from, size: 0 };
      const size = this.db.prepare('SELECT MAX(id) AS m FROM docs').get().m || 0;
      const step = [1_000_003, 999_983, 1_000_033, 1_000_037].find((p) => size % p !== 0);
      const ids = [];
      for (let k = from; k < size && ids.length < n; k++) ids.push(1 + ((k * step) % size));
      const rows = ids.length
        ? this.db.prepare(`SELECT d.id, d.path, p.name FROM docs d JOIN packs p ON p.id = d.pack WHERE d.id IN (${ids.join(',')}) AND p.state = 'ready' AND d.lead <> ''`).all()
        : [];
      const docs = [];
      for (const row of rows) {
        if (signal?.aborted) return { docs: [], next: from, size, stopped: true };
        const a = await this.read(`bunker://${row.name}/${row.path}`).catch(() => null);
        if (a && a.text.length > 400) docs.push({ key: `lib:${row.name}:${row.id}`, title: a.title, text: a.text.slice(0, 20_000) });
      }
      if (signal?.aborted) return { docs: [], next: from, size, stopped: true };
      return { docs, next: from + ids.length, size };
    } catch {
      return { docs: [], next: from, size: 0 };
    }
  }

  async sampleOf(n) {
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

  // A newer edition of a pack in the catalog Agent HQ has seen (the kit, a
  // search): { name, size, updated } or null.
  newerOf(p, packs = []) {
    if (!p.book || p.state !== 'ready') return null;
    const have = new Set(packs.map((x) => x.name));
    const n = [...(this.catalogCache?.items || []), ...(this.found || [])]
      .filter((i) => i.book === p.book && (i.flavour || '') === (p.flavour || '') && i.name > p.name && !have.has(i.name))
      .sort((a, b) => b.name.localeCompare(a.name))[0];
    return n ? { name: n.name, size: n.size, updated: n.updated } : null;
  }

  // ---------- what the screens show ----------

  async view() {
    const s = this.settings;
    let packs = [];
    try {
      packs = this.db ? this.packList() : [];
    } catch {
      await this.lost();
    }
    const bunkerSpace = s.dir ? await space(s.dir) : null;
    const spareSpace = s.spareDir ? await space(s.spareDir) : null;
    return {
      dir: s.dir, spareDir: s.spareDir, mode: s.mode, missing: Boolean(s.dir && !this.db), missingWhy: this.missingWhy || '',
      space: bunkerSpace, spareSpace, measured: s.measured || {},
      online: this.net.online, onlineAt: this.net.at, downSince: this.net.downSince,
      offlineMode: Boolean(this.config.data.offline),
      ready: this.ready,
      copy: {
        ...(s.copy || {}),
        here: Boolean(s.copy?.dir && fs.existsSync(path.join(s.copy.dir, 'bunker.db'))),
        inUse: Boolean(s.copy?.dir && s.dir && path.resolve(s.copy.dir).toLowerCase() === path.resolve(s.dir).toLowerCase()),
        behind: this.copyBehind(),
        wanted: Boolean(this.copyWanted),
        running: this.copyJob ? { done: this.copyJob.done, total: this.copyJob.total, step: this.copyJob.step, file: this.copyJob.file } : null,
        error: this.copyError || null,
      },
      library: (() => {
        try {
          return this.db ? stats(this.db) : { packs: 0, ready: 0, articles: 0 };
        } catch {
          return { packs: 0, ready: 0, articles: 0 };
        }
      })(),
      dbBytes: s.dir ? await fs.promises.stat(path.join(s.dir, 'bunker.db')).then((st) => st.size).catch(() => 0) : 0,
      packs: packs.map((p) => ({
        newer: this.newerOf(p, packs),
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
