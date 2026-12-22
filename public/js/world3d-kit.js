// The 3D headquarters' workshop: surfaces painted in code (colour plus a
// relief, turned into a normal map, so wood has its joints, paving its
// gaps, asphalt its grain), soft-edged shapes, and small helpers the rest of
// the 3D view shares. Nothing is downloaded.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// A little random that's the same every time (the world looks the same on every visit).
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// A texture from a canvas: colour (sRGB) or data (normals, masks), repeating.
export function toTexture(canvas, { srgb = true, repeat = [1, 1], anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = anisotropy;
  return t;
}

export const shade = (hex, f) => `#${new THREE.Color(hex).multiplyScalar(f).getHexString()}`;
export const mix = (a, b, t) => `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;

// A relief (a grey canvas: light is high) as a normal map; it tiles.
export function normalFrom(height, strength = 2) {
  const w = height.width;
  const h = height.height;
  const src = height.getContext('2d').getImageData(0, 0, w, h).data;
  const hv = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hv[i] = src[i * 4] * (strength / 255);
  const out = makeCanvas(w, h);
  const g = out.getContext('2d');
  const img = g.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = ((y - 1 + h) % h) * w;
    const down = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const nx = hv[row + ((x - 1 + w) % w)] - hv[row + ((x + 1) % w)];
      const ny = hv[up + x] - hv[down + x];
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (row + x) * 4;
      d[i] = nx * inv + 127.5;
      d[i + 1] = ny * inv + 127.5;
      d[i + 2] = inv + 127.5;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}

// Soft shapes on a grey buffer: a box blur, three times (about a Gaussian).
export function blur(gray, w, h, radius, passes = 3) {
  const tmp = new Float32Array(gray.length);
  const r = Math.max(1, Math.round(radius));
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) sum += gray[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / (2 * r + 1);
        sum += gray[row + Math.min(w - 1, x + r + 1)] - gray[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        gray[y * w + x] = sum / (2 * r + 1);
        sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  return gray;
}

// Speckle: tiny light and dark dots over a canvas (stone, concrete, asphalt).
function speckle(g, w, h, r, count, size, alpha) {
  for (let i = 0; i < count; i++) {
    const v = r() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${r() * alpha})`;
    const s = r() * size + 0.5;
    g.fillRect(r() * w, r() * h, s, s);
  }
}

// ---------- surfaces: { map, normalMap } (and how many metres one tile covers) ----------

