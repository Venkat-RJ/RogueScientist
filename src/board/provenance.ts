/**
 * Where each row of the score file came from. An experiment that runs through the night is read in the morning, and
 * a best row is worth what can be said of it: which conversation was working when it was written, in which of its
 * turns, and what code ran. Helpers append to the same file as the conversation that asked for them, so without this
 * only the agent's own note would say who wrote a row, and only when it chose to.
 *
 * So Rogue Scientist keeps a ledger for every directory with a score file (src/ui/kit/board.ts), in its own home and not in
 * the directory the agent works in: for every row the first time it is seen, its number, a hash of what it says, its
 * score, when, and the conversations working in the directory then. Rows are looked for while a turn runs there (the
 * file's size and time are checked every two seconds, and it is read only when they changed) and when a turn ends.
 *
 * When a row becomes the best that never was, its code is saved at once, while it is still the code that wrote it:
 * in a git repository the commit, `git status` and `git diff HEAD` and copies of new code files; elsewhere copies of
 * the code files changed in the last hour. Nothing that changes the repository is run. What the attempt wrote that
 * is not code (its answer) is copied beside it, for the newest bests.
 *
 * A score file is appended to and never rewritten. When rows vanish or change, that is said, and what they held is
 * kept: in the ledger, and as the file was, in a file of its own beside it.
 */
import { appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs"
import { lstat, mkdir, open, readdir, realpath, rm, stat, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { basename, dirname, extname, isAbsolute, join, normalize, relative, sep } from "node:path"
import type { Lab, LiveSession } from "../core/lab"
import type { SessionRecord } from "../core/types"
import type { Store } from "../store/db"
import { rogueScientistHome, tildify } from "../store/paths"
import { SCORE_FILE, beats, bestSteps, noiseOf, precise, preciseAll } from "../ui/kit/board"
import { parseRow } from "./feed"
import { readScoreFile } from "./judge"
import { rowHash } from "./row-identity"

export { rowHash } from "./row-identity"

export const LEDGER_FILE = "ledger.jsonl"
const LOCK_FILE = "ledger.lock"
/** A score file larger than this is not read here, as readScoreFile reads none that is. */
const MOST_BYTES = 32 * 1024 * 1024
/** What of a row's text the ledger keeps. A row is a line of a few fields; one longer than this is kept cut. */
const TEXT = 16 * 1024
/** How soon after it was first seen a row that becomes the best has its code saved. Later, the code may have changed since. */
const FRESH = 30_000
/** What is copied of a directory's code when a row becomes the best: each file, all of them, how many, and how far a directory is searched. */
export const CODE_LIMITS = { file: 200 * 1024, total: 2 * 1024 * 1024, files: 400, entries: 20_000, depth: 8, recent: 3_600_000, diff: 2 * 1024 * 1024 }
/** How often the file's size and time are looked at while a turn runs in its directory. */
export const WATCH_EVERY = 2000

/** A conversation working in the directory when a row was first seen. */
export interface Writer {
  id: string; title: string
  /** The agent's name: Codex, Claude Code. */
  agent: string
  /** Its turn then: how many messages had started a turn in it. */
  turn?: number
  /** The conversation that asked for it, when it is a helper. */
  lead?: { id: string; title: string }
}
/** The code saved when a row became the best. */
export interface CodeSaved {
  /** The folder it is in. */
  dir: string
  at: number
  /** In a git repository: the commit, its branch, how many tracked files differ from it, how many new code files there are, and whether the diff was cut at its limit. */
  git?: { head?: string; branch?: string; changed: number; added: number; cut?: boolean }
  /** Code files copied, their size in all, and how many were left out by the limits. */
  files: number; bytes: number; left: number
  /** The folder of an earlier best that holds the same code, when it is the same. */
  same?: string
  /** A hash of everything that was saved, to know the same code again. */
  sum?: string
  /** Why nothing could be saved. */
  failed?: string
  /** What the attempt wrote that is not code (its answer), saved beside the code. */
  results?: ResultsSaved
}
/** The result files saved when a row became the best: how many, their size in all, and how many were left out by the limits. */
export interface ResultsSaved { files: number; bytes: number; left: number; failed?: string }
/** Where a row of the score file came from, as the ledger has it. */
export interface Provenance {
  /** The row of the file it is now, and the row it was when Rogue Scientist first saw it (they differ when a rewrite moved it). */
  n: number; first: number
  hash: string
  score?: number | string
  text: string
  /** When Rogue Scientist first saw it, and the conversations working in the directory then. None: it was there when Rogue Scientist looked. */
  seen: number; by: Writer[]
  /** When it became the best, if it ever did, and the code saved then. */
  best?: number
  code?: CodeSaved
  /** It became the best and its code is still being saved. */
  saving?: boolean
}

// ── the ledger ───────────────────────────────────────────────────────────

const digest = (text: string) => createHash("sha256").update(text).digest("hex")
const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
/** The hash of a line of the file: of what it says when it is a row, of its text when it is not. */
function lineHash(line: string): string {
  const o = parseRow(line)
  return isRow(o) ? rowHash(o) : digest(`\u0000${line}`).slice(0, 16)
}

/** The name of a directory's folder in the Rogue Scientist home: its own name to be read, and a hash of its path to be told apart. */
export function dirKey(cwd: string): string {
  const name = basename(cwd).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+/, "").slice(0, 40) || "dir"
  return `${name}-${digest(cwd).slice(0, 10)}`
}
/** Where a directory's ledger and saved code are kept. ROGUESCIENTIST_HOME moves it with the rest of the home. */
export const resultsDir = (cwd: string) => join(rogueScientistHome(), "results", dirKey(cwd))

const keyOf = (first: number, h: string) => `${first}:${h}`
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const list = m.get(k); if (list) list.push(v); else m.set(k, [v]) }

interface Entry { n: number; h: string; score?: number | string; at: number; by: Array<[string, number | null]>; text: string }
interface Conv { title: string; agent: string; lead?: string; leadTitle?: string }
/** The ledger as read: what each line said, applied in order. */
interface Ledger {
  offset: number; size: number; mtime: number
  /** Every text first seen as a row, by the row it was then and its hash. */
  entries: Map<string, Entry>; byHash: Map<string, string[]>
  /** The rows of the file as last recorded: each by its hash and the row it was first seen as. */
  view: Array<{ h: string; o: number }>
  convs: Map<string, Conv>
  /** The rows that became the best, with the folder their code went to or why none did. */
  bests: Map<string, { at: number; code?: string; why?: string }>
  code: Map<string, CodeSaved>
}
type LedgerLine =
  | { k: "dir"; cwd: string; at: number }
  | { k: "conv"; id: string; title: string; agent: string; lead?: string; leadTitle?: string }
  | { k: "row"; n: number; h: string; score?: number | string; at: number; by: Array<[string, number | null]>; text: string }
  | { k: "view"; at: number; from: number; rows: Array<string | [string, number]> }
  | { k: "cut"; at: number; was: number; now: number; gone: number[]; moved: Array<[number, number]>; by: string[]; file?: string; to?: string }
  | { k: "best"; o: number; h: string; n: number; at: number; score: number; code?: string; why?: string }
  | ({ k: "code"; o: number; h: string } & CodeSaved)

const empty = (): Ledger => ({ offset: 0, size: 0, mtime: 0, entries: new Map(), byHash: new Map(), view: [], convs: new Map(), bests: new Map(), code: new Map() })
function apply(l: Ledger, e: Record<string, any>) {
  switch (e.k) {
    case "conv":
      if (typeof e.id === "string") l.convs.set(e.id, { title: String(e.title ?? ""), agent: String(e.agent ?? ""), ...(typeof e.lead === "string" ? { lead: e.lead, leadTitle: String(e.leadTitle ?? "") } : {}) })
      return
    case "row": {
      if (!Number.isInteger(e.n) || typeof e.h !== "string") return
      const key = keyOf(e.n, e.h)
      if (l.entries.has(key)) return // two looks that saw the same row: the first is when it was first seen
      l.entries.set(key, { n: e.n, h: e.h, score: e.score, at: Number(e.at) || 0, by: Array.isArray(e.by) ? e.by.filter((w: unknown) => Array.isArray(w) && typeof w[0] === "string") : [], text: typeof e.text === "string" ? e.text : "" })
      push(l.byHash, e.h, key)
      return
    }
    case "view":
      // a line that does not follow on from what was read before it is passed over, so the rows stay in their places
      if (!Number.isInteger(e.from) || e.from < 0 || e.from > l.view.length || !Array.isArray(e.rows)) return
      l.view = [...l.view.slice(0, e.from), ...e.rows.map((r: unknown, i: number) => (Array.isArray(r) ? { h: String(r[0]), o: Number(r[1]) } : { h: String(r), o: e.from + i + 1 }))]
      return
    case "best": {
      const key = keyOf(e.o, e.h)
      if (l.bests.has(key)) return
      l.bests.set(key, { at: Number(e.at) || 0, ...(typeof e.code === "string" ? { code: e.code } : {}), ...(typeof e.why === "string" ? { why: e.why } : {}) })
      return
    }
    case "code": {
      const { k: _k, o, h, ...code } = e
      if (typeof code.dir === "string") l.code.set(keyOf(o, h), code as CodeSaved)
      return
    }
  }
}

