/**
 * The judge: a command of the person's that measures a score, run by Rogue Scientist and not by the agent. An agent writes
 * its own scores to the score file, and a person who was not watching has only its word for them. With a judge set
 * for a directory, Rogue Scientist takes the best row of the score file, runs the command on what that row names, reads the
 * number the command prints, and says whether it is the number in the row.
 *
 * The command is the person's (it is kept in the Rogue Scientist home, where an agent's work does not go), and only its
 * blanks are filled from the row: `python3 judge.py {model}` takes what the best row holds in "model". It is run
 * without a shell, each word an argument of its own, so nothing a row holds can become a second command. What the
 * command runs may well be the agent's code, and it runs outside whatever box the agent works in: so it runs by
 * itself only for a conversation whose agent is already allowed everything, and otherwise when the person asks.
 *
 * A row the judge disproved no longer counts as the best, wherever the score is read: the rows are kept beside the
 * judges (`disproved.json`), and the best row after it is the one judged next. The agent is told to take the row back
 * in the file itself, with a row of the form {"retracts": N, "note": "why"}.
 */
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { StringDecoder } from "node:string_decoder"
import { isAbsolute, join, relative } from "node:path"
import { rogueScientistHome } from "../store/paths"
import { SCORE_FILE } from "../core/name"
import { readScore, type ScoreRead, type ScoreRow } from "./score"
import { precise } from "../core/format"
import { toolEnv } from "../core/process"
import { sandboxed } from "../core/sandbox"
import { FEED_LIMITS, parseRow, type Disproved } from "./feed"
import { rowHash } from "./row-identity"
import { currentDigest } from "../research/verification-status"

export const JUDGE_OPENING = "Rogue Scientist ran the judge"
export interface JudgeSetting { command: string; setAt: number }
const judgesPath = () => join(rogueScientistHome(), "judges.json")
export function readJudges(): Record<string, JudgeSetting> {
  try { const o = JSON.parse(readFileSync(judgesPath(), "utf8")); return o && typeof o === "object" && !Array.isArray(o) ? o : {} } catch { return {} }
}
export const judgeFor = (cwd: string): JudgeSetting | undefined => { const j = readJudges()[cwd]; return j && typeof j.command === "string" && j.command.trim() ? j : undefined }
/** Set the judge of a directory, or take it away with an empty command. Returns why it was refused, when it was. */
export function setJudge(cwd: string, command: string, now = Date.now()): string | undefined {
  const all = readJudges(), text = command.trim(), was = all[cwd]?.command
  if (text) { const words = splitCommand(text); if ("error" in words) return words.error; all[cwd] = { command: text, setAt: now } } else delete all[cwd]
  try { writeFileSync(judgesPath(), JSON.stringify(all, null, 2) + "\n") } catch (err) { return `The judge could not be saved: ${(err as Error).message}` }
  // what a judge disproved is its verdict: another command, or none, judges the rows afresh
  if (was !== (text || undefined)) { keepDisproved(cwd, []); judged.delete(cwd) }
  return undefined
}

const disprovedPath = () => join(rogueScientistHome(), "disproved.json")
function readDisproved(): Record<string, unknown> {
  try { const o = JSON.parse(readFileSync(disprovedPath(), "utf8")); return o && typeof o === "object" && !Array.isArray(o) ? o : {} } catch { return {} }
}
/** The rows of a directory's score file that its judge disproved: it printed another number than the row says. */
export function disprovedIn(cwd: string): Disproved[] {
  const all = readDisproved(), list = Object.hasOwn(all, cwd) ? all[cwd] : undefined
  // A verdict from before row hashes were kept cannot identify the attempt it judged.
  return Array.isArray(list) ? list.filter((d): d is Disproved => !!d && Number.isInteger(d.n) && typeof d.score === "number" && typeof d.hash === "string") : []
}
function keepDisproved(cwd: string, list: Disproved[]) {
  const all = readDisproved()
  if (!list.length && !Object.hasOwn(all, cwd)) return
  if (list.length) all[cwd] = list; else delete all[cwd]
  // when this cannot be written, the verdict is still said in the conversation; only the board counts the row again
  try { writeFileSync(disprovedPath(), JSON.stringify(all, null, 2) + "\n") } catch { /* see above */ }
}

