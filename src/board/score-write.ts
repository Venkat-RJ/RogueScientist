/**
 * Atomic, locked, schema-validated appends to a project's score file (roguescientist-score.jsonl).
 * Multiple research paths run side by side; appending through a lockfile prevents interleaved lines,
 * missing trailing newlines, and malformed score/noise/origin/retraction fields.
 */
import { appendFileSync, closeSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeSync } from "node:fs"
import { join } from "node:path"
import { SCORE_FILE } from "../core/name"
import { pathName } from "../core/handoff"

export interface ScoreRowInput {
  score?: number | "nan" | "inf" | "-inf"
  goal?: "min" | "max"
  name?: string
  baseline?: number
  noise?: number
  path?: string
  note?: string
  origin?: "own" | "outside" | "reference"
  source?: string
  breaks?: string
  job?: string
  retracts?: number
  extra?: Record<string, unknown>
}

export interface ScoreAppendResult {
  /** 1-based row number in roguescientist-score.jsonl (counting non-empty lines). */
  n: number
  row: Record<string, unknown>
  file: string
}

const RESERVED = new Set(["score", "goal", "name", "baseline", "noise", "path", "note", "origin", "source", "breaks", "job", "retracts", "time"])

/** Validate and build the row object before locking or writing. */
export function buildScoreRow(input: ScoreRowInput): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  if (input.extra !== undefined) {
    if (!input.extra || typeof input.extra !== "object" || Array.isArray(input.extra)) {
      throw new Error("--extra must be a JSON object.")
    }
    for (const [k, v] of Object.entries(input.extra)) {
      if (RESERVED.has(k)) throw new Error(`Field "${k}" has its own option (--${k}); do not put it in --extra.`)
      row[k] = v
    }
  }
  if (input.retracts !== undefined) {
    if (!Number.isInteger(input.retracts) || input.retracts < 1) throw new Error("--retracts must be a positive whole row number.")
    if (!input.note?.trim()) throw new Error("Retracting a row requires --note with the reason.")
    if (input.score !== undefined) throw new Error("A retraction row cannot also carry --score.")
    row.retracts = input.retracts
  }
  if (input.score !== undefined) {
    if (typeof input.score === "number") {
      if (!Number.isFinite(input.score)) throw new Error('--score must be a finite number, or one of "nan", "inf", "-inf".')
      row.score = input.score
    } else if (input.score === "nan" || input.score === "inf" || input.score === "-inf") {
      row.score = input.score
    } else {
      throw new Error('--score must be a finite number, or one of "nan", "inf", "-inf".')
    }
  }
  if (input.goal !== undefined) {
    if (input.goal !== "min" && input.goal !== "max") throw new Error('--goal must be "min" or "max".')
    row.goal = input.goal
  }
  if (input.name !== undefined) {
    const clean = input.name.trim()
    if (!clean) throw new Error("--name cannot be empty.")
    row.name = clean
  }
  if (input.baseline !== undefined) {
    if (typeof input.baseline !== "number" || !Number.isFinite(input.baseline)) throw new Error("--baseline must be a finite number.")
    row.baseline = input.baseline
  }
  if (input.noise !== undefined) {
    if (typeof input.noise !== "number" || !Number.isFinite(input.noise) || input.noise < 0) throw new Error("--noise must be a finite number >= 0.")
    row.noise = input.noise
  }
  if (input.path !== undefined) {
    const p = pathName(input.path)
    if (!p) throw new Error("--path must contain at least one letter or digit.")
    row.path = p
  }
  if (input.note !== undefined) {
    const clean = input.note.trim()
    if (clean) row.note = clean
  }
  if (input.origin !== undefined) {
    if (input.origin !== "own" && input.origin !== "outside" && input.origin !== "reference") {
      throw new Error('--origin must be "own", "outside", or "reference".')
    }
    if ((input.origin === "outside" || input.origin === "reference") && !input.source?.trim()) {
      throw new Error(`--origin ${input.origin} requires --source naming where the result came from.`)
    }
    if (input.origin !== "own") row.origin = input.origin
  }
  if (input.source !== undefined && input.source.trim()) row.source = input.source.trim()
  if (input.breaks !== undefined && input.breaks.trim()) row.breaks = input.breaks.trim()
  if (input.job !== undefined && input.job.trim()) row.job = input.job.trim()

  if (row.score === undefined && row.retracts === undefined && row.note === undefined && row.noise === undefined) {
    throw new Error("A score row needs --score, --retracts (with --note), --noise, or --note.")
  }
  row.time = new Date().toISOString()
  return row
}

