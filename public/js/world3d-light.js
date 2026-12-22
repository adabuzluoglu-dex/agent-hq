// The light inside the 3D headquarters.
//
// RoomLight: every lamp, screen and fire of the building in one small volume
// of light (a grid of half a metre, how much light comes there and from
// where). Furniture, walls and people read it, so a face is lit by its desk
// lamp and a room goes dark when its lights go off, whatever the number of
// lamps, at the price of three texture reads.
//
// FloorMirror: the polished floors show the room upside down: the scene
// once more from under the floor, sharper on marble, softer on wood.
//
// aimSun() and SOFT: the sun's shadows, sharp where a thing touches the floor
// and softer the farther they fall, drawn finer the closer you look.
//
// slabs(): large stone tiles, each cut from another part of the picture, with
// their joints (drawn by the shader, so no pattern repeats).

import * as THREE from 'three';
import { H, W, roomOf } from './world.js';

const CELL = 0.5;
const NX = Math.round(W / CELL);
const NZ = Math.round(H / CELL);
const NY = 6;
const TOP = NY * CELL;

const wrap = (mat, key, patch) => {
  const before = mat.onBeforeCompile;
  const had = mat.customProgramCacheKey;
  const own = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? had.call(mat) : '';
  mat.onBeforeCompile = (s, r) => {
    before?.call(mat, s, r);
    patch(s);
  };
  mat.customProgramCacheKey = () => `${own}|${key}`;
  return mat;
};

