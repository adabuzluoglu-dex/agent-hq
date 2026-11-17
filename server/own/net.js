// Our own AI's network: a small language model (a transformer), written here
// from scratch. No library, no borrowed weights: it starts with random numbers
// and everything it knows, it learned on this PC.
//
// What it is: token and position embeddings, a stack of blocks (attention over
// what came before, then a small two-layer network, each with a residual
// connection and a normalisation in front), and a last normalisation. It
// reads tokens and says, for every position, how likely each token is to come
// next. Learning is the reverse walk through the same steps (backpropagation,
// written out by hand below) followed by an Adam step.
//
// All numbers of the model live in one flat array (this.p); the gradients and
// Adam's two memories have the same layout, so a training step is three loops.

// How it grows: it starts as a seed and moves up a stage when it has stopped
// getting better at its size and there is enough of the team's text to learn
// more from (mind.js decides). `vocab` is the tokenizer's and the same for all.
export const STAGES = [
  { name: 'seed', dim: 64, layers: 2, heads: 4, ctx: 64, minCorpus: 0 },
  { name: 'sprout', dim: 128, layers: 3, heads: 4, ctx: 128, minCorpus: 250_000 },
  { name: 'sapling', dim: 192, layers: 4, heads: 6, ctx: 192, minCorpus: 1_500_000 },
  { name: 'tree', dim: 256, layers: 6, heads: 8, ctx: 256, minCorpus: 6_000_000 },
  // only with the bunker's library to read (tens of millions of tokens)
  { name: 'grove', dim: 384, layers: 8, heads: 6, ctx: 384, minCorpus: 15_000_000 },
  { name: 'forest', dim: 512, layers: 10, heads: 8, ctx: 512, minCorpus: 40_000_000 },
];

// The work of reading one token while learning (multiply-adds, roughly).
export const flopsPerToken = (cfg) => 6 * layout(cfg).size + 6 * cfg.layers * cfg.ctx * cfg.dim;

const EPS = 1e-5;
const GELU_C = Math.sqrt(2 / Math.PI);

// Where each part of the model sits in the flat array.
export function layout({ vocab: V, ctx: C, dim: d, layers: L }) {
  let n = 0;
  const take = (size) => {
    const at = n;
    n += size;
    return at;
  };
  const lay = { wte: take(V * d), wpe: take(C * d), blocks: [], decay: [] };
  for (let l = 0; l < L; l++) {
    const b = {
      ln1g: take(d), ln1b: take(d), qkvW: take(3 * d * d), qkvB: take(3 * d), projW: take(d * d), projB: take(d),
      ln2g: take(d), ln2b: take(d), fcW: take(4 * d * d), fcB: take(4 * d), outW: take(4 * d * d), outB: take(d),
    };
    lay.blocks.push(b);
    // the weight matrices are pulled gently towards zero while learning (not the rest)
    lay.decay.push([b.qkvW, 3 * d * d], [b.projW, d * d], [b.fcW, 4 * d * d], [b.outW, 4 * d * d]);
  }
  lay.lnfg = take(d);
  lay.lnfb = take(d);
  lay.size = n;
  return lay;
}

export const paramCount = (cfg) => layout(cfg).size;

// A small random number generator with a seed, so a model can be made again exactly.
export function rng(seed) {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return next;
}

// ---------- the few loops everything is made of ----------

function dot(a, ao, b, bo, n) {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let i = 0;
  for (; i + 3 < n; i += 4) {
    s0 += a[ao + i] * b[bo + i];
    s1 += a[ao + i + 1] * b[bo + i + 1];
    s2 += a[ao + i + 2] * b[bo + i + 2];
    s3 += a[ao + i + 3] * b[bo + i + 3];
  }
  for (; i < n; i++) s0 += a[ao + i] * b[bo + i];
  return s0 + s1 + s2 + s3;
}

function axpy(y, yo, a, x, xo, n) {
  for (let i = 0; i < n; i++) y[yo + i] += a * x[xo + i];
}

// y[i] = W x[i] + b for n rows. W is [out][in].
function linear(x, xo, n, inD, P, wo, bo, outD, y, yo) {
  for (let i = 0; i < n; i++) {
    const xi = xo + i * inD;
    const yi = yo + i * outD;
    for (let o = 0; o < outD; o++) y[yi + o] = P[bo + o] + dot(x, xi, P, wo + o * inD, inD);
  }
}

