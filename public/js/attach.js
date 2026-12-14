// Files picked to go with one task or one chat message (📎, dropped on the
// box, or pasted into it). Each is sent to the server as soon as it is
// picked (POST /api/files: it waits there in the staging box), so pressing
// Send only names them; the task or the message then takes them
// (server/uploads.js). A box keeps its files while the page is redrawn.
import { api, features, sendFile } from './transport.js';
import { fileKind } from './models.js';

export const MAX_GIVEN = 10; // as server/uploads.js
const ICONS = { image: '🖼️', pdf: '📕', text: '📄', office: '📝', archive: '🗜️', other: '📦' };
export const fileIcon = (kind) => ICONS[kind] || '📄';
export const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let nextKey = 1;

export class Attachments {
  // onChange(): the chips to draw again; say(key, vars): a message for the user
  constructor({ onChange = () => {}, say = () => {} } = {}) {
    this.items = []; // { key, name, size, kind, status: 'sending'|'ready'|'failed', id, url, error }
    this.onChange = onChange;
    this.say = say;
  }

  // Files from the 📎 button, a drop or a paste.
  add(fileList) {
    for (const file of [...(fileList || [])]) {
      if (this.items.length >= MAX_GIVEN) {
        this.say('attach.max', { n: MAX_GIVEN });
        break;
      }
      if (file.size > features.uploadMax) {
        this.say('files.tooBig', { file: file.name, max: sizeText(features.uploadMax) });
        continue;
      }
      if (!file.size) {
        this.say('attach.empty', { file: file.name });
        continue;
      }
      // (a pasted screenshot is "image.png": give it a better name)
      const name = file.name && file.name !== 'image.png' ? file.name : `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      const kind = fileKind(name);
      const item = { key: `a${nextKey++}`, name, size: file.size, kind, status: 'sending', id: '', url: kind === 'image' ? URL.createObjectURL(file) : '', error: '' };
      this.items.push(item);
      sendFile(`/api/files?name=${encodeURIComponent(name)}`, file)
        .then((meta) => {
          item.id = meta.id;
          item.name = meta.name || item.name;
          item.status = 'ready';
          // removed while it was on its way: the server forgets it too
          if (!this.items.includes(item)) api(`/api/files/${encodeURIComponent(meta.id)}`, { method: 'DELETE' }).catch(() => {});
        })
        .catch((err) => {
          item.status = 'failed';
          item.error = err.message;
          this.say(err.message, { file: name, max: sizeText(features.uploadMax) });
        })
        .finally(() => this.onChange());
    }
    this.onChange();
  }

  remove(key) {
    const item = this.items.find((x) => x.key === key);
    if (!item) return;
    this.items.splice(this.items.indexOf(item), 1);
    if (item.id) api(`/api/files/${encodeURIComponent(item.id)}`, { method: 'DELETE' }).catch(() => {});
    if (item.url) URL.revokeObjectURL(item.url);
    this.onChange();
  }

  get busy() {
    return this.items.some((x) => x.status === 'sending');
  }

  get count() {
    return this.items.filter((x) => x.status === 'ready').length;
  }

  ids() {
    return this.items.filter((x) => x.status === 'ready').map((x) => x.id);
  }

  // Sent: the server has them now (moved into the task's or the message's box).
  clear() {
    for (const x of this.items) if (x.url) URL.revokeObjectURL(x.url);
    this.items = [];
    this.onChange();
  }

  // The chips: a small picture or an icon, the name, the size, ✕.
  html(t) {
    return this.items
      .map((x) => {
        const state = x.status === 'sending' ? `<span class="att-state" aria-label="${escAttr(t('attach.sending'))}">⏳</span>` : x.status === 'failed' ? `<span class="att-state bad" title="${escAttr(t(x.error || 'attach.failed', { file: x.name }))}">⚠️</span>` : '';
        const pic = x.url ? `<img alt="" src="${escAttr(x.url)}" />` : `<span class="att-icon" aria-hidden="true">${fileIcon(x.kind)}</span>`;
        return `<span class="att-chip ${x.status}" title="${escAttr(`${x.name} · ${sizeText(x.size)}`)}">${pic}<span class="att-name">${escAttr(x.name)}</span><small>${escAttr(sizeText(x.size))}</small>${state}<button type="button" class="att-x" data-att-remove="${escAttr(x.key)}" aria-label="${escAttr(t('attach.remove', { file: x.name }))}">✕</button></span>`;
      })
      .join('');
  }
}

// The files a dragged thing carries (only files: dragged text is left to the box).
export const draggedFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
