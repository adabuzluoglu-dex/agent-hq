import fs from 'node:fs';
import path from 'node:path';

// Each agent's long-term memory, inspired by "Generative Agents" (Park et
// al., 2023): a notebook of past work and facts about the user that goes into
// every task's instructions. Plain text in data/memory/<agent>.md; the user
// can read and edit it in the agent's AI brain tab.
const MAX_BYTES = 12_000;

export class Memory {
  constructor(dir) {
    this.dir = dir;
  }

  file(agentId) {
    return path.join(this.dir, `${agentId}.md`);
  }

  read(agentId) {
    try {
      return fs.readFileSync(this.file(agentId), 'utf8');
    } catch {
      return '';
    }
  }

  write(agentId, text) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(agentId), trim(String(text)));
  }

  add(agentId, line) {
    const entry = `- ${new Date().toISOString().slice(0, 10)}: ${String(line).replace(/\s+/g, ' ').trim()}`;
    const current = this.read(agentId).trimEnd();
    this.write(agentId, current ? `${current}\n${entry}\n` : `${entry}\n`);
  }

  // A one-line record of a finished task.
  addTask(agentId, task) {
    const d = task.digest || {};
    const answer = [d.title, d.summary].filter(Boolean).join(': ') ||
      task.result.replace(/[#*`>]/g, '').split('\n').map((l) => l.replace(/^\s*(?:[-•]|\d+[.)])\s+/, '').trim()).find((l) => l.length > 20) || '';
    this.add(agentId, `${TASK_LINE}"${task.prompt.replace(/\s+/g, ' ').slice(0, 120)}" → ${answer.slice(0, 220)}`);
  }

  // The lessons an agent wrote for itself in its latest study replace the
  // ones before (it read those while studying).
  setLessons(agentId, lessons) {
    const day = new Date().toISOString().slice(0, 10);
    const keep = this.read(agentId).split('\n').filter((l) => l.trim() && !isLesson(l));
    const lines = lessons.slice(0, MAX_LESSONS).map((l) => `- ${day}: ${LESSON}${String(l).replace(/\s+/g, ' ').trim().slice(0, 300)}`);
    this.write(agentId, `${[...keep, ...lines].join('\n')}\n`);
  }

  // Lessons from a training join the ones it has (newest first, the oldest
  // drop off past the limit).
  addLessons(agentId, lessons) {
    const fresh = lessons.map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean);
    const old = this.lessons(agentId).filter((l) => !fresh.includes(l));
    this.setLessons(agentId, [...fresh, ...old]);
  }

  // The agent's playbook: a few rules it distilled from its lessons and its
  // best work (improve.js), in data/memory/<agent>.playbook.md.
  playbook(agentId) {
    try {
      return fs.readFileSync(path.join(this.dir, `${agentId}.playbook.md`), 'utf8').split('\n').map((l) => l.replace(/^- /, '').trim()).filter(Boolean);
    } catch {
      return [];
    }
  }

  setPlaybook(agentId, rules) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, `${agentId}.playbook.md`), rules.map((r) => `- ${r}`).join('\n') + '\n');
  }

  lessons(agentId) {
    return this.read(agentId).split('\n').filter(isLesson).map((l) => l.replace(/^- \d{4}-\d{2}-\d{2}: Lesson: /, ''));
  }
}

const MAX_LESSONS = 12;
const LESSON = 'Lesson: ';
const isLesson = (line) => /^- \d{4}-\d{2}-\d{2}: Lesson: /.test(line);

const TASK_LINE = 'Did ';
const isTaskLine = (line) => /^- \d{4}-\d{2}-\d{2}: Did "/.test(line);

// When the notebook grows too big, the oldest records of finished tasks go
// first; what the user taught the agent (preferences, facts, feedback) stays
// as long as possible.
function trim(text) {
  if (Buffer.byteLength(text) <= MAX_BYTES) return text;
  const lines = text.split('\n');
  const size = () => Buffer.byteLength(lines.join('\n'));
  for (let i = 0; i < lines.length && size() > MAX_BYTES; ) {
    if (isTaskLine(lines[i])) lines.splice(i, 1);
    else i++;
  }
  while (lines.length > 1 && size() > MAX_BYTES) lines.shift();
  return lines.join('\n');
}
