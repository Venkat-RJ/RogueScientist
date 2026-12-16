/**
 * History from agents that are not driven natively. All read-only.
 * OpenCode keeps a SQLite database; Pi keeps JSONL trees; Antigravity keeps
 * protobuf blobs Rogue Scientist cannot read, so only its conversation list is shown.
 */
import type { Database } from "bun:sqlite"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Item, NativeSessionRef } from "../core/types"
import { cleanTitle, readBytes, readForeignDb, readHead, stampOf, str, type HistorySource } from "./types"

type Changed = Array<NativeSessionRef & { fileMtime: number }>
const clip = (text: string, n = 20_000) => (text.length > n ? text.slice(0, n) + "\n… truncated …" : text)
const json = (text: unknown): any => { try { return typeof text === "string" ? JSON.parse(text) : undefined } catch { return undefined } }
const hasTable = (db: Database, name: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)

/** One OpenCode part (text, reasoning or tool call) as a transcript item. Both storage layouts share these shapes closely. */
function opencodePart(part: any, id: string, ts: number, role: string): Item | undefined {
  if (!part) return undefined
  const text = str(part.text)
  if (part.type === "text" && text) return role === "user" ? { kind: "user", id, ts, text, source: "native-history" } : { kind: "assistant", id, ts, text }
  if (part.type === "reasoning" && text) return { kind: "reasoning", id, ts, text }
  if (part.type === "tool") {
    const name = str(part.tool) ?? str(part.name) ?? "tool", state = part.state ?? {}
    const output = typeof state.output === "string" ? state.output : Array.isArray(state.content) ? state.content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).filter(Boolean).join("\n") : undefined
    return { kind: "tool", id, ts, tool: name, toolKind: "other", title: str(state.title) ?? name, status: state.status === "completed" ? "ok" : state.status === "error" ? "error" : "cancelled", input: state.input, output: output === undefined ? undefined : clip(output) }
  }
  return undefined
}
const opencodeError = (data: any): string | undefined => data?.error ? str(data.error.message) ?? str(data.error.data?.message) ?? str(data.error.name) ?? str(data.error.type) ?? "The turn failed" : undefined

