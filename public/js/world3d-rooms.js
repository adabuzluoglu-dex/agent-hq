// The rooms of the 3D headquarters: floors, glass walls, ceilings and every
// piece of furniture of the floor plan (world.js), in real materials
// (world3d-props.js: photographed oak, marble, wool, leather; real chairs,
// lamps, plants) and in real sizes. Mixed into World3D: `this` is the view.
//
// What stands still is merged by material; things that repeat (lamps, chairs,
// plants, apples) are instances, simpler ones when they're far. While a piece
// of the plan is built, everything it adds is noted, so it can be pointed at,
// lit up and used (world3d-items.js).

import * as THREE from 'three';
import { H, W, doorList, items, roomOf, rooms, spots, walls } from './world.js';
import { EXTRAS, FACE } from './world3d-plan.js';
import { slabs } from './world3d-light.js';
import { metresOf, prop, propSize, surface } from './world3d-props.js';
import { areaUV, bookBacks, bookRow, brushed, cushion, drape, hedge, lathe, makeCanvas, matrixAt, planarUV, rng, roundUV, roundedBox, roundedCylinder, solidUV, toTexture } from './world3d-kit.js';

export const WALL_H = 2.9; // glass partitions
export const OUTER_H = 3.3; // the pavilion's outer walls
export const CUT_H = 1.1; // the outer walls on the camera's sides, cut away so the floor shows
export const CEILING = 3.0;
const TAU = Math.PI * 2;