// The way back through a linear layer: adds to the gradients of W and b, and
// (when dx is given) writes the gradient of its input.
function linearBack(x, xo, n, inD, P, G, wo, bo, outD, dy, dyo, dx, dxo) {
  if (dx) dx.fill(0, dxo, dxo + n * inD);
  for (let i = 0; i < n; i++) {
    const xi = xo + i * inD;
    for (let o = 0; o < outD; o++) {
      const g = dy[dyo + i * outD + o];
      if (g === 0) continue;
      G[bo + o] += g;
      axpy(G, wo + o * inD, g, x, xi, inD);
      if (dx) axpy(dx, dxo + i * inD, g, P, wo + o * inD, inD);
    }
  }
}

// Layer normalisation of n rows: y = gain * (x - mean) / spread + bias.
function norm(x, xo, n, d, P, go, bo, xhat, inv, y, yo) {
  for (let i = 0; i < n; i++) {
    const xi = xo + i * d;
    let mean = 0;
    for (let k = 0; k < d; k++) mean += x[xi + k];
    mean /= d;
    let v = 0;
    for (let k = 0; k < d; k++) v += (x[xi + k] - mean) * (x[xi + k] - mean);
    const s = 1 / Math.sqrt(v / d + EPS);
    inv[i] = s;
    for (let k = 0; k < d; k++) {
      const xh = (x[xi + k] - mean) * s;
      xhat[i * d + k] = xh;
      y[yo + i * d + k] = P[go + k] * xh + P[bo + k];
    }
  }
}

// (dx may be the same array as dy)
function normBack(dy, dyo, n, d, P, G, go, bo, xhat, inv, dx, dxo, tmp) {
  for (let i = 0; i < n; i++) {
    let m1 = 0;
    let m2 = 0;
    for (let k = 0; k < d; k++) {
      const g = dy[dyo + i * d + k];
      const xh = xhat[i * d + k];
      G[go + k] += g * xh;
      G[bo + k] += g;
      const t = g * P[go + k];
      tmp[k] = t;
      m1 += t;
      m2 += t * xh;
    }
    m1 /= d;
    m2 /= d;
    for (let k = 0; k < d; k++) dx[dxo + i * d + k] = inv[i] * (tmp[k] - m1 - xhat[i * d + k] * m2);
  }
}

const gelu = (x) => 0.5 * x * (1 + Math.tanh(GELU_C * (x + 0.044715 * x * x * x)));
function geluSlope(x) {
  const t = Math.tanh(GELU_C * (x + 0.044715 * x * x * x));
  return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * GELU_C * (1 + 3 * 0.044715 * x * x);
}

export class Net {
  // cfg: { vocab, ctx, dim, layers, heads }. Float64Array is used by the tests
  // that compare the gradients with measured slopes.
  // `arrays`: { p, g } to work on arrays made elsewhere (shared between threads).
  constructor(cfg, { seed = 1, Float = Float32Array, arrays = null } = {}) {
    if (cfg.dim % cfg.heads) throw new Error('dim must be a multiple of heads');
    this.cfg = { vocab: cfg.vocab, ctx: cfg.ctx, dim: cfg.dim, layers: cfg.layers, heads: cfg.heads };
    this.Float = Float;
    this.lay = layout(this.cfg);
    this.p = arrays?.p || new Float(this.lay.size);
    this.g = arrays?.g || new Float(this.lay.size);
    this.m = null; // Adam's memories, made when learning starts
    this.v = null;
    this.t = 0; // learning steps taken
    this.work = null;
    if (!arrays) this.init(seed);
  }

  // Moves the model's numbers and gradients into memory that threads can share.
  share() {
    const move = (a) => {
      if (a.buffer instanceof SharedArrayBuffer) return a;
      const out = new Float32Array(new SharedArrayBuffer(a.length * 4));
      out.set(a);
      return out;
    };
    this.p = move(this.p);
    this.g = move(this.g);
    return this;
  }

