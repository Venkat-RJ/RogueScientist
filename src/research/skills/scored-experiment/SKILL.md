---
name: scored-experiment
description: Run and independently verify a scored experiment in Rogue Scientist, including comparison and coverage.
---
## Scored experiments

Compare candidates to a measured baseline on the same data and metric. Keep the original baseline even when a later trial uses a better job for comparison. Use Rogue Scientist Compute within the person's limits.

A separate checker must recompute the score from the exact staged candidate. If several distinct files are staged, include `subjectFile` naming the one read. An exit code alone proves nothing. On failure print the reason and exit unsuccessfully.

Write a JSON line to `ROGUESCIENTIST_METRICS_FILE` in the checker. For countable tasks include coverage in that row.

    {"scoreKind":"verified_local","subjectJob":"<candidate job>","score":0.25,"coverage":{"accepted":7,"total":10,"fallback":3,"unit":"cases"}}

Replace examples with measurements. Count distinct accepted cases and actual fallbacks separately. Get the total from the task. Omit unknown counts.
Attach with `roguescientist research verify SUBJECT_JOB CHECKER_JOB`. For verified scores use only the receipt's full precision value after required coverage passes. Report the measured scope, score direction and any failures.
