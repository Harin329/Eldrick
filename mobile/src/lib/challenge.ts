/**
 * The daily shot — a BeReal-style challenge: one predetermined shot on one
 * predetermined hole, captured on camera during the round.
 *
 * The challenge is a pure function of (course key, date). Anyone playing the
 * same course on the same day gets the same challenge, so clips stay
 * comparable once friends are added, and nothing needs to be stored or synced
 * to agree on it.
 */

export type ShotType = 'tee' | 'approach' | 'putt';

export type Challenge = {
  /** 1-based hole number. */
  hole: number;
  shot: ShotType;
};

/** Minutes from the prompt firing until a capture counts as late. */
export const CAPTURE_WINDOW_MINUTES = 3;

/** Seconds of video recorded for the shot itself. */
export const CLIP_SECONDS = 5;

export const SHOT_LABELS: Record<ShotType, string> = {
  tee: 'Tee shot',
  approach: 'Approach',
  putt: 'First putt',
};

/** Normalises a course name so small typing differences share a seed. */
export function courseKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(golf|country|club|course|links|g\.?c\.?|c\.?c\.?|the)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
}

/** 32-bit FNV-1a. Stable across platforms and JS engines. */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32 — tiny seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shotOptions(par: number): { shot: ShotType; weight: number }[] {
  if (par <= 3) {
    // On a par 3 the tee shot *is* the approach — the most camera-worthy shot.
    return [
      { shot: 'tee', weight: 3 },
      { shot: 'putt', weight: 1 },
    ];
  }
  return [
    { shot: 'tee', weight: 2 },
    { shot: 'approach', weight: 2 },
    { shot: 'putt', weight: 1 },
  ];
}

function weightedPick<T extends { weight: number }>(items: T[], r: number): T {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let x = r * total;
  for (const item of items) {
    x -= item.weight;
    if (x < 0) return item;
  }
  return items[items.length - 1];
}

/**
 * @param key   output of {@link courseKey}
 * @param date  local calendar date, `YYYY-MM-DD`
 * @param pars  par for each hole, in order
 */
export function dailyChallenge(key: string, date: string, pars: number[]): Challenge {
  if (pars.length === 0) throw new Error('A course needs at least one hole');
  const rand = mulberry32(fnv1a(`${key}|${date}`));

  // Skip the first two holes when we can: you're still warming up, and the
  // first tee is where people are waiting behind you.
  const first = pars.length > 3 ? 3 : 1;
  const candidates = pars.map((par, i) => ({ hole: i + 1, par })).filter((h) => h.hole >= first);

  // Par 3s are weighted up — a tee shot at the green makes the best clip.
  const hole = weightedPick(
    candidates.map((h) => ({ ...h, weight: h.par === 3 ? 2 : 1 })),
    rand(),
  );
  const { shot } = weightedPick(shotOptions(hole.par), rand());
  return { hole: hole.hole, shot };
}

/** Local `YYYY-MM-DD` for a Date (not UTC — a 5pm round in Vancouver is still "today"). */
export function localDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isLate(promptedAt: number, capturedAt: number): boolean {
  return capturedAt - promptedAt > CAPTURE_WINDOW_MINUTES * 60_000;
}