/** A command as its words: split at spaces, with '...' and "..." holding a word together. Nothing else of a shell is understood, and what looks like it is refused. */
export function splitCommand(command: string): { words: string[] } | { error: string } {
  const words: string[] = []
  let word = "", quote = "", open = false
  for (const ch of command.trim()) {
    if (quote) { if (ch === quote) quote = ""; else word += ch; continue }
    if (ch === "'" || ch === '"') { quote = ch; open = true; continue }
    if (/\s/.test(ch)) { if (word || open) words.push(word); word = ""; open = false; continue }
    if ("|&;<>`$()\\".includes(ch)) return { error: `The judge is one command with its arguments, run without a shell: "${ch}" cannot be used in it. Put anything more into a script and name the script.` }
    word += ch
  }
  if (quote) return { error: "A quote in the command is not closed." }
  if (word || open) words.push(word)
  return words.length ? { words } : { error: "There is no command." }
}

/** What is kept of a score file between two readings: its rows as they were read, up to the end of its last whole line. */
interface Held {
  ino: number; size: number; mtime: number; ctime: number
  /** Where the last whole line read ends, and how many rows of the file stand before it. */
  offset: number; n: number
  rows: Array<{ n: number; row: Record<string, unknown> }>
  /** The last bytes before `offset`: they are looked at again before reading on, since a file written anew is read anew. */
  edge: Buffer
  /** What stands after the last whole line: a line still being written, or a last line with no line break. */
  rest: string
  /** The reading made of these rows, and the disproofs it was made with. */
  read?: ScoreRead; key?: string
}
const held = new Map<string, Held>()
/** How many score files are kept at once (a directory's own, and those it holds of earlier work), and how many bytes are looked at again. */
const HELD_FILES = 4, EDGE = 64

/**
 * The rows of a score file, read once and then only where the file grew. Every part of Rogue Scientist reads the score file,
 * several of them every few seconds, and each reading took the whole file and every row of it anew: 34 MB and 72,000
 * rows at the end of a live run of 19 hours (2026-12-09). Null when there is no such file, undefined when it cannot
 * be read here or is larger than is read (FEED_LIMITS.score).
 */
function heldScore(file: string): Held | null | undefined {
  let st: ReturnType<typeof statSync>
  try { st = statSync(file) } catch (err) { held.delete(file); return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined }
  if (!st.isFile() || st.size > FEED_LIMITS.score) { held.delete(file); return undefined }
  let h = held.get(file)
  if (h && h.ino === st.ino && h.size === st.size && h.mtime === st.mtimeMs && h.ctime === st.ctimeMs) return h
  let fd: number | undefined
  try {
    fd = openSync(file, "r")
    // What was read stays read only where the file went on from it: the same file, longer than it was, with the
    // bytes before where reading stopped as they were. Anything else is a file written anew, and is read anew.
    if (h && !(h.ino === st.ino && st.size > h.size && sameEdge(fd, h))) h = undefined
    // the reading made before is left as it was for whoever holds it (it has its own list of the rows), and a new one is made
    if (h) { h.read = undefined; h.key = undefined } else h = { ino: st.ino, size: 0, mtime: 0, ctime: 0, offset: 0, n: 0, rows: [], edge: Buffer.alloc(0), rest: "" }
    const bytes = Buffer.alloc(st.size - h.offset)
    let got = 0
    while (got < bytes.length) { const k = readSync(fd, bytes, got, bytes.length - got, h.offset + got); if (!k) break; got += k }
    const all = bytes.subarray(0, got), end = all.lastIndexOf(10) + 1
    for (const line of end ? all.subarray(0, end).toString("utf8").split("\n") : []) {
      if (!line.trim()) continue
      h.n++
      // a line that cannot be read is not read, and is still a row of the file
      const o = parseRow(line)
      if (o && typeof o === "object" && !Array.isArray(o)) h.rows.push({ n: h.n, row: o as Record<string, unknown> })
    }
    h.rest = all.subarray(end).toString("utf8")
    h.edge = Buffer.from(Buffer.concat([h.edge, all.subarray(Math.max(0, end - EDGE), end)]).subarray(-EDGE))
    h.offset += end; h.size = st.size; h.mtime = st.mtimeMs; h.ctime = st.ctimeMs; h.ino = st.ino
  } catch { held.delete(file); return undefined } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* it was read */ } }
  held.delete(file); held.set(file, h)
  while (held.size > HELD_FILES) held.delete(held.keys().next().value!)
  return h
}
function sameEdge(fd: number, h: Held): boolean {
  const now = Buffer.alloc(h.edge.length)
  return readSync(fd, now, 0, now.length, h.offset - now.length) === now.length && now.equals(h.edge)
}
/** Every row the file holds now: the whole lines, and a last line with no line break when it can be read. */
function* rowsOf(h: Held): Generator<{ n: number; row: Record<string, unknown> }> {
  yield* h.rows
  if (!h.rest.trim()) return
  const o = parseRow(h.rest)
  if (o && typeof o === "object" && !Array.isArray(o)) yield { n: h.n + 1, row: o as Record<string, unknown> }
}

