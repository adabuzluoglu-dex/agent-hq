// Checks of the looks (public/js/themes.js, tint.js): 5 to 10 of them, each
// named in every language, and their colour rules doing what they say.
// Run by `npm run check`.
import fs from 'node:fs';
import { THEMES, THEME_IDS, themeById } from '../public/js/themes.js';
import { applyRule } from '../public/js/tint.js';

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

const lightness = (c) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
};
const pastel = themeById('pastel');
ok(applyRule(null, '#123456') === '#123456', 'no rule: the colour as it is');
ok(lightness(applyRule(pastel.world, '#3a2a1e')) > 0.5, 'pastel: dark wood becomes light');
ok(/^rgba\(118,86,112,/.test(applyRule(pastel.world, 'rgba(16,10,8,0.88)')), 'pastel: outlines become its soft ink');
ok(/,0\.5\)$/.test(applyRule(pastel.world, 'rgba(255,0,0,0.5)')), 'the alpha is kept');
ok(applyRule(pastel.world, 'transparent') === 'transparent', 'names it does not know are left alone');
const neon = themeById('neon').world;
const hueOf = (c) => {
  const [r, g, b] = c.match(/[\d.]+/g).map(Number);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
const warm = hueOf(applyRule(neon, '#d6a23a'));
const cool = hueOf(applyRule(neon, '#3a9a5a'));
ok(warm > 300 || warm < 30, `neon: a warm colour goes toward magenta (${Math.round(warm)})`);
ok(cool > 140 && cool < 200, `neon: a green goes toward cyan (${Math.round(cool)})`);

console.log(failures ? `${failures} checks of the looks failed` : `OK: looks (${THEMES.length}, their names, interface colours and colour rules)`);
process.exit(failures ? 1 : 0);
