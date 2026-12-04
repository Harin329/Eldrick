import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { BuildInfo } from '@/components/build-info';
import { RoundRow } from '@/components/round-row';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Empty, Screen, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getActiveRound, getCourse, listCourses, startRound, type Course } from '@/db/repo';
import { roundSummaries } from '@/db/summaries';
import { useQuery } from '@/db/use-query';
import { SHOT_LABELS } from '@/lib/challenge';
import { useTheme } from '@/hooks/use-theme';

export default function PlayScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const [starting, setStarting] = useState(false);

  const { data } = useQuery(async (db) => {
    const active = await getActiveRound(db);
    return {
      active,
      activeCourse: active ? await getCourse(db, active.courseId) : null,
      courses: await listCourses(db),
      recent: await roundSummaries(db, undefined, 10),
    };
  });

  const begin = async (course: Course) => {
    if (starting) return;
    setStarting(true);
    try {
      const id = await startRound(db, course);
      router.push({ pathname: '/round/[id]', params: { id } });
    } catch (e) {
      Alert.alert('Could not start the round', String(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Screen tabbed>
      <ThemedText type="subtitle">Play</ThemedText>

      {data?.active && data.activeCourse ? (
        <Card>
          <ThemedText type="small" themeColor="textSecondary">
            Round in progress
          </ThemedText>
          <ThemedText type="smallBold" style={styles.big}>
            {data.activeCourse.name}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Today&apos;s shot: hole {data.active.challengeHole} · {SHOT_LABELS[data.active.challengeShot]}
          </ThemedText>
          <Button
            title="Continue round"
            onPress={() => router.push({ pathname: '/round/[id]', params: { id: data.active!.id } })}
          />
        </Card>
      ) : (
        <>
          <SectionTitle>Start a round</SectionTitle>
          {data && data.courses.length === 0 ? (
            <Empty title="No courses yet" body="Add the course you're playing to start a round." />
          ) : null}
          {data?.courses.map((course) => (
            <Pressable
              key={course.id}
              disabled={starting}
              onPress={() => begin(course)}
              style={({ pressed }) => [
                styles.courseRow,
                { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
              ]}>
              <View style={styles.flex}>
                <ThemedText type="smallBold">{course.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {[course.city, `${course.pars.length} holes`, `par ${course.pars.reduce((a, b) => a + b, 0)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </ThemedText>
              </View>
              <ThemedText type="smallBold" style={{ color: theme.accent }}>
                Tee off
              </ThemedText>
            </Pressable>
          ))}
          <Button title="Add a course" variant="secondary" onPress={() => router.push('/course/new')} />
        </>
      )}

      {data && data.recent.length > 0 ? (
        <>
          <SectionTitle>Recent rounds</SectionTitle>
          <Card>
            {data.recent.map((s) => (
              <RoundRow key={s.round.id} summary={s} />
            ))}
          </Card>
        </>
      ) : null}

      <BuildInfo />
    </Screen>
  );
}

const styles = StyleSheet.create({
  big: { fontSize: 22, lineHeight: 28 },
  flex: { flex: 1 },
  courseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: 16,
  },
});
