# Architecture

How Rogue Scientist's codebase is organized, how its subsystems interact, and
the structural invariants that hold across changes. For mission and principles,
see [philosophy.md](philosophy.md).

## Module layout and layer rules

Layer boundaries are enforced by `tests/layers.test.ts` (`tools/layers.ts`):
- **Base (`src/core/`, `src/store/`, `src/config/`)** imports nothing above it.
- **Middle (`src/providers/`, `src/board/`, `src/collab/`, `src/compute/`, `src/research/`, `src/prior/`, `src/discovery/`, `src/commands/`)** has no mutual circular imports between folders.
- **Top (`src/ui/`, `src/workspace/`, root entrypoints)** is the only layer allowed to import `src/ui/`.

```text
src/
  main.tsx, cli.ts, boot.ts     entrypoints (TUI, CLI) and wiring
  core/                         session engine (lab.ts), AgentEvent stream & reducer (reduce.ts),
                                limits, prices, sandbox, code pinning (pin.ts), handoff types, kept.ts
  store/                        SQLite persistence (bun:sqlite): sessions, items, events, attention, kv
  config/                       YAML schema, validation, atomic updates
  providers/                    model adapters: openai.ts (shared tool loop), tools.ts, cli-reply.ts,
                                compact.ts, codex-model.ts, codex-thread.ts, claude-model.ts,
                                antigravity.ts, grok-model.ts, openrouter.ts, hosted APIs, embed.ts, sim.ts
  discovery/                    read-only indexers for other local agents' session files
  board/                        score reader/writer (score.ts, score-write.ts), goal keeping (keep.ts,
                                goal.ts, stood.ts, plateau.ts, pace.ts), order.ts, memory.ts, judge.ts,
                                provenance.ts, spent.ts, lines.ts, exploration space (terms.ts, latent.ts,
                                novelty.ts, space.ts, space-check.ts)
  collab/                       sub agents & research paths (helpers.ts, prompts.ts), ideas.ts, reports.ts,
                                directions.ts, left.ts, second.ts, space.ts, runner.ts
  compute/                      detached job workers (worker.ts), service.ts, shares (share.ts),
                                local.ts, kaggle.ts, colab.ts, hf.ts (+ Python workers)
  research/                     competition inputs, evidence verification, release staging
  prior/                        web search, page reader, source notes, literature survey (src/prior/store.ts)
  commands/                     roguescientist CLI subcommands (research.ts, compute.ts, score.ts, args.ts)
  workspace/                    tabs and binary-tree pane layout (pure functions + SQLite persistence)
  ui/                           OpenTUI + React panes, overlays, and pure tested helpers in src/ui/kit/
bin/roguescientist              launcher: starts Bun in Rogue Scientist's own directory
tools/                          PTY screenshot captures, UI sims, layers check, test timing
tests/                          unit, adapter, UI kit, CLI, and E2E tests (with throwaway fixture homes)
```

## Core runtime model

### One event stream and provider capabilities
Every provider adapter translates its native wire format into `AgentEvent`
(`src/core/types.ts`). `reduceItems` (`src/core/reduce.ts`) folds that stream
into transcript items. Providers declare `Capabilities` (resume, cancel,
permissions, models, switchModel, usage, cost, streaming) so the UI adapts
without provider-specific assumptions.

For HTTP endpoints and signed-in Codex/Claude CLIs, Rogue Scientist owns the
tool loop (`ModelSession` in `src/providers/openai.ts`, tools in
`src/providers/tools.ts`): it sends conversation history and tool schemas,
executes requested tools locally under permission and sandbox rules, persists
results, and sends the next request. Codex runs as one server thread per
conversation (`src/providers/codex-thread.ts`) and Claude sends stable cached
prefix parts (`src/providers/claude-model.ts`) for prompt-cache reuse.
Antigravity (`src/providers/antigravity.ts`) runs its own tools over ACP and
reports tool events and permission prompts back to Rogue Scientist. Long
conversations are summarized before truncation via `src/providers/compact.ts`.

### Sessions, panes, processes, and multi-window safety
- A **session** is a SQLite row plus transcript items, independent of panes.
- A **pane** is a layout leaf showing a session, board, terminal, diff, or view.
- An **agent process** attaches lazily on the first prompt and stops when the
  session is terminated or the window exits.

Multiple processes (two windows, `roguescientist run`, `roguescientist status`)
safely share one SQLite database using per-process owner marks, OS file locks
(`roguescientist.db.<mark>.lock`) to distinguish active turns from crashes, and
monotonic item sequence numbers.

### Provenance and usage limits
Every persisted row carries a `source`: `user`, `agent`, `tool`,
`roguescientist`, `collab`, or `native-history`. Model claims (`turn.completed`)
are never merged with tool observations or independent judge verdicts.

Usage allowances (`src/core/limits.ts`) record only what providers explicitly
report (Codex 5h/weekly windows, Claude rate-limit events, Antigravity `agy
usage` windows per model group). Providers at an active limit are excluded from
new paths until their reset time passes; the status bar shows the in-focus
agent's windows alongside any urgent reached limit (`allowancesSaid` in
`src/ui/status-text.ts`).

### Attention and external terminal signals
`Lab.raise()` creates Inbox items for permissions, questions, failures, limit
stops, unconfirmed judge verdicts, and background completions. `src/ui/outside.ts`
mirrors status into the terminal title, OSC 7501 program status, and desktop
notifications when the terminal is unfocused.

## Research orchestration and the exploration space

### Sub agents and research paths
In Laboratory mode, the lead requests parallel research paths (`path="NAME"`),
gated only by structural preconditions in
`src/board/order.ts` (brief, measured baseline).
`src/collab/helpers.ts` manages path lifecycle:
- Each path gets its own conversation, compute share (`src/compute/share.ts`),
  and a 60-minute budget (or less if requested by the lead).
