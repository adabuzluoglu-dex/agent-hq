// The text of a PDF, without any library: the local models can't open PDFs,
// so Agent HQ reads them itself and gives the agents their text, page by page.
//
// What it handles: compressed streams (Flate, also with PNG predictors, and
// ASCIIHex / ASCII85 / RunLength), objects packed in object streams, the
// fonts' Unicode tables (ToUnicode, which is how Turkish letters come
// through), the standard 8-bit encodings with their Differences, text in
// form objects, and PDFs that are encrypted only to stop copying or printing
// (an empty password opens them: RC4, AES-128 and AES-256).
// What it can't: scanned pages (pictures of text: there is no text to read)
// and PDFs that need a password to open.
//
// pdfText(buffer) -> { text, pages, textPages, encrypted, needsPassword, scanned }
// readPdf(buffer) -> the same, read on a thread of its own (pdf-worker.js):
// a long PDF takes a second or more, and the app keeps answering meanwhile.

import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';

const MAX_PAGES = 2000;
const MAX_CHARS = 3_000_000;
const MAX_STREAM = 64 * 1024 * 1024; // decoded bytes of one stream

class PdfError extends Error {}

// ---------- the syntax ----------

// each byte's kind: 1 white space, 2 a delimiter, 0 a regular character
const KIND = new Uint8Array(256);
for (const c of [0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]) KIND[c] = 1;
for (const c of [0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]) KIND[c] = 2;
const isWs = (c) => KIND[c] === 1;
const isRegular = (c) => c !== undefined && KIND[c] === 0;
const isDigit = (c) => c >= 0x30 && c <= 0x39;
// the value of a hex digit, or -1
const HEX = new Int8Array(256).fill(-1);
for (let i = 0; i < 16; i++) HEX['0123456789abcdef'.charCodeAt(i)] = i;
for (let i = 10; i < 16; i++) HEX['ABCDEF'.charCodeAt(i - 10)] = i;

// A value read from bytes. Dicts are plain objects (keys without the
// slash), arrays are arrays, names { name }, strings { str: Buffer },
// references { ref, gen }, operators (in content streams) { op }.
class Lexer {
  constructor(buf, pos = 0, end = buf.length) {
    this.b = buf;
    this.p = pos;
    this.end = end;
  }

  skip() {
    const { b } = this;
    while (this.p < this.end) {
      const c = b[this.p];
      if (isWs(c)) this.p++;
      else if (c === 0x25) {
        // a comment, to the end of the line
        while (this.p < this.end && b[this.p] !== 0x0a && b[this.p] !== 0x0d) this.p++;
      } else break;
    }
  }

