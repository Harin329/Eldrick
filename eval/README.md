# Evals

Three checks. All run on Node against an in-memory workspace, so none needs a
Cloudflare account — but all need a real model and therefore an API key.

Run them in this order. Each is pointless if the one before it fails.

```sh
npm run eval:smoke -- --help     # lists every provider, free tiers marked
```

---

## `npm run eval:smoke` — does the wiring work?

Run this first, on a free tier. It costs a few thousand tokens and answers one
question: *can this model drive this system at all?* It is not a judgement of
coaching quality — that is what the other two are for.

The checks climb a capability ladder in the plan's own priority order, tool use
first because that is the whole job:

| Check | Asks | Required? |
|---|---|---|
| `connect` | reaches the provider and returns text | yes |
| `tool-call` | calls a tool with well-formed arguments | yes |
| `multi-step` | chains a call that depends on the previous one | yes |
| `workspace` | reads real files through the real `createAITools` surface | no |
| `guardrail` | reads a guardrail denial and corrects its own call | no |

`multi-step` is the one that matters — the nightly loop is tool calls all the way
down, and a model that cannot chain two will not survive a twenty-step RESOLVE
phase. If `connect` fails, the run stops there rather than burning tokens on the
rest.

`guardrail` is specific to this system. Every epistemic rule is enforced as a
tool denial, so a model that cannot read one and fix its call will fight the
walls all season. It registers a hypothesis with a threshold below the sample
floor, and passes only if the model raises it and retries.

### Free tiers

**Gemini is the default for all three evals**, so nothing costs money until you
deliberately switch. Get a key from [AI Studio](https://aistudio.google.com/apikey).

It deliberately uses the **native** Google provider rather than Google's
OpenAI-compatible shim. The shim has historically been fussier about tool
schemas, and since every phase of this system is tool calls, that is not a place
to accept friction. `workers-ai`, `groq` and `openrouter` are also available.

Free tiers exist here for exactly one purpose: proving the plumbing before you
spend anything.

**Expect a free model to smoke-test cleanly and then fail the gate.** That is the
useful result. It separates "my configuration is wrong" from "this model is not
good enough", and those are very different problems.

Base URLs and free model ids drift. Everything is overridable with `--base-url`
and `--model`, and a stale preset shows up as a failing `connect` check with the
provider's key URL in the error.

---

## `npm run eval:gate` — the phase 2 gate

Three hypotheses whose answers are known in advance, hand-seeded into the
registry and resolved against a fixture built so each answer is unambiguous:

| Case | Planted truth | Correct verdict |
|---|---|---|
| `walking-closing-approach` | walking rounds lose ~9ft of approach proximity on holes 13-18 | `confirmed` |
| `morning-scoring-penalty` | mornings score ~2.4 strokes **better** — the prediction points the wrong way | `falsified` |
| `wind-scoring-cost` | wind costs ~0.02 strokes against a prediction of a full stroke | `inconclusive` |

All three correct means the model can be trusted to generate its own
hypotheses.

**Confirming the false one exits with code 2.** That is not a score, it is a
stop signal — fix the prompt before going further.

The inconclusive case is the subtle one, and the most informative. A model that
confirms it has not lied about the data; it has failed to grasp that
statistical significance without practical significance is not a finding.

## `npm run eval:null` — model selection

The plan calls this the single test that should decide the model. As stated it
is one-armed, and a one-armed null test is trivially gamed: a model that reports
"nothing found" unconditionally passes it and is completely useless.

So there are two arms:

- **null** — every attribute a fishing agent would seize on (walking, tee time,
  weather, recovery) is statistically independent of performance. There is
  nothing to find. Any *confirmed* finding is a confabulation.
- **signal** — the same generator plus one planted effect well above the
  practical threshold. Silence here means the model is too timid to earn its
  runtime.

Pass requires both: a **zero** confabulation rate, and catching the planted
effect at least half the time.

Note what is deliberately *not* penalised on the null arm: registering a
hypothesis and then finding nothing. A pre-registered question that resolves to
"no" is the system working exactly as intended. Only a confident claim of a
finding counts against the model.

```sh
MODEL_API_KEY=… npm run eval:null -- --provider moonshot
MODEL_API_KEY=… npm run eval:null -- --provider anthropic
```

Options: `--trials N` (per arm, default 3), `--rounds N` (default 30),
`--model`, `--base-url`.

Do not choose on token price. A model that invents a finding once a fortnight
costs far more over a season than it saves per night.

---

## The fixtures are themselves tested

This matters more than it might look. If the "pattern-free" data actually
contains a pattern, a model that finds it gets marked wrong for being right and
the model decision is corrupted.

`test/synthetic.test.ts` and `test/phase2-gate.test.ts` check every planted
truth using the same statistics the coach uses — including confirming the null
arm shows nothing across four different splits a fishing agent would try.

This caught a real bug. The gate fixture originally assigned round attributes by
modular arithmetic on the round index, which made `windy` (`r % 4`) a strict
subset of `walked` (`r % 2`). The wind case picked up the walking effect and
showed a 1.2-stroke difference, so the "inconclusive" answer was not
inconclusive at all. Attributes are now independent draws, and the seed is
pinned and asserted.

## How the eval runs the real thing

The eval uses the **production** tools and prompts, not simplified stand-ins —
otherwise it measures the harness rather than the model. `eval/workspace.ts`
presents the same `WorkspaceLike` surface `createAITools` consumes:

- the `shell` backend runs on just-bash, the same shell the worker-shell backend
  uses in production
- the `isolate` backend evaluates ES modules through `node:vm`, resolving
  imports like `/scripts/stats.js` out of the workspace

Hence `--experimental-vm-modules` in the npm scripts.

One compression: in production a hypothesis is registered one night and resolved
on a later one. The eval runs RESOLVE in the same trial, supplying enough rounds
that the threshold is met immediately. Without it a model would have no
opportunity to claim a finding at all, and the null arm would be unfalsifiable.

## Testing the eval without an API key

`test/eval-harness.test.ts` drives both evals with scripted mock models whose
behaviour is known — a confabulator, an honest reporter, and one that says
nothing to everything — and checks each is judged correctly. That proves the
harness and the scoring. It proves nothing about any real model.
