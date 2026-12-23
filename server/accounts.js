// The user's internet accounts, for the team.
//
// Two kinds of connection:
//
//   In the browser (browser.js): the user signs in to a site once, in Agent
//   HQ's Chrome, and the team uses the site there like the user would. Which
//   sites are signed in is read from the browser's cookies (only their names,
//   never sent anywhere); a site without a known sign-in cookie can be marked
//   by hand. For each one the user says whether the team may use it: a site
//   the team may not use can't be opened by an agent (browser.guard).
//
//   With an API key: services that give keys (GitHub, a Discord or Telegram
//   bot, Slack, Notion, OpenAI, Hugging Face, Airtable, Stripe, or any API the
//   user adds). The key stays in data/accounts.json (readable only by the
//   user's account on this PC) and is put into the request by Agent HQ: the
//   AI names the service and the path, it never sees the key. A request that
//   changes something (anything but GET) asks the user first, as the
//   browser's "ask" setting does.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './safefile.js';
import { BrowserError, isPrivateAddress } from './browser.js';

// Sites to sign in to. cookies: the cookie that's there only while signed in
// (name, or name=value); none known: the user marks it by hand. sensitive:
// money is moved there, so the team may not use it until the user allows it.
export const GROUPS = ['google', 'social', 'work', 'shop', 'media', 'ai', 'money'];
export const SERVICES = [
  { id: 'google', name: 'Google', icon: '🔍', group: 'google', login: 'https://accounts.google.com/', home: 'https://myaccount.google.com/', domains: ['google.com'], cookies: ['SID', '__Secure-1PSID'], covers: 'Gmail, Drive, Calendar, Docs, Sheets' },
  { id: 'gmail', name: 'Gmail', icon: '✉️', group: 'google', login: 'https://mail.google.com/', home: 'https://mail.google.com/', domains: ['mail.google.com'], same: 'google' },
  { id: 'youtube', name: 'YouTube', icon: '▶️', group: 'google', login: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https://www.youtube.com/', home: 'https://www.youtube.com/', domains: ['youtube.com'], cookies: ['LOGIN_INFO'] },
  { id: 'microsoft', name: 'Microsoft · Outlook', icon: '🪟', group: 'google', login: 'https://login.live.com/', home: 'https://outlook.live.com/mail/', domains: ['live.com', 'outlook.com', 'microsoft.com', 'office.com'], cookies: ['MSPAuth'], covers: 'Outlook, OneDrive, Office' },
  { id: 'apple', name: 'Apple · iCloud', icon: '🍎', group: 'google', login: 'https://www.icloud.com/', home: 'https://www.icloud.com/', domains: ['icloud.com', 'apple.com'], cookies: ['X-APPLE-WEBAUTH-TOKEN'] },
  { id: 'instagram', name: 'Instagram', icon: '📸', group: 'social', login: 'https://www.instagram.com/accounts/login/', home: 'https://www.instagram.com/', domains: ['instagram.com'], cookies: ['sessionid'] },
  { id: 'facebook', name: 'Facebook', icon: '👥', group: 'social', login: 'https://www.facebook.com/login/', home: 'https://www.facebook.com/', domains: ['facebook.com'], cookies: ['c_user'] },
  { id: 'x', name: 'X (Twitter)', icon: '✖️', group: 'social', login: 'https://x.com/i/flow/login', home: 'https://x.com/home', domains: ['x.com', 'twitter.com'], cookies: ['auth_token'] },
  { id: 'tiktok', name: 'TikTok', icon: '🎵', group: 'social', login: 'https://www.tiktok.com/login', home: 'https://www.tiktok.com/', domains: ['tiktok.com'], cookies: ['sessionid', 'sid_tt'] },
  { id: 'linkedin', name: 'LinkedIn', icon: '💼', group: 'social', login: 'https://www.linkedin.com/login', home: 'https://www.linkedin.com/feed/', domains: ['linkedin.com'], cookies: ['li_at'] },
  { id: 'reddit', name: 'Reddit', icon: '👽', group: 'social', login: 'https://www.reddit.com/login/', home: 'https://www.reddit.com/', domains: ['reddit.com'], cookies: ['reddit_session'] },
  { id: 'pinterest', name: 'Pinterest', icon: '📌', group: 'social', login: 'https://www.pinterest.com/login/', home: 'https://www.pinterest.com/', domains: ['pinterest.com'], cookies: ['_auth=1'] },
  { id: 'discord', name: 'Discord', icon: '🎮', group: 'social', login: 'https://discord.com/login', home: 'https://discord.com/channels/@me', domains: ['discord.com'] },
  { id: 'whatsapp', name: 'WhatsApp Web', icon: '💬', group: 'social', login: 'https://web.whatsapp.com/', home: 'https://web.whatsapp.com/', domains: ['whatsapp.com'] },
  { id: 'telegram', name: 'Telegram Web', icon: '✈️', group: 'social', login: 'https://web.telegram.org/', home: 'https://web.telegram.org/', domains: ['telegram.org'] },
  { id: 'github', name: 'GitHub', icon: '🐙', group: 'work', login: 'https://github.com/login', home: 'https://github.com/', domains: ['github.com'], cookies: ['logged_in=yes', 'user_session'] },
  { id: 'slack', name: 'Slack', icon: '#️⃣', group: 'work', login: 'https://slack.com/signin', home: 'https://app.slack.com/', domains: ['slack.com'], cookies: ['d'] },
  { id: 'notion', name: 'Notion', icon: '📝', group: 'work', login: 'https://www.notion.so/login', home: 'https://www.notion.so/', domains: ['notion.so', 'notion.com'], cookies: ['token_v2'] },
  { id: 'trello', name: 'Trello', icon: '📋', group: 'work', login: 'https://trello.com/login', home: 'https://trello.com/', domains: ['trello.com'], cookies: ['token'] },
  { id: 'canva', name: 'Canva', icon: '🎨', group: 'work', login: 'https://www.canva.com/login', home: 'https://www.canva.com/', domains: ['canva.com'] },
  { id: 'dropbox', name: 'Dropbox', icon: '🗃️', group: 'work', login: 'https://www.dropbox.com/login', home: 'https://www.dropbox.com/home', domains: ['dropbox.com'] },
  { id: 'amazon', name: 'Amazon', icon: '📦', group: 'shop', login: 'https://www.amazon.com/ap/signin', home: 'https://www.amazon.com/', domains: ['amazon.com', 'amazon.com.tr', 'amazon.de', 'amazon.co.uk', 'amazon.fr', 'amazon.it', 'amazon.es'], cookies: ['/^(sess-)?at-(main|acb\\w+)$/'] },
  { id: 'etsy', name: 'Etsy', icon: '🧶', group: 'shop', login: 'https://www.etsy.com/signin', home: 'https://www.etsy.com/your/shops/me/dashboard', domains: ['etsy.com'] },
  { id: 'ebay', name: 'eBay', icon: '🛒', group: 'shop', login: 'https://signin.ebay.com/', home: 'https://www.ebay.com/', domains: ['ebay.com'] },
  { id: 'trendyol', name: 'Trendyol', icon: '🧡', group: 'shop', login: 'https://www.trendyol.com/giris', home: 'https://www.trendyol.com/', domains: ['trendyol.com'] },
  { id: 'hepsiburada', name: 'Hepsiburada', icon: '🟠', group: 'shop', login: 'https://giris.hepsiburada.com/', home: 'https://www.hepsiburada.com/', domains: ['hepsiburada.com'] },
  { id: 'shopify', name: 'Shopify', icon: '🛍️', group: 'shop', login: 'https://accounts.shopify.com/lookup', home: 'https://admin.shopify.com/', domains: ['shopify.com'] },
  { id: 'spotify', name: 'Spotify', icon: '🎧', group: 'media', login: 'https://accounts.spotify.com/login', home: 'https://open.spotify.com/', domains: ['spotify.com'], cookies: ['sp_dc'] },
  { id: 'netflix', name: 'Netflix', icon: '🎬', group: 'media', login: 'https://www.netflix.com/login', home: 'https://www.netflix.com/browse', domains: ['netflix.com'], cookies: ['NetflixId'] },
  { id: 'twitch', name: 'Twitch', icon: '🟣', group: 'media', login: 'https://www.twitch.tv/login', home: 'https://www.twitch.tv/', domains: ['twitch.tv'], cookies: ['auth-token'] },
  { id: 'steam', name: 'Steam', icon: '🕹️', group: 'media', login: 'https://store.steampowered.com/login/', home: 'https://store.steampowered.com/', domains: ['steampowered.com', 'steamcommunity.com'], cookies: ['steamLoginSecure'] },
  { id: 'chatgpt', name: 'ChatGPT', icon: '🤖', group: 'ai', login: 'https://chatgpt.com/auth/login', home: 'https://chatgpt.com/', domains: ['chatgpt.com'], cookies: ['/^__Secure-next-auth\\.session-token/'] },
  { id: 'claude', name: 'Claude', icon: '✳️', group: 'ai', login: 'https://claude.ai/login', home: 'https://claude.ai/', domains: ['claude.ai'], cookies: ['sessionKey'] },
  { id: 'huggingface', name: 'Hugging Face', icon: '🤗', group: 'ai', login: 'https://huggingface.co/login', home: 'https://huggingface.co/', domains: ['huggingface.co'], cookies: ['token'] },
  { id: 'paypal', name: 'PayPal', icon: '💰', group: 'money', login: 'https://www.paypal.com/signin', home: 'https://www.paypal.com/myaccount/summary', domains: ['paypal.com'], sensitive: true },
  { id: 'stripe', name: 'Stripe', icon: '💳', group: 'money', login: 'https://dashboard.stripe.com/login', home: 'https://dashboard.stripe.com/', domains: ['stripe.com'], sensitive: true },
  // (a bank: every button there asks first, see isBank in browser.js; no known sign-in cookie, so the user marks it)
  { id: 'revolut', name: 'Revolut', icon: '🏦', group: 'money', login: 'https://app.revolut.com/start', home: 'https://app.revolut.com/home', domains: ['revolut.com', 'revolut.me'], sensitive: true },
  { id: 'revolutbusiness', name: 'Revolut Business', icon: '🏢', group: 'money', login: 'https://business.revolut.com/signin', home: 'https://business.revolut.com/', domains: ['business.revolut.com'], sensitive: true },
];

// Services with API keys. base may hold {key} (the key goes into the path,
// as Telegram's bots do). test: a request that only reads, and who: what it
// says about the key's owner.
export const APIS = [
  { id: 'github', name: 'GitHub', icon: '🐙', base: 'https://api.github.com', header: 'Authorization', prefix: 'Bearer ', headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, test: '/user', who: (d) => d?.login, docs: 'https://github.com/settings/tokens' },
  { id: 'discord', name: 'Discord bot', icon: '🎮', base: 'https://discord.com/api/v10', header: 'Authorization', prefix: 'Bot ', test: '/users/@me', who: (d) => d?.username, docs: 'https://discord.com/developers/applications' },
  { id: 'telegram', name: 'Telegram bot', icon: '✈️', base: 'https://api.telegram.org/bot{key}', test: '/getMe', who: (d) => d?.result?.username && `@${d.result.username}`, docs: 'https://t.me/BotFather' },
  { id: 'slack', name: 'Slack', icon: '#️⃣', base: 'https://slack.com/api', header: 'Authorization', prefix: 'Bearer ', test: '/auth.test', who: (d) => (d?.ok ? `${d.user} · ${d.team}` : ''), okWhen: (d) => d?.ok !== false, docs: 'https://api.slack.com/apps' },
  { id: 'notion', name: 'Notion', icon: '📝', base: 'https://api.notion.com/v1', header: 'Authorization', prefix: 'Bearer ', headers: { 'Notion-Version': '2022-06-28' }, test: '/users/me', who: (d) => d?.name || d?.bot?.owner?.user?.name, docs: 'https://www.notion.so/my-integrations' },
  { id: 'openai', name: 'OpenAI', icon: '🤖', base: 'https://api.openai.com/v1', header: 'Authorization', prefix: 'Bearer ', test: '/models', who: (d) => (Array.isArray(d?.data) ? `${d.data.length} models` : ''), docs: 'https://platform.openai.com/api-keys' },
  { id: 'huggingface', name: 'Hugging Face', icon: '🤗', base: 'https://huggingface.co/api', header: 'Authorization', prefix: 'Bearer ', test: '/whoami-v2', who: (d) => d?.name, docs: 'https://huggingface.co/settings/tokens' },
  { id: 'airtable', name: 'Airtable', icon: '🗂️', base: 'https://api.airtable.com/v0', header: 'Authorization', prefix: 'Bearer ', test: '/meta/whoami', who: (d) => d?.email || d?.id, docs: 'https://airtable.com/create/tokens' },
  { id: 'stripe', name: 'Stripe', icon: '💳', base: 'https://api.stripe.com/v1', header: 'Authorization', prefix: 'Bearer ', test: '/balance', who: (d) => (d?.object === 'balance' ? 'balance' : ''), docs: 'https://dashboard.stripe.com/apikeys', sensitive: true },
];

const MAX_CUSTOM = 30;
const MAX_ANSWER = 15_000;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export class AccountError extends Error {
  constructor(key, message, detail = '') {
    super(message || key);
    this.key = key;
    this.detail = String(detail || '').slice(0, 300);
  }
}

// Does the cookie list say this site is signed in? (null: there's no way to tell)
export function signedIn(service, cookies, now = Date.now()) {
  if (!service.cookies?.length) return null;
  const domainOk = (c) => service.domains.some((d) => {
    const cd = String(c.domain || '').replace(/^\./, '').toLowerCase();
    return cd === d || cd.endsWith(`.${d}`);
  });
  const fresh = (c) => !(c.expires > 0 && c.expires * 1000 < now);
  return service.cookies.some((rule) => {
    const re = rule.startsWith('/') ? new RegExp(rule.slice(1, rule.lastIndexOf('/'))) : null;
    const [name, value] = re ? [null, null] : rule.split('=');
    return cookies.some((c) => domainOk(c) && fresh(c) && (re ? re.test(c.name) : c.name === name && (value === undefined || c.value === value)));
  });
}

// The service a web address belongs to (a custom site too), or null.
export function serviceOf(url, services) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  // (the most precise one: mail.google.com is Gmail, not Google)
  let best = null;
  let bestLen = 0;
  for (const s of services) {
    for (const d of s.domains || []) {
      if ((host === d || host.endsWith(`.${d}`)) && d.length > bestLen) {
        best = s;
        bestLen = d.length;
      }
    }
  }
  return best;
}