  // The next token: a value or an operator; undefined at the end.
  next(allowRefs = true) {
    this.skip();
    if (this.p >= this.end) return undefined;
    const { b } = this;
    const c = b[this.p];
    if (c === 0x2f) return { name: this.readName() };
    if (c === 0x28) return { str: this.readString() };
    if (c === 0x3c) {
      if (b[this.p + 1] === 0x3c) {
        this.p += 2;
        return this.readDict();
      }
      return { str: this.readHex() };
    }
    if (c === 0x5b) {
      this.p++;
      return this.readArray();
    }
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7b || c === 0x7d) {
      // ']' '>' ')' '{' '}' out of place: a stray delimiter
      this.p++;
      return { op: String.fromCharCode(c) };
    }
    // a number, a keyword or an operator
    const start = this.p;
    while (this.p < this.end && isRegular(b[this.p])) this.p++;
    if (this.p === start) {
      this.p++;
      return { op: '' };
    }
    // a number, read from its bytes (most of a page's tokens are numbers)
    const n = this.number(start, this.p);
    if (n !== undefined) {
      // "12 0 R": a reference
      if (allowRefs && n.int) {
        const save = this.p;
        this.skip();
        const g = this.p;
        while (this.p < this.end && isDigit(b[this.p])) this.p++;
        if (this.p > g && this.p - g < 7) {
          const gen = Number(b.toString('latin1', g, this.p));
          this.skip();
          if (this.p < this.end && b[this.p] === 0x52 && !(this.p + 1 < this.end && isRegular(b[this.p + 1]))) {
            this.p++;
            return { ref: n.value, gen };
          }
        }
        this.p = save;
      }
      return n.value;
    }
    const word = b.toString('latin1', start, this.p);
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    return { op: word };
  }

  // [+-]digits[.digits] or [+-].digits -> { value, int }, else undefined
  number(from, to) {
    const { b } = this;
    let i = from;
    const sign = b[i] === 0x2d ? -1 : 1;
    const signed = b[i] === 0x2d || b[i] === 0x2b;
    if (signed) i++;
    let m = 0; // all the digits, as a whole number
    let digits = 0;
    let decimals = -1;
    for (; i < to; i++) {
      const c = b[i];
      if (isDigit(c)) {
        m = m * 10 + (c - 0x30);
        digits++;
        if (decimals >= 0) decimals++;
      } else if (c === 0x2e && decimals < 0) decimals = 0;
      else return undefined;
    }
    if (!digits) return undefined;
    // (exact: a whole number over a power of ten rounds as Number() would)
    const value = digits > 15 ? Number(b.toString('latin1', signed ? from + 1 : from, to)) || 0 : decimals > 0 ? m / 10 ** decimals : m;
    return { value: sign * value, int: decimals < 0 && !signed };
  }

  readName() {
    const { b } = this;
    this.p++;
    const bytes = [];
    while (this.p < this.end && isRegular(b[this.p])) {
      if (b[this.p] === 0x23 && this.p + 2 < this.end) {
        const h = parseInt(b.toString('latin1', this.p + 1, this.p + 3), 16);
        if (!Number.isNaN(h)) {
          bytes.push(h);
          this.p += 3;
          continue;
        }
      }
      bytes.push(b[this.p++]);
    }
    return Buffer.from(bytes).toString('latin1');
  }

  readString() {
    const { b } = this;
    this.p++;
    const out = [];
    let depth = 1;
    while (this.p < this.end) {
      const c = b[this.p++];
      if (c === 0x5c) {
        const e = b[this.p++];
        if (e === 0x6e) out.push(0x0a);
        else if (e === 0x72) out.push(0x0d);
        else if (e === 0x74) out.push(0x09);
        else if (e === 0x62) out.push(0x08);
        else if (e === 0x66) out.push(0x0c);
        else if (e === 0x0d) {
          if (b[this.p] === 0x0a) this.p++;
        } else if (e === 0x0a) {
          // a line continuation
        } else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let k = 0; k < 2 && b[this.p] >= 0x30 && b[this.p] <= 0x37; k++) v = v * 8 + (b[this.p++] - 0x30);
          out.push(v & 0xff);
        } else if (e !== undefined) out.push(e);
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return Buffer.from(out);
  }

  readHex() {
    const { b } = this;
    this.p++;
    let close = b.indexOf(0x3e, this.p);
    if (close < 0 || close > this.end) close = this.end;
    const out = Buffer.allocUnsafe((close - this.p + 1) >> 1);
    let n = 0;
    let hi = -1;
    for (let i = this.p; i < close; i++) {
      const c = b[i];
      if (isWs(c)) continue;
      const d = HEX[c] < 0 ? 0 : HEX[c]; // (a stray letter counts as 0)
      if (hi < 0) hi = d;
      else {
        out[n++] = (hi << 4) | d;
        hi = -1;
      }
    }
    if (hi >= 0) out[n++] = hi << 4;
    this.p = close + 1;
    return out.subarray(0, n);
  }

  readArray() {
    const out = [];
    for (;;) {
      this.skip();
      if (this.p >= this.end) return out;
      if (this.b[this.p] === 0x5d) {
        this.p++;
        return out;
      }
      const v = this.next();
      if (v === undefined) return out;
      if (v && v.op !== undefined && v.op === '') continue;
      out.push(v);
    }
  }

  readDict() {
    const out = {};
    for (;;) {
      this.skip();
      if (this.p >= this.end) return out;
      if (this.b[this.p] === 0x3e && this.b[this.p + 1] === 0x3e) {
        this.p += 2;
        return out;
      }
      const key = this.next();
      if (key === undefined) return out;
      if (!key || key.name === undefined) continue; // junk: skip it
      out[key.name] = this.next();
    }
  }
}

// ---------- filters ----------

function inflate(data) {
  try {
    return zlib.inflateSync(data, { maxOutputLength: MAX_STREAM });
  } catch {
    // a stream cut short, or with a bad checksum: take what comes out
    try {
      return zlib.inflateSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: MAX_STREAM });
    } catch {
      try {
        return zlib.inflateRawSync(data.subarray(2), { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: MAX_STREAM });
      } catch {
        throw new PdfError('bad flate stream');
      }
    }
  }
}

// PNG predictors (rows with a filter byte each), used with Flate.
function unpredict(data, parms) {
  const predictor = parms?.Predictor || 1;
  if (predictor < 10) return data;
  const colors = parms.Colors || 1;
  const bpc = parms.BitsPerComponent || 8;
  const columns = parms.Columns || 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  const out = Buffer.alloc(Math.floor(data.length / (rowLen + 1)) * rowLen);
  let prev = Buffer.alloc(rowLen);
  for (let r = 0, i = 0; i + rowLen < data.length + 1 && r * rowLen < out.length; r++) {
    const type = data[i++];
    const row = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let x = 0; x < rowLen; x++) {
      const raw = data[i + x] || 0;
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev[x];
      const ul = x >= bpp ? prev[x - bpp] : 0;
      let v;
      if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      } else v = raw;
      row[x] = v & 0xff;
    }
    i += rowLen;
    prev = row;
  }
  return out;
}

function asciiHex(data) {
  const s = data.toString('latin1').replace(/[^0-9a-fA-F>]/g, '');
  const end = s.indexOf('>');
  let hex = end >= 0 ? s.slice(0, end) : s;
  if (hex.length % 2) hex += '0';
  return Buffer.from(hex, 'hex');
}

