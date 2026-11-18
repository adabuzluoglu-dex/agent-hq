// Checks of bunker mode (server/bunker) that need no internet. A small
// library pack (a ZIM file, the format Kiwix uses) is made here, served from
// this PC as if it were the Kiwix library, and then downloaded (the
// connection cut in the middle, and the download picked up where it
// stopped), checked, indexed, searched and read by the same code Agent HQ
// uses. Run by `npm run check`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Config } from '../server/config.js';
import { Zim } from '../server/bunker/zim.js';
import { searchTerms } from '../server/bunker/library.js';
import { makeDir, makeDirSync } from '../server/safedir.js';

let failures = 0;
let checks = 0;
const ok = (cond, what) => {
  checks++;
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
};

// ---------- a small ZIM file ----------
// Layout (as libzim writes it): header, MIME types, clusters, directory
// entries, address pointers, title pointers, cluster pointers, MD5.
function makeZim(entries, meta) {
  const mimes = ['text/html', 'text/plain', 'text/css'];
  const all = [
    ...Object.entries(meta).map(([url, text]) => ({ ns: 'M', url, title: '', mime: 1, data: Buffer.from(text), cluster: 0 })),
    ...entries.map((e) => ({ ns: 'C', title: '', mime: 0, ...e, data: e.redirect ? null : Buffer.from(e.html), cluster: 1 })),
  ].sort((a, b) => Buffer.compare(Buffer.from(a.ns + a.url), Buffer.from(b.ns + b.url)));
  const index = new Map(all.map((e, i) => [e.ns + e.url, i]));
  const blobs = [[], []];
  for (const e of all) {
    if (e.redirect) continue;
    e.blob = blobs[e.cluster].length;
    blobs[e.cluster].push(e.data);
  }
  const clusterData = (list) => {
    const offsets = Buffer.alloc(4 * (list.length + 1));
    let at = offsets.length;
    list.forEach((b, i) => {
      offsets.writeUInt32LE(at, i * 4);
      at += b.length;
    });
    offsets.writeUInt32LE(at, list.length * 4);
    return Buffer.concat([offsets, ...list]);
  };
  const clusters = [
    Buffer.concat([Buffer.from([1]), clusterData(blobs[0])]), // not compressed
    Buffer.concat([Buffer.from([5]), zlib.zstdCompressSync(clusterData(blobs[1]))]), // zstd
  ];
  const mimeList = Buffer.concat([...mimes.map((m) => Buffer.from(`${m}\0`)), Buffer.from([0])]);
  const dirents = all.map((e) => {
    const head = Buffer.alloc(e.redirect ? 12 : 16);
    head.writeUInt16LE(e.redirect ? 0xffff : e.mime, 0);
    head[3] = e.ns.charCodeAt(0);
    if (e.redirect) head.writeUInt32LE(index.get(`C${e.redirect}`), 8);
    else {
      head.writeUInt32LE(e.cluster, 8);
      head.writeUInt32LE(e.blob, 12);
    }
    return Buffer.concat([head, Buffer.from(`${e.url}\0${e.title}\0`)]);
  });
  let pos = 80;
  const mimePos = pos;
  pos += mimeList.length;
  const clusterPos = clusters.map((c) => {
    const at = pos;
    pos += c.length;
    return at;
  });
  const direntPos = dirents.map((d) => {
    const at = pos;
    pos += d.length;
    return at;
  });
  const urlPtrPos = pos;
  pos += all.length * 8;
  const titlePtrPos = pos;
  pos += all.length * 4;
  const clusterPtrPos = pos;
  pos += clusters.length * 8;
  const header = Buffer.alloc(80);
  header.writeUInt32LE(0x044d495a, 0);
  header.writeUInt16LE(6, 4);
  header.writeUInt16LE(1, 6);
  crypto.randomBytes(16).copy(header, 8);
  header.writeUInt32LE(all.length, 24);
  header.writeUInt32LE(clusters.length, 28);
  header.writeBigUInt64LE(BigInt(urlPtrPos), 32);
  header.writeBigUInt64LE(BigInt(titlePtrPos), 40);
  header.writeBigUInt64LE(BigInt(clusterPtrPos), 48);
  header.writeBigUInt64LE(BigInt(mimePos), 56);
  header.writeUInt32LE(0xffffffff, 64);
  header.writeUInt32LE(0xffffffff, 68);
  header.writeBigUInt64LE(BigInt(pos), 72);
  const urlPtrs = Buffer.alloc(all.length * 8);
  direntPos.forEach((p, i) => urlPtrs.writeBigUInt64LE(BigInt(p), i * 8));
  const titleOf = (e) => Buffer.from(e.ns + (e.title || e.url));
  const titlePtrs = Buffer.alloc(all.length * 4);
  all.map((e, i) => i).sort((a, b) => Buffer.compare(titleOf(all[a]), titleOf(all[b]))).forEach((i, k) => titlePtrs.writeUInt32LE(i, k * 4));
  const clusterPtrs = Buffer.alloc(clusters.length * 8);
  clusterPos.forEach((p, i) => clusterPtrs.writeBigUInt64LE(BigInt(p), i * 8));
  const body = Buffer.concat([header, mimeList, ...clusters, ...dirents, urlPtrs, titlePtrs, clusterPtrs]);
  return Buffer.concat([body, crypto.createHash('md5').update(body).digest()]);
}

