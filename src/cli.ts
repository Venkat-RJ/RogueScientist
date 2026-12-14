/**
 * Headless commands. They use the same Lab, store and providers as the terminal
 * UI, so anything started here shows up in the session browser afterwards.
 */
import { agentMark } from "./ui/kit/marks"
import { spentOf, spentSaid } from "./board/spent"
import { appendFileSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve, sep } from "node:path"
import pkg from "../package.json"
import { boot } from "./boot"
import type { Item, PermissionMode, SessionRecord, Provider } from "./core/types"
import { Store, StoreError } from "./store/db"
import { configPath, dbIn, dbPath, expandHome, homeWhere, logDir, tildify } from "./store/paths"
import { limitsLine, limitWords, stillReached } from "./providers/limits"
import { asksOf } from "./compute/share"
import { bestScore, endless, goalStands, goneOf, paceRound, paceWith, type KeptSaved } from "./board/keep"
import { bestRow } from "./board/judge"
import { provenanceLine, provenanceOf } from "./board/provenance"
import { connectOpenRouter } from "./providers/openrouter-auth"
import { freeOpenRouterModels } from "./providers/openrouter"
import { connectNvidia, forgetNvidiaKey, nvidiaKey, nvidiaModels, NVIDIA_KEYS_URL } from "./providers/nvidia"
import { connectZai, forgetZaiKey, zaiKey, zaiModels, ZAI_KEYS_URL } from "./providers/zai"
import { connectGroq, forgetGroqKey, groqKey, groqModels, GROQ_KEYS_URL } from "./providers/groq"
import { connectHuggingFace, forgetHuggingFaceKey, huggingFaceKey, huggingFaceModels, HF_TOKENS_URL } from "./providers/huggingface"
import { connectGoogle, forgetGoogleKey, googleKey, googleKeyEnv, googleModels, GOOGLE_KEYS_URL } from "./providers/google"
import { RESEARCH_HELP, runResearchCli } from "./research/cli"
import { COMPUTE_HELP, runComputeCli } from "./compute/cli"
import { ComputeService } from "./compute/service"
import { machineNow, standsIdle } from "./compute/now"

const HELP = `Rogue Scientist ${pkg.version}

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

const RUN_HELP = `roguescientist run [options] "<prompt>"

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

const RESUME_HELP = `roguescientist resume <id> ["<prompt>"] [options]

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

const SESSIONS_HELP = `roguescientist sessions [options]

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

const SPENT_HELP = `roguescientist spent [--json]

What the research in this directory has used so far, from its record: the time it was worked on, the time its
agents were in turns, the tokens they sent and got back by model, the time its jobs ran by where, and money.
Money is two figures: what was paid, and what the tokens come to at list price (what each service's paid API
would charge, which a plan does not bill). The Spent pane shows the same while the research runs.
`
const GOAL_HELP = `roguescientist goal [--json]

Says how the goal of the conversation working in this directory stands: what it is,
until when it is open and how much time is left, the best score and the attempts so
far, the jobs that run now, which connected machine runs nothing, each sub agent of
the conversation (at work, ended, or failed and why), and the agents that were offered
and have had no path yet. An agent kept at a goal asks
this whenever it wants to know; Rogue Scientist does not say it unasked.

Options
  --json               the same as one JSON object
`
const STATUS_HELP = `roguescientist status [--json]

Shows the agents Rogue Scientist found, the default for new conversations, how many sessions
there are, what is waiting for you, and recent collaboration runs. For a conversation at
work in a directory with a score file, the best row and where it came from: which
conversation wrote it, in which turn and when, and where the code it ran is saved.

Options
  --json               the same as one JSON object
`

const CONFIG_HELP = `roguescientist config [check] [--json]
roguescientist config path

  roguescientist config           show where the config file is and what is wrong in it, if anything
  roguescientist config check     the same
  roguescientist config path      print only the path

Options
  --json               the path, whether the file exists and the problems, as JSON

Exit status: 1 when the file has errors, 0 otherwise.
`

/** Options that take no value. Every other option takes one. */
const SWITCHES = ["allow-all", "json", "here"]
const IDEAS_HELP = `roguescientist ideas ["what you are about to try"] [--as ID] [--json]

With words: notes the idea you are taking up, in one line, for the path you work on,
and shows what the other paths of this work are on now, so that no two run the same
experiment. Say it before you run it. Without words: lists what every path has said.
Nothing is decided or refused here.

  --as <id>            the conversation you are, when Rogue Scientist cannot tell (it is in your task)
  --json               the list as JSON
`

const THINK_HELP = `roguescientist think AGENT "question" [--model NAME] [--as ID]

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

const LINES_HELP = `roguescientist lines [NAME] [--as ID] [--json]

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

const DIRECTIONS_HELP = `roguescientist directions [--as ID] [--json]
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

While rows have no answer, a research path that joins the line of work with the most
attempts (roguescientist lines) is not started. The same holds while the best score
stands still, from when that was said until a real gain; a path that takes a row up
with from="NAME" starts.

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

const PATH_HELP = `roguescientist paths [all] [--as ID] [--json]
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

const MODES = ["allow-all", "ask", "accept-edits", "read-only"]
/** What each command accepts. An option that is not in its list is refused. */
const GROQ_HELP = `roguescientist groq login    Paste the key you made at ${GROQ_KEYS_URL}. It is not shown while you paste it, it is
                     checked by asking Groq for its list of models, and it is kept in the credential store of
                     this computer.
roguescientist groq models   List the models Groq hosts that an agent can be.
roguescientist groq logout   Forget the stored key.

A key in GROQ_API_KEY is used before the stored one.
`
const HUGGINGFACE_HELP = `roguescientist huggingface login    Paste a token you made at ${HF_TOKENS_URL}, of a kind that may make calls to
                            Inference Providers. It is not shown while you paste it, it is checked by asking
                            Hugging Face whose it is, and it is kept in the credential store of this computer.
roguescientist huggingface models   List the open models Hugging Face reaches, with what a million tokens cost.
roguescientist huggingface logout   Forget the stored token.

Every request is paid from the credit on your Hugging Face account. A token in HF_TOKEN is used first, then
the stored one. With neither, Rogue Scientist uses the sign-in that Hugging Face's own command keeps on this computer
(hf auth login), so no token has to be pasted where that sign-in may make calls to Inference Providers.
`
const ZAI_HELP = `roguescientist zai login    Paste the key you made at ${ZAI_KEYS_URL}, and say whether it is of a GLM Coding Plan
                    (Z.ai serves those keys at another address). The key is not shown while you paste it, it is
                    checked by asking Z.ai for its list of models, and it is kept in the credential store of
                    this computer.
roguescientist zai models   List the GLM models the key reaches that an agent can be.
roguescientist zai logout   Forget the stored key.

A key in ZAI_API_KEY is used before the stored one, with ZAI_CODING_PLAN=1 for a key of the plan.
`
const GOOGLE_HELP = `roguescientist google login    Paste the key you made at ${GOOGLE_KEYS_URL}. It is not shown while you paste it,
                       it is checked by asking Google for its list of models, and it is kept in the credential
                       store of this computer.
roguescientist google models   List the Gemini models the key reaches that an agent can be.
roguescientist google logout   Forget the stored key.

A key in GEMINI_API_KEY or GOOGLE_API_KEY is used before the stored one.
`
const NVIDIA_HELP = `roguescientist nvidia login    Paste the key you made at ${NVIDIA_KEYS_URL}. It is not shown while you paste it,
                       it is checked with one request, and it is kept in the credential store of this computer.
roguescientist nvidia models   List the models NVIDIA hosts that an agent can be.
roguescientist nvidia logout   Forget the stored key.

A key in NVIDIA_API_KEY is used before the stored one.
`
const COMMANDS = {
  run: { options: ["provider", "agent", "model", "cwd", "permission", "allow-all", "json"], help: RUN_HELP },
  resume: { options: ["provider", "model", "cwd", "permission", "allow-all", "json"], help: RESUME_HELP },
  sessions: { options: ["provider", "search", "limit", "here", "cwd", "json"], help: SESSIONS_HELP },
  status: { options: ["json"], help: STATUS_HELP },
  goal: { options: ["json"], help: GOAL_HELP },
  spent: { options: ["json"], help: SPENT_HELP },
  ideas: { options: ["json", "as"], help: IDEAS_HELP },
  path: { options: ["as", "json"], help: PATH_HELP },
  paths: { options: ["as", "json"], help: PATH_HELP },
  lines: { options: ["as", "json"], help: LINES_HELP },
  directions: { options: ["as", "json"], help: DIRECTIONS_HELP },
  think: { options: ["as", "model", "cwd"], help: THINK_HELP },
  config: { options: ["json"], help: CONFIG_HELP },
  research: { options: [], help: RESEARCH_HELP },
  openrouter: { options: [], help: "roguescientist openrouter login   Connect through your browser.\nroguescientist openrouter models  List free tool-capable models.\n" },
  nvidia: { options: [], help: NVIDIA_HELP },
  google: { options: [], help: GOOGLE_HELP },
  zai: { options: [], help: ZAI_HELP },
  groq: { options: [], help: GROQ_HELP },
  huggingface: { options: [], help: HUGGINGFACE_HELP },
  compute: { options: [], help: COMPUTE_HELP },
  help: { options: [], help: HELP },
  version: { options: [], help: `roguescientist version\n\nPrints the version of Rogue Scientist.\n` },
} satisfies Record<string, { options: string[]; help: string }>
type Command = keyof typeof COMMANDS
const isCommand = (name: string | undefined): name is Command => name !== undefined && Object.hasOwn(COMMANDS, name)
type Flags = Record<string, string | true>
type Next = number | { cwd: string; open?: string }

const out = (s: string) => process.stdout.write(s)
const err = (s: string) => process.stderr.write(s)

/** A wrong command line, or a failure the person can repair: said in plain words, and the exit status to end with. */
export class Stop extends Error {
  constructor(message: string, readonly status = 1) { super(message) }
}

