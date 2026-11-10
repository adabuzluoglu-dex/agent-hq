// Furniture and props, drawn in world pixels. STATIC[kind] paints the parts
// that never change (cached as a sprite by render.js); LIVE[kind] paints the
// moving parts every frame: flames, glowing orbs, bubbles, the gold hoard.
import { coreColor } from './atmosphere.js';
import { iso, RX, RY, shade, mix, rgba, rng, hash, poly, faces, facePoint, faceQuad, block, cylinder, flame, glow, INK } from './iso.js';

const WOOD = '#7a4a28';
const WOOD_DARK = '#4a2c17';
const WOOD_LIGHT = '#a06b3d';
const IRON = '#3b3d44';
const BRASS = '#b8892f';
const GOLD = '#e6b42e';
const STONE = '#7a736c';
const LINEN = '#e6d9bf';
const PARCHMENT = '#e8d5a8';

// A wooden block with grain lines.
function wood(ctx, x, y, z, w, d, h, base = WOOD, opts = {}) {
  const f = block(ctx, x, y, z, w, d, h, base, opts);
  const r = rng(hash(x, y, z));
  ctx.strokeStyle = 'rgba(30,14,4,0.25)';
  ctx.lineWidth = 0.6;
  const lines = (face, n) => {
    for (let i = 1; i < n; i++) {
      const v = i / n + (r() - 0.5) * 0.06;
      ctx.beginPath();
      ctx.moveTo(...facePoint(face, 0.03, v));
      ctx.lineTo(...facePoint(face, 0.97, v + (r() - 0.5) * 0.05));
      ctx.stroke();
    }
  };
  if (h > 6) {
    lines(f.left, Math.max(2, Math.round(h / 7)));
    lines(f.right, Math.max(2, Math.round(h / 7)));
  }
  return f;
}

function legs(ctx, x, y, z, w, d, h, color = WOOD_DARK, s = 0.1, inset = 0.04) {
  for (const [lx, ly] of [[x + inset, y + inset], [x + w - inset - s, y + inset], [x + inset, y + d - inset - s], [x + w - inset - s, y + d - inset - s]]) {
    block(ctx, lx, ly, z, s, s, h, color, { lw: 0.8 });
  }
}

