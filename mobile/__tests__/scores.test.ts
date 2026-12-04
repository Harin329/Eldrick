import { courseConditionScore, roundConditionScore } from '@/lib/condition';
import { overallScore } from '@/lib/overall';
import { blankCard, checkTotals, formatToPar, isGreenInRegulation, summarize, type HoleScore } from '@/lib/scorecard';

describe('condition', () => {
  it('maps 1–5 aspects to 1–10', () => {
    expect(roundConditionScore({ greens: 5, fairways: 5 })).toBe(10);
    expect(roundConditionScore({ greens: 1 })).toBe(1);
    expect(roundConditionScore({ greens: 3 })).toBe(5.5);
    expect(roundConditionScore({})).toBeNull();
    expect(roundConditionScore(null)).toBeNull();
  });

  it('weights recent rounds more heavily', () => {
    const score = courseConditionScore(
      [
        { playedOn: '2027-06-01', condition: { greens: 5 } }, // 10, today
        { playedOn: '2026-06-01', condition: { greens: 1 } }, // 1, a year ago
      ],
      '2027-06-01',
    );
    // A year is ~4 half-lives, so the old round carries ~6% weight.
    expect(score).toBeCloseTo(9.5, 1);
  });

  it('ignores rounds with no condition rating', () => {
    expect(courseConditionScore([{ playedOn: '2027-06-01', condition: null }], '2027-06-01')).toBeNull();
  });
});

describe('overallScore', () => {
  it('blends with weights and renormalises around missing data', () => {
    const w = { beauty: 1, design: 1, condition: 2 };
    expect(overallScore({ beauty: 10, design: 4, condition: 7 }, w)).toBe(7);
    expect(overallScore({ beauty: 10, design: null, condition: 7 }, w)).toBe(8);
    expect(overallScore({ beauty: null, design: null, condition: null }, w)).toBeNull();
    expect(overallScore({ beauty: 10, design: 2, condition: 5 }, { beauty: 0, design: 0, condition: 0 })).toBeNull();
  });
});

function card(strokes: number[], putts?: number[]): HoleScore[] {
  const pars = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
  return blankCard(pars).map((h, i) => ({
    ...h,
    strokes: strokes[i] ?? null,
    putts: putts?.[i] ?? null,
  }));
}

describe('scorecard', () => {
  const even = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];

  it('summarises a full round', () => {
    const s = summarize(card(even, Array(18).fill(2)));
    expect(s.strokes).toBe(72);
    expect(s.toPar).toBe(0);
    expect(s.out).toBe(36);
    expect(s.in).toBe(36);
    expect(s.putts).toBe(36);
    expect(s.greensInRegulation).toBe(18);
  });

  it('handles a partial round', () => {
    const s = summarize(card([5, 4, 3]));
    expect(s.holesPlayed).toBe(3);
    expect(s.toPar).toBe(1);
    expect(s.out).toBeNull();
    expect(s.putts).toBeNull();
  });

  it('judges GIR from strokes and putts', () => {
    const [h] = card([4], [2]);
    expect(isGreenInRegulation(h)).toBe(true);
    expect(isGreenInRegulation({ ...h, strokes: 3, putts: 1 })).toBe(true);
    expect(isGreenInRegulation({ ...h, putts: 1 })).toBe(false); // on in 3, one-putt par
    expect(isGreenInRegulation({ ...h, strokes: 5, putts: 2 })).toBe(false);
    expect(isGreenInRegulation({ ...h, putts: null })).toBeNull();
  });

  it('flags written totals that disagree with the holes', () => {
    const holes = card(even);
    expect(checkTotals(holes, { out: 36, in: 36, total: 72 })).toEqual([]);
    expect(checkTotals(holes, { out: 37, total: 72 })).toEqual([{ box: 'out', written: 37, computed: 36 }]);
  });

  it('formats score to par', () => {
    expect(formatToPar(0)).toBe('E');
    expect(formatToPar(3)).toBe('+3');
    expect(formatToPar(-2)).toBe('-2');
  });
});
