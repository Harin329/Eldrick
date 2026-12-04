import { randomUUID } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import { courseKey, dailyChallenge, localDate, type ShotType } from '@/lib/challenge';
import { courseConditionScore, type ConditionRating } from '@/lib/condition';
import { DEFAULT_WEIGHTS, type Scores, type Weights } from '@/lib/overall';
import { DIMENSIONS, scoreFromRank, type Dimension } from '@/lib/ranking';
import { blankCard, type Fairway, type HoleScore } from '@/lib/scorecard';

export type Course = {
  id: string;
  name: string;
  city: string | null;
  seedKey: string;
  pars: number[];
  createdAt: number;
};

export type Round = {
  id: string;
  courseId: string;
  playedOn: string;
  startedAt: number;
  finishedAt: number | null;
  challengeHole: number;
  challengeShot: ShotType;
  promptedAt: number | null;
  condition: ConditionRating | null;
};

export type Clip = {
  id: string;
  roundId: string;
  hole: number;
  shot: ShotType;
  videoFile: string;
  reactionFile: string | null;
  promptedAt: number;
  capturedAt: number;
  late: boolean;
};

export type ClipWithCourse = Clip & { courseId: string; courseName: string; playedOn: string };

// ---------- row mapping ----------

type CourseRow = {
  id: string;
  name: string;
  city: string | null;
  seed_key: string;
  pars: string;
  created_at: number;
};

type RoundRow = {
  id: string;
  course_id: string;
  played_on: string;
  started_at: number;
  finished_at: number | null;
  challenge_hole: number;
  challenge_shot: string;
  prompted_at: number | null;
  condition: string | null;
};

type ClipRow = {
  id: string;
  round_id: string;
  hole: number;
  shot: string;
  video_file: string;
  reaction_file: string | null;
  prompted_at: number;
  captured_at: number;
  late: number;
};

const toCourse = (r: CourseRow): Course => ({
  id: r.id,
  name: r.name,
  city: r.city,
  seedKey: r.seed_key,
  pars: JSON.parse(r.pars) as number[],
  createdAt: r.created_at,
});

const toRound = (r: RoundRow): Round => ({
  id: r.id,
  courseId: r.course_id,
  playedOn: r.played_on,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  challengeHole: r.challenge_hole,
  challengeShot: r.challenge_shot as ShotType,
  promptedAt: r.prompted_at,
  condition: r.condition ? (JSON.parse(r.condition) as ConditionRating) : null,
});

const toClip = (r: ClipRow): Clip => ({
  id: r.id,
  roundId: r.round_id,
  hole: r.hole,
  shot: r.shot as ShotType,
  videoFile: r.video_file,
  reactionFile: r.reaction_file,
  promptedAt: r.prompted_at,
  capturedAt: r.captured_at,
  late: r.late === 1,
});

// ---------- courses ----------

export async function listCourses(db: SQLiteDatabase): Promise<Course[]> {
  const rows = await db.getAllAsync<CourseRow>('SELECT * FROM courses ORDER BY name COLLATE NOCASE');
  return rows.map(toCourse);
}

export async function getCourse(db: SQLiteDatabase, id: string): Promise<Course | null> {
  const row = await db.getFirstAsync<CourseRow>('SELECT * FROM courses WHERE id = ?', id);
  return row ? toCourse(row) : null;
}

export async function createCourse(
  db: SQLiteDatabase,
  input: { name: string; city: string | null; pars: number[] },
): Promise<string> {
  const id = randomUUID();
  await db.runAsync(
    'INSERT INTO courses (id, name, city, seed_key, pars, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    input.name.trim(),
    input.city?.trim() || null,
    courseKey(input.name),
    JSON.stringify(input.pars),
    Date.now(),
  );
  return id;
}

// ---------- rounds ----------

