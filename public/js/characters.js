// Shared by the config store, the wardrobe and the 3D actor. A design
// belongs to a role. Changing it never changes the role's permissions.
export const styles = {
  cut: ['short', 'bob', 'long', 'curly', 'buzz', 'bun', 'ponytail', 'side', 'waves', 'afro', 'bald'],
  outfit: ['jacket', 'knit', 'tee', 'shirt'],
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
export const proportions = ['height', 'build', 'jaw'];
export const maxDesigns = 12;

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

export function appearance(i, data) {
  const pick = (key, sequence) => swatches[key][sequence[i % sequence.length]];
  return {
    skin: pick('skin', [2, 4, 1, 6, 0, 3, 5, 2, 3, 7]),
    hair: pick('hair', [1, 0, 3, 0, 4, 2, 0, 6, 1, 0]),
    eyes: pick('eyes', [4, 1, 3, 0, 2, 1, 0, 5, 3, 1]),
    shirt: swatches.shirt[i % 9], pants: pick('pants', [3, 0, 4, 1, 2, 0, 5, 0, 1, 4]),
    shoes: swatches.shoes[i % 4], cut: styles.cut[i % 10], outfit: styles.outfit[i % 4],
    frames: [0, 7].includes(i) ? 'round' : i === 3 ? 'square' : 'none',
    beard: i === 4 ? 'stubble' : i === 7 ? 'full' : 'clean',
    height: 25 + i * 19 % 60, build: 20 + i * 13 % 65, jaw: 20 + i * 23 % 65,
    ...cleanLook(data?.brain?.wardrobe?.[0]?.look),
  };
}

export function randomLook() {
  const result = {};
  for (const [key, choices] of Object.entries({ ...swatches, ...styles })) result[key] = choices[Math.floor(Math.random() * choices.length)];
  for (const k of proportions) result[k] = Math.round(Math.random() * 100);
  return result;
}
