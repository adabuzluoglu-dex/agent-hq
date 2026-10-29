import fs from 'node:fs';
import path from 'node:path';

// The team library: documents every agent can read and write, so what one
// agent learns (a product list, a style guide, research) helps the others.
// Plain files in data/library/, plus index.json with who wrote what.
const MAX_DOC_BYTES = 200 * 1024;
const MAX_DOCS = 300;
const READ_CHARS = 30_000;

// Letters (any language), digits, spaces and . _ - only.
export function docName(raw) {
  let name = path.basename(String(raw || '')).normalize('NFC').replace(/[^\p{L}\p{N}._\- ]+/gu, '_').replace(/[. ]+$/, '').trim().slice(0, 80);
  if (!name || name.startsWith('.')) name = `doc${name}`;
  if (!path.extname(name)) name += '.md';
  return name;
}

export class Library {
  constructor(dir) {
    this.dir = dir;
  }

  indexFile() {
    return path.join(this.dir, 'index.json');
  }

  index() {
    try {
      return JSON.parse(fs.readFileSync(this.indexFile(), 'utf8'));
    } catch {
      return {};
    }
  }

  saveIndex(index) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.indexFile(), JSON.stringify(index, null, 1));
  }

  list() {
    let names = [];
    try {
      names = fs.readdirSync(this.dir).filter((n) => n !== 'index.json' && !n.endsWith('.tmp'));
    } catch {
      return [];
    }
    const index = this.index();
    const out = [];
    for (const name of names) {
      try {
        const st = fs.statSync(path.join(this.dir, name));
        if (st.isFile()) out.push({ name, size: st.size, updated: st.mtimeMs, by: index[name]?.by || '' });
      } catch {
        // removed meanwhile
      }
    }
    return out.sort((a, b) => b.updated - a.updated);
  }

  // Only names that exist in the folder can be read, so no path tricks.
  find(raw) {
    const wanted = String(raw || '');
    const docs = this.list();
    return docs.find((d) => d.name === wanted) || docs.find((d) => d.name === docName(wanted)) ||
      docs.find((d) => d.name.toLocaleLowerCase() === docName(wanted).toLocaleLowerCase()) || null;
  }

  read(raw) {
    const doc = this.find(raw);
    if (!doc) return null;
    return { ...doc, content: fs.readFileSync(path.join(this.dir, doc.name), 'utf8') };
  }

  write(raw, content, { by = 'you', append = false } = {}) {
    const existing = this.find(raw);
    const name = existing?.name || docName(raw);
    let body = String(content ?? '');
    if (append && existing) body = `${fs.readFileSync(path.join(this.dir, name), 'utf8').trimEnd()}\n\n${body}`;
    if (Buffer.byteLength(body) > MAX_DOC_BYTES) throw new Error(`The document is too large (max ${MAX_DOC_BYTES / 1024} KB)`);
    if (!existing && this.list().length >= MAX_DOCS) throw new Error(`The library is full (${MAX_DOCS} documents). Remove some first.`);
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, name), body);
    const index = this.index();
    index[name] = { by };
    this.saveIndex(index);
    return { name, size: Buffer.byteLength(body) };
  }

  remove(raw) {
    const doc = this.find(raw);
    if (!doc) return false;
    fs.rmSync(path.join(this.dir, doc.name), { force: true });
    const index = this.index();
    delete index[doc.name];
    this.saveIndex(index);
    return true;
  }

  // Documents containing all the words, with a snippet around the first hit.
  search(query, limit = 10) {
    const words = String(query || '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits = [];
    for (const doc of this.list()) {
      let text;
      try {
        text = fs.readFileSync(path.join(this.dir, doc.name), 'utf8');
      } catch {
        continue;
      }
      const lower = text.toLocaleLowerCase();
      const nameHit = words.every((w) => doc.name.toLocaleLowerCase().includes(w));
      if (!nameHit && !words.every((w) => lower.includes(w))) continue;
      const at = Math.max(0, lower.indexOf(words[0]));
      hits.push({ name: doc.name, snippet: text.slice(Math.max(0, at - 120), at + 280).replace(/\s+/g, ' ').trim() });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  readForAgent(raw) {
    const doc = this.read(raw);
    if (!doc) {
      const names = this.list().map((d) => d.name);
      throw new Error(`No document named "${raw}". The library has: ${names.slice(0, 40).join(', ') || 'no documents yet'}`);
    }
    const clipped = doc.content.length > READ_CHARS ? `${doc.content.slice(0, READ_CHARS)}\n…[the rest is cut off]` : doc.content;
    return `# ${doc.name}${doc.by ? ` (last written by ${doc.by})` : ''}\n\n${clipped}`;
  }
}
