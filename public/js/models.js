// The Claude models an agent can use, strongest first. `tier` is the
// claude.ai web version's fallback when the viewer's plan lacks the model.
export const CLAUDE_MODELS = [
  { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', tier: 'complex', noteKey: 'model.fable' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', tier: 'complex', noteKey: 'model.opus' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', tier: 'default', noteKey: 'model.sonnet' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', tier: 'quick', noteKey: 'model.haiku' },
];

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
