# Experiment Doctor

`npm run doctor -- <check|explain|rollout> <experimentId> [--env sim|prod|dev] [--json] [--refresh] [--dry-run] [--override "<reason>"] [--rollback]`

- `check`: rules only, no Claude call. Prints five lines, or every number with `--json`. Always exits 0, because the verdict is data.
- `explain`: one `claude-opus-5-5` call on the check JSON, about $0.02. `--json` prints what would be sent and stops, for free.
- `rollout`: carries out the verdict one approved step at a time and appends every step to `ROLLOUT_LOG.md`.

Exit codes: 0 means it ran, 1 means it was refused or failed, 2 is a usage error.

## Verdict rules (`verdict.ts`, first rule that fires wins)

| # | Verdict | Fires when |
|---|---|---|
| 0 | BROKEN | Exposures or metric variants use a key that is neither `control` nor an option key. No SRM or metric numbers are reported in that case. |
| 1 | BROKEN | Chi-square of exposures against the planned split gives p < 0.001 (`SRM_ALPHA`), or an arm planned at 0% got traffic. |
| 2 | NEED_MORE_DATA | Any arm has fewer than 50 exposures or fewer than 5 primary conversions, or there are no primary results yet. |
| 3 | SHIP_VARIANT | The lower bound of the 95% CI of the copy-rate difference (variant − control, in points) is above −3 (`MARGIN_POINTS`) and the variant's mean cost is lower. |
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
| `--override` reason is non-empty after trimming, at most 200 characters | `MAX_OVERRIDE_LENGTH` | 200 characters, padded reason trimmed | missing, `""`, `"   "`, 201 characters |
| `--rollback` can't be combined with `--override` | cross-field check | — | `--rollback --override demo` |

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
