// Draws the guild hall. The static art (floors, walls, furniture) is painted
// once into cached canvases; every frame only stitches those together with
// the moving parts (agents, flames, glows) in the right depth order, then
// darkens the scene and lets the torches, fires and crystals light it.
import { W, H, rooms, items, walls, wallDecor, lights } from './world.js';
import { iso, glow } from './iso.js';
import { drawFloor, drawRug, drawBackWall, drawInnerWall, drawWallDecorLive, drawRoomLabel, drawRunesGlow, BACK_H, wallHeight } from './art-room.js';
import { STATIC, LIVE } from './art-items.js';
import { coreColor, drawGround, drawSky } from './atmosphere.js';
import { currentTheme, plain, themed, themeVersion } from './tint.js';


const SPRITE_SCALE = 2; // cached art resolution (crisp on retina at zoom 1)
const LIGHT_RES = 2; // the light map is half the screen size
const LIGHT_RES_LOW = 4; // (a quarter, on Low graphics)
const MARGIN = 26;

export function worldBounds() {
  return { minX: iso(0, H)[0] - 20, maxX: iso(W, 0)[0] + 20, minY: -BACK_H - 30, maxY: iso(W, H)[1] + 30 };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

// Screen-space bounding box of a box on the grid, in world pixels.
function boxBounds(x, y, z, w, d, h, margin = MARGIN) {
  const pts = [iso(x, y, z), iso(x + w, y, z), iso(x, y + d, z), iso(x + w, y + d, z), iso(x, y, z + h), iso(x + w, y, z + h), iso(x, y + d, z + h), iso(x + w, y + d, z + h)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs) - margin, y0: Math.min(...ys) - margin, x1: Math.max(...xs) + margin, y1: Math.max(...ys) + margin };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// Which of two drawables is further back (drawn first): -1 a first, 1 b first.
function behind(a, b) {
  const e = 0.001;
  if (a.fx1 <= b.fx0 + e || a.fy1 <= b.fy0 + e) return -1;
  if (b.fx1 <= a.fx0 + e || b.fy1 <= a.fy0 + e) return 1;
  return a.key - b.key;
}

export class Renderer {
  constructor() {
    this.look = null;
    this.lookKey = '';
    this.drawables = [];
    this.background = null;
    this.lightCanvas = null;
    this.glowCanvas = null;
    this.quality = 'high'; // (Game.setQuality)
  }

  // look.office(i) -> { color, emoji } for the art that shows agents' colours
  setLook(look, key) {
    if (key === this.lookKey) return;
    this.look = look;
    this.lookKey = key;
    this.build();
  }

  build() {
    this.builds = (this.builds || 0) + 1; // (the cached base layers of Low are drawn again)
    const b = worldBounds();
    this.bounds = b;
    // ---- the background: floors, rugs and the tall back walls
    const bg = canvas((b.maxX - b.minX) * SPRITE_SCALE, (b.maxY - b.minY) * SPRITE_SCALE);
    const g = themed(bg.getContext('2d'));
    g.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, -b.minX * SPRITE_SCALE, -b.minY * SPRITE_SCALE);
    // (transparent around the hall: the sky, or the look's island, shows there)
    for (const room of rooms) drawFloor(g, room);
    for (const it of items) if (it.flat) drawRug(g, it, this.look);
    const backs = walls.filter((w) => w.kind === 'back').sort((p, q) => p.tx + p.ty - (q.tx + q.ty));
    for (const wall of backs) drawBackWall(g, wall, this.decorFor(wall), this.look);
    this.background = bg;

    // ---- everything else becomes a depth-sorted sprite
    const list = [];
    for (const it of items) {
      if (it.flat) continue;
      list.push({
        type: 'item', ref: it, live: LIVE[it.kind] || null,
        fx0: it.x, fy0: it.y, fx1: it.x + it.w, fy1: it.y + it.d,
        key: it.x + it.w / 2 + it.y + it.d / 2,
        bounds: boxBounds(it.x, it.y, it.z, it.w, it.d, it.h + 8),
      });
    }
    for (const wall of walls) {
      if (wall.kind === 'back') continue;
      list.push({
        type: 'wall', ref: wall, live: null,
        fx0: wall.x, fy0: wall.y, fx1: wall.x + wall.w, fy1: wall.y + wall.d,
        key: wall.x + wall.w / 2 + wall.y + wall.d / 2,
        bounds: boxBounds(wall.x - 0.15, wall.y - 0.15, 0, wall.w + 0.3, wall.d + 0.3, wallHeight(wall), 6),
      });
    }
    this.drawables = this.order(list);
    for (const [i, d] of this.drawables.entries()) d.index = i;
    // the live parts of the back walls and the floor
    this.wallLive = wallDecor.filter((d) => d.kind === 'torch' || d.kind === 'window').map((d) => ({ decor: d, wall: backs.find((w) => (d.wall === 'north' ? w.dir === 'h' && w.ty === 0 && w.tx === d.at : w.dir === 'v' && w.tx === 0 && w.ty === d.at)) })).filter((x) => x.wall);
    this.runes = items.filter((it) => it.flat && it.data.runes);
  }

  decorFor(wall) {
    if (wall.dir === 'h' && wall.ty === 0) return wallDecor.filter((d) => d.wall === 'north' && d.at === wall.tx);
    if (wall.dir === 'v' && wall.tx === 0) return wallDecor.filter((d) => d.wall === 'west' && d.at === wall.ty);
    return [];
  }

  // Topological order of the static drawables (back to front).
  order(list) {
    const n = list.length;
    const after = list.map(() => []);
    const indeg = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (!overlaps(list[i].bounds, list[j].bounds)) continue;
        const c = behind(list[i], list[j]);
        if (c < 0) {
          after[i].push(j);
          indeg[j]++;
        } else {
          after[j].push(i);
          indeg[i]++;
        }
      }
    }
    const ready = [];
    for (let i = 0; i < n; i++) if (!indeg[i]) ready.push(i);
    const out = [];
    while (ready.length) {
      ready.sort((a, b) => list[b].key - list[a].key);
      const i = ready.pop();
      out.push(list[i]);
      for (const j of after[i]) if (--indeg[j] === 0) ready.push(j);
    }
    if (out.length < n) {
      const seen = new Set(out);
      out.push(...list.filter((d) => !seen.has(d)).sort((a, b) => a.key - b.key));
    }
    return out;
  }

  sprite(d) {
    if (d.sprite) return d.sprite;
    const bb = d.bounds;
    const c = canvas((bb.x1 - bb.x0) * SPRITE_SCALE, (bb.y1 - bb.y0) * SPRITE_SCALE);
    const ctx = themed(c.getContext('2d'));
    ctx.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, -bb.x0 * SPRITE_SCALE, -bb.y0 * SPRITE_SCALE);
    try {
      if (d.type === 'wall') drawInnerWall(ctx, d.ref);
      else STATIC[d.ref.kind]?.(ctx, d.ref, this.look);
    } catch (err) {
      console.warn('Agent HQ: could not draw', d.ref.kind, err);
    }
    d.sprite = c;
    return c;
  }

  // Where each agent goes in the drawing order: right after the last thing
  // that is behind it.
  placeAgents(agents) {
    const slots = new Map();
    for (const a of agents) {
      let last = -1;
      for (const d of this.drawables) {
        if (!overlaps(d.bounds, a.bounds)) continue;
        const [ax, ay] = a.foot;
        let isBehind;
        const inside = ax > d.fx0 && ax < d.fx1 && ay > d.fy0 && ay < d.fy1;
        if (inside && a.onTop) isBehind = true;
        else if (d.fx1 <= ax || d.fy1 <= ay) isBehind = true;
        else if (ax <= d.fx0 || ay <= d.fy0) isBehind = false;
        else isBehind = d.key <= ax + ay;
        if (isBehind && d.index > last) last = d.index;
      }
      const slot = last + 1;
      if (!slots.has(slot)) slots.set(slot, []);
      slots.get(slot).push(a);
    }
    for (const list of slots.values()) list.sort((p, q) => p.foot[0] + p.foot[1] - (q.foot[0] + q.foot[1]));
    return slots;
  }

  // view: { cam, dpr, width, height (device px), time, hour, minute, labels, scene, agents, lights, particles }
  draw(ctx, view) {
    if (!this.background) return;
    const { cam, dpr, width, height, scene } = view;
    const z = cam.zoom * dpr;
    // the sky behind the hall, and the shadow the hall casts on it (or the island it floats on)
    const high = this.quality === 'high';
    const b = this.bounds;
    // the sky, the ground under the hall and its floors and back walls
    const base = (g) => {
      plain(g, () => drawSky(g, width, height, scene.time, scene.lightTheme, undefined, high));
      g.setTransform(z, 0, 0, z, cam.x * dpr, cam.y * dpr);
      // (the pixel look: every sprite shrunk without smoothing, as an old console drew it)
      g.imageSmoothingEnabled = !view.pixel;
      // (shrinking the cached art the best way costs a lot without a graphics card)
      g.imageSmoothingQuality = high ? 'high' : 'low';
      drawGround(g);
      g.drawImage(this.background, b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
    };
    if (high) base(ctx);
    else {
      // Low: those layers don't move while the camera stays, so they're drawn
      // once into a picture the size of the screen, and that is drawn instead
      const key = [width, height, cam.x, cam.y, cam.zoom, dpr, view.pixel, scene.lightTheme, themeVersion(), this.builds].join('|');
      if (!this.baseCanvas || this.baseKey !== key) {
        if (!this.baseCanvas || this.baseCanvas.width !== width || this.baseCanvas.height !== height) {
          this.baseCanvas = canvas(width, height);
          this.baseCtx = themed(this.baseCanvas.getContext('2d'));
        }
        const g = this.baseCtx;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, width, height);
        base(g);
        this.baseKey = key;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.baseCanvas, 0, 0);
    }
    ctx.setTransform(z, 0, 0, z, cam.x * dpr, cam.y * dpr);
    ctx.imageSmoothingEnabled = !view.pixel;
    ctx.imageSmoothingQuality = high ? 'high' : 'low';
    const vis = { x0: -cam.x / cam.zoom, y0: -cam.y / cam.zoom, x1: (width / dpr - cam.x) / cam.zoom, y1: (height / dpr - cam.y) / cam.zoom };

    // live parts of the back walls (sky in the windows, torch flames)
    for (const { decor, wall } of this.wallLive) drawWallDecorLive(ctx, wall, decor, scene);
    for (const it of this.runes) drawRunesGlow(ctx, it, scene);
    for (const room of rooms) if (view.labels[room.id]) drawRoomLabel(ctx, room, view.labels[room.id]);
    view.underAgents?.(ctx);

    // sprites and agents, back to front
    const slots = this.placeAgents(view.agents);
    const drawSlot = (i) => {
      for (const a of slots.get(i) || []) a.draw(ctx);
    };
    for (const d of this.drawables) {
      drawSlot(d.index);
      if (!overlaps(d.bounds, vis)) continue;
      const s = this.sprite(d);
      ctx.drawImage(s, d.bounds.x0, d.bounds.y0, d.bounds.x1 - d.bounds.x0, d.bounds.y1 - d.bounds.y0);
      if (d.live) d.live(ctx, d.ref, scene);
    }
    drawSlot(this.drawables.length);

    this.lighting(ctx, view, vis);
  }

  // Darkness everywhere except where lights shine; then their warm glow.
  lighting(ctx, view, vis) {
    const { cam, dpr, width, height, scene } = view;
    const high = this.quality === 'high';
    const res = high ? LIGHT_RES : LIGHT_RES_LOW;
    const lw = Math.ceil(width / res);
    const lh = Math.ceil(height / res);
    if (!this.lightCanvas || this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      this.lightCanvas = canvas(lw, lh);
      this.glowCanvas = canvas(lw, lh);
    }
    if (!this.lightCtx || this.lightCtx.raw !== this.lightCanvas.getContext('2d')) {
      this.lightCtx = themed(this.lightCanvas.getContext('2d'), 'world', null, { fx: false });
      this.glowCtx = themed(this.glowCanvas.getContext('2d'), 'world', null, { fx: false });
    }
    const l = this.lightCtx;
    const gl = this.glowCtx;
    const k = (cam.zoom * dpr) / res;
    const ox = (cam.x * dpr) / res;
    const oy = (cam.y * dpr) / res;
    const darkness = scene.darkness;
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.globalCompositeOperation = 'source-over';
    l.clearRect(0, 0, lw, lh);
    l.fillStyle = `rgba(8,6,22,${darkness})`;
    l.fillRect(0, 0, lw, lh);
    l.globalCompositeOperation = 'destination-out';
    gl.setTransform(1, 0, 0, 1, 0, 0);
    gl.clearRect(0, 0, lw, lh);
    gl.globalCompositeOperation = 'lighter';
    const all = [...lights, ...view.lights];
    const glowK = currentTheme().glow ?? 1; // (bright looks: lamps glow less, or the light would wash them out)
    for (const L of all) {
      if (L.when && !L.when(scene)) continue;
      const [wx, wy] = iso(L.x, L.y, L.z ? L.z * 0.35 : 0);
      const rx = L.r * 45;
      if (wx + rx < vis.x0 || wx - rx > vis.x1 || wy + rx < vis.y0 || wy - rx > vis.y1) continue;
      const flick = L.flicker ? 1 - L.flicker * (0.06 + 0.05 * Math.sin(scene.time * 11 + L.x * 3) + 0.04 * Math.sin(scene.time * 23 + L.y * 5)) : 1;
      // the AI core lights the hall in its state's colour: brighter while agents work, dim when it's down
      const core = L.core && scene.ai;
      const coreStrength = core ? (scene.ai.state === 'down' ? 0.45 : scene.ai.state === 'none' ? 0.5 : 1 + Math.min(6, scene.ai.working) * 0.08) : 1;
      const strength = (L.strength || 1) * flick * coreStrength;
      const sx = wx * k + ox;
      const sy = wy * k + oy;
      const r = rx * k * flick;
      // (Low: only the darkness lifts where the lights are, without their coloured glow)
      const passes = [[l, Math.min(1, 0.95 * strength), null]];
      if (high) passes.push([gl, 0.22 * strength * glowK, core ? coreColor(scene.ai) : L.color]);
      for (const [c2d, alpha, color] of passes) {
        c2d.save();
        c2d.translate(sx, sy);
        c2d.scale(1, 0.62);
        const grad = c2d.createRadialGradient(0, 0, 0, 0, 0, r);
        const [cr, cg, cb] = color || [0, 0, 0];
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},${alpha})`);
        grad.addColorStop(0.55, `rgba(${cr},${cg},${cb},${alpha * 0.45})`);
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        c2d.fillStyle = grad;
        c2d.beginPath();
        c2d.arc(0, 0, r, 0, Math.PI * 2);
        c2d.fill();
        c2d.restore();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.lightCanvas, 0, 0, width, height);
    if (high) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(this.glowCanvas, 0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
}

// Soft beams of daylight from the windows.
export function drawLightShafts(ctx, scene) {
  if (scene.daylight <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const d of wallDecor) {
    if (d.kind !== 'window') continue;
    const north = d.wall === 'north';
    const [x0, y0] = north ? iso(d.at + 0.3, 0.08, 80) : iso(0.08, d.at + 0.3, 80);
    const [x1, y1] = north ? iso(d.at + 0.7, 0.08, 80) : iso(0.08, d.at + 0.7, 80);
    const [x2, y2] = north ? iso(d.at + 1.6, 2.6, 0) : iso(2.6, d.at + 1.6, 0);
    const [x3, y3] = north ? iso(d.at + 0.6, 2.6, 0) : iso(2.6, d.at + 0.6, 0);
    const g = ctx.createLinearGradient(x0, y0, (x2 + x3) / 2, (y2 + y3) / 2);
    g.addColorStop(0, `rgba(255,240,200,${0.16 * scene.daylight})`);
    g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

