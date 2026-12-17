<p align="center">
  <img src="docs/images/banner.png" width="100%" alt="Rogue Scientist: a scientist in goggles wired to an LLM, a CPU and a GPU, beside the name. An AI research lab running LLMs, CPUs, and GPUs across providers at once. GPT, Claude, Gemini, Grok and free models, on a Mac, Kaggle, Colab and Hugging Face.">
</p>

<p align="center">
  <a href="https://venkat-rj.github.io/RogueScientist/"><img src="https://img.shields.io/badge/site-Rogue%20Scientist-E9B47B?style=flat-square" alt="Website: Rogue Scientist"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-E9B47B?style=flat-square" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/platform-macOS-A4A097?style=flat-square&logo=apple&logoColor=white" alt="Platform: macOS">
  <a href="https://ghostty.org"><img src="https://img.shields.io/badge/terminal-Ghostty-83C5C8?style=flat-square&logo=ghostty&logoColor=white" alt="Runs in Ghostty"></a>
  <a href="#results"><img src="https://img.shields.io/badge/Kaggle-top%202%20prize%20winners-20BEFF?style=flat-square&logo=kaggle&logoColor=white" alt="Kaggle: top 2 among the prize winners"></a>
</p>

Most research with AI is one model on one computer, trying one idea at a
time. **Rogue Scientist runs every model and every computer you have on the
same problem at once.**

You open a project, choose a model and say what you want in one sentence.
That model becomes the lead. It brings in GPT, Claude, Gemini, Grok and free
models as sub agents, runs their experiments side by side on your Mac,
Kaggle, Google Colab and Hugging Face, and keeps score of what works. You
watch all of it in one terminal window.

It is made for research toward a number: a Kaggle competition, a model to
train, a packing problem, a scientific question with a measure.

![The welcome screen of Rogue Scientist: the character and the name, the message box, the cards of mode, agents, folder and compute, the recent conversations and the keys](docs/images/welcome.png)

## How it works

```mermaid
%%{init: {"theme": "neutral", "flowchart": {"curve": "basis", "nodeSpacing": 14, "rankSpacing": 46}}}%%
flowchart LR
    you(["<b>You</b><br/>one sentence"])
    lead["<b>Lead</b><br/>brief and baseline"]
    gpt("GPT path")
    claude("Claude path")
    gemini("Gemini path")
    more("Grok path")
    compute[["<b>Compute</b><br/>Mac · Kaggle<br/>Colab · Hugging Face"]]
    board[("<b>Board</b><br/>every attempt scored")]

    you --> lead
    lead --> gpt & claude & gemini & more
    gpt & claude & gemini & more --> compute
    compute --> board
    board -. "keeps what works" .-> lead

    classDef key stroke-width:2px
    class lead,board key
```

The lead plans and keeps score. Each sub agent explores a research path of
its own for an hour, on the share of compute the lead gives it. Every attempt
lands on the Board with its evidence, the Analytics page maps the exploration
space across approaches and models, and the lead builds on what works.

## See it work

![A real run in Laboratory mode, sped up: the lead's conversation on the left, the machines and the research paths at work in the middle, and on the right the Board with the brief, the score by attempt and the attempts](docs/images/run.gif)

<p align="center"><em>A real run on a Kaggle competition, sped up: 90 minutes of work in 14 seconds.</em></p>

## Install

You need a Mac, git, the [Ghostty](https://ghostty.org/download) terminal, and
a Codex, Claude Code, or Antigravity sign-in (or [another provider](docs/providers.md)).

```bash
curl -fsSL https://venkat-rj.github.io/RogueScientist/install.sh | bash
```

The script installs [Bun](https://bun.sh) if it is missing, puts a copy in
`~/.local/share/roguescientist`, links `roguescientist` into `~/.local/bin`
and adds that folder to your `PATH`. Open a new terminal and run
`roguescientist`. Run the script again to update.

By hand, with Bun installed:

```bash
git clone https://github.com/Venkat-RJ/RogueScientist.git
cd RogueScientist
bun install --frozen-lockfile
mkdir -p ~/.local/bin
ln -s "$PWD/bin/roguescientist" ~/.local/bin/roguescientist
```

Make sure `~/.local/bin` is on your `PATH`.

## Start a run

```bash
cd ~/path/to/your/project
roguescientist
```

1. Press **F3** to choose the lead.
2. Press **Ctrl+G**, then **o**, for Laboratory mode.
3. Say what you want and how it is measured, then press **Enter**. For
   example:

> Improve the score of this Kaggle solution. The metric is ROC-AUC on the
> validation split, higher is better.

The lead writes a brief and measures a baseline, then starts the research
paths, and asks for a survey of prior work when it needs one. The Board fills
with scored attempts as they come in.

**Keys:** `Ctrl+G` menu · `Ctrl+P` commands · `F2` conversations ·
`F4` Inbox · `F1` help

Agents act without asking inside a macOS write fence by default. To change
that, see [permission modes](docs/configuration.md#permission-modes).

## Results

- **Top 2 among the prize winners** of Kaggle's ShareChat challenge,
  `0.83678` ROC-AUC. [Notebook](https://www.kaggle.com/code/venkateshwarjambula/sharechat-row-only-model-follows-the-rule)
- **Top 10% of 3,000 teams** in Kaggle's Squares in Squares, score
  `22.0771`. [Notebook](https://www.kaggle.com/code/venkateshwarjambula/squares-in-squares-22-0771188)
- **1,019th of 5,695 teams** in Kaggle's Santa 2026, score `124,523`, with
  the competition still open. [Competition](https://www.kaggle.com/competitions/santa-2026)

## Learn more

- [Philosophy](docs/philosophy.md): why Rogue Scientist was started and the principles it keeps
- [Workspace](docs/workspace.md): the panes, keys and commands
- [Research](docs/research.md) and [Compute](docs/compute.md): how a run goes, and where its jobs run
- [Providers](docs/providers.md) and [Configuration](docs/configuration.md): models and settings
- [Contributing](CONTRIBUTING.md) and [Architecture](docs/architecture.md): working on the code
- [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues): open faults, ideas and changes awaiting a live run
- [Every page](docs/README.md) of the documentation

## Licence

[MIT](LICENSE). The tools Rogue Scientist works with keep their own terms:
see the [notice](NOTICE.md).
