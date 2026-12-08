// Any AI model, from wherever it is. What the user typed or pasted (in the
// Local AI page's box, or `agent pull ...` on the command line) becomes
// something Ollama can download or take in:
//
//   qwen3:8b, llama3.2, user/model              Ollama's library
//   hf.co/user/repo  hf.co/user/repo:Q4_K_M     Hugging Face: Ollama downloads it from there
//   https://huggingface.co/user/repo            ... the same, from its link
//   https://huggingface.co/user/repo/blob/main/Model-Q4_K_M.gguf   ... that size of it
//   https://ollama.com/library/qwen3:8b         a model's page on Ollama's site
//   ollama run qwen3:8b                         a command copied from a model's page
//   https://example.com/some-model.gguf         any .gguf file on the web: Agent HQ
//                                               downloads it, then imports it (importer.js)
//   C:\models\x.gguf  ~/models/x.gguf           a file on this PC: imported from where it is
//
// And the Hugging Face search for models made for local AI (GGUF files),
// with the sizes ("quantizations") each one comes in.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ImportError, modelNameFor, receiveFile } from './importer.js';

const HF = 'https://huggingface.co';
// what Ollama's API takes as a model's name (the same rule as index.js)
export const goodPullName = (m) => /^[\w.:/-]{1,120}$/.test(m) && !m.includes('..');
// a size of a GGUF model at the end of its file's name: Q4_K_M, IQ3_XXS, UD-Q4_K_XL, F16, BF16...
const QUANT_AT_END = /[-_.]((?:ud-)?(?:i?q\d[a-z0-9_]*|f16|f32|bf16|mxfp4))$/i;
const PART = /-\d{5}-of-\d{5}$/i; // a model split into several files: Model-Q4_K_M-00001-of-00003.gguf

// The size in a GGUF file's name (Qwen3-4B-Q4_K_M.gguf -> Q4_K_M), or ''.
export function quantOf(filename) {
  const base = path.posix.basename(String(filename || '').replace(/\\/g, '/')).replace(/\.gguf$/i, '').replace(PART, '');
  const m = QUANT_AT_END.exec(base);
  return m ? m[1].toUpperCase() : '';
}

const HF_REPO = /^[\w.-]{1,96}\/[\w.-]{1,96}$/;

