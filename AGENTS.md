# For an agent picking this up

You are about to work on Rogue Scientist. This page is what you need before
your first change: what to read, the rules, how to run and check things,
and where the code is. It is written for any agent (Claude Code, Codex,
another) and for a person.

If the code and this page disagree, the code is right; fix the page in the
same change.

If a folder `internal/` is here, read `internal/README.md` first. It is the
maintainers' own record and is not part of this repository.

## Read in this order

1. [docs/philosophy.md](docs/philosophy.md): why Rogue Scientist was started,
   its core bet, and the principles every change must keep. Five minutes.
2. [docs/product.md](docs/product.md): what Rogue Scientist is, for whom, and
   how to tell whether it works. Ten minutes.
3. [CONTRIBUTING.md](CONTRIBUTING.md): what a change has to keep.
4. [docs/research.md](docs/research.md): how a research run goes, command by
   command.
5. [docs/architecture.md](docs/architecture.md): how the code fits together.
6. Open [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)
   (`gh issue list --state open`): legit open faults, research-behavior loops,
   and fixes awaiting a live run.
7. [docs/testing.md](docs/testing.md): the test files and the record of
   live checks.

Every page, by what it answers, is in the
[documentation index](docs/README.md).

## Rules

**The person's computer and accounts**

- The real `~/.roguescientist`, `~/.claude`, `~/.codex`, `~/.local/share/opencode` and
  `~/.gemini/antigravity` are read only. Report counts and shapes, never
  content. Never rewrite another agent's session files. Never extract
  tokens.
- Work in a throwaway home (`ROGUESCIENTIST_HOME=...`), as the tests and tools do.
- No new accounts, no purchases, no paid API use that was not agreed.
  Agents inside Rogue Scientist use free compute only.
- Never stop processes by name (`pkill`, `killall`). Stop only what you
  started, by its id. The person may run their own Rogue Scientist and agents
  on the same computer.
- Commit and push only when asked.

**The product**

- [docs/philosophy.md](docs/philosophy.md) is read only for agents. It may
  be edited only by Venkat, or when Venkat explicitly asks for a change.
- Rogue Scientist is the tool, the lead is the AI. Rogue Scientist states
  facts, returns results and refuses what is out of order. It gives no
  advice.
- No count, cap or default duration that ends an agent's work. The one
  exception: every research path has an hour, and Rogue Scientist ends it
  then.
- Nothing hardcoded that the model should decide from live facts: how many
  paths, which model, which machine.
- A score someone else has reached is not the goal. A goal names a number
  only when the person says to stop there.
- A redesign of a pane is shown as a mockup first and built after a yes.

**The words**

- No em dash anywhere in interface text or documents. Use a colon, a comma
  or two sentences.
- Fixed vocabulary in the interface: "Inbox", "conversations", "activity
  log", "agent", "Remove". `Ctrl+G` is the "menu", `Ctrl+P` is "commands".
  "Sub agents" and "research paths", not "helpers", on the screen.
- Plain sentences. A row says what a thing is and how it stands.

**Issues (GitHub Issues)**

- Track open work on [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues),
  not in a markdown backlog file in the repository. Do not reintroduce a
  known-issues markdown file.
- Check `gh issue list --state open` before starting work or opening an
  issue, so duplicates are not filed.
- File only legitimate, verified issues: a reproduced fault (`fault` or `bug`),
  a confirmed behavioral loop from a real run with concrete evidence, or a
  clear capability change (`idea` or `enhancement`). Never file speculative
  guesses, trivial nitpicks, or mock-only hypotheses.
- Do not close an issue when a fix only passes tests: keep it open until a
  real agent has proven it in a real run, then close it with the live-run
  evidence.
- Never put personal data, home paths, tokens, or private conversation
  contents into a GitHub issue.

## How to run it

```sh
bun install
bin/roguescientist                       # the real program, on the real home
```

