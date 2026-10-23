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
    const answer = task.result.replace(/[#*`>]/g, '').split('\n').map((l) => l.replace(/^\s*(?:[-•]|\d+[.)])\s+/, '').trim()).find((l) => l.length > 20) || '';
    this.add(agentId, `Did "${task.prompt.slice(0, 120)}" → ${answer.slice(0, 180)}`);
  }
}

// Keeps the newest lines when the notebook grows too big.
function trim(text) {
  if (Buffer.byteLength(text) <= MAX_BYTES) return text;
  const lines = text.split('\n');
  while (lines.length > 1 && Buffer.byteLength(lines.join('\n')) > MAX_BYTES) lines.shift();
  return lines.join('\n');
}
