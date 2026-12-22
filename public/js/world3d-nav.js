// Where one can walk in the 3D headquarters. The plan's tiles (world.js) are
// a metre wide: fine for the 2.5D hall, but a person who turns at every tile's
// middle walks like a chess piece. This is the same floor in quarters of a
// metre, with every piece of furniture where it really stands (the ones only
// the 3D view has, too): people go straight where they can, round corners
// where they must, and up to a chair before they sit. The one who walks about
// (world3d-walk.js) bumps into the same things. Plain numbers, no three.js, so
// the checks run it in Node.

import { H, W, doorList, isDoor, items, roomOf } from './world.js';
import { EXTRAS } from './world3d-plan.js';

export const CELL = 0.25;
const NX = Math.round(W / CELL);
const NY = Math.round(H / CELL);
export const BODY = 0.23; // half a person's width, a little squeezed

// what one may walk over, or under
const LOW = new Set(['rug', 'stool', 'ladder']);

// every rectangle one can't walk through
export const solids = [...items.filter((it) => it.block && !LOW.has(it.kind)), ...EXTRAS].map((it) => ({ x0: it.x, x1: it.x + it.w, y0: it.y, y1: it.y + it.d }));

// How far a point is from the nearest solid thing (0 inside one; metres, at most 1).
export function room(x, y) {
  let d = 1;
  for (const s of solids) d = Math.min(d, Math.hypot(Math.max(0, s.x0 - x, x - s.x1), Math.max(0, s.y0 - y, y - s.y1)));
  return d;
}

// A wall between two points close to each other? (The walls stand on the tiles' edges; doorways are open.)
export function walled(x0, y0, x1, y1) {
  if (Math.min(x0, x1, y0, y1) < 0 || Math.max(x0, x1) >= W || Math.max(y0, y1) >= H) return true;
  const [a, b] = [Math.floor(x0), Math.floor(y0)];
  const [c, d] = [Math.floor(x1), Math.floor(y1)];
  if ((a === c && b === d) || roomOf(a, b) === roomOf(c, d)) return false;
  // (across a corner of two tiles: not through the wall's end)
  if (a !== c && b !== d) return true;
  return !isDoor(a, b, c, d);
}

// How far a point is from the nearest wall it can't pass (metres, at most `most`).
function wallGap(x, y, most = 0.5) {
  let d = Math.min(most, x, y, W - x, H - y);
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  const fx = x - tx;
  const fy = y - ty;
  const here = roomOf(tx, ty);
  const shut = (ax, ay) => {
    const r = roomOf(ax, ay);
    return r !== here && !(Math.abs(ax - tx) + Math.abs(ay - ty) === 1 && isDoor(tx, ty, ax, ay));
  };
  if (shut(tx - 1, ty)) d = Math.min(d, fx);
  if (shut(tx + 1, ty)) d = Math.min(d, 1 - fx);
  if (shut(tx, ty - 1)) d = Math.min(d, fy);
  if (shut(tx, ty + 1)) d = Math.min(d, 1 - fy);
  // (the walls' ends beside a doorway)
  for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    if (shut(tx + cx * 2 - 1, ty) || shut(tx, ty + cy * 2 - 1) || shut(tx + cx * 2 - 1, ty + cy * 2 - 1)) d = Math.min(d, Math.hypot(fx - cx, fy - cy));
  }
  return d;
}

// Can a body stand here?
export const free = (x, y, body = BODY) => x > body && y > body && x < W - body && y < H - body && room(x, y) >= body && wallGap(x, y) >= body;

// How much room there is round every eighth of a metre of the floor, worked out
// once (prepare() does it while the 3D view is being built, not at somebody's first step).
const FINE = CELL / 2;
const FX = NX * 2;
const FY = NY * 2;
let gaps = null;
let grid = null; // per cell: 0 blocked, else what a step there costs (dear close to things: people keep their distance)