/**
 * Text that came from a prompt, an agent or another program's history, as one line that is safe to print:
 * escape sequences and control characters in it would otherwise act on the terminal (clear it, retitle it).
 */
export const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -\/]*[@-~]/g, "").replace(/[\t\n\v\f\r]/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "")
const quoted = (s: string) => { const t = plain(s); return `"${t.length > 48 ? t.slice(0, 48) + "…" : t}"` }
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words.join(""))

/**
 * The hyphen, and the dashes a text program puts in its place when a command is typed or copied there (two hyphens
 * turn into one long dash). An option that arrives written with one of those was still meant as an option.
 */
const DASH = String.raw`-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D`
const DASHES = new RegExp(String.raw`^\s*[${DASH}]+`)
/**
 * Whether an argument has the shape of an option. Dashes followed by white space start text (a list item, a rule
 * above a heading), which no option does. Everything else that starts with a dash is held to be meant as an
 * option: when it is quoted together with its value ("--permission read-only"), and when another kind of dash
 * or white space got in at its start. Taken for a word, it would become part of the prompt, and the run would
 * start without what it asked for.
 */
const OPTION_LIKE = new RegExp(String.raw`^\s*[${DASH}]+(?![${DASH}\s])`)
const optionLike = (a: string | undefined) => a !== undefined && OPTION_LIKE.test(a)

/** Why an argument that looks like an option is not one of this command, and what was probably meant. */
function noSuchOption(command: string, arg: string, allowed: readonly string[]): string {
  const name = command ? `roguescientist ${command}` : "roguescientist"
  const key = arg.replace(DASHES, "").split("=")[0]! // the name after the dashes, however those were written
  const owners = (Object.keys(COMMANDS) as Command[]).filter(c => (COMMANDS[c].options as string[]).includes(key))
  // an option this command does have, but not written the way an option is
  const miswritten = !/^--(?!-)/.test(arg) && (allowed.includes(key) || key === "help" || (!command && key === "version"))
  const said = [owners.length && !miswritten ? `${name} has no option --${key}. It belongs to roguescientist ${listed(owners)}.` : `${name} has no option ${quoted(arg)}.`]
  if (miswritten) said.push(`The option of that name is written --${key}: two hyphens, with nothing before them.`)
  if (MODES.includes(key)) said.push(`For that permission mode, write: --permission ${key}`)
  if (!command) said.push("Without a command roguescientist opens the interface, which takes only --cwd <dir>. The options of a command follow the command.")
  if (command === "run" || command === "resume") said.push(`If this is where the prompt starts, put -- before it: ${name}${command === "resume" ? " <id>" : ""} -- "<prompt>"`)
  return said.join("\n")
}

/**
 * Split a command's arguments into options and words. Nothing is guessed and nothing is dropped: an option the
 * command does not have, a missing value or a second value for the same option ends the command before anything
 * has started. A restriction that was asked for and silently not applied (--permission=read-only, --read-only)
 * is the worst outcome.
 */
export function parseArgs(command: string, argv: string[], allowed: readonly string[]): { flags: Flags; rest: string[]; help: boolean } {
  const flags: Flags = {}, rest: string[] = []
  const end = argv.indexOf("--"), head = end < 0 ? argv : argv.slice(0, end)
  if (head.includes("--help") || head.includes("-h")) return { flags, rest, help: true }
  const wrong = (what: string): never => { throw new Stop(`${what}\nIts options are listed by: roguescientist ${command ? command + " " : ""}--help`, 2) }
  for (let i = 0; i < head.length; i++) {
    const a = head[i]!
    if (!optionLike(a)) { rest.push(a); continue }
    const eq = a.indexOf("="), key = a.startsWith("--") ? a.slice(2, eq < 0 ? undefined : eq) : ""
    if (!allowed.includes(key)) wrong(noSuchOption(command, a, allowed))
    if (SWITCHES.includes(key)) { if (eq >= 0) wrong(`--${key} takes no value.`); flags[key] = true; continue }
    if (Object.hasOwn(flags, key)) wrong(`--${key} is given twice. Give it once.`) // the second could undo what the first asked for
    // the word after an option is its value unless it looks like the next option: then the value was forgotten
    const dashed = eq < 0 && optionLike(head[i + 1])
    const value = eq >= 0 ? a.slice(eq + 1) : dashed ? "" : head[++i] ?? ""
    if (!value) wrong(`--${key} needs a value: --${key} <value>${dashed ? `\nA value that starts with a dash is written --${key}=<value>` : ""}`)
    flags[key] = value
  }
  return { flags, rest: end < 0 ? rest : [...rest, ...argv.slice(end + 1)], help: false }
}

/** --cwd as an existing directory, or the current one. The same test as the interface's new-tab dialog. */
function directory(value: string | true | undefined): string {
  if (typeof value !== "string") return process.cwd()
  const dir = resolve(expandHome(value))
  let found: "directory" | "file" | undefined
  try { found = statSync(dir).isDirectory() ? "directory" : "file" } catch { /* not there */ }
  if (found !== "directory") throw new Stop(`--cwd must name a directory that exists, and ${quoted(value)} ${found ? "is a file" : "does not exist"}.`, 2)
  return dir
}

/** What a turn was asked to run under, checked before anything starts. */
function turnOptions(flags: Flags): { mode?: PermissionMode; allowAll: boolean } {
  const mode = flags.permission
  if (mode !== undefined && !MODES.includes(mode as string)) throw new Stop(`--permission must be allow-all, ask, accept-edits or read-only, not ${quoted(String(mode))}.`, 2)
  return { mode: mode as PermissionMode | undefined, allowAll: flags["allow-all"] === true }
}

/** Run what the command line asks for. A number is the exit status; anything else means: open the interface. */
export async function runCli(argv: string[]): Promise<Next> {
  try { return await dispatch(argv) } catch (e) { return report(e) }
}

