// How the people of the 3D headquarters move: a walk made from the joint
// angles of real human gait, sitting, typing with ten fingers, drinking a
// coffee, reading, pointing at a screen, talking with their hands, sleeping.
//
// Everything is worked out here, frame by frame, on the skeleton of
// world3d-people.js (whose joints all stand upright at rest, arms down): a
// pose sets the body, then hands and feet are placed where they belong (on
// the keyboard, the floor, a mug) and the elbows and knees follow. Changes
// flow from one pose to the next.
//
// A person looks along +z; its left side is +x.

import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const rad = Math.PI / 180;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const FINGERS = ['index', 'middle', 'ring', 'pinky'];

// ---------- the walk ----------
// Hip, knee and ankle over one stride (0: the heel lands), in degrees:
// the averages measured on people walking at an easy pace.
const HIP = [[0, 27], [0.1, 24], [0.2, 16], [0.3, 7], [0.4, -2], [0.5, -10], [0.56, -11], [0.62, -6], [0.7, 8], [0.8, 23], [0.88, 29], [0.95, 29], [1, 27]];
const KNEE = [[0, 4], [0.07, 12], [0.14, 17], [0.25, 13], [0.38, 6], [0.48, 9], [0.56, 24], [0.62, 40], [0.7, 58], [0.74, 60], [0.82, 46], [0.9, 18], [0.96, 4], [1, 4]];
const ANKLE = [[0, 1], [0.06, -6], [0.14, -1], [0.3, 6], [0.44, 10], [0.52, 4], [0.6, -14], [0.66, -16], [0.75, -4], [0.85, 3], [0.94, 3], [1, 1]];
const TOES = [[0, 0], [0.4, 0], [0.5, 12], [0.58, 28], [0.64, 12], [0.72, 0], [1, 0]];
function curve(keys, x) {
  const p = x - Math.floor(x);
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
  const [x0, a] = keys[i];
  const [x1, b] = keys[i + 1];
  const t = (p - x0) / (x1 - x0);
  // (smooth through the measured points)
  const before = keys[i - 1] || [keys[keys.length - 2][0] - 1, keys[keys.length - 2][1]];
  const after = keys[i + 2] || [keys[1][0] + 1, keys[1][1]];
  const m0 = ((b - before[1]) / (x1 - before[0])) * (x1 - x0);
  const m1 = ((after[1] - a) / (after[0] - x0)) * (x1 - x0);
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * b + (t3 - t2) * m1;
}

// ---------- the skeleton in hand ----------

const X = V(1, 0, 0);
const Y = V(0, 1, 0);
const _a = V();
const _b = V();
const _c = V();
const _d = V();
const _e = V();
const _m = new THREE.Matrix4();
const _q = Q();
const _r = Q();
const _s = Q();
const _eul = new THREE.Euler(0, 0, 0, 'YXZ');

// A rotation that brings one pair of directions (a limb, and the way it bends) onto another.
function turn(out, from, fromSide, to, toSide) {
  const basis = (u, w) => {
    _a.copy(u).normalize();
    _b.copy(w).addScaledVector(_a, -w.dot(_a)).normalize();
    _c.crossVectors(_a, _b);
    return _m.makeBasis(_a, _b, _c);
  };
  _r.setFromRotationMatrix(basis(from, fromSide)).invert();
  return out.setFromRotationMatrix(basis(to, toSide)).multiply(_r);
}

export class Motion {
  constructor(person) {
    this.person = person;
    const bones = person.skeleton.bones;
    this.at = Object.fromEntries(bones.map((b, i) => [b.name, i]));
    this.bones = bones;
    this.parent = bones.map((b) => bones.indexOf(b.parent));
    this.offset = bones.map((b) => b.position.clone());
    this.local = bones.map(() => Q()); // the pose wanted now
    this.now = bones.map(() => Q()); // the pose shown
    this.P = bones.map(() => V());
    this.R = bones.map(() => Q());
    this.hips = this.offset[0].clone();
    this.root = V(); // where the hips are wanted, away from their place at rest
    this.rootNow = V();
    this.phase = Math.random();
    this.speed = 0;
    this.seed = Math.random() * 100;
    this.blinkAt = 1 + Math.random() * 3;
    this.gaze = V();
    this.gazeAt = 0;
    this.look = { yaw: 0, pitch: 0 };
    this.face = { blink: 0, jaw: 0, smile: 0, round: 0, brow: 0 };
    this.state = '';
    this.since = 0;
    // sizes of this body
    const len = (n) => this.offset[this.at[n]].length();
    this.thigh = len('calf_l');
    this.calf = len('foot_l');
    this.foot = -(person.joints[this.at.foot_l][1] + person.ground) * -1; // the ankle's height over the floor
    this.ball = person.joints[this.at.ball_l][1] + person.ground;
    this.hipHeight = person.joints[this.at.thigh_l][1] + person.ground;
  }

