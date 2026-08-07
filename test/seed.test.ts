import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MemFs } from "./helpers/memfs.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import { SEED_SCRIPTS } from "../src/generated/scripts.js";
import { readOr, exists } from "../src/data/store.js";
import { PATHS, SCAFFOLD_DIRS } from "../src/workspace/layout.js";

describe("generated seed scripts", () => {
  it("is in sync with workspace-scripts/", () => {
    // Guards against src/generated/scripts.ts going stale. If this fails, run
    // `npm run build:seed`.
    const dir = join(process.cwd(), "workspace-scripts");
    const files = readdirSync(dir).filter((name) => name.endsWith(".js"));

    expect(Object.keys(SEED_SCRIPTS).sort()).toEqual(
      files.map((name) => name.replace(/\.js$/, "")).sort(),
    );

    for (const file of files) {
      const key = file.replace(/\.js$/, "");
      expect(SEED_SCRIPTS[key]).toBe(readFileSync(join(dir, file), "utf8"));
    }
  });

  it("carries the analysis toolkit the prompts point the agent at", () => {
    expect(SEED_SCRIPTS.stats).toContain("export function permutationTest");
    expect(SEED_SCRIPTS.stats).toContain("export function benjaminiHochberg");
    expect(SEED_SCRIPTS.csv).toContain("export function parseCsv");
  });
});

describe("seedWorkspace", () => {
  it("creates the whole layout on first boot", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs);

    for (const dir of SCAFFOLD_DIRS) {
      expect(fs.dirs.has(dir), `missing directory ${dir}`).toBe(true);
    }

    for (const path of [
      PATHS.data.rounds,
      PATHS.data.shots,
      PATHS.data.practice,
      PATHS.data.recovery,
      PATHS.data.watermarks,
      PATHS.data.holdout,
      PATHS.notes.player,
      PATHS.notes.beliefs,
      PATHS.notes.hypotheses,
      PATHS.notes.retired,
      PATHS.notes.registry,
      PATHS.scripts.stats,
      PATHS.scripts.csv,
      PATHS.reports.log,
    ]) {
      expect(await exists(fs, path), `missing file ${path}`).toBe(true);
    }
  });

  it("writes CSV headers so the files parse before any data arrives", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs);
    expect(await readOr(fs, PATHS.data.rounds, "")).toMatch(/^round_id,date,course/);
    expect(await readOr(fs, PATHS.data.shots, "")).toMatch(/^shot_id,round_id/);
  });

  it("never clobbers hand-written notes on a re-run", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs);
    await fs.writeFile(PATHS.notes.player, "# Player\n\nLeft-handed, weak left wrist.\n");

    await seedWorkspace(fs);

    expect(await readOr(fs, PATHS.notes.player, "")).toContain("weak left wrist");
  });

  it("refreshes the analysis scripts even on a re-run", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs);
    await fs.writeFile(PATHS.scripts.stats, "// agent scribbled over this");

    await seedWorkspace(fs);

    expect(await readOr(fs, PATHS.scripts.stats, "")).toContain("export function permutationTest");
  });

  it("accepts hand-written player and belief seeds", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs, {
      player: "# Player\n\nGoal: single figures by October.\n",
      beliefs: "# Beliefs\n\n- **[tentative]** Wedge distance control is the primary leak.\n",
    });

    expect(await readOr(fs, PATHS.notes.player, "")).toContain("single figures");
    expect(await readOr(fs, PATHS.notes.beliefs, "")).toContain("primary leak");
  });

  it("overwrites when forced", async () => {
    const fs = new MemFs();
    await seedWorkspace(fs, { player: "original" });
    await seedWorkspace(fs, { player: "replaced", force: true });
    expect(await readOr(fs, PATHS.notes.player, "")).toBe("replaced");
  });
});
