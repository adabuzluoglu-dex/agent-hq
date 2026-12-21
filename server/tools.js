import fs from 'node:fs/promises';
import { isNetworkError } from './bunker/neterr.js';
import { makeDir } from './safedir.js';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { AGENTS, getAgent } from './agents.js';
import { runApp, describeRun } from './apps.js';
import { calculate } from './calc.js';
import { comparePage, describeComparison } from './watch.js';
import { binaryNote, decodeText, imageType, kindOf, officeText } from '../public/js/extract.js';
import { EARNING_SOURCES, cleanEarning } from '../public/js/earnings.js';
import { readPdf } from './pdf.js';
import { KEY_NAMES } from './browser.js';
import { screenText } from './terminal.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 AgentHQ/1.0';
const MAX_BODY = 3 * 1024 * 1024;
const MAX_PAGE_CHARS = 15000;
const MAX_NOTE_BYTES = 200 * 1024;
const MAX_DELEGATIONS = 3;
const MAX_TEAM_DELEGATIONS = 8; // team projects split work more widely
const WAIT_LIMIT_MS = 20 * 60_000;

// ---------- internet access ----------

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

// Agents can reach the public internet, but not this machine or the local
// network (so a web page can't trick them into poking at the HQ's own API).
async function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http(s) URLs are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((r) => r.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error(`Blocked private/local address: ${host}`);
  return url;
}

export async function safeFetch(rawUrl, { signal, headers = {} } = {}) {
  let url = await assertPublicUrl(rawUrl);
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8', ...headers },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = await assertPublicUrl(new URL(res.headers.get('location'), url).toString());
      continue;
    }
    return { res, url: url.toString() };
  }
  throw new Error('Too many redirects');
}

async function readLimited(res, limit = MAX_BODY, raw = false) {
  const reader = res.body?.getReader();
  if (!reader) return raw ? Buffer.alloc(0) : '';
  const chunks = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  const buf = Buffer.concat(chunks);
  return raw ? buf : buf.toString('utf8');
}

// A PDF on the web, as its text (server/pdf.js).
const MAX_PDF_BODY = 20 * 1024 * 1024;
async function pdfPage(res, finalUrl) {
  const buf = await readLimited(res, MAX_PDF_BODY, true);
  let r;
  try {
    r = await readPdf(buf);
  } catch {
    return `Fetched ${finalUrl}, a PDF that couldn't be read (it may be damaged, or cut off at ${MAX_PDF_BODY / 1024 / 1024} MB).`;
  }
  if (r.needsPassword) return `Fetched ${finalUrl}, a PDF that needs a password to open; its text can't be read.`;
  if (r.scanned) return `Fetched ${finalUrl}, a scanned PDF (${r.pages} page${r.pages === 1 ? '' : 's'} of pictures, no text to read).`;
  const clipped = r.text.length > MAX_PAGE_CHARS * 2 ? r.text.slice(0, MAX_PAGE_CHARS * 2) + '\n…[the rest of the PDF is cut off]' : r.text;
  return `URL: ${finalUrl}\nA PDF of ${r.pages} page${r.pages === 1 ? '' : 's'}\n\n${clipped}`;
}

// (a number that is no character, in a damaged page, is left out instead of throwing)
const codePoint = (n) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
export function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => codePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

export function htmlToText(html) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim());
  const text = decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|head|iframe)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
  return { title, text };
}

function formatResults(query, results) {
  if (!results.length) return `No results found for "${query}". Try different keywords.`;
  return results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join('\n\n');
}

async function searchDuckDuckGo(query, signal) {
  const { res } = await safeFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { signal });
  if (res.status !== 200) return [];
  const html = await readLimited(res);
  const results = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/g;
  for (const m of html.matchAll(re)) {
    let href = decodeEntities(m[1]);
    const target = href.match(/[?&]uddg=([^&]+)/);
    if (target) href = decodeURIComponent(target[1]);
    if (href.startsWith('//')) href = 'https:' + href;
    if (/duckduckgo\.com\/y\.js/.test(href)) continue; // ads
    results.push({ title: htmlToText(m[2]).text, url: href, snippet: htmlToText(m[3]).text });
    if (results.length >= 8) break;
  }
  return results;
}

// Bing wraps result links in a redirect whose `u` parameter is "a1" + base64url(target).
function unwrapBing(href) {
  try {
    const u = new URL(href).searchParams.get('u');
    if (u?.startsWith('a1')) return Buffer.from(u.slice(2), 'base64url').toString('utf8');
  } catch {
    // keep the original link
  }
  return href;
}

async function searchBing(query, signal) {
  const { res } = await safeFetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en`, { signal });
  if (!res.ok) return [];
  const html = await readLimited(res);
  const results = [];
  for (const block of html.split('<li class="b_algo"').slice(1)) {
    const link = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    results.push({
      title: htmlToText(link[2]).text,
      url: unwrapBing(decodeEntities(link[1])),
      snippet: snippet ? htmlToText(snippet[1]).text : '',
    });
    if (results.length >= 8) break;
  }
  return results;
}

// Sends content to the user's publishing automation, after their OK unless
// they chose to let agents publish by themselves.
export async function postToAutomation(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.text().catch(() => '')).slice(0, 300);
  if (!res.ok) throw new Error(`The automation answered HTTP ${res.status}${body ? `: ${body}` : ''}`);
  return body;
}

async function publishContent(input, ctx) {
  const target = ctx.publishing;
  if (!target?.url) return "Publishing isn't connected, so nothing was sent. Give the user the finished content instead.";
  const post = {
    channel: String(input.channel).trim().toLowerCase().slice(0, 40),
    title: String(input.title || '').slice(0, 300),
    text: String(input.text).slice(0, 20000),
    link: String(input.link || '').slice(0, 2000),
    hashtags: String(input.hashtags || '').slice(0, 1000),
    image_prompt: String(input.image_prompt || '').slice(0, 2000),
    schedule_at: String(input.schedule_at || ''),
  };
  // the autonomous team's work: its post permission answers (autonomy.js), nobody is asked
  if (ctx.autonomy) {
    if (!ctx.autonomy.may('post')) {
      ctx.autonomy.request(ctx.agent.id, ctx.task, 'post', `Publish on ${post.channel}: ${post.title || post.text.slice(0, 160)}`);
      return "Your autonomy permissions don't allow posting, so it was NOT published: the owner sees it as a request. Save the finished content with save_note so it's ready to post, and carry on.";
    }
  } else if (target.mode !== 'auto') {
    const preview = `${post.title ? `${post.title}\n` : ''}${post.text.slice(0, 600)}${post.text.length > 600 ? '…' : ''}`;
    const answer = await ctx.askUser(`Publish this on ${post.channel}?\n\n${preview}`, ['Publish', "Don't publish"]);
    if (answer === null) return "The user didn't approve it in time, so it was NOT published. Say so in your answer and include the content so they can post it themselves.";
    if (!/^\s*(publish|yes|ok|evet|yayımla|yayınla)\b/i.test(answer)) return `The user answered "${answer}", so it was NOT published.`;
  }
  const reply = await postToAutomation(target.url, { app: 'agent-hq', agent: ctx.agentName, agentId: ctx.agent.id, ...post, task: { id: ctx.task?.id, prompt: String(ctx.task?.prompt || '').slice(0, 500) } });
  ctx.onPublished?.(post.channel);
  return `Sent to the user's publishing automation for ${post.channel}.${reply ? ` It answered: ${reply}` : ''}`;
}

