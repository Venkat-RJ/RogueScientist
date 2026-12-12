/**
 * Rogue Scientist UI: what the components show, read from what Rogue Scientist already has. A conversation's entries, the records of
 * the conversations it started and the messages Rogue Scientist carried between agents are turned into the typed data the
 * components take. Nothing is estimated or filled in: a figure that is not known is left out.
 */
import type { Item, SessionRecord } from "../../core/types"
import { parseDelegates, parseReport, type ReportRow } from "../../collab/helpers"
import { providerForRuntime } from "../../collab/runner"
import { tildify } from "../../store/paths"
import type { State } from "./layout"
import { toolSaid } from "./acts"

// ── helpers an agent asked for ──────────────────────────────────────────────────────────────────────────────────

export interface HelperView {
  key: string
  /** The agent's name as the person knows it. */
  name: string
  model?: string
  /** The research path it was given, by the name the agent that leads chose for it. */
  path?: string
  state: State
  /** What it was asked to do, whole. */
  task: string
  /** What it answered, whole, once the results have come back. */
  reply?: string
  error?: string
  elapsedMs?: number
  sessionId?: string
}
export interface Delegation { helpers: HelperView[]; answered: boolean }

/** A conversation Rogue Scientist started of itself, by its title: a mind that only thought (THOUGHT in board/second.ts) or the literature survey (SURVEY in prior/survey.ts). */
const OWN_START = /^↳ (fresh-mind|think-|prior-work · )/
/** The agents an entry asked for, in the order it asked. Empty when it asked for none. */
export const asksOf = (item: Item) => (item.kind === "assistant" && !item.streaming && item.text.includes("<roguescientist-delegate") ? parseDelegates(item.text) : [])

/** How a helper stands while the request it belongs to is still being worked on, as Rogue Scientist's own bookkeeping has it. */
export type LiveHelper = "running" | "completed" | "failed" | "stopped"
/**
 * How a helper stands when no results have come back for it. A conversation that is at rest has not thereby
 * finished its task: unless Rogue Scientist's bookkeeping says it completed and the others are still at work, a helper
 * that never reported is shown as stopped, which is what happened to it, whoever stopped it.
 */
function stateOf(record: SessionRecord, live: LiveHelper | undefined): State {
  if (record.status === "working") return "running"
  if (record.status === "waiting") return "waiting"
  if (record.status === "error" || live === "failed") return "failed"
  return live === "completed" ? "done" : live === "running" ? "running" : "stopped"
}
const reported = (row: ReportRow): State => (row.status === "finished" ? "done" : row.status === "stopped" ? "stopped" : "failed")

/**
 * How a request for help stands. Each agent asked for is matched with the conversation Rogue Scientist started for it and,
 * when the results are back, with its part of them.
 * @param children conversations this one started, oldest first, from the moment of the request up to the next one
 * @param report the results message that followed the request, when there is one
 * @param pending the request is still waiting for the person's answer
 * @param reportAt when the results came back. A helper's conversation may be gone on with afterwards, and its
 *   record then says a later time: what it took for the request ends, at the latest, when the results were carried back.
 */
export function delegationOf(item: Item, children: SessionRecord[], report: ReportRow[] | undefined, opts: { nameOf: (provider: string) => string; now: number; pending?: boolean; reportAt?: number; live?: Map<string, LiveHelper> }): Delegation | undefined {
  const asks = asksOf(item)
  if (!asks.length) return undefined
  const free = [...children], rows = [...(report ?? [])]
  const helpers = asks.map((ask, i): HelperView => {
    const provider = providerForRuntime(ask.agent.trim().toLowerCase())
    // A path is matched by its name, which its conversation carries in its title: with several paths given to the
    // same agent (a swarm of 26, eight of them GPT models), the first conversation of that agent is not this path's,
    // and each name stood beside another path's model and state (a live run, 2026-12-07).
    const mine = (c: SessionRecord) => c.provider === provider || c.provider.replace(/^acp:/, "") === provider
    const named = ask.path ? free.findIndex(c => mine(c) && (c.title ?? "").startsWith(`↳ ${ask.path} ·`)) : -1
    const at = named >= 0 ? named : free.findIndex(mine)
    const child = at >= 0 ? free.splice(at, 1)[0]! : undefined
    const rowAt = rows.findIndex(r => r.agent === (child?.provider ?? provider))
    const row = rowAt >= 0 ? rows.splice(rowAt, 1)[0]! : undefined
    const name = row?.name ?? opts.nameOf(child?.provider ?? provider)
    const base = { key: child?.id ?? `${item.id}:${i}`, name, model: child?.model ?? ask.model, path: ask.path, task: ask.task, sessionId: child?.id }
    if (!child) return { ...base, state: opts.pending ? "waiting" : "queued" }
    const running = child.status === "working" || child.status === "waiting"
    return {
      ...base, state: row ? reported(row) : stateOf(child, opts.live?.get(child.id)), reply: row?.reply || undefined, error: row?.error ?? (child.status === "error" ? child.error : undefined),
      elapsedMs: Math.max(0, (row || !running ? Math.min(child.updatedAt, opts.reportAt ?? Infinity) : opts.now) - child.createdAt),
    }
  })
  return { helpers, answered: !!report }
}

