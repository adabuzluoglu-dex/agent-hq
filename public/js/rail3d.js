// The places on the rail as small 3D things, while the headquarters is in 3D:
// a cup for the trophies, a globe for Local Web, gold for the Money engine…
// The buttons stay what they are (names, counters, keyboard, screen readers);
// only the picture in them changes, and without 3D the line icons are back.
//
// One small renderer draws them all, one after the other, onto a canvas in
// each button. A thing is drawn once and then only while it turns (pointed at,
// or its place just opened), so the rail costs nothing while it's still.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { lathe as spun, roundedBox, roundedCylinder } from './world3d-kit.js';

const TURN = 0.95; // seconds for a whole turn
const REST = -0.42; // how a thing stands: a little to the side

// ---------- materials ----------
const paint = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, ...o });
const metal = (color, roughness = 0.22) => new THREE.MeshStandardMaterial({ color, metalness: 1, roughness });
const lit = (color, power = 1.6) => new THREE.MeshStandardMaterial({ color: '#05070a', emissive: color, emissiveIntensity: power, roughness: 0.4 });

function palette() {
  return {
    white: paint('#eef1f5'), dark: paint('#262d38'), blue: paint('#2f7df0'), sky: paint('#7fc0ff'), teal: paint('#1fae9c'), green: paint('#37a866'),
    red: paint('#df4b46'), orange: paint('#ee8a33'), yellow: paint('#f2c14a'), purple: paint('#8359e0'), paper: paint('#f7f1e4', { roughness: 0.7, clearcoat: 0 }),
    wood: paint('#a9713f', { roughness: 0.5 }), gold: metal('#ffc65a', 0.2), silver: metal('#dbe2ea', 0.2), steel: metal('#8b98a8', 0.32),
    glow: lit('#55c8ff'), glowGreen: lit('#4fe08e'), glowWarm: lit('#ffc46b'),
    glass: paint('#9fe6da', { transparent: true, opacity: 0.42, roughness: 0.05, depthWrite: false }),
  };
}

// ---------- shapes ----------
export const flat = (points) => {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
};
export const thick = (shape, depth = 0.24, bevel = 0.07) => {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 28 });
  g.translate(0, 0, -depth / 2);
  return g;
};
export const tube = (points, r, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed), 48, r, 14, closed);
// (a profile told from the top down would be inside out)
export const lathe = (profile, seg) => spun(profile[0][1] > profile.at(-1)[1] ? [...profile].reverse() : profile, seg);
export const ball = (r) => new THREE.SphereGeometry(r, 40, 28);
export const rod = (r, h) => roundedCylinder(r, h, Math.min(0.04, r / 2), 36);
export const ring = (r, t) => new THREE.TorusGeometry(r, t, 16, 56);
function shieldShape(k) {
  const s = new THREE.Shape();
  s.moveTo(0, 0.95 * k);
  s.quadraticCurveTo(0.4 * k, 0.74 * k, 0.76 * k, 0.7 * k);
  s.quadraticCurveTo(0.84 * k, -0.45 * k, 0, -0.95 * k);
  s.quadraticCurveTo(-0.84 * k, -0.45 * k, -0.76 * k, 0.7 * k);
  s.quadraticCurveTo(-0.4 * k, 0.74 * k, 0, 0.95 * k);
  return s;
}