// Search APIs with a key (better, steadier results than the built-in search).
async function searchApi(provider, key, query, signal) {
  const timeout = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20_000)]);
  if (provider === 'brave') {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': key },
      signal: timeout,
    });
    if (!res.ok) throw new Error(`Brave Search: HTTP ${res.status}`);
    const data = await res.json();
    return (data.web?.results || []).slice(0, 8).map((r) => ({ title: htmlToText(r.title || '').text, url: r.url, snippet: htmlToText(r.description || '').text }));
  }
  if (provider === 'tavily') {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ api_key: key, query, max_results: 8 }),
      signal: timeout,
    });
    if (!res.ok) throw new Error(`Tavily: HTTP ${res.status}`);
    const data = await res.json();
    return (data.results || []).slice(0, 8).map((r) => ({ title: r.title || '', url: r.url, snippet: String(r.content || '').slice(0, 400) }));
  }
  return [];
}

// The search engine the user connected, else DuckDuckGo, and Bing when
// DuckDuckGo throttles us or finds nothing. With the bunker's offline library
// (ctx.offline, runtime.js): the library instead when there's no internet
// (Offline mode, or the internet just failed). (ctx.library is the team library.)
export async function webSearch({ query }, ctx) {
  const library = ctx?.offline;
  if (library?.only) return library.search(query);
  if (library?.downNow()) return `(The internet isn't answering, so these come from the offline library on this PC.)\n\n${library.search(query)}`;
  try {
    return await searchTheWeb({ query }, ctx);
  } catch (err) {
    if (ctx?.signal?.aborted || !library || !isNetworkError(err)) throw err;
    library.down();
    return `(The internet didn't answer, so these come from the offline library on this PC.)\n\n${library.search(query)}`;
  }
}