export function opencodeHistory(dbFile = join(homedir(), ".local/share/opencode/opencode.db"), resumable = false): HistorySource {
  return {
    provider: "acp:opencode", label: "OpenCode", location: dbFile,
    exists: () => existsSync(dbFile),
    async scan(known) {
      const changed: Changed = [], seen = new Set<string>()
      if (!existsSync(dbFile)) return { changed, removed: [] }
      readForeignDb(dbFile, db => {
        // newer OpenCode keeps conversations in session_v2 (older ones are carried over into it); older versions only have session
        const tables = ["session_v2", "session"].filter(t => hasTable(db, t))
        if (!tables.length) throw new Error("OpenCode's database has a layout Rogue Scientist does not know")
        for (const table of tables) {
          for (const r of db.query(`SELECT id, directory, title, model, time_created, time_updated FROM ${table} WHERE parent_id IS NULL AND time_archived IS NULL`).all() as any[]) {
            const key = `${dbFile}#${r.id}`
            if (seen.has(key)) continue
            seen.add(key)
            if (known.get(key) === r.time_updated) continue
            const m = json(r.model)
            const model = m?.modelID ?? m?.id ?? (typeof r.model === "string" && !r.model.startsWith("{") ? r.model : undefined)
            changed.push({ provider: "acp:opencode", nativeId: r.id, path: key, cwd: r.directory ?? "", title: cleanTitle(r.title || "OpenCode session"), model, updatedAt: r.time_updated, createdAt: r.time_created,
              sizeBytes: 0, resumable, readOnlyReason: resumable ? undefined : "OpenCode is not installed", fileMtime: r.time_updated })
          }
        }
      })
      return { changed, removed: [...known.keys()].filter(k => !seen.has(k)) }
    },
    async load(ref) {
      return readForeignDb(dbFile, db => {
        const items: Item[] = []
        if (hasTable(db, "session_message") && db.query("SELECT 1 FROM session_message WHERE session_id = ? LIMIT 1").get(ref.nativeId)) {
          const rows = db.query(`SELECT m.id mid, m.type mtype, m.data mdata, m.time_created ts, p.ordinal ordinal, p.data pdata FROM session_message m
            LEFT JOIN session_part p ON p.message_id = m.id WHERE m.session_id = ? ORDER BY m.seq, p.ordinal`).all(ref.nativeId) as any[]
          const done = new Set<string>()
          for (const r of rows) {
            const data = json(r.mdata) ?? {}
            if (!done.has(r.mid)) {
              done.add(r.mid)
              if (r.mtype === "user" && typeof data.text === "string" && data.text.trim()) items.push({ kind: "user", id: r.mid, ts: r.ts, text: data.text, source: "native-history" })
              const error = r.mtype === "assistant" ? opencodeError(data) : undefined
              if (error) items.push({ kind: "notice", id: `${r.mid}:error`, ts: r.ts, level: "error", text: error })
            }
            if (r.mtype !== "assistant") continue
            const item = opencodePart(json(r.pdata), `${r.mid}:${r.ordinal}`, r.ts, "assistant")
            if (item) items.push(item)
          }
          return items
        }
        const rows = db.query("SELECT m.id mid, m.data mdata, p.id pid, p.data pdata, m.time_created ts FROM message m LEFT JOIN part p ON p.message_id = m.id WHERE m.session_id = ? ORDER BY m.time_created, p.id").all(ref.nativeId) as any[]
        const done = new Set<string>()
        for (const r of rows) {
          const data = json(r.mdata) ?? {}
          const error = done.has(r.mid) ? undefined : opencodeError(data)
          done.add(r.mid)
          if (error) items.push({ kind: "notice", id: `${r.mid}:error`, ts: r.ts, level: "error", text: error })
          const item = opencodePart(json(r.pdata), r.pid, r.ts, data.role)
          if (item) items.push(item)
        }
        return items
      })
    },
  }
}

