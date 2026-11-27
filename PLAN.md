# Build plan: PR Describer + Experiment Doctor

Toggle Wars (Flagsmith hackathon). Tracks 01 + 02, and 04 if time allows.

**Deadline:** Sun Nov 29, 8:00 PM IST, which is **8:15 PM your time** (UTC+5:45). Late entries aren't accepted.
**Target:** submit by **Sun 2:30 PM your time**. That leaves about 6 hours of buffer.
**Build time:** about 15 hours over three sessions. Times below are your local time.

---

## Decisions (made now so you don't have to decide mid-build)

| What | Choice |
|---|---|
| App | PR-description generator. Paste a diff, or click "Try a sample PR", then get a description and a Copy button. |
| Stack | TypeScript everywhere. An **Express** server hosts one static HTML page and runs on **Render's free plan**, where it stays on between requests. Hosting is optional, because the rules don't ask for a live link. Also `@anthropic-ai/sdk`, the Flagsmith **Node SDK** (`@flagsmith/nodejs` 9.1.0 or newer, server only) and the Flagsmith CLI. No Flagsmith SDK runs in the browser. The app, the simulator and the Doctor are all Node. |
| Costs | Hosting is $0 on Render's free plan. Claude API: **$5 of prepaid credit with auto-reload off**, so $5 is the most you can spend. Budget: bank about $1.10, judge about $0.80, development about $0.50, and real visitors capped at $1.50 by the server. That leaves about $1 spare. Confirm in H1 that your Flagsmith account can create experiments. |
| Flag | Multivariate flag `pr_model` with variations labelled `opus` (control) and `haiku`. **Every variation needs a label, or Flagsmith doesn't count it.** |
| Models | Control: `claude-opus-5-5` ($4 / $20 per 1M tokens). Variant: `claude-haiku-5-5` ($0.10 / $0.50). Both arms use `effort: "low"` so costs are comparable. Judge: `claude-sonnet-5-5` ($2 / $10). It didn't write either arm's descriptions, so no model scores its own writing. It's from the same family as both, though, so it may share their style preferences, and the README says so. Its instructions say: "Don't reward length; score whether a developer would paste this into their PR as-is." Test with Haiku during development. |
| Hypothesis | "Switching from Opus 5.5 to Haiku 5.5 cuts cost per generation by over 90% without lowering the copy rate by more than 3 points." |
| Main metric | `copied_output` event, counted as Occurrence. It fires seconds after a generation. |
| Second metric | `generation_cost` event with `value` = USD cost from `usage` tokens, counted as Mean. |
| Environments | **Production** for real visitors and **Simulation** for scripted traffic, each running its own experiment. Real and fake data never mix, and you can say so honestly in the README. |
| Experiment | 100% rollout, 50/50 split, using the managed Flagsmith warehouse. |
| Doctor (Track 02) | A CLI tool, not an open-ended agent. Fixed code runs the checks, Claude writes the explanation, and a human approves each rollout step. |
| Skill (Track 04) | `SKILL.md` that takes a coding agent from "experiment running" to "winner rolled out", using only the Flagsmith CLI. |

### Facts from the docs that shape the build
- The Flagsmith CLI has **no experiment commands**. Read and start experiments with `flagsmith api <path>`:
  `POST api/v1/environments/<env>/experiments/<id>/start/`, `GET .../results/`, `.../results/refresh/` (once per 5 minutes).
- Re-weight a flag with `flagsmith flag update pr_model --weight haiku=<pct>`.
- **While an experiment runs, the flag is locked.** "End Experiment" in the dashboard unlocks it. No end endpoint is documented, so check Swagger in H1.
- Flagsmith reports results only once each arm has at least 50 identities and at least 5 conversions. Its sample-ratio check needs at least 100 identities.
- `getExperimentFlag(flag, identity)` records the exposure the moment it runs, so call it where the user actually gets the variant: in the generate route. `getIdentityFlags` evaluates the flag without recording an exposure.
- SDK events are sent in batches every 10 seconds. **Call `await flagsmith.close()` before a script or server stops**, or buffered events are lost.
- The Node SDK uses the environment's server-side key, which is secret. Keep it in env vars only.
- Use the same identity for flag evaluation and events. Experimentation is in beta, and only the "Run an experiment" docs page covers these SDK methods.