function ascii85(data) {
  const s = data.toString('latin1').replace(/\s/g, '').replace(/^<~/, '');
  const end = s.indexOf('~>');
  const t = end >= 0 ? s.slice(0, end) : s;
  const out = [];
  let group = [];
  for (const ch of t) {
    if (ch === 'z' && !group.length) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const v = ch.charCodeAt(0) - 33;
    if (v < 0 || v > 84) continue;
    group.push(v);
    if (group.length === 5) {
      let n = 0;
      for (const g of group) n = n * 85 + g;
      out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      group = [];
    }
  }
  if (group.length) {
    const len = group.length;
    while (group.length < 5) group.push(84);
    let n = 0;
    for (const g of group) n = n * 85 + g;
    const bytes = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    out.push(...bytes.slice(0, len - 1));
  }
  return Buffer.from(out);
}

function runLength(data) {
  const out = [];
  for (let i = 0; i < data.length; ) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]);
    } else {
      const v = data[i++];
      for (let k = 0; k < 257 - n; k++) out.push(v);
    }
  }
  return Buffer.from(out);
}

// ---------- encryption (opened with the empty password) ----------

const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

function rc4(key, data) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

function aesCbc(key, data) {
  if (data.length < 32 || data.length % 16) return Buffer.alloc(0);
  const d = crypto.createDecipheriv(key.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc', key, data.subarray(0, 16));
  try {
    return Buffer.concat([d.update(data.subarray(16)), d.final()]);
  } catch {
    // (padding that doesn't check out: the wrong key, or a sloppy writer)
    const raw = crypto.createDecipheriv(key.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc', key, data.subarray(0, 16));
    raw.setAutoPadding(false);
    return Buffer.concat([raw.update(data.subarray(16)), raw.final()]);
  }
}

const bytesOf = (v) => (v && v.str ? v.str : Buffer.alloc(0));

// The hash of PDF 2.0 (revision 6), for the empty password.
function hash2B(password, salt, udata) {
  let k = crypto.createHash('sha256').update(Buffer.concat([password, salt, udata])).digest();
  for (let i = 0; ; i++) {
    const k1 = Buffer.concat(Array(64).fill(Buffer.concat([password, k, udata])));
    const c = crypto.createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32));
    c.setAutoPadding(false);
    const e = Buffer.concat([c.update(k1), c.final()]);
    let sum = 0;
    for (let j = 0; j < 16; j++) sum += e[j];
    k = crypto.createHash(['sha256', 'sha384', 'sha512'][sum % 3]).update(e).digest();
    if (i >= 63 && e[e.length - 1] <= i - 31) break;
  }
  return k.subarray(0, 32);
}

// What to decrypt objects with: (objNum, gen, data) -> data, or null when a
// password is needed.
function decrypter(enc, id0) {
  const V = enc.V || 0;
  const R = enc.R || 2;
  const O = bytesOf(enc.O);
  const U = bytesOf(enc.U);
  const cfm = enc.CF?.StdCF?.CFM?.name || (V >= 4 ? 'AESV2' : 'V2');
  if (R >= 5) {
    // AES-256: the file key is in /UE, under a key made from the password
    const keySalt = U.subarray(40, 48);
    const validSalt = U.subarray(32, 40);
    const empty = Buffer.alloc(0);
    const check = R === 5 ? crypto.createHash('sha256').update(Buffer.concat([empty, validSalt])).digest() : hash2B(empty, validSalt, empty);
    if (!check.equals(U.subarray(0, 32))) return null;
    const ik = R === 5 ? crypto.createHash('sha256').update(Buffer.concat([empty, keySalt])).digest() : hash2B(empty, keySalt, empty);
    const d = crypto.createDecipheriv('aes-256-cbc', ik, Buffer.alloc(16));
    d.setAutoPadding(false);
    const fileKey = Buffer.concat([d.update(bytesOf(enc.UE)), d.final()]);
    return (num, gen, data) => aesCbc(fileKey, data);
  }
  const len = R === 2 ? 5 : Math.min(16, Math.max(5, (enc.Length || 40) / 8));
  const p = Buffer.alloc(4);
  p.writeInt32LE(enc.P | 0);
  const parts = [PAD, O.subarray(0, 32), p, id0];
  if (R >= 4 && enc.EncryptMetadata === false) parts.push(Buffer.from([255, 255, 255, 255]));
  let key = crypto.createHash('md5').update(Buffer.concat(parts)).digest().subarray(0, len);
  if (R >= 3) for (let i = 0; i < 50; i++) key = crypto.createHash('md5').update(key).digest().subarray(0, len);
  // is the empty password the user's? (the U entry says)
  let ok;
  if (R === 2) ok = rc4(key, PAD).equals(U.subarray(0, 32));
  else {
    let x = rc4(key, crypto.createHash('md5').update(Buffer.concat([PAD, id0])).digest());
    for (let i = 1; i <= 19; i++) x = rc4(Buffer.from(key.map((b) => b ^ i)), x);
    ok = x.subarray(0, 16).equals(U.subarray(0, 16));
  }
  if (!ok) return null;
  const aes = cfm === 'AESV2';
  return (num, gen, data) => {
    const extra = Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]);
    const k = crypto.createHash('md5').update(Buffer.concat([key, extra, aes ? Buffer.from('sAlT') : Buffer.alloc(0)])).digest().subarray(0, Math.min(16, len + 5));
    return aes ? aesCbc(k, data) : rc4(k, data);
  };
}