function redact(text, key) {
  if (!key) return text;
  let out = String(text);
  for (const k of [key, encodeURIComponent(key)]) out = out.split(k).join('••••');
  return out;
}

function clip(s, n) {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)}\n…[cut: ${t.length - n} more characters]` : t;
}

const blank = () => ({ sites: {}, keys: {}, custom: [], customApis: [] });

export class Accounts {
  constructor({ dataDir, browser = null, fetchFn = (...a) => fetch(...a), onChange = null } = {}) {
    this.file = path.join(dataDir, 'accounts.json');
    this.browser = browser;
    this.fetch = fetchFn;
    this.onChange = onChange;
    this.load();
    this.checking = null;
    if (browser) browser.guard = (url) => this.blocked(url);
  }

  // (again after a backup was restored)
  load() {
    this.data = { ...blank(), ...(readJsonFile(this.file)?.data || {}) };
  }

  save() {
    writeJsonFile(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // (Windows keeps its own permissions)
    }
    this.onChange?.();
  }

  // Every site: the catalog, then the user's own.
  sites() {
    return [...SERVICES, ...this.data.custom.map((c) => ({ ...c, group: 'custom', custom: true }))];
  }

  site(id) {
    return this.sites().find((s) => s.id === id) || null;
  }

  // May the team use this site? (yes unless the user said no; money sites only when they said yes)
  allowed(site) {
    const own = this.data.sites[site.id];
    if (own && typeof own.allowed === 'boolean') return own.allowed;
    const same = site.same && this.data.sites[site.same];
    if (same && typeof same.allowed === 'boolean') return same.allowed;
    return !site.sensitive;
  }

  // Why the team may not open this address ('' when it may): browser.guard.
  blocked(url) {
    const site = serviceOf(url, this.sites());
    if (!site || this.allowed(site)) return '';
    return `The user doesn't let the team use ${site.name}. Don't try to get around it; tell the user what you needed it for.`;
  }

  // Signed-in or not, read from the browser now (when it's open), else what was seen last.
  async check({ start = false } = {}) {
    if (!this.browser) return this.data.sites;
    if (!this.browser.connected && !start) return this.data.sites;
    if (this.checking) return this.checking;
    this.checking = (async () => {
      const cookies = await this.browser.cookies();
      const now = Date.now();
      for (const s of this.sites()) {
        const on = signedIn(s.same ? this.site(s.same) || s : s, cookies, now);
        if (on === null) continue;
        const entry = (this.data.sites[s.id] ||= {});
        if (entry.on !== on) entry.changedAt = now;
        entry.on = on;
        entry.seenAt = now;
      }
      this.save();
      return this.data.sites;
    })().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  // For the Accounts page (no keys, no cookie values).
  view() {
    const sites = this.sites().map((s) => {
      const own = this.data.sites[s.id] || {};
      const knows = Boolean((s.same ? this.site(s.same) : s)?.cookies?.length);
      return {
        id: s.id,
        name: s.name,
        icon: s.icon || '🌐',
        group: s.group,
        home: s.home,
        login: s.login,
        covers: s.covers || '',
        custom: Boolean(s.custom),
        sensitive: Boolean(s.sensitive),
        detect: knows,
        on: knows ? own.on ?? null : own.manual ? true : null,
        manual: Boolean(own.manual),
        seenAt: own.seenAt || 0,
        allowed: this.allowed(s),
      };
    });
    const apis = [...APIS, ...this.data.customApis.map((a) => ({ ...a, custom: true }))].map((a) => {
      const k = this.data.keys[a.id];
      return { id: a.id, name: a.name, icon: a.icon || '🔌', docs: a.docs || '', custom: Boolean(a.custom), base: a.custom ? a.base : '', header: a.custom ? a.header : '', sensitive: Boolean(a.sensitive), set: Boolean(k?.key), hint: k?.key ? `…${k.key.slice(-4)}` : '', test: k?.test || null, allowed: typeof k?.allowed === 'boolean' ? k.allowed : !a.sensitive, added: k?.added || 0 };
    });
    return { sites, apis, groups: GROUPS, browser: this.browser ? { connected: this.browser.connected, headless: this.browser.headless } : null };
  }

  // ---------- sites ----------

  async connect(id) {
    const site = this.site(id);
    if (!site) throw new AccountError('acct.err.unknown', 'There is no such account.');
    if (!this.browser) throw new AccountError('acct.err.noBrowser', 'The browser is off.');
    return this.browser.showLogin(`login:${site.id}`, site.login, `🔑 ${site.name}`);
  }

  // Signs the browser out of a site (its cookies go).
  async forget(id) {
    const site = this.site(id);
    if (!site) throw new AccountError('acct.err.unknown', 'There is no such account.');
    const domains = site.same ? this.site(site.same)?.domains || site.domains : site.domains;
    let n = 0;
    if (this.browser) {
      n = await this.browser.deleteCookies((c) => domains.some((d) => {
        const cd = String(c.domain || '').replace(/^\./, '').toLowerCase();
        return cd === d || cd.endsWith(`.${d}`);
      }));
      await this.browser.release(`login:${site.id}`).catch(() => {});
    }
    const entry = (this.data.sites[site.id] ||= {});
    entry.on = site.cookies?.length || this.site(site.same)?.cookies?.length ? false : null;
    entry.manual = false;
    entry.changedAt = Date.now();
    this.save();
    return { removed: n };
  }

  setSite(id, { allowed, manual } = {}) {
    const site = this.site(id);
    if (!site) throw new AccountError('acct.err.unknown', 'There is no such account.');
    const entry = (this.data.sites[site.id] ||= {});
    if (typeof allowed === 'boolean') entry.allowed = allowed;
    if (typeof manual === 'boolean') entry.manual = manual;
    this.save();
    return this.view().sites.find((s) => s.id === site.id);
  }

  addSite({ name, url }) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(String(url || '').trim()) ? String(url).trim() : `https://${String(url || '').trim()}`);
    } catch {
      throw new AccountError('acct.err.badUrl', 'That is not a web address.');
    }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new AccountError('acct.err.badUrl', 'That is not a web address.');
    if (this.data.custom.length >= MAX_CUSTOM) throw new AccountError('acct.err.tooMany', 'Too many sites.');
    const domain = u.hostname.toLowerCase().replace(/^www\./, '');
    if (this.sites().some((s) => (s.domains || []).includes(domain))) throw new AccountError('acct.err.exists', 'That site is on the list already.');
    const site = { id: `c-${crypto.randomUUID().slice(0, 8)}`, name: String(name || '').trim().slice(0, 40) || domain, icon: '🌐', login: u.href, home: u.origin + '/', domains: [domain] };
    this.data.custom.push(site);
    this.save();
    return site;
  }

  removeSite(id) {
    const before = this.data.custom.length;
    this.data.custom = this.data.custom.filter((c) => c.id !== id);
    delete this.data.sites[id];
    this.save();
    return this.data.custom.length < before;
  }

  // ---------- API keys ----------

  api(idOrName) {
    const w = String(idOrName || '').trim().toLowerCase();
    const all = [...APIS, ...this.data.customApis];
    return all.find((a) => a.id === w) || all.find((a) => a.name.toLowerCase() === w) || all.find((a) => a.name.toLowerCase().startsWith(w)) || null;
  }

  setKey(id, key, { allowed } = {}) {
    const api = this.api(id);
    if (!api) throw new AccountError('acct.err.unknown', 'There is no such service.');
    const k = String(key || '').trim();
    if (k && (k.length < 8 || k.length > 4000 || /\s/.test(k))) throw new AccountError('acct.err.badKey', "That doesn't look like a key.");
    const entry = (this.data.keys[api.id] ||= { added: Date.now() });
    if (k) {
      entry.key = k;
      entry.added = Date.now();
      entry.test = null;
    }
    if (typeof allowed === 'boolean') entry.allowed = allowed;
    if (!entry.key) delete this.data.keys[api.id];
    this.save();
    return this.view().apis.find((a) => a.id === api.id);
  }

  removeKey(id) {
    const api = this.api(id);
    if (!api || !this.data.keys[api.id]) return false;
    delete this.data.keys[api.id];
    this.save();
    return true;
  }

  addApi({ name, base, header = 'Authorization', prefix = 'Bearer ', test = '' }) {
    let u;
    try {
      u = new URL(String(base || '').trim());
    } catch {
      throw new AccountError('acct.err.badUrl', 'That is not a web address.');
    }
    if (!/^https?:$/.test(u.protocol)) throw new AccountError('acct.err.badUrl', 'That is not a web address.');
    if (u.protocol === 'http:' && !isPrivateAddress(u.hostname) && u.hostname !== 'localhost') throw new AccountError('acct.err.https', 'A key only travels over https (http only to this PC or the local network).');
    if (this.data.customApis.length >= MAX_CUSTOM) throw new AccountError('acct.err.tooMany', 'Too many services.');
    const h = String(header || 'Authorization').trim();
    if (!/^[A-Za-z0-9-]{1,60}$/.test(h)) throw new AccountError('acct.err.badHeader', 'That is not a header name.');
    const api = { id: `a-${crypto.randomUUID().slice(0, 8)}`, name: String(name || '').trim().slice(0, 40) || u.hostname, icon: '🔌', base: u.href.replace(/\/+$/, ''), header: h, prefix: String(prefix ?? '').slice(0, 20), test: String(test || '').trim().slice(0, 200) };
    this.data.customApis.push(api);
    this.save();
    return api;
  }

  removeApi(id) {
    const before = this.data.customApis.length;
    this.data.customApis = this.data.customApis.filter((a) => a.id !== id);
    delete this.data.keys[id];
    this.save();
    return this.data.customApis.length < before;
  }

  // One request to a service with its key: { status, ok, data, text }.
  async request(id, { method = 'GET', path: p = '/', query = null, body = undefined } = {}, { signal } = {}) {
    const api = this.api(id);
    if (!api) throw new AccountError('acct.err.unknown', `There is no service "${id}". Use accounts_list to see the connected ones.`);
    const key = this.data.keys[api.id]?.key;
    if (!key) throw new AccountError('acct.err.noKey', `The user hasn't added a key for ${api.name}.`);
    const m = String(method || 'GET').toUpperCase();
    if (!METHODS.includes(m)) throw new AccountError('acct.err.method', `Use one of ${METHODS.join(', ')}.`);
    // (a key in the path, as Telegram's bots have it: as it is when it's plain letters, digits and :)
    const base = new URL(api.base.replace('{key}', /^[\w:.-]+$/.test(key) ? key : encodeURIComponent(key)));
    const rel = String(p || '/').trim();
    if (/^[a-z]+:\/\//i.test(rel) || rel.startsWith('//')) throw new AccountError('acct.err.path', `Give only the path (like /user), not a whole address: the key goes only to ${base.host}.`);
    const url = new URL(base.href.replace(/\/+$/, '') + (rel.startsWith('/') ? rel : `/${rel}`));
    // (the key never leaves for another address, nor for a path outside the service's)
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/+$/, ''))) throw new AccountError('acct.err.path', `That path leaves ${api.name}'s API.`);
    if (query && typeof query === 'object') for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers = { 'User-Agent': 'AgentHQ', Accept: 'application/json', ...(api.headers || {}) };
    if (api.header) headers[api.header] = `${api.prefix ?? ''}${key}`;
    let payload;
    if (body !== undefined && body !== null && m !== 'GET') {
      if (typeof body === 'string') {
        payload = body;
        if (/^\s*[[{]/.test(body)) headers['Content-Type'] = 'application/json';
      } else {
        payload = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }
    }
    let res;
    try {
      res = await this.fetch(url, { method: m, headers, body: payload, redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new AccountError('acct.err.offline', `${api.name} didn't answer: ${redact(err.cause?.message || err.message, key)}`);
    }
    const raw = redact(await res.text().catch(() => ''), key).slice(0, 1_000_000);
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok && (!api.okWhen || api.okWhen(data)), data, text: raw, api };
  }

  // Tries a key: one request that only reads.
  async test(id) {
    const api = this.api(id);
    if (!api) throw new AccountError('acct.err.unknown', 'There is no such service.');
    const entry = this.data.keys[api.id];
    if (!entry?.key) throw new AccountError('acct.err.noKey', 'No key yet.');
    let result;
    try {
      const r = await this.request(api.id, { method: 'GET', path: api.test || '/' });
      result = { ok: r.ok, status: r.status, who: r.ok ? String((api.who ? api.who(r.data) : '') || '').slice(0, 80) : '', error: r.ok ? '' : clip(r.data?.message || r.data?.error?.message || r.data?.error || r.data?.description || r.text, 200), at: Date.now() };
    } catch (err) {
      result = { ok: false, status: 0, who: '', error: err.message, at: Date.now() };
    }
    entry.test = result;
    this.save();
    return result;
  }

  // ---------- for the team (tools.js) ----------

  // What the team can use: signed-in sites (in the browser) and keys.
  listText() {
    const v = this.view();
    const sites = v.sites.filter((s) => s.on && s.allowed && !s.manual).concat(v.sites.filter((s) => s.manual && s.allowed));
    const off = v.sites.filter((s) => (s.on || s.manual) && !s.allowed);
    const apis = v.apis.filter((a) => a.set && a.allowed);
    const lines = [];
    lines.push(sites.length ? `Signed in, in the browser (open them with browser_open):\n${sites.map((s) => `- ${s.name}: ${s.home}${s.covers ? ` (${s.covers})` : ''}`).join('\n')}` : 'No site is signed in in the browser yet (the user signs in on the Accounts page).');
    if (apis.length) lines.push(`With an API key (use account_api; the key is added for you):\n${apis.map((a) => `- ${a.id}: ${a.name}${a.custom ? ` (${a.base})` : ''}`).join('\n')}`);
    if (off.length) lines.push(`The user doesn't let the team use: ${off.map((s) => s.name).join(', ')}.`);
    return lines.join('\n\n');
  }

  // account_api: a request for the team. approve(question) → true/false for
  // anything that changes something; policy 'read' refuses those.
  async teamRequest({ account, method = 'GET', path: p = '/', query = null, body = undefined }, { approve = null, policy = 'ask', signal } = {}) {
    const api = this.api(account);
    if (!api) throw new AccountError('acct.err.unknown', `There is no service "${account}". Use accounts_list to see the connected ones.`);
    const entry = this.data.keys[api.id];
    if (!entry?.key) throw new AccountError('acct.err.noKey', `The user hasn't added a key for ${api.name}.`);
    if (entry.allowed === false || (entry.allowed === undefined && api.sensitive)) throw new AccountError('acct.err.notAllowed', `The user doesn't let the team use ${api.name}.`);
    const m = String(method || 'GET').toUpperCase();
    if (m !== 'GET') {
      if (policy === 'read') throw new AccountError('acct.err.readOnly', `The user lets the team only read with keys (GET). Tell the user what you would ${m} to ${api.name}.`);
      if (policy === 'ask') {
        const preview = body === undefined ? '' : `\n${clip(typeof body === 'string' ? body : JSON.stringify(body, null, 1), 600)}`;
        const ok = approve ? await approve(`${m} ${p} on ${api.name}?${preview}`, { action: 'api', service: api.name, method: m, path: p }) : false;
        if (!ok) throw new AccountError('acct.err.denied', `The user did not allow the ${m} to ${api.name}. Don't do it; say in your answer what you would have done.`);
      }
    }
    const r = await this.request(api.id, { method: m, path: p, query, body }, { signal });
    const shown = r.data !== null ? JSON.stringify(r.data, null, 1) : r.text;
    return `${api.name} answered HTTP ${r.status}${r.ok ? '' : ' (an error)'}\n\n${clip(shown, MAX_ANSWER)}`;
  }
}

export { BrowserError };