/**
 * A score file of a directory, read the one way every part of Rogue Scientist reads one (readScore in src/board/score.ts):
 * every line that holds something is a row, NaN as Python writes it is a number, a row taken back by a later one
 * and a row the judge disproved do not count. Undefined when there is no such file, or it is too large to read here.
 * The reading is the same one until the file or the judge's verdicts change: nobody who is given it changes it.
 */
export function readScoreFile(cwd: string, name = SCORE_FILE): ScoreRead | undefined {
  // the same limit as the board's: up to it both read the whole file and number its rows alike (FEED_LIMITS.score)
  const h = heldScore(join(cwd, name))
  if (!h) return undefined
  // the judge's verdicts are on the rows of the score file, not of one moved away
  const disproved = name === SCORE_FILE ? disprovedIn(cwd) : [], key = JSON.stringify(disproved)
  if (!h.read || h.key !== key) { h.read = readScore(rowsOf(h), { disproved }); h.key = key }
  return h.read
}
/** How many rows a directory's score file holds, every line written, one that cannot be read too. Null when there is no score file, undefined when it could not be looked at. */
export function scoreLines(cwd: string, name = SCORE_FILE): number | null | undefined {
  const h = heldScore(join(cwd, name))
  return h ? h.n + (h.rest.trim() ? 1 : 0) : h
}
/**
 * What the first `n` rows of a directory's score file say, as one mark: the same for as long as those rows are there
 * as they were written. Undefined where the file has fewer rows or cannot be read. Kept with a goal for the rows
 * that were there when it began (Kept.rows0h): their count alone does not say whether they are still the same rows.
 */
export function scoreMark(cwd: string, n: number, name = SCORE_FILE): string | undefined {
  if (!(n > 0)) return undefined
  let fd: number | undefined
  try {
    fd = openSync(join(cwd, name), "r")
    const hash = createHash("sha256")
    const decoder = new StringDecoder("utf8")
    const buf = Buffer.allocUnsafe(64 * 1024)
    let count = 0, rest = "", offset = 0
    for (;;) {
      const k = readSync(fd, buf, 0, buf.length, offset)
      if (!k) break
      offset += k
      const chunk = rest + decoder.write(buf.subarray(0, k))
      const parts = chunk.split("\n")
      rest = parts.pop() ?? ""
      for (const raw of parts) {
        const line = raw.trim()
        if (!line) continue
        if (count > 0) hash.update("\n")
        hash.update(line)
        if (++count === n) return hash.digest("hex").slice(0, 16)
      }
    }
    const tail = (rest + decoder.end()).trim()
    if (tail) {
      if (count > 0) hash.update("\n")
      hash.update(tail)
      count++
    }
    return count < n ? undefined : hash.digest("hex").slice(0, 16)
  } catch { return undefined } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* closed */ } }
}
/** The best row of a directory's score file: the first that has the best score, of the rows that count. */
export function bestRow(cwd: string): { best: ScoreRow; goal: "min" | "max"; tried: number } | undefined {
  const read = readScoreFile(cwd)
  return read?.goal && read.best ? { best: read.best, goal: read.goal, tried: read.tried } : undefined
}

