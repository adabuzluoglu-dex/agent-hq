import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileKind } from '../public/js/models.js';

// Files the user gives an agent. The agent gets all of them with every task.
// Stored as data/uploads/<agent>/<id>--<name>.

export const LIMITS = { image: 5 * 1024 * 1024, pdf: 20 * 1024 * 1024, text: 1024 * 1024 };
export const MAX_FILES = 12;
const MAX_TEXT_CHARS = 150_000;

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };

// The real image format, from the file's first bytes (names can lie: iPad
// photos are often HEIC whatever they're called).
function imageExt(data) {
  if (data[0] === 0xff && data[1] === 0xd8) return 'jpg';
  if (data.subarray(0, 4).toString('hex') === '89504e47') return 'png';
  if (data.subarray(0, 3).toString('ascii') === 'GIF') return 'gif';
  if (data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function safeName(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\- ]+/g, '_').trim().slice(0, 100);
  return base && !base.startsWith('.') ? base : `file${base}`;
}

function parse(fileName) {
  const sep = fileName.indexOf('--');
  if (sep < 0) return null;
  const name = fileName.slice(sep + 2);
  return { id: fileName.slice(0, sep), name, kind: fileKind(name), ext: name.toLowerCase().split('.').pop() };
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

// body: { name, data } where data is base64. Throws Error with a message for the user.
export async function saveUpload(dir, agentId, body) {
  let name = safeName(body.name);
  const kind = fileKind(name);
  if (!kind) throw new Error(`${name}: this file type isn't supported. Use PDF, JPG/PNG images, or text files.`);
  const data = Buffer.from(String(body.data || ''), 'base64');
  if (!data.length) throw new Error(`${name} is empty.`);
  if (kind === 'image') {
    const ext = imageExt(data);
    if (!ext) throw new Error(`${name}: this image format isn't supported here. Use JPG, PNG, GIF or WebP (on iPad, set Camera › Formats to "Most Compatible").`);
    name = name.replace(/\.[^.]+$/, '') + '.' + ext;
  }
  if (kind === 'pdf' && data.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error(`${name} isn't a valid PDF.`);
  if (data.length > LIMITS[kind]) throw new Error(`${name} is too big (max ${LIMITS[kind] / 1024 / 1024} MB for this kind of file).`);
  if ((await listUploads(dir, agentId)).length >= MAX_FILES) throw new Error(`An agent can have at most ${MAX_FILES} files. Remove one first.`);
  const id = crypto.randomUUID().slice(0, 8);
  await fs.mkdir(path.join(dir, agentId), { recursive: true });
  await fs.writeFile(path.join(dir, agentId, `${id}--${name}`), data);
  return { id, name, kind, size: data.length, createdAt: Date.now() };
}

export async function deleteUpload(dir, agentId, id) {
  const found = await findFile(dir, agentId, id);
  if (found) await fs.unlink(found.file);
  return Boolean(found);
}

// For the file viewer: text as text, images as a data URL.
export async function readUpload(dir, agentId, id) {
  const found = await findFile(dir, agentId, id);
  if (!found) return null;
  const data = await fs.readFile(found.file);
  if (found.kind === 'text') return { name: found.name, kind: 'text', text: data.toString('utf8') };
  if (found.kind === 'image') return { name: found.name, kind: 'image', dataUrl: `data:${MIME[found.ext]};base64,${data.toString('base64')}` };
  return { name: found.name, kind: found.kind };
}

// Everything an agent gets with a task.
export async function loadAttachments(dir, agentId) {
  const out = [];
  for (const meta of await listUploads(dir, agentId)) {
    const found = await findFile(dir, agentId, meta.id);
    const data = await fs.readFile(found.file);
    if (meta.kind === 'text') {
      const text = data.toString('utf8');
      out.push({ name: meta.name, kind: 'text', text: text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n…[cut off]` : text });
    } else {
      out.push({ name: meta.name, kind: meta.kind, mime: MIME[found.ext], base64: data.toString('base64') });
    }
  }
  return out;
}

// The text part of a prompt that lists the attached files.
export function attachmentText(files) {
  if (!files.length) return '';
  const parts = files.map((f) =>
    f.kind === 'text' ? `<file name="${f.name}">\n${f.text}\n</file>` : `- ${f.name} (${f.kind === 'pdf' ? 'PDF document' : 'image'}, attached)`,
  );
  return `\n\nFiles the user gave you to work with (use them whenever they're relevant):\n${parts.join('\n')}`;
}
