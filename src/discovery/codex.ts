/**
 * Codex history. The list comes from Codex's own index (state_<N>.sqlite,
 * opened read-only); a rollout file is only read, and decompressed if needed,
 * when a conversation is opened.
 */
import { existsSync, readdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Item, NativeSessionRef } from "../core/types"
import { unwrapShell } from "./transcript-format"
import { cleanTitle, isInjected, num, readForeignDb, readRange, stampOf, str, type HistorySource } from "./types"

function stateDb(home: string): string | undefined {
  if (!existsSync(home)) return undefined
  const found = readdirSync(home).map(n => /^state_(\d+)\.sqlite$/.exec(n)).filter(Boolean).sort((a, b) => Number(b![1]) - Number(a![1]))[0]
  return found ? join(home, found[0]) : undefined
}
/** Preview and full-open budgets: rollout files reach hundreds of megabytes, far more than a transcript view can use. */
export const CODEX_READ = { preview: 4 * 1024 * 1024, full: 64 * 1024 * 1024 }

/** The rollout's text, or only its last `max` bytes (from the first whole line) when it is larger than that. */
async function readRollout(path: string, max: number): Promise<{ text: string; size: number; cut: boolean }> {
  const whole = (text: string, size: number, cut: boolean) => ({ text: cut ? text.slice(text.indexOf("\n") + 1) : text, size, cut })
  if (existsSync(path)) {
    const size = statSync(path).size
    return size > max ? whole(readRange(path, size - max, max), size, true) : whole(await Bun.file(path).text(), size, false)
  }
  if (existsSync(path + ".zst")) {
    const bytes: Uint8Array = await (Bun as any).zstdDecompress(await Bun.file(path + ".zst").bytes())
    const cut = bytes.length > max
    return whole(new TextDecoder().decode(cut ? bytes.subarray(bytes.length - max) : bytes), bytes.length, cut)
  }
  throw new Error("The session file no longer exists")
}
const textOf = (content: any): string => (Array.isArray(content) ? content.map(c => (typeof c === "string" ? c : typeof c?.text === "string" ? c.text : "")).filter(Boolean).join("\n") : typeof content === "string" ? content : "")
const clip = (s: string, n = 20_000) => (s.length > n ? s.slice(0, n) + "\n… truncated …" : s)
const oneLine = (s: string, n = 120) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t }
/** A command kept as a list of arguments: the script of a `sh -c` wrapper, or the arguments in one line. */
const script = (command: unknown[], wrapped: boolean) => unwrapShell(String((wrapped ? command[2] : command.join(" ")) ?? ""))

