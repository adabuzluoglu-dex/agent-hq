// Chrome for the team: the agents, the Chat and Claude Code use a real
// browser (Chrome, or Edge, Brave or Chromium) the way a person does: they
// open pages, read them, click, type, scroll and take pictures of them, in
// the accounts the user is signed in to there (accounts.js).
//
// Agent HQ talks to the browser through the DevTools protocol (CDP), the one
// Chrome's own developer tools use, over a WebSocket (Node's own: nothing
// extra to install). Two ways to connect:
//
//   own     Agent HQ starts the browser with a profile of its own
//           (data/chrome-profile): the user signs in to the accounts the team
//           may use there, once, and they stay signed in. Chrome only allows
//           remote control of a profile that isn't the user's everyday one,
//           so this is the way that always works. Shown or hidden (headless).
//   attach  Agent HQ connects to a browser that is already open with remote
//           debugging on (an address like http://127.0.0.1:9222, or found by
//           itself: the DevToolsActivePort file a Chrome writes when its
//           remote debugging is switched on in chrome://inspect).
//
// Each task, chat or sign-in gets a tab of its own (an "owner": task:<id>,
// chat:<id>, login:<service>), so agents working at once don't get in each
// other's way, and the user can watch every one of them (the Accounts page
// shows them with a picture). A page is read as text with numbered marks
// ([12] button "Sign in"): the AI clicks and types by those numbers.
//
// What the team may do there is the user's choice (settings.policy):
//   ask   clicks and typing go ahead, but anything that sends, posts, buys,
//         pays or deletes asks the user first (the default);
//   read  only open, read, scroll and take pictures;
//   free  everything without asking.
// Always: no password or card number is typed by an AI (the user signs in
// themselves), pages on this PC and the local network are off limits unless
// the user allows them, and Agent HQ's own address never.

import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const BROWSER_KINDS = ['chrome', 'edge', 'brave', 'chromium'];
export const BROWSER_NAMES = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave', chromium: 'Chromium' };
export const POLICIES = ['ask', 'read', 'free'];
export const WORKERS = ['auto', 'local', 'claude', 'gemini'];
export const BROWSER_DEFAULTS = { mode: 'own', kind: 'auto', path: '', address: '', visible: true, policy: 'ask', allowLocal: false, keepTabs: false, worker: 'auto' };

const READ_CHARS = 12_000; // what one look at a page gives the AI
const MAX_LINES_CHARS = 400_000; // what a page's text may be at most, for finding words in it
const LOAD_MS = 25_000;
const IDLE_TAB_MS = 45 * 60_000; // a tab nobody used for this long is closed
const MAX_TABS = 24;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class BrowserError extends Error {
  // key: the words on the screen (locales); message: what an AI is told
  constructor(key, message, detail = '') {
    super(message || key);
    this.key = key;
    this.detail = String(detail || '').slice(0, 300);
  }
}

// The settings, cleaned (config.js keeps them as config.data.browser).
export function cleanBrowser(raw, before = {}) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const was = { ...BROWSER_DEFAULTS, ...(before && typeof before === 'object' ? before : {}) };
  const pick = (k) => (k in t ? t[k] : was[k]);
  const yes = (v) => v === true || v === 'true' || v === 'on';
  const address = String(pick('address') || '').trim().slice(0, 300);
  return {
    mode: pick('mode') === 'attach' ? 'attach' : 'own',
    kind: [...BROWSER_KINDS, 'path'].includes(pick('kind')) ? pick('kind') : 'auto',
    path: String(pick('path') || '').trim().slice(0, 500),
    address: /^(https?|wss?):\/\/[^\s]+$/i.test(address) || /^[\w.-]+:\d{2,5}$/.test(address) ? address : '',
    visible: 'visible' in t ? yes(t.visible) : was.visible !== false,
    policy: POLICIES.includes(pick('policy')) ? pick('policy') : 'ask',
    allowLocal: 'allowLocal' in t ? yes(t.allowLocal) : Boolean(was.allowLocal),
    keepTabs: 'keepTabs' in t ? yes(t.keepTabs) : Boolean(was.keepTabs),
    worker: WORKERS.includes(pick('worker')) ? pick('worker') : 'auto',
  };
}

// ---------- finding the browser on this PC ----------

