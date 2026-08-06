/**
 * A small, dependency-free CSV codec.
 *
 * Deliberately not a library: this code runs inside a Worker isolate, the
 * schemas are ours, and the same logic is mirrored into /scripts/csv.js for the
 * agent's own analysis code. RFC 4180 quoting, no streaming — the volumes here
 * are one player's season, not a data warehouse.
 */

export type Row = Record<string, string>;

export function parseCsv(text: string): Row[] {
  const records = parseRecords(text);
  if (records.length === 0) return [];
  const header = records[0]!;
  const rows: Row[] = [];
  for (let i = 1; i < records.length; i++) {
    const record = records[i]!;
    // A trailing newline yields a final empty record; skip it.
    if (record.length === 1 && record[0] === "") continue;
    const row: Row = {};
    for (let c = 0; c < header.length; c++) {
      row[header[c]!] = record[c] ?? "";
    }
    rows.push(row);
  }
  return rows;
}

/** Split CSV text into raw records, honouring quotes and embedded newlines. */
function parseRecords(text: string): string[][] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      record.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      // Treat \r\n as one terminator.
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      field = "";
      record = [];
    } else {
      field += ch;
    }
  }

  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

export function serializeCsv(rows: Row[], columns: readonly string[]): string {
  const lines = [columns.map(escapeField).join(",")];
  for (const row of rows) {
    lines.push(columns.map((c) => escapeField(row[c] ?? "")).join(","));
  }
  return lines.join("\n") + "\n";
}

function escapeField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Append rows to a CSV, dropping any whose key already exists.
 *
 * This is what makes ingestion idempotent: re-running a night must not
 * duplicate. Returns the merged rows and how many were actually new.
 */
export function mergeById(
  existing: Row[],
  incoming: Row[],
  idColumn: string,
): { rows: Row[]; added: number; duplicates: number } {
  const seen = new Set(existing.map((r) => r[idColumn] ?? ""));
  const rows = [...existing];
  let added = 0;
  let duplicates = 0;

  for (const row of incoming) {
    const id = row[idColumn] ?? "";
    if (id === "" || seen.has(id)) {
      duplicates++;
      continue;
    }
    seen.add(id);
    rows.push(row);
    added++;
  }

  return { rows, added, duplicates };
}

export function num(row: Row, column: string): number | null {
  const raw = row[column];
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
