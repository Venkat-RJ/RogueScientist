# Architecture

Rogue Scientist is the agent harness. A model receives the conversation and the tool definitions; Rogue Scientist executes the tools, applies permissions, persists results and sends the next request. This holds for model endpoints over HTTP and for the signed-in Codex and Claude installations, which Rogue Scientist calls one model request at a time with their own tools turned off. Antigravity is the exception: its CLI runs its own tools and reports calls and permission requests to Rogue Scientist. Histories of other tools can be viewed or handed off explicitly.

```
src/
  main.tsx            entry: dispatches to the interface or the headless CLI
  boot.ts             wires store, config, providers, discovery, workspace, collaboration, compute
  cli.ts              roguescientist run | sessions | resume | status | goal | ideas | path | config
  core/               vocabulary and the session engine. No UI, no provider knowledge
    types.ts            Provider, AgentSession, AgentEvent, Item, Capabilities ...
    reduce.ts           AgentEvent stream -> transcript items (pure)
    lab.ts              sessions, turns, permissions, attention inbox, limits
    bus.ts              topic-based change notification for the UI
  providers/          one file per way of reaching a model
    openai.ts           OpenAI-compatible chat completions, and the tool loop every Rogue Scientist-run model shares
    tools.ts            the tools Rogue Scientist runs for a model: read, write, edit, list, search, run a command
    codex-model.ts      GPT through the signed-in Codex CLI, one model request per call
    codex-thread.ts     one conversation as one thread of Codex's server mode, so that its service reads from cache
    claude-model.ts     Claude through the signed-in Claude Code CLI, one model request per call, the conversation in parts that stay as they were so that its service reads from cache
    cli-reply.ts        reading a reply of those two as text and tool requests; fitting a long conversation
    compact.ts          the summary a model writes of the oldest part of a long conversation, and where it is put
    antigravity.ts      Google's Antigravity CLI, which runs its own tools
    grok-model.ts       Grok through the signed-in Grok Build CLI
    openrouter.ts       OpenRouter with browser sign-in
    nvidia.ts, google.ts, zai.ts, groq.ts, huggingface.ts   hosted model endpoints and account setup
    limits.ts           usage allowances as each provider reports them
    emitter.ts          starting child programs, and the environment they get
    sim.ts              scripted agent for tests
    registry.ts         builds the provider list from config and from what is signed in
  discovery/          read-only indexers for other applications' session files
  store/              SQLite (bun:sqlite): sessions, items, events, attention, runs
  config/             YAML schema, validation, atomic updates
  workspace/          tabs and the layout tree (pure functions) + persistence
  board/              the Board and what is kept around it
    feed.ts             reads the files a board is drawn from, and keeps reading as they grow
    keep.ts             a goal: begins the agent's next turn each time one ends
    pace.ts             the pace of the best score, read from the run's own record
    order.ts            the order of research in the Laboratory, held as preconditions
    memory.ts           tells a new agent what was tried before
    judge.ts            runs the person's judge on the best attempt
    feedback.ts, seen.ts, claims.ts, provenance.ts, second.ts
  collab/             working together
    helpers.ts          sub agents on request, and research paths led by the agent the person talks to
    ideas.ts            what each path is trying now, said in a line before it is run
    runner.ts           workflows: steps, parallel groups, review loops, worktrees
  compute/            machines and jobs
    service.ts          job and lease records, shared by the interface, the agent CLI and the workers
    worker.ts           one detached process per job, which outlives the window
    local.ts, kaggle.ts, colab.ts, hf.ts   the four machines (with kaggle-job.py, colab-worker.py, hf-job.py)
    share.ts            which path may use which machine, allotted by the agent that leads
    now.ts              what this computer is doing right now, as one line an agent can read
    before-job.ts       what must hold before a job starts; reason.ts: why a job failed, in one line
    cli.ts              roguescientist compute
  research/           roguescientist research: Kaggle and Hugging Face inputs, evidence, verification, releases
  ui/                 OpenTUI + React components
    app.tsx             shell, command modes, dialogs, global keys
    workspace-view.tsx  tiles, dividers, floating panes, tab bar
    session-pane.tsx    transcript, permission bar, composer
    home-pane.tsx       the welcome screen: a board from 110 columns by 30 rows, rows in a smaller pane; status-text.ts decides which and what fits
    welcome-icons.tsx   the welcome board's card icons and the logos on tiles; their pixels in kit/tiles.ts
    transcript.tsx      the rows of a conversation: entries, runs of steps, and what passed between two of the person's messages as one row
    board-pane.tsx      the Board of a conversation: brief, charts from files, attempts
    packing-comparison.tsx  the Layouts card of the Board: every layout of the best checked experiment, played
    section.tsx         one frame with rounded corners and its heading in the upper edge
    others-pane.tsx     the Sub agents pane of a Laboratory conversation
    compute-glance.tsx  the Compute pane: machines, bars, running jobs, how the last jobs ended
    kit/chart.tsx       a chart as a picture: real pixels where the terminal shows them, half blocks where not
    kit/raster.ts       lines into pixels, smoothing, and the round numbers of a scale
    kit/welcome-art.ts  the name of the welcome screen, drawn by code at any size in half blocks, in one colour or two
    overlays/           palette, models, sessions, inbox, settings, collaboration, help, themes
bin/roguescientist            the launcher: starts Bun in Rogue Scientist's own directory
bench/                Terminal-Bench through Harbor: the adapter, a pinned runner, a viewer
tools/                capture tooling (PTY + terminal emulator + PNG renderer), previews, the Mac app package
tests/                engine, adapters (scripted peers), discovery, interface parts, command
                      line and end-to-end tests; fixture home
```

