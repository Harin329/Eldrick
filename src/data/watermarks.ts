import { PATHS } from "../workspace/layout.js";
import { readJson, writeJson, type Fs } from "./store.js";

export type SourceName = "rounds" | "shots" | "practice" | "recovery";

export interface Watermarks {
  /** Last successfully ingested timestamp per source, ISO 8601. */
  sources: Partial<Record<SourceName, string>>;
  updated?: string;
}

const EMPTY: Watermarks = { sources: {} };

export async function readWatermarks(fs: Fs): Promise<Watermarks> {
  const value = await readJson<Watermarks>(fs, PATHS.data.watermarks, EMPTY);
  return { sources: value.sources ?? {}, updated: value.updated };
}

export async function writeWatermarks(fs: Fs, watermarks: Watermarks, now: Date): Promise<void> {
  await writeJson(fs, PATHS.data.watermarks, {
    ...watermarks,
    updated: now.toISOString(),
  });
}

/**
 * Advance a watermark only if the new value is later.
 *
 * Monotonic on purpose: a source that briefly reports an older cursor must not
 * cause us to re-walk history and risk duplicate work.
 */
export function advance(
  watermarks: Watermarks,
  source: SourceName,
  candidate: string | undefined,
): Watermarks {
  if (!candidate) return watermarks;
  const current = watermarks.sources[source];
  if (current && current >= candidate) return watermarks;
  return { ...watermarks, sources: { ...watermarks.sources, [source]: candidate } };
}

/** The largest `date`-ish field across a batch, used to advance the watermark. */
export function maxTimestamp(records: Array<Record<string, unknown>>, field = "date"): string | undefined {
  let max: string | undefined;
  for (const record of records) {
    const value = record[field];
    if (typeof value !== "string" || value === "") continue;
    if (max === undefined || value > max) max = value;
  }
  return max;
}
