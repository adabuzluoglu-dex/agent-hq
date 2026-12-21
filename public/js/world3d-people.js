// The agents as people in the 3D headquarters: real human bodies, faces,
// clothes and hair (public/models/people: built from MakeHuman's CC0 data by
// scripts/people, see the licence note there).
//
// The pack holds two figures. Every part (the skin, an outfit, shoes, a
// haircut, glasses…) comes with the shapes that move it (thinner, heavier,
// older, a wider jaw, a fuller mouth…), so a person is put together here
// from its look: the shapes are added up once, the colours tint neutral
// textures, and everything hangs on one skeleton of 54 joints, down to the
// fingers and the eyes.
//
// Three levels of detail: near (every part, blinking and talking), middle
// (simpler parts) and far (one small mesh in vertex colours, one draw). The
// far mesh always casts the person's shadow.

import * as THREE from 'three';
import { appearance, dressed } from './characters.js';

const DIR = '/models/people/';
let pack = null;
let loading = null;
const textures = new Map(); // file -> { tex, promise, ready }

// The face each of the eight choices has: how far it leans to a few shapes.
const FACES = {
  1: { caucasian: 0.75, eyes: 0.2 },
  2: { asian: 0.8, long: -0.15, cheeks: 0.3 },
  3: { caucasian: 0.95, long: 0.35, nose: 0.25 },
  4: { african: 0.85, lips: 0.3 },
  5: { african: 0.45, caucasian: 0.25, jawP: 0.2, long: 0.15 },
  6: { caucasian: 0.5, asian: 0.3, jawP: 0.35, nose: 0.35 },
  7: { asian: 0.45, caucasian: 0.3, eyes: 0.35, jawN: 0.35 },
  8: { african: 0.5, asian: 0.3, long: -0.25, cheeks: 0.4 },
};
const EXPRESSIONS = ['blink', 'jaw', 'smile', 'round', 'brow'];
// Curly hair has no mesh of its own: locks grown over the scalp, on a dark base.
const GROWN = {
  curly: { locks: 980, length: 0.047, width: 0.031, base: 0.012, droop: 0.5, kind: 'curl' },
  afro: { locks: 1100, length: 0.034, width: 0.032, base: 0.052, droop: 0, kind: 'frizz' },
};

