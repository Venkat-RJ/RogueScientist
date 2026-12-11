/**
 * What a board is drawn from: files a program appends its numbers to while it runs. A board names them
 * (src/ui/kit/blocks.ts); this reads them, and keeps reading as they grow.
 *
 *   - Only files under the conversation's directory are read, and never through a link that leads out of it.
 *   - Reading is all that happens: nothing here writes, runs or sends anything.
 *   - A file is read from where the last look ended, so following a long run costs what was added, not the whole file.
 *   - A line is taken when it is complete. The last line of a file that is still being written waits for its end.
 *   - Everything is bounded: how many files, how much of a large file, how many rows, how long a text.
 *
 * Three forms are read: JSON lines (one object on each line), and CSV and TSV with a header row. One row is one
 * step or trial. Rows keep the order they were written in. A number that is not finite (NaN, Infinity, -Infinity,
 * as Python's json module writes them bare and CSV writers write nan and inf) is kept as that number: a run that
 * diverged says so in exactly those rows.
 *
 * A source with a wildcard names several runs. A run is what the first wildcard stands for: with
 * `runs/STAR/log.jsonl` every directory is a run, and with `scratch/STAR/STAR.tsv` every directory is still one run,
 * made of all its files in the order of their names (STAR being the wildcard character).
 */
import { realpath, stat } from "node:fs/promises"
import { extname, join, sep } from "node:path"
import { rememberRow, rowHash } from "./row-identity"

/** A number may be NaN, Infinity or -Infinity, as the file wrote it: drawn from nowhere, and said in a note. */
export type Cell = number | string
export type Row = Record<string, Cell>
/**
 * The file an experiment's score is written to (src/ui/kit/board.ts says what it is for). It is read whole up to the
 * size the judge reads (FEED_LIMITS.score), so that its rows have the numbers the judge and the agent give them.
 */
export { SCORE_FILE } from "../core/name"
import { SCORE_FILE } from "../core/name"
/** A value at one end of a column: the value, the row of the file it stood in (from 1), and that row. */
export interface Extreme { v: number; at: number; row?: Row }
/**
 * How many of the lowest and of the highest values of a column are kept with their rows. Of a long file the best
 * row may be taken back, or disproved by the judge, after it is no longer held: the next best is then among these.
 */
export const EXTREMES = 16
/**
 * What one column of a run held over everything read, also of the rows no longer held: of a long file only the
 * latest rows stay, and its smallest and largest value, how many numbers it had and where they stopped being finite
 * still count.
 */
