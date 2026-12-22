// The 3D headquarters' sky and daylight: the sun where it really is now
// (sun.js: the PC's clock, a place guessed from its time zone), a sky that
// goes from midday blue through sunset to a starry night, slow clouds, the
// sun's light and soft shadows by day and the moon's by night, the air's
// haze over the city, and reflections (the environment map) that follow the
// sky. The rest of the world reads `state`: how dark it is, so street lamps,
// windows, cars and the offices switch their lights on and off.

import * as THREE from 'three';
import { herePlace, sunAt, sunDirection } from './sun.js';

// The sky and the light at a few heights of the sun (degrees); in between, mixed.
const KEYS = [
  { el: -18, zenith: '#02050b', horizon: '#0b1324', ground: '#08090c', glow: '#000000', sun: '#9fb2dc', sunI: 0, hemiSky: '#1f2d4d', hemiGround: '#0b0c10', hemiI: 0.34, envI: 0.24, exposure: 1.6, stars: 1, cloudLit: '#1d2230', cloudDark: '#0b0d13' },
  { el: -9, zenith: '#081227', horizon: '#2a3254', ground: '#0d0e13', glow: '#3a2747', sun: '#9fb2dc', sunI: 0, hemiSky: '#2c3a62', hemiGround: '#111217', hemiI: 0.36, envI: 0.27, exposure: 1.5, stars: 0.75, cloudLit: '#3a3550', cloudDark: '#14151f' },
  { el: -3, zenith: '#1b3563', horizon: '#c47a5c', ground: '#1d1a1a', glow: '#ff7b45', sun: '#ff8a50', sunI: 0, hemiSky: '#5a6390', hemiGround: '#2a2422', hemiI: 0.4, envI: 0.34, exposure: 1.25, stars: 0.12, cloudLit: '#e08a6a', cloudDark: '#4a3a52' },
  { el: 1, zenith: '#2c5392', horizon: '#f4a06a', ground: '#3a302b', glow: '#ff8a3d', sun: '#ff9a55', sunI: 0.9, hemiSky: '#7d8cb6', hemiGround: '#5a4a3e', hemiI: 0.44, envI: 0.42, exposure: 1.06, stars: 0, cloudLit: '#ffb07a', cloudDark: '#6e5a6a' },
  { el: 6, zenith: '#3768ae', horizon: '#f2c294', ground: '#4b4540', glow: '#ffae6a', sun: '#ffc285', sunI: 2.0, hemiSky: '#9cb3d9', hemiGround: '#6a5c4e', hemiI: 0.5, envI: 0.5, exposure: 1.0, stars: 0, cloudLit: '#ffe2c4', cloudDark: '#8a8494' },
  { el: 18, zenith: '#3a74c9', horizon: '#cfe0ee', ground: '#5d5f60', glow: '#fff0d8', sun: '#ffefda', sunI: 2.9, hemiSky: '#b5cbe7', hemiGround: '#7a6d5e', hemiI: 0.56, envI: 0.58, exposure: 1.0, stars: 0, cloudLit: '#ffffff', cloudDark: '#aab5c3' },
  { el: 45, zenith: '#2c66c2', horizon: '#d3e4f2', ground: '#66686a', glow: '#ffffff', sun: '#fff7ec', sunI: 3.2, hemiSky: '#c2d6ee', hemiGround: '#827464', hemiI: 0.6, envI: 0.62, exposure: 1.0, stars: 0, cloudLit: '#ffffff', cloudDark: '#b4bfcc' },
];
const COLOR_KEYS = ['zenith', 'horizon', 'ground', 'glow', 'sun', 'hemiSky', 'hemiGround', 'cloudLit', 'cloudDark'];
for (const k of KEYS) for (const c of COLOR_KEYS) k[c] = new THREE.Color(k[c]);

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function sample(el) {
  let i = 0;
  while (i < KEYS.length - 2 && el > KEYS[i + 1].el) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (el - a.el) / (b.el - a.el)));
  const out = {};
  for (const k of Object.keys(a)) {
    if (k === 'el') continue;
    out[k] = a[k] instanceof THREE.Color ? a[k].clone().lerp(b[k], t) : a[k] + (b[k] - a[k]) * t;
  }
  return out;
}