// Where each browser is installed, for this system (paths only; nothing is checked here).
export function browserCandidates({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const out = [];
  const add = (kind, p) => p && out.push({ kind, name: BROWSER_NAMES[kind], path: p });
  if (platform === 'win32') {
    const P = path.win32;
    const pf = env.PROGRAMFILES || env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['PROGRAMFILES(X86)'] || env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const lad = env.LOCALAPPDATA || P.join(home, 'AppData', 'Local');
    for (const base of [pf, pf86, lad]) add('chrome', P.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    for (const base of [pf86, pf]) add('edge', P.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    for (const base of [pf, pf86, lad]) add('brave', P.join(base, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'));
    add('chromium', P.join(lad, 'Chromium', 'Application', 'chrome.exe'));
  } else if (platform === 'darwin') {
    const P = path.posix;
    for (const base of ['/Applications', P.join(home, 'Applications')]) {
      add('chrome', P.join(base, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'));
      add('edge', P.join(base, 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'));
      add('brave', P.join(base, 'Brave Browser.app', 'Contents', 'MacOS', 'Brave Browser'));
      add('chromium', P.join(base, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
    }
  } else {
    const P = path.posix;
    const dirs = String(env.PATH || '/usr/local/bin:/usr/bin:/bin').split(':').filter(Boolean);
    const names = { chrome: ['google-chrome', 'google-chrome-stable'], edge: ['microsoft-edge', 'microsoft-edge-stable'], brave: ['brave-browser', 'brave'], chromium: ['chromium', 'chromium-browser'] };
    for (const [kind, list] of Object.entries(names)) for (const n of list) for (const d of dirs) add(kind, P.join(d, n));
    add('chrome', '/opt/google/chrome/chrome');
    add('edge', '/opt/microsoft/msedge/msedge');
    add('brave', '/opt/brave.com/brave/brave');
    add('chromium', '/snap/bin/chromium');
  }
  return out;
}

// The browsers that are really there (one per kind, in the order of BROWSER_KINDS).
// HQ_CHROME_BIN names one by hand (the checks use it).
export function findBrowsers({ platform = process.platform, env = process.env, home = os.homedir(), exists = fileExists } = {}) {
  const found = [];
  if (env.HQ_CHROME_BIN && exists(env.HQ_CHROME_BIN)) found.push({ kind: kindFromPath(env.HQ_CHROME_BIN), name: BROWSER_NAMES[kindFromPath(env.HQ_CHROME_BIN)], path: env.HQ_CHROME_BIN, given: true });
  for (const c of browserCandidates({ platform, env, home })) {
    if (found.some((f) => f.kind === c.kind || f.path === c.path)) continue;
    if (exists(c.path)) found.push(c);
  }
  return found.sort((a, b) => (b.given ? 1 : 0) - (a.given ? 1 : 0) || BROWSER_KINDS.indexOf(a.kind) - BROWSER_KINDS.indexOf(b.kind));
}

function kindFromPath(p) {
  const s = String(p).toLowerCase();
  if (/msedge|microsoft.edge/.test(s)) return 'edge';
  if (/brave/.test(s)) return 'brave';
  if (/chromium|chrome-linux|headless/.test(s)) return 'chromium';
  return 'chrome';
}

function fileExists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// The everyday profile folders, where an open browser with remote debugging
// switched on writes its DevToolsActivePort (for "connect to my open Chrome").
export function profileDirs({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'win32') {
    const P = path.win32;
    const lad = env.LOCALAPPDATA || P.join(home, 'AppData', 'Local');
    return [
      { kind: 'chrome', dir: P.join(lad, 'Google', 'Chrome', 'User Data') },
      { kind: 'edge', dir: P.join(lad, 'Microsoft', 'Edge', 'User Data') },
      { kind: 'brave', dir: P.join(lad, 'BraveSoftware', 'Brave-Browser', 'User Data') },
      { kind: 'chromium', dir: P.join(lad, 'Chromium', 'User Data') },
    ];
  }
  const P = path.posix;
  const base = platform === 'darwin' ? P.join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || P.join(home, '.config');
  return platform === 'darwin'
    ? [
        { kind: 'chrome', dir: P.join(base, 'Google', 'Chrome') },
        { kind: 'edge', dir: P.join(base, 'Microsoft Edge') },
        { kind: 'brave', dir: P.join(base, 'BraveSoftware', 'Brave-Browser') },
        { kind: 'chromium', dir: P.join(base, 'Chromium') },
      ]
    : [
        { kind: 'chrome', dir: P.join(base, 'google-chrome') },
        { kind: 'edge', dir: P.join(base, 'microsoft-edge') },
        { kind: 'brave', dir: P.join(base, 'BraveSoftware', 'Brave-Browser') },
        { kind: 'chromium', dir: P.join(base, 'chromium') },
      ];
}

// "port\n/devtools/browser/<id>" → the WebSocket address, or ''.
export function activePortUrl(text, host = '127.0.0.1') {
  const [port, wsPath] = String(text || '').split(/\r?\n/);
  return /^\d{2,5}$/.test(port?.trim() || '') && /^\/devtools\/browser\/[\w-]+$/.test(wsPath?.trim() || '') ? `ws://${host}:${port.trim()}${wsPath.trim()}` : '';
}

// ---------- addresses the team may open ----------

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = String(ip).toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

// Why the team may not open this address ('' when it may). lookup: for tests.
export async function urlProblem(raw, { allowLocal = false, hqPort = 0, lookup = (h) => dns.lookup(h, { all: true }) } = {}) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return 'Not a web address. Give a full address starting with https://';
  }
  if (!['http:', 'https:'].includes(url.protocol)) return 'Only http and https addresses can be opened.';
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  let addresses;
  if (net.isIP(host)) addresses = [host];
  else if (host === 'localhost' || host.endsWith('.localhost')) addresses = ['127.0.0.1'];
  else {
    try {
      addresses = (await lookup(host)).map((r) => r.address);
    } catch {
      return ''; // (the browser says what's wrong with a name it can't find)
    }
  }
  const local = addresses.some(isPrivateAddress);
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (local && hqPort && port === Number(hqPort) && addresses.some((a) => a.startsWith('127.') || a === '::1')) return "That is Agent HQ's own address: the team doesn't open it in the browser.";
  if (local && !allowLocal) return 'Pages on this PC and the local network are off limits for the team (the user can allow them on the Accounts page).';
  return '';
}

// ---------- the DevTools protocol ----------

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
    this.onclose = null;
    ws.onmessage = (e) => this.receive(e.data);
    ws.onclose = () => this.ended();
    ws.onerror = () => {}; // (the close comes after)
  }

  static connect(url, { timeout = 15_000 } = {}) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        reject(new BrowserError('browser.err.connect', `Couldn't connect to the browser: ${err.message}`));
        return;
      }
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // (gone)
        }
        reject(new BrowserError('browser.err.connect', "The browser didn't answer in time.", 'timeout'));
      }, timeout);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve(new Cdp(ws));
      };
      ws.onerror = (e) => {
        clearTimeout(timer);
        reject(new BrowserError('browser.err.connect', "Couldn't connect to the browser.", e?.message || 'refused'));
      };
    });
  }

  send(method, params = {}, sessionId = undefined, { timeout = 30_000 } = {}) {
    if (this.closed) return Promise.reject(new BrowserError('browser.err.gone', 'The browser was closed.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BrowserError('browser.err.timeout', `The browser didn't answer (${method}).`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new BrowserError('browser.err.gone', 'The browser was closed.', err.message));
      }
    });
  }

  receive(data) {
    let msg;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
    } catch {
      return;
    }
    if (msg.id) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new BrowserError('browser.err.cdp', msg.error.message || 'The browser refused.', p.method));
      else p.resolve(msg.result || {});
      return;
    }
    for (const fn of [...(this.handlers.get(msg.method) || [])]) {
      try {
        fn(msg.params || {}, msg.sessionId || '');
      } catch {
        // (a listener's mistake doesn't stop the others)
      }
    }
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, new Set());
    this.handlers.get(method).add(fn);
    return () => this.handlers.get(method)?.delete(fn);
  }

  ended() {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new BrowserError('browser.err.gone', 'The browser was closed.'));
    }
    this.pending.clear();
    this.onclose?.();
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // (gone)
    }
    this.ended();
  }
}

// ---------- what runs inside the page ----------

// Reads the page as text, with a number for everything that can be clicked or
// typed into; the elements are kept in window.__hqRefs for the next action.
// fromView: start at what's on the screen now (after scrolling).
function pageSnapshot(opts) {
  const LIMIT = opts.limit || 400000;
  const refs = [];
  const lines = [];
  let line = '';
  let size = 0;
  let seen = 0;
  const started = Date.now();
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'OBJECT', 'EMBED', 'HEAD', 'META', 'LINK', 'PATH', 'VIDEO', 'AUDIO', 'MAP']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DETAILS', 'DIALOG', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL', 'BR', 'CAPTION', 'LEGEND', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TBODY', 'THEAD', 'TFOOT']);
  const ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem']);
  const clip = (s, n) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  const push = (text) => {
    if (size > LIMIT) return;
    line += text;
  };
  const flush = (prefix = '') => {
    const t = line.replace(/\s+/g, ' ').trim();
    line = '';
    if (!t || size > LIMIT) return;
    const out = prefix ? `${prefix}${t}` : t;
    lines.push(out);
    size += out.length + 1;
  };
  const shown = (el) => {
    if (el.checkVisibility) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    } else {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
    }
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return true;
    // (an element without a box of its own whose children are shown: display: contents)
    return getComputedStyle(el).display === 'contents';
  };
  const kindOf = (el) => {
    const tag = el.tagName;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (tag === 'A' && el.hasAttribute('href')) return 'link';
    if (tag === 'BUTTON') return 'button';
    if (tag === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'hidden') return null;
      if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
      if (t === 'checkbox' || t === 'radio') return t;
      if (t === 'password') return 'password';
      if (t === 'file') return 'file';
      if (t === 'range') return 'slider';
      return 'textbox';
    }
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'SELECT') return 'select';
    if (tag === 'SUMMARY') return 'button';
    if (el.isContentEditable && el.getAttribute('contenteditable') !== null && !el.parentElement?.isContentEditable) return 'textbox';
    if (ROLES.has(role)) return role === 'searchbox' ? 'textbox' : role;
    if (el.hasAttribute('onclick')) return 'button';
    return null;
  };
  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.innerText || '').join(' ').trim();
      if (t) return t;
    }
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map((l) => l.innerText).join(' ').trim();
      if (t) return t;
    }
    const tag = el.tagName;
    if (tag === 'INPUT' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase())) return el.value || el.type;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return el.getAttribute('placeholder') || el.title || el.getAttribute('name') || '';
    const txt = (el.innerText || el.textContent || '').trim();
    if (txt) return txt;
    const img = el.querySelector('img[alt]');
    if (img && img.alt) return img.alt;
    return el.title || el.getAttribute('data-tooltip') || el.getAttribute('name') || '';
  };
  const mark = (el, kind) => {
    refs.push(el);
    const n = refs.length;
    const name = clip(nameOf(el), 80);
    let text = `[${n}] ${kind === 'password' ? 'password field' : kind === 'file' ? 'file upload' : kind}${name ? ` "${name}"` : ''}`;
    if (kind === 'link') {
      const href = el.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:') && href !== '#') {
        let shown = href;
        try {
          const u = new URL(href, location.href);
          shown = u.origin === location.origin ? u.pathname + u.search : u.href;
        } catch {
          // keep it as written
        }
        text += ` → ${clip(shown, 90)}`;
      }
    } else if (kind === 'textbox') {
      const v = el.isContentEditable ? el.innerText : el.value;
      if (v) text += ` = "${clip(v, 70)}"`;
    } else if (kind === 'select') {
      const chosen = el.selectedOptions?.[0]?.text;
      if (chosen) text += ` = "${clip(chosen, 50)}"`;
      const opts = [...el.options].slice(0, 10).map((o) => clip(o.text, 30)).filter(Boolean);
      if (opts.length) text += ` (options: ${opts.join(', ')}${el.options.length > 10 ? ', …' : ''})`;
    } else if (kind === 'checkbox' || kind === 'radio' || kind === 'switch') {
      const on = el.checked ?? el.getAttribute('aria-checked') === 'true';
      text += on ? ' (checked)' : ' (not checked)';
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') text += ' (disabled)';
    push(` ${text} `);
  };
  const walk = (node, depth) => {
    if (size > LIMIT || seen > 60000 || Date.now() - started > 2500) return;
    if (node.nodeType === 3) {
      push(node.nodeValue);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      const el = node;
      seen++;
      if (SKIP.has(el.tagName)) return;
      if (el.tagName === 'SLOT') {
        for (const c of el.assignedNodes({ flatten: true })) walk(c, depth + 1);
        return;
      }
      if (!shown(el)) return;
      if (opts.fromView && el.getBoundingClientRect().bottom < 0 && getComputedStyle(el).position !== 'fixed') return;
      if (el.tagName === 'IFRAME') {
        let doc = null;
        try {
          doc = el.contentDocument;
        } catch {
          doc = null;
        }
        if (doc?.body) {
          flush();
          walk(doc.body, depth + 1);
          flush();
        }
        return;
      }
      if (el.tagName === 'IMG') {
        const alt = (el.getAttribute('alt') || '').trim();
        if (alt && alt.length > 1) push(` [image: ${clip(alt, 60)}] `);
        return;
      }
      const kind = kindOf(el);
      if (kind) {
        mark(el, kind);
        return; // (its own text is its name)
      }
      const block = BLOCK.has(el.tagName);
      const heading = /^H[1-6]$/.test(el.tagName);
      if (block) flush();
      if (el.tagName === 'TD' || el.tagName === 'TH') push(' | ');
      const kids = el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
      for (const c of kids) walk(c, depth + 1);
      if (block) flush(heading ? `${'#'.repeat(Number(el.tagName[1]))} ` : el.tagName === 'LI' ? '• ' : '');
      return;
    }
    for (const c of node.childNodes) walk(c, depth + 1);
  };
  walk(document.body || document.documentElement, 0);
  flush();
  window.__hqRefs = refs;
  const doc = document.scrollingElement || document.documentElement;
  return {
    url: location.href,
    title: document.title,
    lines,
    refs: refs.length,
    cut: size > LIMIT,
    scroll: { y: Math.round(window.scrollY), height: Math.round(doc.scrollHeight), view: Math.round(window.innerHeight) },
  };
}

// Where a numbered element is, after scrolling it into view (page coordinates
// for the mouse; through same-site frames too), and what it is.
function pageTarget(n) {
  const el = (window.__hqRefs || [])[n - 1];
  if (!el || !el.isConnected) return { error: 'gone' };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  let w = el.ownerDocument.defaultView;
  while (w && w.frameElement) {
    const f = w.frameElement.getBoundingClientRect();
    x += f.left + w.frameElement.clientLeft;
    y += f.top + w.frameElement.clientTop;
    w = w.parent;
  }
  const at = document.elementFromPoint(x, y);
  const inFrame = el.ownerDocument !== document;
  const hit = inFrame ? at && at.tagName === 'IFRAME' : at && (at === el || el.contains(at) || at.contains(el));
  const labelled = el.labels && el.labels.length ? [...el.labels].map((l) => l.innerText).join(' ') : '';
  const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
  const buttonValue = el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase()) ? el.value : '';
  const label = (el.getAttribute('aria-label') || labelled || buttonValue || (isInput ? '' : el.innerText) || el.getAttribute('placeholder') || el.title || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const form = el.form || el.closest('form');
  const search = (f) =>
    Boolean(f) && (f.getAttribute('role') === 'search' || Boolean(f.querySelector('input[type=search]')) || /search|arama|query|\bq\b/i.test(`${f.id} ${f.className} ${f.getAttribute('action') || ''} ${f.getAttribute('name') || ''}`));
  const type = (el.getAttribute('type') || '').toLowerCase();
  const auto = (el.getAttribute('autocomplete') || '').toLowerCase();
  const field = `${el.getAttribute('name') || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
  // (inside a cookie banner)
  let consent = false;
  for (let p = el; p && p !== el.ownerDocument.body; p = p.parentElement) {
    const s = `${p.id || ''} ${typeof p.className === 'string' ? p.className : ''} ${p.getAttribute('aria-label') || ''}`.toLowerCase();
    if (/cookie|consent|gdpr|çerez|onetrust|didomi|\bcmp\b/.test(s)) {
      consent = true;
      break;
    }
  }
  return {
    consent,
    x,
    y,
    hit: Boolean(hit),
    tag: el.tagName,
    type,
    label,
    submit: el.tagName === 'BUTTON' ? (type || 'submit') === 'submit' && Boolean(form) : type === 'submit' || type === 'image',
    searchForm: search(form),
    searchField: type === 'search' || (el.getAttribute('role') || '') === 'searchbox' || /search|arama|\bq\b|query/.test(field) || search(form),
    password: type === 'password',
    card: /^cc-/.test(auto) || /card.?number|cardnumber|kart.?no|kart numaras|cvv|cvc|security.?code|güvenlik kodu/.test(field),
    editable: el.isContentEditable,
    select: el.tagName === 'SELECT',
    disabled: Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
    href: el.tagName === 'A' ? el.href : '',
  };
}

// Focuses a text field (and selects what's in it, so typing replaces it).
function pageFocus(n, clear) {
  const el = (window.__hqRefs || [])[n - 1];
  if (!el || !el.isConnected) return { error: 'gone' };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  el.focus();
  if (clear) {
    if (typeof el.select === 'function' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.select();
    else if (el.isContentEditable) {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      const sel = el.ownerDocument.defaultView.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
  return { ok: true, focused: el.ownerDocument.activeElement === el || el.contains(el.ownerDocument.activeElement) };
}

// Chooses an option of a list (by its text or value).
function pageChoose(n, wanted) {
  const el = (window.__hqRefs || [])[n - 1];
  if (!el || !el.isConnected || el.tagName !== 'SELECT') return { error: 'gone' };
  const w = String(wanted).trim().toLowerCase();
  const opts = [...el.options];
  const opt = opts.find((o) => o.text.trim().toLowerCase() === w || o.value.toLowerCase() === w) || opts.find((o) => o.text.trim().toLowerCase().includes(w));
  if (!opt) return { error: 'option', options: opts.slice(0, 20).map((o) => o.text.trim()) };
  el.value = opt.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, chosen: opt.text.trim() };
}

const KEYS = {
  enter: ['Enter', 'Enter', 13, '\r'],
  tab: ['Tab', 'Tab', 9],
  escape: ['Escape', 'Escape', 27],
  esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
  arrowup: ['ArrowUp', 'ArrowUp', 38],
  up: ['ArrowUp', 'ArrowUp', 38],
  arrowdown: ['ArrowDown', 'ArrowDown', 40],
  down: ['ArrowDown', 'ArrowDown', 40],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  left: ['ArrowLeft', 'ArrowLeft', 37],
  arrowright: ['ArrowRight', 'ArrowRight', 39],
  right: ['ArrowRight', 'ArrowRight', 39],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  space: [' ', 'Space', 32, ' '],
};
export const KEY_NAMES = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Space'];

// Clicks that send, post, buy, pay or delete something: under the "ask"
// policy, the user says yes first. Links only ask for the strongest words
// (a link mostly just opens a page: "Order history" isn't an order); a
// cookie banner's buttons never ask (they come on nearly every site).
const STRONG = /\b(buy|purchase|checkout|check out|pay|payment|place order|delete|unsubscribe|transfer|donate)\b|satın al|ödeme|öde\b|sil\b|silin|bağış/i;
const IMPORTANT = /\b(send|post|publish|tweet|reply|comment|share|submit|order|confirm|remove|deactivate|cancel (my |the )?(account|subscription|order)|sign up|register|upload|follow|invite|approve|book|reserve|subscribe)\b|gönder|paylaş|yayınla|yayımla|yanıtla|cevapla|yorum|sipariş|onayla|kaldır|aboneliği|iptal et|kaydol|üye ol|yükle|takip et|davet|rezervasyon|abone ol/i;

// (in the page) The file box for an upload: the numbered one, the one a
// numbered label or button belongs to, else the first that takes the file.
function pageFileInput(n, mime, ext) {
  const refs = window.__hqRefs || [];
  const el = n > 0 ? refs[n - 1] : null;
  const isBox = (e) => e && e.tagName === 'INPUT' && e.type === 'file';
  if (isBox(el)) return el;
  if (el?.control && isBox(el.control)) return el.control;
  const inside = el?.querySelector?.('input[type=file]');
  if (isBox(inside)) return inside;
  const all = [];
  const walk = (root) => {
    for (const i of root.querySelectorAll('input[type=file]')) all.push(i);
    for (const e of root.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot);
  };
  walk(document);
  const takes = (i) =>
    !i.accept ||
    i.accept.split(',').some((a) => {
      const x = a.trim().toLowerCase();
      return x === mime || x === `.${ext}` || (x.endsWith('/*') && mime.startsWith(x.slice(0, -1)));
    });
  return all.find((i) => !i.disabled && takes(i)) || null;
}

// A bank's site: one click there can move money, whatever the button is called
// (Continue, Exchange, Top up…). So every button, every Enter and every sent
// field asks first, also when the user lets the team act without asking; only
// links to other pages don't.
const BANKS = /(^|\.)revolut\.(com|me)$/i;
const MOVES = /\b(send|top ?up|add money|withdraw|exchange|convert|request|sell|invest|freeze)\b|gönder|para (çek|yatır|ekle|iste)|aktar|havale|bozdur|dondur/i;
export function isBank(url) {
  try {
    return BANKS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function importantAction(target, url = '') {
  if (target.consent) return false;
  const label = String(target.label || '');
  if (isBank(url) && (target.tag !== 'A' || !target.href || MOVES.test(label))) return true;
  if (STRONG.test(label)) return true;
  if (target.tag === 'A') return false;
  if (IMPORTANT.test(label)) return true;
  return Boolean(target.submit) && !target.searchForm;
}

// ---------- the browser ----------

export class Browser {
  constructor({ config, dataDir, env = process.env, platform = process.platform, home = os.homedir(), hqPort = 3000, onChange = null } = {}) {
    this.config = config;
    this.dataDir = dataDir;
    this.env = env;
    this.platform = platform;
    this.home = home;
    this.hqPort = hqPort;
    this.onChange = onChange;
    this.profileDir = path.join(dataDir, 'chrome-profile');
    this.cdp = null;
    this.child = null;
    this.launched = false; // Agent HQ started it (so Agent HQ closes it)
    this.using = null; // { kind, name, path } or { attach: address }
    this.version = '';
    this.headless = false;
    this.error = '';
    this.detail = '';
    this.connecting = null;
    this.tabs = new Map(); // owner -> tab
    this.targets = new Map(); // targetId -> { url, title }
    this.guard = null; // (url) => why the team may not go there ('' when it may): accounts.js
    this.sweeper = setInterval(() => this.sweep(), 5 * 60_000);
    this.sweeper.unref?.();
  }

  get settings() {
    return cleanBrowser(this.config?.data?.browser);
  }

  changed() {
    try {
      this.onChange?.(this.view());
    } catch {
      // (a listener's mistake isn't the browser's)
    }
  }

  // (looked up again at most once a minute: the screens and every task ask)
  found({ fresh = false } = {}) {
    if (fresh || !this.foundCache || Date.now() - this.foundCache.at > 60_000) this.foundCache = { at: Date.now(), list: findBrowsers({ platform: this.platform, env: this.env, home: this.home }) };
    return this.foundCache.list;
  }

  // The browser Agent HQ starts: the one chosen, else the first found.
  pick() {
    const s = this.settings;
    if (s.kind === 'path') return s.path && fileExists(s.path) ? { kind: kindFromPath(s.path), name: BROWSER_NAMES[kindFromPath(s.path)], path: s.path } : null;
    const all = this.found();
    return (s.kind !== 'auto' && all.find((b) => b.kind === s.kind)) || all[0] || null;
  }

  // Can a window be shown here? (A Linux server without a screen can't.)
  canShow() {
    return this.platform !== 'linux' || Boolean(this.env.DISPLAY || this.env.WAYLAND_DISPLAY);
  }

  get connected() {
    return Boolean(this.cdp && !this.cdp.closed);
  }

  view({ fresh = false } = {}) {
    const s = this.settings;
    const found = this.found({ fresh });
    return {
      settings: s,
      found: found.map(({ kind, name, path: p }) => ({ kind, name, path: p })),
      chosen: this.pick()?.path || '',
      connected: this.connected,
      connecting: Boolean(this.connecting),
      launched: this.launched,
      using: this.using,
      version: this.version,
      headless: this.headless,
      canShow: this.canShow(),
      error: this.error,
      detail: this.detail,
      profile: this.profileDir,
      tabs: [...this.tabs.values()].map((t) => ({ owner: t.owner, label: t.label, url: this.targets.get(t.targetId)?.url || t.url || '', title: this.targets.get(t.targetId)?.title || t.title || '', opened: t.opened, used: t.used, busy: Boolean(t.busy) })),
    };
  }

  // Connected, or connects (starts the browser when it's Agent HQ's own).
  async ensure() {
    if (this.connected) return this.cdp;
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = null;
        this.changed();
      });
      this.changed();
    }
    return this.connecting;
  }

  async connect() {
    this.error = '';
    this.detail = '';
    try {
      const s = this.settings;
      const cdp = s.mode === 'attach' ? await this.attachTo(s.address) : await this.launch();
      await this.adopt(cdp);
      return cdp;
    } catch (err) {
      this.error = err instanceof BrowserError ? err.key : 'browser.err.connect';
      this.detail = err instanceof BrowserError ? err.detail || err.message : err.message;
      throw err instanceof BrowserError ? err : new BrowserError('browser.err.connect', `Couldn't start the browser: ${err.message}`);
    }
  }

  // Agent HQ's own browser: the one from before when it's still open, else a new one.
  async launch() {
    const portFile = path.join(this.profileDir, 'DevToolsActivePort');
    const before = activePortUrl(readText(portFile));
    if (before) {
      try {
        const cdp = await Cdp.connect(before, { timeout: 3000 });
        this.launched = true;
        this.using = this.using?.path ? this.using : { kind: 'chrome', name: 'Chrome', path: '' };
        return cdp;
      } catch {
        // (closed since: started again)
      }
    }
    const bin = this.pick();
    if (!bin) throw new BrowserError('browser.err.notFound', 'There is no Chrome (or Edge, Brave or Chromium) on this PC. The user can install Chrome from google.com/chrome.');
    fs.mkdirSync(this.profileDir, { recursive: true });
    fs.rmSync(portFile, { force: true });
    const s = this.settings;
    this.headless = !s.visible || !this.canShow();
    const args = [
      '--remote-debugging-port=0',
      `--user-data-dir=${this.profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-search-engine-choice-screen',
      '--window-size=1280,900',
      ...(this.headless ? ['--headless=new'] : []),
      // Chrome refuses to run as root without it (Agent HQ on a Linux server as root)
      ...(process.getuid?.() === 0 && this.platform === 'linux' ? ['--no-sandbox'] : []),
      // (more, by hand: HQ_CHROME_FLAGS, e.g. for a test machine)
      ...String(this.env.HQ_CHROME_FLAGS || '').split(/\s+/).filter((a) => /^--[\w-]+(=\S*)?$/.test(a)),
      'about:blank',
    ];
    let early = '';
    const child = spawn(bin.path, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: this.platform !== 'win32', windowsHide: false });
    child.stderr.on('data', (d) => {
      early = `${early}${d}`.slice(-2000);
    });
    let exited = null;
    child.on('exit', (code) => {
      exited = code ?? -1;
      if (this.child === child) this.child = null;
    });
    child.on('error', (err) => {
      exited = -1;
      early = err.message;
    });
    child.unref();
    this.child = child;
    // the browser writes its address into the profile when it's ready
    const until = Date.now() + 30_000;
    let url = '';
    while (!url && Date.now() < until) {
      await sleep(150);
      url = activePortUrl(readText(portFile));
      // (another browser with this profile was open: it took the job and this one ended)
      if (!url && exited !== null) break;
    }
    if (!url) {
      try {
        child.kill();
      } catch {
        // (gone)
      }
      throw new BrowserError('browser.err.start', `${bin.name} didn't start${early ? `: ${early.trim().split('\n').slice(-2).join(' ')}` : '.'}`, early.trim().slice(-300));
    }
    const cdp = await Cdp.connect(url, { timeout: 15_000 });
    this.launched = true;
    this.using = { kind: bin.kind, name: bin.name, path: bin.path };
    return cdp;
  }

  // A browser that's already open: by its address, or found by itself.
  async attachTo(address) {
    const tries = [];
    if (address) tries.push(address);
    else {
      for (const p of profileDirs({ platform: this.platform, env: this.env, home: this.home })) {
        const url = activePortUrl(readText(path.join(p.dir, 'DevToolsActivePort')));
        if (url) tries.push(url);
      }
      tries.push('http://127.0.0.1:9222');
    }
    let last = null;
    for (const a of tries) {
      try {
        const ws = await wsAddress(a);
        // (a Chrome whose remote debugging was switched on in chrome://inspect asks
        // the user first: a minute to say yes)
        const cdp = await Cdp.connect(ws, { timeout: 60_000 });
        this.launched = false;
        this.headless = false;
        this.using = { attach: a.startsWith('ws') ? a.replace(/\/devtools\/.*/, '') : a };
        return cdp;
      } catch (err) {
        last = err;
      }
    }
    throw new BrowserError('browser.err.attach', "Couldn't find an open browser with remote debugging switched on.", last?.detail || last?.message || '');
  }

  async adopt(cdp) {
    this.cdp = cdp;
    this.tabs.clear();
    this.targets.clear();
    cdp.onclose = () => {
      if (this.cdp !== cdp) return;
      this.cdp = null;
      this.tabs.clear();
      this.targets.clear();
      this.version = '';
      this.changed();
    };
    cdp.on('Target.targetInfoChanged', ({ targetInfo: i }) => {
      if (i?.type === 'page') this.targets.set(i.targetId, { url: i.url, title: i.title });
    });
    cdp.on('Target.targetCreated', ({ targetInfo: i }) => {
      if (i?.type === 'page') this.targets.set(i.targetId, { url: i.url, title: i.title, opener: i.openerId || '' });
    });
    cdp.on('Target.targetDestroyed', ({ targetId }) => {
      this.targets.delete(targetId);
      for (const [owner, tab] of this.tabs) {
        if (tab.targetId === targetId) {
          // a page it opened was closed: back to the one before
          const prev = tab.stack.pop();
          if (prev) Object.assign(tab, prev);
          else this.tabs.delete(owner);
        }
      }
      this.changed();
    });
    const v = await cdp.send('Browser.getVersion').catch(() => ({}));
    this.version = v.product || '';
    await cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
  }

  // Closes the browser Agent HQ started (or lets go of the one it was connected to).
  async stop() {
    const cdp = this.cdp;
    for (const owner of [...this.tabs.keys()]) await this.release(owner).catch(() => {});
    if (cdp && this.launched) await cdp.send('Browser.close', {}, undefined, { timeout: 4000 }).catch(() => {});
    cdp?.close();
    this.cdp = null;
    const child = this.child;
    if (child && this.launched) {
      await sleep(800);
      try {
        child.kill();
      } catch {
        // (gone)
      }
    }
    this.child = null;
    this.launched = false;
    this.using = null;
    this.version = '';
    this.changed();
  }

  // Agent HQ shuts down: its own browser goes with it.
  shutdown() {
    clearInterval(this.sweeper);
    if (!this.launched) {
      this.cdp?.close();
      return;
    }
    try {
      this.cdp?.send('Browser.close').catch(() => {});
    } catch {
      // (gone)
    }
    const child = this.child;
    setTimeout(() => {
      try {
        child?.kill();
      } catch {
        // (gone)
      }
    }, 500).unref?.();
  }

  // ---------- tabs ----------

  // The tab of a task, a chat or a sign-in (opened when it's first needed).
  async tab(owner, { label = '', show = false } = {}) {
    const cdp = await this.ensure();
    const had = this.tabs.get(owner);
    if (had && this.targets.has(had.targetId)) {
      had.used = Date.now();
      if (label) had.label = label;
      return had;
    }
    if (had) this.tabs.delete(owner);
    if (this.tabs.size >= MAX_TABS) {
      const oldest = [...this.tabs.values()].filter((t) => !t.busy).sort((a, b) => a.used - b.used)[0];
      if (oldest) await this.release(oldest.owner);
    }
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: !show });
    const tab = { owner, label: label || owner, targetId, sessionId: '', opened: Date.now(), used: Date.now(), url: 'about:blank', title: '', stack: [], busy: 0, chain: Promise.resolve() };
    await this.attach(tab, targetId);
    this.tabs.set(owner, tab);
    if (show) await cdp.send('Target.activateTarget', { targetId }).catch(() => {});
    this.changed();
    return tab;
  }

  async attach(tab, targetId) {
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    tab.targetId = targetId;
    tab.sessionId = sessionId;
    await this.cdp.send('Page.enable', {}, sessionId);
    await this.cdp.send('Page.setLifecycleEventsEnabled', { enabled: true }, sessionId).catch(() => {});
    // (pages that pause while they're not in front keep working)
    await this.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});
    if (!this.targets.has(targetId)) this.targets.set(targetId, { url: 'about:blank', title: '' });
  }

  // Closes an owner's tab (a task finished, a chat deleted).
  async release(owner) {
    const tab = this.tabs.get(owner);
    if (!tab) return false;
    this.tabs.delete(owner);
    for (const t of [tab, ...tab.stack]) await this.cdp?.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    this.changed();
    return true;
  }

  // Tabs nobody used for a while go (not one a person is signing in on, nor a busy one).
  sweep() {
    const now = Date.now();
    for (const t of [...this.tabs.values()]) if (!t.busy && now - t.used > IDLE_TAB_MS && !t.owner.startsWith('login:')) this.release(t.owner).catch(() => {});
  }

  // One action at a time in a tab.
  run(owner, opts, fn) {
    return (async () => {
      const tab = await this.tab(owner, opts);
      const go = tab.chain.then(async () => {
        tab.busy++;
        try {
          return await fn(tab);
        } finally {
          tab.busy--;
          tab.used = Date.now();
        }
      });
      tab.chain = go.catch(() => {});
      return go;
    })();
  }

  async evaluate(tab, fn, ...args) {
    const r = await this.cdp.send('Runtime.evaluate', { expression: `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`, returnByValue: true, awaitPromise: true }, tab.sessionId, { timeout: 20_000 });
    if (r.exceptionDetails) throw new BrowserError('browser.err.page', `The page refused: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'error'}`.slice(0, 300));
    return r.result?.value;
  }

  // Waits for what an action started: a new page from this tab (it moves
  // there), a page loading, or a moment for the page to change.
  watch(tab) {
    const cdp = this.cdp;
    const s = { started: false, loaded: false, idle: false, opened: '' };
    const offs = [
      cdp.on('Page.frameStartedLoading', (p, sid) => {
        if (sid === tab.sessionId && p.frameId === tab.targetId) s.started = true;
      }),
      cdp.on('Page.frameRequestedNavigation', (p, sid) => {
        if (sid === tab.sessionId && p.frameId === tab.targetId) s.started = true;
      }),
      cdp.on('Page.loadEventFired', (p, sid) => {
        if (sid === tab.sessionId) s.loaded = true;
      }),
      // (the new page is there: a page restored from the back-forward cache sends no load event)
      cdp.on('Page.frameNavigated', (p, sid) => {
        if (sid === tab.sessionId && !p.frame?.parentId) s.committed = true;
      }),
      cdp.on('Page.lifecycleEvent', (p, sid) => {
        if (sid === tab.sessionId && p.frameId === tab.targetId && (p.name === 'networkIdle' || p.name === 'networkAlmostIdle')) s.idle = true;
      }),
      cdp.on('Target.targetCreated', ({ targetInfo: i }) => {
        if (i?.type === 'page' && i.openerId === tab.targetId) s.opened = i.targetId;
      }),
    ];
    return {
      state: s,
      done: async ({ loadMs = LOAD_MS, quiet = 500 } = {}) => {
        try {
          await sleep(350);
          if (s.opened) {
            tab.stack.push({ targetId: tab.targetId, sessionId: tab.sessionId });
            s.loaded = false;
            s.idle = false;
            await this.attach(tab, s.opened);
            s.started = true;
            s.movedTab = true;
          }
          if (s.started) {
            const until = Date.now() + loadMs;
            // the load event, or (a page from the back-forward cache, or one that had
            // loaded before this tab was looked at) a page that says it's complete
            while (!s.loaded && Date.now() < until) {
              await sleep(150);
              if ((s.committed || s.movedTab) && (await this.evaluate(tab, () => document.readyState).catch(() => '')) === 'complete') break;
            }
            const idleUntil = Date.now() + (s.loaded ? 2500 : 800);
            while (!s.idle && Date.now() < idleUntil) await sleep(100);
          }
          await sleep(s.started ? 300 : quiet);
          return s;
        } finally {
          for (const off of offs) off();
        }
      },
    };
  }

  async checkHere(tab) {
    const url = await this.evaluate(tab, () => location.href).catch(() => '');
    if (!url || url === 'about:blank') return '';
    const why = (await urlProblem(url, { allowLocal: this.settings.allowLocal, hqPort: this.hqPort })) || (this.guard ? this.guard(url) : '');
    if (why) {
      await this.cdp.send('Page.navigate', { url: 'about:blank' }, tab.sessionId).catch(() => {});
      throw new BrowserError('browser.err.blocked', why);
    }
    return '';
  }

  // The tab of one task or chat, with what may be done there (the tools call
  // these). approve(question, info) → true/false: the user's yes for a click
  // that sends, posts, buys or deletes (asked in the task or the chat).
  // policy: this owner's own instead of the user's setting (the autonomous
  // team's tasks, whose permissions are set in one place: autonomy.js)
  session(owner, { label = '', approve = null, policy = null } = {}) {
    const o = { label };
    const p = { approve, policy };
    return {
      owner,
      open: (url) => this.open(owner, url, o),
      read: (opts = {}) => this.read(owner, { ...opts, ...o }),
      click: (ref) => this.click(owner, ref, { ...o, ...p }),
      type: (ref, text, submit = false) => this.type(owner, ref, text, { ...o, ...p, submit }),
      press: (key) => this.press(owner, key, { ...o, ...p }),
      scroll: (direction) => this.scroll(owner, direction, o),
      back: () => this.back(owner, o),
      screenshot: () => this.screenshot(owner, o),
      upload: (ref, file) => this.upload(owner, ref, file, { ...o, ...p }),
      close: () => this.release(owner),
    };
  }

  // ---------- what the team does (each answers with the page as text) ----------

  async read(owner, { find = '', fromView = false, wait = 0, chars = READ_CHARS, label = '' } = {}) {
    return this.run(owner, { label }, async (tab) => {
      if (wait > 0) await sleep(Math.min(20, Number(wait)) * 1000);
      return this.describe(tab, { find, fromView, chars });
    });
  }

  async describe(tab, { find = '', fromView = false, chars = READ_CHARS, note = '' } = {}) {
    const snap = await this.evaluate(tab, pageSnapshot, { limit: MAX_LINES_CHARS, fromView });
    tab.url = snap.url;
    tab.title = snap.title;
    if (this.targets.has(tab.targetId)) this.targets.set(tab.targetId, { ...this.targets.get(tab.targetId), url: snap.url, title: snap.title });
    return formatSnapshot(snap, { find, chars, note, fromView });
  }

  async open(owner, url, { label = '' } = {}) {
    const target = normalizeUrl(url);
    const why = (await urlProblem(target, { allowLocal: this.settings.allowLocal, hqPort: this.hqPort })) || (this.guard ? this.guard(target) : '');
    if (why) throw new BrowserError('browser.err.blocked', why);
    return this.run(owner, { label }, async (tab) => {
      const w = this.watch(tab);
      const r = await this.cdp.send('Page.navigate', { url: target }, tab.sessionId, { timeout: LOAD_MS });
      if (r.errorText) {
        await w.done({ loadMs: 0, quiet: 0 });
        throw new BrowserError('browser.err.load', `The page didn't open (${r.errorText}). Check the address.`, r.errorText);
      }
      w.state.started = Boolean(r.loaderId);
      await w.done();
      await this.checkHere(tab);
      return this.describe(tab);
    });
  }

  async click(owner, ref, { approve = null, label = '', policy = null } = {}) {
    const pol = policy || this.settings.policy;
    if (pol === 'read') throw new BrowserError('browser.err.readOnly', 'The user lets the team only read pages in the browser (no clicking or typing). Tell the user what you would click.');
    return this.run(owner, { label }, async (tab) => {
      const t = await this.evaluate(tab, pageTarget, Number(ref));
      if (!t || t.error) throw new BrowserError('browser.err.ref', `There's no [${ref}] on the page now. Read the page again (browser_read) and use the new numbers.`);
      if (t.disabled) throw new BrowserError('browser.err.disabled', `[${ref}] "${t.label}" is disabled right now. Fill in what's missing first.`);
      if (t.href) {
        const why = (await urlProblem(t.href, { allowLocal: this.settings.allowLocal, hqPort: this.hqPort })) || (this.guard ? this.guard(t.href) : '');
        if (why) throw new BrowserError('browser.err.blocked', why);
      }
      if ((pol === 'ask' || isBank(tab.url)) && importantAction(t, tab.url)) {
        const ok = approve ? await approve(`Click "${t.label || t.tag.toLowerCase()}" on ${hostOf(tab.url)}?`, { action: 'click', label: t.label, url: tab.url }) : false;
        if (!ok) throw new BrowserError('browser.err.denied', `The user did not allow clicking "${t.label}". Don't do it; say in your answer what you would have done.`);
      }
      const w = this.watch(tab);
      let how = 'mouse';
      if (t.hit) await this.mouseClick(tab, t.x, t.y);
      else {
        // (covered by something, e.g. a cookie banner: clicked by the page itself)
        how = 'script';
        await this.evaluate(tab, (n) => (window.__hqRefs || [])[n - 1]?.click(), Number(ref));
      }
      const s = await w.done();
      await this.checkHere(tab);
      const note = `Clicked [${ref}] "${t.label || t.tag.toLowerCase()}"${how === 'script' ? ' (it was covered by something; clicked it directly)' : ''}${s.movedTab ? '. It opened a new tab; you are there now (browser_back goes back)' : s.started ? '. A new page loaded' : ''}.`;
      return this.describe(tab, { note });
    });
  }

  async type(owner, ref, text, { submit = false, clear = true, approve = null, label = '', policy = null } = {}) {
    const pol = policy || this.settings.policy;
    if (pol === 'read') throw new BrowserError('browser.err.readOnly', 'The user lets the team only read pages in the browser (no clicking or typing). Tell the user what you would type.');
    return this.run(owner, { label }, async (tab) => {
      const t = await this.evaluate(tab, pageTarget, Number(ref));
      if (!t || t.error) throw new BrowserError('browser.err.ref', `There's no [${ref}] on the page now. Read the page again (browser_read) and use the new numbers.`);
      if (t.password) throw new BrowserError('browser.err.password', 'Agents never type passwords. Ask the user to sign in themselves: on the Accounts page, "Connect" opens the sign-in in this browser.');
      if (t.card) throw new BrowserError('browser.err.card', 'Agents never type card numbers or security codes. Ask the user to do the payment step themselves.');
      if (t.disabled) throw new BrowserError('browser.err.disabled', `[${ref}] is disabled right now.`);
      const value = String(text ?? '');
      if (t.select) {
        const r = await this.evaluate(tab, pageChoose, Number(ref), value);
        if (r?.error === 'option') throw new BrowserError('browser.err.option', `No option like "${value}" in [${ref}]. Its options: ${(r.options || []).join(', ')}`);
        return this.describe(tab, { note: `Chose "${r?.chosen}" in [${ref}].` });
      }
      if (submit && (isBank(tab.url) || (pol === 'ask' && !t.searchField && !t.searchForm))) {
        const ok = approve ? await approve(`Type "${value.slice(0, 200)}" and send it on ${hostOf(tab.url)}?`, { action: 'type', label: t.label, url: tab.url }) : false;
        if (!ok) throw new BrowserError('browser.err.denied', "The user did not allow sending it. Don't send it; say in your answer what you would have sent.");
      }
      if (t.hit && !t.editable) await this.mouseClick(tab, t.x, t.y);
      const f = await this.evaluate(tab, pageFocus, Number(ref), clear);
      if (!f?.ok) throw new BrowserError('browser.err.ref', `[${ref}] can't be typed into.`);
      if (value) await this.cdp.send('Input.insertText', { text: value }, tab.sessionId);
      else if (clear) await this.evaluate(tab, () => document.execCommand('delete'));
      let s = { started: false };
      if (submit) {
        const w = this.watch(tab);
        await this.key(tab, 'enter');
        s = await w.done();
        await this.checkHere(tab);
      }
      return this.describe(tab, { note: `Typed ${value.length} character${value.length === 1 ? '' : 's'} into [${ref}]${submit ? ` and pressed Enter${s.started ? '; a new page loaded' : ''}` : ''}.` });
    });
  }

  async press(owner, name, { approve = null, label = '', policy = null } = {}) {
    const pol = policy || this.settings.policy;
    const k = KEYS[String(name || '').toLowerCase().replace(/[\s_-]/g, '')];
    if (!k) throw new BrowserError('browser.err.key', `Unknown key "${name}". Keys: ${KEY_NAMES.join(', ')}.`);
    if (pol === 'read' && !['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'Escape'].includes(k[0])) throw new BrowserError('browser.err.readOnly', 'The user lets the team only read pages in the browser.');
    return this.run(owner, { label }, async (tab) => {
      const bank = isBank(tab.url);
      if ((k[0] === 'Enter' && pol === 'ask') || (bank && ['Enter', ' '].includes(k[0]))) {
        // Enter in a field that isn't a search: it may send something
        const focused = await this.evaluate(tab, () => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const f = el.form || el.closest?.('form');
          const words = `${el.getAttribute('name') || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('type') || ''}`.toLowerCase();
          const search = /search|arama|\bq\b|query/.test(words) || Boolean(f && (f.getAttribute('role') === 'search' || f.querySelector('input[type=search]')));
          return { search, field: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable, label: (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').slice(0, 80) };
        });
        if (bank || (focused?.field && !focused.search)) {
          const ok = approve ? await approve(`Press Enter (send) in "${focused?.label || 'the field'}" on ${hostOf(tab.url)}?`, { action: 'enter', url: tab.url }) : false;
          if (!ok) throw new BrowserError('browser.err.denied', "The user did not allow sending it. Don't send it; say in your answer what you would have sent.");
        }
      }
      const w = this.watch(tab);
      await this.key(tab, String(name).toLowerCase().replace(/[\s_-]/g, ''));
      const s = await w.done({ quiet: 400 });
      await this.checkHere(tab);
      return this.describe(tab, { note: `Pressed ${k[0]}${s.started ? '; a new page loaded' : ''}.`, fromView: ['PageDown', 'PageUp', 'End', 'ArrowDown'].includes(k[0]) });
    });
  }

  async scroll(owner, direction = 'down', { label = '' } = {}) {
    return this.run(owner, { label }, async (tab) => {
      const d = String(direction || 'down').toLowerCase();
      await this.evaluate(
        tab,
        (dir) => {
          const h = window.innerHeight * 0.85;
          if (dir === 'top') window.scrollTo(0, 0);
          else if (dir === 'bottom') window.scrollTo(0, (document.scrollingElement || document.documentElement).scrollHeight);
          else window.scrollBy(0, dir === 'up' ? -h : h);
        },
        d,
      );
      await sleep(700); // (more may load at the bottom)
      return this.describe(tab, { fromView: d !== 'top', note: { up: 'Scrolled up.', top: 'Back at the top.', bottom: 'Scrolled to the bottom.' }[d] || 'Scrolled down.' });
    });
  }

  async back(owner, { label = '' } = {}) {
    return this.run(owner, { label }, async (tab) => {
      const h = await this.cdp.send('Page.getNavigationHistory', {}, tab.sessionId);
      if (h.currentIndex > 0) {
        const w = this.watch(tab);
        await this.cdp.send('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id }, tab.sessionId);
        w.state.started = true;
        await w.done();
        return this.describe(tab, { note: 'Went back.' });
      }
      const prev = tab.stack.pop();
      if (!prev) return this.describe(tab, { note: "There's no page before this one." });
      await this.cdp.send('Target.closeTarget', { targetId: tab.targetId }).catch(() => {});
      tab.targetId = prev.targetId;
      tab.sessionId = prev.sessionId;
      return this.describe(tab, { note: 'Closed that tab and went back to the page before.' });
    });
  }

  // A picture of what the tab shows: { data (Buffer), mime, width, height }.
  // A tab that isn't in front may not draw: a hidden browser brings it to the
  // front first (nobody sees it); a shown one only when it must (front: false,
  // the Accounts page's little pictures, never: the user may be signing in there).
  async screenshot(owner, { format = 'png', quality = 70, label = '', full = false, front = true } = {}) {
    return this.run(owner, { label }, async (tab) => {
      const params = { format, ...(format === 'jpeg' ? { quality } : {}), ...(full ? { captureBeyondViewport: true } : {}) };
      if (this.headless) await this.cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});
      let r;
      try {
        r = await this.cdp.send('Page.captureScreenshot', params, tab.sessionId, { timeout: this.headless || !front ? 6000 : 4000 });
      } catch (err) {
        if (!front) throw new BrowserError('browser.err.noShot', "The tab didn't draw a picture now.", err.message);
        await this.cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});
        await this.cdp.send('Page.bringToFront', {}, tab.sessionId).catch(() => {});
        r = await this.cdp.send('Page.captureScreenshot', params, tab.sessionId, { timeout: 12_000 });
      }
      const data = Buffer.from(r.data || '', 'base64');
      const size = pngSize(data);
      return { data, mime: format === 'jpeg' ? 'image/jpeg' : 'image/png', ...size, url: tab.url, title: tab.title };
    });
  }

  // A file into the page, as if the user picked it: the numbered file box
  // (or the one a numbered button belongs to), else the page's file box that
  // takes this kind of file (hidden ones too, as most sites keep theirs).
  // The caller has checked that the file is one the agent may upload; a file
  // leaves this PC with it, so it's asked first like a click that sends (a
  // studio post the user approved isn't asked again: runtime.js approve).
  async upload(owner, ref, file, { label = '', approve = null, policy = null } = {}) {
    const pol = policy || this.settings.policy;
    if (pol === 'read') throw new BrowserError('browser.err.readOnly', 'The user lets the team only read pages in the browser (no clicking, typing or uploading).');
    if (!fs.existsSync(file)) throw new BrowserError('browser.err.noFile', `There's no file ${path.basename(file)}.`);
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }[ext] || 'application/octet-stream';
    return this.run(owner, { label }, async (tab) => {
      const r = await this.cdp.send('Runtime.evaluate', { expression: `(${pageFileInput.toString()})(${Number(ref) || 0}, ${JSON.stringify(mime)}, ${JSON.stringify(ext)})`, returnByValue: false }, tab.sessionId);
      if (!r.result?.objectId || r.result.subtype === 'null') throw new BrowserError('browser.err.noFileBox', `There's no place to upload a file on this page now. Click the page's own button for it ("Select from computer", "Upload", "Select file") and call browser_upload again.`);
      if (pol === 'ask' || isBank(tab.url)) {
        const ok = approve ? await approve(`Upload ${path.basename(file)} to ${hostOf(tab.url)}?`, { action: 'upload', label: path.basename(file), url: tab.url, file }) : false;
        if (!ok) throw new BrowserError('browser.err.denied', `The user did not allow uploading ${path.basename(file)} here. Don't do it; say in your answer what you would have done.`);
      }
      await this.cdp.send('DOM.enable', {}, tab.sessionId).catch(() => {});
      await this.cdp.send('DOM.setFileInputFiles', { files: [file], objectId: r.result.objectId }, tab.sessionId);
      await sleep(1500);
      return this.describe(tab, { note: `Uploaded ${path.basename(file)} into the page. Wait for it to finish uploading (browser_read with wait_seconds) before going on.` });
    });
  }

  // A page drawn into a picture, for the studio's videos: HTML in a tab of
  // its own, at the size asked (1080×1920), with a see-through background
  // when asked. Nothing is loaded from the internet: pictures come in the
  // HTML itself.
  async renderPng(html, { width = 1080, height = 1920, transparent = false } = {}) {
    return this.run('studio:render', { label: '🎬 Studio' }, async (tab) => {
      const sid = tab.sessionId;
      await this.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sid);
      await this.cdp.send('Emulation.setDefaultBackgroundColorOverride', transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {}, sid);
      const { frameTree } = await this.cdp.send('Page.getFrameTree', {}, sid);
      await this.cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, sid);
      await this.evaluate(tab, async () => {
        await Promise.all([...document.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))));
        await document.fonts?.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }).catch(() => {});
      if (this.headless) await this.cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});
      const shot = await this.cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true }, sid, { timeout: 30_000 });
      return Buffer.from(shot.data || '', 'base64');
    });
  }

  async key(tab, name) {
    const [key, code, vk, text] = KEYS[name] || KEYS.enter;
    await this.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) }, tab.sessionId);
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }, tab.sessionId);
  }

  async mouseClick(tab, x, y) {
    const at = { x: Math.round(x), y: Math.round(y) };
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }, tab.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 }, tab.sessionId);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 }, tab.sessionId);
  }

  // ---------- for the accounts (accounts.js) ----------

  // Every cookie of the profile (only to see where the user is signed in;
  // their values never leave the server).
  async cookies() {
    const cdp = await this.ensure();
    const r = await cdp.send('Storage.getCookies', {});
    return r.cookies || [];
  }

  // Signs out of a site by deleting its cookies.
  async deleteCookies(match) {
    const all = await this.cookies();
    const gone = all.filter(match);
    if (!gone.length) return 0;
    const tab = await this.tab('accounts', { label: 'Accounts' });
    for (const c of gone) await this.cdp.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path }, tab.sessionId).catch(() => {});
    return gone.length;
  }

  // A sign-in page, shown to the user in front (they sign in themselves).
  async showLogin(owner, url, label = '') {
    if (this.connected && this.headless) throw new BrowserError('browser.err.hidden', 'The browser runs hidden, so nobody can sign in there. Switch "Show the browser window" on.');
    const tab = await this.tab(owner, { label: label || owner, show: true });
    await this.cdp.send('Page.navigate', { url }, tab.sessionId).catch(() => {});
    await this.cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});
    await this.cdp.send('Page.bringToFront', {}, tab.sessionId).catch(() => {});
    if (this.headless) throw new BrowserError('browser.err.hidden', 'The browser runs hidden, so nobody can sign in there. Switch "Show the browser window" on.');
    return { owner, url };
  }

  // Brings the browser window to the front (the "Show the window" button).
  async front(owner = '') {
    await this.ensure();
    const tab = owner ? this.tabs.get(owner) : null;
    if (tab) {
      await this.cdp.send('Target.activateTarget', { targetId: tab.targetId }).catch(() => {});
      await this.cdp.send('Page.bringToFront', {}, tab.sessionId).catch(() => {});
      return true;
    }
    const pages = (await this.cdp.send('Target.getTargets').catch(() => ({ targetInfos: [] }))).targetInfos.filter((t) => t.type === 'page');
    if (pages[0]) await this.cdp.send('Target.activateTarget', { targetId: pages[0].targetId }).catch(() => {});
    return Boolean(pages[0]);
  }
}

