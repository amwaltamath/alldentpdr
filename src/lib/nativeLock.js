import { isNativeApp } from './nativePlatform';
import { secureGet, secureSet } from './nativeSecure';

const ENABLED_KEY = 'face-id-enabled';
const BACKGROUND_KEY = 'face-id-background-at';
export const FACE_ID_LOCK_MS = 5 * 60 * 1000;

export async function isFaceIdEnabled() {
  return (await secureGet(ENABLED_KEY)) === '1';
}

export async function setFaceIdEnabled(enabled) {
  await secureSet(ENABLED_KEY, enabled ? '1' : '0');
  if (enabled) await secureSet(BACKGROUND_KEY, String(Date.now()));
}

export async function faceIdAvailable() {
  if (!isNativeApp()) return false;
  try {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    const result = await NativeBiometric.isAvailable({ useFallback: false });
    return Boolean(result?.isAvailable);
  } catch (err) {
    console.warn('[native] biometrics unavailable', err);
    return false;
  }
}

export async function unlockWithFaceId() {
  const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
  await NativeBiometric.verifyIdentity({
    reason: 'Unlock Alldent PDR',
    title: 'Unlock with Face ID',
    subtitle: 'Confirm it is you before opening the dashboard',
    description: 'Your Supabase session stays on this device.',
    negativeButtonText: 'Use password',
    useFallback: false,
  });
  await secureSet(BACKGROUND_KEY, String(Date.now()));
}

/** True when Face ID is on and the app has been away for more than about 5 minutes. */
export async function shouldLockDashboard() {
  if (!isNativeApp()) return false;
  if (!(await isFaceIdEnabled())) return false;
  const raw = await secureGet(BACKGROUND_KEY);
  const at = Number(raw || 0);
  if (!at) return false;
  return Date.now() - at > FACE_ID_LOCK_MS;
}

/** Records background time and calls onLock when a resume is past the window. */
export async function watchBackgroundLock(onLock) {
  if (!isNativeApp()) return () => {};
  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('appStateChange', async ({ isActive }) => {
      if (!isActive) {
        await secureSet(BACKGROUND_KEY, String(Date.now()));
        return;
      }
      if (await shouldLockDashboard()) onLock();
    });
    return () => {
      handle.remove();
    };
  } catch (err) {
    console.warn('[native] background lock listener', err);
    return () => {};
  }
}