// The world position of what's drawn (moved and instanced things too).
const WORLD = (s) => {
  if (s.vertexShader.includes('vHqPos')) return;
  s.vertexShader = s.vertexShader.replace('#include <common>', 'varying vec3 vHqPos;\n#include <common>').replace('#include <project_vertex>', `#include <project_vertex>
  vec4 hqAt = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    hqAt = instanceMatrix * hqAt;
  #endif
  vHqPos = ( modelMatrix * hqAt ).xyz;`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', 'varying vec3 vHqPos;\n#include <common>');
};

export class RoomLight {
  constructor() {
    this.groups = new Map(); // name -> { lamps, box, sum, value }
    const tex = () => {
      const t = new THREE.Data3DTexture(new Uint16Array(NX * NZ * NY * 4), NX, NZ, NY);
      t.type = THREE.HalfFloatType;
      t.format = THREE.RGBAFormat;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    };
    this.tex = [tex(), tex(), tex()];
    this.acc = new Float32Array(NX * NZ * NY * 12);
    this.uniforms = {
      uRoomR: { value: this.tex[0] }, uRoomG: { value: this.tex[1] }, uRoomB: { value: this.tex[2] },
      uRoomGain: { value: 1 },
      // under a roof the sky lights less (how much of it still comes in)
      uSkyIn: { value: 1 },
      // 1 when a roof is on: the sky's light then comes in at the glass walls
      uWindows: { value: 0 },
      // the sun's light that has bounced off floors and walls
      uBounce: { value: new THREE.Color(0, 0, 0) },
    };
    this.shown = '';
  }

  // A lamp of a group (an office's, the lobby's, the fire…). power: how bright
  // one metre away; down: 0 all round, 1 a spot on the floor; reach in metres.
  lamp(group, x, y, z, color, power, { down = 0, reach = 5.5, bounce = 1 } = {}) {
    if (!this.groups.has(group)) this.groups.set(group, { lamps: [], value: 0 });
    this.groups.get(group).lamps.push({ x, y, z, c: new THREE.Color(color), power, down, reach, bounce });
  }

  // Works out what every group gives where (once, after the rooms are built).
  bake() {
    for (const g of this.groups.values()) {
      let [x0, x1, z0, z1] = [1e9, -1e9, 1e9, -1e9];
      for (const l of g.lamps) {
        x0 = Math.min(x0, l.x - l.reach);
        x1 = Math.max(x1, l.x + l.reach);
        z0 = Math.min(z0, l.z - l.reach);
        z1 = Math.max(z1, l.z + l.reach);
      }
      const ix0 = Math.max(0, Math.floor(x0 / CELL));
      const ix1 = Math.min(NX, Math.ceil(x1 / CELL));
      const iz0 = Math.max(0, Math.floor(z0 / CELL));
      const iz1 = Math.min(NZ, Math.ceil(z1 / CELL));
      const sum = new Float32Array((ix1 - ix0) * (iz1 - iz0) * NY * 12);
      for (const l of g.lamps) {
        const home = roomOf(Math.floor(l.x), Math.floor(l.z));
        const area = home ? home.w * home.h : 60;
        const around = (l.power * l.bounce * (1 - l.down * 0.45) * 2.6) / (area + 30);
        const col = [l.c.r, l.c.g, l.c.b];
        for (let iy = 0; iy < NY; iy++) {
          const y = (iy + 0.5) * CELL;
          for (let iz = iz0; iz < iz1; iz++) {
            const z = (iz + 0.5) * CELL;
            for (let ix = ix0; ix < ix1; ix++) {
              const x = (ix + 0.5) * CELL;
              const dx = l.x - x;
              const dy = l.y - y;
              const dz = l.z - z;
              const d2 = dx * dx + dy * dy + dz * dz;
              const d = Math.sqrt(d2);
              if (d > l.reach) continue;
              const same = !home || roomOf(Math.floor(x), Math.floor(z)) === home;
              const edge = 1 - (d / l.reach) ** 4;
              let e = (l.power / (d2 + 0.12)) * edge * edge;
              if (l.down) {
                const c = dy / Math.max(d, 1e-3);
                e *= 1 - l.down + l.down * (0.05 + 0.95 * THREE.MathUtils.smoothstep(c, 0.35, 0.85));
              }
              if (!same) e *= 0.22;
              const flat = same ? around * 4 : around * 0.35;
              const k = ((iy * (iz1 - iz0) + (iz - iz0)) * (ix1 - ix0) + (ix - ix0)) * 12;
              for (let a = 0; a < 3; a++) {
                sum[k + a * 4] += (e + flat) * col[a];
                sum[k + a * 4 + 1] += (e * dx * col[a]) / Math.max(d, 1e-3);
                sum[k + a * 4 + 2] += (e * dy * col[a]) / Math.max(d, 1e-3);
                sum[k + a * 4 + 3] += (e * dz * col[a]) / Math.max(d, 1e-3);
              }
            }
          }
        }
      }
      Object.assign(g, { ix0, ix1, iz0, iz1, sum });
    }
    this.baked = true;
  }

  // A colour over a whole group's (white) light.
  tint(group, color) {
    const g = this.groups.get(group);
    if (g) g.tint = color;
  }

  // How bright each group is now ({ name: 0..1 }); the volume is filled again only when that changed.
  set(values) {
    if (!this.baked) return;
    let key = '';
    for (const [name, g] of this.groups) {
      g.value = values(name);
      key += `${Math.round(g.value * 40)}${g.tint || ''},`;
    }
    if (key === this.shown) return;
    this.shown = key;
    const { acc } = this;
    acc.fill(0);
    for (const g of this.groups.values()) {
      const v = g.value;
      if (v < 0.004) continue;
      const nx = g.ix1 - g.ix0;
      const nz = g.iz1 - g.iz0;
      const c = g.tint ? new THREE.Color(g.tint) : null;
      const k = [c ? c.r * v : v, c ? c.g * v : v, c ? c.b * v : v];
      for (let iy = 0; iy < NY; iy++) {
        for (let iz = 0; iz < nz; iz++) {
          let from = (iy * nz + iz) * nx * 12;
          let to = ((iy * NZ + iz + g.iz0) * NX + g.ix0) * 12;
          for (let i = 0; i < nx * 3; i++) {
            const f = k[i % 3];
            for (let j = 0; j < 4; j++) acc[to++] += g.sum[from++] * f;
          }
        }
      }
    }
    const half = THREE.DataUtils.toHalfFloat;
    for (let a = 0; a < 3; a++) {
      const d = this.tex[a].image.data;
      for (let i = 0, k = a * 4; i < d.length; i += 4, k += 12) {
        d[i] = half(acc[k]);
        d[i + 1] = half(acc[k + 1]);
        d[i + 2] = half(acc[k + 2]);
        d[i + 3] = half(acc[k + 3]);
      }
      this.tex[a].needsUpdate = true;
    }
  }

  // Lets a material be lit by the rooms' lamps.
  light(mat) {
    if (mat.userData.roomLit) return mat;
    mat.userData.roomLit = true;
    const u = this.uniforms;
    return wrap(mat, 'room', (s) => {
      Object.assign(s.uniforms, u);
      WORLD(s);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
uniform highp sampler3D uRoomR; uniform highp sampler3D uRoomG; uniform highp sampler3D uRoomB; uniform float uRoomGain; uniform float uSkyIn; uniform float uWindows; uniform vec3 uBounce;
float hqInside = 0.0; float hqSky = 1.0; float hqMirrored = 0.0; vec3 hqFrom = vec3( 0.0, 1.0, 0.0 ); vec3 hqBeam = vec3( 0.0 );
vec3 hqRoom( vec3 p, vec3 n ) {
  p += n * 0.12;
  vec2 e = min( p.xz, vec2( ${W}.0, ${H}.0 ) - p.xz );
  hqInside = smoothstep( -0.25, 0.05, min( e.x, e.y ) ) * smoothstep( ${(TOP + 0.5).toFixed(1)}, ${TOP.toFixed(1)}, p.y );
  if ( hqInside <= 0.0 ) return vec3( 0.0 );
  // (under a roof, daylight is what's left of it some steps from the glass)
  float hqGlass = min( min( max( p.z, 0.0 ), ${H}.0 - p.z ), ${W}.0 - p.x );
  hqSky = mix( uSkyIn, min( 1.0, uSkyIn + 0.62 * exp( - hqGlass * 0.42 ) ), uWindows );
  vec3 q = vec3( p.x / ${W}.0, p.z / ${H}.0, clamp( p.y / ${TOP.toFixed(1)}, 0.02, 0.98 ) );
  vec4 r = textureLod( uRoomR, q, 0.0 ); vec4 g = textureLod( uRoomG, q, 0.0 ); vec4 b = textureLod( uRoomB, q, 0.0 );
  vec3 way = r.yzw + g.yzw + b.yzw; vec3 all = vec3( r.x, g.x, b.x ); float len = length( way ); float sum = max( all.r + all.g + all.b, 1e-5 );
  float one = clamp( len / sum, 0.0, 1.0 ); hqFrom = len > 1e-5 ? way / len : vec3( 0.0, 1.0, 0.0 );
  float c = dot( n, hqFrom ) * 0.5 + 0.5;
  hqBeam = all * one;
  return all * mix( 0.25, c * c * 0.86 + 0.02, one ) * uRoomGain * hqInside;
}`)
        .replace('#include <lights_fragment_end>', `
  vec3 hqN = inverseTransformDirection( normal, viewMatrix );
  vec3 hqLit = hqRoom( vHqPos, hqN );
  #if defined( RE_IndirectDiffuse )
    irradiance *= mix( 1.0, hqSky, hqInside );
    #if defined( USE_ENVMAP ) && defined( STANDARD )
      iblIrradiance *= mix( 1.0, hqSky, hqInside );
    #endif
    irradiance += hqLit + uBounce * hqSky * hqInside * ( 0.72 - 0.28 * hqN.y );
  #endif
  #if defined( RE_IndirectSpecular )
    radiance *= mix( 1.0, mix( hqSky, 1.0, 0.25 ), hqInside * ( 1.0 - hqMirrored ) );
  #endif
  #ifdef STANDARD
    // (a soft shine from where most of the light comes)
    if ( hqInside > 0.0 ) {
      PhysicalMaterial hqSoft = material; hqSoft.roughness = max( material.roughness, 0.34 );
      vec3 hqL = normalize( ( viewMatrix * vec4( hqFrom, 0.0 ) ).xyz );
      reflectedLight.directSpecular += hqBeam * uRoomGain * hqInside * saturate( dot( normal, hqL ) ) * BRDF_GGX( hqL, geometryViewDir, geometryNormal, hqSoft ) * 0.8;
    }
  #endif
  #include <lights_fragment_end>`);
    });
  }

  dispose() {
    for (const t of this.tex) t.dispose();
  }
}

// Large tiles on a floor or a wall: `size` metres, a joint of `joint` metres in
// `color`, each tile showing another part of the picture. y: up a wall instead.
export function slabs(mat, { size = 1.2, across = 0, joint = 0.0035, color = '#8f8a82', vary = 0.07, off = 0, turn = true } = {}) {
  const u = { uTile: { value: new THREE.Vector4(size, across || size, joint, off) }, uJoint: { value: new THREE.Color(color) }, uVary: { value: vary } };
  mat.userData.slabs = true;
  return wrap(mat, `slabs${turn ? 1 : 0}`, (s) => {
    Object.assign(s.uniforms, u);
    WORLD(s);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uTile; uniform vec3 uJoint; uniform float uVary; float hqGap = 0.0; float hqTone = 1.0;
vec2 hqTileUv( vec2 uv ) {
  vec2 p = vHqPos.xz / uTile.xy; p.x += uTile.w * mod( floor( p.y ), 2.0 );
  vec2 id = floor( p ); vec3 h = fract( sin( vec3( dot( id, vec2( 127.1, 311.7 ) ), dot( id, vec2( 269.5, 183.3 ) ), dot( id, vec2( 419.2, 371.9 ) ) ) ) * 43758.5453 );
  hqTone = 1.0 + ( h.z - 0.5 ) * 2.0 * uVary;
  vec2 g = abs( fract( p - 0.5 ) - 0.5 ) * uTile.xy; vec2 w = max( fwidth( vHqPos.xz ), vec2( 1e-4 ) );
  vec2 k = 1.0 - smoothstep( vec2( uTile.z * 0.5 ), vec2( uTile.z * 0.5 ) + w, g ); hqGap = max( k.x, k.y ) * clamp( uTile.z / max( w.x, w.y ) * 1.6, 0.12, 1.0 );
  ${turn ? 'if ( h.x > 0.5 ) uv = uv.yx; if ( h.y > 0.5 ) uv = - uv;' : ''}
  return uv + h.xy * 7.0;
}`)
      .replace('#include <map_fragment>', `
  vec2 hqUv = hqTileUv( vMapUv ); vec2 hqDx = dFdx( vMapUv ); vec2 hqDy = dFdy( vMapUv );
  // (the picture's own slope, so its jump at a joint doesn't show as a line)
  diffuseColor *= textureGrad( map, hqUv, hqDx, hqDy ); diffuseColor.rgb = mix( diffuseColor.rgb * hqTone, uJoint, hqGap );`)
      .replace('#include <roughnessmap_fragment>', `
  float roughnessFactor = roughness;
  #ifdef USE_ROUGHNESSMAP
    roughnessFactor *= textureGrad( roughnessMap, hqUv, hqDx, hqDy ).g;
  #endif
  roughnessFactor = mix( roughnessFactor, 0.85, hqGap );`)
      .replace('#include <normal_fragment_maps>', '');
  });
}

// Ground outside: a second, wider look at the same picture in patches, and
// slow changes of tone, so a street or a lawn doesn't show its tiles.
export function natural(mat, { vary = 0.2, far = 0.29 } = {}) {
  return wrap(mat, `natural${vary}|${far}`, (s) => {
    WORLD(s);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
float hqBump( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); vec4 h = fract( sin( vec4( dot( i, vec2( 127.1, 311.7 ) ), dot( i + vec2( 1.0, 0.0 ), vec2( 127.1, 311.7 ) ), dot( i + vec2( 0.0, 1.0 ), vec2( 127.1, 311.7 ) ), dot( i + 1.0, vec2( 127.1, 311.7 ) ) ) ) * 43758.5453 ); return mix( mix( h.x, h.y, f.x ), mix( h.z, h.w, f.x ), f.y ); }`)
      .replace('#include <map_fragment>', `
  float hqPatch = hqBump( vHqPos.xz * 0.13 ) * 0.6 + hqBump( vHqPos.xz * 0.43 + 7.0 ) * 0.4;
  vec4 hqSeen = texture2D( map, vMapUv );
  ${far ? `hqSeen = mix( hqSeen, texture2D( map, mat2( 0.8, 0.6, -0.6, 0.8 ) * vMapUv * ${far.toFixed(3)} + 3.1 ), smoothstep( 0.38, 0.62, hqPatch ) * 0.7 );` : ''}
  diffuseColor *= hqSeen; diffuseColor.rgb *= 1.0 + ( hqPatch - 0.5 ) * ${(vary * 2).toFixed(3)} + ( hqBump( vHqPos.xz * 0.031 + 3.0 ) - 0.5 ) * ${vary.toFixed(3)};`);
  });
}

