# Configuration

Rogue Scientist reads one file: `~/.roguescientist/config.yaml` (`roguescientist config path` prints the
exact location; `ROGUESCIENTIST_HOME` moves the whole directory). The file is optional.
Most settings can be changed from Settings (`Ctrl+G` then `e`), which writes
the file for you.

`roguescientist config check` validates the file. Problems are reported with the key
they belong to and what is accepted. There are two kinds. A warning is
something Rogue Scientist worked round: an unknown setting is ignored, an unknown theme
falls back to the default, a limit that is too large is lowered. An error is a
value that could not be used; it falls back to its default and the rest of the
file still loads. Settings shows the same list, and `roguescientist config check`
exits with status 1 when there are errors.

## What Settings does to the file

Changing a setting in the app rewrites the whole file, and a rewritten file has
no comments. So that nothing you wrote is lost:

- A file with hand edits (comments, or anything Rogue Scientist would not write itself)
  is first copied beside it as `config.yaml.bak`. An earlier backup is never
  overwritten: the next one is `config.yaml.bak.2`, and so on. The message
  that confirms the change says where the copy is.
- A change is written whole or not at all. If the file has a syntax error, is
  read-only, or the change would make it invalid, nothing is written, nothing
  takes effect, and the reason is shown ("Not saved: ...").
- An error that was already in the file does not stop a change to another
  setting.

A complete annotated file is in [`examples/config.yaml`](../examples/config.yaml)
and collaboration examples are in [`examples/collaboration.yaml`](../examples/collaboration.yaml).

## Settings

| Key | Default | Meaning |
|---|---|---|
| `theme` | `roguescientist` | `roguescientist`, `gruvbox`, `catppuccin`, `tokyo-night`, `nord`, `rose-pine`, `lab-coat` |
| `default_agent` | `auto` | Provider for new conversations. `auto` picks the first available model provider |
| `default_model` | unset | Model for `default_agent` |
| `reasoning_effort` | `high` | How hard every model Rogue Scientist starts is asked to think: `low`, `medium`, `high`, `xhigh`, `max` or `ultra`. A model that does not offer it runs at the nearest one below. The effort in use is shown beside the model's name |
| `default_mode` | `general` | `general` or `laboratory`: the mode of the first tab and of new tabs. Any tab can be switched with `Ctrl+G o` |
| `permission_mode` | `allow-all` | `allow-all`, `ask`, `accept-edits` or `read-only`. See Permission modes below |
| `mascot` | `true` | Show the character on the welcome screen |
| `keep_awake` | `true` | While an agent or a job is at work, keep the computer from going to sleep (macOS) |
| `startup` | `new` | `new` opens a fresh conversation on launch; earlier ones are in Recent and the session browser, and "Restore previous layout" in the palette brings back last time's tabs and panes. `restore` reopens them automatically |
| `helpers` | `ask` | `ask`: an agent may ask Rogue Scientist to bring in other agents, as helpers in General mode and as research paths in Laboratory mode. You approve each request, except in the `allow-all` permission mode, where they start at once. `off`: agents are not told they can, and nothing is brought in at an agent's request |
| `thinks_only` | `["grok-cli", "antigravity", "openrouter", "nvidia", "google", "zai", "groq", "huggingface"]` | Agents kept for thinking. No research path is given to them, and the lead is told so. When the best score has hardly moved each of them is asked, with a short question and no tools, for the direction nothing has looked at, and the lead can put a question to one of them with `roguescientist think AGENT "question"`. For an agent whose allowance is enough for a reply now and then and not for a path. `[]` keeps none: every agent can then be given a path. |
| `research_roles` | `{}` | What an agent does in research, where you chose it: `both` (given research paths and asked to think), `think` (asked to think, given no path), `paths` (given paths, not asked to think) or `off` (neither). For example `{"codex-cli": "think", "google": "both"}`. An agent with no word here is `think` when `thinks_only` names it and `both` otherwise. The agent that leads a run is never asked to think about that run. In Settings these are the rows under "Agents in research": ← → changes what an agent does. |
| `model_roles` | `{}` | What one model of an agent does in research, where it is to differ from its agent: the same four words as `research_roles`, by agent and then by model. For example `{"claude-cli": {"claude-sonnet-5-5": "paths", "sonnet": "paths"}}` beside `research_roles: {"claude-cli": "think"}`: Claude thinks, and its Sonnet models are given research paths and are not asked. A model with no word here does what its agent does. An agent is given paths when one of its models may be, and the lead is told only those models; a path asked for on another model is not started. There is no rule by name: each model is named itself. In Settings: Enter on a row under "Agents in research", then ← → on a model. |
| `think_models` | `{}` | The models an agent is asked on when it only thinks: at a plateau, before the first path, and by `roguescientist think AGENT` with no `--model`. For example `{"groq": ["openai/gpt-oss-120b"]}`. Each model named gives an answer of its own, and `roguescientist think` asks the first. A name the agent does not list is not asked, and neither is a model that `model_roles` or its agent's role keeps from thinking. An agent with no word here is asked on its usual model (Claude on `fable` for the long question, Hugging Face on two models read from its price list). `ROGUESCIENTIST_FRESH_MODEL`, where it is set, names the model of the long question instead. In Settings: Enter on a row under "Agents in research", then Enter on a model. |
| `instructions` | unset | Text appended to the system prompt where the runtime allows it |
| `keys` | see below | Key chords for global actions |
| `limits` | see below | Bounds on concurrency, time, retries and messages |
| `endpoints` | `{}` | OpenAI-compatible model endpoints |
| `acp_agents` | `{}` | Legacy entries are ignored |
| `mcp_servers` | `{}` | Legacy settings, unused by the model harness |
| `agents` | `{}` | Named roles for collaboration |
| `workflows` | `{}` | Collaboration workflows |
| `providers` | `{}` | Per-provider settings |

