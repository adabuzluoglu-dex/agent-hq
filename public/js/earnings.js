// The earnings tracker: money the user actually made, logged by hand (a
// sale on Etsy, a paid gig), per sector of the Money engine. Totals are kept
// per currency (amounts in different currencies are never added together).
// Shared by the server, the web version and the interface.

import { SECTORS } from './sectors.js';

export const EARNING_SOURCES = [...Object.keys(SECTORS).filter((id) => !['scout', 'sage', 'ledger'].includes(id)), 'other'];
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'TRY', 'CAD', 'AUD', 'INR', 'BRL', 'MXN', 'JPY'];
const MAX_AMOUNT = 1e9;
const DAY = 86400_000;

// A clean entry from what the user typed, or an error key.
export function cleanEarning(raw, now = Date.now()) {
  const amount = Math.round(Number(String(raw?.amount ?? '').replace(',', '.')) * 100) / 100;
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_AMOUNT) return { error: 'earn.badAmount' };
  const currency = String(raw?.currency || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { error: 'earn.badCurrency' };
  const at = Number(raw?.at) || now;
  return {
    entry: {
      amount,
      currency,
      source: EARNING_SOURCES.includes(raw?.source) ? raw.source : 'other',
      note: typeof raw?.note === 'string' ? raw.note.replace(/\s+/g, ' ').trim().slice(0, 200) : '',
      // not in the future, not before the year 2000
      at: Math.min(now, Math.max(946684800000, at)),
    },
  };
}

const startOfDay = (ts) => {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

// Totals per currency: today, last 7 days, this month, last 30 days, all
// time; per source over the last 30 days; and the last 30 days day by day.
export function earningsSummary(list = [], now = Date.now()) {
  const today = startOfDay(now);
  const month = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
  const currencies = {};
  const bySource = {};
  const days = [];
  for (let i = 29; i >= 0; i--) days.push({ date: new Date(today - i * DAY).toLocaleDateString('sv'), start: today - i * DAY, totals: {} });
  for (const e of list) {
    const c = (currencies[e.currency] ||= { today: 0, week: 0, month: 0, days30: 0, all: 0, count: 0 });
    c.all += e.amount;
    c.count += 1;
    if (e.at >= today) c.today += e.amount;
    if (e.at >= today - 6 * DAY) c.week += e.amount;
    if (e.at >= month) c.month += e.amount;
    if (e.at >= today - 29 * DAY) {
      c.days30 += e.amount;
      const s = (bySource[e.source] ||= {});
      s[e.currency] = (s[e.currency] || 0) + e.amount;
      const day = days.find((d) => e.at >= d.start && e.at < d.start + DAY);
      if (day) day.totals[e.currency] = (day.totals[e.currency] || 0) + e.amount;
    }
  }
  // the currency the user records most in comes first
  const order = Object.keys(currencies).sort((a, b) => currencies[b].count - currencies[a].count);
  return { currencies, order, main: order[0] || '', bySource, days: days.map(({ start, ...d }) => d) };
}

const round = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const money = (byCurrency) => Object.entries(byCurrency).filter(([, v]) => v).map(([cur, v]) => `${round(v)} ${cur}`).join(' + ') || 'nothing';

// What the agents read about the user's earnings. sector: only that sector.
export function earningsText(list = [], { sector = null, now = Date.now() } = {}) {
  if (!list.length) return '';
  const s = earningsSummary(list, now);
  const name = (id) => (id === 'other' ? 'Other' : SECTORS[id]?.name || id);
  if (sector) {
    const mine = s.bySource[sector];
    const all30 = Object.fromEntries(s.order.map((c) => [c, s.currencies[c].days30]));
    return mine
      ? `The user's earnings tracker: your sector (${name(sector)}) brought in ${money(mine)} in the last 30 days, out of ${money(all30)} in all. Build on what sells.`
      : `The user's earnings tracker: your sector (${name(sector)}) hasn't brought in money in the last 30 days yet (the team made ${money(all30)}). Try something different from before.`;
  }
  const lines = s.order.map((c) => {
    const x = s.currencies[c];
    return `- ${c}: ${round(x.days30)} in the last 30 days, ${round(x.month)} this month, ${round(x.all)} in all (${x.count} entries)`;
  });
  const sources = Object.entries(s.bySource).map(([id, v]) => `- ${name(id)}: ${money(v)}`);
  const recent = [...list].sort((a, b) => b.at - a.at).slice(0, 10).map((e) => `- ${new Date(e.at).toISOString().slice(0, 10)}: ${round(e.amount)} ${e.currency} from ${name(e.source)}${e.note ? ` (${e.note})` : ''}`);
  return [
    "The user's earnings tracker (money they really made, recorded by hand):",
    ...lines,
    sources.length ? 'By sector, last 30 days:' : '',
    ...sources,
    'Latest entries:',
    ...recent,
  ].filter(Boolean).join('\n');
}
