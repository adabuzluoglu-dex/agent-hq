// Tiny translation helper. Add a language by dropping a JSON file into
// /locales and listing it in LANGUAGES.
export const LANGUAGES = { en: 'English', tr: 'Türkçe' };

let current = {};
let fallback = {};

export async function loadLanguage(code) {
  // The single-file web version ships its translations inline.
  const get = async (c) => globalThis.HQ_LOCALES?.[c] ?? (await fetch(`locales/${c}.json`)).json();
  if (!Object.keys(fallback).length) fallback = await get('en');
  current = code === 'en' || !LANGUAGES[code] ? fallback : await get(code);
  document.documentElement.lang = LANGUAGES[code] ? code : 'en';
  applyStatic();
}

// Only the language's own entries: text like "constructor" isn't a key.
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

export function t(key, vars = {}) {
  const text = String(own(current, key) ?? own(fallback, key) ?? key);
  return text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

// Elements with data-i18n="key" (text) or data-i18n-placeholder / -title.
export function applyStatic(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
}
