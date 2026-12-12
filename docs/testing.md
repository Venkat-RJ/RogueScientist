# Testing

## Check a clean checkout

Install Bun and `uv`. Run `bun install --frozen-lockfile`, then
`bun run check` and the tests for what changed. Before a commit, run the
full suite as described in [AGENTS.md](../AGENTS.md#how-to-check-a-change).
The research tests use `uv` to run Python 3.11 or newer.

Run the [README's local job](../README.md#run-a-local-job) from a temporary
project with the linked launcher. It should complete and retrieve `sum.txt`
containing `5050`. This checks the install, the launcher and the local
compute path without model or cloud accounts.

The [macOS checks workflow](../.github/workflows/macos-checks.yml) installs
the frozen dependencies, checks types and runs the regression suite on
Apple Silicon. It starts only when dispatched manually. Hosted macOS runs
use the private repository's GitHub Actions allowance.

## Package the private Mac app

With Ghostty installed, Bun on `PATH`, the Xcode command-line tools and the
checkout's dependencies installed, run `sh tools/package-macos.sh`. It
produces an app and disk image for this Mac's architecture in `dist/macos`.
Pass an empty output directory as the first argument to build beside an
existing copy.

The packager verifies the app's ad hoc signature. Test the build locally
with a temporary Rogue Scientist home. Keep each package private under the
[repository and artwork notice](../NOTICE.md).

## Preparing a future beta

Keep this checkout and its history private. Start a beta from a reviewed
source export after choosing the name, artwork and source licence. Review
the bundled dependency notices and choose a maintainer contact for private
security reports. Use sample projects and simulated sessions for its images.
Check the export for private paths, credentials and real session material.

Document the platforms, provider combinations and compute routes that were
actually checked. Verify install and the local job on a clean Mac. If the beta
includes a DMG, verify distribution signing, notarization and launch on that
Mac. Record live checks and mock coverage in this file.

### December 10, 2026 clean checkout

On Apple Silicon, a fresh source copy installed with Bun 1.3.14 from the
lockfile and passed the TypeScript check. The README's local job completed
and retrieved `sum.txt` with `5050`. A targeted run passed 95 tests covering
configuration, goals, provider fixtures, permissions, research verification
and local compute. The private app built, its ad hoc signature verified, and
`hdiutil verify` accepted the DMG. The full suite and the hosted workflow
were not run for this documentation change.

## Rogue Scientist-owned model execution

On December 6, 2026, a clean macOS checkout installed with `bun install --frozen-lockfile`. The linked `roguescientist` launcher ran from a separate project with an empty Rogue Scientist home and no OpenAI or Anthropic API key in its environment. `roguescientist status --json` detected the existing CLI sign-ins and selected `codex-cli` by default.

GPT via Codex (`gpt-6.2-sol`, Codex CLI 0.174.0) and Claude subscription (Sonnet) each asked Rogue Scientist to read a file containing a newly generated UUID. Each session recorded a successful Rogue Scientist `read_file` call and returned the exact value. The GPT provider and model matched the saved [Squares and Titanic sessions](research.md#what-the-board-picked-in-two-real-runs). The release check used a new project and did not rerun either competition.

The installed Mac build completed a two-turn live test using `openrouter/free`. Its PATH contained the bundled Bun and system tools, with neither coding-agent CLI available. Rogue Scientist read a randomly generated value from a project file. The first reply omitted the value. A fresh process resumed the same Rogue Scientist session and returned the value from the stored tool result without calling a tool again.

`tests/model-harness.test.ts` uses local HTTP fixtures to check provider switching, permission denial and approval, a real file write, and conversation replay across a process restart. Direct OpenAI and Anthropic accounts were not exercised in this check.

## Antigravity lead and helper in the Mac app

On December 6, 2026, the installed Ghostty app detected the signed-in Antigravity CLI. In a fresh Titanic project, the F3 picker started Gemini 4 Hydrogen High as lead. Its native file reader opened the group model result. Rogue Scientist switched the same native session to Medium and back to High. A Claude Sonnet helper read the comparison file through Rogue Scientist. The lead reported 749 of 891 correct for the tuned GBM and 758 of 891 for the group-feature model. These counts came from saved local validation results.

In a second project, Claude stayed lead while Antigravity read a settings file with its native tool and returned port 4729. The live tests exposed a Claude reply-format failure. Rogue Scientist accepts plain-text answers from Claude, validates structured tool requests, and retries malformed reply formatting once.

## Model choice across subscriptions

In a background check of the installed Mac build, Claude Sonnet received the model catalog and was asked to choose a helper from another subscription. Claude selected `codex-cli` and `gpt-6.2-sol`. The helper read a local fixture with Rogue Scientist's file reader and returned the improvement from 73 to 64. This checked delegation and arithmetic on a fixture. The catalog listed 8 GPT choices, 3 Claude choices, 4 Antigravity choices, and 12 OpenRouter choices at the time of the refreshed check. A regression test covers a twelfth model, a new model appearing after rescan, and a provider signing out during an open conversation.

## Automated tests

```sh
bun test                         # full regression suite
bun run check                    # TypeScript, no errors
bun test tests/core.test.ts      # one file
bun test tests/e2e.test.ts tests/workspace-e2e.test.ts tests/two-windows-e2e.test.ts   # only the end-to-end files
```

On December 8, 2026, the full run passed all 1,124 tests across 58 files in
about seven and a half minutes, with nothing else at work on the computer.
Earlier that day it passed 1,100 tests across 55 files in about ten minutes
beside a live research run. Before the external-agent adapters were retired, the December 6
full run passed 1,257 tests across 46 files. The account-connected runs
below were separate live checks.

The end-to-end tests and the captures start the program from `src/`, once for
each test. Do not edit `src/` while they run: a test would start whatever is
half saved.

UI fixtures use temporary homes and scripted stand-ins. Direct-model integration tests use local HTTP servers. The account-connected checks are recorded separately.

### Looking at the interface

```sh
bun run gallery                  # every Rogue Scientist UI component, its states, themes and widths, in this terminal
bun tools/samples.ts /tmp/roguescientist-samples   # a throwaway home with two hand-written sample conversations
ROGUESCIENTIST_HOME=/tmp/roguescientist-samples ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-software
ROGUESCIENTIST_HOME=/tmp/roguescientist-samples ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-trip
```

To see the Analytics page without a real agent or any plan use:

```sh
bun tools/sim-lines.ts                     # ten sample paths
bun tools/sim-lines.ts --tasks FILE.json   # the paths of a real run
```

To see the Ideas pane the same way, with ideas named, left out, taken up,
set aside and added by the lead:

```sh
bun tools/sim-ideas.ts
```

To see the Prior work page the same way, with a record of prior work as a
literature survey would have left it: notes with their lines of work, and
the survey as written (every work and address in it is made up). It prints
the page as it opens, with two lines of work shut and a list opened, with a
work opened, and at two smaller sizes:

```sh
bun tools/sim-prior.ts                   # the survey ended
bun tools/sim-prior.ts --state started   # the survey still at work
```

It starts Rogue Scientist in the Laboratory on a throwaway home, writes research
paths with their tasks into that home's record and their attempts into the
score file, opens the page and prints the screen with the first line
chosen, with the third chosen, and at 110 by 36 and 80 by 30. The captures
are drawn with coloured halves of characters; in Ghostty the map is drawn
in pixels, with round dots and rings. FILE.json is `{"paths": [{"name",
"task", "t", "rows", "gains"}]}`, as read from a run's record.

To see the Sub agents tree move without a real agent or any plan use:

```sh
bun tools/sim-live.ts
```

It starts Rogue Scientist in a pseudo-terminal on a throwaway home, gives a simulated
agent a research path, and then acts as that path from outside: it says two
ideas, starts two batches of real jobs on this computer and writes one
attempt to the score file. It prints what the commands answered and the
screen with the path closed, opened, and with each idea opened. It is the
quick look before a real run, and does not replace one.

To watch a board being drawn, start Rogue Scientist with the simulated agent in an
empty directory, ask it for a board, and start the stand-in for a training
program beside it in another terminal:

```sh
mkdir -p /tmp/board-demo && cd /tmp/board-demo
ROGUESCIENTIST_HOME=/tmp/board-demo/.home ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off roguescientist   # then type: a board for the training runs
bun <path to Rogue Scientist>/tools/board-demo.ts /tmp/board-demo --interval 500               # in a second terminal
```

For a score over time, type `search for a better score` instead and start
the stand-in with `--search`: it appends one experiment at a time to
`roguescientist-score.jsonl`, most of them ties, a few worse, three better, each with
a note of what it tried. The simulated agent hands over no board for this:
the pane opens when the file has its first row. Start a second conversation
in the same directory afterwards and its agent is told what the file says
was tried. A goal can be tried on the simulated agent too ("Set a goal for
this conversation" in the commands, or `/goal`): it answers each go-on
message in a line (`tests/keep.test.ts` runs the same).

For pictures, type `a board with samples for the training` and start the
stand-in with `--pictures`: besides the three runs it saves a picture of a
classifier's boundary after every fifth step, `samples/epoch-NN.png`, and the
board shows the latest six beside the loss (the capture `28a-board-pictures`).

Without the stand-in program no file is ever written, and that is how to see
what Rogue Scientist tells an agent about a board it cannot draw: when the simulated
agent's command has ended, a message from Rogue Scientist names each panel and what is
missing, and the agent answers it. `a board plan for the training runs` hands
the board over and runs nothing, so nothing is said until a later turn has
run something.

`tools/board-demo.ts` appends one line for every step of three runs to
`runs/<name>/metrics.jsonl`. Its figures come from a formula and are the same
every time.

Neither starts an agent or calls a model. The gallery's keys are in its last
row: arrows choose a component, `S` steps through its states, Enter opens and
folds, `W` narrows the stage and `T` changes the theme. Its "Live" story
writes a reply out a few characters at a time, so a table and two charts can
be watched as they are drawn; Enter plays it again. Its "Board" story does
the same for a board: three runs gain a step four times a second, from the
formula of `tools/board-demo.ts`, and no file is read.

`bun tools/plots-preview.tsx` shows three drawings, of which the first has
since become the `squares` panel and the other two are not yet panels of a
board: squares packed in a square (`--packing <csv>` reads a file with the
columns `id,n,square_id,x,y,angle`; without it a sample of five squares is
drawn), a heat map and a grid of small pictures, the last two from sample
values that say so. The packing is real pixels in a terminal that shows
pictures.

`bun tools/chart-preview.tsx` draws the same three runs four ways side by
side: dots as a reply draws them, dots smoothed on a scale by powers of ten,
coloured half blocks, and real pixels. With `PREVIEW_PIXELS=image`, in a
terminal that shows pictures, the fourth is a real picture; in any other it
says that it cannot be shown. It is how the picture chart was chosen, and it
is the quickest way to see what a terminal can show.

To see the same in the application without a real agent, start it with the
simulated agent and ask for a chart:

```sh
ROGUESCIENTIST_SIM=1 ROGUESCIENTIST_HOME=/tmp/roguescientist-try ROGUESCIENTIST_DISCOVERY=off bin/roguescientist   # choose "Simulated agent" with F3, then type: show me a chart
```

### The session engine and the store

| File | What it covers |
|---|---|
| `tests/core.test.ts` | The transcript reducer and the session engine: turns, queueing, cancel, failures, permissions, the handoff summary, persistence, logs |
| `tests/regressions.test.ts` | Defects found in live use and in review, each with the test it lacked: queue and cancel races, permissions that outlive a turn, Codex subagent threads, a database that cannot be written, text cut through an emoji |
| `tests/two-processes.test.ts` | Two Rogue Scientist processes on one home: who runs a turn, what the other one shows and refuses, and what happens when the first one is gone |
| `tests/boot.test.ts` | Changing a setting in the running program, and which panes a collaboration run uses when it is run again; the minds asked before the first research path, a request for paths waiting for them, and that they are asked once |
| `tests/config.test.ts` | Config validation, defaults, bad input, key chords, the example files, and rewriting the file without losing a hand-written one |
| `tests/file-tools.test.ts` | The file tools Rogue Scientist gives to plain models stay inside the working directory, symbolic links included |
| `tests/fuzz.test.ts` | Seeded property tests for the workspace, the layout functions, the reducer, config validation, the store and small helpers |

`tests/fuzz.test.ts` takes `FUZZ_RUNS` (default 60, the base number of runs)
and `FUZZ_SEED` (default 20261205). A failure prints the seed that produced
it, and `FUZZ_SEED=<seed> FUZZ_RUNS=1 bun test tests/fuzz.test.ts` repeats it.

### Agents

| File | What it covers |
|---|---|
| `tests/adapters.test.ts` | The OpenAI-compatible model adapter against a local HTTP server |
| `tests/google.test.ts` | The Gemini API with a Google AI Studio key: the models that answer in text, a pasted key checked with no generation, and what Google sends beside a tool call sent back with it |
| `tests/zai.test.ts` | Z.ai: the GLM models that answer in text, a pasted key checked at the address of its kind and kept with it, and a conversation sent to that address |
| `tests/groq.test.ts` | Groq: the listed models that answer in text, the one with the most room as the default, a pasted key checked with no generation, and a conversation with the key |
| `tests/nvidia.test.ts` | NVIDIA's catalog cut to the models an agent can be, a pasted key checked and kept only when accepted, and a conversation with the key sent only with a request |
| `tests/permission-prompt.test.ts` | What a person can read before answering a request, what "always allow" covers, and taking it back |
| `tests/agent-helpers.test.ts` | An agent asking Rogue Scientist to bring in other agents: approval, limits, results going back, stopping; research paths that go on after each report, the order of work held before paths start, and what the lead is told when a path ends |
| `tests/awake.test.ts` | The computer's sleep: a look at the clock that comes late is a stretch slept, a timer that runs out after its time awake, keeping the computer awake while there is work and letting go after it, the sentence that says a sleep, and the time nothing worked in a home kept as stretches with none counted twice |
| `tests/keep.test.ts` | A goal: when the next turn is begun and when it is not, what ends a goal, the lead's turns beginning on what its paths do and nothing asking it to go on beside them |
| `tests/steer.test.ts` | A message given to a turn that is running: `/steer` from the person stops what was not yet run, a message from Rogue Scientist is read before the next step and stops nothing |
| `tests/ideas.test.ts` | What is close to an idea a path says, by shared words |
| `tests/paths-tree.test.ts` | The Sub agents tree: a path in two lines, its ideas and experiments when opened, the best starred |
| `tests/breadth.test.ts` | The row under the heading of the Attempts card: how many attempts gave a score the record did not hold (a result from outside is known and is no attempt), the three counts in full on one row, on two rows in a pane of 60 columns, in short words where that is too wide, the spread alone in a narrow pane, and what it says for one agent with no paths |
| `tests/lines.test.ts` | The lines of work: the words of a task, which tasks are near, the groups and where they are cut, a map that is the same each time, which paths improved the best, a line named by its latest path, the sentences of a row, and the Analytics page: its rows inside every width, the facts in fewer words in a narrow place, the dots, a click on the map |
| `tests/compact.test.ts` | The summary of a long conversation: which part it stands for (never the task that began it, never what the model has not read, never between a request and its results), what the model is handed to write it from, and whole turns with a stand-in for the model: refused for its size in the words of Claude's command and going on with the summary in place, cut where no summary comes, one summary for a reply at most, any other failure ended as before, and the summary written before a refusal when the model says its room is nearly full |
| `tests/directions.test.ts` | Directions: the lines an answer of a mind from outside ends with, two minds naming one direction, a row taken by a path, set aside or with no answer, read from a real record (only answers given whole), `roguescientist directions` and `aside`, a path that reads like the most worked line held back until every row has an answer, and a path of another kind not. With it: a line of work against itself (its own best, its gains, attempts since), and the spread of attempts over the lines |
| `tests/codex-thread.test.ts` | A conversation as one thread of Codex: the whole conversation in the first call and only what was added in each later one, a new thread when what Rogue Scientist holds changed, a failed turn, a wait, a call that is stopped, a thread that fills what the model takes. One test runs the installed Codex in its server mode against a local stand-in for the service and reads the requests: one name for the conversation in every call, each call the one before it with more at its end, no tool, and the person's tool server and end-of-turn program not started |
| `tests/codex-model.test.ts`, `tests/model-harness.test.ts`, `tests/limits.test.ts` | The Codex and Claude routes: reading a reply, why a call failed, shortening a long conversation, provider switching, usage limits |
| `tests/collab.test.ts` | Workflows: sequence, parallel, review loop, limits, stopping, a run carried out by another Rogue Scientist, and a git worktree for each agent |

### Histories of other tools

| File | What it covers |
|---|---|
| `tests/discovery.test.ts` | Reading Claude Code and Codex history from a fixture home, read-only: awkward input, damaged files, very large files |
| `tests/discovery-shapes.test.ts` | One field at a time of a conversation file replaced by every kind of value: reading never fails and the rest is still read |
| `tests/discovery-others.test.ts` | OpenCode, Pi and Antigravity histories |

### Workspace and interface

| File | What it covers |
|---|---|
| `tests/prior.test.ts` | The web for every agent: a page of HTML as text (what goes, what stays, links as a list), addresses that are no part of the web refused also behind a redirect, the record of prior work (rows, one address written two ways, sources), Claude's search read from its command's events (found, not started as asked, failed, a limit, an answer with no search), which service carries a search, what an agent gets back (kept at once, answered from the record, close earlier searches named, a long page in parts, a page with no text, failures kept), and the three tools in every agent's list. A note of a source (kept as a row, said back where it stands, a later note laid over an earlier one, one claim written with more or fewer digits read as one; the authors, year and line of work of a literature survey, the lines of the record said back, a work cited by the names its note gives). The words of the literature survey (what it is told, with the skill file whole; that the skill's headings are the ones the page reads and its note fields the ones the tool takes; what the record holds by line of work; what the lead is told at its end, and the survey kept as a file), a survey as written read by its headings, and the rows of the Prior work page: the lines of work filling from the notes, the survey's parts, a line shut, a work opened, the lists opened, every row inside its width at four widths. No test asks anything of the web: `tests/preload.ts` sets `ROGUESCIENTIST_SEARCH=off`, and with no search no survey is started in any other test. The survey at the start of a run (it starts with the brief, a request for paths waits for it, it reaches the lead once and is kept as a file, no second one is started) is in `tests/boot.test.ts` |
| `tests/ideas-pane.test.ts` | The rows of the Ideas pane: only what waits, the latest first, who had it, an opened idea whole, no length that ends the list |
| `tests/workspace.test.ts` | Tabs, splits, stacks, floating panes, resize, close, a split that does not fit, saving and restoring a layout, damaged saved layouts |
| `tests/render-log.test.ts` | React keeps no measurement of its renders once `src/ui/no-render-log.ts` is loaded, a control that it does without, and that the program's entry loads it first |
| `tests/overlay-layout.test.ts` | Overlay sizes at every terminal width, list position markers, preview text |
| `tests/theme.test.ts` | Every theme keeps its text readable against its backgrounds |
| `tests/stretch.test.ts` | The conversation as the person and the agent: what passed between two of the person's messages as one stretch, a message before the answer as a line, what a line says, how many rows are loaded, and where the keyboard goes |
| `tests/section.test.ts` | The frame of a pane: its heading in the upper edge with what stands at its right, at every width, and the lower edge |
| `tests/packing-comparison.test.tsx` | Which two placement files are compared, squares matched whatever their order and label, and the Layouts card: every puzzle of the later run in order, a step with `N` and `P`, and `C` for only the puzzles whose side changed. Rewritten for the card on 2026-12-09 |
| `tests/ui-components.test.tsx` | Interface parts drawn into OpenTUI's test renderer: the Inbox, the conversation list, the agent picker, Settings, the collaboration form, the status bar, stop all, and the rows that give way in a narrow pane, each at every width. The welcome screen's layout at every size: the stage and the smaller screen, the columns of facts and the agents named in them, and one row for a thing asked several times |
| `tests/welcome-art.test.ts` | The scientist and the name of the welcome screen as pixels: the cells each takes at every size, the dark line around the figure, its colours when small, the width of the name and its place in its strip |
| `tests/board.test.tsx` | The board: which files a board may name and which are refused, reading JSON lines, CSV and TSV as they grow (a half-written line waits, a file written anew is read again, several files as one run, the later part of a large file, nothing through a link that leaves the directory), figures, runs and lines from the rows at every width, the sentence a panel says while it has nothing to draw, a chart as a picture (which pixels a line colours, a run that ends early, smoothing, a scale by powers of ten, round numbers that differ, what is written along the bottom and under the chart), the board drawn at five widths and in a short pane, and the pane Rogue Scientist opens: once, in the middle of a turn, beside the conversation and its helpers |
| `tests/ui-kit.test.tsx` | Rogue Scientist UI (`src/ui/kit`): the layout functions at every width, what is read from a conversation's own records (helpers and how they stand, files changed, a turn's summary, plans), the checks on content an agent hands over as data, bars, plots and sparklines at every width, a block read at every point of its arrival, and every component drawn at wide and narrow widths |

### Command line

| File | What it covers |
|---|---|
| `tests/cli.test.ts` | How arguments are read, what each command accepts, what the text output looks like |
| `tests/cli-launcher.test.ts` | The launcher called from inside a project: that project's `.env`, `bunfig.toml` and `tsconfig.json` do not apply to Rogue Scientist |
| `tests/cli-permission.test.ts` | What an agent is told when it asks for permission is what was decided, also when the request has no answer that refuses it |
| `tests/cli-signals.test.ts` | Signals and a terminal that goes away: the turn is cancelled, the result is reported, nothing is left marked as working |
| `tests/cli-damage.test.ts` | A damaged, foreign or read-only database and an unusable home, each said in plain words that name the file |

### End to end

| File | What it covers |
|---|---|
| `tests/e2e.test.ts` | The real program in a pseudo-terminal, driven with keys and read from the screen: welcome, conversation, permission, queued messages, sessions, handoff, collaboration, settings, restart and restore, resize, and the headless commands |
| `tests/workspace-e2e.test.ts` | Layouts that used to replace the interface with a stack trace, on that launch and on every later one |
| `tests/two-windows-e2e.test.ts` | `roguescientist run` waiting for an answer in one terminal and the interface in another, on the same home: what the second one shows and which keys it offers |

### Compute and research

| File | What it covers |
|---|---|
| `tests/compute-state.test.ts` | The list of jobs read from disk only where a record changed: a record replaced, a folder added and removed, a row handed out that the caller may change |
| `tests/compute-local.test.ts`, `tests/compute-cli.test.ts` | Jobs on this computer: inputs and outputs, stopping, a worker that is gone, the job's own id, and `roguescientist compute`, with `compute batch` for the experiments of one idea |
| `tests/job-reason.test.ts` | Why a failed job failed in one line, the refusals before a job starts, and what a failed job is told about the jobs that ended well |
| `tests/share.test.ts` | The compute a path was allotted: a job outside its share is refused, what is left unused after paths start, and unused compute said once |
| `tests/colab-compute.test.ts`, `tests/hf-job_test.py` | The Colab and Hugging Face routes against local doubles |
| `tests/compute-pane.test.tsx`, `tests/compute-sign-in.test.tsx` | The Compute pane and signing in to a service |
| `tests/score-goal.test.ts` | A competition request that stays open until a checked candidate exists |

### Benchmark tooling

| File | What it covers |
|---|---|
| `tests/bench-adapter.test.ts` | The Harbor adapter's own checks (`bench/harbor/tests/test_agent.py`), each as one test. Skipped with a reason without python3 3.9 or newer |
| `tests/bench-watch.test.ts` | The benchmark viewer against made-up job directories |

### Helpers for writing tests

- `tests/helpers.ts`: `makeLab()` builds a session engine over a throwaway
  database with the scripted agent, `tempDir()`, `until()`.
- `tests/cli-helpers.ts`: `fixture()` makes a throwaway home, `roguescientist()` runs
  a command in it, `terminal()` runs the program in a pseudo-terminal and
  gives `shows()`, `screen()`, `type()`, `write()` and `exit()`.
- `tests/fixture-home.ts`: the invented projects and histories the
  end-to-end tests and the captures use. `AGENTS_FOUND` is what the welcome
  screen shows once it has found agents, at either of its sizes: a step
  `{ waitFor: AGENTS_FOUND }` waits for the welcome (a `waitFor` with a
  list waits for any one of its texts).
- `tests/preload.ts`: loaded before every test file (`bunfig.toml`). A test
  that sets no home of its own gets a throwaway `ROGUESCIENTIST_HOME`, so that no test
  can make or write the real `~/.roguescientist`.
- The scripted agent answers by keyword in the prompt: `edit` or `permission`
  asks for permission, `fail` fails, `slow` and `long` take time, `question`
  asks one, `review` reviews, `implement` reports work done, `delegate` asks
  for a helper.

## Visual tests

`tools/shot.ts` starts the real program in a pseudo-terminal, feeds it keys,
mouse events and resizes, reads the screen through a headless xterm, and writes
a PNG and a text copy of each screen. `tools/shots.ts` runs 29
scenarios at 80x24, 120x36, 160x48 and 200x60: the welcome screens, a
conversation, permission requests and their answers, failure and cancel,
the message box, the command list, the agent picker and a handoff, the
conversation list, splits, floating panes, the log, a terminal, a diff and a
file, tabs, a collaboration run and running it again, settings, help and
themes, restart and restore, a resized terminal, helpers on request, a queued
message and quitting, stopping every agent, a split there is no room for,
read-only mode, a board: waiting for its files, being written, finished,
and maximized, and the Compute pane with jobs that ended well and jobs that
failed, each failed one with its reason under it. For the board a script step starts `tools/board-demo.ts`
beside the application, so the files grow while the screen is watched.

A script waits for what the screen says, not for a number of rows or
milliseconds, wherever it can: a request is answered once its bar says a
letter will be read as an answer, and a row in a list is found by its name.
A script that counted rows captured the wrong screen when a setting was added.

```sh
bun tools/shots.ts                 # all sizes
bun tools/shots.ts --size 80x24    # one size
bun tools/shots.ts welcome splits  # only the scenarios whose names have these words
```

Last full run: 116 scenario runs captured, 101 screens per size, in
`screenshots/<size>/`. Of that run the welcome screen, the Compute pane and
the board at 80x24 were read by eye. At 80x24 the board is a title row above
the conversation until it is opened, so the board scenarios open it first.

These captures use the stand-in agents and a fixture home with invented
projects and sessions. They show the real interface, not real model output.

`tools/rough.ts` is the rough-handling pass: odd input (Unicode, a very large
paste, resizing while an answer streams, eight panes, keys mashed, clicks
everywhere, a broken config file, a terminal of 20 by 6 cells) against the real
program, to see that it survives.

Limits of the method: the PNGs are drawn by `tools/render_png.py` from the
terminal cell grid, so they prove layout, text and colour, not how a given
terminal emulator draws glyphs. The program was not driven by hand in Apple
Terminal, iTerm2, Ghostty, WezTerm or kitty during this work.

## Live checks

### Where the lines of work have landed, December 11

Read on a copy of the record of a live run on Santa 2026 (led by Claude,
8.5 hours, 30 research paths), with the run still at work on its own copy
of the code. `roguescientist lines` of the changed code began:

"30 research paths in 9 lines of work, grouped by what their tasks say. 384
attempts by paths. The attempts are spread as if over 5.2 of the 9 lines.
The own bests of the 8 lines of work that have a score lie within 1.5% of
each other (154,053 to 156,389). The best result known of others is
122,168."

Checked by the type check and by `tests/directions.test.ts`,
`tests/lines.test.ts`, `tests/breadth.test.ts`, `tests/keep.test.ts` and
`tests/agent-helpers.test.ts`. Not checked: the sentence as it
is said with a request for paths and with a plateau (`src/boot.ts`), which
no test reaches, and no agent has read it in a real run yet. What the
record of that run showed is in [known issues](known-issues.md).

### The Ideas pane, December 11

Seen in a simulated Laboratory run (`bun tools/sim-ideas.ts`) at 200x56,
150x46 and 110x36: the pane opens under the sub agents, the three panes of
the column share its rows, five ideas wait and two are answered, the two a
mind left out say so, and a click opens an idea whole with its field and
the models that had it. `roguescientist directions add` and
`roguescientist directions aside` answered as the tests say.

Seen in a real run the same night (a competition, the lead on a Claude
subscription, restarted on its own record): the lead asked sixteen minds
from outside, nine answered, and seven of those wrote "Left out:" lines
after the directions they named. The rows went from 20 to 97, 40 of them
left out, and the pane listed what waited. One model copied the words
"Left out:" twice into its lines; the form no longer invites that and the
reader takes the doubled words off.

Not seen: an agent adding a direction of its own in a real run, and the
pane opening by itself after a restart of a real run (it was opened by its
command there; the fix was seen in a simulated restart).

### The brief's share of the Board, December 12

Seen in a simulated run restored with a long brief and a score file, at
200x56 and 150x40: the brief takes a third of the Board and closes with
its own edge, the chart and fourteen attempts are in sight under it, its
right says "▸ the whole brief", a click opens it whole, the next shuts it
to two rows, and one more shows it as before.

Not seen: the same in a real run.

### The web for every agent, December 12

Checked by the type check and `tests/prior.test.ts` (24 tests), and seen
with real agents in a fresh home and folder, each allowed only to read:

- One request to the Claude command with only its web search switched on:
  the result was there after 5 seconds with 10 links and the search's own
  summary, signed in by the subscription, with no other tool and no MCP
  server.
- Claude (Sonnet) on a question that needs the web: it searched (7 s),
  opened a page that had moved (71 characters and one link), followed that
  link to the new page (151,835 characters) and answered, 34 seconds in
  all. Three rows were in the record and two pages kept as files.
- Gemini (`gemini-3.8-flash`, a service with no search of its own here), in
  the same folder on the same question: its search was carried by the
  Claude subscription (6 s), it opened two pages and answered. Six rows
  stood in one record under two conversations.
- It worded its search another way, so the record answered it nothing: it
  never learned what the first agent had found. Since then every search
  result names the earlier searches of the project with close words.
- Claude again, in the interface, asked for two searches and a page: the
  words Gemini had used were answered from the record and nothing was asked
  of the web, the new search named the two earlier ones and marked two
  results as read, and the page came from its kept file. The agent then
  corrected its first answer from that page. The conversation folds the
  three steps into "Worked 27s 3 lookups" and shows each with its own row
  when opened.
- Pages opened by hand: an arXiv abstract, a paper's HTML page (83,079
  characters, given in parts), a GitHub repository, Wikipedia, a PDF (kept
  as it came), and a Kaggle page drawn by scripts (said to hold no text).

Not seen: a search carried by any service but Claude; Claude at its limit
with a second service taking over (there is no second one); the tools used
by the one that leads and its research paths in a long run; GPT via Codex
using the two tools (its plan was at its limit).

### The survey of prior work, December 12

Checked by the type check, `tests/prior.test.ts` (37 tests), three tests in
`tests/boot.test.ts`, one in `tests/ui-kit.test.tsx`, and the ten test
files beside the change (317 tests). The page was read at 170x48, 110x36
and 80x30 from `bun tools/sim-prior.ts`. The full suite was not run.

Seen in a real run in a fresh home and an empty folder, the lead Claude
Fable on high reasoning, on the task of the run before it ("Pack 11 unit
squares into the smallest square you can"):

- The lead wrote its judge and its baseline, searched once and noted three
  sources itself, and handed over its brief four minutes in, with a request
  for four research paths in the same reply.
- The survey started in that second, on the lead's agent and model, and its
  conversation opened in the column of the sub agents. The request was not
  started, and the lead was told: "Missing before research paths can start:
  the survey of prior work that Rogue Scientist started when the brief was
  on the Board (its report reaches you when it ends, by 12:47 at the
  latest) and the views from outside ...". The ten minds asked before the
  first paths were asked as before: the survey did not count as a path.
- The survey made 17 searches, opened 40 pages and wrote 37 notes, and
  ended by itself after 9 minutes with a report of four sections. In the run
  before it, without the survey, 23 sub agents made no search in 29 minutes.
- The lead was told once, with the report and the record's own counts: 18
  searches, 130 sources found, 42 pages read, 38 with a note, 88 found and
  not opened. The survey's own report said "about 44 pages read": the
  counts said to the lead are the code's.
- The lead worked on beside the survey: it rebuilt the published packing
  from its formulas and had the best known side, 3.877084, as a row of its
  own before the survey ended.
- The Prior work page, opened from the commands, showed the survey's end,
  the counts, 38 noted sources with their numbers and kinds, the read ones
  and the ones only found.

Found in that run and changed since:

- Sources write one result with more or fewer digits (3.87708, 3.877084,
  3.8770835900228). Read as three numbers, the shortest was said to be the
  best a source claims. One claim written shorter is now read as one
  claim, and the source with the most digits is the one named.
- The chat showed the request that was not started as "Started 4 research
  paths", its first path with the survey's model and time and its third
  with a fresh mind's: a request was matched with any conversation of the
  same agent started at that moment. Conversations Rogue Scientist starts
  of itself are no longer matched to a request.
- A source with a title in characters two columns wide made its row 23
  columns too wide. Titles are padded by the columns they take.

Four minutes after the survey ended, the lead asked for four paths again
and they started, named after ideas from the survey's report and from the
views from outside. The run was stopped there: its agents from the
commands, its seven jobs each by its id.

Not seen: a survey ended by its hour, a restart while a survey is at work
(a test has the record and the store as a restart finds them, and the
survey starts again),
a survey on another agent than Claude, how much of a plan a survey uses,
and the three changes above in a real run (the record of that run was
drawn again with the changed code, and reads as meant).

### The literature survey, December 12

The owner read the Prior work page of the run above, a table of sources
with the number each claims, and asked why it says only a score: it needs
to be a literature survey. The survey and the page were rebuilt for that:
how a literature survey is done is a skill file the survey is given whole,
a note holds the authors, the year and the line of work of a work, the
survey as written is kept as a file, and the page follows the survey by
lines of work.

Checked by the type check, `tests/prior.test.ts` (42 tests), three tests in
`tests/boot.test.ts`, and the five test files nearest the change (243
tests). The page was read at 170x48, 110x36 and 80x30 from
`bun tools/sim-prior.ts`, with the survey ended and still at work. The
full suite ran once before the commit: 1,357 tests in 78 files, none
failed.

Seen in a real run in a fresh home and an empty folder, the same task and
lead as the run above (Claude Fable on high reasoning), with the views from
outside switched off to spare the plan:

- The lead noted five works itself before its brief, each with its
  authors, its year and a line of work: the tool's own description was
  enough for that.
- The survey started in the second the brief arrived. The lead's request
  for four paths in that reply was not started, and the chat showed it as
  "Asked for 4 research paths", each "not started": the wrong "Started 4
  research paths" of the run above did not come back.
- While the survey worked, the Prior work page showed the lines of work
  filling from the notes.
- The survey made 25 searches, opened 43 pages and wrote 36 notes, 30 of
  them with a line of work, and ended by itself after 13 minutes. It wrote
  under the five headings the skill asks for: nine statements under "What
  is established", each with its work and whether it was read there; four
  lines of work, each with its works in order and where the line stands;
  what is open; what it looked for and did not find, with the words it
  searched; what it could not read. It wrote no advice.
- Rogue Scientist kept the survey as `survey.md` (16,227 characters) and
  told the lead once, with the record's counts and the noted works by line
  of work: 27 searches, 184 sources found, 46 pages read, 35 works with a
  note in 4 lines of work.
- The page showed what is established, the four lines with 8, 19, 5 and 3
  works by author and year, and the parts after them, with no row wider
  than the page at 211, 170, 106, 76 and 40 columns.

Found in that run and changed since:

- The lead got the first 12,000 characters of the survey, so the part on
  what is open in the literature did not reach it. A survey is now given
  whole up to 40,000 characters.
- "What is established" was 37 rows and each line's text about 15, so the
  lines of work and their works were below the first screen. A long part
  is now its first paragraph until a click.
- The survey begins statements and list points in bold ("**Optimality.**",
  "**Trump 1979**"). The marks were taken out and the words read as plain
  text: they are drawn bold now.
- A note had its authors as "Levy, after Ahmed", and the page joined the
  two as "Levy and after Ahmed". One or two names are shown as written.
- The lines were named in small letters and read so beside the headings. A
  line's name begins with a capital on the page.
- The lead was told the lines by how many works each has. They are said in
  the order the survey wrote them.

The window was then restarted on the same home and folder with the changed
code, and the page read as meant with the real survey. The run was stopped
once the survey had reached the lead: its one running agent from the
commands. Its eight jobs had completed.

Not seen: research paths started after a literature survey (the run was
stopped before the lead asked again), a survey that keeps none of the
headings, a survey that names a line in other words than its notes, a
survey on another agent than Claude, and how much of a plan a survey uses.

### The checks on GitHub, December 11

The checks workflow (`.github/workflows/macos-checks.yml`) ran for the
first time, on a `macos-15` runner: the type check passed and the suite
ended at 1295 pass, 2 skip, 3 fail of 1300 in 10 minutes. Two of the three
are the captures of `tests/workspace-e2e.test.ts`, which need Pillow and
found none on the runner; the workflow now installs it. The third is
"a person talking to an agent mid-run does not have their answer taken for
the step's result" in `tests/collab.test.ts`, which ran out of its five
seconds there and takes four on a Mac at hand.

A second run with Pillow ended at 1295 pass, 3 fail again: the same test of
`tests/collab.test.ts`, and two captures whose program had not exited in
the 5 and 8 seconds their steps give it after Ctrl+Q. Built from that: the
workflow runs the suite with a limit of 30 seconds for a test that names
none, and with `SHOT_SLOW=2`, which makes `tools/shot.ts` stretch every
wait and time limit of its steps; and a capture whose program does not
exit now prints the screen it showed.

A third run with these ended at 1295 pass, 3 fail. The test of
`tests/collab.test.ts` passed. The two captures failed again, and the
screen they printed was empty: the interface had closed, and the program
had not exited 10 and 16 seconds after Ctrl+Q, where on a Mac at hand it
exits at once. What it waits for there after the screen is given back is
not found. The third was "an agent asks for helpers" in
`tests/e2e.test.ts`, whose picture of a stopped agent's pane did not hold
the task line; it had passed in the first two runs. Not seen: the workflow
passing.

### The noise of a measure and the computer's sleep, December 11

One run on the ShareChat task with GPT via Codex leading (gpt-6.2-astra) and
research paths on GPT and Claude models, four hours on the clock.

- The noise. The lead wrote "noise" with its baseline unasked, and a
  measured one: the standard error of the ROC-AUC, 0.0017. That was the
  wrong number for telling two models apart on the same rows, and the
  instruction had asked for it. With the reworded instruction and a row read
  against its own noise, the lead's rows carry the paired figure of each
  attempt against the best before it. Seen after that: "Best within the
  noise, not counted as a gain" for a step of 0.000005, a standstill said
  with "All the gains since then add up to less than a hundredth of what
  was gained before them", and the lead going to its sealed sample and to an
  analysis of where the model is weak instead of another blend. Not seen:
  the gate while the best stands refusing a path.
- The sleep. The Mac slept 22 minutes into the run, for 1h 51m, and every
  clock ran through it. With `src/core/awake.ts` loaded by a restart on the
  same home at 03:25, the program's own `caffeinate` held the Mac awake
  behind a locked screen (no sleep in the log from then to 04:03, when
  this was written). Not seen: a sleep that happens
  all the same and the sentence that says it.
- The full suite after these changes: 1295 pass, 0 fail, 76 files. Run
  again after the changes below, with the run still using every core:
  1297 pass, 2 fail of 1299. One was a new sentence to paths that held
  the word "chart", which the simulated agent answers with a chart
  (reworded). The other was the `status` test in `tests/cli.test.ts`, which
  gave the first row 400 ms to have its code saved before the code
  changed; it now waits for that. Both files pass since; the whole suite
  was not run a third time.
- The standstill after the restart. A gain was written at 04:28, 4h 21m
  after the goal began, and the best moved by 0.00025 in the 552 attempts
  after it. The sentence was said at 08:51, the first look after the best
  had stood as long by the clock as it took to reach, and eight minds were
  asked with it. Of those 4h 21m the Mac had slept or the program had been
  closed for 2h 38m, so by the work it was due at 06:11. Built from that:
  the time slept and the time closed are kept with the home and left out
  (`Away` in `src/core/awake.ts`). Not seen in a run.
- A path that renamed the measure. At 08:58 the path "shared-residual"
  wrote a difference of 0.000033 as a score under a name of its own. The
  lead was woken at 09:01 with "A real gain: path "shared-residual" wrote
  a score of 0.0000330716618", answered "No new development gain" and spent
  about eight rows over the next minutes bringing its measure back, while
  the path did the same twice more. What had been said of the standstill
  was forgotten with it, and eight minds were asked a second time at
  09:06. Built from that: the measure is what
  the last row with a number of the one that leads calls it, and a first
  score of a measure is no gain. Read with the new reader, the file of
  that run stays on the development measure through all of it. Not seen
  in a run.

- A late submission, and the rule lifted (from 09:39, the person present,
  after a restart with restore that loaded the changes above). The run had
  held itself to one row for each prediction and stood at 0.8416 for nine
  hours; a write-up it had read in its first minutes says such a model
  stops at about 0.841. Told that the rule was lifted, the lead scored
  0.87929 on the same rows within three minutes from the number of rows in
  a request, wrote it under a measure of its own name, and the score file
  was read as that measure with "385 rows were measured another way": the
  lead's own row changes the measure, as built that morning. It prepared
  the row-only file with `roguescientist research prepare kaggle`; the
  request was confirmed in the Research library and Kaggle scored it:
  public 0.83471, private 0.83678 (the announced prizes: 0.83747, 0.83667,
  0.83642). What the way there showed is in
  [known issues](known-issues.md).

- The unrestricted model sent, and the run closed at the person's word
  (from 10:24 the same morning). Told to freeze the model and prepare its
  test predictions, the lead ended its four research paths, fitted the
  frozen recipe on all 1,537,638 training rows in 3m 14s, checked every id
  and probability and prepared the request within four minutes. Confirmed
  in the Research library, Kaggle scored it: public 0.91424, private
  0.91523, against 0.92231 on the run's own development rows. The row-only
  file had gone from 0.84150 to 0.83471 the same way: the development
  score read 0.007 to 0.008 above the public one both times. Asked for
  each solution as a Kaggle notebook, the lead first wrote each as one
  script with the code and the trained model packed inside as a compressed
  block, 161 MB for the row-only one, ran both as jobs on Kaggle and
  compared what came back with its own file. The packed unrestricted
  script gave another file on Kaggle than on the Mac: the same 1,037,090
  ids in order, probabilities 0.002 apart on average and up to 0.47 on a
  row, and the lead wrote that the Kaggle scores belong to the two local
  files and to no other. Told that what goes public is read by a
  stranger, it wrote the unrestricted one again as 750 lines of plain
  Python that trains from the competition data. What this showed is in
  [known issues](known-issues.md).

### Directions from minds outside, December 10

A run of 16 minutes in the Laboratory, a fresh home and folder, in a
window: 11 unit squares to pack, a checker of under a second given, the
lead on `gpt-5.6-luna` at medium effort, and no agents but Codex and the
free services.

- Before the first paths Rogue Scientist asked seven free models. Six
  answered and each ended with the lines asked for, seven directions in
  all, from tiling theory, crystallography, the floorplans of chips,
  sphere packing, granular physics and geometric optimisation (two). One
  (the Gemini API) failed.
- The one that led asked for seven research paths, one for each
  direction, and the record read "7 taken by a path, 0 set aside, 0 with
  no answer yet". The row under the heading of the Attempts card read
  "0 of 7 directions with no answer".
- Its first request named the minds and not the directions
  (`from="OpenRouter"`, `from="Groq"`), and was refused; the next was
  right. The answers are handed over under "From OpenRouter:", and
  nothing had said the rows by name. Corrected the same day: the rows
  with no answer are named with the answers, and a refusal names every
  row.
- Paths were refused twice before that for the order of the work: no
  brief, then no baseline, no look at the compute and the views from
  outside not yet in.
- Codex took 499,259 input tokens in all, 378,880 of them read from cache,
  and 43,768 output tokens; 389,445 of the input was the lead's. The six
  minds took about 2,400 input and 20,700 output tokens of free services.

The run was stopped three minutes after the paths began, before any had
written an attempt. Not seen for that reason: the spread and a line's own
tally with real attempts, a path held back while directions have no
answer, and an attempt with no score.

### The summary of a long conversation, December 10

One turn of GPT through Codex (`roguescientist run`, a fresh home and folder), with
what Codex takes at once lowered to 40,000 characters
(`ROGUESCIENTIST_CODEX_MAX_INPUT`) so that the conversation outgrew it within minutes.
The task: run eight commands one at a time, each printing a code in its
first line and 900 lines after it, and answer with the eight codes and
their sum. The codes were in no message but the outputs.

- Three times the conversation reached about 38,900 characters, the model
  wrote a summary of its 4 or 5 oldest messages, and the conversation
  stood at about 18,000 characters after it. Each request for a summary
  sent 3,455 to 3,832 characters.
- The third summary held the six codes of the commands it stood for, the
  first two of them carried over from summaries before it, and named the
  two commands still to run. The answer had all eight codes right and
  their sum, and every command was run once.
- The turn took 80,701 input tokens, 22,784 of them read from cache, and
  876 output tokens.

A first run the same day found two faults, both corrected before the run
above. The model took the request for the summary to be what the person
had asked for, and wrote its own command's standing instructions into the
summary as the person's constraints: the request now says what it is, and
hands over the task that began the conversation to judge by. And the
second summary lost what the first one held, because an earlier summary
was shortened like a command output: it is now handed over whole.

Not seen: the summary with Claude, Grok or a plain endpoint, and a
conversation of a research run, where what has to be kept is not a list
of numbers.

### What Codex reads from its cache, December 9

Measured with a ChatGPT sign-in on `gpt-6-luna` at low effort, a
few short calls each time.

| What was sent | Input tokens | Read from cache |
|---|---|---|
| A text of about 33,000 tokens, Codex started for the call (as Rogue Scientist did) | 32,779 | 0 |
| The same text again four seconds later, Codex started anew | 32,779 | 0 |
| The same text with one exchange added, Codex started anew | 32,801 | 0 |
| A text of about 40,000 tokens as the first turn of a thread in Codex's server mode | 39,688 | 2,432 |
| A second turn in that thread | 39,706 | 39,552 |
| A third turn | 39,721 | 39,552 |

Then one real conversation through Rogue Scientist's Codex route and Rogue Scientist's own
tools: read three files of about 6,000 tokens each, one per step, add the
three numbers, then a second question. Eight model replies.

| Reply | What went | Input tokens | Read from cache |
|---|---|---|---|
| 1 | The whole conversation | 838 | 0 |
| 2 | Only what was new | 6,539 | 0 |
| 3 | Only what was new | 12,234 | 6,400 |
| 4 | Only what was new | 17,919 | 12,032 |
| 5 | Only what was new | 18,827 | 17,792 |
| 6 | Only what was new | 19,647 | 18,688 |
| 7 | Only what was new | 20,465 | 19,456 |
| 8, the second question | Only what was new | 20,504 | 20,352 |

Of 116,973 input tokens, 94,720 were read from cache (81%), and the share
rises with the length of a conversation. The same conversation made the old
way reads none. The first attempt fell back to the old way with its notice:
Codex lists the tool servers of its plugins beside those of the settings
file, and one of them has no entry to switch off. They are now listed under
Rogue Scientist's own settings, which leave the plugins out.

Not measured: a run of hours, and what the plan's allowance shows after one.
The run that was going while this was built used about 5% of the plan's
week in an hour the old way.

### What Claude reads from its cache, December 9

Measured with a Claude sign-in on `claude-haiku-5-5`, two short
requests each time, the command started for each as Rogue Scientist starts it.

| What was sent | Input tokens | Read from cache | Written to cache |
|---|---|---|---|
| A text of about 24,000 tokens as one message (as Rogue Scientist did) | 23,964 | 0 | 23,962 |
| The same text with 30 lines more at its end | 24,980 | 0 | 24,978 |
| Ten parts of one message (`--input-format stream-json`) | 24,038 | 0 | 24,036 |
| The same ten parts and two more after them | 25,051 | 23,637 | 1,412 |
| 300 parts | 20,397 | 0 | 20,395 |
| The same 300 parts and two more | 21,392 | 19,998 | 1,392 |

Claude reads from cache what is the same up to the end of a part of a
message. One text that has grown is another text, so nothing was read and
all of it was written again, and writing costs more than reading anew. When
anything stood after the last old part (a question at the end) nothing was
read either: the new parts have to come last. The cache it wrote was the
kind kept for 5 minutes.

The command writes the kind kept for an hour when it is started with
`ENABLE_PROMPT_CACHING_1H=1`, also on a subscription:

| What was sent, with that setting | Input tokens | Read from cache | Written to cache |
|---|---|---|---|
| Ten parts | 24,067 | 0 | 24,065, all of the kind kept for an hour |
| The same ten parts and two more, three seconds later | 25,083 | 23,666 | 1,415 |
| The same twelve parts again, 7 minutes later | 25,084 | 24,684 | 398 |

Rogue Scientist starts the command with that setting. A path that asks for many
steps in one reply (Fable did) replies 7 to 20 minutes apart, and with the
cache of 5 minutes each of its replies would have paid for the whole
conversation again.

Then one real conversation through Rogue Scientist's Claude route and Rogue Scientist's own
tools, on Haiku, in a throwaway home: a prompt of about 17,000 tokens, two
files read one after the other, then the answer.

| Reply | Input tokens | Read from cache | Written to cache |
|---|---|---|---|
| 1 | 17,796 | 0 | 17,794 |
| 2 | 17,964 | 17,398 | 564 |
| 3 | 18,132 | 17,567 | 563 |

Then the run of December 9, restarted on the same home with this code at
05:57. Its first 22 minutes:

| Path | Model | Replies | Input tokens | Read from cache |
|---|---|---|---|---|
| refill-followup | claude-haiku-5-5 | 21 | 1,157,851 | 1,067,246 (92%) |
| offgrid | claude-fable-5-2 at xhigh | 9 | 676,744 | 541,493 (80%) |

Two replies of the path on Fable came 434 and 325 seconds after the one
before, past the 5 minutes of the cache the command keeps by itself: they
read 65,736 of 89,097 and 108,437 of 115,373 input tokens from cache.

Not measured: what Claude's plan shows after a run. Its command does not
say that share, as Codex's does.

### Research with several models

On December 7 and 8, 2026, the real program was run in a visible Ghostty
window on Squares in Squares, from one sentence and the competition's
address, in a fresh directory each time, with GPT via Codex as the lead.
Each run was watched from its screen and from its run database.

| What was looked for | Seen |
|---|---|
| The lead writes its brief, sets a goal, measures a baseline and looks at the compute before any path starts | Yes, in every run |
| Paths on several models at the same time (Claude and GPT models), light ones first and stronger ones later | Yes; seven to ten paths in a run |
| Paths go on after each report | Yes; five worked for an hour in one run |
| The lead works beside its paths and ends paths with a reason | Yes |
| Jobs on this Mac and on Kaggle | Yes; the Mac reached 90 to 100% busy at times |
| No path on a provider whose usage limit is reached | Yes (Antigravity and OpenRouter were at their limits) |
| A goal taken up again after Rogue Scientist was closed and opened | Yes |
| A failed job's reason on the line under it | Yes |

The best score from Rogue Scientist's own search was 22.83 after 1 hour 20 minutes,
from a grid baseline of 28.94. What these runs did not show is listed in
[known-issues.md](known-issues.md#research-with-several-models).

### The order of turns and the tree, December 8

The same task was run before and after the flow described in
[research.md](research.md) was built (experiments of one idea started
together, the lead's turns beginning on what its paths do, what is left
unused said with a result, the Sub agents pane as a tree). First 12 minutes
of each run, read from the run database:

| | Before | After |
|---|---|---|
| Experiments | 17 | 42 |
| Of them run by the lead itself | 11 | 8 |
| Compute time used | 140 s | 560 s |
| Experiments started as a batch | none | 24, in 3 batches |
| A failed path heard by the lead | after 2 min 15 s | after 5 s, and replaced within 20 s |
| Best score at 12 minutes | 23.40 | 24.29 |

The work became wider and the lead led. The score at 12 minutes did not
become better: one run each is no measure of that, and it is the first open
item in [known-issues.md](known-issues.md#research-with-several-models).
The later run was stopped at 147 experiments, 117 of them by the paths, with
a best of 23.61.

Faults this run showed that no test had, each fixed and seen fixed in the
same run after a restart of the window:

| Fault | Now |
|---|---|
| A request for paths was not acted on for minutes, because a message from Rogue Scientist kept the lead's turn open | A reply that asks for paths ends the turn; the path started 1 s after the reply |
| The notice of unused compute came three times in four minutes | Once, and again only after twice as long (seen at 2 min and at 5 min) |
| Rows of an opened path doubled | Every row of the tree has its own key |
| "The leading public score is 22.03" was read as a score the reply claimed | Scores said of others are not claims |
| A star on an experiment that printed a penalty score of 0 | The star follows the path's best in the score file |
| An experiment that gave no score showed nothing | Its last line is shown |
| A path said idea after idea and ran none | The count is said back to it, once per idea |
| Paths that had ended filled `roguescientist compute shares` | One line names them |
| A conversation through the OpenRouter router changed model between requests | It keeps the free model it was given |

Held by tests and not seen in this run: "too many requests" from an agent's
service said with the result of a request for paths (Codex did not answer
so again), and the tree's header in a pane too narrow for it.

### The earlier external-agent build

These checks were made when Claude Code and Codex ran as whole agents with
their own tools. That build was retired: Rogue Scientist now calls their models and
runs the tools itself. The table is kept as a record. The tools it names
(`tools/live-multi.ts`, `tools/live-smoke.ts`) went with that build, and so
did its captures.

| Check | Result |
|---|---|
| Claude Code through the interface: prompt, a command permission, an edit permission, both allowed, file written | Pass (`claude-01` to `claude-04`) |
| Claude Code: a background helper asks for permission, and the conversation is resumed afterwards | Pass (`claude-05`, `claude-06`) |
| Codex through the interface: prompt, read, edit, answer | Pass (`codex-01`, `codex-02`). Codex edited inside the project without asking, which is its own sandbox policy, see providers.md |
| Collaboration through the interface: Codex implements, Claude Code reviews and approves | Pass, one run (`collab-01`, `collab-02`, `collab-05`) |
| Headless `roguescientist run` with Claude Code and with Codex: streaming, deny, cancel | Pass |
| Resume in a new process: both agents recalled a code word from the earlier turn | Pass |
| Claude Code and Codex at once (`bun tools/live-multi.ts`): both in one collaboration run at the same time, each asking Rogue Scientist for the other as a helper, a helper stopped while it works, both asking for permission at once with one allowed and one denied | Pass, 36 checks in five scenarios |
| "Always allow" with each agent (`bun tools/live-multi.ts standing`): it holds, it is listed, and taking it back makes the agent ask again | Pass |

Live coverage still has gaps for model endpoints other than OpenRouter,
worktree collaboration and revision requests with real agents, Linux and
Windows.

### OpenRouter free models

On December 6, 2026, Rogue Scientist connected through OpenRouter's browser approval
flow and completed two read-only conversations through the normal CLI.

| Model requested | Task | Observed result |
|---|---|---|
| `openrouter/free` | Multiply 17 by 23 | Returned `391`. |
| `google/gemma-4-31b-it:free` | Read and sum a file | OpenRouter returned HTTP 429 from the upstream provider. |
| `nvidia/nemotron-3.5-lightning:free` | Read the same file containing 47, 83 and 21 | Rogue Scientist recorded a successful tool call and the model returned `151`. |

The NVIDIA run was a separate retry with an explicitly selected free model.
OpenRouter reported 853 input and 89 output tokens for the arithmetic turn.
Rogue Scientist recorded 1,767 input and 146 output tokens across the file-reading turn.
[Setup and commands](configuration.md#endpoints)

### NVIDIA models

On December 8, 2026, with a key of a new NVIDIA account given to
`roguescientist nvidia login` (a made-up key was refused first, with HTTP 403 and
nothing saved), each model `roguescientist nvidia models` listed was run once with
`roguescientist run --provider nvidia --model MODEL --permission read-only` in a
throwaway home, on a task that needs a tool: read a file and say the pass
phrase in it.

| Model | Result |
|---|---|
| `nvidia/nemotron-3.5-lightning-30b-a3b` (the default) | Read the file and answered. Also `391` for 17 times 23 |
| `nvidia/nemotron-3.5-bolt-e4b`, `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3-ultra-550b-a55b`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `poolside/laguna-xs-2.1` | Read the file and answered, in 10 to 15 s |
| `minimaxai/minimax-m3.1-flash`, `thinkingmachines/inkling-2-small`, `mistralai/mistral-large-4-1t-a52b`, `moonshotai/kimi-k3.1-pro` | Read the file and answered, in 26 to 60 s |
| `stepfun-ai/step-5-preview` | Answered rightly after 140 s |
| `google/gemma-3-12b-it`, `google/gemma-3-4b-it` | HTTP 404 from NVIDIA: not found for the account. The catalog lists them all the same |
| `z-ai/glm-5.3-flash` | No answer in four minutes; the check was stopped |

Not seen: NVIDIA's answer to too many requests, a research path on an
NVIDIA model in a run, and a long conversation.

### Gemini API with a Google AI Studio key

On December 8, 2026, with a key of a new Google AI Studio project given to
`roguescientist google login`, `roguescientist google models` listed 22 Gemini models. The
check was stopped after eleven of them at the person's word, so as not to
use the key's allowance. Each was run once in a throwaway home on the task
of reading a file and saying the pass phrase in it.

| Model | Result |
|---|---|
| `gemini-flash-lite-latest`, `gemini-3-flash-preview` | Read the file through Rogue Scientist's tools and answered, in 17 and 23 s |
| `gemini-flash-latest`, `gemini-3.8-flash`, `gemini-3.1-flash-lite`, `gemini-3.1-flash-lite-preview` | HTTP 503: the model had high demand at that moment |
| `gemini-pro-latest`, `gemini-3.1-pro-preview`, `gemini-3.1-pro-preview-customtools` | HTTP 429: over the quota of the free project |
| `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-2.5-flash-lite` | HTTP 404: no longer available to new users |

Not tried: the Gemini 4 models and the other flash models. Not seen: a
research path on a Gemini API model in a run.

### Z.ai with its free model

On December 8, 2026, with a key of a new Z.ai account that holds no balance:

| What was tried | Result |
|---|---|
| A made-up key at `roguescientist zai login` | Refused with HTTP 401, nothing saved |
| The real key, said to be of a GLM Coding Plan (it was not) | Accepted, and 13 GLM models listed. Two requests on `glm-5.3-flash` were refused: "Insufficient balance or no resource package" (HTTP 429, code 1113) |
| The same key at the general address, on the free model `glm-4.7-flash` | One request answered "temporarily overloaded" (HTTP 429, code 1305). The next read a file through Rogue Scientist's tools and gave the pass phrase in it |

Z.ai's price list gives `glm-4.7-flash` and `glm-4.5-flash` as free, and its
list of models does not name them. Rogue Scientist adds them and makes the first the
default. `glm-4.5-flash` and the paid models were not tried.

### Groq

On December 8, 2026, with a key of a new Groq account:

| What was tried | Result |
|---|---|
| The list of models with no key, and with a made-up key | Refused both with HTTP 401 |
| The real key at `roguescientist groq login`, then `roguescientist groq models` | Accepted, and four models listed that an agent can be |
| A plain question with no model named | Went to `openai/gpt-oss-120b`, the listed model with the largest context window, and was answered rightly in 14 seconds |
| A request to read a file | Read it through Rogue Scientist's tools and gave the pass phrase in it, in 12 seconds |

One request of Rogue Scientist with its tools was about 2,150 tokens, under the 8,000
a minute Groq gives a free organization on this model. The three other
models were not tried, and no research path has run on Groq.

### Colab CPU job

On December 6, 2026, Rogue Scientist submitted **Count primes through 100,000** to a
standard Google Colab CPU runtime. A Python sieve ran on Linux x86-64 and
exited with status 0. Rogue Scientist retrieved `prime-count.json`. An independent
local count using trial division agreed on both values.

| Result | Value |
|---|---|
| Primes through 100,000 | 9,592 |
| Largest prime in that range | 99,991 |
| Active Colab assignments after release | 0 |

The account had zero paid compute units. On the initial CPU allocation check,
Colab reported an aggregate usage rate of 0.08 CU/hour. Rogue Scientist released that
runtime before submitting the calculation on a fresh standard CPU. After the
job and final release, Colab reported 0.00 CU/hour and a balance of 0.00.
The CLI reports the rate across active assignments. [Colab CLI usage reporting](https://github.com/googlecolab/google-colab-cli/blob/v0.8.1/docs/04_automation_and_utility.md)

To repeat the calculation, allocate a CPU lease in Rogue Scientist, then run these
commands from the project directory. Replace `LEASE_ID` with the ready lease
and `JOB_ID` with the ID printed by `submit`.

```sh
roguescientist compute submit --runtime LEASE_ID --name "Count primes through 100,000" \
  --minutes 2 --output prime-count.json -- python3 -c '
import json, math, platform
from pathlib import Path

limit = 100_000
sieve = bytearray([1]) * (limit + 1)
sieve[:2] = bytes(2)
for p in range(2, math.isqrt(limit) + 1):
    if sieve[p]:
        sieve[p*p::p] = bytes(len(range(p*p, limit + 1, p)))
result = dict(limit=limit, primes=sum(sieve), largest=sieve.rfind(bytes([1])),
              system=platform.system(), machine=platform.machine())
print(json.dumps(result))
Path("prime-count.json").write_text(json.dumps(result, indent=2) + "\n")'
roguescientist compute wait JOB_ID --seconds 120
roguescientist compute logs JOB_ID
roguescientist compute artifacts JOB_ID
roguescientist compute release LEASE_ID
```

### Kaggle Titanic and a private CPU notebook

On December 6, 2026, Rogue Scientist downloaded the official Titanic files and verified
the cached snapshot on reuse. Two local jobs used the same seed-42 split of
713 training passengers and 178 held-out passengers.

| Local run | Rogue Scientist job | Correct predictions on the holdout |
|---|---|---|
| Majority baseline | `job-e03facb675754001` | 108/178 (60.67%) |
| Sex-based rule | `job-90d54edf56524120` | 139/178 (78.09%) |

An earlier majority run (`job-521d830010194653`) failed on Python 3.9. The
example used the unsupported `strict` argument to `zip`. After the fix, a
separate checker (`job-91635299589f4207`) reconstructed the holdout and
rescored the saved predictions. It also checked all 418 test passenger IDs,
their order and their binary predictions. The resulting `submission.csv`
matched Kaggle's supplied `gender_submission.csv` byte for byte. The valid
file stayed local and has no leaderboard score.

For the hosted compute check, Rogue Scientist ran a separate private Kaggle CPU
notebook (`job-414b847805e84d14`) with internet access disabled. Rogue Scientist
retrieved `sum.txt` containing `5050`, the sum of 1 through 100.
[Titanic walkthrough and checker](research.md#from-a-competition-to-a-verified-submission-file)

**Submission incident.** During an earlier regression test, Rogue Scientist sent an
11-byte dummy CSV to the live competition without approval. Kaggle recorded
submission `59427073` as `ERROR` for missing columns and awarded no score.
The submission history does not show whether it consumed daily quota.
The corrected test injects an in-memory transport. The production submission
path requires an interactive terminal and rejects test mode. Preparation now
checks the CSV against the sample and rejects the same malformed file locally.
The live review dialog was also opened and canceled.

### Hugging Face language identification and a hosted CPU job

On December 6, 2026, Rogue Scientist fetched the public fastText `lid.176.ftz` weights
and the `papluca/language-identification` test split at pinned revisions.
Local job `job-63ff7664613341e1` correctly identified the language of
**9,763 of 10,000 texts (97.63%)**. A second job, `job-a2711f33bc404397`,
matched every saved prediction to its source row and reproduced the score.
[Pinned revisions and reproduction commands](research.md#from-a-hub-revision-to-a-local-experiment)

For the hosted check, Rogue Scientist submitted `print(sum(range(101)))` from
**Laboratory → Compute** using `cpu-basic`, the `python:3.12-slim` image
and a two-minute limit. Job `job-7222062c812a45ea` completed with exit code
0. Rogue Scientist retrieved `hf-output.txt` containing **5050** and recorded 14.641
seconds elapsed. The quote was $0.000167 per minute, or $0.000334 for the
full limit. The actual charge was not verified. Live coverage here is CPU
execution and console output retrieval. GPU execution and Hub publication
remain unverified. [Hosted job walkthrough](research.md#run-on-hugging-face-compute)

## Benchmarks

`bench/README.md` describes running Terminal-Bench 2.0 tasks through Rogue Scientist
with Harbor, and records what has been run. The full set of 89 tasks was run
once with Codex as the agent: 59 passed, 28 failed and 2 never started (their
container could not install packages), which is 66.3% of 89. That file says
what the number covers and what it does not. The two that never started
were run the next day as a job of their own, after the adapter learned to set
up their container, and both passed: 61 of 89 (68.5%) with one real attempt
for every task.

## Memory

Measured in the real interface at 120x36 with the scripted agent: 179 MB when
it has started, 272 MB after 100 turns in one conversation and 314 MB after
1000 turns. After the first hundred turns that is about 4.7 MB for every
further 100. The JavaScript heap itself stayed between 20 and 63 MB with no
trend, so no leak was found in Rogue Scientist's own objects; the rest is memory the
runtime holds on to between collections.

That reading was wrong, and a real run showed it. On December 8, 2026 a
Squares in Squares run with four agents at work was ended by macOS after 2
hours 15 minutes: the system log says Rogue Scientist held 127,691 MiB of compressed
memory and was killed for lack of swap. The cause was found with the scripted
agent streaming one long reply at 200x57:

| What was measured | Before the fix | With the fix |
|---|---|---|
| Memory (`footprint`) while the reply streamed, 24 s to 124 s | 150 MB rising to 372 MB, faster as the reply grew | 160 to 172 MB, no trend |
| Memory five minutes after the stream ended | 363 MB | 116 MB |
| `performance.getEntriesByType("measure").length` after 60 s | 8,855 | 0 |
| The JavaScript heap after a forced collection | 15 MB, no trend | the same |

React's development build, which Bun loads unless `NODE_ENV` is
`production`, records every render of every component with
`performance.measure`, with the properties that changed attached. It never
removes them and Bun keeps each one, also after `performance.clearMeasures`.
While a reply streams, the text so far is attached again at every token, so
the cost of a token grows with the length of the reply. The heap of
JavaScript objects stays small throughout, which is why the earlier
measurement found no leak. `src/ui/no-render-log.ts`, loaded first by
`src/main.tsx`, keeps React from recording them.

How it was measured, for the next time: the capture tool with a long wait
(`SHOT_WATCHDOG_MS` raised above its two minutes), the prompt `slow ...` to
the scripted agent, and `footprint -p PID` every 20 seconds. Resident memory
(`ps -o rss`) misleads here: the runtime gives pages back late. Starting Bun
with `Malloc=1 MallocStackLogging=lite` moves the runtime's memory into the
system allocator, where `heap PID -s` lists what is live by size.

Seen in a real run: on the night of December 8 to 9 a Squares in Squares
run with seven paths at work stood between 450 and 690 MB for 3 hours 45
minutes (`footprint` every five minutes), past the 2 hours 15 minutes at
which the run before it was ended. On the Laboratory
screen of the copied run (573 jobs, 1,141 rows in the score file, 4,056
events) Rogue Scientist holds about 1 GB of resident memory and 1.1 million objects
with nothing running. It does not grow, but it is a lot.
