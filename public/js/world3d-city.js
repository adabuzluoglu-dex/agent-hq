// The city round the 3D headquarters: the HQ stands on its own landscaped
// block (a plaza with a sculpture at the entrance, a long reflecting pool,
// lawns, clipped hedges, rows of trees), with sidewalks, streets, crossings
// and traffic lights all round; low-rise neighbours across the streets
// (kept low, so they never stand between the camera and the floor), taller
// blocks behind them and a skyline far off. A few cars drive by, stop at
// the lights and switch their lights on at night; the street lamps, the
// windows of the city and the HQ's garden lights follow the sky.
//
// Everything repeated is drawn as instances (one draw for all the
// buildings, all the cars' bodies, all the trees of a kind), so the whole
// city costs a few dozen draws.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { areaUV, bark, hedge, leafCard, makeCanvas, matrixAt, placed, planarUV, ripples, rng, roundedBox, roundedCylinder, spotTexture, toTexture } from './world3d-kit.js';
import { natural, slabs } from './world3d-light.js';
import { metresOf, picture, surface } from './world3d-props.js';
import { FLOOR, GROUND, ROAD, STREET, WALK, blockOuter, inset, litShare, maxHeight, roadX, roadZ, signalAt } from './world3d-plan.js';
import { H, W } from './world.js';

export { GROUND, MIN_ELEVATION } from './world3d-plan.js';
const NEAR = 3; // blocks with sidewalks, markings and detailed buildings (each way)
const FAR_X = 11;
const FAR_Z = 13;

// ---------- materials ----------

// The city's buildings: one box each, the windows drawn by the shader along
// the facade (by the metre, so every building has windows of a real size).
// Behind each pane there is a room: the shader follows the eye's line into
// it, to its back wall, side, floor or ceiling, so it has real depth as you
// pass. Lit at night by chance, more of them in the evening than at 3 a.m.
function facadeMaterial(kind) {
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: kind ? 0.25 : 0.9, metalness: 0 });
  const uniforms = { uNight: { value: 0 }, uLit: { value: 0.4 }, uDay: { value: 1 }, uStreet: { value: ROAD }, tBrick: { value: picture('s-brick-c', true) }, tPlaster: { value: picture('s-plaster-c', true) } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // (the building's seed and height are the same at every vertex: flat, never
    // interpolated, or the windows' random would differ pixel by pixel)
    const decl = 'varying vec3 vHqWorld; varying vec3 vHqNormal; flat varying float vHqSeed; flat varying float vHqTop;';
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${decl}`).replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 hqW = vec4(transformed, 1.0);
      vec4 hqTopP = vec4(0.0, 1.0, 0.0, 1.0);
      vec3 hqN = objectNormal;
      #ifdef USE_INSTANCING
        hqW = instanceMatrix * hqW; hqTopP = instanceMatrix * hqTopP; hqN = mat3(instanceMatrix) * hqN;
        vHqSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
      #else
        vHqSeed = 0.5;
      #endif
      vHqWorld = (modelMatrix * hqW).xyz; vHqTop = (modelMatrix * hqTopP).y; vHqNormal = normalize(mat3(modelMatrix) * hqN);`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${decl}
uniform float uNight; uniform float uLit; uniform float uDay; uniform float uStreet; uniform sampler2D tBrick; uniform sampler2D tPlaster;
float hqWin = 0.0; vec3 hqGlow = vec3(0.0);
float hqHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
// a room behind the glass: p where the eye's line comes in (metres in the cell), d which way it goes (along, up, in)
vec3 hqRoomAt(vec2 p, vec2 cell, vec3 d, float s, float deep) {
  vec3 k = vec3((d.x > 0.0 ? cell.x - p.x : p.x) / max(abs(d.x), 1e-4), (d.y > 0.0 ? cell.y - p.y : p.y) / max(abs(d.y), 1e-4), deep / max(d.z, 1e-4));
  float t = min(k.x, min(k.y, k.z)); vec3 at = vec3(p, 0.0) + d * t;
  vec3 wall = mix(vec3(0.66, 0.60, 0.52), mix(vec3(0.42, 0.50, 0.55), vec3(0.62, 0.42, 0.33), step(0.6, fract(s * 9.7))), fract(s * 7.3) * 0.8);
  vec3 c;
  if (t == k.y) c = d.y > 0.0 ? vec3(0.82) : mix(vec3(0.40, 0.28, 0.18), vec3(0.36), step(0.5, fract(s * 3.1)));
  else if (t == k.z) {
    c = wall;
    // on the back wall: a picture or a shelf, a door
    vec2 q = vec2(at.x / cell.x, at.y / cell.y); vec2 e = abs(q - vec2(0.3 + 0.4 * fract(s * 5.7), 0.55));
    if (e.x < 0.14 && e.y < 0.13) c = mix(vec3(0.75, 0.70, 0.60), vec3(0.25, 0.32, 0.4), fract(s * 13.0));
    if (abs(q.x - fract(s * 17.0)) < 0.09 && q.y < 0.66) c *= 0.62;
  } else c = wall * 0.78;
  // furniture stands low against the back; it's darker deep inside
  float low = step(at.y, 0.55 + 0.5 * hqHash(vec2(floor(at.x * 1.4), s))) * step(deep * 0.45, at.z); c *= 1.0 - 0.6 * low;
  return c * mix(1.0, 0.5, at.z / deep) * (0.72 + 0.28 * at.y / cell.y);
}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 hqNrm = normalize(vHqNormal);
        // (how fast the wall's picture passes, taken before the branches)
        vec2 hqFlat = vec2(abs(hqNrm.x) > 0.5 ? vHqWorld.z : vHqWorld.x, vHqWorld.y) / 2.2; vec2 hqGx = dFdx(hqFlat); vec2 hqGy = dFdy(hqFlat);
        if (hqNrm.y > 0.5) {
          // the roof: a grey membrane in patches
          float hqN = hqHash(floor(vHqWorld.xz * 0.6));
          diffuseColor.rgb = vec3(0.16, 0.165, 0.17) * (0.9 + 0.18 * hqN);
        } else if (hqNrm.y > -0.5) {
          bool hqAlongZ = abs(hqNrm.x) > 0.5;
          float hqU = hqAlongZ ? vHqWorld.z : vHqWorld.x; float hqV = vHqWorld.y - uStreet; float hqTopH = vHqTop - uStreet;
          vec3 hqD = normalize(vHqWorld - cameraPosition);
          hqD = vec3(hqAlongZ ? hqD.z : hqD.x, hqD.y, max(dot(hqD, -hqNrm), 0.02));
          float hqFar = smoothstep(260.0, 90.0, distance(vHqWorld, cameraPosition));
          vec2 hqCell; vec2 hqAt; vec2 hqId; vec4 hqHole; float hqShop = 0.0; float hqIn = 0.16;
          bool hqGlazed = true;
          ${kind
            ? `// a glass tower: panes from floor to floor, slim frames
          hqCell = vec2(1.55, 3.7); hqId = floor(vec2(hqU, hqV) / hqCell); hqAt = vec2(hqU, hqV) - hqId * hqCell; hqHole = vec4(0.05, 0.42, 1.5, 3.66); hqIn = 0.05;
          if (hqV > hqTopH - 1.2) hqGlazed = false;
          vec3 hqWall = vec3(0.10, 0.105, 0.115);`
            : `// masonry: windows in their openings, shops along the street, a parapet
          vec2 hqTex = vec2(hqU, hqV) / 2.2; vec3 hqRough = textureGrad(tPlaster, hqTex * 0.8, hqGx * 0.8, hqGy * 0.8).rgb * 2.0;
          float hqRed = step(1.55, diffuseColor.r / max(diffuseColor.g, 0.01)); vec3 hqWall = diffuseColor.rgb * hqRough;
          if (hqRed > 0.5) hqWall = textureGrad(tBrick, hqTex, hqGx, hqGy).rgb * mix(vec3(1.0), diffuseColor.rgb * 3.0, 0.5);
          if (hqV < 4.3) {
            hqCell = vec2(4.6, 4.3); hqId = vec2(floor(hqU / 4.6), 0.0); hqAt = vec2(hqU - hqId.x * 4.6, hqV); hqHole = vec4(0.3, 0.45, 4.3, 3.35); hqShop = 1.0; hqIn = 0.3;
            hqWall *= 0.8;
            // the shop's sign over its window
            if (hqV > 3.45 && hqV < 3.95 && hqAt.x > 0.3 && hqAt.x < 4.3) hqWall = mix(vec3(0.05, 0.06, 0.07), vec3(0.22, 0.10, 0.07), step(0.6, hqHash(hqId + vHqSeed)));
          } else {
            hqCell = vec2(2.3 + vHqSeed * 1.1, 3.15 + fract(vHqSeed * 7.0) * 0.35); vec2 hqP = vec2(hqU, hqV - 4.3); hqId = floor(hqP / hqCell); hqAt = hqP - hqId * hqCell; hqId.y += 1.0;
            hqHole = vec4(hqCell.x * 0.2, hqCell.y * 0.24, hqCell.x * 0.8, hqCell.y * 0.84);
            if (hqV > hqTopH - 0.9) { hqGlazed = false; hqWall *= hqV > hqTopH - 0.16 ? 1.25 : 1.05; }
            // a band at every floor, a sill under every window
            if (hqAt.y < 0.1) hqWall *= 1.12;
            if (hqAt.y > hqHole.y - 0.12 && hqAt.y < hqHole.y && hqAt.x > hqHole.x - 0.08 && hqAt.x < hqHole.z + 0.08) hqWall = vec3(0.55, 0.53, 0.49);
          }
          // (rain and years: a little darker under the sills and at the foot)
          hqWall *= 0.9 + 0.1 * smoothstep(0.0, 1.4, hqV);`}
          diffuseColor.rgb = hqWall;
          if (hqGlazed && hqAt.x > hqHole.x && hqAt.x < hqHole.z && hqAt.y > hqHole.y && hqAt.y < hqHole.w) {
            // the window sits back in the wall: from the side you see the opening's own edge
            vec2 hqP2 = hqAt + hqD.xy / hqD.z * hqIn;
            if (hqFar > 0.0 && (hqP2.x < hqHole.x || hqP2.x > hqHole.z || hqP2.y < hqHole.y || hqP2.y > hqHole.w)) diffuseColor.rgb = hqWall * 0.62;
            else {
              hqP2 = clamp(hqP2, hqHole.xy, hqHole.zw);
              vec2 hqEdge = min(hqP2 - hqHole.xy, hqHole.zw - hqP2); float hqMid = abs(hqP2.x - (hqHole.x + hqHole.z) * 0.5);
              bool hqBar = min(hqEdge.x, hqEdge.y) < 0.055 ${kind ? '' : '|| (hqShop < 0.5 && hqMid < 0.03)'};
              float hqRand = hqHash(hqId ${kind ? '* vec2(0.25, 1.0) ' : ''}+ vHqSeed * 37.1);
              if (hqBar) diffuseColor.rgb = ${kind ? 'vec3(0.05, 0.053, 0.06)' : 'mix(vec3(0.6, 0.58, 0.54), vec3(0.07, 0.075, 0.08), max(hqShop, step(0.5, fract(vHqSeed * 3.7))))'};
              else {
                hqWin = 1.0;
                vec3 hqSeen = hqRoomAt(hqP2, hqCell, hqD, hqRand, hqShop > 0.5 ? 6.0 : 3.4 + hqRand * 1.6);
                float hqOn = step(hqRand, hqShop > 0.5 ? min(1.0, uLit + 0.3) : uLit) * uNight;
                vec3 hqWarm = mix(vec3(1.0, 0.70, 0.40), vec3(1.0, 0.86, 0.68), fract(hqRand * 7.31)); vec3 hqCool = vec3(0.82, 0.9, 1.0);
                vec3 hqLamp = ${kind ? 'mix(hqCool, hqWarm, step(0.75, fract(hqRand * 3.7)))' : 'mix(hqWarm, hqCool, step(0.82, fract(hqRand * 5.3)))'};
                // curtains: drawn to the sides, or a blind half down
                float hqDrape = fract(hqRand * 19.0); float hqW2 = (hqP2.x - hqHole.x) / (hqHole.z - hqHole.x); float hqH2 = (hqP2.y - hqHole.y) / (hqHole.w - hqHole.y);
                bool hqCloth = hqShop < 0.5 && ((hqDrape < 0.45 && abs(hqW2 - 0.5) > 0.27 + hqDrape * 0.3) || (hqDrape > 0.72 && hqH2 > 1.5 - hqDrape));
                if (hqCloth) hqSeen = mix(vec3(0.78, 0.74, 0.66), vec3(0.6, 0.62, 0.64), fract(hqRand * 23.0)) * (0.82 + 0.18 * sin(hqW2 * 90.0));
                hqGlow = hqSeen * (uDay * (hqCloth ? 0.34 : 0.13) + hqLamp * hqOn * (hqShop > 0.5 ? 0.62 : 0.8));
                diffuseColor.rgb = ${kind ? 'diffuseColor.rgb * 0.02' : 'vec3(0.012, 0.015, 0.018)'};
              }
            }
          }
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n        roughnessFactor = mix(roughnessFactor, 0.05, hqWin);')
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n        metalnessFactor = mix(metalnessFactor, ${kind ? '0.12' : '0.0'}, hqWin);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n        totalEmissiveRadiance += hqGlow;');
  };
  mat.customProgramCacheKey = () => `hq-facade2-${kind}`;
  return mat;
}

