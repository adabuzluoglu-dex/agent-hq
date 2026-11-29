// Floors, rugs and walls of the guild hall, drawn once into the cached
// background (see render.js). Everything is procedural and seeded, so the
// map looks the same every time without image files.
import { iso, shade, mix, rgba, rng, hash, poly, faces, facePoint, faceQuad, INK, flame, glow } from './iso.js';
import { themed, themeVersion } from './tint.js';

export const BACK_H = 104; // the tall outer walls
export const INNER_H = 34; // cut-away walls between rooms
export const FRONT_H = 16; // the low rim at the front edge
const POST_H = 46;

// ---------- floors ----------

// Draws `fn` in the room's own floor space: u along x, v along y, in tiles.
function inRoomSpace(ctx, rx, ry, fn) {
  const [ox, oy] = iso(rx, ry);
  ctx.save();
  ctx.transform(32, 16, -32, 16, ox, oy);
  fn();
  ctx.restore();
}

const FLOORS = {
  office: { kind: 'planks', base: '#7a4c2c' },
  library: { kind: 'parquet', base: '#6b4227' },
  hallway: { kind: 'cobble', base: '#6b665f' },
  hall: { kind: 'flagstone', base: '#857a6b' },
  tavern: { kind: 'planks', base: '#5a3a24', rows: 3 },
  warroom: { kind: 'tiles', base: '#6f727a' },
  vault: { kind: 'slate', base: '#33364a' },
  treasury: { kind: 'marble', base: '#cdbfa6' },
  forge: { kind: 'flagstone', base: '#4c433d', scorched: true },
};

