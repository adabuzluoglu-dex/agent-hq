// The looks to choose from as small worlds in 3D, while the headquarters is in
// 3D: a dungeon, a floating island, a world of blocks… each on its card, made
// the way that look draws things (outlines, ink, blocks, light). With the 2.5D
// hall the cards keep their drawn pictures (ui.js drawLookPreview).
//
// One renderer draws them all, one after the other, onto the cards' canvases.
// A world is still until it's pointed at or picked; then it turns.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeCanvas, rng, roundedBox, toTexture } from './world3d-kit.js';
import { ball, flat, lathe, ring, rod, thick, tube } from './rail3d.js';

const box = (w, h, d, r = 0.04) => roundedBox(w, h, d, r, 3);
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });
const lit = (color, power = 2) => new THREE.MeshStandardMaterial({ color: '#05060a', emissive: color, emissiveIntensity: power });
const cone = (r, h, seg = 40) => new THREE.ConeGeometry(r, h, seg);

// A sky behind a world: colours from top to bottom, and what's painted on it.
function sky(colors, draw) {
  const c = makeCanvas(440, 260);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 260);
  colors.forEach((x, i) => grad.addColorStop(i / Math.max(1, colors.length - 1), x));
  g.fillStyle = grad;
  g.fillRect(0, 0, 440, 260);
  draw?.(g, rng(7));
  return toTexture(c);
}
const stars = (n, colors = ['#fff']) => (g, r) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[i % colors.length];
    g.globalAlpha = 0.35 + r() * 0.65;
    const s = 0.6 + r() * 1.4;
    g.beginPath();
    g.arc(r() * 440, r() * 260, s, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
};

// One of the agents, about 0.8 tall.
function figure(add, x, z, { body, skin, hair, eyes, k = 1 }) {
  add(lathe([[0, 0], [0.17, 0], [0.2, 0.05], [0.19, 0.28], [0.11, 0.42], [0, 0.44]].map(([r, y]) => [r * k, y * k]), 36), body, x, 0, z);
  add(ball(0.17 * k), skin, x, 0.56 * k, z);
  if (hair) add(new THREE.SphereGeometry(0.182 * k, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2.1), hair, x, 0.575 * k, z - 0.012 * k, -0.25);
  for (const s of [-1, 1]) add(ball(0.024 * k), eyes, x + s * 0.06 * k, 0.56 * k, z + 0.158 * k);
}
// An island that floats: grass on top, rock under it.
function island(add, grass, rock, r = 1.75) {
  add(lathe([[0, -0.16], [r * 0.97, -0.16], [r * 1.02, -0.08], [r, 0], [0, 0.01]], 64), grass);
  add(lathe([[0, -1.25], [0.18, -1.2], [0.42, -0.95], [0.95, -0.72], [1.2, -0.42], [r * 0.95, -0.14], [0, -0.14]], 48), rock);
}

