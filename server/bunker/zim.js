// Reads ZIM files: the format Kiwix uses for offline Wikipedia and the other
// libraries in the bunker (https://wiki.openzim.org/wiki/ZIM_file_format).
// Plain JavaScript: the zstd-compressed blocks are unpacked with Node's own
// zlib, so nothing has to be installed.
//
// A ZIM file is a header, a list of MIME types, the content in "clusters"
// (blocks of entries, mostly zstd-compressed), a directory entry for every
// entry (its namespace, address, title, and which cluster and blob hold it),
// a list of pointers to the directory entries sorted by address, a list of
// pointers to the clusters, and an MD5 checksum of everything before it.

import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const MAGIC = 0x044d495a;
const REDIRECT = 0xffff;
const LINK_TARGET = 0xfffe;
const DELETED = 0xfffd;
const ZSTD_MAGIC = 0xfd2fb528;
const CACHE_CLUSTERS = 8;

export class ZimError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = detail;
  }
}

// The exact length of one zstd frame starting at `start`, found by walking
// its block headers (a cluster's compressed length isn't stored anywhere).
async function zstdFrameLength(read, start) {
  let buf = await read(start, 1 << 16);
  let base = start;
  const need = async (pos, n) => {
    if (pos - base + n <= buf.length) return;
    buf = await read(pos, Math.max(n, 1 << 20));
    base = pos;
    if (buf.length < n) throw new ZimError('bunker.zimCut');
  };
  await need(start, 18);
  if (buf.readUInt32LE(start - base) !== ZSTD_MAGIC) throw new ZimError('bunker.zimBad', 'not a zstd frame');
  const fhd = buf[start - base + 4];
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  const checksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  let pos = start + 5 + (single ? 0 : 1) + [0, 1, 2, 4][dictFlag] + [single ? 1 : 0, 2, 4, 8][fcsFlag];
  for (;;) {
    await need(pos, 3);
    const at = pos - base;
    const h = buf[at] | (buf[at + 1] << 8) | (buf[at + 2] << 16);
    const last = h & 1;
    const type = (h >> 1) & 3;
    const size = h >>> 3;
    if (type === 3) throw new ZimError('bunker.zimBad', 'reserved zstd block');
    pos += 3 + (type === 1 ? 1 : size);
    if (last) break;
  }
  return pos - start + (checksum ? 4 : 0);
}

export class Zim {
  static async open(file) {
    const zim = new Zim(file);
    try {
      await zim.init();
    } catch (err) {
      await zim.close();
      throw err;
    }
    return zim;
  }

  constructor(file) {
    this.file = file;
    this.fh = null;
    this.cache = new Map(); // cluster number -> { data, offsets } (the newest few)
  }

