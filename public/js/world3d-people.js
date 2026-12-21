// The agents as people in the 3D headquarters: smooth figures (a turned
// torso, soft limbs, a face, ten haircuts, glasses on some) in their own
// colours. Each person is one skinned mesh with a small skeleton: one draw
// for the whole person (and one for its shadow), however many parts it has.
// The skeleton's joints have the names the poses use (body, chest, head,
// arms: shoulder and elbow, legs: hip and knee).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBox } from './world3d-kit.js';

import { appearance } from './characters.js';

// The joints, in order (their index is the skin's bone index).
const BONES = ['body', 'chest', 'head', 'shoulderL', 'elbowL', 'shoulderR', 'elbowR', 'hipL', 'kneeL', 'hipR', 'kneeR'];
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));

// A part: a geometry placed in the standing pose, its colour and its joint.
function part(geo, color, bone, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  const g = geo.clone();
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
  return g;
}

// The torso, turned on a lathe: waist, chest, the slope of the shoulders, the neck's base.
function torsoGeometry() {
  const profile = [[0, 0.975], [0.132, 0.985], [0.142, 1.08], [0.156, 1.2], [0.17, 1.32], [0.172, 1.4], [0.155, 1.455], [0.115, 1.505], [0.07, 1.54], [0.052, 1.555], [0, 1.56]];
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24);
}

const sphere = (r, w = 20, h = 14, ...rest) => new THREE.SphereGeometry(r, w, h, ...rest);
const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 5, 12);

// Rings use independent width, depth and forward offset. This lets the
// forehead, cheekbones and chin share a continuous surface.
function contour(rows, segments = 24) {
  const geo = new THREE.LatheGeometry(rows.map(([, y]) => new THREE.Vector2(1, y)), segments);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const [w, y, d, z = 0] = rows[i % rows.length];
    pos.setXYZ(i, pos.getX(i) * w, y, z + pos.getZ(i) * d);
  }
  geo.computeVertexNormals();
  return geo;
}

