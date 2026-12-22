import { spots, deskSpots, bedSpots, questSpots, anvilSpots, findPath, roomOf, officeRoom, items, rooms } from './world.js';
import { Renderer, worldBounds, drawLightShafts } from './render.js';
import { drawCoreRings, drawStreams, drawVignette, softShadow } from './atmosphere.js';
import { iso, screenToGrid, glow, roundRect, parse } from './iso.js';
import { drawCharacter, skinOf } from './sprites.js';
import { currentTheme, inMode, plain, quantizeCanvas, themed } from './tint.js';
import { levelOf } from './models.js';
import { walkPath } from './world3d-nav.js';

const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'asking', 'checking', 'painting']);
const STATUS_ICON = {
  thinking: '💭', painting: '🎨', searching: '🔎', browsing: '🌐', writing: '📝', reading: '📖', delegating: '📨', waiting: '⏳', running: '⚒️', studying: '📚', checking: '🧠', done: '✅', error: '⚠️',
};
// Statuses that show the agent's activity label above it.
const ACTIVE = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'checking', 'painting']);
// Idle agents who end up at one of these spots near each other chat a little (as in AI Town).
const SOCIAL = new Set(['chat', 'feast', 'couch', 'ale', 'fire', 'eat', 'cook', 'water', 'admire', 'armchair']);
const CHAT_SECONDS = 4.5;
const CHAT_COOLDOWN = 25;
const SPOT_ICON = {
  ale: '🍺', eat: '🍖', feast: '🍗', fire: '🔥', bed: '💤', console: '🔮', water: '💧', cook: '🍲', present: '📜', chat: '💬', inspect: '✨',
  read: '📖', browse: '📚', count: '🪙', admire: '💰', anvil: '⚒️', tinker: '🔧', war: '🗺️', armchair: '🍷', couch: '🔥',
};
const SPEED = 2.6; // tiles per second
// The 3D headquarters shows real people in real metres: they walk, and step it
// up a little when there's work waiting.
const WALK = 1.45;
const HURRY = 1.95;
const CHAR_SCALE = 1.22;
const MAX_PARTICLES = 450;
// Graphics (set by the interface, setQuality): '3d' draws the realistic 3D
// headquarters (world3d.js, WebGL; the 2.5D hall until it's ready, or when
// this device can't); 'high' draws the 2.5D hall at the screen's own
// sharpness, as often as the screen refreshes; 'low' draws fewer frames at
// one pixel per pixel, without the effects that cost the most on a PC that
// draws without a graphics card; 'off' draws nothing at all.
const QUALITIES = ['3d', 'high', 'low', 'off'];
const LOW_FPS = 12;

// Where an idle agent likes to go, by weight.
const HANGOUTS = [
  ['own', 3], ['hall', 4], ['tavern', 3], ['warroom', 1], ['vault', 0.7], ['library', 1.4], ['treasury', 0.8], ['forge', 0.5], ['hallN', 0.5], ['hallS', 0.5], ['bed', 0.7],
];

const desks = Object.fromEntries(items.filter((it) => it.kind === 'desk').map((it) => [it.data.office, it]));
const fires = items.filter((it) => ['brazier', 'fireplace', 'cauldron', 'furnace', 'candelabra'].includes(it.kind));
const anvil = items.find((it) => it.kind === 'anvil');

class Resident {
  constructor(data, index) {
    this.id = data.id;
    this.index = index;
    this.data = data;
    this.skin = skinOf(index);
    this.status = data.live?.status || 'idle';
    const room = officeRoom(data.office);
    this.x = room.x + 2.6 + Math.random();
    this.y = room.y + 4 + Math.random() * 0.8;
    this.z = 0;
    this.path = null;
    this.spot = null;
    this.pose = 'stand';
    this.front = true;
    this.dir = 1;
    this.walk = 0;
    this.dwellUntil = 0;
    this.desk = deskSpots[data.office];
    this.bed = bedSpots[data.office];
    this.emote = null; // { icon, until, jump }
    this.activity = null; // { text, step, max, tps } while it works (setActivity)
    this.speech = null; // { text, until }
    this.chattedAt = -CHAT_COOLDOWN;
    this.blinkAt = Math.random() * 4;
    this.fx = 0; // particle timer
  }
}

export class Game {
  // on3dFail(reason): the 3D view can't start here ('webgl2', 'lost' or 'error'),
  // the 2.5D hall stays. on3dState(): the 3D view started loading, got further,
  // showed or went (the interface shows how far it is: this.load3d, 0..1).
  // onPoint(what): something was clicked in the 3D headquarters ({ person }, { thing } or
  // { floor }, see world3d-items.js); without it a click selects an agent, as in the 2.5D hall.
  constructor(canvas, { onSelect, onPoint = null, quality = 'high', canvas3d = null, labels3d = null, on3dFail = null, on3dState = null, detail3d = 'auto' }) {
    this.canvas = canvas;
    this.canvas3d = canvas3d;
    this.labelLayer3d = labels3d; // (the element for the 3D name tags; game.labels3d: the rooms' names there)
    this.on3dFail = on3dFail;
    this.on3dState = on3dState;
    this.detail3d = detail3d; // the 3D view's detail: 'auto', 2, 1 or 0
    this.view3d = null; // the 3D headquarters, while Graphics is 3D (and it's ready)
    this.building3d = null; // the 3D headquarters while it's being built
    this.load3d = 0; // how far that is (0..1)
    this.losses3d = []; // when the 3D view lost the graphics card lately
    this.ctx = themed(canvas.getContext('2d'));
    this.onSelect = onSelect;
    this.onPoint = onPoint;
    this.renderer = new Renderer();
    this.residents = new Map();
    this.reserved = new Map(); // spot -> resident id
    this.selected = null;
    this.followId = null;
    this.labels = {};
    this.chatLines = [];
    this.world = { aiState: 'none', loaded: false, hoard: 0.4, lightTheme: false };
    this.unread = {}; // agent id -> results the user hasn't opened yet
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.camTarget = null;
    this.velocity = null;
    this.userMovedCamera = false;
    this.rightInset = 0;
    this.bottomInset = 0;
    this.topInset = 60;
    this.leftInset = 0;
    this.particles = [];
    this.floaters = []; // floating texts: { x, y, text, color, until, born }
    this.last = performance.now();
    this.time = 0;
    this.clock = { hour: 12, minute: 0, at: 0 };
    this.quality = QUALITIES.includes(quality) ? quality : 'high';
    this.renderer.quality = this.quality === '3d' ? 'high' : this.quality;
    this.frameTimes = []; // the time between the last frames drawn (ms), for the interface's Auto
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.loop();
    // Wait for the first snapshot: the office is built with its occupants.
  }

  // ---------- graphics ----------

  // '3d' | 'high' | 'low' | 'off'. Off stops drawing (and the loop) until another is set.
  setQuality(q) {
    const quality = QUALITIES.includes(q) ? q : 'high';
    if (quality === this.quality) {
      if (quality === '3d' && !this.view3d) this.start3d(); // (again, after it failed)
      return;
    }
    this.quality = quality;
    this.renderer.quality = quality === '3d' ? 'high' : quality;
    this.frameTimes = [];
    this.particles = [];
    if (quality === '3d') this.start3d();
    else this.stop3d();
    if (quality === 'off') return;
    this.resize();
    this.loop();
  }

