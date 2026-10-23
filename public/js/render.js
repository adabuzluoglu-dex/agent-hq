import { W, H, rooms, roomOf, furniture, walls } from './world.js';

export const TW = 64; // tile width in world pixels
export const TH = 32;

export function iso(x, y, z = 0) {
  return [(x - y) * (TW / 2), (x + y) * (TH / 2) - z];
}

export function screenToGrid(wx, wy) {
  return [(wx / (TW / 2) + wy / (TH / 2)) / 2, (wy / (TH / 2) - wx / (TW / 2)) / 2];
}

// ---------- color helpers ----------

function parse(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function shade(hex, amount) {
  const [r, g, b] = parse(hex);
  const f = (c) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
export function mix(a, b, t) {
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const h = (v) => Math.round(v).toString(16).padStart(2, '0');
  return `#${h(r1 + (r2 - r1) * t)}${h(g1 + (g2 - g1) * t)}${h(b1 + (b2 - b1) * t)}`;
}

function poly(ctx, pts, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
}

// Draws an axis-aligned box; returns the corners of its two visible side
// faces so callers can paint details (screens, windows) on them.
export function drawBox(ctx, b, color) {
  const { x, y, z, w, d, h } = b;
  const top = [iso(x, y, z + h), iso(x + w, y, z + h), iso(x + w, y + d, z + h), iso(x, y + d, z + h)];
  const left = [iso(x, y + d, z), iso(x + w, y + d, z), iso(x + w, y + d, z + h), iso(x, y + d, z + h)];
  const right = [iso(x + w, y, z), iso(x + w, y + d, z), iso(x + w, y + d, z + h), iso(x + w, y, z + h)];
  poly(ctx, left, shade(color, -0.12));
  poly(ctx, right, shade(color, -0.28));
  poly(ctx, top, shade(color, 0.12));
  return { top, left, right };
}

// Point on a face: u along its width (0..1), v up its height (0..1).
function facePoint(face, u, v) {
  const [a, b, , d] = face;
  return [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v];
}
function faceQuad(face, u0, u1, v0, v1) {
  return [facePoint(face, u0, v0), facePoint(face, u1, v0), facePoint(face, u1, v1), facePoint(face, u0, v1)];
}

// ---------- scene ----------

export function floorColor(room, officeColors) {
  if (room.kind === 'office') return mix('#f3ece0', officeColors[room.office] || '#cccccc', 0.18);
  return room.floor;
}

function drawFloor(ctx, officeColors) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const room = roomOf(x, y);
      const base = floorColor(room, officeColors);
      const checker = (x + y) % 2 === 0 ? 0.04 : -0.02;
      const color = room.kind === 'kitchen' ? ((x + y) % 2 ? '#e8e4dc' : '#cfc8bb') : shade(base, checker);
      poly(ctx, [iso(x, y), iso(x + 1, y), iso(x + 1, y + 1), iso(x, y + 1)], color, 'rgba(0,0,0,0.05)');
    }
  }
}

function drawRug(ctx, b, officeColors) {
  const color = b.office !== undefined ? mix(officeColors[b.office] || '#999999', '#ffffff', 0.45) : b.color;
  poly(ctx, [iso(b.x, b.y, 1), iso(b.x + b.w, b.y, 1), iso(b.x + b.w, b.y + b.d, 1), iso(b.x, b.y + b.d, 1)], color);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  const m = 0.15;
  ctx.beginPath();
  for (const [i, p] of [iso(b.x + m, b.y + m, 1), iso(b.x + b.w - m, b.y + m, 1), iso(b.x + b.w - m, b.y + b.d - m, 1), iso(b.x + m, b.y + b.d - m, 1)].entries()) {
    if (i) ctx.lineTo(...p);
    else ctx.moveTo(...p);
  }
  ctx.closePath();
  ctx.stroke();
}

function skyColor(hour) {
  if (hour >= 7 && hour < 18) return '#9fd3f5';
  if (hour >= 18 && hour < 20) return '#f6a96b';
  if (hour >= 5 && hour < 7) return '#f3c8a8';
  return '#1e2a4a';
}

function drawWall(ctx, wall, t) {
  const h = wall.outer ? 70 : wall.front ? 8 : 18;
  const color = wall.outer ? '#e7dccb' : '#d3c9b8';
  const faces = drawBox(ctx, { x: wall.x, y: wall.y, z: 0, w: wall.w, d: wall.d, h }, color);
  if (wall.outer) {
    // windows on every third tile of the back walls
    const pos = wall.dir === 'h' ? wall.x : wall.y;
    if (pos % 3 === 1) {
      const face = wall.dir === 'h' ? faces.left : faces.right;
      poly(ctx, faceQuad(face, 0.15, 0.85, 0.35, 0.85), '#f8f5ef');
      poly(ctx, faceQuad(face, 0.2, 0.8, 0.4, 0.8), skyColor(t.hour));
      ctx.strokeStyle = '#f8f5ef';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(...facePoint(face, 0.5, 0.4));
      ctx.lineTo(...facePoint(face, 0.5, 0.8));
      ctx.stroke();
    }
    // skirting board
    const face = wall.dir === 'h' ? faces.left : faces.right;
    poly(ctx, faceQuad(face, 0, 1, 0, 0.06), '#b8a88f');
  }
}

