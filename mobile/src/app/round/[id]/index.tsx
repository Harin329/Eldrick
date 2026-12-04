import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, Screen, Segmented, Stepper } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import {
  discardRound,
  getClipForRound,
  getCourse,
  getHoleScores,
  getRound,
  markPrompted,
  saveHoleScore,
} from '@/db/repo';
import { useQuery } from '@/db/use-query';
import { useTheme } from '@/hooks/use-theme';
import { CAPTURE_WINDOW_MINUTES, SHOT_LABELS } from '@/lib/challenge';
import { deleteMedia } from '@/lib/media';
import { formatToPar, summarize, type Fairway, type HoleScore } from '@/lib/scorecard';

async function loadRound(db: SQLiteDatabase, id: string) {
  const round = await getRound(db, id);
  if (!round) return null;
  const course = await getCourse(db, round.courseId);
  if (!course) return null;
  return {
    round,
    course,
    holes: await getHoleScores(db, round.id, course.pars),
    clip: await getClipForRound(db, round.id),
  };
}

type RoundData = NonNullable<Awaited<ReturnType<typeof loadRound>>>;

export default function RoundScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, refetch } = useQuery((db) => loadRound(db, id), id);

  if (data === null) {
    return (
      <Screen>
        <ThemedText>This round no longer exists.</ThemedText>
      </Screen>
    );
  }
  if (!data) return null;
  return <RoundBody key={data.round.id} data={data} refetch={refetch} />;
}

/**
 * Hole scores are seeded from the database when this mounts and kept in local
 * state after that; refetches (e.g. returning from the camera) only refresh
 * the round and its clip.
 */
function RoundBody({ data, refetch }: { data: RoundData; refetch: () => Promise<void> }) {
  const db = useSQLiteContext();
  const theme = useTheme();
  const [holes, setHoles] = useState<HoleScore[]>(data.holes);
  const [current, setCurrent] = useState<number>(
    () => data.holes.find((h) => h.strokes === null)?.hole ?? data.holes.length,
  );

  const { round, course, clip } = data;
  const onChallengeHole = current === round.challengeHole && !clip;

  // The capture window opens the first time you reach the challenge hole.
  useEffect(() => {
    if (!onChallengeHole || round.promptedAt) return;
    void markPrompted(db, round.id, Date.now()).then(refetch);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  }, [db, round.id, round.promptedAt, onChallengeHole, refetch]);

  const hole = holes[current - 1];
  const stats = summarize(holes);
  const isLast = current === holes.length;

  const update = (patch: Partial<HoleScore>) => {
    const next = { ...hole, ...patch };
    setHoles((hs) => hs.map((h) => (h.hole === next.hole ? next : h)));
    void saveHoleScore(db, data.round.id, next);
  };

  const confirmDiscard = () =>
    Alert.alert('Discard this round?', 'Scores and the captured clip will be deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          if (clip) {
            deleteMedia(clip.videoFile);
            deleteMedia(clip.reactionFile);
          }
          await discardRound(db, data.round.id);
          router.back();
        },
      },
    ]);

  return (
    <>
      <Stack.Screen options={{ title: course.name }} />
      <Screen>
        <ChallengeBanner
          hole={data.round.challengeHole}
          shotLabel={SHOT_LABELS[data.round.challengeShot]}
          active={onChallengeHole}
          promptedAt={data.round.promptedAt}
          captured={clip ? { late: clip.late } : null}
          onCapture={() => router.push({ pathname: '/round/[id]/capture', params: { id: data.round.id } })}
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
          {holes.map((h) => {
            const selected = h.hole === current;
            return (
              <Pressable
                key={h.hole}
                onPress={() => setCurrent(h.hole)}
                style={[
                  styles.stripHole,
                  { backgroundColor: selected ? theme.accent : theme.backgroundElement },
                ]}>
                <ThemedText type="small" style={{ color: selected ? theme.onAccent : theme.textSecondary }}>
                  {h.hole}
                </ThemedText>
                <ThemedText type="smallBold" style={{ color: selected ? theme.onAccent : theme.text }}>
                  {h.strokes ?? '·'}
                </ThemedText>
              </Pressable>
            );
          })}
        </ScrollView>

        <Card>
          <View style={styles.holeHeader}>
            <ThemedText type="subtitle">Hole {hole.hole}</ThemedText>
            <ThemedText type="smallBold" themeColor="textSecondary">
              Par {hole.par}
            </ThemedText>
          </View>
          <Stepper
            label="Strokes"
            value={hole.strokes}
            min={1}
            start={hole.par}
            onChange={(strokes) => update({ strokes })}
          />
          <Stepper label="Putts" value={hole.putts} min={0} start={2} max={8} onChange={(putts) => update({ putts })} />
          <Stepper
            label="Penalties"
            value={hole.penalties}
            min={0}
            max={6}
            placeholder="0"
            onChange={(p) => update({ penalties: p ?? 0 })}
          />
          {hole.par >= 4 ? (
            <View style={styles.fairway}>
              <ThemedText>Fairway</ThemedText>
              <Segmented<Fairway>
                options={[
                  { value: 'left', label: '← Left' },
                  { value: 'hit', label: 'Hit' },
                  { value: 'right', label: 'Right →' },
                ]}
                value={hole.fairway}
                onChange={(fairway) => update({ fairway: hole.fairway === fairway ? null : fairway })}
              />
            </View>
          ) : null}
        </Card>

        <View style={styles.nav}>
          <Button
            title="Previous"
            variant="secondary"
            disabled={current === 1}
            onPress={() => setCurrent(current - 1)}
            style={styles.flex}
          />
          {isLast ? (
            <Button
              title="Finish round"
              onPress={() => router.push({ pathname: '/round/[id]/finish', params: { id: data.round.id } })}
              style={styles.flex}
            />
          ) : (
            <Button title="Next hole" onPress={() => setCurrent(current + 1)} style={styles.flex} />
          )}
        </View>

        <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
          {stats.holesPlayed
            ? `${stats.strokes} (${formatToPar(stats.toPar)}) thru ${stats.holesPlayed}`
            : 'No scores yet'}
          {stats.putts !== null ? ` · ${stats.putts} putts` : ''}
        </ThemedText>

        <Button title="Discard round" variant="ghost" onPress={confirmDiscard} />
      </Screen>
    </>
  );
}