export function loadPeople() {
  loading ||= (async () => {
    const get = async (f) => {
      const r = await fetch(DIR + f);
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r;
    };
    const meta = await (await get('people.json')).json();
    const buf = await (await get(`people.bin?v=${meta.bytes}`)).arrayBuffer();
    pack = { meta, buf, base: new Map(), names: Object.fromEntries(meta.bones.map((n, i) => [n, i])) };
    return pack;
  })().catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

function texture(file, srgb) {
  let t = textures.get(file);
  if (!t) {
    const tex = new THREE.Texture();
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    t = { tex, ready: false };
    t.promise = new Promise((done) => {
      const img = new Image();
      img.onload = () => {
        const show = () => {
          tex.image = img;
          tex.needsUpdate = true;
          t.ready = true;
          done(true);
        };
        // (decoded off the main thread, so showing it doesn't stop a frame)
        if (img.decode) img.decode().then(show, show);
        else show();
      };
      img.onerror = () => done(false);
      img.src = `${DIR}${file}.webp?v=${pack.meta.bytes}`;
    });
    textures.set(file, t);
  }
  return t;
}

// The parts a look is made of (their names in the pack) and the textures they need.
function wear(look) {
  const g = look.figure === 'woman' ? 'f' : 'm';
  const outfit = pack.meta.parts[`${g}/${look.outfit}`] ? look.outfit : 'shirt';
  const shoes = pack.meta.shoes[g][outfit];
  const grown = GROWN[look.cut];
  const hair = ['bald', 'buzz'].includes(look.cut) || grown ? '' : pack.meta.parts[`${g}/hair-${look.cut}`] ? `hair-${look.cut}` : 'hair-short';
  const parts = [`${g}/${outfit}`, `${g}/${shoes}`, `${g}/eyes`, `${g}/cornea`, `${g}/lashes`];
  if (hair) parts.push(`${g}/${hair}`);
  if (look.beard === 'full' && g === 'm') parts.push('m/beard');
  if (look.frames !== 'none') parts.push(`${g}/${look.frames}`);
  return { g, outfit, shoes, hair, grown, parts };
}
const FILES = {
  colour: (tex) => (['eye', 'lashes', 'beard'].includes(tex) || tex.startsWith('hair-') ? tex : `${tex}-c`),
};
const NORMALS = new Set(['m-shirt', 'm-knit', 'm-tee', 'f-suit', 'f-shirt', 'f-knit', 'f-tee', 'f-skirt', 'jacket', 'work', 'dress', 'boots', 'flats']);

function filesOf(look) {
  const w = wear(look);
  const out = [[`skin-${w.g}-c`, true], [`skin-${w.g}-m`, false], [`skin-${w.g}-n`, false]];
  for (const n of w.parts) {
    const { tex } = pack.meta.parts[n];
    if (!tex || tex === 'round' || tex === 'square') continue;
    out.push([FILES.colour(tex), true]);
    if (NORMALS.has(tex)) out.push([`${tex}-n`, false]);
  }
  return out;
}

// The pictures a look needs, loaded (so it shows whole at once).
export async function prepareLook(look) {
  await loadPeople();
  await Promise.all(filesOf(dressed(look)).map(([f, srgb]) => texture(f, srgb).promise));
}
export const lookReady = (look) => Boolean(pack) && filesOf(dressed(look)).every(([f]) => textures.get(f)?.ready);

// ---------- the numbers of a part ----------

const view = (Type, at, n) => new Type(pack.buf, at, n);

// What every person wearing a part shares: its texture coordinates, joints and triangles.
function base(name) {
  let b = pack.base.get(name);
  if (b) return b;
  const m = pack.meta.parts[name];
  const q = view(Uint16Array, m.pos, m.n * 3);
  const pos = new Float32Array(m.n * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = m.lo[i % 3] + (q[i] / 65535) * (m.hi[i % 3] - m.lo[i % 3]);
  const uq = view(Uint16Array, m.uv, m.n * 2);
  const uv = new Float32Array(m.n * 2);
  for (let i = 0; i < uv.length; i++) uv[i] = m.ulo[i % 2] + (uq[i] / 65535) * (m.uhi[i % 2] - m.ulo[i % 2]);
  const lod = m.lod.map(([at, n]) => view(Uint16Array, at, n));
  b = {
    m, pos, lod,
    uv: new THREE.BufferAttribute(uv, 2),
    si: new THREE.BufferAttribute(view(Uint8Array, m.si, m.n * 4), 4),
    sw: new THREE.BufferAttribute(view(Uint8Array, m.sw, m.n * 4), 4, true),
    weld: view(Uint16Array, m.weld, m.n),
    avg: view(Uint8Array, m.avg, m.n * 3),
    region: m.rg === undefined ? null : view(Uint8Array, m.rg, m.n),
  };
  pack.base.set(name, b);
  return b;
}

// Adds one shape (by its weight) to positions.
function addShape(out, m, key, w) {
  const s = m.morph[key];
  if (!s || !w) return;
  const k = (s.s / 32767) * w;
  if (s.at === undefined) {
    const d = view(Int16Array, s.d, s.n * 3);
    for (let i = 0; i < d.length; i++) out[i] += d[i] * k;
    return;
  }
  const at = view(Uint16Array, s.at, s.n);
  const d = view(Int16Array, s.d, s.n * 3);
  for (let i = 0; i < s.n; i++) {
    const j = at[i] * 3;
    out[j] += d[i * 3] * k;
    out[j + 1] += d[i * 3 + 1] * k;
    out[j + 2] += d[i * 3 + 2] * k;
  }
}

// How far a look goes to every shape.
function shapesOf(look) {
  const w = {};
  const add = (k, v) => {
    w[k] = (w[k] || 0) + v;
  };
  const f = FACES[look.face] || FACES[1];
  for (const [k, v] of Object.entries(f)) {
    // (the middle of the three is where the base shape already is)
    if (k === 'caucasian') {
      add('asian', -0.5 * v);
      add('african', -0.5 * v);
    } else add(k, v);
  }
  const c = (v, d = 50) => ((v ?? d) - 50) / 50;
  const jaw = c(look.jaw);
  add(jaw > 0 ? 'jawP' : 'jawN', Math.abs(jaw));
  add('nose', c(look.nose) * 0.8);
  add('lips', c(look.lips) * 0.9);
  add('cheeks', c(look.cheeks) * 0.8);
  add('old', Math.max(0, ((look.age ?? 30) - 25) / 75) * 1.05);
  const build = ((look.build ?? 45) - 42) / 58;
  add(build > 0 ? 'heavy' : 'thin', Math.min(1, Math.abs(build) * (build > 0 ? 0.95 : 1.3)));
  return w;
}

function shaped(b, shapes) {
  const pos = b.pos.slice();
  for (const [k, w] of Object.entries(shapes)) addShape(pos, b.m, k, w);
  return pos;
}

// Smooth normals over the texture's seams.
function normalsOf(pos, index, weld) {
  const acc = new Float32Array((weld.reduce((a, b) => Math.max(a, b), 0) + 1) * 3);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const k of [index[i], index[i + 1], index[i + 2]]) {
      const w = weld[k] * 3;
      acc[w] += nx;
      acc[w + 1] += ny;
      acc[w + 2] += nz;
    }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i] * 3;
    const l = Math.hypot(acc[w], acc[w + 1], acc[w + 2]) || 1;
    out[i * 3] = acc[w] / l;
    out[i * 3 + 1] = acc[w + 1] / l;
    out[i * 3 + 2] = acc[w + 2] / l;
  }
  return out;
}

