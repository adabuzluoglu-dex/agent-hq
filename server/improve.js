// The local AI gets better over time, by itself. Four loops, all on the AI
// on this PC (free), and only while there's no real work waiting:
//
//   review    After a task is finished, its agent reads its own result
//             again and scores it (1-10) against the task: what was good,
//             what would have been better, and one lesson. The lesson goes
//             into its memory; the scores show its quality over time.
//   playbook  Once an agent has gathered enough new lessons, it rewrites
//             them with its best-rated work into a short playbook: a few
//             rules it follows in every task (in its instructions).
//   exam      A fixed set of short questions with answers that are checked
//             automatically (a calculation with a tool, exact JSON, a word
//             limit, a reasoning trap, pulling facts out of text, the user's
//             language, a numbered plan). The same exam every time, so the
//             score shows whether a model, a setting or an update made the
//             team better or worse.
//   tune      The exam is run with two settings (a careful and a creative
//             temperature) and the better one is kept for that model.
//
// Results are kept in store.growth:
//   { reviews: [{ at, taskId, agentId, model, score, good, better, lesson, title }],
//     exams: [{ at, model, options, score, of, results: [{ id, ok, ms, answer }] }],
//     tuning: { model: { temperature, score, at, tried: [{ temperature, score }] } },
//     playbookAt: { agentId: at }, lessonsSince: { agentId: n } }

export const REVIEW_MAX = 300; // reviews kept
const EXAMS_MAX = 60;
export const PLAYBOOK_AFTER = 5; // new lessons before an agent rewrites its playbook
export const PLAYBOOK_MS = 20 * 3600_000; // at most about once a day per agent
export const EXAM_EVERY_MS = 7 * 86400_000; // the exam by itself: weekly
// what the tuning tries: the model's own settings (null), a careful and a creative temperature
export const TEMPERATURES = [null, 0.3, 0.8];

export function growthOf(store) {
  const g = (store.growth ||= {});
  g.reviews ||= [];
  g.exams ||= [];
  g.tuning ||= {};
  g.playbookAt ||= {};
  g.lessonsSince ||= {};
  return g;
}

// ---------- reviewing finished work ----------

// Finished work that is worth a review: a result of the agent's own (not a
// practice task, not a study, not a part of someone else's task), not
// reviewed yet, finished in the last two days.
export function reviewable(task, reviewed) {
  if (!task.result || task.training || task.study || task.parentId || task.research?.role === 'part') return false;
  if (!(task.status === 'done' || task.lastDoneAt)) return false;
  const at = task.lastDoneAt || task.finishedAt || 0;
  if (Date.now() - at > 2 * 86400_000) return false;
  return !reviewed.has(`${task.id}:${task.runs}`);
}

export function reviewPrompt(task, lang) {
  return [
    'You are reviewing a finished piece of work that you did earlier. Be an honest, strict reviewer.',
    '',
    '## The task',
    String(task.prompt).slice(0, 3000),
    task.feedback ? `\n## What the user said about it\n${String(task.feedback).slice(0, 600)}` : '',
    task.rating ? `\nThe user gave it a thumbs ${task.rating > 0 ? 'up' : 'down'}.` : '',
    '',
    '## Your answer',
    String(task.result).slice(0, 9000),
    '',
    '## How to review',
    '- score: 1-10. 10 = complete, correct, specific and ready to use; 5 = useful but with gaps; 1 = misses the task.',
    '- good: what was good, in one sentence.',
    '- better: the most important thing that would have made it better, in one sentence.',
    '- lesson: one short rule for your future work that would have made the biggest difference (an instruction to yourself, not about this task only).',
    `Write good, better and lesson in ${lang}.`,
    'Answer with only this JSON object, nothing else: {"score": <number>, "good": "...", "better": "...", "lesson": "..."}',
  ].filter((l) => l !== '').join('\n');
}

// The review out of the model's answer, or null when it isn't one.
export function parseReview(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let data;
  try {
    data = JSON.parse(m[0]);
  } catch {
    // small models: single quotes, trailing commas
    try {
      data = JSON.parse(m[0].replace(/'/g, '"').replace(/,\s*}/g, '}'));
    } catch {
      return null;
    }
  }
  const score = Math.round(Number(data.score));
  if (!(score >= 1 && score <= 10)) return null;
  const line = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return { score, good: line(data.good), better: line(data.better), lesson: line(data.lesson) };
}

// ---------- the playbook ----------

export function playbookPrompt({ name, lessons, best, lang }) {
  return [
    `Rewrite your playbook, ${name}: the few rules that make your work good, from your own lessons and your best-rated work.`,
    '',
    '## Your lessons (newest first)',
    lessons.map((l) => `- ${l}`).join('\n') || '- (none yet)',
    best.length ? `\n## Your best work, by your own reviews and the user's feedback\n${best.map((b) => `- "${b.title}" (score ${b.score}${b.liked ? ', the user liked it' : ''}): ${b.good}`).join('\n')}` : '',
    '',
    `Write 5 to 8 short rules as a Markdown list under the heading "## Playbook", in ${lang}. Merge rules that say the same thing, drop the ones that didn't help, and keep the ones that made the best work good. Each rule is one line, an instruction to yourself.`,
  ].filter((l) => l !== '').join('\n');
}

export function parsePlaybook(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const lines = s.split('\n').map((l) => l.trim()).filter((l) => /^([-*•]|\d+[.)])\s+/.test(l)).map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim());
  return lines.filter((l) => l.length > 3).slice(0, 8).map((l) => l.slice(0, 240));
}

// ---------- the exam ----------

