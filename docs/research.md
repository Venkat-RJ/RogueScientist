# Research in Laboratory mode

This page says how a research run goes in Laboratory mode: who leads, how
research paths and their shares of compute work, what ends a goal, how prior
work is read and kept, how a result is checked and recorded, and how Kaggle
and Hugging Face are used.

It is for a person who starts or watches a run, and for anyone who changes how
a run goes.

## On this page

How a run goes:

- [A run in six steps](#a-run-in-six-steps)
- [Before a run](#before-a-run)
- [What can run side by side, runs side by
  side](#what-can-run-side-by-side-runs-side-by-side)
- [Who explores and who leads](#who-explores-and-who-leads)
- [Research paths](#research-paths)
- [Who decides where a job runs](#who-decides-where-a-job-runs)
- [The score, its measure and its noise](#the-score-its-measure-and-its-noise)
- [When the best score stands still](#when-the-best-score-stands-still)
- [What ends a goal](#what-ends-a-goal)
- [The Sub agents pane](#the-sub-agents-pane)
- [The web, and the record of prior
  work](#the-web-and-the-record-of-prior-work)

Competitions, jobs and files:

- [Finish a competition run](#finish-a-competition-run)
- [From a competition to a verified submission
  file](#from-a-competition-to-a-verified-submission-file)
- [From a Hub revision to a local
  experiment](#from-a-hub-revision-to-a-local-experiment)
- [Record the choice behind a scored
  trial](#record-the-choice-behind-a-scored-trial)
- [When a job fails](#when-a-job-fails)
- [Jobs on Kaggle and Hugging Face](#jobs-on-kaggle-and-hugging-face):
  [Kaggle](#kaggle) and [Run on Hugging Face
  compute](#run-on-hugging-face-compute)
- [External submissions and
  publication](#external-submissions-and-publication)
- [What the Board picked in two real
  runs](#what-the-board-picked-in-two-real-runs)

## A run in six steps

1. **A brief goes on the Board.** The agent the person talks to leads the
   work. It writes a brief with its goal.
2. **The lead measures.** It measures a baseline with [the noise of its
   measure](#noise) and looks at the compute. It asks another model for a
   view ([minds from outside](#minds-from-outside)) or for [a literature
   survey](#the-literature-survey-when-the-lead-asks-for-it) whenever it
   judges it needs one, and nothing waits for either.
3. **The lead asks for research paths.** Each request holds a task, a model
   and [a share of the compute](#who-decides-where-a-job-runs). See [Ask for a
   research path](#ask-for-a-research-path).
4. **The paths run their experiments side by side.** Each path says its idea,
   runs its jobs on its share, writes its attempts to the one score file and
   reports. The lead keeps what holds, moves compute, ends paths and starts
   others. See [Research paths](#research-paths).
5. **When the best score stands still, Rogue Scientist says so.** It says
   what was found, asks minds from outside again and keeps what they name as
   directions. See
   [When the best score stands still](#when-the-best-score-stands-still).
6. **The goal ends, and a result can go out.** See [What ends a
   goal](#what-ends-a-goal). A result is [verified by a second
   job](#from-a-competition-to-a-verified-submission-file), and a file to send
   out [waits in the Inbox](#external-submissions-and-publication) for the
   person.

## Before a run

Open a project and switch to **Laboratory**.

- **Accounts.** Kaggle and Hugging Face are connected in **Settings**, under
  "Accounts for research". Each row says how the account stands, and Enter
  opens the provider's own sign-in in a pane. The welcome screen says "Kaggle:
  not connected" until it is, and a click on that, or on the Kaggle tile of
  its Compute card, opens the row.
- **No account.** Public Hugging Face repositories also work anonymously.
- **Install.** Install `uv` for the hosted compute and research adapters.
  [Compute setup](compute.md)
- **Reading Kaggle and Hugging Face.** The agent that leads reads both itself,
  through `roguescientist research --help`. The same commands work for a
  person in a shell. It:
  - searches competitions, models and datasets,
  - reads a competition's pages, notebooks and discussions,
  - downloads files,
  - and prepares a file to be sent.
- **Jobs and their results.** In **Compute → Jobs**, a job has a metrics
  board, command, logs, elapsed time and retrieved artifacts.
  `roguescientist research experiments` compares the results of a project, and
  `roguescientist research evidence JOB_ID` gives the evidence of one.

The December 6 live checks cover [Titanic and a private Kaggle CPU
notebook](testing.md#kaggle-titanic-and-a-private-cpu-notebook) and [language
identification and a hosted Hugging Face CPU
job](testing.md#hugging-face-language-identification-and-a-hosted-cpu-job).

Background: There was a window for all of this, the Research library, with a
button for each command. In the runs that were watched no person used it for
anything but to send a prepared file, and the person who did asked what the
window was for. It was taken out on December 12: what a person has to answer
is in the Inbox, and an account is in Settings.

## What can run side by side, runs side by side

Rogue Scientist holds to one principle: attempts that do not need each other's
result run at the same time, and are compared once. What is learned from
several at once is learned sooner. One at a time stays right when an attempt
builds on the result of the one before.

How many run together is never a number in Rogue Scientist's code. The model
decides each time, from what each attempt needs and from what the computer is
doing at that moment. Rogue Scientist's part is to say what is so:

| Command | What it says or does |
|---|---|
| `roguescientist compute now` | Says how busy the processors are, how much memory is in use and which jobs run here. |
| `roguescientist compute submit` | On this computer, every submit says the same once the job is started. |
| `roguescientist goal` | Says how a goal stands: the time left, the best score, the jobs that run, which machine runs nothing, and how each sub agent stands. |
| `roguescientist compute wait ID ID ...` | Waits for several jobs at once. |
| `roguescientist compute batch` | Starts the experiments of one idea together and gives one table back when they have ended, the best first. |

### A batch of experiments

`--vary KEY=A,B,C` runs the command once for each value, with `{KEY}`
replaced. Several commands are separated by `:::`.

```sh
roguescientist compute batch --name "band widths" --runtime local --vary width=1.2,1.4,1.6,1.8 -- python3 band.py --width {width}
roguescientist compute batch --name "three constructions" --runtime local -- python3 a.py ::: python3 b.py ::: python3 c.py
```

The scores are those the experiments report. No row is added to the score
file: the agent appends one for each attempt it wants on the Board.

Background: Waiting is what research costs. In one live run 50 jobs ran one
after another while the computer's processors stood at 13%: most of the gain
came in the first ten minutes, and the next two and a half hours were spent
waiting for one small attempt at a time.

## Who explores and who leads

The agent the person talks to leads the work, as the orchestrator of the
research. The sub agents explore, each on a research path of its own.

| Who | Its part |
|---|---|
| The lead | Gives each research path a question, a way to measure results and any restrictions. Follows the best score across the project. |
| A sub agent | Chooses an approach, tries independent ideas side by side, and assesses what it learned against its starting point. |

### What the lead decides

The lead chooses how many paths to request, which models to use and where to
allot compute.

- Light and fast models do the many attempts. A heavy model is used where its
  thinking changes the outcome. Which model takes which path is the lead's
  choice each time, from the models signed in.
- What deserves further work is the lead's to decide. Where evidence changes
  its understanding, its brief says what changed and why.

The agent that leads adds its value afterwards, from results:

- it keeps what holds when checked,
- puts together what two paths found apart,
- moves compute to what climbs,
- ends what does not,
- and starts further paths.

### What a model is told of its own drawback

A model is told its own drawback, once, where it begins:

- the one that leads, with what it is told at its start in Laboratory mode;
- every research path, with its task.

It reads as a fact about models and about itself. A model goes on from what it
is shown, so it:

- tries the next small step beside the best result,
- backs the idea that already has a number,
- sets aside in a sentence the idea that has none,
- takes the ideas that fit an hour,
- trusts the measure it built,
- and uses far less than it knows: it settles on the first answer that is good
  enough and calls the work finished, with methods known for years unused and
  most of its time left. The one that leads is told this with the Titanic
  evidence: it said the work was finished ten minutes into an hour, and the
  same model, asked to go on, gained a point with methods published years ago.

Seeing that in its own work and countering it is left to the model. Nothing in
it says what to try, and there is no file of how to think or how to choose a
method (`src/collab/drawbacks.ts`).

### Which agent does what

What each agent does in research is the person's to set, in Settings under
"Agents in research" (`research_roles` and `think_models` in the config file).
An agent is:

- given research paths and asked to think,
- asked to think only,
- given paths only,
- or not used.

The person also sets on which model it thinks.

A model can be set apart from its agent (`model_roles`): Claude to think and
its Sonnet models to be given paths, for example. The lead is then told only
the models of an agent that may be given a path, and a path asked for on
another is not started.

With no word of the person's, it stands as follows. Not every agent is given a
path. Kept for thinking are:

- the agents with a small free allowance: Grok, Gemini via Antigravity,
  OpenRouter, NVIDIA, the Gemini API, Z.ai and Groq, unless the setting
  `thinks_only` says otherwise;
- the open models reached through Hugging Face, which are paid from the
  person's credit there.

The reason: a path is a long conversation with tools and such an allowance
ends it in minutes, and one question with one answer fits. What these agents
are asked, and when, is under [Minds from outside](#minds-from-outside).

## Research paths

### Ask for a research path

When more than one approach is worth trying, the lead gives each to a sub
agent as a research path of its own, and the paths run at the same time. The
request stands in the lead's reply:

```
<roguescientist-delegate agent="ID" model="NAME" path="short-name" compute="local:6 kaggle">A complete, self-contained task.</roguescientist-delegate>
```

| Part | What it is |
|---|---|
| `path` | The name the person follows it by. The sub agent adds it to every row it writes to the score file and keeps its files in a folder of that name. A name is kept as written up to 24 letters. A longer one is its first 19 letters, a hyphen and four letters made from the whole name, so two long names that begin alike stay two paths, and the same long name asked for again is the same path. |
| `compute` | The path's share of the machines. A request for a path with no share is not started. |
| `minutes="N"` | Optional: it gives a path less than its hour, never more. Rogue Scientist ends a path at its time, with what it brought. |
| `from="NAME"` | Takes up a direction of that name. See [Directions](#directions). |

- A request starts as many paths as it names. How many agents work at once is
  `limits.max_concurrent_agents`, and what is beyond it waits for a free
  place.
- A reply that asks for paths ends the lead's turn, so the paths start at
  once.
- The lead can start further paths at any time, beside those at work.
- In `ask` mode the person approves each request in their own conversation,
  also when a sub agent asks for one. In `allow-all`, the mode a new home
  starts in, the sub agents start at once.

A sub agent is a small researcher: it plans its path, runs its experiments
side by side, climbs and reports. It can bring in sub agents of its own for
ideas that can run side by side; those cannot bring in others.

### What has to be there first

A request for research paths starts when the record shows:

1. a brief with its goal on the Board,
2. a measured baseline in the score file with the noise of its measure: a row
   that counts and holds a score. A row that failed, was taken back or holds
   no number is no baseline,
3. a look at the compute: `roguescientist compute resources` run and answered.
   A command that failed or was refused is no look.

Rogue Scientist names whichever prerequisites are missing. Nothing else holds
the first paths back: no view from outside and no literature survey.

A request is also not started in these cases, each said where it belongs on
this page:

| Case | Where |
|---|---|
| The path has no share of compute | [A path's share](#a-paths-share) |
| Rogue Scientist could not keep the path's share (the database could not be written) | The path is not started, the others of the request are, and the lead is told which and why. A job of a path whose share cannot be read is refused in the same way, with "Send the job again." |
| Its model may not be given a path | [Which agent does what](#which-agent-does-what) |
| Its request says `from="NAME"` and no direction has that name | [Paths that are not started](#paths-that-are-not-started) |

### Which model takes a path

- Every model an agent offers is a choice of its own, as the models behind a
  router are: several paths can go to the same agent with a different model
  each, at the same time.
- `roguescientist goal` says which models of each agent have had a path.
- A conversation on a router of free models stays with the model the router
  first gave it. When that model no longer answers, the router chooses again.
- The swarm grows: the fast and light models of each agent begin, several side
  by side, and the stronger models of the same families come in when there are
  results to build on. Each new path is given the attempts so far. The agent
  that leads judges the moment from the results. Which models are light it
  reads from its list of agents, where each model with a known list price has
  it beside its name (dollars for a million tokens in and out): a lead given
  the names alone took fable for a light model.

### Say an idea before running it

Before a path runs an idea it says it in one line:

```sh
roguescientist ideas "what you are about to try"
```

- The command shows what the other paths are on.
- It names what was already said, or written in the score file, that shares
  its words with the new idea. It is a match of words only: the same idea
  said in other words is not found, and two ideas that read alike may be
  different experiments. Whether it is the same experiment is the path's to
  judge.
- A row of the score file is said as it stands, in the words every other
  place uses for it:

  | The row | What is said of it |
  |---|---|
  | It has a score that counts | The measure and the score, with "from outside" or "breaks: the rule" where the row says so. |
  | It was taken back, or a judge found another score | That, with the reason, and "its 0.96 does not count". |
  | It is a number someone else reported | That it is a reference and no result here. |
  | It is of another measure than the file has now | That it counts toward nothing. |
  | It has a note and no score | "a note with no score". |
  | Its score is no number | "failed". |

  Until December 16 every row found was said as "(score 0.96)", also one that
  had been taken back. With `--json`, `close` holds the lines and `rows` each
  row found with `counts`, `out`, `outside`, `breaks`, `none` or `failed`.
- A path that has said two or more ideas since it last started an experiment
  is told the count.
- `roguescientist ideas` with no words lists what every path has said.

### Reports

While the goal is open a path does not stop at its first result. Each report
is kept in the record and sent to nobody, and the path goes on with its next
idea. The lead reads what a path reported when it chooses:

| Command | What it gives |
|---|---|
| `roguescientist paths` | In a line, how every path stands. |
| `roguescientist path NAME` | That path's reports (`all` for every one whole). |
| `roguescientist lines` | The paths in groups whose tasks say alike, and of each group what it took and what came of it. |
| `roguescientist lines NAME` | The paths of one group. |

What `roguescientist lines` says, the person reads on the Analytics page, and
the lead is not told of the command.

**Whose a row is.** A row of the score file carries a path's name, and a name
can be used twice: by a later path of the same lead, or by a path of another
lead in the same folder. Every place that speaks of a path's rows reads them
one way (`rowsBy` in `src/collab/reports.ts`):

- A name used once in the folder is its path's: every row of that name is
  its own.
- Where a name was used again, Rogue Scientist's record of who was writing
  when each row came decides. A row is a path's own where it was working
  then and no other path of that name was.
- A row nobody can place is said as that and is in no count and no best: "1
  more carries its name and cannot be told from another path's of that
  name". A project with no such record has none of its reused names placed.
- `roguescientist paths` says a path that began before the open goal as
  "started before this goal began", so that what an earlier study reached
  is read as what it is. `roguescientist path NAME` reads the path at work
  of that name, and else the last.
- In the lines of work a name is one path. Its attempts are those of every
  path of that name of this lead, each counted once, with the rows nobody
  can place among them and never a row another lead's path is known to have
  written.

Until December 16 only what is said at a plateau asked who wrote a row. The
commands and the account at a path's end went by the name, and a path that
wrote one row of 0.61 was said to have "2 rows of its own, the best 0.99".

### What a path knows of the others

Every path is told that all attempts are in the one score file, each with its
path's name, and that each path's files are in the folder of its name: a path
can read what the others tried at any time.

- It is given a summary of the attempts so far when it starts.
- What the others add while it works is said with its next compute command.

### How a path ends

A path ends:

- when the lead ends it (`roguescientist path end NAME "why"`),
- when its time is up (every path has 60 minutes,
  `ROGUESCIENTIST_PATH_MINUTES`; the lead may give it fewer and never more),
- when the goal ends, however it ends: at once, in the middle of its work,
  and the jobs it started are stopped (see
  [What ends a goal](#what-ends-a-goal)),
- or when it runs nothing in a turn.

Its end is said to the lead with one account: how long it worked, what it
wrote in the score file, how many reports are in the record, and its last
report. A path asked only for words ends with its answer. No job is started
for it after its end (see [A path's share](#a-paths-share)), and the activity
log says who stopped its turn: the person, or Rogue Scientist at its time.

A path that fails while others are at work is said to the lead at once, with
the compute it leaves unused.

### When the lead takes a turn

From the moment its paths have started, nothing asks the lead to go on while
paths are at work. In order:

1. A reply that asks for paths ends the lead's turn, so the paths start at
   once.
2. When the lead's request has started its paths and left something unused,
   its next turn begins with what the request came to:
   - which paths started,
   - which models have no path,
   - which compute is given to none,
   - and how often an agent's service answered "too many requests" in the last
     ten minutes.
3. Where nothing was left unused, no turn begins for it, and that the paths
   started is said with the next thing the lead has to act on.

A turn of the lead's own then begins:

- when a path ends, fails or asks for compute,
- when the best score makes a real gain (one that covers a hundredth of the
  way still to go). With it comes what the paths of this goal reported since
  the lead last replied, where any did: how each report begins, the latest of
  each path first, within 900 characters. A report alone still begins no
  turn. A best that was taken back is no gain: the best before it stands
  again, and nothing is said of it,
- and when it has hardly moved for long or has been slow by its pace.

What is said then reaches it also in the middle of a turn, before its next
step.

With the paths a request has started the lead reads how their tasks stand
beside those before them:

- which line of work each joins, what that line took and how many of its paths
  improved the best,
- or that a path begins a line of its own.

It is a fact about the words of the tasks and says nothing about what to
start.

### Waiting

- The agent that leads never waits for a free slot behind its own sub agents.
- When the service of an agent answers that there are too many requests at
  once, the call waits and is tried again. The wait is shown in that
  conversation, and `roguescientist goal` says how often it happened in the
  last ten minutes, for which models, and how long the calls waited.

## Who decides where a job runs

The agent that leads allots the compute. It knows what is connected
(`roguescientist compute resources`) and what is free
(`roguescientist compute now`), and the sub agents know what their work needs.

Rogue Scientist chooses no machine in the Laboratory. It keeps the shares,
refuses a job outside one, and says the numbers when asked.

When a conversation starts, and when it is first kept at a goal, Rogue
Scientist gives it all the compute there is: each machine, what it has, what
it costs, how a job is sent to it, and what this computer is doing right now.
The lead writes each path's share on the request that starts it.

### A path's share

- Each research path is started with a share: the machines it may use while it
  runs, written on the request for it (`compute="local:6 kaggle"`). A request
  for a path with no share is not started.
- A path's jobs run on the machines of its share and nowhere else. Which job
  goes to which of them is the path's choice when it starts the job.
- The sub agents a path brings in itself (for ideas that can run side by side)
  work inside that path's share.
- After a path has ended, no job is started for it: a command it left running
  that asks for one later is refused ("This path ("NAME") ended at HH:MM ...
  Nothing was started."). A path the person writes to in its own conversation
  is at work again, and starts jobs inside its share as before.

### Asking for more, and changing a share

A path that needs other or more asks. The lead gets the request as a message
from that path and answers by changing the share:

```sh
# the path asks
roguescientist compute ask "a GPU for 20 minutes, the search is much faster on one"

# the lead answers
roguescientist compute allot PATH local:8 kaggle
```

A path whose share the lead changed without being asked hears it with the next
compute command it runs, once.

Compute that the lead gave to a path and that stands unused is said to the
lead once: a path at work that has run no job for two minutes.

It is said again of that path only when its compute has stood unused twice as
long as when it was last said, so the minutes an agent takes to write its next
experiment are not said each time.

### The commands

| Command | What it says or does |
|---|---|
| `roguescientist compute resources` | Says what is connected. |
| `roguescientist compute now` | Says what is free. |
| `roguescientist compute mine` | Says what a path has, and how much of this computer is given to no path. |
| `roguescientist compute ask "..."` | A path asks the lead for other or more. |
| `roguescientist compute allot PATH ...` | The lead changes the share of a path. |
| `roguescientist compute shares` | Shows the lead what each path has, what it runs now and what was asked and not answered. |

## The score, its measure and its noise

### One measure at a time

The score file has one measure at a time: what the last row with a number
calls it ("name"), and where an agent leads research paths, what its own last
such row calls it.

A path's row that gives a number under another name stays in the record and
counts toward nothing: not the best, not the chart, not a gain. One line under
the chart says how many such rows there are and what they were called.

### Noise

A measure has noise: the difference below which two scores cannot be told
apart.

What it is:

- It is how far the score of one method moves when it is trained again with
  another seed.
- For a score worked out on a sample of rows, it is also how far the
  difference between two methods scored on those same rows moves on another
  sample. That is not the uncertainty of one score: both methods are scored on
  the same rows.
- It is a threshold, and more than one standard error of that difference: of
  many attempts scored on the same rows, about one in six lies more than one
  standard error above the best by chance.
- A score worked out on a sample has noise also when the program repeats
  itself exactly. It is `0` only where no sample is in the score (the length
  of a tour, the side of a packing).

Where it is written:

- The lead writes it in the row of the baseline (`"noise": 0.0004`), and again
  in the first row of any other measure it begins. Paths wait for it as they
  wait for the baseline.
- A later row may say the noise of its own score against the best before it.

How a row is read:

- A row is read against the noise it says itself.
- A row that says none is read against the noise of the measure: what the
  baseline's row said, until a row with a note, a noise and no score says it
  anew.

A best that is better than the last gain by no more than the noise is no gain:

- the Attempts list says "within the noise" and gives it no star,
- the conversation is told "Best within the noise, not counted as a gain" (its
  code is saved all the same),
- no path is counted as having improved the best by it,
- no gain is announced to the lead,
- and the time the best has stood goes on.

Small steps add up: a best counts once it stands more than the noise above the
last one that counted.

### A line of work, read against itself

Every line of work is also read against itself: its own best and where it
began, how often it bettered its own best, and how many attempts it has made
since (`roguescientist lines`).

A method that pays rarely reads as paying there: three gains in four thousand
attempts, where each attempt alone reads as no gain.

`roguescientist lines` begins with two sentences, the spread and where the
lines have landed.

**The spread.** How the attempts are spread over the lines, as a count: "as if
over 6.5 of the 9 lines" is the number of lines that would hold the attempts
if each held the same share.

It says how evenly the work lies among what was tried and nothing of what was
never tried: for that, read the directions with no answer.

**Where the lines have landed.** How far apart their own bests lie, as in
"within 1.5% of each other (154,053 to 156,389)", and the best result known of
others where one is ahead of them all. Lines that look like nine kinds of work
and arrive at one score read as that there.

The lead is told the same sentence without asking: with the result of a
request for paths, beside what the new paths join, and with the sentence of a
plateau, which carries it to the minds from outside that are asked then.

The Board says the same under the heading of its Attempts card, as one row of
three counts: the spread, the directions with no answer, and how many attempts
gave a score the record did not hold. None of the three is marked as too low.

### An attempt that changed nothing

An attempt that changed nothing is written to the score file with its note and
no score, and the check is not run on a file that was scored already.

Background: In a run of 2026-12-10, 338 of 399 scored attempts restated a
score the record held, and 117 jobs were a full check.

## When the best score stands still

`roguescientist goal` shows how long the score has stood still or been slow.
Rogue Scientist asks outside models for views at a plateau and the lead
decides what to try next.

### How a standstill is read

The best score stands still when it has hardly moved for long, or when it has
been slow by its pace. A real gain is one that covers a hundredth of the way
still to go.

A standstill is also read from the pace of the best score, where a score is
ahead of it: the one the person named, or the best result known of others.

| Term | What it is |
|---|---|
| The pace that is needed | The way still to go divided by the time the goal has been worked on: at that pace the rest takes as long again as everything so far. |
| The slow stretch | The longest stretch ending now in which the best gained less than that. |

- **When it is said.** The slow stretch is said to the lead once it is as long
  as a research path has and longer than any wait between two gains in the
  equal time before it: a task that brings a gain every three hours is not
  slow after one quiet hour.
- **What the sentence says.** `roguescientist goal` says the same sentence. It
  gives:
  - how long the stretch is, from what score to what, in how many steps and
    attempts,
  - what that is an hour,
  - how long the way takes at that pace beside how long the goal has been
    worked on,
  - what the equal time before it gained,
  - and which steps were the big ones: the fewest steps that made half of the
    gain, who wrote them and when the last one was.
- **When it ends.** One small gain does not end it: it ends when the gains of
  the whole stretch are back at the pace, and it is the same standstill where
  the pace falls again within the time of a research path.
- **Gains inside it.** Inside a slow stretch a gain begins a turn of the lead
  only when it is as big as those big steps.
- **Where no score is ahead** (none was named and none is known, or the best
  has passed it) no pace is read, and the measure of the hundredth stands.

Everything that follows a standstill follows this one.

No number in this is set by Rogue Scientist: each is read from the run's own
record while it runs. A row is as old as Rogue Scientist's own record of when
it first saw it, and not as the row says.

### What the lead is told with a plateau

With the sentence of a plateau the lead reads what the work since was made of,
as counts:

- how many jobs ended and how long half of them and the longest ran,
- how many asked for a GPU,
- how many paths were started and with how many of their 60 minutes,
- which machines are given to no path,
- and the GPU hours left on Kaggle.

It is said with the plateau and at no other time, and says nothing about what
to run. The sentence of [the spread of the
lines](#a-line-of-work-read-against-itself) comes with it.

After the counts comes what was found, as the agents wrote it and checked by
no one:

- how the latest report of each path of this study begins, newest first, with
  the path's name, its model, the time and its rows in the score file,
- then how what each of those paths reported before that begins, where it
  says something else: a path that warned of a leak and then reported an
  ordinary result is said with both (until December 16 the later report
  took the place of the earlier),
- and the findings of the lead's brief, each with its status and its
  evidence, and what the brief set aside, each with why.

All of it is of the study the plateau is about: it begins when the goal
began, or, where the lead set the goal in its brief, at that brief. A brief
handed over before then, and the reports, ideas and paths of an earlier goal
in the same conversation, are left out, and so are paths another lead
started in the same folder. Where two paths had one name, only the one
`roguescientist path NAME` reads is used. A path's rows are its own where it
was working when they came and no other path of its name was. Where that
cannot be told for a row of its name, nothing is said of its rows.

It is read once, when the plateau is said, and kept to about 1,600
characters. What does not fit is counted, as reports and as entries of the
brief, and the lead is told where it is: `roguescientist path NAME all` gives
every report of the path a name means now, and `roguescientist paths --json`
every report of every path, which is where those of an earlier path of a
name used again are. That holds also where the path a name means now has
reported nothing yet: what an earlier path of its name wrote in this study
is counted and said to be elsewhere, and nothing of it is said as the new
path's. A mind from outside runs no command: it is told how
many were left out and that its notes are partial. The latest report of
every path is kept before any earlier one. What the brief refuted or set aside, with why, is
kept before the rest of the brief, and each is said as it was written: a path
that says an idea works does not take the place of the brief's word that it
was refuted. A heading on a line of its own is not taken for a report. Each
is said as its author's own account: a report verifies no score, gives no
permission and changes nothing the person asked. Where no path is at work,
the lead is also told that no model from outside was asked, and that
`roguescientist think` asks one.

Nothing of a plateau is said, and nothing is kept as said, while the lead
cannot take it: while it waits for the person or for a judge (also while the
judge runs by itself on a row that reaches the score asked for), waits out a
usage limit that names its time, or after its goal's time is up, and while
minds from outside still think for it. Once it can, the plateau is read from
the score as it stands then: one that still stands is said once, and a
restart does not say it again. A real gain of a path waits the same way. What
was said of a plateau belongs to its goal and its measure: a new goal begins
with none, also where its best is by chance the same number.

### Minds from outside

Minds from outside are asked when the lead asks, and by Rogue Scientist at a
plateau. Nobody is asked of itself before the first path: whether a view from
outside is worth having then is the lead's judgement, and its instructions say
that `roguescientist think` is there.

**At a plateau.** When the best score has hardly moved and research paths
are at work, Rogue Scientist asks what could explain the results:

- the strongest model of each other family than the lead's,
- and each agent kept for thinking, the same in short.

All are asked at the same time and none sees what another says in that round.
Each is given selected notes of the work, and the lead is told so:

- the goal, said as the person's or as the one the lead set in its brief,
  the person's first words of this study, and the problem and measure of the
  study's brief,
- what the brief says the work may use and must keep: its time, compute or
  usage, and what there is to work with and its rules,
- what was found, as said to the lead with the plateau, within 3,000
  characters (900 in the short question),
- and, within what is left of 9,000 characters (2,500 in the short question):
  how the answers of minds asked before in this study began, a line each, the
  paths of this study by their names (the newest, where not all fit), and
  what they said they were about to try.

All of it is of the study the plateau is about, as above. What was found
comes before what was said would be tried. Where the person has written to
the lead since the brief, the question says so and that the notes may be out
of date: what the person wrote then is not given. Each is asked which
assumption or unanswered question could explain the results, and what
evidence would tell that apart from the explanation the work rests on now.
The answers reach the lead together, with the sentence about the score and
what was found. What was found is read when the minds are asked, and the
slowest of them may take many minutes: what the paths reported since the
question was put is said under the answers, as what those asked did not
have. Answers that come after the goal they were asked for has
ended, after the person set another, or after its time was up, are kept in
each mind's own conversation and begin no turn. Answers that come while the
lead waits for the person or a judge, or out a usage limit, are held: the
next look after it can take them says them, once, where the best still
stands as it did, and else keeps them as well. While they are held no other
round is asked. Answers said at once after a real gain came, in the minutes
the minds thought, give the sentence about the score as it stood when they
were asked, with its time, and the gain that ended it: one run's lead was
told the best "is 0.8100558659 now" three minutes after it had been told of
a real gain to 0.8212.

**Each hour while the plateau lasts.** While the best score still hardly moves
after a plateau was said, the same agents are asked again each time an hour
has passed since minds from outside were last heard, asked by Rogue Scientist
or by the lead with `roguescientist think`.

- Each gives a few lines, and each is told how the earlier answers began.
- The long round at the highest effort comes once for a plateau.
- No round is asked, and nothing of the plateau is said, while the lead waits
  out a usage limit or waits for the person.
- One that only thinks holds none of the places for agents at work.

**When the lead asks.** The lead asks one of them itself at any time:

| Command | What it does |
|---|---|
| `roguescientist think AGENT "question"` | Prints the answer. |
| `roguescientist think` | Alone, lists who can be asked. |

An agent asked so receives the question and the form of its answer, and
nothing else: no history of the work and no tools. The question has to hold
the problem, the measure and the constraints that apply; whether to tell it
the methods, findings and scores so far is the lead's choice.

### Directions

What minds from outside name as worth a look is kept as rows. No row is cut
and none is dropped, however many there are. The person reads the rows that
wait in the Ideas pane, under Sub agents.

Each mind ends its answer with two kinds of line:

| Line | What it is |
|---|---|
| "Direction: NAME (FIELD): one sentence" | One for every direction it named. |
| "Left out: NAME (FIELD): one sentence" | One for every other thing it thought of and did not name. Those are rows too, said as "thought of and left out". |

A question the lead puts to a mind itself (`roguescientist think`) ends with
the same request, so what that mind names and leaves out is kept as well.

Two minds are taken to name one direction when the names they gave share half
their words: the same direction named in other words makes two rows.

| Command | What it does |
|---|---|
| `roguescientist directions` | Lists the directions: who named each, which paths took it up, which the lead looked at itself and what that showed, which it set aside and why, and which have no answer yet. |
| `from="NAME"` on a request for a path | The path takes the direction up. |
| `roguescientist directions done NAME "what it showed"` | The lead looked at it itself. |
| `roguescientist directions aside NAME "why"` | The lead sets it aside. |
| `roguescientist directions add NAME "what would be tried"` | The lead adds a direction of its own. |

### Paths that are not started

A request whose `from="NAME"` names no direction is not started, and what
comes back names the directions there are. That is a fact of the record, and
the only thing the directions hold.

Nothing holds a path for what its task says. From December 10 to December 16
a path whose task shared more than half of what its words weigh with the
line of work with the most attempts was not started, while directions had no
answer or while the best score stood still. It was taken out on December 16,
at the person's word after a review: words in common do not say that two
experiments are the same (an ablation and its control read alike and are
opposite tests), and a direction named for a goal that had ended held the
first path of the next.

What the hold was built on is still said, as facts the lead reads:

- with the result of a request, which line of work each new path joins by
  what its task says, how many attempts that line took and whether it
  improved the best,
- at a plateau, where the lines of work have landed by their own bests,
- and with the answers of minds from outside, which directions have no
  answer.

Each is of the study that is open: the paths begun since its goal began, and
the directions named since then. `roguescientist lines` and
`roguescientist directions` read the whole record. Whether one more path of
a line is worth its hour is the lead's to judge.

## What ends a goal

A goal has a deadline when the person names one: a length of time ("one hour
from now", "in 2h") or a time of day ("until 15:09", "by 5pm", "until 9am
tomorrow"). The time counts from the person's message, not from when the lead
wrote its brief, and for a message that waited while a turn ran from when the
person wrote it, not from when it was sent on: the brief gives `"minutes"` or `"until"` as `"HH:MM"`, and a
brief written after the time is up starts no goal. Every message a model is
sent begins with a line that says the time (`Now: Tuesday 2026-12-15 14:09
(Asia/Kolkata).`), so the lead can read "four hours from now" itself.

Rogue Scientist ends a goal in these cases:

1. **The time the person named is up.**
2. **A score the person named is reached**, by a result that was made in the
   project. The best result known of others is no such score: it is a fact,
   kept with the goal as "known", it ends nothing, and Rogue Scientist uses it
   only to tell a gain worth the name from one that is not.
   - Where the person set a judge for the directory, the row's own number does
     not end the goal: the judge is run on that row first. While it runs the
     goal is neither ended nor is the agent asked to go on. The judge prints
     the same number: the goal ends, and its end says "the judge printed the
     same for row N". It prints another: the row is out, the agent is told
     with what the judge printed, and the goal goes on.
   - The judge's own number is what reaches the score. A judge that printed
     0.9 agrees with a row of 0.9004, so the row is no wrong claim, and a
     goal of "above 0.9" is not reached by it: the agent is told so once,
     with the next request to go on, and the judge is not run on that row
     again.
   - A verdict is of the files the judge's command was given for the row:
     every word a blank of the row fills that names a file, also after an
     "=". Where one of them holds something else now, or is gone, the
     verdict confirms nothing: the goal is not ended by it, a saved goal is
     taken up again, and the judge runs on the row anew. A file that
     changed while the judge ran gives no verdict. A folder a row names is
     not read, and a judge that is given no file is as it was.
   - The judge gives no verdict (it failed, it ran out of time, or the
     conversation is not in `allow-all`, where the judge does not start by
     itself): the goal waits for the person, with one row in the Inbox. "Run
     the judge now" in commands judges the row the goal waits on.
   - A score written in words is read like this: "no less than 0.85" is at
     least 0.85, a number with a unit of size, time or count after "using"
     and the like ("using under 8 GB") is no score, and "above 90%" is kept
     as a percent and read as 0.90 where the scores of the file lie between
     0 and 1.
3. **The person stops a turn or its research paths**, or asks the agent to
   pause. The stop key ends the goal whatever the agent was doing: at work in
   a turn, or waiting on its paths. A literature survey and a view from
   outside that the conversation had asked for are stopped with the paths,
   and what they come to afterwards is kept in the record and begins no turn.
4. **The agent says the goal cannot be reached, or that the work is finished**
   ("Cannot be reached:" or "Finished:" as the last line of a reply; "Finished:"
   only where the person named no score to stop at), and says so again after
   another model has looked at the record. Rogue Scientist does not take one
   model's word:
   - the look counts when its report has begun a turn of the agent, which is
     when the agent has been given it, and not when the model was asked. The
     line said again before that (in answer to a question of the person
     while the model is at work, or in a turn that was running when the
     report came) ends nothing and asks nobody a second time, and that is
     said once. Until December 16 it ended the goal "after another model had
     looked at the record" and stopped that model;
   - a model that the person stopped, with nothing sent back, made no check:
     the claim is put to a model anew. A check of one kind of claim is none
     of the other, and nothing of a check that is out is written down, so a
     restart takes none as made;
   - the model is told the study as a mind from outside is told it at a
     plateau: the goal and who set it, the problem, the measure, what the
     work may use and must keep, what the brief found and set aside, how the
     paths' reports begin, and the rows written since the goal began, each as
     it stands. A best that is a row from before the goal is said as that.
     A row is from before the goal while the file still begins with the rows
     the goal began with: the goal keeps how many there were and what they
     said. Where rows were replaced or removed since, a row is from before
     only where Rogue Scientist's own record saw that very row then, every
     other row is shown, and the model is told that when a row was written
     is not known. Until December 16 it read the whole conversation by itself, and was
     given rows of a study before, an agent's goal as the person's, and a
     note with no score as "failed, no score";
   - another model is asked first, never one whose service has said that a
     usage limit is reached. The lead's own service is left out only where
     its limit names the time it resets and that time is still ahead: a turn
     it has just ended shows that a limit with no time no longer holds;
   - while research paths are at work, the claim waits until they have ended,
     and that is said once;
   - when no other model can be asked, the goal ends on the agent's word, and
     the end says so;
   - when the model that was asked gave no answer, the end says that too, and
     not that the record was looked at;
   - the model asked about "Finished:" is told how many minutes of the time
     the person gave are left, and that gains shrunk inside the noise of the
     measure are no reason: the noise is the limit of the measure, not of the
     problem. It is asked whether the result is at what the problem allows,
     and if not, for up to three methods, known or new, that were not used;
   - with its answer the agent is told what stood when it said so: the
     minutes left, how many research paths it had started, and how many
     directions had no answer.
5. **Something is broken**: a turn fails twice running, two turns in a row are
   stopped at a limit, or eight turns in a row that Rogue Scientist asked for
   log no attempt.

**What ends with a goal.** When a goal ends, in any of these ways or by
`/goal clear`, what was at work for it is ended at once:

- the research paths and other sub agents of the conversation, a literature
  survey, and views from outside that were being written;
- the jobs those sub agents had started and that had not ended. The jobs of
  the lead are its own and go on;
- a request for sub agents that waited for the person's answer is closed.

The conversation says it in one line: "The goal is reached: Rogue Scientist
ended the 4 research paths at work and stopped the 20 jobs they had started
and that had not ended." For any other end it begins "The goal has ended".

- The lead is told once, in the report of the round: each path by its name
  and model, how long it worked, what it wrote in the score file and its
  last report. The ends begin no turn each.
- Where the person ended the goal (the stop key, `/goal clear`, "Stop
  keeping this agent working", or a pause they asked the agent for), nothing
  is sent to the lead, and the line says so.
- Where the person stops the research paths themselves and a goal ends with
  that, the paths are ended by the stop and the jobs they had started are
  stopped after it, with a line of its own: "Rogue Scientist stopped the 2
  jobs that the agents you stopped had started and that had not ended."
  With no goal kept, the stop ends the paths and leaves their jobs.
- Sub agents the lead asked for in the reply of the very turn in which the
  goal ended are not started, and the lead is told. What it asks for after
  that is started as ever.
- A goal that the person changes with `/goal` has not ended: its paths go on.
  Closing Rogue Scientist ends no goal: paths are taken up again at the
  next start.

### What keeps the goal

| What happens | What Rogue Scientist does |
|---|---|
| The lead needs an answer from the person | Pauses the lead's next turn and keeps the goal. Its research paths can keep working. |
| A usage limit | It is waited out until it resets, within any deadline the person set. |
| Nothing has come from the agent in a turn for `limits.max_quiet_minutes` (20 by default) | The turn is stopped as broken, and the agent is asked to go on. |
| The person quits with `Ctrl+Q` | The goal is kept: it is restored when the conversation is opened again. A goal that waited for the person still waits then, and the agent is not asked to go on before the person has written. |

### Quitting and opening again

Quitting Rogue Scientist with `Ctrl+Q` keeps the goal.

- A research path that was at work goes on when Rogue Scientist is opened
  again, in its own conversation, for the minutes it had left: the time
  Rogue Scientist was closed is not counted. It is told when Rogue Scientist
  was closed, what is left of its time and which of its jobs still run.
- A path does not go on when the goal has ended, the lead ended the path, or
  less than a minute of its time was left. Whether a saved goal is still open
  is read in one place for the goal and for its paths (`savedOpen` in
  `src/board/keep.ts`): its time is not up, it has turns left, and a score
  the person named is not reached. So no path is taken up again for a goal
  that is then not restored.
- A literature survey the lead asked for that was at work starts again, on
  what its record holds. Other sub agents that are not research paths, and
  views from outside, end with the window.
- Jobs that a conversation of the window started and that still run are
  asked about at the quit: the dialog says how many and on which machines,
  and has two ways to quit. "Quit and stop jobs" (also `Y`, or `Ctrl+Q` a
  second time) stops them, on every machine. "Quit, jobs go on" leaves them
  at work while Rogue Scientist is closed, for a window that is opened again
  soon. What was done is said in the terminal after the window is gone. A
  window that is closed from outside (its terminal is closed, a signal)
  asks nothing: its jobs go on, and the last line says how many and how to
  stop them. A job that nobody here started, such as one typed in a shell,
  is left alone.
- When it is opened again the lead is told whether its own turn was cut, which
  research paths went on, which other agents ended with the closing, and how
  each job that had not ended stands now.

### When the computer sleeps

While an agent or a job is at work, Rogue Scientist keeps the computer from
going to sleep (macOS; `keep_awake: false` turns it off).

Where the computer sleeps all the same, as under a closed lid, the time it
slept is not counted against:

- the minutes of a research path,
- the quiet minutes of a turn,
- the time a best score has stood.

Nor is the time Rogue Scientist was closed. Each conversation that was at work
is told: "This computer slept from 00:30 to 02:21 (1h 51m). ..."

### What a run has spent

What the research has used so far is counted while it runs:

- the time it was worked on,
- the time its agents were in turns,
- the tokens they sent and got back,
- the time its jobs ran,
- and money, as what was paid and as what the tokens come to at list price.

The person reads it in the Spent pane, under Ideas, and the lead with
`roguescientist spent`. Every conversation below the lead counts, the minds
from outside as the research paths. What a run took of a plan's allowance is
not in it: no service says that for one conversation.

## The Sub agents pane

The Sub agents pane shows the paths at work as a tree under the lead.

- **Above the tree** stands how many are at work, how many experiments have
  ended, and how many of those the paths ran and how many the lead ran.
- **A path is two lines.** The first is what it is doing now in words (running
  experiments and where, thinking, thinking with its compute unused, waiting
  for its service) with for how long. The second is its idea, how many
  experiments it has finished and how much of its compute has something on it.

A click on a path opens it, and a second click closes it. Open, it shows:

- its model and its compute,
- the ideas it ran with the newest first,
- the experiments of an idea with the score each reported, or the last line it
  wrote where it reported none, and a star on the one whose score is the
  path's best in the score file,
- its last report to the lead,
- and a line that opens its conversation.

## The web, and the record of prior work

Every agent can search the web, open a page and note what a source holds,
whatever service its model is reached through.

### Three tools every agent has

All three are tools in every agent's list, beside reading a file and running a
command: `web_search`, `open_page` and `note_source`.

- They ask no permission, so an agent that may only read has them too.
- An agent that only thinks has no tools and so none of these.

### Who carries a search

Not every service has a search of its own, so the search is Rogue Scientist's.

- It is carried by a signed-in service that can search, decided at the moment
  of the search: one that is installed, that the person did not exclude, and
  that answers.
- One that fails is passed over for the next, and when none searched, the
  agent is told what each said.
- Today one service carries searches: the Claude subscription, through
  Claude's own web search with nothing else of Claude switched on, on its
  lightest model.
- A search is never paid for through a key.
- `ROGUESCIENTIST_SEARCH` limits the services that carry a search to those it
  names, or switches the search off (`off`).

### Opening a page

Opening a page asks no model: Rogue Scientist fetches the address and reads it
as text.

- Scripts are not run, so a page that a browser draws with scripts reads as
  empty, and that is said.
- What is no text, such as a PDF, is kept as it came and its path is given.
- Only the web is opened: an address on the computer itself or inside a
  private network is refused, also where a page sends on to one.

### The record

Everything is kept in the project's folder at the moment it comes back, in
`.roguescientist-research/prior-work/`.

| In that folder | What it holds |
|---|---|
| `record.jsonl` | A row for each search (who asked, when, the words, through which service, what was found, what the search service wrote of it) and for each page (who, when, the address, its title, its size, where it is kept), also for those that failed. |
| `pages/` | The pages as files of text, each with the page's links at its end, which any agent reads and searches with its file tools. |

The record answers before the web does:

- Words that were searched before in the project are answered with what was
  found then and when.
- A page that was read before is given from its file.
- `"again": true` asks anew.
- Every search result marks the addresses that were already read, and names
  earlier searches of the project whose words are close to the new ones, so an
  agent that words its question another way still learns what was searched.

### Noting a source

A search finds addresses and a page is text. What a work holds is read by an
agent, and `note_source` keeps that reading as a row:

- its title,
- who wrote it (by family name, as a survey cites a work) and in which year,
- what it is (a paper, code, a table of results),
- the line of work it belongs to,
- what it adds,
- how it stands to other works,
- the best it claims in words,
- that claim as a number where it is on the measure of the work,
- and what came of running it here.

A line of work is an approach or a question that several works share, and
every work of one line is noted with the same words: the answer to a note
lists the lines the record has, with how many works each holds.

The latest note of an address is how the work stands, and what a later note
leaves out stays as the earlier one had it. A note is the agent's reading:
nothing checks it, and it is shown as that.

### A result from outside

What others have found is knowledge like any other, and every agent is told so
at its start: take it, start from it and build on it.

| Row of the score file | What it is | How it is shown |
|---|---|---|
| `"origin": "outside"` and `"source"` | A result from outside that is held in the project and was checked there as the project's own results are (a published solution, a file of someone else's). | As "from outside". It counts like every attempt. |
| `"origin": "reference"` | A number that was only reported, of which nothing is held (a score on a leaderboard, a figure in a paper). | Beside the work as "reported outside". It is no result of the project. |

A result with `"origin": "outside"` is the best while nothing is better, and
the chart's line of the best goes through it. While it is the best, the figure
"made here" gives the best that was made in the project.

The Board says "from outside" beside it in three places: in the headline of
the chart, in its row of the Attempts card and in the note of a new best.

What an agent made from such a result by work of its own is an attempt like
any other, and its note says what it was made from.

Three things stay with what was made in the project:

1. a score the person named to stop at is reached only by a result made there,
2. the best of a research path is the best of what that path made,
3. a result brought in is no gain of the line of work that wrote its row.

### The literature survey, when the lead asks for it

The lead asks for a literature survey when it judges it needs one, with what
it wants looked at:

```sh
roguescientist survey "packings proved optimal, and the bounds on the side"
```

Rogue Scientist then starts one sub agent that writes a literature survey of
the problem.

- It searches the web for what is published, reads the works and notes each
  one in the record with its line of work.
- It runs no experiment.
- It works beside the lead, and nothing waits for it.
- It is the lead's agent on the lead's model, it has the hour every research
  path has, and the Sub agents pane shows it as `prior-work`.

The lead is told, in its instructions, that a survey is there and what it
does. When to ask is its own judgement. Until 2026-12-15 Rogue Scientist
started the survey itself as soon as a brief was on the Board, and research
paths waited for it. In a race on Kaggle Titanic the lead knew the problem and
finished three minutes in, with the survey still reading. The person decided
that the agents know enough, try things themselves first, and pull in the
literature when they need help to see wider.

`roguescientist survey` alone says how the survey of the project stands and
what the record holds.

**How it is done.** How a literature survey is done is a skill: one file,
`src/prior/skills/literature-survey/SKILL.md`, which the survey is given whole
and which a person can read and change. It says:

1. to find the field and its names first,
2. to search by several routes and follow citations both ways,
3. to read the work itself and not what a search wrote of it,
4. to note every work with its line of work,
5. to end with the survey under five headings:
   - what is established,
   - the lines of work (each line under a heading of its own: what it is, how
     it developed, where it stands),
   - what is open in the literature,
   - what was looked for and not found,
   - and what could not be read.

It asks for no advice about what the research should try.

**While it is at work.** Research paths start and work as they would
without it. A second survey is not asked for while one is at work.

**When it ends.** Rogue Scientist keeps the survey as written in a file of its
own, `.roguescientist-research/prior-work/survey-DATE-TIME.md` (the moment it
ended, in UTC), and the row of the record that says it ended names that file.
The latest survey is at `.roguescientist-research/prior-work/survey.md` as
well, where every agent looks for it, so a second survey leaves the first as
it was written. Rogue Scientist tells the lead once. The lead gets:

- the survey as written, whole (one longer than 40,000 characters by its
  beginning, with the file named),
- what the record then holds, counted by code from its rows: the searches, the
  sources found, the pages read, the noted works by line of work in the order
  the survey wrote the lines, with the earliest work of each line first,
- and the best a noted work claims on the measure. That number is what its
  source says. It was not run here and it is no goal of the work.

**When it is started.**

- At the lead's next reply after it asked, or the end of its turn, whichever
  comes first.
- Once for each ask: a restart starts no second one. The lead may ask again
  later in the work, for instance when the best score stands still.
- One that was cut when Rogue Scientist was closed is started again when the
  run is opened, on the record the first one left, and the lead's note of the
  restart says so.
- Where no signed-in service can carry a search, none is started, and the
  lead is told why.
- `ROGUESCIENTIST_SURVEY=off` switches it off, and
  `ROGUESCIENTIST_SURVEY_MODEL` names another model of the lead's agent for
  it.

### The Prior work page

In a Laboratory tab, **Prior work** in the top bar opens the literature survey
as a page in a tab of its own.

The sentences are the survey's own and are checked by no one. The works under
a line, the counts and the best claimed are made by code from the rows of the
record.

**The head** says how the survey stands (at work and by when it ends, ended
and after how long, or ended with no survey and why) and what the record holds
in counts.

**Under the head** the page follows the survey:

- **What is established**: the survey's words, and one sentence made from the
  notes with the best a noted work claims on the measure beside the best of
  this work.
- **Lines of work**: each line with what the survey says of it, and under that
  the works noted in the line, the earliest first, each by who wrote it and
  when (the names as the note has them), with what it adds. The works come
  from the notes, so the lines fill while the survey is still at work.
- **Open in the literature**, **Looked for and not found** and **Could not be
  read**: the survey's words. A part the survey wrote under a heading of its
  own is shown under that heading, and a survey with none of the headings is
  shown whole.

**At the foot** are the lists of the record, each shut until a click:

- every noted work by year,
- the searches with their words, how many results each had and who asked,
- the pages that were read and have no note,
- and what a search found and no agent opened.

**Clicks and keys:**

| On | What happens |
|---|---|
| A click on a line | Shuts it to one row. |
| A click on a work, or `J` and `K` | Opens it: its title, its authors, year and kind, what it adds, how it stands to other works, what it claims, what came of running it here, its address, who noted it and when, who read it and where the page is kept, and how many searches found it. |
| A click on the row that says how many more lines there are | Opens that part whole. |

What the survey wrote under "What is established" and under a line of work is
shown by its first paragraph where it is longer than nine rows, with a row
that says how many more lines there are. Words a line began with in bold stay
bold, so the survey's own run-in headings can be found.

## Finish a competition run

In a Rogue Scientist-run model session, a direct request keeps the tool loop
open when the lead returns a plan. Such a request is
`Solve Squares. https://www.kaggle.com/competitions/squares-in-squares`.

Rogue Scientist checks for a completed candidate and a separate checker in the
same project, both observed during the run.

- The checker must return a finite score for that candidate and stage the same
  artifact bytes.
- A plan, an unattached score, or a receipt from before the request leaves the
  task open.
- The session displays a reason if the model reports a blocker, repeatedly
  takes no action, or reaches its configured round limit.
- External submissions still require a separate decision.

Set `ROGUESCIENTIST_LOCAL_CPU_ONLY=1` when launching Rogue Scientist to
restrict Rogue Scientist Compute discovery and dispatch to the local machine.
Kaggle competition metadata and file downloads remain available. The model
provider still supplies inference.

## From a competition to a verified submission file

All of this is run from the project directory. The example is Titanic.

### 1. Find the competition and download its inputs

Find a competition, inspect its evaluation and rules, then download its
inputs.

```sh
roguescientist research kaggle search titanic --joined
roguescientist research kaggle inspect titanic
roguescientist research kaggle download titanic > data.json
```

Rogue Scientist hashes the downloaded archive, checksums the extracted files,
and reports the snapshot directory. A repeated download verifies and reuses
that directory.

| Command or flag | What it does |
|---|---|
| `--refresh` | Asks Kaggle for the current archive. |
| `files`, `notebooks`, `discussions`, `leaderboard`, `submissions` | Read the corresponding competition records. |
| `kaggle notebook OWNER/NOTEBOOK[/VERSION]` | Retrieves notebook code. Downloading a notebook only copies its files. |
| `kaggle discussion COMPETITION TOPIC_ID` | Retrieves messages. |

Rules acceptance stays with the account holder. [Kaggle
competitions](https://github.com/Kaggle/kaggle-cli/blob/main/docs/competitions.md)
· [Kaggle
notebooks](https://github.com/Kaggle/kaggle-cli/blob/main/docs/kernels.md)

### 2. Run the methods

For Titanic, copy `titanic.py` and `check_titanic.py` from `examples/research`
into your project. Use the same snapshot for both runs.

```sh
snapshot=$(python3 -c 'import json,os; print(os.path.relpath(json.load(open("data.json"))["directory"]))')
for method in majority sex; do
  roguescientist compute submit --name "Titanic $method" --input titanic.py --input "$snapshot" \
    --output holdout.csv --output submission.csv -- python3 titanic.py "$method" "$snapshot"
done
```

Use the returned job ID with `compute wait`.

### 3. Check the result with a second job

To verify the sex-based rule, set `best` to that run's ID. The checker
independently reconstructs the holdout and checks the full competition file
against the official sample.

```sh
result=".roguescientist-compute/$best"
roguescientist compute submit --name "Check Titanic predictions" --input check_titanic.py \
  --input "$snapshot" --input "$result/holdout.csv" --input "$result/submission.csv" \
  -- python3 check_titanic.py "$snapshot" "$result"
```

### 4. Verify

After the checker completes, use
`roguescientist research verify "$best" CHECKER_JOB_ID`. Rogue Scientist
requires:

- a completed second job,
- a `verified_local` metric naming the subject job,
- and a matching checksum for at least one subject artifact staged by the
  checker. Where the checker staged files of the subject that differ, its
  metric names the one it checked in `subjectFile`, and the score is that
  file's alone (with the same bytes under another name). Where it names
  none, or one it did not stage, nothing is verified and the command says
  so: that a file was staged does not say it was read.

The checker determines whether the evaluation itself is sound.

Use `research evidence JOB_ID` for the command, recorded metrics, staged input
hashes, current artifact hashes and linked receipts. Jobs run directly in the
project without declared inputs have no input snapshot.

## From a Hub revision to a local experiment

Search the Hub, then inspect an item for its card, files and estimates.

- `--revision` names the revision to read. Downloads resolve it to a commit.
- `roguescientist research hf cache` lists revisions in the shared Hub cache.

```sh
roguescientist research hf search model facebook-fasttext-language-identification-lid.176.ftz
roguescientist research hf inspect dataset papluca/language-identification
roguescientist research hf preview dataset papluca/language-identification --split test --limit 3
```

| Command or flag | What it reports |
|---|---|
| `hf preview` | Available configs, splits and schema. If the provider omits a schema, Rogue Scientist labels the schema inferred from the sample. |
| `--stream --limit N` | Added to the preview: up to N JSON Lines without downloading the whole split. |
| `hf estimate` | Selected weight file sizes and, when available, parameter count and FP16 parameter storage. Actual runtime memory depends on the model, batch and workload. |

[Hub CLI](https://huggingface.co/docs/huggingface_hub/en/guides/cli)

### Reproduce the language identification run

Copy `examples/research/language_id.py` into the project. Download and stage
the two pinned files, then submit them to the same local Compute worker.

```sh
roguescientist research hf download model Serkan007/facebook-fasttext-language-identification-lid.176.ftz \
  lid.176.ftz --revision 6dd7746e0cf2c6a328b718bb83a06b16e61131d9 --stage > model.json
roguescientist research hf download dataset papluca/language-identification test.csv \
  --revision aa56583bf2bc52b0565770607d6fc3faebecf9e2 --stage > data.json
model=$(python3 -c 'import json; print(json.load(open("model.json"))["files"][0]["projectPath"])')
data=$(python3 -c 'import json; print(json.load(open("data.json"))["files"][0]["projectPath"])')
roguescientist compute submit --name "Language identification" --input language_id.py \
  --input "$model" --input "$data" --input model.json --input data.json --output predictions.csv \
  -- uv run --no-config --no-project --python 3.12 --script language_id.py "$model" "$data"
```

## Record the choice behind a scored trial

The lead records its choice of model and machine before it launches a
candidate, and Rogue Scientist compares the candidate with a baseline.

1. Start from a completed baseline job in the same project.
2. Give the lead the objective, score direction and compute constraints.
3. For a local CPU task, the lead can check the machine with
   `roguescientist compute resources --provider local --json`, work alone or
   request a helper, and record its choice before launching a candidate.
4. Pass `--decision plan.json` to `roguescientist compute submit`.
5. Use the same workload and metric for both jobs.

### The plan file

The plan contains the lead session ID, helper session IDs, the two reasons,
the baseline job ID and the direction. Rogue Scientist tells the lead its
session ID and returns helper IDs with helper reports. An empty helper list
records a solo decision.

```json
{
  "session": "LEAD_SESSION_ID",
  "helpers": [],
  "modelReason": "I can test this deterministic change directly against the checker.",
  "machineReason": "The packing checker uses CPU geometry and fits in local RAM.",
  "baseline": "BASELINE_JOB_ID",
  "direction": "min"
}
```

### What is compared

The worker compares the final finite local `score` with the baseline and saves
an improved, tied, worse or unscored outcome. Positive improvement means
better in either direction.

- In Rogue Scientist, open **Compute → Jobs → Decision** for the machine,
  models, reasons and local result.
- `roguescientist research evidence JOB_ID` also includes the independently
  verified comparison once both jobs have verification receipts.

The comparison describes the whole attempt. Measuring a helper's individual
contribution requires a separate controlled experiment.

### What the Board shows

Rogue Scientist loads its scored-experiment skill for competition runs in the
model harness.

- The Board follows the conversation's Compute jobs, including baseline and
  checker jobs.
- It keeps failed attempts and checker errors visible.
- A verification receipt attaches to the artifact bytes that were checked.
  Editing or removing those bytes changes the Board status to **Needs
  verification again**.

**Coverage.** For countable work, the checker can add `coverage` to its
`verified_local` metrics row:

| Field | What it is |
|---|---|
| `accepted` | Distinct cases the candidate actually supplied and passed. |
| `total` | The evaluation population. |
| `unit` | The case name. |
| `fallback` | Optional: cases given a default result. |

The Board shows **Coverage not reported by checker** when these figures are
unavailable.

**Classification.** The Board can compare a verified validation, holdout, or
out-of-fold prediction CSV with the checker's staged label CSV (or, once the
checker has ended and its copy is removed, with the project's file when its
bytes are still those the checker was given).

- It shows a confusion matrix only when the joined IDs reproduce the receipt's
  accuracy and coverage.
- With matching baseline predictions it also counts corrected and newly wrong
  cases.
- Press **E** on the Board to see the misclassified IDs.
- Unlabeled submission predictions are excluded.

## When a job fails

**A job that cannot start** is refused when it is submitted, and no job is
made of it. Both refusals end with "Nothing was started."

| Where | What is refused |
|---|---|
| On this computer | A program that is not there: the refusal names the versions of it that are (`python3` where `python` was asked for). |
| On another machine | The script the command starts, when that file belongs to the project and was not named as an input. |

**A job that started and failed** says why in one line: Rogue Scientist's own
reason where it has one, otherwise the last line the program wrote, such as
the closing line of a Python traceback.

- The Compute pane shows that line under the failed job, and
  `roguescientist compute status` and `roguescientist compute jobs` print it
  with the job.
- The log of a job that failed on this computer also says which programs the
  project's other jobs ended well with, and how many each: a project can hold
  two Pythons with different packages, and a script started with the wrong one
  fails on its first import.

Every job can read its own id from `ROGUESCIENTIST_JOB_ID`, on each machine.

## Jobs on Kaggle and Hugging Face

Who may start a job on a machine beyond this computer:

| Machine | Who starts a job |
|---|---|
| Kaggle | Agents, by themselves. |
| Colab's free machine (`roguescientist compute allocate`) | Agents, by themselves. |
| Hugging Face, on an account that pays from prepaid credit ([below](#run-on-hugging-face-compute)) | Agents, by themselves. |
| Colab units, and a Hugging Face account billed after use | They cost money, so they are yours to approve in **Compute**. |

### Kaggle

Kaggle is the free machine beside this computer: it suits a long run that
should not hold this computer, and it starts in minutes, not seconds.

**Send a job there.** Select **Compute → Resources → Run on Kaggle CPU**, or
pass `--runtime kaggle` to `compute submit`.

- Rogue Scientist creates a private, versioned Kaggle script with internet
  access disabled.
- It runs on processors, or with a GPU when the job says it needs one
  (`--needs gpu`, within the account's weekly GPU hours).
- Kaggle retains the notebook in your account. Only send files suitable for
  that private workspace.
- The job uses the existing Compute worker, artifact directory and metrics
  board.
- An explicit `--minutes` sets the notebook time limit. The default is ten
  minutes.

**Sizes.**

| What | Limit |
|---|---|
| Declared inputs that travel inside the script | While the script stays under 768 KiB, which is about 0.4 MiB of files. |
| Declared inputs beyond that | Up to 1 GiB, packed into one archive and uploaded as a private dataset attached to the script. Rogue Scientist deletes that dataset when the job has ended. |
| What the job writes | Comes back as files, up to 1 GiB including metrics. |
| Final logs | 32 KiB. |

A job larger than the limit is refused when it is submitted, with the sizes,
and nothing is started.

**Data that Kaggle holds already** is attached on Kaggle and never sent from
this computer.

| Flag | What it gives the job |
|---|---|
| `--competition NAME` | A competition's own files, by the short name in the competition's address. |
| `--dataset OWNER/NAME` | A dataset. |

- Both can be repeated.
- Kaggle attaches a competition's data only for an account that has joined the
  competition and accepted its rules.
- The files appear under `/kaggle/input`, and the job's log begins with where
  each one is. If Kaggle does not attach something, the log says so.
- Attaching data is not a submission to the competition.
- If Kaggle could not remove the dataset Rogue Scientist uploaded for a job,
  the job's log names it so you can remove it.

**While it runs, and when it ends.**

- A Kaggle job has no network, so nothing can be read from it while it runs.
- When it ends, the job reports how much of the machine's processors, memory
  and GPU its command used, and the pane and the agent both see that.
- The Compute pane shows the account's weekly GPU hours as Kaggle reports
  them, and the agent is told the same number.
- Account eligibility and remaining quota are determined by Kaggle. Rogue
  Scientist records elapsed time. Kaggle quota consumption is unknown unless
  confirmed by the provider.

**Stopping and recovering.**

- Stopping a Kaggle job removes its notebook from your account, together with
  the files that were sent, so nothing of a stopped job comes back. Rogue
  Scientist only ever removes a notebook it made for that job.
- Stop may report that remote completion is unconfirmed. Use the notebook on
  Kaggle to check it, then `compute recover JOB_ID` to reconcile a confirmed
  version. Recovery never creates another notebook.

### Run on Hugging Face compute

The provider requires an eligible account with a positive credit balance.
[Hugging Face Jobs
guide](https://huggingface.co/docs/huggingface_hub/en/guides/jobs)

**Connect, once.**

1. Open **Laboratory → Compute → Resources → Hugging Face Jobs**.
2. Choose **Connect Hugging Face**.
3. Choose **Log in with your browser**, then use **Open in browser** or **Copy
   link** in the terminal pane. **Copy code** copies the separate device code
   requested by Hugging Face.
4. Refresh Resources after signing in.

For ordinary terminal text in the Mac app, drag to select it and press **⌘C**.
**Hardware and prices** reads the current catalog, including CPU and GPU
flavors.

**Run a job.**

1. Choose **Run on Hugging Face** and enter a container image, hardware
   flavor, command and whole-minute time limit. The prefilled CPU example
   prints 5050.
2. Review the account, current per-minute rate, time limit, estimated compute
   cost and command.
3. **Start paid job** approves one execution. Rogue Scientist checks the
   account and rate again before dispatch.

The estimate is based on the quoted rate. Billing is managed by Hugging Face.

**Follow it.** Use **Compute → Jobs** to follow the job, stop it, or recover
monitoring after an interruption.

- The Hub enforces a server-side timeout.
- At completion Rogue Scientist saves the last 200 console lines (up to 32 Ki
  characters) as `hf-output.txt` under the job's local artifacts.
- The command runs inside the selected image, so include its dependencies in
  that image.

**Inputs and outputs.** A job may name `inputs` and `outputs`, as on any other
machine.

- Rogue Scientist packs the inputs (up to 1 GiB), uploads them to a private
  dataset repository of your account named `roguescientist-jobs`, and the job
  fetches them before the command starts.
- What the command writes comes back the same way, and the job's folder in
  that repository is deleted when the job has ended.
- Hugging Face takes 320 commits an hour to that repository. A job makes at
  most three: its inputs, what it wrote together with its result, and the
  removal of its folder. A job that wrote nothing sends nothing back, and
  the last line of its console says what it came to. Refused for the rate,
  a commit waits as long as Hugging Face says and is sent again, while the
  job's time lasts; a wait past the job's end fails the job, in Hugging
  Face's words. In run sr2 (December 17), with four commits a job, 25 of
  120 jobs failed while sending back what they wrote.
- The image needs Python 3 for this.
- To fetch and return the files, the container receives your Hub token as a
  job secret, and the review dialog says so. The command itself is started
  without the token.
- A job without inputs and outputs runs as before, and no token is forwarded.
- Bucket mounts are outside this version.

**Jobs an agent starts by itself.** On an account that pays from prepaid
credit, an agent may start Hugging Face jobs by itself:

```sh
roguescientist compute submit --runtime hf --flavor NAME --image IMAGE --minutes N
```

- Prepaid credit is all that such an account can spend, so nothing can be
  charged beyond it.
- Rogue Scientist reads the balance from Hugging Face before each job, keeps
  back what the jobs still running can cost, and refuses a job whose longest
  run could cost more than what is free.
- The agent that leads the work is told the balance, the part of it that ends
  first and the price of each machine, and chooses from that.
- `roguescientist compute credit` prints the balance and
  `roguescientist compute prices` lists the machines. The Compute pane shows
  the same balance on the Hugging Face line.
- On an account billed after use, every job is still yours to approve in the
  pane.

## External submissions and publication

A completed job's artifacts stay in the project. Preparing a submission or a
publication snapshots the selected artifact and its evidence locally. The
person sends it, from the Inbox.

### Prepare a request

An agent or a person in a shell prepares one with one of these forms.

```sh
roguescientist research prepare kaggle COMPETITION JOB_ID submission.csv
roguescientist research prepare dataset OWNER/REPO JOB_ID predictions.csv evaluations/predictions.csv
roguescientist research prepare model OWNER/REPO JOB_ID model.bin weights/model.bin
```

- CSV preparation checks headers, row count, missing cells, and recognizable
  ID columns against the competition's downloaded sample. If more than one
  sample is possible, pass `--sample FILE`.
- Competition-specific value ranges and scoring belong in the experiment's
  verifier.
- This version supports CSV competitions with a static reference sample.
- For the Hub, choose an existing model or dataset repository you can write
  to. Rogue Scientist records its visibility and parent commit and checks both
  again before upload.

### Where the request waits

A request waits in the Inbox (`F4`), under "Needs you", with the permissions
and questions that wait there: the top bar counts it in "● 1 needs you".

- Its row says the score of the file and where it goes ("Send  124,542 to
  Kaggle").
- The command **Review submission and publication requests** opens the Inbox
  too.
- The answer of `research prepare` says to the agent where the person
  approves.

One request waits for a destination, the newest. A request that is prepared
takes the place of those that waited for the same competition, or for the same
file of a model or a dataset: they are withdrawn in the same step, and the
answer of `research prepare` says how many. A competition takes a file whatever
its name, so for Kaggle the name plays no part.

### The card of a request

Under the list the request is a card.

- Its first line says what is asked ("Send to Kaggle?") and where the file
  would go.
- Below stand the score the file has here, what was checked of it ("valid
  1,000 of 1,000", or the rows of the file where no check said more), when it
  was made ready, and one line about what the file is: the words the agent
  gave with `--note`, or else the name of the job the file came from.
- "score here" is the score of a check of these very bytes: the check of the
  job counts only where its evidence holds the checksum of the file of the
  request. A job that wrote two files and had one of them checked gives the
  other no checked score. Where no check was of these bytes, the card says
  "score of its job" with the number the job itself wrote last. That is the
  usual case: a request prepared from a job that scored its own file, with
  no second job that checked it, reads "score of its job".

| Key | What it does |
|---|---|
| `S`, or a click on **Send** | Asks once more and sends the frozen bytes. |
| `X`, or **Remove** | Withdraws the request. |

A request that was sent stays under "Earlier", with when it was sent and the
score the provider gave it. A request that was removed or replaced is not
shown.

The file's byte count, checksum and job are kept with the request
(`roguescientist research requests`) and are not on the card.

### After it is sent

- For Kaggle, Rogue Scientist saves the provider submission reference.
- When Kaggle has scored a submission the person sent, Rogue Scientist says
  the public and private score to the agent that leads in that project, once.
  Where the file had a score here when it was prepared, the same message says
  how far Kaggle's public score is from it, and how many times the noise of
  the project's measure that is: "The file scored 0.8492 here when it was
  prepared: Kaggle's public score is 0.05016 below that, 13 times the noise of
  the measure here when the file was prepared (0.004)." A fact, with no
  advice. The noise is the one the score file held when the request was
  prepared, kept with the request: where none was kept, the sentence leaves
  the noise out. Where the number is the job's own and no check of these
  bytes, the sentence begins "The job that made the file wrote 0.8492 as its
  score here". A score counts as said once it has been handed to the lead,
  not before.
- Use `research scores RELEASE_ID` to refresh public and private scores when
  Kaggle supplies them.
- Historical submissions have their own provider references.
- Rogue Scientist only attributes a leaderboard result to a job through its
  receipt.

### Who may write outside

- The agent CLI exposes preparation and inspection. External writes through
  Rogue Scientist require the interactive workspace.
- Ordinary shell permissions still apply to agents running other software
  directly.
- A request with an uncertain response is locked against automatic retry.
  Inspect the destination before preparing another request.

## What the Board picked in two real runs

On December 6, 2026, GPT via Codex led two fresh projects in Rogue Scientist.

- Each prompt contained just "Solve Squares" or "Solve Titanic" and the
  corresponding Kaggle competition link.
- Rogue Scientist ran the jobs on the local CPU.
- The lead wrote a brief and score records.
- Neither prompt requested a plot, and the lead supplied no chart layout.
- Both scores below come from independent local checker jobs.
- Neither run submitted to Kaggle.

### Squares in Squares

| | Score |
|---|---|
| Grid baseline | **28.9376699166** |
| Candidate | **28.0772402955**, a **2.97% reduction** |

The checker accepted all **1,000 puzzles**, covering **500,500 square
placements** with zero fallback. Compared with the grid, 30 puzzles changed
and 970 stayed the same.

- **During the run**, the Board drew the score history from
  `roguescientist-score.jsonl` and showed job status, verification and puzzle
  coverage.
- **When the same session reopened with the visual fixes**, Rogue Scientist
  recognized the baseline and candidate packing files. It drew the two layouts
  at the same scale and made all 30 changed puzzle IDs selectable. For puzzle
  5, the enclosing side fell from 3 to 2.7071533.

Candidate `job-b17bd776607448b8` · checker `job-854fe586199142f4`.

### Titanic

On a fixed, stratified 25% validation split:

| Method | Result |
|---|---|
| Sex-only baseline | **171 of 223** passengers right (76.68%) |
| Logistic regression | **184 of 223** right (**82.51%**), a gain of **5.83 percentage points** |
| Random forest | 80.27% |
| Gradient boosting | 79.82% |

The checker also checked the format and IDs of all 418 test predictions.
Kaggle withholds those labels, so the accuracy above applies only to the 223
validation passengers.

- **During the run**, the Board drew a baseline and verified-score line and
  bars for candidate scores from Compute. When the lead wrote the score file,
  the accuracy chart replaced the Compute view.
- **After the fixes**, reopening that session kept the candidate comparison
  and added a confusion matrix by joining the checked predictions to the
  validation labels. It counted **20 baseline mistakes corrected**, **7
  previously correct predictions now wrong**, and **39 remaining errors**.
  Press **E** to see those passengers.

Candidate `job-2987f5606972443d` · checker `job-bdbdf19aa1dc4977`.

An earlier run measured 756 of 891 correct using out-of-fold predictions, but
its test launcher blocked the command that attached verification. The result
documented above comes from the fresh repeat with a completed receipt.
