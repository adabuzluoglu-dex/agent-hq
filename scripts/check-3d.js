// Checks of the realistic 3D headquarters (public/js/world3d.js, Graphics:
// High): three.js is all here (every import of the 3D view finds its file, as
// the page's import map resolves it), every piece of furniture of the floor
// plan has a 3D model, the page has the 3D canvas, and the settings, the game
// and every language know the 3D mode.
//
// With --browser (and Playwright installed): Agent HQ is started and the 3D
// headquarters opened in a headless browser (drawn in software): it starts,
// every agent has its name tag, a click on an agent opens its panel, and the
// graphics switch to the 2.5D hall and back.
// Run by `npm run check` (without --browser).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { items } from '../public/js/world.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// ---- the import map in the page, and every import it has to resolve ----
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const mapText = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1];
ok(mapText, 'the page has an import map');
const importMap = mapText ? JSON.parse(mapText).imports : {};
ok(importMap.three === '/vendor/three/three.module.min.js' && importMap['three/addons/'] === '/vendor/three/addons/', 'the import map points "three" at the vendored copy');
ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'), 'the import map comes before the first module script');
ok(/<canvas id="world3d"[^>]*hidden/.test(html) && /<div id="world3d-labels"[^>]*hidden/.test(html), 'the page has the 3D canvas and its name-tag layer, hidden until used');

const resolve = (spec, from) => {
  if (spec.startsWith('.')) return path.resolve(path.dirname(from), spec);
  if (importMap[spec]) return path.join(PUBLIC, importMap[spec]);
  const prefix = Object.keys(importMap).find((k) => k.endsWith('/') && spec.startsWith(k));
  if (prefix) return path.join(PUBLIC, importMap[prefix] + spec.slice(prefix.length));
  return null;
};
const seen = new Set();
const walk = (file) => {
  if (seen.has(file)) return;
  seen.add(file);
  if (!fs.existsSync(file)) {
    ok(false, `${path.relative(ROOT, file)} exists`);
    return;
  }
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:^|[;\s])(?:import|export)\s*(?:[\w*{}\s,]+from\s*)?['"]([^'"]+)['"]/g)) {
    const target = resolve(m[1], file);
    ok(target, `${path.relative(ROOT, file)}: "${m[1]}" resolves with the import map`);
    if (target) walk(target);
  }
};
walk(path.join(PUBLIC, 'js', 'world3d.js'));
const vendored = [...seen].filter((f) => f.includes(`${path.sep}vendor${path.sep}`));
ok(vendored.length >= 15, `the 3D view uses the vendored three.js and its addons (${vendored.length} files)`);
ok(fs.existsSync(path.join(PUBLIC, 'vendor', 'three', 'LICENSE')), "three.js's licence is kept with it");
const vendorBytes = vendored.reduce((s, f) => s + fs.statSync(f).size, 0);
ok(vendorBytes < 1.5 * 1024 * 1024, `three.js and the addons used stay small (${(vendorBytes / 1024).toFixed(0)} KB)`);

// ---- every piece of furniture has a 3D model ----
const world3d = fs.readFileSync(path.join(PUBLIC, 'js', 'world3d.js'), 'utf8');
for (const kind of new Set(items.map((it) => it.kind))) ok(world3d.includes(`make_${kind}(it)`), `a 3D model for "${kind}"`);
ok(!/DEBUG|__dbg|debugger/.test(world3d), 'no debugging hooks left in the 3D view');

