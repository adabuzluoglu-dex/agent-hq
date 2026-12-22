// Small things in the air of the 3D headquarters: confetti when a task is
// done, water on a plant, steam over the coffee, sparks at the robot arm. One
// draw for all of them.

import * as THREE from 'three';

const MAX = 700;
const SOFT = 0;
const DROP = 1;
const PAPER = 2;
const SPARK = 3;

const VERT = `attribute vec4 aLook; attribute vec3 aColor; uniform float uScale; varying vec3 vColor; varying float vAlpha; varying float vKind; varying float vTurn;
void main() {
  vColor = aColor; vAlpha = aLook.y; vKind = aLook.z; vTurn = aLook.w;
  vec4 p = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * p; gl_PointSize = clamp( aLook.x * uScale / max( 0.05, - p.z ), 1.0, 220.0 );
}`;
const FRAG = `varying vec3 vColor; varying float vAlpha; varying float vKind; varying float vTurn; uniform float uLight;
void main() {
  vec2 p = gl_PointCoord - 0.5; float a = 1.0; vec3 c = vColor;
  if ( vKind < 0.5 ) { a = smoothstep( 0.5, 0.05, length( p ) ); c *= uLight; }
  else if ( vKind < 1.5 ) { p.x *= 2.2; a = smoothstep( 0.5, 0.36, length( p ) ); c = c * uLight + smoothstep( 0.2, 0.0, length( p - vec2( -0.16, -0.16 ) ) ) * 0.6; }
  else if ( vKind < 2.5 ) {
    // a scrap of paper turning in the air
    float s = sin( vTurn ); float k = cos( vTurn ); p = vec2( p.x * k - p.y * s, p.x * s + p.y * k ); float flip = abs( cos( vTurn * 1.7 ) ) * 0.36 + 0.06;
    if ( abs( p.x ) > 0.34 || abs( p.y ) > flip ) discard; c *= ( 0.55 + 0.45 * abs( cos( vTurn * 1.7 ) ) ) * uLight;
  } else { a = smoothstep( 0.5, 0.0, length( p ) ); a *= a; c *= 5.0; }
  gl_FragColor = vec4( c, a * vAlpha ); if ( gl_FragColor.a < 0.004 ) discard;
}`;

export class Effects {
  constructor(scene) {
    this.list = [];
    this.free = [];
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.BufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('aColor', this.col);
    g.setAttribute('aLook', this.look);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: { value: 500 }, uLight: { value: 0.8 } }, transparent: true, depthWrite: false });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
    scene.add(this.points);
  }

  add(p) {
    if (this.list.length < MAX) this.list.push({ g: 0, drag: 0, grow: 0, turn: Math.random() * 6, spin: 0, alpha: 1, floor: -1, ...p, t: 0 });
  }

  // Paper in the agent's colours, thrown up over somebody's head.
  confetti(x, y, z, colors, n = 60) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 0.5 + Math.random() * 1.5;
      this.add({ kind: PAPER, x, y, z, vx: Math.cos(a) * v, vy: 2.2 + Math.random() * 2, vz: Math.sin(a) * v, g: -5.4, drag: 2.1, life: 2 + Math.random() * 1.3, size: 0.035 + Math.random() * 0.03, color: colors[i % colors.length], spin: 4 + Math.random() * 9, floor: 0.012 });
    }
  }

  // A can of water over a plant.
  water(x, y, z) {
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 0.16;
      this.add({ kind: DROP, x: x + Math.cos(a) * r, y: y + 0.5 + Math.random() * 0.1, z: z + Math.sin(a) * r, vx: 0, vy: -0.3, vz: 0, g: -7, life: 0.6, size: 0.022, alpha: 0.75, color: '#bfe2f5', wait: (i / 90) * 1.1, floor: 0.25 });
    }
  }

  steam(x, y, z, n = 16) {
    for (let i = 0; i < n; i++) this.add({ kind: SOFT, x: x + (Math.random() - 0.5) * 0.08, y, z: z + (Math.random() - 0.5) * 0.08, vx: (Math.random() - 0.5) * 0.06, vy: 0.22 + Math.random() * 0.14, vz: (Math.random() - 0.5) * 0.06, drag: 0.4, grow: 0.16, life: 1.6 + Math.random(), size: 0.07, alpha: 0.16, color: '#ffffff', wait: i * 0.09 });
  }

  sparks(x, y, z, n = 40) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 0.6 + Math.random() * 1.6;
      this.add({ kind: SPARK, x, y, z, vx: Math.cos(a) * v, vy: 0.6 + Math.random() * 1.6, vz: Math.sin(a) * v, g: -8, life: 0.4 + Math.random() * 0.5, size: 0.018, color: Math.random() < 0.5 ? '#ffb45a' : '#ffe0a0', wait: Math.random() * 0.5, floor: 0.01 });
    }
  }

  // scale: how many pixels a metre is, one metre away; light: how bright the room is
  update(dt, scale, light) {
    if (!this.list.length) {
      this.points.visible = false;
      return;
    }
    const c = new THREE.Color();
    let n = 0;
    this.list = this.list.filter((p) => {
      if (p.wait > 0) {
        p.wait -= dt;
        return true;
      }
      p.t += dt;
      if (p.t >= p.life) return false;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k + p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.size += p.grow * dt;
      p.turn += p.spin * dt;
      if (p.floor >= 0 && p.y < p.floor) {
        if (p.kind === DROP) return false;
        // (paper and sparks come to rest)
        p.y = p.floor;
        p.vx = p.vz = p.vy = 0;
        p.spin = 0;
      }
      const left = 1 - p.t / p.life;
      this.pos.setXYZ(n, p.x, p.y, p.z);
      c.set(p.color);
      this.col.setXYZ(n, c.r, c.g, c.b);
      this.look.setXYZW(n, p.size, p.alpha * Math.min(1, left * 3) * (p.kind === SOFT ? Math.min(1, p.t * 4) : 1), p.kind, p.turn);
      n += 1;
      return true;
    });
    this.points.geometry.setDrawRange(0, n);
    this.points.visible = n > 0;
    this.mat.uniforms.uScale.value = scale;
    this.mat.uniforms.uLight.value = light;
    for (const a of [this.pos, this.col, this.look]) a.needsUpdate = true;
  }
}
