import type { SeasonCoach } from "./coach.js";

export interface Env {
  COACH: DurableObjectNamespace<SeasonCoach>;
  LOADER: unknown;

  /** Optional. Absent unless the container backend is enabled in wrangler.jsonc. */
  COACH_CONTAINER?: unknown;

  /** Optional. Archive for aged-out experiment folders and raw source data. */
  ARCHIVE?: R2Bucket;

  COACH_TZ_OFFSET_MINUTES?: string;
  COACH_NIGHTLY_HOUR_LOCAL?: string;
  COACH_PLAYER_ID?: string;

  COACH_MODEL_PROVIDER?: string;
  COACH_MODEL_ID?: string;
  COACH_MODEL_BASE_URL?: string;
  /** Required only by the workers-ai provider, whose base URL is account-scoped. */
  CLOUDFLARE_ACCOUNT_ID?: string;

  ROUNDS_API_URL?: string;
  RECOVERY_API_URL?: string;
  NOTIFY_WEBHOOK_URL?: string;

  /** Secrets — set with `wrangler secret put`, never in wrangler.jsonc. */
  MODEL_API_KEY?: string;
  ROUNDS_API_TOKEN?: string;
  RECOVERY_API_TOKEN?: string;
  NOTIFY_TOKEN?: string;
  /** Guards the manual HTTP entry points (run-now, tournament, seed). */
  ADMIN_TOKEN?: string;
}

export function intVar(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
