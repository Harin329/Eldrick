import { createAITools } from "@cloudflare/computer/tools";
import type { Workspace } from "@cloudflare/computer";
import { MAX_STEPS } from "./config.js";
import { createRunContext } from "./agent/context.js";
import { createModel } from "./agent/model.js";
import { tournamentPrompt } from "./agent/prompts.js";
import { runPhase } from "./agent/run.js";
import { Telemetry } from "./agent/telemetry.js";
import { coachToolsFor } from "./agent/tools.js";
import { readOr, type Fs } from "./data/store.js";
import type { Env } from "./env.js";
import { isoDate, tournamentReportPath } from "./workspace/layout.js";

/**
 * Tournament mode.
 *
 * Separate entry point, separate prompt, on demand rather than scheduled. It is
 * the one part of the system that is legitimately container-heavy: PDF parsing
 * for yardage books, and geospatial tooling for elevation data.
 *
 * Single-writer on the DO means this cannot collide with a nightly run — one of
 * the reasons the whole thing is a Durable Object.
 */

export interface TournamentRequest {
  event: string;
  venue: string;
  date: string;
}

export async function runTournament(options: {
  workspace: Workspace;
  fs: Fs;
  env: Env;
  now: Date;
  request: TournamentRequest;
  model?: ReturnType<typeof createModel>;
}): Promise<{ report: string; path: string }> {
  const { workspace, fs, env, now, request } = options;
  const ctx = createRunContext({
    runId: `tournament-${isoDate(now)}`,
    fs,
    env,
    now,
  });
  const telemetry = new Telemetry();
  const model = options.model ?? createModel(env);

  const tools = createAITools({
    workspace,
    shell: {
      defaultBackend: env.COACH_CONTAINER ? "container" : "shell",
      backends: {
        shell: { description: "Fast in-Worker shell. No network, no binaries." },
        isolate: {
          description:
            "JavaScript module runner. Use for the per-hole strategy simulation against the player's dispersion data.",
        },
        ...(env.COACH_CONTAINER
          ? {
              container: {
                description:
                  "Full Linux userland. Use for PDF parsing of yardage books and scorecards, and for geospatial elevation work.",
              },
            }
          : {}),
      },
    },
  });

  const path = tournamentReportPath(request.event);

  await runPhase({
    phase: "tournament",
    model: model.model,
    system: tournamentPrompt(request.event, request.venue, request.date),
    prompt:
      `Prepare the dossier for ${request.event} at ${request.venue} on ${request.date}. ` +
      `Write it to ${path}.` +
      (env.COACH_CONTAINER
        ? ""
        : `\n\nNote: the container backend is not configured in this deployment, so PDF ` +
          `parsing and geospatial tooling are unavailable. Work with what the shell and ` +
          `isolate backends can do, and say plainly in the dossier what you could not ` +
          `produce rather than guessing at it.`),
    tools: { ...tools, ...coachToolsFor("tournament", ctx) },
    maxSteps: MAX_STEPS.tournament,
    telemetry,
  });

  const report = await readOr(fs, path, "");
  console.log(`tournament dossier for ${request.event}: ${telemetry.summary()}`);

  return { report, path };
}