const ledgers = new Map<string, Ledger>()
/**
 * A ledger as it stands, read from where the last reading ended: lines are only ever added to it, so most readings
 * read nothing or a few lines. A line not yet written to its end is left for the next reading.
 */
function ledgerAt(path: string): Ledger {
  let st
  try { st = statSync(path) } catch { ledgers.delete(path); return empty() }
  let l = ledgers.get(path)
  if (l && st.size === l.size && st.mtimeMs === l.mtime) return l
  if (!l || st.size < l.offset) l = empty() // written anew: read from its start
  const fd = openSync(path, "r")
  try {
    const buf = Buffer.alloc(st.size - l.offset)
    const got = readSync(fd, buf, 0, buf.length, l.offset)
    const end = buf.subarray(0, got).lastIndexOf(10)
    if (end >= 0) {
      for (const line of buf.subarray(0, end).toString("utf8").split("\n")) {
        if (!line.trim()) continue
        try { const e = JSON.parse(line); if (isRow(e)) apply(l, e) } catch { /* a line that cannot be read is passed over */ }
      }
      l.offset += end + 1
    }
  } finally { closeSync(fd) }
  l.size = st.size; l.mtime = st.mtimeMs
  ledgers.set(path, l)
  return l
}
/** Lines added in one write: another reader sees all of them or the part before a line that is not whole yet, never a line cut in two. */
function append(path: string, lines: LedgerLine[]) {
  if (lines.length) appendFileSync(path, lines.map(e => JSON.stringify(e) + "\n").join(""))
}

/** What a process that holds a lock is, so that a lock left by one that has ended can be told from one in use. The store is one (Store.mark). */
export type Owner = Pick<Store, "mark" | "live">
/**
 * Run with the directory's ledger to itself: two Rogue Scientist processes that see the same new row record it once, and a
 * rewrite is said once. The lock is a file that names the store mark of the process holding it, and a mark whose
 * process has ended (Store.live) is a lock left behind, taken over without waiting for any time to pass. A lock
 * without a mark is taken over after ten seconds. Undefined when the lock stayed held: the look comes again.
 */
function locked<T>(dir: string, owner: Owner | undefined, run: () => T): T | undefined {
  const file = join(dir, LOCK_FILE), mine = JSON.stringify({ mark: owner?.mark(), pid: process.pid, at: Date.now() })
  for (let tries = 0; tries < 60; tries++) {
    let fd: number | undefined
    try { fd = openSync(file, "wx") } catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err }
    if (fd !== undefined) {
      try { writeSync(fd, mine) } finally { closeSync(fd) }
      try { return run() } finally { try { rmSync(file, { force: true }) } catch { /* taken over by whoever finds it left */ } }
    }
    let held = ""
    try { held = readFileSync(file, "utf8") } catch { continue } // given up just now
    if (leftBehind(file, held, owner)) {
      // removed only when it is still the lock that was found: another process may have taken it over meanwhile
      try { if (readFileSync(file, "utf8") === held) rmSync(file, { force: true }) } catch { /* gone already */ }
      continue
    }
    Bun.sleepSync(3 + Math.random() * 7)
  }
  return undefined
}
function leftBehind(file: string, held: string, owner: Owner | undefined): boolean {
  let o: { mark?: unknown; at?: unknown } = {}
  try { o = JSON.parse(held) } catch { /* still being written */ }
  if (typeof o.mark === "string" && owner) return !owner.live(o.mark)
  let at = typeof o.at === "number" ? o.at : 0
  if (!at) { try { at = statSync(file).mtimeMs } catch { return false } }
  return Date.now() - at > 10_000
}

/** The complete rows of a score file, numbered as readScoreFile numbers them: every line that holds something is a row. */
interface Rows { rows: Array<{ h: string; text: string }>; missing: boolean }
function readRows(cwd: string): Rows | undefined {
  let text: string
  try {
    const st = statSync(join(cwd, SCORE_FILE))
    if (!st.isFile()) return { rows: [], missing: true }
    if (st.size > MOST_BYTES) return undefined
    text = readFileSync(join(cwd, SCORE_FILE), "utf8")
  } catch (err) { return (err as NodeJS.ErrnoException).code === "ENOENT" ? { rows: [], missing: true } : undefined }
  const lines = text.split("\n"), rows: Rows["rows"] = []
  lines.forEach((line, i) => {
    const t = line.trim()
    if (!t) return
    // the last line has no line feed after it yet: it may still be being written, unless it is a whole row already
    if (i === lines.length - 1 && !isRow(parseRow(t))) return
    rows.push({ h: lineHash(t), text: t })
  })
  return { rows, missing: false }
}

const scoreOf = (text: string): number | string | undefined => {
  const o = parseRow(text), v = isRow(o) ? o.score : undefined
  return typeof v !== "number" ? undefined : Number.isFinite(v) ? v : Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity"
}
const textOf = (l: Ledger, v: { h: string; o: number }) => l.entries.get(keyOf(v.o, v.h))?.text ?? ""
function writersOf(l: Ledger, by: Entry["by"] | undefined): Writer[] {
  return (by ?? []).map(([id, turn]) => {
    const c = l.convs.get(id)
    return { id, title: c?.title ?? "", agent: c?.agent ?? "", ...(typeof turn === "number" ? { turn } : {}), ...(c?.lead ? { lead: { id: c.lead, title: c.leadTitle ?? "" } } : {}) }
  })
}

/** Rows that vanished or changed, as said in the conversation. */
export interface Cut {
  /** Rows before and after. */
  was: number; now: number
  /** Rows whose text is in no row of the file any more: what they held, and what holds their place now when something new does. */
  gone: Array<{ n: number; text: string; now?: string }>
  /** Rows whose text is still there, under another number. */
  moved: Array<[number, number]>
  /** The file as it was, all of its rows, written out where it can be put back from. */
  file?: string
  /** A score file moved away under a name of its own that holds every row that is gone: where the rows are put back from. */
  to?: string
  /** There is no score file at all now. */
  missing: boolean
}
/** A row that became the best that never was. */
export interface Best {
  n: number; first: number; hash: string; score: number; goal: "min" | "max"; name?: string; tried: number
  /** How many attempts there are before it, and the best of those that count. */
  earlier?: number
  prev?: { n: number; score: number }
  /** It is better than `prev` and not by more than the noise of the measure over the last best that was: that row and score, and the noise. */
  within?: { noise: number; n: number; score: number }
  by: Writer[]
  /** Its row is a result from outside that is held here: where it is from, as the row says ("" where it says nothing). */
  outside?: string
  /** The folder its code is being saved to; none when it was not new enough for its code to be the code that wrote it. */
  folder?: string
  text: string
}
export interface News {
  cwd: string; at: number
  /** Rows first seen now, and the conversations working in the directory then. */
  added: number[]; by: Writer[]
  cut?: Cut
  /** Rows that came back as they were after a rewrite. */
  back: number[]
  best?: Best
}
export interface Look {
  now: number
  /** The conversations working in the directory: asked for only when there is something to record. */
  by: () => Writer[]
  /** The signature of rows found gone or moved at a look a moment ago: said now if the file still says the same. */
  confirmed?: string
}
export type Recorded = { kind: "none" } | { kind: "unsure"; sig: string } | { kind: "news"; news: News }

/**
 * Look at a directory's score file and bring its ledger up to date. Rows first seen are recorded with who was
 * working; rows that vanished or changed are reported as `unsure` first, because a program that writes its file anew
 * is caught half way at times, and recorded only when a look a moment later (`confirmed`) finds the same.
 */
export function record(cwd: string, look: Look, owner?: Owner): Recorded {
  const dir = resultsDir(cwd), path = join(dir, LEDGER_FILE)
  // a directory without a score file has nothing to record, and gets no folder in the home
  if (!existsSync(join(cwd, SCORE_FILE)) && !existsSync(path)) return { kind: "none" }
  try { mkdirSync(dir, { recursive: true }) } catch { return { kind: "none" } }
  return locked(dir, owner, () => recordHeld(cwd, dir, path, look)) ?? { kind: "none" }
}

