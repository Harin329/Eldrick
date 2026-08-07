/**
 * csv.js — CSV reading for the coach's own analysis code.
 *
 * Mirrors src/data/csv.ts. Import from analysis code as:
 *   import { parseCsv, column, where } from "/scripts/csv.js";
 */

export function parseCsv(text) {
  const records = [];
  let field = "";
  let record = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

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

  if (records.length === 0) return [];
  const header = records[0];
  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const raw = records[i];
    if (raw.length === 1 && raw[0] === "") continue;
    const row = {};
    for (let c = 0; c < header.length; c++) row[header[c]] = raw[c] ?? "";
    rows.push(row);
  }
  return rows;
}

/** Numeric values from one column, dropping blanks and non-numbers. */
export function column(rows, name) {
  const out = [];
  for (const row of rows) {
    const raw = row[name];
    if (raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

/** Filter rows by a predicate, e.g. where(shots, r => r.lie === "fairway"). */
export function where(rows, predicate) {
  return rows.filter(predicate);
}

/** Group rows into a Map keyed by a derived value. */
export function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = key(row);
    const bucket = groups.get(k);
    if (bucket) bucket.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

export function toBool(value) {
  return value === "true" || value === "1" || value === "yes";
}