export function prepare() {
  if (grid) return;
  const FAR = 0.6; // (farther than this doesn't matter to anybody)
  gaps = new Float32Array(FX * FY);
  for (let j = 0; j < FY; j++) for (let i = 0; i < FX; i++) gaps[j * FX + i] = wallGap((i + 0.5) * FINE, (j + 0.5) * FINE, FAR);
  for (const o of solids) {
    for (let j = Math.max(0, Math.floor((o.y0 - FAR) / FINE)); j <= Math.min(FY - 1, Math.floor((o.y1 + FAR) / FINE)); j++) {
      for (let i = Math.max(0, Math.floor((o.x0 - FAR) / FINE)); i <= Math.min(FX - 1, Math.floor((o.x1 + FAR) / FINE)); i++) {
        const x = (i + 0.5) * FINE;
        const y = (j + 0.5) * FINE;
        const d = Math.hypot(Math.max(0, o.x0 - x, x - o.x1), Math.max(0, o.y0 - y, y - o.y1));
        if (d < gaps[j * FX + i]) gaps[j * FX + i] = d;
      }
    }
  }
  grid = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      // (the worst of the four eighths round the middle would shut doorways: their mean)
      const k = j * 2 * FX + i * 2;
      const gap = (gaps[k] + gaps[k + 1] + gaps[k + FX] + gaps[k + FX + 1]) / 4;
      grid[j * NX + i] = gap < BODY - 0.03 ? 0 : 1 + Math.max(0, 0.45 - gap) * 2.4;
    }
  }
}

function cells() {
  prepare();
  return grid;
}

// The free cell nearest a point (a seat is inside its table's reach: one walks up beside it first).
function nearest(x, y) {
  const g = cells();
  const ci = Math.min(NX - 1, Math.max(0, Math.floor(x / CELL)));
  const cj = Math.min(NY - 1, Math.max(0, Math.floor(y / CELL)));
  if (g[cj * NX + ci]) return cj * NX + ci;
  let best = -1;
  let far = 1e9;
  const here = roomOf(Math.floor(x), Math.floor(y));
  for (let r = 1; r < 9; r++) {
    for (let j = cj - r; j <= cj + r; j++) {
      for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= NX || j >= NY || !g[j * NX + i]) continue;
        const px = (i + 0.5) * CELL;
        const py = (j + 0.5) * CELL;
        if (roomOf(Math.floor(px), Math.floor(py)) !== here) continue;
        const d = Math.hypot(px - x, py - y);
        if (d < far) {
          far = d;
          best = j * NX + i;
        }
      }
    }
    if (best >= 0 && far <= r * CELL) break;
  }
  return best;
}

// Nothing in the way on the straight line between two points? (A wall has no
// room round it, so a line can't slip through one between two looks.)
export function clear(x0, y0, x1, y1, body = BODY - 0.04) {
  prepare();
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.09));
  for (let k = 1; k <= n; k++) {
    const i = Math.floor((x0 + ((x1 - x0) * k) / n) / FINE);
    const j = Math.floor((y0 + ((y1 - y0) * k) / n) / FINE);
    if (i < 0 || j < 0 || i >= FX || j >= FY || gaps[j * FX + i] < body) return false;
  }
  return true;
}

const STEPS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