## Keys

Chords are written `ctrl+g`, `alt+x`, `f2`, `shift+tab`. The defaults avoid
anything a terminal may not deliver: no Cmd, no Option, no Ctrl+Shift.

| Action | Default |
|---|---|
| `leader` | `ctrl+g` |
| `palette` | `ctrl+p` |
| `sessions` | `f2` |
| `models` | `f3` |
| `inbox` | `f4` |
| `logs` | `f5` |
| `help` | `f1` |
| `cancel` | `ctrl+c` |
| `newline` | `ctrl+j` |
| `quit` | `ctrl+q` |

After the leader, one key picks an action and a menu shows the choices. The
keys inside the command modes are fixed in this version.

A chord that cannot work is refused with the reason, in the file and in
Settings: one that is not a chord at all, and one that a terminal delivers as
plain typing (a single letter without a modifier). The action then stays on
its default key. Two actions on one chord are reported as well, and one of
them goes back to its default, so that neither becomes unreachable.

## Limits

```yaml
limits:
  max_concurrent_agents: 24  # agents that may run a turn at the same time: a lead, its paths, and the sub agents each path brings in
  max_turn_minutes: 0        # a turn is stopped at this age, whatever runs in it. 0: no limit
  max_quiet_minutes: 20      # a turn is stopped when nothing has come from the agent for this long. 0: never
  max_run_minutes: 60        # a collaboration run is stopped after this long. 0: no limit
  max_retries: 1             # times a failed workflow step is tried again
  max_review_rounds: 2       # review and revise rounds in one run
  max_messages: 12           # messages agents may send each other in one run
  max_tool_rounds: 0         # tool-call rounds in one turn of a model run by Rogue Scientist. 0: no limit
```

These are the defaults. None of them ends a goal: a goal has no time limit
unless you name one (`docs/research.md`). `max_quiet_minutes` is a detector of
something broken, not a budget: a turn in which nothing has come from the
agent for that long is stopped, and an agent kept at a goal is then asked to
go on. A workflow can set its own under `limits:`. A time in
minutes above 35791 (a little under 25 days, the longest a timer can run) is
lowered to that with a warning. A turn that hits its limit is stopped and the
conversation says so; a message that was queued behind it is not sent, and
comes back to the message box.

## Permission modes

| Mode | File edits | Commands | Everything else |
|---|---|---|---|
| `allow-all` | allowed | allowed | allowed |
| `ask` | ask | ask | ask |
| `accept-edits` | allowed | ask | ask |
| `read-only` | denied | denied | ask |

`allow-all` is the mode a new home starts in. Agents then edit files, run
commands and bring in other agents without asking you: Rogue Scientist answers each
permission request with allow as it arrives and writes "Allowed, this
conversation allows everything" to the activity log for each one. This is
convenient and it is also a real grant: an agent can change or delete
anything your user account can, in or outside the project. To be asked
again, set `permission_mode: ask` here, change "Permission mode" in Settings,
or choose a mode for one conversation in the command list. The status bar
names the mode of the conversation in focus whenever it is not `ask`.