  // ---- setting joints ----
  set(name, x = 0, y = 0, z = 0) {
    this.local[this.at[name]].setFromEuler(_eul.set(x, y, z, 'YXZ'));
  }

  // where every joint is, in the person's own space, from the pose so far
  forward(from = 0) {
    const { local, parent, offset, P, R } = this;
    for (let i = from; i < local.length; i++) {
      const p = parent[i];
      if (p < 0) {
        P[i].copy(this.hips).add(this.root);
        R[i].copy(local[i]);
      } else {
        P[i].copy(offset[i]).applyQuaternion(R[p]).add(P[p]);
        R[i].copy(R[p]).multiply(local[i]);
      }
    }
  }

  // Places the end of a limb: the two bones before it bend toward `pole`.
  limb(up, low, end, target, pole, hinge) {
    const { at, offset, P, R, parent, local } = this;
    const iu = at[up];
    const il = at[low];
    const ie = at[end];
    const ru = offset[il];
    const rl = offset[ie];
    const l1 = ru.length();
    const l2 = rl.length();
    const d = _d.copy(target).sub(P[iu]);
    const dist = clamp(d.length(), Math.abs(l1 - l2) + 0.004, l1 + l2 - 0.0015);
    d.normalize();
    const cos = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const sin = Math.sqrt(1 - cos * cos);
    _e.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    const upDir = V().copy(d).multiplyScalar(cos).addScaledVector(_e, sin);
    const joint = V().copy(P[iu]).addScaledVector(upDir, l1);
    const lowDir = V().copy(P[iu]).addScaledVector(d, dist).sub(joint).normalize();
    const axis = V().crossVectors(upDir, lowDir);
    if (axis.lengthSq() < 1e-6) axis.crossVectors(d, _e).multiplyScalar(-1);
    axis.normalize();
    turn(R[iu], ru, hinge, upDir, axis);
    turn(R[il], rl, hinge, lowDir, axis);
    local[iu].copy(R[parent[iu]]).invert().multiply(R[iu]);
    local[il].copy(R[iu]).invert().multiply(R[il]);
    P[il].copy(joint);
    P[ie].copy(joint).addScaledVector(lowDir, l2);
  }

