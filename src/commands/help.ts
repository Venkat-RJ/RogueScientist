/** What `roguescientist help` and `roguescientist COMMAND --help` say. */
import pkg from "../../package.json"
import { GOOGLE_KEYS_URL } from "../providers/google"
import { GROQ_KEYS_URL } from "../providers/groq"
import { HF_TOKENS_URL } from "../providers/huggingface"
import { NVIDIA_KEYS_URL } from "../providers/nvidia"
import { ZAI_KEYS_URL } from "../providers/zai"

/** The version of Rogue Scientist, as its package says. */
export const SCORE_HELP = `roguescientist score [status | add [options]]

Reads or safely appends to roguescientist-score.jsonl in the working directory.
Using "score add" acquires a lockfile so concurrent research paths never interleave
or corrupt rows, validates fields, and fills --path automatically inside a path.

Examples
  roguescientist score add --score 0.842 --baseline 0.842 --goal max --name val_auc --noise 0.002 --note "baseline lightgbm"
  roguescientist score add --score 0.851 --note "added target encoding" --extra '{"model":"lgb_v2","preds":"out/p2.csv"}'
  roguescientist score add --score 0.86 --origin outside --source "public notebook" --note "replayed locally"
  roguescientist score add --note "No changed predictions"
  roguescientist score add --retracts 2 --note "leaked validation fold"

Options
  --score <N|nan|inf|-inf>   numeric score of the attempt
  --goal <min|max>           direction of improvement (min or max)
  --name <metric>            name of the measure
  --baseline <N>             baseline score for this measure
  --noise <N>                empirical noise floor (>= 0)
  --path <name>              research path name (inferred automatically inside a path)
  --note <text>              short note on what was tried or learned
  --origin <own|outside|reference>  origin of the result (outside/reference requires --source)
  --source <text>            citation, URL, or file for outside/reference results
  --breaks <rule>            task rule intentionally broken by this attempt
  --job <id>                 compute job id (job-...)
  --retracts <row>           1-based row number to retract (requires --note)
  --extra <json>             JSON object of additional columns (model, preds, seed, etc.)
  --cwd <dir>                project directory (default: current directory)
  --as <sessionId>           session id for inferring path name
  --json                     machine-readable JSON output
`
export const VERSION = pkg.version

