// Makes the local AI better, now:
//   npm run improve           (or "Improve the local AI" on Windows)
//     1. the team's model is tuned for speed on this PC: measured with
//        different ways of loading it, and kept the fastest way
//     2. it takes the exam with its own settings, a careful and a creative
//        one (and once with thinking), and the best is kept for it (tuning)
//     3. the newest finished work that wasn't reviewed yet is reviewed
//        (by Brain 1, Claude or Gemini, when it's connected)
//     4. agents with enough new lessons rewrite their playbooks
//     5. with Brain 1 connected: a check-up of the local model, whose
//        coach notes the model reads with every task from then on
//   then it prints where our own AI and every agent stand.
// Options: --model qwen3:4b (the exam for another model), --no-tune (the
// exam only), --no-speed (no speed tuning), --port 3001. Agent HQ must be running.
import { hq, option, say, sleep } from './hq.js';

async function waitIdle(label) {
  let shown = '';
  for (let i = 0; i < 3600; i++) {
    const g = await hq('/api/growth');
    if (!g.running && !g.coach?.running) return g;
    const r = g.running || g.coach.running;
    const line = r.kind === 'exam' ? `${label}: question ${r.step} of ${r.of}${r.question ? ` (${r.question})` : ''}`
      : r.kind === 'speed' ? `${label}: ${r.step === 'context' ? `reading ${r.ctx} tokens at once (try ${r.n} of ${r.of})` : r.step === 'threads' ? `${r.threads} processor threads` : r.step === 'server' ? 'starting Ollama again with a setting that needs less memory' : 'loading the model'}${r.tps ? `, ${r.tps} tokens/s` : ''}`
        : r.kind === 'checkup' ? `${label}: Brain 1 is giving the local model a check-up` : `${label}…`;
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
// the speed of the team's model on this PC
if (!option('no-speed') && !model && g.speed?.can) {
  console.log(`\n⚡ The speed of ${g.model} on this PC`);
  try {
    await hq('/api/growth/speed', { method: 'POST', body: {} });
    g = await waitIdle('Measuring');
    const p = g.speed.profile;
    if (p?.tps) {
      const where = p.gpuPct === null ? '' : p.gpuPct >= 99 ? ', all of it on the graphics card' : p.gpuPct > 0 ? `, ${p.gpuPct}% of it on the graphics card` : ', on the processor';
      console.log(`\r   ${p.tps} tokens a second, reading ${p.ctx.toLocaleString('en-US')} tokens at once${where}${p.threads ? `, ${p.threads} threads` : ''}          `);
      if (p.before?.ok && p.tps > p.before.tps * 1.05) console.log(`   ▲ ${Math.round((p.tps / p.before.tps - 1) * 100)}% faster than with the settings alone (${p.before.tps} tokens a second${p.before.gpuPct !== null && p.before.gpuPct < 99 ? `, ${p.before.gpuPct}% on the graphics card` : ''})`);
      else if (p.before && !p.before.ok) console.log("   ▲ With the settings alone it didn't fit in memory; now it runs.");
      else console.log('   The settings were already the fastest way to run it.');
    } else console.log('\r   The speed could not be measured this time.          ');
  } catch (err) {
    console.log(`   ${say(err.message)}`);
  }
}
console.log(`\n🎓 The exam for ${model || g.model}${tune ? ', with tuning' : ''}`);
try {
  await hq('/api/growth/exam', { method: 'POST', body: { model: model || undefined, tune } });
} catch (err) {
  console.error(`   ${say(err.message)}`);
  process.exit(1);
}
g = await waitIdle('Exam');
const e = g.exams[0];
const temp = (x) => (x === null || x === undefined ? 'its own' : x);
console.log(`\r   Score: ${e.score} of ${e.of}${e.tried?.length > 1 ? ` (temperatures tried: ${e.tried.map((x) => `${temp(x.temperature)} → ${x.score}`).join(', ')}; kept ${temp(e.temperature)})` : ''}          `);
if (e.thinking) console.log(`   With thinking first: ${e.thinking.score} of ${e.thinking.of}, ${e.thinking.plainMs ? (e.thinking.ms / e.thinking.plainMs).toFixed(1) : '?'}× the time (${e.thinking.helps === 'yes' ? 'it helps: this model thinks at every step' : e.thinking.helps === 'worse' ? "it's worse: this model answers straight away" : 'no better: this model thinks to plan a task, then works'})`);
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
// Brain 1's check-up of the local model
const coach = g.coach;
if (coach?.on && coach.jobs?.checkup) {
  const service = coach.provider === 'claude' ? 'Claude' : 'Gemini';
  console.log(`\n\n🩺 Brain 1 (${service}, ${coach.model}) gives ${g.model} a check-up`);
  const before = coach.checkups?.[0]?.at || 0;
  try {
    await hq('/api/coach/checkup', { method: 'POST', body: {} });
    g = await waitIdle('Check-up');
    const c = g.coach.checkups?.[0];
    if (c && c.at > before) {
      console.log(`\r   ${c.summary}          `);
      for (const w of c.weaknesses) console.log(`   ⚠️  ${w}`);
      if (c.notes.length) console.log('   Coach notes the model reads with every task from now on:');
      for (const n of c.notes) console.log(`   📝 ${n}`);
      for (const a of c.advice) console.log(`   💡 ${a}`);
    } else console.log(`\r   The check-up didn't finish: ${say(g.coach.last?.error || 'coach.failed')}          `);
  } catch (err) {
    console.log(`   ${say(err.message)}`);
  }
} else if (coach && !coach.provider) {
  console.log('\n\n🧠 Tip: connect Brain 1 (Claude or Gemini) on the Training page to check every answer and coach the local model.');
}
// our own AI: where it stands
const own = g.own;
if (own?.on) {
  const m = own.mind;
  console.log('\n\n🌱 Our own AI (a small model of our own, trained only on this PC)');
  if (m) console.log(`   ${m.stageName}, ${m.params.toLocaleString('en-US')} numbers; has read ${m.tokens.toLocaleString('en-US')} tokens; loss ${m.firstVal ?? '?'} when it was born, ${m.val ?? '?'} now (lower is better)`);
  else console.log('   Not born yet: it is born the first time the team is idle.');
  for (const j of own.jobs) {
    const what = !j.on ? 'switched off' : j.phase === 'doing' ? `doing it${j.right !== null && j.right !== undefined ? ` (right ${j.right}% of its last ${j.sure} sure guesses)` : ''}${j.savedMs ? `, saved ${Math.round(j.savedMs / 1000)} s` : ''}` : j.phase === 'watching' ? `watching${j.sure ? ` (right ${j.right}% of ${j.sure}; needs ${j.takeAt}% of ${j.need})` : ''}` : j.phase === 'back' ? 'taken back, earning it again' : 'learning';
    console.log(`   ${say(`own.job.${j.id}`).padEnd(26)} ${what}`);
  }
}
console.log('\n\n📈 Where every agent stands (their own reviews, 1-10):');
for (const a of g.agents) {
  const trend = a.trend > 0 ? `▲ +${a.trend}` : a.trend < 0 ? `▼ ${a.trend}` : '';
  console.log(`   ${a.id.padEnd(7)} ${a.reviews ? `${String(a.score).padStart(4)} from ${a.reviews} review${a.reviews === 1 ? '' : 's'} ${trend}` : '   – no reviews yet'}${a.playbook.length ? ` · playbook: ${a.playbook.length} rules` : ''}`);
}
console.log('');