  // A hand at a place: its fingers' way, and the way its palm faces.
  hand(s, target, fingers, palm, elbow = null) {
    const m = s === 'l' ? 1 : -1;
    const { at, offset, R, local, parent } = this;
    this.limb(`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, target, elbow || V(m * 0.55, -0.35, -0.8), V(-1, 0, 0));
    const ih = at[`hand_${s}`];
    const il = at[`lowerarm_${s}`];
    const rest = offset[at[`middle_01_${s}`]];
    const want = turn(Q(), rest, V(-m, 0, 0), fingers, palm);
    // the turn of the wrist starts along the forearm (or the skin would twist up at the wrist)
    const rel = _q.copy(R[il]).invert().multiply(want);
    const axis = V().copy(offset[ih]).normalize();
    const along = rel.x * axis.x + rel.y * axis.y + rel.z * axis.z;
    let angle = 2 * Math.atan2(along, rel.w);
    if (angle > Math.PI) angle -= Math.PI * 2;
    if (angle < -Math.PI) angle += Math.PI * 2;
    _s.setFromAxisAngle(axis, angle * 0.55);
    R[il].multiply(_s);
    local[il].multiply(_s);
    R[ih].copy(want);
    local[ih].copy(R[parent[ih]]).invert().multiply(want);
  }

  // Fingers curl by an amount (0 straight, 1 a fist); each may add its own.
  curl(s, amount, extra = null, thumb = amount) {
    const m = s === 'l' ? 1 : -1;
    FINGERS.forEach((f, i) => {
      const a = amount + (extra ? extra[i] : 0) + i * 0.02;
      // (they close toward the palm, which faces the body at rest)
      this.set(`${f}_01_${s}`, 0, 0, -m * a * 1.15);
      this.set(`${f}_02_${s}`, 0, 0, -m * a * 1.45);
      this.set(`${f}_03_${s}`, 0, 0, -m * a * 0.95);
    });
    this.set(`thumb_01_${s}`, thumb * 0.25, -m * thumb * 0.3, -m * thumb * 0.25);
    this.set(`thumb_02_${s}`, 0, -m * thumb * 0.4, -m * thumb * 0.2);
    this.set(`thumb_03_${s}`, 0, -m * thumb * 0.5, 0);
  }

  // Both feet on the floor (x, z from the middle, turned out a little).
  feet(lx, lz, rx, rz, floor = 0) {
    for (const [s, x, z, m] of [['l', lx, lz, 1], ['r', rx, rz, -1]]) {
      const hip = this.P[this.at[`thigh_${s}`]];
      this.limb(`thigh_${s}`, `calf_${s}`, `foot_${s}`, V(x, floor + this.foot - this.person.ground, z), V(m * 0.12 + (x - hip.x) * 0.8, 0, 1), X);
      const i = this.at[`foot_${s}`];
      this.R[i].identity();
      this.local[i].copy(this.R[this.parent[i]]).invert();
      this.local[this.at[`ball_${s}`]].identity();
    }
  }

  // ---- the poses ----

  walk(dt, speed) {
    const L = this.thigh + this.calf;
    const k = clamp(speed / 1.5, 0.45, 1.25);
    const stride = L * 1.72 * (0.62 + 0.38 * k);
    this.phase = (this.phase + (speed * dt) / (stride * this.person.scale)) % 1;
    const p = this.phase;
    const w = p * Math.PI * 2;
    const amp = 0.62 + 0.38 * k;
    // the pelvis and the shoulders turn against each other; the hip on the swinging side drops
    this.set('pelvis', 2 * rad, Math.sin(w + 0.4) * 5 * rad * amp, Math.sin(w - 0.5) * 2.4 * rad);
    this.set('spine_01', 1.5 * rad, -Math.sin(w + 0.4) * 3 * rad, -Math.sin(w - 0.5) * 1.4 * rad);
    this.set('spine_02', 1 * rad, -Math.sin(w + 0.4) * 4 * rad * amp, 0);
    this.set('spine_03', 0, -Math.sin(w + 0.4) * 4 * rad * amp, 0);
    this.set('neck_01', -2 * rad, Math.sin(w + 0.4) * 3 * rad, 0);
    this.root.set(Math.sin(w - 0.5) * 0.013, 0, 0);
    let low = -9;
    this.root.y = 0;
    for (const [s, off, m] of [['l', 0, 1], ['r', 0.5, -1]]) {
      const q = p + off;
      const hip = curve(HIP, q) * amp;
      const knee = curve(KNEE, q) * (0.55 + 0.45 * amp);
      const ankle = curve(ANKLE, q) * amp;
      this.set(`thigh_${s}`, -hip * rad, 0, m * 0.5 * rad);
      this.set(`calf_${s}`, knee * rad);
      this.set(`foot_${s}`, -ankle * rad);
      this.set(`ball_${s}`, -curve(TOES, q) * rad * amp);
      // the arm swings with the other leg
      const swing = Math.cos((q + 0.5) * Math.PI * 2);
      this.set(`clavicle_${s}`, 0, m * swing * -2 * rad, 0);
      this.set(`upperarm_${s}`, (4 - swing * 21 * amp) * rad, 0, m * 1.5 * rad);
      this.set(`lowerarm_${s}`, -(17 + (swing + 1) * 11 * amp) * rad, -m * 6 * rad, 0);
      this.set(`hand_${s}`, 0, 0, 0);
      this.curl(s, 0.32, null, 0.25);
    }
    this.forward();
    // the standing foot is on the floor: how low the lowest sole would be
    const g = this.person.ground;
    for (const s of 'lr') {
      const f = this.at[`foot_${s}`];
      const heel = _a.set(0, -this.foot + 0.004, -0.045).applyQuaternion(this.R[f]).add(this.P[f]).y;
      const ball = this.P[this.at[`ball_${s}`]].y - this.ball + 0.004;
      low = Math.max(low, -g - Math.min(heel, ball));
    }
    this.root.y = low;
  }

  stand(t, { weight = 0, lean = 0 } = {}) {
    // weight on one leg, changed now and then
    const s = this.seed;
    const w = Math.sin(t * 0.19 + s) * 0.7 + Math.sin(t * 0.083 + s * 2) * 0.3 + weight;
    const sway = Math.sin(t * 0.7 + s) * 0.004;
    this.root.set(w * 0.028 + sway, -0.006 - Math.abs(w) * 0.006, 0);
    this.set('pelvis', lean * 0.3, 0, -w * 3.4 * rad);
    this.set('spine_01', lean * 0.3, 0, w * 2.4 * rad);
    this.set('spine_02', lean * 0.25 + this.breath * 0.5 * rad, 0, w * 1.2 * rad);
    this.set('spine_03', lean * 0.15 + this.breath * 0.8 * rad, 0, 0);
    this.set('neck_01', -lean * 0.3 + 2 * rad, 0, 0);
    this.forward();
    const x = this.offset[this.at.thigh_l].x + 0.012;
    this.feet(x + 0.012, 0.015 + (w < 0 ? 0.03 : 0), -x - 0.012, 0.015 + (w > 0 ? 0.03 : 0));
  }

  armsDown(t) {
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      const b = Math.sin(t * 0.6 + this.seed + m) * 1.2 * rad;
      this.set(`clavicle_${s}`, 0, 0, 0);
      this.set(`upperarm_${s}`, 3 * rad + b, 0, m * 1 * rad);
      this.set(`lowerarm_${s}`, -13 * rad, -m * 8 * rad, 0);
      this.set(`hand_${s}`, 0, 0, 0);
      this.curl(s, 0.3, null, 0.22);
    }
  }

  // On a seat: the hips over it, the feet on the floor.
  sit(t, { seat = 0.46, lean = 0, forward = 0, cross = false, reach = 0 } = {}) {
    const k = this.person.scale;
    const g = this.person.ground;
    const y = seat / k + 0.085 - g - this.hips.y + (this.hips.y - this.person.joints[this.at.thigh_l][1]);
    this.root.set(0, y, forward / k - this.hips.z);
    this.set('pelvis', -6 * rad + lean * 0.45, 0, 0);
    this.set('spine_01', 4 * rad + lean * 0.25, 0, 0);
    this.set('spine_02', 3 * rad + lean * 0.2 + this.breath * 0.5 * rad, 0, 0);
    this.set('spine_03', 2 * rad + lean * 0.15 + this.breath * 0.8 * rad, 0, 0);
    this.set('neck_01', 3 * rad - lean * 0.5, 0, 0);
    this.forward();
    const z = this.P[this.at.thigh_l].z + this.thigh * 0.96 + reach;
    const x = this.offset[this.at.thigh_l].x + 0.035;
    const wag = Math.sin(t * 0.31 + this.seed);
    this.feet(x + 0.02, z + (wag > 0.6 ? 0.05 : 0), -x - 0.02, z + (wag < -0.6 ? 0.06 : 0));
    if (cross) {
      // one leg over the other
      const h = this.P[this.at.thigh_r];
      this.limb('thigh_r', 'calf_r', 'foot_r', V(0.13, h.y - this.calf * 0.60, h.z + this.thigh * 1.02 + 0.03), V(-0.15, 0.7, 1), X);
      const i = this.at.foot_r;
      this.set('foot_r', 18 * rad + Math.sin(t * 1.1 + this.seed) * 5 * rad, 0, 0);
      this.R[i].copy(this.R[this.parent[i]]).multiply(this.local[i]);
    }
  }

  // Hands resting on the thighs.
  handsOnLap() {
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      const th = this.P[this.at[`thigh_${s}`]];
      const kn = this.P[this.at[`calf_${s}`]];
      const p = V().copy(th).lerp(kn, 0.62);
      p.y += 0.088;
      p.x -= m * 0.012;
      this.hand(s, p, V(-m * 0.28, -0.25, 1), V(0, -1, -0.15), V(m * 0.8, -0.5, -0.5));
      this.curl(s, 0.2, null, 0.1);
    }
  }

  // Typing: the wrists over the keyboard, the fingers at work.
  // keys: where the keyboard's middle is ({ y, z } in metres from the person's place).
  type(t, keys, busy) {
    const k = this.person.scale;
    const g = this.person.ground;
    const s0 = this.seed * 10;
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      // now and then a hand goes to the mouse, or rests
      const mouse = s === 'r' && Math.sin(t * 0.37 + s0) > (busy ? 0.72 : -0.1);
      const jump = Math.sin(t * 5.3 + m + s0) * Math.sin(t * 2.1 + s0) * 0.008;
      const x = mouse ? -0.31 : m * 0.082 + jump;
      const y = keys.y / k - g + (mouse ? 0.03 : 0.052) + (busy && !mouse ? Math.abs(Math.sin(t * 7.7 + m * 2 + s0)) * 0.004 : 0);
      const p = V(x, y, keys.z / k - 0.095 + (mouse ? 0.02 + Math.sin(t * 1.9) * 0.012 : 0));
      this.hand(s, p, V(-m * (mouse ? 0.05 : 0.22), mouse ? -0.12 : -0.16, 1), V(m * 0.12, -1, -0.1), V(m * 0.75, -0.6, -0.55));
      const tap = busy && !mouse ? [0, 1, 2, 3].map((i) => Math.max(0, Math.sin(t * (9.5 + i * 1.7 + (m > 0 ? 0.9 : 0)) + i * 2.3 + s0 * m)) ** 6 * 0.2) : null;
      this.curl(s, mouse ? 0.26 : 0.3, tap, 0.2);
    }
  }

  // A hand holding something small upright at a place (a mug, a phone).
  hold(s, target, { turnIn = 0.5, curl = 0.62, elbow = null } = {}) {
    const m = s === 'l' ? 1 : -1;
    this.hand(s, target, V(-m * turnIn, 0.16, 0.9), V(-m, 0, -turnIn * 0.6), elbow || V(m * 0.55, -0.9, -0.35));
    this.curl(s, curl, null, 0.55);
  }

  // Gestures of someone who talks: open hands that come up and go.
  gesture(t, on = 1) {
    const chest = this.P[this.at.spine_03];
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      const f = t * 1.15 + this.seed * m;
      const up = smooth(-0.2, 0.7, Math.sin(f * 0.71 + m)) * on;
      const p = V(m * (0.2 + Math.sin(f * 1.3) * 0.05), chest.y - 0.13 + up * 0.1 + Math.sin(f * 2.3) * 0.025, chest.z + 0.24 + up * 0.09 + Math.sin(f * 1.7) * 0.04);
      this.hand(s, p, V(-m * 0.35, 0.2 + up * 0.3, 1), V(-m * 0.45, 0.65 * up - 0.3, 0.1), V(m * 0.6, -0.8, -0.5));
      this.curl(s, 0.2 + Math.sin(f * 2.1) * 0.08, null, 0.12);
    }
  }

  crossed() {
    const c = this.P[this.at.spine_03];
    this.hand('r', V(0.105, c.y - 0.045, c.z + 0.155), V(1, 0.32, 0.1), V(-0.1, 0, -1), V(-0.7, -0.6, 0.35));
    this.curl('r', 0.24, null, 0.15);
    this.hand('l', V(-0.115, c.y - 0.085, c.z + 0.19), V(-1, 0.1, -0.12), V(0.1, 0.15, -1), V(0.7, -0.6, 0.35));
    this.curl('l', 0.35, null, 0.2);
  }

  behindBack() {
    const h = this.P[0];
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      this.hand(s, V(m * 0.035, h.y + 0.05 + (m > 0 ? 0.02 : 0), h.z - 0.17), V(-m, -0.45, -0.1), V(0, 0, m > 0 ? -1 : 1), V(m * 1, 0.1, -0.5));
      this.curl(s, 0.35, null, 0.3);
    }
  }

  onHips() {
    const h = this.P[0];
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      this.hand(s, V(m * 0.185, h.y + 0.11, h.z + 0.005), V(-m * 0.55, -0.35, 0.9), V(-m, 0, -0.2), V(m * 1, 0.05, -0.45));
      this.curl(s, 0.35, null, 0.1);
    }
  }

  lie(t) {
    // on its back, the head on the pillow (toward -z); the place it lies at is its hips'
    this.root.set(0, 0.105 - this.person.ground - this.hips.y, -this.hips.z);
    this.set('pelvis', -90 * rad, 0, 0);
    for (const b of ['spine_01', 'spine_02', 'spine_03']) this.set(b, 1.5 * rad + (b === 'spine_03' ? this.breath * 1.1 * rad : 0));
    this.set('neck_01', 9 * rad);
    this.set('head', 7 * rad, Math.sin(this.seed) * 0.35, 0);
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      this.set(`thigh_${s}`, (m > 0 ? -5 : -1) * rad, 0, m * 3 * rad);
      this.set(`calf_${s}`, (m > 0 ? 11 : 4) * rad);
      this.set(`foot_${s}`, 26 * rad, m * 12 * rad, 0);
      this.set(`ball_${s}`);
      this.set(`clavicle_${s}`);
      this.set(`upperarm_${s}`, -6 * rad, 0, m * 13 * rad);
      this.set(`lowerarm_${s}`, -16 * rad, 0, 0);
      this.set(`hand_${s}`);
      this.curl(s, 0.35, null, 0.25);
    }
    this.forward();
    // one hand on the belly
    const c = this.P[this.at.spine_02];
    this.hand('r', V(-0.03, c.y + 0.155 + this.breath * 0.003, c.z + 0.1), V(1, -0.1, -0.25), V(0, -1, 0), V(-0.9, 0.35, 0.1));
    this.curl('r', 0.22, null, 0.1);
  }

  // ---- each frame ----

  // state: { pose: 'walk'|'sit'|'sleep'|'stand', act, speed, seat, keys, talking, smile, brow, look: a point in the person's space or null }
  update(dt, t, state) {
    this.breath = Math.sin(t * (state.pose === 'sleep' ? 1.3 : 1.75) + this.seed);
    const key = `${state.pose}|${state.act}`;
    if (key !== this.state) {
      this.state = key;
      this.since = t;
    }
    const { act } = state;
    this.root.set(0, 0, 0);
    this.set('head');
    let headFree = true;
    if (state.pose === 'walk') {
      this.walk(dt, state.speed || 1.4);
      if (act === 'carry') this.hold('r', V(-0.16, this.P[this.at.spine_02].y + 0.02, 0.27));
    } else if (state.pose === 'sleep') {
      this.lie(t);
      headFree = false;
    } else if (state.pose === 'sit') {
      const o = { seat: state.seat, reach: state.reach || 0 };
      if (act === 'type' || act === 'browse') {
        const busy = act === 'type';
        this.sit(t, { ...o, lean: (busy ? 7 : 1) * rad, forward: state.forward ?? 0.05 });
        this.type(t, state.keys || { y: 0.745, z: 0.44 }, busy);
      } else if (act === 'table') {
        this.sit(t, { ...o, lean: 5 * rad, forward: state.forward ?? 0.02 });
        const k = this.person.scale;
        const y = (state.top ?? 0.77) / k - this.person.ground + 0.03;
        if (state.talking) this.gesture(t);
        else {
          for (const [s, m] of [['l', 1], ['r', -1]]) {
            this.hand(s, V(m * 0.05, y + (m > 0 ? 0 : 0.012), (state.edge ?? 0.36) / k + 0.05), V(-m * 0.95, 0, 0.45), V(0, -1, 0), V(m * 0.9, -0.45, -0.3));
            this.curl(s, 0.25, null, 0.15);
          }
        }
      } else if (act === 'mug') {
        this.sit(t, { ...o, lean: 1 * rad, forward: 0.02, cross: state.cross });
        this.sip(t, state, true);
      } else if (act === 'read') {
        this.sit(t, { ...o, lean: 9 * rad, forward: 0.02 });
        this.reading(t, state);
      } else if (act === 'tablet') {
        this.sit(t, { ...o, lean: -3 * rad, forward: -0.03, cross: true });
        this.tablet(t);
      } else {
        this.sit(t, { ...o, lean: -5 * rad, forward: -0.05, cross: state.cross });
        if (state.talking) this.gesture(t, 0.8);
        else this.handsOnLap();
      }
    } else {
      const lean = act === 'work' ? 9 * rad : act === 'machine' ? 5 * rad : 0;
      this.stand(t, { lean });
      if (state.talking) this.gesture(t);
      else if (act === 'mug') this.sip(t, state, false);
      else if (act === 'crossed') this.crossed();
      else if (act === 'behind') this.behindBack();
      else if (act === 'hips') this.onHips();
      else if (act === 'tablet' || act === 'phone') this.tablet(t, act === 'phone');
      else if (act === 'point') this.point(t);
      else if (act === 'shelf') this.shelf(t);
      else if (act === 'work' || act === 'machine') this.work(t, state);
      else if (act === 'warm') this.warm(t);
      else if (act === 'wave') this.wave(t);
      else this.armsDown(t);
    }
    if (state.jump) this.root.y += Math.abs(Math.sin(t * 6.4)) * 0.12;
    if (headFree) this.lookAround(dt, t, state);
    this.show(dt, state);
    this.expressions(dt, t, state);
  }

  // Lifts a mug to the mouth now and then (state.mug tells the drawing where it is).
  sip(t, state, seated) {
    const f = (t * 0.085 + this.seed) % 1;
    const up = smooth(0.62, 0.7, f) * (1 - smooth(0.82, 0.9, f));
    const c = this.P[this.at.spine_03];
    const low = seated ? V(-0.12, (state.top ?? 0.77) / this.person.scale - this.person.ground + 0.055, (state.edge ?? 0.34) / this.person.scale + 0.09) : V(-0.13, c.y - 0.13, c.z + 0.27);
    const head = this.P[this.at.head];
    const high = V(-0.045, head.y - 0.012, head.z + 0.17);
    const p = low.lerp(high, up);
    p.z += Math.sin(up * Math.PI) * 0.06;
    this.hold('r', p, { turnIn: 0.55 });
    this.sipping = up;
    if (seated) {
      const y = (state.top ?? 0.77) / this.person.scale - this.person.ground + 0.03;
      this.hand('l', V(0.12, y, (state.edge ?? 0.34) / this.person.scale + 0.06), V(-0.8, 0, 0.6), V(0, -1, 0), V(0.9, -0.45, -0.3));
      this.curl('l', 0.22, null, 0.1);
    } else {
      this.set('clavicle_l');
      this.set('upperarm_l', 3 * rad, 0, 2 * rad);
      this.set('lowerarm_l', -16 * rad, -8 * rad, 0);
      this.set('hand_l');
      this.curl('l', 0.3, null, 0.2);
    }
  }

  reading(t, state) {
    const k = this.person.scale;
    const y = (state.top ?? 0.77) / k - this.person.ground + 0.035;
    const z = (state.edge ?? 0.3) / k;
    const turning = smooth(0.92, 0.95, (t * 0.07 + this.seed) % 1);
    this.hand('l', V(0.13, y, z + 0.1), V(-0.55, 0.05, 1), V(-0.1, -1, 0), V(0.8, -0.6, -0.4));
    this.curl('l', 0.2, null, 0.1);
    this.hand('r', V(-0.13 + turning * 0.2, y + turning * 0.07, z + 0.12), V(0.55, 0.05, 1), V(0.1, -1, 0), V(-0.8, -0.6, -0.4));
    this.curl('r', 0.2, null, 0.1);
  }

  tablet(t, phone = false) {
    const c = this.P[this.at.spine_03];
    const y = c.y - (phone ? 0.04 : 0.11);
    const z = c.z + (phone ? 0.25 : 0.29);
    this.hand('l', V(phone ? 0.05 : 0.115, y, z), V(-0.25, 0.75, 0.8), V(-0.35, 0.75, -0.55), V(0.55, -0.9, -0.3));
    this.curl('l', phone ? 0.45 : 0.3, null, 0.35);
    const tap = Math.max(0, Math.sin(t * 2.3 + this.seed)) ** 8;
    this.hand('r', V(-0.055 + Math.sin(t * 0.9 + this.seed) * 0.03, y + 0.075 - tap * 0.015, z + 0.015), V(0.55, 0.15, 0.7), V(0.35, -0.75, 0.4), V(-0.6, -0.85, -0.3));
    this.curl('r', 0.5, [-0.42, 0, 0, 0], 0.35);
  }

  point(t) {
    const c = this.P[this.at.spine_03];
    const f = t * 0.5 + this.seed;
    const out = smooth(-0.4, 0.4, Math.sin(f));
    this.hand('r', V(-0.24 - out * 0.12, c.y + 0.02 + out * 0.13 + Math.sin(t * 1.3) * 0.03, c.z + 0.26 + out * 0.16), V(-0.15, 0.25, 1), V(0.8, -0.5, 0.1), V(-0.5, -0.9, -0.3));
    this.curl('r', 0.62, [-0.58, 0, 0, 0], 0.4);
    this.set('clavicle_l');
    this.set('upperarm_l', 3 * rad, 0, 2 * rad);
    this.set('lowerarm_l', -30 * rad, -10 * rad, 0);
    this.set('hand_l');
    this.curl('l', 0.28, null, 0.2);
  }

  shelf(t) {
    const c = this.P[this.at.spine_03];
    const f = t * 0.23 + this.seed;
    this.hand('r', V(-0.12 + Math.sin(f) * 0.13, c.y + 0.12 + Math.sin(f * 1.7) * 0.09, c.z + 0.4), V(0.1, 0.45, 1), V(0.35, -0.6, 0.5), V(-0.5, -0.9, -0.2));
    this.curl('r', 0.32, [-0.2, -0.05, 0, 0], 0.2);
    this.set('clavicle_l');
    this.set('upperarm_l', 2 * rad, 0, 2 * rad);
    this.set('lowerarm_l', -14 * rad, -8 * rad, 0);
    this.set('hand_l');
    this.curl('l', 0.3, null, 0.2);
  }

  work(t, state) {
    // both hands busy with something on a bench or a machine
    const k = this.person.scale;
    const y = (state.top ?? 0.95) / k - this.person.ground + 0.06;
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      const f = t * 1.6 + this.seed * m + m;
      this.hand(s, V(m * (0.12 + Math.sin(f * 0.7) * 0.03), y + Math.sin(f) * 0.018 + 0.01, 0.36 + Math.cos(f * 0.8) * 0.03), V(-m * 0.35, -0.2, 1), V(-m * 0.35, -0.9, 0), V(m * 0.75, -0.65, -0.45));
      this.curl(s, 0.42 + Math.sin(f * 1.4) * 0.1, null, 0.35);
    }
  }

  warm(t) {
    const c = this.P[this.at.spine_03];
    for (const [s, m] of [['l', 1], ['r', -1]]) {
      this.hand(s, V(m * 0.12, c.y - 0.15 + Math.sin(t * 0.8 + m) * 0.01, c.z + 0.36), V(-m * 0.1, 0.45, 1), V(0, -0.45, 1), V(m * 0.6, -0.85, -0.3));
      this.curl(s, 0.14, null, 0.05);
    }
  }

  wave(t) {
    const c = this.P[this.at.head];
    this.armsDown(t);
    this.hand('r', V(-0.27 + Math.sin(t * 8) * 0.045, c.y + 0.06, c.z + 0.16), V(Math.sin(t * 8) * 0.28, 1, 0.1), V(0.1, 0, 1), V(-0.7, -0.9, -0.1));
    this.curl('r', 0.08, null, 0.02);
  }

  // The head follows what it looks at, the eyes a little ahead of it.
  lookAround(dt, t, state) {
    let yaw = 0;
    let pitch = 0;
    const head = this.P[this.at.head];
    if (state.look) {
      _a.copy(state.look).divideScalar(this.person.scale);
      _a.y -= this.person.ground;
      _a.sub(head);
      _a.y -= 0.04;
      yaw = Math.atan2(_a.x, _a.z);
      pitch = -Math.atan2(_a.y, Math.hypot(_a.x, _a.z));
    } else {
      yaw = (Math.sin(t * 0.27 + this.seed) + Math.sin(t * 0.61 + this.seed * 3)) * 0.2;
      pitch = Math.sin(t * 0.33 + this.seed * 2) * 0.05;
    }
    const wantYaw = clamp(yaw, -1.15, 1.15);
    const wantPitch = clamp(pitch, -0.6, 0.75);
    const k = 1 - Math.exp(-dt * 5);
    this.look.yaw += (wantYaw - this.look.yaw) * k;
    this.look.pitch += (wantPitch - this.look.pitch) * k;
    // what the body already leans, the neck takes back
    const base = this.R[this.at.spine_03];
    _eul.setFromQuaternion(base, 'YXZ');
    const leanX = _eul.x;
    const leanY = _eul.y;
    this.set('neck_01', (this.look.pitch - leanX) * 0.4, (this.look.yaw - leanY) * 0.35, 0);
    this.set('head', (this.look.pitch - leanX) * 0.6, (this.look.yaw - leanY) * 0.55, Math.sin(t * 0.21 + this.seed) * 0.035);
    // the eyes: small jumps from one thing to the next
    if (t > this.gazeAt) {
      this.gazeAt = t + 0.5 + Math.random() * 2.2;
      this.gaze.set((Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.09, 0);
    }
    const ey = clamp((wantYaw - this.look.yaw) * 0.9 + this.gaze.x + (this.look.yaw - leanY) * 0.1, -0.45, 0.45);
    const ex = clamp((wantPitch - this.look.pitch) * 0.9 + this.gaze.y, -0.3, 0.3);
    this.set('eye_l', ex, ey, 0);
    this.set('eye_r', ex, ey, 0);
  }

  // From the pose shown to the one wanted: quickly, never at once.
  show(dt, state) {
    const settle = state.pose === 'walk' ? 16 : this.since && this.clock - this.since < 0.9 ? 6 : 11;
    const k = this.started ? 1 - Math.exp(-dt * settle) : 1;
    this.started = true;
    for (let i = 0; i < this.now.length; i++) {
      this.now[i].slerp(this.local[i], this.bones[i].name.startsWith('eye') ? Math.min(1, k * 3) : k);
      this.bones[i].quaternion.copy(this.now[i]);
    }
    // (over a step the hips follow at once, or the feet would leave the floor)
    this.rootNow.lerp(this.root, state.pose === 'walk' ? Math.min(1, k * 1.6) : k);
    this.bones[0].position.copy(this.hips).add(this.rootNow);
  }

  expressions(dt, t, state) {
    this.clock = t;
    const f = this.face;
    // blinking
    if (state.pose === 'sleep') f.blink += (1 - f.blink) * Math.min(1, dt * 6);
    else {
      const since = t - this.blinkAt;
      if (since > 0.2) {
        this.blinkAt = t + 1.6 + Math.random() * 3.8;
        f.blink = 0;
      } else f.blink = since > 0 ? Math.sin((since / 0.2) * Math.PI) : Math.max(0, f.blink - dt * 10);
    }
    const talk = state.talking ? 1 : 0;
    const syllable = Math.max(0, Math.sin(t * 13.7 + this.seed) * 0.6 + Math.sin(t * 8.3) * 0.5);
    const to = (k, v, rate = 12) => {
      f[k] += (v - f[k]) * (1 - Math.exp(-dt * rate));
    };
    to('jaw', talk * (0.06 + syllable * 0.26) + (state.pose === 'sleep' ? 0.05 : 0), 20);
    to('round', talk * Math.max(0, Math.sin(t * 5.1 + this.seed * 2)) * 0.4, 14);
    to('smile', state.smile ?? 0.12, 5);
    to('brow', state.brow ?? Math.max(0, Math.sin(t * 0.5 + this.seed)) ** 10 * 0.5, 6);
    this.person.express(f);
  }

  // Where a joint is now, in the world (for a mug or a tablet in its hand).
  world(name, out = V(), quat = null) {
    const b = this.bones[this.at[name]];
    b.updateWorldMatrix(true, false);
    out.setFromMatrixPosition(b.matrixWorld);
    if (quat) quat.setFromRotationMatrix(_m.extractRotation(b.matrixWorld));
    return out;
  }
}
export { Y };
