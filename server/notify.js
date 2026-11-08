// Sends a short message to the user's phone or chat app when a task finishes,
// fails, or an agent asks a question. One URL in Settings; the format is
// picked from the address:
//   Discord   https://discord.com/api/webhooks/…            {"content": …}
//   Slack     https://hooks.slack.com/services/…            {"text": …}
//   Telegram  https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>
//   ntfy      https://ntfy.sh/<topic> (or your own ntfy.* server)
//   anything else: JSON {event, title, text, task}
import fs from 'node:fs';

const TIMEOUT_MS = 10_000;

// Task errors are stored as keys (err.credit…); a phone message gets the
// sentence the interface would show.
let english = null;
function errorText(key) {
  if (!english) {
    try {
      english = JSON.parse(fs.readFileSync(new URL('../public/locales/en.json', import.meta.url), 'utf8'));
    } catch {
      english = {};
    }
  }
  return english[key] || key;
}

function format(url, { event, title, text, task }) {
  const host = url.hostname;
  const message = `${title}\n${text}`.trim();
  if (/(^|\.)discord(app)?\.com$/.test(host)) return { body: JSON.stringify({ content: message.slice(0, 1900) }), type: 'application/json' };
  if (host === 'hooks.slack.com') return { body: JSON.stringify({ text: message.slice(0, 3500) }), type: 'application/json' };
  if (host === 'api.telegram.org') {
    const chatId = url.searchParams.get('chat_id');
    return { body: JSON.stringify({ ...(chatId ? { chat_id: chatId } : {}), text: message.slice(0, 3500) }), type: 'application/json' };
  }
  if (/(^|\.)ntfy\./.test(host)) {
    // ntfy's JSON publishing (to the server root) keeps titles in any language intact
    const topic = url.pathname.split('/').filter(Boolean).pop() || 'agent-hq';
    return {
      to: `${url.origin}/`,
      body: JSON.stringify({ topic, title: title.slice(0, 200), message: text.slice(0, 3500) || title, tags: [{ failed: 'warning', question: 'question', daily: 'bar_chart' }[event] || 'white_check_mark'] }),
      type: 'application/json',
    };
  }
  return { body: JSON.stringify({ event, title, text, task }), type: 'application/json' };
}

export async function sendNotification(rawUrl, message) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('notify.badUrl');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('notify.badUrl');
  const { to = url, body, type } = format(url, message);
  const res = await fetch(to, { method: 'POST', headers: { 'Content-Type': type }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

// The message for a task event; `name` is the agent's display name.
export function taskMessage(event, task, name) {
  const prompt = task.prompt.replace(/\s+/g, ' ').slice(0, 120);
  const result = task.result.replace(/[#*`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const info = { id: task.id, agentId: task.agentId, prompt: task.prompt.slice(0, 2000), status: task.status };
  if (event === 'done') {
    const d = task.digest;
    const steps = d?.steps?.length ? `\n\nNext steps:\n${d.steps.slice(0, 5).map((x, i) => `${i + 1}. ${x}`).join('\n')}` : '';
    return {
      event,
      title: `✅ ${name} finished: ${(d?.title || prompt).slice(0, 120)}`,
      text: (d?.summary || result) + steps,
      task: { ...info, title: d?.title || '', summary: d?.summary || '', steps: d?.steps || [], files: task.files || [], result: task.result.slice(0, 8000) },
    };
  }
  if (event === 'failed') return { event, title: `⚠️ ${name} couldn't finish: ${prompt}`, text: errorText(task.error), task: info };
  return { event, title: `❓ ${name} needs your answer`, text: `${task.question?.text || ''}\n\n(Task: ${prompt}) Answer in Agent HQ.`, task: info };
}

const amount = (v, cur) => `${(Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;

// The summary of the day (Settings → notifications → daily summary).
// day: { date, done, failed, cost, results: [{ title, name }], unread,
// questions, earned: { CUR: { today, month } }, goal (goalProgress), paused }
export function dailyMessage(day) {
  const lines = [`✅ ${day.done} task${day.done === 1 ? '' : 's'} done${day.failed ? ` · ⚠️ ${day.failed} failed` : ''}`];
  if (day.results.length) {
    lines.push('', `Finished today:`, ...day.results.slice(0, 5).map((r) => `• ${r.title.slice(0, 100)} (${r.name})`));
    if (day.results.length > 5) lines.push(`• …and ${day.results.length - 5} more`);
  }
  if (day.unread) lines.push('', `📬 ${day.unread} result${day.unread === 1 ? '' : 's'} you haven't opened yet`);
  if (day.questions) lines.push(`❓ ${day.questions} question${day.questions === 1 ? '' : 's'} waiting for your answer`);
  const earned = Object.entries(day.earned || {}).filter(([, v]) => v.today || v.month);
  if (earned.length) {
    lines.push('', `💵 Earned today: ${earned.map(([c, v]) => amount(v.today, c)).join(' + ')} · this month: ${earned.map(([c, v]) => amount(v.month, c)).join(' + ')}`);
  }
  const g = day.goal;
  if (g) lines.push(g.reached ? `🎯 Monthly goal reached: ${amount(g.earned, g.currency)} of ${amount(g.amount, g.currency)}` : `🎯 Goal: ${amount(g.earned, g.currency)} of ${amount(g.amount, g.currency)} (${g.pct}%), about ${amount(g.perDay, g.currency)} a day to go`);
  if (day.cost) lines.push(`🪙 AI cost today: $${day.cost.toFixed(2)}`);
  if (day.paused) lines.push('', '⏸️ The team is paused.');
  return { event: 'daily', title: `📊 Agent HQ: your day (${day.date})`, text: lines.join('\n'), task: null };
}