function faceParts({ skin, hair, eyes, frames, beard, jaw, cut }) {
  const parts = [];
  const add = (g, c, at) => parts.push(part(g, c, 'head', at));
  const oval = (c, x, y, z, sx, sy, sz, rz = 0, ry = 0) =>
    add(sphere(1, 14, 9), c, { x, y, z, sx, sy, sz, rz, ry });
  const shade = (c, f) => new THREE.Color(c).multiplyScalar(f);
  const line = (c, r, points) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 10, r, 5), c);
  const chin = .038 + jaw * .0002;
  const dark = '#241e21';
  const mouth = new THREE.Color(skin).lerp(new THREE.Color('#952f40'), .59).multiplyScalar(.73);
  add(contour([
    [0,1.601,0,.048], [chin*.6,1.607,.038,.045], [chin,1.619,.068,.024],
    [.073,1.656,.093,.007], [.086,1.695,.104,0], [.088,1.717,.101,-.002],
    [.089,1.74,.106,-.003], [.087,1.775,.104,-.006], [.073,1.806,.087,-.009],
    [.047,1.827,.056,-.009], [0,1.837,0,-.009],
  ], 36), skin);
  // Nose bridge, alae, cupid's bow and lower lip
  add(contour([[0,1.667,0,.103],[.012,1.674,.014,.106],[.011,1.685,.018,.105],[.008,1.714,.01,.099],[.014,1.74,.004,.099]], 12), skin);
  oval(mouth, 0, 1.642,.099,.021,.005,.004);
  for (const s of [-1,1]) {
    oval(skin, s*.086,1.695,0,.013,.024,.016);
    oval(shade(skin,.7), s*.094,1.696,.008,.005,.014,.007);
    oval(skin, s*.011,1.677,.107,.008,.006,.008);
    oval(shade(skin,.32), s*.009,1.674,.114,.004,.002,.003);
    oval(mouth, s*.011,1.648,.099,.014,.004,.004,-s*.13);
    oval('#eee9df', s*.033,1.711,.092,.017,.007,.006,s*.08,s*.4);
    oval(eyes, s*.032,1.711,.098,.006,.006,.002);
    oval('#1d1716', s*.032,1.711,.099,.003,.003,.002);
    oval('#ffffff', s*.032-.002,1.713,.101,.0014,.0014,.001);
    line(shade(hair,.58),.0017,[[s*.016,1.709,.098],[s*.031,1.718,.099],[s*.052,1.713,.083]]);
    line(shade(hair,.75),.0035,[[s*.015,1.732,.102],[s*.039,1.738,.094],[s*.058,1.732,.077]]);
    if (frames !== 'none') {
      if (frames === 'round') add(new THREE.TorusGeometry(.025,.0022,6,32),dark,{x:s*.037,y:1.711,z:.114,sy:.92});
      else {
        const path = [[.01,1.726],[.057,1.726],[.063,1.722],[.06,1.697],[.055,1.694],[.016,1.694],[.01,1.699],[.01,1.726]];
        line(dark,.0025,path.map(([x,y])=>[x*s,y,.114]));
      }
      line(dark,.002,[[s*.061,1.719,.114],[s*.09,1.724,.063],[s*.092,1.716,-.005]]);
    }
  }
  if (frames !== 'none') line(dark,.002, [[-.013,1.717,.114],[0,1.721,.114],[.013,1.717,.114]]);
  if (beard !== 'clean') {
    const full = beard === 'full';
    const c = new THREE.Color(hair).lerp(new THREE.Color(skin),full ? .05 : .48);
    add(contour([[0,full?1.57:1.594,0,.045],[chin*.85,1.598,.047,.046],[chin+.003,1.617,.072,.024],[.072,1.631,.078,.018],[.069,1.635,.075,.015]]),c);
    for (const s of [-1,1]) {
      oval(c,s*.069,1.65,.029,.015,.045,.045,-s*.34);
      oval(c,s*.014,1.657,.1,.017,full?.006:.003,.004,-s*.27);
    }
  }
  if (cut === 'bald') return parts;
  // A swept hairline that stays above the eyes, with a lower nape.
  const buzz = cut === 'buzz', volume = cut === 'afro' ? 1.38 : buzz ? 1 : 1.09;
  const cap = new THREE.SphereGeometry(1,32,14,0,Math.PI*2,0,Math.PI/2);
  const pos = cap.attributes.position;
  for (let i=0;i<pos.count;i++) {
    const a=cap.attributes.uv.getX(i)*Math.PI*2;
    const theta=(1-cap.attributes.uv.getY(i))*(1.73-.59*Math.sin(a)+.045*Math.sin(5*a));
    pos.setXYZ(i,-Math.cos(a)*Math.sin(theta),Math.cos(theta),Math.sin(a)*Math.sin(theta));
  }
  cap.computeVertexNormals();
  add(cap,hair,{ y:1.719,z:-.009,sx:.093*volume,sy:.122*volume,sz:.115*volume });
  if (cut === 'bun') oval(hair,0,1.813,-.105,.065,.06,.062);
  if (cut === 'ponytail') oval(hair,0,1.635,-.134,.043,.144,.043);
  if (['bob','waves','long'].includes(cut)) {
    const len = cut === 'bob' ? .105 : cut === 'waves' ? .152 : .197;
    for (let k=0;k<=18;k++) {
      const a=k*Math.PI/14-.45;
      oval(shade(hair, .88+.14*(k%3)),Math.cos(a)*.087,1.743-len*.79,-Math.sin(a)*.097,.026,len+.008*Math.cos(k),.035,.04*Math.sin(k));
    }
  }
  if (['bob','waves','long','side','short'].includes(cut)) {
    // Layer locks along the hairline, curving from the part around the temple.
    const short = cut === 'short';
    for (const s of [-1,1]) {
      for (let k=0;k<11;k++) {
        const h = k*.003;
        const curve = [
          [-.026,1.816+h*.5,.065-h],
          [s*.042,1.805+h,.082-h],
          [s*.081,1.77+h,.054-h],
          [s*.093,1.73+h,.017-h],
          [s*.085,(short?1.708:1.647)+h,-.025-h],
        ];
        line(shade(hair,.87+.08*(k%4)),.012,curve);
      }
    }
  }
  if (cut === 'curly' || cut === 'afro') {
    const r = cut === 'afro' ? .108 : .088;
    for (let k=0;k<18;k++) {
      const a=2*Math.PI*k/18;
      oval(shade(hair,.83+.14*(k%4)),Math.sin(a)*r,1.794+.019*Math.cos(a)+(k%2)*.008,-.009+Math.cos(a)*r,.038,.047,.038,0,a);
    }
  }
  return parts;
}