/** The words of the command with its blanks filled from a row: {model} is what the row holds in "model". */
export function judgeArgv(command: string, row: Record<string, unknown>): { argv: string[] } | { error: string } {
  const split = splitCommand(command)
  if ("error" in split) return split
  const missing: string[] = []
  let invalid: string | undefined
  const argv = split.words.map(w => {
    const wholePlaceholder = /^\{([A-Za-z_][\w.-]*)\}$/.test(w)
    const filled = w.replace(/\{([A-Za-z_][\w.-]*)\}/g, (_m, name: string) => {
      const v = row[name]
      if (typeof v !== "string" && typeof v !== "number") { missing.push(name); return "" }
      const s = String(v)
      if (s.includes("\0")) { invalid ??= `the best row of ${SCORE_FILE} holds a NUL byte in "${name}"`; return "" }
      if (wholePlaceholder && s.startsWith("-") && !Number.isFinite(Number(s))) {
        invalid ??= `the best row of ${SCORE_FILE} holds "${s}" in "${name}", which starts with "-" and cannot fill a standalone argument`
      }
      return s
    })
    return filled
  })
  if (invalid) return { error: invalid }
  if (missing.length) return { error: `the best row of ${SCORE_FILE} has nothing in ${missing.map(m => `"${m}"`).join(", ")}, which the judge's command needs` }
  return { argv }
}

/**
 * The number a judge printed: the last number on its last line, with the text it was written as. A line further up
 * is not searched: a judge that ends in words has given no score, and a time or a count it printed on the way is
 * not one. A judge that measured nan or inf printed that, and it is a number: one no row's score is.
 */
export function numberIn(output: string): { value: number; text: string } | undefined {
  const last = output.split("\n").filter(l => l.trim()).pop()
  const found = last?.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[-+]?\b(?:nan|inf(?:inity)?)\b/gi)
  if (!found) return undefined
  const text = found[found.length - 1]!, word = /^[-+]?(nan|inf)/i.exec(text)
  const value = word ? (word[1]!.toLowerCase() === "nan" ? NaN : text.startsWith("-") ? -Infinity : Infinity) : Number(text)
  return word || Number.isFinite(value) ? { value, text } : undefined
}
/** Whether a judged number is the number of a row: the same to as many decimals as the judge wrote. */
export function sameScore(judged: { value: number; text: string }, claimed: number): boolean {
  if (!Number.isFinite(judged.value)) return false
  if (judged.value === claimed) return true
  const m = judged.text.toLowerCase().match(/^[-+]?\d*\.?(\d*)(?:e([-+]?\d+))?$/)
  const decimals = m ? Math.max(0, m[1]!.length - Number(m[2] ?? 0)) : 0
  return Math.abs(judged.value - claimed) <= 0.5 * Math.pow(10, -decimals) * (1 + 1e-9)
}

/** A file the judge's command was given, as the row names it, and what it held when the judge ran. */
export interface JudgedFile { path: string; sha256: string }
/**
 * The files a judge's command is given for a row: every word of the command that a blank of the row fills and that
 * names a file there, by itself or after an "=" ("--preds={preds}"). Each with what it holds now. A word that names
 * no file is a word (a model's name, a seed), and a folder is not read: what is in it is not bound. Undefined where
 * a file is there and cannot be read, or changed while it was read.
 */
export function judgeFiles(cwd: string, command: string, row: Record<string, unknown>): JudgedFile[] | undefined {
  const split = splitCommand(command), built = judgeArgv(command, row)
  if ("error" in split || "error" in built) return []
  let root: string
  try { root = realpathSync(cwd) } catch { root = cwd }
  const out: JudgedFile[] = [], seen = new Set<string>()
  for (const [i, word] of split.words.entries()) {
    if (!/\{[A-Za-z_][\w.-]*\}/.test(word)) continue
    const said = built.argv[i]!
    for (const path of new Set([said, said.slice(said.lastIndexOf("=") + 1)])) {
      if (!path || seen.has(path)) continue
      const full = isAbsolute(path) ? path : join(cwd, path)
      let file = false
      try { file = statSync(full).isFile() } catch { /* nothing there: a word */ }
      if (!file) continue
      let real: string
      try { real = realpathSync(full) } catch { return undefined }
      const rel = relative(root, real)
      if (rel.startsWith("..") || isAbsolute(rel)) return undefined
      let sha256: string | undefined
      try { sha256 = currentDigest(real) } catch { /* not readable */ }
      if (!sha256) return undefined
      seen.add(path); out.push({ path, sha256 })
    }
  }
  return out
}
/**
 * Whether a verdict still holds for the files it was given: each is there and holds what it held when the judge ran.
 * A verdict of a judge that was given no file holds. An unchanged file is not read again (currentDigest keeps what
 * it read by the file's size and times), so this may be asked wherever a verdict is about to decide something.
 */
