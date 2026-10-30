// The guild hall floor plan on a tile grid. x grows to the bottom-right of
// the screen, y to the bottom-left. Heights (z, h) are in screen pixels.
//
//   y 0-5   : chambers 0-4 | library
//   y 6-7   : north corridor
//   y 8-13  : great hall | tavern | war room | arcane vault | treasury
//   y 14-15 : south corridor
//   y 16-21 : chambers 5-9 | forge
//
// Rooms tie into features: agents study in the library (team library), run
// your apps at the forge, plan team projects in the war room, wait for your
// answer at the quest board in the great hall, and the treasury's gold shows
// what's left of today's budget.

export const W = 36;
export const H = 22;

export const rooms = [];
const roomAt = Array.from({ length: H }, () => new Array(W).fill(null));

function addRoom(id, kind, x, y, w, h, extra = {}) {
  const room = { id, kind, x, y, w, h, ...extra };
  rooms.push(room);
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) roomAt[j][i] = room;
  return room;
}

for (let i = 0; i < 5; i++) addRoom(`office${i}`, 'office', i * 6, 0, 6, 6, { office: i, doorSide: 'south' });
addRoom('library', 'library', 30, 0, 6, 6);
addRoom('hallN', 'hallway', 0, 6, 36, 2);
addRoom('hall', 'hall', 0, 8, 12, 6);
addRoom('tavern', 'tavern', 12, 8, 6, 6);
addRoom('warroom', 'warroom', 18, 8, 6, 6);
addRoom('vault', 'vault', 24, 8, 6, 6);
addRoom('treasury', 'treasury', 30, 8, 6, 6);
addRoom('hallS', 'hallway', 0, 14, 36, 2);
for (let i = 0; i < 5; i++) addRoom(`office${i + 5}`, 'office', i * 6, 16, 6, 6, { office: i + 5, doorSide: 'north' });
addRoom('forge', 'forge', 30, 16, 6, 6);

export function roomOf(x, y) {
  return roomAt[y]?.[x] ?? null;
}

export function roomById(id) {
  return rooms.find((r) => r.id === id);
}

export function officeRoom(index) {
  return rooms.find((r) => r.office === index);
}

// Doors are openings between two neighbouring tiles of different rooms.
const doors = new Set();
export const doorList = [];
const doorKey = (x1, y1, x2, y2) => (x1 + y1 * W < x2 + y2 * W ? `${x1},${y1}|${x2},${y2}` : `${x2},${y2}|${x1},${y1}`);
function addDoor(x1, y1, x2, y2) {
  doors.add(doorKey(x1, y1, x2, y2));
  doorList.push({ x1, y1, x2, y2 });
}
for (let i = 0; i < 6; i++) {
  addDoor(i * 6 + 3, 5, i * 6 + 3, 6); // chambers 0-4 and the library
  addDoor(i * 6 + 3, 16, i * 6 + 3, 15); // chambers 5-9 and the forge
}
for (const x of [3, 8, 15, 21, 27, 33]) {
  addDoor(x, 8, x, 7);
  addDoor(x, 13, x, 14);
}
addDoor(11, 10, 12, 10); // great hall <-> tavern
addDoor(11, 11, 12, 11);

export function isDoor(x1, y1, x2, y2) {
  return doors.has(doorKey(x1, y1, x2, y2));
}

// ---------- furniture ----------
// Every item is one box (x, y on the grid, w, d in tiles, h in pixels) with
// a `kind` that says how to draw it (see art.js). `block: false` lets agents
// walk over it; `face` is the way its front points ('y' = toward the bottom
// left of the screen, 'x' = bottom right).

export const items = [];
const blocked = Array.from({ length: H }, () => new Array(W).fill(false));

function item(kind, x, y, w, d, h, opts = {}) {
  const it = { kind, x, y, z: opts.z || 0, w, d, h, face: opts.face || 'y', block: opts.block !== false, data: opts.data || {}, flat: Boolean(opts.flat) };
  items.push(it);
  if (it.block) {
    for (let j = Math.floor(y); j < Math.ceil(y + d); j++) for (let i = Math.floor(x); i < Math.ceil(x + w); i++) if (blocked[j]) blocked[j][i] = true;
  }
  return it;
}

// Flat things on the floor (rugs, rune circles) are painted with the floor.
const rug = (x, y, w, d, data) => item('rug', x, y, w, d, 0, { block: false, flat: true, data });