function ChallengeBanner({
  hole,
  shotLabel,
  active,
  promptedAt,
  captured,
  onCapture,
}: {
  hole: number;
  shotLabel: string;
  active: boolean;
  promptedAt: number | null;
  captured: { late: boolean } | null;
  onCapture: () => void;
}) {
  const theme = useTheme();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);

  if (captured) {
    return (
      <Card>
        <ThemedText type="smallBold" style={{ color: captured.late ? theme.warning : theme.accent }}>
          {captured.late ? 'Shot captured · late' : 'Shot captured'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Hole {hole} · {shotLabel}
        </ThemedText>
      </Card>
    );
  }

  if (!active) {
    return (
      <Card>
        <ThemedText type="small" themeColor="textSecondary">
          Today&apos;s shot
        </ThemedText>
        <ThemedText type="smallBold" style={styles.big}>
          Hole {hole} · {shotLabel}
        </ThemedText>
      </Card>
    );
  }

  const remaining = promptedAt ? promptedAt + CAPTURE_WINDOW_MINUTES * 60_000 - now : CAPTURE_WINDOW_MINUTES * 60_000;
  const late = remaining < 0;
  const secs = Math.max(0, Math.ceil(remaining / 1000));
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  return (
    <Card style={{ backgroundColor: theme.accent }}>
      <ThemedText type="smallBold" style={{ color: theme.onAccent }}>
        {late ? "You're late — capture it anyway" : `Time to capture · ${clock}`}
      </ThemedText>
      <ThemedText type="subtitle" style={{ color: theme.onAccent }}>
        {shotLabel}
      </ThemedText>
      <Button title="Open camera" variant="secondary" onPress={onCapture} />
    </Card>
  );
}

const styles = StyleSheet.create({
  big: { fontSize: 22, lineHeight: 28 },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  strip: { gap: Spacing.one },
  stripHole: { width: 40, paddingVertical: Spacing.one, borderRadius: 10, alignItems: 'center' },
  holeHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  fairway: { gap: Spacing.two, marginTop: Spacing.one },
  nav: { flexDirection: 'row', gap: Spacing.two },
});