// Each question: id, what it tests (skill), the prompt, whether it gets the
// calculator, and the check of its answer.
const digits = (s) => String(s).replace(/[^\d]/g, '');
export const EXAM = [
  {
    id: 'tool-calc',
    skill: 'tools',
    tools: true,
    prompt: 'What is 1234 multiplied by 5678? Use the calculate tool, then give the exact result.',
    check: (a) => digits(a).includes('7006652'),
  },
  {
    id: 'format-json',
    skill: 'format',
    prompt: 'Return only a JSON object, with no other text, with these fields: name "Ada", age 36, city "Izmir".',
    check: (a) => {
      const m = String(a).match(/\{[\s\S]*\}/);
      if (!m || String(a).replace(m[0], '').replace(/```(json)?/g, '').trim().length > 20) return false;
      try {
        const o = JSON.parse(m[0]);
        return o.name === 'Ada' && Number(o.age) === 36 && /izmir/i.test(o.city);
      } catch {
        return false;
      }
    },
  },
  {
    id: 'follow-limit',
    skill: 'instructions',
    prompt: 'In at most 12 words: in which month do printable planners sell best? Answer in one sentence.',
    check: (a) => {
      const words = String(a).replace(/<think>[\s\S]*?<\/think>/g, '').trim().split(/\s+/).filter(Boolean);
      return words.length > 0 && words.length <= 12;
    },
  },
  {
    id: 'reason-math',
    skill: 'reasoning',
    prompt: 'A bat and a ball cost 1.10 dollars together. The bat costs 1.00 dollar more than the ball. How much does the ball cost? Answer with the amount.',
    check: (a) => /\b(5|five)\s*(cents?|¢)|\$?0[.,]05\b/i.test(a) && !/\b10\s*cents?\b|\$?0[.,]10\b/i.test(a),
  },
  {
    id: 'extract',
    skill: 'extraction',
    prompt: 'From this text, give the invoice number, the total and the due date, on one line:\n"Thanks for your order! Invoice no. 4471 is attached. Total due: 1,250.00 TRY, payable by 2026-12-01. Questions? Write to us."',
    check: (a) => /4471/.test(a) && /1[.,]?250/.test(a) && /2026-12-01|1 (Dec|December) 2026|December 1,? 2026|01[./]12[./]2026/i.test(a),
  },
  {
    id: 'language-tr',
    skill: 'language',
    prompt: 'Türkiye\'nin başkenti neresidir? Tek bir Türkçe cümleyle cevap ver.',
    check: (a) => /ankara/i.test(a) && (/[çğıöşüİ]/.test(a) || /\b(başkenti|dir|dır)\b/i.test(a)),
  },
  {
    id: 'steps',
    skill: 'planning',
    prompt: 'Give a numbered list of exactly 3 short steps to start selling printable planners online. Only the list.',
    check: (a) => {
      const items = String(a).split('\n').filter((l) => /^\s*\d+[.)]\s+\S/.test(l));
      return items.length === 3;
    },
  },
];

// The question as the model reads it: the exam id rides along (it doesn't change the question).
export const examText = (q) => `This is an exam question (EXAM ${q.id}). ${q.prompt}`;

export function scoreExam(results) {
  return { score: results.filter((r) => r.ok).length, of: results.length };
}

// What growth looks like on the screens: per agent the average review
// score, its trend (this week against the weeks before) and its latest
// reviews; the team's exam history; the tuned settings per model.
export function growthView(store, { agents, playbooks }) {
  const g = growthOf(store);
  const week = 7 * 86400_000;
  const now = Date.now();
  const avg = (list) => (list.length ? Math.round((list.reduce((n, r) => n + r.score, 0) / list.length) * 10) / 10 : 0);
  const perAgent = agents.map((id) => {
    const mine = g.reviews.filter((r) => r.agentId === id && !r.failed); // (answers that weren't a review don't count)
    const recent = mine.filter((r) => now - r.at < week);
    const before = mine.filter((r) => now - r.at >= week);
    // the score per week, the 8 newest weeks (oldest first)
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const from = now - (8 - i) * week;
      const list = mine.filter((r) => r.at >= from && r.at < from + week);
      return list.length ? avg(list) : null;
    });
    return {
      id,
      reviews: mine.length,
      score: avg(mine.slice(0, 20)),
      week: avg(recent),
      before: avg(before.slice(0, 20)),
      trend: recent.length && before.length ? Math.round((avg(recent) - avg(before)) * 10) / 10 : 0,
      weeks,
      latest: mine.slice(0, 5),
      playbook: playbooks[id] || [],
      playbookAt: g.playbookAt[id] || 0,
      lessonsSince: g.lessonsSince[id] || 0,
    };
  });
  return {
    agents: perAgent,
    team: { score: avg(g.reviews.filter((r) => !r.failed).slice(0, 50)), reviews: g.reviews.filter((r) => !r.failed).length },
    exams: g.exams.slice(0, 20),
    tuning: g.tuning,
    questions: EXAM.map((q) => ({ id: q.id, skill: q.skill })),
  };
}

export function addReview(store, review) {
  const g = growthOf(store);
  g.reviews.unshift(review);
  g.reviews.length = Math.min(g.reviews.length, REVIEW_MAX);
  if (review.lesson) g.lessonsSince[review.agentId] = (g.lessonsSince[review.agentId] || 0) + 1;
  store.save();
}

export function addExam(store, exam) {
  const g = growthOf(store);
  g.exams.unshift(exam);
  g.exams.length = Math.min(g.exams.length, EXAMS_MAX);
  store.save();
}