// The way from one point to another as a few points to walk through (the last
// one is the goal itself), or null when there's none.
export function walkPath(x0, y0, x1, y1) {
  const g = cells();
  const start = nearest(x0, y0);
  const goal = nearest(x1, y1);
  if (start < 0 || goal < 0) return null;
  const at = (k) => [((k % NX) + 0.5) * CELL, (Math.floor(k / NX) + 0.5) * CELL];
  // A*: a heap of cells by how far the whole way over them would be
  const cost = new Float32Array(NX * NY).fill(Infinity);
  const from = new Int32Array(NX * NY).fill(-1);
  const gi = goal % NX;
  const gj = Math.floor(goal / NX);
  const left = (k) => {
    const dx = Math.abs((k % NX) - gi);
    const dy = Math.abs(Math.floor(k / NX) - gj);
    return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
  };
  const heap = [[left(start), start]];
  cost[start] = 0;
  const push = (v) => {
    let i = heap.push(v) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= v[0]) break;
      heap[i] = heap[p];
      i = p;
    }
    heap[i] = v;
  };
  const pop = () => {
    const top = heap[0];
    const v = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c += 1;
        if (heap[c][0] >= v[0]) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = v;
    }
    return top;
  };
  while (heap.length) {
    const [f, k] = pop();
    if (k === goal) break;
    if (f > cost[k] + left(k) + 1e-3) continue;
    const i = k % NX;
    const j = Math.floor(k / NX);
    for (const [dx, dy, len] of STEPS) {
      const ni = i + dx;
      const nj = j + dy;
      if (ni < 0 || nj < 0 || ni >= NX || nj >= NY) continue;
      const n = nj * NX + ni;
      if (!g[n] || (dx && dy && (!g[j * NX + ni] || !g[nj * NX + i]))) continue;
      const c = cost[k] + len * g[n];
      if (c >= cost[n]) continue;
      cost[n] = c;
      from[n] = k;
      push([c + left(n), n]);
    }
  }
  if (start !== goal && from[goal] < 0) return null;
  const raw = [];
  for (let k = goal; k >= 0; k = from[k]) raw.push(at(k));
  raw.reverse();
  // straight where nothing's in the way
  const line = [raw[0]];
  for (let i = 0; i < raw.length - 1; ) {
    // (as far as one can see from here; a little past the first thing in the way, it may only stick out)
    let j = i + 1;
    for (let k = i + 2, missed = 0; k < raw.length && missed < 6; k++) {
      if (clear(raw[i][0], raw[i][1], raw[k][0], raw[k][1])) {
        j = k;
        missed = 0;
      } else missed += 1;
    }
    line.push(raw[j]);
    i = j;
  }
  // round the corners a little (a person doesn't turn on the spot)
  const out = [];
  for (let i = 1; i < line.length - 1; i++) {
    const [p, c, n] = [line[i - 1], line[i], line[i + 1]];
    const a = Math.hypot(p[0] - c[0], p[1] - c[1]);
    const b = Math.hypot(n[0] - c[0], n[1] - c[1]);
    const cut = Math.min(0.45, a * 0.45, b * 0.45);
    const p0 = [c[0] + ((p[0] - c[0]) * cut) / a, c[1] + ((p[1] - c[1]) * cut) / a];
    const p1 = [c[0] + ((n[0] - c[0]) * cut) / b, c[1] + ((n[1] - c[1]) * cut) / b];
    for (const t of [0, 0.34, 0.67, 1]) {
      const u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
    }
  }
  // (the last free cell only when the goal itself isn't one: beside the chair, then onto it)
  const [ex, ey] = line[line.length - 1];
  if (Math.hypot(ex - x1, ey - y1) > 0.3) out.push([ex, ey]);
  out.push([x1, y1]);
  return out.map(([x, y]) => ({ x, y }));
}

// The way the one who walks about gets from (x, y) by (dx, dy): along a wall or a table when straight on is shut.
export function slide(x, y, dx, dy, body = BODY) {
  const go = (a, b) => free(a, b, body) && !walled(x, y, a, b);
  if (go(x + dx, y + dy)) return [x + dx, y + dy];
  if (Math.abs(dx) > 1e-5 && go(x + dx, y)) return [x + dx, y];
  if (Math.abs(dy) > 1e-5 && go(x, y + dy)) return [x, y + dy];
  // (in a corner: a little out of the way, sideways)
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) return [x, y];
  for (const s of [1, -1]) {
    const a = x + (-dy * s * 0.7 + dx * 0.3);
    const b = y + (dx * s * 0.7 + dy * 0.3);
    if (go(a, b)) return [a, b];
  }
  return [x, y];
}

export const doorways = doorList;
