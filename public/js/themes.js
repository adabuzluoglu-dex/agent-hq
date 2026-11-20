// The looks of Agent HQ: the guild hall, the agents and the interface, in
// one style each. Picked when Agent HQ first opens, changed later in
// Settings (or with V). Shared with the server, which only keeps the id.
//
// A look is mostly numbers: how every colour of the drawn world and of the
// agents is turned into its palette (tint.js), how dark the night gets, and
// whether the agents are drawn as cute, round little characters. The
// interface's own colours are in style.css, under [data-skin="<id>"].
//
// Colour rules (world, chars): hue/pull pull every hue toward one (0..1),
// sat/satAdd scale the saturation, lmin/lmax squeeze the lightness into a
// range, tint/tintAmt mix a colour in; very dark colours (outlines, eyes)
// become ink. split: two hues instead of one, each colour pulled toward the
// nearer.

export const THEMES = [
  {
    id: 'classic',
    icon: '🏰',
    cute: false,
    dark: 1,
    world: null,
    chars: null,
    swatch: ['#1b1f2e', '#7a3030', '#f4b740', '#3ddbd0'],
  },
  {
    id: 'pastel',
    icon: '🍡',
    cute: true,
    dark: 0.32,
    world: { sat: 0.5, satAdd: 0.08, lmin: 0.52, lmax: 0.96, tint: '#ffe6f0', tintAmt: 0.12, ink: [118, 86, 112], inkA: 0.62 },
    chars: { sat: 0.62, satAdd: 0.1, lmin: 0.44, lmax: 0.96, ink: [96, 64, 92], inkA: 0.8 },
    swatch: ['#fdf1f5', '#f6b6cc', '#b9e4d4', '#c8b6ef'],
  },
  {
    id: 'peach',
    icon: '🍑',
    cute: true,
    dark: 0.28,
    world: { hue: 24, pull: 0.22, sat: 0.6, satAdd: 0.08, lmin: 0.5, lmax: 0.95, tint: '#ffe2cc', tintAmt: 0.14, ink: [124, 80, 62], inkA: 0.6 },
    chars: { sat: 0.66, satAdd: 0.1, lmin: 0.44, lmax: 0.95, ink: [104, 64, 50], inkA: 0.8 },
    swatch: ['#fff4ea', '#ffb89a', '#ffd9a0', '#a8dcc8'],
  },
  {
    id: 'lavender',
    icon: '🌙',
    cute: true,
    dark: 0.55,
    world: { hue: 268, pull: 0.35, sat: 0.55, satAdd: 0.06, lmin: 0.2, lmax: 0.88, tint: '#b8a4ff', tintAmt: 0.1, ink: [40, 24, 64], inkA: 0.75 },
    chars: { sat: 0.66, satAdd: 0.08, lmin: 0.36, lmax: 0.95, ink: [52, 30, 74], inkA: 0.85 },
    swatch: ['#1d1630', '#8f7bd6', '#e3d2ff', '#ffb7d5'],
  },
  {
    id: 'forest',
    icon: '🌲',
    cute: false,
    dark: 0.9,
    world: { hue: 105, pull: 0.28, sat: 0.85, lmin: 0.06, lmax: 0.8, tint: '#2f5a35', tintAmt: 0.08, ink: [14, 22, 12], inkA: 0.88 },
    chars: { sat: 0.95, lmin: 0, lmax: 1 },
    swatch: ['#0f1a11', '#3d6b3a', '#9fd36a', '#d9b46a'],
  },
  {
    id: 'winter',
    icon: '❄️',
    cute: false,
    dark: 0.5,
    world: { hue: 205, pull: 0.45, sat: 0.45, lmin: 0.32, lmax: 0.97, tint: '#eef7ff', tintAmt: 0.16, ink: [30, 44, 64], inkA: 0.75 },
    chars: { sat: 0.8, lmin: 0.16, lmax: 0.97, ink: [26, 36, 54], inkA: 0.85 },
    swatch: ['#eef5fb', '#a9cbe8', '#4d9fe0', '#ffffff'],
  },
  {
    id: 'desert',
    icon: '🏜️',
    cute: false,
    dark: 0.65,
    world: { hue: 32, pull: 0.42, sat: 0.8, lmin: 0.16, lmax: 0.9, tint: '#e8b878', tintAmt: 0.1, ink: [48, 26, 12], inkA: 0.85 },
    chars: { sat: 0.9, lmin: 0.04, lmax: 0.98 },
    swatch: ['#f7ecdc', '#e3b071', '#d9733b', '#5aa6a0'],
  },
  {
    id: 'ocean',
    icon: '🐚',
    cute: false,
    dark: 0.9,
    world: { hue: 192, pull: 0.5, sat: 0.85, lmin: 0.06, lmax: 0.78, tint: '#0f5566', tintAmt: 0.14, ink: [6, 22, 30], inkA: 0.88 },
    chars: { hue: 192, pull: 0.08, sat: 0.9 },
    swatch: ['#04161c', '#11586a', '#3fd6c8', '#ffb38a'],
  },
  {
    id: 'neon',
    icon: '🌃',
    cute: false,
    dark: 1,
    world: { split: [312, 188], pull: 0.6, sat: 1.45, satAdd: 0.14, lmin: 0.03, lmax: 0.76, tint: '#160a2c', tintAmt: 0.1, ink: [8, 4, 16], inkA: 0.9 },
    chars: { sat: 1.25, satAdd: 0.05 },
    swatch: ['#07040f', '#2a0f4a', '#ff4fd8', '#38f2ff'],
  },
];

export const THEME_IDS = THEMES.map((t) => t.id);

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}
