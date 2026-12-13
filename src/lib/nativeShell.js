import { isNativeApp } from './nativePlatform';

const DASHBOARD = 'https://www.alldentpdr.com/portal/admin-dashboard';

export function bootNativeShell() {
  if (!isNativeApp()) return;
  document.documentElement.classList.add('native-app');
  wireExternalLinks();
  configureStatusBar();
  listenForPushOpens();
}

function wireExternalLinks() {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest?.('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!/^tel:/i.test(href) && !/^mailto:/i.test(href)) return;
    event.preventDefault();
    window.location.href = href;
  });
}

async function configureStatusBar() {
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    const darkPage = document.body.classList.contains('theme-liquid-dark');
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: darkPage ? Style.Dark : Style.Light });
  } catch (err) {
    console.warn('[native] status bar', err);
  }
}

async function listenForPushOpens() {
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await PushNotifications.addListener('pushNotificationActionPerformed', (event) => {
      const data = event?.notification?.data || {};
      const url = typeof data.url === 'string' && data.url ? data.url : DASHBOARD;
      window.location.assign(url);
    });
  } catch (err) {
    console.warn('[native] push listener', err);
  }
}