export const HELP = `Rogue Scientist ${VERSION}

Usage
  roguescientist                            open the Ghostty workspace in this directory
  roguescientist --cwd <dir>                open it in another directory
  roguescientist run "<prompt>"             run one turn without the interface and print the answer
  roguescientist sessions                   list Rogue Scientist, Claude Code and Codex sessions
  roguescientist resume <id> ["prompt"]     continue a session: headless with a prompt, in the interface without
  roguescientist status                     show agents, sessions and anything waiting for you
  roguescientist goal                       how the goal of the conversation working in this directory stands
  roguescientist spent                      what the research in this directory has used so far: time, tokens, compute and money
  roguescientist ideas ["an idea"]          for a research path: say what you are about to try, and see what the others are on
  roguescientist paths                      how every research path stands; roguescientist path NAME [all] gives what one has reported
  roguescientist lines [NAME]               the research paths in groups whose tasks say alike: what each took and what came of it
  roguescientist directions                 what minds from outside named as worth a look, and what became of each
  roguescientist think AGENT "question"     one question to an agent that only thinks, and its answer
  roguescientist survey ["what to look for"]
                                            for the agent that leads: a literature survey of what is published, or how it stands
  roguescientist score add [options]        append one validated row to roguescientist-score.jsonl safely under a lock
  roguescientist path end NAME ["why"]      for the agent that leads: end one of its research paths before its time is up
  roguescientist openrouter [login|models]  connect an account or list free models
  roguescientist nvidia [login|models|logout]  give Rogue Scientist your NVIDIA key, or list the models NVIDIA hosts
  roguescientist google [login|models|logout]  give Rogue Scientist your Google AI Studio key, or list the Gemini models it reaches
  roguescientist zai [login|models|logout]  give Rogue Scientist your Z.ai key, or list the GLM models it reaches
  roguescientist groq [login|models|logout]  give Rogue Scientist your Groq key, or list the models Groq hosts
  roguescientist huggingface [login|models|logout]
                                            give Rogue Scientist your Hugging Face token, or list the open models it reaches
  roguescientist research                   discover and retrieve research inputs
  roguescientist compute                    manage experiment resources and jobs
  roguescientist config [path|check]        show where the config file is, or validate it
  roguescientist help [command]             this text, or one command in full (the same as: roguescientist <command> --help)
  roguescientist help blocks                optional reply and Board formats with examples
  roguescientist version                    print the version

Options
  --provider <id>      run: codex-cli, claude-cli, antigravity, openai, anthropic, openrouter, nvidia, google, zai, groq, huggingface or a configured model endpoint
  --model <name>       run: model for that agent
  --cwd <dir>          working directory. For sessions: the directory that --here means
  --permission <mode>  run, resume: allow-all | ask | accept-edits | read-only
                       (default: from config, which starts as allow-all)
  --allow-all          run, resume: allow every permission request, whatever the config says
  --json               machine-readable output (JSON, or JSON lines for run and resume)
  --provider <id>      sessions: only this source
  --search <text>      sessions: filter by title, directory or model
  --limit <n>          sessions: how many to list (default 30)
  --here               sessions: only this directory

Options follow the command, written --name <value> or --name=<value>. An option the
command does not have is refused, never ignored. After --, everything is the prompt.

In allow-all mode, which is what a new installation starts with, every request an
agent makes is allowed and reported. In the other modes a request that needs an
answer is put to you at the terminal; without a terminal on stdin it is denied
and reported. read-only allows no change in any case.
`
export const RUN_HELP = `roguescientist run [options] "<prompt>"

Runs one turn without the interface and prints the answer. The session is stored: it
appears in roguescientist sessions and can be continued with roguescientist resume. Without a prompt on
the command line the prompt is read from standard input: roguescientist run < prompt.txt

Options
  --provider <id>      codex-cli, claude-cli, antigravity, openai, anthropic, openrouter, nvidia, google, zai, groq, huggingface or a configured endpoint
                       (default: from config)
  --model <name>       model for that agent
  --cwd <dir>          directory the agent works in (default: the current one)
  --permission <mode>  allow-all | ask | accept-edits | read-only (default: from config)
  --allow-all          allow every permission request, whatever the config says
  --json               JSON lines: each finished item, then one line of type "result"
  --                   end of the options: everything after it is the prompt

A prompt may begin with a list dash or a rule (dashes, then white space). One that begins
the way an option does (-x, --name) needs -- before it, or is given on standard input.

A permission request that needs an answer is asked on the terminal, and end of input
(Ctrl+D) at the question counts as no. With --json, or without a terminal on stdin,
nobody is asked: the request is denied and reported. When an agent's request has no
answer that refuses it, a no ends the turn (exit status 1).

Ctrl+C, or a TERM, HUP or QUIT signal, cancels the turn and stops the agent. A run started
under nohup ignores HUP, as nohup intends. When the reader of the output has gone away
(roguescientist run "..." | head), the turn is cancelled at the next piece of output.

Exit status: 0 the turn completed, 1 it failed or ran into its time limit, 2 the command
line was wrong, 130 cancelled (143 after TERM, 129 after HUP, 131 after QUIT, 141 when the
reader of the output had gone away).
`
export const RESUME_HELP = `roguescientist resume <id> ["<prompt>"] [options]

Continues a session. <id> is a Rogue Scientist session id or the id the agent's own program gave
the session, or the start of either when only one session begins that way. roguescientist sessions
lists them. Rogue Scientist keeps the working directory and conversation history.

With a prompt, one turn runs without the interface, as with roguescientist run:
  --provider <id>      continue with this model provider
  --model <id>         use this model for the next turn
  --permission <mode>  allow-all | ask | accept-edits | read-only (default: from config)
  --allow-all          allow every permission request, whatever the config says
  --json               JSON lines: each finished item, then one line of type "result"
  --                   end of the options: what follows is the id and the prompt

Without a prompt, the session opens in the interface:
  --cwd <dir>          directory the interface opens in (default: the current one)

Exit status with a prompt: as for roguescientist run. 2 also when no session matches.
`
export const SESSIONS_HELP = `roguescientist sessions [options]

Lists sessions, newest first: those started in Rogue Scientist and those found in the history of
Claude Code, Codex and other agents. Times are local time.

Options
  --provider <id>      only this agent's sessions (claude, codex, ...), or roguescientist for
                       the ones started in Rogue Scientist
  --search <text>      only sessions whose title, directory, agent or model has every word
  --limit <n>          how many to list (default 30)
  --here               only sessions of the current directory
  --cwd <dir>          with --here: sessions of that directory instead
  --json               a JSON array instead of the table
`
export const SPENT_HELP = `roguescientist spent [--json]

What the research in this directory has used so far, from its record: the time it was worked on, the time its
agents were in turns, the tokens they sent and got back by model, the time its jobs ran by where, and money.
Money is two figures: what was paid, and what the tokens come to at list price (what each service's paid API
would charge, which a plan does not bill). The Spent pane shows the same while the research runs.
`
export const GOAL_HELP = `roguescientist goal [--as SESSION] [--cwd DIR] [--json]

Says how the goal of the conversation working in this directory stands: what it is,
until when it is open and how much time is left, the best score and the attempts so
far, the jobs that run now, which connected machine runs nothing, each sub agent of
the conversation (at work, ended, or failed and why), and the agents that were offered
and have had no path yet. An agent kept at a goal asks
this whenever it wants to know; Rogue Scientist does not say it unasked.

Options
  --as SESSION         show only this conversation's goal or its lead's goal
  --cwd DIR            look for a goal in this directory or a parent directory
  --json               the same as one JSON object
`
export const STATUS_HELP = `roguescientist status [--json]

Shows the agents Rogue Scientist found, the default for new conversations, how many sessions
there are, what is waiting for you, and recent collaboration runs. For a conversation at
work in a directory with a score file, the best row and where it came from: which
conversation wrote it, in which turn and when, and where the code it ran is saved.

Options
  --json               the same as one JSON object
`
export const CONFIG_HELP = `roguescientist config [check] [--json]
roguescientist config path

  roguescientist config           show where the config file is and what is wrong in it, if anything
  roguescientist config check     the same
  roguescientist config path      print only the path

Options
  --json               the path, whether the file exists and the problems, as JSON

Exit status: 1 when the file has errors, 0 otherwise.
`
export const IDEAS_HELP = `roguescientist ideas ["what you are about to try"] [--as ID] [--json]

With words: notes the idea you are taking up, in one line, for the path you work on,
and shows what the other paths of this work are on now, and what was said or written
in the score file that reads like it. Each row of the score file is said as it stands:
its score, or that it was taken back and why, that it is a note with no score, a
result from outside, or failed. Say it before you run it. Without words: lists what
every path has said. Nothing is decided or refused here.

  --as <id>            the conversation you are, when Rogue Scientist cannot tell (it is in your task)
  --json               as JSON: "close" holds the lines, "rows" each close row of the score
                       file with whether it counts and why not
`
export const SURVEY_HELP = `roguescientist survey ["what to look for"] [--as ID]

With words, the agent that leads asks for a literature survey: another agent searches the
web for what is published on the problem and on what the words name, reads the works and
notes each in the project's record by its line of work (.roguescientist-research/prior-work/).
It has the time every research path has, runs no experiment and changes no file of the
work. Nothing waits for it, and its report reaches the agent that leads when it ends,
with what the record then holds. One survey is at work at a time.

Alone, it says how the survey of this project stands and what the record holds.

Exit status: 0 asked, or said how it stands, 1 it was not asked (the reason is said).
`
export const THINK_HELP = `roguescientist think AGENT "question" [--model NAME] [--as ID]

Puts one question to an agent and prints its answer. The agent only thinks: it has no
tools, sees nothing of this work and reads no file, so the question has to hold all it
needs to know. It answers once, and nothing is sent to anyone.

Rogue Scientist ends the question with what it asks of every mind from outside: a line
for each direction the answer names, and a line for each other thing it thought of and
left out. Both are kept as rows (roguescientist directions).

This is how the agents the person keeps for thinking are reached (the settings
thinks_only, research_roles and model_roles): no research path is given to them.
roguescientist think alone lists them with their models that are asked. A model the person
gives research paths only, or does not use, is not asked. The question can also come on standard input: roguescientist think AGENT < file.

Exit status: 0 it answered, 1 it did not (the reason is said), 2 the command line was
wrong.
`
export const LINES_HELP = `roguescientist lines [NAME] [--as ID] [--json]

roguescientist lines puts the research paths of this work in groups whose tasks say alike, and
says of each group how many attempts it took, what share of all attempts that is, and
how many of its paths wrote a score that was the best of the run when it was written.
A group is a line of work and is known by its latest path. Lines with a path at work
come first, then those that took the most attempts.

The groups are made by counting the words of the tasks: two tasks are alike when they
share words that few other tasks have. It knows what a path was asked, and nothing of
what the path found.

roguescientist lines NAME names the paths of the line that path is in, each with its attempts,
when it began, and the earlier path whose task is nearest to its own.

  --as <id>            the conversation you are, when Rogue Scientist cannot tell
  --json               machine-readable
`
export const DIRECTIONS_HELP = `roguescientist directions [--as ID] [--json]
roguescientist directions aside NAME "why" [--as ID]
roguescientist directions done NAME "what it showed" [--as ID]
roguescientist directions add NAME "what would be tried" [--as ID]

roguescientist directions lists what minds from outside named as worth a look, a row each: its
name and the field it comes from, how many minds named it, and how it stands. A row is
taken by the research paths whose request said from="NAME", looked at by the one that
leads with what that showed, set aside with the reason that was given, or has no answer
yet. Rows with no answer come first.

The rows are read from the answers of the minds: each ends its answer with a line for
every direction it named. Two minds are taken to name one direction when the names
they gave share half their words.

A request for a research path whose from="NAME" names no row is not started. Nothing
else here holds a path back: what a new path joins by what its task says, and what
that line of work took and brought, is said with the result of the request.

roguescientist directions aside NAME "why" sets a row aside. Only the conversation that leads
can, and the reason is kept with the row.

roguescientist directions done NAME "what it showed" says that the one that leads looked at a
row itself, without a path, and keeps what it showed with the row.

roguescientist directions add NAME "what would be tried" adds a row of the one that leads: a
direction it thought of itself, in two to five words, with one sentence on it. It has
no answer until a path takes it up or it is set aside, like every other row.

A row may also be one a mind thought of and left out of what it named: each mind is
asked to end its answer with a line for those too. No row is cut or dropped, however
many there are.

  --as <id>            the conversation you are, when Rogue Scientist cannot tell
  --json               machine-readable

Exit status: 0 said or done, 1 no row has that name, 2 the command line was wrong.
`
export const PATH_HELP = `roguescientist paths [all] [--as ID] [--json]
roguescientist path NAME [all] [--as ID] [--json]
roguescientist path end NAME ["why"] [--as ID]

roguescientist paths says how every research path of this work stands, a line for each: whether
it is at work and how much of its time is left, what it wrote in the score file, and
how its last report begins. What a path reports is kept in the record and sent to
nobody, so this is where it is read.

roguescientist path NAME gives what that path has reported: its last report whole and those
before it by how they begin. With "all", every report whole.

roguescientist path end NAME is for the agent that leads work in the Laboratory: it ends one of
its research paths by name. A path of an open goal goes on after each report until its
time is up; this is how it is ended sooner. It finishes the turn it is in and is asked
for nothing further.

  --as <id>            the conversation you are, when Rogue Scientist cannot tell
  --json               machine-readable
`
/** What each command accepts. An option that is not in its list is refused. */
export const GROQ_HELP = `roguescientist groq login    Paste the key you made at ${GROQ_KEYS_URL}. It is not shown while you paste it, it is
                     checked by asking Groq for its list of models, and it is kept in the credential store of
                     this computer.
roguescientist groq models   List the models Groq hosts that an agent can be.
roguescientist groq logout   Forget the stored key.

A key in GROQ_API_KEY is used before the stored one.
`
export const HUGGINGFACE_HELP = `roguescientist huggingface login    Paste a token you made at ${HF_TOKENS_URL}, of a kind that may make calls to
                            Inference Providers. It is not shown while you paste it, it is checked by asking
                            Hugging Face whose it is, and it is kept in the credential store of this computer.
roguescientist huggingface models   List the open models Hugging Face reaches, with what a million tokens cost.
roguescientist huggingface logout   Forget the stored token.

Every request is paid from the credit on your Hugging Face account. A token in HF_TOKEN is used first, then
the stored one. With neither, Rogue Scientist uses the sign-in that Hugging Face's own command keeps on this computer
(hf auth login), so no token has to be pasted where that sign-in may make calls to Inference Providers.
`
export const ZAI_HELP = `roguescientist zai login    Paste the key you made at ${ZAI_KEYS_URL}, and say whether it is of a GLM Coding Plan
                    (Z.ai serves those keys at another address). The key is not shown while you paste it, it is
                    checked by asking Z.ai for its list of models, and it is kept in the credential store of
                    this computer.
roguescientist zai models   List the GLM models the key reaches that an agent can be.
roguescientist zai logout   Forget the stored key.

A key in ZAI_API_KEY is used before the stored one, with ZAI_CODING_PLAN=1 for a key of the plan.
`
export const GOOGLE_HELP = `roguescientist google login    Paste the key you made at ${GOOGLE_KEYS_URL}. It is not shown while you paste it,
                       it is checked by asking Google for its list of models, and it is kept in the credential
                       store of this computer.
roguescientist google models   List the Gemini models the key reaches that an agent can be.
roguescientist google logout   Forget the stored key.

A key in GEMINI_API_KEY or GOOGLE_API_KEY is used before the stored one.
`
export const NVIDIA_HELP = `roguescientist nvidia login    Paste the key you made at ${NVIDIA_KEYS_URL}. It is not shown while you paste it,
                       it is checked with one request, and it is kept in the credential store of this computer.
roguescientist nvidia models   List the models NVIDIA hosts that an agent can be.
roguescientist nvidia logout   Forget the stored key.

A key in NVIDIA_API_KEY is used before the stored one.
`
