/**
 * Pairwise ranking for course-level taste dimensions (beauty, design).
 *
 * Instead of asking for a 1–10 number, a new course is placed into an
 * existing ordered list by binary search: "Was it more beautiful than X?"
 * Placing a course among n others takes about log2(n) questions, and the
 * resulting order resists the "everything is an 8" drift of star ratings.
 *
 * Lists are best-first: index 0 is the favourite.
 */

export type Dimension = 'beauty' | 'design';

export const DIMENSIONS: Dimension[] = ['beauty', 'design'];

export const DIMENSION_LABELS: Record<Dimension, { title: string; question: string }> = {
  beauty: { title: 'Beauty', question: 'Which was more beautiful?' },
  design: { title: 'Design', question: 'Which had the better layout?' },
};

export type Insertion =
  | { done: false; lo: number; hi: number; compareTo: string }
  | { done: true; index: number };

function step(ranked: string[], lo: number, hi: number): Insertion {
  if (lo >= hi) return { done: true, index: lo };
  const mid = Math.floor((lo + hi) / 2);
  return { done: false, lo, hi, compareTo: ranked[mid] };
}

/** Begin placing a course into `ranked` (which must not already contain it). */
export function startInsertion(ranked: string[]): Insertion {
  return step(ranked, 0, ranked.length);
}

/**
 * Record one answer.
 * @param newIsBetter true if the course being placed beat `state.compareTo`.
 */
export function answerInsertion(ranked: string[], state: Insertion, newIsBetter: boolean): Insertion {
  if (state.done) return state;
  const mid = Math.floor((state.lo + state.hi) / 2);
  return newIsBetter ? step(ranked, state.lo, mid) : step(ranked, mid + 1, state.hi);
}

/** "Too close to call" — place the new course directly below the one it was compared to. */
export function answerTie(state: Insertion): Insertion {
  if (state.done) return state;
  return { done: true, index: Math.floor((state.lo + state.hi) / 2) + 1 };
}

export function insertAt<T>(list: T[], index: number, item: T): T[] {
  return [...list.slice(0, index), item, ...list.slice(index)];
}

/**
 * Maps a rank position to a 1–10 score so dimensions can be blended.
 * The best course gets 10, the worst gets 1, the rest are spaced evenly.
 */
export function scoreFromRank(index: number, count: number): number {
  if (count <= 1) return 10;
  const score = 10 - (9 * index) / (count - 1);
  return Math.round(score * 10) / 10;
}