  // The 3D headquarters: loaded the first time it's chosen (three.js is big)
  // and built a step at a time, the 2.5D hall in its place meanwhile; shown
  // only once it's whole. Choosing another setting while it builds lets it
  // go; choosing 3D again builds it again. Without WebGL 2 (or when it fails)
  // the 2.5D hall stays, at Medium, and on3dFail says why.
  async start3d() {
    if (this.view3d || this.loading3d || !this.canvas3d || !this.residents.size) return;
    this.loading3d = true;
    this.load3d = 0;
    // (the interface hears of it from the first step on: this may run while it's still making the game)
    queueMicrotask(() => this.on3dState?.());
    let view = null;
    let failed = null;
    try {
      const { World3D } = await import('./world3d.js');
      if (this.quality !== '3d') return;
      this.load3d = 0.1;
      this.on3dState?.();
      // laid out but not seen while it builds (CSS: data-loading3d)
      document.documentElement.dataset.loading3d = '';
      this.canvas3d.hidden = false;
      this.canvas3dUsed = true;
      view = new World3D(this.canvas3d, this, { labels: this.labelLayer3d, detail: this.detail3d, onLost: () => this.lost3d() });
      this.building3d = view;
      view.setInsets(this.rightInset, this.bottomInset, this.topInset, this.leftInset);
      const built = await view.build((f) => {
        this.load3d = 0.1 + f * 0.9;
        this.on3dState?.();
      });
      if (!built || this.quality !== '3d' || view.lost) return;
      this.view3d = view;
      view = null;
      this.labelLayer3d.hidden = false;
      if (this.followId) this.view3d.follow(this.followId);
      document.documentElement.dataset.view3d = '';
      this.frameTimes = [];
    } catch (err) {
      console.warn('The 3D headquarters could not start here:', err);
      failed = err?.message === 'webgl2' ? 'webgl2' : 'error';
    } finally {
      this.building3d = null;
      this.loading3d = false;
      delete document.documentElement.dataset.loading3d;
      // a view that didn't make it (let go, failed or lost on the way)
      if (view || (failed && this.canvas3dUsed && !this.view3d)) this.release3d(view);
      if (failed) this.fail3d(failed);
      else if (!this.view3d && this.quality === '3d' && !this.lostWaiting) queueMicrotask(() => this.start3d()); // chosen again meanwhile
      this.on3dState?.();
    }
  }

  // Lets go of a 3D view: its WebGL goes, and a canvas whose WebGL was let go
  // can't get another, so a fresh one takes its place.
  release3d(view) {
    try {
      view?.dispose();
    } catch {
      // (it's going anyway)
    }
    if (this.canvas3d && this.canvas3dUsed) {
      const fresh = this.canvas3d.cloneNode(false);
      this.canvas3d.replaceWith(fresh);
      this.canvas3d = fresh;
      this.canvas3dUsed = false;
    }
    if (this.canvas3d) this.canvas3d.hidden = true;
    if (this.labelLayer3d) this.labelLayer3d.hidden = true;
  }

  stop3d() {
    // one being built stops at its next step (start3d lets it go)
    if (this.building3d) this.building3d.cancelled = true;
    if (this.view3d) {
      const view = this.view3d;
      this.view3d = null;
      this.release3d(view);
    } else if (!this.loading3d) this.release3d(null);
    else if (this.labelLayer3d) this.labelLayer3d.hidden = true;
    delete document.documentElement.dataset.view3d;
    this.on3dState?.();
  }

  // The 3D view can't be had here: the 2.5D hall, at Medium.
  fail3d(reason) {
    if (this.quality !== '3d') return;
    this.quality = 'high';
    this.renderer.quality = 'high';
    this.resize();
    this.loop();
    this.on3dFail?.(reason);
  }

  // The browser took the graphics card away from the 3D view (a driver
  // reset, the PC waking up, too many 3D views open): the 2.5D hall for a
  // moment, then a fresh 3D view; the third time in a minute, the 2.5D hall stays.
  lost3d() {
    const now = performance.now();
    this.losses3d = this.losses3d.filter((at) => now - at < 60000);
    this.losses3d.push(now);
    console.warn('The 3D headquarters lost the graphics card; starting it again.');
    const again = this.quality === '3d' && this.losses3d.length < 3;
    this.lostWaiting = again; // (the interface shows it loading meanwhile)
    this.stop3d();
    if (this.quality !== '3d') return;
    if (!again) {
      this.fail3d('lost');
      return;
    }
    setTimeout(() => {
      this.lostWaiting = false;
      if (this.quality === '3d') this.start3d();
    }, 1500);
  }

  // The 3D view's detail ('auto', 2, 1 or 0), now and for the next one.
  setDetail3d(detail) {
    this.detail3d = detail;
    (this.view3d || this.building3d)?.setDetail(detail);
    this.frameTimes = [];
    this.on3dState?.();
  }

  // The 3D view's effects still on (2: all, 1: fewer, 0: none), or -1 without it.
  // The interface's Auto lowers the graphics only once they are all off.
  effects3d() {
    return this.view3d ? this.view3d.quality : -1;
  }

  loop() {
    if (this.looping || this.quality === 'off') return;
    this.looping = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // The screen pixels per CSS pixel the map is drawn at.
  pixelRatio() {
    return this.quality === 'high' || this.quality === '3d' ? pixelRatio() : 1;
  }

  // The median time between the frames drawn lately (ms), or 0 before there
  // are enough to tell (40; fewer for a glance). (High aims at the screen's rate, Low at LOW_FPS.)
  frameGap(enough = 40) {
    if (this.frameTimes.length < enough) return 0;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
  }

  // ---------- data from the interface ----------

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
    if (this.quality === '3d' && !this.view3d && !this.lostWaiting) this.start3d();
    const look = {};
    for (const a of agents) look[a.office] = { color: a.color, emoji: a.emoji, name: a.name };
    this.renderer.setLook({ office: (i) => look[i] || { color: '#888888', emoji: '⭐' } }, JSON.stringify(Object.entries(look).map(([k, v]) => [k, v.color, v.emoji])));
  }

  // The look changed (themes.js): the cached art is drawn again in it.
  restyle() {
    if (this.renderer.look) this.renderer.build();
  }

  // aiState: the local AI — ok (ready) | busy (starting, loading) | down | none (no model)
  // loaded: the team's model is in memory; hoard: 0..1, the treasury's gold (today's work)
  // lightTheme: the screens are in the light theme (the sky is a little lighter)
  setWorldState(state) {
    Object.assign(this.world, state);
  }

  // What an agent is doing right now, shown above it while it works:
  // { text, step, max, tps } (or null).
  setActivity(id, activity) {
    const r = this.residents.get(id);
    if (r) r.activity = activity && activity.text ? activity : null;
  }

  // Show or hide those activity labels.
  setBubbles(on) {
    this.bubbles = Boolean(on);
  }

  // Agents with new results carry a glowing scroll until the user looks.
  setUnread(counts) {
    this.unread = counts || {};
  }

  setStatus(id, status) {
    const r = this.residents.get(id);
    if (!r) return;
    const was = r.status;
    r.status = status;
    if (status === 'done' && was !== 'done') {
      r.emote = { icon: '🎉', until: this.time + 4 };
      this.burst(r, ['#ffd66b', '#fff2b0', r.data.color], 18);
      this.floatText(r, '+1 ⭐', '#ffd66b');
    }
    if (status === 'error' && was !== 'error') r.emote = { icon: '⚠️', until: this.time + 5 };
    const target = this.workSpot(r);
    if (target && r.spot !== target) this.goTo(r, target);
  }

  // Where a busy agent works: the desk, the forge when running your apps,
  // the library when studying, the war room while waiting for teammates,
  // the quest board when they need your answer.
  workSpot(r) {
    if (!WORKING.has(r.status)) return null;
    const free = (list) => list.find((s) => !this.reserved.has(s) || this.reserved.get(s) === r.id);
    if (r.status === 'asking') return r.spot?.tag === 'quest' ? r.spot : free(questSpots) || r.desk;
    if (r.status === 'running') return r.spot && anvilSpots.includes(r.spot) ? r.spot : free(anvilSpots) || r.desk;
    if (r.status === 'studying') return r.spot?.room === 'library' && r.spot.tag === 'read' ? r.spot : free(spots.filter((s) => s.tag === 'read')) || r.desk;
    if (r.status === 'waiting') {
      if (r.spot?.room === 'warroom') return r.spot;
      return free(spots.filter((s) => s.tag === 'present')) || free(spots.filter((s) => s.room === 'warroom')) || r.desk;
    }
    return r.desk;
  }

