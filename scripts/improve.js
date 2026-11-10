// Makes the local AI better, now:
//   npm run improve           (or "Improve the local AI" on Windows)
//     1. the team's model takes the exam with two settings, and the better
//        one is kept for it (tuning)
//     2. the newest finished work that wasn't reviewed yet is reviewed
//     3. agents with enough new lessons rewrite their playbooks
//   then it prints where every agent stands.
// Options: --model qwen3:4b (the exam for another model), --no-tune (the
// exam only), --port 3001. Agent HQ must be running.
import { hq, option, say, sleep } from './hq.js';

async function waitIdle(label) {
  let shown = '';
  for (let i = 0; i < 3600; i++) {
    const g = await hq('/api/growth');
    if (!g.running) return g;
    const r = g.running;
    const line = r.kind === 'exam' ? `${label}: question ${r.step} of ${r.of}${r.question ? ` (${r.question})` : ''}` : `${label}…`;
    if (line !== shown) {
      process.stdout.write(`\r   ${line}          `);
      shown = line;
    }
    await sleep(800);
  }
  throw new Error('It took too long.');
}

const model = option('model', '');
const tune = !option('no-tune');
let g = await waitIdle('Waiting for the improvement in progress');
console.log(`\n🎓 The exam for ${model || g.model}${tune ? ', with tuning' : ''}`);
try {
  await hq('/api/growth/exam', { method: 'POST', body: { model: model || undefined, tune } });
} catch (err) {
  console.error(`   ${say(err.message)}`);
  process.exit(1);
}
g = await waitIdle('Exam');
const e = g.exams[0];
console.log(`\r   Score: ${e.score} of ${e.of}${e.tried?.length > 1 ? ` (temperatures tried: ${e.tried.map((x) => `${x.temperature} → ${x.score}`).join(', ')}; kept ${e.temperature})` : ''}          `);
for (const r of e.results) console.log(`   ${r.ok ? '✅' : '❌'} ${r.id.padEnd(13)} ${r.ok ? '' : (r.error || r.answer).replace(/\s+/g, ' ').slice(0, 80)}`);
const before = g.exams.find((x, i) => i > 0 && x.model === e.model);
if (before) console.log(`   Last time: ${before.score} of ${before.of} (${new Date(before.at).toLocaleDateString()})`);

// reviews of finished work (up to 5 now; the rest happen by themselves when the team is idle)
for (let i = 0; i < 5; i++) {
  try {
    await hq('/api/growth/review', { method: 'POST', body: {} });
  } catch {
    break;
  }
  g = await waitIdle('Reviewing finished work');
}
// playbooks for agents with enough new lessons
for (const a of g.agents.filter((x) => x.lessonsSince >= 3)) {
  await hq(`/api/growth/playbook/${a.id}`, { method: 'POST', body: {} });
  g = await waitIdle(`Writing ${a.id}'s playbook`);
}
console.log('\n\n📈 Where every agent stands (their own reviews, 1-10):');
for (const a of g.agents) {
  const trend = a.trend > 0 ? `▲ +${a.trend}` : a.trend < 0 ? `▼ ${a.trend}` : '';
  console.log(`   ${a.id.padEnd(7)} ${a.reviews ? `${String(a.score).padStart(4)} from ${a.reviews} review${a.reviews === 1 ? '' : 's'} ${trend}` : '   – no reviews yet'}${a.playbook.length ? ` · playbook: ${a.playbook.length} rules` : ''}`);
}
console.log('');
