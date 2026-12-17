# Workspace

How the screen is laid out, what the keys do, and how to read what you
see. For how a research run goes, read [Research](research.md).

On this page:
[Modes](#modes) ·
[Keys](#keys) ·
[Conversations](#conversations) ·
[The Inbox](#the-inbox) ·
[The welcome screen](#the-welcome-screen) ·
[Agents and teams](#agents-and-teams) ·
[From a shell](#from-a-shell) ·
[The Board](#the-board) ·
[Ideas](#the-ideas-pane) ·
[Spent](#the-spent-pane) ·
[Analytics and Prior work](#analytics-and-prior-work)

## Modes

A tab has a project directory and a mode.

| Mode | What it is for | What opens |
| --- | --- | --- |
| General | Talking to an agent and working in the project | The conversation |
| Laboratory | Research toward a measure | The lead's conversation, Compute, Sub agents, Ideas and the Board |

Switch modes from the menu (`Ctrl+G` `o`). Conversations stay open and
their agents learn the mode on their next turn.
[How Laboratory mode runs](research.md)

## Keys

| Do this | With |
|---|---|
| Send a prompt | type, `Enter` (`Ctrl+J` for a new line) |
| Stop a running turn | `Ctrl+C` |
| Set a goal the agent is kept at | `/goal` and what should be reached |
| Tell a working agent something before its next step | `/steer` and what it should know |
| Switch the tab between General and Laboratory mode | `Ctrl+G` `o` |
| Open commands | `Ctrl+P` |
| Open the menu | `Ctrl+G` |
| New conversation in a split | `Ctrl+G` `n` |
| Split right / down, stack, float | `Ctrl+G` `p` then `r` / `d` / `s` / `a` |
| Move focus | `Ctrl+G` then an arrow, or click |
| Resize | `Ctrl+G` `r` then arrows, or drag the edge of a pane's frame |
| Maximize / restore | `Ctrl+G` `z` |
| Tabs | `Ctrl+G` `t` then `n` new, `r` rename, `x` close, `u` reopen. Use `Ctrl+G` `1` through `9` to switch |
| Browse and reopen sessions | `F2` |
| Choose a provider and model | `F3` |
| What needs me? (the Inbox) | `F4` |
| Open the Agents pane | `Ctrl+G` `p` `o` |
| Compute resources, runtimes, and experiment jobs in Laboratory | `Ctrl+G` `p` `c` |
| Activity log | `F5` |
| Run agents together | `Ctrl+G` `c` |
| Stop every running agent | `Ctrl+P`, then "Stop every running agent" |
| Keep an agent working for a time you name | `Ctrl+P`, then "Keep this agent working" |
| Settings, themes | `Ctrl+G` `e` |
| Help | `F1` |
| Quit | `Ctrl+Q`. Where agents work, a message is unsent or jobs still run, it asks first. With jobs at work it offers two ways to quit: stop them, or let them go on without the window |

Change global keys in Settings or in the [configuration file](configuration.md#keys).

## Conversations

Replies stream as Markdown. Open a tool call to see its output or diff. In
Laboratory mode, activity between your messages folds into an expandable
row.

A prompt entered during a turn is queued. If the turn is stopped or fails,
Rogue Scientist puts the prompt back in the message box.

### Who spoke

Who spoke is read at the left edge.

| Row | How it is headed |
| --- | --- |
| What you wrote | "You" |
| A reply | The icon of the company whose model wrote it and the agent's short name, with a thin rule to the edge. Its first sentence is bold |
| What Rogue Scientist says by itself | Its own icon, the character's face |
| A new best | How far it moved, with the last few bests as a small chart |
| A day that ends | A rule that names the day that begins |
| A message or a reply as one line, under "Since then" or an opened stretch of work | The agent and Rogue Scientist by their icon alone. A research path and another agent by name, since their mark is the same for all of them |

No row says the time of day. Under "Since then" a blank row stands before
each message that came in to the agent, so that what came in is told from
what the agent then wrote.

An entry that says only that a model reasoned, with none of its reasoning,
is not a row. The row of a file an agent wrote names the file and not how
many lines it gained and lost: opened, the change itself is there. A best
that stands is said once under "Since then": where Rogue Scientist's
message to the agent says how long and from what to what, its note that
other models were asked is not a row beside it.

### Commands in words

A command of Rogue Scientist's own that an agent ran reads in words once
it has ended well.

| The command | What its row says |
| --- | --- |
| Changed the run | What it did: "Started a job on this Mac · 8 min" with the job's name beside it, "Gave near-fit 3 cores of this Mac and Kaggle", "Named a direction", "Stopped a job", "Ended the research path near-fit", "Made a file ready to send to Kaggle" |
| Only read how the run stands | What it read: "Read jobs ×2 · shares · the goal" |
| Failed, still runs, or also ran a program of the agent's own beside its reading | The command as it was written |

Opened, a row shows the command as it was written. A place such a row
names (this Mac, Kaggle, Google Colab, Hugging Face) stands with its own
icon.

While a turn runs, each command that changed the run has a row of its own
and what was only read folds into one row. Once the turn has ended, one
row under the reply says what the turn changed, "4 jobs started on this
Mac and Kaggle · 2 shares given · 1 direction named", and opens to every
step. A turn that only read and computed leaves no such row.

### Cards

Three things are cards.

| Card | One row for each | What a row says | The title says |
| --- | --- | --- | --- |
| The research paths an agent asked for | Path | Its model's icon, how far into its hour it is as a bar, and how it stands | How many are at work, or "not started" |
| The views from outside that Rogue Scientist asked other models for before the first paths, in a run of before 2026-12-15 | Model | "thinking", "answered in 45s" or "failed" | How many are back |
| A skill in use, the literature survey the agent asked for | | Whose model follows it, how many searches, pages and sources so far, and what it reads now | How it stands |

While research paths are at work the line above the place to write says
how many, with a bar for the one that has gone longest.

## The Inbox

The Inbox (`F4`) collects permission requests, questions, failures and
work that ended in the background.

In Laboratory mode a file an agent made ready to send out (a competition
submission, a publication) waits there too, under "Needs you": `S` sends
it after one more question, `X` removes it. See [research](research.md)
for what its card says.

Settings holds the accounts for research, Kaggle and Hugging Face, under
"Accounts for research": how each stands, and Enter to sign in.

## The welcome screen

Rogue Scientist opens a new conversation on launch. Its pane is the
welcome screen.

From 110 columns by 30 rows it is a board across the whole width:

- the character beside the name, "ROGUE" in amber and "SCIENTIST" in the
  colour of the text, the line of what Rogue Scientist is under it, and a
  pill that says how it stands: ready to research, checking agents, or no
  agent yet;
- the message box, with an example of a task while nothing is written,
  the agent and its model under it, and "Press Enter" at the right;
- four cards, each with an icon: Mode, Agents ready (each agent's logo on a
  tile, and "+N" for those that have no room), Folder (the directory, its
  branch and what has changed) and Compute (this computer, Kaggle, Colab
  and Hugging Face on tiles, the cores here and the Kaggle GPU hours left).
  A click on the Colab tile sets up Colab, on the Kaggle tile it opens
  Kaggle's row of Settings. A low pane gives the cards one row each;
- the conversations, of this directory first and then of the others with
  their folder, beside the keys;
- a tip in a frame at the foot.

`Tab` goes to the conversations, the arrows move in them and `Enter` opens
one. A thing asked several times is one row with `×` and how many.

A smaller pane has the same in rows: the name, the message box, the facts
with a word before each, the conversations in one list.

Restore the previous workspace from commands, or set `startup: restore`.
The session picker shows Rogue Scientist conversations and any supported
history found on disk. Reopen a Rogue Scientist conversation by its ID, or
hand off a history to a new conversation.
[Sessions and provider support](providers.md)

## Agents and teams

The Agents pane lists each conversation, its sub agents and its background
commands. It shows what each is doing, elapsed time, and token use where
the provider reports it.

- Closing a pane leaves its agent working.
- Quitting Rogue Scientist stops its agents.
- Compute and lease workers can continue separately.

Start a team from **Run agents together**. The workspace supports parallel
steps, sequential handoffs and implement-and-review workflows. Use
separate worktrees when agents should edit independently.
[Workflow examples](../examples/collaboration.yaml)

## From a shell

| Command | What it does |
| --- | --- |
| `roguescientist run "explain this repository"` | Run one turn in the current directory |
| `roguescientist sessions` | List Rogue Scientist sessions and supported imported histories |
| `roguescientist resume SESSION_ID` | Open a saved conversation. Add a prompt to stay headless |
| `roguescientist status --json` | List agents, usage limits, sessions and anything waiting |
| `roguescientist goal` | Show the active goal for this directory |
| `roguescientist config check` | Validate the config file |
| `roguescientist help run` | Show options for the run command |

## The Board

The Board draws the brief, the score history and the attempts beside the
conversation.

**Where its data comes from.** A single score can come from
`roguescientist-score.jsonl`. Larger experiments can supply a board with
JSON Lines, CSV or TSV data for plots, tables, layouts or saved images.
Rogue Scientist reads these files as they grow and reports missing files
or columns to the agent. Select a score dot to find its attempt.

**The brief.** It stays at the top of the Board. Beside Compute it is as
tall as Compute, so the two end on one line, and it never takes more than
a third of the Board: the chart and the attempts under it stay in sight. A
brief longer than that says "▸ the whole brief" at its right: a click on
it, or `B` on the Board, opens it whole. Beside a list of attempts the
next click shuts it to two rows, and one more shows it as before. Its first
row is the goal: while Rogue Scientist keeps the agent at it, whether it
has a time and how often the agent was sent on, and once it has ended,
since when it is no longer kept and why.

**How wide the work lies.** Under the heading of the Attempts card one row
gives three counts:

| Count | What it means |
| --- | --- |
| "Spread 6.5 of 9 lines" | Over how many lines of work the attempts lie, as if each held the same share: 1 is one line holding everything |
| Directions with no answer | The directions that minds from outside named and that have no answer yet |
| Scores not seen before | How many attempts gave a score the record did not hold already |

In a narrow pane the row takes two rows, or says the spread alone.

**Evidence.** Rogue Scientist keeps context about earlier attempts in the
same directory. It records where a new best came from and can run a judge
you supply. For verified work, the checker is a separate job and its
receipt applies to the exact artifact bytes it checked.
[Research evidence](research.md#record-the-choice-behind-a-scored-trial)

## The Ideas pane

The Ideas pane, under the Board, lists what was thought of in the research
and is neither tried nor set aside yet:

- what the other models named;
- what they thought of and left out of their answers (the row says so);
- what the lead added itself.

The latest is at the top, with who had it at the right. A click opens an
idea: its sentence whole, its field, and the model that had it.

An idea leaves the list when a research path takes it up or the lead sets
it aside, and the edge of the pane keeps the count: "5 waiting · 2
answered", or "none waiting". The list has no length at which it ends, and
it scrolls.

What a research path says it is about to try (`roguescientist ideas "..."`)
is no row here: the path took it up as it said it. Where nothing waits, the
pane counts them: "The research paths said 120 ideas as they took them up.
They are on the Analytics page."

The pane stands under the Board, in seven rows under the attempts. In a
window under 36 rows it is not opened by itself; "Open the Ideas pane" in
commands opens it.

## The Spent pane

The Spent pane, under Sub agents, says what the research has used so far,
and counts while it runs. `roguescientist spent` says the same in words,
for the lead.

Four figures stand side by side, each with its largest part under it in
the colour of that service:

| Figure | What it counts |
| --- | --- |
| Agents | The time agents were in turns |
| Tokens sent | The tokens they sent |
| Compute | The time jobs ran |
| Money | Two figures with their words, below |

**The two figures of money.**

- "At list price" is what the tokens would cost through each service's
  paid API. A plan does not bill by the token, so this is what the run
  used and not what was paid.
- "Paid" is what left an account, as the jobs on a paid machine said, with
  the credit that is left where the service says it.

The edge of the pane says how long the research was worked on, and
"counting" while an agent or a job is at work.

A click opens the rest: every model with what it sent, how much of that
came from a cache, what came back and its list price, the jobs by where
they ran, and a plain line for what is not known. Made taller by the
person, the pane shows a bar for each figure, split by who used it, and
every part.

**Its place.** It takes five rows at the foot of the column. Compute takes
a quarter of the rows above it and Sub agents all the rest, so that the
tree of the research paths at work has the room: what they do as it
happens is what is watched there. Where no path is at work, the shape of
the tree stands there in faint bars. Of the sub agents that ended, the
pane lists the last round with what came back, and counts the earlier
ones: `F2` lists every conversation.

In a narrow pane each figure is a row, and in a pane of two rows all of it
is one line. In a window under 46 rows the pane is not opened by itself;
"Open the Spent pane" in commands opens it.

## Analytics and Prior work

Both are in the top bar of a Laboratory tab.

**Analytics** is the exploration space of the run. The line at the top
gives its figures: the tries, the ideas, the approaches, the best with who
reached it and when, and how many tries ago the last new best came.

On the left is the **Map of what was tried**. Every attempt and idea sits
by what its note says, so alike notes sit together, and the tries that sit
together are an **approach**. Approaches are numbered by their best, so 1
holds the best of them. The lead's merges of the paths' files are not an
approach: they are kept apart, as one row, and where a merge holds the best
of the run, as on the Santa run, it is in that row and not in 1. The four best approaches and the
one chosen carry a card on the map with their number and name, the name
taken from the note of the best try without the settings at its end. A
line runs from each card to the middle of its tries. Under the map is the
try picked or the approach chosen, and what the colours mean.

A new best shines on the map as brightly as the number of the run's tries it
moved past, and the latest new best shines fully, so a run of hundreds of
small steps is not one glow. The colours of the score begin at the score 95
of every 100 tries beat, so a far first score does not leave every dot the
colour of the best. `c` colours the map by score, by model or by approach,
and `t` draws each path's trail.

Beside the map, each in its own box:

- **How the best was reached**: the first score and each new best after
  it, how far each moved the best, who made it and what was tried. Where
  they are more than the box holds, it shows the first, the latest and
  those that moved the best the most, in the order they came: the latest
  tries are on the Board's attempts panel. Where the best try is within the
  noise of the new best before it, a last row says so.
- **Where the scores landed** counts every eligible score. The end bin
  marked ≤ or ≥ includes the tail outside the map's colour range.
- **How new the tries were** compares each original note to earlier
  attempt notes with usable words. It ignores announcements and map
  positions. A close match means similar wording.
- **Information yield** shows the tries of each approach in the last
  quarter of all attempts, and the score gain they made beyond noise. A
  try counts with a score or without, and a row taken back, measured
  another way or disproved is not a try there; only eligible local scores
  count toward a gain. A new approach needs a second score to measure progress.
  Results from outside are a line of their own, against the best from
  outside before that quarter. The last line counts the approaches with no
  tries there out of all of them, the number at the top of the page.
- **Model territory** shows the share of attempted approaches tried by
  each maker alone and how many were shared. The outlines show where
  those attempts landed.

Where the window is narrow the boxes go under the map. Each takes its room
in the order above, and one that does not fit in what is left is left out,
so at 110 by 36 the map has how the best was reached and Information yield
under it.

The map zooms like a chart in a browser: the wheel zooms round the pointer,
a drag moves it, `+` and `-` zoom round the middle, `z` zooms onto the try
picked or the approach chosen, and `0` or a double click shows all of it.
Past 300 points the whole map is a cloud; zoomed in, more tries are drawn
each as a dot (300 times the zoom, up to 2,000), so the cloud parts into its
tries. Pointing at a try shows a box with who made it and when, its note,
its novelty, the try it is closest to, and how it stood against the best at
the time. A click on a try, a card or a row picks it, `J` and `K` move from
one approach to the next, and `Enter` opens the path it came from. The map uses words and local analysis by default. Configuring an
embedding service explicitly allows Analytics, `roguescientist lines`
and idea matching to send notes, ideas and task excerpts to that service.
The lead's novelty calculation always stays local.
[How it is computed](architecture.md#the-exploration-space)

**Prior work** shows the literature survey of the run:

- how the survey the lead asked for stands;
- what is established;
- the lines of work with the works of each;
- what is open;
- at the foot every work by year, the searches and what no agent opened.

A click shuts a line of work, opens a work, or opens a list. `J` and `K`
move through the works.
[The survey and the page](research.md#the-web-and-the-record-of-prior-work)