// Spots are places agents walk to and hang out at. `onTop`: an agent there
// is drawn over the item it sits in (a bed, an armchair).
export const spots = [];
function spot(x, y, room, { z = 0, pose = 'stand', face = 'down', tag = '', onTop = false } = {}) {
  const s = { x, y, z, pose, face, room, tag, onTop };
  spots.push(s);
  return s;
}

// Things on the back walls: windows, torches, banners, shields.
// wall 'north' = the y = 0 wall, 'west' = the x = 0 wall; `at` is the tile.
export const wallDecor = [];
const decor = (wall, at, kind, data = {}) => wallDecor.push({ wall, at, kind, data });

// ---- the ten chambers: bed, desk with a scrying orb, bookshelf, chest, rug,
// a banner and one prop that fits the agent's craft.
export const deskSpots = [];
export const bedSpots = [];
const PROPS = ['telescope', 'alchemy', 'lectern', 'workbench', 'noticeboard', 'armorstand', 'easel', 'goldchest', 'globe', 'scrollrack'];
for (let i = 0; i < 10; i++) {
  const r = officeRoom(i);
  const ox = r.x;
  const oy = r.y;
  const top = i < 5;
  // Kept clear: column 4 (bottom-row chambers reach their north door through
  // it) and the tiles beside the bed.
  rug(ox + 1.9, oy + 2.95, 3.0, 2.1, { office: i });
  item('bed', ox + 0.2, oy + 0.15, 1.6, 1.8, 30, { data: { office: i } });
  item('chest', ox + 0.45, oy + 2.1, 1.1, 0.55, 15, { data: { office: i } });
  item('desk', ox + 2.2, oy + 2.2, 1.75, 0.75, 52, { data: { office: i } });
  item('stool', ox + 2.8, oy + 3.1, 0.55, 0.45, 9, { block: false, data: { office: i } });
  item('bookshelf', top ? ox + 3.9 : ox + 4.15, oy + 0.08, top ? 1.75 : 1.7, 0.5, 62, { data: { seed: i } });
  if (!top) item('bannerstand', ox + 5.25, oy + 1.1, 0.45, 0.4, 70, { data: { office: i } });
  item(PROPS[i], ox + 5.05, oy + 2.3, 0.85, 0.9, 46, { data: { office: i } });
  item('fern', ox + 5.25, oy + 5.2, 0.55, 0.55, 30);
  item('candelabra', ox + 0.3, oy + 5.25, 0.45, 0.45, 40);
  deskSpots[i] = spot(ox + 3.08, oy + 3.35, r.id, { z: 6, pose: 'sit', face: 'up', tag: 'desk' });
  bedSpots[i] = spot(ox + 1.0, oy + 0.75, r.id, { z: 16, pose: 'sleep', face: 'down', tag: 'bed', onTop: true });
  if (top) {
    decor('north', ox + 1, 'window');
    decor('north', ox + 2, 'banner', { office: i });
    decor('north', ox + 5, 'torch');
  }
}
decor('west', 1, 'torch');
decor('west', 3, 'window');
decor('west', 17, 'window');
decor('west', 19, 'torch');
decor('west', 20, 'shield');

// ---- library: tall shelves, a reading desk and a floating tome
item('bookshelf', 30.15, 0.08, 1.8, 0.5, 78, { data: { seed: 11, tall: true } });
item('bookshelf', 32.05, 0.08, 1.8, 0.5, 78, { data: { seed: 12, tall: true } });
item('bookshelf', 34.0, 0.08, 1.85, 0.5, 78, { data: { seed: 13, tall: true } });
item('bookshelf', 30.08, 1.2, 0.5, 1.8, 70, { face: 'x', data: { seed: 14, tall: true } });
item('ladder', 33.0, 0.6, 0.6, 0.25, 74, { block: false });
rug(31.4, 2.1, 3.2, 2.0, { color: '#2f5d50' });
item('readingdesk', 31.9, 2.25, 1.8, 0.9, 30);
item('globe', 35.1, 1.3, 0.6, 0.6, 42);
item('floatingbook', 35.05, 3.9, 0.7, 0.7, 70);
item('candelabra', 30.4, 4.9, 0.45, 0.45, 40);
spot(32.4, 3.6, 'library', { z: 6, pose: 'sit', face: 'up', tag: 'read' });
spot(33.4, 3.6, 'library', { z: 6, pose: 'sit', face: 'up', tag: 'read' });
spot(34.2, 2.2, 'library', { tag: 'browse', face: 'up' });
spot(31.2, 4.4, 'library', { tag: 'browse', face: 'left' });
decor('north', 31, 'window');
decor('north', 35, 'torch');

