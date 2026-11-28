// Local Web: a search engine over what is downloaded to this PC, with the
// look of a web search: the articles of the offline library (bunker/:
// Wikipedia, WikiVoyage, medical and repair guides…), the user's own
// documents (documents.js) and the team library (library.js). Its results
// open as pages whose links lead to the other downloaded articles, so the
// library can be browsed like the web, without the internet.
//
// An article page is sent as blocks of text, never as HTML: the page draws
// them itself (nothing in an article can run in the app), with its links
// turned into library addresses (bunker://pack/path).

import { htmlToText, decodeEntities } from './tools.js';

const PER_PAGE = 10;
const MAX_BLOCKS = 1500;
// section headings after which an article is only references and links
const TAIL = /^(references|external links|see also|notes|further reading|bibliography|sources|citations|kaynakça|kaynaklar|dış bağlantılar|ayrıca bakınız|notlar|dipnotlar)$/i;

// ---------- how a result looks ----------

// The address a library page had on the web, to show under its title:
// "en.wikipedia.org › wiki › Water purification".
export function displayUrl(pack, path) {
  const book = String(pack?.book || pack?.name || '');
  const wiki = book.match(/^(wikipedia|wikivoyage|wikibooks|wiktionary|wikiquote|wikisource|wikinews|wikiversity)_([a-z-]+)_/);
  const page = String(path || '').replace(/_/g, ' ');
  if (wiki) return { site: `${wiki[2]}.${wiki[1]}.org`, crumbs: ['wiki', page] };
  const host = String(path || '').match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/(.*)$/i);
  if (host) return { site: host[1], crumbs: host[2].split('/').filter(Boolean).map((p) => p.replace(/_/g, ' ')) };
  return { site: pack?.title || book, crumbs: [page] };
}

// ---------- an article as blocks ----------