  init(seed) {
    const { vocab: V, ctx: C, dim: d, layers: L } = this.cfg;
    const { p, lay } = this;
    const r = rng(seed);
    const fill = (at, n, std) => {
      for (let i = 0; i < n; i++) p[at + i] = r.normal() * std;
    };
    fill(lay.wte, V * d, 0.02);
    fill(lay.wpe, C * d, 0.02);
    const res = 0.02 / Math.sqrt(2 * L); // what's added to the residual stream starts small
    for (const b of lay.blocks) {
      p.fill(1, b.ln1g, b.ln1g + d);
      p.fill(1, b.ln2g, b.ln2g + d);
      fill(b.qkvW, 3 * d * d, 0.02);
      fill(b.projW, d * d, res);
      fill(b.fcW, 4 * d * d, 0.02);
      fill(b.outW, 4 * d * d, res);
    }
    p.fill(1, lay.lnfg, lay.lnfg + d);
  }

  // the arrays one sequence needs on its way forward and back
  buffers() {
    if (this.work) return this.work;
    const { vocab: V, ctx: C, dim: d, layers: L, heads: H } = this.cfg;
    const F = this.Float;
    const w = {
      h: new F(C * d), dh: new F(C * d), t1: new F(C * d), t4: new F(C * 4 * d), dq: new F(C * 3 * d),
      xhf: new F(C * d), invf: new F(C), hf: new F(C * d), logits: new F(V), da: new F(C), tmp: new F(d), blocks: [],
    };
    for (let l = 0; l < L; l++) {
      w.blocks.push({
        xh1: new F(C * d), inv1: new F(C), a: new F(C * d), qkv: new F(C * 3 * d), att: new F(H * C * C), o: new F(C * d),
        xh2: new F(C * d), inv2: new F(C), m: new F(C * d), f: new F(C * 4 * d), gl: new F(C * 4 * d),
      });
    }
    this.work = w;
    return w;
  }