export async function startRound(db: SQLiteDatabase, course: Course): Promise<string> {
  const id = randomUUID();
  const playedOn = localDate();
  const challenge = dailyChallenge(course.seedKey, playedOn, course.pars);
  await db.runAsync(
    `INSERT INTO rounds (id, course_id, played_on, started_at, challenge_hole, challenge_shot)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    course.id,
    playedOn,
    Date.now(),
    challenge.hole,
    challenge.shot,
  );
  return id;
}

export async function getRound(db: SQLiteDatabase, id: string): Promise<Round | null> {
  const row = await db.getFirstAsync<RoundRow>('SELECT * FROM rounds WHERE id = ?', id);
  return row ? toRound(row) : null;
}

export async function getActiveRound(db: SQLiteDatabase): Promise<Round | null> {
  const row = await db.getFirstAsync<RoundRow>(
    'SELECT * FROM rounds WHERE finished_at IS NULL ORDER BY started_at DESC LIMIT 1',
  );
  return row ? toRound(row) : null;
}

export async function listRounds(db: SQLiteDatabase, courseId?: string): Promise<Round[]> {
  const rows = courseId
    ? await db.getAllAsync<RoundRow>(
        'SELECT * FROM rounds WHERE course_id = ? AND finished_at IS NOT NULL ORDER BY played_on DESC, started_at DESC',
        courseId,
      )
    : await db.getAllAsync<RoundRow>(
        'SELECT * FROM rounds WHERE finished_at IS NOT NULL ORDER BY played_on DESC, started_at DESC',
      );
  return rows.map(toRound);
}

/** Records when the capture prompt first fired; later calls are no-ops. */
export async function markPrompted(db: SQLiteDatabase, roundId: string, at: number): Promise<void> {
  await db.runAsync('UPDATE rounds SET prompted_at = ? WHERE id = ? AND prompted_at IS NULL', at, roundId);
}

export async function finishRound(
  db: SQLiteDatabase,
  roundId: string,
  condition: ConditionRating | null,
): Promise<void> {
  await db.runAsync(
    'UPDATE rounds SET finished_at = ?, condition = ? WHERE id = ?',
    Date.now(),
    condition ? JSON.stringify(condition) : null,
    roundId,
  );
}

export async function discardRound(db: SQLiteDatabase, roundId: string): Promise<void> {
  await db.runAsync('DELETE FROM rounds WHERE id = ?', roundId);
}

// ---------- hole scores ----------

type HoleRow = {
  hole: number;
  strokes: number | null;
  putts: number | null;
  fairway: string | null;
  penalties: number;
};

export async function getHoleScores(db: SQLiteDatabase, roundId: string, pars: number[]): Promise<HoleScore[]> {
  const rows = await db.getAllAsync<HoleRow>(
    'SELECT hole, strokes, putts, fairway, penalties FROM hole_scores WHERE round_id = ?',
    roundId,
  );
  const byHole = new Map(rows.map((r) => [r.hole, r]));
  return blankCard(pars).map((blank) => {
    const r = byHole.get(blank.hole);
    if (!r) return blank;
    return {
      ...blank,
      strokes: r.strokes,
      putts: r.putts,
      fairway: (r.fairway as Fairway | null) ?? null,
      penalties: r.penalties,
    };
  });
}

export async function saveHoleScore(db: SQLiteDatabase, roundId: string, h: HoleScore): Promise<void> {
  await db.runAsync(
    `INSERT INTO hole_scores (round_id, hole, strokes, putts, fairway, penalties)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (round_id, hole) DO UPDATE SET
       strokes = excluded.strokes, putts = excluded.putts,
       fairway = excluded.fairway, penalties = excluded.penalties`,
    roundId,
    h.hole,
    h.strokes,
    h.putts,
    h.fairway,
    h.penalties,
  );
}

// ---------- clips ----------

export async function addClip(db: SQLiteDatabase, clip: Clip): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO clips
       (id, round_id, hole, shot, video_file, reaction_file, prompted_at, captured_at, late)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    clip.id,
    clip.roundId,
    clip.hole,
    clip.shot,
    clip.videoFile,
    clip.reactionFile,
    clip.promptedAt,
    clip.capturedAt,
    clip.late ? 1 : 0,
  );
}

export async function getClipForRound(db: SQLiteDatabase, roundId: string): Promise<Clip | null> {
  const row = await db.getFirstAsync<ClipRow>('SELECT * FROM clips WHERE round_id = ?', roundId);
  return row ? toClip(row) : null;
}

export async function listClips(db: SQLiteDatabase, courseId?: string): Promise<ClipWithCourse[]> {
  const base = `SELECT clips.*, rounds.course_id AS course_id, rounds.played_on AS played_on, courses.name AS course_name
    FROM clips JOIN rounds ON rounds.id = clips.round_id JOIN courses ON courses.id = rounds.course_id`;
  const order = ' ORDER BY clips.captured_at DESC';
  type Row = ClipRow & { course_id: string; played_on: string; course_name: string };
  const rows = courseId
    ? await db.getAllAsync<Row>(`${base} WHERE rounds.course_id = ?${order}`, courseId)
    : await db.getAllAsync<Row>(base + order);
  return rows.map((r) => ({ ...toClip(r), courseId: r.course_id, courseName: r.course_name, playedOn: r.played_on }));
}

// ---------- rankings ----------

export async function getRanking(db: SQLiteDatabase, dimension: Dimension): Promise<string[]> {
  const rows = await db.getAllAsync<{ course_id: string }>(
    'SELECT course_id FROM rankings WHERE dimension = ? ORDER BY position',
    dimension,
  );
  return rows.map((r) => r.course_id);
}

/** Replaces the whole ordered list for a dimension, and logs the answers that produced it. */
export async function saveRanking(
  db: SQLiteDatabase,
  dimension: Dimension,
  ordered: string[],
  answers: { winnerId: string; loserId: string }[],
): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('DELETE FROM rankings WHERE dimension = ?', dimension);
    for (let i = 0; i < ordered.length; i++) {
      await txn.runAsync(
        'INSERT INTO rankings (dimension, course_id, position) VALUES (?, ?, ?)',
        dimension,
        ordered[i],
        i,
      );
    }
    const now = Date.now();
    for (const a of answers) {
      await txn.runAsync(
        'INSERT INTO comparisons (dimension, winner_id, loser_id, created_at) VALUES (?, ?, ?, ?)',
        dimension,
        a.winnerId,
        a.loserId,
        now,
      );
    }
  });
}

// ---------- settings ----------

export async function getWeights(db: SQLiteDatabase): Promise<Weights> {
  const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = 'weights'");
  return row ? { ...DEFAULT_WEIGHTS, ...(JSON.parse(row.value) as Partial<Weights>) } : DEFAULT_WEIGHTS;
}

export async function saveWeights(db: SQLiteDatabase, weights: Weights): Promise<void> {
  await db.runAsync(
    "INSERT INTO settings (key, value) VALUES ('weights', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    JSON.stringify(weights),
  );
}

// ---------- scores ----------

/** Per-course scores on every dimension, 1–10, or null where there's no data yet. */
export async function courseScores(db: SQLiteDatabase): Promise<Map<string, Scores>> {
  const courses = await listCourses(db);
  const scores = new Map<string, Scores>(
    courses.map((c) => [c.id, { beauty: null, design: null, condition: null }]),
  );

  for (const dim of DIMENSIONS) {
    const ranked = await getRanking(db, dim);
    ranked.forEach((id, i) => {
      const s = scores.get(id);
      if (s) s[dim] = scoreFromRank(i, ranked.length);
    });
  }

  const rounds = await listRounds(db);
  const today = localDate();
  for (const [id, s] of scores) {
    s.condition = courseConditionScore(
      rounds.filter((r) => r.courseId === id).map((r) => ({ playedOn: r.playedOn, condition: r.condition })),
      today,
    );
  }
  return scores;
}