// Every place: what stands for it, about two units tall round the middle.
// `add(geometry, material, x, y, z, rx, ry, rz)`
export const THINGS3D = {
  team(add, M) { // three people
    for (const [x, z, k, m] of [[-0.62, -0.25, 0.8, M.sky], [0.62, -0.25, 0.8, M.sky], [0, 0.25, 1, M.blue]]) {
      add(ball(0.3 * k), M.white, x, 0.5 * k, z);
      add(lathe([[0, 0.14], [0.2, 0.12], [0.4, -0.04], [0.47, -0.32], [0.47, -0.7], [0.42, -0.78], [0, -0.78]].map(([r, y]) => [r * k, y * k]), 40), m, x, 0, z);
    }
  },
  chat(add, M) { // two bubbles
    add(roundedBox(1.5, 1.02, 0.4, 0.2, 6), M.blue, -0.12, 0.28, 0);
    add(thick(flat([[-0.55, -0.15], [-0.05, -0.15], [-0.62, -0.62]]), 0.18, 0.05), M.blue);
    for (const x of [-0.5, -0.12, 0.26]) add(ball(0.1), M.white, x, 0.28, 0.2);
    add(roundedBox(0.95, 0.62, 0.34, 0.16, 6), M.white, 0.45, -0.5, 0.26);
  },
  web(add, M) { // a globe
    add(ball(0.8), M.blue);
    for (const [r, y] of [[0.81, 0], [0.7, 0.42], [0.7, -0.42]]) add(ring(r, 0.03), M.white, 0, y, 0, Math.PI / 2);
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) add(ring(0.81, 0.03), M.white, 0, 0, 0, 0, a);
  },
  accounts(add, M) { // a card with a face on it
    add(roundedBox(1.75, 1.2, 0.16, 0.07, 5), M.white);
    add(roundedBox(1.75, 0.26, 0.17, 0.06, 5), M.teal, 0, 0.47, 0.01);
    add(ball(0.17), M.blue, -0.45, 0.08, 0.1);
    add(new THREE.SphereGeometry(0.28, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.blue, -0.45, -0.42, 0.06);
    for (const [y, w] of [[0.05, 0.7], [-0.15, 0.7], [-0.35, 0.45]]) add(roundedBox(w, 0.09, 0.06, 0.03, 3), M.steel, 0.1 + w / 2, y, 0.09);
  },
  localai(add, M) { // a chip with a lit heart
    add(roundedBox(1.25, 1.25, 0.26, 0.09, 5), M.dark);
    for (const k of [-0.4, -0.13, 0.13, 0.4]) {
      for (const s of [-1, 1]) {
        add(roundedBox(0.24, 0.1, 0.08, 0.03, 3), M.gold, s * 0.72, k, 0);
        add(roundedBox(0.1, 0.24, 0.08, 0.03, 3), M.gold, k, s * 0.72, 0);
      }
    }
    add(roundedBox(0.62, 0.62, 0.16, 0.06, 4), M.glow, 0, 0, 0.1);
  },
  live(add, M) { // a dish that listens
    add(lathe([[0, -0.3], [0.35, -0.24], [0.65, -0.06], [0.84, 0.2], [0.8, 0.22], [0.6, 0], [0.33, -0.16], [0, -0.2]], 56), M.white, 0, 0.22, 0, 0.85);
    add(rod(0.035, 0.62), M.steel, 0, 0.42, 0.25, 0.85);
    add(ball(0.12), M.red, 0, 0.62, 0.48);
    add(rod(0.09, 0.62), M.steel, 0, -0.42, -0.14);
    add(rod(0.44, 0.16), M.dark, 0, -0.78, -0.1);
  },
  results(add, M) { // an open box with papers
    add(roundedBox(1.6, 0.12, 1.05, 0.05, 4), M.blue, 0, -0.62, 0);
    for (const s of [-1, 1]) add(roundedBox(0.12, 0.66, 1.05, 0.05, 4), M.blue, s * 0.74, -0.35, 0);
    add(roundedBox(1.6, 0.66, 0.12, 0.05, 4), M.blue, 0, -0.35, -0.47);
    add(roundedBox(1.6, 0.42, 0.12, 0.05, 4), M.blue, 0, -0.47, 0.47);
    add(roundedBox(1.1, 1.25, 0.05, 0.02, 2), M.white, -0.06, 0.18, -0.2, 0, 0, 0.07);
    add(roundedBox(1.1, 1.1, 0.05, 0.02, 2), M.paper, 0.08, 0.02, 0.06, 0, 0, -0.06);
    for (const y of [0.32, 0.14]) add(roundedBox(0.72, 0.07, 0.03, 0.012, 2), M.steel, 0.1, y, 0.1, 0, 0, -0.06);
  },
  questlog(add, M) { // a clipboard, ticked
    add(roundedBox(1.3, 1.75, 0.14, 0.06, 4), M.wood);
    add(roundedBox(1.08, 1.45, 0.05, 0.02, 2), M.paper, 0, -0.07, 0.09);
    add(roundedBox(0.56, 0.22, 0.2, 0.07, 4), M.silver, 0, 0.8, 0.06);
    for (const y of [0.35, -0.05, -0.45]) {
      add(roundedBox(0.5, 0.08, 0.04, 0.015, 2), M.steel, 0.2, y, 0.12);
      add(tube([[-0.42, y + 0.02, 0.14], [-0.34, y - 0.07, 0.14], [-0.2, y + 0.11, 0.14]], 0.035), M.green);
    }
  },
  missions(add, M) { // a target with an arrow in it
    for (const [r, z, m] of [[0.86, 0, M.red], [0.64, 0.05, M.white], [0.42, 0.1, M.red], [0.2, 0.15, M.white]]) add(rod(r, 0.16), m, 0, 0, z, Math.PI / 2);
    add(rod(0.045, 1.0), M.wood, 0.28, 0.3, 0.55, 0.95, 0, -0.6);
    for (const a of [0, Math.PI / 2]) add(roundedBox(0.03, 0.28, 0.24, 0.012, 2), M.blue, 0.5, 0.56, 0.86, 0.95, a, -0.6);
  },
  research(add, M) { // a flask
    add(lathe([[0, -0.85], [0.7, -0.85], [0.78, -0.76], [0.74, -0.62], [0.24, 0.24], [0.2, 0.36], [0.2, 0.8], [0.27, 0.86], [0.27, 0.92], [0.18, 0.92]], 56), M.glass);
    add(lathe([[0, -0.8], [0.66, -0.8], [0.7, -0.72], [0.42, -0.2], [0, -0.2]], 56), M.teal);
    for (const [x, y, r] of [[0.12, 0.05, 0.09], [-0.08, 0.26, 0.06], [0.04, 0.5, 0.045]]) add(ball(r), M.glowGreen, x, y, 0);
    add(rod(0.2, 0.2), M.wood, 0, 0.98, 0);
  },
  engine(add, M) { // gold coins
    for (let i = 0; i < 4; i++) add(rod(0.52, 0.17), M.gold, -0.34 + (i % 2) * 0.05, -0.74 + i * 0.185, -0.15);
    add(rod(0.62, 0.16), M.gold, 0.3, 0.02, 0.38, Math.PI / 2, 0, 0);
    add(ring(0.5, 0.035), M.gold, 0.3, 0.02, 0.47);
    const s = 0.26;
    add(tube([[0.3 + s * 0.8, 0.02 + s * 0.75, 0.48], [0.3, 0.02 + s * 1.05, 0.48], [0.3 - s * 0.8, 0.02 + s * 0.55, 0.48], [0.3, 0.02, 0.48], [0.3 + s * 0.8, 0.02 - s * 0.55, 0.48], [0.3, 0.02 - s * 1.05, 0.48], [0.3 - s * 0.8, 0.02 - s * 0.75, 0.48]], 0.05), M.wood);
    add(rod(0.04, 0.8), M.wood, 0.3, 0.02, 0.48);
  },
  training(add, M) { // a graduate's cap
    add(lathe([[0, 0.12], [0.5, 0.12], [0.54, 0.02], [0.52, -0.38], [0.46, -0.42], [0, -0.42]], 48), M.dark, 0, -0.12, 0);
    add(roundedBox(1.45, 0.1, 1.45, 0.04, 3), M.dark, 0, 0.12, 0, 0, Math.PI / 4);
    add(ball(0.09), M.gold, 0, 0.2, 0);
    add(tube([[0, 0.2, 0], [0.4, 0.22, 0.4], [0.62, 0.06, 0.62], [0.64, -0.4, 0.64]], 0.03), M.gold);
    add(lathe([[0, 0.14], [0.06, 0.1], [0.12, -0.18], [0, -0.18]], 24), M.gold, 0.64, -0.5, 0.64);
  },
  usage(add, M) { // a line that climbs
    add(roundedBox(1.75, 0.14, 0.6, 0.05, 4), M.dark, 0, -0.75, 0);
    add(roundedBox(1.75, 1.35, 0.08, 0.03, 3), M.white, 0, -0.02, -0.24);
    const p = [[-0.66, -0.42, 0], [-0.24, 0.02, 0], [0.14, -0.14, 0], [0.62, 0.48, 0]];
    for (let i = 0; i < 3; i++) add(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(...p[i]), new THREE.Vector3(...p[i + 1])), 1, 0.06, 16), M.blue);
    for (const q of p) add(ball(0.13), M.orange, ...q);
  },
  library(add, M) { // books, one leaning
    const book = (w, h, m, x, y, rz = 0) => {
      add(roundedBox(w, h, 0.95, 0.05, 4), m, x, y, 0, 0, 0, rz);
      add(roundedBox(w * 0.66, h * 0.94, 0.95, 0.01, 1), M.paper, x, y, -0.04, 0, 0, rz);
      for (const k of [0.3, -0.3]) add(roundedBox(w + 0.02, 0.05, 0.5, 0.01, 1), M.gold, x - Math.sin(rz) * h * k, y + Math.cos(rz) * h * k, 0.24, 0, 0, rz);
    };
    book(0.36, 1.6, M.red, -0.62, -0.02);
    book(0.34, 1.4, M.green, -0.24, -0.12);
    book(0.36, 1.55, M.blue, 0.13, -0.045);
    book(0.32, 1.45, M.yellow, 0.66, -0.12, 0.24);
  },
  records(add, M) { // columns
    add(roundedBox(1.8, 0.12, 0.75, 0.05, 4), M.dark, 0, -0.8, 0);
    for (const [x, h, m] of [[-0.57, 0.7, M.sky], [-0.19, 1.15, M.blue], [0.19, 0.9, M.teal], [0.57, 1.55, M.orange]]) add(roundedBox(0.3, h, 0.42, 0.07, 4), m, x, -0.74 + h / 2, 0);
  },
  trophies(add, M) { // a cup
    add(lathe([[0, -0.12], [0.1, -0.1], [0.3, 0.02], [0.48, 0.3], [0.54, 0.84], [0.58, 0.88], [0.52, 0.9], [0.47, 0.84], [0.4, 0.34], [0.2, 0.1], [0, 0.06]], 56), M.gold);
    for (const s of [-1, 1]) add(tube([[s * 0.5, 0.7, 0], [s * 0.82, 0.68, 0], [s * 0.8, 0.32, 0], [s * 0.4, 0.14, 0]], 0.055), M.gold);
    add(lathe([[0, 0], [0.09, 0], [0.07, -0.2], [0.12, -0.36], [0.3, -0.44], [0, -0.44]], 40), M.gold, 0, -0.08, 0);
    add(roundedBox(0.74, 0.32, 0.74, 0.06, 4), M.dark, 0, -0.68, 0);
    add(roundedBox(0.4, 0.14, 0.03, 0.01, 2), M.gold, 0, -0.68, 0.38);
  },
  bunker(add, M) { // a shield
    add(thick(shieldShape(0.9), 0.16), M.steel);
    add(thick(shieldShape(0.68), 0.16), M.green, 0, 0, 0.1);
    add(tube([[-0.28, 0.02, 0.28], [-0.07, -0.2, 0.28], [0.32, 0.28, 0.28]], 0.065), M.white);
  },
  connections(add, M) { // a plug and its cable
    add(roundedBox(0.86, 0.74, 0.62, 0.17, 6), M.white, 0, 0.08, 0);
    for (const s of [-1, 1]) add(roundedBox(0.11, 0.48, 0.2, 0.04, 3), M.gold, s * 0.22, 0.64, 0);
    add(rod(0.17, 0.26), M.dark, 0, -0.38, 0);
    add(tube([[0, -0.45, 0], [0, -0.74, 0], [0.32, -0.88, 0], [0.62, -0.66, 0], [0.86, -0.72, 0]], 0.075), M.dark);
  },
  upgrade(add, M) { // a bolt
    add(thick(flat([[0.24, 0.95], [-0.56, -0.12], [-0.06, -0.12], [-0.24, -0.95], [0.56, 0.2], [0.06, 0.2]]), 0.26, 0.08), M.yellow);
  },
  terminal(add, M) { // a small computer
    add(roundedBox(1.7, 1.2, 0.22, 0.08, 5), M.dark, 0, 0.2, 0);
    add(roundedBox(1.5, 1.0, 0.05, 0.02, 2), M.steel, 0, 0.2, 0.1);
    add(roundedBox(1.44, 0.94, 0.05, 0.02, 2), new THREE.MeshStandardMaterial({ color: '#0a1018', roughness: 0.25 }), 0, 0.2, 0.12);
    for (const [a, b] of [[[-0.5, 0.42], [-0.26, 0.24]], [[-0.26, 0.24], [-0.5, 0.06]]]) add(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(...a, 0.17), new THREE.Vector3(...b, 0.17)), 1, 0.05, 14), M.glowGreen);
    add(roundedBox(0.42, 0.09, 0.04, 0.02, 2), M.glowGreen, 0.08, 0.05, 0.16);
    add(rod(0.09, 0.34), M.steel, 0, -0.52, 0);
    add(roundedBox(0.8, 0.09, 0.5, 0.04, 3), M.steel, 0, -0.7, 0);
  },
  server(add, M) { // three units on top of each other
    for (const [y, m] of [[0.56, M.glowGreen], [0, M.glow], [-0.56, M.glowGreen]]) {
      add(roundedBox(1.55, 0.48, 1.0, 0.08, 5), M.dark, 0, y, 0);
      add(roundedBox(1.4, 0.34, 0.04, 0.015, 2), M.steel, 0, y, 0.5);
      for (const x of [-0.52, -0.34]) add(ball(0.065), m, x, y, 0.53);
      for (const x of [0.1, 0.25, 0.4, 0.55]) add(roundedBox(0.06, 0.22, 0.03, 0.01, 2), M.dark, x, y, 0.52);
    }
  },
};

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Rail3D {
  constructor(rail) {
    this.rail = rail;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.items = [];
    this.on = false;
    this.point = (e) => {
      const it = this.items.find((x) => x.button === e.target.closest?.('button'));
      if (it && !(e.relatedTarget && it.button.contains(e.relatedTarget))) this.turn(it);
    };
  }

  // Draws every place; the line icons go only once their 3D ones are there.
  show() {
    if (this.on) return;
    this.on = true;
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    this.renderer = r;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.domElement.addEventListener('webglcontextlost', () => this.hide());
    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(r);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.03).texture;
    this.scene.environmentIntensity = 0.42;
    room.dispose();
    pmrem.dispose();
    for (const [x, y, z, color, power] of [[-2.2, 3.4, 3.2, '#fff0dc', 2.1], [2.6, 1.6, -2.4, '#cfe2ff', 2]]) {
      const l = new THREE.DirectionalLight(color, power);
      l.position.set(x, y, z);
      this.scene.add(l);
    }
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
    this.camera.position.set(0, 1.55, 5.6);
    this.camera.lookAt(0, 0, 0);
    this.mats = palette();
    this.items = [...this.rail.querySelectorAll('[data-tool]')].filter((b) => THINGS3D[b.dataset.tool]).map((button) => {
      const canvas = document.createElement('canvas');
      canvas.className = 'ni3d';
      const group = new THREE.Group();
      THINGS3D[button.dataset.tool]((geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        group.add(m);
      }, this.mats);
      group.visible = false;
      this.scene.add(group);
      button.querySelector('.ni').append(canvas);
      return { button, canvas, group, t: 1, open: button.classList.contains('active') };
    });
    this.rail.dataset.rail3d = '';
    this.fit();
    this.sized = new ResizeObserver(() => this.fit());
    if (this.items[0]) this.sized.observe(this.items[0].canvas);
    // a place that opens turns once
    this.watch = new MutationObserver((list) => {
      for (const { target } of list) {
        const it = this.items.find((x) => x.button === target);
        const open = target.classList.contains('active');
        if (!it || it.open === open) continue;
        it.open = open;
        if (open) this.turn(it);
      }
    });
    this.watch.observe(this.rail, { subtree: true, attributes: true, attributeFilter: ['class'] });
    this.rail.addEventListener('pointerover', this.point);
    this.rail.addEventListener('focusin', this.point);
  }

  // The canvases as sharp as the screen (also after a zoom or on a phone's rail).
  fit() {
    const css = this.items[0]?.canvas.clientWidth || 34;
    const size = Math.max(24, Math.round(css * Math.min(3, window.devicePixelRatio || 1)));
    if (size === this.size) return;
    this.size = size;
    this.renderer.setSize(size, size, false);
    for (const it of this.items) {
      it.canvas.width = size;
      it.canvas.height = size;
      this.draw(it);
    }
  }

  draw(it) {
    it.group.rotation.y = REST + ease(it.t) * Math.PI * 2;
    it.group.position.y = Math.sin(Math.PI * it.t) * 0.12;
    it.group.visible = true;
    this.renderer.render(this.scene, this.camera);
    it.group.visible = false;
    const g = it.canvas.getContext('2d');
    g.clearRect(0, 0, this.size, this.size);
    g.drawImage(this.renderer.domElement, 0, 0);
  }

  turn(it) {
    if (this.calm.matches || it.t < 1) return;
    it.t = 0;
    if (!this.frame) this.frame = requestAnimationFrame((now) => this.step(now, now));
  }

  step(now, last) {
    this.frame = 0;
    if (!this.on) return;
    let going = false;
    for (const it of this.items) {
      if (it.t >= 1) continue;
      it.t = Math.min(1, it.t + Math.min(0.1, (now - last) / 1000) / TURN);
      this.draw(it);
      going ||= it.t < 1;
    }
    if (going) this.frame = requestAnimationFrame((next) => this.step(next, now));
  }

  hide() {
    if (!this.on) return;
    this.on = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.sized?.disconnect();
    this.watch?.disconnect();
    this.rail.removeEventListener('pointerover', this.point);
    this.rail.removeEventListener('focusin', this.point);
    delete this.rail.dataset.rail3d;
    for (const it of this.items) {
      it.canvas.remove();
      it.group.traverse((o) => o.geometry?.dispose());
    }
    this.items = [];
    this.size = 0;
    for (const m of Object.values(this.mats || {})) m.dispose();
    this.scene?.environment?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss(); // (browsers allow only so many)
  }
}