function recordHeld(cwd: string, dir: string, path: string, look: Look): Recorded {
  const now = look.now, l = ledgerAt(path), read = readRows(cwd)
  if (!read) return { kind: "none" }
  const old = l.view, rows = read.rows
  // Which row each row of the file is. First the rows that stand where they stood; then rows found under another
  // number, rows that come back as they were, and last the rows never seen before. `place`: where each row of the
  // file as last recorded is now, -1 when it is gone.
  const origin: number[] = rows.map(() => 0), place: number[] = old.map(() => -1)
  const taken = new Set<string>()
  rows.forEach((r, i) => { const v = old[i]; if (v && v.h === r.h) { origin[i] = v.o; place[i] = i; taken.add(keyOf(v.o, r.h)) } })
  const free = new Map<string, number[]>()
  old.forEach((v, j) => { if (place[j]! < 0) push(free, v.h, j) })
  const added: number[] = [], back: number[] = []
  rows.forEach((r, i) => {
    if (origin[i]) return
    const j = free.get(r.h)?.shift()
    if (j !== undefined) { place[j] = i; origin[i] = old[j]!.o; taken.add(keyOf(old[j]!.o, r.h)); return }
    const here = keyOf(i + 1, r.h)
    const earlier = l.entries.has(here) && !taken.has(here) ? here : (l.byHash.get(r.h) ?? []).filter(k => !taken.has(k)).at(-1)
    if (earlier) { origin[i] = l.entries.get(earlier)!.n; taken.add(earlier); back.push(i + 1); return }
    origin[i] = i + 1; taken.add(here); added.push(i)
  })
  const gone = old.flatMap((_v, j) => (place[j]! < 0 ? [j] : []))
  // Rows that only moved down because rows were put back before them keep their order, and that is no rewrite.
  // A file that lost rows, or had them put in another order (sorted by score), is: their numbers no longer lead to
  // them, and a retraction or a verdict of the judge names a row by its number.
  const still = place.filter(p => p >= 0), sorted = still.some((p, k) => k > 0 && p < still[k - 1]!)
  const moved: Array<[number, number]> = gone.length || sorted ? place.flatMap((p, j) => (p >= 0 && p !== j ? [[j + 1, p + 1] as [number, number]] : [])) : []
  const cut = gone.length > 0 || sorted
  if (cut) {
    const sig = `${gone.map(i => keyOf(old[i]!.o, old[i]!.h)).join(",")}|${moved.map(m => m.join(">")).join(",")}`
    if (look.confirmed !== sig) return { kind: "unsure", sig }
  }
  const lines: LedgerLine[] = []
  let by: Writer[] = []
  if (added.length || cut) {
    by = look.by()
    for (const w of by) {
      const c = l.convs.get(w.id)
      if (c && c.title === w.title && c.agent === w.agent && c.lead === w.lead?.id && (!w.lead || c.leadTitle === w.lead.title)) continue
      lines.push({ k: "conv", id: w.id, title: w.title, agent: w.agent, ...(w.lead ? { lead: w.lead.id, leadTitle: w.lead.title } : {}) })
    }
  }
  for (const i of added) {
    const r = rows[i]!, score = scoreOf(r.text)
    lines.push({ k: "row", n: i + 1, h: r.h, ...(score !== undefined ? { score } : {}), at: now, by: by.map(w => [w.id, w.turn ?? null]), text: r.text.slice(0, TEXT) })
  }
  let said: Cut | undefined
  if (cut) {
    // the file as it was, whole and in its order: what to put back, and what the person reads when it is not put back
    // never over one written before: two rewrites in one second each keep what they took
    let kept: string | undefined
    for (let k = 1; k <= 20 && !kept; k++) {
      const name = `rewritten-${stamp(now)}${k > 1 ? `-${k}` : ""}.jsonl`
      try { writeFileSync(join(dir, name), old.map(v => textOf(l, v) + "\n").join(""), { flag: "wx" }); kept = name } catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") break } // the ledger has every row all the same
    }
    const to = movedAway(cwd, gone.map(i => old[i]!.h))
    lines.push({ k: "cut", at: now, was: old.length, now: rows.length, gone: gone.map(i => i + 1), moved, by: by.map(w => w.id), ...(kept ? { file: kept } : {}), ...(to ? { to } : {}) })
    const fresh = new Set(added)
    said = { was: old.length, now: rows.length, gone: gone.map(i => ({ n: i + 1, text: textOf(l, old[i]!), ...(fresh.has(i) ? { now: rows[i]!.text } : {}) })), moved, ...(kept ? { file: join(dir, kept) } : {}), ...(to ? { to } : {}), missing: read.missing }
  }
  let from = 0
  while (from < old.length && from < rows.length && old[from]!.h === rows[from]!.h && old[from]!.o === origin[from]) from++
  if (from < Math.max(old.length, rows.length)) lines.push({ k: "view", at: now, from, rows: rows.slice(from).map((r, k) => (origin[from + k] === from + k + 1 ? r.h : [r.h, origin[from + k]!])) })
  if (lines.length && !l.size) lines.unshift({ k: "dir", cwd, at: now })
  append(path, lines)
  const best = bestNow(cwd, dir, path, lines.length ? ledgerAt(path) : l, now)
  if (!lines.length && !best) return { kind: "none" }
  return { kind: "news", news: { cwd, at: now, added: added.map(i => i + 1), by, ...(said ? { cut: said } : {}), back, ...(best ? { best } : {}) } }
}

/**
 * Whether the best row of the file, read the one way it is read everywhere (readScoreFile), is one that never was the
 * best. Then it is recorded, and when it was first seen a moment ago with a conversation working, a folder is taken
 * for its code. A row that was there before Rogue Scientist looked, or became the best long after it was written (a better
 * one was taken back), gets no code: what is in the directory now may not be what wrote it.
 */
function bestNow(cwd: string, dir: string, path: string, l: Ledger, now: number): Best | undefined {
  const read = readScoreFile(cwd), b = read?.best
  if (!read?.goal || !b) return undefined
  const v = l.view[b.n - 1]
  // the file was written to between the two readings: it is looked at again
  if (!v || v.h !== rowHash(b.row)) return undefined
  const key = keyOf(v.o, v.h)
  if (l.bests.has(key)) return undefined
  const entry = l.entries.get(key)
  // The best before it: of the attempts before it that count, the best, whether or not it was ever said to be the
  // best. Rows written in one go are seen in one look, and only the last of them is said (Experiment 030).
  const earlier = read.rows.filter(r => r.n < b.n)
  const prev = earlier.filter(r => !r.out && Number.isFinite(r.score)).reduce<(typeof earlier)[number] | undefined>((a, r) => (!a || beats(r.score, a.score, read.goal!) ? r : a), undefined)
  // a best by no more than the noise of the measure is recorded and its code saved like any best, and said as that
  const over = bestSteps(read).near.get(b.n)
  const fresh = !!entry && entry.by.length > 0 && now - entry.at <= FRESH
  const folder = fresh ? claim(dir, v.o, v.h) : undefined
  append(path, [{ k: "best", o: v.o, h: v.h, n: b.n, at: now, score: b.score, ...(folder ? { code: folder } : { why: !entry?.by.length ? "found" : fresh ? "taken" : "late" }) }])
  return { n: b.n, first: v.o, hash: v.h, score: b.score, goal: read.goal, ...(read.name ? { name: read.name } : {}), tried: read.tried, earlier: earlier.length, ...(prev ? { prev: { n: prev.n, score: prev.score } } : {}), ...(over && noiseOf(b, read) !== undefined ? { within: { noise: noiseOf(b, read)!, n: over.n, score: over.score } } : {}), by: writersOf(l, entry?.by), ...(b.outside ? { outside: b.outside.source } : {}), ...(folder ? { folder } : {}), text: entry?.text ?? "" }
}
/** A folder of its own for a best row's code. Made, not reused: a process that finds it made already leaves the saving to the one that made it. */
function claim(dir: string, first: number, h: string): string | undefined {
  for (const name of [`row-${first}`, `row-${first}-${h.slice(0, 8)}`]) {
    try { mkdirSync(join(dir, name)); return name } catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") return undefined }
  }
  return undefined
}
/** A score file moved away under a name of its own (roguescientist-score-*.jsonl) that holds every row that is gone from the score file. */
function movedAway(cwd: string, gone: string[]): string | undefined {
  if (!gone.length) return undefined
  let names: string[]
  try { names = readdirSync(cwd).filter(n => n.startsWith("roguescientist-score-") && n.endsWith(".jsonl")) } catch { return undefined }
  for (const name of names) {
    try {
      const file = join(cwd, name)
      if (statSync(file).size > MOST_BYTES) continue
      const there = new Set(readFileSync(file, "utf8").split("\n").map(t => t.trim()).filter(Boolean).map(lineHash))
      if (gone.every(h => there.has(h))) return name
    } catch { /* not readable: not where they went */ }
  }
  return undefined
}
/** Record the code saved for a best row, once it is saved. */
export function noteCode(cwd: string, first: number, h: string, code: CodeSaved, owner?: Owner) {
  const dir = resultsDir(cwd)
  locked(dir, owner, () => append(join(dir, LEDGER_FILE), [{ k: "code", o: first, h, ...code }]))
}
/** The code saved last in a directory, to know the same code again. */
function lastCode(cwd: string): CodeSaved | undefined {
  const l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE))
  return [...l.code.values()].filter(c => c.sum && !c.same && !c.failed).sort((a, b) => b.at - a.at)[0]
}

/**
 * How the ledger of a directory stands, as a word that is the same for as long as nothing was added to it: what is
 * made from the ledger for every row of a list (who wrote each attempt) is made again only when this changes.
 */
