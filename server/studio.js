// The Money engine's studio: short vertical videos (Instagram Reels, TikTok,
// YouTube Shorts) made, posted and followed by the team.
//
// A channel is one of the user's accounts (signed in on the Accounts page)
// with what it's about: the niche, the audience, the language, the style,
// how long, how often. For a video the studio:
//
//   1. writes it: the channel's brain (the local AI, Claude or Gemini)
//      writes the title, the hook, 4-7 scenes (the words on screen, what
//      the voice says, a picture prompt), the caption and the tags, knowing
//      what did well and badly before;
//   2. makes it: a picture for each scene (Gemini, the image AI on this PC,
//      or a designed card), a Veo clip to open with if asked, a voice
//      (Gemini's, or the PC's own), the words drawn over each scene by
//      Chrome, and ffmpeg putting it together (media.js) as a 1080×1920 MP4;
//   3. posts it: an agent opens the platform in Chrome (the user's account),
//      uploads the file, writes the caption and shares it, then tells the
//      studio the post's link (studio_posted). A video the user approved, or
//      any video of a channel set to post by itself, is shared without
//      asking again; nothing else on the site is;
//   4. follows it: a day, three days and a week later an agent reads its
//      numbers (studio_stats), and the next videos are written knowing which
//      did best.
//
// Autopilot (per channel): it keeps two videos ready and posts on its days
// and times, at most once a day per channel.

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { geminiAllModels, geminiImage, geminiSpeech, geminiVideo, mediaModels, GEMINI_VOICES } from './gemini.js';
import { jsonIn } from './coach.js';
import { MediaError, composeVideo, coverOf, findFfmpeg, installFfmpeg, mediaSeconds, run, speakLocal, systemVoice, VIDEO_H, VIDEO_W } from './media.js';

export const PLATFORMS = {
  instagram: { name: 'Instagram', icon: '📸', site: 'instagram', host: 'instagram.com', start: 'https://www.instagram.com/', maxSeconds: 90 },
  tiktok: { name: 'TikTok', icon: '🎵', site: 'tiktok', host: 'tiktok.com', start: 'https://www.tiktok.com/upload', maxSeconds: 180 },
  youtube: { name: 'YouTube Shorts', icon: '▶️', site: 'youtube', host: 'youtube.com', start: 'https://www.youtube.com/upload', maxSeconds: 60 },
};
export const STYLES = ['tips', 'facts', 'story', 'howto', 'product', 'quotes', 'news'];
export const VISUALS = ['auto', 'gemini', 'local', 'veo', 'cards'];
export const VOICES = ['auto', 'gemini', 'system', 'none'];
export const LENGTHS = [15, 30, 45, 60];
const BRAINS = ['', 'local', 'claude', 'gemini'];
const FINISHED = ['posted', 'failed', 'rejected'];
const MAX_VIDEOS = 300;
const KEEP_READY = 2; // videos an autopilot channel keeps ready
const MAKE_PER_DAY = 4; // videos an autopilot channel makes a day at most
const CHECK_AFTER = [24, 72, 168].map((h) => h * 3_600_000); // the numbers, after a day, three days, a week
const RETRY_AFTER = 4 * 3_600_000; // a post that didn't happen: tried again by the autopilot after this
const MAX_TOPICS = 30; // a channel's topic list
const FIND_TOPICS_EVERY = 7 * 86_400_000; // an autopilot channel looks for new topics once a week (when it has few)
const POST_TRIES = 3;
const ACCENTS = ['#ff5a5f', '#7c5cff', '#00b894', '#fd9644', '#0984e3', '#e84393', '#f7b731'];

const id = () => crypto.randomBytes(6).toString('hex');
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const today = () => new Date().toLocaleDateString('sv');
const yes = (v) => v === true || v === 'true' || v === 'on';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class StudioError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = String(detail || '').slice(0, 300);
  }
}

// ---------- a channel ----------

export function cleanChannel(raw, before = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = before && typeof before === 'object' ? before : {};
  const pick = (k) => (k in r ? r[k] : b[k]);
  const platform = PLATFORMS[pick('platform')] ? pick('platform') : 'instagram';
  const times = (Array.isArray(pick('times')) ? pick('times') : String(pick('times') || '').split(/[,\s]+/)).map((t) => String(t).trim()).filter((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t)).map((t) => t.padStart(5, '0')).slice(0, 4);
  return {
    id: b.id || id(),
    platform,
    name: clip(pick('name'), 60) || PLATFORMS[platform].name,
    niche: clip(pick('niche'), 300),
    audience: clip(pick('audience'), 200),
    language: clip(pick('language'), 30),
    style: STYLES.includes(pick('style')) ? pick('style') : 'tips',
    tone: clip(pick('tone'), 100),
    seconds: LENGTHS.includes(Number(pick('seconds'))) ? Number(pick('seconds')) : 30,
    voice: VOICES.includes(pick('voice')) ? pick('voice') : 'auto',
    voiceName: GEMINI_VOICES.includes(pick('voiceName')) ? pick('voiceName') : 'Kore',
    visuals: VISUALS.includes(pick('visuals')) ? pick('visuals') : 'auto',
    brain: BRAINS.includes(pick('brain')) ? pick('brain') : '',
    agentId: /^[a-z]{2,12}$/.test(String(pick('agentId') || '')) ? pick('agentId') : 'echo',
    perWeek: Math.max(0, Math.min(21, Math.round(Number(pick('perWeek') ?? 3)) || 0)),
    times: times.length ? times : ['18:00'],
    cta: clip(pick('cta'), 150),
    hashtags: clip(pick('hashtags'), 200),
    accent: /^#[0-9a-f]{6}$/i.test(String(pick('accent') || '')) ? pick('accent') : ACCENTS[Math.floor(Math.random() * ACCENTS.length)],
    autopilot: yes(pick('autopilot')),
    autoPost: yes(pick('autoPost')),
    on: pick('on') === undefined ? true : yes(pick('on')),
    // the next videos' topics, in order: the user's, and what the channel's agent found (studio_topics)
    topics: cleanTopics(pick('topics')),
    topicsAt: Number(b.topicsAt) || 0, // when the agent last looked for topics
    createdAt: b.createdAt || Date.now(),
  };
}

// A channel's topic list: short lines, no repeats, at most 30.
export function cleanTopics(raw) {
  const list = (Array.isArray(raw) ? raw : String(raw || '').split('\n')).map((x) => clip(x, 200)).filter(Boolean);
  return [...new Set(list)].slice(0, MAX_TOPICS);
}

// A video's score from its newest numbers: views, and what people did with it.
export function scoreOf(v) {
  const s = v.stats?.at(-1);
  if (!s) return null;
  return Math.round((s.views || 0) + 5 * (s.likes || 0) + 12 * (s.comments || 0) + 15 * (s.shares || 0) + 10 * (s.saves || 0));
}

