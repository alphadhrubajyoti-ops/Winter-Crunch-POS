// App boot: configuration check, admin gate, router, status pill, service worker.
import { initClient, isConfigured, sb, rpc } from './database.js';
import { checkAdmin } from './auth.js';
import { setTransport, startSync, summary } from './offline.js';
import { loadSettings } from './settings.js';
import * as dashboard from './dashboard.js';
import * as sales from './sales.js';
import * as products from './products.js';
import * as orders from './orders.js';
import * as expenses from './expenses.js';
import * as reports from './reports.js';
import * as settings from './settings.js';
import { $, $$, toast, isOnline } from './util.js';

const pages = { dashboard, sale: sales, products, orders, expenses, reports, settings };
let current = null;

function route() {
  const name = pages[location.hash.slice(1)] ? location.hash.slice(1) : 'sale';
  if (current && current !== name) pages[current].hide?.();
  current = name;
  $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
  $$('.nav a').forEach(a => a.classList.toggle('active', a.dataset.page === name));
  window.scrollTo(0, 0);
  pages[name].show?.();
}
async function updateStatus() {
  const s = await summary(), el = $('#netStatus'), on = isOnline();
  el.classList.toggle('offline', !on); el.classList.toggle('pending', on && (s.pending || s.failed) > 0);
  const label = !on ? (s.pending ? `Offline · ${s.pending} to upload` : 'Offline') : s.syncing ? 'Uploading…' : s.failed ? `${s.failed} failed` : s.pending ? `Online · ${s.pending} to upload` : 'Online';
  $('span', el).textContent = label;
}
function showSetup() {
  document.body.innerHTML = `<div class="login-wrap"><div class="card login-card"><img class="logo" src="assets/logo.svg" alt=""><h1>Setup needed</h1>
    <p class="muted">Supabase is not connected yet. Open <b>config/supabase.js</b>, paste your Project URL and publishable key, then reload.</p>
    <p class="muted small">See README.md, step 3.</p></div></div>`;
}
async function boot() {
  if (!isConfigured()) return showSetup();
  initClient();
  const a = await checkAdmin();
  if (!a.ok) { location.replace('login.html'); return; }
  setTransport(payload => rpc('create_order', { p: payload }, { timeout: 12000 }));
  await loadSettings();
  Object.values(pages).forEach(p => p.init?.());
  window.addEventListener('hashchange', route);
  let first = true;
  const net = () => { updateStatus(); if (!first) toast(isOnline() ? 'Back online' : 'You are offline. Orders are saved on this device.', isOnline() ? 'success' : 'error'); };
  window.addEventListener('online', net); window.addEventListener('offline', net); window.addEventListener('wcc:sync', updateStatus);
  $('#settingsBtn').addEventListener('click', () => { location.hash = '#settings'; });
  $('#netStatus').addEventListener('click', () => { location.hash = '#orders'; });
  sb.auth.onAuthStateChange(evt => { if (evt === 'SIGNED_OUT' && isOnline()) location.replace('login.html'); });
  await startSync(); updateStatus(); route(); first = false; window.wccBootReady?.();
  if (a.offline) toast('Offline mode. Orders will upload when you reconnect.');
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker failed', err));
boot().catch(err => { console.error(err); window.wccBootFailed?.(); toast('Startup problem: ' + err.message, 'error'); });