// What the input is: { kind: 'ollama', model } (Ollama downloads it),
// { kind: 'url', url, name, file } (a .gguf on the web), { kind: 'file',
// path, name } (a .gguf on this PC), or { kind: 'bad', error }.
export function resolveModelRef(input, { home = os.homedir() } = {}) {
  let s = String(input || '').trim().replace(/^["']+|["']+$/g, '').trim();
  // (a command copied from a model's page: "ollama run hf.co/... --verbose", "agent pull ...")
  const command = /^(?:ollama|agent)\s+(?:run|pull)\s+(\S+)/i.exec(s);
  if (command) s = command[1].replace(/^["']+|["']+$/g, '');
  if (!s) return { kind: 'bad', error: 'any.empty' };

  // a file on this PC
  if (/\.gguf$/i.test(s) && !/^(?:https?:\/\/|(?:www\.)?(?:huggingface\.co|hf\.co|ollama\.com)\/)/i.test(s)) {
    const p = s.startsWith('~') ? path.join(home, s.slice(1)) : s;
    if (path.isAbsolute(p) || /^[a-z]:[\\/]/i.test(p)) return { kind: 'file', path: p, name: modelNameFor(p) };
    return { kind: 'bad', error: 'any.fullPath' }; // (where it is, from the top: C:\... or /home/...)
  }

  // a link
  if (/^https?:\/\//i.test(s) || /^(?:www\.)?(?:huggingface\.co|hf\.co|ollama\.com)\//i.test(s)) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
      return { kind: 'bad', error: 'any.badLink' };
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    if (host === 'huggingface.co' || host === 'hf.co') {
      // (an hf.co name typed without https://: hf.co/user/repo:Q4_K_M)
      const tagged = /^([\w.-]+)\/([\w.-]+?)(?::([\w.-]+))?$/.exec(parts.slice(0, 2).join('/'));
      if (!tagged || ['datasets', 'spaces', 'docs', 'models', 'api'].includes(parts[0])) return { kind: 'bad', error: 'any.hfNotModel' };
      const repo = `${tagged[1]}/${tagged[2]}`;
      if (!HF_REPO.test(repo)) return { kind: 'bad', error: 'any.badLink' };
      if (tagged[3]) return ollamaRef(`hf.co/${repo}:${tagged[3]}`);
      const [, , mode, , ...rest] = parts;
      const file = rest.join('/');
      // a file of it: that size (or, when its name doesn't say a size, the file itself)
      if ((mode === 'blob' || mode === 'resolve') && /\.gguf$/i.test(file)) {
        const quant = quantOf(file);
        if (quant) return ollamaRef(`hf.co/${repo}:${quant}`);
        return { kind: 'url', url: `${HF}/${repo}/resolve/${parts[3] || 'main'}/${rest.map(encodeURIComponent).join('/')}`, name: modelNameFor(file), file: path.posix.basename(file) };
      }
      // a folder of one size: .../tree/main/Q4_K_M
      if (mode === 'tree' && rest.length) {
        const quant = quantOf(`x-${rest[rest.length - 1]}`);
        if (quant) return ollamaRef(`hf.co/${repo}:${quant}`);
      }
      return ollamaRef(`hf.co/${repo}`);
    }
    if (host === 'ollama.com' || host === 'registry.ollama.ai') {
      // ollama.com/library/qwen3:8b, ollama.com/library/qwen3/tags, ollama.com/user/model
      const [first, second] = parts;
      if (!first || ['search', 'download', 'blog', 'models', 'public', 'settings'].includes(first)) return { kind: 'bad', error: 'any.notAModel' };
      return ollamaRef(first === 'library' ? second || '' : second ? `${first}/${second}` : first);
    }
    if (host === 'modelscope.cn' || host === 'www.modelscope.cn') {
      const [first, user, repo] = parts;
      if (first === 'models' && user && repo) return ollamaRef(`modelscope.cn/${user}/${repo}`);
      return { kind: 'bad', error: 'any.notAModel' };
    }
    if (/\.gguf$/i.test(u.pathname)) {
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'bad', error: 'any.badLink' };
      const file = path.posix.basename(decodeURIComponent(u.pathname));
      return { kind: 'url', url: u.href, name: modelNameFor(file), file };
    }
    return { kind: 'bad', error: 'any.notAModel' };
  }

  // hf.co/user/repo:Q4 or huggingface.co/user/repo typed without https://
  if (/^(?:hf\.co|huggingface\.co)\//i.test(s)) return resolveModelRef(`https://${s}`, { home });
  return ollamaRef(s);
}

function ollamaRef(model) {
  // Ollama's own names are lowercase; Hugging Face's keep their letters
  const m = /^(hf\.co|modelscope\.cn)\//i.test(model) ? model.replace(/^hf\.co/i, 'hf.co').replace(/^modelscope\.cn/i, 'modelscope.cn') : model.toLowerCase();
  if (!goodPullName(m) || /^[/:.]|[/:]$/.test(m)) return { kind: 'bad', error: 'any.badName' };
  return { kind: 'ollama', model: m };
}

// ---------- Hugging Face ----------

async function hfGet(pathname, { signal, fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(`${HF}${pathname}`, { headers: { Accept: 'application/json', 'User-Agent': 'AgentHQ' }, signal: signal || AbortSignal.timeout(20_000) });
  } catch (err) {
    throw Object.assign(new Error('any.hfUnreachable'), { detail: String(err?.cause?.code || err?.message || '') });
  }
  if (res.status === 404) throw new Error('any.hfNotFound');
  if (!res.ok) throw Object.assign(new Error('any.hfFailed'), { detail: `HTTP ${res.status}` });
  return res.json();
}

// The models on Hugging Face for local AI that match the words, the most
// downloaded first: [{ id, downloads, likes, updated, task, gated }].
export async function searchHf(query, { limit = 20, signal, fetchImpl } = {}) {
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) return [];
  const params = new URLSearchParams({ search: q, filter: 'gguf', sort: 'downloads', direction: '-1', limit: String(Math.min(50, Math.max(1, limit))) });
  const list = await hfGet(`/api/models?${params}`, { signal, fetchImpl });
  return (Array.isArray(list) ? list : []).filter((m) => m && HF_REPO.test(m.id || '')).map((m) => ({
    id: m.id,
    model: `hf.co/${m.id}`,
    downloads: Number(m.downloads) || 0,
    likes: Number(m.likes) || 0,
    updated: m.lastModified || m.createdAt || '',
    task: m.pipeline_tag || '',
    gated: Boolean(m.gated),
  }));
}

// The sizes one Hugging Face model comes in: { id, quants: [{ quant, model,
// bytes, files, file }], params, context, arch, vision }. A size split into
// several files is one entry (files > 1).
export async function hfModelFiles(id, { signal, fetchImpl } = {}) {
  if (!HF_REPO.test(String(id || ''))) throw new Error('any.badName');
  const m = await hfGet(`/api/models/${id}?blobs=true`, { signal, fetchImpl });
  const sizes = new Map();
  let vision = false;
  for (const f of m.siblings || []) {
    const name = String(f.rfilename || '');
    if (!/\.gguf$/i.test(name)) continue;
    if (/mmproj/i.test(name)) {
      vision = true; // (the part that reads images)
      continue;
    }
    const quant = quantOf(name) || name.replace(/\.gguf$/i, '');
    const s = sizes.get(quant) || { quant, model: `hf.co/${id}:${quant}`, bytes: 0, files: 0, file: name };
    s.bytes += Number(f.size || f.lfs?.size) || 0;
    s.files += 1;
    if (name < s.file) s.file = name;
    sizes.set(quant, s);
  }
  return {
    id,
    quants: [...sizes.values()].sort((a, b) => a.bytes - b.bytes),
    params: Number(m.gguf?.total) || 0,
    context: Number(m.gguf?.context_length) || 0,
    arch: String(m.gguf?.architecture || ''),
    vision,
    gated: Boolean(m.gated),
  };
}

// ---------- a .gguf from the web, or from this PC ----------

// A .gguf file on the web, downloaded into `dir`: { file, bytes, sha256 }
// (receiveFile refuses it at once when it isn't a GGUF file).
export async function downloadGguf(url, dir, { onBytes = null, onTotal = null, signal, fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { headers: { 'User-Agent': 'AgentHQ' }, redirect: 'follow', signal });
  } catch (err) {
    if (signal?.aborted) throw new ImportError('any.cancelled');
    throw new ImportError('any.downloadFailed', err?.cause?.code || err?.message);
  }
  if (!res.ok || !res.body) throw new ImportError(res.status === 401 || res.status === 403 ? 'any.gated' : 'any.downloadFailed', `HTTP ${res.status}`);
  onTotal?.(Number(res.headers.get('content-length')) || 0);
  try {
    return await receiveFile(Readable.fromWeb(res.body), dir, { onBytes });
  } catch (err) {
    if (signal?.aborted) throw new ImportError('any.cancelled');
    throw err;
  }
}

// A .gguf file on this PC, read where it is (no copy): { file, bytes, sha256 }.
export async function hashGguf(file, { onBytes = null, onTotal = null, signal } = {}) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    throw new ImportError('any.noFile', file);
  }
  if (!st.isFile()) throw new ImportError('any.noFile', file);
  onTotal?.(st.size);
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(4);
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  if (head.toString('latin1') !== 'GGUF') throw new ImportError('models.import.notGguf');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) {
    if (signal?.aborted) throw new ImportError('any.cancelled');
    hash.update(chunk);
    bytes += chunk.length;
    onBytes?.(bytes);
  }
  return { file, bytes, sha256: hash.digest('hex') };
}
