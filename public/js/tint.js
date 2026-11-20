// Turns the colours the guild hall and the agents are drawn with into the
// palette of the chosen look (themes.js). Every canvas the world is drawn on
// goes through themed(ctx): a context whose fillStyle, strokeStyle,
// shadowColor and gradient colours are translated on the way in, so the
// drawing code keeps its own colours and every look still covers all of it.
//
// Two sets of rules per look: 'world' (rooms, furniture, sky, light) and
// 'chars' (the agents, softer, so each keeps its own colour).

import { themeById } from './themes.js';

let theme = themeById('classic');
let version = 0; // goes up when the look changes (caches drawn before it are stale)
const cache = new Map(); // `${mode}|${colour}` -> colour in the look

export function setTheme(id) {
  const next = themeById(id);
  if (next.id === theme.id) return false;
  theme = next;
  version += 1;
  cache.clear();
  return true;
}

export const currentTheme = () => theme;
export const themeVersion = () => version;

// ---------- colours ----------

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

function parseColor(c) {
  const s = String(c).trim();
  if (s[0] === '#') {
    const h = s.slice(1);
    if (h.length === 3 || h.length === 4) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1];
    if (h.length === 6 || h.length === 8) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    return null;
  }
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  if (s === 'white') return [255, 255, 255, 1];
  if (s === 'black') return [0, 0, 0, 1];
  return null; // 'transparent', patterns' names…: left as they are
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

// A hue moved part of the way toward another, the short way round.
function pullHue(h, to, k) {
  const d = ((to - h + 540) % 360) - 180;
  return h + d * k;
}

const tintRgb = new Map();
function rgbOf(hex) {
  if (!tintRgb.has(hex)) tintRgb.set(hex, parseColor(hex));
  return tintRgb.get(hex);
}

// One colour through a rule. Exported for the previews and the checks.
export function applyRule(rule, color) {
  const c = parseColor(color);
  if (!c || !rule) return color;
  const [r, g, b, a] = c;
  let [h, s, l] = rgbToHsl(r, g, b);
  // outlines and eyes: the look's ink
  if (rule.ink && l < 0.13) {
    const [ir, ig, ib] = rule.ink;
    return `rgba(${ir},${ig},${ib},${Math.round(a * (rule.inkA ?? 1) * 1000) / 1000})`;
  }
  // (split: two hues, each colour pulled toward the nearer one — neon's magenta and cyan)
  const toward = rule.split ? rule.split.reduce((best, x) => (Math.abs(((x - h + 540) % 360) - 180) < Math.abs(((best - h + 540) % 360) - 180) ? x : best)) : rule.hue;
  if (toward !== undefined && rule.pull) h = pullHue(h, toward, rule.pull * (0.35 + s * 0.65));
  s = clamp(s * (rule.sat ?? 1) + (rule.satAdd || 0) * (s > 0.04 ? 1 : 0));
  l = (rule.lmin ?? 0) + l * ((rule.lmax ?? 1) - (rule.lmin ?? 0));
  let [nr, ng, nb] = hslToRgb(h, s, l);
  if (rule.tint && rule.tintAmt) {
    const [tr, tg, tb] = rgbOf(rule.tint);
    const k = rule.tintAmt;
    nr += (tr - nr) * k;
    ng += (tg - ng) * k;
    nb += (tb - nb) * k;
  }
  return `rgba(${Math.round(nr)},${Math.round(ng)},${Math.round(nb)},${Math.round(a * 1000) / 1000})`;
}

// A colour as the current look (or another one, for the previews) draws it ('world' or 'chars').
export function tx(color, mode = 'world', th = theme) {
  if (typeof color !== 'string') return color;
  const rule = mode === 'chars' ? th.chars : th.world;
  if (!rule) return color;
  const key = `${th.id}|${mode}|${color}`;
  let out = cache.get(key);
  if (out === undefined) {
    out = applyRule(rule, color);
    if (cache.size > 20000) cache.clear();
    cache.set(key, out);
  }
  return out;
}

// ---------- canvases ----------

const COLOR_PROPS = new Set(['fillStyle', 'strokeStyle', 'shadowColor']);
const GRADIENTS = new Set(['createLinearGradient', 'createRadialGradient', 'createConicGradient']);

// A canvas context drawn in the current look (or always in the look `fixed`,
// for a preview). mode: 'world' | 'chars'; it can be changed while drawing
// (ctx.tintMode = 'chars').
export function themed(ctx, mode = 'world', fixed = null) {
  if (!ctx || ctx.isThemed) return ctx;
  const st = { mode };
  const look = () => fixed || theme;
  const fns = new Map();
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'isThemed') return true;
      if (prop === 'tintMode') return st.mode;
      if (prop === 'raw') return target;
      const v = target[prop];
      if (typeof v !== 'function') return v;
      let f = fns.get(prop);
      if (!f) {
        if (GRADIENTS.has(prop)) {
          f = (...args) => {
            const grad = v.apply(target, args);
            const add = grad.addColorStop.bind(grad);
            grad.addColorStop = (offset, color) => add(offset, tx(color, st.mode, look()));
            return grad;
          };
        } else f = v.bind(target);
        fns.set(prop, f);
      }
      return f;
    },
    set(target, prop, value) {
      if (prop === 'tintMode') {
        st.mode = value;
        return true;
      }
      target[prop] = COLOR_PROPS.has(prop) ? tx(value, st.mode, look()) : value;
      return true;
    },
  });
}

// Draws with a context in another mode for a moment (the agents on the world's canvas).
export function inMode(ctx, mode, fn) {
  if (!ctx?.isThemed) return fn();
  const was = ctx.tintMode;
  ctx.tintMode = mode;
  try {
    return fn();
  } finally {
    ctx.tintMode = was;
  }
}
