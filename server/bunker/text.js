// The readable text of a library article: the article itself, without the
// site's menus, footers and reference lists.

import { htmlToText } from '../tools.js';

// Section headings after which an article is only references and links.
const TAIL = /^(references|external links|see also|notes|further reading|bibliography|sources|citations|kaynakça|kaynaklar|dış bağlantılar|ayrıca bakınız|notlar|dipnotlar)$/i;

export function articleText(html) {
  let s = String(html || '');
  // the article's own part of the page, when the page marks it
  const main = s.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0] || s.match(/<article[\s>][\s\S]*?<\/article>/i)?.[0] || s.match(/<div[^>]+id="mw-content-text"[\s\S]*$/i)?.[0];
  if (main && main.length > 200) s = main;
  s = s
    .replace(/<(nav|header|footer|aside|form|button|figure)[\s>][\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+role="(navigation|banner|contentinfo|search)"[\s\S]*?<\/[a-z]+>/gi, ' ')
    .replace(/<sup[^>]*class="[^"]*(reference|noprint)[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<h([1-6])[^>]*>/gi, '\n\n<h$1>');
  let { title, text } = htmlToText(s);
  // cut the references and links at the end (when they come after most of the article)
  const lines = text.split('\n');
  const cut = lines.findIndex((l, i) => i > lines.length * 0.3 && TAIL.test(l.trim()));
  if (cut > 0) text = lines.slice(0, cut).join('\n').trim();
  text = text.replace(/\[\d+\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text };
}

// Pages of a wiki that aren't articles (categories, templates, help…), in the languages of the packs.
export const NOT_ARTICLE = /^(Category|Kategori|Template|Şablon|Help|Yardım|Portal|Wikipedia|Vikipedi|File|Dosya|Image|Resim|User|Kullanıcı|Special|Özel|MediaWiki|Module|Modül|Talk|Tartışma|Draft|Taslak|TimedText)[:_]/i;

// The first real paragraph of an article (not its infobox), for search results.
export function leadFromHtml(html, max = 300) {
  const re = /<p[\s>][\s\S]*?<\/p>/gi;
  let m;
  let tries = 0;
  while ((m = re.exec(html)) && tries++ < 12) {
    const t = htmlToText(m[0].replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')).text.replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim();
    if (t.length >= 60) return leadOf(t, '', max);
  }
  return '';
}

// The first sentences of an article, for search results.
export function leadOf(text, title = '', max = 300) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (title && t.toLowerCase().startsWith(title.toLowerCase())) t = t.slice(title.length).trim();
  if (t.length <= max) return t;
  const cut = t.lastIndexOf('. ', max);
  return `${t.slice(0, cut > max * 0.5 ? cut + 1 : max).trim()}…`;
}
