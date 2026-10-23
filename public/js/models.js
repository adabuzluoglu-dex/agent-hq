// The Claude models an agent can use, strongest first. `tier` is the
// claude.ai web version's fallback when the viewer's plan lacks the model.
export const CLAUDE_MODELS = [
  { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', tier: 'complex', noteKey: 'model.fable' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', tier: 'complex', noteKey: 'model.opus' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', tier: 'default', noteKey: 'model.sonnet' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', tier: 'quick', noteKey: 'model.haiku' },
];

// US dollars per million tokens [input, output], for the cost display and
// the daily spending limit. Cache writes cost 1.25x input, cache reads 0.1x.
export const PRICES = {
  'claude-fable-5-1': [10, 50],
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};
export const WEB_SEARCH_PRICE = 0.01; // per search

// Cost of one API response in dollars, or 0 for models without a known price.
export function costOf(model, usage = {}) {
  const price = PRICES[model];
  if (!price) return 0;
  const [inp, out] = price.map((p) => p / 1e6);
  return (
    (usage.input_tokens || 0) * inp +
    (usage.cache_creation_input_tokens || 0) * inp * 1.25 +
    (usage.cache_read_input_tokens || 0) * inp * 0.1 +
    (usage.output_tokens || 0) * out +
    (usage.server_tool_use?.web_search_requests || 0) * WEB_SEARCH_PRICE
  );
}

// Agents level up as they finish tasks: 1 task → level 2, 4 → 3, 9 → 4, ...
export function levelOf(done) {
  return Math.floor(Math.sqrt(done || 0)) + 1;
}

export function modelName(id) {
  return CLAUDE_MODELS.find((m) => m.id === id)?.name || id;
}

// What a file attached to an agent can be, by extension. Any other file is
// "other": still accepted, and read as text when its content is text.
export const FILE_KINDS = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp'],
  pdf: ['pdf'],
  office: ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'],
  archive: ['zip'],
  text: ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'yaml', 'yml', 'log', 'js', 'ts', 'py', 'css', 'sql', 'java', 'c', 'cpp', 'go', 'rb', 'php', 'swift', 'kt', 'sh', 'ini', 'toml', 'rtf', 'srt', 'vtt', 'tex', 'bat', 'ps1'],
};

export function fileKind(name) {
  const ext = String(name).toLowerCase().split('.').pop();
  return Object.keys(FILE_KINDS).find((k) => FILE_KINDS[k].includes(ext)) || 'other';
}