// Every look's world: how it is lit, its sky, and what stands in it.
// `add(geometry, material, x, y, z, rx, ry, rz)` gives the mesh.
export const WORLDS = {
  classic: { // stone and torches under the night
    sky: () => sky(['#090d1c', '#1a2036', '#2c2433'], stars(70)), sun: ['#8ea6ff', 0.9], fill: 0.28,
    make(add, light) {
      const stone = std('#6f7382', { roughness: 0.92 });
      const dark = std('#4d5160', { roughness: 0.95 });
      const wood = std('#7a4c28', { roughness: 0.8 });
      const gold = std('#ffc35a', { metalness: 1, roughness: 0.25 });
      add(box(3.5, 0.24, 3.5, 0.08), dark, 0, -0.14, 0);
      for (let i = 0; i < 25; i++) add(box(0.62, 0.08, 0.62, 0.03), (i * 7) % 3 ? stone : dark, -1.32 + (i % 5) * 0.66, 0, -1.32 + Math.floor(i / 5) * 0.66);
      for (const side of [0, 1]) {
        for (let row = 0; row < 5; row++) {
          for (let k = 0; k < 6; k++) {
            if (row === 4 && k % 2) continue;
            const at = -1.45 + k * 0.58 + (row % 2) * 0.05;
            add(box(0.55, 0.32, 0.26, 0.045), (row * 5 + k) % 4 ? stone : dark, side ? -1.6 : at, 0.2 + row * 0.335, side ? at : -1.6, 0, side ? Math.PI / 2 : 0);
          }
        }
      }
      for (const [x, z] of [[0.75, -1.36], [-1.36, 0.75]]) {
        add(rod(0.05, 0.42), wood, x, 0.92, z);
        add(lathe([[0, 0], [0.09, 0.03], [0.1, 0.12], [0.05, 0.25], [0, 0.36]], 20), lit('#ff9a3c', 3.2), x, 1.1, z);
        light('#ff8a35', 5, x * 0.9, 1.3, z * 0.9);
      }
      add(box(0.62, 0.95, 0.03, 0.01), std('#a5333b'), -0.35, 1.05, -1.42);
      add(thick(flat([[0, 0.16], [0.13, 0], [0, -0.16], [-0.13, 0]]), 0.02, 0.01), gold, -0.35, 1.1, -1.38);
      add(box(0.66, 0.32, 0.42, 0.04), wood, 0.85, 0.2, -0.75, 0, -0.35);
      add(box(0.68, 0.1, 0.44, 0.04), gold, 0.85, 0.4, -0.75, 0, -0.35);
      figure(add, 0.25, 0.55, { body: std('#5b3fa8'), skin: std('#e8b48f'), hair: std('#3a2418'), eyes: std('#1a1420'), k: 1.25 });
    },
  },
  cozy: { // a soft island in the sun
    sky: () => sky(['#a9dcff', '#d8efff', '#fff0f7']), sun: ['#ffe9c4', 1.9], fill: 0.5,
    make(add) {
      const cream = std('#fff6ea');
      const pink = std('#f6a9c4');
      const leaf = std('#8fd3a0', { roughness: 0.8 });
      island(add, std('#a9dcb0', { roughness: 0.9 }), std('#c9a78f', { roughness: 0.95 }));
      add(box(1.15, 0.85, 1, 0.18), cream, -0.45, 0.42, -0.45);
      add(lathe([[0, 0], [0.92, 0], [0.95, 0.07], [0.62, 0.42], [0, 0.72]], 48), pink, -0.45, 0.82, -0.45);
      add(box(0.3, 0.52, 0.06, 0.1), std('#b98a68'), -0.3, 0.27, 0.06);
      add(ball(0.11), std('#ffe9a0', { emissive: '#ffd76a', emissiveIntensity: 0.6 }), -0.72, 0.5, 0.02);
      for (const [x, z, k] of [[0.95, -0.6, 1], [1.2, 0.25, 0.7]]) {
        add(rod(0.07 * k, 0.6 * k), std('#b58763'), x, 0.3 * k, z);
        for (const [dx, dy, dz, r] of [[0, 0.8, 0, 0.36], [0.2, 0.66, 0.1, 0.26], [-0.2, 0.68, 0.08, 0.27]]) add(ball(r * k), leaf, x + dx * k, dy * k, z + dz * k);
      }
      for (const [x, y, z, k] of [[-1.5, 1.65, -0.4, 1], [1.45, 1.9, -0.9, 0.8]]) for (const [dx, r] of [[-0.24, 0.17], [0, 0.25], [0.25, 0.18]]) add(ball(r * k), std('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.25 }), x + dx * k, y, z);
      for (const [x, z, c] of [[-1.2, 0.55, '#ffd1e3'], [0.75, 0.85, '#fff0a8'], [-0.7, 1.05, '#d6c6ff']]) add(ball(0.07), std(c), x, 0.06, z);
      figure(add, 0.3, 0.7, { body: std('#9fc8f5'), skin: std('#ffd9c2'), hair: std('#c98a5c'), eyes: std('#4a3040'), k: 1.35 });
    },
  },
  pixel: { // a world of blocks, drawn small and blown up
    pixel: 3, sky: () => sky(['#141028', '#3a2150', '#b84c5c', '#ffb35b']), sun: ['#ffe0a8', 2], fill: 0.6,
    make(add) {
      const cube = (c) => std(c, { roughness: 0.9 });
      const S = 0.24;
      const at = (m, x, y, z, w = 1, h = 1, d = 1) => add(new THREE.BoxGeometry(S * w, S * h, S * d), m, x * S, y * S, z * S);
      const green = cube('#5bb04a');
      const soil = cube('#8a5a3a');
      const grey = cube('#8d90a8');
      const red = cube('#c84c4c');
      at(green, 0, -0.5, 0, 14, 1, 14);
      at(soil, 0, -1.8, 0, 14, 1.6, 14);
      for (const x of [-4.5, 0.5]) {
        at(grey, x, 3, -4, 3, 6, 3);
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) at(grey, x + dx, 6.5, -4 + dz);
        at(red, x, 8, -4, 0.3, 2.2, 0.3);
        at(red, x + 0.9, 8.6, -4, 1.6, 1, 0.3);
      }
      at(grey, -2, 2, -4, 3, 4, 2);
      at(cube('#3a2a3a'), -2, 1.25, -2.9, 1.6, 2.5, 0.3);
      at(soil, 4.6, 1.5, -1, 1, 3, 1);
      at(green, 4.6, 4, -1, 3, 2, 3);
      at(green, 4.6, 5.5, -1, 1, 1, 1);
      // a visitor from the arcade
      ['00100100', '01111110', '11011011', '11111111', '10111101', '00100100'].forEach((row, y) => [...row].forEach((b, x) => b === '1' && add(new THREE.BoxGeometry(0.115, 0.115, 0.115), lit('#5fe8e0', 1.1), -0.95 + (x - 3.5) * 0.115, 2.0 - y * 0.115, 1.0)));
      at(cube('#ffd86b'), -2.4, 4.4 / 3, 3, 1.4, 1.4, 1);
      at(cube('#4a6fd8'), -2.4, 0.4, 3, 1.2, 0.8, 0.8);
      for (const s of [-0.3, 0.3]) at(cube('#141028'), -2.4 + s, 1.6, 3.52, 0.22, 0.3, 0.1);
    },
  },
  space: { // a station by a planet with a ring
    sky: () => sky(['#03050c', '#0a1226', '#0c1830'], stars(150, ['#fff', '#bcd8ff', '#ffe2b8'])), sun: ['#dfeaff', 2.6], fill: 0.3,
    make(add, light) {
      const hull = std('#cfd6e0', { metalness: 0.7, roughness: 0.3 });
      const steel = std('#55637c', { metalness: 0.8, roughness: 0.35 });
      const blue = lit('#6fd0ff', 1.8);
      add(ball(0.72), std('#d98a4e', { roughness: 0.85 }), 1.15, 1.45, -1.3);
      for (const [r, t] of [[1.02, 0.05], [1.2, 0.03]]) add(ring(r, t), std('#e9c79b'), 1.15, 1.45, -1.3, 1.25, 0.35);
      add(lathe([[0, -0.3], [1.1, -0.3], [1.55, -0.12], [1.6, 0], [1.5, 0.04], [0, 0.04]], 64), steel);
      add(ring(1.57, 0.035), blue, 0, -0.03, 0, Math.PI / 2);
      add(new THREE.SphereGeometry(0.72, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2), std('#9fd8ff', { transparent: true, opacity: 0.32, roughness: 0.05, depthWrite: false }), -0.45, 0.04, -0.1);
      add(ring(0.72, 0.045), hull, -0.45, 0.06, -0.1, Math.PI / 2);
      figure(add, -0.45, 0, { body: std('#ff9a4d'), skin: std('#f2c4a2'), hair: std('#2a2a33'), eyes: std('#111'), k: 0.85 });
      add(lathe([[0, 0], [0.2, 0], [0.27, 0.35], [0.24, 0.8], [0.1, 1.12], [0, 1.18]], 40), std('#f3f6fb', { roughness: 0.3 }), 0.72, 0.2, 0.45);
      add(cone(0.13, 0.25), std('#ff6a45'), 0.72, 1.32, 0.45);
      add(ball(0.09), blue, 0.72, 0.85, 0.68);
      for (let k = 0; k < 3; k++) add(box(0.05, 0.4, 0.3, 0.02), std('#ff6a45'), 0.72 + Math.sin(k * 2.1) * 0.29, 0.28, 0.45 + Math.cos(k * 2.1) * 0.29, 0, k * 2.1 + Math.PI / 2);
      for (const s of [-1, 1]) {
        add(box(0.95, 0.03, 0.42, 0.01), std('#1f3f8a', { metalness: 0.6, roughness: 0.2 }), -0.45 + s * 1.75, 0.55, -0.95);
        add(rod(0.03, 0.9), hull, -0.45 + s * 0.95, 0.55, -0.95, 0, 0, Math.PI / 2);
      }
      light('#6fd0ff', 3, -0.4, 0.9, 0.9);
    },
  },
  sketch: { // ink on white, on a notebook's page
    ink: '#3a3e52', sky: () => sky(['#fbf7ec', '#f3ecdb'], (g) => {
      g.strokeStyle = '#a9c4e8';
      for (let y = 20; y < 260; y += 18) g.strokeRect(-2, y, 444, 0.01);
      g.strokeStyle = '#e6a0a0';
      g.strokeRect(46, -2, 0.01, 264);
    }), sun: ['#ffffff', 1.5], fill: 1.25,
    make(add) {
      const white = std('#fffdf6', { roughness: 1 });
      const wash = (c) => std(c, { roughness: 1 });
      add(box(3.4, 0.16, 2.9, 0.03), white, 0, -0.1, 0);
      add(box(3.5, 0.05, 3.0, 0.02), wash('#7aa0d8'), 0, -0.2, 0);
      for (let i = 0; i < 9; i++) add(ring(0.1, 0.018), wash('#8a8fa3'), -1.7, -0.06, -1.2 + i * 0.3);
      add(box(1.1, 0.8, 0.9, 0.01), white, -0.35, 0.4, -0.4);
      add(cone(0.92, 0.65, 4), wash('#f0c4bd'), -0.35, 1.12, -0.4, 0, Math.PI / 4);
      add(box(0.26, 0.46, 0.04, 0.01), wash('#cfdcf0'), -0.2, 0.23, 0.07);
      add(box(0.24, 0.22, 0.04, 0.01), wash('#cfdcf0'), -0.65, 0.48, 0.07);
      add(cone(0.36, 0.7, 10), wash('#d5e6d2'), 0.75, 0.72, -0.65);
      add(new THREE.CylinderGeometry(0.06, 0.06, 0.4, 10), white, 0.75, 0.2, -0.65);
      // the pencil that drew it
      const p = [0.95, 0.42, 0.75];
      add(new THREE.CylinderGeometry(0.09, 0.09, 1.3, 6), wash('#f5cf6a'), p[0] + 0.3, p[1] + 0.42, p[2], 0, 0, -0.62);
      add(new THREE.ConeGeometry(0.09, 0.24, 6), wash('#f0dcc0'), p[0] - 0.148, p[1] - 0.207, p[2], 0, 0, Math.PI - 0.62);
      figure(add, 0.05, 0.75, { body: wash('#e9b8b8'), skin: white, eyes: std('#3a3e52'), k: 1.25 });
    },
  },
  cartoon: { // flat bright colours, thick outlines
    toon: true, sky: () => sky(['#47bfff', '#a6e2ff', '#d9f5ff'], (g) => {
      g.fillStyle = '#ffe14d';
      g.strokeStyle = '#16121c';
      g.lineWidth = 4;
      g.beginPath();
      g.arc(342, 52, 27, 0, 7);
      g.fill();
      g.stroke();
    }), sun: ['#ffffff', 2.6], fill: 1.1,
    make(add) {
      island(add, std('#54c843'), std('#b9743a'));
      add(box(0.95, 1.15, 0.85, 0.05), std('#ff5a5f'), -0.65, 0.57, -0.4);
      add(cone(0.85, 0.65, 4), std('#3b6fe0'), -0.65, 1.46, -0.4, 0, Math.PI / 4);
      add(box(0.8, 0.8, 0.8, 0.05), std('#ffd23f'), 0.35, 0.4, -0.65);
      add(box(0.96, 0.14, 0.96, 0.05), std('#3bceac'), 0.35, 0.86, -0.65);
      add(box(0.28, 0.5, 0.06, 0.02), std('#ffffff'), -0.65, 0.25, 0.04);
      add(box(0.3, 0.26, 0.06, 0.02), std('#bff0ff'), 0.35, 0.45, -0.24);
      add(rod(0.09, 0.6), std('#a0612f'), 1.2, 0.3, -0.05);
      add(ball(0.42), std('#2fae4a'), 1.2, 0.88, -0.05);
      figure(add, 0.25, 0.65, { body: std('#ff8a2a'), skin: std('#ffd0a8'), hair: std('#5a2f1a'), eyes: std('#16121c'), k: 1.4 });
    },
  },
  hologram: { // nothing but light
    holo: true, sky: () => sky(['#02131a', '#04222d'], (g) => {
      g.strokeStyle = 'rgba(63,224,255,0.25)';
      for (let i = -14; i <= 14; i++) {
        g.beginPath();
        g.moveTo(220 + i * 12, 120);
        g.lineTo(220 + i * 70, 262);
        g.stroke();
      }
      for (let y = 124, d = 5; y < 262; y += d, d *= 1.32) g.strokeRect(-2, y, 444, 0.01);
    }), sun: ['#7ff0ff', 0.6], fill: 0.4,
    make(add) {
      add(lathe([[0, -0.35], [1.2, -0.35], [1.35, -0.25], [1.3, -0.15], [0, -0.15]], 56), { solid: std('#12303c', { metalness: 0.8, roughness: 0.3 }) });
      for (const r of [0.7, 1.05, 1.3]) add(ring(r, 0.018), { solid: lit('#3fe0ff', 2.4) }, 0, -0.13, 0, Math.PI / 2);
      for (const [x, z, w, h] of [[-0.55, -0.45, 0.6, 1.5], [0.25, -0.6, 0.55, 1.05], [-0.7, 0.4, 0.45, 0.7], [0.75, 0.05, 0.5, 1.9]]) add(new THREE.BoxGeometry(w, h, w, 2, Math.round(h / 0.22), 2), null, x, h / 2, z);
      add(new THREE.OctahedronGeometry(0.24), null, 0, 1.75, 0);
      add(new THREE.SphereGeometry(0.16, 12, 8), null, 0.05, 0.72, 0.55);
      add(new THREE.ConeGeometry(0.24, 0.55, 12, 3), null, 0.05, 0.28, 0.55);
    },
  },
  cyber: { // neon on wet streets
    rain: true, sky: () => sky(['#07040f', '#2a0f4a', '#6a1a6c'], (g, r) => {
      for (let x = 0; x < 440; x += 22) {
        const h = 60 + r() * 110;
        g.fillStyle = '#0b0618';
        g.fillRect(x, 260 - h, 20, h);
        for (let i = 0; i < 9; i++) {
          g.fillStyle = r() > 0.5 ? '#ff4fd8' : '#38f2ff';
          g.globalAlpha = 0.55;
          g.fillRect(x + 3 + Math.floor(r() * 4) * 4, 266 - h + Math.floor(r() * (h / 8)) * 8, 2.4, 3.4);
        }
        g.globalAlpha = 1;
      }
    }), sun: ['#9a7cff', 0.9], fill: 0.35,
    make(add, light) {
      const wall = std('#1d1830', { metalness: 0.5, roughness: 0.4 });
      const pink = lit('#ff3fd0', 2.6);
      const cyan = lit('#38f2ff', 2.2);
      add(box(3.5, 0.18, 3.5, 0.05), std('#120e20', { metalness: 0.9, roughness: 0.16 }), 0, -0.1, 0);
      const towers = [[-1.05, -0.85, 0.85, 2.1], [0, -1.15, 0.8, 1.5], [1.1, -0.8, 0.9, 2.45], [-1.2, 0.45, 0.65, 1.1]];
      towers.forEach(([x, z, w, h], i) => {
        add(box(w, h, w, 0.03), wall, x, h / 2, z);
        const m = i % 2 ? cyan : pink;
        for (const s of [-1, 1]) add(box(0.03, h * 0.94, 0.03, 0.01), m, x + s * (w / 2 + 0.005), h / 2, z + w / 2 + 0.005);
        const r = rng(i + 3);
        for (let k = 0; k < h * 9; k++) add(box(0.09, 0.06, 0.02, 0.004), r() > 0.4 ? lit('#ffd9a0', 1.3) : m, x + (Math.floor(r() * 4) - 1.5) * w * 0.2, 0.25 + Math.floor(r() * (h / 0.17 - 2)) * 0.17, z + w / 2 + 0.01);
      });
      add(box(0.12, 0.85, 0.34, 0.03), wall, 0.55, 1.45, -0.4);
      add(tube([[0.63, 1.75, -0.4], [0.63, 1.5, -0.3], [0.63, 1.35, -0.5], [0.63, 1.12, -0.4]], 0.025), pink);
      add(ring(0.26, 0.03), cyan, 0, 1.75, -0.72);
      add(box(0.62, 0.13, 0.28, 0.06), std('#3a2d66', { metalness: 0.8, roughness: 0.25 }), -0.35, 1.32, 0.75, 0, 0.3);
      add(box(0.34, 0.1, 0.24, 0.05), cyan, -0.35, 1.42, 0.75, 0, 0.3);
      add(box(0.5, 0.02, 0.2, 0.005), pink, -0.35, 1.24, 0.75, 0, 0.3);
      figure(add, 0.45, 0.65, { body: std('#2b2350', { roughness: 0.35 }), skin: std('#d9a184'), hair: std('#ff4fd8'), eyes: cyan, k: 1.2 });
      add(box(0.3, 0.07, 0.06, 0.02), cyan, 0.45, 0.68, 0.84);
      light('#ff3fd0', 6, -1.1, 0.9, 0.9);
      light('#38f2ff', 6, 1.4, 0.9, 0.8);
    },
  },
};

export class Looks3D {
  constructor() {
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.cards = [];
    this.frame = 0;
  }

  // Draws the world of every card in the window, one a frame.
  open(root) {
    this.close();
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    this.renderer = r;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    const pmrem = new THREE.PMREMGenerator(r);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.cards = [...root.querySelectorAll('[data-preview]')].filter((c) => WORLDS[c.dataset.preview]).map((canvas) => ({ canvas, card: canvas.closest('button'), id: canvas.dataset.preview, angle: -0.5, speed: 0 }));
    this.last = performance.now();
    this.frame = requestAnimationFrame((t) => this.step(t));
  }

  world(id) {
    const W = WORLDS[id];
    const scene = new THREE.Scene();
    scene.background = W.sky();
    scene.environment = this.env;
    scene.environmentIntensity = W.fill * 0.6;
    const sun = new THREE.DirectionalLight(W.sun[0], W.sun[1]);
    sun.position.set(-2.6, 5, 3.4);
    sun.castShadow = !W.holo;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 12 });
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    scene.add(sun);
    // (toon surfaces take no light from the room: without this their shadows are black)
    if (W.toon) scene.add(new THREE.AmbientLight('#cfe0ff', 1.5));
    const group = new THREE.Group();
    scene.add(group);
    const lines = W.ink || W.toon ? new THREE.MeshBasicMaterial({ color: W.ink || '#16121c', side: THREE.BackSide }) : null;
    if (lines) {
      // (an outline: the thing again, a little larger, seen from inside)
      const width = W.toon ? 0.032 : 0.013;
      lines.onBeforeCompile = (s) => {
        s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normalize(normal) * ${width};`);
      };
    }
    const steps = W.toon ? new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat) : null;
    if (steps) steps.needsUpdate = true;
    const beam = W.holo ? new THREE.MeshBasicMaterial({ color: '#1fb8dc', transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }) : null;
    const wire = W.holo ? new THREE.LineBasicMaterial({ color: '#7ff0ff', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending }) : null;
    const toons = new Map();
    const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      let m = mat?.solid || mat;
      if (W.holo && !m) m = beam;
      if (W.toon) {
        if (!toons.has(m)) toons.set(m, new THREE.MeshToonMaterial({ color: m.color, gradientMap: steps }));
        m = toons.get(m);
      }
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = m !== beam && !m.transparent;
      mesh.receiveShadow = m !== beam;
      group.add(mesh);
      if (lines) mesh.add(new THREE.Mesh(geo, lines));
      if (W.holo && m === beam) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 1), wire));
      return mesh;
    };
    W.make(add, (color, power, x, y, z) => {
      const l = new THREE.PointLight(color, power, 6, 1.8);
      l.position.set(x, y, z);
      group.add(l);
    });
    if (W.rain) {
      const r = rng(5);
      const p = [];
      for (let i = 0; i < 130; i++) {
        const [x, y, z] = [(r() - 0.5) * 5, r() * 3.4 - 0.2, (r() - 0.5) * 5];
        p.push(x, y, z, x + 0.015, y + 0.17, z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#a0e1ff', transparent: true, opacity: 0.38 })));
    }
    const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 40);
    camera.position.set(0, 3.3, 7.4);
    camera.lookAt(0, 0.62, 0);
    return { W, scene, group, camera };
  }

  draw(c) {
    c.world ||= this.world(c.id);
    const { W, scene, group, camera } = c.world;
    const css = [c.canvas.clientWidth || 220, c.canvas.clientHeight || 150];
    const k = Math.min(2, window.devicePixelRatio || 1) * (c.canvas.currentCSSZoom || 1);
    const [w, h] = css.map((x) => Math.max(8, Math.round(x * k)));
    const [rw, rh] = W.pixel ? css.map((x) => Math.max(8, Math.round(x / W.pixel))) : [w, h];
    if (c.canvas.width !== w || c.canvas.height !== h) Object.assign(c.canvas, { width: w, height: h });
    this.renderer.setSize(rw, rh, false);
    camera.aspect = rw / rh;
    // (the sky fills the card without being stretched)
    const wide = (rw / rh) / (440 / 260);
    scene.background.repeat.set(Math.min(1, wide), Math.min(1, 1 / wide));
    scene.background.offset.set((1 - scene.background.repeat.x) / 2, (1 - scene.background.repeat.y) / 2);
    camera.updateProjectionMatrix();
    group.rotation.y = c.angle;
    this.renderer.render(scene, camera);
    const g = c.canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = !W.pixel;
    g.drawImage(this.renderer.domElement, 0, 0, w, h);
    c.drawn = `${w}x${h}`;
  }

  step(now) {
    this.frame = requestAnimationFrame((t) => this.step(t));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const waiting = this.cards.find((c) => !c.drawn);
    if (waiting) return this.draw(waiting);
    for (const c of this.cards) {
      const live = !this.calm.matches && (c.card.matches(':hover, :focus-visible') || c.card.classList.contains('on'));
      c.speed += ((live ? 0.55 : 0) - c.speed) * Math.min(1, dt * 4);
      if (c.speed < 0.004) {
        c.speed = 0;
        const k = Math.min(2, window.devicePixelRatio || 1) * (c.canvas.currentCSSZoom || 1);
        // (the window changed its size: drawn again)
        if (c.drawn !== `${Math.max(8, Math.round((c.canvas.clientWidth || 220) * k))}x${Math.max(8, Math.round((c.canvas.clientHeight || 150) * k))}`) this.draw(c);
        continue;
      }
      c.angle += c.speed * dt;
      this.draw(c);
    }
  }

  close() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const gone = new Set();
    for (const { world } of this.cards) {
      world?.scene.background?.dispose();
      world?.scene.traverse((o) => {
        for (const x of [o.geometry, o.material, o.material?.gradientMap, o.shadow]) if (x?.dispose && !gone.has(x)) gone.add(x) && x.dispose();
      });
    }
    this.cards = [];
    this.env?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss(); // (browsers allow only so many)
    this.renderer = null;
    this.env = null;
  }
}
