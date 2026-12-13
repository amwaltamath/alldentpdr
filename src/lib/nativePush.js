import { isSupabaseEnabled, supabase } from '../components/portal/supabaseClient';
import { isNativeApp } from './nativePlatform';
import { secureGet, secureRemove, secureSet } from './nativeSecure';

const DISMISS_KEY = 'push-dismissed';
let listenersReady = false;

async function ensureListeners() {
  if (listenersReady) return;
  listenersReady = true;
  const { PushNotifications } = await import('@capacitor/push-notifications');

  await PushNotifications.addListener('registration', async (event) => {
    try {
      const token = String(event?.value || '').replace(/\s+/g, '');
      if (!token) return;
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) return;
      const response = await fetch('/api/push/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ token, platform: 'ios' }),
      });
      if (!response.ok) console.warn('[push] token upload failed', response.status);
    } catch (err) {
      console.warn('[push] token upload failed', err);
    }
  });

  await PushNotifications.addListener('registrationError', (err) => {
    console.warn('[push] registration error', err);
  });
}

export async function pushPermissionState() {
  if (!isNativeApp()) return 'unsupported';
  const { PushNotifications } = await import('@capacitor/push-notifications');
  const status = await PushNotifications.checkPermissions();
  return status.receive || 'prompt';
}

/** Show the explainer only after sign-in, and not after Not now, until settings asks again. */
export async function shouldOfferPushExplainer() {
  if (!isNativeApp() || !isSupabaseEnabled()) return false;
  const state = await pushPermissionState();
  if (state === 'granted') return false;
  return (await secureGet(DISMISS_KEY)) !== '1';
}

export async function dismissPushExplainer() {
  await secureSet(DISMISS_KEY, '1');
}

export async function reopenPushExplainer() {
  await secureRemove(DISMISS_KEY);
}

/** System permission dialog. Call only after the in-app Enable button. */
export async function enableAdminPush() {
  if (!isNativeApp() || !isSupabaseEnabled()) return { ok: false };
  try {
    await ensureListeners();
    const { PushNotifications } = await import('@capacitor/push-notifications');
    let status = await PushNotifications.checkPermissions();
    if (status.receive !== 'granted') {
      status = await PushNotifications.requestPermissions();
    }
    if (status.receive !== 'granted') return { ok: false, denied: true };
    await PushNotifications.register();
    await secureRemove(DISMISS_KEY);
    return { ok: true };
  } catch (err) {
    listenersReady = false;
    console.warn('[push] setup failed', err);
    return { ok: false };
  }
}
