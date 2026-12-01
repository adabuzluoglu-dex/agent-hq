// A model file brought into Ollama: a .gguf file (the way Hugging Face, LM
// Studio and others keep their models) becomes an Ollama model the team can
// use, without downloading it again.
//
// The way Ollama's API asks for it:
//   1. the file comes in (from the browser on this PC) and is kept in
//      data/imports while its SHA-256 is worked out; a GGUF file starts with
//      the four letters "GGUF", anything else is refused at once
//   2. HEAD /api/blobs/sha256:<hex>: does Ollama have it already? If not,
//      POST /api/blobs/sha256:<hex> with the file (201: it has it now)
//   3. POST /api/create { model, files: { "<file>.gguf": "sha256:<hex>" } }:
//      Ollama reads it ("parsing GGUF") and writes the model ("success")
//   4. the copy in data/imports is deleted (Ollama keeps its own)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export class ImportError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = String(detail || '').slice(0, 300);
  }
}

const QUANT = /^(.*?)[-_.]((?:i?q\d[\w]*)|f16|f32|bf16)$/i;
const clean = (s) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 60);

// A name for it in Ollama, from its file's name: the quantization at the end
// becomes the tag (Qwen2.5-7B-Instruct-Q4_K_M.gguf -> qwen2.5-7b-instruct:q4_k_m).
export function modelNameFor(filename) {
  const base = path.basename(String(filename || '').replace(/\\/g, '/')).replace(/\.gguf$/i, '');
  const m = QUANT.exec(base);
  const name = clean(m ? m[1] : base) || 'imported-model';
  const tag = m ? clean(m[2]) : '';
  return tag ? `${name}:${tag}` : name;
}

// Ollama's names: model, or model:tag (lowercase letters, digits, . _ -).
export function goodModelName(name) {
  return /^[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9][a-z0-9._-]{0,79})?$/.test(String(name || ''));
}

// The file's name as Ollama is told it (its extension says what it is).
export function blobFileName(filename) {
  const base = path.basename(String(filename || '').replace(/\\/g, '/')).replace(/\.gguf$/i, '');
  return `${base.replace(/[^\w.-]+/g, '_').slice(0, 100) || 'model'}.gguf`;
}

// The upload, into a file in `dir`: { file, bytes, sha256 }. Refused (and
// nothing kept) when it doesn't start with "GGUF" or is bigger than maxBytes.
export async function receiveFile(stream, dir, { maxBytes = 300 * 1024 ** 3, onBytes = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `import-${crypto.randomUUID().slice(0, 8)}.gguf.part`);
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  let head = Buffer.alloc(0);
  const check = new Transform({
    transform(chunk, _encoding, done) {
      if (head.length < 4) {
        head = Buffer.concat([head, chunk.subarray(0, 4 - head.length)]);
        if (head.length >= 4 && head.toString('latin1') !== 'GGUF') return done(new ImportError('models.import.notGguf'));
      }
      bytes += chunk.length;
      if (bytes > maxBytes) return done(new ImportError('models.import.tooBig'));
      hash.update(chunk);
      onBytes?.(bytes);
      done(null, chunk);
    },
  });
  try {
    await pipeline(stream, check, fs.createWriteStream(file));
    if (bytes < 64 || head.toString('latin1') !== 'GGUF') throw new ImportError('models.import.notGguf');
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw err instanceof ImportError ? err : new ImportError('models.import.failed', err?.message);
  }
  return { file, bytes, sha256: hash.digest('hex') };
}

// What Ollama said, as one line.
async function said(res) {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text).error || text;
  } catch {
    return text;
  }
}

// Into Ollama at `base`: the file as a blob, then the model made from it.
// onStatus gets { phase: 'sending' | 'creating', status }.
export async function createInOllama({ base, file, sha256, name, filename, onStatus = null, signal = undefined }) {
  if (!goodModelName(name)) throw new ImportError('models.import.badName');
  const digest = `sha256:${sha256}`;
  let has = false;
  try {
    has = (await fetch(`${base}/api/blobs/${digest}`, { method: 'HEAD', signal })).status === 200;
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ImportError('models.import.noOllama', err?.message);
  }
  if (!has) {
    onStatus?.({ phase: 'sending' });
    const res = await fetch(`${base}/api/blobs/${digest}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: fs.createReadStream(file),
      duplex: 'half',
      signal,
    });
    if (res.status !== 201 && res.status !== 200) throw new ImportError('models.import.ollamaRefused', `${res.status} ${await said(res)}`);
  }
  onStatus?.({ phase: 'creating', status: '' });
  const res = await fetch(`${base}/api/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: name, files: { [blobFileName(filename)]: digest }, stream: true }),
    signal,
  });
  if (!res.ok) {
    const why = await said(res);
    // (an Ollama from before models could be made from files)
    throw new ImportError(/modelfile|path.*required|unknown field|neither/i.test(why) ? 'models.import.oldOllama' : 'models.import.ollamaRefused', `${res.status} ${why}`);
  }
  let success = false;
  let buf = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.error) throw new ImportError('models.import.ollamaRefused', j.error);
      if (j.status) onStatus?.({ phase: 'creating', status: String(j.status).slice(0, 120) });
      if (j.status === 'success') success = true;
    }
  }
  if (buf.trim()) {
    try {
      const j = JSON.parse(buf);
      if (j.error) throw new ImportError('models.import.ollamaRefused', j.error);
      if (j.status === 'success') success = true;
    } catch (err) {
      if (err instanceof ImportError) throw err;
    }
  }
  if (!success) throw new ImportError('models.import.ollamaRefused', 'Ollama did not say it was done');
  return { model: name };
}
