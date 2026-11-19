// Checks of "Best AI for this PC" (server/advisor.js): what fits this PC, and
// how the AI's answer is checked against the list. Run by `npm run check`.
import { adviceRequest, candidatesOf, cleanAdvice, fitOf } from '../server/advisor.js';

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

console.log(failures ? `${failures} checks of the advice failed` : 'OK: best AI for this PC (fit, candidates, the answer checked)');
process.exit(failures ? 1 : 0);