// Oak (or walnut) planks: long boards of slightly different tones, the grain
// along them, thin dark joints between them.
export function planks({ base = '#b08356', seed = 3, size = 1024, rows = 12, metres = 2.4 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  hg.fillStyle = '#ffffff';
  hg.fillRect(0, 0, size, size);
  const ph = size / rows;
  for (let row = 0; row < rows; row++) {
    let x = -r() * size * 0.5;
    while (x < size) {
      const len = size * (0.32 + r() * 0.42);
      const tone = 0.84 + r() * 0.28;
      const y0 = row * ph;
      const grd = g.createLinearGradient(x, y0, x + len, y0 + ph);
      grd.addColorStop(0, shade(base, tone * (0.97 + r() * 0.06)));
      grd.addColorStop(1, shade(base, tone * (0.97 + r() * 0.06)));
      g.fillStyle = grd;
      // (a board that crosses the edge goes on at the other side: it tiles)
      for (const dx of [0, size]) g.fillRect(x - dx, y0, len, ph);
      g.save();
      g.beginPath();
      for (const dx of [0, size]) g.rect(x - dx, y0, len, ph);
      g.clip();
      for (let k = 0; k < 14; k++) {
        g.globalAlpha = 0.06 + r() * 0.12;
        g.strokeStyle = shade(base, 0.5 + r() * 0.3);
        g.lineWidth = 0.6 + r() * 1.6;
        const yy = y0 + r() * ph;
        const amp = ph * (0.03 + r() * 0.12);
        const freq = 0.004 + r() * 0.01;
        const phase = r() * 6;
        for (const dx of [0, size]) {
          g.beginPath();
          for (let s = 0; s <= 24; s++) {
            const xx = x - dx + (len * s) / 24;
            const yv = yy + Math.sin(xx * freq + phase) * amp;
            if (s === 0) g.moveTo(xx, yv);
            else g.lineTo(xx, yv);
          }
          g.stroke();
        }
      }
      // a knot now and then
      if (r() < 0.25) {
        const kx = x + r() * len;
        const ky = y0 + ph * (0.3 + r() * 0.4);
        g.globalAlpha = 0.35;
        g.fillStyle = shade(base, 0.45);
        for (const dx of [0, size]) {
          g.beginPath();
          g.ellipse(kx - dx, ky, ph * 0.14, ph * 0.09, 0, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
      g.globalAlpha = 1;
      // the joints: the end of the board, and its long edge
      hg.fillStyle = '#5a5a5a';
      for (const dx of [0, size]) hg.fillRect(x - dx, y0, 2, ph);
      g.fillStyle = 'rgba(40,24,10,0.45)';
      for (const dx of [0, size]) g.fillRect(x - dx, y0, 1.5, ph);
      x += len;
    }
    hg.fillStyle = '#5a5a5a';
    hg.fillRect(0, row * ph, size, 2);
    g.fillStyle = 'rgba(40,24,10,0.4)';
    g.fillRect(0, row * ph, size, 1.4);
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 1.6), { srgb: false }), metres };
}

// Stone slabs (marble with veins, granite with grains), with fine joints.
export function slabs({ base = '#e2ded8', seed = 11, size = 1024, n = 2, metres = 2.4, veins = 0, grain = 0.1, joint = '#9a958e', speck = 6000 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  hg.fillStyle = '#ffffff';
  hg.fillRect(0, 0, size, size);
  const s = size / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      g.fillStyle = shade(base, 0.95 + r() * 0.08);
      g.fillRect(i * s, j * s, s, s);
    }
  }
  speckle(g, size, size, r, speck, 2.2, grain);
  for (let v = 0; v < veins; v++) {
    g.strokeStyle = `rgba(110,105,110,${0.05 + r() * 0.14})`;
    g.lineWidth = 0.6 + r() * 2.4;
    g.beginPath();
    let x = r() * size;
    let y = r() * size;
    g.moveTo(x, y);
    for (let k = 0; k < 9; k++) {
      x += (r() - 0.35) * 140;
      y += (r() - 0.5) * 140;
      g.quadraticCurveTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 60, x, y);
    }
    g.stroke();
  }
  g.strokeStyle = joint;
  g.lineWidth = 2;
  hg.strokeStyle = '#606060';
  hg.lineWidth = 3;
  for (let k = 0; k <= n; k++) {
    for (const c of [g, hg]) {
      c.beginPath();
      c.moveTo(k * s, 0);
      c.lineTo(k * s, size);
      c.moveTo(0, k * s);
      c.lineTo(size, k * s);
      c.stroke();
    }
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 1.2), { srgb: false }), metres };
}

// Paving: small rectangular pavers in a running bond, tone by tone.
export function pavers({ base = '#a7a39b', seed = 21, size = 1024, cols = 6, rows = 12, metres = 3.6, joint = '#6f6b64' } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = joint;
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#3a3a3a';
  hg.fillRect(0, 0, size, size);
  const pw = size / cols;
  const ph = size / rows;
  for (let j = 0; j < rows; j++) {
    const off = j % 2 ? pw / 2 : 0;
    for (let i = -1; i <= cols; i++) {
      const x = i * pw + off;
      g.fillStyle = shade(base, 0.86 + r() * 0.24);
      g.fillRect(x + 2, j * ph + 2, pw - 4, ph - 4);
      hg.fillStyle = '#ffffff';
      hg.fillRect(x + 3, j * ph + 3, pw - 6, ph - 6);
    }
  }
  speckle(g, size, size, r, 14000, 1.8, 0.16);
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 1.4), { srgb: false }), metres };
}

