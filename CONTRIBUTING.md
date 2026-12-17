# Contributing

Rogue Scientist is a terminal workspace where one AI model leads research and
brings in other models, machines and checks. This page says how to change
it. It is the same for a person and for an agent.

## Before a change

1. Read [docs/philosophy.md](docs/philosophy.md) first (read only for
   agents; maintained by Venkat).
2. Read [AGENTS.md](AGENTS.md). It names what to read, the rules, how to
   run and check a change, and where the code is.
3. Read "What a change has to keep" below before changing how the product
   behaves or looks. Most of it was decided after something else was built
   and judged wrong.
4. Check open [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues)
   (`gh issue list --state open`): what you want to repair may already be
   tracked there. File only legitimate, reproduced issues or concrete
   findings from real runs, and keep fixed issues open until verified in a
   live run.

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
- Something an agent is told, or a command's answer: `src/commands/`,
  `src/collab/` (`prompts.ts`), `src/board/`.
- Something on the screen: the pane in `src/ui/`, with what can be
  computed as a plain function in `src/ui/kit/` and a test beside it.

## A pull request

- One change, with the test that holds it. A fault and its fix, or one
  ability: two unrelated changes are two pull requests.
- Say what you saw: the command you ran, and a capture where the screen
  changed.
- When the change decides something about how the product behaves, say
  the reason in the pull request.
- When the code and a document disagree after your change, bring the
  document up to date in the same pull request.
- A fault found in a real run is filed on
  [GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues) with
  what was seen and what changed, and closed only once verified in a live run.
- Fill in the template GitHub shows you. Its boxes are the checks above
  and the rules under "What a change has to keep".

## Branches and commits

- Work on a branch of your own from `main`, named for what it does:
  `fix/brief-length`, `add/colab-gpu`, `docs/compute-guide`.
- The first line of a commit says what the change does, as a sentence that
  starts with a verb, in at most 72 characters: "Let a brief hold the
  person's task", not "brief fix" or "update blocks.ts".
- The lines under it say why, for someone who was not there: what was
  seen, in which run or test, and what is different now.
- Code written with an AI agent says so with a `Co-Authored-By:` line
  naming the model.
- A comment in the code says why something is as it is, with the run or
  measurement that showed it where there is one, as the code around it
  does.

## Review and merge

- The checks on GitHub run the type check and the whole test suite on
  macOS for every pull request. A pull request with a failing check is not
  merged.
- A maintainer reads every pull request before it is merged, against the
  rules above. A change to how the product behaves needs a maintainer's yes
  on its reason, not only on its code.
- Pull requests are merged by squashing, so `main` has one commit for each
  change, written as under "Branches and commits".
- A change from a contributor reaches `main` only through a pull request.

## Keys and personal data

- Never commit a key, a token, a sign-in file or a `.env` file, and never
  paste one into an issue or a pull request.
- Nothing of a person goes into the repository: no names, home folders,
  account names or conversations of the person who ran it. Use a throwaway
  home and made-up projects in tests, captures and documents.
- A capture for a pull request is taken on a throwaway home
  (`ROGUESCIENTIST_HOME=/tmp/...`), never on your real one.

## Licence

Rogue Scientist is under the [MIT licence](LICENSE). What you contribute is
under the same licence.

## Reporting a fault

File only legitimate, reproduced issues on
[GitHub Issues](https://github.com/Venkat-RJ/RogueScientist/issues) (check
open issues first). Say what you did, what you saw and what you expected,
with the version (`roguescientist --version`), the terminal and its size.
`~/.roguescientist/logs/roguescientist.log` holds internal errors. Leave out
keys, tokens and anything of a conversation you would not show a stranger.
Something that lets a file, a reply or a job get past the permission mode
goes to [SECURITY.md](SECURITY.md) and not to a public issue.
