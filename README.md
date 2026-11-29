# ModelSwitch Doctor

**Evidence-driven AI model migration and safe rollout, built on Flagsmith.**

**Can we switch to a 97% cheaper AI model without losing users?** ModelSwitch Doctor answers that from a live Flagsmith experiment. It checks that the experiment data can be trusted, refuses to guess on too little data, judges the cheaper model against a limit set before any results, and rolls it out in stages with a human approving every step. To prove it on a real decision, we built a small AI product (a PR describer), put Claude Opus and Claude Haiku behind a Flagsmith flag, and let the Doctor decide.

- **Live test app (the PR describer):** https://pr-describer.onrender.com (free plan: the first visit after a quiet spell takes about 50 s)
- **Demo video:** [youtu.be/j2bDuIres3Y](https://youtu.be/j2bDuIres3Y) (3 min, subtitled)
- **Hackathon:** Flagsmith "Toggle Wars", Tracks 01, 02 and 04

> We didn't build an agent that always says yes. We built one that knows when not to ship.

**"Is the cheaper model better?" is the wrong question.** It almost never is, and it doesn't need to be. The question that pays is "is it no more than 3 points worse, at under 3% of the cost?" That is a *non-inferiority* test: the team writes down the margin before the experiment starts, and the cheaper model ships only if the whole 95% confidence interval stays above it. A plain A/B test can't answer this: "no significant difference" from 200 users is not evidence that two models are equally good.

```
Business    Cost per generation: control $0.0191, haiku $0.000516 (−97.3%)
            quality limit −3 pts on copy rate → not met: could not show haiku is within 3 pts (CI low −17.4)
Verdict     KEEP_CONTROL: Could not show haiku is within 3 points of control on copy rate (95% CI lower bound
            −17.4 is below −3).
```

**Why not just a model leaderboard?** Leaderboards rank models from a handful of test runs: 4 correct out of 5 against 3 out of 5 is shown as a 20-point lead, when statistically the two can't be told apart. The Doctor would call that `NEED_MORE_DATA`. A leaderboard tells you which model looked best on a few tries; ModelSwitch Doctor tells you whether it's safe to switch your real users, and then switches them safely.

## Try the Doctor in 30 seconds, with no keys

```
git clone https://github.com/BishalSunuwar202/modelswitch-doctor.git
cd modelswitch-doctor && npm ci
npm run doctor -- replay data/snapshots/simulation-experiment-1434.json   # BROKEN: catches bad logging
npm run doctor -- replay data/snapshots/simulation-experiment-1412.json   # KEEP_CONTROL: cheaper isn't proven good enough
```

`replay` runs the same rules on a saved snapshot of a real Flagsmith experiment. It needs no API keys, makes no network calls and calls no AI, so you can check that every verdict below comes from fixed rules, not from a model's opinion.

## Run it on your own experiment

The Doctor isn't tied to our app. It works on any Flagsmith experiment with one variant against control, and reads the metrics from the experiment itself. You need the [Flagsmith CLI](https://github.com/Flagsmith/flagsmith-cli) (logged in with `flagsmith login`), `jq` and Node 20+.

```
KEY=<environment client key>; ID=<experiment id>; A=api/v1/environments/$KEY/experiments/$ID
jq -n --argjson e "$(flagsmith api $A/)" --argjson x "$(flagsmith api $A/exposures/)" --argjson r "$(flagsmith api $A/results/)" \
  '{experiment: $e, exposures: $x, results: $r}' > experiment.json
npx -y github:BishalSunuwar202/modelswitch-doctor replay experiment.json --margin 3
```

Set `--margin` (how many points worse the variant may be) before you look at the results. To let a coding agent make the whole decision and the staged rollout, copy [`skills/flagsmith-ship-winner`](skills/flagsmith-ship-winner/SKILL.md) into your project's `.claude/skills/` and ask: "should experiment 1468 ship?"

## The question

Every team with an AI feature pays an inference bill and wonders whether a cheaper model is good enough. Our test case is a PR describer: paste a git diff, get a pull request description, click **Copy** if you'd use it.

| Model | Role | Cost per description (measured) |
|---|---|---|
| Claude Opus 5.5 | control (`opus`) | $0.0191 |
| Claude Haiku 5.5 | variant (`haiku`) | $0.000516 (**−97.3%**) |

At a million descriptions a month that's about $19,100 against $516. Switch too early and users quietly stop copying; never switch and you overpay by about $220,000 a year. Most teams decide this by gut feeling.

**Hypothesis (written before any data):** Haiku cuts cost per generation by over 90% without lowering the copy rate by more than 3 percentage points. The −3 point limit is in [`PLAN.md`](PLAN.md), committed at 17:00 local time on Nov 27; the first experiment's results were saved at 19:11 (see `git log`). The threshold was never changed after seeing results.

## Results

| Experiment | Environment | Traffic | Doctor verdict |
|---|---|---|---|
| **1412** Opus vs Haiku | Simulation | 400 simulated users (184 / 216) | **KEEP_CONTROL** |
| **1434** broken exposure logging | Simulation | 400 simulated users, deliberately broken | **BROKEN** |
| **1468** Opus vs Haiku (real visitors) | Production | real visitors, still collecting | **NEED_MORE_DATA** (at time of writing) |

### 1412: cheaper, but not proven good enough

```
Integrity   ✔ experiment found    status completed, rollout_decision=control
            ✔ exposures received  control 184, haiku 216
            ✔ variant names       only control and haiku
            ✔ traffic split       planned 50/50, χ² p = 0.110 (fails below 0.001)
            ✔ metrics complete    Copy rate and Cost per generation for control and haiku
Confidence  Copy rate: control 57.6% (106/184), haiku 50.0% (108/216); gap −7.6 pts, 95% CI [−17.4, +2.2]
Business    Cost per generation: control $0.0191, haiku $0.000516 (−97.3%)
            quality limit −3 pts on copy rate → not met: could not show haiku is within 3 pts (CI low −17.4)
Verdict     KEEP_CONTROL: Could not show haiku is within 3 points of control on copy rate (95% CI lower bound
            −17.4 is below −3).
```

**How to read it honestly.** The interval includes zero, so this does **not** prove Haiku is worse. It shows we can't rule out that Haiku is more than 3 points worse, so the Doctor won't ship it. With about 200 users per arm the interval is about ±10 points wide; if the true difference were zero, showing it is within 3 points with 80% power would need roughly 4,300 users per arm. The judge data behind the simulation points the same way: mean copy probability 0.589 for Opus against 0.507 for Haiku.

### 1434: the Doctor catches what the dashboard didn't

We planted a bug: drop 30% of Haiku's exposures to cause a sample-ratio mismatch. The Doctor found a second, real bug first. The broken simulator logged exposures under the flag's value (`opus`) instead of the variant key the SDK uses (`control`), so 196 of 339 exposures belonged to no arm. Flagsmith's own statistics for the experiment came back null, with no message saying why.

```
Integrity   ✔ experiment found    status running
            ✔ exposures received  control 1, haiku 142
            ✘ variant names       unknown key "opus": 196 exposures (57.8%); only control and haiku are valid
            – traffic split       not tested: unknown keys hold part of the traffic
            ! metrics complete    Flagsmith's own inference is null for every metric
Confidence  not evaluated: integrity failed
Business    not evaluated: integrity failed
Verdict     BROKEN: Data logged under unknown variant key "opus" (196 exposures, 57.8%) …
Rollout     refused: verdict is BROKEN, and --override can't unlock it
```

We didn't loosen the sample-ratio threshold to make the planted bug fire: folding `opus` into control gives p ≈ 0.0028, which doesn't pass the 0.001 bar, so the unknown-key rule is what catches it. The SRM rule is covered by tests with a synthetic fixture.

### 1468: real visitors on Production

The live app runs the same experiment on Production. With fewer than 50 visitors per arm the Doctor says `NEED_MORE_DATA` and how many more each arm needs, which is the correct answer for a small sample. One visitor, `orch-smoke-1`, is our own end-to-end test (control arm, one copy).

<!-- Screenshots: Flagsmith experiment 1412 results, 1434 results, 1468 on Production, the live app. -->

## How it works

```
 Browser ──diff──▶ Express app (Render) ──getExperimentFlag(pr_model, visitor)──▶ Flagsmith (Production)
                     │  records the exposure, picks opus or haiku
                     ├─▶ Claude Opus 5.5 or Haiku 5.5 ──▶ description + real cost
                     ├─▶ trackEvent generation_cost  (USD, from token usage)
 Copy click ────────▶└─▶ trackEvent copied_output

 Pull request ──GitHub Action──▶ same flag and events: opened → exposure + description in the PR body
                                                       merged with it kept → copied_output

 Simulator ──same SDK calls, 400 users──▶ Flagsmith (Simulation)

 ModelSwitch Doctor (CLI) ◀── Management API: experiment, exposures, results
   check    fixed rules → BROKEN / NEED_MORE_DATA / SHIP_VARIANT / KEEP_CONTROL
   explain  one Claude call turns the numbers into plain English; it can't change the verdict
   rollout  end experiment → haiku 10% → 50% → 100%, a typed "yes" before each step, audit log
   replay   the check on a saved snapshot, offline

 flagsmith-ship-winner skill (Track 04): a coding agent runs the same decision with the Flagsmith CLI
```

### The app (Track 01)

- One Express server serves the page and two routes. `POST /api/generate` calls `getExperimentFlag("pr_model", visitorId)`, which assigns the arm and records the exposure, then calls the chosen model and sends `generation_cost`. `POST /api/track` sends `copied_output` when the visitor clicks Copy, only for a generation the server actually made.
- Visitors never see which model wrote their description, so knowing the model can't bias whether they copy.
- Both arms use the same prompt and settings (`effort: "low"`, same `max_tokens`); only the model differs. The prompt lives in [`src/shared/generate.ts`](src/shared/generate.ts).
- Protection for a public demo: 20,000-character diff limit, 10 generations per IP address per hour, a server spend cap (`SPEND_CAP_USD`, $1.50), and a prepaid API budget with auto-reload off as the backstop. Output is rendered as text, never HTML.

### The GitHub Action: no copy and paste

Pasting a diff into a web page is fine for a demo, but no real team works that way. The same experiment can run on pull requests: a developer in an editor, someone using `gh pr create` in a terminal, and an agent fleet in a terminal multiplexer all end up opening a PR on GitHub, so one Action covers them all. Nobody has to install anything.

| Pull request | What the Action does |
|---|---|
| opened, reopened or ready for review, with an empty description | `getExperimentFlag("pr_model", "pr-<repo id>-<number>")` picks the arm and records the exposure; the chosen model writes the description from the diff; `generation_cost` is sent; the description goes into the PR body between two hidden markers |
| merged with that description still there (edits are fine) | sends `copied_output`, the same success event as Copy in the web app, so the experiment and the Doctor need no changes |
| author already wrote a description, a draft, a diff over 20,000 characters, or lockfiles only | skipped *before* the exposure, so it never counts in the experiment |

Add it to any repository with two secrets, `ANTHROPIC_API_KEY` and `FLAGSMITH_SERVER_KEY`:

```yaml
on:
  pull_request:
    types: [opened, reopened, ready_for_review, closed]
permissions:
  contents: read
  pull-requests: write
jobs:
  describe:
    if: github.event.action != 'closed' || github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    steps:
      - uses: BishalSunuwar202/modelswitch-doctor@main
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          flagsmith-server-key: ${{ secrets.FLAGSMITH_SERVER_KEY }}
          # append: "true"   # also add a description below one the author wrote
          # dry-run: "true"  # read the PR and the diff, then stop
```

- **Safe to put in a PR body.** The model's text can't notify anyone (`@mentions` are defanged), can't close issues on merge (`fixes #12` is defanged) and can't fake the markers. The job summary never names the model, so reviewers aren't biased.
- **Every run says what it did** in its job summary: the description it wrote and its cost, the reason it skipped, or that a merged description was recorded as used.
- **Fork pull requests** get no secrets from GitHub; the run then passes with a note instead of failing.
- **The verdict is kept automatically.** [`doctor-daily.yml`](.github/workflows/doctor-daily.yml) runs `doctor check` every morning and stores the verdict in the job summary, with the full JSON report as an artifact for 90 days. It is read-only: shipping still needs a human typing the approval word.
- **Run it in its own Flagsmith environment.** "Kept at merge" per pull request isn't the same measurement as "copied" per browser, so don't mix the two in one experiment.

This repository runs the Action on its own pull requests ([`pr-describer.yml`](.github/workflows/pr-describer.yml)); [#1](https://github.com/BishalSunuwar202/modelswitch-doctor/pull/1) is the first one, described on open and recorded as used at merge. The code is in [`src/action/`](src/action/), with 36 tests covering every rule above.

### The simulation

Real outputs and real costs, simulated users.

1. **Bank:** 40 merged public PRs from 10 open-source repos (ripgrep, clap, httpx, gin, hono, flask, requests, ky, cobra, vitest; MIT, Apache-2.0, BSD or Unlicense). Both models described every diff; each output's real token cost is stored in `data/bank.json`.
2. **Judge:** Claude Sonnet 5.5 scored every output without being told which model wrote it, and gave the probability that a developer would paste it into their PR as-is. Its instructions say not to reward length. Sonnet wrote neither arm's descriptions.
3. **Users:** `npm run sim` creates 400 identities. Each gets its arm from Flagsmith through the same SDK call the app uses, is shown a real bank output for that arm, sends that output's real cost, and copies with the judge's probability.

| | Opus | Haiku |
|---|---|---|
| Mean judge score (1–5) | 4.20 | 3.95 |
| Mean copy probability | 0.589 | 0.507 |
| Mean output tokens | 578 | 626 |

Haiku's descriptions were slightly *longer* and still scored lower, so length bias doesn't explain the gap.

### ModelSwitch Doctor (Track 02)

The rules decide; the AI only explains. Full reference: [`src/doctor/README.md`](src/doctor/README.md).

| # | Verdict | When (first match wins) |
|---|---|---|
| 0 | BROKEN | exposures or metrics use a key that is neither `control` nor a variant key |
| 1 | BROKEN | sample-ratio mismatch: chi-square against the planned split, p < 0.001 |
| 2 | NEED_MORE_DATA | an arm has fewer than 50 exposures or fewer than 5 copies |
| 3 | SHIP_VARIANT | the 95% CI lower bound of the primary-metric gap (here the copy rate) is above the margin, −3 points by default (`--margin`), **and** the variant is cheaper |
| 4 | KEEP_CONTROL | otherwise |

- The CI is computed from raw counts (normal approximation on the absolute difference in points). Flagsmith's Bayesian "chance to win" is shown in its dashboard but not used for the decision.
- `explain` sends the check's JSON to Claude Opus 5.5 once (about $0.02). Its `Verdict:` line must match the rules' verdict, or the Doctor rejects the answer.
- `rollout` refuses BROKEN and NEED_MORE_DATA. For a ship decision it ends the experiment, then moves the variant weight 10 → 50 → 100. Before each step it shows the flag state and the rollback command, and continues only when a human types `yes` (`production` on Production). It refuses when stdin isn't a terminal, so no script can approve it. `--dry-run` shows every step; `--rollback` sets the weight back to 0%. Every step, approved or declined, goes into [`ROLLOUT_LOG.md`](ROLLOUT_LOG.md), including a declined typo during our recorded ramp.

### The agent skill (Track 04)

[`skills/flagsmith-ship-winner/SKILL.md`](skills/flagsmith-ship-winner/SKILL.md) teaches a coding agent the same procedure using only the Flagsmith CLI, and it works on **any** one-variant Flagsmith experiment in any project. Nothing in it is specific to this repo:

1. It finds the project and environment with `flagsmith project list` and `flagsmith environment list` (or from `flagsmith.json`), and asks the human for the margin before showing any results.
2. It saves the experiment as a snapshot with three `flagsmith api` reads, so the CLI's own login does the reading.
3. It gets the verdict from `npx -y github:BishalSunuwar202/modelswitch-doctor replay <snapshot> --margin <points> --json`. That runs offline and needs no API keys.
4. It acts on the verdict. Every write is a gated step: the agent shows the plan and the rollback, waits for the human to type the approval word in chat (`production` for a production environment), runs one command (`flagsmith api …/complete/` or `flagsmith flag update <feature> --weight <variant>=N --yes`) and logs it to `ROLLOUT_LOG.md`.

- **Token use:** the skill is about 1.8k tokens. Every command's output is filtered with `--jq` to about 10 lines instead of Flagsmith's full JSON. The earlier version of the skill (1.3k tokens, with this project's keys built in) answered two questions in a fresh Claude Code session (1434 → BROKEN, 1412 → KEEP_CONTROL, already completed) in 2.8k output tokens and 42 s of API time. The current skill, recorded for the demo video, answered "should experiment 1412 in Simulation ship?" (KEEP_CONTROL, read-only, nothing to approve) in 9 API calls and 2,675 output tokens, with 30.6k input tokens written to the prompt cache and 490k read from it (mostly Claude Code's own context, re-read each turn).
- Tested commands: `flagsmith auth status`, `flagsmith project list`, `flagsmith environment list`, `flagsmith api` (read and complete), `flagsmith flag get --jq`, and `flagsmith flag update --weight`, which works with v2 feature versioning. The snapshot and `npx` verdict steps were run on 1434 (BROKEN) and 1468 (NEED_MORE_DATA) from an empty folder with no keys set.

## How Flagsmith is used

| Feature | Where |
|---|---|
| Multivariate flag `pr_model` (`opus` control, `haiku` option) | picks the model per visitor |
| Experiments with two metrics: Copy rate (occurrence, should not decrease) and Cost per generation (mean, should decrease) | 1412, 1434 (Simulation), 1468 (Production) |
| Node SDK `getExperimentFlag`, `trackEvent`, `close()` on shutdown | app, simulator and GitHub Action |
| Separate environments: Production (real visitors), Simulation (simulated users), Development (testing) | real and simulated data never mix |
| Management API: experiment detail, exposures, results and their refresh, complete, v2 feature versions | the Doctor |
| Flagsmith CLI: `project list`, `environment list`, `api`, `flag get`, `flag update --weight` | the skill |

## Run it yourself

Requirements: Node 20+ (24 used), a Flagsmith account with experiments, an Anthropic API key, and for the skill the Flagsmith CLI (`brew install Flagsmith/tap/flagsmith`, then `flagsmith login`).

1. `npm ci`, then copy `.env.example` to `.env` and fill it in. It explains each key: the Anthropic key, one Flagsmith server-side key per environment, and a Flagsmith organisation API key for the Doctor. `.env` is git-ignored.
2. In Flagsmith, create the `pr_model` flag (control value `opus`, option `haiku`), the two metrics and an experiment per environment.
3. Run the pieces:

| Command | Does | Costs |
|---|---|---|
| `npm run dev` | the app on localhost (Development environment) | about $0.02 per Opus generation |
| `npm run bank:collect` | downloads the public PR diffs | free |
| `npm run bank:run -- --max-usd 2.50` | both models on every diff, then the judge | about $1.33 for 40 diffs |
| `npm run sim -- --prefix sim1 --count 400` | simulated users into Simulation (`--break` for the broken run) | free (uses the bank) |
| `npm run doctor -- check <id> --env sim` | the verdict | free |
| `npm run doctor -- explain <id>` | plain-English explanation | about $0.02 |
| `npm run doctor -- rollout <id> --dry-run` | the rollout plan without calling anything | free |
| `npm test` / `npm run typecheck` | 231 tests | free |

Deploy: `render.yaml` is a Render Blueprint (free plan). Render asks for `ANTHROPIC_API_KEY`, the Production `FLAGSMITH_SERVER_KEY` and `SPEND_CAP_USD`; the admin key never goes to the server.

## Costs

Total Claude API spend for the whole project was about $1.51 of a $5 prepaid budget with auto-reload off: about $1.33 for the bank and judge, about $0.05 for explanations, and the rest for development and live tests. Hosting is free.

## Limits and caveats

- **Copy rate is a proxy.** A copy is an observable sign the description was useful, not proof of satisfaction: someone may copy and then rewrite it, or like it and select the text by hand.
- **Simulated users.** The Simulation results come from real model outputs and real costs, but the copy decisions come from a judge's probability, not people. Production is where real behaviour is measured.
- **The judge** is from the same model family as both arms and may share their style preferences. AI judges also tend to prefer longer answers; Haiku's outputs were slightly longer and still scored lower.
- **Sample size.** Neither experiment is large enough to show a 3-point non-inferiority. The Doctor reports that as "could not show", never as "worse".
- **Units.** Exposures and copies are counted per identity: one per browser in the app, one per simulated user.

## Repository map

| Path | What |
|---|---|
| `src/app/` | Express server, routes, limits, validation |
| `src/action/`, `action.yml` | the PR Describer as a GitHub Action |
| `.github/workflows/` | the Action on this repo's pull requests, and the daily Doctor check |
| `src/shared/` | the generation prompt, models, pricing, Flagsmith SDK and Management API clients |
| `src/bank/`, `src/sim/` | the generation bank, the judge, the simulator |
| `src/doctor/` | ModelSwitch Doctor |
| `skills/flagsmith-ship-winner/` | the agent skill |
| `data/` | the bank, simulation runs, experiment snapshots, saved explanations |
| `public/` | the web page |
| `ROLLOUT_LOG.md` | audit log of every rollout step |
| `PLAN.md` | the build plan, including the pre-registered hypothesis and threshold |
