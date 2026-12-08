// The realistic 3D headquarters: Agent HQ's world drawn in WebGL (three.js),
// when Graphics on this device is "Realistic 3D".
//
// It draws the same world as the 2.5D hall (world.js: every room, door,
// piece of furniture and spot; game.js: every agent, where it walks, sits,
// works and rests, what it's doing), as a modern AI company's floor high in
// a glass tower: oak-floored private offices behind glass, a marble lobby, a
// café, a meeting room, the server room with the AI core, the treasury, the
// maker lab and a library, with the city all around. Only the look changes:
// the agents, their tasks and the rest work exactly the same.
//
//   the 2.5D hall        the 3D headquarters
//   chamber (bed, desk)  private office (lounge sofa, desk with two screens)
//   great hall           lobby (fireplace, sofa, the task screen, long table)
//   tavern               café (coffee bar, fridges, tables)
//   war room             meeting room (conference table, wall screen)
//   arcane vault         server room (racks around the AI core)
//   treasury             treasury (gold bars in a glass case: today's budget)
//   forge                maker lab (3D printer, robot arm, benches)
//   library              library (tall shelves, reading desk)
//
// Realism comes from light more than from detail: an image-based environment
// for reflections, a sun with soft shadows that follows the clock, ambient
// occlusion, bloom on screens and lights, filmic tone mapping. Everything is
// made in code (no downloads). Static furniture is merged into a few meshes
// per material, so it draws in a few dozen calls.
//
// The agents are people with simple, clean shapes, in their own colours.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { H, W, items, roomOf, rooms, spots, walls } from './world.js';
import { levelOf } from './models.js';

const WALL_H = 2.9; // glass partitions
const OUTER_H = 3.3; // the tower's outer walls
const SKIN = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#f5d0b5', '#d4a373', '#ffdbac', '#a0673c', '#e8b98a', '#b07a4f'];
const STATUS_ICON = { thinking: '💭', painting: '🎨', searching: '🔎', browsing: '🌐', writing: '📝', reading: '📖', delegating: '📨', waiting: '⏳', running: '⚒️', studying: '📚', checking: '🧠', asking: '❓', done: '✅', error: '⚠️' };
const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'asking', 'checking', 'painting']);
const ACTIVE = new Set([...WORKING].filter((s) => s !== 'asking'));
const FACE = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
// The 3D detail levels (Settings › Graphics): Auto, or 2 full, 1 balanced, 0 fast.
export const DETAILS = ['auto', 2, 1, 0];
// the screen pixels per CSS pixel each level draws at
const pixelRatioFor = (q) => {
  const dpr = window.devicePixelRatio || 1;
  return q >= 2 ? Math.min(dpr, 2) : q === 1 ? Math.min(dpr, 1.5) : 1;
};
// the next frame (a hidden page gets no frames: a timer then)
const nextFrame = () => new Promise((done) => (document.hidden ? setTimeout(done, 16) : requestAnimationFrame(() => done())));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// a little random that's the same every time (the world looks the same on every visit)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- materials, painted in code ----------

function canvasTexture(w, h, draw, { repeat = [1, 1], color = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 8;
  return t;
}

const shade = (hex, f) => {
  const c = new THREE.Color(hex);
  return `#${c.multiplyScalar(f).getHexString()}`;
};

function woodTexture(base, seed = 1, { planks = 8 } = {}) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(seed);
    const ph = h / planks;
    for (let row = 0; row < planks; row++) {
      let x = -r() * 200;
      while (x < w) {
        const len = 180 + r() * 220;
        const tone = 0.82 + r() * 0.3;
        g.fillStyle = shade(base, tone);
        g.fillRect(x, row * ph, len, ph);
        // the grain
        g.globalAlpha = 0.18;
        for (let k = 0; k < 9; k++) {
          g.strokeStyle = shade(base, 0.55 + r() * 0.2);
          g.lineWidth = 0.6 + r() * 1.2;
          g.beginPath();
          const y0 = row * ph + r() * ph;
          g.moveTo(x, y0);
          for (let s = 0; s <= 8; s++) g.lineTo(x + (len * s) / 8, y0 + Math.sin(s * 0.9 + r() * 3) * ph * 0.08);
          g.stroke();
        }
        g.globalAlpha = 1;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(x, row * ph, 1.5, ph);
        x += len;
      }
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(0, row * ph, w, 1.2);
    }
  }, { repeat: [1, 1] });
}

function noiseTexture(base, seed, { spots = 2600, size = 2.2, contrast = 0.12, veins = 0 } = {}) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < spots; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${r() * contrast})` : `rgba(255,255,255,${r() * contrast})`;
      const s = r() * size + 0.4;
      g.fillRect(r() * w, r() * h, s, s);
    }
    for (let v = 0; v < veins; v++) {
      g.strokeStyle = `rgba(90,90,100,${0.08 + r() * 0.12})`;
      g.lineWidth = 0.8 + r() * 2.2;
      g.beginPath();
      let x = r() * w;
      let y = r() * h;
      g.moveTo(x, y);
      for (let s = 0; s < 6; s++) {
        x += (r() - 0.3) * 160;
        y += (r() - 0.5) * 160;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  });
}

function tileTexture(base, line, seed, n = 4) {
  return canvasTexture(256, 256, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(0,0,0,${r() * 0.06})`;
      g.fillRect(r() * w, r() * h, 2, 2);
    }
    g.strokeStyle = line;
    g.lineWidth = 2;
    for (let k = 0; k <= n; k++) {
      g.beginPath();
      g.moveTo((k * w) / n, 0);
      g.lineTo((k * w) / n, h);
      g.moveTo(0, (k * h) / n);
      g.lineTo(w, (k * h) / n);
      g.stroke();
    }
  });
}

function fabricTexture(base, seed) {
  return canvasTexture(128, 128, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) {
      g.fillStyle = `rgba(0,0,0,${0.04 + r() * 0.05})`;
      g.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 2) {
      g.fillStyle = `rgba(255,255,255,${0.02 + r() * 0.04})`;
      g.fillRect(x, 0, 1, h);
    }
  }, { repeat: [3, 3] });
}

// ---------- the scene ----------

