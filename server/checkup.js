// The security check-up (Server › Security › 🛡️ Check-up, `agent server
// checkup`): this server's settings read the way an attacker would, each one
// with what it means and, where one click can mend it, a fix. Nothing here
// changes anything by itself: index.js runs a fix only when an admin asks.
//
// checkup(state) takes a snapshot of how the server is set up (index.js
// gathers it) and gives { score (0–100), grade, items: [{ id, level, vars,
// fix, tab }] }:
//   level  'ok' (fine), 'info' (worth knowing), 'warn' (should change),
//          'bad' (an open door)
//   fix    an action POST /api/server/checkup/fix { id } can take, or ''
//   tab    the Server page's tab where it's set by hand
// Its words are in the locales: checkup.<id>.<level> and checkup.<id>.<level>Hint.

const DAY = 86400_000;
const PENALTY = { bad: 25, warn: 8, info: 0, ok: 0 };
export const FIXES = ['https-on', 'https-only', 'allow-lan', 'remote-admin-off', 'metrics-private', 'notify-logins', 'cors-off'];

export function checkup(s, at = Date.now()) {
  const items = [];
  const add = (id, level, { vars = {}, fix = '', tab = '' } = {}) => items.push({ id, level, vars, fix: level === 'ok' ? '' : fix, tab });
  const open = Boolean(s.lan);

  // who can reach it at all
  add('open', open ? 'info' : 'ok', { tab: 'access', vars: { port: s.port } });

  // encryption on the network
  if (open) {
    if (!s.https?.running) add('https', 'bad', { fix: 'https-on', tab: 'access' });
    else if (!s.https.only) add('https', 'warn', { fix: 'https-only', tab: 'access', vars: { port: s.https.port } });
    else add('https', 'ok', { tab: 'access', vars: { port: s.https.port } });
  }

  // which addresses may connect
  if (open) add('allow', s.allow?.length ? 'ok' : 'warn', { fix: 'allow-lan', tab: 'security', vars: { n: s.allow?.length || 0 } });

  // people: their own accounts, and the second step for admins
  const people = (s.users || []).filter((u) => !u.disabled);
  if (open) add('accounts', people.length ? 'ok' : 'warn', { tab: 'people', vars: { n: people.length } });
  const admins = people.filter((u) => u.role === 'admin');
  const weak = admins.filter((u) => !u.twoStep);
  if (admins.length) add('twoStep', weak.length ? (open ? 'warn' : 'info') : 'ok', { tab: 'people', vars: { names: weak.map((u) => u.name).join(', '), n: weak.length } });

  // commands from elsewhere (Terminal, Claude Code, apps)
  add('remoteAdmin', s.remoteAdmin ? (open ? 'warn' : 'info') : 'ok', { fix: 'remote-admin-off', tab: 'security' });

  // /metrics without a key
  if (open) add('metrics', s.metricsPublic ? 'warn' : 'ok', { fix: 'metrics-private', tab: 'security' });

  // being told about sign-ins
  if (!s.notifyUrl) add('notify', open ? 'info' : 'ok', { tab: 'security' });
  else add('notify', s.notifyLogins ? 'ok' : 'warn', { fix: 'notify-logins', tab: 'security' });

  // API keys: admin keys, keys that never end and nobody used for 90 days
  const keys = (s.keys || []).filter((k) => !k.expired);
  const strong = keys.filter((k) => k.role === 'admin');
  const stale = keys.filter((k) => !k.expiresAt && at - (k.lastUsedAt || k.createdAt || at) > 90 * DAY);
  if (keys.length) {
    add('keys', strong.length || stale.length ? 'warn' : 'ok', { tab: 'keys', vars: { admin: strong.map((k) => k.name).join(', '), stale: stale.map((k) => k.name).join(', '), nAdmin: strong.length, nStale: stale.length } });
  }

  // the model API from other websites
  if (open && s.gateway?.on && s.gateway.cors) add('cors', 'info', { fix: 'cors-off', tab: 'gateway' });

  // failed sign-ins today, and who waits now
  const fails = Number(s.failures24h) || 0;
  add('failures', fails >= 50 ? 'warn' : fails ? 'info' : 'ok', { tab: 'security', vars: { n: fails, locked: s.lockouts || 0 } });

  // ⚡ Power: helpers over plain HTTP
  if (s.pool?.on && s.pool.helpers > 0) add('pool', s.https?.running ? 'ok' : 'warn', { fix: 'https-on', tab: 'power', vars: { n: s.pool.helpers } });

  // invite links still open
  const invites = s.invites || [];
  if (invites.length) add('invites', invites.some((i) => i.role === 'admin') ? 'warn' : 'info', { tab: 'people', vars: { n: invites.length } });

  // running as a service (it starts with the PC, and comes back after a crash)
  if (s.service) add('service', s.service.installed ? 'ok' : 'info', { tab: 'overview' });

  const score = Math.max(0, 100 - items.reduce((a, i) => a + PENALTY[i.level], 0));
  const order = { bad: 0, warn: 1, info: 2, ok: 3 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  return { score, grade: score >= 90 ? 'great' : score >= 70 ? 'good' : score >= 45 ? 'fair' : 'weak', items, at };
}
