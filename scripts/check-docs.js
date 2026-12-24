// Checks of reading PDFs (server/pdf.js) and of the documents folder
// (server/documents.js). The PDFs are made here, byte by byte, so every way
// a PDF can hold its text is covered without any file from outside.
// Run by `npm run check`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { pdfText, readPdf } from '../server/pdf.js';
import { MAX_GIVEN, STAGED_BOX, attachmentText, filesForAi, listUploads, loadAttachments, moveUploads, pruneBoxes, pruneStaged, readUpload, saveUpload } from '../server/uploads.js';
import { Runtime } from '../server/runtime.js';
import { Documents, splitParts, snippetOf } from '../server/documents.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// ---------- making PDFs ----------

// objects: [{ dict: 'string of the dict', stream?: Buffer }] numbered from 1; root is the catalog's number
function pdf(objects, { root = 1, trailerExtra = '', noTrailer = false } = {}) {
  const parts = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let size = parts[0].length;
  objects.forEach((o, i) => {
    offsets.push(size);
    const head = Buffer.from(`${i + 1} 0 obj\n${o.dict}${o.stream ? `\nstream\n` : ''}`, 'latin1');
    const tail = Buffer.from(`${o.stream ? '\nendstream' : ''}\nendobj\n`, 'latin1');
    const chunk = o.stream ? Buffer.concat([head, o.stream, tail]) : Buffer.concat([head, tail]);
    parts.push(chunk);
    size += chunk.length;
  });
  if (!noTrailer) {
    const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R ${trailerExtra}>>\nstartxref\n${size}\n%%EOF\n`, 'latin1'));
  }
  return Buffer.concat(parts);
}
const flate = (s) => zlib.deflateSync(Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1'));
const streamObj = (extra, data, compress = true) => {
  const body = compress ? flate(data) : Buffer.from(data, 'latin1');
  return { dict: `<< /Length ${body.length}${compress ? ' /Filter /FlateDecode' : ''} ${extra}>>`, stream: body };
};
const pageTree = (contents, fonts, extraRes = '') => [
  { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
  { dict: `<< /Type /Pages /Kids [${contents.map((_, i) => `${3 + i} 0 R`).join(' ')}] /Count ${contents.length} >>` },
  ...contents.map((_, i) => ({ dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << ${fonts} >> ${extraRes}>> /Contents ${3 + contents.length + i} 0 R >>` })),
];

