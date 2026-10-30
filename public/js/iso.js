// Isometric projection and small drawing helpers shared by the renderer,
// the room art, the furniture and the characters.

export const TW = 64; // tile width in world pixels
export const TH = 32;

export function iso(x, y, z = 0) {
  return [(x - y) * (TW / 2), (x + y) * (TH / 2) - z];
}

export function screenToGrid(wx, wy) {
  return [(wx / (TW / 2) + wy / (TH / 2)) / 2, (wy / (TH / 2) - wx / (TW / 2)) / 2];
}

// A circle of radius r tiles on the floor is this ellipse on screen.
export const RX = (r) => r * 45.25;
export const RY = (r) => r * 22.63;

// ---------- colour ----------

export function parse(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function shade(hex, amount) {
  const [r, g, b] = parse(hex);
  const f = (c) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
export function mix(a, b, t) {
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const h = (v) => Math.round(v).toString(16).padStart(2, '0');
  return `#${h(r1 + (r2 - r1) * t)}${h(g1 + (g2 - g1) * t)}${h(b1 + (b2 - b1) * t)}`;
}
export function rgba(hex, a) {
  const [r, g, b] = parse(hex);
  return `rgba(${r},${g},${b},${a})`;
}

// ---------- seeded randomness (the same map looks the same every time) ----------

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash(...nums) {
  let h = 2166136261;
  for (const n of nums) h = Math.imul(h ^ Math.round(n * 1000), 16777619);
  return h >>> 0;
}

// ---------- shapes ----------

export const INK = 'rgba(16,10,8,0.88)';

export function poly(ctx, pts, fill, stroke, lw = 1) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

// The three visible faces of an axis-aligned box: top, left (the face at
// y+d, toward the bottom left) and right (the face at x+w, bottom right).
// Corners run bottom-start, bottom-end, top-end, top-start.
export function faces(x, y, z, w, d, h) {
  return {
    top: [iso(x, y, z + h), iso(x + w, y, z + h), iso(x + w, y + d, z + h), iso(x, y + d, z + h)],
    left: [iso(x, y + d, z), iso(x + w, y + d, z), iso(x + w, y + d, z + h), iso(x, y + d, z + h)],
    right: [iso(x + w, y + d, z), iso(x + w, y, z), iso(x + w, y, z + h), iso(x + w, y + d, z + h)],
  };
}

// A point on a face: u along its width (0..1), v up its height (0..1).
export function facePoint(face, u, v) {
  const [a, b, , d] = face;
  return [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v];
}
export function faceQuad(face, u0, u1, v0, v1) {
  return [facePoint(face, u0, v0), facePoint(face, u1, v0), facePoint(face, u1, v1), facePoint(face, u0, v1)];
}

// A solid box with shaded faces and an ink outline (the game-art look).
export function block(ctx, x, y, z, w, d, h, color, opts = {}) {
  const f = faces(x, y, z, w, d, h);
  poly(ctx, f.left, opts.left || shade(color, -0.12));
  poly(ctx, f.right, opts.right || shade(color, -0.32));
  poly(ctx, f.top, opts.top || shade(color, 0.12));
  if (opts.outline !== false) {
    const out = [iso(x, y, z + h), iso(x + w, y, z + h), iso(x + w, y, z), iso(x + w, y + d, z), iso(x, y + d, z), iso(x, y + d, z + h)];
    poly(ctx, out, null, opts.ink || INK, opts.lw || 1);
    // a soft highlight on the near top edges
    ctx.strokeStyle = 'rgba(255,240,210,0.18)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(...iso(x, y + d, z + h));
    ctx.lineTo(...iso(x + w, y + d, z + h));
    ctx.lineTo(...iso(x + w, y, z + h));
    ctx.stroke();
  }
  return f;
}

// An upright cylinder standing at (cx, cy) on the grid.
export function cylinder(ctx, cx, cy, z, r, h, color, opts = {}) {
  const [sx, sy] = iso(cx, cy, z);
  const rx = RX(r);
  const ry = RY(r);
  const g = ctx.createLinearGradient(sx - rx, 0, sx + rx, 0);
  g.addColorStop(0, shade(color, -0.05));
  g.addColorStop(0.35, shade(color, 0.15));
  g.addColorStop(1, shade(color, -0.42));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(sx - rx, sy - h);
  ctx.lineTo(sx - rx, sy);
  ctx.ellipse(sx, sy, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(sx + rx, sy - h);
  ctx.closePath();
  ctx.fill();
  if (opts.outline !== false) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = opts.top || shade(color, 0.2);
  ctx.beginPath();
  ctx.ellipse(sx, sy - h, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  if (opts.outline !== false) ctx.stroke();
  return { sx, sy, rx, ry, top: sy - h };
}

// A teardrop flame; `t` animates it. Called every frame for live fire.
export function flame(ctx, x, y, size, t, seed = 0) {
  const f = 1 + 0.14 * Math.sin(t * 17 + seed) + 0.09 * Math.sin(t * 31 + seed * 2.3);
  const sway = Math.sin(t * 6.3 + seed) * size * 0.14;
  const layers = [['rgba(255,90,20,0.92)', 1], ['rgba(255,170,40,0.95)', 0.72], ['rgba(255,240,170,0.98)', 0.42]];
  for (const [color, k] of layers) {
    const h = size * 1.9 * f * k;
    const w = size * 0.62 * k;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + sway * k, y - h);
    ctx.quadraticCurveTo(x + w * 1.25, y - h * 0.32, x, y);
    ctx.quadraticCurveTo(x - w * 1.25, y - h * 0.32, x + sway * k, y - h);
    ctx.fill();
  }
}

export function glow(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${color[0]},${color[1]},${color[2]},${alpha})`);
  g.addColorStop(1, `rgba(${color[0]},${color[1]},${color[2]},0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
