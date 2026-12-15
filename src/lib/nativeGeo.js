import { isNativeApp } from './nativePlatform';

/**
 * Current location for the admin "set service area" button.
 * Uses Capacitor on the iOS app and the browser geolocation API otherwise.
 */
export async function readCurrentPosition() {
  if (isNativeApp()) {
    const { Geolocation } = await import('@capacitor/geolocation');
    const current = await Geolocation.checkPermissions();
    if (current.location !== 'granted' && current.coarseLocation !== 'granted') {
      const asked = await Geolocation.requestPermissions();
      if (asked.location !== 'granted' && asked.coarseLocation !== 'granted') {
        throw new Error('Location permission was not allowed. Type a city or ZIP instead.');
      }
    }
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000 });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('This device cannot share its location. Type a city or ZIP instead.');
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => reject(new Error('We could not read this location. Type a city or ZIP instead.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  });
}
