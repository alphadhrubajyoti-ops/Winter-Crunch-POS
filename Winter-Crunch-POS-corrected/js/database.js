// Supabase client + error normalisation.
import { SUPABASE_URL, SUPABASE_ANON_KEY, isConfigured } from '../config/supabase.js';

export let sb = null;
export { isConfigured };

export function initClient() {
  if (sb || !isConfigured() || !window.supabase) return sb;
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    global: { fetch: async (input, options = {}) => {
      // Bound stalled WebView requests without retrying financial mutations.
      const controller = new AbortController();
      const signal = options.signal;
      const abort = () => controller.abort();
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, 12000);
      try { return await fetch(input, { ...options, signal: controller.signal }); }
      finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    } }
  });
  return sb;
}

// kind: 'network' (retry later) | 'auth' (sign in again / not allowed) | 'rejected' (the data itself is invalid)
export class DbError extends Error {
  constructor(message, kind, code, status) { super(message); this.name = 'DbError'; this.kind = kind; this.code = code; this.status = status; }
}
export function classify(err, status) {
  const msg = `${err?.message || ''} ${err?.details || ''}`;
  if (/abort|timed? ?out|failed to fetch|networkerror|network request failed|load failed|fetch failed|econn|enotfound|offline/i.test(msg)) return 'network';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'network';
  if (status === 0 || status >= 500) return 'network';
  if (status === 401 || status === 403 || err?.code === 'PGRST301' || err?.code === '42501' || /jwt|not authorised|permission denied|row-level security/i.test(msg)) return 'auth';
  return 'rejected';
}
export function wrap(err, status) {
  if (err instanceof DbError) return err;
  const kind = classify(err, status);
  let message = err?.message || 'Something went wrong';
  if (kind === 'network') message = 'No connection to the server';
  else if (kind === 'auth') message = 'Not signed in as the administrator. Sign in again.';
  return new DbError(message, kind, err?.code, status);
}

export async function rpc(fn, args = {}, { timeout = 0 } = {}) {
  let timer;
  try {
    let b = sb.rpc(fn, args);
    if (timeout) { const c = new AbortController(); timer = setTimeout(() => c.abort(), timeout); b = b.abortSignal(c.signal); }
    const { data, error, status } = await b;
    if (error) throw wrap(error, status);
    return data;
  } catch (e) { throw wrap(e); } finally { clearTimeout(timer); }
}
export async function run(builder) {
  try {
    const { data, error, status } = await builder;
    if (error) throw wrap(error, status);
    return data;
  } catch (e) { throw wrap(e); }
}
