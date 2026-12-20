// Customer-facing display page. Signed out: it can only read one receipt through a secret, expiring token.
import { SUPABASE_URL, SUPABASE_ANON_KEY, isConfigured } from '../config/supabase.js';
import { customerHTML } from './customer-view.js';

const view = document.getElementById('view'), note = document.getElementById('dnote');
const token = new URLSearchParams(location.search).get('s');
const say = t => { note.textContent = t; };
if (!isConfigured() || !token || token.length < 24) { view.innerHTML = '<div class="cv"><div class="cv-idle"><h1>Display link not valid</h1><p>Ask the cashier for a new link.</p></div></div>'; }
else {
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  let last = '';
  async function tick() {
    try {
      const { data, error } = await client.rpc('get_display_session', { p_token: token });
      if (error) throw error;
      if (data == null) { clearInterval(timer); view.innerHTML = '<div class="cv"><div class="cv-idle"><h1>Display session ended</h1><p>This link has expired or was closed by the cashier.</p></div></div>'; say(''); return; }
      say('');
      const s = JSON.stringify(data);
      if (s !== last) { last = s; view.innerHTML = customerHTML({ brand: data.brand, receipt: data.kind === 'receipt' ? data.receipt : null }); }
    } catch { say('Reconnecting…'); }
  }
  const timer = setInterval(tick, 2000); tick();
  document.getElementById('dfs').addEventListener('click', e => { document.documentElement.requestFullscreen?.().catch(() => {}); e.target.remove(); });
  navigator.wakeLock?.request('screen').catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); });
}