export interface ColumnStats {
  /** Rows with a number in it, finite or not. */
  count: number
  /** The smallest and the largest finite value, and the row each first stood in (from 1). */
  min?: number; max?: number; minAt?: number; maxAt?: number
  /** The few lowest and the few highest finite values, the most extreme first and among equal values the earlier row first, each with its row. */
  lows?: Extreme[]; highs?: Extreme[]
  /** Rows whose number is NaN, Infinity or -Infinity: how many, the first of them, how many numbers came before it, and which of the three were written, in the order they came. */
  bad: number; badAt?: number; before?: number; kinds: number[]
  /** The latest number, finite or not, and the row it stood in. */
  last?: number; lastAt?: number
}
export const newStats = (): ColumnStats => ({ count: 0, bad: 0, kinds: [] })
/** A value put among the few kept at one end of a column: `first` says which of two values goes first. */
function rank(list: Extreme[], e: Extreme, first: (a: number, b: number) => boolean) {
  if (list.length >= EXTREMES && !first(e.v, list[list.length - 1]!.v)) return
  let i = list.length
  // an equal value goes after the ones already there: they stood in earlier rows
  while (i > 0 && first(e.v, list[i - 1]!.v)) i--
  list.splice(i, 0, e)
  if (list.length > EXTREMES) list.pop()
}
const lower = (a: number, b: number) => a < b, higher = (a: number, b: number) => a > b
/** One more number of a column, written in row `at` of its file, which is `row`. */
export function tally(s: ColumnStats, v: number, at: number, row?: Row): ColumnStats {
  s.count++; s.last = v; s.lastAt = at
  if (Number.isFinite(v)) {
    if (s.min === undefined || v < s.min) { s.min = v; s.minAt = at }
    if (s.max === undefined || v > s.max) { s.max = v; s.maxAt = at }
    rank((s.lows ??= []), { v, at, row }, lower); rank((s.highs ??= []), { v, at, row }, higher)
    return s
  }
  if (!s.bad) { s.badAt = at; s.before = s.count - 1 }
  s.bad++
  if (!s.kinds.some(k => Object.is(k, v))) s.kinds.push(v)
  return s
}
/** What a later file of a run adds to what the files before it held: its rows are counted on from `offset`. */
function combine(into: ColumnStats, s: ColumnStats, offset: number) {
  if (s.min !== undefined && (into.min === undefined || s.min < into.min)) { into.min = s.min; into.minAt = s.minAt! + offset }
  if (s.max !== undefined && (into.max === undefined || s.max > into.max)) { into.max = s.max; into.maxAt = s.maxAt! + offset }
  for (const e of s.lows ?? []) rank((into.lows ??= []), { ...e, at: e.at + offset }, lower)
  for (const e of s.highs ?? []) rank((into.highs ??= []), { ...e, at: e.at + offset }, higher)
  if (s.bad && !into.bad) { into.badAt = s.badAt! + offset; into.before = into.count + s.before! }
  into.bad += s.bad; into.count += s.count
  for (const k of s.kinds) if (!into.kinds.some(x => Object.is(x, k))) into.kinds.push(k)
  if (s.count) { into.last = s.last; into.lastAt = s.lastAt! + offset }
}
/** The rows of one run, from one file or from several read one after another. */
export interface Table {
  columns: string[]
  rows: Row[]
  /**
   * Which row of its file each row is, from 1: every line that holds something counts, also one that could not be
   * read, and a header does not. Of a run of several files, counted on through them; of a large file read from its
   * later part, counted from its first line, the lines before that part being counted and not read (from where
   * reading began only when they are more than FEED_LIMITS.count bytes). Absent where rows were not read from a file.
   */
  lines?: number[]
  /** What each column held over everything read, the rows no longer held included. Absent where rows were not read from a file. */
  stats?: Map<string, ColumnStats>
  /** The score column after explicit retractions, when it is known over all read rows. */
  unretractedScore?: ColumnStats
  /** Scores at the rows whose contents match a saved judge disproof, including rows that are no longer held. */
  matchedDisproved?: Map<number, number>
  /**
   * The rows that a later row took back with {"retracts": N} or {"retracts": [N, M]}, each with that row's note, over
   * everything read: an earlier row only, and the first row that takes one back says why. Absent where rows were not
   * read from a file; then the rows held say it themselves.
   */
  taken?: Map<number, string>
  /** What each column said last over everything read, a text too: a long file may say which way is better only in its first row. */
  lasts?: Map<string, Cell>
  /** Rows read since the beginning, those no longer held included. */
  total: number
  /** Not all of it is held: a large file is read from its later part, and of very many rows the latest stay. */
  cut: boolean
  /**
   * Of a score file that was cut: every row that holds a score is still held, and only rows without one went. A
   * chart of the score is then of the whole run. In a live run 72,359 rows held 211 scores, research paths had
   * written the others, and the latest 20,000 rows held 9 of them: the chart drew 9 dots (2026-12-09).
   */
  scored?: boolean
  /** When the newest of its files was last written, in milliseconds. */
  mtime: number
  files: number
}
export interface Run {
  name: string; table: Table; /** The files it is read from. */ paths?: string[]
  /** Its first files by name that are not read: a source reads at most FEED_LIMITS.files files, shared among its runs. */
  left?: number
}
/** A picture the work made, as a source of pictures names it: listed, not read. */
export interface PictureFile { rel: string; abs: string; name: string; mtime: number; size: number; /** Its place among all the pictures the source names, by name, from 0. */ index: number }
export interface SourceData {
  runs: Run[]
  /** For a source of pictures: the last files it names by name, oldest first. Its runs are then empty. */
  pictures?: PictureFile[]
  /** Runs that matched and are not read, because there are more than are shown. */
  more: number
  /** Why nothing can be read from this source, when that is so. A file that is not there yet is not an error. */
  error?: string
  /** Saved judge disproofs for the score file (src/board/judge.ts), checked against rows by contents. */
  disproved?: Disproved[]
  /** What one panel's reading of the source left out (panelData in src/ui/kit/board.ts), said under that panel. Not set here. */
  notes?: string[]
  /** A panel that keeps only some rows: which, in words, and how many rows the source held. Not set here. */
  only?: { what: string; of: number }
}
/** A row the judge disproved: which row it is, the score it claims, and what the judge printed instead. */
export interface Disproved { n: number; score: number; hash: string; judged?: string }

/**
 * Of more rows than are held, the earliest go. Of a score file those are the earliest that hold no score, so that
 * every attempt with a score stays, and only where the rows with a score are themselves too many do the earliest of
 * them go as well: `lost` says so. The rows that stay keep their order and the row of the file each is.
 */
export function keepScored(rows: Row[], at: number[], gone: number): { rows: Row[]; at: number[]; lost: boolean } {
  const kept: Row[] = [], where: number[] = []
  let left = gone
  for (let i = 0; i < rows.length; i++) {
    // a row that says the noise of the measure stays as a row with a score does: every best is read against it
    if (left > 0 && typeof rows[i]!.score !== "number" && typeof rows[i]!.noise !== "number") { left--; continue }
    kept.push(rows[i]!); where.push(at[i]!)
  }
  if (left > 0) { kept.splice(0, left); where.splice(0, left) }
  return { rows: kept, at: where, lost: left > 0 }
}

