import crypto from 'node:crypto';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './safefile.js';

// Alerts (Server › Overview › 🚨 Alerts): the server watches itself and says
// so when something needs a person, instead of waiting to be looked at:
//
//   cpu      the processor stayed above its limit for some minutes
//   mem      the memory did
//   disk     a disk Agent HQ uses (its data, the models) is nearly full
//   temp     the hottest sensor or graphics card stayed too hot
//   helper   a helper PC of ⚡ Power went offline (from pool.js's events)
//   signins  many failed sign-ins in the last 15 minutes (from access.js)
//
// Each alert is in the list (newest first) with when it began and ended; it
// ends by itself once things are back to normal (a helper: when it's back).
// A new one goes to the phone when notifications are set up, once (not
// again every minute while it lasts), and into the audit log.
//
// The readings come from monitor.js every 30 seconds (observe()); a limit
// counts as crossed only when every reading of the last `minutes` was above
// it, so a short peak (a model loading) doesn't wake anyone.
//
// data/alerts.json: { settings: { on, notify, cpu, mem, disk, temp, minutes,
// failures }, list: [{ id, kind, subject, level, vars, at, endedAt }] }

export const ALERT_DEFAULTS = { on: true, notify: true, cpu: 95, mem: 92, disk: 92, temp: 85, minutes: 5, failures: 20 };
const LIMITS = { cpu: [50, 100], mem: [50, 100], disk: [50, 100], temp: [50, 110], minutes: [1, 60], failures: [3, 1000] };
const KEEP = 100; // alerts kept in the list
const WINDOW_MS = 60 * 60_000; // readings kept (the longest `minutes`)
const EVERY_MS = 30_000;

export class Alerts {
  // send(title, text): a phone notification (index.js, only when they're set up)
  // disks(): [{ labels, total, free }] (monitor.disks); failures(): failed sign-ins in the last 15 minutes
  constructor({ dataDir, send = () => {}, audit = () => {}, disks = () => [], failures = () => 0, words = (k) => k }) {
    this.file = path.join(dataDir, 'alerts.json');
    this.send = send;
    this.audit = audit;
    this.disks = disks;
    this.failures = failures;
    this.words = words; // (key, vars) → the notification's text in the PC's language
    const saved = readJsonFile(this.file)?.data || {};
    this.settings = clean({ ...ALERT_DEFAULTS, ...(saved.settings || {}) });
    this.list = Array.isArray(saved.list) ? saved.list.filter((a) => a?.id && a.kind).slice(0, KEEP) : [];
    this.readings = []; // { at, cpu, mem (%), temp }
  }

  start(monitor) {
    this.timer = setInterval(() => {
      try {
        if (monitor.last) this.observe(monitor.last);
      } catch {
        // (a reading that couldn't be read: the next one)
      }
    }, EVERY_MS);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }

  save() {
    writeJsonFile(this.file, JSON.stringify({ settings: this.settings, list: this.list.slice(0, KEEP) }, null, 2));
  }

  setSettings(patch = {}) {
    this.settings = clean({ ...this.settings, ...patch });
    // (switched off: what is open now ends)
    if (!this.settings.on) for (const a of this.active()) a.endedAt = Date.now();
    this.save();
    return this.view();
  }

  // open and not dismissed (a dismissed one stays open underneath, so the
  // same trouble doesn't ring again every 30 seconds; it ends when it's over)
  active() {
    return this.list.filter((a) => !a.endedAt && !a.hidden);
  }

  view() {
    return { settings: this.settings, active: this.active(), list: this.list.filter((a) => !a.hidden).slice(0, 50) };
  }

