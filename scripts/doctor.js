// Checks the local AI from end to end and says what to fix:
//   npm run doctor            (or "Check the local AI" on Windows)
//   node scripts/doctor.js --fix   also applies the fixes it can (start, download, use a model)
//   --port 3001               when Agent HQ runs on another port
// Agent HQ must be running. The exit code is 0 when everything works, 1 when
// something needs fixing.
import { hq, option, say, sleep } from './hq.js';

const ICON = { ok: '✅', info: 'ℹ️ ', warn: '⚠️ ', bad: '❌' };

async function report() {
  console.log('\n🩺 Checking the local AI (this includes a short test answer)…\n');
  const d = await hq('/api/host/doctor');
  const hw = d.hardware;
  const gpu = hw.gpus.find((g) => !g.shared) || hw.gpus[0];
  console.log(`   This PC: ${hw.ramGB} GB memory (${hw.freeRamGB} GB free), ${hw.cores} cores${gpu ? `, ${gpu.name}${gpu.vramGB ? ` ${gpu.vramGB} GB` : ''}` : ', no graphics card found'}, ${hw.diskFreeGB ?? '?'} GB free for models`);
  console.log(`   Best model for it: ${hw.suggested}\n`);
  for (const c of d.checks) {
    console.log(`   ${ICON[c.level]} ${say(c.text, c.vars)}`);
    if (c.detail && c.level !== 'ok') console.log(`      ${String(c.detail).split('\n').pop().slice(0, 200)}`);
  }
  console.log(d.ok ? '\n   Everything works.\n' : '\n   Something needs fixing (see above).\n');
  return d;
}

let d = await report();
if (!d.ok && option('fix')) {
  for (const c of d.checks.filter((x) => x.level === 'bad' && x.fix)) {
    const [what, model] = c.fix.split(':');
    if (what === 'start') {
      console.log('   ↻ Starting the local AI again…');
      await hq('/api/host/restart', { method: 'POST', body: {} });
    } else if (what === 'install') {
      console.log('   ⬇️  Setting up the local AI (install, start, download the model)…');
      await hq('/api/host/setup', { method: 'POST', body: {} });
      for (let i = 0; i < 600; i++) {
        const s = (await hq('/api/state')).host;
        if (s.setup && ['done', 'failed'].includes(s.setup.step)) break;
        await sleep(2000);
      }
    } else if (what === 'pull' || what === 'use') {
      console.log(`   ⬇️  Getting ${model} for the team…`);
      await hq('/api/host/use', { method: 'POST', body: { model } });
      for (let i = 0; i < 1800; i++) {
        const s = (await hq('/api/state')).host;
        const p = s.pulls.find((x) => x.model === model);
        if (p?.total) process.stdout.write(`\r      ${Math.round((p.completed / p.total) * 100)}%   `);
        if (!p && (s.phase === 'ready' || s.pullError)) break;
        await sleep(1000);
      }
      console.log('');
    }
  }
  d = await report();
}
process.exit(d.ok ? 0 : 1);