// What a site shows, as a number: "1.2K" and "1,2 B" (Turkish "bin") -> 1200,
// "3,4 Mn" -> 3400000, "1,234" and "1.234" (thousands) -> 1234. ("B" is the
// Turkish thousand, as Instagram and YouTube show it in Turkish; a new
// channel's video won't have billions.)
const UNITS = [
  [/^(bn|mr|mlr|milyar|billion)\.?(?!\p{L})/iu, 1e9],
  [/^(m|mn|mio|million|milyon)\.?(?!\p{L})/iu, 1e6],
  [/^(k|b|bin|tsd|thousand)\.?(?!\p{L})/iu, 1e3],
];
export function countOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  const m = String(v ?? '').trim().match(/^(\d[\d.,\s\u00a0\u202f]*)(.*)$/);
  if (!m) return null;
  const unit = UNITS.find(([re]) => re.test(m[2]))?.[1] || 0;
  let num = m[1].replace(/[\s\u00a0\u202f]/g, '').replace(/[.,]$/, '');
  const dot = num.lastIndexOf('.');
  const comma = num.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    // both: the last one is the decimal point
    const [thou, dec] = dot > comma ? [',', '.'] : ['.', ','];
    num = num.split(thou).join('').replace(dec, '.');
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? '.' : ',';
    num = !unit && new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(num) ? num.split(sep).join('') : num.replace(sep, '.');
  }
  const n = Number(num) * (unit || 1);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