export function ledgerStands(cwd: string): string {
  try { const l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE)); return `${l.size}:${l.mtime}` } catch { return "" }
}
/**
 * Where a row came from. `row` is the row of the file as it is now (a number), or a row as read (ScoreRow), which is
 * then found by what it says when its number no longer leads to it. Undefined when the ledger does not know the row.
 */
export function provenanceOf(cwd: string, row: number | { n: number; row?: Record<string, unknown> }): Provenance | undefined {
  let l: Ledger
  try { l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE)) } catch { return undefined }
  const n = typeof row === "number" ? row : row.n, v = l.view[n - 1]
  let key: string | undefined
  if (typeof row !== "number" && row.row) {
    const h = rowHash(row.row)
    key = v && v.h === h ? keyOf(v.o, h) : (l.byHash.get(h) ?? []).at(-1)
  } else if (v) key = keyOf(v.o, v.h)
  const e = key ? l.entries.get(key) : undefined
  if (!key || !e) return undefined
  const best = l.bests.get(key), code = l.code.get(key)
  return {
    n, first: e.n, hash: e.h, ...(e.score !== undefined ? { score: e.score } : {}), text: e.text, seen: e.at, by: writersOf(l, e.by),
    ...(best ? { best: best.at } : {}), ...(code ? { code } : best?.code ? { saving: true } : {}),
  }
}

/**
 * When Rogue Scientist first saw each row of the file as it is now, by the row's number. The time a row says itself
 * is what an agent wrote: in a live run (a competition, 2026-12-12) 170 of 945 rows said none, and one path wrote the
 * time of its clock as if it were the time of Greenwich, five and a half hours ahead. How long a best has stood and
 * what was gained in an hour are read against this clock where the ledger knows the row. A row the ledger does not
 * know is left out.
 */
export function seenTimes(cwd: string): Map<number, number> {
  const out = new Map<number, number>()
  let l: Ledger
  try { l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE)) } catch { return out }
  l.view.forEach((v, i) => { const e = l.entries.get(keyOf(v.o, v.h)); if (e && e.at > 0) out.set(i + 1, e.at) })
  return out
}

// ── what is said ────────────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, "0")
const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}` }
/** A time as the person's clock shows it: the time of day today, with the date on another day. */
function clockAt(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now), time = `${two(d.getHours())}:${two(d.getMinutes())}`
  return d.toDateString() === n.toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`
}
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words.join(""))
const many = (n: number, one: string, more = `${one}s`) => `${precise(n)} ${n === 1 ? one : more}`
/** Row numbers as a person reads them: three or more in a row as a span. */
export function rowsText(ns: number[]): string {
  const sorted = [...new Set(ns)].sort((a, b) => a - b), parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    if (j - i >= 2) parts.push(`${sorted[i]} to ${sorted[j]}`); else for (let k = i; k <= j; k++) parts.push(String(sorted[k]))
    i = j + 1
  }
  return listed(parts)
}
const clip = (t: string, max: number) => { const one = t.replace(/\s+/g, " ").trim(); return one.length > max ? `${one.slice(0, max - 1)}…` : one }
/** What a row held, in a few words: its score and its note, or its text. */
export function heldText(text: string): string {
  const o = parseRow(text)
  if (isRow(o) && typeof o.score === "number") {
    const note = typeof o.note === "string" || typeof o.note === "number" ? clip(String(o.note), 60) : ""
    return `score ${precise(o.score)}${note ? ` ("${note}")` : ""}`
  }
  return clip(text, 80)
}
const quoted = (title: string) => `'${clip(title, 60)}'`

/** Who wrote a row, for the one-line text: "written by Codex in turn 14 of 'Tune the learning rate'". */
function writtenBy(by: Writer[], here?: string): string {
  // read in the conversation that wrote it, or that asked for the helper that did, its own title says nothing new
  const of = (c: { id: string; title: string }) => (here && c.id === here ? "this conversation" : quoted(c.title))
  const one = (w: Writer) => `${w.agent || "an agent"}${w.turn ? ` in turn ${w.turn}` : ""} of ${of(w)}${w.lead ? `, a helper of ${of(w.lead)}` : ""}`
  if (!by.length) return ""
  if (by.length === 1) return `written by ${one(by[0]!)}`
  return `written while ${by.length} conversations worked here: ${listed(by.map(one))}`
}
/**
 * Where a row came from, in one line: "row 37, written by Codex in turn 14 of 'Tune the learning rate', code saved".
 * `at` adds when it was first seen; `where` names the folder its code is in; `here` is the conversation it is read
 * in, which is then not named by its title; `codeFirst` says whether the code is saved before who wrote the row.
 */
export function provenanceLine(p: Provenance, o: { at?: boolean; where?: boolean; now?: number; here?: string; codeFirst?: boolean } = {}): string {
  const who = writtenBy(p.by, o.here), when = o.at ? ` at ${clockAt(p.seen, o.now)}` : ""
  const head = who ? `row ${p.n}, ${who}${when}` : `row ${p.n}, already there when Rogue Scientist looked${when || ` at ${clockAt(p.seen, o.now)}`}`
  const moved = p.first !== p.n ? ` (first seen as row ${p.first})` : ""
  // the same code as an earlier best is in that best's folder, which is the one named
  const folder = p.code ? (p.code.same ? join(dirname(p.code.dir), p.code.same) : p.code.dir) : ""
  const both = p.code?.results?.files ? "code and results" : "code"
  const code = p.best === undefined ? "" : p.code && !p.code.failed ? `, ${both} saved${o.where ? ` in ${tildify(folder)}` : ""}` : p.saving ? ", code being saved" : ", code not saved"
  // on one line of a pane the end is what is cut: whether the code is saved goes before who wrote it
  if (o.codeFirst && code) return `row ${p.n}${code}${head.slice(`row ${p.n}`.length)}${moved}`
  return `${head}${moved}${code}`
}

/** The code saved, in words: "git 3f2a1c9 with 2 changed files and 1 new file". */
function codeWords(c: CodeSaved): string {
  if (c.git) {
    const parts = [c.git.changed ? many(c.git.changed, "changed file") : "", c.git.added ? many(c.git.added, "new file") : ""].filter(Boolean)
    return `git ${c.git.head ? c.git.head.slice(0, 7) : "with no commit yet"}${parts.length ? `${c.git.head ? " with" : ","} ${listed(parts)}` : c.git.head ? " with nothing changed" : ""}`
  }
  return `${many(c.files, "code file")} changed in the last hour`
}
/** What is said in a conversation when a row becomes the best that never was. `id` is the conversation it is said in, and `turn` its turn now. */
export function bestNotice(b: Best, code: CodeSaved | undefined, id: string, turn?: number): string {
  const [score, was] = preciseAll([b.score, b.prev?.score])
  const before = b.prev ? `it was ${was}, row ${b.prev.n}` : (b.earlier ?? 0) > 0 ? "no attempt before it counted" : "the first attempt"
  const w = b.by
  const who = !w.length ? "Found when no conversation was working here"
    : w.length === 1 && w[0]!.id === id ? `Written in ${!w[0]!.turn || w[0]!.turn === turn ? "this turn" : `turn ${w[0]!.turn} of this conversation`}`
    : w.length === 1 && w[0]!.lead?.id === id ? `Written by its helper ${quoted(w[0]!.title)} (${w[0]!.agent})`
    : w.length === 1 ? `Written by ${w[0]!.agent} in ${quoted(w[0]!.title)}`
    : `Written while ${listed(w.map(x => (x.id === id ? "this conversation" : `${quoted(x.title)} (${x.agent})`)))} were working here`
  const where = code ? tildify(code.same ? join(dirname(code.dir), code.same) : code.dir) : ""
  const saved = !code ? "its code could not be saved"
    : code.failed ? `its code could not be saved: ${code.failed.replace(/\.$/, "")}`
    : !code.git && !code.files ? "no code file here changed in the last hour, so no code was saved"
    : code.same ? `the code it ran is saved: ${codeWords(code)}, the same as for ${code.same.replace(/^row-(\d+).*$/, "row $1")}, in ${where}`
    : `the code it ran is saved: ${codeWords(code)}, in ${where}`
  const left = code?.left && !code.same ? ` ${many(code.left, "file was", "files were")} left out: larger than 200 KB, or past 2 MB in all.` : ""
  const r = code?.results
  const wrote = !r ? ""
    : r.failed ? ` What it wrote could not be saved: ${r.failed.replace(/\.$/, "")}.`
    : `${r.files ? ` What it wrote is saved with it: ${many(r.files, "result file")}, ${sizeWords(r.bytes)}.` : ""}${r.left ? ` ${many(r.left, "result file was", "result files were")} left out: ${RESULTS_FILE} in that folder says why.` : ""}`
  // Within the noise it is the highest number written and no gain: the note begins otherwise, so that nothing
  // that marks a new best (the star of the conversation, the count of a stretch) takes it for one.
  if (b.within) {
    const [top, real, noise] = [...preciseAll([b.score, b.within.score]), precise(b.within.noise)]
    return `${WITHIN_START} row ${b.n} of ${SCORE_FILE}, ${b.name ?? "score"} ${top} (${b.goal === "min" ? "lower" : "higher"} is better; the last best beyond the noise was ${real}, row ${b.within.n}, and the noise this row is read against is ${noise}). ${who}; ${saved}.${left}${wrote}`
  }
  // a result from outside that is held here is the best like any other, and the note says where it is from
  const from = b.outside === undefined ? "" : ` It is a result from outside${b.outside ? `: ${b.outside}` : ""}.`
  return `New best: row ${b.n} of ${SCORE_FILE}, ${b.name ?? "score"} ${score} (${b.goal === "min" ? "lower" : "higher"} is better; ${before}). ${who}; ${saved}.${left}${wrote}${from}`
}
/** How the note of a best that lies within the noise of the measure begins. */
export const WITHIN_START = "Best within the noise, not counted as a gain:"