// ---------- the document ----------

class Doc {
  constructor(buf) {
    this.buf = buf;
    this.objects = new Map(); // num -> { start, end, gen } (raw) or { value }
    this.cache = new Map();
    this.decrypt = null;
    this.scan();
  }

  // Every "n g obj" in the file (later ones replace earlier: updates), and
  // the objects packed in object streams.
  scan() {
    const s = this.buf.toString('latin1');
    const re = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
    let m;
    const found = [];
    while ((m = re.exec(s))) {
      if (m.index > 0 && !isWs(this.buf[m.index - 1]) && this.buf[m.index - 1] !== 0x3e && this.buf[m.index - 1] !== 0x5d) continue;
      found.push({ num: Number(m[1]), gen: Number(m[2]), start: m.index + m[0].length });
    }
    for (const f of found) this.objects.set(f.num, f);
    this.s = s;
    // the trailer (the last one), or the cross-reference stream's dictionary
    const t = s.lastIndexOf('trailer');
    let trailer = null;
    if (t >= 0) {
      const lx = new Lexer(this.buf, t + 7);
      const v = lx.next();
      if (v && typeof v === 'object' && !Array.isArray(v) && v.name === undefined) trailer = v;
    }
    if (!trailer || !trailer.Root) {
      for (const f of found.slice().reverse()) {
        const v = this.raw(f.num);
        if (v?.dict?.Type?.name === 'XRef') {
          trailer = { ...v.dict, ...(trailer || {}) };
          break;
        }
      }
    }
    this.trailer = trailer || {};
    if (this.trailer.Encrypt) {
      this.encrypted = true;
      const encRef = this.trailer.Encrypt;
      const enc = this.resolve(encRef);
      this.encryptNum = encRef?.ref;
      const id0 = bytesOf(Array.isArray(this.trailer.ID) ? this.trailer.ID[0] : null);
      if (enc?.Filter?.name !== 'Standard') this.needsPassword = true;
      else {
        this.decrypt = decrypter(enc, id0);
        if (!this.decrypt) this.needsPassword = true;
      }
      this.cache.clear();
    }
    // objects in object streams (only where the file has no plain one)
    for (const f of found) {
      const v = this.raw(f.num);
      if (v?.dict?.Type?.name !== 'ObjStm') continue;
      let data;
      try {
        data = this.streamData(f.num);
      } catch {
        continue;
      }
      const n = v.dict.N || 0;
      const first = v.dict.First || 0;
      const lx = new Lexer(data);
      const index = [];
      for (let i = 0; i < n; i++) {
        const num = lx.next(false);
        const off = lx.next(false);
        if (typeof num !== 'number' || typeof off !== 'number') break;
        index.push([num, off]);
      }
      for (const [num, off] of index) {
        if (this.objects.has(num) && this.objects.get(num).start !== undefined) continue;
        try {
          const ol = new Lexer(data, first + off);
          this.objects.set(num, { value: ol.next() });
        } catch {
          // a damaged entry: skip it
        }
      }
    }
  }

  // An object as { value } or, for a stream, { dict, dataStart, dataEnd }.
  raw(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    const o = this.objects.get(num);
    let out = null;
    if (o) {
      if (o.value !== undefined) out = { value: o.value };
      else {
        const lx = new Lexer(this.buf, o.start);
        const v = lx.next();
        lx.skip();
        // a stream follows its dictionary
        if (v && typeof v === 'object' && !Array.isArray(v) && this.buf.toString('latin1', lx.p, lx.p + 6) === 'stream') {
          let p = lx.p + 6;
          if (this.buf[p] === 0x0d) p++;
          if (this.buf[p] === 0x0a) p++;
          let end = -1;
          const len = typeof v.Length === 'number' ? v.Length : typeof v.Length?.ref === 'number' ? this.resolve(v.Length) : null;
          if (typeof len === 'number' && len >= 0 && p + len <= this.buf.length) {
            const after = this.buf.toString('latin1', p + len, Math.min(this.buf.length, p + len + 20));
            if (/^\s*endstream/.test(after)) end = p + len;
          }
          if (end < 0) {
            end = this.s.indexOf('endstream', p);
            if (end < 0) end = this.buf.length;
            if (this.buf[end - 1] === 0x0a) end--;
            if (this.buf[end - 1] === 0x0d) end--;
          }
          out = { dict: v, dataStart: p, dataEnd: end, gen: o.gen };
        } else out = { value: v };
      }
    }
    this.cache.set(num, out);
    return out;
  }

  resolve(v, depth = 0) {
    while (v && typeof v === 'object' && typeof v.ref === 'number' && depth++ < 32) {
      const r = this.raw(v.ref);
      if (!r) return null;
      v = r.dict || r.value;
    }
    return v;
  }

