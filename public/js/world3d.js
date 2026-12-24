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
// The parts: world3d-rooms.js (the rooms and their furniture, mixed into
// this class), world3d-props.js (the photographed surfaces and real
// furniture), world3d-light.js (the lamps' light in the rooms, the polished
// floors, soft shadows), world3d-picture.js (the camera: many frames joined
// into one smooth picture, glow, film), world3d-people.js and
// world3d-motion.js (the people), world3d-city.js and world3d-sky.js.
// Static furniture is merged into a few meshes per material, the city, the
// cars and the repeated things are instances, each person is one skinned
// mesh: the whole scene draws in a few hundred calls.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { H, W, items, roomOf, rooms, spots, walls } from './world.js';
import { levelOf } from './models.js';
import { Sky } from './world3d-sky.js';
import { City, GROUND, MIN_ELEVATION } from './world3d-city.js';
import { FACE } from './world3d-plan.js';
import { loadPeople, lookReady, makePerson, prepareLook } from './world3d-people.js';
import { Motion } from './world3d-motion.js';
import { Picture } from './world3d-picture.js';
import { FloorMirror, RoomLight, aimSun } from './world3d-light.js';
import { forgetWorld, loadWorld, picturesReady, prop } from './world3d-props.js';
import { CEILING, Rooms } from './world3d-rooms.js';
import { Items } from './world3d-items.js';
import { Walk } from './world3d-walk.js';
import { Hands } from './world3d-hands.js';
import { Effects } from './world3d-fx.js';
import { appearance } from './characters.js';
import { prepare as prepareWalks } from './world3d-nav.js';
import { blur, makeCanvas, toTexture } from './world3d-kit.js';

const STATUS_ICON = { thinking: '💭', painting: '🎨', searching: '🔎', browsing: '🌐', writing: '📝', reading: '📖', delegating: '📨', waiting: '⏳', running: '⚒️', studying: '📚', checking: '🧠', asking: '❓', done: '✅', error: '⚠️' };
const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'asking', 'checking', 'painting']);
const ACTIVE = new Set([...WORKING].filter((s) => s !== 'asking'));
// The 3D detail levels (Settings › Graphics): Auto, or 2 full, 1 balanced, 0 fast.
export const DETAILS = ['auto', 2, 1, 0];
// The screen pixels per CSS pixel each level draws at (never more than so many
// million in all: the frames joined together make up for the rest).
const pixelRatioFor = (q, w, h) => {
  const dpr = window.devicePixelRatio || 1;
  const want = q >= 2 ? Math.min(dpr, 2) : q === 1 ? Math.min(dpr, 1.5) : 1;
  const most = q >= 2 ? 4.4e6 : q === 1 ? 2.6e6 : 1.6e6;
  return Math.min(want, Math.sqrt(most / Math.max(1, w * h)));
};
// the next frame (a hidden page gets no frames: a timer then)
const nextFrame = () => new Promise((done) => (document.hidden ? setTimeout(done, 16) : requestAnimationFrame(() => done())));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const _v = new THREE.Vector3();

