import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.decasaemcasa.app',
  appName: 'De Casa em Casa',
  webDir: 'out',
  server: {
    url: 'https://de-casa-em-casa.vercel.app',
    androidScheme: 'https',
    allowNavigation: ['*']
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    LocalNotifications: {
      smallIcon: "ic_stat",
    },
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ["google.com"],
    },
  },
  android: {
    allowMixedContent: true,
    captureInput: true
  }
};

export default config;
