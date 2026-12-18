import { isNativeApp } from './nativePlatform';

/** @type {import('@aparajita/capacitor-secure-storage').SecureStoragePlugin | null} */
let securePlugin = null;
let secureReady = null;

/**
 * Loads the Capacitor secure-storage plugin once.
 * Never return the plugin proxy from an async function — Capacitor exposes a `.then`
 * trap on the proxy, so Promise assimilation calls `SecureStorage.then()` on iOS.
 */
function ensureSecurePlugin() {
  if (!secureReady) {
    secureReady = (async () => {
      const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
      await SecureStorage.setKeyPrefix('alldent_');
      await SecureStorage.setSynchronize(false);
      securePlugin = SecureStorage;
    })();
  }
  return secureReady;
}

/** iOS Keychain (and the Android keystore) for native-only secrets. */
export async function secureGet(key) {
  if (!isNativeApp()) return null;
  try {
    await ensureSecurePlugin();
    return await securePlugin.getItem(key);
  } catch (err) {
    console.warn('[secure] read failed', err);
    return null;
  }
}

export async function secureSet(key, value) {
  if (!isNativeApp()) return;
  try {
    await ensureSecurePlugin();
    await securePlugin.setItem(key, value);
  } catch (err) {
    console.warn('[secure] write failed', err);
  }
}

export async function secureRemove(key) {
  if (!isNativeApp()) return;
  try {
    await ensureSecurePlugin();
    await securePlugin.removeItem(key);
  } catch (err) {
    console.warn('[secure] remove failed', err);
  }
}

/** Supabase auth storage. Only used inside the native app. */
export function keychainAuthStorage() {
  return {
    getItem: (key) => secureGet(key),
    setItem: (key, value) => secureSet(key, value),
    removeItem: (key) => secureRemove(key),
  };
}