A command an agent runs inside a live run (`roguescientist ideas`,
`roguescientist compute ...`) runs a copy of the code that the window made at
its start, in `$ROGUESCIENTIST_HOME/code/` (`src/core/pin.ts`). A change to the
checkout reaches running agents only when the window is started again. A
command you type yourself runs the checkout as it is. A copy holds its own
copy of `node_modules` (cloned, so it takes almost no room on APFS) and reads
nothing of the checkout: with a link, every agent command read the checkout's
folder, and under `~/Documents` with the screen locked they all waited for
hours. A copy is named by a hash of the code, of `bun.lock` and of the version
of Bun, since its packages are copied from the checkout's: `bun install` or
another Bun makes the next start take a new copy. The copy a window started on is named in
`$ROGUESCIENTIST_HOME/code/.current`, and the launcher of any other copy hands
its command to that one: an agent that runs the launcher of the copy from
before a restart, by the path in its history, runs the window's code. Where
no whole copy can be made, the window runs the checkout and says so in the
activity log (`code.unpinned`).

Agents' commands, searches and jobs on this computer run inside a fence on
macOS: they write only in their project, Rogue Scientist's home, the temporary
folders and the caches (`src/core/sandbox.ts`, the setting `sandbox`).

Without touching anything real:

```sh
ROGUESCIENTIST_HOME=/tmp/roguescientist/.home ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off bin/roguescientist
```

The simulated agent answers by keyword: `delegate @codex#amber "slow ..."`
asks for a research path, `slow` takes time, `fail` fails. See
"Helpers for writing tests" in [docs/testing.md](docs/testing.md).

## How to check a change

In this order, and stop at the first that fails.

| Step | Command | Time |
|---|---|---|
| Types | `bun run check` | seconds |
| The test file beside the change | `bun test tests/NAME.test.ts` | seconds |
| The screen, simulated | `bun tools/sim-live.ts` (the Sub agents tree with real local jobs), `bun tools/sim-lines.ts` (the Analytics page), `bun tools/sim-ideas.ts` (the Ideas pane), `bun tools/sim-spent.ts` (the Spent pane), `bun tools/sim-prior.ts` (the Prior work page), or a script for `tools/shot.ts` | a minute |
| A real agent on a real task | see below | minutes |
| Everything | `bun test`, or `bun tools/test-times.ts`, which runs the same and then says how long each file and the longest tests took, against the earlier runs on this computer | 7 to 10 minutes |

- While building, run the type check and the test file beside the change.
  Run the full suite once before a commit.
- Do not edit `src/` while the end-to-end tests or captures run: each starts
  the program from `src/` and would start whatever is half saved.
- Look at the screen at every size you changed. Read the capture; do not
  trust that it rendered.
- **A new ability is done when a real agent has used it in a real run**, not
  when its tests pass. Stop the run once what it shows about Rogue Scientist
  is in hand: the score of the study is not the point.

### A real run

A real run is watched in a visible Ghostty window (pictures need Ghostty),
in a fresh directory with a fresh `ROGUESCIENTIST_HOME`. The person answers any
sign-in prompt in that window themselves. Without a window to watch,
`tools/shot.ts` drives the program in a pseudo-terminal from a list of
steps.

A run is restarted on the same home and project folder with
`ROGUESCIENTIST_STARTUP=restore`, never from fresh.

What to read from a run, beyond the screen: the run database under the
fresh home (`roguescientist.db`), the project's `roguescientist-score.jsonl`, `.roguescientist-compute/`
for the jobs, and `.roguescientist-research/prior-work/record.jsonl` for every
search of the web and every page an agent opened.

Started through `bin/roguescientist` outside Ghostty, the interface opens a
Ghostty window of its own and the command returns at once. To drive it with
no window, start `bun src/main.tsx` as `tools/shot.ts` does.

## Where things are