  setLabels(labels) {
    this.labels = labels;
  }

  setChatLines(lines) {
    this.chatLines = lines;
  }

  // Level-up: a jump of joy and a shower of stars.
  celebrate(id, text = '') {
    const r = this.residents.get(id);
    if (!r) return;
    r.emote = { icon: '⭐', until: this.time + 5, jump: true };
    this.burst(r, ['#ffd66b', '#ffffff', '#ffb347', r.data.color], 40);
    if (text) this.floatText(r, text, '#ffd66b', 3.5);
  }

  select(id) {
    this.selected = id;
    if (!id) this.followId = null;
  }

  follow(id) {
    this.followId = id;
    if (id) this.userMovedCamera = true;
    this.view3d?.follow(id);
  }

  focus(id) {
    if (this.view3d) return this.view3d.focus(id);
    const r = this.residents.get(id);
    if (!r) return;
    const [wx, wy] = iso(r.x, r.y, 30);
    const { x, y } = this.viewCenter();
    const zoom = Math.max(this.cam.zoom, 1.1);
    this.camTarget = { x: x - wx * zoom, y: y - wy * zoom, zoom };
    this.userMovedCamera = true;
  }

  // The parts of the screen covered by the interface (the map fits between them).
  setInsets(right, bottom, top = 60, left = 0) {
    this.rightInset = right;
    this.bottomInset = bottom;
    this.topInset = top;
    this.leftInset = left;
    (this.view3d || this.building3d)?.setInsets(right, bottom, top, left);
    if (!this.userMovedCamera) this.fit();
  }

  viewSize() {
    return { w: this.canvas.clientWidth - this.rightInset - this.leftInset, h: this.canvas.clientHeight - this.bottomInset };
  }

  // The middle of the uncovered part of the screen.
  viewCenter() {
    const { w, h } = this.viewSize();
    return { x: this.leftInset + w / 2, y: this.topInset + (h - this.topInset) / 2 };
  }

  resize() {
    const dpr = this.pixelRatio();
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    if (!this.userMovedCamera) this.fit();
  }

  fit() {
    const b = worldBounds();
    const { w, h } = this.viewSize();
    const top = Math.min(this.topInset, h * 0.4);
    const zoom = Math.min((w - 24) / (b.maxX - b.minX), (h - top - 20) / (b.maxY - b.minY));
    this.cam.zoom = Math.max(0.2, Math.min(2.2, zoom));
    this.cam.x = this.leftInset + w / 2 - ((b.minX + b.maxX) / 2) * this.cam.zoom;
    this.cam.y = top + (h - top) / 2 - ((b.minY + b.maxY) / 2) * this.cam.zoom;
    this.camTarget = null;
  }

  // ---------- behaviour ----------

  goTo(r, spot) {
    if (r.spot && this.reserved.get(r.spot) === r.id) this.reserved.delete(r.spot);
    // (in 3D: straight where one can, round the furniture where it really stands)
    let path = this.view3d ? walkPath(r.x, r.y, spot.x, spot.y) : null;
    if (!path) {
      path = findPath(r.x, r.y, spot.x, spot.y);
      if (!path) return false;
      path.shift(); // drop the tile we're on
      if (path.length) path[path.length - 1] = { x: spot.x, y: spot.y };
      else path.push({ x: spot.x, y: spot.y });
    }
    r.path = path;
    r.spot = spot;
    r.pose = 'stand';
    r.z = 0;
    if (spot !== r.desk && spot !== r.bed) this.reserved.set(spot, r.id);
    return true;
  }

  resting(r) {
    return Boolean(r.data.brain?.paused) && !WORKING.has(r.status);
  }

  // ---------- what the user asks of them in the world (the 3D headquarters' cards) ----------

  // Someone who can be sent about: not at work, and not resting because the user said so.
  isFree(id) {
    const r = this.residents.get(id);
    return Boolean(r) && !WORKING.has(r.status) && !this.resting(r);
  }

  // Sends someone to a spot of the plan, or to any point of the floor ({ x, y,
  // turn }: which way to face there, in radians), to stay for a while.
  send(id, to, seconds = 60) {
    const r = this.residents.get(id);
    if (!r || !this.isFree(id)) return false;
    const spot = to.pose ? to : { x: to.x, y: to.y, z: 0, pose: 'stand', face: 'down', turn: to.turn, room: roomOf(Math.floor(to.x), Math.floor(to.y))?.id, tag: 'called', onTop: false };
    if (spot !== r.desk && spot !== r.bed && this.reserved.has(spot) && this.reserved.get(spot) !== r.id) return false;
    if (!this.goTo(r, spot)) return false;
    r.stay = seconds;
    r.speech = null;
    return true;
  }

  // The free spots with a tag ('couch', 'war'…), the nearest to a point first.
  freeSpots(tag, x = 18, y = 11) {
    return spots.filter((s) => s.tag === tag && !this.reserved.has(s)).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  }

  // Everyone who's free comes to the spots with a tag (most: how many at most). Who came.
  gather(tag, most = 99, seconds = 80) {
    const came = [];
    const left = this.freeSpots(tag);
    const team = [...this.residents.values()].filter((r) => this.isFree(r.id) && r.spot?.tag !== tag);
    // (the nearest seat for the nearest person: they don't all cross the house)
    while (left.length && team.length && came.length < most) {
      let best = null;
      for (const r of team) for (const s of left) {
        const d = Math.hypot(r.x - s.x, r.y - s.y);
        if (!best || d < best.d) best = { d, r, s };
      }
      team.splice(team.indexOf(best.r), 1);
      left.splice(left.indexOf(best.s), 1);
      if (this.send(best.r.id, best.s, seconds)) came.push(best.r.id);
    }
    return came;
  }

  // Someone says a line (in a bubble over their head).
  say(id, text, seconds = 3.2) {
    const r = this.residents.get(id);
    if (!r || !text) return;
    r.speech = { text, until: this.time + seconds };
    r.speechFrom = 0;
  }

  pickIdleSpot(r) {
    if (this.resting(r)) return r.bed;
    const hour = this.clock.hour;
    if (hour >= 1 && hour < 6 && Math.random() < 0.75) return r.bed;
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
    if (choice === 'bed') return r.bed;
    // Ledger likes counting the gold; Nova likes the library
    const favourite = { ledger: 'treasury', nova: 'library', byte: 'forge', sage: 'warroom' }[r.id];
    if (favourite && Math.random() < 0.25) choice = favourite;
    const free = spots.filter((s) => s.room === choice && !this.reserved.has(s) && !['quest', 'anvil', 'tinker'].includes(s.tag));
    return free.length ? free[Math.floor(Math.random() * free.length)] : r.desk;
  }

