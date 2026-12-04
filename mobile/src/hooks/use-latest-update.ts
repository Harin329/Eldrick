import { useSegments } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState } from 'react-native';

/**
 * Screens holding work a restart would throw away: the shot clip being
 * recorded, the finish-round ratings and rankings, and a course being typed
 * in. Hole scores save as you go, so the round screen itself is safe.
 */
const HOLD_ON = new Set(['round/[id]/capture', 'round/[id]/finish', 'course/new']);

/**
 * Runs a published update as soon as it's downloaded.
 *
 * Left alone, expo-updates checks only when the app cold-starts, downloads
 * in the background, and runs the update on the cold start after that.
 * Opening the app from the background doesn't check at all. This also
 * checks whenever the app comes to the foreground, and restarts into an
 * update the moment it's ready, so a push shows up the next time the app
 * is opened. The restart waits while one of the screens above is open.
 */
export function useLatestUpdate(): void {
  const { isUpdatePending } = Updates.useUpdates();
  const segments = useSegments();
  const hold = HOLD_ON.has(segments.join('/'));

  useEffect(() => {
    if (isUpdatePending && !hold) {
      Updates.reloadAsync().catch(() => {});
    }
  }, [isUpdatePending, hold]);

  useEffect(() => {
    if (!Updates.isEnabled) {
      return;
    }
    let checking = false;
    const check = async () => {
      if (checking) {
        return;
      }
      checking = true;
      try {
        const result = await Updates.checkForUpdateAsync();
        if (result.isAvailable) {
          await Updates.fetchUpdateAsync();
        }
      } catch {
        // Offline, or the launch check is still running: try next time.
      } finally {
        checking = false;
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void check();
      }
    });
    return () => subscription.remove();
  }, []);
}