---

## Session 1: Fri Nov 27, 4:00 PM to 9:00 PM (5 h)

| Time | Build | Done when |
|---|---|---|
| **H1** 4–5 PM | **Setup and checks.** Create a Flagsmith project with Production and Simulation environments. `brew install Flagsmith/tap/flagsmith`, then `flagsmith login`. Create `pr_model` with its labelled variations. Open Swagger (`api.flagsmith.com/api/v1/docs`) and note the results JSON shape, whether an end endpoint exists, and whether sample-ratio data is included. Install `@flagsmith/nodejs@^9.1.0` (the older `flagsmith-nodejs` package has no experiment methods) and send one `getExperimentFlag` and one `trackEvent` from a scratch script. Create a GitHub repo and deploy an Express "hello" to Render (free plan). Get an Anthropic API key. | `flagsmith flag get pr_model` works. The scratch script's event shows up in Flagsmith. Notes on the three Swagger questions are written down. |
| **H2** 5–6 PM | **Core app.** Express serves one HTML page with a textarea, a "Try a sample PR" button, a Generate button and a Copy button, plus a few lines of plain JavaScript. `POST /api/generate` calls Claude with the model it's given and returns `{text, usd}` computed from `usage`. | Both models produce a description locally. |
| **H3** 6–7 PM | **Flagsmith wiring, all on the server.** The browser keeps an anonymous UUID in localStorage and sends it with each request. `/api/generate` calls `getExperimentFlag('pr_model', identity)` to pick the model, which also records the exposure. After the Claude call it sends `trackEvent('generation_cost', {identifier, value: usd})`. A small `POST /api/track` route sends `copied_output` when the user clicks Copy. Create one Flagsmith client when the server starts and share it across routes. On `SIGTERM`, call `await flagsmith.close()` so the last batch is sent before the host stops the server. In **both** environments, create the two metrics and the experiment with the hypothesis text, then start it. | Exposure, copy and cost events from your own browser appear in Production. |
| **H4** 7–8 PM | **Ship and share.** Clean up the UI just enough to deploy. Add a per-IP rate limit, a maximum diff size and a total spend cap of $1.50 (after that the page says "demo limit reached") so strangers can't burn your API credit. Test end to end on the live URL. Post the link in the hackathon Discord and a dev community or two. Real traffic is a bonus, not a dependency. | The live URL works and events land in Production. |
| **H5** 8–9 PM | **Generation bank.** A script pulls about 40 public PR diffs with `gh api` (skip any over a size limit rather than cutting them), runs both models on each, and records the output and real cost. A judge pass sends each output to Sonnet 5.5 **without saying which model wrote it** and gets back a 1–5 score with a copy probability. Saves everything to `bank.json`. The script prints a running total and stops at `--max-usd 2.50`. Check the spend after the first 10 diffs. If it's running high, switch to the Batch API, which costs half. | `bank.json` has about 40 diffs × 2 arms, each with cost and judge score. |

Sleep.

---

## Session 2: Sat Nov 28, 10:00 AM to 5:00 PM (6 h, lunch 1–2)

