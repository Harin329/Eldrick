import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { Course } from '@/db/repo';
import { useTheme } from '@/hooks/use-theme';
import {
  answerInsertion,
  answerTie,
  DIMENSION_LABELS,
  insertAt,
  startInsertion,
  type Dimension,
  type Insertion,
} from '@/lib/ranking';

export type RankResult = { ordered: string[]; answers: { winnerId: string; loserId: string }[] };

/**
 * Asks "which was better?" until `course` has a place in `ranked`
 * (best-first course ids, not containing `course`). Calls `onDone` with the
 * new order and every answer given.
 */
export function PairwiseRanker({
  course,
  ranked,
  dimension,
  coursesById,
  onDone,
}: {
  course: Course;
  ranked: string[];
  dimension: Dimension;
  coursesById: Map<string, Course>;
  onDone: (result: RankResult) => void;
}) {
  const theme = useTheme();
  const [state, setState] = useState<Insertion>(() => startInsertion(ranked));
  const [answers, setAnswers] = useState<RankResult['answers']>([]);

  const advance = (next: Insertion, newAnswers: RankResult['answers']) => {
    if (next.done) {
      onDone({ ordered: insertAt(ranked, next.index, course.id), answers: newAnswers });
    } else {
      setState(next);
      setAnswers(newAnswers);
    }
  };

  // Nothing to compare against — it simply goes in.
  if (state.done) {
    return (
      <View style={styles.wrap}>
        <ThemedText type="small" themeColor="textSecondary">
          First course ranked for {DIMENSION_LABELS[dimension].title.toLowerCase()}.
        </ThemedText>
        <Button title="Continue" onPress={() => advance(state, answers)} />
      </View>
    );
  }

  const other = coursesById.get(state.compareTo);
  const choose = (newIsBetter: boolean) => {
    const answer = newIsBetter
      ? { winnerId: course.id, loserId: state.compareTo }
      : { winnerId: state.compareTo, loserId: course.id };
    advance(answerInsertion(ranked, state, newIsBetter), [...answers, answer]);
  };

  const option = (title: string, subtitle: string | null, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        { backgroundColor: theme.backgroundSelected, opacity: pressed ? 0.7 : 1 },
      ]}>
      <ThemedText type="smallBold" style={styles.optionTitle}>
        {title}
      </ThemedText>
      {subtitle ? (
        <ThemedText type="small" themeColor="textSecondary">
          {subtitle}
        </ThemedText>
      ) : null}
    </Pressable>
  );

  return (
    <View style={styles.wrap}>
      <ThemedText type="smallBold" style={styles.question}>
        {DIMENSION_LABELS[dimension].question}
      </ThemedText>
      <View style={styles.row}>
        {option(course.name, course.city, () => choose(true))}
        {option(other?.name ?? 'Unknown course', other?.city ?? null, () => choose(false))}
      </View>
      <Button title="Too close to call" variant="ghost" onPress={() => advance(answerTie(state), answers)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  question: { fontSize: 18 },
  row: { flexDirection: 'row', gap: Spacing.two },
  option: { flex: 1, minHeight: 96, borderRadius: 14, padding: Spacing.three, justifyContent: 'center', gap: 2 },
  optionTitle: { fontSize: 16 },
});
