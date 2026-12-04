import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider } from 'expo-sqlite';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { DATABASE_NAME, migrate } from '@/db/schema';
import { useLatestUpdate } from '@/hooks/use-latest-update';

SplashScreen.preventAutoHideAsync();

/** Rendered only once the database is open and migrated. */
function HideSplash() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);
  return null;
}

/**
 * Checks for an update on every return to the foreground and restarts into
 * it. Outside the database provider, so it doesn't wait for the database.
 */
function LatestUpdate() {
  useLatestUpdate();
  return null;
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <>
      <LatestUpdate />
      <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrate}>
        <HideSplash />
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="course/new" options={{ title: 'Add course', presentation: 'modal' }} />
            <Stack.Screen name="course/[id]" options={{ title: '' }} />
            <Stack.Screen name="round/[id]/index" options={{ title: 'Round' }} />
            <Stack.Screen
              name="round/[id]/capture"
              options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }}
            />
            <Stack.Screen name="round/[id]/finish" options={{ title: 'Finish round' }} />
          </Stack>
        </ThemeProvider>
      </SQLiteProvider>
    </>
  );
}
