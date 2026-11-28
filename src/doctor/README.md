# Experiment Doctor

`npm run doctor -- <check|explain|rollout> <experimentId> [--env sim|prod|dev] [--margin <points>] [--json] [--refresh] [--dry-run] [--override "<reason>"] [--rollback]`
`npm run doctor -- replay <snapshot.json> [--json] [--margin <points>]`

**It works on any one-variant Flagsmith experiment, not only ours.** The Doctor reads the metrics from the experiment itself:

- **Primary metric:** the first metric whose expected direction is "not decrease" or "increase". The variant must not be worse on it by more than the margin.
- **Cost metric:** the first metric aggregated as a mean. The variant must have a lower mean.
- **Variant:** the experiment's one multivariate option, whatever its key.

`--margin` is how many percentage points worse the variant's primary metric may be and still ship. The default is 3, and it can be any value above 0 up to 50, with at most one decimal. Choose it before you look at the results and write it down: a margin picked after seeing the data proves nothing. Every message uses the metric's own name, so an experiment on "Checkout rate" reads "within 2 points of control on checkout rate".

**No keys? Start here.** `replay` runs the whole check on a saved snapshot with no API keys, no network and no Claude:

```
npm run doctor -- replay data/snapshots/simulation-experiment-1434.json   # BROKEN: unknown variant key
npm run doctor -- replay data/snapshots/simulation-experiment-1412.json   # KEEP_CONTROL
```

- `check`: rules only, no Claude call. Prints the labelled sections below, or every number with `--json` (which includes `integrity[]`). Always exits 0, because the verdict is data.
- `explain`: one `claude-opus-5-5` call on the check JSON, about $0.02. `--json` prints what would be sent and stops, for free.
- `rollout`: carries out the verdict one approved step at a time and appends every step to `ROLLOUT_LOG.md`.
- `replay`: the `check` report from a snapshot file, then what `rollout` would do from that snapshot's state (read-only, assuming the variant weight is 0%), then the path of a saved explanation in `data/explain/` if there is one. It never loads the Flagsmith client, the Claude SDK or `.env`.

## Output sections (`format.ts`, `integrity.ts`)

| Section | Shows |
|---|---|
| Experiment | id, name, environment, when Flagsmith computed the results |
| Integrity | one line per check: ✔ pass, ✘ fail, ! warning, – skipped, each with its detail |
| Confidence | the primary metric per arm, the gap and its 95% CI; for NEED_MORE_DATA, how many more are needed |
| Business | the cost metric per arm, and whether the quality limit (the margin, −3 points by default) is met |
| Verdict | the rules' verdict and reason |

Integrity checks: experiment found; exposures received (warns on an arm with none); variant names (fails on rule 0); traffic split (fails on rule 1, gives the SRM p-value, says when the planned split came from a snapshot, skipped with the reason when it can't be tested); metrics complete (warns on a metric missing for an arm, or when Flagsmith's own inference is null). A check fails if and only if the verdict is BROKEN, and then Confidence and Business say "not evaluated: integrity failed" instead of numbers. A failed quality test reads "could not show <variant> is within 3 points", never "worse": the test can only fail to show the variant is close enough.

Exit codes: 0 means it ran, 1 means it was refused or failed, 2 is a usage error.

## Verdict rules (`verdict.ts`, first rule that fires wins)

| # | Verdict | Fires when |
|---|---|---|
| 0 | BROKEN | Exposures or metric variants use a key that is neither `control` nor an option key. No SRM or metric numbers are reported in that case. |
| 1 | BROKEN | Chi-square of exposures against the planned split gives p < 0.001 (`SRM_ALPHA`), or an arm planned at 0% got traffic. |
| 2 | NEED_MORE_DATA | Any arm has fewer than 50 exposures or fewer than 5 primary conversions, or there are no primary results yet. |
| 3 | SHIP_VARIANT | The lower bound of the 95% CI of the primary-metric difference (variant − control, in points) is above the margin (−3 by default, `--margin`) and the variant's mean cost is lower. |
| 4 | KEEP_CONTROL | Otherwise. |

