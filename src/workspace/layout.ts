/**
 * The workspace layout.
 *
 * `/notes/` and `/experiments/` are append-and-amend, never delete. A falsified
 * hypothesis moves to retired.md with its reason attached; the history of what
 * was tried and failed prevents the agent re-testing the same dead end every
 * six weeks.
 */

export const PATHS = {
  data: {
    dir: "/data",
    rounds: "/data/rounds.csv",
    shots: "/data/shots.csv",
    practice: "/data/practice.csv",
    recovery: "/data/recovery.csv",
    watermarks: "/data/_watermarks.json",
    holdout: "/data/_holdout.json",
    /**
     * Sealed rounds live here, physically separate from the generation-visible
     * CSVs. The seal is structural, not advisory — see holdout.ts.
     */
    sealedDir: "/data/_sealed",
    sealedRounds: "/data/_sealed/rounds.csv",
    sealedShots: "/data/_sealed/shots.csv",
  },
  notes: {
    dir: "/notes",
    beliefs: "/notes/beliefs.md",
    hypotheses: "/notes/hypotheses.md",
    retired: "/notes/retired.md",
    player: "/notes/player.md",
    /** Machine-readable mirror of hypotheses.md. The markdown is for humans. */
    registry: "/notes/_registry.json",
  },
  experiments: {
    dir: "/experiments",
  },
  scripts: {
    dir: "/scripts",
    stats: "/scripts/stats.js",
    csv: "/scripts/csv.js",
  },
  reports: {
    dir: "/reports",
    weekly: "/reports/weekly",
    tournaments: "/reports/tournaments",
    /** One line per run. The record of nights that correctly did nothing. */
    log: "/reports/run-log.md",
  },
  /** Scratch space for the current run. Cleared at the start of each night. */
  scratch: {
    dir: "/scratch",
    orient: "/scratch/orient.md",
    plan: "/scratch/plan.md",
  },
} as const;

/** Directories created on first boot. */
export const SCAFFOLD_DIRS = [
  PATHS.data.dir,
  PATHS.data.sealedDir,
  PATHS.notes.dir,
  PATHS.experiments.dir,
  PATHS.scripts.dir,
  PATHS.reports.dir,
  PATHS.reports.weekly,
  PATHS.reports.tournaments,
  PATHS.scratch.dir,
] as const;

/** Slug for an experiment folder: YYYY-MM-DD-{slug}. */
export function experimentDir(id: string): string {
  return `${PATHS.experiments.dir}/${id}`;
}

export function experimentFile(id: string, name: string): string {
  return `${experimentDir(id)}/${name}`;
}

/** ISO week key for weekly reports: YYYY-WW. */
export function isoWeekKey(date: Date): string {
  // ISO 8601: week 1 is the week containing the first Thursday of the year.
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7; // Monday=1 … Sunday=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-${String(week).padStart(2, "0")}`;
}

export function weeklyReportPath(date: Date): string {
  return `${PATHS.reports.weekly}/${isoWeekKey(date)}.md`;
}

export function tournamentReportPath(event: string): string {
  return `${PATHS.reports.tournaments}/${slugify(event)}.md`;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** YYYY-MM-DD in UTC. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