/**
 * For every entry that asked for help: the conversations started for it and the results that came back.
 * A request owns what happened between it and the next request. The message that carried the results back is
 * a key to the same record, so both ends of a handoff show the same thing.
 */
export function delegations(items: Item[], children: SessionRecord[], opts: { nameOf: (provider: string) => string; now: number; pendingId?: string; /** Helpers of the request being worked on now, by conversation. */ live?: Map<string, LiveHelper> }): Map<string, Delegation> {
  const out = new Map<string, Delegation>()
  const asking = items.filter(i => asksOf(i).length > 0)
  // A conversation that Rogue Scientist started itself answers no request: a mind that only thought, the survey of prior
  // work. Both begin with the first brief, at the moment of the first request for paths, and a request that was
  // not started was shown as "Started 4 research paths", its first path with the survey's model and time and its
  // third with a fresh mind's (a live run, 2026-12-12).
  const kids = children.filter(c => !OWN_START.test(c.title ?? "")).sort((a, b) => a.createdAt - b.createdAt)
  asking.forEach((item, n) => {
    const until = asking[n + 1]?.ts ?? Infinity
    const mine = kids.filter(c => c.createdAt >= item.ts && c.createdAt < until)
    const at = items.indexOf(item), end = asking[n + 1] ? items.indexOf(asking[n + 1]!) : items.length
    const result = items.slice(at + 1, end).find(i => i.kind === "user" && i.source === "collab" && !!parseReport(i.text))
    const report = result?.kind === "user" ? parseReport(result.text)?.rows : undefined
    // only the last request can still be waiting for an answer
    const d = delegationOf(item, mine, report, { ...opts, reportAt: result?.ts, pending: n === asking.length - 1 && !mine.length && !report && opts.pendingId !== undefined })
    if (d) { out.set(item.id, d); if (result) out.set(result.id, d) }
  })
  return out
}

/** One state for several: what a person has to know first comes first. */
export function overall(states: State[]): State {
  for (const s of ["waiting", "running", "failed", "stopped", "queued"] as State[]) if (states.includes(s)) return s
  return states.length ? "done" : "idle"
}

// ── files a turn changed ────────────────────────────────────────────────────────────────────────────────────────

export interface FileChange { path: string; change: "created" | "modified" | "deleted"; added: number; removed: number }

/** The files of a unified diff, with what happened to each and how many lines went in and out. */
export function diffFiles(diff: string, fallbackPath?: string): FileChange[] {
  const out: FileChange[] = []
  const lines = diff.split("\n")
  let current: FileChange | undefined
  const strip = (p: string) => p.replace(/^[ab]\//, "").replace(/\t.*$/, "")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      const from = line.slice(4).trim(), to = lines[i + 1]!.slice(4).trim()
      current = { path: strip(to === "/dev/null" ? from : to), change: from === "/dev/null" ? "created" : to === "/dev/null" ? "deleted" : "modified", added: 0, removed: 0 }
      out.push(current)
      i++
      continue
    }
    if (!current) {
      if (!line.startsWith("+") && !line.startsWith("-")) continue
      current = { path: fallbackPath ?? "", change: "modified", added: 0, removed: 0 }
      out.push(current)
    }
    if (line.startsWith("+")) current.added++
    else if (line.startsWith("-")) current.removed++
  }
  return out.filter(f => f.path)
}

