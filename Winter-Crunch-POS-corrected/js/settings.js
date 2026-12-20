// Branding, sound, device and account settings (stored in Supabase app_settings + Storage).
import { sb, run } from './database.js';
import { kvGet, kvSet, summary, flush } from './offline.js';
import { $, esc, toast, isOnline, confirmDialog, emit } from './util.js';
import { soundOn, setSoundOn, playSuccess } from './sound.js';
import { signOut, changePassword, currentEmail } from './auth.js';

export const APP_VERSION = '1.0.0';
export const DEFAULTS = {
  cafe_name: 'Winter Crunch Cafe', event_name: 'Food FISTA',
  receipt_footer: 'Thank you for visiting Winter Crunch Cafe! Merry Christmas!', logo_url: null
};
export let settings = { ...DEFAULTS };
let logoSrcValue = 'assets/logo.svg';
export const logoSrc = () => logoSrcValue;
export const brandLogoURL = () => settings.logo_url || new URL('assets/logo.svg', location.href).href;
export const brand = () => ({ name: settings.cafe_name, event: settings.event_name, logo: brandLogoURL(), footer: settings.receipt_footer });

const blobToDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

async function refreshLogo() {
  const url = settings.logo_url;
  if (!url) { logoSrcValue = 'assets/logo.svg'; return; }
  let data = await kvGet('logo:' + url).catch(() => null);
  if (!data && isOnline()) {
    try { data = await blobToDataURL(await (await fetch(url, { cache: 'force-cache' })).blob()); await kvSet('logo:' + url, data); } catch { /* use URL */ }
  }
  logoSrcValue = data || url;
}
export function applyBranding() {
  document.querySelectorAll('#brandLogo').forEach(i => { i.src = logoSrcValue; });
  const n = $('#brandName'), e = $('#brandEvent');
  if (n) n.textContent = settings.cafe_name;
  if (e) e.textContent = settings.event_name || '';
  document.title = settings.cafe_name + ' POS';
}
export async function loadSettings() {
  try {
    if (!isOnline()) throw new Error('Offline');
    const row = await run(sb.from('app_settings').select('*').eq('id', 1).maybeSingle());
    if (row) { settings = { ...DEFAULTS, ...row }; await kvSet('settings', settings); }
  } catch {
    const cached = await kvGet('settings').catch(() => null);
    if (cached) settings = { ...DEFAULTS, ...cached };
  }
  await refreshLogo(); applyBranding();
}

// PNG data URL of the logo (for PDFs; works offline once the logo has been seen)
let pngCache = { src: null, data: null };
export async function getLogoPng() {
  const src = logoSrcValue;
  if (pngCache.src === src) return pngCache.data;
  try {
    const img = new Image(); img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; setTimeout(() => rej(new Error('logo timeout')), 3000); });
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 256, 256);
    pngCache = { src, data: c.toDataURL('image/png') };
  } catch { pngCache = { src, data: null }; }
  return pngCache.data;
}

async function resizeToPng(file, max = 512) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('That file is not a readable image.')); img.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Could not process the image.')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
const storagePath = url => { const m = url && url.match(/\/branding\/([^?]+)/); return m ? decodeURIComponent(m[1]) : null; };

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; renderDevice(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; renderDevice(); toast('App installed', 'success'); });