// The address a link in a library page leads to: another page of the same
// pack (bunker://…), a page on the web (https://…), or nothing (a link
// within the page).
export function linkTarget(href, packName, fromPath) {
  const h = decodeEntities(String(href || '').trim());
  if (!h || h.startsWith('#') || /^(javascript|data|mailto|tel):/i.test(h)) return '';
  if (/^https?:\/\//i.test(h)) return h;
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return ''; // (other kinds of address)
  try {
    const u = new URL(h, `http://pack/${String(fromPath || '').split('/').map(encodeURIComponent).join('/')}`);
    let path = u.pathname.slice(1);
    try {
      path = decodeURIComponent(path);
    } catch {
      // left as it is
    }
    // (old packs put articles in "A/")
    path = path.replace(/^A\//, '');
    if (!path || /\.(css|js|png|jpe?g|gif|svg|webp|ico)$/i.test(path)) return '';
    return `bunker://${packName}/${path}`;
  } catch {
    return '';
  }
}

// A piece of HTML as text and links: [{ text }, { text, to }…].
export function inlines(html, packName, fromPath) {
  const out = [];
  const re = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let at = 0;
  let m;
  // (tags out, spaces kept: "see <a>this</a> page" keeps the spaces around the link)
  const text = (h) => decodeEntities(h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ');
  while ((m = re.exec(html))) {
    if (m.index > at) out.push({ text: text(html.slice(at, m.index)) });
    const label = text(m[3]);
    const to = linkTarget(m[1] ?? m[2], packName, fromPath);
    if (label.trim()) out.push(to ? { text: label, to } : { text: label });
    at = re.lastIndex;
  }
  if (at < html.length) out.push({ text: text(html.slice(at)) });
  // (pieces of text next to each other become one; spaces at the ends go)
  const merged = [];
  for (const p of out) {
    const last = merged.at(-1);
    if (last && !last.to && !p.to) last.text += p.text;
    else merged.push({ ...p });
  }
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^\s+/, '');
    merged.at(-1).text = merged.at(-1).text.replace(/\s+$/, '');
  }
  return merged.filter((p) => p.text);
}

// A library page as blocks: [{ t: 'h', level, text } | { t: 'p' | 'li' | 'quote', parts } | { t: 'pre', text }].
export function articleBlocks(html, packName, fromPath) {
  let s = String(html || '');
  const main = s.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0] || s.match(/<article[\s>][\s\S]*?<\/article>/i)?.[0] || s.match(/<div[^>]+id="mw-content-text"[\s\S]*$/i)?.[0] || s.match(/<body[\s>][\s\S]*?<\/body>/i)?.[0];
  if (main && main.length > 200) s = main;
  s = s
    .replace(/<(script|style|noscript|svg|head|iframe|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|header|footer|aside|form|button|figure|table)[\s>][\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+role="(navigation|banner|contentinfo|search)"[\s\S]*?<\/[a-z]+>/gi, ' ')
    .replace(/<sup[^>]*class="[^"]*(reference|noprint)[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '');
  // Walked tag by tag: the text between block tags becomes a block of the
  // kind of the block it is in (so a list inside a list item keeps its items).
  const blocks = [];
  const stack = [];
  let buf = '';
  let done = false;
  const kindOf = () => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const k = stack[i];
      if (/^h[1-6]$/.test(k) || ['p', 'li', 'dd', 'dt', 'blockquote', 'pre'].includes(k)) return k;
    }
    return 'p';
  };
  const flush = () => {
    const html = buf;
    buf = '';
    if (done || !html.trim() || blocks.length >= MAX_BLOCKS) return;
    const kind = kindOf();
    if (kind[0] === 'h') {
      const text = decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (TAIL.test(text) && blocks.length > 3) {
        done = true; // the references and links at the end
        return;
      }
      blocks.push({ t: 'h', level: Number(kind[1]), text });
    } else if (kind === 'pre') {
      const text = decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/^\n+|\s+$/g, '');
      if (text) blocks.push({ t: 'pre', text });
    } else {
      const parts = inlines(html, packName, fromPath).map((p) => ({ ...p, text: p.text.replace(/\[\d+\]/g, '') }));
      if (!parts.some((p) => p.text.trim())) return;
      blocks.push({ t: kind === 'li' || kind === 'dd' ? 'li' : kind === 'blockquote' ? 'quote' : 'p', parts });
    }
  };
  const tag = /<(\/?)(h[1-6]|p|li|ul|ol|dl|dt|dd|blockquote|pre|div|section|br|tr|td|th|table|center)\b[^>]*?(\/?)>/gi;
  let at = 0;
  let m;
  while ((m = tag.exec(s)) && !done) {
    buf += s.slice(at, m.index);
    at = tag.lastIndex;
    const name = m[2].toLowerCase();
    if (name === 'br') {
      if (kindOf() === 'pre') buf += '\n';
      else buf += ' ';
      continue;
    }
    if (kindOf() === 'pre' && name !== 'pre') continue; // (inside a code block, only its end counts)
    flush();
    if (m[1]) {
      const i = stack.lastIndexOf(name);
      if (i >= 0) stack.length = i;
    } else if (!m[3]) stack.push(name);
  }
  buf += s.slice(at);
  flush();
  // the page's own title as the first heading is shown above it already
  return blocks;
}

