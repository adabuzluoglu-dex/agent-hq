// The agents as little fantasy adventurers, one class per craft. Drawn with
// paths every frame (they move), and as portraits for the side panel.
import { shade, mix, INK, roundRect, glow } from './iso.js';
import { themed } from './tint.js';

// What each agent wears and carries.
export const CLASSES = {
  nova: { hat: 'wizard', robe: true, item: 'staff' },
  atlas: { hat: 'goggles', apron: true, item: 'flask' },
  quill: { hat: 'feather', item: 'quill' },
  byte: { hat: 'tinker', beard: true, item: 'wrench', belt: true },
  echo: { hat: 'plume', tabard: true, item: 'horn' },
  sage: { hat: 'knight', armor: true, cape: true, item: 'sword' },
  pixel: { hat: 'floppy', smock: true, item: 'brush' },
  ledger: { hat: 'merchant', glasses: true, item: 'pouch' },
  scout: { hat: 'hood', cape: true, item: 'bow' },
  hermes: { hat: 'winged', item: 'satchel' },
};
const DEFAULT = { hat: 'none', item: 'none' };
const SKIN = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#f5d0b5', '#d4a373', '#ffdbac', '#a0673c', '#e8b98a', '#b07a4f'];

// How the look (themes.js) draws the agents:
//   cute    a big round head, a small round body, big shiny eyes, rosy cheeks
//   helmet  a glass space helmet (and no hat under it)
//   visor   a glowing visor across the eyes
let CUTE = false;
let HELMET = false;
let VISOR = false;
export function setCharStyle(style = {}) {
  CUTE = Boolean(style.cute);
  HELMET = Boolean(style.helmet);
  VISOR = Boolean(style.visor);
}
export const charStyle = () => ({ cute: CUTE, helmet: HELMET, visor: VISOR });
const HEAD_CUTE = 1.42;

export function skinOf(index) {
  return SKIN[index % SKIN.length];
}

function fillStroke(ctx, fill, lw = 1) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function rr(ctx, x, y, w, h, r, fill, lw = 1) {
  roundRect(ctx, x, y, w, h, Math.min(r, w / 2, h / 2));
  fillStroke(ctx, fill, lw);
}

// ---------- held items ----------