export const FEED_LIMITS = {
  runs: 24, files: 400, matches: 4000,
  /** The runs a source may name when every one of them is a cell of a heat map: twelve values of each of two settings. */
  wide: 144,
  /** The pictures a source of pictures lists, the last by name. */
  pictures: 12,
  /** Of a file larger than this, the first look reads this much from its end. */
  first: 8 * 1024 * 1024,
  /**
   * The score file is read whole up to this size, the most the judge reads (src/board/judge.ts), so that both number
   * its rows alike. It was 32 MB, and a live run passed that after 19 hours and 70,571 rows (2026-12-09): from then
   * on what keeps a goal, the plateau, `roguescientist paths` and `roguescientist lines` read nothing of it, and said "0 attempts".
   */
  score: 256 * 1024 * 1024,
  /** Of a file read from its later part, the lines before it are counted, not read, when there are at most this many bytes of them. */
  count: 256 * 1024 * 1024,
  /** The most that is read of one file in one look. */
  step: 4 * 1024 * 1024,
  rows: 20_000, columns: 64, cell: 200,
  /** How often a pattern is matched against the directory again, in milliseconds. */
  rescan: 3000,
}

/** The files a source of pictures shows: what the terminal's pictures can be made from. */
export const PICTURE_FILE = /\.(png|jpe?g|webp|gif)$/i
type Format = "jsonl" | "csv" | "tsv"
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
const WILD = /[*?]/
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]|[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim().slice(0, FEED_LIMITS.cell)
const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })

/** One line of a CSV file as its cells. A cell in double quotes may hold the separator, and a doubled quote is a quote. */
export function splitDelimited(line: string, by: "," | "\t"): string[] {
  if (by === "\t" || !line.includes('"')) return line.split(by)
  const out: string[] = []
  let cell = "", quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted) { if (ch === '"') { if (line[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch }
    else if (ch === '"' && !cell) quoted = true
    else if (ch === by) { out.push(cell); cell = "" }
    else cell += ch
  }
  out.push(cell)
  return out
}
/** How CSV writers spell a number that is not finite: Python and NumPy write nan and inf, R NaN and Inf, JavaScript NaN and Infinity. */
const ODD_WORDS = new Map<string, number>([["nan", NaN], ["-nan", NaN], ["+nan", NaN], ["inf", Infinity], ["+inf", Infinity], ["infinity", Infinity], ["+infinity", Infinity], ["-inf", -Infinity], ["-infinity", -Infinity]])
const oddWord = (t: string) => ODD_WORDS.get(t.toLowerCase())
/** A cell of a text file as what it is: a number when it is written as one (nan and inf among them), otherwise its text, and nothing when it is empty. */
const cellOf = (raw: string): Cell | undefined => { const t = raw.trim(); if (!t) return undefined; if (NUMBER.test(t)) return Number(t); const odd = oddWord(t); return odd !== undefined ? odd : clean(t) || undefined }
/** A value of a JSON line: numbers as they are, NaN and the infinities among them, texts as they are, yes and no as words, and nothing for what has no single value. */
const valueOf = (v: unknown): Cell | undefined => (typeof v === "number" ? v : typeof v === "string" ? clean(v) || undefined : typeof v === "boolean" ? String(v) : undefined)

/** The bare words of Python's json module, put in as texts that begin with this while a line is read again, and turned back after. */
const MARK = "\u0000"
const BARE = /NaN|-?Infinity/y
const BARE_VALUES = new Map([["NaN", NaN], ["Infinity", Infinity], ["-Infinity", -Infinity]])
/**
 * One JSON line as its value. Python's json module writes NaN, Infinity and -Infinity bare, which JSON.parse refuses:
 * a training run that diverged would lose exactly the rows that say so. A line that is not JSON is read once more
 * with those words, where they stand outside a text, as the numbers they name. Undefined when it is not JSON even then.
 */
export function parseRow(line: string): unknown {
  try { return JSON.parse(line) } catch { /* perhaps the bare words of Python's json module */ }
  let text = "", quoted = false, bare = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted) { text += ch; if (ch === "\\") text += line[++i] ?? ""; else if (ch === '"') quoted = false; continue }
    if (ch === '"') { quoted = true; text += ch; continue }
    BARE.lastIndex = i
    const word = BARE.exec(line)?.[0]
    if (word) { text += `"\\u0000${word}"`; i += word.length - 1; bare = true; continue }
    text += ch
  }
  if (!bare) return undefined
  try { return JSON.parse(text, (_key, v: unknown) => (typeof v === "string" && v.startsWith(MARK) && BARE_VALUES.has(v.slice(1)) ? BARE_VALUES.get(v.slice(1)) : v)) } catch { return undefined }
}

