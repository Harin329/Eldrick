import { HOLDOUT_ROUNDS, PRACTICE_SPLIT } from "../config.js";
import { serializeCsv } from "../data/csv.js";
import {
  PRACTICE_COLUMNS,
  RECOVERY_COLUMNS,
  ROUND_COLUMNS,
  SHOT_COLUMNS,
} from "../data/records.js";
import { exists, writeJson, type Fs } from "../data/store.js";
import { SEED_SCRIPTS } from "../generated/scripts.js";
import { PATHS, SCAFFOLD_DIRS } from "./layout.js";

/**
 * First-boot scaffolding.
 *
 * The plan is emphatic that this should not cold-start: the agent begins from
 * the current state of knowledge about the player rather than rediscovering it
 * over three months. player.md and beliefs.md are meant to be filled in by hand
 * before the agent is trusted with anything — the defaults written here are
 * templates that say so.
 */

export interface SeedOptions {
  /** Contents for /notes/player.md. */
  player?: string;
  /** Contents for /notes/beliefs.md. Seed existing diagnoses as `tentative`. */
  beliefs?: string;
  /** Overwrite notes that already exist. Off by default — notes are never clobbered. */
  force?: boolean;
}

export async function seedWorkspace(fs: Fs, options: SeedOptions = {}): Promise<string[]> {
  const written: string[] = [];

  for (const dir of SCAFFOLD_DIRS) {
    await fs.mkdir(dir, { recursive: true });
  }

  // Analysis toolkit. Always refreshed — these are ours, not the agent's, and a
  // stale copy is worse than none.
  for (const [name, source] of Object.entries(SEED_SCRIPTS)) {
    const path = `${PATHS.scripts.dir}/${name}.js`;
    await fs.writeFile(path, source);
    written.push(path);
  }

  const seeds: Array<[string, string]> = [
    [PATHS.data.rounds, serializeCsv([], ROUND_COLUMNS)],
    [PATHS.data.shots, serializeCsv([], SHOT_COLUMNS)],
    [PATHS.data.practice, serializeCsv([], PRACTICE_COLUMNS)],
    [PATHS.data.recovery, serializeCsv([], RECOVERY_COLUMNS)],
    [PATHS.data.sealedRounds, serializeCsv([], ROUND_COLUMNS)],
    [PATHS.data.sealedShots, serializeCsv([], SHOT_COLUMNS)],
    [PATHS.notes.player, options.player ?? DEFAULT_PLAYER],
    [PATHS.notes.beliefs, options.beliefs ?? DEFAULT_BELIEFS],
    [PATHS.notes.hypotheses, DEFAULT_HYPOTHESES],
    [PATHS.notes.retired, DEFAULT_RETIRED],
    [PATHS.reports.log, DEFAULT_RUN_LOG],
  ];

  for (const [path, content] of seeds) {
    if (!options.force && (await exists(fs, path))) continue;
    await fs.writeFile(path, content);
    written.push(path);
  }

  if (options.force || !(await exists(fs, PATHS.data.watermarks))) {
    await writeJson(fs, PATHS.data.watermarks, { sources: {} });
    written.push(PATHS.data.watermarks);
  }

  if (options.force || !(await exists(fs, PATHS.data.holdout))) {
    await writeJson(fs, PATHS.data.holdout, { holdout_size: HOLDOUT_ROUNDS, sealed: [] });
    written.push(PATHS.data.holdout);
  }

  if (options.force || !(await exists(fs, PATHS.notes.registry))) {
    await writeJson(fs, PATHS.notes.registry, { hypotheses: [], registrations: [] });
    written.push(PATHS.notes.registry);
  }

  return written;
}

const DEFAULT_PLAYER = `# Player

> **This file is a template. Fill it in before trusting the coach with anything.**
>
> The coach reads this on every run. What is written here is the difference
> between an agent that knows the player has a weak left wrist and one that
> spends six weeks rediscovering it from shot data.

## Goals

- Season goal:
- Handicap now / target:
- Events that matter this season:

## Practice

- Available practice time per week:
- Current split: ${Math.round(PRACTICE_SPLIT.putting * 100)}% putting / ${Math.round(
  PRACTICE_SPLIT.shortGame * 100,
)}% short game / ${Math.round(PRACTICE_SPLIT.fullSwing * 100)}% full swing
- Facilities available (range, short-game area, putting green, simulator):

## Equipment

- Driver:
- Irons:
- Wedges (lofts and grinds):
- Putter:
- Ball:
- Last fitting:

## Home courses

- Primary:
- Typical tees and yardage:
- Conditions that recur (wind direction, green speed, kikuyu/bent, elevation):

## Known faults

> Things a coach has already told this player. Seed these so the system starts
> from the current state of knowledge rather than from nothing.

-

## Physical

- Injuries or limitations:
- Typical week's training load:
`;

const DEFAULT_BELIEFS = `# Beliefs

> Confirmed findings only. Every line carries n, an effect size in strokes, and a
> confidence label.
>
> **Seed this file by hand** with what is already established about this player's
> game, marked \`tentative\`. The system will then either confirm those with
> evidence or — more interestingly — fail to.
>
> Format:
> \`- **[tentative]** Statement of the finding. \\\`n=12 rounds\\\` \\\`+0.30 strokes\\\` — seeded, 2026-08-06\`

`;

const DEFAULT_HYPOTHESES = `# Hypotheses

<!-- Generated from /notes/_registry.json. Edits here are overwritten. -->

## Open (0)

_None open._

## Resolved (0)

_None yet._
`;

const DEFAULT_RETIRED = `# Retired hypotheses

> Falsified or abandoned, with the reason attached. Never deleted.
>
> The agent reads this before proposing anything new. The history of what was
> tried and failed is what stops the same dead end being re-tested every six
> weeks.

`;

const DEFAULT_RUN_LOG = `# Run log

> One line per run. Most lines should say that nothing happened — that is the
> system working, not failing.

`;