// ---- great hall: fireplace, couch, quest board, feast table
rug(1.7, 9.1, 8.6, 3.9, { color: '#8e2a2a', grand: true });
item('fireplace', 0.05, 9.7, 0.8, 1.8, 84, { face: 'x' });
item('couch', 3.35, 9.55, 0.85, 2.9, 30, { face: 'x' });
item('armchair', 0.9, 12.55, 0.8, 0.8, 34);
item('questboard', 5.3, 8.12, 1.6, 0.35, 58, { block: true });
item('feasttable', 6.4, 10.4, 3.2, 1.2, 22);
item('brazier', 11.2, 8.25, 0.6, 0.6, 34);
item('brazier', 11.2, 13.2, 0.6, 0.6, 34);
item('fern', 0.25, 8.25, 0.55, 0.55, 30);
item('suitofarmor', 10.4, 8.2, 0.6, 0.5, 58);
for (const sy of [9.9, 10.6, 11.35, 12.1]) spot(3.75, sy, 'hall', { z: 9, pose: 'sit', face: 'left', tag: 'couch' });
spot(1.3, 12.95, 'hall', { z: 10, pose: 'sit', face: 'up', tag: 'armchair', onTop: true });
spot(1.55, 10.6, 'hall', { tag: 'fire', face: 'left' });
export const questSpots = [spot(6.1, 8.95, 'hall', { tag: 'quest', face: 'up' }), spot(5.4, 9.1, 'hall', { tag: 'quest', face: 'up' }), spot(6.8, 9.1, 'hall', { tag: 'quest', face: 'up' })];
for (const [sx, sy, face] of [[7.0, 9.9, 'down'], [8.6, 9.9, 'down'], [7.0, 12.0, 'up'], [8.6, 12.0, 'up']]) spot(sx, sy, 'hall', { z: 6, pose: 'sit', face, tag: 'feast' });
spot(10.2, 11.0, 'hall', { tag: 'chat', face: 'left' });
spot(5.3, 12.6, 'hall', { tag: 'chat', face: 'right' });

// ---- tavern: bar, cauldron, barrels, a table
item('bar', 12.15, 8.12, 2.6, 0.8, 26);
item('cauldron', 16.25, 8.35, 0.9, 0.9, 30);
item('barrels', 16.95, 9.7, 0.85, 1.6, 40, { face: 'x' });
item('taverntable', 13.4, 10.9, 2.2, 1.2, 20);
item('shelfbottles', 12.05, 12.4, 0.45, 1.4, 50, { face: 'x' });
for (const [sx, sy, face] of [[13.0, 11.45, 'right'], [16.0, 11.45, 'left'], [14.0, 12.75, 'up'], [15.0, 12.75, 'up']]) spot(sx, sy, 'tavern', { z: 6, pose: 'sit', face, tag: 'eat' });
spot(13.5, 9.3, 'tavern', { tag: 'ale', face: 'up' });
spot(15.8, 9.45, 'tavern', { tag: 'cook', face: 'up' });

// ---- war room: the map table, the strategy board
item('wartable', 19.3, 9.8, 3.4, 1.8, 22);
item('strategyboard', 18.06, 9.0, 0.25, 1.4, 56, { face: 'x' });
item('bannerstand', 23.2, 8.25, 0.5, 0.4, 70, { data: { color: '#7a1f1f' } });
item('candelabra', 23.4, 13.2, 0.45, 0.45, 40);
for (const [sx, sy, face] of [[19.8, 9.4, 'down'], [21.1, 9.4, 'down'], [22.4, 9.4, 'down'], [19.8, 12.05, 'up'], [21.1, 12.05, 'up'], [22.4, 12.05, 'up'], [23.3, 10.7, 'left']])
  spot(sx, sy, 'warroom', { z: 6, pose: 'sit', face, tag: 'war' });
spot(18.75, 11.45, 'warroom', { tag: 'present', face: 'left' });

