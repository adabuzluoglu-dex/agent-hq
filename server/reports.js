// Brain 1's morning report: at the time the user chose, Brain 1 writes the
// full report (what got done, what's running, problems and their fixes,
// the money, next steps) in a chat of its own, "📰 Brain 1's reports", where
// it waits; with phone notifications on, its summary goes to the phone too.
// Once a day (or as soon as Agent HQ runs after the time, the same day).

import { sendNotification } from './notify.js';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function cleanReport(raw, before = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = before && typeof before === 'object' ? before : {};
  const time = String(r.time ?? b.time ?? '08:00').trim().padStart(5, '0');
  return {
    on: r.on === undefined ? Boolean(b.on) : r.on === true,
    time: TIME.test(time) ? time : '08:00',
    chatId: String(r.chatId ?? b.chatId ?? '').replace(/[^\w-]/g, '').slice(0, 40),
    last: String(r.last ?? b.last ?? '').replace(/[^\d-]/g, '').slice(0, 10),
  };
}

// Whether today's report is due now (local time).
export function reportDue(s, now = new Date()) {
  if (!s?.on || !TIME.test(s.time || '')) return false;
  const today = now.toLocaleDateString('sv');
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return s.last !== today && hm >= s.time;
}

// The report's first lines for the phone: its summary, without Markdown.
export function reportSummary(text, max = 900) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\|/g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain.length > max ? `${plain.slice(0, max).replace(/\s+\S*$/, '')}…` : plain;
}

export class DailyReport {
  // chats: the Chat (chat.js); ready(): Brain 1 has a key; ask: the
  // question, in the user's language; title: the report chat's name.
  constructor({ config, chats, ready = () => true, ask = () => 'Give me a full report.', title = () => "📰 Brain 1's reports" }) {
    this.config = config;
    this.chats = chats;
    this.ready = ready;
    this.ask = ask;
    this.title = title;
    this.running = false;
  }

  settings() {
    return cleanReport(this.config.data.brain1Report);
  }

  save(patch) {
    this.config.update({ brain1Report: { ...this.settings(), ...patch } });
  }

  tick(now = new Date()) {
    if (this.running || !reportDue(this.settings(), now) || !this.ready()) return false;
    // (marked first: one try a day, even if Brain 1 can't be reached)
    this.save({ last: now.toLocaleDateString('sv') });
    this.run().catch((err) => console.warn(`Brain 1's report: ${err.message}`));
    return true;
  }

  // Now: the report chat (made again when it was deleted), the question, and
  // when the answer is written, its summary to the phone.
  async run() {
    this.running = true;
    try {
      let chatId = this.settings().chatId;
      if (!chatId || !this.chats.get(chatId)) {
        const chat = this.chats.create({ url: 'brain1', terminal: 'off', browser: false });
        this.chats.update(chat.id, { title: this.title() });
        chatId = chat.id;
        this.save({ chatId });
      }
      const sent = this.chats.send(chatId, { text: this.ask(), fromThisPc: false });
      const replyId = sent.messages.at(-1)?.id;
      const reply = await new Promise((resolve) => {
        const look = () => {
          const m = this.chats.get(chatId)?.messages.find((x) => x.id === replyId);
          if (!m || m.status !== 'streaming') {
            this.chats.off('chat', onChat);
            clearTimeout(timer);
            resolve(m || null);
          }
        };
        const onChat = (e) => {
          if (e.chatId === chatId) look();
        };
        const timer = setTimeout(() => {
          this.chats.off('chat', onChat);
          resolve(null);
        }, 30 * 60_000);
        timer.unref?.();
        this.chats.on('chat', onChat);
        look();
      });
      const text = (reply?.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
      // ticking "every morning" is the ask: it goes to the phone whenever
      // notifications are set up (the evening summary has its own switch)
      const { notifyUrl } = this.config.data;
      if (text && notifyUrl) {
        await sendNotification(notifyUrl, { event: 'daily', title: this.title(), text: reportSummary(text), task: null }).catch((err) => console.warn(`Notification failed: ${err.message}`));
      }
      return { chatId, reply };
    } finally {
      this.running = false;
    }
  }
}