function planks(ctx, w, h, base, r, rows = 4) {
  ctx.fillStyle = shade(base, -0.55);
  ctx.fillRect(0, 0, w, h);
  const rowH = 1 / rows;
  for (let row = 0; row * rowH < h; row++) {
    const v0 = row * rowH;
    let u = -r() * 2;
    while (u < w) {
      const len = 1.1 + r() * 1.7;
      const a = Math.max(0, u);
      const b = Math.min(w, u + len);
      if (b - a > 0.05) {
        const c = shade(base, (r() - 0.5) * 0.26);
        ctx.fillStyle = c;
        ctx.fillRect(a + 0.012, v0 + 0.012, b - a - 0.024, rowH - 0.024);
        // grain
        ctx.strokeStyle = rgba(base, 0.0);
        ctx.strokeStyle = 'rgba(30,15,5,0.22)';
        ctx.lineWidth = 0.012;
        for (let g = 0; g < 2; g++) {
          const gv = v0 + rowH * (0.3 + g * 0.35 + (r() - 0.5) * 0.1);
          ctx.beginPath();
          ctx.moveTo(a + 0.05, gv);
          ctx.bezierCurveTo(a + (b - a) * 0.3, gv + (r() - 0.5) * 0.05, a + (b - a) * 0.7, gv + (r() - 0.5) * 0.05, b - 0.05, gv);
          ctx.stroke();
        }
        // a highlight along the top edge of the plank
        ctx.fillStyle = 'rgba(255,220,170,0.07)';
        ctx.fillRect(a + 0.012, v0 + 0.012, b - a - 0.024, rowH * 0.18);
        if (r() < 0.25) {
          ctx.fillStyle = 'rgba(40,20,8,0.45)';
          ctx.beginPath();
          ctx.ellipse(a + (b - a) * r(), v0 + rowH / 2, 0.05, 0.025, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // nails at the plank ends
        ctx.fillStyle = 'rgba(25,20,18,0.6)';
        for (const nu of [a + 0.06, b - 0.06]) {
          ctx.fillRect(nu - 0.012, v0 + rowH * 0.3, 0.024, 0.024);
          ctx.fillRect(nu - 0.012, v0 + rowH * 0.62, 0.024, 0.024);
        }
      }
      u += len;
    }
  }
}

function parquet(ctx, w, h, base, r) {
  ctx.fillStyle = shade(base, -0.5);
  ctx.fillRect(0, 0, w, h);
  const s = 0.5;
  for (let j = 0; j * s < h; j++) {
    for (let i = 0; i * s < w; i++) {
      const across = (i + j) % 2 === 0;
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = shade(base, (r() - 0.5) * 0.24 + (across ? 0.04 : -0.04));
        const t = s / 3;
        if (across) ctx.fillRect(i * s + 0.01, j * s + k * t + 0.008, s - 0.02, t - 0.016);
        else ctx.fillRect(i * s + k * t + 0.008, j * s + 0.01, t - 0.016, s - 0.02);
      }
    }
  }
}

function cobble(ctx, w, h, base, r) {
  ctx.fillStyle = shade(base, -0.55);
  ctx.fillRect(0, 0, w, h);
  const cell = 0.34;
  for (let j = 0; j * cell < h + cell; j++) {
    for (let i = 0; i * cell < w + cell; i++) {
      const cx = i * cell + (j % 2 ? cell / 2 : 0) + (r() - 0.5) * 0.08;
      const cy = j * cell + (r() - 0.5) * 0.08;
      const rad = cell * (0.4 + r() * 0.1);
      const sides = 6 + Math.floor(r() * 3);
      const pts = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const rr = rad * (0.82 + r() * 0.25);
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
      }
      const c = shade(base, (r() - 0.5) * 0.3);
      poly(ctx, pts, c);
      ctx.fillStyle = 'rgba(255,245,225,0.1)';
      ctx.beginPath();
      ctx.ellipse(cx - rad * 0.2, cy - rad * 0.25, rad * 0.5, rad * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
      if (r() < 0.08) {
        ctx.fillStyle = 'rgba(70,110,50,0.55)';
        ctx.beginPath();
        ctx.ellipse(cx + rad * 0.9, cy + rad * 0.3, 0.06, 0.04, r() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function flagstone(ctx, w, h, base, r, scorched) {
  ctx.fillStyle = shade(base, -0.55);
  ctx.fillRect(0, 0, w, h);
  let v = 0;
  while (v < h) {
    const rowH = Math.min(h - v, 0.5 + r() * 0.45);
    let u = -r() * 0.6;
    while (u < w) {
      const len = 0.55 + r() * 0.75;
      const a = Math.max(0, u);
      const b = Math.min(w, u + len);
      if (b - a > 0.08) {
        const c = shade(base, (r() - 0.5) * 0.28);
        const j = () => (r() - 0.5) * 0.03;
        poly(ctx, [[a + 0.025 + j(), v + 0.025 + j()], [b - 0.025 + j(), v + 0.025 + j()], [b - 0.025 + j(), v + rowH - 0.025 + j()], [a + 0.025 + j(), v + rowH - 0.025 + j()]], c);
        ctx.fillStyle = 'rgba(255,240,220,0.07)';
        ctx.fillRect(a + 0.03, v + 0.03, b - a - 0.06, rowH * 0.2);
        if (r() < 0.22) {
          ctx.strokeStyle = 'rgba(20,14,10,0.45)';
          ctx.lineWidth = 0.014;
          ctx.beginPath();
          let px = a + (b - a) * r();
          let py = v + 0.05;
          ctx.moveTo(px, py);
          for (let k = 0; k < 4; k++) {
            px += (r() - 0.5) * 0.15;
            py += rowH * 0.22;
            ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        if (scorched && r() < 0.35) {
          ctx.strokeStyle = `rgba(255,${100 + Math.floor(r() * 60)},30,0.35)`;
          ctx.lineWidth = 0.012;
          ctx.beginPath();
          ctx.moveTo(a + 0.1, v + rowH * r());
          ctx.lineTo(b - 0.1, v + rowH * r());
          ctx.stroke();
        }
      }
      u += len;
    }
    v += rowH;
  }
  if (scorched) {
    // soot around the furnace corner
    const g = ctx.createRadialGradient(0.8, 1.2, 0.1, 0.8, 1.2, 3);
    g.addColorStop(0, 'rgba(10,8,8,0.55)');
    g.addColorStop(1, 'rgba(10,8,8,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}

function tiles(ctx, w, h, base, r) {
  const s = 0.5;
  for (let j = 0; j * s < h; j++) {
    for (let i = 0; i * s < w; i++) {
      const dark = (i + j) % 2;
      ctx.fillStyle = shade(base, (dark ? -0.18 : 0.05) + (r() - 0.5) * 0.06);
      ctx.fillRect(i * s, j * s, s, s);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(i * s, j * s, s, 0.04);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.fillRect(i * s, j * s + s - 0.025, s, 0.025);
    }
  }
  // a compass rose in the middle of the war room
  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(210,180,110,0.55)';
  ctx.lineWidth = 0.03;
  ctx.beginPath();
  ctx.arc(0, 0, 1.25, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 1.05, 0, Math.PI * 2);
  ctx.stroke();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const len = k % 2 ? 0.7 : 1.15;
    ctx.fillStyle = k % 2 ? 'rgba(160,130,70,0.5)' : 'rgba(220,190,120,0.65)';
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a + 0.35) * 0.18, Math.sin(a + 0.35) * 0.18);
    ctx.lineTo(Math.cos(a - 0.35) * 0.18, Math.sin(a - 0.35) * 0.18);
    ctx.fill();
  }
  ctx.restore();
}

function slate(ctx, w, h, base, r) {
  const s = 0.5;
  for (let j = 0; j * s < h; j++) {
    for (let i = 0; i * s < w; i++) {
      ctx.fillStyle = shade(base, (r() - 0.5) * 0.22);
      ctx.fillRect(i * s + 0.012, j * s + 0.012, s - 0.024, s - 0.024);
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 0.02;
  for (let i = 0; i <= w / s; i++) {
    ctx.beginPath();
    ctx.moveTo(i * s, 0);
    ctx.lineTo(i * s, h);
    ctx.stroke();
  }
  for (let j = 0; j <= h / s; j++) {
    ctx.beginPath();
    ctx.moveTo(0, j * s);
    ctx.lineTo(w, j * s);
    ctx.stroke();
  }
  // faint rune grooves
  ctx.strokeStyle = 'rgba(120,190,255,0.16)';
  ctx.lineWidth = 0.02;
  for (let k = 0; k < 14; k++) {
    const x0 = r() * w;
    const y0 = r() * h;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + (r() - 0.5) * 0.5, y0 + (r() - 0.5) * 0.5);
    ctx.lineTo(x0 + (r() - 0.5) * 0.5, y0 + (r() - 0.5) * 0.5);
    ctx.stroke();
  }
}

function marble(ctx, w, h, base, r) {
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      ctx.fillStyle = shade(base, (r() - 0.5) * 0.08 + ((i + j) % 2 ? -0.06 : 0.04));
      ctx.fillRect(i, j, 1, 1);
      ctx.strokeStyle = 'rgba(120,110,100,0.28)';
      ctx.lineWidth = 0.012;
      for (let k = 0; k < 2; k++) {
        ctx.beginPath();
        ctx.moveTo(i + r(), j);
        ctx.bezierCurveTo(i + r(), j + 0.3, i + r(), j + 0.7, i + r(), j + 1);
        ctx.stroke();
      }
    }
  }
  ctx.strokeStyle = 'rgba(200,160,60,0.6)';
  ctx.lineWidth = 0.025;
  for (let i = 0; i <= w; i++) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, h);
    ctx.stroke();
  }
  for (let j = 0; j <= h; j++) {
    ctx.beginPath();
    ctx.moveTo(0, j);
    ctx.lineTo(w, j);
    ctx.stroke();
  }
}

// Shadow along the room's back walls, so the walls feel solid.
function wallShadow(ctx, w, h) {
  let g = ctx.createLinearGradient(0, 0, 0, 0.6);
  g.addColorStop(0, 'rgba(0,0,0,0.42)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, 0.6);
  g = ctx.createLinearGradient(0, 0, 0.6, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.42)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 0.6, h);
}

export function drawFloor(ctx, room) {
  const spec = FLOORS[room.kind] || FLOORS.hallway;
  const r = rng(hash(room.x, room.y, 7));
  inRoomSpace(ctx, room.x, room.y, () => {
    const { w, h } = room;
    if (spec.kind === 'planks') planks(ctx, w, h, spec.base, r, spec.rows);
    else if (spec.kind === 'parquet') parquet(ctx, w, h, spec.base, r);
    else if (spec.kind === 'cobble') cobble(ctx, w, h, spec.base, r);
    else if (spec.kind === 'flagstone') flagstone(ctx, w, h, spec.base, r, spec.scorched);
    else if (spec.kind === 'tiles') tiles(ctx, w, h, spec.base, r);
    else if (spec.kind === 'slate') slate(ctx, w, h, spec.base, r);
    else if (spec.kind === 'marble') marble(ctx, w, h, spec.base, r);
    wallShadow(ctx, w, h);
  });
}

// ---------- rugs ----------

export function drawRug(ctx, it, look) {
  const r = rng(hash(it.x, it.y, 3));
  inRoomSpace(ctx, it.x, it.y, () => {
    const { w, d } = it;
    if (it.data.runes) {
      // the vault's rune circle (it glows when the AI works; see drawRunesGlow)
      ctx.save();
      ctx.translate(w / 2, d / 2);
      ctx.strokeStyle = 'rgba(140,200,255,0.35)';
      for (const [rad, lw] of [[1.25, 0.05], [1.05, 0.025], [0.55, 0.03]]) {
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.font = '0.22px serif';
      ctx.fillStyle = 'rgba(150,210,255,0.4)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const runes = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃ';
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        ctx.save();
        ctx.translate(Math.cos(a) * 1.15, Math.sin(a) * 1.15);
        ctx.rotate(a + Math.PI / 2);
        ctx.fillText(runes[k], 0, 0);
        ctx.restore();
      }
      ctx.restore();
      return;
    }
    const color = it.data.office !== undefined ? look.office(it.data.office).color : it.data.color;
    const base = mix(color, '#1a1010', 0.35);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0.05, 0.08, w, d);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, d);
    const border = it.data.grand ? '#c9a04a' : mix(color, '#e8d6b0', 0.45);
    ctx.strokeStyle = border;
    ctx.lineWidth = 0.08;
    ctx.strokeRect(0.12, 0.12, w - 0.24, d - 0.24);
    ctx.lineWidth = 0.03;
    ctx.strokeRect(0.25, 0.25, w - 0.5, d - 0.5);
    // a pattern of diamonds
    ctx.fillStyle = rgba(border.startsWith('#') ? border : '#c9a04a', 0.55);
    const step = 0.5;
    for (let u = 0.55; u < w - 0.4; u += step) {
      for (let v = 0.55; v < d - 0.4; v += step) {
        if ((Math.round(u / step) + Math.round(v / step)) % 2) continue;
        ctx.beginPath();
        ctx.moveTo(u, v - 0.12);
        ctx.lineTo(u + 0.12, v);
        ctx.lineTo(u, v + 0.12);
        ctx.lineTo(u - 0.12, v);
        ctx.fill();
      }
    }
    if (it.data.grand) {
      // a medallion in the middle
      ctx.save();
      ctx.translate(w / 2, d / 2);
      ctx.fillStyle = '#5e1717';
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.1, 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d8b25a';
      ctx.lineWidth = 0.06;
      ctx.stroke();
      ctx.fillStyle = '#d8b25a';
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(Math.cos(a) * 0.55, Math.sin(a) * 0.45, 0.14, 0.07, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    // fringe on the short ends
    ctx.strokeStyle = mix(color, '#f0e2c0', 0.6);
    ctx.lineWidth = 0.02;
    for (let v = 0.05; v < d; v += 0.07) {
      ctx.beginPath();
      ctx.moveTo(0, v);
      ctx.lineTo(-0.1, v + (r() - 0.5) * 0.03);
      ctx.moveTo(w, v);
      ctx.lineTo(w + 0.1, v + (r() - 0.5) * 0.03);
      ctx.stroke();
    }
  });
}

// ---------- walls ----------

const STONE = '#77706a';

// Stone bricks on a wall face (face corners from iso.faces); `len` is the
// face's width in tiles and `h` its height in pixels.
function bricks(ctx, face, len, h, r, base = STONE, rowPx = 9) {
  poly(ctx, face, shade(base, -0.5));
  const rows = Math.max(1, Math.round(h / rowPx));
  const perTile = 3.4;
  for (let row = 0; row < rows; row++) {
    const v0 = row / rows;
    const v1 = (row + 1) / rows;
    const count = Math.max(1, Math.round(len * perTile));
    const off = row % 2 ? 0.5 / count : 0;
    for (let k = -1; k < count; k++) {
      const u0 = Math.max(0, k / count + off);
      const u1 = Math.min(1, (k + 1) / count + off);
      if (u1 - u0 < 0.02) continue;
      const c = shade(base, (r() - 0.5) * 0.3 - (row === 0 ? 0.12 : 0));
      const gapU = 0.012 / Math.max(0.3, len);
      const gapV = 0.9 / h;
      poly(ctx, faceQuad(face, u0 + gapU, u1 - gapU, v0 + gapV, v1 - gapV), c);
      // the brick's lit upper edge
      poly(ctx, faceQuad(face, u0 + gapU, u1 - gapU, v1 - gapV - 1.3 / h, v1 - gapV), 'rgba(255,240,215,0.09)');
      if (r() < 0.05) poly(ctx, faceQuad(face, u0 + (u1 - u0) * 0.3, u0 + (u1 - u0) * 0.6, v0 + gapV, v0 + (v1 - v0) * 0.45), 'rgba(80,120,60,0.45)');
    }
  }
}

function capStones(ctx, top, r) {
  poly(ctx, top, shade('#8d867e', (r() - 0.5) * 0.15));
  poly(ctx, top, null, 'rgba(20,14,10,0.6)', 0.8);
}

// The tall outer walls along x = 0 and y = 0, with their decorations.
export function drawBackWall(ctx, wall, decor, look) {
  const r = rng(hash(wall.tx, wall.ty, wall.dir === 'h' ? 1 : 2));
  const f = faces(wall.x, wall.y, 0, wall.w, wall.d, BACK_H);
  const face = wall.dir === 'h' ? f.left : f.right;
  const side = wall.dir === 'h' ? f.right : f.left;
  poly(ctx, side, shade(STONE, -0.45));
  bricks(ctx, face, 1, BACK_H, r, wall.dir === 'h' ? '#7b746d' : '#6a645e');
  // a darker plinth and a cornice
  poly(ctx, faceQuad(face, 0, 1, 0, 0.07), 'rgba(15,10,8,0.45)');
  poly(ctx, faceQuad(face, 0, 1, 0.93, 1), 'rgba(255,240,220,0.08)');
  capStones(ctx, f.top, r);
  // light from the room falls on the wall from below
  const g = ctx.createLinearGradient(0, facePoint(face, 0.5, 0)[1], 0, facePoint(face, 0.5, 1)[1]);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.28)');
  poly(ctx, face, g);
  for (const d of decor) drawWallDecor(ctx, face, d, look, r);
  if (r() < 0.12) cobweb(ctx, facePoint(face, wall.dir === 'h' ? 0.02 : 0.98, 0.98), wall.dir === 'h' ? 1 : -1);
}

function cobweb(ctx, [x, y], dir) {
  ctx.strokeStyle = 'rgba(230,230,230,0.28)';
  ctx.lineWidth = 0.6;
  for (let k = 0; k < 5; k++) {
    const a = (k / 4) * (Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * 16 * dir, y + Math.sin(a) * 16);
    ctx.stroke();
  }
  for (const rad of [6, 11, 15]) {
    ctx.beginPath();
    ctx.arc(x, y, rad, dir > 0 ? 0 : Math.PI / 2, dir > 0 ? Math.PI / 2 : Math.PI);
    ctx.stroke();
  }
}

function drawWallDecor(ctx, face, d, look, r) {
  if (d.kind === 'window') {
    // a pointed arch window; the glass is painted each frame (sky colour)
    const frame = archPath(face, 0.24, 0.76, 0.38, 0.86);
    ctx.fillStyle = '#4b4540';
    ctx.fill(frame);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.stroke(frame);
  }
  if (d.kind === 'torch') {
    // iron sconce; the flame is live
    const [x, y] = facePoint(face, 0.5, 0.56);
    ctx.fillStyle = '#2b2b30';
    ctx.fillRect(x - 2, y - 2, 4, 9);
    ctx.fillRect(x - 5, y + 5, 10, 3);
    ctx.fillStyle = '#5b3a1e';
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 4);
    ctx.lineTo(x + 3, y - 4);
    ctx.lineTo(x + 1.5, y + 3);
    ctx.lineTo(x - 1.5, y + 3);
    ctx.fill();
  }
  if (d.kind === 'banner') {
    const o = look.office(d.data.office);
    const top = 0.9;
    const bottom = 0.3;
    const rod = faceQuad(face, 0.12, 0.88, top, top + 0.025);
    poly(ctx, rod, '#3a2a18');
    const cloth = [facePoint(face, 0.2, top), facePoint(face, 0.8, top), facePoint(face, 0.8, bottom + 0.06), facePoint(face, 0.5, bottom), facePoint(face, 0.2, bottom + 0.06)];
    poly(ctx, cloth, o.color, INK, 1);
    poly(ctx, [facePoint(face, 0.2, top), facePoint(face, 0.8, top), facePoint(face, 0.8, top - 0.06), facePoint(face, 0.2, top - 0.06)], 'rgba(0,0,0,0.25)');
    // gold trim and the agent's emblem
    ctx.strokeStyle = '#d6aa4a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const trim = [facePoint(face, 0.25, top - 0.05), facePoint(face, 0.25, bottom + 0.09), facePoint(face, 0.5, bottom + 0.04), facePoint(face, 0.75, bottom + 0.09), facePoint(face, 0.75, top - 0.05)];
    ctx.moveTo(...trim[0]);
    for (const p of trim.slice(1)) ctx.lineTo(...p);
    ctx.stroke();
    const [ex, ey] = facePoint(face, 0.5, (top + bottom) / 2 + 0.04);
    ctx.font = '13px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.emoji, ex, ey);
  }
  if (d.kind === 'shield') {
    const [x, y] = facePoint(face, 0.5, 0.62);
    ctx.fillStyle = '#7a1f1f';
    ctx.beginPath();
    ctx.moveTo(x - 10, y - 12);
    ctx.lineTo(x + 10, y - 12);
    ctx.quadraticCurveTo(x + 10, y + 6, x, y + 14);
    ctx.quadraticCurveTo(x - 10, y + 6, x - 10, y - 12);
    ctx.fill();
    ctx.strokeStyle = '#d6aa4a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.strokeStyle = '#c9c9c9';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 16, y - 18);
    ctx.lineTo(x + 16, y + 14);
    ctx.moveTo(x + 16, y - 18);
    ctx.lineTo(x - 16, y + 14);
    ctx.stroke();
  }
}

function archPath(face, u0, u1, v0, v1) {
  const p = new Path2D();
  const pts = [facePoint(face, u0, v0), facePoint(face, u1, v0), facePoint(face, u1, v1 - 0.12)];
  p.moveTo(...pts[0]);
  p.lineTo(...pts[1]);
  p.lineTo(...pts[2]);
  const apex = facePoint(face, (u0 + u1) / 2, v1);
  const c1 = facePoint(face, u1, v1 - 0.02);
  const c2 = facePoint(face, u0, v1 - 0.02);
  p.quadraticCurveTo(c1[0], c1[1], apex[0], apex[1]);
  const back = facePoint(face, u0, v1 - 0.12);
  p.quadraticCurveTo(c2[0], c2[1], back[0], back[1]);
  p.closePath();
  return p;
}

function sky(hour, minute = 0) {
  const t = hour + minute / 60;
  if (t >= 7 && t < 17.5) return ['#7fb8e6', '#cfe6f5'];
  if (t >= 17.5 && t < 20) return ['#e27d4a', '#f6c68a'];
  if (t >= 5 && t < 7) return ['#8f7bb5', '#f3c8a8'];
  return ['#0d1430', '#2a3566'];
}

// Live parts of the back walls: window glass (sky colour, moon) and torch flames.
// The glass only changes with the sky, so each window is painted once into a
// small picture and that picture is drawn until the sky's colours change.
const glassCache = new Map(); // window -> { key, canvas, x0, y0, w, h }
const GLASS_SCALE = 2;
export function drawWallDecorLive(ctx, wall, d, scene) {
  const f = faces(wall.x, wall.y, 0, wall.w, wall.d, BACK_H);
  const face = wall.dir === 'h' ? f.left : f.right;
  if (d.kind === 'window') {
    const [top, bottom] = sky(scene.hour, scene.minute);
    const night = scene.hour >= 20 || scene.hour < 5;
    const key = `${top}|${bottom}|${night}|${themeVersion()}`;
    let c = glassCache.get(d);
    if (!c || c.key !== key) {
      const pts = [facePoint(face, 0.3, 0.42), facePoint(face, 0.7, 0.42), facePoint(face, 0.3, 0.82), facePoint(face, 0.7, 0.82)];
      const x0 = Math.min(...pts.map((p) => p[0])) - 4;
      const y0 = Math.min(...pts.map((p) => p[1])) - 4;
      const w = Math.max(...pts.map((p) => p[0])) + 4 - x0;
      const h = Math.max(...pts.map((p) => p[1])) + 4 - y0;
      const canvas = c?.canvas || document.createElement('canvas');
      canvas.width = Math.ceil(w * GLASS_SCALE);
      canvas.height = Math.ceil(h * GLASS_SCALE);
      const g = themed(canvas.getContext('2d'));
      g.setTransform(GLASS_SCALE, 0, 0, GLASS_SCALE, -x0 * GLASS_SCALE, -y0 * GLASS_SCALE);
      paintGlass(g, face, top, bottom, night);
      c = { key, canvas, x0, y0, w, h };
      glassCache.set(d, c);
    }
    ctx.drawImage(c.canvas, c.x0, c.y0, c.w, c.h);
  }
  if (d.kind === 'torch') {
    const [x, y] = facePoint(face, 0.5, 0.56);
    flame(ctx, x, y - 4, 4.2, scene.time, wall.tx * 3 + wall.ty);
  }
}

function paintGlass(ctx, face, top, bottom, night) {
  const glass = archPath(face, 0.3, 0.7, 0.42, 0.82);
  const [x0, y0] = facePoint(face, 0.5, 0.82);
  const [, y1] = facePoint(face, 0.5, 0.42);
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fill(glass);
  if (night) {
    ctx.fillStyle = 'rgba(255,255,230,0.9)';
    ctx.fillRect(x0 - 3, y0 + 8, 1.2, 1.2);
    ctx.fillRect(x0 + 2, y0 + 14, 1, 1);
    ctx.beginPath();
    ctx.arc(x0 + 1, y0 + 20, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // mullions
  ctx.strokeStyle = '#2a2420';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(...facePoint(face, 0.5, 0.42));
  ctx.lineTo(...facePoint(face, 0.5, 0.8));
  ctx.moveTo(...facePoint(face, 0.3, 0.6));
  ctx.lineTo(...facePoint(face, 0.7, 0.6));
  ctx.stroke();
}

// Low walls between rooms, cut away so you can see in.
export function drawInnerWall(ctx, wall) {
  const r = rng(hash(wall.tx, wall.ty, wall.dir === 'h' ? 5 : 6));
  const h = wall.kind === 'front' ? FRONT_H : INNER_H;
  const f = faces(wall.x, wall.y, 0, wall.w, wall.d, h);
  const face = wall.dir === 'h' ? f.left : f.right;
  const end = wall.dir === 'h' ? f.right : f.left;
  poly(ctx, end, shade(STONE, -0.4));
  bricks(ctx, face, 1, h, r, wall.dir === 'h' ? '#7b746d' : '#6a645e', 8.5);
  // the cut top shows the stone's inside
  poly(ctx, f.top, '#9a928a');
  poly(ctx, f.top, null, 'rgba(20,14,10,0.7)', 0.9);
  poly(ctx, [f.top[0], f.top[1], f.right[1], f.right[0], f.left[0], f.left[3]], null, INK, 1);
  if (wall.kind !== 'inner') return;
  const post = (px, py) => {
    const s = 0.24;
    const g = faces(px - s / 2, py - s / 2, 0, s, s, POST_H);
    poly(ctx, g.left, '#6f6861');
    poly(ctx, g.right, '#5a544e');
    poly(ctx, g.top, '#a59d94');
    poly(ctx, [g.top[0], g.top[1], g.right[2], g.right[1], g.left[1], g.left[0], g.left[3]], null, INK, 1);
  };
  if (wall.postStart) post(wall.dir === 'h' ? wall.x : wall.x + wall.w / 2, wall.dir === 'h' ? wall.y + wall.d / 2 : wall.y);
  if (wall.postEnd) post(wall.dir === 'h' ? wall.x + wall.w : wall.x + wall.w / 2, wall.dir === 'h' ? wall.y + wall.d / 2 : wall.y + wall.d);
}

export const wallHeight = (wall) => (wall.kind === 'back' ? BACK_H : wall.kind === 'front' ? FRONT_H : wall.postStart || wall.postEnd ? POST_H : INNER_H);

// ---------- room names painted on the floor ----------

export function drawRoomLabel(ctx, room, text) {
  const [ox, oy] = iso(room.x + 0.4, room.y + room.h - 0.5);
  ctx.save();
  ctx.transform(1, 0.5, -1, 0.5, ox, oy);
  ctx.font = '700 12px "Cinzel", Georgia, serif';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillText(text, 1, 1);
  ctx.fillStyle = room.kind === 'vault' || room.kind === 'forge' ? 'rgba(230,220,200,0.55)' : 'rgba(250,235,200,0.5)';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// The vault's rune circle glows while agents think.
export function drawRunesGlow(ctx, it, scene) {
  const [cx, cy] = iso(it.x + it.w / 2, it.y + it.d / 2);
  const pulse = 0.25 + 0.2 * Math.sin(scene.time * 2) + (scene.workingCount ? 0.25 : 0);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = `rgba(110,190,255,${pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 52 + Math.sin(scene.time * 3) * 2, 26, 0, 0, Math.PI * 2);
  ctx.stroke();
  glow(ctx, cx, cy, 60, [90, 170, 255], pulse * 0.35);
  ctx.restore();
}