interface FileState {
  rel: string; abs: string; ino: number; size: number; mtime: number; ctime: number; offset: number
  /** The first byte read into rows, skipping most of an oversized file when first seen. */
  start: number
  /** The beginning of a line whose end has not been written yet. */
  carry: string
  decoder: TextDecoder
  format?: Format
  /** The names of the columns of a CSV or TSV file, once its first line has been read. */
  header?: string[]
  /** The first line read is the rest of a line that began before where reading started. */
  skip: boolean
  /** Of a file read from its later part whose earlier lines were counted: whether that line's first part holds something. */
  edge?: boolean
  columns: string[]; rows: Row[]; total: number; cut: boolean
  /** Of a file that was cut: whether every row that holds a score is still held. */
  scored?: boolean
  /** Rows of the file so far, which row each held row is, and what each column held over all of them. */
  line: number; at: number[]; stats: Map<string, ColumnStats>
  /** Rows taken back by later rows, and what each column said last, over all of them. */
  taken: Map<number, string>; lasts: Map<string, Cell>
  unretractedScore?: ColumnStats
  disproofs?: Disproved[]
  matchedDisproved?: Map<number, number>
}
interface Matched { at: number; most?: number; groups: Array<{ name: string; files: string[]; left?: number }>; more: number; error?: string }

/** The runs a pattern names, from the paths that matched it: a run is everything that shares the part up to and including the first wildcard. */
export function groupRuns(pattern: string, paths: string[]): Array<{ name: string; files: string[] }> {
  const parts = pattern.split("/"), k = parts.findIndex(p => WILD.test(p))
  if (k < 0) return paths.length ? [{ name: paths[0]!.split("/").pop()!, files: [paths[0]!] }] : []
  const groups = new Map<string, string[]>()
  for (const p of paths) { const key = p.split("/")[k] ?? p; const list = groups.get(key); if (list) list.push(p); else groups.set(key, [p]) }
  // when the wildcard stands in a file's name, every name ends the same way: the run is the part that differs
  const names = [...groups.keys()], ext = k === parts.length - 1 && names.length > 0 && names.every(n => extname(n) === extname(names[0]!)) ? extname(names[0]!) : ""
  return names.sort(byName).map(name => ({ name: ext ? name.slice(0, -ext.length) || name : name, files: groups.get(name)!.sort(byName) }))
}

/**
 * Which of a source's pictures, in the order of their names, are listed: the last `most`, or with `spread` as many
 * chosen evenly from all of them, the first and the last always among them.
 */
export function pickPictures<T>(all: T[], most: number, spread: boolean): T[] {
  if (all.length <= most) return all
  if (!spread || most < 2) return all.slice(-most)
  return [...new Set(Array.from({ length: most }, (_, k) => Math.round((k * (all.length - 1)) / (most - 1))))].map(i => all[i]!)
}

export class Feed {
  private root: Promise<string> | undefined
  private files = new Map<string, FileState>()
  private matched = new Map<string, Matched>()
  private built = new Map<string, SourceData>()
  private disproofs: Disproved[] = []
  private disproofsKey = "[]"
  private disproofsByRow = new Map<number, Disproved[]>()
  /** The files found changed in the look that is under way: a file two sources name is read once, and both are built again. */
  private fresh = new Set<string>()
  /** Goes up whenever what data() returns has changed. */
  version = 0
  constructor(private cwd: string) {}

  /** What a source holds as of the last look. */
  data(source: string): SourceData { return this.built.get(source) ?? { runs: [], more: 0 } }

  /** Look at every source again. Resolves to whether anything changed. Never throws: what cannot be read is said in the data. */
  async refresh(sources: string[], now = Date.now(), whole: string[] = [], wide: string[] = [], pictures: string[] = [], spread: string[] = [], disproved: Disproved[] = []): Promise<boolean> {
    const key = JSON.stringify(disproved.map(d => JSON.stringify([d.n, d.score, d.hash, d.judged])).sort())
    if (key !== this.disproofsKey) {
      this.disproofsKey = key
      this.disproofs = disproved
      this.disproofsByRow = Map.groupBy(disproved, d => d.n)
    }
    let changed = false
    this.fresh.clear()
    for (const source of [...new Set(sources)]) {
      try { if (await (pictures.includes(source) ? this.lookPictures(source, now, spread.includes(source)) : this.look(source, now, whole.includes(source), wide.includes(source) ? FEED_LIMITS.wide : FEED_LIMITS.runs))) changed = true }
      catch (err) { changed = this.put(source, { runs: [], more: 0, error: `Could not read ${source}: ${(err as Error).message}` }) || changed }
    }
    // a board that was replaced no longer names some sources: what was read for them is let go
    for (const known of [...this.matched.keys()]) if (!sources.includes(known)) { this.matched.delete(known); this.built.delete(known) }
    const wanted = new Set([...this.matched.values()].flatMap(m => m.groups.flatMap(g => g.files)))
    for (const rel of [...this.files.keys()]) if (!wanted.has(rel)) this.files.delete(rel)
    if (changed) this.version++
    return changed
  }