const root = () => $('#page-settings');
export function init() {
  root().innerHTML = `
  <div class="page-head"><h1>Settings</h1></div>
  <div class="settings-grid">
    <section class="card"><h2>Cafe branding</h2>
      <div class="logo-row"><img id="setLogo" class="logo-prev" alt="Cafe logo">
        <div class="logo-btns"><label class="btn btn-ghost" for="logoFile">Upload logo</label><input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" hidden>
        <button class="btn btn-quiet" id="logoReset">Use default logo</button></div></div>
      <form id="brandForm" novalidate>
        <div class="field"><label for="sName">Cafe name</label><input class="input" id="sName" maxlength="60"></div>
        <div class="field"><label for="sEvent">Event name</label><input class="input" id="sEvent" maxlength="60"></div>
        <div class="field"><label for="sFooter">Receipt footer</label><textarea class="input" id="sFooter" rows="2" maxlength="200"></textarea></div>
        <button class="btn btn-primary" type="submit">Save branding</button>
      </form></section>
    <section class="card"><h2>Order sound</h2>
      <label class="switch"><input type="checkbox" id="sSound"><span>Play a chime when an order is saved and payment is confirmed</span></label>
      <button class="btn btn-ghost" id="sTest" style="margin-top:12px">Play test sound</button>
      <p class="muted small">This setting is kept on this device. The chime plays once per order.</p></section>
    <section class="card"><h2>This device</h2><div id="devInfo"></div></section>
    <section class="card"><h2>Account</h2><div id="acctEmail" class="muted"></div>
      <form id="pwForm" novalidate style="margin-top:12px">
        <div class="field"><label for="pw1">New password</label><input class="input" type="password" id="pw1" autocomplete="new-password" minlength="8"></div>
        <div class="field"><label for="pw2">Repeat new password</label><input class="input" type="password" id="pw2" autocomplete="new-password"></div>
        <button class="btn btn-ghost" type="submit">Change password</button></form>
      <button class="btn btn-danger" id="sOut" style="margin-top:16px">Sign out</button></section>
  </div>`;
  const r = root();
  $('#logoFile', r).addEventListener('change', onLogoFile);
  $('#logoReset', r).addEventListener('click', resetLogo);
  $('#brandForm', r).addEventListener('submit', saveBrand);
  $('#sSound', r).addEventListener('change', e => { setSoundOn(e.target.checked); toast(e.target.checked ? 'Sound on' : 'Sound off'); });
  $('#sTest', r).addEventListener('click', () => { if (!soundOn()) return toast('Turn the sound on first', 'error'); playSuccess(null, { force: true }); });
  $('#pwForm', r).addEventListener('submit', savePw);
  $('#sOut', r).addEventListener('click', doSignOut);
  window.addEventListener('wcc:sync', () => { if (r.classList.contains('active')) renderDevice(); });
}
export async function show() {
  const r = root();
  $('#setLogo', r).src = logoSrcValue;
  $('#sName', r).value = settings.cafe_name; $('#sEvent', r).value = settings.event_name || ''; $('#sFooter', r).value = settings.receipt_footer || '';
  $('#sSound', r).checked = soundOn();
  currentEmail().then(m => { $('#acctEmail', r).textContent = m ? 'Signed in as ' + m : ''; }).catch(() => {});
  renderDevice();
}
async function renderDevice() {
  const box = $('#devInfo'); if (!box) return;
  const s = await summary();
  box.innerHTML = `<div class="kv"><span>Connection</span><b>${isOnline() ? 'Online' : 'Offline'}</b></div>
    <div class="kv"><span>Orders waiting to upload</span><b>${s.pending}</b></div>
    <div class="kv"><span>Orders that failed to upload</span><b>${s.failed}</b></div>
    <div class="kv"><span>App version</span><b>${APP_VERSION}</b></div>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn btn-ghost" id="devSync" ${isOnline() && s.pending ? '' : 'disabled'}>Upload now</button>
      ${deferredInstall ? '<button class="btn btn-primary" id="devInstall">Install app</button>' : ''}
    </div>
    ${deferredInstall ? '' : '<p class="muted small">To install on Android: open the Chrome menu and choose Install app or Add to Home screen.</p>'}`;
  $('#devSync')?.addEventListener('click', () => flush().then(() => toast('Upload attempted')));
  $('#devInstall')?.addEventListener('click', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; renderDevice(); });
}
function needOnline() { if (!isOnline()) { toast('Connect to the internet to change settings', 'error'); return false; } return true; }
async function saveBrand(e) {
  e.preventDefault(); if (!needOnline()) return;
  const name = $('#sName').value.trim();
  if (!name) return toast('Cafe name is required', 'error');
  try {
    if (!isOnline()) throw new Error('Offline');
    const row = await run(sb.from('app_settings').update({ cafe_name: name, event_name: $('#sEvent').value.trim(), receipt_footer: $('#sFooter').value.trim() }).eq('id', 1).select().single());
    settings = { ...DEFAULTS, ...row }; await kvSet('settings', settings); applyBranding(); emit('wcc:branding'); toast('Branding saved', 'success');
  } catch (err) { toast(err.message, 'error'); }
}
async function setLogoUrl(url, oldUrl) {
  const row = await run(sb.from('app_settings').update({ logo_url: url }).eq('id', 1).select().single());
  settings = { ...DEFAULTS, ...row }; await kvSet('settings', settings); await refreshLogo(); applyBranding();
  $('#setLogo').src = logoSrcValue; emit('wcc:branding');
  const old = storagePath(oldUrl); if (old) sb.storage.from('branding').remove([old]).catch(() => {});
}
async function onLogoFile(e) {
  const file = e.target.files[0]; e.target.value = ''; if (!file || !needOnline()) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Choose a PNG, JPG or WebP image', 'error');
  if (file.size > 8 * 1024 * 1024) return toast('Image is too large (max 8 MB)', 'error');
  try {
    const blob = await resizeToPng(file);
    const path = `logo-${Date.now()}.png`;
    const { error } = await sb.storage.from('branding').upload(path, blob, { contentType: 'image/png', cacheControl: '31536000' });
    if (error) throw new Error(error.message);
    const url = sb.storage.from('branding').getPublicUrl(path).data.publicUrl;
    await setLogoUrl(url, settings.logo_url); toast('Logo updated', 'success');
  } catch (err) { toast(err.message, 'error'); }
}
async function resetLogo() {
  if (!settings.logo_url || !needOnline()) return;
  try { await setLogoUrl(null, settings.logo_url); toast('Default logo restored', 'success'); } catch (err) { toast(err.message, 'error'); }
}
async function savePw(e) {
  e.preventDefault(); if (!needOnline()) return;
  const a = $('#pw1').value, b = $('#pw2').value;
  if (a !== b) return toast('Passwords do not match', 'error');
  try { await changePassword(a); e.target.reset(); toast('Password changed', 'success'); } catch (err) { toast(err.message, 'error'); }
}
async function doSignOut() {
  const s = await summary();
  const ok = await confirmDialog({ title: 'Sign out?', confirmText: 'Sign out', danger: true,
    message: s.pending || s.failed ? `${s.pending + s.failed} order(s) are not uploaded yet. They stay safely on this device and upload after you sign in again.` : 'You will need your email and password to sign back in.' });
  if (!ok) return;
  await signOut(); location.replace('login.html');
}
