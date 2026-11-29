import { AGENTS } from './agents.js';
import { levelOf } from '../public/js/models.js';

// Milestones the guild unlocks along the way. Names and descriptions are in
// the translations (ach.<id> and ach.<id>.desc); the order here is the order
// on the trophy wall.
export const ACHIEVEMENTS = [
  { id: 'first_quest', icon: '🗡️' }, // the first finished task
  { id: 'ten_quests', icon: '⚔️' }, // 10 finished tasks
  { id: 'hundred_quests', icon: '👑' }, // 100 finished tasks
  { id: 'all_hands', icon: '🏰' }, // every agent has finished a task
  { id: 'team_player', icon: '🛡️' }, // a whole-team project finished
  { id: 'chain_reaction', icon: '⛓️' }, // a hand-off chain of 3+ steps finished
  { id: 'scholar', icon: '📜' }, // an agent reached level 5
  { id: 'legend', icon: '🐉' }, // an agent reached level 10
  { id: 'night_owl', icon: '🦉' }, // a task finished between midnight and 5
  { id: 'early_bird', icon: '🐓' }, // a task finished between 5 and 7 in the morning
  { id: 'marathon', icon: '🏃' }, // a recurring task ran 10 times
  { id: 'powerhouse', icon: '⚙️' }, // the AI on this PC has read and written a million tokens
  { id: 'librarian', icon: '📚' }, // 5 documents in the team library
  { id: 'watchman', icon: '🔔' }, // a watched page changed
  { id: 'tinkerer', icon: '🔨' }, // an agent ran one of your apps
  { id: 'conversation', icon: '💬' }, // you answered an agent's question
  { id: 'debugger', icon: '🐞' }, // you used the AI debugger
  { id: 'crowd_pleaser', icon: '👍' }, // you gave a result a thumbs up
  { id: 'go_getter', icon: '✅' }, // you ticked off every next step of a result
  { id: 'self_taught', icon: '🎓' }, // an agent studied its own work and wrote lessons
  { id: 'upgraded', icon: '⚡' }, // the one-click upgrade of the local AI ran
  { id: 'first_coin', icon: '💵' }, // the first money recorded in the earnings tracker
  { id: 'goal_reached', icon: '🎯' }, // this month's earnings reached the income goal
  { id: 'diligent', icon: '🏋️' }, // the team finished 10 self-trainings
  { id: 'deep_diver', icon: '🔬' }, // a Research Lab report was finished
  { id: 'mission_complete', icon: '🧩' }, // a ready-made mission was finished
  { id: 'self_critic', icon: '🔍' }, // the agents reviewed 10 pieces of their own work
  { id: 'playbook', icon: '📘' }, // an agent wrote its first playbook
  { id: 'top_marks', icon: '🥇' }, // the team's model got every exam question right
  { id: 'tuned_up', icon: '🏎️' }, // the team's model was tuned for speed on this PC
  { id: 'two_brains', icon: '🧠' }, // Brain 1 (Claude or Gemini) checked the local AI's work
  { id: 'second_try', icon: '🔁' }, // work Brain 1 sent back came back better
  { id: 'own_job', icon: '🌱' }, // our own AI earned its first job
  { id: 'three_brains', icon: '🧠' }, // our own AI read 10 million tokens: it is Brain 3
  { id: 'bunker_ready', icon: '🛡️' }, // the first pack of the offline library was ready
];

const IDS = new Set(ACHIEVEMENTS.map((a) => a.id));

// What finishing `task` unlocks, given the store after its stats were counted.
export function onTaskDone(task, store) {
  const ids = [];
  const totalDone = Object.values(store.stats).reduce((s, x) => s + (x.done || 0), 0);
  if (totalDone >= 1) ids.push('first_quest');
  if (totalDone >= 10) ids.push('ten_quests');
  if (totalDone >= 100) ids.push('hundred_quests');
  if (AGENTS.every((a) => (store.stats[a.id]?.done || 0) > 0)) ids.push('all_hands');
  if (task.team) ids.push('team_player');
  if (task.chainLength >= 3 && task.chainStep === task.chainLength && !task.then?.length) ids.push('chain_reaction');
  const level = levelOf(store.stats[task.agentId]?.done);
  if (level >= 5) ids.push('scholar');
  if (level >= 10) ids.push('legend');
  const hour = new Date().getHours();
  if (hour < 5) ids.push('night_owl');
  else if (hour < 7) ids.push('early_bird');
  if ((task.repeatMinutes || task.schedule) && task.runs >= 10) ids.push('marathon');
  const tokens = Object.values(store.stats).reduce((n, x) => n + (x.inputTokens || 0) + (x.outputTokens || 0), 0);
  if (tokens >= 1_000_000) ids.push('powerhouse');
  return ids;
}

export function isAchievement(id) {
  return IDS.has(id);
}