const VERT = `varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // (always at the far end: behind everything)
}`;

const FRAG = `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uGlow;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunDisc;
uniform vec3 uMoonDir; uniform float uStars; uniform float uTime;
uniform float uClouds; uniform float uCover; uniform vec3 uCloudLit; uniform vec3 uCloudDark;
varying vec3 vDir;
float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // the gradient: the horizon's haze up to the zenith; below it, the ground's haze
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
  col = mix(col, uGround, smoothstep(0.0, -0.18, h));
  // the glow round the sun, wide and warm near the horizon at sunset
  float cs = max(dot(d, uSunDir), 0.0);
  float low = 1.0 - smoothstep(-0.05, 0.35, uSunDir.y);
  col += uGlow * (pow(cs, 6.0) * (0.22 + 0.5 * low) + pow(cs, 48.0) * 0.55);
  col += uGlow * low * 0.35 * pow(1.0 - abs(h), 8.0) * pow(cs * 0.5 + 0.5, 3.0);
  // the sun itself
  col += uSunColor * smoothstep(0.99985, 0.99995, cs) * uSunDisc;
  // clouds, drifting
  if (uClouds > 0.0 && h > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 0.55 + vec2(uTime * 0.0035, uTime * 0.0012);
    float n = fbm(uv * 1.2);
    float c = smoothstep(0.62 - uCover * 0.3, 0.86 - uCover * 0.2, n);
    float lit = clamp(0.55 + (n - fbm(uv * 1.2 + uSunDir.xz * 0.06)) * 6.0, 0.0, 1.0);
    vec3 cloud = mix(uCloudDark, uCloudLit, lit);
    col = mix(col, cloud, c * smoothstep(0.0, 0.22, h) * uClouds);
  }
  // the stars and the moon
  if (uStars > 0.0 && h > 0.0) {
    vec3 p = d * 240.0; vec3 cell = floor(p); float r = hash3(cell);
    if (r > 0.9962) {
      float s = smoothstep(0.16, 0.0, length(fract(p) - 0.5));
      col += vec3(0.85, 0.9, 1.0) * s * uStars * (0.55 + 0.45 * sin(uTime * 2.3 + r * 97.0)) * smoothstep(0.0, 0.25, h);
    }
    float cm = max(dot(d, uMoonDir), 0.0);
    col += vec3(0.86, 0.9, 0.98) * (smoothstep(0.99988, 0.99993, cm) * 1.6 + pow(cm, 400.0) * 0.12) * uStars;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

// The moon's place: high in the south-west sky through the night.
const MOON = sunDirection(52, 205);

export class Sky {
  // world: the World3D (its scene, renderer, the floor's middle)
  constructor(world, { center }) {
    this.world = world;
    this.center = center.clone();
    this.place = herePlace();
    this.state = { el: 30, az: 180, night: 0, lightsOn: 0, windows: 0, daylight: 1 };
    this.uniforms = {
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uSunDisc: { value: 18 },
      uMoonDir: { value: new THREE.Vector3(MOON.x, MOON.y, MOON.z) }, uStars: { value: 0 }, uTime: { value: 0 },
      uClouds: { value: 1 }, uCover: { value: 0.45 }, uCloudLit: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    world.scene.add(this.dome);
    // the air over the city: the far towers fade into the horizon's colour
    world.scene.fog = new THREE.Fog(new THREE.Color('#cfe0ee'), 220, 1250);

    // the sun (and, at night, the moon): one light with soft shadows over the block
    const sun = new THREE.DirectionalLight('#fff1dc', 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -42;
    sc.right = 42;
    sc.top = 42;
    sc.bottom = -42;
    sc.near = 5;
    sc.far = 220;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    sun.target.position.copy(this.center);
    world.scene.add(sun, sun.target);
    this.sun = sun;
    this.hemi = new THREE.HemisphereLight('#c2d6ee', '#827464', 0.55);
    world.scene.add(this.hemi);

    // the reflections: the same sky (and the ground's colour below), drawn into an environment map now and then
    this.envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat);
    envDome.frustumCulled = false;
    this.envScene.add(envDome);
    this.envGroundMat = new THREE.MeshBasicMaterial({ color: '#555555', side: THREE.DoubleSide });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(48, 32), this.envGroundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -3;
    this.envScene.add(ground);
    // a ring of city blocks round the horizon, so glass shows buildings, not only sky
    const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.envGroundMat, 36);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2 + 0.07;
      const hgt = 4 + ((i * 7919) % 13) * 0.9;
      m.compose(new THREE.Vector3(Math.cos(a) * 40, hgt / 2 - 3, Math.sin(a) * 40), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a), new THREE.Vector3(3, hgt, 7));
      blocks.setMatrixAt(i, m);
    }
    this.envScene.add(blocks);
    this.pmrem = new THREE.PMREMGenerator(world.renderer);
    this.envAt = -Infinity;
    this.envEl = null;
    this.checkedAt = -Infinity;
  }

  // Each frame (cheap): the clouds and stars move; the sun is worked out
  // again every few seconds, and the reflections redrawn when the sky has
  // really changed. now: the PC's time (ms).
  update(t, camera, { clouds = true, force = false } = {}) {
    this.uniforms.uTime.value = t;
    this.uniforms.uClouds.value = clouds ? 1 : 0;
    this.dome.position.copy(camera.position);
    const now = Date.now();
    if (!force && now - this.checkedAt < 4000) return this.state;
    this.checkedAt = now;
    const { elevation, azimuth } = sunAt(new Date(now), this.place.lat, this.place.lon);
    this.apply(elevation, azimuth);
    const env = this.envEl === null || Math.abs(elevation - this.envEl) > 1.6 || now - this.envAt > 180_000;
    if (env || force) this.refreshEnvironment(now, elevation);
    return this.state;
  }

  apply(el, az) {
    const k = sample(el);
    const u = this.uniforms;
    const dir = sunDirection(el, az);
    u.uSunDir.value.set(dir.x, dir.y, dir.z);
    u.uZenith.value.copy(k.zenith);
    u.uHorizon.value.copy(k.horizon);
    u.uGround.value.copy(k.ground);
    u.uGlow.value.copy(k.glow);
    u.uSunColor.value.copy(k.sun);
    u.uSunDisc.value = el > -1 ? 22 : 0;
    u.uStars.value = k.stars;
    u.uCloudLit.value.copy(k.cloudLit);
    u.uCloudDark.value.copy(k.cloudDark);
    this.world.scene.fog.color.copy(k.horizon).lerp(k.ground, 0.25);
    // the light: the sun while it's up (its shadows never longer than a low
    // evening sun's), the moon once it's well down; between, it fades out and in
    const sun = this.sun;
    let d;
    let intensity;
    if (el > -2.5) {
      const shadowEl = Math.max(el, 7);
      d = sunDirection(shadowEl, az);
      intensity = k.sunI;
      sun.color.copy(k.sun);
    } else {
      d = MOON;
      intensity = 0.32 * smooth(-3, -10, el);
      sun.color.set('#a9bde6');
    }
    sun.intensity = intensity;
    // (where its shadow camera stands is up to the view: world3d-light.js aimSun)
    this.lightDir = new THREE.Vector3(d.x, d.y, d.z);
    sun.position.copy(this.center).addScaledVector(this.lightDir, 120);
    sun.target.position.copy(this.center);
    this.hemi.color.copy(k.hemiSky);
    this.hemi.groundColor.copy(k.hemiGround);
    this.hemi.intensity = k.hemiI;
    this.world.scene.environmentIntensity = k.envI;
    this.exposure = k.exposure;
    this.envGroundMat.color.copy(k.ground).multiplyScalar(1.15);
    this.state = {
      el,
      az,
      daylight: smooth(-4, 12, el),
      // street lamps, windows and the offices' lights: on in the evening, off in the morning
      lightsOn: smooth(3, -3, el),
      windows: smooth(6, -6, el),
      night: smooth(0, -10, el),
      sunDir: dir,
    };
  }

  // The reflections, from the sky as it is now.
  refreshEnvironment(now, el) {
    this.envAt = now;
    this.envEl = el;
    const rt = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 200);
    const old = this.envRT;
    this.envRT = rt;
    this.world.scene.environment = rt.texture;
    old?.dispose();
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.dome.geometry.dispose();
    this.dome.material.dispose();
  }
}
