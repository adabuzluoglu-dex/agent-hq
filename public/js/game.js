import { spots, deskSpots, bedSpots, findPath, roomOf, officeRoom } from './world.js';
import { drawScene, iso, screenToGrid, shade, worldBounds } from './render.js';
import { levelOf } from './models.js';

const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running']);
const STATUS_ICON = {
  thinking: '💭', searching: '🔎', browsing: '🌐', writing: '📝', reading: '📖', delegating: '📨', waiting: '⏳', running: '⚙️', done: '✅', error: '⚠️',
};
// Idle agents who end up at one of these spots near each other chat a little (as in AI Town).
const SOCIAL = new Set(['chat', 'eat', 'sofa', 'coffee', 'water', 'tv', 'armchair', 'cook']);
const CHAT_SECONDS = 4.5;
const CHAT_COOLDOWN = 25;
const SPOT_ICON = { coffee: '☕', eat: '🍩', tv: '📺', bed: '💤', console: '🖥️', water: '💧', cook: '🍳', present: '📊', chat: '💬', inspect: '🔧' };
const SKIN = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#f5d0b5', '#d4a373', '#ffdbac', '#a0673c', '#e8b98a', '#b07a4f'];
const SPEED = 2.6; // tiles per second

// Where an idle agent likes to go, by weight.
const HANGOUTS = [
  ['own', 3], ['living', 4], ['kitchen', 3], ['meeting', 1.2], ['server', 0.8], ['hallN', 0.6], ['hallS', 0.6], ['bed', 0.8],
];

class Resident {
  constructor(data, index) {
    this.id = data.id;
    this.index = index;
    this.data = data;
    this.skin = SKIN[index % SKIN.length];
    this.status = data.live?.status || 'idle';
    const desk = deskSpots[data.office];
    const room = officeRoom(data.office);
    this.x = room.x + 1 + Math.random() * 2;
    this.y = room.y + 3 + Math.random();
    this.z = 0;
    this.path = null;
    this.spot = null;
    this.pose = 'stand';
    this.front = true;
    this.dir = 1;
    this.walk = 0;
    this.dwellUntil = 0;
    this.desk = desk;
    this.emote = null; // { icon, until }
    this.speech = null; // { text, until }
    this.chattedAt = -CHAT_COOLDOWN;
  }
}

export class Game {
  constructor(canvas, { onSelect }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.residents = new Map();
    this.reserved = new Map(); // spot -> resident id
    this.selected = null;
    this.labels = {};
    this.chatLines = [];
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.userMovedCamera = false;
    this.rightInset = 0;
    this.bottomInset = 0;
    this.last = performance.now();
    this.time = 0;
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    requestAnimationFrame((t) => this.frame(t));
  }

  setAgents(agents) {
    agents.forEach((a, i) => {
      const r = this.residents.get(a.id);
      if (r) {
        r.data = a;
        this.setStatus(a.id, a.live?.status || 'idle');
      } else {
        const res = new Resident(a, i);
        this.residents.set(a.id, res);
        res.dwellUntil = this.time + Math.random() * 3;
      }
    });
  }

  setStatus(id, status) {
    const r = this.residents.get(id);
    if (!r) return;
    const was = r.status;
    r.status = status;
    if (status === 'done' && was !== 'done') r.emote = { icon: '🎉', until: this.time + 4 };
    const target = this.workSpot(r);
    if (target && r.spot !== target) this.goTo(r, target);
  }

  // Where a busy agent works: their desk, or the meeting room while waiting
  // for teammates' results.
  workSpot(r) {
    if (!WORKING.has(r.status)) return null;
    if (r.status !== 'waiting') return r.desk;
    if (r.spot?.room === 'meeting') return r.spot;
    return spots.find((s) => s.tag === 'present' && !this.reserved.has(s)) || spots.find((s) => s.room === 'meeting' && !this.reserved.has(s)) || r.desk;
  }

  setLabels(labels) {
    this.labels = labels;
  }

  setChatLines(lines) {
    this.chatLines = lines;
  }