async function searchTheWeb({ query }, { signal, search }) {
  let results = [];
  let note = '';
  if (search?.provider && search.provider !== 'builtin' && search.key) {
    try {
      results = await searchApi(search.provider, search.key, query, signal);
      if (results.length) return formatResults(query, results);
    } catch (err) {
      if (signal?.aborted) throw err;
      note = `(${err.message}; used the built-in search instead)\n\n`;
    }
  }
  try {
    results = await searchDuckDuckGo(query, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  if (!results.length) results = await searchBing(query, signal);
  return note + formatResults(query, results);
}

export async function fetchUrl({ url }, ctx) {
  const library = ctx?.offline;
  // a page of the offline library
  if (/^bunker:\/\//i.test(String(url))) return library ? library.read(url) : "The offline library isn't on this PC (or its drive isn't connected).";
  if (library && (library.only || library.downNow())) {
    const ref = library.map(url);
    return ref ? library.read(ref) : `No internet: ${url} isn't in the offline library on this PC. Use web_search to search the library instead.`;
  }
  try {
    return await fetchFromWeb({ url }, ctx || {});
  } catch (err) {
    if (ctx?.signal?.aborted || !library || !isNetworkError(err)) throw err;
    library.down();
    const ref = library.map(url);
    if (ref) return library.read(ref);
    return `The internet didn't answer and ${url} isn't in the offline library on this PC. Use web_search to search the library instead.`;
  }
}

async function fetchFromWeb({ url }, { signal }) {
  const { res, url: finalUrl } = await safeFetch(url, { signal });
  if (!res.ok) return `HTTP ${res.status} when fetching ${finalUrl}`;
  const type = res.headers.get('content-type') || '';
  if (/application\/pdf/i.test(type) || (/octet-stream/i.test(type) && /\.pdf(\?|#|$)/i.test(finalUrl))) return pdfPage(res, finalUrl);
  const body = await readLimited(res);
  if (!/html|xml|text|json/.test(type)) return `Fetched ${finalUrl} but its content type (${type}) is not readable text.`;
  const { title, text } = /html/.test(type) ? htmlToText(body) : { title: '', text: body };
  const clipped = text.length > MAX_PAGE_CHARS ? text.slice(0, MAX_PAGE_CHARS) + '\n…[truncated]' : text;
  return `URL: ${finalUrl}\nTitle: ${title}\n\n${clipped}`;
}

// ---------- workspace notes ----------

// Letters (any language), digits, spaces and . _ - only.
function noteName(raw) {
  let name = path.basename(String(raw || 'note')).normalize('NFC').replace(/[^\p{L}\p{N}._\- ]+/gu, '_').slice(0, 80).trim();
  if (!name || name.startsWith('.')) name = 'note' + name;
  if (!path.extname(name)) name += '.md';
  return name;
}

export function agentDir(workspaceDir, agentId) {
  return path.join(workspaceDir, agentId);
}

export async function listNotes(workspaceDir, agentId) {
  try {
    const dir = agentDir(workspaceDir, agentId);
    const files = await fs.readdir(dir);
    const out = [];
    for (const f of files) {
      const st = await fs.stat(path.join(dir, f));
      if (st.isFile()) out.push({ name: f, size: st.size, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  } catch {
    return [];
  }
}

// A workspace file by the name the user or the agent gave. Only files that
// really are in the agent's folder can be found (apps may save any name there).
async function findNote(workspaceDir, agentId, raw) {
  const notes = await listNotes(workspaceDir, agentId);
  const wanted = String(raw || '');
  return notes.find((n) => n.name === wanted) || notes.find((n) => n.name === noteName(wanted)) || null;
}

export async function readNote(workspaceDir, agentId, name) {
  const note = await findNote(workspaceDir, agentId, name);
  if (!note) throw new Error(`There is no file named "${name}" in your workspace`);
  return fs.readFile(path.join(agentDir(workspaceDir, agentId), note.name), 'utf8');
}

// Raw bytes of a workspace file, for downloading it.
export async function noteFile(workspaceDir, agentId, name) {
  const note = await findNote(workspaceDir, agentId, name);
  return note ? { name: note.name, data: await fs.readFile(path.join(agentDir(workspaceDir, agentId), note.name)) } : null;
}

// For the file viewer: text, a picture, or a description of another kind of file.
export async function noteForViewer(workspaceDir, agentId, name, unzipSync) {
  const file = await noteFile(workspaceDir, agentId, name);
  if (!file) return null;
  const { data } = file;
  const kind = kindOf(file.name, data);
  if (kind === 'image' && data.length <= 8 * 1024 * 1024) return { name: file.name, kind: 'image', dataUrl: `data:${imageType(data)};base64,${data.toString('base64')}` };
  if (kind === 'text') return { name: file.name, kind: 'text', content: decodeText(data).slice(0, 400_000) };
  if (kind === 'office') {
    try {
      return { name: file.name, kind: 'text', content: officeText(file.name, data, unzipSync).slice(0, 400_000) };
    } catch {
      // fall through to the description
    }
  }
  if (kind === 'pdf') {
    try {
      const r = await readPdf(data);
      if (r.text && !r.needsPassword && !r.scanned) return { name: file.name, kind: 'text', content: r.text.slice(0, 400_000) };
    } catch {
      // fall through to the description
    }
  }
  return { name: file.name, kind: 'other', note: binaryNote(file.name, data.length) };
}

// ---------- tool definitions ----------
// `ability` is the switch in the agent's AI brain tab that turns a tool on or off.

const DEFINITIONS = {
  web_search: {
    ability: 'web',
    status: 'searching',
    description: 'Search the web (DuckDuckGo). Returns titles, URLs and snippets. Use it to find current information.',
    schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'The search query' } },
      required: ['query'],
    },
    run: (input, ctx) => webSearch(input, ctx),
  },
  fetch_url: {
    ability: 'web',
    status: 'browsing',
    description: 'Open a web page and return its readable text content.',
    schema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Full http(s) URL' } },
      required: ['url'],
    },
    run: (input, ctx) => fetchUrl(input, ctx),
  },
  watch_page: {
    ability: 'watch',
    status: 'browsing',
    description: 'Check a web page for changes since the last time you checked it. You keep your own record of each page, so the result says what appeared or disappeared since your previous check (the first check only records the page). Use it in recurring tasks to report only real changes: prices, availability, news, job posts.',
    schema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Full http(s) URL of the page to check' } },
      required: ['url'],
    },
    run: async ({ url }, ctx) => {
      const { res, url: finalUrl } = await safeFetch(url, { signal: ctx.signal });
      if (!res.ok) return `HTTP ${res.status} when fetching ${finalUrl}; nothing compared.`;
      const body = await readLimited(res);
      const type = res.headers.get('content-type') || '';
      const text = /html/.test(type) ? htmlToText(body).text : body;
      const result = await comparePage(ctx.watchDir, ctx.agent.id, url, text);
      if (result.changed) ctx.onPageChanged?.();
      return describeComparison(url, result, text.length);
    },
  },
  calculate: {
    ability: 'calc',
    status: 'thinking',
    description: 'Exact arithmetic. Supports + - * / ^ ( ), "15%" (= 0.15), variables ("price = 1499; price * 1.18") and functions sqrt, round(x, digits), floor, ceil, abs, min, max, sum, avg, pow, mod, ln, log, exp, sin, cos, tan, plus pi and e. Separate several calculations with ";" or new lines. Use it whenever the numbers matter: money, totals, percentages, conversions.',
    schema: {
      type: 'object',
      properties: { expression: { type: 'string', description: 'e.g. "rent = 18500; rent * 12 * 1.05"' } },
      required: ['expression'],
    },
    run: ({ expression }) => calculate(expression),
  },
  publish: {
    ability: 'publish',
    status: 'writing',
    description: "Publish or schedule finished content through the user's own automation (their Zapier, Make or n8n workflow), which posts it to their channels: social media, blog, shop or newsletter. Send only finished content that follows the platform's rules, one post per call. The user may be asked to approve it first; if they don't, it isn't published.",
    schema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: 'Where it goes, e.g. instagram, tiktok, x, facebook, linkedin, pinterest, youtube, blog, newsletter, shop' },
        title: { type: 'string', description: 'Title or headline (optional for social posts)' },
        text: { type: 'string', description: 'The full text to publish (caption, post, article or listing)' },
        link: { type: 'string', description: 'A link to include (optional)' },
        hashtags: { type: 'string', description: 'Hashtags, space separated (optional)' },
        image_prompt: { type: 'string', description: 'A description or AI image prompt for the picture (optional)' },
        schedule_at: { type: 'string', description: 'When to post, ISO date and time (optional; now if empty)' },
      },
      required: ['channel', 'text'],
    },
    run: (input, ctx) => publishContent(input, ctx),
  },
  save_note: {
    ability: 'files',
    status: 'writing',
    description: 'Save a file (Markdown recommended) to your personal workspace so the user can open it later. Overwrites a file with the same name.',
    schema: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'e.g. "market-report.md"' },
        content: { type: 'string', description: 'Full file content' },
      },
      required: ['filename', 'content'],
    },
    run: async ({ filename, content }, ctx) => {
      const body = String(content);
      if (Buffer.byteLength(body) > MAX_NOTE_BYTES) throw new Error('Note too large (max 200 KB)');
      const dir = agentDir(ctx.workspaceDir, ctx.agent.id);
      await fs.mkdir(dir, { recursive: true });
      const name = noteName(filename);
      await fs.writeFile(path.join(dir, name), body);
      ctx.onNotesChanged?.();
      ctx.onFileSaved?.(name);
      // a copy in the user's work folder (e.g. OneDrive), when they connected one
      let copied = '';
      if (ctx.workFolder) {
        try {
          const folder = String(ctx.agentName || '').replace(/[^\p{L}\p{N} _-]+/gu, '_').trim() || ctx.agent.id;
          const target = path.join(ctx.workFolder, folder);
          await makeDir(target);
          await fs.writeFile(path.join(target, name), body);
          copied = ' A copy is in the user\'s work folder.';
        } catch (err) {
          copied = ` (Couldn't copy it to the user's work folder: ${err.code || err.message})`;
        }
      }
      return `Saved ${name} (${body.length} characters).${copied}`;
    },
  },
  read_note: {
    ability: 'files',
    status: 'reading',
    description: 'Read a file from your personal workspace.',
    schema: {
      type: 'object',
      properties: { filename: { type: 'string' } },
      required: ['filename'],
    },
    run: ({ filename }, ctx) => readNote(ctx.workspaceDir, ctx.agent.id, filename),
  },
  list_notes: {
    ability: 'files',
    status: 'reading',
    description: 'List the files in your personal workspace.',
    schema: { type: 'object', properties: {} },
    run: async (_input, ctx) => {
      const notes = await listNotes(ctx.workspaceDir, ctx.agent.id);
      return notes.length ? notes.map((n) => `${n.name} (${n.size} bytes)`).join('\n') : 'Your workspace is empty.';
    },
  },
  library_list: {
    ability: 'library',
    status: 'studying',
    description: "List the documents in the team library: knowledge shared by the whole team and the user (style guides, product facts, research, decisions). Check it when a task may build on what the team already knows.",
    schema: { type: 'object', properties: {} },
    run: (_input, ctx) => {
      const docs = ctx.library.list();
      return docs.length ? docs.map((d) => `${d.name} (${d.size} bytes${d.by ? `, by ${d.by}` : ''}, updated ${new Date(d.updated).toLocaleDateString()})`).join('\n') : 'The team library is empty.';
    },
  },
  library_search: {
    ability: 'library',
    status: 'studying',
    description: 'Search the team library for documents containing all the given words. Returns matching document names with a snippet.',
    schema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
    run: ({ query }, ctx) => {
      const hits = ctx.library.search(query);
      return hits.length ? hits.map((h) => `${h.name}: …${h.snippet}…`).join('\n\n') : `Nothing in the library matches "${query}".`;
    },
  },
  library_read: {
    ability: 'library',
    status: 'studying',
    description: 'Read a document from the team library.',
    schema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Document name, as listed' } },
      required: ['name'],
    },
    run: ({ name }, ctx) => ctx.library.readForAgent(name),
  },
  library_write: {
    ability: 'library',
    status: 'studying',
    description: 'Write a document to the team library so teammates (and you, in later tasks) can use it. Save lasting knowledge here, not one-off results: facts about the user\'s business, decisions, reference lists, how-tos. Set append to true to add to the end of an existing document instead of replacing it.',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'e.g. "brand-voice.md"' },
        content: { type: 'string', description: 'Markdown text' },
        append: { type: 'boolean', description: 'Add to the end of the document instead of replacing it' },
      },
      required: ['name', 'content'],
    },
    run: ({ name, content, append }, ctx) => {
      const saved = ctx.library.write(name, content, { by: ctx.agentName || ctx.agent.name, append: Boolean(append) });
      ctx.onLibraryChanged?.();
      return `${append ? 'Added to' : 'Saved'} ${saved.name} in the team library (${saved.size} bytes).`;
    },
  },
  search_documents: {
    ability: 'documents',
    status: 'studying',
    description: "Search the user's own documents on this PC (the folders they chose: PDFs, Word, Excel, PowerPoint, text). Works without the internet. Use it when a task is about the user's contracts, invoices, reports, notes or anything they may have on file. Returns the best matches with their document number, page and a snippet.",
    schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words that would be in the document: names, numbers, topics' } },
      required: ['query'],
    },
    run: ({ query }, ctx) => (ctx.documents ? ctx.documents.searchText(query) : "The user hasn't chosen a documents folder."),
  },
  read_document: {
    ability: 'documents',
    status: 'reading',
    description: "Read one of the user's documents found with search_documents, by its number. Long documents come in pieces: give the page to go on from. Say which document and page each fact comes from.",
    schema: {
      type: 'object',
      properties: {
        document: { type: 'string', description: 'The document number from search_documents (or its file name)' },
        page: { type: 'number', description: 'The page (or part) to start at; leave out for the beginning' },
      },
      required: ['document'],
    },
    run: ({ document, page }, ctx) => (ctx.documents ? ctx.documents.readForAgent(document, page) : "The user hasn't chosen a documents folder."),
  },
  generate_image: {
    ability: 'images',
    status: 'painting',
    description: "Make a picture with the image AI on this PC, or Gemini's (a cover, a product mockup, an illustration, a social post, a logo idea). Write the prompt in English, as a description of the picture: subject, style, colours, light, composition (e.g. \"flat illustration of a cozy reading nook, warm pastel colours, soft light\"). The pictures are saved in your files as PNG; name them in your answer. Takes from seconds to a few minutes.",
    schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'What the picture shows, in English, as a description' },
        negative: { type: 'string', description: 'What should not be in it (optional)' },
        shape: { type: 'string', enum: ['square', 'portrait', 'landscape', 'tall', 'wide'], description: 'square (posts), portrait, landscape, tall (stories, 9:16), wide (banners, 16:9)' },
        count: { type: 'number', description: '1 to 4 pictures (default 1)' },
        name: { type: 'string', description: 'File name without extension, e.g. "planner-cover"' },
      },
      required: ['prompt'],
    },
    run: async ({ prompt, negative, shape, count, name }, ctx) => {
      if (!ctx.images) return 'There is no image AI on this PC yet, and no Gemini key (the user can connect ComfyUI or Stable Diffusion WebUI in Connections, or add a Gemini key on the Accounts page). Describe the picture in words instead.';
      let pics;
      try {
        pics = await ctx.images.generate({ prompt, negative, shape, count }, {
          signal: ctx.signal,
          onProgress: (p) => ctx.setStatus?.('painting', { text: `🎨 ${String(prompt).slice(0, 60)}`, step: Math.round(p * 100), max: 100 }),
        });
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        return `The image AI couldn't make the picture (${err.detail || err.message}). Describe it in words instead, or try a simpler prompt.`;
      }
      const dir = agentDir(ctx.workspaceDir, ctx.agent.id);
      await fs.mkdir(dir, { recursive: true });
      const base = (noteName(name || String(prompt).split(/[,.]/)[0].slice(0, 40)).replace(/\.[^.]+$/, '') || 'picture').replace(/\s+/g, '-');
      const saved = [];
      for (const [i, pic] of pics.entries()) {
        // (Gemini may give a JPEG: it keeps its own kind)
        const ext = pic.ext || 'png';
        let file = `${base}${pics.length > 1 ? `-${i + 1}` : ''}.${ext}`;
        for (let n = 2; await fs.stat(path.join(dir, file)).then(() => true, () => false); n++) file = `${base}${pics.length > 1 ? `-${i + 1}` : ''}-${n}.${ext}`;
        await fs.writeFile(path.join(dir, file), pic.png);
        ctx.onFileSaved?.(file);
        saved.push(`${file} (${pic.width}×${pic.height})`);
        if (ctx.workFolder) {
          try {
            const folder = String(ctx.agentName || '').replace(/[^\p{L}\p{N} _-]+/gu, '_').trim() || ctx.agent.id;
            await makeDir(path.join(ctx.workFolder, folder));
            await fs.writeFile(path.join(ctx.workFolder, folder, file), pic.png);
          } catch {
            // (the copy is a convenience)
          }
        }
      }
      ctx.onNotesChanged?.();
      return `Made ${saved.length} picture${saved.length === 1 ? '' : 's'} with ${pics[0].model} and saved ${saved.length === 1 ? 'it' : 'them'} in your files: ${saved.join(', ')}. Mention the file names in your answer so the user can open them.`;
    },
  },
  delegate_task: {
    ability: 'team',
    status: 'delegating',
    description: `Hand a self-contained sub-task to a teammate. It runs in parallel in their queue and its result appears in their task list for the user. Teammates: ${AGENTS.map((a) => `${a.id} (${a.role})`).join(', ')}.`,
    schema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', enum: AGENTS.map((a) => a.id) },
        task: { type: 'string', description: 'Clear, complete instructions for the teammate' },
      },
      required: ['agent_id', 'task'],
    },
    run: ({ agent_id, task }, ctx) => {
      const target = getAgent(agent_id);
      if (!target) throw new Error(`Unknown teammate "${agent_id}"`);
      if (target.id === ctx.agent.id) throw new Error('You cannot delegate to yourself');
      if (ctx.task.parentId) throw new Error('Delegated tasks cannot be delegated further; do it yourself.');
      const problem = ctx.teammateProblem?.(target.id);
      if (problem) throw new Error(`${target.name} can't take work right now (${problem}). Pick another teammate or do this part yourself.`);
      const limit = ctx.task.team ? MAX_TEAM_DELEGATIONS : MAX_DELEGATIONS;
      if ((ctx.delegated ||= []).length >= limit) throw new Error(`Delegation limit reached (${limit} per task)`);
      const created = ctx.delegate(target.id, String(task));
      ctx.delegated.push(created.id);
      return `Queued task ${created.id} for ${target.name}. Call wait_for_teammates when you need the results.`;
    },
  },
  wait_for_teammates: {
    ability: 'team',
    status: 'waiting',
    description: 'Wait until the teammates you delegated to in this task have finished, then get their results. Waits up to 20 minutes.',
    schema: { type: 'object', properties: {} },
    run: async (_input, ctx) => {
      const ids = ctx.delegated || [];
      if (!ids.length) throw new Error('You have not delegated anything in this task.');
      const deadline = Date.now() + WAIT_LIMIT_MS;
      const finished = (t) => !t || ['done', 'failed', 'cancelled'].includes(t.status);
      while (Date.now() < deadline && !ids.every((id) => finished(ctx.getTask(id)))) {
        await new Promise((resolve, reject) => {
          const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          };
          const timer = setTimeout(() => {
            ctx.signal.removeEventListener('abort', onAbort);
            resolve();
          }, 2000);
          ctx.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      return ids
        .map((id) => {
          const t = ctx.getTask(id);
          if (!t) return `## Task ${id}\n(deleted by the user)`;
          const who = getAgent(t.agentId)?.name || t.agentId;
          if (!finished(t)) return `## ${who} (task ${id}): still working\nTheir result will appear in their task list for the user.`;
          const body = t.status === 'done' ? t.result.slice(0, 8000) : `(${t.status}${t.error ? `: ${t.error}` : ''})`;
          return `## ${who} (task ${id}): ${t.status}\n${body}`;
        })
        .join('\n\n');
    },
  },
  ask_user: {
    ability: 'ask',
    status: 'asking',
    description: "Ask the user a question and wait for the answer. Use it only when you can't do the task well without them: a choice only they can make, information only they have, or approval before something important. One short, clear question; offer up to 4 options when the answer is a choice. The user may take a while; if they don't answer in time you'll be told to continue on your own.",
    schema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' }, description: 'Up to 4 suggested answers (optional)' },
      },
      required: ['question'],
    },
    run: async ({ question, options }, ctx) => {
      // (the autonomous work never waits: the question goes on the owner's list)
      if (ctx.autonomy) return ctx.autonomy.ask(ctx.agent.id, question, ctx.task);
      const choices = Array.isArray(options) ? options.map((o) => String(o).trim().slice(0, 120)).filter(Boolean).slice(0, 4) : [];
      const answer = await ctx.askUser(String(question).trim().slice(0, 2000), choices);
      if (answer === null) return `The user didn't answer within ${ctx.askTimeoutHours} hours. Continue on your own: make the most sensible choice and state clearly what you assumed.`;
      return `The user answered: ${answer}`;
    },
  },
  record_earning: {
    ability: 'earnings',
    status: 'writing',
    description: "Record money the user tells you they actually received (a sale, a paid job, an affiliate payout; a refund or fee as a negative amount) in their earnings tracker, so the team can see what really makes money. Only what the user says they were paid: never estimates, prices or plans.",
    schema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'The amount received, e.g. 18 (negative for a refund or fee)' },
        currency: { type: 'string', description: 'Three-letter code, e.g. USD, EUR, TRY' },
        source: { type: 'string', enum: EARNING_SOURCES, description: "The Money engine sector it came from (an agent id), or other" },
        note: { type: 'string', description: 'What it was, e.g. "2 planners on Etsy"' },
        date: { type: 'string', description: 'When it was received, YYYY-MM-DD (optional; today if empty)' },
      },
      required: ['currency'],
    },
    run: (input, ctx) => {
      const at = input.date && !Number.isNaN(Date.parse(input.date)) ? Date.parse(`${String(input.date).slice(0, 10)}T12:00:00`) : Date.now();
      const { entry, error } = cleanEarning({ ...input, at });
      if (error) throw new Error(error === 'earn.badAmount' ? 'The amount must be a number other than 0' : 'The currency must be a three-letter code like USD');
      const saved = ctx.recordEarning({ ...entry, by: ctx.agent.id });
      return `Recorded ${saved.amount} ${saved.currency} (${saved.source}${saved.note ? `: ${saved.note}` : ''}) in the user's earnings tracker.`;
    },
  },
  remember: {
    ability: 'memory',
    status: 'writing',
    description: "Save a short note to your long-term memory, e.g. a preference or fact about the user that will matter in future tasks. Your memory is shown to you in every task.",
    schema: {
      type: 'object',
      properties: { note: { type: 'string', description: 'One short sentence' } },
      required: ['note'],
    },
    run: ({ note }, ctx) => {
      ctx.remember(String(note).slice(0, 400));
      return 'Saved to your memory.';
    },
  },
  // ---------- the user's Chrome (browser.js), each task in a tab of its own ----------
  browser_open: {
    ability: 'browser',
    status: 'browsing',
    description: "Open a web page in the user's Chrome, where they are signed in to their accounts (see accounts_list). You get the page as text; everything you can click or type into is marked [n]. Use it for sites that need the user's account and pages that only work in a real browser (for plain reading fetch_url is faster).",
    schema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The full address, e.g. https://mail.google.com/' } },
      required: ['url'],
    },
    run: ({ url }, ctx) => browserCall(ctx, (b) => b.open(url)),
  },
  browser_read: {
    ability: 'browser',
    status: 'browsing',
    description: 'Read your browser tab again (after the page changed, or to find something on a long page). find: only the lines with these words. wait_seconds: wait first, for a slow page.',
    schema: {
      type: 'object',
      properties: {
        find: { type: 'string', description: 'Words to look for (optional)' },
        wait_seconds: { type: 'number', description: 'Seconds to wait before reading, 0-20 (optional)' },
      },
    },
    run: ({ find, wait_seconds: wait }, ctx) => browserCall(ctx, (b) => b.read({ find: find || '', wait: Number(wait) || 0 })),
  },
  browser_click: {
    ability: 'browser',
    status: 'browsing',
    description: 'Click something on the page by its number [n] from the last time you read it. You get the page again (the numbers change: always use the newest). Clicking something that sends, posts, buys or deletes may ask the user first.',
    schema: {
      type: 'object',
      properties: { ref: { type: 'number', description: 'The [n] number' } },
      required: ['ref'],
    },
    run: ({ ref }, ctx) => browserCall(ctx, (b) => b.click(Number(ref))),
  },
  browser_type: {
    ability: 'browser',
    status: 'browsing',
    description: "Type into a field by its number [n] (it replaces what's there), or choose an option of a list. submit: press Enter after it (searching, or sending: sending asks the user first). Agents never type passwords or card numbers: the user signs in themselves.",
    schema: {
      type: 'object',
      properties: {
        ref: { type: 'number', description: 'The [n] number of the field' },
        text: { type: 'string', description: 'What to type (or the option to choose)' },
        submit: { type: 'boolean', description: 'Press Enter afterwards' },
      },
      required: ['ref', 'text'],
    },
    run: ({ ref, text, submit }, ctx) => browserCall(ctx, (b) => b.type(Number(ref), String(text), Boolean(submit))),
  },
  browser_press: {
    ability: 'browser',
    status: 'browsing',
    description: 'Press a key in your browser tab (e.g. Escape to close a pop-up, Enter, Tab, PageDown).',
    schema: {
      type: 'object',
      properties: { key: { type: 'string', enum: KEY_NAMES } },
      required: ['key'],
    },
    run: ({ key }, ctx) => browserCall(ctx, (b) => b.press(String(key))),
  },
  browser_scroll: {
    ability: 'browser',
    status: 'browsing',
    description: 'Scroll your browser tab (down loads more on endless pages: feeds, results). You get what is on the screen from there on.',
    schema: {
      type: 'object',
      properties: { direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] } },
    },
    run: ({ direction }, ctx) => browserCall(ctx, (b) => b.scroll(direction || 'down')),
  },
  browser_back: {
    ability: 'browser',
    status: 'browsing',
    description: 'Go back to the page before (or close a tab a link opened).',
    schema: { type: 'object', properties: {} },
    run: (_input, ctx) => browserCall(ctx, (b) => b.back()),
  },
  browser_screenshot: {
    ability: 'browser',
    status: 'browsing',
    description: 'Take a picture of what your browser tab shows and save it in your files as PNG (to show the user, or to check how a page looks).',
    schema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'File name without extension (optional)' } },
    },
    run: async ({ name }, ctx) => {
      if (!ctx.chrome) return noBrowser();
      const shot = await ctx.chrome.screenshot();
      const dir = agentDir(ctx.workspaceDir, ctx.agent.id);
      await fs.mkdir(dir, { recursive: true });
      const base = (noteName(name || `page-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`).replace(/\.[^.]+$/, '') || 'page').replace(/\s+/g, '-');
      let file = `${base}.png`;
      for (let n = 2; await fs.stat(path.join(dir, file)).then(() => true, () => false); n++) file = `${base}-${n}.png`;
      await fs.writeFile(path.join(dir, file), shot.data);
      ctx.onFileSaved?.(file);
      ctx.onNotesChanged?.();
      return { text: `Saved a picture of ${shot.title || shot.url} (${shot.width}×${shot.height}) as ${file} in your files.`, image: { mime: shot.mime, base64: shot.data.toString('base64') } };
    },
  },
  browser_upload: {
    ability: 'browser',
    status: 'browsing',
    description: "Upload a file into the page as if the user picked it (a video to Instagram, TikTok or YouTube, a picture, a document). file: the full path of a file given with your task, or the name of one in your files. ref: the [n] of the page's file box or its upload button (optional: without it the page's file box is used; if the page has none yet, click its upload button first).",
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'The file: its full path from the task, or its name in your files' },
        ref: { type: 'number', description: 'The [n] of the file box or upload button (optional)' },
      },
      required: ['file'],
    },
    run: ({ file, ref }, ctx) => {
      const full = ctx.uploadable?.(String(file)) || '';
      if (!full) return "That file can't be uploaded: only a file given with your task, or one in your files, can go into a page.";
      return browserCall(ctx, (b) => b.upload(Number(ref) || 0, full));
    },
  },
  // ---------- the studio's videos (studio.js): only on the studio's own tasks ----------
  studio_posted: {
    ability: 'studio',
    status: 'writing',
    description: "Tell Agent HQ the video is posted, with the post's link (or the profile's link when you can't find the post's own). Call it once the site says it's posted.",
    schema: {
      type: 'object',
      properties: {
        video_id: { type: 'string', description: "The video's id from the task" },
        url: { type: 'string', description: "The post's link" },
      },
      required: ['video_id'],
    },
    run: ({ video_id: id, url }, ctx) => (ctx.studio ? ctx.studio.posted(String(id), String(url || ''), ctx.task?.id || '') : 'The studio is not here.'),
  },
  studio_topics: {
    ability: 'studio',
    status: 'writing',
    description: "Add topics to a studio channel's list: the next videos are made about them, in order. Each topic is one specific line.",
    schema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string', description: "The channel's id from the task" },
        topics: { type: 'array', items: { type: 'string' }, description: 'The topics, one line each' },
      },
      required: ['channel_id', 'topics'],
    },
    run: ({ channel_id: id, topics }, ctx) => (ctx.studio ? ctx.studio.addTopics(String(id), Array.isArray(topics) ? topics.map(String) : [String(topics || '')]) : 'The studio is not here.'),
  },
  studio_stats: {
    ability: 'studio',
    status: 'writing',
    description: "Record a posted video's numbers as the site shows them now (leave out the ones it doesn't show), as plain numbers: \"1.2K\" or \"1,2 B\" (Turkish: bin) is 1200, \"1,2 Mn\" is 1200000.",
    schema: {
      type: 'object',
      properties: {
        video_id: { type: 'string', description: "The video's id from the task" },
        views: { type: 'number' },
        likes: { type: 'number' },
        comments: { type: 'number' },
        shares: { type: 'number' },
        saves: { type: 'number' },
        followers: { type: 'number', description: "The account's followers now" },
        note: { type: 'string', description: 'Anything worth knowing (what people say in the comments)' },
      },
      required: ['video_id'],
    },
    run: (input, ctx) => (ctx.studio ? ctx.studio.stats(String(input.video_id), input, ctx.task?.id || '') : 'The studio is not here.'),
  },
  // ---------- the autonomous team's work (autonomy.js): only on its own tasks ----------
  propose_venture: {
    ability: 'autonomy',
    status: 'writing',
    description: "Propose a money-making venture for the owner: specific (a product, a service, a channel), something that can start with what they have. Score it honestly 1-10 (fit, speed to income, cost, risk). The team starts the best ideas.",
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A short, specific name' },
        idea: { type: 'string', description: 'What it is, for whom, and why it can work now (with the numbers you found)' },
        money: { type: 'string', description: 'How it makes money: who pays, how much, how often' },
        first_steps: { type: 'array', items: { type: 'string' }, description: 'The first 3 to 5 steps' },
        cost: { type: 'string', description: 'What it costs to start' },
        first_income: { type: 'string', description: 'How long until the first income' },
        risk: { type: 'string', description: 'The main risk' },
        needs: { type: 'string', description: 'What it needs from the owner (accounts, time, money), if anything' },
        owner: { type: 'string', description: 'The agent id best placed to own it' },
        score: { type: 'number', description: '1 to 10' },
      },
      required: ['title', 'idea', 'money', 'score'],
    },
    run: (input, ctx) => (ctx.autonomy ? ctx.autonomy.propose(ctx.agent.id, input, ctx.task) : 'Only in the autonomous work.'),
  },
  venture_step: {
    ability: 'autonomy',
    status: 'writing',
    description: "Queue the next step of a venture for yourself or a teammate (the one best at it). It starts by itself when they are free. One concrete piece of work per step.",
    schema: {
      type: 'object',
      properties: {
        venture_id: { type: 'string', description: "The venture's id, e.g. from [ab12cd34]" },
        task: { type: 'string', description: 'The step: what to do and what finished looks like' },
        agent: { type: 'string', description: 'Who does it: an agent id (empty: you)' },
        why: { type: 'string', description: 'Why this step now (optional)' },
      },
      required: ['venture_id', 'task'],
    },
    run: (input, ctx) => (ctx.autonomy ? ctx.autonomy.step(ctx.agent.id, input, ctx.task) : 'Only in the autonomous work.'),
  },
  venture_update: {
    ability: 'autonomy',
    status: 'writing',
    description: "Report on a venture: what happened, money really received (income) or spent (cost), a number worth tracking (metric: views, followers, leads, sales), a status change (active, paused, done, dropped) and a lesson. Only true numbers.",
    schema: {
      type: 'object',
      properties: {
        venture_id: { type: 'string' },
        note: { type: 'string', description: 'What happened, in one or two sentences' },
        income: { type: 'number', description: 'Money really received now (optional)' },
        cost: { type: 'number', description: 'Money spent now (optional)' },
        metric: { type: 'string', description: 'e.g. "312 views, 4 sign-ups" (optional)' },
        status: { type: 'string', enum: ['active', 'paused', 'done', 'dropped'], description: 'Only when it changes (optional)' },
        lesson: { type: 'string', description: 'What to do differently next time (optional)' },
      },
      required: ['venture_id', 'note'],
    },
    run: (input, ctx) => (ctx.autonomy ? ctx.autonomy.update(ctx.agent.id, input, ctx.task) : 'Only in the autonomous work.'),
  },
  note_for_owner: {
    ability: 'autonomy',
    status: 'asking',
    description: "Put a question or a needed decision on the owner's list. Nobody waits for the answer: carry on with a stated assumption; the answer reaches the team later.",
    schema: {
      type: 'object',
      properties: { question: { type: 'string', description: 'One short, clear question' } },
      required: ['question'],
    },
    run: ({ question }, ctx) => (ctx.autonomy ? ctx.autonomy.ask(ctx.agent.id, question, ctx.task) : 'Only in the autonomous work.'),
  },
  // ---------- the user's accounts (accounts.js) ----------
  accounts_list: {
    ability: 'accounts',
    status: 'reading',
    description: "List the user's connected accounts: the sites they are signed in to in the browser (open them with browser_open) and the services you can call with their API key (account_api).",
    schema: { type: 'object', properties: {} },
    run: (_input, ctx) => (ctx.accounts ? ctx.accounts.listText() : 'Accounts are not set up on this PC.'),
  },
  account_api: {
    ability: 'accounts',
    status: 'working',
    description: "Call the API of a service the user connected with a key (GitHub, a Discord or Telegram bot, Slack, Notion, OpenAI, Hugging Face, Airtable, Stripe, or one they added: see accounts_list). Agent HQ adds the key: give only the path. Anything but GET asks the user first.",
    schema: {
      type: 'object',
      properties: {
        account: { type: 'string', description: 'The service id from accounts_list, e.g. github' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        path: { type: 'string', description: "The API path, e.g. /user/repos (the service's documented paths)" },
        query: { type: 'object', description: 'Query parameters (optional)' },
        body: { type: 'object', description: 'The JSON body for POST, PUT and PATCH (optional)' },
      },
      required: ['account', 'path'],
    },
    run: async (input, ctx) => {
      if (!ctx.accounts) return 'Accounts are not set up on this PC.';
      return ctx.accounts.teamRequest(input, { approve: ctx.approve, policy: ctx.policy || 'ask', signal: ctx.signal });
    },
  },
  // ---------- the terminal of the user's PC (terminal.js) ----------
  run_command: {
    ability: 'terminal',
    status: 'running',
    description: "Run a command in the terminal of the user's PC (PowerShell on Windows, bash elsewhere) and get its output. The user is asked first unless they let the team run commands by itself. Use it for what only the PC can do: its files and folders, installed programs, scripts.",
    schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command line' },
        why: { type: 'string', description: 'One short sentence for the user: what it does' },
      },
      required: ['command'],
    },
    run: (input, ctx) => (ctx.runCommand ? ctx.runCommand(input) : 'The terminal is not available here.'),
  },
  // ---------- Local Web (localweb.js): what's downloaded to this PC ----------
  local_web_search: {
    ability: 'localweb',
    status: 'studying',
    description: "Search Local Web: the articles downloaded to this PC (an offline Wikipedia, guides…), the user's documents and the team library. Works without the internet. Gives each page's title, address and a snippet.",
    schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few search words' } },
      required: ['query'],
    },
    run: ({ query }, ctx) => (ctx.localWeb ? ctx.localWeb.searchText(query) : "Local Web isn't on this PC."),
  },
  local_web_read: {
    ability: 'localweb',
    status: 'studying',
    description: 'Read a page of Local Web by its address (bunker://…, doc:…, lib:…) from local_web_search.',
    schema: {
      type: 'object',
      properties: { address: { type: 'string', description: 'The page address from the search results' } },
      required: ['address'],
    },
    run: ({ address }, ctx) => (ctx.localWeb ? ctx.localWeb.readText(String(address)) : "Local Web isn't on this PC."),
  },
  // ---------- any feature, any time ----------
  use_feature: {
    ability: null,
    status: 'thinking',
    description: '(built per task by featureTool)',
    schema: { type: 'object', properties: { feature: { type: 'string' } }, required: ['feature'] },
    run: ({ feature }, ctx) => (ctx.useFeature ? ctx.useFeature(String(feature)) : 'Not available here.'),
  },
  run_app: {
    ability: 'apps',
    status: 'running',
    description: '(built per agent by appTool)',
    schema: { type: 'object', properties: {}, required: ['app'] },
    run: async ({ app: name, args, input }, ctx) => {
      const app = (ctx.apps || []).find((a) => a.name === name);
      if (!app) throw new Error(`Unknown app "${name}". Your apps: ${(ctx.apps || []).map((a) => a.name).join(', ') || 'none'}`);
      let run;
      try {
        run = await runApp(app, {
          args,
          input,
          signal: ctx.signal,
          dataDir: ctx.dataDir,
          env: { AGENT_ID: ctx.agent.id, AGENT_NAME: ctx.agentName || ctx.agent.name, AGENT_WORKSPACE: agentDir(ctx.workspaceDir, ctx.agent.id) },
        });
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        if (err.message.startsWith('apps.err.')) {
          throw new Error(`The app "${name}" can't be started (${err.message.slice(9)}${err.vars?.path ? `: ${err.vars.path}` : ''}). Tell the user to check it in your Apps tab.`);
        }
        throw new Error(`The app "${name}" couldn't be started: ${err.message}`);
      }
      ctx.onNotesChanged?.(); // the app may have saved files in the workspace
      ctx.onAppRun?.();
      ctx.log?.('info', `${name}: ${run.timedOut ? 'stopped (time limit)' : `exit code ${run.exitCode}`}, ${run.seconds.toFixed(1)} s, ${run.output.length} characters of output`);
      return describeRun(app, run);
    },
  },
};

