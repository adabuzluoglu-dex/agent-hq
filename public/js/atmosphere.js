// The atmosphere around the guild hall: the sky behind it (each look has its
// own), the shadow the hall casts on it or the island it floats on, a
// vignette that draws the eye in, and the AI core: the great crystal shows how the AI on
// this PC is doing, and while agents work, streams of light run from it to
// each of them.
import { W, H, items } from './world.js';
import { iso, parse } from './iso.js';
import { currentTheme, plain, themed, themeVersion } from './tint.js';

// ---------- the sky behind the hall ----------
//
// Each look has its own (themes.js sky.kind): a night with nebulae, a sunny
// day with clouds, space with a ringed planet, a notebook page, a hologram
// grid, a neon city skyline, a retro sunset. Painted once per screen size
// and look; a few things move on top every frame.

let sky = null; // { canvas, w, h, light, v, extra } — painted once per screen size and look
const STARS = 260;

function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

function radial(g, x, y, r0, r1, stops) {
  const grad = g.createRadialGradient(x, y, r0, x, y, r1);
  for (const [o, c] of stops) grad.addColorStop(o, c);
  return grad;
}

function vertical(g, h, stops, y0 = 0) {
  const grad = g.createLinearGradient(0, y0, 0, h);
  for (const [o, c] of stops) grad.addColorStop(o, c);
  return grad;
}

function stars(g, w, h, r, n, { maxY = 1, tint = null, cross = true } = {}) {
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = r() * h * maxY;
    const b = r();
    const size = b > 0.97 ? 1.6 : b > 0.85 ? 1.1 : 0.7;
    g.fillStyle = tint ? `rgba(${tint},${0.25 + b * 0.55})` : `rgba(${200 + Math.round(r() * 55)},${210 + Math.round(r() * 45)},255,${0.25 + b * 0.55})`;
    g.fillRect(x, y, size, size);
    if (cross && b > 0.985) {
      g.fillStyle = 'rgba(220,230,255,0.35)';
      g.fillRect(x - 3, y + size / 2 - 0.3, 6 + size, 0.6);
      g.fillRect(x + size / 2 - 0.3, y - 3, 0.6, 6 + size);
    }
  }
}

// A deep blue-violet night with soft nebula clouds and stars (the classic look).
function paintNight(g, w, h, light, r) {
  g.fillStyle = light ? vertical(g, h, [[0, '#2a2f46'], [1, '#14151f']]) : vertical(g, h, [[0, '#0b0d1c'], [0.55, '#07080f'], [1, '#050409']]);
  g.fillRect(0, 0, w, h);
  const clouds = [[0.18, 0.22, '72,58,160'], [0.82, 0.18, '30,110,150'], [0.65, 0.85, '120,40,110'], [0.1, 0.8, '40,70,140']];
  for (const [cx, cy, col] of clouds) {
    const rad = Math.max(w, h) * (0.35 + r() * 0.2);
    g.fillStyle = radial(g, cx * w, cy * h, 0, rad, [[0, `rgba(${col},${light ? 0.22 : 0.16})`], [1, `rgba(${col},0)`]]);
    g.fillRect(0, 0, w, h);
  }
  stars(g, w, h, r, STARS * Math.sqrt((w * h) / (1600 * 900)));
}

// A sunny sky with a soft sun and far green hills (cozy, cartoon).
function paintDay(g, w, h, sk) {
  g.fillStyle = vertical(g, h, [[0, sk.top], [1, sk.bottom]]);
  g.fillRect(0, 0, w, h);
  const m = Math.min(w, h);
  const sx = w * 0.85;
  const sy = h * 0.15;
  const sr = m * 0.065;
  g.fillStyle = radial(g, sx, sy, sr * 0.6, sr * 5, [[0, 'rgba(255,250,215,0.75)'], [0.35, 'rgba(255,245,200,0.25)'], [1, 'rgba(255,245,200,0)']]);
  g.fillRect(0, 0, w, h);
  if (sk.line) {
    // a cartoon sun: thick outline and rays
    g.lineCap = 'round';
    g.strokeStyle = sk.line;
    g.lineWidth = Math.max(2, sr * 0.12);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      g.beginPath();
      g.moveTo(sx + Math.cos(a) * sr * 1.35, sy + Math.sin(a) * sr * 1.35);
      g.lineTo(sx + Math.cos(a) * sr * (k % 2 ? 1.7 : 1.95), sy + Math.sin(a) * sr * (k % 2 ? 1.7 : 1.95));
      g.stroke();
    }
    g.fillStyle = sk.sun;
    g.beginPath();
    g.arc(sx, sy, sr, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.beginPath();
    g.arc(sx - sr * 0.35, sy - sr * 0.35, sr * 0.28, 0, Math.PI * 2);
    g.fill();
  } else {
    g.fillStyle = radial(g, sx, sy, 0, sr, [[0, '#fffdf0'], [0.7, sk.sun], [1, 'rgba(255,240,180,0.9)']]);
    g.beginPath();
    g.arc(sx, sy, sr, 0, Math.PI * 2);
    g.fill();
  }
  // far rolling hills
  const hills = sk.line ? [['#9be38f', 0.86, 0.05], ['#6fd07a', 0.92, 0.04]] : [['rgba(160,214,180,0.45)', 0.84, 0.05], ['rgba(130,200,160,0.45)', 0.9, 0.04]];
  for (const [col, base, amp] of hills) {
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w + 20; x += 20) g.lineTo(x, h * base - Math.sin(x / (w * 0.13) + base * 9) * h * amp - Math.sin(x / (w * 0.05)) * h * amp * 0.25);
    g.lineTo(w, h);
    g.closePath();
    g.fill();
    if (sk.line) {
      g.strokeStyle = sk.line;
      g.lineWidth = 2.5;
      g.stroke();
    }
  }
}

