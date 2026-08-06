import { beforeEach, describe, expect, it } from "vitest";
import { MemFs } from "./helpers/memfs.js";
import { ingestAndReseal, partition, readFullDataset, readHoldout } from "../src/data/holdout.js";
import { readCsv } from "../src/data/store.js";
import { PATHS } from "../src/workspace/layout.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import type { Row } from "../src/data/csv.js";

/**
 * The holdout seal is the single most important guardrail in the system, so
 * these tests care about one thing above all: that held-back data is physically
 * absent from the files the generation phase reads.
 */

function round(id: string, date: string, score = 72): Row {
  return { round_id: id, date, course: "Home", score: String(score), holes: "18" };
}

function shot(id: string, roundId: string, hole = 1): Row {
  return { shot_id: id, round_id: roundId, hole: String(hole), shot_num: "1" };
}

const NOW = new Date("2026-08-06T09:00:00Z");

describe("partition", () => {
  it("seals the newest N rounds and opens the rest", () => {
    const rounds = [
      round("r1", "2026-07-01"),
      round("r2", "2026-07-08"),
      round("r3", "2026-07-15"),
      round("r4", "2026-07-22"),
      round("r5", "2026-07-29"),
    ];
    const result = partition(rounds, [], [], 3);

    expect(result.sealedRounds.map((r) => r.round_id)).toEqual(["r5", "r4", "r3"]);
    expect(result.openRounds.map((r) => r.round_id)).toEqual(["r2", "r1"]);
  });

  it("is deterministic regardless of arrival order", () => {
    const rounds = [
      round("r1", "2026-07-01"),
      round("r2", "2026-07-08"),
      round("r3", "2026-07-15"),
      round("r4", "2026-07-22"),
    ];
    const forward = partition(rounds, [], [], 2);
    const reversed = partition([...rounds].reverse(), [], [], 2);
    expect(forward.sealedRounds).toEqual(reversed.sealedRounds);
    expect(forward.openRounds).toEqual(reversed.openRounds);
  });

  it("breaks date ties on round id so the split never flaps", () => {
    const rounds = [
      round("rB", "2026-07-01"),
      round("rA", "2026-07-01"),
      round("rC", "2026-07-01"),
    ];
    const first = partition(rounds, [], [], 1);
    const second = partition([...rounds].reverse(), [], [], 1);
    expect(first.sealedRounds.map((r) => r.round_id)).toEqual(["rC"]);
    expect(second.sealedRounds).toEqual(first.sealedRounds);
  });

  it("seals the shots belonging to sealed rounds", () => {
    const rounds = [round("r1", "2026-07-01"), round("r2", "2026-07-08")];
    const shots = [shot("s1", "r1"), shot("s2", "r2")];
    const result = partition(rounds, shots, [], 1);

    expect(result.sealedShots.map((s) => s.shot_id)).toEqual(["s2"]);
    expect(result.openShots.map((s) => s.shot_id)).toEqual(["s1"]);
  });

  it("holds back orphan shots rather than leaking them", () => {
    // A shot whose round has not been ingested could belong to a sealed round;
    // we cannot tell, so it stays held back until its round arrives.
    const rounds = [round("r1", "2026-07-01")];
    const shots = [shot("s1", "r1"), shot("s99", "r-unknown")];
    const result = partition(rounds, shots, [], 0);

    expect(result.openShots.map((s) => s.shot_id)).toEqual(["s1"]);
    expect(result.sealedShots.map((s) => s.shot_id)).toEqual(["s99"]);
  });

  it("reports which previously sealed rounds have aged out", () => {
    const rounds = [
      round("r1", "2026-07-01"),
      round("r2", "2026-07-08"),
      round("r3", "2026-07-15"),
    ];
    const result = partition(rounds, [], ["r1", "r2"], 1);
    expect(result.sealedRounds.map((r) => r.round_id)).toEqual(["r3"]);
    expect(result.agedOut.sort()).toEqual(["r1", "r2"]);
  });
});