  private put(source: string, data: SourceData): boolean {
    const before = this.built.get(source)
    this.built.set(source, data)
    return JSON.stringify([before?.error, before?.more, before?.runs.length]) !== JSON.stringify([data.error, data.more, data.runs.length])
  }

  private async look(source: string, now: number, whole = false, most: number = FEED_LIMITS.runs): Promise<boolean> {
    let m = this.matched.get(source)
    let changed = false
    if (!m || now - m.at >= FEED_LIMITS.rescan || m.most !== most) {
      const next = await this.match(source, now, most)
      changed = !m || JSON.stringify(m.groups) !== JSON.stringify(next.groups) || m.error !== next.error || m.more !== next.more
      this.matched.set(source, (m = next))
    }
    if (m.error) return this.put(source, { runs: [], more: 0, error: m.error }) || changed
    const root = await this.rootDir()
    const fileChanged = new Set<string>()
    for (const g of m.groups) for (const rel of g.files) { if (await this.read(root, rel, whole)) this.fresh.add(rel); if (this.fresh.has(rel)) fileChanged.add(rel) }
    if (!changed && !fileChanged.size && this.built.has(source)) return false
    const runs: Run[] = m.groups.map((g): Run => ({ name: g.name, table: this.merge(g.files, source === SCORE_FILE), paths: g.files, ...(g.left ? { left: g.left } : {}) })).filter(r => r.table.files > 0)
    const disproofs = source === SCORE_FILE && this.disproofs.length ? { disproved: this.disproofs } : {}
    this.built.set(source, { runs, more: m.more, ...disproofs })
    return true
  }

  /**
   * A source of pictures: which files it names, the last by name, and when each was written. Nothing is read: a
   * picture is opened where it is drawn, and drawn again when it is written anew. A file that is not under the
   * conversation's directory once its links are followed is left out, as a table would be.
   */
  private async lookPictures(source: string, now: number, spread = false): Promise<boolean> {
    let m = this.matched.get(source)
    if (!m || now - m.at >= FEED_LIMITS.rescan || m.most !== -1) {
      const paths: string[] = []
      if (!WILD.test(source)) paths.push(source)
      else { let n = 0; for await (const p of new Bun.Glob(source).scan({ cwd: this.cwd, onlyFiles: true, followSymlinks: false })) { paths.push(p.split(sep).join("/")); if (++n >= FEED_LIMITS.matches) break } }
      this.matched.set(source, (m = { at: now, most: -1, groups: [{ name: source, files: paths.sort(byName) }], more: 0 }))
    }
    const all = m.groups[0]!.files, shown = all.filter(p => PICTURE_FILE.test(p)), root = await this.rootDir()
    const pictures: PictureFile[] = []
    for (const [index, rel] of pickPictures([...shown.entries()], FEED_LIMITS.pictures, spread)) {
      const abs = join(this.cwd, rel)
      try {
        const st = await stat(abs), real = await realpath(abs)
        if (st.isFile() && (real === root || real.startsWith(root + sep))) pictures.push({ rel, abs, name: rel.split("/").pop()!, mtime: st.mtimeMs, size: st.size, index })
      } catch { /* not there (yet, or any more) */ }
    }
    const others = all.length - shown.length
    const error = !shown.length && others ? `None of the ${others === 1 ? "file" : `${others} files`} that ${others === 1 ? "matches" : "match"} ${source} is a picture: PNG, JPEG, WebP and GIF files are shown.` : undefined
    const before = this.built.get(source)
    const next: SourceData = { runs: [], pictures, more: Math.max(0, shown.length - pictures.length), error }
    this.built.set(source, next)
    return JSON.stringify([before?.pictures, before?.more, before?.error]) !== JSON.stringify([next.pictures, next.more, next.error])
  }

  private rootDir(): Promise<string> { return (this.root ??= realpath(this.cwd)) }

