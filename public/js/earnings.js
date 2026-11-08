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

// ---------- the monthly income goal ----------

// { amount, currency } from what the user typed; amount 0 means no goal.
export function cleanGoal(raw) {
  const amount = Math.round(Number(String(raw?.amount ?? '').replace(',', '.')) * 100) / 100;
  const typed = String(raw?.currency || '').trim().toUpperCase();
  const currency = /^[A-Z]{3}$/.test(typed) ? typed : 'USD';
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) return { amount: 0, currency };
  return { amount, currency };
}

// How far this month's earnings (in the goal's currency) are towards the goal.
export function goalProgress(goal, list = [], now = Date.now()) {
  if (!(goal?.amount > 0) || !goal.currency) return null;
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const earned = Math.round(list.reduce((n, e) => n + (e.currency === goal.currency && e.at >= start && e.at < end ? e.amount : 0), 0) * 100) / 100;
  const left = Math.max(0, Math.round((goal.amount - earned) * 100) / 100);
  const daysLeft = Math.max(1, Math.round((end - startOfDay(now)) / DAY)); // today included
  return {
    amount: goal.amount,
    currency: goal.currency,
    earned,
    left,
    daysLeft,
    perDay: Math.ceil((left / daysLeft) * 100) / 100,
    pct: Math.max(0, Math.min(100, Math.floor((earned / goal.amount) * 100))),
    reached: earned >= goal.amount,
  };
}

// The goal in one sentence for the agents ('' without a goal).
export function goalText(goal, list = [], now = Date.now()) {
  const g = goalProgress(goal, list, now);
  if (!g) return '';
  const cur = g.currency;
  return g.reached
    ? `The user's income goal for this month, ${round(g.amount)} ${cur}, is reached: ${round(g.earned)} ${cur} so far. Keep it growing.`
    : `The user's income goal for this month: ${round(g.amount)} ${cur}. So far ${round(g.earned)} ${cur} (${g.pct}%): ${round(g.left)} ${cur} to go in ${g.daysLeft} day${g.daysLeft === 1 ? '' : 's'}, about ${round(g.perDay)} ${cur} a day. Favour work that brings money in soon.`;
}

// What the agents read about the user's earnings. sector: only that sector.
export function earningsText(list = [], { sector = null, now = Date.now(), goal = null } = {}) {
  const target = goalText(goal, list, now);
  if (!list.length) return target;
  const s = earningsSummary(list, now);
  const name = (id) => (id === 'other' ? 'Other' : SECTORS[id]?.name || id);
  if (sector) {
    const mine = s.bySource[sector];
    const all30 = Object.fromEntries(s.order.map((c) => [c, s.currencies[c].days30]));
    return [
      mine
        ? `The user's earnings tracker: your sector (${name(sector)}) brought in ${money(mine)} in the last 30 days, out of ${money(all30)} in all. Build on what sells.`
        : `The user's earnings tracker: your sector (${name(sector)}) hasn't brought in money in the last 30 days yet (the team made ${money(all30)}). Try something different from before.`,
      target,
    ].filter(Boolean).join(' ');
  }
  const lines = s.order.map((c) => {
    const x = s.currencies[c];
    return `- ${c}: ${round(x.days30)} in the last 30 days, ${round(x.month)} this month, ${round(x.all)} in all (${x.count} entries)`;
  });
  const sources = Object.entries(s.bySource).map(([id, v]) => `- ${name(id)}: ${money(v)}`);
  const recent = [...list].sort((a, b) => b.at - a.at).slice(0, 10).map((e) => `- ${new Date(e.at).toISOString().slice(0, 10)}: ${round(e.amount)} ${e.currency} from ${name(e.source)}${e.note ? ` (${e.note})` : ''}`);
  return [
    "The user's earnings tracker (money they really made, recorded by hand):",
    target,
    ...lines,
    sources.length ? 'By sector, last 30 days:' : '',
    ...sources,
    'Latest entries:',
    ...recent,
  ].filter(Boolean).join('\n');
}

// ---------- CSV for a spreadsheet ----------

// Text a spreadsheet won't take for a formula (=, +, -, @ at the start).
const cell = (value) => {
  let s = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// The tracker, oldest first: date, amount, currency, sector, note, added by.
// names: { source(id), by(agentId) } turn ids into names; head: the first
// row, in the user's language (six names, comma-separated).
export function earningsCsv(list = [], names = {}) {
  const source = names.source || ((id) => (id === 'other' ? 'Other' : SECTORS[id]?.name || id));
  const by = names.by || ((id) => id);
  const head = String(names.head || 'Date,Amount,Currency,Sector,Note,Added by').split(',').map(cell).join(',');
  const rows = [...list].sort((a, b) => a.at - b.at).map((e) => [
    new Date(e.at).toLocaleDateString('sv'),
    String(Math.round(e.amount * 100) / 100), // a plain number, also when negative
    cell(e.currency),
    cell(source(e.source)),
    cell(e.note || ''),
    cell(e.by ? by(e.by) : ''),
  ].join(','));
  // the mark at the start tells Excel the file is UTF-8 (ş, ğ, é …)
  return `﻿${[head, ...rows].join('\r\n')}\r\n`;
}
