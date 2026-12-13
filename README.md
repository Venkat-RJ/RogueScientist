# Rogue Scientist

**An AI research lab running LLMs, CPUs, and GPUs across providers at once.**

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey)](#install)

Most research with AI runs one model on one computer: Codex runs only GPT,
Claude Code runs only Claude, and the machine sits mostly idle. Rogue
Scientist puts every model and every computer you have on one problem at
once.

Open a project, choose a model, and say what you want in one sentence. That
model leads the research. It brings in models of other providers as sub
agents (GPT, Claude, Gemini, Grok and free models), gives each a research
path of its own, and runs their experiments side by side on this Mac,
Kaggle, Google Colab and Hugging Face. It keeps what works and combines what
the paths find. You watch all of it on one screen.

![A real run in Laboratory mode, sped up: the lead's conversation on the left, the machines and the research paths at work in the middle, and on the right the Board with the brief, the score by attempt and the attempts](docs/images/run.gif)

*Ninety minutes of a real run on a Kaggle competition, ten hours in, shown
in fourteen seconds: Claude leads, research paths start and end side by
side, and models of eight services are brought in.*

| Worked | Experiments | Services brought in | Paid for compute |
| :---: | :---: | :---: | :---: |
| **11 h 57 m** | **955** | **8** | **$4.49** |

This is an early macOS prototype.
[Known issues](docs/known-issues.md) · [Licence and notices](NOTICE.md)

## What you get

- **Every provider at once.** The model you choose leads. It brings in models of other providers as sub agents, each on a research path of its own.
- **Every computer at once.** This Mac, Kaggle, Google Colab and Hugging Face side by side. The lead allots each path its share.
- **A Board beside the conversation.** The brief, every scored attempt, the charts and the evidence behind each result.
- **Prior work first.** A literature survey is written before the first research paths start, and every agent can search the web.
- **Nothing hidden.** What each agent does, what a run has spent, and one Inbox for anything that needs you.

<p align="center"><img src="docs/images/paths.gif" width="640" alt="The sub agents of a real run, sped up: the services brought in, and three research paths at work side by side with their experiments and their share of compute"></p>

*The sub agents of the same run: the services brought in, and research paths
at work side by side, each with its experiments and its share of compute.*

## What it has done

| No. | Benchmark | What it is | Rogue Scientist | Notebook |
| --- | --- | --- | --- | --- |
| 1 | ShareChat on Kaggle | Predict whether a post is watched | Top 2 among the prize winners, with 0.83678 ROC-AUC | [Open](https://www.kaggle.com/code/venkateshwarjambula/sharechat-row-only-model-follows-the-rule) |
| 2 | Squares in Squares on Kaggle | Pack squares into the smallest square | Top 10% of 3,000 teams, with 22.0771 | [Open](https://www.kaggle.com/code/venkateshwarjambula/squares-in-squares-22-0771188) |

## Install

You need macOS, [Bun](https://bun.sh) 1.3.14 or newer, and
[Ghostty](https://ghostty.org/download) for the interactive workspace. From
the root of your checkout:

```sh
bun install --frozen-lockfile
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/roguescientist" "$HOME/.local/bin/roguescientist"
```

Put `$HOME/.local/bin` on your `PATH` if your shell does not include it.
You can also run the launcher by absolute path from any project.

## Start

1. Open a project with `roguescientist`.
2. Press **F3** to choose your model.
3. Send a message.

![Rogue Scientist welcome screen: the character and the name, the message box, the cards of mode, agents, folder and compute, the recent conversations and the keys](docs/images/welcome.png)

Rogue Scientist can use an existing Codex or Claude Code sign-in. Other
connections and what each needs are in the
[provider guide](docs/providers.md).

> **Before you start.** A new Rogue Scientist home starts in `allow-all`.
> Agents can edit files, run shell commands and start sub agents without
> asking. Shell commands run with your user account's access.
> [Permission modes and data sharing](docs/configuration.md#permission-modes)

## Start research

1. In your project, open the menu with `Ctrl+G` and press `o` to switch to
   Laboratory mode.
2. Give the lead a task and tell it how success is measured.
3. Watch. Rogue Scientist checks that the lead wrote a brief, measured a
   baseline and looked at the available compute before it starts paths.

What to know while it runs:

- The lead chooses which paths to start and allots their compute.
- Each research path has up to one hour.
- A goal for the lead has a deadline when you give it one.
- Restarting Rogue Scientist ends the active research paths. Reopen the
  lead's conversation to take up its saved goal.
- Timed-out remote jobs can lose artifacts.
  [Known issues](docs/known-issues.md)

Where to look:

| Place | What it shows |
| --- | --- |
| **Board** | Each scored attempt. Open one to see its record |
| **Analytics** | The attempts and gains by line of work |
| **Prior work** | The literature survey written before the first paths started: what is established, the lines of work with their works, and what is open |

<p align="center"><img src="docs/images/run-board.png" width="560" alt="The Board of a real run on a Kaggle competition: the brief, the best score falling attempt by attempt, and the newest attempts with what each gave"></p>

[Research workflow](docs/research.md)

## Run a local job

This runs one job on this computer. It needs no model account and no
Ghostty window. With `roguescientist` on your path, paste it into a shell.
It uses a temporary project and Rogue Scientist home, with model and compute
discovery limited to the example.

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

The job should complete and print `5050`.
[Training, remote compute and artifacts](docs/compute.md)

## Documentation

Everything, by what you want to do, is in the
[documentation index](docs/README.md).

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
  author  = {Jambula, Venkateshwar Reddy},
  title   = {Rogue Scientist: an AI research lab running LLMs, CPUs, and GPUs across providers at once},
  year    = {2026},
  version = {0.1.0},
  url     = {https://github.com/Venkat-RJ/RogueScientist}
}
```

## Licence

[MIT](LICENSE). Other tools Rogue Scientist works with keep their own terms: see the [notice](NOTICE.md).
