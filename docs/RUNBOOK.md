# Runbook

Getting the season coach running, and operating it once it is.

---

## Before you deploy anything

Two things are worth doing in this order, because the second is pointless if the
first fails.

### 1. Run the phase 2 gate

```sh
MODEL_API_KEY=… npm run eval:gate -- --provider moonshot --model kimi-k2.7
```

Three hypotheses with known answers — one true, one false, one genuinely
inconclusive. All three correct means the model can be trusted to generate its
own hypotheses.

**If it confirms the false one, stop.** Exit code 2 is reserved for exactly that.
Fix the prompt before going further; a model that confirms a hypothesis pointing
the wrong way to the data will quietly poison `beliefs.md` for a season.

### 2. Run the null-reporting eval

```sh
MODEL_API_KEY=… npm run eval:null -- --provider moonshot --model kimi-k2.7
MODEL_API_KEY=… npm run eval:null -- --provider anthropic --model claude-sonnet-5
```

Run both candidates and compare. The bar is a **zero** confabulation rate on the
pattern-free arm, and catching the planted effect at least half the time on the
signal arm. Do not choose on token price alone: a model that invents a finding
once a fortnight costs far more than it saves.

Both evals run on Node with an in-memory workspace, so they need no Cloudflare
account.

---

## Deploying

```sh
npm install
npm run typecheck && npm test
npx wrangler deploy --dry-run    # sanity check the build
```

Set the secrets — never put these in `wrangler.jsonc`:

```sh
npx wrangler secret put MODEL_API_KEY
npx wrangler secret put ADMIN_TOKEN        # guards every HTTP endpoint
npx wrangler secret put ROUNDS_API_TOKEN   # optional
npx wrangler secret put RECOVERY_API_TOKEN # optional
npx wrangler secret put NOTIFY_TOKEN       # optional
```

Edit the vars in `wrangler.jsonc`:

- `COACH_TZ_OFFSET_MINUTES` — the player's UTC offset in minutes (`-420` for
  UTC-07:00). The nightly run is placed at `COACH_NIGHTLY_HOUR_LOCAL` local time.
- `COACH_MODEL_PROVIDER` / `COACH_MODEL_ID` — whatever won the evals.
- `ROUNDS_API_URL` / `RECOVERY_API_URL` — your data sources. Leave blank and the
  coach runs clean no-op nights rather than failing.
- `NOTIFY_WEBHOOK_URL` — anything accepting `{"title","body"}` as JSON. ntfy and
  Pushover both fit.

Then:

```sh
npm run deploy
```

---

## Seeding — do this before the first real run

The plan is emphatic that the coach should not cold-start. It reads
`/notes/player.md` on every run, and what is written there is the difference
between an agent that knows the player has a weak left wrist and one that spends
six weeks rediscovering it.

```sh
curl -X POST https://eldrick.<subdomain>.workers.dev/seed \
  -H "authorization: Bearer $ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d @seed.json
```

`seed.json`:

```json
{
  "player": "# Player\n\n## Goals\n- Single figures by October\n…",
  "beliefs": "# Beliefs\n\n- **[tentative]** Wedge distance control from 60-100y is the primary scoring leak. `n=0` `+0.00 strokes` — seeded, 2026-08-06\n"
}
```

Seed `beliefs.md` with what is already established about the game, marked
`tentative`. The system will then either confirm those with evidence or — more
interestingly — fail to.

Calling `/seed` without a body writes templates and schedules the first alarm.
Existing notes are never overwritten unless you pass `"force": true`.

---

## Data sources

Both endpoints are polled with a `since` query parameter and must return JSON:

```json
{
  "rounds":   [{ "date": "2026-08-05", "course": "…", "score": 78, "walked": true, … }],
  "shots":    [{ "round_id": "…", "hole": 7, "shot_num": 2, "lie": "fairway", … }],
  "practice": [{ "date": "2026-08-05", "category": "putting", "drill": "…", "duration_min": 45 }],
  "recovery": [{ "date": "2026-08-05", "sleep_hours": 7.2, "hrv_ms": 62, "recovery_score": 71 }]
}
```

Every field beyond the required ones is optional; see `src/data/records.ts` for
the full schemas. Records that fail validation are counted and logged rather
than silently dropped.

Ids are optional. If you do not supply one, a deterministic id is derived from
the natural key, which is what makes re-ingesting the same record a no-op. If
you *do* supply ids, make them stable — a random id per fetch defeats
idempotency entirely.

---

## Operating

```sh
# What state is it in?
curl -H "authorization: Bearer $ADMIN_TOKEN" https://…/status

# Force a run now (costs tokens — this is a real nightly run)
curl -H "authorization: Bearer $ADMIN_TOKEN" https://…/run-now

# Read anything in the workspace
curl -H "authorization: Bearer $ADMIN_TOKEN" "https://…/file?path=/notes/beliefs.md"
curl -H "authorization: Bearer $ADMIN_TOKEN" "https://…/file?path=/reports/run-log.md"

# Re-arm the alarm if it was ever lost
curl -H "authorization: Bearer $ADMIN_TOKEN" https://…/schedule
```

Tournament prep:

```sh
curl -X POST https://…/tournament \
  -H "authorization: Bearer $ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{"event":"Club Championship","venue":"Pebble Beach GL","date":"2026-09-12"}'
```

Note that green-reading materials are restricted in competition under the Rules
of Golf. The dossier is pre-round study material by default; check the current
limits before carrying any of it in a qualifier.

---

## What healthy looks like

Read `/reports/run-log.md`. **Most lines should say that nothing happened.**

```
- 2026-08-04T09:00:12Z — no new rounds since 2026-08-02
- 2026-08-05T09:00:08Z — no open hypothesis has met its threshold
- 2026-08-06T09:00:15Z — +2 rounds | nothing new that an open hypothesis misses
```

That is the system working. A log where every night produced a finding means the
guardrails are being bypassed or the prompt has drifted — go and look.

Expect roughly nothing of value for the first month. The coach has almost no
evidence base until it has a season's worth of rounds, and the plan is honest
about this: build it as infrastructure for next season and let it warm up in the
background. If there is a near-term scoring goal in play, do not let this consume
practice time that serves it.

## Watch the token spend

Every run logs its per-phase totals. A quiet night should be one cheap ORIENT
call. If quiet nights are expensive, the workspace has grown enough that
orienting is costly — check `/experiments/` and consider archiving.

If the container backend is firing on ordinary nights, the prompt is wrong. The
null-reporting eval flags this explicitly.

## When something breaks

- **A run throws.** The alarm is re-armed *before* the run starts, so one bad
  night cannot end the season. Failures are appended to the run log with
  `RUN FAILED`.
- **Ingest fails.** The night is skipped cleanly and nothing is written to
  `/data/`. Check the source URL and token.
- **The workspace looks wrong.** `/seed` is idempotent and will not overwrite
  notes. `/scripts/*.js` are always refreshed — they are ours, not the agent's.
- **A belief looks wrong.** Do not delete it. Beliefs are append-and-amend by
  design; the falsification sweep will come back to it, or you can force the
  issue by editing `/notes/beliefs.md` to add a dated amendment.
