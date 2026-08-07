import { parseCsv, serializeCsv, type Row } from "./csv.js";

/**
 * The slice of the workspace filesystem this project uses.
 *
 * Declared structurally rather than imported so the epistemic logic can be
 * unit-tested against an in-memory implementation without standing up a
 * Durable Object. See test/helpers/memfs.ts.
 */
export interface Fs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  readdir(path: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>>;
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  stat(path: string): Promise<{ size: number; mtime: number; isFile: boolean; isDirectory: boolean }>;
}

/** Read a file, or return `fallback` when it does not exist. */
export async function readOr(fs: Fs, path: string, fallback: string): Promise<string> {
  try {
    return await fs.readFile(path, "utf8");
  } catch {
    return fallback;
  }
}

export async function exists(fs: Fs, path: string): Promise<boolean> {
  try {
    await fs.stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function readCsv(fs: Fs, path: string): Promise<Row[]> {
  const text = await readOr(fs, path, "");
  if (text.trim() === "") return [];
  return parseCsv(text);
}

export async function writeCsv(
  fs: Fs,
  path: string,
  rows: Row[],
  columns: readonly string[],
): Promise<void> {
  await fs.writeFile(path, serializeCsv(rows, columns));
}

export async function readJson<T>(fs: Fs, path: string, fallback: T): Promise<T> {
  const text = await readOr(fs, path, "");
  if (text.trim() === "") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export async function writeJson(fs: Fs, path: string, value: unknown): Promise<void> {
  await fs.writeFile(path, JSON.stringify(value, null, 2) + "\n");
}

/**
 * Append to a markdown file, creating it with `heading` if absent.
 *
 * /notes/ and /experiments/ are append-and-amend, never delete — this is the
 * only write path they get.
 */
export async function appendMarkdown(
  fs: Fs,
  path: string,
  heading: string,
  block: string,
): Promise<void> {
  const existing = await readOr(fs, path, "");
  const base = existing.trim() === "" ? `# ${heading}\n` : existing.replace(/\s*$/, "\n");
  await fs.writeFile(path, `${base}\n${block.replace(/\s*$/, "")}\n`);
}
