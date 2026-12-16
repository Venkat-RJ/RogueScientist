import { Database } from "bun:sqlite"
import { closeSync, openSync, readSync } from "node:fs"
import type { Item, NativeSessionRef } from "../core/types"

/**
 * Reads another application's session history. Strictly read-only: a source
 * never writes, moves or deletes anything in the directories it scans.
 */
export interface HistorySource {
  /** Provider id sessions are attributed to. */
  provider: string
  label: string
  /** Where it looks, for display. */
  location: string
  exists(): boolean
  /**
   * Return sessions that are new or changed since the index was built.
   * `known` maps a session's path/key to the mtime recorded last time.
   */
  scan(known: Map<string, number>): Promise<{ changed: Array<NativeSessionRef & { fileMtime: number }>; removed: string[] }>
  /** Full transcript for display. `tailOnly` reads just the end for previews. */
  load(ref: NativeSessionRef, opts?: { tailOnly?: boolean }): Promise<Item[]>
}

export const cleanTitle = (text: string, max = 100) => {
  const t = text.replace(/\s+/g, " ").trim()
  if (t.length <= max) return t
  // an emoji takes two places in a string: cut before it, not through it, or its first half is stored as another character
  const kept = t.slice(0, max - 1)
  return (/[\uD800-\uDBFF]$/.test(kept) ? kept.slice(0, -1) : kept).trimEnd() + "…"
}

/** Text the harness injected around a prompt, not something the person typed. */
export const isInjected = (text: string) =>
  /^\s*(<(system-reminder|environment_context|ide_opened_file|ide_selection|local-command-[a-z]+|command-name|command-message|command-args|user_instructions|task-notification|turn_aborted|bash-input|bash-stdout|user-prompt-submit-hook)[\s>]|# AGENTS\.md|Caveat: The messages below)/.test(text)

// These files are written by other programs, in formats that change: a field is used only when it holds what the reader expects.
/** A field that should be text: undefined when it is missing, blank or anything else. */
export const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined)
/** A field that should be a number: undefined when it is missing or anything else. */
export const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
/** A record's time in milliseconds: undefined, never NaN, when it is missing or not a date that can be read. */
export const stampOf = (value: unknown): number | undefined => num(typeof value === "string" ? Date.parse(value) : undefined)

/** Read part of a file without loading the rest: session files run to hundreds of megabytes. */
export function readBytes(path: string, start: number, length: number): Buffer {
  const fd = openSync(path, "r")
  try {
    const buf = Buffer.alloc(length)
    return buf.subarray(0, readSync(fd, buf, 0, length, start))
  } finally { closeSync(fd) }
}
export const readRange = (path: string, start: number, length: number): string => readBytes(path, start, length).toString("utf8")

/** The whole line that starts at byte `from`, however far it runs; undefined when its end is not within the next `max` bytes. */
export function readLine(path: string, from: number, max: number): string | undefined {
  const fd = openSync(path, "r")
  try {
    const parts: Buffer[] = []
    let done = 0
    while (done < max) {
      const buf = Buffer.alloc(Math.min(max - done, 256 * 1024)), n = readSync(fd, buf, 0, buf.length, from + done), end = buf.subarray(0, n).indexOf(10)
      parts.push(buf.subarray(0, end < 0 ? n : end))
      if (end >= 0 || n < buf.length) return Buffer.concat(parts).toString("utf8")
      done += n
    }
    return undefined
  } finally { closeSync(fd) }
}

/**
 * The start of a session file as whole lines. Unless the window holds the whole file it ends inside a record:
 * `cut(max)` reads that record to its end, because a first message with a pasted image or log runs to megabytes.
 * It gives undefined when no record was cut or the record does not end within `max` bytes.
 */
export function readHead(path: string, size: number, window: number): { lines: string[]; cut(max: number): string | undefined } {
  const bytes = readBytes(path, 0, Math.min(size, window))
  const edge = size > bytes.length ? bytes.lastIndexOf(10) + 1 : bytes.length
  return { lines: bytes.toString("utf8", 0, edge).split("\n"), cut: max => (edge < size ? readLine(path, edge, max) : undefined) }
}

/**
 * Open another application's database without ever writing to it. A few cannot be opened in plain
 * read-only mode (SQLite's journal check fails there); the immutable form reads the file as it stands.
 */
export function readForeignDb<T>(file: string, read: (db: Database) => T): T {
  // Try immutable=1 first so SQLite never creates or touches -shm/-wal files inside another application's directory.
  const uri = `file:${encodeURI(file).replace(/\?/g, "%3f").replace(/#/g, "%23")}?mode=ro&immutable=1`
  let db: Database
  try {
    db = new Database(uri, { readonly: true })
    db.query("SELECT 1 FROM sqlite_master LIMIT 1").get()
  } catch {
    db = new Database(file, { readonly: true })
    db.query("SELECT 1 FROM sqlite_master LIMIT 1").get()
  }
  try { return read(db) } finally { db.close() }
}