const page = (title, paragraphs) =>
  `<!doctype html><html><head><title>${title}</title></head><body><nav>Main page · Search · Random article</nav><main><h1>${title}</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</main><footer>Text is available under the CC BY-SA licence.</footer></body></html>`;
// some filler articles, so the file is big enough to be cut in the middle
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const WORDS = 'river stone bread salt winter fire rope needle garden seed battery radio map compass shelter blanket lamp oil wheat bean bridge valley north south ladder hammer'.split(' ');
const filler = Array.from({ length: 160 }, (_, i) => {
  const words = Array.from({ length: 120 }, () => WORDS[Math.floor(random() * WORDS.length)]);
  return { url: `Note_${i}`, title: `Note ${i}`, html: page(`Note ${i}`, [words.slice(0, 60).join(' '), words.slice(60).join(' ')]) };
});
const zim = makeZim(
  [
    { url: 'Water_purification', title: 'Water purification', html: page('Water purification', ['Boiling is the surest way to make water safe to drink: bring it to a rolling boil for one minute (three minutes above 2,000 metres), then let it cool with a lid on.', 'Without fuel, unscented household bleach works: two drops per litre of clear water, then wait thirty minutes. Cloudy water is filtered through a clean cloth first.']) },
    { url: 'Purify_water', redirect: 'Water_purification' },
    { url: 'Burn_(injury)', title: 'Burn (injury)', html: page('Burn (injury)', ['First aid for a burn: cool it under cool running water for twenty minutes, take off rings and tight clothes near it, and cover it loosely with cling film. Do not put ice, butter or creams on it.']) },
    { url: 'Yanık', title: 'Yanık', html: page('Yanık', ['Yanıkta ilk yardım: yanık bölge yirmi dakika boyunca serin akan suyun altında tutulur. Buz, diş macunu ya da yağ sürülmez; göz yanıklarında bol suyla yıkanır ve hemen hekime gidilir.']) },
    { url: 'Category:Medicine', title: 'Category:Medicine', html: page('Category:Medicine', ['Pages in this category: Burn (injury), Water purification, and more pages about medicine and health.']) },
    { url: 'Stub', title: 'Stub', html: page('Stub', ['Too short.']) },
    { url: 'style.css', mime: 2, html: 'body { color: black }' },
    ...filler,
  ],
  { Title: 'Wikipedia (check)', Language: 'eng', Name: 'wikipedia_en_all', Flavour: 'nopic', Description: 'A pack made by the check', Date: '2026-11-17' },
);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-bunker-check-'));
try {
  // ---------- the reader ----------
  const file = path.join(tmp, 'check.zim');
  fs.writeFileSync(file, zim);
  const z = await Zim.open(file);
  ok(z.contentNs === 'C' && z.mimes[z.html] === 'text/html', 'a ZIM file opens: its MIME types and namespace');
  ok((await z.metadata()).title === 'Wikipedia (check)', 'its description (M/Title) is read');
  const water = await z.find('C', 'Water_purification');
  ok(water && /rolling boil/.test((await z.content(water)).data.toString()), 'an article is found by its address and read from a zstd block');
  const via = await z.find('C', 'Purify_water');
  ok(via && (await z.content(via))?.entry.url === 'Water_purification', 'a redirect leads to its article');
  ok((await z.find('C', 'Nowhere')) === null, 'a missing address is null');
  ok(await z.verify(), 'the MD5 checksum matches');
  await z.close();
  const bad = Buffer.from(zim);
  bad[Math.floor(bad.length / 2)] ^= 0xff;
  fs.writeFileSync(path.join(tmp, 'bad.zim'), bad);
  const zb = await Zim.open(path.join(tmp, 'bad.zim'));
  ok(!(await zb.verify()), 'a damaged file fails the checksum');
  await zb.close();
  // making folders: a name Windows doesn't allow (or a system folder elsewhere)
  // fails at once instead of looping forever, which froze the app
  const odd = process.platform === 'win32' ? path.join(tmp, 'a?b', 'c') : process.platform === 'linux' ? '/proc/agenthq-check/x' : '';
  if (odd) {
    const t0 = Date.now();
    const e1 = await makeDir(odd).catch((e) => e);
    let e2 = null;
    try {
      makeDirSync(odd);
    } catch (e) {
      e2 = e;
    }
    ok(e1 instanceof Error && e2 instanceof Error && Date.now() - t0 < 5000, `a folder that can't be made says so at once (${e1?.code}, ${e2?.code})`);
  }
  await makeDir(path.join(tmp, 'x', 'y', 'z'));
  makeDirSync(path.join(tmp, 'x', 'q'));
  ok(fs.existsSync(path.join(tmp, 'x', 'y', 'z')) && fs.existsSync(path.join(tmp, 'x', 'q')), 'folders are made with the ones above them');
  fs.writeFileSync(path.join(tmp, 'not.zim'), 'hello');
  ok((await Zim.open(path.join(tmp, 'not.zim')).catch((e) => e)).message === 'bunker.notZim', 'a file that is not a ZIM is refused');
  ok(searchTerms('Yanık İLK yardımı "x" OR') + '' === '"yanik","ilk","yardimi","or"', 'search words are quoted, the Turkish ı written as i');

  // ---------- a stand-in Kiwix library on this PC ----------
  const NAME = 'wikipedia_en_all_nopic_2026-11';
  let cutAfter = Math.floor(zim.length / 2);
  const ranges = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/catalog/v2/entries') {
      res.writeHead(200, { 'content-type': 'application/atom+xml' });
      return res.end(`<?xml version="1.0"?><feed><entry><title>Wikipedia (check)</title><updated>2026-11-17T00:00:00Z</updated><summary>A pack made by the check</summary><language>eng</language><name>wikipedia_en_all</name><flavour>nopic</flavour><category>wikipedia</category><articleCount>170</articleCount><link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="http://127.0.0.1:${server.address().port}/zim/${NAME}.zim.meta4" length="${zim.length}" /></entry></feed>`);
    }
    if (url.pathname !== `/zim/${NAME}.zim`) return res.writeHead(404).end();
    const start = Number((req.headers.range || '').match(/bytes=(\d+)-/)?.[1] || 0);
    ranges.push(req.headers.range || '');
    if (start >= zim.length) return res.writeHead(416).end();
    res.writeHead(start ? 206 : 200, { 'content-length': zim.length - start, ...(start ? { 'content-range': `bytes ${start}-${zim.length - 1}/${zim.length}` } : {}) });
    if (cutAfter) {
      res.write(zim.subarray(start, start + cutAfter));
      cutAfter = 0;
      return setTimeout(() => res.socket.destroy(), 50); // the connection drops
    }
    res.end(zim.subarray(start));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.HQ_KIWIX_CATALOG = `http://127.0.0.1:${server.address().port}/catalog/v2/entries`;
  const { Bunker } = await import('../server/bunker/index.js');

  // ---------- Agent HQ's bunker: download, index, search, read ----------
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data);
  const bunker = new Bunker({ config: new Config(data), dataDir: data });
  await bunker.start();
  try {
    ok((await bunker.update({ dir: 'relative/folder' }).catch((e) => e)).message === 'bunker.badDir', 'the library folder must be a full path');
    const dir = path.join(tmp, 'drive');
    const v0 = await bunker.update({ dir, mode: 'always' });
    ok(v0.dir === dir && v0.mode === 'always' && fs.existsSync(path.join(dir, 'bunker.db')), 'the library folder is set and its database made');
    ok(new Config(data).data.bunker.mode === 'always', 'the setting is saved');
    const found = await bunker.findPacks('wikipedia');
    ok(found.length === 1 && found[0].name === NAME && found[0].size === zim.length, 'the catalog is read');
    ok((await bunker.addByName(['some_other_pack']).catch((e) => e)).message === 'bunker.unknownPack', 'only packs from the catalog can be added');
    ok((await bunker.addByName([NAME])).length === 1, 'the pack is added');
    const waiting = await until(async () => (await bunker.view()).packs.find((p) => p.state === 'waiting'));
    ok(waiting?.error === 'bunker.waitingNet' && waiting.have > 0 && waiting.have < zim.length, 'the connection dropped: it waits for the internet and keeps what it has');
    bunker.retryAt[NAME].at = 0; // (the next try now)
    const ready = await until(async () => {
      await bunker.tick();
      const v = await bunker.view();
      return v.packs[0]?.state === 'ready' || v.packs[0]?.state === 'error' ? v : null;
    });
    ok(ready?.packs[0].state === 'ready', `downloaded, checked and indexed${ready?.packs[0].error ? ` (${ready.packs[0].error} ${ready.packs[0].detail})` : ''}`);
    ok(ranges.length === 2 && ranges[1] === `bytes=${waiting?.have}-`, `the download went on from where it stopped (${ranges.join(' | ')})`);
    ok(ready?.library.articles === 163 && bunker.ready, `the articles are in, without the category page, the stub and the stylesheet (${ready?.library.articles})`);
    const top = async (q) => (await bunker.search(q))[0]?.title;
    ok((await top('boil water safe')) === 'Water purification', 'search: words of an article find it');
    ok((await top('burn cool running water')) === 'Burn (injury)', 'search: the best article comes first');
    ok((await top('yanik ilk yardim')) === 'Yanık', 'search: Turkish without Turkish letters (yanik → Yanık)');
    ok((await top('göz yanığı')) === 'Yanık', 'search: and with them');
    ok((await bunker.search('xylophone')).length === 0, 'search: nothing for a word that is not there');
    const a = await bunker.read(`bunker://${NAME}/Water_purification`);
    ok(a && /rolling boil/.test(a.text) && !/CC BY-SA|Random article/.test(a.text), 'an article is read as text, without the menus and the footer');
    ok(bunker.mapUrl('https://en.wikipedia.org/wiki/Water purification') === `bunker://${NAME}/Water_purification`, 'a Wikipedia address leads to the article in the library');
    ok(/^Not in the offline library/.test(await bunker.readText(`bunker://${NAME}/Nowhere`)), 'a page that is not there says so');
    ok((await bunker.read('file:///etc/passwd')) === null, 'only library addresses are read');
    const sample = await bunker.sample(3);
    ok(sample.length >= 1 && sample.every((s) => s.text.length > 400), 'our own AI gets articles to read');
    // our own AI's walk over the library: every article once
    const seen = [];
    for (let pos = 0, size = 1; pos < size;) {
      const w = await bunker.walk(pos, 25);
      seen.push(...w.docs.map((d) => d.key));
      ({ next: pos, size } = w);
      if (!size) break;
    }
    ok(seen.length >= 160 && new Set(seen).size === seen.length, `its walk over the library reads every article once (${seen.length})`);
    // a copy on the spare drive, used when the library's drive is gone
    const spare = path.join(tmp, 'spare');
    fs.mkdirSync(spare);
    await bunker.update({ spareDir: spare });
    await bunker.askCopy();
    const copied = await until(async () => {
      await bunker.tick();
      const v = await bunker.view();
      return v.copy.at && !v.copy.running ? v : v.copy.error ? v : null;
    });
    ok(copied?.copy.here && copied.copy.packs === 1 && !copied.copy.error, `a copy on the spare drive${copied?.copy.error ? ` (${copied.copy.error.error} ${copied.copy.error.detail})` : ''}`);
    await bunker.update({ dir: copied.copy.dir });
    ok((await top('boil water safe')) === 'Water purification' && (await bunker.read(`bunker://${NAME}/Burn_(injury)`))?.text.includes('twenty minutes'), 'the copy works as the library');
    // the library folder moved: its packs are found there
    await bunker.update({ dir });
    bunker.stop();
    const moved = path.join(tmp, 'moved');
    fs.renameSync(dir, moved);
    await bunker.start();
    await bunker.update({ dir: moved });
    ok((await bunker.view()).ready && (await bunker.read(`bunker://${NAME}/Water_purification`))?.text.includes('rolling boil'), 'a library folder moved to another place still works');
    await bunker.remove(NAME);
    const after = await bunker.view();
    ok(after.packs.length === 0 && !fs.readdirSync(path.join(moved, 'packs')).length && (await bunker.search('boil water')).length === 0, 'a pack removed: its file and its index are gone');
  } finally {
    bunker.stop();
    server.close();
  }
} catch (err) {
  failures++;
  console.error(`FAILED: ${err.stack || err.message}`);
} finally {
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // (Windows can hold a file a moment longer: the temp folder is left)
  }
}

console.log(failures ? `${failures} checks of bunker mode failed` : `OK: bunker mode, ${checks} checks (library files, downloads that resume, index, search, reading)`);
process.exit(failures ? 1 : 0);
