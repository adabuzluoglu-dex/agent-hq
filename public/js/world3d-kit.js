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

// Leaves for trees and plants: clusters on a transparent card (alpha-tested).
export function leafCard({ seed = 71, size = 512, greens = ['#2f5a24', '#3d6e2b', '#4f8236', '#5f9440', '#6fa04a', '#2a4a20'] } = {}) {
  const r = rng(seed);
  const col = makeCanvas(size);
  const g = col.getContext('2d');
  g.clearRect(0, 0, size, size);
  const c = size / 2;
  // overlapping sprays of leaves: an uneven, leafy outline, but full inside
  // (under the leaves, a shadowed layer of the leaves behind them)
  // (many small sprays, not a few big ones: the outline is lobed and leafy, not a row of discs)
  const sprays = [[c, c, c * 0.3]];
  for (let k = 0; k < 26; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * c * 0.6;
    sprays.push([c + Math.cos(a) * d, c + Math.sin(a) * d, c * (0.11 + r() * 0.13)]);
  }
  for (const [sx, sy, sr] of sprays) {
    const grd = g.createRadialGradient(sx, sy, 0, sx, sy, sr * 0.82);
    grd.addColorStop(0, shade(greens[greens.length - 1], 0.62));
    grd.addColorStop(0.75, shade(greens[0], 0.7));
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(sx, sy, sr * 0.82, 0, Math.PI * 2);
    g.fill();
  }
  for (const [sx, sy, sr] of sprays) {
    const n = Math.round((sr * sr) / 20);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * sr;
      const x = sx + Math.cos(a) * d;
      const y = sy + Math.sin(a) * d;
      const l = 6 + r() * 8;
      const tone = 0.72 + r() * 0.55 - (d / sr) * 0.18;
      g.fillStyle = shade(greens[Math.floor(r() * greens.length)], tone);
      g.beginPath();
      g.ellipse(x, y, l, l * 0.42, r() * Math.PI, 0, Math.PI * 2);
      g.fill();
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
