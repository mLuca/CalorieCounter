import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor configuration for packaging the web app as a native Android APK/AAB.
 * WebView runs from the bundled `dist/` folder with HTTPS scheme so Web Crypto API
 * and camera getUserMedia work reliably on Android devices.
 */
const config: CapacitorConfig = {
  appId: 'de.caloriecounter.app',
  appName: 'CalorieCounter',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    // Ensure the WebView respects Android 15+ edge-to-edge status/nav bar insets
    adjustMarginsForEdgeToEdge: 'force',
  },
};

export default config;
