// Checks of the looks (public/js/themes.js, tint.js): 5 to 10 kinds of game,
// each drawn its own way, named in every language, and their colour rules
// doing what they say.
// Run by `npm run check`.
import fs from 'node:fs';
import { THEMES, THEME_IDS, themeById } from '../public/js/themes.js';
import { applyRule, nearest, withFont } from '../public/js/tint.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

ok(THEMES.length >= 5 && THEMES.length <= 10, `5 to 10 looks (${THEMES.length})`);
ok(new Set(THEME_IDS).size === THEME_IDS.length && THEME_IDS[0] === 'classic', 'unique ids, the classic one first');
ok(themeById('nope').id === 'classic', 'an unknown look is the classic one');
ok(THEMES.filter((t) => t.cute).length >= 1, 'at least one look with cute characters');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
for (const code of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(new URL(`../public/locales/${code}.json`, import.meta.url), 'utf8'));
  for (const t of THEMES) ok(words[`looks.${t.id}`] && words[`looks.${t.id}.hint`], `${code}: the name and line of "${t.id}"`);
}
for (const t of THEMES.slice(1)) ok(css.includes(`[data-skin="${t.id}"]`), `the interface colours of "${t.id}"`);

// every look sets the interface's shape and sizes too, not only its colours:
// the custom properties its own `:root[data-skin="id"] { ... }` blocks give
const tokensOf = (selector) => {
  const found = {};
  let at = css.indexOf(`${selector} {`);
  while (at !== -1) {
    const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) found[m[1]] = m[2].trim();
    at = css.indexOf(`${selector} {`, at + 1);
  }
  return found;
};
const SHAPE = ['--k-text', '--k-panel', '--panel-base', '--rail-base', '--rail-btn', '--rail-icon', '--rail-label', '--bar-h', '--pad', '--bw', '--blur', '--ctl-r', '--pill', '--radius', '--radius-sm', '--radius-xs', '--h2', '--h3', '--h3-case', '--h3-track', '--h3-weight', '--h3-font', '--frame-deco'];
const base = tokensOf(':root');
for (const k of SHAPE) ok(k in base, `:root gives every look's starting ${k}`);
ok(/--panel-w:\s*calc\(var\(--panel-base\) \* var\(--k-panel\)\)/.test(css), 'the panel is as wide as the screen allows times the look\'s --k-panel');
ok(/#panel, \.dialog-body, \.dialog-foot \{ zoom: var\(--k-text\); \}/.test(css), 'the panel and the windows are sized by the look\'s --k-text');
ok(!/@media[^{]*\{\s*:root\s*\{[^}]*--panel-w:\s*[1-9]/.test(css), 'a screen size sets --panel-base, never a --panel-w of its own (the look\'s scale would be lost)');
ok(/--rail-w:\s*var\(--rail-base\)/.test(css) && !/\[data-skin="[\w-]+"\]\s*\{[^}]*--(rail|panel)-w:/.test(css), 'a look sets --rail-base and --k-panel, never --rail-w or --panel-w (a phone sets those to 0)');
const shapes = new Set();
for (const t of THEMES.slice(1)) {
  const own = tokensOf(`:root[data-skin="${t.id}"]`);
  for (const k of ['--k-panel', '--rail-base', '--rail-btn', '--pad', '--radius', '--h2', '--h3']) ok(k in own, `"${t.id}" sets its own ${k}`);
  const kText = Number(own['--k-text'] ?? 1);
  const kPanel = Number(own['--k-panel']);
  const rail = parseFloat(own['--rail-base']);
  ok(kText >= 0.95 && kText <= 1.15, `"${t.id}": text scale ${kText} within 0.95..1.15`);
  ok(kPanel >= 0.9 && kPanel <= 1.1, `"${t.id}": panel scale ${kPanel} within 0.9..1.1`);
  ok(rail >= 64 && rail <= 96, `"${t.id}": rail ${rail}px within 64..96`);
  shapes.add(JSON.stringify(SHAPE.map((k) => own[k] ?? base[k])));
}
ok(shapes.size === THEMES.length - 1, 'no two looks share one shape');

const lightness = (c) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
};
const hueOf = (c) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};

// every look is a kind of game: drawn its own way, in its own world
const SKIES = ['night', 'day', 'space', 'paper', 'grid', 'city', 'retro'];
for (const t of THEMES) {
  ok(SKIES.includes(t.sky?.kind), `"${t.id}": a sky of a kind atmosphere.js paints (${t.sky?.kind})`);
  ok(!t.particles || ['sparkles', 'dust', 'bits', 'rain'].includes(t.particles), `"${t.id}": particles game.js knows`);
  ok(!t.ground || t.ground === 'island', `"${t.id}": a ground atmosphere.js paints`);
  if (t.font) ok(css.includes(`font-family: '${t.font.replace(/"/g, '')}'`), `"${t.id}": its font ${t.font} is in style.css`);
}
ok(new Set(THEMES.map((t) => JSON.stringify([t.sky?.kind, t.render, t.ground, t.particles]))).size === THEMES.length, 'no two looks drawn the same way');
ok(THEMES.some((t) => t.cute && t.ground === 'island' && t.sky.kind === 'day'), 'a cozy look: cute characters on a sunny island');
ok(THEMES.some((t) => t.render?.pixel && t.world?.palette), 'a pixel-art look with its own palette');
ok(THEMES.some((t) => t.render?.wobble && t.render?.hatch), 'a hand-drawn look');
ok(THEMES.some((t) => t.render?.wire), 'a see-through hologram look');
for (const code of ['en', 'tr']) {
  const words = JSON.parse(fs.readFileSync(new URL(`../public/locales/${code}.json`, import.meta.url), 'utf8'));
  for (const t of THEMES) ok(words[`looks.${t.id}.genre`], `${code}: the kind of game "${t.id}" is`);
  for (const old of ['pastel', 'peach', 'lavender', 'forest', 'winter', 'desert', 'ocean', 'neon']) ok(!words[`looks.${old}`], `${code}: no words left for the old look "${old}"`);
}

const cozy = themeById('cozy');
ok(applyRule(null, '#123456') === '#123456', 'no rule: the colour as it is');
ok(lightness(applyRule(cozy.world, '#3a2a1e')) > 0.5, 'cozy: dark wood becomes light');
ok(/^rgba\(118,86,112,/.test(applyRule(cozy.world, 'rgba(16,10,8,0.88)')), 'cozy: outlines become its soft ink');
ok(/,0\.5\)$/.test(applyRule(cozy.world, 'rgba(255,0,0,0.5)')), 'the alpha is kept');
ok(applyRule(cozy.world, 'transparent') === 'transparent', 'names it does not know are left alone');
const cyber = themeById('cyber').world;
const warm = hueOf(applyRule(cyber, '#d6a23a'));
const cool = hueOf(applyRule(cyber, '#3a9a5a'));
ok(warm > 300 || warm < 30, `cyber: a warm colour goes toward magenta (${Math.round(warm)})`);
ok(cool > 140 && cool < 200, `cyber: a green goes toward cyan (${Math.round(cool)})`);
// the pixel look: every colour one of its palette's
const pixel = themeById('pixel');
const inPalette = (c) => pixel.world.palette.some((p) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  return parseInt(p.slice(1, 3), 16) === r && parseInt(p.slice(3, 5), 16) === g && parseInt(p.slice(5, 7), 16) === b;
});
ok(['#6b4a2c', '#7a3030', '#3ddbd0', '#f4b740', 'rgba(16,10,8,0.88)'].every((c) => inPalette(applyRule(pixel.world, c))), 'pixel: colours snap to its palette');
ok(nearest(pixel.world.palette, 250, 250, 250)[0] >= 240, 'pixel: white stays white');
// cartoon: flat bands of light, not a smooth ramp
const toon = themeById('cartoon').world;
const bands = new Set(Array.from({ length: 40 }, (_, i) => Math.round(lightness(applyRule(toon, `rgb(${120 + i},${60 + i},${40 + i})`)) * 100)));
ok(bands.size <= 3, `cartoon: shades fall into a few flat bands (${bands.size})`);
// the hologram pulls everything to its cyan
const holo = hueOf(applyRule(themeById('hologram').world, '#a03020'));
ok(holo > 170 && holo < 205, `hologram: a red becomes cyan (${Math.round(holo)})`);
// the look's lettering in canvas fonts
ok(withFont('700 12px "Cinzel", Georgia, serif', '"Patrick Hand"') === '700 12px "Patrick Hand", "Cinzel", Georgia, serif', 'a canvas font gets the look\'s lettering first');
ok(withFont('13px system-ui', null) === '13px system-ui', 'no lettering of its own: the font as it is');
ok(withFont('600 10.5px/1.2 ui-monospace, Menlo', 'Nunito') === '600 10.5px/1.2 Nunito, ui-monospace, Menlo', 'a font with a line height keeps it');

// the server: the old looks (colour schemes) become the nearest new one, or none
const { Config } = await import('../server/config.js');
const os = await import('node:os');
const path = await import('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-looks-'));
for (const [old, want] of [['pastel', 'cozy'], ['neon', 'cyber'], ['forest', ''], ['pixel', 'pixel'], ['', '']]) {
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ theme: old }));
  let got;
  try {
    got = new Config(dir).data.theme;
  } catch (err) {
    got = `error: ${err.message}`;
  }
  ok(got === want, `an old saved look "${old}" becomes "${want}" (${got})`);
}
fs.rmSync(dir, { recursive: true, force: true });

console.log(failures ? `${failures} checks of the looks failed` : `OK: looks (${THEMES.length} kinds of game: their worlds, names, interface colours and shapes, colour rules)`);
process.exit(failures ? 1 : 0);
