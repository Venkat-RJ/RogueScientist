# AGENTS.md

Instructions for any coding agent (or person) working on Rogue Scientist.
Keep this file short and high-signal. If the code and this page disagree, the
code is right; fix this page in the same change.

If `internal/` is present, read `internal/README.md` first. It is the
maintainers' private record and is never committed to this repository.

## Start here

1. [docs/philosophy.md](docs/philosophy.md): the mission, core bet, and
   non-negotiable principles (read only for agents; 1 minute).
2. [docs/product.md](docs/product.md): what Rogue Scientist is and how to
   measure whether it works.
3. [CONTRIBUTING.md](CONTRIBUTING.md): change rules, commit format, and
   privacy boundaries.
4. Open [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)
   (`gh issue list --state open`): legit open faults, ideas, and fixes
   awaiting a live run.
5. Reference as needed: [docs/architecture.md](docs/architecture.md),
   [docs/research.md](docs/research.md), [docs/compute.md](docs/compute.md),
   [docs/workspace.md](docs/workspace.md), [docs/testing.md](docs/testing.md),
   and [docs/README.md](docs/README.md).

## The recursive improvement loop

Rogue Scientist improves itself through real runs. Follow this closed loop so
each cycle makes the system stronger without drifting:

1. **Read the live run record**, not guesses: inspect `roguescientist.db`,
   `roguescientist-score.jsonl`, `$ROGUESCIENTIST_HOME/compute/jobs/*/record.json`
   and `usage.json`, `$ROGUESCIENTIST_HOME/compute/resources.json`,
   `.roguescientist-compute/`, and `.roguescientist-research/prior-work/record.jsonl`.
2. **Diagnose the root cause**, not the surface symptom.
3. **Check against [docs/philosophy.md](docs/philosophy.md)**: reject any fix
   that introduces advice, hardcoded scientific judgment, arbitrary caps, or
   hidden heuristics.
4. **Trace second-order after-effects and layer boundaries** before editing:
   what breaks on restart, on rate limits, on concurrent paths, or on paid
   compute? Check `tests/layers.test.ts` rules.
5. **Prefer structural fixes over prompt bloat**: fix tools, schemas, state
   machines, or surfaced facts first. Frontier models are smart; if you must
   touch prompt text, tighten or remove redundant text in the same change.
6. **Build the minimal change + failing-first regression test**, run the check
   ladder below, and **verify in a real run** before closing the GitHub Issue.

### Autonomy vs asking Venkat

- **Proceed directly**: reproduced bugs, wire/schema coercion faults, layer or
  doc drift, test gaps, performance regressions, and surfacing existing record
  facts cleanly.
- **Ask Venkat first**: editing [docs/philosophy.md](docs/philosophy.md)
  (read only for agents), changing core product or lifecycle semantics,
  redesigning any UI pane (show a mockup first), adding dependencies or paid
  requests, and committing or pushing.

## Rules

**The person's computer and accounts**

- Real `~/.roguescientist`, `~/.claude`, `~/.codex`, `~/.local/share/opencode`,
  and `~/.gemini/antigravity` are **read only**. Report counts and shapes,
  never private contents or tokens. Never rewrite another agent's sessions.
- Work in a throwaway home (`ROGUESCIENTIST_HOME=/tmp/...`), never the real one.
- Free compute only. No new accounts, no purchases, no unagreed paid API use.
- Never kill processes by name (`pkill`, `killall`). Stop only PIDs you started.
- Commit and push only when asked.

**The product and its words**

- [docs/philosophy.md](docs/philosophy.md) is read only for agents.
- Rogue Scientist states facts, returns results, and refuses what is out of
  order. It gives no advice.
- No count, cap, or default duration ends an agent's work, except the 1-hour
  research path budget.
- Hardcode nothing a model should decide from live facts (path count, model,
  machine). A score someone else reached is never the goal unless the person
  names it.
- No em dash anywhere in UI text, code comments read by users, or docs (checked
  by `tests/words.test.ts`). Use a colon, a comma, or two sentences.
- Fixed UI vocabulary: "Inbox", "conversations", "activity log", "agent",
  "Remove", "Sub agents", "research paths". `Ctrl+G` is "menu", `Ctrl+P` is
  "commands".

**GitHub Issues**

- Track all open work on [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)
  using existing labels (`fault`/`bug`, `idea`/`enhancement`). Never
  reintroduce a markdown known-issues backlog file in the repository.
- Check `gh issue list --state open` first to avoid duplicates.
- File only legitimate, verified issues (reproduced faults, confirmed real-run
  behavioral loops with evidence, or clear capability ideas). Never file
  speculative guesses, nitpicks, or mock-only hypotheses.
