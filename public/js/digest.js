// A finished task's answer at a glance: a title, a short summary and the
// "next steps" checklist, read from the agent's Markdown. Agents are asked to
// start with "# Title" and a one-paragraph summary and to end with a
// "✅ Next steps" list; older or free-form answers get a sensible fallback.
// Used by the server, the web version and the interface.

const STEP_HEADING = /next steps|what to do|to-?do|action items|checklist|sonraki adım|yapman gereken|yapılacak|adımlar/i;
const GENERIC = /^(the )?(final )?(done|result|results|answer|summary|report|overview|output|response|sonuç|sonuçlar|özet|cevap|yanıt|rapor|genel bakış)[.:!]?$/i;
const MAX_TITLE = 90;
const MAX_SUMMARY = 260;
const MAX_STEPS = 8;

// Markdown to one line of plain text.
export function plain(text) {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`~>#|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cut(text, max) {
  if (text.length <= max) return text;
  const short = text.slice(0, max);
  const space = short.lastIndexOf(' ');
  return `${(space > max * 0.6 ? short.slice(0, space) : short).replace(/[\s,;:.–-]+$/, '')}…`;
}

const isHeading = (line) => /^\s{0,3}#{1,6}\s/.test(line);
const isItem = (line) => /^\s*(?:[-*+•]|\d+[.)])\s+/.test(line);
const isRule = (line) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
const isTable = (line) => /^\s*\|/.test(line);
const isFence = (line) => /^\s*(```|~~~)/.test(line);

export function digest(markdown, fallbackTitle = '') {
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  let title = '';
  let summary = '';
  const steps = [];
  let inFence = false;
  let inSteps = false;
  let paragraph = [];
  const endParagraph = () => {
    if (!summary && paragraph.length) {
      const p = plain(paragraph.join(' '));
      // skip a lone label like "Summary:" or a line that only repeats the title
      if (p.length > 24 && p !== title) summary = p;
    }
    paragraph = [];
  };
  for (const raw of lines) {
    if (isFence(raw)) {
      inFence = !inFence;
      endParagraph();
      continue;
    }
    if (inFence) continue;
    const line = raw.trimEnd();
    if (isHeading(line)) {
      endParagraph();
      const h = plain(line);
      if (!title && h) title = h;
      inSteps = STEP_HEADING.test(h);
      continue;
    }
    // "**Next steps:**" written as a bold line instead of a heading
    if (/^\s*\*\*[^*]+\*\*:?\s*$/.test(line)) {
      endParagraph();
      const h = plain(line);
      if (STEP_HEADING.test(h)) inSteps = true;
      else if (!title) title = h.replace(/:$/, '');
      continue;
    }
    if (isItem(line)) {
      endParagraph();
      if (inSteps && steps.length < MAX_STEPS) {
        const item = plain(line.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s*/, ''));
        if (item) steps.push(cut(item, 200));
      }
      continue;
    }
    if (!line.trim() || isRule(line) || isTable(line)) {
      endParagraph();
      continue;
    }
    paragraph.push(line);
  }
  endParagraph();
  // A bare "Result" or "Summary" says nothing: the task itself is a better title.
  if (GENERIC.test(title) && plain(fallbackTitle)) title = plain(fallbackTitle);
  if (!title) title = plain(fallbackTitle) || summary.split(/(?<=[.!?])\s/)[0];
  if (!summary) {
    const body = plain(text.replace(/```[\s\S]*?```/g, ' '));
    summary = body.startsWith(title) ? body.slice(title.length).trim() : body;
  }
  return { title: cut(title, MAX_TITLE), summary: cut(summary, MAX_SUMMARY), steps };
}