  updateResident(r, dt) {
    if (r.path?.length) {
      const target = r.path[0];
      const dx = target.x - r.x;
      const dy = target.y - r.y;
      const dist = Math.hypot(dx, dy);
      const step = (this.view3d ? (WORKING.has(r.status) ? HURRY : WALK) * (0.94 + (r.index % 5) * 0.03) : SPEED) * dt;
      r.walk += dt * 11;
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
    if (this.resting(r) && r.spot !== r.bed) {
      this.goTo(r, r.bed);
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
    r.front = s.face !== 'up' && s.face !== 'left';
    r.dir = s.face === 'left' || s.face === 'up' ? -1 : 1;
    if (s.face === 'right') {
      r.front = true;
      r.dir = 1;
    }
    r.walk = 0;
    const sleeping = s.pose === 'sleep';
    r.dwellUntil = this.time + (r.stay || (sleeping ? 40 + Math.random() * 40 : 8 + Math.random() * 14));
    r.stay = 0;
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

  atWork(r) {
    return WORKING.has(r.status) && !r.path?.length && r.spot === this.workSpot(r);
  }

  // ---------- particles ----------

  spawn(p) {
    if (this.particles.length < MAX_PARTICLES) this.particles.push(p);
  }

  burst(r, colors, n) {
    if (this.view3d) return this.view3d.celebrate(r.id, colors, n);
    const [px, py] = iso(r.x, r.y, r.z + 40);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 30 + Math.random() * 70;
      this.spawn({ kind: 'star', x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, g: 90, life: 1.2 + Math.random() * 0.6, max: 1.8, size: 2 + Math.random() * 2, color: colors[i % colors.length] });
    }
  }

  floatText(r, text, color, seconds = 2.2) {
    this.floaters.push({ id: r.id, text, color, born: this.time, until: this.time + seconds });
  }

  emit(dt) {
    if (this.quality !== 'high') return;
    const vis = this.visibleWorld();
    const inView = (x, y) => x > vis.x0 - 40 && x < vis.x1 + 40 && y > vis.y0 - 80 && y < vis.y1 + 40;
    for (const it of fires) {
      const big = it.kind !== 'candelabra';
      if (!big || Math.random() > dt * (it.kind === 'fireplace' || it.kind === 'furnace' ? 6 : 2.2)) continue;
      const cx = it.kind === 'fireplace' ? it.x + it.w + 0.15 : it.kind === 'furnace' ? it.x + it.w + 0.1 : it.x + it.w / 2;
      const cy = it.y + it.d / 2;
      const [x, y] = iso(cx, cy, it.kind === 'brazier' ? 30 : it.kind === 'cauldron' ? 6 : 14);
      if (!inView(x, y)) continue;
      this.spawn({ kind: 'ember', x: x + (Math.random() - 0.5) * 10, y, vx: (Math.random() - 0.5) * 12, vy: -25 - Math.random() * 30, g: -4, life: 1.2 + Math.random(), max: 2.2, size: 1 + Math.random() * 1.4, color: Math.random() < 0.5 ? '#ffb347' : '#ff7a2a' });
      if (it.kind === 'cauldron' || it.kind === 'furnace') {
        const [sx, sy] = it.kind === 'furnace' ? iso(it.x + 0.75, it.y + 0.85, it.h) : iso(cx, cy, 26);
        this.spawn({ kind: 'smoke', x: sx + (Math.random() - 0.5) * 6, y: sy, vx: (Math.random() - 0.5) * 6 + 4, vy: -14 - Math.random() * 8, g: 0, life: 2.4 + Math.random(), max: 3.4, size: 4 + Math.random() * 3, color: it.kind === 'cauldron' ? '#cfe8c8' : '#8a8580' });
      }
    }
    for (const r of this.residents.values()) {
      r.fx -= dt;
      if (r.fx > 0) continue;
      const working = this.atWork(r);
      if (r.pose === 'sleep' && !r.path?.length) {
        const [x, y] = iso(r.x, r.y, r.z + 26);
        this.spawn({ kind: 'z', x: x + 6, y, vx: 6, vy: -12, g: 0, life: 2.4, max: 2.4, size: 9, color: '#dfe7ff' });
        r.fx = 1.6;
      } else if (working && r.spot === r.desk && desks[r.data.office]) {
        const d = desks[r.data.office];
        const [x, y] = iso(d.x + d.w * 0.62, d.y + 0.28, 42);
        for (let k = 0; k < 2; k++) this.spawn({ kind: 'spark', x: x + (Math.random() - 0.5) * 12, y: y + (Math.random() - 0.5) * 8, vx: (Math.random() - 0.5) * 10, vy: -12 - Math.random() * 14, g: 0, life: 0.9 + Math.random() * 0.6, max: 1.5, size: 1.2 + Math.random(), color: r.data.color });
        r.fx = 0.18;
      } else if (working && r.status === 'running' && anvil && r.spot?.tag === 'anvil') {
        const [x, y] = iso(anvil.x + anvil.w / 2, anvil.y + anvil.d / 2, 22);
        for (let k = 0; k < 8; k++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
          const v = 40 + Math.random() * 60;
          this.spawn({ kind: 'ember', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 160, life: 0.5 + Math.random() * 0.4, max: 0.9, size: 1.2, color: '#ffd27a' });
        }
        r.fx = 0.7;
      } else if (working && r.status === 'studying') {
        const [x, y] = iso(r.x, r.y - 0.4, r.z + 36);
        this.spawn({ kind: 'spark', x: x + (Math.random() - 0.5) * 16, y, vx: 0, vy: -10, g: 0, life: 1.2, max: 1.2, size: 1.4, color: '#a8f0a0' });
        r.fx = 0.3;
      } else r.fx = 0.5;
    }
  }

  // What floats in the air in some looks (themes.js particles): sparkles,
  // drifting dust, rising bits of light. (Rain falls on the screen: drawWeather.)
  emitAmbient(dt) {
    if (this.quality !== 'high') return;
    const kind = currentTheme().particles;
    if (!kind || kind === 'rain') return;
    const rate = kind === 'bits' ? 7 : kind === 'dust' ? 5 : 6;
    let n = rate * dt;
    const vis = this.visibleWorld();
    while (n > 0) {
      if (Math.random() > n) break;
      n -= 1;
      const x = vis.x0 + Math.random() * (vis.x1 - vis.x0);
      const y = vis.y0 + Math.random() * (vis.y1 - vis.y0);
      if (kind === 'sparkles') this.spawn({ kind: 'sparkle', x, y, vx: (Math.random() - 0.5) * 6, vy: -5 - Math.random() * 6, g: 0, life: 2.2 + Math.random() * 1.6, max: 3.8, size: 1.6 + Math.random() * 2, color: ['#ffc4dd', '#fff09a', '#bff2d6', '#d6c6ff', '#ffffff'][Math.floor(Math.random() * 5)] });
      else if (kind === 'dust') this.spawn({ kind: 'mote', x, y, vx: (Math.random() - 0.5) * 8, vy: (Math.random() - 0.5) * 5, g: 0, life: 4 + Math.random() * 3, max: 7, size: 0.8 + Math.random() * 1.2, color: Math.random() < 0.7 ? '#9fd8ff' : '#ffc08a' });
      else if (kind === 'bits') this.spawn({ kind: 'bit', x, y, vx: 0, vy: -10 - Math.random() * 10, g: 0, life: 2 + Math.random() * 1.5, max: 3.5, size: 5 + Math.random() * 3, color: '#7ff0ff', text: Math.random() < 0.5 ? '0' : '1' });
    }
  }

  // Rain on the screen (the cyberpunk look's wet neon night).
  drawWeather(ctx, dpr) {
    if (currentTheme().particles !== 'rain' || this.quality !== 'high') {
      this.rain = null;
      return;
    }
    const w = this.canvas.width;
    const h = this.canvas.height;
    const count = Math.round(Math.min(260, (w * h) / (9000 * dpr * dpr)));
    if (!this.rain || this.rain.length !== count) this.rain = Array.from({ length: count }, () => ({ x: Math.random() * w, y: Math.random() * h, len: (10 + Math.random() * 16) * dpr, speed: (500 + Math.random() * 400) * dpr }));
    const dt = this.dt || 0.016;
    const raw = ctx.raw || ctx;
    raw.save();
    raw.setTransform(1, 0, 0, 1, 0, 0);
    raw.strokeStyle = 'rgba(160,225,255,0.3)';
    raw.lineWidth = dpr;
    raw.beginPath();
    for (const d of this.rain) {
      d.y += d.speed * dt;
      d.x -= d.speed * dt * 0.18;
      if (d.y > h + d.len) {
        d.y = -d.len;
        d.x = Math.random() * (w + h * 0.2);
      }
      raw.moveTo(d.x, d.y);
      raw.lineTo(d.x + d.len * 0.18, d.y - d.len);
    }
    raw.stroke();
    raw.restore();
  }

  // Lines across the screen, as on an old monitor or a hologram's projection.
  drawScanlines(ctx, dpr) {
    const raw = ctx.raw || ctx;
    const step = Math.max(2, Math.round(3 * dpr));
    if (!this.scanPattern || this.scanStep !== step) {
      const c = document.createElement('canvas');
      c.width = 4;
      c.height = step;
      const g = c.getContext('2d');
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(0, 0, 4, Math.max(1, Math.round(dpr)));
      this.scanPattern = raw.createPattern(c, 'repeat');
      this.scanStep = step;
    }
    raw.save();
    raw.setTransform(1, 0, 0, 1, 0, 0);
    raw.fillStyle = this.scanPattern;
    raw.fillRect(0, 0, this.canvas.width, this.canvas.height);
    // now and then a faint band rolls down the screen
    const y = ((this.time * 70) % (this.canvas.height + 400)) - 200;
    const g = raw.createLinearGradient(0, y - 80, 0, y + 80);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.025)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    raw.fillStyle = g;
    raw.fillRect(0, y - 80, this.canvas.width, 160);
    raw.restore();
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.g || 0) * dt;
      if (p.kind === 'smoke') {
        p.size += dt * 4;
        p.vx *= 0.99;
      }
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    this.floaters = this.floaters.filter((f) => f.until > this.time);
  }