- Do not close an issue when a fix only passes tests: keep it open until a real
  agent proves it in a real run, then close it with the live-run evidence.
- Never put personal data, home paths, tokens, or private transcripts in issues.

## How to run and check

```sh
bun install
bin/roguescientist                       # real app on real home (opens Ghostty)
ROGUESCIENTIST_HOME=/tmp/rs-sim ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off bin/roguescientist
```

- **Pinned runtime copy (`src/core/pin.ts`)**: agent CLI commands in a live run
  execute a snapshot copied at window start into `$ROGUESCIENTIST_HOME/code/`.
  Checkout edits reach running agents only after restarting the window
  (`ROGUESCIENTIST_STARTUP=restore`, never fresh).
- **macOS write fence (`src/core/sandbox.ts`)**: agent commands, searches, and
  local jobs write only in the project, Rogue Scientist home, temp dirs, and
  caches.
- **Headless / PTY**: run `bun src/main.tsx` (or `tools/shot.ts`) when no
  Ghostty window is needed.

### Check ladder (stop at first failure)

| Step | Command | When |
|---|---|---|
| 1. Types + fast guards | `bun run check && bun test tests/layers.test.ts tests/words.test.ts tests/doc-paths.test.ts` | Always (seconds) |
| 2. Targeted tests | `bun test tests/NAME.test.ts` (and `pytest tests/hf-job_test.py` for Python) | Every edit |
| 3. Simulated UI | `bun tools/sim-live.ts`, `sim-lines.ts`, `sim-ideas.ts`, `sim-spent.ts`, `sim-prior.ts`, or `tools/shot.ts` | Any UI change (read captures at every changed size) |
| 4. Full suite | `bun tools/test-times.ts` (or `bun test`) | Once before commit (7 to 10 min; do not edit `src/` while running) |
| 5. Live run | Fresh project + fresh `ROGUESCIENTIST_HOME`, watched in Ghostty | Required before calling any new ability or fix done |

## Codebase map

Architecture boundaries are enforced by `tests/layers.test.ts` (`tools/layers.ts`):
`core/`, `store/`, and `config/` import nothing above them; only `ui/`,
`workspace/`, and root entrypoints import `ui/`; no two folders import each other.

| Path | Role |
|---|---|
| `src/main.tsx`, `src/cli.ts`, `src/boot.ts` | Entrypoints (TUI, CLI) and wiring |
| `src/core/` | Session engine (`lab.ts`), event stream/reducer, limits, prices, sandbox, code pinning, handoff types |
| `src/store/`, `src/config/` | SQLite store (`bun:sqlite`) and YAML config schema |
| `src/providers/` | Model adapters (`openai.ts` tool loop, `tools.ts`, `cli-reply.ts`, `claude-model.ts`, `codex-model.ts`, `antigravity.ts`, hosted APIs, `compact.ts`, `embed.ts`, `sim.ts`) |
| `src/collab/` | Research paths lifecycle (`helpers.ts`, `prompts.ts`), ideas, reports, directions, second opinions, exploration-space collector |
| `src/board/` | Score reader/writer (`score.ts`, `score-write.ts`), goal keeping (`keep.ts`, `goal.ts`, `stood.ts`, `plateau.ts`, `pace.ts`), provenance, order gates, exploration space (`space.ts`, `terms.ts`, `latent.ts`, `novelty.ts`, `lines.ts`), spend |
| `src/compute/` | Compute service, detached workers, shares (`share.ts`), local, Kaggle, Colab, Hugging Face (`hf-job.py`) |
| `src/research/`, `src/prior/` | Competition evidence/verification and web search / page reader / literature survey |
| `src/discovery/` | Read-only indexers for other local agents' histories |
| `src/ui/`, `src/ui/kit/` | OpenTUI panes and pure, unit-tested view/chart/layout helpers (`kit/`) |
| `src/commands/` | `roguescientist` CLI subcommands (`research.ts`, `compute.ts`, `score.ts`, `args.ts`, `help.ts`) |
| `tests/`, `tools/`, `bench/`, `site/` | Tests, capture/sim/layer tools, Harbor benchmark adapter, GitHub Pages site (`docs/images/` holds README visuals) |

**Quick routing:**
- Agent instructions or command output: `src/commands/`, `src/collab/prompts.ts`, `src/board/keep.ts`
- Order or share refusals: `src/board/order.ts`, `src/compute/share.ts`, `src/compute/before-job.ts`
- Screen behavior: pane in `src/ui/`, pure logic + tests in `src/ui/kit/`
- Provider-specific quirks: `src/providers/`
