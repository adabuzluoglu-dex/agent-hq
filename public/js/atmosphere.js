// The atmosphere around the guild hall: a deep night sky behind it (stars,
// nebula, a slow drift), the shadow the hall casts on it, a vignette that
// draws the eye in, and the AI core: the great crystal shows how the AI on
// this PC is doing, and while agents work, streams of light run from it to
// each of them.
import { W, H, items } from './world.js';
import { iso, parse } from './iso.js';
import { themed, themeVersion } from './tint.js';

// ---------- the sky behind the hall ----------

let sky = null; // { canvas, w, h } — painted once per screen size
const STARS = 260;

function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// A deep blue-violet night with soft nebula clouds and stars.
function paintSky(w, h, light) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = themed(c.getContext('2d'));
  const base = g.createLinearGradient(0, 0, 0, h);
  if (light) {
    base.addColorStop(0, '#2a2f46');
    base.addColorStop(1, '#14151f');
  } else {
    base.addColorStop(0, '#0b0d1c');
    base.addColorStop(0.55, '#07080f');
    base.addColorStop(1, '#050409');
  }
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const r = rand(7);
  // nebula: big soft coloured clouds
  const clouds = [[0.18, 0.22, '72,58,160'], [0.82, 0.18, '30,110,150'], [0.65, 0.85, '120,40,110'], [0.1, 0.8, '40,70,140']];
  for (const [cx, cy, col] of clouds) {
    const rad = Math.max(w, h) * (0.35 + r() * 0.2);
    const grad = g.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, rad);
    grad.addColorStop(0, `rgba(${col},${light ? 0.22 : 0.16})`);
    grad.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }
  // stars, a few of them bright with a little cross
  const scale = Math.sqrt((w * h) / (1600 * 900));
  for (let i = 0; i < STARS * scale; i++) {
    const x = r() * w;
    const y = r() * h;
    const b = r();
    const size = b > 0.97 ? 1.6 : b > 0.85 ? 1.1 : 0.7;
    g.fillStyle = `rgba(${200 + Math.round(r() * 55)},${210 + Math.round(r() * 45)},255,${0.25 + b * 0.55})`;
    g.fillRect(x, y, size, size);
    if (b > 0.985) {
      g.fillStyle = 'rgba(220,230,255,0.35)';
      g.fillRect(x - 3, y + size / 2 - 0.3, 6 + size, 0.6);
      g.fillRect(x + size / 2 - 0.3, y - 3, 0.6, 6 + size);
    }
  }
  return c;
}

// A few stars that twinkle, on top of the painted sky.
const twinkles = (() => {
  const r = rand(42);
  return Array.from({ length: 28 }, () => ({ x: r(), y: r(), speed: 0.6 + r() * 1.6, phase: r() * 6.3, size: 1 + r() * 1.2 }));
})();

export function drawSky(ctx, width, height, time, light = false) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (!sky || sky.w !== w || sky.h !== h || sky.light !== light || sky.v !== themeVersion()) sky = { canvas: paintSky(w, h, light), w, h, light, v: themeVersion() };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sky.canvas, 0, 0);
  for (const s of twinkles) {
    const a = 0.25 + 0.6 * Math.max(0, Math.sin(time * s.speed + s.phase));
    ctx.fillStyle = `rgba(230,238,255,${a})`;
    ctx.fillRect(s.x * w, s.y * h, s.size, s.size);
  }
}

// ---------- the hall's shadow on the sky ----------

let hallShadow = null; // a blurred dark diamond, painted once, in world pixels
let hallShadowV = -1; // (the look it was painted in)
const SHADOW_PAD = 120;
export function drawHallShadow(ctx) {
  const corners = [iso(0, 0), iso(W, 0), iso(W, H), iso(0, H)];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const x0 = Math.min(...xs) - SHADOW_PAD;
  const y0 = Math.min(...ys) - SHADOW_PAD;
  const w = Math.max(...xs) - Math.min(...xs) + SHADOW_PAD * 2;
  const h = Math.max(...ys) - Math.min(...ys) + SHADOW_PAD * 2;
  if (!hallShadow || hallShadowV !== themeVersion()) {
    hallShadowV = themeVersion();
    const c = document.createElement('canvas');
    const k = 0.5; // half resolution is plenty for a blur
    c.width = Math.ceil(w * k);
    c.height = Math.ceil(h * k);
    const g = themed(c.getContext('2d'));
    g.scale(k, k);
    g.translate(-x0, -y0 + 26); // the shadow falls a little below the hall
    g.shadowColor = 'rgba(0,0,0,0.85)';
    g.shadowBlur = 60 * k;
    g.fillStyle = 'rgba(0,0,0,0.7)';
    g.beginPath();
    corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
    hallShadow = c;
  }
  ctx.drawImage(hallShadow, x0, y0, w, h);
}