async function dispatch(argv: string[]): Promise<Next> {
  const [command, ...tail] = argv
  if (command === undefined || optionLike(command)) {
    const end = argv.indexOf("--"), head = end < 0 ? argv : argv.slice(0, end)
    if (head.includes("--version") || head.includes("-v")) { out(`${pkg.version}\n`); return 0 }
    const { flags, rest, help } = parseArgs("", argv, ["cwd"])
    if (help) { out(HELP); return 0 }
    if (rest.length) throw new Stop(`${quoted(rest[0]!)} comes after an option, where roguescientist does not expect it. The command comes first and its options follow, for example: roguescientist run --cwd <dir> "<prompt>"`, 2)
    return { cwd: directory(flags.cwd) }
  }
  if (!isCommand(command)) { err(`Unknown command ${quoted(command)}.\n\n${HELP}`); return 2 }
  if (command === "research") return runResearchCli(tail)
  if (command === "compute") return runComputeCli(tail)
  const { flags, rest, help } = parseArgs(command, tail, COMMANDS[command].options)
  if (help) { out(COMMANDS[command].help); return 0 }
  const json = flags.json === true
  const noWords = (hint = "") => { if (rest.length) throw new Stop(`roguescientist ${command} takes no arguments, and got ${quoted(rest.join(" "))}.${hint}`, 2) }

  switch (command) {
    case "help": {
      const about = rest[0]
      if (rest.length > 1 || (about !== undefined && !isCommand(about))) throw new Stop(`roguescientist help takes the name of one command (${listed(Object.keys(COMMANDS))}), and got ${quoted(rest.join(" "))}.`, 2)
      out(about ? COMMANDS[about].help : HELP)
      return 0
    }
    case "openrouter": {
      if (!rest.length) { out(COMMANDS.openrouter.help); return 0 }
      if (rest.length === 1 && rest[0] === "models") {
        for (const m of await freeOpenRouterModels()) say(m.id)
        return 0
      }
      if (rest.length !== 1 || rest[0] !== "login") throw new Stop(COMMANDS.openrouter.help, 2)
      say("Finish OpenRouter sign-in in your browser.")
      await connectOpenRouter()
      say("OpenRouter connected. Run roguescientist run --agent openrouter with your prompt.")
      return 0
    }
    case "nvidia": return keyCommand(rest, { name: "NVIDIA", agent: "nvidia", help: COMMANDS.nvidia.help, url: NVIDIA_KEYS_URL, env: () => (process.env.NVIDIA_API_KEY?.trim() ? "NVIDIA_API_KEY" : undefined), key: nvidiaKey, connect: connectNvidia, forget: forgetNvidiaKey, models: nvidiaModels })
    case "zai": return keyCommand(rest, { name: "Z.ai", agent: "zai", help: COMMANDS.zai.help, url: ZAI_KEYS_URL, env: () => (process.env.ZAI_API_KEY?.trim() ? "ZAI_API_KEY" : undefined), key: zaiKey, forget: forgetZaiKey, models: zaiModels,
      connect: async key => connectZai(key, await readYes("Is this key of a GLM Coding Plan? Press y for yes, any other key for a key paid from the balance of the account: ", process.env.ZAI_CODING_PLAN === "1") ? "coding" : "general") })
    case "huggingface": return keyCommand(rest, { name: "Hugging Face", agent: "huggingface", help: COMMANDS.huggingface.help, url: HF_TOKENS_URL, env: () => (process.env.HF_TOKEN?.trim() ? "HF_TOKEN" : undefined), key: huggingFaceKey, connect: connectHuggingFace, forget: forgetHuggingFaceKey, models: huggingFaceModels, word: "token" })
    case "groq": return keyCommand(rest, { name: "Groq", agent: "groq", help: COMMANDS.groq.help, url: GROQ_KEYS_URL, env: () => (process.env.GROQ_API_KEY?.trim() ? "GROQ_API_KEY" : undefined), key: groqKey, connect: connectGroq, forget: forgetGroqKey, models: groqModels })
    case "google": return keyCommand(rest, { name: "Google", agent: "google", help: COMMANDS.google.help, url: GOOGLE_KEYS_URL, env: googleKeyEnv, key: googleKey, connect: connectGoogle, forget: forgetGoogleKey, models: googleModels })
    case "version": noWords(); out(`${pkg.version}\n`); return 0
    case "config": {
      const what = rest[0] ?? "check"
      if (rest.length > 1 || (what !== "path" && what !== "check")) throw new Stop(`roguescientist config takes path or check, and got ${quoted(rest.join(" "))}.`, 2)
      if (what === "path") {
        if (json) throw new Stop("roguescientist config path prints one line of text. --json goes with roguescientist config check.", 2)
        out(configPath() + "\n")
        return 0
      }
      const { loadConfig } = await import("./config/config")
      const loaded = loadConfig()
      const failed = loaded.issues.some(i => i.level === "error") ? 1 : 0
      if (json) { out(JSON.stringify({ path: loaded.path, exists: loaded.exists, issues: loaded.issues }, null, 2) + "\n"); return failed }
      say(`${tildify(loaded.path)}${loaded.exists ? "" : " (not created yet; defaults are in use)"}`)
      for (const i of loaded.issues) say(`  ${i.level === "error" ? "error  " : "warning"}  ${i.path || "(file)"}: ${i.message}`)
      if (!loaded.issues.length) say("  no problems found")
      return failed
    }
    case "status": noWords(); return status(json)
    case "goal": noWords(); return goalNow(json)
    case "spent": noWords(); return spentNow(json)
    case "ideas": return ideasNow(rest.join(" "), typeof flags.as === "string" ? flags.as : undefined, json)
    case "path": return rest[0] === "end" || !rest[0] ? pathEnd(rest, typeof flags.as === "string" ? flags.as : undefined) : pathsNow(rest, typeof flags.as === "string" ? flags.as : undefined, json)
    case "think": return think(rest, { as: typeof flags.as === "string" ? flags.as : undefined, model: typeof flags.model === "string" ? flags.model : undefined, cwd: directory(flags.cwd) })
    case "paths": return pathsNow(rest[0] === "all" ? ["all"] : [], typeof flags.as === "string" ? flags.as : undefined, json)
    case "lines": return linesNow(rest[0], typeof flags.as === "string" ? flags.as : undefined, json)
    case "directions": return directionsNow(rest, typeof flags.as === "string" ? flags.as : undefined, json)
    case "sessions": {
      noWords(" To filter the list, use --search <text>.")
      const limit = flags.limit === undefined ? 30 : /^\d+$/.test(flags.limit as string) ? Number(flags.limit) : NaN
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Stop(`--limit must be a whole number of 1 or more, not ${quoted(String(flags.limit))}.`, 2)
      if (flags.cwd !== undefined && !flags.here) throw new Stop("--cwd names the directory that --here means, so it needs --here: roguescientist sessions --here --cwd <dir>", 2)
      return sessions(flags, limit, json, typeof flags.cwd === "string" ? resolve(expandHome(flags.cwd)) : process.cwd())
    }
    case "run": {
      if (flags.agent && flags.provider && flags.agent !== flags.provider) throw new Stop("Choose one provider with --provider.", 2)
      // everything that can be wrong with the command line is found before the prompt is read or anything starts
      const how = { ...turnOptions(flags), cwd: directory(flags.cwd), agent: (flags.provider ?? flags.agent) as string | undefined, model: flags.model as string | undefined, json }
      const prompt = rest.join(" ").trim() || (process.stdin.isTTY ? "" : (await Bun.stdin.text()).trim())
      if (!prompt) throw new Stop('roguescientist run needs a prompt: roguescientist run "explain this repository"', 2)
      return turn({ ...how, prompt })
    }
    case "resume": {
      const id = rest[0], prompt = rest.slice(1).join(" ").trim()
      if (!id) throw new Stop("roguescientist resume needs a session id. List them with: roguescientist sessions", 2)
      if (!prompt) {
        // the interface takes its permission mode from the config: an option that would only look applied is refused
        const unused = ["permission", "allow-all", "json", "provider", "model"].filter(k => Object.hasOwn(flags, k)).map(k => `--${k}`)
        if (unused.length) throw new Stop(`Without a prompt, roguescientist resume opens the session in the interface, where ${listed(unused)} would have no effect.\nTo run a turn here instead, add the prompt: roguescientist resume ${plain(id)} "<prompt>"`, 2)
        return { open: id, cwd: directory(flags.cwd) }
      }
      if (flags.cwd !== undefined) throw new Stop("--cwd has no effect on roguescientist resume with a prompt: the session continues in the directory it was started in.", 2)
      return turn({ ...turnOptions(flags), cwd: process.cwd(), json, prompt, resume: id, agent: flags.provider as string | undefined, model: flags.model as string | undefined })
    }
  }
}

/** One line of text output, without the control characters of whatever was stored or reported by another program. */
const say = (line = "") => out(plain(line) + "\n")

/** login, models and logout for a service whose key the person makes on its site and pastes here once. */
async function keyCommand(rest: string[], of: { name: string; agent: string; help: string; url: string; env: () => string | undefined; key: () => Promise<string | null>; connect: (key: string) => Promise<void>; forget: () => Promise<unknown>; models: () => Promise<Array<{ id: string; description?: string }>>; /** What this service calls it, where it is not a key. */ word?: string }): Promise<number> {
  if (!rest.length) { out(of.help); return 0 }
  if (rest.length !== 1 || !["login", "models", "logout"].includes(rest[0]!)) throw new Stop(of.help, 2)
  if (rest[0] === "models") {
    try { for (const m of await of.models()) say(of.word && m.description ? `${m.id}  (${m.description})` : m.id) } catch (e) { throw new Stop((e as Error).message, 1) }
    return 0
  }
  const env = of.env()
  if (rest[0] === "logout") {
    await of.forget()
    say(env ? `The stored key is forgotten. ${env} is still set in this shell, and Rogue Scientist uses it.` : `The stored ${of.name} key is forgotten.`)
    return 0
  }
  if (env) say(`${env} is set in this shell and is used before a stored key.`)
  else if (await of.key()) say("A key is stored already. The one you paste now replaces it.")
  const key = await readSecret(`Make a ${of.word ?? "key"} at ${of.url} and paste it here (it is not shown), then press Enter: `)
  try { await of.connect(key) } catch (e) { throw new Stop((e as Error).message, 1) }
  say(`${of.name} connected. Its models are in the model picker (F3). Try: roguescientist think ${of.agent} "What is 17 times 23?"`)
  return 0
}

/** One key pressed in answer to a question: y is yes. From a pipe there is nobody to ask, and `otherwise` is the answer. */
async function readYes(question: string, otherwise: boolean): Promise<boolean> {
  if (!process.stdin.isTTY) return otherwise
  err(question)
  return await new Promise<boolean>((resolve, reject) => {
    const take = (chunk: Buffer) => {
      const ch = chunk.toString("utf8")[0] ?? ""
      process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", take)
      err((ch === "y" || ch === "Y" ? "yes" : ch === "\x03" ? "" : "no") + "\n")
      if (ch === "\x03") reject(new Stop("Stopped. Nothing was saved.", 130)); else resolve(ch === "y" || ch === "Y")
    }
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on("data", take)
  })
}

/**
 * A line typed or pasted that is not shown: a key. From a terminal it is read key by key with the echo off; from a
 * pipe it is the first line. It is returned and never printed, logged or written to a file here.
 */