  async init() {
    this.fh = await fs.promises.open(this.file, 'r');
    this.size = (await this.fh.stat()).size;
    const h = await this.read(0, 80);
    if (h.length < 80 || h.readUInt32LE(0) !== MAGIC) throw new ZimError('bunker.notZim');
    this.major = h.readUInt16LE(4);
    this.minor = h.readUInt16LE(6);
    this.uuid = h.subarray(8, 24).toString('hex');
    this.entryCount = h.readUInt32LE(24);
    this.clusterCount = h.readUInt32LE(28);
    this.urlPtrPos = Number(h.readBigUInt64LE(32));
    this.clusterPtrPos = Number(h.readBigUInt64LE(48));
    this.mimeListPos = Number(h.readBigUInt64LE(56));
    this.mainPage = h.readUInt32LE(64);
    this.checksumPos = Number(h.readBigUInt64LE(72));
    if (this.urlPtrPos + this.entryCount * 8 > this.size || this.clusterPtrPos + this.clusterCount * 8 > this.size) throw new ZimError('bunker.zimCut');
    // the MIME types: strings ending with an empty one
    const m = await this.read(this.mimeListPos, Math.min(1 << 16, this.size - this.mimeListPos));
    this.mimes = [];
    for (let at = 0; at < m.length;) {
      const end = m.indexOf(0, at);
      if (end < 0 || end === at) break;
      this.mimes.push(m.toString('utf8', at, end));
      at = end + 1;
    }
    const cp = await this.read(this.clusterPtrPos, this.clusterCount * 8);
    this.clusters = new Float64Array(this.clusterCount);
    for (let i = 0; i < this.clusterCount; i++) this.clusters[i] = Number(cp.readBigUInt64LE(i * 8));
    // where each cluster ends: the next thing in the file after it (the last
    // one in the file is measured by walking its zstd frame instead)
    const starts = Float64Array.from(this.clusters).sort();
    const sections = [this.urlPtrPos, this.clusterPtrPos, this.checksumPos, this.size].filter((x) => x > 0).sort((a, b) => a - b);
    this.ends = new Float64Array(this.clusterCount);
    for (let i = 0; i < this.clusterCount; i++) {
      const s = this.clusters[i];
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= s) lo = mid + 1;
        else hi = mid;
      }
      const nextCluster = lo < starts.length ? starts[lo] : Infinity;
      const nextSection = sections.find((x) => x > s) ?? this.size;
      this.ends[i] = Math.min(nextCluster, nextSection);
    }
    this.lastStart = starts.length ? starts[starts.length - 1] : -1;
    // namespaces: "C" for all content since ZIM 6.1, "A" for articles before
    this.contentNs = this.minor >= 1 ? 'C' : 'A';
    this.html = this.mimes.findIndex((x) => /^text\/html/.test(x));
  }

  async close() {
    const fh = this.fh;
    this.fh = null;
    this.cache.clear();
    await fh?.close().catch(() => {});
  }

  async read(pos, len) {
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const { bytesRead } = await this.fh.read(buf, got, len - got, pos + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return got < len ? buf.subarray(0, got) : buf;
  }

  // ---------- directory entries ----------

  // One entry out of a buffer: { mime, ns, cluster, blob, redirect, url, title, length }.
  parseEntry(buf, at = 0) {
    if (at + 12 > buf.length) return null;
    const mime = buf.readUInt16LE(at);
    const extra = buf[at + 2];
    const ns = String.fromCharCode(buf[at + 3]);
    let p = at + 8;
    let cluster = -1;
    let blob = -1;
    let redirect = -1;
    if (mime === REDIRECT) {
      redirect = buf.readUInt32LE(p);
      p += 4;
    } else if (mime === LINK_TARGET || mime === DELETED) {
      // nothing more
    } else {
      if (p + 8 > buf.length) return null;
      cluster = buf.readUInt32LE(p);
      blob = buf.readUInt32LE(p + 4);
      p += 8;
    }
    const urlEnd = buf.indexOf(0, p);
    if (urlEnd < 0) return null;
    const titleEnd = buf.indexOf(0, urlEnd + 1);
    if (titleEnd < 0) return null;
    const url = buf.toString('utf8', p, urlEnd);
    const title = buf.toString('utf8', urlEnd + 1, titleEnd) || url;
    return { mime, ns, cluster, blob, redirect, url, title, length: titleEnd + 1 + extra - at };
  }

  async entryAt(pos) {
    for (let n = 1024; n <= 1 << 20; n *= 8) {
      const e = this.parseEntry(await this.read(pos, n));
      if (e) return e;
    }
    throw new ZimError('bunker.zimBad', `entry at ${pos}`);
  }

  async urlPointer(i) {
    return Number((await this.read(this.urlPtrPos + i * 8, 8)).readBigUInt64LE(0));
  }

  async entry(i) {
    return { index: i, ...(await this.entryAt(await this.urlPointer(i))) };
  }

  // The entry at an address (namespace + url), by binary search over the
  // sorted address list. null when it isn't there.
  async find(ns, url) {
    const want = Buffer.from(ns + url, 'utf8');
    let lo = 0;
    let hi = this.entryCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = await this.entry(mid);
      const c = Buffer.compare(Buffer.from(e.ns + e.url, 'utf8'), want);
      if (c === 0) return e;
      if (c < 0) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  // Follows redirects to the entry with the content.
  async resolve(e) {
    for (let hops = 0; e && e.mime === REDIRECT && hops < 10; hops++) e = await this.entry(e.redirect);
    return e && e.mime !== REDIRECT && e.cluster >= 0 ? e : null;
  }

  // Every entry in address order, read in large batches: [{ index, ...entry }].
  async *entries({ batch = 8192 } = {}) {
    for (let from = 0; from < this.entryCount; from += batch) {
      const n = Math.min(batch, this.entryCount - from);
      const ptrBuf = await this.read(this.urlPtrPos + from * 8, n * 8);
      const ptrs = new Float64Array(n);
      for (let i = 0; i < n; i++) ptrs[i] = Number(ptrBuf.readBigUInt64LE(i * 8));
      let lo = Infinity;
      let hi = 0;
      for (const p of ptrs) {
        if (p < lo) lo = p;
        if (p > hi) hi = p;
      }
      const out = [];
      // close together (the usual case): one read for the whole batch
      if (hi - lo < 64 * 1024 * 1024) {
        const span = await this.read(lo, hi - lo + 4096);
        for (let i = 0; i < n; i++) {
          let e = this.parseEntry(span, ptrs[i] - lo);
          if (!e) e = await this.entryAt(ptrs[i]);
          out.push({ index: from + i, ...e });
        }
      } else {
        for (let i = 0; i < n; i++) out.push({ index: from + i, ...(await this.entryAt(ptrs[i])) });
      }
      yield out;
    }
  }

  isMime(e, i) {
    return e.mime === i;
  }

  // ---------- content ----------

  async clusterAt(i) {
    const hit = this.cache.get(i);
    if (hit) {
      this.cache.delete(i);
      this.cache.set(i, hit);
      return hit;
    }
    if (!(i >= 0 && i < this.clusterCount)) throw new ZimError('bunker.zimBad', `cluster ${i}`);
    const start = this.clusters[i];
    const info = (await this.read(start, 1))[0];
    const kind = info & 0x0f;
    const wide = (info & 0x10) !== 0;
    let data;
    if (kind === 0 || kind === 1) {
      // not compressed: read the offsets, then the blobs
      const size = wide ? 8 : 4;
      const first = await this.read(start + 1, size);
      const count = Number(wide ? first.readBigUInt64LE(0) : first.readUInt32LE(0)) / size;
      const table = await this.read(start + 1, count * size);
      const total = Number(wide ? table.readBigUInt64LE((count - 1) * size) : table.readUInt32LE((count - 1) * size));
      data = await this.read(start + 1, total);
    } else if (kind === 5) {
      const end = start === this.lastStart ? start + 1 + (await zstdFrameLength((p, n) => this.read(p, n), start + 1)) : this.ends[i];
      data = zlib.zstdDecompressSync(await this.read(start + 1, end - start - 1));
    } else if (kind === 4) {
      // LZMA2 (xz): only very old files; Node can't unpack it
      throw new ZimError('bunker.zimXz');
    } else throw new ZimError('bunker.zimBad', `compression ${kind}`);
    const size = wide ? 8 : 4;
    const count = Number(wide ? data.readBigUInt64LE(0) : data.readUInt32LE(0)) / size;
    const offsets = new Float64Array(count);
    for (let k = 0; k < count; k++) offsets[k] = Number(wide ? data.readBigUInt64LE(k * size) : data.readUInt32LE(k * size));
    const out = { data, offsets };
    this.cache.set(i, out);
    if (this.cache.size > CACHE_CLUSTERS) this.cache.delete(this.cache.keys().next().value);
    return out;
  }

  async blob(cluster, blob) {
    const { data, offsets } = await this.clusterAt(cluster);
    if (!(blob >= 0 && blob + 1 < offsets.length)) throw new ZimError('bunker.zimBad', `blob ${cluster}/${blob}`);
    return data.subarray(offsets[blob], offsets[blob + 1]);
  }

  // The content of an entry (redirects followed): { entry, mime, data }.
  async content(e) {
    const r = await this.resolve(e);
    if (!r) return null;
    return { entry: r, mime: this.mimes[r.mime] || '', data: await this.blob(r.cluster, r.blob) };
  }

  // The file's description: Title, Description, Language, Name, Flavour, Date...
  async metadata() {
    const out = {};
    for (const key of ['Title', 'Description', 'Language', 'Name', 'Flavour', 'Date', 'Creator', 'Publisher', 'Source']) {
      try {
        const e = await this.find('M', key);
        const c = e && (await this.content(e));
        if (c) out[key.toLowerCase()] = c.data.toString('utf8').slice(0, 500);
      } catch {
        // missing or unreadable: left out
      }
    }
    return out;
  }

  // Checks the file against the MD5 checksum stored at its end.
  async verify(onProgress = () => {}) {
    if (this.checksumPos + 16 > this.size) throw new ZimError('bunker.zimCut');
    const want = (await this.read(this.checksumPos, 16)).toString('hex');
    const md5 = crypto.createHash('md5');
    const chunk = 8 * 1024 * 1024;
    const buf = Buffer.allocUnsafe(chunk);
    let last = 0;
    for (let pos = 0; pos < this.checksumPos;) {
      const n = Math.min(chunk, this.checksumPos - pos);
      const { bytesRead } = await this.fh.read(buf, 0, n, pos);
      if (!bytesRead) throw new ZimError('bunker.zimCut');
      md5.update(buf.subarray(0, bytesRead));
      pos += bytesRead;
      if (Date.now() - last > 500) {
        last = Date.now();
        onProgress(pos / this.checksumPos);
      }
    }
    return md5.digest('hex') === want;
  }
}

export const MIME = { REDIRECT, LINK_TARGET, DELETED };
