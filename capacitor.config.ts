import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.assaneai.monespaceassane',
  appName: 'Mon Espace ASSANE',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1800,
      backgroundColor: '#0B0F19',
      showSpinner: false,
    },
  },
};

export default config;