// ---------- the sun's shadows ----------

const DEPTH = 215; // metres the sun's shadow camera sees into (world3d-sky.js: far - near)

// The sun isn't a point: what casts a shadow far from where it falls casts a
// soft one. A few looks for what's in the way, then a disc as wide as that
// asks, turned a little every frame (the picture joins the frames). Two
// numbers come in the light's own radius: the frame (whole part) and the
// metres the shadow map covers (128ths). Without them, three.js's own way.
const SOFT = `#elif defined( SHADOWMAP_TYPE_PCF_SOFT )
  float hqSpan = fract( shadowRadius ) * 128.0;
  if ( hqSpan > 1.0 ) {
    float hqTurn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy + floor( shadowRadius ) * 5.588238, vec2( 0.06711056, 0.00583715 ) ) ) );
    float hqBlock = 0.0; float hqN = 0.0; float hqWide = 0.2 / hqSpan;
    for ( int i = 0; i < 6; i ++ ) {
      float r = sqrt( ( float( i ) + 0.5 ) / 6.0 ) * hqWide; float a = float( i ) * 2.3999632 + hqTurn;
      float d = unpackRGBAToDepth( textureLod( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r, 0.0 ) );
      if ( d < shadowCoord.z ) { hqBlock += d; hqN += 1.0; }
    }
    if ( hqN < 0.5 ) shadow = 1.0;
    else {
      float hqGap = max( 0.0, shadowCoord.z - hqBlock / hqN ) * ${DEPTH}.0;
      float hqDisc = max( clamp( hqGap * 0.026, 0.006, 0.2 ) / hqSpan, 1.1 / shadowMapSize.x );
      shadow = 0.0;
      for ( int i = 0; i < 10; i ++ ) {
        float r = sqrt( ( float( i ) + 0.5 ) / 10.0 ) * hqDisc; float a = float( i ) * 2.3999632 + hqTurn;
        shadow += step( shadowCoord.z, unpackRGBAToDepth( textureLod( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r, 0.0 ) ) );
      }
      shadow *= 0.1;
    }
  } else {`;
{
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const from = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )');
  const to = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )', from);
  if (from > 0 && to > from) THREE.ShaderChunk.shadowmap_pars_fragment = `${chunk.slice(0, from)}${SOFT}${chunk.slice(from + '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )'.length, to)}  }\n${chunk.slice(to)}`;
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

