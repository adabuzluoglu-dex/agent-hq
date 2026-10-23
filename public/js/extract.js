// Turning any file into something an agent can read. Shared by the server
// (Node) and the web version (browser). Zip handling needs fflate's
// unzipSync, passed in by the caller: an npm import on the server, a CDN
// script in the browser.
import { fileKind } from './models.js';

// A zip is read in memory only (nothing is written to disk), within these
// limits so a "zip bomb" can't eat all the memory.
export const ZIP_LIMITS = { entries: 500, entryBytes: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 };

export function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const isPdf = (b) => ascii(b, 0, 5) === '%PDF-';
export const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);

function ascii(b, from, to) {
  return String.fromCharCode(...b.subarray(from, to));
}

// True when the start of the file reads as text (no NUL bytes, few control characters).
export function looksLikeText(b) {
  const sample = b.subarray(0, 8192);
  if (!sample.length) return true;
  let control = 0;
  for (const c of sample) {
    if (c === 0) return false;
    if (c < 9 || (c > 13 && c < 32)) control++;
  }
  return control / sample.length < 0.02;
}

// UTF-8 (with or without BOM) or UTF-16 with BOM; anything else is read as
// Windows-1252, the usual encoding of older Windows text files.
export function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

function xmlDecode(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

// Text of Word/PowerPoint/OpenDocument XML: paragraph ends become new lines.
function xmlText(xml) {
  return xmlDecode(
    xml
      .replace(/<(w:tab|text:tab)\/>/g, '\t')
      .replace(/<\/(w:p|a:p|text:p|text:h)>|<(w:br|text:line-break)\/>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const byNumber = (a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] || 0) - Number(b.match(/(\d+)\.xml$/)?.[1] || 0);

// Excel: rows of cells separated by tabs, one block per sheet.
function xlsxText(files) {
  const read = (p) => (files[p] ? decodeText(files[p]) : '');
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlDecode(m[1].replace(/<[^>]+>/g, '')));
  const sheetNames = [...read('xl/workbook.xml').matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => xmlDecode(m[1]));
  const sheets = Object.keys(files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p)).sort(byNumber);
  return sheets
    .map((p, i) => {
      const rows = [...read(p).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
        [...row[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
          .map(([, attrs, inner = '']) => {
            const value = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner.replace(/<[^>]+>/g, '');
            return / t="s"/.test(attrs) ? shared[Number(value)] ?? '' : xmlDecode(value);
          })
          .join('\t'),
      );
      return `[Sheet: ${sheetNames[i] || i + 1}]\n${rows.join('\n')}`;
    })
    .join('\n\n');
}

// Text of an Office (docx/xlsx/pptx) or OpenDocument (odt/ods/odp) file.
export function officeText(name, bytes, unzipSync) {
  const ext = name.toLowerCase().split('.').pop();
  const files = unzipSync(bytes, { filter: (f) => /\.xml$/.test(f.name) && f.originalSize < ZIP_LIMITS.entryBytes });
  if (ext === 'docx') return xmlText(decodeText(files['word/document.xml'] || new Uint8Array()));
  if (ext === 'xlsx') return xlsxText(files);
  if (ext === 'pptx') {
    return Object.keys(files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
      .sort(byNumber)
      .map((p, i) => `[Slide ${i + 1}]\n${xmlText(decodeText(files[p]))}`)
      .join('\n\n');
  }
  return xmlText(decodeText(files['content.xml'] || new Uint8Array())); // OpenDocument
}

// The files inside a zip, each with the kind it reads as. Folders, macOS
// metadata and anything over the limits are skipped and reported.
export function readZip(bytes, unzipSync) {
  const skipped = [];
  let count = 0;
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (f.name.endsWith('/') || f.name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(f.name)) return false;
      if (++count > ZIP_LIMITS.entries) return skipped.push({ path: f.name, size: f.originalSize, reason: 'too many files in the zip' }) && false;
      if (f.originalSize > ZIP_LIMITS.entryBytes || total + f.originalSize > ZIP_LIMITS.totalBytes) {
        return skipped.push({ path: f.name, size: f.originalSize, reason: 'too large' }) && false;
      }
      total += f.originalSize;
      return true;
    },
  });
  const entries = Object.entries(files).map(([path, data]) => ({ path, size: data.length, kind: kindOf(path, data), bytes: data }));
  return { entries, skipped };
}

// What a file really is: by name first, then by its content.
export function kindOf(name, bytes) {
  const kind = fileKind(name);
  if (kind === 'image') return imageType(bytes) ? 'image' : 'other';
  if (kind === 'pdf') return isPdf(bytes) ? 'pdf' : 'other';
  if (kind === 'office' || kind === 'archive') return isZip(bytes) ? kind : 'other';
  if (kind === 'text') return 'text';
  if (imageType(bytes)) return 'image';
  if (isPdf(bytes)) return 'pdf';
  return looksLikeText(bytes) ? 'text' : 'other';
}

export function sizeLabel(bytes) {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// A short description of a file the agent can't open, so it at least knows it's there.
export function binaryNote(name, size) {
  const ext = name.includes('.') ? name.toLowerCase().split('.').pop() : '';
  const hint = {
    heic: 'an iPhone/iPad photo in HEIC format; ask the user to export it as JPG to share the picture',
    rar: 'a RAR archive; ask the user to re-pack it as .zip',
    '7z': 'a 7-Zip archive; ask the user to re-pack it as .zip',
    exe: 'a Windows program',
    msi: 'a Windows installer',
    mp3: 'an audio file',
    wav: 'an audio file',
    m4a: 'an audio file',
    mp4: 'a video file',
    mov: 'a video file',
    doc: 'an old Word document; ask the user to save it as .docx',
    xls: 'an old Excel workbook; ask the user to save it as .xlsx',
    ppt: 'an old PowerPoint file; ask the user to save it as .pptx',
  }[ext];
  return `${sizeLabel(size)}, ${hint || 'a file whose contents can\'t be read as text or images'}`;
}