  // Level-up: a little jump of joy.
  celebrate(id) {
    const r = this.residents.get(id);
    if (r) r.emote = { icon: '⭐', until: this.time + 5, jump: true };
  }

  select(id) {
    this.selected = id;
  }

  focus(id) {
    const r = this.residents.get(id);
    if (!r) return;
    const [wx, wy] = iso(r.x, r.y);
    const { w, h } = this.viewSize();
    this.cam.x = w / 2 - wx * this.cam.zoom;
    this.cam.y = h / 2 - wy * this.cam.zoom;
    this.userMovedCamera = true;
  }

  setInsets(right, bottom) {
    this.rightInset = right;
    this.bottomInset = bottom;
    if (!this.userMovedCamera) this.fit();
  }

  viewSize() {
    return { w: this.canvas.clientWidth - this.rightInset, h: this.canvas.clientHeight - this.bottomInset };
  }

  resize() {
    const dpr = pixelRatio();
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    if (!this.userMovedCamera) this.fit();
  }

  fit() {
    const b = worldBounds();
    const { w, h } = this.viewSize();
    const zoom = Math.min((w - 24) / (b.maxX - b.minX), (h - 70) / (b.maxY - b.minY));
    this.cam.zoom = Math.max(0.15, Math.min(2.2, zoom));
    this.cam.x = w / 2 - ((b.minX + b.maxX) / 2) * this.cam.zoom;
    this.cam.y = 56 + (h - 56) / 2 - ((b.minY + b.maxY) / 2) * this.cam.zoom;
  }

  // ---------- behaviour ----------

  goTo(r, spot) {
    if (r.spot && this.reserved.get(r.spot) === r.id) this.reserved.delete(r.spot);
    const path = findPath(r.x, r.y, spot.x, spot.y);
    if (!path) return false;
    path.shift(); // drop the tile we're on
    if (path.length) path[path.length - 1] = { x: spot.x, y: spot.y };
    else path.push({ x: spot.x, y: spot.y });
    r.path = path;
    r.spot = spot;
    r.pose = 'stand';
    r.z = 0;
    if (spot !== r.desk && !bedSpots.includes(spot)) this.reserved.set(spot, r.id);
    return true;
  }

  pickIdleSpot(r) {
    const hour = new Date().getHours();
    if (hour >= 1 && hour < 6 && Math.random() < 0.7) return bedSpots[r.data.office];
    const total = HANGOUTS.reduce((s, [, w]) => s + w, 0);
    let roll = Math.random() * total;
    let choice = 'own';
    for (const [name, w] of HANGOUTS) {
      if ((roll -= w) <= 0) {
        choice = name;
        break;
      }
    }
    if (choice === 'own') return r.desk;
    if (choice === 'bed') return bedSpots[r.data.office];
    const free = spots.filter((s) => s.room === choice && !this.reserved.has(s));
    return free.length ? free[Math.floor(Math.random() * free.length)] : r.desk;
  }

