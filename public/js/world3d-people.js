// The agents as people in the 3D headquarters: smooth figures (a turned
// torso, soft limbs, a face, ten haircuts, glasses on some) in their own
// colours. Each person is one skinned mesh with a small skeleton: one draw
// for the whole person (and one for its shadow), however many parts it has.
// The skeleton's joints have the names the poses use (body, chest, head,
// arms: shoulder and elbow, legs: hip and knee).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBox } from './world3d-kit.js';

export const SKIN = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#f5d0b5', '#d4a373', '#ffdbac', '#a0673c', '#e8b98a', '#b07a4f'];
const PANTS = ['#2b2f3a', '#3d3a36', '#1f2a3a', '#4a4036', '#2f3437', '#3a3f4b', '#55524c', '#26303d'];
const HAIRCUTS = ['short', 'bob', 'long', 'curly', 'buzz', 'bun', 'ponytail', 'side', 'short', 'afro'];
const GLASSES = new Set([0, 3, 7]);

// The joints, in order (their index is the skin's bone index).
const BONES = ['body', 'chest', 'head', 'shoulderL', 'elbowL', 'shoulderR', 'elbowR', 'hipL', 'kneeL', 'hipR', 'kneeR'];
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));

// A part: a geometry placed in the standing pose, its colour and its joint.
function part(geo, color, bone, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  const g = (geo.index ? geo : geo).clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const idx = new Uint16Array(n * 4);
  const wt = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    idx[i * 4] = B[bone];
    wt[i * 4] = 1;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
  return g.index ? g : g;
}

// The torso, turned on a lathe: waist, chest, the slope of the shoulders, the neck's base.
function torsoGeometry() {
  const profile = [[0, 0.975], [0.132, 0.985], [0.142, 1.08], [0.156, 1.2], [0.17, 1.32], [0.172, 1.4], [0.155, 1.455], [0.115, 1.505], [0.07, 1.54], [0.052, 1.555], [0, 1.56]];
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24);
}

const sphere = (r, w = 20, h = 14, ...rest) => new THREE.SphereGeometry(r, w, h, ...rest);
const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 5, 12);

function hairParts(style, hair) {
  const parts = [];
  const at = { x: 0, y: 1.722, z: -0.006 };
  const capOf = (thetaLength = Math.PI * 0.55, r = 0.119) => part(sphere(r, 24, 10, 0, Math.PI * 2, 0, thetaLength), hair, 'head', { ...at, rx: -0.22, sx: 0.95, sy: 1.04, sz: 1.04 });
  // (a back-of-the-head shell that leaves the face open: phi round the head, the face at +z)
  const shell = (thetaLength, r = 0.122) => part(sphere(r, 20, 12, (5 * Math.PI) / 6, (4 * Math.PI) / 3, 0, thetaLength), hair, 'head', { ...at, sx: 0.96, sy: 1.04, sz: 1.04 });
  switch (style) {
    case 'buzz':
      parts.push(part(sphere(0.114, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hair, 'head', { ...at, rx: -0.18, sx: 0.93, sy: 1.06, sz: 1.01 }));
      break;
    case 'bob':
      parts.push(capOf(), shell(Math.PI * 0.68));
      break;
    case 'long':
      parts.push(capOf(), shell(Math.PI * 0.74));
      parts.push(part(roundedBox(0.21, 0.26, 0.07, 0.03), hair, 'head', { x: 0, y: 1.6, z: -0.085 }));
      break;
    case 'bun':
      parts.push(capOf(), part(sphere(0.055), hair, 'head', { x: 0, y: 1.835, z: -0.075 }));
      break;
    case 'ponytail':
      parts.push(capOf(), part(capsule(0.034, 0.16), hair, 'head', { x: 0, y: 1.66, z: -0.135, rx: 0.42 }));
      break;
    case 'curly': {
      parts.push(capOf(Math.PI * 0.58, 0.124));
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const up = k % 2 ? 0.08 : 0.035;
        parts.push(part(sphere(0.036, 10, 7), hair, 'head', { x: Math.sin(a) * 0.1, y: 1.735 + up, z: Math.cos(a) * 0.1 - 0.02 }));
      }
      break;
    }
    case 'afro':
      parts.push(part(sphere(0.155, 24, 16), hair, 'head', { x: 0, y: 1.765, z: -0.02, sx: 1.02, sy: 0.92, sz: 1.0 }));
      break;
    case 'side':
      parts.push(capOf(), part(sphere(0.06, 14, 10), hair, 'head', { x: 0.045, y: 1.81, z: 0.045, sx: 1.3, sy: 0.7, sz: 1 }));
      break;
    default:
      parts.push(capOf());
  }
  return parts;
}

