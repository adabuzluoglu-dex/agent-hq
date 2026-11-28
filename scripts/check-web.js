// Checks of Local Web (server/localweb.js): articles turned into blocks of
// text with their links (and nothing that could run), the address shown for
// each page, and search, reading, browsing and a random article over a
// small library database made here.
// Run by `npm run check`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalWeb, articleBlocks, displayUrl, linkTarget } from '../server/localweb.js';
import { openDb, search } from '../server/bunker/library.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// ---------- an article as blocks ----------
{
  const html = `<html><head><title>Water</title><script>alert(1)</script></head><body><nav>Main page · Random article</nav><main>
    <h1>Water purification</h1>
    <p>Boiling is the <b>surest</b> way, see <a href="./Disinfection">disinfection</a> and <a href="Chlorine#uses">chlorine</a>; also <a href="#notes">here</a>, <a href="https://who.int/water">WHO</a>, <a href="javascript:alert(1)">bad</a> and <a href="style.css">a sheet</a>.<sup class="reference">[1]</sup> &amp; &#99999999; &lt;b&gt;</p>
    <table><tr><td>an infobox</td></tr></table>
    <ul><li>One <a href="../A/Boil">boil</a></li><li>Two<ul><li>nested</li></ul></li></ul>
    <pre>a &lt; b
  c</pre>
    <div>loose <i>text</i><br>after a break</div>
    <h2>See also</h2><p>more links</p><h2>References</h2><p>a reference</p>
    <img src=x onerror=alert(1)><iframe src="https://x"></iframe></main><footer>CC BY-SA</footer></body></html>`;
  const blocks = articleBlocks(html, 'wp', 'Water_purification');
  const flat = JSON.stringify(blocks);
  ok(blocks[0]?.t === 'h' && blocks[0].text === 'Water purification', 'the headings are kept');
  const p = blocks.find((b) => b.t === 'p');
  const text = p?.parts.map((x) => x.text).join('');
  ok(text?.startsWith('Boiling is the surest way, see disinfection and chlorine; also here, WHO, bad and a sheet.'), `the text keeps its spaces around links (${text})`);
  const links = p?.parts.filter((x) => x.to).map((x) => `${x.text}=${x.to}`);
  ok(JSON.stringify(links) === JSON.stringify(['disinfection=bunker://wp/Disinfection', 'chlorine=bunker://wp/Chlorine', 'WHO=https://who.int/water']), `links lead to the other pages of the pack, or the web; none to scripts or files (${links})`);
  ok(text?.includes('& ') && text.includes('<b>') && !text.includes('[1]'), 'characters are decoded (shown as text), reference marks taken out, a code point out of range doesn\'t throw');
  ok(blocks.filter((b) => b.t === 'li').map((b) => b.parts.map((x) => x.text).join('')).join('|') === 'One boil|Two|nested', 'list items, and a list inside one, are kept');
  ok(blocks.some((b) => b.t === 'pre' && b.text === 'a < b\n  c'), 'a code block keeps its lines');
  ok(blocks.some((b) => b.t === 'p' && b.parts.map((x) => x.text).join('') === 'loose text after a break'), 'loose text is a paragraph');
  ok(!/alert|infobox|Main page|CC BY-SA|a reference|more links/.test(flat), 'scripts, tables, menus, footers and the references are left out');
  ok(blocks.every((b) => ['h', 'p', 'li', 'quote', 'pre'].includes(b.t)), 'only blocks of text come out');
}

// ---------- addresses ----------
ok(JSON.stringify(displayUrl({ book: 'wikipedia_en_all' }, 'Water_purification')) === JSON.stringify({ site: 'en.wikipedia.org', crumbs: ['wiki', 'Water purification'] }), 'a Wikipedia page shows its address on the web');
ok(displayUrl({ book: 'ifixit_en_all', title: 'iFixit' }, 'www.ifixit.com/Guide/Phone').site === 'www.ifixit.com', 'a copied site shows its host');
ok(displayUrl({ title: 'Medicines' }, 'Aspirin').site === 'Medicines', 'other packs show their name');
ok(linkTarget('Other%20Page', 'p', 'Dir/Here') === 'bunker://p/Dir/Other Page' && linkTarget('../A/Boil', 'p', 'Here') === 'bunker://p/Boil', 'relative links are worked out from the page');
ok(linkTarget('#top', 'p', 'x') === '' && linkTarget('mailto:a@b.c', 'p', 'x') === '' && linkTarget('data:text/html,x', 'p', 'x') === '' && linkTarget('img/a.png', 'p', 'x') === '', 'no link to within the page, mail, data or pictures');

