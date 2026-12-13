import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function readEnv(name: string): string {
  const fromProcess = process.env[name];
  const fromMeta = import.meta.env[name];
  return String(fromProcess || fromMeta || '').trim();
}

/** Service-role client. Null when the server is not configured. */
export function getServiceSupabase(): SupabaseClient | null {
  const url = readEnv('PUBLIC_SUPABASE_URL');
  const key = readEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getAnonSupabase(): SupabaseClient | null {
  const url = readEnv('PUBLIC_SUPABASE_URL');
  const key = readEnv('PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