// 1. a standard font, plain 8-bit text, a TJ with a word gap, two lines, a Differences entry
{
  const content = 'BT /F1 12 Tf 72 760 Td (Invoice INV-42  Total: 1,250.00 EUR) Tj 0 -16 Td [(Caf) 0 (\\351 cr\\350me)] TJ 0 -16 Td [(Hello) -600 (World)] TJ 0 -16 Td (Price: \\200 9 \\201) Tj ET';
  const objs = [
    ...pageTree([content], '/F1 5 0 R'),
    streamObj('', content),
  ];
  objs.splice(4, 0, { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [129 /gbreve] >> >>' });
  // (objects: 1 catalog, 2 pages, 3 page, 4 content… fix the order: content is 4, font 5)
  const fixed = [objs[0], objs[1], { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>' }, streamObj('', content), objs[4]];
  const r = pdfText(pdf(fixed));
  ok(r.pages === 1 && r.textPages === 1, 'a simple PDF: one page with text');
  ok(r.text.includes('Invoice INV-42') && r.text.includes('1,250.00 EUR'), `plain text comes through (${JSON.stringify(r.text.slice(0, 80))})`);
  ok(r.text.includes('Café crème'), 'WinAnsi letters (é, è) come through');
  ok(r.text.includes('Hello World'), 'a gap in a TJ array is a space');
  ok(r.text.includes('Price: € 9 ğ'), `€ from WinAnsi, ğ from a Differences glyph name (${JSON.stringify(r.text.split('\n').pop())})`);
  ok(/EUR\nCafé/.test(r.text), 'a new line where the text moves down');
}

// 2. a composite font (two-byte codes) with a ToUnicode table: Turkish, compressed, two pages
const turkishFont = () => {
  // codes 1..12 for the letters of "Şişli Ağaç ığ", via bfchar and bfrange
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
6 beginbfchar
<0001> <015E> <0002> <0069> <0003> <015F> <0004> <006C> <0005> <0020> <0006> <0041>
endbfchar
2 beginbfrange
<0007> <0008> <011F>
<0009> <000C> [<0061> <00E7> <0131> <0130>]
endbfrange
endcmap CMapName currentdict /CMap defineresource pop end end`;
  return cmap;
};
// Şişli Ağaç ığ İ  ->  codes
const TR = { Ş: 1, i: 2, ş: 3, l: 4, ' ': 5, A: 6, ğ: 7, a: 9, ç: 10, ı: 11, İ: 12 };
const hex2 = (s) => [...s].map((ch) => TR[ch].toString(16).padStart(4, '0')).join('');
const type0Pdf = (pages) => {
  const n = pages.length;
  const objs = pageTree(pages, '/T0 99 0 R');
  pages.forEach((c) => objs.push(streamObj('', c)));
  const fontNum = objs.length + 1;
  objs.push({ dict: `<< /Type /Font /Subtype /Type0 /BaseFont /DejaVu /Encoding /Identity-H /DescendantFonts [${fontNum + 1} 0 R] /ToUnicode ${fontNum + 2} 0 R >>` });
  objs.push({ dict: '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /DejaVu /DW 600 /W [1 [700 300]] >>' });
  objs.push(streamObj('', turkishFont()));
  // (pages point at the font's real number)
  for (let i = 0; i < n; i++) objs[2 + i].dict = objs[2 + i].dict.replace('99 0 R', `${fontNum} 0 R`);
  return pdf(objs);
};
{
  const p1 = `BT /T0 14 Tf 1 0 0 1 72 760 Tm <${hex2('Şişli Ağaç')}> Tj 1 0 0 1 72 740 Tm <${hex2('ığ İ')}> Tj ET`;
  const p2 = `BT /T0 14 Tf 72 700 Td <${hex2('Ağ')}> Tj ET`;
  const r = pdfText(type0Pdf([p1, p2]));
  ok(r.pages === 2 && r.textPages === 2, `two pages of a composite font (${r.pages}, ${r.textPages})`);
  ok(r.text.includes('Şişli Ağaç'), `Turkish letters through ToUnicode (${JSON.stringify(r.text.slice(0, 60))})`);
  ok(r.text.includes('ığ İ'), 'bfrange (incrementing and as a list) reads too');
  ok(/\[Page 1\][\s\S]*\[Page 2\]\nAğ/.test(r.text), 'each page is marked');
}

// 3. objects packed in an object stream, with a cross-reference stream (no "trailer")
{
  const content = 'BT /F1 11 Tf 50 700 Td (Packed in an object stream) Tj ET';
  const inner = [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [3, '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>'],
    [4, '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>'],
  ];
  let body = '';
  const index = [];
  for (const [num, d] of inner) {
    index.push(`${num} ${body.length}`);
    body += `${d}\n`;
  }
  const head = `${index.join(' ')}\n`;
  const objStm = streamObj(`/Type /ObjStm /N ${inner.length} /First ${head.length} `, head + body);
  const objs = [{ dict: 'null' }, { dict: 'null' }, { dict: 'null' }, { dict: 'null' }, streamObj('', content), objStm, streamObj('/Type /XRef /Root 1 0 R /Size 7 ', Buffer.alloc(8))];
  // (objects 1-4 live only in the object stream: their plain slots are left out)
  const file = pdf(objs, { noTrailer: true }).toString('latin1').replace(/\n[1-4] 0 obj\nnull\nendobj(?=\n)/g, '');
  const r = pdfText(Buffer.from(file, 'latin1'));
  ok(r.text.includes('Packed in an object stream'), `objects in an object stream, root from the XRef stream (${JSON.stringify(r.text)})`);
}

// 4. encrypted with AES-128 (revision 4), opened with the empty password; and one that needs a password
const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
function rc4(key, data) {
  const s = [...Array(256).keys()];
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
function encryptedPdf({ userPassword = '' } = {}) {
  const id = crypto.randomBytes(16);
  const O = crypto.randomBytes(32);
  const P = -1028;
  const pw = Buffer.concat([Buffer.from(userPassword, 'latin1'), PAD]).subarray(0, 32);
  const p = Buffer.alloc(4);
  p.writeInt32LE(P);
  let key = crypto.createHash('md5').update(Buffer.concat([pw, O, p, id])).digest();
  for (let i = 0; i < 50; i++) key = crypto.createHash('md5').update(key).digest();
  let u = rc4(key, crypto.createHash('md5').update(Buffer.concat([PAD, id])).digest());
  for (let i = 1; i <= 19; i++) u = rc4(Buffer.from(key.map((b) => b ^ i)), u);
  const U = Buffer.concat([u, crypto.randomBytes(16)]);
  const content = 'BT /F1 12 Tf 72 700 Td (Secret but readable: owner password only) Tj ET';
  const objKey = crypto.createHash('md5').update(Buffer.concat([key, Buffer.from([4, 0, 0, 0, 0]), Buffer.from('sAlT')])).digest();
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-128-cbc', objKey, iv);
  const enc = Buffer.concat([iv, c.update(flate(content)), c.final()]);
  const objs = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>' },
    { dict: `<< /Length ${enc.length} /Filter /FlateDecode >>`, stream: enc },
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    { dict: `<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /Length 16 /AuthEvent /DocOpen >> >> /StmF /StdCF /StrF /StdCF /O <${O.toString('hex')}> /U <${U.toString('hex')}> /P ${P} >>` },
  ];
  return pdf(objs, { trailerExtra: `/Encrypt 6 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] ` });
}
{
  const r = pdfText(encryptedPdf());
  ok(r.encrypted && !r.needsPassword, 'an AES-128 PDF with only an owner password opens');
  ok(r.text.includes('Secret but readable'), `its text is decrypted (${JSON.stringify(r.text.slice(0, 60))})`);
  const locked = pdfText(encryptedPdf({ userPassword: 'hunter2' }));
  ok(locked.needsPassword && !locked.text, 'a PDF that needs a password says so, and gives no text');
}

// 5. a page with no text (a scan); a form with text; an inline image in the way
{
  const scan = pdfText(pdf([...pageTree(['q 595 0 0 842 0 0 cm /Im1 Do Q'], ''), streamObj('', 'q 595 0 0 842 0 0 cm /Im1 Do Q')]));
  ok(scan.scanned && scan.textPages === 0, 'a page of pictures only is a scanned PDF');
  const content = 'BI /W 2 /H 2 /BPC 8 /CS /G ID \x00\xffEI\xff\x00 EI q /Fm1 Do Q';
  const form = 'BT /F1 10 Tf 10 10 Td (Inside a form) Tj ET';
  const objs = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Fm1 5 0 R >> /Font << /F1 6 0 R >> >> /Contents 4 0 R >>' },
    streamObj('', content, false),
    streamObj('/Type /XObject /Subtype /Form /BBox [0 0 100 100] ', form),
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>' },
  ];
  const r = pdfText(pdf(objs));
  ok(r.text.includes('Inside a form'), `text in a form object, past an inline image (${JSON.stringify(r.text)})`);
}

// 6. not a PDF; a damaged stream doesn't stop the other pages
{
  let threw = false;
  try {
    pdfText(Buffer.from('hello world'));
  } catch {
    threw = true;
  }
  ok(threw, 'something that is not a PDF is refused');
  const good = 'BT /F1 12 Tf 72 700 Td (Page that is fine) Tj ET';
  const objs = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>' },
    { dict: '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>' },
    { dict: '<< /Length 20 /Filter /FlateDecode >>', stream: Buffer.from('this is not deflate!') },
    streamObj('', good),
    { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
  ];
  const r = pdfText(pdf(objs));
  ok(r.pages === 2 && r.text.includes('Page that is fine'), 'a damaged page leaves the others readable');
}

// ---------- splitting and snippets ----------

{
  const parts = splitParts('[Page 1]\nShort first page.\n\n[Page 2]\n' + 'A sentence that goes on. '.repeat(200) + '\n\n[Page 3]\n(no text on this page)');
  ok(parts[0].page === 1 && parts[0].text === 'Short first page.', 'a page is a part of its own');
  ok(parts.filter((p) => p.page === 2).length >= 2 && parts.every((p) => p.text.length <= 1800 * 1.25), 'a long page is cut into parts');
  ok(!parts.some((p) => p.page === 3), 'an empty page has no part');
  const plain = splitParts('No pages here.\n\nJust text.');
  ok(plain.length === 1 && plain[0].page === 0, 'a document without pages is one part');
  ok(snippetOf('Kira Sözleşmesi: kiracı Ayşe, Şişli', 'sozlesme sisli').includes('Sözleşmesi'), 'a snippet finds words without their marks');
}

// ---------- the documents folder ----------

// (macOS keeps its temporary files under /var and Windows under AppData,
// neither offered as a documents folder: there the test folder is in the home
// folder. GitHub's Windows machines hid this: their TEMP is a short 8.3 path.
// It goes at the end even when a check throws.)
const tmp = fs.mkdtempSync(path.join(process.platform === 'linux' ? os.tmpdir() : os.homedir(), 'hq-docs-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const folder = path.join(tmp, 'Belgeler');
fs.mkdirSync(path.join(folder, 'Faturalar'), { recursive: true });
fs.mkdirSync(path.join(folder, '.gizli'));
fs.writeFileSync(path.join(folder, 'toplantı notları.txt'), 'Toplantı — Kasım\n\nKarar: bütçe 120.000 TL olarak onaylandı.');
fs.writeFileSync(path.join(folder, 'Faturalar', 'kira.pdf'), type0Pdf([`BT /T0 14 Tf 72 760 Td <${hex2('Şişli Ağaç')}> Tj ET`]));
fs.writeFileSync(path.join(folder, 'kilitli.pdf'), encryptedPdf({ userPassword: 'x' }));
fs.writeFileSync(path.join(folder, '.gizli', 'sır.txt'), 'gizli bilgi');
fs.writeFileSync(path.join(folder, '~$geçici.docx'), 'lock file');
fs.writeFileSync(path.join(folder, 'resim.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
fs.writeFileSync(path.join(folder, 'teklif.docx'), zipSync({
  '[Content_Types].xml': strToU8('<Types/>'),
  'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Proje teklifi: toplam bedel 85.000 TL, teslim Ocak 2027.</w:t></w:r></w:p></w:body></w:document>'),
}));
const config = {
  data: { documents: { folders: [] } },
  update(patch) {
    Object.assign(this.data, patch);
  },
};
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir);
const docs = new Documents({ config, dataDir });
await docs.open();
let refused = '';
try {
  await docs.addFolder(path.join(tmp, 'yok'));
} catch (err) {
  refused = err.message;
}
ok(refused === 'docs.notFound', `a folder that isn't there is refused (${refused})`);
for (const [bad, want] of [['..', 'docs.notAbsolute'], ['Belgeler', 'docs.notAbsolute'], ['~/agent-hq-not-here-' + process.pid, 'docs.notFound'], ['~x', 'docs.notAbsolute'], [dataDir, 'docs.system'], [path.join(dataDir, 'sub'), 'docs.system'], [process.platform === 'win32' ? (process.env.SystemRoot || 'C:\\Windows') : '/etc', 'docs.system']]) {
  let why = '';
  try {
    await docs.addFolder(bad);
  } catch (err) {
    why = err.message;
  }
  ok(why === want, `"${bad}" is refused: ${want} (${why || 'accepted'})`);
}
await docs.addFolder(folder);
await docs.scan();
let v = docs.view();
ok(v.folders.length === 1 && v.files === 3, `the folder's documents are read: txt, pdf, docx (${v.files})`);
ok(v.skipped.length === 1 && v.skipped[0].note === 'password', `a PDF needing a password is listed as skipped (${JSON.stringify(v.skipped.map((s) => s.note))})`);
ok(!docs.search('gizli').length, 'hidden folders are left out');
const hits = docs.search('sisli agac');
ok(hits.length === 1 && hits[0].name === 'kira.pdf' && hits[0].page === 1, `a search without Turkish letters finds the PDF and its page (${JSON.stringify(hits.map((h) => [h.name, h.page]))})`);
ok(docs.search('butce onaylandi')[0]?.name === 'toplantı notları.txt', 'a text file is found');
ok(docs.search('teklif bedel')[0]?.name === 'teklif.docx', 'a Word document is found');
const agentText = docs.searchText('teklif');
ok(/\[document \d+\] teklif\.docx/.test(agentText), 'the agents get the document number with each result');
const id = docs.search('teklif')[0].id;
ok(docs.readForAgent(String(id)).includes('85.000 TL'), 'read_document reads it by its number');
ok(docs.readForAgent('teklif.docx').includes('85.000 TL'), 'and by its name');
ok(/no document/.test(docs.readForAgent('999')), 'an unknown document is said so');
// changes: a file deleted is forgotten, a new one is read, a changed one again
fs.rmSync(path.join(folder, 'toplantı notları.txt'));
fs.writeFileSync(path.join(folder, 'yeni.md'), '# Yeni\nMarmaris tatil planı');
await docs.scan();
ok(!docs.search('butce').length && docs.search('marmaris').length === 1, 'a scan forgets deleted documents and reads new ones');
// a folder taken off the list: its documents are forgotten
await docs.removeFolder(folder);
ok(docs.view().files === 0 && !docs.search('teklif').length, 'a folder taken off the list is forgotten');
// Agent HQ's own data inside a folder of documents is left out
{
  const home = path.join(tmp, 'Home');
  const ownData = path.join(home, 'AgentHQ', 'data');
  fs.mkdirSync(ownData, { recursive: true });
  fs.writeFileSync(path.join(ownData, 'state-notes.md'), 'agent hq internal zebra');
  fs.writeFileSync(path.join(home, 'mine.txt'), 'my own zebra notes');
  const own = new Documents({ config: { data: { documents: { folders: [] } }, update(p) { Object.assign(this.data, p); } }, dataDir: ownData });
  await own.open();
  await own.addFolder(home);
  await own.scan();
  const found = own.search('zebra').map((h) => h.name);
  ok(found.length === 1 && found[0] === 'mine.txt', `Agent HQ's data folder isn't read as documents (${found.join(', ')})`);
  await own.stop();
}

// a document given up on (too slow) doesn't spoil the next one: the old
// reader ending must not touch the new reader's work
const big = path.join(tmp, 'big.txt');
fs.writeFileSync(big, 'word '.repeat(200_000));
// (a PDF of 1500 pages takes the reader a good half second, far longer than
// the 1 ms it is given, even where timers are coarse, as on Windows)
const slowPdf = path.join(tmp, 'slow.pdf');
{
  const content = `BT /F1 11 Tf 72 760 Td ${Array.from({ length: 120 }, (_, i) => `(Line ${i} of a long report) Tj 0 -6 Td`).join(' ')} ET`;
  const pages = Array(1500).fill(content);
  fs.writeFileSync(slowPdf, pdf([...pageTree(pages, ''), ...pages.map((c) => streamObj('', c))]));
}
const slow = await docs.reader.read(slowPdf, 'pdf', 'slow.pdf', 1);
const next = await docs.reader.read(big, 'text', 'big.txt');
ok(slow.note === 'too-slow' && next.note === '' && next.text.length > 100_000, `after a reading that took too long, the next one works (${slow.note} / ${next.note || 'read'})`);
const third = await docs.reader.read(big, 'text', 'big.txt');
ok(third.note === '' && third.text.length > 100_000, 'and the one after it');
await docs.stop();

// ---------- a PDF given with a task, on a thread of its own ----------
{
  const kira = type0Pdf([`BT /T0 14 Tf 72 760 Td <${hex2('Şişli Ağaç')}> Tj ET`]);
  const there = await readPdf(kira);
  ok(there.text === pdfText(kira).text && there.pages === 1, `a PDF read on a thread reads the same (${JSON.stringify(there.text)})`);
  ok(kira.subarray(0, 5).toString() === '%PDF-', 'the PDF given to the thread is still whole afterwards');
  let refused = '';
  await readPdf(Buffer.from('hello')).catch((err) => (refused = err.message));
  ok(refused === 'not a PDF', `a file that isn't a PDF is refused (${refused})`);
  let ticks = 0;
  const tick = setInterval(() => ticks++, 1);
  await Promise.all([readPdf(kira), readPdf(kira), readPdf(kira)]);
  clearInterval(tick);
  ok(ticks > 0, 'the app keeps answering while PDFs are read');
  const up = path.join(tmp, 'uploads');
  // files that arrive at once keep the order they came in (their times never tie)
  const names = Array.from({ length: 12 }, (_, i) => `sira${i}.txt`);
  await Promise.all(names.map((n) => saveUpload(up, 'sirali', n, Buffer.from(n))));
  const listed = await listUploads(up, 'sirali');
  ok(listed.map((f) => f.name).join() === names.join(), `files sent at once are listed in order (${listed.map((f) => f.name)})`);
  await saveUpload(up, 'nova', 'kira.pdf', kira);
  await saveUpload(up, 'nova', 'arsiv.zip', Buffer.from(zipSync({ 'icinde/kira2.pdf': kira, 'not.txt': strToU8('zip notu') })));
  const files = await loadAttachments(up, 'nova');
  const texts = files.filter((f) => f.kind === 'text');
  ok(texts.some((f) => f.name === 'kira.pdf' && f.text.includes('Şişli Ağaç')), `an attached PDF is given as its text (${JSON.stringify(files.map((f) => [f.name, f.kind]))})`);
  ok(texts.some((f) => f.name.endsWith('icinde/kira2.pdf') && f.text.includes('Şişli Ağaç')) && texts.some((f) => f.text === 'zip notu'), 'a PDF inside an attached zip too');

  // ---- files given with one task or one chat message (staged, then moved into a box)
  const staged = path.join(tmp, 'uploads-staged');
  const boxes = path.join(tmp, 'task-files');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const note = await saveUpload(staged, STAGED_BOX, 'not.txt', Buffer.from('gizli kod MUZ-42'), { staged: true });
  const pic = await saveUpload(staged, STAGED_BOX, 'ekran', PNG, { staged: true });
  const extra = await saveUpload(staged, STAGED_BOX, 'fazla.md', Buffer.from('# fazla'), { staged: true });
  ok(pic.name === 'ekran.png' && pic.kind === 'image', `a staged picture is named by what it is (${pic.name})`);
  let emptyErr = '';
  await saveUpload(staged, STAGED_BOX, 'bos.txt', Buffer.alloc(0), { staged: true }).catch((err) => (emptyErr = err.message));
  ok(/empty/.test(emptyErr), `an empty file is refused (${emptyErr})`);
  const moved = await moveUploads(staged, [pic.id, note.id, 'no-such-id', pic.id], boxes, 'kutu1');
  ok(moved.map((m) => m.name).join() === 'ekran.png,not.txt' && moved.every((m) => m.size > 0), `moving keeps the order, skips the missing and the repeated (${JSON.stringify(moved)})`);
  ok(fs.readdirSync(path.join(staged, STAGED_BOX)).length === 1, 'the moved files left the staging box');
  ok(!(await moveUploads(staged, [pic.id], boxes, 'kutu2')).length, "a file can't be taken twice");
  const many = Array.from({ length: MAX_GIVEN + 5 }, (_, i) => `id${i}`);
  ok((await moveUploads(staged, many, boxes, 'kutu3')).length === 0, 'unknown ids move nothing');
  // the AI gets them, the box's first, within one budget
  const forAi = await filesForAi([{ dir: boxes, box: 'kutu1' }]);
  ok(forAi.length === 2 && forAi[0].text.includes('MUZ-42') && forAi[1].kind === 'image' && forAi[1].base64, `a box's files as the AI reads them, in the order they were sent (${JSON.stringify(forAi.map((f) => [f.name, f.kind]))})`);
  ok(attachmentText(forAi).includes('<file name="not.txt">') && attachmentText(forAi).includes('ekran.png (image, attached)'), 'and in the prompt');
  const onlyNote = await filesForAi([{ dir: boxes, box: 'kutu1', ids: [note.id] }]);
  ok(onlyNote.length === 1 && onlyNote[0].name === 'not.txt', 'only the ids asked for (a chat message)');
  const big = await saveUpload(staged, STAGED_BOX, 'uzun.txt', Buffer.from('a'.repeat(9000)), { staged: true });
  await moveUploads(staged, [big.id], boxes, 'kutu4');
  const cut = await filesForAi([{ dir: boxes, box: 'kutu1' }, { dir: boxes, box: 'kutu4' }], { maxText: 5000 });
  const long = cut.find((f) => f.name === 'uzun.txt');
  ok(long?.kind === 'text' && long.text.length < 5200 && long.text.includes('cut off'), `a long text that doesn't fit comes in part (${long?.kind}, ${long?.text?.length})`);
  const none = await filesForAi([{ dir: boxes, box: 'kutu1' }, { dir: boxes, box: 'kutu4' }], { maxText: 1000 });
  ok(none.find((f) => f.name === 'uzun.txt')?.kind === 'listed', 'with no room left it is only named');
  // a task's files come before the agent's own
  const withOwn = await loadAttachments(up, 'nova', { given: [{ dir: boxes, box: 'kutu1' }] });
  ok(withOwn.slice(0, 2).map((f) => f.name).join() === 'not.txt,ekran.png' && withOwn.some((f) => f.name === 'kira.pdf'), `given first, then the agent's own (${withOwn.map((f) => f.name).join()})`);
  const notOwn = await loadAttachments(up, 'nova', { given: [{ dir: boxes, box: 'kutu1' }], own: false });
  ok(notOwn.length === 2, 'without the agent files ability only the given ones');
  const shown = await readUpload(boxes, 'kutu1', pic.id);
  ok(shown?.kind === 'image' && shown.dataUrl.startsWith('data:image/png;base64,'), 'a given picture for the viewer');
  // staged files nobody sent go after a day; boxes nothing uses go
  const old = path.join(staged, STAGED_BOX, fs.readdirSync(path.join(staged, STAGED_BOX))[0]);
  fs.utimesSync(old, new Date(Date.now() - 25 * 3600_000), new Date(Date.now() - 25 * 3600_000));
  await pruneStaged(staged);
  ok(!fs.existsSync(old), 'a staged file a day old goes');
  ok((await pruneBoxes(boxes, new Set(['kutu1']))) === 1 && fs.existsSync(path.join(boxes, 'kutu1')) && !fs.existsSync(path.join(boxes, 'kutu4')), 'only the boxes still used stay');
  ok(extra.id && !fs.existsSync(path.join(staged, STAGED_BOX, `${extra.id}--fazla.md`)), 'the unsent extra was the old one');

  // sub-tasks, follow-ups and chain steps get the files of the task they grew out of
  const tasks = new Map();
  const add = (t) => (tasks.set(t.id, t), t);
  const root = add({ id: 'r', box: 'kutu1', attached: [{ id: pic.id }] });
  const sub = add({ id: 's', parentId: 'r' });
  const fu = add({ id: 'f', followUpOf: 's', box: 'kutu9', attached: [{ id: 'x' }] });
  const step = add({ id: 'h', handoffFrom: 'f' });
  const loop1 = add({ id: 'l1', parentId: 'l2' });
  add({ id: 'l2', parentId: 'l1', box: 'kutu7', attached: [{ id: 'y' }] });
  const boxesOf = (t) => Runtime.prototype.givenBoxes.call({ store: { tasks } }, t);
  ok(boxesOf(root).join() === 'kutu1' && boxesOf(sub).join() === 'kutu1', 'a sub-task gets its project\'s files');
  ok(boxesOf(step).join() === 'kutu9,kutu1', `a chain step gets every box up the line, its nearest first (${boxesOf(step)})`);
  ok(boxesOf(fu).join() === 'kutu9,kutu1', 'a follow-up too');
  ok(boxesOf(loop1).join() === 'kutu7', 'a loop of parents ends');
  ok(!boxesOf({ id: 'z', box: 'b', attached: [] }).length, 'a box with no files is no box');
}

console.log(failures ? `${failures} checks of documents failed` : 'OK: reading PDFs and the documents folder');
process.exit(failures ? 1 : 0);
