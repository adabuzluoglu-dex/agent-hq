// Pointing at things and people in the 3D headquarters. Mixed into World3D:
// `this` is the view.
//
// Every thing with a purpose (world-things.js) can be pointed at: it gets a
// soft outline and a small sign with its name; a click hands it to the
// interface (game.onPoint), which shows what can be done with it. The outline
// is drawn by the picture itself (world3d-picture.js) from a mask of the
// thing's own shape, so it follows every chair leg and leaf. The furniture is
// merged into big meshes: a thing knows which stretches of them are its own
// (world3d.js mergeStatic).

import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { roomOf } from './world.js';
import { THINGS, TOGETHER, keyOf } from './world-things.js';
import { free } from './world3d-nav.js';
import { HOT } from './world3d-picture.js';
import { prop } from './world3d-props.js';

const _hit = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const Items = {
  // ---------- what there is to point at ----------

  // (after the rooms are built and merged)
  buildThings() {
    const together = new Map();
    const list = [];
    for (const t of this.things) {
      const key = keyOf(t.kind, t.item);
      if (!key || !THINGS[key]) continue;
      const middle = t.box.getCenter(new THREE.Vector3());
      const room = roomOf(Math.floor(middle.x), Math.floor(middle.z)) || roomOf(Math.floor(t.item.x), Math.floor(t.item.y));
      const id = `${key}@${room?.id || ''}`;
      if (TOGETHER.has(key) && together.has(id)) {
        const one = together.get(id);
        one.parts.push(...t.parts);
        one.box.union(t.box);
        continue;
      }
      const thing = { key, kind: t.kind, item: t.item, parts: [...t.parts], box: t.box.clone(), room: room?.id || '', office: t.item.data?.office ?? (room?.kind === 'office' ? room.office : undefined) };
      if (TOGETHER.has(key)) together.set(id, thing);
      list.push(thing);
    }
    for (const t of list) {
      for (const p of t.parts) if (p.prop) p.back = p.matrix.clone().invert();
      t.top = new THREE.Vector3((t.box.min.x + t.box.max.x) / 2, Math.min(t.box.max.y, 2.3) + 0.12, (t.box.min.z + t.box.max.z) / 2);
    }
    this.things = list;
    this.hotMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    // the sign over the thing pointed at
    const el = document.createElement('div');
    el.className = 'w3-hint';
    this.hint = new CSS2DObject(el);
    this.hint.center.set(0.5, 1);
    this.hint.visible = false;
    this.scene.add(this.hint);
    // where someone's being sent: a ring on the floor
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.3, 48), new THREE.MeshBasicMaterial({ color: '#7fe0c0', transparent: true, opacity: 0.95, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    ring.visible = false;
    this.scene.add(ring);
    this.goRing = ring;
  },

  // ---------- which one is it? ----------

  // The nearest thing a ray meets within `reach` metres: { thing, distance } or null.
  thingAt(ray, reach = Infinity) {
    const { ray: r } = ray;
    const near = [];
    for (const thing of this.things) {
      if (thing.box.containsPoint(r.origin)) near.push([0, thing]);
      else if (r.intersectBox(thing.box, _hit)) near.push([_hit.distanceTo(r.origin), thing]);
    }
    near.sort((a, b) => a[0] - b[0]);
    let best = null;
    let far = reach;
    for (const [from, thing] of near) {
      if (from > far) break;
      const d = this.shapeAt(thing, ray, far);
      if (d < far) {
        far = d;
        best = thing;
      }
    }
    return best && { thing: best, distance: far };
  },

  // How far along the ray a thing's own shape is met (its triangles, not only its box).
  shapeAt(thing, ray, most) {
    let far = most;
    const local = new THREE.Ray();
    for (const p of thing.parts) {
      if (p.prop) {
        local.copy(ray.ray).applyMatrix4(p.back);
        for (const { geo } of prop(p.prop, { far: true })) {
          if (!geo.boundingBox) geo.computeBoundingBox();
          if (!local.intersectsBox(geo.boundingBox)) continue;
          const pos = geo.attributes.position;
          const { array } = geo.index;
          for (let i = 0; i < array.length; i += 3) {
            if (!local.intersectTriangle(_a.fromBufferAttribute(pos, array[i]), _b.fromBufferAttribute(pos, array[i + 1]), _c.fromBufferAttribute(pos, array[i + 2]), false, _hit)) continue;
            far = Math.min(far, _hit.applyMatrix4(p.matrix).distanceTo(ray.ray.origin));
          }
        }
      } else if (p.count) {
        const pos = p.mesh.geometry.attributes.position;
        for (let i = p.start; i < p.start + p.count; i += 3) {
          if (ray.ray.intersectTriangle(_a.fromBufferAttribute(pos, i), _b.fromBufferAttribute(pos, i + 1), _c.fromBufferAttribute(pos, i + 2), false, _hit)) far = Math.min(far, _hit.distanceTo(ray.ray.origin));
        }
      } else if (p.mesh.parent) {
        const [hit] = ray.intersectObject(p.mesh, false);
        if (hit) far = Math.min(far, hit.distance);
      }
    }
    return far;
  },

  // What's at a place of the screen (or straight ahead, walking): { person },
  // { thing }, or { floor, office }: the point of the floor, and whose office it is.
  pointAt(clientX, clientY, reach = Infinity) {
    const ray = (this.ray ||= new THREE.Raycaster());
    if (clientX === undefined) _ndc.set(0, 0);
    else {
      const rect = this.canvas.getBoundingClientRect();
      _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    }
    ray.setFromCamera(_ndc, this.camera);
    ray.far = reach;
    let person = null;
    let far = reach;
    for (const hit of ray.intersectObjects([...this.residents.values()].map((p) => p.hit), false)) {
      person = this.residents.get(hit.object.userData.agentId);
      far = hit.distance;
      break;
    }
    // (someone sitting on a sofa is pointed at before the sofa)
    const found = this.thingAt(ray, person ? far - 0.25 : reach);
    if (found) return { thing: found.thing, distance: found.distance };
    if (person) return { person, distance: far };
    const at = ray.ray.intersectPlane((this.ground ||= new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)), new THREE.Vector3());
    if (!at) return null;
    const room = roomOf(Math.floor(at.x), Math.floor(at.z));
    return room ? { floor: at, room: room.id, office: room.office } : null;
  },

  // ---------- lighting it up ----------

  // Which thing or person has the outline now (null: none; it fades).
  setHot(target) {
    const to = target?.thing || target?.person || null;
    if (to === (this.hot || null)) return;
    this.hot = to;
    if (!to) {
      this.hint.visible = false;
      return;
    }
    this.lit?.forEach((m) => m.layers.disable(HOT));
    this.lit = [];
    const { look } = this.picture;
    if (target.person) {
      const far = target.person.person.far;
      far.layers.enable(HOT);
      this.lit.push(far);
      look.hotColor.set(target.person.r.data.color || '#ffd9a0');
      this.hint.visible = false;
      return;
    }
    for (const mesh of this.outlineOf(to)) {
      mesh.layers.enable(HOT);
      this.lit.push(mesh);
    }
    look.hotColor.set('#ffd9a0');
    const name = this.game.thingName?.(to) || to.key;
    this.hint.element.innerHTML = `<span aria-hidden="true">${THINGS[to.key].icon}</span> ${esc(name)}`;
    this.hint.position.copy(to.top);
    this.hint.visible = !this.walker && this.held?.thing !== to;
  },

  // A thing's shape as meshes only the outline's mask sees: they share the
  // numbers of the merged furniture (so they're kept, never disposed on their own).
  outlineOf(thing) {
    if (thing.shape) return [...thing.shape, ...thing.parts.filter((p) => p.mesh && !p.count && p.mesh.parent).map((p) => p.mesh)];
    const byMesh = new Map();
    for (const p of thing.parts) {
      if (!p.count) continue;
      if (!byMesh.has(p.mesh)) byMesh.set(p.mesh, []);
      const list = byMesh.get(p.mesh);
      const last = list[list.length - 1];
      if (last && last[0] + last[1] === p.start) last[1] += p.count;
      else list.push([p.start, p.count]);
    }
    const out = [];
    const add = (mesh) => {
      mesh.layers.set(HOT);
      mesh.layers.disable(HOT);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      out.push(mesh);
    };
    for (const [mesh, list] of byMesh) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', mesh.geometry.attributes.position);
      for (const [start, count] of list) geo.addGroup(start, count, 0);
      add(new THREE.Mesh(geo, [this.hotMat]));
    }
    for (const p of thing.parts) {
      if (!p.prop) continue;
      for (const { geo } of prop(p.prop, { far: true })) {
        const mesh = new THREE.Mesh(geo, this.hotMat);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(p.matrix);
        add(mesh);
      }
    }
    thing.shape = out;
    return this.outlineOf(thing);
  },

  // Each frame: what the pointer is on (looked for only when it, or the view, moved).
  updateHot(dt) {
    const { look } = this.picture;
    const walking = Boolean(this.walker);
    const mouse = this.mouse;
    if (walking) {
      if (this.frame % 3 === 0) this.setHot(this.ahead = this.lookAhead());
    } else if (mouse && !mouse.down && this.frame % 2 === 0) {
      const key = `${mouse.x},${mouse.y},${this.camera.position.x.toFixed(2)},${this.camera.position.y.toFixed(2)},${this.camera.position.z.toFixed(2)}`;
      if (key !== mouse.key) {
        mouse.key = key;
        const on = this.pointAt(mouse.x, mouse.y);
        this.over = on;
        if (this.aiming) this.showAim(on);
        else this.setHot(on);
        this.canvas.style.cursor = this.aiming ? 'crosshair' : on && (on.person || on.thing) ? 'pointer' : 'grab';
      }
    }
    if (this.held && !this.hot) this.setHot(this.held);
    // (fades in fast, out a little slower)
    const want = this.hot ? 1 : 0;
    look.hot += Math.sign(want - look.hot) * Math.min(Math.abs(want - look.hot), dt * (want ? 8 : 5));
    if (!look.hot && !this.hot && this.lit?.length) {
      this.lit.forEach((m) => m.layers.disable(HOT));
      this.lit = [];
    }
  },

  // The interface has a card open on something: it stays lit.
  hold(target) {
    this.held = target;
    this.setHot(target);
    // (the card says the thing's name itself: the label would only stick out from under it)
    if (target) this.hint.visible = false;
  },

  // Where on the screen something is (its top), for a card beside it: { x, y } or null behind the camera.
  screenOf(target) {
    const at = _hit;
    if (target?.thing) at.copy(target.thing.top);
    else if (target?.person) at.set(target.person.r.x, target.person.label.position.y + target.person.root.position.y - 0.1, target.person.r.y);
    else if (target?.floor) at.copy(target.floor);
    else return null;
    at.project(this.camera);
    if (at.z > 1) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((at.x + 1) / 2) * rect.width, y: rect.top + ((1 - at.y) / 2) * rect.height };
  },

  // ---------- sending someone: point at the place ----------

  // The next click says where: done({ spot } | { x, y, thing? } | null).
  aim(done) {
    this.aiming = done;
    this.setHot(null);
    if (this.mouse) this.mouse.key = '';
    this.canvas.style.cursor = 'crosshair';
  },

  // What a place on the screen means for someone sent there: a thing's own spot, else the floor.
  placeFor(on) {
    if (!on) return null;
    if (on.thing) {
      const act = THINGS[on.thing.key].acts.find((a) => a.startsWith('go:') || a.startsWith('gather:'));
      const middle = on.thing.box.getCenter(new THREE.Vector3());
      const spot = act && this.game.freeSpots(act.split(':')[1], middle.x, middle.z).find((s) => Math.hypot(s.x - middle.x, s.y - middle.z) < 3.5);
      if (spot) return { spot, thing: on.thing, x: spot.x, y: spot.y };
      return this.beside(middle.x, middle.z);
    }
    if (on.person) return this.beside(on.person.r.x, on.person.r.y);
    return this.beside(on.floor.x, on.floor.z);
  },

  // The nearest free place to a point, facing the point.
  beside(x, y) {
    if (free(x, y)) return { x, y, turn: Math.atan2(this.camera.position.x - x, this.camera.position.z - y) };
    for (let r = 0.3; r < 2.4; r += 0.15) {
      let best = null;
      for (let k = 0; k < 20; k++) {
        const a = (k / 20) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (!free(px, py) || roomOf(Math.floor(px), Math.floor(py)) !== roomOf(Math.floor(x), Math.floor(y))) continue;
        const d = Math.hypot(px - this.camera.position.x, py - this.camera.position.z);
        if (!best || d < best.d) best = { d, x: px, y: py, turn: Math.atan2(x - px, y - py) };
      }
      if (best) return best;
    }
    return null;
  },

  showAim(on) {
    const place = this.placeFor(on);
    this.setHot(on?.thing && place?.spot ? on : null);
    this.goRing.visible = Boolean(place);
    if (place) this.goRing.position.set(place.x, 0.02, place.y);
  },

  endAim(place) {
    const done = this.aiming;
    this.aiming = null;
    this.goRing.visible = false;
    this.setHot(null);
    this.canvas.style.cursor = 'grab';
    done?.(place);
  },

  // ---------- what things do by themselves ----------

  // do:<what> on a thing: the part of it that happens in the world.
  playThing(thing, what) {
    const c = thing.box.getCenter(new THREE.Vector3());
    if (what === 'water') this.fx.water(c.x, thing.box.max.y, c.z);
    if (what === 'coffee') this.fx.steam(c.x - 0.62, 1.2, c.z + 0.1, 26);
    if (what === 'spin') this.spun = { mesh: thing.parts.find((p) => p.mesh && !p.count)?.mesh, speed: 9 };
    if (what === 'wave') {
      this.waving = 3.2;
      this.fx.sparks(c.x, 1.3, c.z);
    }
    if (what === 'paint') {
      const art = thing.parts.find((p) => p.mesh && !p.count)?.mesh;
      if (!art) return;
      const { width, height } = art.geometry.parameters;
      art.material.map.dispose();
      art.material.map = this.canvasArt(width, height, Math.floor(Math.random() * 1e6));
      art.material.needsUpdate = true;
    }
  },

  // The lights of a thing's room (a lamp), or the fire: are they on now?
  isOn(thing) {
    return (this.lightNow.get(thing.key === 'fireplace' ? 'fire' : thing.room) ?? 0) > 0.3;
  },

  switchThing(thing) {
    const id = thing.key === 'fireplace' ? 'fire' : thing.room;
    this.switches.set(id, !this.isOn(thing));
    return this.switches.get(id);
  },

  // A task done, a level up: paper in the agent's colours.
  celebrate(id, colors, n = 18) {
    const p = this.residents.get(id);
    if (p && this.fx) this.fx.confetti(p.r.x, p.person.eyeHeight + 0.25, p.r.y, colors, Math.min(120, 30 + n * 2));
  },

  updateThings(dt) {
    if (this.spun?.mesh) {
      this.globeTurn = (this.globeTurn || 0) + (this.spun.mesh === this.globe ? this.spun.speed * dt : 0);
      if (this.spun.mesh !== this.globe) this.spun.mesh.rotation.y += this.spun.speed * dt;
      this.spun.speed *= Math.exp(-dt * 0.9);
      if (this.spun.speed < 0.05) this.spun = null;
    }
    if (this.waving > 0) this.waving -= dt;
    this.steamAt = (this.steamAt ?? 3) - dt;
    if (this.steamAt < 0 && this.quality >= 1) {
      // (the espresso machine and the kettle are never quite cold)
      this.steamAt = 5 + Math.random() * 6;
      this.fx.steam(12.83, 1.38, 8.5, 5);
    }
    const h = this.renderer.domElement.height;
    this.fx.update(dt, (h * this.camera.projectionMatrix.elements[5]) / 2, 0.35 + 0.55 * (1 - (this.sky.state.night || 0)));
  },
};