  // One sequence: reads x[0..T-1], is asked for y[0..T-1] (the token after
  // each). Returns the loss summed over the positions; with learn, adds the
  // gradients (times scale) to this.g.
  sequence(x, y, T, { learn = true, scale = 1 } = {}) {
    const { vocab: V, dim: d, heads: H } = this.cfg;
    const dh = d / H;
    const { p: P, g: G, lay } = this;
    const w = this.buffers();
    const { h } = w;
    const attScale = 1 / Math.sqrt(dh);

    // ---- forward
    for (let t = 0; t < T; t++) {
      const e = lay.wte + x[t] * d;
      const q = lay.wpe + t * d;
      for (let k = 0; k < d; k++) h[t * d + k] = P[e + k] + P[q + k];
    }
    for (let l = 0; l < lay.blocks.length; l++) {
      const b = lay.blocks[l];
      const c = w.blocks[l];
      norm(h, 0, T, d, P, b.ln1g, b.ln1b, c.xh1, c.inv1, c.a, 0);
      linear(c.a, 0, T, d, P, b.qkvW, b.qkvB, 3 * d, c.qkv, 0);
      // attention: every position looks back over itself and what came before
      const { qkv, att, o } = c;
      const C = this.cfg.ctx;
      for (let hd = 0; hd < H; hd++) {
        const off = hd * dh;
        const A = hd * C * C;
        for (let t = 0; t < T; t++) {
          const row = A + t * C;
          let max = -Infinity;
          for (let s = 0; s <= t; s++) {
            const sc = dot(qkv, t * 3 * d + off, qkv, s * 3 * d + d + off, dh) * attScale;
            att[row + s] = sc;
            if (sc > max) max = sc;
          }
          let sum = 0;
          for (let s = 0; s <= t; s++) {
            const e = Math.exp(att[row + s] - max);
            att[row + s] = e;
            sum += e;
          }
          const oo = t * d + off;
          for (let k = 0; k < dh; k++) o[oo + k] = 0;
          for (let s = 0; s <= t; s++) {
            const a = att[row + s] / sum;
            att[row + s] = a;
            axpy(o, oo, a, qkv, s * 3 * d + 2 * d + off, dh);
          }
        }
      }
      linear(o, 0, T, d, P, b.projW, b.projB, d, w.t1, 0);
      for (let i = 0; i < T * d; i++) h[i] += w.t1[i];
      norm(h, 0, T, d, P, b.ln2g, b.ln2b, c.xh2, c.inv2, c.m, 0);
      linear(c.m, 0, T, d, P, b.fcW, b.fcB, 4 * d, c.f, 0);
      for (let i = 0; i < T * 4 * d; i++) c.gl[i] = gelu(c.f[i]);
      linear(c.gl, 0, T, 4 * d, P, b.outW, b.outB, d, w.t1, 0);
      for (let i = 0; i < T * d; i++) h[i] += w.t1[i];
    }
    norm(h, 0, T, d, P, lay.lnfg, lay.lnfb, w.xhf, w.invf, w.hf, 0);

    // ---- the loss: how unlikely the model found the token that really came next
    // (the output layer is the token embedding again: one table for both)
    const { hf, logits, dh: dH } = w;
    let loss = 0;
    if (learn) dH.fill(0, 0, T * d);
    for (let t = 0; t < T; t++) {
      let max = -Infinity;
      for (let v = 0; v < V; v++) {
        const z = dot(hf, t * d, P, lay.wte + v * d, d);
        logits[v] = z;
        if (z > max) max = z;
      }
      let sum = 0;
      for (let v = 0; v < V; v++) {
        const e = Math.exp(logits[v] - max);
        logits[v] = e;
        sum += e;
      }
      loss -= Math.log(logits[y[t]] / sum + 1e-30);
      if (!learn) continue;
      for (let v = 0; v < V; v++) {
        const dl = (logits[v] / sum - (v === y[t] ? 1 : 0)) * scale;
        axpy(dH, t * d, dl, P, lay.wte + v * d, d);
        axpy(G, lay.wte + v * d, dl, hf, t * d, d);
      }
    }
    if (!learn) return loss;

    // ---- backward: the same steps in reverse
    normBack(dH, 0, T, d, P, G, lay.lnfg, lay.lnfb, w.xhf, w.invf, dH, 0, w.tmp);
    for (let l = lay.blocks.length - 1; l >= 0; l--) {
      const b = lay.blocks[l];
      const c = w.blocks[l];
      // h = h + out(gelu(fc(norm2(h))))
      linearBack(c.gl, 0, T, 4 * d, P, G, b.outW, b.outB, d, dH, 0, w.t4, 0);
      for (let i = 0; i < T * 4 * d; i++) w.t4[i] *= geluSlope(c.f[i]);
      linearBack(c.m, 0, T, d, P, G, b.fcW, b.fcB, 4 * d, w.t4, 0, w.t1, 0);
      normBack(w.t1, 0, T, d, P, G, b.ln2g, b.ln2b, c.xh2, c.inv2, w.t1, 0, w.tmp);
      for (let i = 0; i < T * d; i++) dH[i] += w.t1[i];
      // h = h + proj(attention(qkv(norm1(h))))
      linearBack(c.o, 0, T, d, P, G, b.projW, b.projB, d, dH, 0, w.t1, 0);
      const { qkv, att } = c;
      const { dq, da, t1: dO } = w;
      const C = this.cfg.ctx;
      dq.fill(0, 0, T * 3 * d);
      for (let hd = 0; hd < H; hd++) {
        const off = hd * dh;
        const A = hd * C * C;
        for (let t = 0; t < T; t++) {
          const row = A + t * C;
          let sum = 0;
          for (let s = 0; s <= t; s++) {
            da[s] = dot(dO, t * d + off, qkv, s * 3 * d + 2 * d + off, dh);
            sum += att[row + s] * da[s];
          }
          for (let s = 0; s <= t; s++) {
            const a = att[row + s];
            axpy(dq, s * 3 * d + 2 * d + off, a, dO, t * d + off, dh); // the values
            const ds = a * (da[s] - sum) * attScale;
            if (ds === 0) continue;
            axpy(dq, t * 3 * d + off, ds, qkv, s * 3 * d + d + off, dh); // the query
            axpy(dq, s * 3 * d + d + off, ds, qkv, t * 3 * d + off, dh); // the key
          }
        }
      }
      linearBack(c.a, 0, T, d, P, G, b.qkvW, b.qkvB, 3 * d, dq, 0, w.t1, 0);
      normBack(w.t1, 0, T, d, P, G, b.ln1g, b.ln1b, c.xh1, c.inv1, w.t1, 0, w.tmp);
      for (let i = 0; i < T * d; i++) dH[i] += w.t1[i];
    }
    for (let t = 0; t < T; t++) {
      axpy(G, lay.wte + x[t] * d, 1, dH, t * d, d);
      axpy(G, lay.wpe + t * d, 1, dH, t * d, d);
    }
    return loss;
  }

