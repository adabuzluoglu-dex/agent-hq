// Pictures from whatever can make them: the image AI on this PC (images.js:
// ComfyUI or a Stable Diffusion WebUI) when there is one, else Gemini's
// image model with the user's Gemini key. The team's generate_image and the
// Chat's make_picture both use it, so a PC without an image AI still gets
// pictures once Gemini is connected.

import { ImageError } from './images.js';
import { geminiAllModels, geminiImage, mediaModels } from './gemini.js';

// a shape as Gemini's aspect ratio
const ASPECT = { square: '1:1', portrait: '3:4', landscape: '4:3', tall: '9:16', wide: '16:9' };

// A picture's size from its first bytes (PNG or JPEG).
export function pictureSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      // (a frame's header: its height and width; not the tables that share the range)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return { width: 0, height: 0 };
}

export class Pictures {
  constructor({ images = null, config, coach = null }) {
    this.images = images;
    this.config = config;
    this.coach = coach;
    this.media = null; // { key, at, image }: Gemini's image model for the key (asked once an hour)
  }

  geminiKey() {
    return this.config.data.offline ? '' : this.config.data.coachGeminiKey || '';
  }

  // Who makes them now: 'local' (this PC), 'gemini', or '' (nothing can).
  get maker() {
    return this.images?.ready ? 'local' : this.geminiKey() ? 'gemini' : '';
  }

  get ready() {
    return Boolean(this.maker);
  }

  async geminiModel() {
    const key = this.geminiKey();
    if (this.media && this.media.key === key && Date.now() - this.media.at < 3_600_000) return this.media.image;
    const models = await geminiAllModels({ apiKey: key, baseURL: this.coach?.urls?.gemini || '' });
    this.media = { key, at: Date.now(), image: mediaModels(models).image };
    return this.media.image;
  }

  // [{ png (the picture's bytes), ext, mime, width, height, seed, model }]
  async generate({ prompt, negative = '', shape = 'square', count = 1, seed = null }, { signal, onProgress } = {}) {
    if (this.images?.ready) return this.images.generate({ prompt, negative, shape, count, seed }, { signal, onProgress });
    const key = this.geminiKey();
    if (!key) {
      if (this.images) return this.images.generate({ prompt, negative, shape, count, seed }, { signal, onProgress });
      throw new ImageError('img.notFound');
    }
    const text = String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    if (!text) throw new ImageError('img.noPrompt');
    let model;
    try {
      model = await this.geminiModel();
    } catch (err) {
      throw new ImageError('img.failed', err.detail || err.message);
    }
    if (!model) throw new ImageError('img.noModel', 'Gemini: no image model for this key');
    const n = Math.max(1, Math.min(4, Number(count) || 1));
    const out = [];
    for (let i = 0; i < n; i++) {
      onProgress?.(i / n);
      let pic;
      try {
        pic = await geminiImage({ apiKey: key, baseURL: this.coach?.urls?.gemini || '', model, prompt: negative ? `${text}. Leave out: ${negative}` : text, aspect: ASPECT[shape] || '1:1', signal });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new ImageError('img.failed', err.detail || err.message);
      }
      const size = pictureSize(pic.buffer);
      out.push({ png: pic.buffer, mime: pic.mime, ext: /jpe?g/i.test(pic.mime) ? 'jpg' : 'png', width: size.width, height: size.height, seed: 0, model: `Gemini ${model}` });
    }
    onProgress?.(1);
    return out;
  }
}