// ---------- materials ----------

const lin = (hex) => new THREE.Color(hex);

// Light goes a little way into skin and comes out redder: past the edge of the
// light the red carries on, so faces look soft and alive instead of like plaster.
const SKIN_LIGHT = `
void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float ndl = dot( geometryNormal, directLight.direction );
  vec3 wrap = vec3( 0.40, 0.16, 0.09 );
  vec3 soft = clamp( ( vec3( ndl ) + wrap ) / ( ( 1.0 + wrap ) * ( 1.0 + wrap ) ), 0.0, 1.0 );
  reflectedLight.directDiffuse += soft * directLight.color * BRDF_Lambert( material.diffuseColor );
  vec3 spec = saturate( ndl ) * directLight.color;
  PhysicalMaterial oil = material;
  oil.roughness = material.roughness * 0.62;
  reflectedLight.directSpecular += spec * ( 0.72 * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material ) + 0.28 * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, oil ) );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Skin
`;

// Hair shines along its strands: two soft bands round the head, one white, one in the hair's colour.
const HAIR_LIGHT = `
uniform vec3 uHairTint;
float hqStrand( vec3 T, vec3 V, vec3 L, float p ) {
  float th = dot( T, normalize( L + V ) );
  return smoothstep( -1.0, 0.0, th ) * pow( max( 0.0, 1.0 - th * th ), p );
}
float hqShift = 0.0;
void RE_Direct_Hair( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float ndl = dot( geometryNormal, directLight.direction );
  float soft = saturate( ( ndl + 0.35 ) / 1.6 );
  reflectedLight.directDiffuse += soft * directLight.color * BRDF_Lambert( material.diffuseColor );
  vec3 down = ( viewMatrix * vec4( 0.0, -1.0, 0.0, 0.0 ) ).xyz;
  vec3 T = normalize( down - geometryNormal * dot( down, geometryNormal ) + vec3( 1e-4 ) );
  vec3 T1 = normalize( T + geometryNormal * ( hqShift - 0.06 ) );
  vec3 T2 = normalize( T + geometryNormal * ( hqShift + 0.16 ) );
  vec3 shine = vec3( 0.035 ) * hqStrand( T1, geometryViewDir, directLight.direction, 110.0 ) + uHairTint * 0.34 * hqStrand( T2, geometryViewDir, directLight.direction, 18.0 );
  reflectedLight.directSpecular += shine * directLight.color * saturate( ndl + 0.25 );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
`;

// (a colour picked on a screen is lighter than skin really is)
const skinTone = (look) => {
  const c = lin(look.skin);
  const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  return c.multiplyScalar(0.94 - 0.34 * Math.min(1, l / 0.8));
};

function skinMaterial(look, g) {
  const m = new THREE.MeshStandardMaterial({ color: skinTone(look), map: texture(`skin-${g}-c`, true).tex, normalMap: texture(`skin-${g}-n`, false).tex, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.56, metalness: 0, envMapIntensity: 0.85 });
  const hair = lin(look.hair);
  const u = {
    uMask: { value: texture(`skin-${g}-m`, false).tex },
    uHair: { value: hair },
    // brows, the beard's shadow, the shaved scalp
    uHairOn: { value: new THREE.Vector3(g === 'm' ? 0.95 : 0.85, look.beard === 'clean' ? (g === 'm' ? 0.1 : 0) : look.beard === 'stubble' ? 0.8 : 0.9, look.cut === 'bald' ? 0.14 : look.cut === 'buzz' ? 0.82 : GROWN[look.cut] ? 0.95 : 0.6) },
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uMask;\nuniform vec3 uHair;\nuniform vec3 uHairOn;')
      .replace('#include <map_fragment>', `
  vec3 hqDetail = texture2D( map, vMapUv ).rgb * 2.0;
  vec3 hqMask = texture2D( uMask, vMapUv ).rgb;
  float hqLip = smoothstep( 1.22, 1.5, hqDetail.r / max( hqDetail.g, 0.05 ) );
  diffuseColor.rgb *= hqDetail;
  diffuseColor.rgb = mix( diffuseColor.rgb, uHair * 0.42, smoothstep( 0.06, 0.62, hqMask.r ) * uHairOn.x );
  diffuseColor.rgb = mix( diffuseColor.rgb, mix( diffuseColor.rgb * 0.5, uHair * 0.6, 0.55 ), hqMask.g * uHairOn.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, uHair * 0.55, hqMask.b * uHairOn.z );`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix( roughnessFactor, 0.4, hqLip );
  roughnessFactor = mix( roughnessFactor, 0.85, max( hqMask.b * uHairOn.z, hqMask.g * uHairOn.y * 0.6 ) );`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${SKIN_LIGHT}`);
  };
  m.customProgramCacheKey = () => 'hq-skin';
  return m;
}