async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return ((await Bun.stdin.text()).split("\n")[0] ?? "").trim()
  err(prompt)
  return await new Promise<string>((resolve, reject) => {
    let got = ""
    const end = (then: () => void) => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", take); err("\n"); then() }
    const take = (chunk: Buffer) => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n") return end(() => resolve(got.replace(/\x1b\[[0-9;]*~/g, "").trim()))
        if (ch === "\x03" || ch === "\x04") return end(() => reject(new Stop("Stopped. Nothing was saved.", 130)))
        if (ch === "\x7f" || ch === "\b") got = got.slice(0, -1)
        else if (ch >= " " || ch === "\x1b") got += ch
      }
    }
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on("data", take)
  })
}
const two = (n: number) => String(n).padStart(2, "0")
/** A time as the person's own clock shows it. */
const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}` }

/**
 * roguescientist goal: how the goal stands, for the agent that asks from a shell of its own. Read from what the keeper
 * wrote down (the "kept:" record) and from the files of compute, so it opens nothing but the database.
 */
/** roguescientist path end NAME: the one that leads ends a research path that would otherwise go on (collab/helpers.ts). */
/**
 * One question to an agent that only thinks, answered in this process and printed. The person saw, 2026-12-09, of
 * the services with a small free allowance, that models used only to carry out experiments do not bring all the
 * difference there is between them. A research path is hundreds of replies; this is one. The one that leads asks
 * when it wants a view, and gets it where it asked: nothing is sent to anyone.
 */
async function think(words: string[], o: { as?: string; model?: string; cwd: string }): Promise<number> {
  const core = start({ cwd: o.cwd })
  const { lab } = core
  try {
    lab.store.writable()
    await lab.refreshProviders()
    const all = lab.modelChoices()
    const line = (p: Provider) => { const ids = lab.modelsFor(p.id, "think"); return `${p.id} (${p.name}${ids.length ? `; models: ${ids.join(", ")}` : ""})` }
    const thinkers = all.filter(p => lab.thinksOnly(p.id))
    const listed = thinkers.length ? `Kept for thinking here: ${thinkers.map(line).join(", ")}.` : "No agent is kept for thinking here (the settings thinks_only, research_roles and model_roles)."
    const name = (words[0] ?? "").trim().toLowerCase()
    if (!name) { say(listed); say('One question to one of them: roguescientist think AGENT "question"'); return 0 }
    const question = words.slice(1).join(" ").trim() || (process.stdin.isTTY ? "" : (await Bun.stdin.text()).trim())
    if (!question) throw new Stop('Say the question: roguescientist think AGENT "question"', 2)
    const p = all.find(x => x.id === name) ?? all.find(x => x.name.toLowerCase() === name)
    if (!p) { err(`No agent ${quoted(words[0]!)} can be asked here. ${listed}\n`); return 2 }
    // the person's setting: one that is given paths and no thinking, or is not used in research, is not asked
    if (!lab.mayThink(p.id)) { err(`${p.id} is not asked to think here, by the person's setting (${lab.standOf(p.id) === "off" ? "it is not used in research" : "it is given research paths only"}). ${listed}\n`); return 2 }
    const models = (lab.models.get(p.id) ?? [])
    if (o.model && models.length && !models.some(m => m.id === o.model)) { err(`${p.id} has no model ${quoted(o.model)}. Its models: ${models.map(m => m.id).join(", ")}.\n`); return 2 }
    // the person's setting for one model: asked on another of its models, the agent answers
    if (o.model && !lab.mayThink(p.id, o.model)) { err(`${p.id} is not asked to think on ${quoted(o.model)} here, by the person's setting (${lab.mayResearch(p.id, o.model) ? "that model is given research paths only" : "that model is not used in research"}). Its models that are asked: ${lab.modelsFor(p.id, "think").join(", ")}.\n`); return 2 }
    // with no model named: the first the person named for its thinking that may think, and else its usual model,
    // or the first that may think where the usual one may not
    const mine = lab.thinkModels(p.id).find(id => lab.mayThink(p.id, id) && (!models.length || models.some(m => m.id === id)))
    const model = o.model ?? mine ?? lab.usualFor(p.id, "think") ?? (models.find(m => m.default) ?? models[0])?.id
    // recorded under the conversation that asked, where there is one: it is seen there as what it is, and is no path
    const me = o.as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const parent = me && lab.store.session(me) ? me : undefined
    const s = lab.createSession({
      target: { provider: p.id, ...(model ? { model } : {}) }, cwd: o.cwd, title: `↳ think-${p.id} · ${question.replace(/\s+/g, " ").slice(0, 60)}`,
      ...(parent ? { parentId: parent } : {}), role: "helper", permissionMode: "read-only", thinks: true,
    })
    // the question ends as every question to a mind from outside does, so that what it names, and what it thought of
    // and left out, are kept as rows: one that led asked three times for "one line", and answers of up to 20,000
    // characters were one row each (a live run, 2026-12-11)
    const { DIRECTION_FORM } = await import("./board/directions")
    const end = await lab.ask(s.record.id, `${question}\n\n${DIRECTION_FORM}`, { source: "collab", from: parent ? (lab.providers.get(lab.store.session(parent)?.provider ?? "")?.name ?? "the one that leads") : "you" })
    try { lab.flush() } catch { /* the answer is printed all the same */ }
    const answer = (end.output ?? "").trim()
    // what the service said of its allowance with this answer, as a fact beside the answer
    const used = (lab.limits.get(p.id)?.windows ?? []).filter(w => Number.isFinite(w.usedPercent)).map(w => `${Math.round(w.usedPercent)}% of its ${w.name} allowance`)
    if (end.reason === "completed" && answer) { out(answer + "\n"); if (used.length) err(`${p.name} says ${used.join(" and ")} is used.\n`); return 0 }
    err(`${p.name}${model ? ` (${model})` : ""} gave no answer${end.error ? `: ${end.error.replace(/[.\s]+$/, "")}` : end.reason !== "completed" ? `: the turn ended as ${end.reason}` : ""}.\n`)
    return 1
  } finally { await core.shutdown().catch(() => {}) }
}

async function pathEnd(words: string[], as: string | undefined): Promise<number> {
  const { pathEndedKey, pathNamed, sharesOf, standing } = await import("./compute/share")
  if (words[0] !== "end" || !words[1]) throw new Stop('Say which path: roguescientist path end NAME "why".', 1)
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const leads = standing(store, me).leads
    if (!leads) throw new Stop(me ? "Only the conversation that leads work in the Laboratory ends its paths." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const found = pathNamed(store, leads, words[1])
    if (!found) throw new Stop(`No path named "${words[1]}" was started by this conversation. Its paths: ${sharesOf(store, leads).map(x => x.share.path).join(", ") || "none yet"}.`, 1)
    const why = words.slice(2).join(" ").replace(/\s+/g, " ").trim().slice(0, 300)
    store.set(pathEndedKey(found.sessionId), { at: Date.now(), ...(why ? { why } : {}) })
    const row = store.sessions(1000).find(r => r.id === found.sessionId)
    const atWork = row?.status === "working" || row?.status === "waiting"
    say(atWork ? `"${found.share.path}" ends with the turn it is in: it reports and is asked for nothing further.` : `"${found.share.path}" is not at work now, and is asked for nothing further.`)
    return 0
  } finally { store.close() }
}

/**
 * roguescientist paths, roguescientist path NAME [all]: how every research path of this work stands, and what one of them has
 * reported. Reports are kept in the record and sent to nobody (collab/reports.ts): this is where they are read.
 */
async function pathsNow(words: string[], as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("./compute/share")
  const { pathLine, pathReports, pathsNow: read } = await import("./collab/reports")
  const { readScoreFile } = await import("./board/judge")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    const leadId = st.leads ?? st.held?.share.lead
    if (!leadId) throw new Stop(me ? "This conversation leads no research paths and is on none." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const cwd = store.sessions(1000).find(r => r.id === leadId)?.cwd
    let score: ReturnType<typeof readScoreFile>
    try { score = cwd ? readScoreFile(cwd) : undefined } catch { score = undefined }
    const all = read(store, leadId, score), now = Date.now()
    const words0 = words[0]?.trim().toLowerCase()
    if (!words.length || (words0 === "all" && words.length === 1 && !all.some(p => p.path === "all"))) {
      if (json) { out(JSON.stringify({ paths: all }, null, 2) + "\n"); return 0 }
      if (!all.length) { say("No research path has been started yet."); return 0 }
      const atWork = all.filter(p => p.atWork)
      say(`${all.length === 1 ? "1 research path" : `${all.length} research paths`}, ${atWork.length} at work. What a path reports is kept here and sent to nobody: roguescientist path NAME gives it.`)
      // those at work, then those that ended within the hour, newest first: the rest are counted, and "roguescientist paths all" lists them
      const ended = all.filter(p => !p.atWork).reverse(), lately = words0 === "all" ? ended : ended.filter(p => now - p.last < 60 * 60_000)
      for (const p of [...atWork, ...lately]) say(`- ${pathLine(p, now)}`)
      if (lately.length < ended.length) say(`And ${ended.length - lately.length} that ended more than an hour ago: roguescientist paths all lists them.`)
      return 0
    }
    const name = words[0]!.trim().toLowerCase(), found = all.findLast(p => p.path === name && p.atWork) ?? all.findLast(p => p.path === name)
    if (!found) throw new Stop(`No path named "${words[0]}" was started here. The paths: ${[...new Set(all.map(p => p.path))].join(", ") || "none yet"}.`, 1)
    if (json) { out(JSON.stringify(found, null, 2) + "\n"); return 0 }
    for (const line of pathReports(found, words[1] === "all", now)) say(line)
    return 0
  } finally { store.close() }
}

/** roguescientist directions [aside NAME "why" | done NAME "what it showed" | add NAME "what would be tried"]: what minds from outside named, and what became of each (board/directions.ts). */
async function directionsNow(words: string[], as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("./compute/share")
  const { addOwn, directionsFor, setAside } = await import("./collab/directions")
  const { directionRow, directionsText } = await import("./board/directions")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    // the one that leads hears minds from outside before its first path, so it is asked for itself where it leads none yet
    const leadId = st.leads ?? st.held?.share.lead ?? me
    if (!leadId) throw new Stop("Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    if (words[0] === "aside" || words[0] === "done") {
      const done = words[0] === "done"
      const name = words[1]?.trim(), why = words.slice(2).join(" ").trim()
      if (!name || !why) throw new Stop(done ? 'Say which direction and what it showed: roguescientist directions done NAME "what it showed".' : 'Say which direction and why: roguescientist directions aside NAME "why".', 2)
      if (st.held) throw new Stop(done ? "Only the conversation that leads answers a direction. A research path takes one up when its request says from=\"NAME\"." : "Only the conversation that leads sets a direction aside.", 1)
      const row = setAside(store, leadId, name, why, Date.now(), done)
      if (!row) throw new Stop(`No direction is named "${name}" here. roguescientist directions lists them.`, 1)
      if (json) out(JSON.stringify(row)); else say(directionRow(row))
      return 0
    }
    if (words[0] === "add") {
      const name = words[1]?.trim(), said = words.slice(2).join(" ").trim()
      if (!name || !said) throw new Stop('Say the direction in two to five words and what would be tried: roguescientist directions add NAME "what would be tried".', 2)
      if (st.held) throw new Stop("Only the conversation that leads adds a direction. A research path says what it is about to try with roguescientist ideas.", 1)
      const added = addOwn(store, leadId, name, said)
      if (!added) throw new Stop(`"${name}" has no word that could name a direction.`, 2)
      if (json) out(JSON.stringify(added.row)); else say(added.had ? `A row says this already: ${directionRow(added.row)}` : directionRow(added.row))
      return 0
    }
    if (words.length) throw new Stop(`roguescientist directions takes no "${words[0]}". roguescientist help directions says what it takes.`, 2)
    const rows = directionsFor(store, leadId)
    if (json) { out(JSON.stringify({ directions: rows })); return 0 }
    for (const line of directionsText(rows)) say(line)
    return 0
  } finally { store.close() }
}