  // A stream's bytes, decrypted and decoded.
  streamData(num) {
    const r = this.raw(num);
    if (!r?.dict) return Buffer.alloc(0);
    let data = this.buf.subarray(r.dataStart, r.dataEnd);
    const type = r.dict.Type?.name;
    if (this.decrypt && type !== 'XRef' && num !== this.encryptNum) data = this.decrypt(num, r.gen || 0, data);
    let filters = this.resolve(r.dict.Filter);
    let parms = this.resolve(r.dict.DecodeParms);
    if (!Array.isArray(filters)) filters = filters ? [filters] : [];
    if (!Array.isArray(parms)) parms = [parms];
    filters.forEach((f, i) => {
      const name = this.resolve(f)?.name;
      const p = this.resolve(parms[i]);
      if (name === 'FlateDecode' || name === 'Fl') data = unpredict(inflate(data), p);
      else if (name === 'ASCIIHexDecode' || name === 'AHx') data = asciiHex(data);
      else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data);
      else if (name === 'RunLengthDecode' || name === 'RL') data = runLength(data);
      else if (name === 'Crypt') {
        // (an identity crypt filter: nothing to do)
      } else throw new PdfError(`filter ${name}`);
    });
    return data;
  }

  // The streams a value refers to (one ref or an array of refs), joined.
  contents(v, depth = 0) {
    const list = Array.isArray(v) ? v : [v];
    const bufs = [];
    if (depth > 8) return Buffer.alloc(0);
    for (const item of list) {
      const ref = Array.isArray(this.resolve(item)) ? null : item;
      if (ref?.ref === undefined) {
        const inner = this.resolve(item);
        if (Array.isArray(inner)) bufs.push(this.contents(inner, depth + 1));
        continue;
      }
      try {
        bufs.push(this.streamData(ref.ref), Buffer.from('\n'));
      } catch {
        // a stream we can't decode: the rest of the page still counts
      }
    }
    return Buffer.concat(bufs);
  }

  // The pages, in order, each { dict, resources }.
  pages() {
    const out = [];
    const seen = new Set();
    const walk = (node, inherited, depth) => {
      if (!node || depth > 64 || out.length >= MAX_PAGES) return;
      const kids = this.resolve(node.Kids);
      const resources = this.resolve(node.Resources) || inherited;
      if (Array.isArray(kids)) {
        for (const k of kids) {
          if (k?.ref !== undefined) {
            if (seen.has(k.ref)) continue;
            seen.add(k.ref);
          }
          walk(this.resolve(k), resources, depth + 1);
        }
      } else if (node.Type?.name === 'Page' || node.Contents) out.push({ dict: node, resources });
    };
    const root = this.resolve(this.trailer.Root);
    walk(this.resolve(root?.Pages), null, 0);
    if (!out.length) {
      // no usable page tree: every page object, in the order of their numbers
      const nums = [...this.objects.keys()].sort((a, b) => a - b);
      for (const n of nums) {
        const r = this.raw(n);
        const d = r?.dict || r?.value;
        if (d && typeof d === 'object' && d.Type?.name === 'Page') out.push({ dict: d, resources: this.resolve(d.Resources) });
        if (out.length >= MAX_PAGES) break;
      }
    }
    return out;
  }
}

// ---------- fonts ----------

const GLYPHS = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", quoteright: '’', quoteleft: '‘',
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '−', period: '.', slash: '/', colon: ':', semicolon: ';',
  less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_',
  grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', bullet: '•', endash: '–', emdash: '—', quotedblleft: '“', quotedblright: '”',
  quotesinglbase: '‚', quotedblbase: '„', ellipsis: '…', dagger: '†', daggerdbl: '‡', trademark: '™', copyright: '©', registered: '®', degree: '°',
  euro: '€', sterling: '£', yen: '¥', cent: '¢', section: '§', paragraph: '¶', periodcentered: '·', guillemotleft: '«', guillemotright: '»',
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', nbspace: ' ', sfthyphen: '-', multiply: '×', divide: '÷', plusminus: '±', mu: 'µ',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  gbreve: 'ğ', Gbreve: 'Ğ', dotlessi: 'ı', Idotaccent: 'İ', Idot: 'İ', scedilla: 'ş', Scedilla: 'Ş', ccedilla: 'ç', Ccedilla: 'Ç',
  odieresis: 'ö', Odieresis: 'Ö', udieresis: 'ü', Udieresis: 'Ü', adieresis: 'ä', Adieresis: 'Ä', edieresis: 'ë', idieresis: 'ï',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  agrave: 'à', egrave: 'è', igrave: 'ì', ograve: 'ò', ugrave: 'ù', Agrave: 'À', Egrave: 'È', acircumflex: 'â', ecircumflex: 'ê',
  icircumflex: 'î', ocircumflex: 'ô', ucircumflex: 'û', Acircumflex: 'Â', Ecircumflex: 'Ê', Icircumflex: 'Î', Ocircumflex: 'Ô', Ucircumflex: 'Û',
  atilde: 'ã', ntilde: 'ñ', otilde: 'õ', Atilde: 'Ã', Ntilde: 'Ñ', Otilde: 'Õ', aring: 'å', Aring: 'Å', ae: 'æ', AE: 'Æ', oslash: 'ø', Oslash: 'Ø',
  germandbls: 'ß', oe: 'œ', OE: 'Œ', scaron: 'š', Scaron: 'Š', zcaron: 'ž', Zcaron: 'Ž', ydieresis: 'ÿ', Ydieresis: 'Ÿ', yacute: 'ý', Yacute: 'Ý',
  exclamdown: '¡', questiondown: '¿', ordfeminine: 'ª', ordmasculine: 'º', onehalf: '½', onequarter: '¼', threequarters: '¾', florin: 'ƒ',
};

