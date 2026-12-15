
/** A wrong command line, or a failure the person can repair: said in plain words, and the exit status to end with. */

import { appendFileSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { boot } from "../boot"
import { StoreError } from "../store/db"
import { dbIn, homeWhere, logDir } from "../store/paths"
import { err, plain } from "./output"

export class Stop extends Error {
  constructor(message: string, readonly status = 1) { super(message) }
}

/** Append to roguescientist.log. Returns the file, or undefined when there is nowhere to write. */
export function logError(label: string, e: unknown): string | undefined {
  try {
    const file = join(logDir(), "roguescientist.log")
    appendFileSync(file, `${new Date().toISOString()} ${label} ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`)
    return file
  } catch { return undefined }
}
/** Where Rogue Scientist keeps its files, for messages. Unlike rogueScientistHome() this never tries to create it, which is what may have failed. */
const homeDir = homeWhere
/**
 * A failure the person can cause and repair (a damaged, locked or read-only database, a home directory that
 * cannot be used) as a message that names the file and says what to do. Undefined for anything else: that is
 * a defect in Rogue Scientist and keeps its stack trace.
 */
export function explain(e: unknown): Stop | undefined {
  // the store says which file refused; what SQLite itself said about it is underneath
  const refused = e instanceof StoreError ? e : undefined
  const x = ((refused ? refused.cause : e) ?? {}) as { name?: string; code?: string; message?: string; syscall?: string; path?: string }
  // homeDir() and not dbPath(): that one creates the directory, which is what may just have failed
  const home = refused ? dirname(refused.path) : homeDir(), db = refused?.path ?? dbIn(home), file = basename(db), code = x.code ?? ""
  const is = (...codes: string[]) => x.name === "SQLiteError" && codes.some(c => code === c || code.startsWith(c + "_"))
  if (is("SQLITE_NOTADB", "SQLITE_CORRUPT"))
    return new Stop(`Rogue Scientist's database is damaged and cannot be read: ${db} (${x.message}).\nTo start with an empty database, move ${file} out of ${home}, together with ${file}-wal and ${file}-shm if they are there, and run roguescientist again.`)
  if (is("SQLITE_CANTOPEN")) {
    let isDirectory = false
    try { isDirectory = statSync(db).isDirectory() } catch { /* not there, or not readable */ }
    return new Stop(isDirectory
      ? `Rogue Scientist keeps its database in the file ${db}, and a directory of that name is in the way. Move the directory away and run roguescientist again.`
      : `Rogue Scientist cannot open or create its database ${db} (${x.message}).\nCheck that you may read and write ${home} and that file, or set ROGUESCIENTIST_HOME to another directory.`)
  }
  if (is("SQLITE_READONLY"))
    return new Stop(`Rogue Scientist cannot write to its database ${db}: it is read-only (${x.message}).\nMake ${home} and the ${file} files in it writable, then run the command again.`)
  if (is("SQLITE_BUSY", "SQLITE_LOCKED"))
    return new Stop(`Rogue Scientist's database ${db} is in use by another program right now (${x.message}). Try again in a moment.`)
  if (is("SQLITE_FULL", "SQLITE_IOERR", "SQLITE_PERM"))
    return new Stop(`Rogue Scientist could not read or write its database ${db} (${x.message}).\nCheck that the disk has room and that you may write to ${home}, then run the command again.`)
  // The home directory is created together with what leads to it and what goes into it. The path in the error is
  // the one that could not be made, which may be any of the three.
  const within = (a: string, b: string) => a === b || a.startsWith(b.endsWith("/") ? b : b + "/")
  if (x.syscall === "mkdir" && typeof x.path === "string" && (within(x.path, home) || within(home, x.path))) {
    const elsewhere = `set ROGUESCIENTIST_HOME to ${process.env.ROGUESCIENTIST_HOME ? "another" : "a"} directory`
    return new Stop(code === "EEXIST" || code === "ENOTDIR"
      ? `Rogue Scientist needs the directory ${x.path} for its files, and a file is in the way there. Move that file away, or ${elsewhere}.`
      : `Rogue Scientist needs the directory ${x.path} for its files and cannot create it (${(x.message ?? code).replace(/^\w+: /, "").replace(/, mkdir .*$/, "")}).\nMake ${dirname(x.path)} writable, or ${elsewhere} you can write to.`)
  }
  return undefined
}
/** Say a failure in plain words and return the exit status. What is not the person's to repair is thrown on. */
export function report(e: unknown): number {
  const stop = e instanceof Stop ? e : explain(e)
  if (!stop) throw e
  err(stop.message + "\n")
  return stop.status
}
/** boot(), with a start that fails said in plain words: the trace goes to the log, not onto the screen. */
export function start(opts: Parameters<typeof boot>[0]): ReturnType<typeof boot> {
  try { return boot(opts) }
  catch (e) {
    const known = explain(e)
    if (known) throw known
    // Nothing is running yet, so what failed is most likely reading what was saved: a layout or a row that
    // no longer has the shape Rogue Scientist expects.
    const home = homeDir(), log = logError("start", e), db = dbIn(home), file = basename(db)
    throw new Stop(`Rogue Scientist could not start: ${plain(e instanceof Error ? e.message : String(e))}\n${log ? `The full error is in ${log}. ` : ""}If something saved in ${db} can no longer be read, moving ${file} out of ${home} (together with ${file}-wal and ${file}-shm, if they are there) lets Rogue Scientist start again with an empty database.`)
  }
}
