---
name: scored-experiment
description: Run and independently verify a scored experiment in Rogue Scientist, including comparison and coverage.
---

Identify the metric, its direction, the evaluation population and the user's compute constraints. Choose the approach yourself. The machines are yours to use, inside what the user allowed: `roguescientist compute resources` says what each connected machine has, what it costs and which are yours to start, and a job names its machine with `--runtime`. Say `--minutes` for about how long a job runs and `--needs gpu` when it needs one. Compute is allotted by the agent leading the research: it knows what there is and what is free, gives each path it starts a share (the machines that path may use), and changes a share when a path asks for other or more (`roguescientist compute ask`, `roguescientist compute allot`). A path's jobs run on the machines of its share, and which job goes to which of them is chosen when that job is started. Use a helper when its contribution warrants the time. Record the model choice and the reason for the machine with a scored trial decision.

Measure a reproducible baseline. Write its measured value once in the experiment’s score ledger. Later attempts inherit it when they omit `baseline`. In a trial decision, use the job you are trying to improve as that trial’s comparison. For example, if the experiment starts at 30 and a candidate scores 26, the next trial can compare against the 26 job while the full-run chart still measures progress from 30.

Waiting is what research costs. Candidates that do not need each other’s result can run at the same time: submit them without waiting in between, wait for all of them at once (`wait ID ID ...`) and compare them together. How many to start together is yours to decide each time, from what each candidate needs and from what the computer is doing then: every submit says what it is doing, and so does `roguescientist compute now`. Run one at a time when a candidate builds on the result of the one before.

Run candidates through Rogue Scientist Compute, retaining unsuccessful attempts. A separate checker must read the exact staged output and recompute the score. Stage the one file the checker reads. If it stages several files of the candidate that differ, add `"subjectFile":"<name of the file it read>"` to its metrics row: without it nothing is verified. A successful process exit alone is insufficient. On a failed check, print the concrete reason and exit unsuccessfully.

For a task with countable cases, have the checker count the distinct accepted cases from the staged candidate. Obtain the total from the task definition. Count any cases receiving a default or fallback separately. Include the measured counts in the same metrics row as the verified score:

    {"scoreKind":"verified_local","subjectJob":"<candidate job>","score":0.25,"coverage":{"accepted":7,"total":10,"fallback":3,"unit":"cases"}}

Replace example values and the unit with the actual measurements. Use zero fallback only when measured. Leave unavailable counts unknown. Attach the checker using Rogue Scientist's research verify command. Report what failed, what was verified, the score direction and the measured scope. Distinguish local checks from external submissions. If blocked, identify the attempted action and concrete failure.

For a verified-score chart, append a finite `score` to `roguescientist-score.jsonl` only after the checker accepts the candidate under the experiment’s coverage requirement. Copy the score from its receipt at full precision. If the check fails, record the attempt and checker error using Rogue Scientist’s failed-score value `NaN`. Keep estimates or fallback values in separately named diagnostic fields. If an ineligible score was already appended, preserve the original row and append `{"retracts": N, "note": "reason and checker job ID"}`, where N is its one-based row number.