// ---------- the engine, over a small library ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-web-'));
try {
  const db = await openDb(path.join(tmp, 'bunker.db'));
  db.prepare("INSERT INTO packs (id, name, book, title, language, state, articles, indexed) VALUES (1, 'wp_en', 'wikipedia_en_all', 'Wikipedia', 'eng', 'ready', 3, 4)").run();
  db.prepare("INSERT INTO packs (id, name, book, title, language, state, articles, indexed) VALUES (2, 'wp_tr', 'wikipedia_tr_all', 'Vikipedi', 'tur', 'ready', 1, 1)").run();
  const docs = [
    [1, 1, 'Water_purification', 'Water purification', 'Water purification makes water safe to drink ; boiling works .', 'water purification boiling safe drink'],
    [2, 1, 'Boiling', 'Boiling', 'Boiling is when a liquid bubbles at its boiling point.', 'boiling liquid water'],
    [3, 1, 'Bread', 'Bread', 'Bread is made from flour and water.', 'bread flour'],
    [4, 1, 'Stub', 'Stub', '', 'stub'],
    [5, 2, 'Yanık', 'Yanık', 'Yanıkta ilk yardım: serin su.', 'yanik ilk yardim serin su'],
  ];
  for (const [id, pack, p, title, lead, words] of docs) {
    db.prepare('INSERT INTO docs (id, pack, path, title, cluster, blob, lead, len) VALUES (?, ?, ?, ?, 0, 0, ?, 500)').run(id, pack, p, title, lead);
    db.prepare('INSERT INTO fts (rowid, title, body) VALUES (?, ?, ?)').run(id, title.replace(/ı/g, 'i'), words);
  }
  const bunker = {
    db,
    search: (q, opts) => search(db, q, opts),
    page: async (ref) => {
      const m = ref.match(/^bunker:\/\/([^/]+)\/(.+)$/);
      const row = m && db.prepare('SELECT d.*, p.name AS packName FROM docs d JOIN packs p ON p.id = d.pack WHERE p.name = ? AND d.path = ?').get(m[1], m[2]);
      if (!row) return null;
      const pack = db.prepare('SELECT * FROM packs WHERE id = ?').get(row.pack);
      return { title: row.title, isHtml: true, raw: `<html><body><main><h1>${row.title}</h1><p>${row.lead} See <a href="Boiling">boiling</a>.</p></main></body></html>`, pack, path: row.path, ref };
    },
  };
  const documents = { count: () => 1, search: (q) => (/rent/.test(q) ? [{ id: 7, name: 'lease.pdf', path: '/docs/lease.pdf', page: 2, snippet: 'The rent is due on the 5th.' }] : []), readText: (id, page) => (id === '7' ? { file: { id: 7, name: 'lease.pdf', path: '/docs/lease.pdf' }, text: `[Page ${page || 1}]\n\nThe rent is due on the 5th.`, next: 0 } : null) };
  const library = { list: () => [{ name: 'brand.md' }], search: (q) => (/brand/.test(q) ? [{ name: 'brand.md', snippet: 'Our brand voice is warm.' }] : []), read: (n) => (n === 'brand.md' ? { name: 'brand.md', content: '# Brand\n\nWarm and **clear**.' } : null) };
  const web = new LocalWeb({ bunker, documents, library });

  const o = web.overview();
  ok(o.articles === 4 && o.packs.length === 2 && o.packs[0].site === 'en.wikipedia.org' && o.documents === 1 && o.library === 1, `the front page's numbers (${JSON.stringify(o)})`);
  const r = web.search('safe water');
  ok(r.results[0]?.title === 'Water purification' && r.results[0].ref === 'bunker://wp_en/Water_purification' && r.results[0].site === 'en.wikipedia.org', 'a search finds the article, with its address');
  ok(r.results[0].snippet === 'Water purification makes water safe to drink; boiling works.', `its snippet without stray spaces (${r.results[0].snippet})`);
  ok(web.search('yanik ilk yardim').results[0]?.title === 'Yanık', 'Turkish without Turkish letters');
  ok(web.search('xylophone').results.length === 0 && web.search('   ').results.length === 0, 'nothing, and an empty search, find nothing');
  const mixed = web.search('rent');
  ok(mixed.results[0]?.kind === 'doc' && mixed.results[0].ref === 'doc:7:2', 'your documents are searched too (All)');
  ok(web.search('rent', { source: 'articles' }).results.every((x) => x.kind === 'article'), '…not when only Articles are asked for');
  ok(web.search('brand', { source: 'library' }).results[0]?.ref === 'lib:brand.md', 'the team library has its own tab');
  const page = await web.read('bunker://wp_en/Water_purification');
  ok(page?.title === 'Water purification' && page.blocks[0]?.t === 'p' && page.blocks[0].parts.some((x) => x.to === 'bunker://wp_en/Boiling'), 'a page reads as blocks, its links to the other articles (its title not repeated)');
  ok((await web.read('bunker://wp_en/Nowhere')) === null && (await web.read('file:///etc/passwd')) === null && (await web.read('lib:../../etc/passwd')) === null, 'only pages of Local Web are read');
  const doc = await web.read('doc:7:2');
  ok(doc?.kind === 'doc' && doc.blocks.some((b) => b.t === 'h' && b.text === 'Page 2'), 'a document reads with its page');
  ok((await web.read('lib:brand.md'))?.markdown.includes('**clear**'), 'a library document reads as Markdown');
  const all = web.browse();
  ok(all.items.map((i) => i.title).join() === 'Water purification,Boiling,Bread,Yanık' && all.next === 0, `All articles lists every article (not the stub) (${all.items.map((i) => i.title)})`);
  const first = web.browse({ n: 2 });
  const next = web.browse({ after: first.next, n: 2 });
  ok(first.items.length === 2 && first.next && next.items[0].title === 'Bread', 'a page at a time');
  ok(web.browse({ pack: 'wp_tr' }).items.map((i) => i.title).join() === 'Yanık', 'and a pack\'s own');
  const random = web.random();
  ok(/^bunker:\/\/wp_(en|tr)\/(?!Stub)/.test(random || ''), `a random article (${random})`);
  ok(/Water purification/.test(web.searchText('safe water')) && /bunker:\/\/wp_en\/Water_purification/.test(web.searchText('safe water')), 'the chat\'s AI gets the results with their addresses');
  ok(/Title: Water purification/.test(await web.readText('bunker://wp_en/Water_purification')), '…and a page as text');
  db.close();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `${failures} checks of Local Web failed` : 'OK: Local Web (articles as safe blocks with their links, search, pages, every article, a random one)');
process.exit(failures ? 1 : 0);