function encodeScoreLine(row: Record<string, unknown>): string {
  // Represent explicit NaN/Infinity strings as bare JSON tokens matching parseRow/Python conventions, or normal JSON.
  if (row.score === "nan" || row.score === "inf" || row.score === "-inf") {
    const token = row.score === "nan" ? "NaN" : row.score === "inf" ? "Infinity" : "-Infinity"
    const sentinel = "__ROGUESCIENTIST_NONFINITE__"
    return JSON.stringify({ ...row, score: sentinel }).replace(`"${sentinel}"`, token)
  }
  return JSON.stringify(row)
}

function pidGone(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 2) return true
  try { process.kill(pid, 0); return false }
  catch (err) { return (err as NodeJS.ErrnoException).code === "ESRCH" }
}

function lockStale(lockPath: string): boolean {
  try {
    const raw = readFileSync(lockPath, "utf8")
    try {
      const parsed = JSON.parse(raw) as { pid?: unknown; at?: unknown }
      if (typeof parsed.pid === "number" && pidGone(parsed.pid)) return true
      if (typeof parsed.at === "number" && Date.now() - parsed.at > 10_000) return true
    } catch { /* partially written */ }
    return Date.now() - statSync(lockPath).mtimeMs > 10_000
  } catch { return false }
}

async function withScoreLock<T>(cwd: string, fn: () => T): Promise<T> {
  const lockPath = join(cwd, ".roguescientist-score.lock")
  const deadline = Date.now() + 5000
  let fd: number | undefined
  for (;;) {
    try {
      fd = openSync(lockPath, "wx", 0o600)
      writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }))
      closeSync(fd)
      fd = undefined
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
      if (lockStale(lockPath)) { try { unlinkSync(lockPath) } catch { /* raced */ }; continue }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${lockPath}.`)
      await Bun.sleep(20)
    }
  }
  try { return fn() }
  finally { try { unlinkSync(lockPath) } catch { /* gone */ } }
}

/** Count existing non-empty lines and detect whether the file needs a leading newline before appending. */
function existingTail(file: string): { rows: number; needsNewline: boolean } {
  let fd: number | undefined
  try {
    const st = statSync(file)
    if (!st.isFile() || st.size === 0) return { rows: 0, needsNewline: false }
    fd = openSync(file, "r")
    const buf = Buffer.allocUnsafe(64 * 1024)
    let offset = 0, rows = 0, lineHasNonSpace = false, lastByte = 10
    for (;;) {
      const k = readSync(fd, buf, 0, buf.length, offset)
      if (!k) break
      offset += k
      for (let i = 0; i < k; i++) {
        const b = buf[i]!
        lastByte = b
        if (b === 10) { if (lineHasNonSpace) rows++; lineHasNonSpace = false }
        else if (b !== 13 && b !== 32 && b !== 9) lineHasNonSpace = true
      }
    }
    if (lineHasNonSpace) rows++
    return { rows, needsNewline: lastByte !== 10 }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { rows: 0, needsNewline: false }
    throw err
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch { /* closed */ }
  }
}

/** Atomically append one validated row to `<cwd>/roguescientist-score.jsonl`. */
export async function appendScoreRow(cwd: string, input: ScoreRowInput): Promise<ScoreAppendResult> {
  const row = buildScoreRow(input)
  const line = encodeScoreLine(row)
  const file = join(cwd, SCORE_FILE)
  const n = await withScoreLock(cwd, () => {
    const before = existingTail(file)
    appendFileSync(file, (before.needsNewline ? "\n" : "") + line + "\n", "utf8")
    return before.rows + 1
  })
  return { n, row, file }
}