Planned split: taken from `experiment_rollout`. Flagsmith removes the rollout when an experiment completes, so the doctor then falls back to `data/snapshots/<env>-experiment-<id>.json`, but only if that file has the same experiment id and feature id. Otherwise SRM is "not tested", with the reason. `rollout` saves a snapshot before it completes an experiment.

## Validation rules (CLI, `args.ts`)

| Rule | Where enforced | Positive test | Negative test |
|---|---|---|---|
| Command is check, explain or rollout | `COMMANDS` | `check 1412` | `[]`, `1412`, `ship 1412`, `CHECK 1412` |
| Id is a positive whole number, at most 9 digits | `ID` regex | `check 1412` | `""`, `0`, `-1`, `1.5`, `1e3`, `" 12"`, `"12 "`, `0x10`, `01`, `abc`, 16 digits |
| Exactly one id | positional count | — | `check`, `check 1 2` |
| `--env` is sim, prod or dev (default sim) | `ENVS` | `--env sim`, `--env=prod`, `--env dev` | missing value, `""`, `production`, `SIM` |
| No flag given twice | token scan | — | `--json --json`, `--env sim --env prod` |
| Unknown flags rejected | `parseArgs` strict | — | `--verbose`, `--sim` |
| `--json` only on check and explain | command check | `explain --json` | `rollout --json` |
| `--dry-run`, `--override` and `--rollback` only on rollout | command check | `rollout --dry-run` | `check --dry-run`, `explain --override x`, `check --rollback` |
| `--margin` is above 0, at most 50, with at most one decimal (default 3, stored as −3) | `MARGIN` regex, `MAX_MARGIN` | `3`, `--margin=1.5`, `0.5`, `50`, on every command | `""`, `0`, `0.0`, `-3`, `+3`, `50.1`, `1.25`, `3.`, `.5`, `abc`, `3pts`, `1e1`, `NaN`, `Infinity`, missing value, given twice |
| `--override` reason is non-empty after trimming, at most 200 characters | `MAX_OVERRIDE_LENGTH` | 200 characters, padded reason trimmed | missing, `""`, `"   "`, 201 characters |
| `--rollback` can't be combined with `--override` | cross-field check | — | `--rollback --override demo` |
| replay takes exactly one path, ending in `.json` | `replayArgs` | `replay x.json`, `replay --json x.json` | `replay`, `replay ""`, two paths, `1434`, `x.txt`, `x.json.bak`, `.json` |
| replay takes only `--json` and `--margin` | `replayArgs` | `replay x.json --json`, `replay x.json --margin 20` | `--env sim`, `--refresh`, `--dry-run`, `--override demo`, `--rollback`, `--json --json` |

## Replay file rules (`replay.ts`)

| Rule | Positive test | Negative test |
|---|---|---|
| The file exists and is a regular file | saved snapshots load | missing file; a directory named `x.json` |
| At most 10 MB, checked before reading | — | 10 MB + 1 byte |
| Valid JSON | — | `{ not json` |
| The shape buildReport reads, naming the first bad field | saved snapshots | `[]`, `{}`, string id, missing `results.results`, numeric option key, null metric variants |
| Offline | CLI run from an empty temp dir, both keys unset, `fetch` replaced by a throwing function | — |

## Rollout rules (`rollout.ts`)

| Rule | Positive test | Negative test |
|---|---|---|
| BROKEN and NEED_MORE_DATA are refused, even with `--override` | — | refuses both verdicts, with and without override, and makes no calls |
| KEEP_CONTROL completes the experiment with control after `yes` | snapshot, then complete | already completed: nothing to do |
| The ship path completes, then ramps 10 → 50 → 100, and resumes from the current weight | full ramp; resume from 50 | already at 100: nothing to do |
| `--override` only turns KEEP_CONTROL into the ship path, and is logged | override row in the log | the multi-variant ship path is refused |
| Only the exact word is approval (`yes`, or `production` on Production) | `yes`; `production` on prod | `y`, `YES `, `no`, `""`; `yes` on prod |
| A non-TTY stdin can't approve | — | refuses with no calls and no prompt |
| `--dry-run` writes nothing and asks nothing | 4 dry-run rows | — |
| Each weight is re-read and checked after it is published | verified rows | a stuck weight stops the ramp |
| `--rollback` sets the weight to 0 whatever the verdict | works on BROKEN | — |
