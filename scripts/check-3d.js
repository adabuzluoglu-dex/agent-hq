// Checks of the realistic 3D headquarters (public/js/world3d.js, Graphics:
// High): three.js is all here (every import of the 3D view finds its file, as
// the page's import map resolves it), every piece of furniture of the floor
// plan has a 3D model, the page has the 3D canvas, and the settings, the game
// and every language know the 3D mode.
//
// With --browser (and Playwright installed): Agent HQ is started and the 3D
// headquarters opened in a headless browser (drawn in software): it starts,
// every agent has its name tag, a click on an agent opens its panel, and the
// graphics picker switches it to the 2.5D hall and back, also while it's
// still loading (away and back again), off and on, to a fixed 3D detail, and
// after the browser takes its graphics card away.
// Run by `npm run check` (without --browser).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appearance, cleanWardrobe, fits, maxDesigns, randomLook, styles } from '../public/js/characters.js';
import { designPatch, startDesign } from '../public/js/character-studio.js';
import { items } from '../public/js/world.js';
import { freePort } from './free-port.js';
import { THEME_IDS } from '../public/js/themes.js';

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
ok(vendored.length >= 6, `the 3D view uses the vendored three.js and its addons (${vendored.length} files)`);
const addons = fs.readdirSync(path.join(PUBLIC, 'vendor', 'three', 'addons'), { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
const usedElsewhere = fs.readdirSync(path.join(PUBLIC, 'js')).map((f) => fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8')).join('\n');
for (const f of addons) ok(usedElsewhere.includes(`three/addons/${f.split(path.sep).join('/')}`), `the addon ${f} is used`);
ok(fs.existsSync(path.join(PUBLIC, 'vendor', 'three', 'LICENSE')), "three.js's licence is kept with it");
const vendorBytes = vendored.reduce((s, f) => s + fs.statSync(f).size, 0);
ok(vendorBytes < 1.5 * 1024 * 1024, `three.js and the addons used stay small (${(vendorBytes / 1024).toFixed(0)} KB)`);

// ---- every piece of furniture has a 3D model ----
const world3d = fs.readFileSync(path.join(PUBLIC, 'js', 'world3d.js'), 'utf8');
const rooms3d = fs.readFileSync(path.join(PUBLIC, 'js', 'world3d-rooms.js'), 'utf8');
for (const kind of new Set(items.map((it) => it.kind))) ok(rooms3d.includes(`make_${kind}(it)`), `a 3D model for "${kind}"`);
ok(!/DEBUG|__dbg|debugger/.test(world3d), 'no debugging hooks left in the 3D view');

// ---- the new headquarters: its sky, its city, its people, its lights ----
const readJs = (f) => fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8');
for (const f of ['world3d-sky.js', 'world3d-city.js', 'world3d-people.js', 'world3d-motion.js', 'world3d-kit.js', 'world3d-plan.js', 'world3d-rooms.js', 'world3d-props.js', 'world3d-light.js', 'world3d-picture.js', 'world3d-items.js', 'world3d-walk.js', 'world3d-hands.js', 'world3d-fx.js', 'sun.js']) ok(seen.has(path.join(PUBLIC, 'js', f)), `the 3D view uses ${f}`);
ok(/new Sky\(/.test(world3d) && /new City\(/.test(world3d) && /makePerson\(/.test(world3d), 'the 3D view builds its sky, its city and its people');
ok(/shadowMap\.autoUpdate = false/.test(world3d) && /shadowMap\.needsUpdate = true/.test(world3d), 'the shadows are redrawn by the level of detail, not always');
ok(/maxPolarAngle = Math\.PI \/ 2 - MIN_ELEVATION/.test(world3d), "the camera never looks lower than the neighbours' roofs allow");
ok(/updateLights\(dt, sky\)/.test(world3d) && /this\.buildDoors\(\)/.test(world3d) && /bakeFloorShade/.test(world3d), 'lights that switch room by room, sliding doors, shadows baked into the floor');
ok(/this\.mirror\.render\(/.test(world3d) && /this\.roomLight\.bake\(\)/.test(world3d) && /aimSun\(/.test(world3d), "polished floors that reflect, the lamps' light in the air of each room, the sun's soft shadows");
ok(/SkinnedMesh/.test(readJs('world3d-people.js')) && /makeFar/.test(readJs('world3d-people.js')), 'people hang on a skeleton, with a light version for when they are far');

// the pack of real surfaces and furniture: whole, and everything the rooms and the city ask for is in it
const WORLD = path.join(PUBLIC, 'models', 'world');
const props = JSON.parse(fs.readFileSync(path.join(WORLD, 'props.json'), 'utf8'));
const surfaces = JSON.parse(fs.readFileSync(path.join(WORLD, 'surfaces.json'), 'utf8'));
ok(fs.statSync(path.join(WORLD, 'props.bin')).size === props.bytes && /^[0-9a-f]{10}$/.test(props.v), "the furniture's numbers are whole, and stamped");
for (const [name, parts] of Object.entries(props.props)) {
  ok(parts.length && parts.every((p) => p.lod.length === 2 && p.lod.every(([at, count]) => count > 0 && count % 3 === 0 && at + count * 2 <= props.bytes) && p.pos + p.n * 6 <= props.bytes && p.uv + p.n * 4 <= props.bytes && props.mats[p.mat]), `"${name}": near and far shapes inside the pack`);
}
for (const [key, m] of Object.entries(props.mats)) for (const k of ['c', 'n', 'r']) if (m[k]) ok(fs.existsSync(path.join(WORLD, `p-${key}-${k}.webp`)), `the picture p-${key}-${k}`);
for (const [name, s] of Object.entries(surfaces)) ok(s.metres > 0 && s.mean.length === 3 && ['c', 'n', 'r'].every((k) => fs.existsSync(path.join(WORLD, `s-${name}-${k}.webp`))), `the surface "${name}" with its colour, relief and polish`);
const cityJs = readJs('world3d-city.js');
const asked = [...`${rooms3d}\n${cityJs}`.matchAll(/(?:\bS|surface|floor|metresOf)\('([a-z-]+)'/g)].map((m) => m[1]);
ok(asked.length > 40 && asked.every((n) => surfaces[n]), `every surface the 3D view asks for is there (${asked.filter((n) => !surfaces[n]).join() || asked.length})`);
const things = [...rooms3d.matchAll(/this\.put\('([a-z-]+)'|this\.potted\([^']*'([a-z-]+)'/g)].map((m) => m[1] || m[2]);
ok(things.length > 40 && things.every((n) => props.props[n]), `every real thing the rooms put is there (${things.filter((n) => !props.props[n]).join() || things.length})`);
const unusedProps = Object.keys(props.props).filter((n) => !new RegExp(`'${n}'`).test(rooms3d));
ok(!unusedProps.length, `nothing in the pack is unused (${unusedProps.join() || 'all used'})`);
const unusedSurfaces = Object.keys(surfaces).filter((n) => !asked.includes(n) && !cityJs.includes(`s-${n}-`));
ok(!unusedSurfaces.length, `no surface is unused (${unusedSurfaces.join() || 'all used'})`);
ok(/CC0/.test(fs.readFileSync(path.join(WORLD, 'LICENSE.md'), 'utf8')), 'the licence of the surfaces and furniture is kept with them');
ok(fs.readdirSync(WORLD).reduce((n, f) => n + fs.statSync(path.join(WORLD, f)).size, 0) < 13 * 1024 * 1024, 'the surfaces and furniture stay under 13 MB');

// the people pack: every body, outfit, shoe and haircut the studio offers is in it, with its pictures
const PEOPLE = path.join(PUBLIC, 'models', 'people');
const pack = JSON.parse(fs.readFileSync(path.join(PEOPLE, 'people.json'), 'utf8'));
ok(fs.statSync(path.join(PEOPLE, 'people.bin')).size === pack.bytes, "the people's numbers are whole");
ok(pack.bones.length === 54 && pack.parents.every((p, i) => p < i), 'a skeleton of 54 joints, parents first');
ok(/CC0/.test(fs.readFileSync(path.join(PEOPLE, 'LICENSE.md'), 'utf8')), 'the licence of the people is kept with them');
const madeHere = ['curly', 'afro', 'buzz', 'bald'];
const sizes = (n) => pack.parts[n] && pack.parts[n].lod.every(([at, count]) => at + count * 2 <= pack.bytes && count % 3 === 0);
for (const [figure, g] of [['woman', 'f'], ['man', 'm']]) {
  ok(['skin', 'eyes', 'cornea', 'lashes'].every((n) => sizes(`${g}/${n}`)), `${figure}: skin, eyes and lashes`);
  for (const o of styles.outfit.filter((v) => fits(v, { figure }))) ok(sizes(`${g}/${o}`) && sizes(`${g}/${pack.shoes[g][o]}`) && pack.parts[`${g}/skin`].hide.outfits.includes(o), `${figure}: "${o}", its shoes, and the skin it covers`);
  for (const c of styles.cut) ok(madeHere.includes(c) || sizes(`${g}/hair-${c}`), `${figure}: the "${c}" cut`);
  for (const f of ['round', 'square']) ok(sizes(`${g}/${f}`), `${figure}: "${f}" glasses`);
}
ok(sizes('m/beard') && !pack.parts['f/beard'], 'a full beard');
for (const { tex } of Object.values(pack.parts)) if (tex && !['round', 'square'].includes(tex)) ok(fs.existsSync(path.join(PEOPLE, `${tex}.webp`)) || fs.existsSync(path.join(PEOPLE, `${tex}-c.webp`)), `the picture of "${tex}"`);
ok(fs.readdirSync(PEOPLE).reduce((s, f) => s + fs.statSync(path.join(PEOPLE, f)).size, 0) < 16 * 1024 * 1024, 'the people stay under 16 MB');
for (let i = 0; i < 10; i++) for (const k of Object.keys(styles)) ok(styles[k].includes(appearance(i)[k]) && fits(appearance(i)[k], appearance(i)), `person ${i}: a ${k} that exists and suits`);
for (let i = 0; i < 40; i++) {
  const l = randomLook();
  if (!fits(l.outfit, l) || !fits(l.beard, l)) ok(false, `a random look can be worn (${JSON.stringify(l)})`);
}
ok(appearance(1, { brain: { wardrobe: [{ look: { cut: 'long' } }] } }).figure === 'woman' && appearance(0, { brain: { wardrobe: [{ look: { beard: 'full' } }] } }).figure === 'man', 'a design saved before people had a figure keeps what it showed');
ok(/InstancedMesh/.test(readJs('world3d-city.js')) && /flat varying float vHqSeed/.test(readJs('world3d-city.js')), "the city's buildings and cars are instances; the windows' random is flat (no speckles)");
ok(!/DEBUG|__dbg|debugger/.test(['world3d-sky.js', 'world3d-city.js', 'world3d-people.js', 'world3d-motion.js', 'world3d-kit.js', 'world3d-rooms.js', 'world3d-props.js', 'world3d-light.js', 'world3d-picture.js', 'world3d-items.js', 'world3d-walk.js', 'world3d-hands.js', 'world3d-fx.js', 'world-card.js', 'world-things.js'].map(readJs).join('\n')), 'no debugging hooks left in the 3D modules');

// far away at night: the light version of a person is lit by the rooms' lamps too, also in
// new clothes (its material isn't on the mesh while the person is near, so it's easy to miss)
{
  registerHooks({
    resolve: (spec, ctx, next) => {
      const file = !spec.startsWith('.') && resolve(spec);
      return next(file ? pathToFileURL(file).href : spec, ctx);
    },
  });
  // (the real people from the pack on the disk; their pictures don't matter here)
  const { fetch } = globalThis;
  globalThis.fetch = async (url) => new Response(fs.readFileSync(path.join(PUBLIC, url.split('?')[0])));
  globalThis.Image = class {
    set src(_) {
      queueMicrotask(() => this.onload());
    }
  };
  const THREE = await import('three');
  const { World3D } = await import('../public/js/world3d.js');
  const { RoomLight } = await import('../public/js/world3d-light.js');
  const { makePerson, prepareLook } = await import('../public/js/world3d-people.js');
  const design = { figure: 'woman', cut: 'bob' };
  const data = { brain: { wardrobe: [{ look: design }] } };
  await prepareLook(appearance(0, data));
  const view = Object.assign(Object.create(World3D.prototype), { roomLight: new RoomLight(), scene: new THREE.Scene(), renderer: { shadowMap: {} } });
  const litFar = (person) => {
    person.detail(2);
    return person.far.material === person.farMat && person.farMat.userData.roomLit === true;
  };
  const person = makePerson(0, data);
  view.lightPerson(person);
  ok(litFar(person), "a person seen from far is lit by the rooms' lamps");
  const p = { person, root: person.root, motion: {}, hit: new THREE.Object3D(), label: new THREE.Object3D() };
  view.redress(p, { index: 0, data }, design);
  ok(p.person !== person && litFar(p.person), 'and still is after a change of clothes');
  globalThis.fetch = fetch;
  delete globalThis.Image;
}

// the sun where it really is: Istanbul's sunrise and sunset in December and June (in UTC)
const sun = await import('../public/js/sun.js');
const ist = sun.placeOf('Europe/Istanbul', -180);
ok(ist.known && Math.abs(ist.lat - 41) < 0.1 && Math.abs(ist.lon - 29) < 0.2, "a time zone's place: its city");
const utcMin = (d) => d.getUTCHours() * 60 + d.getUTCMinutes();
const dec = sun.sunTimes(new Date('2026-12-21T09:00:00Z'), ist.lat, ist.lon);
ok(dec.rise && dec.set && Math.abs(utcMin(dec.rise) - (5 * 60 + 28)) <= 12 && Math.abs(utcMin(dec.set) - (14 * 60 + 40)) <= 12, `Istanbul, 21 December: sunrise about 08:28, sunset about 17:40 (${dec.rise?.toISOString()} ${dec.set?.toISOString()})`);
const jun = sun.sunTimes(new Date('2026-06-21T09:00:00Z'), ist.lat, ist.lon);
ok(jun.rise && jun.set && Math.abs(utcMin(jun.rise) - (2 * 60 + 33)) <= 12 && Math.abs(utcMin(jun.set) - (17 * 60 + 40)) <= 12, `Istanbul, 21 June: sunrise about 05:33, sunset about 20:40 (${jun.rise?.toISOString()} ${jun.set?.toISOString()})`);
const noon = sun.sunAt(new Date('2026-12-21T10:02:00Z'), ist.lat, ist.lon);
const dir = sun.sunDirection(noon.elevation, noon.azimuth);
ok(Math.abs(noon.elevation - 25.6) < 1 && dir.z > 0.8, `at noon in December the sun is low in the south (+z, the camera's side) (${noon.elevation.toFixed(1)}°)`);
const syd = sun.placeOf('Australia/Sydney', -660);
const sydDec = sun.sunTimes(new Date('2026-12-21T02:00:00Z'), syd.lat, syd.lon);
ok(syd.lat < 0 && (!sydDec.rise || !sydDec.set || (sydDec.set - sydDec.rise) / 36e5 > 13.5 || (sydDec.set < sydDec.rise)), 'the southern summer has long days');
const guess = sun.placeOf('America/Argentina/Cordoba', 180);
ok(guess.lat < 0 && Math.abs(guess.lon + 45) < 1 && !guess.known, 'an unknown zone: its part of the world, the longitude its offset implies');

// the city plan: neighbours stay under the line of sight, the lights are never green both ways
const plan = await import('../public/js/world3d-plan.js');
const { W: FW, H: FH } = await import('../public/js/world.js');
for (const e of [12, 25, 50, 100, 140]) {
  const rect = { x0: FW + e, x1: FW + e + 12, z0: 2, z1: 14 };
  ok(plan.maxHeight(rect) <= Math.max(5.5, Math.tan(plan.MIN_ELEVATION) * e), `a building ${e} m from the floor stays under the line of sight (${plan.maxHeight(rect).toFixed(1)} m)`);
}
ok(plan.maxHeight({ x0: FW + 200, x1: FW + 220, z0: 0, z1: 20 }) === Infinity, 'far away, towers may be any height');
const lot = plan.inset(plan.blockOuter(0, 0), plan.WALK);
ok(lot.x0 < -5 && lot.x1 > FW + 5 && lot.z0 < -5 && lot.z1 > FH + 5, "the HQ's floor stands inside its own block, with a garden all round");
ok(plan.litShare(20) > plan.litShare(3) * 3 && Math.abs(plan.litShare(0) - plan.litShare(24)) < 1e-9, 'more windows lit in the evening than at 3 a.m.');
let bothGreen = false;
for (let t = 0; t < 80; t += 0.25) if (plan.signalAt('ew', t) === 'green' && plan.signalAt('ns', t) === 'green') bothGreen = true;
ok(!bothGreen && plan.signalAt('ew', 5) === 'green' && plan.signalAt('ns', 25) === 'green', 'the traffic lights: each way in turn, never green both ways');

// ---- people walk like people: round the furniture where it really stands ----
const nav = await import('../public/js/world3d-nav.js');
const { spots, deskSpots, bedSpots, roomOf, W: PW, H: PH } = await import('../public/js/world.js');
nav.prepare();
for (const it of plan.EXTRAS) {
  ok(it.x >= 0 && it.y >= 0 && it.x + it.w <= PW && it.y + it.d <= PH, `the ${it.kind} stands on the floor`);
  ok(!items.some((o) => o.block && o.kind !== 'stool' && it.x < o.x + o.w && o.x < it.x + it.w && it.y < o.y + o.d && o.y < it.y + it.d), `the ${it.kind} stands in nothing else`);
  ok(rooms3d.includes(`extra_${it.kind}(it)`), `a 3D model for the ${it.kind}`);
}
let through = 0;
let missing = 0;
let ways = 0;
const some = [...deskSpots, ...bedSpots, ...spots.filter((_, i) => i % 3 === 0)];
for (const a of some) {
  for (const b of some) {
    if (a === b) continue;
    ways += 1;
    const way = nav.walkPath(a.x, a.y, b.x, b.y);
    if (!way) {
      missing += 1;
      continue;
    }
    // (the first and the last stretch leave and reach a seat, inside the furniture's reach)
    let [x, y] = [way[0].x, way[0].y];
    for (const q of way.slice(1, -1)) {
      const n = Math.ceil(Math.hypot(q.x - x, q.y - y) / 0.1);
      for (let k = 1; k <= n; k++) if (nav.room(x + ((q.x - x) * k) / n, y + ((q.y - y) * k) / n) < 0.08) through += 1;
      if (nav.walled(x, y, q.x, q.y) && Math.hypot(q.x - x, q.y - y) < 0.3) through += 1;
      [x, y] = [q.x, q.y];
    }
    const end = way[way.length - 1];
    if (end.x !== b.x || end.y !== b.y) missing += 1;
  }
}
ok(!missing && ways > 900, `a way from everywhere to everywhere in the 3D headquarters (${missing} of ${ways} missing)`);
ok(!through, `nobody walks through furniture or glass (${through})`);
ok(nav.slide(3, 7, 0.5, 0)[0] > 3.4 && !nav.free(3.0, 2.5) && nav.slide(3.08, 3.6, 0, -0.9)[1] > 2.95, 'one who walks about goes on where it is free, and stops at a desk');
ok(/walkPath\(r\.x, r\.y, spot\.x, spot\.y\)/.test(fs.readFileSync(path.join(PUBLIC, 'js', 'game.js'), 'utf8')), 'the agents walk those ways in 3D');

// ---- everything can be used: what each thing is, its card in both languages, and what the agents do ----
const T = await import('../public/js/world-things.js');
const uiJs = fs.readFileSync(path.join(PUBLIC, 'js', 'ui.js'), 'utf8');
const pieces = [...items, ...plan.EXTRAS, ...['painting', 'ringlamp', 'pendant'].map((kind) => ({ kind }))];
const kinds = new Set(pieces.map((it) => T.keyOf(it.kind, it)));
for (const it of pieces) ok(T.THINGS[T.keyOf(it.kind, it)] || T.PLAIN.includes(it.kind), `the ${it.kind} is something one can use (or plainly not)`);
ok(Object.keys(T.THINGS).every((k) => kinds.has(k)), `every thing described is there (${Object.keys(T.THINGS).filter((k) => !kinds.has(k)).join() || kinds.size - 1})`);
const tagged = new Set(spots.map((s) => s.tag));
for (const [key, thing] of Object.entries(T.THINGS)) {
  ok(thing.icon && thing.acts.length, `the ${key} has a sign and something to do`);
  for (const act of thing.acts) {
    const [what, arg] = act.split(':');
    const known = what === 'open' ? T.PLACES[arg] : what === 'go' || what === 'gather' ? tagged.has(arg) : what === 'do' ? T.EFFECTS.includes(arg) : what === 'switch' ? ['light', 'fire'].includes(arg) : what === 'agent' ? ['tasks', 'journal', 'skills', 'files'].includes(arg) : ['ask', 'team', 'look'].includes(what);
    ok(known, `${key}: "${act}" leads somewhere`);
  }
}
for (const [place, { tab }] of Object.entries(T.PLACES)) ok(tab ? uiJs.includes(`['${tab}', `) : place === 'settings' || new RegExp(`\\n  ${place}: |\\n  ${place},`).test(uiJs), `the interface can open "${place}"`);

// the cards themselves, drawn with the real words (a page isn't needed for that)
const { WorldCard } = await import('../public/js/world-card.js');
const { AGENTS } = await import('../server/agents.js');
const team = AGENTS.map((a) => ({ ...a, live: { status: 'idle' }, brain: {}, stats: { done: 0 } }));
Object.assign(globalThis, { matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, document: globalThis.document || {}, innerWidth: 1200, innerHeight: 800 });
const drawn = { addEventListener() {}, classList: { toggle() {}, contains: () => true }, style: {}, setAttribute() {}, querySelector: () => null, innerHTML: '', hidden: true };
for (const lang of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'locales', `${lang}.json`), 'utf8'));
  const missing = [];
  const t = (key, vars = {}) => {
    if (words[key] === undefined) missing.push(key);
    return String(words[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
  };
  const card = new WorldCard({
    el: drawn, t, esc: (s) => String(s), agents: () => team, features: () => new Proxy({}, { get: () => true }), portrait: () => 'p.webp', small: () => false, play() {}, asking: () => [], unread: () => 0, statusOf: () => '…',
    game: { view3d: { hold() {}, isOn: () => true, walker: null }, isFree: () => true, followId: null, freeSpots: () => [1], residents: new Map() },
  });
  for (const it of pieces) {
    const key = T.keyOf(it.kind, it);
    if (!key) continue;
    const office = it.data?.office ?? (it.x === undefined ? undefined : roomOf(Math.floor(it.x + it.w / 2), Math.floor(it.y + it.d / 2))?.office);
    card.on = null;
    card.show({ thing: { key, item: it, room: office === undefined ? 'hall' : `office${office}`, office } });
    const html = drawn.innerHTML;
    ok(html.includes('wc-head') && (html.includes('data-wc="') && html.split('data-wc=').length > 2) && !/\bw3\.|\{\w+\}|undefined/.test(html), `${lang}: the card of the ${key} is whole`);
  }
  for (const person of team) {
    card.on = null;
    card.show({ person: { r: { id: person.id, data: person } } });
    ok(drawn.innerHTML.includes(person.name) && drawn.innerHTML.includes('wc-task') && !/\bw3\.|\{\w+\}|undefined/.test(drawn.innerHTML), `${lang}: ${person.name}'s card is whole`);
  }
  for (const key of T.ASKING.filter((k) => k !== 'desk')) ok(words[`w3.put.${key}`]?.includes('{text}') && words[`w3.ask.${key}`]?.includes('{name}'), `${lang}: the ${key} asks for its own kind of task`);
  ok(!missing.length, `${lang}: no word of the cards is missing (${[...new Set(missing)].join() || 'none'})`);
}

// the agents do as asked: go there, sit down, stay a while; work comes first
const { Game } = await import('../public/js/game.js');
const world = Object.assign(Object.create(Game.prototype), { residents: new Map(), reserved: new Map(), time: 0, clock: { hour: 12, minute: 0, at: 0 }, chatLines: [], quality: '3d', view3d: { celebrate() {} }, renderer: { setLook() {} }, floaters: [], lostWaiting: true });
world.setAgents(team);
const live = (seconds) => {
  for (let k = 0; k < seconds * 20; k++) {
    world.time += 0.05;
    for (const r of world.residents.values()) world.updateResident(r, 0.05);
  }
};
for (const r of world.residents.values()) r.dwellUntil = 1e9;
const [couch] = world.freeSpots('couch');
ok(world.send('nova', couch, 40), 'someone who is free can be sent to the sofa');
live(45);
const nova = world.residents.get('nova');
ok(nova.spot === couch && nova.pose === 'sit' && Math.hypot(nova.x - couch.x, nova.y - couch.y) < 0.01, 'they walk there and sit down');
ok(!world.freeSpots('couch').includes(couch) && !world.send('atlas', couch), 'a taken seat is taken');
world.residents.get('byte').status = 'writing';
ok(!world.isFree('byte') && !world.send('byte', world.freeSpots('couch')[0]), 'someone at work is left alone');
const came = world.gather('war', 5, 60);
ok(came.length === 5 && !came.includes('byte') && new Set(came.map((id) => world.residents.get(id).spot)).size === 5, 'a meeting: five of the free ones, each to a seat of their own');
live(50);
ok(came.every((id) => world.residents.get(id).pose === 'sit' && world.residents.get(id).spot.room === 'warroom'), 'they all sit at the table');
const standing = [...world.residents.keys()].find((id) => !came.includes(id) && world.isFree(id) && id !== 'nova');
ok(world.send(standing, { x: 8.5, y: 13.4, turn: 1.2 }, 300), 'someone can be sent to any free place of the floor');
live(45);
ok(Math.hypot(world.residents.get(standing).x - 8.5, world.residents.get(standing).y - 13.4) < 0.01 && world.residents.get(standing).spot.turn === 1.2, 'they stand where they were sent, facing as asked');
world.setStatus(came[0], 'thinking');
live(60);
ok(world.residents.get(came[0]).spot === world.residents.get(came[0]).desk, 'a task calls them away from the table, to their desk');
world.say('nova', 'On it!');
ok(nova.speech.text === 'On it!' && nova.speech.until > world.time, 'they can say a line');

// ---- the game, the settings and the languages know the 3D mode ----
const game = fs.readFileSync(path.join(PUBLIC, 'js', 'game.js'), 'utf8');
const ui = fs.readFileSync(path.join(PUBLIC, 'js', 'ui.js'), 'utf8');
ok(/const QUALITIES = \['3d', 'high', 'low', 'off'\]/.test(game), 'the game draws 3D, High, Low and Off');
ok(/import\('\.\/world3d\.js'\)/.test(game), 'the game loads the 3D view only when it is chosen');
ok(/const GRAPHICS = \['auto', '3d', 'high', 'low', 'off'\]/.test(ui), 'the graphics setting offers 3D');
ok(/const DETAIL3D = \['auto', '2', '1', '0'\]/.test(ui) && /export const DETAILS = \['auto', 2, 1, 0\]/.test(world3d), 'the 3D detail: Auto, Full, Balanced, Fast');
// switching: built a step at a time out of sight, let go when another is chosen, a fresh canvas each time, back after a lost graphics card
ok(/async build\(/.test(world3d) && /compileAsync/.test(world3d), 'the 3D view builds a step at a time and compiles its shaders before it shows');
ok(/webglcontextlost/.test(world3d) && /lost3d\(\)/.test(game), 'a lost graphics card brings the 2.5D hall, then the 3D view again');
ok(/this\.building3d\.cancelled = true/.test(game) && /cloneNode\(false\)/.test(game), 'a 3D view being built stops when another setting is chosen; its canvas is replaced');
ok(/game\.loading3d/.test(ui.match(/setInterval\(\(\) => \{\s*if \(graphics\.choice !== 'auto'[\s\S]*?\}, 2500\);/)?.[0] || ''), "Auto doesn't judge the 3D view while it loads");
ok(/this\.picture\?\.setSize\(w, h, ratio\)/.test(world3d), "the effects follow the 3D view's sharpness");
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
ok(css.includes(':root[data-view3d] #world') && css.includes('.w3-tag') && css.includes('.w3-room'), 'the 3D view has its styles');
ok(css.includes(':root[data-loading3d] #world3d') && css.includes('#world3d-loading') && /id="world3d-loading"[^>]*hidden/.test(html), 'a note on the map while the 3D view loads; the 3D view unseen until it is whole');
ok(css.includes('.gfx-card') && css.includes('.gfx-seg'), 'the graphics picker has its styles');
const KEYS = [
  'graphics.short.3d', 'graphics.why.no3d', 'graphics.why.slow3d', 'graphics.why.lost3d', 'graphics.auto2d', 'graphics.no3d', 'graphics.lost3d', 'graphics.controls3d', 'graphics.loading3d', 'graphics.recommended', 'graphics.inUse', 'graphics.loadingBadge', 'graphics.unavailable', 'graphics.autoIs', 'graphics.drawing', 'graphics.fps', 'graphics.slowHere', 'graphics.device.software', 'graphics.device.unknown',
  ...['auto', '3d', 'high', 'low', 'off'].flatMap((g) => [`graphics.name.${g}`, `graphics.desc.${g}`]),
  ...['webgl2', 'lost', 'error'].map((w) => `graphics.no3dWhy.${w}`),
  ...['title', 'hint', 'autoNow', 'auto', '2', '1', '0'].map((d) => `graphics.detail.${d}`),
  ...['hall', 'tavern', 'warroom', 'vault', 'treasury', 'library', 'forge', 'office'].map((r) => `rooms3d.${r}`),
];
for (const code of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'locales', `${code}.json`), 'utf8'));
  for (const k of KEYS) ok(typeof words[k] === 'string' && words[k].trim(), `${code}: "${k}"`);
  ok(words['rooms3d.office']?.includes('{name}'), `${code}: an office's name has the agent's name`);
  ok(words['graphics.loading3d']?.includes('{pct}') && words['graphics.loadingBadge']?.includes('{pct}'), `${code}: the 3D view's loading says how far it is`);
}

// the studio's choices have their words
for (const code of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'locales', `${code}.json`), 'utf8'));
  for (const [k, list] of Object.entries(styles)) for (const v of [k, ...(k === 'face' ? [] : list)]) ok(words[`wardrobe.${v}`], `${code}: "wardrobe.${v}"`);
}

const sample = { name: 'Sage', brain: { wardrobe: [] } };
const draft = startDesign(sample, 5, true);
draft.name = 'New';
draft.look.cut = 'bun';
const patch = designPatch(draft);
ok(patch.wardrobe.length === 2 && patch.wardrobe[1].name === sample.name, 'new characters retain the original');
ok(appearance(5, { brain: patch }).cut === 'bun', 'the office and preview share the assigned look');
const edited = startDesign({ name: patch.name, brain: patch }, 5, false);
edited.look.cut = 'short';
ok(designPatch(edited).wardrobe.length === 2 && patch.wardrobe[0].look.cut === 'bun', 'edits stay in the draft until saved');
const safe = cleanWardrobe(Array(25).fill({ name: ' x ', look: { skin: 'oops', cut: 'constructor', build: 400, worker: 'local' } }));
ok(safe.length === maxDesigns && JSON.stringify(safe[0]) === '{"name":"x","look":{"build":100}}', 'bounded character data and allowed fields only');
walk(path.join(PUBLIC, 'js', 'studio-preview.js'));

// ---- the rail's places as 3D things ----
walk(path.join(PUBLIC, 'js', 'rail3d.js'));
walk(path.join(PUBLIC, 'js', 'looks3d.js'));
{
  const worlds = [...readJs('looks3d.js').matchAll(/^  (\w+): \{ \/\//gm)].map((m) => m[1]).sort().join();
  ok(worlds === [...THEME_IDS].sort().join(), `every look has its small world for the chooser in 3D (${worlds})`);
}
{
  const rail = html.match(/<nav id="toolbar"[\s\S]*?<\/nav>/)[0];
  const places = [...rail.matchAll(/data-tool="(\w+)"/g)].map((m) => m[1]).sort().join();
  const things = [...readJs('rail3d.js').matchAll(/^  (\w+)\(add, M\) \{/gm)].map((m) => m[1]).sort().join();
  ok(places && places === things, `every place on the rail has its 3D thing, and no thing is left over (${places} | ${things})`);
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
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ own: { on: false }, localUrl: 'http://127.0.0.1:9', autoSetup: false }));
  const port = await freePort();
  // (no first-start setup: on a developer's PC, where CI isn't set, it would install Ollama or pull a model)
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), '--no-open'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, AGENTHQ_NO_AUTOSETUP: '1', OLLAMA_HOST: '127.0.0.1:9', HQ_OLLAMA_SETUP_URL: 'http://127.0.0.1:9/none' }, stdio: 'ignore' });
  const wardrobe = process.argv.includes('--wardrobe');
  const browser = await chromium.launch({
    channel: process.env.HQ_BROWSER_CHANNEL || undefined,
    args: [...(wardrobe ? ['--disable-accelerated-2d-canvas'] : []), '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    for (let i = 0; i < 60; i++) {
      const up = await fetch(`http://127.0.0.1:${port}/api/connect`).then((r) => r.ok, () => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error(e); });
    page.on('console', (m) => {
      if (/3D headquarters (could not start|lost the graphics card)/.test(m.text())) {
        errors.push(m.text());
        console.error(m.text());
      }
    });
    if (wardrobe) await page.addInitScript(() => localStorage.setItem('hq-detail3d','1'));
    await page.goto(`http://127.0.0.1:${port}/?graphics=3d`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#looks[open], #setup[open]', { state:'attached', timeout: 90000 });
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    if (wardrobe) console.log('Checking 3D startup');
    const started = await page.waitForFunction(() => document.documentElement.hasAttribute('data-view3d'), null, { timeout: 150000 }).then(() => true, () => false);
    ok(started, 'the 3D headquarters starts in a browser');
    await page.waitForTimeout(2500);
    const tags = await page.evaluate(() => [...document.querySelectorAll('#world3d-labels .w3-tag')].map((t) => t.textContent));
    ok(tags.length === 10, `every agent has a name tag in 3D (${tags.length})`);
    if (wardrobe) {
      const shot = async name => {
        console.log('Checking ' + name);
        if (process.env.HQ_SHOTS) await page.screenshot({path: path.join(process.env.HQ_SHOTS, name + '.png')});
      };
      const click = selector => page.locator(selector).click({timeout:30000});
      await shot('team');
      await click('[data-create-person]');
      await page.fill('[data-name]', 'Lina');
      await page.selectOption('[data-role]', '2');
      ok(await page.inputValue('[data-name]') === 'Lina', 'role selection retains the new design');
      await page.selectOption('[data-role]', '0');
      ok(await page.locator('[data-distance]').isVisible(), 'the live preview is available');
      await click('[data-section="hair"]');
      await click('[data-choice="cut"][value="bob"]');
      await click('[data-choice="hair"][value="#694633"]');
      await click('[data-section="face"]');
      await click('[data-choice="frames"][value="round"]');
      await click('[data-section="hair"]');
      await click('[data-choice="beard"][value="clean"]');
      await click('[data-section="face"]');
      await page.locator('#panel').evaluate(el => { el.scrollTop = 0; });
      await shot('editor');
      await click('.wardrobe [type=submit]');
      await page.locator('.agent-head h2').filter({hasText:'Lina'}).waitFor();
      await click('[data-desk]');
      await page.waitForTimeout(1000);
      await shot('desk');
      await click('[data-edit-person]');
      ok(await page.locator('[data-saved] option').count() === 3, 'two designs and a create option');
      await click('[data-section="body"]');
      await shot('body');
      await page.setViewportSize({width:400,height:820});
      await shot('phone');
      const widths = await page.evaluate(() => [document.documentElement, document.querySelector('#panel'), document.querySelector('.wardrobe')].map(el => [el.scrollWidth, el.clientWidth]));
      ok(widths.every(([w, available]) => w <= available + 1), '400px without overflow: ' + JSON.stringify(widths));
      await page.goto(`http://127.0.0.1:${port}/?graphics=low`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#looks[open], #setup[open]', { state:'attached' });
      await page.waitForSelector('#roster .hero');
      await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
      await click('[data-edit-person]');
      ok(await page.inputValue('[data-name]') === 'Lina', 'character persisted after reload');
      await click('[data-section="hair"]');
      ok(await page.locator('[data-choice="cut"][aria-pressed=true]').getAttribute('value') === 'bob', 'hair persisted after reload');
      await page.selectOption('[data-saved]','1');
      await click('.wardrobe [type=submit]');
      await page.locator('.agent-head h2').filter({hasText:'Nova'}).waitFor();
      ok(!errors.length, 'wardrobe and desk view: '+errors.join(' | '));
      return;
    }
    const rail = await page.waitForFunction(() => {
      const drawn = [...document.querySelectorAll('#toolbar .ni3d')].filter((c) => c.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v));
      return drawn.length && drawn.length === document.querySelectorAll('#toolbar [data-tool]').length;
    }, null, { timeout: 60000 }).then(() => true, () => false);
    ok(rail, 'in 3D, every place on the rail is a drawn 3D thing');
    // the chooser of looks: small worlds in 3D
    const cards = (in3d) => page.waitForFunction((in3d) => {
      const all = [...document.querySelectorAll('#looks [data-preview]')];
      return all.length === 8 && document.querySelector('#looks').hasAttribute('data-in3d') === in3d && all.every((c) => c.width > 60 && new Set(c.getContext('2d').getImageData(0, 0, c.width, c.height).data).size > 12);
    }, in3d, { timeout: 90000 }).then(() => true, () => false);
    const pressV = () => page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true })));
    await pressV();
    ok(await cards(true), 'in 3D, every look on the chooser is a small 3D world');
    await page.evaluate(() => document.querySelector('#looks').close());
    // a click on an agent (just under its name tag) opens its panel
    const name = 'Echo';
    // (people move, and a click beside them is one on their office's floor: tried a
    // little higher and lower, until the card is theirs)
    const at = await page.evaluate((n) => {
      const c = document.querySelector('#world3d');
      for (const dy of [25, 18, 32, 12, 40, 48]) {
        for (const dx of [0, -8, 8]) {
          const b = [...document.querySelectorAll('#world3d-labels .w3-tag')].find((t) => t.textContent.includes(n))?.getBoundingClientRect();
          if (!b) return false;
          for (const type of ['pointerdown', 'pointerup']) c.dispatchEvent(new PointerEvent(type, { clientX: b.left + b.width / 2 + dx, clientY: b.bottom + dy, bubbles: true, pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse' }));
          const card = document.querySelector('#world-card');
          if (!card.hidden && card.querySelector('.wc-title b')?.textContent === n) return true;
        }
      }
      return false;
    }, name);
    await page.waitForTimeout(2000);
    ok(at && (await page.evaluate((n) => document.querySelector('#panel')?.textContent.includes(`Give ${n} a task`), name)), 'a click on an agent in 3D opens its panel');
    // and a card beside them, in the world: a task given there is on their page
    const card = await page.evaluate((n) => {
      const c = document.querySelector('#world-card');
      const form = c.querySelector('.wc-task');
      const about = !c.hidden && c.querySelector('.wc-title b')?.textContent === n;
      if (!form) return { about };
      form.prompt.value = 'Say hello from the card';
      form.querySelector('[type=submit]').click();
      return { about, acts: [...c.querySelectorAll('.wc-acts [data-wc]')].map((b) => b.dataset.wc).join() };
    }, name);
    ok(card.about && /where.*coffee.*wardrobe.*page/.test(card.acts || ''), `the card of the person clicked, with what can be asked of them (${JSON.stringify(card)})`);
    ok(await page.waitForFunction(() => document.querySelector('#world-card').hidden && document.querySelector('#panel').textContent.includes('Say hello from the card'), null, { timeout: 30000 }).then(() => true, () => false), 'a task given on the card is among their tasks');
    // the first thing with a use one meets, clicking across the view
    const thing = await page.evaluate(() => {
      const c = document.querySelector('#world3d');
      const el = document.querySelector('#world-card');
      for (let y = 210; y < 700; y += 22) {
        for (let x = 130; x < 840; x += 26) {
          for (const type of ['pointerdown', 'pointerup']) c.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse' }));
          if (!el.hidden && el.querySelector('.wc-icon')) return { name: el.querySelector('.wc-title b').textContent, acts: el.querySelectorAll('[data-wc]').length };
        }
      }
      return null;
    });
    ok(thing?.name && thing.acts > 1, `a click on a thing opens its card (${JSON.stringify(thing)})`);
    await page.waitForTimeout(2500); // (a few frames, slow ones without a graphics card)
    ok(await page.evaluate(() => !document.querySelector('#world3d-labels .w3-hint')?.getClientRects().length), "with a thing's card open, its name label isn't under the card as well");
    await page.keyboard.press('Escape');
    ok(await page.evaluate(() => document.querySelector('#world-card').hidden), 'Esc closes the card');
    // down into the building, and back up
    await page.evaluate(() => document.querySelector('#mapdock [data-tool="walk"]').click());
    const inside = await page.evaluate(() => ({ on: document.documentElement.hasAttribute('data-walk'), hud: !document.querySelector('#walk-hud').hidden, panel: getComputedStyle(document.querySelector('#panel-wrap')).pointerEvents, way: document.querySelector('[data-walk-out]').textContent }));
    ok(inside.on && inside.hud && inside.panel === 'none' && inside.way, `walking about: only the building on the screen, and the way back (${JSON.stringify(inside)})`);
    await page.waitForTimeout(3000);
    await page.evaluate(() => document.querySelector('[data-walk-out]').click());
    ok(await page.evaluate(() => !document.documentElement.hasAttribute('data-walk') && document.querySelector('#walk-hud').hidden), 'and back to the view from above');
    // the picker: a card for each choice, which suits this device, which draws now
    await page.evaluate(() => document.querySelector('#btn-settings')?.click());
    await page.waitForTimeout(1000);
    const picker = await page.evaluate(() => ({
      cards: [...document.querySelectorAll('.gfx-card input[data-settings-graphics]')].map((i) => i.value).join(','),
      checked: document.querySelector('[data-settings-graphics]:checked')?.value,
      inUse: [...document.querySelectorAll('.gfx-card')].find((c) => c.querySelector('.gfx-badge.now'))?.querySelector('input').value,
      rec: [...document.querySelectorAll('.gfx-card')].find((c) => c.querySelector('.gfx-badge.rec'))?.querySelector('input').value,
      detail: document.querySelectorAll('[data-settings-detail3d]').length,
      device: document.querySelector('.gfx-device')?.textContent.trim(),
    }));
    ok(picker.cards === 'auto,3d,high,low,off' && picker.checked === '3d' && picker.inUse === '3d', `the picker shows the five choices, High chosen and in use (${JSON.stringify(picker)})`);
    ok(picker.rec === 'low' && /graphics card/i.test(picker.device), 'the picker recommends Low on a device without a graphics card, and says so');
    ok(picker.detail === 4, 'High has the 3D detail: Auto, Full, Balanced, Fast');
    const choose = (v) => page.evaluate((v) => {
      const s = document.querySelector(`[data-settings-graphics][value="${v}"]`);
      s.checked = true;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
    const view3d = () => page.evaluate(() => document.documentElement.hasAttribute('data-view3d'));
    const wait3d = () => page.waitForFunction(() => document.documentElement.hasAttribute('data-view3d'), null, { timeout: 120000 }).then(() => true, () => false);
    await choose('high');
    await page.waitForTimeout(1500);
    ok(await page.evaluate(() => !document.querySelector('.ni3d') && document.querySelector('#toolbar .glyph').getClientRects().length > 0), 'the rail has its line icons again without 3D');
    ok(await page.evaluate(() => !document.documentElement.hasAttribute('data-view3d') && document.querySelector('#world3d').hidden && document.documentElement.dataset.graphics === 'high'), 'Medium shows the 2.5D hall (the 3D view let go)');
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    await pressV();
    ok(await cards(false), 'without 3D, the looks are drawn as before');
    await page.evaluate(() => document.querySelector('#looks').close());
    await page.evaluate(() => document.querySelector('#btn-settings')?.click());
    await page.waitForTimeout(800);
    // High again: a note on the map while it loads, the 2.5D hall meanwhile; away and back while it loads
    await choose('3d');
    await page.waitForTimeout(300);
    const during = await page.evaluate(() => ({ note: !document.querySelector('#world3d-loading').hidden, badge: document.querySelector('.gfx-badge.load')?.textContent || '', shown: document.documentElement.hasAttribute('data-view3d') }));
    ok(during.note && /\d+%/.test(during.badge) && !during.shown, `while the 3D view loads: a note on the map, the per cent on its card, the 2.5D hall meanwhile (${JSON.stringify(during)})`);
    await choose('high');
    await page.waitForTimeout(150);
    await choose('3d');
    ok(await wait3d(), 'High, Medium and High again while it loads: the 3D headquarters shows');
    ok(await page.evaluate(() => document.querySelectorAll('#world3d').length === 1 && document.querySelector('#world3d-loading').hidden && !document.documentElement.hasAttribute('data-loading3d')), 'one 3D canvas, the loading note gone');
    // a fixed detail, kept on this device
    await page.evaluate(() => {
      const d = document.querySelector('[data-settings-detail3d][value="1"]');
      d.checked = true;
      d.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(800);
    ok(await page.evaluate(() => localStorage.getItem('hq-detail3d') === '1' && document.querySelector('[data-settings-detail3d]:checked')?.value === '1'), 'the 3D detail is kept on this device');
    // off and on
    await choose('off');
    await page.waitForTimeout(800);
    ok(await page.evaluate(() => document.documentElement.dataset.graphics === 'off' && !document.documentElement.hasAttribute('data-view3d')), 'Off: no map at all');
    await choose('3d');
    ok(await wait3d(), 'Off, then High: the 3D headquarters again');
    // the browser takes the graphics card away: the 2.5D hall for a moment, then the 3D view again
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.querySelector('#world3d').getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext());
    await page.waitForTimeout(300);
    ok(!(await view3d()), 'a lost graphics card: the 2.5D hall meanwhile');
    ok(await wait3d(), 'then the 3D headquarters again');
    await page.evaluate(() => {
      const d = document.querySelector('[data-settings-detail3d][value="auto"]');
      if (d) {
        d.checked = true;
        d.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    errors.splice(0, errors.length, ...errors.filter((e) => !/lost the graphics card/.test(e)));
    ok(!errors.length, `no errors in the page (${errors.join(' | ').slice(0, 300)})`);
  } finally {
    await browser.close();
    server.kill();
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(data, { recursive: true, force: true });
  }
}
if (process.argv.includes('--browser') || process.argv.includes('--wardrobe')) await browserCheck();

if (failures) {
  console.error(`\n${failures} check(s) of the 3D headquarters failed.`);
  process.exit(1);
}
console.log('3D headquarters checks OK');
