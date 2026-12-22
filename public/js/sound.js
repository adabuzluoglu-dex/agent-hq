// Sound effects and a quiet dungeon ambience, made with the Web Audio API
// (no audio files). Off until the user turns it on; browsers only allow
// sound after a tap or click, so setSound(true) must run from one.
let ac = null;
let master = null;
let ambience = null;
let crackleTimer = null;
let enabled = false;

try {
  enabled = localStorage.getItem('hq-sound') === 'on';
} catch {
  enabled = false;
}

function context() {
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = 0.55;
    master.connect(ac.destination);
  }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  return ac;
}

export function soundOn() {
  return enabled;
}

// Call from a click or keypress.
export function setSound(on) {
  enabled = on;
  try {
    localStorage.setItem('hq-sound', on ? 'on' : 'off');
  } catch {
    // not saved; fine
  }
  if (on && context()) startAmbience();
  else stopAmbience();
}

// The first tap anywhere starts the ambience when sound was left on.
export function resumeIfOn() {
  if (enabled && context() && !ambience) startAmbience();
}

function tone(freq, start, length, { type = 'sine', gain = 0.18, attack = 0.01, glideTo = null, filter = null } = {}) {
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + length);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
  let node = osc;
  if (filter) {
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filter;
    osc.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + length + 0.05);
}

function noise(start, length, { gain = 0.08, freq = 1800, q = 0.8 } = {}) {
  const t0 = ac.currentTime + start;
  const frames = Math.max(1, Math.floor(ac.sampleRate * length));
  const buffer = ac.createBuffer(1, frames, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(t0);
}

const NOTES = { C4: 261.63, D4: 293.66, E4: 329.63, G4: 392, A4: 440, C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5 };

export function play(name) {
  if (!enabled || !context()) return;
  switch (name) {
    case 'done': // a little chime
      ['C5', 'E5', 'G5'].forEach((n, i) => tone(NOTES[n], i * 0.09, 0.55, { type: 'triangle', gain: 0.16 }));
      tone(NOTES.C6, 0.27, 0.8, { type: 'sine', gain: 0.07 });
      break;
    case 'level': // a fanfare
      ['G4', 'C5', 'E5', 'G5'].forEach((n, i) => tone(NOTES[n], i * 0.12, 0.5, { type: 'square', gain: 0.07, filter: 2200 }));
      tone(NOTES.C6, 0.5, 1.1, { type: 'triangle', gain: 0.12 });
      break;
    case 'achievement':
      ['E5', 'G5', 'A5', 'C6', 'E5', 'A5'].forEach((n, i) => tone(NOTES[n] * (i > 3 ? 2 : 1), i * 0.06, 0.4, { type: 'sine', gain: 0.09 }));
      break;
    case 'fail':
      tone(220, 0, 0.5, { type: 'sawtooth', gain: 0.08, glideTo: 110, filter: 900 });
      break;
    case 'question': // a herald's horn
      tone(NOTES.A4, 0, 0.32, { type: 'triangle', gain: 0.14, filter: 1800 });
      tone(NOTES.D5, 0.3, 0.55, { type: 'triangle', gain: 0.14, filter: 1800 });
      break;
    case 'assign': // a quill on parchment
      noise(0, 0.18, { gain: 0.05, freq: 3200, q: 1.2 });
      noise(0.16, 0.12, { gain: 0.04, freq: 2600, q: 1.2 });
      break;
    case 'click':
      tone(1400, 0, 0.05, { type: 'square', gain: 0.025, filter: 3000 });
      break;
    case 'water': // a watering can
      for (let i = 0; i < 7; i++) noise(i * 0.14, 0.2, { gain: 0.03, freq: 2400 + (i % 3) * 900, q: 0.8 });
      break;
    // a step: stone rings a little, wood is dull, carpet hardly there
    case 'step-office':
    case 'step-library':
      noise(0, 0.07, { gain: 0.05, freq: 260, q: 1.4 });
      break;
    case 'step-warroom':
      noise(0, 0.09, { gain: 0.025, freq: 170, q: 0.9 });
      break;
    case 'step-hall':
    case 'step-tavern':
    case 'step-treasury':
    case 'step-hallway':
    case 'step-vault':
    case 'step-forge':
      noise(0, 0.05, { gain: 0.045, freq: 520, q: 1.8 });
      noise(0.012, 0.03, { gain: 0.016, freq: 2100, q: 2.2 });
      break;
    default:
      break;
  }
}

function startAmbience() {
  if (ambience) return;
  const g = ac.createGain();
  g.gain.value = 0;
  g.gain.linearRampToValueAtTime(0.035, ac.currentTime + 2.5);
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 320;
  const oscs = [55, 82.4, 110.2].map((freq, i) => {
    const o = ac.createOscillator();
    o.type = i === 1 ? 'triangle' : 'sine';
    o.frequency.value = freq;
    o.detune.value = (i - 1) * 6;
    o.connect(f);
    o.start();
    return o;
  });
  f.connect(g);
  g.connect(master);
  ambience = { g, oscs };
  // torches crackling
  crackleTimer = setInterval(() => {
    if (!ambience || document.hidden) return;
    if (Math.random() < 0.55) noise(Math.random() * 0.2, 0.02 + Math.random() * 0.05, { gain: 0.012 + Math.random() * 0.02, freq: 900 + Math.random() * 2500, q: 2 });
  }, 140);
}

function stopAmbience() {
  clearInterval(crackleTimer);
  crackleTimer = null;
  if (!ambience || !ac) return;
  const { g, oscs } = ambience;
  ambience = null;
  g.gain.cancelScheduledValues(ac.currentTime);
  g.gain.setValueAtTime(g.gain.value, ac.currentTime);
  g.gain.linearRampToValueAtTime(0, ac.currentTime + 0.4);
  setTimeout(() => oscs.forEach((o) => o.stop()), 500);
}
