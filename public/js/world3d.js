// The realistic 3D headquarters: Agent HQ's world drawn in WebGL (three.js),
// when Graphics on this device is "Realistic 3D".
//
// It draws the same world as the 2.5D hall (world.js: every room, door,
// piece of furniture and spot; game.js: every agent, where it walks, sits,
// works and rests, what it's doing), as a modern AI company's glass
// pavilion on its own city block: oak-floored private offices behind glass,
// a marble lobby, a café, a meeting room, the server room with the AI core,
// the treasury, the maker lab and a library; outside, a plaza with a
// sculpture, reflecting pools and lawns, then the streets with a few cars,
// low-rise neighbours and the city's skyline. Only the look changes: the
// agents, their tasks and the rest work exactly the same.
//
//   the 2.5D hall        the 3D headquarters
//   chamber (bed, desk)  private office (day bed, desk with two screens)
//   great hall           lobby (fireplace, sofa, the task screen, long table)
//   tavern               café (coffee bar, fridges, tables)
//   war room             meeting room (conference table, wall screen)
//   arcane vault         server room (racks around the AI core)
//   treasury             treasury (gold bars in a glass case: today's budget)
//   forge                maker lab (3D printer, robot arm, benches)
//   library              library (tall shelves, reading desk)
//
// Day and night follow the PC's real clock (world3d-sky.js: the sun where
// it really is now). In the evening the street lamps, the city's windows,
// the cars' headlights and the HQ's lights come on; an office's light goes
// off when its agent leaves or goes to sleep, the meeting room's when it's
// empty.
//
// Realism comes from light more than from detail: a sky that lights and is
// reflected, a sun with soft shadows, painted surfaces with relief (normal
// maps), shadows baked into the floor under the furniture, ambient
// occlusion, bloom on lights, filmic tone mapping. Every edge is soft
// (rounded boxes, smooth round things: nothing faceted). Static furniture is
// merged into a few meshes per material, the city and the cars are
// instances, each person is one skinned mesh: the whole scene draws in a
// couple of hundred calls. Everything is made in code (no downloads).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { H, W, doorList, items, roomOf, rooms, spots, walls } from './world.js';
import { levelOf } from './models.js';
import { Sky } from './world3d-sky.js';
import { City, GROUND, MIN_ELEVATION } from './world3d-city.js';
import { loadPeople, lookReady, makePerson, prepareLook } from './world3d-people.js';
import { Motion } from './world3d-motion.js';
import { appearance } from './characters.js';
import { areaUV, blur, brushed, concrete, hedge, lathe, makeCanvas, planarUV, planks, rng, roundedBox, roundedCylinder, shade, slabs, toTexture, weave } from './world3d-kit.js';

const WALL_H = 2.9; // glass partitions
const OUTER_H = 3.3; // the pavilion's outer walls
const CUT_H = 1.1; // the outer walls on the camera's sides, cut away so the floor shows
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
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const _v = new THREE.Vector3();

// The floor's baked maps: the soft shadows under furniture and along walls
// (ambient occlusion), and the light pools of the lamps at night.
const SHADE_PX = 24; // pixels a metre
const LIGHT_PX = 16;

