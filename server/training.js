// Self-training: an agent with nothing to do gives itself a practice task.
// It looks at its recent results and the user's feedback, picks one of its
// skills to improve, makes something reusable for the team (a checklist, a
// template, a short guide with examples) and writes down what it learned.
// The lessons go into its memory and every training grows that skill.
//
// It runs on the AI on this PC (free) when the agent has been idle for a
// while; agents on a paid AI only train when the user allows it or asks.

// Each agent's skills, its main one first (names: skill.<id> in the translations).
export const AGENT_SKILLS = {
  nova: ['research', 'products', 'writing'],
  atlas: ['analysis', 'selling', 'research'],
  quill: ['writing', 'seo', 'editing'],
  byte: ['coding', 'automation', 'research'],
  echo: ['marketing', 'social', 'writing'],
  sage: ['planning', 'leading', 'analysis'],
  pixel: ['design', 'branding', 'products'],
  ledger: ['finance', 'pricing', 'analysis'],
  scout: ['trends', 'research', 'news'],
  hermes: ['organizing', 'clients', 'writing'],
};
export const ALL_SKILLS = [...new Set(Object.values(AGENT_SKILLS).flat())];

export const XP_PER_LEVEL = 100;
export const XP = { training: 40, done: 8, liked: 15 };
// idle this long before an agent trains by itself (TRAIN_IDLE_MINUTES to change it)
export const IDLE_MS = (Number(process.env.TRAIN_IDLE_MINUTES) || 20) * 60_000;
export const CHECK_MS = Math.min(60_000, IDLE_MS / 4); // how often idle agents are looked at
const HISTORY = 20;

const today = () => new Date().toLocaleDateString('sv');

// An agent's record: { xp: { skill: n }, day, count, lastAt, history: [{ at, skill, title, taskId }] }
export function record(store, agentId) {
  const r = (store.skills[agentId] ||= {});
  r.xp ||= {};
  r.history ||= [];
  if (r.day !== today()) {
    r.day = today();
    r.count = 0;
  }
  return r;
}

export function addXp(store, agentId, skill, amount) {
  const skills = AGENT_SKILLS[agentId] || [];
  const id = skills.includes(skill) ? skill : skills[0];
  if (!id || !amount) return null;
  const r = record(store, agentId);
  const before = levelOf(r.xp[id] || 0);
  r.xp[id] = (r.xp[id] || 0) + amount;
  store.save();
  return { skill: id, xp: r.xp[id], levelUp: levelOf(r.xp[id]) > before };
}

export const levelOf = (xp) => 1 + Math.floor((xp || 0) / XP_PER_LEVEL);

// Skills as the screens show them: [{ id, xp, level, pct }]
export function skillView(store, agentId) {
  const xp = store.skills[agentId]?.xp || {};
  return (AGENT_SKILLS[agentId] || []).map((id) => ({ id, xp: xp[id] || 0, level: levelOf(xp[id]), pct: Math.round(((xp[id] || 0) % XP_PER_LEVEL) / (XP_PER_LEVEL / 100)) }));
}

// The short text of a training task (what the user sees on the task).
export function trainingTitle(lang, name) {
  return lang === 'tr'
    ? `🎓 Kendi kendine eğitim: ${name} bir becerisini seçip geliştiriyor`
    : `🎓 Self-training: ${name} picks one skill and practises it`;
}

// What the agent reads when its training starts (fresh each time).
export function trainingBrief({ agent, name, skills, recent, lessons, earlier, business, goal, library }) {
  const skillLine = skills.map((s) => `${s.id} (level ${s.level}, ${s.xp % XP_PER_LEVEL}/${XP_PER_LEVEL} to the next)`).join(', ');
  return [
    `This is your self-training time, ${name}: nobody gave you this task. You use it to get better at your work for this user.`,
    '',
    `Your skills now: ${skillLine}.`,
    recent ? `Your recent results, newest first (with the user's rating and comments where they gave them):\n${recent}` : "You haven't finished tasks yet: train the skill your role needs most.",
    lessons ? `Lessons you already wrote down (don't repeat them):\n${lessons}` : '',
    earlier ? `What you trained before (pick something new):\n${earlier}` : '',
    business ? `What the user told the team about themselves:\n${business}` : '',
    goal || '',
    '',
    'Do this:',
    `1. Pick ONE of your skills (${skills.map((s) => s.id).join(', ')}) to improve, where it would make your next tasks for this user clearly better. Follow what the user's feedback points to.`,
    `2. Practise it now: make one reusable thing that you and your teammates will use in future tasks: a checklist, a template, a short how-to with good and bad examples, or a brief of what works right now${agent.web ? ' (search the web for current best practice and cite your sources)' : ''}.`,
    library ? `3. Save it to the team library with library_write, named "Training - ${name} - <topic>".` : '3. Put it in your answer.',
    '4. Answer in exactly this form:',
    '# Training: <topic>',
    'One short paragraph: what you practised and why it matters for the user.',
    '## Lessons',
    '3 to 5 concrete rules for your future work.',
    '## Skill',
    `One word: the skill you trained (${skills.map((s) => s.id).join(', ')}).`,
    '## ✅ Next steps',
    '1 or 2 things the user could give you to improve further.',
  ].filter((l) => l !== '').join('\n');
}

// The trained skill named in the result's "## Skill" part (or the main one).
export function trainedSkill(result, agentId) {
  const skills = AGENT_SKILLS[agentId] || [];
  const lines = String(result || '').split('\n');
  const at = lines.findIndex((l) => /^\s{0,3}#{1,6}\s*(skill|beceri)/i.test(l));
  const text = (at >= 0 ? lines.slice(at, at + 4).join(' ') : lines.join(' ')).toLowerCase();
  return skills.find((s) => text.includes(s)) || skills[0];
}

// The topic from "# Training: <topic>".
export function trainingTopic(result) {
  const m = String(result || '').match(/^\s{0,3}#\s*(?:training|eğitim)\s*[:–-]\s*(.+)$/im);
  return (m?.[1] || '').replace(/[*_`]/g, '').trim().slice(0, 120);
}

export function rememberTraining(store, agentId, entry) {
  const r = record(store, agentId);
  r.history = [{ ...entry, at: Date.now() }, ...r.history].slice(0, HISTORY);
  r.lastAt = Date.now();
  store.save();
}

export function countTraining(store, agentId) {
  const r = record(store, agentId);
  r.count = (r.count || 0) + 1;
  r.lastAt = Date.now();
  store.save();
}

// A training that failed or was cancelled doesn't use up the day's training;
// what went wrong is kept for the Training page: { taskId, error, at, cancelled }.
export function uncountTraining(store, agentId, failure) {
  const r = record(store, agentId);
  r.count = Math.max(0, (r.count || 0) - 1);
  r.failed = failure.cancelled ? null : failure;
  store.save();
}
