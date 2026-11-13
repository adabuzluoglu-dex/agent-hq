// Checks of our own AI's engine (server/own): the part that must never be
// subtly wrong. Run by `npm run check`.
//   - the tokenizer gives back the text it was given
//   - the network's hand-written gradients match slopes measured by nudging
//     its numbers (the proof that it learns what it is asked to)
//   - reading token by token agrees with reading a whole sequence
//   - it learns a pattern and continues it; a saved model loads the same
import { Net, layout, rng, surprise, write } from '../server/own/net.js';
import { MARKS, Tokenizer, trainBpe } from '../server/own/bpe.js';
import { Job, Logit, features } from '../server/own/instinct.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// the tokenizer
const texts = ['The team works on the tasks. The team learns. Görevler bu bilgisayarda yapılır, ekip öğrenir. '.repeat(20)];
const tok = new Tokenizer(trainBpe(texts, 300));
for (const s of ['The team learns.', 'Görev: şık bir çözüm 🙂 için "üç" adım!', '  spaces\n\nand\ttabs  ', '']) ok(tok.decode(tok.encode(s)) === s, `tokenizer round trip: ${JSON.stringify(s)}`);
ok(tok.encode('The team').length < 'The team'.length && tok.encode('x').every((t) => t > MARKS.end), 'frequent words become few tokens, marks never come out of text');

// the gradients (in 64-bit, where measured slopes are exact enough)
const cfg = { vocab: 19, ctx: 8, dim: 12, layers: 2, heads: 3 };
const net = new Net(cfg, { seed: 7, Float: Float64Array });
const r = rng(99);
for (let i = 0; i < net.p.length; i++) net.p[i] += r.normal() * 0.05;
const T = 8;
const x = Array.from({ length: T }, () => Math.floor(r() * cfg.vocab));
const y = Array.from({ length: T }, () => Math.floor(r() * cfg.vocab));
x[3] = x[1];
net.sequence(x, y, T);
const grad = Float64Array.from(net.g);
let worst = 0;
for (let i = 0; i < net.p.length; i += 7) {
  const keep = net.p[i];
  net.p[i] = keep + 1e-5;
  const up = net.sequence(x, y, T, { learn: false });
  net.p[i] = keep - 1e-5;
  const down = net.sequence(x, y, T, { learn: false });
  net.p[i] = keep;
  const slope = (up - down) / 2e-5;
  if (Math.abs(slope) + Math.abs(grad[i]) > 1e-9) worst = Math.max(worst, Math.abs(slope - grad[i]) / (Math.abs(slope) + Math.abs(grad[i])));
}
ok(worst < 1e-5, `gradients match measured slopes (worst relative difference ${worst.toExponential(2)})`);
ok(layout(cfg).size === net.p.length, 'the layout covers every number of the model');
const seq = [...x, y[T - 1]].slice(0, cfg.ctx);
const whole = net.sequence(seq.slice(0, -1), seq.slice(1), seq.length - 1, { learn: false }) / (seq.length - 1);
ok(Math.abs(surprise(net, seq) - whole) < 1e-9, 'reading token by token = reading the whole sequence');

// learning, writing, saving
const toy = new Net({ vocab: 12, ctx: 16, dim: 16, layers: 1, heads: 2 }, { seed: 3 });
const pattern = Array.from({ length: 17 }, (_, i) => ((i * 5) % 11) + 1);
let loss = 0;
for (let step = 0; step < 150; step++) {
  loss = toy.sequence(pattern.slice(0, 16), pattern.slice(1, 17), 16, { scale: 1 / 16 }) / 16;
  toy.step(3e-3);
}
ok(loss < 0.2, `it learns a pattern (loss ${loss.toFixed(3)})`);
ok(write(toy, pattern.slice(0, 6), 8, { temperature: 0.05, random: rng(1) }).join() === pattern.slice(6, 14).join(), 'and continues it');
const back = Net.fromBuffer(toy.toBuffer());
ok(back.t === toy.t && back.p.every((v, i) => v === toy.p[i]) && back.m.every((v, i) => v === toy.m[i]), 'a saved model loads as it was');

// an instinct learns a simple rule, and a job is earned and lost by the numbers
const examples = Array.from({ length: 60 }, (_, i) => ({ x: features(i % 2 ? `write a short note ${i}` : `research the market and build a table ${i}`, [`agent:${i % 3}`]), y: i % 2 }));
const model = new Logit().fit(examples);
ok(model.prob(features('write a short note about tea', [])) > 0.8 && model.prob(features('research the market for tea and build a table', [])) < 0.2, 'an instinct learns from examples');
const job = new Job('test', {}, { examples: 5, need: 10, takeAt: 0.9, dropAt: 0.8 });
job.seen(5);
let took = '';
for (let i = 0; i < 10; i++) took = job.score(true) || took;
ok(took === 'took' && job.doing, 'a job is earned by being right');
let lost = '';
for (let i = 0; i < 20; i++) lost = job.score(i % 2 === 0) || lost;
ok(lost === 'back' && !job.doing, 'and taken back when it gets things wrong');

console.log(failures ? `${failures} checks of our own AI failed` : 'OK: our own AI (tokenizer, gradients, learning, saving, instincts)');
process.exit(failures ? 1 : 0);
