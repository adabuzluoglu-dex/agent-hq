// Voice: tasks said out loud, and results read out.
//
// Listening uses the browser's speech recognition (Edge and Chrome turn the
// sound into text with their makers' speech services, so it needs the
// internet; Safari can do it on the device). Reading uses the voices
// installed on the computer (speechSynthesis), which work offline.
// Nothing is recorded or kept by Agent HQ. The settings are this device's own
// (localStorage): voices differ from one device to the next.

// (the Windows program's own window has no speech service: the browser and Windows + H do)
export const inWindow = typeof navigator !== 'undefined' && /AgentHQ-Window/.test(navigator.userAgent || '');
const Recognition = typeof window !== 'undefined' && !inWindow ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
export const canListen = Boolean(Recognition);
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

// ---------- settings (this device) ----------

const KEY = 'hq-voice';
const DEFAULTS = { voice: '', rate: 1, auto: false, perAgent: true, onlineVoices: false };
export function voicePrefs() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
export function saveVoicePrefs(patch) {
  const next = { ...voicePrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // (no storage here: for this visit only)
  }
  return next;
}

// ---------- listening ----------

// Listens until stopped (or a pause): onText(final, interim) as it hears;
// onEnd(error) when it stops ('not-allowed', 'network', 'no-speech'… or '').
export function listen({ lang = 'en-US', onText, onEnd, continuous = true } = {}) {
  if (!Recognition) {
    onEnd?.('unsupported');
    return { stop() {} };
  }
  const rec = new Recognition();
  rec.lang = lang;
  rec.continuous = continuous;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = '';
  let error = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += (finalText && !/\s$/.test(finalText) ? ' ' : '') + r[0].transcript.trim();
      else interim += r[0].transcript;
    }
    onText?.(finalText, interim.trim());
  };
  rec.onerror = (e) => {
    error = e.error || 'failed';
  };
  rec.onend = () => onEnd?.(error === 'aborted' ? '' : error, finalText);
  try {
    rec.start();
  } catch {
    onEnd?.('failed');
  }
  return {
    stop() {
      try {
        rec.stop();
      } catch {
        // already stopped
      }
    },
    abort() {
      try {
        rec.abort();
      } catch {
        // already stopped
      }
    },
  };
}

// ---------- voice commands ----------

const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '');

// "Nova, research the best planners" / "Nova'ya en çok satan ajandaları
// araştır" / "Hey Quill: write…" -> { agentId, prompt }. agents: [{ id, name }].
// No name at the start: agentId null (the team, or the agent on screen).
export function parseCommand(text, agents) {
  let s = String(text || '').trim();
  s = s.replace(/^(hey|hi|ok|okay|hello|merhaba|selam|hadi)\b[\s,!.:]*/i, '');
  const words = s.split(/\s+/);
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const head = words.slice(0, n).join(' ');
    const bare = fold(head).replace(/[\s'’`,.:;!?-]+$/g, '');
    for (const a of agents) {
      const name = fold(a.name);
      // the name, maybe with a Turkish case ending: Nova'ya, Quill'e, Byte'a, Sage'e, Atlas'a, Echo'ya…
      const m = bare.match(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:['’]?(?:ya|ye|a|e|yla|yle|la|le|dan|den|tan|ten|in|un|nin|nun))?$`));
      if (m) {
        const prompt = words.slice(n).join(' ').replace(/^[\s,:;.!-]+/, '').trim();
        return { agentId: a.id, prompt: prompt ? prompt[0].toLocaleUpperCase() + prompt.slice(1) : '' };
      }
    }
  }
  return { agentId: null, prompt: s ? s[0].toLocaleUpperCase() + s.slice(1) : '' };
}

// ---------- reading out ----------

// Markdown as plain sentences to read: no code, no link addresses, no table lines.
export function plainText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*\|?[-:\s|]+\|[-:\s|]*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, (m, row) => `${row.split('|').map((c) => c.trim()).filter(Boolean).join(', ')}.`)
    .replace(/\|/g, ', ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, '$2')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '.\n')
    .replace(/\.([ \t]*\.)+/g, '.')
    .trim();
}

// Turkish text or not: by its letters, else by the screen's language.
export function guessLang(text, fallback = 'en') {
  const s = String(text || '').slice(0, 2000);
  const tr = (s.match(/[çğışöüÇĞİŞÖÜ]/g) || []).length;
  if (tr >= 3) return 'tr';
  if (/\b(the|and|with|for|you|this)\b/i.test(s)) return 'en';
  return fallback;
}

export function voices() {
  if (!canSpeak) return [];
  return window.speechSynthesis.getVoices();
}

// The voice for a language: the one chosen in the settings when it speaks it,
// else this computer's own voice for it (an online one only when allowed).
export function voiceFor(lang, prefs = voicePrefs()) {
  const all = voices();
  const speaks = (v) => v.lang.toLowerCase().startsWith(lang);
  const chosen = all.find((v) => v.voiceURI === prefs.voice);
  if (chosen && speaks(chosen)) return chosen;
  const fits = all.filter(speaks).filter((v) => prefs.onlineVoices || v.localService !== false);
  return fits.find((v) => v.default) || fits[0] || (chosen && prefs.onlineVoices ? chosen : null) || null;
}

let queue = [];
let current = null;
// Each reading's own number: cancel() ends the old sentence a moment later,
// and its "ended" mustn't move the new reading on.
let reading = 0;
const listeners = new Set();
export function onSpeaking(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = () => listeners.forEach((fn) => fn(Boolean(current)));

// Sentences in pieces of up to ~220 characters (long ones stop halfway in some browsers).
function pieces(text) {
  const out = [];
  for (const sentence of text.match(/[^.!?…\n]+[.!?…]*\s*|\n+/g) || []) {
    const s = sentence.trim();
    if (!s) continue;
    if (out.length && out[out.length - 1].length + s.length < 220) out[out.length - 1] += ` ${s}`;
    else if (s.length <= 260) out.push(s);
    else for (let i = 0; i < s.length; i += 220) out.push(s.slice(i, i + 220));
  }
  return out;
}

// Reads text out. id: what's being read (a task), so its button can show "Stop".
// agentIndex: each agent sounds a little different (pitch).
export function speak(text, { id = '', lang = '', agentIndex = -1, onEnd = null } = {}) {
  if (!canSpeak) return false;
  stopSpeaking();
  const prefs = voicePrefs();
  const plain = plainText(text);
  if (!plain) return false;
  const language = lang || guessLang(plain, document.documentElement.lang || 'en');
  const voice = voiceFor(language, prefs);
  const pitch = prefs.perAgent && agentIndex >= 0 ? 0.85 + ((agentIndex * 7) % 10) * 0.035 : 1;
  queue = pieces(plain).map((p) => {
    const u = new SpeechSynthesisUtterance(p);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || (language === 'tr' ? 'tr-TR' : 'en-US');
    u.rate = Math.min(2, Math.max(0.5, Number(prefs.rate) || 1));
    u.pitch = pitch;
    return u;
  });
  current = { id, onEnd };
  const mine = ++reading;
  const next = () => {
    if (mine !== reading) return;
    const u = queue.shift();
    if (!u || !current) {
      const done = current;
      current = null;
      tell();
      done?.onEnd?.();
      return;
    }
    u.onend = next;
    u.onerror = next;
    window.speechSynthesis.speak(u);
  };
  tell();
  next();
  return true;
}

export function stopSpeaking() {
  if (!canSpeak) return;
  const was = current;
  current = null;
  queue = [];
  reading++;
  window.speechSynthesis.cancel();
  if (was) tell();
}

export const speakingId = () => current?.id || '';
