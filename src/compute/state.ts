import { Database } from "bun:sqlite"
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { randomUUID } from "node:crypto"

export const failure = (error: unknown) => error instanceof Error ? error.message : String(error)
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT"

export function stateId(id: string): string {
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw new Error("Invalid compute ID.")
  return id
}

export function childPath(path: string): string {
  if (typeof path !== "string" || !path || path.includes("\0") || path.includes("\\") ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Inputs and outputs must be paths relative to the project or job.")
  }
  return path
}

export function readState<T>(file: string): T | undefined {
  try { return JSON.parse(readFileSync(file, "utf8")) as T }
  catch (error) { if (!missing(error)) throw error }
}

export function writeState(file: string, value: unknown) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" })
    renameSync(temporary, file)
  } finally { rmSync(temporary, { force: true }) }
}

/**
 * A record as it stands on disk, for the lists that are looked at again and again while Rogue Scientist is open. Every write
 * of a record puts a new file in its place (writeState), so the file's number, time and size say whether it is
 * still the one read last: only then is it read and parsed again. A run of some hours holds hundreds of jobs, and a
 * pane that lists them every second would otherwise read every record every time.
 *
 * The value is shared between looks and is for reading only. What changes a record reads it with readState.
 */
const seen = new Map<string, { ino: number; mtimeMs: number; size: number; value: unknown }>()
export function seenState<T>(file: string): T | undefined {
  let at: { ino: number; mtimeMs: number; size: number } | undefined
  try { at = statSync(file, { throwIfNoEntry: false }) }
  catch (error) { if (!missing(error)) throw error }
  if (!at) { seen.delete(file); return undefined }
  const held = seen.get(file)
  if (held && held.ino === at.ino && held.mtimeMs === at.mtimeMs && held.size === at.size) return held.value as T
  const value = readState<T>(file)
  if (value === undefined) seen.delete(file)
  else seen.set(file, { ino: at.ino, mtimeMs: at.mtimeMs, size: at.size, value })
  return value
}
/** Let go of the records under a folder that the last list of it no longer held. */
export function forgetSeen(under: string, still: Set<string>) {
  if (seen.size <= still.size) return
  const prefix = under.endsWith("/") ? under : under + "/"
  for (const file of seen.keys()) if (file.startsWith(prefix) && !still.has(file)) seen.delete(file)
}

/**
 * The folders in a folder. Adding or removing one changes the time of the folder that holds them, so the list is
 * kept while that time stands. A folder changed within the last two seconds is listed anew at every look: on a disk
 * that counts time in whole seconds a second change could carry the same time as the first.
 */
const listed = new Map<string, { ino: number; mtimeMs: number; names: string[] }>()
export function entries(directory: string): string[] {
  try {
    const at = statSync(directory, { throwIfNoEntry: false })
    if (!at) { listed.delete(directory); return [] }
    const held = listed.get(directory)
    if (held && held.ino === at.ino && held.mtimeMs === at.mtimeMs) return [...held.names]
    const asked = Date.now()
    const names = readdirSync(directory, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
    if (asked - at.mtimeMs > 2000) listed.set(directory, { ino: at.ino, mtimeMs: at.mtimeMs, names })
    else listed.delete(directory)
    return [...names]
  }
  catch (error) { if (missing(error)) return []; throw error }
}

/** Serialize short run and lease transitions without holding a lock across a provider request. */
export function atomically<T>(root: string, operation: () => T): T {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new Database(join(root, "coordination.db"))
  try {
    db.exec("PRAGMA busy_timeout = 5000")
    return db.transaction(operation).immediate()
  } finally { db.close() }
}

export function appendLog(path: string, text: string) {
  appendFileSync(path, text, { mode: 0o600 })
}

export function requestStop(directory: string) {
  closeSync(openSync(join(directory, "stop"), "a", 0o600))
}

export function spawnWorker(root: string, kind: "job" | "lease", id: string, stateFile: string, recovering = false) {
  const log = openSync(join(dirname(stateFile), "worker.log"), "a", 0o600)
  try {
    const proc = Bun.spawn([
      process.execPath, "--no-env-file", "--config=/dev/null", join(import.meta.dir, "worker.ts"),
      root, kind, id, ...(recovering ? ["recover"] : []),
    ], { stdin: "ignore", stdout: log, stderr: log, detached: true })
    writeState(stateFile, { pid: proc.pid, at: Date.now() })
    proc.unref()
  } finally { closeSync(log) }
}

export function workerAlive(pidFile: string): boolean {
  const worker = readState<{ pid: number; at: number }>(pidFile)
  if (!worker || !Number.isSafeInteger(worker.pid) || worker.pid < 2) return false
  try { process.kill(worker.pid, 0); return true }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" }
}
