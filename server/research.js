// The Research Lab: one question, looked at from several angles at once by
// different agents, then one report that puts it all together with sources.
// Quick: one agent researches and reports. Standard: three angles. Deep:
// five angles and more steps for each. The report starts once every angle is
// finished (store.waiting) and is saved to the team library.

export const ANGLES = {
  facts: { agentId: 'nova', icon: '📚', en: 'Facts and evidence: the key facts and numbers, and what the most reliable sources say', tr: 'Gerçekler ve kanıtlar: temel gerçekler, sayılar ve en güvenilir kaynakların söyledikleri' },
  news: { agentId: 'scout', icon: '📰', en: "What's new: the latest news, changes and trends, with dates", tr: 'Yenilikler: en son haberler, değişiklikler ve eğilimler, tarihleriyle' },
  market: { agentId: 'atlas', icon: '📈', en: 'Market and numbers: the main players, prices, sizes and comparisons (tables where useful)', tr: 'Pazar ve sayılar: başlıca oyuncular, fiyatlar, büyüklükler ve karşılaştırmalar (gerekirse tablolarla)' },
  people: { agentId: 'echo', icon: '💬', en: 'What people say: opinions, reviews, communities, complaints and wishes', tr: 'İnsanlar ne diyor: görüşler, yorumlar, topluluklar, şikâyetler ve istekler' },
  money: { agentId: 'ledger', icon: '💰', en: 'Costs and money: what it costs, what it can earn, risks and returns', tr: 'Maliyet ve para: neye mal olur, ne kazandırabilir, riskler ve getiriler' },
  tech: { agentId: 'byte', icon: '🛠️', en: 'How it works: the technical side, tools, methods and how to do it', tr: 'Nasıl çalışır: teknik taraf, araçlar, yöntemler ve nasıl yapılır' },
  how: { agentId: 'hermes', icon: '🗂️', en: 'How to act on it: practical steps, checklists, people and places to contact', tr: 'Nasıl harekete geçilir: pratik adımlar, kontrol listeleri, iletişime geçilecek kişi ve yerler' },
};

export const DEPTHS = {
  quick: { angles: [], steps: 12 },
  standard: { angles: ['facts', 'news', 'market'], steps: 14 },
  deep: { angles: ['facts', 'news', 'market', 'people', 'money'], steps: 20 },
};
export const REPORT_STEPS = 10;
export const LEAD = 'sage';
export const QUICK_AGENT = 'nova';

// What the user sees on each task.
export function partTitle(lang, angle, question) {
  const a = ANGLES[angle];
  return `🔬 ${lang === 'tr' ? 'Araştırma' : 'Research'} (${a.icon} ${(a[lang] || a.en).split(':')[0]}): ${question}`;
}
export function reportTitle(lang, question) {
  return `🔬 ${lang === 'tr' ? 'Araştırma raporu' : 'Research report'}: ${question}`;
}

// What an angle's agent reads.
export function partBrief(question, angle, n, total) {
  const a = ANGLES[angle];
  return [
    `This is angle ${n} of ${total} of a Research Lab project. The question:`,
    `"${question}"`,
    '',
    `Your angle: ${a.en}.`,
    'Search the web widely (several searches with different words), open and read the best sources, and check facts against each other. Stay on your angle: your teammates cover the others.',
    'Then write your findings for the team report, like this:',
    `# ${a.en.split(':')[0]}`,
    '- 5 to 10 key findings, each with the URL of its source',
    '## Numbers',
    'A small table of the numbers you found, if there are any.',
    '## Open questions',
    '- what is still unclear or disputed',
    'Only what you found; say how sure you are, and date anything that can change.',
  ].join('\n');
}

// What the lead reads for the report: the question and every angle's findings.
export function reportBrief(question, depth, parts) {
  const quick = !parts.length;
  return [
    quick ? 'This is a quick Research Lab project: research the question yourself, then write the report.' : `This is the report of a Research Lab project (${depth}). Your teammates researched the question from ${parts.length} angles; their findings are below.`,
    `The question: "${question}"`,
    '',
    quick ? 'Search the web widely, read the best sources and check facts against each other.' : '',
    'Write the final report:',
    '# <a clear title>',
    '## Short answer',
    '3 to 5 sentences that answer the question.',
    '## Key findings',
    '- the most important findings, each with its source URL',
    quick ? '' : '## By angle',
    quick ? '' : 'A short section per angle with what matters most.',
    '## Where sources disagree',
    '- conflicts, uncertainty, what to double-check',
    '## ✅ Next steps',
    '1 to 3 things the user can do with this.',
    '## Sources',
    '- every URL used',
    '',
    'Save the report to the team library with library_write, named "Research - <short title>", so the team can use it later.',
    ...(quick ? [] : ['', 'The findings:', ...parts.map((p) => `\n### ${ANGLES[p.research?.angle]?.icon || ''} From ${p.name} (${(ANGLES[p.research?.angle]?.en || '').split(':')[0]})${p.status !== 'done' ? ' — this angle could not be finished' : ''}\n${String(p.result || '(nothing)').slice(0, 9000)}`)]),
  ].filter((l) => l !== '').join('\n');
}

// The sources a project's agents used: URLs from their steps and answers.
export function sourcesOf(tasks) {
  const urls = new Map(); // url -> agentId
  for (const t of tasks) {
    const texts = [...(t.log || []).filter((e) => e.kind === 'tool').map((e) => e.text), t.result || ''];
    for (const text of texts) {
      for (const m of String(text).matchAll(/https?:\/\/[^\s)<>"'\]|]+/g)) {
        const url = m[0].replace(/[.,;:!?]+$/, '');
        if (!urls.has(url)) urls.set(url, t.agentId);
      }
    }
  }
  return [...urls].slice(0, 60).map(([url, agentId]) => ({ url, agentId }));
}

// Searches the agents made (shown live while the project runs).
export function searchesOf(tasks) {
  const out = [];
  for (const t of tasks) {
    for (const e of t.log || []) {
      const m = e.kind === 'tool' && String(e.text).match(/^web_search(?: \(before starting\))?: (.+)$/);
      if (m) out.push({ query: m[1].slice(0, 160), agentId: t.agentId, t: e.t });
    }
  }
  return out.sort((a, b) => b.t - a.t).slice(0, 40);
}
