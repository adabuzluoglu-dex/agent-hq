// Agents level up as they finish tasks: 1 task → level 2, 4 → 3, 9 → 4, ...
export function levelOf(done) {
  return Math.floor(Math.sqrt(done || 0)) + 1;
}

// A model's name as the screens show it ("qwen3" for "qwen3:latest").
export function modelName(id) {
  return String(id || '').replace(/:latest$/, '');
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
