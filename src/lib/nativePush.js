import { isSupabaseEnabled, supabase } from '../components/portal/supabaseClient';
import { isNativeApp } from './nativePlatform';

let started = false;

/** Ask for APNs permission and upload the device token. No-op in a browser. */
export async function registerAdminPush() {
  if (started || !isNativeApp() || !isSupabaseEnabled()) return;
  started = true;

  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    let status = await PushNotifications.checkPermissions();
    if (status.receive === 'prompt' || status.receive === 'prompt-with-rationale') {
      status = await PushNotifications.requestPermissions();
    }
    if (status.receive !== 'granted') return;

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
        if (!response.ok) {
          console.warn('[push] token upload failed', response.status);
        }
      } catch (err) {
        console.warn('[push] token upload failed', err);
      }
    });

    await PushNotifications.addListener('registrationError', (err) => {
      console.warn('[push] registration error', err);
    });

    await PushNotifications.register();
  } catch (err) {
    started = false;
    console.warn('[push] setup failed', err);
  }
}
