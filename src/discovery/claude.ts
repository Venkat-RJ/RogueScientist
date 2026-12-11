/**
 * Claude Code history: ~/.claude/projects/<encoded-cwd>/<session-uuid>.jsonl
 * Only top-level files are sessions; subagent transcripts live in subdirectories.
 */
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Item, NativeSessionRef } from "../core/types"
import { claudeEditDiff, claudeToolKind, claudeToolTitle } from "./transcript-format"
import { cleanTitle, isInjected, readHead, readRange, stampOf, str, type HistorySource } from "./types"

/** How much of a session file is read: its start and its end for the list, and at most `full` of it at once. */
export const CLAUDE_READ = { head: 256 * 1024, tail: 96 * 1024, full: 24 * 1024 * 1024 }

const parse = (line: string): any => { try { return JSON.parse(line) } catch { return undefined } }
// request/snapshot records are huge and never shown; skip them before paying for JSON.parse
const skippable = (line: string) => line.startsWith('{"type":"api-request') || line.startsWith('{"type":"file-history')
/** The title and diff helpers are written for what Claude Code sends while it runs; a file can hold anything. */
const quiet = <T>(make: () => T): T | undefined => { try { return make() } catch { return undefined } }

function userText(message: any): string {
  const c = message?.content
  if (typeof c === "string") return c
  if (Array.isArray(c)) return c.filter((p: any) => p?.type === "text" && typeof p.text === "string" && !isInjected(p.text)).map((p: any) => p.text).join("\n")
  return ""
}

function summarize(path: string, size: number, limits = CLAUDE_READ) {
  const head = readHead(path, size, limits.head)
  let cwd: string | undefined, firstPrompt: string | undefined, created: number | undefined, sessionId: string | undefined
  /** Takes what one record at the start of the file says; true once nothing more is needed from there. */
  const start = (line: string) => {
    if (!line || skippable(line)) return false
    const j = parse(line)
    if (!j) return false
    sessionId ??= str(j.sessionId)
    if (j.isSidechain) return false
    cwd ??= str(j.cwd)
    created ??= stampOf(j.timestamp)
    if (!firstPrompt && j.type === "user" && !j.isMeta) { const t = userText(j.message); if (t.trim() && !isInjected(t)) firstPrompt = t }
    return !!(cwd && firstPrompt && created)
  }
  // the record the window cuts is often the first prompt itself, megabytes long with a pasted image: read it to its end
  if (!head.lines.some(start)) { const cut = head.cut(limits.full); if (cut) start(cut) }
  let custom: string | undefined, ai: string | undefined, lastPrompt: string | undefined, model: string | undefined, updated: number | undefined
  const lines = size > limits.head ? readRange(path, Math.max(0, size - limits.tail), limits.tail).split("\n") : head.lines
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line || skippable(line)) continue
    const j = parse(line)
    if (!j) continue
    updated ??= stampOf(j.timestamp)
    if (j.type === "custom-title") custom ??= str(j.customTitle)
    if (j.type === "ai-title") ai ??= str(j.aiTitle)
    if (j.type === "last-prompt") lastPrompt ??= str(j.lastPrompt)
    if (j.type === "assistant" && j.message?.model !== "<synthetic>") model ??= str(j.message?.model)
    // when even the whole first record was out of reach, the records at the end still say where and which session this is
    if (!j.isSidechain) cwd ??= str(j.cwd)
    sessionId ??= str(j.sessionId)
    if (custom && model && updated && cwd) break
  }
  return { cwd, created, updated, model, sessionId, title: custom ?? ai ?? firstPrompt ?? lastPrompt }
}