/**
 * The same note in a row, for the conversation: "New best 25.61642944 · was 25.63101363 · row 9 · code saved". The
 * sentence above took three rows of the faintest colour each time a score improved, and the figure that mattered was
 * in the middle of it. Nothing for a text that is not that note.
 */
export function bestInShort(text: string): string | undefined {
  const m = /^New best: row (\d+) of \S+, .*? (\S+) \((?:lower|higher) is better; ([^)]*)\)\. (.*)$/s.exec(text)
  if (!m) return undefined
  const was = /^it was (\S+), row \d+$/.exec(m[3]!)?.[1]
  const results = /What it wrote is saved with it/.test(m[4]!)
  const code = /the code it ran is saved/.test(m[4]!) ? (results ? "code and results saved" : "code saved") : /no code was saved|its code could not be saved/.test(m[4]!) ? (results ? "results saved, code not saved" : "code not saved") : ""
  const outside = / It is a result from outside[.:]/.test(m[4]!) ? "from outside" : ""
  return [`New best ${m[2]}`, outside, was ? `was ${was}` : m[3]!, `row ${m[1]}`, code].filter(Boolean).join(" · ")
}

/**
 * The note of a best within the noise in a row, for the conversation: "Within the noise 0.8427095 · last gain
 * 0.8426934 · row 424 · code saved". It is a note like any other there: no star, and no count as a new best.
 */
export function withinInShort(text: string): string | undefined {
  if (!text.startsWith(WITHIN_START)) return undefined
  const m = /^.*? row (\d+) of \S+, .*? (\S+) \((?:lower|higher) is better; the last best beyond the noise was (\S+), row \d+, [^)]*\)\. (.*)$/s.exec(text)
  if (!m) return undefined
  const code = /the code it ran is saved/.test(m[4]!) ? "code saved" : /no code was saved|its code could not be saved/.test(m[4]!) ? "code not saved" : ""
  return [`Within the noise ${m[2]}`, `last gain ${m[3]}`, `row ${m[1]}`, code].filter(Boolean).join(" · ")
}

/** What became of the rows, in sentences: what is gone and what it held, what changed, and what has another number now. */
function account(c: Cut): string {
  const changed = c.gone.filter(g => g.now !== undefined), lost = c.gone.filter(g => g.now === undefined)
  const said: string[] = []
  const shown = <T>(list: T[], most = 5) => ({ some: list.slice(0, most), more: Math.max(0, list.length - most) })
  if (lost.length) {
    const { some, more } = shown(lost)
    said.push(lost.length === 1 ? `Row ${lost[0]!.n} is gone: it held ${heldText(lost[0]!.text)}.` : `Rows ${rowsText(lost.map(g => g.n))} are gone: ${some.map(g => `row ${g.n} held ${heldText(g.text)}`).join("; ")}${more ? `; and ${many(more, "more row")}` : ""}.`)
  }
  if (changed.length) {
    const { some, more } = shown(changed, 3)
    said.push(changed.length === 1 ? `Row ${changed[0]!.n} changed: it held ${heldText(changed[0]!.text)} and holds ${heldText(changed[0]!.now!)} now.` : `Rows ${rowsText(changed.map(g => g.n))} changed: ${some.map(g => `row ${g.n} held ${heldText(g.text)} and holds ${heldText(g.now!)} now`).join("; ")}${more ? `; and ${many(more, "more row")}` : ""}.`)
  }
  if (c.moved.length) {
    // in the same order as before, two lists say it; in another order, each row is named with where it went
    const kept = c.moved.every((m, k) => k === 0 || m[1] > c.moved[k - 1]![1]), { some, more } = shown(c.moved)
    said.push(c.moved.length === 1 ? `Row ${c.moved[0]![0]} is now row ${c.moved[0]![1]}.`
      : kept ? `Rows ${rowsText(c.moved.map(m => m[0]))} are now rows ${rowsText(c.moved.map(m => m[1]))}.`
      : `The rows are in another order: ${some.map(([a, b]) => `row ${a} is now row ${b}`).join(", ")}${more ? `, and ${many(more, "more row")} moved` : ""}.`)
  }
  return said.join(" ")
}
const cutHead = (c: Cut, when = "") => c.to ? `${SCORE_FILE} was moved to ${c.to}${when}, with its ${many(c.was, "row")}.`
  : c.missing ? `${SCORE_FILE} was removed${when}: it had ${many(c.was, "row")}.`
  : !c.now ? `${SCORE_FILE} was emptied${when}: it had ${many(c.was, "row")}.`
  : `${SCORE_FILE} was rewritten${when}: it had ${many(c.was, "row")} and ${c.now === c.was ? "still has" : "now has"} ${precise(c.now)}.`
/** The warning in the conversation, and in the Inbox, when rows vanish or change. */
export function cutNotice(c: Cut): string {
  if (c.to) return `${cutHead(c)} The score file is one record of every attempt made here, so its rows are to go back into it. Rogue Scientist keeps them in its ledger${c.file ? `, and the file as it was is in ${tildify(c.file)}` : ""}.`
  return `${cutHead(c)} ${account(c)} Rogue Scientist keeps the old rows in its ledger${c.file ? `, and the file as it was is in ${tildify(c.file)}` : ""}.`
}
/**
 * What the agent is told, once: rows are appended and never rewritten, and what was removed is put back or said why.
 * `during`: in its own turn. Rogue Scientist sees who was working when the file changed, not what changed it, so the agent is
 * not told that it was the one.
 */
export function cutText(c: Cut, during: boolean): string {
  // moved away to begin anew: the rows are whole in the other file, and one file holds every attempt
  if (c.to) return [
    `Rogue Scientist: ${cutHead(c, during ? " during your turn" : " between your turns")}`,
    `${SCORE_FILE} is one record of every attempt made in this directory, by whichever agent and however it was measured: it is appended to, and never moved away or begun again. The board, the judge, keeping you at work and the next conversation in this directory read its rows by their numbers.`,
    `Put the rows back: they go first again, in their order as ${c.to} has them, followed by any rows written since, and ${c.to} is removed once they are back. A new way of measuring is said in the rows that follow: "name" says what the number is now, "baseline" where it starts, and the first such row's note what changed.`,
  ].join(" ")
  return [
    `Rogue Scientist: ${cutHead(c, during ? " during your turn" : " between your turns")} ${account(c)}`,
    `Rows of ${SCORE_FILE} are appended, never rewritten or removed: each is an attempt that was made, and the board, the judge, keeping you at work and the next conversation in this directory read them by their numbers.`,
    `Put back what was removed${c.file ? `: the file as it was is in ${c.file}, and its rows go first again, in their order, followed by any rows written since` : ""}. If they had to go, say why in one line. A row that is wrong stays, and is taken back by appending {"retracts": N, "note": "why"}.`,
  ].join(" ")
}
/** Said when rows that were gone come back as they were. */
export const backNotice = (back: number[]) => `${SCORE_FILE} has ${back.length === 1 ? `row ${back[0]} back as it was` : `rows ${rowsText(back)} back as they were`}.`

// ── saving the code ─────────────────────────────────────────────────────

const CODE = new Set("py pyi ipynb ts tsx js jsx mjs cjs sh bash zsh fish toml yaml yml json jsonc cfg ini conf r jl go rs c cc cpp cxx h hpp cu cuh java kt scala rb lua swift m sql mk cmake proto hs ml ex exs zig nim php pl".split(" "))
const CODE_NAMES = /^(makefile|dockerfile|justfile|procfile|pipfile|gemfile|cmakelists\.txt|requirements[\w.-]*\.txt)$/i
/** Whether a file looks like code, or a setting a program reads, by its name. */
export const isCode = (path: string) => { const name = basename(path); return CODE.has(extname(name).slice(1).toLowerCase()) || CODE_NAMES.test(name) }
/** Whether a file that counts as code is one a program reads or writes (a setting, or as often a result) and not a program. */
const DATA = new Set("json jsonc yaml yml toml cfg ini conf".split(" "))
export const isData = (path: string) => DATA.has(extname(basename(path)).slice(1).toLowerCase())
/** Folders that hold what a program made or fetched, not what was written: not searched. */
const SKIP = new Set(["node_modules", "__pycache__", "venv", "env", "dist", "build", "target", "wandb", "mlruns", "lightning_logs", "site-packages"])

