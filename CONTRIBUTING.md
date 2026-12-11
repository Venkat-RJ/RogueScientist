# Contributing

Rogue Scientist is a terminal workspace where one AI model leads research and
brings in other models, machines and checks. This page says how to change
it. It is the same for a person and for an agent.

## Before a change

1. Read [AGENTS.md](AGENTS.md). It names what to read, the rules, how to
   run and check a change, and where the code is.
2. Read "What a change has to keep" below before changing how the product
   behaves or looks. Most of it was decided after something else was built
   and judged wrong.
3. Look in [docs/known-issues.md](docs/known-issues.md): what you want to
   repair may be written there, with what was already tried.

## Set up

On macOS, with [Bun](https://bun.sh) 1.3.14 or newer:

```sh
bun install --frozen-lockfile
bin/roguescientist --version
```

Work in a throwaway home, never in your real one. This starts the program
with scripted agents and touches nothing of yours:

```sh
ROGUESCIENTIST_HOME=/tmp/roguescientist/.home ROGUESCIENTIST_PROVIDERS=sim ROGUESCIENTIST_DISCOVERY=off bin/roguescientist
```

## Check a change

In this order. Stop at the first that fails.

| Step | Command |
|---|---|
| Types | `bun run check` |
| The test file beside the change | `bun test tests/NAME.test.ts` |
| The screen, where you changed it | `bun tools/shot.ts` with a list of steps, read at every size you changed |
| Everything, once before you open a pull request | `bun test` |

The capture tools (`tools/shot.ts`, `tools/shots.ts`) draw their pictures
with Python 3 and Pillow, in the fonts macOS ships:
`python3 -m pip install pillow`. The research tests use `uv` to run Python
3.11 or newer.

A new ability is done when a real agent has used it in a real run, and not
when its tests pass. Say in the pull request which of the two you have.

## What a change has to keep

- **The tool states facts and gives no advice.** A message from Rogue
  Scientist to an agent is a result, a fact or a refusal of something out
  of order. What to do next is the model's to decide.
- **Nothing ends an agent's work by a count or a cap** that the person did
  not set. The one exception is the hour of a research path.
- **Nothing is hardcoded that the model should decide from live facts:**
  how many paths, which model, which machine.
- **Agents use free compute only**, and no change may make a paid request
  the person did not agree to.
- **Other programs' files are read only.** Rogue Scientist reads the
  histories of Claude Code, Codex and others and never writes to them.
- **The words.** Plain sentences. No em dash in interface text or
  documents. The interface says "Inbox", "conversations", "activity log",
  "agent", "Remove", "Sub agents" and "research paths".
- **A redesign of a pane** is shown as a mockup first and built after a
  yes.

## Where to put it

- A model service: one file in `src/providers/`. See
  [docs/extending.md](docs/extending.md).
- A machine for jobs: `src/compute/`.
- Something an agent is told, or a command's answer: `src/cli.ts`,
  `src/compute/cli.ts`, `src/collab/`, `src/board/`.
- Something on the screen: the pane in `src/ui/`, with what can be
  computed as a plain function in `src/ui/kit/` and a test beside it.

## A pull request

- One change, with the test that holds it.
- Say what you saw: the command you ran, and a capture where the screen
  changed.
- When the change decides something about how the product behaves, say
  the reason in the pull request.
- When the code and a document disagree after your change, bring the
  document up to date in the same pull request.

## Licence

Rogue Scientist is under the [MIT licence](LICENSE). What you contribute is
under the same licence.

## Reporting a fault

Say what you did, what you saw and what you expected, with the version
(`roguescientist --version`), the terminal and its size. `~/.roguescientist/logs/roguescientist.log` holds
internal errors. Leave out keys, tokens and anything of a conversation you
would not show a stranger. Something that lets a file, a reply or a job get
past the permission mode goes to [SECURITY.md](SECURITY.md) and not to a
public issue.