/**
 * A path as the person reads it in a conversation: from the conversation's directory when it is inside it. Codex
 * names files by their whole path, and a list cut to the pane's width kept "…exter-exp010-helpers-score/models/x.py",
 * the part of the path everyone already knows (Experiment 010).
 */
export function within(path: string, cwd?: string): string {
  if (!cwd) return path
  const dir = cwd.endsWith("/") ? cwd : cwd + "/"
  return path.startsWith(dir) && path.length > dir.length ? path.slice(dir.length) : path
}

/**
 * Links to files on this machine, as a person reads them in a pane. Codex links every file it names to its whole
 * path, and a terminal shows a link as its text with its target after it: a table cell that said "Blend the
 * proposals" ran on for four rows of "/Users/…/.tmp/roguescientist-exp010-helpers-score/models/…" (Experiment 010). A link
 * whose text already names the file is its text alone, with the line it points to; any other keeps its target,
 * named from the conversation's directory. Links to the web, and whatever is in a block of code, are left as they are.
 */
export function localLinks(text: string, cwd?: string, home = tildify): string {
  if (!text.includes("](")) return text
  return text.split(/(^```[^\n]*\n[\s\S]*?^```[^\n]*$)/m).map((part, i) => (i % 2 ? part : part.replace(/\[([^\]\n]+)\]\((<[^>\n]+>|[^)\s]+)\)/g, (whole, label: string, raw: string) => {
    let target = raw.startsWith("<") ? raw.slice(1, -1) : raw
    if (target.startsWith("file://")) target = target.slice(7)
    if (!target.startsWith("/") && !target.startsWith("~/")) return whole
    const at = /(?::(\d+)(?::\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/.exec(target)
    const path = at ? target.slice(0, at.index) : target, line = at ? at[1] ?? at[2] : undefined
    let shown = within(path, cwd)
    if (shown === path) shown = home(path)
    const bare = label.replace(/^`|`$/g, ""), name = path.slice(path.lastIndexOf("/") + 1)
    const where = line ? `:${line}` : ""
    // the text is the file: nothing to add but the line
    if (bare === name || bare === shown || shown.endsWith("/" + bare) || bare === `${shown}${where}` || bare === `${name}${where}`) return bare.endsWith(where) ? label : label.startsWith("`") ? `\`${bare}${where}\`` : `${label}${where}`
    return `[${label}](${shown}${where})`
  }))).join("")
}

/** Every file the entries changed, each once, in the order first touched. Edits that were refused or failed are left out. */
export function fileChanges(items: Item[], cwd?: string): FileChange[] {
  const byPath = new Map<string, FileChange>()
  for (const it of items) {
    if (it.kind !== "tool" || it.toolKind !== "edit" || it.status !== "ok") continue
    const named = it.paths?.[0] ?? (/^(?:Edit|Write|Create|Update|Delete)\s+(\S.*)$/.exec(it.title)?.[1])
    const files = (it.diff ? diffFiles(it.diff, named) : named ? [{ path: named, change: "modified" as const, added: 0, removed: 0 }] : []).map(f => ({ ...f, path: within(f.path, cwd) }))
    for (const f of files) {
      const seen = byPath.get(f.path)
      if (!seen) { byPath.set(f.path, { ...f }); continue }
      seen.added += f.added; seen.removed += f.removed
      // created and then edited is still a new file; anything that ends deleted is deleted
      if (f.change === "deleted") seen.change = "deleted"
      else if (seen.change === "deleted") seen.change = f.change
    }
  }
  return [...byPath.values()]
}

// ── an exit that is not a failure ───────────────────────────────────────────────────────────────────────────────

/**
 * Programs whose exit status 1 answers a question instead of saying that something went wrong: a search that found
 * nothing, files that differ, a test that is false, no process of that name. All nine "failed" commands of
 * Experiment 006 were rg finding nothing or diff on files that differ, and a card that is red for those says nothing.
 */
