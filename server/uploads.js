import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync } from 'fflate';
import { fileKind } from '../public/js/models.js';
import { binaryNote, decodeText, imageType, kindOf, officeText, readZip, sizeLabel } from '../public/js/extract.js';
import { readPdf } from './pdf.js';

// Files the user gives an agent: any type, zips included. The agent gets all
// of them with every task. Stored as data/uploads/<agent>/<id>--<name>.

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_FILES = 20;
// What one task can carry to the AI. Claude reads images up to 5 MB and
// requests up to 32 MB, so binaries are budgeted below that.
const MAX_TEXT_CHARS = 150_000; // per file
const MAX_TOTAL_TEXT = 600_000; // per task
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_BINARY_BYTES = 22 * 1024 * 1024; // images + PDFs per task
const MAX_IMAGES = 20;

const EXT_OF_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

// Letters, digits and . _ - and spaces only; no trailing dots or spaces
// (Windows refuses those).
function safeName(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\- ]+/g, '_').replace(/[. ]+$/, '').trim().slice(0, 100);
  return base && !base.startsWith('.') ? base : `file${base}`;
}

function parse(fileName) {
  const sep = fileName.indexOf('--');
  if (sep < 0) return null;
  const name = fileName.slice(sep + 2);
  return { id: fileName.slice(0, sep), name, kind: fileKind(name) };
}