/** roguescientist lines [NAME]: the research paths of this work in groups whose tasks say alike (board/lines.ts). */
async function linesNow(name: string | undefined, as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("./compute/share")
  const { linePaths } = await import("./collab/lines")
  const { linesOf, linesText } = await import("./board/lines")
  const { readScoreFile } = await import("./board/judge")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    const leadId = st.leads ?? st.held?.share.lead
    if (!leadId) throw new Stop(me ? "This conversation leads no research paths and is on none." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const cwd = store.sessions(1000).find(r => r.id === leadId)?.cwd
    let score: ReturnType<typeof readScoreFile>
    try { score = cwd ? readScoreFile(cwd) : undefined } catch { score = undefined }
    const all = linesOf(linePaths(store, leadId, score))
    if (json) { out(JSON.stringify({ paths: all.paths.map((p, i) => ({ name: p.name, line: all.lines[all.lineOf[i]!]!.name, started: p.started, atWork: p.atWork, rows: p.rows, improved: p.improved, nearest: all.nearest[i] !== undefined ? all.paths[all.nearest[i]!]!.name : undefined })), lines: all.lines.map(l => ({ ...l, paths: l.paths.map(i => all.paths[i]!.name) })), rows: all.rows }, null, 2) + "\n"); return 0 }
    let known: number | undefined
    try { known = store.get<{ known?: number } | null>(`kept:${leadId}`, null)?.known } catch { /* said without it */ }
    const text = linesText(all, name, undefined, known)
    if (name && text.length === 1) throw new Stop(text[0]!, 1)
    for (const line of text) say(line)
    return 0
  } finally { store.close() }
}

/** roguescientist ideas: a path says what it is about to try and is shown what the others are on (collab/ideas.ts). */
async function ideasNow(words: string, as: string | undefined, json: boolean): Promise<number> {
  const { addIdea, closeTo, ideaLines, ideasOf, leadOf, saidNotRun } = await import("./collab/ideas")
  const { shareOf } = await import("./compute/share")
  const { readScoreFile } = await import("./board/judge")
  const { precise } = await import("./ui/kit/board")
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(process.cwd()), now = Date.now(), text = words.replace(/\s+/g, " ").trim().slice(0, 300)
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const rows = store.sessions(1000)
    // the work this is said in: that of the conversation that asks, or else the one led from this directory
    const mine = me ? leadOf(store, me) : undefined
    const leadId = mine?.leadId ?? rows.filter(r => !r.parentId && !r.runId && (here === real(r.cwd) || here.startsWith(real(r.cwd) + sep))).sort((a, b) => b.createdAt - a.createdAt)[0]?.id
    if (!leadId) throw new Stop("No conversation works in this directory.", 1)
    if (text) {
      if (!me || !mine) throw new Stop("Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id (it is in your task).", 1)
      const row = rows.find(r => r.id === me)
      const path = mine.own ? "" : shareOf(store, me)?.share.path ?? /^↳\s*([^·]+?)\s*·/.exec(row?.title ?? "")?.[1] ?? me
      const all = addIdea(store, leadId, { from: me, path, text, at: now, ...(row ? { agent: row.model || row.provider } : {}) })
      const others = ideaLines(all, now, { not: me, each: 2 })
      // what is close to it: an idea another path said, or an attempt that was measured already, with its score
      let close: string[] = []
      try {
        const measured = (readScoreFile(rows.find(r => r.id === leadId)?.cwd ?? process.cwd())?.rows ?? []).filter(r => String(r.row.path ?? "") !== path && typeof r.row.note === "string")
          .map(r => ({ who: r.row.path ? `measured by path "${r.row.path}"` : "measured by the agent that leads", text: String(r.row.note), result: `score ${precise(r.score)}` }))
        const said = all.filter(i => i.from !== me).map(i => ({ who: i.path ? `said by path "${i.path}"` : "said by the agent that leads", text: i.text }))
        close = closeTo(text, [...measured, ...said])
      } catch { /* noted without it */ }
      // how many it has said since it last started an experiment, counting the jobs of the sub agents it brought in
      let unrun: string | undefined
      try {
        const kin = new Map(rows.map(r => [r.id, r.parentId]))
        const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x) ?? undefined, n++) if (x === me) return true; return false }
        const last = new ComputeService().listJobs().filter(j => under(j.sessionId)).reduce<number | undefined>((most, j) => (most === undefined || j.createdAt > most ? j.createdAt : most), undefined)
        unrun = saidNotRun(all, me, last, now)
      } catch { /* noted without it */ }
      if (json) out(JSON.stringify({ noted: { path, text }, close, ...(unrun ? { unrun } : {}), others: all.filter(i => i.from !== me) }, null, 2) + "\n")
      else { say(`Noted${path ? ` for path "${path}"` : ""}: ${text}`); if (unrun) say(unrun); if (close.length) { say("Close to yours, already said or measured:"); for (const l of close) say("  " + l) } if (others.length) { say("The others are on:"); for (const l of others) say("  " + l) } else say("No other path has said an idea yet.") }
      return 0
    }
    const all = ideasOf(store, leadId)
    if (json) out(JSON.stringify({ ideas: all }, null, 2) + "\n")
    else if (all.length) for (const l of ideaLines(all, now)) say(l)
    else say('No path has said an idea yet. roguescientist ideas "what you are about to try" notes one.')
    return 0
  } finally { store.close() }
}

