import { Stack } from 'expo-router';

export default function SettingsLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Settings', headerLargeTitle: true }} />
      <Stack.Screen name="appearance" options={{ title: 'Appearance' }} />
      <Stack.Screen name="storage" options={{ title: 'Storage' }} />
      <Stack.Screen name="push" options={{ title: 'Push Notifications' }} />
      <Stack.Screen name="presence" options={{ title: 'Auto-Log Test' }} />
      <Stack.Screen name="account" options={{ title: 'Account' }} />
      <Stack.Screen name="get-started" options={{ title: 'Get Started' }} />
      <Stack.Screen name="general" options={{ title: 'General' }} />
      <Stack.Screen name="map-view" options={{ title: 'Default Map View' }} />
      <Stack.Screen name="aircraft" options={{ title: 'Aircraft' }} />
      <Stack.Screen name="aircraft-info" options={{ title: 'Aircraft' }} />
      <Stack.Screen name="meter-reading" options={{ presentation: 'modal', title: 'Reading' }} />
      <Stack.Screen name="maintenance-item" options={{ presentation: 'modal', title: 'Maintenance Item' }} />
      <Stack.Screen name="pilots" options={{ title: 'Pilots' }} />
      <Stack.Screen name="pilot" options={{ title: 'Pilot' }} />
      <Stack.Screen name="trackers" options={{ title: 'Trackers' }} />
      <Stack.Screen name="tracker" options={{ title: 'Tracker' }} />
      <Stack.Screen name="tracker-import" options={{ presentation: 'modal', title: 'Import History' }} />
      <Stack.Screen name="users" options={{ title: 'Users' }} />
      <Stack.Screen name="user" options={{ title: 'User' }} />
      <Stack.Screen name="invite" options={{ presentation: 'modal', title: 'Invite Someone' }} />
      <Stack.Screen name="duty-limits" options={{ title: 'Duty Limits' }} />
      <Stack.Screen name="duty-method" options={{ presentation: 'modal', title: 'Duty Method' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
      <Stack.Screen name="notification-target" options={{ presentation: 'modal', title: 'Add Target' }} />
      <Stack.Screen name="map-content" options={{ title: 'Map Content' }} />
      <Stack.Screen name="export-flights" options={{ presentation: 'modal', title: 'Export Flights' }} />
      <Stack.Screen name="basemap" options={{ presentation: 'modal', title: 'Basemap' }} />
      <Stack.Screen name="overlay" options={{ presentation: 'modal', title: 'Overlay' }} />
      <Stack.Screen name="named-points" options={{ title: 'Named Points' }} />
      <Stack.Screen name="regions" options={{ title: 'Regions' }} />
      <Stack.Screen name="analytics" options={{ title: 'Analytics' }} />
      <Stack.Screen name="analytics-map" options={{ title: 'Heatmaps' }} />
      <Stack.Screen name="analytics-stream" options={{ title: 'Stream Graph' }} />
      <Stack.Screen name="filters" options={{ presentation: 'modal', title: 'Filter Flights' }} />
      <Stack.Screen name="link" options={{ presentation: 'modal', title: 'Sign-in Link' }} />
      {/* The duty log, as in the Duty tab's stack (duty/_layout.tsx), for when that tab is hidden. */}
      <Stack.Screen name="duty/index" options={{ title: 'Duty' }} />
      <Stack.Screen name="duty/[id]" options={{ title: 'Flight' }} />
      <Stack.Screen name="duty/assign" options={{ presentation: 'modal', title: 'Assignment' }} />
      <Stack.Screen name="duty/export" options={{ presentation: 'modal', title: 'Export PDF' }} />
      <Stack.Screen name="duty/day" options={{ presentation: 'modal', title: 'Duty or Rest' }} />
      <Stack.Screen name="duty/default" options={{ presentation: 'modal', title: 'Default Duty' }} />
      <Stack.Screen name="duty/flight" options={{ presentation: 'modal', title: 'Add Flight' }} />
    </Stack>
  );
}