// Asphalt: dark aggregate, a few patches and cracks.
export function asphalt({ seed = 31, size = 1024, metres = 8 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = '#3b3d40';
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  for (let p = 0; p < 7; p++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '20,20,22' : '80,80,84'},${0.06 + r() * 0.08})`;
    g.beginPath();
    g.ellipse(r() * size, r() * size, 60 + r() * 200, 40 + r() * 140, r() * 3, 0, Math.PI * 2);
    g.fill();
  }
  speckle(g, size, size, r, 32000, 2.6, 0.24);
  speckle(hg, size, size, r, 26000, 2.8, 0.5);
  g.strokeStyle = 'rgba(15,15,16,0.5)';
  hg.strokeStyle = '#303030';
  for (let c = 0; c < 4; c++) {
    let x = r() * size;
    let y = r() * size;
    g.lineWidth = 1 + r();
    hg.lineWidth = 2;
    g.beginPath();
    hg.beginPath();
    g.moveTo(x, y);
    hg.moveTo(x, y);
    for (let k = 0; k < 10; k++) {
      x += (r() - 0.5) * 50;
      y += (r() - 0.5) * 50;
      g.lineTo(x, y);
      hg.lineTo(x, y);
    }
    g.stroke();
    hg.stroke();
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 0.9), { srgb: false }), metres };
}

// Concrete: soft clouds of tone, pores, a joint at the edge (polished, or rough).
export function concrete({ base = '#a19e98', seed = 41, size = 1024, metres = 4, joints = true, pores = 0.12 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#ffffff';
  hg.fillRect(0, 0, size, size);
  for (let p = 0; p < 40; p++) {
    const v = r() < 0.5 ? '0,0,0' : '255,255,255';
    const rad = 40 + r() * 220;
    const x = r() * size;
    const y = r() * size;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(${v},${0.03 + r() * 0.04})`);
    grd.addColorStop(1, `rgba(${v},0)`);
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  speckle(g, size, size, r, 22000, 1.6, pores);
  speckle(hg, size, size, r, 9000, 1.6, 0.4);
  if (joints) {
    g.fillStyle = 'rgba(40,40,40,0.35)';
    g.fillRect(0, 0, size, 2);
    g.fillRect(0, 0, 2, size);
    hg.fillStyle = '#404040';
    hg.fillRect(0, 0, size, 3);
    hg.fillRect(0, 0, 3, size);
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 1.1), { srgb: false }), metres };
}

// A lawn: blades of grass in many greens, with the mower's stripes.
export function grass({ seed = 51, size = 1024, metres = 6, stripes = 4 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = '#4f7a35';
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  const sw = size / stripes;
  for (let s = 0; s < stripes; s++) {
    g.fillStyle = s % 2 ? 'rgba(255,255,210,0.07)' : 'rgba(0,30,0,0.06)';
    g.fillRect(s * sw, 0, sw, size);
  }
  const greens = ['#3f6b2a', '#5a8a3c', '#6b9a45', '#4a7a30', '#7aa856', '#38602a'];
  for (let i = 0; i < 22000; i++) {
    const x = r() * size;
    const y = r() * size;
    g.strokeStyle = greens[Math.floor(r() * greens.length)];
    g.globalAlpha = 0.35 + r() * 0.4;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 3, y - 2 - r() * 4);
    g.stroke();
  }
  g.globalAlpha = 1;
  speckle(hg, size, size, r, 40000, 2, 0.5);
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 0.8), { srgb: false }), metres };
}

// A trimmed hedge (or a green wall): small leaves packed tight.
export function hedge({ seed = 61, size = 512, metres = 1.6, base = '#2f5a2a' } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = shade(base, 0.55);
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#202020';
  hg.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = r() * Math.PI;
    const l = 4 + r() * 6;
    const tone = 0.7 + r() * 0.75;
    g.fillStyle = shade(base, tone);
    hg.fillStyle = `rgb(${Math.floor(tone * 160)},${Math.floor(tone * 160)},${Math.floor(tone * 160)})`;
    for (const c of [g, hg]) {
      c.beginPath();
      c.ellipse(x, y, l, l * 0.45, a, 0, Math.PI * 2);
      c.fill();
    }
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 2.4), { srgb: false }), metres };
}

