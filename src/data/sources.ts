import { NETWORK_TIMEOUTS_MS } from "../config.js";
import type { Env } from "../env.js";
import {
  PRACTICE_COLUMNS,
  RECOVERY_COLUMNS,
  ROUND_COLUMNS,
  SHOT_COLUMNS,
  practiceId,
  practiceSchema,
  recoveryId,
  recoverySchema,
  roundId,
  roundSchema,
  shotId,
  shotSchema,
  toRow,
} from "./records.js";
import type { Row } from "./csv.js";

/**
 * Ingestion adapters.
 *
 * Two rules the plan is explicit about, both implemented here rather than left
 * to the caller:
 *
 *  1. Hard timeouts on every network call.
 *  2. A failed ingest skips the night cleanly. `fetchAll` either returns a
 *     complete, validated batch or reports failure — it never returns a partial
 *     batch, so the caller cannot half-write /data/.
 */

export interface IngestBatch {
  rounds: Row[];
  shots: Row[];
  practice: Row[];
  recovery: Row[];
  /** Records that failed validation, kept for the run log rather than silently dropped. */
  rejected: Array<{ source: string; reason: string }>;
}

export type IngestOutcome =
  | { ok: true; batch: IngestBatch }
  | { ok: false; reason: string; source: string };

interface SourcePayload {
  rounds?: unknown[];
  shots?: unknown[];
  practice?: unknown[];
  recovery?: unknown[];
}

export async function fetchAll(env: Env, since: {
  rounds?: string;
  recovery?: string;
}): Promise<IngestOutcome> {
  const rejected: IngestBatch["rejected"] = [];

  const roundsUrl = env.ROUNDS_API_URL?.trim();
  const recoveryUrl = env.RECOVERY_API_URL?.trim();

  // No sources configured is a legitimate quiet night, not an error. The coach
  // runs, finds nothing new, and exits at ORIENT.
  if (!roundsUrl && !recoveryUrl) {
    return { ok: true, batch: { rounds: [], shots: [], practice: [], recovery: [], rejected } };
  }

  let roundsPayload: SourcePayload = {};
  let recoveryPayload: SourcePayload = {};

  if (roundsUrl) {
    const result = await getJson(roundsUrl, since.rounds, env.ROUNDS_API_TOKEN);
    if (!result.ok) return { ok: false, source: "rounds", reason: result.reason };
    roundsPayload = result.value;
  }

  if (recoveryUrl) {
    const result = await getJson(recoveryUrl, since.recovery, env.RECOVERY_API_TOKEN);
    if (!result.ok) return { ok: false, source: "recovery", reason: result.reason };
    recoveryPayload = result.value;
  }

  const rounds = validate(roundsPayload.rounds, "rounds", rejected, (raw) => {
    const parsed = roundSchema.parse(raw);
    return toRow({ ...parsed, round_id: roundId(parsed) }, ROUND_COLUMNS);
  });

  const shots = validate(roundsPayload.shots, "shots", rejected, (raw) => {
    const parsed = shotSchema.parse(raw);
    return toRow({ ...parsed, shot_id: shotId(parsed) }, SHOT_COLUMNS);
  });

  const practice = validate(
    roundsPayload.practice ?? recoveryPayload.practice,
    "practice",
    rejected,
    (raw) => {
      const parsed = practiceSchema.parse(raw);
      return toRow({ ...parsed, session_id: practiceId(parsed) }, PRACTICE_COLUMNS);
    },
  );

  const recovery = validate(recoveryPayload.recovery, "recovery", rejected, (raw) => {
    const parsed = recoverySchema.parse(raw);
    return toRow({ ...parsed, date: recoveryId(parsed) }, RECOVERY_COLUMNS);
  });

  return { ok: true, batch: { rounds, shots, practice, recovery, rejected } };
}

function validate(
  raw: unknown[] | undefined,
  source: string,
  rejected: IngestBatch["rejected"],
  map: (value: unknown) => Row,
): Row[] {
  if (!Array.isArray(raw)) return [];
  const rows: Row[] = [];
  for (const item of raw) {
    try {
      rows.push(map(item));
    } catch (error) {
      rejected.push({ source, reason: describe(error) });
    }
  }
  return rows;
}

async function getJson(
  url: string,
  since: string | undefined,
  token: string | undefined,
): Promise<{ ok: true; value: SourcePayload } | { ok: false; reason: string }> {
  const target = new URL(url);
  if (since) target.searchParams.set("since", since);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUTS_MS.ingest);

  try {
    const response = await fetch(target.toString(), {
      headers: {
        accept: "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ok: false, reason: `HTTP ${response.status} from ${target.host}` };
    }

    const value = (await response.json()) as SourcePayload;
    if (typeof value !== "object" || value === null) {
      return { ok: false, reason: "response was not a JSON object" };
    }
    return { ok: true, value };
  } catch (error) {
    return { ok: false, reason: describe(error) };
  } finally {
    clearTimeout(timer);
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    return error.name === "AbortError" ? "timed out" : error.message;
  }
  return String(error);
}