const ANSWERS: Record<string, string> = { rg: "no match", grep: "no match", egrep: "no match", fgrep: "no match", diff: "differs", cmp: "differs", test: "false", "[": "false", "[[": "false", pgrep: "none" }
/** Words that run the word after them as the program: that program decides the exit. */
const RUNS_NEXT = new Set(["env", "command", "builtin", "exec", "time", "nohup"])

/** A command line cut at the operators that end a command (`;`, `&&`, `||`, `|`, `&`), outside quotes and parentheses. */
function commandsOf(line: string): string[] {
  const parts: string[] = []
  let cur = "", quote = "", depth = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quote) {
      cur += ch
      if (ch === "\\" && quote === '"' && i + 1 < line.length) cur += line[++i]
      else if (ch === quote) quote = ""
      continue
    }
    if (ch === "\\") { cur += ch + (line[i + 1] ?? ""); i++; continue }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; cur += ch; continue }
    if (ch === "(") depth++
    else if (ch === ")") depth = Math.max(0, depth - 1)
    else if (depth === 0) {
      // a comment runs to the end of the line
      if (ch === "#" && (!cur || /\s$/.test(cur))) break
      // `2>&1` and `&>` send output somewhere: they end nothing
      const redirect = ch === "&" && (line[i - 1] === ">" || line[i - 1] === "<" || line[i + 1] === ">")
      if (ch === ";" || ch === "|" || (ch === "&" && !redirect)) {
        parts.push(cur); cur = ""
        if (line[i + 1] === ch || (ch === "|" && line[i + 1] === "&")) i++
        continue
      }
    }
    cur += ch
  }
  parts.push(cur)
  return parts.map(p => p.trim()).filter(Boolean)
}

/**
 * The program whose exit a command line ends with: the last command of the line (after `cd … &&`), the last stage
 * of its pipe, without the variables set for it or a word such as `env` that runs it. Undefined for a script of
 * several lines, whose exit is not read from one of them, and for a test turned round with `!`.
 */