// Leaves for trees and plants: a leafy bough seen from its face, on a
// transparent card (alpha-tested). Twigs run out from the middle, each with
// its leaves in pairs; behind them the bough's own shade, so the middle is
// full and the outline is single leaves.
export function leafCard({ seed = 71, size = 1024, greens = ['#3b5528', '#4a6732', '#587639', '#6a8644', '#7b9350', '#30461f'] } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const g = col.getContext('2d');
  const c = size / 2;
  const leaf = (x, y, a, l, tone) => {
    const w = l * (0.3 + r() * 0.1);
    const base = greens[Math.floor(r() * greens.length)];
    g.save();
    g.translate(x, y);
    g.rotate(a);
    const grd = g.createLinearGradient(0, -w, 0, w);
    grd.addColorStop(0, shade(base, tone * 1.16));
    grd.addColorStop(0.5, shade(base, tone * 0.96));
    grd.addColorStop(1, shade(base, tone * 0.74));
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(l * 0.25, -w * 1.25, l * 0.7, -w * 0.95, l, 0);
    g.bezierCurveTo(l * 0.7, w * 0.95, l * 0.25, w * 1.25, 0, 0);
    g.fill();
    g.strokeStyle = shade(base, tone * 1.32);
    g.lineWidth = Math.max(1, l * 0.025);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(l * 0.9, 0);
    g.stroke();
    g.restore();
  };
  // [how many twigs, how far they reach, how light]
  for (const [twigs, reach, tone] of [[17, 0.8, 0.4], [15, 0.9, 0.66], [14, 0.96, 1]]) {
    const turn = r() * 6.28;
    for (let k = 0; k < twigs; k++) {
      let a = turn + (k / twigs) * Math.PI * 2 + (r() - 0.5) * 0.35;
      const len = c * reach * (0.62 + r() * 0.36);
      const bend = (r() - 0.5) * 0.09;
      const steps = 9;
      let x = c + Math.cos(a) * c * 0.03;
      let y = c + Math.sin(a) * c * 0.03;
      for (let s = 0; s <= steps; s++) {
        const nx = x + (Math.cos(a) * len) / steps;
        const ny = y + (Math.sin(a) * len) / steps;
        g.strokeStyle = shade('#5d4a34', 0.5 + tone * 0.4);
        g.lineWidth = Math.max(1.4, size * 0.006 * (1 - s / steps));
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(nx, ny);
        g.stroke();
        const l = size * (0.074 + r() * 0.026) * (1.05 - (0.4 * s) / steps);
        const light = tone * (0.78 + r() * 0.42);
        leaf(nx, ny, a - 0.65 - r() * 0.45, l, light);
        leaf(nx, ny, a + 0.65 + r() * 0.45, l, light * 0.94);
        if (s === steps) leaf(nx, ny, a, l * 1.1, light);
        x = nx;
        y = ny;
        a += bend;
      }
    }
  }
  const t = toTexture(col);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Bark: ridges running up the trunk.
export function bark({ seed = 81 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(256, 512);
  const hgt = makeCanvas(256, 512);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = '#4a3b2e';
  g.fillRect(0, 0, 256, 512);
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 700; i++) {
    const x = r() * 256;
    const y = r() * 512;
    const len = 20 + r() * 70;
    const tone = 0.6 + r() * 0.7;
    g.strokeStyle = shade('#5a4838', tone);
    hg.strokeStyle = tone > 1 ? '#c0c0c0' : '#404040';
    g.lineWidth = 1 + r() * 3;
    hg.lineWidth = g.lineWidth;
    for (const c of [g, hg]) {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (r() - 0.5) * 6, y + len);
      c.stroke();
    }
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 2.5), { srgb: false }) };
}

// Woven fabric (sofas, chairs) or wool (rugs): a fine weave.
export function weave({ base = '#7d8794', seed = 91, size = 256, metres = 0.5, coarse = 1 } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const hgt = makeCanvas(size);
  const g = col.getContext('2d');
  const hg = hgt.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  const step = 2 * coarse;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const over = ((x + y) / step) % 2;
      const v = over ? 150 + r() * 60 : 60 + r() * 50;
      hg.fillStyle = `rgb(${v},${v},${v})`;
      hg.fillRect(x, y, step, step);
      g.fillStyle = over ? `rgba(255,255,255,${0.03 + r() * 0.05})` : `rgba(0,0,0,${0.04 + r() * 0.06})`;
      g.fillRect(x, y, step, step);
    }
  }
  return { map: toTexture(col), normalMap: toTexture(normalFrom(hgt, 1.2), { srgb: false }), metres };
}

// Brushed metal: fine streaks one way.
export function brushed({ seed = 101, size = 256 } = {}) {
  const r = rng(seed);
  const hgt = makeCanvas(size);
  const hg = hgt.getContext('2d');
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  for (let i = 0; i < 1600; i++) {
    const v = Math.floor(90 + r() * 80);
    hg.strokeStyle = `rgb(${v},${v},${v})`;
    hg.lineWidth = 0.6;
    const y = r() * size;
    hg.beginPath();
    hg.moveTo(0, y);
    hg.lineTo(size, y + (r() - 0.5) * 2);
    hg.stroke();
  }
  return { normalMap: toTexture(normalFrom(hgt, 0.6), { srgb: false }) };
}