function hairMaterial(file, look, { cut = 0.4, tex = texture(file, true).tex } = {}) {
  const c = lin(look.hair);
  const m = new THREE.MeshStandardMaterial({ color: c.clone().multiplyScalar(2), map: tex, roughness: 0.66, metalness: 0, side: THREE.DoubleSide, alphaTest: cut, envMapIntensity: 0.4 });
  m.alphaToCoverage = true;
  const u = { uHairTint: { value: c.clone().lerp(new THREE.Color('#ffffff'), 0.07) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${HAIR_LIGHT}`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n  hqShift = ( texture2D( map, vMapUv ).g - 0.5 ) * 1.3;');
  };
  m.customProgramCacheKey = () => 'hq-hair';
  return m;
}

function clothMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(2, 2, 2), map: texture(`${tex}-c`, true).tex, vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.6, side: THREE.DoubleSide });
  if (NORMALS.has(tex)) {
    m.normalMap = texture(`${tex}-n`, false).tex;
    m.normalScale.set(1.1, 1.1);
  }
  // (the soft light along the edge of woven cloth)
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  float hqFuzz = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
  reflectedLight.indirectDiffuse += hqFuzz * 0.35 * reflectedLight.indirectDiffuse;
  reflectedLight.directDiffuse += hqFuzz * 0.3 * reflectedLight.directDiffuse;`);
  };
  m.customProgramCacheKey = () => 'hq-cloth';
  return m;
}

function eyeMaterial(look) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', map: texture('eye', true).tex, roughness: 0.32, metalness: 0, envMapIntensity: 0.7 });
  const u = { uIris: { value: lin(look.eyes) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uIris;')
      .replace('#include <map_fragment>', `
  vec4 hqEye = texture2D( map, vMapUv );
  diffuseColor.rgb = mix( hqEye.rgb, hqEye.rgb * ( uIris * 2.0 + 0.02 ), hqEye.a );`);
  };
  m.customProgramCacheKey = () => 'hq-eye';
  return m;
}

// Only what shines on something clear (the eyes' cornea, glasses).
const shineMaterial = () => new THREE.MeshStandardMaterial({ color: '#000000', roughness: 0.03, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 1.1 });

// Draws nothing, but still casts a shadow.
const unseen = () => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