// Points the sun's shadow camera at what's looked at: a small piece of the
// world close by (every centimetre has its shadow), the whole block from
// afar. It moves in whole pixels of its map, so shadows don't swim.
// at: the middle; half: how far it reaches (metres).
export function aimSun(sun, dir, at, half, frame) {
  const size = sun.shadow.mapSize.x;
  const cam = sun.shadow.camera;
  // (a few sizes only: a new one redraws every edge)
  const h = 11 * 1.28 ** Math.max(0, Math.ceil(Math.log(half / 11) / Math.log(1.28)));
  if (Math.abs(cam.right - h) > 1e-3) {
    Object.assign(cam, { left: -h, right: h, top: h, bottom: -h });
    cam.updateProjectionMatrix();
  }
  _z.copy(dir).normalize();
  _x.set(0, 1, 0).cross(_z).normalize();
  _y.copy(_z).cross(_x);
  const px = (h * 2) / size;
  const a = at.dot(_x);
  const b = at.dot(_y);
  sun.target.position.copy(at).addScaledVector(_x, Math.round(a / px) * px - a).addScaledVector(_y, Math.round(b / px) * px - b);
  sun.position.copy(sun.target.position).addScaledVector(_z, 120);
  sun.shadow.radius = frame < 0 ? 1 : (frame % 64) + Math.min(0.99, (h * 2) / 128);
}