  /** The files a source names right now, as runs. */
  private async match(source: string, now: number, most: number = FEED_LIMITS.runs): Promise<Matched> {
    let paths: string[] = []
    if (!WILD.test(source)) paths = [source]
    else {
      let n = 0
      for await (const p of new Bun.Glob(source).scan({ cwd: this.cwd, onlyFiles: true, followSymlinks: false })) { paths.push(p.split(sep).join("/")); if (++n >= FEED_LIMITS.matches) break }
    }
    let groups = groupRuns(source, paths)
    const more = Math.max(0, groups.length - most)
    // of more runs than are shown, the last by name stay: runs are usually numbered as they are started
    groups = groups.slice(-most)
    // the files a source reads are shared among its runs, and of a run with more, the last by name are read: how many
    // were not is kept, so that a chart or a table can say that it does not show a run from its beginning
    const each = Math.max(1, Math.floor(FEED_LIMITS.files / Math.max(1, groups.length)))
    return { at: now, most, groups: groups.map(g => ({ name: g.name, files: g.files.slice(-each), ...(g.files.length > each ? { left: g.files.length - each } : {}) })), more }
  }

  /** Read an append from the last offset, or read a rewritten file from the start. */
  private async read(root: string, rel: string, whole = false): Promise<boolean> {
    const abs = join(this.cwd, rel)
    let st
    try { st = await stat(abs) } catch { return this.files.delete(rel) } // not there (yet, or any more)
    if (!st.isFile()) return this.files.delete(rel)
    let f = this.files.get(rel)
    const touched = !f || st.mtimeMs !== f.mtime || st.ctimeMs !== f.ctime
    // A layout is a snapshot. A history can grow by appends, but a write without growth can change rows already read.
    const restart = !f || f.ino !== st.ino || st.size < f.size || (touched && st.size === f.size) || (whole && (touched || st.size !== f.size))
    if (!f || restart) {
      // a new file, or one that was written anew: where it really is has to be under the conversation's directory
      const real = await realpath(abs)
      if (real !== root && !real.startsWith(root + sep)) { this.files.delete(rel); return false }
      const ext = extname(rel).toLowerCase()
      f = { rel, abs, ino: st.ino, size: 0, mtime: 0, ctime: 0, offset: 0, start: 0, carry: "", decoder: new TextDecoder("utf-8"), skip: false, columns: [], rows: [], total: 0, cut: false, line: 0, at: [], stats: new Map(), taken: new Map(), lasts: new Map(),
        format: ext === ".jsonl" || ext === ".ndjson" ? "jsonl" : ext === ".csv" ? "csv" : ext === ".tsv" ? "tsv" : undefined }
      this.files.set(rel, f)
      // the score file is read as the judge reads it, whole: its best row, its count and its row numbers are then the judge's
      if (st.size > (rel === SCORE_FILE ? FEED_LIMITS.score : FEED_LIMITS.first)) {
        // a large file is read from its later part; the names of its columns are on its first line all the same
        const head = await Bun.file(abs).slice(0, 64 * 1024).text()
        const first = head.split("\n").find(l => l.trim()) ?? ""
        this.sniff(f, first)
        const named = f.format !== "jsonl" && this.heading(f, first)
        f.start = f.offset = st.size - FEED_LIMITS.first; f.skip = true; f.cut = true; f.scored = false
        // the lines before are counted, not read, so that every row read keeps the number it has in its file
        if (f.offset <= FEED_LIMITS.count) await this.countBefore(f, named)
      }
    }
    const disproofsChanged = rel === SCORE_FILE && f.disproofs !== this.disproofs
    if (!restart && st.size === f.offset && !touched && !disproofsChanged) return false
    const before = f.total, taken = f.taken.size
    for (let step = 0; step < 4 && f.offset < st.size; step++) {
      const bytes = await Bun.file(abs).slice(f.offset, Math.min(st.size, f.offset + FEED_LIMITS.step)).arrayBuffer()
      if (!bytes.byteLength) break
      f.offset += bytes.byteLength
      const lines = (f.carry + f.decoder.decode(bytes, { stream: true })).split("\n")
      f.carry = lines.pop() ?? ""
      if (f.skip) {
        // the rest of the line that reading began in the middle of: not read, and still one row of the file when it holds something
        const rest = lines.shift() ?? ""
        if (f.edge !== undefined && (f.edge || rest.trim())) { f.line++; f.total++ }
        f.skip = false
      }
      for (const line of lines) this.take(f, line)
    }
    f.mtime = st.mtimeMs; f.ctime = st.ctimeMs; f.size = st.size
    if (f.rows.length > FEED_LIMITS.rows + 1000) {
      const gone = f.rows.length - FEED_LIMITS.rows
      // of the score file the rows that hold a score stay: there are few of them, and they are the run
      if (rel === SCORE_FILE && f.format === "jsonl" && f.scored !== false) { const kept = keepScored(f.rows, f.at, gone); f.rows = kept.rows; f.at = kept.at; f.scored = !kept.lost }
      else { f.rows.splice(0, gone); f.at.splice(0, gone); f.scored = false }
      f.cut = true
    }
    const needsRetractions = f.taken.size > 0 && (!f.unretractedScore || f.taken.size !== taken)
    const needsDisproofs = rel === SCORE_FILE && this.disproofs.length > 0 && (!f.matchedDisproved || disproofsChanged)
    if (disproofsChanged) { f.disproofs = this.disproofs; f.matchedDisproved = undefined }
    if (f.cut && f.format === "jsonl" && f.stats.has("score") && (needsRetractions || needsDisproofs)) {
      if (!f.start && f.offset <= FEED_LIMITS.score) await this.readScoreExclusions(f, needsRetractions, needsDisproofs)
      else if (needsRetractions) f.unretractedScore = undefined
    }
    return restart || f.total !== before || touched || disproofsChanged
  }