describe("ingestAndReseal", () => {
  let fs: MemFs;

  beforeEach(async () => {
    fs = new MemFs();
    await seedWorkspace(fs);
  });

  it("is idempotent — re-ingesting the same batch adds nothing", async () => {
    const batch = {
      rounds: [round("r1", "2026-07-01"), round("r2", "2026-07-08")],
      shots: [shot("s1", "r1"), shot("s2", "r2")],
    };

    const first = await ingestAndReseal(fs, batch, NOW, 1);
    expect(first.addedRounds).toBe(2);
    expect(first.addedShots).toBe(2);

    const second = await ingestAndReseal(fs, batch, NOW, 1);
    expect(second.addedRounds).toBe(0);
    expect(second.addedShots).toBe(0);
    expect(second.duplicateRounds).toBe(2);

    const all = await readFullDataset(fs);
    expect(all.rounds).toHaveLength(2);
    expect(all.shots).toHaveLength(2);
  });

  it("keeps sealed rounds physically out of the generation-visible files", async () => {
    await ingestAndReseal(
      fs,
      {
        rounds: [
          round("r1", "2026-07-01"),
          round("r2", "2026-07-08"),
          round("r3", "2026-07-15"),
          round("r4", "2026-07-22"),
        ],
        shots: [shot("s1", "r1"), shot("s4", "r4")],
      },
      NOW,
      3,
    );

    const visibleRounds = await readCsv(fs, PATHS.data.rounds);
    const visibleShots = await readCsv(fs, PATHS.data.shots);

    // This is the assertion the whole design rests on: the bytes are not there.
    expect(visibleRounds.map((r) => r.round_id)).toEqual(["r1"]);
    expect(visibleShots.map((s) => s.shot_id)).toEqual(["s1"]);

    const raw = await fs.readFile(PATHS.data.rounds, "utf8");
    expect(raw).not.toContain("r4");

    // But resolution can still see everything.
    const full = await readFullDataset(fs);
    expect(full.rounds).toHaveLength(4);
    expect(full.shots).toHaveLength(2);
  });

  it("ages rounds out of the seal as newer ones arrive", async () => {
    await ingestAndReseal(
      fs,
      { rounds: [round("r1", "2026-07-01"), round("r2", "2026-07-08")], shots: [] },
      NOW,
      2,
    );
    expect((await readHoldout(fs)).sealed.map((s) => s.round_id).sort()).toEqual(["r1", "r2"]);

    const result = await ingestAndReseal(
      fs,
      { rounds: [round("r3", "2026-07-15"), round("r4", "2026-07-22")], shots: [] },
      NOW,
      2,
    );

    expect(result.sealed.sort()).toEqual(["r3", "r4"]);
    expect(result.agedOut.sort()).toEqual(["r1", "r2"]);

    const visible = await readCsv(fs, PATHS.data.rounds);
    expect(visible.map((r) => r.round_id).sort()).toEqual(["r1", "r2"]);
  });

  it("preserves the original seal time across runs", async () => {
    const first = new Date("2026-08-01T00:00:00Z");
    const later = new Date("2026-08-05T00:00:00Z");

    await ingestAndReseal(fs, { rounds: [round("r1", "2026-07-01")], shots: [] }, first, 1);
    await ingestAndReseal(fs, { rounds: [], shots: [] }, later, 1);

    const holdout = await readHoldout(fs);
    expect(holdout.sealed[0]?.sealed_at).toBe(first.toISOString());
  });

  it("moves a shot into the open set once its round is ingested", async () => {
    await ingestAndReseal(fs, { rounds: [], shots: [shot("s9", "r9")] }, NOW, 0);
    expect(await readCsv(fs, PATHS.data.shots)).toHaveLength(0);

    await ingestAndReseal(fs, { rounds: [round("r9", "2026-07-01")], shots: [] }, NOW, 0);
    const visible = await readCsv(fs, PATHS.data.shots);
    expect(visible.map((s) => s.shot_id)).toEqual(["s9"]);
  });
});