export class World3D {
  // detail: 'auto' (all the effects, fewer when the frames get slow) or a
  // fixed level (2: full, 1: balanced, 0: fast). onLost: the browser took the
  // graphics card away (a driver reset, the PC waking up, too many 3D views).
  constructor(canvas, game, { labels, detail = 'auto', onLost = null }) {
    this.canvas = canvas;
    this.game = game;
    this.labelsEl = labels;
    this.insets = { right: 0, bottom: 0, top: 60, left: 0 };
    this.residents = new Map(); // agent id -> its person (meshes, label, state)
    this.screens = []; // the office screens: { office, mat, canvas, ctx, tex, at }
    this.camGoal = null; // { target, distance } while the camera glides
    this.detail = DETAILS.includes(detail) ? detail : 'auto';
    this.quality = this.detail === 'auto' ? 2 : this.detail; // 2: everything; 1: no ambient occlusion, less sharp; 0: no effects at all
    this.slowFrames = 0;
    this.disposed = false;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    if (!renderer.capabilities.isWebGL2) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw new Error('webgl2');
    }
    renderer.setPixelRatio(pixelRatioFor(this.quality));
    this.onLost = onLost;
    canvas.addEventListener('webglcontextlost', (this.onContextLost = (e) => {
      e.preventDefault();
      if (this.disposed || this.lost) return;
      this.lost = true;
      this.onLost?.();
    }));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.3, 2400);
    this.controls = new OrbitControls(this.camera, canvas);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.09;
    c.screenSpacePanning = false;
    c.minDistance = 4;
    c.maxDistance = 150;
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = 1.32;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.zoomToCursor = true;
    c.addEventListener('start', () => {
      this.camGoal = null;
      this.userMoved = true;
    });

    this.labelRenderer = new CSS2DRenderer({ element: labels });
  }

  // Builds the headquarters a step at a time (the 2.5D hall keeps moving in
  // between), compiles its shaders (in parallel where the browser can) and
  // draws it once, still out of sight, so it shows at once and whole.
  // progress(0..1) on the way; false if it was cancelled (this.cancelled),
  // let go or lost meanwhile.
  async build(progress = () => {}) {
    const gone = () => this.disposed || this.cancelled || this.lost;
    const steps = [
      () => {
        this.mats = this.materials();
        this.buildSky();
        this.buildLights();
      },
      () => this.buildCity(),
      () => this.buildFloor(),
      () => this.buildWalls(),
      () => this.buildFurniture(),
      () => this.buildPeople(),
      () => this.mergeStatic(),
      () => {
        this.buildEffects();
        this.bindInput();
        this.applyQuality();
        this.fit();
        window.addEventListener('resize', (this.onResize = () => this.resize()));
      },
    ];
    for (let i = 0; i < steps.length; i++) {
      if (gone()) return false;
      steps[i]();
      progress((i + 1) / (steps.length + 2));
      await nextFrame();
    }
    if (gone()) return false;
    try {
      // in parallel where the browser can (it keeps drawing meanwhile); in one go where it can't
      if (this.renderer.extensions.has('KHR_parallel_shader_compile')) await this.renderer.compileAsync(this.scene, this.camera);
      else this.renderer.compile(this.scene, this.camera);
    } catch {
      // (the first frame compiles what's left)
    }
    if (gone()) return false;
    progress((steps.length + 1) / (steps.length + 2));
    await nextFrame();
    if (gone()) return false;
    this.render(0); // the effects' shaders, and the first frame
    this.slowFrames = 0;
    progress(1);
    return !gone();
  }

  // The level of detail: 'auto' or 0, 1, 2 (see the constructor).
  setDetail(detail) {
    this.detail = DETAILS.includes(detail) ? detail : 'auto';
    this.quality = this.detail === 'auto' ? 2 : this.detail;
    this.slowFrames = 0;
    if (this.composer) this.applyQuality();
  }

  // The effects, sharpness and shadows of this.quality.
  applyQuality() {
    const q = this.quality;
    if (this.ao) this.ao.enabled = q >= 2;
    this.renderer.setPixelRatio(pixelRatioFor(q));
    const size = q >= 2 ? 4096 : q === 1 ? 2048 : 1024;
    if (this.sun && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
  }

  // Who the camera follows: the game's (the interface reads and sets it there).
  get followId() {
    return this.game.followId;
  }

  set followId(id) {
    this.game.followId = id;
  }

  materials() {
    const m = (o) => new THREE.MeshStandardMaterial(o);
    // (one material for each colour: pieces that share it merge into one mesh)
    const cache = new Map();
    const once = (key, make) => {
      if (!cache.has(key)) cache.set(key, make());
      return cache.get(key);
    };
    return {
      oak: m({ map: woodTexture('#b08356', 3), roughness: 0.55, metalness: 0 }),
      walnut: m({ map: woodTexture('#6b4528', 5), roughness: 0.5 }),
      deskTop: m({ map: woodTexture('#c9a074', 9, { planks: 3 }), roughness: 0.42 }),
      marble: m({ map: noiseTexture('#e2ded8', 11, { veins: 26, contrast: 0.05 }), roughness: 0.4, metalness: 0 }),
      darkMarble: m({ map: noiseTexture('#2b2d33', 12, { veins: 30, contrast: 0.08 }), roughness: 0.36 }),
      concrete: m({ map: noiseTexture('#9c9a96', 13, { spots: 4000, contrast: 0.07 }), roughness: 0.38 }),
      terrazzo: m({ map: noiseTexture('#d8d2c8', 14, { spots: 3200, size: 5, contrast: 0.18 }), roughness: 0.42 }),
      carpet: m({ map: noiseTexture('#4a4f59', 15, { spots: 9000, size: 1.4, contrast: 0.12 }), roughness: 0.95 }),
      raised: m({ map: tileTexture('#8f949b', '#6e737a', 16), roughness: 0.5, metalness: 0.2 }),
      epoxy: m({ map: noiseTexture('#7d8086', 17, { spots: 2000, contrast: 0.05 }), roughness: 0.38 }),
      plaster: m({ color: '#efece6', roughness: 0.9 }),
      slats: m({ map: woodTexture('#7a5233', 21, { planks: 32 }), roughness: 0.6 }),
      slab: m({ color: '#b9b6b0', roughness: 0.85 }),
      alu: m({ color: '#a3a8b0', roughness: 0.38, metalness: 0.9, envMapIntensity: 0.7 }),
      darkMetal: m({ color: '#2a2d33', roughness: 0.4, metalness: 0.8 }),
      chrome: m({ color: '#e9ecef', roughness: 0.08, metalness: 1 }),
      blackPlastic: m({ color: '#17181b', roughness: 0.45 }),
      whitePlastic: m({ color: '#f2f2f0', roughness: 0.35 }),
      leather: m({ color: '#3a2a20', roughness: 0.55 }),
      sofa: m({ map: fabricTexture('#7d8794', 31), roughness: 0.95 }),
      sofaWarm: m({ map: fabricTexture('#b88a64', 32), roughness: 0.95 }),
      ceramic: m({ color: '#eeeae3', roughness: 0.3 }),
      soil: m({ color: '#3b2b20', roughness: 1 }),
      leaf: m({ color: '#3f7d3a', roughness: 0.75, side: THREE.DoubleSide }),
      leafDark: m({ color: '#2d5e2e', roughness: 0.75, side: THREE.DoubleSide }),
      glass: new THREE.MeshPhysicalMaterial({ color: '#dcebf2', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.1, envMapIntensity: 0.7, specularIntensity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
      frosted: new THREE.MeshPhysicalMaterial({ color: '#eef2f5', roughness: 0.85, transparent: true, opacity: 0.26, envMapIntensity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
      screenOff: m({ color: '#0b0d12', roughness: 0.15, metalness: 0.2 }),
      gold: m({ color: '#d4a537', roughness: 0.3, metalness: 1 }),
      paper: m({ color: '#f7f3ea', roughness: 0.9 }),
      books: m({ map: this.booksTexture(), roughness: 0.8 }),
      lamp: new THREE.MeshStandardMaterial({ color: '#2a2418', emissive: '#ffd9a8', emissiveIntensity: 0.4, roughness: 0.8 }),
      wool: (hex) => once(`wool${hex}`, () => m({ map: noiseTexture(shade(hex, 0.75), 40 + parseInt(hex.slice(1), 16) % 97, { spots: 7000, size: 1.6, contrast: 0.16 }), roughness: 1 })),
      paint: (hex, o = {}) => once(`paint${hex}${JSON.stringify(o)}`, () => m({ color: hex, roughness: 0.5, ...o })),
      light: (hex, intensity = 2, { own = false } = {}) => {
        const make = () => new THREE.MeshStandardMaterial({ color: '#000000', emissive: hex, emissiveIntensity: intensity, roughness: 1 });
        return own ? make() : once(`light${hex}${intensity}`, make);
      },
    };
  }

  booksTexture() {
    return canvasTexture(512, 128, (g, w, h) => {
      const r = rng(77);
      const palette = ['#7a2e2e', '#2e4a7a', '#2f6b4f', '#b08a2e', '#5a3a6e', '#d9d2c0', '#1f2a36', '#9a5b2e', '#3c6e7a', '#c4c0b4'];
      let x = 0;
      while (x < w) {
        const bw = 6 + r() * 12;
        const bh = h * (0.62 + r() * 0.36);
        g.fillStyle = palette[Math.floor(r() * palette.length)];
        g.fillRect(x, h - bh, bw - 1, bh);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(x + 1, h - bh + 6, bw - 3, 2);
        x += bw;
        if (r() < 0.08) x += 10;
      }
    }, { repeat: [1, 1] });
  }

  // ---------- sky, sun and the city ----------

  buildSky() {
    const geo = new THREE.SphereGeometry(1800, 32, 16);
    this.skyUniforms = { top: { value: new THREE.Color('#5b8fd6') }, horizon: { value: new THREE.Color('#dfe9f2') }, sunDir: { value: new THREE.Vector3(0.4, 0.6, -0.5) }, sunColor: { value: new THREE.Color('#fff2d8') } };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; varying vec3 vDir;
        void main(){ float h = clamp(vDir.y * 1.6 + 0.08, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.7));
          float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0); c += sunColor * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.18);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.position.set(W / 2, 0, H / 2);
    this.scene.add(this.sky);
    this.scene.fog = new THREE.Fog('#dfe9f2', 160, 1400);
  }

  buildLights() {
    const sun = new THREE.DirectionalLight('#fff1dc', 2.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -24;
    sc.right = 24;
    sc.top = 24;
    sc.bottom = -24;
    sc.near = 1;
    sc.far = 140;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 4;
    sun.target.position.set(W / 2, 0, H / 2);
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.hemi = new THREE.HemisphereLight('#cfe3ff', '#8a7a68', 0.6);
    this.scene.add(this.hemi);
    // lights that stay: the AI core, the lobby fire, the lab, the café
    const point = (x, y, z, color, intensity, distance) => {
      const l = new THREE.PointLight(color, intensity, distance, 2);
      l.position.set(x, y, z);
      this.scene.add(l);
      return l;
    };
    this.coreLight = point(27.0, 1.6, 11.5, '#6fd3ff', 14, 9);
    this.fireLight = point(0.9, 0.8, 10.6, '#ff9a4a', 10, 7);
    this.labLight = point(31.4, 1.8, 17.2, '#ffb36b', 6, 6);
    this.cafeLight = point(14.5, 2.4, 10.5, '#ffd9a8', 5, 7);
    this.nightLights = [point(9, 2.6, 3, '#ffe2bd', 0, 12), point(21, 2.6, 3, '#ffe2bd', 0, 12), point(9, 2.6, 19, '#ffe2bd', 0, 12), point(21, 2.6, 19, '#ffe2bd', 0, 12), point(33, 2.6, 3, '#ffe2bd', 0, 9), point(6, 2.6, 11, '#ffe2bd', 0, 10)];
  }

  buildCity() {
    const r = rng(2024);
    const ground = 90; // our floor's height above the street
    // the facades: glass bands between concrete floors by day; at night,
    // the same windows, some of them lit (the same layout in both)
    const lit = [];
    const facade = (night) => canvasTexture(64, 128, (g, w, h) => {
      const r2 = rng(77);
      g.fillStyle = night ? '#000000' : '#8c949e';
      g.fillRect(0, 0, w, h);
      let k = 0;
      for (let y = 2; y < h; y += 8) {
        for (let x = 2; x < w; x += 8) {
          if (!night) lit[k] = r2() > 0.58;
          const tone = r2();
          if (night) g.fillStyle = lit[k] ? `rgba(255,${205 + Math.floor(tone * 40)},${140 + Math.floor(tone * 60)},${0.6 + tone * 0.4})` : 'rgba(0,0,0,0)';
          else g.fillStyle = `rgb(${70 + tone * 30},${92 + tone * 30},${116 + tone * 30})`;
          g.fillRect(x, y, 6, 6);
          k += 1;
        }
      }
    }, { repeat: [1, 1] });
    const winTex = facade(false);
    const nightTex = facade(true);
    this.cityMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3, metalness: 0.35, map: winTex, emissive: '#ffffff', emissiveMap: nightTex, emissiveIntensity: 0 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    const count = 260;
    const city = new THREE.InstancedMesh(box, this.cityMat, count);
    const m = new THREE.Matrix4();
    let n = 0;
    for (let i = 0; i < 2000 && n < count; i++) {
      const a = r() * Math.PI * 2;
      const d = 60 + r() * 560;
      const x = W / 2 + Math.cos(a) * d;
      const z = H / 2 + Math.sin(a) * d;
      const w = 16 + r() * 34;
      const dd = 16 + r() * 34;
      // Near ours, the towers stay below this floor (the camera, which never
      // goes farther than ~170 m, can't end up behind one); the skyline rises beyond.
      const h = d < 230 ? 25 + r() * (ground - 33) : 30 + Math.pow(r(), 1.4) * 190;
      m.compose(new THREE.Vector3(x, -ground, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.round(r() * 4) * (Math.PI / 2) + (r() - 0.5) * 0.2), new THREE.Vector3(w, h, dd));
      city.setMatrixAt(n++, m);
    }
    city.count = n;
    this.scene.add(city);
    // our own tower, under this floor down to the street
    const towerTex = winTex.clone();
    const towerNight = nightTex.clone();
    for (const t of [towerTex, towerNight]) {
      t.repeat.set(6, 22);
      t.needsUpdate = true;
    }
    const towerMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.25, metalness: 0.4, map: towerTex, emissive: '#ffffff', emissiveMap: towerNight, emissiveIntensity: 0 });
    this.towerMat = towerMat;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, ground - 0.6, H + 0.4), towerMat);
    tower.position.set(W / 2, -0.6 - (ground - 0.6) / 2, H / 2);
    this.scene.add(tower);
    const streets = canvasTexture(512, 512, (g, w, h) => {
      g.fillStyle = '#3a3e44';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#2b2e33';
      for (let k = 0; k < w; k += 64) {
        g.fillRect(k, 0, 10, h);
        g.fillRect(0, k, w, 10);
      }
      g.fillStyle = 'rgba(255,255,255,0.25)';
      for (let k = 5; k < w; k += 64) for (let s = 0; s < h; s += 16) g.fillRect(k, s, 1, 7);
    }, { repeat: [24, 24] });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3600), new THREE.MeshStandardMaterial({ map: streets, roughness: 0.95 }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(W / 2, -ground, H / 2);
    this.scene.add(plane);
  }

  // ---------- the floor: one material per kind of room, rugs on top ----------

  buildFloor() {
    this.static = new THREE.Group();
    this.scene.add(this.static);
    const floorMat = { office: this.mats.oak, library: this.mats.walnut, hall: this.mats.marble, tavern: this.mats.terrazzo, warroom: this.mats.carpet, vault: this.mats.raised, treasury: this.mats.darkMarble, forge: this.mats.epoxy, hallway: this.mats.concrete };
    for (const room of rooms) {
      const geo = new THREE.BoxGeometry(room.w, 0.06, room.h);
      // (textures repeat by the metre)
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * room.w / 4, uv.getY(i) * room.h / 4);
      const mesh = new THREE.Mesh(geo, floorMat[room.kind] || this.mats.concrete);
      mesh.position.set(room.x + room.w / 2, -0.03, room.y + room.h / 2);
      mesh.receiveShadow = true;
      this.static.add(mesh);
    }
    // the slab of the building: its edge shows the floor is high up
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.5, H + 0.6), this.mats.slab);
    slab.position.set(W / 2, -0.31, H / 2);
    slab.receiveShadow = true;
    this.static.add(slab);
    // the safety lines of the lab
    const stripe = this.mats.paint('#e0b326', { roughness: 0.5 });
    for (const [x, z, w, d] of [[30.2, 19.0, 5.6, 0.08], [30.2, 16.05, 0.08, 5.8]]) this.box(x + w / 2, 0.003, z + d / 2, w, 0.004, d, stripe, { shadow: false });
  }

  // ---------- walls: glass between rooms, the curtain wall to the north ----------

  buildWalls() {
    const runs = new Map();
    for (const w of walls) {
      const key = `${w.dir}:${w.kind}:${w.dir === 'h' ? w.ty : w.tx}`;
      if (!runs.has(key)) runs.set(key, []);
      runs.get(key).push(w);
    }
    for (const list of runs.values()) {
      list.sort((a, b) => (a.dir === 'h' ? a.tx - b.tx : a.ty - b.ty));
      let start = null;
      let prev = null;
      const flush = () => {
        if (!start) return;
        const len = start.dir === 'h' ? prev.tx + 1 - start.tx : prev.ty + 1 - start.ty;
        this.wallRun(start, len);
        start = null;
      };
      for (const w of list) {
        const at = w.dir === 'h' ? w.tx : w.ty;
        if (prev && at === (prev.dir === 'h' ? prev.tx : prev.ty) + 1) prev = w;
        else {
          flush();
          start = w;
          prev = w;
        }
      }
      flush();
    }
  }

  wallRun(w, len) {
    const horizontal = w.dir === 'h';
    const x0 = w.tx;
    const z0 = w.ty;
    const place = (offset, y, sx, sy, sz, mat, opts) => {
      if (horizontal) this.box(x0 + offset, y, z0, sx, sy, sz, mat, opts);
      else this.box(x0, y, z0 + offset, sz, sy, sx, mat, opts);
    };
    if (w.kind === 'back' && horizontal) {
      // the curtain wall: floor-to-ceiling glass in aluminium frames, the city behind
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.03, this.mats.glass, { shadow: false });
      for (let k = 0; k <= len; k += 1.5) place(Math.min(k, len), OUTER_H / 2, 0.07, OUTER_H, 0.12, this.mats.alu);
      place(len / 2, OUTER_H - 0.04, len, 0.08, 0.14, this.mats.alu);
      place(len / 2, 0.05, len, 0.1, 0.16, this.mats.alu);
      return;
    }
    if (w.kind === 'back') {
      // the west wall: warm wood slats, the hall's feature wall
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.18, this.mats.slats);
      return;
    }
    if (w.kind === 'front') {
      // the cut-away sides: a glass balustrade, so the floor shows
      place(len / 2, 0.5, len, 1.0, 0.03, this.mats.glass, { shadow: false });
      place(len / 2, 1.0, len, 0.05, 0.06, this.mats.alu);
      return;
    }
    // between rooms: glass partitions with a frosted band and slim frames
    place(len / 2, WALL_H / 2, len, WALL_H, 0.02, this.mats.glass, { shadow: false });
    place(len / 2, 1.25, len, 0.32, 0.025, this.mats.frosted, { shadow: false });
    place(len / 2, WALL_H, len, 0.06, 0.07, this.mats.alu);
    place(len / 2, 0.03, len, 0.06, 0.07, this.mats.alu);
    for (const at of [0, len]) place(at, WALL_H / 2, 0.06, WALL_H, 0.07, this.mats.alu);
  }

  // ---------- helpers that add a piece to the static scene ----------

  box(x, y, z, w, h, d, mat, { shadow = true, radius = 0, rotY = 0, group = this.static } = {}) {
    const geo = radius ? new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  cyl(x, y, z, r1, r2, h, mat, { seg = 20, shadow = true, group = this.static } = {}) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  // A group placed at (x, z), turned to face a direction, for furniture made of parts.
  piece(x, z, faceDir = 'down') {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const [fx, fz] = FACE[faceDir] || FACE.down;
    g.rotation.y = Math.atan2(fx, fz);
    this.static.add(g);
    return g;
  }

  add(group, mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  // ---------- the furniture of every room ----------

  buildFurniture() {
    this.lookOf = {};
    for (const a of this.game.residents.values()) this.lookOf[a.data.office] = a.data;
    for (const it of items) {
      const make = this[`make_${it.kind}`];
      if (make) make.call(this, it);
      else this.make_generic(it);
    }
    // seats where agents sit and there's no seat in the old hall (the table seats)
    for (const s of spots) {
      if (s.pose !== 'sit' || !['feast', 'eat', 'war', 'read'].includes(s.tag)) continue;
      this.chair(s.x, s.y, s.face, s.tag === 'war' ? 'meeting' : 'cafe');
    }
  }

  center(it) {
    return [it.x + it.w / 2, it.y + it.d / 2];
  }

  make_generic(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.35, z, it.w * 0.9, 0.7, it.d * 0.9, this.mats.whitePlastic, { radius: 0.04 });
  }

  make_rug(it) {
    const [x, z] = this.center(it);
    const look = it.data.office !== undefined ? this.lookOf[it.data.office] : null;
    const color = look?.color || it.data.color || (it.data.runes ? '#1c3b55' : '#6b6f78');
    if (it.data.runes) {
      // the server room's ring of light, on the floor round the AI core
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.22, 64), this.mats.light('#57d6ff', 1.6));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.006, z);
      this.static.add(ring);
      return;
    }
    const calm = `#${new THREE.Color(color).lerp(new THREE.Color('#b9b2a6'), 0.38).getHexString()}`;
    const rug = this.box(x, 0.008, z, it.w, 0.016, it.d, this.mats.wool(calm), { shadow: false, radius: 0.006 });
    rug.receiveShadow = true;
  }

  // the desk: oak top, steel legs, two screens, a keyboard, a lamp; its screens show the agent's work
  make_desk(it) {
    const [x, z] = this.center(it);
    const office = it.data.office;
    const look = this.lookOf[office] || { color: '#6aa9ff' };
    const top = 0.74;
    this.box(x, top, z, it.w, 0.04, it.d, this.mats.deskTop, { radius: 0.01 });
    for (const dx of [-1, 1]) this.box(x + dx * (it.w / 2 - 0.08), top / 2, z, 0.05, top, it.d * 0.85, this.mats.darkMetal);
    this.box(x, top - 0.1, z - it.d / 2 + 0.06, it.w - 0.2, 0.16, 0.02, this.mats.darkMetal);
    // the screens (one canvas each office, drawn as the agent works)
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 144;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.2 });
    const screen = { office, canvas, ctx: canvas.getContext('2d'), tex, mat, color: look.color, at: -1, status: '' };
    this.screens.push(screen);
    for (const [dx, rot] of [[-0.33, 0.18], [0.33, -0.18]]) {
      const g = new THREE.Group();
      g.position.set(x + dx, top, z - it.d / 2 + 0.2);
      g.rotation.y = rot;
      this.static.add(g);
      const frame = this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.38, 0.03, 2, 0.01), this.mats.blackPlastic));
      frame.position.set(0, 0.36, 0);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.33), mat);
      face.position.set(0, 0.36, 0.0165);
      g.add(face);
      face.userData.dynamic = true;
      this.add(g, new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.04), this.mats.alu)).position.set(0, 0.1, -0.02);
      this.add(g, new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.01, 0.14), this.mats.alu)).position.set(0, 0.005, -0.02);
    }
    this.box(x, top + 0.03, z + 0.08, 0.42, 0.015, 0.14, this.mats.whitePlastic, { radius: 0.004 });
    this.box(x + 0.32, top + 0.025, z + 0.1, 0.06, 0.02, 0.1, this.mats.whitePlastic, { radius: 0.008 });
    // a lamp with a warm light at night
    this.cyl(x - it.w / 2 + 0.18, top + 0.2, z - 0.15, 0.012, 0.012, 0.4, this.mats.darkMetal);
    this.cyl(x - it.w / 2 + 0.18, top + 0.42, z - 0.15, 0.05, 0.09, 0.08, this.mats.lamp, { shadow: false });
    // a mug and papers
    this.cyl(x + 0.62, top + 0.05, z - 0.05, 0.035, 0.03, 0.09, this.mats.paint(look.color, { roughness: 0.35 }));
    this.box(x - 0.45, top + 0.025, z + 0.12, 0.21, 0.004, 0.3, this.mats.paper, { shadow: false, rotY: 0.2 });
  }

  // the office chair (the 2.5D hall's stool, where the agent sits at its desk)
  make_stool(it) {
    const [x, z] = this.center(it);
    this.chair(x, z, 'up', 'office');
  }

  chair(x, z, face, kind) {
    const g = this.piece(x, z, face);
    if (kind === 'office') {
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const leg = this.add(g, new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.3), this.mats.darkMetal));
        leg.position.set(Math.sin(a) * 0.15, 0.05, Math.cos(a) * 0.15);
        leg.rotation.y = a;
        this.add(g, new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), this.mats.blackPlastic)).position.set(Math.sin(a) * 0.29, 0.025, Math.cos(a) * 0.29);
      }
      this.add(g, new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 12), this.mats.chrome)).position.set(0, 0.24, 0);
      this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.08, 0.48, 3, 0.03), this.mats.blackPlastic)).position.set(0, 0.46, 0);
      const back = this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.55, 0.06, 3, 0.03), this.mats.blackPlastic));
      back.position.set(0, 0.8, -0.24);
      back.rotation.x = -0.12;
      return;
    }
    const seat = kind === 'meeting' ? this.mats.leather : this.mats.paint('#2c3038', { roughness: 0.6 });
    for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) this.add(g, new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.45, 8), this.mats.darkMetal)).position.set(dx, 0.225, dz);
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.05, 0.44, 2, 0.02), seat)).position.set(0, 0.46, 0);
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.34, 0.04, 2, 0.02), seat)).position.set(0, 0.68, -0.21);
  }

  // the agent's rest: a low lounge sofa in its office (the 2.5D hall's bed)
  make_bed(it) {
    const [x, z] = this.center(it);
    const look = this.lookOf[it.data.office] || { color: '#7d8794' };
    const fabric = this.mats.paint(shade(look.color, 0.55), { roughness: 0.95 });
    this.box(x, 0.2, z, it.w, 0.22, it.d, this.mats.sofa, { radius: 0.06 });
    this.box(x, 0.36, z, it.w - 0.08, 0.1, it.d - 0.08, fabric, { radius: 0.05 });
    this.box(x - it.w / 2 + 0.1, 0.45, z, 0.18, 0.42, it.d, this.mats.sofa, { radius: 0.06 });
    this.box(x + 0.08, 0.47, z - it.d / 2 + 0.3, 0.55, 0.12, 0.32, this.mats.paint('#f2efe8', { roughness: 0.9 }), { radius: 0.05 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.cyl(x + dx * (it.w / 2 - 0.08), 0.04, z + dz * (it.d / 2 - 0.08), 0.02, 0.015, 0.08, this.mats.walnut);
  }

  make_chest(it) {
    const [x, z] = this.center(it);
    if (it.data.gold) {
      // the treasury's safes
      this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.darkMetal, { radius: 0.03 });
      this.cyl(x, 0.55, z + it.d / 2 + 0.01, 0.09, 0.09, 0.03, this.mats.chrome).rotation.x = Math.PI / 2;
      return;
    }
    this.box(x, 0.3, z, it.w, 0.56, it.d, this.mats.walnut, { radius: 0.015 });
    for (const dx of [-0.25, 0.25]) this.box(x + dx, 0.32, z + it.d / 2 + 0.005, 0.12, 0.012, 0.01, this.mats.chrome, { shadow: false });
  }

  make_bookshelf(it) {
    const [x, z] = this.center(it);
    const h = it.data.tall ? 2.6 : 2.1;
    const alongX = it.face !== 'x';
    const len = alongX ? it.w : it.d;
    const depth = Math.min(it.w, it.d);
    const rot = alongX ? 0 : Math.PI / 2;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    this.static.add(g);
    const wood = it.data.tall ? this.mats.walnut : this.mats.oak;
    this.add(g, new THREE.Mesh(new THREE.BoxGeometry(len, h, 0.03), wood)).position.set(0, h / 2, -depth / 2 + 0.015);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(new THREE.BoxGeometry(0.03, h, depth), wood)).position.set(s * (len / 2 - 0.015), h / 2, 0);
    const shelves = Math.round(h / 0.42);
    for (let k = 0; k <= shelves; k++) {
      const y = 0.04 + (k * (h - 0.08)) / shelves;
      this.add(g, new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, depth), wood)).position.set(0, y, 0);
      if (k < shelves) {
        const books = new THREE.Mesh(new THREE.BoxGeometry(len - 0.08, 0.3, depth * 0.7), this.mats.books);
        books.position.set(0, y + 0.17, -0.02);
        const uv = books.geometry.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 2) + k * 0.37 + (it.data.seed || 0) * 0.13);
        this.add(g, books);
      }
    }
  }

  make_ladder(it) {
    const [x, z] = this.center(it);
    for (const dx of [-0.2, 0.2]) {
      const rail = this.box(x + dx, 1.25, z, 0.04, 2.5, 0.04, this.mats.alu);
      rail.rotation.x = -0.18;
    }
    for (let k = 0; k < 8; k++) this.box(x, 0.2 + k * 0.3, z - 0.05 + k * 0.05, 0.4, 0.03, 0.06, this.mats.alu);
  }

  make_readingdesk(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.05, it.d, this.mats.walnut, { radius: 0.01 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.box(x + dx * (it.w / 2 - 0.06), 0.36, z + dz * (it.d / 2 - 0.06), 0.05, 0.72, 0.05, this.mats.walnut);
    this.cyl(x, 0.98, z - 0.2, 0.01, 0.01, 0.42, this.mats.chrome);
    this.cyl(x, 1.2, z - 0.2, 0.06, 0.1, 0.1, this.mats.light('#ffe0b0', 1.2), { shadow: false });
    this.box(x + 0.4, 0.78, z + 0.1, 0.3, 0.03, 0.22, this.mats.paper, { rotY: 0.3 });
  }

  make_globe(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.35, z, 0.03, 0.12, 0.7, this.mats.walnut);
    const tex = canvasTexture(256, 128, (g, w, h) => {
      g.fillStyle = '#2d5f8a';
      g.fillRect(0, 0, w, h);
      const r = rng(9);
      g.fillStyle = '#c8b27a';
      for (let i = 0; i < 18; i++) {
        g.beginPath();
        g.ellipse(r() * w, 20 + r() * (h - 40), 8 + r() * 26, 6 + r() * 16, r() * 3, 0, Math.PI * 2);
        g.fill();
      }
    });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 32, 16), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.3 }));
    ball.position.set(x, 0.96, z);
    ball.castShadow = true;
    this.static.add(ball);
  }

  // a holographic display (the library's floating book)
  make_floatingbook(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.5, z, 0.18, 0.22, 1.0, this.mats.darkMetal);
    const holo = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.45), new THREE.MeshBasicMaterial({ color: '#7fe3c4', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
    holo.position.set(x, 1.45, z);
    holo.rotation.y = -Math.PI / 4;
    holo.userData.dynamic = true;
    this.static.add(holo);
    this.holo = holo;
  }

  // floor lamps (the 2.5D hall's candelabra)
  make_candelabra(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.015, z, 0.16, 0.16, 0.03, this.mats.darkMetal);
    this.cyl(x, 0.8, z, 0.015, 0.015, 1.6, this.mats.darkMetal);
    this.cyl(x, 1.62, z, 0.12, 0.2, 0.26, this.mats.lamp, { shadow: false });
  }

  make_fern(it) {
    const [x, z] = this.center(it);
    this.plant(x, z, 0.55 + (it.x * 7 + it.y * 3) % 0.3, Math.round(it.x * 13 + it.y * 7));
  }

  plant(x, z, size, seed, big = false) {
    const r = rng(seed);
    this.cyl(x, 0.2 * size + 0.05, z, 0.16 * size + 0.04, 0.12 * size + 0.03, 0.4 * size + 0.1, this.mats.ceramic, { seg: 24 });
    this.cyl(x, 0.4 * size + 0.1, z, 0.15 * size + 0.035, 0.15 * size + 0.035, 0.02, this.mats.soil, { shadow: false });
    const leafGeo = new THREE.SphereGeometry(1, 10, 6);
    const n = big ? 26 : 16;
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2;
      const tilt = 0.4 + r() * 0.9;
      const len = (0.35 + r() * 0.35) * size * (big ? 1.6 : 1);
      const leaf = new THREE.Mesh(leafGeo, r() < 0.5 ? this.mats.leaf : this.mats.leafDark);
      leaf.scale.set(0.07 * size + 0.02, 0.012, len);
      leaf.position.set(x + Math.sin(a) * len * 0.45 * Math.sin(tilt), 0.45 * size + 0.1 + Math.cos(tilt) * len * 0.5, z + Math.cos(a) * len * 0.45 * Math.sin(tilt));
      leaf.rotation.set(0, a, 0);
      leaf.rotateX(-(Math.PI / 2 - tilt));
      leaf.castShadow = true;
      this.static.add(leaf);
    }
  }

  // the lobby's modern fireplace, set in a stone wall
  make_fireplace(it) {
    const [x, z] = this.center(it);
    this.box(x - 0.1, 1.1, z, 0.6, 2.2, it.d + 0.6, this.mats.darkMarble);
    const fire = this.box(x + 0.21, 0.55, z, 0.02, 0.28, it.d - 0.2, this.mats.light('#ff8a3c', 3.0, { own: true }), { shadow: false });
    fire.userData.fire = true;
    this.fireMesh = fire;
    this.box(x + 0.22, 0.4, z, 0.04, 0.03, it.d - 0.2, this.mats.chrome, { shadow: false });
  }

  make_couch(it) {
    const [x, z] = this.center(it);
    const alongZ = it.face === 'x';
    const len = alongZ ? it.d : it.w;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = alongZ ? -Math.PI / 2 : Math.PI;
    this.static.add(g);
    // (local +Z is where the seat looks: at the fire; the back is behind it)
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(len, 0.3, 0.9, 3, 0.06), this.mats.sofaWarm)).position.set(0, 0.22, 0);
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(len, 0.55, 0.22, 3, 0.08), this.mats.sofaWarm)).position.set(0, 0.48, -0.36);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.48, 0.9, 3, 0.07), this.mats.sofaWarm)).position.set(s * (len / 2 - 0.1), 0.4, 0);
    for (let k = 0; k < 3; k++) this.add(g, new THREE.Mesh(new RoundedBoxGeometry(len / 3 - 0.1, 0.12, 0.6, 3, 0.05), this.mats.sofaWarm)).position.set((k - 1) * (len / 3), 0.42, 0.08);
  }

  make_armchair(it) {
    const [x, z] = this.center(it);
    const g = this.piece(x, z, 'up');
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.8, 0.32, 0.8, 3, 0.06), this.mats.leather)).position.set(0, 0.24, 0);
    this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.8, 0.5, 0.18, 3, 0.07), this.mats.leather)).position.set(0, 0.55, -0.32);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.36, 0.8, 3, 0.06), this.mats.leather)).position.set(s * 0.33, 0.45, 0);
  }

  // the task screen in the lobby (the 2.5D hall's quest board): agents who need your answer wait here
  make_questboard(it) {
    const [x, z] = this.center(it);
    for (const dx of [-0.6, 0.6]) this.box(x + dx, 0.6, z, 0.05, 1.2, 0.05, this.mats.alu);
    this.box(x, 1.45, z, it.w + 0.1, 0.9, 0.06, this.mats.blackPlastic, { radius: 0.01 });
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 288;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(it.w, 0.82), new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.85 }));
    face.position.set(x, 1.45, z + 0.031);
    face.userData.dynamic = true;
    this.static.add(face);
    this.questBoard = { canvas, ctx: canvas.getContext('2d'), tex, at: -1 };
  }

  make_feasttable(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.06, it.d, this.mats.oak, { radius: 0.02 });
    for (const dx of [-1, 1]) this.box(x + dx * (it.w / 2 - 0.3), 0.36, z, 0.08, 0.72, it.d - 0.2, this.mats.darkMetal);
    for (let k = 0; k < 3; k++) this.cyl(x - 0.8 + k * 0.8, 0.83, z, 0.04, 0.05, 0.12, this.mats.ceramic);
  }

  // tall bronze planters with a soft light (the 2.5D hall's braziers)
  make_brazier(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.45, z, 0.2, 0.15, 0.9, this.mats.paint('#6e5a3e', { metalness: 0.7, roughness: 0.35 }));
    this.plant(x, z, 0.35, Math.round(it.x * 31 + it.y * 17), true);
  }

  // a sculpture: a polished chrome figure on a plinth (the 2.5D hall's suits of armour)
  make_suitofarmor(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.4, z, 0.5, 0.8, 0.5, this.mats.plaster, { radius: 0.02 });
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.18, 0.06, 120, 16), this.mats.chrome);
    knot.position.set(x, 1.1, z);
    knot.castShadow = true;
    this.static.add(knot);
  }

  // ---- the café ----
  make_bar(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.5, z, it.w, 1.0, it.d, this.mats.walnut, { radius: 0.02 });
    this.box(x, 1.02, z, it.w + 0.1, 0.05, it.d + 0.1, this.mats.marble, { radius: 0.01 });
    this.box(x - 0.6, 1.24, z - 0.1, 0.45, 0.4, 0.38, this.mats.chrome, { radius: 0.04 });
    for (let k = 0; k < 4; k++) this.cyl(x + 0.1 + k * 0.22, 1.09, z + 0.15, 0.04, 0.035, 0.09, this.mats.ceramic);
  }

  make_cauldron(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.whitePlastic, { radius: 0.03 });
    this.box(x, 1.12, z, it.w * 0.8, 0.44, it.d * 0.7, this.mats.chrome, { radius: 0.05 });
    this.box(x, 1.14, z + it.d * 0.36, 0.2, 0.1, 0.01, this.mats.light('#7fd6ff', 1.0), { shadow: false });
  }

  // fridges with glass doors
  make_barrels(it) {
    const [x, z] = this.center(it);
    const alongZ = it.face === 'x';
    this.box(x, 0.95, z, it.w, 1.9, it.d, this.mats.alu, { radius: 0.02 });
    const glow = this.box(x + (alongZ ? -it.w / 2 - 0.005 : 0), 0.95, z + (alongZ ? 0 : it.d / 2 + 0.005), alongZ ? 0.01 : it.w * 0.9, 1.6, alongZ ? it.d * 0.9 : 0.01, this.mats.light('#dff4ff', 0.6), { shadow: false });
    glow.userData.dynamic = false;
  }

  make_taverntable(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.04, it.d, this.mats.marble, { radius: 0.02 });
    this.cyl(x - it.w / 4, 0.37, z, 0.04, 0.04, 0.72, this.mats.darkMetal);
    this.cyl(x + it.w / 4, 0.37, z, 0.04, 0.04, 0.72, this.mats.darkMetal);
    this.cyl(x + 0.2, 0.8, z, 0.04, 0.035, 0.1, this.mats.ceramic);
  }

  make_shelfbottles(it) {
    const [x, z] = this.center(it);
    for (let k = 0; k < 3; k++) this.box(x, 0.9 + k * 0.4, z, it.w, 0.03, it.d, this.mats.oak);
    const r = rng(5);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 5; j++) this.cyl(x, 0.98 + k * 0.4, z - it.d / 2 + 0.15 + j * 0.26, 0.04, 0.04, 0.14 + r() * 0.06, this.mats.paint(['#c94f3d', '#3d7ac9', '#e6c25a', '#57a86b'][Math.floor(r() * 4)], { roughness: 0.2 }));
  }

  // ---- the meeting room ----
  make_wartable(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.06, it.d, this.mats.darkMarble, { radius: 0.03 });
    this.box(x, 0.37, z, it.w * 0.5, 0.72, it.d * 0.4, this.mats.darkMetal);
    const inlay = this.box(x, 0.775, z, it.w * 0.5, 0.004, it.d * 0.4, this.mats.light('#3a8bd6', 0.5), { shadow: false });
    inlay.userData.dynamic = false;
  }

  make_strategyboard(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.5, z, 0.05, 1.1, it.d + 0.4, this.mats.blackPlastic);
    const tex = canvasTexture(512, 300, (g, w, h) => {
      g.fillStyle = '#0d1b2a';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(120,190,255,0.25)';
      for (let k = 0; k < w; k += 32) {
        g.beginPath();
        g.moveTo(k, 0);
        g.lineTo(k, h);
        g.stroke();
      }
      g.strokeStyle = '#5fd0ff';
      g.lineWidth = 3;
      g.beginPath();
      for (let k = 0; k <= 12; k++) g.lineTo(30 + k * 38, 220 - Math.sin(k * 0.8) * 40 - k * 8);
      g.stroke();
      g.fillStyle = '#ffd36b';
      g.font = 'bold 28px sans-serif';
      g.fillText('Q4 PLAN', 30, 50);
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(it.d + 0.3, 1.0), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: tex, emissiveIntensity: 0.8 }));
    face.position.set(x + 0.03, 1.5, z);
    face.rotation.y = Math.PI / 2;
    this.static.add(face);
  }

  make_bannerstand(it) {
    const [x, z] = this.center(it);
    const look = it.data.office !== undefined ? this.lookOf[it.data.office] : null;
    this.box(x, 0.02, z, 0.4, 0.04, 0.3, this.mats.darkMetal);
    this.box(x, 1.0, z, 0.02, 2.0, 0.02, this.mats.alu);
    this.box(x, 1.2, z + 0.02, 0.5, 1.4, 0.01, this.mats.paint(look?.color || it.data.color || '#7a1f1f', { roughness: 0.8 }), { shadow: false });
  }

  // ---- the server room: racks round the AI core ----
  make_pylon(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.05, z, it.w, 2.1, it.d, this.mats.blackPlastic, { radius: 0.02 });
    const r = rng(Math.round(it.x * 10 + it.y));
    for (let k = 0; k < 14; k++) {
      this.box(x + (r() - 0.5) * it.w * 0.6, 0.25 + k * 0.13, z + it.d / 2 + 0.004, 0.03, 0.012, 0.004, this.mats.light(r() < 0.8 ? '#4dff9a' : '#5ec8ff', 2.5), { shadow: false });
    }
  }

  make_greatcrystal(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.12, z, 0.55, 0.6, 0.24, this.mats.darkMetal, { seg: 40 });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.8, 40, 1, true), this.mats.glass);
    tube.position.set(x, 1.14, z);
    this.static.add(tube);
    this.cyl(x, 2.08, z, 0.48, 0.48, 0.1, this.mats.darkMetal, { seg: 40 });
    this.coreMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#59d3ff', emissiveIntensity: 3, roughness: 0.2 });
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 2), this.coreMat);
    core.position.set(x, 1.15, z);
    this.scene.add(core);
    this.core = core;
  }

  // ---- the treasury: gold bars in a glass case (the day's budget) ----
  make_goldpile(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.darkMarble, { radius: 0.02 });
    const glass = this.box(x, 1.25, z, it.w, 0.7, it.d, this.mats.glass, { shadow: false });
    glass.renderOrder = 2;
    const bar = new RoundedBoxGeometry(0.24, 0.07, 0.11, 2, 0.015);
    this.goldBars = new THREE.InstancedMesh(bar, this.mats.gold, 60);
    const m = new THREE.Matrix4();
    let n = 0;
    for (let layer = 0; layer < 5; layer++) {
      for (let i = 0; i < 4 - (layer > 2 ? 1 : 0); i++) {
        for (let j = 0; j < 4 - (layer > 2 ? 1 : 0); j++) {
          if (n >= 60) break;
          m.compose(new THREE.Vector3(x - 0.45 + i * 0.28 + layer * 0.05, 0.94 + layer * 0.075, z - 0.4 + j * 0.24 + layer * 0.03), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), layer % 2 ? 0.05 : -0.04), new THREE.Vector3(1, 1, 1));
          this.goldBars.setMatrixAt(n++, m);
        }
      }
    }
    this.goldBars.count = n;
    this.goldTotal = n;
    this.goldBars.castShadow = true;
    this.scene.add(this.goldBars);
  }

  make_countingdesk(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.05, it.d, this.mats.walnut, { radius: 0.01 });
    this.box(x, 0.37, z, it.w - 0.1, 0.7, it.d - 0.1, this.mats.walnut);
    this.box(x - 0.4, 0.86, z - 0.1, 0.3, 0.18, 0.25, this.mats.blackPlastic, { radius: 0.02 });
    this.box(x + 0.3, 0.78, z, 0.4, 0.02, 0.3, this.mats.paper, { rotY: -0.15 });
  }

  make_pillar(it) {
    const [x, z] = this.center(it);
    this.cyl(x, OUTER_H / 2, z, 0.28, 0.28, OUTER_H, this.mats.plaster, { seg: 32 });
  }

  // ---- the maker lab ----
  make_furnace(it) {
    const [x, z] = this.center(it);
    // a big industrial 3D printer: a glass box with a lit print bed
    this.box(x, 1.0, z, it.w, 2.0, it.d, this.mats.darkMetal, { radius: 0.03 });
    const win = this.box(x + it.w / 2 + 0.005, 1.1, z, 0.01, 1.2, it.d - 0.3, this.mats.light('#ffb36b', 1.2), { shadow: false });
    win.userData.dynamic = false;
    this.box(x + it.w / 2 + 0.01, 1.85, z, 0.01, 0.12, 0.5, this.mats.light('#58c4ff', 1.5), { shadow: false });
  }

  make_anvil(it) {
    const [x, z] = this.center(it);
    // a robot arm on a stand
    this.cyl(x, 0.35, z, 0.18, 0.22, 0.7, this.mats.whitePlastic);
    const arm = new THREE.Group();
    arm.position.set(x, 0.72, z);
    this.scene.add(arm);
    const seg = (len, mat) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, len, 6, 12), mat);
      m.position.y = len / 2;
      m.castShadow = true;
      g.add(m);
      return g;
    };
    const a1 = seg(0.5, this.mats.paint('#f08a24', { roughness: 0.4 }));
    const a2 = seg(0.4, this.mats.paint('#f08a24', { roughness: 0.4 }));
    a2.position.y = 0.55;
    a1.add(a2);
    arm.add(a1);
    this.robotArm = { a1, a2, base: arm };
  }

  make_forgebench(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.9, z, it.w, 0.05, it.d, this.mats.oak);
    for (const dx of [-1, 1]) this.box(x + dx * (it.w / 2 - 0.05), 0.45, z, 0.05, 0.9, it.d, this.mats.darkMetal);
    this.box(x - 0.4, 1.02, z, 0.36, 0.2, 0.26, this.mats.blackPlastic, { radius: 0.02 });
    this.box(x + 0.35, 0.95, z, 0.3, 0.05, 0.2, this.mats.paint('#2f8a4a', { roughness: 0.4 }));
  }

  make_quench(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.chrome, { radius: 0.03 });
  }

  make_grindstone(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.6, z, it.w, 1.2, it.d, this.mats.whitePlastic, { radius: 0.04 });
    this.box(x, 0.8, z + it.d / 2 + 0.005, it.w * 0.7, 0.4, 0.01, this.mats.screenOff, { shadow: false });
  }

  make_toolrack(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.3, z, 0.04, 1.2, it.d, this.mats.paint('#3b4b5a'));
    const r = rng(12);
    for (let k = 0; k < 8; k++) this.box(x - 0.04, 0.9 + r() * 0.8, z - it.d / 2 + 0.15 + r() * (it.d - 0.3), 0.03, 0.18 + r() * 0.15, 0.04, this.mats.paint(['#d94c3b', '#e6c25a', '#9aa3ad'][k % 3]));
  }

  // ---- the corridors ----
  make_well(it) {
    const [x, z] = this.center(it);
    // a water cooler
    this.box(x, 0.5, z, 0.36, 1.0, 0.36, this.mats.whitePlastic, { radius: 0.04 });
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.42, 24), new THREE.MeshPhysicalMaterial({ color: '#9fd4ff', roughness: 0.05, transparent: true, opacity: 0.5, depthWrite: false }));
    bottle.position.set(x, 1.22, z);
    this.static.add(bottle);
  }

  make_crates(it) {
    const [x, z] = this.center(it);
    const card = this.mats.paint('#b8915c', { roughness: 0.95 });
    this.box(x - 0.15, 0.22, z, 0.6, 0.44, 0.5, card);
    this.box(x + 0.25, 0.18, z + 0.05, 0.45, 0.36, 0.4, card);
    this.box(x + 0.05, 0.6, z, 0.4, 0.32, 0.35, card);
  }

  // the agents' crafts: a modern thing for each office (the 2.5D hall's props)
  make_telescope(it) {
    const [x, z] = this.center(it);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const leg = this.box(x + Math.sin(a) * 0.18, 0.5, z + Math.cos(a) * 0.18, 0.025, 1.0, 0.025, this.mats.darkMetal);
      leg.rotation.set(Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2);
    }
    const tube = this.cyl(x, 1.12, z, 0.06, 0.09, 0.8, this.mats.whitePlastic);
    tube.rotation.z = 0.9;
  }

  make_alchemy(it) {
    // the analyst's standing desk with a curved screen
    const [x, z] = this.center(it);
    this.box(x, 1.05, z, it.w, 0.04, it.d * 0.7, this.mats.whitePlastic);
    this.box(x, 0.52, z, 0.06, 1.04, 0.06, this.mats.darkMetal);
    this.box(x, 1.35, z - 0.15, 0.8, 0.45, 0.03, this.mats.blackPlastic, { radius: 0.01 });
    this.box(x, 1.35, z - 0.134, 0.76, 0.41, 0.004, this.mats.light('#2a9d8f', 0.8), { shadow: false });
  }

  make_lectern(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.55, z, 0.45, 1.1, 0.35, this.mats.walnut, { radius: 0.02 });
    this.box(x, 1.12, z, 0.5, 0.03, 0.4, this.mats.walnut).rotation.x = 0.25;
    this.box(x, 1.15, z, 0.3, 0.01, 0.22, this.mats.paper).rotation.x = 0.25;
  }

  make_workbench(it) {
    // the engineer's own server rack
    const [x, z] = this.center(it);
    this.box(x, 0.9, z, it.w * 0.8, 1.8, it.d * 0.8, this.mats.blackPlastic, { radius: 0.02 });
    for (let k = 0; k < 10; k++) this.box(x, 0.2 + k * 0.16, z + (it.d * 0.8) / 2 + 0.004, 0.03, 0.012, 0.004, this.mats.light('#4dff9a', 2), { shadow: false });
  }

  make_noticeboard(it) {
    // the marketer's mood board
    const [x, z] = this.center(it);
    this.box(x, 1.35, z, it.w, 0.9, 0.04, this.mats.paint('#d9cbb3', { roughness: 0.95 }));
    const r = rng(41);
    for (let k = 0; k < 8; k++) this.box(x - it.w / 2 + 0.12 + r() * (it.w - 0.24), 1.05 + r() * 0.6, z + 0.025, 0.14, 0.1, 0.004, this.mats.paint(['#ff8a3d', '#ffd36b', '#7cc6fe', '#f28ab2'][k % 4]), { shadow: false, rotY: 0 });
    for (const dx of [-0.35, 0.35]) this.box(x + dx, 0.45, z, 0.04, 0.9, 0.04, this.mats.alu);
  }

  make_armorstand(it) {
    // the strategist's whiteboard
    const [x, z] = this.center(it);
    this.box(x, 1.3, z, it.w, 0.85, 0.03, this.mats.whitePlastic);
    for (const dx of [-0.38, 0.38]) this.box(x + dx, 0.45, z, 0.03, 0.9, 0.3, this.mats.alu);
    this.box(x - 0.1, 1.4, z + 0.017, 0.45, 0.01, 0.001, this.mats.paint('#2d6cdf'), { shadow: false });
    this.box(x + 0.05, 1.25, z + 0.017, 0.5, 0.01, 0.001, this.mats.paint('#d94c3b'), { shadow: false });
  }

  make_easel(it) {
    const [x, z] = this.center(it);
    const leg = (dx, rz) => {
      const l = this.box(x + dx, 0.8, z, 0.03, 1.6, 0.03, this.mats.oak);
      l.rotation.z = rz;
    };
    leg(-0.2, 0.12);
    leg(0.2, -0.12);
    this.box(x, 1.15, z + 0.05, 0.6, 0.45, 0.02, this.mats.paint('#f7f3ea'));
    this.box(x, 1.15, z + 0.062, 0.5, 0.35, 0.002, this.mats.paint('#d946ef', { roughness: 0.6 }), { shadow: false });
  }

  make_goldchest(it) {
    // the finance desk's safe
    const [x, z] = this.center(it);
    this.box(x, 0.4, z, it.w * 0.8, 0.8, it.d * 0.8, this.mats.darkMetal, { radius: 0.03 });
    this.cyl(x, 0.45, z + (it.d * 0.8) / 2 + 0.01, 0.08, 0.08, 0.03, this.mats.gold).rotation.x = Math.PI / 2;
  }

  make_scrollrack(it) {
    // the assistant's filing cabinet
    const [x, z] = this.center(it);
    this.box(x, 0.65, z, it.w * 0.8, 1.3, it.d * 0.7, this.mats.paint('#4b5563', { metalness: 0.6, roughness: 0.4 }), { radius: 0.01 });
    for (let k = 0; k < 4; k++) this.box(x, 0.2 + k * 0.3, z + (it.d * 0.7) / 2 + 0.005, 0.2, 0.02, 0.01, this.mats.chrome, { shadow: false });
  }

  // ---------- the people ----------

  buildPeople() {
    const arr = [...this.game.residents.values()];
    for (const r of arr) this.addPerson(r);
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 48), new THREE.MeshBasicMaterial({ color: '#ffd36b', transparent: true, opacity: 0.9, depthWrite: false }));
    this.selRing.rotation.x = -Math.PI / 2;
    this.selRing.visible = false;
    this.scene.add(this.selRing);
  }

  addPerson(r) {
    const a = r.data;
    const skin = new THREE.MeshStandardMaterial({ color: SKIN[r.index % SKIN.length], roughness: 0.62 });
    const shirt = new THREE.MeshStandardMaterial({ map: fabricTexture(a.color || '#6aa9ff', 70 + r.index), roughness: 0.88 });
    const pants = new THREE.MeshStandardMaterial({ color: ['#2b2f3a', '#3d3a36', '#1f2a3a', '#4a4036', '#2f3437', '#3a3f4b'][r.index % 6], roughness: 0.85 });
    const hairMat = new THREE.MeshStandardMaterial({ color: a.hair || '#2b1d1d', roughness: 0.75 });
    const shoe = new THREE.MeshStandardMaterial({ color: '#1c1c1f', roughness: 0.4 });
    const eye = new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.2 });
    const cap = (radius, len, mat) => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len, 6, 14), mat);
      m.castShadow = true;
      return m;
    };
    const root = new THREE.Group();
    const body = new THREE.Group(); // at the hips
    root.add(body);
    body.position.y = 0.95;
    const pelvis = cap(0.15, 0.12, pants);
    pelvis.rotation.z = Math.PI / 2;
    body.add(pelvis);
    const chest = new THREE.Group();
    chest.position.y = 0.06;
    body.add(chest);
    const torso = cap(0.17, 0.36, shirt);
    torso.position.y = 0.26;
    torso.scale.set(1, 1, 0.72);
    chest.add(torso);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 12), skin);
    neck.position.y = 0.58;
    chest.add(neck);
    const head = new THREE.Group();
    head.position.y = 0.7;
    chest.add(head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 28, 20), skin);
    skull.scale.set(0.92, 1.06, 1);
    skull.castShadow = true;
    head.add(skull);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.123, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 0.012, -0.012);
    hair.rotation.x = -0.25;
    hair.scale.set(0.95, 1.05, 1.03);
    head.add(hair);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), eye);
      e.position.set(s * 0.04, 0.015, 0.104);
      head.add(e);
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), skin);
    nose.position.set(0, -0.01, 0.115);
    head.add(nose);
    const arms = [];
    for (const s of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(s * 0.215, 0.46, 0);
      chest.add(shoulder);
      const upper = cap(0.052, 0.22, shirt);
      upper.position.y = -0.14;
      shoulder.add(upper);
      const elbow = new THREE.Group();
      elbow.position.y = -0.29;
      shoulder.add(elbow);
      const fore = cap(0.045, 0.2, skin);
      fore.position.y = -0.13;
      elbow.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), skin);
      hand.position.y = -0.28;
      hand.scale.set(0.8, 1, 0.7);
      elbow.add(hand);
      arms.push({ shoulder, elbow, side: s });
    }
    const legs = [];
    for (const s of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(s * 0.09, -0.02, 0);
      body.add(hip);
      const thigh = cap(0.074, 0.32, pants);
      thigh.position.y = -0.22;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -0.44;
      hip.add(knee);
      const shin = cap(0.062, 0.32, pants);
      shin.position.y = -0.21;
      knee.add(shin);
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.07, 0.24, 2, 0.03), shoe);
      foot.position.set(0, -0.45, 0.05);
      foot.castShadow = true;
      knee.add(foot);
      legs.push({ hip, knee, side: s });
    }
    // a wider, invisible shape to click on
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.9, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.95;
    hit.userData.agentId = r.id;
    root.add(hit);
    // its name tag, what it does, what it says
    const tag = document.createElement('div');
    tag.className = 'w3-tag';
    tag.style.setProperty('--w3-color', a.color || '#8cf');
    const label = new CSS2DObject(tag);
    label.center.set(0.5, 1);
    label.position.set(0, 2.0, 0);
    root.add(label);
    this.scene.add(root);
    this.residents.set(r.id, { r, root, body, chest, head, arms, legs, hit, tag, label, heading: 0, last: { x: r.x, y: r.y }, tagKey: '' });
  }

  // the rooms' names, on the floor by their doors (game.labels3d: set by the interface)
  updateRoomLabels() {
    const labels = this.game.labels3d || this.game.labels || {};
    // (from far away on a small screen they would cover each other)
    const near = this.camera.position.distanceTo(this.controls.target) < Math.max(30, this.canvas.clientWidth * 0.075);
    if (labels === this.roomLabelsFor && near === this.roomLabelsNear) return;
    this.roomLabelsFor = labels;
    this.roomLabelsNear = near;
    if (!this.roomLabels) {
      this.roomLabels = new Map();
      for (const room of rooms) {
        if (room.kind === 'hallway') continue;
        const el = document.createElement('div');
        el.className = 'w3-room';
        const obj = new CSS2DObject(el);
        const middle = room.y >= 8 && room.y < 14;
        obj.position.set(room.x + room.w / 2, 0.05, middle ? room.y + 0.55 : room.y + room.h - 0.4);
        this.scene.add(obj);
        this.roomLabels.set(room.id, { el, obj });
      }
    }
    for (const [id, { el, obj }] of this.roomLabels) {
      el.textContent = labels[id] || '';
      obj.visible = Boolean(labels[id]) && near;
    }
  }

  // ---------- each frame ----------

  render(dt) {
    const g = this.game;
    const t = g.time;
    this.updateDaylight();
    this.updateRoomLabels();
    for (const p of this.residents.values()) this.updatePerson(p, dt, t);
    this.updateScreens(t);
    this.updateWorld(t);
    this.updateCamera(dt);
    this.controls.update(dt);
    if (this.composer && this.quality > 0) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.adapt(dt);
  }

  // where an agent is, and how it stands, walks, sits, types or rests
  updatePerson(p, dt, t) {
    const r = p.r;
    if (!this.game.residents.has(r.id)) return;
    const moving = Boolean(r.path?.length);
    const dx = r.x - p.last.x;
    const dz = r.y - p.last.y;
    p.last = { x: r.x, y: r.y };
    let want = p.heading;
    if (moving && Math.hypot(dx, dz) > 1e-4) want = Math.atan2(dx, dz);
    else if (!moving && r.spot?.face) {
      const [fx, fz] = FACE[r.spot.face] || FACE.down;
      want = Math.atan2(fx, fz);
    }
    let diff = want - p.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    p.heading += diff * Math.min(1, dt * 10);
    const pose = moving ? 'walk' : r.pose || 'stand';
    const tag = r.spot?.tag || '';
    const seat = { desk: 0.47, couch: 0.45, armchair: 0.5, feast: 0.47, eat: 0.47, war: 0.47, read: 0.47 }[tag] ?? 0.47;
    p.root.position.set(r.x, 0, r.y);
    p.root.rotation.set(0, p.heading, 0);
    p.body.scale.set(1, 1, 1);
    p.label.position.y = pose === 'sleep' ? 1.0 : pose === 'sit' ? 1.6 : 2.0;
    const { body, chest, arms, legs, head } = p;
    body.rotation.set(0, 0, 0);
    chest.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    body.position.set(0, 0.95, 0);
    let jump = 0;
    if (r.emote?.jump && r.emote.until > t) jump = Math.abs(Math.sin(t * 7)) * 0.25;
    if (pose === 'walk') {
      const ph = r.walk * 1.1;
      const s = Math.sin(ph);
      for (const l of legs) {
        l.hip.rotation.set(s * 0.55 * l.side, 0, 0);
        l.knee.rotation.set(Math.max(0, -s * l.side) * 0.9, 0, 0);
      }
      for (const a of arms) {
        a.shoulder.rotation.set(-s * 0.45 * a.side, 0, a.side * 0.06);
        a.elbow.rotation.set(-0.25, 0, 0);
      }
      body.position.y = 0.95 + Math.abs(Math.cos(ph)) * 0.03;
    } else if (pose === 'sit') {
      body.position.set(0, seat + 0.06, 0.05);
      for (const l of legs) {
        l.hip.rotation.set(-1.5, 0, l.side * 0.05);
        l.knee.rotation.set(1.45, 0, 0);
      }
      const typing = tag === 'desk' && WORKING.has(r.status);
      for (const a of arms) {
        if (typing) {
          a.shoulder.rotation.set(-0.75 + Math.sin(t * 14 + a.side) * 0.04, 0, a.side * 0.12);
          a.elbow.rotation.set(-0.95, 0, 0);
        } else {
          a.shoulder.rotation.set(-0.35, 0, a.side * 0.1);
          a.elbow.rotation.set(-0.9, 0, 0);
        }
      }
      chest.rotation.x = typing ? 0.06 : -0.05;
      if (typing) head.rotation.x = 0.08;
    } else if (pose === 'sleep') {
      // lying on the daybed: the head to the north, on the pillow
      p.root.position.set(r.x + 0.05, 0, r.y + 0.32);
      p.root.rotation.set(0, 0, 0);
      p.heading = 0;
      body.position.set(0, 0.54, 0);
      body.rotation.set(-Math.PI / 2, 0, 0);
      for (const l of legs) {
        l.hip.rotation.set(0, 0, 0);
        l.knee.rotation.set(0.15, 0, 0);
      }
      for (const a of arms) {
        a.shoulder.rotation.set(0, 0, a.side * 0.18);
        a.elbow.rotation.set(-0.3, 0, 0);
      }
      body.scale.y = 1 + Math.sin(t * 1.6) * 0.008;
    } else {
      for (const l of legs) {
        l.hip.rotation.set(0, 0, l.side * 0.03);
        l.knee.rotation.set(0, 0, 0);
      }
      const breath = Math.sin(t * 2 + r.index) * 0.02;
      for (const a of arms) {
        a.shoulder.rotation.set(breath, 0, a.side * 0.08);
        a.elbow.rotation.set(-0.12, 0, 0);
      }
      head.rotation.y = Math.sin(t * 0.4 + r.index * 2) * 0.25;
    }
    body.position.y += jump;
    this.updateTag(p, t);
  }

  // the name tag: its name, what it's doing (and saying), results waiting
  updateTag(p, t) {
    const r = p.r;
    const g = this.game;
    const asking = r.status === 'asking';
    const icon = r.emote && r.emote.until > t ? r.emote.icon : asking ? '' : STATUS_ICON[r.status] || '';
    const name = r.data.name;
    const level = levelOf(r.data.stats?.done);
    const a = r.activity;
    const act = g.bubbles !== false && a?.text && ACTIVE.has(r.status) ? `${STATUS_ICON[r.status] || '⚙️'} ${a.text}${a.tps ? ` · ${Math.round(a.tps)} t/s` : ''}` : '';
    const pct = act && a.max > 0 && a.step > 0 ? Math.max(4, Math.min(100, Math.round((a.step / a.max) * 100))) : 0;
    const say = r.speech && r.speech.until > t && (!r.speechFrom || t >= r.speechFrom) ? r.speech.text : '';
    const unread = g.unread?.[r.id] || 0;
    const sel = g.selected === r.id;
    const key = `${name}|${icon}|${act}|${pct}|${say}|${unread}|${sel}|${level}|${asking}`;
    if (key === p.tagKey) return;
    p.tagKey = key;
    p.tag.className = `w3-tag${sel ? ' sel' : ''}${asking ? ' asking' : ''}`;
    p.tag.innerHTML = `${asking ? '<b class="w3-ask">!</b>' : ''}${say ? `<div class="w3-say">${esc(say)}</div>` : ''}${act ? `<div class="w3-act" style="--w3-pct:${pct}%">${esc(act)}</div>` : ''}<div class="w3-name">${unread && !asking ? `<span class="w3-scroll">📜${unread > 1 ? `<em>${unread}</em>` : ''}</span>` : ''}<i></i>${esc(name)}${level > 1 ? `<small>★${level}</small>` : ''}${icon ? ` <span>${icon}</span>` : ''}</div>`;
  }

  // the office screens: the agent's work while it works, its colour when it rests
  updateScreens(t) {
    for (const s of this.screens) {
      const r = [...this.game.residents.values()].find((x) => x.data.office === s.office);
      const status = r?.status || 'idle';
      const busy = WORKING.has(status);
      if (!busy && s.status === status && s.at >= 0) continue;
      if (busy && t - s.at < 0.35) continue;
      s.at = t;
      s.status = status;
      const g = s.ctx;
      const { width: w, height: h } = s.canvas;
      g.fillStyle = busy ? '#0e1420' : '#101521';
      g.fillRect(0, 0, w, h);
      if (busy) {
        g.font = '11px monospace';
        const lines = 11;
        for (let k = 0; k < lines; k++) {
          const len = 30 + ((k * 37 + Math.floor(t * 3)) % 140);
          g.fillStyle = k % 4 === 0 ? s.color : k % 3 === 0 ? '#8bd5ff' : '#c9d4e5';
          g.globalAlpha = 0.85;
          g.fillRect(12 + (k % 3) * 10, 10 + k * 12, len, 5);
        }
        g.globalAlpha = 1;
        g.fillStyle = s.color;
        g.fillRect(0, h - 6, ((t * 40) % w), 6);
      } else {
        const grad = g.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, shade(s.color, 0.35));
        grad.addColorStop(1, '#0b0f18');
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        g.fillStyle = status === 'error' ? '#ff6b6b' : status === 'done' ? '#7dffb0' : 'rgba(255,255,255,0.75)';
        g.font = 'bold 22px sans-serif';
        g.fillText(r?.data.name || '', 16, h - 20);
      }
      s.tex.needsUpdate = true;
      s.mat.emissiveIntensity = busy ? 1.6 : 0.55;
    }
    // the lobby's task screen: who waits for your answer
    const q = this.questBoard;
    if (q && this.game.time - q.at > 1) {
      q.at = this.game.time;
      const asking = [...this.game.residents.values()].filter((r) => r.status === 'asking');
      const g = q.ctx;
      g.fillStyle = '#0f1724';
      g.fillRect(0, 0, 512, 288);
      g.fillStyle = '#ffd36b';
      g.font = 'bold 30px sans-serif';
      g.fillText('TASK BOARD', 24, 48);
      g.font = '22px sans-serif';
      g.fillStyle = '#d8e2f0';
      if (!asking.length) g.fillText('All clear: nobody waits for you', 24, 110);
      asking.slice(0, 5).forEach((r, k) => {
        g.fillStyle = r.data.color || '#fff';
        g.fillRect(24, 88 + k * 40, 12, 24);
        g.fillStyle = '#ffffff';
        g.fillText(`${r.data.name} needs your answer`, 48, 108 + k * 40);
      });
      q.tex.needsUpdate = true;
    }
  }

  // the AI core, the fire, the gold, the robot arm, the LEDs
  updateWorld(t) {
    const w = this.game.world || {};
    if (this.core) {
      const state = w.aiState || 'none';
      const color = { ok: '#59d3ff', busy: '#ffb84d', down: '#ff5a5a', none: '#5a6170' }[state] || '#59d3ff';
      this.coreMat.emissive.set(color);
      const pulse = state === 'ok' ? (w.loaded ? 3 + Math.sin(t * 2.4) * 0.8 : 1.8) : state === 'busy' ? 2 + Math.sin(t * 6) * 1.2 : state === 'down' ? 0.8 + Math.sin(t * 9) * 0.6 : 0.3;
      this.coreMat.emissiveIntensity = pulse;
      this.core.rotation.y = t * 0.6;
      this.core.rotation.x = Math.sin(t * 0.4) * 0.3;
      this.core.position.y = 1.15 + Math.sin(t * 1.3) * 0.05;
      this.coreLight.color.set(color);
      this.coreLight.intensity = 4 + pulse * 3;
    }
    if (this.fireMesh) {
      this.fireMesh.material.emissiveIntensity = 2.6 + Math.sin(t * 9) * 0.4 + Math.sin(t * 23) * 0.25;
      this.fireLight.intensity = 8 + Math.sin(t * 9) * 1.5;
    }
    if (this.goldBars) this.goldBars.count = Math.max(2, Math.round(this.goldTotal * Math.max(0, Math.min(1, w.hoard ?? 0.4))));
    if (this.robotArm) {
      this.robotArm.base.rotation.y = Math.sin(t * 0.5) * 1.2;
      this.robotArm.a1.rotation.z = 0.5 + Math.sin(t * 0.8) * 0.35;
      this.robotArm.a2.rotation.z = -1.1 + Math.sin(t * 1.1) * 0.4;
    }
    if (this.holo) {
      this.holo.rotation.y = -Math.PI / 4 + Math.sin(t * 0.6) * 0.2;
      this.holo.material.opacity = 0.3 + Math.sin(t * 3) * 0.06;
    }
  }

  // the sun and the sky follow the hour of Agent HQ's clock (the PC's)
  updateDaylight() {
    const clock = this.game.clock || { hour: 12, minute: 0 };
    const h = clock.hour + (clock.minute || 0) / 60;
    if (this.lastHour !== undefined && Math.abs(h - this.lastHour) < 0.02) return;
    this.lastHour = h;
    const day = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI)); // 0 at night, 1 at noon
    const az = ((h - 6) / 12) * Math.PI; // east to west
    const elev = Math.max(0.08, day) * 1.1;
    // (from the south, the camera's side: a sun facing the camera mirrors in the polished floors and glares)
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), 0.3).normalize();
    this.sun.position.set(W / 2 + dir.x * 60, dir.y * 60, H / 2 + dir.z * 60);
    const warm = 1 - Math.min(1, day * 1.6);
    this.sun.color.setHSL(0.09, 0.4 + warm * 0.5, 0.72 + day * 0.18);
    this.sun.intensity = 0.25 + day * 2.6;
    const night = 1 - Math.min(1, day * 2.2);
    this.hemi.intensity = 0.25 + day * 0.4;
    this.scene.environmentIntensity = 0.3 + day * 0.35;
    const top = new THREE.Color().lerpColors(new THREE.Color('#0b1424'), new THREE.Color('#4f86d1'), Math.min(1, day * 1.5));
    const horizon = new THREE.Color().lerpColors(new THREE.Color('#1c2740'), warm > 0.5 && day > 0.02 ? new THREE.Color('#f2b78a') : new THREE.Color('#dce7f1'), Math.min(1, day * 2));
    this.skyUniforms.top.value.copy(top);
    this.skyUniforms.horizon.value.copy(horizon);
    this.skyUniforms.sunDir.value.copy(dir);
    this.scene.fog.color.copy(horizon);
    this.cityMat.emissiveIntensity = night * 1.6;
    if (this.towerMat) this.towerMat.emissiveIntensity = night * 1.2;
    this.mats.lamp.emissiveIntensity = 0.35 + night * 2.4;
    for (const l of this.nightLights) l.intensity = night * 9;
    this.renderer.toneMappingExposure = 0.95 + night * 0.25;
    if (this.bloom) this.bloom.strength = 0.22 + night * 0.23; // (softer by day: the sun is bright enough)
  }

  // ---------- effects, and lowering them when the frames come slowly ----------

  buildEffects() {
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(this.renderer, rt);
    composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.ao.output = GTAOPass.OUTPUT.Default;
    this.ao.blendIntensity = 0.85;
    this.ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0 });
    composer.addPass(this.ao);
    // (only what really shines: the AI core, lamps at night, not a sunlit floor)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.5, 1.6);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  // Slow frames for a few seconds: ambient occlusion goes first, then the
  // other effects and the sharpness; the game's Auto may then choose the 2.5D hall.
  // (Only with the detail on Auto: a level chosen in Settings stays.)
  adapt(dt) {
    if (this.detail !== 'auto' || this.quality === 0) return;
    if (dt > 0.034) this.slowFrames += 1;
    else this.slowFrames = Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames < 90) return;
    this.slowFrames = 0;
    this.quality -= 1;
    this.applyQuality();
  }

  // ---------- static furniture, merged by material ----------

  mergeStatic() {
    this.static.updateMatrixWorld(true);
    const byMat = new Map();
    const keep = [];
    this.static.traverse((o) => {
      if (!o.isMesh || o.userData.dynamic || o.userData.fire || o.material.transparent) {
        if (o.isMesh) keep.push(o);
        return;
      }
      const key = o.material.uuid + (o.castShadow ? 's' : 'n');
      if (!byMat.has(key)) byMat.set(key, { mat: o.material, shadow: o.castShadow, geos: [] });
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
      if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      byMat.get(key).geos.push(geo);
    });
    const merged = new THREE.Group();
    for (const { mat, shadow, geos } of byMat.values()) {
      const geo = mergeGeometries(geos, false);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      merged.add(mesh);
    }
    const loose = new THREE.Group();
    for (const o of keep) {
      const clone = new THREE.Mesh(o.geometry, o.material);
      o.matrixWorld.decompose(clone.position, clone.quaternion, clone.scale);
      clone.castShadow = o.castShadow;
      clone.receiveShadow = o.receiveShadow;
      clone.renderOrder = o.renderOrder;
      clone.userData = o.userData;
      if (o === this.fireMesh) this.fireMesh = clone;
      if (o === this.holo) this.holo = clone;
      loose.add(clone);
    }
    this.scene.remove(this.static);
    this.scene.add(merged, loose);
    this.static = merged;
  }

  // ---------- the camera: pan, turn, zoom; follow an agent; fit the floor ----------

  updateCamera(dt) {
    const c = this.controls;
    if (this.followId) {
      const p = this.residents.get(this.followId);
      if (p) this.camGoal = { target: new THREE.Vector3(p.r.x, 0.8, p.r.y), distance: this.camGoal?.distance ?? Math.min(12, this.camera.position.distanceTo(c.target)) };
    }
    if (this.camGoal) {
      const a = Math.min(1, dt * 5);
      const offset = this.camera.position.clone().sub(c.target);
      c.target.lerp(this.camGoal.target, a);
      const len = offset.length();
      const want = this.camGoal.distance ?? len;
      offset.setLength(len + (want - len) * a);
      this.camera.position.copy(c.target).add(offset);
      if (!this.followId && c.target.distanceTo(this.camGoal.target) < 0.01 && Math.abs(want - offset.length()) < 0.01) this.camGoal = null;
    }
    // (the target stays over the floor)
    c.target.x = Math.max(-2, Math.min(W + 2, c.target.x));
    c.target.z = Math.max(-2, Math.min(H + 2, c.target.z));
    c.target.y = Math.max(0, Math.min(2, c.target.y));
    if (this.selRing) {
      const p = this.residents.get(this.game.selected);
      this.selRing.visible = Boolean(p);
      if (p) {
        this.selRing.position.set(p.r.x, 0.01, p.r.y);
        this.selRing.material.opacity = 0.6 + Math.sin(this.game.time * 4) * 0.3;
      }
    }
  }

  // The floor the camera sees, as four grid points (for the minimap).
  viewOnGrid() {
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const at = new THREE.Vector3();
    const { right, bottom, top, left } = this.insets;
    const fw = this.canvas.clientWidth || 1;
    const fh = this.canvas.clientHeight || 1;
    const corners = [[left, top], [fw - right, top], [fw - right, fh - bottom], [left, fh - bottom]];
    return corners.map(([cx, cy]) => {
      ray.setFromCamera(new THREE.Vector2((cx / fw) * 2 - 1, -(cy / fh) * 2 + 1), this.camera);
      let hit = ray.ray.intersectPlane(plane, at) ? at.clone() : null;
      if (!hit || hit.distanceTo(this.camera.position) > 120) {
        const d = ray.ray.direction.clone().setY(0).normalize();
        hit = this.controls.target.clone().addScaledVector(d, 40);
      }
      return { x: Math.max(-6, Math.min(W + 6, hit.x)), y: Math.max(-6, Math.min(H + 6, hit.z)) };
    });
  }

  lookAt(x, y) {
    this.followId = null;
    this.camGoal = { target: new THREE.Vector3(x, 0, y), distance: this.camera.position.distanceTo(this.controls.target) };
    this.userMoved = true;
  }

  // The whole floor in the part of the screen the panels leave uncovered,
  // seen from the south-east and above (the farthest corners just fit).
  fit() {
    const c = this.controls;
    const target = new THREE.Vector3(W / 2, 0, H / 2);
    const fw = this.canvas.clientWidth || 1;
    const fh = this.canvas.clientHeight || 1;
    const { right, bottom, top, left } = this.insets;
    // (a tall view looks along the floor's length, from the east)
    const tall = (fw - left - right) / Math.max(1, fh - top - bottom) < 1;
    const dir = (tall ? new THREE.Vector3(0.85, 1.25, 0.3) : new THREE.Vector3(0.5, 1.15, 0.7)).normalize();
    const box = { x0: (left / fw) * 2 - 1, x1: ((fw - right) / fw) * 2 - 1, y0: 1 - ((fh - bottom) / fh) * 2, y1: 1 - (Math.min(top, fh * 0.4) / fh) * 2 };
    const corners = [];
    for (const x of [0, W]) for (const z of [0, H]) for (const y of [0, 2]) corners.push(new THREE.Vector3(x, y, z));
    const v = new THREE.Vector3();
    const fits = (d) => {
      this.camera.position.copy(target).addScaledVector(dir, d);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld(true);
      return corners.every((p) => {
        v.copy(p).project(this.camera);
        return v.x >= box.x0 && v.x <= box.x1 && v.y >= box.y0 && v.y <= box.y1;
      });
    };
    let lo = c.minDistance;
    let hi = c.maxDistance;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    c.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, Math.min(c.maxDistance, hi * 1.03));
    this.camGoal = null;
    c.update();
  }

  focus(id) {
    const p = this.residents.get(id);
    if (!p) return;
    this.camGoal = { target: new THREE.Vector3(p.r.x, 0.8, p.r.y), distance: 9 };
    this.userMoved = true;
  }

  follow(id) {
    this.followId = id || null;
    if (id) this.focus(id);
  }

  zoomBy(factor) {
    const c = this.controls;
    const offset = this.camera.position.clone().sub(c.target);
    const len = Math.max(c.minDistance, Math.min(c.maxDistance, offset.length() / factor));
    this.camGoal = { target: c.target.clone(), distance: len };
    this.userMoved = true;
  }

  panBy(dx, dy) {
    const c = this.controls;
    const dist = this.camera.position.distanceTo(c.target);
    const k = (dist * 0.0018);
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0).setY(0).normalize();
    const fwd = new THREE.Vector3(-right.z, 0, right.x);
    this.followId = null;
    const target = c.target.clone().addScaledVector(right, -dx * k).addScaledVector(fwd, -dy * k);
    this.camGoal = { target, distance: dist };
    this.userMoved = true;
  }

  resetCamera() {
    this.followId = null;
    this.userMoved = false;
    this.fit();
  }

  setInsets(right, bottom, top = 60, left = 0) {
    this.insets = { right, bottom, top, left };
    this.applyViewOffset();
    if (!this.userMoved) this.fit();
  }

  viewSize() {
    const { right, bottom, top, left } = this.insets;
    return { w: this.canvas.clientWidth - right - left, h: this.canvas.clientHeight - bottom - top };
  }

  // The floor is centred between the panels that cover the screen.
  applyViewOffset() {
    const fw = this.canvas.clientWidth || 1;
    const fh = this.canvas.clientHeight || 1;
    const { right, bottom, top, left } = this.insets;
    const ox = (right - left) / 2;
    const oy = (bottom - top) / 2;
    this.camera.setViewOffset(fw, fh, ox, oy, fw, fh);
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyViewOffset();
    this.labelRenderer.setSize(w, h);
    if (this.composer) {
      // (the composer keeps its own sharpness: it follows the renderer's; its passes, the composer's)
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
    if (!this.userMoved) this.fit();
  }

  // ---------- clicks: an agent opens its panel; an office, its agent ----------

  bindInput() {
    const c = this.canvas;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down = null;
    const pick = (e) => {
      const rect = c.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects([...this.residents.values()].map((p) => p.hit), false);
      if (hits.length) return hits[0].object.userData.agentId;
      // the floor: an office belongs to its agent
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const at = new THREE.Vector3();
      if (!ray.ray.intersectPlane(plane, at)) return null;
      const room = roomOf(Math.floor(at.x), Math.floor(at.z));
      if (room?.kind === 'office') for (const p of this.residents.values()) if (p.r.data.office === room.office) return p.r.id;
      return null;
    };
    c.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, at: performance.now() };
    });
    c.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) this.followId = null;
        down = null;
        return;
      }
      down = null;
      const id = pick(e);
      if (id) this.game.onSelect(id);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      c.style.cursor = pick(e) ? 'pointer' : 'grab';
    });
    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const at = new THREE.Vector3();
      if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), at)) this.camGoal = { target: at, distance: Math.max(5, this.camera.position.distanceTo(this.controls.target) * 0.6) };
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.controls.dispose();
    this.composer?.dispose?.();
    this.scene.traverse((o) => {
      o.geometry?.dispose?.();
      for (const m of [o.material].flat()) {
        if (!m) continue;
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
        m.dispose?.();
      }
    });
    this.envMap?.dispose();
    this.renderer.dispose();
    if (!this.lost) this.renderer.forceContextLoss();
    this.labelsEl.replaceChildren();
  }
}