function glyphChar(name) {
  if (GLYPHS[name] !== undefined) return GLYPHS[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  let m = /^uni([0-9A-Fa-f]{4,})$/.exec(name);
  if (m) {
    const chars = [];
    for (let i = 0; i + 4 <= m[1].length; i += 4) chars.push(parseInt(m[1].slice(i, i + 4), 16));
    return String.fromCharCode(...chars);
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  const base = name.split('.')[0];
  if (base !== name) return glyphChar(base);
  return '';
}

const DECODERS = {};
function byteTable(encoding) {
  if (DECODERS[encoding]) return DECODERS[encoding];
  const label = encoding === 'MacRomanEncoding' ? 'macintosh' : 'windows-1252';
  const dec = new TextDecoder(label);
  const table = [];
  for (let i = 0; i < 256; i++) table.push(i < 32 ? '' : dec.decode(new Uint8Array([i])));
  // (StandardEncoding differs from WinAnsi in a few quotes; close enough for text)
  DECODERS[encoding] = table;
  return table;
}

// A ToUnicode CMap: code (as a number) -> text, and the code lengths in bytes.
function parseCMap(data) {
  const s = data.toString('latin1');
  const map = new Map();
  const lengths = new Set();
  const hexes = (str) => [...str.matchAll(/<([0-9A-Fa-f\s]*)>/g)].map((m) => m[1].replace(/\s/g, ''));
  const utf16 = (hex) => {
    if (!hex) return '';
    if (hex.length % 4) hex = hex.padStart(Math.ceil(hex.length / 4) * 4, '0');
    const units = [];
    for (let i = 0; i < hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
    return String.fromCharCode(...units);
  };
  for (const block of s.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const h of hexes(block[1])) lengths.add(Math.max(1, h.length / 2));
  }
  for (const block of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const h = hexes(block[1]);
    for (let i = 0; i + 1 < h.length; i += 2) {
      lengths.add(Math.max(1, h[i].length / 2));
      map.set(parseInt(h[i], 16), utf16(h[i + 1]));
    }
  }
  for (const block of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1];
    const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]*)>|\[([^\]]*)\])/g;
    let m;
    while ((m = re.exec(body))) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 65535);
      lengths.add(Math.max(1, m[1].length / 2));
      if (m[3] !== undefined) {
        const dst = m[3];
        // the last code unit counts up through the range
        const head = dst.length > 4 ? dst.slice(0, -4) : '';
        const last = parseInt(dst.slice(-4) || '0', 16);
        for (let c = lo; c <= hi; c++) map.set(c, utf16(head) + String.fromCharCode(last + (c - lo)));
      } else {
        hexes(`${m[4]}`).forEach((d, i) => {
          if (lo + i <= hi) map.set(lo + i, utf16(d));
        });
      }
    }
  }
  return { map, lengths: [...lengths].sort((a, b) => a - b) };
}

