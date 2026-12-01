// Our own AI's tokenizer: how text becomes the numbers its network reads.
//
// Byte-pair encoding, written here from scratch. Text is UTF-8 bytes (so any
// language works, Turkish as well as English); the pairs of pieces that occur
// most often in the text it was trained on are merged into one piece, again
// and again, until the vocabulary has the size asked for. Frequent words end
// up as one or two pieces, rare ones as a few more.
//
// Token numbers: 0-3 are marks only the code writes (never read out of text),
// 4-259 are the 256 bytes, and from 260 on the merged pieces.

export const MARKS = { doc: 0, task: 1, answer: 2, end: 3 };
const FIRST_BYTE = 4;
const FIRST_MERGE = FIRST_BYTE + 256;

// words with the space before them, runs of other signs, and blank space
const CHUNKS = / ?[\p{L}\p{N}]+| ?[^\s\p{L}\p{N}]+|\s+/gu;
const utf8 = new TextEncoder();
const pairKey = (a, b) => a * 65536 + b;

// Learns the merges from texts. Returns { vocab, merges: [[a, b], ...] }.
export function trainBpe(texts, vocab = 1024) {
  // every different chunk once, with how often it occurs
  const counts = new Map();
  for (const text of texts) for (const m of String(text).matchAll(CHUNKS)) counts.set(m[0], (counts.get(m[0]) || 0) + 1);
  const words = [];
  for (const [chunk, n] of counts) {
    const bytes = utf8.encode(chunk);
    if (bytes.length > 1) words.push({ ids: Array.from(bytes, (b) => b + FIRST_BYTE), n });
  }
  const merges = [];
  for (let id = FIRST_MERGE; id < vocab; id++) {
    const pairs = new Map();
    for (const w of words) {
      const { ids, n } = w;
      for (let i = 0; i + 1 < ids.length; i++) {
        const k = pairKey(ids[i], ids[i + 1]);
        pairs.set(k, (pairs.get(k) || 0) + n);
      }
    }
    // the most frequent pair (the smaller key when two are as frequent, so it's the same every time)
    let best = -1;
    let bestN = 1; // a pair seen once isn't worth a piece
    for (const [k, n] of pairs) if (n > bestN || (n === bestN && best >= 0 && k < best)) [best, bestN] = [k, n];
    if (best < 0) break;
    const a = Math.floor(best / 65536);
    const b = best % 65536;
    merges.push([a, b]);
    for (const w of words) {
      const { ids } = w;
      if (ids.length < 2) continue;
      let j = 0;
      for (let i = 0; i < ids.length; i++) {
        if (i + 1 < ids.length && ids[i] === a && ids[i + 1] === b) {
          ids[j++] = id;
          i++;
        } else ids[j++] = ids[i];
      }
      ids.length = j;
    }
  }
  return { vocab, merges };
}

export class Tokenizer {
  constructor({ vocab, merges }) {
    this.vocab = vocab;
    this.merges = merges;
    this.rank = new Map(merges.map(([a, b], i) => [pairKey(a, b), i]));
    // what each piece is made of, as bytes
    this.bytes = new Array(FIRST_MERGE + merges.length);
    for (let b = 0; b < 256; b++) this.bytes[FIRST_BYTE + b] = Uint8Array.of(b);
    merges.forEach(([a, b], i) => {
      const out = new Uint8Array(this.bytes[a].length + this.bytes[b].length);
      out.set(this.bytes[a]);
      out.set(this.bytes[b], this.bytes[a].length);
      this.bytes[FIRST_MERGE + i] = out;
    });
    this.cache = new Map(); // chunk -> its pieces
  }

  get size() {
    return FIRST_MERGE + this.merges.length;
  }

  chunk(text) {
    const known = this.cache.get(text);
    if (known) return known;
    const ids = Array.from(utf8.encode(text), (b) => b + FIRST_BYTE);
    // the earliest-learned pair first, until no learned pair is left
    while (ids.length > 1) {
      let at = -1;
      let low = Infinity;
      for (let i = 0; i + 1 < ids.length; i++) {
        const r = this.rank.get(pairKey(ids[i], ids[i + 1]));
        if (r !== undefined && r < low) [low, at] = [r, i];
      }
      if (at < 0) break;
      const [a, b] = this.merges[low];
      let j = 0;
      for (let i = 0; i < ids.length; i++) {
        if (i + 1 < ids.length && ids[i] === a && ids[i + 1] === b) {
          ids[j++] = FIRST_MERGE + low;
          i++;
        } else ids[j++] = ids[i];
      }
      ids.length = j;
    }
    if (this.cache.size < 50_000) this.cache.set(text, ids);
    return ids;
  }

  // Text as token numbers (an array).
  encode(text) {
    const out = [];
    for (const m of String(text).matchAll(CHUNKS)) for (const id of this.chunk(m[0])) out.push(id);
    return out;
  }

  // Token numbers as text (marks are left out; half a letter at the end is dropped).
  decode(ids) {
    let n = 0;
    for (const id of ids) n += this.bytes[id]?.length || 0;
    const out = new Uint8Array(n);
    let at = 0;
    for (const id of ids) {
      const b = this.bytes[id];
      if (!b) continue;
      out.set(b, at);
      at += b.length;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(out).replace(/�+$/, '');
  }
}

// A conversation as tokens: the turns so far (each a task and its answer, as
// many of the newest as fit in `room`), then the question, ready for its answer.
export function conversationTokens(tok, prompt, turns = [], room = Infinity) {
  const now = [MARKS.task, ...tok.encode(String(prompt || '').slice(-2000)), MARKS.answer];
  const before = [];
  for (const t of [...(Array.isArray(turns) ? turns : [])].reverse()) {
    const turn = [MARKS.task, ...tok.encode(String(t?.q || '').slice(-1000)), MARKS.answer, ...tok.encode(String(t?.a || '').slice(0, 1500)), MARKS.end];
    if (before.length + turn.length + now.length > room) break;
    before.unshift(...turn);
  }
  return [...before, ...now];
}
