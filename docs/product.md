# Product specification

What Rogue Scientist is, who it is for, what it does today, and how to tell
whether it works. For the mission and core principles, see
[philosophy.md](philosophy.md). For how the code is laid out, see
[architecture.md](architecture.md).

Last brought up to date on 2026-12-17.

## In one paragraph

Rogue Scientist is a multi-LLM, multi-compute AI research lab in a terminal. A
person opens a project, chooses a model, and says what they want in one
sentence. That model leads. It writes down what is to be reached and how it is
measured, measures a baseline, inspects the connected compute, and brings in
other models as sub agents on independent research paths. Each path explores
on its own, runs experiments on its allotted compute, and records attempts in
the shared score ledger. The lead reads what paths discovered apart, verifies
results, combines findings, reallocates compute, and launches new paths. The
person watches all of it in one window: the lead conversation on the left,
compute, sub agents, and spend in the middle, and the Board and Ideas on the
right, plus dedicated Analytics and Prior work views.

## Who it is for

One person doing iterative research toward a measurable objective: a Kaggle
competition, an optimization or packing problem, a model to train, or a
scientific question with an objective metric. They already have several AI
subscriptions (ChatGPT via Codex, Claude via Claude Code, Gemini via
Antigravity, Grok, free models via OpenRouter) and several machines (their own
Mac, Kaggle, Google Colab, Hugging Face prepaid credit), and want all of them
working on the same problem at once.

## The problem it solves

1. **Single-agent research is slow.** One agent tries one idea at a time while
   most local cores, free cloud GPUs, and other AI subscriptions sit idle.
2. **One model rarely recognizes when it is stuck.** It keeps polishing small
   variations of its first idea instead of stepping into a new basin. Another
   model thinks differently.
3. **Long runs are opaque in chat.** Scrolling transcripts hide whether the
   score is moving, whether 200 attempts were 200 tweaks of one method or 10
   distinct approaches, and which machine is idle.
4. **Compute goes unused.** Connected free machines sit empty because nothing
   tracks shares, running jobs, and utilization together.

## What it does

### Conversations with any model

- Signed-in CLIs (Codex, Claude Code, Antigravity, Grok) and hosted endpoints
  (OpenAI, Anthropic, OpenRouter, NVIDIA, Google, Z.ai, Groq, Hugging Face)
  run through one event stream and tool loop.
- Histories of other local agents are read only and can be viewed or handed
  off explicitly.
- `/steer TEXT` sends live input to an agent mid-turn.
- On macOS, agent commands, searches, and local jobs run inside a filesystem
  write fence (`sandbox`), and live runs execute a pinned copy of Rogue
  Scientist's code so checkout edits do not disturb active agents.

### Laboratory mode

Switched on per tab (`Ctrl+G` `o`). Three columns from the first message,
plus top-bar tabs for **Analytics** and **Prior work**:

| Surface | Holds |
|---|---|
| Left column | The lead conversation, whole and always shown |
| Middle column | Compute (machines, bars, active and recent jobs), Sub agents (research paths tree), and Spent (time, tokens, compute, cost) |
| Right column | The Board (brief, score chart, attempts) and Ideas (waiting directions from outside views or the lead) |
| Analytics tab | The exploration space map, approaches, how the best was reached, score distribution, novelty, Information yield, and Model territory |
| Prior work tab | Web searches, opened pages, cited sources, and literature surveys kept in `.roguescientist-research/prior-work/` |

### The order of research

Before the lead may start research paths, three structural preconditions hold:

1. A **brief** on the Board (objective, problem, measure, baseline).
2. A measured **baseline** row in `roguescientist-score.jsonl`.
3. A look at the connected **compute**.

Requests before those are refused with the missing step named. Beyond that
order, literature surveys (`roguescientist survey`) and outside views
(`roguescientist think`) are the lead's judgment, not mandatory gates.

### Research paths

- A path is a sub agent on a model the lead chose, with a short name and a
  task. It holds no machine until it has work ready to run; then it asks the
  compute manager, another agent, which gives machines for that piece of work.
  No more of its jobs run on this computer at once than the cores it was given.