// A cloud for the day sky, drawn once per look.
const cloudSprites = new Map();
function cloudSprite(sk, variant) {
  const key = `${sk.cloud}|${sk.line}|${variant}`;
  if (cloudSprites.has(key)) return cloudSprites.get(key);
  const cw = 220;
  const ch = 110;
  // (room around the puffs and their outline: nothing cut off at the edges)
  const c = newCanvas(cw + 24, ch + 50);
  const g = c.getContext('2d');
  g.translate(12, 26);
  const sets = [
    [[0.25, 0.64, 0.17], [0.42, 0.45, 0.24], [0.62, 0.48, 0.2], [0.77, 0.64, 0.14], [0.5, 0.66, 0.2]],
    [[0.3, 0.6, 0.18], [0.5, 0.5, 0.2], [0.7, 0.62, 0.16], [0.45, 0.68, 0.17]],
    [[0.35, 0.6, 0.14], [0.52, 0.52, 0.17], [0.66, 0.64, 0.12]],
  ];
  const blobs = sets[variant % sets.length];
  if (sk.line) {
    g.strokeStyle = sk.line;
    g.lineWidth = 7;
    for (const [x, y, r] of blobs) {
      g.beginPath();
      g.arc(x * cw, y * ch, r * cw, 0, Math.PI * 2);
      g.stroke();
    }
  }
  g.fillStyle = sk.shade;
  for (const [x, y, r] of blobs) {
    g.beginPath();
    g.arc(x * cw, y * ch, r * cw, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = sk.cloud;
  for (const [x, y, r] of blobs) {
    g.beginPath();
    g.arc(x * cw - 2, y * ch - 4, r * cw * 0.93, 0, Math.PI * 2);
    g.fill();
  }
  cloudSprites.set(key, c);
  return c;
}
const CLOUDS = (() => {
  const r = rand(11);
  return Array.from({ length: 7 }, (_, i) => ({ x: r(), y: 0.06 + r() * 0.5, size: 0.55 + r() * 0.7, speed: 5 + r() * 9, variant: i }));
})();

// Deep space: a ringed planet, a small moon, the band of the galaxy.
function paintSpace(g, w, h, r) {
  g.fillStyle = vertical(g, h, [[0, '#02030a'], [0.6, '#050916'], [1, '#0a0618']]);
  g.fillRect(0, 0, w, h);
  for (const [cx, cy, col, a] of [[0.78, 0.3, '120,60,200', 0.2], [0.28, 0.62, '40,140,190', 0.14], [0.58, 0.85, '200,70,140', 0.1]]) {
    g.fillStyle = radial(g, cx * w, cy * h, 0, Math.max(w, h) * 0.45, [[0, `rgba(${col},${a})`], [1, `rgba(${col},0)`]]);
    g.fillRect(0, 0, w, h);
  }
  // the galaxy's band, thick with faint stars
  g.save();
  g.translate(w * 0.5, h * 0.45);
  g.rotate(-0.38);
  g.scale(1, 0.16);
  g.fillStyle = radial(g, 0, 0, 0, Math.max(w, h) * 0.7, [[0, 'rgba(210,200,255,0.12)'], [0.5, 'rgba(160,170,255,0.05)'], [1, 'rgba(160,170,255,0)']]);
  g.beginPath();
  g.arc(0, 0, Math.max(w, h) * 0.7, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const scale = Math.sqrt((w * h) / (1600 * 900));
  for (let i = 0; i < 600 * scale; i++) {
    const u = (r() - 0.5) * Math.max(w, h) * 1.3;
    const v = (r() + r() + r() - 1.5) * h * 0.09;
    const x = w * 0.5 + u * Math.cos(-0.38) - v * Math.sin(-0.38);
    const y = h * 0.45 + u * Math.sin(-0.38) + v * Math.cos(-0.38);
    g.fillStyle = `rgba(220,225,255,${0.15 + r() * 0.35})`;
    g.fillRect(x, y, 0.8, 0.8);
  }
  stars(g, w, h, r, 420 * scale);
  for (let i = 0; i < 30 * scale; i++) {
    g.fillStyle = ['rgba(255,200,150,0.8)', 'rgba(150,190,255,0.9)', 'rgba(255,150,150,0.7)'][i % 3];
    g.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
  // the planet, with its rings
  const m = Math.min(w, h);
  const px = w * 0.12;
  const py = h * 0.84;
  const pr = m * 0.22;
  const ring = (front) => {
    g.save();
    g.translate(px, py);
    g.rotate(-0.32);
    g.scale(1, 0.26);
    for (const [k, a, lw] of [[1.55, 0.5, 0.07], [1.78, 0.3, 0.04], [1.95, 0.18, 0.025]]) {
      g.strokeStyle = `rgba(236,210,165,${a})`;
      g.lineWidth = pr * lw * 3.6;
      g.beginPath();
      g.arc(0, 0, pr * k, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
      g.stroke();
    }
    g.restore();
  };
  ring(false);
  g.fillStyle = radial(g, px + pr * 0.35, py - pr * 0.4, pr * 0.1, pr * 1.1, [[0, '#f6c28c'], [0.45, '#c8684e'], [1, '#3a1430']]);
  g.beginPath();
  g.arc(px, py, pr, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(px, py, pr, 0, Math.PI * 2);
  g.clip();
  for (let k = -4; k <= 4; k++) {
    g.fillStyle = k % 2 ? 'rgba(255,220,180,0.1)' : 'rgba(90,30,40,0.12)';
    g.fillRect(px - pr, py + k * pr * 0.2 - pr * 0.05, pr * 2, pr * 0.09);
  }
  g.fillStyle = radial(g, px - pr * 0.5, py + pr * 0.5, pr * 0.2, pr * 1.4, [[0, 'rgba(4,2,12,0.75)'], [1, 'rgba(4,2,12,0)']]);
  g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  g.restore();
  g.fillStyle = radial(g, px, py, pr * 0.95, pr * 1.18, [[0, 'rgba(255,170,120,0.35)'], [1, 'rgba(255,170,120,0)']]);
  g.beginPath();
  g.arc(px, py, pr * 1.18, 0, Math.PI * 2);
  g.fill();
  ring(true);
  // the moon
  const mx = w * 0.9;
  const my = h * 0.17;
  const mr = m * 0.04;
  g.fillStyle = radial(g, mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mr, [[0, '#e8ecf4'], [1, '#7b8196']]);
  g.beginPath();
  g.arc(mx, my, mr, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(70,74,92,0.45)';
  for (const [cx, cy, cr] of [[-0.3, 0.1, 0.22], [0.25, -0.2, 0.15], [0.2, 0.35, 0.12]]) {
    g.beginPath();
    g.arc(mx + cx * mr, my + cy * mr, cr * mr, 0, Math.PI * 2);
    g.fill();
  }
}

// A notebook page: ruled lines, a margin, punched holes, pencil doodles.
function paintPaper(g, w, h, sk, r) {
  g.fillStyle = sk.paper;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < (w * h) / 260; i++) {
    g.fillStyle = `rgba(120,100,70,${0.025 + r() * 0.05})`;
    g.fillRect(r() * w, r() * h, 1, 1);
  }
  g.strokeStyle = sk.rule;
  g.globalAlpha = 0.6;
  g.lineWidth = 1;
  for (let y = 96; y < h; y += 30) {
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(w, y + 0.5);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.strokeStyle = sk.margin;
  g.lineWidth = 1.5;
  for (const x of [78, 82]) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  for (const k of [0.18, 0.5, 0.82]) {
    g.fillStyle = 'rgba(205,196,175,0.9)';
    g.beginPath();
    g.arc(36, h * k, 10, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(150,140,120,0.5)';
    g.lineWidth = 1;
    g.stroke();
  }
  // a coffee ring and a few doodles in pencil
  g.strokeStyle = 'rgba(160,115,60,0.13)';
  g.lineWidth = 7;
  g.beginPath();
  g.arc(w * 0.88, h * 0.82, 58, 0.2, Math.PI * 1.85);
  g.stroke();
  g.strokeStyle = sk.pencil;
  g.globalAlpha = 0.45;
  g.lineWidth = 1.4;
  g.lineCap = 'round';
  const star = (x, y, s) => {
    g.beginPath();
    for (let k = 0; k <= 5; k++) {
      const a = -Math.PI / 2 + k * ((Math.PI * 4) / 5);
      const px = x + Math.cos(a) * s + (r() - 0.5) * 1.5;
      const py = y + Math.sin(a) * s + (r() - 0.5) * 1.5;
      if (k) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.stroke();
  };
  star(w * 0.9, h * 0.12, 16);
  star(w * 0.94, h * 0.2, 9);
  star(w * 0.16, h * 0.9, 12);
  // a little sun in the corner, and a spiral
  g.beginPath();
  g.arc(w * 0.18, h * 0.1, 18, 0, Math.PI * 2);
  g.stroke();
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    g.beginPath();
    g.moveTo(w * 0.18 + Math.cos(a) * 25, h * 0.1 + Math.sin(a) * 25);
    g.lineTo(w * 0.18 + Math.cos(a) * 34, h * 0.1 + Math.sin(a) * 34);
    g.stroke();
  }
  g.beginPath();
  for (let k = 0; k < 60; k++) {
    const a = k * 0.32;
    const rr = 2 + k * 0.35;
    const px = w * 0.7 + Math.cos(a) * rr;
    const py = h * 0.93 + Math.sin(a) * rr * 0.7;
    if (k) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.stroke();
  g.globalAlpha = 1;
}

// A hologram's grid: a dark room of light lines, a glowing floor to the horizon.
function paintGrid(g, w, h, sk, r) {
  g.fillStyle = sk.base;
  g.fillRect(0, 0, w, h);
  g.fillStyle = radial(g, w / 2, h * 0.5, 0, Math.max(w, h) * 0.7, [[0, 'rgba(20,110,130,0.45)'], [1, 'rgba(20,110,130,0)']]);
  g.fillRect(0, 0, w, h);
  const cell = 32;
  g.lineWidth = 1;
  for (let x = 0, i = 0; x < w; x += cell, i++) {
    g.strokeStyle = `rgba(${sk.line},${i % 4 ? 0.06 : 0.14})`;
    g.beginPath();
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, h);
    g.stroke();
  }
  for (let y = 0, i = 0; y < h; y += cell, i++) {
    g.strokeStyle = `rgba(${sk.line},${i % 4 ? 0.06 : 0.14})`;
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(w, y + 0.5);
    g.stroke();
  }
  // the floor, running to the horizon
  const hy = h * 0.74;
  g.fillStyle = vertical(g, h, [[0, 'rgba(2,20,28,0.2)'], [1, 'rgba(10,60,80,0.55)']], hy);
  g.fillRect(0, hy, w, h - hy);
  g.strokeStyle = `rgba(${sk.line},0.28)`;
  for (let k = -24; k <= 24; k++) {
    g.beginPath();
    g.moveTo(w / 2 + k * 18, hy);
    g.lineTo(w / 2 + k * w * 0.09, h);
    g.stroke();
  }
  for (let k = 1, y = hy; y < h; k++) {
    y = hy + Math.pow(k, 1.8) * 3;
    g.strokeStyle = `rgba(${sk.line},${Math.min(0.35, 0.08 + k * 0.025)})`;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }
  g.fillStyle = vertical(g, hy + 26, [[0, `rgba(${sk.line},0)`], [0.5, `rgba(${sk.line},0.5)`], [1, `rgba(${sk.line},0)`]], hy - 26);
  g.fillRect(0, hy - 26, w, 52);
  // corner brackets, as on a screen
  g.strokeStyle = `rgba(${sk.line},0.55)`;
  g.lineWidth = 2;
  const b = 26;
  for (const [x, y, dx, dy] of [[14, 14, 1, 1], [w - 14, 14, -1, 1], [14, h - 14, 1, -1], [w - 14, h - 14, -1, -1]]) {
    g.beginPath();
    g.moveTo(x, y + dy * b);
    g.lineTo(x, y);
    g.lineTo(x + dx * b, y);
    g.stroke();
  }
  g.fillStyle = `rgba(${sk.line},0.4)`;
  g.font = '600 10px ui-monospace, Menlo, Consolas, monospace';
  g.fillText('HQ.HOLO // LIVE', 24, h - 26);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${sk.line},${0.1 + r() * 0.25})`;
    g.fillRect(r() * w, r() * hy, 1.2, 1.2);
  }
}

// A neon city at night: a hazy pink moon and a skyline full of lit windows.
function paintCity(g, w, h, r) {
  g.fillStyle = vertical(g, h, [[0, '#06030e'], [0.5, '#1a0a30'], [0.82, '#3d0e46'], [1, '#5a1450']]);
  g.fillRect(0, 0, w, h);
  stars(g, w, h, r, 120, { maxY: 0.45, cross: false });
  const m = Math.min(w, h);
  const mx = w * 0.56;
  const my = h * 0.15;
  const mr = m * 0.09;
  g.fillStyle = radial(g, mx, my, mr * 0.8, mr * 3.2, [[0, 'rgba(255,80,200,0.35)'], [1, 'rgba(255,80,200,0)']]);
  g.fillRect(0, 0, w, h);
  g.fillStyle = vertical(g, my + mr, [[0, '#ffe0f6'], [1, '#ff5fc8']], my - mr);
  g.beginPath();
  g.arc(mx, my, mr, 0, Math.PI * 2);
  g.fill();
  for (let k = 0; k < 4; k++) {
    g.fillStyle = 'rgba(26,10,48,0.9)';
    g.fillRect(mx - mr, my + mr * (0.15 + k * 0.22), mr * 2, mr * (0.04 + k * 0.03));
  }
  const antennas = [];
  const layers = [
    { top: 0.5, low: 0.72, color: '#1f0f3a', win: 0.18, ws: 2 },
    { top: 0.6, low: 0.8, color: '#140a28', win: 0.26, ws: 2.5 },
    { top: 0.72, low: 0.9, color: '#09050f', win: 0.32, ws: 3 },
  ];
  for (const L of layers) {
    let x = -10;
    while (x < w) {
      const bw = 28 + r() * 70;
      const top = h * (L.top + r() * (L.low - L.top));
      g.fillStyle = L.color;
      g.fillRect(x, top, bw, h - top);
      if (r() < 0.35) {
        g.fillRect(x + bw * 0.45, top - 14 - r() * 20, 2, 40);
        antennas.push([x + bw * 0.45 + 1, top - 16 - r() * 18]);
      }
      for (let wy = top + 6; wy < h - 4; wy += L.ws * 3) {
        for (let wx = x + 4; wx < x + bw - 4; wx += L.ws * 3) {
          if (r() > L.win) continue;
          g.fillStyle = ['rgba(56,242,255,', 'rgba(255,79,216,', 'rgba(255,211,107,'][Math.floor(r() * 3)] + (0.35 + r() * 0.5) + ')';
          g.fillRect(wx, wy, L.ws, L.ws * 1.4);
        }
      }
      x += bw + 2 + r() * 8;
    }
  }
  // signs
  for (let k = 0; k < 7; k++) {
    const x = r() * w;
    const y = h * (0.75 + r() * 0.15);
    const col = k % 2 ? '56,242,255' : '255,79,216';
    g.fillStyle = radial(g, x, y, 0, 30, [[0, `rgba(${col},0.35)`], [1, `rgba(${col},0)`]]);
    g.fillRect(x - 30, y - 30, 60, 60);
    g.fillStyle = `rgba(${col},0.95)`;
    g.fillRect(x - 2, y - 14, 4, 28);
  }
  g.fillStyle = vertical(g, h, [[0, 'rgba(255,60,190,0)'], [1, 'rgba(255,60,190,0.28)']], h * 0.82);
  g.fillRect(0, h * 0.82, w, h * 0.18);
  return { antennas };
}

// An old console's sunset: stripes of colour, a striped sun, jagged mountains.
function paintRetro(g, w, h, r) {
  const u = Math.max(1, Math.round(h / 150)); // one "pixel"
  const bands = ['#0f0e1a', '#141028', '#1b1838', '#26203f', '#3a2a55', '#45325e', '#77405f', '#b84c5c', '#e8735a'];
  let y = 0;
  for (let i = 0; i < bands.length; i++) {
    const bh = i < 4 ? h * 0.15 : h * 0.06;
    g.fillStyle = bands[i];
    g.fillRect(0, Math.floor(y), w, Math.ceil(bh) + 1);
    y += bh;
  }
  g.fillStyle = bands[bands.length - 1];
  g.fillRect(0, y, w, h - y);
  for (let i = 0; i < 90; i++) {
    const sx = Math.floor((r() * w) / u) * u;
    const sy = Math.floor((r() * h * 0.5) / u) * u;
    g.fillStyle = r() < 0.2 ? '#ffd86b' : '#fff2c4';
    g.fillRect(sx, sy, u, u);
    if (r() < 0.12) {
      g.fillRect(sx - u, sy, u * 3, u);
      g.fillRect(sx, sy - u, u, u * 3);
    }
  }
  // the sun, with gaps across its lower half (high in the sky, where the hall doesn't hide it)
  const cx = w * 0.6;
  const cy = h * 0.2;
  const sr = Math.min(w, h) * 0.12;
  g.save();
  g.beginPath();
  g.arc(cx, cy, sr, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = '#ffd86b';
  g.fillRect(cx - sr, cy - sr, sr * 2, sr);
  g.fillStyle = '#f5a65b';
  g.fillRect(cx - sr, cy - sr * 0.35, sr * 2, sr * 0.35);
  g.fillStyle = '#e8735a';
  g.fillRect(cx - sr, cy, sr * 2, sr);
  g.restore();
  for (let k = 0; k < 6; k++) {
    g.fillStyle = '#141028';
    g.fillRect(cx - sr, cy + sr * (0.08 + k * 0.15), sr * 2, Math.max(u, sr * (0.02 + k * 0.012)));
  }
  // jagged mountains in steps of whole pixels
  for (const [col, base, amp] of [['#45325e', 0.84, 0.1], ['#26203f', 0.9, 0.07]]) {
    g.fillStyle = col;
    for (let x = 0; x < w; x += u * 2) {
      const t = x / w;
      const top = h * base - Math.abs(Math.sin(t * 9.3 + base * 5)) * h * amp - Math.abs(Math.sin(t * 23)) * h * amp * 0.3;
      const ty = Math.floor(top / u) * u;
      g.fillRect(x, ty, u * 2, h - ty);
    }
  }
}

export function paintSky(th, w, h, light = false) {
  const c = newCanvas(w, h);
  const raw = c.getContext('2d');
  const sk = th.sky || { kind: 'night' };
  const r = rand(7);
  let extra = null;
  if (sk.kind === 'day') paintDay(raw, w, h, sk);
  else if (sk.kind === 'space') paintSpace(raw, w, h, r);
  else if (sk.kind === 'paper') paintPaper(raw, w, h, sk, r);
  else if (sk.kind === 'grid') paintGrid(raw, w, h, sk, r);
  else if (sk.kind === 'city') extra = paintCity(raw, w, h, r);
  else if (sk.kind === 'retro') paintRetro(raw, w, h, r);
  else paintNight(themed(raw, 'world', th, { fx: false }), w, h, light, r);
  c.extra = extra;
  return c;
}

// A few stars that twinkle, on top of the painted sky.
const twinkles = (() => {
  const r = rand(42);
  return Array.from({ length: 28 }, () => ({ x: r(), y: r(), speed: 0.6 + r() * 1.6, phase: r() * 6.3, size: 1 + r() * 1.2 }));
})();

// The sky, and what moves in it this frame.
// life: what moves in it too (not on Low graphics)
export function drawSky(ctx, width, height, time, light = false, th = currentTheme(), life = true) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (!sky || sky.w !== w || sky.h !== h || sky.light !== light || sky.v !== themeVersion()) sky = { canvas: paintSky(th, w, h, light), w, h, light, v: themeVersion() };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sky.canvas, 0, 0);
  if (life) drawSkyLife(ctx.raw || ctx, w, h, time, th, sky.canvas.extra, ctx);
}

// What moves in each sky: twinkling stars, drifting clouds, a scan line, blinking antennas.
export function drawSkyLife(g, w, h, time, th, extra, tinted = g, cloudScale = null) {
  const kind = th.sky?.kind || 'night';
  if (kind === 'paper') return;
  if (kind === 'day') {
    const sk = th.sky;
    const s = cloudScale ?? Math.max(0.6, Math.min(1.6, h / 800));
    for (const c of CLOUDS) {
      const img = cloudSprite(sk, c.variant);
      const cw = img.width * c.size * s;
      const ch = img.height * c.size * s;
      const span = w + cw;
      const x = ((((c.x * span + time * c.speed * s) % span) + span) % span) - cw;
      g.drawImage(img, x, c.y * h, cw, ch);
    }
    return;
  }
  if (kind === 'grid') {
    const sk = th.sky;
    const y = ((time * 60) % (h + 240)) - 120;
    const grad = g.createLinearGradient(0, y - 60, 0, y + 60);
    grad.addColorStop(0, `rgba(${sk.line},0)`);
    grad.addColorStop(0.5, `rgba(${sk.line},0.07)`);
    grad.addColorStop(1, `rgba(${sk.line},0)`);
    g.fillStyle = grad;
    g.fillRect(0, y - 60, w, 120);
    return;
  }
  const u = kind === 'retro' ? Math.max(1, Math.round(h / 150)) : 1;
  const top = kind === 'city' ? 0.45 : kind === 'retro' ? 0.5 : 1;
  for (const s of twinkles) {
    const a = 0.25 + 0.6 * Math.max(0, Math.sin(time * s.speed + s.phase));
    if (kind === 'night') {
      tinted.fillStyle = `rgba(230,238,255,${a})`;
      tinted.fillRect(s.x * w, s.y * h, s.size, s.size);
    } else {
      g.fillStyle = kind === 'retro' ? (a > 0.5 ? '#fff2c4' : '#8a849e') : `rgba(230,238,255,${a})`;
      g.fillRect(Math.floor((s.x * w) / u) * u, Math.floor((s.y * h * top) / u) * u, u === 1 ? s.size : u, u === 1 ? s.size : u);
    }
  }
  if (kind === 'space') {
    // now and then a shooting star
    const k = Math.floor(time / 9);
    const t = time - k * 9;
    if (t < 0.9) {
      const rr = rand(k * 31 + 5);
      const x0 = rr() * w * 0.8 + w * 0.1;
      const y0 = rr() * h * 0.4;
      const x = x0 + t * w * 0.35;
      const y = y0 + t * h * 0.18;
      const grad = g.createLinearGradient(x - 80, y - 40, x, y);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, `rgba(255,255,255,${0.9 * (1 - t / 0.9)})`);
      g.strokeStyle = grad;
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x - 80, y - 40);
      g.lineTo(x, y);
      g.stroke();
    }
  }
  if (kind === 'city' && extra?.antennas) {
    for (const [i, [x, y]] of extra.antennas.entries()) {
      if (Math.sin(time * 2.2 + i * 1.7) < 0.3) continue;
      g.fillStyle = 'rgba(255,60,80,0.95)';
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
      g.fillStyle = 'rgba(255,60,80,0.2)';
      g.fillRect(x - 5, y - 5, 10, 10);
    }
    // a few flying cars' lights
    for (let k = 0; k < 4; k++) {
      const speed = 40 + k * 23;
      const x = ((time * speed + k * 397) % (w + 200)) - 100;
      const y = h * (0.38 + k * 0.07) + Math.sin(time * 0.7 + k) * 6;
      g.fillStyle = k % 2 ? 'rgba(56,242,255,0.9)' : 'rgba(255,211,107,0.9)';
      g.fillRect(k % 2 ? w - x : x, y, 4, 1.6);
    }
  }
}

// ---------- the ground: the hall's shadow on the sky, or an island under it ----------

let ground = null; // { canvas, x0, y0, w, h, v } in world pixels, painted once per look
const SHADOW_PAD = 120;

function hallCorners(p = 0) {
  return [iso(-p, -p), iso(W + p, -p), iso(W + p, H + p), iso(-p, H + p)];
}

function paintShadow(th) {
  const corners = hallCorners();
  const xs = corners.map((q) => q[0]);
  const ys = corners.map((q) => q[1]);
  const x0 = Math.min(...xs) - SHADOW_PAD;
  const y0 = Math.min(...ys) - SHADOW_PAD;
  const w = Math.max(...xs) - Math.min(...xs) + SHADOW_PAD * 2;
  const h = Math.max(...ys) - Math.min(...ys) + SHADOW_PAD * 2;
  const k = 0.5; // half resolution is plenty for a blur
  const c = newCanvas(w * k, h * k);
  const g = themed(c.getContext('2d'), 'world', th, { fx: false });
  const strength = th.shadow ?? 1;
  g.scale(k, k);
  g.translate(-x0, -y0 + 26); // the shadow falls a little below the hall
  g.shadowColor = `rgba(0,0,0,${0.85 * strength})`;
  g.shadowBlur = 60 * k;
  g.fillStyle = `rgba(0,0,0,${0.7 * strength})`;
  g.beginPath();
  corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
  return { canvas: c, x0, y0, w, h };
}

// A floating island: a rim of grass around the hall, earth and rock under it.
const ISLAND_SCALE = 1.25;
function paintIsland(th) {
  const pad = 1.15;
  const [T, R, B, L] = hallCorners(pad);
  const depth = 44; // grass and earth
  const drop = 330; // how far the rock hangs below
  const x0 = L[0] - 40;
  const y0 = T[1] - 40;
  const w = R[0] - L[0] + 80;
  const h = B[1] - T[1] + depth + drop + 120;
  const c = newCanvas(w * ISLAND_SCALE, h * ISLAND_SCALE);
  const g = themed(c.getContext('2d'), 'world', th);
  const r = rand(19);
  g.scale(ISLAND_SCALE, ISLAND_SCALE);
  g.translate(-x0, -y0);
  g.lineJoin = 'round';
  // the rock hanging below, narrowing to a point under the front corner
  const edge = [];
  const steps = 36;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const [ax, ay] = t < 0.5 ? L : B;
    const [bx, by] = t < 0.5 ? B : R;
    const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    const x = ax + (bx - ax) * u;
    const y = ay + (by - ay) * u + depth;
    const hang = Math.pow(Math.sin(Math.PI * t), 1.5) * drop * (0.8 + r() * 0.3);
    edge.push([x, y, y + hang]);
  }
  g.beginPath();
  g.moveTo(edge[0][0], edge[0][1]);
  for (const [x, , yb] of edge) g.lineTo(x, yb);
  for (let i = edge.length - 1; i >= 0; i--) g.lineTo(edge[i][0], edge[i][1]);
  g.closePath();
  const rock = g.createLinearGradient(0, B[1], 0, B[1] + drop);
  rock.addColorStop(0, '#7a5a40');
  rock.addColorStop(0.5, '#5f4a3e');
  rock.addColorStop(1, '#3e3440');
  g.fillStyle = rock;
  g.fill();
  g.strokeStyle = '#2a1c14';
  g.lineWidth = 2;
  g.stroke();
  // layers in the rock
  g.strokeStyle = 'rgba(40,26,20,0.35)';
  g.lineWidth = 1.5;
  for (let k = 1; k < 5; k++) {
    g.beginPath();
    edge.forEach(([x, y, yb], i) => {
      const yy = y + (yb - y) * (k / 5) + Math.sin(i * 1.3 + k) * 3;
      if (i) g.lineTo(x, yy);
      else g.moveTo(x, yy);
    });
    g.stroke();
  }
  // the earth faces under the grass
  for (const [a, b, col] of [[L, B, '#a8784c'], [B, R, '#87603e']]) {
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
    g.lineTo(b[0], b[1] + depth);
    g.lineTo(a[0], a[1] + depth);
    g.closePath();
    g.fillStyle = col;
    g.fill();
    g.strokeStyle = '#2a1c14';
    g.lineWidth = 1.6;
    g.stroke();
    // little stones in the earth
    for (let k = 0; k < 14; k++) {
      const u = r();
      const sx = a[0] + (b[0] - a[0]) * u;
      const sy = a[1] + (b[1] - a[1]) * u + 14 + r() * (depth - 20);
      g.fillStyle = r() < 0.5 ? '#c9a27a' : '#6e5038';
      g.beginPath();
      g.ellipse(sx, sy, 2.5 + r() * 3, 1.6 + r() * 2, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  // the grass on top, and its edge hanging over the earth
  g.beginPath();
  g.moveTo(T[0], T[1]);
  g.lineTo(R[0], R[1]);
  g.lineTo(B[0], B[1]);
  g.lineTo(L[0], L[1]);
  g.closePath();
  g.fillStyle = '#8ccf63';
  g.fill();
  g.strokeStyle = '#2a3a18';
  g.lineWidth = 1.6;
  g.stroke();
  for (const [a, b] of [[L, B], [B, R]]) {
    g.beginPath();
    g.moveTo(a[0], a[1]);
    const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 22);
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const x = a[0] + (b[0] - a[0]) * u;
      const y = a[1] + (b[1] - a[1]) * u;
      g.lineTo(x, y + 9 + (k % 2 ? 5 : 0) + r() * 3);
    }
    g.lineTo(b[0], b[1]);
    g.closePath();
    g.fillStyle = '#74bb4e';
    g.fill();
    g.strokeStyle = '#2a3a18';
    g.lineWidth = 1.2;
    g.stroke();
  }
  // tufts and flowers on the rim of grass around the hall
  const inHall = (x, y) => {
    const [gx, gy] = [(x / 32 + y / 16) / 2, (y / 16 - x / 32) / 2];
    return gx > 0 && gy > 0 && gx < W && gy < H;
  };
  for (let k = 0; k < 520; k++) {
    const gx = -pad + r() * (W + pad * 2);
    const gy = -pad + r() * (H + pad * 2);
    const [x, y] = iso(gx, gy);
    if (inHall(x, y)) continue;
    const f = r();
    if (f < 0.55) {
      g.strokeStyle = f < 0.3 ? '#5fa83e' : '#a6e07a';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x - 2, y);
      g.lineTo(x - 3, y - 4);
      g.moveTo(x, y);
      g.lineTo(x, y - 5);
      g.moveTo(x + 2, y);
      g.lineTo(x + 3, y - 4);
      g.stroke();
    } else if (f < 0.8) {
      g.fillStyle = ['#ffffff', '#ffd1e8', '#fff3a6', '#d9c8ff'][Math.floor(r() * 4)];
      for (let p = 0; p < 4; p++) {
        g.beginPath();
        g.arc(x + Math.cos(p * 1.57) * 1.6, y + Math.sin(p * 1.57) * 1.1, 1.3, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#ffc93c';
      g.beginPath();
      g.arc(x, y, 0.9, 0, Math.PI * 2);
      g.fill();
    } else {
      g.fillStyle = 'rgba(70,130,50,0.35)';
      g.beginPath();
      g.ellipse(x, y, 6 + r() * 6, 3 + r() * 2, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  // roots and vines hanging down the earth
  for (let k = 0; k < 18; k++) {
    const t = r();
    const [a, b] = t < 0.5 ? [L, B] : [B, R];
    const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    const x = a[0] + (b[0] - a[0]) * u;
    const y = a[1] + (b[1] - a[1]) * u + 10;
    const len = 20 + r() * 60;
    g.strokeStyle = r() < 0.5 ? '#4f8f36' : '#6b4a2c';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + (r() - 0.5) * 14, y + len * 0.5, x + (r() - 0.5) * 8, y + len);
    g.stroke();
  }
  // small rocks floating under the island
  for (const [fx, fy, fr] of [[-0.25, 0.7, 26], [0.3, 0.82, 18], [0.05, 1, 12]]) {
    const x = B[0] + fx * w;
    const y = B[1] + depth + drop * fy;
    g.beginPath();
    g.moveTo(x - fr, y - fr * 0.3);
    g.lineTo(x + fr, y - fr * 0.3);
    g.lineTo(x + fr * 0.5, y + fr * 0.6);
    g.lineTo(x, y + fr * 1.1);
    g.lineTo(x - fr * 0.6, y + fr * 0.5);
    g.closePath();
    g.fillStyle = '#6a5446';
    g.fill();
    g.strokeStyle = '#2a1c14';
    g.lineWidth = 1.4;
    g.stroke();
    g.beginPath();
    g.ellipse(x, y - fr * 0.3, fr, fr * 0.32, 0, 0, Math.PI * 2);
    g.fillStyle = '#86c95e';
    g.fill();
    g.stroke();
  }
  return { canvas: c, x0, y0, w, h };
}

// The island under the hall, or the shadow it casts on the sky.
export function drawGround(ctx, th = currentTheme()) {
  if (!ground || ground.v !== themeVersion()) {
    ground = th.ground === 'island' ? paintIsland(th) : (th.shadow ?? 1) > 0 ? paintShadow(th) : { canvas: null };
    ground.v = themeVersion();
  }
  if (ground.canvas) ctx.drawImage(ground.canvas, ground.x0, ground.y0, ground.w, ground.h);
}

// ---------- the vignette ----------

export function drawVignette(ctx, width, height, strength = 0.55) {
  if (strength <= 0) return;
  plain(ctx, () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.max(width, height) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(2,2,8,${strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  });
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
