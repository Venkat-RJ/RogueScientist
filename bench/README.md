# Benchmarks

Current benchmark runs measure Rogue Scientist’s own tool loop against a selected model. The December 4 results below measured the retired Codex CLI integration.

The tasks come from Terminal-Bench 2.0 and are run by
[Harbor](https://www.tbench.ai/news/harbor-index). Each task runs in its own
Docker container; a hidden test decides pass or fail.

## Setup (once)

```sh
uv tool install harbor
open -a Docker                     # the Docker engine must be running
```

## What has been run

| Run | Result | Cost |
|---|---|---|
| Harbor's oracle on `fix-git` | 1 of 1 passed: Docker, dataset and verifier work | none |
| Rogue Scientist adapter with the scripted stand-in (`inner=sim`) on `fix-git` | Rogue Scientist installed in the Linux container, received the task, ran, and its logs were collected. Scored 0, as expected: the stand-in does no work | none |
| Rogue Scientist with Codex, all 89 tasks, one attempt each (4 December 2026) | 59 passed, 28 failed, 2 never started: 66.3% of 89. Details below | ChatGPT plan usage |
| The 2 tasks that never started, run the next day after the setup fix (job `roguescientist-codex-rerun-qemu`, commit `45376db`) | 2 of 2 passed. With them, 61 of 89 tasks passed on their one attempt: 68.5% | ChatGPT plan usage |

### The full run with Codex

Rogue Scientist drove Codex (`inner=codex`, signed in with a ChatGPT sign-in file) with
Codex's own default model and effort, which the transcripts name as
`gpt-6.2-sol`. The standing instruction for unattended runs was on. Each task
ran once.

| | Tasks |
|---|---|
| Passed | 59 |
| Failed | 28 |
| Never started | 2 |
| Total | 89 |

That is 66.3% of all 89 tasks, and 67.8% of the 87 in which the agent ran.

What the number does and does not cover:

- It was made in three jobs on one evening. 78 tasks ran from a snapshot of
  commit `cb0462b` (`bench/run.sh`). The first 11 ran a little earlier from
  the working tree of that evening, before the snapshot script existed, so
  their exact commit is not recorded. 10 of those 11 passed.
- The 2 that never started are `qemu-alpine-ssh` and `qemu-startup`. Their
  image is Debian 11, which is past its end of life: its package index names
  security updates that the mirror no longer holds, so `apt-get install`
  failed before Rogue Scientist was installed. Any agent that installs packages there
  fails the same way today. The adapter has since learned to get round it (see
  "How the adapter works").
- Those two were then run as a job of their own, `roguescientist-codex-rerun-qemu`,
  the next day from commit `45376db`: both passed. That makes 61 of 89
  (68.5%) with one real attempt for every task. It is not the same thing as
  one run of 89: the two ran from a later commit, with the adapter changes
  described below, and in a container without `git`, which could not be
  installed there. Quote 59 of 89 for the run as it happened and 61 of 89 for
  every task attempted once, and say which.
- Of the 28 that failed, one hit the task's time limit (`make-doom-for-mips`)
  and in one the model declined the task (`vulnerable-secret`). The other 26
  ran to their end and the hidden test did not pass.
- One attempt per task. Scores move by a few points from run to run, so this
  is one sample, not an average.
- There is no run of Codex alone on the same evening to compare with, so this
  number says what Rogue Scientist with Codex scored, not what Rogue Scientist costs or adds.

## Commands

Run them from a scratch directory; results go where `-o` points.

```sh
export PYTHONPATH=/path/to/your/checkout/bench/harbor

# 1. environment check, no model
harbor run -d terminal-bench@2.0 -a oracle -i fix-git -o ./jobs -y

# 2. plumbing check, no model
harbor run -d terminal-bench@2.0 --agent roguescientist_harbor:RogueScientistAgent --ak inner=sim -i fix-git -o ./jobs -y

# 3. one real task using a provider key from bench.env
harbor run -d terminal-bench@2.0 --agent roguescientist_harbor:RogueScientistAgent --ak inner=anthropic \
  --env-file ./bench.env -i fix-git -o ./jobs -y
```

Choose `inner=openai`, `inner=anthropic` or `inner=openrouter` and pass the corresponding API key to Harbor. Use `inner=sim` for a plumbing check. Rogue Scientist runs the tools in the task container.

## Watching a run

```sh
bun bench/watch.ts                                 # the newest Rogue Scientist job: score so far, and what each running task's agent is doing
bun bench/watch.ts /tmp/harbor-jobs <job> [<job> ...]  # a job you name, or several added up as one run
harbor view /tmp/harbor-jobs                       # Harbor's own browser view of finished trials
```

With no job named, `watch.ts` shows one job: the newest in the jobs directory
(`/tmp/harbor-jobs` unless you give another) whose own name contains `roguescientist`.
It says how many other jobs are there and does not add them in. A run made in
several jobs, for example a slice first and the rest later, is added up by
naming the jobs. A task that ran in more than one of them counts once, as the
newest of those jobs had it, and the view says how many earlier trials it left
out.

A task counts as passed or failed by its reward, as it does in Harbor's own
score. If the agent also hit an exception, such as its time limit, the name of
the exception is shown beside the task. A task is counted as an error only
when an exception left it with no reward, or with a reward Harbor marks as not
valid.

## How the adapter works

The adapter installs Bun and Rogue Scientist in the task container and runs the headless launcher. It collects the JSON transcript and stderr. The session database stays in the container. The optional unattended instruction is shared by all tasks. The historical external-agent results above have not been reproduced with the current harness.
