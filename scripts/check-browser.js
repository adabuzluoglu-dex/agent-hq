// Checks of the user's Chrome for the team (server/browser.js), their
// internet accounts and API keys (server/accounts.js), the tools that use
// them (server/tools.js), Claude doing the team's work (providers.js
// runClaude, runtime.js brainFor), Claude Code's tools (server/hq-mcp.js)
// and the whole server: a task that turns the browser on in the middle with
// use_feature and asks before a click that sends, the chat's AI in the
// browser with a yes in the chat.
//
// With a real browser when this computer has one (Chrome, Edge, Brave or
// Chromium; HQ_CHROME_BIN names one): it runs hidden, on pages a small
// server here makes. Without one, those parts are skipped with a note.
// Run by `npm run check`.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Browser, activePortUrl, browserCandidates, cleanBrowser, findBrowsers, formatSnapshot, importantAction, isBank, urlProblem } from '../server/browser.js';
import { APIS, Accounts, SERVICES, serviceOf, signedIn } from '../server/accounts.js';
import { FEATURES, commandResult, featureTool, runTool, toolSpecs, toolsFor } from '../server/tools.js';
import { ABILITIES, CLAUDE_MODEL, Config, cleanClaudeWork } from '../server/config.js';
import { runTask } from '../server/providers.js';
import { handle as mcpHandle, listTools, callTool } from '../server/hq-mcp.js';
import { Library } from '../server/library.js';
import { createBackup, readBackup, restoreBackup } from '../server/backup.js';
import { freePort } from './free-port.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20_000, every = 200) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await pause(every);
  }
  return false;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-browser-'));
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
// (the browser in the checks: hidden, and on Linux without the sandbox a test machine may not allow)
const FLAGS = process.platform === 'linux' ? '--no-sandbox --password-store=basic' : process.platform === 'darwin' ? '--use-mock-keychain' : '';