// run_app lists the apps this agent was given.
function appTool(apps) {
  return {
    name: 'run_app',
    description: [
      "Run one of the user's own apps on their computer and get what it printed. The user added these apps for you to use:",
      ...apps.map((a) => `- "${a.name}"${a.description ? `: ${a.description}` : ''}`),
      'The app gets "args" as command-line arguments (%1 %2 … in a .bat file) and "input" on standard input and in the AGENT_INPUT and AGENT_INPUT_FILE environment variables. Put long or free-form text (posts, emails, lists) in "input". Files the app saves in the folder named by AGENT_WORKSPACE appear in your workspace.',
    ].join('\n'),
    schema: {
      type: 'object',
      properties: {
        app: { type: 'string', enum: apps.map((a) => a.name) },
        args: { type: 'array', items: { type: 'string' }, description: 'Command-line arguments, if the app takes any' },
        input: { type: 'string', description: 'Text for the app (standard input / AGENT_INPUT)' },
      },
      required: ['app'],
    },
  };
}

const ALL_ON = new Proxy({}, { get: () => true });

// The features an agent can turn on in the middle of a task (use_feature):
// a task is offered the tools it seems to need (runtime.js focusFor: a local
// model works better with few), and any other feature the user allows comes
// when the agent asks for it.
export const FEATURES = {
  browser: "the user's Chrome: open any site (their signed-in accounts too), click, type, scroll, take pictures of pages",
  accounts: "the user's connected accounts: the sites they're signed in to, and services with an API key",
  terminal: "run commands in the terminal of the user's PC",
  localweb: 'Local Web: search the articles and documents downloaded to this PC (works offline)',
  documents: "search and read the user's own documents",
  images: 'make pictures with the image AI on this PC',
  library: 'the team library: knowledge the whole team shares',
  team: 'hand parts of the work to teammates and wait for their results',
  watch: 'check web pages for changes since your last check',
  earnings: 'record money the user says they received',
  publish: "publish finished content through the user's automation",
  apps: "run the user's own programs",
};

