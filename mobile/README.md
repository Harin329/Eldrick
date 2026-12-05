# Eldrick mobile

Track and rank the golf courses you've played. Expo (SDK 58) + React Native, iOS and Android.

## What it does

- **The daily shot.** Every round gets one predetermined shot on one predetermined hole — e.g. *hole 7 · tee shot*. When you reach that hole the app buzzes and opens a 3‑minute capture window: a 5‑second back‑camera clip of the shot, then the front camera grabs your reaction. Captures after the window are kept but marked late. The challenge is a pure function of `(course, date)`, so anyone playing the same course on the same day gets the same shot.
- **Rankings by dimension, not one star rating.**
  - *Beauty* and *design* are ranked pairwise: after your first round at a course you answer "which was more beautiful?" a few times and it's binary‑inserted into your list (~log₂ n questions). Position maps to a 1–10 score.
  - *Condition* is rated per round (greens, fairways, tee boxes, bunkers, 1–5 each) and blended with a 90‑day half‑life, so this month counts more than last year.
  - *Overall* is a weighted blend you control from the Rankings tab.
- **Course list.** Adding a course starts with a search over every BC and WA course on TheGrint; picking one fills in the name, city and the par of each hole. Anything not on the list can still be typed in.
- **Scorecard.** Hole‑by‑hole strokes, putts, fairway (left / hit / right), penalties → score to par, putts, FIR, GIR.
- **Reel.** Every captured shot, with the reaction inset, per course and across all courses.

Everything is stored on device (SQLite + the document directory). No account or backend yet.

## Running

```bash
cd mobile
npm install
npx expo start        # open in Expo Go, or a dev build
```

All native modules used (camera, sqlite, video, haptics, file-system, crypto, updates) ship in Expo Go, so a dev build isn't needed for development. Updates are off in Expo Go. The camera needs a real device.

```bash
npm run typecheck
npm run lint
npm test              # challenge seeding, pairwise ranking, condition, scorecard stats
```

## Shipping

`ios/` and `android/` are generated from `app.json` by EAS, so they aren't committed. JavaScript and native code travel differently, so there are two workflows in `.github/workflows/`.

**Update** (`update.yml`) runs on every push to `main` that touches `mobile/`. It publishes the new JavaScript to the `preview` channel. No build, no install. Most changes are pure TypeScript, so this is the normal path. The app checks for an update when it starts and whenever it comes back to the foreground, and restarts into it as soon as it has downloaded, so a push shows up a moment after you next open the app (`src/hooks/use-latest-update.ts`). The restart waits while you're recording the daily shot, finishing a round or adding a course, so it never throws that away. Play → App (at the bottom) shows the app version, the commit the phone is running (with its message), the channel, the runtime version and whether it's an update or the built-in code, with a Check for update button, so a missing update can be diagnosed from the phone.

Both workflows record the commit by running `node scripts/stamp-release.js`, which writes `src/release.json` just before publishing. The committed copy is blank. For a build made from a computer, run it first if you want the commit recorded, then `git checkout src/release.json`. It isn't part of the runtime version, so it never affects which updates a build gets.

**Build** (`build.yml`) is started by hand from the GitHub mobile app or github.com: Actions → Build → Run workflow. EAS builds it on Expo's machines and emails an install link. The `preview` profile is ad hoc internal distribution, so the link installs straight onto a registered iPhone. You need a build, not an update, whenever native code changes: a new native package, a permission, the icon, app.json's native keys, or `package.json`'s scripts.

Both run the typecheck, lint and tests first. An update has no review step in front of it, so that gate is the only one there is.

`runtimeVersion` uses the `fingerprint` policy. It is computed from the native side of the project, so an update is only offered to a build whose native code matches it exactly. A phone on an older build never gets JavaScript that expects native code it doesn't have; it keeps running the last update that matched. The cost is that after any native change you need a new build before further updates reach you.

### One-time setup

1. Create an access token on expo.dev and save it as the `EXPO_TOKEN` repository secret on GitHub (each repository needs its own). Until it's there, the Update workflow skips itself instead of failing.
2. Link the EAS project: `npx eas-cli@latest init` writes `extra.eas.projectId` into `app.json`. Commit it. `app.config.js` turns that ID into the update URL, so nothing else needs configuring. Until it's committed, updates are off in any build and the Update workflow skips itself.
3. Make the first build on a computer, because Apple credentials are set up interactively once:

   ```bash
   npx eas-cli@latest build --platform ios --profile preview
   ```

   If the phone isn't registered for ad hoc installs yet, run `npx eas-cli@latest device:create` first. Then install the build from the link.

Do step 2 before step 3. The project ID is part of the fingerprint, so a build made before it is committed won't match the updates CI publishes. The first build also has to be a real build, because an update can't deliver the code that receives updates.

After that it's phone-only: push to `main` for an update, or tap Run workflow for a build.

## Layout

```
src/app/                 routes (Expo Router)
  (tabs)/index.tsx       Play — start / continue a round, recent rounds
  (tabs)/rankings.tsx    Overall / Beauty / Design / Condition, weights
  (tabs)/reel.tsx        all captured shots
  course/new.tsx         add a course: search the list, or name, city, pars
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
  catalog.ts             searching the BC / WA course list
src/data/courses.json    that list, from scripts/build-course-catalog.js
src/db/                  SQLite schema/migrations, queries, useQuery hook
```

## Next up

- **Scorecard scan.** `checkTotals` in `src/lib/scorecard.ts` is the checksum: compare the handwritten OUT / IN / TOT boxes to the per-hole numbers a vision model read, and flag the holes to confirm. The model call belongs behind a small Worker endpoint, not an API key in the app.
- **Course data.** Pars for BC and WA come from TheGrint (`src/data/courses.json`). To refresh it, run `node scripts/build-course-catalog.js path/to/pro-u1/src/data/golf/snapshot.json`: the course list comes from the Pro-U1 course picker's snapshot of TheGrint's directory, and the pars from each course's scorecard page. Hole GPS is still missing; it would let the capture prompt fire from a geofence instead of from the hole you're scoring.
- **Friends.** Comparisons are logged in a `comparisons` table so rankings can be refit (Bradley–Terry) or shared later; the seeded challenge already lines up across players.
