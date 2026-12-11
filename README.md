# Rogue Scientist

[![Checks](https://github.com/Venkat-RJ/RogueScientist/actions/workflows/macos-checks.yml/badge.svg)](https://github.com/Venkat-RJ/RogueScientist/actions/workflows/macos-checks.yml)
[![Release](https://img.shields.io/github/v/release/Venkat-RJ/RogueScientist)](https://github.com/Venkat-RJ/RogueScientist/releases)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey)](#install-from-a-checkout)

Rogue Scientist is a terminal workspace for running experiments with AI models. Open a
project and choose a model to lead. It can bring in sub agents, give each a
research path and a share of compute, and combine what they find. Rogue Scientist runs
the tools and keeps the brief, attempts, scores and their evidence on a Board
beside the conversation.

This is an early macOS prototype. [Licence and notices](NOTICE.md) · [Known issues](docs/known-issues.md)

![Rogue Scientist welcome screen with simulated sessions](docs/images/welcome.png)

## Install from a checkout

On macOS, install [Bun](https://bun.sh) 1.3.14 or newer and
[Ghostty](https://ghostty.org/download) for the interactive workspace. From
the root of your checkout:

```sh
bun install --frozen-lockfile
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/roguescientist" "$HOME/.local/bin/roguescientist"
```

Put `$HOME/.local/bin` on your `PATH` if your shell does not include it.
You can also run the launcher by absolute path from any project.

Open a project with `roguescientist`. Press **F3** to choose your model, then send a
message. Rogue Scientist can use an existing Codex or Claude Code sign-in. Other
connections and their requirements are listed in the
[provider guide](docs/providers.md).

A new Rogue Scientist home starts in `allow-all`. Agents can edit files, run shell
commands and start sub agents without asking. Shell commands run with your
user account's access. [Permission modes and data sharing](docs/configuration.md#permission-modes)

## Run a local job

With `roguescientist` on your path, paste this into a shell. It uses a temporary
project and Rogue Scientist home, with model and compute discovery limited to the
example.

```sh
(
  set -eu
  demo="$(mktemp -d /tmp/roguescientist-demo.XXXXXX)"
  mkdir "$demo/project"
  cd "$demo/project"
  export ROGUESCIENTIST_HOME="$demo/home" ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off
  export ROGUESCIENTIST_LOCAL_CPU_ONLY=1

  job="$(roguescientist compute submit --runtime local --name "Sum 1 to 100" --json -- \
    /bin/sh -c 'printf "%s\n" "$((100 * 101 / 2))" > "$ROGUESCIENTIST_ARTIFACT_DIR/sum.txt"')"
  id="$(printf '%s\n' "$job" | bun -e 'console.log((await Bun.stdin.json()).id)')"
  roguescientist compute wait "$id"
  roguescientist compute artifacts "$id"
  cat ".roguescientist-compute/$id/sum.txt"
)
```

The job should complete and print `5050`. It needs no model account or
Ghostty window. [Training, remote compute and artifacts](docs/compute.md)

## Start research

In your project, open the menu with `Ctrl+G` and press `o` to switch to
Laboratory mode. Give the lead a task and tell it how success is measured.
Rogue Scientist checks that the lead wrote a brief, measured a baseline and looked at
the available compute before it starts paths.

The lead chooses which paths to start and allots their compute. Each research
path has up to one hour. A goal for the lead has a deadline when you give it
one. In the Board you can follow each scored attempt and open its record.
**Analytics** shows the attempts and gains by line of work.
[Research workflow](docs/research.md)

![A conversation with its Board: three training runs, their figures and a loss chart](docs/images/board.png)

Restarting Rogue Scientist ends the active research paths. Reopen the lead's
conversation to take up its saved goal. Timed-out remote jobs can lose
artifacts. [Known issues](docs/known-issues.md)

## What it has done

| No. | Benchmark | What it is | Rogue Scientist | Notebook |
| --- | --- | --- | --- | --- |
| 1 | ShareChat on Kaggle | Predict whether a post is watched | Top 2 among the prize winners, with 0.83678 ROC-AUC | [Open](https://www.kaggle.com/code/venkateshwarjambula/sharechat-row-only-model-follows-the-rule) |
| 2 | Squares in Squares on Kaggle | Pack squares into the smallest square | Top 10% of 3,000 teams, with 22.0771 | [Open](https://www.kaggle.com/code/venkateshwarjambula/squares-in-squares-22-0771188) |

## Find your way around

| I want to | Read |
| --- | --- |
| Use the workspace, keyboard shortcuts or headless commands | [Workspace](docs/workspace.md) |
| Choose a model or tune settings | [Providers](docs/providers.md) · [Configuration](docs/configuration.md) |
| Run experiments and check the evidence | [Research](docs/research.md) · [Compute](docs/compute.md) |
| Understand what Rogue Scientist is meant to do | [Product](docs/product.md) · [Known issues](docs/known-issues.md) |
| Work on the code | [Contributing](CONTRIBUTING.md) · [AGENTS.md](AGENTS.md) · [Architecture](docs/architecture.md) · [Extending](docs/extending.md) |
| Report a security problem | [Security](SECURITY.md) |
| Run checks, package a local Mac app or see what has been verified | [Testing](docs/testing.md) · [Benchmarks](bench/README.md) |

## Cite

If you use Rogue Scientist in your work, cite it. GitHub's "Cite this
repository" button gives the same entry in other formats.

```bibtex
@software{roguescientist,
  author  = {Reddy, Venkateshwar},
  title   = {Rogue Scientist: a laboratory for AI agents},
  year    = {2026},
  version = {0.1.0},
  url     = {https://github.com/Venkat-RJ/RogueScientist}
}
```

## Licence

[MIT](LICENSE). Other tools Rogue Scientist works with keep their own terms: see the [notice](NOTICE.md).
