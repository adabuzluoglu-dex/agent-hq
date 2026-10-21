// The HQ floor plan on a tile grid. x grows to the bottom-right of the
// screen, y to the bottom-left. Heights (z, h) are in screen pixels.
//
//   y 0-5   : offices 0-4
//   y 6-7   : north hallway
//   y 8-13  : living room | kitchen | meeting room | server room
//   y 14-15 : south hallway
//   y 16-21 : offices 5-9

export const W = 30;
export const H = 22;

export const rooms = [];
const roomAt = Array.from({ length: H }, () => new Array(W).fill(null));

function addRoom(id, kind, x, y, w, h, floor, extra = {}) {
  const room = { id, kind, x, y, w, h, floor, ...extra };
  rooms.push(room);
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) roomAt[j][i] = room;
  return room;
}

for (let i = 0; i < 5; i++) addRoom(`office${i}`, 'office', i * 6, 0, 6, 6, null, { office: i, doorSide: 'south' });
addRoom('hallN', 'hallway', 0, 6, 30, 2, '#d9d3c7');
addRoom('living', 'living', 0, 8, 12, 6, '#c9a27a');
addRoom('kitchen', 'kitchen', 12, 8, 6, 6, '#e8e4dc');
addRoom('meeting', 'meeting', 18, 8, 6, 6, '#b8c4cf');
addRoom('server', 'server', 24, 8, 6, 6, '#5d6773');
addRoom('hallS', 'hallway', 0, 14, 30, 2, '#d9d3c7');
for (let i = 0; i < 5; i++) addRoom(`office${i + 5}`, 'office', i * 6, 16, 6, 6, null, { office: i + 5, doorSide: 'north' });

export function roomOf(x, y) {
  return roomAt[y]?.[x] ?? null;
}

export function officeRoom(index) {
  return rooms.find((r) => r.office === index);
}

// Doors are openings between two neighbouring tiles of different rooms.
const doors = new Set();
const doorKey = (x1, y1, x2, y2) => (x1 + y1 * W < x2 + y2 * W ? `${x1},${y1}|${x2},${y2}` : `${x2},${y2}|${x1},${y1}`);
function addDoor(x1, y1, x2, y2) {
  doors.add(doorKey(x1, y1, x2, y2));
}
for (let i = 0; i < 5; i++) {
  addDoor(i * 6 + 3, 5, i * 6 + 3, 6);
  addDoor(i * 6 + 3, 16, i * 6 + 3, 15);
}
for (const x of [3, 8, 15, 21, 27]) {
  addDoor(x, 8, x, 7);
  addDoor(x, 13, x, 14);
}
addDoor(11, 10, 12, 10); // living room <-> kitchen
addDoor(11, 11, 12, 11);

export function isDoor(x1, y1, x2, y2) {
  return doors.has(doorKey(x1, y1, x2, y2));
}

// ---------- furniture ----------
// Every piece is a list of boxes. `block: false` lets agents walk over it.

export const furniture = [];
const blocked = Array.from({ length: H }, () => new Array(W).fill(false));

function piece(boxes, { block = true, kind = 'box', data } = {}) {
  const item = { boxes, kind, data };
  furniture.push(item);
  if (block) {
    for (const b of boxes) {
      if (b.z > 0) continue;
      for (let j = Math.floor(b.y); j < Math.ceil(b.y + b.d); j++)
        for (let i = Math.floor(b.x); i < Math.ceil(b.x + b.w); i++) if (blocked[j]) blocked[j][i] = true;
    }
  }
  return item;
}

const box = (x, y, z, w, d, h, color, extra = {}) => ({ x, y, z, w, d, h, color, ...extra });

function plant(x, y, size = 1) {
  piece([box(x, y, 0, 0.5, 0.5, 12 * size, '#9a6b47'), box(x - 0.05, y - 0.05, 12 * size, 0.6, 0.6, 22 * size, '#3f9b5a', { round: true })]);
}

// Spots are places agents walk to and hang out at.
export const spots = [];
function spot(x, y, room, { z = 0, pose = 'stand', face = 'down', tag = '' } = {}) {
  spots.push({ x, y, z, pose, face, room, tag });
}

