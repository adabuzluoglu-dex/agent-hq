// Reads one document at a time for the documents folder (documents.js), off
// the main thread: a big PDF takes a moment, and the app keeps answering
// meanwhile. In: { id, file, kind, name }. Out: { id, text, pages, note }.
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { unzipSync } from 'fflate';
import { decodeText, officeText } from '../public/js/extract.js';
import { articleText } from './bunker/text.js';
import { pdfText } from './pdf.js';

function read({ file, kind, name }) {
  const data = fs.readFileSync(file);
  if (kind === 'pdf') {
    const r = pdfText(data, { deadline: Date.now() + 45_000 });
    if (r.needsPassword) return { text: '', pages: 0, note: 'password' };
    if (r.scanned) return { text: '', pages: r.pages, note: 'scanned' };
    return { text: r.text, pages: r.pages, note: r.textPages < r.pages ? 'partly-scanned' : '' };
  }
  if (kind === 'office') {
    const text = officeText(name, data, unzipSync);
    const slides = (text.match(/^\[Slide \d+\]$/gm) || []).length;
    return { text, pages: slides, note: '' };
  }
  if (kind === 'html') return { text: articleText(decodeText(data)).text, pages: 0, note: '' };
  return { text: decodeText(data), pages: 0, note: '' };
}

parentPort.on('message', (msg) => {
  try {
    parentPort.postMessage({ id: msg.id, ...read(msg) });
  } catch (err) {
    parentPort.postMessage({ id: msg.id, text: '', pages: 0, note: 'unreadable', error: String(err?.message || err).slice(0, 200) });
  }
});