  // One reading from monitor.js (a sample: cpu %, mem { total, used }, gpus [{ temp }], temp).
  observe(s, at = s.at || Date.now()) {
    const memPct = s.mem?.total ? (s.mem.used / s.mem.total) * 100 : null;
    const hottest = Math.max(...[s.temp, ...(s.gpus || []).map((g) => g.temp)].filter((v) => Number.isFinite(v)), -Infinity);
    this.readings.push({ at, cpu: s.cpu, mem: memPct, temp: Number.isFinite(hottest) ? hottest : null });
    this.readings = this.readings.filter((r) => at - r.at <= WINDOW_MS);
    if (!this.settings.on) return;
    const st = this.settings;
    // above the limit for the whole of the last `minutes` (and readings for most of it)
    const span = st.minutes * 60_000;
    const recent = this.readings.filter((r) => at - r.at <= span);
    const enough = recent.length >= Math.max(2, Math.floor(span / EVERY_MS) - 1) && at - recent[0].at >= span - EVERY_MS * 1.5;
    const over = (k, limit) => enough && recent.every((r) => r[k] !== null && r[k] >= limit);
    const under = (k, limit) => recent.length && recent.slice(-2).every((r) => r[k] === null || r[k] < limit - 3);
    const round = (v) => Math.round(v);
    for (const [k, limit] of [['cpu', st.cpu], ['mem', st.mem], ['temp', st.temp]]) {
      if (over(k, limit)) this.raise(k, '', { value: round(recent.at(-1)[k]), limit, minutes: st.minutes }, k === 'temp' ? 'bad' : 'warn');
      else if (under(k, limit)) this.end(k, '');
    }
    // the disks: now (a disk doesn't empty itself in a minute)
    for (const d of this.disks()) {
      if (!d.total) continue;
      const pct = ((d.total - d.free) / d.total) * 100;
      const subject = d.labels.join('+');
      if (pct >= st.disk) this.raise('disk', subject, { value: round(pct), limit: st.disk, free: d.free, disk: subject }, pct >= 98 ? 'bad' : 'warn');
      else if (pct < st.disk - 2) this.end('disk', subject);
    }
    // failed sign-ins
    const fails = Number(this.failures()) || 0;
    if (fails >= st.failures) this.raise('signins', '', { count: fails, limit: st.failures }, 'warn');
    else if (fails < st.failures / 2) this.end('signins', '');
  }

  // ⚡ Power's events: a helper went away, or came back.
  helper(e) {
    if (!this.settings.on) return;
    if (e.type === 'offline') this.raise('helper', e.id, { name: e.name, why: e.why || '' }, 'warn');
    else this.end('helper', e.id);
  }

  raise(kind, subject, vars, level = 'warn') {
    const open = this.list.find((a) => a.kind === kind && a.subject === subject && !a.endedAt);
    if (open) {
      open.vars = vars; // (the newest value)
      return open;
    }
    const a = { id: crypto.randomBytes(5).toString('base64url'), kind, subject, level, vars, at: Date.now(), endedAt: 0 };
    this.list.unshift(a);
    this.list.length = Math.min(this.list.length, KEEP);
    this.save();
    this.audit({ event: 'alert', detail: `${kind}${subject ? ` ${subject}` : ''}: ${JSON.stringify(vars)}` });
    if (this.settings.notify) this.send(`🚨 ${this.words(`alert.${kind}.title`, vars)}`, this.words(`alert.${kind}.text`, vars));
    return a;
  }

  end(kind, subject) {
    const open = this.list.find((a) => a.kind === kind && a.subject === subject && !a.endedAt);
    if (!open) return null;
    open.endedAt = Date.now();
    // (dismissed while open: nobody needs to see it end)
    if (open.hidden) this.list = this.list.filter((a) => a !== open);
    this.save();
    return open;
  }

  // The admin saw it: an ended one leaves the list; an open one is hidden
  // until it ends (see active()). '*' clears every ended one.
  dismiss(id) {
    let n = 0;
    if (id === '*') {
      const before = this.list.length;
      this.list = this.list.filter((a) => !a.endedAt);
      n = before - this.list.length;
    } else {
      const a = this.list.find((x) => x.id === id && !x.hidden);
      if (a && !a.endedAt) a.hidden = true;
      else if (a) this.list = this.list.filter((x) => x !== a);
      n = a ? 1 : 0;
    }
    if (n) this.save();
    return n;
  }
}

function clean(s) {
  const out = { on: s.on !== false, notify: s.notify !== false };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = Number(s[k]);
    out[k] = Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : ALERT_DEFAULTS[k];
  }
  return out;
}