function ellipseAt(ctx, x, y, z, rx, ry, fill, stroke) {
  const [sx, sy] = iso(x, y, z);
  ctx.beginPath();
  ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function shadow(ctx, it, spread = 0.12, alpha = 0.35) {
  const s = spread;
  poly(ctx, [iso(it.x - s, it.y - s + 0.1), iso(it.x + it.w + s, it.y - s + 0.1), iso(it.x + it.w + s, it.y + it.d + s + 0.1), iso(it.x - s, it.y + it.d + s + 0.1)], `rgba(0,0,0,${alpha})`);
}

// Bottles, books and scrolls are drawn on a face given in face coordinates.
function bottle(ctx, x, y, color, h = 10) {
  ctx.fillStyle = color;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(x, y - h * 0.32, h * 0.32, h * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(x - 1.2, y - h, 2.4, h * 0.45);
  ctx.strokeRect(x - 1.2, y - h, 2.4, h * 0.45);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(x - h * 0.18, y - h * 0.5, 1.2, 2);
  ctx.fillStyle = '#6b4a2a';
  ctx.fillRect(x - 1.3, y - h - 1.6, 2.6, 1.8);
}

function coin(ctx, x, y, r = 2.2) {
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#8a6312';
  ctx.lineWidth = 0.6;
  ctx.stroke();
}

// ---------- the static parts ----------

export const STATIC = {
  bed(ctx, it, look) {
    const { x, y, w, d } = it;
    const color = look.office(it.data.office).color;
    shadow(ctx, it);
    wood(ctx, x, y, 0, w, 0.14, 40, WOOD_DARK); // headboard
    // carved crest on the headboard
    const hb = faces(x, y, 0, w, 0.14, 40).left;
    poly(ctx, faceQuad(hb, 0.12, 0.88, 0.55, 0.85), shade(WOOD_DARK, 0.15), INK, 0.7);
    wood(ctx, x + 0.05, y + 0.14, 0, w - 0.1, d - 0.26, 10, WOOD);
    block(ctx, x + 0.07, y + 0.16, 10, w - 0.14, d - 0.3, 7, LINEN);
    // pillow
    const [px, py] = iso(x + w / 2, y + 0.42, 19);
    ctx.fillStyle = '#f5efe2';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.ellipse(px, py, 17, 7.5, 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // blanket in the agent's colour, with stripes
    const bf = block(ctx, x + 0.04, y + 0.75, 10, w - 0.08, d - 0.87, 10, color);
    for (const u of [0.25, 0.75]) poly(ctx, faceQuad(bf.top, 0, 1, u - 0.04, u + 0.04).map((p, i) => p), rgba('#ffffff', 0.18));
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(...iso(x + 0.06, y + 1.0, 20));
    ctx.lineTo(...iso(x + w - 0.06, y + 1.0, 20));
    ctx.stroke();
    wood(ctx, x, y + d - 0.12, 0, w, 0.12, 22, WOOD_DARK); // footboard
    for (const px2 of [x, x + w - 0.12]) block(ctx, px2, y + d - 0.12, 0, 0.12, 0.12, 27, shade(WOOD_DARK, 0.1));
  },

  chest(ctx, it) {
    const { x, y, w, d, h } = it;
    shadow(ctx, it, 0.06);
    const f = wood(ctx, x, y, 0, w, d, h * 0.68, '#6b3f1f');
    // a rounded lid
    const lid = faces(x, y, h * 0.68, w, d, h * 0.32);
    poly(ctx, lid.left, '#7d4a24');
    poly(ctx, lid.right, '#5b3419');
    poly(ctx, lid.top, '#8f5a2e', INK, 0.9);
    poly(ctx, [lid.top[0], lid.top[1], lid.right[1], lid.right[0], lid.left[0], lid.left[3]], null, INK, 1);
    // iron bands and a gold lock
    for (const u of [0.15, 0.85]) {
      poly(ctx, faceQuad(f.left, u - 0.04, u + 0.04, 0, 1), IRON);
      poly(ctx, faceQuad(lid.left, u - 0.04, u + 0.04, 0, 1), IRON);
    }
    poly(ctx, faceQuad(f.left, 0.44, 0.56, 0.55, 1), GOLD, INK, 0.6);
    if (it.data.gold) {
      const r = rng(hash(x, y, 9));
      const [cx, cy] = iso(x + w / 2, y + d / 2, h + 2);
      for (let i = 0; i < 9; i++) coin(ctx, cx + (r() - 0.5) * 22, cy + (r() - 0.5) * 6, 2.4);
    }
  },

  desk(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 24, WOOD_DARK, 0.12);
    wood(ctx, x + 0.06, y + 0.06, 15, w - 0.12, d - 0.12, 8, WOOD_DARK); // apron
    wood(ctx, x - 0.04, y - 0.04, 24, w + 0.08, d + 0.08, 4, WOOD_LIGHT); // top
    const z = 28;
    // an open book
    const bx = x + w * 0.22;
    const by = y + d * 0.42;
    poly(ctx, [iso(bx, by, z), iso(bx + 0.32, by - 0.03, z + 1.5), iso(bx + 0.32, by + 0.3, z + 1.5), iso(bx, by + 0.33, z)], '#f2e6c8', INK, 0.7);
    poly(ctx, [iso(bx + 0.32, by - 0.03, z + 1.5), iso(bx + 0.64, by, z), iso(bx + 0.64, by + 0.33, z), iso(bx + 0.32, by + 0.3, z + 1.5)], '#eadcb9', INK, 0.7);
    ctx.strokeStyle = 'rgba(60,40,20,0.45)';
    ctx.lineWidth = 0.6;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(...iso(bx + 0.06, by + 0.06 + k * 0.06, z + 0.5));
      ctx.lineTo(...iso(bx + 0.26, by + 0.04 + k * 0.06, z + 1.3));
      ctx.moveTo(...iso(bx + 0.38, by + 0.04 + k * 0.06, z + 1.3));
      ctx.lineTo(...iso(bx + 0.58, by + 0.06 + k * 0.06, z + 0.5));
      ctx.stroke();
    }
    // ink pot and quill
    cylinder(ctx, x + w * 0.86, y + d * 0.72, z, 0.06, 5, '#1d1f2a');
    ctx.strokeStyle = '#f4f0e6';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    const [qx, qy] = iso(x + w * 0.86, y + d * 0.72, z + 5);
    ctx.moveTo(qx, qy);
    ctx.quadraticCurveTo(qx + 6, qy - 8, qx + 4, qy - 15);
    ctx.stroke();
    // the scrying orb's brass stand (the orb itself is live)
    cylinder(ctx, x + w * 0.62, y + 0.28, z, 0.11, 3, BRASS);
    cylinder(ctx, x + w * 0.62, y + 0.28, z + 3, 0.05, 3, BRASS);
    // a candle
    cylinder(ctx, x + 0.18, y + 0.2, z, 0.05, 9, '#efe6cf');
  },

  stool(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    for (const [dx, dy] of [[-0.15, -0.1], [0.15, -0.1], [-0.15, 0.12], [0.15, 0.12]]) block(ctx, cx + dx - 0.03, cy + dy - 0.03, 0, 0.06, 0.06, 7, WOOD_DARK, { lw: 0.6 });
    cylinder(ctx, cx, cy, 7, 0.22, 3, WOOD_LIGHT);
  },

  bench(ctx, it) {
    legs(ctx, it.x, it.y, 0, it.w, it.d, 6, WOOD_DARK, 0.08);
    wood(ctx, it.x, it.y, 6, it.w, it.d, 3, WOOD_LIGHT);
  },

  bookshelf(ctx, it) {
    const { x, y, w, d, h } = it;
    const r = rng(hash(it.data.seed || 0, x, y));
    shadow(ctx, it, 0.05);
    const f = wood(ctx, x, y, 0, w, d, h, WOOD_DARK);
    const front = it.face === 'x' ? f.right : f.left;
    poly(ctx, faceQuad(front, 0.05, 0.95, 0.04, 0.96), '#2a1709');
    const rows = it.data.tall ? 5 : 4;
    const colors = ['#8e2b2b', '#2e4f8e', '#c9a23a', '#3f7a3a', '#6b3f8e', '#a5542a', '#2f6b6b', '#7a6a4a'];
    for (let row = 0; row < rows; row++) {
      const v0 = 0.06 + (row / rows) * 0.88;
      const v1 = v0 + 0.88 / rows - 0.03;
      poly(ctx, faceQuad(front, 0.04, 0.96, v0 - 0.025, v0), '#5b3a1e');
      let u = 0.07;
      while (u < 0.92) {
        const roll = r();
        if (roll < 0.08) {
          // a skull, a potion or a candle stub instead of a book
          const [sx, sy] = facePoint(front, u + 0.05, v0);
          if (roll < 0.03) {
            ctx.fillStyle = '#e8e0cc';
            ctx.beginPath();
            ctx.arc(sx, sy - 4, 3.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#1d140c';
            ctx.fillRect(sx - 2, sy - 5, 1.4, 1.4);
            ctx.fillRect(sx + 0.6, sy - 5, 1.4, 1.4);
          } else bottle(ctx, sx, sy, ['#5fd38a', '#c34ad8', '#e55a3a'][Math.floor(r() * 3)], 9);
          u += 0.12;
          continue;
        }
        const bw = 0.035 + r() * 0.05;
        const bh = (v1 - v0) * (0.65 + r() * 0.33);
        const lean = r() < 0.08 ? 0.02 : 0;
        const c = colors[Math.floor(r() * colors.length)];
        poly(ctx, [facePoint(front, u, v0), facePoint(front, u + bw, v0), facePoint(front, u + bw + lean, v0 + bh), facePoint(front, u + lean, v0 + bh)], shade(c, (r() - 0.5) * 0.3));
        poly(ctx, faceQuad(front, u, u + bw, v0 + bh * 0.7, v0 + bh * 0.76), 'rgba(230,200,120,0.55)');
        u += bw + 0.008;
        if (r() < 0.06) u += 0.06;
      }
    }
    poly(ctx, faceQuad(front, 0, 1, 0.965, 1), shade(WOOD_DARK, 0.2));
  },

  ladder(ctx, it) {
    const { x, y, w, h } = it;
    ctx.strokeStyle = WOOD_LIGHT;
    ctx.lineWidth = 2;
    for (const ox of [0.05, w - 0.05]) {
      ctx.beginPath();
      ctx.moveTo(...iso(x + ox, y + 0.6, 0));
      ctx.lineTo(...iso(x + ox, y + 0.08, h));
      ctx.stroke();
    }
    ctx.lineWidth = 1.4;
    for (let k = 1; k < 9; k++) {
      const t = k / 9;
      ctx.beginPath();
      ctx.moveTo(...iso(x + 0.05, y + 0.6 - 0.52 * t, h * t));
      ctx.lineTo(...iso(x + w - 0.05, y + 0.6 - 0.52 * t, h * t));
      ctx.stroke();
    }
  },

  bannerstand(ctx, it, look) {
    const { x, y, w, d, h } = it;
    const o = it.data.office !== undefined ? look.office(it.data.office) : { color: it.data.color || '#7a1f1f', emoji: '⚔️' };
    const cx = x + w / 2;
    const cy = y + d / 2;
    cylinder(ctx, cx, cy, 0, 0.16, 3, IRON);
    cylinder(ctx, cx, cy, 3, 0.03, h - 3, '#2a2a2e');
    const [tx, ty] = iso(cx, cy, h - 4);
    ctx.fillStyle = '#2a2a2e';
    ctx.fillRect(tx - 13, ty, 26, 2.5);
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(tx, ty - 1, 2.4, 0, Math.PI * 2);
    ctx.fill();
    const cloth = [[tx - 11, ty + 2], [tx + 11, ty + 2], [tx + 11, ty + 34], [tx, ty + 40], [tx - 11, ty + 34]];
    poly(ctx, cloth, o.color, INK, 1);
    ctx.strokeStyle = '#d6aa4a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tx - 8, ty + 4);
    ctx.lineTo(tx - 8, ty + 32);
    ctx.lineTo(tx, ty + 37);
    ctx.lineTo(tx + 8, ty + 32);
    ctx.lineTo(tx + 8, ty + 4);
    ctx.stroke();
    ctx.font = '12px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(o.emoji, tx, ty + 18);
  },

  fern(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.2, 11, '#9a5a35');
    ellipseAt(ctx, cx, cy, 11, RX(0.17), RY(0.17), '#3a2616');
    const [sx, sy] = iso(cx, cy, 11);
    const r = rng(hash(cx, cy, 4));
    for (let k = 0; k < 9; k++) {
      const a = -Math.PI / 2 + (k - 4) * 0.36 + (r() - 0.5) * 0.2;
      const len = 14 + r() * 8;
      ctx.strokeStyle = shade('#3f8a46', (r() - 0.5) * 0.35);
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + Math.cos(a) * len * 0.6, sy + Math.sin(a) * len * 0.9, sx + Math.cos(a) * len, sy + Math.sin(a) * len * 0.6 + 6);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  },

  candelabra(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.14, 3, '#2a2a2e');
    cylinder(ctx, cx, cy, 3, 0.025, 30, '#2a2a2e');
    const [sx, sy] = iso(cx, cy, 33);
    ctx.strokeStyle = '#2a2a2e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy - 2);
    ctx.quadraticCurveTo(sx, sy + 5, sx + 9, sy - 2);
    ctx.stroke();
    ctx.fillStyle = '#efe6cf';
    for (const ox of [-9, 0, 9]) ctx.fillRect(sx + ox - 1.4, sy - (ox ? 8 : 10), 2.8, ox ? 7 : 9);
  },

  brazier(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const [sx, sy] = iso(cx, cy, 0);
    ctx.strokeStyle = '#26262b';
    ctx.lineWidth = 2.2;
    for (const ox of [-8, 0, 8]) {
      ctx.beginPath();
      ctx.moveTo(sx + ox * 1.2, sy + (ox ? 0 : 3));
      ctx.lineTo(sx + ox * 0.5, sy - 20);
      ctx.stroke();
    }
    cylinder(ctx, cx, cy, 20, 0.24, 8, '#3a3a40', { top: '#1c120c' });
    const [bx, by] = iso(cx, cy, 28);
    ctx.fillStyle = '#ff7a2a';
    ctx.beginPath();
    ctx.ellipse(bx, by, RX(0.18), RY(0.18), 0, 0, Math.PI * 2);
    ctx.fill();
  },

  fireplace(ctx, it) {
    const { x, y, w, d, h } = it;
    const r = rng(hash(x, y, 77));
    const f = block(ctx, x, y, 0, w, d, h, STONE);
    // stones on the front
    for (let row = 0; row < 10; row++) {
      for (let k = 0; k < 6; k++) {
        const u0 = k / 6 + (row % 2 ? 0.08 : 0);
        if (u0 > 0.95) continue;
        poly(ctx, faceQuad(f.right, Math.min(0.98, u0 + 0.01), Math.min(0.99, u0 + 0.155), row / 10 + 0.01, (row + 1) / 10 - 0.01), shade(STONE, (r() - 0.5) * 0.3 - 0.2));
      }
    }
    // the firebox: a dark arch with logs; the fire is live
    poly(ctx, faceQuad(f.right, 0.16, 0.84, 0, 0.42), '#140c08', INK, 1);
    poly(ctx, faceQuad(f.right, 0.2, 0.8, 0, 0.36), '#2a1408');
    const [lx, ly] = facePoint(f.right, 0.5, 0.04);
    ctx.fillStyle = '#4a2a14';
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(-0.25);
    ctx.fillRect(-14, -4, 28, 5);
    ctx.rotate(0.5);
    ctx.fillRect(-13, -6, 26, 5);
    ctx.restore();
    // mantel
    const m = faces(x + w - 0.05, y - 0.08, 46, 0.25, d + 0.16, 6);
    poly(ctx, m.left, '#5e3a1e');
    poly(ctx, m.right, '#4a2c16');
    poly(ctx, m.top, '#7b4c28', INK, 0.8);
    // a mounted dragon skull above the mantel
    const [kx, ky] = facePoint(f.right, 0.5, 0.74);
    ctx.fillStyle = '#e6dcc4';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(kx - 12, ky);
    ctx.quadraticCurveTo(kx - 10, ky - 12, kx, ky - 12);
    ctx.quadraticCurveTo(kx + 14, ky - 10, kx + 16, ky + 2);
    ctx.lineTo(kx + 6, ky + 6);
    ctx.lineTo(kx - 8, ky + 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1b120c';
    ctx.beginPath();
    ctx.arc(kx - 2, ky - 4, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d8ccb0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(kx - 8, ky - 9);
    ctx.quadraticCurveTo(kx - 16, ky - 20, kx - 10, ky - 26);
    ctx.stroke();
    poly(ctx, f.top, '#8d867e', INK, 0.8);
  },

  couch(ctx, it) {
    // seen from behind: the backrest faces you, the seats face the fire
    const { x, y, w, d } = it;
    shadow(ctx, it);
    wood(ctx, x, y, 0, w, d, 8, WOOD_DARK);
    block(ctx, x + 0.04, y + 0.1, 8, w - 0.35, d - 0.2, 7, '#8e2626'); // seat cushions
    for (let k = 1; k < 4; k++) {
      ctx.strokeStyle = 'rgba(30,5,5,0.5)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(...iso(x + 0.04, y + 0.1 + ((d - 0.2) * k) / 4, 15));
      ctx.lineTo(...iso(x + w - 0.31, y + 0.1 + ((d - 0.2) * k) / 4, 15));
      ctx.stroke();
    }
    block(ctx, x, y, 0, w, 0.18, 20, '#7a2020'); // arm at the back end
    const back = block(ctx, x + w - 0.3, y, 0, 0.3, d, 30, '#7a2020');
    // buttons on the back
    ctx.fillStyle = '#d6aa4a';
    for (let k = 1; k < 6; k++) {
      const [bx, by] = facePoint(back.right, k / 6, 0.62);
      ctx.beginPath();
      ctx.arc(bx, by, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    block(ctx, x, y + d - 0.18, 0, w, 0.18, 20, '#7a2020'); // front arm
  },

  armchair(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    wood(ctx, x, y, 0, w, d, 9, WOOD_DARK);
    block(ctx, x + 0.04, y + 0.04, 9, w - 0.08, 0.24, 34, '#6e2030'); // high back (north side)
    block(ctx, x + 0.06, y + 0.26, 9, w - 0.12, d - 0.32, 6, '#8e2838'); // seat
    block(ctx, x, y + 0.22, 9, 0.14, d - 0.22, 12, '#6e2030');
    block(ctx, x + w - 0.14, y + 0.22, 9, 0.14, d - 0.22, 12, '#6e2030');
  },

  questboard(ctx, it) {
    const { x, y, w, d, h } = it;
    for (const px of [x + 0.05, x + w - 0.15]) wood(ctx, px, y + 0.1, 0, 0.1, 0.1, h, WOOD_DARK);
    const f = wood(ctx, x, y, 18, w, d * 0.45, h - 22, '#8a5a32');
    const r = rng(hash(x, y, 55));
    const notes = [[0.08, 0.3, 0.12, 0.62], [0.36, 0.6, 0.18, 0.72], [0.66, 0.9, 0.1, 0.58], [0.12, 0.3, 0.66, 0.9], [0.58, 0.86, 0.64, 0.92]];
    for (const [u0, u1, v0, v1] of notes) {
      poly(ctx, faceQuad(f.left, u0, u1, v0, v1), shade(PARCHMENT, (r() - 0.5) * 0.15), INK, 0.6);
      ctx.strokeStyle = 'rgba(70,45,20,0.5)';
      ctx.lineWidth = 0.5;
      for (let k = 1; k < 4; k++) {
        const v = v1 - ((v1 - v0) * k) / 4.5;
        ctx.beginPath();
        ctx.moveTo(...facePoint(f.left, u0 + 0.03, v));
        ctx.lineTo(...facePoint(f.left, u1 - 0.03, v));
        ctx.stroke();
      }
      const [px, py] = facePoint(f.left, (u0 + u1) / 2, v1 - 0.02);
      ctx.fillStyle = '#b22';
      ctx.beginPath();
      ctx.arc(px, py, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // a gold "!" sign on top
    const [sx, sy] = facePoint(f.left, 0.5, 1.12);
    ctx.font = '700 15px "Cinzel", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1b120c';
    ctx.fillText('!', sx + 1, sy + 1);
    ctx.fillStyle = GOLD;
    ctx.fillText('!', sx, sy);
  },

  feasttable(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 18, WOOD_DARK, 0.14, 0.12);
    wood(ctx, x, y, 18, w, d, 5, WOOD_LIGHT);
    const z = 23;
    // a runner cloth, plates, goblets, bread and a roast
    poly(ctx, [iso(x + 0.1, y + d * 0.35, z + 0.2), iso(x + w - 0.1, y + d * 0.35, z + 0.2), iso(x + w - 0.1, y + d * 0.65, z + 0.2), iso(x + 0.1, y + d * 0.65, z + 0.2)], '#7a1f2a');
    for (let k = 0; k < 4; k++) {
      for (const py of [y + 0.2, y + d - 0.2]) {
        const px = x + 0.45 + k * ((w - 0.9) / 3);
        ellipseAt(ctx, px, py, z + 0.5, 6, 3, '#d9d2c4', INK);
        cylinder(ctx, px + 0.18, py, z, 0.04, 5, '#b8892f', { outline: false });
      }
    }
    const [rx, ry] = iso(x + w / 2, y + d / 2, z + 1);
    ellipseAt(ctx, x + w / 2, y + d / 2, z + 0.5, 12, 6, '#cfc8b8', INK);
    ctx.fillStyle = '#a5541f';
    ctx.beginPath();
    ctx.ellipse(rx, ry - 3, 8, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = '#e8d7a8';
    ctx.fillRect(rx + 6, ry - 6, 4, 1.6);
    ctx.fillStyle = '#c98a3a';
    ctx.beginPath();
    ctx.ellipse(...iso(x + 0.6, y + d / 2, z + 2), 6, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const cx of [x + w * 0.3, x + w * 0.72]) cylinder(ctx, cx, y + d / 2, z, 0.045, 8, '#efe6cf');
  },

  bar(ctx, it) {
    const { x, y, w, d, h } = it;
    shadow(ctx, it, 0.05);
    const f = wood(ctx, x, y, 0, w, d, h - 3, '#5e3a1f');
    for (let k = 1; k < 8; k++) poly(ctx, faceQuad(f.left, k / 8 - 0.005, k / 8 + 0.005, 0.05, 0.95), 'rgba(20,10,4,0.45)');
    block(ctx, x - 0.04, y - 0.03, h - 3, w + 0.08, d + 0.06, 3, '#3a2414');
    const z = h;
    for (const tx of [x + 0.5, x + 0.9, x + 1.3]) {
      cylinder(ctx, tx, y + 0.25, z, 0.04, 10, BRASS);
      const [hx, hy] = iso(tx, y + 0.25, z + 10);
      ctx.fillStyle = '#2a1a10';
      ctx.fillRect(hx - 1, hy - 6, 2, 6);
    }
    for (const [mx, my] of [[x + 1.8, y + 0.5], [x + 2.1, y + 0.35], [x + 0.25, y + 0.55]]) {
      cylinder(ctx, mx, my, z, 0.07, 7, '#c8b38a');
      ellipseAt(ctx, mx, my, z + 7, RX(0.06), RY(0.06), '#f6eed6');
    }
  },

  cauldron(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const r = rng(hash(cx, cy, 31));
    // a ring of stones around the fire pit
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const [sx, sy] = iso(cx + Math.cos(a) * 0.42, cy + Math.sin(a) * 0.42, 0);
      ctx.fillStyle = shade(STONE, (r() - 0.5) * 0.3);
      ctx.beginPath();
      ctx.ellipse(sx, sy, 5, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    const [lx, ly] = iso(cx, cy, 0);
    ctx.fillStyle = '#4a2a14';
    ctx.fillRect(lx - 9, ly - 3, 18, 3);
    ctx.strokeStyle = '#1e1e22';
    ctx.lineWidth = 2;
    for (const ox of [-10, 10]) {
      ctx.beginPath();
      ctx.moveTo(lx + ox, ly + 2);
      ctx.lineTo(lx + ox * 0.6, ly - 10);
      ctx.stroke();
    }
    cylinder(ctx, cx, cy, 8, 0.3, 14, '#232327', { top: '#1a3a1a' });
    ellipseAt(ctx, cx, cy, 22, RX(0.25), RY(0.25), '#3f8a2f');
  },

  barrels(ctx, it) {
    const along = it.face === 'x' ? 'y' : 'x';
    const n = Math.max(1, Math.round((along === 'y' ? it.d : it.w) / 0.75));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const cx = along === 'x' ? it.x + it.w * t : it.x + it.w / 2;
      const cy = along === 'y' ? it.y + it.d * t : it.y + it.d / 2;
      const { sx, sy, rx, top } = cylinder(ctx, cx, cy, 0, 0.3, 34, '#7a4a24', { top: '#9a6a3a' });
      ctx.strokeStyle = '#2b2b30';
      ctx.lineWidth = 2;
      for (const hz of [6, 27]) {
        ctx.beginPath();
        ctx.ellipse(sx, sy - hz, rx, RY(0.3), 0, 0, Math.PI);
        ctx.stroke();
      }
      ctx.fillStyle = '#5b3418';
      ctx.beginPath();
      ctx.arc(sx, top, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  crates(ctx, it) {
    const { x, y, w, d } = it;
    const box = (bx, by, bz, s) => {
      const f = wood(ctx, bx, by, bz, s, s, s * 30, '#9a6a36');
      for (const face of [f.left, f.right]) {
        ctx.strokeStyle = '#5a3818';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(...facePoint(face, 0.05, 0.05));
        ctx.lineTo(...facePoint(face, 0.95, 0.95));
        ctx.stroke();
        poly(ctx, faceQuad(face, 0, 1, 0, 0.1), '#6b4420');
        poly(ctx, faceQuad(face, 0, 1, 0.9, 1), '#6b4420');
      }
    };
    box(x, y, 0, Math.min(w, d) * 0.95);
    box(x + w * 0.45, y + 0.05, 0, Math.min(w, d) * 0.65);
    box(x + 0.08, y + 0.08, Math.min(w, d) * 0.95 * 30, Math.min(w, d) * 0.6);
  },

  taverntable(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 16, WOOD_DARK, 0.12, 0.1);
    wood(ctx, x, y, 16, w, d, 4, '#8a5a32');
    const z = 20;
    for (const [mx, my] of [[x + 0.4, y + 0.3], [x + 1.6, y + 0.8], [x + 1.1, y + 0.35]]) {
      cylinder(ctx, mx, my, z, 0.07, 7, '#b8a07a');
      ellipseAt(ctx, mx, my, z + 7, RX(0.06), RY(0.06), '#f2e6c0');
    }
    cylinder(ctx, x + w / 2, y + d / 2, z, 0.07, 9, '#2f5a2f'); // a bottle with a candle
    cylinder(ctx, x + w / 2, y + d / 2, z + 9, 0.03, 4, '#efe6cf', { outline: false });
  },

  shelfbottles(ctx, it) {
    const { x, y, w, d, h } = it;
    const f = wood(ctx, x, y, 0, w, d, h, WOOD_DARK);
    const front = f.right;
    poly(ctx, faceQuad(front, 0.05, 0.95, 0.05, 0.95), '#24140a');
    const r = rng(hash(x, y, 8));
    for (let row = 0; row < 3; row++) {
      const v0 = 0.08 + row * 0.3;
      poly(ctx, faceQuad(front, 0.04, 0.96, v0 - 0.03, v0), '#5b3a1e');
      for (let k = 0; k < 4; k++) {
        const [bx, by] = facePoint(front, 0.15 + k * 0.22, v0);
        bottle(ctx, bx, by, ['#2f6b3a', '#7a2a2a', '#c7a23a', '#3a4f8a', '#8a5aa8'][Math.floor(r() * 5)], 9 + r() * 4);
      }
    }
  },

  wartable(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    wood(ctx, x + 0.2, y + 0.2, 0, w - 0.4, d - 0.4, 18, WOOD_DARK);
    wood(ctx, x, y, 18, w, d, 4, '#6b4424');
    const z = 22.5;
    // the map
    const m = [iso(x + 0.15, y + 0.15, z), iso(x + w - 0.15, y + 0.15, z), iso(x + w - 0.15, y + d - 0.15, z), iso(x + 0.15, y + d - 0.15, z)];
    poly(ctx, m, PARCHMENT, INK, 0.8);
    const r = rng(hash(x, y, 64));
    ctx.save();
    const [ox, oy] = iso(x + 0.15, y + 0.15, z);
    ctx.transform(32, 16, -32, 16, ox, oy);
    const mw = w - 0.3;
    const md = d - 0.3;
    ctx.fillStyle = 'rgba(80,130,160,0.45)';
    ctx.fillRect(0, 0, mw, md);
    ctx.fillStyle = 'rgba(120,150,80,0.75)';
    ctx.beginPath();
    ctx.moveTo(0.3, 0.2);
    for (let k = 0; k < 12; k++) ctx.lineTo(0.3 + (mw - 0.8) * (k / 11) + (r() - 0.5) * 0.2, 0.25 + r() * (md - 0.6));
    ctx.lineTo(mw - 0.3, md - 0.2);
    ctx.lineTo(0.4, md - 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,50,20,0.6)';
    ctx.lineWidth = 0.025;
    ctx.stroke();
    // mountains and pins
    ctx.fillStyle = 'rgba(90,70,50,0.8)';
    for (let k = 0; k < 6; k++) {
      const mx = 0.6 + r() * (mw - 1.2);
      const my = 0.4 + r() * (md - 0.8);
      ctx.beginPath();
      ctx.moveTo(mx - 0.1, my + 0.06);
      ctx.lineTo(mx, my - 0.1);
      ctx.lineTo(mx + 0.1, my + 0.06);
      ctx.fill();
    }
    ctx.restore();
    for (const [px, py, c] of [[x + 1.0, y + 0.7, '#c22'], [x + 2.2, y + 1.1, '#2a5bd8'], [x + 1.6, y + 1.3, '#c22']]) {
      const [sx, sy] = iso(px, py, z);
      ctx.strokeStyle = '#333';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy - 7);
      ctx.stroke();
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(sx, sy - 7, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // a dagger stuck in the map
    const [dx, dy] = iso(x + w * 0.75, y + d * 0.4, z);
    ctx.strokeStyle = '#d8d8d8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dx, dy);
    ctx.lineTo(dx + 2, dy - 12);
    ctx.stroke();
    ctx.fillStyle = BRASS;
    ctx.fillRect(dx - 3, dy - 13, 9, 2);
  },

  strategyboard(ctx, it) {
    const { x, y, w, d, h } = it;
    const f = wood(ctx, x, y, 8, w, d, h - 8, '#5e3a1e');
    for (const py of [y + 0.05, y + d - 0.15]) wood(ctx, x + 0.05, py, 0, 0.1, 0.1, 10, WOOD_DARK);
    poly(ctx, faceQuad(f.right, 0.06, 0.94, 0.06, 0.94), '#c8b48a');
    const r = rng(hash(x, y, 4));
    const pins = [];
    for (let k = 0; k < 5; k++) {
      const u = 0.12 + r() * 0.62;
      const v = 0.15 + r() * 0.6;
      poly(ctx, faceQuad(f.right, u, u + 0.2, v, v + 0.2), shade(PARCHMENT, (r() - 0.5) * 0.2), INK, 0.5);
      pins.push(facePoint(f.right, u + 0.1, v + 0.18));
    }
    ctx.strokeStyle = '#b11';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    pins.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.stroke();
    for (const p of pins) {
      ctx.fillStyle = '#d22';
      ctx.beginPath();
      ctx.arc(p[0], p[1], 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  pylon(ctx, it) {
    const { x, y, w, d, h } = it;
    shadow(ctx, it, 0.05);
    block(ctx, x, y, 0, w, d, 8, '#3a3550');
    // a tapering obsidian obelisk
    const t = 0.18;
    const f = faces(x + 0.08, y + 0.08, 8, w - 0.16, d - 0.16, h - 18);
    const top = faces(x + 0.08 + t, y + 0.08 + t, 8, w - 0.16 - 2 * t, d - 0.16 - 2 * t, h - 18).top;
    poly(ctx, [f.left[0], f.left[1], top[2], top[3]], '#2a2640');
    poly(ctx, [f.right[0], f.right[1], top[1], top[2]], '#1c1a2c');
    poly(ctx, top, '#3c3658');
    poly(ctx, [f.left[0], f.left[1], f.right[1], top[1], top[0] , top[3]], null, INK, 1);
    ctx.strokeStyle = 'rgba(120,180,255,0.25)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(...f.left[1]);
    ctx.lineTo(...top[2]);
    ctx.stroke();
  },

  greatcrystal(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.5, 8, '#4a4560');
    cylinder(ctx, cx, cy, 8, 0.34, 16, '#3a3550');
    cylinder(ctx, cx, cy, 24, 0.44, 5, '#4a4560');
  },

  goldpile() {
    // all live: its size follows the day's budget
  },

  countingdesk(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 22, WOOD_DARK, 0.1);
    wood(ctx, x, y, 22, w, d, 4, WOOD_LIGHT);
    const z = 26;
    // scales
    const [sx, sy] = iso(x + w * 0.3, y + d * 0.4, z);
    ctx.strokeStyle = BRASS;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - 16);
    ctx.moveTo(sx - 10, sy - 14);
    ctx.lineTo(sx + 10, sy - 14);
    ctx.stroke();
    for (const ox of [-10, 10]) {
      ctx.beginPath();
      ctx.moveTo(sx + ox, sy - 14);
      ctx.lineTo(sx + ox, sy - 7);
      ctx.stroke();
      ctx.fillStyle = BRASS;
      ctx.beginPath();
      ctx.ellipse(sx + ox, sy - 6, 4, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // coin stacks and a ledger
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3 + k; j++) coin(ctx, ...iso(x + w * 0.62 + k * 0.12, y + d * 0.5, z + j * 1.8), 2.6);
    poly(ctx, [iso(x + w * 0.1, y + d * 0.7, z), iso(x + w * 0.45, y + d * 0.68, z), iso(x + w * 0.45, y + d * 0.95, z), iso(x + w * 0.1, y + d * 0.97, z)], '#6b1f1f', INK, 0.7);
  },

  pillar(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    block(ctx, it.x, it.y, 0, it.w, it.d, 8, STONE);
    cylinder(ctx, cx, cy, 8, 0.22, it.h - 16, '#8a837b');
    const [sx, sy] = iso(cx, cy, 8);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    for (const ox of [-5, 0, 5]) {
      ctx.beginPath();
      ctx.moveTo(sx + ox, sy);
      ctx.lineTo(sx + ox, sy - (it.h - 16));
      ctx.stroke();
    }
    block(ctx, it.x, it.y, it.h - 8, it.w, it.d, 8, STONE);
  },

  readingdesk(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 22, WOOD_DARK, 0.1);
    wood(ctx, x - 0.03, y - 0.03, 22, w + 0.06, d + 0.06, 4, WOOD_LIGHT);
    const z = 26;
    for (const bx of [x + 0.25, x + w - 0.85]) {
      const by = y + 0.3;
      poly(ctx, [iso(bx, by, z), iso(bx + 0.3, by - 0.02, z + 1.5), iso(bx + 0.3, by + 0.3, z + 1.5), iso(bx, by + 0.32, z)], '#efe2c0', INK, 0.6);
      poly(ctx, [iso(bx + 0.3, by - 0.02, z + 1.5), iso(bx + 0.6, by, z), iso(bx + 0.6, by + 0.32, z), iso(bx + 0.3, by + 0.3, z + 1.5)], '#e5d6b0', INK, 0.6);
    }
    // a stack of tomes
    for (let k = 0; k < 3; k++) block(ctx, x + w * 0.45, y + 0.25, z + k * 3, 0.3, 0.22, 3, ['#6b1f1f', '#1f3f6b', '#3f6b1f'][k], { lw: 0.6 });
    for (const cx of [x + 0.12, x + w - 0.12]) cylinder(ctx, cx, y + d * 0.75, z, 0.045, 8, '#efe6cf');
  },

  globe(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.18, 3, WOOD_DARK);
    cylinder(ctx, cx, cy, 3, 0.03, 18, WOOD_DARK);
    const [sx, sy] = iso(cx, cy, 31);
    const g = ctx.createRadialGradient(sx - 3, sy - 4, 1, sx, sy, 11);
    g.addColorStop(0, '#7fb6d6');
    g.addColorStop(1, '#25506e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, sy, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6f9a4a';
    ctx.beginPath();
    ctx.ellipse(sx - 3, sy - 2, 4, 3, 0.5, 0, Math.PI * 2);
    ctx.ellipse(sx + 4, sy + 3, 3, 2.5, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = BRASS;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 12, 12, 0.4, -0.3, Math.PI + 0.3);
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(sx, sy, 10, 0, Math.PI * 2);
    ctx.stroke();
  },

  floatingbook(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.26, 6, STONE);
    cylinder(ctx, cx, cy, 6, 0.15, 22, '#8a837b');
    cylinder(ctx, cx, cy, 28, 0.24, 4, STONE);
  },

  furnace(ctx, it) {
    const { x, y, w, d, h } = it;
    const r = rng(hash(x, y, 15));
    const f = block(ctx, x, y, 0, w, d, 46, '#5e5650');
    for (let row = 0; row < 5; row++) {
      for (let k = 0; k < 6; k++) {
        const u0 = k / 6 + (row % 2 ? 0.08 : 0);
        if (u0 > 0.94) continue;
        poly(ctx, faceQuad(f.right, u0 + 0.01, Math.min(0.99, u0 + 0.155), row / 5 + 0.02, (row + 1) / 5 - 0.02), shade('#5e5650', (r() - 0.5) * 0.3 - 0.15));
      }
    }
    // chimney
    block(ctx, x + 0.25, y + 0.35, 46, w - 0.55, d - 0.7, h - 46, '#4e4742');
    block(ctx, x + 0.18, y + 0.28, h - 6, w - 0.41, d - 0.56, 6, '#3e3833');
    // the mouth (the glow is live)
    poly(ctx, faceQuad(f.right, 0.22, 0.78, 0.12, 0.6), '#1a0c06', INK, 1);
    // coal pile and bellows in front
    const [cxs, cys] = iso(x + w + 0.35, y + 0.4, 0);
    ctx.fillStyle = '#1b1b1e';
    ctx.beginPath();
    ctx.ellipse(cxs, cys, 11, 5, 0, Math.PI, 0);
    ctx.fill();
    const [bx, by] = iso(x + w + 0.3, y + d - 0.3, 6);
    ctx.fillStyle = '#6b4a2a';
    ctx.beginPath();
    ctx.moveTo(bx - 9, by);
    ctx.lineTo(bx + 7, by - 4);
    ctx.lineTo(bx + 7, by + 4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.stroke();
  },

  anvil(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.24, 9, '#6b4424');
    const [sx, sy] = iso(cx, cy, 9);
    ctx.fillStyle = '#2f3036';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy - 1);
    ctx.lineTo(sx + 6, sy - 1);
    ctx.lineTo(sx + 9, sy - 8);
    ctx.lineTo(sx + 16, sy - 10);
    ctx.lineTo(sx + 6, sy - 12);
    ctx.lineTo(sx - 12, sy - 12);
    ctx.lineTo(sx - 12, sy - 8);
    ctx.lineTo(sx - 7, sy - 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(sx - 11, sy - 12, 16, 1.5);
  },

  forgebench(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 20, WOOD_DARK, 0.1);
    wood(ctx, x, y, 20, w, d, 4, '#7a4a28');
    const z = 24;
    // a vise, a hammer, tongs and a sword
    block(ctx, x + 0.1, y + 0.25, z, 0.22, 0.25, 7, IRON);
    const [hx, hy] = iso(x + 0.8, y + 0.4, z);
    ctx.strokeStyle = '#7a4a28';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx - 8, hy + 2);
    ctx.lineTo(hx + 6, hy - 2);
    ctx.stroke();
    ctx.fillStyle = IRON;
    ctx.fillRect(hx + 5, hy - 6, 5, 8);
    const [sx, sy] = iso(x + 1.2, y + 0.3, z + 1);
    ctx.strokeStyle = '#cfd3d8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(sx - 4, sy - 6);
    ctx.lineTo(sx + 16, sy + 4);
    ctx.stroke();
    ctx.fillStyle = BRASS;
    ctx.fillRect(sx - 7, sy - 9, 3, 6);
  },

  quench(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const { sx, sy, rx } = cylinder(ctx, cx, cy, 0, 0.3, 20, '#6b4424', { top: '#2a5a7a' });
    ctx.strokeStyle = '#2b2b30';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(sx, sy - 5, rx, RY(0.3), 0, 0, Math.PI);
    ctx.stroke();
  },

  grindstone(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    wood(ctx, it.x + 0.1, it.y + 0.2, 0, it.w - 0.2, 0.12, 14, WOOD_DARK);
    wood(ctx, it.x + 0.1, it.y + it.d - 0.32, 0, it.w - 0.2, 0.12, 14, WOOD_DARK);
    const [sx, sy] = iso(cx, cy, 16);
    ctx.fillStyle = '#9a948c';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 6, 11, 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#4a4540';
    ctx.beginPath();
    ctx.arc(sx, sy, 1.6, 0, Math.PI * 2);
    ctx.fill();
  },

  toolrack(ctx, it) {
    const f = wood(ctx, it.x, it.y, 10, it.w, it.d, it.h - 10, WOOD_DARK);
    const front = f.right;
    for (let k = 0; k < 4; k++) {
      const [tx, ty] = facePoint(front, 0.15 + k * 0.23, 0.85);
      ctx.strokeStyle = '#7a4a28';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx, ty + 22);
      ctx.stroke();
      ctx.fillStyle = k % 2 ? IRON : '#55575f';
      ctx.fillRect(tx - 3, ty + 18, 6, 5);
    }
  },

  suitofarmor(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    block(ctx, it.x, it.y, 0, it.w, it.d, 6, STONE);
    const [sx, sy] = iso(cx, cy, 6);
    const steel = (x0, y0, w0, h0, r0 = 2) => {
      ctx.fillStyle = '#9aa1ab';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x0, y0, w0, h0, r0) : ctx.rect(x0, y0, w0, h0);
      ctx.fill();
      ctx.stroke();
    };
    steel(sx - 5, sy - 18, 4, 18, 1);
    steel(sx + 1, sy - 18, 4, 18, 1);
    steel(sx - 8, sy - 38, 16, 21, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(sx - 6, sy - 36, 3, 16);
    steel(sx - 11, sy - 37, 4, 15, 2);
    steel(sx + 7, sy - 37, 4, 15, 2);
    ctx.fillStyle = '#9aa1ab';
    ctx.beginPath();
    ctx.arc(sx, sy - 45, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1e2026';
    ctx.fillRect(sx - 5, sy - 46, 10, 2);
    ctx.fillStyle = '#8e2626';
    ctx.beginPath();
    ctx.moveTo(sx - 1, sy - 52);
    ctx.quadraticCurveTo(sx + 8, sy - 60, sx + 11, sy - 50);
    ctx.lineTo(sx + 2, sy - 50);
    ctx.fill();
    // halberd
    ctx.strokeStyle = '#6b4424';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sx + 13, sy);
    ctx.lineTo(sx + 13, sy - 52);
    ctx.stroke();
    ctx.fillStyle = '#c6ccd4';
    ctx.beginPath();
    ctx.moveTo(sx + 13, sy - 52);
    ctx.lineTo(sx + 20, sy - 46);
    ctx.lineTo(sx + 13, sy - 42);
    ctx.fill();
  },

  well(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const { sx, sy } = cylinder(ctx, cx, cy, 0, 0.36, 14, '#7a736c', { top: '#1b2a3a' });
    ctx.strokeStyle = 'rgba(20,14,10,0.5)';
    ctx.lineWidth = 0.8;
    for (const hz of [5, 10]) {
      ctx.beginPath();
      ctx.ellipse(sx, sy - hz, RX(0.36), RY(0.36), 0, 0, Math.PI);
      ctx.stroke();
    }
    for (const ox of [-RX(0.32), RX(0.32)]) {
      ctx.fillStyle = WOOD_DARK;
      ctx.fillRect(sx + ox - 1.5, sy - 38, 3, 26);
    }
    ctx.fillStyle = '#7a4a28';
    ctx.fillRect(sx - RX(0.36), sy - 40, RX(0.72), 3);
    ctx.fillStyle = '#5a341a';
    ctx.beginPath();
    ctx.moveTo(sx - RX(0.42), sy - 38);
    ctx.lineTo(sx, sy - 50);
    ctx.lineTo(sx + RX(0.42), sy - 38);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.strokeStyle = '#c8b48a';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 38);
    ctx.lineTo(sx, sy - 24);
    ctx.stroke();
    ctx.fillStyle = '#6b4424';
    ctx.fillRect(sx - 3, sy - 24, 6, 5);
  },

  // ---- the agents' craft props ----

  telescope(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const [sx, sy] = iso(cx, cy, 0);
    ctx.strokeStyle = WOOD_DARK;
    ctx.lineWidth = 2;
    for (const [dx, dy] of [[-9, 3], [9, 3], [0, -4]]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx, sy + dy);
      ctx.lineTo(sx, sy - 24);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(sx, sy - 26);
    ctx.rotate(-0.75);
    ctx.fillStyle = BRASS;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-10, -2.5);
    ctx.lineTo(16, -4);
    ctx.lineTo(16, 4);
    ctx.lineTo(-10, 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7a5a1a';
    ctx.fillRect(2, -4, 2.5, 8);
    ctx.fillStyle = '#9fd3ff';
    ctx.fillRect(15, -3, 2, 6);
    ctx.restore();
  },

  alchemy(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 20, WOOD_DARK, 0.09);
    wood(ctx, x, y, 20, w, d, 4, WOOD);
    const z = 24;
    const [ax, ay] = iso(x + w * 0.3, y + d * 0.35, z);
    bottle(ctx, ax, ay, '#5fd38a', 13);
    const [bx, by] = iso(x + w * 0.7, y + d * 0.4, z);
    ctx.fillStyle = 'rgba(200,90,220,0.85)';
    ctx.fillRect(bx - 2, by - 16, 4, 16);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.strokeRect(bx - 2, by - 16, 4, 16);
    const [cx2, cy2] = iso(x + w * 0.5, y + d * 0.75, z);
    ctx.fillStyle = 'rgba(240,150,60,0.9)';
    ctx.beginPath();
    ctx.arc(cx2, cy2 - 6, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#d8d0c0';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx2 + 3, cy2 - 9);
    ctx.quadraticCurveTo(cx2 + 12, cy2 - 16, cx2 + 15, cy2 - 6);
    ctx.stroke();
  },

  lectern(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.2, 3, WOOD_DARK);
    wood(ctx, cx - 0.06, cy - 0.06, 3, 0.12, 0.12, 26, WOOD_DARK);
    const z = 30;
    const slope = [iso(cx - 0.32, cy - 0.15, z + 6), iso(cx + 0.32, cy - 0.15, z + 6), iso(cx + 0.32, cy + 0.2, z), iso(cx - 0.32, cy + 0.2, z)];
    poly(ctx, slope, WOOD, INK, 0.9);
    poly(ctx, [iso(cx - 0.28, cy - 0.12, z + 6.5), iso(cx, cy - 0.14, z + 7), iso(cx, cy + 0.17, z + 1.2), iso(cx - 0.28, cy + 0.17, z + 0.8)], '#f2e6c8', INK, 0.6);
    poly(ctx, [iso(cx, cy - 0.14, z + 7), iso(cx + 0.28, cy - 0.12, z + 6.5), iso(cx + 0.28, cy + 0.17, z + 0.8), iso(cx, cy + 0.17, z + 1.2)], '#e8d9b5', INK, 0.6);
    const [qx, qy] = iso(cx + 0.2, cy, z + 4);
    ctx.strokeStyle = '#f4efe2';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(qx, qy);
    ctx.quadraticCurveTo(qx + 8, qy - 10, qx + 5, qy - 18);
    ctx.stroke();
  },

  workbench(ctx, it) {
    const { x, y, w, d } = it;
    shadow(ctx, it);
    legs(ctx, x, y, 0, w, d, 20, WOOD_DARK, 0.09);
    wood(ctx, x, y, 20, w, d, 4, WOOD);
    const z = 24;
    const gear = (gx, gy, rad, teeth, color) => {
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let k = 0; k < teeth * 2; k++) {
        const a = (k / (teeth * 2)) * Math.PI * 2;
        const rr = k % 2 ? rad : rad * 1.25;
        ctx.lineTo(gx + Math.cos(a) * rr, gy + Math.sin(a) * rr * 0.55);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#222';
      ctx.beginPath();
      ctx.ellipse(gx, gy, rad * 0.3, rad * 0.17, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    gear(...iso(x + w * 0.35, y + d * 0.4, z + 1), 7, 8, BRASS);
    gear(...iso(x + w * 0.68, y + d * 0.62, z + 1), 5, 6, '#9aa1ab');
    const [hx, hy] = iso(x + w * 0.4, y + d * 0.8, z);
    ctx.strokeStyle = '#7a4a28';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx - 8, hy);
    ctx.lineTo(hx + 4, hy - 3);
    ctx.stroke();
    ctx.fillStyle = IRON;
    ctx.fillRect(hx + 3, hy - 7, 4, 8);
  },

  noticeboard(ctx, it) {
    const { x, y, w, h } = it;
    for (const px of [x + 0.05, x + w - 0.15]) wood(ctx, px, y + 0.35, 0, 0.1, 0.1, h, WOOD_DARK);
    const f = wood(ctx, x, y + 0.3, 16, w, 0.12, h - 18, '#8a5a32');
    const r = rng(hash(x, y, 71));
    const colors = ['#e8d5a8', '#f2c94c', '#f28c8c', '#9ad0f5'];
    for (let k = 0; k < 4; k++) {
      const u = 0.08 + (k % 2) * 0.46;
      const v = 0.12 + Math.floor(k / 2) * 0.42;
      poly(ctx, faceQuad(f.left, u, u + 0.4, v, v + 0.36), colors[k], INK, 0.5);
      ctx.fillStyle = 'rgba(40,20,10,0.5)';
      for (let j = 0; j < 3; j++) poly(ctx, faceQuad(f.left, u + 0.05, u + 0.35 - r() * 0.1, v + 0.06 + j * 0.09, v + 0.09 + j * 0.09), 'rgba(40,20,10,0.45)');
    }
    // a herald's horn on the post
    const [hx, hy] = iso(x + w - 0.1, y + 0.4, h * 0.45);
    ctx.fillStyle = BRASS;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + 12, hy - 5);
    ctx.lineTo(hx + 12, hy + 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },

  armorstand(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    cylinder(ctx, cx, cy, 0, 0.2, 3, WOOD_DARK);
    const [sx, sy] = iso(cx, cy, 3);
    ctx.fillStyle = WOOD_DARK;
    ctx.fillRect(sx - 1.5, sy - 34, 3, 34);
    ctx.fillRect(sx - 12, sy - 30, 24, 3);
    ctx.fillStyle = '#9aa1ab';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy - 29);
    ctx.lineTo(sx + 9, sy - 29);
    ctx.lineTo(sx + 7, sy - 12);
    ctx.lineTo(sx - 7, sy - 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#14b8c4';
    ctx.fillRect(sx - 2, sy - 28, 4, 15);
    ctx.fillStyle = '#9aa1ab';
    ctx.beginPath();
    ctx.arc(sx, sy - 38, 6, Math.PI, 0);
    ctx.lineTo(sx + 6, sy - 33);
    ctx.lineTo(sx - 6, sy - 33);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // a round shield leaning on the stand
    const [kx, ky] = iso(cx + 0.28, cy + 0.2, 10);
    ctx.fillStyle = '#7a1f1f';
    ctx.beginPath();
    ctx.ellipse(kx, ky, 7, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  },

  easel(ctx, it) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const [sx, sy] = iso(cx, cy, 0);
    ctx.strokeStyle = WOOD;
    ctx.lineWidth = 2;
    for (const [dx, dy] of [[-9, 2], [9, 2], [0, -6]]) {
      ctx.beginPath();
      ctx.moveTo(sx + dx, sy + dy);
      ctx.lineTo(sx, sy - 40);
      ctx.stroke();
    }
    // the painting: mountains under a sun
    const px = sx - 13;
    const py = sy - 40;
    ctx.fillStyle = '#f4ead2';
    ctx.fillRect(px, py, 26, 20);
    const g = ctx.createLinearGradient(0, py, 0, py + 20);
    g.addColorStop(0, '#f4a261');
    g.addColorStop(1, '#e9c46a');
    ctx.fillStyle = g;
    ctx.fillRect(px + 2, py + 2, 22, 16);
    ctx.fillStyle = '#e76f51';
    ctx.beginPath();
    ctx.arc(px + 17, py + 7, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a9d8f';
    ctx.beginPath();
    ctx.moveTo(px + 2, py + 18);
    ctx.lineTo(px + 9, py + 9);
    ctx.lineTo(px + 14, py + 14);
    ctx.lineTo(px + 18, py + 10);
    ctx.lineTo(px + 24, py + 18);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.strokeRect(px, py, 26, 20);
    ctx.fillStyle = WOOD;
    ctx.fillRect(px - 2, py + 20, 30, 2.5);
  },

  goldchest(ctx, it) {
    const { x, y, w, d } = it;
    STATIC.chest(ctx, { ...it, x: x + 0.05, y: y + 0.15, w: w - 0.1, d: d - 0.35, h: 18, data: { gold: true } });
    const r = rng(hash(x, y, 2));
    for (let k = 0; k < 7; k++) coin(ctx, ...iso(x + 0.2 + r() * (w - 0.4), y + d - 0.12 + (r() - 0.5) * 0.1, 0.5), 2.2);
  },

  scrollrack(ctx, it) {
    const { x, y, w, d, h } = it;
    const f = wood(ctx, x + 0.1, y, 0, w - 0.1, d * 0.5, h, WOOD_DARK);
    const front = f.left;
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 3; k++) {
        const u0 = 0.06 + k * 0.31;
        const v0 = 0.06 + row * 0.23;
        poly(ctx, faceQuad(front, u0, u0 + 0.27, v0, v0 + 0.19), '#24140a');
        const [sx, sy] = facePoint(front, u0 + 0.135, v0 + 0.09);
        ctx.fillStyle = PARCHMENT;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#8a5a32';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
    // a parcel with string in front
    const p = block(ctx, x + 0.15, y + d * 0.6, 0, 0.45, 0.32, 12, '#b08a5a');
    ctx.strokeStyle = '#6b1f1f';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(...facePoint(p.left, 0.5, 0));
    ctx.lineTo(...facePoint(p.left, 0.5, 1));
    ctx.stroke();
  },
};

// ---------- live parts (drawn every frame) ----------

function orb(ctx, x, y, color, power, t) {
  const [r, g, b] = color;
  glow(ctx, x, y, 10 + power * 14, [r, g, b], 0.25 + power * 0.45);
  const grad = ctx.createRadialGradient(x - 1.5, y - 2, 0.5, x, y, 6);
  grad.addColorStop(0, `rgba(255,255,255,${0.6 + power * 0.4})`);
  grad.addColorStop(0.4, `rgba(${r},${g},${b},${0.55 + power * 0.4})`);
  grad.addColorStop(1, `rgba(${Math.round(r * 0.3)},${Math.round(g * 0.3)},${Math.round(b * 0.3)},0.95)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,10,30,0.8)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  if (power > 0.5) {
    ctx.strokeStyle = `rgba(255,255,255,${0.35 * power})`;
    ctx.beginPath();
    ctx.arc(x, y, 3 + Math.sin(t * 6) * 1, t * 3, t * 3 + 2);
    ctx.stroke();
  }
}

const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export const LIVE = {
  desk(ctx, it, scene) {
    const { x, y, w } = it;
    const o = scene.look.office(it.data.office);
    const working = scene.workingOffices.has(it.data.office);
    const [ox, oy] = iso(x + w * 0.62, y + 0.28, 28 + 6 + 5.5 + (working ? Math.sin(scene.time * 3) * 1.2 : 0));
    orb(ctx, ox, oy, hexToRgb(o.color), working ? 1 : 0.15, scene.time);
    const [cx, cy] = iso(x + 0.18, y + 0.2, 37);
    flame(ctx, cx, cy, 2.2, scene.time, x * 7);
  },
  candelabra(ctx, it, scene) {
    const [sx, sy] = iso(it.x + it.w / 2, it.y + it.d / 2, 33);
    for (const [i, ox] of [-9, 0, 9].entries()) flame(ctx, sx + ox, sy - (ox ? 8 : 10), 2.1, scene.time, it.x * 3 + i);
  },
  brazier(ctx, it, scene) {
    const [sx, sy] = iso(it.x + it.w / 2, it.y + it.d / 2, 28);
    flame(ctx, sx - 3, sy, 5.5, scene.time, it.x);
    flame(ctx, sx + 3, sy + 1, 4.6, scene.time * 1.1, it.y);
    flame(ctx, sx, sy - 1, 6.2, scene.time * 0.9, it.x + it.y);
  },
  fireplace(ctx, it, scene) {
    const f = faces(it.x, it.y, 0, it.w, it.d, it.h);
    const [fx, fy] = facePoint(f.right, 0.5, 0.06);
    glow(ctx, fx, fy - 8, 34, [255, 120, 40], 0.35 + 0.1 * Math.sin(scene.time * 9));
    for (let k = -2; k <= 2; k++) flame(ctx, fx + k * 5, fy - 1 + Math.abs(k), 6.5 - Math.abs(k), scene.time * (1 + k * 0.07), k * 11);
  },
  cauldron(ctx, it, scene) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const [fx, fy] = iso(cx, cy, 2);
    flame(ctx, fx - 4, fy, 3.6, scene.time, 1);
    flame(ctx, fx + 4, fy, 3.2, scene.time * 1.2, 2);
    const [sx, sy] = iso(cx, cy, 22);
    for (let k = 0; k < 3; k++) {
      const t = (scene.time * 0.9 + k / 3) % 1;
      ctx.fillStyle = `rgba(150,230,120,${1 - t})`;
      ctx.beginPath();
      ctx.arc(sx + Math.sin(k * 2.1 + scene.time) * 6, sy - t * 3, 1.5 + t * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  furnace(ctx, it, scene) {
    const f = faces(it.x, it.y, 0, it.w, it.d, 46);
    const [mx, my] = facePoint(f.right, 0.5, 0.3);
    const pulse = 0.55 + 0.2 * Math.sin(scene.time * 4) + (scene.forgeBusy ? 0.3 : 0);
    glow(ctx, mx, my, 26, [255, 110, 30], pulse);
    poly(ctx, faceQuad(f.right, 0.26, 0.74, 0.14, 0.5), `rgba(255,${140 + Math.round(60 * Math.sin(scene.time * 7))},40,${0.75 + 0.2 * pulse})`);
    flame(ctx, mx, my + 6, 5 + (scene.forgeBusy ? 2 : 0), scene.time, 3);
  },
  pylon(ctx, it, scene) {
    const { x, y, w, d, h } = it;
    const f = faces(x + 0.08, y + 0.08, 8, w - 0.16, d - 0.16, h - 18);
    for (let k = 0; k < 4; k++) {
      const v = 0.18 + k * 0.17;
      const on = Math.sin(scene.time * (2 + k) + x * 5 + k) > -0.2;
      poly(ctx, faceQuad(f.left, 0.4, 0.6, v, v + 0.05), on ? `rgba(120,200,255,${0.75 + 0.25 * Math.sin(scene.time * 5 + k)})` : 'rgba(60,80,140,0.6)');
      poly(ctx, faceQuad(f.right, 0.4, 0.6, v + 0.08, v + 0.13), on ? 'rgba(180,140,255,0.7)' : 'rgba(60,60,120,0.6)');
    }
    const [sx, sy] = iso(x + w / 2, y + d / 2, h - 4 + Math.sin(scene.time * 2 + x) * 3);
    glow(ctx, sx, sy, 10, [140, 200, 255], 0.5);
    poly(ctx, [[sx, sy - 6], [sx + 3.5, sy], [sx, sy + 6], [sx - 3.5, sy]], '#bfe6ff', INK, 0.6);
  },
  greatcrystal(ctx, it, scene) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    // the AI core: its colour says how the AI on this PC is doing (atmosphere.js)
    const color = coreColor(scene.ai || { state: scene.aiState === 'none' ? 'none' : 'ok', working: 0 });
    const [sx, sy] = iso(cx, cy, 52 + Math.sin(scene.time * 1.6) * 4);
    glow(ctx, sx, sy, 40, color, 0.35 + 0.15 * Math.sin(scene.time * 2.2));
    const s = 1 + 0.03 * Math.sin(scene.time * 3);
    const top = [sx, sy - 22 * s];
    const bottom = [sx, sy + 16 * s];
    const left = [sx - 9 * s, sy - 2];
    const right = [sx + 9 * s, sy - 2];
    const mid = [sx + 2, sy + 1];
    const c = (k) => `rgba(${Math.round(color[0] * k)},${Math.round(color[1] * k)},${Math.round(color[2] * k)},0.95)`;
    poly(ctx, [top, left, mid], c(1));
    poly(ctx, [top, mid, right], c(0.7));
    poly(ctx, [bottom, left, mid], c(0.8));
    poly(ctx, [bottom, mid, right], c(0.5));
    poly(ctx, [top, right, bottom, left], null, 'rgba(10,20,40,0.85)', 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(top[0] - 2, top[1] + 5);
    ctx.lineTo(left[0] + 3, left[1]);
    ctx.stroke();
  },
  goldpile(ctx, it, scene) {
    // the hoard grows with the work the team finished today
    const left = scene.hoard ?? 1;
    const cx = it.x + it.w / 2;
    const cy = it.y + it.d / 2;
    const size = 0.35 + 0.65 * left;
    const [sx, sy] = iso(cx, cy, 0);
    const rx = 30 * size + 6;
    const ry = 14 * size + 3;
    const hgt = 22 * size + 2;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + 2, rx + 4, ry + 2, 0, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(sx - rx * 0.3, sy - hgt * 0.8, 2, sx, sy - hgt * 0.3, rx * 1.2);
    g.addColorStop(0, '#fff0a8');
    g.addColorStop(0.45, '#e9b52c');
    g.addColorStop(1, '#8a5f12');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx - rx, sy);
    ctx.quadraticCurveTo(sx - rx * 0.5, sy - hgt * 1.1, sx, sy - hgt);
    ctx.quadraticCurveTo(sx + rx * 0.5, sy - hgt * 1.1, sx + rx, sy);
    ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI);
    ctx.fill();
    ctx.strokeStyle = '#6b4a0e';
    ctx.lineWidth = 1;
    ctx.stroke();
    const r = rng(42);
    for (let k = 0; k < 26 * size; k++) {
      const a = r() * Math.PI;
      const rr = r();
      coin(ctx, sx + Math.cos(a) * rx * rr * 0.9, sy - Math.sin(a) * hgt * rr * 0.9 + ry * 0.2, 2.2);
    }
    // a ruby and an emerald, and a glint
    ctx.fillStyle = '#d62a4a';
    ctx.beginPath();
    ctx.arc(sx - rx * 0.3, sy - hgt * 0.45, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2ad67a';
    ctx.beginPath();
    ctx.arc(sx + rx * 0.35, sy - hgt * 0.3, 2.2, 0, Math.PI * 2);
    ctx.fill();
    const tw = (scene.time * 0.7) % 3;
    if (tw < 0.4) {
      const k = Math.sin((tw / 0.4) * Math.PI);
      ctx.strokeStyle = `rgba(255,255,240,${k})`;
      ctx.lineWidth = 1.2;
      const gx = sx + rx * 0.2;
      const gy = sy - hgt * 0.75;
      ctx.beginPath();
      ctx.moveTo(gx - 5 * k, gy);
      ctx.lineTo(gx + 5 * k, gy);
      ctx.moveTo(gx, gy - 5 * k);
      ctx.lineTo(gx, gy + 5 * k);
      ctx.stroke();
    }
  },
  floatingbook(ctx, it, scene) {
    const [sx, sy] = iso(it.x + it.w / 2, it.y + it.d / 2, 52 + Math.sin(scene.time * 1.8) * 4);
    glow(ctx, sx, sy, 22, [170, 240, 160], 0.4);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.sin(scene.time * 0.9) * 0.15);
    poly(ctx, [[-12, -2], [0, -6], [0, 4], [-12, 7]], '#f3e8cc', INK, 0.7);
    poly(ctx, [[12, -2], [0, -6], [0, 4], [12, 7]], '#e8dab6', INK, 0.7);
    ctx.fillStyle = 'rgba(80,200,120,0.85)';
    ctx.font = '6px serif';
    ctx.fillText('ᚱᚢᚾ', -10, 2);
    ctx.restore();
  },
  questboard(ctx, it, scene) {
    if (!scene.asking) return;
    const [sx, sy] = iso(it.x + it.w / 2, it.y + it.d / 2, it.h);
    glow(ctx, sx, sy - 6, 26, [255, 200, 70], 0.35 + 0.2 * Math.sin(scene.time * 5));
  },
  readingdesk(ctx, it, scene) {
    for (const [i, cx] of [it.x + 0.12, it.x + it.w - 0.12].entries()) {
      const [fx, fy] = iso(cx, it.y + it.d * 0.75, 34);
      flame(ctx, fx, fy, 2.1, scene.time, i + 5);
    }
  },
  feasttable(ctx, it, scene) {
    for (const [i, cx] of [it.x + it.w * 0.3, it.x + it.w * 0.72].entries()) {
      const [fx, fy] = iso(cx, it.y + it.d / 2, 31);
      flame(ctx, fx, fy, 2.2, scene.time, i + 9);
    }
  },
  taverntable(ctx, it, scene) {
    const [fx, fy] = iso(it.x + it.w / 2, it.y + it.d / 2, 33);
    flame(ctx, fx, fy, 1.9, scene.time, 4);
  },
  alchemy(ctx, it, scene) {
    const [ax, ay] = iso(it.x + it.w * 0.3, it.y + it.d * 0.35, 24);
    for (let k = 0; k < 2; k++) {
      const t = (scene.time * 0.8 + k * 0.5) % 1;
      ctx.fillStyle = `rgba(120,255,160,${0.9 - t})`;
      ctx.beginPath();
      ctx.arc(ax + (k ? 1.5 : -1.5), ay - 6 - t * 10, 1 + t, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};
