// Checks of "Best AI for this PC" (server/advisor.js): what fits this PC, and
// how the AI's answer is checked against the list. Run by `npm run check`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adviceRequest, candidatesOf, cleanAdvice, fitOf } from '../server/advisor.js';
import { noteGpus, suggestedModel } from '../server/local.js';
import { linuxCards } from '../server/system.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

const pc16 = { ramGB: 15.7, vramGB: 0 };
const pc8gpu = { ramGB: 7.8, vramGB: 12 };
ok(fitOf(5.2, 16, pc16) === 'yes' && fitOf(18, 32, pc16) === 'no' && fitOf(8, 16, pc16) === 'yes', 'fit by memory (16 GB PC)');
ok(fitOf(8, 16, pc8gpu) === 'yes', 'a graphics card with room is enough');
ok(fitOf(5.2, 16, { ramGB: 10, vramGB: 0 }) === 'tight' && fitOf(5.2, 16, { ramGB: 7.8, vramGB: 0 }) === 'no', 'tight when it only just fits');

const installed = [
  { id: 'qwen3:8b', size: 5.2e9, tools: true, team: true, users: ['nova'] },
  { id: 'my-model:latest', size: 3e9, tools: false },
  { id: 'nomic-embed-text', size: 3e8, embedding: true },
];
const list = candidatesOf({ installed, hw: pc16 });
ok(list.has('qwen3:8b') && list.get('qwen3:8b').installed && list.get('qwen3:8b').team, 'a recommended model that is downloaded');
ok(list.has('my-model') && list.get('my-model').tools === false && !list.has('nomic-embed-text'), 'other downloaded models count, embedding models do not');
ok(list.get('qwen3.8:27b').fit === 'no' && !list.get('qwen3.8:27b').installed, 'a big one is marked as not fitting');

const good = cleanAdvice({ summary: 'Use qwen3:8b.', best: { model: 'QWEN3:8B:latest', why: 'Fast here.' }, alternatives: [{ model: 'qwen3.8:27b', when: 'more memory' }, { model: 'made-up:70b', when: 'x' }, { model: 'qwen3:8b', when: 'dup' }], tips: ['Run the speed tuning.', ''] }, list);
ok(good.best.model === 'qwen3:8b' && good.best.team, 'the pick is matched to the list whatever its case or :latest');
ok(good.alternatives.length === 1 && good.alternatives[0].fit === 'no', 'made-up models and repeats are left out; a too big one is marked');
ok(good.tips.length === 1, 'empty tips are left out');
const made = cleanAdvice({ summary: 'Use this.', best: { model: 'llama-made-up', why: 'x' }, alternatives: [], tips: [] }, list);
ok(!made.best && made.unknown === 'llama-made-up', 'a pick that is not in the list is not used, and said');
const text = cleanAdvice(null, list, '<think>hmm</think>I would use qwen3:4b here, then qwen3:8b.');
ok(text.best?.model === 'qwen3:4b' && /qwen3:4b/.test(text.summary) && !/hmm/.test(text.summary), 'an answer that is not JSON: the first model it names, its thinking left out');
ok(cleanAdvice(null, list, '') === null, 'nothing usable: null');
const req = adviceRequest({ facts: '# This PC', lang: 'Turkish' });
ok(/Write in Turkish/.test(req.system) && req.schema.required.includes('best'), 'the question asks for the user\'s language and a JSON answer');

// ---------- the model the setup picks: by memory and graphics card ----------
{
  ok(suggestedModel(16, null) === 'qwen3:8b' && suggestedModel(8, null) === 'qwen3:4b' && suggestedModel(32, null) === 'qwen3.8:27b', 'cards not known yet: by memory, as before');
  ok(suggestedModel(16, noteGpus([])) === 'qwen3:4b' && suggestedModel(32, noteGpus([])) === 'qwen3:4b', 'no graphics card: the small model');
  ok(suggestedModel(64, noteGpus([])) === 'qwen3:30b' && suggestedModel(256, noteGpus([])) === 'gpt-oss:120b', 'no graphics card but lots of memory (a server): a mixture of experts, fast on a processor');
  ok(suggestedModel(32, noteGpus([{ name: 'Intel UHD', vramGB: 0.5 }])) === 'qwen3:4b', 'a card with hardly any memory of its own counts as none');
  ok(suggestedModel(16, noteGpus([{ name: 'RTX 4060', vramGB: 8 }])) === 'qwen3:8b' && suggestedModel(64, noteGpus([{ name: 'RTX 4060', vramGB: 8 }])) === 'qwen3:8b', 'a card: the strongest model only where it fits in the card');
  ok(suggestedModel(32, noteGpus([{ name: 'RTX 4090', vramGB: 24 }])) === 'qwen3.8:27b' && suggestedModel(8, noteGpus([{ name: 'RTX 4090', vramGB: 24 }])) === 'qwen3:4b', 'a big card: the strongest, with the memory for it');
  ok(suggestedModel(32, noteGpus([{ name: 'Apple GPU', vramGB: 32, shared: true }])) === 'qwen3.8:27b', 'Apple chips share the memory: by memory');
  noteGpus(null);
  // AMD cards on Linux, from /sys
  const sys = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drm-'));
  const card = (n, files) => {
    fs.mkdirSync(path.join(sys, n, 'device'), { recursive: true });
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(sys, n, 'device', f), v);
  };
  card('card0', { mem_info_vram_total: String(16 * 1024 ** 3), mem_info_vram_used: String(1024 ** 3), product_name: 'Radeon RX 7800 XT\n' });
  card('card1', { mem_info_vram_total: String(512 * 1024 ** 2) }); // (a little carved out of the main memory)
  card('card2', {}); // (no memory of its own)
  fs.mkdirSync(path.join(sys, 'card0-DP-1'));
  const found = linuxCards(sys);
  ok(found.length === 1 && found[0].name === 'Radeon RX 7800 XT' && found[0].vramGB === 16 && found[0].usedGB === 1, `Linux: a card with memory of its own is found (${JSON.stringify(found)})`);
  ok(linuxCards(path.join(sys, 'nowhere')).length === 0, 'Linux: no cards, no list');
  fs.rmSync(sys, { recursive: true, force: true });
}

console.log(failures ? `${failures} checks of the advice failed` : 'OK: best AI for this PC (fit, candidates, the answer checked, the model by memory and graphics card)');
process.exit(failures ? 1 : 0);
