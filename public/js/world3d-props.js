// The real things of the 3D headquarters (public/models/world): photographed
// surfaces (oak, marble, terrazzo, wool, leather…) and furniture, plants and
// small objects, all CC0 from Poly Haven and ambientCG, made light by
// scripts/world. Loaded once; the pictures come smaller on weaker levels.

import * as THREE from 'three';

const DIR = '/models/world/';
let pack = null;
let loading = null;
const pictures = new Map(); // file -> { tex, promise }
const materials = new Map();
const geometries = new Map();
let largest = 1024; // pixels a side

export function loadWorld({ size = 1024 } = {}) {
  largest = size;
  loading ||= (async () => {
    const get = async (f) => {
      const r = await fetch(DIR + f);
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r;
    };
    const [meta, surfaces] = await Promise.all([get('props.json').then((r) => r.json()), get('surfaces.json').then((r) => r.json())]);
    const buf = await (await get(`props.bin?v=${meta.v}`)).arrayBuffer();
    pack = { meta, surfaces, buf };
    return pack;
  })().catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

// A picture of the pack as a texture (it fills in once it's there).
export function picture(file, srgb) {
  let p = pictures.get(file);
  if (p) return p.tex;
  const tex = new THREE.Texture();
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  p = { tex };
  p.promise = new Promise((done) => {
    const img = new Image();
    img.onload = async () => {
      try {
        await img.decode?.();
      } catch {
        // (shown all the same)
      }
      let shown = img;
      if (img.width > largest) {
        shown = document.createElement('canvas');
        shown.width = largest;
        shown.height = Math.round((img.height * largest) / img.width);
        const g = shown.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, shown.width, shown.height);
      }
      tex.image = shown;
      tex.needsUpdate = true;
      done(true);
    };
    img.onerror = () => done(false);
    img.src = `${DIR}${file}.webp?v=${pack.meta.v}`;
  });
  pictures.set(file, p);
  return tex;
}

// Every picture asked for so far, there.
export const picturesReady = () => Promise.all([...pictures.values()].map((p) => p.promise));

// How many metres one tile of a surface covers.
export const metresOf = (name) => pack.surfaces[name].metres;

// A surface as a material. tint: a colour for the neutral ones (wool, leather,
// plaster…), or a shade over the others; like: the colour it should have on
// average, whatever its photograph's. rough: how matt (1 as photographed).
export function surface(name, { tint = null, like = null, rough = 1, normal = 1, env = 1, side = THREE.FrontSide, key = '' } = {}) {
  const id = `${name}|${tint}|${like}|${rough}|${normal}|${env}|${side}|${key}`;
  if (materials.has(id)) return materials.get(id);
  const s = pack.surfaces[name];
  const color = new THREE.Color(tint || '#ffffff');
  if (like) {
    // (the neutral ones were made grey, half as bright as white)
    const want = new THREE.Color(like);
    const mean = s.tint ? [0.5, 0.5, 0.5] : s.mean;
    color.setRGB(want.r / Math.max(0.01, mean[0]), want.g / Math.max(0.01, mean[1]), want.b / Math.max(0.01, mean[2]), THREE.LinearSRGBColorSpace);
  } else if (s.tint) color.multiplyScalar(2);
  const m = new THREE.MeshStandardMaterial({ color, map: picture(`s-${name}-c`, true), normalMap: picture(`s-${name}-n`, false), roughnessMap: picture(`s-${name}-r`, false), roughness: rough, metalness: 0, envMapIntensity: env, side });
  m.normalScale.set(normal, normal);
  m.userData.metres = s.metres;
  materials.set(id, m);
  return m;
}

function propMaterial(key, o = {}) {
  const id = `prop|${key}|${o.tint || ''}`;
  if (materials.has(id)) return materials.get(id);
  const e = pack.meta.mats[key];
  const m = new THREE.MeshStandardMaterial({ color: o.tint || '#ffffff', roughness: 1, metalness: 0 });
  if (e.c) m.map = picture(`p-${key}-c`, true);
  if (e.n) m.normalMap = picture(`p-${key}-n`, false);
  if (e.r) {
    const r = picture(`p-${key}-r`, false);
    m.roughnessMap = r;
    m.metalnessMap = r;
    m.metalness = 1;
  }
  if (e.mask) {
    m.alphaTest = 0.45;
    m.alphaToCoverage = true;
    m.side = THREE.DoubleSide;
  }
  materials.set(id, m);
  return m;
}

// A piece of furniture: its parts, each a geometry (standing on y = 0, its
// middle over x = z = 0) and a material. far: the simple version.
export function prop(name, { far = false, tint = '', lamp = null } = {}) {
  const list = pack.meta.props[name];
  return list.map((p, k) => {
    const id = `${name}|${k}|${far}`;
    let geo = geometries.get(id);
    if (!geo) {
      const [at, count] = p.lod[far ? 1 : 0];
      const index = new Uint16Array(pack.buf, at, count);
      let n = 0;
      for (const i of index) if (i >= n) n = i + 1;
      const q = new Uint16Array(pack.buf, p.pos, n * 3);
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = p.lo[i % 3] + (q[i] / 65535) * (p.hi[i % 3] - p.lo[i % 3]);
      const nq = new Int8Array(pack.buf, p.nor, n * 3);
      const nor = new Float32Array(n * 3);
      for (let i = 0; i < nor.length; i++) nor[i] = nq[i] / 127;
      const uq = new Uint16Array(pack.buf, p.uv, n * 2);
      const uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        uv[i * 2] = p.ulo[0] + (uq[i * 2] / 65535) * (p.uhi[0] - p.ulo[0]);
        // (glTF counts a picture's rows from the top)
        uv[i * 2 + 1] = 1 - (p.ulo[1] + (uq[i * 2 + 1] / 65535) * (p.uhi[1] - p.ulo[1]));
      }
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(new THREE.BufferAttribute(index.slice(), 1));
      geometries.set(id, geo);
    }
    const e = pack.meta.mats[p.mat];
    return { geo, mat: e.lamp && lamp ? lamp : propMaterial(p.mat, { tint }), lamp: Boolean(e.lamp) };
  });
}

// A prop's size: { w, h, d } in metres.
export function propSize(name) {
  const lo = [9, 9, 9];
  const hi = [-9, -9, -9];
  for (const p of pack.meta.props[name]) for (let a = 0; a < 3; a++) {
    lo[a] = Math.min(lo[a], p.lo[a]);
    hi[a] = Math.max(hi[a], p.hi[a]);
  }
  return { w: hi[0] - lo[0], h: hi[1] - lo[1], d: hi[2] - lo[2] };
}
export const propNames = () => Object.keys(pack.meta.props);

// Let go of what one view held (the numbers and pictures stay for the next one).
export function forgetWorld() {
  for (const m of materials.values()) m.dispose();
  for (const g of geometries.values()) g.dispose();
  materials.clear();
  geometries.clear();
  for (const p of pictures.values()) p.tex.dispose();
}