// Water: soft ripples (a normal map that drifts).
export function ripples({ seed = 111, size = 512 } = {}) {
  const r = rng(seed);
  const hgt = makeCanvas(size);
  const hg = hgt.getContext('2d');
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, size, size);
  for (let i = 0; i < 220; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 10 + r() * 60;
    for (const [dx, dy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]]) {
      const grd = hg.createRadialGradient(x + dx, y + dy, rad * 0.2, x + dx, y + dy, rad);
      grd.addColorStop(0, 'rgba(255,255,255,0.12)');
      grd.addColorStop(0.6, 'rgba(0,0,0,0.08)');
      grd.addColorStop(1, 'rgba(128,128,128,0)');
      hg.fillStyle = grd;
      hg.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    }
  }
  return toTexture(normalFrom(hgt, 1.4), { srgb: false });
}

// ---------- shapes with soft edges ----------

// A box with rounded edges (radius in metres, never more than half its thinnest side).
// (a small radius gets one segment: its smooth normals still make it look round)
export function roundedBox(w, h, d, radius = 0.015, segments = 0) {
  const r = Math.min(radius, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  if (r <= 0.002) return new THREE.BoxGeometry(w, h, d);
  return new RoundedBoxGeometry(w, h, d, segments || (r < 0.03 ? 1 : 2), r);
}

// A round thing with soft rims (a table top, a pot, a lamp base): a lathe
// along its profile, radius r, height h, rim radius e.
export function roundedCylinder(r, h, e = 0.01, seg = 40) {
  const pts = [];
  const ee = Math.min(e, r * 0.5, h * 0.5);
  pts.push(new THREE.Vector2(0, -h / 2));
  for (let k = 0; k <= 4; k++) {
    const a = -Math.PI / 2 + (k / 4) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r - ee + Math.cos(a) * ee, -h / 2 + ee + Math.sin(a) * ee));
  }
  for (let k = 0; k <= 4; k++) {
    const a = (k / 4) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r - ee + Math.cos(a) * ee, h / 2 - ee + Math.sin(a) * ee));
  }
  pts.push(new THREE.Vector2(0, h / 2));
  return new THREE.LatheGeometry(pts, seg);
}

// A lathe from (radius, height) pairs, smooth.
export function lathe(profile, seg = 40) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), seg);
}

// UVs by the world's metres (x and z), so a surface's texture keeps its size
// whatever the size of the piece: one texture tile every `metres`.
export function planarUV(geo, metres, { ox = 0, oz = 0 } = {}) {
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + ox) / metres;
    uv[i * 2 + 1] = -(pos.getZ(i) + oz) / metres;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// A second set of UVs over an area of the world (for its light and shadow
// maps): (x, z) inside [x0, x0 + w] x [z0, z0 + d] -> 0..1.
export function areaUV(geo, x0, z0, w, d, { ox = 0, oz = 0 } = {}) {
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + ox - x0) / w;
    uv[i * 2 + 1] = 1 - (pos.getZ(i) + oz - z0) / d;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// A soft round spot (for light pools and headlights), white on transparent.
export function spotTexture(size = 128) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = toTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Geometries kept for merging later: a geometry placed by a matrix, with
// only the attributes every merged piece has.
export function placed(geo, matrix, keep = ['position', 'normal', 'uv']) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(matrix);
  for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
  for (const name of keep) {
    if (g.attributes[name]) continue;
    const size = name === 'uv' || name === 'uv1' ? 2 : 3;
    g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * size), size));
  }
  return g;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
export function matrixAt(x, y, z, { rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.clone().compose(_p, _q, _s);
}

// ---------- shapes for real materials ----------

const AXES = { x: 0, y: 1, z: 2 };

// Texture coordinates by the metre on a box-like shape (every side seen
// straight on), so wood, stone and cloth keep their real size whatever the
// piece's. grain: the way the picture's rows of fibres run ('x', 'y' or 'z').
export function solidUV(geo, metres, grain = null, seed = 0) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3());
  const long = grain ? AXES[grain] : size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  // (each piece shows another part of the picture)
  const ou = (seed * 0.377) % 1;
  const ov = (seed * 0.731) % 1;
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1).sub(a);
    c.fromBufferAttribute(pos, i + 2).sub(a);
    b.cross(c);
    const n = [Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)];
    const flat = n[0] > n[1] && n[0] > n[2] ? 0 : n[1] > n[2] ? 1 : 2;
    const [p, q] = flat === 0 ? [2, 1] : flat === 1 ? [0, 2] : [0, 1];
    // (v runs along the grain where this side shows it)
    const [u, v] = p === long ? [q, p] : [p, q];
    for (let k = 0; k < 3; k++) {
      const at = [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)];
      uv[(i + k) * 2] = at[u] / metres + ou;
      uv[(i + k) * 2 + 1] = at[v] / metres + ov;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// The same round a turned shape (a pot, a column): the picture wraps round it by the metre.