export function makePerson(index, data, look = appearance(index, data)) {
  const { skin, shirt, pants, shoes, outfit, build, height } = look;
  const trim = new THREE.Color(shirt).multiplyScalar(.74);
  const tee = outfit === 'tee';
  const parts = [
    part(sphere(.158),pants,'body',{y:.935,sx:1.08,sy:.72,sz:.78}),
    part(torsoGeometry(),shirt,'chest',{sx:1.12,sz:.72}),
    part(new THREE.CylinderGeometry(.045,.059,.127,20),skin,'chest',{y:1.575}),
    part(new THREE.CylinderGeometry(.066,.082,outfit==='knit'?.062:.026,24),trim,'chest',{y:outfit==='knit'?1.553:1.538}),
    part(new THREE.CylinderGeometry(.154,.158,.037,28),trim,'chest',{y:1.004,sz:.74}),
    ...faceParts(look),
  ];
  if (outfit === 'jacket' || outfit === 'shirt') {
    const inner = outfit === 'jacket' ? '#efefeb' : trim;
    parts.push(part(contour([[.007,1.23,.006,.114],[.05,1.4,.009,.121],[.065,1.49,.008,.091],[.057,1.535,.008,.056]]),inner,'chest'));
    for (const s of [-1,1]) parts.push(part(roundedBox(.044,.178,.018,.006),trim,'chest',{x:s*.055,y:1.443,z:.111,rz:-s*.39,rx:-.29}));
    for (let i=0;i<4;i++) parts.push(part(sphere(.006,8,6),'#d0b793','chest',{y:1.09+i*.06,z:.111+i*.005}));
  }
  for (const [s, sh, el] of [[-1,'shoulderL','elbowL'],[1,'shoulderR','elbowR']]) {
    const x=s*.203;
    parts.push(part(contour([[.05,1.184,.054],[.063,1.254,.064],[.066,1.38,.074],[.069,1.432,.078],[.058,1.468,.066],[.036,1.49,.044],[0,1.495,0]],16),shirt,sh,{x:x*.95}));
    parts.push(part(sphere(1,18,12),shirt,'chest',{x:s*.139,y:1.453,sx:.105,sy:.057,sz:.077,rz:-s*.39}));
    parts.push(part(contour([[.042,.939,.037],[.055,1.117,.05],[.054,1.199,.05],[.042,1.23,.042]],14),tee?skin:shirt,el,{x}));
    if (!tee) parts.push(part(new THREE.CylinderGeometry(.045,.043,.04,14),trim,el,{x,y:.954}));
    parts.push(part(sphere(.045,12,9),skin,el,{x,y:.905,sx:.54,sy:1.22,sz:.89}));
    for (let k=0;k<4;k++) parts.push(part(capsule(.009,.058-.005*Math.abs(k-1)),skin,el,{x:x-s*.007,y:.85,z:(k-1.5)*.017,rz:-s*.16}));
    parts.push(part(capsule(.012,.036),skin,el,{x:x-s*.013,y:.899,z:.039,rx:-.46}));
  }
  for (const [s,hp,kn] of [[-1,'hipL','kneeL'],[1,'hipR','kneeR']]) {
    const x=s*.086;
    parts.push(part(contour([[.063,.45,.067],[.067,.54,.07],[.088,.835,.096],[.085,.94,.085]],16),pants,hp,{x}));
    parts.push(part(contour([[.054,.077,.055],[.062,.31,.069,-.01],[.063,.49,.068],[.049,.525,.05]],16),pants,kn,{x}));
    parts.push(part(roundedBox(.113,.087,.257,.038),shoes,kn,{x,y:.055,z:.05}));
    parts.push(part(roundedBox(.116,.024,.269,.011),'#bdbab1',kn,{x,y:.016,z:.05}));
  }
  const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, metalness: 0 });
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
    const shoulder = bone(s * 0.203, 0.46, 0);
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
  mesh.scale.set(.84 + build * .0032, .92 + height * .0016, .9 + build * .002);
  root.add(mesh);
  return { root, mesh, body, chest, head, arms, legs, material: mat };
}