// ---------- the polished floors ----------

export class FloorMirror {
  constructor() {
    this.cam = new THREE.PerspectiveCamera();
    this.matrix = new THREE.Matrix4();
    this.uniforms = { uMirror: { value: null }, uMirrorMat: { value: this.matrix }, uMirrorOn: { value: 0 }, uMirrorTexel: { value: new THREE.Vector2(1, 1) } };
    this.hidden = [];
    this.on = false;
  }

  // Lets a floor show the reflection. blur: how much its polish softens it.
  polish(mat, { blur = 1, strength = 1 } = {}) {
    const u = { ...this.uniforms, uMirrorLook: { value: new THREE.Vector2(blur, strength) } };
    return wrap(mat, 'mirror', (s) => {
      Object.assign(s.uniforms, u);
      WORLD(s);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uMirror; uniform mat4 uMirrorMat; uniform float uMirrorOn; uniform vec2 uMirrorTexel; uniform vec2 uMirrorLook;')
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
  #if defined( RE_IndirectSpecular )
    if ( uMirrorOn > 0.0 ) {
      vec4 hqM = uMirrorMat * vec4( vHqPos, 1.0 ); vec2 hqMu = hqM.xy / hqM.w;
      vec3 hqMn = inverseTransformDirection( normal, viewMatrix ); hqMu += hqMn.xz * 0.035;
      float hqLod = clamp( material.roughness * 7.5 * uMirrorLook.x, 0.0, 5.5 ); vec2 hqR = uMirrorTexel * exp2( hqLod ) * 0.75;
      vec3 hqMi = textureLod( uMirror, hqMu, hqLod ).rgb * 0.28;
      hqMi += ( textureLod( uMirror, hqMu + vec2( hqR.x, hqR.y ), hqLod ).rgb + textureLod( uMirror, hqMu + vec2( - hqR.x, hqR.y ), hqLod ).rgb + textureLod( uMirror, hqMu + vec2( hqR.x, - hqR.y ), hqLod ).rgb + textureLod( uMirror, hqMu - hqR, hqLod ).rgb ) * 0.18;
      hqMirrored = uMirrorOn * uMirrorLook.y; radiance = mix( radiance, hqMi, hqMirrored );
    }
  #endif`);
    });
  }