export function roundUV(geo, metres, radius) {
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const turns = Math.max(1, Math.round((2 * Math.PI * radius) / metres));
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * turns, pos.getY(i) / metres);
  return geo;
}

// A stuffed cushion: full in the middle, thin at its seams, a little uneven.
export function cushion(w, h, d, { full = 1, seed = 1, seg = 14, square = 0.5 } = {}) {
  const geo = new THREE.BoxGeometry(w, h, d, seg, 4, Math.max(6, Math.round((seg * d) / w)));
  const pos = geo.attributes.position;
  const r = rng(seed);
  const waves = Array.from({ length: 5 }, () => [r() * 9 - 4.5, r() * 9 - 4.5, r() * 6.28, 0.35 + r() * 0.65]);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) / (w / 2);
    const y = pos.getY(i) / (h / 2);
    let z = pos.getZ(i) / (d / 2);
    // the middle is thick, the edges come together; the corners stand out a little
    const ex = Math.max(0, 1 - Math.abs(x) ** 4);
    const ez = Math.max(0, 1 - Math.abs(z) ** 4);
    const thick = Math.max(0.04, (ex * ez) ** square) * full + (1 - full);
    let wave = 0;
    for (const [a, b, p, k] of waves) wave += Math.sin(x * a + z * b + p) * k;
    const yy = y * (h / 2) * thick * (1 + wave * 0.035);
    x *= 1 - 0.05 * ez * full;
    z *= 1 - 0.05 * ex * full;
    pos.setXYZ(i, (x * w) / 2, yy, (z * d) / 2);
  }
  geo.computeVertexNormals();
  return smoothSeams(geo);
}