export function parseCodexRollout(text: string): Item[] {
  const items: Item[] = []
  const lines = text.split("\n")
  const modern = text.includes('"type":"item_completed"')
  const calls = new Map<string, Extract<Item, { kind: "tool" }>>()
  let n = 0
  const idOf = (id: unknown) => str(id) ?? `h${n++}`
  // Codex numbers some items per turn ("item-8"), so an id can come back later in the same file
  const used = new Set<string>()
  const push = (item: Item) => {
    if (used.has(item.id)) { let k = 2; while (used.has(`${item.id}~${k}`)) k++; item.id = `${item.id}~${k}` }
    used.add(item.id)
    items.push(item)
  }
  const read = (j: any) => {
    const p = j?.payload
    if (!p) return
    const ts = stampOf(j.timestamp) ?? 0
    if (j.type === "event_msg" && p.type === "item_completed" && p.item) {
      const it = p.item, at = num(p.completed_at_ms) ?? ts
      if (it.type === "UserMessage") { const t = textOf(it.content); if (t.trim()) push({ kind: "user", id: idOf(it.id), ts: at, text: t, source: "native-history" }) }
      else if (it.type === "AgentMessage") { const t = textOf(it.content); if (t.trim()) push({ kind: "assistant", id: idOf(it.id), ts: at, text: t }) }
      else if (it.type === "Reasoning") { const t = textOf(it.summary_text); if (t.trim()) push({ kind: "reasoning", id: idOf(it.id), ts: at, text: t }) }
      else if (it.type === "CommandExecution") {
        const cmd = Array.isArray(it.command) ? script(it.command, it.command.length === 3 && /sh$/.test(it.command[0])) : String(it.command ?? "")
        push({ kind: "tool", id: idOf(it.id), ts: num(p.started_at_ms) ?? at, endedAt: at, tool: "shell", toolKind: "exec", title: oneLine(cmd), input: { command: cmd },
          status: it.status === "completed" && (it.exit_code ?? 0) === 0 ? "ok" : it.status === "declined" ? "denied" : "error", output: clip(String(it.aggregated_output ?? "")), exitCode: num(it.exit_code) })
      } else if (it.type === "McpToolCall") {
        push({ kind: "tool", id: idOf(it.id), ts: num(p.started_at_ms) ?? at, endedAt: at, tool: `${it.server}.${it.tool}`, toolKind: "mcp", title: `${it.server} › ${it.tool}`, input: it.arguments,
          status: it.status === "completed" && !it.result?.isError ? "ok" : "error", output: clip(textOf(it.result?.content)) })
      } else if (it.type === "Extension" && it.kind === "web.search") {
        push({ kind: "tool", id: idOf(it.id), ts: at, endedAt: at, tool: "web_search", toolKind: "fetch", title: `Web search ${oneLine(String(it.query ?? ""), 70)}`, status: "ok",
          output: (Array.isArray(it.results) ? it.results : []).map((r: any) => `${r?.domain ?? ""}  ${r?.snippet ?? ""}`).join("\n").slice(0, 4000) })
      }
      return
    }
    if (j.type === "event_msg" && p.type === "turn_aborted") { push({ kind: "notice", id: `h${n++}`, ts, level: "info", text: "Turn interrupted" }); return }
    if (modern) {
      // apply_patch and other custom tools only appear as response items
      if (j.type === "response_item" && p.type === "custom_tool_call" && p.name === "apply_patch") {
        const tool: Extract<Item, { kind: "tool" }> = { kind: "tool", id: idOf(p.call_id), ts, tool: "apply_patch", toolKind: "edit", title: "Apply patch", status: "ok", diff: typeof p.input === "string" ? clip(p.input) : undefined }
        push(tool)
      }
      return
    }
    // older rollouts: plain response items and user/agent event messages
    if (j.type === "event_msg" && p.type === "user_message" && typeof p.message === "string") { if (p.message.trim()) push({ kind: "user", id: `h${n++}`, ts, text: p.message, source: "native-history" }); return }
    if (j.type !== "response_item") return
    if (p.type === "message" && p.role === "assistant") { const t = textOf(p.content); if (t.trim()) push({ kind: "assistant", id: idOf(p.id), ts, text: t }) }
    else if (p.type === "message" && p.role === "user" && !text.includes('"type":"user_message"')) { const t = textOf(p.content); if (t.trim() && !isInjected(t)) push({ kind: "user", id: idOf(p.id), ts, text: t, source: "native-history" }) }
    else if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
      let args: any = p.arguments ?? p.input
      try { if (typeof args === "string" && args.startsWith("{")) args = JSON.parse(args) } catch { /* keep the string */ }
      const cmd = Array.isArray(args?.command) ? script(args.command, args.command.length === 3) : typeof args?.command === "string" ? args.command : typeof args?.cmd === "string" ? args.cmd : undefined
      const patch = p.name === "apply_patch", name = str(p.name)
      const tool: Extract<Item, { kind: "tool" }> = { kind: "tool", id: idOf(p.call_id), ts, tool: name ?? "tool", toolKind: patch ? "edit" : cmd ? "exec" : "other",
        title: patch ? "Apply patch" : cmd ? oneLine(cmd) : name ?? "Tool call", status: "cancelled", input: args, diff: patch && typeof args === "string" ? clip(args) : undefined }
      if (p.call_id) calls.set(p.call_id, tool)
      push(tool)
    } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      const tool = calls.get(p.call_id)
      if (!tool) return
      let out = typeof p.output === "string" ? p.output : textOf(p.output)
      try { const parsed = JSON.parse(out); if (typeof parsed?.output === "string") { out = parsed.output; if (typeof parsed.metadata?.exit_code === "number") tool.exitCode = parsed.metadata.exit_code } } catch { /* plain text */ }
      tool.output = clip(out)
      tool.status = tool.exitCode ? "error" : "ok"
      tool.endedAt = ts
    }
  }
  for (const line of lines) {
    if (!line) continue
    // a record of a shape this reader does not know is left out, like a line that is not JSON: the rest is still read
    try { read(JSON.parse(line)) } catch { /* the next record */ }
  }
  return items
}