  // One step of learning from the gradients gathered in this.g (Adam, with the
  // gradient's length limited and the weight matrices pulled towards zero).
  step(lr, { beta1 = 0.9, beta2 = 0.99, decay = 0.01, clip = 1 } = {}) {
    const { p, g, lay } = this;
    this.m ||= new this.Float(lay.size);
    this.v ||= new this.Float(lay.size);
    const { m, v } = this;
    let norm2 = 0;
    for (let i = 0; i < g.length; i++) norm2 += g[i] * g[i];
    const len = Math.sqrt(norm2);
    const k = len > clip ? clip / len : 1;
    this.t += 1;
    const c1 = 1 - beta1 ** this.t;
    const c2 = 1 - beta2 ** this.t;
    for (let i = 0; i < g.length; i++) {
      const gi = g[i] * k;
      m[i] = beta1 * m[i] + (1 - beta1) * gi;
      v[i] = beta2 * v[i] + (1 - beta2) * gi * gi;
      p[i] -= (lr * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + 1e-8);
    }
    if (decay) for (const [at, n] of lay.decay) for (let i = at; i < at + n; i++) p[i] -= lr * decay * p[i];
    g.fill(0);
    return len;
  }

  // ---------- saving and loading ----------

  // The model as bytes: a short header, its numbers, and (to go on learning
  // where it stopped) Adam's memories.
  toBuffer({ learning = true } = {}) {
    const head = Buffer.from(JSON.stringify({ cfg: this.cfg, t: this.t, learning: learning && Boolean(this.m) }));
    const arrays = [this.p, ...(learning && this.m ? [this.m, this.v] : [])].map((a) => {
      const f = a instanceof Float32Array ? a : Float32Array.from(a);
      return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
    });
    const len = Buffer.alloc(4);
    len.writeUInt32LE(head.length);
    return Buffer.concat([Buffer.from(MAGIC), len, head, ...arrays]);
  }

  static fromBuffer(buf) {
    if (buf.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error('not a model of ours');
    const n = buf.readUInt32LE(MAGIC.length);
    const at = MAGIC.length + 4;
    const head = JSON.parse(buf.subarray(at, at + n).toString());
    const net = new Net(head.cfg, { seed: 1 });
    const size = net.lay.size;
    const need = size * 4 * (head.learning ? 3 : 1);
    const body = buf.subarray(at + n);
    if (body.length !== need) throw new Error('the model file is cut off');
    const read = (i) => {
      const out = new Float32Array(size);
      Buffer.from(out.buffer).set(body.subarray(i * size * 4, (i + 1) * size * 4));
      return out;
    };
    net.p = read(0);
    if (head.learning) {
      net.m = read(1);
      net.v = read(2);
    }
    net.t = head.t || 0;
    return net;
  }
}

const MAGIC = 'HQOWNAI1';

// Reads tokens one at a time and keeps what it worked out for the earlier
// ones, so each new token costs one pass (writing text, and scoring it).
export class Reader {
  constructor(net) {
    this.net = net;
    const { ctx: C, dim: d, layers: L, vocab: V } = net.cfg;
    const F = net.Float;
    this.keys = Array.from({ length: L }, () => new F(C * d));
    this.vals = Array.from({ length: L }, () => new F(C * d));
    this.x = new F(d);
    this.a = new F(d);
    this.qkv = new F(3 * d);
    this.o = new F(d);
    this.t1 = new F(d);
    this.f = new F(4 * d);
    this.xh = new F(d);
    this.inv = new F(1);
    this.att = new F(C);
    this.logits = new F(V);
    this.n = 0;
  }

  reset() {
    this.n = 0;
  }

  get full() {
    return this.n >= this.net.cfg.ctx;
  }

