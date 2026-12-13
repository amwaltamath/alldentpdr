import { isNativeApp } from './nativePlatform';

const DASHBOARD = 'https://www.alldentpdr.com/portal/admin-dashboard';

export function bootNativeShell() {
  if (!isNativeApp()) return;
  document.documentElement.classList.add('native-app');
  wireExternalLinks();
  configureStatusBar();
  listenForPushOpens();
  watchConnection();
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

function offlinePanel() {
  let panel = document.getElementById('native-offline');
  if (panel) return panel;
  panel = document.createElement('div');
  panel.id = 'native-offline';
  panel.hidden = true;
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-labelledby', 'native-offline-title');
  panel.innerHTML = `
    <div class="native-offline-card">
      <img src="/images/logo.jpg" alt="AllDent PDR" />
      <h1 id="native-offline-title">You're offline</h1>
      <p data-offline-note>Alldent PDR needs a connection to open the admin dashboard.</p>
      <button type="button">Retry</button>
    </div>
  `;
  panel.querySelector('button').addEventListener('click', () => retryDashboard(panel));
  document.body.appendChild(panel);
  return panel;
}

async function retryDashboard(panel) {
  const note = panel.querySelector('[data-offline-note]');
  try {
    const { Network } = await import('@capacitor/network');
    const status = await Network.getStatus();
    if (!status.connected) {
      if (note) note.textContent = 'Still offline. Retry when the connection returns.';
      return;
    }
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (note) note.textContent = 'Still offline. Retry when the connection returns.';
      return;
    }
  }
  window.location.assign(DASHBOARD);
}

async function watchConnection() {
  try {
    const { Network } = await import('@capacitor/network');
    const panel = offlinePanel();
    const apply = (connected) => {
      panel.hidden = connected;
    };
    const status = await Network.getStatus();
    apply(status.connected);
    await Network.addListener('networkStatusChange', (next) => apply(next.connected));
  } catch (err) {
    console.warn('[native] network', err);
  }
}