// The scenes as the studio uses them (whatever the brain wrote).
export function cleanScript(data, { seconds = 30 } = {}) {
  const scenes = (Array.isArray(data?.scenes) ? data.scenes : [])
    .map((s) => ({ text: clip(s?.text || s?.onScreen || s?.caption, 90), say: clip(s?.say || s?.voice || s?.narration || s?.text, 400), visual: clip(s?.visual || s?.image || s?.picture, 600), seconds: Math.max(2, Math.min(10, Number(s?.seconds) || 4)) }))
    .filter((s) => s.text || s.say)
    .slice(0, 8);
  if (scenes.length < 2) return null;
  const tags = (Array.isArray(data.hashtags) ? data.hashtags : String(data.hashtags || '').split(/[\s,]+/)).map((t) => String(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean).slice(0, 10);
  // the length asked for: the scenes' seconds scaled to it (the voice decides in the end)
  const total = scenes.reduce((n, s) => n + s.seconds, 0);
  const k = seconds / total;
  for (const s of scenes) s.seconds = Math.max(2, Math.min(10, Math.round(s.seconds * k * 10) / 10));
  return { title: clip(data.title, 120) || clip(scenes[0].text, 80), hook: clip(data.hook, 160) || scenes[0].text, scenes, caption: String(data.caption || '').trim().slice(0, 2000), hashtags: tags, cta: clip(data.cta, 150) };
}

// ---------- the words over a scene, and a card when there's no picture ----------

// "*key* words" -> the starred words highlighted
const marked = (text, accent) => esc(text).replace(/\*([^*]+)\*/g, `<mark style="background:${accent}">$1</mark>`);

export function overlayHtml({ text, index, count, accent, handle = '', hook = false }) {
  const size = hook ? (text.length > 40 ? 84 : 104) : text.length > 50 ? 68 : 80;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${VIDEO_W}px;height:${VIDEO_H}px;background:transparent;overflow:hidden}
body{font-family:"Segoe UI","Helvetica Neue",Arial,"Noto Sans","Noto Color Emoji",sans-serif}
.cap{position:absolute;left:70px;right:70px;${hook ? 'top:36%' : 'top:60%'};text-align:center;color:#fff;font-weight:900;font-size:${size}px;line-height:1.12;letter-spacing:-0.5px;
text-shadow:0 6px 24px rgba(0,0,0,.7),0 0 3px rgba(0,0,0,.9);-webkit-text-stroke:2px rgba(0,0,0,.35);paint-order:stroke fill}
mark{color:#111;padding:0 .14em;border-radius:.16em;text-shadow:none;-webkit-text-stroke:0;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.bar{position:absolute;top:56px;left:70px;right:70px;display:flex;gap:10px}
.bar i{flex:1;height:8px;border-radius:4px;background:rgba(255,255,255,.35)}
.bar i.on{background:#fff}
.tag{position:absolute;bottom:150px;left:0;right:0;text-align:center;color:rgba(255,255,255,.92);font:700 36px "Segoe UI",Arial,sans-serif;text-shadow:0 3px 12px rgba(0,0,0,.7)}
</style></head><body>
<div class="bar">${Array.from({ length: count }, (_, i) => `<i class="${i <= index ? 'on' : ''}"></i>`).join('')}</div>
<div class="cap">${marked(text, accent)}</div>
${handle ? `<div class="tag">${esc(handle)}</div>` : ''}
</body></html>`;
}

export function cardHtml({ accent, index, emoji = '' }) {
  const turn = (index * 47) % 360;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${VIDEO_W}px;height:${VIDEO_H}px;overflow:hidden}
body{background:radial-gradient(circle at ${20 + ((index * 23) % 60)}% ${15 + ((index * 31) % 50)}%, ${accent} 0%, transparent 55%), linear-gradient(${150 + turn}deg, #0f1020 0%, #1d1b3a 45%, ${accent}66 100%)}
.dots{position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.08) 2px,transparent 2px);background-size:46px 46px}
.big{position:absolute;left:0;right:0;top:12%;text-align:center;font-size:260px;opacity:.9}
</style></head><body><div class="dots"></div>${emoji ? `<div class="big">${esc(emoji)}</div>` : ''}</body></html>`;
}

// ---------- the studio ----------

export class Studio extends EventEmitter {
  // runtime: the team (tasks, brains); browser: Chrome (words over scenes,
  // posting); images: the image AI on this PC; coach: the Gemini key and its
  // model list; accounts: who's signed in where.
  constructor({ dataDir, config, runtime, coach, browser = null, images = null, accounts = null, env = process.env }) {
    super();
    this.dataDir = dataDir;
    this.dir = path.join(dataDir, 'studio');
    this.dataFile = path.join(dataDir, 'studio.json');
    this.config = config;
    this.runtime = runtime;
    this.coach = coach;
    this.browser = browser;
    this.images = images;
    this.accounts = accounts;
    this.env = env;
    this.data = { channels: [], videos: [], made: {} };
    this.ffmpeg = null; // { path, version, h264 }
    this.ffmpegChecked = 0;
    this.installing = null; // { progress, line, error }
    this.queue = Promise.resolve();
    this.working = ''; // the video being made now
    this.media = null; // Gemini's media models { image, speech, video }
    this.voiceHere = '';
    this.veoPollMs = 10_000; // how often Veo is asked whether its clip is ready
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      this.data.channels = (Array.isArray(raw.channels) ? raw.channels : []).map((c) => cleanChannel(c, c));
      this.data.videos = Array.isArray(raw.videos) ? raw.videos : [];
      this.data.made = raw.made && typeof raw.made === 'object' ? raw.made : {};
      // work that stopped when Agent HQ did: tried again / waits again
      for (const v of this.data.videos) {
        if (v.status === 'writing' || v.status === 'making') {
          v.status = 'failed';
          v.error = 'studio.stopped';
        }
      }
    } catch {
      // a first start
    }
  }

  save() {
    if (this.data.videos.length > MAX_VIDEOS) {
      const keep = new Set(this.data.videos.filter((v) => !FINISHED.includes(v.status)).map((v) => v.id));
      const drop = this.data.videos.filter((v) => !keep.has(v.id)).sort((a, b) => a.createdAt - b.createdAt).slice(0, this.data.videos.length - MAX_VIDEOS);
      for (const v of drop) this.removeFiles(v.id);
      const gone = new Set(drop.map((v) => v.id));
      this.data.videos = this.data.videos.filter((v) => !gone.has(v.id));
    }
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = `${this.dataFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.dataFile);
  }

  changed() {
    this.save();
    this.emit('changed');
  }

  channel(cid) {
    return this.data.channels.find((c) => c.id === cid) || null;
  }

  // Where a platform's posting starts, and its address (HQ_STUDIO_START: a
  // page of the checks' own instead, to test posting without a real site).
  startOf(platform) {
    return this.env.HQ_STUDIO_START || PLATFORMS[platform].start;
  }

  hostOf(platform) {
    if (this.env.HQ_STUDIO_START) return new URL(this.env.HQ_STUDIO_START).hostname;
    return PLATFORMS[platform].host;
  }

  video(vid) {
    return this.data.videos.find((v) => v.id === vid) || null;
  }

  videoDir(vid) {
    return path.join(this.dir, 'videos', String(vid).replace(/[^\w-]/g, ''));
  }

  removeFiles(vid) {
    fs.rmSync(this.videoDir(vid), { recursive: true, force: true });
  }

  note(v, text) {
    (v.log ||= []).push({ t: Date.now(), text: clip(text, 300) });
    if (v.log.length > 40) v.log.splice(0, v.log.length - 40);
  }

  // ---------- what's here ----------

  async tools({ fresh = false } = {}) {
    if (fresh || !this.ffmpegChecked || (!this.ffmpeg && Date.now() - this.ffmpegChecked > 60_000)) {
      this.ffmpeg = await findFfmpeg({ dataDir: this.dataDir, env: this.env });
      this.ffmpegChecked = Date.now();
      this.voiceHere = await systemVoice().catch(() => '');
    }
    return this.ffmpeg;
  }

  geminiKey() {
    return this.config.data.coachGeminiKey || '';
  }

  // Gemini's newest model of each kind for the key (asked once an hour)
  async geminiMedia() {
    if (!this.geminiKey()) return null;
    if (this.media && this.media.key === this.geminiKey() && Date.now() - this.media.at < 3_600_000) return this.media;
    const models = await geminiAllModels({ apiKey: this.geminiKey(), baseURL: this.coach?.urls?.gemini || '' });
    this.media = { ...mediaModels(models), key: this.geminiKey(), at: Date.now() };
    return this.media;
  }

  signedIn(platform) {
    const site = this.accounts?.view().sites.find((s) => s.id === PLATFORMS[platform]?.site);
    return site ? { on: site.on, allowed: site.allowed } : { on: null, allowed: true };
  }

  view() {
    const videos = [...this.data.videos].sort((a, b) => b.createdAt - a.createdAt).slice(0, 80).map((v) => ({ ...v, log: (v.log || []).slice(-8), score: scoreOf(v) }));
    return {
      channels: this.data.channels.map((c) => ({ ...c, account: this.signedIn(c.platform), counts: this.counts(c.id), findingTopics: this.findingTopics(c.id) })),
      videos,
      ffmpeg: this.ffmpeg ? { found: true, version: this.ffmpeg.version, h264: this.ffmpeg.h264 } : { found: false },
      installing: this.installing,
      working: this.working,
      voice: { gemini: Boolean(this.geminiKey()), system: this.voiceHere },
      pictures: { gemini: Boolean(this.geminiKey()), local: Boolean(this.images?.ready) },
      media: this.media ? { image: this.media.image, speech: this.media.speech, video: this.media.video } : null,
      browser: Boolean(this.browser?.found().length),
      best: this.lessons(),
      platforms: PLATFORMS,
    };
  }

  counts(cid) {
    const list = this.data.videos.filter((v) => v.channelId === cid);
    const week = Date.now() - 7 * 86_400_000;
    return {
      ready: list.filter((v) => v.status === 'ready' || v.status === 'approved').length,
      making: list.filter((v) => v.status === 'writing' || v.status === 'making').length,
      posted: list.filter((v) => v.status === 'posted').length,
      postedWeek: list.filter((v) => v.status === 'posted' && v.postedAt > week).length,
      views: list.reduce((n, v) => n + (v.stats?.at(-1)?.views || 0), 0),
    };
  }

  // What did best and worst, for the next scripts and for the screen.
  lessons(cid = '') {
    const scored = this.data.videos.filter((v) => (!cid || v.channelId === cid) && v.status === 'posted' && scoreOf(v) !== null).sort((a, b) => scoreOf(b) - scoreOf(a));
    const brief = (v) => ({ id: v.id, title: v.title, hook: v.hook, score: scoreOf(v), views: v.stats.at(-1).views || 0, likes: v.stats.at(-1).likes || 0, comments: v.stats.at(-1).comments || 0 });
    return { best: scored.slice(0, 3).map(brief), worst: scored.length > 3 ? scored.slice(-2).map(brief) : [] };
  }

  // For Brain 1 (hqinfo.js): the overview's lines, and the full picture.
  overviewText() {
    if (!this.data.channels.length) return '## Studio\nNo channels yet.';
    const lines = ['## Studio'];
    for (const c of this.data.channels) {
      const n = this.counts(c.id);
      lines.push(`- ${PLATFORMS[c.platform].name} "${c.name}"${c.on ? '' : ' (off)'}: ${n.ready} ready, ${n.making} being made, ${n.posted} posted (${n.postedWeek} this week), ${n.views} views${c.autopilot ? `; autopilot${c.autoPost ? ', posts by itself' : ''}` : ''}`);
    }
    const failed = this.data.videos.filter((v) => v.status === 'failed' && v.createdAt > Date.now() - 86_400_000);
    if (failed.length) lines.push(`Failed in the last 24 h: ${failed.map((v) => `"${v.title || v.id}" (${v.error})`).join('; ')}`);
    return lines.join('\n');
  }

  reportText() {
    const lines = [this.overviewText(), ''];
    for (const c of this.data.channels) {
      lines.push(`### ${PLATFORMS[c.platform].name} "${c.name}" (id ${c.id}): ${c.niche || 'no niche set'}; ${c.style}, ${c.seconds} s, ${c.perWeek} a week at ${c.times.join(', ')}; voice ${c.voice}, pictures ${c.visuals}; made by ${c.agentId}${c.brain ? ` on ${c.brain}` : ''}`);
      if (c.topics?.length) lines.push(`Next topics: ${c.topics.slice(0, 8).map((x) => `"${x}"`).join(', ')}${c.topics.length > 8 ? ` and ${c.topics.length - 8} more` : ''}`);
      const acc = this.signedIn(c.platform);
      lines.push(`Signed in to ${PLATFORMS[c.platform].name}: ${acc.on === true ? 'yes' : acc.on === false ? 'no' : 'not known'}${acc.allowed ? '' : ' (the team may not use it)'}`);
      for (const v of this.data.videos.filter((x) => x.channelId === c.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12)) {
        const s = v.stats?.at(-1);
        lines.push(`- ${v.id} "${v.title || '(being written)'}": ${v.status}${v.postedAt ? `, posted ${new Date(v.postedAt).toLocaleDateString('en-GB')}` : ''}${v.postUrl ? ` ${v.postUrl}` : ''}${s ? `, ${s.views || 0} views, ${s.likes || 0} likes, ${s.comments || 0} comments` : ''}${v.error ? `, error ${v.error}${v.detail ? ` (${v.detail})` : ''}` : ''}`);
      }
      const l = this.lessons(c.id);
      if (l.best.length) lines.push(`Best: ${l.best.map((b) => `"${b.title}" (${b.views} views)`).join(', ')}`);
    }
    return lines.join('\n');
  }

  // ---------- channels ----------

  addChannel(raw) {
    const c = cleanChannel(raw);
    this.data.channels.push(c);
    this.changed();
    return c;
  }

  updateChannel(cid, patch) {
    const i = this.data.channels.findIndex((c) => c.id === cid);
    if (i < 0) throw new StudioError('studio.noChannel');
    this.data.channels[i] = cleanChannel(patch, this.data.channels[i]);
    this.changed();
    return this.data.channels[i];
  }

  removeChannel(cid) {
    const before = this.data.channels.length;
    this.data.channels = this.data.channels.filter((c) => c.id !== cid);
    this.changed();
    return this.data.channels.length < before;
  }

  // ---------- one video, from idea to file ----------

  // A new video for a channel (topic: what it's about; '' = the next one of
  // the channel's topic list, else the brain picks).
  make(cid, { topic = '' } = {}) {
    const c = this.channel(cid);
    if (!c) throw new StudioError('studio.noChannel');
    let from = topic ? 'asked' : '';
    if (!topic && c.topics?.length) {
      topic = c.topics.shift();
      from = 'list';
    }
    const v = { id: id(), channelId: c.id, status: 'writing', topic: clip(topic, 300), title: '', hook: '', scenes: [], caption: '', hashtags: [], createdAt: Date.now(), log: [], stats: [], checks: [] };
    this.note(v, from === 'asked' ? `Asked for: ${topic}` : from === 'list' ? `From the topic list: ${topic}` : 'The channel picks the topic');
    this.data.videos.push(v);
    this.data.made[`${c.id}:${today()}`] = (this.data.made[`${c.id}:${today()}`] || 0) + 1;
    this.changed();
    this.queue = this.queue.then(() => this.build(v)).catch(() => {});
    return v;
  }

  // Remake: the same video, written and made again.
  remake(vid) {
    const old = this.video(vid);
    if (!old) throw new StudioError('studio.noVideo');
    if (old.status === 'writing' || old.status === 'making' || old.status === 'posting') throw new StudioError('studio.busy');
    return this.make(old.channelId, { topic: old.topic || old.title });
  }

  async build(v) {
    const c = this.channel(v.channelId);
    if (!c || !this.video(v.id)) return;
    this.working = v.id;
    try {
      v.status = 'writing';
      this.changed();
      const script = await this.write(v, c);
      Object.assign(v, script);
      this.note(v, `Written: "${v.title}" (${v.scenes.length} scenes)`);
      v.status = 'making';
      this.changed();
      await this.render(v, c);
      v.status = c.autoPost ? 'approved' : 'ready';
      if (c.autoPost) v.approvedBy = 'autopilot';
      v.readyAt = Date.now();
      this.note(v, `Made: ${Math.round(v.seconds)} s`);
    } catch (err) {
      v.status = 'failed';
      v.error = err.key || 'studio.failed';
      v.detail = clip(err.detail || err.message, 300);
      this.note(v, `Failed: ${v.error} ${v.detail}`);
    } finally {
      this.working = '';
      this.changed();
    }
  }

  // What the brain is told for a script.
  scriptRequest(v, c) {
    const lang = c.language || ({ tr: 'Turkish', en: 'English', es: 'Spanish', de: 'German' }[this.config.data.language] || 'English');
    const recent = this.data.videos.filter((x) => x.channelId === c.id && x.title && x.id !== v.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 15).map((x) => `"${x.title}"`);
    const l = this.lessons(c.id);
    const p = PLATFORMS[c.platform];
    const system = [
      `You write short vertical videos (9:16) for ${p.name}. Each one teaches, surprises or helps in its first seconds, so people watch to the end.`,
      'Everything must be true and your own: no made-up facts or numbers, no copied text, no fake claims, no promises of money or health results, nothing hateful or adult, respect trademarks. Mark ads or affiliate links as such.',
      'Answer with one JSON object only, no other text.',
    ].join(' ');
    const prompt = [
      `The channel: ${p.name} "${c.name}". Niche: ${c.niche || 'not set: pick a helpful, popular one'}. Audience: ${c.audience || 'general'}. Style: ${c.style}${c.tone ? `, tone: ${c.tone}` : ''}.`,
      `Language: everything the viewer reads or hears is in ${lang}. The picture prompts are in English.`,
      `Length: about ${c.seconds} seconds in 4 to 7 scenes. The first scene is the hook (a question, a surprise or a promise in at most 8 words); the last one is the call to action${c.cta ? `: ${c.cta}` : ' (follow, save or comment)'}.`,
      v.topic ? `The topic: ${v.topic}` : 'Pick the topic yourself: one people in this niche search for now, not one of the recent ones.',
      recent.length ? `Recent videos (don't repeat them): ${recent.join(', ')}` : '',
      l.best.length ? `What did best so far (do more like these): ${l.best.map((b) => `"${b.title}" with the hook "${b.hook}" (${b.views} views, ${b.likes} likes, ${b.comments} comments)`).join('; ')}` : '',
      l.worst.length ? `What did worst (avoid this): ${l.worst.map((b) => `"${b.title}" (${b.views} views)`).join('; ')}` : '',
      '',
      'The JSON: {"title": "...", "hook": "...", "scenes": [{"text": "the words on screen, at most 9; star the 1-2 key words like *this*", "say": "what the voice says: 1-2 short sentences", "visual": "a detailed picture prompt: subject, setting, light, colors, photo or illustration; vertical 9:16; no text or letters in the picture", "seconds": 3 to 8}], "caption": "the post\'s text: 2-4 short lines, the call to action last", "hashtags": ["5 to 8 tags without #"]}',
      c.hashtags ? `Always include these tags: ${c.hashtags}` : '',
    ].filter((x) => x !== '').join('\n');
    return { system, prompt };
  }

  // The script, from the channel's brain (the local AI, Claude or Gemini).
  async write(v, c) {
    const { system, prompt } = this.scriptRequest(v, c);
    let text = await this.ask(c, system, prompt);
    let script = cleanScript(jsonIn(text), { seconds: c.seconds });
    if (!script) {
      this.note(v, 'The script came back without its JSON: asked again');
      text = await this.ask(c, system, `${prompt}\n\nAnswer with the JSON object only.`);
      script = cleanScript(jsonIn(text), { seconds: c.seconds });
    }
    if (!script) throw new StudioError('studio.badScript', text.slice(0, 200));
    if (c.hashtags) for (const tag of c.hashtags.split(/[\s,]+/).map((t) => t.replace(/^#/, '')).filter(Boolean)) if (!script.hashtags.includes(tag)) script.hashtags.push(tag);
    return script;
  }

  // One answer from the channel's brain (as the agent who runs it): Claude
  // or Gemini online (counted in its day), else the local AI.
  async ask(c, system, prompt) {
    const brain = this.runtime.brainFor(c.agentId, { brain: c.brain });
    if (brain.provider === 'claude' || brain.provider === 'gemini') {
      const out = await this.runtime.cloudThink({ provider: brain.provider, system, prompt, maxTokens: brain.provider === 'gemini' ? 6000 : 4000, signal: AbortSignal.timeout(15 * 60_000) });
      return out.text;
    }
    const out = await this.runtime.think({ agentId: c.agentId, prompt, system, maxSteps: 1, maxTokens: 3000, effort: 'low', signal: AbortSignal.timeout(15 * 60_000) });
    return String(out.text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  }

  // The pictures, the voice, the words over each scene, and the video.
  async render(v, c) {
    const ff = await this.tools();
    if (!ff) throw new StudioError('studio.noFfmpeg');
    const dir = this.videoDir(v.id);
    fs.mkdirSync(dir, { recursive: true });
    const media = await this.geminiMedia().catch(() => null);
    // where the pictures come from
    let visuals = c.visuals;
    if (visuals === 'auto') visuals = media?.image ? 'gemini' : this.images?.ready ? 'local' : 'cards';
    if (visuals === 'gemini' && !media?.image) visuals = this.images?.ready ? 'local' : 'cards';
    if (visuals === 'local' && !this.images?.ready) visuals = media?.image ? 'gemini' : 'cards';
    const veo = visuals === 'veo' && media?.video;
    if (visuals === 'veo') visuals = media?.image ? 'gemini' : this.images?.ready ? 'local' : 'cards';
    // and the voice
    let voice = c.voice;
    if (voice === 'auto') voice = media?.speech ? 'gemini' : this.voiceHere ? 'system' : 'none';
    if (voice === 'gemini' && !media?.speech) voice = this.voiceHere ? 'system' : 'none';
    if (voice === 'system' && !this.voiceHere) voice = 'none';
    const lang = (c.language || this.config.data.language || 'en').toLowerCase().slice(0, 2);
    const scenes = [];
    const voices = [];
    for (let i = 0; i < v.scenes.length; i++) {
      const s = v.scenes[i];
      const scene = { seconds: s.seconds };
      // its picture (or the opening's Veo clip)
      if (veo && i === 0 && s.visual) {
        try {
          const clipFile = path.join(dir, 'scene-1.mp4');
          const out = await geminiVideo({ apiKey: this.geminiKey(), baseURL: this.coach?.urls?.gemini || '', model: media.video, prompt: `${s.visual}. Vertical 9:16, no text.`, aspect: '9:16', pollMs: this.veoPollMs });
          fs.writeFileSync(clipFile, out.buffer);
          // (only a clip ffmpeg can read: a broken download gets a picture instead)
          if (!((await mediaSeconds(ff.path, clipFile)) > 0)) throw new Error('the clip came back broken');
          scene.clip = clipFile;
          this.note(v, `Scene 1: a Veo clip (${media.video})`);
        } catch (err) {
          this.note(v, `Scene 1: no Veo clip (${err.key || err.message}); a picture instead`);
        }
      }
      if (!scene.clip) scene.still = await this.picture(v, c, s, i, visuals, media);
      // its voice
      if (voice !== 'none' && s.say) {
        try {
          const file = path.join(dir, `voice-${i + 1}.wav`);
          let made = file;
          if (voice === 'gemini') {
            const out = await geminiSpeech({ apiKey: this.geminiKey(), baseURL: this.coach?.urls?.gemini || '', model: media.speech, text: s.say, voice: c.voiceName });
            fs.writeFileSync(file, out.buffer);
          } else made = await speakLocal(s.say, file, { lang });
          const sec = await mediaSeconds(ff.path, made);
          if (sec > 0) {
            voices.push({ index: i, file: made, seconds: sec });
            scene.seconds = Math.max(2.2, Math.round((sec + 0.45) * 10) / 10);
          }
        } catch (err) {
          this.note(v, `Scene ${i + 1}: no voice (${err.key || err.message}${err.key === 'media.noVoiceFor' ? `: this PC has no ${err.detail} voice` : ''})`);
          // Gemini's voice failing: the PC's own for the rest; the PC has none in this language: no voice
          if (voice === 'gemini' && this.voiceHere) voice = 'system';
          else if (err.key === 'media.noVoiceFor') voice = 'none';
        }
      }
      // the words over it
      if (this.browser && s.text) {
        try {
          const png = await this.browser.renderPng(overlayHtml({ text: s.text, index: i, count: v.scenes.length, accent: c.accent, handle: c.name.startsWith('@') ? c.name : '', hook: i === 0 }), { transparent: true });
          const file = path.join(dir, `words-${i + 1}.png`);
          fs.writeFileSync(file, png);
          scene.overlay = file;
        } catch (err) {
          if (i === 0) this.note(v, `No words over the scenes (Chrome: ${err.key || err.message}); they're in the caption`);
        }
      }
      scenes.push(scene);
    }
    // the voices' places: each scene starts where the one before it fades out
    let at = 0;
    const fade = 0.35;
    const placed = [];
    scenes.forEach((sc, i) => {
      const said = voices.find((x) => x.index === i);
      if (said) placed.push({ start: at + 0.15, file: said.file });
      at += sc.seconds - fade;
    });
    const music = this.music();
    const out = path.join(dir, 'video.mp4');
    const made = await composeVideo(ff, { scenes, voices: placed, music, out, h264: ff.h264 });
    await coverOf(ff, out, path.join(dir, 'cover.jpg'), Math.min(1, made.seconds / 3));
    v.seconds = made.seconds;
    v.size = fs.statSync(out).size;
    v.made = { visuals, veo: Boolean(scenes[0]?.clip), voice: voices.length ? voice : 'none', music: Boolean(music), words: scenes.some((s) => s.overlay) };
    v.files = { video: 'video.mp4', cover: fs.existsSync(path.join(dir, 'cover.jpg')) ? 'cover.jpg' : '' };
  }

  // A scene's picture: Gemini, the image AI on this PC, or a card.
  async picture(v, c, s, i, visuals, media) {
    const dir = this.videoDir(v.id);
    const file = path.join(dir, `scene-${i + 1}.png`);
    const prompt = `${s.visual || s.text}. Vertical 9:16 composition, no text, no letters, no logos.`;
    try {
      if (visuals === 'gemini') {
        const out = await geminiImage({ apiKey: this.geminiKey(), baseURL: this.coach?.urls?.gemini || '', model: media.image, prompt, aspect: '9:16' });
        fs.writeFileSync(file, out.buffer);
        return file;
      }
      if (visuals === 'local') {
        const [pic] = await this.images.generate({ prompt, shape: 'tall' });
        fs.writeFileSync(file, pic.png);
        return file;
      }
    } catch (err) {
      this.note(v, `Scene ${i + 1}: no picture (${err.key || err.message}); a card instead`);
    }
    // a card: drawn by Chrome, or one colour by ffmpeg
    if (this.browser) {
      try {
        fs.writeFileSync(file, await this.browser.renderPng(cardHtml({ accent: c.accent, index: i })));
        return file;
      } catch {
        // one colour then
      }
    }
    const r = await run(this.ffmpeg.path, ['-hide_banner', '-y', '-f', 'lavfi', '-i', `color=c=${c.accent.replace('#', '0x')}:s=${VIDEO_W}x${VIDEO_H}`, '-frames:v', '1', file], { timeout: 60_000 });
    if (r.code !== 0) throw new StudioError('studio.noPicture', r.err.slice(-200));
    return file;
  }

  // A song from the studio's music folder, when the user put some there.
  music() {
    const dir = path.join(this.dir, 'music');
    try {
      const songs = fs.readdirSync(dir).filter((n) => /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(n));
      return songs.length ? path.join(dir, songs[Math.floor(Math.random() * songs.length)]) : '';
    } catch {
      fs.mkdirSync(dir, { recursive: true });
      return '';
    }
  }

  // ---------- the user's say ----------

  approve(vid) {
    const v = this.video(vid);
    if (!v) throw new StudioError('studio.noVideo');
    if (v.status !== 'ready' && v.status !== 'approved') throw new StudioError('studio.notReady');
    v.status = 'approved';
    v.approvedAt = Date.now();
    v.approvedBy = 'user';
    this.note(v, 'Approved by you');
    this.changed();
    return v;
  }

  reject(vid) {
    const v = this.video(vid);
    if (!v) throw new StudioError('studio.noVideo');
    if (v.status === 'posting' || v.status === 'posted') throw new StudioError('studio.busy');
    v.status = 'rejected';
    this.note(v, 'Rejected by you');
    this.changed();
    return v;
  }

  edit(vid, patch = {}) {
    const v = this.video(vid);
    if (!v) throw new StudioError('studio.noVideo');
    if (typeof patch.caption === 'string') v.caption = patch.caption.trim().slice(0, 2200);
    if (typeof patch.title === 'string' && patch.title.trim()) v.title = clip(patch.title, 120);
    if (patch.hashtags !== undefined) v.hashtags = (Array.isArray(patch.hashtags) ? patch.hashtags : String(patch.hashtags).split(/[\s,]+/)).map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 15);
    this.changed();
    return v;
  }

  remove(vid) {
    const v = this.video(vid);
    if (!v) return false;
    if (v.status === 'writing' || v.status === 'making') throw new StudioError('studio.busy');
    this.data.videos = this.data.videos.filter((x) => x.id !== vid);
    this.removeFiles(vid);
    this.changed();
    return true;
  }

  file(vid, kind) {
    const v = this.video(vid);
    const name = kind === 'cover' ? v?.files?.cover : v?.files?.video;
    if (!name) return '';
    const full = path.join(this.videoDir(vid), name);
    return fs.existsSync(full) ? full : '';
  }

  // ---------- posting, and the numbers ----------

  captionOf(v) {
    const tags = (v.hashtags || []).map((t) => `#${t}`).join(' ');
    return `${v.caption || v.title}${tags ? `\n\n${tags}` : ''}`.trim();
  }

  postPrompt(v, c) {
    const p = { ...PLATFORMS[c.platform], start: this.startOf(c.platform) };
    const file = this.file(v.id, 'video');
    const steps = {
      instagram: [
        `Open ${p.start} with browser_open. If it shows a sign-in page, stop and say the user should sign in to Instagram on the Accounts page.`,
        'Click "Create" (the + in the menu), then "Post" if it asks. When the box for a file shows, call browser_upload with the file below (no ref needed).',
        'If it says video posts are shared as reels, click OK. Choose the original (9:16) crop if it asks, then "Next", and "Next" again.',
        'Type the caption below into the caption box, then click "Share". Wait until it says the reel was shared (browser_read with wait_seconds).',
      ],
      tiktok: [
        `Open ${p.start} with browser_open (TikTok Studio's upload page). If it shows a sign-in page, stop and say the user should sign in to TikTok on the Accounts page.`,
        'Call browser_upload with the file below (no ref needed), then wait until the upload reaches 100% (browser_read with wait_seconds).',
        'Replace the text in the caption (description) box with the caption below. Leave the other settings as they are.',
        'Click "Post". Wait until it says the video is posted or is being processed.',
      ],
      youtube: [
        `Open ${p.start} with browser_open (YouTube Studio's upload). If it shows a sign-in page, stop and say the user should sign in to YouTube on the Accounts page.`,
        'Call browser_upload with the file below (no ref needed), then wait until the details form shows.',
        `Title: "${clip(v.title, 90)} #Shorts". Description: the caption below. Choose "No, it's not made for kids".`,
        'Click "Next" until the visibility step, choose "Public", then click "Publish". The dialog shows the video\'s link.',
      ],
    }[c.platform];
    return [
      `Post the studio's video ${v.id} ("${v.title}") to ${p.name} (the account "${c.name}") in the browser, where the user is signed in.`,
      '',
      ...steps.map((s, i) => `${i + 1}. ${s}`),
      `${steps.length + 1}. Find the new post's link (on the page, or by opening the profile and the newest post) and call studio_posted with video_id "${v.id}" and the link. If the site said it's posted but you can't find the link, call studio_posted with the profile's link.`,
      '',
      `The file: ${file}`,
      'The caption (type it exactly):',
      '"""',
      this.captionOf(v),
      '"""',
      '',
      "Only post this one video. Don't follow, like, comment or change anything else on the account. If something unexpected shows (a check that you're human, a sign-in, an error), stop and say exactly what it shows.",
    ].join('\n');
  }

  // The video to the platform, by the channel's agent in Chrome. A video the
  // user approved (or a channel that posts by itself) is shared without
  // asking again; nothing else on the site is.
  post(vid) {
    const v = this.video(vid);
    if (!v) throw new StudioError('studio.noVideo');
    const c = this.channel(v.channelId);
    if (!c) throw new StudioError('studio.noChannel');
    if (!['ready', 'approved', 'failed'].includes(v.status) || !this.file(vid, 'video')) throw new StudioError('studio.notReady');
    if (v.status === 'failed' && !v.files?.video) throw new StudioError('studio.notReady');
    const acc = this.signedIn(c.platform);
    if (acc.allowed === false) throw new StudioError('studio.notAllowed', PLATFORMS[c.platform].name);
    const trusted = v.status === 'approved' || c.autoPost;
    // where it goes back to when the post doesn't happen (never "approved" without the user)
    v.postFrom = v.status === 'approved' ? 'approved' : 'ready';
    v.postTries = (v.postTries || 0) + 1;
    const task = this.runtime.addTask({
      agentId: c.agentId,
      prompt: this.postPrompt(v, c),
      brain: c.brain || '',
      browser: true,
      priority: 'high',
      studio: { kind: 'post', videoId: v.id, channelId: c.id, files: [this.file(vid, 'video')], ...(trusted ? { trusted: [this.hostOf(c.platform)] } : {}) },
    });
    v.status = 'posting';
    v.postTask = task.id;
    v.postStartedAt = Date.now();
    delete v.error;
    delete v.detail;
    this.note(v, `Posting: task ${task.id}${trusted ? ' (its share click is approved)' : ' (the share click asks you)'}`);
    this.changed();
    return task;
  }

  // From studio_posted: the post's link.
  posted(vid, url, taskId = '') {
    const v = this.video(vid);
    if (!v) return `There is no video ${vid}.`;
    const c = this.channel(v.channelId);
    if (taskId && v.postTask && v.postTask !== taskId) return `Video ${vid} isn't the one this task posts.`;
    const host = (u) => {
      try {
        return new URL(u).hostname;
      } catch {
        return '';
      }
    };
    const own = c ? [this.hostOf(c.platform), ...(c.platform === 'youtube' ? ['youtu.be'] : [])] : [];
    const link = /^https?:\/\/\S+$/i.test(url) && (!c || own.some((h) => host(url) === h || host(url).endsWith(`.${h}`))) ? url : '';
    v.status = 'posted';
    v.postedAt = Date.now();
    v.postUrl = link;
    delete v.error;
    delete v.detail;
    v.checks = CHECK_AFTER.map((ms) => ({ at: v.postedAt + ms, done: false }));
    this.note(v, `Posted${link ? `: ${link}` : ''}`);
    this.changed();
    this.emit('posted', v);
    return `Recorded: video ${vid} is posted${link ? ` at ${link}` : ''}. Its numbers will be checked in a day.`;
  }

  // ---------- the topic list ----------

  // From studio_topics (or the user): topics added to a channel's list.
  addTopics(cid, topics) {
    const c = this.channel(cid);
    if (!c) return `There is no channel ${cid}.`;
    const before = c.topics.length;
    c.topics = cleanTopics([...c.topics, ...(Array.isArray(topics) ? topics : [topics])]);
    this.changed();
    const added = c.topics.length - before;
    return `Added ${added} topic${added === 1 ? '' : 's'} to "${c.name}" (${c.topics.length} in its list now).`;
  }

  setTopics(cid, topics) {
    const c = this.channel(cid);
    if (!c) throw new StudioError('studio.noChannel');
    c.topics = cleanTopics(topics);
    this.changed();
    return c;
  }

  // Its topics task now going (a channel looks for topics once at a time).
  findingTopics(cid) {
    return [...(this.runtime.store?.tasks?.values() || [])].some((t) => t.studio?.kind === 'topics' && t.studio.channelId === cid && ['queued', 'running'].includes(t.status));
  }

  topicsPrompt(c) {
    const p = PLATFORMS[c.platform];
    const lang = c.language || ({ tr: 'Turkish', en: 'English', es: 'Spanish', de: 'German' }[this.config.data.language] || 'English');
    const recent = this.data.videos.filter((v) => v.channelId === c.id && v.title).sort((a, b) => b.createdAt - a.createdAt).slice(0, 15).map((v) => `"${v.title}"`);
    const l = this.lessons(c.id);
    return [
      `Find 8 topics for the next short videos of the ${p.name} channel "${c.name}". Niche: ${c.niche || 'not set: pick a helpful, popular one'}. Audience: ${c.audience || 'general'}. Style: ${c.style}.`,
      'Look at what people in this niche search for and talk about right now (search the web, read a few pages; trends, questions, seasonal things), and at what did best on the channel.',
      l.best.length ? `Its best videos so far: ${l.best.map((b) => `"${b.title}" (${b.views} views)`).join('; ')}.` : '',
      recent.length ? `Don't repeat its recent videos: ${recent.join(', ')}.` : '',
      c.topics.length ? `Already in its list (don't repeat): ${c.topics.map((x) => `"${x}"`).join(', ')}.` : '',
      `Each topic is one specific, catchy line in ${lang} (a question, a promise or a surprise), true and the channel's own: no copied content, no made-up facts.`,
      `Then call studio_topics with channel_id "${c.id}" and the topics, and answer with the list and one line on why each one should do well.`,
    ].filter(Boolean).join('\n');
  }

  // Its agent looks for new topics (a task: the web, then studio_topics).
  findTopics(cid, now = Date.now()) {
    const c = this.channel(cid);
    if (!c) throw new StudioError('studio.noChannel');
    if (this.findingTopics(cid)) throw new StudioError('studio.busy');
    const task = this.runtime.addTask({ agentId: c.agentId, prompt: this.topicsPrompt(c), brain: c.brain || '', studio: { kind: 'topics', channelId: c.id } });
    c.topicsAt = now;
    this.changed();
    return task;
  }

  // From studio_stats: the numbers now.
  stats(vid, raw, taskId = '') {
    const v = this.video(vid);
    if (!v) return `There is no video ${vid}.`;
    const s = { at: Date.now() };
    for (const k of ['views', 'likes', 'comments', 'shares', 'saves', 'followers']) {
      const n = countOf(raw[k]);
      if (n !== null) s[k] = n;
    }
    if (Object.keys(s).length < 2) return 'No numbers given.';
    if (raw.note) s.note = clip(raw.note, 300);
    (v.stats ||= []).push(s);
    if (v.stats.length > 20) v.stats.splice(0, v.stats.length - 20);
    this.note(v, `Numbers: ${['views', 'likes', 'comments', 'shares'].filter((k) => k in s).map((k) => `${s[k]} ${k}`).join(', ')}`);
    this.changed();
    return `Recorded the numbers of video ${vid}.`;
  }

  statsPrompt(v, c) {
    const p = { ...PLATFORMS[c.platform], start: this.startOf(c.platform) };
    return [
      `Read the numbers of the studio's video ${v.id} ("${v.title}") on ${p.name}, where the user is signed in, and record them.`,
      v.postUrl ? `1. Open ${v.postUrl} with browser_open.` : `1. Open ${p.start.replace(/\/upload$/, '/')} with browser_open, go to the profile, and find the post "${v.title}" (posted ${new Date(v.postedAt).toLocaleDateString('en-GB')}).`,
      '2. Read its views (plays), likes, comments, shares and saves as the page shows them (browser_read; scroll if needed). Read the account\'s followers too if you see them.',
      `3. Call studio_stats with video_id "${v.id}" and the numbers (leave out what the page doesn't show). In note, say in one line what the comments say, if there are any.`,
      "Only read: don't like, comment, follow or change anything.",
    ].join('\n');
  }

  checkStats(vid) {
    const v = this.video(vid);
    if (!v || v.status !== 'posted') throw new StudioError('studio.notPosted');
    const c = this.channel(v.channelId);
    if (!c) throw new StudioError('studio.noChannel');
    const task = this.runtime.addTask({ agentId: c.agentId, prompt: this.statsPrompt(v, c), brain: c.brain || '', browser: true, studio: { kind: 'stats', videoId: v.id, channelId: c.id } });
    v.statsTask = task.id;
    this.note(v, `Reading its numbers: task ${task.id}`);
    this.changed();
    return task;
  }

  // A studio task ended (runtime 'task' events): what it means for the video.
  taskEnded(task) {
    const s = task.studio;
    if (!s || !['done', 'failed', 'cancelled'].includes(task.status)) return;
    // (a search for topics ended: the screen shows its list again)
    if (s.kind === 'topics') return void this.emit('changed');
    const v = this.video(s.videoId);
    if (!v) return;
    if (s.kind === 'post' && v.status === 'posting' && v.postTask === task.id) {
      // it ended without telling the studio the video is posted: the video
      // waits as it was (ready, or approved by the user), with what happened
      v.status = v.postFrom === 'approved' ? 'approved' : 'ready';
      v.error = task.status === 'done' ? 'studio.notConfirmed' : 'studio.postFailed';
      v.detail = clip(task.status === 'done' ? task.result : task.error || task.status, 300);
      v.postFailedAt = Date.now();
      this.note(v, task.status === 'done' ? "The posting task ended without saying it's posted: look at it, then post again or mark it posted" : `Posting failed: ${task.error || task.status}`);
      this.changed();
    }
  }

  // A task deleted (or pruned): a video it was posting waits again.
  taskGone(taskId) {
    const v = this.data.videos.find((x) => x.status === 'posting' && x.postTask === taskId);
    if (v) this.taskEnded({ id: taskId, status: 'cancelled', error: 'The posting task was deleted', studio: { kind: 'post', videoId: v.id } });
  }

  // The user says it's posted (they did it themselves, or the agent did and didn't say).
  markPosted(vid, url = '') {
    const v = this.video(vid);
    if (!v) throw new StudioError('studio.noVideo');
    if (v.status === 'posting') v.postTask = '';
    return this.posted(vid, url);
  }

  // ---------- autopilot ----------

  // Every minute: the numbers that are due, then per autopilot channel a
  // video to make when fewer than two are ready, and one to post when its
  // time has come.
  tick(now = Date.now()) {
    if (this.runtime.store?.paused) return;
    // a post whose task is gone or ended unseen (an event missed): it waits again
    for (const v of this.data.videos.filter((x) => x.status === 'posting' && x.postTask && this.runtime.store)) {
      const t = this.runtime.store.tasks.get(v.postTask);
      if (!t) this.taskGone(v.postTask);
      else this.taskEnded(t);
    }
    for (const v of this.data.videos) {
      if (v.status !== 'posted') continue;
      const due = (v.checks || []).find((ch) => !ch.done && ch.at <= now);
      if (!due) continue;
      if (v.statsTask && this.runtime.store?.tasks.get(v.statsTask)?.status === 'running') continue;
      due.done = true;
      try {
        this.checkStats(v.id);
      } catch {
        // a channel removed meanwhile
      }
    }
    for (const c of this.data.channels) {
      if (!c.on || !c.autopilot) continue;
      // few topics left: its agent looks for new ones (once a week at most)
      if ((c.topics?.length || 0) < 3 && now - (c.topicsAt || 0) > FIND_TOPICS_EVERY && !this.findingTopics(c.id)) {
        try {
          this.findTopics(c.id, now);
        } catch {
          // (tried again next week)
        }
      }
      const mine = this.data.videos.filter((v) => v.channelId === c.id);
      const waiting = mine.filter((v) => ['writing', 'making', 'ready', 'approved'].includes(v.status)).length;
      if (!this.working && waiting < KEEP_READY && (this.data.made[`${c.id}:${today()}`] || 0) < MAKE_PER_DAY) {
        this.make(c.id);
        return; // (one at a time)
      }
      if (!this.postDue(c, now)) continue;
      // a post that didn't happen lately (not signed in, the site said no):
      // the channel waits a few hours; a video is tried three times at most
      if (mine.some((v) => v.postFailedAt > now - RETRY_AFTER)) continue;
      const next = mine.filter((v) => (v.status === 'approved' || (c.autoPost && v.status === 'ready')) && (v.postTries || 0) < POST_TRIES).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (next && !mine.some((v) => v.status === 'posting')) {
        try {
          this.post(next.id);
        } catch {
          // (not signed in, or the team may not use the account: it waits)
        }
      }
    }
  }

  // Whether a channel posts now: its time of day has come, it didn't post
  // today, and it has posted fewer than its number this week.
  postDue(c, now = Date.now()) {
    if (!c.perWeek) return false;
    const d = new Date(now);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (!c.times.some((t) => t <= hm)) return false;
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const mine = this.data.videos.filter((v) => v.channelId === c.id && v.postedAt);
    if (mine.some((v) => v.postedAt >= start.getTime())) return false;
    // spread over the week: not on a day the week's number says to rest
    const posted7 = mine.filter((v) => v.postedAt > now - 7 * 86_400_000).length;
    if (posted7 >= c.perWeek) return false;
    if (c.perWeek < 7) {
      const gap = Math.floor(7 / c.perWeek);
      const last = Math.max(0, ...mine.map((v) => v.postedAt));
      if (last && now - last < (gap - 0.5) * 86_400_000) return false;
    }
    return true;
  }

  // ---------- ffmpeg, once ----------

  async install() {
    if (this.installing && !this.installing.error) return false;
    this.installing = { progress: 0, line: '', error: '' };
    this.emit('changed');
    try {
      this.ffmpeg = await installFfmpeg({
        dataDir: this.dataDir,
        onProgress: (pct) => {
          if (pct !== this.installing.progress) {
            this.installing.progress = pct;
            this.emit('changed');
          }
        },
        onLine: (line) => {
          this.installing.line = clip(line, 200);
          this.emit('changed');
        },
      });
      this.ffmpegChecked = Date.now();
      this.installing = null;
    } catch (err) {
      this.installing = { progress: 0, line: '', error: err.key || 'media.installFailed', detail: clip(err.detail || err.message, 300) };
    }
    this.emit('changed');
    return true;
  }
}

export { MediaError };