| Path | What |
|---|---|
| `src/main.tsx`, `src/cli.ts` | The program's two doors: the interface, and the `roguescientist ...` commands agents and people run. `src/cli.ts` reads which command was asked for and hands it to `src/commands/` |
| `src/commands/` | The commands: `research.ts` (what agents run: `ideas`, `paths`, `path end`, `lines`, `directions`, `think`, `survey`, `spent`, `goal`), `compute.ts` (`roguescientist compute`), `score.ts` (`roguescientist score add`: one checked row of the score file, written under a lock), `status.ts`, `turn.ts` (`run` and `resume`), `keys.ts` (a login with a key), `args.ts` (the commands and their options), `help.ts`, `output.ts`, `errors.ts` |
| `src/boot.ts` | Wires the parts: session engine, compute, what Rogue Scientist says to the lead and when |
| `src/core/` | The session engine (`lab.ts`), the one stream of events and its reducer. `kept.ts` keeps what was read of a conversation, so that a long one is not read whole at every piece of a reply: read "The speed of a long run" in [docs/architecture.md](docs/architecture.md) before adding a reading of the entries to a pane. `awake.ts` keeps the computer awake while work runs and knows when it slept. `spent.ts` reads the tokens of a conversation from before sums were kept. What every other part shares sits here too, with nothing above it: `blocks.ts` (what an agent hands over in a reply: blocks, the brief, the board), `handoff.ts` (what Rogue Scientist and agents write to each other: a request for paths, a report), `format.ts` (figures, times and money in words), `prices.ts` (the list price of each model: what the Spent pane counts, and what the agent that leads reads beside each model it may give a path), `process.ts` (starting a program and its environment), `sandbox.ts` (the fence on macOS round what agents run: writes only in the project, the home, the temporary folders and the caches), `pin.ts` (the copy of the code agents' commands run), `limits.ts` (usage windows), `marks.ts` (the mark of each model's maker), `stretch.ts` (what a conversation did since a moment), `listing.ts` and `background.ts` (files a turn wrote, commands left running). `tests/layers.test.ts` holds the order: `core`, `store` and `config` import nothing above them, only the screen imports `ui/`, and no two folders import each other |
| `src/providers/` | Models. `openai.ts` holds `ModelSession`, the one tool loop every agent runs in. `chatgpt.ts`, `codex-model.ts` (with `codex-thread.ts`, which keeps a conversation as one thread of Codex), `claude-model.ts`, `grok-model.ts`, `antigravity.ts`, `openrouter.ts`, `nvidia.ts`, `google.ts`, `zai.ts`, `groq.ts`, `huggingface.ts` reach each service. `compact.ts` is the summary a model writes of the oldest part of a long conversation. `embed.ts` turns the texts of the exploration space into vectors through an explicitly configured embedding service (local endpoint or opt-in cloud provider), kept in the database. `sim.ts` is the simulated agent |
| `src/collab/` | Sub agents: starting paths from a lead's request, taking them up again after a restart, and ending them with their jobs when the goal ends (`helpers.ts`, what a path is told in `prompts.ts`), another model brought in when the best stands still (`second.ts`), what a path was asked and reported (`reports.ts`), what is left unused (`left.ts`), ideas (`ideas.ts`), what a model is told of its own drawback at research (`drawbacks.ts`), the points of the exploration space read from the record (`space.ts`) |
| `src/board/` | The record and what follows from it: the one reader of the score file (`score.ts`) and its one writer for `roguescientist score add` (`score-write.ts`), what a panel of a board reads (`panels.ts`), the order of research (`order.ts`), keeping a goal (`keep.ts`, with the goal as written and the best score in `goal.ts`, what is said of a best that stands in `stood.ts`, the settings of a plateau in `plateau.ts`), where each row came from (`provenance.ts`, its words in `provenance-text.ts`, the copies of code and results in `save-code.ts` and `save-results.ts`, the watch on new rows in `row-watch.ts`), the pace of the best score and its slow stretch (`pace.ts`), what a run has spent of time, tokens, compute and money (`spent.ts`, with the list prices in `src/core/prices.ts`), what a reply claims (`claims.ts`), the lines of work (`lines.ts`), the exploration space (`terms.ts` reads technical words, `latent.ts` finds the axes for the map, `novelty.ts` compares original attempt notes, `space.ts`: every attempt and idea placed by what it says, in basins, with its novelty and what each model explored; whether it places them by what they tried, checked against the paths' tasks, in `space-check.ts`), the score file |
| `src/compute/` | Jobs: the service, this computer, Kaggle, Colab, Hugging Face, shares (`share.ts`) |
| `src/research/` | Evidence, releases and checks for a competition result |
| `src/prior/` | Prior work: the three tools every agent has (`asked.ts`: a search, a page, a note of a source), the literature survey the lead asks for with `roguescientist survey` (`skills/literature-survey/SKILL.md`: how it is done, one file the survey is given whole; `survey.ts`: what it is told, what the lead is told at its end, and how the survey as written is read by its headings; started in `src/boot.ts`, run by `Helpers.askSurvey`), which signed-in service carries a search (`search.ts`; Claude's in `src/prior/claude-search.ts`), opening a page as text with no model (`page.ts`), and the project's record of every search, page and note, with the survey as written beside it (`store.ts`, kept in `.roguescientist-research/prior-work/`) |
| `src/discovery/` | Finds the agents signed in on the computer and their histories, and the environment the Claude command is given (`claude-env.ts`). Read only |
| `src/store/` | The database and file paths |
| `src/ui/` | Panes. `analytics-pane.tsx` is the Analytics page (its map in `kit/space-view.ts`, its zoom and the box under the pointer in `kit/space-zoom.ts`, the approaches, the figures, the cards over the map and Information yield in `kit/space-parts.ts`, how the best was reached in `kit/space-time.ts`, the charts in `kit/space-charts.ts`, Model territory in `kit/space-territory.ts`, the picture drawn by `rasterDots` in `kit/raster.ts`), `prior-pane.tsx` the Prior work page (its rows in `kit/prior.ts`), `ideas-pane.tsx` the Ideas pane under the Board (its rows in `kit/ideas.ts`), `spent-pane.tsx` the Spent pane under the sub agents (its rows in `kit/spent.ts`). `transcript.tsx` draws a conversation, with its cards (research paths, views from outside, a skill in use) in `chat-cards.tsx` and the icon of whose model an agent runs on in `agent-icon.tsx`. A request to send a file out is a row of the Inbox (`overlays/inbox.tsx`, its rows in `overlays/inbox-rows.ts`, its card in `kit/request.ts`, what waits read by `sends.ts`). The accounts for research, Kaggle and Hugging Face, are rows of Settings (`accounts.ts`). `board-text.ts` writes the board as the agent reads it. `src/ui/kit/` holds the drawing logic as plain functions with tests: `board.ts` (what every panel shares), `plot.ts`, `runs.ts`, `cells.ts` and `score-view.ts` (each kind of panel), `paths-tree.ts`, `providers.ts` (the services of the Sub agents pane, side by side), `others.ts` (the last round of ended sub agents, and the shape of the tree where none is at work), `chat.ts` (the conversation's own design: headline, new best, bars, day rule, what the cards show), `acts.ts` (what a command of an agent did to the run, in words: the rows of tools in a conversation), `attempts.ts`, `chart.tsx`, `quit.ts` (the jobs a quit is asked about, and what is said of them on the way out), `welcome-art.ts` (the name of the welcome screen), `tiles.ts` (the logos on tiles and the card icons of the welcome screen, drawn by `welcome-icons.tsx`). `home-pane.tsx` is the welcome screen, sized by `welcomeBoard` and `welcomeShape` in `status-text.ts`; its character is the picture `assets/roguescientist-mascot.png`, drawn by `mascot-picture.tsx` |
| `tests/` | One file per part; `fixture-home.ts` and `helpers.ts` build throwaway homes |
| `tools/` | `shot.ts` and `shots.ts` (captures; a step of `shot.ts` can point, click, drag or turn the wheel where the screen shows a text), `welcome-window.ts` (the welcome screen on the sample home, for its picture in real pixels), `sim-live.ts`, `sim-lines.ts` (the Analytics page; `--attempts N` adds that many attempts to the score file, to see a long run), `sim-ideas.ts` (the Ideas pane), `sim-spent.ts` (the Spent pane), `sim-prior.ts` (the Prior work page), `space-check.ts` (whether the exploration space places a real run's tries by what they tried), `gallery.tsx`, `samples.ts`, `test-times.ts` (runs the tests and says how long they took; its logic in `test-times-kit.ts`, its record of runs in `.test-times/`, which git ignores), `package-macos.sh` with `macos/` (the Mac app) |
| `bench/` | Running benchmark tasks through Rogue Scientist |
| `site/` | The public page: `index.html`, its pixel font in `fonts/` and its pictures in `images/` (the AI and compute logos in `images/logos/`). `.github/workflows/pages.yml` publishes the folder to GitHub Pages with `docs/images/run.gif` and `install.sh` beside it. To look at a change, copy `docs/images/run.gif` into `site/images/` and open `index.html`; do not commit that copy |
| `install.sh` | The one-line install the page and the README show: installs Bun if missing, clones into `~/.local/share/roguescientist`, links `roguescientist` into `~/.local/bin` and adds that folder to `PATH` in `~/.zshrc` (or `~/.bash_profile`) once. `bin/roguescientist` finds a Bun that is not on the `PATH` under `BUN_INSTALL` or `~/.bun`. Served from the page at `/install.sh` |
| `docs/images/` | The pictures the README shows. `bun tools/shots.ts` writes captures of every screen at four sizes to `screenshots/`, which git ignores: take them to look at a change. `welcome.png` is the welcome screen in real pixels on the captures' sample home: start `bun tools/welcome-window.ts` in a Ghostty window (`open -na Ghostty.app --args --font-size=15 -e "bun $PWD/tools/welcome-window.ts"`), take the window with `screencapture -l` and bring it to 2560 wide. `banner.png`, at the top of the README, the public page's `site/images/og.png`, `favicon.png`, `mascot-head.png` and `wordmark.png`, and `assets/agents/roguescientist.png` are made from `assets/roguescientist-mascot.png` and the name as `drawName` draws it; the banner adds the logos of `assets/agents` and `assets/services`. The README's diagram under "How it works" is Mermaid, drawn by GitHub from the text, so it has no picture to keep. The others are the window of a real run in Ghostty, taken with `screencapture -l` and the window's number, because a simulated agent writes no brief, so its research paths are held back and its Laboratory stays half empty: `run.gif`, under "See it work" in the README, is the whole window sped up, made with `ffmpeg` from a picture every 15 seconds (leave out any that caught the window empty); `laboratory.png` is the whole window still; `board.png` is the window without its title bar. Take them again when the look of a pane changes |

The README is the quickstart. Use the [workspace guide](docs/workspace.md)
for keys and panes, the [compute guide](docs/compute.md) for running jobs,
and [testing](docs/testing.md) for check results and packaging.

How to find the place for a change:

- Something an agent is told, or a command's answer: `src/commands/`,
  `src/collab/` (`prompts.ts`), `src/board/keep.ts`.
- Something refused out of order: `src/board/order.ts`,
  `src/compute/share.ts`, `src/compute/before-job.ts`.
- Something on the screen: the pane in `src/ui/`, its logic in
  `src/ui/kit/`. Put what can be computed in `kit/` and test it there.
- Something about one model service: its file in `src/providers/`.
