import * as Updates from 'expo-updates';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import appConfig from '../../app.json';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import release from '@/release.json';

type CheckState = { kind: 'idle' } | { kind: 'busy'; label: string } | { kind: 'done'; message: string };

/**
 * What the phone is actually running, so a missing update can be diagnosed
 * from the phone. An update only reaches a build whose channel and runtime
 * version both match what was published.
 */
export function BuildInfo() {
  const [state, setState] = useState<CheckState>({ kind: 'idle' });

  const rows: [string, string][] = [
    ['Version', appConfig.expo.version],
    // Stamped in when the update or build is published; blank when built
    // from a computer without stamping.
    ['Commit', release.commit || 'not recorded'],
    ['Channel', Updates.channel || 'none'],
    ['Runtime', Updates.runtimeVersion ? Updates.runtimeVersion.slice(0, 12) : 'none'],
    [
      'Running',
      !Updates.isEnabled
        ? 'updates off in this build'
        : Updates.isEmbeddedLaunch || !Updates.updateId
          ? 'the code it was built with'
          : `update ${Updates.updateId.slice(0, 8)}`,
    ],
    ['Published', Updates.createdAt ? Updates.createdAt.toLocaleString('en') : '—'],
  ];

  const check = async () => {
    if (!Updates.isEnabled) {
      setState({ kind: 'done', message: 'Updates are off in this build.' });
      return;
    }
    try {
      setState({ kind: 'busy', label: 'Checking' });
      const result = await Updates.checkForUpdateAsync();
      if (!result.isAvailable) {
        setState({ kind: 'done', message: 'Up to date.' });
        return;
      }
      setState({ kind: 'busy', label: 'Downloading' });
      await Updates.fetchUpdateAsync();
      await Updates.reloadAsync();
    } catch (error) {
      setState({ kind: 'done', message: error instanceof Error ? error.message : 'The check failed.' });
    }
  };

  return (
    <>
      <SectionTitle>App</SectionTitle>
      <Card>
        {rows.map(([label, value]) => (
          <View key={label}>
            <View style={styles.row}>
              <ThemedText type="small" themeColor="textSecondary">
                {label}
              </ThemedText>
              <ThemedText type="smallBold" style={styles.value} numberOfLines={1} selectable>
                {value}
              </ThemedText>
            </View>
            {label === 'Commit' && release.message !== '' ? (
              <ThemedText type="small" numberOfLines={2} style={styles.message}>
                {release.message}
              </ThemedText>
            ) : null}
          </View>
        ))}
        <Button
          title={state.kind === 'busy' ? `${state.label}…` : 'Check for update'}
          variant="secondary"
          onPress={check}
          disabled={state.kind === 'busy'}
          style={styles.button}
        />
        {state.kind === 'done' ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.result}>
            {state.message}
          </ThemedText>
        ) : null}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three },
  value: { flexShrink: 1 },
  message: { marginTop: Spacing.half },
  button: { marginTop: Spacing.two },
  result: { textAlign: 'center' },
});
