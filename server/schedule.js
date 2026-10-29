// Clock-based schedules for recurring tasks, in this computer's local time:
//   { kind: 'daily', time: '09:00' }
//   { kind: 'weekdays', time: '09:00' }        Monday to Friday
//   { kind: 'weekly', time: '09:00', day: 1 }  day: 0 = Sunday … 6 = Saturday
// Interval repeats ("every hour") stay in task.repeatMinutes.

const KINDS = ['daily', 'weekdays', 'weekly'];

export function normalizeSchedule(raw) {
  if (!raw || typeof raw !== 'object' || !KINDS.includes(raw.kind)) return null;
  const m = String(raw.time || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const time = `${m[1].padStart(2, '0')}:${m[2]}`;
  if (raw.kind === 'weekly') {
    const day = Number(raw.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    return { kind: 'weekly', time, day };
  }
  return { kind: raw.kind, time };
}

// The first moment after `from` (ms) that the schedule fires.
export function nextRun(schedule, from = Date.now()) {
  const [h, min] = schedule.time.split(':').map(Number);
  const at = new Date(from);
  at.setSeconds(0, 0);
  at.setHours(h, min);
  if (at.getTime() <= from) at.setDate(at.getDate() + 1);
  for (let i = 0; i < 8; i++) {
    const day = at.getDay();
    if (schedule.kind === 'daily' || (schedule.kind === 'weekdays' && day >= 1 && day <= 5) || (schedule.kind === 'weekly' && day === schedule.day)) break;
    at.setDate(at.getDate() + 1);
    at.setHours(h, min); // keep the clock time across daylight-saving changes
  }
  return at.getTime();
}

export function isRecurring(task) {
  return task.repeatMinutes > 0 || Boolean(task.schedule);
}

// When a recurring task runs next after finishing at `from`.
export function nextOccurrence(task, from = Date.now()) {
  if (task.schedule) return nextRun(task.schedule, from);
  return from + task.repeatMinutes * 60_000;
}
