// Our own AI's instincts: small decisions it learns from the team's own
// history, and the rule by which it earns them.
//
// An instinct answers one yes/no question about a task ("is this a quick
// one?", "is this answer fine as it is?"). It looks at the words of the task
// and a few facts about it, and learns from every task the team finishes:
// what it guessed before the task is compared with how the task turned out.
// Because every guess is made before the outcome is known, the share it gets
// right is an honest number.
//
// The rule (Job below): an instinct only watches at first. Agent HQ acts on
// it once it has been right often enough, and takes the job back when it
// starts getting it wrong.

const DIM = 1 << 15;

const hashOf = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % DIM;
};

export const wordsOf = (text, max = 300) => (String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).slice(0, max);

// Which of the edges a number falls under: bucket(7, [5, 10, 20]) = 1.
export const bucket = (n, edges) => {
  let i = 0;
  while (i < edges.length && n >= edges[i]) i++;
  return i;
};

// What an instinct sees of a text and a list of facts ("agent:nova", "len:2"):
// the places in its weights, each once.
export function features(text, facts = [], { pairs = true } = {}) {
  const seen = new Set();
  const w = wordsOf(text);
  for (let i = 0; i < w.length; i++) {
    seen.add(hashOf(`w:${w[i]}`));
    if (pairs && i + 1 < w.length && i < 120) seen.add(hashOf(`b:${w[i]}_${w[i + 1]}`));
  }
  for (const f of facts) if (f) seen.add(hashOf(`f:${f}`));
  return Int32Array.from(seen);
}

// A yes/no learner (logistic regression; every weight learns at its own pace).
export class Logit {
  constructor({ rate = 0.25, pull = 1e-4 } = {}) {
    this.w = new Float32Array(DIM);
    this.g2 = new Float32Array(DIM);
    this.b = 0;
    this.bg2 = 0;
    this.rate = rate;
    this.pull = pull;
    this.n = 0;
  }

  prob(x) {
    let z = this.b;
    for (let i = 0; i < x.length; i++) z += this.w[x[i]];
    return 1 / (1 + Math.exp(-z));
  }

  learn(x, y) {
    const g = this.prob(x) - y;
    for (let i = 0; i < x.length; i++) {
      const k = x[i];
      const gk = g + this.pull * this.w[k];
      this.g2[k] += gk * gk;
      this.w[k] -= (this.rate * gk) / Math.sqrt(this.g2[k] + 1e-8);
    }
    this.bg2 += g * g;
    this.b -= (this.rate * g) / Math.sqrt(this.bg2 + 1e-8);
  }

  // Learns from scratch from examples [{ x, y }] (the same result every time).
  fit(examples, rounds = 6) {
    this.w.fill(0);
    this.g2.fill(0);
    this.b = 0;
    this.bg2 = 0;
    this.n = examples.length;
    for (let r = 0; r < rounds; r++) {
      // a different order each round, the same for the same examples
      for (let i = 0; i < examples.length; i++) {
        const e = examples[(i * 7919 + r * 104729) % examples.length];
        this.learn(e.x, e.y);
      }
    }
    return this;
  }
}

// One of several answers (who is next?): a yes/no learner for each.
export class OneOf {
  constructor(labels) {
    this.labels = labels;
    this.models = Object.fromEntries(labels.map((l) => [l, new Logit()]));
    this.n = 0;
  }

  fit(examples, rounds = 6) {
    this.n = examples.length;
    for (const l of this.labels) this.models[l].fit(examples.map((e) => ({ x: e.x, y: e.y === l ? 1 : 0 })), rounds);
    return this;
  }

  // The most likely answer and how sure: { label, p }.
  best(x) {
    let label = '';
    let p = 0;
    let sum = 0;
    for (const l of this.labels) {
      const q = this.models[l].prob(x);
      sum += q;
      if (q > p) [label, p] = [l, q];
    }
    return { label, p: sum > 0 ? p / Math.max(1, sum) : 0 };
  }
}

// How a job is earned and lost.
//   learning  too few examples to say anything
//   watching  it guesses, Agent HQ doesn't act on it; every sure guess is scored
//   doing     right often enough: Agent HQ acts on its sure guesses
//   back      it got worse (or the results did): watching again, to earn it anew
export class Job {
  constructor(id, saved = {}, rules = {}) {
    this.id = id;
    this.rules = { examples: 20, need: 30, takeAt: 0.9, dropAt: 0.8, window: 50, ...rules };
    this.s = { phase: 'learning', hist: [], scored: 0, right: 0, acted: 0, savedMs: 0, tookAt: 0, backAt: 0, backWhy: '', backUntil: 0, ...saved };
    if (!Array.isArray(this.s.hist)) this.s.hist = [];
  }

  get doing() {
    return this.s.phase === 'doing';
  }

  // the share of its latest sure guesses that were right (null: none scored yet)
  get right() {
    const h = this.s.hist.slice(-this.rules.window);
    return h.length ? h.reduce((a, b) => a + b, 0) / h.length : null;
  }

  // so many examples to learn from now
  seen(examples) {
    if (this.s.phase === 'learning' && examples >= this.rules.examples) this.s.phase = 'watching';
  }

  // A sure guess whose outcome is known now. Returns 'took' or 'back' when the job changed hands.
  score(correct) {
    const s = this.s;
    s.hist.push(correct ? 1 : 0);
    if (s.hist.length > 200) s.hist.splice(0, s.hist.length - 200);
    s.scored += 1;
    s.right += correct ? 1 : 0;
    const { need, takeAt, dropAt, window } = this.rules;
    const h = s.hist.slice(-window);
    const share = h.reduce((a, b) => a + b, 0) / h.length;
    if ((s.phase === 'watching' || s.phase === 'back') && h.length >= need && share >= takeAt && Date.now() >= (s.backUntil || 0)) {
      s.phase = 'doing';
      s.tookAt = Date.now();
      return 'took';
    }
    if (s.phase === 'doing') {
      const late = s.hist.slice(-20);
      if (late.length >= 20 && late.reduce((a, b) => a + b, 0) / late.length < dropAt) return this.handBack('wrong');
    }
    return '';
  }

  // Agent HQ takes the job back: it has to be earned again from the start.
  handBack(why, { forMs = 0 } = {}) {
    Object.assign(this.s, { phase: 'back', backAt: Date.now(), backWhy: why, backUntil: forMs ? Date.now() + forMs : 0, hist: [] });
    return 'back';
  }

  did(savedMs = 0) {
    this.s.acted += 1;
    this.s.savedMs += Math.max(0, Math.round(savedMs));
  }

  view() {
    const { phase, scored, acted, savedMs, tookAt, backAt, backWhy, hist } = this.s;
    const share = this.right;
    return { id: this.id, phase, right: share === null ? null : Math.round(share * 100), scored, sure: Math.min(hist.length, this.rules.window), need: this.rules.need, takeAt: Math.round(this.rules.takeAt * 100), acted, savedMs, tookAt, backAt, backWhy, minExamples: this.rules.examples };
  }
}