// The floor's baked map: the soft shadows under furniture and along walls.
const SHADE_PX = 24; // pixels a metre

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
    this.quality = this.detail === 'auto' ? 2 : this.detail; // 2: everything; 1: no reflections in the floors, less sharp; 0: only the developing
    this.slowFrames = 0;
    this.frame = 0;
    this.disposed = false;
    this.lampMats = new Map(); // light group -> the emissive material of its lamps
    this.lightNow = new Map(); // light group -> how bright it is now (0..1)
    this.switches = new Map(); // light group -> true or false, once someone used its switch
    this.propLists = new Map(); // the real things standing about (world3d-rooms.js put)
    this.roomLight = new RoomLight();
    this.mirror = new FloorMirror();
    this.indoors = false; // walking about inside: the ceiling and the front walls are there

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    if (!renderer.capabilities.isWebGL2) {
      renderer.dispose();
      renderer.forceContextLoss();
      throw new Error('webgl2');
    }
    renderer.setPixelRatio(pixelRatioFor(this.quality, canvas.clientWidth, canvas.clientHeight));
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
      () => Promise.all([loadWorld({ size: this.quality >= 2 && !matchMedia('(pointer: coarse)').matches ? 1024 : 512 }), loadPeople()]),
      () => {
        this.mats = this.materials();
        this.sky = new Sky(this, { center: new THREE.Vector3(W / 2, 0, H / 2) });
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
        this.buildEnvelope(GROUND);
        this.buildWalls();
        this.buildDoors();
      },
      () => {
        this.buildFurniture();
        prepareWalks();
      },
      () => this.buildPeople(),
      () => {
        this.bakeFloorShade();
        this.buildRoomLamps();
        this.roomLight.bake();
        this.mergeStatic();
        this.buildProps();
        this.buildThings();
        this.fx = new Effects(this.scene);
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
    this.setIndoors(false);
    // (the photographed surfaces: they decode on the side; not waited for forever)
    await Promise.race([picturesReady(), new Promise((done) => setTimeout(done, 12_000))]);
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
    // the effects' shaders and the first frame, still out of sight; the outline's and
    // the small effects' too, so nothing stutters at the first touch
    const [someone] = this.residents.values();
    this.fx.steam(17, 1, 11, 1);
    for (const target of [someone && { person: someone }, this.things[0] && { thing: this.things[0] }]) {
      if (!target) continue;
      this.setHot(target);
      this.picture.look.hot = 0.2;
      this.render(0);
    }
    this.setHot(null);
    this.picture.look.hot = 0;
    this.slowFrames = 0;
    progress(1);
    return !gone();
  }

  // The level of detail: 'auto' or 0, 1, 2 (see the constructor).
  setDetail(detail) {
    this.detail = DETAILS.includes(detail) ? detail : 'auto';
    this.quality = this.detail === 'auto' ? 2 : this.detail;
    this.slowFrames = 0;
    if (this.picture) this.applyQuality();
  }

  // The effects, sharpness and shadows of this.quality.
  applyQuality() {
    const q = this.quality;
    this.picture?.setLevel(q);
    const size = q >= 2 ? 4096 : q === 1 ? 2048 : 1024;
    const sun = this.sky?.sun;
    if (sun && sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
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

  // ---------- the people ----------

  async buildPeople() {
    const arr = [...this.game.residents.values()];
    await loadPeople();
    await Promise.all(arr.map((r) => prepareLook(appearance(r.index, r.data))));
    for (const r of arr) this.addPerson(r);
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.45, 72), new THREE.MeshBasicMaterial({ color: '#ffd36b', transparent: true, opacity: 0.9, depthWrite: false }));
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
    this.lightPerson(person);
    this.residents.set(r.id, { r, design: a.brain?.wardrobe?.[0]?.look, person, motion: new Motion(person), root, hit, tag, label, heading: 0, last: { x: r.x, y: r.y }, speed: 0, tagKey: '' });
  }

  // The rooms' lamps light people too.
  lightPerson(person) {
    person.root.traverse((o) => {
      for (const m of [o.material].flat()) if (m?.isMeshStandardMaterial) this.roomLight.light(m);
    });
    // (the far version's own material is only on its mesh while the person is far)
    if (person.farMat) this.roomLight.light(person.farMat);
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
      this.lightPerson(next);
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
    const near = !this.walker && distance > 4 && distance < Math.min(37, this.canvas.clientWidth * .034);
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
    const rugMats = new Set();
    this.static.traverse((o) => {
      if (o.isMesh && o.geometry.attributes.uv1 && !Object.values(this.floorMats).includes(o.material)) rugMats.add(o.material);
    });
    for (const mat of [...Object.values(this.floorMats), ...rugMats]) {
      mat.aoMap = tex;
      mat.aoMapIntensity = 0.9;
      mat.needsUpdate = true;
    }
  }

  // ---------- the lights inside, room by room ----------

  // The ceiling lights (the lamps on the furniture added theirs as they were built).
  buildRoomLamps() {
    const L = this.roomLight;
    const y = CEILING - 0.12;
    const tone = { office: '#ffd9b2', library: '#ffd2a0', hall: '#ffdcb8', tavern: '#ffcd9c', warroom: '#ffe6cc', vault: '#cfe3ff', treasury: '#ffd8a4', forge: '#f3efe6', hallway: '#ffdfc0' };
    for (const room of rooms) {
      const cx = room.x + room.w / 2;
      const cz = room.y + room.h / 2;
      const c = tone[room.kind];
      if (room.kind === 'hallway') {
        for (let x = 1.5; x < W; x += 3) L.lamp(room.id, x, y, cz, c, 3.4, { down: 0.45, reach: 4.6 });
        continue;
      }
      const many = room.w > 8 ? [-4.4, -1.5, 1.5, 4.4] : [-1.6, 1.6];
      const power = { vault: 2.2, treasury: 2.4, library: 2.6 }[room.kind] ?? 3;
      for (const dx of many) for (const dz of [-1.5, 1.5]) L.lamp(room.id, cx + dx, y, cz + dz, c, power, { down: 0.7, reach: 5 });
    }
    // the AI core's own light
    L.lamp('core', 27, 1.2, 11.5, '#62d2ff', 3.2, { reach: 5.5 });
  }

  // How bright a light group should be: an office's lamps while its agent is
  // in it and awake (a night light while it sleeps), the meeting room's and
  // the library's while someone's there, the corridors' and the lobby's always
  // (dimmer after midnight); all of them only when it's dark enough outside,
  // or when a roof is on. A switch someone used wins.
  wantedLight(id, { dark, late, inRoom, asleep }) {
    if (this.switches.has(id)) return this.switches.get(id) ? 1 : 0;
    if (id === 'core' || id === 'always' || id === 'boards' || id === 'holo') return 1;
    if (id === 'fire') return 1;
    if (id.startsWith('screen')) {
      const r = [...this.game.residents.values()].find((x) => `screen${x.data.office}` === id);
      return r && (WORKING.has(r.status) || (r.spot === r.desk && !r.path?.length)) ? 1 : 0.35;
    }
    const kind = rooms.find((x) => x.id === id)?.kind;
    let want = late ? 0.6 : 1;
    if (kind === 'office') want = asleep.has(id) ? 0.12 : inRoom.has(id) ? 1 : 0.24;
    else if (kind === 'warroom' || kind === 'library') want = inRoom.has(id) ? 1 : 0.16;
    else if (kind === 'forge') want = inRoom.has(id) ? 1 : 0.3;
    else if (kind === 'tavern') want = inRoom.has(id) ? 1 : 0.45;
    return want * dark;
  }

  updateLights(dt, sky) {
    const hour = this.game.clock?.hour ?? new Date().getHours();
    const inRoom = new Set();
    const asleep = new Set();
    for (const r of this.game.residents.values()) {
      const room = roomOf(Math.floor(r.x), Math.floor(r.y));
      if (!room) continue;
      inRoom.add(room.id);
      if (room.kind === 'office' && room.office === r.data.office && r.pose === 'sleep' && !r.path?.length) asleep.add(room.id);
    }
    if (this.walker) {
      const room = roomOf(Math.floor(this.walker.x), Math.floor(this.walker.z));
      if (room) {
        inRoom.add(room.id);
        asleep.delete(room.id);
      }
    }
    const now = { dark: Math.max(sky.lightsOn, this.indoors ? 0.7 : 0.16), late: hour >= 1 && hour < 6, inRoom, asleep };
    for (const id of new Set([...this.roomLight.groups.keys(), ...this.lampMats.keys()])) {
      if (id === 'outside') continue;
      const want = this.wantedLight(id, now);
      let v = this.lightNow.get(id) ?? want;
      const step = dt * 2.4;
      v = want > v ? Math.min(want, v + step) : Math.max(want, v - step);
      this.lightNow.set(id, v);
      const mat = this.lampMats.get(id);
      if (mat) mat.emissiveIntensity = 0.03 + v * (this.indoors ? 5 : 3.4);
    }
    const outside = this.lampMats.get('outside');
    if (outside) outside.emissiveIntensity = 0.05 + sky.lightsOn * 5;
    // (filled again only while a light changes, at most ~12 times a second)
    this.lightClock = (this.lightClock || 0) + dt;
    if (this.lightClock > 0.08 || !dt) {
      this.lightClock = 0;
      this.roomLight.set((id) => this.lightNow.get(id) || 0);
    }
    const u = this.roomLight.uniforms;
    u.uSkyIn.value = this.indoors ? 0.2 : 0.9;
    u.uBounce.value.copy(this.sky.sun.color).multiplyScalar(sky.night > 0.5 ? 0 : this.sky.sun.intensity * 0.2);
    u.uWindows.value = this.indoors ? 1 : 0;
  }

  // Inside (walking about) there's a ceiling and whole front walls; from
  // above, the roof and those walls' upper parts are cut away.
  setIndoors(on) {
    this.indoors = on;
    this.inside.visible = on;
    this.above.visible = !on;
    this.renderer.shadowMap.needsUpdate = true;
    this.picture?.cut();
  }

  // ---------- each frame ----------

  render(dt) {
    const g = this.game;
    const t = g.time;
    this.frame += 1;
    const sky = this.sky.update(t, this.camera, { clouds: this.quality >= 1 });
    this.updateRoomLabels();
    for (const p of this.residents.values()) this.updatePerson(p, dt, t);
    this.updateDoors(dt);
    this.updateScreens(t);
    this.updateWorld(t);
    this.updateLights(dt, sky);
    this.city.update(dt, t, sky, { hour: (g.clock?.hour ?? 12) + (g.clock?.minute ?? 0) / 60 });
    if (this.walker) this.updateWalker(dt);
    else {
      this.updateCamera(dt);
      this.controls.update(dt);
    }
    this.updateRing();
    this.updateHot(dt);
    this.updateThings(dt);
    if (this.frame % 10 === 0) this.placeProps();
    // the shadows: every frame on full detail, every other or third frame below
    const every = this.quality >= 2 ? 1 : this.quality === 1 ? 2 : 3;
    if (this.frame % every === 0) {
      const away = this.camera.position.distanceTo(this.controls.target);
      aimSun(this.sky.sun, this.sky.lightDir, _v.copy(this.controls.target), this.indoors ? 14 : Math.min(46, away * 0.7 + 7), this.quality >= 1 ? this.frame : -1);
      this.renderer.shadowMap.needsUpdate = true;
    }
    // (inside, the lamps count more than the sky: the lens opens less at night)
    const open = this.sky.exposure ?? 1;
    Object.assign(this.picture.look, { exposure: this.indoors ? 1.05 + (open - 1.05) * 0.2 : open, key: this.indoors ? 0.175 : 0.2, glow: 0.035 + sky.night * 0.04, night: sky.night, sun: this.sky.sun, shafts: this.indoors ? 0.012 : 0 });
    // (the polished floors show the room only near enough to see it)
    this.mirror.on = this.quality >= 2 && this.camera.position.distanceTo(this.controls.target) < 26;
    this.picture.render(dt, () => this.mirror.render(this.renderer, this.scene, this.camera, this.floorMeshes));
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
    const facing = this.held?.person === p && this.walker && r.pose === 'stand';
    if (!moving && (facing || r.spot?.turn !== undefined)) {
      want = facing ? Math.atan2(this.walker.x - r.x, this.walker.z - r.y) : r.spot.turn;
      diff = Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading));
      p.heading += diff * Math.min(1, dt * 4);
    }
    const state = this.stateOf(p, r, t, moving);
    const lying = state.pose === 'sleep';
    // (the shape one clicks on follows the pose)
    p.hit.scale.set(1, lying ? 0.35 : state.pose === 'sit' ? 0.72 : 1, lying ? 2.3 : 1);
    p.hit.position.y = lying ? 0.15 : state.pose === 'sit' ? 0.68 : 0.95;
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
    // walking about, one knows the people close by; who needs an answer calls from anywhere
    p.label.visible = !this.walker || d < 8 || r.status === 'asking';
    p.motion.update(dt, t, state);
    this.updateHands(p, state, d < near * 2);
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
      if (tag === 'desk') Object.assign(s, { act: busy ? 'type' : 'browse', keys: { y: 0.782, z: 0.57 }, forward: 0.09, look: { x: Math.sin(t * 0.21 + r.index) > 0.3 ? 0.33 : -0.33, y: 1.1, z: 0.98 } });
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
    // someone you walk up to looks at you (a busy one only when you're right there); the one you talk to all the time
    if (this.walker) {
      const near = Math.hypot(this.walker.x - r.x, this.walker.z - r.y);
      const talkedTo = this.held?.person === p;
      if (talkedTo || near < (busy ? 1.3 : 2.4)) Object.assign(s, { look: this.toLocal(p, this.camera.position), smile: Math.max(s.smile, talkedTo ? 0.55 : 0.32) });
      if (talkedTo && s.pose === 'stand') s.act = '';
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
    const tops = { desk: 0.758, feasttable: 0.77, taverntable: 0.76, wartable: 0.777, readingdesk: 0.768, countingdesk: 0.768, bar: 1.04, cauldron: 0.94, forgebench: 0.945, anvil: 0.9 };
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

  // The words on the screens of the building (the interface gives them in the
  // user's language: game.words3d).
  word(key, fallback) {
    return this.game.words3d?.[key] || fallback;
  }

  // The office screens: the agent's work while it works, a quiet wallpaper in
  // its colour while it doesn't, dark while it sleeps. Only what the hall shows
  // anyway goes onto them, never a prompt or a file.
  updateScreens(t) {
    for (const s of this.screens) {
      const r = [...this.game.residents.values()].find((x) => x.data.office === s.office);
      const status = r?.status || 'idle';
      const busy = WORKING.has(status);
      const asleep = r?.pose === 'sleep' && !r.path?.length;
      const key = `${status}|${asleep}|${r?.data.name}|${busy ? '' : new Date().getMinutes()}`;
      if (!busy && s.key === key) continue;
      if (busy && t - s.at < 0.35) continue;
      s.key = key;
      s.at = t;
      const g = s.ctx;
      g.setTransform(2, 0, 0, 2, 0, 0);
      const w = 512;
      const h = 288;
      if (busy) this.drawWork(g, w, h, r, t);
      else this.drawIdle(g, w, h, r, s.color, asleep);
      s.tex.needsUpdate = true;
      s.mat.emissiveIntensity = busy ? 1.15 : asleep ? 0.12 : 0.6;
    }
    if (t - (this.boardsAt ?? -9) < 1) return;
    this.boardsAt = t;
    this.drawTaskBoard();
    this.drawPlanBoard();
    this.drawPulseBoard();
  }

  drawWork(g, w, h, r, t) {
    const a = r.activity;
    g.fillStyle = '#14151b';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#262831';
    g.fillRect(0, 0, w, 30);
    ['#ff7266', '#ffc260', '#60d893'].forEach((c, i) => {
      g.fillStyle = c;
      g.beginPath();
      g.arc(16 + i * 17, 15, 4.6, 0, Math.PI * 2);
      g.fill();
    });
    g.font = '13px ui-monospace, Menlo, Consolas, monospace';
    g.fillStyle = '#d1d1dd';
    g.fillText('~/workspace  —  agent-hq', 150, 20);
    g.fillStyle = '#ff9977';
    g.font = 'bold 25px ui-monospace, Menlo, Consolas, monospace';
    g.fillText(`✳ ${r.data.name}`, 22, 70, 460);
    g.font = '15px ui-monospace, Menlo, Consolas, monospace';
    g.fillStyle = '#e0e2ea';
    g.fillText(`> ${r.status}`, 22, 100, 460);
    // its steps so far, one line each; the last one is going on
    const steps = Math.max(1, Math.min(7, a?.step || 1));
    const marks = ['◒', '◐', '◓', '◑'];
    g.font = '13px ui-monospace, Menlo, Consolas, monospace';
    for (let k = 0; k < steps; k++) {
      const last = k === steps - 1;
      g.fillStyle = last ? '#85d7bd' : '#5d8f80';
      g.fillText(last ? marks[Math.floor(t * 3) % 4] : '✓', 24, 128 + k * 18);
      g.fillStyle = last ? '#3d4a5c' : '#2b3240';
      const len = 90 + ((k * 97 + r.index * 53) % 230);
      g.fillRect(46, 120 + k * 18, last ? len * ((t * 0.7) % 1) : len, 8);
    }
    g.fillStyle = '#2f3240';
    g.fillRect(0, h - 24, w, 24);
    g.fillStyle = r.data.color || '#8cf';
    const share = a?.max > 0 && a?.step > 0 ? Math.min(1, a.step / a.max) : (t * 0.16) % 1;
    g.fillRect(0, h - 26, w * share, 3);
    g.font = '12px ui-monospace, Menlo, Consolas, monospace';
    g.fillText(`● ${String(r.data.office + 1).padStart(2, '0')}`, 14, h - 8);
    if (a?.tps) {
      g.fillStyle = '#cfd4e4';
      g.textAlign = 'right';
      g.fillText(`${Math.round(a.tps)} t/s`, w - 14, h - 8);
      g.textAlign = 'left';
    }
  }

  drawIdle(g, w, h, r, color, asleep) {
    const c = new THREE.Color(color || '#6aa9ff');
    const tone = (f, b = 0) => `#${c.clone().multiplyScalar(f).addScalar(b).getHexString()}`;
    const grd = g.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, tone(0.1, 0.004));
    grd.addColorStop(0.55, tone(0.34, 0.012));
    grd.addColorStop(1, tone(0.75, 0.05));
    g.fillStyle = asleep ? '#05070a' : grd;
    g.fillRect(0, 0, w, h);
    if (asleep) return;
    // soft waves in the agent's colour, the time, its name
    for (let k = 0; k < 4; k++) {
      g.fillStyle = `rgba(255,255,255,${0.035 + k * 0.012})`;
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x += 16) g.lineTo(x, h * (0.92 - k * 0.12) + Math.sin(x * 0.011 + k * 1.7) * 22 - x * 0.06);
      g.lineTo(w, h);
      g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.94)';
    g.font = '300 62px system-ui, "Segoe UI", sans-serif';
    g.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 30, 100);
    g.font = '500 19px system-ui, "Segoe UI", sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillText(r?.data.name || 'HQ', 33, 132);
  }

  // The lobby's screen: who needs your answer, and what's being worked on.
  drawTaskBoard() {
    const q = this.questBoard;
    if (!q) return;
    const g = q.ctx;
    g.setTransform(2, 0, 0, 2, 0, 0);
    const all = [...this.game.residents.values()];
    const asking = all.filter((r) => r.status === 'asking');
    const busy = all.filter((r) => ACTIVE.has(r.status));
    g.fillStyle = '#0e131b';
    g.fillRect(0, 0, 512, 294);
    g.fillStyle = '#f2efe8';
    g.font = '700 25px system-ui, "Segoe UI", sans-serif';
    g.fillText(this.word('board', 'Task board'), 24, 44, 340);
    g.font = '400 17px system-ui, "Segoe UI", sans-serif';
    g.fillStyle = '#8b97a8';
    g.textAlign = 'right';
    g.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 488, 43);
    g.textAlign = 'left';
    g.fillStyle = '#232c39';
    g.fillRect(24, 60, 464, 1);
    const rows = [...asking, ...busy].slice(0, 6);
    if (!rows.length) {
      g.fillStyle = '#7fd6a8';
      g.font = '500 21px system-ui, "Segoe UI", sans-serif';
      g.fillText(`✓  ${this.word('clear', 'All clear: nobody waits for you')}`, 24, 104, 464);
    }
    rows.forEach((r, k) => {
      const y = 76 + k * 35;
      const ask = r.status === 'asking';
      g.fillStyle = ask ? '#3a2d12' : '#161d28';
      g.beginPath();
      g.roundRect(24, y, 464, 29, 7);
      g.fill();
      g.fillStyle = r.data.color || '#8cf';
      g.beginPath();
      g.arc(42, y + 14.5, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.font = '600 16px system-ui, "Segoe UI", sans-serif';
      g.fillText(r.data.name, 58, y + 20, 120);
      g.font = '400 15px system-ui, "Segoe UI", sans-serif';
      g.fillStyle = ask ? '#ffd36b' : '#a9b6c8';
      g.fillText(ask ? this.word('needs', 'needs your answer') : `${STATUS_ICON[r.status] || ''} ${this.word(`st_${r.status}`, r.status)}`, 180, y + 20, 190);
      const a = r.activity;
      if (!ask && a?.max > 0) {
        g.fillStyle = '#26313f';
        g.fillRect(384, y + 13, 90, 4);
        g.fillStyle = r.data.color || '#8cf';
        g.fillRect(384, y + 13, 90 * Math.min(1, (a.step || 0) / a.max), 4);
      }
    });
    q.tex.needsUpdate = true;
  }

  // The meeting room's screen: the team, how much each has finished.
  drawPlanBoard() {
    const b = this.planBoard;
    if (!b) return;
    const all = [...this.game.residents.values()];
    const key = all.map((r) => `${r.data.name}${r.data.stats?.done || 0}${r.status}`).join() + (this.game.world.doneToday ?? '') + (this.game.words3d ? 1 : 0);
    if (key === b.key) return;
    b.key = key;
    const g = b.ctx;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.fillStyle = '#f4f2ec';
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#1d232c';
    g.font = '700 23px system-ui, "Segoe UI", sans-serif';
    g.fillText(this.word('team', 'The team'), 24, 40, 300);
    g.fillStyle = '#6d7683';
    g.font = '400 14px system-ui, "Segoe UI", sans-serif';
    g.textAlign = 'right';
    g.fillText(`${this.word('today', 'Finished today')}: ${this.game.world.doneToday ?? 0}`, 488, 39, 220);
    g.textAlign = 'left';
    const most = Math.max(1, ...all.map((r) => r.data.stats?.done || 0));
    all.slice(0, 10).forEach((r, k) => {
      const x = 24 + (k % 2) * 238;
      const y = 62 + Math.floor(k / 2) * 43;
      const done = r.data.stats?.done || 0;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.roundRect(x, y, 226, 36, 8);
      g.fill();
      g.fillStyle = r.data.color || '#8cf';
      g.beginPath();
      g.arc(x + 17, y + 18, 8, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#232a34';
      g.font = '600 13px system-ui, "Segoe UI", sans-serif';
      g.fillText(r.data.name, x + 33, y + 15, 100);
      g.fillStyle = '#e6e2d8';
      g.fillRect(x + 33, y + 22, 140, 5);
      g.fillStyle = r.data.color || '#8cf';
      g.fillRect(x + 33, y + 22, Math.max(2, (140 * done) / most), 5);
      g.fillStyle = '#4a5360';
      g.textAlign = 'right';
      g.fillText(String(done), x + 214, y + 24);
      g.textAlign = 'left';
    });
    b.tex.needsUpdate = true;
  }

  // The analyst's curved screen: the team's pulse, the words a second everyone
  // at work writes, over the last two minutes.
  drawPulseBoard() {
    const b = this.marketBoard;
    if (!b) return;
    const all = [...this.game.residents.values()];
    b.data ||= [];
    b.data.push(all.reduce((sum, r) => sum + (WORKING.has(r.status) ? r.activity?.tps || 0 : 0), 0));
    if (b.data.length > 120) b.data.shift();
    const g = b.ctx;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.fillStyle = '#0b1016';
    g.fillRect(0, 0, 512, 256);
    g.strokeStyle = '#17212c';
    g.lineWidth = 1;
    for (let k = 1; k < 6; k++) g.strokeRect(20, 60 + k * 28, 472, 0.01);
    for (let k = 0; k <= 12; k++) g.strokeRect(20 + (k * 472) / 12, 60, 0.01, 168);
    const top = Math.max(20, ...b.data) * 1.15;
    const at = (v, k) => [20 + ((120 - b.data.length + k) * 472) / 119, 228 - (v / top) * 160];
    g.beginPath();
    b.data.forEach((v, k) => (k ? g.lineTo(...at(v, k)) : g.moveTo(...at(v, k))));
    g.strokeStyle = '#5fe3b4';
    g.lineWidth = 2.4;
    g.stroke();
    if (b.data.length > 1) {
      g.lineTo(at(0, b.data.length - 1)[0], 228);
      g.lineTo(at(0, 0)[0], 228);
      const grd = g.createLinearGradient(0, 60, 0, 228);
      grd.addColorStop(0, 'rgba(95,227,180,0.34)');
      grd.addColorStop(1, 'rgba(95,227,180,0)');
      g.fillStyle = grd;
      g.fill();
    }
    g.fillStyle = '#e8edf3';
    g.font = '600 19px system-ui, "Segoe UI", sans-serif';
    g.fillText(this.word('pulse', "The team's pulse"), 22, 38, 300);
    g.fillStyle = '#5fe3b4';
    g.textAlign = 'right';
    g.fillText(`${Math.round(b.data[b.data.length - 1])} t/s`, 490, 38);
    g.textAlign = 'left';
    b.tex.needsUpdate = true;
  }

  // What moves by itself: the AI core, the fire, the gold, the machines.
  updateWorld(t) {
    const w = this.game.world || {};
    if (this.coreMat) {
      const state = w.aiState || 'none';
      const color = { ok: '#59d3ff', busy: '#ffb84d', down: '#ff5a5a', none: '#8794a8' }[state] || '#59d3ff';
      const u = this.coreMat.uniforms;
      u.uTime.value = t;
      if (this.coreColor !== color) {
        this.coreColor = color;
        u.uColor.value.set(color);
        this.roomLight.tint('core', color);
      }
      u.uPower.value = state === 'ok' ? (w.loaded ? 2.6 + Math.sin(t * 2.4) * 0.35 : 1.7) : state === 'busy' ? 1.9 + Math.sin(t * 6) * 0.8 : state === 'down' ? 0.9 + Math.sin(t * 9) * 0.5 : 0.5;
      const y = 1.15 + Math.sin(t * 1.3) * 0.03;
      this.core.position.y = y;
      this.coreRings.forEach((ring, k) => {
        ring.position.y = y;
        ring.rotation.set(t * (0.31 + k * 0.17) + k, t * (0.23 - k * 0.11), k * 1.1);
      });
    }
    if (this.fireMat) {
      const on = this.lightNow.get('fire') ?? 1;
      this.fireMat.uniforms.uTime.value = t;
      // (the eye opens up at night: the same flames would burn out)
      this.fireMat.uniforms.uOn.value = on * (1 - 0.5 * (this.sky.state.night || 0));
      for (const f of this.flames) f.visible = on > 0.02;
    }
    if (this.goldBars) this.goldBars.count = Math.max(2, Math.round(this.goldTotal * clamp01(w.hoard ?? 0.4)));
    if (this.rackTime) this.rackTime.value = t;
    if (this.globe) this.globe.rotation.y = (this.globeTurn || 0) + t * 0.05;
    if (this.robotArm) {
      // (it reaches, turns, sets down; busier while someone runs a tool of theirs)
      const busy = [...this.game.residents.values()].some((r) => r.status === 'running');
      const k = t * (busy ? 1.5 : 0.55);
      const { a1, a2, a3, base } = this.robotArm;
      base.rotation.y = Math.sin(k * 0.62) * 1.35;
      a1.rotation.z = 0.42 + Math.sin(k * 0.9 + 0.6) * 0.3;
      a2.rotation.z = -1.25 + Math.sin(k * 1.24) * 0.36;
      a3.rotation.z = -0.7 + Math.sin(k * 0.9 + 1.4) * 0.3;
      if (this.waving > 0) {
        // (somebody waved at it)
        a1.rotation.z = 0.05;
        a2.rotation.z = -0.2 + Math.sin(t * 9) * 0.35;
        a3.rotation.z = Math.sin(t * 9 + 0.6) * 0.5;
      }
    }
    if (this.printer) {
      const { beam, head, x } = this.printer;
      beam.position.x = x + Math.sin(t * 0.9) * 0.2;
      head.position.z = 0.05 + Math.cos(t * 2.7) * 0.19;
    }
    if (this.holo) {
      this.holoMat.uniforms.uTime.value = t;
      this.holo.rotation.y = -Math.PI / 4 + Math.sin(t * 0.6) * 0.2;
      this.holo.position.y = 1.42 + Math.sin(t * 1.1) * 0.015;
    }
  }

  // ---------- effects, and lowering them when the frames come slowly ----------

  buildEffects() {
    this.picture = new Picture(this.renderer, this.scene, this.camera);
  }

  // Slow frames for a few seconds: the floors' reflections go first, then the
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
    // where each piece went: a mesh and a stretch of it (to point at a thing, and light it up)
    const placed = new Map();
    // (measured before the pieces are gone)
    for (const thing of this.things) thing.box = this.boxOf(thing.parts);
    for (const key of ['static', 'inside', 'above']) this[key] = this.mergeGroup(this[key], placed);
    for (const thing of this.things) thing.parts = thing.parts.map((p) => (p.mesh ? placed.get(p.mesh) || { mesh: p.mesh } : p));
    const floors = new Set(Object.values(this.floorMats));
    this.floorMeshes = this.static.children.filter((m) => floors.has(m.material));
  }

  // The room a thing takes up.
  boxOf(parts) {
    const box = new THREE.Box3();
    const one = new THREE.Box3();
    for (const p of parts) {
      if (p.prop) {
        for (const q of prop(p.prop, { far: true })) {
          if (!q.geo.boundingBox) q.geo.computeBoundingBox();
          box.union(one.copy(q.geo.boundingBox).applyMatrix4(p.matrix));
        }
        continue;
      }
      const { mesh } = p;
      mesh.updateWorldMatrix(true, false);
      if (mesh.isInstancedMesh) mesh.computeBoundingBox();
      else if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      box.union(one.copy(mesh.isInstancedMesh ? mesh.boundingBox : mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld));
    }
    return box;
  }

  mergeGroup(group, placed) {
    group.updateMatrixWorld(true);
    const byMat = new Map();
    const keep = [];
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (o.userData.dynamic) {
        keep.push(o);
        return;
      }
      // (small things cast no shadow worth drawing: the shadow pass skips them)
      if (o.castShadow) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const size = o.geometry.boundingBox.getSize(new THREE.Vector3()).multiply(o.getWorldScale(new THREE.Vector3()));
        if (Math.max(size.x, size.y, size.z) < 0.07) o.castShadow = false;
      }
      // (glass merges too: one mesh for all the panes, drawn after the rest)
      const key = o.material.uuid + (o.castShadow ? 's' : 'n');
      if (!byMat.has(key)) byMat.set(key, { mat: o.material, shadow: o.castShadow, geos: [], from: [], order: o.renderOrder });
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      byMat.get(key).geos.push(geo);
      byMat.get(key).from.push(o);
    });
    const out = new THREE.Group();
    out.visible = group.visible;
    for (const { mat, shadow, geos, from, order } of byMat.values()) {
      // the attributes every piece has (the floors and rugs keep their second UVs, the books their colours)
      const names = ['position', 'normal', 'uv', 'uv1', 'color'].filter((n) => geos.every((g) => g.attributes[n]) || n === 'uv');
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
      out.add(mesh);
      let at = 0;
      geos.forEach((g, i) => {
        const n = g.attributes.position.count;
        placed.set(from[i], { mesh, start: at, count: n });
        at += n;
        g.dispose();
        from[i].geometry.dispose();
      });
    }
    // what changes on its own stays a mesh of its own
    for (const o of keep) {
      o.matrixWorld.decompose(o.position, o.quaternion, o.scale);
      o.removeFromParent();
      out.add(o);
    }
    this.scene.remove(group);
    this.scene.add(out);
    return out;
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
  }

  // The ring under the agent whose page or card is open (not at one's own feet, walking about).
  updateRing() {
    const p = this.walker ? null : this.residents.get(this.game.selected);
    this.selRing.visible = Boolean(p) && p.r.pose !== 'sleep';
    if (!p) return;
    this.selRing.position.set(p.r.x, 0.022, p.r.y);
    this.selRing.material.color.set(p.r.data.color || '#ffd36b');
    this.selRing.material.opacity = 0.62 + Math.sin(this.game.time * 3) * 0.22;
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
    if (!this.userMoved && !this.walker) this.fit();
  }

  viewSize() {
    const { right, bottom, top, left } = this.insets;
    return { w: this.canvas.clientWidth - right - left, h: this.canvas.clientHeight - bottom - top };
  }

  // The floor is centred between the panels that cover the screen.
  applyViewOffset() {
    if (this.walker) {
      this.camera.clearViewOffset();
      return;
    }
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
    this.renderer.setPixelRatio(pixelRatioFor(this.quality, w, h));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyViewOffset();
    this.labelRenderer.setSize(w, h);
    const ratio = this.renderer.getPixelRatio();
    this.picture?.setSize(w, h, ratio);
    if (this.quality >= 2) this.mirror.setSize((w * ratio) / 2, (h * ratio) / 2);
    if (this.walker) {
      if (this.walker.coming >= 1) {
        this.camera.fov = this.walkFov();
        this.camera.updateProjectionMatrix();
      }
    } else if (!this.userMoved) this.fit();
  }

  // ---------- clicks: someone, something, or a place of the floor (world3d-items.js) ----------

  bindInput() {
    const c = this.canvas;
    let down = null;
    const at = (e) => {
      this.mouse = { x: e.clientX, y: e.clientY, type: e.pointerType, down: Boolean(e.buttons), key: '' };
    };
    c.addEventListener('pointerdown', (e) => {
      at(e);
      down = { x: e.clientX, y: e.clientY, button: e.button };
    });
    c.addEventListener('pointerup', (e) => {
      const moved = !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > (e.pointerType === 'mouse' ? 6 : 12);
      const { button } = down || {};
      at(e);
      if (down && moved) this.followId = null;
      down = null;
      if (moved || this.walker) return;
      if (this.aiming) {
        // (a right click changes one's mind)
        this.endAim(button === 2 ? null : this.placeFor(this.pointAt(e.clientX, e.clientY)));
        return;
      }
      if (button === 2) return;
      const on = this.pointAt(e.clientX, e.clientY);
      if (!on) return;
      if (this.game.onPoint) {
        this.game.onPoint(on);
        return;
      }
      const id = on.person?.r.id || (on.office !== undefined && [...this.residents.values()].find((p) => p.r.data.office === on.office)?.r.id);
      if (id) this.game.onSelect(id);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && !e.buttons) {
        const key = this.mouse?.key;
        at(e);
        this.mouse.key = key;
      }
    });
    c.addEventListener('pointerleave', () => {
      this.mouse = null;
      if (!this.aiming) this.setHot(null);
    });
    c.addEventListener('dblclick', (e) => {
      if (this.walker) return;
      const on = this.pointAt(e.clientX, e.clientY);
      const to = on?.floor || (on?.thing ? on.thing.box.getCenter(new THREE.Vector3()).setY(0.6) : null);
      if (to) this.camGoal = { target: to.clone(), distance: Math.max(5, this.camera.position.distanceTo(this.controls.target) * 0.6) };
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.unbindWalk?.();
    this.controls.dispose();
    this.picture?.dispose();
    this.mirror.dispose();
    this.roomLight.dispose();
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
    forgetWorld();
    this.renderer.dispose();
    if (!this.lost) this.renderer.forceContextLoss();
    this.labelsEl.replaceChildren();
  }
}

Object.assign(World3D.prototype, Rooms, Items, Walk, Hands);
