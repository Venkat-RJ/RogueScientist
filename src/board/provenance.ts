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
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs"
import { createHash } from "node:crypto"
import { basename, join } from "node:path"
import type { Store } from "../store/db"
import { rogueScientistHome } from "../store/paths"
import { SCORE_FILE } from "../core/name"
import { beats, bestSteps, noiseOf } from "./score"
import { parseRow } from "./feed"
import { readScoreFile } from "./judge"
import { rowHash } from "./row-identity"
import { stamp } from "./provenance-text"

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

export const digest = (text: string) => createHash("sha256").update(text).digest("hex")
export const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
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
export function lastCode(cwd: string): CodeSaved | undefined {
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
export function seenTimes(cwd: string, o: { watched?: boolean } = {}): Map<number, number> {
  const out = new Map<number, number>()
  let l: Ledger
  try { l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE)) } catch { return out }
  // `watched`: only the rows that came while Rogue Scientist watched. A row that was there when it first looked was
  // written before, at a time it never saw: where tries are placed in time, every such row at the moment of that
  // look stood all its steps to the best in one minute (the Analytics page, 2026-12-17)
  let first = Infinity
  if (o.watched) for (const e of l.entries.values()) if (e.at > 0 && e.at < first) first = e.at
  l.view.forEach((v, i) => { const e = l.entries.get(keyOf(v.o, v.h)); if (e && e.at > 0 && !(o.watched && e.at === first)) out.set(i + 1, e.at) })
  return out
}
/**
 * The conversations that were working in the directory when each row of the file as it is now was first seen, by
 * the row's number: who may have written it. A row the ledger does not know, or that was there when Rogue
 * Scientist first looked, is left out, since nobody can say who wrote it.
 */
export function rowWriters(cwd: string): Map<number, string[]> {
  const out = new Map<number, string[]>()
  let l: Ledger
  try { l = ledgerAt(join(resultsDir(cwd), LEDGER_FILE)) } catch { return out }
  l.view.forEach((v, i) => { const e = l.entries.get(keyOf(v.o, v.h)); if (e?.by.length) out.set(i + 1, e.by.map(([id]) => id)) })
  return out
}

