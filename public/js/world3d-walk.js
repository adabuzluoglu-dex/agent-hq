// Walking about the 3D headquarters oneself. Mixed into World3D: `this` is
// the view.
//
// The camera comes down from above to a person's eyes, the roof and the front
// walls close (setIndoors), and one goes where one likes: W A S D or the arrow
// keys and the mouse, a thumb pad and a finger on a touch screen (the
// interface draws the pad and gives walkStick()). One bumps into the same
// furniture the agents walk round (world3d-nav.js); doors open, the room's
// light comes on, people look up. What's straight ahead within reach is lit
// up; E, a click or a tap hands it to the interface like a click from above.

import * as THREE from 'three';
import { roomOf } from './world.js';
import { free, slide } from './world3d-nav.js';

const EYE = 1.64; // metres
const PACE = 1.85; // metres a second
const RUN = 3.3;
const REACH = 3.4;
const WIDTH = 0.25; // half of one's own width
const FOV = 66;
const KEYS = { KeyW: 'on', ArrowUp: 'on', KeyS: 'back', ArrowDown: 'back', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'run', ShiftRight: 'run' };
const typing = (e) => Boolean(e.target?.closest?.('input, textarea, select, [contenteditable]'));
const ease = (t) => t * t * (3 - 2 * t);
const _to = new THREE.Vector3();
const _look = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export const Walk = {
  // Down to the floor: where one looks now when that's close enough, else at the entrance.
  startWalk() {
    if (this.walker) return;
    const cam = this.camera;
    const { target } = this.controls;
    let at = { x: 1.1, z: 7 };
    let yaw = Math.PI / 2; // (in at the door, along the corridor)
    if (cam.position.distanceTo(target) < 16) {
      const near = this.beside(Math.max(0.4, Math.min(35.6, target.x)), Math.max(0.4, Math.min(21.6, target.z)));
      if (near) {
        at = { x: near.x, z: near.y };
        yaw = Math.atan2(target.x - cam.position.x, target.z - cam.position.z);
      }
    }
    this.followId = null;
    this.camGoal = null;
    this.setHot(null);
    this.controls.enabled = false;
    this.before = { position: cam.position.clone(), target: target.clone(), fov: cam.fov, near: cam.near };
    this.walker = { ...at, yaw, pitch: -0.04, vx: 0, vz: 0, keys: new Set(), stick: { x: 0, y: 0 }, gone: 0, sway: 0, coming: 0, from: { position: cam.position.clone(), turn: cam.quaternion.clone(), fov: cam.fov }, room: '' };
    this.applyViewOffset();
    this.bindWalk();
    // (the click that brought one here lets the mouse turn the head at once)
    if (matchMedia('(hover: hover)').matches) this.lockMouse();
    this.game.onWalk?.(true);
  },

  // Back up: over the place one stood at.
  stopWalk() {
    const w = this.walker;
    if (!w) return;
    this.walker = null;
    this.unbindWalk?.();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    const cam = this.camera;
    cam.fov = this.before.fov;
    cam.near = this.before.near;
    cam.updateProjectionMatrix();
    this.controls.enabled = true;
    this.setHot(null);
    this.setIndoors(false);
    const back = this.before.position.clone().sub(this.before.target).setLength(15);
    this.controls.target.set(w.x, 0.6, w.z);
    cam.position.copy(this.controls.target).add(back);
    this.userMoved = true;
    this.applyViewOffset();
    this.game.onWalk?.(false);
  },

  // The pad on a touch screen: x to the right, y ahead, -1..1.
  walkStick(x, y) {
    if (this.walker) this.walker.stick = { x, y };
  },

  // Turn the head (a mouse's or a finger's way across the screen, pixels).
  turnHead(dx, dy, speed = 0.0022) {
    const w = this.walker;
    if (!w) return;
    w.yaw -= dx * speed;
    w.pitch = Math.max(-1.25, Math.min(1.1, w.pitch - dy * speed));
  },

  // What's straight ahead within reach: { thing } or { person }.
  lookAhead() {
    if (!this.walker || this.walker.coming < 1) return null;
    if (this.held) return this.held;
    const on = this.pointAt(undefined, undefined, REACH);
    return on && (on.thing || on.person) ? on : null;
  },

  // Use it (E, a click, a tap on it).
  useAhead(on = this.ahead) {
    if (on?.thing || on?.person) this.game.onPoint?.(on);
    return Boolean(on?.thing || on?.person);
  },

  bindWalk() {
    const c = this.canvas;
    const w = this.walker;
    const locked = () => document.pointerLockElement === c;
    const lock = () => {
      // (it may be refused: right after Esc, or on a device without one; dragging turns the head then)
      try {
        c.requestPointerLock?.()?.catch?.(() => {});
      } catch {
        // (dragging it is)
      }
    };
    this.lockMouse = lock;
    const keydown = (e) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (KEYS[e.code]) {
        w.keys.add(KEYS[e.code]);
        e.preventDefault();
        e.stopPropagation();
      } else if (e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        this.useAhead();
      }
    };
    const keyup = (e) => w.keys.delete(KEYS[e.code]);
    const blur = () => w.keys.clear();
    let drag = null;
    const down = (e) => {
      drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, id: e.pointerId, moved: false };
      if (e.pointerType !== 'mouse') c.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (locked()) {
        this.turnHead(e.movementX, e.movementY);
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > (e.pointerType === 'mouse' ? 5 : 10)) drag.moved = true;
      if (drag.moved) this.turnHead(e.clientX - drag.x, e.clientY - drag.y, e.pointerType === 'mouse' ? 0.0032 : 0.0052);
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const up = (e) => {
      const was = drag;
      drag = null;
      if (!was || was.moved || e.button === 2) return;
      if (locked()) {
        this.useAhead();
        return;
      }
      // (a tap or a click on something in reach uses it; anywhere else the mouse takes over the head)
      const on = this.pointAt(e.clientX, e.clientY, REACH + 1.4);
      if (!this.useAhead(on) && e.pointerType === 'mouse') lock();
    };
    const wheel = (e) => e.preventDefault();
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('keyup', keyup, true);
    window.addEventListener('blur', blur);
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('wheel', wheel, { passive: false });
    this.unbindWalk = () => {
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('keyup', keyup, true);
      window.removeEventListener('blur', blur);
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('wheel', wheel);
      this.unbindWalk = null;
      this.lockMouse = null;
    };
  },

  updateWalker(dt) {
    const w = this.walker;
    const cam = this.camera;
    // while a card is open one stands and looks
    const still = Boolean(this.held) || w.coming < 1;
    const on = (k) => (w.keys.has(k) && !still ? 1 : 0);
    let ahead = on('on') - on('back') + (still ? 0 : w.stick.y);
    let side = on('right') - on('left') + (still ? 0 : w.stick.x);
    const len = Math.hypot(ahead, side);
    if (len > 1) {
      ahead /= len;
      side /= len;
    }
    const pace = on('run') || Math.hypot(w.stick.x, w.stick.y) > 0.94 ? RUN : PACE;
    const s = Math.sin(w.yaw);
    const c = Math.cos(w.yaw);
    const k = Math.min(1, dt * 9);
    w.vx += ((s * ahead - c * side) * pace - w.vx) * k;
    w.vz += ((c * ahead + s * side) * pace - w.vz) * k;
    const [x, z] = slide(w.x, w.z, w.vx * dt, w.vz * dt, WIDTH);
    const went = Math.hypot(x - w.x, z - w.z);
    w.x = x;
    w.z = z;
    // (people give way a little, and so does one; whoever isn't busy says hello, now and then)
    const { time } = this.game;
    for (const p of this.residents.values()) {
      const { r } = p;
      const dx = w.x - r.x;
      const dz = w.z - r.y;
      const d = Math.hypot(dx, dz);
      if (d < 1.9 && w.coming >= 1 && !r.path?.length && this.game.isFree(r.id) && r.pose !== 'sleep' && !(time - p.greeted < 75) && !(time - w.greeted < 6)) {
        p.greeted = time;
        w.greeted = time;
        this.game.onMeet?.(r.id);
      }
      if (d < 0.46 && d > 1e-3 && r.pose === 'stand') {
        const px = w.x + (dx / d) * (0.46 - d);
        const pz = w.z + (dz / d) * (0.46 - d);
        if (free(px, pz, WIDTH - 0.04)) {
          w.x = px;
          w.z = pz;
        }
      }
    }
    // steps: the head moves a finger's width with them
    const speed = dt > 0 ? went / dt : 0;
    const before = Math.floor(w.gone / 0.74);
    w.gone += went;
    if (Math.floor(w.gone / 0.74) !== before) this.game.onStep?.(roomOf(Math.floor(w.x), Math.floor(w.z))?.kind || 'hallway', speed);
    w.sway += (Math.min(1, speed / PACE) - w.sway) * Math.min(1, dt * 6);
    const calm = (this.calm ??= matchMedia('(prefers-reduced-motion: reduce)').matches);
    const bob = calm ? 0 : Math.sin((w.gone / 0.74) * Math.PI * 2) * 0.016 * w.sway;
    const roll = calm ? 0 : Math.sin((w.gone / 0.74) * Math.PI) * 0.0035 * w.sway;
    _to.set(w.x, EYE + bob, w.z);
    _look.set(w.x + s * Math.cos(w.pitch), EYE + bob + Math.sin(w.pitch), w.z + c * Math.cos(w.pitch));
    _q.setFromRotationMatrix(_m.lookAt(_to, _look, UP));
    if (w.coming < 1) {
      // coming down: the roof closes on the way
      w.coming = Math.min(1, w.coming + dt / 1.35);
      const t = ease(w.coming);
      cam.position.lerpVectors(w.from.position, _to, t);
      cam.position.y = w.from.position.y + (_to.y - w.from.position.y) * ease(Math.min(1, w.coming * 1.12));
      cam.quaternion.slerpQuaternions(w.from.turn, _q, t);
      cam.fov = w.from.fov + (this.walkFov() - w.from.fov) * t;
      cam.near = 0.12;
      cam.updateProjectionMatrix();
      if (!this.indoors && cam.position.y < 3.1) this.setIndoors(true);
    } else {
      cam.position.copy(_to);
      cam.quaternion.copy(_q);
      if (roll) cam.rotateZ(roll);
    }
    // (the rest of the view reads what's looked at from here: shadows, details, reflections)
    this.controls.target.set(w.x + s * 5, 1, w.z + c * 5);
    const room = roomOf(Math.floor(w.x), Math.floor(w.z))?.id || '';
    if (room !== w.room && w.coming >= 1) {
      w.room = room;
      this.game.onRoom?.(room);
    }
  },

  // (a tall screen sees less to the sides: a wider lens there)
  walkFov() {
    return this.camera.aspect < 0.8 ? 78 : this.camera.aspect < 1.2 ? 72 : FOV;
  },
};