// The page as the AI reads it: where it is, a count of what can be used, and
// the text (the part with the words looked for, or the first part).
export function formatSnapshot(snap, { find = '', chars = READ_CHARS, note = '', fromView = false } = {}) {
  const head = [note, `Page: ${snap.title || '(no title)'}`, `URL: ${snap.url}`].filter(Boolean);
  const where = snap.scroll && snap.scroll.y > 0 && snap.scroll.height > snap.scroll.view * 1.3 ? ` Scrolled ${Math.min(100, Math.round(((snap.scroll.y + snap.scroll.view) / snap.scroll.height) * 100))}% of the way down.` : '';
  head.push(`(${snap.refs} thing${snap.refs === 1 ? '' : 's'} to click or type into, marked [n].${where})`);
  let body;
  const lines = snap.lines || [];
  if (find && String(find).trim()) {
    const words = String(find).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const hits = [];
    lines.forEach((l, i) => {
      const low = l.toLowerCase();
      if (words.some((w) => low.includes(w))) hits.push(i);
    });
    if (!hits.length) body = `Nothing on this page matches "${find}".`;
    else {
      const keep = new Set();
      for (const i of hits) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 1); j++) keep.add(j);
      body = [...keep].sort((a, b) => a - b).map((i) => lines[i]).join('\n');
    }
  } else body = lines.join('\n');
  if (!body.trim()) body = fromView ? '(nothing more below)' : '(the page shows no text)';
  if (body.length > chars) body = `${body.slice(0, chars)}\n…[the page goes on${find ? '' : ': use browser_scroll for more, or browser_read with find'}]`;
  return `${head.join('\n')}\n\n${body}`;
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (/^[a-z][\w+.-]*:/i.test(s)) return s;
  return `https://${s.replace(/^\/+/, '')}`;
}