// Offices: desk + computer, bookshelf, bed, plant, rug.
export const deskSpots = [];
export const bedSpots = [];
for (let i = 0; i < 10; i++) {
  const r = officeRoom(i);
  const ox = r.x;
  const oy = r.y;
  piece([box(ox + 0.6, oy + 0.6, 0, 3.0, 2.4, 1, null, { rug: true, office: i })], { block: false, kind: 'rug' });
  piece([
    box(ox + 1.2, oy + 1, 0, 2.2, 0.9, 22, '#8b5e3c'),
    box(ox + 1.9, oy + 1.1, 22, 0.9, 0.18, 20, '#1d2330', { screen: true, office: i }),
    box(ox + 1.4, oy + 1.25, 22, 0.4, 0.3, 3, '#e8e8e8'),
  ], { kind: 'desk', data: { office: i } });
  piece([box(ox + 4.2, oy + 0.08, 0, 1.6, 0.45, 50, '#6d4a30', { shelf: true })]);
  piece([
    box(ox + 4.1, oy + 2.4, 0, 1.7, 2.2, 12, '#e9e4da'),
    box(ox + 4.1, oy + 2.4, 12, 1.7, 0.55, 5, '#ffffff'),
    box(ox + 4.1, oy + 3.0, 12, 1.7, 1.6, 4, null, { blanket: i }),
  ], { kind: 'bed', data: { office: i } });
  plant(ox + 0.25, oy + 4.9);
  deskSpots[i] = { x: ox + 2.3, y: oy + 2.35, z: 0, pose: 'sit', face: 'up', room: r.id, tag: 'desk' };
  bedSpots[i] = { x: ox + 4.95, y: oy + 2.7, z: 14, pose: 'sleep', face: 'down', room: r.id, tag: 'bed' };
}

// Living room
piece([box(2.2, 9.6, 0, 7.5, 3.6, 1, '#b54c4c', { rug: true })], { block: false, kind: 'rug' });
piece([box(4.6, 8.12, 0, 2.8, 0.5, 16, '#3a3a3a'), box(4.8, 8.25, 16, 2.4, 0.15, 30, '#111827', { screen: true, tv: true })]);
piece([box(3.6, 11.6, 0, 4.8, 0.9, 14, '#4b6584'), box(3.6, 12.25, 14, 4.8, 0.25, 16, '#3c5270'), box(3.4, 11.6, 0, 0.3, 0.9, 20, '#3c5270'), box(8.3, 11.6, 0, 0.3, 0.9, 20, '#3c5270')]);
piece([box(4.8, 9.15, 0, 2.4, 0.7, 10, '#8d6e63')]);
piece([box(0.15, 9.2, 0, 0.9, 0.9, 14, '#a16207'), box(0.15, 9.2, 14, 0.9, 0.25, 14, '#92400e')]);
piece([box(9.8, 8.6, 0, 1.4, 0.7, 22, '#6b4f3a'), box(10.0, 8.7, 22, 1.0, 0.5, 4, '#2f855a')]); // ping-pong-ish side table
piece([box(0.1, 11.2, 0, 0.45, 2, 46, '#6d4a30', { shelf: true })]);
plant(0.3, 13.3, 1.2);
plant(11.2, 13.3, 1.2);
for (const sx of [4.3, 5.4, 6.6, 7.7]) spot(sx, 11.85, 'living', { z: 9, pose: 'sit', face: 'up', tag: 'sofa' });
spot(0.6, 9.65, 'living', { z: 10, pose: 'sit', face: 'right', tag: 'armchair' });
spot(3.5, 9.4, 'living', { tag: 'tv', face: 'up' });
spot(9.5, 10.5, 'living', { tag: 'chat', face: 'right' });
spot(10.5, 10.5, 'living', { tag: 'chat', face: 'left' });
spot(2.6, 11.2, 'living', { tag: 'stretch' });

// Kitchen
piece([box(12.1, 8.1, 0, 2.7, 0.75, 22, '#cbd5e1'), box(12.1, 8.1, 22, 2.7, 0.75, 3, '#475569')]);
piece([box(16.0, 8.1, 0, 1.9, 0.75, 22, '#cbd5e1'), box(16.0, 8.1, 22, 1.9, 0.75, 3, '#475569'), box(16.6, 8.2, 25, 0.5, 0.4, 10, '#b91c1c')]);
piece([box(17.1, 9.4, 0, 0.8, 1.0, 52, '#e5e7eb')]);
piece([box(13.4, 10.9, 0, 2.2, 1.3, 18, '#a47148')]);
for (const [sx, sy, face] of [[13.0, 11.3, 'right'], [16.0, 11.3, 'left'], [14.0, 12.65, 'up'], [15.0, 12.65, 'up']]) spot(sx, sy, 'kitchen', { z: 6, pose: 'sit', face, tag: 'eat' });
spot(16.85, 9.25, 'kitchen', { tag: 'coffee', face: 'up' });
spot(13.2, 9.3, 'kitchen', { tag: 'cook', face: 'up' });
plant(12.2, 13.3);

