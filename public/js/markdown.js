// A small, safe Markdown renderer for agents' answers: headings, bold,
// italics, code, links, bullet and numbered lists, task lists, quotes,
// rules and tables. Everything is escaped first, so no HTML gets through.

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const isRule = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

function table(lines) {
  const head = cells(lines[0]);
  const align = cells(lines[1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
  const td = (tag, c, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ''}>${inline(c)}</${tag}>`;
  const body = lines.slice(2).map((l) => `<tr>${cells(l).map((c, i) => td('td', c, i)).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${head.map((c, i) => td('th', c, i)).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function markdown(src) {
  const parts = String(src || '').split(/```/);
  return parts
    .map((part, i) => {
      if (i % 2) {
        const lang = part.match(/^(\w+)\n/)?.[1] || '';
        return `<pre${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(part.replace(/^\w*\n/, ''))}</code></pre>`;
      }
      const out = [];
      let list = null; // 'ul' | 'ol'
      let para = [];
      let quote = [];
      const flush = () => {
        if (para.length) out.push(`<p>${para.join('<br>')}</p>`);
        para = [];
      };
      const closeList = () => {
        if (list) out.push(`</${list}>`);
        list = null;
      };
      const closeQuote = () => {
        if (quote.length) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`);
        quote = [];
      };
      const lines = part.split('\n');
      for (let n = 0; n < lines.length; n++) {
        const line = lines[n];
        if (/^\s*\|.*\|\s*$/.test(line) && isRule(lines[n + 1] || '')) {
          flush();
          closeList();
          closeQuote();
          let end = n + 2;
          while (end < lines.length && /^\s*\|.*\|\s*$/.test(lines[end])) end++;
          out.push(table(lines.slice(n, end)));
          n = end - 1;
          continue;
        }
        const h = line.match(/^(#{1,6})\s+(.*)/);
        const ul = line.match(/^\s*[-*•+]\s+(?:\[( |x|X)\]\s+)?(.*)/);
        const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
        const q = line.match(/^\s*>\s?(.*)/);
        if (h) {
          flush();
          closeList();
          closeQuote();
          const level = Math.min(4, h[1].length + 1);
          out.push(`<h${level}>${inline(h[2])}</h${level}>`);
        } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
          flush();
          closeList();
          closeQuote();
          out.push('<hr>');
        } else if (q) {
          flush();
          closeList();
          quote.push(q[1]);
        } else if (ul || ol) {
          flush();
          closeQuote();
          const kind = ul ? 'ul' : 'ol';
          if (list !== kind) {
            closeList();
            out.push(`<${kind}>`);
            list = kind;
          }
          if (ul && ul[1] !== undefined) out.push(`<li class="check"><span class="box">${ul[1].trim() ? '☑' : '☐'}</span>${inline(ul[2])}</li>`);
          else out.push(`<li>${inline(ul ? ul[2] : ol[1])}</li>`);
        } else if (!line.trim()) {
          flush();
          closeList();
          closeQuote();
        } else {
          closeList();
          closeQuote();
          para.push(inline(line));
        }
      }
      flush();
      closeList();
      closeQuote();
      return out.join('');
    })
    .join('');
}
