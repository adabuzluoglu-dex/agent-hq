// Sanity checks for the floor plan: every hangout spot must be reachable
// from every agent's desk.
import { spots, deskSpots, bedSpots, findPath } from '../public/js/world.js';

let failures = 0;
const targets = [...spots, ...deskSpots, ...bedSpots];
for (const [i, desk] of deskSpots.entries()) {
  for (const s of targets) {
    if (!findPath(desk.x, desk.y, s.x, s.y)) {
      failures++;
      console.error(`office ${i} desk cannot reach ${s.room}/${s.tag} at (${s.x}, ${s.y})`);
    }
  }
}
console.log(failures ? `${failures} unreachable spots` : `OK: ${targets.length} spots reachable from all ${deskSpots.length} desks`);
process.exit(failures ? 1 : 0);