// A font as the page uses it: decode(bytes) -> [{ text, code, width }].
function loadFont(doc, ref) {
  const font = doc.resolve(ref);
  if (!font || typeof font !== 'object') return null;
  const subtype = font.Subtype?.name;
  let cmap = null;
  if (font.ToUnicode?.ref !== undefined) {
    try {
      cmap = parseCMap(doc.streamData(font.ToUnicode.ref));
    } catch {
      cmap = null;
    }
  }
  if (subtype === 'Type0') {
    // composite: two-byte codes (Identity-H) unless the CMap says otherwise
    const desc = doc.resolve(doc.resolve(font.DescendantFonts)?.[0]) || {};
    const dw = typeof desc.DW === 'number' ? desc.DW : 1000;
    const widths = new Map();
    const w = doc.resolve(desc.W);
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; ) {
        const first = doc.resolve(w[i]);
        const second = doc.resolve(w[i + 1]);
        if (Array.isArray(second)) {
          second.forEach((v, k) => widths.set(first + k, doc.resolve(v)));
          i += 2;
        } else {
          const ww = doc.resolve(w[i + 2]);
          for (let c = first; c <= second && c - first < 65536; c++) widths.set(c, ww);
          i += 3;
        }
      }
    }
    const encName = font.Encoding?.name || '';
    const bytes = cmap?.lengths.length === 1 ? cmap.lengths[0] : encName.startsWith('Identity') || !cmap ? 2 : null;
    return {
      vertical: /-V$/.test(encName),
      decode(buf) {
        const out = [];
        for (let i = 0; i < buf.length; ) {
          let n = bytes;
          if (!n) {
            // codes of mixed lengths: the shortest that's in the map
            n = cmap.lengths.find((len) => i + len <= buf.length && cmap.map.has(buf.readUIntBE(i, len))) || cmap.lengths[cmap.lengths.length - 1];
          }
          n = Math.min(n, buf.length - i);
          const code = buf.readUIntBE(i, n);
          i += n;
          out.push({ text: cmap?.map.get(code) ?? '', code, width: widths.get(code) ?? dw });
        }
        return out;
      },
    };
  }
  // simple fonts: one byte a code
  const enc = doc.resolve(font.Encoding);
  let base = enc?.name || doc.resolve(enc?.BaseEncoding)?.name || 'WinAnsiEncoding';
  if (base === 'StandardEncoding' || base === 'PDFDocEncoding') base = 'WinAnsiEncoding';
  const table = byteTable(base).slice();
  const diffs = doc.resolve(enc?.Differences);
  if (Array.isArray(diffs)) {
    let code = 0;
    for (const d of diffs) {
      const v = doc.resolve(d);
      if (typeof v === 'number') code = v;
      else if (v?.name !== undefined) table[code++] = glyphChar(v.name);
    }
  }
  const first = typeof font.FirstChar === 'number' ? font.FirstChar : 0;
  const widthsArr = doc.resolve(font.Widths);
  const missing = doc.resolve(doc.resolve(font.FontDescriptor)?.MissingWidth) || 0;
  const type3 = subtype === 'Type3';
  const fm = type3 ? doc.resolve(font.FontMatrix) : null;
  const scale = type3 && Array.isArray(fm) ? fm[0] * 1000 : 1;
  return {
    decode(buf) {
      const out = [];
      for (const code of buf) {
        const w = Array.isArray(widthsArr) ? doc.resolve(widthsArr[code - first]) : undefined;
        out.push({ text: cmap?.map.get(code) ?? table[code] ?? '', code, width: (typeof w === 'number' ? w : missing || 500) * scale });
      }
      return out;
    },
  };
}

// ---------- reading a page ----------

function pageText(doc, content, resources, depth = 0) {
  const lx = new Lexer(content);
  const fonts = new Map();
  const fontRes = doc.resolve(resources?.Font) || {};
  const xobjects = doc.resolve(resources?.XObject) || {};
  const fontOf = (name) => {
    if (!fonts.has(name)) fonts.set(name, fontRes[name] ? loadFont(doc, fontRes[name]) : null);
    return fonts.get(name);
  };
  let out = '';
  let stack = [];
  let font = null;
  let size = 12;
  let charSpace = 0;
  let wordSpace = 0;
  let hScale = 1;
  let leading = 0;
  let tm = [1, 0, 0, 1, 0, 0];
  let lm = [1, 0, 0, 1, 0, 0];
  let lastY = null;
  let lastEnd = null;
  let lastSize = 12;
  const moveLine = (tx, ty) => {
    lm = [lm[0], lm[1], lm[2], lm[3], lm[4] + tx * lm[0] + ty * lm[2], lm[5] + tx * lm[1] + ty * lm[3]];
    tm = lm.slice();
  };
  const show = (str) => {
    if (!font) return;
    const scaleY = Math.hypot(tm[2], tm[3]) || 1;
    const fs = Math.abs(size * scaleY) || 1;
    const x = tm[4];
    const y = tm[5];
    if (lastY !== null) {
      if (Math.abs(y - lastY) > Math.max(fs, lastSize) * 0.5) {
        out += Math.abs(y - lastY) > Math.max(fs, lastSize) * 2.2 ? '\n\n' : '\n';
      } else if (lastEnd !== null && x - lastEnd > fs * 0.18 && !/\s$/.test(out)) out += ' ';
    }
    let text = '';
    let advance = 0;
    for (const g of font.decode(str)) {
      text += g.text;
      advance += (g.width / 1000) * size + charSpace + (g.code === 32 && g.text === ' ' ? wordSpace : 0);
    }
    out += text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + advance * hScale * tm[0], tm[5] + advance * hScale * tm[1]];
    lastEnd = tm[4];
    lastY = y;
    lastSize = fs;
  };
  for (;;) {
    const t = lx.next(false);
    if (t === undefined) break;
    if (!t || t.op === undefined) {
      stack.push(t);
      if (stack.length > 64) stack = stack.slice(-16);
      continue;
    }
    const op = t.op;
    const a = stack;
    stack = [];
    switch (op) {
      case 'BT':
        tm = [1, 0, 0, 1, 0, 0];
        lm = [1, 0, 0, 1, 0, 0];
        break;
      case 'Tf':
        font = fontOf(a[a.length - 2]?.name);
        size = typeof a[a.length - 1] === 'number' ? a[a.length - 1] : size;
        break;
      case 'Tc':
        charSpace = Number(a[0]) || 0;
        break;
      case 'Tw':
        wordSpace = Number(a[0]) || 0;
        break;
      case 'Tz':
        hScale = (Number(a[0]) || 100) / 100;
        break;
      case 'TL':
        leading = Number(a[0]) || 0;
        break;
      case 'Td':
        moveLine(Number(a[0]) || 0, Number(a[1]) || 0);
        break;
      case 'TD':
        leading = -(Number(a[1]) || 0);
        moveLine(Number(a[0]) || 0, Number(a[1]) || 0);
        break;
      case 'Tm':
        if (a.length >= 6) {
          lm = a.slice(-6).map((v) => Number(v) || 0);
          tm = lm.slice();
        }
        break;
      case 'T*':
        moveLine(0, -leading);
        break;
      case 'Tj':
        if (a[a.length - 1]?.str) show(a[a.length - 1].str);
        break;
      case "'":
        moveLine(0, -leading);
        if (a[a.length - 1]?.str) show(a[a.length - 1].str);
        break;
      case '"':
        wordSpace = Number(a[0]) || 0;
        charSpace = Number(a[1]) || 0;
        moveLine(0, -leading);
        if (a[2]?.str) show(a[2].str);
        break;
      case 'TJ': {
        const arr = a[a.length - 1];
        if (!Array.isArray(arr)) break;
        for (const item of arr) {
          if (item?.str) show(item.str);
          else if (typeof item === 'number') {
            const dx = (-item / 1000) * size * hScale;
            tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + dx * tm[0], tm[5] + dx * tm[1]];
          }
        }
        break;
      }
      case 'Do': {
        // a form: its own content, with its own resources
        if (depth > 3) break;
        const ref = xobjects[a[a.length - 1]?.name];
        const x = doc.resolve(ref);
        if (ref?.ref === undefined || x?.Subtype?.name !== 'Form') break;
        try {
          const inner = pageText(doc, doc.streamData(ref.ref), doc.resolve(x.Resources) || resources, depth + 1);
          if (inner.trim()) out += (out && !/\n$/.test(out) ? '\n' : '') + inner;
          lastY = null;
        } catch {
          // a form we can't read
        }
        break;
      }
      case 'BI': {
        // an inline image: skip its bytes up to "EI"
        const s = content.toString('latin1', lx.p);
        const m = /\sID\s/.exec(s);
        if (!m) break;
        const from = lx.p + m.index + m[0].length;
        const e = content.toString('latin1', from).search(/\sEI(\s|$)/);
        lx.p = e < 0 ? content.length : from + e + 3;
        break;
      }
      default:
        break;
    }
  }
  return out;
}

