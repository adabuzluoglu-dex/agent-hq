// The looks of Agent HQ: the guild hall drawn in the style of a different
// kind of game each. Picked when Agent HQ first opens, changed later in
// Settings (or with V). Shared with the server, which only keeps the id.
//
// A look is the same hall drawn another way (tint.js turns every drawing
// call into it):
//   world, chars  colour rules for the hall and for the agents: hue/pull (or
//                 split: two hues) pull hues toward one (mono: all of them
//                 one hue), sat/satAdd scale the
//                 saturation, lmin/lmax squeeze the lightness, steps cuts it
//                 into flat bands (cartoon shading), palette snaps every
//                 colour to a fixed set (pixel art), tint mixes a colour in;
//                 very dark colours (outlines, eyes) become ink
//   render        how it's drawn: lw (outline thickness), wobble (hand-drawn
//                 lines), hatch (pencil shading), wire (see-through with
//                 glowing edges), pixel (drawn small and blown up), scan
//                 (screen lines)
//   sky, ground   what's around the hall: a night, day, space, paper, grid,
//                 city or retro sky (atmosphere.js); an island of grass under it
//   particles     sparkles, dust, bits or rain in the air
//   cute, helmet, visor   how the agents are drawn
//   dark          how dark the night gets (0: always day)
//   glow, shadow  how strongly lamps glow, how dark the hall's shadow is (1: as drawn)
//   font          the lettering in the hall (its files are in public/fonts)
// The interface's own colours are in style.css, under [data-skin="<id>"].

// The pixel look's colours: one palette for everything, like an old console.
const RETRO = [
  '#0f0e1a', '#26203f', '#45325e', '#77405f', '#b84c5c', '#e8735a', '#f5a65b', '#ffd86b', '#fff2c4',
  '#a6e36a', '#3fae6a', '#1f6f5c', '#1b3a4b', '#2f6fb0', '#5fb8e8', '#aee6f2', '#ffffff', '#c7c2d6',
  '#8a849e', '#5c5670', '#6e4630', '#a8743f', '#dcae78',
];

export const THEMES = [
  {
    id: 'classic',
    icon: '🏰',
    dark: 1,
    world: null,
    chars: null,
    render: null,
    sky: { kind: 'night' },
    swatch: ['#1b1f2e', '#7a3030', '#f4b740', '#3ddbd0'],
  },
  {
    id: 'cozy',
    icon: '🏡',
    cute: true,
    dark: 0.12,
    world: { sat: 0.55, satAdd: 0.08, lmin: 0.5, lmax: 0.96, tint: '#ffe8f0', tintAmt: 0.1, ink: [118, 86, 112], inkA: 0.62 },
    chars: { sat: 0.62, satAdd: 0.1, lmin: 0.44, lmax: 0.96, ink: [96, 64, 92], inkA: 0.8 },
    render: { lw: 0.9 },
    sky: { kind: 'day', top: '#a9dcff', bottom: '#fff0f7', sun: '#fff4b8', cloud: '#ffffff', shade: '#e8eefb' },
    ground: 'island',
    particles: 'sparkles',
    glow: 0.4,
    font: 'Nunito',
    swatch: ['#fdf1f5', '#f6b6cc', '#a9dcb0', '#9fd2f5'],
  },
  {
    id: 'pixel',
    icon: '👾',
    dark: 0.5,
    world: { sat: 1.2, satAdd: 0.05, palette: RETRO },
    chars: { sat: 1.25, satAdd: 0.05, palette: RETRO },
    render: { pixel: 3 },
    sky: { kind: 'retro' },
    font: '"Pixelify Sans"',
    swatch: ['#141028', '#b84c5c', '#ffd86b', '#5fb8e8'],
  },
  {
    id: 'space',
    icon: '🚀',
    helmet: true,
    dark: 0.7,
    world: { hue: 215, pull: 0.45, sat: 0.5, lmin: 0.1, lmax: 0.86, tint: '#9fb4d8', tintAmt: 0.1, ink: [10, 16, 30], inkA: 0.88 },
    chars: { sat: 1.05 },
    render: { scan: true },
    sky: { kind: 'space' },
    particles: 'dust',
    swatch: ['#05070f', '#3a4a66', '#ff9a4d', '#7fd3ff'],
  },
  {
    id: 'sketch',
    icon: '✏️',
    dark: 0,
    world: { sat: 0.5, lmin: 0.6, lmax: 0.98, tint: '#fbf6ea', tintAmt: 0.22, ink: [58, 62, 82], inkA: 0.9 },
    chars: { sat: 0.7, lmin: 0.5, lmax: 0.98, tint: '#fbf6ea', tintAmt: 0.12, ink: [58, 62, 82], inkA: 0.9 },
    render: { wobble: 0.7, hatch: true, lw: 1.15 },
    sky: { kind: 'paper', paper: '#f8f3e6', rule: '#a9c4e8', margin: '#e6a0a0', pencil: '#5a5e70' },
    glow: 0,
    shadow: 0.25,
    font: '"Patrick Hand"',
    swatch: ['#f8f3e6', '#3a3e52', '#7aa0d8', '#e08a8a'],
  },
  {
    id: 'cartoon',
    icon: '🎨',
    cute: true,
    dark: 0.08,
    world: { sat: 1.3, satAdd: 0.08, steps: 4, lmin: 0.2, lmax: 0.95, ink: [22, 18, 28], inkA: 1 },
    chars: { sat: 1.3, satAdd: 0.06, steps: 4, lmin: 0.12, lmax: 0.98, ink: [22, 18, 28], inkA: 1 },
    render: { lw: 2 },
    sky: { kind: 'day', top: '#47bfff', bottom: '#d9f5ff', sun: '#ffe14d', cloud: '#ffffff', shade: '#cfe6ff', line: '#16121c' },
    ground: 'island',
    glow: 0.35,
    font: 'Nunito',
    swatch: ['#ffffff', '#ff5a5f', '#ffd23f', '#3bceac'],
  },
  {
    id: 'hologram',
    icon: '💠',
    dark: 0,
    world: { hue: 188, mono: true, sat: 0.9, satAdd: 0.25, lmin: 0.32, lmax: 0.84, ink: [150, 240, 255], inkA: 0.9 },
    chars: { hue: 188, pull: 0.6, sat: 0.9, lmin: 0.42, lmax: 0.95, ink: [170, 245, 255], inkA: 0.9 },
    render: { wire: true, scan: true },
    sky: { kind: 'grid', base: '#02131a', line: '63,224,255' },
    particles: 'bits',
    glow: 0.6,
    shadow: 0,
    swatch: ['#03131a', '#0e4a5c', '#3fe0ff', '#c9f7ff'],
  },
  {
    id: 'cyber',
    icon: '🌃',
    visor: true,
    dark: 1,
    world: { split: [312, 188], pull: 0.6, sat: 1.45, satAdd: 0.14, lmin: 0.03, lmax: 0.76, tint: '#160a2c', tintAmt: 0.1, ink: [8, 4, 16], inkA: 0.9 },
    chars: { sat: 1.25, satAdd: 0.05 },
    render: { scan: true },
    sky: { kind: 'city' },
    particles: 'rain',
    swatch: ['#07040f', '#2a0f4a', '#ff4fd8', '#38f2ff'],
  },
];

export const THEME_IDS = THEMES.map((t) => t.id);

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}
