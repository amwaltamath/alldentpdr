import { createClient } from '@supabase/supabase-js';
import { isNativeApp } from '../../lib/nativePlatform';
import { keychainAuthStorage } from '../../lib/nativeSecure';

const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;

const nativeSession = typeof window !== 'undefined' && isNativeApp();

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: !nativeSession,
        ...(nativeSession ? { storage: keychainAuthStorage() } : {}),
      },
    })
  : null;

export function isSupabaseEnabled() {
  return Boolean(supabase);
}