function hostOf(url) {
  try {
    return new URL(url).host || url;
  } catch {
    return String(url || 'this page');
  }
}

function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

// The WebSocket address of a browser: as it is, or asked from its /json/version.
async function wsAddress(address) {
  const a = String(address).trim();
  if (/^wss?:\/\//i.test(a)) return a;
  const base = /^https?:\/\//i.test(a) ? a.replace(/\/+$/, '') : `http://${a}`;
  let res;
  try {
    res = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(4000) });
  } catch (err) {
    throw new BrowserError('browser.err.attach', `Nothing answers at ${base}.`, err.cause?.message || err.message);
  }
  if (!res.ok) throw new BrowserError('browser.err.attach', `${base} isn't a browser with remote debugging (HTTP ${res.status}).`);
  const data = await res.json().catch(() => ({}));
  if (!data.webSocketDebuggerUrl) throw new BrowserError('browser.err.attach', `${base} isn't a browser with remote debugging.`);
  // (a browser on another computer answers with its own "localhost": the address asked for is what works)
  try {
    const ws = new URL(data.webSocketDebuggerUrl);
    const b = new URL(base);
    ws.hostname = b.hostname;
    ws.port = b.port || ws.port;
    return ws.toString();
  } catch {
    return data.webSocketDebuggerUrl;
  }
}

// The size of a PNG (from its header), or of a JPEG left at 0.
export function pngSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  return { width: 0, height: 0 };
}
