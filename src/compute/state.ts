import { Database } from "bun:sqlite"
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { randomUUID } from "node:crypto"
import { OWN_BIN } from "../core/process"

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
  // what this process holds of a record it has just written is looked at again at the next list (records)
  if (file.endsWith("/record.json")) written.add(file)
}
/**
 * Says that something was written under a folder of records that is no record itself: the check of a job, what its
 * checker found. The folder's own time is set to now, and `folderMark` is another one from then on. A record that
 * comes or goes changes that time by itself. So one look at the folder says whether anything in it that the charts
 * are drawn from was written, by this program or by a command an agent ran, with no look at each job.
 */
export function touchFolder(folder: string): void {
  try { const now = new Date(); utimesSync(folder, now, now) } catch { /* a folder that is not there holds nothing to draw */ }
}
/** The mark of a folder of records (touchFolder). Undefined where it cannot be trusted yet: a folder that is not there, or one changed in the last two seconds, within which a second change may leave its time as it is. */
export function folderMark(folder: string): string | undefined {
  try { const st = statSync(folder); return Date.now() - st.mtimeMs < 2000 ? undefined : `${st.ino}:${st.mtimeMs}` } catch { return undefined }
}
/** The records this process wrote since a list last looked at them. */
const written = new Set<string>()

/**
 * A record as it stands on disk, for the lists that are looked at again and again while Rogue Scientist is open. Every write
 * of a record puts a new file in its place (writeState), so the file's number, time and size say whether it is
 * still the one read last: only then is it read and parsed again. A run of some hours holds hundreds of jobs, and a
 * pane that lists them every second would otherwise read every record every time.
 *
 * The value is shared between looks and is for reading only. What changes a record reads it with readState.
 */
const MAX_SEEN = 4096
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
  else {
    seen.delete(file)
    seen.set(file, { ino: at.ino, mtimeMs: at.mtimeMs, size: at.size, value })
    while (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value!)
  }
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
/** The list as it is kept: the same one, by identity, for as long as the folder stands unchanged. Nothing where there is no folder. */
function namesIn(directory: string): { ino: number; names: string[] } | undefined {
  const at = statSync(directory, { throwIfNoEntry: false })
  if (!at) { listed.delete(directory); return undefined }
  const held = listed.get(directory)
  if (held && held.ino === at.ino && held.mtimeMs === at.mtimeMs) return held
  const asked = Date.now()
  const now = { ino: at.ino, mtimeMs: at.mtimeMs, names: readdirSync(directory, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) }
  if (asked - at.mtimeMs > 2000) listed.set(directory, now)
  else listed.delete(directory)
  return now
}
export function entries(directory: string): string[] {
  try { return [...(namesIn(directory)?.names ?? [])] }
  catch (error) { if (missing(error)) return []; throw error }
}

/**
 * Every record of a folder of records (the jobs, the leases), by the name of its folder, for the lists that are
 * looked at again and again while Rogue Scientist is open.
 *
 * Asking the disk about every record at every look was most of what Rogue Scientist did while nothing ran: in a run
 * of 4,368 jobs each list asked 4,368 times whether a file had changed, and the panes and timers list the jobs
 * several times a second (measured on a copy of the Santa 2026 run, 2026-12-14). So a look asks only about what can
 * still be written:
 *
 * - the folders that came or went, which the time of the folder says (namesIn);
 * - the records that are not `settled`: the caller says which records nothing writes any more (a job that has
 *   ended and cannot be recovered), and every other one is asked about at every look, as before;
 * - the records this process wrote itself (writeState);
 * - and `SOME` of the settled ones in turn, so that a record changed by something this did not foresee (a hand, a
 *   program of another version) is still found, after as many looks as it takes to go round.
 *
 * The map is shared between looks and is for reading only, like the values in it. `open` names the records that are
 * not settled: the ones a look still asks about.
 */