// One agent's person: { root, mesh, body, chest, head, arms, legs, hit, materials }
export function makePerson(index, data) {
  const skin = SKIN[index % SKIN.length];
  // (its colour, a little calmer than the name tag's)
  const shirt = `#${new THREE.Color(data.color || '#6aa9ff').lerp(new THREE.Color('#8a8f98'), 0.18).getHexString()}`;
  const pants = PANTS[index % PANTS.length];
  const hair = data.hair || '#2b1d1d';
  const shoe = index % 3 === 1 ? '#e9e7e2' : '#1c1c1f';
  const dark = '#141518';
  const longSleeves = index % 2 === 0;
  const parts = [
    // hips and torso
    part(sphere(0.158, 20, 12), pants, 'body', { y: 0.935, sx: 1.08, sy: 0.72, sz: 0.78 }),
    part(torsoGeometry(), shirt, 'chest', { sz: 0.7 }),
    part(sphere(0.064, 14, 10), shirt, 'chest', { x: -0.185, y: 1.452, sx: 1, sy: 0.9, sz: 0.85 }),
    part(sphere(0.064, 14, 10), shirt, 'chest', { x: 0.185, y: 1.452, sx: 1, sy: 0.9, sz: 0.85 }),
    part(new THREE.CylinderGeometry(0.046, 0.05, 0.12, 14), skin, 'chest', { y: 1.585 }),
    // the head and face
    part(sphere(0.112, 24, 16), skin, 'head', { y: 1.722, sx: 0.9, sy: 1.08, sz: 0.98 }),
    part(sphere(0.096, 18, 12), skin, 'head', { y: 1.668, z: 0.018, sx: 0.8, sy: 0.72, sz: 0.86 }),
    part(sphere(0.022, 8, 6), skin, 'head', { x: -0.1, y: 1.715, sx: 0.5, sy: 1, sz: 0.8 }),
    part(sphere(0.022, 8, 6), skin, 'head', { x: 0.1, y: 1.715, sx: 0.5, sy: 1, sz: 0.8 }),
    part(sphere(0.016, 8, 6), skin, 'head', { y: 1.703, z: 0.104, sx: 0.8, sy: 1.05, sz: 1.2 }),
    part(sphere(0.011, 8, 6), dark, 'head', { x: -0.036, y: 1.728, z: 0.094 }),
    part(sphere(0.011, 8, 6), dark, 'head', { x: 0.036, y: 1.728, z: 0.094 }),
    part(new THREE.BoxGeometry(0.032, 0.007, 0.012), hair, 'head', { x: -0.037, y: 1.752, z: 0.097, rz: 0.06 }),
    part(new THREE.BoxGeometry(0.032, 0.007, 0.012), hair, 'head', { x: 0.037, y: 1.752, z: 0.097, rz: -0.06 }),
    part(new THREE.BoxGeometry(0.03, 0.006, 0.008), '#8a4b45', 'head', { y: 1.667, z: 0.1 }),
    ...hairParts(HAIRCUTS[index % HAIRCUTS.length], hair),
  ];
  if (GLASSES.has(index)) {
    for (const s of [-1, 1]) parts.push(part(new THREE.TorusGeometry(0.022, 0.0032, 5, 16), dark, 'head', { x: s * 0.037, y: 1.728, z: 0.11 }));
    parts.push(part(new THREE.BoxGeometry(0.03, 0.004, 0.004), dark, 'head', { y: 1.732, z: 0.112 }));
  }
  for (const [s, sh, el] of [[-1, 'shoulderL', 'elbowL'], [1, 'shoulderR', 'elbowR']]) {
    const x = s * 0.215;
    parts.push(part(capsule(0.05, 0.2), shirt, sh, { x, y: 1.335 }));
    parts.push(part(capsule(0.042, 0.19), longSleeves ? shirt : skin, el, { x, y: 1.055 }));
    parts.push(part(sphere(0.046, 12, 9), skin, el, { x, y: 0.912, sx: 0.72, sy: 1.12, sz: 0.55 }));
  }
  for (const [s, hp, kn] of [[-1, 'hipL', 'kneeL'], [1, 'hipR', 'kneeR']]) {
    const x = s * 0.09;
    parts.push(part(capsule(0.068, 0.3), pants, hp, { x, y: 0.72 }));
    parts.push(part(capsule(0.056, 0.32), pants, kn, { x, y: 0.29 }));
    parts.push(part(roundedBox(0.096, 0.075, 0.25, 0.035), shoe, kn, { x, y: 0.045, z: 0.045 }));
  }
  const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  // the skeleton, in the standing pose
  const bone = (x, y, z) => {
    const b = new THREE.Bone();
    b.position.set(x, y, z);
    return b;
  };
  const body = bone(0, 0.95, 0);
  const chest = bone(0, 0.06, 0);
  const head = bone(0, 0.7, 0);
  body.add(chest);
  chest.add(head);
  const arms = [];
  const armBones = {};
  for (const [s, sh, el] of [[-1, 'shoulderL', 'elbowL'], [1, 'shoulderR', 'elbowR']]) {
    const shoulder = bone(s * 0.215, 0.46, 0);
    const elbow = bone(0, -0.29, 0);
    chest.add(shoulder);
    shoulder.add(elbow);
    armBones[sh] = shoulder;
    armBones[el] = elbow;
    arms.push({ shoulder, elbow, side: s });
  }
  const legs = [];
  const legBones = {};
  for (const [s, hp, kn] of [[-1, 'hipL', 'kneeL'], [1, 'hipR', 'kneeR']]) {
    const hip = bone(s * 0.09, -0.02, 0);
    const knee = bone(0, -0.44, 0);
    body.add(hip);
    hip.add(knee);
    legBones[hp] = hip;
    legBones[kn] = knee;
    legs.push({ hip, knee, side: s });
  }
  const byName = { body, chest, head, ...armBones, ...legBones };
  mesh.add(body);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(BONES.map((n) => byName[n])));
  const root = new THREE.Group();
  root.add(mesh);
  return { root, mesh, body, chest, head, arms, legs, material: mat };
}
