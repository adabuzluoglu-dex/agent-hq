import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

// Page watching for recurring tasks ("tell me when the price changes"): the
// readable text of a page is kept per agent and URL, and each check reports
// the lines that appeared or disappeared since the last one.
const MAX_LINES = 40;
const MAX_KEPT_CHARS = 400_000;

const lines = (text) => [...new Set(String(text).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1))];

function fileFor(dir, agentId, url) {
  const id = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
  return path.join(dir, agentId, `${id}.json`);
}

// Returns { first, changed, added, removed, lastChecked } and stores the new text.
export async function comparePage(dir, agentId, url, text) {
  const file = fileFor(dir, agentId, url);
  let before = null;
  try {
    before = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    // first check
  }
  const now = Date.now();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ url, text: text.slice(0, MAX_KEPT_CHARS), checkedAt: now }));
  if (!before) return { first: true, changed: false, added: [], removed: [], lastChecked: null };
  const old = new Set(lines(before.text));
  const fresh = lines(text);
  const freshSet = new Set(fresh);
  const added = fresh.filter((l) => !old.has(l));
  const removed = [...old].filter((l) => !freshSet.has(l));
  return { first: false, changed: added.length + removed.length > 0, added, removed, lastChecked: before.checkedAt };
}

export function describeComparison(url, result, charCount) {
  if (result.first) return `First check of ${url}. Saved its text (${charCount} characters) to compare with next time. Nothing to compare yet.`;
  const when = new Date(result.lastChecked).toLocaleString();
  if (!result.changed) return `No change on ${url} since the last check (${when}).`;
  const show = (list) => list.slice(0, MAX_LINES).map((l) => `  ${l.slice(0, 300)}`).join('\n') + (list.length > MAX_LINES ? `\n  … and ${list.length - MAX_LINES} more` : '');
  return [
    `${url} CHANGED since the last check (${when}).`,
    result.added.length ? `New or changed lines (${result.added.length}):\n${show(result.added)}` : '',
    result.removed.length ? `Lines that are gone (${result.removed.length}):\n${show(result.removed)}` : '',
  ].filter(Boolean).join('\n\n');
}
