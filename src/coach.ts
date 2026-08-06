import { DurableObject } from "cloudflare:workers";
import { Workspace } from "@cloudflare/computer";
import { WorkerShellBackend } from "@cloudflare/computer/backends/worker-shell";
import { WorkerJavaScriptBackend } from "@cloudflare/computer/backends/worker-javascript";
import { CloudflareContainerBackend } from "@cloudflare/computer/backends/container";
import { intVar, type Env } from "./env.js";
import type { Fs } from "./data/store.js";
import { runNightly, type NightlyResult } from "./nightly.js";
import { runTournament, type TournamentRequest } from "./tournament.js";
import { seedWorkspace, type SeedOptions } from "./workspace/seed.js";
import { readRegistry } from "./epistemics/hypothesis.js";
import { readHoldout } from "./data/holdout.js";
import { readCsv, readOr } from "./data/store.js";
import { PATHS } from "./workspace/layout.js";

/**
 * One Durable Object per player, alive for the season.
 *
 * All four DO properties are load-bearing here, which is the case for using one:
 *
 *  - The accumulated corpus exists nowhere else. It is not a cache of a database
 *    somewhere; it is the product.
 *  - Single-writer stops a nightly run colliding with an on-demand tournament run.
 *  - Hibernation means roughly twenty minutes of work a night and nothing for the
 *    other twenty-three hours and forty minutes.
 *  - Alarms are the trigger.
 */
export class SeasonCoach extends DurableObject<Env> {
  readonly #workspace: Workspace;
  #seeded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    const backends = [
      // Default. File inspection, grep, light text work — no container, no cold start.
      new WorkerShellBackend({
        id: "shell",
        loader: env.LOADER as never,
        workspace: { binding: "COACH", id: ctx.id.toString() },
        ctx,
      }),
      // Where analysis belongs. Runs the agent's ECMAScript modules against the
      // same files, with /scripts/stats.js importable.
      //
      // This backend requires `waitUntil` on the Workspace (modules run after
      // runtime.exec() returns) — it is passed below and the backend refuses to
      // connect without it.
      new WorkerJavaScriptBackend({
        id: "isolate",
        loader: env.LOADER as never,
      }),
    ];

    // Only registered when the binding exists. The nightly loop is designed to
    // run without it; see docs/ARCHITECTURE.md §Backends.
    if (env.COACH_CONTAINER) {
      backends.push(
        new CloudflareContainerBackend({
          id: "container",
          container: () => this as never,
          workspace: { binding: "COACH", id: ctx.id.toString() },
        }) as never,
      );
    }

    this.#workspace = new Workspace({
      // @cloudflare/computer 0.1.1 was built against @cloudflare/workers-types v4,
      // whose SqlStorageCursor.toArray() is generic in the row type. v5 pins it to
      // Record<string, SqlStorageValue>, which TypeScript rejects as a variance
      // mismatch against the package's DurableObjectStorageLike. The shapes are
      // identical at runtime. Revisit when the package is rebuilt against v5.
      storage: ctx.storage as unknown as ConstructorParameters<typeof Workspace>[0]["storage"],
      waitUntil: ctx.waitUntil.bind(ctx),
      backends: backends as never,
    });
  }

  /** The workspace filesystem, typed to the slice this project uses. */
  get #fs(): Fs {
    return this.#workspace.fs as unknown as Fs;
  }

  async #ready(): Promise<void> {
    await this.#workspace.ready();
    if (!this.#seeded) {
      await seedWorkspace(this.#fs);
      this.#seeded = true;
    }
  }

  // -- Scheduling -----------------------------------------------------------

  /**
   * Place the next alarm at the configured local hour.
   *
   * Alarms are UTC; the offset converts from the player's wall clock. It is a
   * fixed offset rather than a real timezone, so a DST change shifts the run by
   * an hour until the var is updated. At 02:00 nobody notices, and carrying a
   * timezone database into the Worker to fix it is not worth the bytes.
   */
  async scheduleNext(from: Date = new Date()): Promise<number> {
    const offsetMinutes = intVar(this.env.COACH_TZ_OFFSET_MINUTES, 0);
    const hourLocal = intVar(this.env.COACH_NIGHTLY_HOUR_LOCAL, 2);

    const local = new Date(from.getTime() + offsetMinutes * 60_000);
    const nextLocal = new Date(local);
    nextLocal.setUTCHours(hourLocal, 0, 0, 0);
    if (nextLocal <= local) {
      nextLocal.setUTCDate(nextLocal.getUTCDate() + 1);
    }

    const at = nextLocal.getTime() - offsetMinutes * 60_000;
    await this.ctx.storage.setAlarm(at);
    return at;
  }

  override async alarm(): Promise<void> {
    // Re-arm first. A run that throws must not silently end the season.
    await this.scheduleNext();
    await this.#ready();
    try {
      await runNightly({
        workspace: this.#workspace,
        fs: this.#fs,
        env: this.env,
        now: new Date(),
      });
    } catch (error) {
      console.error("nightly run failed", error);
      await this.#recordFailure(error);
    }
  }

  async #recordFailure(error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    const existing = await readOr(this.#fs, PATHS.reports.log, "");
    await this.#fs.writeFile(
      PATHS.reports.log,
      `${existing.replace(/\s*$/, "\n")}- ${new Date().toISOString()} — RUN FAILED: ${message}\n`,
    );
  }

  // -- RPC surface ----------------------------------------------------------

  async seed(options: SeedOptions = {}): Promise<string[]> {
    await this.#workspace.ready();
    const written = await seedWorkspace(this.#fs, options);
    this.#seeded = true;
    await this.scheduleNext();
    return written;
  }

  /** Run the nightly loop immediately. Used for the phase gates and for debugging. */
  async runNow(): Promise<NightlyResult> {
    await this.#ready();
    return runNightly({
      workspace: this.#workspace,
      fs: this.#fs,
      env: this.env,
      now: new Date(),
    });
  }

  async tournament(request: TournamentRequest): Promise<{ report: string; path: string }> {
    await this.#ready();
    return runTournament({
      workspace: this.#workspace,
      fs: this.#fs,
      env: this.env,
      now: new Date(),
      request,
    });
  }

  async status(): Promise<Record<string, unknown>> {
    await this.#ready();
    const [registry, holdout, rounds, shots, alarm] = await Promise.all([
      readRegistry(this.#fs),
      readHoldout(this.#fs),
      readCsv(this.#fs, PATHS.data.rounds),
      readCsv(this.#fs, PATHS.data.shots),
      this.ctx.storage.getAlarm(),
    ]);

    return {
      nextRun: alarm ? new Date(alarm).toISOString() : null,
      visibleRounds: rounds.length,
      visibleShots: shots.length,
      sealedRounds: holdout.sealed.map((entry) => entry.round_id),
      openHypotheses: registry.hypotheses.filter((h) => h.status === "open").length,
      resolvedHypotheses: registry.hypotheses.filter((h) => h.status !== "open").length,
    };
  }

  /** Read any workspace file. Handy for inspecting notes and reports from outside. */
  async readWorkspaceFile(path: string): Promise<string> {
    await this.#ready();
    return readOr(this.#fs, path, "");
  }
}