Rogue Scientist applies the permission mode to its own tools.

Read-only means nothing is changed. It comes before an "always allow" given
earlier in the same conversation in another mode. If an agent asks to edit or
to run something and offers no answer that refuses it, Rogue Scientist does not pick
one of the answers there are: the turn is stopped and the conversation says
why.

An "always allow" answer holds for that conversation only. The conversation
says what it covers, the standing permissions are listed, and they can be
taken back.

The headless commands follow the same setting. `roguescientist run` allows every
request when the config says `allow-all`, and prints `allowed (allow-all):`
with the request for each one. `--allow-all` does the same whatever the config
says, and `--permission ask` (or `accept-edits`, `read-only`) chooses another
mode for that run. `read-only` wins over `--allow-all`.

### Data sharing

Rogue Scientist reads supported native session histories from disk. Set
`ROGUESCIENTIST_DISCOVERY=off` to skip that discovery. Prompts and the conversation
context needed for a reply go to the selected model provider. When the lead
starts a sub agent, the task and the context it receives go to that sub
agent's provider. The Codex client can also include global user instructions.
[Codex settings notes](known-issues.md#behaviour-to-know-about)

An off-machine compute job sends its command and declared inputs to the
service in your account. Kaggle, Colab and Hugging Face handle the job
remotely. [Compute accounts](compute.md#accounts-and-spending)

## Endpoints

OpenAI and Anthropic use their respective provider API keys. Press F3 to choose a model, or run `roguescientist run --provider openai --model <model-id> "your prompt"`.

OpenRouter is built in. Press **F3**, select **OpenRouter**, and sign in through
your browser. Rogue Scientist saves the resulting API key in the operating system's
credential store. An existing `OPENROUTER_API_KEY` environment variable takes
precedence. Use **Settings → OpenRouter** to reconnect. The built-in provider
defaults to `openrouter/free`. Named choices are free variants that advertise
tool support. Rates and availability can change.

```sh
roguescientist openrouter login
roguescientist openrouter models
roguescientist run --agent openrouter --permission read-only "What is 17 times 23?"
```

NVIDIA is built in too: the models NVIDIA hosts itself (build.nvidia.com),
reached directly with your NVIDIA key. NVIDIA gives no key back through the
browser, so you make one on its site and give it to Rogue Scientist once:

```sh
roguescientist nvidia login     # paste the key; it is not shown, it is checked with one request, then kept
roguescientist nvidia models    # the models an agent can be
roguescientist nvidia logout    # forget the stored key
roguescientist run --agent nvidia --permission read-only "What is 17 times 23?"
```

The key is kept in the operating system's credential store, never in a file.
An existing `NVIDIA_API_KEY` environment variable takes precedence. The list
of models is asked without the key. Embedders, guards and classifiers of the
catalog are left out. The catalog says for few of its models whether they
take tools, so a model in the list may still refuse a request: NVIDIA's
answer then ends the turn in its own words. NVIDIA counts the use of every
model for your one account. Without a named model a conversation gets
`nvidia/nemotron-3.5-lightning-30b-a3b`.

The Gemini API is built in the same way, for a key made in Google AI Studio.
It is another way to Google's models than Antigravity, and Google counts it
apart: by the minute and by the day for each model of the key's project.

```sh
roguescientist google login     # paste the key; it is not shown, it is checked by asking for the list of models, then kept
roguescientist google models    # the Gemini models the key reaches that an agent can be
roguescientist google logout    # forget the stored key
roguescientist run --provider google --permission read-only "What is 17 times 23?"
```

The key is kept in the operating system's credential store. `GEMINI_API_KEY`
or `GOOGLE_API_KEY` in the environment takes precedence. The list of models
needs the key, so it is empty until one is given. Models that make pictures,
sound or video and the embedders are left out. Without a named model a
conversation gets the newest "flash" model of the list. A configuration that
already has an endpoint named `google` (the Settings preset) keeps it, and
the built-in one is then not added.

Z.ai is built in the same way, for the GLM models with a key of your Z.ai
account.

```sh
roguescientist zai login     # paste the key, then say whether it is of a GLM Coding Plan
roguescientist zai models    # the GLM models the key reaches that an agent can be
roguescientist zai logout    # forget the stored key
roguescientist run --provider zai --permission read-only "What is 17 times 23?"
```

Z.ai serves a key of its GLM Coding Plan at another address than a key paid
from the balance of the account, so `roguescientist zai login` asks which it is and
keeps the answer with the key, in the operating system's credential store.
`ZAI_API_KEY` in the environment takes precedence, with `ZAI_CODING_PLAN=1`
for a key of the plan. The key is checked by asking for the list of models,
which spends nothing. Z.ai's price list gives `glm-4.7-flash` and
`glm-4.5-flash` as free: Rogue Scientist lists them first, and a conversation that
names no model gets `glm-4.7-flash`. Every other model is paid from the
balance of the account, and Z.ai refuses it when there is none.

Groq is built in the same way, for the open models Groq hosts, with a key
of your Groq account.

```sh
roguescientist groq login     # paste the key; it is not shown, it is checked by asking for the list of models, then kept
roguescientist groq models    # the models Groq hosts that an agent can be
roguescientist groq logout    # forget the stored key
roguescientist run --provider groq --permission read-only "What is 17 times 23?"
```

The key is kept in the operating system's credential store. `GROQ_API_KEY`
in the environment takes precedence. The list of models needs the key, so
it is empty until one is given. What hears or speaks, the guard models and
Groq's own compound systems are left out. Groq does not say which model a
conversation should get, so one that names none gets the model Groq lists
with the largest context window. Groq counts requests and tokens by the
minute and by the day for each model, for the organization of the key.

For a custom endpoint, including OpenRouter models outside the free list,
give it a separate name. Existing configurations named `openrouter` keep
their configured endpoint and authentication settings.

```yaml
endpoints:
  openrouter-custom:
    name: OpenRouter
    base_url: https://openrouter.ai/api/v1
    api_key_env: OPENROUTER_API_KEY   # the name of the variable, never the key
    category: hosted                  # hosted | open-weight | local | custom
    models: [qwen/qwen3-coder]        # optional; otherwise /models is queried
    context_window: 262144            # optional, for the context meter
```

An endpoint whose `api_key_env` variable is not set is listed as unavailable
and is never contacted. Local endpoints are probed with a short `/models`
request to see whether the server is running.

Settings has presets for OpenAI, Anthropic, Google Gemini,
DeepSeek, Qwen (DashScope), Kimi (Moonshot), Ollama, LM Studio and MLX. Adding
one writes only the URL and the variable name.

## The command line

`roguescientist help` lists the commands, and `roguescientist help <command>` (or
`roguescientist <command> --help`) describes one in full. Options follow the command,
written `--name <value>` or `--name=<value>`. An option the command does not
have is refused, never ignored. After `--`, everything is the prompt, so a
prompt that begins the way an option does needs `--` before it, or is given on
standard input (`roguescientist run < prompt.txt`).

Without a terminal on standard input, or with `--json`, `roguescientist run` cannot ask
for permission: a request that needs an answer is denied and reported. Rogue Scientist
never approves one on its own.

| Exit status of `run` and `resume` | Meaning |
|---|---|
| 0 | The turn completed |
| 1 | It failed, ran into its time limit, or was ended because a request could not be refused |
| 2 | The command line was wrong, or no session matches the id |
| 130 | Cancelled with Ctrl+C |
| 143, 129, 131 | Cancelled by a TERM, HUP or QUIT signal |
| 141 | The reader of the output had gone away (`roguescientist run "..." \| head`) |

A signal cancels the turn, stops the agent and leaves the session closed, not
marked as working. A run started under `nohup` ignores HUP, as nohup intends.

## Environment variables

| Variable | Effect |
|---|---|
| `ROGUESCIENTIST_HOME` | Directory for the database, config, logs, exports and worktrees |
| `ROGUESCIENTIST_STARTUP=restore` | Restore last time's tabs and panes on this launch, whatever `startup` says |
| `ROGUESCIENTIST_DISCOVERY=off` | Do not look at other applications' session histories |
| `ROGUESCIENTIST_PROVIDERS` | Comma-separated provider ids to load (for tests and sandboxes) |
| `ROGUESCIENTIST_SIM=1` | Enable the scripted test agent |
| `ROGUESCIENTIST_SEARCH` | Which services carry an agent's search of the web: a comma-separated list of their ids (`claude-cli`), `off` for no search, or `sim` for a simulated search that asks nothing of the web |
| `ROGUESCIENTIST_SURVEY` | `off` starts no literature survey before the first research paths |
| `ROGUESCIENTIST_SURVEY_MODEL` | The model of the lead's agent that writes the literature survey (default: the lead's own model) |
| `ROGUESCIENTIST_SEARCH_MODEL` | The model that wraps a search carried by the Claude subscription (default: its lightest, `haiku`) |
| `ROGUESCIENTIST_CHARTS=blocks` | Draw a board's charts as coloured half blocks also in a terminal that could show them as real pixels |
| `ROGUESCIENTIST_BOARD_FEEDBACK=off` | Do not tell an agent what of its board could not be drawn |
| `ROGUESCIENTIST_LOCAL_CPU_ONLY=1` | Restrict Rogue Scientist Compute to this computer: no job is sent to Kaggle, Colab or Hugging Face |
| `ROGUESCIENTIST_AGENT_ICONS=off` | Draw no company icons beside agents and services |
| `ROGUESCIENTIST_REDUCE_MOTION=1` | The portrait on the welcome screen of a small pane does not move |
| `ROGUESCIENTIST_CODEX_MAX_INPUT` | For tests: the number of characters Codex is taken to accept at once (1048576), so that the shortening of a long conversation can be seen early |
| `ROGUESCIENTIST_PLATEAU`, `ROGUESCIENTIST_PLATEAU_TRIES`, `ROGUESCIENTIST_PLATEAU_PACE` | For tests: when a score counts as standing still, where Rogue Scientist steps in by itself (`helpers: off`) |
| `ROGUESCIENTIST_AGAIN_MINUTES` | For tests: the time between two rounds of minds from outside at a standstill, which is also the time a slow stretch of the best score has to last before it is said. Without it, the time of a research path and an hour at least |
| `ROGUESCIENTIST_KEEP_WAIT_MS` | For tests: how long after a turn's end an agent that is kept at a goal is told to go on (3500) |
| `ROGUESCIENTIST_SIM_STANDINS=1`, `ROGUESCIENTIST_SIM_SPEED` | For tests: scripted stand-ins in place of the real agents, and how fast they answer |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR` | Honoured when looking for native histories |

A compute job is given `ROGUESCIENTIST_METRICS_FILE`, `ROGUESCIENTIST_ARTIFACT_DIR` and
`ROGUESCIENTIST_JOB_ID` (where to write live metrics, where to put files that should
come back, and the job's own id). A command an agent runs is given
`ROGUESCIENTIST_SESSION_ID`, the conversation it belongs to. These are set by Rogue Scientist
and are not settings.

`ROGUESCIENTIST_LAUNCH_CWD` and `ROGUESCIENTIST_HUP_IGNORED` are set by the launcher
(`bin/roguescientist`) for the program it starts: the directory `roguescientist` was called
from, and whether a hangup was already being ignored. They are not settings.
The launcher starts Bun in Rogue Scientist's own directory, so a project's `.env`,
`bunfig.toml` and `tsconfig.json` never apply to Rogue Scientist.

## Files Rogue Scientist writes

```
~/.roguescientist/
  config.yaml            this file
  config.yaml.bak        your hand-written file, kept before Settings first rewrote it
  roguescientist.db                 SQLite: sessions, transcripts, event log, inbox, layout, runs, goals
  roguescientist.db.<id>.lock       one for each Rogue Scientist process that is running: how another one tells
                         a turn that is still running from one whose process is gone
  logs/roguescientist.log           internal errors
  prices.json            yours to write, and read if it is there: list prices of models for the
                         Spent pane, looked at before the ones built in. A list of rows like
                         {"model": "kimi", "input": 0.6, "cached": 0.1, "output": 2.5}: dollars
                         for a million tokens, "model" a model's name or a part of it
  exports/               conversations exported to Markdown
  worktrees/             git worktrees created for isolated collaboration runs
  compute/               a record for every job and lease, and the workers' own files
  boards/                each conversation's board as the agent can open it (text and pictures)
  results/               for each directory with a score file: where every row came from, and the code of each best row
  judges.json, disproved.json   the person's judge for a directory, and the rows it did not confirm
```

In a project, Rogue Scientist writes `.roguescientist-compute/JOB_ID/` (what each job wrote,
its log and metrics) and `.roguescientist-research/` (downloaded inputs and prepared
releases). Beyond that it writes nowhere else, with one exception: a
collaboration run with a worktree for each agent adds those worktrees and
their branches to the project's own git repository (`git worktree add`),
because that is where a worktree is recorded. Agents write wherever you allow them to. Other
applications' session files are only read.

A database that is damaged, was made by something else, or cannot be written
is named in plain words with what to do about it, and is never deleted or
replaced.
