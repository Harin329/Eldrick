# Eldrick mobile

Track and rank the golf courses you've played. Expo (SDK 58) + React Native, iOS and Android.

## What it does

- **The daily shot.** Every round gets one predetermined shot on one predetermined hole — e.g. *hole 7 · tee shot*. When you reach that hole the app buzzes and opens a 3‑minute capture window: a 5‑second back‑camera clip of the shot, then the front camera grabs your reaction. Captures after the window are kept but marked late. The challenge is a pure function of `(course, date)`, so anyone playing the same course on the same day gets the same shot.
- **Rankings by dimension, not one star rating.**
  - *Beauty* and *design* are ranked pairwise: after your first round at a course you answer "which was more beautiful?" a few times and it's binary‑inserted into your list (~log₂ n questions). Position maps to a 1–10 score.
  - *Condition* is rated per round (greens, fairways, tee boxes, bunkers, 1–5 each) and blended with a 90‑day half‑life, so this month counts more than last year.
  - *Overall* is a weighted blend you control from the Rankings tab.
- **Scorecard.** Hole‑by‑hole strokes, putts, fairway (left / hit / right), penalties → score to par, putts, FIR, GIR.
- **Reel.** Every captured shot, with the reaction inset, per course and across all courses.

Everything is stored on device (SQLite + the document directory). No account or backend yet.

## Running

```bash
cd mobile
npm install
npx expo start        # open in Expo Go, or a dev build
```

All native modules used (camera, sqlite, video, haptics, file-system, crypto) ship in Expo Go, so a dev build isn't needed yet. The camera needs a real device.

```bash
npm run typecheck
npm run lint
npm test              # challenge seeding, pairwise ranking, condition, scorecard stats
```

Builds go through EAS (`eas.json` has development / preview / production profiles). Run `npx eas-cli@latest init` once to link the project before the first build.

## Layout

```
src/app/                 routes (Expo Router)
  (tabs)/index.tsx       Play — start / continue a round, recent rounds
  (tabs)/rankings.tsx    Overall / Beauty / Design / Condition, weights
  (tabs)/reel.tsx        all captured shots
  course/new.tsx         add a course (name, city, pars)
  course/[id].tsx        scores, re-rank, reel, rounds
  round/[id]/index.tsx   hole-by-hole entry + daily-shot prompt
  round/[id]/capture.tsx shot clip + reaction capture
  round/[id]/finish.tsx  condition ratings + pairwise ranking
src/lib/                 pure logic (unit tested)
  challenge.ts           seeded daily shot
  ranking.ts             binary-insertion pairwise ranking
  condition.ts           per-round condition, recency weighting
  overall.ts             weighted blend
  scorecard.ts           stats + written-totals checksum
  media.ts               clip storage (relative paths)
src/db/                  SQLite schema/migrations, queries, useQuery hook
```

## Next up

- **Scorecard scan.** `checkTotals` in `src/lib/scorecard.ts` is the checksum: compare the handwritten OUT / IN / TOT boxes to the per-hole numbers a vision model read, and flag the holes to confirm. The model call belongs behind a small Worker endpoint, not an API key in the app.
- **Course data.** Pars are entered by hand. A course database would fill pars/yardages and hole GPS, which would let the capture prompt fire from a geofence instead of from the hole you're scoring.
- **Friends.** Comparisons are logged in a `comparisons` table so rankings can be refit (Bradley–Terry) or shared later; the seeded challenge already lines up across players.
