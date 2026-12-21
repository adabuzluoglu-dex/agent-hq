// Shared by the config store, the wardrobe and the 3D actor. A design
// belongs to a role. Changing it never changes the role's permissions.
export const styles = {
  figure: ['woman', 'man'],
  face: ['1', '2', '3', '4', '5', '6', '7', '8'],
  cut: ['short', 'crop', 'side', 'slick', 'bob', 'bangs', 'long', 'waves', 'curly', 'afro', 'ponytail', 'bun', 'buzz', 'bald'],
  outfit: ['jacket', 'suit', 'shirt', 'knit', 'tee', 'skirt', 'work'],
  frames: ['none', 'round', 'square'],
  beard: ['clean', 'stubble', 'full'],
};
export const swatches = {
  skin: ['#ffdfc8', '#f4c7a6', '#e3b18d', '#d89c75', '#ba805b', '#a16b4b', '#80513c', '#613c31', '#472c24'],
  hair: ['#201c20', '#3b2924', '#694633', '#94452d', '#c18e55', '#ebce98', '#bab7b0', '#653958', '#334b60'],
  eyes: ['#352321', '#6a402b', '#787146', '#486759', '#4c7597', '#728595'],
  shirt: ['#263343', '#e6ded2', '#206262', '#714057', '#507196', '#a36547', '#8982ab', '#566349', '#232528'],
  pants: ['#252830', '#324866', '#4d4744', '#797976', '#cbb89c', '#ebe8de'],
  shoes: ['#20232a', '#edece5', '#714533', '#354054', '#ae6649'],
};
export const proportions = ['height', 'build', 'age', 'jaw', 'nose', 'lips', 'cheeks'];
export const maxDesigns = 12;

// What only one of the two figures can wear or have.
export const only = { skirt: 'woman', stubble: 'man', full: 'man' };
export const fits = (value, look) => !only[value] || only[value] === look.figure;

export function cleanLook(input) {
  const look = {};
  for (const [k, choices] of Object.entries(styles)) if (choices.includes(input?.[k])) look[k] = input[k];
  for (const k of Object.keys(swatches)) {
    if (typeof input?.[k] === 'string' && /^#[a-f0-9]{6}$/i.test(input[k])) look[k] = input[k].toLowerCase();
  }
  for (const k of proportions) if (Number.isFinite(input?.[k])) look[k] = Math.max(0, Math.min(100, Math.round(input[k])));
  return look;
}

export function cleanWardrobe(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, maxDesigns).filter(d => typeof d?.name === 'string' && d.name.trim())
    .map(d => ({ name: d.name.trim().slice(0, 24), look: cleanLook(d.look) }));
}

// The ten people of the headquarters until the user designs their own.
const TEAM = {
  figure: ['woman', 'man', 'woman', 'man', 'man', 'woman', 'woman', 'man', 'woman', 'man'],
  face: ['2', '5', '3', '6', '1', '4', '7', '2', '1', '8'],
  cut: ['bob', 'short', 'long', 'curly', 'crop', 'bun', 'ponytail', 'slick', 'waves', 'buzz'],
  outfit: ['suit', 'shirt', 'knit', 'jacket', 'tee', 'shirt', 'jacket', 'suit', 'skirt', 'work'],
  age: [30, 22, 18, 46, 26, 52, 20, 62, 28, 34],
};

// Designs saved before people had a figure: a beard, or the cut, tells which one was meant.
function figureOf(look, fallback) {
  if (look.figure) return look.figure;
  if (look.beard && look.beard !== 'clean') return 'man';
  if (['bob', 'long', 'bun', 'ponytail', 'waves'].includes(look.cut)) return 'woman';
  return fallback;
}

export function appearance(i, data) {
  const pick = (key, sequence) => swatches[key][sequence[i % sequence.length]];
  const own = cleanLook(data?.brain?.wardrobe?.[0]?.look);
  const team = (key) => TEAM[key][i % 10];
  const look = {
    skin: pick('skin', [1, 4, 0, 6, 2, 3, 5, 1, 2, 7]),
    hair: pick('hair', [1, 0, 4, 0, 2, 1, 0, 6, 3, 0]),
    eyes: pick('eyes', [4, 1, 3, 0, 2, 1, 0, 5, 3, 1]),
    shirt: pick('shirt', [0, 4, 1, 7, 8, 1, 2, 8, 3, 5]), pants: pick('pants', [0, 1, 1, 2, 1, 0, 3, 0, 0, 1]),
    shoes: pick('shoes', [0, 2, 1, 2, 1, 0, 0, 0, 0, 3]), cut: team('cut'), outfit: team('outfit'), face: team('face'),
    frames: [0, 7].includes(i) ? 'round' : i === 3 ? 'square' : 'none',
    beard: i === 4 ? 'stubble' : i === 7 ? 'full' : 'clean',
    height: 25 + i * 19 % 60, build: 20 + i * 13 % 50, age: team('age'), jaw: 25 + i * 23 % 50, nose: 30 + i * 17 % 40, lips: 35 + i * 29 % 40, cheeks: 30 + i * 11 % 45,
    ...own,
    figure: figureOf(own, team('figure')),
  };
  return dressed(look);
}

// A look nobody can wear (a skirt on the other figure, a beard on a woman) becomes the nearest one.
export function dressed(look) {
  const out = { ...look };
  if (!fits(out.outfit, out)) out.outfit = 'shirt';
  if (!fits(out.beard, out)) out.beard = 'clean';
  return out;
}

export function randomLook() {
  const result = {};
  const any = (list) => list[Math.floor(Math.random() * list.length)];
  for (const [key, choices] of Object.entries({ ...swatches, ...styles })) result[key] = any(choices);
  for (const k of proportions) result[k] = Math.round(25 + Math.random() * 50);
  result.age = Math.round(Math.random() * 65);
  result.height = Math.round(Math.random() * 100);
  // (everyday hair colours, and a cut that suits: still every combination now and then)
  if (Math.random() < 0.8) result.hair = any(swatches.hair.slice(0, 6));
  if (Math.random() < 0.85) result.cut = any(result.figure === 'man' ? ['short', 'crop', 'side', 'slick', 'curly', 'afro', 'buzz', 'bald'] : ['bob', 'bangs', 'long', 'waves', 'curly', 'afro', 'ponytail', 'bun', 'short', 'side']);
  return dressed(result);
}
