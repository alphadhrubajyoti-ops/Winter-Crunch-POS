import { initClient, isConfigured, sb } from './database.js';
import { checkAdmin, signIn, sendReset, changePassword } from './auth.js';
import { $ } from './util.js';

const msg = (t, err = true) => { const m = $('#loginMsg'); m.textContent = t; m.className = 'form-err' + (err ? '' : ' okmsg'); };
const show = id => ['loginForm', 'resetForm', 'newPwForm'].forEach(f => { $('#' + f).hidden = f !== id; msg(''); });

(async function () {
  if (!isConfigured()) { window.wccBootReady?.(); show(''); $('#loginForm').hidden = true; msg('Supabase is not configured yet. Open config/supabase.js and paste your Project URL and publishable key.'); return; }
  initClient();
  const recovery = /type=recovery/.test(location.hash);
  sb.auth.onAuthStateChange(evt => { if (evt === 'PASSWORD_RECOVERY') show('newPwForm'); });
  if (recovery) show('newPwForm');

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); const btn = $('#loginBtn'); btn.disabled = true; msg('');
    try { await signIn($('#email').value, $('#password').value); location.replace('index.html'); }
    catch (err) { msg(navigator.onLine ? err.message : 'You are offline. Sign in needs the internet.'); btn.disabled = false; }
  });
  $('#forgotLink').addEventListener('click', () => { show('resetForm'); $('#resetEmail').value = $('#email').value; });
  $('#backLink').addEventListener('click', () => show('loginForm'));
  $('#resetForm').addEventListener('submit', async e => {
    e.preventDefault(); const btn = $('#resetBtn'); btn.disabled = true;
    try { await sendReset($('#resetEmail').value); msg('If that email belongs to the administrator, a reset link has been sent.', false); }
    catch (err) { msg(err.message); } btn.disabled = false;
  });
  $('#newPwForm').addEventListener('submit', async e => {
    e.preventDefault(); const a = $('#np1').value, b = $('#np2').value;
    if (a !== b) return msg('Passwords do not match.');
    try { await changePassword(a); msg('Password updated. Opening the app…', false); setTimeout(() => location.replace('index.html'), 900); }
    catch (err) { msg(err.message); }
  });
  window.wccBootReady?.();
  if (!recovery && navigator.onLine) {
    try {
      const a = await checkAdmin();
      if (a.ok && !document.activeElement?.closest('form')) location.replace('index.html');
      else if (a.reason === 'not-admin') msg('That account is not the authorised administrator.');
    } catch { /* sign-in remains available */ }
  }
})();