/** What the research of this directory has used so far (src/board/spent.ts): of the conversation that leads here and every one below it. */
async function spentNow(json: boolean): Promise<number> {
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(process.cwd()), own = process.env.ROGUESCIENTIST_SESSION_ID, all = store.sessions(1_000_000)
    // the conversation that leads: the one this command was run from, or the one above it, or the latest in this directory
    let lead = all.find(r => r.id === own)
    for (const seen = new Set<string>(); lead?.parentId && !seen.has(lead.id); ) { seen.add(lead.id); const up = all.find(r => r.id === lead!.parentId); if (!up) break; lead = up }
    lead ??= all.filter(r => !r.parentId && !r.runId && (here === real(r.cwd) || here.startsWith(real(r.cwd) + sep))).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (!lead) { if (json) out(JSON.stringify({ spent: null }, null, 2) + "\n"); else say("No conversation of Rogue Scientist has worked in this directory."); return 0 }
    const service = new ComputeService()
    let jobs: ReturnType<ComputeService["listJobs"]> = []
    try { jobs = service.listJobs(lead.cwd) } catch { /* said without the jobs */ }
    const k = store.get<KeptSaved | null>(`kept:${lead.id}`, null)
    const now = spentOf(store, lead.id, { jobs, resources: service.lastDiscovered(24 * 3_600_000), since: k?.since, gone: goneOf(store), nameOf: provider => agentMark(provider).short })
    if (!now) { say("Nothing is recorded of this conversation yet."); return 0 }
    if (json) out(JSON.stringify(now, null, 2) + "\n")
    else out(spentSaid(now).join("\n") + "\n")
    return 0
  } finally { store.close() }
}
async function goalNow(json: boolean): Promise<number> {
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(process.cwd()), now = Date.now(), own = process.env.ROGUESCIENTIST_SESSION_ID
    // the conversation that leads the work in this directory: a sub agent works in the same one, and asks about its goal
    const found = store.sessions(500).flatMap(r => {
      if (r.parentId || r.runId) return []
      const k = store.get<KeptSaved | null>(`kept:${r.id}`, null), dir = real(r.cwd)
      return k && k.until > now && (r.id === own || here === dir || here.startsWith(dir + sep)) ? [{ r, k }] : []
    }).sort((a, b) => Number(b.r.id === own) - Number(a.r.id === own) || b.k.since - a.k.since)[0]
    if (!found) {
      if (json) out(JSON.stringify({ goal: null }, null, 2) + "\n")
      else say('No goal is open for a conversation in this directory. The agent sets one in its brief ("goal"), or the person with /goal.')
      return 0
    }
    const score = bestScore(found.r.cwd, paceWith(found.k, paceRound(), goneOf(store), now))
    const lines = goalStands(found.k, now, score)
    let running: Array<{ provider: string; name: string }> = [], idle: string | undefined
    let allJobs: ReturnType<ComputeService["listJobs"]> = []
    try {
      const service = new ComputeService(), jobs = service.listJobs()
      allJobs = jobs
      running = jobs.filter(j => j.status === "running" || j.status === "queued").map(j => ({ provider: j.provider, name: j.name }))
      const machines = service.lastDiscovered()
      idle = machines && standsIdle(jobs, machines, await machineNow(jobs))
    } catch { /* said without the machines */ }
    const by = new Map<string, number>()
    for (const j of running) by.set(j.provider, (by.get(j.provider) ?? 0) + 1)
    lines.push(running.length ? `Jobs running or waiting now: ${running.length} (${[...by].map(([p, n]) => `${p} ${n}`).join(", ")}).` : "No Rogue Scientist job runs now.")
    if (idle) lines.push(idle)
    // The sub agents of this conversation, each as it stands. One that fails at its start (a used-up allowance,
    // four seconds in, on 2026-12-07) is otherwise heard of only when the others have finished.
    const subs = store.sessions(500).filter(r => r.parentId === found.r.id).sort((a, b) => a.createdAt - b.createdAt).map(r => {
      const working = r.status === "working" || r.status === "waiting", failed = r.status === "error" || (!working && !!r.error)
      const path = /^↳\s*([^·]+?)\s*·/.exec(r.title ?? "")?.[1] ?? r.id
      return { path, agent: r.provider, model: r.model ?? null, state: working ? "at work" : failed ? "failed" : "ended", ...(failed && r.error ? { error: r.error.replace(/\s+/g, " ").slice(0, 240) } : {}) }
    })
    // the agents this conversation was offered and has given no path since its goal began
    const offered = store.get<Array<{ id: string; name: string; models?: string[]; router?: boolean }> | null>(`offered:${found.r.id}`, null) ?? []
    const paths = store.sessions(500).filter(r => r.parentId === found.r.id && r.createdAt >= found.k.since)
    const used = new Set(paths.map(r => r.provider))
    const unused = offered.filter(a => !used.has(a.id)).map(a => {
      const l = store.get<import("./core/types").Limits | null>(`limits:${a.id}`, null)
      return { id: a.id, name: a.name, ...(l && stillReached(l, now) ? { limit: limitWords(l, now) } : {}) }
    })
    if (unused.length) lines.push(`No path yet in this goal for: ${unused.map(a => `${a.id}${a.limit ? ` (${a.limit})` : ""}`).join(", ")}.`)
    // An agent that offers several models holds several minds, each a choice of its own (a router to other makers'
    // models, and as much the models of one subscription, which the person counted as different models too,
    // 2026-12-07). Which of them have had a path is said by name, and for a list that can be read, the rest too.
    for (const a of offered.filter(a => (a.models?.length ?? 0) > 1 && used.has(a.id))) {
      const had = [...new Set(paths.filter(r => r.provider === a.id && r.model).map(r => r.model!))]
      // a model is listed by a short name at times and runs under its full one ("opus", "claude-opus-5-5")
      const rest = a.models!.filter(m => !had.some(h => h === m || h.includes(m)))
      lines.push(`${a.id} ${a.router ? "is a router to" : "has"} ${a.models!.length} models: ${had.length ? had.join(", ") + (had.length === 1 ? " has" : " have") + " had a path" : "none has had a path"}${!rest.length ? "" : rest.length <= 8 ? `; none yet: ${rest.join(", ")}` : ", the others none"}.`)
    }
    // what running many at once costs on one subscription, as its service said it in the last ten minutes
    for (const a of offered.length ? offered : [...used].map(id => ({ id, name: id }))) {
      const waits = (store.get<Array<{ at: number; seconds?: number; tooMany: boolean; model?: string }> | null>(`waits:${a.id}`, null) ?? []).filter(w => now - w.at < 600_000 && w.tooMany)
      if (!waits.length) continue
      // by model: a limit can hold for one model of a subscription and not for the next (seen live, 2026-12-07)
      const by = new Map<string, number>()
      for (const w of waits) if (w.model) by.set(w.model, (by.get(w.model) ?? 0) + 1)
      const models = by.size ? ` (${[...by].sort((x, y) => y[1] - x[1]).map(([m, n]) => `${m} ${n}`).join(", ")})` : ""
      const atWork = store.sessions(500).filter(r => r.provider === a.id && (r.status === "working" || r.status === "waiting")).length
      const waited = waits.reduce((sum, w) => sum + (w.seconds ?? 0), 0)
      lines.push(`${a.id}: its service answered "too many requests at once" ${waits.length} ${waits.length === 1 ? "time" : "times"} in the last 10 min${models}, and the calls waited ${waited >= 90 ? `${Math.round(waited / 60)} min` : `${waited} s`} in all before they were tried again. ${atWork} ${atWork === 1 ? "conversation is" : "conversations are"} at work on it now.`)
    }
    // what each path said it is trying (roguescientist ideas): the ideas at work now, before any of them has a score
    try {
      const { ideaLines, ideasOf } = await import("./collab/ideas")
      const said = ideaLines(ideasOf(store, found.r.id).filter(i => i.at >= found.k.since), now, { each: 2 })
      if (said.length) lines.push(`Ideas the paths said they are on: ${said.join(". ")}.`)
    } catch { /* said without them */ }
    // compute that was allotted and stands unused: with many paths at work it is the waste nobody sees (compute/share.ts)
    try {
      const { coresOf } = await import("./compute/now")
      const { shareJob, sharesNow, unusedLine } = await import("./compute/share")
      const unused = unusedLine(sharesNow(store, found.r.id, allJobs.map(j => shareJob(j, coresOf(j))), [], now))
      if (unused) lines.push(unused)
    } catch { /* said without it */ }
    const asked = asksOf(store, found.r.id).filter(a => !a.answeredAt)
    if (asked.length) lines.push(`Asked for compute and not answered: ${asked.map(a => `${a.path}: ${a.text}`).join("; ")}. roguescientist compute shares says what each path has.`)
    if (subs.length) lines.push(`Sub agents: ${subs.map(x => `${x.path} (${x.agent}${x.model ? " " + x.model : ""}) ${x.state}${x.error ? ": " + x.error : ""}`).join("; ")}.`)
    // Who ran the experiments so far. In a measured run the one that leads ran 11 of 17 jobs itself while three
    // paths were at work beside it (2026-12-08): the number is said, and what it means is the reader's to judge.
    if (subs.length) {
      try {
        const kin = new Map(store.sessions(1000).map(r => [r.id, r.parentId]))
        const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x) ?? undefined, n++) if (x === found.r.id) return true; return false }
        const done = allJobs.filter(j => j.createdAt >= found.k.since && j.status !== "running" && j.status !== "queued" && under(j.sessionId))
        const own = done.filter(j => j.sessionId === found.r.id).length
        if (done.length) lines.push(`Experiments ended since the goal was set: ${done.length}, of them ${done.length - own} by the paths and ${own} by the one that leads.`)
      } catch { /* said without it */ }
    }
    // How many explore now, and which models have no path at work: with paths that end when their idea is spent,
    // six of seven had ended after eighty minutes and one model explored alone (a live run, 2026-12-08). A model
    // whose agent said a usage limit is reached is not among the free ones.
    if (subs.length) {
      const atWork = subs.filter(x => x.state === "at work")
      const busy = new Set(atWork.map(x => `${x.agent} ${x.model ?? ""}`))
      const free = [...new Set(subs.filter(x => x.state !== "at work" && x.model && !busy.has(`${x.agent} ${x.model}`) && !/usage limit/i.test(x.error ?? "")).map(x => x.model!))]
      if (atWork.length < subs.length) lines.push(`At work now: ${atWork.length} of the ${subs.length} paths started.${free.length ? ` Their paths ended, and they have none now: ${free.join(", ")}.` : ""}`)
    }
    if (json) out(JSON.stringify({ subAgents: subs, noPathYet: unused, goal: { sessionId: found.r.id, objective: found.k.objective ?? null, target: found.k.target ?? null, known: found.k.known ?? null, since: found.k.since, until: endless(found.k.until) ? null : found.k.until, leftMs: endless(found.k.until) ? null : found.k.until - now, still: found.k.still ?? 0 }, best: score ?? null, running, idle: idle ?? null }, null, 2) + "\n")
    else for (const l of lines) say(l)
    return 0
  } finally { store.close() }
}

async function status(json: boolean): Promise<number> {
  const core = start({ cwd: process.cwd() })
  await core.lab.refreshProviders()
  const { lab, store } = core
  const agents = [...lab.providers.values()].map(p => { const a = lab.availability.get(p.id); return { id: p.id, name: p.name, kind: p.kind, installed: !!a?.installed, usable: !!a?.installed && !a?.blocked, version: a?.version, auth: a?.auth, localLogin: a?.localLogin, detail: a?.blocked ?? a?.detail, capabilities: p.capabilities, limits: lab.limits.get(p.id) ?? null } })
  const own = store.sessions(500)
  const attention = lab.openAttention().map(a => ({ kind: a.kind, title: a.title, sessionId: a.sessionId, createdAt: a.createdAt }))
  const runs = core.collab.list().slice(0, 10).map(r => ({ id: r.id, name: r.name, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt }))
  // What runs now, in this or any other Rogue Scientist on this home: a turn in progress (its process still alive) or a
  // conversation kept working between its turns, with how it stands and the best score of its directory.
  const recent = lab.recentSessions(500)
  const running = recent.flatMap(r => {
    const k = store.get<KeptSaved | null>(`kept:${r.id}`, null)
    const keptLive = k && store.live(k.owner) && k.until > Date.now() ? k : undefined
    if (r.status !== "working" && r.status !== "waiting" && !keptLive) return []
    // the best row and where it came from, as the ledger of its directory has it (src/board/provenance.ts)
    const found = bestRow(r.cwd), note = found?.best.row.note
    const origin = found ? provenanceOf(r.cwd, found.best) : undefined
    return [{ id: r.id, title: r.title, agent: lab.providers.get(r.provider)?.name ?? r.provider, status: r.status, changedAt: r.updatedAt, cwd: r.cwd, parentId: r.parentId ?? null, role: r.role ?? null, usage: r.usage ?? null,
      kept: keptLive ? { since: keptLive.since, until: keptLive.until, turnsLeft: keptLive.turns ?? null, asked: keptLive.asked } : null,
      best: found ? { score: found.best.score, goal: found.goal, tried: found.tried, note: typeof note === "string" && note ? note : null, row: found.best.n, provenance: origin ?? null,
        from: origin ? provenanceLine(origin, { at: true, where: true }) : `row ${found.best.n}: Rogue Scientist has no record of where it came from` } : null }]
  })
  const data = {
    version: pkg.version, config: { path: configPath(), issues: lab.loaded.issues }, database: dbPath(),
    defaultAgent: lab.defaultTarget() ?? null, agents,
    sessions: { roguescientist: own.length, discovered: store.nativeCounts() },
    running, attention, runs,
    note: "Rogue Scientist has no background service: agents run only while the interface or a roguescientist run command is open.",
  }
  if (json) { out(JSON.stringify(data, null, 2) + "\n"); return 0 }
  say(`Rogue Scientist ${pkg.version}`); say(); say("Agents")
  for (const a of agents) if (a.installed || a.kind === "native" || a.kind === "model") say(`  ${a.usable ? "●" : "○"} ${a.name.padEnd(18)} ${a.version ? a.version + "  " : ""}${a.detail ?? ""}`)
  const missing = agents.filter(a => !a.installed && a.kind === "acp").map(a => a.name)
  if (missing.length) say(`  not installed: ${missing.join(", ")}`)
  // how much of each allowance is used, as the agent said at its last turn here
  const allowances = agents.flatMap(a => { const line = a.limits ? limitsLine(a.name, a.limits, Date.now(), stamp) : undefined; return line && a.limits ? [`  ${line.text}, as ${a.name} said at ${stamp(a.limits.at)}`] : [] })
  if (allowances.length) { say(); say("Usage limits"); for (const l of allowances) say(l) }
  const d = lab.defaultTarget()
  say(); say(`Default for new conversations: ${d ? `${lab.providers.get(d.provider)?.name}${d.model ? ` · ${d.model}` : ""}` : "none available"}`)
  say(); say("Sessions"); say(`  Rogue Scientist: ${own.length}`)
  for (const [p, n] of Object.entries(data.sessions.discovered)) say(`  ${p} history: ${n}`)
  say(); say(`Running: ${running.length ? "" : "nothing"}`)
  for (const r of running) {
    say(`  ${r.status === "waiting" ? "●" : r.status === "working" ? "◐" : "·"} ${r.title} (${r.agent}) ${r.status === "waiting" ? "waiting for an answer" : r.status === "working" ? "working" : "between turns"}, last change ${stamp(r.changedAt)}${r.kept ? `, kept working until ${stamp(r.kept.until).slice(11)}, asked to go on ${r.kept.asked === 1 ? "once" : `${r.kept.asked} times`}` : ""}${r.best ? `, best score ${r.best.score} after ${r.best.tried} ${r.best.tried === 1 ? "attempt" : "attempts"}` : ""}`)
    if (r.best) say(`      best: ${r.best.from}`)
  }
  say(); say(`Waiting for you: ${attention.length ? "" : "nothing"}`)
  for (const a of attention) say(`  ${a.kind.padEnd(10)} ${a.title}`)
  if (runs.length) { say(); say("Recent collaboration runs"); for (const r of runs) say(`  ${r.status.padEnd(11)} ${r.name}`) }
  if (lab.loaded.issues.length) { say(); say(`Config: ${lab.loaded.issues.length} issue(s). Run: roguescientist config check`) }
  say(); say(data.note)
  return 0
}

