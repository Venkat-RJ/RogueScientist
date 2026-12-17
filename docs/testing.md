# Testing

How to check a change, run the automated and visual test suites, package the
Mac app, and verify work in a real run.

For the exact commands and rules, see [AGENTS.md](../AGENTS.md#commands).
Live-run evidence for fixes and open faults is recorded directly on
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues) and pull
requests rather than appended here.

## Check a clean checkout

Install [Bun](https://bun.sh) and `uv` (Python 3.11+ for research and Hugging
Face worker tests):

```sh
bun install --frozen-lockfile
bun run check
bun test tests/layers.test.ts tests/words.test.ts tests/doc-paths.test.ts
```

To verify the install, launcher, and local compute path with no model or cloud
accounts, run the [local job with no model account](compute.md#try-a-job-with-no-model-account)
from a temporary project directory and confirm it retrieves `sum.txt` with
`5050`.

The [macOS checks workflow](../.github/workflows/macos-checks.yml) runs type
checks and the full test suite on Apple Silicon for every pull request and
every push to `main`. A newer push to a pull request replaces the run before
it; on `main` each commit keeps its own run.

## Automated tests

```sh
bun run check                   # TypeScript type check
bun run test:guards             # 30 ms structural guards (layers, words, doc-paths)
bun test tests/NAME.test.ts     # targeted test file
bun run test:fast               # all non-E2E tests (94 files, compact dots output)
bun run test:e2e                # PTY end-to-end tests only
bun run test:py                 # Hugging Face and Kaggle Python worker tests via uv + pytest
bun run test:times              # full suite (compact dots; add --verbose for every line) + timing summary
```

- **Do not edit `src/` while end-to-end tests or captures run.** E2E tests
  spawn Rogue Scientist from `src/`, so half-saved edits break running tests.
- **Throwaway homes only.** Every test uses a temporary `ROGUESCIENTIST_HOME`
  and scripted stand-in providers (`src/providers/sim.ts`) or local HTTP
  fixtures. Never point tests at `~/.roguescientist`.
- **Timing history.** `bun tools/test-times.ts` records per-file runtimes in
  `.test-times/record.jsonl` (gitignored) and flags files that regress beyond
  normal run-to-run variance.

## UI previews and visual captures

To inspect panes without real model accounts or API spend:

```sh
bun run gallery                                         # UI components across states, themes, and widths
bun tools/sim-live.ts                                   # Sub agents tree with real local jobs
bun tools/sim-lines.ts                                  # Analytics page (add --attempts 100000 for scale)
bun tools/sim-ideas.ts                                  # Ideas pane
bun tools/sim-spent.ts                                  # Spent pane
bun tools/sim-prior.ts                                  # Prior work page
```

To capture PNG and text snapshots of the real TUI inside a headless PTY at
standard terminal sizes (`80x24`, `120x36`, `160x48`, `200x60`):

```sh
bun tools/shots.ts                                      # all scenarios, all sizes -> screenshots/
bun tools/shots.ts --size 80x24                         # one size
bun tools/shots.ts welcome splits                       # filter scenarios by name
```

`tools/shot.ts` drives single scripted sessions (keys, mouse clicks, drags,
wheel scrolls, resizes), renders PNGs via `tools/render_png.py` (requires
`python3 -m pip install pillow`), and waits on visible screen text rather than
fixed delays. Always inspect the generated captures for every changed size.

To check exploration-space placement against a **copy** of a real run's
database (never the live DB):

```sh
bun tools/space-check.ts --db COPY/roguescientist.db --project FOLDER --lead SESSION
```

## Live-run verification

Unit tests and simulated agents protect invariants, not real model behavior.
A new ability or real-run fault fix is only complete after a real agent proves
it in a live run:

1. Start in a fresh project folder with a fresh throwaway `ROGUESCIENTIST_HOME`
   in Ghostty (for restarts, always use `ROGUESCIENTIST_STARTUP=restore`).
2. Remember that live agent CLI commands run the pinned snapshot copied at
   window start into `$ROGUESCIENTIST_HOME/code/`: restart the window after
   checkout edits so running agents pick up the new code.
3. Read the real record, not just the screen:
   - `$ROGUESCIENTIST_HOME/roguescientist.db` (`sessions`, `items`, `events`, `attention`, `kv`)
   - `$ROGUESCIENTIST_HOME/compute/jobs/*/record.json`, `usage.json`, and `resources.json`
   - `roguescientist-score.jsonl`
   - `.roguescientist-compute/` and `.roguescientist-research/prior-work/record.jsonl`
4. Record the live-run evidence on the linked GitHub Issue or pull request
   (with no personal paths, tokens, or private transcripts), then close the
   issue.

## Package the Mac app

With Ghostty, Bun, and Xcode Command Line Tools installed:

```sh
sh tools/package-macos.sh
```

Builds a signed app bundle and DMG in `dist/macos` (pass an empty output
directory as the first argument to build beside an existing copy). Test the
packaged build against a throwaway `ROGUESCIENTIST_HOME`.
