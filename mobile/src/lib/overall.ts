/**
 * "My overall ranking" — a blend of the separate dimensions using weights
 * the player sets. A dimension a course hasn't been scored on yet is dropped
 * and the remaining weights are renormalised, so a course isn't punished for
 * missing data.
 */

export type ScoreKey = 'beauty' | 'design' | 'condition';

export type Weights = Record<ScoreKey, number>;

export const DEFAULT_WEIGHTS: Weights = { beauty: 3, design: 4, condition: 3 };

export const SCORE_LABELS: Record<ScoreKey, string> = {
  beauty: 'Beauty',
  design: 'Design',
  condition: 'Condition',
};

export type Scores = Record<ScoreKey, number | null>;

export function overallScore(scores: Scores, weights: Weights): number | null {
  let total = 0;
  let weightSum = 0;
  for (const key of Object.keys(weights) as ScoreKey[]) {
    const value = scores[key];
    const w = weights[key];
    if (value === null || w <= 0) continue;
    total += value * w;
    weightSum += w;
  }
  if (weightSum === 0) return null;
  return Math.round((total / weightSum) * 10) / 10;
}
