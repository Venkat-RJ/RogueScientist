# Product specification

What Rogue Scientist is, who it is for, what it has to do, and how to tell
whether it does. For why it was started and the principles it keeps, see
[philosophy.md](philosophy.md). How the code is laid out is in
[architecture.md](architecture.md).

Last brought up to date on 2026-12-17.

## In one paragraph

Rogue Scientist is a research agent that runs in a terminal. A person opens a project,
chooses a model and says what they want in one sentence. That model leads. It
writes down what is to be reached and how it is measured, measures a
baseline, looks at the compute that is connected, and then brings in other
models as sub agents. Each sub agent explores on its own, runs its
experiments on the compute it was given, and reports. The lead keeps what
holds, combines what the paths found apart, moves compute, and brings in
further models. The person watches all of it on one screen: the conversation
on the left, compute and sub agents in the middle, the Board with the score
on the right.

## Who it is for

One person doing research toward a number: a Kaggle competition, a packing
problem, a model to train, a scientific question with a measure. They have
several AI subscriptions (ChatGPT through Codex, Claude through Claude Code,
Gemini through Antigravity, free models through OpenRouter) and several
places to compute (their own computer, Kaggle, the free Colab machine,
Hugging Face credit). Today they use these one at a time, by hand.

## The problem it solves

1. **Research with one agent is slow.** One agent tries one thing after
   another while the computer stands nearly idle. In one run 50 jobs ran one
   after another at 13% CPU: 68% of the gap to the goal closed in the first
   10 minutes, and 1.8% more in the next 2 hours 25 minutes.
2. **One agent rarely says it is stuck.** It keeps polishing its own idea.
   Another model has other ideas.
3. **There is nothing to watch.** A research run in a chat window is text.
   The person cannot see how the score moves, what was tried, or who is
   doing what.
4. **Compute goes unused.** Free machines the person has connected run
   nothing, because no one sees the whole picture.

## The dream

The whole soul of this: a pure research agent. One
that knows when it is not making progress and calls other models, lets them
take over and continue improving. A swarm that grows: fast, light models
first, several side by side, and stronger models once there are results to
build on. Independent experiments at the same time, so that it learns fast
and evolves fast. Compute planned and well used. Runs that go on for hours
without the person, with everything in plain sight when they look.

The worry about systems of this kind is the time they take
to reach the objective. That is the measure everything here is held to.

## What it does

### Conversations with any model

- Agents signed in on the computer are found and used through their own
  programs: Codex, Claude Code, Antigravity. Models are also reached through
  an OpenAI or Anthropic key, OpenRouter sign-in, or a configured endpoint.
- Every agent runs in the same tool loop, with the same permission modes.
- Histories of Codex, Claude Code and other agents are listed and can be
  continued. They are read and never rewritten.
- `/steer TEXT` says something to an agent in the middle of its turn.

### Laboratory mode

Switched on per tab (`Ctrl+G` `o`). The screen has three columns from the
first message, before any sub agent exists:

| Column | Holds |
|---|---|
| Left | The conversation with the lead, whole and always shown |
| Middle | Compute on top, Sub agents under it |
| Right | The Board: brief, score by attempt, attempts, charts |

### The order of research

1. The lead writes a **brief**: the goal, the problem, how it is measured.
   It is on the Board from the first message, with "pending" for what has no
   value yet.
2. The lead measures a **baseline**, which goes to the score file
   (`roguescientist-score.jsonl`).
3. The lead looks at the **compute** that is connected.
4. Only then can it start **research paths**. A request that comes too
   early is refused, and the refusal names what is missing.

### Research paths

- A path is a sub agent on a model the lead chose, with a name, a task and a
  share of the compute. Paths run at the same time.
- The path's task states the question, how to measure a result and any
  restrictions. The sub agent finds its own approach and compares what it
  learns with where it started.
- Before a path runs an idea it says it in a line (`roguescientist ideas "..."`). It
  is shown what the other paths are on and what is close to its idea. It
  stays free to choose.
- The experiments of one idea start together and come back as one table
  (`roguescientist compute batch`).
- A path has an hour, and Rogue Scientist ends it then. Within its time it goes on
  after each report while the goal is open. What it reports is kept in the
  record and sent to nobody: the lead reads it when it chooses (`roguescientist
  paths`, `roguescientist path NAME`).
- A path can bring in sub agents of its own, inside its share.

### The lead beside its paths

- The result of a request for paths says what started and what is left
  unused: models with no path, compute given to none, and what an agent's
  service said of too many requests.
