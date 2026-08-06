import vm from "node:vm";
import { Bash } from "just-bash";
import type { MemFs } from "../test/helpers/memfs.js";

/**
 * A Node-hosted stand-in for the Durable Object workspace.
 *
 * The eval has to run outside workerd, but it must exercise the *real*
 * production tools — otherwise it measures the harness rather than the model.
 * So this presents exactly the `WorkspaceLike` and `ExecWorkspaceLike` shapes
 * that `createAITools` consumes, backed by an in-memory filesystem.
 *
 *  - the `shell` backend runs on just-bash, the same shell the worker-shell
 *    backend uses in production
 *  - the `isolate` backend evaluates ES modules through node:vm, resolving
 *    imports like `/scripts/stats.js` out of the workspace, which is what the
 *    worker-javascript backend does
 *
 * Requires `node --experimental-vm-modules`.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EvalWorkspace {
  fs: {
    stat(path: string): Promise<{
      size: number;
      mtime: number;
      mode: number;
      isFile: boolean;
      isDirectory: boolean;
    }>;
    readFile(path: string): Promise<ReadableStream<Uint8Array>>;
    writeFile(path: string, content: Uint8Array, options?: { mode?: number }): Promise<void>;
    mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
    rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
    readdir(path: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>>;
  };
  runtime: {
    exec(
      command: string,
      options: { cwd?: string; encoding: "utf8"; backend?: string },
    ): Promise<{ result(): Promise<{ exitCode: number; stdout: string; stderr: string }> }>;
  };
  /** Every exec issued this run, for scoring which backend the model reached for. */
  readonly execLog: Array<{ backend: string; command: string; exitCode: number }>;
}

export function createEvalWorkspace(mem: MemFs): EvalWorkspace {
  const execLog: EvalWorkspace["execLog"] = [];

  const fs: EvalWorkspace["fs"] = {
    async stat(path) {
      const stat = await mem.stat(path);
      return { ...stat, mode: stat.isDirectory ? 0o040755 : 0o100644 };
    },
    async readFile(path) {
      const content = await mem.readFile(path, "utf8");
      const bytes = encoder.encode(content);
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
    },
    async writeFile(path, content) {
      await mem.writeFile(path, decoder.decode(content));
    },
    mkdir: (path, options) => mem.mkdir(path, options),
    rm: (path, options) => mem.rm(path, options),
    readdir: (path) => mem.readdir(path),
  };

  const runtime: EvalWorkspace["runtime"] = {
    async exec(command, options) {
      const backend = options.backend ?? "shell";
      const outcome =
        backend === "isolate"
          ? await runModule(mem, command)
          : await runShell(mem, command, options.cwd);

      execLog.push({ backend, command, exitCode: outcome.exitCode });
      return { result: async () => outcome };
    },
  };

  return { fs, runtime, execLog };
}

/** Run an ES module against the workspace, resolving absolute imports from it. */
async function runModule(
  mem: MemFs,
  source: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];

  const context = vm.createContext({
    console: {
      log: (...args: unknown[]) => stdout.push(args.map(render).join(" ")),
      error: (...args: unknown[]) => stderr.push(args.map(render).join(" ")),
      warn: (...args: unknown[]) => stderr.push(args.map(render).join(" ")),
    },
    // The workspace filesystem, for analysis code that would rather read files
    // directly than import them.
    workspace: {
      readFile: (path: string) => mem.readFile(path, "utf8"),
      readdir: (path: string) => mem.readdir(path),
    },
    TextDecoder,
    TextEncoder,
    Math,
    JSON,
    Date,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Promise,
    Error,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
  });

  const SourceTextModule = (vm as unknown as { SourceTextModule?: typeof vm.Module }).SourceTextModule;
  if (!SourceTextModule) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: "node:vm modules unavailable — run node with --experimental-vm-modules",
    };
  }

  const cache = new Map<string, unknown>();

  async function link(specifier: string): Promise<unknown> {
    const path = specifier.startsWith("/") ? specifier : `/scripts/${specifier}`;
    const cached = cache.get(path);
    if (cached) return cached;

    const text = await mem.readFile(path, "utf8");
    const module = new (SourceTextModule as never as new (
      source: string,
      options: { context: vm.Context; identifier: string },
    ) => vm.Module)(text, { context, identifier: path });
    cache.set(path, module);
    return module;
  }

  try {
    const entry = new (SourceTextModule as never as new (
      source: string,
      options: { context: vm.Context; identifier: string },
    ) => vm.Module)(source, { context, identifier: "/analysis-entry.js" });

    await entry.link(link as never);
    await entry.evaluate();

    return { exitCode: 0, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
  } catch (error) {
    return {
      exitCode: 1,
      stdout: stdout.join("\n"),
      stderr: [...stderr, error instanceof Error ? error.message : String(error)].join("\n"),
    };
  }
}

/** Run a shell command on just-bash against a snapshot of the workspace. */
async function runShell(
  mem: MemFs,
  command: string,
  cwd?: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const files: Record<string, string> = {};
  for (const [path, content] of mem.files) files[path] = content;

  const bash = new Bash({ files, cwd: cwd ?? "/" });

  try {
    const result = await bash.exec(command);

    // Persist anything the command wrote back into the canonical store.
    for (const path of await listBashFiles(bash)) {
      try {
        const content = await bash.exec(`cat ${shellQuote(path)}`);
        if (content.exitCode === 0 && content.stdout !== files[path]) {
          await ensureParents(mem, path);
          await mem.writeFile(path, content.stdout);
        }
      } catch {
        // A file we cannot read back is not worth failing the run over.
      }
    }

    return {
      exitCode: result.exitCode ?? 0,
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
    };
  } catch (error) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

async function listBashFiles(bash: Bash): Promise<string[]> {
  const result = await bash.exec("find / -type f 2>/dev/null");
  if (result.exitCode !== 0) return [];
  return String(result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("/"));
}

async function ensureParents(mem: MemFs, path: string): Promise<void> {
  const parent = path.slice(0, path.lastIndexOf("/")) || "/";
  await mem.mkdir(parent, { recursive: true });
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function render(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
