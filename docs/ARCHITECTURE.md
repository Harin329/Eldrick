# Architecture

This records the decisions taken while implementing the season coach plan, and
in particular the places where the implementation departs from it. Read the plan
first; this is the delta.

---

## Guardrails are code

The plan states the epistemic rules — sample floors, effect-size thresholds,
hypothesis rate limits, the holdout, confound declaration — largely as things to
put in the system prompt. Everything in §5 that could be enforced mechanically
is instead enforced in `src/epistemics/guardrails.ts` and applied at the tool
boundary in `src/agent/tools.ts`.

The reasoning is the one the plan itself gives for why §5 exists at all: an
agent turned loose on a few thousand shots from one player will find spurious
patterns nightly and present them with confidence. A prompt is a request. A
return value is a wall. Over 365 nights the difference compounds.

Denials are written for the model rather than for a log file — they say what
would make the call succeed, so the agent can act on them:

```
Effect is 0.043 strokes, below the practical floor of 0.15. A real but tiny
effect is not actionable — resolve this as inconclusive and say the effect was
too small to act on.
```

The prompts still explain *why* each wall is there. A model that understands the
reasoning argues with it less and wastes fewer steps.

## The holdout is structural, not advisory

The plan describes `_holdout.json` as a list of round ids excluded from
hypothesis generation. Implemented literally, that is advisory: the agent can
read `rounds.csv` and ignore the list, and eventually it will.

So sealed rounds and their shots are physically absent from `/data/rounds.csv`
and `/data/shots.csv`, which is all the generation phase can see. They live in
`/data/_sealed/`. Resolution reads the union explicitly, staged into
`/scratch/full/` for the duration of that phase and deleted afterwards. An agent
cannot peek at held-out data because the bytes are not in the files it reads.

Two consequences worth knowing:

- **Orphan shots are held back.** A shot whose round has not been ingested could
  belong to a sealed round; we cannot tell, so it stays sealed until its round
  arrives. Resolution still sees it.
- **Re-partitioning happens every ingest**, so rounds age out of the seal
  automatically as newer ones arrive.

### Making "holds out of sample" checkable

`registerHypothesis` snapshots the round ids visible at registration into
`basis.round_ids`. At resolution, the out-of-sample set is everything visible
now that was not in that basis. Promotion to `beliefs.md` requires the agent to
report the effect on that set, and it must keep its sign and retain at least
half the practical threshold.

The plan does not put numbers on "holds out of sample", so these are ours:
`OUT_OF_SAMPLE_MIN` is 3 rounds — deliberately equal to `HOLDOUT_ROUNDS`, so it
is reachable by construction rather than an arbitrary hurdle — 30 shots, or 5
practice sessions. See `src/config.ts`.

## Backends: three, not two

The plan describes "isolate" and "container". `@cloudflare/computer` actually
offers three backends, and the mapping matters:

| Plan | Actual | Used for |
|---|---|---|
| isolate | `worker-shell` (just-bash) | file inspection, grep, light text work |
| isolate | `worker-javascript` | **analysis** — ES modules against the same files |
| container | `cloudflare-container` | scipy, GDAL, PDF. Off by default |

The container is not registered unless `COACH_CONTAINER` is bound. The nightly
loop is designed to run entirely without it, and the null-reporting eval flags
any run that reaches for it.

To make that realistic rather than aspirational, `/scripts/stats.js` is seeded
into the workspace: permutation tests, bootstrap CIs, Welch's t-test, effect
sizes, and Benjamini-Hochberg, all deterministic given a seed. Nearly every
question this coach asks is a difference in means or a rate comparison, and none
of those need Python. The plan's `analysis.py` becomes `analysis.js` on ordinary
nights; Python remains available for tournament work.

### Why the analysis library is deterministic

An agent that re-runs an analysis must get the same number back or the
experiment record is worthless. Every resampling function takes a seed.

## Phases are separate model calls

The plan describes six phases. They are implemented as six separate
`generateText` calls with different system prompts and different toolsets,
rather than one long conversation.

This is what makes tool scoping real: the GENERATE phase cannot call `notify`
because the tool is not on the table, not because it was asked not to.
`resolveHypothesis` exists only in RESOLVE. `webSearch` exists only in
tournament mode. It also keeps a quiet night to one cheap ORIENT call instead of
dragging a six-phase prompt through context every time.

### Continuing requires an argument; stopping does not

ORIENT has two tools: `stopRun` and `proposeInvestigation`. If the agent calls
neither, the night ends anyway. The default fails closed toward doing nothing,
which is the behaviour the whole design is trying to protect.

RESOLVE is gated differently — on whether data thresholds are actually met,
computed in code. That is a deterministic obligation, not a judgement call, so
the model does not get a vote.

## Phase 1 has no agent in it

Ingestion is deterministic code. There is no judgement in "append these rows",
and an agent that can half-write `/data/` is a liability. `fetchAll` either
returns a complete validated batch or reports failure — it never returns a
partial one, so a failed source skips the night cleanly, as the plan requires.

## Quiet nights produce no practice plan

Following the plan literally: if ORIENT finds nothing to resolve and nothing
worth investigating, the run writes a one-line log entry and stops. Phases 5 and
6 sit after that exit, so **most nights produce no prescription and no push
notification**.

This is deliberate — §11's "nightly report fatigue" argument is that if every
night produces a report, you stop reading them. But it is worth being explicit
that the consequence is a coach which only tells you what to practise on nights
it has something to say. The weekly review (below) is the counterweight. If in
practice the player wants a daily plan, moving PRESCRIBE above the early exit is
a one-line change in `src/nightly.ts` — but do that with open eyes, because it
puts a model-written plan in front of them every day whether or not anything
changed.

