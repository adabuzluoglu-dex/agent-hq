// Simpler versions of every part, for people farther away (meshoptimizer):
// only new triangle lists, over the same vertices.  node lod.mjs <stage>
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { MeshoptSimplifier: S } = createRequire(import.meta.url)('meshoptimizer');
await S.ready;
S.useExperimentalFeatures = true;
const dir = process.argv[2] + '/lod/';
const jobs = JSON.parse(fs.readFileSync(dir + 'jobs.json', 'utf8'));
const f32 = (f) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const u32 = (f) => { const b = fs.readFileSync(f); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
for (const j of jobs) {
  const pos = f32(dir + j.file + '.pos'), attr = f32(dir + j.file + '.attr'), idx = u32(dir + j.file + '.tri');
  const out = [];
  let from = idx;
  for (const [target, error] of j.lods) {
    const want = Math.min(from.length, Math.round(target) * 3);
    let r = from;
    if (want < from.length) {
      const [a] = S.simplifyWithAttributes(from, pos, 3, attr, 5, [.35, .35, .35, .6, .6], null, want, error, []);
      r = a;
      // (seams can stop it early: then without minding them)
      if (r.length > want * 1.7) { const [b] = S.simplifySloppy ? S.simplifySloppy(from, pos, 3, null, want, error * 2) : [a]; if (b && b.length > want * .3 && j.sloppy) r = b; }
    }
    out.push(r.length / 3);
    fs.writeFileSync(dir + j.file + '.l' + out.length, Buffer.from(new Uint32Array(r).buffer));
    from = r.length ? r : from;
  }
  console.log(j.file, idx.length / 3, '->', out.join(' '));
}
