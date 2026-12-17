# Contributing

How to contribute to Rogue Scientist, whether you are a person or a coding
agent.

## Before you start

1. Read [docs/philosophy.md](docs/philosophy.md) first (maintained by Venkat;
   read only for agents).
2. Read [AGENTS.md](AGENTS.md) for boundaries, gotchas, and commands.
3. Check open [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)
   (`gh issue list --state open`) and Project #2 (`Rogue Scientist`) before
   starting bug or feature work.

## Setup

On macOS with [Bun](https://bun.sh) 1.3.14+ and `uv` (Python 3.11+):

```sh
bun install --frozen-lockfile
bin/roguescientist --version
```

Always work in a unique throwaway home, never `~/.roguescientist`:

```sh
ROGUESCIENTIST_HOME=$(mktemp -d /tmp/rs-sim.XXXXXX) ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off bin/roguescientist
```

## Verification

Run in order and stop at the first failure:

1. **Types and fast guards:** `bun run check && bun test tests/layers.test.ts tests/words.test.ts tests/doc-paths.test.ts`
2. **Targeted tests:** `bun test tests/NAME.test.ts` (and `pytest tests/hf-job_test.py` for Python worker changes)
3. **UI captures (when UI changes):** `bun tools/sim-*.ts` or `bun tools/shot.ts` (requires `python3 -m pip install pillow`; inspect captures at every changed size)
4. **Full suite (before opening a PR):** `bun tools/test-times.ts` (do not edit `src/` while running)

A new ability or real-run fault fix is complete only once proven by a real
agent in a live run, not when unit tests pass. State clearly in the PR what
was verified live versus only held by tests or simulation.

## What every change must keep

- **Facts, never advice:** Rogue Scientist returns results, measurements, and
  refusals of what is out of order; scientific judgment stays with the models.
- **No arbitrary caps or hardcoded model choices:** No cap ends work except
  the 1-hour research path budget; nothing hardcodes path counts, preferred
  models, or machines.
- **Free compute and read-only external histories:** Never add unapproved paid
  requests or modify another agent's session files.
- **Words and UI:** Plain sentences, no em dashes (`tests/words.test.ts`),
  fixed UI vocabulary (`AGENTS.md`), and a mockup approved before any pane
  redesign.

## Pull requests, branches, and commits

- Work on a focused branch (`fix/short-name`, `add/short-name`, `docs/short-name`).
  One fault or capability per pull request.
- Commit headline: starts with a verb, at most 72 characters; body explains
  why and what was observed. Include `Co-Authored-By:` for AI-authored code.
- Link issues with `Refs #N` while `Awaiting Live Run`; close with `Fixes #N`
  only after live-run verification.
- Keep docs in sync with code changes, and fill in
  [.github/pull_request_template.md](.github/pull_request_template.md).
- Pull requests are squash-merged into `main` after macOS CI checks pass.

## Privacy and security

- Never commit keys, tokens, `.env` files, personal usernames, local home
  paths, session IDs, or private transcripts in code, tests, captures, or
  GitHub issues/PRs.
- Report security issues privately via [SECURITY.md](SECURITY.md), not in a
  public issue.

## Licence

MIT ([LICENSE](LICENSE)).
