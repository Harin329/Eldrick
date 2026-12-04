import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ClipCard } from '@/components/clip-card';
import { PairwiseRanker } from '@/components/pairwise-ranker';
import { RoundRow } from '@/components/round-row';
import { ScoreGrid } from '@/components/score-grid';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Empty, Screen, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import {
  courseScores,
  getActiveRound,
  getCourse,
  getRanking,
  getWeights,
  listClips,
  listCourses,
  saveRanking,
  startRound,
} from '@/db/repo';
import { roundSummaries } from '@/db/summaries';
import { useQuery } from '@/db/use-query';
import { overallScore } from '@/lib/overall';
import { DIMENSION_LABELS, DIMENSIONS, type Dimension } from '@/lib/ranking';

export default function CourseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const [reranking, setReranking] = useState<Dimension | null>(null);

  const { data, refetch } = useQuery(
    async (db) => {
      const course = await getCourse(db, id);
      if (!course) return null;
      const rankings = {} as Record<Dimension, string[]>;
      for (const d of DIMENSIONS) rankings[d] = await getRanking(db, d);
      const scores = (await courseScores(db)).get(id) ?? { beauty: null, design: null, condition: null };
      return {
        course,
        rankings,
        scores,
        overall: overallScore(scores, await getWeights(db)),
        rounds: await roundSummaries(db, id),
        clips: await listClips(db, id),
        coursesById: new Map((await listCourses(db)).map((c) => [c.id, c])),
        activeRound: await getActiveRound(db),
      };
    },
    id,
  );

  if (data === null) {
    return (
      <Screen>
        <ThemedText>Course not found.</ThemedText>
      </Screen>
    );
  }
  if (!data) return null;
  const { course, rankings, scores, overall, rounds, clips, coursesById, activeRound } = data;
  const par = course.pars.reduce((a, b) => a + b, 0);

  const play = async () => {
    try {
      const roundId = await startRound(db, course);
      router.push({ pathname: '/round/[id]', params: { id: roundId } });
    } catch (e) {
      Alert.alert('Could not start the round', String(e));
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: course.name }} />
      <Screen>
        <View>
          <ThemedText type="subtitle">{course.name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {[course.city, `${course.pars.length} holes`, `par ${par}`, `${rounds.length} rounds`]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </View>

        <ScoreGrid scores={scores} overall={overall} />

        {reranking ? (
          <Card>
            <PairwiseRanker
              course={course}
              ranked={rankings[reranking].filter((cid) => cid !== course.id)}
              dimension={reranking}
              coursesById={coursesById}
              onDone={async (result) => {
                await saveRanking(db, reranking, result.ordered, result.answers);
                setReranking(null);
                await refetch();
              }}
            />
            <Button title="Cancel" variant="ghost" onPress={() => setReranking(null)} />
          </Card>
        ) : (
          <View style={styles.row}>
            {DIMENSIONS.map((d) => {
              const pos = rankings[d].indexOf(course.id);
              return (
                <Button
                  key={d}
                  variant="secondary"
                  style={styles.flex}
                  title={
                    pos >= 0
                      ? `${DIMENSION_LABELS[d].title} #${pos + 1} · re-rank`
                      : `Rank ${DIMENSION_LABELS[d].title.toLowerCase()}`
                  }
                  onPress={() => setReranking(d)}
                />
              );
            })}
          </View>
        )}

        {!activeRound ? <Button title="Start a round here" onPress={play} /> : null}

        <SectionTitle>Reel</SectionTitle>
        {clips.length === 0 ? (
          <Empty title="No clips yet" body="Capture the daily shot during a round to start this course's reel." />
        ) : (
          clips.map((c) => <ClipCard key={c.id} clip={c} title={c.playedOn} subtitle={course.name} />)
        )}

        <SectionTitle>Rounds</SectionTitle>
        {rounds.length === 0 ? (
          <Empty title="No finished rounds" />
        ) : (
          <Card>
            {rounds.map((s) => (
              <RoundRow key={s.round.id} summary={s} showCourse={false} />
            ))}
          </Card>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
});
