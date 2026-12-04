/**
 * Hole-by-hole scores and the stats derived from them.
 *
 * `checkTotals` is the checksum for the future scorecard scan: the totals a
 * player writes in the OUT / IN / TOT boxes are compared against the sum of
 * the per-hole numbers that were read, and any mismatch points at a misread.
 */

export type Fairway = 'hit' | 'left' | 'right';

export type HoleScore = {
  hole: number;
  par: number;
  strokes: number | null;
  putts: number | null;
  /** Only meaningful on par 4s and 5s. */
  fairway: Fairway | null;
  penalties: number;
};

export type RoundStats = {
  holesPlayed: number;
  strokes: number;
  /** Strokes relative to par over the holes played. */
  toPar: number;
  out: number | null;
  in: number | null;
  putts: number | null;
  fairwaysHit: number;
  fairwayChances: number;
  greensInRegulation: number;
  /** Holes where GIR could be judged (putts recorded). */
  girChances: number;
  penalties: number;
};

export function blankCard(pars: number[]): HoleScore[] {
  return pars.map((par, i) => ({
    hole: i + 1,
    par,
    strokes: null,
    putts: null,
    fairway: null,
    penalties: 0,
  }));
}

export function isGreenInRegulation(h: HoleScore): boolean | null {
  if (h.strokes === null || h.putts === null) return null;
  return h.strokes - h.putts <= h.par - 2;
}

function sumStrokes(holes: HoleScore[]): number | null {
  if (holes.length === 0 || holes.some((h) => h.strokes === null)) return null;
  return holes.reduce((sum, h) => sum + (h.strokes ?? 0), 0);
}

export function summarize(holes: HoleScore[]): RoundStats {
  const played = holes.filter((h) => h.strokes !== null);
  const withPutts = played.filter((h) => h.putts !== null);
  const fairwayHoles = played.filter((h) => h.par >= 4 && h.fairway !== null);

  return {
    holesPlayed: played.length,
    strokes: played.reduce((s, h) => s + (h.strokes ?? 0), 0),
    toPar: played.reduce((s, h) => s + (h.strokes ?? 0) - h.par, 0),
    out: holes.length >= 18 ? sumStrokes(holes.slice(0, 9)) : null,
    in: holes.length >= 18 ? sumStrokes(holes.slice(9, 18)) : null,
    putts: withPutts.length ? withPutts.reduce((s, h) => s + (h.putts ?? 0), 0) : null,
    fairwaysHit: fairwayHoles.filter((h) => h.fairway === 'hit').length,
    fairwayChances: fairwayHoles.length,
    greensInRegulation: withPutts.filter((h) => isGreenInRegulation(h)).length,
    girChances: withPutts.length,
    penalties: played.reduce((s, h) => s + h.penalties, 0),
  };
}

export function formatToPar(toPar: number): string {
  if (toPar === 0) return 'E';
  return toPar > 0 ? `+${toPar}` : `${toPar}`;
}

export type WrittenTotals = { out?: number; in?: number; total?: number };

export type TotalMismatch = { box: keyof WrittenTotals; written: number; computed: number | null };

export function checkTotals(holes: HoleScore[], written: WrittenTotals): TotalMismatch[] {
  const computed: Record<keyof WrittenTotals, number | null> = {
    out: sumStrokes(holes.slice(0, 9)),
    in: holes.length >= 18 ? sumStrokes(holes.slice(9, 18)) : null,
    total: sumStrokes(holes),
  };
  const mismatches: TotalMismatch[] = [];
  for (const box of ['out', 'in', 'total'] as const) {
    const value = written[box];
    if (value === undefined) continue;
    if (computed[box] !== value) mismatches.push({ box, written: value, computed: computed[box] });
  }
  return mismatches;
}
