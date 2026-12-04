import type { SQLiteDatabase } from 'expo-sqlite';

import { summarize, type RoundStats } from '@/lib/scorecard';

import { getClipForRound, getCourse, getHoleScores, listRounds, type Clip, type Course, type Round } from './repo';

export type RoundSummary = {
  round: Round;
  course: Course;
  stats: RoundStats;
  clip: Clip | null;
};

export async function roundSummaries(db: SQLiteDatabase, courseId?: string, limit = 50): Promise<RoundSummary[]> {
  const rounds = (await listRounds(db, courseId)).slice(0, limit);
  const courses = new Map<string, Course>();
  const out: RoundSummary[] = [];
  for (const round of rounds) {
    let course = courses.get(round.courseId);
    if (!course) {
      const found = await getCourse(db, round.courseId);
      if (!found) continue;
      course = found;
      courses.set(course.id, course);
    }
    const holes = await getHoleScores(db, round.id, course.pars);
    out.push({ round, course, stats: summarize(holes), clip: await getClipForRound(db, round.id) });
  }
  return out;
}
