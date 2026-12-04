import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatScore } from '@/components/score-grid';
import { ThemedText } from '@/components/themed-text';
import { Card, Empty, Screen, SectionTitle, Segmented, Stepper } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { courseScores, getWeights, listCourses, saveWeights } from '@/db/repo';
import { useQuery } from '@/db/use-query';
import { useTheme } from '@/hooks/use-theme';
import { overallScore, SCORE_LABELS, type ScoreKey, type Weights } from '@/lib/overall';

type View_ = 'overall' | ScoreKey;

export default function RankingsScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const [view, setView] = useState<View_>('overall');
  const [editingWeights, setEditingWeights] = useState(false);

  const { data, refetch } = useQuery(async (db) => {
    const [courses, scores, weights] = await Promise.all([listCourses(db), courseScores(db), getWeights(db)]);
    return { courses, scores, weights };
  });

  const setWeight = async (key: ScoreKey, value: number) => {
    if (!data) return;
    const next: Weights = { ...data.weights, [key]: value };
    await saveWeights(db, next);
    await refetch();
  };

  const rows = (data?.courses ?? [])
    .map((course) => {
      const scores = data!.scores.get(course.id) ?? { beauty: null, design: null, condition: null };
      const score = view === 'overall' ? overallScore(scores, data!.weights) : scores[view];
      return { course, score };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.course.name.localeCompare(b.course.name));

  const ranked = rows.filter((r) => r.score !== null);
  const unranked = rows.filter((r) => r.score === null);

  return (
    <Screen tabbed>
      <ThemedText type="subtitle">Rankings</ThemedText>
      <Segmented<View_>
        options={[
          { value: 'overall', label: 'Overall' },
          { value: 'beauty', label: 'Beauty' },
          { value: 'design', label: 'Design' },
          { value: 'condition', label: 'Condition' },
        ]}
        value={view}
        onChange={setView}
      />

      {view === 'overall' && data ? (
        <Card>
          <Pressable onPress={() => setEditingWeights((e) => !e)} style={styles.weightsHeader}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
              {(Object.keys(SCORE_LABELS) as ScoreKey[])
                .map((k) => `${SCORE_LABELS[k]} ${data.weights[k]}`)
                .join(' · ')}
            </ThemedText>
            <ThemedText type="smallBold" style={{ color: theme.accent }}>
              {editingWeights ? 'Done' : 'Weights'}
            </ThemedText>
          </Pressable>
          {editingWeights
            ? (Object.keys(SCORE_LABELS) as ScoreKey[]).map((k) => (
                <Stepper
                  key={k}
                  label={SCORE_LABELS[k]}
                  value={data.weights[k]}
                  min={0}
                  max={5}
                  placeholder="0"
                  onChange={(v) => setWeight(k, v ?? 0)}
                />
              ))
            : null}
        </Card>
      ) : null}

      {data && data.courses.length === 0 ? (
        <Empty title="Nothing ranked yet" body="Finish a round and you'll be asked to place the course." />
      ) : null}

      {ranked.length > 0 ? (
        <Card>
          {ranked.map(({ course, score }, i) => (
            <Pressable
              key={course.id}
              onPress={() => router.push({ pathname: '/course/[id]', params: { id: course.id } })}
              style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
              <ThemedText type="smallBold" themeColor="textSecondary" style={styles.rank}>
                {i + 1}
              </ThemedText>
              <View style={styles.flex}>
                <ThemedText type="smallBold">{course.name}</ThemedText>
                {course.city ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {course.city}
                  </ThemedText>
                ) : null}
              </View>
              <ThemedText type="smallBold" style={[styles.score, { color: theme.accent }]}>
                {formatScore(score)}
              </ThemedText>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {unranked.length > 0 ? (
        <>
          <SectionTitle>Not scored for {view === 'overall' ? 'any dimension' : SCORE_LABELS[view].toLowerCase()}</SectionTitle>
          <Card>
            {unranked.map(({ course }) => (
              <Pressable
                key={course.id}
                onPress={() => router.push({ pathname: '/course/[id]', params: { id: course.id } })}
                style={styles.row}>
                <ThemedText type="small" themeColor="textSecondary">
                  {course.name}
                </ThemedText>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  weightsHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
  rank: { width: 24, textAlign: 'right' },
  score: { fontSize: 18 },
});
