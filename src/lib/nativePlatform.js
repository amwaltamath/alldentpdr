/** True only inside the Capacitor iOS/Android shell. Browsers have no bridge. */
export function isNativeApp() {
  if (typeof window === 'undefined') return false;
  const cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function') return false;
  try {
    return cap.isNativePlatform() === true;
  } catch {
    return false;
  }
}
