// An agent's journal: what it did over the last days, step by step, with a
// count per day. Shared by the server and the web version (same task shape).

const DAYS = 7;
const MAX_ITEMS = 300;
const PAGE = /^(fetch_url|web_fetch|read_page)\b/;

export function journalOf(agentId, tasks, now = Date.now()) {
  const since = now - DAYS * 86400_000;
  const items = [];
  for (const t of tasks) {
    if (t.agentId !== agentId) continue;
    const title = String(t.digest?.title || t.prompt || '').replace(/\s+/g, ' ').slice(0, 110);
    for (const e of t.log || []) {
      if (e.t < since || e.kind === 'thought') continue;
      items.push({ t: e.t, kind: e.kind, text: String(e.text).slice(0, 300), taskId: t.id, title });
    }
  }
  items.sort((a, b) => b.t - a.t);
  const days = new Map();
  for (const e of items) {
    const date = new Date(e.t).toLocaleDateString('sv');
    const d = days.get(date) || { date, results: 0, searches: 0, pages: 0, files: 0, problems: 0 };
    if (e.kind === 'result') d.results++;
    if (e.kind === 'error') d.problems++;
    if (e.kind === 'tool' && /^web_search\b/.test(e.text)) d.searches++;
    if (e.kind === 'tool' && PAGE.test(e.text)) d.pages++;
    if (e.kind === 'tool' && /^save_note\b/.test(e.text)) d.files++;
    days.set(date, d);
  }
  return { items: items.slice(0, MAX_ITEMS), days: [...days.values()] };
}