function drawPiece(ctx, item, scene) {
  for (const b of item.boxes) {
    if (b.rug) continue;
    let color = b.color;
    if (b.blanket !== undefined) color = scene.officeColors[b.blanket] || '#94a3b8';
    if (b.round) {
      // a bushy plant crown
      const [cx, cy] = iso(b.x + b.w / 2, b.y + b.d / 2, b.z + b.h * 0.45);
      ctx.fillStyle = shade(color, -0.1);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 14, b.h * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = shade(color, 0.12);
      ctx.beginPath();
      ctx.ellipse(cx - 4, cy - 5, 8, b.h * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    const faces = drawBox(ctx, b, color);
    if (b.screen) {
      const on = b.tv || b.office === -1 || scene.workingOffices.has(b.office);
      let glow = '#1e293b';
      if (on) {
        if (b.tv) glow = `hsl(${(scene.time * 30) % 360},70%,60%)`;
        else if (b.office === -1) glow = '#22c55e';
        else glow = mix(scene.officeColors[b.office], '#ffffff', 0.35);
      }
      poly(ctx, faceQuad(faces.left, 0.08, 0.92, 0.12, 0.9), glow);
      if (on && !b.tv) {
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1;
        const scroll = (scene.time * 0.8) % 1;
        for (let i = 0; i < 4; i++) {
          const v = 0.2 + ((i * 0.18 + scroll) % 0.65);
          const len = 0.3 + ((i * 37) % 5) / 10;
          ctx.beginPath();
          ctx.moveTo(...facePoint(faces.left, 0.15, v));
          ctx.lineTo(...facePoint(faces.left, Math.min(0.85, 0.15 + len), v));
          ctx.stroke();
        }
      }
    }
    if (b.shelf) {
      const face = b.w > b.d ? faces.left : faces.right;
      const bookColors = ['#ef4444', '#3b82f6', '#eab308', '#22c55e', '#a855f7', '#f97316'];
      for (let row = 0; row < 3; row++) {
        const v0 = 0.1 + row * 0.3;
        poly(ctx, faceQuad(face, 0.05, 0.95, v0 - 0.02, v0), '#4a3121');
        for (let i = 0; i < 6; i++) {
          const u = 0.08 + i * 0.14;
          poly(ctx, faceQuad(face, u, u + 0.1, v0, v0 + 0.2 + ((i + row) % 3) * 0.02), bookColors[(i + row * 2) % 6]);
        }
      }
    }
    if (b.rack) {
      for (let i = 0; i < 7; i++) {
        const v = 0.12 + i * 0.12;
        poly(ctx, faceQuad(faces.left, 0.1, 0.9, v, v + 0.07), '#111827');
        const blink = Math.sin(scene.time * (3 + i) + b.x * 7) > 0.2;
        ctx.fillStyle = blink ? (i % 3 ? '#22c55e' : '#38bdf8') : '#14532d';
        const [px, py] = facePoint(faces.left, 0.8, v + 0.035);
        ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
      }
    }
    if (b.whiteboard) {
      ctx.lineWidth = 1.2;
      const lines = [['#2563eb', 0.15, 0.7, 0.75], ['#dc2626', 0.2, 0.55, 0.55], ['#16a34a', 0.15, 0.8, 0.35]];
      for (const [col, u0, u1, v] of lines) {
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(...facePoint(faces.right, u0, v));
        ctx.lineTo(...facePoint(faces.right, u1, v + 0.05));
        ctx.stroke();
      }
    }
  }
}

function drawLabel(ctx, room, text) {
  // text painted flat onto the floor, along the room's front edge
  // a little inside the room's front edge, so the low front wall doesn't cover it
  const [ox, oy] = iso(room.x + 0.35, room.y + room.h - 0.55);
  ctx.save();
  // local x runs along the grid's x axis, local y along its y axis
  ctx.transform(1, 0.5, -1, 0.5, ox, oy);
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = room.kind === 'server' ? 'rgba(255,255,255,0.35)' : 'rgba(40,30,20,0.38)';
  ctx.textBaseline = 'bottom';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// scene: { time, hour, officeColors[], workingOffices:Set, agents:[], labels:{roomId:text}, drawAgent }
export function drawScene(ctx, scene) {
  drawFloor(ctx, scene.officeColors);
  for (const item of furniture) if (item.kind === 'rug') for (const b of item.boxes) drawRug(ctx, b, scene.officeColors);
  for (const room of rooms) if (scene.labels[room.id]) drawLabel(ctx, room, scene.labels[room.id]);

  const drawables = [];
  for (const wall of walls) drawables.push({ key: wall.x + wall.w / 2 + wall.y + wall.d / 2, draw: () => drawWall(ctx, wall, scene) });
  for (const item of furniture) {
    if (item.kind === 'rug') continue;
    const b = item.boxes[0];
    drawables.push({ key: b.x + b.w / 2 + b.y + b.d / 2, draw: () => drawPiece(ctx, item, scene) });
  }
  for (const a of scene.agents) drawables.push({ key: a.x + a.y + (a.depthBias || 0), draw: () => scene.drawAgent(ctx, a) });
  drawables.sort((p, q) => p.key - q.key);
  for (const d of drawables) d.draw();
}

export function worldBounds() {
  return { minX: iso(0, H)[0], maxX: iso(W, 0)[0], minY: iso(0, 0, 80)[1], maxY: iso(W, H)[1] };
}
