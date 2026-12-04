import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert } from 'react-native';

import { PairwiseRanker, type RankResult } from '@/components/pairwise-ranker';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, DotRating, Screen, SectionTitle } from '@/components/ui';
import { finishRound, getCourse, getHoleScores, getRanking, getRound, listCourses, saveRanking } from '@/db/repo';
import { useQuery } from '@/db/use-query';
import { CONDITION_ASPECTS, type ConditionRating } from '@/lib/condition';
import { DIMENSION_LABELS, DIMENSIONS, type Dimension } from '@/lib/ranking';
import { formatToPar, summarize } from '@/lib/scorecard';

export default function FinishRoundScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();

  // Read when the screen opens; nothing else writes rankings while it's up.
  const { data } = useQuery(
    async (db) => {
      const round = await getRound(db, id);
      const course = round ? await getCourse(db, round.courseId) : null;
      if (!round || !course) return null;
      const rankings = {} as Record<Dimension, string[]>;
      for (const d of DIMENSIONS) rankings[d] = await getRanking(db, d);
      return {
        round,
        course,
        stats: summarize(await getHoleScores(db, round.id, course.pars)),
        rankings,
        coursesById: new Map((await listCourses(db)).map((c) => [c.id, c])),
      };
    },
    id,
  );

  const [condition, setCondition] = useState<ConditionRating>({});
  const [step, setStep] = useState<'condition' | 'rank'>('condition');
  const [rankIndex, setRankIndex] = useState(0);
  const [results, setResults] = useState<Partial<Record<Dimension, RankResult>>>({});
  const [saving, setSaving] = useState(false);

  if (!data) return null;
  const { round, course, stats, rankings, coursesById } = data;

  // Only dimensions this course hasn't been placed in yet; re-ranking lives on the course page.
  const toRank = DIMENSIONS.filter((d) => !rankings[d].includes(course.id));

  const complete = async (finalResults: Partial<Record<Dimension, RankResult>>) => {
    setSaving(true);
    try {
      for (const d of DIMENSIONS) {
        const r = finalResults[d];
        if (r) await saveRanking(db, d, r.ordered, r.answers);
      }
      await finishRound(db, round.id, Object.keys(condition).length ? condition : null);
      // Pop the round screens, then show the course with its updated scores.
      router.dismissAll();
      router.push({ pathname: '/course/[id]', params: { id: course.id } });
    } catch (e) {
      Alert.alert('Could not finish the round', String(e));
      setSaving(false);
    }
  };

  if (step === 'condition') {
    return (
      <Screen>
        <Card>
          <ThemedText type="small" themeColor="textSecondary">
            {course.name} · {round.playedOn}
          </ThemedText>
          <ThemedText type="subtitle">
            {stats.holesPlayed ? `${stats.strokes} (${formatToPar(stats.toPar)})` : 'No scores'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {[
              stats.holesPlayed < course.pars.length ? `thru ${stats.holesPlayed}` : null,
              stats.putts !== null ? `${stats.putts} putts` : null,
              stats.fairwayChances ? `${stats.fairwaysHit}/${stats.fairwayChances} fairways` : null,
              stats.girChances ? `${stats.greensInRegulation}/${stats.girChances} GIR` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </Card>

        <SectionTitle>How was the course today?</SectionTitle>
        <Card>
          {CONDITION_ASPECTS.map((a) => (
            <DotRating
              key={a.key}
              label={a.label}
              value={condition[a.key]}
              onChange={(v) =>
                setCondition((c) => {
                  const next = { ...c };
                  if (v === undefined) delete next[a.key];
                  else next[a.key] = v;
                  return next;
                })
              }
            />
          ))}
        </Card>

        <Button
          title={toRank.length ? 'Next: rank the course' : 'Save round'}
          disabled={saving}
          onPress={() => (toRank.length ? setStep('rank') : complete({}))}
        />
      </Screen>
    );
  }

  const dimension = toRank[rankIndex];
  return (
    <Screen>
      <SectionTitle>
        {DIMENSION_LABELS[dimension].title} · {rankIndex + 1} of {toRank.length}
      </SectionTitle>
      <Card>
        <PairwiseRanker
          key={dimension}
          course={course}
          ranked={rankings[dimension]}
          dimension={dimension}
          coursesById={coursesById}
          onDone={(result) => {
            const next = { ...results, [dimension]: result };
            setResults(next);
            if (rankIndex + 1 < toRank.length) setRankIndex(rankIndex + 1);
            else void complete(next);
          }}
        />
      </Card>
    </Screen>
  );
}