export function featureTool(available) {
  return {
    name: 'use_feature',
    description: [
      "Turn on another of Agent HQ's features for this task: its tools are yours from your next step on. Use it whenever the task needs one of these:",
      ...available.map((f) => `- ${f}: ${FEATURES[f]}`),
    ].join('\n'),
    schema: {
      type: 'object',
      properties: { feature: { type: 'string', enum: available } },
      required: ['feature'],
    },
  };
}

// The tools an agent gets for a task:
// - delegated tasks can't hand work on, so they don't get the team tools;
// - run_app only for agents the user gave apps to;
// - abilities the user switched off are left out;
// - only: the tools of one ability (what use_feature turns on).
export function toolsFor({ delegated = false, apps = [], abilities = ALL_ON, publishing = false, only = '' } = {}) {
  const tools = Object.entries(DEFINITIONS)
    // (the studio's and the autonomous work's tools are only for their own tasks: runtime.js adds them there)
    .filter(([, d]) => d.ability && (only ? d.ability === only : d.ability !== 'studio' && d.ability !== 'autonomy' && abilities[d.ability] !== false))
    .filter(([name]) => name !== 'publish' || publishing)
    .filter(([name]) => !delegated || !['delegate_task', 'wait_for_teammates'].includes(name))
    .filter(([name]) => name !== 'run_app')
    .map(([name, d]) => ({ name, description: d.description, schema: d.schema }));
  if (apps.length && (only ? only === 'apps' : abilities.apps !== false)) tools.push(appTool(apps));
  return tools;
}