function drawItem(ctx, kind, hx, hy, color, t, working) {
  ctx.lineCap = 'round';
  switch (kind) {
    case 'staff': {
      ctx.strokeStyle = '#6b4424';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(hx, hy + 12);
      ctx.lineTo(hx, hy - 26);
      ctx.stroke();
      const glowPower = working ? 0.8 + 0.2 * Math.sin(t * 6) : 0.45;
      glow(ctx, hx, hy - 29, 9, [255, 214, 107], glowPower * 0.6);
      ctx.fillStyle = '#ffe58a';
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const r = k % 2 ? 1.8 : 4.2;
        ctx.lineTo(hx + Math.cos(a) * r, hy - 29 + Math.sin(a) * r);
      }
      ctx.closePath();
      fillStroke(ctx, '#ffe58a', 0.8);
      break;
    }
    case 'flask':
      ctx.beginPath();
      ctx.arc(hx, hy + 1, 3.4, 0, Math.PI * 2);
      fillStroke(ctx, '#5fd38a', 0.8);
      ctx.fillStyle = '#d8f5e0';
      ctx.fillRect(hx - 1, hy - 5, 2, 3.5);
      break;
    case 'quill':
      ctx.strokeStyle = '#f6f1e6';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(hx, hy + 2);
      ctx.quadraticCurveTo(hx + 5, hy - 6, hx + 3, hy - 13);
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.6;
      ctx.stroke();
      break;
    case 'wrench':
      ctx.strokeStyle = '#a0a6ae';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(hx, hy + 3);
      ctx.lineTo(hx + 1, hy - 8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(hx + 1, hy - 10, 2.6, 0.6, Math.PI * 2 - 0.6);
      ctx.stroke();
      break;
    case 'horn':
      ctx.beginPath();
      ctx.moveTo(hx - 2, hy);
      ctx.lineTo(hx + 8, hy - 5);
      ctx.lineTo(hx + 9, hy + 3);
      ctx.closePath();
      fillStroke(ctx, '#d6a23a', 0.8);
      break;
    case 'sword':
      // sheathed at the hip
      ctx.strokeStyle = '#3a2414';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(hx - 3, hy + 2);
      ctx.lineTo(hx + 5, hy + 13);
      ctx.stroke();
      ctx.strokeStyle = '#d6aa4a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx - 6, hy + 1);
      ctx.lineTo(hx, hy - 3);
      ctx.stroke();
      break;
    case 'brush':
      ctx.strokeStyle = '#7a4a28';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(hx, hy + 3);
      ctx.lineTo(hx + 3, hy - 9);
      ctx.stroke();
      ctx.fillStyle = ['#e76f51', '#2a9d8f', '#e9c46a'][Math.floor(t / 2) % 3];
      ctx.beginPath();
      ctx.arc(hx + 3.4, hy - 10, 1.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'pouch':
      ctx.beginPath();
      ctx.ellipse(hx, hy + 3, 3.6, 4.2, 0, 0, Math.PI * 2);
      fillStroke(ctx, '#8a5a2a', 0.8);
      ctx.fillStyle = '#e6b42e';
      ctx.beginPath();
      ctx.arc(hx, hy + 1, 1.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    default:
      break;
  }
  ctx.lineCap = 'butt';
}

// ---------- hats ----------

function drawHat(ctx, kind, x, hy, color, front, t) {
  const dark = shade(color, -0.35);
  switch (kind) {
    case 'wizard': {
      ctx.beginPath();
      ctx.ellipse(x, hy - 5, 11, 3.2, 0, 0, Math.PI * 2);
      fillStroke(ctx, dark);
      ctx.beginPath();
      ctx.moveTo(x - 7.5, hy - 6);
      ctx.quadraticCurveTo(x - 2, hy - 18, x + 4 + Math.sin(t * 2) * 0.8, hy - 27);
      ctx.quadraticCurveTo(x + 4, hy - 15, x + 7.5, hy - 6);
      ctx.closePath();
      fillStroke(ctx, shade(color, -0.2));
      ctx.fillStyle = '#ffe58a';
      for (const [sx, sy] of [[-2, -12], [2.5, -18], [1, -8]]) ctx.fillRect(x + sx - 0.9, hy + sy - 0.9, 1.8, 1.8);
      break;
    }
    case 'goggles':
      rr(ctx, x - 8.5, hy - 2.8, 17, 3.2, 1.2, '#5b3a1e', 0.8);
      for (const gx of [-3.8, 3.8]) {
        ctx.beginPath();
        ctx.arc(x + gx, hy - 1.6, 2.9, 0, Math.PI * 2);
        fillStroke(ctx, '#b8892f', 0.8);
        ctx.fillStyle = '#9fd3ff';
        ctx.beginPath();
        ctx.arc(x + gx, hy - 1.6, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'feather':
      ctx.beginPath();
      ctx.ellipse(x + 1, hy - 3.5, 9, 4, -0.15, Math.PI, 0);
      ctx.closePath();
      fillStroke(ctx, color);
      ctx.strokeStyle = '#f7e7f0';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x + 5, hy - 5);
      ctx.quadraticCurveTo(x + 13, hy - 12, x + 9 + Math.sin(t * 3) * 0.8, hy - 20);
      ctx.stroke();
      break;
    case 'tinker':
      ctx.beginPath();
      ctx.arc(x, hy - 1, 8.4, Math.PI, 0);
      ctx.closePath();
      fillStroke(ctx, '#7a5230');
      rr(ctx, x - 8.6, hy - 2.4, 17.2, 2.6, 1, '#4a2e18', 0.7);
      if (front) {
        for (const gx of [-3.4, 3.4]) {
          ctx.beginPath();
          ctx.arc(x + gx, hy - 4.6, 2.4, 0, Math.PI * 2);
          fillStroke(ctx, '#b8892f', 0.7);
          ctx.fillStyle = '#ffcf6a';
          ctx.beginPath();
          ctx.arc(x + gx, hy - 4.6, 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    case 'plume':
      ctx.beginPath();
      ctx.ellipse(x, hy - 3, 8.5, 3.6, 0, Math.PI, 0);
      ctx.closePath();
      fillStroke(ctx, '#2a3a6a');
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x - 1, hy - 5);
      ctx.quadraticCurveTo(x - 5, hy - 16, x + 3 + Math.sin(t * 4) * 1, hy - 19);
      ctx.quadraticCurveTo(x + 2, hy - 11, x + 3, hy - 5);
      ctx.closePath();
      fillStroke(ctx, color, 0.8);
      break;
    case 'knight':
      ctx.beginPath();
      ctx.arc(x, hy + 1.5, 9, Math.PI, 0);
      ctx.lineTo(x + 9, hy + 6);
      ctx.lineTo(x - 9, hy + 6);
      ctx.closePath();
      fillStroke(ctx, '#a7aeb8');
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.fillRect(x - 6, hy - 5, 2, 8);
      if (front) {
        ctx.fillStyle = '#1b1d22';
        ctx.fillRect(x - 6, hy + 1, 12, 1.8);
        ctx.fillRect(x - 0.8, hy + 1, 1.6, 5);
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x - 1, hy - 7);
      ctx.quadraticCurveTo(x + 6, hy - 18, x + 13, hy - 12 + Math.sin(t * 3) * 1);
      ctx.quadraticCurveTo(x + 6, hy - 10, x + 2, hy - 6);
      ctx.closePath();
      fillStroke(ctx, color, 0.8);
      break;
    case 'floppy':
      ctx.beginPath();
      ctx.ellipse(x, hy - 2, 13, 3.6, -0.08, 0, Math.PI * 2);
      fillStroke(ctx, dark);
      ctx.beginPath();
      ctx.ellipse(x + 1, hy - 5, 7.5, 5.5, 0, Math.PI, 0);
      ctx.closePath();
      fillStroke(ctx, color);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(x + 6, hy - 6, 1.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'merchant':
      rr(ctx, x - 7, hy - 13, 14, 11, 2, shade(color, -0.25));
      rr(ctx, x - 9, hy - 4, 18, 4.5, 2.2, '#8a6a4a');
      ctx.fillStyle = '#e6b42e';
      ctx.fillRect(x - 7, hy - 7, 14, 1.6);
      break;
    case 'hood':
      if (front) {
        ctx.beginPath();
        ctx.moveTo(x - 10, hy + 13);
        ctx.quadraticCurveTo(x - 11, hy - 10, x + 1, hy - 11);
        ctx.quadraticCurveTo(x + 11, hy - 9, x + 10, hy + 13);
        ctx.quadraticCurveTo(x + 7, hy + 4, x + 6, hy + 1);
        ctx.quadraticCurveTo(x, hy - 5, x - 6, hy + 1);
        ctx.quadraticCurveTo(x - 7, hy + 4, x - 10, hy + 13);
        fillStroke(ctx, shade(color, -0.15));
      } else {
        ctx.beginPath();
        ctx.moveTo(x - 10, hy + 13);
        ctx.quadraticCurveTo(x - 11, hy - 10, x + 1, hy - 11);
        ctx.quadraticCurveTo(x + 11, hy - 9, x + 10, hy + 13);
        ctx.closePath();
        fillStroke(ctx, shade(color, -0.15));
      }
      break;
    case 'winged':
      ctx.beginPath();
      ctx.arc(x, hy - 0.5, 8.2, Math.PI, 0);
      ctx.closePath();
      fillStroke(ctx, '#8a95a8');
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + side * 7, hy - 3);
        ctx.quadraticCurveTo(x + side * 15, hy - 9 - Math.sin(t * 5) * 1.2, x + side * 13, hy - 1);
        ctx.quadraticCurveTo(x + side * 11, hy - 3, x + side * 7, hy - 1);
        ctx.closePath();
        fillStroke(ctx, '#f4f4f0', 0.8);
      }
      break;
    case 'nightcap':
      ctx.beginPath();
      ctx.moveTo(x - 8, hy - 1);
      ctx.quadraticCurveTo(x - 2, hy - 14, x + 12, hy - 8);
      ctx.quadraticCurveTo(x + 4, hy - 6, x + 8, hy - 1);
      ctx.closePath();
      fillStroke(ctx, color);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x + 12, hy - 8, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    default:
      break;
  }
}

// ---------- head ----------

function drawHead(ctx, a, cls, x, y, front, mood, t, asleep = false) {
  if (CUTE) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(HEAD_CUTE, HEAD_CUTE);
    ctx.translate(-x, -y);
  }
  drawHeadShape(ctx, a, cls, x, y, front, mood, t, asleep);
  if (CUTE) ctx.restore();
  if (HELMET && !asleep) drawHelmet(ctx, x, y, t, CUTE ? HEAD_CUTE : 1);
}

// A glass bubble over the head, a collar, and a little antenna light.
function drawHelmet(ctx, x, y, t, k) {
  const r = 11.2 * k;
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.86, r * 0.72, r * 0.24, 0, 0, Math.PI * 2);
  fillStroke(ctx, '#c9d2de', 0.8);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(170,215,255,0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(215,236,255,0.9)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 1.4 * k;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.78, Math.PI * 1.1, Math.PI * 1.42);
  ctx.stroke();
  ctx.strokeStyle = '#9aa4b4';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + r * 0.5, y - r * 0.86);
  ctx.lineTo(x + r * 0.62, y - r * 1.28);
  ctx.stroke();
  ctx.fillStyle = Math.sin(t * 3) > 0 ? '#ff6a5a' : '#ffb0a6';
  ctx.beginPath();
  ctx.arc(x + r * 0.63, y - r * 1.32, 1.3, 0, Math.PI * 2);
  ctx.fill();
}

function drawCuteEyes(ctx, x, y, closed) {
  if (closed) {
    ctx.strokeStyle = '#1b130e';
    ctx.lineWidth = 0.8;
    ctx.lineCap = 'round';
    for (const ex of [-3, 3]) {
      ctx.beginPath();
      ctx.arc(x + ex, y + 1.2, 1.5, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
    return;
  }
  for (const ex of [-3, 3]) {
    ctx.fillStyle = '#1b130e';
    ctx.beginPath();
    ctx.ellipse(x + ex, y + 1.6, 1.45, 1.95, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.arc(x + ex - 0.5, y + 0.8, 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + ex + 0.55, y + 2.5, 0.32, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawHeadShape(ctx, a, cls, x, y, front, mood, t, asleep = false) {
  const skin = a.skin;
  const hair = a.hair || '#2b1d12';
  // hair behind the head
  if (!front || cls.hat === 'none' || HELMET) {
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    fillStroke(ctx, hair);
  }
  if (front) {
    ctx.beginPath();
    ctx.arc(x, y + 0.5, 7.4, 0, Math.PI * 2);
    fillStroke(ctx, skin);
    // bangs
    ctx.beginPath();
    ctx.arc(x, y - 0.5, 7.8, Math.PI * 1.04, Math.PI * 1.96);
    ctx.quadraticCurveTo(x + 2, y - 3, x - 7.8, y - 1.2);
    fillStroke(ctx, hair, 0.8);
    if (cls.beard) {
      ctx.beginPath();
      ctx.moveTo(x - 6.5, y + 2);
      ctx.quadraticCurveTo(x, y + 12, x + 6.5, y + 2);
      ctx.quadraticCurveTo(x, y + 5, x - 6.5, y + 2);
      fillStroke(ctx, shade(hair, 0.15), 0.8);
    }
    // face
    ctx.fillStyle = '#1b130e';
    if (CUTE) drawCuteEyes(ctx, x, y, asleep || mood === 'blink');
    else if (asleep || mood === 'blink') {
      ctx.fillRect(x - 4, y + 1.6, 2.6, 0.9);
      ctx.fillRect(x + 1.4, y + 1.6, 2.6, 0.9);
    } else {
      ctx.fillRect(x - 3.6, y + 0.4, 1.8, 2.6);
      ctx.fillRect(x + 1.8, y + 0.4, 1.8, 2.6);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(x - 3.2, y + 0.6, 0.7, 0.7);
      ctx.fillRect(x + 2.2, y + 0.6, 0.7, 0.7);
    }
    if (cls.glasses) {
      ctx.strokeStyle = '#d6aa4a';
      ctx.lineWidth = 0.8;
      for (const gx of [-2.7, 2.7]) {
        ctx.beginPath();
        ctx.arc(x + gx, y + 1.6, 2.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (VISOR && !asleep) {
      // a glowing band across the eyes
      const vg = ctx.createLinearGradient(x - 7, y, x + 7, y);
      vg.addColorStop(0, 'rgba(56,242,255,0.95)');
      vg.addColorStop(1, 'rgba(255,79,216,0.95)');
      roundRect(ctx, x - 7.6, y - 0.4, 15.2, 3.8, 1.9);
      ctx.fillStyle = vg;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(x - 5.5, y + 0.2, 3.2, 0.8);
      glow(ctx, x, y + 1.5, 10, [80, 230, 255], 0.35);
    }
    ctx.fillStyle = CUTE ? 'rgba(255,120,150,0.5)' : 'rgba(230,110,100,0.35)';
    ctx.beginPath();
    if (CUTE) {
      ctx.ellipse(x - 5.2, y + 4.2, 1.9, 1.15, 0, 0, Math.PI * 2);
      ctx.ellipse(x + 5.2, y + 4.2, 1.9, 1.15, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(x - 5, y + 4, 1.5, 0, Math.PI * 2);
      ctx.arc(x + 5, y + 4, 1.5, 0, Math.PI * 2);
    }
    ctx.fill();
    if (mood === 'happy') {
      ctx.strokeStyle = '#1b130e';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(x, y + 4, 2.2, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (mood === 'worried') {
      ctx.fillStyle = '#1b130e';
      ctx.fillRect(x - 1.6, y + 5, 3.2, 0.9);
    }
  } else {
    // seen from behind: all hair
    ctx.beginPath();
    ctx.arc(x, y + 0.5, 7.6, 0, Math.PI * 2);
    fillStroke(ctx, hair);
  }
  drawHat(ctx, asleep ? 'nightcap' : HELMET ? 'none' : cls.hat, x, y - 4.5, a.color, front, t);
}

// ---------- the whole body ----------

// s: { x, y (feet, world px), pose: stand|walk|sit|sleep, front, dir (1|-1),
//      walk (phase), t, working, mood: ''|happy|worried|blink, bob }
export function drawCharacter(ctx, a, s) {
  const cls = CLASSES[a.id] || DEFAULT;
  const color = a.color;
  const dark = shade(color, -0.3);
  const t = s.t;
  ctx.save();
  ctx.translate(s.x, s.y);
  if (s.dir < 0) ctx.scale(-1, 1);

  if (s.pose === 'sleep') {
    // under the blanket, head on the pillow, in a nightcap
    ctx.beginPath();
    ctx.ellipse(-16, 10, 19, 8, -0.46, 0, Math.PI * 2);
    fillStroke(ctx, shade(color, 0.12));
    const breath = Math.sin(t * 1.6) * 0.6;
    drawHead(ctx, a, cls, 0, -4 + breath * 0.3, true, 'blink', t, true);
    ctx.restore();
    return;
  }

  const walking = s.pose === 'walk';
  const sit = s.pose === 'sit';
  const bob = s.bob || 0;
  const breathe = walking ? 0 : Math.sin(t * 2.2 + (a.index || 0)) * 0.5;
  const legH = CUTE ? (sit ? 3 : 6) : sit ? 4 : 9;
  const bodyH = CUTE ? 11 : 15;
  const bodyTop = -legH - bodyH - bob;
  const swing = walking ? Math.sin(s.walk) : 0;

  // back things (bow on the back, cape) when facing the camera
  if (s.front && cls.item === 'bow') {
    ctx.strokeStyle = '#7a4a28';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(-2, bodyTop + 6, 11, -1.1, 1.1);
    ctx.stroke();
  }
  if (cls.cape && s.front) {
    ctx.beginPath();
    ctx.moveTo(-8, bodyTop + 1);
    ctx.lineTo(8, bodyTop + 1);
    ctx.lineTo(10 + swing, sit ? -2 : 0);
    ctx.lineTo(-10 + swing, sit ? -2 : 0);
    ctx.closePath();
    fillStroke(ctx, dark);
  }

  // legs
  if (!cls.robe) {
    const boot = '#3a2a1e';
    if (sit) {
      rr(ctx, -6.5, -legH - 1, 5.5, legH + 1, 2, '#3b3f4f', 0.8);
      rr(ctx, 1, -legH - 1, 5.5, legH + 1, 2, '#3b3f4f', 0.8);
      rr(ctx, -7, -2, 6.5, 3, 1.4, boot, 0.8);
      rr(ctx, 0.5, -2, 6.5, 3, 1.4, boot, 0.8);
    } else {
      const l = swing * 2.6;
      rr(ctx, -6, -legH - bob + l * 0.3, 5, legH - l * 0.3, 2, '#3b3f4f', 0.8);
      rr(ctx, 1, -legH - bob - l * 0.3, 5, legH + l * 0.3, 2, '#3b3f4f', 0.8);
      rr(ctx, -6.6, -3 - bob + l * 0.3 + legH * 0, 6, 3.4, 1.5, boot, 0.8);
      rr(ctx, 0.6, -3 - bob - l * 0.3, 6, 3.4, 1.5, boot, 0.8);
    }
  }

  // body
  if (cls.robe) {
    ctx.beginPath();
    ctx.moveTo(-7, bodyTop + 1);
    ctx.lineTo(7, bodyTop + 1);
    ctx.lineTo(10 + swing * 1.5, sit ? -3 : -bob);
    ctx.lineTo(-10 + swing * 1.5, sit ? -3 : -bob);
    ctx.closePath();
    fillStroke(ctx, color);
    ctx.fillStyle = 'rgba(255,230,140,0.8)';
    ctx.fillRect(-10 + swing * 1.5, (sit ? -3 : -bob) - 2, 20, 1.6);
    ctx.fillStyle = shade(color, -0.25);
    ctx.fillRect(-1, bodyTop + 2, 2, bodyH + legH - 4);
  } else {
    rr(ctx, -8, bodyTop + breathe * 0.3, 16, bodyH + 1, CUTE ? 7 : 5, color);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    roundRect(ctx, -8, bodyTop, 16, 5, 4);
    ctx.fill();
  }
  if (cls.armor) {
    rr(ctx, -7.5, bodyTop + 1, 15, 11, 4, '#aab1bb', 0.9);
    ctx.fillStyle = color;
    ctx.fillRect(-2, bodyTop + 1.5, 4, 13);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fillRect(-6, bodyTop + 2.5, 2, 7);
  }
  if (cls.apron) {
    rr(ctx, -6, bodyTop + 4, 12, bodyH - 2, 2, '#8a6a46', 0.8);
    ctx.fillStyle = '#5b3a1e';
    ctx.fillRect(-6, bodyTop + 4, 12, 1.2);
  }
  if (cls.tabard) {
    rr(ctx, -4.5, bodyTop + 2, 9, bodyH, 1.5, '#f3e6c6', 0.8);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, bodyTop + 5);
    ctx.lineTo(3, bodyTop + 9);
    ctx.lineTo(0, bodyTop + 13);
    ctx.lineTo(-3, bodyTop + 9);
    ctx.fill();
  }
  if (cls.smock) {
    for (const [sx, sy, c] of [[-4, 6, '#e76f51'], [3, 9, '#2a9d8f'], [-1, 12, '#e9c46a']]) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(sx, bodyTop + sy, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (!cls.robe && !cls.armor) {
    // belt with a buckle
    ctx.fillStyle = '#3a2414';
    ctx.fillRect(-8, bodyTop + bodyH - 4, 16, 2.4);
    ctx.fillStyle = '#d6aa4a';
    ctx.fillRect(-1.4, bodyTop + bodyH - 4.2, 2.8, 2.8);
  }
  if (cls.item === 'satchel') {
    ctx.strokeStyle = '#5b3a1e';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-6, bodyTop + 1);
    ctx.lineTo(6, bodyTop + bodyH - 3);
    ctx.stroke();
    rr(ctx, 3, bodyTop + bodyH - 6, 8, 7, 2, '#8a5a2a', 0.8);
    ctx.fillStyle = '#e8d5a8';
    ctx.fillRect(5, bodyTop + bodyH - 8, 2, 3);
  }

  // arms
  const typing = s.working && sit ? Math.sin(t * 16) * 1.3 : 0;
  const armSwing = walking ? swing * 3.2 : typing;
  const armH = CUTE ? 8 : 11;
  rr(ctx, -12, bodyTop + 2.5 + armSwing, 4.6, armH, 2.3, shade(color, -0.12), 0.8);
  rr(ctx, 7.4, bodyTop + 2.5 - armSwing, 4.6, armH, 2.3, shade(color, -0.12), 0.8);
  ctx.fillStyle = a.skin;
  ctx.beginPath();
  ctx.arc(-9.7, bodyTop + armH + 2.5 + armSwing, CUTE ? 2.3 : 2, 0, Math.PI * 2);
  ctx.arc(9.7, bodyTop + armH + 2.5 - armSwing, CUTE ? 2.3 : 2, 0, Math.PI * 2);
  ctx.fill();

  // cape over the back when facing away
  if (cls.cape && !s.front) {
    ctx.beginPath();
    ctx.moveTo(-8.5, bodyTop + 1);
    ctx.lineTo(8.5, bodyTop + 1);
    ctx.lineTo(10 + swing, sit ? -2 : -bob);
    ctx.lineTo(-10 + swing, sit ? -2 : -bob);
    ctx.closePath();
    fillStroke(ctx, dark);
    if (cls.item === 'bow') {
      ctx.strokeStyle = '#7a4a28';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(-2, bodyTop + 6, 11, -1.1, 1.1);
      ctx.stroke();
    }
  }

  // the item in the right hand (or at the hip)
  if (s.front && cls.item !== 'bow' && cls.item !== 'satchel') drawItem(ctx, cls.item, cls.item === 'sword' ? 6 : 10, bodyTop + (CUTE ? 10 : 12) - armSwing, color, t, s.working);

  drawHead(ctx, a, cls, 0, bodyTop - (CUTE ? 8.6 : 6.5) + breathe * 0.2, s.front, s.mood, t);
  ctx.restore();
}

// A head-and-shoulders portrait for the side panel, as a data URL.
export function portrait(a, size = 96) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = themed(c.getContext('2d'), 'chars');
  const g = ctx.createRadialGradient(size / 2, size * 0.4, 4, size / 2, size / 2, size * 0.7);
  g.addColorStop(0, mix(a.color, '#ffffff', 0.25));
  g.addColorStop(1, shade(a.color, -0.55));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // frame the head, the hat and the shoulders
  const k = size / 50;
  ctx.save();
  ctx.translate(size / 2, size / 2 + 34 * k);
  ctx.scale(k, k);
  drawCharacter(ctx, a, { x: 0, y: 0, pose: 'stand', front: true, dir: 1, walk: 0, t: 0.6, working: false, mood: 'happy' });
  ctx.restore();
  return c.toDataURL('image/png');
}
