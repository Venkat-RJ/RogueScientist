# Workspace

A tab has a project directory and a mode. General mode is for talking to an
agent and working in the project. Laboratory mode opens the lead's
conversation, Compute, Sub agents, Ideas and the Board. You can switch modes from
the menu. Conversations stay open and their agents learn the mode on their
next turn. [How Laboratory mode runs](research.md)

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
| Resize | `Ctrl+G` `r` then arrows, or drag a border |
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
| Quit | `Ctrl+Q` |

Change global keys in Settings or in the [configuration file](configuration.md#keys).

## Conversations and panes

Replies stream as Markdown. Open a tool call to see its output or diff. In
Laboratory mode, activity between your messages folds into an expandable row.
A prompt entered during a turn is queued. If the turn is stopped or fails,
Rogue Scientist puts the prompt back in the message box. The Inbox collects permission
requests, questions, failures and work that ended in the background. In
Laboratory mode a file an agent made ready to send out (a competition
submission, a publication) waits there too, under "Needs you": `S` sends
it after one more question, `X` removes it. See
[research](research.md) for what its card says.

A command of Rogue Scientist's own that an agent ran reads in words once
it has ended well. One that changed the run says what it did: "Started a
job on this Mac · 8 min" with the job's name beside it, "Gave near-fit 3
cores of this Mac and Kaggle", "Named a direction", "Stopped a job",
"Ended the research path near-fit", "Made a file ready to send to Kaggle".
One that only read how the run stands says what it read: "Read jobs ×2 ·
shares · the goal". Opened, the row shows the command as it was written.
While a turn runs, each command that changed the run has a row of its own
and what was only read folds into one row. Once the turn has ended, one
row under the reply says what the turn changed, "4 jobs started on this
Mac and Kaggle · 2 shares given · 1 direction named", and opens to every
step. A turn that only read and computed leaves no such row. A command
that failed, still runs, or also ran a program of the agent's own beside
its reading is shown as it was written. A place such a row names (this
Mac, Kaggle, Google Colab, Hugging Face) stands with its own icon.

Who spoke is read at the left edge. A reply is headed by the icon of the
company whose model wrote it, the agent's short name and the hour, with a
thin rule to the edge, and its first sentence is bold. What you wrote is
headed "You" and the hour. What Rogue Scientist says by itself begins
with its own icon, the scientist's head. A new best says how far it moved
and shows the last few bests as a small chart. Where a day ends, a rule
names the day that begins. An entry that says only that a model reasoned,
with none of its reasoning, is not a row.

Three things are cards. The research paths an agent asked for: one row
for each with its model's icon, how far into its hour it is as a bar, and
how it stands; the title says how many are at work, or "not started". The
views from outside that Rogue Scientist asks other models for before the
first paths: one row for each model with "thinking", "answered in 45s" or
"failed". A skill in use, the literature survey: whose model follows it,
how many searches, pages and sources so far, and what it reads now. While
research paths are at work the line above the place to write says how
many, with a bar for the one that has gone longest.

Settings holds the accounts for research, Kaggle and Hugging Face, under
"Accounts for research": how each stands, and Enter to sign in.

The Agents pane lists each conversation, its sub agents and its background
commands. It shows what each is doing, elapsed time, and token use where the
provider reports it. Closing a pane leaves its agent working. Quitting Rogue Scientist
stops its agents. Compute and lease workers can continue separately.

Start a team from **Run agents together**. The workspace supports parallel
steps, sequential handoffs and implement-and-review workflows. Use separate
worktrees when agents should edit independently. [Workflow examples](../examples/collaboration.yaml)

Rogue Scientist opens a new conversation on launch. Its pane is the welcome
screen. From 116 columns by 30 rows it is a stage: the scientist beside the
name in large letters, one wide message box in a frame, and under it four
columns, each with a heading and an icon: Mode, Agents ready (each agent with
the icon of the company whose model it runs on, and "+N" for those that have
no room), Folder (the directory, its branch and what has changed) and
Compute. Under them are the conversations of this directory and of the
others side by side. `Tab` goes to
the conversations, the arrows move in them (left and right go from one group
to the other) and `Enter` opens one. A thing asked several times is one row
with `×` and how many. A smaller pane has the same in rows: the name, the
message box, the facts with a word before each, the conversations in one
list.

Restore the previous workspace
from commands, or set `startup: restore`. The session picker shows Rogue Scientist
conversations and any supported history found on disk. Reopen a Rogue Scientist
conversation by its ID, or hand off a history to a new conversation.
[Sessions and provider support](providers.md)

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

## The Board and Analytics

The Board draws the brief, the score history and the attempts beside the
conversation. A single score can come from `roguescientist-score.jsonl`. Larger
experiments can supply a board with JSON Lines, CSV or TSV data for plots,
tables, layouts or saved images. Rogue Scientist reads these files as they grow and
reports missing files or columns to the agent. Select a score dot to find its
attempt.

The brief stays at the top of the Board. Beside Compute it is as tall as
Compute, so the two end on one line, and it never takes more than a third
of the Board: the chart and the attempts under it stay in sight. A brief longer than that
says "▸ the whole brief" at its right: a click on it, or `B` on the Board,
opens it whole. Beside a list of attempts the next click shuts it to two rows,
and one more shows it as before.

The Ideas pane, under the Board, lists what was thought of in the research
and is neither tried nor set aside yet: what the other models named, what
they thought of and left out of their answers (the row says so), and what
the lead added itself. The latest is at the top, with who had it at the
right. A click opens an idea: its sentence whole, its field, and the model
that had it. An idea leaves the list when a research path takes it up or
the lead sets it aside, and the edge of the pane keeps the count: "5
waiting · 2 answered". The list has no length at which it ends, and it
scrolls. In a window under 36 rows the pane is not opened by itself;
"Open the Ideas pane" in commands opens it. It stands under the Board, in
seven rows under the attempts.

The Spent pane, under Sub agents, says what the research has used so far,
and counts while it runs. It takes five rows at the foot of the column.
Compute takes a quarter of the rows above it and Sub agents all the rest,
so that the tree of the research paths at work has the room: what they do
as it happens is what is watched there. Where no path is at work, the
shape of the tree stands there in faint bars. Of the sub agents that
ended, the pane lists the last round with what came back, and counts the
earlier ones: `F2` lists every conversation. In the Spent pane four
figures stand side by side, each with its largest part under it in the colour of that service: the
time agents were in turns, the tokens they sent, the time jobs ran, and
money. Made taller by the person, it shows a bar for each figure, split by
who used it, and every part. The edge of
the pane says how long the research was worked on, and "counting" while an
agent or a job is at work. Money is two figures with their words. "At list
price" is what the tokens would cost through each service's paid API: a
plan does not bill by the token, so this is what the run used and not what
was paid. "Paid" is what left an account, as the jobs on a paid machine
said, with the credit that is left where the service says it. A click
opens the rest: every model with what it sent, how much of that came from
a cache, what came back and its list price, the jobs by where they ran,
and a plain line for what is not known. In a narrow pane each figure is a
row, and in a pane of two rows all of it is one line. In a window under 46
rows the pane is not opened by itself; "Open the Spent pane" in commands
opens it. `roguescientist spent` says the same in words, for the lead.

Under the heading of the Attempts card one row says how wide the work
lies, in three counts. "Spread 6.5 of 9 lines" is over how many lines of
work the attempts lie, as if each held the same share: 1 is one line
holding everything. Beside it stand the directions that minds from outside
named and that have no answer yet, and how many attempts gave a score the
record did not hold already. In a narrow pane the row takes two rows, or
says the spread alone.

Rogue Scientist keeps context about earlier attempts in the same directory. It records
where a new best came from and can run a judge you supply. For verified work,
the checker is a separate job and its receipt applies to the exact artifact
bytes it checked. [Research evidence](research.md#record-the-choice-behind-a-scored-trial)

In a Laboratory tab, open **Analytics** to see research paths grouped by the
words in their tasks, with attempts and improvements for each group.
`roguescientist lines` prints the same grouping. [What the groups mean](architecture.md#lines-of-work)

**Prior work**, beside Analytics in the top bar, shows the literature survey
of the run: how the survey before the first research paths stands, what is
established, the lines of work with the works of each, what is open, and at
the foot every work by year, the searches and what no agent opened. A click
shuts a line of work, opens a work, or opens a list. `J` and `K` move
through the works.
[The survey and the page](research.md#the-web-and-the-record-of-prior-work)
