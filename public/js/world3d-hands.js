// What people have in their hands in the 3D headquarters: a mug at the bar, a
// tablet at the racks, a phone on the way. Mixed into World3D: `this` is the
// view. world3d-motion.js puts the hands where such a thing would be; this puts
// the thing into them, frame by frame.

import * as THREE from 'three';
import { lathe, makeCanvas, roundedBox, toTexture } from './world3d-kit.js';

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const CUPS = ['#e9e5dd', '#4c5558', '#a9583d', '#2f4a55', '#c9b48a'];
const _p = new THREE.Vector3();
const _o = new THREE.Vector3();
const _e = new THREE.Euler();

export const Hands = {
  handGeometry() {
    if (this.handGeo) return this.handGeo;
    const h = 0.092;
    const r = 0.041;
    const cup = lathe([[0, 0], [r * 0.86, 0], [r * 0.95, 0.004], [r, h * 0.5], [r, h - 0.002], [r - 0.002, h], [r - 0.0045, h - 0.002], [r - 0.005, 0.01], [0, 0.009]], 36);
    // (turned about its middle: it tips to the mouth)
    cup.translate(0, -h / 2, 0);
    const handle = new THREE.TorusGeometry(0.026, 0.0052, 10, 28, Math.PI * 1.15);
    handle.rotateZ(-Math.PI * 0.575);
    handle.translate(r * 0.93, 0, 0);
    const coffee = new THREE.CircleGeometry(r - 0.005, 28);
    coffee.rotateX(-Math.PI / 2);
    coffee.translate(0, h * 0.3, 0);
    // a page of quiet lines on the tablet's and the phone's glass
    const c = makeCanvas(256, 360);
    const g = c.getContext('2d');
    g.fillStyle = '#e9eef4';
    g.fillRect(0, 0, 256, 360);
    g.fillStyle = '#3a74c9';
    g.fillRect(18, 22, 120, 14);
    for (let k = 0; k < 4; k++) {
      g.fillStyle = ['#7fc4a4', '#f0b45a', '#8fa9d8', '#d98a86'][k];
      g.fillRect(20 + k * 56, 150 - k * 14, 34, 30 + k * 14);
    }
    g.fillStyle = '#9aa6b5';
    for (let k = 0; k < 9; k++) g.fillRect(18, 206 + k * 15, 120 + ((k * 53) % 96), 5);
    const glow = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: toTexture(c), emissiveIntensity: 0.75, roughness: 0.15 });
    this.handGeo = {
      cup, handle, coffee, glow,
      cups: CUPS.map((color) => this.roomLight.light(new THREE.MeshStandardMaterial({ color, roughness: 0.3 }))),
      slab: { tablet: roundedBox(0.176, 0.0075, 0.248, 0.0036), phone: roundedBox(0.073, 0.0085, 0.149, 0.004) },
      glass: { tablet: new THREE.PlaneGeometry(0.16, 0.232).rotateX(-Math.PI / 2), phone: new THREE.PlaneGeometry(0.066, 0.142).rotateX(-Math.PI / 2) },
    };
    return this.handGeo;
  },

  makeHeld(kind, index) {
    const G = this.handGeometry();
    const group = new THREE.Group();
    const add = (geo, mat, y = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    };
    if (kind === 'mug') {
      add(G.cup, G.cups[index % G.cups.length]);
      add(G.handle, G.cups[index % G.cups.length]);
      add(G.coffee, this.mats.coffee);
    } else {
      add(G.slab[kind], this.mats.blackPlastic);
      add(G.glass[kind], G.glow, kind === 'tablet' ? 0.0039 : 0.0044);
    }
    this.scene.add(group);
    return group;
  },

  // What a person holds now (after their joints moved); far away nobody sees it.
  updateHands(p, state, near) {
    const kind = near && ['mug', 'tablet', 'phone'].includes(state.act) ? state.act : '';
    p.holds ||= {};
    for (const [k, m] of Object.entries(p.holds)) m.visible = k === kind;
    if (!kind) return;
    p.holds[kind] ||= this.makeHeld(kind, p.r.index);
    const thing = p.holds[kind];
    const { motion } = p;
    // a direction as the person sees it (x to their left, z ahead), in the world
    const local = (x, y, z) => _o.set(x, y, z).applyAxisAngle(THREE.Object3D.DEFAULT_UP, p.heading);
    if (kind === 'mug') {
      // in the middle of the closed hand; the handle points to the thumb's side
      thing.position.set(0, 0, 0);
      for (const f of FINGERS) thing.position.add(motion.world(`${f}_01_r`, _p)).add(motion.world(`${f}_03_r`, _p));
      thing.position.multiplyScalar(1 / 8);
      thing.quaternion.setFromEuler(_e.set(-(motion.sipping || 0) * 0.62, p.heading, 0, 'YXZ'));
      return;
    }
    motion.world('middle_01_l', thing.position);
    if (kind === 'tablet') thing.position.add(local(-0.075, 0.03, 0.015));
    else thing.position.add(local(-0.012, 0.028, 0.02));
    // (its glass leans toward the face)
    thing.quaternion.setFromEuler(_e.set(-0.72, p.heading, 0, 'YXZ'));
  },

  dropHands(p) {
    for (const m of Object.values(p.holds || {})) this.scene.remove(m);
    p.holds = {};
  },
};
