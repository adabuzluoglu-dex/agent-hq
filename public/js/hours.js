// Work hours: the team starts tasks only between `from` and `to` (local time,
// "HH:MM"; a range past midnight such as 22:00–07:00 works too). Urgent
// tasks start at any time (runtime.js). Used by the server.

export const DEFAULT_HOURS = { on: false, from: '09:00', to: '18:00' };

const minutes = (text) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};
const hhmm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

// Clean settings from what was sent (bad times keep the old ones).
export function cleanHours(raw, current = DEFAULT_HOURS) {
  const base = { ...DEFAULT_HOURS, ...(current || {}) };
  if (!raw || typeof raw !== 'object') return base;
  const from = minutes(raw.from);
  const to = minutes(raw.to);
  return {
    on: 'on' in raw ? raw.on === true || raw.on === 'true' || raw.on === 'on' : base.on,
    from: from === null ? base.from : hhmm(from),
    to: to === null ? base.to : hhmm(to),
  };
}

// True when the team may start work now (always, when work hours are off).
export function inHours(hours, now = Date.now()) {
  if (!hours?.on) return true;
  const from = minutes(hours.from);
  const to = minutes(hours.to);
  if (from === null || to === null || from === to) return true;
  const d = new Date(now);
  const m = d.getHours() * 60 + d.getMinutes();
  return from < to ? m >= from && m < to : m >= from || m < to;
}

// When work starts again (ms), or 0 while it's work time.
export function nextStart(hours, now = Date.now()) {
  if (inHours(hours, now)) return 0;
  const from = minutes(hours.from);
  const d = new Date(now);
  d.setHours(Math.floor(from / 60), from % 60, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