  setSize(w, h) {
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    if (this.rt?.width === rw && this.rt?.height === rh) return;
    this.rt?.dispose();
    this.rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, samples: 0 });
    this.uniforms.uMirror.value = this.rt.texture;
    this.uniforms.uMirrorTexel.value.set(1 / rw, 1 / rh);
  }

  // The scene from under the floor (y = 0). hide: what isn't in the mirror.
  render(renderer, scene, camera, hide) {
    const show = this.on && this.rt && camera.position.y > 0.05;
    this.uniforms.uMirrorOn.value = show ? 1 : 0;
    if (!show) return;
    const v = this.cam;
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const rot = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const to = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(eye);
    v.position.set(eye.x, -eye.y, eye.z);
    const up = new THREE.Vector3(0, 1, 0).applyMatrix4(rot);
    v.up.set(up.x, -up.y, up.z);
    v.lookAt(to.x, -to.y, to.z);
    v.near = camera.near;
    v.far = camera.far;
    v.updateMatrixWorld();
    v.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    // (nothing below the floor is drawn: the near plane lies on it)
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.002).applyMatrix4(v.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = v.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    this.uniforms.uMirrorOn.value = 0;
    const was = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    const target = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.rt);
    renderer.render(scene, v);
    renderer.setRenderTarget(target);
    renderer.autoClear = clear;
    hide.forEach((o, i) => (o.visible = was[i]));
    this.uniforms.uMirrorOn.value = 1;
  }

  dispose() {
    this.rt?.dispose();
  }
}
