import { isNativeApp } from './nativePlatform';

let securePromise = null;

async function store() {
  if (!securePromise) {
    securePromise = import('@aparajita/capacitor-secure-storage').then(async ({ SecureStorage }) => {
      await SecureStorage.setKeyPrefix('alldent_');
      await SecureStorage.setSynchronize(false);
      return SecureStorage;
    });
  }
  return securePromise;
}

/** iOS Keychain (and the Android keystore) for native-only secrets. */
export async function secureGet(key) {
  if (!isNativeApp()) return null;
  try {
    return await (await store()).getItem(key);
  } catch (err) {
    console.warn('[secure] read failed', err);
    return null;
  }
}

export async function secureSet(key, value) {
  if (!isNativeApp()) return;
  try {
    await (await store()).setItem(key, value);
  } catch (err) {
    console.warn('[secure] write failed', err);
  }
}

export async function secureRemove(key) {
  if (!isNativeApp()) return;
  try {
    await (await store()).removeItem(key);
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
