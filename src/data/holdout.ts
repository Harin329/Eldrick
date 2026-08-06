import { HOLDOUT_ROUNDS } from "../config.js";
import { PATHS } from "../workspace/layout.js";
import { mergeById, type Row } from "./csv.js";
import { ROUND_COLUMNS, SHOT_COLUMNS } from "./records.js";
import { readCsv, readJson, writeCsv, writeJson, type Fs } from "./store.js";

/**
 * The holdout seal.
 *
 * The plan describes the seal as a list of round ids excluded from hypothesis
 * generation. Implemented that way it is advisory — the agent can read
 * rounds.csv and ignore the list, and it will, because nothing stops it.
 *
 * So the seal here is structural instead. Sealed rounds and their shots are
 * physically absent from /data/rounds.csv and /data/shots.csv, which is all the
 * generation phase can see. Resolution reads the union explicitly. An agent
 * cannot peek at held-out data because the bytes are not in the files it reads.
 *
 * Rounds age out as new ones arrive: every ingest re-partitions, so the newest
 * N are always the sealed ones and everything older becomes visible.
 */

export interface HoldoutEntry {
  round_id: string;
  date: string;
  sealed_at: string;
}

export interface HoldoutState {
  holdout_size: number;
  sealed: HoldoutEntry[];
  updated?: string;
}

export interface PartitionResult {
  openRounds: Row[];
  sealedRounds: Row[];
  openShots: Row[];
  sealedShots: Row[];
  /** Rounds that were sealed last run and are now visible. */
  agedOut: string[];
}

/**
 * Split rounds into the newest N (sealed) and the rest (open).
 *
 * Ordering is by date descending, tie-broken by round_id descending, so the
 * partition is deterministic for a given input set regardless of arrival order.
 */
export function partition(
  rounds: Row[],
  shots: Row[],
  previouslySealed: readonly string[],
  holdoutSize: number = HOLDOUT_ROUNDS,
): PartitionResult {
  const ordered = [...rounds].sort(compareRoundsNewestFirst);
  const sealedRounds = ordered.slice(0, Math.max(0, holdoutSize));
  const openRounds = ordered.slice(Math.max(0, holdoutSize));

  const sealedIds = new Set(sealedRounds.map((r) => r.round_id ?? ""));
  const openIds = new Set(openRounds.map((r) => r.round_id ?? ""));

  const openShots: Row[] = [];
  const sealedShots: Row[] = [];
  for (const shot of shots) {
    const roundRef = shot.round_id ?? "";
    if (openIds.has(roundRef)) {
      openShots.push(shot);
    } else if (sealedIds.has(roundRef)) {
      sealedShots.push(shot);
    } else {
      // Orphan: the shot's round has not been ingested yet, so we cannot know
      // how recent it is. Hold it back rather than risk leaking a sealed round
      // through the shot table. It lands correctly on the next ingest once its
      // round arrives, and resolution can see it in the meantime.
      sealedShots.push(shot);
    }
  }

  const agedOut = previouslySealed.filter((id) => openIds.has(id));

  return { openRounds, sealedRounds, openShots, sealedShots, agedOut };
}

function compareRoundsNewestFirst(a: Row, b: Row): number {
  const dateA = a.date ?? "";
  const dateB = b.date ?? "";
  if (dateA !== dateB) return dateA < dateB ? 1 : -1;
  const idA = a.round_id ?? "";
  const idB = b.round_id ?? "";
  if (idA !== idB) return idA < idB ? 1 : -1;
  return 0;
}

export async function readHoldout(fs: Fs): Promise<HoldoutState> {
  const state = await readJson<HoldoutState>(fs, PATHS.data.holdout, {
    holdout_size: HOLDOUT_ROUNDS,
    sealed: [],
  });
  return {
    holdout_size: state.holdout_size ?? HOLDOUT_ROUNDS,
    sealed: state.sealed ?? [],
    updated: state.updated,
  };
}

/**
 * Merge incoming records into the store and re-apply the seal.
 *
 * Idempotent: rows are merged by id, so a repeated ingest of the same records
 * adds nothing. Returns what actually changed for the run log.
 */
export async function ingestAndReseal(
  fs: Fs,
  incoming: { rounds: Row[]; shots: Row[] },
  now: Date,
  holdoutSize: number = HOLDOUT_ROUNDS,
): Promise<{
  addedRounds: number;
  addedShots: number;
  duplicateRounds: number;
  duplicateShots: number;
  sealed: string[];
  agedOut: string[];
}> {
  const [openRounds, sealedRoundsPrev, openShots, sealedShotsPrev, holdout] = await Promise.all([
    readCsv(fs, PATHS.data.rounds),
    readCsv(fs, PATHS.data.sealedRounds),
    readCsv(fs, PATHS.data.shots),
    readCsv(fs, PATHS.data.sealedShots),
    readHoldout(fs),
  ]);

  // Work against the union — the seal is re-derived from scratch each time, so
  // partitioning has to see every round we hold.
  const allRoundsBefore = [...openRounds, ...sealedRoundsPrev];
  const allShotsBefore = [...openShots, ...sealedShotsPrev];

  const roundMerge = mergeById(allRoundsBefore, incoming.rounds, "round_id");
  const shotMerge = mergeById(allShotsBefore, incoming.shots, "shot_id");

  const previouslySealed = holdout.sealed.map((entry) => entry.round_id);
  const split = partition(roundMerge.rows, shotMerge.rows, previouslySealed, holdoutSize);

  await Promise.all([
    writeCsv(fs, PATHS.data.rounds, split.openRounds, ROUND_COLUMNS),
    writeCsv(fs, PATHS.data.sealedRounds, split.sealedRounds, ROUND_COLUMNS),
    writeCsv(fs, PATHS.data.shots, split.openShots, SHOT_COLUMNS),
    writeCsv(fs, PATHS.data.sealedShots, split.sealedShots, SHOT_COLUMNS),
  ]);

  const sealedAtById = new Map(holdout.sealed.map((entry) => [entry.round_id, entry.sealed_at]));
  const state: HoldoutState = {
    holdout_size: holdoutSize,
    sealed: split.sealedRounds.map((round) => ({
      round_id: round.round_id ?? "",
      date: round.date ?? "",
      // Preserve the original seal time so "how long has this been held back"
      // stays answerable across runs.
      sealed_at: sealedAtById.get(round.round_id ?? "") ?? now.toISOString(),
    })),
    updated: now.toISOString(),
  };
  await writeJson(fs, PATHS.data.holdout, state);

  return {
    addedRounds: roundMerge.added,
    addedShots: shotMerge.added,
    duplicateRounds: roundMerge.duplicates,
    duplicateShots: shotMerge.duplicates,
    sealed: state.sealed.map((entry) => entry.round_id),
    agedOut: split.agedOut,
  };
}

/**
 * The union of open and sealed data.
 *
 * Only phase 3 (RESOLVE) may call this, and only for a hypothesis that was
 * registered before the sealed rounds were played. That ordering is what makes
 * the holdout meaningful; see epistemics/guardrails.ts.
 */
export async function readFullDataset(fs: Fs): Promise<{ rounds: Row[]; shots: Row[] }> {
  const [openRounds, sealedRounds, openShots, sealedShots] = await Promise.all([
    readCsv(fs, PATHS.data.rounds),
    readCsv(fs, PATHS.data.sealedRounds),
    readCsv(fs, PATHS.data.shots),
    readCsv(fs, PATHS.data.sealedShots),
  ]);
  return {
    rounds: [...openRounds, ...sealedRounds].sort(compareRoundsNewestFirst),
    shots: [...openShots, ...sealedShots],
  };
}