- While paths are at work nothing asks the lead to go on. A turn of the lead
  begins only when there is something for it to do: a path that ended (with
  one account of what it did), failed or asks for compute, a real gain of
  the best score, or a best score that has hardly moved for long.
- What asks nothing of the lead is kept and said with the next thing that
  does: that its paths started (where nothing was left unused), and compute
  given to a path that stands unused.
- `/goal TEXT` keeps the lead at work until the goal is reached. A goal has
  no time limit unless the person names one.

### Compute

- This computer, Kaggle, the free Colab machine, Hugging Face Jobs paid from
  prepaid credit.
- The lead allots each path a share (`compute="local:6 kaggle"` on the
  request, `roguescientist compute allot` later). A job outside a path's share is
  refused. A path asks for more with `roguescientist compute ask`.
- Agents start jobs by themselves only where nothing beyond the free amount
  can be spent.
- The Compute pane says each machine's state in words, with CPU and memory
  bars for this computer.

### The Board

- The brief card, always at the top.
- The score by attempt: a dot for every attempt, a star where one became the
  best.
- Every attempt with what it tried, newest first.
- Charts are pictures: real pixels in Ghostty, half blocks elsewhere.

### The Sub agents pane

The paths at work as a tree under the lead. A path is two lines: what it is
doing now in words, then its idea, its finished experiments and how much of
its compute is in use. A click opens it: its ideas newest first, the
experiments of an idea, its last report, and a way into its conversation.

## What agents can ask Rogue Scientist

| Command | What it answers |
|---|---|
| `roguescientist goal` | How the goal stands: best score, jobs, idle machines, each sub agent |
| `roguescientist ideas ["an idea"]` | Notes an idea, shows what the others are on |
| `roguescientist compute now` | How busy this computer is |
| `roguescientist compute resources` | Every machine that is connected |
| `roguescientist compute submit`, `batch`, `wait`, `logs` | Run experiments and read them |
| `roguescientist compute shares`, `allot`, `ask` | Who has which compute |
| `roguescientist path end NAME "why"` | The lead ends a path |

## How to tell whether it works

Measured on a real run with real agents, never on tests alone.

| Measure | Why |
|---|---|
| Time to reach a score | The first concern |
| Experiments finished per minute | Whether the work is wide |
| Share of experiments run by the paths | Whether the lead leads or explores alone |
| Compute time used against time passed | Whether what is connected is used |
| Time from a path's failure to the lead hearing of it | Whether the swarm is refilled |
| Share of the person's plan a run uses, and the share of what is sent that the service reads from its cache | Whether a person on a normal plan can run it at all |

On 2026-12-08, the same task (Squares in Squares, from one sentence), first
12 minutes, before and after the flow of that day was built:

| | Before | After |
|---|---|---|
| Experiments | 17 | 42 |
| Run by the lead itself | 11 | 8 |
| Compute time used | 140 s | 560 s |
| A failed path heard by the lead | after 2 min 15 s | after 5 s |
| Best score at 12 minutes | 23.40 | 24.29 |

The work became wider and the lead led. The score did not come sooner, on
one run each. Time to reach a score is still the open measure.

In the first 3.4 hours measured on December 9, 2,040 GPT replies through
Codex carried about 263 million input tokens, with none read from cache.
After the run restarted with one Codex thread per conversation, 98% of the
17.5 million input tokens in the first 210 replies were read from cache.
The weekly allowance usage stayed at 44% in the 35 minutes measured after
that restart. [Cache measurements](testing.md#what-codex-reads-from-its-cache-december-9)

Over the longer Squares run, about 94% of the recorded gain came from three
rows described as merges of published layouts. The layouts were not
independently checked for that attribution. The run does not establish
faster time to a score.

## Limits

- Free compute only. No purchases, no new accounts.
- The person's own agent data is read only.
- A research path has an hour. A lead's goal has a time limit when the
  person gives it one. [What ends a goal](research.md#what-ends-a-goal)
- Rogue Scientist stays a terminal program.

## Not there yet

Open faults, research-behavior gaps, and changes awaiting a live run are
tracked in [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).
In short: the score reached is still behind published results on hard
benchmarks; a result from outside is told from one made here only where its
row says so; and nothing yet draws which idea grew from which.

## Words

| Word | Meaning |
|---|---|
| Lead | The model the person talks to. It directs the research |
| Sub agent | Another model the lead brought in |
| Research path | A sub agent's line of work, with a name and a share of compute |
| Idea | What a path says it is about to try |
| Experiment | One job on a machine |
| Attempt | A row of the score file: a result that counts on the Board |
| Share | The compute a path may use |
| Brief | Goal, problem, measure, baseline: the card at the top of the Board |
| Goal | What the lead is kept at work for |
