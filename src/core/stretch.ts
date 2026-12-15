/**
 * What a conversation did since a moment: turns, commands, failed commands, files changed and reports. Read from
 * its entries, nothing estimated.
 */
// ── files a turn changed ────────────────────────────────────────────────────────────────────────────────────────

import { reportOf } from "./handoff"
import type { Item } from "./types"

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
export const isReport = (it: Item) => it.kind === "user" && it.source === "collab" && !!reportOf(it)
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
    helpers: after.reduce((n, i) => n + (i.kind === "user" && i.source === "collab" ? reportOf(i)?.rows.length ?? 0 : 0), 0),
  }
}
