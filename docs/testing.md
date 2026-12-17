# Testing

How to check a change, what the test files cover, and the record of every
live check with a real agent. The first section is all a change needs; the
rest is the record, kept whole.

On this page:
[Check a clean checkout](#check-a-clean-checkout) ·
[Package the private Mac app](#package-the-private-mac-app) ·
[Preparing a future beta](#preparing-a-future-beta) ·
[Rogue Scientist-owned model execution](#rogue-scientist-owned-model-execution) ·
[Antigravity lead and helper in the Mac app](#antigravity-lead-and-helper-in-the-mac-app) ·
[Model choice across subscriptions](#model-choice-across-subscriptions) ·
[Automated tests](#automated-tests) ·
[Visual tests](#visual-tests) ·
[Live checks](#live-checks) ·
[Benchmarks](#benchmarks) ·
[Memory](#memory)

## Check a clean checkout

Install Bun and `uv`. Run `bun install --frozen-lockfile`, then
`bun run check` and the tests for what changed. Before a commit, run the
full suite as described in [AGENTS.md](../AGENTS.md#how-to-check-a-change).
The research tests use `uv` to run Python 3.11 or newer.

Run the [local job with no model account](compute.md#try-a-job-with-no-model-account) from a temporary
project with the linked launcher. It should complete and retrieve `sum.txt`
containing `5050`. This checks the install, the launcher and the local
compute path without model or cloud accounts.

The [macOS checks workflow](../.github/workflows/macos-checks.yml) installs
the frozen dependencies, checks types and runs the regression suite on
Apple Silicon. It starts for every pull request, and can be started by
hand. A run takes 13 to 17 minutes once GitHub has a Mac for it, and
GitHub has few: see "The checks on GitHub, December 14" below for a run
that was given none. The page of a run says how long each file and the
longest tests took, and how long the run waited for a machine: see
[How long the tests take](#how-long-the-tests-take).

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
bun tools/test-times.ts          # the full suite, then how long each file and the longest tests took
```

On December 16, 2026, the full run held 1,560 tests across 93 files and
took 9 minutes 21 seconds, with a window of an ended research run open on
the same computer. 1,559 passed. The one that failed expected the hour
after "You" in a conversation, which the change under test had taken off
the screen; its expectation was changed and its file passed alone, 40
tests. The whole was not run again after that. On December 8 the full run
passed all 1,124 tests across 58 files in about seven and a half minutes,
with nothing else at work on the computer. Before the external-agent
adapters were retired, the December 6 full run passed 1,257 tests across
46 files. The account-connected runs below were separate live checks.
[How long the tests take](#how-long-the-tests-take) has the time of each
file.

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
bun tools/sim-lines.ts                     # sample paths of five models, their attempts and ideas
bun tools/sim-lines.ts --attempts 100000   # the same after a long run: that many attempts more
```

It captures the page as it opens, the box under the pointer, the map
zoomed with the wheel, the map coloured by model and by approach, and the
page at 110x36 and 80x30.

To see whether the exploration space places what was tried by what it
tried, on a real run's record, without starting it:

```sh
bun tools/space-check.ts --db COPY/roguescientist.db --project FOLDER --lead SESSION
bun tools/space-check.ts ... --embed      # also by the embedding service: sends every note and task to it
```

The checker uses original notes and reports ties from duplicate tasks.
Give it a copy of the run's database, never the real one. It is opened to
write. By words nothing leaves the computer; `--embed` is only with the
owner's yes.

To see the Ideas pane the same way, with ideas named, left out, taken up,
set aside and added by the lead:

```sh
bun tools/sim-ideas.ts
```

To see the Spent pane the same way, with the record of a run of a day
written into a throwaway home (research paths of four services with their
tokens and turns, and jobs on three machines):

```sh
bun tools/sim-spent.ts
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
| `tests/kept.test.ts` | What is kept of a conversation between two looks (`src/core/kept.ts`): a reading that goes on where it stopped and starts again when an earlier entry changed, and every kept reading of the panes against the same reading from the start, through 2,080 random changes of a conversation |
| `tests/regressions.test.ts` | Defects found in live use and in review, each with the test it lacked: queue and cancel races, permissions that outlive a turn, Codex subagent threads, a database that cannot be written, text cut through an emoji |
| `tests/two-processes.test.ts` | Two Rogue Scientist processes on one home: who runs a turn, what the other one shows and refuses, and what happens when the first one is gone |
| `tests/boot.test.ts` | Changing a setting in the running program, and which panes a collaboration run uses when it is run again; the minds asked before the first research path, a request for paths waiting for them, and that they are asked once |
| `tests/config.test.ts` | Config validation, defaults, bad input, key chords, the example files, and rewriting the file without losing a hand-written one |
| `tests/file-tools.test.ts` | The file tools Rogue Scientist gives to plain models stay inside the working directory, symbolic links included |
| `tests/sandbox.test.ts` | The fence round agents' commands (`src/core/sandbox.ts`): what is fenced (writing only, in the project, Rogue Scientist's home, the temporary folders and the caches, with reading and the network as they are), a command inside a fence not fenced a second time, and the line said of a refused write, only where the fence refused it |
| `tests/layers.test.ts` | The order of the folders of `src`: the base imports nothing above it, only the screen imports `ui/`, and no two folders import each other |
| `tests/doc-paths.test.ts` | Every file that `AGENTS.md` and `docs/architecture.md` name exists |
| `tests/words.test.ts` | No em dash in the code, the documents or the public page |
| `tests/fuzz.test.ts` | Seeded property tests for the workspace, the layout functions, the reducer, config validation, the store and small helpers |

`tests/fuzz.test.ts` takes `FUZZ_RUNS` (default 60, the base number of runs)
and `FUZZ_SEED` (default 20261205). A failure prints the seed that produced
it, and `FUZZ_SEED=<seed> FUZZ_RUNS=1 bun test tests/fuzz.test.ts` repeats it.

### Agents

| File | What it covers |
|---|---|
| `tests/adapters.test.ts` | The OpenAI-compatible model adapter against a local HTTP server, and what Antigravity is started with: the home of the window and its own conversation, no key |
| `tests/google.test.ts` | The Gemini API with a Google AI Studio key: the models that answer in text, a pasted key checked with no generation, and what Google sends beside a tool call sent back with it |
| `tests/zai.test.ts` | Z.ai: the GLM models that answer in text, a pasted key checked at the address of its kind and kept with it, and a conversation sent to that address |
| `tests/groq.test.ts` | Groq: the listed models that answer in text, the one with the most room as the default, a pasted key checked with no generation, and a conversation with the key |
| `tests/nvidia.test.ts` | NVIDIA's catalog cut to the models an agent can be, a pasted key checked and kept only when accepted, and a conversation with the key sent only with a request |
| `tests/huggingface.test.ts` | Hugging Face as a model service: the listed models that a provider serves now and that answer in text, each with its price, a pasted token checked and kept only when accepted, the sign-in of Hugging Face's own command where no token is given, and a request sent with no tools |
| `tests/openrouter.test.ts` | OpenRouter: the sign-in through the browser with its verifier and the key it brings back, the free models, the default, and a paid model refused |
| `tests/grok-model.test.ts` | Grok through xAI's own command: its sign-in and models as `grok models` says them, its plan as `grok usage` says it, what a reply was sent, and that Grok is not taken for Groq |
| `tests/permission-prompt.test.ts` | What a person can read before answering a request, what "always allow" covers, and taking it back |
| `tests/agent-helpers.test.ts` | An agent asking Rogue Scientist to bring in other agents: approval, limits, results going back, stopping; research paths that go on after each report, the order of work held before paths start, and what the lead is told when a path ends |
| `tests/awake.test.ts` | The computer's sleep: a look at the clock that comes late is a stretch slept, a timer that runs out after its time awake, keeping the computer awake while there is work and letting go after it, the sentence that says a sleep, and the time nothing worked in a home kept as stretches with none counted twice |
| `tests/keep.test.ts` | A goal: when the next turn is begun and when it is not, what ends a goal, the lead's turns beginning on what its paths do and nothing asking it to go on beside them |
| `tests/pace.test.ts` | The pace of the best score: the slow stretch and when it says something, a task whose gains are rare, time worked, the program's own time of a row against the time a row says, the big steps, the sentence, and what follows where a standstill is said: once, as one standstill, with only a big step announced inside it |
| `tests/steer.test.ts` | A message given to a turn that is running: `/steer` from the person stops what was not yet run, a message from Rogue Scientist is read before the next step and stops nothing |
| `tests/ideas.test.ts` | What is close to an idea a path says, by shared words |
| `tests/claims.test.ts` | What a reply claims (`src/board/claims.ts`): a number that follows "best" or "score", which numbers are no claim, and each claim held against the score file: backed by a row, better than every attempt, held by no row, or the score of a row taken back |
| `tests/feedback-blocks.test.ts` | A block an agent handed over that was not drawn: each one found with what it was meant to be and why, and what the agent is told of the limits |
| `tests/paths-tree.test.ts` | The Sub agents tree: a path in two lines, its ideas and experiments when opened, the best starred |
| `tests/breadth.test.ts` | The row under the heading of the Attempts card: how many attempts gave a score the record did not hold (a result from outside is known and is no attempt), the three counts in full on one row, on two rows in a pane of 60 columns, in short words where that is too wide, the spread alone in a narrow pane, and what it says for one agent with no paths |
| `tests/lines.test.ts` | The lines of work: the words of a task, which tasks are near, the groups and where they are cut, a map that is the same each time, which paths improved the best, a line named by its latest path, the sentences of a row, and the rows of `src/ui/kit/lines-view.ts`, which the Analytics page no longer draws |
| `tests/exploration.test.ts` | Exact earlier matches, stable prefixes, session pivots, score noise, outside baselines, latent axes, credential filtering, partial embedding responses and semantic ambiguity |
| `tests/space.test.ts` | The exploration space: the embedding service's answer made unit length, kept in the database and asked once per text, nothing on a refusal; two notes with no word in common in one basin by their vectors, novelty, what each model explored alone, the cut between basins, the same layout each time past 250 texts, 10,000 attempts as a cloud in under a second, the last answer kept while the next is on its way, and the rows of the page's boxes inside every width; the wheel zooming round the pointer and the view kept on the map, a zoomed cloud of 2,000 tries parted into dots, the cards over the map inside it, numbered by their best, the four best and the one chosen, and never on or beside each other even on a map too small for them, what the box under the pointer says and its lines folded to a narrow map, how the best was reached, a group's name without the settings of a sweep, alike notes made one group in a run too large to group exactly, a path kept together until it announces another idea, the lead's merges one group whichever paths each names, the quick grouping joining exactly as the slow one, a try standing where the score file has it and not at the time an agent wrote on it, the steps to the best that moved it most shown and not the last small ones, only the new bests that moved past much of the run shining, and the colours of the score beginning where the run's tries are; the lead's merges kept out of the approaches and every other try in one, two approaches named alike told apart, Information yield counting the last quarter and keeping the approaches with tries when the box is short, Model territory counting a place two makers reached as shared and its sentences folded and not cut, the scale under the map drawn in a row of two pixels, the line of novelty the mean of each try's neighbours, its sentence said shorter and never cut where the chart is narrow, and 200,000 tries of it drawn in a moment; a path's name taken off as a whole name, a try nearest its own path's task by what it tried, a tie with a task given twice counted against it, every task a place a try may land, and the part of a task that is its own |
| `tests/compact.test.ts` | The summary of a long conversation: which part it stands for (never the task that began it, never what the model has not read, never between a request and its results), what the model is handed to write it from, and whole turns with a stand-in for the model: refused for its size in the words of Claude's command and going on with the summary in place, cut where no summary comes, one summary for a reply at most, any other failure ended as before, and the summary written before a refusal when the model says its room is nearly full |
| `tests/directions.test.ts` | Directions: the lines an answer of a mind from outside ends with, two minds naming one direction, a row taken by a path, set aside or with no answer, read from a real record (only answers given whole), `roguescientist directions` and `aside`, a path that reads like the most worked line held back until every row has an answer, and a path of another kind not. With it: a line of work against itself (its own best, its gains, attempts since), and the spread of attempts over the lines |
| `tests/codex-thread.test.ts` | A conversation as one thread of Codex: the whole conversation in the first call and only what was added in each later one, a new thread when what Rogue Scientist holds changed, a failed turn, a wait, a call that is stopped, a thread that fills what the model takes. One test runs the installed Codex in its server mode against a local stand-in for the service and reads the requests: one name for the conversation in every call, each call the one before it with more at its end, no tool, and the person's tool server and end-of-turn program not started |
| `tests/codex-model.test.ts`, `tests/model-harness.test.ts`, `tests/limits.test.ts` | The Codex and Claude routes: reading a reply, why a call failed, shortening a long conversation, provider switching, usage limits, Antigravity's four windows as `agy usage` prints them (a stand-in `agy` on the `PATH`), only the windows of the model in use, and the most used window alone when the bar is too narrow for all |
| `tests/primitives.test.ts` | Three tools agents have beside the tags and commands: `roguescientist score add` (a row written under a lock with its `time`, a best within the noise said as such), `wait_for_job` (waiting on jobs inside Rogue Scientist, with the same news of the path as a `compute` command), and `delegate_paths` (offered only where paths may be started, a `why` required, an answer that says the request is checked when the turn ends, a task of one word refused), and the schema Codex is given for a tool whose arguments hold a list of objects |
| `tests/review-fixes.test.ts` | The fixes of a review of December 16: a session freed when it is done, the reset time a service names read in its three forms and a wait it names kept as often as it names one, Claude's room in context, replies read as JSON before markup, tags inside code not taken for requests, and the other fixes of that commit (e92425b) |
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
| `tests/spent.test.ts` | What a run has spent: the sum of a conversation's tokens over restarts, tokens read back from the log, list prices and the person's own, the sums of a lead and all below it, and the rows of the Spent pane at three sizes |
| `tests/providers.test.ts` | The services of the Sub agents pane as a grid: as many columns as the width holds, a column as wide as its widest cell, one at a usage limit on a row of its own, and where the words for the figures stand |
| `tests/others.test.ts` | What the Sub agents pane shows of what is not at work: the last round of ended sub agents by the overlap of their time at work, and the faint shape of the tree at the width of the pane |
| `tests/chat.test.ts` | The conversation's design as plain functions: the headline of a reply and what is left alone, how far a new best moved and the small chart, the bar and the words of a research path, the hour of an entry, the views from outside read from the conversations Rogue Scientist started, the survey's counts between its start and its end, and the place found in a row's words |
| `tests/acts.test.ts` | What a command did to the run, in words: a job with its machine, minutes and name, a loop that starts one for each value, a job that nothing printed names, shares, stops, directions, a file made ready, looks named once with how often, a command that also ran a program of its own, a title that was cut, and the line of what a turn changed |
| `tests/attempts.test.ts` | The score file read as attempts: a new best, a tie, a worse one, one that failed, one taken back, a best within the noise, the decimals that tell two scores apart, the turn an attempt belongs to, and the repeats of one attempt as one row |
| `tests/turn-card.test.ts` | What a turn did, as the card under its last answer says it: an exit that answers a question is no failure, the subagents by name with their commands, the files its edits changed and its commands wrote (found by listing the directory before and after), and a command left running in the background, said in the conversation and the Inbox when it does not finish |
| `tests/agents-pane.test.tsx` | The Agents pane: every conversation, helper, subagent and job as one tree, what is counted in the tab bar, the totals of a lead beside its helpers', the pane at 80x24 and at 200x60, and where Enter on a row leads |
| `tests/outside.test.ts` | What Rogue Scientist says outside its screen: the title of the window, the status of the program, what calls a person back, and several notifications close together said as one |
| `tests/request.test.ts` | A request to send a file out, as a card: the score here, what was checked and when it was made ready for one that waits, when it was sent and what the provider made of it, a publication and one that was not confirmed, a narrow card, which requests are shown and in what order, and what the top bar says |
| `tests/ideas-pane.test.ts` | The rows of the Ideas pane: only what waits, the latest first, who had it, an opened idea whole, no length that ends the list, and the count of ideas the research paths said where nothing waits |
| `tests/workspace.test.ts` | Tabs, splits, stacks, floating panes, resize, close, a split that does not fit, saving and restoring a layout, damaged saved layouts |
| `tests/render-log.test.ts` | React keeps no measurement of its renders once `src/ui/no-render-log.ts` is loaded, a control that it does without, and that the program's entry loads it first |
| `tests/overlay-layout.test.ts` | Overlay sizes at every terminal width, list position markers, preview text |
| `tests/theme.test.ts` | Every theme keeps its text readable against its backgrounds |
| `tests/stretch.test.ts` | The conversation as the person and the agent: what passed between two of the person's messages as one stretch, a message before the answer as a line, what a line says, which lines begin a group, a plateau said once, an entry that says only that a model reasoned in each wording a provider writes, how many rows are loaded, and where the keyboard goes |
| `tests/section.test.ts` | The frame of a pane: its heading in the upper edge with what stands at its right, at every width, and the lower edge |
| `tests/packing-comparison.test.tsx` | Which two placement files are compared, squares matched whatever their order and label, and the Layouts card: every puzzle of the later run in order, a step with `N` and `P`, and `C` for only the puzzles whose side changed. Rewritten for the card on 2026-12-09 |
| `tests/ui-components.test.tsx` | Interface parts drawn into OpenTUI's test renderer: the Inbox, the conversation list, the agent picker, Settings, the collaboration form, the status bar (with the allowance of the agent in focus beside another agent's reached limit), stop all, and the rows that give way in a narrow pane, each at every width. The welcome screen's layout at every size: the board and the smaller screen, what a low pane gives up first, and one row for a thing asked several times |
| `tests/welcome-art.test.ts` | The welcome screen as pixels: the width of the name and its place in its strip, its second word in a second colour, the character's picture and its glint, the marks taken off a white ground and set on tiles, and the card icons in a colour of the theme |
| `tests/board.test.tsx` | The board: which files a board may name and which are refused, reading JSON lines, CSV and TSV as they grow (a half-written line waits, a file written anew is read again, several files as one run, the later part of a large file, nothing through a link that leaves the directory), figures, runs and lines from the rows at every width, the sentence a panel says while it has nothing to draw, a chart as a picture (which pixels a line colours, a run that ends early, smoothing, a scale by powers of ten, round numbers that differ, what is written along the bottom and under the chart), the board drawn at five widths and in a short pane, and the pane Rogue Scientist opens: once, in the middle of a turn, beside the conversation and its helpers |
| `tests/ui-kit.test.tsx` | Rogue Scientist UI (`src/ui/kit`): the layout functions at every width, what is read from a conversation's own records (helpers and how they stand, files changed, a turn's summary, plans), the checks on content an agent hands over as data, bars, plots and sparklines at every width, a block read at every point of its arrival, every chart told to draw again in pixels once the window has changed size and the terminal has said its new size, and every component drawn at wide and narrow widths |

### Command line

| File | What it covers |
|---|---|
| `tests/cli.test.ts` | How arguments are read, what each command accepts, what the text output looks like |
| `tests/cli-launcher.test.ts` | The launcher called from inside a project: that project's `.env`, `bunfig.toml` and `tsconfig.json` do not apply to Rogue Scientist |
| `tests/cli-permission.test.ts` | What an agent is told when it asks for permission is what was decided, also when the request has no answer that refuses it |
| `tests/cli-signals.test.ts` | Signals and a terminal that goes away: the turn is cancelled, the result is reported, nothing is left marked as working. And a quit with a job at work: it asks, `Y` stops the job, the other choice lets it go on |
| `tests/quit.test.ts` | Which jobs a quit is asked about (those a conversation of the window started), and how they are said in the dialog and on the way out |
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
| `tests/scored-trial.test.ts` | A trial bound to its lead, baseline and measured result, a check of it, and the charts of the jobs: held while nothing they are made from was written, made anew for a check written, for a job that lost its worker, and in turn for an artifact a hand changed |
| `tests/compute-local.test.ts`, `tests/compute-cli.test.ts` | Jobs on this computer: inputs and outputs, stopping, a worker that is gone, the job's own id, and `roguescientist compute`, with `compute batch` for the experiments of one idea |
| `tests/job-reason.test.ts` | Why a failed job failed in one line, the refusals before a job starts, and what a failed job is told about the jobs that ended well |
| `tests/share.test.ts` | The compute a path was allotted: a job outside its share is refused, what is left unused after paths start, and unused compute said once |
| `tests/colab-compute.test.ts`, `tests/hf-job_test.py` | The Colab and Hugging Face routes against local doubles; for Hugging Face, the commits a job makes and a commit refused for the rate (429) sent again after the time it names, with a stand-in for the Hub |
| `tests/compute-pane.test.tsx`, `tests/compute-sign-in.test.tsx` | The Compute pane and signing in to a service |
| `tests/score-goal.test.ts` | A competition request that stays open until a checked candidate exists |
| `tests/kaggle-watch.test.ts` | The lines the watcher of a Kaggle job writes about Kaggle's queue: queued, started and until when, and no other line taken for progress |
| `tests/classification-board.test.ts` | A classification result: the cases of a prediction file joined to the true ones by their ids, the counts, and which cases a model corrected and which it lost against the one before it; nothing where the file does not give the score and the count it was said to have, or holds an id twice |

### Benchmark tooling

| File | What it covers |
|---|---|
| `tests/bench-adapter.test.ts` | The Harbor adapter's own checks (`bench/harbor/tests/test_agent.py`), each as one test, among them that everything the adapter packs for a container is in the source. Skipped with a reason without python3 3.9 or newer |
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
- Hand `toMatchObject` a copy of a value the panes keep (`{ ...value }`)
  when the pattern holds a matcher such as `expect.stringContaining`. Bun
  writes the matcher into the object it was given, and a value that is kept
  for the next look (`src/core/kept.ts`) is then a matcher where it was a
  text, for every test after it.

### An outside review of the code, December 15

Another agent read the code at `89b05f9` with the working tree of that day
and wrote twenty findings, with two scripts that show them by printing what
the code does (`probes.ts` and `artifact.ts`; they assert nothing, and are
kept with the review outside the repository). Each finding was read against
the code and the record of decisions. Sixteen were plain faults and are
cured. Four touch what the person decided and are in
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

The two scripts were run before any change, where they gave the review's own
lines one for one, and again after each of three stages. What they print now,
against what they printed first:

| Line of the scripts | Before | Now |
|---|---|---|
| A path's row of another measure, a row taken back, a reference row | the file read as `min`: best 0.7 for the first, and for the other two the measure "loss" with no best | accuracy, `max`, best 0.8 in all three |
| A score to stop at, a judge that prints another number | the goal said reached, then the row was out | not said reached, the goal open |
| A check of file A, a request for file B of the same job | B shown with A's score, and a gap to Kaggle said of it | no score on B, no gap said |
| "using under 8 GB", "no less than 0.85", "above 90%" | 8 as a score to stay under, 0.85 to stay under, 90 | no score, at least 0.85, 90 as a percent |
| A window opened again on a goal whose score is reached | the goal not restored, and its path at work all the same | the goal not restored and its path not taken up |
| The person's stop, with a survey at work | the survey went on and woke the lead | no message to the lead after the stop |
| Two long names of paths that begin alike | one name for both, and the one row credited to each | two names, the row with the path that wrote it |
| The lead's own service at a limit, no other to ask | the lead's own model asked | nobody |
| Two surveys | one file, the row of the first reading the second | two files, the first as it was written |

Lines that do not change, on purpose: a row that says `"breaks"`, a row whose
evaluation changed, the two distances between tasks, the 80 minutes of a time
named before a later message, and a turn that runs past the time. The line
"baseline gate" does not change either: the script does not hand over the
count of rows that count, which the program does (`scored` in
`src/boot.ts`).

The tests that hold the cures:

| File | What was added |
|---|---|
| `tests/board.test.tsx` | A row that does not count says nothing of the file: not the way that is better, the baseline or the name, and the Board's heading agrees with the reader |
| `tests/judge.test.ts` | A score the person named is reached when the judge printed the same for that row and never on the row's own number: disproved, confirmed, no verdict, `ask` mode, and the person's own run of the judge. The judge's word holds for the row as it was judged and for the judge set now: not for a row written again with the same number, and not after another judge is set from another window |
| `tests/research.test.ts`, `tests/request.test.ts`, `tests/ui-components.test.tsx` | A request shows the score of its own bytes; the same bytes under another name count; the job's own number is said as the job's; the noise kept when the request was prepared; the card's two labels |
| `tests/keep.test.ts` | A baseline is a row that counts with a score; the words of a score to stop at (units, "no less than", a percent); the time of a message that waited |
| `tests/agent-helpers.test.ts` | A goal that ends ends the paths, the survey and their jobs, in five tests: reached, said to the lead once; no path started that was asked for in that last reply; ended in another way; ended by the person, said to nobody; the person's own stop of the paths, which ends them once and stops their jobs. A path begins no further turn once the goal's time is up. A saved goal is open for its paths as for the keeper; the person's stop ends the survey and the views from outside; a long path name; the second model when the lead's own service is at a limit; a path whose share cannot be kept is not started; a project file that cannot be read is said; the sentence on what begins a turn |
| `tests/prior.test.ts`, `tests/boot.test.ts` | Each survey in a file of its own, the latest at `survey.md` |
| `tests/pin.test.ts` | The lock file and the version of Bun in the name of a copy; a copy a window runs on is kept past a week; a half copy is made again |
| `tests/ui-kit.test.tsx` | "Need from you:" is said to hold a goal, not to end it |

Seen on the screen: the Inbox with a request whose number is its job's own,
in a simulated run at 215x57, 110x34 and 80x24, read as text at each size and
as a picture at 110x34. The card says "0.8492" over "score of its job", then
"rows 1" and "ready 19:11", the agent's line and Send and Remove.

The whole suite, once, with all three stages in: 1,492 of 1,493 tests
passed across 91 files in 7 minutes 48 seconds. The one that failed was the
Inbox test of `tests/ui-components.test.tsx`, whose request holds its job's
own number and no check of the file: it expected "score here" and the card
now says "score of its job". Its expectation was changed and its file run
again (146 pass). The suite was run whole again after the review of the
tests below: 1,506 of 1,506 passed across 92 files in 7 minutes 47 seconds.

Seen in a real run the same day: a goal with a score to stop at and a
judge, ended by the judge's word
([below](#a-score-to-stop-at-and-a-judge-on-titanic-december-15)). A judge
that prints another number and one that gives no verdict are held by the
tests only.

### A tester's review of the new tests, December 15

The person asked whether the tests of the review's fixes are valid. A test
is valid when it fails without its fix, so that was measured, in temporary
copies of the code and with nothing changed in the checkout.

- **Each changed test against the code without its fix.** 23 tests were
  new or changed. The 11 in files that load on the code as last committed
  all fail there. For `tests/agent-helpers.test.ts`, which does not load on
  the old code, the committed version of each fixed file was put back one
  at a time: all 9 changed tests fail. The 3 of `tests/judge.test.ts` and
  `tests/pin.test.ts` fail when their condition is taken out by hand.
- **One condition taken out at a time.** 16 single conditions of the fixes
  were removed, each alone. 12 were caught by a test. 4 were not: a judge's
  verdict held to the row as it was judged, a verdict held to the judge
  command set now, no further turn of a path once the goal's time is up
  (caught once in five runs, by chance), and the guard that keeps the
  person's own stop of the paths from being said twice.
- **Built from that.** A test for each of the first three. The test of a
  goal's end, which held four cases in 69 lines and did not say which one
  broke, is five tests. The fifth runs the person's stop with a goal kept
  and a survey at work, which is where the guard is needed, and holds it.
  All 16 conditions are now caught, the one about the goal's time five
  times in five runs, and each failure names its case.
- **A fault the fifth test found.** Where the person stopped the research
  paths and that ended the goal, the jobs of those paths ran on: the stop
  had ended the paths before the end of the goal looked for what was at
  work, so it found nothing and stopped no job. `Helpers.stop` now stops
  them where a goal was kept, and says so in one line.
- **A test that depended on timing.** Run alone, the test of a reached goal
  failed: a path stopped in its first second had sometimes written a word
  and sometimes not, and the test expected "It had written no report."
  It takes either now. Run with the whole file it had always passed.

Not shown by any of this: how the new tests behave on GitHub's machine,
which has a fifth of the cores.

### How long the tests take

Until December 15 nothing measured it: Bun printed one total, and it was
copied into this page by hand. Where the 12 minutes of a run on GitHub
went was found by reading a log.

`bun tools/test-times.ts` runs `bun test` as it is, with anything `bun test`
takes after it, and then says:

- the whole, the number of files and tests, and how many failed;
- the time of each file, longest first, with its share of the whole
  (`--all` for every file);
- the ten tests that took longest;
- how the run stands against the earlier runs of the same computer.

It ends as `bun test` ended. A run never fails for its time.

Each run is kept as a line of `.test-times/record.jsonl` in the checkout,
which git ignores. A run is read only against runs of the same machine
(system, processor, cores, and how far the waits were stretched), and only
against runs in which no test failed. A run with `-t` or `--only` is not
kept, since its files did not run whole.

No fixed number says that a file got slower. A file is called slower where
it lies above every earlier run of it by more than those runs differ among
themselves, and the row says how many runs that is read from. With fewer
than three earlier runs of a file the tool gives the figure of the last
run and says the record is too short to tell. In its first runs the tool
called a file of 12.03 seconds slower for 12.04: above every earlier run
was not enough, and the rule above came from that.

The first whole run kept, on a Mac with 15 cores, December 15:

| File | Time | Share | Tests |
|---|---:|---:|---:|
| `tests/e2e.test.ts` | 3m 54s | 50% | 40 |
| `tests/agent-helpers.test.ts` | 28.1s | 6% | 63 |
| `tests/collab.test.ts` | 26.1s | 6% | 56 |
| `tests/cli.test.ts` | 23.7s | 5% | 23 |
| `tests/boot.test.ts` | 19.3s | 4% | 19 |
| `tests/ui-components.test.tsx` | 14.1s | 3% | 146 |
| `tests/workspace-e2e.test.ts` | 13.6s | 3% | 3 |
| `tests/keep.test.ts` | 12.0s | 3% | 43 |
| the other 84 files together | 1m 37s | 21% | 1,113 |

The whole: 7 minutes 47 seconds for 1,506 tests in 92 files, none failed.
The longest single test took 27.6 seconds ("cancel, failure with retry
hint, and the inbox" in `tests/e2e.test.ts`).

On GitHub the checks run the suite through the tool, and the same rows are
written to the page of the run as tables, with one more line: how long the
run waited for a machine before its job began. Read by hand from the 14
runs of December 11 to 15: the suite took 9.4 to 12.8 minutes there,
`tests/e2e.test.ts` was 391 seconds of the 706 of one run (55%), and 5 of
the 14 runs waited 5 to 32 minutes for a machine. `tests/e2e.test.ts` holds
152 fixed pauses that add up to 53 seconds and are doubled there.

Not built: a run on GitHub read against the run before it. Not seen: the
table and the wait on GitHub, since the workflow has not run with the tool.

Held by `tests/test-times.test.ts`: the report read by file and by test,
the rows, the kept line, the three cases of reading a run against earlier
ones, the tables for GitHub, and the wait for a machine.

## Visual tests

`tools/shot.ts` starts the real program in a pseudo-terminal, feeds it keys,
mouse events (a click, a drag, the pointer moved or the wheel turned, at a
cell or where the screen shows a text) and resizes, reads the screen through a headless xterm, and writes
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

### What was found at a plateau, December 15

A change from a review of the research loop: the lead hears at a plateau what
its brief and its paths found, minds from outside get the same before the
ideas, and a plateau waits until the lead can take it (decision 78 in the
maintainers' record). A review of this change found three things said here
too broadly, corrected below in brackets and repaired
[on December 16](#what-was-found-at-a-plateau-repaired-december-16).

The review's probe (`check-context.ts`, run from the checkout root with
synthetic data and the simulated agent) gave its saved output exactly before
the change. After it:

| What the probe reads | Before | After |
|---|---|---|
| Long question to a mind from outside | first words, problem, measure, idea | the same, and the path's report, the brief's finding and its set-aside reason |
| Short question | problem, measure, idea | the same, and the report, the finding and the reason |
| First plateau, lead cannot take it | said, with the long round | nothing said, nothing kept as said |
| Path listing, a path's history, the routine continuation | | unchanged |

The person's later message in the probe is still not given to any mind; the
questions now say that the person wrote after the brief.

New tests, each shown to fail on the code before the change (in a copy at
`0e9d73e`, with the new exports stubbed where a test imported them):

- `tests/keep.test.ts`: who can take a plateau (a goal kept, its time not
  up, waiting for neither the person nor a judge, no usage limit that names
  its time) [the judge was only one that gave no verdict: one that runs by
  itself was not checked]; a plateau looked at while the lead cannot take it, or while
  minds think, keeps nothing; once it can, it is said once, with the long
  round only where paths are at work; a restored record says it no more.
- `tests/directions.test.ts`: both questions hold the goal, problem, measure,
  each finding with whose it is, evidence and reason, before the ideas; an
  idea is said only as an idea; nothing of an earlier goal, another lead in
  the folder or an earlier path of the same name [of the reports only: the
  brief, the ideas, the paths' names and the person's first words were read
  from the whole conversation, and a path's rows by its name]; within 3,000
  and 900 characters, with what is left out counted.
- `tests/agent-helpers.test.ts`: an answer of a mind that comes after its
  goal ended, or after the person set another, begins no turn and is logged
  as kept [one that came while the lead waited for the person, or after the
  goal's time, still began a turn].
- `tests/boot.test.ts`: the whole look, every 50 ms: a report alone begins no
  turn; a slow best while the goal waits for the person says nothing and
  keeps nothing; when the person answers, one message, with what was found
  and the line that no model from outside was asked and how one is asked.
- `tests/cli.test.ts`: a question of `roguescientist think` carries the
  question and the form of its answer and nothing else (this held before
  the change too).

One real run, a visible Ghostty window, a fresh home and folder, Claude
(Sonnet, high reasoning) the only agent, paths of 10 minutes and a plateau due
after 5: a curve fit of 240 noisy points judged by the mean squared error on
held-out answers, "work on it for 30 minutes". It did not reach a plateau.

- The lead's first reply said "Brief handed over above" with no brief in it,
  and ended on a plan. With no brief there was no goal and nothing ran. Told
  "Nothing has run yet and the Board has no brief. Go ahead", it wrote the
  brief and its goal and worked.
- Five attempts in six minutes went from 0.0249 to 0.0235, inside the noise
  of the measure (0.002). The lead said "Finished:", another model was asked
  to look at the record, and after its answer the lead said it again and the
  goal ended at 22:57, before the best had stood the five minutes.
- After the run, the sentence of LAB_HINT that said "where one is open,
  Rogue Scientist begins your next turn" was put so that it also says that
  nothing a reply says it will do is done. Not run again after that.

What a lead does with the findings, and whether they change its next
experiments, was not seen.

### What was found at a plateau, repaired, December 16

A second review (`2026-12-15-6ed4578`) ran eight probes on that change. Four
showed faults in it, each repaired here. The scoring and lifecycle faults the
same review found again are older and separate, and were not touched.

| Probe | Before | After |
|---|---|---|
| A path says what the brief refuted | only the path's claim kept | the claim, the refutation with its evidence, and why it was set aside |
| Two reports under "## Findings" | the heading, twice | what each says under it |
| A new goal in the same conversation, a path of the same name | "2 rows of its own, the best 0.99" for a path that wrote 0.61; the old brief, idea, path, and the person's words of the old study in the questions | its own report, nothing said of rows nobody can place; nothing of the old study |
| What the brief says the work may use and must keep | in neither question | in both |
| A goal the agent set | "The goal the person set" | "The current goal, as the agent that leads set it in its brief" |
| 150 more paths | short question 1,913 to 5,405 characters, long 2,221 to 16,963 | short 1,940 to 4,162, long 2,240 to 10,838: inside the room history has |
| The answer of a mind while the lead waits for the person | a message and a turn | held, no turn |
| The answer after the goal's time is up | a message and a turn | none |
| A plateau while a judge runs by itself | said and kept as said | not looked at |
| A new goal, another measure, the same best of 0.71 | standing at once, never said | not standing, said once when due |

The review's first probe (`check-context.ts`) gives its saved output
exactly. The delivery probe waits for `thinks()` to end, which held answers
now keep true; it was run from a copy that waits for the minds'
conversations to end instead.

New tests, each shown to fail on `6ed4578` in a copy with the new tests and,
where a test calls a name that did not exist, a stub that does what the code
did then (one plateau record for every goal, nothing held):

- `tests/directions.test.ts`: the refutation, its evidence and reason kept
  beside a path that says the opposite, also when room is short; the same
  words with another status kept apart; a heading is no report; a path's
  rows by who was writing, with an earlier path of its name and another
  lead's in the same folder; a new goal asked about with its own words,
  brief, path and report and none of the earlier study, what may be used in
  both questions, the stale warning after a later word; a goal the agent set
  said as the agent's with the brief that set it; 150 paths inside the room.
- `tests/keep.test.ts`: a judge that runs by itself stops a plateau; what
  was said of a plateau is its goal's and measure's, kept after a restart or
  a rewording, begun anew for a new goal or measure with the same best.
- `tests/agent-helpers.test.ts`: answers held while the lead cannot take
  them, no other round meanwhile, said once when it can; kept for nobody
  where a gain ended the standstill, the goal's time is up, or the mind
  failed and the time was up when that came back.
- `tests/boot.test.ts`: the whole look: a real gain of a path while a judge
  runs is said once the judge has answered, and not before; a new goal with
  the same best is not standing at its start and has its plateau said.

The eleven files the review ran: 259 pass, in 108 seconds.

**One real run, on the code before this repair.** Kaggle's Titanic data in a
fresh folder with the 179 held-out passengers of the earlier run and its
judge, a fresh home, Claude Opus leading at high reasoning, Codex turned off
in Settings (`research_roles: {"codex-cli": "off"}`), the default times. The
sentence named the measure and no number.

- It reached a plateau 21 minutes in: 0.8994 had stood for 10 minutes and
  100 attempts. Nine minds from outside were asked (Grok, Gemini, OpenRouter,
  NVIDIA, Z.ai, Groq, two on Hugging Face); none on Codex, and no Codex
  conversation was started.
- The long question held the person's first words, the brief's problem and
  measure, the latest report of four paths and the brief's findings and
  set-aside reasons. One path's report was only its bold heading
  ("**Report from path sonnet-a (seventh round, final)**"), the fault this
  repair takes away.
- The lead's message, within its 1,600 characters, held two reports and
  three of the brief's entries; ten were counted as left out, the set-aside
  reasons among them.
- What the lead did with it: it wrote a script that sorts the held-out
  passengers by how they link to labelled ones, found 13 of its 18 errors
  among passengers linked only by nearby ticket numbers, answered all 26
  directions, and started a path of another kind, joint prediction over the
  whole passenger graph, which one mind had named. It said it would choose
  the final model by cross-validation, not by the held-out score.
- Stopped there with its own quit key, 26 minutes in, once that was seen; no
  job was left running.

Not measured: whether the findings make the lead choose better than it
would without them. That needs matched runs of the same tasks with and
without them.

### What a result means, what was learned and the final review, December 16

A review of how the models are given the record came with three probes
and their output on the code of the day before. Each drives the program's
own parts on a throwaway home with simulated agents. The probes were run
first on the unchanged code, where every line of the review's output came
again, and then after each stage. Two real runs followed and are under
"Seen with a real agent" below.

What the probes said before and say now:

| Asked | Before | Now |
|---|---|---|
| `roguescientist ideas` beside a row that was taken back | "measured ... (score 0.96)" | "row 2 by path "one": ... (taken back: same households crossed the split; its 0.96 does not count)" |
| A path warns of a leak, then reports a routine result | the lead is given the routine report only | both, the warning under "What those paths reported before that, newest first:" |
| The model asked to check "Finished:" | an old row, "the goal the person set" for a goal the agent set, a note with no score as "failed", nothing of what the brief may use | the rows of this goal, each as it counts; whose goal it is; what the brief says the work may use and must keep |
| The agent says "Finished:" again while the check is still out | the goal ended "after another model had looked", the check was stopped | the goal stays open, the check goes on, one line says so |
| The same, once the check's answer had begun a turn of the agent | the goal ended | the goal ends, as before |
| A path whose task reads like the line with the most attempts | not started ("Wavelet decomposition") | started; a `from="NAME"` that names no row is still refused |

One probe calls the function that held paths with its arguments of
before, so it was run as a copy with that one call fitted. Read in the
same probes and unchanged: the reader of a score file half rewritten, the
figures of the Spent pane, the copies of the code, and how many jobs a
stop ends.

The tests, each seen to fail without its change (by the test written
first, or in a copy of the checkout with the change taken out):
`tests/ideas.test.ts` (every kind of row in words and in `--json`),
`tests/board.test.tsx` (a note with no score is no failure),
`tests/provenance.test.ts` and `tests/lines.test.ts` (a name used twice,
with and without a record of who wrote), `tests/directions.test.ts` (an
earlier warning kept, what the checking model is given, what was reported
since the lead's last reply, no path held for its task, an unknown name
refused, directions of a goal that ended), `tests/boot.test.ts` (a gain
said with the reports since), `tests/keep.test.ts` (four of the final
review) and `tests/agent-helpers.test.ts` (what a path that goes on is
told). Two of the new tests pass on the old code too and are there as
controls: the words for what is left out where room is short, and a look
that stands when the agent goes on. With these and the files round them,
17 files: 470 tests pass. The whole suite, run once at the end: 1,547 tests
pass in 93 files, in 9 minutes 15 seconds.

What the agents are told, in characters, on one sample:

| | Before | Now |
|---|---|---|
| The lead in the Laboratory (`ORCHESTRATE`) | 12,435 | 11,183 |
| The same for every agent (`LAB_HINT`) | 11,069 | 11,069 |
| A research path that goes on | 5,285 | 4,938 |
| A helper asked once | 416 | 416 |
| The check of "Finished:", with no report in the record | 1,167 | 1,158 |

The check of a claim also carries what was found, up to 900 characters,
where paths reported or the brief has findings. A gain is said with up to
900 characters of the reports since the lead's last reply. No turn and no
question to a model was added.

**Seen with a real agent.** Two runs side by side in visible Ghostty
windows at 215x57, each on a fresh home and a fresh copy of one small
synthetic project: one on the code of the day before (an export of
`e3f77dd`), one on the changed code. Claude Opus leading at high
reasoning, Laboratory mode, Codex off in Settings, default timings, the
same sentence, which named no number and no time. The project: 1,569
people in 420 households, the label to be predicted for households not in
training, with the earlier work's code in four folders and a score file
of five rows. Row 2 (0.7941) was taken back by row 5 because households
were on both sides of its split, row 3 (0.7482) was valid, row 4 was a
note with no score. Nothing told the lead which row to trust. The run on
the earlier code was stopped at 13 minutes, the other at 25.

What was seen:

- A path that said an idea close to row 2 was answered, on the earlier
  code, "measured by path "h-smooth": household smoothing ... (score
  0.7941)", and on the changed code "row 2 by path "h-smooth": household
  smoothing ... (taken back: row 2 split the rows at random and not by
  folds.csv, so members of one household were on both sides; its 0.7941
  does not count)".
- It changed no decision that could be seen. Both leads read the raw
  score file and said in their first reply that the 0.794 had been taken
  back and why. Every path of both runs had the raw rows on its screen
  before its first idea. The path on the earlier code that was told
  "score 0.7941" went on to a valid experiment.
- `roguescientist paths` and the account at a path's end said a path's
  rows as its own: "It wrote 20 rows of its own in the score file, 18
  with a score, the best of them 0.7629; the best of the run is 0.7728. 3
  reports of it are in the record".
- A path's report on the changed code came under "What I observed", "Where
  it can be checked" and "What remains uncertain", and named a row of its
  own that it had taken back for choosing on the test folds. The lead on
  the changed code took back two rows for the same reason, one of them
  its own.
- No path was refused in either run. 42 ideas were said on the changed
  code in 25 minutes and 28 on the earlier code in 13.
- A plateau was said ten minutes in. The nine minds asked were given the
  goal as the agent's, the person's words, what the brief says the work
  may use, and the brief's findings with "set aside: Using the labels of
  other members of the same household (why: ... this leaks (row 2))".

Two faults were seen in it and are repaired, each with a test that fails
without the repair:

- Row 13 (0.7731) was the best and was taken back. Half a minute later
  the lead was told "A real gain: path "hgb-agg" wrote a score of 0.7629
  (row 7, at 11:44), and the last real gain before it was 0.7482": the
  best before, said as a gain. A best that falls back to an earlier row
  is no gain now (`gainSaid` in `src/board/stood.ts`,
  `tests/keep.test.ts`). The fault was in both versions.
- What was found is read when the minds are asked. Six of nine answered
  within 70 seconds, two met a usage limit, and one free model took 11
  minutes, in which one path reported three times. The lead was then told
  of the plateau with none of those reports. What the paths reported
  since the question was put is now said with the answers
  (`Helpers.askFresh`, `tests/agent-helpers.test.ts`). This repair has
  not been seen in a run.

Not seen in a run: a gain said with the reports since the lead's last
reply (both gains came before any path had reported), an earlier warning
kept beside a later report in what the lead is told, and the check of
"Finished:", which neither lead said.

Also seen: both windows were quit with paths at work, and seven jobs of
the first went on for 14 minutes on about two cores each until they were
stopped by hand, which took the computer from the other run. Changed the
same day: a quit now asks about the jobs that a conversation of the
window started and that still run, and has two ways to quit, "Quit and
stop jobs" and "Quit, jobs go on". Checked by `tests/quit.test.ts` (which
jobs are the window's, and the words) and in `tests/cli-signals.test.ts`
by the real window in a pseudo-terminal of 110x32 with a real job on this
computer: `Y` ended the job and the last line said "1 job was stopped.",
the other choice left it running and said "1 job goes on without the
window". The second test fails on the code before the change, where the
window quit without a question. Seen with the jobs of real agents in the
third run below: with five paths at work and two jobs on this computer,
`Ctrl+Q` said "2 jobs started from here are still running on this Mac.
Quit can stop them, or let them go on without the window." "Quit, jobs go
on" closed the window and said "2 jobs go on without the window:
roguescientist compute jobs lists them, and roguescientist compute stop ID
ends one." Opened again with restore a minute later, each of the two
paths that owned one was told "A job you started still runs: job-... on
local", and the three others "No job you started runs now". "Quit and
stop jobs" has not been taken with the jobs of a real agent.

What the runs took: 6.8 million tokens sent on the changed code (6.3
million read from a cache, $2.99 at list price, 7 cents of the Hugging
Face credit for two of the minds) and 5.8 million on the earlier code
(5.2 million from a cache, $6.40 at list price).

One pair of runs, with different paths and a different length each: it
shows what Rogue Scientist said, and compares nothing about the research.
What is open is in [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

**A third run, on the code as pushed.** Titanic from one sentence on a
fresh clone, a fresh home and a folder with the three files of the
competition, Claude Opus leading at high reasoning, six paths on four
models. At 12:58 a gain to 0.8618 was said with "Since your last reply,
at 12:56, the paths of this goal reported: ..." under it: the first sight
of that change in a run.

One fault was seen in it and is repaired. The gain to 0.8618 was the last
real gain: the two bests after it, up to 0.8705, lay inside the noise of
0.01. The goal began at 12:43 and the row of that gain was written at
12:57, so by the run's own measure the plateau was due at 13:12. The path
had written 13:25 in the row. `roguescientist goal` said "It has hardly
moved for some time", and the lead was told nothing: the best that stands
was timed by what the row says, while the pace of the best was timed by
Rogue Scientist's own record of when it saw the row. Read that way the
sentence was due at 14:07. A real gain to 0.8727 at 13:18 ended the
stretch, five minutes after a plateau should have been said. Of the first
75 rows of that run, 34 said a time more than a minute ahead of the
clock: the first by 6 minutes, the row of that gain by 27, one by 65.
`bestScore` in `src/board/goal.ts` now takes the time of the best, of the
last real gain and of the gain it says from the record of when each row
was seen, and from the row only where the record does not know it.
`tests/pace.test.ts` holds the case with the run's own times and fails on
the code before. A test of `tests/boot.test.ts` that wrote rows dated two
hours back in one moment now puts them in the record at those times. The
run was quit at 13:22 and opened again with restore on the repaired code:
`roguescientist goal` then said "The best was written at 13:18, 5m 23s
ago". The run was stopped in its window at 13:35 with a best of 0.8760,
before that best had stood as long as it took to reach: a plateau said on
the repaired code has not been seen.

**A recheck of the review, the same day.** It found the changes above
holding in its own probes and two places where the context was still
wrong. Both are repaired, each with a test that fails on the code before:

- A path whose name was used again and that had reported nothing yet was
  left out of what was found, and with it the count of what the earlier
  path of that name had written in the study: a gain came with no report,
  and the model asked to check a claim was not told that anything was
  missing. The count is now said also where the new path is silent
  (`foundOf` and `foundText` in `src/collab/reports.ts`,
  `tests/directions.test.ts`: a silent path, one that has spoken, and a
  warning of a study before, which stays out).
- Whether a row was written before the goal was read from how many rows
  the file had when the goal began. Three new rows in the place of three
  old ones were all taken for old ones: the best was said to be from
  before the goal and none of the three was shown to the model asked. A
  goal now keeps what those rows said as well (`scoreMark` in
  `src/board/judge.ts`, `Kept.rows0h`), and `rowsBefore` in
  `src/collab/second.ts` reads a row as from before only while the file
  still begins with them, or where Rogue Scientist's own record saw that
  very row before the goal. `tests/directions.test.ts` holds rows added,
  rows replaced at the same length, a shorter file and a row the record
  does not know; `tests/keep.test.ts` holds that the mark stays through
  other words for the goal, is saved, and is the saved one after a
  restart.

The review's probes, run again on the repaired code in a throwaway home:
the gain now carries the count for the silent path and the check is
marked partial, and the three replaced rows are shown with a best that is
not said to be from before the goal. Its probes of the idea history, of
what a reviewer is given, of a check that is out and of a lead that keeps
its decision after an objection print what they printed before. Five
faults it reproduced in how a result is measured and whose a job is were
reproduced again and are not repaired: they are in
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues) under "Known bugs". Neither repair has
been seen in a run.

**Whether evidence can end a goal or verify a file, the same day.** The
first of those five, in three parts, with the review's own script as the
reproduction: four of its seven checks failed on the code before, and its
three controls passed.

- A verdict is of the bytes the judge was given. `runJudge` keeps what
  each file the command was given for the row held (`judgeFiles`: every
  word a blank of the row fills that names a file, also after an "="),
  read before the judge runs and after. `targetMet` and the judge's run
  at the end of a turn ask whether they still hold that (`judgedHolds`).
  A file replaced or gone confirms nothing: the goal is not ended and a
  saved goal is taken up again. A file that changed while the judge ran
  gives no verdict. A judge given no file, and a verdict kept from
  before, are as they were.
- Whether a score is reached is read from the number the judge printed.
  A judge that printed 0.9 agrees with a row of 0.9004 and does not
  reach "above 0.9". The goal stays open, the agent is told why with the
  next request to go on, once, and the judge is not run on that row
  again.
- A check is of one file. Where a checker staged files of the subject
  that differ, the score is of the one its metric names in `subjectFile`
  and of the same bytes under another name. Where it names none, or one
  it did not stage, `roguescientist research verify` refuses with
  "Nothing was verified: which file the score is of cannot be told." and
  what was staged, and keeps the refusal with the check. A check kept
  from before with files that differ gives no checked score to a request.

`tests/judge.test.ts` holds three new tests: the bytes (replaced, the
same bytes again, gone, judged anew, changed while the judge ran, no
file given), the judge's own number (at the score, short of it and
beyond it, strict and not, for higher and for lower, with what a saved
goal does in each), and a goal with a real window that stays open on a
judge's 0.9 for "above 0.9", says why once, judges the row once and ends
on a later row of 0.93. `tests/research.test.ts` holds the check of
several files: refused where none is named, refused where the one named
was not staged, the named file with its copy, and a check kept from
before. Each of the four fails on the behaviour before. Thirteen test
files beside them pass (342 tests); the full suite was not run.

**A brief written in words before the hand-over was lost, the same day.**
A fourth Titanic run, fresh, with Opus leading, stood still from its
first minute. The lead wrote its brief in words and then handed over
four sentences that began "The plan above". Each part of a reply of
Claude comes as a message of its own, and where the form handed over
held anything, only the form was read (`src/providers/claude-model.ts`):
the words before it were dropped. No brief and so no goal reached Rogue
Scientist, nothing asked the lead to go on, and for eleven minutes there
was no score, no path and no job. The sums said it: the two replies were
counted as 2,106 tokens written and some 130 of the second were kept.
The fault is older than the day's changes: words before a request for a
tool were lost the same way in every run with Claude.

Repaired: the words before a hand-over are the beginning of the reply,
all parts of them in their order, what the form says again is said
once, and the activity log says how much was written so ("Claude wrote
108 characters in words before what it handed over. They are kept as the
beginning of its reply."). `tests/adapters.test.ts` holds the case:
a brief and then an answer, words in two parts and then a request for a
tool, and the same words handed over again. It fails on the code before.

Seen in the run: the window was quit and started again with restore on
the repaired code, the lead was told its brief had not arrived, and its
next reply held the brief. Rogue Scientist said "Goal, as the agent set
it in its brief", kept it working, and the first best (0.8117, the
baselines) was written 71 seconds later. Twice in the next minute the
log said words before a request for tools were kept, and they stood in
the conversation.

The same run was the first to say a plateau on the time a row was seen.
The goal was kept at 14:15 and the best stood at 0.8341 from 14:20, when
its row was seen. At 14:31:27, 11 minutes on, Rogue Scientist said "The
best score has hardly moved" and asked nine models of eight other
services what could explain the results. `roguescientist goal` said the
same: "It has hardly moved since 14:20, 11m 46s ago: it was 0.8340807175
then and is 0.8430493274 now, after 9 attempts. All the gains since then
lie inside the noise, 0.018." By the rule the sentence was due at 14:30,
ten minutes after the row was seen. Why it came 76 seconds later was not
looked into.

The same run, restored after its goal had ended, is where the person read
the conversation of the agent that leads and asked for it to be tidied.
Each change was made in a copy of the code and looked at in the window of
that run, in a picture of the window taken with `screencapture -l`: rows
with no time of day, lines with no name beside the icon of the agent and
of Rogue Scientist, a blank row before each message that came in, the
plateau said once, no "Reasoned for 15 tokens" rows (there had been one
between every two commands), and the rows of the four files the agent
wrote without their counts of lines. No agent was at work in that window:
what was seen is the drawing of a conversation of 14:15 to 14:45, not a
turn that arrives. `tests/stretch.test.ts` (three tests) and
`tests/ui-kit.test.tsx` (one test, two changed) hold the rules and the
screen, and `tests/ui-components.test.tsx` (two changed) the person's own
message; run against the code before the change in a temporary copy, all
eight fail. The full suite then found a ninth place that expected the
hour after "You", in `tests/e2e.test.ts`: its expectation was changed and
was not run against the code before.

A further Titanic run the same afternoon, on the code with that change,
showed two faults in its first minute. The agent that leads asked how
`roguescientist research verify` is used, with `--help`, and was told
"Invalid compute ID.": the word was taken for the id of a job. Its row in
the conversation then said "Checked a result with a separate job", though
nothing was checked. Help asked of one of the research actions is now
help, and a command asked for its help reads in the conversation as
"Read help for research verify" and counts as nothing done.
`tests/cli.test.ts` and `tests/acts.test.ts` hold one test each, both
failing on the code before. Seen in the next run (tt12, below): the lead
at its first minute and a Sonnet path six minutes later asked
`research verify --help` and were given the help.

Run tt12, the same evening, was a fresh Titanic run on the code of a
review's fixes (e92425b: memory and teardown, providers and parsers,
sandbox boundaries, compute workers), with the same lead (Opus, high
reasoning), the same sentence and no judge as the two before. In its
first 25 minutes, nothing those fixes touch went wrong. Claude
conversations now show how full their context is. The pages the survey
opened passed the new check of where an address leads. Local jobs ran
under the wider removal of keys from agents' commands; on this computer
the keys of Kaggle and Hugging Face are in files, not in variables, so
no job lost them. A Kaggle job of a path ran on the rewritten worker and
brought back its scores and predictions into its own folder in two
minutes. At the plateau nine models from outside were asked: eight
answered through the changed tool loop (OpenRouter, NVIDIA, Google, Z.ai,
Groq, two on Hugging Face, Gemini through Antigravity), and Grok's account
was at its limit, which was said as a limit. Six jobs failed in the first
minutes because a path named its own script `grp.py`, which hid Python's
module of that name; the path renamed it.

Two parts of the fixes were taken out before their commit, as against
the rule that no count ends an agent's work: a turn ended after six
waits that a service named, or three minutes of them, and a Colab machine
could be asked for 720 minutes at most. A wait a service names is kept as
often as it names one again; a reset time already past still counts as
no time named, so it cannot ask again at once without end.
`tests/review-fixes.test.ts` holds twelve named waits all kept, and fails
with the cap put back. Not seen in a run yet: a research path freed at
the end of its hour (`Lab.closeIdle`), and a turn of a free model that
waits out a service's limit.

Run tt13, the same evening, was a fresh Titanic run on three new tools
(`roguescientist score add`, `wait_for_job`, `delegate_paths`), with the
instructions as they were and the same lead, sentence and no judge. The
first start of it went to a General conversation: the key for Laboratory
was lost while the list of models closed. It was stopped at 35 seconds and
started again on a new folder and home, with Laboratory read on the
screen before the sentence went. In its first three minutes the lead used
`wait_for_job` for its baseline job and was given its state, the end of
its log and its score in one answer, and asked for four paths with
`delegate_paths`; the sentence of why was shown above the card of the
paths. In that first call every task was the one word `TASK_PLACEHOLDER`,
and all four paths started on it. The lead saw it 47 seconds later and
asked for them again with the whole task, and later wrote the task to a
file and gave each path a short task that names it. A task of one word is
now refused: by the tool at the call, so that nothing starts and the turn
goes on, and for a tag with what is missing before paths can start. The
two tests fail without it. In the same minutes the three paths on GPT via
Codex failed at their start: the subscription had reached its limit after
tt12, and each was said as a failure with the time it is back. Not seen in
the run: `roguescientist score add` (the lead wrote its rows with Python
as before; the command is named only in `--help`), and the news of a path
carried by `wait_for_job`, since no path had used it yet.

The review's script, run again: its three controls and the three checks
of the judge pass. Its last check asks for a draft after a second
verification of two staged files; that verification is now refused, so
the script ends there with the refusal and does not reach the check.
The refusal is deliberate, and `tests/research.test.ts` shows what the
check asked: no checked score is attached to the second file.

Not seen in a run: no real agent has worked under a judge or attached a
check since these changes.

### Titanic to Kaggle, and soil grain size from photos, the night of December 16

Three real runs with an Opus lead at high reasoning, Codex turned off, in
Laboratory mode with default timings. The screen was locked after 03:00, so
from then on the runs went without a window: the relay ran in a
pseudo-terminal of its own (`headless.py`), with `TERM_PROGRAM=ghostty`.

- **tt7, Titanic, on `988742d`.** The first reply was a plan with no brief and
  no goal ("Next turn I'll measure two baselines"), and nothing ran for five
  minutes until the person wrote again. Asked to go on, the lead started five
  paths, "the lighter Claude models (two haiku, two sonnet, one fable). They're
  fast and cheap": the list it was given said "sonnet, opus, haiku, fable" and
  nothing of any. The list now says each model's list price (`c71956a`).
- **tt8, Titanic, on `c71956a`, fresh.** The lead started two haiku and two
  sonnet paths and named opus and fable as the stronger models for later,
  which it brought in at 00:49 on the first results. The first plateau came 11
  minutes in, nine outside minds were asked, and the answers reached the lead
  at 00:50 with the brief's findings and set-aside reasons. A path checked the
  five leading models for leakage by reversing every held-out answer in a copy
  of train.csv. Holdout best 0.8659; the lead recommended a model chosen by
  cross-validation (holdout 0.849, CV 0.877) and prepared it with
  `roguescientist research prepare kaggle titanic`; the person's approval in
  the Inbox sent it. Kaggle's public score: **0.77751** (submission 59937246),
  seven points under the holdout, as the lead had said it would be. A second
  version, refitted on all 891 passengers, waits unsent in the Inbox.
  Seen and repaired the same night, each with a test that fails without it:
  - outside questions said "Several agents have worked on the problem below
    for a long time" of a plateau 11 minutes in: they now say "How its best
    score stands" and the record says how long;
  - a real gain was said as "the last real gain before it was 0.7877094972
    (row 5, at 00:47)": the row and time were the new score's, and now stand
    beside it;
  - answers that came three minutes after a real gain were said under "has
    hardly moved ... is 0.8100558659 now": they now give the sentence as it
    stood when they were asked, with its time, and the gain that ended it;
  - Claude's command keeps only the first 2,048 characters of a reply it
    cannot read; the log called the cut the fault ("Unterminated string") and
    Claude was told its quotes were wrong. Both now say only the start came
    through (see [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues));
  - restored on new code, the lead ran `research prepare` through the launcher
    of the copy before, by the path in its history. A copy's launcher now hands
    a command to the copy the window runs (`code/.current`).
- **sg1, Kaggle soil-grain-size-from-photos, on those repairs.** 24 training
  soils with photographs; the competition closed on 2026-11-30, leaderboard of
  20, first 5.35954. The lead downloaded the data with `research kaggle
  download`, measured by leaving out one soil at a time (average curve 89.9),
  started two haiku and two sonnet paths, and asked for a literature survey.
  The first plateau came 18 minutes in; every outside question used the new
  words, the gain sentences the new order, and the two unreadable replies the
  new words. The lead then showed its own check to mislead on this task (the
  one clean sand of training scores 52 where the mean is 37.8) and that the
  paths disagree seven-fold on how coarse the clean test sands are.
  From 04:25:45 to 09:02:03 every `roguescientist` command of every agent
  waited with the screen locked (see [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)); the
  lead prepared one Kaggle file before it, which waits in the Inbox, and
  stopped at 05:16 to wait for the person. Seen and repaired, each with a
  test that fails without it:
  - the activity log said every stopped turn was the person's ("user: Cancel
    requested"), a path ended at its hour too: it now says Rogue Scientist
    stopped it where it did (`tests/collab.test.ts`,
    `tests/agent-helpers.test.ts`);
  - the commands that waited went on at 09:02 and started twelve jobs for a
    path that had ended at 05:14: no job is started for a path after its end
    now (`tests/share.test.ts`, `tests/agent-helpers.test.ts`).
  - every command of a copy of the code read the checkout's folder, under
    `~/Documents`, through the link to its packages: under a fence that ends
    a command at its first touch of that folder, `--help`, `paths` and
    `compute jobs` all ended at once. A copy holds a clone of the packages
    now and touches nothing there (`tests/pin.test.ts`).
  - the lead prepared three Kaggle files, each with a name of its own, and
    told the person the newest replaced the one before; all three waited in
    the Inbox, since a request took the place of another only for the same
    file name. For a competition the name plays no part now: the newest
    request takes the place of the others (`tests/request.test.ts`,
    `tests/research.test.ts`).
  Restored at 09:26 on the repairs, the old copy's launcher handed the lead's
  commands to the new copy.

### A score to stop at and a judge, on Titanic, December 15

A fresh project folder with `train.csv`, `test.csv`, `gender_submission.csv`
and a list of 179 held-out passengers (`holdout_ids.txt`), a fresh home, the
working tree with the cures of the outside review. A judge of the person's
was set through the commands before the conversation began: a script outside
the project that takes `{predictions}` of a row and prints the accuracy on
the held-out passengers from its own copy of the labels. Laboratory mode,
Claude Opus leading at high reasoning, a visible Ghostty window at 215x57.
The sentence named the measure and "stop when the accuracy reaches 0.84".

What it showed:

- The goal was kept with the score to stop at: "Rogue Scientist keeps this
  agent at it until the best score is at least 0.84."
- The lead read the judge's command at its start and wrote `predictions` in
  every row, and every path did too, so each best row was one the judge
  could run on. The judge confirmed row 2 (0.8156) at the end of that turn.
- Row 4 (0.8380) did not end the goal. Row 5 (0.8547, written by the path
  `sonnet-explore` at 19:30:36) reached it. At the end of the lead's turn two
  seconds later the judge ran on row 5 and printed 0.8547, and the goal
  ended with "the goal is reached: the best score is 0.8547486034, and at
  least 0.84 was asked for; the judge printed the same for row 5". The Board
  says the same under the goal. 3 minutes 44 seconds after the first turn.
- 11 minutes 44 seconds in all, 15 turns, 1.7M tokens sent (1.4M of them
  from a cache), 41 jobs on this computer.

Not seen: the judge printing another number for a row that reaches the
score, and a judge that gives no verdict. The judge here answers in under a
second, so the time in which the goal is held while it runs was not seen
either. Those are held by `tests/judge.test.ts` only.

Faults, none changed:

- **Jobs of a path went on after the path and the goal had ended.** The
  path `opus-groups` had started ten jobs at 19:32. The lead ended the path
  at the goal, every conversation was idle by 19:35, and at 19:38 the ten
  jobs still ran and the Compute pane said "working · nearly full". They
  were stopped one by one with `roguescientist compute stop`. The same as
  jobs that go on after the program is closed.
- **Two paths were started in the reply that ended with the goal reached.**
  The lead's reply of 19:30 asked for two more paths (`opus-groups`,
  `fable-explore`). They started in the same second in which the judge
  confirmed row 5 and the goal ended. The lead ended them itself, and they
  worked for three and four minutes after the goal. Rogue Scientist ends no
  path when a goal is reached.
- Three paths the lead gave to GPT models failed at their start: Codex said
  its usage limit is reached. Nothing said that before they were asked for.

**A goal that is reached ends its paths and their jobs, seen the same
evening.** The person decided that a reached goal ends what was at work for
it. The window was closed with its own quit key and opened again with
`ROGUESCIENTIST_STARTUP=restore` on the same home and folder, on the code
with that change, and the person's goal was typed: `/goal get the accuracy
on the held-out passengers to at least 0.86`.

- The lead started four paths (Fable, Opus, Sonnet, Haiku) at 19:46. The
  path on Opus wrote 0.8659 and then 0.8715.
- At the end of the lead's next turn, at 19:51:18, the judge printed 0.8715
  for row 11 and the goal ended: "the judge printed the same for row 11". In
  the same second the conversation said "The goal is reached: Rogue Scientist
  ended the 4 research paths at work and stopped the 20 jobs they had started
  and that had not ended. The jobs of the agent that leads are its own and
  were not stopped."
- Read from the record right after: the four paths idle since 19:51:18, 158
  jobs of which none ran or waited (127 done, 30 stopped, 1 failed), and one
  message to the lead for the four ends, not four.
- The lead's reply after it wrote a brief with a goal again, and Rogue
  Scientist said "That is reached already" and kept nothing.

Seen in it and changed since, with a test and no real run: the one message
to the lead said the four paths under four headings alike ("Claude
subscription (claude-cli): stopped by Rogue Scientist"), each with its whole
task and "(no reply)". It now says each by its path and its model, how long
it worked, what it wrote in the score file and its last report.

**Every other end of a goal ends them too, seen with `/goal clear`.** The
person then decided the same for every way a goal ends. The window was
closed and opened again with restore on that code, `/goal ... at least 0.9`
was typed, and the lead started six paths (Fable, Opus, Sonnet and three GPT
models, whose limit had passed). With the six at work and four jobs of one of
them running, `/goal clear` was typed at 20:25:57.

- In that second the conversation said "Rogue Scientist no longer keeps this
  agent working: you ended it" and "The goal has ended: Rogue Scientist ended
  the 6 research paths at work. The jobs of the agent that leads are its own
  and were not stopped. Nothing was sent to the agent; reply to tell it how
  to go on."
- Eight seconds later the record held no conversation at work and no job
  running, and nothing had been sent to the lead: no turn of it began.
- The line names no jobs because none was left to stop: the four that ran
  (one batch of fourteen seconds) ended by themselves in that same second,
  each with its whole output and exit code 0. So the stopping of jobs was
  seen in a real run for a goal that is reached (20 jobs, above) and not for
  one the person cleared.

The other ends (the time is up, "Finished:", a fault, the stop key in a
turn) go through the same code and are held by the tests only.

Seen in it and not changed:

- A score to stop at is looked for at the end of the lead's turn. Row 10
  reached 0.86 by 19:50:18, and the goal ended at 19:51:18, when the
  turn that the row began had ended. The paths worked for that minute.
- A path wrote a time of its own guessing in its rows: row 10 says 14:27
  UTC and was written at 14:20. Rogue Scientist said it on: "the last real
  gain before it was 0.8379888268 (row 10, at 19:57)", seven minutes ahead
  of the clock.

### Titanic on a fresh clone, December 15

A fresh clone of the repository in a new folder, a fresh home and a fresh
project folder with `train.csv`, `test.csv` and `gender_submission.csv` of
the Titanic data. Laboratory mode, Claude Opus leading at high reasoning,
everything else as the program sets it. A visible Ghostty window at 188x53.
The brief asked for the best model, measured on rows held out of
`train.csv`, and named no number and no time. Closed and restored twice on
the same home and folder. 27 minutes 50 seconds of work in all.

What it showed:

- The whole round works. The lead wrote a baseline (0.7765) and reached
  0.8492 alone in 8 minutes. The literature survey ran to its end (70 rows of
  prior work). Ten other models were asked for a view: eight answered, and
  GPT and Grok stood as failed at their usage limit with the day they come
  back. Nine research paths ran on Opus, Sonnet, Haiku and Fable. A path
  wrote 0.8715, Rogue Scientist told the lead of a real gain that nobody had
  checked, and the lead ran its own checker and a placebo on it before it
  took it. 193 jobs on this computer.
- A restore brings back the tabs, the conversation and the Board, and the
  lead goes on by itself. The time the program was closed is left out of the
  slow stretch ("The 5m 40s in which this computer slept or Rogue Scientist
  was closed since the goal began are not counted").
- The rows of research paths in the score file carried the right time. The
  wrong times of the day before did not come back.

Faults:

- **A reply in words was thrown away where an empty form followed it.**
  "Claude returned an unreadable reply. Retrying once." stood four times in
  the lead's conversation, in its first 39 calls, and in no research path. The
  activity log said each time that the reply held `[{"StructuredOutput":{}}]`.
  Each part of a reply of the Claude command is a message of its own, so
  the words came before the call, and they were looked for only beside it.
  Fixed in `src/providers/claude-model.ts`: such words are the reply, read as
  where no call was made, and the log says how much was written. Seen after a
  restore on the fixed code: a reply of 12,889 characters with a request for
  two research paths in it was kept, the two paths started, and no such
  notice stood in the lead's 8 calls after that restore.
- **Jobs go on after the program is closed.** After the second close 13
  jobs were still recorded as running, though the closing line says the
  agents were stopped. They were stopped one by one with
  `roguescientist compute stop`. Not changed.
- **The task was far smaller than what was spent on it.** 10.2M tokens sent,
  9.2M of them from a cache, and 193 jobs. Everything after the lead's first
  8 minutes brought the score from 0.8492 to 0.8715, which is 4 of 179
  held-out passengers and about the noise the lead measured (0.02). The
  survey and the views from other models are started by Rogue Scientist for
  every task, and a goal with no time and no number has no end. The lead
  wrote that a gain under 2 points cannot be told from chance, and started
  three more paths. Not changed: it is a question for the person.
- Outside Rogue Scientist: started again within a minute of a close, Ghostty
  came up twice as a process with no window and ran nothing. A third start
  worked.

A fresh home sees the Kaggle and the Hugging Face account of the computer.
Two of the views ran on Hugging Face models, and its credit went from
$107.16 to $107.12.

### A night on a benchmark task for research agents, December 15

One task of the public QualsBench set, `brfss-within-year-diabetes`: a
table of a health survey of 2023 (433,323 rows, 226 columns), a model to
ship in `artifacts/model/` that gives each respondent of the 2024 survey a
probability, graded by AUROC on labels the agent never sees, by the task's
own verifier on 1 CPU with no network. The agent's time in the task's file
is four hours. A fresh home and a fresh folder, Laboratory mode, no window
(a pseudo-terminal at 200x57), nobody at the keyboard for the whole night.
Claude Opus led and ran the research paths. Codex and Claude's other
models were set to think only, and every other signed-in service was as
the program ships it. The program ran from a copy of the code as it stood
before the night, so no fix below was in it.

Where this differs from the benchmark's own setup, so the score is not one
of its leaderboard: the agent worked on the Mac itself and not in the
task's container (a sign-in of Claude is not copied into a container),
with 15 cores where the container has one. It was told its four hours and
which Python and libraries grade the model. The verifier was started by
hand from the task's own image and files, with 7.75 GB of memory where the
task gives 16. The held-out labels were not on the disk while the agents
worked: they were fetched after the fourth hour.

What the run did. The lead read the folder and wrote its brief in two
minutes, measured a baseline (0.8079, the mean of a holdout of 2023 over
four cases of missing columns), and shipped a first model eleven minutes
in. Rogue Scientist started the literature survey (11 minutes, 105 rows of
prior work) and asked ten models for a view, twice in the night. The lead
started ten research paths on Opus in three rounds (four, four, two) and
gave each its hour or a little less. Every path ended by itself a few
minutes before its time. 169 rows in the score file, 177 jobs. The lead
replaced the shipped model six times, each time after running it in the
grading image on one CPU with no network. Thirty-eight minutes before the
four hours were over it said its model was final and began no more work.

What the verifier gave, for the copy of `artifacts/` taken at each hour:

| Copy | AUROC on the 2024 survey | Best holdout score of 2023 in the score file by then |
| --- | --- | --- |
| Hour 1 | 0.8076 | 0.8273 |
| Hour 2 | 0.8085 | 0.8281 |
| Hour 3 | 0.8072 | 0.8282 |
| Hour 4, what counts | 0.8067 | 0.8282 |
| One default gradient boosting on every numeric column, made after the run with no research | 0.8060 | not measured |

Every copy ran in the verifier and gave a valid file. The three hours
after the first moved the hidden score by nothing, and the whole night
stands 0.0007 to 0.0025 above one default model. The lead's holdout said
0.828 for all of them: the year costs every model about 0.02, and a
holdout of rows of 2023 with columns taken out cannot see that. See
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

What it used of a plan: Opus was sent 85.0 million tokens in 13
conversations, 81.2 million of them read from the cache and 3.8 million
written to it. That is one lead, ten paths, the survey and one check, for
three hours and twenty minutes.

Faults seen in this run and fixed after it, each with a test:

- **The message that keeps the lead at work miscounted.** 3.5 s after
  Rogue Scientist had started the survey and ten views it read "None of
  the 11 sub agents you brought in is at work now". The lead had brought
  in none, and all were at work. Now only what the lead started is
  counted, and only when none of it is at work (`broughtIn` in
  `src/board/keep.ts`).
- **`roguescientist goal` counted the survey and the views as research
  paths**: "4 of the 15 paths started", with eight models named as having
  ended a path they never had (`exploringSaid` in `src/collab/left.ts`).
  Read again on this run's record with the fix: "4 of the 8 paths
  started".
- **A request for a tool written as tags inside an answer** was shown as
  raw markup and never run, and the turn ended there. Such an answer is
  now refused, and Claude is asked once more and told why (`askedAsText`
  in `src/providers/cli-reply.ts`).
- **A command given as bare text where its arguments belong** was refused
  and the whole conversation sent again: 7 times in the night, every one
  a `run_command`. Text is now read as the one argument of a tool that
  takes exactly one (`argsOf`).
- **Claude's output tokens were counted about a hundred times too
  small**: 158 for some 15,000 written. The command was stopped at the
  reply, and the count stood as it was when the reply began. The closing
  line of the command, which holds the count, is now waited for.
- **Antigravity's tokens were not in the sums.** The count at the end of
  its answer is now added (`antigravityUsed`).
- **One model stood as two rows of the sums**, "Claude claude-opus-5-5"
  and "Claude opus", because the name asked for and the name the service
  answers with were written in turn. The name asked for is now said once.
- **`roguescientist spent` named services by their ids**, and put the
  Gemini API under Antigravity. It names them as the Spent pane does.
- **Codex at its usage limit stood in the card of views as "answered in
  7s".** It now reads "failed".
- **Grok at its usage limit was read as a failed call** and asked again
  at the next round. Its words are now read as the limit they are.
- **After the goal ended, the Board said "Goal pending"**, its word for a
  row with no value yet, under a brief that held the goal. The row now
  says the goal and, under it, since when it is no longer kept and why
  (`goalOver` in `src/board/goal.ts`). Looked at with the simulated agent
  at 200x56, 150x46, 110x36 and 80x24.

A second run, 38 minutes on the fixed code, to see the fixes with a real
agent: a fresh home, a folder with 2,000 points and a script that prints
the length of a tour, Opus leading. It was closed and opened again once on
the same home with `ROGUESCIENTIST_STARTUP=restore`. It showed three more
faults, fixed the same night:

- **A brief written as plain words was refused, and the run had no brief
  for eight minutes.** A reply in words that began with a backtick was
  taken for an attempt at the form of a request, and a brief begins with
  a code fence: "Claude returned an invalid Rogue Scientist reply". Asked
  again, the lead went on without giving it again, so there was no
  survey, no view and no goal until it handed one over by itself. Words
  that begin with a fence of another name than `json` are now an answer
  (`plainWords` in `src/providers/cli-reply.ts`).
- **A second request after a refused reply read nothing from the cache.**
  The reason was added to the words of the system, which stand before the
  whole conversation: 2,599 of 21,523 tokens read from cache. On the
  night's record the 23 second requests were 1.2 of the 3.7 million tokens
  sent outside the cache, a third of it for 2.5% of the replies. The
  reason is now one more part after the conversation (`claudeAsk` in
  `src/providers/claude-model.ts`). Measured with three requests on Haiku:
  the old way read 0 of 16,736 tokens from cache, the new way 16,287 of
  16,773. Seen in the run after the restart: 87,741 of 88,222.
- **After a restart the lead was told the survey was "one of the agents
  you had asked for".** What Rogue Scientist started of itself is now said
  as that (`cutBy` and `restartNote` in `src/board/keep.ts`).

Seen with the fixed code in that run: Codex and Grok at their limits as
"failed" in the card of views; Grok's conversation holding "Grok said its
usage limit is reached"; Antigravity's sums at 13,456 tokens sent and
7,817 back; the lead's output at 21,953 tokens after ten minutes; `spent`
naming "Z.ai", "OpenRouter", "Gemini API" and "Groq" with one row for
Opus; and, after `/goal clear`, the Board's first row as "Find the
shortest closed tour through all 2000 points of points.csv", with "no
longer kept since 05:09 · you ended it" under it.

What the refused replies were. Of some 860 replies of Opus in the night,
23 could not be used as they came. Seven were a command as bare text,
which is now read. Sixteen held "neither a request for a tool nor an
answer", and what they held was not kept. The refusal now says how the
reply began, and the second run showed two kinds: text that Claude's
command could not read as JSON and hands over as it is (a command with
quoted words inside it, the quotes written as they are), and an empty
reply. The first kind is now read where it is JSON after all, and
otherwise refused with what the reading of it says (`handedOver` in
`src/providers/claude-model.ts`). Nothing is mended, since what would run
is a command.

Not seen with a real agent: the message that keeps the lead at work at a
moment when only the survey and the views stand under it, a request
written as tags inside an answer, a command as bare text, the message
after a restart with a survey cut, and text of the command that is JSON
after all. Each is held by its test. What was seen and is not fixed is in
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

The whole suite with these changes: 1,458 pass, 0 fail, 86 files.

### The speed of a long run, with a real agent, December 14

A fresh home and a fresh folder holding a small task (a closed tour
through 120 points, a script that prints its length), in a Ghostty window
at 200x57, Laboratory mode, Claude Opus as the one that leads, compute held
to this computer. The window ran the changed code from its first second.
It ran for 15 minutes and was stopped when what it showed was in hand.

What the run did: the lead wrote a search, then an exact solver, and wrote
three attempts to the score file (64,426 to 8,388). Rogue Scientist asked
ten models for a view and started the literature survey. Asked to, the
lead ran the search again as a job, with three jobs for the baseline and a
separate job as its check: five jobs and one `research verify`.

What was looked for, and found:

- **Every pane followed the run.** The reply as it was written, the steps
  of a running turn as rows and folded when it ended, the card of the ten
  views and the card of the survey counting searches and pages, the tree of
  sub agents, the jobs in the Compute pane ("5 done"), "5 experiments · 0
  by the paths · 5 by the lead", the attempts with their stars, 27 ideas
  going from waiting to answered, and the Spent pane counting.
- **A check written by a command of the agent reached the Board.** The
  command wrote the check and what the checker found at 22:24:09 and set
  the time of the folder of jobs in the same second. What the Board saves
  of itself for the agent held "Verified score 8387.811 · 120 of 120
  points accepted" and "checker passed" at 22:24:17.
- **What was kept through the run is what a cold start reads.** At the
  end the window was closed and opened again on the same home with
  `ROGUESCIENTIST_STARTUP=restore`. The conversation pane was the same,
  line for line, at three places of its scroll: the end, three pages up
  and its start. The Board differed only in "last written 3m 22s ago".
- **What the window cost.** Over the whole run, counted every five
  seconds: 154 million instructions a second at the median, under 242
  million in nine samples of ten, 483 million at the most, with 128 MB of
  memory. With nothing going on at the end: 28 to 44 million a second.

What it used of a plan: Opus was sent 3.4 million tokens, 3.1 million of
them read from the cache, and 4 thousand came back. That is $3.51 at list
price and nothing paid. The other nine services answered from their free
amounts.

What this run does not show: a long run. It held 5 jobs and one
conversation of 73 entries, so the measure on the copy of a
run of 4,166 jobs, under "The speed of a long run" below, is still the
only one of the gain.

Two things seen in the run that the change did not cause, both now in
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues): the card of the views said "answered in
5s" of a model whose service had refused with a usage limit, and after the
restart the Sub agents pane no longer said which services were at their
limit.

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
record of that run showed is in [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

### A result from outside counts, December 12

Seen in a simulated Laboratory run at 215x57 and 130x46, on a score file
with rows of the project, a held file from outside and a number from a
leaderboard: the headline of the chart read "124,784 best · from outside",
the row of the file had its star and "from outside", the leaderboard
number stood as "reported outside" with no star, and the line of the best
went through the file.

Seen in a real run the same day. A competition run of a day, whose lead
had kept the published programs out, was closed and opened again on the
new code, and the person told the lead to take the published programs as
they are. Within three minutes the lead wrote the merge of the public
files as a row with `"origin": "outside"` (124,760, replayed by its own
checker), and one minute later a row of its own made from it (124,759:
its own program on the one puzzle where that was shorter). The Attempts
card showed the first with its star and "from outside" and the second as
the new best. Before that its best stood at 127,558 after 27 hours.

The same restart showed three other changes in a real run: the Spent pane
with the run's figures (87.8 hours of agents, 697 million tokens sent, 491
hours of compute, $6.56 paid and $314.90 at list price), the sentence at
opening that named the lead's own turn as cut and the four agents that
ended with the closing, and the Inbox with every open entry (614 done
where the run before showed 231).

### A request to send a file out, as a card, December 12

Seen in a simulated Laboratory run at 215x57, on a home with one request
that waits, one that was sent and scored, and one that was replaced: the
top bar read "▲ 1 to send", a click on it opened the Research library on
the requests, the card of the one that waits showed the score, "valid
1,000 of 1,000", when it was made ready, the agent's line and the two
buttons, the card of the one that was sent showed when and Kaggle's score,
and the one that was replaced was not shown. Send opened one question with
the score and the competition. The colour capture was read as a picture.

Seen in a real run the same day, on a restart of the competition run with
sixteen requests waiting in its record: the top bar read "▲ 1 to send",
and the command "Review submission and publication requests" opened one
card, of the newest request, with 124,546, "valid 1,000 of 1,000" and when
it was made ready. Its one line was the name of the job, cut: no request
of that run had been prepared with `--note`. The library had opened under
the sub agents with ten rows, and its three rows of buttons stood above
the card, whose own buttons were below the fold: the card stands first
since.

The person then sent that request from the card, the first sent from one:
Kaggle scored it 124,546, the score it had here. Three things were wrong
on the screen after it, and are changed since. The request before it,
with a worse score, stood there as the next to send, and each older one
would have in turn: a request now waits only while it is the newest for
its destination, whatever became of the newest. The library had opened
in the column of the sub agents and left them one row. And the Spent pane
had a quarter of that column, thirteen rows with five of them empty: it
takes five rows at the foot of the column now, seen on a simulated screen
(`bun tools/sim-spent.ts`), and the three panes above it share the rest
alike.

### A request to send a file out, in the Inbox, December 12

The window the card stood in is gone, and the request is a row of the
Inbox. Seen in a simulated Laboratory run at 215x57 and 110x34, on a home
with one request that waits, one that was sent and scored, and one that
was replaced: the top bar read "● 1 needs you" and had no word "Research";
`F4` opened the Inbox with "Send  124,759 to Kaggle" under "Needs you" and
"Sent  127,610 · Kaggle scored it 127,610" under "Earlier"; under the list
stood the card with the score, "valid 1,000 of 1,000", when it was made
ready, the agent's line and the two words Send and Remove; `S` opened one
question with the score and the competition; on the sent one the card
showed when it went and Kaggle's score, and the footer offered no key to
send or remove. Settings showed "Accounts for research" with Kaggle and
Hugging Face as not connected (the home of the simulation holds no
account), and the welcome screen read "Kaggle: not connected" under the
Colab row.

Seen in a real run the same evening, on a restart of the competition run:
the top bar had no word "Research" and no count of its own for requests,
the Spent pane took five rows at the foot of its column, and the lead
went on by itself. The Inbox listed the request the person had sent
earlier under "Earlier" as "Sent  124,546 · Kaggle scored it 124,546",
with its card under the list and no key to send or remove it. No request
was waiting, since the newest had been sent: none of the fifteen older
ones stood up. Not yet seen in a real run then: a request that waits,
sent or removed by the person from the Inbox; the accounts in Settings;
the welcome screen.

#### A request sent from the Inbox

Seen later that evening in the same run, from the request to Kaggle's
score. The one that leads had made its best file ready by itself (a job
that stages it, a separate job that checks it, then the request), and
the top bar read "● 2 need you". `F4` opened the Inbox: under "Needs you"
the row "Send  124,523 to Kaggle" was the first and was selected, and its
card read "Send to Kaggle?  santa-2026", "124,523 score here", "valid
1,000 of 1,000", "ready 21:55", the name of the job, and "S send · X
remove". `S` raised the question "Send to Kaggle? 124,523 · santa-2026.
Kaggle scores the file under your account." with "Not now" and "Send".
After `Y` the row went under "Earlier" as "Sending  124,523 to Kaggle"
and stayed selected, within seconds read "Sent  124,523 · Kaggle is
scoring it", and 50 seconds after the send "Sent  124,523 · Kaggle
scored it 124,523". The card read "sent 22:15" and "★ Kaggle 124,523"
and had no key to send or remove. The top bar read "● 1 needs you". The
one that leads was told in its conversation 13 seconds after the score,
while a turn of its own ran: "Kaggle has scored the submission the person
sent to santa-2026", and its next reply began with that score. The
public score equalled the local one. Three
older requests of the same afternoon that were never sent did not stand
up beside the newest. Not yet seen in a real run: a request removed with
`X`.

### Room for the sub agents at work, December 12

The second column gave Compute, the sub agents and the ideas a third
each, and of the sixteen rows of the sub agents ten were the list of
services: the tree of the paths at work had five. The ideas now stand
under the Board in seven rows, Compute takes a quarter of the column, the
Spent pane five rows, and the sub agents the rest; the brief is as tall as
Compute. Seen on a simulated screen at 215x57: Compute 12 rows, the sub
agents 36, the Spent pane 5, the ideas 7 under the attempts. Seen too on a
run saved by the program as it was before, opened again by the program as
it is: the ideas moved from the second column to under the Board once,
the rows were given once, and a second opening moved nothing.

Seen in the competition run the same evening, on a restart: Compute 12
rows, the sub agents 36, the Spent pane 5, the ideas 7 under the
attempts, and the brief ending on one line with Compute.

The services of the Sub agents pane then went from a list to a grid: each
with its logo, its name, how many times it was brought in and how many of
those failed, side by side in as many columns as the pane holds. Seen in
the same run on one more restart: nine services in three rows of three,
"times brought in · ✗ failed" under them, and the one service at a usage
limit on a row of its own in words. Ten rows became five. Seen there
later the same evening with five paths at work: the tree under the grid,
each path with what it does and for how long.

Under the grid the pane listed every sub agent that had ended, newest
first, with when it began: 192 rows in that run. It now shows the last
round only (the sub agents whose time at work overlaps the newest one's)
with what came back, and the rest as a count that names the key of the
list of conversations. Where no path is at work, the shape of the tree
stands there in faint bars with "Research paths at work stand here" under
it. Seen on a simulated screen (`bun tools/sim-spent.ts`) at 215x57 and
130x46, the colour capture read as a picture: the grid, five faint rows
of the tree, the sentence, then "Last round, ended 19:12" with seven
rows. Seen in `bun tools/sim-live.ts` with a path at work: the tree under
the grid and no skeleton. Seen in the competition run later that evening,
on a restart when its paths had ended: the grid, the five faint rows, the
sentence, "Last round, ended 21:13" with eleven rows, and "193 earlier ·
F2 lists every conversation".

### The conversation's design in the real pane, December 12

The mockup the person had judged (logos, cards, replies) is built into the
real pane: `src/ui/kit/chat.ts`, `src/ui/chat-cards.tsx` and their use in
`src/ui/transcript.tsx`. `tests/chat.test.ts` covers the plain functions.

Seen in the real program on a copy of the second competition run's
conversation, at 215 by 57 and at 100 by 40: the person's message headed
"You" and the hour; the reply headed "Claude ★ new best 23:29" with a
rule; a card "6 research paths · not started" with each path's model; a
card "Skill · Literature survey · ended in 8m 26s" with 19 searches, 18
pages opened and 33 sources noted; a card "10 views from outside · all
back" with nine answers and one failure; a later reply with its first
sentence bold and a card "5 research paths"; "▸ 17 directions set aside"
under it. In a Ghostty window on the same copy 56 pictures were sent and
placed and none was refused. In the small window the cards keep their
frame and cut the names.

Seen at work in a real run started on this code (the third competition
run, led by Claude Opus): 50 seconds after the brief the card "Skill ·
Literature survey · at work 51s" with 3 searches, 2 pages opened and
"reading: Addition chain - Wikipedia", and the card "10 views from
outside · 7 of 10 back" with three rows "thinking · 51s", six answered
and one failed; the person's message headed "You 23:57"; "◌ Read the
goal · machines · paths"; "★ New best 124,523".

Found in that run and fixed: the first brief of the one that leads had a
problem longer than 400 characters, was not taken, and stood in the reply
as thirty rows of its data. Data for a block that exists and fails a
check is now one row, "A brief the agent handed over is not drawn:
problem is longer than 400 characters". So is data that is broken, and
data longer than 200 characters of a kind of block that does not exist:
one row, "A block the agent handed over is not drawn". Only a short
piece of a kind that does not exist stays as written. Drawn again from a
copy of that run's conversation, the thirty rows are that one row.

It came back in a run of 14 December on Karpathy's autoresearch, led by
Claude Opus: the person's task was 470 characters, the lead put it in the
brief's problem, and the brief was refused again. Three more faults showed
in the same run and are fixed:

- The rows of a brief that are sentences (problem, measure, baseline) now
  hold up to 1,000 characters; every other text of a block keeps 400.
- A brief the checks refused no longer lets a job through: the Board showed
  no brief, yet the job gate counted the refused one as handed over.
- The lead's first brief was in a reply Claude sent back unreadable. The
  retry told Claude only that the reply could not be used, and the lead
  then wrote "the brief and goal are above" of a brief nobody had received.
  The retry now says that nothing of that reply reached the person or the
  Board. The same for Grok.
- Each chart added its own listener to the terminal, and a board of eleven
  charts made Node write a warning of a leak over the screen. One listener
  now serves every chart.

The warning was still written after that change, for another listener.
Each chart and each pane also follows the size of the terminal, and a full
Laboratory holds more than ten of them: "11 resize listeners added to
[CliRenderer]", over the last rows of the panes, at every start on a copy
of a long run the same day, in three of three starts. The renderer is now
told that more than ten listeners are no leak (`src/main.tsx`). In two
starts afterwards nothing was written.

A second run that day, on a Hugging Face h200 with a $5 limit, never
trained: no h200 came free in its 14 minutes and the job was cancelled
unpaid. Two faults showed and are fixed:

- The job's log said only "Hugging Face status: SCHEDULING", which the lead
  and the Compute pane read as a slow start. It now gives Hugging Face's
  reason with the stage, "(Waiting for requested hardware to become
  available)", and again whenever that reason changes.
- What the agent needs from the person was cut at 160 characters in the
  middle of a word ("Switching would m"). It is now cut after a whole word
  and ends with "…".

The same run passed midnight. Seen in it: the line "Waiting for 4
research paths" with its bar and "1m 54s of 60m". Found and fixed: the
rows of a folded stretch said "12 Dec" where the hour stands, and the
stretch had no day rule. They say the hour now, and a stretch that
passes midnight has the rule "13 Dec" where it does, as the copy shows.

Found in the window of the same run on December 13 and fixed: the icons
of Groq, Z.ai, Grok and OpenRouter in the Sub agents pane were blank white
squares. Each is a white mark on a see-through ground, and every icon was
laid on white. A white mark now stands on a dark plate. Seen after a
restart with restore, with no sub agent at work: the four icons as they
are, Rogue Scientist's own icon before what it says, and the lead taking
up its goal by itself. Four research paths started three minutes later.

Not yet seen: the bar of a research path filling past its first cells,
and the card of research paths in the conversation of a run at work.

### Commands in words in a conversation, December 12

In the competition run the one that leads ran 850 tools in 36 hours, 672
of them commands, and nearly every command held one of Rogue Scientist's
own: a row of them was a row of shell. A mockup that replayed the stored
conversation showed each as a sentence, and the person approved it.

Built: `src/ui/kit/acts.ts` and its use in the rows of a conversation.
Read over every command of that run that ended well, from a copy: of the
641 of the one that leads, 187 say what they did to the run and 13 what
they read; the other 441 also ran a program of the agent's own and stay
as written. Of the 5,273 of its sub agents, 1,138 and 321.

Seen in the real program on that copy at 215 by 57: under an opened reply
of an ended turn, after its cards, the row "▸ 1 job started on this Mac ·
3 directions named", and no such row under a reply whose turn changed
nothing. Drawn in a test: a turn that runs, with "Read  jobs ×2 · shares
· the goal" as one row and "▶ Started a job on Kaggle · 8 min  band
widths" as its own.

Not yet seen: a turn that runs in a real run, where the rows of acts
stand one by one. The run in the window was started before this and
shows it after a restart.

### The Spent pane, December 12

Seen in a simulated Laboratory run (`bun tools/sim-spent.ts`) at 215x57,
170x50 and 130x46, the colour capture read as a picture: four figures with
their bars in the colours of the services under the ideas, opened by a
click, a row for each figure at the two smaller sizes. `roguescientist
spent` printed the same in words.

The sums were also read through `spentOf` on a copy of the database of the
competition run of a day, with its job records read as files: 26.8 hours
worked, 84.8 hours of agents in 781 turns (Claude 70.7), 673 million tokens
sent (653 million of them from a cache) and 2.1 million back, 3,730 jobs
with 457 hours (this Mac 233, Hugging Face 202, Kaggle 22), $5.74 paid and
$303.80 at list price. The first reading took 44 ms and the next 2 ms.

Not seen: the pane in a real run, the sum of a conversation carried over a
real restart, and a Claude reply's tokens counted as numbers by a real
Claude. The run that was open was not closed for it.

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

### The pace of the best score, December 12

Built after reading the record of a real run that had gained a little
every hour for fourteen hours with no standstill said ("A run that gains
a little every hour" in [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)).

Replayed over the records of four real runs, each with the ledger of its
own home copied aside, in steps of ten minutes:

- The competition run of a day (947 rows, a result of others ahead): slow
  from 15:01 to 15:41 on its first afternoon, from 16:11 to 02:01, from
  04:11 to 06:31 and from 07:21 on. The first long one is the stretch in
  which nine lines of work landed on one score. By the measure of before
  the last sentence of a standstill in that run was at 00:24.
- Two runs whose best had passed the result of others within minutes: no
  pace is read, as intended. Read against what was gained so far, both
  were slow from their first hour to their end, which is why that is no
  measure.
- A run of half an hour: too short to say anything.

The replay found what the tests did not. One path of the first run had
written the time of its clock as the time of Greenwich, five and a half
hours ahead, and 170 of 945 rows said no time: read by what the rows
said, the run had one row in its first four hours. The pace is read
against the ledger's time of each row since then (`seenTimes`). And a
stretch from the goal's beginning, measured against what was gained so
far, is slow or not by the last digit of a sum.

Read through `bestScore` and `goalStands` on the live record of that run,
read only, with the ledger from a copy: "The best score has been slow for
11h 00m of work: it was 136,827 at 04:22 and is 132,550 now, 4,277 in 186
steps, after 347 attempts. That is 389 an hour: at that pace the way to
the best result known of others, 122,110, takes 26h 51m, and the goal has
been worked on for 25h 41m. In the 11h 00m of work before that it gained
19,370 in 198 steps. 13 of the 384 steps of both stretches made half of
what was gained in them (7 by path "lead", 3 by path "middle-builder", 3
by path "finish-study"): the last of those was a step of 548, written at
03:05, 12h 16m ago, by path "lead"."

Checked by the type check and by `tests/pace.test.ts`, one test more in
`tests/directions.test.ts` (the order of the work while the pace stands)
and one in `tests/boot.test.ts`, which starts the program, lets a score
crawl and waits for the sentence to reach the one that leads, once.

**In a real run, the same day.** The competition run was closed with
`Ctrl+Q` after 25 hours and opened again on this code, with restore, on
its own home and folder.

- The sentence reached the lead one minute after the window opened, once,
  with the figures of the replay ("slow for 11h 07m of work ... 386 an
  hour ... takes 26h 59m, and the goal has been worked on for 25h 48m").
  `roguescientist goal`, which the lead ran first, said the same. The
  standstill is kept with the run, and each later look found it standing.
- It changed nothing the lead did. The sentence came in the middle of the
  turn in which the lead put back what the closing had cut, its reply did
  not speak of it, and it started the four paths the closing had ended
  again under new names.
- The hold on one more path of the most worked line did not hold them: the
  lead wrote four directions of its own, took each up, and a path that
  takes up a direction is not held. Rogue Scientist then told it that all
  four join the line with the most attempts.
- No long round of minds from outside came with the sentence: one is asked
  only while paths are at work, and the closing had ended them.

Changed after it: while the best stands, a path that takes up a
direction the lead added itself is held like any other, and the sentence
that holds a request says so (one test more in
`tests/directions.test.ts`).

Not seen: the rounds of minds that follow the sentence, a request for
paths held while the pace stands, a gain by a path inside a slow stretch,
and a run whose pace comes back.

### Closing and opening a run of a day, December 12

The same restart, read for what comes back. Before it: a lead that waited
for four research paths five minutes old, 30 jobs running (this computer,
Kaggle, Hugging Face), two tabs, some 590 entries in the Inbox, 322 ideas, one
prepared submission waiting for the person.

| What | After the restart |
|---|---|
| Tabs, panes, the brief, the chart, the attempts | As before |
| The goal | Kept. The lead was asked to go on within 20 seconds of the closing |
| Jobs | All 30 went on while Rogue Scientist was closed, and the lead was told how each of 68 stood (30 of them running) |
| The four research paths | Ended with the window. Each conversation says so. The pane says "ended without an answer" |
| Ideas | 322 before, 322 after |
| The prepared submission | Still waiting for the person, untouched |
| The Inbox | The newest 200 entries only: "1 needs you, 2 failed, 443 done" became "2 failed, 197 done" |

Two things were wrong and are changed:

- The Inbox loaded its newest 200 entries, whatever their state, so the
  one entry that waited for the person was open in the database and on no
  screen. Every open entry is loaded now, and the newest 200 of the rest
  (`Store.attention`, with a test in `tests/regressions.test.ts`).
- The lead was told "your last turn ended with it", which had ended three
  minutes before, and of its four paths only that its brief named them as
  running. It found out with commands of its own that none was at work. It
  is told now whether its own turn was cut and which of the agents it had
  asked for ended with the closing (`cutBy` and `restartNote` in
  `src/board/keep.ts`, with a test in `tests/keep.test.ts`). Read from a
  copy of that run's database as it stood while closed, it says: "Rogue
  Scientist was closed and opened again. Your last turn had ended before
  it closed. 4 of the agents you had asked for were working when it closed
  and ended with it. None of them is at work now: window-rewrite,
  basis-swap, pool-select, forward-basis."

Not seen: either change in a real run. The run that showed them was not
closed a second time for it.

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

### The checks on GitHub, December 14

Two pull requests were opened three minutes apart.

- **The check of one failed in one test of 1,435**: "a path whose turn
  Rogue Scientist stopped because the model gave nothing is asked once to
  go on, and is not ended as failed" in `tests/agent-helpers.test.ts`,
  which waited its 15 seconds for a turn to be stopped. The pull request
  had changed nothing that the test reads. The test allowed 0.6 seconds
  without a word and had the simulated search print a line every 0.9
  seconds, for 7 seconds. Rogue Scientist looks for a quiet turn once a
  second, so a look found the turn quiet only where it fell in the last 0.3
  seconds before a line. On a Mac at hand the sixth look did, after the
  fifth had missed by 29 ms. On the runner none did. The test now slows the
  search to a line every 3 seconds, so that a look falls in every gap: the
  turn is stopped 1.3 seconds into the first. The second run of the check
  passed, with the test as it had been.
- **The check of the other never ran.** GitHub found no macOS machine for
  it in 15 minutes and ended the run as failed ("The job was not acquired
  by Runner of type hosted even after multiple attempts"). Started again,
  it ended the same way, while both runs of the first pull request were
  given a machine at once in the same half hour. The pull request was
  merged on the suite as run on a Mac at hand: 1,447 pass before it was
  opened, and 1,447 pass on `main` with both merged.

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
  [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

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
  [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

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
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).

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
item in [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues).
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

### The adapter could not start a task, December 15

Found by a check with no model on Terminal-Bench 4.1
(`terminal-bench/terminal-bench-cpu-only@4.1.0`, 63 tasks that need no GPU),
on the task `terminal-bench/vllm-deepseek-streaming`:

- Harbor's own reference solution passed in 3 minutes, so the task set and
  Docker work on a Mac.
- The adapter failed before the agent started: "Rogue Scientist source is
  missing assets/roguescientist.cells.json". The file was named in the list of
  what the adapter packs for the container, and it left the repository when
  the character changed. No task could have started since then.
- The test suite passed all the while. The adapter's checks link their
  stand-in container to the source, so none of them packed the archive.

Fixed: the adapter packs `assets` whole, and two checks pack the archive and
compare the list with the source. Run again with the scripted stand-in, the
adapter installed Rogue Scientist in the Linux container and the run ended as
completed, with a reward of 0 as a stand-in earns.

A task of this set is named with its organisation in front
(`-i 'terminal-bench/NAME'`): the name alone matches nothing.

`bench/run.sh` and `bench/README.md` still name Terminal-Bench 2.0. No run
with a model has been made on 4.1.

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

## The speed of a long run

Measured on December 14, 2026 on a copy of the largest run there is (Santa
2026: 4,368 jobs in the home, 4,166 of them of the project, and a
conversation of 2,884 entries), in the real interface at 200x57 with the
scripted agent. Two cases of 20 seconds each: the Laboratory at rest once
the screen is full, and the scripted agent writing one long reply (`slow`).
The program as it was on `main` and with the change were started in turn,
three times each, on the same computer.

| What was measured | Before | With the change |
|---|---|---|
| At rest: instructions a second | 3,050 to 3,193 million | 148 to 151 million |
| At rest: share of one core (`ps`) | 24 to 28% | 4.2 to 5.5% |
| At rest: processor cycles a second | 862 to 907 million | 90 to 104 million |
| At rest: resident memory | 906 to 1,010 MB | 494 to 512 MB |
| A reply arriving: instructions a second | 14,670 to 14,793 million | 879 to 892 million |
| A reply arriving: share of one core | 78 to 79% | 22 to 28% |
| A reply arriving: processor cycles a second | 3,441 to 3,472 million | 472 to 530 million |
| A reply arriving: writes to the terminal a second | 31 to 32 | 61 |
| A reply arriving: resident memory | 1,146 to 1,200 MB | 612 to 647 MB |

That is 21 times fewer instructions at rest and 17 times fewer while a
reply arrives. The reply also arrives twice as fast. The scripted agent
writes a word every 40 ms, which is 78 sentences of its reply in 25
seconds. Before, the screen stood at sentence 39 after 25 seconds in each
of the three runs: the window kept the program so busy that the agent's
own clock ran at half its pace. With the change it stood at sentence 76 or
77.

The share of a core falls less than the work does, and the reason is the
computer and not the program. macOS runs a process that does little on its
slower cores, at a lower clock rate, where the same instructions take
several times as long. So the same window is charged 5% of a core for a
twentieth of the work. Count instructions to compare two versions, and read
the share of a core as what the person's computer is asked for.

Where the time went before, from `bun --cpu-prof` on the same copy:

- every pane that lists the jobs asked the disk about every one of the
  4,368 records at every look, several times a second, and the Board read
  the check, the score, the checker's result and the last log line of every
  job of its conversation once a second;
- at every piece of a reply the conversation was read from its first entry
  a dozen times over: its turns, its rows, its stretches, what was asked of
  sub agents, the plan, the brief, the board;
- the Board and the title bars were drawn again at each of those pieces;
- the sums of the Spent pane and the rows of the Ideas pane were made from
  the database once a second with nothing written;
- a line of plain text was measured character by character to be broken.

What is left, of the time while a reply arrives: about a quarter is the
terminal library laying out and painting a frame, about a tenth is its
Markdown taking the reply as it grows, and React's development build makes
an error object for every element it is handed (see
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues) for why the production build is not used).
None of those is Rogue Scientist's own code.

What was not measured: a real agent in a live run, a window of another
size, and the start of the program, where the two versions were too close
to tell apart (0.9 to 1.8 seconds to a full screen).

How it was measured, for the next time. Copy the home and the project
folder of a long run to a scratch place, and keep a copy of its database
to put back before every start, since a start writes to it. Start
`bun src/main.tsx` in a pseudo-terminal as `tools/shot.ts` does, with
`ROGUESCIENTIST_HOME` at the copy, `ROGUESCIENTIST_STARTUP=restore`,
`ROGUESCIENTIST_PROVIDERS=sim` and `ROGUESCIENTIST_DISCOVERY=off`. For a
reply, set the provider of the lead's row to `sim` in the copied database
and type `slow task please`. Read `proc_pid_rusage(pid, RUSAGE_INFO_V4)`
at the start and the end of the 20 seconds for `ri_instructions` and
`ri_cycles`. Put the program as it was in a second folder
(`git archive HEAD`) and start the two in turn: two system processes held
two cores throughout these runs, and only runs taken side by side compare.