export function lastProgram(script: string): { program: string; alone: boolean } | undefined {
  const text = script.trim()
  if (!text || text.includes("\n")) return undefined
  const all = commandsOf(text)
  let last = all[all.length - 1]
  if (!last) return undefined
  // a subshell's exit is that of what runs last in it
  if (last.startsWith("(") && last.endsWith(")")) { const inner = lastProgram(last.slice(1, -1)); return inner && { ...inner, alone: inner.alone && all.length === 1 } }
  const words = last.match(/(?:[^\s'"]+|'[^']*'|"(?:\\.|[^"\\])*")+/g) ?? []
  let at = 0
  while (at < words.length) {
    const word = words[at]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || /^\d*[<>]/.test(word)) { at++; continue }
    if (RUNS_NEXT.has(word)) { at++; while (at < words.length && words[at]!.startsWith("-")) at++; continue }
    break
  }
  const first = words[at]
  if (!first || first === "!") return undefined
  const program = first.replace(/^\\/, "").replace(/^['"]|['"]$/g, "")
  return { program: program.slice(program.lastIndexOf("/") + 1), alone: all.length === 1 }
}

/**
 * What exit status 1 of a command says, when it says something other than that the command failed: "no match" for a
 * search, "differs" for a comparison, "false" for a test, "none" for pgrep. Undefined for every other end, and when
 * the output says that an earlier command of the line went wrong (`cd` into a directory that is not there), since
 * its exit may be the one reported.
 */
export function exitSays(item: Item): string | undefined {
  if (item.kind !== "tool" || item.toolKind !== "exec" || item.status !== "error" || item.exitCode !== 1) return undefined
  const input = item.input && typeof item.input === "object" ? (item.input as Record<string, unknown>) : {}
  // the whole command when the title could not show all of it; Claude Code's own input is the command as its shell reads it.
  // A subagent's call is titled with its name first ("↳ sweep_a: rg foo ."), which is not part of the command.
  const title = item.by && item.title.startsWith(`↳ ${item.by}: `) ? item.title.slice(`↳ ${item.by}: `.length) : item.title
  const script = item.command ?? (item.tool === "Bash" && typeof input.command === "string" ? input.command : undefined) ?? (title.endsWith("…") ? "" : title)
  const last = lastProgram(script)
  const word = last ? ANSWERS[last.program] : undefined
  if (!word || !last) return undefined
  if (!last.alone && /no such file or directory|command not found|permission denied|not a directory/i.test(item.output ?? "")) return undefined
  return word
}
/** A command that ended with an error that is one. */
export const failedCommand = (item: Item) => item.kind === "tool" && item.toolKind === "exec" && item.status === "error" && !exitSays(item)

// ── what a turn did ─────────────────────────────────────────────────────────────────────────────────────────────

export interface Outcome {
  /** From the message that started the turn to its last entry. */
  elapsedMs: number
  commands: number
  /** Commands that ended with an error. An exit that answers a question (a search that found nothing) is not one. */
  failed: number
  /** Tool calls other than commands, edits and subagents: reads, searches, fetches. */
  lookups: number
  files: FileChange[]
  /** Agents that were brought in and reported back. */
  helpers: number
  /** The subagents the agent started by itself in the turn, by name, when it started any. */
  subagents?: string[]
  /** How many of the turn's commands were its subagents', when any were. */
  theirs?: number
  /** Tools the agent never said the end of, when there were any. */
  unreported?: number
  /** What the turn's commands wrote, as the "files" entry of the turn has it. */
  written?: { id: string; text: string }
}

const isReport = (it: Item) => it.kind === "user" && it.source === "collab" && !!parseReport(it.text)

/** What one turn did, counted from its entries. Undefined for a turn that used no tool: an answer in words needs no summary under it. */
function outcomeOfTurn(start: Item, turn: Item[], cwd?: string): { at: string; outcome: Outcome } | undefined {
  const last = turn.findLast(i => i.kind === "assistant")
  if (!last || last.kind !== "assistant" || last.streaming) return undefined
  const tools = turn.filter((i): i is Extract<Item, { kind: "tool" }> => i.kind === "tool")
  if (tools.some(t => t.status === "running" || t.status === "pending")) return undefined
  const helpers = turn.reduce((n, i) => n + (i.kind === "user" && i.source === "collab" ? parseReport(i.text)?.rows.length ?? 0 : 0), 0)
  if (!tools.length && !helpers) return undefined
  const commands = tools.filter(t => t.toolKind === "exec")
  // a subagent is not a lookup: it is counted by its name, with the commands that were its own
  const subagents = [...new Set(tools.flatMap(t => (t.subagent?.name ? [t.subagent.name] : [])))]
  const theirs = commands.filter(t => t.by).length, unreported = tools.filter(t => t.status === "unreported").length
  const written = turn.findLast(i => i.kind === "files")
  return { at: last.id, outcome: {
    elapsedMs: Math.max(0, last.ts - start.ts), commands: commands.length, failed: commands.filter(failedCommand).length,
    lookups: tools.filter(t => t.toolKind !== "exec" && t.toolKind !== "edit" && t.toolKind !== "think" && t.toolKind !== "agent").length, files: fileChanges(turn, cwd), helpers,
    subagents: subagents.length ? subagents : undefined, theirs: theirs || undefined, unreported: unreported || undefined,
    written: written?.kind === "files" ? { id: written.id, text: written.text } : undefined,
  } }
}

/**
 * What each finished turn of a conversation did, by the id of the turn's last answer. A turn begins with a message
 * and runs to the next one; results Rogue Scientist carried back from helpers are part of the turn that asked for them.
 * @param busy the conversation is working: its last turn has not ended, whatever its entries look like
 * @param cwd the conversation's directory: the files in it are named from there
 */
export function outcomes(items: Item[], busy = false, cwd?: string): Map<string, Outcome> {
  const out = new Map<string, Outcome>()
  let start = -1
  const close = (end: number, last: boolean) => {
    if (start < 0 || (last && busy)) return
    const o = outcomeOfTurn(items[start]!, items.slice(start + 1, end), cwd)
    if (o) out.set(o.at, o.outcome)
  }
  items.forEach((it, i) => { if (it.kind === "user" && !isReport(it)) { close(i, false); start = i } })
  close(items.length, true)
  return out
}

/** What a conversation did from a moment on, counted from its entries: the account of a stretch nobody watched. */
export interface Stretch {
  /** Messages that began a turn: the person's, Rogue Scientist's, other agents'. */
  turns: number
  commands: number
  failed: number
  files: FileChange[]
  /** Agents that were brought in and reported back. */
  helpers: number
}
export function stretchSince(items: Item[], from: number, cwd?: string): Stretch {
  const after = items.filter(i => i.ts >= from)
  const commands = after.filter((i): i is Extract<Item, { kind: "tool" }> => i.kind === "tool" && i.toolKind === "exec")
  return {
    turns: after.filter(i => i.kind === "user" && !isReport(i)).length,
    commands: commands.length, failed: commands.filter(failedCommand).length,
    files: fileChanges(after, cwd),
    helpers: after.reduce((n, i) => n + (i.kind === "user" && i.source === "collab" ? parseReport(i.text)?.rows.length ?? 0 : 0), 0),
  }
}

// ── an agent's own plan ─────────────────────────────────────────────────────────────────────────────────────────

export interface Step { label: string; state: State }
const STEP_STATE: Record<string, State> = { completed: "done", done: "done", in_progress: "running", inprogress: "running", failed: "failed", blocked: "blocked" }
/**
 * The steps of a plan an agent keeps with its own planning tool, as the tool call carried them: Claude Code's
 * TodoWrite hands over a list, Codex's plan arrives as lines marked [x], [~] and [ ]. Undefined for any other tool call.
 */
export function planSteps(item: Item): Step[] | undefined {
  if (item.kind !== "tool" || item.toolKind !== "think") return undefined
  const o = item.input && typeof item.input === "object" ? (item.input as Record<string, unknown>) : {}
  const list = Array.isArray(o.todos) ? o.todos : Array.isArray(o.plan) ? o.plan : Array.isArray(o.steps) ? o.steps : undefined
  if (list?.length) {
    const steps: Step[] = []
    for (const raw of list) {
      const e = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
      const label = [e.content, e.step, e.title, e.text].find((v): v is string => typeof v === "string" && !!v.trim())
      if (!label) return undefined
      const status = typeof e.status === "string" ? e.status.toLowerCase().replace(/[\s-]+/g, "_") : ""
      steps.push({ label: label.replace(/\s+/g, " ").trim(), state: STEP_STATE[status] ?? "queued" })
    }
    return steps
  }
  if (item.tool !== "plan" || !item.output) return undefined
  const lines = item.output.split("\n").map(l => l.trim()).filter(Boolean)
  const steps = lines.map(l => /^\[( |x|~)\]\s+(.+)$/.exec(l)).map(m => (m ? { label: m[2]!, state: (m[1] === "x" ? "done" : m[1] === "~" ? "running" : "queued") as State } : undefined))
  return steps.length && steps.every(Boolean) ? (steps as Step[]) : undefined
}
/** The last plan of a conversation: the one that says how the work stands now. Earlier ones are how it stood. */
export const latestPlan = (items: Item[]) => items.findLast(i => !!planSteps(i))?.id

// ── a run of steps, drawn as one row ────────────────────────────────────────────────────────────────────────────

type ToolItem = Extract<Item, { kind: "tool" }>
/**
 * Steps an agent took one after another with nothing said in between: files read, searches, commands that ended.
 * A conversation that shows each as a row is a page of commands, and what the agent said and found is lost among
 * them. So a run of them is one row that says how many and of what kind, and opens to every one as it was. Nothing
 * is left out: each step is still there, with its output, and search, copy and export read the entries themselves.
 */
export interface Steps {
  id: string
  items: Array<ToolItem | Extract<Item, { kind: "reasoning" | "notice" | "files" }>>
  /** It is all the work of a finished turn: the id of the turn's last answer, by which what the turn did is known. */
  turn?: string
  /** It is what a turn did that ended without an answer (stopped at a limit, Rogue Scientist closed) and that another turn has followed. */
  cut?: boolean
  /** How many such turns in a row it stands for. */
  times?: number
}
/** A run shorter than this is drawn as its rows: two lines are not worth a row that hides them. */
export const STEPS_FROM = 3
/**
 * A step that keeps a row of its own: what still runs or waits for an answer, what was refused, what runs on after
 * its call (a subagent, a background command), a change to a file, what agents said to each other, and the agent's plan.
 */
export function standsAlone(t: ToolItem): boolean {
  return standsApart(t) || acted(t)
}
/** A command that did something to the run (started a job, gave a share, named a direction: src/ui/kit/acts.ts). While its turn runs it is a row that says so; once the turn has ended it is part of the turn's work, whose row says what the turn changed. */
const acted = (t: ToolItem) => !!toolSaid(t)?.did
function standsApart(t: ToolItem): boolean {
  // a wait that is over says nothing more; what a subagent reported, and a message between agents, is worth its row
  const waited = t.toolKind === "agent" && /(^|: )Wait for /.test(t.title)
  return t.status === "running" || t.status === "pending" || t.status === "denied" || !!t.subagent || !!t.job || t.toolKind === "edit" || (t.toolKind === "agent" && !waited) || !!planSteps(t)
}
/**
 * The entries of a conversation as the rows it is drawn in: each entry, or a run of quiet steps as one. `alone`
 * names entries that keep a row whatever they are (one that waits for the person, the plan as it stands now).
 */
/**
 * Notes about what Rogue Scientist passed to the agent behind the scenes, and about a goal and what Rogue Scientist does to reach it.
 * The first are in the activity log, the second on the Board, in the brief (the person wanted the goal and what goes
 * with it in the brief only). In the chat they were rows nobody could do anything with.
 */
const BEHIND = /^.{0,60} was told what was tried here before[:,]|^Goal: |^Rogue Scientist keeps this agent working until |Rogue Scientist asked .{1,80} (?:for ideas|to check that)|Rogue Scientist gave .{1,80} a turn at the work itself/
export function quietRows(all: Item[], alone?: (id: string) => boolean, ends?: ReadonlySet<string>): Array<Item | Steps> {
  const items = all.some(i => i.kind === "notice" && i.level === "info" && BEHIND.test(i.text)) ? all.filter(i => !(i.kind === "notice" && i.level === "info" && BEHIND.test(i.text))) : all
  if (!ends?.size) return quietRuns(items, alone)
  // A turn that has ended is read for what was asked and what was answered. What the agent did in between (its
  // commands and lookups, its thinking, Rogue Scientist's notes on them, the files they wrote) is one row that says how much
  // it was, and opens to all of it. While a turn runs, its steps are rows: that is when they are watched. What needs
  // a row of its own keeps it: a change to a file, a refusal, a warning, what agents said to each other, the plan.
  const out: Array<Item | Steps> = []
  const work = (it: Item): it is Steps["items"][number] => (it.kind === "tool" && !standsApart(it) && !alone?.(it.id)) || it.kind === "reasoning" || it.kind === "files" || (it.kind === "notice" && it.level === "info" && SCORE_NOTICE.test(it.text))
  let from = 0
  const close = (to: number) => {
    const turn = items.slice(from, to), answer = turn.findLast(i => i.kind === "assistant")
    // A turn that ended without an answer, and that another turn has followed, is over too: what it did and how it
    // ended is one row. Left as rows, three such turns were twenty rows of commands, limits and warnings that nobody
    // could act on any more, and read as if several agents had been at work.
    if (to < items.length && !(answer && ends.has(answer.id))) {
      const note = (it: Item) => it.kind === "notice" && (it.level === "info" || it.level === "warn")
      const past = (it: Item): it is Steps["items"][number] => note(it) || work(it)
      const all = turn.filter(past)
      if (all.some(i => i.kind === "tool")) {
        // several such turns one after the other (Rogue Scientist restarted three times) are one row, not a column of them
        const prev = out[out.length - 1], opener = turn[0]
        const quiet = opener?.kind === "user" && opener.source === "collab" && opener.text.startsWith("Rogue Scientist keeps you working")
        if (prev && "items" in prev && prev.cut && quiet && turn.every(it => it === opener || past(it))) { out[out.length - 1] = { ...prev, items: [...prev.items, ...all], times: (prev.times ?? 1) + 1 }; return }
        let put = false
        for (const it of turn) {
          if (!past(it)) out.push(it)
          else if (!put) { out.push({ id: `${all[0]!.id}.steps`, items: all, cut: true }); put = true }
        }
        return
      }
    }
    const did = answer && ends.has(answer.id) ? turn.filter(work) : []
    if (!answer || !did.some(i => i.kind === "tool")) { out.push(...quietRuns(turn, alone)); return }
    let placed = false
    for (const it of turn) {
      if (!work(it)) out.push(it)
      else if (!placed) { out.push({ id: `${did[0]!.id}.steps`, items: did, turn: answer.id }); placed = true }
    }
  }
  items.forEach((it, i) => { if (it.kind === "user" && !isReport(it) && i > from) { close(i); from = i } })
  close(items.length)
  return out
}
/** Runs of quiet steps as one row each, wherever three or more follow one another. */
/** Rogue Scientist's note that a row of the score file is a new best. The Board lists that row, so in a finished turn the note is part of its work; any other note (what was allowed, what was restarted) stays where it was said. */
const SCORE_NOTICE = /^(?:New best:|Best within the noise, not counted as a gain:) row \d+ of /
function quietRuns(items: Item[], alone?: (id: string) => boolean): Array<Item | Steps> {
  const out: Array<Item | Steps> = []
  let run: Steps["items"] = []
  const flush = () => {
    // thinking at the end of a run belongs to what comes after it
    let tail: Steps["items"] = []
    while (run.length && run[run.length - 1]!.kind === "reasoning") tail = [run.pop()!, ...tail]
    if (run.filter(i => i.kind === "tool").length >= STEPS_FROM) out.push({ id: `${run[0]!.id}.steps`, items: run })
    else out.push(...run)
    out.push(...tail)
    run = []
  }
  for (const item of items) {
    if (item.kind === "tool" && !standsAlone(item) && !alone?.(item.id)) run.push(item)
    else if (item.kind === "reasoning" && run.length) run.push(item)
    else { flush(); out.push(item) }
  }
  flush()
  return out
}
export const isSteps = (row: Item | Steps): row is Steps => !("kind" in row)

const READS = new Set(["cat", "head", "tail", "nl", "less", "bat", "wc", "file", "stat"])
const LOOKS = new Set(["rg", "grep", "find", "ls", "fd", "tree", "du", "df", "pwd", "which"])
/** What a step was, in one word, from the tool and, for a command, the program it ran. */
export function stepKind(t: ToolItem): "read" | "search" | "web" | "run" | "other" {
  if (t.toolKind === "read") return "read"
  if (t.toolKind === "search") return "search"
  // a search of the web or a page opened there
  if (t.toolKind === "fetch") return "web"
  if (t.toolKind !== "exec") return "other"
  // a command that only read how the run stands (its jobs, its shares, the goal) looked, and ran nothing
  const said = toolSaid(t)
  if (said && !said.did) return "search"
  const script = t.command ?? (t.title.endsWith("…") ? "" : t.title.replace(/^↳ [^:]+: /, ""))
  const program = lastProgram(script)?.program
  if (!program) return "run"
  if (READS.has(program) || (program === "sed" && /\s-n\s/.test(script) && !/\s-i\b/.test(script))) return "read"
  if (LOOKS.has(program) || (program === "git" && /\bgit\s+(status|log|diff|show|branch)\b/.test(script))) return "search"
  return "run"
}
/** What a run of steps says of itself: how many, of which kinds, how many went wrong and how many were a subagent's. */
export function stepsSummary(steps: Steps): { count: number; kinds: string; failed: number; bySub: number; last?: ToolItem; ms: number } {
  const tools = steps.items.filter((i): i is ToolItem => i.kind === "tool")
  const n = { read: 0, search: 0, web: 0, run: 0, other: 0 }
  for (const t of tools) n[stepKind(t)]++
  const kinds = [n.read ? `read ${n.read}` : "", n.search ? `looked ${n.search}` : "", n.web ? `web ${n.web}` : "", n.run ? `ran ${n.run}` : "", n.other ? `${n.other} other` : ""].filter(Boolean).join(" · ")
  const ms = tools.reduce((sum, t) => sum + (t.endedAt !== undefined ? Math.max(0, t.endedAt - (t.runningSince ?? t.ts)) : 0), 0)
  return { count: tools.length, kinds, failed: tools.filter(t => failedCommand(t)).length, bySub: tools.filter(t => !!t.by).length, last: tools[tools.length - 1], ms }
}