// Meeting room
piece([box(19.4, 9.9, 0, 3.4, 1.6, 18, '#e2e8f0'), box(19.4, 9.9, 18, 3.4, 1.6, 2, '#94a3b8')]);
piece([box(18.08, 9.3, 12, 0.1, 2.2, 30, '#f8fafc', { whiteboard: true })], { block: false });
for (const [sx, sy, face] of [[19.8, 9.45, 'down'], [21.1, 9.45, 'down'], [22.4, 9.45, 'down'], [19.8, 11.95, 'up'], [21.1, 11.95, 'up'], [22.4, 11.95, 'up'], [23.3, 10.7, 'left']])
  spot(sx, sy, 'meeting', { z: 6, pose: 'sit', face, tag: 'meeting' });
spot(18.6, 10.5, 'meeting', { tag: 'present', face: 'left' });
plant(23.3, 13.2);

// Server room
for (const rx of [24.1, 25.1, 28.1, 29.05]) piece([box(rx, 9.2, 0, 0.8, 1.0, 58, '#1f2937', { rack: true })]);
piece([box(24.2, 12.6, 0, 2.4, 0.8, 20, '#374151'), box(24.8, 12.62, 20, 1.2, 0.15, 16, '#0f172a', { screen: true, office: -1 })]);
spot(25.4, 11.8, 'server', { tag: 'console', face: 'down' });
spot(27.5, 9.6, 'server', { tag: 'inspect', face: 'right' });

// Hallways
for (const px of [0.3, 11.4, 17.4, 23.4, 29.3]) {
  plant(px, 6.2);
  plant(px, 15.3);
}
piece([box(13.2, 14.2, 0, 0.5, 0.5, 30, '#93c5fd')]); // water cooler
spot(13.95, 14.75, 'hallS', { tag: 'water', face: 'left' });
spot(6, 6.9, 'hallN', { tag: 'walk' });
spot(19, 7.1, 'hallN', { tag: 'walk' });
spot(9, 14.9, 'hallS', { tag: 'walk' });
spot(25, 14.8, 'hallS', { tag: 'walk' });

export function isBlocked(x, y) {
  return x < 0 || y < 0 || x >= W || y >= H || blocked[y][x];
}

// ---------- pathfinding (BFS on tiles) ----------

function canStep(x1, y1, x2, y2) {
  if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) return false;
  return roomAt[y1][x1] === roomAt[y2][x2] || isDoor(x1, y1, x2, y2);
}

// Returns tile-center waypoints from (sx,sy) to the tile containing (tx,ty).
// The goal tile itself may be blocked (e.g. a sofa seat).
export function findPath(sx, sy, tx, ty) {
  const start = [Math.floor(sx), Math.floor(sy)];
  const goal = [Math.floor(tx), Math.floor(ty)];
  const key = (x, y) => y * W + x;
  const prev = new Map([[key(...start), null]]);
  const queue = [start];
  while (queue.length) {
    const [x, y] = queue.shift();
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
// that is not a door. Returned once per edge, as thin boxes.
export const walls = [];
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const r = roomAt[y][x];
    const outer = (cond) => cond;
    if (y === 0 || (roomAt[y - 1][x] !== r && !isDoor(x, y, x, y - 1)))
      walls.push({ x, y: y - 0.06, w: 1, d: 0.12, outer: outer(y === 0), dir: 'h' });
    if (x === 0 || (roomAt[y][x - 1] !== r && !isDoor(x, y, x - 1, y)))
      walls.push({ x: x - 0.06, y, w: 0.12, d: 1, outer: outer(x === 0), dir: 'v' });
    if (y === H - 1) walls.push({ x, y: H - 0.06, w: 1, d: 0.12, front: true, dir: 'h' });
    if (x === W - 1) walls.push({ x: W - 0.06, y, w: 0.12, d: 1, front: true, dir: 'v' });
  }
}