// Foliage cards: double-sided, but lit as a round crown (not flipped per
// side), swaying a little in the wind.
function foliageMaterial(map, uniforms) {
  // (vertex colours: the crown's inside is darker than its sunny outside)
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.82, metalness: 0, vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 hqIp = instanceMatrix[3].xyz;
      #else
        vec3 hqIp = vec3(0.0);
      #endif
      float hqSway = sin(uTime * 1.2 + hqIp.x * 0.13 + hqIp.z * 0.09) * 0.045 + sin(uTime * 2.6 + hqIp.z * 0.31) * 0.015;
      float hqUp = max(0.0, position.y - 1.6);
      transformed.x += hqSway * hqUp * 0.3;
      transformed.z += hqSway * hqUp * 0.18;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace(/normal \*= faceDirection;/g, ''))
      // against the sun, light comes through the leaves, yellower
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(0.30, 0.34, 0.06) * pow(saturate(dot(-geometryViewDir, directLight.direction) * 0.5 + 0.5), 3.0);
        #endif`)
      // far away the texture's smaller copies average the leaves' edges away and
      // the crowns would thin out to holes: their alpha is raised with the distance
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef USE_MAP
          vec2 hqTs = vec2(textureSize(map, 0));
          vec2 hqDx = dFdx(vMapUv * hqTs);
          vec2 hqDy = dFdy(vMapUv * hqTs);
          float hqMip = max(0.0, 0.5 * log2(max(dot(hqDx, hqDx), dot(hqDy, hqDy))));
          diffuseColor.a *= 1.0 + hqMip * 0.3;
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'hq-foliage';
  return mat;
}

// ---------- shapes ----------

// A tree: a trunk with a few boughs, and a crown of leaf cards whose
// normals point out of the crown (it shades like a soft ball of leaves).
function treeGeometry({ trunkH = 2.6, trunkR = 0.16, crownY = 4.6, rx = 2.3, ry = 1.9, cards = 84, card = 1.2, seed = 1, trunk: withTrunk = true } = {}) {
  const r = rng(seed);
  const up = new THREE.Vector3(0, 1, 0);
  const center = new THREE.Vector3(0, crownY, 0);
  // the crown: leafy lumps that overlap (one on top, a ring a little lower)
  // round a full middle, so it reads as one dense crown with a leafy outline
  const lumps = [];
  const n = Math.max(4, Math.round(cards / 22));
  const m = Math.min(rx, ry);
  lumps.push({ c: new THREE.Vector3(0, crownY + ry * 0.36, 0), rad: m * 0.7 });
  for (let k = 0; k < n - 1; k++) {
    const a = (k / (n - 1)) * Math.PI * 2 + r() * 0.5;
    const out = 0.38 + r() * 0.1;
    lumps.push({ c: new THREE.Vector3(Math.cos(a) * rx * out, crownY - ry * 0.08 + (r() - 0.5) * ry * 0.3, Math.sin(a) * rx * out), rad: m * (0.64 + r() * 0.12) });
  }
  const inner = { c: center.clone(), rad: m * 0.72, inner: true };
  // the trunk, and a bough from its top into every lump
  const trunkParts = [];
  const trunk = new THREE.CylinderGeometry(trunkR * 0.62, trunkR * 1.15, trunkH + 0.4, 12, 3);
  trunk.translate(0, (trunkH + 0.4) / 2, 0);
  trunkParts.push(placed(trunk, new THREE.Matrix4()));
  const fork = new THREE.Vector3(0, trunkH, 0);
  for (const l of lumps) {
    const d = l.c.clone().sub(fork);
    const len = d.length() * 0.85;
    const bough = new THREE.CylinderGeometry(trunkR * 0.22, trunkR * 0.55, len, 7);
    bough.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(up, d.normalize());
    trunkParts.push(placed(bough, new THREE.Matrix4().compose(fork, q, new THREE.Vector3(1, 1, 1))));
  }
  const trunkGeo = withTrunk ? mergeGeometries(trunkParts, false) : null;
  // the leaves: cards on each lump's surface, facing out (a full, round outline);
  // the middle's cards fill what the lumps leave between them
  const cardsList = [];
  const plane = new THREE.PlaneGeometry(card, card);
  const per = Math.ceil((cards * 0.82) / lumps.length);
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const side = new THREE.Vector3();
  const reach = Math.max(rx, ry) * 1.05;
  inner.per = Math.ceil(cards * 0.18);
  for (const l of [...lumps, inner]) {
    const count = l.per || per;
    for (let k = 0; k < count; k++) {
      // spread evenly over the sphere (a golden spiral), a little jitter
      const t = (k + 0.5) / count;
      const yy = 1 - 2 * t;
      const ring = Math.sqrt(1 - yy * yy);
      const a = k * 2.39996 + r() * 0.4;
      dir.set(Math.cos(a) * ring, yy, Math.sin(a) * ring).normalize();
      if (dir.y < -0.75 && r() < 0.5) continue; // (fewer underneath)
      const depth = l.inner ? 0.55 + r() * 0.35 : k % 4 === 0 ? 0.55 : 0.84 + r() * 0.12;
      const at = l.c.clone().addScaledVector(dir, l.rad * depth);
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      roll.setFromAxisAngle(dir, r() * Math.PI * 2);
      q.premultiply(roll);
      // (tilted a little off the surface, each its own way: no even scales of leaves)
      side.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(dir).normalize();
      tilt.setFromAxisAngle(side, (r() - 0.5) * 1.3);
      q.premultiply(tilt);
      const sc = 0.85 + r() * 0.35;
      const g = placed(plane, new THREE.Matrix4().compose(at, q, new THREE.Vector3(sc, sc, sc)));
      const pos = g.attributes.position;
      const nor = g.attributes.normal;
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        // lit as one round crown, with each lump's own bulge
        v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(center);
        // (the deeper inside and the lower, the darker: leaves shade each other)
        const out = Math.min(1, v.length() / reach);
        const lift = Math.max(0, Math.min(1, (pos.getY(i) - (crownY - ry)) / (2 * ry)));
        const tone = (0.42 + 0.58 * out * out) * (0.78 + 0.22 * lift);
        col.set([tone, tone, tone], i * 3);
        v.set(v.x / rx, v.y / ry, v.z / rx).normalize().multiplyScalar(0.6).addScaledVector(dir, 0.4).normalize();
        nor.setXYZ(i, v.x, v.y, v.z);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      cardsList.push(g);
    }
  }
  return { trunk: trunkGeo, crown: mergeGeometries(cardsList, false) };
}

