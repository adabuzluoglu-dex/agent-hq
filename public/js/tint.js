// Draws the guild hall in the chosen look (themes.js). Every canvas the world
// is drawn on goes through themed(ctx): a context that translates colours on
// the way in (fillStyle, strokeStyle, shadowColor, gradient stops) and, for
// the looks that need it, changes how shapes are drawn:
//   lw      outlines thicker or thinner (only the dark outline strokes)
//   wobble  hand-drawn lines: every line a little bent, every point a little off
//   hatch   pencil shading over the darker fills
//   wire    see-through fills with bright edges (hologram; the agents stay solid)
//   font    the look's own lettering
// The drawing code keeps its own colours and shapes; every look covers all of it.
//
// Modes: 'world' (rooms, furniture), 'chars' (the agents, softer, so each
// keeps its colour) and 'ui' (name plates and bubbles: left as they are, to
// stay readable). The effects can be switched off for a context (the light
// map, the sky) or for a moment (plain()).

import { themeById } from './themes.js';

let theme = themeById('classic');
let version = 0; // goes up when the look changes (caches drawn before it are stale)
const cache = new Map(); // `${id}|${mode}|${colour}` -> colour in the look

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

const rgbCache = new Map();
function rgbOf(hex) {
  if (!rgbCache.has(hex)) rgbCache.set(hex, parseColor(hex));
  return rgbCache.get(hex);
}