async function sessions(flags: Flags, limit: number, json: boolean, cwd: string): Promise<number> {
  const core = start({ cwd })
  await core.discovery.refresh()
  const provider = typeof flags.provider === "string" ? flags.provider : undefined
  const search = typeof flags.search === "string" ? flags.search : undefined
  const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean)
  const own = core.store.sessions(500).filter(s => (s.title !== "New conversation" || s.status !== "idle") && (!provider || provider === "roguescientist" || s.provider === provider) && (!flags.here || s.cwd === cwd)
    && words.every(w => `${s.title} ${s.cwd} ${s.provider} ${s.model ?? ""}`.toLowerCase().includes(w)))
  const seen = new Set(own.filter(s => s.nativeId).map(s => `${s.provider}:${s.nativeId}`))
  const native = provider === "roguescientist" ? [] : core.store.native({ provider, search, cwd: flags.here ? cwd : undefined, limit }).filter(n => !seen.has(`${n.provider}:${n.nativeId}`))
  const rows = [
    ...own.map(s => ({ id: s.id, source: "roguescientist", provider: s.provider, model: s.model, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, resumable: core.lab.providers.has(s.provider) && (!!core.lab.providers.get(s.provider)?.capabilities.resume || !s.nativeId), nativeId: s.nativeId })),
    ...native.map(n => ({ id: n.nativeId, source: "native", provider: n.provider, model: n.model, title: n.title, cwd: n.cwd, updatedAt: n.updatedAt, resumable: n.resumable && core.lab.providers.has(n.provider), nativeId: n.nativeId })),
  ].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
  if (json) { out(JSON.stringify(rows, null, 2) + "\n"); return 0 }
  if (!rows.length) { say("No sessions found."); return 0 }
  // each field is cleaned before it is cut to its column: a cut can otherwise end in half an escape sequence
  for (const r of rows) say(`${stamp(r.updatedAt)}  ${plain(r.provider).padEnd(11)} ${r.resumable ? " " : "view-only".padEnd(1)}${plain(r.id).slice(0, 13).padEnd(14)} ${plain(r.title).slice(0, 60).padEnd(60)}  ${tildify(r.cwd)}${r.resumable ? "" : "  (view only)"}`)
  say(); say("Continue one with: roguescientist resume <id>")
  return 0
}

/** Find a session by Rogue Scientist id, native id, or a unique prefix of either. */
export function findSession(core: ReturnType<typeof boot>, id: string): SessionRecord | undefined {
  const own = core.store.sessions(1000)
  const exact = own.find(s => s.id === id || s.nativeId === id) ?? own.filter(s => s.id.startsWith(id) || s.nativeId?.startsWith(id))
  if (exact && !Array.isArray(exact)) return exact
  if (Array.isArray(exact) && exact.length === 1) return exact[0]
  const native = core.store.native({ limit: 5000 }).filter(n => n.nativeId === id || n.nativeId.startsWith(id))
  if (native.length === 1 || native.find(n => n.nativeId === id)) return core.lab.openNative(native.find(n => n.nativeId === id) ?? native[0]!).record
  return undefined
}

/** The signals that end a headless turn, and the exit status each leaves behind. */
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGQUIT: 131 } as const
type Signal = keyof typeof SIGNALS
/** The status of a program ended by a PIPE signal: what a shell expects of a command whose reader has gone away. */
const UNREAD = 141
/**
 * Set by bin/roguescientist when a hangup was already being ignored as Rogue Scientist started, which is what nohup arranges.
 * A run started that way is meant to outlive its terminal, and a handler for the signal would undo that.
 */
const hangupIgnored = process.env.ROGUESCIENTIST_HUP_IGNORED === "1"
delete process.env.ROGUESCIENTIST_HUP_IGNORED // for this start only: a roguescientist started from inside this one is told by its own launcher