const SOME = 64
interface Held { ino: number; names: string[]; rows: Map<string, unknown>; open: Set<string>; next: number; version: number }
const held = new Map<string, Held>()
export function records<T>(folder: string, settled: (stored: T) => boolean): { rows: Map<string, T>; version: number; open: ReadonlySet<string> } {
  let found: { ino: number; names: string[] } | undefined
  try { found = namesIn(folder) } catch (error) { if (!missing(error)) throw error }
  const prefix = folder.endsWith("/") ? folder : folder + "/"
  if (!found) {
    if (held.delete(folder)) for (const file of seen.keys()) if (file.startsWith(prefix)) seen.delete(file)
    return { rows: new Map(), version: 0, open: new Set() }
  }
  let h = held.get(folder)
  // another folder under the same name (a home put back from a copy) is read from its start
  if (!h || h.ino !== found.ino) { h = { ino: found.ino, names: [], rows: new Map(), open: new Set(), next: 0, version: (h?.version ?? 0) + 1 }; held.set(folder, h) }
  const here = h
  const file = (id: string) => prefix + id + "/record.json"
  const look = (id: string) => {
    const stored = seenState<T>(file(id))
    if (here.rows.get(id) !== stored) { here.version++; if (stored === undefined) here.rows.delete(id); else here.rows.set(id, stored) }
    // a folder whose record is not written yet is looked at until it is
    if (stored !== undefined && settled(stored)) here.open.delete(id); else here.open.add(id)
  }
  const looked = new Set<string>()
  if (here.names !== found.names) {
    const now = new Set(found.names), before = new Set(here.names)
    for (const id of here.names) if (!now.has(id)) { if (here.rows.delete(id)) here.version++; here.open.delete(id); seen.delete(file(id)) }
    forgetSeen(folder, new Set(found.names.map(file)))
    for (const id of found.names) if (!before.has(id)) { look(id); looked.add(id) }
    here.names = found.names
    here.next = 0
  }
  for (const id of [...here.open]) if (!looked.has(id)) { look(id); looked.add(id) }
  if (written.size) {
    for (const path of written) {
      if (!path.startsWith(prefix)) continue
      written.delete(path)
      const id = path.slice(prefix.length, -"/record.json".length)
      if (path === file(id) && !looked.has(id) && here.names.includes(id)) { look(id); looked.add(id) }
    }
  }
  for (let n = Math.min(SOME, here.names.length); n > 0; n--) {
    const id = here.names[here.next++ % here.names.length]!
    if (!looked.has(id)) look(id)
  }
  if (here.next >= here.names.length) here.next = 0
  return { rows: here.rows as Map<string, T>, version: here.version, open: here.open }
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

/** Asks a worker to stop, with who asks where that is known: the first to ask is the one kept (the worker reads it, worker.ts). */
export function requestStop(directory: string, by?: string) {
  const file = join(directory, "stop")
  if (by) { try { writeFileSync(file, by, { mode: 0o600, flag: "wx" }); return } catch { /* asked before: that ask stands */ } }
  closeSync(openSync(file, "a", 0o600))
}

const pidStarts = new Map<number, { value: string | undefined; at: number }>()
function processStart(pid: number): string | undefined {
  const now = Date.now(), cached = pidStarts.get(pid)
  if (cached && now - cached.at < 1000) return cached.value
  let value: string | undefined
  try {
    const res = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { stdin: "ignore", stdout: "pipe", stderr: "ignore" })
    const text = res.success ? res.stdout.toString().trim() : ""
    if (text) value = text
  } catch { /* ps unavailable */ }
  pidStarts.delete(pid)
  pidStarts.set(pid, { value, at: now })
  while (pidStarts.size > 256) pidStarts.delete(pidStarts.keys().next().value!)
  return value
}

export function spawnWorker(root: string, kind: "job" | "lease", id: string, stateFile: string, recovering = false) {
  const log = openSync(join(dirname(stateFile), "worker.log"), "a", 0o600)
  try {
    // the worker of the code agents' commands run: the copy the interface made at its start, where it made one (core/pin.ts)
    const proc = Bun.spawn([
      process.execPath, "--no-env-file", "--config=/dev/null", join(OWN_BIN, "..", "src", "compute", "worker.ts"),
      root, kind, id, ...(recovering ? ["recover"] : []),
    ], { stdin: "ignore", stdout: log, stderr: log, detached: true })
    pidStarts.delete(proc.pid)
    const started = processStart(proc.pid)
    writeState(stateFile, { pid: proc.pid, at: Date.now(), ...(started ? { started } : {}) })
    proc.unref()
  } finally { closeSync(log) }
}

export function workerAlive(pidFile: string): boolean {
  const worker = readState<{ pid: number; at: number; started?: string }>(pidFile)
  if (!worker || !Number.isSafeInteger(worker.pid) || worker.pid < 2) return false
  try { process.kill(worker.pid, 0) }
  catch (error) {
    // ESRCH means gone; EPERM means the PID belongs to another user (PID reuse after crash/reboot).
    if ((error as NodeJS.ErrnoException).code === "ESRCH" || (error as NodeJS.ErrnoException).code === "EPERM") return false
    return false
  }
  if (worker.started) {
    const current = processStart(worker.pid)
    if (current && current !== worker.started) return false
  }
  return true
}