| Time | Build | Done when |
|---|---|---|
| **H6** 10–11 AM | **Simulator** (Simulation environment), a Node script using the same SDK as the app. It creates 400 identities (`sim_0001`…). For each one it calls `getExperimentFlag('pr_model', id)`, picks a random diff from the bank and uses that arm's output. It sends `copied_output` with the judge's copy probability and `generation_cost` with the recorded real cost, then calls `await flagsmith.close()` at the end. Add `--break`: evaluate with `getIdentityFlags` instead, and skip `trackExposureEvent` for 30% of `haiku` users to create a traffic-split mismatch on purpose. | Results show in the Flagsmith dashboard for a clean run. Keep a second experiment, or a re-run, for the broken case. |
| **H7** 11 AM–12 PM | **`doctor check`.** Refresh, then fetch results with `flagsmith api`. Fixed rules give one verdict: `BROKEN` (sample-ratio warning), `NEED_MORE_DATA` (below 50 per arm or 5 conversions, with how many more are needed), `SHIP_VARIANT` (the 95% interval's lower bound on copy-rate change is above −3 points **and** mean cost is lower), or `KEEP_CONTROL`. Prints 5 lines plus `--json`. | Correct verdicts on the clean run and the broken run. |
| **H8** 12–1 PM | **`doctor explain`.** One Claude call (Opus 5.5) with the short JSON returns a plain-English diagnosis: what was tested, the result, how sure it is, caveats and a recommendation. No agent loop is needed. | It reads like something you'd paste into a PR. |
| **H9** 2–3 PM | **`doctor rollout`.** Ending the experiment uses the API if Swagger showed an end endpoint. Otherwise the tool asks you to click End in the dashboard and type `yes`, and that click is the approval. Then it moves in stages: `--weight haiku=10`, then 50, then 100. Before each step it asks for approval, shows `flag get`, and prints the rollback command (`--weight haiku=0`). It also appends every action to `ROLLOUT_LOG.md`. | A full staged rollout completes on Simulation. |
| **H10** 3–4 PM | **End-to-end dry run.** Broken sim → Doctor says "don't ship, traffic split is off". Clean sim → "ship Haiku" → explain → approved staged rollout. Fix whatever breaks. | The full demo path works twice in a row. |
| **H11** 4–5 PM | **Track 04 skill.** `skills/flagsmith-ship-winner/SKILL.md` with `name` and `description` frontmatter. Steps use only CLI commands: read results with `flagsmith api` plus a `jq` filter so the agent sees about 10 lines, not the full JSON. Then check, end (with a human gate), re-weight in stages, and keep a log. Safety rules: never change Production without an explicit yes, and always print the rollback. Run it once in Claude Code on Simulation and **record the token count**. | One complete skill run with the token count noted. |

---

## Session 3: Sun Nov 29, 10:00 AM to 2:30 PM (4 h), then buffer

| Time | Build | Done when |
|---|---|---|
| **H12** 10–11 AM | **Run the Doctor on Production.** Real traffic will likely be below Flagsmith's minimums, so the Doctor should say `NEED_MORE_DATA` with a number. That's a useful demo moment, not a failure. Screenshot both environments. | Screenshots taken. |
| **H13** 11 AM–12 PM | **README.** Covers the problem, hypothesis, setup steps (env vars, `flagsmith login`, deploy), how Flagsmith is used (flag, experiment, metrics, CLI, API), results with screenshots, cost numbers, and **how the simulation works**: real outputs and real costs, simulated users, and a judge that doesn't know which model wrote what and didn't write either arm's descriptions. Add two caveats: the judge is from the same model family as both arms, and AI judges tend to prefer longer answers. | A stranger could set it up from the README alone. |
| **H14** 12–1:30 PM | **Demo video, 3–4 min.** Problem (AI cost vs quality) → the app → flag and experiment in Flagsmith → results → Doctor catches the broken experiment → clean run → explanation → approve → staged rollout → skill run with token count. | Uploaded and the link works. |
| **H15** 1:30–2:30 PM | **Submit.** Public repo, README and video link. Every team member registered on WeMakeDevs. Enter Tracks 01, 02 and 04. Star Flagsmith on GitHub for the AirPods draw. | Submission confirmed. |
| 2:30–8:15 PM | **Buffer.** Don't start new features. | — |

---

## If you fall behind, cut in this order
1. Sharing for real traffic and the Production experiment. The Simulation environment carries the demo.
2. The Track 04 skill.
3. The judge. Use fixed copy rates in the simulator and say so in the README.
4. Staged rollout. Use a single approved switch to 100%.

Never cut: the flag, the experiment with both metrics, `doctor check`, the human approval step, the README and the video.

## Risks to clear in H1 (each has a fallback)
| Risk | Fallback |
|---|---|
| No end-experiment API | The dashboard click is the human approval step. |
| Results JSON has no sample-ratio data | Fetch exposures per arm and run a chi-square test in `doctor check`. |
| The host restarts or sleeps (Render's free tier sleeps when idle) and buffered events are lost | The `SIGTERM` hook sends the last batch. In H3, restart the server once and check the events still arrive. |
| `--weight` behaves unexpectedly on a multivariate flag | Use `flagsmith api` to set `multivariate_feature_state_values` / `percentage_allocation` directly. |
| Flagsmith can't mark "lower is better" for the cost metric | The Doctor reads the cost direction itself and doesn't rely on "chance to beat control" for cost. |
