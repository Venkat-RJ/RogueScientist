/**
 * The commands and their options: the command line taken apart, with nothing guessed and nothing dropped.
 */
import { statSync } from "node:fs"
import { resolve } from "node:path"
import type { PermissionMode } from "../core/types"
import { RESEARCH_HELP } from "../research/cli"
import { expandHome } from "../store/paths"
import { COMPUTE_HELP } from "./compute"
import { Stop } from "./errors"
import { CONFIG_HELP, DIRECTIONS_HELP, GOAL_HELP, GOOGLE_HELP, GROQ_HELP, HELP, HUGGINGFACE_HELP, IDEAS_HELP, LINES_HELP, NVIDIA_HELP, PATH_HELP, RESUME_HELP, RUN_HELP, SCORE_HELP, SESSIONS_HELP, SPENT_HELP, STATUS_HELP, SURVEY_HELP, THINK_HELP, ZAI_HELP } from "./help"
import { listed, quoted } from "./output"

/** Options that take no value. Every other option takes one. */
const SWITCHES = ["allow-all", "json", "here"]
const MODES = ["allow-all", "ask", "accept-edits", "read-only"]
export const COMMANDS = {
  run: { options: ["provider", "agent", "model", "cwd", "permission", "allow-all", "json"], help: RUN_HELP },
  resume: { options: ["provider", "model", "cwd", "permission", "allow-all", "json"], help: RESUME_HELP },
  sessions: { options: ["provider", "search", "limit", "here", "cwd", "json"], help: SESSIONS_HELP },
  status: { options: ["json"], help: STATUS_HELP },
  goal: { options: ["as", "cwd", "json"], help: GOAL_HELP },
  spent: { options: ["json"], help: SPENT_HELP },
  ideas: { options: ["json", "as"], help: IDEAS_HELP },
  path: { options: ["as", "json"], help: PATH_HELP },
  paths: { options: ["as", "json"], help: PATH_HELP },
  lines: { options: ["as", "json"], help: LINES_HELP },
  directions: { options: ["as", "json"], help: DIRECTIONS_HELP },
  think: { options: ["as", "model", "cwd"], help: THINK_HELP },
  survey: { options: ["as"], help: SURVEY_HELP },
  score: { options: ["cwd", "as", "json", "score", "goal", "name", "baseline", "noise", "path", "note", "origin", "source", "breaks", "job", "retracts", "extra"], help: SCORE_HELP },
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
export const isCommand = (name: string | undefined): name is Command => name !== undefined && Object.hasOwn(COMMANDS, name)
export type Flags = Record<string, string | true>
export type Next = number | { cwd: string; open?: string } 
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
export const optionLike = (a: string | undefined) => a !== undefined && OPTION_LIKE.test(a)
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
export function directory(value: string | true | undefined): string {
  if (typeof value !== "string") return process.cwd()
  const dir = resolve(expandHome(value))
  let found: "directory" | "file" | undefined
  try { found = statSync(dir).isDirectory() ? "directory" : "file" } catch { /* not there */ }
  if (found !== "directory") throw new Stop(`--cwd must name a directory that exists, and ${quoted(value)} ${found ? "is a file" : "does not exist"}.`, 2)
  return dir
}
/** What a turn was asked to run under, checked before anything starts. */
export function turnOptions(flags: Flags): { mode?: PermissionMode; allowAll: boolean } {
  const mode = flags.permission
  if (mode !== undefined && !MODES.includes(mode as string)) throw new Stop(`--permission must be allow-all, ask, accept-edits or read-only, not ${quoted(String(mode))}.`, 2)
  return { mode: mode as PermissionMode | undefined, allowAll: flags["allow-all"] === true }
}
