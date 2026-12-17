import { createClient } from '@supabase/supabase-js';
import { isNativeApp } from '../../lib/nativePlatform';
import { keychainAuthStorage } from '../../lib/nativeSecure';

const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;

/** Capacitor WKWebView can hang on navigator.locks; skip the Web Locks auth mutex in the native shell. */
async function nativeAuthLock(_name, _acquireTimeout, fn) {
  return fn();
}

function createSupabase() {
  if (!supabaseUrl || !supabaseAnonKey) return null;

  const nativeSession = typeof window !== 'undefined' && isNativeApp();

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: !nativeSession,
      ...(nativeSession
        ? {
            storage: keychainAuthStorage(),
            lock: nativeAuthLock,
          }
        : {}),
    },
  });
}

export const supabase = createSupabase();

export function isSupabaseEnabled() {
  return Boolean(supabase);
}