// A car body of a kind, along +x, its wheels on the ground at y = 0:
// { body, glass, lights: { head, tail }, wheels: [x, z] }
function carGeometry(kind) {
  const p = {
    sedan: { L: 4.75, Wd: 1.82, sill: 0.27, belt: 0.82, roof: 1.39, rear: -1.3, wind: 0.95, roofR: -0.64, roofF: 0.26, hood: 0.77, trunk: 0.83, wb: 1.42, R: 0.33 },
    hatch: { L: 4.1, Wd: 1.76, sill: 0.28, belt: 0.86, roof: 1.45, rear: -1.68, wind: 0.8, roofR: -1.52, roofF: 0.17, hood: 0.8, trunk: 0.88, wb: 1.28, R: 0.32 },
    suv: { L: 4.7, Wd: 1.9, sill: 0.35, belt: 1.0, roof: 1.68, rear: -1.97, wind: 0.92, roofR: -1.84, roofF: 0.25, hood: 0.96, trunk: 1.02, wb: 1.42, R: 0.37 },
  }[kind];
  const L = p.L / 2;
  const sill = p.sill;
  const arch = p.R + 0.07;
  const body = new THREE.Shape();
  body.moveTo(-L, sill);
  body.lineTo(-L, p.trunk - 0.12);
  body.quadraticCurveTo(-L, p.trunk, -L + 0.28, p.trunk + 0.01);
  body.lineTo(p.rear + 0.1, p.belt);
  body.lineTo(p.wind - 0.05, p.belt);
  body.lineTo(L - 0.4, p.hood);
  body.quadraticCurveTo(L, p.hood - 0.02, L, p.hood - 0.3);
  body.lineTo(L, sill);
  body.lineTo(p.wb + arch, sill);
  body.absarc(p.wb, sill, arch, 0, Math.PI, false);
  body.lineTo(-p.wb + arch, sill);
  body.absarc(-p.wb, sill, arch, 0, Math.PI, false);
  body.lineTo(-L, sill);
  const bevel = { bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.07, bevelSegments: 3, curveSegments: 9 };
  const bodyGeo = new THREE.ExtrudeGeometry(body, { depth: p.Wd - 0.16, ...bevel });
  bodyGeo.translate(0, 0, -(p.Wd - 0.16) / 2);
  const cabin = new THREE.Shape();
  cabin.moveTo(p.rear, p.belt - 0.02);
  cabin.quadraticCurveTo(p.roofR + 0.05, p.roof - 0.02, p.roofR + 0.35, p.roof);
  cabin.lineTo(p.roofF, p.roof);
  cabin.quadraticCurveTo(p.roofF + 0.32, p.roof - 0.03, p.wind, p.belt - 0.02);
  cabin.lineTo(p.rear, p.belt - 0.02);
  const cabinW = p.Wd - 0.36;
  const glassGeo = new THREE.ExtrudeGeometry(cabin, { depth: cabinW - 0.1, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2, curveSegments: 8 });
  glassGeo.translate(0, 0, -(cabinW - 0.1) / 2);
  // the roof and the pillars in the body's colour
  const roof = roundedBox(p.roofF - p.roofR - 0.25, 0.05, cabinW - 0.04, 0.02);
  roof.translate((p.roofF + p.roofR + 0.25) / 2, p.roof + 0.035, 0);
  const pillars = [];
  for (const s of [-1, 1]) {
    const b = roundedBox(0.09, p.roof - p.belt, 0.04, 0.015);
    b.translate((p.roofR + p.roofF) / 2 + 0.1, (p.roof + p.belt) / 2, s * (cabinW / 2 + 0.005));
    pillars.push(b);
  }
  const bodyAll = mergeGeometries([placed(bodyGeo, new THREE.Matrix4(), ['position', 'normal']), placed(roof, new THREE.Matrix4(), ['position', 'normal']), ...pillars.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal']))], false);
  const head = [];
  const tail = [];
  // (the shape's outline grows by the bevel: the nose and tail are 0.07 m out)
  const out = 0.07;
  for (const s of [-1, 1]) {
    const h = roundedBox(0.08, 0.1, 0.36, 0.03);
    h.translate(L + out - 0.01, p.hood - 0.17, s * (p.Wd / 2 - 0.33));
    head.push(placed(h, new THREE.Matrix4(), ['position', 'normal']));
    const t = roundedBox(0.07, 0.09, 0.4, 0.03);
    t.translate(-L - out + 0.01, p.trunk - 0.15, s * (p.Wd / 2 - 0.28));
    tail.push(placed(t, new THREE.Matrix4(), ['position', 'normal']));
  }
  // the black trim: bumpers, a grille, side skirts, mirrors (with the glass: one dark, glossy material)
  const trim = [];
  const put = (geo, x, y, z) => {
    geo.translate(x, y, z);
    trim.push(placed(geo, new THREE.Matrix4(), ['position', 'normal']));
  };
  put(roundedBox(0.14, 0.15, p.Wd - 0.08, 0.05), L + out - 0.02, sill + 0.1, 0);
  put(roundedBox(0.14, 0.15, p.Wd - 0.08, 0.05), -L - out + 0.02, sill + 0.1, 0);
  put(roundedBox(0.04, 0.12, p.Wd * 0.46, 0.02), L + out, p.hood - 0.33, 0);
  for (const s of [-1, 1]) {
    put(roundedBox(2 * (p.wb - p.R - 0.12), 0.08, 0.05, 0.02), 0, sill + 0.05, s * (p.Wd / 2 + 0.005));
    put(roundedBox(0.12, 0.08, 0.17, 0.03), p.wind - 0.12, p.belt + 0.09, s * (p.Wd / 2 + 0.06));
  }
  const glass = mergeGeometries([placed(glassGeo, new THREE.Matrix4(), ['position', 'normal']), ...trim], false);
  return {
    body: bodyAll,
    glass,
    head: mergeGeometries(head, false),
    tail: mergeGeometries(tail, false),
    wheels: [[p.wb, p.Wd / 2 - 0.2], [p.wb, -(p.Wd / 2 - 0.2)], [-p.wb, p.Wd / 2 - 0.2], [-p.wb, -(p.Wd / 2 - 0.2)]],
    R: p.R,
    length: p.L,
  };
}

// A wheel: a rounded tyre and a light alloy rim (vertex colours), its axle along z.
function wheelGeometry() {
  const tyre = new THREE.TorusGeometry(0.24, 0.095, 8, 20);
  const rim = new THREE.CylinderGeometry(0.19, 0.19, 0.17, 16);
  rim.rotateX(Math.PI / 2);
  const paint = (geo, hex) => {
    const c = new THREE.Color(hex);
    const g = placed(geo, new THREE.Matrix4(), ['position', 'normal']);
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  return mergeGeometries([paint(tyre, '#151515'), paint(rim, '#b9bec4')], false);
}

// ---------- the city ----------

export class City {
  constructor(world) {
    this.world = world;
    this.scene = world.scene;
    this.uniforms = { uTime: { value: 0 } };
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.lampMats = [];
    this.cars = [];
    this.lanes = [];
    this.signals = [];
    this.lightPools = []; // { x, z, r, color } in the ground's night light map
  }

  build() {
    this.materials();
    this.buildGround();
    this.buildLot();
    this.buildBuildings();
    this.buildStreetThings();
    this.buildTrees();
    this.buildCars();
    this.buildLightMap();
  }

  materials() {
    const m = (o) => new THREE.MeshStandardMaterial(o);
    const S = (name, o) => surface(name, { key: 'city', ...o });
    const hedgeS = hedge({ seed: 61, base: '#3c5230' });
    this.metres = { paver: metresOf('pavement'), asphalt: metresOf('asphalt'), granite: metresOf('slab'), grass: metresOf('grass'), hedge: hedgeS.metres, concrete: metresOf('concrete') };
    this.mats = {
      paver: natural(S('pavement', { like: '#a19a8f' }), { vary: 0.09, far: 0 }),
      asphalt: natural(S('asphalt', { like: '#4d4f52', rough: 1.25 }), { vary: 0.16 }),
      granite: slabs(S('slab', { like: '#bfb8ac', rough: 0.85 }), { size: 1.2, across: 0.6, joint: 0.007, color: '#746e64', vary: 0.07, off: 0.5 }),
      grass: natural(S('grass', { like: '#5f7440', rough: 3.2 }), { vary: 0.24 }),
      hedge: m({ map: hedgeS.map, normalMap: hedgeS.normalMap, roughness: 0.9 }),
      concrete: natural(S('concrete', { like: '#a39e95', rough: 1.3 }), { vary: 0.1 }),
      lot: m({ color: '#a9a59e', roughness: 0.9 }),
      far: m({ color: '#3e4044', roughness: 0.95 }),
      farLot: m({ color: '#8f8c86', roughness: 0.92 }),
      curb: m({ color: '#b9b5ad', roughness: 0.7 }),
      soil: m({ color: '#3a2c21', roughness: 1 }),
      paint: m({ color: '#e9e7e1', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      yellow: m({ color: '#e0b43c', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      darkMetal: m({ color: '#2b2e33', roughness: 0.45, metalness: 0.75 }),
      steel: m({ color: '#c9ced4', roughness: 0.12, metalness: 1 }),
      wood: S('oak', { like: '#94704e' }),
      stone: m({ color: '#c6bdae', roughness: 0.7 }),
      pool: slabs(S('slab', { like: '#4f6c70', rough: 0.6 }), { size: 0.6, across: 0.3, joint: 0.006, color: '#2b3b3e', vary: 0.16, off: 0.5 }),
      // clear water: you see the pool's floor from above, the sky at a flat angle
      water: (() => {
        const w = new THREE.MeshStandardMaterial({ color: '#0b2a30', roughness: 0.04, normalMap: ripples(), normalScale: new THREE.Vector2(0.16, 0.16), transparent: true, depthWrite: false, envMapIntensity: 1.1, emissive: '#1d7a86', emissiveIntensity: 0 });
        w.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
  float hqF = pow( 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ), 3.0 );
  gl_FragColor.a = clamp( 0.34 + 0.6 * hqF + dot( reflectedLight.directSpecular, vec3( 0.3 ) ), 0.0, 0.97 );`);
        };
        w.customProgramCacheKey = () => 'hq-water';
        return w;
      })(),
    };
    
    this.lampLens = new THREE.MeshStandardMaterial({ color: '#e8e4da', emissive: '#ffd9a6', emissiveIntensity: 0, roughness: 0.4 });
    this.bollardLens = new THREE.MeshStandardMaterial({ color: '#dedad2', emissive: '#ffcf8f', emissiveIntensity: 0, roughness: 0.4 });
  }

  // A flat piece of ground (a plane facing up) with world-sized UVs.
  flat(x0, z0, x1, z1, y, mat, metres = 4, { light = true } = {}) {
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
    geo.rotateX(-Math.PI / 2);
    geo.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
    planarUV(geo, metres);
    if (light) this.lit(geo);
    return geo;
  }

  // the second UVs: where a surface sits in the ground's night light map
  lit(geo) {
    const a = this.lightArea;
    areaUV(geo, a.x0, a.z0, a.x1 - a.x0, a.z1 - a.z0);
    return geo;
  }

  addMerged(list, mat, { shadow = false, receive = true } = {}) {
    if (!list.length) return null;
    const geo = mergeGeometries(list, false);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = receive;
    this.group.add(mesh);
    return mesh;
  }

  // ---------- streets, sidewalks, markings ----------

  buildGround() {
    // the night light map covers the blocks round the HQ
    this.lightArea = { x0: roadX(-1) - 8, x1: roadX(2) + 8, z0: roadZ(-1) - 8, z1: roadZ(2) + 8 };
    // far away: one ground, the streets' grey, with the blocks raised on it
    const far = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), this.mats.far);
    far.rotation.x = -Math.PI / 2;
    far.position.set(W / 2, ROAD - 0.03, H / 2);
    far.receiveShadow = false;
    this.group.add(far);
    const farLots = [];
    for (let j = -FAR_Z; j <= FAR_Z; j++) {
      for (let i = -FAR_X; i <= FAR_X; i++) {
        if (Math.abs(i) <= NEAR && Math.abs(j) <= NEAR) continue;
        const b = blockOuter(i, j);
        farLots.push(this.flat(b.x0, b.z0, b.x1, b.z1, GROUND - 0.1, this.mats.farLot, 8, { light: false }));
      }
    }
    this.addMerged(farLots.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv'])), this.mats.farLot);
    // near: asphalt streets, sidewalks with curbs, painted markings
    const n0 = blockOuter(-NEAR, -NEAR);
    const n1 = blockOuter(NEAR, NEAR);
    const road = this.flat(n0.x0 - STREET, n0.z0 - STREET, n1.x1 + STREET, n1.z1 + STREET, ROAD, this.mats.asphalt, this.metres.asphalt);
    const roadMesh = new THREE.Mesh(road, this.mats.asphalt);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);
    const walks = [];
    const lots = [];
    for (let j = -NEAR; j <= NEAR; j++) {
      for (let i = -NEAR; i <= NEAR; i++) {
        const o = blockOuter(i, j);
        const l = inset(o, WALK);
        // the sidewalk: four strips with a rounded curb
        for (const [x0, z0, x1, z1] of [[o.x0, o.z0, o.x1, l.z0], [o.x0, l.z1, o.x1, o.z1], [o.x0, l.z0, l.x0, l.z1], [l.x1, l.z0, o.x1, l.z1]]) {
          // (the HQ's own block gets a rounded curb; the rest, from afar, plain ones)
          const g = i === 0 && j === 0 ? roundedBox(x1 - x0, GROUND - ROAD, z1 - z0, 0.05, 1) : new THREE.BoxGeometry(x1 - x0, GROUND - ROAD, z1 - z0);
          g.translate((x0 + x1) / 2, (GROUND + ROAD) / 2, (z0 + z1) / 2);
          planarUV(g, this.metres.paver);
          this.lit(g);
          walks.push(placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1']));
        }
        if (i === 0 && j === 0) continue; // (the HQ's own block is laid out below)
        if (!(i === 1 && j === 0)) lots.push(placed(this.flat(l.x0, l.z0, l.x1, l.z1, GROUND, this.mats.concrete, this.metres.concrete), new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1']));
      }
    }
    this.addMerged(walks, this.mats.paver, { receive: true });
    this.addMerged(lots, this.mats.concrete);
    this.buildMarkings();
  }

  buildMarkings() {
    const white = [];
    const yellow = [];
    const quad = (x0, z0, x1, z1, list) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      g.rotateX(-Math.PI / 2);
      g.translate((x0 + x1) / 2, ROAD + 0.004, (z0 + z1) / 2);
      list.push(placed(g, new THREE.Matrix4(), ['position', 'normal']));
    };
    const half = STREET / 2;
    // the streets between the near intersections: a dashed middle line, the parking lanes' edges
    for (let j = -NEAR; j <= NEAR + 1; j++) {
      const zc = roadZ(j);
      for (let i = -NEAR; i <= NEAR; i++) {
        const xa = roadX(i) + half + 4;
        const xb = roadX(i + 1) - half - 4;
        for (let x = xa; x < xb - 3; x += 9) quad(x, zc - 0.07, Math.min(x + 4.5, xb), zc + 0.07, white);
        for (const s of [-1, 1]) quad(xa, zc + s * 3.5 - 0.06, xb, zc + s * 3.5 + 0.06, white);
      }
    }
    for (let i = -NEAR; i <= NEAR + 1; i++) {
      const xc = roadX(i);
      for (let j = -NEAR; j <= NEAR; j++) {
        const za = roadZ(j) + half + 4;
        const zb = roadZ(j + 1) - half - 4;
        for (let z = za; z < zb - 3; z += 9) quad(xc - 0.07, z, xc + 0.07, Math.min(z + 4.5, zb), white);
        for (const s of [-1, 1]) quad(xc + s * 3.5 - 0.06, za, xc + s * 3.5 + 0.06, zb, white);
      }
    }
    // the four crossings round the HQ: zebra stripes on every arm, stop lines before them
    this.crossings = [];
    for (const i of [0, 1]) {
      for (const j of [0, 1]) {
        const xc = roadX(i);
        const zc = roadZ(j);
        this.crossings.push({ x: xc, z: zc });
        for (const s of [-1, 1]) {
          // across the east-west street, west and east of the crossing
          const xs = xc + s * (half + 0.4);
          const xe = xc + s * (half + 3.4);
          for (let k = -half + 0.6; k < half - 0.4; k += 1.0) quad(Math.min(xs, xe), zc + k, Math.max(xs, xe), zc + k + 0.5, white);
          // across the north-south street, north and south of it
          const zs = zc + s * (half + 0.4);
          const ze = zc + s * (half + 3.4);
          for (let k = -half + 0.6; k < half - 0.4; k += 1.0) quad(xc + k, Math.min(zs, ze), xc + k + 0.5, Math.max(zs, ze), white);
        }
        // stop lines, each on the lanes that come in
        quad(xc - half - 4.1, zc, xc - half - 3.7, zc + 3.5, white); // eastbound, from the west
        quad(xc + half + 3.7, zc - 3.5, xc + half + 4.1, zc, white); // westbound, from the east
        quad(xc - 3.5, zc - half - 4.1, xc, zc - half - 3.7, white); // southbound, from the north
        quad(xc, zc + half + 3.7, xc + 3.5, zc + half + 4.1, white); // northbound, from the south
      }
    }
    // the HQ's drop-off: a yellow box on the west street by the entrance
    quad(-15.2, 2, -13.4, 2.12, yellow);
    quad(-15.2, 12, -13.4, 12.12, yellow);
    quad(-15.2, 2, -15.08, 12.12, yellow);
    this.addMerged(white, this.mats.paint);
    this.addMerged(yellow, this.mats.yellow);
  }

  // ---------- the HQ's own block ----------

  buildLot() {
    const lot = inset(blockOuter(0, 0), WALK); // x -9..45, z -9..31
    this.lot = lot;
    const granite = [];
    const lawn = [];
    const edges = [];
    const hedges = [];
    const stone = [];
    const y = GROUND;
    // the apron round the building, and the entrance plaza to the west
    granite.push(this.flat(-2.6, -2.6, 38.6, 24.6, y + 0.004, null, this.metres.granite));
    granite.push(this.flat(lot.x0, -2.6, -2.6, 17, y + 0.004, null, this.metres.granite));
    // the lawns: north, south (with the pool) and east, each with a stone edge and a hedge along the street
    const lawns = [[lot.x0, lot.z0, lot.x1, -2.6], [-2.6, 24.6, lot.x1, lot.z1], [38.6, -2.6, lot.x1, 24.6], [lot.x0, 17, -2.6, lot.z1]];
    for (const [x0, z0, x1, z1] of lawns) {
      lawn.push(this.flat(x0 + 0.15, z0 + 0.15, x1 - 0.15, z1 - 0.15, y + 0.03, null, this.metres.grass));
      for (const [ax, az, bx, bz] of [[x0, z0, x1, z0 + 0.15], [x0, z1 - 0.15, x1, z1], [x0, z0, x0 + 0.15, z1], [x1 - 0.15, z0, x1, z1]]) {
        const g = roundedBox(bx - ax, 0.08, bz - az, 0.02);
        g.translate((ax + bx) / 2, y + 0.04, (az + bz) / 2);
        edges.push(placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv']));
      }
    }
    // clipped hedges along the lot's street sides (the plaza stays open to the street)
    const hedgeRun = (x0, z0, x1, z1) => {
      const g = roundedBox(x1 - x0, 0.75, z1 - z0, 0.12, 3);
      g.translate((x0 + x1) / 2, y + 0.4, (z0 + z1) / 2);
      // (the leaves by the metre, on every side)
      const pos = g.attributes.position;
      const nor = g.attributes.normal;
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        const side = Math.abs(nor.getX(i)) > 0.5 ? pos.getZ(i) : pos.getX(i);
        uv[i * 2] = side / this.metres.hedge;
        uv[i * 2 + 1] = (Math.abs(nor.getY(i)) > 0.5 ? pos.getZ(i) : pos.getY(i)) / this.metres.hedge;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      hedges.push(placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv']));
    };
    hedgeRun(lot.x0 + 0.6, lot.z0 + 0.6, lot.x1 - 0.6, lot.z0 + 1.3);
    hedgeRun(lot.x0 + 0.6, lot.z1 - 1.3, 16.1, lot.z1 - 0.6);
    hedgeRun(19.9, lot.z1 - 1.3, lot.x1 - 0.6, lot.z1 - 0.6);
    hedgeRun(lot.x1 - 1.3, lot.z0 + 0.6, lot.x1 - 0.6, lot.z1 - 0.6);
    hedgeRun(lot.x0 + 0.6, 17.8, lot.x0 + 1.3, lot.z1 - 0.6);
    // two long reflecting pools on the south lawn, in stone rims, either side of the path
    const waters = [];
    const floors = [];
    for (const pool of [{ x0: 4.5, x1: 15.6, z0: 26.1, z1: 29.1 }, { x0: 20.4, x1: 31.5, z0: 26.1, z1: 29.1 }]) {
      for (const [ax, az, bx, bz] of [[pool.x0 - 0.35, pool.z0 - 0.35, pool.x1 + 0.35, pool.z0], [pool.x0 - 0.35, pool.z1, pool.x1 + 0.35, pool.z1 + 0.35], [pool.x0 - 0.35, pool.z0, pool.x0, pool.z1], [pool.x1, pool.z0, pool.x1 + 0.35, pool.z1]]) {
        const g = roundedBox(bx - ax, 0.34, bz - az, 0.04);
        g.translate((ax + bx) / 2, y + 0.17, (az + bz) / 2);
        stone.push(placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv']));
      }
      const wg = new THREE.PlaneGeometry(pool.x1 - pool.x0, pool.z1 - pool.z0);
      wg.rotateX(-Math.PI / 2);
      wg.translate((pool.x0 + pool.x1) / 2, y + 0.26, (pool.z0 + pool.z1) / 2);
      planarUV(wg, 3);
      waters.push(placed(wg, new THREE.Matrix4(), ['position', 'normal', 'uv']));
      floors.push(placed(this.flat(pool.x0, pool.z0, pool.x1, pool.z1, y + 0.05, null, this.metres.granite), new THREE.Matrix4(), ['position', 'normal', 'uv']));
    }
    this.addMerged(floors, this.mats.pool, { receive: true });
    this.water = this.addMerged(waters, this.mats.water, { receive: true });
    // the path across the south lawn to the street, between the pools and the hedges
    granite.push(this.flat(16.5, 24.6, 19.5, lot.z1, y + 0.035, null, this.metres.granite));
    // the plaza's plinth for the sculpture, and benches
    const plinth = roundedBox(2.6, 0.5, 2.6, 0.05);
    plinth.translate(-5.8, y + 0.25, 10.5);
    stone.push(placed(plinth, new THREE.Matrix4(), ['position', 'normal', 'uv']));
    this.addMerged(granite.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1'])), this.mats.granite, { receive: true });
    this.addMerged(lawn.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1'])), this.mats.grass, { receive: true });
    this.addMerged(edges, this.mats.stone, { receive: true });
    this.addMerged(hedges, this.mats.hedge, { shadow: true, receive: true });
    this.addMerged(stone, this.mats.stone, { shadow: true, receive: true });
    this.buildSculpture(-5.8, y + 0.5, 10.5);
    const benches = [];
    const benchMetal = [];
    const bench = (x, z, rot) => {
      const seat = [];
      for (let k = 0; k < 4; k++) {
        const s = roundedBox(1.8, 0.04, 0.09, 0.015);
        s.translate(0, 0.45, -0.17 + k * 0.115);
        seat.push(s);
      }
      for (const s of seat) benches.push(placed(s, matrixAt(x, y, z, { ry: rot })));
      for (const dx of [-0.7, 0.7]) {
        const leg = roundedBox(0.06, 0.45, 0.46, 0.02);
        leg.translate(dx, 0.225, 0);
        benchMetal.push(placed(leg, matrixAt(x, y, z, { ry: rot })));
      }
    };
    bench(-7.6, 6.5, Math.PI / 2);
    bench(-7.6, 14.0, Math.PI / 2);
    bench(10, 24.9 + 0.5, 0);
    bench(26, 24.9 + 0.5, 0);
    bench(41.5, 6, -Math.PI / 2);
    bench(41.5, 14, -Math.PI / 2);
    this.addMerged(benches, this.mats.wood, { shadow: true });
    this.addMerged(benchMetal, this.mats.darkMetal, { shadow: true });
    // bike racks by the east lawn
    const racks = [];
    for (let k = 0; k < 5; k++) {
      const hoop = new THREE.TorusGeometry(0.38, 0.025, 8, 24, Math.PI);
      racks.push(placed(hoop, matrixAt(39.4, y, 18 + k * 0.8, { ry: Math.PI / 2 })));
    }
    this.addMerged(racks, this.mats.steel, { shadow: true });
    // garden lights: low bollards along the apron, lit at night
    const bollard = roundedCylinder(0.07, 0.8, 0.02, 12);
    bollard.translate(0, 0.4, 0);
    const lens = new THREE.CylinderGeometry(0.072, 0.072, 0.1, 16);
    lens.translate(0, 0.68, 0);
    const spots = [];
    for (let x = 0; x <= 36; x += 6) {
      spots.push([x, -2.4], [x, 24.4]);
    }
    for (let z = 3; z <= 21; z += 6) spots.push([38.4, z]);
    for (let z = 0; z <= 16; z += 4) spots.push([-8.6, z]);
    this.bollards = this.instanced(bollard, this.mats.darkMetal, spots.map(([x, z]) => matrixAt(x, y, z)), { shadow: false });
    this.instanced(lens, this.bollardLens, spots.map(([x, z]) => matrixAt(x, y, z)));
    for (const [x, z] of spots) this.lightPools.push({ x, z, r: 2.2, color: [255, 205, 150], a: 0.55 });
    // the light the HQ's glass throws on its apron at night
    for (let x = 1; x < 36; x += 3) this.lightPools.push({ x, z: -1.2, r: 3, color: [255, 214, 160], a: 0.35 }, { x, z: 23.2, r: 3, color: [255, 214, 160], a: 0.35 });
    for (let z = 1; z < 22; z += 3) this.lightPools.push({ x: 37.2, z, r: 3, color: [255, 214, 160], a: 0.35 }, { x: -1.2, z, r: 3, color: [255, 214, 160], a: 0.35 });
  }

  // The plaza's sculpture: a polished steel ribbon that loops on itself.
  buildSculpture(x, y, z) {
    class Loop extends THREE.Curve {
      getPoint(t, target = new THREE.Vector3()) {
        const a = t * Math.PI * 2;
        return target.set(Math.sin(a) * 0.95 + Math.sin(2 * a) * 0.35, 1.25 + Math.sin(3 * a) * 0.5 + Math.cos(a) * 0.25, Math.cos(a) * 0.65 - Math.cos(2 * a) * 0.3);
      }
    }
    const geo = new THREE.TubeGeometry(new Loop(), 220, 0.13, 20, true);
    const mesh = new THREE.Mesh(geo, this.mats.steel);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.lightPools.push({ x, z, r: 3.2, color: [255, 220, 180], a: 0.6 });
  }

  instanced(geo, mat, matrices, { shadow = false, receive = true, colors = null } = {}) {
    if (!matrices.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    if (colors) colors.forEach((c, i) => mesh.setColorAt(i, c));
    mesh.castShadow = shadow;
    mesh.receiveShadow = receive;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    return mesh;
  }

  // ---------- the neighbours and the skyline ----------

  buildBuildings() {
    const r = rng(7331);
    const masonry = [];
    const glass = [];
    const roofUnits = [];
    const solar = [];
    const awnings = [];
    this.courtyards = [];
    const PAL = ['#d8d0c0', '#cfc5b2', '#bba78b', '#a85a43', '#8e4c3c', '#e7e3db', '#9b958b', '#c4ae92', '#b8b0a2', '#d9c9a9'];
    const GLASS = ['#5d7f9a', '#6c8d86', '#4a5968', '#8aa3b6', '#53697c'];
    const AWN = ['#2f5d4a', '#7a2f35', '#1f3a5f', '#d8cdb5', '#4a4a4a', '#b5652a'];
    const box = (x0, z0, x1, z1, h, list, color) => {
      list.push({ m: matrixAt((x0 + x1) / 2, ROAD, (z0 + z1) / 2, { sx: x1 - x0, sy: h + (GROUND - ROAD), sz: z1 - z0 }), c: new THREE.Color(color) });
    };
    for (let j = -FAR_Z; j <= FAR_Z; j++) {
      for (let i = -FAR_X; i <= FAR_X; i++) {
        if (i === 0 && j === 0) continue;
        const lot = inset(blockOuter(i, j), WALK);
        const ring = Math.max(Math.abs(i), Math.abs(j));
        if (ring <= NEAR) {
          if (i === 1 && j === 0) {
            this.buildPark(lot);
            continue;
          }
          // a perimeter block: houses side by side along the four streets, a garden court inside
          const depth = ring === 1 ? 11 : 14;
          const floorsMin = ring === 1 ? 2 : 4;
          const floorsMax = ring === 1 ? 4 : 8;
          const sides = [
            { x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: lot.z0 + depth, along: 'x', street: 'n' },
            { x0: lot.x0, z0: lot.z1 - depth, x1: lot.x1, z1: lot.z1, along: 'x', street: 's' },
            { x0: lot.x0, z0: lot.z0 + depth, x1: lot.x0 + depth, z1: lot.z1 - depth, along: 'z', street: 'w' },
            { x0: lot.x1 - depth, z0: lot.z0 + depth, x1: lot.x1, z1: lot.z1 - depth, along: 'z', street: 'e' },
          ];
          for (const s of sides) {
            const len = s.along === 'x' ? s.x1 - s.x0 : s.z1 - s.z0;
            let at = 0;
            while (at < len - 0.5) {
              const piece = Math.min(len - at, 9 + r() * 10);
              const rect = s.along === 'x' ? { x0: s.x0 + at, x1: s.x0 + at + piece, z0: s.z0, z1: s.z1 } : { x0: s.x0, x1: s.x1, z0: s.z0 + at, z1: s.z0 + at + piece };
              const floors = floorsMin + Math.floor(r() * (floorsMax - floorsMin + 1));
              let h = Math.min(4.3 + floors * 3.3 + 0.9, maxHeight(rect));
              h = Math.max(h, 5.6);
              const color = PAL[Math.floor(r() * PAL.length)];
              box(rect.x0, rect.z0, rect.x1, rect.z1, h, masonry, color);
              this.roofClutter(rect, h, r, roofUnits, solar, ring);
              // shops' awnings along the near streets
              if (ring === 1 && r() < 0.55) this.awning(rect, s.street, AWN[Math.floor(r() * AWN.length)], awnings, r);
              at += piece;
            }
          }
          this.courtyards.push(inset(lot, depth + 1));
          continue;
        }
        // farther: a few bigger buildings a block; the towers stand in the north-west
        const dist = Math.hypot(roadX(i) - W / 2, roadZ(j) - H / 2);
        const downtown = i < 0 && j < 0 && dist > 260 && dist < 900;
        const n = downtown ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) {
          const bw = (lot.x1 - lot.x0) / (n > 2 ? 2 : n);
          const bd = n > 2 ? (lot.z1 - lot.z0) / 2 : lot.z1 - lot.z0;
          const col = n > 2 ? k % 2 : k;
          const row = n > 2 ? Math.floor(k / 2) : 0;
          const rect = { x0: lot.x0 + col * bw + 1.5 + r() * 3, x1: lot.x0 + (col + 1) * bw - 1.5 - r() * 3, z0: lot.z0 + row * bd + 1.5 + r() * 3, z1: lot.z0 + (row + 1) * bd - 1.5 - r() * 3 };
          let h;
          if (downtown) h = 70 + Math.pow(r(), 1.6) * 190 * (1 - Math.abs(dist - 520) / 700);
          else h = 14 + Math.pow(r(), 1.8) * 46;
          h = Math.min(h, maxHeight(rect));
          const tower = downtown || h > 55;
          if (tower) {
            // a podium and a tower set back on it
            box(rect.x0, rect.z0, rect.x1, rect.z1, Math.min(14, h), masonry, PAL[Math.floor(r() * PAL.length)]);
            const t = inset(rect, Math.min(6, (rect.x1 - rect.x0) * 0.18));
            box(t.x0, t.z0, t.x1, t.z1, h, glass, GLASS[Math.floor(r() * GLASS.length)]);
          } else {
            box(rect.x0, rect.z0, rect.x1, rect.z1, h, masonry, PAL[Math.floor(r() * PAL.length)]);
          }
        }
      }
    }
    // the garden courts inside the perimeter blocks
    const courts = this.courtyards.filter((c) => c.x1 - c.x0 > 4 && c.z1 - c.z0 > 4).map((c) => placed(this.flat(c.x0, c.z0, c.x1, c.z1, GROUND + 0.02, null, this.metres.grass), new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1']));
    this.addMerged(courts, this.mats.grass);
    const unit = new THREE.BoxGeometry(1, 1, 1);
    unit.translate(0, 0.5, 0);
    this.facades = [facadeMaterial(0), facadeMaterial(1)];
    this.instanced(unit, this.facades[0], masonry.map((b) => b.m), { colors: masonry.map((b) => b.c) });
    this.instanced(unit, this.facades[1], glass.map((b) => b.m), { colors: glass.map((b) => b.c) });
    const metal = new THREE.MeshStandardMaterial({ color: '#b6b9bc', roughness: 0.5, metalness: 0.5 });
    this.instanced(unit, metal, roofUnits);
    const panel = new THREE.MeshStandardMaterial({ color: '#1b2a44', roughness: 0.18, metalness: 0.6 });
    this.instanced(new THREE.BoxGeometry(1, 1, 1), panel, solar);
    const canvasMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
    this.instanced(new THREE.BoxGeometry(1, 1, 1), canvasMat, awnings.map((a) => a.m), { colors: awnings.map((a) => a.c), shadow: false });
  }

  // HVAC boxes, a stair house and sometimes rows of solar panels on a flat roof.
  roofClutter(rect, h, r, units, solar, ring) {
    if (ring > 2) return;
    const top = ROAD + h + (GROUND - ROAD);
    const w = rect.x1 - rect.x0;
    const d = rect.z1 - rect.z0;
    if (r() < 0.5 && w > 7 && d > 7) {
      // solar panels in tidy rows, tilted to the south
      const rows = Math.floor((d - 3) / 1.8);
      for (let k = 0; k < rows; k++) {
        solar.push(matrixAt((rect.x0 + rect.x1) / 2, top + 0.45, rect.z0 + 1.8 + k * 1.8, { rx: -0.45, sx: w - 3, sy: 0.05, sz: 1.2 }));
      }
      return;
    }
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const uw = 1.2 + r() * 1.6;
      const ud = 1 + r() * 1.4;
      units.push(matrixAt(rect.x0 + 1.5 + r() * Math.max(0.1, w - 3), top + 0.5, rect.z0 + 1.5 + r() * Math.max(0.1, d - 3), { sx: uw, sy: 0.9 + r() * 0.5, sz: ud }));
    }
    if (r() < 0.6) units.push(matrixAt(rect.x0 + w * 0.3, top + 1.3, rect.z0 + d * 0.5, { sx: 2.6, sy: 2.6, sz: 3.2 }));
  }

  awning(rect, street, color, list, r) {
    const y = ROAD + 3.65;
    const along = street === 'n' || street === 's';
    const len = (along ? rect.x1 - rect.x0 : rect.z1 - rect.z0) - 2;
    if (len < 3) return;
    const out = 1.4;
    let x = (rect.x0 + rect.x1) / 2;
    let z = (rect.z0 + rect.z1) / 2;
    if (street === 'n') z = rect.z0 - out / 2;
    if (street === 's') z = rect.z1 + out / 2;
    if (street === 'w') x = rect.x0 - out / 2;
    if (street === 'e') x = rect.x1 + out / 2;
    const tilt = 0.28;
    const m = along ? matrixAt(x, y, z, { rx: street === 'n' ? -tilt : tilt, sx: len * (0.7 + r() * 0.3), sy: 0.12, sz: out }) : matrixAt(x, y, z, { rz: street === 'w' ? tilt : -tilt, sx: out, sy: 0.12, sz: len * (0.7 + r() * 0.3) });
    list.push({ m, c: new THREE.Color(color) });
  }

  // The block east of the HQ is a park: lawns, paths, trees, a few lamps.
  buildPark(lot) {
    this.park = lot;
    const lawn = [];
    const paths = [];
    const cx = (lot.x0 + lot.x1) / 2;
    const cz = (lot.z0 + lot.z1) / 2;
    lawn.push(this.flat(lot.x0, lot.z0, lot.x1, lot.z1, GROUND + 0.02, null, this.metres.grass));
    // two paths crossing at a round plaza, and a ring
    paths.push(this.flat(lot.x0, cz - 1.5, lot.x1, cz + 1.5, GROUND + 0.035, null, this.metres.granite));
    paths.push(this.flat(cx - 1.5, lot.z0, cx + 1.5, lot.z1, GROUND + 0.035, null, this.metres.granite));
    const ring = new THREE.RingGeometry(7, 9.5, 64);
    ring.rotateX(-Math.PI / 2);
    ring.translate(cx, GROUND + 0.037, cz);
    planarUV(ring, this.metres.granite);
    this.lit(ring);
    paths.push(ring);
    const disc = new THREE.CircleGeometry(4.2, 48);
    disc.rotateX(-Math.PI / 2);
    disc.translate(cx, GROUND + 0.038, cz);
    planarUV(disc, this.metres.granite);
    this.lit(disc);
    paths.push(disc);
    this.addMerged(lawn.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1'])), this.mats.grass);
    this.addMerged(paths.map((g) => placed(g, new THREE.Matrix4(), ['position', 'normal', 'uv', 'uv1'])), this.mats.granite);
    this.parkCenter = { x: cx, z: cz };
  }

  // ---------- lamps, traffic lights ----------

  buildStreetThings() {
    const poles = [];
    const lenses = [];
    const pole = (() => {
      const parts = [];
      const base = new THREE.CylinderGeometry(0.13, 0.16, 0.5, 12);
      base.translate(0, 0.25, 0);
      parts.push(placed(base, new THREE.Matrix4(), ['position', 'normal']));
      const shaft = new THREE.CylinderGeometry(0.055, 0.085, 6.6, 10);
      shaft.translate(0, 3.3, 0);
      parts.push(placed(shaft, new THREE.Matrix4(), ['position', 'normal']));
      const arm = new THREE.CylinderGeometry(0.04, 0.045, 1.5, 8);
      arm.rotateZ(Math.PI / 2);
      arm.translate(0.7, 6.55, 0);
      parts.push(placed(arm, new THREE.Matrix4(), ['position', 'normal']));
      const head = roundedBox(0.78, 0.1, 0.3, 0.04);
      head.translate(1.45, 6.5, 0);
      parts.push(placed(head, new THREE.Matrix4(), ['position', 'normal']));
      return mergeGeometries(parts, false);
    })();
    const lens = roundedBox(0.66, 0.02, 0.22, 0.008);
    lens.translate(1.45, 6.445, 0);
    // along every near sidewalk, at the curb, every ~25 m (offset from the trees), the arm over the street
    this.streetTrees = [];
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        if (i === 1 && j === 0) continue;
        const o = blockOuter(i, j);
        const edge = 0.7;
        const runs = [
          { a: o.x0 + 6, b: o.x1 - 6, fixed: o.z0 + edge, along: 'x', face: -1 },
          { a: o.x0 + 6, b: o.x1 - 6, fixed: o.z1 - edge, along: 'x', face: 1 },
          { a: o.z0 + 6, b: o.z1 - 6, fixed: o.x0 + edge, along: 'z', face: -1 },
          { a: o.z0 + 6, b: o.z1 - 6, fixed: o.x1 - edge, along: 'z', face: 1 },
        ];
        for (const run of runs) {
          const len = run.b - run.a;
          const lampsN = Math.max(2, Math.round(len / 25));
          for (let k = 0; k < lampsN; k++) {
            const t = run.a + ((k + 0.5) * len) / lampsN;
            const [x, z] = run.along === 'x' ? [t, run.fixed] : [run.fixed, t];
            // the arm reaches out over the street
            const ry = run.along === 'x' ? (run.face > 0 ? -Math.PI / 2 : Math.PI / 2) : run.face > 0 ? 0 : Math.PI;
            const m = matrixAt(x, GROUND, z, { ry });
            poles.push(m);
            lenses.push(m);
            const reach = 1.45;
            const lx = run.along === 'x' ? x : x + run.face * reach;
            const lz = run.along === 'x' ? z + run.face * reach : z;
            this.lightPools.push({ x: lx, z: lz, r: 11, color: [255, 212, 160], a: 1 });
          }
          // street trees between the lamps, close enough that their crowns meet
          // (four to a lamp, never on one), in pits by the curb
          const treesN = lampsN * 4;
          for (let k = 0; k < treesN; k++) {
            const t = run.a + ((k + 0.5) * len) / treesN;
            const across = run.fixed - run.face * 0.8;
            this.streetTrees.push(run.along === 'x' ? { x: t, z: across } : { x: across, z: t });
          }
        }
      }
    }
    // the park's lamps round its ring
    if (this.parkCenter) {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const x = this.parkCenter.x + Math.cos(a) * 10.4;
        const z = this.parkCenter.z + Math.sin(a) * 10.4;
        const m = matrixAt(x, GROUND, z, { ry: -a + Math.PI });
        poles.push(m);
        lenses.push(m);
        this.lightPools.push({ x: this.parkCenter.x + Math.cos(a) * 9, z: this.parkCenter.z + Math.sin(a) * 9, r: 7, color: [255, 214, 165], a: 0.8 });
      }
    }
    this.instanced(pole, this.mats.darkMetal, poles, { shadow: false });
    this.instanced(lens, this.lampLens, lenses);
    this.buildSignals();
    // tree pits under the street trees
    const pits = this.streetTrees.map((t) => matrixAt(t.x, GROUND + 0.004, t.z, { sx: 1.3, sy: 1, sz: 1.3 }));
    const pitGeo = new THREE.PlaneGeometry(1, 1);
    pitGeo.rotateX(-Math.PI / 2);
    this.instanced(pitGeo, this.mats.soil, pits);
  }

  // Traffic lights at the four crossings round the HQ: one on the right
  // before the stop line of every street coming in.
  buildSignals() {
    const half = STREET / 2;
    const c = 7.0;
    const poleGeo = (() => {
      const shaft = new THREE.CylinderGeometry(0.06, 0.07, 3.4, 10);
      shaft.translate(0, 1.7, 0);
      const box = roundedBox(0.3, 0.86, 0.24, 0.05);
      box.translate(0, 3.35, 0.1);
      const visor = roundedBox(0.34, 0.92, 0.04, 0.02);
      visor.translate(0, 3.35, -0.03);
      return mergeGeometries([placed(shaft, new THREE.Matrix4(), ['position', 'normal']), placed(box, new THREE.Matrix4(), ['position', 'normal']), placed(visor, new THREE.Matrix4(), ['position', 'normal'])], false);
    })();
    const poles = [];
    // the lamps: red, amber, green for each way (east-west, north-south)
    this.signalMats = {};
    for (const axis of ['ew', 'ns']) {
      for (const [k, hex] of [['red', '#ff2a1f'], ['amber', '#ffad1f'], ['green', '#22e07a']]) {
        this.signalMats[`${axis}-${k}`] = new THREE.MeshStandardMaterial({ color: '#1b1b1b', emissive: hex, emissiveIntensity: 0, roughness: 0.35 });
      }
    }
    const lampGeo = new THREE.CircleGeometry(0.085, 20);
    const lampLists = Object.fromEntries(Object.keys(this.signalMats).map((k) => [k, []]));
    for (const xc of [roadX(0), roadX(1)]) {
      for (const zc of [roadZ(0), roadZ(1)]) {
        // [x, z, facing (radians), axis]
        const heads = [
          [xc - c, zc + c, -Math.PI / 2, 'ew'], // eastbound comes from the west: faces west
          [xc + c, zc - c, Math.PI / 2, 'ew'], // westbound: faces east
          [xc - c, zc - c, Math.PI, 'ns'], // southbound comes from the north: faces north
          [xc + c, zc + c, 0, 'ns'], // northbound: faces south
        ];
        for (const [x, z, face, axis] of heads) {
          poles.push(matrixAt(x, GROUND, z, { ry: face }));
          for (const [k, dy] of [['red', 0.27], ['amber', 0], ['green', -0.27]]) {
            lampLists[`${axis}-${k}`].push(matrixAt(x + Math.sin(face) * 0.225, GROUND + 3.35 + dy, z + Math.cos(face) * 0.225, { ry: face }));
          }
        }
      }
    }
    this.instanced(poleGeo, this.mats.darkMetal, poles, { shadow: true });
    for (const [k, list] of Object.entries(lampLists)) this.instanced(lampGeo, this.signalMats[k], list);
    void half;
  }

  // ---------- trees ----------

  buildTrees() {
    const leaves = leafCard({ seed: 71 });
    const leavesWarm = leafCard({ seed: 73, greens: ['#465c2c', '#566e35', '#69803f', '#798c48', '#8c9a52', '#3d5229'] });
    const barkS = bark();
    const barkMat = new THREE.MeshStandardMaterial({ map: barkS.map, normalMap: barkS.normalMap, roughness: 0.95 });
    barkS.map.repeat.set(2, 2);
    this.foliage = [foliageMaterial(leaves, this.uniforms), foliageMaterial(leavesWarm, this.uniforms)];
    this.foliageMeshes = []; // (the ambient occlusion pass skips them: it can't see through their cut-out leaves)
    const kinds = {
      round: treeGeometry({ seed: 3, rx: 2.6, ry: 2.0, cards: 250, card: 1.0 }),
      tall: treeGeometry({ seed: 5, trunkH: 2.2, crownY: 5.2, rx: 1.5, ry: 2.6, cards: 190, card: 0.9 }),
      small: treeGeometry({ seed: 9, trunkH: 1.5, trunkR: 0.1, crownY: 2.9, rx: 1.55, ry: 1.3, cards: 130, card: 0.75 }),
      far: treeGeometry({ seed: 11, rx: 2.6, ry: 2.0, cards: 48, card: 1.6 }),
      bush: treeGeometry({ seed: 13, trunkH: 0, crownY: 0.5, rx: 0.85, ry: 0.55, cards: 70, card: 0.55, trunk: false }),
    };
    const r = rng(4242);
    const plant = { round: [], tall: [], small: [], far: [], bush: [] };
    const add = (kind, x, z, s = 1) => plant[kind].push({ x, z, s: s * (0.88 + r() * 0.24), ry: r() * Math.PI * 2, tint: r() });
    // a clump of shrubs: a few bushes of different sizes close together
    const shrubs = (x, z, n = 3, spread = 0.9) => {
      for (let k = 0; k < n; k++) add('bush', x + (r() - 0.5) * spread * 2, z + (r() - 0.5) * spread * 2, 0.8 + r() * 0.55);
    };
    const lot = this.lot;
    // the HQ's block: close rows on the north and east lawns (their crowns meet),
    // small trees by the pools, a row by the plaza; shrubs under and between them
    for (let x = lot.x0 + 2.5; x <= lot.x1 - 2; x += 5.6) add('round', x, -6.2, 1.08);
    for (let x = lot.x0 + 5.3; x <= lot.x1 - 4; x += 5.6) shrubs(x, -4.2, 3, 0.8);
    for (let z = -1; z <= 25; z += 4.3) add('tall', 42.2, z, 1.05);
    for (let z = 1.2; z <= 23; z += 4.3) shrubs(40.4, z, 2, 0.6);
    for (const x of [-1.5, 2.2, 33.8, 37.5, 41.2]) add('small', x, 28.8, 1.05);
    for (const x of [0.3, 35.6, 39.4]) shrubs(x, 27.2, 3, 0.7);
    for (const z of [2.5, 16]) add('small', -3.8, z, 0.95);
    for (const z of [18.6, 23.4, 28.2]) add('round', -6.2, z, 1.1);
    for (const z of [21, 25.8]) shrubs(-3.6, z, 3, 0.9);
    for (const [x, z] of [[-7.6, 9.2], [-7.6, 11.8], [-4, 9], [-4, 12]]) shrubs(x, z, 2, 0.4);
    // the street trees, each with a little planting in its pit
    for (const t of this.streetTrees) {
      add('round', t.x, t.z, 1.0);
      add('bush', t.x + (r() - 0.5) * 0.3, t.z + (r() - 0.5) * 0.3, 0.55);
    }
    // the park: groves and open lawns, shrubs at their edges
    if (this.park) {
      const p = this.park;
      const groves = [];
      for (let k = 0; k < 9; k++) groves.push([p.x0 + 5 + r() * (p.x1 - p.x0 - 10), p.z0 + 5 + r() * (p.z1 - p.z0 - 10)]);
      for (let k = 0; k < 140; k++) {
        const [gx, gz] = groves[k % groves.length];
        const x = gx + (r() - 0.5) * 12;
        const z = gz + (r() - 0.5) * 12;
        if (x < p.x0 + 2 || x > p.x1 - 2 || z < p.z0 + 2 || z > p.z1 - 2) continue;
        if (Math.abs(x - this.parkCenter.x) < 11 && Math.abs(z - this.parkCenter.z) < 11) continue;
        if (Math.abs(z - this.parkCenter.z) < 2.8 || Math.abs(x - this.parkCenter.x) < 2.8) continue;
        if (k % 3 === 2) shrubs(x, z, 2, 0.7);
        else add(r() < 0.3 ? 'tall' : 'round', x, z, 0.95 + r() * 0.3);
      }
    }
    // the garden courts of the blocks round about: full of trees
    for (const c of this.courtyards) {
      const gap = Math.hypot(Math.max(0, FLOOR.x0 - c.x1, c.x0 - FLOOR.x1), Math.max(0, FLOOR.z0 - c.z1, c.z0 - FLOOR.z1));
      const kind = gap > 80 ? 'far' : 'round';
      const n = Math.max(3, Math.floor(((c.x1 - c.x0) * (c.z1 - c.z0)) / 95));
      for (let k = 0; k < n; k++) add(kind, c.x0 + 2 + r() * Math.max(0.5, c.x1 - c.x0 - 4), c.z0 + 2 + r() * Math.max(0.5, c.z1 - c.z0 - 4), 0.95 + r() * 0.3);
    }
    // near ones cast shadows (they're inside the sun's shadow area); far ones don't
    const near = (t) => t.x > -40 && t.x < 76 && t.z > -36 && t.z < 58;
    for (const [kind, list] of Object.entries(plant)) {
      for (const shadow of [true, false]) {
        const group = list.filter((t) => near(t) === shadow);
        if (!group.length) continue;
        const ms = group.map((t) => matrixAt(t.x, GROUND, t.z, { ry: t.ry, sx: t.s, sy: t.s, sz: t.s }));
        const tints = group.map((t) => new THREE.Color().setHSL(0.27 + (t.tint - 0.5) * 0.05, 0.25 + t.tint * 0.15, 0.8 + t.tint * 0.18));
        if (kinds[kind].trunk) this.instanced(kinds[kind].trunk, barkMat, ms, { shadow });
        const crown = this.instanced(kinds[kind].crown, this.foliage[kind === 'small' || kind === 'tall' ? 1 : 0], ms, { shadow, colors: tints });
        if (crown) this.foliageMeshes.push(crown);
      }
    }
    // uplights under the HQ's own trees at night
    for (const t of [...plant.round, ...plant.tall, ...plant.small]) if (t.x > lot.x0 && t.x < lot.x1 && t.z > lot.z0 && t.z < lot.z1) this.lightPools.push({ x: t.x, z: t.z, r: 2.4, color: [255, 222, 170], a: 0.45 });
  }

  // ---------- cars ----------

  buildCars() {
    const r = rng(9091);
    const kinds = ['sedan', 'hatch', 'suv'];
    this.carKinds = {};
    const paint = new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.4, roughness: 0.38, clearcoat: 0.85, clearcoatRoughness: 0.08 });
    const glass = new THREE.MeshPhysicalMaterial({ color: '#25313c', roughness: 0.05, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02 });
    this.headMat = new THREE.MeshStandardMaterial({ color: '#d9dde2', emissive: '#fff3d8', emissiveIntensity: 0.15, roughness: 0.2 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: '#5a0d0a', emissive: '#ff2414', emissiveIntensity: 0.3, roughness: 0.3 });
    const wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
    const MAX = 22;
    for (const kind of kinds) {
      const g = carGeometry(kind);
      const make = (geo, mat, shadow = true) => {
        const mesh = new THREE.InstancedMesh(geo, mat, MAX);
        mesh.count = 0;
        mesh.castShadow = shadow;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(mesh);
        return mesh;
      };
      this.carKinds[kind] = { geo: g, body: make(g.body, paint), glass: make(g.glass, glass), head: make(g.head, this.headMat, false), tail: make(g.tail, this.tailMat, false), used: 0 };
      this.carKinds[kind].body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    }
    this.wheels = new THREE.InstancedMesh(wheelGeometry(), wheelMat, MAX * 3 * 4);
    this.wheels.count = 0;
    this.wheels.castShadow = true;
    this.wheels.frustumCulled = false;
    this.wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.wheels);
    // the headlights' glow on the road at night
    this.beamMat = new THREE.MeshBasicMaterial({ map: spotTexture(), color: '#ffe4b0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const beam = new THREE.PlaneGeometry(1, 1);
    beam.rotateX(-Math.PI / 2);
    this.beams = new THREE.InstancedMesh(beam, this.beamMat, MAX * 3);
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 3;
    this.group.add(this.beams);
    this.paints = ['#d9dad6', '#1c1d20', '#8f959b', '#575d64', '#22314d', '#7d1f22', '#cfcdc6', '#2e3b33', '#a8a296', '#d9a832', '#3f5f7a', '#3b3b3b'];
    // the lanes round the HQ (cars keep to the right), each a straight line through two crossings
    const span = 340;
    const lanes = [
      { axis: 'ew', z: roadZ(1) + 1.75, dir: 1, every: [10, 18] }, // the south avenue, eastbound
      { axis: 'ew', z: roadZ(1) - 1.75, dir: -1, every: [11, 19] }, // westbound
      { axis: 'ns', x: roadX(1) - 1.75, dir: 1, every: [12, 22] }, // the east street, southbound
      { axis: 'ns', x: roadX(1) + 1.75, dir: -1, every: [12, 22] }, // northbound
      { axis: 'ew', z: roadZ(0) + 1.75, dir: 1, every: [22, 38] }, // the north street (behind)
      { axis: 'ew', z: roadZ(0) - 1.75, dir: -1, every: [22, 38] },
      { axis: 'ns', x: roadX(0) - 1.75, dir: 1, every: [20, 34] }, // the west street
      { axis: 'ns', x: roadX(0) + 1.75, dir: -1, every: [20, 34] },
    ];
    for (const l of lanes) {
      const c = l.axis === 'ew' ? W / 2 : H / 2;
      l.start = c - l.dir * span;
      l.end = c + l.dir * span;
      // where it must stop on red: before each crossing's crosswalk
      const crosses = l.axis === 'ew' ? [roadX(0), roadX(1)] : [roadZ(0), roadZ(1)];
      l.stops = crosses.map((x) => x - l.dir * (STREET / 2 + 3.9)).sort((a, b) => l.dir * (a - b));
      l.cars = [];
      l.next = r() * 6;
      l.rand = r;
    }
    this.lanes = lanes;
    // parked cars along the HQ's block
    this.parked = [];
    const park = (x, z, ry) => this.parked.push({ kind: kinds[Math.floor(r() * 3)], x, z, ry, color: new THREE.Color(this.paints[Math.floor(r() * this.paints.length)]) });
    for (const x of [6, 13, 29.5, 37]) park(x, roadZ(1) - 4.7, Math.PI);
    for (const z of [4, 18.5, 25]) park(roadX(1) - 4.7, z, -Math.PI / 2);
    for (const x of [9, 24, 31]) park(x, roadZ(0) + 4.7, 0);
    for (const x of [-60, 80]) park(x, roadZ(1) + 4.7, 0);
    this.signalTime = 0;
  }

  // The lights' cycle (world3d-plan.js).
  signal(axis) {
    return signalAt(axis, this.signalTime);
  }

  updateTraffic(dt) {
    this.signalTime += dt;
    for (const axis of ['ew', 'ns']) {
      const s = this.signal(axis);
      for (const k of ['red', 'amber', 'green']) this.signalMats[`${axis}-${k}`].emissiveIntensity = s === k ? 3.2 : 0;
    }
    for (const lane of this.lanes) {
      lane.next -= dt;
      if (lane.next <= 0) {
        const last = lane.cars[lane.cars.length - 1];
        if (!last || Math.abs(last.s - lane.start) > 14) {
          const kind = ['sedan', 'sedan', 'hatch', 'suv'][Math.floor(lane.rand() * 4)];
          lane.cars.push({ s: lane.start, v: 9 + lane.rand() * 3, cruise: 9.5 + lane.rand() * 3.5, kind, color: new THREE.Color(this.paints[Math.floor(lane.rand() * this.paints.length)]), roll: 0 });
        }
        lane.next = lane.every[0] + lane.rand() * (lane.every[1] - lane.every[0]);
      }
      const light = this.signal(lane.axis);
      for (let k = 0; k < lane.cars.length; k++) {
        const car = lane.cars[k];
        let target = car.cruise;
        // the light ahead
        for (const stop of lane.stops) {
          const dist = (stop - car.s) * lane.dir;
          if (dist < -0.5 || dist > 70) continue;
          const mustStop = light === 'red' || (light === 'amber' && dist > 9);
          if (mustStop) target = Math.min(target, Math.sqrt(Math.max(0, 2 * 3.2 * (dist - 1.2))));
          break;
        }
        // the car ahead
        const ahead = lane.cars[k - 1];
        if (ahead) {
          const gap = (ahead.s - car.s) * lane.dir - 5;
          target = Math.min(target, Math.max(0, (gap - 2.5) * 0.9));
        }
        const accel = target > car.v ? 2.2 : -5.5;
        car.v = Math.max(0, car.v + Math.max(-5.5 * dt, Math.min(accel * dt, target - car.v)));
        car.s += car.v * dt * lane.dir;
        car.roll += car.v * dt;
      }
      lane.cars = lane.cars.filter((car) => (lane.end - car.s) * lane.dir > 0);
    }
  }

  // Every car's pieces into the instances (moving ones and parked ones).
  placeCars(night) {
    for (const k of Object.values(this.carKinds)) k.used = 0;
    let wheels = 0;
    let beams = 0;
    const m = new THREE.Matrix4();
    const put = (kindName, x, z, ry, color, roll) => {
      const kind = this.carKinds[kindName];
      if (kind.used >= kind.body.instanceMatrix.count) return;
      const i = kind.used++;
      const base = matrixAt(x, ROAD, z, { ry });
      kind.body.setMatrixAt(i, base);
      kind.body.setColorAt(i, color);
      kind.glass.setMatrixAt(i, base);
      kind.head.setMatrixAt(i, base);
      kind.tail.setMatrixAt(i, base);
      for (const [wx, wz] of kind.geo.wheels) {
        m.copy(base).multiply(matrixAt(wx, kind.geo.R, wz, { rz: -roll / kind.geo.R }));
        this.wheels.setMatrixAt(wheels++, m);
      }
      if (night > 0.02 && roll >= 0) {
        // a soft pool of light ahead of the car
        m.copy(base).multiply(matrixAt(kind.geo.length / 2 + 3.2, 0.03, 0, { sx: 6.5, sz: 3.6 }));
        this.beams.setMatrixAt(beams++, m);
      }
    };
    for (const lane of this.lanes) {
      for (const car of lane.cars) {
        const x = lane.axis === 'ew' ? car.s : lane.x;
        const z = lane.axis === 'ew' ? lane.z : car.s;
        const ry = lane.axis === 'ew' ? (lane.dir > 0 ? 0 : Math.PI) : lane.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
        put(car.kind, x, z, ry, car.color, car.roll);
      }
    }
    for (const p of this.parked) put(p.kind, p.x, p.z, p.ry, p.color, -1);
    for (const k of Object.values(this.carKinds)) {
      for (const mesh of [k.body, k.glass, k.head, k.tail]) {
        mesh.count = k.used;
        mesh.instanceMatrix.needsUpdate = true;
      }
      if (k.body.instanceColor) k.body.instanceColor.needsUpdate = true;
    }
    this.wheels.count = wheels;
    this.wheels.instanceMatrix.needsUpdate = true;
    this.beams.count = beams;
    this.beams.instanceMatrix.needsUpdate = true;
  }

  // ---------- the ground's light at night ----------

  buildLightMap() {
    const a = this.lightArea;
    const k = 3; // pixels a metre
    const w = Math.round((a.x1 - a.x0) * k);
    const h = Math.round((a.z1 - a.z0) * k);
    const c = makeCanvas(w, h);
    const g = c.getContext('2d');
    g.fillStyle = '#000000';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    for (const p of this.lightPools) {
      const x = (p.x - a.x0) * k;
      const y = (p.z - a.z0) * k;
      const rad = p.r * k;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      const [cr, cg, cb] = p.color;
      grd.addColorStop(0, `rgba(${cr},${cg},${cb},${p.a})`);
      grd.addColorStop(0.45, `rgba(${cr},${cg},${cb},${p.a * 0.45})`);
      grd.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      g.fillStyle = grd;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    const tex = toTexture(c, { repeat: [1, 1] });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.channel = 1;
    this.lightTex = tex;
    for (const mat of [this.mats.paver, this.mats.asphalt, this.mats.granite, this.mats.grass, this.mats.concrete]) {
      mat.lightMap = tex;
      mat.lightMapIntensity = 0;
      mat.needsUpdate = true;
    }
  }

  // Each frame: the traffic, the lights, the leaves, the water.
  update(dt, t, sky, { hour = 12 } = {}) {
    this.uniforms.uTime.value = t;
    const on = sky.lightsOn;
    for (const f of this.facades) {
      f.userData.uniforms.uNight.value = sky.windows;
      f.userData.uniforms.uDay.value = 0.04 + sky.daylight * 0.96;
      f.userData.uniforms.uLit.value = litShare(hour);
    }
    this.lampLens.emissiveIntensity = on * 4;
    this.bollardLens.emissiveIntensity = on * 3;
    for (const mat of [this.mats.paver, this.mats.asphalt, this.mats.granite, this.mats.grass, this.mats.concrete]) mat.lightMapIntensity = on * 4.2;
    this.mats.water.emissiveIntensity = on * 0.16;
    this.headMat.emissiveIntensity = 0.15 + on * 3.5;
    this.tailMat.emissiveIntensity = 0.3 + on * 2.2;
    this.beamMat.opacity = on * 0.5;
    if (this.water) this.mats.water.normalMap.offset.set((t * 0.004) % 1, (t * 0.0025) % 1);
    this.updateTraffic(Math.min(dt, 0.1));
    this.placeCars(on);
  }

  dispose() {
    this.lightTex?.dispose();
  }
}