- Paths run in parallel, stay free to choose their own approach, announce each
  idea (`roguescientist ideas "..."`) while seeing what other paths are trying,
  and run multi-variant experiments together (`roguescientist compute batch`)
  with zero-token waits (`wait_for_job`).
- Every path has a 60-minute budget (unless the lead gives it less or ends it
  sooner with `roguescientist path end`). Within its hour, a path continues
  after each report while the goal is open, and survives a window restart with
  its remaining active minutes intact.
- Reports stay in the record (`roguescientist paths`, `roguescientist path NAME`)
  rather than waking the lead on every update.

### The lead beside its paths

- While paths work, nothing asks the lead to go on. A turn of the lead begins
  only when action is needed: a path ended or failed; a
  real gain moved the best score; or the best score stood still long enough
  for a plateau check (which can also consult other models kept for thinking).
- `/goal TEXT` keeps the lead working until reached (with no time cap unless
  the person sets one). Ending a goal stops its sub agents and their jobs.

### Compute and verification

- Runs jobs across the local Mac, Kaggle, Google Colab, and Hugging Face
  prepaid credit, enforced against each path's allotted share.
- Detached workers outlive the window; quitting asks whether to stop running
  jobs or let them continue.
- Score rows carry provenance (`roguescientist score add`), separate own work
  from `origin: "outside"` results, support retractions (`--retracts N`), and
  can be verified by an independent judge or competition checker before a
  submission is sent from the Inbox.

## Commands agents use

| Command | What it does |
|---|---|
| `roguescientist goal` | Best score, open goal, and how each path stands; jobs and idle machines only where no compute manager gives the machines out |
| `roguescientist score add` | Append one validated, locked row (or retraction) to `roguescientist-score.jsonl` |
| `roguescientist ideas ["..."]` | Announce an idea and see active paths and close prior attempts |
| `roguescientist paths`, `path NAME`, `path end` | Inspect path reports or end a path early |
| `roguescientist lines` | Lines of work and exploration-space summary in text |
| `roguescientist directions` | View, take up, answer, or set aside ideas from outside views |
| `roguescientist think [AGENT "q"]` | List thinker models or ask one for an independent view |
| `roguescientist survey ["focus"]` | Start or check a literature survey of prior work |
| `roguescientist spent` | Time, tokens, compute, and estimated cost spent on the run |
| `roguescientist compute resources\|now\|shares\|allot\|ask\|submit\|batch\|wait\|logs` | Inspect machines, manage shares, and run or monitor compute jobs |
| `roguescientist research ...` | Fetch competition datasets, verify results, and stage submissions for Inbox approval |

## How to tell whether it works

Measured on real runs with real agents, never on unit tests alone:

| Measure | Why |
|---|---|
| Time to reach a stronger verified score | The primary measure |
| Own-work progress vs outside merges | Whether discovery is genuine rather than copying public files |
| Exploration diversity (approaches, novelty, model territory) | Whether distributed models actually explore different basins |
| Compute utilization across connected machines | Whether local cores and free cloud compute stay productive |
| Prompt-cache hit rate and plan usage | Whether long-horizon runs fit normal personal subscriptions |

## Limits

- Free compute and existing subscriptions only (no silent paid API calls, no
  new accounts).
- Other tools' session histories are read only.
- One-hour budget per research path; no default cap on a lead's goal.
- Terminal program (macOS / Ghostty primary target).

## Open work

Legitimate faults, real-run behavioral findings, ideas, and fixes awaiting live
verification are tracked on
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

## Words

| Word | Meaning |
|---|---|
| Lead | The model the person talks to; directs the research |
| Sub agent | Another model brought in by the lead |
| Research path | One sub agent's independent line of work, with a name and compute share |
| Idea | One line announced before a path runs an experiment |
| Experiment | One compute job (or batch) on a machine |
| Attempt | One row in `roguescientist-score.jsonl` |
| Share | The machines and cores allotted to a path |
| Compute manager | The agent that gives each path its share and moves shares as the work needs |
| Brief | Objective, problem, measure, and baseline on the Board |
| Goal | What keeps the lead working until reached or ended |