export const Rooms = {
  // ---------- materials ----------

  materials() {
    const lit = (mat) => this.roomLight.light(mat);
    const m = (o) => lit(new THREE.MeshStandardMaterial(o));
    const S = (name, o) => lit(surface(name, o));
    // (one material for each colour: pieces that share it merge into one mesh)
    const cache = new Map();
    const once = (key, make) => {
      if (!cache.has(key)) cache.set(key, make());
      return cache.get(key);
    };
    const metal = brushed();
    // the floors: each kind of room its own; the polished ones show the room upside down
    const floor = (name, look, cut, o = {}) => {
      const mat = lit(surface(name, { key: 'floor', ...o }));
      if (cut) slabs(mat, cut);
      return look ? this.mirror.polish(mat, look) : mat;
    };
    this.floorMats = {
      office: floor('oak-floor', { blur: 1.15 }, null, { rough: 1.05, like: '#ab9378' }),
      library: floor('herringbone', { blur: 1.4 }, null, { rough: 2.8, like: '#8d6e51' }),
      hall: floor('travertine', { blur: 0.8 }, { size: 1.2, joint: 0.003, color: '#8f8371', vary: 0.045 }, { rough: 3.6, like: '#cfc3b0' }),
      treasury: floor('dark-marble', { blur: 0.5 }, { size: 1, joint: 0.003, color: '#1a1a1c' }, { rough: 1 }),
      tavern: floor('terrazzo', { blur: 0.8 }, { size: 1.5, joint: 0.006, color: '#a88a55', vary: 0.02, turn: false }, { rough: 0.95, like: '#d5cbbd' }),
      warroom: floor('carpet', null, { size: 0.5, joint: 0.002, color: '#1c2029', vary: 0.1 }, { rough: 1, like: '#535a68' }),
      vault: floor('concrete', { blur: 0.7 }, { size: 0.6, joint: 0.006, color: '#20242a', vary: 0.12 }, { rough: 0.62, like: '#646a72' }),
      forge: floor('concrete', { blur: 1 }, null, { rough: 0.8, like: '#8f8d88' }),
      hallway: floor('concrete', { blur: 0.9 }, { size: 2, joint: 0.004, color: '#6d6a64', vary: 0.03 }, { rough: 0.66, like: '#aba69d' }),
    };
    this.floorMetres = { office: metresOf('oak-floor'), library: metresOf('herringbone'), hall: metresOf('travertine'), treasury: metresOf('dark-marble'), tavern: metresOf('terrazzo') * 0.62, warroom: metresOf('carpet'), vault: metresOf('concrete'), forge: metresOf('concrete'), hallway: metresOf('concrete') };
    const glass = (o) => {
      const { base = 0.055, ...rest } = o || {};
      const g = new THREE.MeshStandardMaterial({ color: '#0d1416', roughness: 0.03, metalness: 0, transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.2, ...rest });
      // clear when you look straight through, a mirror at a flat angle, as glass is
      g.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
  float hqF = pow( 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ), 3.6 );
  gl_FragColor.a = clamp( ${base.toFixed(3)} + 0.62 * hqF + dot( reflectedLight.directSpecular, vec3( 0.3 ) ), 0.0, 0.95 );`);
      };
      g.customProgramCacheKey = () => `hq-glass-${base}`;
      return g;
    };
    const back = bookBacks();
    this.mats = {
      oak: S('oak', { rough: 0.95, like: '#bb9a75' }),
      walnut: S('walnut', { rough: 0.85, like: '#6f5440' }),
      deskTop: S('oak', { rough: 0.8, like: '#c4a47f', key: 'desk' }),
      marble: S('marble', { rough: 1.6, like: '#d3cec6' }),
      darkMarble: S('dark-marble', { rough: 1.1 }),
      travertine: S('travertine', { rough: 9, like: '#cdc2b0' }),
      plaster: S('plaster', { tint: '#e9e5dd', rough: 1 }),
      stone: S('slab', { tint: '#cfc8bb', rough: 0.95 }),
      cladding: S('travertine', { rough: 12, like: '#c4b8a5' }),
      slats: S('walnut', { rough: 0.95, like: '#8a6a53' }),
      greenWall: (() => {
        const h = hedge({ seed: 63, base: '#3d6b30', metres: 0.8 });
        const g = m({ map: h.map, normalMap: h.normalMap, roughness: 0.9, normalScale: new THREE.Vector2(1.4, 1.4) });
        g.userData.metres = 0.8;
        return g;
      })(),
      section: m({ color: '#1d1f22', roughness: 0.7 }),
      alu: m({ color: '#a9adb2', roughness: 0.34, metalness: 0.9, normalMap: metal.normalMap, normalScale: new THREE.Vector2(0.25, 0.25) }),
      frame: m({ color: '#1b1d20', roughness: 0.42, metalness: 0.7 }),
      darkMetal: m({ color: '#2b2e33', roughness: 0.42, metalness: 0.7 }),
      chrome: m({ color: '#dfe3e6', roughness: 0.08, metalness: 1 }),
      steel: m({ color: '#b9bec4', roughness: 0.24, metalness: 1, normalMap: metal.normalMap, normalScale: new THREE.Vector2(0.3, 0.3) }),
      bronze: m({ color: '#a47c4c', roughness: 0.28, metalness: 1 }),
      blackPlastic: m({ color: '#131416', roughness: 0.46 }),
      whitePlastic: m({ color: '#e6e4df', roughness: 0.36 }),
      rubber: m({ color: '#0e0f10', roughness: 0.85 }),
      leather: S('leather', { tint: '#55382a', rough: 0.75 }),
      leatherBlack: S('leather', { tint: '#1f1e1e', rough: 0.7 }),
      leatherTan: S('leather', { tint: '#94633f', rough: 0.75 }),
      sofa: S('weave', { tint: '#5a6563', rough: 1.05 }),
      sofaWarm: S('weave', { tint: '#b3a18c', rough: 1.05 }),
      cord: S('linen', { tint: '#3a4048', rough: 1.05 }),
      linen: S('linen', { tint: '#dcd5c8', rough: 1.1 }),
      bed: S('linen', { tint: '#e9e5dd', rough: 1.15, side: THREE.DoubleSide }),
      boucle: S('boucle', { tint: '#e3dbcd', rough: 1.4 }),
      ceramic: m({ color: '#e9e5dd', roughness: 0.22 }),
      stoneware: m({ color: '#4c5558', roughness: 0.5 }),
      terracotta: m({ color: '#a9603f', roughness: 0.8 }),
      soil: m({ color: '#2e2119', roughness: 1 }),
      coffee: m({ color: '#2a1509', roughness: 0.12 }),
      leaf: this.leafMaterial('#3f7d3a'),
      leafDark: this.leafMaterial('#2d5e2e'),
      glass: glass(),
      frosted: m({ color: '#e4eaec', roughness: 0.9, transparent: true, opacity: 0.26, envMapIntensity: 0.4, depthWrite: false, side: THREE.DoubleSide }),
      clear: glass({ base: 0.1, color: '#1a2023' }),
      screenOff: m({ color: '#07080a', roughness: 0.12, metalness: 0.1 }),
      gold: m({ color: '#e2ab3a', roughness: 0.22, metalness: 1 }),
      paper: m({ color: '#efeade', roughness: 0.92 }),
      cardboard: m({ color: '#a98457', roughness: 0.95 }),
      books: m({ map: back, vertexColors: true, roughness: 0.72 }),
      wool: (hex) => once(`wool${hex}`, () => S('rug', { tint: hex, rough: 1.4, normal: 1.6 })),
      cloth: (hex) => once(`cloth${hex}`, () => S('weave', { tint: hex, rough: 1.05 })),
      paint: (hex, o = {}) => once(`paint${hex}${JSON.stringify(o)}`, () => m({ color: hex, roughness: 0.5, ...o })),
      light: (hex, intensity = 2, { own = false } = {}) => {
        const make = () => new THREE.MeshStandardMaterial({ color: '#000000', emissive: hex, emissiveIntensity: intensity, roughness: 1 });
        return own ? make() : once(`light${hex}${intensity}`, make);
      },
    };
    this.books = this.mats.books;
    return this.mats;
  },

  // Plant leaves of our own (the fern in a tall pot): a leaf with its midrib and veins.
  leafMaterial(base) {
    const c = makeCanvas(128, 256);
    const g = c.getContext('2d');
    const tone = (f) => `#${new THREE.Color(base).multiplyScalar(f).getHexString()}`;
    const grd = g.createLinearGradient(0, 0, 128, 0);
    grd.addColorStop(0, tone(0.8));
    grd.addColorStop(0.5, tone(1.12));
    grd.addColorStop(1, tone(0.8));
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = tone(1.45);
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
    return this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.62, side: THREE.DoubleSide }));
  },

  // The emissive material of a light group's lamps (an office's, the lobby's…).
  lampMat(group) {
    if (!this.lampMats.has(group)) this.lampMats.set(group, new THREE.MeshStandardMaterial({ color: '#d9d0c2', emissive: '#ffd3a0', emissiveIntensity: 0.05, roughness: 0.85 }));
    return this.lampMats.get(group);
  },

  // ---------- helpers that add a piece to the scene ----------

  // (what the piece being built adds is noted: to point at it and light it up)
  note(mesh) {
    this.noted?.push({ mesh });
    return mesh;
  },

  // A box with soft edges (radius 0 for a sharp one: thin glass, paint). Real
  // materials keep their real size on it; grain: which way wood runs.
  box(x, y, z, w, h, d, mat, { shadow = true, radius = 0.012, rotY = 0, rotX = 0, rotZ = 0, group = this.static, grain = null } = {}) {
    let geo = radius ? roundedBox(w, h, d, radius) : new THREE.BoxGeometry(w, h, d);
    if (mat.userData.metres) geo = solidUV(geo, mat.userData.metres, grain, (this.piece_ = (this.piece_ || 0) + 1));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX, rotY, rotZ);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return this.note(mesh);
  },

  // A round piece: smooth, with soft rims unless it's a thin rod.
  cyl(x, y, z, r1, r2, h, mat, { seg = 40, shadow = true, group = this.static, soft = 0 } = {}) {
    const geo = soft && Math.abs(r1 - r2) < 1e-6 ? roundedCylinder(r1, h, soft, seg) : new THREE.CylinderGeometry(r1, r2, h, seg);
    if (mat.userData.metres) roundUV(geo, mat.userData.metres, Math.max(r1, r2));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return this.note(mesh);
  },

  turned(x, y, z, profile, mat, { seg = 40, group = this.static, shadow = true } = {}) {
    const geo = lathe(profile, seg);
    if (mat.userData.metres) roundUV(geo, mat.userData.metres, Math.max(...profile.map((p) => p[0])));
    return this.mesh(geo, mat, x, y, z, { group, shadow });
  },

  mesh(geo, mat, x = 0, y = 0, z = 0, { ry = 0, rx = 0, rz = 0, group = this.static, shadow = true } = {}) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return this.note(mesh);
  },

  // A pipe along points (a lamp's arm, a cable, a handle).
  pipe(points, r, mat, { seg = 24, sides = 8, closed = false, group = this.static, shadow = true } = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, 'catmullrom', 0.4);
    return this.mesh(new THREE.TubeGeometry(curve, seg, r, sides, closed), mat, 0, 0, 0, { group, shadow });
  },

  // A group placed at (x, z), turned to face a direction, for furniture made of parts.
  piece(x, z, faceDir = 'down', y = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (typeof faceDir === 'number') g.rotation.y = faceDir;
    else {
      const [fx, fz] = FACE[faceDir] || FACE.down;
      g.rotation.y = Math.atan2(fx, fz);
    }
    this.static.add(g);
    return g;
  },

  // A real thing from the pack, standing at a place. s: its size (or per axis).
  put(name, x, y, z, { ry = 0, s = 1, sx = s, sy = s, sz = s, tint = '', lamp = '', rx = 0, rz = 0, shadow = true } = {}) {
    const key = `${name}|${tint}|${lamp}|${shadow ? 1 : 0}`;
    if (!this.propLists.has(key)) this.propLists.set(key, { name, tint, lamp, shadow, at: [] });
    const matrix = matrixAt(x, y, z, { ry, rx, rz, sx, sy, sz });
    this.propLists.get(key).at.push({ matrix, x, y, z });
    this.noted?.push({ prop: name, matrix });
    return matrix;
  },

  // Everything put so far, as instances: the full version near the camera, the simple one beyond.
  buildProps() {
    this.props = [];
    for (const l of this.propLists.values()) {
      const lamp = l.lamp ? this.lampMat(l.lamp) : null;
      const near = prop(l.name, { tint: l.tint, lamp });
      const far = prop(l.name, { tint: l.tint, lamp, far: true });
      const make = (parts) => parts.map((p) => {
        if (p.mat !== lamp) this.roomLight.light(p.mat);
        const mesh = new THREE.InstancedMesh(p.geo, p.mat, l.at.length);
        mesh.count = 0;
        mesh.castShadow = l.shadow && !p.lamp;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.visible = false;
        this.scene.add(mesh);
        return mesh;
      });
      this.props.push({ ...l, near: make(near), far: make(far), key: '' });
    }
    this.placeProps(true);
  },

  // Which of them are near enough for their full version (looked at a few times a second).
  placeProps(force = false) {
    const cam = this.camera.position;
    const reach = (this.quality >= 2 ? 10 : this.quality === 1 ? 7 : 4) * (38 / this.camera.fov);
    for (const l of this.props) {
      let key = '';
      for (const a of l.at) key += Math.hypot(a.x - cam.x, a.y - cam.y, a.z - cam.z) < reach ? '1' : '0';
      if (key === l.key && !force) continue;
      l.key = key;
      for (const [list, want] of [[l.near, '1'], [l.far, '0']]) {
        for (const mesh of list) {
          let n = 0;
          l.at.forEach((a, i) => {
            if (key[i] === want) mesh.setMatrixAt(n++, a.matrix);
          });
          mesh.count = n;
          mesh.visible = n > 0;
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  },

  // The room's light group a point is in ('office3', 'hall', …).
  groupAt(x, z) {
    const room = roomOf(Math.floor(x), Math.floor(z));
    return room ? room.id : 'hallN';
  },

  center(it) {
    return [it.x + it.w / 2, it.y + it.d / 2];
  },

  // ---------- floors ----------

  buildFloor() {
    this.static = new THREE.Group();
    this.scene.add(this.static);
    this.floors = [];
    for (const room of rooms) {
      const geo = new THREE.PlaneGeometry(room.w, room.h);
      geo.rotateX(-Math.PI / 2);
      geo.translate(room.x + room.w / 2, 0, room.y + room.h / 2);
      planarUV(geo, this.floorMetres[room.kind] || 2);
      areaUV(geo, 0, 0, W, H);
      const mesh = new THREE.Mesh(geo, this.floorMats[room.kind] || this.floorMats.hallway);
      mesh.receiveShadow = true;
      mesh.userData.floor = true;
      this.static.add(mesh);
    }
    // thresholds between two floors: a slim bronze strip in every doorway
    for (const d of doorList) {
      if (d.y1 === d.y2) this.box(Math.max(d.x1, d.x2), 0.002, d.y1 + 0.5, 0.035, 0.006, 1, this.mats.bronze, { shadow: false, radius: 0 });
      else this.box(d.x1 + 0.5, 0.002, Math.max(d.y1, d.y2), 1, 0.006, 0.035, this.mats.bronze, { shadow: false, radius: 0 });
    }
    // the safety lines of the lab
    const stripe = this.mats.paint('#d8a51f', { roughness: 0.55 });
    for (const [x, z, w, d] of [[30.15, 18.98, 2.7, 0.06], [32.8, 16.1, 0.06, 2.94]]) this.box(x + w / 2, 0.0025, z + d / 2, w, 0.004, d, stripe, { shadow: false, radius: 0 });
  },

  // ---------- the pavilion's outside: the stone plinth, the entrance steps and canopy ----------

  buildEnvelope(GROUND) {
    const depth = -GROUND;
    const M = this.mats;
    // the plinth the floor stands on
    this.box(W / 2, GROUND / 2 - 0.02, H / 2, W + 0.6, depth - 0.02, H + 0.6, M.travertine, { radius: 0.03 });
    // three steps down from the north corridor's door to the plaza
    for (let k = 0; k < 2; k++) {
      const top = -0.15 * k - 0.15;
      this.box(-0.3 - 0.36 * (k + 0.5), top / 2 + GROUND / 2, 7, 0.36, top - GROUND, 3.4 + k * 0.4, M.travertine, { radius: 0.012 });
    }
    // the canopy over the door, with its downlights
    this.box(-1.5, 3.16, 7, 3.4, 0.16, 4.6, M.frame, { radius: 0.03 });
    this.box(-1.5, 3.07, 7, 3.3, 0.02, 4.5, M.slats, { radius: 0, grain: 'x' });
    for (const [dx, dz] of [[-1.2, -1.2], [-1.2, 1.2], [-2.4, 0]]) this.cyl(-0.3 + dx, 3.055, 7 + dz, 0.07, 0.07, 0.01, this.lampMat('outside'), { shadow: false, seg: 24 });
    // the name on the canopy's edge
    const sign = makeCanvas(1024, 128);
    const g = sign.getContext('2d');
    g.fillStyle = '#17191c';
    g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#f2efe8';
    g.font = '600 74px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('A G E N T   H Q', 512, 68);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.3), new THREE.MeshStandardMaterial({ map: toTexture(sign), roughness: 0.6, emissive: '#ffffff', emissiveMap: toTexture(sign), emissiveIntensity: 0.4 }));
    face.position.set(-3.205, 3.16, 7);
    face.rotation.y = -Math.PI / 2;
    face.userData.dynamic = true;
    this.static.add(face);
  },

  // ---------- walls: glass between rooms, the curtain wall to the north ----------

  buildWalls() {
    // what only shows from inside (the front walls' upper part, the ceiling), and what only shows from above
    this.inside = new THREE.Group();
    this.above = new THREE.Group();
    this.scene.add(this.inside, this.above);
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
        this.wallRun(start, start.dir === 'h' ? prev.tx + 1 - start.tx : prev.ty + 1 - start.ty);
        start = null;
      };
      for (const w of list) {
        const at = w.dir === 'h' ? w.tx : w.ty;
        if (prev && start && at === (prev.dir === 'h' ? prev.tx : prev.ty) + 1) prev = w;
        else {
          flush();
          start = w;
          prev = w;
        }
      }
      flush();
    }
    const M = this.mats;
    // the entrance: a glass double door in a dark frame, at the north corridor's end
    this.box(0, OUTER_H - 0.25, 7, 0.24, 0.5, 2, M.cladding, { radius: 0.02 });
    for (const dz of [-1, 1]) this.box(0, (OUTER_H - 0.5) / 2, 7 + dz * 0.97, 0.12, OUTER_H - 0.5, 0.06, M.frame, { radius: 0.01 });
    this.box(0, (OUTER_H - 0.5) / 2, 7, 0.02, OUTER_H - 0.5, 1.88, M.glass, { shadow: false, radius: 0 });
    for (const dz of [-0.12, 0.12]) this.pipe([[-0.05, 0.75, 7 + dz], [-0.05, 1.5, 7 + dz]], 0.012, M.bronze, { seg: 2 });
    // the roof's edge over the full-height walls, cut through (a dark section line)
    this.box(W / 2, OUTER_H + 0.14, -0.1, W + 0.4, 0.28, 0.2, M.section, { radius: 0.02 });
    this.box(-0.1, OUTER_H + 0.14, H / 2, 0.2, 0.28, H, M.section, { radius: 0.02 });
    // the living wall at the south corridor's west end
    this.box(0.14, 1.55, 15, 0.08, 2.4, 1.7, M.greenWall, { radius: 0.02 });
    this.box(0.1, 1.55, 15, 0.06, 2.52, 1.82, M.walnut, { radius: 0.01 });
  },

  wallRun(w, len) {
    const M = this.mats;
    const horizontal = w.dir === 'h';
    const x0 = w.tx;
    const z0 = w.ty;
    const place = (offset, y, sx, sy, sz, mat, opts = {}) => {
      if (horizontal) this.box(x0 + offset, y, z0, sx, sy, sz, mat, opts);
      else this.box(x0, y, z0 + offset, sz, sy, sx, mat, opts);
    };
    if (w.kind === 'back' && horizontal) {
      // the curtain wall: floor-to-ceiling glass in slim dark frames, the city behind
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.024, M.glass, { shadow: false, radius: 0 });
      for (let k = 0; k <= len + 0.01; k += 1.5) place(Math.min(k, len), OUTER_H / 2, 0.05, OUTER_H, 0.13, M.frame, { radius: 0.008 });
      place(len / 2, 2.62, len, 0.045, 0.09, M.frame, { radius: 0.008 });
      place(len / 2, 0.05, len, 0.1, 0.15, M.frame, { radius: 0.008 });
      return;
    }
    if (w.kind === 'back') {
      // the west wall: warm wood slats inside, stone outside
      place(len / 2, OUTER_H / 2, len, OUTER_H, 0.05, M.walnut, { radius: 0, grain: 'y' });
      const n = Math.round(len / 0.12);
      for (let k = 0; k < n; k++) this.box(x0 + 0.045, OUTER_H / 2, z0 + ((k + 0.5) * len) / n, 0.035, OUTER_H - 0.02, 0.055, M.slats, { radius: 0.004, grain: 'y', shadow: false });
      this.box(x0 - 0.09, OUTER_H / 2, z0 + len / 2, 0.09, OUTER_H, len, M.cladding, { radius: 0, grain: 'z' });
      return;
    }
    if (w.kind === 'front') {
      // the camera's sides: the glass wall cut away at hip height; whole when you walk inside
      const bars = (from, to, group) => {
        const mid = (from + to) / 2;
        const h = to - from;
        place(len / 2, mid, len, h, 0.024, M.glass, { shadow: false, radius: 0, group });
        for (let k = 0; k <= len + 0.01; k += 1.5) place(Math.min(k, len), mid, 0.05, h, 0.13, M.frame, { radius: 0.008, group });
      };
      bars(0, CUT_H, this.static);
      bars(CUT_H, OUTER_H, this.inside);
      place(len / 2, 2.62, len, 0.045, 0.09, M.frame, { radius: 0.008, group: this.inside });
      place(len / 2, CUT_H + 0.025, len, 0.05, 0.16, M.section, { radius: 0.01, group: this.above });
      place(len / 2, 0.05, len, 0.1, 0.15, M.frame, { radius: 0.008 });
      return;
    }
    // between rooms: glass partitions with a frosted band and slim dark frames
    place(len / 2, WALL_H / 2, len, WALL_H, 0.018, M.glass, { shadow: false, radius: 0 });
    place(len / 2, 1.05, len, 0.5, 0.02, M.frosted, { shadow: false, radius: 0 });
    place(len / 2, WALL_H, len, 0.05, 0.055, M.frame, { radius: 0.008 });
    place(len / 2, 0.025, len, 0.05, 0.055, M.frame, { radius: 0.008 });
    const n = Math.max(1, Math.round(len / 1.5));
    for (let k = 0; k <= n; k++) place((k * len) / n, WALL_H / 2, k === 0 || k === n ? 0.05 : 0.03, WALL_H, 0.055, M.frame, { radius: 0.008 });
  },

  // The ceiling: only when you're inside. Plaster with light lines and
  // spots, oak ribs over the lobby, open ducts in the lab.
  buildCeiling() {
    const M = this.mats;
    const G = { group: this.inside };
    for (const room of rooms) {
      const cx = room.x + room.w / 2;
      const cz = room.y + room.h / 2;
      const light = this.lampMat(room.id);
      const y = room.kind === 'hallway' ? 2.92 : CEILING;
      this.box(cx, y + 0.06, cz, room.w, 0.12, room.h, room.kind === 'forge' || room.kind === 'vault' ? M.stone : M.plaster, { ...G, radius: 0 });
      if (room.kind === 'hallway') {
        this.box(cx, y - 0.004, cz, room.w - 0.6, 0.012, 0.07, light, { ...G, radius: 0, shadow: false });
        continue;
      }
      if (room.kind === 'hall' || room.kind === 'library' || room.kind === 'warroom') {
        const n = Math.round(room.w / 0.3);
        for (let k = 0; k < n; k++) this.box(room.x + ((k + 0.5) * room.w) / n, y - 0.05, cz, 0.05, 0.1, room.h - 0.3, room.kind === 'hall' ? M.oak : M.slats, { ...G, radius: 0, grain: 'z', shadow: false });
      } else if (room.kind === 'forge') {
        for (const dz of [-1.4, 1.2]) {
          const duct = this.cyl(cx, y - 0.24, cz + dz, 0.17, 0.17, room.w - 0.1, M.steel, { ...G, seg: 28, shadow: false });
          duct.rotation.z = Math.PI / 2;
        }
      }
      // a line of light round the room's edge, and spots in the ceiling
      const e = 0.32;
      for (const [x, z, w, d] of [[cx, room.y + e, room.w - 2 * e, 0.035], [cx, room.y + room.h - e, room.w - 2 * e, 0.035], [room.x + e, cz, 0.035, room.h - 2 * e], [room.x + room.w - e, cz, 0.035, room.h - 2 * e]]) this.box(x, y - 0.003, z, w, 0.01, d, light, { ...G, radius: 0, shadow: false });
      if (room.kind === 'office') {
        for (const [dx, dz] of [[-1.5, -1.4], [1.5, -1.4], [-1.5, 1.4], [1.5, 1.4], [0, 0]]) {
          this.cyl(cx + dx, y - 0.002, cz + dz, 0.052, 0.052, 0.012, light, { ...G, seg: 20, shadow: false });
          this.mesh(new THREE.TorusGeometry(0.058, 0.007, 8, 28), M.frame, cx + dx, y - 0.004, cz + dz, { ...G, rx: Math.PI / 2, shadow: false });
        }
      }
    }
    // the roof above it, from outside
    this.box(W / 2, OUTER_H + 0.16, H / 2, W + 0.5, 0.3, H + 0.5, M.section, { ...G, radius: 0.02 });
  },

  // ---------- sliding glass doors in every doorway, opening as someone comes ----------

  buildDoors() {
    // one door per opening (doorways side by side make one wide door)
    const byLine = new Map();
    for (const d of doorList) {
      const vertical = d.y1 === d.y2; // tiles side by side in x: the wall between them runs along z
      const line = vertical ? Math.max(d.x1, d.x2) : Math.max(d.y1, d.y2);
      const key = `${vertical ? 'v' : 'h'}:${line}`;
      if (!byLine.has(key)) byLine.set(key, []);
      byLine.get(key).push(vertical ? d.y1 : d.x1);
    }
    this.doors = [];
    for (const [key, ats] of byLine) {
      const [dir, line] = key.split(':');
      ats.sort((a, b) => a - b);
      let s = ats[0];
      for (let i = 1; i <= ats.length; i++) {
        if (i < ats.length && ats[i] === ats[i - 1] + 1) continue;
        const e = ats[i - 1] + 1;
        const vertical = dir === 'v';
        this.doors.push({ x: vertical ? Number(line) : (s + e) / 2, z: vertical ? (s + e) / 2 : Number(line), vertical, width: e - s, open: 0 });
        if (i < ats.length) s = ats[i];
      }
    }
    // the leaves: instances (two a door), moved as they open; a track over each door
    const leaf = new THREE.BoxGeometry(1, WALL_H - 0.12, 0.014);
    leaf.translate(0, (WALL_H - 0.12) / 2 + 0.02, 0);
    const band = new THREE.BoxGeometry(1, 0.5, 0.016);
    band.translate(0, 1.05, 0);
    const pull = new THREE.BoxGeometry(0.02, 0.5, 0.05);
    pull.translate(0, 1.05, 0);
    this.doorLeaves = new THREE.InstancedMesh(leaf, this.mats.glass, this.doors.length * 2);
    this.doorBands = new THREE.InstancedMesh(band, this.mats.frosted, this.doors.length * 2);
    this.doorPulls = new THREE.InstancedMesh(pull, this.mats.bronze, this.doors.length * 2);
    for (const m of [this.doorLeaves, this.doorBands, this.doorPulls]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (m !== this.doorPulls) m.renderOrder = 1;
      m.frustumCulled = false;
      this.scene.add(m);
    }
    for (const d of this.doors) {
      if (d.vertical) this.box(d.x, WALL_H - 0.03, d.z, 0.08, 0.08, d.width, this.mats.frame, { radius: 0.008 });
      else this.box(d.x, WALL_H - 0.03, d.z, d.width, 0.08, 0.08, this.mats.frame, { radius: 0.008 });
    }
    this.placeDoors(true);
  },

  placeDoors(force = false) {
    if (!this.doors) return;
    let changed = force;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    this.doors.forEach((d, i) => {
      if (!force && !d.moved) return;
      d.moved = false;
      changed = true;
      const half = d.width / 2;
      const slide = THREE.MathUtils.smootherstep(d.open, 0, 1) * (half - 0.08);
      q.setFromAxisAngle(up, d.vertical ? Math.PI / 2 : 0);
      for (const side of [-1, 1]) {
        const along = side * (half / 2 + slide);
        const k = i * 2 + (side > 0 ? 1 : 0);
        // (the leaves slide along the wall, just in front of the fixed glass)
        p.set(d.vertical ? d.x + 0.03 : d.x + along, 0, d.vertical ? d.z + along : d.z + 0.03);
        m.compose(p, q, s.set(half + 0.02, 1, 1));
        this.doorLeaves.setMatrixAt(k, m);
        this.doorBands.setMatrixAt(k, m);
        const grip = along - side * (half / 2 - 0.06);
        p.set(d.vertical ? d.x + 0.03 : d.x + grip, 0, d.vertical ? d.z + grip : d.z + 0.03);
        this.doorPulls.setMatrixAt(k, m.compose(p, q, s.set(1, 1, 1)));
      }
    });
    if (changed) for (const x of [this.doorLeaves, this.doorBands, this.doorPulls]) x.instanceMatrix.needsUpdate = true;
  },

  updateDoors(dt) {
    if (!this.doors) return;
    const people = [...this.game.residents.values()];
    if (this.walker) people.push({ x: this.walker.x, y: this.walker.z });
    for (const d of this.doors) {
      const near = people.some((r) => Math.hypot(r.x - d.x, r.y - d.z) < 1.6);
      if ((near ? 1 : 0) === d.open) continue;
      d.open = near ? Math.min(1, d.open + dt * 1.9) : Math.max(0, d.open - dt * 1.1);
      d.moved = true;
    }
    this.placeDoors();
  },

  // ---------- the furniture of every room ----------

  buildFurniture() {
    this.lookOf = {};
    this.things = []; // what can be pointed at: { kind, item, parts, room }
    for (const a of this.game.residents.values()) this.lookOf[a.data.office] = a.data;
    for (const it of items) {
      const make = this[`make_${it.kind}`] || this.make_generic;
      this.thing(it.kind, it, () => make.call(this, it));
    }
    // seats where agents sit and there's no seat in the old hall (the table seats)
    for (const s of spots) {
      if (s.pose !== 'sit' || !['feast', 'eat', 'war', 'read'].includes(s.tag)) continue;
      this.chair(s.x, s.y, s.face, { war: 'meeting', read: 'read' }[s.tag] || 'cafe');
    }
    this.buildInteriors();
    this.buildCeiling();
  },

  // Builds one thing and notes everything it's made of.
  thing(kind, item, make) {
    this.noted = [];
    make();
    const parts = this.noted;
    this.noted = null;
    if (!parts.length) return;
    this.things.push({ kind, item, parts });
  },

  // What makes a room a room beyond the plan's furniture: art, lamps, plants, small things.
  buildInteriors() {
    const M = this.mats;
    // the lobby's painting over the armchair, with its picture light
    this.thing('painting', { x: 0, y: 12.2, w: 0.2, d: 1.6 }, () => this.painting(0.13, 1.85, 13.0, 1.5, 1.05, 'west', 2024));
    // ring lamps over the shared tables, pendants over the bar
    for (const [x, z, r, y, stretch, room] of [[8, 11, 0.62, 2.35, 1.9, 'hall'], [21, 10.7, 0.78, 2.4, 1.7, 'warroom']]) this.ringLamp(x, z, r, y, stretch, room);
    this.thing('pendant', { x: 13.6, y: 10.7, w: 1.8, d: 1.6 }, () => {
      for (const dx of [-0.62, 0, 0.62]) this.pendantLamp(14.5 + dx, 11.5, 'tavern', 1.98, 0.13);
    });
    for (const dx of [-0.8, 0, 0.8]) this.pendantLamp(13.45 + dx, 8.62, 'tavern', 2.02, 0.105);
    // each office: a slatted oak panel behind the bed, a plant on the credenza, art on the wall
    for (const room of rooms.filter((r) => r.kind === 'office')) {
      const { x, y: z, office } = room;
      const light = this.lampMat(room.id);
      if (x > 0) {
        this.box(x + 0.06, 1.2, z + 1.5, 0.045, 2.4, 2.9, M.walnut, { radius: 0, grain: 'y' });
        for (let k = 0; k < 24; k++) this.box(x + 0.1, 1.2, z + 0.11 + k * 0.121, 0.04, 2.4, 0.055, M.slats, { radius: 0.004, grain: 'y', shadow: false });
      }
      this.box(x + 0.135, 2.42, z + 1.5, 0.03, 0.025, 2.86, light, { shadow: false, radius: 0 });
      const plant = ['arum', 'haworthia', 'ivy', 'arum', 'haworthia'][office % 5];
      const size = { arum: 0.62, haworthia: 1.15, ivy: 0.5 }[plant];
      this.put(plant, x + 1.3, 0.585, z + 2.36, { s: size, ry: office * 1.3 });
      if (z > 0) this.thing('painting', { x: x + 1.6, y: z, w: 1.4, d: 0.2 }, () => this.wallArt(x + 2.27, 1.55, z + 0.09, 1.24, 0.86, 300 + office, light));
    }
    // the meeting room's glasses and papers, the library's quiet corner, the corridor's whale
    for (const [x, z, ry] of [[19.8, 10.1, 0.05], [21.1, 10.12, -0.08], [22.4, 11.3, 3.2]]) this.put('notebook', x, 0.79, z, { ry });
    this.carafe(20.55, 0.785, 10.75);
    // what only this building has
    for (const it of EXTRAS) this.thing(it.kind, it, () => this[`extra_${it.kind}`](it));
  },

  // ---- lamps ----

  ringLamp(x, z, r, y, stretch, room) {
    const M = this.mats;
    this.thing('ringlamp', { x: x - r * stretch, y: z - r, w: r * stretch * 2, d: r * 2 }, () => {
      for (const [off, rad, mat] of [[0, 0.032, M.bronze], [-0.03, 0.018, this.lampMat(room)]]) {
        const ring = this.mesh(new THREE.TorusGeometry(r, rad, 10, 96), mat, x, y + off, z, { rx: Math.PI / 2, shadow: false });
        ring.scale.x = stretch;
      }
      for (const s of [-1, 1]) this.cyl(x + s * r * stretch, (y + CEILING) / 2, z, 0.004, 0.004, CEILING - y, M.darkMetal, { seg: 6, shadow: false });
    });
    for (const s of [-1, 0, 1]) this.roomLight.lamp(room, x + s * r * stretch * 0.7, y - 0.1, z, '#ffd9b0', 2.6, { down: 0.35, reach: 5 });
  },

  // A glass globe on a thin cable from the ceiling: smooth all round, a bronze cap.
  pendantLamp(x, z, room, y = 1.98, r = 0.125) {
    const M = this.mats;
    this.mesh(new THREE.SphereGeometry(r, 56, 40), this.lampMat(room), x, y, z, { shadow: false });
    this.turned(x, y + r * 0.9, z, [[0, 0.075], [0.012, 0.075], [0.014, 0.05], [0.034, 0.036], [r * 0.46, 0.006], [r * 0.48, -0.004], [0, -0.004]], M.bronze, { seg: 40, shadow: false });
    this.cyl(x, (y + r + CEILING) / 2 + 0.03, z, 0.0032, 0.0032, CEILING - y - r - 0.06, M.darkMetal, { seg: 8, shadow: false });
    this.cyl(x, CEILING - 0.012, z, 0.05, 0.05, 0.024, M.bronze, { seg: 36, shadow: false });
    this.roomLight.lamp(room, x, y, z, '#ffd2a0', 1.5, { reach: 3.6 });
  },

  // A floor lamp: a tripod and a linen drum shade.
  make_candelabra(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const room = this.groupAt(x, z);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.4;
      this.pipe([[x + Math.cos(a) * 0.24, 0.01, z + Math.sin(a) * 0.24], [x + Math.cos(a) * 0.03, 1.32, z + Math.sin(a) * 0.03]], 0.012, M.walnut, { seg: 1 });
    }
    this.cyl(x, 1.34, z, 0.035, 0.035, 0.05, M.bronze, { seg: 20 });
    this.cyl(x, 1.44, z, 0.008, 0.008, 0.2, M.bronze, { seg: 10 });
    const shade = lathe([[0.17, 0.15], [0.205, -0.15], [0.2, -0.152], [0.165, 0.152]], 48);
    this.mesh(shade, this.lampMat(room), x, 1.55, z, { shadow: false });
    this.roomLight.lamp(room, x, 1.55, z, '#ffcf98', 2.1, { reach: 4 });
  },

  // ---- plants ----

  make_fern(it) {
    const [x, z] = this.center(it);
    const k = Math.round(it.x * 3 + it.y * 5) % 4;
    this.potted(x, z, ['pachira', 'anthurium', 'calathea', 'pachira'][k], [1.05, 0.86, 1.15, 0.9][k], Math.round(it.x * 13 + it.y * 7));
  },

  // A real plant in a pot of ours. kind: its name in the pack.
  potted(x, z, kind, s, seed, { y = 0, tall = 0 } = {}) {
    const M = this.mats;
    const r = rng(seed + 11);
    const pr = (0.17 + r() * 0.03) * (kind === 'anthurium' ? 1.15 : 1);
    const ph = tall || 0.3 + r() * 0.12;
    const mat = [M.ceramic, M.stoneware, M.terracotta, M.ceramic][Math.floor(r() * 4)];
    this.turned(x, y, z, [[0, 0], [pr * 0.74, 0], [pr * 0.8, 0.02], [pr * 0.97, ph * 0.75], [pr, ph], [pr * 0.93, ph + 0.004], [pr * 0.9, ph - 0.04], [0, ph - 0.045]], mat);
    this.cyl(x, y + ph - 0.045, z, pr * 0.9, pr * 0.9, 0.012, M.soil, { shadow: false, seg: 28 });
    this.put(kind, x, y + ph - 0.06, z, { s, ry: r() * TAU });
  },

  // ---- pictures ----

  framed(x, y, z, w, h, wall, map, { light = null } = {}) {
    const M = this.mats;
    const west = wall === 'west';
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.roomLight.light(new THREE.MeshStandardMaterial({ map, roughness: 0.8 })));
    art.rotation.y = west ? Math.PI / 2 : 0;
    art.position.set(x + (west ? 0.02 : 0), y, z + (west ? 0 : 0.02));
    art.userData.dynamic = true;
    art.receiveShadow = true;
    this.static.add(art);
    this.note(art);
    // four oak strips round it, a little deeper than the picture
    const f = 0.03;
    for (const [du, dv, su, sv] of [[0, h / 2 + f / 2, w + f * 2, f], [0, -h / 2 - f / 2, w + f * 2, f], [-w / 2 - f / 2, 0, f, h], [w / 2 + f / 2, 0, f, h]]) {
      if (west) this.box(x + 0.01, y + dv, z + du, 0.05, sv, su, M.oak, { radius: 0.004 });
      else this.box(x + du, y + dv, z + 0.01, su, sv, 0.05, M.oak, { radius: 0.004 });
    }
    if (light) this.box(x, y + h / 2 + 0.12, z + 0.08, w * 0.5, 0.02, 0.03, light, { shadow: false, radius: 0 });
  },

  painting(x, y, z, w, h, wall, seed) {
    this.framed(x, y, z, w, h, wall, this.canvasArt(w, h, seed));
    this.box(x + 0.14, y + h / 2 + 0.13, z, 0.05, 0.03, w * 0.45, this.mats.bronze, { radius: 0.01 });
  },

  wallArt(x, y, z, w, h, seed, light) {
    this.framed(x, y, z, w, h, 'north', this.canvasArt(w, h, seed), { light });
  },

  // An abstract painting: broad fields of thick paint, a few lines over them.
  canvasArt(w, h, seed) {
    const c = makeCanvas(640, Math.round((640 * h) / w));
    const g = c.getContext('2d');
    const r = rng(seed);
    const cw = c.width;
    const ch = c.height;
    const sets = [['#e8dfcf', '#c8553d', '#f0a35a', '#2d3a47', '#7f9c96', '#e0b44c'], ['#ece6da', '#30475e', '#8fa9b5', '#c9a27c', '#1f2a33', '#d5623c'], ['#efe7d8', '#5b6e4e', '#c5b27c', '#8a4b38', '#22302a', '#d9d2bf'], ['#e4dcd0', '#7a5c6e', '#d7a58f', '#39424e', '#b8c1bd', '#c8783c']];
    const pal = sets[Math.floor(r() * sets.length)];
    g.fillStyle = pal[0];
    g.fillRect(0, 0, cw, ch);
    for (let k = 0; k < 7; k++) {
      // a field, painted stroke by stroke
      const col = new THREE.Color(pal[1 + Math.floor(r() * 5)]);
      const x0 = r() * cw * 0.8;
      const y0 = r() * ch * 0.8;
      const fw = cw * (0.2 + r() * 0.45);
      const fh = ch * (0.16 + r() * 0.42);
      const a = (r() - 0.5) * 0.3;
      g.save();
      g.translate(x0 + fw / 2, y0 + fh / 2);
      g.rotate(a);
      for (let s = 0; s < 110; s++) {
        const t = 0.86 + r() * 0.26;
        g.globalAlpha = 0.5 + r() * 0.4;
        g.strokeStyle = `#${col.clone().multiplyScalar(t).getHexString()}`;
        g.lineWidth = 3 + r() * 9;
        g.lineCap = 'round';
        const y = -fh / 2 + (s / 110) * fh + (r() - 0.5) * 8;
        g.beginPath();
        g.moveTo(-fw / 2 + r() * 14, y);
        g.quadraticCurveTo(0, y + (r() - 0.5) * 12, fw / 2 - r() * 14, y + (r() - 0.5) * 6);
        g.stroke();
      }
      g.restore();
    }
    g.globalAlpha = 0.92;
    for (let k = 0; k < 3; k++) {
      g.strokeStyle = pal[3 + Math.floor(r() * 2)];
      g.lineWidth = 2 + r() * 6;
      g.beginPath();
      g.moveTo(r() * cw, r() * ch);
      g.bezierCurveTo(r() * cw, r() * ch, r() * cw, r() * ch, r() * cw, r() * ch);
      g.stroke();
    }
    // the canvas under the paint
    g.globalAlpha = 0.05;
    for (let y = 0; y < ch; y += 3) {
      g.fillStyle = y % 6 ? '#000000' : '#ffffff';
      g.fillRect(0, y, cw, 1);
    }
    g.globalAlpha = 1;
    return toTexture(c);
  },

  make_generic(it) {
    const [x, z] = this.center(it);
    this.box(x, 0.35, z, it.w * 0.9, 0.7, it.d * 0.9, this.mats.whitePlastic, { radius: 0.04 });
  },

  make_rug(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    if (it.data.runes) {
      // the server room's ring of light, on the floor round the AI core
      const ring = this.mesh(new THREE.RingGeometry(1.07, 1.12, 96), M.light('#57d6ff', 1.6), x, 0.006, z, { rx: -Math.PI / 2, shadow: false });
      ring.userData.dynamic = true;
      this.mesh(new THREE.RingGeometry(0.78, 1.02, 96), M.darkMetal, x, 0.005, z, { rx: -Math.PI / 2, shadow: false });
      return;
    }
    const colour = it.data.office !== undefined ? ['#a89c86', '#8f7a62', '#9aa19a', '#6f7b83', '#b7aa94'][it.data.office % 5] : it.data.grand ? '#a3937c' : '#7a6552';
    const mat = M.wool(colour);
    const shape = roundedBox(it.w, 0.016, it.d, 0.007, 1);
    shape.translate(x, 0.008, z);
    planarUV(shape, mat.userData.metres);
    areaUV(shape, 0, 0, W, H);
    const rug = this.mesh(shape, mat, 0, 0, 0, { shadow: false });
    rug.userData.rug = true;
    // a border woven in, and its fringe
    const edge = M.wool(`#${new THREE.Color(colour).multiplyScalar(0.55).getHexString()}`);
    for (const [bx, bz, bw, bd] of [[x, z - it.d / 2 + 0.11, it.w - 0.18, 0.035], [x, z + it.d / 2 - 0.11, it.w - 0.18, 0.035], [x - it.w / 2 + 0.11, z, 0.035, it.d - 0.18], [x + it.w / 2 - 0.11, z, 0.035, it.d - 0.18]]) this.box(bx, 0.0162, bz, bw, 0.002, bd, edge, { shadow: false, radius: 0 });
  },

  // ---- the office: desk, chair, bed, credenza, shelves ----

  make_desk(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const { office } = it.data;
    const look = this.lookOf[office] || { color: '#6aa9ff' };
    const room = `office${office}`;
    const top = 0.74;
    this.box(x, top, z, it.w, 0.032, it.d, M.deskTop, { radius: 0.008, grain: 'x' });
    this.box(x, top - 0.02, z, it.w - 0.06, 0.012, it.d - 0.06, M.darkMetal, { radius: 0 });
    // steel legs, a frame each side
    for (const s of [-1, 1]) {
      const lx = x + s * (it.w / 2 - 0.14);
      for (const dz of [-1, 1]) this.box(lx, (top - 0.026) / 2, z + dz * (it.d / 2 - 0.09), 0.05, top - 0.026, 0.028, M.darkMetal, { radius: 0.005 });
      this.box(lx, 0.014, z, 0.05, 0.028, it.d - 0.13, M.darkMetal, { radius: 0.005 });
    }
    this.box(x, top - 0.1, z - it.d / 2 + 0.11, it.w - 0.34, 0.1, 0.014, M.darkMetal, { radius: 0.004 });
    // the two screens on one arm
    const canvas = makeCanvas(1024, 576);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.22 });
    this.screens.push({ office, canvas, ctx: canvas.getContext('2d'), tex, mat, color: look.color, at: -1, status: '' });
    this.cyl(x, top + 0.024, z - it.d / 2 + 0.15, 0.085, 0.085, 0.016, M.darkMetal, { soft: 0.005, seg: 32 });
    this.cyl(x, top + 0.2, z - it.d / 2 + 0.15, 0.018, 0.018, 0.36, M.darkMetal, { seg: 16 });
    for (const [s, rot] of [[-1, 0.2], [1, -0.2]]) {
      this.pipe([[x, top + 0.34, z - it.d / 2 + 0.15], [x + s * 0.16, top + 0.345, z - it.d / 2 + 0.12], [x + s * 0.315, top + 0.35, z - it.d / 2 + 0.17]], 0.014, M.darkMetal, { seg: 12 });
      const g = this.piece(x + s * 0.318, z - it.d / 2 + 0.205, rot, top);
      this.box(0, 0.375, 0, 0.612, 0.352, 0.018, M.blackPlastic, { group: g, radius: 0.006 });
      this.box(0, 0.36, -0.02, 0.2, 0.16, 0.026, M.blackPlastic, { group: g, radius: 0.012 });
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.3375), s < 0 ? mat : this.editorScreen());
      face.position.set(0, 0.376, 0.0098);
      face.userData.dynamic = true;
      g.add(face);
      this.note(face);
      this.roomLight.lamp(`screen${office}`, x + s * 0.31, top + 0.36, z + 0.02, '#a9c8ff', 0.16, { reach: 1.7, bounce: 0.2 });
    }
    // a mat, keyboard, mouse, phone, a mug, a lamp
    this.box(x + 0.05, top + 0.0185, z + 0.2, 0.86, 0.004, 0.34, M.leatherBlack, { shadow: false, radius: 0.0015 });
    this.keyboard(x, top + 0.021, z + 0.205);
    this.mouse(x + 0.31, top + 0.021, z + 0.215);
    this.box(x - 0.6, top + 0.022, z + 0.2, 0.073, 0.0085, 0.15, M.darkMetal, { rotY: 0.18, radius: 0.004 });
    this.box(x - 0.6, top + 0.0266, z + 0.2, 0.068, 0.001, 0.144, M.screenOff, { rotY: 0.18, shadow: false, radius: 0 });
    this.mug(x + 0.6, top + 0.016, z + 0.02, office);
    this.put('desk-lamp', x - it.w / 2 + 0.17, top + 0.015, z - 0.2, { s: 0.56, ry: 0.9, lamp: room });
    this.roomLight.lamp(room, x - it.w / 2 + 0.38, top + 0.42, z - 0.02, '#ffd6a3', 0.75, { down: 0.6, reach: 2.2 });
    const r = rng(500 + office);
    this.put('pens', x + 0.68, top + 0.016, z - 0.22, { ry: r() * 6 });
    this.pencils(x + 0.68, top + 0.02, z - 0.22, r);
    if (office % 2) this.put('notebook', x - 0.33, top + 0.016, z + 0.22, { ry: 0.25 + r() * 0.2 });
    else this.papers(x - 0.36, top + 0.017, z + 0.2, r);
    if (office % 3 === 0) this.put('haworthia', x + 0.42, top + 0.016, z - 0.24, { s: 0.5 });
    if (office % 3 === 1) this.put('camera', x + 0.42, top + 0.016, z - 0.22, { ry: -0.5 });
    if (office % 3 === 2) this.put('apple', x + 0.44, top + 0.016, z - 0.1, { s: 0.82, ry: 2 });
  },

  keyboard(x, y, z) {
    const M = this.mats;
    this.box(x, y + 0.006, z, 0.36, 0.011, 0.125, M.steel, { radius: 0.004, shadow: false });
    if (!this.keysGeo) {
      // every key of it, once (then again for each desk)
      const list = [];
      const rows = [[14, 0], [13, 0.009], [12, 0.013], [11, 0.022], [8, 0]];
      rows.forEach(([n, off], row) => {
        for (let k = 0; k < n; k++) {
          const wide = row === 4 && k === 3;
          const w = row === 4 ? (wide ? 0.128 : 0.026) : 0.0205;
          const x0 = -0.168 + off + (row === 4 ? (k < 3 ? k * 0.0295 : k === 3 ? 0.0905 : 0.2205 + (k - 4) * 0.0295) : k * 0.0242);
          list.push([x0 + w / 2, -0.046 + row * 0.0235, w, 0.0195]);
        }
      });
      this.keysGeo = list;
    }
    for (const [kx, kz, w, d] of this.keysGeo) this.box(x + kx, y + 0.0145, z + kz, w, 0.006, d, M.blackPlastic, { radius: 0, shadow: false });
  },

  mouse(x, y, z) {
    const g = new THREE.SphereGeometry(1, 24, 14, 0, TAU, 0, Math.PI / 2);
    g.scale(0.031, 0.03, 0.055);
    this.mesh(g, this.mats.whitePlastic, x, y, z, { ry: -0.12, shadow: false });
  },

  // A mug with its handle, sometimes full.
  mug(x, y, z, seed = 0, { full = true, s = 1 } = {}) {
    const M = this.mats;
    const mat = [M.ceramic, M.stoneware, M.paint('#a9583d', { roughness: 0.35 }), M.paint('#2f4a55', { roughness: 0.35 })][seed % 4];
    const h = 0.092 * s;
    const r = 0.041 * s;
    this.turned(x, y, z, [[0, 0], [r * 0.86, 0], [r * 0.95, 0.004], [r, h * 0.5], [r, h - 0.002], [r - 0.002, h], [r - 0.0045, h - 0.002], [r - 0.005, 0.01], [0, 0.009]], mat, { seg: 32 });
    this.mesh(new THREE.TorusGeometry(0.026 * s, 0.0052 * s, 8, 24, Math.PI * 1.15), mat, x + Math.cos(seed) * r * 0.93, y + h * 0.5, z - Math.sin(seed) * r * 0.93, { ry: seed, rz: -Math.PI * 0.575 });
    if (full) this.cyl(x, y + h * 0.82, z, r - 0.005, r - 0.005, 0.001, M.coffee, { seg: 24, shadow: false });
  },

  pencils(x, y, z, r) {
    const M = this.mats;
    for (let k = 0; k < 6; k++) {
      const a = r() * TAU;
      const mat = [M.paint('#d9a72e'), M.blackPlastic, M.paint('#b03a2e'), M.oak][k % 4];
      this.pipe([[x - Math.cos(a) * 0.016, y + 0.004, z - Math.sin(a) * 0.016], [x + Math.cos(a) * 0.034, y + 0.15 + r() * 0.03, z + Math.sin(a) * 0.034]], 0.0036, mat, { seg: 1, sides: 6 });
    }
  },

  papers(x, y, z, r) {
    for (let k = 0; k < 4; k++) this.box(x + (r() - 0.5) * 0.02, y + k * 0.0012, z + (r() - 0.5) * 0.02, 0.21, 0.001, 0.297, this.mats.paper, { shadow: false, rotY: 0.12 + r() * 0.12, radius: 0 });
  },

  // Bright code on the second screen (one picture for everybody).
  editorScreen() {
    if (this.editorMat) return this.editorMat;
    const canvas = makeCanvas(1024, 576);
    const g = canvas.getContext('2d');
    g.scale(2, 2);
    g.fillStyle = '#141824';
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#1c2232';
    g.fillRect(0, 0, 512, 24);
    g.fillRect(0, 24, 96, 264);
    g.font = '10px ui-monospace, Menlo, Consolas, monospace';
    g.fillStyle = '#92b7ff';
    g.fillText('HQ', 12, 16);
    g.fillText('scene.js', 112, 16);
    g.fillStyle = '#9aa4bd';
    ['src/', '  sky.js', '  city.js', '  rooms.js', '  people.js', 'tests/', '  rooms.test', 'package.json'].forEach((line, i) => g.fillText(line, 10, 44 + i * 15));
    const lines = [['#b2a1ff', 'import { Scene } from "three"'], ['#7bd5e7', 'const hq = new Scene({ rooms: 14 })'], ['#6b7690', '// the morning light comes in from the east'], ['#9ec2ff', 'export function sunrise(hour) {'], ['#dce4ed', '  const sun = hq.light(hour * 15)'], ['#ffb68f', '  hq.add(sun, { shadows: true })'], ['#dce4ed', '  for (const room of hq.rooms) {'], ['#8ad6b8', "    room.lamps.fade(sun.up ? 0 : 1, '2s')"], ['#dce4ed', '  }'], ['#dce4ed', '  return hq'], ['#9ec2ff', '}'], ['#6b7690', ''], ['#8ad6b8', 'sunrise(new Date().getHours())']];
    lines.forEach(([color, line], i) => {
      g.fillStyle = '#4d5670';
      g.fillText(String(i + 1).padStart(2), 106, 46 + i * 17);
      g.fillStyle = color;
      g.fillText(line, 130, 46 + i * 17);
    });
    g.fillStyle = '#2f4a80';
    g.fillRect(0, 274, 512, 14);
    g.fillStyle = '#dfe7ff';
    g.fillText('main   ✓ 214 tests', 10, 284);
    const t = toTexture(canvas);
    this.editorMat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 1, roughness: 0.22 });
    return this.editorMat;
  },

  // the office chair (the 2.5D hall's stool, where the agent sits at its desk)
  make_stool(it) {
    const [x, z] = this.center(it);
    this.chair(x, z, 'up', 'office');
  },

  chair(x, z, face, kind) {
    const M = this.mats;
    if (kind === 'office') return this.taskChair(x, z, face);
    if (kind === 'read') {
      const [fx, fz] = FACE[face] || FACE.down;
      this.put('dining-chair', x - fx * 0.04, 0, z - fz * 0.04, { ry: Math.atan2(fx, fz), s: 0.97 });
      return;
    }
    // a moulded shell on a slim frame (the café, the long table, the meeting room)
    const g = this.piece(x, z, face);
    const G = { group: g };
    const meeting = kind === 'meeting';
    const shell = meeting ? M.leatherTan : M.paint('#d9d3c6', { roughness: 0.55 });
    if (!this.shellGeo) {
      const geo = new THREE.PlaneGeometry(1, 1, 16, 22);
      const pos = geo.attributes.position;
      const line = new THREE.CatmullRomCurve3([[0, 0.455, 0.23], [0, 0.452, 0.12], [0, 0.44, -0.02], [0, 0.452, -0.13], [0, 0.52, -0.21], [0, 0.66, -0.245], [0, 0.79, -0.275], [0, 0.845, -0.29]].map((p) => new THREE.Vector3(...p)));
      const p = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) * 2;
        const v = 0.5 - pos.getY(i);
        line.getPointAt(1 - (1 - v), p);
        const wide = 0.225 - 0.03 * v - 0.055 * Math.max(0, v - 0.75) * 4 * Math.abs(u) ** 2 - 0.03 * Math.max(0, 0.12 - v) * 8;
        const curl = Math.abs(u) ** 2.6;
        pos.setXYZ(i, u * wide, p.y + curl * (v < 0.5 ? 0.045 : 0.01), p.z + curl * (v > 0.45 ? 0.075 : 0));
      }
      // (the plane's front is the side you sit on)
      const turn = geo.index.array;
      for (let i = 0; i < turn.length; i += 3) [turn[i], turn[i + 1]] = [turn[i + 1], turn[i]];
      geo.computeVertexNormals();
      this.shellGeo = geo;
      this.shellBack = geo.clone();
      const bp = this.shellBack.attributes.position;
      const bn = this.shellBack.attributes.normal;
      for (let i = 0; i < bp.count; i++) bp.setXYZ(i, bp.getX(i) - bn.getX(i) * 0.014, bp.getY(i) - bn.getY(i) * 0.014, bp.getZ(i) - bn.getZ(i) * 0.014);
      const idx = this.shellBack.index.array;
      for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
      this.shellBack.computeVertexNormals();
    }
    this.mesh(this.shellGeo.clone(), shell, 0, 0, 0, G);
    this.mesh(this.shellBack.clone(), meeting ? M.blackPlastic : shell, 0, 0, 0, G);
    if (meeting) {
      // on wheels
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + Math.PI / 4;
        this.pipe([[0, 0.12, -0.02], [Math.sin(a) * 0.16, 0.1, Math.cos(a) * 0.16 - 0.02], [Math.sin(a) * 0.29, 0.062, Math.cos(a) * 0.29 - 0.02]], 0.014, M.alu, { ...G, seg: 6 });
        this.mesh(new THREE.TorusGeometry(0.02, 0.011, 8, 16), M.rubber, Math.sin(a) * 0.29, 0.031, Math.cos(a) * 0.29 - 0.02, { ...G, ry: a });
      }
      this.cyl(0, 0.28, -0.02, 0.022, 0.026, 0.32, M.alu, { ...G, seg: 20 });
    } else {
      for (const [dx, dz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) this.pipe([[dx * 0.13, 0.435, dz * 0.12 - 0.01], [dx * 0.22, 0.004, dz * 0.22 - 0.02]], 0.0115, M.oak, { ...G, seg: 1 });
      this.pipe([[-0.17, 0.25, 0.155], [0.17, 0.25, -0.18]], 0.004, M.darkMetal, { ...G, seg: 1 });
      this.pipe([[0.17, 0.25, 0.155], [-0.17, 0.25, -0.18]], 0.004, M.darkMetal, { ...G, seg: 1 });
    }
  },

  // The desk chair: five legs on castors, a cushioned seat, a mesh back in a frame, arm rests.
  taskChair(x, z, face) {
    const M = this.mats;
    const g = this.piece(x, z, face);
    const G = { group: g };
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU + 0.3;
      this.pipe([[Math.sin(a) * 0.03, 0.118, Math.cos(a) * 0.03], [Math.sin(a) * 0.17, 0.095, Math.cos(a) * 0.17], [Math.sin(a) * 0.295, 0.066, Math.cos(a) * 0.295]], 0.0165, M.blackPlastic, { ...G, seg: 8 });
      for (const s of [-1, 1]) this.mesh(new THREE.TorusGeometry(0.018, 0.0105, 8, 18), M.rubber, Math.sin(a) * 0.295 + Math.cos(a) * s * 0.014, 0.029, Math.cos(a) * 0.295 - Math.sin(a) * s * 0.014, { ...G, ry: a + Math.PI / 2 });
    }
    this.cyl(0, 0.2, 0, 0.03, 0.034, 0.18, M.blackPlastic, { ...G, seg: 20 });
    this.cyl(0, 0.33, 0, 0.016, 0.016, 0.16, M.chrome, { ...G, seg: 16 });
    this.box(0, 0.405, -0.01, 0.2, 0.05, 0.26, M.blackPlastic, { ...G, radius: 0.018 });
    // the seat: a cushion, its front edge falling away
    const seat = cushion(0.5, 0.1, 0.48, { full: 0.55, seed: 9, square: 0.3 });
    const pos = seat.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getZ(i) > 0.14) pos.setY(i, pos.getY(i) - (pos.getZ(i) - 0.14) ** 2 * 2.6);
    seat.computeVertexNormals();
    this.mesh(solidUV(seat, M.cord.userData.metres, 'z'), M.cord, 0, 0.455, 0.015, G);
    // the back: a curved frame with a mesh in it
    const back = new THREE.Group();
    back.position.set(0, 0.52, -0.2);
    back.rotation.x = -0.1;
    g.add(back);
    const B = { group: back };
    const w = 0.225;
    const at = (u, v) => [u * w * (1 - 0.12 * v * v), v * 0.56, 0.055 * u * u - 0.035 * Math.sin(v * Math.PI) - 0.02];
    this.pipe([at(-0.82, 0), at(-1, 0.18), at(-1, 0.6), at(-0.9, 0.95), at(-0.55, 1.02), at(0, 1.03), at(0.55, 1.02), at(0.9, 0.95), at(1, 0.6), at(1, 0.18), at(0.82, 0), at(0, -0.02)], 0.0125, M.blackPlastic, { ...B, seg: 72, closed: true });
    const net = new THREE.PlaneGeometry(1, 1, 10, 12);
    const np = net.attributes.position;
    for (let i = 0; i < np.count; i++) np.setXYZ(i, ...at(np.getX(i) * 1.94, np.getY(i) * 0.98 + 0.505));
    net.computeVertexNormals();
    this.netMat ||= (() => {
      const c = makeCanvas(64);
      const cg = c.getContext('2d');
      cg.fillStyle = '#ffffff';
      cg.fillRect(0, 0, 64, 64);
      cg.globalCompositeOperation = 'destination-out';
      for (const [cx, cy] of [[16, 16], [48, 48], [16, 48], [48, 16]]) {
        cg.beginPath();
        cg.ellipse(cx, cy, 10, 8, 0, 0, TAU);
        cg.fill();
      }
      return this.roomLight.light(new THREE.MeshStandardMaterial({ color: '#23272c', map: toTexture(c, { repeat: [46, 56] }), transparent: true, opacity: 0.96, side: THREE.DoubleSide, roughness: 0.8, depthWrite: false }));
    })();
    this.mesh(net, this.netMat, 0, 0, 0, { ...B, shadow: false });
    // the spine, the lumbar support, the arms
    this.pipe([[0, -0.12, 0.02], [0, 0.02, -0.075], [0, 0.3, -0.085], [0, 0.5, -0.065]], 0.019, M.blackPlastic, { ...B, seg: 20 });
    this.box(0, 0.2, -0.052, 0.3, 0.055, 0.02, M.blackPlastic, { ...B, radius: 0.009 });
    for (const s of [-1, 1]) {
      this.pipe([[s * 0.12, 0.415, 0], [s * 0.27, 0.43, -0.01], [s * 0.285, 0.55, -0.02], [s * 0.285, 0.645, -0.01]], 0.0155, M.blackPlastic, { ...G, seg: 16 });
      this.box(s * 0.28, 0.66, 0.02, 0.075, 0.028, 0.235, M.rubber, { ...G, radius: 0.013 });
    }
  },

  // the agent's rest: a day bed with a duvet and pillows (the 2.5D hall's bed)
  make_bed(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const o = it.data.office;
    const head = z - it.d / 2;
    // a walnut platform on a set-back base, a padded headboard at the window
    this.box(x, 0.14, z, it.w - 0.1, 0.1, it.d - 0.02, M.walnut, { radius: 0.012, grain: 'z' });
    this.box(x, 0.05, z, it.w - 0.4, 0.1, it.d - 0.3, M.blackPlastic, { radius: 0 });
    for (const s of [-1, 0, 1]) this.mesh(solidUV(cushion(0.48, 0.09, 0.62, { full: 0.7, seed: 20 + s + o }), M.sofa.userData.metres, 'z'), M.sofa, x + s * 0.485, 0.47, head + 0.055, { rx: Math.PI / 2 });
    const mattress = roundedBox(it.w - 0.2, 0.19, it.d - 0.2, 0.05, 4);
    this.mesh(solidUV(mattress, M.linen.userData.metres, 'z'), M.linen, x, 0.285, z + 0.06);
    // the duvet, thrown back a little, and the throw in the room's colour at its foot
    const duvet = drape(it.w - 0.22, it.d - 0.72, { hang: 0.15, folds: 0.034, seed: 31 + o, seg: 48, thick: 0.045 });
    this.mesh(this.clothUV(duvet, M.bed), M.bed, x, 0.375, z + 0.32);
    const accent = M.cloth(['#7d5a45', '#4d5f63', '#8a7652', '#5b6a55', '#6d5564'][o % 5]);
    const fold = this.mesh(solidUV(roundedBox(it.w - 0.18, 0.05, 0.24, 0.022, 3), M.bed.userData.metres, 'x'), M.bed, x, 0.415, z - 0.3);
    fold.rotation.x = 0.05;
    const throw_ = drape(it.w - 0.2, 0.5, { hang: 0.24, folds: 0.03, seed: 77 + o, seg: 48, thick: 0.02 });
    accent.side = THREE.DoubleSide;
    this.mesh(this.clothUV(throw_, accent), accent, x, 0.425, z + it.d / 2 - 0.46);
    for (const [dx, w, mat, tilt, y] of [[-0.36, 0.62, M.bed, 0.42, 0.47], [0.36, 0.62, M.bed, 0.4, 0.47], [0.02, 0.44, accent, 0.62, 0.52]]) {
      const p = cushion(w, mat === accent ? 0.15 : 0.17, 0.42, { full: 0.92, seed: Math.round(dx * 100) + o * 3 + 50 });
      this.mesh(solidUV(p, mat.userData.metres), mat, x + dx, y, head + (mat === accent ? 0.42 : 0.29), { rx: tilt, ry: dx * 0.12 });
    }
  },

  clothUV(geo, mat) {
    const uv = geo.attributes.uv;
    geo.computeBoundingBox();
    const s = geo.parameters || { width: 1, height: 1 };
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * s.width) / mat.userData.metres, (uv.getY(i) * s.height) / mat.userData.metres);
    return geo;
  },

  make_chest(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    if (it.data.gold) {
      // the treasury's safes
      this.box(x, 0.45, z, it.w, 0.9, it.d, M.darkMetal, { radius: 0.03 });
      this.box(x, 0.46, z + it.d / 2 + 0.008, it.w - 0.12, 0.76, 0.03, M.steel, { radius: 0.012 });
      const dial = this.cyl(x - 0.16, 0.52, z + it.d / 2 + 0.045, 0.065, 0.075, 0.05, M.chrome, { seg: 48 });
      dial.rotation.x = Math.PI / 2;
      // the wheel
      this.mesh(new THREE.TorusGeometry(0.1, 0.011, 10, 40), M.bronze, x + 0.18, 0.5, z + it.d / 2 + 0.085);
      for (let k = 0; k < 3; k++) this.box(x + 0.18, 0.5, z + it.d / 2 + 0.085, 0.2, 0.014, 0.014, M.bronze, { rotZ: (k / 3) * Math.PI, radius: 0.005 });
      for (const dy of [0.2, 0.72]) this.cyl(x + it.w / 2 - 0.035, dy, z + it.d / 2 + 0.02, 0.02, 0.02, 0.13, M.chrome, { seg: 16 });
      return;
    }
    // the credenza: walnut, sliding slatted doors
    const c = propSize('cabinet');
    this.put('cabinet', x, 0, z + 0.02, { sx: 1.18 / c.w, sy: 0.585 / c.h, sz: 0.5 / c.d });
    const r = rng(it.data.office * 31 + 7);
    const top = 0.585;
    if (it.data.office % 2) this.put('frame', x - 0.36, top, z - 0.02, { ry: -1.2 + r() * 0.3 });
    else this.put(['vase-a', 'vase-d', 'vase-b'][it.data.office % 3], x - 0.38, top, z, { ry: r() * 6 });
    for (let k = 0; k < 3; k++) this.box(x - 0.08 + r() * 0.02, top + 0.013 + k * 0.026, z + 0.02, 0.17, 0.024, 0.235, M.paint(['#7a3b30', '#39566b', '#d8cfbc', '#5b6a4d'][(k + it.data.office) % 4], { roughness: 0.7 }), { radius: 0.003, rotY: r() * 0.3 - 0.1 });
  },

  // Shelves with real books on them, and things between the books.
  make_bookshelf(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const tall = Boolean(it.data.tall);
    const h = tall ? 2.7 : 2.05;
    const alongX = it.face !== 'x';
    const len = alongX ? it.w : it.d;
    const depth = Math.min(it.w, it.d) * (tall ? 0.9 : 0.72);
    const wood = tall ? M.walnut : M.oak;
    const g = this.piece(x, z, alongX ? 0 : Math.PI / 2);
    const G = { group: g };
    const seed = it.data.seed || 0;
    const r = rng(900 + seed * 17);
    this.box(0, h / 2, -depth / 2 + 0.008, len, h, 0.014, wood, { ...G, radius: 0, grain: 'y' });
    const bays = Math.max(1, Math.round(len / 0.95));
    for (let b = 0; b <= bays; b++) this.box(-len / 2 + 0.014 + (b * (len - 0.028)) / bays, h / 2, 0, 0.026, h, depth, wood, { ...G, radius: 0.003, grain: 'y' });
    const rows = tall ? 7 : 5;
    const gap = (h - 0.09) / rows;
    for (let k = 0; k <= rows; k++) this.box(0, 0.055 + k * gap, 0, len - 0.02, 0.026, depth - 0.01, wood, { ...G, radius: 0.003, grain: 'x' });
    const bw = (len - 0.028) / bays - 0.03;
    for (let b = 0; b < bays; b++) {
      for (let k = 0; k < rows; k++) {
        const x0 = -len / 2 + 0.03 + (b * (len - 0.028)) / bays;
        const y0 = 0.07 + k * gap;
        const roll = r();
        // (some shelves are half books and half something else)
        const fill = tall ? 0.93 + r() * 0.06 : roll < 0.3 ? 0.45 + r() * 0.2 : 0.7 + r() * 0.28;
        const row = bookRow(bw, gap - 0.05, depth, r, { fill });
        this.mesh(row, this.books, x0, y0, 0, { ...G, shadow: false });
        const left = bw * (1 - fill);
        if (left > 0.16) {
          const at = new THREE.Vector3(x0 + bw - left / 2, y0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y).add(new THREE.Vector3(x, 0, z));
          const pick = ['vase-a', 'cat', 'vase-c', 'haworthia', 'vase-d', 'vase-b', 'camera', 'bowl'][Math.floor(r() * 8)];
          const size = Math.min(1.05, (gap - 0.06) / propSize(pick).h, (left - 0.02) / propSize(pick).w);
          this.put(pick, at.x, at.y, at.z, { s: size, ry: g.rotation.y + (r() - 0.5) });
        }
      }
    }
    if (!tall) this.put(['bust', 'vase-b', 'cat', 'whale', 'vase-a'][seed % 5], x - len * 0.3, h + 0.0, z, { s: [0.62, 1.2, 1.1, 0.32, 1][seed % 5], ry: 0.3 });
  },

  make_ladder(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    for (const dx of [-0.21, 0.21]) this.pipe([[x + dx, 0.02, z + 0.28], [x + dx, 2.62, z - 0.16]], 0.017, M.walnut, { seg: 1 });
    for (let k = 0; k < 8; k++) this.box(x, 0.3 + k * 0.3, z + 0.235 - k * 0.0508, 0.42, 0.022, 0.075, M.walnut, { radius: 0.006, grain: 'x' });
    this.pipe([[x - 2.9, 2.66, z - 0.17], [x + 2.7, 2.66, z - 0.17]], 0.012, M.bronze, { seg: 1 });
  },

  make_readingdesk(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.745, z, it.w, 0.036, it.d, M.walnut, { radius: 0.008, grain: 'x' });
    this.box(x, 0.765, z + 0.04, it.w - 0.34, 0.003, it.d - 0.3, M.paint('#2f4a3a', { roughness: 0.85 }), { radius: 0, shadow: false });
    this.box(x, 0.69, z, it.w - 0.2, 0.08, it.d - 0.16, M.walnut, { radius: 0.004, grain: 'x' });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.turned(x + dx * (it.w / 2 - 0.09), 0, z + dz * (it.d / 2 - 0.09), [[0, 0], [0.018, 0], [0.022, 0.05], [0.03, 0.4], [0.034, 0.65], [0.034, 0.73]], M.walnut, { seg: 20 });
    // two banker's lamps with green glass, an open book, a pile
    for (const s of [-1, 1]) {
      const lx = x + s * 0.42;
      const lz = z - 0.24;
      this.cyl(lx, 0.774, lz, 0.075, 0.08, 0.02, M.bronze, { seg: 32 });
      this.pipe([[lx, 0.78, lz], [lx, 1.0, lz], [lx, 1.08, lz + 0.03]], 0.008, M.bronze, { seg: 10 });
      const shade = new THREE.CylinderGeometry(0.062, 0.062, 0.24, 28, 1, true, Math.PI, Math.PI);
      shade.rotateZ(Math.PI / 2);
      shade.rotateX(-0.25);
      this.shadeGreen ||= this.roomLight.light(new THREE.MeshStandardMaterial({ color: '#0f5a38', roughness: 0.12, side: THREE.DoubleSide, emissive: '#1c8a55', emissiveIntensity: 0.12 }));
      this.mesh(shade, this.shadeGreen, lx, 1.085, lz + 0.03);
      this.box(lx, 1.065, lz + 0.035, 0.17, 0.018, 0.03, this.lampMat('library'), { shadow: false, radius: 0 });
      this.roomLight.lamp('library', lx, 1.0, lz + 0.06, '#ffd9a0', 1.1, { down: 0.55, reach: 2.6 });
    }
    this.openBook(x - 0.42, 0.768, z + 0.14, 0.1);
    this.openBook(x + 0.44, 0.768, z + 0.16, -0.12);
    const r = rng(61);
    for (let k = 0; k < 4; k++) this.box(x + 0.02 + r() * 0.02, 0.785 + k * 0.032, z - 0.16, 0.2 - k * 0.012, 0.03, 0.27 - k * 0.012, M.paint(['#5a2f2a', '#28405a', '#4a5a3c', '#8a6a34'][k], { roughness: 0.7 }), { radius: 0.004, rotY: r() * 0.5 });
  },

  openBook(x, y, z, ry) {
    const M = this.mats;
    const g = this.piece(x, z, ry, y);
    this.box(0, 0.003, 0, 0.33, 0.005, 0.24, M.paint('#5a2f2a', { roughness: 0.7 }), { group: g, radius: 0.002 });
    if (!this.pageMat) {
      const c = makeCanvas(256, 360);
      const cg = c.getContext('2d');
      cg.fillStyle = '#f1ebdc';
      cg.fillRect(0, 0, 256, 360);
      cg.fillStyle = 'rgba(40,34,28,0.75)';
      const r = rng(8);
      for (let k = 0; k < 26; k++) {
        let px = 26;
        while (px < 225) {
          const w = 6 + r() * 20;
          if (px + w > 230) break;
          cg.fillRect(px, 28 + k * 12, w, 3.4);
          px += w + 5;
        }
      }
      this.pageMat = this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.9, side: THREE.DoubleSide }));
    }
    for (const s of [-1, 1]) {
      const page = new THREE.PlaneGeometry(0.155, 0.225, 10, 1);
      page.rotateX(-Math.PI / 2);
      const p = page.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = (p.getX(i) / 0.155 + 0.5) * (s > 0 ? 1 : 1);
        const t = s > 0 ? u : 1 - u;
        p.setY(i, 0.006 + Math.sin(Math.min(1, t * 1.6) * Math.PI) * 0.012 + (1 - t) * 0.002);
      }
      page.computeVertexNormals();
      this.mesh(page, this.pageMat, s * 0.079, 0, 0, { group: g, shadow: false });
    }
  },

  make_globe(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU;
      this.pipe([[x + Math.cos(a) * 0.22, 0, z + Math.sin(a) * 0.22], [x + Math.cos(a) * 0.12, 0.3, z + Math.sin(a) * 0.12], [x + Math.cos(a) * 0.27, 0.72, z + Math.sin(a) * 0.27]], 0.014, M.walnut, { seg: 12 });
    }
    this.mesh(new THREE.TorusGeometry(0.29, 0.016, 10, 64), M.walnut, x, 0.74, z, { rx: Math.PI / 2 });
    const c = makeCanvas(1024, 512);
    const g = c.getContext('2d');
    const r = rng(9);
    // an old map's globe: parchment seas, lands with darker coasts, meridians
    g.fillStyle = '#c8b58c';
    g.fillRect(0, 0, 1024, 512);
    const lands = [[230, 170, 120, 80], [300, 330, 60, 100], [520, 180, 80, 60], [560, 300, 75, 95], [720, 170, 170, 85], [850, 350, 62, 42], [500, 480, 300, 26]];
    for (const [lx, ly, lw, lh] of lands) {
      for (const [grow, col] of [[7, '#7b6238'], [0, '#a98b52']]) {
        g.fillStyle = col;
        g.beginPath();
        const rr = rng(lx);
        for (let k = 0; k <= 40; k++) {
          const a = (k / 40) * TAU;
          const f = 0.72 + rr() * 0.42;
          const px = lx + Math.cos(a) * (lw * f + grow);
          const py = ly + Math.sin(a) * (lh * f + grow);
          if (k) g.lineTo(px, py);
          else g.moveTo(px, py);
        }
        g.fill();
      }
    }
    g.strokeStyle = 'rgba(90,65,30,0.45)';
    for (let k = 0; k < 24; k++) g.strokeRect((k * 1024) / 24, -2, 0.01, 520);
    for (let k = 1; k < 12; k++) g.strokeRect(-2, (k * 512) / 12, 1030, 0.01);
    for (let k = 0; k < 3000; k++) {
      g.fillStyle = `rgba(60,40,20,${r() * 0.12})`;
      g.fillRect(r() * 1024, r() * 512, 2, 2);
    }
    const ball = this.mesh(new THREE.SphereGeometry(0.255, 64, 40), this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.36 })), x, 0.76, z, { rz: 0.41 });
    ball.userData.dynamic = true;
    this.globe = ball;
    this.mesh(new THREE.TorusGeometry(0.275, 0.006, 8, 72), M.bronze, x, 0.76, z, { rz: 0.41 });
  },

  // a pedestal with a hologram of an open book (the library's catalogue)
  make_floatingbook(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.turned(x, 0, z, [[0, 0], [0.2, 0], [0.2, 0.03], [0.14, 0.06], [0.11, 0.5], [0.14, 0.92], [0.2, 0.96], [0.2, 1.0], [0, 1.0]], M.darkMarble, { seg: 56 });
    this.mesh(new THREE.RingGeometry(0.11, 0.17, 64), M.light('#7fe3c4', 1.8), x, 1.003, z, { rx: -Math.PI / 2, shadow: false });
    const holo = new THREE.Group();
    this.holoMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vUv; varying vec3 vP; void main() { vUv = uv; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `uniform float uTime; varying vec2 vUv; varying vec3 vP;
        float h( vec2 p ) { return fract( sin( dot( p, vec2( 12.98, 78.23 ) ) ) * 43758.5 ); }
        void main() {
          vec2 g = vec2( vUv.x * 14.0, vUv.y * 13.0 ); vec2 id = floor( g ); vec2 f = fract( g );
          float line = step( 0.35, f.y ) * step( f.y, 0.62 ) * step( 0.12, vUv.x ) * step( vUv.x, 0.9 ) * step( 0.08, vUv.y ) * step( vUv.y, 0.93 ) * step( 0.22, h( id ) );
          float edge = smoothstep( 0.03, 0.0, min( min( vUv.x, 1.0 - vUv.x ), min( vUv.y, 1.0 - vUv.y ) ) );
          float scan = 0.75 + 0.25 * sin( vUv.y * 140.0 - uTime * 6.0 );
          float a = ( 0.10 + line * 0.55 + edge * 0.7 ) * scan * ( 0.9 + 0.1 * sin( uTime * 17.0 ) );
          gl_FragColor = vec4( vec3( 0.42, 1.0, 0.82 ) * a, a );
        }`,
    });
    for (const s of [-1, 1]) {
      const page = new THREE.PlaneGeometry(0.3, 0.42, 12, 1);
      const p = page.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const t = (p.getX(i) + 0.15) / 0.3;
        const u = s > 0 ? t : 1 - t;
        p.setZ(i, Math.sin(u * Math.PI) * 0.03 + u * 0.05);
      }
      const m = new THREE.Mesh(page, this.holoMat);
      m.position.x = s * 0.15;
      holo.add(m);
      this.note(m);
    }
    holo.position.set(x, 1.42, z);
    holo.rotation.set(-0.35, -Math.PI / 4, 0);
    this.scene.add(holo);
    this.holo = holo;
    this.roomLight.lamp('holo', x, 1.4, z, '#7fe3c4', 0.5, { reach: 2.2 });
  },

  // ---- the lobby ----

  // the modern fireplace, set in a tall dark marble breast
  make_fireplace(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = it.d + 0.9;
    // the breast, open in the middle
    const front = x + 0.2;
    const open = [0.34, 0.92]; // from, to
    this.box(x - 0.02, open[0] / 2, z, 0.44, open[0], w, M.darkMarble, { radius: 0.004, grain: 'z' });
    this.box(x - 0.02, (open[1] + OUTER_H) / 2, z, 0.44, OUTER_H - open[1], w, M.darkMarble, { radius: 0.004, grain: 'z' });
    for (const s of [-1, 1]) this.box(x - 0.02, (open[0] + open[1]) / 2, z + s * (w / 2 - 0.13), 0.44, open[1] - open[0], 0.26, M.darkMarble, { radius: 0.004 });
    this.box(x - 0.2, (open[0] + open[1]) / 2, z, 0.06, open[1] - open[0], w - 0.5, M.section, { radius: 0 });
    this.box(x + 0.02, open[0] + 0.012, z, 0.36, 0.02, w - 0.52, M.section, { radius: 0 });
    this.box(x + 0.27, 0.14, z, 0.36, 0.28, w + 0.3, M.travertine, { radius: 0.008, grain: 'z' });
    // logs, and flames that move (the shader draws them)
    const r = rng(15);
    const bark = M.paint('#2a1b12', { roughness: 0.95 });
    for (let k = 0; k < 7; k++) {
      const lz = z + (r() - 0.5) * (w - 1.1);
      this.pipe([[x - 0.06 + r() * 0.1, open[0] + 0.05 + (k % 3) * 0.045, lz - 0.2], [x - 0.02 + r() * 0.08, open[0] + 0.06 + (k % 3) * 0.05, lz + 0.2]], 0.036 + r() * 0.012, bark, { seg: 2, sides: 9 });
    }
    this.fireMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOn: { value: 1 }, uSeed: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `uniform float uTime; uniform float uOn; varying vec2 vUv;
        float h( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
        float n( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1.0, 0.0 ) ), f.x ), mix( h( i + vec2( 0.0, 1.0 ) ), h( i + 1.0 ), f.x ), f.y ); }
        void main() {
          vec2 p = vec2( vUv.x * 9.0, vUv.y * 2.4 );
          float f = n( p * 1.1 - vec2( 0.0, uTime * 2.3 ) ) * 0.6 + n( p * 2.7 - vec2( uTime * 0.3, uTime * 3.9 ) ) * 0.3 + n( p * 6.0 - vec2( 0.0, uTime * 5.5 ) ) * 0.12;
          float side = smoothstep( 0.0, 0.14, vUv.x ) * smoothstep( 1.0, 0.86, vUv.x );
          float tongue = 0.35 + 0.65 * n( vec2( vUv.x * 6.0 + 3.0, uTime * 0.9 ) );
          float a = smoothstep( 0.0, 0.34, ( f * side * tongue * 1.7 - vUv.y * 0.82 ) );
          vec3 c = mix( vec3( 1.0, 0.13, 0.015 ), vec3( 1.0, 0.46, 0.09 ), smoothstep( 0.15, 0.85, a ) ); c = mix( c, vec3( 1.0, 0.8, 0.42 ), smoothstep( 0.8, 1.0, a ) * ( 1.0 - vUv.y * 1.4 ) );
          gl_FragColor = vec4( c * a * a * 1.35 * uOn, a );
        }`,
    });
    this.flames = [];
    for (const [dx, s] of [[-0.05, 1], [0.03, 0.92], [0.1, 0.8]]) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.6, 0.52 * s), this.fireMat);
      f.rotation.y = Math.PI / 2;
      f.position.set(x + dx, open[0] + 0.02 + 0.26 * s, z + dx * 0.6);
      f.scale.x = dx > 0 ? -1 : 1;
      f.renderOrder = 2;
      this.scene.add(f);
      this.flames.push(f);
      this.note(f);
    }
    this.box(front - 0.005, (open[0] + open[1]) / 2, z, 0.008, open[1] - open[0], w - 0.52, M.clear, { shadow: false, radius: 0 });
    this.roomLight.lamp('fire', x + 0.5, 0.55, z, '#ff8a3a', 3.4, { reach: 5.2 });
    // two vases and a clock's worth of quiet on the hearth
    this.put('vase-b', x + 0.28, 0.28, z - w / 2 + 0.06, { s: 1.15 });
    this.put('vase-c', x + 0.26, 0.28, z + w / 2 - 0.02, { s: 1 });
    // the firewood, stacked beside
    for (let k = 0; k < 16; k++) this.pipe([[x - 0.16, 0.07 + Math.floor(k / 4) * 0.1, z - w / 2 - 0.32 + (k % 4) * 0.105 + (Math.floor(k / 4) % 2) * 0.03], [x + 0.2, 0.07 + Math.floor(k / 4) * 0.1, z - w / 2 - 0.32 + (k % 4) * 0.105 + (Math.floor(k / 4) % 2) * 0.03]], 0.043 + (k % 3) * 0.004, k % 3 ? M.oak : M.walnut, { seg: 1, sides: 10 });
  },

  // A deep sofa: a low base, plump seat and back cushions, a throw and pillows.
  make_couch(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const alongZ = it.face === 'x';
    const len = alongZ ? it.d : it.w;
    const g = this.piece(x, z, alongZ ? -Math.PI / 2 : Math.PI);
    const G = { group: g };
    const mat = M.sofaWarm;
    let part = 3;
    const uv = (geo, grain) => solidUV(geo, mat.userData.metres, grain, (part += 1));
    // (local +z is where the seat looks: at the fire; the back is behind it)
    this.box(0, 0.045, 0, len - 0.24, 0.05, 0.72, M.blackPlastic, { ...G, radius: 0 });
    this.mesh(uv(roundedBox(len, 0.2, 0.9, 0.04, 4), 'z'), mat, 0, 0.17, 0, G);
    this.mesh(uv(roundedBox(len, 0.46, 0.17, 0.07, 5), 'y'), mat, 0, 0.44, -0.365, G);
    for (const s of [-1, 1]) this.mesh(uv(roundedBox(0.17, 0.36, 0.9, 0.07, 5), 'y'), mat, s * (len / 2 - 0.085), 0.4, 0, G);
    const n = 3;
    const w = (len - 0.36) / n;
    for (let k = 0; k < n; k++) {
      const cx = (k - (n - 1) / 2) * w;
      this.mesh(uv(cushion(w - 0.012, 0.2, 0.68, { full: 0.42, seed: 5 + k, square: 0.28 }), 'z'), mat, cx, 0.35, 0.09, G);
      this.mesh(uv(cushion(w - 0.03, 0.2, 0.46, { full: 0.75, seed: 15 + k, square: 0.4 }), 'z'), mat, cx, 0.6, -0.225, { ...G, rx: Math.PI / 2 - 0.2 });
    }
    // pillows in other cloths, and a wool throw over one arm
    for (const [px, m2, seed, tilt] of [[-len / 2 + 0.38, M.boucle, 41, 0.18], [len / 2 - 0.4, M.leatherTan, 42, -0.15], [len / 2 - 0.62, M.boucle, 44, -0.32]]) this.mesh(solidUV(cushion(0.44, 0.15, 0.44, { full: 0.95, seed }), m2.userData.metres), m2, px, 0.62, -0.1, { ...G, rx: Math.PI / 2 - 0.32, rz: tilt });
    const wool = M.cloth('#6b5a4a');
    wool.side = THREE.DoubleSide;
    this.mesh(this.clothUV(drape(0.2, 0.62, { hang: 0.27, folds: 0.012, seed: 12, seg: 40 }), wool), wool, -len / 2 + 0.085, 0.585, 0.06, G);
  },

  make_armchair(it) {
    const [x, z] = this.center(it);
    this.put('armchair', x, 0, z - 0.02, { ry: Math.PI, s: 0.92 });
  },

  // ---- what the plan of the 2.5D hall doesn't have (world3d-plan.js EXTRAS) ----

  // a small table beside the armchair, for the book someone's reading
  extra_sidetable(it) {
    const [x, z] = this.center(it);
    this.put('side-table', x, 0, z, { s: 0.8 });
    this.put('notebook', x - 0.04, 0.44, z, { ry: 0.4 });
    this.mug(x + 0.12, 0.44, z - 0.1, 3);
  },

  // between the sofa and the fire: a low table with a game of chess on it
  extra_coffeetable(it) {
    const [x, z] = this.center(it);
    this.put('coffee-table', x, 0, z, { s: 1 });
    this.put('chess', x, 0.39, z + 0.22, { s: 0.72, ry: Math.PI / 2 });
    this.put('bowl', x - 0.02, 0.39, z - 0.36, { s: 1.7 });
    this.put('lemon', x + 0.02, 0.44, z - 0.37, { rz: 1.2, s: 0.8 });
    this.put('lemon', x - 0.05, 0.44, z - 0.33, { rz: -1, ry: 1.4, s: 0.8 });
  },

  extra_loungechair(it) {
    const [x, z] = this.center(it);
    this.put('lounge', x, 0, z, { ry: -2.35, s: 0.86 });
  },

  extra_loungetable(it) {
    const [x, z] = this.center(it);
    this.put('round-table', x, 0, z, { s: 0.38, sy: 0.95 });
    this.put('notebook', x - 0.03, 0.47, z, { ry: 0.5 });
  },

  // the treasury's old leather sofa, facing the gold
  extra_chesterfield(it) {
    const [x, z] = this.center(it);
    this.put('chesterfield', x, 0, z, { ry: Math.PI });
  },

  // a steel rack with the lab's materials
  extra_steelshelf(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.put('steel-shelf', x, 0, z, { ry: Math.PI / 2, s: 0.62 });
    const r = rng(812);
    // (its boards, by the model: where things can stand)
    for (const [y, z0, z1] of [[1.435, -0.6, 0.6], [1.02, -0.6, 0.6], [0.6, -0.6, 0.6]]) {
      let at = z0;
      while (at < z1 - 0.1) {
        const w = 0.12 + r() * 0.12;
        const h = 0.09 + r() * 0.12;
        if (r() < 0.45) this.cyl(x, y + h / 2, z + at + w / 2, w * 0.42, w * 0.42, h, M.paint(['#e8703a', '#3a6f94', '#e2ded4', '#3c4246'][Math.floor(r() * 4)], { roughness: 0.42 }), { seg: 28, soft: 0.006 });
        else this.box(x, y + h / 2, z + at + w / 2, 0.2, h, w * 0.9, r() < 0.6 ? M.cardboard : M.paint('#4a5258', { roughness: 0.6 }), { radius: 0.004 });
        at += w + 0.03;
      }
    }
  },

  // pigeonholes in the corridor: plants, books, a bowl
  extra_cubes(it) {
    const [x, z] = this.center(it);
    this.put('cubes', x, 0, z, { ry: Math.PI / 2 });
    this.put('haworthia', x - 0.34, 1.56, z, { s: 0.8 });
    this.put('vase-a', x + 0.05, 1.56, z, { s: 0.85 });
    this.put('ivy', x + 0.38, 1.56, z, { s: 0.32, ry: 2 });
  },

  extra_plant(it) {
    const [x, z] = this.center(it);
    this.potted(x, z, 'pachira', it.x > 20 ? 1 : 1.05, 7);
  },

  // the task screen in the lobby (the 2.5D hall's quest board): agents who need your answer wait here
  make_questboard(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 1.62;
    const h = 0.93;
    for (const dx of [-0.5, 0.5]) {
      this.pipe([[x + dx, 0.02, z + 0.2], [x + dx * 0.9, 0.9, z - 0.02], [x + dx * 0.9, 1.5, z - 0.03]], 0.018, M.oak, { seg: 12 });
      this.pipe([[x + dx, 0.02, z - 0.22], [x + dx * 0.9, 0.9, z - 0.035]], 0.018, M.oak, { seg: 4 });
    }
    this.box(x, 0.62, z - 0.02, 0.96, 0.03, 0.22, M.oak, { radius: 0.006, grain: 'x' });
    this.put('haworthia', x - 0.28, 0.635, z - 0.01, { s: 0.75 });
    this.box(x, 1.45, z, w + 0.03, h + 0.03, 0.035, M.blackPlastic, { radius: 0.008 });
    const canvas = makeCanvas(1024, 588);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 1, roughness: 0.25 }));
    face.position.set(x, 1.45, z + 0.0185);
    face.userData.dynamic = true;
    this.static.add(face);
    this.note(face);
    this.questBoard = { canvas, ctx: canvas.getContext('2d'), tex, at: -1 };
    this.roomLight.lamp('boards', x, 1.4, z + 0.3, '#bcd2ff', 0.4, { reach: 2.6, bounce: 0.3 });
  },

  // The long table: one oak top on steel trestles, set for a break.
  make_feasttable(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.742, z, it.w, 0.05, it.d, M.oak, { radius: 0.014, grain: 'x' });
    for (const s of [-1, 1]) {
      const lx = x + s * (it.w / 2 - 0.42);
      for (const d of [-1, 1]) this.pipe([[lx + s * 0.05, 0.71, z + d * 0.32], [lx, 0.01, z + d * 0.46]], 0.018, M.darkMetal, { seg: 1 });
      this.pipe([[lx + s * 0.05, 0.71, z - 0.34], [lx + s * 0.05, 0.71, z + 0.34]], 0.018, M.darkMetal, { seg: 1 });
    }
    // a runner, a bowl of fruit, a tea set, a plant
    this.box(x, 0.7695, z, 2.3, 0.004, 0.34, M.cloth('#c9bfae'), { radius: 0, shadow: false });
    this.fruitBowl(x, 0.771, z, 1.9);
    this.put('tea-set', x + 0.95, 0.771, z, { ry: 0.1, s: 0.85 });
    this.turned(x - 0.85, 0.771, z, [[0, 0], [0.05, 0], [0.062, 0.03], [0.055, 0.12], [0.03, 0.17], [0.034, 0.19], [0, 0.185]], M.stoneware, { seg: 32 });
    this.put('calathea', x - 0.85, 0.92, z, { s: 0.5 });
  },

  fruitBowl(x, y, z, s = 1.6) {
    this.put('bowl', x, y, z, { s: s * 1.35 });
    const r = 0.052 * s;
    for (const [n, dx, dz, dy, ry, k] of [['apple', -0.55, 0.1, 0.55, 0.3, 0.75], ['apple', 0.45, 0.35, 0.55, 2, 0.72], ['lemon', 0.1, -0.6, 0.5, 1, 0.85], ['lemon', 0.5, -0.35, 0.62, 2.6, 0.8], ['apple', -0.05, 0.0, 1.35, 4, 0.7]]) this.put(n, x + dx * r, y + dy * r * 1.05, z + dz * r, { ry, rz: 0.4 * dx, s: k });
  },

  // a tall planter with a real plant (the 2.5D hall's braziers)
  make_brazier(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.turned(x, 0, z, [[0, 0], [0.13, 0], [0.14, 0.015], [0.205, 0.62], [0.21, 0.66], [0.195, 0.662], [0.185, 0.6], [0, 0.598]], M.bronze, { seg: 56 });
    this.cyl(x, 0.6, z, 0.185, 0.185, 0.012, M.soil, { shadow: false, seg: 32 });
    const k = Math.round(it.x * 7 + it.y * 3) % 3;
    this.put(['anthurium', 'pachira', 'calathea'][k], x, 0.585, z, { s: [0.8, 0.75, 1.1][k], ry: it.x * 2.1 });
  },

  // sculptures on plinths (the 2.5D hall's suits of armour): the bronze loop, the whale, the bust
  make_suitofarmor(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.44, z, 0.44, 0.88, 0.44, M.travertine, { radius: 0.006, grain: 'y' });
    this.box(x, 0.03, z, 0.47, 0.06, 0.47, M.section, { radius: 0.004 });
    const k = Math.round(it.x) % 3;
    if (k === 0) this.put('whale', x, 0.88, z, { s: 0.52, ry: 0.6 });
    else if (k === 1) {
      class Eight extends THREE.Curve {
        getPoint(t, target = new THREE.Vector3()) {
          const a = t * TAU;
          return target.set(Math.sin(a) * 0.2, Math.sin(2 * a) * 0.13 + 0.24, Math.cos(a) * 0.08 * Math.sin(a * 3));
        }
      }
      this.mesh(new THREE.TubeGeometry(new Eight(), 160, 0.034, 16, true), M.bronze, x, 0.86, z);
    } else this.put('bust', x, 0.88, z, { s: 1.12, ry: it.y > 7 ? Math.PI : 0.2 });
  },

  // ---- the café ----

  // the counter: fluted walnut, a marble top, the espresso machine and what goes with coffee
  make_bar(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const top = 1.02;
    this.box(x, 0.52, z - 0.02, it.w - 0.06, 0.92, it.d - 0.12, M.walnut, { radius: 0.004, grain: 'y' });
    this.box(x, 0.05, z - 0.04, it.w - 0.14, 0.1, it.d - 0.18, M.blackPlastic, { radius: 0 });
    const n = Math.round(it.w / 0.06);
    for (let k = 0; k < n; k++) this.cyl(it.x + 0.04 + ((k + 0.5) * (it.w - 0.08)) / n, 0.53, z + it.d / 2 - 0.085, 0.022, 0.022, 0.86, M.slats, { seg: 10, shadow: false });
    this.box(x, top, z, it.w + 0.04, 0.036, it.d + 0.08, M.marble, { radius: 0.005, grain: 'x' });
    this.box(x, 0.965, z + it.d / 2 - 0.05, it.w - 0.1, 0.012, 0.012, this.lampMat('tavern'), { radius: 0, shadow: false });
    this.espresso(x - 0.62, top + 0.018, z - 0.06);
    // the grinder, cups, a tray of croissants under glass, a card reader
    const gx = x - 0.08;
    this.box(gx, top + 0.14, z - 0.1, 0.15, 0.24, 0.2, M.darkMetal, { radius: 0.02 });
    this.turned(gx, top + 0.26, z - 0.1, [[0.045, 0], [0.085, 0.16], [0.087, 0.165], [0.082, 0.165], [0.042, 0.004]], M.clear, { seg: 32, shadow: false });
    this.cyl(gx, top + 0.31, z - 0.1, 0.066, 0.046, 0.09, M.paint('#2b1a10', { roughness: 0.6 }), { seg: 28 });
    for (let k = 0; k < 9; k++) this.mug(x + 0.18 + (k % 3) * 0.092, top + 0.018 + Math.floor(k / 9) * 0.07, z - 0.2 + Math.floor(k / 3) * 0.09, 0, { full: false, s: 0.82 });
    this.put('board', x + 0.78, top + 0.018, z - 0.02, { ry: 0.05 });
    for (const [dx, dz, ry] of [[-0.08, 0.03, 0.4], [0.07, -0.02, -0.3], [0, 0.07, 1.9], [0.12, 0.06, 0.9]]) this.put('croissant', x + 0.78 + dx, top + 0.045, z - 0.03 + dz, { ry, s: 0.8 });
    const dome = new THREE.SphereGeometry(0.17, 40, 18, 0, TAU, 0, Math.PI / 2);
    dome.scale(1, 0.95, 1);
    this.mesh(dome, M.clear, x + 0.79, top + 0.045, z - 0.01, { shadow: false });
    this.mesh(new THREE.SphereGeometry(0.014, 16, 12), M.bronze, x + 0.79, top + 0.215, z - 0.01);
    this.box(x + 1.13, top + 0.065, z + 0.16, 0.085, 0.012, 0.15, M.blackPlastic, { rotX: -0.6, rotY: 0.2, radius: 0.005 });
  },

  espresso(x, y, z) {
    const M = this.mats;
    this.box(x, y + 0.21, z - 0.04, 0.68, 0.24, 0.42, M.steel, { radius: 0.035 });
    this.box(x, y + 0.045, z, 0.7, 0.05, 0.5, M.blackPlastic, { radius: 0.012 });
    this.box(x, y + 0.075, z + 0.09, 0.62, 0.012, 0.28, M.darkMetal, { radius: 0.003 });
    for (const s of [-1, 1]) this.box(x + s * 0.345, y + 0.2, z - 0.04, 0.03, 0.3, 0.44, M.walnut, { radius: 0.012, grain: 'y' });
    this.box(x, y + 0.352, z - 0.06, 0.62, 0.02, 0.36, M.chrome, { radius: 0.006 });
    for (let k = 0; k < 8; k++) this.mug(x - 0.24 + (k % 4) * 0.16, y + 0.362, z - 0.14 + Math.floor(k / 4) * 0.13, 0, { full: false, s: 0.74 });
    // two group heads with their handles, the steam wands, gauges
    for (const s of [-1, 1]) {
      const gx = x + s * 0.15;
      this.cyl(gx, y + 0.225, z + 0.2, 0.042, 0.038, 0.06, M.chrome, { seg: 28 });
      this.cyl(gx, y + 0.18, z + 0.2, 0.034, 0.03, 0.035, M.chrome, { seg: 28 });
      this.pipe([[gx, y + 0.185, z + 0.23], [gx, y + 0.18, z + 0.36]], 0.013, M.walnut, { seg: 1, sides: 12 });
      this.pipe([[x + s * 0.29, y + 0.3, z + 0.16], [x + s * 0.31, y + 0.27, z + 0.24], [x + s * 0.3, y + 0.12, z + 0.25]], 0.006, M.chrome, { seg: 14 });
      const gauge = this.cyl(x + s * 0.045, y + 0.27, z + 0.172, 0.028, 0.028, 0.012, M.whitePlastic, { seg: 28 });
      gauge.rotation.x = Math.PI / 2;
      this.mesh(new THREE.TorusGeometry(0.029, 0.004, 8, 28), M.chrome, x + s * 0.045, y + 0.27, z + 0.178);
    }
    this.mug(x + 0.15, y + 0.082, z + 0.2, 1, { s: 0.72 });
    this.mesh(new THREE.CircleGeometry(0.006, 12), M.light('#ff5a3c', 3), x, y + 0.315, z + 0.172, { shadow: false });
  },

  // the kitchen corner: a counter with a hob, a kettle, a pan (the 2.5D hall's cauldron)
  make_cauldron(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const top = 0.92;
    this.box(x, 0.48, z, it.w, 0.84, it.d - 0.04, M.paint('#39443f', { roughness: 0.55 }), { radius: 0.006 });
    for (const [dy, h] of [[0.72, 0.28], [0.4, 0.3], [0.17, 0.12]]) {
      this.box(x, dy, z + it.d / 2 - 0.015, it.w - 0.05, h, 0.014, M.paint('#434f49', { roughness: 0.55 }), { radius: 0.003 });
      this.pipe([[x - 0.14, dy + h / 2 - 0.05, z + it.d / 2 + 0.012], [x + 0.14, dy + h / 2 - 0.05, z + it.d / 2 + 0.012]], 0.005, M.bronze, { seg: 1 });
    }
    this.box(x, top, z, it.w + 0.03, 0.034, it.d, M.marble, { radius: 0.005 });
    this.box(x - 0.12, top + 0.019, z, 0.5, 0.005, 0.5, M.screenOff, { radius: 0.002, shadow: false });
    // the kettle on a ring that glows, a jar of coffee, a board
    this.mesh(new THREE.RingGeometry(0.075, 0.1, 40), M.light('#ff5a2a', 1.6), x - 0.2, top + 0.0225, z - 0.05, { rx: -Math.PI / 2, shadow: false });
    this.turned(x - 0.2, top + 0.022, z - 0.05, [[0, 0], [0.085, 0], [0.1, 0.03], [0.095, 0.1], [0.06, 0.15], [0.05, 0.155], [0.012, 0.165], [0.014, 0.185], [0, 0.19]], M.steel, { seg: 48 });
    this.pipe([[x - 0.12, top + 0.07, z - 0.05], [x - 0.05, top + 0.11, z - 0.05], [x - 0.02, top + 0.17, z - 0.05], [x + 0.01, top + 0.17, z - 0.05]], 0.009, M.steel, { seg: 16 });
    this.pipe([[x - 0.27, top + 0.13, z - 0.05], [x - 0.2, top + 0.25, z - 0.05], [x - 0.13, top + 0.14, z - 0.05]], 0.009, M.walnut, { seg: 16 });
    for (const [dx, h, mat] of [[0.22, 0.17, M.paint('#3a2415', { roughness: 0.7 })], [0.34, 0.13, M.paint('#cbb58a', { roughness: 0.8 })]]) {
      this.cyl(x + dx, top + 0.018 + h * 0.36, z - 0.28, 0.044, 0.044, h * 0.7, mat, { seg: 28 });
      this.cyl(x + dx, top + 0.018 + h / 2, z - 0.28, 0.049, 0.049, h, M.clear, { seg: 28, shadow: false });
      this.cyl(x + dx, top + 0.018 + h + 0.012, z - 0.28, 0.046, 0.046, 0.024, M.oak, { seg: 28 });
    }
  },

  // drinks fridges with glass doors, lit inside
  make_barrels(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    if (it.face !== 'x') return this.recycling(it);
    const h = 1.95;
    const n = Math.max(1, Math.round(it.d / 0.75));
    for (let k = 0; k < n; k++) {
      const cz = it.y + ((k + 0.5) * it.d) / n;
      const w = it.d / n - 0.02;
      this.box(x + 0.02, h / 2, cz, it.w - 0.06, h, w, M.darkMetal, { radius: 0.012 });
      const fx = it.x + 0.02;
      // the lit inside, shelf by shelf
      this.box(fx + 0.012, 1.08, cz, 0.01, 1.5, w - 0.1, M.light('#dfeeff', 0.42), { radius: 0, shadow: false });
      const r = rng(70 + k);
      for (let s = 0; s < 5; s++) {
        this.box(fx - 0.03, 0.36 + s * 0.3, cz, 0.09, 0.008, w - 0.1, M.steel, { radius: 0, shadow: false });
        for (let b = 0; b < 7; b++) {
          const bh = 0.17 + r() * 0.05;
          const col = ['#b5452f', '#3f7d4a', '#d9a63a', '#4a7fb0', '#e7e2d6', '#6b3a2a'][Math.floor(r() * 6)];
          this.turned(fx - 0.03, 0.364 + s * 0.3, cz - (w - 0.16) / 2 + ((b + 0.5) * (w - 0.16)) / 7, [[0, 0], [0.028, 0], [0.029, 0.01], [0.028, bh * 0.6], [0.012, bh * 0.82], [0.011, bh], [0, bh]], M.paint(col, { roughness: 0.18 }), { seg: 14, shadow: false });
        }
      }
      this.box(fx - 0.085, 1.08, cz, 0.012, 1.56, w - 0.06, M.clear, { radius: 0, shadow: false });
      for (const [dy, sy, dz, sz] of [[1.88, 0.05, 0, w - 0.02], [0.28, 0.05, 0, w - 0.02], [1.08, 1.6, w / 2 - 0.035, 0.05], [1.08, 1.6, -w / 2 + 0.035, 0.05]]) this.box(fx - 0.085, dy, cz + dz, 0.03, sy, sz, M.blackPlastic, { radius: 0.004 });
      this.pipe([[fx - 0.12, 0.85, cz + w / 2 - 0.05], [fx - 0.125, 0.9, cz + w / 2 - 0.05], [fx - 0.125, 1.3, cz + w / 2 - 0.05], [fx - 0.12, 1.35, cz + w / 2 - 0.05]], 0.008, M.steel, { seg: 12 });
      this.roomLight.lamp('always', fx - 0.3, 1.2, cz, '#dcebff', 0.32, { reach: 2, bounce: 0.2 });
    }
  },

  // bins for paper, glass and the rest, in one oak case (the corridor's barrels)
  recycling(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.5, z, it.w - 0.06, 0.94, it.d - 0.14, M.oak, { radius: 0.008, grain: 'y' });
    this.box(x, 0.025, z, it.w - 0.14, 0.05, it.d - 0.22, M.blackPlastic, { radius: 0 });
    ['#3f6f94', '#5b8a55', '#4a4a4a'].forEach((c, k) => {
      const bx = x + (k - 1) * 0.39;
      this.box(bx, 0.5, z + it.d / 2 - 0.066, 0.37, 0.86, 0.012, M.oak, { radius: 0.003, grain: 'y' });
      this.box(bx, 0.72, z + it.d / 2 - 0.058, 0.2, 0.12, 0.008, M.section, { radius: 0.003 });
      this.box(bx, 0.6, z + it.d / 2 - 0.058, 0.2, 0.022, 0.006, M.paint(c, { roughness: 0.6 }), { radius: 0, shadow: false });
    });
    this.put('ivy', x + 0.35, 0.97, z, { s: 0.42 });
    this.put('vase-d', x - 0.4, 0.97, z, { s: 0.9 });
  },

  make_taverntable(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.74, z, it.w, 0.034, it.d, M.marble, { radius: 0.012, grain: 'x' });
    for (const s of [-1, 1]) {
      this.cyl(x + s * it.w * 0.27, 0.37, z, 0.036, 0.036, 0.7, M.darkMetal, { seg: 28 });
      this.cyl(x + s * it.w * 0.27, 0.012, z, 0.25, 0.26, 0.022, M.darkMetal, { seg: 48 });
    }
    this.fruitBowl(x - 0.05, 0.757, z - 0.05, 1.5);
    this.mug(x + 0.72, 0.757, z - 0.18, 1);
    this.mug(x - 0.7, 0.757, z + 0.12, 2);
    this.put('notebook', x + 0.45, 0.757, z + 0.28, { ry: 0.6 });
  },

  // open shelves with cups, tins and plants
  make_shelfbottles(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const r = rng(5);
    this.box(it.x + 0.04, 0.95, z, 0.03, 1.9, it.d, M.oak, { radius: 0, grain: 'y' });
    for (let k = 0; k < 5; k++) {
      const y = 0.3 + k * 0.38;
      this.box(x, y, z, it.w - 0.06, 0.026, it.d, M.oak, { radius: 0.004, grain: 'z' });
      for (let j = 0; j < 6; j++) {
        const jz = it.y + 0.12 + j * 0.23;
        const pick = Math.floor(r() * 5);
        if (pick === 0) this.mug(x, y + 0.013, jz, j, { full: false });
        else if (pick === 1) this.put(['vase-a', 'vase-b', 'vase-d'][j % 3], x, y + 0.013, jz, { s: 0.72 });
        else if (pick === 2) {
          const hgt = 0.12 + r() * 0.08;
          this.cyl(x, y + 0.013 + hgt / 2, jz, 0.05, 0.05, hgt, M.paint(['#39566b', '#8a4b38', '#5b6a4d', '#c9a25a'][Math.floor(r() * 4)], { roughness: 0.4, metalness: 0.3 }), { seg: 28, soft: 0.006 });
        } else if (pick === 3) this.put('haworthia', x, y + 0.013, jz, { s: 0.62, ry: j });
        else {
          const hgt = 0.24 + r() * 0.05;
          this.turned(x, y + 0.013, jz, [[0, 0], [0.036, 0], [0.038, 0.01], [0.036, hgt * 0.6], [0.013, hgt * 0.8], [0.012, hgt], [0, hgt]], M.paint(['#2c4a35', '#5a2f22', '#c9a25a'][Math.floor(r() * 3)], { roughness: 0.12 }), { seg: 24 });
        }
      }
    }
  },

  // ---- the meeting room ----

  make_wartable(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    // a boat-shaped top
    const shape = new THREE.Shape();
    const a = it.w / 2;
    const b = it.d / 2;
    shape.moveTo(-a, -b * 0.78);
    shape.quadraticCurveTo(0, -b * 1.12, a, -b * 0.78);
    shape.quadraticCurveTo(a + 0.02, 0, a, b * 0.78);
    shape.quadraticCurveTo(0, b * 1.12, -a, b * 0.78);
    shape.quadraticCurveTo(-a - 0.02, 0, -a, -b * 0.78);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.008, bevelSegments: 2, curveSegments: 32 });
    geo.rotateX(Math.PI / 2);
    this.mesh(solidUV(geo, M.walnut.userData.metres, 'x'), M.walnut, x, 0.775, z);
    for (const s of [-1, 1]) {
      this.box(x + s * 0.95, 0.37, z, 0.09, 0.72, 0.86, M.darkMetal, { radius: 0.008 });
      this.box(x + s * 0.95, 0.012, z, 0.3, 0.024, 1.0, M.darkMetal, { radius: 0.008 });
    }
    // sockets in the middle, a speaker for calls, a laptop
    this.box(x + 0.2, 0.777, z, 0.42, 0.006, 0.12, M.blackPlastic, { radius: 0.002, shadow: false });
    this.cyl(x + 0.62, 0.79, z, 0.075, 0.085, 0.03, M.blackPlastic, { seg: 40 });
    this.mesh(new THREE.TorusGeometry(0.06, 0.003, 6, 40), M.light('#58c4ff', 1.4), x + 0.62, 0.806, z, { rx: Math.PI / 2, shadow: false });
    this.laptop(x - 1.25, 0.776, z + 0.02, Math.PI / 2 + 0.1);
  },

  laptop(x, y, z, ry) {
    const M = this.mats;
    const g = this.piece(x, z, ry, y);
    const G = { group: g };
    this.box(0, 0.008, 0, 0.31, 0.013, 0.215, M.alu, { ...G, radius: 0.004 });
    this.box(0, 0.0148, -0.02, 0.27, 0.001, 0.1, M.blackPlastic, { ...G, radius: 0, shadow: false });
    const lid = new THREE.Group();
    lid.position.set(0, 0.014, -0.105);
    lid.rotation.x = -0.32;
    g.add(lid);
    this.box(0, 0.1, 0, 0.31, 0.205, 0.006, M.alu, { group: lid, radius: 0.002 });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.295, 0.185), this.editorScreen());
    face.position.set(0, 0.102, 0.0035);
    face.userData.dynamic = true;
    lid.add(face);
  },

  carafe(x, y, z) {
    const M = this.mats;
    this.turned(x, y, z, [[0, 0], [0.045, 0], [0.05, 0.02], [0.05, 0.12], [0.022, 0.19], [0.026, 0.24], [0.023, 0.24], [0.019, 0.19], [0.046, 0.12], [0.046, 0.02], [0, 0.012]], M.clear, { seg: 40, shadow: false });
    for (const [dx, dz] of [[0.12, 0.05], [0.1, -0.09], [-0.11, 0.08], [-0.09, -0.08]]) this.turned(x + dx, y, z + dz, [[0, 0], [0.028, 0], [0.033, 0.09], [0.031, 0.09], [0.026, 0.008], [0, 0.007]], M.clear, { seg: 28, shadow: false });
  },

  // the big screen: the week's plan, drawn with the team's real numbers
  make_strategyboard(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 2.1;
    const h = 1.18;
    this.box(x - 0.06, 1.5, z + 0.35, 0.045, h + 0.03, w + 0.03, M.blackPlastic, { radius: 0.008 });
    const canvas = makeCanvas(1024, 576);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: tex, emissiveIntensity: 0.95, roughness: 0.25 }));
    face.position.set(x - 0.036, 1.5, z + 0.35);
    face.rotation.y = Math.PI / 2;
    face.userData.dynamic = true;
    this.static.add(face);
    this.note(face);
    this.planBoard = { canvas, ctx: canvas.getContext('2d'), tex, at: -1 };
    this.roomLight.lamp('boards', x + 0.4, 1.4, z + 0.35, '#a9ccff', 0.55, { reach: 3, bounce: 0.3 });
  },

  // a flip chart (the meeting room), a coat stand in the offices
  make_bannerstand(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const look = it.data.office !== undefined ? this.lookOf[it.data.office] : null;
    if (!look) {
      for (const [dx, dz] of [[-0.26, 0.14], [0.26, 0.14], [0, -0.24]]) this.pipe([[x + dx, 0.01, z + dz], [x + dx * 0.35, 1.75, z - 0.02]], 0.011, M.alu, { seg: 1 });
      this.box(x, 1.32, z + 0.05, 0.62, 0.88, 0.016, M.whitePlastic, { radius: 0.004, rotX: -0.1 });
      this.box(x, 1.31, z + 0.063, 0.58, 0.82, 0.004, M.paper, { radius: 0, shadow: false, rotX: -0.1 });
      const ink = M.paint('#27405e', { roughness: 0.8 });
      for (const [dx, dy, w, h] of [[-0.12, 0.28, 0.26, 0.02], [-0.16, 0.12, 0.08, 0.2], [-0.02, 0.07, 0.08, 0.1], [0.12, 0.16, 0.08, 0.28], [0, -0.18, 0.42, 0.012], [-0.05, -0.24, 0.32, 0.012]]) this.box(x + dx, 1.31 + dy, z + 0.067 - dy * 0.1, w, h, 0.002, ink, { radius: 0, shadow: false, rotX: -0.1 });
      return;
    }
    this.turned(x, 0, z, [[0, 0], [0.17, 0], [0.175, 0.012], [0.04, 0.035], [0.017, 0.06], [0.015, 1.72], [0.02, 1.75], [0, 1.77]], M.walnut, { seg: 36 });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + 0.5;
      this.pipe([[x, 1.6, z], [x + Math.cos(a) * 0.1, 1.62, z + Math.sin(a) * 0.1], [x + Math.cos(a) * 0.14, 1.7, z + Math.sin(a) * 0.14]], 0.009, M.walnut, { seg: 10 });
    }
    // a coat in the agent's colour, and a scarf
    const coat = M.cloth(`#${new THREE.Color(look.color || '#7a5a4a').lerp(new THREE.Color('#33302d'), 0.62).getHexString()}`);
    coat.side = THREE.DoubleSide;
    const g = new THREE.CylinderGeometry(0.06, 0.17, 0.95, 28, 12, true);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const t = 0.5 - p.getY(i) / 0.95;
      const f = 1 + Math.sin(a * 5 + t * 2) * 0.14 * t;
      p.setXYZ(i, p.getX(i) * f, p.getY(i) - Math.cos(a * 3) * 0.02 * t, p.getZ(i) * f * 0.62);
    }
    g.computeVertexNormals();
    this.mesh(solidUV(g, coat.userData.metres, 'y'), coat, x + 0.13, 1.12, z + 0.07, { ry: 0.5 });
  },

  // ---- the server room: racks round the AI core ----

  make_pylon(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const h = 2.1;
    const front = it.y < 10 ? 1 : -1;
    this.box(x, h / 2, z, it.w - 0.06, h, it.d - 0.04, M.blackPlastic, { radius: 0.008 });
    this.rackMat ||= this.rackFront();
    const face = new THREE.PlaneGeometry(it.w - 0.12, h - 0.1);
    this.mesh(face, this.rackMat, x, h / 2 + 0.01, z + front * (it.d / 2 - 0.018), { ry: front > 0 ? 0 : Math.PI, shadow: false });
    for (const s of [-1, 1]) this.box(x + s * (it.w / 2 - 0.05), h / 2, z + front * (it.d / 2 - 0.02), 0.03, h - 0.02, 0.03, M.darkMetal, { radius: 0.004 });
    this.pipe([[x + it.w / 2 - 0.11, 0.9, z + front * (it.d / 2 + 0.01)], [x + it.w / 2 - 0.11, 1.2, z + front * (it.d / 2 + 0.01)]], 0.008, M.steel, { seg: 1 });
    // cables up into the tray
    for (let k = 0; k < 5; k++) this.pipe([[x - 0.16 + k * 0.08, h - 0.02, z], [x - 0.15 + k * 0.08, h + 0.2, z + 0.02], [x - 0.12 + k * 0.07, h + 0.34, z + 0.08]], 0.011, M.paint(['#2b6f9e', '#2b6f9e', '#d08a2c', '#3c3c3c', '#2b6f9e'][k], { roughness: 0.6 }), { seg: 10, shadow: false });
    this.box(x, h + 0.4, z + 0.06, it.w, 0.02, 0.34, M.steel, { radius: 0.003 });
    this.roomLight.lamp('core', x, 1.1, z + front * 0.6, '#5fd8ff', 0.3, { reach: 2.2, bounce: 0.2 });
  },

  // The front of a rack: perforated steel over servers, disks and blinking lights (they blink in the shader).
  rackFront() {
    const c = makeCanvas(512, 1024);
    const g = c.getContext('2d');
    const e = makeCanvas(512, 1024);
    const eg = e.getContext('2d');
    eg.fillStyle = '#000';
    eg.fillRect(0, 0, 512, 1024);
    g.fillStyle = '#15171a';
    g.fillRect(0, 0, 512, 1024);
    const r = rng(300);
    let y = 14;
    while (y < 1000) {
      const h = r() < 0.6 ? 26 : 54;
      const v = 26 + r() * 16;
      const grd = g.createLinearGradient(0, y, 0, y + h);
      grd.addColorStop(0, `rgb(${v + 22},${v + 24},${v + 28})`);
      grd.addColorStop(0.15, `rgb(${v},${v + 2},${v + 5})`);
      grd.addColorStop(1, `rgb(${v - 14},${v - 13},${v - 10})`);
      g.fillStyle = grd;
      g.fillRect(16, y, 480, h - 4);
      if (h > 30) {
        for (let k = 0; k < 12; k++) {
          g.fillStyle = '#0b0c0e';
          g.fillRect(60 + k * 32, y + 6, 27, h - 17);
          g.fillStyle = '#383c42';
          g.fillRect(62 + k * 32, y + 8, 23, h - 21);
          eg.fillStyle = r() < 0.8 ? 'rgb(30,255,140)' : 'rgb(60,170,255)';
          if (r() < 0.85) eg.fillRect(66 + k * 32, y + h - 17, 5, 3);
        }
      } else {
        g.fillStyle = '#0c0d0f';
        for (let k = 0; k < 30; k++) g.fillRect(90 + k * 11, y + 6, 7, h - 16);
        for (let k = 0; k < 4; k++) {
          eg.fillStyle = ['rgb(40,255,150)', 'rgb(255,170,40)', 'rgb(70,180,255)', 'rgb(40,255,150)'][Math.floor(r() * 4)];
          if (r() < 0.8) eg.fillRect(446 + k * 11, y + 9, 5, 4);
        }
      }
      y += h;
    }
    // the perforated door over it
    g.fillStyle = 'rgba(8,9,11,0.55)';
    for (let yy = 0; yy < 1024; yy += 8) for (let xx = (yy / 8) % 2 ? 4 : 0; xx < 512; xx += 8) g.fillRect(xx, yy, 5, 5);
    const mat = this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), emissiveMap: toTexture(e), emissive: '#ffffff', emissiveIntensity: 2.4, roughness: 0.42, metalness: 0.5 }));
    this.rackTime = { value: 0 };
    const before = mat.onBeforeCompile;
    mat.onBeforeCompile = (s, rr) => {
      before(s, rr);
      s.uniforms.uBlink = this.rackTime;
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBlink;').replace('#include <emissivemap_fragment>', `
  vec4 hqLed = texture2D( emissiveMap, vEmissiveMapUv ); vec2 hqId = floor( vEmissiveMapUv * vec2( 46.0, 74.0 ) ); float hqR = fract( sin( dot( hqId + floor( vHqPos.xz ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
  totalEmissiveRadiance *= hqLed.rgb * ( hqR < 0.45 ? 1.0 : 0.15 + 0.85 * step( 0.45, fract( uBlink * ( 0.8 + hqR * 5.0 ) + hqR * 13.0 ) ) );`);
    };
    const key = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => `${key.call(mat)}|rack`;
    return mat;
  },

  // the AI core: a sphere of light in a glass column, its colour the local AI's state
  make_greatcrystal(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.turned(x, 0, z, [[0, 0], [0.62, 0], [0.62, 0.05], [0.56, 0.08], [0.54, 0.2], [0.47, 0.25], [0, 0.25]], M.darkMetal, { seg: 96 });
    this.mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.8, 72, 1, true), M.clear, x, 1.14, z, { shadow: false });
    this.turned(x, 2.03, z, [[0, 0], [0.47, 0], [0.5, 0.03], [0.5, 0.1], [0.42, 0.14], [0.2, 0.16], [0.17, 1.0], [0, 1.0]], M.darkMetal, { seg: 96 });
    for (const [y, r] of [[0.265, 0.45], [2.02, 0.45], [0.06, 0.625]]) {
      const ring = this.mesh(new THREE.TorusGeometry(r, 0.0075, 8, 120), M.light('#57d6ff', 2), x, y, z, { rx: Math.PI / 2, shadow: false });
      ring.userData.dynamic = true;
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      this.cyl(x + Math.cos(a) * 0.435, 1.14, z + Math.sin(a) * 0.435, 0.009, 0.009, 1.8, M.steel, { seg: 10 });
    }
    this.coreMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#59d3ff') }, uPower: { value: 3 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main() { vP = position; vec4 p = modelViewMatrix * vec4( position, 1.0 ); vN = normalize( normalMatrix * normal ); vV = normalize( - p.xyz ); gl_Position = projectionMatrix * p; }',
      fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uPower; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        float h( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
        float n( vec3 p ) { vec3 i = floor( p ); vec3 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( mix( h( i ), h( i + vec3( 1, 0, 0 ) ), f.x ), mix( h( i + vec3( 0, 1, 0 ) ), h( i + vec3( 1, 1, 0 ) ), f.x ), f.y ), mix( mix( h( i + vec3( 0, 0, 1 ) ), h( i + vec3( 1, 0, 1 ) ), f.x ), mix( h( i + vec3( 0, 1, 1 ) ), h( i + 1.0 ), f.x ), f.y ), f.z ); }
        void main() {
          vec3 p = vP * 9.0; float t = uTime * 0.5;
          float a = n( p + vec3( 0.0, t, t * 0.6 ) ); float b = n( p * 2.2 + a * 2.4 - vec3( t * 1.3 ) );
          float vein = pow( 1.0 - abs( b * 2.0 - 1.0 ), 5.0 );
          float rim = pow( 1.0 - max( dot( vN, vV ), 0.0 ), 2.2 );
          vec3 c = uColor * ( 0.35 + 0.6 * a + rim * 1.5 ) + mix( uColor, vec3( 1.0 ), 0.7 ) * vein * 1.9;
          gl_FragColor = vec4( c * uPower * 0.62, 1.0 );
        }`,
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.25, 64, 48), this.coreMat);
    core.position.set(x, 1.15, z);
    this.scene.add(core);
    this.note(core);
    this.core = core;
    // rings that turn round it
    this.coreRings = [0.31, 0.345, 0.375].map((r, k) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006 - k * 0.001, 8, 96), k === 1 ? M.bronze : M.steel);
      ring.position.set(x, 1.15, z);
      this.scene.add(ring);
      return ring;
    });
  },

  // ---- the treasury ----

  // gold bars in a glass case (the day's budget)
  make_goldpile(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.43, z, it.w, 0.86, it.d, M.darkMarble, { radius: 0.006, grain: 'x' });
    this.box(x, 0.87, z, it.w + 0.03, 0.03, it.d + 0.03, M.bronze, { radius: 0.004 });
    this.box(x, 0.888, z, it.w - 0.12, 0.012, it.d - 0.12, M.paint('#2a1418', { roughness: 0.95 }), { radius: 0 });
    // the case: four panes and a lid in thin brass
    const h = 0.62;
    const y = 0.885 + h / 2;
    for (const [dx, dz, w, d] of [[0, it.d / 2 - 0.02, it.w - 0.02, 0.008], [0, -it.d / 2 + 0.02, it.w - 0.02, 0.008], [it.w / 2 - 0.02, 0, 0.008, it.d - 0.02], [-it.w / 2 + 0.02, 0, 0.008, it.d - 0.02]]) this.box(x + dx, y, z + dz, w, h, d, M.clear, { shadow: false, radius: 0 });
    this.box(x, 0.885 + h, z, it.w, 0.01, it.d, M.clear, { shadow: false, radius: 0 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.box(x + dx * (it.w / 2 - 0.02), y, z + dz * (it.d / 2 - 0.02), 0.016, h, 0.016, M.bronze, { radius: 0.003 });
    for (const [dx, dz, w, d] of [[0, 1, it.w, 0.016], [0, -1, it.w, 0.016], [1, 0, 0.016, it.d], [-1, 0, 0.016, it.d]]) this.box(x + dx * (it.w / 2 - 0.02), 0.885 + h, z + dz * (it.d / 2 - 0.02), w, 0.016, d, M.bronze, { radius: 0.003 });
    // a bar: a little narrower on top, as they're cast
    const bar = roundedBox(0.25, 0.062, 0.11, 0.008, 2);
    const p = bar.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 1 - (p.getY(i) + 0.031) * 1.6;
      p.setXYZ(i, p.getX(i) * (0.94 + k * 0.06), p.getY(i), p.getZ(i) * (0.86 + k * 0.14));
    }
    bar.computeVertexNormals();
    this.goldBars = new THREE.InstancedMesh(bar, M.gold, 70);
    const m = new THREE.Matrix4();
    const r = rng(3);
    let n = 0;
    for (let layer = 0; layer < 5; layer++) {
      // (each layer lies across the one under it)
      const turned = layer % 2 === 1;
      const cols = turned ? 9 - layer : 4 - Math.floor(layer / 2);
      const rows = turned ? 3 - Math.floor(layer / 2) : 8 - layer;
      for (let i = 0; i < cols && n < 70; i++) {
        for (let j = 0; j < rows && n < 70; j++) {
          const bx = turned ? (i - (cols - 1) / 2) * 0.125 : (i - (cols - 1) / 2) * 0.27;
          const bz = turned ? (j - (rows - 1) / 2) * 0.27 : (j - (rows - 1) / 2) * 0.125;
          m.compose(new THREE.Vector3(x + bx, 0.926 + layer * 0.063, z + bz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (turned ? Math.PI / 2 : 0) + (r() - 0.5) * 0.07), new THREE.Vector3(1, 1, 1));
          this.goldBars.setMatrixAt(n++, m);
        }
      }
    }
    this.goldBars.count = n;
    this.goldTotal = n;
    this.goldBars.castShadow = true;
    this.scene.add(this.goldBars);
    this.noted?.push({ mesh: this.goldBars });
    this.roomLight.lamp('treasury', x, 2.4, z, '#ffdca0', 3.2, { down: 0.8, reach: 3.4 });
  },

  make_countingdesk(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.745, z, it.w, 0.04, it.d, M.walnut, { radius: 0.008, grain: 'x' });
    this.box(x, 0.768, z + 0.05, it.w - 0.4, 0.004, it.d - 0.3, M.leather, { radius: 0, shadow: false });
    for (const s of [-1, 1]) {
      this.box(x + s * (it.w / 2 - 0.27), 0.37, z, 0.46, 0.7, it.d - 0.1, M.walnut, { radius: 0.005, grain: 'y' });
      for (let k = 0; k < 3; k++) {
        this.box(x + s * (it.w / 2 - 0.27), 0.16 + k * 0.22, z + it.d / 2 - 0.045, 0.42, 0.2, 0.012, M.walnut, { radius: 0.003, grain: 'x' });
        this.mesh(new THREE.SphereGeometry(0.012, 16, 12), M.bronze, x + s * (it.w / 2 - 0.27), 0.16 + k * 0.22, z + it.d / 2 - 0.03);
      }
    }
    // the ledger, a scale, coins in piles, a lamp
    this.openBook(x + 0.1, 0.77, z + 0.12, 0.05);
    const sx = x - 0.55;
    const sz = z - 0.1;
    this.turned(sx, 0.765, sz, [[0, 0], [0.09, 0], [0.09, 0.012], [0.02, 0.03], [0.012, 0.05], [0.01, 0.32], [0.016, 0.335], [0, 0.35]], M.bronze, { seg: 36 });
    this.pipe([[sx - 0.17, 1.075, sz], [sx, 1.1, sz], [sx + 0.17, 1.085, sz]], 0.006, M.bronze, { seg: 10 });
    for (const [dx, y] of [[-0.17, 0.85], [0.17, 0.86]]) {
      this.turned(sx + dx, y, sz, [[0, 0], [0.04, 0.006], [0.065, 0.024], [0.063, 0.025], [0.038, 0.009], [0, 0.003]], M.bronze, { seg: 32 });
      for (let k = 0; k < 3; k++) this.pipe([[sx + dx, 1.07, sz], [sx + dx + Math.cos((k / 3) * TAU) * 0.06, y + 0.024, sz + Math.sin((k / 3) * TAU) * 0.06]], 0.0012, M.bronze, { seg: 1, sides: 4, shadow: false });
    }
    const r = rng(17);
    for (let k = 0; k < 9; k++) {
      const n = 3 + Math.floor(r() * 9);
      this.cyl(x + 0.42 + (k % 3) * 0.055 + r() * 0.008, 0.767 + n * 0.0022, z - 0.2 + Math.floor(k / 3) * 0.052, 0.0215, 0.0215, n * 0.0044, M.gold, { seg: 28 });
    }
    this.put('desk-lamp', x + it.w / 2 - 0.18, 0.766, z - 0.18, { s: 0.55, ry: -0.8, lamp: 'treasury' });
  },

  make_pillar(it) {
    const [x, z] = this.center(it);
    this.cyl(x, OUTER_H / 2, z, 0.24, 0.24, OUTER_H, this.mats.travertine, { seg: 72 });
    this.cyl(x, 0.05, z, 0.27, 0.27, 0.1, this.mats.section, { seg: 72 });
  },

  // ---- the maker lab ----

  // a big 3D printer at work: its bed, the head that moves, a part growing
  make_furnace(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const h = 1.95;
    this.box(x - 0.02, 0.3, z, it.w - 0.06, 0.6, it.d - 0.1, M.darkMetal, { radius: 0.012 });
    this.box(x - 0.02, h - 0.12, z, it.w - 0.06, 0.24, it.d - 0.1, M.darkMetal, { radius: 0.012 });
    this.box(it.x + 0.08, 1.15, z, 0.06, 1.1, it.d - 0.1, M.darkMetal, { radius: 0 });
    for (const sx of [-1, 1]) for (const s of [-1, 1]) this.box(x - 0.02 + sx * (it.w / 2 - 0.07), 1.15, z + s * (it.d / 2 - 0.1), 0.07, 1.15, 0.07, M.darkMetal, { radius: 0.008 });
    for (const s of [-1, 1]) this.box(x - 0.02, 1.15, z + s * (it.d / 2 - 0.075), it.w - 0.2, 1.1, 0.01, M.clear, { radius: 0, shadow: false });
    this.box(it.x + it.w - 0.06, 1.15, z, 0.01, 1.1, it.d - 0.26, M.clear, { radius: 0, shadow: false });
    this.pipe([[it.x + it.w - 0.03, 0.95, z + 0.55], [it.x + it.w - 0.0, 1.0, z + 0.55], [it.x + it.w - 0.0, 1.3, z + 0.55], [it.x + it.w - 0.03, 1.35, z + 0.55]], 0.012, M.steel, { seg: 12 });
    this.box(x, 0.63, z, 0.95, 0.03, 1.05, M.steel, { radius: 0.004 });
    this.box(x - 0.02, h - 0.262, z, it.w - 0.3, 0.014, 0.05, M.light('#e8f1ff', 2.2), { radius: 0, shadow: false });
    // a vase of filament, half made
    const twist = new THREE.CylinderGeometry(0.17, 0.12, 0.42, 72, 40, true);
    const p = twist.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / 0.42 + 0.5;
      const a = Math.atan2(p.getZ(i), p.getX(i)) + t * 1.2;
      const rr = Math.hypot(p.getX(i), p.getZ(i)) * (1 + 0.13 * Math.sin(a * 6) + 0.12 * Math.sin(t * Math.PI));
      p.setX(i, Math.cos(a) * rr);
      p.setZ(i, Math.sin(a) * rr);
    }
    twist.computeVertexNormals();
    this.mesh(twist, M.paint('#e8703a', { roughness: 0.38, side: THREE.DoubleSide }), x, 0.855, z + 0.05);
    // the gantry: two rails, and the head on its beam
    for (const s of [-1, 1]) this.pipe([[x - 0.5, 1.5, z + s * 0.58], [x + 0.5, 1.5, z + s * 0.58]], 0.013, M.chrome, { seg: 1 });
    const beam = new THREE.Group();
    beam.position.set(x, 1.5, z);
    this.scene.add(beam);
    const head = new THREE.Group();
    beam.add(head);
    const add = (geo, mat, gx, gy, gz, to) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(gx, gy, gz);
      m.castShadow = true;
      to.add(m);
      this.note(m);
    };
    add(new THREE.CylinderGeometry(0.013, 0.013, 1.18, 16).rotateX(Math.PI / 2), M.chrome, 0, 0, 0, beam);
    add(roundedBox(0.13, 0.16, 0.13, 0.015), M.blackPlastic, 0, -0.03, 0, head);
    add(new THREE.ConeGeometry(0.022, 0.05, 20).rotateX(Math.PI), M.bronze, 0, -0.135, 0, head);
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.008, 20), M.light('#ffb36b', 3), 0, -0.112, 0, head);
    this.printer = { beam, head, x, z };
    this.box(it.x + it.w - 0.035, h - 0.12, z - 0.35, 0.012, 0.13, 0.24, M.light('#58c4ff', 1), { shadow: false, radius: 0 });
    this.roomLight.lamp('forge', x + 0.1, 1.55, z, '#eaf2ff', 1.2, { reach: 2.6 });
  },

  // a robot arm on its plinth, building something
  make_anvil(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.33, z, 0.44, 0.66, 0.42, M.darkMetal, { radius: 0.012 });
    this.box(x, 0.02, z, 0.6, 0.04, 0.56, M.steel, { radius: 0.004 });
    this.cyl(x, 0.69, z, 0.15, 0.17, 0.07, M.whitePlastic, { seg: 56 });
    const arm = new THREE.Group();
    arm.position.set(x, 0.72, z);
    this.scene.add(arm);
    const white = M.whitePlastic;
    const accent = M.paint('#e8772c', { roughness: 0.36 });
    const add = (to, geo, mat, px = 0, py = 0, pz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      to.add(m);
      this.note(m);
      return m;
    };
    const joint = (to, r, w) => {
      add(to, new THREE.CylinderGeometry(r, r, w, 40).rotateX(Math.PI / 2), white);
      for (const s of [-1, 1]) add(to, new THREE.CylinderGeometry(r * 0.78, r * 0.78, 0.012, 40).rotateX(Math.PI / 2), accent, 0, 0, s * (w / 2 + 0.004));
    };
    add(arm, new THREE.CylinderGeometry(0.11, 0.135, 0.14, 48), white, 0, 0.07, 0);
    const a1 = new THREE.Group();
    a1.position.y = 0.17;
    arm.add(a1);
    joint(a1, 0.09, 0.19);
    add(a1, new THREE.CapsuleGeometry(0.062, 0.36, 12, 32), white, 0, 0.25, 0.0);
    const a2 = new THREE.Group();
    a2.position.y = 0.5;
    a1.add(a2);
    joint(a2, 0.075, 0.17);
    add(a2, new THREE.CapsuleGeometry(0.048, 0.28, 12, 32), white, 0, 0.2, 0);
    const a3 = new THREE.Group();
    a3.position.y = 0.4;
    a2.add(a3);
    joint(a3, 0.052, 0.12);
    add(a3, new THREE.CylinderGeometry(0.034, 0.04, 0.09, 28), M.darkMetal, 0, 0.07, 0);
    for (const s of [-1, 1]) {
      add(a3, roundedBox(0.016, 0.075, 0.03, 0.005), M.darkMetal, s * 0.028, 0.15, 0);
      add(a3, roundedBox(0.012, 0.04, 0.026, 0.004), M.steel, s * 0.018, 0.19, 0);
    }
    this.robotArm = { a1, a2, a3, base: arm };
  },

  make_forgebench(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const top = 0.92;
    this.box(x, top, z, it.w, 0.05, it.d, M.oak, { radius: 0.006, grain: 'x' });
    for (const s of [-1, 1]) {
      for (const d of [-1, 1]) this.box(x + s * (it.w / 2 - 0.06), top / 2 - 0.02, z + d * (it.d / 2 - 0.06), 0.055, top - 0.05, 0.055, M.darkMetal, { radius: 0.004 });
      this.box(x + s * (it.w / 2 - 0.06), 0.18, z, 0.04, 0.04, it.d - 0.12, M.darkMetal, { radius: 0.004 });
    }
    this.box(x, 0.2, z, it.w - 0.12, 0.02, it.d - 0.12, M.steel, { radius: 0.003 });
    this.put('tool-chest', x - 0.42, 0.21, z, { s: 0.9 });
    this.box(x + 0.4, 0.37, z, 0.5, 0.32, 0.4, M.cardboard, { radius: 0.004 });
    // on it: a vice, a microscope, a board of electronics, a soldering station
    this.put('vice', x - it.w / 2 + 0.2, top + 0.024, z + 0.1, { ry: 0, s: 0.85 });
    this.put('microscope', x + 0.55, top + 0.025, z - 0.04, { ry: 0.4, s: 0.95 });
    this.box(x - 0.1, top + 0.027, z + 0.05, 0.62, 0.004, 0.42, M.paint('#274a3a', { roughness: 0.9 }), { radius: 0, shadow: false });
    this.circuit(x - 0.12, top + 0.031, z + 0.06, 0.24, 0.16);
    this.put('tape', x + 0.2, top + 0.025, z + 0.2, { ry: 1.2 });
    this.pipe([[x - 0.35, top + 0.04, z - 0.2], [x - 0.35, top + 0.45, z - 0.22], [x - 0.2, top + 0.6, z - 0.1]], 0.012, M.darkMetal, { seg: 16 });
    this.cyl(x - 0.16, top + 0.58, z - 0.07, 0.03, 0.09, 0.07, M.darkMetal, { seg: 32 });
    this.cyl(x - 0.16, top + 0.542, z - 0.07, 0.07, 0.07, 0.006, this.lampMat('forge'), { seg: 32, shadow: false });
    this.roomLight.lamp('forge', x - 0.16, top + 0.52, z - 0.02, '#fff0d8', 0.9, { down: 0.6, reach: 2 });
  },

  circuit(x, y, z, w, d) {
    const M = this.mats;
    this.box(x, y, z, w, 0.004, d, M.paint('#1c6a45', { roughness: 0.4 }), { radius: 0.001, shadow: false });
    const r = rng(23);
    for (let k = 0; k < 22; k++) this.box(x + (r() - 0.5) * w * 0.86, y + 0.006, z + (r() - 0.5) * d * 0.86, 0.008 + r() * 0.026, 0.006 + r() * 0.008, 0.008 + r() * 0.02, [M.blackPlastic, M.steel, M.gold][Math.floor(r() * 3)], { radius: 0, shadow: false });
  },

  // a steel sink (the 2.5D hall's quenching tub)
  make_quench(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.42, z, it.w - 0.04, 0.78, it.d - 0.04, M.steel, { radius: 0.01 });
    for (const [dx, dz, w, d] of [[0, it.d / 2 - 0.035, it.w, 0.07], [0, -it.d / 2 + 0.05, it.w, 0.1], [it.w / 2 - 0.035, 0, 0.07, it.d - 0.16], [-it.w / 2 + 0.035, 0, 0.07, it.d - 0.16]]) this.box(x + dx, 0.86, z + dz, w, 0.03, d, M.steel, { radius: 0.006 });
    this.box(x, 0.822, z + 0.02, it.w - 0.12, 0.006, it.d - 0.16, M.darkMetal, { radius: 0, shadow: false });
    this.pipe([[x, 0.87, z - it.d / 2 + 0.05], [x, 1.14, z - it.d / 2 + 0.05], [x, 1.2, z - it.d / 2 + 0.14], [x, 1.12, z - 0.08]], 0.012, M.chrome, { seg: 24 });
  },

  // a laser cutter on its stand
  make_grindstone(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.36, z, it.w - 0.06, 0.68, it.d - 0.06, M.darkMetal, { radius: 0.01 });
    this.box(x, 0.84, z, it.w, 0.28, it.d, M.whitePlastic, { radius: 0.02 });
    this.box(x, 0.99, z + 0.02, it.w - 0.12, 0.014, it.d - 0.14, M.clear, { radius: 0, shadow: false });
    this.box(x, 0.975, z + 0.02, it.w - 0.16, 0.006, it.d - 0.18, M.darkMetal, { radius: 0, shadow: false });
    this.box(x + 0.22, 0.9, z + it.d / 2 + 0.004, 0.18, 0.08, 0.008, M.light('#58c4ff', 0.9), { radius: 0, shadow: false });
    this.cyl(x - 0.25, 0.91, z + it.d / 2 + 0.01, 0.022, 0.022, 0.02, M.paint('#c23a2a'), { seg: 24 }).rotation.x = Math.PI / 2;
    this.pipe([[x + 0.2, 0.9, z - it.d / 2], [x + 0.22, 1.5, z - it.d / 2 + 0.05], [x + 0.3, 2.6, z - it.d / 2 + 0.1]], 0.05, M.steel, { seg: 20, sides: 14 });
  },

  // a pegboard with the real tools
  make_toolrack(it) {
    const [, z] = this.center(it);
    const M = this.mats;
    const x = it.x + it.w - 0.06;
    this.box(x, 1.5, z, 0.025, 1.05, it.d, M.paint('#c9b48d', { roughness: 0.9 }), { radius: 0.003 });
    const hang = (dz, dy, make) => make(x - 0.03, 1.5 + dy, z + dz);
    const steel = M.steel;
    const grip = M.paint('#b8432f', { roughness: 0.55 });
    hang(-0.48, 0.2, (a, b, c) => {
      this.box(a, b - 0.05, c, 0.018, 0.26, 0.026, M.oak, { radius: 0.006, grain: 'y' });
      this.box(a, b + 0.09, c, 0.026, 0.032, 0.11, steel, { radius: 0.006 });
    });
    for (let k = 0; k < 5; k++) hang(-0.3 + k * 0.075, 0.22 - k * 0.012, (a, b, c) => {
      this.box(a, b - 0.04, c, 0.008, 0.2 - k * 0.018, 0.016, steel, { radius: 0.002 });
      this.mesh(new THREE.TorusGeometry(0.014, 0.0055, 8, 20), steel, a, b + 0.065 - k * 0.009, c, { ry: Math.PI / 2 });
    });
    for (let k = 0; k < 4; k++) hang(0.2 + k * 0.085, 0.2, (a, b, c) => {
      this.cyl(a, b + 0.03, c, 0.013, 0.011, 0.09, k % 2 ? grip : M.paint('#2f5f86'), { seg: 14 });
      this.cyl(a, b - 0.07, c, 0.0035, 0.0035, 0.12, steel, { seg: 8 });
    });
    hang(-0.3, -0.24, (a, b, c) => {
      const saw = new THREE.Shape();
      saw.moveTo(-0.2, 0.05);
      saw.lineTo(0.2, 0.015);
      saw.lineTo(0.2, -0.015);
      saw.lineTo(-0.2, -0.05);
      this.mesh(new THREE.ExtrudeGeometry(saw, { depth: 0.002, bevelEnabled: false }), steel, a, b, c, { ry: Math.PI / 2 });
      this.box(a, b, c + 0.25, 0.02, 0.12, 0.1, M.oak, { radius: 0.01 });
    });
    for (const s of [-1, 1]) hang(0.28 + s * 0.02, -0.2, (a, b, c) => this.pipe([[a, b + 0.09, c - s * 0.012], [a, b, c], [a, b - 0.12, c + s * 0.045]], 0.0085, s > 0 ? grip : grip, { seg: 10 }));
    this.box(x - 0.09, 0.93, z, 0.16, 0.02, it.d, M.oak, { radius: 0.004, grain: 'z' });
    for (let k = 0; k < 4; k++) this.box(x - 0.09, 0.99, z - 0.45 + k * 0.3, 0.13, 0.1, 0.24, M.paint(['#b8432f', '#d9a52a', '#2f5f86', '#4d7a4a'][k], { roughness: 0.6 }), { radius: 0.008 });
  },

  // ---- the corridors ----

  // a water cooler
  make_well(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 0.5, z, 0.33, 1.0, 0.33, M.whitePlastic, { radius: 0.03 });
    this.box(x, 0.76, z + 0.16, 0.24, 0.2, 0.02, M.blackPlastic, { radius: 0.008 });
    this.box(x, 0.665, z + 0.185, 0.2, 0.014, 0.07, M.steel, { radius: 0.004 });
    for (const [dx, c] of [[-0.05, '#3a7fc4'], [0.05, '#c4473a']]) this.box(x + dx, 0.81, z + 0.18, 0.03, 0.035, 0.03, M.paint(c, { roughness: 0.4 }), { radius: 0.006 });
    this.waterMat ||= new THREE.MeshPhysicalMaterial({ color: '#8fc4e6', roughness: 0.06, transparent: true, opacity: 0.42, depthWrite: false });
    this.turned(x, 1.0, z, [[0, 0], [0.05, 0], [0.055, 0.03], [0.13, 0.08], [0.138, 0.11], [0.135, 0.17], [0.14, 0.2], [0.135, 0.26], [0.14, 0.31], [0.13, 0.36], [0, 0.375]], this.waterMat, { seg: 48, shadow: false });
    for (let k = 0; k < 6; k++) this.turned(x + 0.225, 0.62 + k * 0.016, z + 0.05, [[0.022, 0], [0.034, 0.08], [0.033, 0.08], [0.021, 0.002]], M.paper, { seg: 20, shadow: false });
    this.cyl(x + 0.225, 0.7, z + 0.05, 0.04, 0.04, 0.26, M.clear, { seg: 24, shadow: false });
  },

  // parcels that came today
  make_crates(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const tape = M.paint('#8a6a3c', { roughness: 0.35 });
    for (const [dx, y, dz, w, h, d, ry] of [[-0.16, 0, 0, 0.62, 0.42, 0.5, 0.05], [0.33, 0, 0.05, 0.36, 0.3, 0.42, -0.12], [-0.12, 0.42, -0.02, 0.44, 0.3, 0.36, 0.2], [0.32, 0.3, 0.04, 0.3, 0.2, 0.3, 0.3]]) {
      this.box(x + dx, y + h / 2, z + dz, w, h, d, M.cardboard, { radius: 0.003, rotY: ry });
      this.box(x + dx, y + h + 0.0006, z + dz, w, 0.001, 0.05, tape, { radius: 0, rotY: ry, shadow: false });
      this.box(x + dx + Math.sin(ry) * (d / 2 + 0.001), y + h * 0.6, z + dz + Math.cos(ry) * (d / 2 + 0.001), 0.14, 0.09, 0.001, M.paper, { radius: 0, rotY: ry, shadow: false });
    }
  },

  // ---- each agent's craft ----

  make_telescope(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.5;
      this.pipe([[x, 1.12, z], [x + Math.sin(a) * 0.32, 0, z + Math.cos(a) * 0.32]], 0.016, M.walnut, { seg: 1 });
    }
    this.mesh(new THREE.TorusGeometry(0.17, 0.005, 6, 48), M.bronze, x, 0.55, z, { rx: Math.PI / 2 });
    const g = new THREE.Group();
    g.position.set(x, 1.24, z);
    g.rotation.set(-0.42, 0.35, 0);
    this.static.add(g);
    const tube = (r1, r2, len, at, mat) => {
      const m = this.cyl(0, 0, at, r1, r2, len, mat, { seg: 48, group: g });
      m.rotation.x = Math.PI / 2;
    };
    tube(0.052, 0.052, 0.62, -0.16, M.bronze);
    tube(0.06, 0.06, 0.06, -0.47, M.darkMetal);
    tube(0.041, 0.041, 0.22, 0.24, M.bronze);
    tube(0.03, 0.03, 0.14, 0.4, M.darkMetal);
    tube(0.056, 0.056, 0.03, 0.12, M.darkMetal);
    this.cyl(x, 1.16, z, 0.03, 0.04, 0.09, M.darkMetal, { seg: 24 });
  },

  // the analyst's market wall: a curved screen on a high table, its chart alive
  make_alchemy(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.box(x, 1.02, z, it.w, 0.03, it.d * 0.62, M.walnut, { radius: 0.006, grain: 'x' });
    this.box(x, 0.51, z - 0.05, 0.07, 1.0, 0.07, M.darkMetal, { radius: 0.01 });
    this.box(x, 0.014, z, 0.56, 0.028, 0.46, M.darkMetal, { radius: 0.01 });
    const canvas = makeCanvas(1024, 512);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const R = 1.1;
    const arc = 0.78;
    const face = new THREE.CylinderGeometry(R, R, 0.42, 40, 1, true, Math.PI - arc / 2, arc);
    face.scale(-1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: tex, emissiveIntensity: 1, roughness: 0.25, side: THREE.DoubleSide });
    const m = new THREE.Mesh(face, mat);
    m.position.set(x, 1.36, z + R - 0.2);
    m.userData.dynamic = true;
    this.static.add(m);
    this.note(m);
    const shell = new THREE.CylinderGeometry(R + 0.012, R + 0.012, 0.445, 40, 1, true, Math.PI - arc / 2 - 0.012, arc + 0.024);
    this.mesh(shell, M.paint('#131416', { roughness: 0.46, side: THREE.DoubleSide }), x, 1.36, z + R - 0.2);
    this.box(x, 1.1, z - 0.17, 0.05, 0.14, 0.03, M.darkMetal, { radius: 0.006 });
    this.marketBoard = { canvas, ctx: canvas.getContext('2d'), tex, at: -1, data: null };
    this.mug(x + 0.28, 1.036, z + 0.12, 2);
  },

  // the writer's lectern: an open book under a brass lamp
  make_lectern(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    this.turned(x, 0, z, [[0, 0], [0.2, 0], [0.205, 0.02], [0.07, 0.06], [0.038, 0.12], [0.032, 0.6], [0.045, 0.98], [0.06, 1.02], [0, 1.03]], M.walnut, { seg: 48 });
    const g = new THREE.Group();
    g.position.set(x, 1.06, z);
    g.rotation.x = 0.42;
    this.static.add(g);
    this.box(0, 0, 0, 0.56, 0.026, 0.42, M.walnut, { group: g, radius: 0.006, grain: 'x' });
    this.box(0, 0.024, 0.2, 0.56, 0.03, 0.02, M.walnut, { group: g, radius: 0.005, grain: 'x' });
    const back = this.static;
    this.static = g;
    this.openBook(0, 0.014, 0.02, 0);
    this.static = back;
    this.pipe([[x - 0.24, 1.14, z - 0.16], [x - 0.22, 1.42, z - 0.16], [x, 1.5, z - 0.08]], 0.007, M.bronze, { seg: 20 });
    this.cyl(x, 1.485, z - 0.07, 0.022, 0.022, 0.24, M.bronze, { seg: 20 }).rotation.z = Math.PI / 2;
    this.box(x, 1.462, z - 0.066, 0.2, 0.008, 0.02, this.lampMat(this.groupAt(x, z)), { radius: 0, shadow: false });
  },

  // the engineer's own rack
  make_workbench(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 0.66;
    const h = 1.5;
    this.box(x, h / 2, z, w, h, 0.62, M.blackPlastic, { radius: 0.008 });
    this.rackMat ||= this.rackFront();
    this.mesh(new THREE.PlaneGeometry(w - 0.06, h - 0.08), this.rackMat, x, h / 2, z + 0.3125, { shadow: false });
    this.put('ivy', x + 0.12, h, z, { s: 0.4 });
    this.circuit(x - 0.14, h + 0.004, z + 0.1, 0.2, 0.14);
    this.roomLight.lamp('always', x, 0.8, z + 0.5, '#5fe0b0', 0.12, { reach: 1.4, bounce: 0.2 });
  },

  // the marketer's mood board: photos, notes and swatches pinned to cork
  make_noticeboard(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 0.95;
    const h = 1.1;
    this.box(x, 1.4, z, w + 0.05, h + 0.05, 0.03, M.oak, { radius: 0.006 });
    const c = makeCanvas(768, 896);
    const g = c.getContext('2d');
    const r = rng(41);
    g.fillStyle = '#b98f5c';
    g.fillRect(0, 0, 768, 896);
    for (let k = 0; k < 14000; k++) {
      g.fillStyle = r() < 0.5 ? 'rgba(90,60,30,0.28)' : 'rgba(230,195,140,0.3)';
      g.fillRect(r() * 768, r() * 896, 2 + r() * 3, 2 + r() * 2);
    }
    const cards = [[60, 60, 250, 180, 0], [360, 50, 330, 230, 1], [70, 290, 200, 250, 2], [310, 330, 210, 160, 3], [560, 330, 150, 190, 0], [90, 600, 270, 200, 1], [420, 560, 280, 260, 2]];
    cards.forEach(([cx, cy, cw, ch, k], i) => {
      g.save();
      g.translate(cx + cw / 2, cy + ch / 2);
      g.rotate((r() - 0.5) * 0.09);
      g.shadowColor = 'rgba(0,0,0,0.45)';
      g.shadowBlur = 12;
      g.shadowOffsetY = 5;
      g.fillStyle = '#f7f4ec';
      g.fillRect(-cw / 2, -ch / 2, cw, ch);
      g.shadowColor = 'transparent';
      const pal = [['#f28f3b', '#c8553d'], ['#7ab6cf', '#2d5f7d'], ['#e7c86b', '#8a6a34'], ['#d7a0b0', '#7a3b4c']][k];
      const grd = g.createLinearGradient(0, -ch / 2, 0, ch / 2);
      grd.addColorStop(0, pal[0]);
      grd.addColorStop(1, pal[1]);
      g.fillStyle = grd;
      g.fillRect(-cw / 2 + 10, -ch / 2 + 10, cw - 20, ch - (i % 2 ? 20 : 48));
      g.fillStyle = 'rgba(255,255,255,0.75)';
      for (let b = 0; b < 3; b++) {
        g.beginPath();
        g.arc((r() - 0.5) * cw * 0.6, (r() - 0.5) * ch * 0.4, 10 + r() * 30, 0, TAU);
        g.fill();
      }
      g.fillStyle = ['#d33a2c', '#2b6cb0', '#e0a92e'][i % 3];
      g.beginPath();
      g.arc(0, -ch / 2 + 10, 8, 0, TAU);
      g.fill();
      g.restore();
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.9 })));
    face.position.set(x, 1.4, z + 0.0162);
    face.userData.dynamic = true;
    face.receiveShadow = true;
    this.static.add(face);
    this.note(face);
    for (const dx of [-0.4, 0.4]) {
      this.pipe([[x + dx, 0, z + 0.2], [x + dx, 0.05, z], [x + dx, 0.88, z]], 0.012, M.darkMetal, { seg: 10 });
      this.pipe([[x + dx, 0, z - 0.2], [x + dx, 0.05, z]], 0.012, M.darkMetal, { seg: 4 });
    }
  },

  // the strategist's whiteboard, a plan half drawn on it
  make_armorstand(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 1.05;
    const h = 0.95;
    this.box(x, 1.4, z, w + 0.04, h + 0.04, 0.026, M.alu, { radius: 0.008 });
    const c = makeCanvas(1024, 928);
    const g = c.getContext('2d');
    g.fillStyle = '#f3f4f2';
    g.fillRect(0, 0, 1024, 928);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const pen = (col, wd) => {
      g.strokeStyle = col;
      g.lineWidth = wd;
    };
    const wob = rng(52);
    const line = (pts) => {
      g.beginPath();
      pts.forEach(([a, b], i) => (i ? g.lineTo(a + wob() * 4, b + wob() * 4) : g.moveTo(a, b)));
      g.stroke();
    };
    pen('#28518f', 7);
    for (const [bx, by] of [[90, 130], [420, 90], [740, 150], [420, 380]]) line([[bx, by], [bx + 200, by], [bx + 200, by + 110], [bx, by + 110], [bx, by]]);
    pen('#c2402f', 6);
    line([[296, 180], [410, 150]]);
    line([[626, 146], [730, 190]]);
    line([[520, 206], [520, 370]]);
    pen('#2f7d4f', 7);
    line([[110, 820], [110, 580]]);
    line([[110, 820], [420, 820]]);
    line([[120, 790], [190, 740], [250, 760], [320, 660], [410, 600]]);
    pen('#333333', 5);
    for (let k = 0; k < 5; k++) {
      line([[560, 600 + k * 54], [585, 600 + k * 54], [585, 625 + k * 54], [560, 625 + k * 54], [560, 600 + k * 54]]);
      line([[610, 614 + k * 54], [700 + wob() * 200, 614 + k * 54]]);
      if (k < 3) line([[562, 612 + k * 54], [572, 624 + k * 54], [592, 594 + k * 54]]);
    }
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.roomLight.light(new THREE.MeshStandardMaterial({ map: toTexture(c), roughness: 0.22 })));
    face.position.set(x, 1.4, z + 0.0142);
    face.userData.dynamic = true;
    face.receiveShadow = true;
    this.static.add(face);
    this.note(face);
    this.box(x, 0.9, z + 0.05, w * 0.6, 0.012, 0.07, M.alu, { radius: 0.004 });
    ['#28518f', '#c2402f', '#2f7d4f'].forEach((col, k) => {
      const p = this.cyl(x - 0.12 + k * 0.14, 0.914, z + 0.05, 0.0075, 0.0075, 0.12, M.paint(col, { roughness: 0.4 }), { seg: 14 });
      p.rotation.z = Math.PI / 2;
    });
    for (const dx of [-0.46, 0.46]) {
      this.box(x + dx, 0.47, z, 0.03, 0.92, 0.03, M.alu, { radius: 0.006 });
      this.box(x + dx, 0.035, z, 0.03, 0.03, 0.44, M.alu, { radius: 0.006 });
      for (const dz of [-0.19, 0.19]) this.mesh(new THREE.TorusGeometry(0.018, 0.009, 8, 16), M.rubber, x + dx, 0.024, z + dz, { ry: Math.PI / 2 });
    }
  },

  // the designer's easel, a painting on it and paints beside
  make_easel(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    for (const s of [-1, 1]) this.pipe([[x + s * 0.3, 0.01, z + 0.14], [x + s * 0.05, 1.72, z - 0.08]], 0.014, M.oak, { seg: 1 });
    this.pipe([[x, 0.01, z - 0.34], [x, 1.55, z - 0.07]], 0.013, M.oak, { seg: 1 });
    this.box(x, 0.78, z + 0.045, 0.62, 0.024, 0.06, M.oak, { radius: 0.005, grain: 'x' });
    const art = new THREE.Mesh(roundedBox(0.66, 0.84, 0.022, 0.003), [M.paper, M.paper, M.paper, M.paper, this.roomLight.light(new THREE.MeshStandardMaterial({ map: this.canvasArt(0.66, 0.84, 77), roughness: 0.7 })), M.paper]);
    art.geometry = new THREE.BoxGeometry(0.66, 0.84, 0.022);
    art.position.set(x, 1.215, z + 0.01);
    art.rotation.x = -0.12;
    art.castShadow = true;
    art.userData.dynamic = true;
    this.static.add(art);
    this.note(art);
    // the palette table
    this.put('side-table', x + 0.05, 0, z + 0.55, { s: 0.7 });
    const cols = ['#c8432f', '#e8a22e', '#3d7ab8', '#4f8a4a', '#f2efe6', '#5a3a6e'];
    cols.forEach((c, k) => this.cyl(x - 0.12 + (k % 3) * 0.11, 0.4, z + 0.48 + Math.floor(k / 3) * 0.12, 0.028, 0.026, 0.045, M.paint(c, { roughness: 0.3 }), { seg: 24 }));
  },

  // the finance desk's safe, its door ajar on gold
  make_goldchest(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const s = 0.62;
    this.box(x, 0.07, z, s - 0.06, 0.14, s - 0.06, M.blackPlastic, { radius: 0.004 });
    for (const [dx, dy, w, h] of [[0, s / 2 - 0.02, s, 0.05], [0, -s / 2 + 0.02, s, 0.05], [-s / 2 + 0.025, 0, 0.05, s], [s / 2 - 0.025, 0, 0.05, s]]) this.box(x + dx, 0.14 + s / 2 + dy, z, w, h, s, M.darkMetal, { radius: 0.008 });
    this.box(x, 0.14 + s / 2, z - s / 2 + 0.03, s - 0.04, s - 0.04, 0.05, M.darkMetal, { radius: 0 });
    this.box(x, 0.14 + s / 2, z, s - 0.1, 0.014, s - 0.1, M.steel, { radius: 0 });
    for (let k = 0; k < 10; k++) this.box(x - 0.13 + (k % 3) * 0.13, 0.2 + Math.floor(k / 3) * 0.052, z + 0.02, 0.115, 0.048, 0.24, M.gold, { radius: 0.008 });
    for (let k = 0; k < 5; k++) this.cyl(x - 0.16 + k * 0.08, 0.5, z + 0.05, 0.03, 0.03, 0.04 + (k % 3) * 0.03, M.gold, { seg: 28 });
    const door = new THREE.Group();
    door.position.set(x + s / 2 - 0.01, 0.14 + s / 2, z + s / 2);
    door.rotation.y = 1.15;
    this.static.add(door);
    this.box(-s / 2, 0, 0.03, s - 0.02, s - 0.02, 0.07, M.darkMetal, { group: door, radius: 0.012 });
    this.cyl(-s / 2, 0.05, 0.08, 0.05, 0.055, 0.03, M.chrome, { group: door, seg: 40 }).rotation.x = Math.PI / 2;
    this.mesh(new THREE.TorusGeometry(0.06, 0.007, 8, 32), M.bronze, -s / 2, -0.11, 0.085, { group: door });
  },

  // the assistant's post: pigeonholes with letters, parcels on top
  make_scrollrack(it) {
    const [x, z] = this.center(it);
    const M = this.mats;
    const w = 0.8;
    const h = 1.12;
    const d = 0.36;
    this.box(x, h / 2, z - d / 2 + 0.01, w, h, 0.016, M.oak, { radius: 0, grain: 'y' });
    const r = rng(88);
    for (let k = 0; k <= 4; k++) this.box(x - w / 2 + 0.01 + (k * (w - 0.02)) / 4, h / 2, z, 0.018, h, d, M.oak, { radius: 0.002, grain: 'y' });
    for (let k = 0; k <= 5; k++) this.box(x, 0.012 + (k * (h - 0.024)) / 5, z, w, 0.018, d, M.oak, { radius: 0.002, grain: 'x' });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
      const n = Math.floor(r() * 5);
      for (let q = 0; q < n; q++) this.box(x - w / 2 + 0.105 + (i * (w - 0.02)) / 4 + (r() - 0.5) * 0.01, 0.028 + (j * (h - 0.024)) / 5 + q * 0.012, z + 0.02 + r() * 0.03, 0.15, 0.008, 0.24, [M.paper, M.cardboard, M.paint('#d8cfbc', { roughness: 0.9 })][Math.floor(r() * 3)], { radius: 0, shadow: false });
    }
    this.box(x - 0.16, h + 0.08, z, 0.32, 0.16, 0.26, M.cardboard, { radius: 0.003, rotY: 0.15 });
    this.put('clipboard', x + 0.2, h + 0.002, z, { ry: 0.3 });
  },
};