  // Feeds one token; returns the scores (logits) of every token for the next place.
  next(token) {
    const { net } = this;
    const { vocab: V, dim: d, heads: H } = net.cfg;
    const { p: P, lay } = net;
    const dh = d / H;
    const t = this.n;
    if (t >= net.cfg.ctx) throw new Error('the reader is full');
    const { x, a, qkv, o, t1, f, xh, inv, att } = this;
    for (let k = 0; k < d; k++) x[k] = P[lay.wte + token * d + k] + P[lay.wpe + t * d + k];
    for (let l = 0; l < lay.blocks.length; l++) {
      const b = lay.blocks[l];
      const K = this.keys[l];
      const Vv = this.vals[l];
      norm(x, 0, 1, d, P, b.ln1g, b.ln1b, xh, inv, a, 0);
      linear(a, 0, 1, d, P, b.qkvW, b.qkvB, 3 * d, qkv, 0);
      for (let k = 0; k < d; k++) {
        K[t * d + k] = qkv[d + k];
        Vv[t * d + k] = qkv[2 * d + k];
      }
      for (let hd = 0; hd < H; hd++) {
        const off = hd * dh;
        let max = -Infinity;
        for (let s = 0; s <= t; s++) {
          const sc = dot(qkv, off, K, s * d + off, dh) / Math.sqrt(dh);
          att[s] = sc;
          if (sc > max) max = sc;
        }
        let sum = 0;
        for (let s = 0; s <= t; s++) {
          att[s] = Math.exp(att[s] - max);
          sum += att[s];
        }
        for (let k = 0; k < dh; k++) o[off + k] = 0;
        for (let s = 0; s <= t; s++) axpy(o, off, att[s] / sum, Vv, s * d + off, dh);
      }
      linear(o, 0, 1, d, P, b.projW, b.projB, d, t1, 0);
      for (let k = 0; k < d; k++) x[k] += t1[k];
      norm(x, 0, 1, d, P, b.ln2g, b.ln2b, xh, inv, a, 0);
      linear(a, 0, 1, d, P, b.fcW, b.fcB, 4 * d, f, 0);
      for (let i = 0; i < 4 * d; i++) f[i] = gelu(f[i]);
      linear(f, 0, 1, 4 * d, P, b.outW, b.outB, d, t1, 0);
      for (let k = 0; k < d; k++) x[k] += t1[k];
    }
    norm(x, 0, 1, d, P, lay.lnfg, lay.lnfb, xh, inv, a, 0);
    for (let v = 0; v < V; v++) this.logits[v] = dot(a, 0, P, lay.wte + v * d, d);
    this.n += 1;
    return this.logits;
  }
}

// How surprising a text is to the model: the average loss per token (lower =
// more like what it has learned). Looks at up to `max` tokens.
export function surprise(net, tokens, { max = net.cfg.ctx } = {}) {
  const n = Math.min(tokens.length, max, net.cfg.ctx);
  if (n < 2) return null;
  const reader = new Reader(net);
  let loss = 0;
  for (let t = 0; t + 1 < n; t++) {
    const logits = reader.next(tokens[t]);
    let top = -Infinity;
    for (let v = 0; v < logits.length; v++) if (logits[v] > top) top = logits[v];
    let sum = 0;
    for (let v = 0; v < logits.length; v++) sum += Math.exp(logits[v] - top);
    loss -= logits[tokens[t + 1]] - top - Math.log(sum);
  }
  return loss / (n - 1);
}

// Writes on from a start: one token at a time, each drawn from the most
// likely ones (topK) with a little chance (temperature). Stops at `stop`.
export function write(net, start, count, { temperature = 0.8, topK = 40, random = Math.random, stop = -1, banned = [] } = {}) {
  const { ctx } = net.cfg;
  const reader = new Reader(net);
  const half = Math.max(1, Math.floor(ctx / 2));
  const out = [];
  let logits = null;
  for (const tok of start.slice(-half)) logits = reader.next(tok);
  const order = [];
  while (out.length < count) {
    if (reader.full) {
      // out of room: start again with the latest half in view
      reader.reset();
      for (const tok of [...start, ...out].slice(-half)) logits = reader.next(tok);
    }
    for (const b of banned) logits[b] = -Infinity;
    order.length = 0;
    for (let v = 0; v < logits.length; v++) order.push(v);
    order.sort((a, b) => logits[b] - logits[a]);
    const k = Math.min(topK, order.length);
    const top = logits[order[0]];
    let sum = 0;
    const probs = [];
    for (let i = 0; i < k; i++) {
      const e = Math.exp((logits[order[i]] - top) / Math.max(0.05, temperature));
      probs.push(e);
      sum += e;
    }
    let r = random() * sum;
    let pick = order[0];
    for (let i = 0; i < k; i++) {
      r -= probs[i];
      if (r <= 0) {
        pick = order[i];
        break;
      }
    }
    if (pick === stop) break;
    out.push(pick);
    logits = reader.next(pick);
  }
  return out;
}