On this page:
[The one stream](#the-one-stream) ·
[Capabilities instead of assumptions](#capabilities-instead-of-assumptions) ·
[Sessions, panes and processes are separate things](#sessions-panes-and-processes-are-separate-things) ·
[More than one Rogue Scientist on one home](#more-than-one-rogue-scientist-on-one-home) ·
[What is recorded, and how it is labelled](#what-is-recorded-and-how-it-is-labelled) ·
[Outside the screen](#outside-the-screen) ·
[A command while it runs](#a-command-while-it-runs) ·
[What a turn did](#what-a-turn-did) ·
[The Agents pane](#the-agents-pane) ·
[Layout](#layout) ·
[Attention](#attention) ·
[Sub agents and research paths](#sub-agents-and-research-paths) ·
[Compute](#compute) ·
[Rogue Scientist UI: components, not text](#rogue-scientist-ui-components-not-text) ·
[The board: charts from files, drawn again as they grow](#the-board-charts-from-files-drawn-again-as-they-grow) ·
[Prior work: the web for every agent](#prior-work-the-web-for-every-agent) ·
[Security posture](#security-posture)

## The one stream

Every provider adapter translates its native wire format into `AgentEvent`
(`src/core/types.ts`) and nothing else crosses that boundary:

```
session, turn-start, text-delta, text, reasoning-delta, reasoning,
tool-start, tool-update, tool-end, permission, permission-resolved,
usage, limits, notice, turn-end, closed, raw
```

`reduceItems` folds that stream into transcript items. The same transcript component displays Rogue Scientist’s tool calls for subscription and API models, native tool activity from Antigravity, and saved history from earlier CLI sessions.

## Capabilities instead of assumptions

Each provider declares `Capabilities` (resume, cancel, permissions, models,
switchModel, usage, cost, streaming). The interface reads those flags: a
session whose provider cannot resume is shown as view only; a model change
that the provider cannot do in place becomes an explicit handoff.

## Sessions, panes and processes are separate things

- A **session** is a row in SQLite plus a transcript. It exists whether or not
  anything is showing it.
- A **pane** is a rectangle with an id that shows some content (a session, a
  new-conversation composer, logs, a terminal, a file, a diff, a collaboration
  run). Changing what a pane shows does not touch the session.
- An **agent process** is attached to a session lazily on the first prompt and
  stays attached when the pane is closed or the tab is hidden. It is stopped
  by "Terminate agent process", by removing the session, or when Rogue Scientist exits.

Rogue Scientist has no background service. When it exits, agent processes it started
are stopped (each is asked to stop, and one that does not is stopped
outright), and any turn that was running is marked as interrupted on the next
start. Nothing is described as still running when it is not.

## More than one Rogue Scientist on one home

A second window, `roguescientist run` in another terminal and `roguescientist status` from a
script all open the same database. Three things keep them from stepping on
each other:

- **A mark on the session.** The process that starts a turn writes its own
  mark on the session row, and takes it off when the turn ends. A session
  that carries another process's mark is shown, never driven: sending,
  stopping, answering, renaming and removing are refused there with a
  sentence that says where the turn runs.
- **A lock the operating system holds.** Each process holds a lock on
  `roguescientist.db.<mark>.lock` for as long as it lives. A mark whose lock is no
  longer held belongs to a process that is gone, so its turn is recorded as
  interrupted. That is how a crash is told from work in progress, without
  timeouts.
- **Order that does not depend on who wrote.** Transcript entries are stored
  in the order of a number given by the process that runs the turn. A line
  written by a watching process takes the number of the last stored entry, so
  it stays where it was written and is never sorted in among later entries.

What a second process shows of a turn it does not run comes from the store,
read at most twice a second. Open faults and edge cases are tracked in
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

A write that fails (a database that is read-only or full) never loses a
prompt or a turn: the conversation says it is not being saved, Rogue Scientist tries
again every two seconds, and says when it is being saved again.

## What is recorded, and how it is labelled

Every persisted row carries a `source`:

| source | meaning |
|---|---|
| `user` | typed by the person at the keyboard |
| `agent` | generated by a model: a claim |
| `tool` | observed output of a tool the agent ran |
| `roguescientist` | produced by Rogue Scientist (lifecycle, notices) |
| `collab` | a message Rogue Scientist routed between agents |
| `native-history` | read from another application's session file |

The end of a turn is logged as one of three different facts and never merged:
`process.*` (the connection opened or closed), `turn.completed` with source
`agent` ("the agent reported the turn complete"), and tool results with source
`tool`. Rogue Scientist does not turn an agent's "done" into "verified".

Token counts and costs are shown only when the provider reports them. Claude
Code reports a notional dollar figure even on a subscription; Rogue Scientist stores it
but the interface shows token usage, not spend.

How much of an account's usage allowance is spent is also what the provider
says, and nothing is estimated. Codex reports its windows together (the share
used of a 5 hour and a weekly window, each with the time it starts afresh);
Claude Code reports one window at a time; Antigravity writes a used-up
allowance as an ordinary reply, which is read as the notice it is and not as
an answer, and `agy usage` prints four windows, a week and five hours for
each of its two groups of models ("Gemini" and "Claude and GPT"), which are
read when Rogue Scientist starts and after each turn of Antigravity
(`antigravityUsage`). `src/core/limits.ts` makes all of them into named windows, the
lab keeps the last word for each agent (and in the store, so a restart still
knows it), and an update replaces only the windows it names. No research path
is started on a provider whose limit is reached, until the window it named
has passed. One group of Antigravity used up is not a limit of the provider,
since the other group still answers: the lead reads it beside Antigravity in
the list of models it may give a path, with the time the window starts afresh
(`fullWindowsWords`). The status line
shows the allowance of the agent in focus as its last part, which gives way
after the directory, first to its most used window alone and then whole.
Of an agent that counts its models apart, only the windows of the model in
use are shown: a window's name says its group ("Gemini 5 h", Claude's "week
(Opus)"), and it holds for a model whose id has a word of that group
(`windowsOf`). On the welcome screen the model in use is the one a new
conversation would start with.
From 80 percent used, or once an agent says a limit is
reached, the line is coloured, says when the window resets, is kept at every
width (the most used window alone where the whole does not fit), and is that
agent's whatever pane is in focus. The allowance of the agent in focus is
still said beside it where that one has room to spare
(`allowancesSaid` in `src/ui/status-text.ts`): in run sr2, Codex at its limit
hid the Gemini windows of the lead for the rest of the run. A reached limit is also
written to the activity log. `roguescientist status` lists the same, with the time the
agent said it.

## Outside the screen

A person running agents is often looking at something else. `src/ui/outside.ts`
says what goes on in three places a terminal shows outside Rogue Scientist's own screen,
each ignored by a terminal that does not know it:

- the window or tab title puts what waits first, because a tab shows only its
  first words: "● 1 needs you · 2 working · Rogue Scientist · webshop";
- the program status (OSC 7501): blocked on a permission or a question, error
  after a failed turn, working, done, or idle, with one line of what it is;
- a desktop notification (OpenTUI's `triggerNotification`, which writes OSC 99,
  777 or 9 as the terminal allows) when an agent asks for permission, asks a
  question, fails or says a usage limit is reached, and when a turn of 30
  seconds or more ends, while the terminal says it is not in front. A terminal
  that does not report focus gets the asks and failures only. Several close
  together are said as one.

What was waiting when Rogue Scientist started is not news and is not notified. On the way
out the title and the program status are given back to the terminal.

## A command while it runs

A tool row that is running shows how long it has run, and the time goes up
each second. Only a running row keeps a clock: the row is its own component
with a one-second timer, so the rest of the conversation is not drawn again.
Time spent waiting for the person to answer a request is not counted.

Under the row is the last line the command printed that has any text, as a
terminal would leave it. Colours and other control codes are removed, and when
a line is rewritten with carriage returns (a progress bar), only its last
version is kept. In a row narrower than 22 columns only the last line of
output is shown. A time on another day is said as a day ("on 4 Dec", and "in
Dec 2025" for another year).

When a command's title cannot show all of it (a script of several lines such
as `python - <<EOF`, or a line too long for the title), the whole command is
kept as its shell reads it. An opened row shows the code above the output. A
command of nine lines or more is folded to its first six, and opening the row
again shows up to 400 lines.

A command that exited 0 but printed warnings shows "exit 0 · 4 warnings" in
the warning colour, and an opened row shows the first three of those lines.
Only plain signals count: a Warning name (UserWarning, RuntimeWarning),
`warning:`, `WARNING:`, `WARN` or `[ERROR]`; an error named at the start of a
line (`ValueError: ...`, `error: ...`, `error[E0308]: ...`) that is not a
number (`Error: 0.12` is not counted); a compiler's `file:3:5: error:`; a
traceback, counted once with its frames and the exception that ends it; and
nan or inf where a value belongs (`loss = nan`, but not `checking for nan
values`). When the output was too long to keep whole, the count reads "4+
warnings". A warning in Python's own form (`sweep.py:12: UserWarning: ...`)
counts once: the line of code printed under it, more indented, is part of it,
even when that line names a Warning again. `WARNING` and `WARN` in capitals
count wherever they stand on the line, as log levels do (`- root - WARNING -`,
`| WARNING |`). A count of none, as a build's summary says it (`0
Warning(s)`, `0 errors`), is not a warning. A row of nothing but nan or inf
(`[nan nan nan]`) is one.

A reply of a model that Rogue Scientist calls through a signed-in CLI is read as text
and tool requests (`src/providers/cli-reply.ts`). A reply that cannot be read
is asked for once more. A Codex call that ends with no reply says why in its
own words, from its answer or from its log, and is asked once more when it
gave no reason. Codex takes 1,048,576 characters at once: a conversation that
outgrows this is shortened in what the model is sent (the oldest command
outputs first, then old tool arguments, then the oldest messages), and a
notice in the conversation says so. What the person sees is unchanged.

Before anything is cut, the model is asked for a summary
(`src/providers/compact.ts`, called from `ModelSession.complete` in
`openai.ts`, so it holds for every model). `spanToSummarise` chooses the
part: after the task that began the conversation, up to the latest three
tenths, never past the model's last reply and never between a request and
its results. `summaryAsk` hands that part over with each long output given
by its beginning and end, and what was said to the agent given four times
as much. `putSummary` puts the answer in the part's place. It happens on a
refusal for size (an endpoint's status, or the words of a model's own
command, read by `refusedForSize`), when a conversation has grown again
past the size learned from a refusal, and when a model's own count says
four fifths of its room is full (`CROWDED`). One summary is written for a
reply at most; what is still too large is cut as above.

## What a turn did

**An exit that answers a question is not a failure.** Rogue Scientist reads the last
program of a command line: after `cd ... &&`, without the variables and the
`env`, `time` or `nohup` in front of it, the last stage of a pipe, and the last
command inside a subshell. Exit status 1 of rg, grep, egrep and fgrep reads "no
match", of diff and cmp "differs", of test, `[` and `[[` "false", and of pgrep
"none". The row keeps the command's own mark and says the word in muted text.
It is not counted as failed on the turn card, in the account of a stretch
nobody watched, or on the status row. In Experiment 026, `rg
no_such_pattern_xyz .` read "no match", and the turn card read "4 commands"
with no failure.

**The conversation is the person and the agent.** Before it is drawn, a
conversation's entries are grouped twice, and nothing stored changes.
`quietRows` (`src/ui/kit/derive.ts`) makes one row of a run of quiet steps.
`stretchRows` (`src/ui/kit/stretch.ts`) then makes one stretch of all that
passed after the answer to the person until the person wrote again: the
agent's replies to its paths and to Rogue Scientist, and what those said. A stretch
is one row that says how long it was and what came; the one that still
goes on is open under "Since then". Under a stretch a message or a reply
is one line (`lineOf`: whose it is and how it begins) that opens to the
row it always was, and the agent's newest reply is whole. `stretchLines`
(`src/ui/transcript.tsx`) gives the rows of a stretch as they are drawn,
for the pane and for the keyboard alike: a message that came in to the
agent begins a group, with a blank row before it, and the note that other
models were asked at a plateau is no row where the message to the agent
follows it. No row of a conversation says the time of day. `cutRows` loads
as many rows as the pane's limit of entries makes and counts a stretch
that is shut as one. `conversationRows` in `src/ui/transcript.tsx` puts
the three together for the pane and for the keyboard; while searching it
gives every entry as a row.

**The conversation's own design.** `src/ui/kit/chat.ts` holds it as plain
functions: the first sentence of a reply as its headline (`withHeadline`,
which leaves a reply alone that opens with a card, a list, a table or a
heading), a new best with how far it moved and a small chart of the last
few (`bestMoved`, `spark`), the bar of a research path, the day between
two entries, and what the two cards of Rogue Scientist's own doing show:
`viewsOf` reads the views from outside from the conversations Rogue
Scientist started with its note ("fresh-mind-…", begun within three
minutes of it; a run of before 2026-12-15, when it asked for them before
the first paths, still holds such a note), `surveyCard` counts the survey's searches, pages and
notes in the project's record of prior work between the survey's start
and its end. `src/ui/chat-cards.tsx` draws the cards (`PathsCard`,
`ViewsCard`, `SkillCard`) and puts the icon of a place before its name in
a row (`Placed`). The pane hands the transcript the sub agent
conversations and the record through `Known`; a card is drawn in place of
the note Rogue Scientist left, and the note's words open under it.
`src/ui/agent-icon.tsx` gives the icon of whose model an agent runs on,
of the service that carries it, and Rogue Scientist's own.

**A command in words.** Two commands in three of a real run were Rogue
Scientist's own, several in one line of shell, and a row of shell is not
read at a glance. `src/ui/kit/acts.ts` reads what such a command says:
`actsOf` finds each call of the program (by its name, by a path that ends
in it, or by a variable of the shell before one of its commands) and
gives it as an act, which changes the run (a job, a batch, a share, a
stop, a path ended, a direction named, set aside or answered, a file made
ready, a check, a question to another model), or as a look, which only
reads it. A loop over named values counts once for each value. It also
says whether the command ran a program that is neither Rogue Scientist's
own nor one that only passes text on (`grep`, `tail`, `cut`): such a
command is more than its looks and is not said as one. `toolSaid` gives
the title of an entry from that, only for a command that ended well and
only from the whole command: an agent of the tool loop keeps it in what
the tool was given, with its first 120 characters as the title, and a
title that was cut is not read. A job is said as started when something
the command printed names a job or what it printed went to a file, and as
asked for otherwise. `shownTitle` in `src/ui/status-text.ts` puts that
title before the calm command, so the row, the status line and the row of
steps say the same. `standsAlone` in `derive.ts` gives an act a row of
its own while its turn runs; in a finished turn it is part of the turn's
work, and the row of that work says `toolsChanged`, what the turn changed,
and is drawn only when it changed something.

**Subagents and background commands of an agent's own.** The transcript and
the Agents pane can show a subagent an agent starts by itself (a tool row
that carries `subagent`: its name, how it stands, for how long, what it was
asked, and the last thing it said) and a command an agent leaves running in
the background (a row that carries `job`, with the last line of its output
file). The model routes of this version report neither. The sub agents of a
conversation are Rogue Scientist's own conversations (see Sub agents and research
paths below), and a command runs to its end inside its tool call. Long work
that should outlive a turn is a compute job.

A tool the agent never said the end of is marked "?" and "no report": neither
done nor failed. So is a subagent or a background command whose last report
says it runs, when its agent's process is not attached.

**Files written by commands.** When a turn begins, Rogue Scientist lists the
conversation's directory in the background: each file's path, size and the
time it last changed. Files are not opened and links are not followed. Hidden
directories, node_modules, __pycache__, .venv, venv and Rogue Scientist's own home are
left out, and a listing stops at 5000 entries and 8 levels. When the turn
ends, the directory is listed again, and what changed that no edit of the turn
names becomes one "files" entry after the turn's last entry, plus a
`files.written` line in the activity log: "Written by commands: RESULT.md
(new), make_results.py (new), sleep.log (new), 3 new files in data/"
(Experiment 026). It is Rogue Scientist's own observation, stored with the source
`roguescientist`, and it holds up neither the end of the turn nor what listens for it.
When a listing was cut short by its limits, a file is called new only when it
was written after the turn began, and nothing is called removed.

**The turn card** under the last answer of a turn reads, for example: "5
commands (1 failed) · 1 lookup · 2 subagents: sweep_a, sweep_b; 2 of 5 commands
theirs · 2 files changed · 1 tool with no report". Each file an edit changed is
a row: "+ tests/new.test.ts  new  +41", "± src/retry.ts  modified  +3 −1", "−
old.md  removed  −18", and under them is the line of files the commands wrote.

Claude Code gives each command a `description`. It is shown beside a closed
row ("pytest -q  Run the unit tests") and under a running one.

## The Agents pane

The Agents pane (`src/ui/agents-pane.tsx`, pane kind "agents", `Ctrl+G` `p`
`o` or "Open the Agents pane" in the commands) shows every agent of the harness
as one tree. Each conversation that is at work, or changed in the last hour,
has under it the helpers its agent asked Rogue Scientist for (records whose parentId is
that conversation, and their own helpers), the subagents its agent started
(tool rows that carry `subagent`) and the commands it left running in the
background (tool rows that carry `job`). Each collaboration run of the last
hour is listed with its steps. A helper at work brings in the conversation that
asked for it, however long ago that one last changed.

Each line says how the agent stands and for how long, or how long ago it
ended; what it is doing now (the status line's words for a turn under way, its
last word or call for a subagent, the last line of its output file for a job);
the time since it last gave any output; its tokens and its share of the context
window. A token figure says what it counts: Claude Code reports each turn's
counts ("1.4k out this turn"), and Codex the whole conversation's ("in all"). A
lead's line of totals puts its figures, its helpers' and its subagents' side by
side: a real Claude Code run showed 1,424 output tokens for a conversation whose
subagent used 171,969. Where subagents report what they wrote apart from what
they read, as Codex's do, the totals say that: "7.4k out by 2 subagents".

From about 130 columns the pane is a table under column names; narrower, each
agent gets two or three rows. It is drawn again each second while anything in
it works. The tab bar and the Inbox read the same rows: the tab bar says "◐ 1
running · 2 subagents · 1 job", and the Inbox lists under each conversation in
Working its running subagents and background jobs. Enter opens the conversation
of the chosen line where it is shown, or in a new pane. The pane opens to the
right of the focused pane when both keep 80 columns, below it when both keep 13
rows, and otherwise stacked in front. The collaboration pane says beside each
step how long it took, or has taken so far, and from when to when.

## Layout

`src/workspace/layout.ts` is a binary tree of splits whose leaves are panes or
stacks of panes, plus a list of floating panes per tab. All operations are pure
functions returning a new tree; `place()` turns a tree and a rectangle into
tiles and draggable dividers. The tree is saved to SQLite (debounced) and
restored on start. Terminal panes are replaced by an empty pane on restore
because the shell that lived in them is gone.

A tab has a directory, where its new conversations start, and a name that is
the directory's unless the person gave it one. A tab that holds one
conversation and no other follows it (`Workspace.follow`): opening a
conversation of another directory in a tab that held none gives the tab that
directory, and its name when the name was still the directory's. A tab
started in titanic had kept that name over a conversation of digits.

A pane is at least 16 by 4 cells. An operation that would make one smaller
returns a refusal with a sentence for the person instead of a new tree, and
whatever asked for the pane (a dialog, a list) stays open and shows it. A
saved layout that no longer fits the terminal opens with its focused pane
maximized. What is read back is checked piece by piece: a pane of a kind this
version does not know becomes an empty pane, and a layout that cannot be read
at all gives way to a fresh one. Neither stops the launch.

A board pane is opened only where a chart can be read: `BOARD_ROWS` rows (15,
the first height `src/board/seen.ts` does not call too short, with the title
row). Beside a wide conversation nothing changes. Below a conversation, the
conversation gives the board those rows when it still keeps 9 of its own. When
it cannot, as at 80x24, the board is stacked on the conversation, which stays
in front, and `Ctrl+G` `z` shows the board with the whole screen.

## Attention

`Lab.raise()` creates inbox items for: a permission request, a question
(heuristic: the last line of a background reply ends with "?"), a failed turn,
a blocked workflow, a turn Rogue Scientist stopped at a limit (under "Needs you", with
the reason), the end of keep-working (with an account of what came of it), a
best result the judge did not confirm, and work that finished while nobody
was looking. Nobody is looking when the pane is not on screen, when the
conversation is kept working, or when no key was pressed and nothing clicked
for two minutes. A conversation kept working has one entry for its latest
turn, replaced each turn, and never a question: Rogue Scientist answers in the
person's place. Looking at the session resolves the non-permission items, but
only what came before the person's last key or click: a turn that ends in the
pane in focus while nobody is at the keyboard stays unread until someone is.
The tab bar, pane titles and the list of conversations show the same state
with the same glyphs everywhere: `●` waiting for you, `◐` working, `✗`
failed, `✓` finished and not yet looked at, `·` at rest.

`roguescientist status` lists what runs now in any Rogue Scientist on the same home: each
conversation with a turn in progress, or kept working between turns, with its
agent, when it last changed, until when it is kept working and the best score
of its directory.

## Sub agents and research paths

An agent can end its reply with a request for another agent
(`<roguescientist-delegate agent="codex-cli" model="NAME">a self-contained task</roguescientist-delegate>`).
The agent only asks. `src/collab/helpers.ts` does the rest: the person
approves each request (in `allow-all` the sub agents start without anyone
being asked), every sub agent is an ordinary session with its own
conversation, permissions and limits, they run side by side within
`max_concurrent_agents`, their results go back to the asking agent as
messages, and stopping the asking conversation stops them. A sub agent may
ask for sub agents of its own, and those may not: two levels below the
person's conversation. Turn it off with `helpers: off`. An agent learns that
it can ask from a paragraph Rogue Scientist adds to its instructions when its process
starts, naming the agents and models there are.

In General mode this is help with a part of the work: at most four per
request, and their results come back in one message.

In Laboratory mode it is how research is led. The agent the person talks to
is the lead. A request with `path="NAME"` and `compute="MACHINES"` starts a
research path, and a request names as many paths as the lead wants.

- **The order is held, not coached** (`src/board/order.ts`). A request for
  paths is started only when the record shows a brief with its goal on the
  Board, a measured baseline in the score file and a look at the compute.
  One that comes before them starts nothing, and what comes back names what
  is missing, as an error does. Each check reads a record; none reads the
  person's sentence or guesses what the work is.
- **A path finds its own ideas.** It is given what is to be reached, how it
  is measured and the number to beat. Before it runs an idea it says it in a
  line (`roguescientist ideas "..."`, `src/collab/ideas.ts`) and is shown what the
  other paths are on. Nothing is decided or refused there.
- **A path goes on.** While the goal is open, each report goes to the lead
  when it is written and the path takes its next idea. It ends when the lead
  ends it (`roguescientist path end NAME "why"`), when the minutes the lead gave it
  are up, when the goal ends, or after a turn in which it ran nothing: that
  is named to it once, and the next such turn ends it.
- **A path survives a restart.** What a path was asked is kept beside it
  (`path:ask`, `src/collab/reports.ts`). When Rogue Scientist closes,
  `Helpers.pause` writes each path at work as paused (`path:paused`), and its
  turn ends with the window. At the next start `Helpers.resume`, called in
  `src/boot.ts` before the keeper takes the goal up again, starts each in its
  own conversation for the minutes it had left: the time closed or asleep is
  not counted. Its first message is `PATH_RESUMED` (`src/collab/prompts.ts`).
  A path of an ended goal, one the lead ended, or one with less than a minute
  left does not go on, and its record is cleared. The lead's note of the
  restart names the paths that went on (`restartNote`, `src/board/keep.ts`).
- **The lead's turns begin on what happens.** When its request has started
  its paths, its next turn begins with what the request came to: the paths
  started, the models with no path and the compute given to none
  (`src/collab/left.ts`). While paths are at work nothing asks it to go on
  (`src/board/keep.ts`). A report, a failure, an end or a request for
  compute begins a turn, and reaches a turn that is running before its next
  step (`Lab.tell`, and `steer` with `gently` in `src/providers/openai.ts`:
  the tools already asked for still run). Compute given to a path that has
  run no job for two minutes is said to the lead once, and again only when
  it has stood unused twice as long as when it was last said. When no sub agent it
  brought in is at work any more, it is told so once. When a path ends, the
  lead is told if that model has no path left.
- **Experiments of one idea start together.** `roguescientist compute batch`
  (`src/commands/compute.ts`) starts them as jobs that carry the idea's name,
  waits, and gives one table back. The jobs of a batch are one idea in the
  Sub agents pane.
- **Nothing here is a count in Rogue Scientist's code.** How many paths, which model,
  for how long and on which machine is the lead's choice each time, from
  what `roguescientist goal`, `roguescientist compute now` and `roguescientist compute shares` say.

In the interface the Sub agents pane (`src/ui/others-pane.tsx`) is the middle
column of a Laboratory conversation. It lists the providers that can be
brought in and whether a usage limit stands in the way, the paths at work
as a tree under the lead (`src/ui/kit/paths-tree.ts`: what each does now in
words, and, opened by a click, its ideas and the experiments of each) and
what came back from each that has ended.

### Lines of work

`src/board/lines.ts` puts the paths of a conversation in groups by the
words of their tasks: `distances` (each task as its words, a word weighed
by how few tasks have it), `groupsOf` (a tree by average distance, cut at
`alikeBelow`, the distance a quarter of all pairs lie under), `placesOf` (a
flat map by scaling, the same each time), `gainRows` and `improvedBy` (which
rows were the best of the run as they were written, and which paths wrote
one) and `linesOf`, which makes the lines from them. In the lines a name is
one path: where a name was used twice, its attempts are put together, each
row once. The sentences of a row are made there too
(`lineTitle`, `lineState`, `lineFacts`, `linesText`), so the page and the
command say the same. `src/collab/lines.ts` reads the paths from the
record: the task is the end of the first message of a path's conversation,
read with `Store.firstItems` and kept, since a task never changes. Whose a
row is has one reader, `rowsBy` in `src/collab/reports.ts`: by who was
writing when the row came where a name was used twice, and "cannot be told"
where the record does not say. `roguescientist paths`, the lines, the
account at a path's end and what the lead is given at a plateau all ask it.
How one row stands is said in one place too, `rowSaid` in
`src/board/score.ts`: counted, taken back, from outside, breaking a rule, a
note with no score, failed.

`roguescientist lines` prints the lines, and after them the exploration
space in words.

### The exploration space

The Analytics page draws the exploration space, not the lines. Its points
are every attempt of the score file and every idea a path said
(`collectSpacePoints` in `src/collab/space.ts`, which reads the record; a
terse note can use an earlier idea by its author or a task excerpt for placement). An attempt is
as old as Rogue Scientist saw its row come (`seenTimes` with `watched`: a
row that was there at its first look was written before, at a time it never
saw), and only where it never saw it as old as the row says, since that
time is what an agent wrote; the
whole is held to the order of the file (`heldToFileOrder`), which only grows
at its end. The most rows whose times rise with the file keep theirs, and
each other row takes the time of the kept row above it. On the Santa run a
path wrote 18:05 on a row written at 11:03, between rows of 11:02 and 11:04,
and 80 of 1,277 rows went back in time: read by their own times, that path's
new best stood among later and better ones in "How the best was reached",
as a step back from 124,523 to 129,157. `spaceOf` in `src/board/space.ts`
places them:

- **Placement.** The default stays on this computer. `src/board/terms.ts`
  keeps technical words, negation, adjacent pairs and parameters such as
  degree and rank. A seed change alone gives the same template at any run
  size. The map uses TF-IDF. From 16 through 4,000 distinct texts it blends
  in local latent semantic analysis. `lsaVectors` projects the matrix and
  `src/board/latent.ts` finds the leading axes in that smaller space.
  Up to 220 distinct texts the layout uses every pair. Larger maps sample
  up to 160 landmarks from new bests, recent texts and distant points.
- **Optional embeddings.** A custom OpenAI-compatible endpoint is set by
  `providers.embeddings.base_url` or `ROGUESCIENTIST_EMBED_URL`. Google or
  NVIDIA requires `providers.embeddings.provider` or
  `ROGUESCIENTIST_EMBED_PROVIDER` set to `google` or `nvidia`. A remote
  endpoint receives research text. The client limits each input to 8,000
  characters and caches unit vectors by backend, model, revision, requested
  dimensions and normalized input. Change `providers.embeddings.revision`
  when replacing a model under the same name. A partial response keeps
  successful vectors. At least 60% of points need compatible vectors for
  dense placement. Missing pairs use words. When vectors share a strong
  common direction, the map subtracts the mean and blends in word similarity.
  Commands launched through `toolEnv` lose custom embedding credentials
  and can use cached results in their place.
- **Grouping.** A path session starts a new unit each time it announces
  another idea. Reusing a path name does not join two sessions. Lead notes
  and points without a known path session group by text. Average linkage
  can join similar units again. The lower quartile of distances sets the
  cut, bounded by 0.2 (0.3 with latent axes) and 0.65. Above 2,000 units
  each unit takes the group of its first text. A task awaiting its first
  attempt appears on the map without adding to the idea count.
- **Novelty.** `src/board/novelty.ts` compares each original attempt note
  with all earlier attempts that have usable words, including unscored
  trials. It skips announcements and task descriptions. Log term frequency
  and a fixed 1.25 weight on pairs keep past values stable when rows are
  appended. The distance is one minus the largest cosine. A distance below
  0.65 counts as close. An index of earlier notes by term skips comparisons
  with no overlap. The lead gets the latest matching row numbers and the
  mean over the last 20 comparisons. A plateau uses this calculation
  directly, without fitting the map or calling a service.
- **Models.** Cross-model novelty averages the distance of each distinct
  attempt text to its nearest text from any other model. Spread uses the
  counts of attempts in each basin. Only local work earns model credit.

A group is named by the note of its best try, or its first note where none
has a score, with the settings a sweep changes at its end left off
(`withoutSettings`: ", depth 4, seed 31855" goes; a note made only of
settings stays whole).

On the page a basin is an **approach** (`approachesOf` in
`src/ui/kit/space-parts.ts`). The lead's merges of the paths' files are set
apart from them (`isMerge`: an attempt with no research path of its own
whose note speaks of a merge), counted in no approach, and a basin of
merges alone is not an approach. A merge puts together what paths found, so
ranked among the approaches it would take the place of the one whose idea
it carried. The other tries of a basin where merges are the most stay an
approach: dropped with the basin, 34 tries of the Santa run's paths were in
no approach and in no row. Approaches are numbered by their best, then by
their tries. An approach is called by the first clause of its name
(`shortName` in `src/ui/kit/space-view.ts`), and two that would read alike
take the next clause until they part (`shortNames`).

The page is `src/ui/analytics-pane.tsx`, a pane of the kind `analytics` that
names the conversation it is about, opened in a tab of its own by
`openAnalytics` (`src/ui/actions.ts`). It was shown to the owner as a
mockup and built at their yes on 2026-12-17, in place of the lists of
groups, models and attempts that stood beside the map. What it draws is
computed in plain functions with tests:

- `src/ui/kit/space-view.ts`: the map (`spaceMap`).
- `src/ui/kit/space-zoom.ts`: the part of the map in view (`MapView`, from
  all of it down to a 64th of its side), the wheel and the drag
  (`zoomAt`, `panBy`), the character over a place of the picture and back
  (`cellAt`, `placeAt`), the try under the pointer (`pointNear`, new bests
  first) and what its box says (`hoverLines`, folded to the map's width by
  `hoverRows`).
- `src/ui/kit/space-parts.ts`: the approaches, the figures at the top
  (`headSpans`), the cards over the map (`mapCards`) and the lines from
  them (`drawLeaders`), and Information yield (`yieldRows`). A card goes
  where the fewest tries lie near the middle of its approach's tries, never
  on or beside another card. Information yield counts each approach's tries
  from the attempt three quarters of the way through the run (`lateFrom`),
  with a score or without, and how far eligible local scores moved its best
  beyond the noise; a try with no score says so ("no score in 17 tries").
  The results from outside are a line of their own, measured against the
  best from outside before the window (`lately` with `origin` "outside").
  The UI and lead share `lately` in `src/board/space.ts`. For a new approach
  the earliest score is the baseline. One score alone cannot show a gain.
  Its last line counts the approaches with no tries against all of them,
  the number at the top of the page (`idleSaid`): "29 of 36 approaches".
  The lead's merges and the results from outside are lines, not approaches,
  and are not in that count. Where the box is short, the
  approaches with tries keep their rows before the line of those with none.
- `src/ui/kit/space-time.ts`: how the best was reached (`bestSteps`,
  `stepRows`). It keeps outside steps as baselines and labels them separately. Where the steps are more than the room, it shows
  the first, the latest and those that moved the best the most
  (`shownSteps`, by `stepGains`), since the latest tries are on the Board:
  on the Santa run the seven latest of 597 steps moved the best by 24, from
  a start of 1,490,379, and five steps in the first 21 minutes took it to
  194,371. Where the best of the run lies within the noise of the new best
  before it, a last row says so (`bestInNoise`). The lanes of time that
  stood under the map were taken out on 2026-12-17, at the owner's word
  that they were of no value.
- `src/ui/kit/space-charts.ts`: where the scores landed (`scoreBars`, from
  `scoreFloor` to the best), how new the tries were (`noveltySeries`, the
  line the mean of each try and its neighbours, a fortieth of the run to
  each side), and the scale of the colours under the map (`drawScale`).
- `src/ui/kit/space-territory.ts` counts distinct approaches by maker.
  An approach reached by more than one maker counts once as shared. Only
  approaches with a try are counted there, so its sentence names them as
  such (`sharedSaid`): "Of the 14 approaches the agents tried, 1 had tries
  by more than one maker", beside the 36 at the top of the page, which
  count those that hold only ideas too.
  The 48 by 48 grid draws the outlines only. Repeating a dot cannot
  increase the exclusive share.
- How a new best is marked on the map (`newBestGlow` in
  `src/ui/kit/space-view.ts`): its colour, glow, size and sparkle grow with
  how many of the run's tries lie between the best before it and its own
  score, against the new best that passed the most, and the latest new best
  is marked in full. Before, every new best was marked alike, and the Santa
  run, 597 new bests in 1,277 tries, was one green blob.
- Where the colours of the score begin (`scoreFloor`): at the score 95 of
  every 100 scored tries beat, or the worst under 40 scores. From the worst,
  the Santa run's first score of 1,490,379 left every other dot the green of
  the best.

`tools/space-check.ts` ranks each path's task against every candidate
using the original note. It removes path names on both sides and reports
how many queries have duplicate task texts. A tie takes the worse rank.
The separate unambiguous result keeps all candidates. Task retrieval can
miss an actual change of method or reward a shared writing style.

`rasterDots` in `src/ui/kit/raster.ts` draws the picture of what is in view.
Up to 300 points on the whole map each is a dot; zoomed in, up to 300 times
the zoom and at most 2,000 (`cloudFrom`), since the tries of a pile then
stand apart, and a zoomed dot is drawn up to twice as large. Past that the
points are a cloud, the count in each pixel on
a log scale, with a blur and its contour lines over it (each blur done along
one axis and then the other, so its cost grows with the pixels and not with
the points), and only the new bests, the last 36, the 24 most novel and the
one picked are dots on top. The cards and the box under the pointer are
terminal text in boxes laid over the picture (`position="absolute"` with a
`zIndex`), which draw over a picture in Ghostty as in half blocks. The box
keeps inside the map: the boxes beside it are drawn after it and would
cover any part that reached over them. Wheel turns that come together are
gathered for 40 ms into one new view, so the picture is drawn once for
them.

It looks every five seconds whether the score file or the database changed
and reads the record only then. Until the service answers for the points as
they are, the last answer stands for every text it covered
(`vectorsFor`), so the map is not laid out by words and back at each look.
Measured on this computer with 100,000 attempts: reading the score file
31 ms, the points 33 ms, `spaceOf` 75 ms on notes that collapse to few
texts and 350 to 620 ms on 2,000 to 20,000 distinct texts; a new colour
redoes only the map, 8 to 30 ms, and the picture at 1200 by 900 pixels takes
50 to 145 ms. With the view zoomed, finding the try under the pointer takes
1.5 ms, the map of what is in view 3 to 8 ms, its picture at
1200 by 1200 pixels 26 to 44 ms. The first few
pictures of a view of dots drawn after a view of a cloud took 190 ms each,
until the engine had compiled the drawing again for it. The boxes beside
the map, on the same 100,000 attempts: the approaches 3 ms, the cards 3 ms,
Model territory 8 ms and its picture 10 ms, the bars of scores 11 ms,
Information yield 3 ms, how the best was reached 2 ms, and how new the
tries were 3 ms with 3 ms for its picture. That last took 260 ms and 79 ms
until the line was kept as running sums and the picture drew one dot to a
pixel. All of it runs in the window's one thread.

## Compute

A job is a record in the Rogue Scientist home (`compute/jobs/<id>/record.json`) and a
worker process of its own (`src/compute/worker.ts`) that outlives the window
and the conversation. Whether the jobs of a window go on after a quit is
asked at the quit (`src/ui/kit/quit.ts`: which jobs are the window's, by the
conversation that started each, and the words; `quit` in `src/main.tsx`
stops them or leaves them, and says which). The interface, the agent's `roguescientist compute` and the
workers read and write the same records through `src/compute/service.ts`.
What a job writes stays in the project under `.roguescientist-compute/<id>/`.

Four machines implement one interface (`ComputeProvider` in
`src/compute/types.ts`): this computer, Kaggle (a private script, with larger
inputs as a private dataset), Google Colab (an approved lease) and Hugging
Face Jobs. A job that names inputs runs in a copy that holds only them, on
every machine; a job without inputs on this computer runs in the project.
Each job gets `ROGUESCIENTIST_METRICS_FILE`, `ROGUESCIENTIST_ARTIFACT_DIR` and its own id in
`ROGUESCIENTIST_JOB_ID`.

- **Who may use which machine** (`src/compute/share.ts`). In the Laboratory
  the lead allots each path a share on the request that starts it. A job of
  a path runs only on a machine of its share. A path that needs more asks
  (`roguescientist compute ask`), and the lead answers by changing the share
  (`roguescientist compute allot`). Rogue Scientist keeps the shares, refuses a job outside
  one and says the numbers when asked. Outside the Laboratory a job with no
  machine named goes where `src/compute/choose.ts` puts it, by rules written
  there.
- **Facts, not rules** (`src/compute/now.ts`). How busy this computer is,
  which jobs run here and which machines stand idle is said when a job is
  started and whenever an agent asks. Nothing counts places or refuses a job
  for being one too many.
- **What costs money.** An agent starts jobs by itself only where nothing
  beyond the free amount can be spent: this computer, Kaggle, Colab's free
  machine, and Hugging Face on an account that pays from prepaid credit,
  where the balance is read before each job and a job whose longest run could
  cost more than what is free is refused.
- **Before a job starts** (`src/compute/before-job.ts`). A job that cannot
  start is refused and no job is made of it: no brief on the Board yet, a
  program that is not on this computer, a script that was not named as an
  input for another machine.
- **When a job fails** (`src/compute/reason.ts`). The reason is one line:
  Rogue Scientist's own where it has one, otherwise the last line the program wrote.
  A failed job on this computer is also told which programs the project's
  other jobs ended well with.

## Rogue Scientist UI: components, not text

`src/ui/kit` is the component library the conversation view is drawn with.
It is in five files, and each has one job.

| File | What it holds |
|---|---|
| `layout.ts` | Pure functions: data and a width in, rows of text out. States and their marks, folding, trees, table columns, figures, progress, bars, line plots, sparklines. Tested at every width without a terminal |
| `components.tsx` | The shared components: `Card`, `Status`, `FoldedText`, `Tree`, `Checklist`, `Progress`, `Metrics`, `Table`, `Bars`, `Plot`, `Sparkline`, `Decision`, `Artifacts`, and `RichText`, which draws a reply as Markdown with any valid blocks between |
| `derive.ts` | What Rogue Scientist already knows, read into typed data: who was asked for help and how each stands, the files a turn changed (named from the conversation's directory), what a turn did, an agent's own plan. Also `localLinks`: a link to a file on this machine reads as the file's name, or keeps a target named from the directory, instead of its whole path |
| `chat.ts` | The conversation's own design: the headline of a reply, a new best with how far it moved, the bar of a path, the day rule, and what the cards of the views from outside and of the literature survey show |
| `acts.ts` | What a command of an agent did to the run, in words: acts and looks read from the command, the title of a tool row, and the line of what a turn changed |
| `runtime.tsx` | Cards for what the runtime recorded: `DelegationCard`, `TaskCard`, `ResultsCard`, `PlanCard`, `OutcomeCard` |
| `blocks.ts` | Content an agent may hand over as data, and the checks it has to pass |

Two sources feed the components and they are kept apart.

**What the runtime recorded** is drawn by the runtime. A request for help, the
task a helper was handed, the results Rogue Scientist carried back, a plan kept with an
agent's planning tool and a turn's summary are read from the stored entries
and from the records of the conversations a conversation started. No agent
has a say in how they look, and nothing is estimated: a time that is not
known is not shown, a helper that never reported is not shown as finished,
and a turn's summary is a count of what happened, not a verdict on it.

**What an agent hands over** is data in a fenced block with the language
`roguescientist`, holding one JSON object with a `type`: `table`, `bars`, `plot`,
`metrics`, `checklist`, `progress`, `decision`, `artifacts`, `tree` or
`board`. `parseBlock` reads exactly the fields of that type and nothing else,
strips control codes and escape sequences from every text, and enforces limits
on length, rows, values and depth. A block is data only: there is no field
that runs, sends or approves anything, and an unknown type is refused. A
block that fails any check is shown as the code block it is, so Markdown
remains the fallback and nothing is lost. One type, the board, names files
for Rogue Scientist to read and has a pane opened for it; what that may and may not do
is the next section.

**Charts** are drawn from the numbers an agent gives and say what they are
drawn from. A bar chart measures every bar from zero and writes the figure
beside it; only the largest value fills the row. A line plot uses Braille
dots, writes its largest and smallest value at the top and bottom of its
axis (the scale is the data's, not zero's), and when it has more values than
columns a column shows everything from the lowest to the highest value that
falls in it, so a spike is not averaged away. A sparkline is the shape of a
run of values in one row, with its range beside it. A chart takes real
numbers only: text that looks like a number is refused.

**A block is drawn while it is being written.** `partialJson` completes what
has arrived at every point where a value is whole, and `parsePartial` takes
the longest completion that passes the same checks as a finished block. So a
table appears row by row and a plot value by value, marked "still arriving",
and nothing half written is ever shown: a number at the very end of what has
arrived waits, because it may have more digits to come.

**Agents are told about the form** once, when a conversation with a person
starts in the interface (`BLOCKS_HINT`, added to the instructions in
`boot.ts`). It is an offer: Markdown is always fine, and the text ends by
asking for real values only. Helpers and headless runs are not told, since
nobody reads their replies in the interface as they come.

The engine is untouched by all of this. What is stored is word for word what
was said and done; the components only change how it is shown, and search
still runs over the plain rows.

## The board: charts from files, drawn again as they grow

Everything above is drawn from a reply, and a reply stops changing when it
has arrived. Work that runs for a while (training, a search, a sweep, a
benchmark) is watched at exactly the time the agent says nothing: it sits
inside one long command. So a board is not drawn from what the agent says. It
is drawn from the files the work writes.

**What the agent hands over** is a `board` block: a title and up to twelve
panels. Each panel names a source, a path under the conversation's directory
that may use `*` and `?`, and says what to draw from it.

| Panel | What it draws |
|---|---|
| `metrics` | A few figures over every row of every run: the smallest, the largest or the latest value of a column, or a count of rows |
| `runs` | A row for each run: how many rows it has written, what it last said in the columns asked for, its latest and its best value of one column, the shape of that column, and when its file was last written. The best run is marked. Rows are in the order of the runs' names, so they stay in place while runs write, or with `order: "best"` best first; a ranked table reads up to 144 runs, as a heat map does, and shows the best 24, so an early attempt is never left out for its name. Numbers are written short (five digits, four in the columns the agent named, more only where two runs would read alike), with the same decimals down a column where that adds no digit a number was not rounded to; a column of settings below one that reaches under a thousandth is written with exponents (`8.257e-6`). A run of one row each (a summary file for every run) has no row count, latest value or trend. In a narrow pane a column that says the same in every row goes first, then the trend, when written, the row count and the latest value; the columns the agent asked for go last, are written with the same decimals down the column, and the table says which had no room. The line under the board counts the runs of the source that has the most, and the files when there are more |
| `plot` | Lines over the rows: one for each column of one run, or one for each run. `x` names the column written along the bottom. `scale: "log"` runs the scale by powers of ten, `smooth` (0 to 0.99) takes the step to step noise out of the lines, and `best` draws the best value so far as a stepped line with every value beside it as a dot: a score over time. With more than four runs every run is drawn, four in colour and named, the rest as thin grey lines beneath; `goal` (`min` or `max`) gives the colours to the runs that reached the best values, otherwise they go to the last four by name. A chart draws at most 24 runs: when its source holds more (because a heat map or a ranked table reads the same files), the best 24 by `goal`, or the last 24 by name, and it says so |
| `score` | The one number an experiment is about: the best so far, the baseline, the gain, how many were tried and how many beat the baseline; under them every attempt as a dot, the best so far as a stepped line and the baseline as a level; and under the chart what the latest three attempts and the best one tried, when the rows say (`note` names that column) |
| `squares` | A layout of squares drawn to scale from a small file that is written anew when the layout changes: each square where it lies, turned ones in another colour, the square around them, its side and how much of it they cover. On the Board of a conversation such a panel has no card of its own: it is drawn in the one card of layouts (below) |
| `heatmap` | A sweep of two settings: a cell for each pair of values of the columns named by `x` (across) and `y` (down), holding the best value of `value` that the rows of that pair have, written in it and coloured one hue from dark to light, lighter the better; the best cell is marked and named under the map, and a pair with no row yet is a faint dot. Characters and colours, not a picture, so its values stay readable in every terminal. At most 12 values of each setting |
| `images` | The last pictures a source names, by name: samples a model makes, a confusion matrix, an attention map, a figure a plotting program saved (PNG, JPEG, WebP or GIF). Six, or as many as `most` says up to 12: the last ones, or with `"pick": "spread"` as many chosen evenly from all of them, the first and the newest among them, so that frames saved as a run goes show its whole course. In a grid that gives each the most room, with the file's name under each and the newest in the colour of what is good. A picture is opened once and kept, made smaller when large, and opened again when its file is written anew; a small one is enlarged pixel by pixel so it stays sharp, and a transparent one is laid on white. The files are listed, never read as rows, and one whose link leads out of the conversation's directory is left out |

**The card of layouts.** Where a baseline job and an experiment have both
written where their squares are (a CSV with `n`, `square_id`, `x`, `y`,
`angle`), the Board has one card, "Layouts", with one row of words and one
picture. It plays through every puzzle of the best checked experiment, 600
milliseconds each, and then through the layouts the board of the agent
names. `M` stops and starts it, `P` and `N` step, and `C` leaves only the
puzzles whose side is not what it was in the baseline, each drawn before
and now to one scale. The two files are read and compared on a worker
(`src/board/packing-comparison.ts`); which two are taken is decided in
`src/board/compute-scores.ts`.

**The score file.** An experiment that is about one number does not need a
board. Its program appends a line for every attempt to `roguescientist-score.jsonl`
in the conversation's directory: `score`, `goal` (`min` or `max`), and when
there are any a `baseline`, a `name`, a `time` and a `note` of what the
attempt tried. Rogue Scientist opens the board pane when the file has its first row
and draws the score panel from it, first on the board when the agent also
handed one over, unless that board draws `roguescientist-score.jsonl` itself. An agent that has to choose a layout chooses differently
every time, and a person following an experiment looks for the same thing
every time: the convention takes the choice away. A file that has rows and
cannot be drawn (no `goal`, no number in `score`) is said in the pane and to
the agent. Only a file written since the conversation began opens a pane.

**What Rogue Scientist does** is in two places. `src/board/feed.ts` reads the files:
JSON lines, and CSV or TSV with a header row, one row for a step or trial.
It reads from where the last look ended, takes a line only once it is whole,
and holds at most the latest 20,000 rows of a run and the last 8 MB of a file
that is larger. A source with a wildcard names several runs, and a run is
what the first wildcard stands for: `runs/*/log.jsonl` is a run for each
directory, and `scratch/*/*.tsv` is still a run for each directory, made of
all its files in the order of their names. That second form is there for a
program that starts a new file for every attempt. A source names at most
the last 24 runs by name, and a table lists that many. A source that a heat
map uses is read wider, up to 144 runs, so that a sweep written as a file
for each pair of settings (12 values of each) reaches the map whole; more
than that is said under the map, with what to do. The rows a panel reads are
chosen by `src/board/panels.ts`; `src/ui/kit/plot.ts`, `runs.ts`, `cells.ts`
and `score-view.ts` turn them into what a panel draws, as pure functions, and
`src/ui/board-pane.tsx` draws it and looks at the files again once a second.

**The pane.** When a reply that carries a board has arrived, also in the
middle of a turn, Rogue Scientist opens a board pane beside that conversation, on the
side its helpers open on, without taking the keyboard. The pane holds only
which conversation it belongs to and looks the board up there each time, so a
later board takes the place of an earlier one in the same pane, and a pane
restored after a restart shows the board again. A board in an old part of a
conversation opens nothing; "Open this conversation's board" in the commands
does. Closed by the person, the pane stays closed until a board is handed
over again.

**The lines are a picture.** A chart on a board is not drawn with characters.
`src/ui/kit/raster.ts` draws its lines into pixels, and `src/ui/kit/chart.tsx`
hands the picture to the terminal and writes everything around it as text:
the numbers up the side, what the `x` column says along the bottom, and each
run with the value it last had. How the picture reaches the screen depends on
the terminal, and Rogue Scientist asks the terminal instead of being configured:

| The terminal | What is drawn |
|---|---|
| Shows pictures in a pane (Ghostty, Kitty, WezTerm, and others that answer the same question) | Real pixels at the size of the pane: thin lines, a grid at the numbers of the scale, and under a smoothed line the values it was smoothed from, faintly. The picture is sent packed (PNG), and only when what it shows has changed |
| Shows characters only (Apple's Terminal, anything inside tmux) | The same picture at two pixels a character, as coloured half blocks: one line a run, no grid |

`ROGUESCIENTIST_CHARTS=blocks` keeps to the second in any terminal.

A change of the window's size forgets the size of a character in pixels, and
the terminal's answer comes back with no announcement, so for a moment every
picture is drawn in blocks. `onCapabilities` in `kit/chart.tsx` looks for the
answer after each change of size, every 50 ms for up to five seconds, and has
every chart drawn again in pixels once it is in. Before, the pictures stayed
in blocks until something else drew the screen: a mockup of the Analytics page
made larger stayed so for hours.

Where the `x` column holds numbers or times that only go up, a value stands
where its x says: two runs that log at different steps, or experiments that
ended at uneven times, are drawn where they belong, and round numbers of the
column, or clock times, are written along the bottom. A time is a date
written out (`2026-12-05T10:30:00Z`) or a count of seconds or milliseconds
since 1970. Otherwise the values stand in the order of their rows, and a run
with fewer rows than the longest ends where it ends and is not stretched to
the full width.

With `best`, a chart answers whether a search is getting anywhere. The line
is the best value so far and only ever steps; under it the picture is tinted;
and every value that was tried is a dot, on the line when it equalled the
best and off it when it did not. One attempt far worse than anything that was
ever the best would flatten all the steps into one line, so the scale reaches
one span past the worst best value, or twice as far from the best as the
middle of all the values tried when that is further (a best that never moved
has no span), and what lies beyond is drawn at its edge and counted in a note
under the chart. Once a search has come far, its first large steps would
press where it is now into the bottom of the chart, and a new gain would be
a pixel. Then the chart is drawn close up by itself (the scale holds where
the attempts gather, twice as far from the best as their middle value), says
"close up" beside its heading and, when the baseline is off the scale, says
that under it; `Z` in the pane changes between close up and the whole run.
For the score of an experiment the baseline is part of the whole way: where
it lies far beyond the attempts the chart is close up by itself (`hold` of
`PlotAsk`). Of a score file longer than the Board holds (20,000 rows) every
row that holds a score stays and only rows without one go (`keepScored` in
`src/board/feed.ts`), so the chart of a long run is of the whole run: paths
that write a row for every small trial fill a file with rows that have no
score. A click on a dot, or within two characters of one, chooses that
attempt in the list under the chart and brings it into view (`chartDotAt`
in `src/ui/kit/chart.tsx`).
The numbers up the side are round numbers whose lines run through the middle
of a row of text: the scale is widened a little (at most a quarter) so that
they do, since a number can stand only in a whole row and its line is drawn
at an exact pixel. A few attempts are large dots, each one seen; thousands are
small. Lines that have the same value at every row, and lines that never
change, are said in a note: one covers the other, and a level is not a trend. In the pane, `L` changes between a straight scale and one by powers of
ten and `S` goes through no smoothing, some (0.6) and much (0.9); until one
of them is pressed the chart is drawn as the board says. Whatever is in
force is written beside the chart's heading. A scale by powers of ten needs
every value above zero, and the chart says so when it cannot be had. The
lines of a `plot` block in a reply are still drawn with dots: a reply scrolls
away and comes back, and a board stays where it is.

**How an agent chooses, and how it learns that it chose wrong.** An agent
never sees its board. It writes a description, and the picture is drawn in a
pane it cannot look at. So two things stand in for its eyes.

The first is in the instructions every agent is given with the block kinds
(`BLOCKS_HINT` in `src/core/blocks.ts`): which panels suit which work.
Training: a line for every step, and a `plot` of the loss by powers of ten.
A search that tries one thing after another: a row for each attempt with the
time it ended and its score, and a `plot` with `best`. A sweep: a file for
each setting and a `runs` panel. It also says to name only files and columns
the program really writes.

The second is `src/board/feedback.ts`. When a turn has ended, Rogue Scientist reads
the files of the conversation's latest board once more and checks each panel:
does its source match a file, do the files hold rows, do the columns it draws
from hold numbers, are the columns it shows or writes along the bottom there
at all. What fails is sent to the agent as a message from Rogue Scientist that begins
"Rogue Scientist could not draw", with the columns that are there instead and, when no
file matched, the names of up to eight data files under the directory (names
only: none is opened). The agent then hands a corrected board over, or
changes its program, or says that the files come later.

A file that is not there is no fault before the agent has run anything, so a
board handed over as a plan is left alone and looked at again after each
later turn until one of them did some work. After that the board is settled
and is not looked at again; a new board is. A column that is missing from
rows that are there is said at once, and a column whose every number is NaN
or infinite is said as that, not as a column with no numbers. A block that
was refused, a board or any other (too many panels, a table wider than eight
columns, a field that is not allowed), is said with the reason and the limits
of a block: the agent sees its own text, not that nothing was drawn from it,
and without being told it goes over the same limit in every reply. A board is
asked for again; a table the person has already read as text is not. The
limits are also in what the agent is told at the start.
Rogue Scientist says something at most three times in one conversation, never to a
helper, and not after a turn that was cancelled or failed.
`ROGUESCIENTIST_BOARD_FEEDBACK=off` turns it off.

The third is the board itself, saved where the agent can open it
(`src/board/seen.ts` holds what was drawn, `src/ui/board-text.ts` writes it
out). A few seconds after a board is drawn, and again when
its files change, the pane writes `board.txt` and a `panel-N.png` for every
panel that is a picture to `<home>/boards/<conversation>/`. The text says
what each panel shows as it is drawn (its figures, its scale, its notes),
how many rows each picture was given in the pane the person has, and whether
they have to scroll. An agent is told the place when it starts. When a board
is taller than its pane, or a picture has fewer than eight rows, that is
sent after the turn as a message that begins "Rogue Scientist drew the board". In the
first real run with this (Experiment 004, Codex), the agent opened the text
and both pictures without being asked and changed its board because of what
it saw. A pane too short for any chart to be read, however few panels the
board had, is not the agent's to change: told to make its board fit such a
pane, Codex took two more turns, dropped the panel the person had asked for
and put two measures of different units on one scale (Experiment 015). Then
the agent is told nothing, `board.txt` says to change nothing for it, and the
person is told in the conversation which key makes the pane fill the tab. The
board is looked at again when its pane has another size. One source with a
`*` is advised only where two plots draw one column from different files.

**What was tried before.** The score files stay when the conversation that
wrote them is over. A new conversation in a directory that has any
(`roguescientist-score.jsonl`, and files moved away under names that begin
`roguescientist-score-`) is told what they hold (`src/board/memory.ts`): how many
attempts, the best and whether it beat the baseline, the three best attempts
that differ in what they tried, and the last three, and every row that was
taken back or disproved, with why. Without it every new conversation starts
the search from nothing. What the agent was told is what it builds on, so the
person sees it too: a line in the conversation names the newest file, its
attempts and its best, and the whole paragraph is in the activity log
(`instructions.history`). A helper is told one thing: where its asker keeps
the score, and to append its own attempts there.

**The judge.** An agent writes its own scores, and a person who was not
watching has only its word for them. "Set a judge for this directory" in the
commands takes a command of the person's that prints a score, with blanks
that are filled from the best row of the score file: `python3 judge.py
{model}` takes what that row holds in `model` (`src/board/judge.ts`). Rogue Scientist
runs it, reads the last number on its last line, and says whether that is the
row's number, to as many decimals as the judge wrote: in the conversation, and
in a line under the board. When it is not, or the judge fails, the agent is
told with the last lines the judge printed, three times at most. The command
is kept in the Rogue Scientist home (`judges.json`), not in the directory the agent
works in. It is run without a shell, each word one argument, so nothing a row
holds can become a second command; a command that needs a pipe goes into a
script. What it runs may be the agent's code, outside whatever box the agent
works in. So it runs by itself, after a turn that left a new best row, only
for a conversation in `allow-all`; in the other modes the person runs it
with "Run the judge now". It is stopped after ten minutes. An agent that
starts in a directory with a judge is told the command and which fields of a
row it takes, so that its best row is one the judge can run on. A row the
judge did not confirm no longer counts as the best (see below), and the best
row after it is judged at the end of the agent's next turn. A verdict keeps
what each file the command was given held (`judgeFiles`, `Judged.files`), and
holds while they hold that (`judgedHolds`): asked where a verdict is about to
end a goal, keep a saved one from being taken up or spare a new run of the
judge, and an unchanged file is not read again (`currentDigest` in
`src/research/verification-status.ts`). Whether a score to reach is reached is
read from the number the judge printed, not from the row's (`targetMet` in
`src/board/keep.ts`).

Where a goal names a score to stop at and a judge is set, the row's own number
does not end the goal. `targetMet` in `src/board/keep.ts` is the one place
that says whether the score is reached, for a goal that starts, one that is
restored and the end of a turn: reached means a row that counts holds it and,
with a judge set, the judge's last verdict is "the same" for that very row
(its number in the file and the hash of the whole row). Met and not
confirmed, the keeper holds the goal (`judgeFirst`): it asks for the judge on
that row (`runJudge` takes the row, so the row that reaches the score is
judged also where the best is a result from outside), does not ask the agent
to go on while the judge runs, and is told the outcome by `judgedNow`, from
the run that starts by itself and from the person's "Run the judge now" alike.
The same number ends the goal, another puts the row out and the goal goes on,
and no verdict makes the goal wait for the person with a row in the Inbox.
Until 2026-12-15 the goal ended as reached at the end of the turn and the
judge, started at that moment, could disprove the row after the goal had
closed (an outside review of the code).

A goal that ends, however it ends, ends what was at work for it. `Keeper.stop`
calls `onEnded` with how the goal ended (`GoalEnd`: `reached`, `person` for the
person's own ends, `ended` for the rest), which `src/boot.ts` wires to
`Helpers.endAtGoal`. A goal replaced by another (`start`) and the closing of
Rogue Scientist (`dispose`) call nothing. The sub agents of the conversation
at work, its literature survey and the views from outside being written are
cancelled, each marked "Rogue Scientist ended it because the goal is reached"
or "has ended", and `endJobs`
(set in `src/boot.ts`, over the compute service) stops the jobs that those
conversations, or a sub agent below one, started and that are still queued or
running. The lead's own jobs are not touched. The ends begin no turn each
(`endedBeside` leaves them out): the report of the round says them once, with
each one's last kept report. Where the person ended the goal the round is
marked `quiet` and `finish` sends nothing. The person's stop of the paths
(`Helpers.stop`) ends the goal itself, so `stopping` keeps `endAtGoal` from
ending the same things twice, and `stop` stops the jobs of what it ended
where a goal was kept (`endJobs`, after the paths are stopped). `endAtGoal` also notes how many messages the
lead had been sent (`goalOver`), and `launch` starts no sub agent of the
lead's own asking while that count stands, so paths asked for in the reply of
the turn in which the goal ended do not start a second after it. The person
decided this after a run in which ten jobs of a path ran on with every
conversation idle, first for a goal that is reached and then for every end. Verdicts are kept in the running
program only, so after a restart the judge runs again on the row before the
goal ends.

**One reader of the score file.** `readScore` in `src/board/score.ts` is
how Rogue Scientist reads `roguescientist-score.jsonl` everywhere. Only a row
that counts speaks for the file: which way is better, the baseline, the name
of the measure and the step to another measure are taken from rows that were
not taken back, are no reference from outside and, where they hold a number,
are of the measure the file has. A row taken back, a reference row or a
path's row under another name changed the direction of the whole file until
2026-12-15, and with it which row was the best. A direction said only by a
row that does not count is still used where no row that counts says one. The
Board's heading reads the same reading (`saidOf` in `src/ui/kit/board.ts`),
so it cannot say another direction than the reader. It reads: the score panel and its
list of attempts, the judge (`readScoreFile` and `bestRow` in
`src/board/judge.ts`), what the next conversation in the directory is told
(`src/board/memory.ts`), keeping an agent working, and what a reply claims.
A row `{"retracts": N, "note": "why"}` takes back row N of the file, an
earlier row, counted from 1 over every line that holds something; a list of
numbers takes back several. A row the judge disproved is kept in
`disproved.json` in the Rogue Scientist home, beside `judges.json`, per directory,
with a hash of the whole row and what the judge printed. That verdict applies
while the position still holds the same attempt. Changing or removing the
judge clears the directory's list. Older verdicts without a row hash are
checked again when the attempt next needs judging. A score that is NaN or
infinite is an attempt that was made and failed: it is tried, counted as
failed, and never the best. When the judge disproves the best row, the agent
is told the exact line to append.

**What a reply claims.** A reply that ends a turn often states a result ("the
best is 2.1818"). When a turn has ended, `src/board/claims.ts` holds the
numbers the reply gives as the best or the score against the score file: a
number that no row holds, the score of a row that no longer counts, or one
better than every attempt there is said in the conversation as a warning,
once for each number. One better than every attempt is also put in the Inbox,
and the agent is asked once to write the attempt that gave it to the file or
to say where the number comes from: the board, the judge and keeping it at
work read the file, so a result that is only in a reply is lost to all three.
Only what is plainly a claim is taken, because a wrong warning costs more
than a missed one: a number with a decimal point and four or more
significant digits, outside code, that follows "best" or "score" closely with
no word naming another measure between them ("the best train loss 0.5123" is
not a claim about a validation score), and of the size of the scores in the
file. A number any row holds in any field, or the baseline, is backed. A
figure taken over several attempts is nobody's score and is passed over:
"reducing average best validation error from 1.910% to 0.608%" was warned
about in a real run, where no row could hold either number. It is a fact
about the reply and the file, not a judgement of the work.

**Where a row came from.** `src/board/provenance.ts` keeps a ledger for every
directory with a score file, in the Rogue Scientist home under `results/<name>-<hash>/`
and not in the directory the agent works in: for each row the first time it is
seen, its number, a hash of what it says, its score, when, and the
conversations working in the directory then. Rows are looked for every two
seconds while a turn runs there (`RowWatch`, started in `src/boot.ts`) and
when a turn ends. When a row becomes the best there has been, its code is
saved at once into `row-<n>/`: in a git repository the commit, `git status`,
`git diff HEAD` and copies of the new files that look like code; elsewhere
copies of the code files changed in the last hour. Programs are copied before
the files a program reads or writes (JSON, YAML, TOML and the like), the
newest first within each, up to 200 KB a file, 400 files and 2 MB in all: a
sweep's results are JSON too and newer than the script that made them, and the
script must not lose its place to them. Nothing that changes the repository is
run. The conversation is told once ("New best: row 9 ... Written by its helper
... the code it ran is saved"), and the same is said in four more places: a
line under the board ("★ Best: row 9, code saved, written by Codex in turn 1
of this conversation at 22:44"), what the next conversation in the directory
is told, `roguescientist status --json`, and the ledger itself. Who wrote a row is
known by conversation and turn, so a row a subagent wrote is its lead's. A
score file is appended to and never rewritten: when rows vanish or change,
that is said, and what they held is kept.

**One score file, one record.** A directory's score file holds every attempt
made there, by whichever agent and however it was measured. It is never moved
away and never begun again: a new model that takes over, or a new way of
measuring, goes on appending, and says a new measure in the rows that follow
(`name`, `baseline`, and a note that says what changed). An agent that moves
the file away to begin anew is told what an agent is told when rows vanish:
to put them back first, in their order, with the rows written since after
them. Files under earlier names (`roguescientist-score-*.jsonl`) that a
directory already holds are still read for what was tried before.

**The noise of a measure.** A row may say `noise`: the difference below which
two scores cannot be told apart, `0` where no sample is in the score.
`readScore` returns the noise of the measure the file has now: what the first
row with a score of that measure said (the baseline's), or what a later row
with no score says anew (a row that was taken back says nothing). A later row
with a score says the noise of its own score, and `noiseOf` gives the noise a
row is read against: its own, or the measure's where it says none. So a row
appended later decides nothing about the rows before it. `bestSteps` in
`src/board/score.ts` is the one place that says which rows were a best when
written: `real`, better than the last such by more than the noise, and
`near`, better than every row before and not by more than that. The Attempts
list, the count of paths that improved the best (`improvedBy`), the note of a
new best (`bestNotice`) and the chart's note all read it. `realGain` in
`src/board/plateau.ts` takes the noise as one more measure a gain has to pass,
so a best within it starts no count anew and is announced to nobody. The
order gate (`missingBeforePaths`) starts no path while the measure has no
noise written. On the screen the word is "noise": "Spread" is taken, for how
the attempts lie over the lines of work.

**The computer's sleep.** `src/core/awake.ts` does two things. `keepAwake`
holds the computer awake while a conversation is working or a job is queued
or running (`caffeinate -i -s -w PID` on macOS, started when work begins and
ended two looks after the last of it; nothing on other systems), unless
`keep_awake` is false. `watchSleep` looks at the clock every five seconds, and
a look that comes more than thirty seconds after the one before is a stretch
slept. `sleptBetween` says how much of a length of time was slept, and
`awakeTimeout` is a timer that runs out after its time awake. The minutes of a
research path, the time a path "worked for", and the limits of a turn
(`max_quiet_minutes`, `max_turn_minutes`) and the minutes of a view from
outside use them. With no watch running (a `roguescientist` command, a test)
nothing is read as sleep.

What is counted across a restart needs more than the record of one process.
`Away` is the time nothing worked in a home, kept in the store (`away`): each
stretch slept, and each stretch the program was closed. An open program
writes every minute that it is open (`alive`), and the time from the last such
note to the next start is a stretch closed (`closedFor`, three minutes or
more). Stretches that touch or overlap become one. How long a best score has
stood, how long it took to reach, and the hour before a further round of
minds from outside are read against it (`gone` in `stoodSaid`, `stoodAgain`
and `standStep`, `src/board/stood.ts`): they are time worked. Where time is
left out the sentence says how much, since its clock times and its lengths no
longer add up.

**The pace of the best.** `src/board/pace.ts` reads from the score file how
fast the best is gaining, by code and by no model, and every measure in it is
the run's own. `paceNow` takes the way still to go to the score that is ahead
(the one the person named or the best result known of others, `paceOf`) and
divides it by the time the goal has been worked on: at that pace the rest
takes as long again as everything so far. The slow stretch is the longest
stretch ending now in which the best gained less. It `stands` when it is as
long as a research path has (`round`, from the caller: `againMs` in the look
of `src/boot.ts`, `paceRound` for a command and for the order of the work),
longer than any wait between two gains in the equal time before it (`wait`),
and holds an attempt. The big steps (`big`) are the fewest that made half of
what the stretch and the equal time before it gained. Where no score is
ahead no pace is read, and `realGain` stays the measure.

`bestScore` gives the reading as `pace` when it is asked with `paceWith`.
`stoodSaid` says a slow stretch that stands at once (`paceWords`), keeps it as
one standstill while a look found it standing less than a round ago
(`StoodTold.slow`), and forgets it after that. `sameStand` is what the order
of the work asks (`standing` in `src/collab/directions.ts`), `goalStands`
says the same sentence to `roguescientist goal`, and `gainSaid` says a gain
inside such a stretch only when it is as big as the big steps (`big.least`).

A row is as old as the ledger says (`seenTimes` in `src/board/provenance.ts`:
when Rogue Scientist first saw it), and only where the ledger does not know
the row as old as it says itself. The time in a row is an agent's writing.
The pace reads it so (`paceNow`), and so does `bestScore` for when the best
and the last real gain were written: read from the rows, a gain whose row
said a time ahead of the clock held the sentence of a plateau back until
that time had passed.

**One file, more than one measure.** The measure is what the last row with a
number calls it (`name`): a row with a note and no score may carry a name of
its own and names no measure. Where an agent leads research paths it is the
last such row of the one that leads: a row that names a path (`path`) and
gives a number under another name changes nothing, once a row that names no
path has given a number a name (`measureSteps` in `src/board/score.ts`, which
the reader and the heading of the score chart both use). A row written under another name stays in the record with its
number and counts toward nothing: not the best, not the gain, not the scale
of the chart. The one reader of the file (`readScore`) marks it as it marks a
row taken back, so every part agrees: the Board, the judge, keeping a goal,
the lines of work and the memory of a directory. Under the score chart one
line says how many rows are left out and what each number was called. A row
written before any name was said belongs to the measure there is. Where a
kept goal finds the measure changed, what stands is taken as the start of the
new one, and is called neither a gain nor a loss against the old.

**A result that breaks a rule of the task.** A rule about what a result may
use (what a competition makes eligible, which data may be read) decides which
results count for the task, and is no limit on what is tried. The one that
leads is told so at its start, and that the brief names both the best known
of others that keeps the rule and the best known at all. A result that breaks
the rule is written under a measure of its own, and each of its rows says
`"breaks": "the rule"`. The reader keeps what the best row says (`breaks` of
`readScore`, `breaksOf`), and one line under the score chart says it. Such a
row counts as any other within its measure: only the words beside it differ.

**The score chart always leads.** Whenever the score file can be drawn, its
chart stands first on the Board with the attempts under it, whatever board
the agent handed over. A plain plot of the score file in that board is the
same chart again and is left out; a chart of it by path, of some rows, or in
bars is drawn after it. The jobs a check confirmed are drawn only where there
is no score chart, as one chart for each way of counting, in the order the
jobs ended, and never as a chart for each baseline.

**Numbers that are not finite.** Python's json module writes a value that
overflowed as a bare NaN, Infinity or -Infinity, which `JSON.parse` refuses.
The feed (`parseRow` in `src/board/feed.ts`) reads such a line once more with
those words, where they stand outside a text, as the numbers they name. In
CSV and TSV, nan, inf and -inf (in any case) are numbers too. The row is
kept, so a run that diverged keeps every row it wrote. Only finite values are
drawn. The rest is said: a plot, a table of runs and a figures panel each put
a warning first under them, in the colour of a warning, naming the column,
the step or row the trouble began at, and how many rows ("loss is NaN from
step 3, 3 rows"). The line of a run that diverged ends where its numbers end
along the bottom, and the value written beside it, and its latest in a table
or figures panel, is NaN, not its last good value.

**A long file counted whole.** For every numeric column the feed keeps the
count, the lowest and the highest value with the row each was in, and how
many values are not finite and from which row, over everything it read, also
rows it no longer holds (it holds the last 20,000). A score panel's best and
tried, a table's best, and a figures panel's lowest, highest and count are
over everything read. Every row keeps its row of the file: in JSON lines
every line that holds something, a line that is not JSON included; in CSV
every data line. A chart without an x column names its points by these
numbers. A plot with a goal is read as wide as a ranked table, up to 144
runs, and a chart that could not read every run its source matches says how
many it did not read.

**Runs that share the best value.** A table of runs or a set of bars stars one
run and says how many share its value. Where every run is one row, or none of
the tied runs has been written for a minute, the star goes on the run written
first: that is the one whose row of the score file came first, so the table
and the score panel star the same run. While a tied run is still being
written the star is on the first of them in the table, and the note says
which rule was used.

**Keeping an agent at a goal.** An experiment takes many turns, and an agent
ends its turn after a few attempts and waits. `/goal` and what should be
reached, or "Set a goal for this conversation" in the commands, keeps it at
work: from then on Rogue Scientist begins the agent's next turn each time one ends
(`src/board/keep.ts`), with the best score so far and, when the person named
a time, what is left of it. In the Laboratory the agent can set the goal
itself, in its brief. "Keep this agent working while I am away" in the
commands does the same with no score to reach, for the time the person says. A goal has no time limit and no count of turns unless
the person names one ("below 22.5 within 2h").

It ends when the score named in the goal is reached, when the person stops a
turn or asks the agent to pause, when the agent says it needs something from
the person, when the agent says the goal cannot be reached and says so again
after what another model said of the claim began a turn of the agent
(`checking` in `src/board/keep.ts`: asked is not yet answered, and a claim
said again while the check is out leaves the goal open), or when something is broken: a
turn fails twice running (one failure is waited out for two minutes), two
turns in a row are stopped at a limit, or eight turns in a row that Rogue Scientist
asked for log no attempt in the score file. A usage limit is waited out
until the time the provider said it resets, and is not a failure. Only the
turns Rogue Scientist asked for count: what Rogue Scientist said about the board, what the
judge found and what the person typed start turns too.

Where the agent can bring in sub agents it leads, and a score that stands
still ends nothing: `roguescientist goal` says for how long it has stood, and what to
do about it is the agent's choice. Rogue Scientist adds views from outside to that
choice (`chooseFreshAll` in `src/collab/second.ts`, `askFresh` in
`src/collab/helpers.ts`): the strongest model of each other family and every
agent kept for thinking (`thinks_only`) are asked once, in conversations that
have no tools (`thinks` in `OpenOptions`), and their answers wake the lead
together. Where it cannot (`helpers: off`), Rogue Scientist
steps in by itself on a plateau (`src/collab/second.ts`): after two turns in a
row without real gain another model is asked for ideas, after four it has a
turn at the work itself, and after six the agent is no longer asked to go on.

Each end is written to the Inbox as well as the conversation, because whoever
set the goal is away. A turn that is running when a named time is up is left
to finish. What Rogue Scientist has to say about the board and what the person queued
go first: the go-on message waits a few seconds and is not sent into a turn
that has begun. The line under the conversation says how the goal stands. A
goal is kept in the store: quitting Rogue Scientist ends the agents, and the goal is
taken up again when the conversation is opened in the next Rogue Scientist.

**What a board cannot do.** It reads, and nothing else. A source that starts
at the root or a home directory, climbs with `..` or searches every directory
with `**` is refused when the block is checked, and a file reached through a
link that leads out of the conversation's directory is not opened. Nothing a
file holds is run or interpreted beyond numbers and short texts, and texts are
stripped of control codes like every other text an agent hands over.

**Nothing is estimated here either.** A figure on a board stands in a file,
or is the smallest, the largest, the latest or a count of such figures. A
line is smoothed only when the board or the person looking asks for it, the
chart then says so, and the value written beside a run is always the one in
its file. They
are written to ten significant digits, because a search that improves a value
in its eighth digit has improved it, and to more where two runs' values would
otherwise read alike while one of them is marked as the better. The numbers
up the side of a chart are round ones (1, 2 and 5 times a power of ten),
written with as many digits as it takes to tell them apart, and each stands
beside the row its value is drawn in; a scale too narrow for two round
numbers has its two ends written instead. A line with more than 1,200 values
is drawn from the lowest and highest of each stretch and still counted as
what it is, and smoothing is worked out over every value before that. Whether a run has finished is
not known and not claimed: the board says when its file was last written.
While there is nothing to draw, a panel says why in words: no file yet, no
rows yet, or no numbers in the column it was asked for, with the columns
that are there.

Helpers are not told about boards. The agent that asks for them writes their
tasks, so it can say where each should write its figures and name those files
on its own board. When the asking conversation's directory has a score file,
a helper is told where it is and to append its attempts to it.

`ownOf` reads a line against itself (its first score, its best, how often an
attempt bettered every attempt of the line before it, and the attempts
since), from the rows of its paths in the order they were written.
`spreadOf` is the exponential of the entropy of the lines' shares of the
attempts: the number of lines that would hold them alike.
`src/ui/kit/breadth.ts` makes the row under the heading of the Attempts card
from it: `breadthOf` gathers the spread, the directions with no answer and
`freshScores` (attempts whose score no earlier row of the file held), and
`breadthRows` lays them on one row or two for the width there is.

### Directions

`src/board/directions.ts` holds what minds from outside named: `directionsIn`
reads the lines an answer ends with (`DIRECTION_FORM`, added to every
question in `src/collab/second.ts`), `directionsOf` makes the rows (one row
for names that share half their words). `src/collab/directions.ts` reads
them from the record: the answers are the conversations of the minds (only
those given whole), a path's share says the direction it took up (`from`),
and what the lead set aside is kept under `directions:aside:<lead>`. What
is said of them with a request and at a plateau is of the open goal:
`directionsFor` and `directionsSaid` take the moment it began.
`heldForDirections` is asked where the order of the work is held (`held` in
`src/collab/helpers.ts`) and refuses one thing: a request whose
`from="NAME"` names no row. Nothing holds a path for what its task says.

A row has three sources. A line "Direction:" of an answer is one a mind
named. A line "Left out:" is one it thought of and left out of what it
named (`left` on the row, until another mind names it). And `addOwn` keeps
what the lead adds itself under `directions:own:<lead>`
(`roguescientist directions add`). `roguescientist think` ends the lead's
own question with `DIRECTION_FORM`. Nothing of a row is cut, and every
conversation of the run is read for them.

The Ideas pane (`src/ui/ideas-pane.tsx`, pane kind `ideas`) shows the rows
that wait. `ideasView` in `src/ui/kit/ideas.ts` makes its rows at a width
and `ideasHead` the words of its edge. Where nothing waits, it is given the
count of the ideas the research paths said with `roguescientist ideas`
(`said`), and says it. `src/boot.ts` opens it under the
Board when the middle column of a Laboratory conversation is made
(`middle`), and gives Compute, the sub agents and the ideas the same share
of the column. The pane reads the record again every three seconds: an
idea is answered by a command, which is another process.

**What a run has spent.** `spentOf` in `src/board/spent.ts` sums a run from
its record, for the conversation that leads and every one below it: the
time worked, the time agents were in turns (from the events that begin and
end a turn, read on from where the last look ended), tokens by service and
model, jobs by where they ran, and money. Tokens are a sum the session
engine keeps with each conversation (`Usage.spent`, `Lab.count` in
`src/core/lab.ts`): a service says a running sum that begins at nothing
with every process, so what it grew by is added, and an adapter that
counts by the reply says what the reply used (`used` on the usage event;
Claude's does). A conversation from before the sum was kept is read from
what its record holds (`src/core/spent.ts`): its service's last sum, or,
for Claude, the sentence of the activity log each reply wrote. List prices
are one table, `src/core/prices.ts`, each row with its source and the day
it was read; `prices.json` in the home folder holds a person's own rows,
which are looked at first. The same prices stand beside each model in the
list the agent that leads is given (`leadCatalog` in `src/core/lab.ts`), so
it can tell a light model from a heavy one. The Spent pane (`src/ui/spent-pane.tsx`, pane
kind `spent`, rows in `src/ui/kit/spent.ts`) reads the sums every second,
and `src/boot.ts` opens it under the sub agents, and gives the two
columns their rows once for a conversation (`rowsOnce`). `roguescientist spent` prints
the same (`spentSaid`).

### Research that is not training

A board draws benchmarks, comparisons of methods and scaling studies as well
as training (Experiment 028).

- `"by"` on a plot, runs, metrics or bars panel splits the rows of one file
  into a line, a row, a figure or a bar for each value of one column, so a
  benchmark can write every measurement to one file. `"where"` keeps only the
  rows whose columns hold the values it names (at most 4 columns and 12
  values; 1000000 and "1000000" count as one value). Both are applied in one
  place, `panelData` in `src/board/panels.ts`, which the pane, the saved
  board.txt and the checks after a turn all read through.
- A plot's bottom runs by powers of ten with `"xscale":"log"`, which needs
  `"x"`. With `"take"` (last, min, max or median) and an `"x"`, the rows that
  share a value of x are one point, and a note under the chart says so.
  `"take"` is refused together with `"best"`.
- A bars panel draws one value for each run, or for each value of `"by"`,
  from zero in eighths of a character, the best marked when there is a goal;
  `"order":"best"` ranks them. At most 24 bars are drawn. Values that lie
  within a twentieth of the largest of each other would be bars of one length
  from zero: those start at a level under the lowest, and a note under them
  says where.
- A panel that is split by a column and names some of its values in `"where"`
  says under it which other values have rows and are not drawn.
- A runs panel takes `"take":"median"` (its column is then headed "Median"),
  and `"relative":true` adds "vs best", each run's value over the best one
  ("× 1.67"). A table of runs of one row each heads that column with the
  metric's name. Metrics take "median" too, and with `"by"` give each figure
  for each value.

### The score file over a long search

The feed reads `roguescientist-score.jsonl` whole up to `FEED_LIMITS.score` (256 MB),
the judge's limit, so the board and the judge number its rows alike. Every
other part reads it through `readScoreFile` (`src/board/judge.ts`), which
keeps the rows it has read and reads only what was added since: a file
written anew is read anew, and nobody who is given a reading changes it. For every
file the feed keeps, over everything it read, the 16 lowest and 16 highest
values of each column with their rows, the rows taken back by `{"retracts":
N}` or `{"retracts": [N, M]}` with their note, and what each column said last.
A file read from its later part has the lines before that part counted, so
every row keeps the number it has in its file. `scoreCount` takes the best as
the first kept value that is neither taken back nor disproved; the attempt
marked with a star is that row, named with its note even when it is no longer
held. `onlyCounted` gives every other panel of the score file the same view:
a row that does not count keeps everything but its score.

board.txt starts with the clock time it was drawn, names the rows a `"where"`
keeps, describes bars panels and a bottom by powers of ten, says how large
each picture of an images panel was drawn, and ends with every file read, its
row count and when it was last written. In a short pane the line under the
board says "charts pressed to N rows · Ctrl+G z to enlarge", and an images
panel draws the newest picture alone when several would each be under 6 rows.

`bun run gallery` opens the component gallery: every component with its
states, in every theme and at several widths, drawn by the same code in the
same terminal. It is a development tool and reads nothing from a Rogue Scientist home.
`bun tools/samples.ts <dir>` writes a home with two hand-written sample
conversations (a software task and a trip plan) for looking at the
components on other kinds of work.

## Prior work: the web for every agent

Every agent runs in one loop with one list of tools (`src/providers/tools.ts`),
so three entries there reach every agent on every service: `web_search`,
`open_page` and `note_source`. What they do is in `src/prior/`.

- `search.ts` decides which signed-in service carries a search
  (`searchRoutes`, `searchWeb`): the first that is there and answers, with
  what the ones before it said. A route is one object (`SearchRoute`: an id,
  a name, `unready`, `search`), so another service is one more entry.
- `src/prior/claude-search.ts` is the one route there is. It starts the
  Claude command with only its web search switched on, checks from the
  command's first event that it had that one tool, no MCP server and the
  subscription's sign-in, and ends the command the moment the search returns
  (`searchReader`): the links and the search's own summary are in that
  result, so the model that wraps the search writes nothing.
- `page.ts` opens an address with no model: `webAddress` refuses what is not
  the web, redirects are followed by hand so that each hop is checked, and
  `pageText` turns HTML into text with Bun's `HTMLRewriter` (scripts,
  styles, menus and hidden parts go; headings, lists and text set as written
  stay; the links come out as a list).
- `store.ts` is the record: rows added to
  `.roguescientist-research/prior-work/record.jsonl` in the project's
  folder and never changed, pages as files beside it. Four kinds of row:
  `search`, `page`, `note` (what an agent read in a work: its authors, its
  year, its line of work, what it adds, how it stands to other works, what
  it claims) and `survey` (when the survey began and how it ended, with the
  file it was kept as). `sourcesOf` folds the rows into
  sources (an address, in how many searches it was found, its latest
  reading, its notes laid over each other), `standingOf` says how one stands
  (found, read, noted, replayed), `bestClaimed` the best number a note
  claims by the direction of the measure (`sameClaim`: one result written
  with more or fewer digits is one claim), `surveyOf` how the survey stands,
  `linesOfWork` the noted works by the line each names (`lineKey`: letter
  case and marks do not make another line; the earliest work of a line
  first), `workName` a work as a survey cites it, from the names the note
  gives and with no guessing of family names, `keepSurvey` and `readSurvey`
  the survey as written (each in a file of its own beside the record,
  `survey-DATE-TIME.md`, and the latest at `survey.md` as well),
  `addressKey` makes two ways of writing one address one
  source, `searchedBefore`, `readBefore` and `nearSearches` are what the
  tools answer from.
- `asked.ts` is what an agent gets back, and where the row is written: at the
  moment the result is there, by the tool, also for a failure. `askNote`
  writes a note and says where it stands: beside a kept page or not,
  whether the address was noted before, and the lines of work the record
  has, so that the next note of a line uses the same words.
- `survey.ts` holds the words of the survey: what it is told (`surveyTask`,
  which gives it the skill whole), what the record holds counted from its
  rows (`recordSaid`), and what the one that leads is told when it ends
  (`surveySaid`). It also reads a survey as written by its headings
  (`surveyParts`), joins a line the survey names to the line the notes
  name (`sameLine`: the same words whatever their order and small words)
  and takes the marks of markdown out for the page (`plainOf`).
- `skills/literature-survey/SKILL.md` is how a literature survey is done:
  one file a person reads and changes, loaded as `SURVEY_SKILL`, as
  `src/research/skills/scored-experiment/SKILL.md` is for a scored
  experiment. The five headings it asks for are the ones `surveyParts`
  reads, and a test holds the two together, with the fields it asks a note
  for and the fields `note_source` takes.

### The literature survey, when the lead asks for it

The lead asks with `roguescientist survey "what to look for"` (`survey` in
`src/commands/research.ts`), which writes the ask to the store
(`surveyWantedKey`, with what it wants looked at). The lead is told in
`ORCHESTRATE` (`src/collab/prompts.ts`) that the survey is there; when to ask
is its judgement. Nothing waits for it: the gate (`h.gate` in `src/boot.ts`)
holds no request for paths on its account. Until 2026-12-15 Rogue Scientist
started it itself when a brief was on the Board, and paths waited for it.
The views from outside before the first paths went the same way that day:
the lead is told that `roguescientist think` is there, and the gate holds
nothing back for a view either.

- `surveyAsked` in `src/boot.ts` starts it, from `lab.onReply` and
  `lab.onTurnEnd`. It reads the ask at most every two seconds, not at every
  piece of a reply. `surveyKey` keeps when a survey was started: one that
  began after the ask is not started again, and a later ask starts another.
- Where `searchRoutes()` is empty, no route answered at the start, or no
  agent may be given research, a row `failed` is written, a notice is shown
  and the lead is told why. `ROGUESCIENTIST_SURVEY=off` switches it off.
- `Helpers.askSurvey` (`src/collab/helpers.ts`) makes the conversation: a
  child of the lead titled `↳ prior-work · A literature survey`, with the
  lead's permission mode (the readers of Kaggle and Hugging Face are
  commands), on the lead's agent and model. A turn that ends at the number
  of tool calls of one turn goes on as the next. `awakeTimeout` ends it
  after `PATH_MINUTES`, counted in minutes awake.
- While `Helpers.surveys(leadId)` holds it, no second one starts. When it
  ends, `wake` tells the lead once, with `surveySaid`. The person's stop of
  the conversation's research paths (`Helpers.stop`) stops the survey and
  the views from outside too, and one that ends after that stop writes its
  row and its file and begins no turn of the lead (`stops`).
- A row `survey` is written to the record when it starts and when it ends.
  At its end `keepSurvey` writes the survey as written to a file of its
  own beside the record, named by the moment in UTC
  (`survey-20261215-090507.md`), and to `survey.md` as the latest. The row
  names the survey's own file, so a second survey does not change what the
  row of the first points at. The lead gets it whole,
  and by its first 40,000 characters with the file named where it is
  longer (`MOST`): a real survey was 16,227 characters.
  When Rogue Scientist is closed while it works, no end is written and
  nobody is told. At the restart the record still has it as started: that
  is written as cut, and the survey is started again, on the record the
  first one left. `cutBy` (`src/board/keep.ts`) gives `survey: true`, and
  the lead's note of the restart says it starts again.
- Its title matches `SURVEY` and not `THOUGHT`. Where a child that only
  thought is told from a research path (the paths listed for a fresh mind
  in `src/collab/second.ts`), the survey is told from both: it is neither.

### The Prior work page

`src/ui/prior-pane.tsx` draws the page and `src/ui/kit/prior.ts` makes its
rows as plain functions (`surveyLine`, `countsLine`, `bestLine`,
`pageLines`, `priorView`). The pane kind is `prior` in
`src/workspace/layout.ts`, opened by `openPrior` in `src/ui/actions.ts` in
a tab of its own, as the Analytics page is. The record and `survey.md` are
written by other processes, so the page looks every three seconds whether
either file's size or time changed and reads it again only then.

The page is the literature survey. Two things are read for it:

- the survey as written, by its headings (`surveyParts`): the sentences
  under "What is established", under each line of work, and under the
  three parts after them are the survey's own, shown as written;
- the notes of the record: the works under a line are the notes that name
  that line (`pageLines` joins the two by name), the earliest first, and
  one sentence under "What is established" says the best a noted work
  claims beside the best of this work.

So the lines of work fill from the notes while the survey is still at
work, and a survey that kept none of the headings is shown whole under the
lines the notes give. What the survey wrote under "What is established"
and under a line is folded to its first paragraph where it is longer than
`FOLD_SAID.from` rows (a real survey wrote 37 rows there, and the lines of
work were below the first screen). `plainRows` takes the marks of markdown
out and says which words a line began with in bold, and those are drawn
bold. What is opened and shut is state of the pane: one
opened work (`open`), and a set of what was flipped from how it first
stands (`flipped`: a line of work is open, a long part of the survey and a
list at the foot are shut). `order` holds the works under the open lines, which `J`
and `K` move through.

The record is in the project's folder and not in the database because the
one that leads and its research paths share that folder, the pages are then
files every agent's own tools read, and a later run in the same folder
starts with what an earlier one found.

## The speed of a long run

A window that stands on a long run does the same work again and again: every
second each pane asks what the jobs are, what was spent and what the Board
shows, and while an agent replies the conversation is read whole thirty
times a second. On a copy of a run of 4,166 jobs with a conversation of
2,884 entries that was a quarter of a processor core at rest and four fifths
of one while a reply arrived. Three rules keep it small. The numbers and how
they were measured are in [testing](testing.md).

- **A reading of a conversation goes on where it stopped**
  (`src/core/kept.ts`). The reducer never changes an entry: an entry that did
  not change is the same object in the next list, and only the last entries
  are new while a reply arrives. `keptFor` keeps what was worked out from one
  entry for as long as the entry lives. `keptFold` keeps a reading of the
  whole list (the turns and what each did, the rows of the conversation, the
  stretches, what was asked of sub agents) as it stood before the first
  entry that differs from the list read last, and reads on from there. It
  starts again when an earlier entry changed, when the list got shorter, or
  when what it was told from outside no longer holds (`holds`). `keptLast`
  and `keptSome` answer "the latest that" and "is there any" the same way. A
  reading hands back the same object while nothing it says has changed, so
  the rows drawn from it are not drawn again.
- **What is kept is for reading only.** A value that comes from one of
  these is shared by everything that asks. Code that changes one changes it
  for all of them. `tests/kept.test.ts` reads the same lists both ways,
  kept and from the start, through some two thousand random changes, and a
  new reading belongs in that test.
- **A mark is asked for before anything is read.** What a pane draws from
  disk or from the database is read again only when a mark says it was
  written:
  - the records of the jobs have a number that goes up when one was written,
    came or went (`jobsVersion` in `src/compute/service.ts`, kept by
    `records` in `src/compute/state.ts`). Only a record that can still be
    written is asked about at every look. `listMark` adds which of the jobs
    that run have a worker, since one that lost it is listed as disconnected
    with nothing written;
  - the database has `Store.stamp()`, which moves for a write of this
    program and of any other (the commands agents run write from their own
    processes). Asked for `"others"` it stands through this program's own
    writes: the Inbox uses that to look for what another window answered;
  - a check of a job and what its checker found are files beside the record,
    so whoever writes one sets the time of the folder of jobs
    (`touchFolder`), and `folderMark` reads it. A folder changed in the last
    two seconds gives no mark, and everything is then read as before.
- **Where there is no mark, the look stays.** A job that has not ended can
  write its log, its score and its artifacts at any time. The charts of the
  jobs (`computeCharts` in `src/board/compute-scores.ts`) are held only while
  nothing of that kind was read of such a job. What something other than
  Rogue Scientist changes (a file edited by a hand) has no mark either: each
  list reads some of what it holds again at every look, in turn, so such a
  change is found after one round. The round is 16 looks for the charts and
  for each job in them, and 64 records a look for the list of jobs.
- **A pane beside the conversation waits for a pause.** While a reply
  arrives the conversation is drawn at every piece of it. The Board and the
  title bars follow the same events at most four times a second
  (`useTopicAtMost` in `src/ui/context.tsx`): a lone event is drawn at once,
  and the last one of a burst always is.

Before changing any of this, measure. `ps` misleads: a window that does
little is moved to the slower cores of the computer, where the same work
takes several times as long, so its share of a core falls far less than the
work it does. The count of instructions the process ran
(`proc_pid_rusage`, `ri_instructions`) does not depend on the core.

## Security posture

- Native histories are opened read-only and never written.
- Endpoint config names environment variables for API keys. Rogue Scientist rejects
  config values that look like credentials. Provider login commands can
  store keys in the system credential store.
- `allow-all` is the default permission mode: Rogue Scientist answers every permission
  request with allow as it arrives, and logs each one. It is Rogue Scientist that
  answers; the agent's own program is not started in a mode that skips its
  requests, so every request is still seen, recorded and subject to the
  conversation's mode. A question put to the person is never answered for
  them. `ask` asks for everything; `accept-edits` allows file edits only;
  `read-only` denies edits and commands by policy, also against an earlier
  "always allow" and against `--allow-all`, and ends the turn when a request
  cannot be refused.
- An answer to a permission request is passed on exactly as it was decided. A
  no is never turned into one of the answers a request happens to offer.
- A project cannot configure Rogue Scientist: the launcher starts Bun in Rogue Scientist's own
  directory, so a cloned repository's `.env`, `bunfig.toml` or `tsconfig.json`
  is not read.
- Agents never overwrite each other silently: a collaboration with separate
  worktrees is refused when a worktree cannot be made for every agent, and
  work left in one is kept and reported, never deleted.
- Rogue Scientist's built-in file tools resolve paths inside the session's working
  directory. Shell commands start there with the user account's operating
  system permissions.
- The two tools of the web ask no permission in any mode, also `read-only`:
  they change nothing but the project's record of prior work. `open_page`
  opens http and https addresses of the web only. An address on the computer
  itself or inside a private network is refused as written, also where a
  page sends on to one; a name that the network resolves to such an address
  is not caught. The words of a search go to the service that carries it.
- A search carried by the Claude subscription starts Claude with its web
  search and no other tool, no MCP server, in an empty folder, and is
  refused when the command was signed in by a key and not the subscription.
- Switching to a different provider never moves a transcript silently: it
  opens a draft the user can read and edit, and nothing is sent until Enter.
- Collaboration passes on only what the workflow names (`{{input}}`, a step's
  output, the diff).