/**
 * Git, kept from changing anything and from running anything the directory's own settings name. `--no-optional-locks`
 * keeps `git status` from writing the index. A repository's settings can name programs that git starts by itself
 * (a file system monitor, a filter for files of some kind, a program that draws diffs): an agent can write those
 * settings, and git runs here outside whatever box the agent works in, so each is turned off for these commands.
 */
async function git(cwd: string, args: string[], off: string[] = [], most = 4 * 1024 * 1024): Promise<{ code: number; out: string; cut: boolean; err: string }> {
  // none of the GIT_ settings of the environment Rogue Scientist was started from: one could point git at another repository or a diff program
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")))
  const proc = Bun.spawn(["git", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "status.submoduleSummary=false", ...off, "--no-optional-locks", "--no-pager", ...args], {
    cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_PAGER: "cat", LC_ALL: "C" },
  })
  const timer = setTimeout(() => { try { proc.kill() } catch { /* gone */ } }, 20_000)
  try {
    const [out, err] = await Promise.all([upTo(proc.stdout, most), new Response(proc.stderr).text()])
    if (out.cut) { try { proc.kill() } catch { /* gone */ } }
    return { code: await proc.exited, out: out.text, cut: out.cut, err }
  } finally { clearTimeout(timer) }
}
async function upTo(stream: ReadableStream<Uint8Array>, most: number): Promise<{ text: string; cut: boolean }> {
  const reader = stream.getReader(), chunks: Uint8Array[] = []
  let size = 0, cut = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > most) { chunks.push(value.subarray(0, most - size)); cut = true; await reader.cancel().catch(() => {}); break }
    chunks.push(value); size += value.length
  }
  return { text: Buffer.concat(chunks).toString("utf8"), cut }
}
/** The filter programs the repository's settings name, each set to nothing: git then reads the files as they are. */
async function filtersOff(cwd: string): Promise<string[]> {
  const found = await git(cwd, ["config", "--get-regexp", "^filter\\."])
  const names = new Set(found.out.split("\n").flatMap(line => { const m = /^filter\.(.+)\.[^.\s]+(?:\s|$)/i.exec(line); return m ? [m[1]!] : [] }))
  return [...names].flatMap(n => ["-c", `filter.${n}.clean=`, "-c", `filter.${n}.smudge=`, "-c", `filter.${n}.process=`, "-c", `filter.${n}.required=false`])
}
/** `git status --porcelain -z`: each entry and its path. A renamed or copied file is followed by the path it came from. */
function statusEntries(out: string): Array<{ xy: string; path: string }> {
  const parts = out.split("\0"), list: Array<{ xy: string; path: string }> = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (p.length < 4) continue
    list.push({ xy: p.slice(0, 2), path: p.slice(3) })
    if (p[0] === "R" || p[0] === "C") i++
  }
  return list
}
interface Found { abs: string; rel: string; size: number; mtime: number }
/**
 * A file's content, read only when what is opened is a plain file inside `root`. The agent can change the directory
 * between the look that found the file and its copy: a link put in its place is not followed, a folder above it
 * that became a link to elsewhere is not read through, and a pipe is not waited on.
 */
async function readInside(abs: string, root: string, most: number): Promise<Buffer | undefined> {
  const parent = await realpath(dirname(abs)).catch(() => "")
  if (!parent || (parent !== root && !parent.startsWith(root + sep))) return undefined
  const fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!fh) return undefined
  try {
    const st = await fh.stat()
    if (!st.isFile()) return undefined
    const buf = Buffer.alloc(Math.min(st.size, most))
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally { await fh.close() }
}
/** Code files under a folder, searched as far as the limits allow. A link is not followed: it may lead out of the directory. */
async function codeUnder(root: string, base: string, keep: (mtime: number) => boolean, budget: { entries: number; skip: Set<string> }, wanted: (name: string) => boolean = isCode): Promise<Found[]> {
  const out: Found[] = [], queue = [{ dir: root, depth: 0 }]
  while (queue.length && budget.entries > 0) {
    const { dir, depth } = queue.shift()!
    // Rogue Scientist's own home, when it is inside the directory: what it keeps is not the experiment's code
    if (budget.skip.has(normalize(dir).replace(/\/+$/, ""))) continue
    let names
    try { names = await readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const e of names) {
      if (--budget.entries <= 0) break
      const abs = join(dir, e.name)
      if (e.isDirectory()) { if (depth < CODE_LIMITS.depth && !e.name.startsWith(".") && !SKIP.has(e.name)) queue.push({ dir: abs, depth: depth + 1 }); continue }
      if (!e.isFile() || !wanted(e.name)) continue
      try { const st = await lstat(abs); if (st.isFile() && keep(st.mtimeMs)) out.push({ abs, rel: relative(base, abs), size: st.size, mtime: st.mtimeMs }) } catch { /* gone meanwhile */ }
    }
  }
  return out
}

/**
 * Save the code of a directory as it is now into `into`: in a git repository the commit, `git status` and `git diff
 * HEAD` (all of the repository), and copies of the new files that look like code; outside one, copies of the code
 * files changed in the last hour. Within limits: 200 KB a file and 2 MB in all, newest first, and what is left out is
 * named in snapshot.json. When everything is what was saved for the best before (a sweep that changes only its
 * settings), only snapshot.json is written, naming that folder. Never throws: what failed is in `failed`.
 */
export async function saveCode(cwd: string, into: string, o: { now?: number; row?: Record<string, unknown>; before?: CodeSaved } = {}): Promise<CodeSaved> {
  const now = o.now ?? Date.now(), base: CodeSaved = { dir: into, at: now, files: 0, bytes: 0, left: 0 }
  try {
    await mkdir(into, { recursive: true })
    let top: string | undefined
    try { const r = await git(cwd, ["rev-parse", "--show-toplevel"]); if (r.code === 0 && r.out.trim()) top = r.out.trim() } catch { /* no git here */ }
    const home = rogueScientistHome(), budget = { entries: CODE_LIMITS.entries, skip: new Set([home, await realpath(home).catch(() => home)]) }
    let found: Found[] = [], status = "", diff = "", gitInfo: CodeSaved["git"]
    if (top) {
      const off = await filtersOff(top)
      const head = (await git(top, ["rev-parse", "--verify", "-q", "HEAD^{commit}"], off)).out.trim() || undefined
      const branch = (await git(top, ["symbolic-ref", "-q", "--short", "HEAD"], off)).out.trim() || undefined
      const st = await git(top, ["status", "--porcelain=v1", "-z", "--ignore-submodules=all", "--untracked-files=normal"], off)
      if (st.code !== 0) throw new Error(`git status failed: ${st.err.trim().split("\n")[0] ?? ""}`)
      const entries = statusEntries(st.out)
      status = entries.map(e => `${e.xy} ${e.path}`).join("\n")
      const flags = ["--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all"]
      // with no commit yet, what is staged and what is not, each against what came before it
      const parts = head ? [await git(top, ["diff", "HEAD", ...flags], off, CODE_LIMITS.diff)] : [await git(top, ["diff", "--cached", ...flags], off, CODE_LIMITS.diff), await git(top, ["diff", ...flags], off, CODE_LIMITS.diff)]
      diff = parts.map(p => p.out).join("")
      for (const e of entries.filter(e => e.xy === "??")) {
        const abs = join(top, e.path)
        if (e.path.endsWith("/")) found.push(...await codeUnder(abs, top, () => true, budget))
        else if (isCode(e.path)) { try { const s = await lstat(abs); if (s.isFile()) found.push({ abs, rel: e.path, size: s.size, mtime: s.mtimeMs }) } catch { /* gone meanwhile */ } }
      }
      gitInfo = { ...(head ? { head } : {}), ...(branch ? { branch } : {}), changed: entries.filter(e => e.xy !== "??" && e.xy !== "!!").length, added: found.length, ...(parts.some(p => p.cut) ? { cut: true } : {}) }
    } else found = await codeUnder(cwd, cwd, mtime => now - mtime <= CODE_LIMITS.recent, budget)
    const root = await realpath(top ?? cwd)
    // programs before the files a program reads or writes, and the newest first within each: what was written last is
    // the most likely to be what ran, but a sweep's results are JSON too and newer than the script that made them, and
    // 21 of the 26 files saved for one row were those (Experiment 032). Within the limits the script must not lose its place to them.
    found.sort((a, b) => Number(isData(a.rel)) - Number(isData(b.rel)) || b.mtime - a.mtime)
    const chosen: Array<Found & { data: Buffer }> = [], left: Array<{ path: string; why: string }> = []
    let total = 0
    for (const f of found) {
      const rel = normalize(f.rel)
      if (isAbsolute(rel) || rel.startsWith("..")) continue
      if (f.size > CODE_LIMITS.file) { left.push({ path: rel, why: "larger than 200 KB" }); continue }
      if (chosen.length >= CODE_LIMITS.files || total + f.size > CODE_LIMITS.total) { left.push({ path: rel, why: "past the 2 MB in all" }); continue }
      const data = await readInside(f.abs, root, Math.min(CODE_LIMITS.file, CODE_LIMITS.total - total)).catch(() => undefined)
      if (!data) continue
      chosen.push({ ...f, rel, data }); total += data.length
    }
    const sum = digest([gitInfo?.head ?? "", diff, ...chosen.map(f => `${f.rel}\u0000${digest(f.data.toString("latin1"))}`)].join("\u0001")).slice(0, 16)
    const same = o.before?.sum === sum ? basename(o.before.dir) : undefined
    if (!same) {
      if (top) await writeFile(join(into, "status.txt"), status ? status + "\n" : "")
      if (diff) await writeFile(join(into, "diff.patch"), diff)
      for (const f of chosen) { const to = join(into, "files", f.rel); await mkdir(dirname(to), { recursive: true }); await writeFile(to, f.data) }
    }
    const saved: CodeSaved = { ...base, ...(gitInfo ? { git: gitInfo } : {}), files: chosen.length, bytes: total, left: left.length, ...(same ? { same } : {}), sum }
    // written last: a folder without it was not saved to its end
    await writeFile(join(into, "snapshot.json"), JSON.stringify({
      directory: cwd, at: new Date(now).toISOString(), row: o.row ?? null,
      ...(top ? { git: { root: top, ...gitInfo, status: "status.txt", diff: diff ? "diff.patch" : null } } : { recent: `code files changed in the ${CODE_LIMITS.recent / 60_000} minutes before` }),
      ...(same ? { same: `the code is the same as in ${same}`, files: [] } : { files: chosen.map(f => ({ path: f.rel, bytes: f.data.length })) }),
      left, limits: { file: CODE_LIMITS.file, total: CODE_LIMITS.total },
    }, null, 2) + "\n")
    return saved
  } catch (err) {
    return { ...base, failed: (err as Error).message }
  }
}

