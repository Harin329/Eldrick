import type { Fs } from "../../src/data/store.js";

/**
 * In-memory implementation of the filesystem slice the coach uses.
 *
 * The epistemic logic is the part of this system most worth testing and the part
 * least related to Cloudflare, so it is written against a structural `Fs`
 * interface and exercised here without standing up workerd. Errors mimic
 * node:fs semantics (ENOENT on missing paths) because that is what the real
 * workspace filesystem raises and the production code branches on it.
 */
export class MemFs implements Fs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>(["/"]);

  async readFile(path: string, _encoding: "utf8"): Promise<string> {
    const content = this.files.get(normalise(path));
    if (content === undefined) throw enoent(path);
    return content;
  }

  async writeFile(path: string, content: string): Promise<void> {
    const full = normalise(path);
    const parent = full.slice(0, full.lastIndexOf("/")) || "/";
    if (!this.dirs.has(parent)) throw enoent(parent);
    this.files.set(full, content);
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    const full = normalise(path);
    if (options?.recursive) {
      const parts = full.split("/").filter(Boolean);
      let current = "";
      for (const part of parts) {
        current += `/${part}`;
        this.dirs.add(current);
      }
      return;
    }
    const parent = full.slice(0, full.lastIndexOf("/")) || "/";
    if (!this.dirs.has(parent)) throw enoent(parent);
    this.dirs.add(full);
  }

  async readdir(path: string) {
    const full = normalise(path);
    if (!this.dirs.has(full)) throw enoent(path);
    const prefix = full === "/" ? "/" : `${full}/`;
    const names = new Set<string>();

    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      if (!rest.includes("/")) names.add(rest);
    }
    const entries = [...names].map((name) => ({ name, isFile: true, isDirectory: false }));

    for (const dir of this.dirs) {
      if (dir === full || !dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (!rest.includes("/")) entries.push({ name: rest, isFile: false, isDirectory: true });
    }
    return entries;
  }

  async rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
    const full = normalise(path);
    const isFile = this.files.has(full);
    const isDir = this.dirs.has(full);

    if (!isFile && !isDir) {
      if (options?.force) return;
      throw enoent(path);
    }

    if (isFile) {
      this.files.delete(full);
      return;
    }

    if (!options?.recursive) throw new Error(`EISDIR: ${path}`);
    const prefix = `${full}/`;
    for (const file of [...this.files.keys()]) {
      if (file.startsWith(prefix)) this.files.delete(file);
    }
    for (const dir of [...this.dirs]) {
      if (dir === full || dir.startsWith(prefix)) this.dirs.delete(dir);
    }
  }

  async stat(path: string) {
    const full = normalise(path);
    const content = this.files.get(full);
    if (content !== undefined) {
      return { size: content.length, mtime: 0, isFile: true, isDirectory: false };
    }
    if (this.dirs.has(full)) {
      return { size: 0, mtime: 0, isFile: false, isDirectory: true };
    }
    throw enoent(path);
  }
}

function normalise(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

function enoent(path: string): Error {
  const error = new Error(`ENOENT: no such file or directory, '${path}'`);
  (error as NodeJS.ErrnoException).code = "ENOENT";
  return error;
}
