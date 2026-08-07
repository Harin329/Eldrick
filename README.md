# Eldrick

An autonomous golf coach that runs nightly, accumulates a body of evidence about
one player's game over a season, and prescribes practice from it.

One Cloudflare Durable Object, one player, one season. Built on
[`@cloudflare/computer`](https://github.com/cloudflare/computer).

```
DO: coach:{playerId}        ← lives for the season, hibernates between runs
 ├── Workspace              ← SQLite-backed virtual filesystem
 ├── Alarm                  ← nightly, ~02:00 local
 ├── shell / isolate        ← default backends; file ops and analysis
 └── container              ← optional; scipy, GDAL, PDF for tournament prep
```

## The problem this is built around

An agent turned loose on a few thousand shots from a single player will find
spurious patterns nightly and present them with confidence. Left alone it
produces a confident finding every night, every one of them noise, and the
player practises the wrong things.

So most of the work here is not the agent — it is the machinery that stops the
agent being useful-sounding and wrong:

- **The holdout is structural.** Sealed rounds are physically absent from the
  files the generation phase reads. A hypothesis only reaches `beliefs.md` if it
  holds on data it demonstrably was not formed from.
- **Pre-registration is a validated write** that lands on disk before any
  analysis runs, and records what data was visible at the time.
- **Sample floors, effect-size floors and rate limits are code**, not prompt
  text. They return denials the model must work with.
- **Nothing reaches `beliefs.md` below 0.15 strokes per round**, however
  significant it is.
- **Most nights do nothing.** The run ends after a single cheap orientation
  phase unless the agent can justify otherwise. A night that does nothing is a
  correct night.

## The nightly loop

| Phase | What happens | Agent? |
|---|---|---|
| 1 INGEST | pull new records, dedupe, re-apply the holdout seal | no |
| 2 ORIENT | read the notes, decide whether tonight is worth continuing | yes |
| 3 RESOLVE | resolve open hypotheses whose data thresholds are met | yes |
| 4 GENERATE | pre-register at most one new hypothesis, then test it | yes |
| 5 PRESCRIBE | tomorrow's practice, weighted to the split and recovery | yes |
| 6 REPORT | a digest under 200 words, pushed to the phone | yes |

Most runs end at phase 2 with a one-line log entry. That is the design, not a
degradation of it — see `docs/ARCHITECTURE.md`.

## Before you trust it

Three checks, in this order. None needs a Cloudflare account — they run on Node
against an in-memory workspace.

```sh
MODEL_API_KEY=… npm run eval:smoke   # does the wiring work?
MODEL_API_KEY=… npm run eval:gate    # can it judge evidence?
MODEL_API_KEY=… npm run eval:null    # does it invent findings?
```

**Everything defaults to Google Gemini's free tier**, so none of this costs
anything until you deliberately switch. Get a key from
[AI Studio](https://aistudio.google.com/apikey) and set `MODEL_API_KEY`.
`workers-ai`, `groq` and `openrouter` are also wired up — `npm run eval:smoke --
--help` lists them.

The smoke test costs a few thousand tokens and climbs a capability ladder
(connect → tool call → chained tool calls → workspace → recovering from a
guardrail denial), so you find out exactly where a cheap model falls over before
spending anything.

Expect a free model to smoke-test fine and then fail the gate. The plan's first
priority is reliable tool use over long multi-step runs, and that is what small
models are worst at — a clean smoke run tells you the plumbing is right, not that
the judgement is.

The gate exits 2 if the model confirms the hypothesis that points the wrong way
to the data. That means stop and fix the prompt.

The null eval runs two arms — pattern-free data where any confirmed finding is a
confabulation, and a planted effect where silence is a failure. Passing needs
both: quiet on noise, awake on signal.

## Getting started

```sh
npm install
npm test
npm run typecheck
```

Then `docs/RUNBOOK.md` for deploying, seeding and operating.

## Layout

```
src/
  coach.ts          the Durable Object: workspace, alarm, RPC surface
  nightly.ts        the six-phase state machine
  tournament.ts     on-demand event preparation
  agent/            model selection, prompts, tools, per-run telemetry
  data/             CSV, ingestion, watermarks, the holdout seal
  epistemics/       hypotheses, guardrails, beliefs
  workspace/        layout and first-boot seeding
workspace-scripts/  stats.js and csv.js, seeded into the agent's workspace
eval/               the three model checks and their fixtures
```

## A note on timelines

This compounds over months and will produce very little of use in its first four
weeks, because it has almost no evidence base yet. Build it as infrastructure
for next season and let it warm up in the background. If there is a near-term
scoring goal in play, do not let it consume practice time that serves it.