// A snippet without the spaces left where links were ("boiling ; chlorine" → "boiling; chlorine").
const tidy = (text) => String(text || '').replace(/\s+([,.;:!?)\]])/g, '$1').replace(/([(\[])\s+/g, '$1');

// ---------- the engine ----------

export class LocalWeb {
  constructor({ bunker, documents, library }) {
    this.bunker = bunker;
    this.documents = documents;
    this.library = library;
  }

  packs() {
    if (!this.bunker?.db) return [];
    try {
      return this.bunker.db
        .prepare("SELECT id, name, book, title, language, articles, indexed, state FROM packs WHERE state IN ('ready', 'indexing') ORDER BY id")
        .all()
        .map((p) => ({ ...p, count: p.state === 'ready' ? p.articles : p.indexed }));
    } catch {
      return [];
    }
  }

  overview() {
    const packs = this.packs();
    let docs = 0;
    try {
      docs = this.documents?.count?.() || 0;
    } catch {
      // (not open yet)
    }
    return {
      articles: packs.reduce((n, p) => n + (p.count || 0), 0),
      packs: packs.map((p) => ({ name: p.name, title: p.title, language: p.language, count: p.count, site: displayUrl(p, '').site })),
      documents: docs,
      library: this.library?.list?.().length || 0,
    };
  }

  // Results for a search: source 'all' | 'articles' | 'docs' | 'library'; page from 1.
  search(query, { source = 'all', page = 1 } = {}) {
    const q = String(query || '').trim().slice(0, 300);
    const started = Date.now();
    if (!q) return { results: [], more: false, ms: 0 };
    const n = Math.max(1, Math.min(20, Number(page) || 1));
    const results = [];
    if ((source === 'all' && n === 1) || source === 'docs') {
      let hits = [];
      try {
        hits = this.documents?.search?.(q, { limit: source === 'docs' ? n * PER_PAGE + 1 : 3 }) || [];
      } catch {
        // (the documents aren't readable now)
      }
      for (const h of source === 'docs' ? hits.slice((n - 1) * PER_PAGE, n * PER_PAGE + 1) : hits.slice(0, 2)) {
        results.push({ kind: 'doc', ref: `doc:${h.id}${h.page ? `:${h.page}` : ''}`, title: h.name, site: h.path || h.name, crumbs: h.page ? [`p. ${h.page}`] : [], snippet: h.snippet || '' });
      }
    }
    if ((source === 'all' && n === 1) || source === 'library') {
      const hits = this.library?.search?.(q, source === 'library' ? 50 : 2) || [];
      for (const h of source === 'library' ? hits.slice((n - 1) * PER_PAGE, n * PER_PAGE + 1) : hits) {
        results.push({ kind: 'library', ref: `lib:${h.name}`, title: h.name.replace(/\.md$/i, ''), site: 'Team library', crumbs: [h.name], snippet: h.snippet || '' });
      }
    }
    let more = false;
    if (source === 'all' || source === 'articles') {
      const rows = this.bunker?.search?.(q, { limit: n * PER_PAGE + 1 }) || [];
      const packs = new Map(this.packs().map((p) => [p.name, p]));
      const pageRows = rows.slice((n - 1) * PER_PAGE, n * PER_PAGE);
      more = rows.length > n * PER_PAGE;
      for (const r of pageRows) {
        const where = displayUrl(packs.get(r.packName) || { name: r.packName, title: r.packTitle }, r.path);
        results.push({ kind: 'article', ref: `bunker://${r.packName}/${r.path}`, title: r.title, site: where.site, crumbs: where.crumbs, source: r.packTitle, snippet: tidy(r.lead) });
      }
    } else {
      more = results.length > PER_PAGE;
      results.splice(PER_PAGE);
    }
    return { results, more, ms: Date.now() - started };
  }

  // A page: an article (bunker://), a document (doc:id[:page]) or a library document (lib:name).
  async read(ref) {
    const r = String(ref || '');
    if (r.startsWith('bunker://')) {
      const page = await this.bunker?.page?.(r).catch(() => null);
      if (!page) return null;
      const where = displayUrl(page.pack, page.path);
      const blocks = page.isHtml ? articleBlocks(page.raw, page.pack.name, page.path) : page.raw.split(/\n{2,}/).map((p) => ({ t: 'p', parts: [{ text: p.trim() }] })).filter((b) => b.parts[0].text);
      // (the page's title, said again as its first heading, once is enough)
      if (blocks[0]?.t === 'h' && blocks[0].text.toLowerCase() === page.title.toLowerCase()) blocks.shift();
      return { kind: 'article', ref: page.ref, title: page.title.replace(/_/g, ' '), site: where.site, crumbs: where.crumbs, source: page.pack.title, blocks };
    }
    const doc = r.match(/^doc:(\d+)(?::(\d+))?$/);
    if (doc) {
      const got = this.documents?.readText?.(doc[1], Number(doc[2]) || 0);
      if (!got) return null;
      return { kind: 'doc', ref: r, title: got.file.name, site: got.file.path || got.file.name, crumbs: [], blocks: textBlocks(got.text), docId: got.file.id, next: got.next };
    }
    const lib = r.match(/^lib:(.+)$/);
    if (lib) {
      const d = this.library?.read?.(lib[1]);
      if (!d) return null;
      return { kind: 'library', ref: r, title: d.name.replace(/\.md$/i, ''), site: 'Team library', crumbs: [d.name], markdown: d.content };
    }
    return null;
  }

  // Every article, a page at a time (by its place in the library): { items, next }.
  // (Stubs, pages without a first paragraph, aren't counted as articles, nor listed.)
  browse({ pack = '', after = 0, n = 50 } = {}) {
    if (!this.bunker?.db) return { items: [], next: 0 };
    try {
      const packs = this.packs();
      const only = pack ? packs.filter((p) => p.name === pack) : packs;
      if (!only.length) return { items: [], next: 0 };
      const ids = only.map((p) => p.id).join(',');
      const rows = this.bunker.db
        .prepare(`SELECT d.id, d.path, d.title, d.lead, p.name, p.title AS packTitle FROM docs d JOIN packs p ON p.id = d.pack WHERE d.pack IN (${ids}) AND d.id > ? AND d.lead <> '' ORDER BY d.id LIMIT ?`)
        .all(Number(after) || 0, Math.min(200, Number(n) || 50) + 1);
      const more = rows.length > (Number(n) || 50);
      const items = rows.slice(0, Number(n) || 50).map((r) => ({ id: r.id, ref: `bunker://${r.name}/${r.path}`, title: r.title, lead: r.lead || '', source: r.packTitle }));
      return { items, next: more ? items.at(-1).id : 0 };
    } catch {
      return { items: [], next: 0 };
    }
  }

  // An article picked at random (one with a few sentences).
  random(pack = '') {
    if (!this.bunker?.db) return null;
    try {
      const packs = this.packs().filter((p) => !pack || p.name === pack);
      if (!packs.length) return null;
      const ids = packs.map((p) => p.id).join(',');
      const { lo, hi } = this.bunker.db.prepare(`SELECT MIN(id) AS lo, MAX(id) AS hi FROM docs WHERE pack IN (${ids})`).get();
      const pick = this.bunker.db.prepare(`SELECT d.path, p.name FROM docs d JOIN packs p ON p.id = d.pack WHERE d.pack IN (${ids}) AND d.id >= ? AND d.lead <> '' ORDER BY d.id LIMIT 1`);
      for (let i = 0; i < 5; i++) {
        const row = pick.get(lo + Math.floor(Math.random() * (hi - lo + 1)));
        if (row) return `bunker://${row.name}/${row.path}`;
      }
      return null;
    } catch {
      return null;
    }
  }

  // ---------- for the chat's AI ----------

  searchText(query) {
    const { results } = this.search(query, { source: 'all' });
    if (!results.length) return `Nothing about "${query}" in Local Web (the articles and documents downloaded to this PC). Try other words.`;
    return `Local Web results for "${query}" (read one with read_local_page and its address; say which page a fact comes from):\n\n${results
      .map((r, i) => `${i + 1}. ${r.title} (${r.kind === 'article' ? r.source || r.site : r.kind === 'doc' ? 'the user\'s document' : 'the team library'})\n   ${r.ref}\n   ${r.snippet}`)
      .join('\n\n')}`;
  }

  async readText(ref, chars = 12_000) {
    const page = await this.read(ref);
    if (!page) return `There is no page "${ref}" in Local Web. Search first with search_local_web.`;
    return this.pageText(page, chars);
  }

  // A page as the AI reads it: its address, title and text (cut when long).
  pageText(page, chars = 12_000) {
    const text = page.markdown || (page.blocks || []).map((b) => (b.t === 'h' ? `\n## ${b.text}` : b.t === 'pre' ? b.text : `${b.t === 'li' ? '- ' : ''}${b.parts.map((p) => p.text).join('')}`)).join('\n');
    return `Address: ${page.ref}\nTitle: ${page.title}\n\n${text.length > chars ? `${text.slice(0, chars)}\n…[the rest of the page is cut off]` : text}`;
  }
}

// Plain text as paragraphs (a document's pages).
function textBlocks(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (/^\[Page \d+\]$/.test(p) ? { t: 'h', level: 3, text: p.slice(1, -1) } : { t: 'p', parts: [{ text: p }] }));
}
