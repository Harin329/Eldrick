import type { Fs } from "../data/store.js";
import type { Env } from "../env.js";

/**
 * State threaded through one nightly run.
 *
 * Tools mutate this rather than reporting back through prose, so the loop's
 * control flow depends on facts (did the agent call stopRun?) rather than on
 * parsing what the model said it was going to do.
 */
export interface RunContext {
  runId: string;
  fs: Fs;
  env: Env;
  now: Date;

  /** Set by the stopRun tool. A non-empty value ends the run at ORIENT. */
  stop?: { reason: string };

  /**
   * Set by the proposeInvestigation tool. Absent means no GENERATE phase — the
   * default is to do nothing, and the agent must argue its way past that.
   */
  proposal?: { reason: string };

  /** Enforces the one-per-run half of the hypothesis rate limit. */
  registeredThisRun: number;

  /** Ids registered this run, for the digest. */
  registered: string[];

  /** Resolutions applied this run, for the digest. */
  resolved: Array<{ id: string; verdict: string; promoted: boolean }>;

  /** Notifications actually sent, so REPORT cannot silently no-op. */
  notified: boolean;

  /** Human-readable notes accumulated across phases for the run log. */
  log: string[];
}

export function createRunContext(params: {
  runId: string;
  fs: Fs;
  env: Env;
  now: Date;
}): RunContext {
  return {
    ...params,
    registeredThisRun: 0,
    registered: [],
    resolved: [],
    notified: false,
    log: [],
  };
}
