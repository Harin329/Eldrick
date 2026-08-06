import type { Env } from "./env.js";

export { SeasonCoach } from "./coach.js";

/**
 * HTTP surface.
 *
 * The coach is alarm-driven and needs no requests to do its job. These endpoints
 * exist to seed it, to inspect it, and to trigger the two on-demand paths.
 * All of them require ADMIN_TOKEN.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    if (!isAuthorised(request, env)) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    const playerId = url.searchParams.get("player") ?? env.COACH_PLAYER_ID ?? "default";
    const coach = env.COACH.get(env.COACH.idFromName(`coach:${playerId}`));

    try {
      switch (url.pathname) {
        case "/seed": {
          const body = request.method === "POST" ? await safeJson(request) : {};
          return Response.json({ written: await coach.seed(body) });
        }

        case "/status":
          return Response.json(await coach.status());

        case "/run-now":
          return Response.json(await coach.runNow());

        case "/schedule":
          return Response.json({ nextRun: new Date(await coach.scheduleNext()).toISOString() });

        case "/tournament": {
          const body = (await safeJson(request)) as Partial<{
            event: string;
            venue: string;
            date: string;
          }>;
          if (!body.event || !body.venue || !body.date) {
            return Response.json(
              { error: "event, venue and date are required" },
              { status: 400 },
            );
          }
          const result = await coach.tournament({
            event: body.event,
            venue: body.venue,
            date: body.date,
          });
          return Response.json(result);
        }

        case "/file": {
          const path = url.searchParams.get("path");
          if (!path) return Response.json({ error: "path is required" }, { status: 400 });
          return new Response(await coach.readWorkspaceFile(path), {
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }

        default:
          return Response.json({ error: "not found" }, { status: 404 });
      }
    } catch (error) {
      console.error("request failed", error);
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 500 },
      );
    }
  },
} satisfies ExportedHandler<Env>;

function isAuthorised(request: Request, env: Env): boolean {
  const expected = env.ADMIN_TOKEN;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return timingSafeEqual(presented, expected);
}

/** Constant-time comparison — these tokens guard a run-now that costs real money. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

async function safeJson(request: Request): Promise<Record<string, unknown>> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}