// The drawing of the grown locks: four of them, strand by strand (its own
// shades, to be tinted like the other hair).
const lockDrawings = new Map();
function lockTexture(kind) {
  if (lockDrawings.has(kind)) return lockDrawings.get(kind);
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  let seed = kind === 'curl' ? 11 : 29;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // (a dark, full corner: the base under the locks)
  g.fillStyle = '#4a4a4a';
  g.fillRect(0, 500, 12, 12);
  g.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    const cx = k * 256 + 128;
    const strands = kind === 'curl' ? 26 : 70;
    for (let i = 0; i < strands; i++) {
      const x0 = cx + (r() - 0.5) * (kind === 'curl' ? 86 : 190);
      const turns = kind === 'curl' ? 2.4 + r() * 1.6 : 1 + r() * 5;
      const amp = kind === 'curl' ? 20 + r() * 34 : 5 + r() * 22;
      const phase = kind === 'curl' ? k * 1.7 + (r() - 0.5) * 1.5 : r() * 7;
      const top = kind === 'curl' ? 12 + r() * 70 : 10 + r() * 260;
      const lean = (r() - 0.5) * (kind === 'curl' ? 30 : 150);
      const n = 60;
      const tone = (r() - 0.5) * 0.16;
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const at = (q) => {
          const y = 512 - q * (512 - top);
          return [x0 + (x0 - cx) * q * 0.25 + lean * q * q + Math.sin(q * turns * 6.283 + phase) * amp * (0.35 + 0.65 * q), y];
        };
        const [xa, ya] = at(t);
        const [xb, yb] = at(t + 1.4 / n);
        // (the turn of the curl toward the light is brighter, the far side darker)
        const turn = Math.cos(t * turns * 6.283 + phase);
        const l = 0.42 + 0.24 * t + 0.2 * turn + tone;
        const v = Math.round(255 * Math.max(0.2, Math.min(1, l)));
        g.strokeStyle = `rgb(${v},${v},${v})`;
        g.lineWidth = (kind === 'curl' ? 9 : 5.5) * (1 - t * 0.6);
        g.beginPath();
        g.moveTo(xa, ya);
        g.lineTo(xb, yb);
        g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  lockDrawings.set(kind, t);
  return t;
}

// ---------- a person ----------

const UP = new THREE.Vector3(0, 1, 0);

export class Person {
  constructor(look) {
    this.look = dressed(look);
    const { look: k } = this;
    const { meta } = pack;
    const w = wear(k);
    this.figure = w.g;
    const shapes = shapesOf(k);
    this.shapes = shapes;
    this.root = new THREE.Group();
    // (its feet on the floor, its height by a gentle scale)
    this.scale = (w.g === 'm' ? 0.965 : 0.985) + (k.height ?? 50) * 0.0011;
    this.ground = -(meta.parts[`${w.g}/${w.shoes}`].ground ?? -0.83);
    this.body = new THREE.Group();
    this.body.scale.setScalar(this.scale);
    this.root.add(this.body);

    // the skeleton, where this body's joints are
    const f = meta.figures[w.g];
    const joints = f.joints.map((p) => p.slice());
    for (const [s, v] of Object.entries(f.morph)) if (shapes[s]) joints.forEach((p, i) => p.forEach((_, a) => (p[a] += v[i][a] * shapes[s])));
    for (const [e, side] of [['l', 'eye_l'], ['r', 'eye_r']]) {
      const i = pack.names[side];
      for (const [s, v] of Object.entries(f.eyes)) if (shapes[s]) joints[i].forEach((_, a) => (joints[i][a] += v[e][a] * shapes[s]));
    }
    this.joints = joints;
    this.bones = {};
    const bones = meta.bones.map((n, i) => {
      const b = new THREE.Bone();
      b.name = n;
      const p = meta.parents[i];
      const o = p < 0 ? [0, 0, 0] : joints[p];
      b.position.set(joints[i][0] - o[0], joints[i][1] - o[1], joints[i][2] - o[2]);
      this.bones[n] = b;
      return b;
    });
    bones.forEach((b, i) => (meta.parents[i] < 0 ? this.body : bones[meta.parents[i]]).add(b));
    this.hips = new THREE.Vector3(...joints[pack.names.pelvis]);
    this.body.position.y = this.ground * this.scale;
    this.body.updateMatrixWorld(true);
    // (the joints' own frames stand upright, so the way back is just a step)
    this.skeleton = new THREE.Skeleton(bones, joints.map((p) => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));

    // its parts
    const tint = { 1: lin(k.shirt), 2: lin(k.pants), 3: lin(k.shoes) };
    this.parts = [];
    const far = [];
    const skin = this.skinPart(`${w.g}/skin`, w, shapes);
    this.addPart(skin, skinMaterial(k, w.g), { far, colour: skinTone(k) });
    this.face = skin.mesh;
    for (const name of w.parts) {
      const kind = name.slice(2);
      const p = this.makePart(name, shapes, tint);
      let mat;
      if (kind === 'eyes') mat = eyeMaterial(k);
      else if (kind === 'cornea') mat = shineMaterial();
      else if (kind === 'lashes') {
        mat = new THREE.MeshBasicMaterial({ color: '#0c0907', map: texture('lashes', true).tex, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
      } else if (kind.startsWith('hair-')) mat = hairMaterial(kind, k);
      else if (kind === 'beard') mat = hairMaterial('beard', k, { cut: 0.3 });
      else if (kind === 'round' || kind === 'square') {
        mat = new THREE.MeshStandardMaterial({ color: '#17151a', roughness: 0.28, metalness: 0.15, side: THREE.DoubleSide });
      } else mat = clothMaterial(p.m.tex);
      if (kind === 'dress' || kind === 'boots' || kind === 'flats') {
        mat.roughness = 0.42;
        mat.envMapIntensity = 1;
      }
      const colour = kind.startsWith('hair-') || kind === 'beard' ? lin(k.hair) : kind === 'eyes' ? lin('#ffffff') : null;
      this.addPart(p, mat, { far: ['cornea', 'lashes', 'eyes'].includes(kind) ? null : far, colour, near: ['cornea', 'lashes'].includes(kind) });
      if (kind === 'lashes') this.lashes = p.mesh;
      if (kind === 'eyes') this.mouth = p.mesh;
      if (kind === 'beard') this.beard = p.mesh;
    }
    if (w.grown) this.growHair(skin, w.grown, far);
    this.makeFar(far);
    this.level = -1;
    this.detail(0);
  }

  // The skin a given outfit leaves showing.
  skinPart(name, w, shapes) {
    const b = base(name);
    const h = b.m.hide;
    const bit = 1 << Math.max(0, h.outfits.indexOf(w.outfit));
    const hidden = view(Uint8Array, h.at, b.m.n);
    const lod = b.lod.map((l) => {
      const out = [];
      for (let i = 0; i < l.length; i += 3) if (!((hidden[l[i]] | hidden[l[i + 1]] | hidden[l[i + 2]]) & bit)) out.push(l[i], l[i + 1], l[i + 2]);
      return new Uint16Array(out);
    });
    return this.makePart(name, shapes, null, { lod, expressions: true });
  }

  makePart(name, shapes, tint, { lod = null, expressions = false } = {}) {
    const b = base(name);
    const levels = lod || b.lod;
    const pos = shaped(b, shapes);
    const nor = normalsOf(pos, b.lod[0], b.weld);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', b.uv);
    geo.setAttribute('skinIndex', b.si);
    geo.setAttribute('skinWeight', b.sw);
    // the near and the middle version's triangles, one after the other
    const near = levels[0];
    const mid = levels[1] || levels[0];
    const index = new Uint16Array(near.length + mid.length);
    index.set(near);
    index.set(mid, near.length);
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    let colours = null;
    if (tint) {
      colours = new Float32Array(b.m.n * 3);
      const white = lin('#ffffff');
      for (let i = 0; i < b.m.n; i++) (tint[b.region?.[i]] || white).toArray(colours, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    }
    const names = [];
    if (expressions || Object.keys(b.m.morph).some((x) => EXPRESSIONS.includes(x))) {
      geo.morphAttributes.position = [];
      geo.morphTargetsRelative = true;
      for (const e of EXPRESSIONS) {
        if (!b.m.morph[e]) continue;
        const d = new Float32Array(b.m.n * 3);
        addShape(d, b.m, e, 1);
        geo.morphAttributes.position.push(new THREE.BufferAttribute(d, 3));
        names.push(e);
      }
    }
    return { name, m: b.m, b, geo, pos, nor, colours, ranges: [[0, near.length], [near.length, mid.length]], small: levels[2] || null, expressions: names };
  }

  addPart(p, mat, { far = null, colour = null, near = false }) {
    const mesh = new THREE.SkinnedMesh(p.geo, mat);
    mesh.bind(this.skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = !mat.transparent;
    if (mat.transparent) mesh.renderOrder = 3;
    p.mesh = mesh;
    p.near = near;
    mesh.userData.expressions = p.expressions;
    this.body.add(mesh);
    this.parts.push(p);
    if (far && p.small) far.push({ p, colour });
  }

  // Curls: a dark base close to the scalp, and locks standing on it.
  growHair(skin, spec, far) {
    const { b, pos, nor } = skin;
    const eye = this.joints[pack.names.eye_l];
    const src = b.lod[1];
    // how much hair grows here: none on the face and ears, less along the hairline
    const g = new Float32Array(b.m.n);
    for (let i = 0; i < b.m.n; i++) {
      const x = Math.abs(pos[i * 3]);
      const y = pos[i * 3 + 1] - eye[1];
      const z = pos[i * 3 + 2] - eye[2];
      const front = (-z + (y - 0.056)) / 0.014;
      const nape = (y + 0.06) / 0.03;
      const ear = x > 0.066 && y < 0.03 && z > -0.125 && z < -0.045 ? 1 : 0;
      g[i] = Math.max(0, Math.min(1, front)) * Math.max(0, Math.min(1, nape)) * (1 - ear);
    }
    const keep = [];
    for (let i = 0; i < src.length; i += 3) if (g[src[i]] + g[src[i + 1]] + g[src[i + 2]] > 0.4 && b.si.array[src[i] * 4] === pack.names.head) keep.push(src[i], src[i + 1], src[i + 2]);
    const middle = new THREE.Vector3(0, eye[1] + 0.03, eye[2] - 0.1);
    const v = new THREE.Vector3();
    const out = (i, k = 0.6) => {
      v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).sub(middle).normalize().multiplyScalar(k);
      v.x += nor[i * 3] * (1 - k);
      v.y += nor[i * 3 + 1] * (1 - k);
      v.z += nor[i * 3 + 2] * (1 - k);
      return v.normalize();
    };
    const P = [];
    const N = [];
    const T = [];
    const I = [];
    // the base
    const at = new Map();
    for (const i of keep) {
      if (at.has(i)) continue;
      at.set(i, at.size);
      const d = out(i);
      const up = 0.001 + spec.base * g[i];
      P.push(pos[i * 3] + d.x * up, pos[i * 3 + 1] + d.y * up, pos[i * 3 + 2] + d.z * up);
      N.push(d.x, d.y, d.z);
      T.push(0.005, 0.01);
    }
    for (let i = 0; i < keep.length; i += 3) if (Math.min(g[keep[i]], g[keep[i + 1]], g[keep[i + 2]]) > 0.55) I.push(at.get(keep[i]), at.get(keep[i + 1]), at.get(keep[i + 2]));
    const baseP = new Float32Array(P);
    const baseN = new Float32Array(N);
    const baseI = I.slice();
    // the locks, evenly over it
    let seed = 7;
    const r = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const area = [];
    let sum = 0;
    const a = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    for (let i = 0; i < keep.length; i += 3) {
      a.fromArray(pos, keep[i] * 3);
      e1.fromArray(pos, keep[i + 1] * 3).sub(a);
      e2.fromArray(pos, keep[i + 2] * 3).sub(a);
      sum += e1.cross(e2).length() * (g[keep[i]] + g[keep[i + 1]] + g[keep[i + 2]] + 0.2);
      area.push(sum);
    }
    const root = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const side = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let k = 0; k < spec.locks; k++) {
      const pick = ((k + r()) / spec.locks) * sum;
      let lo = 0;
      let hi = area.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (area[mid] < pick) lo = mid + 1;
        else hi = mid;
      }
      const [i0, i1, i2] = [keep[lo * 3], keep[lo * 3 + 1], keep[lo * 3 + 2]];
      let u = r();
      let w = r();
      if (u + w > 1) [u, w] = [1 - u, 1 - w];
      const mixed = (arr, o) => arr[i0 * 3 + o] * (1 - u - w) + arr[i1 * 3 + o] * u + arr[i2 * 3 + o] * w;
      const grow = g[i0] * (1 - u - w) + g[i1] * u + g[i2] * w;
      root.set(mixed(pos, 0), mixed(pos, 1), mixed(pos, 2));
      dir.copy(root).sub(middle).normalize().multiplyScalar(0.7);
      dir.x += mixed(nor, 0) * 0.3 + (r() - 0.5) * 0.5;
      dir.y += mixed(nor, 1) * 0.3 + (r() - 0.5) * 0.5;
      dir.z += mixed(nor, 2) * 0.3 + (r() - 0.5) * 0.5;
      dir.normalize();
      side.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(dir).normalize();
      const len = spec.length * (0.65 + r() * 0.6) * (0.45 + 0.55 * grow);
      let wide = spec.width * (0.75 + r() * 0.5) * 0.5;
      let start = spec.base * grow * (grow > 0.8 ? 0.55 : 0.1);
      // (every other one lies along the head, so there's hair to see from above and from the front too)
      if (k % 2) {
        root.addScaledVector(dir, start + spec.length * (0.12 + 0.5 * r()) * (0.35 + 0.65 * grow)).addScaledVector(side, -len * 0.45);
        const up = v.copy(dir);
        dir.copy(side).addScaledVector(up, 0.25);
        side.crossVectors(up, dir).normalize();
        dir.normalize();
        wide *= 1.15;
        start = 0;
      }
      const col = Math.floor(r() * 4) * 0.25;
      const flip = r() < 0.5;
      const v0 = P.length / 3;
      for (let j = 0; j <= 3; j++) {
        const q = j / 3;
        p.copy(root).addScaledVector(dir, start + len * q * (1 - spec.droop * q * 0.45));
        p.y -= spec.droop * len * q * q * 0.75;
        for (const s of [-1, 1]) {
          P.push(p.x + side.x * wide * s, p.y + side.y * wide * s, p.z + side.z * wide * s);
          v.copy(p).sub(middle).normalize();
          N.push(v.x, v.y, v.z);
          T.push(col + (s * (flip ? -1 : 1) > 0 ? 0.245 : 0.005), 0.02 + q * 0.96);
        }
        if (j) I.push(v0 + j * 2 - 2, v0 + j * 2 - 1, v0 + j * 2, v0 + j * 2, v0 + j * 2 - 1, v0 + j * 2 + 1);
      }
    }
    const n = P.length / 3;
    const SI = new Uint8Array(n * 4);
    const SW = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      SI[i * 4] = pack.names.head;
      SW[i * 4] = 255;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(T), 2));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4, true));
    geo.setIndex(I);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    this.addPart({ name: 'grown', geo, ranges: [[0, I.length], [0, baseI.length + Math.floor((I.length - baseI.length) / 36) * 18]], small: null, expressions: [], m: {} }, hairMaterial('', this.look, { cut: 0.35, tex: lockTexture(spec.kind) }), {});
    // the far version: its outer shape
    const farP = baseP.slice();
    for (let i = 0; i < farP.length; i++) farP[i] += baseN[i] * spec.length * 0.55;
    far.push({ raw: { P: farP, N: baseN, I: baseI }, colour: lin(this.look.hair).multiplyScalar(0.7) });
  }

  // The far version: everything in one small mesh, coloured by its vertices.
  makeFar(list) {
    let n = 0;
    let t = 0;
    const sizes = list.map((x) => {
      const verts = x.raw ? x.raw.P.length / 3 : x.p.small.reduce((a, b) => Math.max(a, b), -1) + 1;
      n += verts;
      t += (x.raw ? x.raw.I : x.p.small).length;
      return verts;
    });
    const P = new Float32Array(n * 3);
    const N = new Float32Array(n * 3);
    const C = new Float32Array(n * 3);
    const SI = new Uint8Array(n * 4);
    const SW = new Uint8Array(n * 4);
    const I = new Uint16Array(t);
    let v0 = 0;
    let i0 = 0;
    list.forEach((x, k) => {
      const c = x.colour;
      if (x.raw) {
        P.set(x.raw.P, v0 * 3);
        N.set(x.raw.N, v0 * 3);
        for (let i = 0; i < sizes[k]; i++) {
          c.toArray(C, (v0 + i) * 3);
          SI[(v0 + i) * 4] = pack.names.head;
          SW[(v0 + i) * 4] = 255;
        }
        x.raw.I.forEach((i, j) => (I[i0 + j] = v0 + i));
        i0 += x.raw.I.length;
      } else {
        const { b, pos, nor, colours, small } = x.p;
        for (let i = 0; i < sizes[k]; i++) {
          for (let a = 0; a < 3; a++) {
            const at = i * 3 + a;
            // (a touch thinner: the near version, lit by this one's shadow, stays clear of it)
            P[(v0 + i) * 3 + a] = pos[at] - nor[at] * 0.007;
            N[(v0 + i) * 3 + a] = nor[at];
            const s = b.avg[at] / 255;
            const l = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            C[(v0 + i) * 3 + a] = l * 2 * (colours ? colours[at] : 1) * (c ? c.getComponent?.(a) ?? [c.r, c.g, c.b][a] : 1);
          }
          for (let a = 0; a < 4; a++) {
            SI[(v0 + i) * 4 + a] = b.si.array[i * 4 + a];
            SW[(v0 + i) * 4 + a] = b.sw.array[i * 4 + a];
          }
        }
        small.forEach((i, j) => (I[i0 + j] = v0 + i));
        i0 += small.length;
      }
      v0 += sizes[k];
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4, true));
    geo.setIndex(new THREE.BufferAttribute(I, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    this.farMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    this.farUnseen = unseen();
    this.far = new THREE.SkinnedMesh(geo, this.farMat);
    this.far.bind(this.skeleton, new THREE.Matrix4());
    this.far.frustumCulled = false;
    this.far.castShadow = true;
    this.far.receiveShadow = true;
    this.body.add(this.far);
  }

  // 0: near, 1: a few steps away, 2: far.
  detail(level) {
    if (level === this.level) return;
    this.level = level;
    for (const p of this.parts) {
      p.mesh.visible = level < 2 && !(p.near && level > 0);
      const [start, count] = p.ranges[level === 0 ? 0 : 1];
      p.geo.setDrawRange(start, count);
    }
    this.far.material = level === 2 ? this.farMat : this.farUnseen;
  }

  // What is drawn see-through or unseen (the occlusion pass can't tell).
  cutouts() {
    const out = this.level < 2 ? [this.far] : [];
    for (const p of this.parts) if (p.mesh.visible && (p.mesh.material.alphaTest || p.mesh.material.transparent)) out.push(p.mesh);
    return out;
  }

  // The face: { blink, jaw, smile, round, brow }, each 0..1.
  express(e) {
    for (const m of [this.face, this.lashes, this.mouth, this.beard]) {
      const names = m?.userData.expressions;
      if (!names?.length) continue;
      names.forEach((n, i) => (m.morphTargetInfluences[i] = e[n] || 0));
    }
  }

  // How high its eyes are, standing (metres).
  get eyeHeight() {
    return (this.joints[pack.names.eye_l][1] + this.ground) * this.scale;
  }

  dispose() {
    this.root.removeFromParent();
    this.skeleton.dispose();
    for (const p of this.parts) {
      p.geo.dispose();
      p.mesh.material.dispose();
    }
    this.far.geometry.dispose();
    this.farMat.dispose();
    this.farUnseen.dispose();
  }
}

export function makePerson(index, data, look = appearance(index, data)) {
  return new Person(look);
}
export { UP };
