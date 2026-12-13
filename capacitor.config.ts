import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.alldentpdr.app',
  appName: 'Alldent PDR',
  webDir: 'capacitor-www',
  server: {
    url: 'https://www.alldentpdr.com/portal/admin-dashboard',
    allowNavigation: ['www.alldentpdr.com', 'alldentpdr.com', '*.alldentpdr.com'],
    errorPath: 'offline.html',
  },
  ios: {
    contentInset: 'never',
    scheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 500,
      backgroundColor: '#080d14',
      showSpinner: false,
      launchAutoHide: true,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#080d14',
      overlaysWebView: true,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
