// Reads one PDF off the main thread for readPdf() (pdf.js), then ends.
import { parentPort, workerData } from 'node:worker_threads';
import { pdfText } from './pdf.js';

const { bytes, maxPages, maxChars, ms } = workerData;
try {
  const result = pdfText(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { maxPages, maxChars, deadline: Date.now() + ms });
  parentPort.postMessage({ result });
} catch (err) {
  parentPort.postMessage({ error: String(err?.message || err).slice(0, 200) });
}