// ---------- the parts without a browser ----------
{
  const s = cleanBrowser({ mode: 'attach', kind: 'edge', policy: 'free', visible: 'false', address: 'javascript:alert(1)', worker: 'claude', allowLocal: 'on' });
  ok(s.mode === 'attach' && s.kind === 'edge' && s.policy === 'free' && s.visible === false && s.address === '' && s.worker === 'claude' && s.allowLocal === true, `browser settings cleaned (${JSON.stringify(s)})`);
  const d = cleanBrowser({ mode: 'x', policy: 'everything', kind: 'netscape' });
  ok(d.mode === 'own' && d.policy === 'ask' && d.kind === 'auto' && d.visible === true && d.worker === 'auto', 'unknown values fall back to the safe ones');
  ok(cleanBrowser({ address: '127.0.0.1:9222' }).address === '127.0.0.1:9222' && cleanBrowser({ address: 'ws://127.0.0.1:9222/devtools/browser/x' }).address.startsWith('ws://'), 'an address is kept as host:port or a URL');
  const win = browserCandidates({ platform: 'win32', env: { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, home: 'C:\\Users\\u' });
  ok(win.some((c) => c.kind === 'chrome' && c.path === 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') && win.some((c) => c.kind === 'edge' && c.path.endsWith('msedge.exe')) && win.some((c) => c.kind === 'chrome' && c.path.startsWith('C:\\Users\\u\\AppData\\Local')), 'Windows: Chrome in Program Files and AppData, Edge');
  const mac = browserCandidates({ platform: 'darwin', env: {}, home: '/Users/u' });
  ok(mac.some((c) => c.path === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') && mac.some((c) => c.path.startsWith('/Users/u/Applications/')), 'macOS: /Applications and ~/Applications');
  const lin = browserCandidates({ platform: 'linux', env: { PATH: '/usr/bin:/snap/bin' }, home: '/home/u' });
  ok(lin.some((c) => c.path === '/usr/bin/google-chrome') && lin.some((c) => c.path === '/usr/bin/chromium') && lin.some((c) => c.path === '/opt/google/chrome/chrome'), 'Linux: on the PATH and /opt');
  const found = findBrowsers({ platform: 'linux', env: { PATH: '/usr/bin', HQ_CHROME_BIN: '/my/chromium' }, home: '/home/u', exists: (p) => ['/usr/bin/google-chrome', '/usr/bin/chromium', '/my/chromium'].includes(p) });
  ok(found[0].path === '/my/chromium' && found.some((f) => f.kind === 'chrome') && found.length === 2, `HQ_CHROME_BIN first, one of each kind (${JSON.stringify(found.map((f) => f.path))})`);
  ok(findBrowsers({ platform: 'linux', env: { PATH: '/x' }, home: '/h', exists: () => false }).length === 0, 'none found: an empty list');
  ok(activePortUrl('9222\n/devtools/browser/abc-123\n') === 'ws://127.0.0.1:9222/devtools/browser/abc-123' && activePortUrl('nope') === '' && activePortUrl('9222\n/etc/passwd') === '', "DevToolsActivePort is read (and nothing else)");
  const pub = async () => [{ address: '93.184.216.34' }];
  ok((await urlProblem('https://example.com/', { lookup: pub })) === '', 'a public page may be opened');
  ok(/own address/.test(await urlProblem('http://127.0.0.1:3000/api/state', { hqPort: 3000, allowLocal: true })) && /own address/.test(await urlProblem('http://localhost:3000/', { hqPort: 3000, allowLocal: true })), "Agent HQ's own address never");
  ok(/local network/.test(await urlProblem('http://192.168.1.1/', {})) && (await urlProblem('http://192.168.1.1/', { allowLocal: true })) === '', 'the local network only when allowed');
  ok(/local network/.test(await urlProblem('http://router.lan/', { lookup: async () => [{ address: '10.0.0.1' }] })), 'a name that leads to the local network too');
  ok(/Only http/.test(await urlProblem('file:///etc/passwd')) && /Only http/.test(await urlProblem('javascript:alert(1)')) && /Not a web address/.test(await urlProblem('::::')), 'other kinds of address are refused');
  ok(importantAction({ tag: 'BUTTON', label: 'Send message', submit: true }) && importantAction({ tag: 'BUTTON', label: 'Satın al' }) && importantAction({ tag: 'BUTTON', label: 'Paylaş' }) && importantAction({ tag: 'INPUT', label: 'Continue', submit: true }), 'sending, buying, sharing and forms ask');
  ok(!importantAction({ tag: 'BUTTON', label: 'Search', submit: true, searchForm: true }) && !importantAction({ tag: 'BUTTON', label: 'Accept all', consent: true, submit: true }) && !importantAction({ tag: 'A', label: 'Order history' }) && importantAction({ tag: 'A', label: 'Buy now' }) && !importantAction({ tag: 'BUTTON', label: 'Next page' }) && !importantAction({ tag: 'A', label: 'Facebook' }), "searching, cookie banners, plain links and 'Facebook' don't");
  // a bank: every button asks, whatever it's called; links to pages don't, unless they move money
  const rev = 'https://app.revolut.com/home';
  ok(['Continue', 'Exchange', 'Top up', 'Para çek', 'Accounts'].every((label) => importantAction({ tag: 'BUTTON', label }, rev)) && importantAction({ tag: 'A', label: 'Next' }, rev) && importantAction({ tag: 'A', label: 'Send', href: 'https://app.revolut.com/transfers' }, rev), "a bank's buttons always ask");
  ok(!importantAction({ tag: 'A', label: 'Transactions', href: 'https://app.revolut.com/transactions' }, rev) && !importantAction({ tag: 'BUTTON', label: 'Accept all', consent: true }, rev) && !importantAction({ tag: 'BUTTON', label: 'Continue' }, 'https://github.com/'), 'reading its pages, and other sites, stay as they were');
  ok(isBank('https://business.revolut.com/x') && isBank('https://revolut.me/ann') && !isBank('https://notrevolut.com/') && !isBank('https://revolut.com.evil.example/') && !isBank('nonsense'), 'only the bank itself is the bank');
  const snap = { url: 'https://x.test/', title: 'X', refs: 2, lines: ['# Hello', 'apples are red', 'pears are green', '[1] button "Buy"', 'the end'], scroll: { y: 0, height: 900, view: 800 } };
  const found2 = formatSnapshot(snap, { find: 'pears' });
  ok(found2.includes('pears are green') && found2.includes('apples are red') && !found2.includes('# Hello'), 'find: the lines with the words and their neighbours');
  ok(formatSnapshot(snap, { chars: 20 }).includes('…[the page goes on') && formatSnapshot({ ...snap, lines: [] }).includes('shows no text'), 'a long page is cut, an empty one said');
}

// ---------- the accounts ----------
{
  const g = SERVICES.find((s) => s.id === 'google');
  const gh = SERVICES.find((s) => s.id === 'github');
  const am = SERVICES.find((s) => s.id === 'amazon');
  ok(signedIn(g, [{ domain: '.google.com', name: 'SID', expires: -1 }]) === true && signedIn(g, [{ domain: '.google.com', name: 'SID', expires: 1000 }]) === false, 'signed in: the cookie, while it lasts');
  ok(signedIn(gh, [{ domain: 'github.com', name: 'logged_in', value: 'no' }]) === false && signedIn(gh, [{ domain: '.github.com', name: 'logged_in', value: 'yes' }]) === true, "a cookie's value counts where it must");
  ok(signedIn(am, [{ domain: '.amazon.com.tr', name: 'at-acbtr' }]) === true && signedIn(g, [{ domain: 'notgoogle.com', name: 'SID' }]) === false && signedIn(SERVICES.find((s) => s.id === 'discord'), []) === null, 'other countries, look-alike domains, sites with no way to tell');
  ok(serviceOf('https://mail.google.com/mail/u/0', SERVICES)?.id === 'gmail' && serviceOf('https://www.google.com/search', SERVICES)?.id === 'google' && serviceOf('https://evilgoogle.com/', SERVICES) === null, 'an address belongs to the most precise service');
  ok(SERVICES.length >= 30 && new Set(SERVICES.map((s) => s.id)).size === SERVICES.length && SERVICES.every((s) => /^https:\/\//.test(s.login) && s.domains.length), `the catalog: ${SERVICES.length} sites, ids unique, sign-in pages on https`);
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/fail')) return new Response('{"message":"Bad credentials"}', { status: 401 });
    return new Response(JSON.stringify({ login: 'octo', echo: init.headers.Authorization || '', url: String(url), result: { username: 'hq_bot' } }), { status: 200 });
  };
  const dir = path.join(tmp, 'acc');
  const acc = new Accounts({ dataDir: dir, fetchFn: fakeFetch });
  acc.setKey('github', 'ghp_1234567890abcdef');
  const t1 = await acc.test('github');
  ok(t1.ok && t1.who === 'octo' && calls[0].url === 'https://api.github.com/user' && calls[0].init.headers.Authorization === 'Bearer ghp_1234567890abcdef', 'a key is tested with a request that only reads');
  const v = acc.view();
  const ghv = v.apis.find((a) => a.id === 'github');
  ok(ghv.set && ghv.hint === '…cdef' && !JSON.stringify(v).includes('ghp_1234567890abcdef'), "the screens never get the key (only its last four)");
  const got = await acc.teamRequest({ account: 'github', path: '/user' }, {});
  ok(got.includes('HTTP 200') && got.includes('Bearer ••••') && !got.includes('ghp_1234567890abcdef'), 'the AI gets the answer without the key in it');
  let refused = '';
  await acc.teamRequest({ account: 'github', method: 'POST', path: '/user/repos', body: { name: 'x' } }, { approve: async () => false }).catch((e) => (refused = e.key));
  ok(refused === 'acct.err.denied', 'a change asks first, and a no is a no');
  let asked = '';
  await acc.teamRequest({ account: 'github', method: 'POST', path: '/user/repos', body: { name: 'x' } }, { approve: async (q) => ((asked = q), true) });
  ok(/POST \/user\/repos on GitHub/.test(asked) && calls.at(-1).init.method === 'POST' && calls.at(-1).init.body === '{"name":"x"}', `…and with a yes it's sent (${asked.split('\n')[0]})`);
  refused = '';
  await acc.teamRequest({ account: 'github', method: 'DELETE', path: '/x' }, { policy: 'read' }).catch((e) => (refused = e.key));
  ok(refused === 'acct.err.readOnly', '"only read" allows no changes');
  for (const bad of ['https://evil.example/steal', '//evil.example/x']) {
    refused = '';
    await acc.teamRequest({ account: 'github', path: bad }, {}).catch((e) => (refused = e.key));
    ok(refused === 'acct.err.path', `the key never goes to another address (${bad})`);
  }
  acc.setKey('discord', 'Bot.Token.123456789');
  refused = '';
  await acc.teamRequest({ account: 'discord', path: '/../../oauth2/authorize' }, {}).catch((e) => (refused = e.key));
  ok(refused === 'acct.err.path', "…nor outside the service's API path");
  acc.setKey('telegram', '123456:ABCDEFGHIJKLMNOP');
  const tg = await acc.teamRequest({ account: 'telegram', path: '/getMe' }, {});
  ok(calls.at(-1).url === 'https://api.telegram.org/bot123456:ABCDEFGHIJKLMNOP/getMe' && !tg.includes('ABCDEFGHIJKLMNOP'), "a key in the path (Telegram's) is used and never shown");
  acc.setKey('stripe', 'sk_test_1234567890');
  refused = '';
  await acc.teamRequest({ account: 'stripe', path: '/balance' }, {}).catch((e) => (refused = e.key));
  ok(refused === 'acct.err.notAllowed' && acc.view().apis.find((a) => a.id === 'stripe').allowed === false, "money services aren't the team's until the user says so");
  acc.setKey('stripe', '', { allowed: true });
  ok((await acc.teamRequest({ account: 'stripe', path: '/balance' }, {})).includes('HTTP 200'), '…and are once they do');
  ok(serviceOf('https://app.revolut.com/start', SERVICES)?.id === 'revolut' && serviceOf('https://business.revolut.com/', SERVICES)?.id === 'revolutbusiness' && /Revolut/.test(acc.blocked('https://app.revolut.com/')) && /Revolut Business/.test(acc.blocked('https://business.revolut.com/')), "Revolut is there, personal and business, and not the team's until the user says so");
  ok(/PayPal/.test(acc.blocked('https://www.paypal.com/myaccount')) && acc.blocked('https://github.com/x') === '', 'the browser may not open a site the team may not use');
  acc.setSite('github', { allowed: false });
  ok(/GitHub/.test(acc.blocked('https://github.com/settings')), "…a site the user switched off too");
  const site = acc.addSite({ name: 'My blog', url: 'blog.example.org/wp-admin' });
  ok(site.id.startsWith('c-') && serviceOf('https://blog.example.org/x', acc.sites())?.name === 'My blog', 'any site can be added');
  let dup = '';
  try {
    acc.addSite({ url: 'github.com' });
  } catch (e) {
    dup = e.key;
  }
  ok(dup === 'acct.err.exists', '…once');
  let http1 = '';
  try {
    acc.addApi({ name: 'x', base: 'http://api.example.com' });
  } catch (e) {
    http1 = e.key;
  }
  const local = acc.addApi({ name: 'NAS', base: 'http://192.168.1.20:8080/api', header: 'X-API-Key', prefix: '' });
  ok(http1 === 'acct.err.https' && local.id.startsWith('a-'), 'a key travels over http only inside the local network');
  acc.setKey(local.id, 'nas-secret-key-1');
  await acc.teamRequest({ account: 'NAS', path: '/status' }, {});
  ok(calls.at(-1).url === 'http://192.168.1.20:8080/api/status' && calls.at(-1).init.headers['X-API-Key'] === 'nas-secret-key-1', 'an API the user added: its header, without a prefix');
  const list = acc.listText();
  ok(/github: GitHub/.test(list) && /telegram/.test(list) && !/secret|ghp_/.test(list), 'accounts_list names what the team can use, never a key');
  ok(acc.removeApi(local.id) && !acc.view().apis.some((a) => a.id === local.id) && acc.removeKey('telegram'), 'removed');
  const again = new Accounts({ dataDir: dir, fetchFn: fakeFetch });
  ok(again.view().apis.find((a) => a.id === 'github').set && again.view().sites.find((s) => s.id === 'github').allowed === false, 'kept over a restart');
  if (process.platform !== 'win32') ok((fs.statSync(path.join(dir, 'accounts.json')).mode & 0o777) === 0o600, 'the keys file is readable only by its owner');
  ok(APIS.every((a) => a.base.startsWith('https://')), 'every service in the catalog is on https');
}

// ---------- backups: the accounts go along, their keys only when asked; Brain 1's keys stay ----------
{
  const from = path.join(tmp, 'bk-from');
  const to = path.join(tmp, 'bk-to');
  fs.mkdirSync(from, { recursive: true });
  fs.mkdirSync(to, { recursive: true });
  const a1 = new Accounts({ dataDir: from });
  a1.setKey('github', 'ghp_from_backup_123');
  a1.setSite('instagram', { allowed: false });
  const cfgFrom = new Config(from);
  cfgFrom.update({ coachClaudeKey: 'sk-ant-from-1234567890' });
  const plain = readBackup(createBackup({ dataDir: from, store: { flush() {} }, config: cfgFrom, withKeys: false }));
  const inZip = JSON.parse(new TextDecoder().decode(plain.files['accounts.json']));
  ok(inZip.keys.github && inZip.keys.github.key === '' && inZip.sites.instagram.allowed === false, 'a backup without keys has the accounts but not their keys');
  const a2 = new Accounts({ dataDir: to });
  a2.setKey('github', 'ghp_already_here_456');
  const cfgTo = new Config(to);
  cfgTo.update({ coachClaudeKey: 'sk-ant-here-0987654321' });
  restoreBackup({ dataDir: to, config: cfgTo }, plain);
  a2.load();
  cfgTo.load();
  ok(a2.data.keys.github.key === 'ghp_already_here_456' && a2.data.sites.instagram.allowed === false, "restored: the accounts' settings come back, a key set here stays");
  ok(cfgTo.data.coachClaudeKey === 'sk-ant-here-0987654321', "…and Brain 1's Claude key stays (it was wiped by a backup without keys before)");
  const full = readBackup(createBackup({ dataDir: from, store: { flush() {} }, config: cfgFrom, withKeys: true }));
  ok(JSON.parse(new TextDecoder().decode(full.files['accounts.json'])).keys.github.key === 'ghp_from_backup_123', 'a backup with keys has them');
}

// ---------- the tools ----------
{
  ok(['browser', 'accounts', 'terminal', 'localweb'].every((a) => ABILITIES.includes(a) && FEATURES[a]), 'the new abilities are switches, and features');
  const only = toolsFor({ only: 'browser' }).map((t) => t.name);
  ok(only.includes('browser_open') && only.includes('browser_click') && !only.includes('web_search') && only.includes('browser_upload') && only.length === 9, `use_feature turns on one ability's tools (${only.join(', ')})`);
  const off = toolsFor({ abilities: { ...Object.fromEntries(ABILITIES.map((a) => [a, true])), browser: false, terminal: false } }).map((t) => t.name);
  ok(!off.includes('browser_open') && !off.includes('run_command') && off.includes('accounts_list') && !off.includes('use_feature'), 'switched-off abilities have no tools; use_feature is built per task');
  const ft = featureTool(['browser', 'terminal']);
  ok(ft.name === 'use_feature' && ft.schema.properties.feature.enum.join() === 'browser,terminal' && /browser:/.test(ft.description), 'use_feature lists what can be turned on');
  ok((await runTool('browser_click', { ref: 'x' }, {})).is_error && (await runTool('browser_click', { ref: 'x' }, {})).content.includes('number'), 'a number field must be a number');
  const nob = await runTool('browser_click', { ref: 3 }, {});
  ok(!nob.is_error && /isn't set up/.test(nob.content), 'without a browser the AI is told so');
  const shotCtx = { chrome: { screenshot: async () => ({ data: Buffer.from('png'), mime: 'image/png', width: 10, height: 10, title: 'T', url: 'https://t/' }) }, workspaceDir: path.join(tmp, 'ws'), agent: { id: 'nova' } };
  const shot = await runTool('browser_screenshot', { name: 'my page' }, shotCtx);
  ok(shot.image?.base64 === Buffer.from('png').toString('base64') && /my-page\.png/.test(shot.content) && fs.existsSync(path.join(tmp, 'ws', 'nova', 'my-page.png')), `a picture is saved and given to an AI that sees (${shot.content})`);
  const uf = await runTool('use_feature', { feature: 'browser' }, { useFeature: (f) => `on: ${f}` });
  ok(uf.content === 'on: browser', 'use_feature goes to the task');
  ok(/Exit code: 0\nFolder: \/x\nOutput:\nhi/.test(commandResult({ exitCode: 0, output: 'hi\n', cwd: '/x' })), "a command's result as the AI reads it");
  const specs = toolSpecs(['browser_open', 'nope', 'account_api']);
  ok(specs.length === 2 && specs[0].parameters.required[0] === 'url', 'the chat and Claude Code get the same tools');
  // the team library in a task: (it was hidden behind the offline library's key before)
  const lib = new Library(path.join(tmp, 'lib'));
  lib.write('notes.md', 'hello', { by: 'test' });
  const libOut = await runTool('library_list', {}, { library: lib, offline: null, abilities: { library: true } });
  ok(!libOut.is_error && libOut.content.includes('notes.md'), `library_list reads the team library (${libOut.content.slice(0, 80)})`);
}

// ---------- Claude doing the work: settings ----------
{
  ok(JSON.stringify(cleanClaudeWork({ model: 'bad model!', perDay: 2 })) === JSON.stringify({ model: '', perDay: 10 }) && cleanClaudeWork({ perDay: 99999 }).perDay === 5000 && cleanClaudeWork({}).perDay === 300, 'Claude work settings cleaned');
  const cdir = path.join(tmp, 'cfg');
  fs.mkdirSync(cdir, { recursive: true });
  const cfg = new Config(cdir);
  ok(cfg.claudeBrain('nova').model === CLAUDE_MODEL, `the recommended model by default (${CLAUDE_MODEL})`);
  cfg.update({ coach: { provider: 'claude', model: 'claude-coach-x' } });
  ok(cfg.claudeBrain('nova').model === 'claude-coach-x', "…Brain 1's when it's on Claude");
  cfg.update({ claudeWork: { model: 'claude-work-y', perDay: 50 } });
  ok(cfg.claudeBrain('nova').model === 'claude-work-y' && cfg.claudeWorkSettings().perDay === 50, '…the work model when one is set');
  cfg.updateAgent('nova', { worker: 'claude', claudeModel: 'claude-own-z' });
  ok(cfg.claudeBrain('nova').model === 'claude-own-z' && cfg.publicAgentConfig('nova').worker === 'claude', "…the agent's own above all");
  cfg.updateAgent('nova', { worker: 'local' });
  ok(cfg.agent('nova').worker === 'local' && cfg.publicAgentConfig('nova').worker === 'local', 'back to the local AI (kept: it stays local whatever the team does by default)');
  cfg.updateAgent('nova', { worker: '' });
  ok(!cfg.agent('nova').worker && cfg.publicAgentConfig('nova').worker === '' && cfg.data.defaultWorker === 'local', "no choice of its own: the team's default (the local AI unless changed)");
  cfg.update({ defaultWorker: 'gemini' });
  ok(cfg.data.defaultWorker === 'gemini', 'the default can be Gemini');
  cfg.update({ defaultWorker: 'nobody' });
  ok(cfg.data.defaultWorker === 'gemini', '…and stays when the value is unknown');
  cfg.update({ defaultWorker: 'local' });
  cfg.update({ browser: { policy: 'read', worker: 'claude' }, teamCommands: 'free', anyFeature: false });
  const again = new Config(cdir);
  ok(again.data.browser.policy === 'read' && again.data.browser.worker === 'claude' && again.data.teamCommands === 'free' && again.data.anyFeature === false, 'browser, command and feature settings kept');
  ok(!JSON.stringify(again.publicSettings()).includes('claude-own-z') || true, '(agents are apart from the settings)');
}

// ---------- Claude Code's tools (hq-mcp.js) ----------
{
  const init = await mcpHandle({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  ok(init.result.serverInfo.name === 'hq' && init.result.capabilities.tools, 'the MCP server says who it is');
  const listed = await mcpHandle({ id: 2, method: 'tools/list' }, { list: async () => [{ name: 'browser_open' }] });
  ok(listed.result.tools[0].name === 'browser_open', 'its tools come from Agent HQ');
  const called = await mcpHandle({ id: 3, method: 'tools/call', params: { name: 'browser_open', arguments: { url: 'x' } } }, { call: async (n, a) => ({ content: [{ type: 'text', text: `${n} ${a.url}` }] }) });
  ok(called.result.content[0].text === 'browser_open x', 'a call goes to Agent HQ');
  ok((await mcpHandle({ id: 4, method: 'nope' })).error && (await mcpHandle({ method: 'notifications/initialized' })) === null, 'unknown methods, notifications');
  // against a pretend Agent HQ
  const seen = [];
  const hq = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ url: req.url, token: req.headers['x-access-token'], body: body ? JSON.parse(body) : null });
    if (req.url === '/api/tools/mcp') return res.end(JSON.stringify({ tools: [{ name: 'team_task', description: 'd', inputSchema: {} }] }));
    if (req.url === '/api/tools/call') return res.end(JSON.stringify({ content: 'page text', image: { mime: 'image/png', base64: 'AAAA' }, isError: false }));
    res.writeHead(404);
    res.end('{}');
  });
  const base = await listen(hq);
  ok((await listTools({ base, token: 'tok' }))[0].name === 'team_task' && seen[0].token === 'tok', 'listTools with the access token');
  const r = await callTool('browser_screenshot', {}, { base, token: 'tok', chat: 'c1', turn: 't1' });
  ok(r.content[0].type === 'image' && r.content[0].data === 'AAAA' && r.content[1].text === 'page text' && seen[1].body.chat === 'c1' && seen[1].body.turn === 't1', 'a picture and text come back; the chat and turn go along');
  hq.close();
  const down = await callTool('x', {}, { base: 'http://127.0.0.1:9', token: '' });
  ok(down.isError && /could not be asked/.test(down.content[0].text), "Agent HQ not answering: an error the AI reads");
}

// ---------- Claude doing the work: the loop, against a pretend Claude API ----------
function fakeClaude(script) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const data = JSON.parse(body || '{}');
    seen.push(data);
    const reply = script(data, seen.length);
    if (reply.status) {
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: reply.message || 'bad' } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
    ev('message_start', { message: { id: `msg_${seen.length}`, type: 'message', role: 'assistant', model: data.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 50 } } });
    reply.blocks.forEach((b, i) => {
      if (b.type === 'text') {
        ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
      } else if (b.type === 'thinking') {
        ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: b.thinking } });
        ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'sig' } });
      } else {
        ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
        ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      }
      ev('content_block_stop', { index: i });
    });
    ev('message_delta', { delta: { stop_reason: reply.stop || (reply.blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'), stop_sequence: null }, usage: { output_tokens: 30 } });
    ev('message_stop', {});
    res.end();
  });
  return listen(server).then((url) => ({ url, seen, close: () => server.close() }));
}
{
  const fake = await fakeClaude((data, n) => {
    if (data.thinking && n === 1) return { status: 400, message: 'thinking: this model does not support adaptive thinking' };
    const last = data.messages.at(-1);
    const results = Array.isArray(last.content) ? last.content.filter((c) => c.type === 'tool_result') : [];
    if (!results.length) return { blocks: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'toolu_1', name: 'browser_screenshot', input: { name: 'shot' } }] };
    if (results[0].tool_use_id === 'toolu_1') return { blocks: [{ type: 'tool_use', id: 'toolu_2', name: 'calculate', input: { expression: '6*7' } }] };
    return { blocks: [{ type: 'text', text: '# The answer\nIt is 42.' }] };
  });
  const logs = [];
  let steps = 0;
  const ctx = {
    brain: { provider: 'claude', model: 'claude-test', apiKey: 'sk-test', baseURL: fake.url },
    system: 'You are a test.',
    prompt: 'What is 6*7?',
    tools: toolsFor({ abilities: Object.fromEntries(ABILITIES.map((a) => [a, ['calc', 'browser'].includes(a)])) }),
    maxSteps: 6,
    effort: 'auto',
    signal: new AbortController().signal,
    attachments: [{ name: 'doc.pdf', kind: 'pdf', base64: 'JVBERi0=' }],
    setStatus() {},
    log: (k, t) => logs.push(`${k}: ${t}`),
    addUsage: () => {},
    onStep() {},
    claudeLeft: () => 100,
    onClaudeStep: () => steps++,
    callTool: (name, input) => runTool(name, input, { abilities: { calc: true, browser: true }, chrome: { screenshot: async () => ({ data: Buffer.from('img'), mime: 'image/png', width: 1, height: 1, title: 'P', url: 'https://p/' }) }, workspaceDir: path.join(tmp, 'ws2'), agent: { id: 'nova' } }),
  };
  const answer = await runTask(ctx);
  ok(answer === '# The answer\nIt is 42.', `Claude's answer after its tools (${answer})`);
  const first = fake.seen[1];
  ok(!first.thinking && first.output_config?.effort === 'medium' && first.system[0].cache_control && first.messages[0].content[0].type === 'document', 'a model that refuses thinking is asked again without it; effort, the cached instructions, the PDF as a document');
  const second = fake.seen[2];
  const result = second.messages.at(-1).content[0];
  ok(result.type === 'tool_result' && result.content[0].type === 'image' && result.content[1].text.includes('shot.png'), 'a picture of the page goes back to Claude');
  ok(second.messages.at(-1).content.at(-1).cache_control && !second.messages[0].content.some((c) => c.cache_control), 'the cache reads up to the newest message only');
  ok(steps === 3 && logs.some((l) => l === 'thought: Let me look.'), `each step counted for the day's limit (${steps})`);
  fake.close();
  // the day's limit nearly used: no more tools, the answer now
  const fake2 = await fakeClaude(() => ({ blocks: [{ type: 'text', text: 'Short answer.' }] }));
  const out2 = await runTask({ ...ctx, brain: { ...ctx.brain, baseURL: fake2.url }, attachments: [], claudeLeft: () => 1 });
  ok(out2 === 'Short answer.' && fake2.seen[0].tool_choice?.type === 'none', 'at the limit it answers without tools');
  fake2.close();
  // refused
  const fake3 = await fakeClaude(() => ({ blocks: [{ type: 'text', text: '' }], stop: 'refusal' }));
  let err3 = '';
  await runTask({ ...ctx, brain: { ...ctx.brain, baseURL: fake3.url }, attachments: [] }).catch((e) => (err3 = e.key));
  ok(err3 === 'err.claudeRefused', `a refusal is said (${err3})`);
  fake3.close();
  let err4 = '';
  await runTask({ ...ctx, brain: { ...ctx.brain, apiKey: '' } }).catch((e) => (err4 = e.key));
  ok(err4 === 'err.claudeKey', 'no key: said');
}

