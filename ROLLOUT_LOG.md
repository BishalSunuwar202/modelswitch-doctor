# Rollout log

Every `npm run doctor -- rollout` action, approval and result, appended by `src/doctor/log.ts`.

| Time (UTC) | Env | Experiment | Step | Action | Approval | Result |
|---|---|---|---|---|---|---|
| 2026-11-27T14:02:08.655Z | simulation | 1412 | plan | rollout | none | nothing to do: Experiment 1412 is already completed (rollout_decision=control). |
| 2026-11-27T14:02:10.905Z | simulation | 1434 | plan | rollout | none | refused: Verdict is BROKEN: Data logged under unknown variant key "opus" (196 exposures, 57.8%); only "control" and "haiku" are valid. Flagsmith's own inference is null for every metric. Fix the exposure logging and rerun the experiment. Rollout refuses this verdict, and --override can't unlock it. |
| 2026-11-27T14:02:13.979Z | simulation | 1412 | plan | ship path against verdict KEEP_CONTROL | override: demo | proceeding to approvals |
| 2026-11-27T14:02:13.982Z | simulation | 1412 | 1/3 | set haiku weight to 10% | none (stdin is not a TTY) | refused, nothing called |
| 2026-11-27T14:02:28.521Z | simulation | 1412 | plan | ship path against verdict KEEP_CONTROL | override: demo of the ship path | dry-run |
| 2026-11-27T14:02:28.524Z | simulation | 1412 | 1/3 | set haiku weight to 10% | dry-run | not called (dry run). Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T14:02:28.525Z | simulation | 1412 | 2/3 | set haiku weight to 50% | dry-run | not called (dry run). Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T14:02:28.526Z | simulation | 1412 | 3/3 | set haiku weight to 100% | dry-run | not called (dry run). Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T14:02:30.366Z | simulation | 1434 | plan | rollout | none | refused: Verdict is BROKEN: Data logged under unknown variant key "opus" (196 exposures, 57.8%); only "control" and "haiku" are valid. Flagsmith's own inference is null for every metric. Fix the exposure logging and rerun the experiment. Rollout refuses this verdict, and --override can't unlock it. |
| 2026-11-27T14:02:32.145Z | simulation | 1412 | plan | rollout | none | nothing to do: The variant weight is already 0%. |
| 2026-11-27T16:06:58.506Z | simulation | 1412 | plan | ship path against verdict KEEP_CONTROL | override: demo of the ship path | proceeding to approvals |
| 2026-11-27T16:07:11.857Z | simulation | 1412 | 1/3 | set haiku weight to 10% | human typed yes | published; verified haiku at 10%. Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T16:07:34.551Z | simulation | 1412 | 2/3 | set haiku weight to 50% | human typed yes | published; verified haiku at 50%. Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T16:07:37.939Z | simulation | 1412 | 3/3 | set haiku weight to 100% | declined (typed "eys") | stopped, nothing called |
| 2026-11-27T16:07:53.805Z | simulation | 1412 | plan | ship path against verdict KEEP_CONTROL | override: demo of the ship path | proceeding to approvals |
| 2026-11-27T16:07:58.958Z | simulation | 1412 | 1/1 | set haiku weight to 100% | human typed yes | published; verified haiku at 100%. Flagsmith records rollout_decision=control because the ramp happens after the experiment ends. |
| 2026-11-27T16:10:45.835Z | simulation | 1412 | 1/1 | set haiku weight to 0% | human typed yes | published; verified haiku at 0%. |
