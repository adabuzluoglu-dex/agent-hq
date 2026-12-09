// The sign-in page, for other devices (login.html): a name and a password
// (and the authenticator app's code when the account has that second step),
// or the server's access code. It goes back where it came from afterwards.
// With an invite link (?invite=…) it makes the person's account instead:
// they choose their name and password, and the role is the one the admin
// chose for the link.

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

// an invite link: what it offers (or why it doesn't work)
const inviteCode = new URLSearchParams(location.search).get('invite') || '';
let invite = null;
let inviteError = '';
if (inviteCode) {
  try {
    const r = await fetch(`/auth/invite?code=${encodeURIComponent(inviteCode)}`);
    const d = await r.json().catch(() => ({}));
    if (r.ok) invite = d;
    else inviteError = d.error || 'access.badInvite';
  } catch {
    inviteError = 'login.offline';
  }
}

let me = null;
try {
  me = await (await fetch('/auth/me')).json();
  if (me.signedIn && !invite) location.replace(next);
} catch {
  // (it shows the form)
}
// no accounts yet: the access code is the only way in
if (me && !me.accounts) codeMode = true;

function showMode() {
  if (invite) return showInvite();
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
// making one's account from an invite link
function showInvite() {
  $('#login-invite').hidden = false;
  $('#login-invite').textContent = t('login.invited', { role: t(`srv.role.${invite.role}`), until: new Date(invite.expiresAt).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) + (invite.note ? ` · ${invite.note}` : '');
  document.querySelector('.login-sub').textContent = t('login.inviteSub');
  $('#row-name').hidden = false;
  $('#row-name span').textContent = t('login.chooseName');
  $('#pw-label').textContent = t('login.choosePassword');
  $('#row-password2').hidden = false;
  form.password.autocomplete = 'new-password';
  form.password.minLength = 8;
  form.name.required = true;
  form.querySelector('button[type=submit]').textContent = t('login.makeAccount');
  $('#login-mode').hidden = true;
}
showMode();
showSecure();
if (inviteError) {
  error.textContent = t(inviteError);
  error.hidden = false;
}
(codeMode && !invite ? form.password : form.name).focus();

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
  if (invite && form.password.value !== form.password2.value) {
    error.textContent = t('login.notSame');
    error.hidden = false;
    form.password2.select();
    return;
  }
  button.disabled = true;
  try {
    const res = invite
      ? await fetch('/auth/invite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: inviteCode, name: form.name.value.trim(), password: form.password.value, remember: form.remember.checked }) })
      : await fetch('/auth/login', {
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
