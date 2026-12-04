/**
 * Course condition is rated per round, because it changes: aeration week,
 * a wet spring, a fresh topdressing. A course's condition score is a
 * recency-weighted average of its rounds, so last month counts more than
 * last year.
 */

export type ConditionAspect = 'greens' | 'fairways' | 'tees' | 'bunkers';

export const CONDITION_ASPECTS: { key: ConditionAspect; label: string }[] = [
  { key: 'greens', label: 'Greens' },
  { key: 'fairways', label: 'Fairways' },
  { key: 'tees', label: 'Tee boxes' },
  { key: 'bunkers', label: 'Bunkers' },
];

/** Each aspect rated 1–5. Unrated aspects are left out. */
export type ConditionRating = Partial<Record<ConditionAspect, number>>;

/** A round's condition as a 1–10 score, or null if nothing was rated. */
export function roundConditionScore(rating: ConditionRating | null | undefined): number | null {
  if (!rating) return null;
  const values = Object.values(rating).filter((v): v is number => typeof v === 'number');
  if (values.length === 0) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  // 1–5 → 1–10
  return 1 + ((mean - 1) * 9) / 4;
}

export const CONDITION_HALF_LIFE_DAYS = 90;

/**
 * Recency-weighted condition for a course.
 * @param rounds  each round's date (`YYYY-MM-DD`) and its condition rating
 * @param today   `YYYY-MM-DD`
 */
export function courseConditionScore(
  rounds: { playedOn: string; condition: ConditionRating | null }[],
  today: string,
): number | null {
  const now = Date.parse(today);
  let weighted = 0;
  let weights = 0;
  for (const r of rounds) {
    const score = roundConditionScore(r.condition);
    if (score === null) continue;
    const ageDays = Math.max(0, (now - Date.parse(r.playedOn)) / 86_400_000);
    const w = Math.pow(0.5, ageDays / CONDITION_HALF_LIFE_DAYS);
    weighted += score * w;
    weights += w;
  }
  if (weights === 0) return null;
  return Math.round((weighted / weights) * 10) / 10;
}