  /** A new exclusion may refer to a row already pruned. Revisit the bytes already seen. */
  private async readScoreExclusions(f: FileState, retractions: boolean, disproofs: boolean) {
    const text = await Bun.file(f.abs).slice(0, f.offset).text()
    const stats = retractions ? newStats() : undefined, matched = disproofs ? new Map<number, number>() : undefined
    let line = 0
    for (let start = 0, end = text.indexOf("\n"); end >= 0; start = end + 1, end = text.indexOf("\n", start)) {
      const raw = text.slice(start, end)
      if (!raw.trim()) continue
      line++
      const count = stats && !f.taken.has(line), check = matched && this.disproofsByRow.has(line)
      if (!count && !check) continue
      const row = parseRow(raw) as Row | undefined
      if (typeof row?.score !== "number") continue
      if (count) tally(stats, row.score, line, row)
      if (check && this.isDisproved(line, row.score, row)) matched.set(line, row.score)
    }
    if (stats) f.unretractedScore = stats
    if (matched) f.matchedDisproved = matched
  }

  private isDisproved(line: number, score: number, row: Record<string, unknown>): boolean {
    return this.disproofsByRow.get(line)?.some(d => d.score === score && d.hash === rowHash(row)) ?? false
  }

  /**
   * The rows of a large file before where reading begins, counted and not read: every line that holds something, in
   * steps, holding nothing but the count. A header of named columns is not a row. What they held is not counted in
   * the columns: only that they are there.
   */
  private async countBefore(f: FileState, header: boolean) {
    let lines = 0, has = false
    for (let at = 0; at < f.offset; at += FEED_LIMITS.step) {
      const bytes = new Uint8Array(await Bun.file(f.abs).slice(at, Math.min(f.offset, at + FEED_LIMITS.step)).arrayBuffer())
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i]!
        if (b === 10) { if (has) lines++; has = false } else if (b !== 32 && b !== 9 && b !== 13) has = true
      }
    }
    f.edge = has
    f.line = f.total = Math.max(0, lines - (header ? 1 : 0))
  }

  /** What form a file without a telling name is in, from its first line. */
  private sniff(f: FileState, line: string) { f.format ??= line.trimStart().startsWith("{") ? "jsonl" : line.includes("\t") ? "tsv" : "csv" }

  /** The first line of a CSV or TSV file: the names of its columns, or already a row when it holds figures only. */
  private heading(f: FileState, line: string): boolean {
    const cells = splitDelimited(line.replace(/\r$/, ""), f.format === "tsv" ? "\t" : ",").slice(0, FEED_LIMITS.columns)
    const named = cells.some(c => c.trim() && !NUMBER.test(c.trim()) && oddWord(c.trim()) === undefined)
    const seen = new Set<string>()
    f.header = cells.map((c, i) => { let name = named ? clean(c) : ""; if (!name || seen.has(name)) name = `column ${i + 1}`; seen.add(name); return name })
    f.columns = [...f.header]
    return named
  }

  private take(f: FileState, raw: string) {
    const line = raw.replace(/\r$/, "")
    if (!line.trim()) return
    this.sniff(f, line)
    const row: Row = {}
    if (f.format === "jsonl") {
      // every line that holds something is a row of the file, one that cannot be read too: the rows keep the numbers
      // the judge and the agent count them by
      f.line++
      const o = parseRow(line)
      if (!o || typeof o !== "object" || Array.isArray(o)) return // not a whole object: left out, like any line that says nothing
      // a row that takes earlier rows back, as readScore reads it (src/ui/kit/board.ts), a list of them too: kept over
      // every row read, so that a long file still knows what was taken back once the rows are no longer held
      const { retracts, note } = o as Record<string, unknown>
      for (const k of Array.isArray(retracts) ? retracts : [retracts]) {
        if (typeof k === "number" && Number.isInteger(k) && k >= 1 && k < f.line && !f.taken.has(k)) f.taken.set(k, typeof note === "string" || typeof note === "number" ? clean(String(note)) : "")
      }
      if (f.rel === SCORE_FILE && typeof (o as Record<string, unknown>).score === "number") rememberRow(row, o as Record<string, unknown>)
      const put = (key: string, v: unknown) => {
        const cell = valueOf(v), name = clean(key)
        if (cell === undefined || !name) return
        if (!f.columns.includes(name)) { if (f.columns.length >= FEED_LIMITS.columns) return; f.columns.push(name) }
        row[name] = cell
      }
      for (const [key, v] of Object.entries(o as Record<string, unknown>)) {
        // one level down is still a figure with a name: {"val": {"acc": 0.9}} is the column "val.acc"
        if (v && typeof v === "object" && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) put(`${key}.${k2}`, v2)
        else put(key, v)
      }
    } else {
      if (!f.header) { if (this.heading(f, line)) return }
      f.line++
      const cells = splitDelimited(line, f.format === "tsv" ? "\t" : ",")
      f.header!.forEach((name, i) => { const cell = cellOf(cells[i] ?? ""); if (cell !== undefined) row[name] = cell })
    }
    if (!Object.keys(row).length) return
    f.rows.push(row); f.at.push(f.line); f.total++
    if (f.unretractedScore && typeof row.score === "number") tally(f.unretractedScore, row.score, f.line, row)
    if (f.matchedDisproved && typeof row.score === "number" && this.isDisproved(f.line, row.score, row)) f.matchedDisproved.set(f.line, row.score)
    // counted as it is read, so that what the rows no longer held said still counts once a long file is cut
    for (const [name, v] of Object.entries(row)) {
      f.lasts.set(name, v)
      if (typeof v === "number") { let s = f.stats.get(name); if (!s) f.stats.set(name, (s = newStats())); tally(s, v, f.line, row) }
    }
  }

  /** The files of one run as one table: their rows one after another, and every column any of them has. */
  private merge(files: string[], scoreFile: boolean): Table {
    const read = files.map(rel => this.files.get(rel)).filter((f): f is FileState => !!f)
    const columns: string[] = []
    for (const f of read) for (const c of f.columns) if (!columns.includes(c) && columns.length < FEED_LIMITS.columns) columns.push(c)
    let rows = read.length === 1 ? read[0]!.rows : read.flatMap(f => f.rows)
    // which row each is, and what each column held: of several files, counted on from where the one before ended
    let lines = read.length === 1 ? read[0]!.at : []
    const stats = read.length === 1 ? read[0]!.stats : new Map<string, ColumnStats>()
    // a row a later row takes back is a row of its own file: of several files, counted on as the rows are
    const taken = read.length === 1 ? read[0]!.taken : new Map<number, string>(), lasts = read.length === 1 ? read[0]!.lasts : new Map<string, Cell>()
    if (read.length > 1) {
      let offset = 0
      for (const f of read) {
        for (const n of f.at) lines.push(n + offset)
        for (const [name, s] of f.stats) { let into = stats.get(name); if (!into) stats.set(name, (into = newStats())); combine(into, s, offset) }
        for (const [k, why] of f.taken) if (!taken.has(k + offset)) taken.set(k + offset, why)
        for (const [name, v] of f.lasts) lasts.set(name, v)
        offset += f.line
      }
    }
    let cut = read.some(f => f.cut)
    let scored = scoreFile && read.length === 1 && read[0]!.format === "jsonl" && read[0]!.scored !== false
    if (rows.length > FEED_LIMITS.rows) {
      if (scored) { const kept = keepScored(rows, lines, rows.length - FEED_LIMITS.rows); rows = kept.rows; lines = kept.at; scored = !kept.lost }
      else { rows = rows.slice(-FEED_LIMITS.rows); lines = lines.slice(-FEED_LIMITS.rows) }
      cut = true
    }
    const unretractedScore = cut && taken.size ? this.mergeUnretractedScore(read) : undefined
    const matchedDisproved = scoreFile ? read[0]?.matchedDisproved : undefined
    return { columns, rows, lines, stats, taken, lasts, unretractedScore, matchedDisproved, total: read.reduce((n, f) => n + f.total, 0), cut, ...(cut && scored ? { scored: true } : {}), mtime: Math.max(0, ...read.map(f => f.mtime)), files: read.length }
  }

  private mergeUnretractedScore(files: FileState[]): ColumnStats | undefined {
    const stats = newStats()
    let offset = 0
    for (const f of files) {
      const original = f.stats.get("score")
      if (original && !f.taken.size) combine(stats, original, offset)
      else if (original && f.unretractedScore) combine(stats, f.unretractedScore, offset)
      else if (original) {
        if (f.cut) return undefined
        for (const [i, row] of f.rows.entries()) {
          const line = f.at[i]!
          if (typeof row.score === "number" && !f.taken.has(line)) tally(stats, row.score, line + offset, row)
        }
      }
      offset += f.line
    }
    return stats
  }
}
