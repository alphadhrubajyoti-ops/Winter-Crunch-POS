// IndexedDB key-value cache + order outbox + sync engine.
// Every order is written to the outbox FIRST, then sent to Supabase through the
// idempotent create_order() function. An order is only removed/overwritten by the
// server's answer, never silently dropped.
const DB_NAME = 'wcc-pos';
let dbp;
function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { const db = r.result; db.createObjectStore('outbox', { keyPath: 'id' }); db.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode); let out;
    const rq = fn(t.objectStore(store)); if (rq) rq.onsuccess = () => { out = rq.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}
export const kvGet = k => tx('kv', 'readonly', s => s.get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
export const kvDel = k => tx('kv', 'readwrite', s => s.delete(k));
export const outboxGet = id => tx('outbox', 'readonly', s => s.get(id));
export const outboxPut = rec => tx('outbox', 'readwrite', s => s.put(rec));
export const outboxDelete = id => tx('outbox', 'readwrite', s => s.delete(id));
export const outboxAll = () => tx('outbox', 'readonly', s => s.getAll()).then(a => (a || []).sort((x, y) => x.saved_at.localeCompare(y.saved_at)));

const bus = typeof window !== 'undefined' ? window : new EventTarget();
function emit(name, detail) { const e = new Event(name); e.detail = detail; bus.dispatchEvent(e); }
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

let transport = async () => { throw Object.assign(new Error('No transport'), { kind: 'network' }); };
export const setTransport = fn => { transport = fn; };

export async function summary() {
  const all = await outboxAll();
  const c = { local: 0, syncing: 0, failed: 0, synced: 0 };
  all.forEach(r => { c[r.state] = (c[r.state] || 0) + 1; });
  return { ...c, pending: c.local + c.syncing, total: all.length };
}
async function notify() { emit('wcc:sync', await summary()); }

let chain = Promise.resolve();
const locked = fn => (chain = chain.then(fn, fn));

async function syncOne(rec) {
  rec.state = 'syncing'; rec.attempts = (rec.attempts || 0) + 1; rec.error = null;
  await outboxPut(rec); await notify();
  try {
    const res = await transport(rec.payload);
    rec.state = 'synced'; rec.server = res; rec.synced_at = new Date().toISOString(); rec.error = null;
    await outboxPut(rec); await notify();
    return 'ok';
  } catch (e) {
    if (e && (e.kind === 'network' || e.kind === 'auth')) {       // keep safely on the device and retry later
      rec.state = 'local'; rec.error = e.kind === 'auth' ? 'Sign in again to upload this order' : 'Waiting for connection';
      await outboxPut(rec); await notify();
      return 'stop';
    }
    rec.state = 'failed'; rec.error = e?.message || 'Rejected by server';
    await outboxPut(rec); await notify();
    return 'failed';
  }
}

// Upload every waiting order, oldest first. Safe to call at any time.
export function flush() {
  return locked(async () => {
    if (!online()) return summary();
    const queue = (await outboxAll()).filter(r => r.state === 'local' || r.state === 'syncing');
    let uploaded = 0;
    for (const rec of queue) {
      const r = await syncOne(rec);
      if (r === 'stop') break;
      if (r === 'ok') uploaded++;
    }
    if (uploaded) emit('wcc:data-changed', { source: 'sync' });
    return summary();
  });
}

// Save an order durably on this device, then try to upload it immediately.
// Returns the final outbox record: state 'synced' | 'local' (saved on device, upload pending) | 'failed' (server rejected it).
export async function saveOrder(payload) {
  const existing = await outboxGet(payload.id);
  if (existing && existing.state === 'synced') return existing;           // already stored: never create twice
  const rec = existing && existing.state !== 'failed' ? existing : {
    id: payload.id, payload, state: 'local', attempts: 0, error: null, saved_at: new Date().toISOString()
  };
  rec.payload = payload; if (rec.state === 'failed') { rec.state = 'local'; rec.error = null; }
  await outboxPut(rec); await notify();
  await flush();
  return (await outboxGet(payload.id)) || rec;
}
export async function retry(id) {
  const rec = await outboxGet(id); if (!rec) return;
  if (rec.state === 'failed') { rec.state = 'local'; rec.error = null; await outboxPut(rec); }
  await flush();
}
export async function discard(id) {            // only ever called after an explicit, confirmed user action
  const rec = await outboxGet(id);
  if (rec && rec.state !== 'synced') await outboxDelete(id);
  await notify();
}

let timer;
export async function startSync() {
  const all = await outboxAll();
  const now = Date.now();
  for (const r of all) {
    if (r.state === 'syncing') { r.state = 'local'; await outboxPut(r); }                       // app closed mid-upload
    else if (r.state === 'synced' && now - Date.parse(r.synced_at || r.saved_at) > 48 * 3600e3) await outboxDelete(r.id);
  }
  bus.addEventListener('online', () => flush());
  clearInterval(timer); timer = setInterval(() => { summary().then(s => { if (s.local && online()) flush(); }); }, 20000);
  await notify(); flush();
}
