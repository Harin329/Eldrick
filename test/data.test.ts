import { describe, expect, it } from "vitest";
import { mergeById, parseCsv, serializeCsv } from "../src/data/csv.js";
import { advance, maxTimestamp, type Watermarks } from "../src/data/watermarks.js";
import { practiceId, recoveryId, roundId, shotId, roundSchema } from "../src/data/records.js";
import { isoWeekKey, slugify, weeklyReportPath } from "../src/workspace/layout.js";

describe("csv codec", () => {
  it("round-trips values containing commas, quotes and newlines", () => {
    const rows = [
      { a: "plain", b: "with,comma", c: 'say "hi"' },
      { a: "multi\nline", b: "", c: "trailing " },
    ];
    const columns = ["a", "b", "c"];
    expect(parseCsv(serializeCsv(rows, columns))).toEqual(rows);
  });

  it("handles CRLF line endings", () => {
    const rows = parseCsv("a,b\r\n1,2\r\n3,4\r\n");
    expect(rows).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
  });

  it("returns nothing for empty or header-only input", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("a,b,c\n")).toEqual([]);
  });

  it("fills missing trailing cells with empty strings", () => {
    expect(parseCsv("a,b,c\n1,2\n")).toEqual([{ a: "1", b: "2", c: "" }]);
  });

  it("writes only the declared columns, in order", () => {
    const output = serializeCsv([{ b: "2", a: "1", extra: "dropped" }], ["a", "b"]);
    expect(output).toBe("a,b\n1,2\n");
  });
});

describe("mergeById", () => {
  it("adds new rows and skips ones already present", () => {
    const existing = [{ id: "a" }, { id: "b" }];
    const result = mergeById(existing, [{ id: "b" }, { id: "c" }], "id");
    expect(result.rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(result.added).toBe(1);
    expect(result.duplicates).toBe(1);
  });

  it("treats a blank id as a duplicate rather than inserting it", () => {
    const result = mergeById([], [{ id: "" }, { id: "" }], "id");
    expect(result.rows).toHaveLength(0);
    expect(result.duplicates).toBe(2);
  });

  it("deduplicates within a single incoming batch", () => {
    const result = mergeById([], [{ id: "x" }, { id: "x" }], "id");
    expect(result.added).toBe(1);
    expect(result.rows).toHaveLength(1);
  });
});

describe("record ids", () => {
  it("derives the same id for the same real-world event", () => {
    const a = { date: "2026-07-01", course: "Pebble Beach", score: 78 } as never;
    const b = { date: "2026-07-01", course: "Pebble  Beach", score: 78 } as never;
    expect(roundId(a)).toBe(roundId(b));
  });

  it("prefers a supplied id", () => {
    expect(roundId({ round_id: "external-42", date: "2026-07-01", score: 78 } as never)).toBe(
      "external-42",
    );
  });

  it("keys shots by round, hole and shot number", () => {
    expect(shotId({ round_id: "r1", hole: 4, shot_num: 2 } as never)).toBe("s-r1-4-2");
  });

  it("keys practice by date, category and drill", () => {
    expect(
      practiceId({ date: "2026-07-01", category: "putting", drill: "Gate drill" } as never),
    ).toBe("p-2026-07-01-putting-gate-drill");
  });

  it("keys recovery by date so one day cannot appear twice", () => {
    expect(recoveryId({ date: "2026-07-01" } as never)).toBe("2026-07-01");
  });
});

describe("round validation", () => {
  it("coerces numeric strings from a JSON source", () => {
    const parsed = roundSchema.parse({ date: "2026-07-01", score: "78", putts: "31" });
    expect(parsed.score).toBe(78);
    expect(parsed.putts).toBe(31);
  });

  it("rejects a record with no score", () => {
    expect(() => roundSchema.parse({ date: "2026-07-01" })).toThrow();
  });

  it("defaults holes to 18", () => {
    expect(roundSchema.parse({ date: "2026-07-01", score: 78 }).holes).toBe(18);
  });
});

describe("watermarks", () => {
  const base: Watermarks = { sources: {} };

  it("advances to a later timestamp", () => {
    const next = advance(base, "rounds", "2026-07-01");
    expect(next.sources.rounds).toBe("2026-07-01");
  });

  it("never moves backwards", () => {
    const ahead: Watermarks = { sources: { rounds: "2026-07-10" } };
    expect(advance(ahead, "rounds", "2026-07-01").sources.rounds).toBe("2026-07-10");
  });

  it("ignores an undefined candidate", () => {
    const ahead: Watermarks = { sources: { rounds: "2026-07-10" } };
    expect(advance(ahead, "rounds", undefined)).toBe(ahead);
  });

  it("finds the newest date in a batch", () => {
    expect(
      maxTimestamp([{ date: "2026-07-01" }, { date: "2026-07-20" }, { date: "2026-07-11" }]),
    ).toBe("2026-07-20");
  });

  it("returns undefined for an empty batch", () => {
    expect(maxTimestamp([])).toBeUndefined();
  });
});

describe("layout", () => {
  it("computes ISO week keys, including the year boundary", () => {
    // 2026-01-01 is a Thursday, so it falls in week 1 of 2026.
    expect(isoWeekKey(new Date("2026-01-01T00:00:00Z"))).toBe("2026-01");
    expect(isoWeekKey(new Date("2026-08-06T00:00:00Z"))).toBe("2026-32");
  });

  it("builds a weekly report path", () => {
    expect(weeklyReportPath(new Date("2026-08-06T00:00:00Z"))).toBe("/reports/weekly/2026-32.md");
  });

  it("slugifies event names safely", () => {
    expect(slugify("Club Championship — Round 1!")).toBe("club-championship-round-1");
  });
});