// The palette colour nearest to one (weighted the way eyes see differences).
const palettes = new WeakMap();
export function nearest(palette, r, g, b) {
  let list = palettes.get(palette);
  if (!list) {
    list = palette.map((p) => parseColor(p));
    palettes.set(palette, list);
  }
  let best = list[0];
  let bestD = Infinity;
  for (const p of list) {
    const dr = p[0] - r;
    const dg = p[1] - g;
    const db = p[2] - b;
    const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

// How light a colour is (0..1), or null for a colour that isn't one.
const lightCache = new Map();
export function lightOf(color) {
  if (typeof color !== 'string') return null;
  let l = lightCache.get(color);
  if (l === undefined) {
    const c = parseColor(color);
    l = c ? rgbToHsl(c[0], c[1], c[2])[2] : null;
    if (lightCache.size > 5000) lightCache.clear();
    lightCache.set(color, l);
  }
  return l;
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
  // (split: two hues, each colour pulled toward the nearer one — cyberpunk's magenta and cyan)
  const toward = rule.split ? rule.split.reduce((best, x) => (Math.abs(((x - h + 540) % 360) - 180) < Math.abs(((best - h + 540) % 360) - 180) ? x : best)) : rule.hue;
  if (rule.mono) h = rule.hue; // (one hue for everything: the hologram's cyan)
  else if (toward !== undefined && rule.pull) h = pullHue(h, toward, rule.pull * (0.35 + s * 0.65));
  s = clamp(s * (rule.sat ?? 1) + (rule.satAdd || 0) * (s > 0.04 ? 1 : 0));
  // (steps: flat bands of light and shade, as a cartoon is painted)
  if (rule.steps) l = Math.min(1, (Math.floor(l * rule.steps) + 0.5) / rule.steps);
  l = (rule.lmin ?? 0) + l * ((rule.lmax ?? 1) - (rule.lmin ?? 0));
  let [nr, ng, nb] = hslToRgb(h, s, l);
  if (rule.tint && rule.tintAmt) {
    const [tr, tg, tb] = rgbOf(rule.tint);
    const k = rule.tintAmt;
    nr += (tr - nr) * k;
    ng += (tg - ng) * k;
    nb += (tb - nb) * k;
  }
  // (palette: only the colours an old console had)
  if (rule.palette) [nr, ng, nb] = nearest(rule.palette, nr, ng, nb);
  return `rgba(${Math.round(nr)},${Math.round(ng)},${Math.round(nb)},${Math.round(a * 1000) / 1000})`;
}

// A colour as the current look (or another one, for the previews) draws it ('world' or 'chars').
export function tx(color, mode = 'world', th = theme) {
  if (typeof color !== 'string' || mode === 'ui') return color;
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

// The look's lettering in a canvas font ('700 12px Georgia, serif').
export function withFont(font, family) {
  if (!family || typeof font !== 'string') return font;
  return font.replace(/(\d+(?:\.\d+)?px(?:\s*\/\s*[\d.]+\w*)?)\s+(.+)$/, (m, size, fam) => `${size} ${family}, ${fam}`);
}

// The pixel look: every colour on a (small) canvas snapped to the look's
// palette, with a little ordered dithering where colours meet.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => Math.round((v / 16 - 0.47) * 12));
const luts = new WeakMap(); // palette -> { lut, pal }
export function quantizeCanvas(canvas, palette) {
  let q = luts.get(palette);
  if (!q) {
    nearest(palette, 0, 0, 0); // (parses the palette)
    const pal = palettes.get(palette);
    const lut = new Uint8Array(32768);
    for (let i = 0; i < 32768; i++) lut[i] = pal.indexOf(nearest(palette, ((i >> 10) & 31) * 8 + 4, ((i >> 5) & 31) * 8 + 4, (i & 31) * 8 + 4));
    q = { lut, pal };
    luts.set(palette, q);
  }
  const raw = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const img = raw.getImageData(0, 0, w, h);
  const d = img.data;
  const { lut, pal } = q;
  for (let y = 0, i = 0; y < h; y++) {
    const row = (y & 3) * 4;
    for (let x = 0; x < w; x++, i += 4) {
      const t = BAYER[row + (x & 3)];
      const r = Math.max(0, Math.min(255, d[i] + t));
      const g = Math.max(0, Math.min(255, d[i + 1] + t));
      const b = Math.max(0, Math.min(255, d[i + 2] + t));
      const p = pal[lut[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)]];
      d[i] = p[0];
      d[i + 1] = p[1];
      d[i + 2] = p[2];
    }
  }
  raw.putImageData(img, 0, 0);
}

// ---------- shapes ----------

// A small, steady offset for a point (the same point always gets the same one).
function jit(x, y, amt) {
  const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (h - Math.floor(h) - 0.5) * 2 * amt;
}

// Pencil shading: fine diagonal lines (crossed for the darkest fills).
function hatchCanvas(ink, cross) {
  const c = document.createElement('canvas');
  c.width = 6;
  c.height = 6;
  const g = c.getContext('2d');
  g.strokeStyle = ink;
  g.lineWidth = 0.8;
  g.beginPath();
  g.moveTo(-1, 7);
  g.lineTo(7, -1);
  g.moveTo(-1, 1);
  g.lineTo(1, -1);
  g.moveTo(5, 7);
  g.lineTo(7, 5);
  if (cross) {
    g.moveTo(-1, -1);
    g.lineTo(7, 7);
  }
  g.stroke();
  return c;
}

const COLOR_PROPS = new Set(['fillStyle', 'strokeStyle', 'shadowColor']);
const GRADIENTS = new Set(['createLinearGradient', 'createRadialGradient', 'createConicGradient']);

// A canvas context drawn in the current look (or always in the look `fixed`,
// for a preview). mode: 'world' | 'chars' | 'ui'; it can be changed while
// drawing (ctx.tintMode = 'chars'). opts.fx: false keeps the shapes as they
// are (only the colours change), for light maps and skies.
export function themed(ctx, mode = 'world', fixed = null, opts = {}) {
  if (!ctx || ctx.isThemed) return ctx;
  const st = { mode, fx: opts.fx !== false, fillL: null, strokeInk: false, cx: null, cy: null, sx: 0, sy: 0 };
  const look = () => fixed || theme;
  const fx = () => (st.fx && st.mode !== 'ui' ? look().render : null);
  const fns = new Map();
  const patterns = new Map();
  const pattern = (target, ink, cross) => {
    const key = `${ink}|${cross}`;
    if (!patterns.has(key)) patterns.set(key, target.createPattern(hatchCanvas(ink, cross), 'repeat'));
    return patterns.get(key);
  };
  const inkOf = () => {
    const rule = st.mode === 'chars' ? look().chars : look().world;
    const k = rule?.ink || [40, 40, 50];
    return `rgb(${k[0]},${k[1]},${k[2]})`;
  };
  // the pencil shading over a fill, as dark as the colour it covers
  const shade = (target, draw) => {
    if (st.fillL === null || st.fillL > 0.62) return;
    const alpha = clamp((0.62 - st.fillL) * 1.3, 0.12, 0.55);
    target.save();
    target.globalAlpha *= alpha;
    target.fillStyle = pattern(target, inkOf(), st.fillL < 0.3);
    draw();
    target.restore();
  };
  // a see-through fill and a bright edge in its colour
  const wire = (target, fillFn, strokeFn) => {
    target.save();
    target.globalAlpha *= 0.14;
    fillFn();
    target.restore();
    target.save();
    target.strokeStyle = target.fillStyle;
    target.lineWidth = 0.7;
    target.globalAlpha *= 0.65;
    strokeFn();
    target.restore();
  };
  const wrap = {
    fill: (target, v) => (...args) => {
      const r = fx();
      if (r?.wire && st.mode === 'world') {
        const p = args[0] instanceof Path2D ? [args[0]] : [];
        return wire(target, () => v.apply(target, args), () => target.stroke(...p));
      }
      v.apply(target, args);
      if (r?.hatch) shade(target, () => v.apply(target, args));
    },
    fillRect: (target, v) => (x, y, w, h) => {
      const r = fx();
      if (r?.wire && st.mode === 'world' && Math.abs(w) > 1.5 && Math.abs(h) > 1.5) return wire(target, () => v.call(target, x, y, w, h), () => target.strokeRect(x, y, w, h));
      v.call(target, x, y, w, h);
      if (r?.hatch && Math.abs(w) > 2 && Math.abs(h) > 2) shade(target, () => v.call(target, x, y, w, h));
    },
    stroke: (target, v) => (...args) => {
      const r = fx();
      if (r?.lw && st.strokeInk) {
        const w = target.lineWidth;
        target.lineWidth = w * r.lw;
        v.apply(target, args);
        target.lineWidth = w;
        return;
      }
      v.apply(target, args);
    },
    strokeRect: (target, v) => (x, y, w, h) => {
      const r = fx();
      if (r?.wobble) {
        // (a path of its own: strokeRect leaves the current path alone)
        const a = r.wobble;
        const p = new Path2D();
        const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        pts.forEach(([px, py], i) => (i ? p.lineTo : p.moveTo).call(p, px + jit(px, py, a), py + jit(py, px, a)));
        p.closePath();
        return wrap.stroke(target, target.stroke)(p);
      }
      if (r?.lw && st.strokeInk) {
        const lw = target.lineWidth;
        target.lineWidth = lw * r.lw;
        v.call(target, x, y, w, h);
        target.lineWidth = lw;
        return;
      }
      v.call(target, x, y, w, h);
    },
    beginPath: (target, v) => () => {
      st.cx = null;
      v.call(target);
    },
    moveTo: (target, v) => (x, y) => {
      const a = fx()?.wobble;
      st.cx = st.sx = x;
      st.cy = st.sy = y;
      if (a) v.call(target, x + jit(x, y, a), y + jit(y, x, a));
      else v.call(target, x, y);
    },
    lineTo: (target, v) => (x, y) => {
      const a = fx()?.wobble;
      const px = st.cx;
      const py = st.cy;
      st.cx = x;
      st.cy = y;
      if (!a) return v.call(target, x, y);
      const ex = x + jit(x, y, a);
      const ey = y + jit(y, x, a);
      const len = px === null ? 0 : Math.hypot(x - px, y - py);
      if (len < 4) return v.call(target, ex, ey);
      // a hand-drawn line bows a little
      const bow = jit(px + x, py + y, a) * Math.min(2.6, 0.6 + len / 26);
      const mx = (px + x) / 2 - ((y - py) / len) * bow;
      const my = (py + y) / 2 + ((x - px) / len) * bow;
      target.quadraticCurveTo(mx, my, ex, ey);
    },
    quadraticCurveTo: (target, v) => (qx, qy, x, y) => {
      const a = fx()?.wobble;
      st.cx = x;
      st.cy = y;
      if (a) v.call(target, qx + jit(qx, qy, a), qy + jit(qy, qx, a), x + jit(x, y, a), y + jit(y, x, a));
      else v.call(target, qx, qy, x, y);
    },
    bezierCurveTo: (target, v) => (ax, ay, bx, by, x, y) => {
      const a = fx()?.wobble;
      st.cx = x;
      st.cy = y;
      if (a) v.call(target, ax + jit(ax, ay, a), ay + jit(ay, ax, a), bx + jit(bx, by, a), by + jit(by, bx, a), x + jit(x, y, a), y + jit(y, x, a));
      else v.call(target, ax, ay, bx, by, x, y);
    },
    closePath: (target, v) => () => {
      st.cx = st.sx;
      st.cy = st.sy;
      v.call(target);
    },
    arc: (target, v) => (x, y, r, a0, a1, ccw) => {
      const a = fx()?.wobble;
      st.cx = x + Math.cos(a1) * r;
      st.cy = y + Math.sin(a1) * r;
      if (a && r > 2) v.call(target, x + jit(x, y, a * 0.6), y + jit(y, x, a * 0.6), Math.max(0, r + jit(r, x, a * 0.5)), a0, a1, ccw);
      else v.call(target, x, y, r, a0, a1, ccw);
    },
    ellipse: (target, v) => (...args) => {
      st.cx = null;
      v.apply(target, args);
    },
    arcTo: (target, v) => (...args) => {
      st.cx = null;
      v.apply(target, args);
    },
    rect: (target, v) => (x, y, w, h) => {
      st.cx = st.sx = x;
      st.cy = st.sy = y;
      v.call(target, x, y, w, h);
    },
  };
  const proxy = new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'isThemed') return true;
      if (prop === 'tintMode') return st.mode;
      if (prop === 'tintFx') return st.fx;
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
        } else if (wrap[prop]) f = wrap[prop](target, v);
        else f = v.bind(target);
        fns.set(prop, f);
      }
      return f;
    },
    set(target, prop, value) {
      if (prop === 'tintMode') {
        st.mode = value;
        return true;
      }
      if (prop === 'tintFx') {
        st.fx = Boolean(value);
        return true;
      }
      if (COLOR_PROPS.has(prop)) {
        if (prop === 'fillStyle') st.fillL = lightOf(value);
        else if (prop === 'strokeStyle') st.strokeInk = (lightOf(value) ?? 1) < 0.13;
        target[prop] = tx(value, st.mode, look());
      } else if (prop === 'font') target.font = withFont(value, look().font);
      else target[prop] = value;
      return true;
    },
  });
  return proxy;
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

// Draws without the look's shape effects for a moment (light, glows, the vignette).
export function plain(ctx, fn) {
  if (!ctx?.isThemed) return fn();
  const was = ctx.tintFx;
  ctx.tintFx = false;
  try {
    return fn();
  } finally {
    ctx.tintFx = was;
  }
}