async function turn(o: { prompt: string; json: boolean; cwd: string; resume?: string; agent?: string; model?: string; mode?: PermissionMode; allowAll: boolean }): Promise<number> {
  const core = start({ cwd: o.cwd })
  const { lab } = core
  // A turn that cannot be recorded is not started: nothing would remain of it to continue. Asked before anything
  // is started, so that the answer is one sentence about the file and not a failed turn.
  lab.store.writable()
  await lab.refreshProviders()

  let sessionId: string
  if (o.resume) {
    await core.discovery.refresh()
    const record = findSession(core, o.resume)
    if (!record) { err(`No session matches ${quoted(o.resume)} (or the prefix is ambiguous). List them with: roguescientist sessions\n`); return 2 }
    sessionId = record.id
    if (o.agent || o.model) {
      const provider = o.agent ?? record.provider
      if (!lab.usable().some(p => p.id === provider)) { err(`Model provider ${quoted(provider)} is unavailable. Run: roguescientist status\n`); return 2 }
      const result = await lab.retarget(sessionId, { provider, model: o.model ?? (provider === record.provider ? record.model : undefined) })
      if (!result.ok) { err((result.message ?? "Open the session in Rogue Scientist to hand off its history.") + "\n"); return 2 }
    }
  } else {
    const target = o.agent ? { provider: o.agent, model: o.model ?? (o.agent === lab.config.default_agent ? lab.config.default_model : undefined) } : lab.defaultTarget()
    if (!target) { err("No agent is available. Run: roguescientist status\n"); return 1 }
    if (!o.agent && o.model) target.model = o.model
    if (!lab.providers.has(target.provider)) { err(`Unknown agent ${quoted(target.provider)}. Available: ${lab.usable().map(p => p.id).join(", ") || "none"}\n`); return 2 }
    sessionId = lab.createSession({ target, cwd: o.cwd }).record.id
  }
  const s = lab.session(sessionId)!
  // Everything is allowed when the option says so, or when the mode in force is allow-all. The requests are then
  // answered here rather than inside the session engine, so that each one is reported on the way.
  const mode = o.mode ?? lab.config.permission_mode
  const allowAll = o.allowAll || mode === "allow-all"
  s.permissionMode = mode === "allow-all" ? "ask" : mode

  // Whoever reads the output can leave before the run is over (roguescientist run "..." | head). Bun ignores the PIPE
  // signal a program is normally ended by then, and a write neither throws nor returns an error: its failure
  // comes back in the callback, and with no callback as a stack trace for every piece of the answer while the
  // agent works on unheard. So each write is watched. A reader that is gone ends the run the way a signal does,
  // and nothing more is written there. When the terminal itself is gone (EIO), the hangup signal that comes with
  // it ends the run. On stderr, where only remarks go, a reader that is gone is let pass.
  let stopped: number | undefined // the exit status of a run that was told to stop: the first reason counts
  let unread = false, over = false
  const failed = (e: Error | null | undefined, answer: boolean) => {
    const code = (e as { code?: string } | null | undefined)?.code
    if (!e || code === "EIO" || (code === "EPIPE" && (!answer || unread))) return
    if (code !== "EPIPE") throw e // not one of the ways a reader goes away: a defect, and it stays loud
    unread = true
    if (!over) stop(UNREAD, "nobody is reading the output any more: ")
  }
  const print = (text: string) => { if (!unread) process.stdout.write(text, e => failed(e, true)) }
  const remark = (text: string) => { process.stderr.write(text, e => failed(e, false)) }
  // Bun 1.3 also emits the broken pipe as the stream's "error" event, and with no listener prints it with its stack
  // trace under "cancelling…": the same failure, taken the same way
  process.stdout.on("error", e => failed(e, true))
  process.stderr.on("error", e => failed(e, false))
  const stop = (status: number, why = "") => { if (stopped !== undefined) return; stopped = status; remark(`\n  ${why}cancelling…\n`); void lab.cancel(sessionId) }

  const printed = new Map<string, number>()
  const reported = new Set<string>()
  let lastWasText = false
  const before = new Set(s.items.map(i => i.id))
  const asked = new Set<string>()
  let asking: Promise<void> = Promise.resolve()
  let inputEnded = false
  const pump = () => {
    for (const it of s.items as Item[]) {
      if (before.has(it.id)) continue
      if (o.json) {
        const done = it.kind === "assistant" || it.kind === "reasoning" ? !it.streaming : it.kind === "tool" ? !["pending", "running"].includes(it.status) : true
        if (done && !reported.has(it.id)) { reported.add(it.id); print(JSON.stringify({ type: it.kind, ...it }) + "\n") }
        continue
      }
      if (it.kind === "assistant") { const n = printed.get(it.id) ?? 0; if (it.text.length > n) { print(it.text.slice(n)); printed.set(it.id, it.text.length); lastWasText = true } }
      else if (it.kind === "tool" && !["pending", "running"].includes(it.status) && !reported.has(it.id)) { reported.add(it.id); remark(`${lastWasText ? "\n" : ""}  [${it.status}] ${plain(it.title)}\n`); lastWasText = false }
      else if (it.kind === "notice" && !reported.has(it.id)) { reported.add(it.id); remark(`${lastWasText ? "\n" : ""}  ${it.level}: ${plain(it.text)}\n`); lastWasText = false }
    }
    for (const req of s.pending) {
      if (asked.has(req.id)) continue
      asked.add(req.id)
      // one question at a time: an answer must never count for two requests. A request that could not be
      // answered at all would be waited on for good, so the turn is ended instead.
      asking = asking.then(() => decide(req)).catch(e => { logError("permission", e); stop(1, "a permission request could not be answered: ") })
    }
  }
  /** One line typed at the terminal. The end of its input (Ctrl+D) is an answer as well, and that answer is no. */
  const answer = () => new Promise<string>(res => {
    const done = (text: string) => { process.stdin.off("data", onData); process.stdin.off("end", onEnd); process.stdin.off("close", onEnd); process.stdin.pause(); res(text) }
    const onData = (d: unknown) => done(String(d).trim().toLowerCase())
    const onEnd = () => { inputEnded = true; done("") }
    process.stdin.on("data", onData); process.stdin.on("end", onEnd); process.stdin.on("close", onEnd)
    process.stdin.resume()
  })
  const decide = async (req: (typeof s.pending)[number]) => {
    // "Allow?" asks about this one time, so a yes is never turned into the agent's "always". --allow-all means every time anyway.
    const allow = req.options.find(x => x.kind === "allow") ?? (allowAll ? req.options.find(x => x.kind === "allow-always") : undefined)
    const deny = req.options.find(x => x.kind === "deny")
    const title = plain(req.title)
    // A read-only run changes nothing, whoever would say yes: Rogue Scientist refuses such a request before it gets here,
    // and ends the turn when the request has no answer that refuses.
    let choice = deny
    if (allowAll && allow && !req.needsPerson) { choice = allow; remark(`  allowed (allow-all): ${title}\n`) }
    else if (process.stdin.isTTY && !o.json && allow && !inputEnded) {
      // all of it, however long: what a command does last (send, delete) is what must be read before a yes
      remark(`\n  Permission needed: ${title}\n${(req.detail ?? "").split("\n").map(l => "    " + plain(l)).join("\n")}\n  Allow? [y/N] `)
      const reply = await answer()
      if (reply === "y" || reply === "yes") choice = allow
      else if (inputEnded) remark(`\n  denied (end of input): ${title}\n`)
    } else remark(`  denied (${inputEnded ? "end of input" : !allow ? `the request has no answer that allows it${allowAll ? "" : " this once"}` : o.json && process.stdin.isTTY ? "nobody is asked with --json" : "no terminal to ask"}): ${title}\n`)
    if (choice) { await lab.respondPermission(sessionId, req.id, choice.id); return }
    // The agent's request has no answer that refuses it. Any other of its answers would allow what was just
    // denied, so the denial is made the one way that is left: the turn ends.
    stop(1, "that request has no answer that refuses it, so the turn ends here: ")
  }
  const off = lab.bus.subscribe(`session:${sessionId}`, pump)
  // A signal cancels the turn, and the command then leaves the way it always does: the result is reported, the
  // session is closed and the agent is stopped. A second signal does not wait for the agent to confirm.
  let signals = 0
  const onSignal = (sig: Signal) => {
    if (++signals > 1) { void core.shutdown().catch(() => {}).finally(() => process.exit(SIGNALS[sig])); return }
    stop(SIGNALS[sig])
  }
  const handlers = (Object.keys(SIGNALS) as Signal[]).filter(sig => sig !== "SIGHUP" || !hangupIgnored).map(sig => { const h = () => onSignal(sig); process.on(sig, h); return () => process.off(sig, h) })

  await lab.send(sessionId, o.prompt)
  const end = await lab.waitForTurn(sessionId)
  over = true
  pump(); off()
  const usage = s.record.usage
  if (o.json) print(JSON.stringify({ type: "result", reason: end.reason, error: end.error, sessionId, nativeId: s.record.nativeId, provider: s.record.provider, model: s.record.model, usage: usage ?? null }) + "\n")
  else {
    if (lastWasText) print("\n")
    if (end.reason === "error") remark(`\n  failed: ${plain(end.error ?? "")}\n`)
    // only a conversation that was stored can be continued: one whose turns could not be written is gone with this command
    const kept = (() => { try { lab.flush(); return !!lab.store.session(sessionId) } catch { return false } })()
    remark(`\n  session ${sessionId}${usage?.outputTokens !== undefined ? ` · ${usage.outputTokens} output tokens (reported by the provider)` : ""}${kept ? ` · continue with: roguescientist resume ${sessionId}` : " · it could not be saved, so it cannot be continued"}\n`)
  }
  await core.shutdown()
  for (const remove of handlers) remove()
  return end.reason === "completed" ? 0 : end.reason === "cancelled" ? stopped ?? SIGNALS.SIGINT : 1
}

/** Append to roguescientist.log. Returns the file, or undefined when there is nowhere to write. */
export function logError(label: string, e: unknown): string | undefined {
  try {
    const file = join(logDir(), "roguescientist.log")
    appendFileSync(file, `${new Date().toISOString()} ${label} ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`)
    return file
  } catch { return undefined }
}

/** Where Rogue Scientist keeps its files, for messages. Unlike rogueScientistHome() this never tries to create it, which is what may have failed. */
const homeDir = homeWhere

/**
 * A failure the person can cause and repair (a damaged, locked or read-only database, a home directory that
 * cannot be used) as a message that names the file and says what to do. Undefined for anything else: that is
 * a defect in Rogue Scientist and keeps its stack trace.
 */
export function explain(e: unknown): Stop | undefined {
  // the store says which file refused; what SQLite itself said about it is underneath
  const refused = e instanceof StoreError ? e : undefined
  const x = ((refused ? refused.cause : e) ?? {}) as { name?: string; code?: string; message?: string; syscall?: string; path?: string }
  // homeDir() and not dbPath(): that one creates the directory, which is what may just have failed
  const home = refused ? dirname(refused.path) : homeDir(), db = refused?.path ?? dbIn(home), file = basename(db), code = x.code ?? ""
  const is = (...codes: string[]) => x.name === "SQLiteError" && codes.some(c => code === c || code.startsWith(c + "_"))
  if (is("SQLITE_NOTADB", "SQLITE_CORRUPT"))
    return new Stop(`Rogue Scientist's database is damaged and cannot be read: ${db} (${x.message}).\nTo start with an empty database, move ${file} out of ${home}, together with ${file}-wal and ${file}-shm if they are there, and run roguescientist again.`)
  if (is("SQLITE_CANTOPEN")) {
    let isDirectory = false
    try { isDirectory = statSync(db).isDirectory() } catch { /* not there, or not readable */ }
    return new Stop(isDirectory
      ? `Rogue Scientist keeps its database in the file ${db}, and a directory of that name is in the way. Move the directory away and run roguescientist again.`
      : `Rogue Scientist cannot open or create its database ${db} (${x.message}).\nCheck that you may read and write ${home} and that file, or set ROGUESCIENTIST_HOME to another directory.`)
  }
  if (is("SQLITE_READONLY"))
    return new Stop(`Rogue Scientist cannot write to its database ${db}: it is read-only (${x.message}).\nMake ${home} and the ${file} files in it writable, then run the command again.`)
  if (is("SQLITE_BUSY", "SQLITE_LOCKED"))
    return new Stop(`Rogue Scientist's database ${db} is in use by another program right now (${x.message}). Try again in a moment.`)
  if (is("SQLITE_FULL", "SQLITE_IOERR", "SQLITE_PERM"))
    return new Stop(`Rogue Scientist could not read or write its database ${db} (${x.message}).\nCheck that the disk has room and that you may write to ${home}, then run the command again.`)
  // The home directory is created together with what leads to it and what goes into it. The path in the error is
  // the one that could not be made, which may be any of the three.
  const within = (a: string, b: string) => a === b || a.startsWith(b.endsWith("/") ? b : b + "/")
  if (x.syscall === "mkdir" && typeof x.path === "string" && (within(x.path, home) || within(home, x.path))) {
    const elsewhere = `set ROGUESCIENTIST_HOME to ${process.env.ROGUESCIENTIST_HOME ? "another" : "a"} directory`
    return new Stop(code === "EEXIST" || code === "ENOTDIR"
      ? `Rogue Scientist needs the directory ${x.path} for its files, and a file is in the way there. Move that file away, or ${elsewhere}.`
      : `Rogue Scientist needs the directory ${x.path} for its files and cannot create it (${(x.message ?? code).replace(/^\w+: /, "").replace(/, mkdir .*$/, "")}).\nMake ${dirname(x.path)} writable, or ${elsewhere} you can write to.`)
  }
  return undefined
}

/** Say a failure in plain words and return the exit status. What is not the person's to repair is thrown on. */
export function report(e: unknown): number {
  const stop = e instanceof Stop ? e : explain(e)
  if (!stop) throw e
  err(stop.message + "\n")
  return stop.status
}

/** boot(), with a start that fails said in plain words: the trace goes to the log, not onto the screen. */
export function start(opts: Parameters<typeof boot>[0]): ReturnType<typeof boot> {
  try { return boot(opts) }
  catch (e) {
    const known = explain(e)
    if (known) throw known
    // Nothing is running yet, so what failed is most likely reading what was saved: a layout or a row that
    // no longer has the shape Rogue Scientist expects.
    const home = homeDir(), log = logError("start", e), db = dbIn(home), file = basename(db)
    throw new Stop(`Rogue Scientist could not start: ${plain(e instanceof Error ? e.message : String(e))}\n${log ? `The full error is in ${log}. ` : ""}If something saved in ${db} can no longer be read, moving ${file} out of ${home} (together with ${file}-wal and ${file}-shm, if they are there) lets Rogue Scientist start again with an empty database.`)
  }
}
