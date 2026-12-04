/**
 * The app's Expo config (docs/mobile-app-plan.md, "The app itself").
 *
 * The native modules the app uses are configured here, so later features ship as OTA updates
 * ("Versions and compatibility").
 *
 * On the presence-probe branch only (passive matching's data-collection test, Decision 5,
 * "Iteration 1"): the local presence module (modules/wingbeat-presence) with its location
 * purpose strings ("Policy and privacy"), the `location` background mode and the Bluetooth
 * string. They change the fingerprint and are questions App Review asks, so they stay off main
 * until passive matching ships; this branch's builds are ad hoc (the `preview` profile).
 */
import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'Wingbeat',
  slug: 'wingbeat',
  owner: 'dummsoftware',
  version: '1.1.0',
  scheme: 'wingbeat',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: 'https://u.expo.dev/ab9f03ef-a562-4cd9-963b-478efc25f9b7',
  },
  extra: {
    eas: { projectId: 'ab9f03ef-a562-4cd9-963b-478efc25f9b7' },
  },
  ios: {
    bundleIdentifier: 'dev.dummthings.wingbeat',
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription: 'Wingbeat uses your location near your aircraft to log the flights you fly to you.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Wingbeat uses your location in the background, only near your aircraft, to log the flights you fly to you automatically. You can turn this off in Settings.',
      NSLocationAlwaysUsageDescription:
        'Wingbeat uses your location in the background, only near your aircraft, to log the flights you fly to you automatically. You can turn this off in Settings.',
      NSBluetoothAlwaysUsageDescription:
        'Wingbeat checks that Bluetooth is on, since it finds your aircraft by their Bluetooth beacons to log your flights automatically.',
      UIBackgroundModes: ['location'],
    },
    // Flights' web URLs open the app (docs/mobile-app-plan.md, "Links to a flight").
    associatedDomains: ['applinks:*.wingbeat.dummthings.dev'],
    // Tracker alerts can be sent Time Sensitive (src/app-push.ts) so they get through Focus.
    entitlements: {
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
  },
  android: {
    package: 'dev.dummthings.wingbeat',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-sqlite',
    'expo-web-browser',
    'expo-notifications',
    [
      'expo-camera',
      {
        cameraPermission: 'Wingbeat uses the camera to scan the QR code that adds an account.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    '@maplibre/maplibre-react-native',
    '@sentry/react-native',
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