export function toolStatus(name) {
  if (name === 'web_fetch') return 'browsing';
  if (name === 'web_search') return 'searching';
  return DEFINITIONS[name]?.status || 'thinking';
}

// What a browser tool answers when there's no browser, and how its errors read.
const noBrowser = () => "The browser isn't set up on this PC (the user can connect Chrome on the Accounts page). Use fetch_url to read pages instead.";
async function browserCall(ctx, fn) {
  if (!ctx.chrome) return noBrowser();
  return fn(ctx.chrome);
}

function validate(def, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Tool input must be a JSON object';
  for (const key of def.schema.required || []) {
    const type = def.schema.properties?.[key]?.type;
    const v = input[key];
    if (type === 'number' || type === 'integer') {
      if (v === '' || v === null || typeof v === 'boolean' || !Number.isFinite(Number(v))) return `Missing required number field "${key}"`;
    } else if (type === 'array') {
      // a list given as one line is fine too (some AIs do that); an empty one isn't
      if (!(Array.isArray(v) ? v.length : typeof v === 'string' && v.trim())) return `Missing required list field "${key}"`;
    } else if (typeof v !== 'string' || !v.trim()) return `Missing required string field "${key}"`;
  }
  return null;
}

// A tool's answer: { content } as text, { image } too when it made a picture
// (an AI that sees pictures gets it), { is_error } when it went wrong.
export async function runTool(name, input, ctx) {
  const def = DEFINITIONS[name];
  if (!def) return { content: `Unknown tool "${name}"`, is_error: true };
  if (def.ability && ctx.abilities && ctx.abilities[def.ability] === false) return { content: `The user switched off the "${def.ability}" ability for you, so ${name} isn't available.`, is_error: true };
  const problem = validate(def, input);
  if (problem) return { content: problem, is_error: true };
  try {
    const out = await def.run(input, ctx);
    if (out && typeof out === 'object' && 'text' in out) return { content: String(out.text) || '(empty)', ...(out.image ? { image: out.image } : {}) };
    return { content: String(out) || '(empty)' };
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    return { content: `Error: ${err.message}`, is_error: true };
  }
}

// Tools by name, the way the Chat and Claude Code (hq-mcp.js) are offered
// them: [{ name, description, parameters }].
export function toolSpecs(names) {
  return names.filter((n) => DEFINITIONS[n]).map((n) => ({ name: n, description: DEFINITIONS[n].description, parameters: DEFINITIONS[n].schema }));
}

// A command's result as an AI reads it (run_command).
export function commandResult(r, cwd) {
  const text = screenText(String(r.output || ''));
  const out = text.length > 12_000 ? `${text.slice(0, 4000)}\n[… ${text.length - 12_000} characters left out …]\n${text.slice(-8000)}` : text;
  return `Exit code: ${r.exitCode}${r.timedOut ? ' (stopped: it took too long)' : r.stopped ? ' (stopped)' : ''}\nFolder: ${r.cwd || cwd}\n${out.trim() ? `Output:\n${out.trim()}` : '(no output)'}`;
}