export function parseClaudeTranscript(text: string, cwd: string): Item[] {
  const items: Item[] = []
  const tools = new Map<string, Extract<Item, { kind: "tool" }>>()
  const seen = new Set<string>()
  let n = 0
  const read = (j: any) => {
    if (!j || j.isSidechain || !j.message) return
    const ts = stampOf(j.timestamp) ?? 0, uuid = str(j.uuid)
    // Claude Code sometimes writes a record again (same uuid) when a session is continued: show it once
    if (uuid) { if (seen.has(uuid)) return; seen.add(uuid) }
    if (j.type === "user") {
      const content = j.message.content
      if (Array.isArray(content)) for (const block of content) if (block?.type === "tool_result") {
        const tool = tools.get(block.tool_use_id)
        if (!tool) continue
        const out = typeof block.content === "string" ? block.content : Array.isArray(block.content) ? block.content.map((c: any) => (c?.type === "text" ? (typeof c.text === "string" ? c.text : "") : `[${str(c?.type) ?? "unknown"}]`)).join("\n") : ""
        tool.status = block.is_error ? "error" : "ok"
        tool.output = out.length > 20_000 ? out.slice(0, 20_000) + "\n… truncated …" : out
        tool.endedAt = ts
      }
      if (j.isMeta || j.isCompactSummary) return
      const t = userText(j.message)
      if (t.trim() && !isInjected(t)) items.push({ kind: "user", id: uuid ?? `h${n++}`, ts, text: t, source: "native-history" })
    } else if (j.type === "assistant" && Array.isArray(j.message.content)) {
      for (const block of j.message.content) {
        if (block?.type === "text" && str(block.text)) items.push({ kind: "assistant", id: `${uuid ?? "h"}-${n++}`, ts, text: block.text, model: str(j.message.model) })
        else if (block?.type === "thinking" && str(block.thinking)) items.push({ kind: "reasoning", id: `${uuid ?? "h"}-${n++}`, ts, text: block.thinking })
        else if (block?.type === "tool_use") {
          // a call without an id or a name is still shown; only a call with an id can be told from its repeats and given its result
          const id = str(block.id), name = str(block.name) ?? "tool"
          if (id && tools.has(id)) continue
          const kind = claudeToolKind(name)
          const tool: Extract<Item, { kind: "tool" }> = { kind: "tool", id: id ?? `h${n++}`, ts, tool: name, toolKind: kind, title: quiet(() => claudeToolTitle(name, block.input, cwd)) ?? name, status: "cancelled", input: block.input,
            diff: kind === "edit" ? quiet(() => claudeEditDiff(name, block.input, cwd)) : undefined }
          if (id) tools.set(id, tool)
          items.push(tool)
        }
      }
    }
  }
  for (const line of text.split("\n")) {
    if (!line || skippable(line)) continue
    // a record of a shape this reader does not know is left out, like a line that is not JSON: the rest is still read
    try { read(parse(line)) } catch { /* the next record */ }
  }
  return items
}

export function claudeHistory(root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"), resumable = true, limits = CLAUDE_READ): HistorySource {
  // files that held nothing to list, with their modification time: not read again until they change
  const blank = new Map<string, number>()
  return {
    provider: "claude",
    label: "Claude Code",
    location: root,
    exists: () => existsSync(root),
    async scan(known) {
      const changed: Array<NativeSessionRef & { fileMtime: number }> = [], seen = new Set<string>()
      if (!existsSync(root)) return { changed, removed: [] }
      for (const dir of readdirSync(root, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const base = join(root, dir.name)
        let names: string[]
        try { names = readdirSync(base) } catch { continue }
        for (const name of names) {
          if (!name.endsWith(".jsonl")) continue
          const path = join(base, name)
          let st
          try { st = statSync(path) } catch { continue }
          if (!st.isFile() || st.size === 0) continue
          seen.add(path)
          const mtime = Math.floor(st.mtimeMs)
          if (known.get(path) === mtime || blank.get(path) === mtime) continue
          try {
            const s = summarize(path, st.size, limits)
            if (!s.cwd || !s.title) { blank.set(path, mtime); continue } // nothing a person would recognise as a conversation
            changed.push({
              provider: "claude", nativeId: s.sessionId ?? name.slice(0, -6), path, cwd: s.cwd, title: cleanTitle(s.title), model: s.model,
              updatedAt: s.updated ?? mtime, createdAt: s.created, sizeBytes: st.size, resumable,
              readOnlyReason: resumable ? undefined : "Imported history is read-only", fileMtime: mtime,
            })
          } catch { /* unreadable file: leave it out */ }
        }
      }
      return { changed, removed: [...known.keys()].filter(p => !seen.has(p)) }
    },
    async load(ref, opts) {
      const size = statSync(ref.path).size
      if (opts?.tailOnly && size > 400 * 1024) return parseClaudeTranscript(readRange(ref.path, size - 400 * 1024, 400 * 1024), ref.cwd).slice(-40)
      if (size > limits.full) {
        const items = parseClaudeTranscript(readRange(ref.path, size - limits.full, limits.full), ref.cwd)
        return [{ kind: "notice", id: "history-truncated", ts: 0, level: "info", text: `This conversation is ${(size / 1048576).toFixed(0)} MB. Showing the most recent part.` }, ...items]
      }
      return parseClaudeTranscript(readFileSync(ref.path, "utf8"), ref.cwd)
    },
  }
}