// ---------- the vignette ----------

export function drawVignette(ctx, width, height, strength = 0.55) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.max(width, height) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(2,2,8,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}

// ---------- the AI core ----------

const crystal = items.find((it) => it.kind === 'greatcrystal');
// where the core floats, in world pixels
export function corePoint(time = 0) {
  if (!crystal) return null;
  return iso(crystal.x + crystal.w / 2, crystal.y + crystal.d / 2, 52 + Math.sin(time * 1.6) * 4);
}

// The core's colour for the local AI's state.
//   working: agents use it right now · ready: it runs, idle · busy: starting or loading
//   down: not running · none: no model chosen yet
export function coreColor(ai) {
  if (ai.state === 'down') return [220, 70, 80];
  if (ai.state === 'busy') return [255, 196, 96];
  if (ai.state === 'none') return [130, 130, 150];
  return ai.working ? [140, 255, 205] : [110, 210, 255];
}

// Rings around the core: they turn faster the more agents work, and a halo
// shows while the team's model is loaded in memory.
export function drawCoreRings(ctx, ai, time) {
  const p = corePoint(time);
  if (!p) return;
  const [cr, cg, cb] = coreColor(ai);
  const [x, y] = p;
  const speed = ai.state === 'busy' ? 3 : 0.5 + Math.min(10, ai.working) * 0.35;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 3; k++) {
    ctx.save();
    ctx.translate(x, y + 6);
    ctx.scale(1, 0.38);
    ctx.rotate(time * speed * (k % 2 ? -1 : 1) + k);
    ctx.strokeStyle = `rgba(${cr},${cg},${cb},${0.35 - k * 0.08})`;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([10 + k * 6, 7 + k * 3]);
    ctx.beginPath();
    ctx.arc(0, 0, 26 + k * 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.setLineDash([]);
  if (ai.loaded && ai.state !== 'down') {
    const pulse = 0.5 + 0.5 * Math.sin(time * 2);
    const g = ctx.createRadialGradient(x, y, 4, x, y, 46);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${0.2 + 0.1 * pulse})`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 46, 0, Math.PI * 2);
    ctx.fill();
  }
  // not running: a slow red warning blink
  if (ai.state === 'down' && Math.sin(time * 3) > 0) {
    ctx.fillStyle = 'rgba(255,80,90,0.18)';
    ctx.beginPath();
    ctx.arc(x, y, 34, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Streams of light from the core to every agent at work: the local AI is
// thinking for them. Sparks run along each stream, faster as it writes.
export function drawStreams(ctx, ai, time, targets) {
  const p = corePoint(time);
  if (!p || !targets.length || ai.state === 'down' || ai.state === 'none') return;
  const [x0, y0] = p;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const t of targets) {
    const [x1, y1] = t.point;
    const [cr, cg, cb] = parse(t.color);
    // a gentle arc over the rooms
    const mx = (x0 + x1) / 2;
    const my = Math.min(y0, y1) - 60 - Math.hypot(x1 - x0, y1 - y0) * 0.12;
    // a wide soft glow, and a bright thin line inside it
    for (const [width, a0, a1] of [[7, 0.07, 0.1], [2.4, 0.38, 0.55]]) {
      const grad = ctx.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, `rgba(140,230,255,${a0})`);
      grad.addColorStop(1, `rgba(${cr},${cg},${cb},${a1})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(mx, my, x1, y1);
      ctx.stroke();
    }
    // sparks travelling to the agent
    const n = 3;
    const speed = 0.35 + Math.min(1, (t.tps || 20) / 60) * 0.5;
    for (let k = 0; k < n; k++) {
      const u = (time * speed + k / n + t.seed) % 1;
      const a = 1 - u;
      const sx = a * a * x0 + 2 * a * u * mx + u * u * x1;
      const sy = a * a * y0 + 2 * a * u * my + u * u * y1;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 8);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.3, `rgba(${cr},${cg},${cb},0.85)`);
      g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// A soft round shadow under a character (instead of a flat dark oval).
export function softShadow(ctx, x, y, rx = 13, ry = 6.5, alpha = 0.42) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, `rgba(0,0,0,${alpha})`);
  g.addColorStop(0.65, `rgba(0,0,0,${alpha * 0.55})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