// ---- arcane vault: crystal pylons around the great crystal (the AI core)
for (const px of [24.15, 25.15, 28.15, 29.05]) item('pylon', px, 8.2, 0.8, 0.8, 70);
rug(25.7, 10.2, 2.6, 2.6, { runes: true });
item('greatcrystal', 26.5, 11.0, 1.0, 1.0, 74);
item('pylon', 24.15, 12.9, 0.8, 0.8, 70);
spot(27.0, 12.6, 'vault', { tag: 'console', face: 'up' });
spot(27.6, 9.6, 'vault', { tag: 'inspect', face: 'right' });
spot(25.4, 10.6, 'vault', { tag: 'inspect', face: 'right' });

// ---- treasury: the gold hoard (it shrinks as the day's budget is spent)
item('goldpile', 30.6, 9.3, 1.9, 1.7, 30);
item('chest', 34.0, 8.2, 1.1, 0.65, 18, { data: { gold: true } });
item('chest', 31.2, 8.2, 1.1, 0.65, 18, { data: { gold: true } });
item('countingdesk', 33.3, 11.2, 1.9, 0.9, 30);
item('pillar', 30.2, 13.2, 0.6, 0.6, 80);
item('brazier', 35.3, 13.3, 0.55, 0.55, 34);
spot(34.2, 12.55, 'treasury', { tag: 'count', face: 'up' });
spot(31.6, 11.5, 'treasury', { tag: 'admire', face: 'up' });
spot(35.0, 9.8, 'treasury', { tag: 'admire', face: 'left' });

// ---- forge: furnace, anvil, workbench
item('furnace', 30.12, 16.3, 1.5, 1.7, 88, { face: 'x' });
item('anvil', 32.6, 18.3, 0.8, 0.45, 18);
item('forgebench', 34.0, 16.15, 1.85, 0.75, 30);
item('quench', 30.4, 19.6, 0.7, 0.7, 22);
item('grindstone', 35.0, 20.0, 0.75, 0.7, 26);
item('toolrack', 35.5, 17.6, 0.35, 1.3, 50, { face: 'x' });
export const anvilSpots = [spot(33.0, 19.15, 'forge', { tag: 'anvil', face: 'up' }), spot(34.9, 17.3, 'forge', { tag: 'tinker', face: 'up' })];

// ---- corridors: braziers, armour, barrels, a well
for (const bx of [6.2, 18.2, 30.2]) item('brazier', bx, 6.15, 0.55, 0.55, 34);
for (const bx of [12.2, 24.2]) item('suitofarmor', bx, 6.12, 0.6, 0.5, 58);
item('fern', 0.3, 6.2, 0.55, 0.55, 30);
item('fern', 35.3, 7.3, 0.55, 0.55, 30);
item('well', 13.05, 14.12, 0.85, 0.8, 40);
item('crates', 24.2, 14.15, 1.1, 0.8, 34);
item('barrels', 19.2, 15.2, 1.3, 0.7, 40);
for (const bx of [5.6, 30.6]) item('brazier', bx, 15.25, 0.55, 0.55, 34);
item('fern', 0.3, 15.3, 0.55, 0.55, 30);
spot(13.5, 15.25, 'hallS', { tag: 'water', face: 'up' });
spot(6.5, 7.0, 'hallN', { tag: 'walk' });
spot(19.5, 7.1, 'hallN', { tag: 'walk' });
spot(29.0, 6.9, 'hallN', { tag: 'walk' });
spot(9.5, 14.9, 'hallS', { tag: 'walk' });
spot(25.5, 15.0, 'hallS', { tag: 'walk' });

export function isBlocked(x, y) {
  return x < 0 || y < 0 || x >= W || y >= H || blocked[y][x];
}

// ---------- pathfinding (BFS on tiles) ----------

function canStep(x1, y1, x2, y2) {
  if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) return false;
  return roomAt[y1][x1] === roomAt[y2][x2] || isDoor(x1, y1, x2, y2);
}