// A cloth lying over something: soft folds, hanging sides.
export function drape(w, d, { hang = 0.12, folds = 0.012, seed = 3, seg = 40, thick = 0.02 } = {}) {
  const W = w + hang * 2;
  const D = d + hang;
  const geo = new THREE.PlaneGeometry(W, D, seg, Math.round((seg * D) / W));
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const r = rng(seed);
  const waves = Array.from({ length: 7 }, () => [(r() - 0.5) * 16, (r() - 0.5) * 14, r() * 6.28, 0.3 + r() * 0.7]);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const z = pos.getZ(i);
    let y = thick;
    for (const [a, b, p, k] of waves) y += Math.sin(x * a + z * b + p) * folds * k * 0.4;
    const over = Math.abs(x) - w / 2;
    if (over > 0) {
      // over the edge it hangs down, in ripples
      const f = Math.min(1, over / hang);
      y -= over * 0.96;
      x = Math.sign(x) * (w / 2 + 0.018 + Math.sin(z * 17 + seed) * 0.008 * f + 0.01 * Math.sin(f * 3));
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Smooth normals where a box's sides meet (its corners are drawn thrice).
export function smoothSeams(geo) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const sum = new Map();
  const key = (i) => `${Math.round(pos.getX(i) * 5e3)},${Math.round(pos.getY(i) * 5e3)},${Math.round(pos.getZ(i) * 5e3)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    const s = sum.get(k) || [0, 0, 0];
    s[0] += nor.getX(i);
    s[1] += nor.getY(i);
    s[2] += nor.getZ(i);
    sum.set(k, s);
  }
  for (let i = 0; i < pos.count; i++) {
    const s = sum.get(key(i));
    const l = Math.hypot(...s) || 1;
    nor.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
  }
  return geo;
}

// A row of real books standing on a shelf (x from 0 to `length`, their backs
// toward +z): each its own size, colour and lean. Colours go in the vertices;
// the backs' titles come from bookBacks().
export function bookRow(length, height, depth, r, { fill = 0.9 } = {}) {
  const INK = ['#6d2b2b', '#27405e', '#2e5744', '#a9843a', '#4c3560', '#cfc6b3', '#1e2731', '#8a5230', '#35626d', '#b9b3a5', '#ded6c6', '#3a3937', '#7a3b4c', '#5c6b3e', '#c2673f', '#203a4a'];
  const pos = [];
  const nor = [];
  const uv = [];
  const col = [];
  const quad = (a, b, c, d, n, uvs, colour) => {
    for (const [p, t] of [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]]) {
      pos.push(...p);
      nor.push(...n);
      uv.push(...uvs[t]);
      col.push(colour.r, colour.g, colour.b);
    }
  };
  let x = 0.01;
  let set = 0;
  let last = null;
  const paper = new THREE.Color('#e9e2d2');
  while (x < length * fill - 0.02) {
    // (some come in sets: the same size and colour side by side)
    if (set <= 0) {
      set = r() < 0.16 ? 3 + Math.floor(r() * 5) : 1;
      last = { w: 0.016 + r() * 0.03, h: height * (0.66 + r() * 0.3), d: depth * (0.68 + r() * 0.28), c: new THREE.Color(INK[Math.floor(r() * INK.length)]).multiplyScalar(0.75 + r() * 0.5), row: Math.floor(r() * 8) };
    }
    set -= 1;
    const { w, h, d, c, row } = last;
    if (x + w > length - 0.01) break;
    const z1 = depth * 0.5 - 0.012 - r() * 0.012;
    const z0 = z1 - d;
    const x1 = x + w - 0.0012;
    const v0 = row / 8;
    const v1 = (row + 1) / 8;
    // the back (a little round), the cover's sides, the paper on top
    const m = (x + x1) / 2;
    quad([x, 0, z1 - 0.003], [m, 0, z1], [m, h, z1], [x, h, z1 - 0.003], [-0.3, 0, 0.95], [[0, v0], [0, v0 + 0.0625], [1, v0 + 0.0625], [1, v0]], c);
    quad([m, 0, z1], [x1, 0, z1 - 0.003], [x1, h, z1 - 0.003], [m, h, z1], [0.3, 0, 0.95], [[0, v0 + 0.0625], [0, v1], [1, v1], [1, v0 + 0.0625]], c);
    const plain = [[0.002, v0 + 0.01], [0.002, v0 + 0.02], [0.004, v0 + 0.02], [0.004, v0 + 0.01]];
    quad([x, 0, z0], [x, 0, z1 - 0.003], [x, h, z1 - 0.003], [x, h, z0], [-1, 0, 0], plain, c);
    quad([x1, 0, z1 - 0.003], [x1, 0, z0], [x1, h, z0], [x1, h, z1 - 0.003], [1, 0, 0], plain, c);
    quad([x, h - 0.003, z1 - 0.004], [x1, h - 0.003, z1 - 0.004], [x1, h - 0.003, z0], [x, h - 0.003, z0], [0, 1, 0], plain, paper);
    x += w;
    if (r() < 0.05) x += 0.02 + r() * 0.05;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  return g;
}

// The books' backs: bands and lines of gold and white, eight kinds (each a row; the book's foot is at the left).
export function bookBacks() {
  const c = makeCanvas(256, 512);
  const g = c.getContext('2d');
  const r = rng(404);
  g.fillStyle = '#c9c9c9';
  g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 9000; i++) {
    const v = 150 + r() * 90;
    g.fillStyle = `rgba(${v},${v},${v},0.25)`;
    g.fillRect(r() * 256, r() * 512, 2, 1);
  }
  for (let k = 0; k < 8; k++) {
    const y = k * 64;
    const ink = ['#fff3cf', '#ffffff', '#ffe7a6', '#141414'][k % 4];
    g.fillStyle = ink;
    const text = (x0, w, h, yy) => {
      let x = x0;
      while (x < x0 + w) {
        const l = 5 + r() * 13;
        g.fillRect(x, yy - h / 2, Math.min(l, x0 + w - x), h);
        x += l + 4;
      }
    };
    if (k % 3 === 0) for (const x of [22, 30, 214, 222]) g.fillRect(x, y + 3, 2.5, 58);
    if (k % 3 === 1) {
      g.globalAlpha = 0.9;
      g.fillRect(150, y + 6, 62, 52);
      g.globalAlpha = 1;
      g.fillStyle = '#4a3a2a';
      text(158, 46, 9, y + 32);
      g.fillStyle = ink;
    } else text(92, 96, 11, y + 32);
    text(40, 34, 7, y + 32);
    if (k % 2) g.fillRect(12, y + 28, 8, 8);
  }
  const t = toTexture(c);
  t.anisotropy = 8;
  return t;
}
