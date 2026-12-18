# Configuration

This page is the reference for everything that can be set in Rogue
Scientist: the settings file, keys, limits, permission modes, model
endpoints, the command line, environment variables and the files Rogue
Scientist writes. It is for the person who sets it up and for an agent that
needs an exact name or default.

On this page:

- [The settings file](#the-settings-file): where it is, how it is checked,
  what Settings does to it
- [Settings](#settings): every key of the file and its default
- [Keys](#keys): the chords for global actions
- [Limits](#limits): bounds on concurrency, time, retries and messages
- [Permission modes](#permission-modes): what an agent may do without asking
- [Data sharing](#data-sharing): what leaves the computer, and to whom
- [Endpoints](#endpoints): model services and how to sign in to each
- [The command line](#the-command-line): options, prompts and exit statuses
- [Environment variables](#environment-variables): what each one does, and
  the ones Rogue Scientist sets itself
- [Files Rogue Scientist writes](#files-rogue-scientist-writes): in the home
  and in a project

## The settings file

Rogue Scientist reads one file: `~/.roguescientist/config.yaml`. The file is
optional.

```sh
roguescientist config path     # prints the exact location
roguescientist config check    # validates the file
```

- `ROGUESCIENTIST_HOME` moves the whole directory.
- Most settings can be changed from Settings (`Ctrl+G` then `e`), which
  writes the file for you.
- A complete annotated file is in
  [`examples/config.yaml`](../examples/config.yaml) and collaboration
  examples are in
  [`examples/collaboration.yaml`](../examples/collaboration.yaml).

### Checking the file

`roguescientist config check` reports each problem with the key it belongs
to and what is accepted. There are two kinds.

| Kind | What it is | What happens |
|---|---|---|
| Warning | Something Rogue Scientist worked round | An unknown setting is ignored, an unknown theme falls back to the default, a limit that is too large is lowered |
| Error | A value that could not be used | It falls back to its default and the rest of the file still loads |

Settings shows the same list, and `roguescientist config check` exits with
status 1 when there are errors.

### What Settings does to the file

Changing a setting in the app rewrites the whole file, and a rewritten file
has no comments. So that nothing you wrote is lost:

- **A backup first.** A file with hand edits (comments, or anything Rogue
  Scientist would not write itself) is first copied beside it as
  `config.yaml.bak`. An earlier backup is never overwritten: the next one is
  `config.yaml.bak.2`, and so on. The message that confirms the change says
  where the copy is.
- **Whole or not at all.** If the file has a syntax error, is read-only, or
  the change would make it invalid, nothing is written, nothing takes
  effect, and the reason is shown ("Not saved: ...").
- **Old errors do not block.** An error that was already in the file does
  not stop a change to another setting.

## Settings

Every key of the file, in four groups.

### Appearance and start

| Key | Default | What it does |
|---|---|---|
| `theme` | `roguescientist` | One of `roguescientist`, `gruvbox`, `catppuccin`, `tokyo-night`, `nord`, `rose-pine`, `lab-coat` |
| `mascot` | `true` | Show the character on the welcome screen |
| `startup` | `new` | `new` opens a fresh conversation on launch; earlier ones are in Recent and the session browser, and "Restore previous layout" in commands brings back last time's tabs and panes. `restore` reopens them automatically |
| `default_mode` | `general` | `general` or `laboratory`: the mode of the first tab and of new tabs. Any tab can be switched with `Ctrl+G o` |
| `keep_awake` | `true` | While an agent or a job is at work, keep the computer from going to sleep (macOS) |
| `sandbox` | `true` | On macOS, agents' commands, searches and jobs on this computer write only in their project, Rogue Scientist's home, the temporary folders, the caches (`~/.cache`, `~/Library/Caches`, `~/.bun/install/cache`, `~/.npm`) and the folder where Google's Colab command keeps its log and settings (`~/.config/colab-cli`). What they read and the network are open. A write elsewhere fails with "Operation not permitted", and the command's result says where writes are allowed. `false` lets them write wherever you can. The row "Agents' commands" in Settings, and `roguescientist status`, say how it stands |

### Agents and models

| Key | Default | What it does |
|---|---|---|
| `default_agent` | `auto` | Provider for new conversations. `auto` picks the first available model provider |
| `default_model` | unset | Model for `default_agent` |
| `reasoning_effort` | `high` | How hard every model Rogue Scientist starts is asked to think: `low`, `medium`, `high`, `xhigh`, `max` or `ultra`. A model that does not offer it runs at the nearest one below. The effort in use is shown beside the model's name |
| `permission_mode` | `allow-all` | `allow-all`, `ask`, `accept-edits` or `read-only`. See [Permission modes](#permission-modes) |
| `helpers` | `ask` | Whether an agent may ask Rogue Scientist to bring in other agents. See below |
| `instructions` | unset | Text appended to the system prompt where the runtime allows it |

The two values of `helpers`:

- `ask`: an agent may ask Rogue Scientist to bring in other agents, as
  helpers in General mode and as research paths in Laboratory mode. You
  approve each request, except in the `allow-all` permission mode, where
  they start at once.
- `off`: agents are not told they can, and nothing is brought in at an
  agent's request.

### Agents in research

Four keys say what each agent, and each model of an agent, does in research.
In Settings they are the rows under "Agents in research".

| Key | Default | What it does |
|---|---|---|
| `thinks_only` | `["grok-cli", "antigravity", "openrouter", "nvidia", "google", "zai", "groq", "huggingface"]` | Agents kept for thinking: no research path is given to them |
| `research_roles` | `{}` | What an agent does in research, where you chose it |
| `model_roles` | `{}` | What one model of an agent does in research, where it is to differ from its agent |
| `think_models` | `{}` | The models an agent is asked on when it only thinks |

#### `thinks_only`

Agents kept for thinking. It is for an agent whose allowance is enough for a
reply now and then and not for a path.

- No research path is given to them, and the lead is told so.
- When the best score has hardly moved each of them is asked, with a short
  question, the notes of the work and no tools, what could most explain the
  results.
- The lead can put a question to one of them with
  `roguescientist think AGENT "question"`.
- `[]` keeps none: every agent can then be given a path.

#### `research_roles`

What an agent does in research, where you chose it. One of four words:

| Word | Given research paths | Asked to think |
|---|---|---|
| `both` | yes | yes |
| `think` | no | yes |
| `paths` | yes | no |
| `off` | no | no |

```yaml
research_roles: {"codex-cli": "think", "google": "both"}
```

- An agent with no word here is `think` when `thinks_only` names it and
  `both` otherwise.
- The agent that leads a run is never asked to think about that run.
- In Settings: ← → on a row under "Agents in research" changes what an agent
  does.

#### `model_roles`

What one model of an agent does in research, where it is to differ from its
agent: the same four words as `research_roles`, by agent and then by model.

```yaml
research_roles: {"claude-cli": "think"}
model_roles: {"claude-cli": {"claude-sonnet-5-5": "paths", "sonnet": "paths"}}
```

Here Claude thinks, and its Sonnet models are given research paths and are
not asked.

- A model with no word here does what its agent does.
- An agent is given paths when one of its models may be, and the lead is
  told only those models; a path asked for on another model is not started.
- There is no rule by name: each model is named itself.
- In Settings: Enter on a row under "Agents in research", then ← → on a
  model.

#### `think_models`

The models an agent is asked on when it only thinks: at a plateau, and by
`roguescientist think AGENT` with no `--model`.

```yaml
think_models: {"groq": ["openai/gpt-oss-120b"]}
```

- Each model named gives an answer of its own, and `roguescientist think`
  asks the first.
- A name the agent does not list is not asked, and neither is a model that
  `model_roles` or its agent's role keeps from thinking.
- An agent with no word here is asked on its usual model (Claude on `fable`
  for the long question, Hugging Face on two models read from its price
  list).
- `ROGUESCIENTIST_FRESH_MODEL`, where it is set, names the model of the long
  question instead.
- In Settings: Enter on a row under "Agents in research", then Enter on a
  model.

### Everything else

| Key | Default | What it does |
|---|---|---|
| `keys` | see [Keys](#keys) | Key chords for global actions |
| `limits` | see [Limits](#limits) | Bounds on concurrency, time, retries and messages |
| `endpoints` | `{}` | OpenAI-compatible model endpoints. See [Endpoints](#endpoints) |
| `agents` | `{}` | Named roles for collaboration |
| `workflows` | `{}` | Collaboration workflows |
| `providers` | `{}` | Per-provider settings |
| `acp_agents` | `{}` | Legacy entries are ignored |
| `mcp_servers` | `{}` | Legacy settings, unused by the model harness |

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
Settings. The action then stays on its default key. Two kinds are refused:

- one that is not a chord at all;
- one that a terminal delivers as plain typing (a single letter without a
  modifier).

Two actions on one chord are reported as well, and one of them goes back to
its default, so that neither becomes unreachable.

## Limits

None of these ends a goal: a goal has no time limit unless you name one
([`docs/research.md`](research.md)).

| Limit | Default | What it bounds |
|---|---|---|
| `max_concurrent_agents` | `24` | Agents that may run a turn at the same time: a lead, its paths, and the sub agents each path brings in |
| `max_turn_minutes` | `0` | A turn is stopped at this age, whatever runs in it. `0`: no limit |
| `max_quiet_minutes` | `20` | A turn is stopped when nothing has come from the agent for this long. `0`: never |
| `max_run_minutes` | `60` | A collaboration run is stopped after this long. `0`: no limit |
| `max_retries` | `1` | Times a failed workflow step is tried again |
| `max_review_rounds` | `2` | Review and revise rounds in one run |
| `max_messages` | `12` | Messages agents may send each other in one run |
| `max_tool_rounds` | `0` | Tool-call rounds in one turn of a model run by Rogue Scientist. `0`: no limit |

In the file they sit under `limits:`, and a workflow can set its own under
`limits:` too.

```yaml
limits:
  max_concurrent_agents: 24
  max_quiet_minutes: 20
```

What to know about them:

- **`max_quiet_minutes` is a detector of something broken, not a budget.** A
  turn in which nothing has come from the agent for that long is stopped,
  and an agent kept at a goal is then asked to go on. While the agent waits
  on compute jobs (`wait_for_job`) the quiet is Rogue Scientist's own and is
  not counted: the jobs end that wait, or a path's hour, or the goal.
- **The longest time is 35791 minutes.** A time in minutes above 35791 (a
  little under 25 days, the longest a timer can run) is lowered to that with
  a warning.
- **A turn that hits its limit is stopped and the conversation says so.** A
  message that was queued behind it is not sent, and comes back to the
  message box.

## Permission modes

| Mode | File edits | Commands | Everything else |
|---|---|---|---|
| `allow-all` | allowed | allowed | allowed |
| `ask` | ask | ask | ask |
| `accept-edits` | allowed | ask | ask |
| `read-only` | denied | denied | ask |

`allow-all` is the mode a new home starts in. Rogue Scientist applies the
permission mode to its own tools.

### Changing the mode

To be asked again, do one of these:

- set `permission_mode: ask` in the file;
- change "Permission mode" in Settings;
- choose a mode for one conversation in the command list.

The status bar names the mode of the conversation in focus whenever it is
not `ask`.

### What `allow-all` grants

Agents edit files, run commands and bring in other agents without asking
you. Rogue Scientist answers each permission request with allow as it
arrives and writes "Allowed, this conversation allows everything" to the
activity log for each one.

This is convenient and it is also a real grant: an agent can change or
delete anything your user account can, in or outside the project.

### What `read-only` means

Read-only means nothing is changed. It comes before an "always allow" given
earlier in the same conversation in another mode.

If an agent asks to edit or to run something and offers no answer that
refuses it, Rogue Scientist does not pick one of the answers there are: the
turn is stopped and the conversation says why.

### Always allow

An "always allow" answer holds for that conversation only. The conversation
says what it covers, the standing permissions are listed, and they can be
taken back.

### Headless commands

The headless commands follow the same setting.

| For `roguescientist run` | What happens |
|---|---|
| The config says `allow-all` | Every request is allowed, and `allowed (allow-all):` is printed with the request for each one |
| `--allow-all` | The same, whatever the config says |
| `--permission ask` (or `accept-edits`, `read-only`) | Another mode is chosen for that run |

`read-only` wins over `--allow-all`.

## Data sharing

Rogue Scientist reads supported native session histories from disk. Set
`ROGUESCIENTIST_DISCOVERY=off` to skip that discovery.

What is sent, and to whom:

| What | Where it goes |
|---|---|
| Prompts and the conversation context needed for a reply | To the selected model provider |
| The task and the context a sub agent receives, when the lead starts one | To that sub agent's provider |
| The command and declared inputs of an off-machine compute job | To the service in your account. Kaggle, Colab and Hugging Face handle the job remotely |

The Codex client can also include global user instructions.

More on compute accounts: [Compute accounts](compute.md#accounts-and-spending).

## Endpoints

This section covers the provider API keys of OpenAI and Anthropic, the
built-in services OpenRouter, NVIDIA, the Gemini API, Z.ai and Groq, and
endpoints you name yourself.

### OpenAI and Anthropic

OpenAI and Anthropic use their respective provider API keys. Press F3 to
choose a model, or run:

```sh
roguescientist run --provider openai --model <model-id> "your prompt"
```

### Built-in services

Each stored key is kept in the operating system's credential store. A key in
the environment takes precedence.

| Service | Key in the environment | Model when none is named |
|---|---|---|
| [OpenRouter](#openrouter) | `OPENROUTER_API_KEY` | `openrouter/free` |
| [NVIDIA](#nvidia) | `NVIDIA_API_KEY` | `nvidia/nemotron-3.5-lightning-30b-a3b` |
| [Gemini API](#gemini-api) | `GEMINI_API_KEY` or `GOOGLE_API_KEY` | The newest "flash" model of the list |
| [Z.ai](#zai) | `ZAI_API_KEY`, with `ZAI_CODING_PLAN=1` for a key of the plan | `glm-4.7-flash` |
| [Groq](#groq) | `GROQ_API_KEY` | The model Groq lists with the largest context window |

### OpenRouter

OpenRouter is built in. Press **F3**, select **OpenRouter**, and sign in
through your browser.

```sh
roguescientist openrouter login
roguescientist openrouter models
roguescientist run --agent openrouter --permission read-only "What is 17 times 23?"
```

- **Key:** Rogue Scientist saves the resulting API key in the operating
  system's credential store. An existing `OPENROUTER_API_KEY` environment
  variable takes precedence. Use **Settings → OpenRouter** to reconnect.
- **Models:** the built-in provider defaults to `openrouter/free`. Named
  choices are free variants that advertise tool support. Rates and
  availability can change.

### NVIDIA

NVIDIA is built in too: the models NVIDIA hosts itself (build.nvidia.com),
reached directly with your NVIDIA key. NVIDIA gives no key back through the
browser, so you make one on its site and give it to Rogue Scientist once.

```sh
roguescientist nvidia login     # paste the key
roguescientist nvidia models    # the models an agent can be
roguescientist nvidia logout    # forget the stored key
roguescientist run --agent nvidia --permission read-only "What is 17 times 23?"
```

- **Key:** it is not shown as you paste it, it is checked with one request,
  then kept in the operating system's credential store, never in a file. An
  existing `NVIDIA_API_KEY` environment variable takes precedence.
- **Models:** the list is asked without the key. Embedders, guards and
  classifiers of the catalog are left out. Without a named model a
  conversation gets `nvidia/nemotron-3.5-lightning-30b-a3b`.
- **Tools:** the catalog says for few of its models whether they take tools,
  so a model in the list may still refuse a request: NVIDIA's answer then
  ends the turn in its own words.
- **Counting:** NVIDIA counts the use of every model for your one account.

### Gemini API

The Gemini API is built in the same way, for a key made in Google AI Studio.
It is another way to Google's models than Antigravity, and Google counts it
apart: by the minute and by the day for each model of the key's project.

```sh
roguescientist google login     # paste the key
roguescientist google models    # the Gemini models the key reaches that an agent can be
roguescientist google logout    # forget the stored key
roguescientist run --provider google --permission read-only "What is 17 times 23?"
```

- **Key:** it is not shown as you paste it, it is checked by asking for the
  list of models, then kept in the operating system's credential store.
  `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the environment takes precedence.
- **Models:** the list needs the key, so it is empty until one is given.
  Models that make pictures, sound or video and the embedders are left out.
  Without a named model a conversation gets the newest "flash" model of the
  list.
- **An endpoint named `google`:** a configuration that already has one (the
  Settings preset) keeps it, and the built-in one is then not added.

### Z.ai

Z.ai is built in the same way, for the GLM models with a key of your Z.ai
account.

```sh
roguescientist zai login     # paste the key, then say whether it is of a GLM Coding Plan
roguescientist zai models    # the GLM models the key reaches that an agent can be
roguescientist zai logout    # forget the stored key
roguescientist run --provider zai --permission read-only "What is 17 times 23?"
```

- **Key:** Z.ai serves a key of its GLM Coding Plan at another address than
  a key paid from the balance of the account, so `roguescientist zai login`
  asks which it is and keeps the answer with the key, in the operating
  system's credential store. The key is checked by asking for the list of
  models, which spends nothing.
- **Environment:** `ZAI_API_KEY` in the environment takes precedence, with
  `ZAI_CODING_PLAN=1` for a key of the plan.
- **Free models:** Z.ai's price list gives `glm-4.7-flash` and
  `glm-4.5-flash` as free. Rogue Scientist lists them first, and a
  conversation that names no model gets `glm-4.7-flash`.
- **Paid models:** every other model is paid from the balance of the
  account, and Z.ai refuses it when there is none.

### Groq

Groq is built in the same way, for the open models Groq hosts, with a key of
your Groq account.

```sh
roguescientist groq login     # paste the key
roguescientist groq models    # the models Groq hosts that an agent can be
roguescientist groq logout    # forget the stored key
roguescientist run --provider groq --permission read-only "What is 17 times 23?"
```

- **Key:** it is not shown as you paste it, it is checked by asking for the
  list of models, then kept in the operating system's credential store.
  `GROQ_API_KEY` in the environment takes precedence.
- **Models:** the list needs the key, so it is empty until one is given.
  What hears or speaks, the guard models and Groq's own compound systems are
  left out.
- **Default model:** Groq does not say which model a conversation should
  get, so one that names none gets the model Groq lists with the largest
  context window.
- **Counting:** Groq counts requests and tokens by the minute and by the day
  for each model, for the organization of the key.

### Custom endpoints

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

- An endpoint whose `api_key_env` variable is not set is listed as
  unavailable and is never contacted.
- Local endpoints are probed with a short `/models` request to see whether
  the server is running.

### Presets in Settings

Settings has presets for OpenAI, Anthropic, Google Gemini, DeepSeek, Qwen
(DashScope), Kimi (Moonshot), Ollama, LM Studio and MLX. Adding one writes
only the URL and the variable name.

## The command line

```sh
roguescientist help                # lists the commands
roguescientist help <command>      # describes one in full
roguescientist <command> --help    # the same
```

### Options and the prompt

- Options follow the command, written `--name <value>` or `--name=<value>`.
- An option the command does not have is refused, never ignored.
- After `--`, everything is the prompt. A prompt that begins the way an
  option does needs `--` before it, or is given on standard input:

```sh
roguescientist run < prompt.txt
```

### Without a terminal

Without a terminal on standard input, or with `--json`, `roguescientist run`
cannot ask for permission: a request that needs an answer is denied and
reported. Rogue Scientist never approves one on its own.

### Exit status

| Exit status of `run` and `resume` | Meaning |
|---|---|
| 0 | The turn completed |
| 1 | It failed, ran into its time limit, or was ended because a request could not be refused |
| 2 | The command line was wrong, or no session matches the id |
| 130 | Cancelled with Ctrl+C |
| 143, 129, 131 | Cancelled by a TERM, HUP or QUIT signal |
| 141 | The reader of the output had gone away (`roguescientist run "..." \| head`) |

A signal cancels the turn, stops the agent and leaves the session closed,
not marked as working. A run started under `nohup` ignores HUP, as nohup
intends.

## Environment variables

### Home, start and agents

| Variable | What it does |
|---|---|
| `ROGUESCIENTIST_HOME` | Directory for the database, config, logs, exports and worktrees |
| `ROGUESCIENTIST_STARTUP=restore` | Restore last time's tabs and panes on this launch, whatever `startup` says |
| `ROGUESCIENTIST_DISCOVERY=off` | Do not look at other applications' session histories |
| `ROGUESCIENTIST_PROVIDERS` | Comma-separated provider ids to load (for tests and sandboxes) |
| `ROGUESCIENTIST_SIM=1` | Enable the scripted test agent |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR` | Honoured when looking for native histories |

### Research and compute

| Variable | What it does |
|---|---|
| `ROGUESCIENTIST_SEARCH` | Which services carry an agent's search of the web: a comma-separated list of their ids (`claude-cli`), `off` for no search, or `sim` for a simulated search that asks nothing of the web |
| `ROGUESCIENTIST_SEARCH_MODEL` | The model that wraps a search carried by the Claude subscription (default: its lightest, `haiku`) |
| `ROGUESCIENTIST_SURVEY` | `off` starts no literature survey, also when the lead asks for one |
| `ROGUESCIENTIST_SURVEY_MODEL` | The model of the lead's agent that writes the literature survey (default: the lead's own model) |
| `ROGUESCIENTIST_FRESH_MODEL` | Where it is set, names the model of the long question an agent is asked when it only thinks, in place of its usual model. See [Agents in research](#agents-in-research) |
| `ROGUESCIENTIST_LOCAL_CPU_ONLY=1` | Restrict Rogue Scientist Compute to this computer: no job is sent to Kaggle, Colab or Hugging Face |

### The screen

| Variable | What it does |
|---|---|
| `ROGUESCIENTIST_CHARTS=blocks` | Draw a board's charts as coloured half blocks also in a terminal that could show them as real pixels |
| `ROGUESCIENTIST_BOARD_FEEDBACK=off` | Do not tell an agent what of its board could not be drawn |
| `ROGUESCIENTIST_AGENT_ICONS=off` | Draw no company icons beside agents and services |
| `ROGUESCIENTIST_REDUCE_MOTION=1` | The glint across the goggles of the character on the welcome screen does not move |

### Keys of model services

A key in one of these takes precedence over the stored one. See
[Endpoints](#endpoints).

| Variable | Service |
|---|---|
| `OPENROUTER_API_KEY` | OpenRouter |
| `NVIDIA_API_KEY` | NVIDIA |
| `GEMINI_API_KEY` or `GOOGLE_API_KEY` | Gemini API |
| `ZAI_API_KEY`, with `ZAI_CODING_PLAN=1` for a key of the GLM Coding Plan | Z.ai |
| `GROQ_API_KEY` | Groq |

### For tests

| Variable | What it does |
|---|---|
| `ROGUESCIENTIST_CODEX_MAX_INPUT` | The number of characters Codex is taken to accept at once (1048576), so that the shortening of a long conversation can be seen early |
| `ROGUESCIENTIST_PLATEAU`, `ROGUESCIENTIST_PLATEAU_TRIES`, `ROGUESCIENTIST_PLATEAU_PACE` | When a score counts as standing still, where Rogue Scientist steps in by itself (`helpers: off`) |
| `ROGUESCIENTIST_AGAIN_MINUTES` | The time between two rounds of minds from outside at a standstill, which is also the time a slow stretch of the best score has to last before it is said. Without it, the time of a research path and an hour at least |
| `ROGUESCIENTIST_KEEP_WAIT_MS` | How long after a turn's end an agent that is kept at a goal is told to go on (3500) |
| `ROGUESCIENTIST_SIM_STANDINS=1`, `ROGUESCIENTIST_SIM_SPEED` | Scripted stand-ins in place of the real agents, and how fast they answer |

### Set by Rogue Scientist

These are set by Rogue Scientist or its launcher (`bin/roguescientist`) and
are not settings.

| Variable | Given to | What it holds |
|---|---|---|
| `ROGUESCIENTIST_METRICS_FILE` | A compute job | Where to write live metrics |
| `ROGUESCIENTIST_ARTIFACT_DIR` | A compute job | Where to put files that should come back |
| `ROGUESCIENTIST_JOB_ID` | A compute job | The job's own id |
| `ROGUESCIENTIST_SESSION_ID` | A command an agent runs | The conversation it belongs to |
| `ROGUESCIENTIST_LAUNCH_CWD` | The program the launcher starts | The directory `roguescientist` was called from |
| `ROGUESCIENTIST_HUP_IGNORED` | The program the launcher starts | Whether a hangup was already being ignored |

The launcher starts Bun in Rogue Scientist's own directory, so a project's
`.env`, `bunfig.toml` and `tsconfig.json` never apply to Rogue Scientist.

## Files Rogue Scientist writes

### In the home

Everything below is under `~/.roguescientist/`.

| File or folder | What it is |
|---|---|
| `config.yaml` | The settings file this page describes |
| `config.yaml.bak` | Your hand-written file, kept before Settings first rewrote it |
| `roguescientist.db` | SQLite: sessions, transcripts, event log, inbox, layout, runs, goals |
| `roguescientist.db.<id>.lock` | One for each Rogue Scientist process that is running: how another one tells a turn that is still running from one whose process is gone |
| `logs/roguescientist.log` | Internal errors |
| `prices.json` | Yours to write, and read if it is there: list prices of models for the Spent pane, looked at before the ones built in |
| `exports/` | Conversations exported to Markdown |
| `worktrees/` | Git worktrees created for isolated collaboration runs |
| `compute/` | A record for every job and lease, and the workers' own files |
| `boards/` | Each conversation's board as the agent can open it (text and pictures) |
| `results/` | For each directory with a score file: where every row came from, and the code of each best row |
| `judges.json`, `disproved.json` | The person's judge for a directory, and the rows it did not confirm |

`prices.json` is a list of rows like the one below: dollars for a million
tokens, "model" a model's name or a part of it.

```json
{"model": "kimi", "input": 0.6, "cached": 0.1, "output": 2.5}
```

### In a project

| Folder | What it is |
|---|---|
| `.roguescientist-compute/JOB_ID/` | What each job wrote, its log and metrics |
| `.roguescientist-research/` | Downloaded inputs and prepared releases |

Beyond that Rogue Scientist writes nowhere else, with one exception: a
collaboration run with a worktree for each agent adds those worktrees and
their branches to the project's own git repository (`git worktree add`),
because that is where a worktree is recorded.

Agents write wherever you allow them to. Other applications' session files
are only read.

### A database that cannot be used

A database that is damaged, was made by something else, or cannot be written
is named in plain words with what to do about it, and is never deleted or
replaced.