// Returns tile-center waypoints from (sx,sy) to the tile containing (tx,ty).
// The goal tile itself may be blocked (e.g. a seat).
export function findPath(sx, sy, tx, ty) {
  const start = [Math.min(W - 1, Math.max(0, Math.floor(sx))), Math.min(H - 1, Math.max(0, Math.floor(sy)))];
  const goal = [Math.floor(tx), Math.floor(ty)];
  const key = (x, y) => y * W + x;
  const prev = new Map([[key(...start), null]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    if (x === goal[0] && y === goal[1]) {
      const path = [];
      for (let k = key(x, y); k !== null; k = prev.get(k)) path.push({ x: (k % W) + 0.5, y: Math.floor(k / W) + 0.5 });
      return path.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      const k = key(nx, ny);
      if (prev.has(k) || !canStep(x, y, nx, ny)) continue;
      if (isBlocked(nx, ny) && !(nx === goal[0] && ny === goal[1])) continue;
      prev.set(k, key(x, y));
      queue.push([nx, ny]);
    }
  }
  return null;
}

// Walls: an edge between two tiles of different rooms (or the map border)
// that is not a door. kind: 'back' (the tall outer walls at x = 0 and y = 0),
// 'front' (the low rim along x = W and y = H) or 'inner' (cut-away walls
// between rooms). `post` marks an end next to a doorway (a stone post).
export const walls = [];
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const r = roomAt[y][x];
    if (y === 0 || (roomAt[y - 1][x] !== r && !isDoor(x, y, x, y - 1)))
      walls.push({ tx: x, ty: y, dir: 'h', x, y: y - 0.07, w: 1, d: 0.14, kind: y === 0 ? 'back' : 'inner' });
    if (x === 0 || (roomAt[y][x - 1] !== r && !isDoor(x, y, x - 1, y)))
      walls.push({ tx: x, ty: y, dir: 'v', x: x - 0.07, y, w: 0.14, d: 1, kind: x === 0 ? 'back' : 'inner' });
    if (y === H - 1) walls.push({ tx: x, ty: H, dir: 'h', x, y: H - 0.07, w: 1, d: 0.14, kind: 'front' });
    if (x === W - 1) walls.push({ tx: W, ty: y, dir: 'v', x: W - 0.07, y, w: 0.14, d: 1, kind: 'front' });
  }
}
// A wall segment next to a doorway gets a stone post at that end.
for (const w of walls) {
  if (w.kind !== 'inner') continue;
  if (w.dir === 'h') {
    w.postStart = isDoor(w.tx - 1, w.ty, w.tx - 1, w.ty - 1);
    w.postEnd = isDoor(w.tx + 1, w.ty, w.tx + 1, w.ty - 1);
  } else {
    w.postStart = isDoor(w.tx, w.ty - 1, w.tx - 1, w.ty - 1);
    w.postEnd = isDoor(w.tx, w.ty + 1, w.tx - 1, w.ty + 1);
  }
}

// Light sources fixed to the map (torches, fires, crystals). Agents' desk
// orbs and other changing lights are added by the renderer each frame.
export const lights = [];
for (const d of wallDecor) {
  if (d.kind !== 'torch') continue;
  if (d.wall === 'north') lights.push({ x: d.at + 0.5, y: 0.25, z: 62, r: 3.4, color: [255, 150, 60], flicker: 1, decor: d });
  else lights.push({ x: 0.25, y: d.at + 0.5, z: 62, r: 3.4, color: [255, 150, 60], flicker: 1, decor: d });
}
for (const it of items) {
  const cx = it.x + it.w / 2;
  const cy = it.y + it.d / 2;
  const add = (l) => lights.push({ x: cx, y: cy, item: it, ...l });
  if (it.kind === 'brazier') add({ z: 40, r: 3.2, color: [255, 140, 50], flicker: 1 });
  if (it.kind === 'fireplace') add({ x: it.x + 0.9, z: 24, r: 6.2, color: [255, 120, 40], flicker: 1.4, strength: 1.2 });
  if (it.kind === 'cauldron') add({ z: 10, r: 2.6, color: [255, 120, 40], flicker: 1.2 });
  if (it.kind === 'furnace') add({ x: it.x + 1.6, z: 30, r: 5.5, color: [255, 90, 30], flicker: 1.3, strength: 1.2 });
  if (it.kind === 'candelabra') add({ z: 44, r: 2.0, color: [255, 190, 110], flicker: 0.6, strength: 0.7 });
  if (it.kind === 'pylon') add({ z: 50, r: 2.3, color: [120, 180, 255], flicker: 0.15, strength: 0.7 });
  if (it.kind === 'greatcrystal') add({ z: 56, r: 5.0, color: [110, 200, 255], flicker: 0.2, core: true, strength: 1.1 });
  if (it.kind === 'floatingbook') add({ z: 60, r: 2.4, color: [170, 230, 160], flicker: 0.2, strength: 0.7 });
  if (it.kind === 'goldpile') add({ z: 16, r: 2.6, color: [255, 210, 90], flicker: 0.1, strength: 0.6 });
  if (it.kind === 'readingdesk') add({ z: 40, r: 2.4, color: [255, 190, 110], flicker: 0.6, strength: 0.7 });
}
