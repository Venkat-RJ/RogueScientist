# Model providers

Which models you can connect, what each needs, and how Rogue Scientist
runs them. Each provider uses its own account, available models and quota.

On this page:
[Choose a model](#choose-a-model) ·
[Connect a provider](#connect-a-provider) ·
[How each provider is run](#how-each-provider-is-run) ·
[GPT via Codex in detail](#gpt-via-codex-in-detail)

## Choose a model

Open `F3` to choose the lead for a project.

**In an ordinary conversation** you can also send a helper task:

1. Open `F3` and highlight a provider and model.
2. Press `Ctrl+Y`.

The helper receives your task, works in the same project, and returns its
answer to the original lead. Helpers must be enabled.

**In Laboratory mode** the lead brings in other models by itself, as
research paths, and chooses the provider and model of each.

- Every model a provider offers is a choice of its own, so several paths
  can run on one provider with a different model each.
- No path is started on a provider whose usage limit is reached. The Sub
  agents pane says so and when the limit resets.

[How research runs](research.md)

**What the lead knows.** The lead receives the provider IDs and model IDs
available in the picker when its connection opens. GPT choices come from
the installed Codex CLI’s refreshed OpenAI catalog. After a rescan changes
those choices, Rogue Scientist supplies the updated list on the next turn.

In an interactive conversation with helpers enabled, the lead can choose a
specific provider and model for a task and explain why it chose them. You
can also pick the helper yourself. A headless lead can describe the
catalog; the interactive workspace handles delegation.

## Connect a provider

| Provider | Select | To connect |
| --- | --- | --- |
| Google via Antigravity | `antigravity` | Install and sign in to the official Antigravity CLI (`agy`) |
| GPT via Codex | `codex-cli` | Sign in to ChatGPT through Codex CLI 0.174.0. Rogue Scientist detects the login |
| Claude subscription | `claude-cli` | Sign in to Claude Code. Rogue Scientist detects the local login |
| Grok via Grok Build | `grok-cli` | Install xAI's own command (`curl -fsSL https://x.ai/cli/unified/install.sh \| bash`) and sign in once by starting `grok` |
| OpenAI API | | Set `OPENAI_API_KEY` |
| Anthropic | | Set `ANTHROPIC_API_KEY` |
| OpenRouter | | Sign in from F3 or set `OPENROUTER_API_KEY` for the built-in free-model route |
| Gemini API | `google` | Make a key in Google AI Studio and run `roguescientist google login`, or set `GEMINI_API_KEY` |
| Z.ai | `zai` | Make a key at z.ai and run `roguescientist zai login`, or set `ZAI_API_KEY` |
| Groq | `groq` | Make a key at console.groq.com and run `roguescientist groq login`, or set `GROQ_API_KEY` |
| Hugging Face | `huggingface` | Nothing to do where you are signed in with Hugging Face's own command (`hf auth login`). Or run `roguescientist huggingface login`, or set `HF_TOKEN` |
| NVIDIA | `nvidia` | Make a key at build.nvidia.com and run `roguescientist nvidia login`, or set `NVIDIA_API_KEY` |
| Local or custom endpoint | | Set `endpoints.<id>.base_url` and optionally `models` and `api_key_env` |

### What to know about each

**Google via Antigravity.** Rogue Scientist checks `agy usage` and lists
the models from `agy models` in every project. Select it as lead or
helper. The share used of the four windows `agy usage` prints (a week and
five hours, for Gemini and for Claude and GPT) is read at the start and
after each turn, and shown like Codex's and Claude's.

**Claude subscription.** Rogue Scientist uses one tool-disabled CLI turn
per model request.

**Grok via Grok Build.** Rogue Scientist reads the sign-in and the models
from `grok models` and the plan from `grok usage`. It starts the command
for one turn per model request, in an empty directory, with none of its
own tools.

- A key for xAI's paid API is never passed to it.
- Grok takes no reasoning effort and puts its own instructions before
  Rogue Scientist's.
- On the plan it reported as "Free" one reply took about 4% of the
  allowance (2026-12-09).

**Anthropic.** Rogue Scientist uses Anthropic’s OpenAI-compatible chat
endpoint.

**Gemini API.** Rogue Scientist lists the Gemini models the key reaches.
It is counted by Google apart from Antigravity.

**Z.ai.** Rogue Scientist lists the GLM models the key reaches. A key of a
GLM Coding Plan goes to Z.ai's address for that plan.

**Groq.** Rogue Scientist lists the models Groq hosts that an agent can
be. Groq counts requests and tokens by the minute and by the day for each
model.

**Hugging Face.** Where you are signed in with `hf auth login`, Rogue
Scientist uses that sign-in, the one its jobs use. To give a token of its
own, make one at huggingface.co/settings/tokens that may make calls to
Inference Providers. Rogue Scientist lists the open models the router
reaches (103 on 2026-12-09), each with what a million tokens cost.

> This is the one model service that is paid for: every request is taken
> from the credit on your Hugging Face account, at the price of the
> provider that answers. It is kept for thinking (`thinks_only`).

**NVIDIA.** Rogue Scientist lists the models NVIDIA hosts that an agent
can be, of NVIDIA and of other makers.

[Endpoint configuration](configuration.md#endpoints)

## How each provider is run

| Provider | Who runs the tools |
| --- | --- |
| Model endpoints, Codex-backed GPT and Claude-backed models | Rogue Scientist executes the tool calls |
| Antigravity | It uses its own tools and reports calls and permission requests to Rogue Scientist |

Antigravity is started with the home the window runs on
(`ROGUESCIENTIST_HOME`), the Rogue Scientist settings every other agent's
commands get, and the id of the conversation it serves, so the
`roguescientist` commands its own tools run read the same run as the
window. No key is passed on (`googleEnv` in `src/providers/antigravity.ts`).

`F3` can change the Gemini model between turns. Moving a started
conversation between Antigravity and another provider opens a handoff with
a summary for you to review.

**Sign-ins.** On startup and rescan, Rogue Scientist checks installed
clients with `codex login status` and `claude auth status --json`.
Confirmed subscription sign-ins appear on Home and in
`roguescientist status`. The model picker shows whether Rogue Scientist
can also call that provider directly.

**Claude subscription.** It runs through the installed client with its own
tools disabled.

**Earlier conversations.** Older CLI conversations are readable as
history. A handoff can copy context into a new Rogue Scientist
conversation. The separate Rogue Scientist ChatGPT sign-in is disabled.

## GPT via Codex in detail

Rogue Scientist keeps the Codex CLI running in its server mode in a
temporary directory, with a restricted model catalog and native tools
disabled. Each conversation is one thread in it that is kept in memory
only.

- **What is sent.** The first call carries the whole conversation and each
  later call only what was added, so that the service reads what it has
  read before from its cache.
- **What is reported.** Every reply says in the activity log how many
  input tokens it had, how many of them were read from cache and how much
  of the plan's allowance is used.
- **Your Codex settings.** The person's own tool servers and end-of-turn
  program in their Codex settings are switched off for it.
- **Too many requests.** When the service answers that there are too many
  requests at once, the call waits and is tried again, and the
  conversation shows the wait.
- **A failed call** says why in Codex's own words.
- **Size.** Codex takes 1,048,576 characters at once. A conversation that
  outgrows this is shortened in what the model is sent, with a notice.
- **Versions.** Other Codex versions stay unavailable until their tool
  configuration has been verified.

If the server mode cannot be started, Rogue Scientist starts the CLI for
each reply with the whole conversation, as it did until 2026-12-09, and
says so.

[Earlier test results](testing.md)
