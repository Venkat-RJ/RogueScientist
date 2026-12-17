# AGENTS.md

Read [docs/philosophy.md](docs/philosophy.md) first (read only; edited only by Venkat) and evaluate design decisions against it.
If `internal/` exists, read `internal/README.md` (private, never committed).
See [docs/product.md](docs/product.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [docs/architecture.md](docs/architecture.md) as needed.

## Hard boundaries & autonomy
- Real `~/.roguescientist`, `~/.claude`, `~/.codex`, `~/.local/share/opencode`, and `~/.gemini/antigravity` are read only (never expose contents or tokens). Always use a unique throwaway home per run (`mktemp -d /tmp/rs-home.XXXXXX`).
- Free compute only unless Venkat explicitly approves a paid request. Never `pkill`/`killall` (stop only PIDs you started).
- Proceed independently on routine bugs, tests, and refactors. Ask Venkat before changing `docs/philosophy.md`, core product or lifecycle semantics, UI pane layouts (mockup first), dependencies, paid spend, or committing/pushing.
- Fixed UI vocabulary (not caught by tests): "Inbox", "conversations", "activity log", "agent", "Remove", "Sub agents", "research paths"; `Ctrl+G` = "menu", `Ctrl+P` = "commands".

## Verification & evidence
- Add a regression test for confirmed bugs; never weaken tests or benchmarks to make a change pass.
- Distinguish static checks, unit tests, simulation (`sim`), and live runs. Passing mocks or `sim` does not prove live correctness; state what was verified and what remains unproven.
- Keep measured numbers separate from estimates, and distinguish wall-clock time, aggregate compute time, and estimated work.

## GitHub Issues & Project #2 (`Rogue Scientist`)
- Check `gh issue list --state open` before bug or feature work; never create a markdown backlog file.
- File only verified issues using `.github/ISSUE_TEMPLATE/` with existing label, active milestone, assignee, and Project #2 `Status`/`Priority`. Never include personal data, home paths, session IDs, or tokens.
- Use `Refs #N` and `Awaiting Live Run` when code lands; close (`Fixes #N`) only after a live run proves it.

## Non-obvious gotchas
- Live agent CLI commands run a pinned snapshot in `$ROGUESCIENTIST_HOME/code/` (`src/core/pin.ts`); restart with `ROGUESCIENTIST_STARTUP=restore` for checkout edits to reach running agents.
- On macOS, agent writes are fenced (`src/core/sandbox.ts`).
- Do not edit `src/` while E2E tests or captures run (they spawn `src/` live).
- Live-run evidence lives in `roguescientist.db`, `roguescientist-score.jsonl`, `$ROGUESCIENTIST_HOME/compute/jobs/*/record.json` & `usage.json`, `$ROGUESCIENTIST_HOME/compute/resources.json`, `.roguescientist-compute/`, and `.roguescientist-research/prior-work/record.jsonl`.

## Commands
- Sim run: `ROGUESCIENTIST_HOME=$(mktemp -d /tmp/rs-sim.XXXXXX) ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off bin/roguescientist`
- Fast guards (run first): `bun run check && bun test tests/layers.test.ts tests/words.test.ts tests/doc-paths.test.ts`
- Targeted tests: `bun test tests/NAME.test.ts` / `pytest tests/hf-job_test.py`
- UI captures: `bun tools/sim-*.ts` or `bun tools/shot.ts` (inspect every changed size)
- Full suite (before commit): `bun tools/test-times.ts`