  drawParticles(ctx) {
    ctx.save();
    for (const p of this.particles) {
      const a = Math.max(0, Math.min(1, p.life / p.max));
      if (p.kind === 'smoke') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = hexA(p.color, a * 0.22);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'z') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = hexA(p.color, a);
        ctx.font = `700 ${p.size * (1.2 - a * 0.4)}px Georgia, serif`;
        ctx.fillText('z', p.x, p.y);
      } else if (p.kind === 'sparkle') {
        // a little four-pointed twinkle that fades in and out
        const s = p.size * (0.6 + 0.4 * Math.sin((1 - a) * Math.PI));
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = hexA(p.color, Math.sin(a * Math.PI) * 0.95);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - s * 2);
        ctx.quadraticCurveTo(p.x, p.y, p.x + s * 2, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + s * 2);
        ctx.quadraticCurveTo(p.x, p.y, p.x - s * 2, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - s * 2);
        ctx.fill();
      } else if (p.kind === 'bit') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = hexA(p.color, Math.sin(a * Math.PI) * 0.7);
        ctx.font = `600 ${p.size}px ui-monospace, Menlo, Consolas, monospace`;
        ctx.fillText(p.text, p.x, p.y);
      } else {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = hexA(p.color, a);
        if (p.kind === 'star') {
          const s = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - s * 1.8);
          ctx.lineTo(p.x + s * 0.5, p.y - s * 0.5);
          ctx.lineTo(p.x + s * 1.8, p.y);
          ctx.lineTo(p.x + s * 0.5, p.y + s * 0.5);
          ctx.lineTo(p.x, p.y + s * 1.8);
          ctx.lineTo(p.x - s * 0.5, p.y + s * 0.5);
          ctx.lineTo(p.x - s * 1.8, p.y);
          ctx.lineTo(p.x - s * 0.5, p.y - s * 0.5);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  // ---------- drawing ----------

  residentPose(r) {
    if (r.path?.length) return 'walk';
    return r.pose;
  }

  drawResident(ctx, r) {
    const [px, py] = iso(r.x, r.y, r.z);
    const walking = Boolean(r.path?.length);
    const jumping = r.emote?.jump && r.emote.until > this.time;
    const bob = walking ? Math.abs(Math.sin(r.walk)) * 1.8 : jumping ? Math.abs(Math.sin(this.time * 9)) * 7 : 0;
    const [gx, gy] = iso(r.x, r.y, 0);
    // a soft shadow (smaller while jumping), and a magic circle under the selected agent
    softShadow(ctx, gx, gy, jumping ? 10 : 13, jumping ? 5 : 6.5, jumping ? 0.3 : 0.42);
    if (this.selected === r.id) {
      const [cr, cg, cb] = parse(r.data.color);
      ctx.save();
      ctx.translate(gx, gy);
      ctx.scale(1, 0.5);
      ctx.rotate(this.time * 0.8);
      ctx.strokeStyle = `rgba(${cr},${cg},${cb},0.9)`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ctx.fillStyle = `rgba(${cr},${cg},${cb},0.9)`;
        ctx.fillRect(Math.cos(a) * 23.5 - 1.5, Math.sin(a) * 23.5 - 1.5, 3, 3);
      }
      ctx.restore();
    }
    const mood = r.status === 'done' || r.spot?.tag === 'chat' || r.speech?.until > this.time ? 'happy' : r.status === 'error' ? 'worried' : (this.time + r.index * 1.7) % 4.2 < 0.13 ? 'blink' : '';
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(CHAR_SCALE, CHAR_SCALE);
    inMode(ctx, 'chars', () => drawCharacter(ctx, { ...r.data, skin: r.skin, index: r.index }, {
      x: 0, y: 0, pose: this.residentPose(r), front: r.front, dir: r.dir, walk: r.walk, t: this.time, working: this.atWork(r), mood, bob,
    }));
    ctx.restore();
  }

  // Name plates, status icons, speech and quest markers, at a fixed size on screen.
  drawOverlays(ctx) {
    const dpr = this.pixelRatio();
    const { zoom, x: cx, y: cy } = this.cam;
    const k = Math.max(0.8, Math.min(1.15, 0.7 + zoom * 0.45));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const residents = [...this.residents.values()].sort((a, b) => a.x + a.y - (b.x + b.y));
    const plates = [];
    for (const r of residents) {
      const sleeping = r.pose === 'sleep' && !r.path?.length;
      const [wx, wy] = iso(r.x, r.y, r.z + (sleeping ? 22 : 58 * CHAR_SCALE));
      const sx = wx * zoom + cx;
      const sy = wy * zoom + cy;
      if (sx < -80 || sy < -80 || sx > this.canvas.clientWidth + 80 || sy > this.canvas.clientHeight + 80) continue;
      const level = levelOf(r.data.stats?.done);
      ctx.font = `700 ${Math.round(10.5 * k)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      const lw = level > 1 ? 18 * k : 0;
      const pw = ctx.measureText(r.data.name).width + 12 * k + lw;
      const ph = 15 * k;
      plates.push({ r, sx, sy, pw, ph, lw, level, top: sy - ph - 6 * k });
    }
    // Name plates of agents standing close together would cover each other:
    // the lowest one on screen keeps its place and the others stack above it
    // (eased, so they don't jump around while agents walk past each other).
    const placed = [];
    for (const p of [...plates].sort((a, b) => b.top - a.top)) {
      let top = p.top;
      for (let tries = 0; tries < 6; tries++) {
        const hit = placed.find((q) => Math.abs(q.sx - p.sx) < (q.pw + p.pw) / 2 + 2 && top < q.target + q.ph + 2 && top + p.ph > q.target - 2);
        if (!hit) break;
        top = hit.target - p.ph - 3;
      }
      p.target = top;
      placed.push(p);
      const lift = p.top - top;
      p.r.lift = p.r.lift === undefined ? lift : p.r.lift + (lift - p.r.lift) * 0.2;
    }
    // the selected agent's plate goes on top
    plates.sort((a, b) => (a.r.id === this.selected) - (b.r.id === this.selected));
    for (const { r, sx, pw, ph, lw, level, top: natural } of plates) {
      const selected = this.selected === r.id;
      const top = natural - r.lift;
      if (r.lift > 4) {
        // a thin line down to the agent this plate belongs to
        ctx.strokeStyle = 'rgba(214,170,74,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx, top + ph);
        ctx.lineTo(sx, natural + ph + 2 * k);
        ctx.stroke();
      }
      // name plate with the level
      ctx.font = `700 ${Math.round(10.5 * k)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = selected ? r.data.color : 'rgba(18,13,10,0.82)';
      roundRect(ctx, sx - pw / 2, top, pw, ph, 4 * k);
      ctx.fill();
      ctx.strokeStyle = selected ? '#fff3c4' : 'rgba(214,170,74,0.75)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#fbf3df';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.data.name, sx - pw / 2 + 6 * k, top + ph / 2 + 0.5);
      if (level > 1) {
        ctx.fillStyle = '#ffd66b';
        ctx.font = `800 ${Math.round(9 * k)}px system-ui, sans-serif`;
        ctx.fillText(`★${level}`, sx + pw / 2 - lw - 2 * k, top + ph / 2 + 0.5);
      }
      // the yellow "!" of an agent who needs you
      if (r.status === 'asking') {
        const by = top - 14 * k - Math.abs(Math.sin(this.time * 4)) * 6 * k;
        glow(ctx, sx, by, 18 * k, [255, 200, 60], 0.55);
        ctx.font = `900 ${Math.round(24 * k)}px Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#3a2200';
        ctx.fillText('!', sx + 1.5, by + 1.5);
        ctx.fillStyle = '#ffd84a';
        ctx.fillText('!', sx, by);
        continue;
      }
      // a gold scroll on the left of the plate: results waiting for the user
      const fresh = this.unread[r.id] || 0;
      if (fresh) {
        const ux = sx - pw / 2 - 13 * k;
        const uy = top + ph / 2 - 12 * k - Math.abs(Math.sin(this.time * 2.4 + r.index)) * 3 * k;
        glow(ctx, ux, uy, 16 * k, [255, 205, 80], 0.45 + Math.sin(this.time * 3) * 0.12);
        ctx.fillStyle = '#ffe08a';
        ctx.beginPath();
        ctx.arc(ux, uy, 10.5 * k, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#9a7020';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.font = `${Math.round(12 * k)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#000';
        ctx.fillText('📜', ux, uy + 1);
        if (fresh > 1) {
          ctx.fillStyle = '#962818';
          ctx.beginPath();
          ctx.arc(ux - 8 * k, uy - 8 * k, 6.5 * k, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fff3dc';
          ctx.font = `800 ${Math.round(8.5 * k)}px system-ui, sans-serif`;
          ctx.fillText(String(Math.min(fresh, 9)), ux - 8 * k, uy - 7.5 * k);
        }
      }
      // status bubble
      let icon = STATUS_ICON[r.status];
      let faded = false;
      if (r.emote && r.emote.until > this.time) icon = r.emote.icon;
      else if (!icon && !r.path?.length && r.spot && SPOT_ICON[r.spot.tag]) {
        icon = SPOT_ICON[r.spot.tag];
        faded = true;
      }
      let speechBottom = top - 4 * k;
      if (icon) {
        const bx = sx + pw / 2 + 4 * k;
        const by = top + ph / 2 - 12 * k + Math.sin(this.time * 3 + r.index) * 1.5;
        ctx.globalAlpha = faded ? 0.78 : 1;
        ctx.fillStyle = 'rgba(250,244,228,0.96)';
        ctx.beginPath();
        ctx.arc(bx, by, 10.5 * k, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120,85,30,0.8)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = `${Math.round(12 * k)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000';
        ctx.fillText(icon, bx, by + 1);
        ctx.globalAlpha = 1;
        speechBottom = top - 8 * k;
      }
      if (this.bubbles !== false && r.activity && ACTIVE.has(r.status)) this.drawActivity(ctx, sx, speechBottom, r, k);
      else if (r.speech && r.speech.until > this.time && !(r.speechFrom > this.time)) this.drawSpeech(ctx, sx, speechBottom, r.speech.text, k);
    }
    // floating texts (+1 ⭐, LEVEL UP)
    for (const f of this.floaters) {
      const r = this.residents.get(f.id);
      if (!r) continue;
      const age = this.time - f.born;
      const [wx, wy] = iso(r.x, r.y, r.z + 80 + age * 18);
      const alpha = Math.min(1, (f.until - this.time) / 0.6);
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${Math.round(14 * k)}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(30,18,6,0.9)';
      ctx.fillText(f.text, wx * zoom + cx + 1.5, wy * zoom + cy + 1.5);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, wx * zoom + cx, wy * zoom + cy);
      ctx.globalAlpha = 1;
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  // A small dark label: what the agent is doing (its search, the page it
  // reads, what it writes), with a bar for the steps it has used.
  drawActivity(ctx, x, bottom, r, k) {
    const a = r.activity;
    const icon = STATUS_ICON[r.status] || '⚙️';
    const extra = a.tps ? ` · ${Math.round(a.tps)} t/s` : '';
    const font = `600 ${Math.round(10 * k)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.font = font;
    const full = `${icon} ${a.text}`;
    const maxW = 200 * k;
    // measured once for each text and size, not on every frame
    const key = `${font}|${Math.round(maxW)}|${full}|${extra}`;
    if (r.activityKey !== key) {
      const tail = ctx.measureText(extra).width;
      const chars = Array.from(full); // whole characters: an emoji isn't cut in half
      let shown = full;
      while (chars.length > 6 && ctx.measureText(shown).width + tail > maxW - 16 * k) {
        chars.splice(-2);
        shown = `${chars.join('').trimEnd()}…`;
      }
      r.activityKey = key;
      r.activityLabel = shown + extra;
      r.activityWidth = Math.min(maxW, ctx.measureText(r.activityLabel).width + 16 * k);
    }
    const label = r.activityLabel;
    const w = r.activityWidth;
    const h = 20 * k;
    const left = x - w / 2;
    const top = bottom - h - 3 * k;
    ctx.fillStyle = 'rgba(10,13,22,0.9)';
    roundRect(ctx, left, top, w, h, 7 * k);
    ctx.fill();
    ctx.strokeStyle = r.data.color || 'rgba(61,219,208,0.8)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // the pointer down to the agent
    ctx.fillStyle = 'rgba(10,13,22,0.9)';
    ctx.beginPath();
    ctx.moveTo(x - 4, top + h - 0.5);
    ctx.lineTo(x, top + h + 4.5);
    ctx.lineTo(x + 4, top + h - 0.5);
    ctx.fill();
    // steps used, as a thin bar along the bottom
    if (a.max > 0 && a.step > 0) {
      const pct = Math.max(0.04, Math.min(1, a.step / a.max));
      ctx.fillStyle = 'rgba(61,219,208,0.85)';
      roundRect(ctx, left + 4 * k, top + h - 3.2 * k, (w - 8 * k) * pct, 1.8 * k, 1 * k);
      ctx.fill();
    }
    ctx.fillStyle = '#eef2fb';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, top + h / 2 - 0.5);
  }

  drawSpeech(ctx, x, bottom, text, k) {
    ctx.font = `500 ${Math.round(10 * k)}px system-ui, sans-serif`;
    const w = Math.min(150 * k, ctx.measureText(text).width + 14 * k);
    const h = 18 * k;
    ctx.fillStyle = 'rgba(250,244,228,0.97)';
    roundRect(ctx, x - w / 2, bottom - h, w, h, 8 * k);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,85,30,0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 4, bottom - 0.5);
    ctx.lineTo(x, bottom + 5);
    ctx.lineTo(x + 4, bottom - 0.5);
    ctx.fill();
    ctx.fillStyle = '#2a1d10';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let shown = text;
    while (ctx.measureText(shown).width > w - 12 * k && shown.length > 4) shown = shown.slice(0, -2);
    ctx.fillText(shown === text ? text : `${shown.trimEnd()}…`, x, bottom - h / 2 + 0.5);
  }

  // ---------- the scene ----------

  updateClock() {
    if (this.time - this.clock.at < 1) return;
    const now = new Date();
    this.clock = { hour: now.getHours(), minute: now.getMinutes(), at: this.time };
  }

  scene() {
    const { hour, minute } = this.clock;
    const t = hour + minute / 60;
    // it's a dungeon: always dim, darker at night
    const daylight = t >= 7 && t < 18 ? 1 : t >= 5.5 && t < 7 ? (t - 5.5) / 1.5 : t >= 18 && t < 20 ? (20 - t) / 2 : 0;
    const workingOffices = new Set();
    let workingCount = 0;
    let asking = false;
    let forgeBusy = false;
    for (const r of this.residents.values()) {
      if (!this.atWork(r)) continue;
      workingCount++;
      if (r.spot === r.desk) workingOffices.add(r.data.office);
      if (r.status === 'asking') asking = true;
      if (r.status === 'running') forgeBusy = true;
    }
    return {
      time: this.time, hour, minute, daylight, darkness: (0.7 - daylight * 0.22) * currentTheme().dark,
      workingOffices, workingCount, asking, forgeBusy,
      aiState: this.world.aiState,
      // the AI core: the local AI's state, how many agents it serves, and whether its model is loaded
      ai: { state: this.world.aiState, working: workingCount, loaded: Boolean(this.world.loaded) },
      hoard: this.world.hoard ?? 1,
      lightTheme: Boolean(this.world.lightTheme),
      look: this.renderer.look,
    };
  }

  liveLights(scene) {
    const out = [];
    for (const r of this.residents.values()) {
      const selected = this.selected === r.id;
      out.push({ x: r.x, y: r.y, z: 20, r: selected ? 2.2 : 1.4, color: [255, 220, 170], strength: selected ? 0.8 : 0.5 });
      if (scene.workingOffices.has(r.data.office) && desks[r.data.office]) {
        const d = desks[r.data.office];
        out.push({ x: d.x + d.w * 0.62, y: d.y + 0.4, z: 40, r: 2.4, color: parse(r.data.color), strength: 0.9, flicker: 0.1 });
      }
    }
    if (scene.daylight > 0) {
      for (const d of [{ wall: 'north', at: 1 }, { wall: 'north', at: 7 }, { wall: 'north', at: 13 }, { wall: 'north', at: 19 }, { wall: 'north', at: 25 }, { wall: 'north', at: 31 }, { wall: 'west', at: 3 }, { wall: 'west', at: 17 }]) {
        const [x, y] = d.wall === 'north' ? [d.at + 0.9, 1.4] : [1.4, d.at + 0.9];
        out.push({ x, y, z: 0, r: 2.2, color: [200, 215, 255], strength: 0.55 * scene.daylight });
      }
    }
    return out;
  }

  visibleWorld() {
    const { zoom, x, y } = this.cam;
    return { x0: -x / zoom, y0: -y / zoom, x1: (this.canvas.clientWidth - x) / zoom, y1: (this.canvas.clientHeight - y) / zoom };
  }

  // ---------- loop ----------

  frame(now) {
    if (this.quality === 'off') {
      this.looping = false;
      return;
    }
    requestAnimationFrame((t) => this.frame(t));
    if (document.hidden) {
      this.last = now;
      this.frameTimes = [];
      return;
    }
    // Low: a frame every 1/LOW_FPS s (the others are skipped, nothing is drawn)
    const low = this.quality === 'low';
    if (low && now - this.last < 1000 / LOW_FPS - 4) return;
    const gap = now - this.last;
    const dt = Math.min(low ? 0.15 : 0.05, gap / 1000);
    this.last = now;
    this.time += dt;
    this.updateClock();
    for (const r of this.residents.values()) this.updateResident(r, dt);
    this.dt = dt;
    if (this.view3d) {
      this.view3d.render(dt);
    } else {
      this.updateCamera(dt);
      this.emit(dt);
      this.emitAmbient(dt);
      this.updateParticles(dt);
      this.draw();
    }
    if (this.minimap && this.time - (this.minimapAt || 0) > (low ? 1 : 0.25)) this.drawMinimap();
    this.frameTimes.push(gap);
    if (this.frameTimes.length > 90) this.frameTimes.shift();
  }

  updateCamera(dt) {
    if (this.followId) {
      const r = this.residents.get(this.followId);
      if (r) {
        const [wx, wy] = iso(r.x, r.y, 30);
        const { x, y } = this.viewCenter();
        this.camTarget = { x: x - wx * this.cam.zoom, y: y - wy * this.cam.zoom, zoom: this.cam.zoom };
      }
    }
    if (this.camTarget) {
      const a = Math.min(1, dt * 7);
      const t = this.camTarget;
      this.cam.x += (t.x - this.cam.x) * a;
      this.cam.y += (t.y - this.cam.y) * a;
      this.cam.zoom += (t.zoom - this.cam.zoom) * a;
      if (!this.followId && Math.abs(t.x - this.cam.x) < 0.5 && Math.abs(t.y - this.cam.y) < 0.5 && Math.abs(t.zoom - this.cam.zoom) < 0.002) this.camTarget = null;
    } else if (this.velocity) {
      this.cam.x += this.velocity.x * dt;
      this.cam.y += this.velocity.y * dt;
      this.velocity.x *= Math.pow(0.03, dt);
      this.velocity.y *= Math.pow(0.03, dt);
      if (Math.hypot(this.velocity.x, this.velocity.y) < 5) this.velocity = null;
    }
  }

  draw() {
    const th = currentTheme();
    const fx = th.render || {};
    const main = this.ctx;
    const high = this.quality === 'high';
    const screenDpr = this.pixelRatio();
    // The pixel look draws the scene on a small canvas (one of its pixels is
    // fx.pixel pixels on screen) and blows it up without smoothing.
    let ctx = main;
    let dpr = screenDpr;
    let width = this.canvas.width;
    let height = this.canvas.height;
    if (fx.pixel) {
      const lw = Math.max(1, Math.ceil(this.canvas.clientWidth / fx.pixel));
      const lh = Math.max(1, Math.ceil(this.canvas.clientHeight / fx.pixel));
      if (!this.low || this.low.width !== lw || this.low.height !== lh) {
        this.low = document.createElement('canvas');
        this.low.width = lw;
        this.low.height = lh;
        this.lowCtx = themed(this.low.getContext('2d', { willReadFrequently: true }));
      }
      ctx = this.lowCtx;
      dpr = 1 / fx.pixel;
      width = lw;
      height = lh;
    } else if (this.low) {
      this.low = null;
      this.lowCtx = null;
    }
    const scene = this.scene();
    const residents = [...this.residents.values()];
    const agents = residents.map((r) => {
      const [px, py] = iso(r.x, r.y, r.z);
      const sleeping = r.pose === 'sleep' && !r.path?.length;
      return {
        foot: [r.x, r.y],
        onTop: !r.path?.length && Boolean(r.spot?.onTop),
        bounds: { x0: px - 34, x1: px + 34, y0: py - (sleeping ? 30 : 80), y1: py + 16 },
        draw: (c) => this.drawResident(c, r),
      };
    });
    this.renderer.draw(ctx, {
      cam: this.cam,
      dpr,
      width,
      height,
      pixel: Boolean(fx.pixel),
      scene,
      labels: this.labels,
      agents,
      lights: this.liveLights(scene),
    });
    // after the lighting: daylight beams and glowing particles, in world space
    // (light, not things: drawn as they are in every look)
    ctx.setTransform(this.cam.zoom * dpr, 0, 0, this.cam.zoom * dpr, this.cam.x * dpr, this.cam.y * dpr);
    plain(ctx, () => {
      if (high && (th.glow ?? 1) > 0) drawLightShafts(ctx, scene);
      // the AI core's rings, and its streams of light to every agent at work
      drawCoreRings(ctx, scene.ai, this.time);
      if (high) {
        drawStreams(ctx, scene.ai, this.time, residents.filter((r) => this.atWork(r) && r.status !== 'waiting').map((r) => ({
          point: iso(r.x, r.y, r.z + 40),
          color: r.data.color,
          tps: r.activity?.tps || 0,
          seed: r.index * 0.37,
        })));
        this.drawParticles(ctx);
      }
    });
    // the edges of the screen fade into the night
    if (high) drawVignette(ctx, width, height, th.vignette ?? (scene.lightTheme ? 0.35 : 0.55));
    if (fx.pixel) {
      // (the look's own colours: every pixel of every frame is looked at, so only on High)
      if (high && th.world?.palette) quantizeCanvas(this.low, th.world.palette);
      main.setTransform(1, 0, 0, 1, 0, 0);
      main.imageSmoothingEnabled = false;
      main.drawImage(this.low, 0, 0, width * fx.pixel * screenDpr, height * fx.pixel * screenDpr);
      main.imageSmoothingEnabled = true;
    }
    this.drawWeather(main, screenDpr);
    if (fx.scan && high) this.drawScanlines(main, screenDpr);
    // name plates and bubbles: in the screen's own colours, to stay readable
    inMode(main, 'ui', () => this.drawOverlays(main));
  }

  // ---------- minimap ----------

  attachMinimap(canvas) {
    this.minimap = canvas;
    const pick = (e) => {
      const rect = canvas.getBoundingClientRect();
      const m = this.minimapTransform();
      const wx = (e.clientX - rect.left - m.ox) / m.k;
      const wy = (e.clientY - rect.top - m.oy) / m.k;
      if (this.view3d) {
        const [gx, gy] = screenToGrid(wx, wy);
        this.view3d.lookAt(gx, gy);
        return;
      }
      const { x, y } = this.viewCenter();
      this.followId = null;
      this.camTarget = { x: x - wx * this.cam.zoom, y: y - wy * this.cam.zoom, zoom: this.cam.zoom };
      this.userMovedCamera = true;
    };
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pick(e);
    });
  }

  minimapTransform() {
    const b = worldBounds();
    const cw = this.minimap.clientWidth;
    const ch = this.minimap.clientHeight;
    const k = Math.min(cw / (b.maxX - b.minX), ch / (b.maxY - b.minY + 60));
    return { k, ox: (cw - (b.maxX - b.minX) * k) / 2 - b.minX * k, oy: (ch - (b.maxY - b.minY) * k) / 2 - b.minY * k + 10 };
  }

  drawMinimap() {
    this.minimapAt = this.time;
    const c = this.minimap;
    const dpr = this.pixelRatio();
    if (c.width !== Math.round(c.clientWidth * dpr)) {
      c.width = Math.round(c.clientWidth * dpr);
      c.height = Math.round(c.clientHeight * dpr);
    }
    if (!this.miniCtx || this.miniCtx.raw !== c.getContext('2d')) this.miniCtx = themed(c.getContext('2d'));
    const ctx = this.miniCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const m = this.minimapTransform();
    ctx.setTransform(m.k * dpr, 0, 0, m.k * dpr, m.ox * dpr, m.oy * dpr);
    const colors = { office: '#6b4a2c', hallway: '#4f4a44', hall: '#7a3030', tavern: '#5a3a24', warroom: '#4f5560', vault: '#2c3150', treasury: '#9a8452', library: '#3f5a40', forge: '#5a3a30' };
    for (const room of rooms) {
      const pts = [iso(room.x, room.y), iso(room.x + room.w, room.y), iso(room.x + room.w, room.y + room.h), iso(room.x, room.y + room.h)];
      ctx.fillStyle = colors[room.kind] || '#555';
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 6;
      ctx.stroke();
    }
    for (const r of this.residents.values()) {
      const [x, y] = iso(r.x, r.y);
      ctx.fillStyle = r.data.color;
      ctx.beginPath();
      ctx.arc(x, y, this.selected === r.id ? 34 : 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = r.status === 'asking' ? '#ffd84a' : '#fff';
      ctx.lineWidth = r.status === 'asking' ? 12 : 6;
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,230,160,0.9)';
    ctx.lineWidth = 10;
    if (this.view3d) {
      // what the 3D camera sees of the floor
      const pts = this.view3d.viewOnGrid().map((p) => iso(p.x, p.y));
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.closePath();
      ctx.stroke();
      return;
    }
    const v = this.visibleWorld();
    ctx.strokeRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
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
      const tall = r.pose === 'sleep' && !r.path?.length ? 30 : 76;
      if (Math.abs(wx - px) < 20 + slack && wy < py + 10 + slack && wy > py - tall - slack) return r.id;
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
    let lastTap = 0;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.velocity = null;
      this.camTarget = this.followId ? this.camTarget : null;
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, cx: this.cam.x, cy: this.cam.y, moved: false, touch: e.pointerType !== 'mouse', samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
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
          this.followId = null;
          this.cam.x = drag.cx + dx;
          this.cam.y = drag.cy + dy;
          this.userMovedCamera = true;
          c.style.cursor = 'grabbing';
          drag.samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
          if (drag.samples.length > 5) drag.samples.shift();
        }
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (drag && drag.moved && e.type === 'pointerup') {
        // a flick keeps the map gliding for a moment
        const s = drag.samples;
        const a = s[0];
        const b = s[s.length - 1];
        const dt = (b.t - a.t) / 1000;
        if (dt > 0 && performance.now() - b.t < 80) this.velocity = { x: ((b.x - a.x) / dt) * 0.9, y: ((b.y - a.y) / dt) * 0.9 };
      }
      if (drag && !drag.moved && e.type === 'pointerup') {
        const id = this.hitTest(e.clientX, e.clientY, drag.touch);
        const now = performance.now();
        if (id) this.onSelect(id);
        else if (now - lastTap < 320) this.zoomAt(e.clientX, e.clientY, this.cam.zoom * 1.6, true);
        lastTap = now;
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

  zoomAt(clientX, clientY, zoom, smooth = false) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const z = Math.max(0.2, Math.min(3, zoom));
    const base = smooth && this.camTarget ? this.camTarget : this.cam;
    const target = { x: mx - ((mx - base.x) * z) / base.zoom, y: my - ((my - base.y) * z) / base.zoom, zoom: z };
    if (smooth) this.camTarget = target;
    else Object.assign(this.cam, target);
    this.userMovedCamera = true;
  }

  // keyboard and buttons
  zoomBy(factor) {
    if (this.view3d) return this.view3d.zoomBy(factor);
    const { x, y } = this.viewCenter();
    const rect = this.canvas.getBoundingClientRect();
    this.zoomAt(rect.left + x, rect.top + y, (this.camTarget?.zoom || this.cam.zoom) * factor, true);
  }

  panBy(dx, dy) {
    if (this.view3d) return this.view3d.panBy(dx, dy);
    const base = this.camTarget || this.cam;
    this.followId = null;
    this.camTarget = { x: base.x + dx, y: base.y + dy, zoom: base.zoom };
    this.userMovedCamera = true;
  }

  resetCamera() {
    this.userMovedCamera = false;
    this.followId = null;
    this.view3d?.resetCamera();
    this.fit();
  }
}

// Retina iPads report 2; anything above that costs battery without looking better.
function pixelRatio() {
  return Math.min(2, window.devicePixelRatio || 1);
}

function hexA(hex, a) {
  const [r, g, b] = parse(hex);
  return `rgba(${r},${g},${b},${a})`;
}

