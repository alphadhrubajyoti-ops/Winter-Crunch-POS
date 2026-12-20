// 1. Supabase Dashboard -> Project Settings -> API
// 2. Paste the Project URL and the PUBLISHABLE (anon) key below.
// NEVER paste the service_role / secret key here: this file is visible to every visitor's browser.
// Your data is protected by Row Level Security in supabase/01_schema.sql, not by hiding this key.
export const SUPABASE_URL = 'YOUR_SUPABASE_PROJECT_URL';
export const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_PUBLISHABLE_KEY';
export const isConfigured = () => /^https:\/\/.+\.supabase\.co\/?$/.test(SUPABASE_URL) && SUPABASE_ANON_KEY.length > 20 && !SUPABASE_ANON_KEY.startsWith('YOUR_');
