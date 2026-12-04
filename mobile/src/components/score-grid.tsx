import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { SCORE_LABELS, type ScoreKey, type Scores } from '@/lib/overall';

export function formatScore(score: number | null): string {
  return score === null ? '–' : score.toFixed(1);
}

export function ScoreGrid({ scores, overall }: { scores: Scores; overall: number | null }) {
  const theme = useTheme();
  const cells: { label: string; value: number | null; highlight?: boolean }[] = [
    { label: 'Overall', value: overall, highlight: true },
    ...(Object.keys(SCORE_LABELS) as ScoreKey[]).map((k) => ({ label: SCORE_LABELS[k], value: scores[k] })),
  ];
  return (
    <View style={styles.grid}>
      {cells.map((c) => (
        <View
          key={c.label}
          style={[
            styles.cell,
            { backgroundColor: c.highlight ? theme.accent : theme.backgroundElement },
          ]}>
          <ThemedText type="small" style={{ color: c.highlight ? theme.onAccent : theme.textSecondary }}>
            {c.label}
          </ThemedText>
          <ThemedText type="subtitle" style={[styles.value, { color: c.highlight ? theme.onAccent : theme.text }]}>
            {formatScore(c.value)}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  cell: { flexGrow: 1, flexBasis: '45%', borderRadius: 14, padding: Spacing.three },
  value: { fontSize: 28, lineHeight: 34 },
});