// ---- the game, the settings and the languages know the 3D mode ----
const game = fs.readFileSync(path.join(PUBLIC, 'js', 'game.js'), 'utf8');
const ui = fs.readFileSync(path.join(PUBLIC, 'js', 'ui.js'), 'utf8');
ok(/const QUALITIES = \['3d', 'high', 'low', 'off'\]/.test(game), 'the game draws 3D, High, Low and Off');
ok(/import\('\.\/world3d\.js'\)/.test(game), 'the game loads the 3D view only when it is chosen');
ok(/const GRAPHICS = \['auto', '3d', 'high', 'low', 'off'\]/.test(ui), 'the graphics setting offers 3D');
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
ok(css.includes(':root[data-view3d] #world') && css.includes('.w3-tag') && css.includes('.w3-room'), 'the 3D view has its styles');
const KEYS = ['graphics.3d', 'graphics.short.3d', 'graphics.why.no3d', 'graphics.why.slow3d', 'graphics.auto2d', 'graphics.no3d', 'graphics.controls3d', ...['hall', 'tavern', 'warroom', 'vault', 'treasury', 'library', 'forge', 'office'].map((r) => `rooms3d.${r}`)];
for (const code of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'locales', `${code}.json`), 'utf8'));
  for (const k of KEYS) ok(typeof words[k] === 'string' && words[k].trim(), `${code}: "${k}"`);
  ok(words['rooms3d.office']?.includes('{name}'), `${code}: an office's name has the agent's name`);
}

// ---- in a browser (optional) ----
async function browserCheck() {
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    console.log('(Playwright is not installed: the browser check is skipped)');
    return;
  }
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-3d-'));
  const port = 3900 + Math.floor(Math.random() * 90);
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, OLLAMA_HOST: '127.0.0.1:9', HQ_OLLAMA_SETUP_URL: 'http://127.0.0.1:9/none' }, stdio: 'ignore' });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    for (let i = 0; i < 60; i++) {
      const up = await fetch(`http://127.0.0.1:${port}/api/connect`).then((r) => r.ok, () => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => /3D headquarters could not start/.test(m.text()) && errors.push(m.text()));
    await page.goto(`http://127.0.0.1:${port}/?graphics=3d`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    const started = await page.waitForFunction(() => document.documentElement.hasAttribute('data-view3d'), null, { timeout: 90000 }).then(() => true, () => false);
    ok(started, 'the 3D headquarters starts in a browser');
    await page.waitForTimeout(2500);
    const tags = await page.evaluate(() => [...document.querySelectorAll('#world3d-labels .w3-tag')].map((t) => t.textContent));
    ok(tags.length === 10, `every agent has a name tag in 3D (${tags.length})`);
    // a click on an agent (just under its name tag) opens its panel
    const name = 'Echo';
    const at = await page.evaluate((n) => {
      const tag = [...document.querySelectorAll('#world3d-labels .w3-tag')].find((t) => t.textContent.includes(n));
      const b = tag?.getBoundingClientRect();
      return b && { x: b.left + b.width / 2, y: b.bottom + 25 };
    }, name);
    if (at) {
      await page.evaluate(({ x, y }) => {
        const c = document.querySelector('#world3d');
        const o = { clientX: x, clientY: y, bubbles: true, pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse' };
        c.dispatchEvent(new PointerEvent('pointerdown', o));
        c.dispatchEvent(new PointerEvent('pointerup', o));
      }, at);
      await page.waitForTimeout(2000);
    }
    ok(at && (await page.evaluate((n) => document.querySelector('#panel')?.textContent.includes(`Give ${n} a task`), name)), 'a click on an agent in 3D opens its panel');
    // to the 2.5D hall and back
    await page.evaluate(() => document.querySelector('#btn-settings')?.click());
    await page.waitForTimeout(1000);
    const choose = (v) => page.evaluate((v) => {
      const s = document.querySelector('[data-settings-graphics]');
      s.value = v;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
    await choose('high');
    await page.waitForTimeout(1500);
    ok(await page.evaluate(() => !document.documentElement.hasAttribute('data-view3d') && document.querySelector('#world3d').hidden), 'Medium shows the 2.5D hall (the 3D view let go)');
    await choose('3d');
    ok(await page.waitForFunction(() => document.documentElement.hasAttribute('data-view3d'), null, { timeout: 90000 }).then(() => true, () => false), 'High starts the 3D headquarters again');
    ok(!errors.length, `no errors in the page (${errors.join(' | ').slice(0, 300)})`);
  } finally {
    await browser.close();
    server.kill();
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(data, { recursive: true, force: true });
  }
}
if (process.argv.includes('--browser')) await browserCheck();

if (failures) {
  console.error(`\n${failures} check(s) of the 3D headquarters failed.`);
  process.exit(1);
}
console.log('3D headquarters checks OK');
