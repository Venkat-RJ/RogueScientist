import type { ToolKind } from "../core/types"
import { asText, commandLine, obj, str } from "../providers/emitter"

type Json = Record<string, any>

export function claudeToolKind(name: unknown): ToolKind {
  if (typeof name !== "string") return "other"
  if (name === "Bash" || name === "BashOutput" || name === "KillShell") return "exec"
  if (name === "Edit" || name === "Write" || name === "MultiEdit" || name === "NotebookEdit") return "edit"
  if (name === "Read" || name === "NotebookRead") return "read"
  if (name === "Grep" || name === "Glob" || name === "LS" || name === "ToolSearch") return "search"
  if (name === "WebFetch" || name === "WebSearch") return "fetch"
  if (name === "Task" || name === "Agent") return "agent"
  if (name === "TodoWrite") return "think"
  if (name.startsWith("mcp__")) return "mcp"
  return "other"
}
/** Path relative to the working directory. macOS reports /private/var for /var and /private/tmp for /tmp, so both spellings are tried. */
const short = (p: unknown, cwd: string) => {
  if (typeof p !== "string") return ""
  for (const base of [cwd, cwd.startsWith("/private/") ? cwd.slice(8) : "/private" + cwd]) if (p.startsWith(base + "/")) return p.slice(base.length + 1)
  return p
}
const oneLine = (s: unknown, n = 90) => { const t = asText(s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t }
/** A title for a tool call. The input is whatever the model sent, so nothing in it is taken to be text. */
export function claudeToolTitle(name: unknown, input: unknown, cwd: string): string {
  const i = obj(input)
  switch (name) {
    case "Bash": return commandLine(i.command) || "Run command"
    case "Read": return `Read ${short(i.file_path, cwd)}`
    case "Edit": case "MultiEdit": return `Edit ${short(i.file_path, cwd)}`
    case "Write": return `Write ${short(i.file_path, cwd)}`
    case "NotebookEdit": return `Edit notebook ${short(i.notebook_path, cwd)}`
    case "Grep": return `Search ${oneLine(i.pattern, 60)}${str(i.path) ? ` in ${short(i.path, cwd)}` : ""}`
    case "Glob": return `Find ${oneLine(i.pattern, 60)}`
    case "WebFetch": return `Fetch ${oneLine(i.url, 80)}`
    case "WebSearch": return `Web search ${oneLine(i.query, 70)}`
    case "Task": case "Agent": return `Subagent: ${oneLine(i.description ?? i.prompt, 70)}`
    case "TodoWrite": return "Update plan"
    default: {
      if (typeof name !== "string" || !name) return "Tool call"
      // mcp__<server>__<tool>: only the first separator after the prefix divides the two, the tool's own name may hold more
      const mcp = /^mcp__(.+?)__(.+)$/s.exec(name)
      return mcp ? `${mcp[1]} › ${mcp[2]}` : name.replace(/^mcp__/, "")
    }
  }
}

/**
 * A readable diff for edit tools, built from the tool input (the CLI does not send one). An argument of the wrong
 * type is not text to show: there is no diff then, and the caller shows the input as it came.
 */
export function claudeEditDiff(name: unknown, input: unknown, cwd: string): string | undefined {
  if (!input || typeof input !== "object") return undefined
  const i = input as Json
  const path = short(i.file_path, cwd)
  const text = (v: unknown) => v == null || typeof v === "string"
  const hunk = (oldText: string, newText: string) => {
    const a = oldText ? oldText.split("\n") : [], b = newText ? newText.split("\n") : []
    return `@@ -1,${a.length} +1,${b.length} @@\n${a.map(l => "-" + l).join("\n")}${a.length && b.length ? "\n" : ""}${b.map(l => "+" + l).join("\n")}\n`
  }
  if (name === "Edit" && typeof i.old_string === "string" && text(i.new_string)) return `--- a/${path}\n+++ b/${path}\n${hunk(i.old_string, i.new_string ?? "")}`
  if (name === "MultiEdit" && Array.isArray(i.edits) && i.edits.every((e: unknown) => !!e && typeof e === "object" && text((e as Json).old_string) && text((e as Json).new_string)))
    return `--- a/${path}\n+++ b/${path}\n${i.edits.map((e: Json) => hunk(e.old_string ?? "", e.new_string ?? "")).join("")}`
  if (name === "Write" && typeof i.content === "string") {
    // a final newline ends the last line, it does not begin another one
    const lines = (i.content.endsWith("\n") ? i.content.slice(0, -1) : i.content).split("\n")
    const shown = lines.slice(0, 400)
    return `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${shown.map((l: string) => "+" + l).join("\n")}${lines.length > shown.length ? `\n+… ${lines.length - shown.length} more lines` : ""}\n`
  }
  return undefined
}
/** `/bin/zsh -lc 'ls -la'` → `ls -la` */
export function unwrapShell(command: string): string {
  const m = /^(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())
  return m ? m[2]! : command
}
