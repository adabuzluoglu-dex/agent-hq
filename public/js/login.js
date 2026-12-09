// The sign-in page, for other devices (login.html): a name and a password
// (and the authenticator app's code when the account has that second step),
// or the server's access code. It goes back where it came from afterwards.

import { LANGUAGES, loadLanguage, t } from './i18n.js';

const $ = (s) => document.querySelector(s);
const form = $('#login-form');
const error = $('#login-error');
let codeMode = false; // signing in with the access code

const saved = (() => {
  try {
    return localStorage.getItem('hq-lang') || '';
  } catch {
    return '';
  }
})();
const lang = saved || (navigator.language || 'en').slice(0, 2);
const select = $('#login-lang');
select.innerHTML = Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
select.value = LANGUAGES[lang] ? lang : 'en';
await loadLanguage(select.value);
select.addEventListener('change', async () => {
  try {
    localStorage.setItem('hq-lang', select.value);
  } catch {
    // (private window)
  }
  await loadLanguage(select.value);
  showMode();
  showSecure();
});

// where to go once signed in (only a page of this server)
const next = (() => {
  const n = new URLSearchParams(location.search).get('next') || '/';
  return n.startsWith('/') && !n.startsWith('//') ? n : '/';
})();

let me = null;
try {
  me = await (await fetch('/auth/me')).json();
  if (me.signedIn) location.replace(next);
} catch {
  // (it shows the form)
}
// no accounts yet: the access code is the only way in
if (me && !me.accounts) codeMode = true;

function showMode() {
  $('#row-name').hidden = codeMode;
  $('#pw-label').textContent = t(codeMode ? 'login.accessCode' : 'login.password');
  form.password.autocomplete = codeMode ? 'off' : 'current-password';
  $('#login-mode').textContent = t(codeMode ? 'login.useAccount' : 'login.useCode');
  $('#login-mode').hidden = Boolean(me && !me.accounts);
}
function showSecure() {
  $('#login-secure').textContent = location.protocol === 'https:' ? `🔒 ${t('login.secure')}` : `⚠️ ${t('login.notSecure')}`;
  $('#login-secure').title = location.protocol === 'https:' ? '' : t('login.notSecureHint');
}
showMode();
showSecure();
(codeMode ? form.password : form.name).focus();

$('#login-mode').addEventListener('click', () => {
  codeMode = !codeMode;
  $('#row-code').hidden = true;
  showMode();
  (codeMode ? form.password : form.name).focus();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.hidden = true;
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    const res = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: codeMode ? '' : form.name.value.trim(), password: form.password.value, code: form.code.value.replace(/\s/g, ''), remember: form.remember.checked }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      try {
        localStorage.removeItem('hq-token'); // (an old link's code: the session is used now)
      } catch {
        // (private window)
      }
      location.replace(next);
      return;
    }
    if (data.error === 'access.needCode') {
      $('#row-code').hidden = false;
      form.code.focus();
      return;
    }
    error.textContent = t(data.error || 'login.failed', data.vars || {});
    error.hidden = false;
    if (data.error === 'access.wrongCode') form.code.select();
    else form.password.select();
  } catch {
    error.textContent = t('login.offline');
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});
