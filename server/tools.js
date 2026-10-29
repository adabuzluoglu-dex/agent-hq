import fs from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { AGENTS, getAgent } from './agents.js';
import { runApp, describeRun } from './apps.js';
import { calculate } from './calc.js';
import { comparePage, describeComparison } from './watch.js';
import { binaryNote, decodeText, imageType, kindOf, officeText } from '../public/js/extract.js';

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

async function readLimited(res) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  while (size < MAX_BODY) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString('utf8');
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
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

// DuckDuckGo first; Bing when DuckDuckGo throttles us or finds nothing.
async function webSearch({ query }, { signal }) {
  let results = [];
  try {
    results = await searchDuckDuckGo(query, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  if (!results.length) results = await searchBing(query, signal);
  return formatResults(query, results);
}

async function fetchUrl({ url }, { signal }) {
  const { res, url: finalUrl } = await safeFetch(url, { signal });
  if (!res.ok) return `HTTP ${res.status} when fetching ${finalUrl}`;
  const type = res.headers.get('content-type') || '';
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
      return `Saved ${name} (${body.length} characters).`;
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
          const timer = setTimeout(resolve, 2000);
          ctx.signal.addEventListener('abort', () => (clearTimeout(timer), reject(new Error('aborted'))), { once: true });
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
      const choices = Array.isArray(options) ? options.map((o) => String(o).trim().slice(0, 120)).filter(Boolean).slice(0, 4) : [];
      const answer = await ctx.askUser(String(question).trim().slice(0, 2000), choices);
      if (answer === null) return `The user didn't answer within ${ctx.askTimeoutHours} hours. Continue on your own: make the most sensible choice and state clearly what you assumed.`;
      return `The user answered: ${answer}`;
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

// The tools an agent gets for a task:
// - Anthropic models get Anthropic's own server-side web search/fetch tools
//   instead of the DuckDuckGo-based ones (see providers.js);
// - delegated tasks can't hand work on, so they don't get the team tools;
// - run_app only for agents the user gave apps to;
// - abilities the user switched off are left out.
export function toolsFor(provider, { delegated = false, apps = [], abilities = ALL_ON } = {}) {
  const tools = Object.entries(DEFINITIONS)
    .filter(([, d]) => abilities[d.ability] !== false)
    .filter(([name]) => provider !== 'anthropic' || !['web_search', 'fetch_url'].includes(name))
    .filter(([name]) => !delegated || !['delegate_task', 'wait_for_teammates'].includes(name))
    .filter(([name]) => name !== 'run_app')
    .map(([name, d]) => ({ name, description: d.description, schema: d.schema }));
  if (apps.length && abilities.apps !== false) tools.push(appTool(apps));
  return tools;
}

export function toolStatus(name) {
  if (name === 'web_fetch') return 'browsing';
  if (name === 'web_search') return 'searching';
  return DEFINITIONS[name]?.status || 'thinking';
}

function validate(def, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Tool input must be a JSON object';
  for (const key of def.schema.required || []) {
    if (typeof input[key] !== 'string' || !input[key].trim()) return `Missing required string field "${key}"`;
  }
  return null;
}

export async function runTool(name, input, ctx) {
  const def = DEFINITIONS[name];
  if (!def) return { content: `Unknown tool "${name}"`, is_error: true };
  if (ctx.abilities && ctx.abilities[def.ability] === false) return { content: `The user switched off the "${def.ability}" ability for you, so ${name} isn't available.`, is_error: true };
  const problem = validate(def, input);
  if (problem) return { content: problem, is_error: true };
  try {
    const out = await def.run(input, ctx);
    return { content: String(out) || '(empty)' };
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    return { content: `Error: ${err.message}`, is_error: true };
  }
}
