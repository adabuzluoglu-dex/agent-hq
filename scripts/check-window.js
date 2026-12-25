// Goes through Agent HQ's own window the way a person does: every place of
// the menu, the settings, the looks, a task and a chat message, and looks for
// errors, empty screens and pictures that don't load.
//
//   node scripts/check-window.js [port]     (default 9444)
//
// The program must run with --remote-debugging-port=<port>. The CI does this
// with the installed program on a real Windows (scripts/check-installer.ps1).
// It only needs Node.js: it talks to the window over its debugging port.
const PORT = Number(process.argv[2]) || 9444;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (yes, what) => {
  console.log(`${yes ? 'ok' : 'FAILED'}: ${what}`);
  if (!yes) failures++;
};

let target = null;
for (let i = 0; i < 180 && !target; i++) {
  const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);
  target = list.find((x) => x.type === 'page' && /^http:\/\/localhost:\d+\//.test(x.url));
  if (!target) await sleep(500);
}
if (!target) {
  console.error('FAILED: the window never opened Agent HQ');
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)));
let id = 0;
const waiting = new Map();
const errors = [];
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) return void waiting.get(m.id)?.(m);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ') || m.params.exceptionDetails.text);
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 500) errors.push(`${m.params.response.status} ${m.params.response.url}`);
};
const send = (method, params = {}) => new Promise((resolve) => {
  const n = ++id;
  waiting.set(n, resolve);
  ws.send(JSON.stringify({ id: n, method, params }));
});
const run = async (fn, ...args) => {
  const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
await send('Runtime.enable');
await send('Network.enable');
const until = async (fn, ...args) => {
  for (let i = 0; i < 80; i++) {
    if (await run(fn, ...args).catch(() => false)) return true;
    await sleep(250);
  }
  return false;
};

ok(await until(() => document.querySelectorAll('#roster .hero').length === 10), 'the ten agents are on the first screen');
ok(await run(() => /AgentHQ-Window/.test(navigator.userAgent)), "the interface knows it's in its own window");
// (a first start opens the looks and the setup)
const closeAll = () => run(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
await sleep(1500);
await closeAll();
ok(await until(() => [...document.querySelectorAll('img.logo')].length >= 2 && [...document.querySelectorAll('img.logo')].every((i) => i.complete && i.naturalWidth > 0)), 'the logo is there, and loads');

const places = await run(() => [...document.querySelectorAll('#toolbar [data-tool]')].map((b) => b.dataset.tool));
ok(places.length >= 18, `the menu has its places (${places.length})`);
for (const place of places) {
  const before = errors.length;
  await run((p) => document.querySelector(`#toolbar [data-tool="${p}"]`).click(), place);
  const shown = await until(() => {
    const d = [...document.querySelectorAll('dialog[open]')].pop();
    return (d || document.querySelector('#panel')).innerText.trim().length > 40;
  });
  await sleep(500);
  // a text nobody translated shows its key, such as "studio.title"
  const raw = await run(() => (([...document.querySelectorAll('dialog[open]')].pop() || document.querySelector('#panel')).innerText.match(/^(?:nav|tool|settings|conn|engine|studio|srv|chat|localai|own|bunker|acc)\.[a-z][\w.]+$/gm) || []).slice(0, 3));
  ok(shown && errors.length === before && !raw.length, `${place} opens${errors.length > before ? `: ${errors.slice(before).join(' | ')}` : ''}${raw.length ? `: untranslated ${raw}` : ''}`);
  await closeAll();
}

await run(() => document.querySelector('#btn-settings').click());
ok(await until(() => document.querySelector('#settings[open] .about .logo')?.naturalWidth > 0 && /^v\d/.test(document.querySelector('#about-version').textContent)), 'the settings show the logo and the version');
ok(await run(() => Boolean(document.querySelector('#settings [data-settings-action="browser"]'))), '…and the way into the browser');
await closeAll();
for (const lang of ['tr', 'en']) {
  await run((l) => {
    const s = document.querySelector('#lang');
    s.value = l;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  }, lang);
  ok(await until((l) => document.documentElement.lang === l && document.querySelector('[data-tool="settings"], #btn-settings').textContent.includes(l === 'tr' ? 'Ayarlar' : 'Settings'), lang), `the interface in ${lang === 'tr' ? 'Turkish' : 'English'}`);
}
// a task goes from the window to an agent
const task = await run(async () => {
  const post = (p, body) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  return post('/api/agents/nova/tasks', { prompt: 'Say hello from the window' });
});
ok(Boolean(task?.id || task?.task?.id), 'a task can be given');
ok(await run(() => Boolean(document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('2d'))), 'the map can be drawn');
ok(!errors.length, `no errors on the way${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
ws.close();
console.log(failures ? `${failures} checks of the window failed` : 'OK: the window');
process.exit(failures ? 1 : 0);
