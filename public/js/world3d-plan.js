// The city plan round the 3D headquarters: where the streets run, how big
// a block is, how tall a neighbour may be, how many windows are lit at an
// hour. Plain numbers (no three.js), so the checks run it in Node.

import { H, W } from './world.js';

export const GROUND = -0.45; // the lot and the sidewalks (the HQ's floor is at 0)
export const ROAD = -0.6; // the streets
export const PITCH_X = 74; // one block and one street, east-west
export const PITCH_Z = 60; // one block and one street, north-south
export const STREET = 12; // a street: two lanes and a parking lane each side
export const WALK = 4; // a sidewalk
// the camera never looks lower than this over the horizon (World3D's controls)
export const MIN_ELEVATION = 0.42; // radians (about 24°)

export const roadX = (i) => -19 + PITCH_X * i; // the north-south streets' middles
export const roadZ = (j) => -19 + PITCH_Z * j; // the east-west streets' middles
// block (i, j): between streets i and i + 1 (x), j and j + 1 (z); the HQ's is (0, 0)
export const blockOuter = (i, j) => ({ x0: roadX(i) + STREET / 2, x1: roadX(i + 1) - STREET / 2, z0: roadZ(j) + STREET / 2, z1: roadZ(j + 1) - STREET / 2 });
export const inset = (r, d) => ({ x0: r.x0 + d, x1: r.x1 - d, z0: r.z0 + d, z1: r.z1 - d });

// Which way a direction of the plan (world.js) points: [x, z].
export const FACE = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

// Furniture only the 3D headquarters has, on the plan like world.js's items
// (world3d-rooms.js builds it, world3d-nav.js leads people round it).
const extra = (kind, x, y, w, d) => ({ kind, x, y, w, d });
export const EXTRAS = [
  extra('coffeetable', 1.98, 10.4, 0.62, 1.2), // the lobby, between the sofa and the fire: a chess set on it
  extra('sidetable', 1.8, 12.95, 0.44, 0.36), // beside the armchair
  extra('loungechair', 34.3, 4.75, 0.9, 0.9), // the library's quiet corner
  extra('loungetable', 35.25, 5.4, 0.5, 0.5),
  extra('chesterfield', 30.85, 13.02, 1.8, 0.8), // the treasury
  extra('steelshelf', 30.08, 20.45, 0.46, 1.46), // the maker lab
  extra('cubes', 23.06, 15.6, 1.08, 0.36), // the south corridor
  extra('plant', 29.1, 13.15, 0.4, 0.4),
  extra('plant', 18.25, 13.1, 0.4, 0.4),
];

// the floor's own rectangle
export const FLOOR = { x0: 0, x1: W, z0: 0, z1: H };
// how far a rectangle is from the floor (metres, on the ground)
export const gapToFloor = (r) => Math.hypot(Math.max(0, FLOOR.x0 - r.x1, r.x0 - FLOOR.x1), Math.max(0, FLOOR.z0 - r.z1, r.z0 - FLOOR.z1));

// The tallest a building may be there: from the lowest camera angle and any
// point of the floor, it stays under the line of sight (so a neighbour never
// stands between the camera and an agent). Past 150 m the camera can't get
// behind it: any height.
export const maxHeight = (r) => {
  const e = gapToFloor(r);
  return e > 150 ? Infinity : Math.max(5.5, Math.tan(MIN_ELEVATION) * e * 0.92);
};

// The share of a city's windows lit at an hour of the night.
export function litShare(hour) {
  const keys = [[0, 0.2], [2, 0.11], [4.5, 0.08], [6.5, 0.24], [8, 0.32], [17, 0.46], [19, 0.64], [21.5, 0.58], [23, 0.36], [24, 0.2]];
  const h = ((hour % 24) + 24) % 24;
  for (let k = 1; k < keys.length; k++) {
    if (h <= keys[k][0]) {
      const [h0, v0] = keys[k - 1];
      const [h1, v1] = keys[k];
      return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
    }
  }
  return 0.2;
}

// The traffic lights' cycle (seconds): east-west green, amber, all red,
// north-south green, amber, all red.
export function signalAt(axis, t) {
  const s = ((t % 40) + 40) % 40;
  const ew = s < 16 ? 'green' : s < 19 ? 'amber' : 'red';
  const ns = s >= 21 && s < 35 ? 'green' : s >= 35 && s < 38 ? 'amber' : 'red';
  return axis === 'ew' ? ew : ns;
}
