// Single-administrator email/password authentication (Supabase Auth).
import { sb, rpc } from './database.js';

const FLAG = 'wcc_authed';
const online = () => navigator.onLine !== false;

// Returns { ok, offline?, reason? }. The server (RLS) is the real gate; this only decides which screen to show.
export async function checkAdmin() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return online() ? { ok: false } : (localStorage.getItem(FLAG) === '1' ? { ok: true, offline: true } : { ok: false });
  if (!online()) return { ok: true, offline: true };
  try {
    const admin = await rpc('is_admin');
    if (!admin) { await sb.auth.signOut(); localStorage.removeItem(FLAG); return { ok: false, reason: 'not-admin' }; }
    localStorage.setItem(FLAG, '1');
    return { ok: true, email: session.user.email };
  } catch (e) {
    if (e.kind === 'network') return { ok: true, offline: true };
    return { ok: false };
  }
}
export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(/invalid login/i.test(error.message) ? 'Wrong email or password.' : error.message);
  let admin = false;
  try { admin = await rpc('is_admin'); } catch (e) { await sb.auth.signOut(); throw new Error(e.message); }
  if (!admin) {
    await sb.auth.signOut();
    throw new Error('This account is not the authorised administrator. Run supabase/02_make_admin.sql with this email.');
  }
  localStorage.setItem(FLAG, '1');
}
export async function signOut() {
  localStorage.removeItem(FLAG);
  // Clear the local session even if the network is unavailable.
  try { await Promise.race([sb.auth.signOut({ scope: 'local' }), new Promise(resolve => setTimeout(resolve, 2500))]); }
  catch { /* continue to login */ }
  try {
    const host = new URL(sb.supabaseUrl).hostname.split('.')[0];
    localStorage.removeItem(`sb-${host}-auth-token`);
  } catch { /* storage may be unavailable */ }
}
export async function sendReset(email) {
  const redirectTo = new URL('login.html', location.href).href;
  const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw new Error(error.message);
}
export async function changePassword(password) {
  if (password.length < 8) throw new Error('Use at least 8 characters.');
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}
export async function currentEmail() {
  const { data: { session } } = await sb.auth.getSession();
  return session?.user?.email || '';
}