  updateResident(r, dt) {
    if (r.path?.length) {
      const target = r.path[0];
      const dx = target.x - r.x;
      const dy = target.y - r.y;
      const dist = Math.hypot(dx, dy);
      const step = SPEED * dt;
      r.walk += dt * 10;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        r.front = dx + dy > 0.001 || Math.abs(dx + dy) < 0.001;
        r.dir = dx - dy >= 0 ? 1 : -1;
      }
      if (dist <= step) {
        r.x = target.x;
        r.y = target.y;
        r.path.shift();
        if (!r.path.length) this.arrive(r);
      } else {
        r.x += (dx / dist) * step;
        r.y += (dy / dist) * step;
      }
      return;
    }
    const work = this.workSpot(r);
    if (work) {
      if (r.spot !== work) this.goTo(r, work);
      return;
    }
    if (this.time >= r.dwellUntil) {
      const next = this.pickIdleSpot(r);
      if (next === r.spot || !this.goTo(r, next)) r.dwellUntil = this.time + 4 + Math.random() * 6;
    }
  }

  arrive(r) {
    const s = r.spot;
    r.pose = s.pose;
    r.z = s.z;
    r.front = s.face !== 'up';
    r.dir = s.face === 'left' ? -1 : 1;
    r.walk = 0;
    const sleeping = s.pose === 'sleep';
    r.dwellUntil = this.time + (sleeping ? 40 + Math.random() * 40 : 8 + Math.random() * 14);
    this.maybeChat(r);
  }

  maybeChat(r) {
    if (!this.chatLines.length || !SOCIAL.has(r.spot?.tag) || WORKING.has(r.status) || this.time - r.chattedAt < CHAT_COOLDOWN) return;
    const other = [...this.residents.values()].find(
      (o) => o !== r && !o.path?.length && !WORKING.has(o.status) && o.spot?.room === r.spot.room && Math.hypot(o.x - r.x, o.y - r.y) < 3.5 && this.time - o.chattedAt >= CHAT_COOLDOWN,
    );
    if (!other) return;
    const pick = () => this.chatLines[Math.floor(Math.random() * this.chatLines.length)];
    const first = pick();
    let second = pick();
    if (second === first && this.chatLines.length > 1) second = this.chatLines[(this.chatLines.indexOf(first) + 1) % this.chatLines.length];
    r.speech = { text: first, until: this.time + CHAT_SECONDS };
    other.speech = { text: second, until: this.time + CHAT_SECONDS * 2 };
    other.speechFrom = this.time + CHAT_SECONDS * 0.6; // answers a moment later
    r.chattedAt = other.chattedAt = this.time;
    r.dwellUntil = Math.max(r.dwellUntil, this.time + CHAT_SECONDS * 2);
    other.dwellUntil = Math.max(other.dwellUntil, this.time + CHAT_SECONDS * 2);
  }

  // ---------- drawing ----------

  drawResident(ctx, r) {
    const color = r.data.color;
    const [px, py] = iso(r.x, r.y, r.z);
    const walking = Boolean(r.path?.length);
    const jumping = r.emote?.jump && r.emote.until > this.time;
    const bob = walking ? Math.abs(Math.sin(r.walk)) * 2 : jumping ? Math.abs(Math.sin(this.time * 9)) * 6 : 0;
    const selected = this.selected === r.id;
    const [gx, gy] = iso(r.x, r.y, 0);
    // characters are drawn a bit larger than the furniture scale for readability
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(1.3, 1.3);
    ctx.translate(-px, -py);

    // shadow + selection ring
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(gx, gy, 11, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    if (selected) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(gx, gy, 16 + Math.sin(this.time * 4), 8, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    let headY;
    if (r.pose === 'sleep') {
      // lying in bed: blanket bump + head on the pillow
      ctx.fillStyle = shade(color, 0.15);
      ctx.beginPath();
      ctx.ellipse(px - 20, py + 10, 20, 8, -0.46, 0, Math.PI * 2);
      ctx.fill();
      headY = py - 5;
      this.drawHead(ctx, r, px, headY, true, true);
    } else {
      const sit = r.pose === 'sit';
      const legH = sit ? 4 : 9;
      const bodyTop = py - legH - 17 - bob;
      // legs
      ctx.fillStyle = '#2d3748';
      if (sit) {
        ctx.fillRect(px - 6, py - legH, 5, legH);
        ctx.fillRect(px + 1, py - legH, 5, legH);
      } else {
        const swing = walking ? Math.sin(r.walk) * 2.5 : 0;
        ctx.fillRect(px - 6, py - legH - bob + swing * 0.3, 5, legH - swing * 0.3);
        ctx.fillRect(px + 1, py - legH - bob - swing * 0.3, 5, legH + swing * 0.3);
      }
      // body
      ctx.fillStyle = color;
      roundRect(ctx, px - 9, bodyTop, 18, 19, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      roundRect(ctx, px - 9, bodyTop, 18, 6, 4);
      ctx.fill();
      // arms
      ctx.fillStyle = color;
      const armSwing = walking ? Math.sin(r.walk) * 3 : WORKING.has(r.status) && sit ? Math.sin(this.time * 18) * 1.2 : 0;
      roundRect(ctx, px - 13, bodyTop + 3 + armSwing, 5, 12, 2.5);
      ctx.fill();
      roundRect(ctx, px + 8, bodyTop + 3 - armSwing, 5, 12, 2.5);
      ctx.fill();
      headY = bodyTop - 9;
      this.drawHead(ctx, r, px, headY, r.front);
    }

    // name tag, with the agent's level once they've earned one
    const level = levelOf(r.data.stats?.done);
    const name = level > 1 ? `${r.data.name} ★${level}` : r.data.name;
    ctx.font = '600 10px system-ui, sans-serif';
    const tw = ctx.measureText(name).width + 10;
    const tagY = headY - 26;
    ctx.fillStyle = selected ? color : 'rgba(255,255,255,0.88)';
    roundRect(ctx, px - tw / 2, tagY, tw, 14, 7);
    ctx.fill();
    ctx.fillStyle = selected ? '#fff' : '#1f2937';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, px, tagY + 7.5);

    // status bubble
    let icon = STATUS_ICON[r.status];
    let faded = false;
    if (r.emote && r.emote.until > this.time) icon = r.emote.icon;
    else if (!icon && !walking && r.spot && SPOT_ICON[r.spot.tag]) {
      icon = SPOT_ICON[r.spot.tag];
      faded = true;
    }
    if (icon) {
      const by = tagY - 14 + Math.sin(this.time * 3 + r.index) * 1.5;
      ctx.globalAlpha = faded ? 0.75 : 1;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(px + 14, by, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(px + 7, by + 7);
      ctx.lineTo(px + 4, by + 14);
      ctx.lineTo(px + 12, by + 9);
      ctx.fill();
      ctx.font = '12px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.fillText(icon, px + 14, by + 1);
      ctx.globalAlpha = 1;
    }
    // small talk
    if (r.speech && r.speech.until > this.time && !(r.speechFrom > this.time)) {
      this.drawSpeech(ctx, px, tagY - (icon ? 30 : 6), r.speech.text);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  drawSpeech(ctx, x, bottom, text) {
    ctx.font = '500 9px system-ui, sans-serif';
    const w = Math.min(130, ctx.measureText(text).width + 12);
    const h = 16;
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    roundRect(ctx, x - w / 2, bottom - h, w, h, 8);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 4, bottom - 1);
    ctx.lineTo(x, bottom + 5);
    ctx.lineTo(x + 4, bottom - 1);
    ctx.fill();
    ctx.fillStyle = '#1f2937';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let shown = text;
    while (ctx.measureText(shown).width > w - 10 && shown.length > 4) shown = shown.slice(0, -2);
    ctx.fillText(shown === text ? text : `${shown.trimEnd()}…`, x, bottom - h / 2 + 0.5);
  }

  drawHead(ctx, r, x, y, front, asleep = false) {
    ctx.fillStyle = r.skin;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = r.data.hair;
    ctx.beginPath();
    if (front) {
      ctx.arc(x, y - 1, 9.4, Math.PI * 1.05, Math.PI * 1.95);
      ctx.fill();
      ctx.fillStyle = '#1f2937';
      const ex = r.dir * 2;
      if (asleep) {
        ctx.fillRect(x - 4, y + 2, 3, 1);
        ctx.fillRect(x + 1, y + 2, 3, 1);
        return;
      }
      ctx.fillRect(x - 4 + ex, y + 1, 2, 2.6);
      ctx.fillRect(x + 2 + ex, y + 1, 2, 2.6);
      if (r.status === 'done' || r.spot?.tag === 'chat') {
        ctx.strokeStyle = '#1f2937';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x + ex, y + 4.5, 2.4, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }
    } else {
      ctx.arc(x, y, 9.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- loop ----------

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    for (const r of this.residents.values()) this.updateResident(r, dt);
    this.draw();
    requestAnimationFrame((t) => this.frame(t));
  }

  draw() {
    const ctx = this.ctx;
    const dpr = pixelRatio();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr * this.cam.zoom, 0, 0, dpr * this.cam.zoom, dpr * this.cam.x, dpr * this.cam.y);
    const residents = [...this.residents.values()];
    const officeColors = [];
    const workingOffices = new Set();
    for (const r of residents) {
      officeColors[r.data.office] = r.data.color;
      if (WORKING.has(r.status) && r.spot === r.desk && !r.path?.length) workingOffices.add(r.data.office);
    }
    const hour = new Date().getHours();
    drawScene(ctx, {
      time: this.time,
      hour,
      officeColors,
      workingOffices,
      labels: this.labels,
      agents: residents.map((r) => ({ x: r.x, y: r.y, depthBias: r.pose === 'sleep' ? 1.2 : 0, r })),
      drawAgent: (c, a) => this.drawResident(c, a.r),
    });
    // night-time tint
    const night = hour >= 21 || hour < 6 ? 0.28 : hour >= 19 || hour < 7 ? 0.12 : 0;
    if (night) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(20,30,80,${night})`;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  // ---------- input ----------

  toWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return [(clientX - rect.left - this.cam.x) / this.cam.zoom, (clientY - rect.top - this.cam.y) / this.cam.zoom];
  }

  hitTest(clientX, clientY, touch = false) {
    const [wx, wy] = this.toWorld(clientX, clientY);
    // fingers are less precise than a mouse; widen the target (in screen pixels)
    const slack = touch ? 14 / this.cam.zoom : 0;
    const sorted = [...this.residents.values()].sort((a, b) => b.x + b.y - (a.x + a.y));
    for (const r of sorted) {
      const [px, py] = iso(r.x, r.y, r.z);
      if (Math.abs(wx - px) < 18 + slack && wy < py + 8 + slack && wy > py - 66 - slack) return r.id;
    }
    const [gx, gy] = screenToGrid(wx, wy);
    const room = roomOf(Math.floor(gx), Math.floor(gy));
    if (room?.kind === 'office') {
      for (const r of this.residents.values()) if (r.data.office === room.office) return r.id;
    }
    return null;
  }

  bindInput() {
    const c = this.canvas;
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, cx: this.cam.x, cy: this.cam.y, moved: false, touch: e.pointerType !== 'mouse' };
      if (pointers.size === 2) {
        const [p, q] = [...pointers.values()];
        pinch = { dist: Math.hypot(p.x - q.x, p.y - q.y) || 1, zoom: this.cam.zoom };
        drag = null;
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) {
        c.style.cursor = this.hitTest(e.clientX, e.clientY) ? 'pointer' : 'grab';
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [p, q] = [...pointers.values()];
        const dist = Math.hypot(p.x - q.x, p.y - q.y);
        this.zoomAt((p.x + q.x) / 2, (p.y + q.y) / 2, (pinch.zoom * dist) / pinch.dist);
      } else if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.hypot(dx, dy) > (drag.touch ? 10 : 4)) drag.moved = true;
        if (drag.moved) {
          this.cam.x = drag.cx + dx;
          this.cam.y = drag.cy + dy;
          this.userMovedCamera = true;
          c.style.cursor = 'grabbing';
        }
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (drag && !drag.moved && e.type === 'pointerup') {
        const id = this.hitTest(e.clientX, e.clientY, drag.touch);
        if (id) this.onSelect(id);
      }
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) drag = null;
      c.style.cursor = 'grab';
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoomAt(e.clientX, e.clientY, this.cam.zoom * Math.exp(-e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  zoomAt(clientX, clientY, zoom) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const z = Math.max(0.15, Math.min(3, zoom));
    this.cam.x = mx - ((mx - this.cam.x) * z) / this.cam.zoom;
    this.cam.y = my - ((my - this.cam.y) * z) / this.cam.zoom;
    this.cam.zoom = z;
    this.userMovedCamera = true;
  }

  resetCamera() {
    this.userMovedCamera = false;
    this.fit();
  }
}

// Retina iPads report 2; anything above that costs battery without looking better.
function pixelRatio() {
  return Math.min(2, window.devicePixelRatio || 1);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