export function judgedHolds(cwd: string, j: Pick<Judged, "files">): boolean {
  return (j.files ?? []).every(f => { try { return currentDigest(isAbsolute(f.path) ? f.path : join(cwd, f.path)) === f.sha256 } catch { return false } })
}

export interface Judged {
  at: number; ms: number
  /** Which row was judged and what it claims. */
  n: number; claimed: number; hash: string
  /** What the judge printed, when it ran to its end and printed a number. */
  value?: number; text?: string
  same?: boolean
  /** Why there is no verdict: the command could not be run, ended with a fault, ran too long, or ended in a line without a number. */
  failed?: string
  command: string
  /**
   * The files the command was given for the row, with what each held (judgeFiles): the verdict is of those bytes.
   * A row of 0.94 the judge had confirmed kept its goal reached after the file behind it was replaced by one that
   * scores 0.51 (a review, 2026-12-16). Left out where the command was given no file.
   */
  files?: JudgedFile[]
  /** The last lines of what it printed. */
  tail: string
}
const judgedPath = () => join(rogueScientistHome(), "judged.json")
/**
 * The latest verdict for each directory, for the board to show. Kept in the Rogue Scientist home beside the judges, so a
 * result that was checked is still shown as checked, with the row and the time, when Rogue Scientist is opened again.
 */
class Verdicts extends Map<string, Judged> {
  private from = ""
  /** What the file of this Rogue Scientist home holds, read once for each home. */
  private load() {
    const home = rogueScientistHome()
    if (this.from === home) return
    this.from = home; super.clear()
    try {
      const o = JSON.parse(readFileSync(judgedPath(), "utf8"))
      if (o && typeof o === "object" && !Array.isArray(o)) for (const [cwd, j] of Object.entries(o as Record<string, Judged>)) {
        if (j && typeof j.at === "number" && Number.isInteger(j.n) && typeof j.claimed === "number" && typeof j.hash === "string" && typeof j.command === "string") super.set(cwd, j)
      }
    } catch { /* no verdict was kept */ }
  }
  private keep() { try { writeFileSync(judgedPath(), JSON.stringify(Object.fromEntries(super.entries()), null, 2) + "\n") } catch { /* shown until Rogue Scientist is closed all the same */ } }
  override get(cwd: string) { this.load(); return super.get(cwd) }
  override has(cwd: string) { this.load(); return super.has(cwd) }
  override set(cwd: string, j: Judged) { this.load(); super.set(cwd, j); this.keep(); return this }
  override delete(cwd: string) { this.load(); const had = super.delete(cwd); if (had) this.keep(); return had }
}
export const judged: Map<string, Judged> = new Verdicts()
const running = new Set<string>()
export const judging = (cwd: string) => running.has(cwd)

/**
 * Run the judge of a directory on the best row of its score file, or on the row `of` where one is named and counts:
 * the best that was made here is another row than the best where the best is a result from outside, and it is the
 * one a score the person named is reached by (targetMet in keep.ts). Undefined when there is no judge, no such row,
 * or one is running there already.
 */