// The last touch of the picture: a soft darkening toward the corners.
const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, uAmount: { value: 0.22 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uAmount; varying vec2 vUv;
    void main() { vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float v = smoothstep(0.85, 0.2, length(d * vec2(1.0, 0.85))); c.rgb *= mix(1.0 - uAmount, 1.0, v); gl_FragColor = c; }`,
};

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
    this.frame = 0;
    this.disposed = false;
    this.lampMats = new Map(); // light group -> the emissive material of its lamps
    this.lightGroups = new Map(); // light group -> { pools, value, target }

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
    // (the shadows are redrawn every frame or every few, by the level of detail)
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.3, 2600);
    this.controls = new OrbitControls(this.camera, canvas);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.09;
    c.screenSpacePanning = false;
    c.minDistance = 1.45;
    c.maxDistance = 120;
    c.minPolarAngle = 0.12;
    // (never lower than the neighbours' roofs allow: they're kept under this line of sight)
    c.maxPolarAngle = Math.PI / 2 - MIN_ELEVATION;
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
        this.sky = new Sky(this, { center: new THREE.Vector3(W / 2, 0, H / 2) });
        this.buildIndoorLights();
      },
      () => {
        this.city = new City(this);
        this.city.materials();
        this.city.buildGround();
        this.city.buildLot();
      },
      () => this.city.buildBuildings(),
      () => {
        this.city.buildStreetThings();
        this.city.buildTrees();
        this.city.buildCars();
        this.city.buildLightMap();
      },
      () => {
        this.buildFloor();
        this.buildEnvelope();
        this.buildWalls();
        this.buildDoors();
      },
      () => this.buildFurniture(),
      () => this.buildPeople(),
      () => {
        this.bakeFloorShade();
        this.buildNightLights();
        this.mergeStatic();
      },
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
      await steps[i]();
      progress((i + 1) / (steps.length + 2));
      await nextFrame();
    }
    if (gone()) return false;
    this.sky.update(0, this.camera, { force: true });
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
    if (this.bloom) this.bloom.enabled = q >= 1;
    if (this.vignette) this.vignette.enabled = q >= 1;
    this.renderer.setPixelRatio(pixelRatioFor(q));
    const size = q >= 2 ? 4096 : q === 1 ? 2048 : 1024;
    const sun = this.sky?.sun;
    if (sun && sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    // (fewer samples of the edges on the fast level)
    if (this.composer) {
      const rt = this.composer.renderTarget1;
      const samples = q >= 1 ? 4 : 2;
      if (rt.samples !== samples) {
        for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
          t.samples = samples;
          t.dispose();
        }
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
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
    const surface = (s, o = {}) => m({ map: s.map, normalMap: s.normalMap, ...o });
    // the floors: each kind of room its own, with relief
    const floors = {
      office: planks({ base: '#bfaa90', seed: 3 }),
      library: planks({ base: '#6e4a2c', seed: 5, rows: 10 }),
      hall: slabs({ base: '#e7e3dc', seed: 11, n: 2, metres: 2.4, veins: 22, grain: 0.05, joint: '#bdb7ae', speck: 2500 }),
      treasury: slabs({ base: '#2d2f34', seed: 12, n: 2, metres: 2.4, veins: 26, grain: 0.08, joint: '#18191c', speck: 2500 }),
      tavern: slabs({ base: '#ddd6cb', seed: 14, n: 3, metres: 3, grain: 0.32, speck: 26000, joint: '#c7bfb3' }),
      warroom: weave({ base: '#5d636e', seed: 15, metres: 0.6, coarse: 1 }),
      vault: slabs({ base: '#9ca2a9', seed: 16, n: 4, metres: 2.4, grain: 0.06, joint: '#5d6269', speck: 2000 }),
      forge: concrete({ base: '#80848a', seed: 17, metres: 4, joints: false, pores: 0.05 }),
      hallway: concrete({ base: '#aeaaa3', seed: 13, metres: 4, joints: true, pores: 0.08 }),
    };
    this.floorMetres = Object.fromEntries(Object.entries(floors).map(([k, s]) => [k, s.metres]));
    const floorRough = { office: 0.5, library: 0.48, hall: 0.22, treasury: 0.2, tavern: 0.38, warroom: 0.95, vault: 0.45, forge: 0.3, hallway: 0.34 };
    this.floorMats = Object.fromEntries(Object.entries(floors).map(([k, s]) => [k, surface(s, { roughness: floorRough[k], normalScale: new THREE.Vector2(0.6, 0.6) })]));
    const oakV = planks({ base: '#c7aa86', seed: 9, rows: 2, size: 512, metres: 1.2 });
    const walnutV = planks({ base: '#654538', seed: 6, rows: 2, size: 512, metres: 1.2 });
    const metalN = brushed().normalMap;
    const fabricCool = weave({ base: '#606e70', seed: 31 });
    const fabricWarm = weave({ base: '#af7855', seed: 32 });
    const fabricLight = weave({ base: '#d9d4cb', seed: 33 });
    const slatsS = planks({ base: '#795744', seed: 21, rows: 28, size: 512, metres: 1.2 });
    const greenWall = hedge({ seed: 63, base: '#3d6b30', metres: 0.8 });
    return {
      oak: surface(oakV, { roughness: 0.5 }),
      walnut: surface(walnutV, { roughness: 0.46 }),
      deskTop: surface(oakV, { roughness: 0.38 }),
      marble: surface(floors.hall, { roughness: 0.2 }),
      darkMarble: surface(floors.treasury, { roughness: 0.2 }),
      plaster: m({ color: '#efece6', roughness: 0.9 }),
      stone: m({ color: '#d9d3c8', roughness: 0.62 }),
      cladding: surface(slabs({ base: '#cfc7ba', seed: 19, n: 2, metres: 2.4, grain: 0.14, joint: '#8f887d', speck: 9000 }), { roughness: 0.7 }),
      slats: surface(slatsS, { roughness: 0.6 }),
      greenWall: surface(greenWall, { roughness: 0.9, normalScale: new THREE.Vector2(1.4, 1.4) }),
      section: m({ color: '#26282c', roughness: 0.7 }),
      alu: m({ color: '#b5bac1', roughness: 0.32, metalness: 0.9, normalMap: metalN, normalScale: new THREE.Vector2(0.25, 0.25) }),
      darkMetal: m({ color: '#2a2d33', roughness: 0.38, metalness: 0.8 }),
      chrome: m({ color: '#eceff2', roughness: 0.06, metalness: 1 }),
      bronze: m({ color: '#9c7247', roughness: 0.25, metalness: 1 }),
      blackPlastic: m({ color: '#18191c', roughness: 0.42 }),
      whitePlastic: m({ color: '#f1f0ec', roughness: 0.34 }),
      leather: m({ color: '#3b2a20', roughness: 0.48 }),
      sofa: surface(fabricCool, { roughness: 0.96 }),
      sofaWarm: surface(fabricWarm, { roughness: 0.96 }),
      linen: surface(fabricLight, { roughness: 0.96 }),
      ceramic: m({ color: '#efebe4', roughness: 0.28 }),
      terracotta: m({ color: '#b4694a', roughness: 0.7 }),
      soil: m({ color: '#3b2b20', roughness: 1 }),
      leaf: this.leafMaterial('#3f7d3a'),
      leafDark: this.leafMaterial('#2d5e2e'),
      glass: new THREE.MeshPhysicalMaterial({ color: '#bed9e1', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, envMapIntensity: 1.25, specularIntensity: 0.8, depthWrite: false, side: THREE.DoubleSide }),
      frosted: new THREE.MeshPhysicalMaterial({ color: '#f1f4f6', roughness: 0.85, transparent: true, opacity: 0.3, envMapIntensity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
      screenOff: m({ color: '#0b0d12', roughness: 0.12, metalness: 0.2 }),
      gold: m({ color: '#d4a537', roughness: 0.28, metalness: 1 }),
      paper: m({ color: '#f7f3ea', roughness: 0.9 }),
      books: m({ map: this.booksTexture(), roughness: 0.8 }),
      wool: (hex) => once(`wool${hex}`, () => this.rugMaterial(hex)),
      paint: (hex, o = {}) => once(`paint${hex}${JSON.stringify(o)}`, () => m({ color: hex, roughness: 0.5, ...o })),
      light: (hex, intensity = 2, { own = false } = {}) => {
        const make = () => new THREE.MeshStandardMaterial({ color: '#000000', emissive: hex, emissiveIntensity: intensity, roughness: 1 });
        return own ? make() : once(`light${hex}${intensity}`, make);
      },
    };
  }

  // Plant leaves: a leaf with its midrib and veins, both sides.
  leafMaterial(base) {
    const c = makeCanvas(128, 256);
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 128, 0);
    grd.addColorStop(0, shade(base, 0.8));
    grd.addColorStop(0.5, shade(base, 1.12));
    grd.addColorStop(1, shade(base, 0.8));
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = shade(base, 1.45);
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(64, 0);
    g.lineTo(64, 256);
    g.stroke();
    g.lineWidth = 1.2;
    for (let y = 20; y < 250; y += 22) {
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(64, y);
        g.quadraticCurveTo(64 + s * 30, y - 6, 64 + s * 60, y - 22);
        g.stroke();
      }
    }
    return new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.62, side: THREE.DoubleSide });
  }

  // A rug: soft wool in a calm version of a colour, with a border in the colour itself.
  rugMaterial(hex) {
    const calm = `#${new THREE.Color(hex).lerp(new THREE.Color('#bdb5a8'), 0.68).getHexString()}`;
    const s = weave({ base: calm, seed: 40 + (parseInt(hex.slice(1), 16) % 97), size: 256, metres: 0.6, coarse: 2 });
    const mat = new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughness: 1, normalScale: new THREE.Vector2(1.2, 1.2) });
    mat.userData.border = `#${new THREE.Color(hex).lerp(new THREE.Color('#3a3530'), 0.25).getHexString()}`;
    return mat;
  }

  booksTexture() {
    const c = makeCanvas(512, 128);
    const g = c.getContext('2d');
    const r = rng(77);
    const palette = ['#7a2e2e', '#2e4a7a', '#2f6b4f', '#b08a2e', '#5a3a6e', '#d9d2c0', '#1f2a36', '#9a5b2e', '#3c6e7a', '#c4c0b4', '#e6e0d2', '#41403c'];
    let x = 0;
    while (x < 512) {
      const bw = 6 + r() * 12;
      const bh = 128 * (0.62 + r() * 0.36);
      const col = palette[Math.floor(r() * palette.length)];
      const grd = g.createLinearGradient(x, 0, x + bw, 0);
      grd.addColorStop(0, shade(col, 0.75));
      grd.addColorStop(0.5, col);
      grd.addColorStop(1, shade(col, 0.7));
      g.fillStyle = grd;
      g.fillRect(x, 128 - bh, bw - 1, bh);
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect(x + 1, 128 - bh + 6, bw - 3, 2);
      g.fillRect(x + 1, 128 - bh + 12, bw - 3, 1);
      x += bw;
      if (r() < 0.06) x += 14;
    }
    return toTexture(c);
  }

  // ---------- the lights inside: a few real lamps, and lamp materials per room ----------

  buildIndoorLights() {
    const point = (x, y, z, color, intensity, distance) => {
      const l = new THREE.PointLight(color, intensity, distance, 2);
      l.position.set(x, y, z);
      this.scene.add(l);
      return l;
    };
    // (always there: lights that come and go would rebuild every material's
    // shader; the other rooms' lamps are pools in the floor's light map)
    this.coreLight = point(27.0, 1.6, 11.5, '#6fd3ff', 14, 9);
    this.fireLight = point(0.9, 0.8, 10.6, '#ff9a4a', 10, 7);
    // the rooms' ceiling light at night: four soft lamps over the floor that
    // don't reach the street (a light everywhere would light the lawns too)
    this.ceiling = [[9, 5.5], [27, 5.5], [9, 16.5], [27, 16.5]].map(([x, z]) => point(x, 2.7, z, '#ffd9ad', 0, 15));
    this.indoor = new THREE.HemisphereLight('#ffe1bd', '#5a4c40', 0);
    this.scene.add(this.indoor);
  }

  // The emissive material of a light group's lamps (an office's, the lobby's…).
  lampMat(group) {
    if (!this.lampMats.has(group)) this.lampMats.set(group, new THREE.MeshStandardMaterial({ color: '#efe7da', emissive: '#ffd6a0', emissiveIntensity: 0.05, roughness: 0.85 }));
    return this.lampMats.get(group);
  }

  // ---------- the floor: one material per kind of room, rugs on top ----------

  buildFloor() {
    this.static = new THREE.Group();
    this.scene.add(this.static);
    for (const room of rooms) {
      const geo = roundedBox(room.w, 0.06, room.h, 0.004, 1);
      geo.translate(room.x + room.w / 2, -0.03, room.y + room.h / 2);
      planarUV(geo, this.floorMetres[room.kind] || 4);
      areaUV(geo, 0, 0, W, H);
      const mesh = new THREE.Mesh(geo, this.floorMats[room.kind] || this.floorMats.hallway);
      mesh.receiveShadow = true;
      this.static.add(mesh);
    }
    // the safety lines of the lab
    const stripe = this.mats.paint('#e0b326', { roughness: 0.5 });
    for (const [x, z, w, d] of [[30.2, 19.0, 5.6, 0.08], [30.2, 16.05, 0.08, 5.8]]) this.box(x + w / 2, 0.003, z + d / 2, w, 0.004, d, stripe, { shadow: false, radius: 0 });
  }

  // ---------- the pavilion's outside: the stone plinth, the entrance steps and canopy ----------

  buildEnvelope() {
    const depth = -GROUND;
    // the plinth the floor stands on
    this.box(W / 2, GROUND / 2 - 0.006, H / 2, W + 0.6, depth - 0.01, H + 0.6, this.mats.stone, { radius: 0.03 });
    // three steps down from the north corridor's door to the plaza
    for (let k = 0; k < 2; k++) {
      const top = -0.15 * k - 0.15;
      this.box(-0.3 - 0.36 * (k + 0.5), top / 2 + GROUND / 2, 7, 0.36, top - GROUND, 3.4 + k * 0.4, this.mats.stone, { radius: 0.02 });
    }
    // the canopy over the door, with its downlights
    this.box(-1.5, 3.16, 7, 3.4, 0.16, 4.6, this.mats.whitePlastic, { radius: 0.05 });
    this.box(-0.02, 3.1, 7, 0.06, 0.3, 4.6, this.mats.alu, { radius: 0.01 });
    for (const [dx, dz] of [[-1.2, -1.2], [-1.2, 1.2], [-2.4, 0]]) this.cyl(-0.3 + dx, 3.075, 7 + dz, 0.07, 0.07, 0.01, this.lampMat('outside'), { shadow: false, seg: 24 });
    // the name on the canopy's edge
    const sign = makeCanvas(512, 64);
    const g = sign.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 512, 64);
    g.fillStyle = '#23262b';
    g.font = '600 38px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('AGENT  HQ', 256, 34);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.3), new THREE.MeshStandardMaterial({ map: toTexture(sign), roughness: 0.6 }));
    face.position.set(-3.205, 3.16, 7);
    face.rotation.y = -Math.PI / 2;
    face.userData.dynamic = true;
    this.static.add(face);
  }

  // ---------- walls: glass between rooms, the curtain wall to the north ----------

  buildWalls() {
    const runs = new Map();
    for (const w of walls) {
      // the north corridor's west end is the entrance (glass doors, below)
      if (w.kind === 'back' && w.dir === 'v' && (w.ty === 6 || w.ty === 7)) continue;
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
    // the entrance: a glass double door in a dark frame, at the north corridor's end
    this.box(0, OUTER_H - 0.25, 7, 0.24, 0.5, 2, this.mats.cladding, { radius: 0.02 });
    for (const dz of [-1, 1]) this.box(0, (OUTER_H - 0.5) / 2, 7 + dz * 0.97, 0.12, OUTER_H - 0.5, 0.06, this.mats.darkMetal, { radius: 0.015 });
    this.box(0, (OUTER_H - 0.5) / 2, 7, 0.02, OUTER_H - 0.5, 1.88, this.mats.glass, { shadow: false, radius: 0 });
    for (const dz of [-0.2, 0.2]) this.box(-0.04, 1.1, 7 + dz, 0.03, 0.5, 0.025, this.mats.chrome, { radius: 0.01 });
    // the roof's edge over the full-height walls, cut through (a dark section line)
    this.box(W / 2, OUTER_H + 0.14, -0.1, W + 0.4, 0.28, 0.2, this.mats.section, { radius: 0.02 });
    this.box(-0.1, OUTER_H + 0.14, H / 2, 0.2, 0.28, H, this.mats.section, { radius: 0.02 });
    // the living wall at the south corridor's west end
    this.box(0.14, 1.55, 15, 0.08, 2.4, 1.7, this.mats.greenWall, { radius: 0.02 });
    this.box(0.12, 1.55, 15, 0.06, 2.56, 1.86, this.mats.walnut, { radius: 0.02 });
  }

  wallRun(w, len) {
    const horizontal = w.dir === 'h';
    const x0 = w.tx;
    const z0 = w.ty;
    const place = (offset, y, sx, sy, sz, mat, opts = {}) => {
      if (horizontal) this.box(x0 + offset, y, z0, sx, sy, sz, mat, opts);
      else this.box(x0, y, z0 + offset, sz, sy, sx, mat, opts);
    };
    if (w.kind === 'back' && horizontal) {
      // the curtain wall: floor-to-ceiling glass in slim aluminium frames, the city behind
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.03, this.mats.glass, { shadow: false, radius: 0 });
      for (let k = 0; k <= len + 0.01; k += 1.5) place(Math.min(k, len), OUTER_H / 2, 0.06, OUTER_H, 0.14, this.mats.alu, { radius: 0.012 });
      place(len / 2, 2.55, len, 0.05, 0.1, this.mats.alu, { radius: 0.01 });
      place(len / 2, 0.06, len, 0.12, 0.16, this.mats.alu, { radius: 0.012 });
      return;
    }
    if (w.kind === 'back') {
      // the west wall: warm wood slats inside, dark panels outside
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.09, this.mats.slats, { radius: 0.004 });
      if (horizontal) this.panel(x0 + len / 2, OUTER_H / 2, z0 - 0.09, len, OUTER_H, 0.09, this.mats.cladding, 2.4);
      else this.panel(x0 - 0.09, OUTER_H / 2, z0 + len / 2, 0.09, OUTER_H, len, this.mats.cladding, 2.4);
      return;
    }
    if (w.kind === 'front') {
      // the camera's sides: the glass wall cut away at hip height, its section dark on top
      place(len / 2, CUT_H / 2, len, CUT_H, 0.03, this.mats.glass, { shadow: false, radius: 0 });
      for (let k = 0; k <= len + 0.01; k += 1.5) place(Math.min(k, len), CUT_H / 2, 0.06, CUT_H, 0.14, this.mats.alu, { radius: 0.012 });
      place(len / 2, CUT_H + 0.03, len, 0.06, 0.18, this.mats.section, { radius: 0.01 });
      place(len / 2, 0.06, len, 0.12, 0.16, this.mats.alu, { radius: 0.012 });
      return;
    }
    // between rooms: glass partitions with a frosted band and slim frames
    place(len / 2, WALL_H / 2, len, WALL_H, 0.02, this.mats.glass, { shadow: false, radius: 0 });
    place(len / 2, 1.25, len, 0.095, 0.025, this.mats.frosted, { shadow: false, radius: 0 });
    place(len / 2, WALL_H, len, 0.06, 0.07, this.mats.alu, { radius: 0.012 });
    place(len / 2, 0.03, len, 0.06, 0.07, this.mats.alu, { radius: 0.012 });
    for (const at of [0, len]) place(at, WALL_H / 2, 0.06, WALL_H, 0.07, this.mats.alu, { radius: 0.012 });
  }

  // ---------- sliding glass doors in every doorway, opening as someone comes ----------

  buildDoors() {
    // one door per opening (doorways side by side make one wide door)
    const byLine = new Map();
    for (const d of doorList) {
      const vertical = d.y1 === d.y2; // tiles side by side in x: the wall between them runs along z
      const line = vertical ? Math.max(d.x1, d.x2) : Math.max(d.y1, d.y2);
      const at = vertical ? d.y1 : d.x1;
      const key = `${vertical ? 'v' : 'h'}:${line}`;
      if (!byLine.has(key)) byLine.set(key, []);
      byLine.get(key).push(at);
    }
    this.doors = [];
    for (const [key, ats] of byLine) {
      const [dir, line] = key.split(':');
      ats.sort((a, b) => a - b);
      let s = ats[0];
      for (let i = 1; i <= ats.length; i++) {
        if (i < ats.length && ats[i] === ats[i - 1] + 1) continue;
        const e = ats[i - 1] + 1;
        const mid = (s + e) / 2;
        const width = e - s;
        const vertical = dir === 'v';
        this.doors.push({ x: vertical ? Number(line) : mid, z: vertical ? mid : Number(line), vertical, width, open: 0 });
        if (i < ats.length) s = ats[i];
      }
    }
    // the leaves: instances (two a door), moved as they open; a track over each door
    const leaf = roundedBox(1, WALL_H - 0.12, 0.018, 0.006, 1);
    leaf.translate(0, (WALL_H - 0.12) / 2 + 0.02, 0);
    const band = new THREE.BoxGeometry(1, 0.1, 0.022);
    band.translate(0, 1.15, 0);
    this.doorLeaves = new THREE.InstancedMesh(leaf, this.mats.glass, this.doors.length * 2);
    this.doorBands = new THREE.InstancedMesh(band, this.mats.frosted, this.doors.length * 2);
    for (const m of [this.doorLeaves, this.doorBands]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.renderOrder = 1;
      this.scene.add(m);
    }
    for (const d of this.doors) {
      if (d.vertical) this.box(d.x, WALL_H - 0.03, d.z, 0.08, 0.06, d.width, this.mats.alu, { radius: 0.01 });
      else this.box(d.x, WALL_H - 0.03, d.z, d.width, 0.06, 0.08, this.mats.alu, { radius: 0.01 });
    }
    this.placeDoors(true);
  }

  placeDoors(force = false) {
    if (!this.doors) return;
    let changed = force;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    this.doors.forEach((d, i) => {
      if (!force && !d.moved) return;
      d.moved = false;
      changed = true;
      const half = d.width / 2;
      const slide = d.open * (half - 0.08);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.vertical ? Math.PI / 2 : 0);
      for (const side of [-1, 1]) {
        const along = side * (half / 2 + slide);
        // (the leaves slide along the wall, just in front of the fixed glass)
        p.set(d.vertical ? d.x + 0.03 : d.x + along, 0, d.vertical ? d.z + along : d.z + 0.03);
        s.set(half + 0.02, 1, 1);
        m.compose(p, q, s);
        const k = i * 2 + (side > 0 ? 1 : 0);
        this.doorLeaves.setMatrixAt(k, m);
        this.doorBands.setMatrixAt(k, m);
      }
    });
    if (changed) {
      this.doorLeaves.instanceMatrix.needsUpdate = true;
      this.doorBands.instanceMatrix.needsUpdate = true;
    }
  }

  updateDoors(dt) {
    if (!this.doors) return;
    const people = [...this.game.residents.values()];
    for (const d of this.doors) {
      const near = people.some((r) => Math.hypot(r.x - d.x, r.y - d.z) < 1.7);
      const want = near ? 1 : 0;
      if (Math.abs(want - d.open) < 0.001) continue;
      d.open = want > d.open ? Math.min(1, d.open + dt * 2.6) : Math.max(0, d.open - dt * 1.6);
      d.moved = true;
    }
    this.placeDoors();
  }

  // ---------- helpers that add a piece to the static scene ----------

  // A box with soft edges (radius 0 for a sharp one: thin glass, paint).
  box(x, y, z, w, h, d, mat, { shadow = true, radius = 0.012, rotY = 0, group = this.static } = {}) {
    const geo = radius ? roundedBox(w, h, d, radius) : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  // A flat box whose texture keeps its size by the metre on every face (stone panels on a long wall).
  panel(x, y, z, w, h, d, mat, metres) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const uv = geo.attributes.uv;
    // (the box's faces in order: ±x, ±y, ±z; each face's u and v run along two of its sides)
    const sides = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, (uv.getX(i) * sides[f][0]) / metres, (uv.getY(i) * sides[f][1]) / metres);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.static.add(mesh);
    return mesh;
  }

  // A round piece: smooth (40 sides), with soft rims unless it's a thin rod.
  cyl(x, y, z, r1, r2, h, mat, { seg = 40, shadow = true, group = this.static, soft = 0 } = {}) {
    const geo = soft && Math.abs(r1 - r2) < 1e-6 ? roundedCylinder(r1, h, soft, seg) : new THREE.CylinderGeometry(r1, r2, h, seg);
    const mesh = new THREE.Mesh(geo, mat);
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
    // the lobby's painting over the armchair, with its picture light
    this.painting(0.13, 1.85, 13.0, 1.5, 1.05, 'west', 2024);
    this.buildInteriors();
  }

  buildInteriors() {
    const m = this.mats;
    const warm = m.light('#ffdbab', 2.4);
    for (const z of [7,15]) {
      for (const edge of [-.82,.82]) {
        this.box(18,.006,z+edge,35.9,.009,.045,m.bronze,{shadow:false,radius:0});
        for (let i=0;i<6;i++) this.box(i*6+2,.012,z+edge,3.8,.008,.021,warm,{shadow:false,radius:0});
      }
    }
    // Brushed rings with separately lit diffusers, suspended over shared tables.
    for (const [x,z,r,y,stretch] of [[8,11,.77,2.52,1.8],[21,10.7,.98,2.7,1.55],[14.5,11.5,.57,2.43,1],[2.25,11,.59,2.7,1]]) {
      for (const [off,rad,mat] of [[0,.047,m.bronze],[-.04,.024,warm]]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r,rad,8,72),mat);
        ring.rotation.x=Math.PI/2;
        ring.position.set(x,y+off,z);
        ring.scale.x=stretch;
        this.static.add(ring);
      }
      for (const s of [-1,1]) this.cyl(x+s*r*stretch,(y+3.1)/2,z,.006,.006,3.1-y,m.darkMetal,{seg:8,shadow:false});
    }
    // Acoustic walnut fins and low planters along the side of each suite.
    for (const room of rooms.filter(r=>r.kind==='office')) {
      const {x,y:z,office} = room;
      const light = this.lampMat(room.id);
      this.box(x+.072,1.18,z+1.49,.065,2.36,2.8,m.walnut,{radius:0});
      for (let k=0;k<23;k++) this.box(x+.126,1.18,z+.19+k*.118,.05,2.36,.068,m.oak,{radius:.005});
      this.box(x+.156,2.33,z+1.49,.021,.029,2.78,light,{shadow:false});
      this.box(x+1.02,.068,z+1.966,1.38,.026,.026,light,{shadow:false});
      this.plant(x+1.28,z+2.36,.39,183+office,false,.59);
      if (z>0) {
        this.box(x+2.27,1.14,z+.072,1.37,2.28,.074,m.plaster);
        this.box(x+2.27,1.14,z+.119,1.13,1.68,.04,m.walnut);
        this.box(x+2.27,1.14,z+.148,1.06,1.61,.028,m.linen);
        for (const [dy,dx,r,mat] of [[.27,-.11,.32,m.sofaWarm],[-.25,.1,.36,m.sofa]]) {
          const disk = this.cyl(x+2.27+dx,1.14+dy,z+.17+dx*.02,r,r,.009,mat,{shadow:false});
          disk.rotation.x=Math.PI/2;
        }
        this.box(x+2.27,2.117,z+.185,1.16,.025,.05,light,{shadow:false});
      }
    }
  }

  // The room's light group a point is in ('office3', 'hall', …).
  groupAt(x, z) {
    const room = roomOf(Math.floor(x), Math.floor(z));
    return room ? room.id : 'hallN';
  }

  center(it) {
    return [it.x + it.w / 2, it.y + it.d / 2];
  }

  // An abstract painting in a thin oak frame, with a brass picture light.
  painting(x, y, z, w, h, wall, seed) {
    const c = makeCanvas(512, Math.round((512 * h) / w));
    const g = c.getContext('2d');
    const r = rng(seed);
    const cw = c.width;
    const ch = c.height;
    g.fillStyle = '#efe9dd';
    g.fillRect(0, 0, cw, ch);
    const palette = ['#c8553d', '#f28f3b', '#ffd5c2', '#588b8b', '#2d3047', '#e0b44c', '#93b7be'];
    for (let k = 0; k < 9; k++) {
      g.globalAlpha = 0.55 + r() * 0.4;
      g.fillStyle = palette[Math.floor(r() * palette.length)];
      g.beginPath();
      const cx = r() * cw;
      const cy = r() * ch;
      g.ellipse(cx, cy, 40 + r() * 150, 30 + r() * 110, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 0.9;
    for (let k = 0; k < 14; k++) {
      g.strokeStyle = palette[Math.floor(r() * palette.length)];
      g.lineWidth = 4 + r() * 16;
      g.lineCap = 'round';
      g.beginPath();
      const x0 = r() * cw;
      const y0 = r() * ch;
      g.moveTo(x0, y0);
      g.bezierCurveTo(r() * cw, r() * ch, r() * cw, r() * ch, r() * cw, r() * ch);
      g.stroke();
    }
    g.globalAlpha = 1;
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.75 }));
    const rot = wall === 'west' ? Math.PI / 2 : 0;
    art.rotation.y = rot;
    art.position.set(x + (wall === 'west' ? 0.026 : 0), y, z + (wall === 'west' ? 0 : 0.026));
    art.userData.dynamic = true;
    this.static.add(art);
    if (wall === 'west') {
      this.box(x, y, z, 0.05, h + 0.06, w + 0.06, this.mats.oak, { radius: 0.01 });
      this.box(x + 0.12, y + h / 2 + 0.1, z, 0.06, 0.04, w * 0.5, this.mats.bronze, { radius: 0.015 });
    }
  }

  make_generic(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.35, z, it.w * 0.9, 0.7, it.d * 0.9, this.mats.whitePlastic, { radius: 0.04 });
  }

  make_rug(it) {
    const [x, z] = this.center(it);
    const look = it.data.office !== undefined ? this.lookOf[it.data.office] : null;
    const color = look ? ['#6a7979','#998574','#807974','#758796','#606f69'][it.data.office % 5] : it.data.grand ? '#836555' : '#687876';
    if (it.data.runes) {
      // the server room's ring of light, on the floor round the AI core
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.22, 96), this.mats.light('#57d6ff', 1.6));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.006, z);
      this.static.add(ring);
      return;
    }
    const mat = this.mats.wool(color);
    // the rug, and a thin border in its colour
    const geo = roundedBox(it.w, 0.014, it.d, 0.006, 1);
    geo.translate(x, 0.007, z);
    planarUV(geo, 0.6);
    areaUV(geo, 0, 0, W, H);
    const rug = new THREE.Mesh(geo, mat);
    rug.receiveShadow = true;
    this.static.add(rug);
    const border = this.mats.paint(mat.userData.border, { roughness: 1 });
    for (const [bx, bz, bw, bd] of [[x, z - it.d / 2 + 0.12, it.w - 0.2, 0.05], [x, z + it.d / 2 - 0.12, it.w - 0.2, 0.05], [x - it.w / 2 + 0.12, z, 0.05, it.d - 0.2], [x + it.w / 2 - 0.12, z, 0.05, it.d - 0.2]]) this.box(bx, 0.0145, bz, bw, 0.002, bd, border, { shadow: false, radius: 0 });
  }

  // A single shared texture for the companion editor, so only the live
  // terminal needs to upload pixels as an agent works.
  editorScreen() {
    if (this.editorMat) return this.editorMat;
    const canvas = makeCanvas(512, 288);
    const g = canvas.getContext('2d');
    g.fillStyle = '#141824';
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#242c40';
    g.fillRect(0, 0, 512, 36);
    g.fillRect(0, 36, 104, 252);
    g.font = '16px monospace';
    g.fillStyle = '#92b7ff';
    g.fillText('HQ', 14, 24);
    g.fillText('JS   scene.js', 125, 24);
    g.fillStyle = '#bec5d8';
    ['src/', ' sky.js', ' city.js', ' scene.js', ' tests/'].forEach((line,i) => g.fillText(line, 9, 66 + i*25));
    const lines = [
      ['#b2a1ff','import { Scene } from "three"'],
      ['#7bd5e7','const hq = new Scene()'],
      ['#8895ad','// Morning light'],
      ['#9ec2ff','function sunrise(hour) {'],
      ['#dce4ed','  sky.update(hour)'],
      ['#ffb68f','  hq.add(sky.sun)'],
      ['#9ec2ff','}'],
      ['#8ad6b8','sunrise(8)'],
    ];
    lines.forEach(([color,line], i) => {
      g.fillStyle = '#77839c';
      g.fillText(String(i + 1), 122, 66 + i*25);
      g.fillStyle = color;
      g.fillText(line, 152, 66 + i*25);
    });
    g.fillStyle = '#405987';
    g.fillRect(0, 264, 512, 24);
    g.fillStyle = '#f2f4ff';
    g.fillText('main                         JavaScript   UTF-8', 12, 281);
    this.editorMat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: toTexture(canvas), emissiveIntensity: 1.15, roughness: .2 });
    return this.editorMat;
  }

  // the desk: oak top, black steel frame, two screens, keyboard, a lamp; its screens show the agent's work
  make_desk(it) {
    const [x, z] = this.center(it);
    const office = it.data.office;
    const look = this.lookOf[office] || { color: '#6aa9ff' };
    const top = 0.74;
    this.box(x, top, z, it.w, 0.035, it.d, this.mats.deskTop, { radius: 0.012 });
    for (const dx of [-1, 1]) {
      this.box(x + dx * (it.w / 2 - 0.08), top / 2, z, 0.045, top - 0.02, it.d * 0.82, this.mats.darkMetal, { radius: 0.015 });
      this.box(x + dx * (it.w / 2 - 0.08), 0.02, z, 0.06, 0.03, it.d * 0.86, this.mats.darkMetal, { radius: 0.012 });
    }
    this.box(x, top - 0.09, z - it.d / 2 + 0.07, it.w - 0.2, 0.12, 0.02, this.mats.darkMetal, { radius: 0.008 });
    // the screens (one canvas each office, drawn as the agent works)
    const canvas = makeCanvas(512, 288);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.15 });
    const screen = { office, canvas, ctx: canvas.getContext('2d'), tex, mat, color: look.color, at: -1, status: '' };
    this.screens.push(screen);
    for (const [dx, rot] of [[-0.33, 0.18], [0.33, -0.18]]) {
      const g = new THREE.Group();
      g.position.set(x + dx, top, z - it.d / 2 + 0.2);
      g.rotation.y = rot;
      this.static.add(g);
      const frame = this.add(g, new THREE.Mesh(roundedBox(0.62, 0.37, 0.025, 0.01), this.mats.blackPlastic));
      frame.position.set(0, 0.37, 0);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.595, 0.345), dx < 0 ? mat : this.editorScreen());
      face.position.set(0, 0.37, 0.0135);
      g.add(face);
      face.userData.dynamic = true;
      this.add(g, new THREE.Mesh(roundedBox(0.035, 0.2, 0.035, 0.012), this.mats.alu)).position.set(0, 0.1, -0.02);
      this.add(g, new THREE.Mesh(roundedCylinder(0.09, 0.012, 0.005, 32), this.mats.alu)).position.set(0, 0.008, -0.02);
    }
    const m = this.mats;
    this.box(x,top-.026,z+.32,1.54,.014,.025,this.lampMat('office'+office),{shadow:false});
    this.box(x+.06,top+.021,z+.15,.93,.005,.4,m.leather,{shadow:false,radius:.002});
    this.box(x,top+.032,z+.18,.42,.015,.135,m.linen,{radius:.006});
    for (let row=0; row<5; row++) {
      for (let col=0; col<15; col++) {
        if (row===4 && col>3 && col<10) continue;
        const space = row===4 && col===3;
        this.box(x+(col-7)*.026+(space?.078:0),top+.042,z+.13+row*.025,space?.18:.023,.006,.021,m.blackPlastic,{radius:0,shadow:false});
      }
    }
    this.box(x-.69,top+.025,z+.19,.09,.013,.17,m.alu,{rotY:-.14,shadow:false});
    this.box(x-.69,top+.033,z+.19,.083,.004,.161,m.screenOff,{rotY:-.14,shadow:false});
    this.cyl(x+.62,top+.112,z-.05,.032,.032,.004,m.leather,{seg:20,shadow:false});
    const handle = new THREE.Mesh(new THREE.TorusGeometry(.025,.005,6,16),m.ceramic);
    handle.position.set(x+.658,top+.069,z-.05);
    this.static.add(handle);
    this.box(x + 0.32, top + 0.034, z + 0.18, 0.06, 0.02, 0.1, this.mats.whitePlastic, { radius: 0.009 });
    // a desk lamp: an arm and a shade, lit with the office's lights
    const lx = x - it.w / 2 + 0.09;
    this.cyl(lx, top + 0.026, z - 0.06, 0.07, 0.07, 0.016, this.mats.darkMetal, { soft: 0.006, seg: 32 });
    const arm = this.cyl(lx + 0.013, top + 0.22, z - 0.06, 0.009, 0.009, 0.4, this.mats.darkMetal, { seg: 16 });
    arm.rotation.z = -0.065;
    const shadeGeo = lathe([[0.012, 0.06], [0.05, 0.04], [0.075, 0.0], [0.072, -0.004], [0.0, -0.004]], 32);
    const lampShade = new THREE.Mesh(shadeGeo, this.lampMat(`office${office}`));
    lampShade.position.set(lx + 0.026, top + 0.39, z - 0.06);
    lampShade.rotation.z = -0.5;
    lampShade.castShadow = false;
    this.static.add(lampShade);
    // a mug and papers
    this.cyl(x + 0.62, top + 0.065, z - 0.05, 0.036, 0.032, 0.09, this.mats.ceramic, { seg: 32 });
    this.box(x - 0.45, top + 0.02, z + 0.12, 0.21, 0.004, 0.3, this.mats.paper, { shadow: false, rotY: 0.2, radius: 0 });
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
        const leg = this.add(g, new THREE.Mesh(roundedBox(0.035, 0.03, 0.3, 0.012), this.mats.darkMetal));
        leg.position.set(Math.sin(a) * 0.15, 0.06, Math.cos(a) * 0.15);
        leg.rotation.y = a;
        this.add(g, new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), this.mats.blackPlastic)).position.set(Math.sin(a) * 0.29, 0.028, Math.cos(a) * 0.29);
      }
      this.add(g, new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 24), this.mats.chrome)).position.set(0, 0.25, 0);
      this.add(g, new THREE.Mesh(roundedBox(0.5, 0.08, 0.48, 0.035, 3), this.mats.blackPlastic)).position.set(0, 0.46, 0);
      const back = this.add(g, new THREE.Mesh(roundedBox(0.46, 0.56, 0.06, 0.03, 3), this.mats.sofa));
      back.position.set(0, 0.82, -0.25);
      back.rotation.x = -0.12;
      for (const s of [-1, 1]) this.add(g, new THREE.Mesh(roundedBox(0.04, 0.03, 0.26, 0.012), this.mats.blackPlastic)).position.set(s * 0.25, 0.66, -0.02);
      return;
    }
    const seat = kind === 'meeting' ? this.mats.leather : this.mats.paint('#2c3038', { roughness: 0.6 });
    for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) this.add(g, new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.012, 0.45, 16), this.mats.darkMetal)).position.set(dx, 0.225, dz);
    this.add(g, new THREE.Mesh(roundedBox(0.44, 0.05, 0.44, 0.02), seat)).position.set(0, 0.46, 0);
    this.add(g, new THREE.Mesh(roundedBox(0.42, 0.34, 0.04, 0.018), seat)).position.set(0, 0.68, -0.21);
  }

  // the agent's rest: an upholstered day bed in its office (the 2.5D hall's bed)
  make_bed(it) {
    const [x, z] = this.center(it);
    this.box(x, .104, z, it.w-.16, .15, it.d-.16, this.mats.walnut);
    for (const dx of [-.42,.43]) this.box(x+dx,.51,z-.57,.49,.24,.31,this.mats.linen,{radius:.1,rotY:dx*.28});
    this.box(x, 0.2, z, it.w, 0.24, it.d, this.mats.sofa, { radius: 0.06 });
    this.box(x + 0.02, 0.37, z, it.w - 0.1, 0.12, it.d - 0.08, this.mats.linen, { radius: 0.05 });
    this.box(x - it.w / 2 + 0.1, 0.48, z, 0.18, 0.46, it.d, this.mats.sofa, { radius: 0.07 });
    this.box(x + 0.08, 0.48, z - it.d / 2 + 0.3, 0.58, 0.13, 0.32, this.mats.paint('#f2efe8', { roughness: 0.9 }), { radius: 0.055 });
    // a throw at the foot, in the agent's colour
    const throwMat = it.data.office % 2 ? this.mats.sofaWarm : this.mats.sofa;
    this.box(x + 0.05, 0.44, z + it.d / 2 - 0.35, it.w - 0.16, 0.03, 0.5, throwMat, { radius: 0.012 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.cyl(x + dx * (it.w / 2 - 0.08), 0.04, z + dz * (it.d / 2 - 0.08), 0.02, 0.016, 0.08, this.mats.walnut, { seg: 16 });
  }

  make_chest(it) {
    const [x, z] = this.center(it);
    if (it.data.gold) {
      // the treasury's safes
      this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.darkMetal, { radius: 0.035 });
      const dial = this.cyl(x, 0.55, z + it.d / 2 + 0.012, 0.09, 0.09, 0.03, this.mats.chrome, { soft: 0.01 });
      dial.rotation.x = Math.PI / 2;
      return;
    }
    // a low oak credenza on slim legs, handleless (a groove under the top)
    this.box(x, 0.33, z, it.w, 0.5, it.d, this.mats.oak, { radius: 0.018 });
    this.box(x, 0.5, z + it.d / 2 + 0.001, it.w - 0.06, 0.012, 0.004, this.mats.paint('#3a2a1c'), { shadow: false, radius: 0 });
    this.box(x, 0.33, z + it.d / 2 + 0.001, 0.006, 0.4, 0.004, this.mats.paint('#3a2a1c'), { shadow: false, radius: 0 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.cyl(x + dx * (it.w / 2 - 0.06), 0.04, z + dz * (it.d / 2 - 0.06), 0.015, 0.012, 0.08, this.mats.darkMetal, { seg: 16 });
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
    this.add(g, new THREE.Mesh(roundedBox(len, h, 0.03, 0.006), wood)).position.set(0, h / 2, -depth / 2 + 0.015);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(roundedBox(0.035, h, depth, 0.01), wood)).position.set(s * (len / 2 - 0.0175), h / 2, 0);
    const shelves = Math.round(h / 0.42);
    for (let k = 0; k <= shelves; k++) {
      const y = 0.04 + (k * (h - 0.08)) / shelves;
      this.add(g, new THREE.Mesh(roundedBox(len, 0.03, depth, 0.008), wood)).position.set(0, y, 0);
      if (k < shelves) {
        const books = new THREE.Mesh(roundedBox(len - 0.08, 0.3, depth * 0.7, 0.006, 1), this.mats.books);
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
      const rail = this.box(x + dx, 1.25, z, 0.04, 2.5, 0.04, this.mats.alu, { radius: 0.015 });
      rail.rotation.x = -0.18;
    }
    for (let k = 0; k < 8; k++) this.box(x, 0.2 + k * 0.3, z - 0.05 + k * 0.05, 0.4, 0.03, 0.06, this.mats.alu, { radius: 0.01 });
  }

  make_readingdesk(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.05, it.d, this.mats.walnut, { radius: 0.015 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.cyl(x + dx * (it.w / 2 - 0.07), 0.36, z + dz * (it.d / 2 - 0.07), 0.025, 0.02, 0.72, this.mats.walnut, { seg: 20 });
    this.cyl(x, 0.98, z - 0.2, 0.01, 0.01, 0.42, this.mats.chrome, { seg: 16 });
    const shadeGeo = lathe([[0.02, 0.07], [0.09, 0.0], [0.11, -0.06], [0.0, -0.06]], 40);
    const sh = new THREE.Mesh(shadeGeo, this.lampMat('library'));
    sh.position.set(x, 1.24, z - 0.2);
    sh.castShadow = false;
    this.static.add(sh);
    this.box(x + 0.4, 0.78, z + 0.1, 0.3, 0.03, 0.22, this.mats.paper, { rotY: 0.3, radius: 0.004 });
  }

  make_globe(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.35, z, 0.03, 0.12, 0.7, this.mats.walnut, { seg: 32 });
    const c = makeCanvas(256, 128);
    const g = c.getContext('2d');
    g.fillStyle = '#2d5f8a';
    g.fillRect(0, 0, 256, 128);
    const r = rng(9);
    g.fillStyle = '#c8b27a';
    for (let i = 0; i < 18; i++) {
      g.beginPath();
      g.ellipse(r() * 256, 20 + r() * 88, 8 + r() * 26, 6 + r() * 16, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 48, 32), new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.3 }));
    ball.position.set(x, 0.96, z);
    ball.castShadow = true;
    this.static.add(ball);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.008, 10, 64), this.mats.bronze);
    ring.position.set(x, 0.96, z);
    ring.rotation.y = 0.4;
    this.static.add(ring);
  }

  // a holographic display (the library's floating book)
  make_floatingbook(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.5, z, 0.18, 0.22, 1.0, this.mats.darkMetal, { seg: 40 });
    const holo = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.45), new THREE.MeshBasicMaterial({ color: '#7fe3c4', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
    holo.position.set(x, 1.45, z);
    holo.rotation.y = -Math.PI / 4;
    holo.userData.dynamic = true;
    this.static.add(holo);
    this.holo = holo;
  }

  // floor lamps (the 2.5D hall's candelabra): a linen drum shade, lit with the room's lights
  make_candelabra(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.012, z, 0.16, 0.16, 0.024, this.mats.darkMetal, { soft: 0.008 });
    this.cyl(x, 0.8, z, 0.012, 0.012, 1.6, this.mats.darkMetal, { seg: 16 });
    const shadeGeo = lathe([[0.15, 0.13], [0.2, -0.13], [0.195, -0.135], [0.145, 0.135]], 48);
    const sh = new THREE.Mesh(shadeGeo, this.lampMat(this.groupAt(x, z)));
    sh.position.set(x, 1.62, z);
    sh.castShadow = false;
    this.static.add(sh);
  }

  make_fern(it) {
    const [x, z] = this.center(it);
    this.plant(x, z, 0.55 + ((it.x * 7 + it.y * 3) % 0.3), Math.round(it.x * 13 + it.y * 7));
  }

  // A potted plant: a turned ceramic pot, soil, and broad curved leaves on stems.
  plant(x, z, size, seed, big = false, y0 = 0) {
    const r = rng(seed);
    const h = 0.4 * size + 0.12;
    const pr = 0.16 * size + 0.05;
    const pot = lathe([[0, 0], [pr * 0.78, 0], [pr * 0.82, 0.02], [pr, h * 0.92], [pr * 1.04, h], [pr * 0.94, h], [pr * 0.9, h * 0.94], [0, h * 0.94]], 40);
    this.add(this.static, new THREE.Mesh(pot, r() < 0.5 ? this.mats.ceramic : this.mats.terracotta)).position.set(x, y0, z);
    this.cyl(x, y0 + h * 0.93, z, pr * 0.9, pr * 0.9, 0.02, this.mats.soil, { shadow: false, seg: 32 });
    // one curved leaf, used again and again
    if (!this.leafGeo) {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.bezierCurveTo(0.18, 0.2, 0.2, 0.62, 0, 1);
      shape.bezierCurveTo(-0.2, 0.62, -0.18, 0.2, 0, 0);
      const geo = new THREE.ShapeGeometry(shape, 10);
      const pos = geo.attributes.position;
      const uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const ly = pos.getY(i);
        // a gentle arch along the leaf, cupped across it
        pos.setZ(i, -Math.sin(ly * Math.PI * 0.9) * 0.16 - lx * lx * 1.6);
        uv.setXY(i, lx * 2.5 + 0.5, ly);
      }
      geo.computeVertexNormals();
      this.leafGeo = geo;
    }
    const n = big ? 22 : 14;
    const top = y0 + h * 0.95;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + r() * 0.5;
      const len = (0.32 + r() * 0.32) * size * (big ? 1.5 : 1.15) + 0.1;
      const tilt = 0.35 + r() * 0.85;
      const leaf = new THREE.Mesh(this.leafGeo, r() < 0.5 ? this.mats.leaf : this.mats.leafDark);
      leaf.scale.set(len * 0.75, len, len);
      leaf.position.set(x + Math.sin(a) * 0.03, top + 0.02 + r() * 0.12 * size, z + Math.cos(a) * 0.03);
      leaf.rotation.order = 'YXZ';
      leaf.rotation.set(-Math.PI / 2 + tilt, a, 0);
      leaf.castShadow = true;
      this.static.add(leaf);
    }
  }

  // the lobby's modern fireplace, set in a stone wall
  make_fireplace(it) {
    const [x, z] = this.center(it);
    this.box(x - 0.1, 1.1, z, 0.6, 2.2, it.d + 0.6, this.mats.darkMarble, { radius: 0.02 });
    const fire = this.box(x + 0.21, 0.55, z, 0.02, 0.28, it.d - 0.2, this.mats.light('#ff8a3c', 3.0, { own: true }), { shadow: false, radius: 0 });
    fire.userData.fire = true;
    this.fireMesh = fire;
    this.box(x + 0.22, 0.4, z, 0.04, 0.03, it.d - 0.2, this.mats.chrome, { shadow: false, radius: 0.01 });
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
    this.add(g, new THREE.Mesh(roundedBox(len, 0.3, 0.9, 0.07, 3), this.mats.sofaWarm)).position.set(0, 0.22, 0);
    this.add(g, new THREE.Mesh(roundedBox(len, 0.55, 0.22, 0.09, 3), this.mats.sofaWarm)).position.set(0, 0.48, -0.36);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(roundedBox(0.2, 0.48, 0.9, 0.08, 3), this.mats.sofaWarm)).position.set(s * (len / 2 - 0.1), 0.4, 0);
    for (let k = 0; k < 3; k++) this.add(g, new THREE.Mesh(roundedBox(len / 3 - 0.1, 0.13, 0.62, 0.06, 3), this.mats.sofaWarm)).position.set((k - 1) * (len / 3), 0.42, 0.08);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(roundedBox(0.42, 0.36, 0.12, 0.06, 3), this.mats.linen)).position.set(s * (len / 2 - 0.45), 0.62, -0.2);
  }

  make_armchair(it) {
    const [x, z] = this.center(it);
    const g = this.piece(x, z, 'up');
    this.add(g, new THREE.Mesh(roundedBox(0.8, 0.32, 0.8, 0.07, 3), this.mats.leather)).position.set(0, 0.24, 0);
    this.add(g, new THREE.Mesh(roundedBox(0.8, 0.5, 0.18, 0.08, 3), this.mats.leather)).position.set(0, 0.55, -0.32);
    for (const s of [-1, 1]) this.add(g, new THREE.Mesh(roundedBox(0.16, 0.36, 0.8, 0.07, 3), this.mats.leather)).position.set(s * 0.33, 0.45, 0);
  }

  // the task screen in the lobby (the 2.5D hall's quest board): agents who need your answer wait here
  make_questboard(it) {
    const [x, z] = this.center(it);
    for (const dx of [-0.6, 0.6]) this.box(x + dx, 0.6, z, 0.05, 1.2, 0.05, this.mats.alu, { radius: 0.015 });
    this.box(x, 1.45, z, it.w + 0.1, 0.9, 0.06, this.mats.blackPlastic, { radius: 0.015 });
    const canvas = makeCanvas(512, 288);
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
    this.box(x, 0.74, z, it.w, 0.06, it.d, this.mats.oak, { radius: 0.025 });
    for (const dx of [-1, 1]) this.box(x + dx * (it.w / 2 - 0.3), 0.36, z, 0.08, 0.72, it.d - 0.2, this.mats.darkMetal, { radius: 0.02 });
    for (let k = 0; k < 3; k++) this.cyl(x - 0.8 + k * 0.8, 0.83, z, 0.04, 0.05, 0.12, this.mats.ceramic, { seg: 32 });
  }

  // tall bronze planters with a plant (the 2.5D hall's braziers)
  make_brazier(it) {
    const [x, z] = this.center(it);
    const geo = lathe([[0, 0], [0.15, 0], [0.17, 0.05], [0.2, 0.86], [0.21, 0.9], [0.19, 0.9], [0, 0.9]], 48);
    this.add(this.static, new THREE.Mesh(geo, this.mats.bronze)).position.set(x, 0, z);
    // (the plant's pot sits inside the planter, its rim just under the planter's)
    this.plant(x, z, 0.3, Math.round(it.x * 31 + it.y * 17), true, 0.68);
  }

  // a sculpture: a polished bronze loop on a white plinth (the 2.5D hall's suits of armour)
  make_suitofarmor(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, 0.5, 0.9, 0.5, this.mats.plaster, { radius: 0.02 });
    class Eight extends THREE.Curve {
      getPoint(t, target = new THREE.Vector3()) {
        const a = t * Math.PI * 2;
        return target.set(Math.sin(a) * 0.2, Math.sin(2 * a) * 0.13 + 0.22, Math.cos(a) * 0.08 * Math.sin(a * 3));
      }
    }
    const knot = new THREE.Mesh(new THREE.TubeGeometry(new Eight(), 160, 0.035, 16, true), this.mats.bronze);
    knot.position.set(x, 0.9, z);
    knot.castShadow = true;
    this.static.add(knot);
  }

  // ---- the café ----
  make_bar(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.5, z, it.w, 1.0, it.d, this.mats.walnut, { radius: 0.025 });
    this.box(x, 1.02, z, it.w + 0.1, 0.05, it.d + 0.1, this.mats.marble, { radius: 0.015 });
    this.box(x - 0.6, 1.25, z - 0.1, 0.45, 0.4, 0.38, this.mats.chrome, { radius: 0.05 });
    for (let k = 0; k < 4; k++) this.cyl(x + 0.1 + k * 0.22, 1.095, z + 0.15, 0.04, 0.034, 0.09, this.mats.ceramic, { seg: 32 });
  }

  make_cauldron(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.whitePlastic, { radius: 0.035 });
    this.box(x, 1.12, z, it.w * 0.8, 0.44, it.d * 0.7, this.mats.chrome, { radius: 0.06 });
    this.box(x, 1.14, z + it.d * 0.36, 0.2, 0.1, 0.01, this.mats.light('#7fd6ff', 1.0), { shadow: false, radius: 0 });
  }

  // fridges with glass doors
  make_barrels(it) {
    const [x, z] = this.center(it);
    const alongZ = it.face === 'x';
    this.box(x, 0.95, z, it.w, 1.9, it.d, this.mats.alu, { radius: 0.025 });
    this.box(x + (alongZ ? -it.w / 2 - 0.005 : 0), 0.95, z + (alongZ ? 0 : it.d / 2 + 0.005), alongZ ? 0.01 : it.w * 0.9, 1.6, alongZ ? it.d * 0.9 : 0.01, this.mats.light('#dff4ff', 0.6), { shadow: false, radius: 0 });
  }

  make_taverntable(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.04, it.d, this.mats.marble, { radius: 0.018 });
    this.cyl(x - it.w / 4, 0.37, z, 0.035, 0.035, 0.72, this.mats.darkMetal, { seg: 24 });
    this.cyl(x + it.w / 4, 0.37, z, 0.035, 0.035, 0.72, this.mats.darkMetal, { seg: 24 });
    this.cyl(x + 0.2, 0.81, z, 0.04, 0.034, 0.1, this.mats.ceramic, { seg: 32 });
  }

  make_shelfbottles(it) {
    const [x, z] = this.center(it);
    for (let k = 0; k < 3; k++) this.box(x, 0.9 + k * 0.4, z, it.w, 0.03, it.d, this.mats.oak, { radius: 0.008 });
    const r = rng(5);
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 5; j++) {
        const hgt = 0.16 + r() * 0.08;
        const bottle = lathe([[0, 0], [0.04, 0], [0.042, 0.01], [0.04, hgt * 0.62], [0.016, hgt * 0.82], [0.014, hgt], [0, hgt]], 24);
        this.add(this.static, new THREE.Mesh(bottle, this.mats.paint(['#c94f3d', '#3d7ac9', '#e6c25a', '#57a86b'][Math.floor(r() * 4)], { roughness: 0.15 }))).position.set(x, 0.915 + k * 0.4, z - it.d / 2 + 0.15 + j * 0.26);
      }
    }
  }

  // ---- the meeting room ----
  make_wartable(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.74, z, it.w, 0.06, it.d, this.mats.darkMarble, { radius: 0.03 });
    this.box(x, 0.37, z, it.w * 0.5, 0.72, it.d * 0.4, this.mats.darkMetal, { radius: 0.03 });
    this.box(x, 0.773, z, it.w * 0.5, 0.004, it.d * 0.4, this.mats.light('#3a8bd6', 0.5), { shadow: false, radius: 0 });
  }

  make_strategyboard(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.5, z, 0.05, 1.1, it.d + 0.4, this.mats.blackPlastic, { radius: 0.015 });
    const c = makeCanvas(512, 300);
    const g = c.getContext('2d');
    g.fillStyle = '#0d1b2a';
    g.fillRect(0, 0, 512, 300);
    g.strokeStyle = 'rgba(120,190,255,0.25)';
    for (let k = 0; k < 512; k += 32) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k, 300);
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
    const face = new THREE.Mesh(new THREE.PlaneGeometry(it.d + 0.3, 1.0), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: toTexture(c), emissiveIntensity: 0.8 }));
    face.position.set(x + 0.03, 1.5, z);
    face.rotation.y = Math.PI / 2;
    face.userData.dynamic = true;
    this.static.add(face);
  }

  make_bannerstand(it) {
    const [x, z] = this.center(it);
    const look = it.data.office !== undefined ? this.lookOf[it.data.office] : null;
    this.box(x, 0.02, z, 0.4, 0.04, 0.3, this.mats.darkMetal, { radius: 0.012 });
    this.cyl(x, 1.0, z, 0.012, 0.012, 2.0, this.mats.alu, { seg: 16 });
    this.box(x, 1.2, z + 0.02, 0.5, 1.4, 0.01, this.mats.paint(look?.color || it.data.color || '#7a1f1f', { roughness: 0.8 }), { shadow: false, radius: 0.004 });
  }

  // ---- the server room: racks round the AI core ----
  make_pylon(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.05, z, it.w, 2.1, it.d, this.mats.blackPlastic, { radius: 0.025 });
    const r = rng(Math.round(it.x * 10 + it.y));
    for (let k = 0; k < 14; k++) this.box(x + (r() - 0.5) * it.w * 0.6, 0.25 + k * 0.13, z + it.d / 2 + 0.004, 0.03, 0.012, 0.004, this.mats.light(r() < 0.8 ? '#4dff9a' : '#5ec8ff', 2.5), { shadow: false, radius: 0 });
  }

  make_greatcrystal(it) {
    const [x, z] = this.center(it);
    this.cyl(x, 0.12, z, 0.6, 0.6, 0.24, this.mats.darkMetal, { soft: 0.03, seg: 64 });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.8, 64, 1, true), this.mats.glass);
    tube.position.set(x, 1.14, z);
    this.static.add(tube);
    this.cyl(x, 2.08, z, 0.48, 0.48, 0.1, this.mats.darkMetal, { soft: 0.02, seg: 64 });
    for (const y of [0.26, 2.02]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.012, 10, 96), this.mats.light('#57d6ff', 2.2));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y, z);
      this.static.add(ring);
    }
    this.coreMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#59d3ff', emissiveIntensity: 3, roughness: 0.2 });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.26, 48, 32), this.coreMat);
    core.position.set(x, 1.15, z);
    this.scene.add(core);
    this.core = core;
  }

  // ---- the treasury: gold bars in a glass case (the day's budget) ----
  make_goldpile(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.darkMarble, { radius: 0.025 });
    const glass = this.box(x, 1.25, z, it.w, 0.7, it.d, this.mats.glass, { shadow: false, radius: 0.01 });
    glass.renderOrder = 2;
    const bar = roundedBox(0.24, 0.07, 0.11, 0.015);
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
    this.box(x, 0.74, z, it.w, 0.05, it.d, this.mats.walnut, { radius: 0.015 });
    this.box(x, 0.37, z, it.w - 0.1, 0.7, it.d - 0.1, this.mats.walnut, { radius: 0.015 });
    this.box(x - 0.4, 0.86, z - 0.1, 0.3, 0.18, 0.25, this.mats.blackPlastic, { radius: 0.025 });
    this.box(x + 0.3, 0.775, z, 0.4, 0.02, 0.3, this.mats.paper, { rotY: -0.15, radius: 0.004 });
  }

  make_pillar(it) {
    const [x, z] = this.center(it);
    this.cyl(x, OUTER_H / 2, z, 0.28, 0.28, OUTER_H, this.mats.plaster, { seg: 64 });
  }

  // ---- the maker lab ----
  make_furnace(it) {
    const [x, z] = this.center(it);
    // a big industrial 3D printer: a cabinet with a lit window
    this.box(x, 1.0, z, it.w, 2.0, it.d, this.mats.darkMetal, { radius: 0.035 });
    this.box(x + it.w / 2 + 0.005, 1.1, z, 0.01, 1.2, it.d - 0.3, this.mats.light('#ffb36b', 1.2), { shadow: false, radius: 0 });
    this.box(x + it.w / 2 + 0.01, 1.85, z, 0.01, 0.12, 0.5, this.mats.light('#58c4ff', 1.5), { shadow: false, radius: 0 });
  }

  make_anvil(it) {
    const [x, z] = this.center(it);
    // a robot arm on a stand
    this.cyl(x, 0.35, z, 0.18, 0.22, 0.7, this.mats.whitePlastic, { seg: 40 });
    const arm = new THREE.Group();
    arm.position.set(x, 0.72, z);
    this.scene.add(arm);
    const orange = this.mats.paint('#f08a24', { roughness: 0.38 });
    const seg = (len) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, len, 10, 24), orange);
      m.position.y = len / 2;
      m.castShadow = true;
      g.add(m);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), this.mats.darkMetal);
      joint.castShadow = true;
      g.add(joint);
      return g;
    };
    const a1 = seg(0.5);
    const a2 = seg(0.4);
    a2.position.y = 0.55;
    a1.add(a2);
    arm.add(a1);
    this.robotArm = { a1, a2, base: arm };
  }

  make_forgebench(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.9, z, it.w, 0.05, it.d, this.mats.oak, { radius: 0.012 });
    for (const dx of [-1, 1]) this.box(x + dx * (it.w / 2 - 0.05), 0.45, z, 0.05, 0.9, it.d, this.mats.darkMetal, { radius: 0.015 });
    this.box(x - 0.4, 1.02, z, 0.36, 0.2, 0.26, this.mats.blackPlastic, { radius: 0.025 });
    this.box(x + 0.35, 0.95, z, 0.3, 0.05, 0.2, this.mats.paint('#2f8a4a', { roughness: 0.4 }), { radius: 0.01 });
  }

  make_quench(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.45, z, it.w, 0.9, it.d, this.mats.chrome, { radius: 0.035 });
  }

  make_grindstone(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.6, z, it.w, 1.2, it.d, this.mats.whitePlastic, { radius: 0.045 });
    this.box(x, 0.8, z + it.d / 2 + 0.005, it.w * 0.7, 0.4, 0.01, this.mats.screenOff, { shadow: false, radius: 0 });
  }

  make_toolrack(it) {
    const [x, z] = this.center(it);
    this.box(x, 1.3, z, 0.04, 1.2, it.d, this.mats.paint('#3b4b5a'), { radius: 0.01 });
    const r = rng(12);
    for (let k = 0; k < 8; k++) this.box(x - 0.04, 0.9 + r() * 0.8, z - it.d / 2 + 0.15 + r() * (it.d - 0.3), 0.03, 0.18 + r() * 0.15, 0.04, this.mats.paint(['#d94c3b', '#e6c25a', '#9aa3ad'][k % 3]), { radius: 0.01 });
  }

  // ---- the corridors ----
  make_well(it) {
    const [x, z] = this.center(it);
    // a water cooler
    this.box(x, 0.5, z, 0.36, 1.0, 0.36, this.mats.whitePlastic, { radius: 0.05 });
    const bottle = new THREE.Mesh(lathe([[0, -0.21], [0.13, -0.21], [0.14, -0.19], [0.14, 0.14], [0.06, 0.21], [0.04, 0.24], [0, 0.24]], 40), new THREE.MeshPhysicalMaterial({ color: '#9fd4ff', roughness: 0.05, transparent: true, opacity: 0.5, depthWrite: false }));
    bottle.position.set(x, 1.22, z);
    this.static.add(bottle);
  }

  make_crates(it) {
    const [x, z] = this.center(it);
    const card = this.mats.paint('#b8915c', { roughness: 0.95 });
    this.box(x - 0.15, 0.22, z, 0.6, 0.44, 0.5, card, { radius: 0.01 });
    this.box(x + 0.25, 0.18, z + 0.05, 0.45, 0.36, 0.4, card, { radius: 0.01 });
    this.box(x + 0.05, 0.6, z, 0.4, 0.32, 0.35, card, { radius: 0.01 });
  }

  // the agents' crafts: a modern thing for each office (the 2.5D hall's props)
  make_telescope(it) {
    const [x, z] = this.center(it);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const leg = this.cyl(x + Math.sin(a) * 0.18, 0.5, z + Math.cos(a) * 0.18, 0.012, 0.012, 1.0, this.mats.darkMetal, { seg: 12 });
      leg.rotation.set(Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2);
    }
    const tube = this.cyl(x, 1.12, z, 0.06, 0.09, 0.8, this.mats.whitePlastic, { seg: 40 });
    tube.rotation.z = 0.9;
  }

  make_alchemy(it) {
    // the analyst's standing desk with a curved screen
    const [x, z] = this.center(it);
    this.box(x, 1.05, z, it.w, 0.04, it.d * 0.7, this.mats.whitePlastic, { radius: 0.012 });
    this.box(x, 0.52, z, 0.06, 1.04, 0.06, this.mats.darkMetal, { radius: 0.02 });
    this.box(x, 1.35, z - 0.15, 0.8, 0.45, 0.03, this.mats.blackPlastic, { radius: 0.012 });
    this.box(x, 1.35, z - 0.134, 0.76, 0.41, 0.004, this.mats.light('#2a9d8f', 0.8), { shadow: false, radius: 0 });
  }

  make_lectern(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.55, z, 0.45, 1.1, 0.35, this.mats.walnut, { radius: 0.025 });
    this.box(x, 1.12, z, 0.5, 0.03, 0.4, this.mats.walnut, { radius: 0.01 }).rotation.x = 0.25;
    this.box(x, 1.15, z, 0.3, 0.01, 0.22, this.mats.paper, { radius: 0.003 }).rotation.x = 0.25;
  }

  make_workbench(it) {
    // the engineer's own server rack
    const [x, z] = this.center(it);
    this.box(x, 0.9, z, it.w * 0.8, 1.8, it.d * 0.8, this.mats.blackPlastic, { radius: 0.025 });
    for (let k = 0; k < 10; k++) this.box(x, 0.2 + k * 0.16, z + (it.d * 0.8) / 2 + 0.004, 0.03, 0.012, 0.004, this.mats.light('#4dff9a', 2), { shadow: false, radius: 0 });
  }

  make_noticeboard(it) {
    // the marketer's mood board
    const [x, z] = this.center(it);
    this.box(x, 1.35, z, it.w, 0.9, 0.04, this.mats.paint('#d9cbb3', { roughness: 0.95 }), { radius: 0.012 });
    const r = rng(41);
    for (let k = 0; k < 8; k++) this.box(x - it.w / 2 + 0.12 + r() * (it.w - 0.24), 1.05 + r() * 0.6, z + 0.025, 0.14, 0.1, 0.004, this.mats.paint(['#ff8a3d', '#ffd36b', '#7cc6fe', '#f28ab2'][k % 4]), { shadow: false, radius: 0 });
    for (const dx of [-0.35, 0.35]) this.cyl(x + dx, 0.45, z, 0.018, 0.018, 0.9, this.mats.alu, { seg: 16 });
  }

  make_armorstand(it) {
    // the strategist's whiteboard
    const [x, z] = this.center(it);
    this.box(x, 1.3, z, it.w, 0.85, 0.03, this.mats.whitePlastic, { radius: 0.012 });
    for (const dx of [-0.38, 0.38]) this.box(x + dx, 0.45, z, 0.03, 0.9, 0.3, this.mats.alu, { radius: 0.01 });
    this.box(x - 0.1, 1.4, z + 0.017, 0.45, 0.01, 0.001, this.mats.paint('#2d6cdf'), { shadow: false, radius: 0 });
    this.box(x + 0.05, 1.25, z + 0.017, 0.5, 0.01, 0.001, this.mats.paint('#d94c3b'), { shadow: false, radius: 0 });
  }

  make_easel(it) {
    const [x, z] = this.center(it);
    const leg = (dx, rz) => {
      const l = this.box(x + dx, 0.8, z, 0.03, 1.6, 0.03, this.mats.oak, { radius: 0.01 });
      l.rotation.z = rz;
    };
    leg(-0.2, 0.12);
    leg(0.2, -0.12);
    this.box(x, 1.15, z + 0.05, 0.6, 0.45, 0.02, this.mats.paint('#f7f3ea'), { radius: 0.004 });
    this.box(x, 1.15, z + 0.062, 0.5, 0.35, 0.002, this.mats.paint('#d946ef', { roughness: 0.6 }), { shadow: false, radius: 0 });
  }

  make_goldchest(it) {
    // the finance desk's safe
    const [x, z] = this.center(it);
    this.box(x, 0.4, z, it.w * 0.8, 0.8, it.d * 0.8, this.mats.darkMetal, { radius: 0.035 });
    this.cyl(x, 0.45, z + (it.d * 0.8) / 2 + 0.012, 0.08, 0.08, 0.03, this.mats.gold, { soft: 0.008 }).rotation.x = Math.PI / 2;
  }

  make_scrollrack(it) {
    // the assistant's filing cabinet
    const [x, z] = this.center(it);
    this.box(x, 0.65, z, it.w * 0.8, 1.3, it.d * 0.7, this.mats.paint('#4b5563', { metalness: 0.6, roughness: 0.4 }), { radius: 0.015 });
    for (let k = 0; k < 4; k++) this.box(x, 0.2 + k * 0.3, z + (it.d * 0.7) / 2 + 0.006, 0.2, 0.02, 0.012, this.mats.chrome, { shadow: false, radius: 0.005 });
  }

  // ---------- the people ----------

  async buildPeople() {
    const arr = [...this.game.residents.values()];
    await loadPeople();
    await Promise.all(arr.map((r) => prepareLook(appearance(r.index, r.data))));
    for (const r of arr) this.addPerson(r);
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 64), new THREE.MeshBasicMaterial({ color: '#ffd36b', transparent: true, opacity: 0.9, depthWrite: false }));
    this.selRing.rotation.x = -Math.PI / 2;
    this.selRing.visible = false;
    this.scene.add(this.selRing);
  }

  addPerson(r) {
    const a = r.data;
    const person = makePerson(r.index, a);
    const { root } = person;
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
    this.residents.set(r.id, { r, design: a.brain?.wardrobe?.[0]?.look, person, motion: new Motion(person), root, hit, tag, label, heading: 0, last: { x: r.x, y: r.y }, speed: 0, tagKey: '' });
  }

  // A new design: its clothes and hair are loaded first, then it changes at once.
  redress(p, r, design) {
    p.design = design;
    const look = appearance(r.index, r.data);
    const change = () => {
      if (this.disposed || p.design !== design) return;
      const next = makePerson(r.index, r.data, look);
      const motion = new Motion(next);
      motion.phase = p.motion.phase;
      motion.seed = p.motion.seed;
      next.root.position.copy(p.root.position);
      next.root.rotation.copy(p.root.rotation);
      next.root.add(p.hit, p.label);
      p.person.dispose();
      Object.assign(p, { person: next, motion, root: next.root });
      this.scene.add(next.root);
      this.renderer.shadowMap.needsUpdate = true;
    };
    if (lookReady(look)) change();
    else prepareLook(look).then(change, () => {});
  }

  // the rooms' names, on the floor by their doors (game.labels3d: set by the interface)
  updateRoomLabels() {
    const labels = this.game.labels3d || this.game.labels || {};
    // (from far away on a small screen they would cover each other)
    const distance = this.camera.position.distanceTo(this.controls.target);
    const near = distance > 4 && distance < Math.min(37, this.canvas.clientWidth * .034);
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

  // ---------- the floor's baked shadows (under furniture, along walls) ----------

  bakeFloorShade() {
    const w = W * SHADE_PX;
    const h = H * SHADE_PX;
    const dark = new Float32Array(w * h);
    const rect = (x0, z0, x1, z1, v) => {
      const a = Math.max(0, Math.floor(x0 * SHADE_PX));
      const b = Math.min(w, Math.ceil(x1 * SHADE_PX));
      const c = Math.max(0, Math.floor(z0 * SHADE_PX));
      const d = Math.min(h, Math.ceil(z1 * SHADE_PX));
      for (let y = c; y < d; y++) for (let x = a; x < b; x++) dark[y * w + x] = Math.max(dark[y * w + x], v);
    };
    // along the walls (solid outer walls more than glass)
    for (const wl of walls) {
      const v = wl.kind === 'back' ? 0.5 : 0.28;
      if (wl.dir === 'h') rect(wl.tx, wl.ty - 0.09, wl.tx + 1, wl.ty + 0.09, v);
      else rect(wl.tx - 0.09, wl.ty, wl.tx + 0.09, wl.ty + 1, v);
    }
    // under the furniture: dark under what stands on the floor, light under tables on legs
    const under = { desk: 0.32, feasttable: 0.3, taverntable: 0.3, wartable: 0.5, readingdesk: 0.3, countingdesk: 0.55, stool: 0.25, bed: 0.62, couch: 0.62, armchair: 0.6, chest: 0.55, bookshelf: 0.7, bar: 0.7, fern: 0.45, brazier: 0.5, candelabra: 0.3, goldpile: 0.7, pylon: 0.7, greatcrystal: 0.6, furnace: 0.7 };
    for (const it of items) {
      if (it.flat) continue;
      const v = under[it.kind] ?? 0.45;
      const grow = it.kind === 'bookshelf' || it.kind === 'bar' ? 0.04 : 0.07;
      rect(it.x - grow, it.y - grow, it.x + it.w + grow, it.y + it.d + grow, v);
    }
    for (const s of spots) if (s.pose === 'sit' && ['feast', 'eat', 'war', 'read'].includes(s.tag)) rect(s.x - 0.24, s.y - 0.24, s.x + 0.24, s.y + 0.24, 0.25);
    blur(dark, w, h, 4, 3);
    const c = makeCanvas(w, h);
    const g = c.getContext('2d');
    const img = g.createImageData(w, h);
    for (let i = 0; i < dark.length; i++) {
      const v = Math.round(255 * (1 - Math.min(0.75, dark[i] * 0.95)));
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const tex = toTexture(c, { srgb: false });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.channel = 1;
    this.floorShade = tex;
    const rugMats = new Set();
    this.static.traverse((o) => {
      if (o.isMesh && o.geometry.attributes.uv1 && !Object.values(this.floorMats).includes(o.material)) rugMats.add(o.material);
    });
    for (const mat of [...Object.values(this.floorMats), ...rugMats]) {
      mat.aoMap = tex;
      mat.aoMapIntensity = 1;
      mat.needsUpdate = true;
    }
    this.rugMats = rugMats;
  }

  // ---------- the lights at night: pools on the floor, room by room ----------

  buildNightLights() {
    const add = (group, x, z, r, color, a = 1) => {
      if (!this.lightGroups.has(group)) this.lightGroups.set(group, { pools: [], value: 0, target: 0 });
      this.lightGroups.get(group).pools.push({ x, z, r, color, a });
    };
    const warm = [255, 221, 186];
    for (const room of rooms) {
      const cx = room.x + room.w / 2;
      const cz = room.y + room.h / 2;
      if (room.kind === 'hallway') {
        // downlights along the corridors
        for (let x = 1.5; x < W; x += 3) add(room.id, x, cz, 1.9, warm, 0.7);
        continue;
      }
      // the room's soft ceiling light
      add(room.id, cx, cz, Math.max(room.w, room.h) * 0.62, warm, 0.5);
      if (room.w >= 8) {
        add(room.id, room.x + room.w * 0.25, cz, room.h * 0.55, warm, 0.35);
        add(room.id, room.x + room.w * 0.75, cz, room.h * 0.55, warm, 0.35);
      }
    }
    for (const it of items) {
      const [x, z] = this.center(it);
      const group = this.groupAt(x, z);
      if (it.kind === 'desk') add(group, x+.2, z+.32, 1.08, [135,200,255],.52);
      if (it.kind === 'desk') add(group, x - it.w / 2 + 0.35, z, 1.35, [255, 220, 170], 0.85);
      if (it.kind === 'candelabra') add(group, x, z, 1.6, [255, 208, 150], 0.8);
      if (it.kind === 'readingdesk') add(group, x, z, 1.5, [255, 214, 160], 0.8);
      if (it.kind === 'bar') add(group, x, z + 0.8, 1.6, [255, 205, 150], 0.7);
      if (it.kind === 'fireplace') add('fire', x + 0.8, z, 2.6, [255, 140, 60], 0.8);
      if (it.kind === 'greatcrystal') add('core', x, z, 3.2, [90, 200, 255], 0.75);
      if (it.kind === 'pylon') add('core', x, z + 0.8, 1.1, [90, 255, 170], 0.35);
      if (it.kind === 'goldpile') add(group, x, z, 2, [255, 200, 110], 0.5);
      if (it.kind === 'furnace') add(group, x + 1.2, z, 2.2, [255, 160, 80], 0.6);
    }
    this.nightW = W * LIGHT_PX;
    this.nightH = H * LIGHT_PX;
    this.nightCanvas = makeCanvas(this.nightW, this.nightH);
    const tex = toTexture(this.nightCanvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.channel = 1;
    this.nightTex = tex;
    for (const mat of [...Object.values(this.floorMats), ...this.rugMats]) {
      mat.lightMap = tex;
      mat.lightMapIntensity = 0;
      mat.needsUpdate = true;
    }
    this.drawNightLights();
  }

  drawNightLights() {
    const g = this.nightCanvas.getContext('2d');
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000000';
    g.fillRect(0, 0, this.nightW, this.nightH);
    g.globalCompositeOperation = 'lighter';
    for (const grp of this.lightGroups.values()) {
      if (grp.value < 0.01) continue;
      for (const p of grp.pools) {
        const x = p.x * LIGHT_PX;
        const y = p.z * LIGHT_PX;
        const rad = p.r * LIGHT_PX;
        const grd = g.createRadialGradient(x, y, 0, x, y, rad);
        const [r, gg, b] = p.color;
        const a = p.a * grp.value;
        grd.addColorStop(0, `rgba(${r},${gg},${b},${a})`);
        grd.addColorStop(0.5, `rgba(${r},${gg},${b},${a * 0.45})`);
        grd.addColorStop(1, `rgba(${r},${gg},${b},0)`);
        g.fillStyle = grd;
        g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
    }
    this.nightTex.needsUpdate = true;
  }

  // Which lights should be on: at night, an office's while its agent is in it
  // and awake (a night light while it sleeps), the meeting room and the library
  // while someone's there, the corridors and the lobby always (dimmer after midnight).
  updateNightLights(dt, sky) {
    if (!this.lightGroups.size) return;
    const dark = sky.lightsOn;
    const hour = this.game.clock?.hour ?? new Date().getHours();
    const late = hour >= 1 && hour < 6;
    const inRoom = new Map();
    const asleep = new Set();
    for (const r of this.game.residents.values()) {
      const room = roomOf(Math.floor(r.x), Math.floor(r.y));
      if (!room) continue;
      inRoom.set(room.id, (inRoom.get(room.id) || 0) + 1);
      if (room.kind === 'office' && room.office === r.data.office && r.pose === 'sleep' && !r.path?.length) asleep.add(room.id);
    }
    let changed = false;
    for (const [id, grp] of this.lightGroups) {
      let want;
      const room = rooms.find((x) => x.id === id);
      if (id === 'core') want = 1;
      else if (id === 'fire') want = 1;
      else if (room?.kind === 'office') want = asleep.has(id) ? 0.14 : inRoom.get(id) ? 1 : 0.28;
      else if (room?.kind === 'warroom' || room?.kind === 'library') want = inRoom.get(id) ? 1 : 0;
      else if (room?.kind === 'forge') want = inRoom.get(id) ? 1 : 0.2;
      else if (room?.kind === 'tavern') want = inRoom.get(id) ? 1 : 0.35;
      else want = late ? 0.55 : 0.95;
      grp.target = want * dark;
      if (Math.abs(grp.target - grp.value) > 0.004) {
        const step = dt * 2.2;
        grp.value = grp.target > grp.value ? Math.min(grp.target, grp.value + step) : Math.max(grp.target, grp.value - step);
        changed = true;
      }
      const mat = this.lampMats.get(id);
      if (mat) mat.emissiveIntensity = 0.05 + grp.value * 2.6;
    }
    const outside = this.lampMats.get('outside');
    if (outside) outside.emissiveIntensity = 0.05 + dark * 3;
    // (redrawn while lights fade, at most ~12 times a second)
    this.nightClock = (this.nightClock || 0) + dt;
    if (changed && this.nightClock > 0.08) {
      this.nightClock = 0;
      this.drawNightLights();
    }
    for (const mat of [...Object.values(this.floorMats), ...this.rugMats]) mat.lightMapIntensity = 4.2;
    this.indoor.intensity = dark * 0.52;
    // (each ceiling lamp as bright as the offices round it are lit: the corridors keep a little)
    for (const l of this.ceiling) {
      const near = rooms.filter((r) => r.kind === 'office' && Math.abs(r.x + r.w / 2 - l.position.x) < 10 && Math.abs(r.y + r.h / 2 - l.position.z) < 6);
      const lit = near.length ? near.reduce((sum, r) => sum + (this.lightGroups.get(r.id)?.value || 0), 0) / near.length : dark;
      l.intensity = (dark * 0.3 + lit * 0.7) * 24;
    }
  }

  // ---------- each frame ----------

  render(dt) {
    const g = this.game;
    const t = g.time;
    this.frame += 1;
    const sky = this.sky.update(t, this.camera, { clouds: this.quality >= 1 });
    this.renderer.toneMappingExposure = this.sky.exposure ?? 1;
    if (this.bloom) this.bloom.strength = 0.18 + sky.night * 0.32;
    this.updateRoomLabels();
    for (const p of this.residents.values()) this.updatePerson(p, dt, t);
    this.updateDoors(dt);
    this.updateScreens(t);
    this.updateWorld(t);
    this.updateNightLights(dt, sky);
    this.city.update(dt, t, sky, { hour: (g.clock?.hour ?? 12) + (g.clock?.minute ?? 0) / 60 });
    this.updateCamera(dt);
    this.controls.update(dt);
    // the shadows: every frame on full detail, every other or third frame below
    const every = this.quality >= 2 ? 1 : this.quality === 1 ? 2 : 3;
    if (this.frame % every === 0) this.renderer.shadowMap.needsUpdate = true;
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.spaceNames();
    this.adapt(dt);
  }

  // Project in the same camera as the labels. Avoid a DOM layout read on
  // every frame when two people pass each other in the corridors.
  spaceNames() {
    const placed = [];
    const point = new THREE.Vector3();
    const w = this.canvas.clientWidth / 2, h = this.canvas.clientHeight / 2;
    for (const p of this.residents.values()) {
      point.setFromMatrixPosition(p.label.matrixWorld).project(this.camera);
      const x = point.x * w;
      let y = point.y * h;
      const base = y;
      const width = 25 + p.r.data.name.length * 7;
      while (placed.some(q => Math.abs(q.x-x) < (q.width+width)/2 && Math.abs(q.y-y) < 22)) y += 23;
      placed.push({ x, y, width });
      const offset = y === base ? '' : '0 ' + (base-y) + 'px';
      if (p.tag.style.translate !== offset) p.tag.style.translate = offset;
    }
  }

  // where an agent is, and how it stands, walks, sits, types or rests
  updatePerson(p, dt, t) {
    const r = p.r;
    if (!this.game.residents.has(r.id)) return;
    const design = r.data.brain?.wardrobe?.[0]?.look;
    if (p.design !== design) {
      if (JSON.stringify(p.design) !== JSON.stringify(design)) this.redress(p, r, design);
      else p.design = design;
    }
    const moving = Boolean(r.path?.length);
    const dx = r.x - p.last.x;
    const dz = r.y - p.last.y;
    p.last = { x: r.x, y: r.y };
    if (dt > 0) p.speed += (Math.min(3, Math.hypot(dx, dz) / dt) - p.speed) * Math.min(1, dt * 6);
    let want = p.heading;
    if (moving && Math.hypot(dx, dz) > 1e-4) want = Math.atan2(dx, dz);
    else if (!moving && r.spot?.face) {
      const [fx, fz] = FACE[r.spot.face] || FACE.down;
      want = Math.atan2(fx, fz);
    }
    let diff = want - p.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    p.heading += diff * Math.min(1, dt * 7);
    const state = this.stateOf(p, r, t, moving);
    const lying = state.pose === 'sleep';
    if (lying) {
      // on the day bed: the head to the north, on the pillow
      p.heading = 0;
      p.root.position.set(r.x + 0.05, state.bed, r.y + 0.24);
    } else p.root.position.set(r.x, 0, r.y);
    p.root.rotation.set(0, p.heading, 0);
    p.label.position.y = lying ? 0.55 : state.pose === 'sit' ? 1.62 : p.person.eyeHeight + 0.42;
    // near the camera every detail, farther away less
    const d = this.camera.position.distanceTo(p.root.position) * Math.tan((this.camera.fov * Math.PI) / 360) * 2.9;
    const near = this.quality >= 2 ? 7.5 : this.quality === 1 ? 6 : 4;
    p.person.detail(d < near ? 0 : d < near * 3 ? 1 : 2);
    p.motion.update(dt, t, state);
    this.updateTag(p, t);
  }

  // What someone does with their body, from what the game says they're doing.
  stateOf(p, r, t, moving) {
    if (moving) return { pose: 'walk', speed: Math.max(0.5, p.speed), talking: false };
    const tag = r.spot?.tag || '';
    const status = r.status;
    const busy = WORKING.has(status);
    const talking = Boolean(r.speech && r.speech.until > t && (!r.speechFrom || t >= r.speechFrom));
    const s = { pose: r.pose || 'stand', act: '', talking, smile: status === 'done' || talking ? 0.45 : 0.1, seat: 0.47 };
    if (r.emote?.jump && r.emote.until > t) {
      s.jump = true;
      s.smile = 0.9;
    }
    if (status === 'error') Object.assign(s, { smile: 0, brow: 0.7 });
    if (r.pose === 'sleep') return { ...s, pose: 'sleep', bed: 0.43 };
    const place = this.placeOf(r.spot);
    if (s.pose === 'sit') {
      Object.assign(s, { edge: place.edge, top: place.top });
      if (tag === 'desk') Object.assign(s, { act: busy ? 'type' : 'browse', keys: { y: 0.765, z: 0.50 }, forward: 0.09, look: { x: Math.sin(t * 0.21 + r.index) > 0.3 ? 0.33 : -0.33, y: 1.1, z: 0.98 } });
      else if (tag === 'couch') Object.assign(s, { act: 'lap', seat: 0.44, cross: r.index % 2 === 0 });
      else if (tag === 'armchair') Object.assign(s, { act: 'tablet', seat: 0.43, look: { x: 0.05, y: 0.85, z: 0.6 } });
      else if (tag === 'war') s.act = 'table';
      else if (tag === 'read') Object.assign(s, { act: 'read', look: { x: 0, y: 0.78, z: 0.55 } });
      else s.act = 'mug';
    } else {
      const acts = { quest: 'crossed', fire: 'warm', ale: 'mug', water: 'mug', cook: 'machine', present: 'point', console: 'tablet', inspect: 'tablet', count: 'tablet', admire: r.index % 2 ? 'behind' : 'hips', browse: 'shelf', anvil: 'work', tinker: 'work', walk: 'phone', chat: r.index % 2 ? 'crossed' : '' };
      s.act = acts[tag] || '';
      if (['tablet', 'phone'].includes(s.act)) s.look = { x: 0.05, y: 1.2, z: 0.6 };
      s.top = place.top;
    }
    // someone who needs your answer looks up at you, and waves now and then
    if (status === 'asking') {
      Object.assign(s, { look: this.toLocal(p, this.camera.position), brow: 0.6, smile: 0.35 });
      if (s.pose === 'stand' && Math.sin(t * 0.9 + r.index) > 0.55) s.act = 'wave';
    }
    // people who talk look at each other
    if (talking || (r.chattedAt && t - r.chattedAt < 9)) {
      const other = [...this.residents.values()].find((o) => o !== p && o.r.spot?.room === r.spot?.room && Math.abs((o.r.chattedAt || -99) - r.chattedAt) < 0.1);
      if (other) s.look = this.toLocal(p, _v.set(other.r.x, other.r.pose === 'sit' ? 1.2 : 1.55, other.r.y));
    }
    return s;
  }

  // A point of the world, seen from a person.
  toLocal(p, v) {
    const x = v.x - p.root.position.x;
    const z = v.z - p.root.position.z;
    const c = Math.cos(p.heading);
    const s = Math.sin(p.heading);
    return { x: x * c - z * s, y: v.y, z: x * s + z * c };
  }

  // What stands in front of a spot (a table's near edge and its top), worked out once.
  placeOf(spot) {
    if (!spot) return { edge: 0.36, top: 0.77 };
    this.places ||= new Map();
    if (this.places.has(spot)) return this.places.get(spot);
    const [fx, fz] = FACE[spot.face] || FACE.down;
    const tops = { desk: 0.76, feasttable: 0.77, taverntable: 0.76, wartable: 0.77, readingdesk: 0.765, countingdesk: 0.765, bar: 1.05, cauldron: 0.95, forgebench: 0.925, anvil: 0.9 };
    let found = { edge: 0.36, top: 0.77 };
    for (let d = 0.1; d < 1.1; d += 0.03) {
      const x = spot.x + fx * d;
      const z = spot.y + fz * d;
      const it = items.find((i) => tops[i.kind] && x >= i.x && x <= i.x + i.w && z >= i.y && z <= i.y + i.d);
      if (it) {
        found = { edge: d, top: tops[it.kind] };
        break;
      }
    }
    this.places.set(spot, found);
    return found;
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
      if (!busy && s.status === status && s.name === r?.data.name && s.at >= 0) continue;
      s.name = r?.data.name;
      if (busy && t - s.at < 0.35) continue;
      s.at = t;
      s.status = status;
      const g = s.ctx;
      const { width: w, height: h } = s.canvas;
      // Only public scene state goes onto the displays, never a prompt or file.
      g.fillStyle = '#14151b';
      g.fillRect(0,0,w,h);
      g.fillStyle = '#262831';
      g.fillRect(0,0,w,32);
      for (const [i,c] of ['#ff7266','#ffc260','#60d893'].entries()) {
        g.fillStyle=c;
        g.beginPath();
        g.arc(16+i*18,16,5,0,Math.PI*2);
        g.fill();
      }
      g.font = '16px monospace';
      g.fillStyle = '#d1d1dd';
      g.fillText('~/workspace  —  agent-hq',140,22);
      g.fillStyle = '#ff9977';
      g.font = 'bold 34px monospace';
      g.fillText('✳ Claude Code',22,83);
      g.fillStyle = '#e0e2ea';
      g.font = '20px monospace';
      g.fillText('> '+ (s.name || 'HQ') + '  /  '+status,22,126,460);
      g.font = '17px monospace';
      g.fillStyle = '#a1b7ce';
      g.fillText('  src/   components/   tests/',22,162);
      g.fillStyle = '#85d7bd';
      g.fillText(busy ? '  '+['◒','◐','◓','◑'][Math.floor(t*3)%4]+'  Working…' : '  $ _',22,202);
      g.fillStyle = '#333646';
      g.fillRect(22,229,w-44,2);
      g.fillStyle = s.color;
      g.fillRect(22,229,busy ? (w-44)*((t*.16)%1) : 26,3);
      g.fillText('main  •  '+String(s.office+1).padStart(2,'0'),22,264);
      s.tex.needsUpdate = true;
      s.mat.emissiveIntensity = busy ? 1.45 : .98;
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
      this.core.position.y = 1.15 + Math.sin(t * 1.3) * 0.05;
      this.coreLight.color.set(color);
      this.coreLight.intensity = 4 + pulse * 3;
    }
    if (this.fireMesh) {
      this.fireMesh.material.emissiveIntensity = 2.6 + Math.sin(t * 9) * 0.4 + Math.sin(t * 23) * 0.25;
      this.fireLight.intensity = 8 + Math.sin(t * 9) * 1.5;
    }
    if (this.goldBars) this.goldBars.count = Math.max(2, Math.round(this.goldTotal * clamp01(w.hoard ?? 0.4)));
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

  // ---------- effects, and lowering them when the frames come slowly ----------

  buildEffects() {
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(this.renderer, rt);
    composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.ao.output = GTAOPass.OUTPUT.Default;
    this.ao.blendIntensity = 0.8;
    this.ao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.4, thickness: 1.2, scale: 1.0 });
    composer.addPass(this.ao);
    // (the trees' leaf cards are cut out by their texture, which the occlusion
    // pass can't see: it would shade the whole cards, so the trees sit it out)
    const aoRender = this.ao.render.bind(this.ao);
    this.ao.render = (...args) => {
      const leaves = [...(this.city?.foliageMeshes || [])];
      for (const p of this.residents.values()) for (const m of p.person.cutouts()) leaves.push(m);
      for (const m of leaves) m.visible = false;
      try {
        aoRender(...args);
      } finally {
        for (const m of leaves) m.visible = true;
      }
    };
    // (only what really shines: the AI core, lamps and windows at night, not a sunlit floor)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.35, 0.55, 1.5);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.vignette = new ShaderPass(VignetteShader);
    composer.addPass(this.vignette);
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
      if (!o.isMesh) return;
      if (o.userData.dynamic || o.userData.fire) {
        keep.push(o);
        return;
      }
      // (small things cast no shadow worth drawing: the shadow pass skips them)
      if (o.castShadow) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const size = o.geometry.boundingBox.getSize(new THREE.Vector3()).multiply(o.getWorldScale(new THREE.Vector3()));
        if (Math.max(size.x, size.y, size.z) < 0.16) o.castShadow = false;
      }
      // (glass merges too: one mesh for all the panes, drawn after the rest)
      const key = o.material.uuid + (o.castShadow ? 's' : 'n');
      if (!byMat.has(key)) byMat.set(key, { mat: o.material, shadow: o.castShadow, geos: [], order: o.renderOrder });
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      byMat.get(key).geos.push(geo);
    });
    const merged = new THREE.Group();
    for (const { mat, shadow, geos, order } of byMat.values()) {
      // the attributes every piece has (the floors and rugs keep their second UVs)
      const names = ['position', 'normal', 'uv', 'uv1'].filter((n) => geos.every((g) => g.attributes[n]) || n === 'uv');
      for (const g of geos) {
        for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      const geo = mergeGeometries(geos, false);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.renderOrder = mat.transparent ? Math.max(order, 1) : order;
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
        this.selRing.position.set(p.r.x, 0.012, p.r.y);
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

  deskView(office) {
    const desk = items.find(it => it.kind === 'desk' && it.data.office === office);
    if (!desk) return;
    const [x,z] = this.center(desk);
    this.userMoved = true;
    this.camGoal = null;
    this.controls.target.set(x,1.08,z-.12);
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3(.79,.92,1.92));
    this.controls.update();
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
    const k = dist * 0.0018;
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
    this.sky?.dispose();
    this.city?.dispose();
    this.scene.traverse((o) => {
      o.skeleton?.dispose();
      o.geometry?.dispose?.();
      for (const m of [o.material].flat()) {
        if (!m) continue;
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
        m.dispose?.();
      }
    });
    this.renderer.dispose();
    if (!this.lost) this.renderer.forceContextLoss();
    this.labelsEl.replaceChildren();
  }
}
