import { answerInsertion, answerTie, insertAt, scoreFromRank, startInsertion, type Insertion } from '@/lib/ranking';

/** Places `newId` using a hidden true order, counting the questions asked. */
function place(ranked: string[], newId: string, truth: string[]) {
  let state: Insertion = startInsertion(ranked);
  let questions = 0;
  while (!state.done) {
    questions++;
    const newIsBetter = truth.indexOf(newId) < truth.indexOf(state.compareTo);
    state = answerInsertion(ranked, state, newIsBetter);
  }
  return { list: insertAt(ranked, state.index, newId), questions };
}

describe('pairwise insertion', () => {
  it('places into an empty list without asking anything', () => {
    const s = startInsertion([]);
    expect(s).toEqual({ done: true, index: 0 });
  });

  it('recovers the true order from answers alone', () => {
    const truth = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    const arrival = ['e', 'a', 'j', 'c', 'h', 'b', 'g', 'd', 'i', 'f'];
    let list: string[] = [];
    for (const id of arrival) list = place(list, id, truth).list;
    expect(list).toEqual(truth);
  });

  it('asks about log2(n) questions', () => {
    const ranked = Array.from({ length: 64 }, (_, i) => `c${i}`);
    const truth = [...ranked.slice(0, 40), 'new', ...ranked.slice(40)];
    const { list, questions } = place(ranked, 'new', truth);
    expect(list).toEqual(truth);
    expect(questions).toBeLessThanOrEqual(7);
  });

  it('places a tie directly below the course it was compared to', () => {
    const ranked = ['a', 'b', 'c', 'd', 'e'];
    const s = startInsertion(ranked);
    expect(s.done).toBe(false);
    if (s.done) return;
    expect(s.compareTo).toBe('c');
    const done = answerTie(s);
    expect(done).toEqual({ done: true, index: 3 });
    if (done.done) expect(insertAt(ranked, done.index, 'x')).toEqual(['a', 'b', 'c', 'x', 'd', 'e']);
  });

  it('handles new best and new worst', () => {
    expect(place(['b', 'c'], 'a', ['a', 'b', 'c']).list).toEqual(['a', 'b', 'c']);
    expect(place(['a', 'b'], 'c', ['a', 'b', 'c']).list).toEqual(['a', 'b', 'c']);
  });
});

describe('scoreFromRank', () => {
  it('spans 10 to 1', () => {
    expect(scoreFromRank(0, 1)).toBe(10);
    expect(scoreFromRank(0, 5)).toBe(10);
    expect(scoreFromRank(4, 5)).toBe(1);
    expect(scoreFromRank(2, 5)).toBe(5.5);
  });
});