export function piHistory(root = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), "sessions"), resumable = false): HistorySource {
  const textOf = (c: any): string => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n") : "")
  // files that held nothing to list, with their modification time: not read again until they change
  const blank = new Map<string, number>()
  return {
    provider: "acp:pi", label: "Pi", location: root,
    exists: () => existsSync(root),
    async scan(known) {
      const changed: Changed = [], seen = new Set<string>()
      if (!existsSync(root)) return { changed, removed: [] }
      for (const dir of readdirSync(root, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        // one folder or file that cannot be read costs only itself, not every other session
        let names: string[]
        try { names = readdirSync(join(root, dir.name)) } catch { continue }
        for (const name of names) {
          if (!name.endsWith(".jsonl")) continue
          const path = join(root, dir.name, name)
          let st
          try { st = statSync(path) } catch { continue }
          if (!st.isFile() || st.size === 0) continue
          seen.add(path)
          const mtime = Math.floor(st.mtimeMs)
          if (known.get(path) === mtime || blank.get(path) === mtime) continue
          try {
            const head = readHead(path, st.size, 256 * 1024) // the header and first prompt, not the whole session
            let id: string | undefined, cwd: string | undefined, first: string | undefined
            const take = (l: string) => { try { const j = JSON.parse(l); if (j.type === "session") { id = str(j.id); cwd = str(j.cwd) } else if (!first && j.type === "message" && j.message?.role === "user") first = str(textOf(j.message.content)) } catch { /* not a record */ } }
            head.lines.slice(0, 60).forEach(take)
            // a first prompt with a pasted image is longer than the window: that record is read to its end (up to 24 MB)
            if (!first && head.lines.length <= 60) { const cut = head.cut(24 * 1024 * 1024); if (cut) take(cut) }
            if (!id || !first) { blank.set(path, mtime); continue }
            changed.push({ provider: "acp:pi", nativeId: id, path, cwd: cwd ?? "", title: cleanTitle(first), updatedAt: mtime, sizeBytes: st.size, resumable,
              readOnlyReason: resumable ? undefined : "Pi is not installed", fileMtime: mtime })
          } catch { /* unreadable file: leave it out */ }
        }
      }
      return { changed, removed: [...known.keys()].filter(p => !seen.has(p)) }
    },
    async load(ref, opts) {
      const items: Item[] = []
      let n = 0
      const capBytes = opts?.tailOnly ? 1024 * 1024 : 8 * 1024 * 1024
      const size = statSync(ref.path).size
      const raw = size > capBytes
        ? (() => { const s = readBytes(ref.path, size - capBytes, capBytes).toString("utf8"); const nl = s.indexOf("\n"); return nl >= 0 ? s.slice(nl + 1) : s })()
        : readFileSync(ref.path, "utf8")
      for (const l of raw.split("\n")) {
        let j: any
        try { j = JSON.parse(l) } catch { continue }
        if (j?.type !== "message" || !j.message) continue
        const t = textOf(j.message.content), ts = stampOf(j.timestamp) ?? 0
        if (!t.trim()) continue
        if (j.message.role === "user") items.push({ kind: "user", id: str(j.id) ?? `p${n++}`, ts, text: t, source: "native-history" })
        else if (j.message.role === "assistant") items.push({ kind: "assistant", id: str(j.id) ?? `p${n++}`, ts, text: t })
      }
      return items
    },
  }
}

/** Antigravity has written this as a number (seconds, milliseconds or microseconds) and as text like "2026-11-18 17:34:01.347824+00:00". */
export function antigravityTime(value: unknown): number {
  const n = Number(value)
  if (Number.isFinite(n) && n > 0) return n > 1e14 ? Math.floor(n / 1000) : n > 1e11 ? n : n * 1000
  const t = Date.parse(String(value ?? "").trim().replace(" ", "T").replace(/(\.\d{3})\d+/, "$1"))
  return Number.isFinite(t) ? t : 0
}

export function antigravityHistory(dbFile = join(homedir(), ".gemini/antigravity/conversation_summaries.db")): HistorySource {
  return {
    provider: "antigravity", label: "Antigravity", location: dbFile,
    exists: () => existsSync(dbFile),
    async scan(known) {
      const changed: Changed = [], seen = new Set<string>()
      if (!existsSync(dbFile)) return { changed, removed: [] }
      readForeignDb(dbFile, db => {
        for (const r of db.query("SELECT * FROM conversation_summaries").all() as any[]) {
          if (!r.conversation_id || Number(r.nesting_depth) > 0 || r.parent_conversation_id) continue // helpers started by a conversation are not conversations of their own
          const key = `${dbFile}#${r.conversation_id}`
          seen.add(key)
          const updated = antigravityTime(r.last_modified_time)
          if (known.get(key) === updated) continue
          const uri = String(r.workspace_uris ?? "").match(/file:\/\/([^"\],\s]+)/)?.[1]
          let cwd = ""
          try { cwd = uri ? decodeURIComponent(uri) : "" } catch { cwd = uri ?? "" }
          changed.push({ provider: "antigravity", nativeId: r.conversation_id, path: key, cwd, title: cleanTitle(r.title || r.preview || "Antigravity conversation"),
            updatedAt: updated, sizeBytes: 0, resumable: false, readOnlyReason: "Antigravity conversations can only be listed; their contents are stored in a format Rogue Scientist does not read", fileMtime: updated })
        }
      })
      return { changed, removed: [...known.keys()].filter(k => !seen.has(k)) }
    },
    async load() {
      return [{ kind: "notice", id: "antigravity", ts: 0, level: "info", text: "Antigravity stores conversation contents in a binary format. Rogue Scientist lists the conversation but cannot show or continue it. Open it in Antigravity." }]
    },
  }
}