// ── saving the results ──────────────────────────────────────────────────

/**
 * What is copied of what a best row's attempt wrote: each file, all of them, how many, and of how many bests it is
 * kept. The code alone does not bring a best back: the answer it wrote (a submission, a model) may have taken hours,
 * and the agent writes the next one over it. The answer of a live run was 33 MB, kept nowhere but in the file the
 * agent rewrites (2026-12-07). A best is never worse than the one before it, so the newest are the ones to keep.
 */
export const RESULT_LIMITS = { file: 256 * 1024 * 1024, total: 512 * 1024 * 1024, files: 40, keep: 3 }
/** The folder of a best's result files, and the file that names them: written last, so a folder without it was not saved to its end. */
export const RESULTS_DIR = "results", RESULTS_FILE = "results.json"
const NOT_RESULT = new Set("log tmp temp lock part swp pyc pyo o obj class".split(" "))
/** Whether a file may be what an attempt wrote as its answer, by its name: not code, not hidden, not the score file, not what a program leaves behind. */
export const isResult = (path: string) => { const name = basename(path); return !name.startsWith(".") && name !== SCORE_FILE && !isCode(name) && !NOT_RESULT.has(extname(name).slice(1).toLowerCase()) }
const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`
/** A size in words: "33.1 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  const units = ["KB", "MB", "GB"]
  let n = bytes / 1024, k = 0
  while (n >= 1024 && k < units.length - 1) { n /= 1024; k++ }
  return `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} ${units[k]}`
}

/**
 * Copy a file to `to`, under the same care as readInside: only a plain file inside `root`, no link followed, no pipe
 * waited on. `steady` says whether it was the same file at the end of the copy as at its start: an answer is often
 * being written when its row is seen. Undefined when it is not copied.
 */
async function copyInside(abs: string, root: string, to: string, most: number): Promise<{ bytes: number; steady: boolean } | undefined> {
  const parent = await realpath(dirname(abs)).catch(() => "")
  if (!parent || (parent !== root && !parent.startsWith(root + sep))) return undefined
  const fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!fh) return undefined
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size > most) return undefined
    const out = await open(to, "w")
    let at = 0
    try {
      const buf = Buffer.allocUnsafe(1 << 20)
      while (at < most) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, most - at), at)
        if (!bytesRead) break
        await out.write(buf, 0, bytesRead)
        at += bytesRead
      }
    } finally { await out.close() }
    const after = await fh.stat()
    return { bytes: at, steady: after.size === st.size && after.mtimeMs === st.mtimeMs && at === st.size }
  } finally { await fh.close().catch(() => { /* closed */ }) }
}

/** The result files of all but the newest bests are removed: their names stay in results.json, and a note says where they went. */
async function dropOldResults(dir: string) {
  const held: Array<{ name: string; at: number }> = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!/^row-\d+/.test(name)) continue
    const [folder, named] = await Promise.all([lstat(join(dir, name, RESULTS_DIR)).catch(() => undefined), stat(join(dir, name, RESULTS_FILE)).catch(() => undefined)])
    if (folder?.isDirectory() && named) held.push({ name, at: named.mtimeMs })
  }
  held.sort((a, b) => b.at - a.at)
  for (const old of held.slice(RESULT_LIMITS.keep)) {
    await rm(join(dir, old.name, RESULTS_DIR), { recursive: true, force: true })
    await writeFile(join(dir, old.name, "results-removed.txt"), `The result files saved here were removed when ${RESULT_LIMITS.keep} later bests had theirs saved. Their names are in ${RESULTS_FILE}.\n`).catch(() => { /* the folder is gone */ })
  }
}

/**
 * Save what an attempt wrote beside its code, into `into`/results: the files of the directory that are not code and
 * changed in the last hour, the newest first, within limits (256 MB a file, 512 MB in all, 40 files). A file still
 * being written is copied once more after `settle`, and left out when it is still changing then: half an answer is
 * not kept as an answer. What is left out is named in results.json. Only the newest bests keep theirs. Never throws.
 */
export async function saveResults(cwd: string, into: string, o: { now?: number; settle?: number } = {}): Promise<ResultsSaved> {
  const now = o.now ?? Date.now(), none: ResultsSaved = { files: 0, bytes: 0, left: 0 }
  try {
    const home = rogueScientistHome(), budget = { entries: CODE_LIMITS.entries, skip: new Set([home, await realpath(home).catch(() => home)]) }
    const found = (await codeUnder(cwd, cwd, mtime => now - mtime <= CODE_LIMITS.recent, budget, isResult)).sort((a, b) => b.mtime - a.mtime)
    if (!found.length) return none
    const root = await realpath(cwd), dir = join(into, RESULTS_DIR)
    const kept: Array<{ path: string; bytes: number }> = [], left: Array<{ path: string; why: string }> = []
    let total = 0
    for (const f of found) {
      const rel = normalize(f.rel)
      if (isAbsolute(rel) || rel.startsWith("..")) continue
      if (f.size > RESULT_LIMITS.file) { left.push({ path: rel, why: `larger than ${mb(RESULT_LIMITS.file)}` }); continue }
      if (kept.length >= RESULT_LIMITS.files) { left.push({ path: rel, why: `past the ${RESULT_LIMITS.files} files` }); continue }
      if (total + f.size > RESULT_LIMITS.total) { left.push({ path: rel, why: `past the ${mb(RESULT_LIMITS.total)} in all` }); continue }
      const to = join(dir, rel), most = Math.min(RESULT_LIMITS.file, RESULT_LIMITS.total - total)
      await mkdir(dirname(to), { recursive: true })
      let copy = await copyInside(f.abs, root, to, most)
      if (copy && !copy.steady) { await new Promise(r => setTimeout(r, o.settle ?? 1500)); copy = await copyInside(f.abs, root, to, most) }
      if (!copy?.steady) {
        await rm(to, { force: true })
        if (copy) left.push({ path: rel, why: "it was being written while it was copied" })
        continue
      }
      kept.push({ path: rel, bytes: copy.bytes }); total += copy.bytes
    }
    await mkdir(into, { recursive: true })
    await writeFile(join(into, RESULTS_FILE), JSON.stringify({
      directory: cwd, at: new Date(now).toISOString(), recent: `files that are not code, changed in the ${CODE_LIMITS.recent / 60_000} minutes before`,
      files: kept, left, limits: { file: RESULT_LIMITS.file, total: RESULT_LIMITS.total, files: RESULT_LIMITS.files, bests: RESULT_LIMITS.keep },
    }, null, 2) + "\n")
    await dropOldResults(dirname(into))
    return { files: kept.length, bytes: total, left: left.length }
  } catch (err) {
    return { ...none, failed: (err as Error).message }
  }
}

// ── watching ─────────────────────────────────────────────────────────────

const busy = (r: SessionRecord) => r.status === "working" || r.status === "waiting"
/** A conversation's turn: how many messages have started a turn in it, those of another application's history it continues too. */
export const turnsOf = (s: Pick<LiveSession, "items" | "history">) => (s.history ?? []).filter(i => i.kind === "user").length + s.items.filter(i => i.kind === "user").length
interface Turn { cwd: string; turn: number; since: number }
interface DirState {
  lookedAt?: number
  stat?: string
  starting: Set<string>
  startTimer?: ReturnType<typeof setTimeout>
  /** Rows found gone or moved, waiting for a second look before it is said, with who was working when they were found. */
  pending?: { sig: string; at: number; by: Writer[]; here: string[] }
  confirmTimer?: ReturnType<typeof setTimeout>
}
const statOf = (file: string) => { try { const st = statSync(file); return `${st.ino}:${st.size}:${st.mtimeMs}` } catch { return "none" } }

/**
 * Watches the score files of the directories where this process runs a turn. At a turn's start the file is looked at
 * once (what is new then was written between turns), every two seconds after while it runs its size and time are
 * compared, and at a turn's end it is looked at again. Only the turns this process runs: a turn another Rogue Scientist runs
 * is watched by that one, and both write to one ledger.
 */
export class RowWatch {
  /** A row became the best and its code is saved. `here`: this process's conversations working in the directory then. */
  onBest?: (best: Best, code: CodeSaved, here: string[], cwd: string) => void
  /** Rows vanished or changed. `by`: who was working when that was found. */
  onCut?: (cut: Cut, by: Writer[], here: string[], cwd: string) => void
  /** Rows that were gone came back as they were. */
  onBack?: (back: number[], here: string[], cwd: string) => void
  private turns = new Map<string, Turn>()
  private ended = new Map<string, Turn>()
  private dirs = new Map<string, DirState>()
  private timer?: ReturnType<typeof setInterval>
  private saving = new Set<Promise<void>>()
  private disposed = false
  private off: () => void
  constructor(private lab: Lab, private every = WATCH_EVERY) {
    // a turn begins and ends with a change of a conversation's state, which the store's listeners hear at once
    this.off = lab.bus.subscribe("sessions", () => this.changed())
    lab.onTurnEnd.push((s, _end) => this.turnEnded(s))
  }

  private dir(cwd: string): DirState {
    let d = this.dirs.get(cwd)
    if (!d) this.dirs.set(cwd, (d = { starting: new Set() }))
    return d
  }
  private changed() {
    if (this.disposed) return
    const now = Date.now(), working = new Map<string, LiveSession>()
    for (const s of this.lab.activeSessions()) if (busy(s.record) && !s.elsewhere) working.set(s.record.id, s)
    for (const [id, t] of this.turns) if (!working.has(id)) { this.turns.delete(id); this.ended.set(id, t) }
    for (const [id, s] of working) {
      if (this.turns.has(id)) continue
      // the message that starts the turn is in the conversation by now: the turn's number is how many there are
      const t = { cwd: s.record.cwd, turn: turnsOf(s), since: now }
      this.turns.set(id, t)
      const d = this.dir(t.cwd)
      d.starting.add(id)
      d.startTimer ??= setTimeout(() => { d.startTimer = undefined; const started = new Set(d.starting); d.starting.clear(); this.look(t.cwd, { started }) }, 0)
    }
    if (this.turns.size && !this.timer) { this.timer = setInterval(() => this.poll(), this.every); this.timer.unref?.() }
    else if (!this.turns.size && this.timer) { clearInterval(this.timer); this.timer = undefined }
  }
  private poll() {
    for (const cwd of new Set([...this.turns.values()].map(t => t.cwd))) if (statOf(join(cwd, SCORE_FILE)) !== this.dir(cwd).stat) this.look(cwd, {})
  }
  private turnEnded(s: LiveSession) {
    const id = s.record.id
    // the turn that ended; a message queued behind it may have started the next one already
    const t = this.ended.get(id) ?? { cwd: s.record.cwd, turn: Math.max(1, turnsOf(s) - (busy(s.record) ? 1 : 0)), since: 0 }
    this.ended.delete(id) // said once: a later turn's end is not taken for this one
    if (this.disposed) return
    this.look(t.cwd, { ended: { id, turn: t.turn } })
  }

  /** The conversations working in a directory, for a look after `prev`: a turn that began after the last look wrote nothing found by it. */
  private writers(cwd: string, prev: number | undefined, o: { started?: Set<string>; ended?: { id: string; turn: number } }): Writer[] {
    const out: Writer[] = []
    if (o.ended) { const w = this.writer(o.ended.id, o.ended.turn); if (w) out.push(w) }
    // what this process finds the first time it looks was written before it looked, by nothing it knows of
    if (prev === undefined) return out
    for (const [id, t] of this.turns) if (t.cwd === cwd && t.since <= prev && !o.started?.has(id) && id !== o.ended?.id) { const w = this.writer(id, t.turn); if (w) out.push(w) }
    // and the turns another Rogue Scientist on this home runs here
    try {
      const store = this.lab.store
      for (const r of store.running()) {
        if (r.cwd !== cwd || !r.owner || r.owner === store.owner || !store.live(r.owner)) continue
        const n = (store.db.query("SELECT COUNT(*) n FROM items WHERE session_id = ? AND kind = 'user'").get(r.id) as { n: number } | null)?.n
        out.push(this.writerOf(r, n || undefined))
      }
    } catch { /* the store cannot be read now: what this process runs is what is known */ }
    return out
  }
  private writer(id: string, turn: number): Writer | undefined {
    const s = this.lab.session(id)
    return s ? this.writerOf(s.record, turn) : undefined
  }
  private writerOf(r: SessionRecord, turn?: number): Writer {
    let lead: { id: string; title: string } | undefined
    if (r.parentId) { try { const p = this.lab.store.session(r.parentId); if (p) lead = { id: p.id, title: p.title } } catch { /* named without it */ } }
    return { id: r.id, title: r.title, agent: this.lab.providers.get(r.provider)?.name ?? r.provider, ...(turn ? { turn } : {}), ...(lead ? { lead } : {}) }
  }
  /** This process's conversations in the directory that hear what is found: those working there, and the one whose turn just ended. */
  private hereIn(cwd: string, ended?: string): string[] {
    const ids = [...this.turns].filter(([, t]) => t.cwd === cwd).map(([id]) => id)
    if (ended && !ids.includes(ended)) ids.unshift(ended)
    return ids
  }

  private look(cwd: string, o: { started?: Set<string>; ended?: { id: string; turn: number }; confirm?: DirState["pending"] }) {
    const d = this.dir(cwd), now = Date.now(), prev = d.lookedAt
    d.lookedAt = now
    d.stat = statOf(join(cwd, SCORE_FILE))
    const here = o.confirm?.here ?? this.hereIn(cwd, o.ended?.id)
    let by: Writer[] | undefined
    const who = () => (by ??= o.confirm?.by ?? this.writers(cwd, prev, o))
    let r: Recorded
    try { r = record(cwd, { now, by: who, confirmed: d.pending && now - d.pending.at >= 400 ? d.pending.sig : undefined }, this.lab.store) }
    catch { return } // the home cannot be written now: looked at again at the next change
    if (r.kind === "unsure") {
      if (this.disposed) return
      if (d.pending?.sig !== r.sig) d.pending = { sig: r.sig, at: now, by: who(), here }
      d.confirmTimer ??= setTimeout(() => { d.confirmTimer = undefined; if (d.pending && !this.disposed) this.look(cwd, { confirm: d.pending }) }, 500)
      return
    }
    d.pending = undefined
    if (r.kind === "news") this.tell(r.news, here)
  }
  private tell(news: News, here: string[]) {
    const { cwd, cut, best } = news
    if (cut) this.onCut?.(cut, news.by, here, cwd) // moved away or removed: either way the rows are to go back
    else if (news.back.length) this.onBack?.(news.back, here, cwd)
    if (!best?.folder) return
    const folder = best.folder
    const saving = (async () => {
      // the code and what it wrote, at once: both are what they were for this row only until the agent writes again
      const into = join(resultsDir(cwd), folder)
      const [saved, results] = await Promise.all([
        saveCode(cwd, into, { now: news.at, before: lastCode(cwd), row: { n: best.n, first: best.first, score: best.score, text: best.text, by: best.by } }),
        saveResults(cwd, into, { now: news.at }),
      ])
      const code: CodeSaved = results.files || results.left || results.failed ? { ...saved, results } : saved
      try { noteCode(cwd, best.first, best.hash, code, this.lab.store) } catch { /* the folder holds it all the same */ }
      this.onBest?.(best, code, here, cwd)
    })().catch(() => { /* said nowhere: a later best is saved again */ })
    this.saving.add(saving)
    void saving.finally(() => this.saving.delete(saving))
  }

  /** At the way out: one more look where turns run, so that rows written just before are recorded, and the code being saved is waited for a while. */
  async dispose() {
    if (this.disposed) return
    // first: what the last looks find is recorded, and nothing is left waiting for a second look that will not come
    this.disposed = true
    this.off()
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    for (const d of this.dirs.values()) { clearTimeout(d.startTimer); clearTimeout(d.confirmTimer); d.startTimer = d.confirmTimer = undefined }
    for (const cwd of new Set([...this.turns.values()].map(t => t.cwd))) this.look(cwd, {})
    if (this.saving.size) await Promise.race([Promise.allSettled([...this.saving]), new Promise(r => setTimeout(r, 5000).unref?.())])
  }
}