const tidy = (text) => text.replace(/[ \t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();

export function pdfText(buf, { maxPages = MAX_PAGES, maxChars = MAX_CHARS, deadline = Date.now() + 20_000 } = {}) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (data.toString('latin1', 0, 1024).indexOf('%PDF-') < 0) throw new PdfError('not a PDF');
  const doc = new Doc(data);
  const result = { text: '', pages: 0, textPages: 0, encrypted: Boolean(doc.encrypted), needsPassword: Boolean(doc.needsPassword), scanned: false };
  if (doc.needsPassword) return result;
  const pages = doc.pages();
  result.pages = pages.length;
  const parts = [];
  let chars = 0;
  for (const [i, page] of pages.slice(0, maxPages).entries()) {
    if (Date.now() > deadline || chars > maxChars) {
      parts.push(`[Pages ${i + 1}–${pages.length}: not read, the PDF is too long]`);
      break;
    }
    let text = '';
    try {
      text = tidy(pageText(doc, doc.contents(page.dict.Contents), page.resources));
    } catch {
      text = '';
    }
    if (text) result.textPages++;
    chars += text.length;
    parts.push(`[Page ${i + 1}]\n${text || '(no text on this page)'}`);
  }
  result.text = parts.join('\n\n');
  result.scanned = pages.length > 0 && result.textPages === 0;
  return result;
}

// A thread per PDF, given up on after the reading's own time and a little
// more; one that wants too much memory stops alone, not the app.
const THREAD_MS = 30_000;
export function readPdf(buf, { maxPages = MAX_PAGES, maxChars = MAX_CHARS } = {}) {
  return new Promise((resolve, reject) => {
    const bytes = new Uint8Array(buf); // (a copy, handed over to the thread)
    let settled = false;
    const end = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      w.terminate().catch(() => {});
      fn(v);
    };
    const w = new Worker(new URL('./pdf-worker.js', import.meta.url), {
      workerData: { bytes, maxPages, maxChars, ms: 20_000 },
      transferList: [bytes.buffer],
      resourceLimits: { maxOldGenerationSizeMb: 768 },
    });
    const limit = setTimeout(() => end(reject, new PdfError('the PDF took too long to read')), THREAD_MS);
    w.once('message', (m) => (m.error ? end(reject, new PdfError(m.error)) : end(resolve, m.result)));
    w.once('error', (err) => end(reject, new PdfError(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'the PDF is too big to read' : err.message)));
    w.once('exit', () => end(reject, new PdfError('the PDF reader stopped')));
  });
}
