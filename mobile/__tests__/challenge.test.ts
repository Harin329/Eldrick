import {
  courseKey,
  dailyChallenge,
  fnv1a,
  isLate,
  localDate,
  mulberry32,
  CAPTURE_WINDOW_MINUTES,
} from '@/lib/challenge';

const PAR_72 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];

describe('courseKey', () => {
  it('ignores case, punctuation, accents and filler words', () => {
    expect(courseKey('Ledgeview Golf & Country Club')).toBe(courseKey('ledgeview'));
    expect(courseKey('The Links at Terravista')).toBe(courseKey('At Terravista'));
    expect(courseKey('Campo Olímpico de Golfe')).toBe('campoolimpicodegolfe');
  });
});

describe('dailyChallenge', () => {
  it('is deterministic for a course and date', () => {
    const a = dailyChallenge('ledgeview', '2027-05-01', PAR_72);
    const b = dailyChallenge('ledgeview', '2027-05-01', PAR_72);
    expect(a).toEqual(b);
  });

  it('changes from day to day', () => {
    const days = Array.from({ length: 30 }, (_, i) => `2027-05-${String(i + 1).padStart(2, '0')}`);
    const distinct = new Set(days.map((d) => JSON.stringify(dailyChallenge('ledgeview', d, PAR_72))));
    expect(distinct.size).toBeGreaterThan(10);
  });

  it('skips the first two holes on a full course', () => {
    for (let i = 0; i < 365; i++) {
      const c = dailyChallenge('k', `day-${i}`, PAR_72);
      expect(c.hole).toBeGreaterThanOrEqual(3);
      expect(c.hole).toBeLessThanOrEqual(18);
    }
  });

  it('never asks for an approach on a par 3', () => {
    for (let i = 0; i < 365; i++) {
      const c = dailyChallenge('k', `day-${i}`, PAR_72);
      if (PAR_72[c.hole - 1] === 3) expect(c.shot).not.toBe('approach');
    }
  });

  it('works for very short courses', () => {
    expect(dailyChallenge('pitch', '2027-01-01', [3, 3]).hole).toBeGreaterThanOrEqual(1);
    expect(() => dailyChallenge('x', '2027-01-01', [])).toThrow();
  });
});

describe('PRNG', () => {
  it('fnv1a is stable', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
  });

  it('mulberry32 stays in [0, 1)', () => {
    const r = mulberry32(42);
    for (let i = 0; i < 1000; i++) {
      const x = r();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('timing', () => {
  it('formats local dates', () => {
    expect(localDate(new Date(2027, 0, 5, 23, 30))).toBe('2027-01-05');
  });

  it('flags captures outside the window as late', () => {
    const t = 1_000_000;
    expect(isLate(t, t + CAPTURE_WINDOW_MINUTES * 60_000)).toBe(false);
    expect(isLate(t, t + CAPTURE_WINDOW_MINUTES * 60_000 + 1)).toBe(true);
  });
});