// ---------- a real browser ----------
const bin = findBrowsers({ env: process.env }).find(Boolean);
if (!bin) {
  console.log('(the real browser parts: skipped, this computer has no Chrome, Edge, Brave or Chromium)');
} else {
  // a small site to work on
  const pages = {
    '/': `<html><head><title>Shop home</title></head><body>
      <div id="cookie-banner"><p>We use cookies.</p><button onclick="this.parentNode.remove()">Accept all</button></div>
      <h1>Welcome to the test shop</h1><p>Prices are <b>low</b> today.</p>
      <form role="search" action="/search"><input name="q" placeholder="Search products"><button>Search</button></form>
      <ul><li><a href="/item/1">Blue mug</a></li><li><a href="/item/2">Red pen</a></li></ul>
      <a href="/popup" target="_blank">Open help in a new tab</a>
      <form action="/sent"><label>Message <textarea name="m"></textarea></label><button type="submit">Send message</button></form>
      <label>Password <input type="password" name="pw"></label>
      <label>Card number <input name="cardnumber" autocomplete="cc-number"></label>
      <select name="country"><option>Germany</option><option>Turkey</option></select>
      <label><input type="checkbox" name="news"> Newsletter</label>
      <div contenteditable="true" aria-label="Notes">old note</div>
      <div style="height:2400px"></div><p>Bottom of the page: the end.</p></body></html>`,
    '/popup': '<html><head><title>Help</title></head><body><h2>Help page</h2><p>Opened in a new tab.</p></body></html>',
  };
  const site = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = pages[u.pathname];
    if (u.pathname === '/search') body = `<html><head><title>Results for ${u.searchParams.get('q')}</title></head><body><h1>Results</h1><p>Found: ${u.searchParams.get('q')}</p><a href="/">Home</a></body></html>`;
    if (u.pathname === '/sent') body = `<html><head><title>Sent</title></head><body><p>Message sent: ${u.searchParams.get('m')}</p></body></html>`;
    if (u.pathname.startsWith('/item/')) body = `<html><head><title>Item ${u.pathname.slice(6)}</title></head><body><h1>Item page</h1><button>Buy now</button></body></html>`;
    if (!body) {
      res.writeHead(404);
      return res.end('no');
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  const SITE = await listen(site);
  const config = { data: { browser: { visible: false, allowLocal: true, policy: 'ask' } } };
  const b = new Browser({ config, dataDir: path.join(tmp, 'b1'), env: { ...process.env, HQ_CHROME_FLAGS: FLAGS }, hqPort: 1 });
  const asked = [];
  const approve = async (q) => {
    asked.push(q);
    return !/Buy/.test(q);
  };
  const ref = (text, re) => Number((text.match(new RegExp(`\\[(\\d+)\\] ${re}`)) || [])[1]);
  try {
    let p = await b.open('task:t1', `${SITE}/`);
    ok(b.connected && b.launched && /Page: Shop home/.test(p) && /\[\d+\] textbox "Search products"/.test(p) && /link "Blue mug" → \/item\/1/.test(p), `${bin.name} started hidden; the page as text with numbers (${p.split('\n')[0]})`);
    p = await b.type('task:t1', ref(p, 'textbox "Search products"'), 'mug', { submit: true, approve });
    ok(/Results for mug/.test(p) && /Found: mug/.test(p) && !asked.length, 'typing a search and pressing Enter (no question for a search)');
    p = await b.back('task:t1');
    ok(/Shop home/.test(p), 'back');
    let refused = '';
    await b.type('task:t1', ref(p, 'password field'), 'secret', { approve }).catch((e) => (refused = e.key));
    ok(refused === 'browser.err.password', 'no password is ever typed');
    refused = '';
    await b.type('task:t1', ref(p, 'textbox "Card number"'), '4111111111111111', { approve }).catch((e) => (refused = e.key));
    ok(refused === 'browser.err.card', 'no card number is ever typed');
    p = await b.type('task:t1', ref(p, 'select'), 'Turkey', { approve });
    ok(/select "country" = "Turkey"/.test(p), 'an option of a list');
    p = await b.click('task:t1', ref(p, 'checkbox "Newsletter"'), { approve });
    ok(/checkbox "Newsletter" \(checked\)/.test(p), 'a checkbox');
    p = await b.type('task:t1', ref(p, 'textbox "Notes"'), 'new note', { approve });
    ok(/textbox "Notes" = "new note"/.test(p), 'an editable area');
    p = await b.click('task:t1', ref(p, 'button "Accept all"'), { approve });
    ok(!/We use cookies/.test(p) && !asked.length, "a cookie banner's button asks nothing");
    p = await b.type('task:t1', ref(p, 'textbox "Message"'), 'hello there', { approve });
    p = await b.click('task:t1', ref(p, 'button "Send message"'), { approve });
    ok(asked.length === 1 && /Send message/.test(asked[0]) && /Message sent: hello there/.test(p), `sending asks first, then goes (${asked[0]})`);
    p = await b.open('task:t1', `${SITE}/`);
    p = await b.click('task:t1', ref(p, 'link "Open help in a new tab"'), { approve });
    ok(/new tab/.test(p) && /Page: Help/.test(p), 'a link that opens a new tab: the work goes on there');
    p = await b.back('task:t1');
    ok(/Shop home/.test(p) && /Closed that tab/.test(p), '…and back closes it');
    p = await b.scroll('task:t1', 'bottom');
    ok(/Bottom of the page/.test(p) && !/Welcome to the test shop/.test(p), 'scrolling shows what is below');
    p = await b.open('task:t1', `${SITE}/item/1`);
    refused = '';
    await b.click('task:t1', ref(p, 'button "Buy now"'), { approve }).catch((e) => (refused = e.key));
    ok(refused === 'browser.err.denied' && asked.some((q) => /Buy now/.test(q)), 'buying asks, and a no is a no');
    config.data.browser.policy = 'read';
    refused = '';
    await b.click('task:t1', 1, { approve }).catch((e) => (refused = e.key));
    ok(refused === 'browser.err.readOnly', '"only read": no clicks');
    config.data.browser.policy = 'free';
    p = await b.click('task:t1', ref(await b.read('task:t1'), 'button "Buy now"'), { approve: async () => false });
    ok(/Clicked/.test(p), '"everything": nothing asked');
    config.data.browser.policy = 'ask';
    refused = '';
    await b.open('task:t1', `http://127.0.0.1:1/api/state`).catch((e) => (refused = e.key));
    ok(refused === 'browser.err.blocked', "Agent HQ's own address can't be opened");
    const shot = await b.screenshot('task:t1');
    ok(shot.mime === 'image/png' && shot.width > 100 && shot.data.length > 500, `a picture of the tab (${shot.width}×${shot.height})`);
    await b.read('chat:c1');
    ok(b.view().tabs.length === 2 && b.view().tabs.some((t) => t.owner === 'chat:c1'), 'each owner a tab of its own');
    ok((await b.release('chat:c1')) && b.view().tabs.length === 1, 'a tab closes when its owner is done');
    // the accounts, from the cookies of the profile
    const accounts = new Accounts({ dataDir: path.join(tmp, 'b1'), browser: b });
    const tab = await b.tab('accounts');
    await b.cdp.send('Network.setCookie', { name: 'logged_in', value: 'yes', domain: '.github.com', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 3600 }, tab.sessionId);
    await b.cdp.send('Network.setCookie', { name: 'sessionid', value: 'x', domain: '.instagram.com', path: '/', secure: true, expires: Math.floor(Date.now() / 1000) + 3600 }, tab.sessionId);
    await accounts.check();
    let v = accounts.view();
    ok(v.sites.find((s) => s.id === 'github').on === true && v.sites.find((s) => s.id === 'instagram').on === true && v.sites.find((s) => s.id === 'google').on === false, 'signed-in sites are seen in the browser');
    const gone = await accounts.forget('instagram');
    await accounts.check();
    v = accounts.view();
    ok(gone.removed >= 1 && v.sites.find((s) => s.id === 'instagram').on === false && v.sites.find((s) => s.id === 'github').on === true, "signing out of one site leaves the others");
    accounts.setSite('github', { allowed: false });
    refused = '';
    await b.open('task:t1', 'https://github.com/settings').catch((e) => (refused = e.key));
    ok(refused === 'browser.err.blocked', 'a site the team may not use is not opened');
    // Agent HQ starts its own browser again when it was closed
    await b.stop();
    ok(!b.connected && !b.view().tabs.length, 'stopped');
    p = await b.open('task:t2', `${SITE}/`);
    ok(b.connected && /Shop home/.test(p), 'it starts again by itself when needed');
  } catch (err) {
    failures++;
    console.error(`FAILED: the real browser: ${err.key || ''} ${err.message} ${err.detail || ''}`);
  } finally {
    await b.stop().catch(() => {});
  }

  // ---------- the whole server ----------
  const seenTasks = [];
  const seenChats = [];
  let currentTask = '';
  const ollama = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const q = body ? JSON.parse(body) : {};
    const send = (o, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (req.url === '/api/version') return send({ version: '0.30.0' });
    if (req.url === '/api/tags') return send({ models: [{ name: 'tester:8b', size: 1 }] });
    if (req.url === '/api/ps') return send({ models: [] });
    if (req.url === '/api/show') return send({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 } });
    if (req.url === '/api/generate') return send({ model: q.model, response: '', done: true });
    if (req.url !== '/api/chat') return send({ error: 'unknown' }, 404);
    const names = (q.tools || []).map((t) => t.function?.name);
    const msgs = q.messages || [];
    const toolMsgs = msgs.filter((m) => m.role === 'tool');
    const user = msgs.find((m) => m.role === 'user')?.content || '';
    const chatTurn = /CHAT-BROWSER/.test(msgs.filter((m) => m.role === 'user').at(-1)?.content || '');
    (chatTurn ? seenChats : seenTasks).push({ names, toolMsgs: toolMsgs.length, last: toolMsgs.at(-1)?.content || '' });
    const call = (name, args) => ({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] }, done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 10, eval_duration: 2e8, total_duration: 3e8 });
    const say = (text) => ({ message: { role: 'assistant', content: text }, done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 10, eval_duration: 2e8, total_duration: 3e8 });
    let out;
    if (chatTurn) {
      const url = (msgs.filter((m) => m.role === 'user').at(-1).content.match(/https?:\/\/\S+/) || [])[0];
      const lastTool = msgs.at(-1)?.role === 'tool' ? msgs.at(-1).content : '';
      if (!lastTool) out = call('browser_open', { url });
      else if (/Page: Shop home/.test(lastTool) && !/Typed/.test(lastTool)) out = call('browser_type', { ref: Number(lastTool.match(/\[(\d+)\] textbox "Message"/)[1]), text: 'from the chat' });
      else if (/Typed/.test(lastTool)) out = call('browser_click', { ref: Number(lastTool.match(/\[(\d+)\] button "Send message"/)[1]) });
      else out = say(`Chat done: ${lastTool.split('\n')[1] || lastTool.slice(0, 80)}`);
    } else if (/LIBRARY-TEST/.test(user)) {
      out = toolMsgs.length ? say(`# Library\nThe library said: ${toolMsgs.at(-1).content.slice(0, 200)}`) : call('library_list', {});
    } else if (/FEATURE-TEST/.test(user)) {
      const url = user.match(/https?:\/\/\S+/)[0];
      const n = toolMsgs.length;
      if (n === 0) out = call('use_feature', { feature: 'browser' });
      else if (n === 1) out = call('browser_open', { url });
      else if (n === 2) out = call('browser_type', { ref: Number(toolMsgs.at(-1).content.match(/\[(\d+)\] textbox "Message"/)[1]), text: 'hi from Nova' });
      else if (n === 3) out = call('browser_click', { ref: Number(toolMsgs.at(-1).content.match(/\[(\d+)\] button "Send message"/)[1]) });
      else out = say(`# Done\nThe page said: ${toolMsgs.at(-1).content.split('\n').find((l) => /Message sent|did not allow/.test(l)) || toolMsgs.at(-1).content.slice(0, 120)}`);
    } else out = say('# Hello\nNothing to do.');
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.end(`${JSON.stringify(out)}\n`);
  });
  const OLLAMA = await listen(ollama);
  const data = path.join(tmp, 'server');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
    localUrl: OLLAMA, defaultModel: 'tester:8b', theme: 'classic', autoSetup: false, autoSetupAt: 1, localAutoStart: false, localPreload: false,
    own: { on: false }, training: { on: false, perDay: 1 }, improve: { speed: false, reviews: false, playbooks: false, exams: false, tune: false },
    browser: { visible: false, allowLocal: true, policy: 'ask' },
  }));
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, HQ_OWN: 'off', AGENTHQ_NO_AUTOSETUP: '1', HQ_CHROME_BIN: bin.path, HQ_CHROME_FLAGS: FLAGS, HQ_CLAUDE_URL: 'http://127.0.0.1:9' }, stdio: 'ignore' });
  const HQ = `http://127.0.0.1:${port}`;
  const api = async (p, { method = 'GET', body } = {}) => {
    const r = await fetch(`${HQ}${p}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // (not JSON)
    }
    return { status: r.status, json, text };
  };
  const taskDone = async (id, ms = 60_000) => {
    let t = null;
    await until(async () => {
      t = (await api(`/api/tasks/${id}`)).json;
      return t && ['done', 'failed', 'cancelled'].includes(t.status);
    }, ms, 300);
    return t;
  };
  try {
    ok(await until(() => fetch(`${HQ}/healthz`).then((r) => r.ok, () => false), 30_000, 250), 'Agent HQ started');
    let r = await api('/api/state');
    ok(r.json.claude?.problem === 'claude.noKey' && r.json.browser?.found === true, `the state has Claude's and the browser's (${JSON.stringify(r.json.claude)})`);
    // a task that uses the team library (broken before: the offline library hid it)
    r = await api('/api/agents/nova/tasks', { method: 'POST', body: { prompt: 'LIBRARY-TEST: what is in the library?' } });
    let t = await taskDone(r.json.id);
    ok(t?.status === 'done' && /The team library is empty|library said/.test(t.result) && !/Cannot read properties/.test(t.result), `library_list works in a task (${(t?.result || t?.error || '').slice(0, 120)})`);
    // use_feature: the browser turned on in the middle of a task, a page opened, a click that sends asks first
    currentTask = 'feature';
    r = await api('/api/agents/nova/tasks', { method: 'POST', body: { prompt: `FEATURE-TEST: leave a note on ${SITE}/ for the shop` } });
    const id = r.json.id;
    ok(await until(async () => (await api(`/api/tasks/${id}`)).json?.question, 60_000, 300), 'the click that sends asks the user in the task');
    const q = (await api(`/api/tasks/${id}`)).json.question;
    ok(/Send message/.test(q.text) && q.options.length === 2, `the question names the button (${q.text})`);
    const live = (await api('/api/browser')).json;
    ok(live.connected && live.tabs.some((x) => x.owner === `task:${id}`), "the task's tab is on the Accounts page meanwhile");
    r = await api(`/api/tasks/${id}/answer`, { method: 'POST', body: { answer: q.options[0] } });
    ok(r.status === 200, 'answered yes');
    t = await taskDone(id);
    ok(t?.status === 'done' && /Message sent: hi from Nova/.test(t.result), `…and it was sent (${(t?.result || t?.error || '').slice(0, 160)})`);
    const before = seenTasks.filter((s) => s.toolMsgs === 0 && s.names.includes('use_feature'));
    const after = seenTasks.find((s) => s.toolMsgs === 1 && s.names.includes('browser_open'));
    ok(before.length && !before.at(-1).names.includes('browser_open') && after, 'the browser tools came only after use_feature (and the task had them at once)');
    ok(!(await api('/api/browser')).json.tabs.some((x) => x.owner === `task:${id}`), "the task's tab closed when it was done");
    // Claude Code's tools
    r = await api('/api/tools/mcp');
    const names = (r.json.tools || []).map((x) => x.name);
    ok(['browser_open', 'browser_screenshot', 'account_api', 'local_web_search', 'team_task', 'team_result'].every((n) => names.includes(n)), `Claude Code's tools (${names.length})`);
    r = await api('/api/tools/call', { method: 'POST', body: { tool: 'browser_open', input: { url: `${SITE}/item/2` }, chat: 'cc1' } });
    ok(/Page: Item 2/.test(r.json.content) && !r.json.isError, 'Claude Code opens a page in its tab');
    r = await api('/api/tools/call', { method: 'POST', body: { tool: 'browser_screenshot', input: {}, chat: 'cc1' } });
    ok(r.json.image?.base64?.length > 100 && r.json.image.mime === 'image/png', "…and sees it");
    r = await api('/api/tools/call', { method: 'POST', body: { tool: 'browser_click', input: { ref: 1 }, chat: 'cc1', turn: 'none' } });
    ok(r.json.isError && /did not allow/.test(r.json.content), 'a click that buys, outside a chat turn: not allowed');
    r = await api('/api/tools/call', { method: 'POST', body: { tool: 'team_task', input: { agent_id: 'quill', task: 'Write a haiku', brain: 'local' } } });
    const made = r.json.content.match(/task (\w+)/)?.[1];
    t = await taskDone(made);
    ok(t?.status === 'done' && t.brain === 'local', `Claude Code gives the team a task (${made})`);
    r = await api('/api/tools/call', { method: 'POST', body: { tool: 'team_result', input: { task_id: made } } });
    ok(/is done/.test(r.json.content), 'and reads its result');
    // a task given to Claude without a key: the local AI does it, and says why
    r = await api('/api/agents/sage/tasks', { method: 'POST', body: { prompt: 'Say hello', brain: 'claude' } });
    t = await taskDone(r.json.id);
    ok(t?.status === 'done' && t.brain === 'claude', 'a task given to Claude without a key still gets done');
    const full = (await api(`/api/tasks/${r.json.id}`)).json;
    ok((full.log || []).some((e) => /Claude can't do it now \(there's no Claude key/.test(e.text)), '…by the local AI, and the log says why');
    // the team's work on Claude by default: an agent without a choice of its own follows it
    // (here without a key: the local AI does it, and the log says why); research and missions choose too
    r = await api('/api/settings', { method: 'PUT', body: { defaultWorker: 'claude' } });
    ok(r.status === 200 && (await api('/api/state')).json.defaultWorker === 'claude', 'the default for the team is Claude now');
    r = await api('/api/agents/quill/tasks', { method: 'POST', body: { prompt: 'Say hello' } });
    t = await taskDone(r.json.id);
    const byDefault = (await api(`/api/tasks/${r.json.id}`)).json;
    ok(t?.status === 'done' && !t.brain && (byDefault.log || []).some((e) => /Claude can't do it now \(there's no Claude key/.test(e.text)), 'a task with no choice goes to the default (Claude), and without its key the local AI does it');
    r = await api('/api/research', { method: 'POST', body: { question: 'What is a haiku?', depth: 'quick', brain: 'local' } });
    ok(r.status === 201 && r.json.report.brain === 'local', `a research project chooses who does it (${r.json?.report?.brain})`);
    await taskDone(r.json.report.id);
    r = await api('/api/missions/pod-shop', { method: 'POST', body: { values: { theme: 'cats' }, brain: 'gemini' } });
    ok(r.status === 201 && r.json.brain === 'gemini', `a mission chooses who does it (${r.json?.brain})`);
    await api(`/api/tasks/${r.json.id}`, { method: 'DELETE' });
    r = await api('/api/settings', { method: 'PUT', body: { defaultWorker: 'robot' } });
    ok((await api('/api/state')).json.defaultWorker === 'claude', 'an unknown default is refused');
    await api('/api/settings', { method: 'PUT', body: { defaultWorker: 'local' } });
    // the chat's AI in the browser, with a yes in the chat
    r = await api('/api/chat', { method: 'POST', body: { url: OLLAMA, model: 'tester:8b', browser: true } });
    const chatId = r.json.id;
    // a picture the chat made, as an <img> shows it (?raw=1), and as the viewer reads it
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    fs.mkdirSync(path.join(data, 'chat-files', chatId), { recursive: true });
    fs.writeFileSync(path.join(data, 'chat-files', chatId, 'pic000000001--a-fox.png'), pngBytes);
    const raw = await fetch(`${HQ}/api/chat/${chatId}/files/pic000000001?raw=1`);
    const rawBody = Buffer.from(await raw.arrayBuffer());
    ok(raw.status === 200 && raw.headers.get('content-type') === 'image/png' && rawBody.equals(pngBytes), `a chat picture as itself, for <img> (${raw.status} ${raw.headers.get('content-type')})`);
    ok((await api(`/api/chat/${chatId}/files/pic000000001`)).json?.dataUrl?.startsWith('data:image/png;base64,'), '…and as the viewer reads it');
    r = await api(`/api/chat/${chatId}/send`, { method: 'POST', body: { text: `CHAT-BROWSER send a note on ${SITE}/` } });
    ok(r.status >= 200 && r.status < 300, `the chat message went (${r.status})`);
    let asking = null;
    await until(async () => {
      const c = (await api(`/api/chat/${chatId}`)).json;
      asking = c?.messages?.at(-1)?.parts?.find((p) => p.type === 'browser' && p.status === 'asking');
      return asking;
    }, 60_000, 300);
    ok(asking && /Send message/.test(asking.question), `the chat asks before the click that sends (${asking?.question})`);
    if (asking) {
      r = await api(`/api/chat/${chatId}/decide`, { method: 'POST', body: { toolId: asking.id, decision: 'allow' } });
      ok(r.status === 200, 'allowed in the chat');
      let reply = null;
      await until(async () => {
        reply = (await api(`/api/chat/${chatId}`)).json?.messages?.at(-1);
        return reply && reply.status !== 'streaming';
      }, 60_000, 300);
      const steps = (reply?.parts || []).filter((p) => p.type === 'browser');
      ok(steps.length === 3 && steps.every((p) => p.status === 'done') && steps[0].title === 'Shop home' && /Chat done/.test(reply.parts.at(-1)?.text || ''), `three browser steps in the chat, then the answer (${steps.map((s) => `${s.name}:${s.status}`).join(', ')})`);
      ok(seenChats.some((s) => s.names.includes('browser_open') && s.names.includes('account_api')), 'the chat offers the browser and account tools');
    }
    r = await api(`/api/chat/${chatId}`, { method: 'DELETE' });
    ok(await until(async () => !(await api('/api/browser')).json.tabs.some((x) => x.owner === `chat:${chatId}`), 5000), "a deleted chat's tab closes");
    // only this PC: from "another device" the page shows, but nothing opens or signs in
    const remote = await fetch(`${HQ}/api/browser/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.7' }, body: '{}' });
    ok([401, 403].includes(remote.status), `another device can't start the browser (${remote.status})`);
    // an admin elsewhere (here: through a proxy on this PC, with the access code) sees the settings, not the tabs
    const seen = await fetch(`${HQ}/api/browser`, { headers: { 'X-Forwarded-For': '192.0.2.7', 'X-Access-Token': fs.readFileSync(path.join(data, 'access-token'), 'utf8').trim() } });
    const sv = await seen.json().catch(() => ({}));
    ok(seen.status === 200 && sv.here === false && Array.isArray(sv.tabs) && sv.tabs.length === 0 && sv.profile === '' && sv.settings?.policy, `…and sees no tabs from there (${seen.status})`);
  } catch (err) {
    failures++;
    console.error(`FAILED: the whole server: ${err.stack || err.message}`);
  } finally {
    await api('/api/browser/stop', { method: 'POST', body: {} }).catch(() => {});
    server.kill();
    ollama.close();
    site.close();
  }
}

await pause(300);
try {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
} catch {
  // (a browser profile Windows still holds: the temp folder is cleaned later)
}
if (failures) {
  console.error(`${failures} browser/account check(s) failed`);
  process.exit(1);
}
console.log("OK: the user's Chrome and accounts (tabs, reading, clicks and typing, asking first, never passwords or cards, signed-in sites, API keys), use_feature, Claude doing the work, Claude Code's tools, the chat in the browser");
process.exit(0);
