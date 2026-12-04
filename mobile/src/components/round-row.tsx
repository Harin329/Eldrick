import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Pill } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { RoundSummary } from '@/db/summaries';
import { formatToPar } from '@/lib/scorecard';

export function RoundRow({ summary, showCourse = true }: { summary: RoundSummary; showCourse?: boolean }) {
  const { round, course, stats, clip } = summary;
  const complete = stats.holesPlayed === course.pars.length;
  return (
    <Pressable
      // On the course's own page the row has nowhere new to go.
      disabled={!showCourse}
      onPress={() => router.push({ pathname: '/course/[id]', params: { id: course.id } })}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={styles.main}>
        <ThemedText type="smallBold">{showCourse ? course.name : round.playedOn}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {showCourse ? `${round.playedOn} · ` : ''}
          {stats.holesPlayed
            ? `${stats.strokes} (${formatToPar(stats.toPar)})${complete ? '' : ` thru ${stats.holesPlayed}`}`
            : 'No scores'}
          {stats.putts !== null ? ` · ${stats.putts} putts` : ''}
        </ThemedText>
      </View>
      {clip ? <Pill text={clip.late ? 'Clip · late' : 'Clip'} tone={clip.late ? 'warning' : 'accent'} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  main: { flex: 1 },
});
