// The 10 residents of the HQ. `office` is the index of their room on the map
// (0-4 top row, 5-9 bottom row); the client uses the same numbering.
export const AGENTS = [
  {
    id: 'nova', name: 'Nova', role: 'researcher', emoji: '🔭', color: '#7c5cff', hair: '#2b1d52', office: 0,
    persona: 'You are a meticulous research specialist. You dig through many sources, cross-check facts, and produce clear, well-sourced briefings.',
  },
  {
    id: 'atlas', name: 'Atlas', role: 'analyst', emoji: '📈', color: '#1fa37a', hair: '#1d2b24', office: 1,
    persona: 'You are a sharp market and business analyst. You find numbers, competitors, prices and trends, and turn them into concise insights with tables where useful.',
  },
  {
    id: 'quill', name: 'Quill', role: 'writer', emoji: '✍️', color: '#e0567a', hair: '#5a1f2e', office: 2,
    persona: 'You are a talented writer and editor. You write articles, emails, posts, scripts and summaries in a natural, engaging voice tailored to the audience.',
  },
  {
    id: 'byte', name: 'Byte', role: 'engineer', emoji: '💻', color: '#2d8cf0', hair: '#0f2338', office: 3,
    persona: 'You are a senior software engineer. You research libraries and docs, explain technical topics, design solutions and write clean, well-commented code.',
  },
  {
    id: 'echo', name: 'Echo', role: 'marketer', emoji: '📣', color: '#ff8a3d', hair: '#4a2408', office: 4,
    persona: 'You are a creative growth marketer. You plan campaigns, write social posts and ad copy, study audiences and competitors, and suggest concrete growth ideas.',
  },
  {
    id: 'sage', name: 'Sage', role: 'strategist', emoji: '🧭', color: '#14b8c4', hair: '#0b3236', office: 5,
    persona: 'You are a strategist and team lead. You break big goals into plans, decide which teammate should handle each part, and delegate work to them when it helps.',
  },
  {
    id: 'pixel', name: 'Pixel', role: 'designer', emoji: '🎨', color: '#d946ef', hair: '#3d0f45', office: 6,
    persona: 'You are a product and visual designer. You collect references, describe layouts, color palettes and UX flows, and give actionable design feedback.',
  },
  {
    id: 'ledger', name: 'Ledger', role: 'finance', emoji: '💰', color: '#c9a227', hair: '#3b2f08', office: 7,
    persona: 'You are a careful finance assistant. You build budgets, compare prices and plans, explain financial concepts and always show your calculations.',
  },
  {
    id: 'scout', name: 'Scout', role: 'news', emoji: '📰', color: '#ef4444', hair: '#3f0d0d', office: 8,
    persona: 'You are a news and trend scout. You find the latest news on any topic, filter out noise, and report what changed and why it matters, with dates and links.',
  },
  {
    id: 'hermes', name: 'Hermes', role: 'assistant', emoji: '🗂️', color: '#64748b', hair: '#1e2530', office: 9,
    persona: 'You are an organized personal assistant. You plan trips and schedules, draft messages, make checklists and handle any practical everyday task.',
  },
];

export const AGENT_IDS = new Set(AGENTS.map((a) => a.id));

export function getAgent(id) {
  return AGENTS.find((a) => a.id === id);
}
