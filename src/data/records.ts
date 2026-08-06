import { z } from "zod";

/**
 * Record schemas for the four data files.
 *
 * Each has a stable id used for idempotent merge. Sources that don't supply one
 * get a deterministic id derived from their natural key, so re-ingesting the
 * same record twice is a no-op rather than a duplicate.
 */

export const ROUND_COLUMNS = [
  "round_id",
  "date",
  "course",
  "tees",
  "holes",
  "score",
  "putts",
  "fairways_hit",
  "fairways_possible",
  "greens_in_regulation",
  "penalties",
  "walked",
  "conditions",
  "competition",
  "notes",
] as const;

export const SHOT_COLUMNS = [
  "shot_id",
  "round_id",
  "date",
  "hole",
  "shot_num",
  "par",
  "lie",
  "club",
  "start_dist_yds",
  "end_dist_yds",
  "carry_yds",
  "offline_yds",
  "penalty",
  "holed",
  "strokes_gained",
  "category",
] as const;

export const PRACTICE_COLUMNS = [
  "session_id",
  "date",
  "category",
  "drill",
  "duration_min",
  "reps",
  "score",
  "notes",
] as const;

export const RECOVERY_COLUMNS = [
  "date",
  "sleep_hours",
  "hrv_ms",
  "resting_hr",
  "strain",
  "recovery_score",
] as const;

/** Practice and shot categories, aligned with the practice split. */
export const CATEGORIES = ["putting", "short_game", "full_swing"] as const;
export type Category = (typeof CATEGORIES)[number];

const looseDate = z.string().min(4).describe("ISO date, YYYY-MM-DD");

export const roundSchema = z
  .object({
    round_id: z.string().min(1).optional(),
    date: looseDate,
    course: z.string().default(""),
    tees: z.string().default(""),
    holes: z.coerce.number().int().positive().default(18),
    score: z.coerce.number().int(),
    putts: z.coerce.number().int().nonnegative().optional(),
    fairways_hit: z.coerce.number().int().nonnegative().optional(),
    fairways_possible: z.coerce.number().int().nonnegative().optional(),
    greens_in_regulation: z.coerce.number().int().nonnegative().optional(),
    penalties: z.coerce.number().int().nonnegative().optional(),
    walked: z.coerce.boolean().optional(),
    conditions: z.string().default(""),
    competition: z.string().default(""),
    notes: z.string().default(""),
  })
  .passthrough();

export const shotSchema = z
  .object({
    shot_id: z.string().min(1).optional(),
    round_id: z.string().min(1),
    date: looseDate.optional(),
    hole: z.coerce.number().int().positive(),
    shot_num: z.coerce.number().int().positive(),
    par: z.coerce.number().int().positive().optional(),
    lie: z.string().default(""),
    club: z.string().default(""),
    start_dist_yds: z.coerce.number().optional(),
    end_dist_yds: z.coerce.number().optional(),
    carry_yds: z.coerce.number().optional(),
    offline_yds: z.coerce.number().optional(),
    penalty: z.coerce.number().int().nonnegative().optional(),
    holed: z.coerce.boolean().optional(),
    strokes_gained: z.coerce.number().optional(),
    category: z.enum(CATEGORIES).optional(),
  })
  .passthrough();

export const practiceSchema = z
  .object({
    session_id: z.string().min(1).optional(),
    date: looseDate,
    category: z.enum(CATEGORIES),
    drill: z.string().default(""),
    duration_min: z.coerce.number().nonnegative().default(0),
    reps: z.coerce.number().int().nonnegative().optional(),
    score: z.coerce.number().optional(),
    notes: z.string().default(""),
  })
  .passthrough();

export const recoverySchema = z
  .object({
    date: looseDate,
    sleep_hours: z.coerce.number().nonnegative().optional(),
    hrv_ms: z.coerce.number().nonnegative().optional(),
    resting_hr: z.coerce.number().nonnegative().optional(),
    strain: z.coerce.number().optional(),
    recovery_score: z.coerce.number().optional(),
  })
  .passthrough();

export type RoundInput = z.infer<typeof roundSchema>;
export type ShotInput = z.infer<typeof shotSchema>;
export type PracticeInput = z.infer<typeof practiceSchema>;
export type RecoveryInput = z.infer<typeof recoverySchema>;

/**
 * Deterministic ids from natural keys.
 *
 * Sources vary in whether they supply stable ids. Deriving one from the natural
 * key means the same real-world event lands on the same id every time, which is
 * what actually delivers idempotency — a random id would defeat it.
 */
export function roundId(r: RoundInput): string {
  return r.round_id ?? `r-${r.date}-${slug(r.course)}-${r.score}`;
}

export function shotId(s: ShotInput): string {
  return s.shot_id ?? `s-${s.round_id}-${s.hole}-${s.shot_num}`;
}

export function practiceId(p: PracticeInput): string {
  return p.session_id ?? `p-${p.date}-${p.category}-${slug(p.drill)}`;
}

/** Recovery is keyed by date — one row per day, later reads replace earlier. */
export function recoveryId(r: RecoveryInput): string {
  return r.date;
}

function slug(input: string): string {
  return (input || "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

/** Flatten a validated record to CSV string cells. */
export function toRow(record: Record<string, unknown>, columns: readonly string[]): Record<string, string> {
  const row: Record<string, string> = {};
  for (const column of columns) {
    const value = record[column];
    if (value === undefined || value === null) {
      row[column] = "";
    } else if (typeof value === "boolean") {
      row[column] = value ? "true" : "false";
    } else {
      row[column] = String(value);
    }
  }
  return row;
}