export async function listUploads(dir, agentId) {
  const folder = path.join(dir, agentId);
  let names = [];
  try {
    names = await fs.readdir(folder);
  } catch {
    return [];
  }
  const out = [];
  for (const fileName of names) {
    const meta = parse(fileName);
    if (!meta) continue;
    const st = await fs.stat(path.join(folder, fileName));
    out.push({ id: meta.id, name: meta.name, kind: meta.kind, size: st.size, createdAt: st.mtimeMs });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

async function findFile(dir, agentId, id) {
  const names = await fs.readdir(path.join(dir, agentId)).catch(() => []);
  const fileName = names.find((n) => parse(n)?.id === id);
  return fileName ? { ...parse(fileName), file: path.join(dir, agentId, fileName) } : null;
}

// Saves an uploaded file (raw bytes). Throws an Error with a message for the user.
export async function saveUpload(dir, agentId, rawName, data) {
  let name = safeName(rawName);
  if (!data.length) throw new Error(`${name} is empty.`);
  if (data.length > MAX_FILE_BYTES) throw new Error(`${name} is too big (max ${sizeLabel(MAX_FILE_BYTES)}).`);
  if ((await listUploads(dir, agentId)).length >= MAX_FILES) throw new Error(`An agent can have at most ${MAX_FILES} files. Remove one first.`);
  // A photo's name can lie about its format; name it by what it really is.
  const type = imageType(data);
  if (type) {
    const ext = name.includes('.') ? name.toLowerCase().split('.').pop() : '';
    const matches = type === 'image/jpeg' ? ext === 'jpg' || ext === 'jpeg' : ext === EXT_OF_TYPE[type];
    if (!matches) name = `${ext ? name.slice(0, -ext.length - 1) : name}.${EXT_OF_TYPE[type]}`;
  }
  const id = crypto.randomUUID().slice(0, 8);
  await fs.mkdir(path.join(dir, agentId), { recursive: true });
  await fs.writeFile(path.join(dir, agentId, `${id}--${name}`), data);
  return { id, name, kind: fileKind(name), size: data.length, createdAt: Date.now() };
}

export async function deleteUpload(dir, agentId, id) {
  const found = await findFile(dir, agentId, id);
  if (found) await fs.unlink(found.file);
  return Boolean(found);
}

// ---------- reading files for the agent ----------

const clipText = (text) => (text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n…[the rest is cut off]` : text);

// One file (or one entry of a zip) as the pieces an agent can use:
// { kind: 'text', text } | { kind: 'image', mime, data } | { kind: 'pdf', data } | { kind: 'listed', note }
async function digestOne(name, data) {
  const kind = kindOf(name, data);
  try {
    if (kind === 'text') return [{ name, kind: 'text', text: clipText(decodeText(data)) }];
    if (kind === 'image') {
      if (data.length > MAX_IMAGE_BYTES) return [{ name, kind: 'listed', note: `${sizeLabel(data.length)} image, too large to show the AI (max ${sizeLabel(MAX_IMAGE_BYTES)})` }];
      return [{ name, kind: 'image', mime: imageType(data), data }];
    }
    if (kind === 'pdf') return await pdfParts(name, data);
    if (kind === 'office') return [{ name, kind: 'text', text: clipText(officeText(name, data, unzipSync)) }];
    if (kind === 'archive') {
      const { entries, skipped } = readZip(data, unzipSync);
      const listing = entries.map((e) => `${e.path} (${sizeLabel(e.size)})`).concat(skipped.map((s) => `${s.path} (${sizeLabel(s.size)}, skipped: ${s.reason})`));
      const parts = [{ name, kind: 'text', text: `Contents of this zip (${entries.length + skipped.length} files):\n${listing.join('\n')}` }];
      for (const e of entries) parts.push(...(e.kind === 'archive' ? [{ name: `${name}/${e.path}`, kind: 'listed', note: 'a zip inside the zip; not opened' }] : await digestOne(`${name}/${e.path}`, e.bytes)));
      return parts;
    }
  } catch {
    return [{ name, kind: 'listed', note: `${sizeLabel(data.length)}, couldn't be opened (the file may be damaged or password-protected)` }];
  }
  return [{ name, kind: 'listed', note: binaryNote(name, data.length) }];
}

// A PDF as its text, page by page (server/pdf.js): the local models can't open PDFs themselves.
async function pdfParts(name, data) {
  if (data.length > MAX_PDF_BYTES) return [{ name, kind: 'listed', note: `${sizeLabel(data.length)} PDF, too large to read (max ${sizeLabel(MAX_PDF_BYTES)})` }];
  const r = await readPdf(data);
  if (r.needsPassword) return [{ name, kind: 'listed', note: 'a PDF that needs a password to open: open it, print it to a new PDF ("Microsoft Print to PDF") and add that one' }];
  if (r.scanned) return [{ name, kind: 'listed', note: `a scanned PDF of ${r.pages} page${r.pages === 1 ? '' : 's'}: its pages are pictures, there is no text in it to read` }];
  return [{ name, kind: 'text', text: clipText(`(A PDF of ${r.pages} page${r.pages === 1 ? '' : 's'}${r.textPages < r.pages ? `; ${r.pages - r.textPages} of them scanned, without text` : ''})\n\n${r.text}`) }];
}

// Zips and office files take a while to unpack, so results are kept until the file changes.
const digestCache = new Map();
async function digest(file, name) {
  const st = await fs.stat(file);
  const key = `${file}:${st.mtimeMs}:${st.size}`;
  if (!digestCache.has(key)) {
    for (const k of digestCache.keys()) if (k.startsWith(`${file}:`)) digestCache.delete(k);
    digestCache.set(key, digestOne(name, await fs.readFile(file)));
  }
  return digestCache.get(key);
}

// For the file viewer: images as a data URL, everything else as readable text.
export async function readUpload(dir, agentId, id) {
  const found = await findFile(dir, agentId, id);
  if (!found) return null;
  const parts = await digest(found.file, found.name);
  if (parts.length === 1 && parts[0].kind === 'image') return { name: found.name, kind: 'image', dataUrl: `data:${parts[0].mime};base64,${parts[0].data.toString('base64')}` };
  if (parts.length === 1 && parts[0].kind === 'pdf') return { name: found.name, kind: 'pdf' };
  if (parts.length === 1 && parts[0].kind === 'listed') return { name: found.name, kind: 'other', note: parts[0].note };
  const text = parts
    .map((p) => (p.kind === 'text' ? (parts.length > 1 ? `── ${p.name} ──\n${p.text}` : p.text) : `── ${p.name} ──\n(${p.kind === 'listed' ? p.note : `${p.kind}, the agent sees it directly`})`))
    .join('\n\n');
  return { name: found.name, kind: 'text', text: text.slice(0, 200_000), truncated: text.length > 200_000 };
}

// Everything an agent gets with a task, within the per-task budget.
// Returns [{ name, kind: 'text'|'image'|'pdf'|'listed', text?, mime?, base64?, note? }].
export async function loadAttachments(dir, agentId) {
  const out = [];
  let textChars = 0;
  let binaryBytes = 0;
  let images = 0;
  for (const meta of await listUploads(dir, agentId)) {
    const found = await findFile(dir, agentId, meta.id);
    for (const part of await digest(found.file, found.name)) {
      if (part.kind === 'text') {
        if (textChars + part.text.length > MAX_TOTAL_TEXT) {
          out.push({ name: part.name, kind: 'listed', note: 'text not included this time: the files together have too much text' });
          continue;
        }
        textChars += part.text.length;
        out.push(part);
      } else if (part.kind === 'image' || part.kind === 'pdf') {
        if (binaryBytes + part.data.length > MAX_BINARY_BYTES || (part.kind === 'image' && images >= MAX_IMAGES)) {
          out.push({ name: part.name, kind: 'listed', note: `${part.kind === 'pdf' ? 'PDF' : 'image'} not included this time: the files together are too large` });
          continue;
        }
        binaryBytes += part.data.length;
        if (part.kind === 'image') images++;
        out.push({ name: part.name, kind: part.kind, mime: part.mime, base64: part.data.toString('base64') });
      } else out.push(part);
    }
  }
  return out;
}

// The text part of a prompt that lists the attached files.
export function attachmentText(files) {
  if (!files.length) return '';
  const parts = files.map((f) => {
    if (f.kind === 'text') return `<file name="${f.name}">\n${f.text}\n</file>`;
    if (f.kind === 'listed') return `- ${f.name}: ${f.note}`;
    return `- ${f.name} (${f.kind === 'pdf' ? 'PDF document' : 'image'}, attached)`;
  });
  return `\n\nFiles the user gave you to work with (use them whenever they're relevant):\n${parts.join('\n')}`;
}
