// 1. Supabase Dashboard -> Project Settings -> API
// 2. Paste the Project URL and the PUBLISHABLE (anon) key below.
// NEVER paste the service_role / secret key here: this file is visible to every visitor's browser.
// Your data is protected by Row Level Security in supabase/01_schema.sql, not by hiding this key.
export const SUPABASE_URL = 'https://wdycfpijfqgjvkibvbtf.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_L-a7Vp0L8oWynFaAVq_qTQ_jEh6C0zA';
export const isConfigured = () => /^https:\/\/.+\.supabase\.co\/?$/.test(SUPABASE_URL) && SUPABASE_ANON_KEY.length > 20 && !SUPABASE_ANON_KEY.startsWith('YOUR_');
