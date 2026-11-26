// Checks of the voice (public/js/voice.js): commands said to an agent, the
// text read out, and reading with a speech engine that behaves like the
// browsers' (one sentence at a time; cancel() ends them a moment later).
// Run by `npm run check`.

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};

// ---------- a browser's speech engine ----------
const said = [];
let waiting = [];
let current = null;
const startNext = () => {
  if (current || !waiting.length) return;
  current = waiting.shift();
  const u = current;
  said.push(`start ${u.text.slice(0, 2)}`);
  u.timer = setTimeout(() => {
    if (current !== u) return;
    current = null;
    said.push(`end ${u.text.slice(0, 2)}`);
    u.onend?.();
    startNext();
  }, 25);
};
globalThis.window = {
  SpeechSynthesisUtterance: class {
    constructor(text) {
      this.text = text;
    }
  },
  speechSynthesis: {
    speak(u) {
      waiting.push(u);
      startNext();
    },
    cancel() {
      const gone = [current, ...waiting].filter(Boolean);
      if (current) clearTimeout(current.timer);
      current = null;
      waiting = [];
      setTimeout(() => gone.forEach((u) => u.onerror?.({ error: 'interrupted' })), 5);
    },
    getVoices: () => [
      { voiceURI: 'tr-local', lang: 'tr-TR', localService: true, default: false },
      { voiceURI: 'en-online', lang: 'en-US', localService: false, default: true },
      { voiceURI: 'en-local', lang: 'en-GB', localService: true, default: false },
    ],
  },
};
globalThis.SpeechSynthesisUtterance = window.SpeechSynthesisUtterance;
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.document = { documentElement: { lang: 'en' } };

const voice = await import('../public/js/voice.js');
const { parseCommand, plainText, guessLang, voiceFor, speak, stopSpeaking, speakingId } = voice;

// ---------- commands ----------
const agents = [{ id: 'nova', name: 'Nova' }, { id: 'quill', name: 'Quill' }, { id: 'echo', name: 'Echo' }];
const c1 = parseCommand('Nova, research the best planners', agents);
ok(c1.agentId === 'nova' && c1.prompt === 'Research the best planners', `an agent by name (${JSON.stringify(c1)})`);
const c2 = parseCommand("Hey Quill'e bir blog yazısı yaz", agents);
ok(c2.agentId === 'quill' && c2.prompt === 'Bir blog yazısı yaz', `a Turkish case ending after the name (${JSON.stringify(c2)})`);
const c3 = parseCommand('echo’ya sor: yarın ne var', agents);
ok(c3.agentId === 'echo' && c3.prompt.startsWith('Sor'), `a curly apostrophe (${JSON.stringify(c3)})`);
const c4 = parseCommand('write a poem about the sea', agents);
ok(c4.agentId === null && c4.prompt === 'Write a poem about the sea', 'no name: for the team');
ok(parseCommand('Novalar gelecek', agents).agentId === null, 'a word that only starts with a name is not the name');

// ---------- what is read out ----------
const md = '# Report\n\n**Sales** went up, see [the sheet](https://x.test/s).\n\n```js\nconst a = 1;\n```\n\n| Item | Sold |\n|---|---|\n| Pen | 4 |\n\n- one\n- [x] two\n\nMore at https://example.com now.';
const plain = plainText(md);
ok(!/[#*`|]|https?:|const a/.test(plain), `no Markdown, code or addresses read out (${JSON.stringify(plain)})`);
ok(/Sales went up, see the sheet/.test(plain) && /Pen, 4\./.test(plain) && /two/.test(plain), `the words are kept (${JSON.stringify(plain)})`);
ok(guessLang('Bugün çok güzel şeyler öğrendik') === 'tr' && guessLang('This is the plan for you') === 'en' && guessLang('123', 'tr') === 'tr', 'the language of a text');
ok(voiceFor('tr')?.voiceURI === 'tr-local', 'a Turkish voice for Turkish');
ok(voiceFor('en')?.voiceURI === 'en-local', 'an online voice only when allowed');
ok(voiceFor('en', { voice: '', onlineVoices: true })?.voiceURI === 'en-online', '…and the default one when allowed');

// ---------- reading, stopped and started again ----------
const long = (tag) => Array.from({ length: 3 }, (_, i) => `${tag}${i} ${'word '.repeat(45)}.`).join(' ');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let endedAt = -1;
speak(long('A'), { id: 'a' });
await pause(10);
speak(long('B'), { id: 'b', onEnd: () => (endedAt = said.length) });
ok(speakingId() === 'b', 'the new reading is the one shown');
await pause(400);
const lastB = said.lastIndexOf('end B2');
ok(lastB >= 0 && endedAt > lastB, `a new reading ends after its last sentence, not before (${said.join(', ')})`);
ok(said.filter((s) => s.startsWith('start B')).join() === 'start B0,start B1,start B2', 'each sentence once, in order');
ok(speakingId() === '', 'nothing reading when done');
said.length = 0;
let stoppedEnd = false;
speak(long('C'), { id: 'c', onEnd: () => (stoppedEnd = true) });
await pause(10);
stopSpeaking();
await pause(100);
ok(!said.some((s) => s === 'start C1') && speakingId() === '', `stop stops it (${said.join(', ')})`);
ok(!stoppedEnd, 'a stopped reading does not say it finished');

if (failures) {
  console.error(`${failures} voice check(s) failed`);
  process.exit(1);
}
console.log('OK: voice (commands to an agent, the text read out, stopping and starting again)');