- Paths announce ideas (`src/collab/ideas.ts`), report into the record
  (`src/collab/reports.ts`) without waking the lead on every update, and
  continue while the goal is open.
- On window exit, active paths pause (`path:paused`) and resume on restart
  (`Helpers.resume` in `src/boot.ts`) with remaining active minutes preserved.
- A compute manager (`src/collab/manager.ts`) is one more conversation beside
  the paths. It gives machines to work that is ready: its turns begin with
  what a path asks for (`compute ask`), and it answers for that piece of work
  and its length (`compute allot --minutes`). It is told nothing when a path
  starts or ends. A path runs no more jobs on this computer at once than the
  cores it was given (`localRoom` in `src/compute/share.ts`); one more is
  refused, and a batch starts what fits. The lead hears none of that. It is
  not listed among the sub agents, and it writes no prose: its commands are
  its record.
- Lead turns wake on actionable events: path end/failure, real
  score gains, or score standstills (`src/board/keep.ts`, `src/board/pace.ts`,
  `src/board/stood.ts`). At standstills, Rogue Scientist can consult thinker
  models (`src/collab/second.ts`) and keep their directions in
  `src/collab/directions.ts`.

### The exploration space
`src/collab/space.ts` collects every attempt from `roguescientist-score.jsonl`
and every announced idea, ordered chronologically via observed ledger times
(`heldToFileOrder`). `src/board/space.ts` computes the space locally by default:
- **Placement:** Technical tokens, negations, adjacent pairs, and parameters
  (`src/board/terms.ts`) scored with TF-IDF, blended with local LSA
  (`src/board/latent.ts`) for 16 to 4,000 distinct texts, and landmark scaling
  above 220 texts.
- **Opt-in embeddings:** Optional remote or local OpenAI-compatible/Google/NVIDIA
  embeddings (`src/providers/embed.ts`) only when explicitly configured; vectors
  are cached in SQLite and credentials are stripped from agent `toolEnv`.
- **Grouping & novelty:** Average-linkage clustering groups path ideas and
  attempts into **approaches**, keeping lead merges and `origin: "outside"` rows
  distinct (`src/ui/kit/space-parts.ts`). `src/board/novelty.ts` scores each
  original attempt note against earlier attempts by cosine distance.
- **Verification:** `src/board/space-check.ts` (`tools/space-check.ts`) checks
  placement accuracy directly against real run records.

## Compute, Board, and Prior work

- **Compute (`src/compute/`):** `ComputeService` tracks job records and usage in
  `$ROGUESCIENTIST_HOME/compute/jobs/<id>/` (`record.json`, `usage.json`) and
  artifacts/logs in `.roguescientist-compute/<id>/`. Detached workers
  (`src/compute/worker.ts`) outlive the TUI across local Mac, Kaggle
  (`kaggle-job.py`), Google Colab (`colab-worker.py`), and Hugging Face
  (`hf-job.py`). Shares (`src/compute/share.ts`) and pre-flight checks
  (`src/compute/before-job.ts`) enforce machine allotments.
- **Board (`src/board/`):** `src/board/score.ts` is the single score reader
  (supporting retractions, `origin: "outside"`, noise thresholds, and judge
  disproofs); `src/board/score-write.ts` handles locked appends for
  `roguescientist score add`. `src/board/feed.ts` tails growing files for live
  charts, and `src/board/judge.ts` binds judge verdicts to file hashes.
- **Prior work (`src/prior/`):** `search_web`, `open_page`, and `note_source`
  record all web searches, fetched pages, and citations in
  `.roguescientist-research/prior-work/record.jsonl`, shared across the lead,
  paths, and optional literature surveys (`src/prior/survey.ts`).

## UI and performance for long runs

Rogue Scientist renders with OpenTUI + React (`src/ui/`), keeping pure
formatting, layout, chart rasterization (`src/ui/kit/raster.ts`,
`src/ui/kit/chart.tsx`), and analytics view logic inside `src/ui/kit/` for fast
unit testing.

Three mechanisms keep CPU overhead low on multi-hour runs:
1. **Incremental conversation folds (`src/core/kept.ts`):** `keptFor` and
   `keptFold` memoize derived rows over immutable transcript items, recomputing
   only from the first changed index.
2. **Stamp-based reads:** Panes re-read SQLite or job directories only when
   `Store.stamp()`, `jobsVersion` (`src/compute/service.ts`), or folder mtimes
   advance.
3. **Throttled side panes:** The active conversation streams every token while
   the Board and title bars update at most 4 times per second
   (`useTopicAtMost` in `src/ui/context.tsx`).

## Security posture

- **Read-only local histories:** Other agents' session files are never modified.
- **Credentials:** Config rejects inline API keys (env vars or OS keychain only);
  custom embedding credentials are stripped from agent `toolEnv`.
- **Permission modes:** `allow-all` (default, logged), `ask`, `accept-edits`,
  and `read-only` (strict denial policy). User questions are never auto-answered.
- **Filesystem write fence (`src/core/sandbox.ts`):** On macOS, agent commands,
  searches, and local jobs run under `sandbox-exec`, restricting writes to the
  project directory, Rogue Scientist home, temp folders, and package caches.
- **Pinned runtime code (`src/core/pin.ts`):** Live agent CLI calls run an
  APFS-cloned snapshot in `$ROGUESCIENTIST_HOME/code/` so checkout edits do not
  destabilize active agents.
- **Launcher isolation:** `bin/roguescientist` runs Bun inside Rogue Scientist's
  own install directory, ignoring untrusted project `.env` or `bunfig.toml`.
- **Network safety:** `open_page` allows only public `http`/`https` URLs and
  refuses loopback/private-network literals and redirects.