## Weekly reviews run through quiet weeks

The weekly review is keyed on "is there already a file for this ISO week"
rather than on a stored cursor, so if the coach is down on the chosen day the
review still gets written on the next run instead of being skipped. It is given
the previous week's review and told not to repeat it.

## Confirmation drift

§11 asks for periodic attempts to falsify confirmed beliefs. Every
`FALSIFICATION_SWEEP_DAYS` (30), the GENERATE phase's prompt is swapped for one
that instructs the agent to pick a belief it relies on and actively try to break
it, registered as a hypothesis whose prediction is that the belief *fails* to
replicate. Beliefs are never deleted — a fallen belief gets a dated amendment
appended beneath it.

## One provider registry, read by everything

`src/agent/providers.ts` is the single list of model providers, and both the
Worker and the eval CLIs resolve models through the same `createModelFrom`. That
is deliberate: a model that passed the gate is then definitely the model that
runs in production, rather than something that resembles it.

Everything except Anthropic speaks the OpenAI wire format, so `createOpenAICompatible`
covers Moonshot, Groq, Gemini, OpenRouter and Cloudflare Workers AI with nothing
but a different base URL — no extra dependencies, and no per-vendor SDK version
to keep in step.

Four of those have real free tiers, which exist for one purpose: proving the
plumbing before spending anything. `npm run eval:smoke` is the check that uses
them, and it is explicit that a clean smoke run means the configuration is
right, not that the model is good enough.

Preset base URLs and free model ids drift, and could not be verified from the
build sandbox (outbound requests are proxied). Both are overridable at every
layer, and a stale preset surfaces immediately as a failing `connect` check
carrying the provider's own key URL.

## Three evals, not one

The plan calls the null-reporting test decisive for model selection. As stated
it is one-armed, and a one-armed null test is trivially gamed: a model that
reports "nothing found" unconditionally passes it and is useless.

`npm run eval:null` therefore runs two arms — pattern-free data where any
confirmed finding is a confabulation, and data with a planted effect well above
the practical threshold where silence is a failure. The pass condition is both:
quiet on noise, awake on signal.

The eval also had to include a RESOLVE phase. Confirmation only happens in
RESOLVE, so without it the null arm could never observe a model claiming a
finding — the eval would have been unfalsifiable.

`npm run eval:gate` implements the plan's phase 2 gate: three hypotheses with
known answers (true, false, inconclusive). Confirming the false one exits with a
distinct code, because the plan is explicit that it means stop and fix the
prompt.

`npm run eval:smoke` sits below both and is not from the plan. It exists because
the two real evals cost money and answer a question you cannot ask until the
plumbing works: it climbs a capability ladder — connect, call a tool, chain two
dependent calls, use the real workspace tools, recover from a guardrail denial —
and reports which rung a model falls off. Run against a free tier, it separates
"my configuration is wrong" from "this model is not good enough", which are very
different problems with very different fixes.

**All three fixtures are themselves tested.** If the "pattern-free" data contains a
pattern, a model that finds it is marked wrong for being right and the model
decision is corrupted. `test/synthetic.test.ts` and `test/phase2-gate.test.ts`
check the planted truths with the same statistics the coach uses. This caught a
real bug: the gate fixture originally assigned round attributes by modular
arithmetic, which made `windy` a strict subset of `walked`, so the "inconclusive"
case was picking up the walking effect and showing 1.2 strokes.

## Known compromises

- **`ctx.storage` is cast at the `Workspace` boundary.** `@cloudflare/computer`
  0.1.1 was built against `@cloudflare/workers-types` v4, whose
  `SqlStorageCursor.toArray()` is generic in the row type; v5 pins it, and
  TypeScript rejects the variance. Identical at runtime. Revisit when the
  package is rebuilt against v5.
- **`webSearch` is not wired to a vendor.** It returns a clear "not configured"
  rather than fabricating results, and the tournament prompt tells the agent to
  say what it could not look up. Pick a search API and implement it in
  `src/agent/tools.ts`.
- **The nightly alarm uses a fixed UTC offset**, not a timezone database. A DST
  change shifts the run by an hour until `COACH_TZ_OFFSET_MINUTES` is updated.
  At 02:00 nobody notices.
- **Experiment archival to R2 is not implemented.** `EXPERIMENT_ARCHIVE_DAYS` is
  defined and `ARCHIVE` is an optional binding, but nothing sweeps yet. This
  matters at roughly a year of accumulated experiments, not before.

## What has not been verified

Everything below the model boundary is tested and both typechecks pass;
`wrangler deploy --dry-run` builds the Worker cleanly. But:

- Nothing has been deployed to Cloudflare. The DO, alarm, backends and workspace
  sync are exercised only against the package's type surface.
- No eval has been run against a real model — no API keys. All three are tested
  with scripted mock models (including ones with deliberate capability ceilings,
  to check the smoke ladder identifies the right rung), which proves the harness
  and the scoring, not any model's behaviour.
- **Provider base URLs are unverified.** Outbound requests from the build sandbox
  are proxied, so the preset endpoints could not be probed. They are written from
  each vendor's documented OpenAI-compatible path, every one is overridable, and
  a wrong URL fails the smoke test's first check with the provider's key URL
  attached. Check `connect` passes before reading anything into a later failure.
- The `@cloudflare/computer` package is days old and marked preview. API names
  here were read from its shipped types rather than from memory, but they will
  move.

Run `eval:gate` before trusting the coach with hypothesis generation, and
`eval:null` before committing to a model. In that order.