export function codexHistory(home = process.env.CODEX_HOME || join(homedir(), ".codex"), resumable = true, limits = CODEX_READ): HistorySource {
  return {
    provider: "codex",
    label: "Codex",
    location: home,
    // a folder that is there but cannot be listed counts as found, so that the scan says why nothing is listed
    exists: () => { try { return !!stateDb(home) } catch { return true } },
    async scan(known) {
      const changed: Array<NativeSessionRef & { fileMtime: number }> = []
      const path = stateDb(home)
      if (!path) return { changed, removed: [] }
      const seen = new Set<string>()
      // Codex may be running and writing: its index is only ever read, also when it cannot be opened the ordinary way
      readForeignDb(path, db => {
        const rows = db.query(`SELECT id, rollout_path, created_at, updated_at, cwd, title, first_user_message, model, source, archived FROM threads
          WHERE archived = 0 AND source NOT LIKE '{%'`).all() as any[]
        // a time that is not a number (another layout of the index) reads as 0, never as NaN
        const time = (value: unknown) => { const t = typeof value === "string" ? Number(value) : value; return typeof t === "number" && Number.isFinite(t) && t > 0 ? t : 0 }
        const col = (r: any, ms: string, s: string) => time(r[ms]) || time(r[s]) * 1000
        let msRows = new Map<string, any>()
        try { msRows = new Map((db.query("SELECT id, created_at_ms, updated_at_ms, name FROM threads").all() as any[]).map(r => [r.id, r])) } catch { /* older schema */ }
        for (const r of rows) {
          const id = str(r.id), file = str(r.rollout_path)
          if (!id || !file) continue // without an id or a session file there is nothing to open
          const extra = msRows.get(r.id) ?? {}
          const updatedAt = col({ ...r, ...extra }, "updated_at_ms", "updated_at")
          seen.add(file)
          if (known.get(file) === updatedAt) continue
          const title = str(extra.name) ?? str(r.title) ?? str(r.first_user_message), cwd = str(r.cwd)
          if (!title || !cwd) continue
          let size = 0
          try { size = statSync(existsSync(file) ? file : file + ".zst").size } catch { /* file gone; still listed, opening explains */ }
          changed.push({
            provider: "codex", nativeId: id, path: file, cwd, title: cleanTitle(title.split("\n").find(l => l.trim()) ?? title), model: str(r.model),
            updatedAt, createdAt: col({ ...r, ...extra }, "created_at_ms", "created_at"), sizeBytes: size, resumable,
            readOnlyReason: resumable ? undefined : "Imported history is read-only", fileMtime: updatedAt,
          })
        }
      })
      return { changed, removed: [...known.keys()].filter(p => !seen.has(p)) }
    },
    async load(ref, opts) {
      if (opts?.tailOnly) {
        const tail = await readRollout(ref.path, limits.preview)
        const items = parseCodexRollout(tail.text)
        // a few enormous records can fill the whole preview window: look further back once before showing nothing
        if (items.length || !tail.cut) return items.slice(-40)
        return parseCodexRollout((await readRollout(ref.path, limits.full)).text).slice(-40)
      }
      const { text, size, cut } = await readRollout(ref.path, limits.full)
      const items = parseCodexRollout(text)
      return cut ? [{ kind: "notice", id: "history-truncated", ts: 0, level: "info", text: `This conversation is ${(size / 1048576).toFixed(0)} MB. Showing the most recent part.` }, ...items] : items
    },
  }
}