export async function runJudge(cwd: string, timeoutMs = 10 * 60_000, of?: number): Promise<Judged | undefined> {
  const setting = judgeFor(cwd)
  const found = of === undefined ? bestRow(cwd)?.best : readScoreFile(cwd)?.rows.find(r => r.n === of && !r.out && Number.isFinite(r.score))
  if (!setting || !found || running.has(cwd)) return undefined
  const { n, score, row } = found
  const hash = rowHash(row)
  const base = { at: Date.now(), n, claimed: score, hash, command: setting.command }
  const done = (j: Judged) => {
    const current = judgeFor(cwd)
    if (current?.setAt !== setting.setAt || current.command !== setting.command) return undefined
    const still = readScoreFile(cwd)?.rows.find(r => r.n === n)
    if (!still || rowHash(still.row) !== hash) return undefined
    if (j.same === false) keepDisproved(cwd, [...disprovedIn(cwd).filter(d => d.n !== n || d.hash !== hash), { n, score, hash, judged: j.text }])
    judged.set(cwd, j)
    return j
  }
  const built = judgeArgv(setting.command, row)
  if ("error" in built) return done({ ...base, ms: 0, failed: built.error, tail: "" })
  running.add(cwd)
  const started = Date.now()
  try {
    // what the files it is given hold, before it runs and after: a verdict is of bytes that stood still meanwhile
    const before = judgeFiles(cwd, setting.command, row)
    if (!before) return done({ ...base, ms: 0, failed: "a file the row names for it could not be read", tail: "" })
    let timedOut = false
    let force: ReturnType<typeof setTimeout> | undefined
    const proc = Bun.spawn(sandboxed(built.argv, [cwd]), { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: toolEnv(), detached: true })
    const kill = (sig: NodeJS.Signals) => {
      if (proc.pid && proc.pid >= 2) { try { process.kill(-proc.pid, sig); return } catch { /* fall back */ } }
      try { proc.kill(sig) } catch { /* gone */ }
    }
    const timer = setTimeout(() => { timedOut = true; kill("SIGTERM"); force = setTimeout(() => kill("SIGKILL"), 2000) }, timeoutMs)
    let out = "", err = "", code = -1
    try {
      ;[out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    } finally {
      clearTimeout(timer)
      if (force) clearTimeout(force)
    }
    const ms = Date.now() - started, tail = (out + (err.trim() ? `\n${err}` : "")).trim().split("\n").slice(-6).join("\n").slice(-600)
    if (timedOut) return done({ ...base, ms, failed: `it was stopped after ${Math.round(timeoutMs / 60_000)} minutes`, tail })
    if (code === 127 && /^env:\s+.*(?:No such file or directory|Permission denied)/i.test(err.trim())) return done({ ...base, ms, failed: `it could not be run: ${err.trim()}`, tail })
    if (code !== 0) return done({ ...base, ms, failed: `it ended with status ${code}`, tail })
    const number = numberIn(out)
    if (!number) return done({ ...base, ms, failed: "its last line holds no number", tail })
    const after = judgeFiles(cwd, setting.command, row)
    if (!after || JSON.stringify(after) !== JSON.stringify(before)) return done({ ...base, ms, failed: "a file the row names for it changed while the judge ran", tail })
    const same = sameScore(number, score)
    return done({ ...base, ms, value: number.value, text: number.text, same, ...(before.length ? { files: before } : {}), tail })
  } catch (err) {
    return done({ ...base, ms: Date.now() - started, failed: `it could not be run: ${(err as Error).message}`, tail: "" })
  } finally { running.delete(cwd) }
}

/** A moment as a clock reads it, with its day when that is not today: a verdict is still shown the day after. */
const clockAt = (ms: number, now = Date.now()) => {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`
  return d.toDateString() === new Date(now).toDateString() ? time : `${time} on ${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]}`
}
/** The verdict in one line, for the board and for the conversation. */
export function judgedLine(j: Judged): string {
  const row = `row ${precise(j.n)}`
  if (j.failed) return `not judged at ${clockAt(j.at)}: ${j.failed}`
  return j.same ? `judged by Rogue Scientist at ${clockAt(j.at)}: ${j.text}, as ${row} says` : `judged by Rogue Scientist at ${clockAt(j.at)}: ${j.text}, where ${row} says ${precise(j.claimed)}`
}
/** What the agent is told when the judge did not confirm its best row: what it printed, and how a wrong row is taken back. */
export function judgeText(j: Judged): string {
  const head = `${JUDGE_OPENING} on the best row of ${SCORE_FILE} (row ${precise(j.n)}, score ${precise(j.claimed)}): ${j.command}`
  const body = j.failed ? `There is no verdict: ${j.failed}.` : `It printed ${j.text}, and the row says ${precise(j.claimed)}. The judge is the measure that counts: Rogue Scientist no longer counts row ${precise(j.n)} as the best, and the best row after it is the one judged next.`
  // the exact form, with the row's own number: told only to append a corrected row, an agent added one beside the wrong
  // one, and the wrong one stayed the best for the judge, the board and the next conversation alike
  return `${head}\n${body}${j.tail ? `\nThe last of what it printed:\n${j.tail}` : ""}\nFind out why (a row that names the wrong file, a score copied wrongly, a model that does not give the same result twice). If the row is wrong, take it back by appending this line to ${SCORE_FILE}, with what was wrong as its note: {"retracts": ${j.n}, "note": "why"}. Never rewrite or remove a row; an attempt measured again is a new row with its own score. Say in one line what it was.`
}
