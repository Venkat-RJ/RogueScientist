/**
 * Rogue Scientist UI: a board, from what was read to what is drawn. Pure functions: a panel of a board and the rows read
 * for it (src/board/feed.ts) in, the lines of a chart, the rows of a table or a few figures out. Nothing here
 * reads a file or knows a terminal.
 *
 * Every figure shown is one that stands in a file, or is counted or picked from those: the smallest, the largest,
 * the latest, how many. Nothing is filled in or carried forward. A line of a chart is smoothed only when the board
 * or the person looking asks for it, and the chart then says so; a figure never is. What cannot be drawn yet is
 * said in words.
 */
import type { Item } from "../../core/types"
import { keptFor, keptLast } from "../../core/kept"
import { EXTREMES, SCORE_FILE, newStats, pickPictures, tally, type Cell, type ColumnStats, type Disproved, type Extreme, type PictureFile, type Row, type Run, type SourceData, type Table } from "../../board/feed"
import { rowHash } from "../../board/row-identity"
import { IMAGES_SHOWN, splitBlocks, type Board, type Brief, type Panel, type Where } from "./blocks"
import { span, sparkline, type Metric, type Series } from "./layout"
import { smooth, ticks } from "./raster"

/** The lines one chart can tell apart. */
export const PLOT_LINES = 4
/** A line with more values than this is drawn from the lowest and the highest of each stretch: the picture is the same, and no column has that many dots. */
const PLOT_POINTS = 1200
const TREND = 60

/** NaN, Infinity or -Infinity, written as the file wrote it: a run that diverged says NaN, and not nothing. */
const oddText = (v: number) => (Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity")

/**
 * A figure on a board: whole numbers whole, others to ten significant digits. A search that improves a value in
 * its eighth digit has improved it, and four digits would show two different results as the same number.
 */
export function precise(v: number): string {
  if (!Number.isFinite(v)) return typeof v === "number" ? oddText(v) : ""
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return v.toLocaleString("en-US")
  const abs = Math.abs(v)
  return abs >= 1e12 || abs < 1e-6 ? v.toExponential(6).replace(/\.?0+e/, "e") : String(parseFloat(v.toPrecision(10)))
}

/**
 * Whether score `a` is better than score `b`. Two totals that agree in their first twelve digits are one result: a
 * number holds sixteen, and adding the same thousand terms in another order moves the last few. A run merged the same
 * packings twice, got 22.08151351088036 after 22.08151351088039, and Rogue Scientist called it a new best and saved its code.
 */
export const beats = (a: number, b: number, goal: "min" | "max"): boolean =>
  (goal === "min" ? a < b : a > b) && Math.abs(a - b) > 1e-12 * Math.max(Math.abs(a), Math.abs(b))

/**
 * The noise a row is read against: the one it says itself, and where it says none, the one of its measure
 * (ScoreRead.noise). A checker wrote the noise of each score into its own row, 0.00129 to 0.00168 over nine rows,
 * and with the last one said read as the noise of every row, each row a path appended decided again which of the
 * earlier bests had been gains (a live run of ShareChat, 2026-12-11).
 */
export const noiseOf = (r: { row: Record<string, unknown> }, read: { noise?: number }): number | undefined =>
  typeof r.row.noise === "number" && Number.isFinite(r.row.noise) && r.row.noise >= 0 ? r.row.noise : read.noise
/** Whether score `a` is better than score `b` by more than the `noise` of the measure, where one was said (ScoreRead.noise). */
export const beyond = (a: number, b: number, goal: "min" | "max", noise?: number): boolean =>
  beats(a, b, goal) && !(noise !== undefined && Number.isFinite(noise) && Math.abs(a - b) <= noise)

/**
 * Figures that stand under one another, written so that two that differ never read the same: ten digits to begin
 * with, and more for as long as two different values would be written alike. One of two runs is marked as the
 * better one, and the figures beside the mark have to show why.
 */
export function preciseAll(values: Array<number | undefined>): string[] {
  const write = (v: number, digits: number) => (Number.isInteger(v) || digits <= 10 ? precise(v) : String(parseFloat(v.toPrecision(digits))))
  const known = [...new Set(values.filter((v): v is number => v !== undefined && Number.isFinite(v)))]
  let digits = 10
  while (digits < 17 && new Set(known.map(v => write(v, digits))).size < known.length) digits++
  return values.map(v => (v === undefined ? "" : write(v, digits)))
}

/**
 * Numbers read side by side, written with the same number of decimals: zeros are added, nothing is rounded. Python
 * writes 2.188190 as 2.18819, and beside a baseline of 2.609624 the best read as if it were less exact (Experiment
 * 010). A number written with an exponent is left as it is, and so are numbers worked out to more than six
 * decimals: beside 99.83333333 (599 of 600), 100 written as 100.00000000 was all zeros and no reading (Experiment 011).
 */
export function sameDecimals(texts: string[], values?: Array<number | undefined>): string[] {
  const plain = /^-?[\d,]+(?:\.(\d+))?$/
  const places = Math.max(0, ...texts.map(t => plain.exec(t)?.[1]?.length ?? 0))
  if (places > 6) return texts
  return texts.map((t, i) => {
    const m = plain.exec(t), has = m?.[1]?.length ?? 0
    // zeros after a number that was rounded would claim digits it does not have: 123,457 for 123456.78 stays as it is
    const rounded = values !== undefined && values[i] !== undefined && Number(t.replace(/,/g, "")) !== values[i]
    return !m || has === places || rounded ? t : `${t}${has ? "" : "."}${"0".repeat(places - has)}`
  })
}

/**
 * A column of a table read down to see which run is ahead: short, as a legend is, more digits only where two runs
 * would read alike, and every exact number with as many decimals as the rest. 99.83333333 down a column of 16 runs
 * was all threes; 99.833 beside 100.000 reads at once (Experiment 012). The exact values are in the figures and the files.
 */
export function columnAll(values: Array<number | undefined>, least = 5): string[] {
  const known = [...new Set(values.filter((v): v is number => v !== undefined && Number.isFinite(v)))]
  // a column of small settings that reaches below a thousandth is written with exponents: 0.0000082566 beside
  // 0.0010383 was a row of zeros to count (Experiment 014)
  const parts = known.filter(v => v !== 0 && !Number.isInteger(v)).map(Math.abs)
  const sci = parts.length > 0 && parts.every(v => v < 1) && Math.min(...parts) < 1e-3
  const exp = (v: number, d: number) => v.toExponential(d - 1).replace(/\.?0+e/, "e").replace("e+", "e")
  const write = (v: number, d: number) => (Number.isInteger(v) ? precise(v) : sci ? exp(v, d) : Math.abs(v) >= 10 ** d ? Math.round(v).toLocaleString("en-US") : Math.abs(v) < 1e-6 ? exp(v, d) : String(parseFloat(v.toPrecision(d))))
  let d = least
  while (d < 17 && new Set(known.map(v => Number(write(v, d).replace(/,/g, "")))).size < known.length) d++
  const texts = values.map(v => (v === undefined ? "" : !Number.isFinite(v) ? oddText(v) : write(v, d)))
  const plain = /^-?[\d,]+(?:\.(\d+))?$/
  const places = Math.max(0, ...texts.map(t => plain.exec(t)?.[1]?.length ?? 0))
  if (places > 6) return texts
  return texts.map((t, i) => {
    const v = values[i], m = plain.exec(t)
    if (v === undefined || !m) return t
    const has = m[1]?.length ?? 0
    // zeros up to the column's decimals, and a rounded number only the zeros it was rounded to: 0.915 for 0.9150012
    // is 0.91500 beside 0.67851, 123,457 stays as it is, and 98.69999999999999 is 98.7 beside 99.0, not 98.700 (Experiment 014)
    const room = Number(t.replace(/,/g, "")) === v ? places : Math.max(0, d - 1 - Math.floor(Math.log10(Math.abs(v))))
    const to = Math.min(places, room)
    return to > has ? `${t}${has ? "" : "."}${"0".repeat(to - has)}` : t
  })
}

/**
 * Numbers to be read at a glance, as a legend is: `least` significant digits, more only where two would otherwise
 * read alike. What is exact is elsewhere, in the figures and in what the agent is told; a loss written as
 * 0.0008183255515 beside its line was all digits and no reading (Experiment 009).
 */
export function shortAll(values: Array<number | undefined>, least = 5): string[] {
  const write = (v: number, d: number) => (Number.isInteger(v) ? precise(v) : Math.abs(v) >= 10 ** d ? Math.round(v).toLocaleString("en-US") : Math.abs(v) < 1e-6 ? v.toExponential(d - 1).replace(/\.?0+e/, "e") : String(parseFloat(v.toPrecision(d))))
  const known = [...new Set(values.filter((v): v is number => v !== undefined && Number.isFinite(v)))]
  let d = least
  while (d < 17 && new Set(known.map(v => write(v, d))).size < known.length) d++
  return values.map(v => (v === undefined ? "" : !Number.isFinite(v) ? oddText(v) : write(v, d)))
}

/**
 * Every finite number a column holds, in the order the rows were written. A row without one there is passed over:
 * NaN and the infinities are not drawn, and are said in a note on the panel instead (oddNotes).
 */
export const numbers = (t: Table, column: string): number[] => { const out: number[] = []; for (const r of t.rows) { const v = r[column]; if (typeof v === "number" && Number.isFinite(v)) out.push(v) } return out }
/** Which row of its file each held row is, from 1: as the feed counted them, or by their place among the rows read. */
export const linesOf = (t: Table): number[] => t.lines ?? t.rows.map((_, i) => t.total - t.rows.length + i + 1)
/** The rows of a run with the row of the file each is. */
export const rowsOf = (t: Table): Array<{ n: number; row: Row }> => { const at = linesOf(t); return t.rows.map((row, i) => ({ n: at[i]!, row })) }
/**
 * What a column held over everything read of a run: as the feed counted it while reading, the rows a long file no
 * longer holds included, or counted from the rows there are.
 */
export function statsOf(t: Table, column: string): ColumnStats {
  if (t.stats) return t.stats.get(column) ?? newStats()
  const s = newStats(), at = linesOf(t)
  t.rows.forEach((r, i) => { const v = r[column]; if (typeof v === "number") tally(s, v, at[i]!, r) })
  return s
}
/**
 * Whether numbers are times, and of what: seconds since 1970 (1000 to make them thousandths), thousandths of a second
 * since 1970 (1), or neither (0). Read the same way along the bottom of a chart and wherever a row is named by them.
 */
const timeUnit = (xs: Array<Cell | undefined>): number => (!xs.length ? 0 : xs.every(v => typeof v === "number" && v >= 1e9 && v < 1e11) ? 1000 : xs.every(v => typeof v === "number" && v >= 1e12 && v < 1e14) ? 1 : 0)
/** Columns whose name says they count steps: where a row stands, said the way the person reads it. */
const STEP_COLUMNS = ["step", "epoch", "iteration", "iter", "trial", "round"]
/**
 * Where row `n` of a run stands: by the column `by` names, by a column that counts steps when `by` is not given, or
 * by its row of the file when it is null or the row says nothing there. A time is a clock, as it is along the bottom
 * of a chart: "from 10:02:00" and not "from time 1,764,928,920".
 */
function whereIs(t: Table, n: number, by?: string | null): string {
  const i = linesOf(t).indexOf(n), row = i >= 0 ? t.rows[i] : undefined
  const column = by === null ? undefined : by ?? t.columns.find(c => STEP_COLUMNS.includes(c.toLowerCase()))
  const v = row && column ? row[column] : undefined
  if (typeof v === "number" && Number.isFinite(v)) { const unit = timeUnit(numbers(t, column!)); return unit ? clock(v * unit, 0) : `${column} ${precise(v)}` }
  if (typeof v === "string") { const at = placeOf(v); return at !== undefined ? clock(at, 0) : `${column} ${v}` }
  return `row ${precise(n)}`
}
/**
 * What a source holds in these columns that is not a finite number, one note for each run (three at most, then how
 * many more): which column, from which step or row, and in how many rows. A run that diverged writes NaN or
 * Infinity, and drawn from its finite values alone it would look as if it had stopped on its last good value.
 * `by` names the column that says where a row stands (null: by its row of the file).
 */
export function oddNotes(data: SourceData, columns: string[], by?: string | null): string[] {
  const out: string[] = []
  for (const column of [...new Set(columns)]) {
    const found = data.runs.flatMap(r => { const s = statsOf(r.table, column); return s.bad ? [{ r, s }] : [] })
    for (const { r, s } of found.slice(0, 3)) {
      const kinds = s.kinds.length ? s.kinds.map(oddText).join(" or ") : "non-finite", rows = `${precise(s.bad)} ${s.bad === 1 ? "row" : "rows"}`
      const where = s.badAt === undefined ? undefined : whereIs(r.table, s.badAt, by)
      // every number from the first bad one to the last is bad: it diverged there and never came back
      const ended = s.last !== undefined && !Number.isFinite(s.last), stretch = s.before !== undefined && s.bad === s.count - s.before
      const text = !where ? `${column} is ${kinds} in ${rows}` : ended && stretch ? `${column} is ${kinds} from ${where}, ${rows}` : s.bad === 1 ? `${column} is ${kinds} in 1 row, at ${where}` : `${column} is ${kinds} in ${rows}, the first at ${where}${ended ? ", and in the last row" : ""}`
      out.push(data.runs.length > 1 ? `${r.name}: ${text}` : text)
    }
    if (found.length > 3) out.push(`${found.length - 3} more runs have a ${column} that is NaN or infinite`)
  }
  return out
}
/**
 * What was not read of a source, or left out of it for one panel: the first files of runs made of more files than a
 * source reads, and what the panel's own reading of the rows left out (panelData). A chart of a run that does not
 * begin where the run began would otherwise be taken for the whole run.
 */
export function readNotes(data: SourceData): string[] {
  const out: string[] = []
  const short = data.runs.filter(r => r.left), files = short.reduce((n, r) => n + r.left!, 0)
  if (files) out.push(`the first ${files === 1 ? "file" : `${precise(files)} files`} of ${short.length === 1 ? (data.runs.length === 1 ? "the run" : `the run ${short[0]!.name}`) : `${precise(short.length)} runs`} ${files === 1 ? "is" : "are"} not read: a run is read from its last files by name`)
  return [...out, ...(data.notes ?? [])]
}
/** What a column last said. */
export const latest = (t: Table, column: string) => { for (let i = t.rows.length - 1; i >= 0; i--) { const v = t.rows[i]![column]; if (v !== undefined) return v } return undefined }
/** At each row, the best value up to there. */
export function bestSoFar(values: number[], goal: "min" | "max"): number[] {
  const out: number[] = []
  let best: number | undefined
  for (const v of values) { if (best === undefined || beats(v, best, goal)) best = v; out.push(best) }
  return out
}
export const bestOf = (values: number[], goal: "min" | "max") => (values.length ? values.reduce((a, b) => (goal === "min" ? Math.min(a, b) : Math.max(a, b))) : undefined)
/**
 * The middle of some values, as statistics.median and numpy.median give it: of an even count, halfway between the two
 * in the middle. A benchmark that measures each thing several times is read by it: one fast measurement is luck.
 */
export const medianOf = (values: number[]): number | undefined => { if (!values.length) return undefined; const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2 }
/** Which values of a long line are kept: of each stretch its lowest and its highest, in the order they came. */
export function thinAt(values: number[], max: number): number[] {
  if (values.length <= max) return values.map((_, i) => i)
  const buckets = Math.max(1, Math.floor(max / 2)), out: number[] = []
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor((b * values.length) / buckets), to = Math.max(from + 1, Math.floor(((b + 1) * values.length) / buckets))
    let lo = from, hi = from
    for (let i = from; i < to; i++) { if (values[i]! < values[lo]!) lo = i; if (values[i]! > values[hi]!) hi = i }
    if (lo === hi) out.push(lo); else out.push(Math.min(lo, hi), Math.max(lo, hi))
  }
  return out
}
/** Fewer values with the same picture. */
export const thin = (values: number[], max: number): number[] => (values.length <= max ? values : thinAt(values, max).map(i => values[i]!))

/** The columns a panel draws from. */
export const columnsOf = (panel: Panel): string[] => (panel.type === "plot" ? panel.y : panel.type === "runs" ? [panel.metric] : panel.type === "score" ? [panel.column] : panel.type === "squares" ? [panel.x, panel.y] : panel.type === "heatmap" || panel.type === "bars" ? [panel.value] : panel.type === "images" ? [] : panel.items.flatMap(i => (i.column ? [i.column] : [])))
/** The column a panel splits its rows into runs by, and the values it keeps rows by, when it says. */
export const byOf = (panel: Panel): string | undefined => (panel.type === "plot" || panel.type === "runs" || panel.type === "metrics" || panel.type === "bars" ? panel.by : undefined)
export const whereOf = (panel: Panel): Where | undefined => (panel.type === "plot" || panel.type === "runs" || panel.type === "metrics" || panel.type === "bars" ? panel.where : undefined)
/** What a panel shows, in a few words. */
export const kindOf = (p: Panel) => (p.type === "plot" ? (p.by ? `a line for each ${p.by}` : "lines") :p.type === "runs" ? `a row for each ${p.by ?? "run"}` : p.type === "score" ? "score over time" : p.type === "squares" ? "squares drawn to scale" : p.type === "heatmap" ? "a cell for each pair of settings" : p.type === "images" ? "pictures" : p.type === "bars" ? `a bar for each ${p.by ?? "run"}` : "figures")
const quoted = (names: string[]) => names.map(n => `"${n}"`).join(", ")
/** The rows a `where` keeps, in words: "size 1,000,000 and method loop or numpy". */
export const whereWords = (where: Where): string => Object.entries(where).map(([c, v]) => `${c} ${(Array.isArray(v) ? v : [v]).map(x => (typeof x === "number" ? precise(x) : x)).join(" or ")}`).join(" and ")

/**
 * What a panel says instead of a picture while there is nothing to draw: the source cannot be read, no file is
 * there yet, or no row has a number in a column the panel needs. Undefined when there is something to draw. `warn`:
 * the sentence is a warning, drawn in that colour: the source cannot be read, or every number is NaN or infinite.
 */
export function waitingOf(panel: Panel, data: SourceData): { text: string; warn: boolean } | undefined {
  if (data.error) return { text: data.error, warn: true }
  const say = (text: string) => ({ text, warn: false })
  if (panel.type === "images") return data.pictures?.length ? undefined : say(/[*?]/.test(panel.source) ? `Waiting for pictures: nothing matches ${panel.source} yet.` : `Waiting for ${panel.source}: the picture is not there yet.`)
  const rows = data.runs.reduce((n, r) => n + r.table.total, 0)
  // a panel that keeps only some rows: the file is there, and none of its rows is one of those yet
  if (data.only && !rows) return say(data.only.of ? `Waiting for rows with ${data.only.what}: none of the ${precise(data.only.of)} ${data.only.of === 1 ? "row" : "rows"} read has ${Object.keys(whereOf(panel) ?? {}).length > 1 ? "those values" : "that value"} yet.` : `Waiting for rows with ${data.only.what}: the files have no rows yet.`)
  if (!data.runs.length) return say(/[*?]/.test(panel.source) ? `Waiting for files: nothing matches ${panel.source} yet.` : `Waiting for ${panel.source}: the file is not there yet.`)
  const needed = columnsOf(panel)
  if (!needed.length) return undefined
  if (panel.type === "squares" ? needed.every(c => data.runs.some(r => numbers(r.table, c).length > 0)) : needed.some(c => data.runs.some(r => numbers(r.table, c).length > 0))) return undefined
  if (!rows) return say(`Waiting for rows: ${data.runs.length === 1 ? "the file has" : "the files have"} none yet.`)
  // numbers that are all NaN or infinite: a run that diverged at once has nothing to draw, and that is not "no numbers"
  const odd = oddNotes(data, needed, panel.type === "plot" ? (panel.best ? null : panel.x) : panel.type === "score" ? null : undefined)
  if (odd.length) return { text: `Nothing to draw yet: ${odd.join("; ")}.`, warn: true }
  const have = [...new Set(data.runs.flatMap(r => r.table.columns))]
  return say(`No numbers in ${needed.length === 1 ? "column" : "columns"} ${quoted(needed)} yet. Columns there: ${have.length ? have.slice(0, 8).join(", ") + (have.length > 8 ? ", …" : "") : "none"}.`)
}
/** What a panel says instead of a picture, in words: see waitingOf. */
export const waiting = (panel: Panel, data: SourceData): string | undefined => waitingOf(panel, data)?.text

/** One line of a chart as it is drawn. */
export interface PlotLine {
  name: string
  /** Its values, thinned when there are very many. With `best`, the best value up to each row. */
  values: number[]
  /** The same line with its noise taken out, when that was asked for: as many values as `values`. */
  smoothed?: number[]
  /** With `best`: every value as it was written, each drawn as a dot, so what was tried is seen beside what was kept. */
  every?: number[]
  /** The line holds its value until the next row changes it. */
  step?: boolean
  /** With `every`, and as many: which of the values were a best within the noise of the measure only (bestSteps). Such a one gets no star. */
  near?: boolean[]
  /** Where across the chart each value stands (0 to 1), when the x column says so: by its number, or by its time. */
  at?: number[]
  /** How much of the width it covers when its values are placed by their order: a run with half as many rows as the longest ends halfway across. */
  across: number
  /** The value it last had, as it stands in the file; with `best`, the best. */
  last: number
  /** Which row of its file each value is, so that a dot of the chart can be traced to its row in a list. */
  rows?: number[]
}
export interface PlotView {
  series: Series[]; lines: PlotLine[]; x?: string; y: string
  /** With more runs than have a colour: the rest, drawn in grey under the lines and not named. */
  others?: PlotLine[]
  /** How many values the longest line stands for. */
  count: number
  /** With `best`: how many values were written and how many of them are drawn as dots. A long run is not drawn dot for dot. */
  dots?: { drawn: number; of: number }
  /** What is written along the bottom: where across (0 to 1), and what the x column, or the count of rows, says there. */
  marks: Array<{ at: number; label: string }>
  /** How much the lines are smoothed (0: not), and whether the scale runs by powers of ten; `xlog`: whether the bottom does. */
  smooth: number; log: boolean; xlog?: boolean
  /** The ends of the scale, when they are not simply the smallest and the largest value drawn. */
  range?: { lo: number; hi: number }
  /** A score over time is drawn close up: the scale holds where the attempts gather and not the whole way the best line came. */
  close?: boolean
  notes: string[]
  /** Of the notes, those that warn: a column that is NaN or infinite in some rows. They come first, and are drawn as warnings. */
  warnings: string[]
}
/** How a person looking at a board has asked for its charts to be drawn, where that differs from what the board says. */
export interface PlotAsk {
  smooth?: number; log?: boolean
  /**
   * A score over time drawn close up (the scale holds where the attempts gather, and the early, far steps of the
   * best line run off its edge) or whole. Not said: close up when the whole way would press where the attempts
   * gather now into less than a quarter of the chart, which is when a new gain could no longer be seen.
   */
  zoom?: boolean
  /**
   * A value the whole view holds besides the attempts: the baseline of a score. The choice between close up and
   * whole counts it, since it is part of the whole way. Without it a run whose baseline was 28.9 and whose attempts
   * all lay within 0.00004 of 22.077 was drawn whole, as one flat line (2026-12-09).
   */
  hold?: number
}

/** What an x column says, as a number to place a value by: a finite number as it is, a date with a time as its moment. */
const placeOf = (v: Cell | undefined): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v)) return undefined
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : undefined
}
/** A moment as a clock reads it here: with seconds over a few minutes, with the day over more than one. */
export function clock(ms: number, span: number): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0")
  const time = `${two(d.getHours())}:${two(d.getMinutes())}` + (span < 10 * 60_000 ? `:${two(d.getSeconds())}` : "")
  return span >= 24 * 3_600_000 ? `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${time}` : time
}

/**
 * The lines of a plot panel: one for each column when there is one run, one for each run when there are several.
 *
 * Where the x column holds numbers or times that only go up, a value stands where its x says, so two runs that
 * log at different steps, or experiments that finished at uneven times, are drawn where they belong. Otherwise the
 * values stand in the order of their rows. Smoothing is worked out over every value before a long line is thinned,
 * so it does not depend on how wide the chart happens to be.
 *
 * With `best`, the line is the best value so far, stepped, and every value is kept beside it as a dot. A value
 * far worse than anything that was ever the best would flatten the steps into one line, so the scale reaches one
 * span past the worst best value, or twice as far from the best as the middle of all the values when that is
 * further (a best that never moved has no span), and what lies beyond is drawn at its edge and counted in a note.
 *
 * A value that is NaN or infinite is not drawn, and is not left out either: its row still stands along the bottom,
 * so a run that diverged ends where its numbers did, short of the right edge, the value written beside it is NaN,
 * and a warning first under the chart says from where and in how many rows.
 */
/** Said under a chart of a file whose earlier rows are no longer held. */
const EARLIER_NOT_SHOWN = "the earlier part of a long file is not shown"
export function plotView(panel: Extract<Panel, { type: "plot" }>, data: SourceData, ask: PlotAsk = {}): PlotView {
  return viewOf(plotViews, panel, data, ask, () => plotOf(panel, data, ask))
}
/**
 * What a panel shows of a source, for as long as both stand and it is asked for the same way. A reading of a file is
 * a new object when the file changed (feed.ts) and a panel a new one when the board did, so what is kept is never of
 * an older file. A Board is measured and then drawn from the same view, and drawn again at each thing that happens
 * in its conversation: each of those worked the chart out again, over every row of a long run. Whoever is given a
 * view only reads it.
 */
function viewOf<P extends Panel, V>(kept: WeakMap<SourceData, WeakMap<P, Map<string, V>>>, panel: P, data: SourceData, ask: PlotAsk, make: () => V): V {
  let ofData = kept.get(data)
  if (!ofData) kept.set(data, (ofData = new WeakMap()))
  let ofPanel = ofData.get(panel)
  if (!ofPanel) ofData.set(panel, (ofPanel = new Map()))
  const how = `${ask.smooth ?? ""}|${ask.log ?? ""}|${ask.zoom ?? ""}|${ask.hold ?? ""}`
  let view = ofPanel.get(how)
  if (view === undefined) ofPanel.set(how, (view = make()))
  return view
}
const plotViews = new WeakMap<SourceData, WeakMap<Extract<Panel, { type: "plot" }>, Map<string, PlotView>>>()
const scoreViews = new WeakMap<SourceData, WeakMap<Extract<Panel, { type: "score" }>, Map<string, ScoreView>>>()
function plotOf(panel: Extract<Panel, { type: "plot" }>, data: SourceData, ask: PlotAsk = {}): PlotView {
  const notes: string[] = []
  const wantXLog = panel.xscale === "log" && !!panel.x
  // a best value so far is of the order the attempts were made in, and is not put in the order of sizes
  const bySize = wantXLog && !panel.best
  const sizeOf = (r: Row) => { const x = r[panel.x!]; return typeof x === "number" && Number.isFinite(x) ? x : Infinity }
  // the repeats of a measurement as one point: the rows that share a value of x, summed up as the panel asks
  const take = panel.take && panel.x && !panel.best ? panel.take : undefined
  let repeated = false
  const read = (name: string, t: Table, column: string) => {
    // `reach`: what the x column says at every row with a number, finite or not; `pos`: where among those each finite one is;
    // `rows`: which row of the file each of those is, for the bottom of a chart without an x column
    const raw: number[] = [], xs: Array<Cell | undefined> = [], reach: Array<Cell | undefined> = [], pos: number[] = [], rows: number[] = [], at = linesOf(t)
    // along a bottom of sizes by powers of ten a line goes from the smallest size to the largest, in whatever order its
    // rows were written: a benchmark that measures every size once and then again draws one line, not a zigzag
    const order = bySize ? t.rows.map((_, i) => i).sort((a, b) => (sizeOf(t.rows[a]!) - sizeOf(t.rows[b]!)) || a - b) : t.rows.map((_, i) => i)
    let found: Array<{ x: Cell | undefined; v: number; n: number }> = []
    for (const i of order) { const r = t.rows[i]!, v = r[column]; if (typeof v === "number") found.push({ x: panel.x ? r[panel.x] : undefined, v, n: at[i]! }) }
    if (take) {
      const groups = new Map<string, typeof found>()
      found.forEach((e, k) => { const key = e.x === undefined ? `\u0000${k}` : String(e.x), g = groups.get(key); if (g) g.push(e); else groups.set(key, [e]) })
      found = [...groups.values()].map(g => {
        const fin = g.map(e => e.v).filter(Number.isFinite), last = g[g.length - 1]!
        if (g.length > 1) repeated = true
        // a point of only NaN is NaN: it failed, and is said, not left out
        const v = take === "last" || !fin.length ? last.v : take === "median" ? medianOf(fin)! : take === "min" ? Math.min(...fin) : Math.max(...fin)
        return { x: g[0]!.x, v, n: last.n }
      })
    }
    for (const e of found) {
      if (Number.isFinite(e.v)) { raw.push(e.v); xs.push(e.x); pos.push(reach.length) }
      reach.push(e.x); rows.push(e.n)
    }
    const odd = reach.length > raw.length, s = odd || t.cut ? statsOf(t, column) : undefined
    let values = panel.best ? bestSoFar(raw, panel.best) : raw
    // of a long file, the best of the rows no longer held still counts when it was one of them: the line starts there
    if (panel.best && t.cut && s && t.lines?.length) {
      const far = panel.best === "min" ? s.min : s.max, at = panel.best === "min" ? s.minAt : s.maxAt
      if (far !== undefined && at !== undefined && at < t.lines[0]!) values = values.map(v => (panel.best === "min" ? Math.min(v, far) : Math.max(v, far)))
    }
    // a run whose latest number is NaN did not stop on its last good value, and is not written as if it had
    const end = !panel.best && s?.last !== undefined && !Number.isFinite(s.last) ? s.last : undefined
    return { name, raw, xs, values, reach, rows, pos: odd ? pos : undefined, end }
  }
  let full: Array<ReturnType<typeof read>>
  // the runs drawn in grey, under the ones in colour
  const grey = new Set<ReturnType<typeof read>>()
  if (data.runs.length <= 1) {
    const t = data.runs[0]?.table
    // split by a column, the one line there is so far is named by its value, as it will be once the others come
    full = t ? panel.y.map(c => read(panel.by && panel.y.length === 1 ? data.runs[0]!.name : c, t, c)).filter(l => l.values.length) : []
  } else {
    const column = panel.y[0]!
    full = data.runs.map(r => read(r.name, r.table, column)).filter(l => l.values.length)
    // every run is drawn, and a few have a colour and a name: of a sweep of 16 only the last 4 by name were drawn,
    // and to show them all the agent made eight plots of one (Experiment 011)
    if (full.length > PLOT_LINES) {
      const goal = panel.goal
      const reached = (l: (typeof full)[number]) => l.raw.reduce((a, b) => (goal === "min" ? Math.min(a, b) : Math.max(a, b)))
      const ranked = goal ? [...full].sort((a, b) => (goal === "min" ? reached(a) - reached(b) : reached(b) - reached(a))) : full
      // a source a ranked table also reads may hold up to 144 runs: a chart draws 24, the best of them or the last by name
      const over = full.length - RUNS_SHOWN
      if (over > 0) { const keep = new Set(goal ? ranked.slice(0, RUNS_SHOWN) : full.slice(-RUNS_SHOWN)); full = full.filter(l => keep.has(l)) }
      const chosen = new Set(goal ? ranked.slice(0, PLOT_LINES) : full.slice(-PLOT_LINES))
      for (const l of full) if (!chosen.has(l)) grey.add(l)
      // runs that matched and were never read are not among those drawn: "every run" would not be so
      const lead = over > 0 ? `${RUNS_SHOWN} of ${data.more ? "the " : ""}${full.length + over} runs ${data.more ? "read " : ""}are drawn, the ${goal ? "best" : "last by name"}` : data.more ? "every run read is drawn" : "every run is drawn"
      notes.push(`${lead}: in colour ${goal ? `the ${PLOT_LINES} that reached the ${goal === "min" ? "lowest" : "highest"} ${column}` : `the last ${PLOT_LINES} by name`}, the other ${grey.size} in grey`)
    }
    if (panel.y.length > 1) notes.push(`with several runs, one column is drawn: ${column}`)
  }
  if (data.more) notes.push(`${precise(data.more)} more ${data.more === 1 ? "run matches" : "runs match"} ${panel.source} and ${data.more === 1 ? "is" : "are"} not read: the last ${precise(data.runs.length)} by name are`)
  if (data.runs.some(r => r.table.cut)) notes.push(EARLIER_NOT_SHOWN)
  if (take && repeated) notes.push(`each point is the ${take === "last" ? "latest" : take === "min" ? "lowest" : take === "max" ? "highest" : "median"} of the rows that share a ${panel.x}`)
  notes.push(...readNotes(data))
  // what is NaN or infinite is said first, as a warning: a chart of what is left would look like a run that stopped
  const warnings = oddNotes(data, data.runs.length > 1 ? [panel.y[0]!] : panel.y, panel.best ? null : panel.x)
  notes.unshift(...warnings)
  // the rows a line stands for, NaN among them: a run that diverged is as long as it was written
  const count = Math.max(0, ...full.map(l => l.reach.length))
  const what = `${take && take !== "last" ? `${take === "min" ? "lowest" : take === "max" ? "highest" : "median"} ` : ""}${data.runs.length > 1 ? panel.y[0]! : panel.y.join(", ")}`
  // the best value so far only ever steps: there is no noise in it to take out
  const weight = panel.best ? 0 : Math.min(0.99, Math.max(0, ask.smooth ?? panel.smooth ?? 0))
  const wantLog = ask.log ?? panel.scale === "log"
  const log = wantLog && full.length > 0 && full.every(l => l.raw.every(v => v > 0))
  if (wantLog && !log && full.length) notes.push("a scale by powers of ten needs every value above zero: the scale is straight")

  // can the values be placed by what the x column says? Along a bottom by powers of ten, by its power of ten: sizes
  // from 1,000 to 1,000,000 a width apart, and not all but the largest in the first tenth of it
  const xlog = wantXLog && count > 1 && full.every(l => l.reach.every(v => v === undefined || (typeof v === "number" && v > 0)) && l.xs.every(v => typeof v === "number" && v > 0))
  if (wantXLog && !xlog && full.length) notes.push(`a bottom by powers of ten needs every ${panel.x} to be a number above zero: it is straight`)
  const placeAt = (v: Cell | undefined) => { const p = placeOf(v); return p === undefined || !xlog ? p : Math.log10(p) }
  const places = full.map(l => l.xs.map(placeAt))
  let x0 = Infinity, x1 = -Infinity
  let placed = !!panel.x && count > 1 && places.every(a => a.every((v, i) => v !== undefined && (i === 0 || v >= a[i - 1]!)))
  if (placed) {
    for (const a of places) { x0 = Math.min(x0, a[0]!); x1 = Math.max(x1, a[a.length - 1]!) }
    // the rows that are NaN still stand along the bottom: a run that diverged ends where its numbers did
    for (const l of full) if (l.pos) for (const v of l.reach) { const p = placeAt(v); if (p !== undefined) { x0 = Math.min(x0, p); x1 = Math.max(x1, p) } }
    placed = x1 > x0
  }
  // a time is a date written out, or a number of seconds or of thousandths of a second since 1970; sizes by powers of ten are not
  const unit = !placed || xlog ? 0 : full.every(l => l.xs.every(v => typeof v === "string")) ? 1 : timeUnit(full.flatMap(l => l.xs))

  const drawn = full.map((l, k): PlotLine => {
    const keep = thinAt(l.raw, PLOT_POINTS), pick = (a: number[]) => (keep.length === a.length ? a : keep.map(i => a[i]!))
    return {
      name: l.name, values: pick(l.values), smoothed: weight ? pick(smooth(l.values, weight)) : undefined,
      every: panel.best ? pick(l.raw) : undefined, step: panel.best ? true : undefined,
      // in the order of the rows, a value stands at its row among all with a number, those that are NaN counted
      at: placed ? keep.map(i => (places[k]![i]! - x0) / (x1 - x0)) : l.pos && count > 1 ? keep.map(i => l.pos![i]! / (count - 1)) : undefined,
      across: count <= 1 ? 1 : (l.reach.length - 1) / (count - 1), last: l.end ?? l.values[l.values.length - 1]!,
      // a value stands at its own row among all that were read, those that are NaN counted
      rows: keep.map(i => l.rows[l.pos ? l.pos[i]! : i]!),
    }
  })
  const lines = drawn.filter((_, k) => !grey.has(full[k]!)), others = drawn.filter((_, k) => grey.has(full[k]!))

  const marks: PlotView["marks"] = []
  let x = panel.x
  if (placed && unit) {
    for (const at of [0, 0.25, 0.5, 0.75, 1]) { const label = clock((x0 + at * (x1 - x0)) * unit, (x1 - x0) * unit); if (marks[marks.length - 1]?.label !== label) marks.push({ at, label }) }
  } else if (placed && xlog) {
    // the powers of ten between the smallest x and the largest (and 2 and 5 times them over a short stretch), and the smallest when the first is some way in
    const lo = 10 ** x0, hi = 10 ** x1, round = ticks(lo, hi, true, 6).filter(v => v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9))
    if (!round.length || (Math.log10(round[0]!) - x0) / (x1 - x0) > 0.12) round.unshift(full.flatMap(l => l.xs).find(v => placeAt(v) === x0) as number ?? lo)
    for (const v of round) marks.push({ at: Math.min(1, Math.max(0, (Math.log10(v) - x0) / (x1 - x0))), label: precise(v) })
  } else if (placed) {
    // round numbers of the column, and its first value when the first round number is some way in
    const round = ticks(x0, x1, false, 6)
    if (!round.length || (round[0]! - x0) / (x1 - x0) > 0.12) round.unshift(x0)
    for (const v of round) marks.push({ at: (v - x0) / (x1 - x0), label: precise(v) })
  } else {
    // in the order of the rows: what the x column says at the rows of the longest line, or which row it is
    const longest = full.find(l => l.reach.length === count)
    const named = !!longest && !!panel.x && longest.reach.every(v => v !== undefined)
    // times that cannot be spread along the bottom (written in the same thousandth of a second) are still times: a
    // clock, not "2026-12-05T14:11:32.534084+00:00" running off the chart (Experiment 011)
    // and so are seconds since 1970 that two programs wrote at once, a little out of order: "00:43:50", not "1796497830"
    const since = named ? timeUnit(longest!.reach) : 0
    const times = named ? longest!.reach.map(v => (typeof v === "string" ? placeOf(v) : since && typeof v === "number" ? v * since : undefined)) : []
    const timed = times.length > 0 && times.every(t => t !== undefined), when = timed ? Math.max(...(times as number[])) - Math.min(...(times as number[])) : 0
    for (const at of count >= 5 ? [0, 0.25, 0.5, 0.75, 1] : Array.from({ length: count }, (_, i) => (count <= 1 ? 0 : i / (count - 1)))) {
      // without an x column, a row is named by its row of the file: the number the attempts under a score and its
      // warnings name it by, also when a row taken back is not drawn or a long file is no longer held from its start
      const i = Math.round(at * (count - 1)), v = named ? longest!.reach[i]! : longest?.rows[i] ?? i + 1
      const label = timed ? clock(times[i]!, when) : typeof v === "number" ? precise(v) : String(v)
      if (marks[marks.length - 1]?.label !== label) marks.push({ at, label })
    }
    x = named ? panel.x : count ? "row" : panel.x
  }

  let range: PlotView["range"], dots: PlotView["dots"], close = false
  if (panel.best && lines.length) {
    const kept = drawn.flatMap(l => l.values), tried = drawn.flatMap(l => l.every ?? [])
    dots = { drawn: tried.length, of: full.reduce((n, l) => n + l.raw.length, 0) }
    if (dots.drawn < dots.of) notes.push("the dots are the lowest and the highest value of each stretch of the run, and the line is the best of every value")
    // The scale holds the best line with one more of its span beyond it, and reaches twice as far from the best as
    // the middle of all the values tried: enough to see where the attempts gather, whatever a few far ones did.
    const every = full.flatMap(l => l.raw).sort((a, b) => a - b), middle = every[Math.floor((every.length - 1) / 2)]!
    const lo = Math.min(...kept), hi = Math.max(...kept), span = hi - lo, min = panel.best === "min"
    // close up, the steps the best line took long ago are not kept in view: only where the attempts gather now
    const near = min ? lo + 2 * (middle - lo) : hi - 2 * (hi - middle)
    const whole = min ? Math.min(every[every.length - 1]!, Math.max(hi + span, near)) : Math.max(every[0]!, Math.min(lo - span, near))
    const tight = min ? Math.min(every[every.length - 1]!, near) : Math.max(every[0]!, near)
    const best = min ? lo : hi
    // what the whole view reaches to: a baseline beyond the attempts is part of it
    const reach = ask.hold === undefined || !Number.isFinite(ask.hold) ? whole : min ? Math.max(whole, ask.hold) : Math.min(whole, ask.hold)
    close = (ask.zoom ?? (Math.abs(tight - best) > 0 && Math.abs(tight - best) < Math.abs(reach - best) * 0.25)) && tight !== reach
    const far = close ? tight : whole
    // only when something lies beyond it: otherwise the scale is the values themselves
    if (min ? far > lo && far < every[every.length - 1]! : far < hi && far > every[0]!) {
      range = min ? { lo, hi: far } : { lo: far, hi }
      const off = every.filter(v => v < range!.lo || v > range!.hi).length
      if (off) notes.push(`${precise(off)} ${off === 1 ? "value" : "values"} far ${min ? "above" : "below"} the scale ${off === 1 ? "is" : "are"} drawn at its edge`)
    }
  }
  // a chart of values that never change shows a level and nothing else
  if (!panel.best && count > 1 && lines.length && lines.every(l => l.values.length > 1 && l.values.every(v => v === l.values[0]))) notes.push(lines.length === 1 ? "the value is the same at every row" : "no line changes from its first row to its last")
  // two lines with the same values are one line to the eye
  if (!panel.best) for (let a = 0; a < lines.length; a++) {
    const same = lines.filter((l, b) => b > a && l.values.length === lines[a]!.values.length && l.values.every((v, i) => v === lines[a]!.values[i]))
    if (same.length && !lines.slice(0, a).some(l => l.values.length === lines[a]!.values.length && l.values.every((v, i) => v === lines[a]!.values[i]))) notes.push(`${[lines[a]!, ...same].map(l => l.name).join(" and ")} have the same value at every row: one line covers the other`)
  }
  // the scale holds the grey lines as well
  if (others.length && !range) {
    const all = drawn.flatMap(l => (l.every ? [...l.values, ...l.every] : l.values)).filter(Number.isFinite)
    if (all.length) range = { lo: all.reduce((a, b) => Math.min(a, b)), hi: all.reduce((a, b) => Math.max(a, b)) }
  }
  return { series: lines.map(l => ({ name: l.name, values: l.values })), lines, others: others.length ? others : undefined, x, y: panel.best ? `best ${what} so far` : what, count, dots, marks, smooth: weight, log, xlog: xlog && placed, range, close, notes, warnings }
}

/** How long ago a file was written, in words. A file written in the last few seconds is being written now. */
export const written = (mtime: number, now: number) => (!mtime ? "" : now - mtime < 5000 ? "now" : `${span(now - mtime)} ago`)

/** The most runs a runs panel lists. */
export const RUNS_SHOWN = 24
/**
 * Of the runs that share the best value, the one the star goes on. Where every run is one row, that is the run
 * written first: it had the value first, which is how the score panel counts a tie, and the two panels starred
 * different runs for one score (cnn-long here, #9 sweep-03 there, Experiment 032). The same holds for runs of many
 * rows once none of them has been written for a minute: they are over, and the one that ended first is the one whose
 * row of the score file came first. While one is still being written, when says nothing: the first in the table has it.
 */
const SETTLED = 60_000
function starOfTied<T>(of: T[], best: number, tiedWith: (o: T) => boolean, settled: boolean, mtime: (o: T) => number): { best: number; where: string } {
  if (!settled) return { best, where: "the first of them" }
  let first = best
  of.forEach((o, i) => { if (tiedWith(o) && mtime(o) > 0 && mtime(of[first]!) > 0 && mtime(o) < mtime(of[first]!)) first = i })
  const others = of.filter((o, i) => i !== first && tiedWith(o))
  return others.every(o => mtime(o) > mtime(of[first]!)) && mtime(of[first]!) > 0 ? { best: first, where: "the one written first" } : { best, where: "the first of them" }
}
export interface RunsView {
  columns: string[]; rows: string[][]; /** The row of the run with the best value, when any run has one. */ best: number; notes: string[]
  /** Of the notes, those that warn: a column that is NaN or infinite in some rows. They come first. */
  warnings: string[]
}
/**
 * A row for each run: its name, how many rows it has written, what it last said in the columns asked for, its
 * latest and its best value of the metric, the shape of that metric, and when its file was last written. In a
 * narrow pane the shape goes first, then the columns asked for, then the time: the name and the best value stay.
 * The best is over everything read, the rows a long file no longer holds included, and the latest is what the file
 * says last: NaN for a run that diverged, not the value it had before.
 */
export function runsView(panel: Extract<Panel, { type: "runs" }>, data: SourceData, now: number, width: number): RunsView {
  const W = (s: string) => Bun.stringWidth(s)
  // what stands for each run: its best value, or with "take":"median" the middle of its values, which a benchmark
  // that measures each thing several times is judged by (one fast measurement is luck, the median is not)
  const median = panel.take === "median"
  let of = data.runs.map(r => {
    const values = numbers(r.table, panel.metric), s = statsOf(r.table, panel.metric)
    return { run: r, values, best: median ? medianOf(values) : panel.goal === "min" ? s.min : s.max, last: s.last }
  })
  // ranked, best first: to have its table in that order Codex copied every log under names that began with the rank,
  // and the board no longer read the files the runs wrote (Experiment 011)
  const ranked = panel.order === "best"
  if (ranked) of = [...of].sort((a, b) => (a.best === undefined ? (b.best === undefined ? 0 : 1) : b.best === undefined ? -1 : panel.goal === "min" ? a.best - b.best : b.best - a.best))
  // a source a heat map also draws from may hold many more runs than a table of them can show: the last stay, or the best
  let more = data.more
  if (of.length > RUNS_SHOWN) { more += of.length - RUNS_SHOWN; of = ranked ? of.slice(0, RUNS_SHOWN) : of.slice(-RUNS_SHOWN) }
  let best = -1
  of.forEach((o, i) => { if (o.best !== undefined && (best < 0 || (panel.goal === "min" ? o.best < of[best]!.best! : o.best > of[best]!.best!))) best = i })
  // a summary of one row for each run has no count, no latest beside its best and no shape, whatever the room:
  // three columns of 1, of the best again and of nothing stood in the table (Experiment 013)
  const single = of.length > 0 && of.every(o => o.run.table.total <= 1)
  const tied = best < 0 ? 0 : of.filter(o => o.best === of[best]!.best).length
  let starred = "the first of them"
  if (tied > 1) { const top = of[best]!.best; const over = of.every(o => o.best !== top || (o.run.table.mtime > 0 && now - o.run.table.mtime >= SETTLED)); ({ best, where: starred } = starOfTied(of, best, o => o.best === top, single || over, o => o.run.table.mtime)) }
  const text = (v: number | string | undefined) => (v === undefined ? "" : typeof v === "number" ? precise(v) : v)
  const bests = columnAll(of.map(o => o.best)), lasts = columnAll(of.map(o => o.last))
  // each run's value over the best run's: "× 1.67" is two thirds more time than the fastest. Only where both are above zero
  const top = best >= 0 ? of[best]!.best! : undefined
  const ratios = shortAll(of.map(o => (panel.relative && top !== undefined && top > 0 && o.best !== undefined && o.best > 0 ? o.best / top : undefined)), 3)
  type Col = { head: string; cell: (o: (typeof of)[number], i: number) => string; drop: number; asked?: boolean }
  // a column that says the same in every row says nothing, and gives way before any other
  const same = (cell: Col["cell"]) => of.length > 1 && of.every((o, i) => cell(o, i) === cell(of[0]!, 0))
  const rowsOf: Col["cell"] = o => precise(o.run.table.total), writtenOf: Col["cell"] = o => written(o.run.table.mtime, now)
  const trendOf: Col["cell"] = o => (o.values.length > 1 ? sparkline(thin(o.values, 24), 12) : ""), latestOf: Col["cell"] = (_o, i) => lasts[i]!
  // what the agent named outlasts what every table has: with "Rows" at 1 and "Written" at now in every row kept, the
  // settings it asked for went, and it took them off the board (Experiment 013)
  const cols: Col[] = [
    { head: "", cell: (_o, i) => (i === best ? "★" : ""), drop: 0 },
    { head: byOf(panel) ?? "Run", cell: o => o.run.name, drop: 0 },
    { head: "Rows", cell: rowsOf, drop: same(rowsOf) ? 0.3 : 3 },
    ...panel.show.map((c, k): Col => {
      // a column of numbers is written as the metric is, the same decimals down it: 0.0, 0.5, 7.0, not 0, 0.5, 7 (Experiment 013)
      const raw = of.map(o => latest(o.run.table, c)), numeric = raw.every(v => v === undefined || typeof v === "number")
      const shown = numeric ? columnAll(raw as Array<number | undefined>, 4) : raw.map(text)
      return { head: c, cell: (_o, i) => shown[i]!, drop: 4 + (panel.show.length - k) / 10, asked: true }
    }),
    { head: `Latest ${panel.metric}`, cell: latestOf, drop: of.every((_o, i) => lasts[i] === bests[i]) ? 0.2 : 3.5 },
    // one row each is a value and not the best of several: it is called what it is
    { head: single ? panel.metric : median ? "Median" : "Best", cell: (_o, i) => bests[i]!, drop: 0 },
    ...(panel.relative ? [{ head: "vs best", cell: (_o: unknown, i: number) => (ratios[i] ? `× ${ratios[i]}` : ""), drop: 4.05, asked: true }] : []),
    { head: "Trend", cell: trendOf, drop: of.every((o, i) => !trendOf(o, i)) ? 0.1 : 1 },
    { head: "Written", cell: writtenOf, drop: same(writtenOf) ? 0.4 : 2 },
  ]
  const natural = (c: Col) => Math.max(W(c.head), ...of.map((o, i) => W(c.cell(o, i))), 1)
  let kept = cols.filter(c => !(single && (c.cell === rowsOf || c.cell === latestOf || c.cell === trendOf)))
  const wide = (list: Col[]) => list.reduce((n, c) => n + natural(c), 0) + 2 * (list.length - 1)
  // what gives way first has the lowest number above zero; what has zero never goes
  const gone: Col[] = []
  while (wide(kept) > width) {
    const going = kept.filter(c => c.drop > 0).sort((a, b) => a.drop - b.drop)[0]
    if (!going) break
    kept = kept.filter(c => c !== going); gone.push(going)
  }
  // one wide column may have had to go where a narrow one that went before it still fits: that one comes back
  for (const back of gone.sort((a, b) => b.drop - a.drop)) { const again = cols.filter(c => kept.includes(c) || c === back); if (wide(again) <= width) kept = again }
  const notes: string[] = []
  // a column it named that had no room is said, so that it is not taken for one Rogue Scientist could not read
  const left = cols.filter(c => c.asked && !kept.includes(c)).map(c => c.head)
  if (left.length) notes.push(`${left.join(", ")}: no room at this width`)
  if (tied > 1) notes.push(`${tied} runs share the best ${median ? "median " : ""}${panel.metric}, ${precise(of[best]!.best!)}: the star is on ${starred}`)
  // ranked, the best are of the runs that were read: when more matched than are read, those were the last by name
  if (more) notes.push(`${more} more ${more === 1 ? "run is" : "runs are"} not shown: ${!ranked ? `the last ${of.length} by name are` : data.more ? `the best ${of.length} of the last ${data.runs.length} by name are` : `the best ${of.length} are`}`)
  if (best < 0 && of.length) notes.push(`no run has a number in "${panel.metric}" yet`)
  // a median is of the rows held: of a long file, its latest rows
  if (median && of.some(o => o.run.table.cut)) notes.push(`a median is of the latest ${precise(Math.max(...of.map(o => o.run.table.rows.length)))} rows of a long file`)
  if (panel.relative && best >= 0 && !(of[best]!.best! > 0)) notes.push(`vs best is left empty: the best ${panel.metric} is not above zero`)
  notes.push(...readNotes(data))
  // what is NaN or infinite in what the table shows is said first: the latest of a run that diverged reads NaN
  const warnings = runsWarnings(panel, data)
  notes.unshift(...warnings)
  return { columns: kept.map(c => c.head), rows: of.map((o, i) => kept.map(c => c.cell(o, i))), best, notes, warnings }
}
/** What a table of runs warns of under it: its metric, or a column it shows, that is NaN or infinite in some rows. */
export const runsWarnings = (panel: Extract<Panel, { type: "runs" }>, data: SourceData): string[] => oddNotes(data, [panel.metric, ...panel.show])

/**
 * The figures of a metrics panel, over every row of every run, the rows a long file no longer holds included.
 * "Latest" is what the run written last said last: NaN, in the colour of a warning, when that is what it said.
 */
export function metricsView(panel: Extract<Panel, { type: "metrics" }>, data: SourceData): Metric[] {
  // split by a column (panelData), each figure is given for each value of it, side by side: "median seconds · numpy"
  if (panel.by) {
    const each = data.runs.map(r => metricsView({ ...panel, by: undefined }, { ...data, runs: [r] }))
    return panel.items.flatMap((_, k) => each.map((ms, j) => ({ ...ms[k]!, label: `${ms[k]!.label} · ${data.runs[j]!.name}` })))
  }
  // the run written last; of runs that one file was split into, the one with the latest row
  const lastRow = (r: Run) => linesOf(r.table).at(-1) ?? 0
  const newest = [...data.runs].sort((a, b) => b.table.mtime - a.table.mtime || (a.paths && a.paths === b.paths ? lastRow(b) - lastRow(a) : 0))[0]
  return panel.items.map((item): Metric => {
    if (item.take === "count") return { label: item.label, value: precise(data.runs.reduce((n, r) => n + (item.column ? statsOf(r.table, item.column).count : r.table.total), 0)) }
    const column = item.column!
    if (item.take === "median") {
      // of every value of every run held: of a long file, its latest rows, and that is said under the figures
      const all = data.runs.flatMap(r => numbers(r.table, column)), mid = medianOf(all)
      return { label: item.label, value: mid === undefined ? "no value yet" : precise(mid), tone: mid === undefined ? "faint" : undefined }
    }
    if (item.take === "last") {
      // the run written last may not have this column: then the latest run that has it speaks
      const from: Run | undefined = [newest, ...data.runs].find(r => r && statsOf(r.table, column).count)
      const values = from ? numbers(from.table, column) : [], last = from ? statsOf(from.table, column).last : undefined
      return { label: item.label, value: last === undefined ? "no value yet" : precise(last), tone: last === undefined ? "faint" : Number.isFinite(last) ? undefined : "warn", trend: values.length > 1 ? thin(values, TREND) : undefined }
    }
    const take = item.take as "min" | "max"
    const ends = data.runs.flatMap(r => { const s = statsOf(r.table, column), v = take === "min" ? s.min : s.max; return v === undefined ? [] : [v] })
    const all = data.runs.flatMap(r => numbers(r.table, column)), best = bestOf(ends, take)
    return { label: item.label, value: best === undefined ? "no value yet" : precise(best), tone: best === undefined ? "faint" : undefined, trend: all.length > 1 ? thin(bestSoFar(all, take), TREND) : undefined }
  })
}
/** What a metrics panel warns of under its figures: a column it takes from that is NaN or infinite in some rows. */
export const metricsWarnings = (panel: Extract<Panel, { type: "metrics" }>, data: SourceData): string[] => oddNotes(data, panel.items.flatMap(i => (i.column ? [i.column] : [])))
/** What else is said under the figures, after the warnings: a median of a long file is of its latest rows, and what was not read. */
export function metricsNotes(panel: Extract<Panel, { type: "metrics" }>, data: SourceData): string[] {
  const cut = data.runs.filter(r => r.table.cut)
  return [...(cut.length && panel.items.some(i => i.take === "median") ? [`a median is of the latest ${precise(Math.max(...cut.map(r => r.table.rows.length)))} rows of a long file`] : []), ...readNotes(data)]
}

/** One attempt of a score file: a row with a number in its score, NaN or infinite when the attempt failed. */
export interface ScoreRow {
  /** Which row of the file it is, from 1: every line that holds something is a row. */
  n: number
  score: number
  row: Record<string, unknown>
  /**
   * Why it does not count toward the best: a later row of the file took it back (`why` is that row's note), the judge
   * printed another number (`why` is that number), or the row says itself that it is a result from outside
   * (`"origin": "reference"`; `why` is its "source"). A published packing that a path imported was logged as an attempt
   * and counted as the best of the run (a live run, 2026-12-08): shown beside the work, it is not the work. Or the row
   * was measured another way than the file measures now (`why` is what its number was called): the file is one record
   * of every attempt, however it was measured, and a number of another measure is no score of this one. Scores of a
   * holdout and of a later window of the same data stood in one file, and the best of one was compared with the other
   * (the ShareChat run, 2026-12-10).
   */
  out?: { by: "file" | "judge" | "reference" | "measure"; why: string }
  /**
   * The row says it is a result from outside that is held here (`"origin": "outside"`; `source` is its "source"): a
   * published solution, a file of someone else's, checked here like any result. It counts like every row, and the
   * label says where it is from. A lead kept the published programs of a competition out of its work for a day,
   * because Rogue Scientist had called them "not counted" (the Santa run, 2026-12-12): the person's word is that
   * knowledge is knowledge, and only the label tells what came from outside from what was made here. A number that
   * was only reported (`"origin": "reference"`) is something else: nothing of it is held, so it is no result here.
   */
  outside?: { source: string }
  /** What the number was called when the row was written: its own "name", or the one of the last row with a number before it. */
  of?: string
  /**
   * The row came with no score at all: a note of something that was tried and gave none. It is an attempt, and it did
   * not fail. Paths wrote such a row for every small trial (6,000 of them in half an hour, a live run, 2026-12-09), and
   * every path that started was then told "5,043 of them failed: their scores are NaN or infinite".
   */
  none?: true
}
/** A score file as every part of Rogue Scientist reads it: the board, the judge, the memory of a directory, keeping an agent working. */
export interface ScoreRead {
  /** Which way is better and the baseline: what the last row that says so says. The name: what the last row with a number calls it, which is the measure the file has now. */
  goal?: "min" | "max"; baseline?: number; name?: string
  /**
   * The difference below which two scores cannot be told apart, for the measure the file has now: what the first
   * row with a score of that measure that says "noise" says, or a later row with no score that says it anew. 0
   * where no sample is in the score. A row that says one is read against its own (noiseOf), and every other row
   * against this. A score better by no more than this is no gain:
   * 22 gains were announced in one evening on a measure of 168,000 rows, one of them 0.0000001, and a path's best
   * came from features replaced by random numbers (the ShareChat run, 2026-12-10).
   */
  noise?: number
  /** Every attempt, in the order of the file: those that failed and those taken back among them. */
  rows: ScoreRow[]
  /** The best of the attempts that count: the first with the best finite score, of those not taken back. A result from outside that is held here is one of them (ScoreRow.outside). */
  best?: ScoreRow
  /** The best of the attempts that count and were made here: `best` itself, unless that one is a result from outside. */
  own?: ScoreRow
  /**
   * What the best row says it breaks: a rule of the task about what a result may use (`"breaks": "the rule"` in the
   * row). Such a result is a result of the work and counts as the best of its measure; what it says is shown beside
   * the score, because for the task it does not count. A run held itself to the rule of a competition for nine hours
   * and stood at what such a model can reach, 0.8416; told that the rule was no limit on what to try, it had 0.879
   * in three minutes and 0.922 in an hour, under a measure of its own, and nothing but the name of that measure said
   * which of the two scores the competition would take (the ShareChat run, 2026-12-11). Some scores keep the
   * rules of a task and some do not, and that is no reason not to attempt them.
   */
  breaks?: string
  /** How many attempts there are, how many of them failed (their score is NaN or infinite), and how many came with no score. */
  tried: number; failed: number; unscored: number
  /** The rows that later rows took back, also of rows that are not among those read. */
  taken: Set<number>
}
/** A row's few words, for where they are repeated: inside a sentence of Rogue Scientist's, without the full stop that ended them. */
const wordsOf = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().replace(/[\s.;,:]+$/, "").slice(0, 140) : "")
/**
 * Which rows of a reading were a best when they were written, in two kinds. `real`: the first row that counts, and
 * each row better than the last of these by more than the noise it is read against (noiseOf). `near`: a row better than every
 * row before it, and not by more than the noise over the last real one. For `near` rows, `over` is that last real
 * row. With no noise said, every new best is real. Small steps add up: the tenth of them is real when it stands
 * more than the noise above the last real best.
 */
export function bestSteps(read: Pick<ScoreRead, "rows" | "goal" | "noise">): { real: Set<number>; near: Map<number, { n: number; score: number }>; first?: number } {
  const real = new Set<number>(), near = new Map<number, { n: number; score: number }>()
  if (!read.goal) return { real, near }
  let best: number | undefined, mark: { n: number; score: number } | undefined, first: number | undefined
  for (const r of read.rows) {
    if (r.out || !Number.isFinite(r.score)) continue
    if (best === undefined || !mark) { first = r.n; real.add(r.n); mark = { n: r.n, score: r.score }; best = r.score; continue }
    if (!beats(r.score, best, read.goal)) continue
    if (beyond(r.score, mark.score, read.goal, noiseOf(r, read))) { real.add(r.n); mark = { n: r.n, score: r.score } } else near.set(r.n, mark)
    best = r.score
  }
  return { real, near, ...(first !== undefined ? { first } : {}) }
}

/**
 * What a score file measures, row by row: give it each row in order and it says the measure there is after it.
 *
 * The measure is what the last row with a number calls it ("name"). Where an agent leads research paths, it is the
 * last such row of the one that leads: a row that names a path ("path") and gives a number under another name stays
 * in the record and changes nothing. In a live run (ShareChat, 2026-12-11) a path wrote the difference between two
 * models, 0.000033, as a score under a name of its own, beside 409 scores of the development measure. The whole
 * file was read as that measure at once: the chart and the best were of one row, the one that led was woken with
 * "A real gain: path ... wrote a score of 0.0000330716618", what had been said of the standstill ten minutes
 * before was forgotten, and the one that led wrote four rows to bring its measure back, the best row among them a
 * second time. The path did it again two rows later. Until a row that names no path has given a number a name,
 * every such row counts as before: an agent that works alone, and paths that write before the one that leads has.
 */
export function measureSteps(column = "score"): (row: Record<string, unknown>) => string | undefined {
  let measure: string | undefined, led = false
  return row => {
    const own = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined
    if (typeof row[column] !== "number" || !own) return measure
    const path = typeof row.path === "string" && !!row.path.trim()
    if (!path) { measure = own; led = true } else if (!led) measure = own
    return measure
  }
}

/**
 * The one reader of a score file, given its rows with the row of the file each is. A row that says
 * `{"retracts": N, "note": "why"}` takes back row N of the file, an earlier one: its score no longer counts, and the
 * best is the best of the rest. So does a row the judge disproved (`disproved`, kept in the Rogue Scientist home), as long
 * as it is the same attempt. A score that is NaN or infinite is an attempt that was made
 * and failed: tried, and never the best. `goal` is the board's, when it says; otherwise the file's. `taken`: the rows
 * taken back as a feed counted them over every row it read (src/board/feed.ts), the rows it no longer holds and the
 * lists of rows among them; when it is given, the rows' own "retracts" are not read again.
 */
export function readScore(rows: Iterable<{ n: number; row: Record<string, unknown> }>, o: { disproved?: Disproved[]; column?: string; goal?: "min" | "max"; taken?: Map<number, string> } = {}): ScoreRead {
  const column = o.column ?? "score", tried: ScoreRow[] = [], back = new Map<number, string>()
  if (o.taken) for (const [k, why] of o.taken) back.set(k, wordsOf(why))
  let goal: "min" | "max" | undefined, baseline: number | undefined, name: string | undefined
  // What the number is called by the last row that had a number, of the one that leads where it has said
  // (measureSteps). A row with a note and no score may carry a name of its own, and names nothing that is measured:
  // paths wrote 31 such rows under 18 names beside 399 scores all called "Full score", the last row of the file
  // among them (a live run of Squares, 2026-12-10).
  let measure: string | undefined
  const step = measureSteps(column)
  // The noise each measure was said to have, by its name ("" where no name was said yet), and the row that said
  // it: one that was taken back says nothing. A row with no score says the noise of the measure there is then,
  // or of one it names that a row with a score has named before.
  const noised: Array<{ n: number; of: string; noise: number; own: boolean }> = [], named = new Set<string>()
  for (const { n, row } of rows) {
    if (row.goal === "min" || row.goal === "max") goal = row.goal
    if (typeof row.baseline === "number" && Number.isFinite(row.baseline)) baseline = row.baseline
    const own = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined
    if (own) name = own
    // only an earlier row can be taken back, and the first row that takes one back says why
    if (!o.taken) for (const k of Array.isArray(row.retracts) ? row.retracts as unknown[] : [row.retracts]) if (typeof k === "number" && Number.isInteger(k) && k >= 1 && k < n && !back.has(k)) back.set(k, wordsOf(row.note))
    const v = row[column]
    measure = step(row)
    if (typeof v === "number" && own) named.add(own)
    // a row is of the measure it names itself, where a number was given that name; otherwise of the measure there is
    const of = own && named.has(own) ? own : measure
    if (typeof row.noise === "number" && Number.isFinite(row.noise) && row.noise >= 0) noised.push({ n, of: of ?? "", noise: row.noise, own: typeof v === "number" })
    if (typeof v === "number") { tried.push({ n, score: v, row, ...(of ? { of } : {}) }) }
    // An attempt that ended without a score is still an attempt: an agent wrote such a row with a note and no
    // "score" at all (806 of 1,000 packings accepted, so nothing to count), and the list then said "1 tried".
    // A row that only takes another back, or only names the score, is not one.
    else if ((v === undefined || v === null) && row.retracts === undefined && typeof row.note === "string" && row.note.trim()) tried.push({ n, score: NaN, row, none: true })
  }
  const judged = Map.groupBy(o.disproved ?? [], d => d.n)
  for (const t of tried) {
    if (t.row.origin === "outside") t.outside = { source: wordsOf(t.row.source) }
    if (back.has(t.n)) t.out = { by: "file", why: back.get(t.n)! }
    else if (t.row.origin === "reference") t.out = { by: "reference", why: wordsOf(t.row.source) }
    else {
      const d = judged.get(t.n)?.find(d => d.score === t.score && d.hash === rowHash(t.row))
      if (d) t.out = { by: "judge", why: d.judged ?? "" }
      // The measure is the one the last row with a number names (measureSteps). A row written under another name stays in the
      // record, with its number, and counts toward nothing: not the best, not the gain, not the scale of the chart.
      // A row with no score has no number to keep out, and one written before any name was said is of the measure
      // there is.
      else if (column === "score" && !t.none && measure && t.of && t.of !== measure) t.out = { by: "measure", why: t.of }
    }
  }
  goal = o.goal ?? goal
  let best: ScoreRow | undefined, own: ScoreRow | undefined
  if (goal) for (const t of tried) if (!t.out && Number.isFinite(t.score)) {
    if (!best || beats(t.score, best.score, goal)) best = t
    if (!t.outside && (!own || beats(t.score, own.score, goal))) own = t
  }
  // The noise of a measure: what the first row with a score said of it (the baseline's), and after that only what
  // a row with no score says anew. A later row with a score says the noise of its own score (noiseOf), which is
  // not the measure's: a checker wrote the paired noise of each attempt against the best before it into its row,
  // 0.00006 for one blend and 0.0014 for another, and the rows of a path that said none were read against the
  // 0.00006 of the row before them, each step of 0.00008 a gain (a live run of ShareChat, 2026-12-11).
  const noises = new Map<string, number>()
  for (const x of noised) if (!back.has(x.n) && (!x.own || !noises.has(x.of))) noises.set(x.of, x.noise)
  // rows written before any name was said are of the measure there is, and so is the noise they said
  const noise = column === "score" ? noises.get(measure ?? "") ?? noises.get("") : undefined
  const breaks = breaksOf(best?.row)
  return { goal, baseline, name: column === "score" ? measure ?? name : name, ...(noise !== undefined ? { noise } : {}), ...(breaks ? { breaks } : {}), rows: tried, best, ...(own ? { own } : {}), tried: tried.length, failed: tried.filter(t => !t.none && !Number.isFinite(t.score)).length, unscored: tried.filter(t => t.none).length, taken: new Set(back.keys()) }
}
/** What a row says its result breaks, a rule of the task about what a result may use: nothing where it says none. */
export function breaksOf(row: Record<string, unknown> | undefined): string | undefined {
  const said = row?.breaks
  return typeof said === "string" && said.trim() ? wordsOf(said) : undefined
}
/** Why a row does not count, in a few words. */
export const outWords = (out: NonNullable<ScoreRow["out"]>) => (out.by === "measure" ? `measured another way, not counted: ${out.why}` : out.by === "reference" ? `a number reported outside, not held here${out.why ? `: ${out.why}` : ""}` : out.by === "file" ? `taken back${out.why ? `: ${out.why}` : ""}` : `disproved: the judge printed ${out.why || "another number"}`)
/** Where a row that counts is from, when it is a result from outside held here: the label beside it, in a few words. */
export const outsideWords = (o: NonNullable<ScoreRow["outside"]>) => `from outside${o.source ? `: ${o.source}` : ""}`
/** Whether one of the cached extremes still counts, even after its row leaves the visible history. */
const outOf = (read: ScoreRead, disproved: Disproved[], e: Extreme) => {
  const row = e.row
  return read.taken.has(e.at) || row?.origin === "reference" || (!!row && disproved.some(d => d.n === e.at && d.score === e.v && d.hash === rowHash(row)))
    // a row no longer held that says itself what its number is called, where the file now calls it something else
    || (!!row && !!read.name && typeof row.name === "string" && !!row.name.trim() && row.name.trim() !== read.name)
}

/** The best attempt that counts, as a score panel names it: its score, its row of the file, which run it is of, and its row. */
export interface ScoreBest { score: number; n: number; run: number; row: Record<string, unknown> }
/** A score counted over everything read: what a score panel's figures, its notes and its list of attempts say. */
export interface ScoreCount {
  /** Each run's rows held, read by readScore. */
  reads: ScoreRead[]
  best?: ScoreBest
  tried: number; failed: number
  /** The attempts that came with no score, of the rows held. */
  unscored: number
  /** Every one of the best values a long file keeps is taken back or disproved: a better one that counts may stand in a row no longer held. */
  unsure: boolean
  /** The rows that do not count, in the order of the file: those held, and those no longer held that a later row took back. */
  outs: Array<{ run: number; n: number; score?: number; out: NonNullable<ScoreRow["out"]> }>
}
/**
 * The score of a source as the judge counts it, over everything read. Of a long file the rows held are read by
 * readScore, with what was taken back over every row read; the best of the rows no longer held is the first of the
 * few best values the feed kept (src/board/feed.ts) that still counts, so that when the best row is taken back the
 * next best is found, and the panel, the judge and the memory of the directory name the same row.
 */
export function scoreCount(panel: Extract<Panel, { type: "score" }>, data: SourceData): ScoreCount {
  // counted once for a source as it was read and a panel: the Board asks for it several times each time it is drawn,
  // and a source is a new one whenever its files were read anew (Feed.look). What is handed out is for reading only.
  let counted = countCache.get(data)?.get(panel)
  if (counted) return counted
  counted = countScore(panel, data)
  if (!countCache.has(data)) countCache.set(data, new WeakMap())
  countCache.get(data)!.set(panel, counted)
  return counted
}
const countCache = new WeakMap<SourceData, WeakMap<Panel, ScoreCount>>()
function countScore(panel: Extract<Panel, { type: "score" }>, data: SourceData): ScoreCount {
  const disproved = data.disproved ?? [], lower = panel.goal === "min", better = (a: number, b: number) => beats(a, b, panel.goal)
  let best: ScoreBest | undefined, tried = 0, failed = 0, unscored = 0, unsure = false
  const outs: ScoreCount["outs"] = []
  const reads = data.runs.map((r, k) => {
    const t = r.table, read = readScore(rowsOf(t), { disproved, column: panel.column, goal: panel.goal, taken: t.taken })
    const s = t.cut ? statsOf(t, panel.column) : undefined
    tried += s ? s.count : read.tried; failed += s ? s.bad : read.failed; unscored += read.unscored
    let b: ScoreBest | undefined = read.best ? { score: read.best.score, n: read.best.n, run: k, row: read.best.row } : undefined
    if (s) {
      const ends = (lower ? s.lows : s.highs) ?? [], e = ends.find(e => !outOf(read, disproved, e))
      if (e && (!b || better(e.v, b.score) || (e.v === b.score && e.at < b.n))) b = { score: e.v, n: e.at, run: k, row: e.row ?? {} }
      // not where every row with a score is held: the best of those is then the best of the file
      if (!e && ends.length >= EXTREMES && s.count - s.bad > EXTREMES && !(t.scored && panel.column === "score")) unsure = true
      // what a later row took back before the rows held begin, with its score when it is one of the values kept
      const first = linesOf(t)[0] ?? Infinity, known = new Map([...(s.lows ?? []), ...(s.highs ?? [])].map(e => [e.at, e] as const))
      // where the rows with a score are held from the start of the file, a row no longer held may lie anywhere among them
      const held = t.scored ? new Set(linesOf(t)) : undefined
      for (const [n, why] of t.taken ?? []) if (held ? !held.has(n) : n < first) outs.push({ run: k, n, score: known.get(n)?.v, out: { by: "file", why: wordsOf(why) } })
      for (const d of disproved) {
        const e = known.get(d.n)
        if (d.n < first && !read.taken.has(d.n) && e?.row && e.v === d.score && d.hash === rowHash(e.row)) outs.push({ run: k, n: d.n, score: d.score, out: { by: "judge", why: d.judged ?? "" } })
      }
    }
    for (const a of read.rows) if (a.out) outs.push({ run: k, n: a.n, score: a.score, out: a.out })
    if (b && (!best || better(b.score, best.score))) best = b
    return read
  })
  outs.sort((a, b) => a.run - b.run || a.n - b.n)
  return { reads, best, tried, failed, unscored, unsure, outs }
}
/**
 * A source as the score is counted: the rows that do not count (taken back, or disproved by the judge) keep everything
 * but their score, and the lowest, the highest and the latest score are of the rows that count. What a score panel
 * draws its chart from, and what any other panel of the score file is drawn from: a plot of it said 1.5 was the best
 * where the judge and the memory said 2.18.
 */
export function onlyCounted(data: SourceData, column = "score", goal?: "min" | "max"): SourceData {
  const disproved = data.disproved ?? []
  let changed = false
  const runs = data.runs.map(r => {
    const t = r.table, read = readScore(rowsOf(t), { disproved, column, goal, taken: t.taken })
    const outs = read.rows.filter(a => a.out), ids = new Set(outs.map(a => a.n))
    const original = t.stats?.get(column), unretracted = column === "score" ? t.unretractedScore : undefined
    const base = unretracted ?? original
    const off = (e: Extreme) => outOf(read, disproved, e)
    // a row that came with no score holds no number in this column and was never counted in it: nothing of it is
    // taken from the counts (12 layouts of others written with a note and no score made the count of bad rows -7)
    const removed = new Map(outs.filter(a => !a.none && (!unretracted || a.out?.by === "judge" || a.out?.by === "reference" || a.out?.by === "measure")).map(a => [a.n, a.score]))
    if (column === "score") {
      for (const [n, score] of t.matchedDisproved ?? []) if (!unretracted || !read.taken.has(n)) removed.set(n, score)
    }
    if (base && t.cut) {
      for (const end of [...(base.lows ?? []), ...(base.highs ?? [])]) if (off(end)) removed.set(end.at, end.v)
      if (base.lastAt !== undefined && base.last !== undefined && read.taken.has(base.lastAt)) removed.set(base.lastAt, base.last)
      if (base.badAt !== undefined && read.taken.has(base.badAt) && !removed.has(base.badAt)) removed.set(base.badAt, NaN)
    }
    if (!ids.size && !removed.size && !unretracted) return r
    changed = true
    const at = linesOf(t)
    const rows = ids.size ? t.rows.map((row, i) => { if (!ids.has(at[i]!)) return row; const { [column]: _score, ...rest } = row; return rest }) : t.rows
    const corrected = base && t.cut && !removed.size ? base : statsOf({ ...t, rows, stats: undefined }, column)
    const stats = t.stats && new Map(t.stats).set(column, base && t.cut && removed.size ? withoutScores(base, corrected, removed) : corrected)
    return { ...r, table: { ...t, rows, stats } }
  })
  return changed ? { ...data, runs } : data
}

/** Drop known exclusions from a clipped history. The rows held can supply extremes when all the cached ones are gone. */
function withoutScores(base: ColumnStats, held: ColumnStats, removed: Map<number, number>): ColumnStats {
  const lows = base.lows?.filter(e => !removed.has(e.at)), highs = base.highs?.filter(e => !removed.has(e.at))
  const lo = lows?.length ? lows : held.lows, hi = highs?.length ? highs : held.highs
  const last = base.lastAt !== undefined && removed.has(base.lastAt) ? { last: held.last, lastAt: held.lastAt } : {}
  const count = base.count - removed.size, removedBad = [...removed.values()].filter(v => !Number.isFinite(v)).length, bad = base.bad - removedBad
  const firstBadRemoved = base.badAt !== undefined && removed.has(base.badAt)
  const before = base.badAt !== undefined && base.before !== undefined && !firstBadRemoved
    ? base.before - [...removed.keys()].filter(n => n < base.badAt!).length : undefined
  const badAt = bad === held.bad ? held.badAt : firstBadRemoved ? undefined : base.badAt
  const kinds = bad === held.bad ? held.kinds : removedBad ? [] : base.kinds
  return { ...base, count, bad, badAt, before, kinds, lows: lo, highs: hi, min: lo?.[0]?.v, minAt: lo?.[0]?.at, max: hi?.[0]?.v, maxAt: hi?.[0]?.at, ...last }
}

/** Whether a cell holds a value a `where` names: a file may write 1000000 where the board wrote "1000000", and that is one value. */
const sameCell = (a: Cell | undefined, b: Cell) => a !== undefined && (a === b || String(a) === String(b))
const cellText = (v: Cell) => (typeof v === "number" ? precise(v) : v)
/** What each panel read of each source, while the source is the same: a board is drawn, measured and saved from the same reading. */
const panelCache = new WeakMap<SourceData, WeakMap<Panel, SourceData>>()
/**
 * The rows one panel draws from a source. Of the score file only the attempts that count (onlyCounted): a plot of it
 * drew a row taken back as the best where the judge named another. Then only the rows its "where" keeps, and with
 * "by" a run for each value of that column, named by the value: a benchmark that writes every measurement to one
 * file is drawn as a line, a row or a bar for each method. Everything that reads a panel's rows reads them through
 * this (the pane, what is saved for the agent, the checks of a board handed over), so that they agree.
 */
export function panelData(panel: Panel, data: SourceData): SourceData {
  let cached = panelCache.get(data)?.get(panel)
  if (cached) return cached
  cached = splitData(panel, panel.source === SCORE_FILE && panel.type !== "score" && panel.type !== "images" ? onlyCounted(data) : data)
  if (!panelCache.has(data)) panelCache.set(data, new WeakMap())
  panelCache.get(data)!.set(panel, cached)
  return cached
}
function splitData(panel: Panel, d: SourceData): SourceData {
  const where = whereOf(panel), by = byOf(panel), keys = where ? Object.entries(where) : []
  if ((!keys.length && !by) || d.error || d.pictures) return d
  const groups: Array<{ run: Run; value?: Cell; rows: Row[]; lines: number[] }> = []
  const needed = columnsOf(panel)
  let of = 0, without = 0
  // The values of the column the rows are split by that "where" does not name, where it names some: a board that
  // listed four paths went on drawing those four when thirteen had rows, the best of them not among the four (the
  // ShareChat run, 2026-12-10). Said under the panel, so the person and the agent read that it is a part.
  const others = by && keys.some(([c]) => c === by) ? keys.filter(([c]) => c !== by) : undefined
  const unnamed = new Set<string>()
  for (const r of d.runs) {
    const t = r.table, at = linesOf(t), mine = new Map<string, (typeof groups)[number]>()
    of += t.total
    t.rows.forEach((row, i) => {
      if (!keys.every(([c, v]) => (Array.isArray(v) ? v : [v]).some(x => sameCell(row[c], x)))) {
        if (others && row[by!] !== undefined && others.every(([c, v]) => (Array.isArray(v) ? v : [v]).some(x => sameCell(row[c], x))) && needed.some(c => typeof row[c] === "number")) unnamed.add(cellText(row[by!]!))
        return
      }
      const value = by ? row[by] : undefined
      // a row with nothing in the column it is split by belongs to no line: said when it had something to draw
      if (by && value === undefined) { if (needed.some(c => typeof row[c] === "number")) without++; return }
      const key = value === undefined ? "" : String(value)
      let g = mine.get(key)
      if (!g) mine.set(key, (g = { run: r, value, rows: [], lines: [] }))
      g.rows.push(row); g.lines.push(at[i]!)
    })
    // numbers in order, as a scale reads them; words in the order they first came
    const values = settingValues([...mine.values()].flatMap(g => (g.value === undefined ? [] : [g.value])))
    groups.push(...(by ? values.map(v => mine.get(String(v))!) : [...mine.values()]))
  }
  // a value found in two runs is named with its run: two files of one benchmark that each time the same methods
  const twice = by && d.runs.length > 1 && new Set(groups.map(g => String(g.value))).size < groups.length
  const runs: Run[] = groups.map(g => ({
    name: g.value === undefined ? g.run.name : twice ? `${g.run.name} · ${cellText(g.value)}` : cellText(g.value),
    paths: g.run.paths,
    table: { columns: g.run.table.columns, rows: g.rows, lines: g.lines, total: g.rows.length, cut: g.run.table.cut, mtime: g.run.table.mtime, files: g.run.table.files },
  }))
  const notes = [...readNotes(d)]
  if (without) notes.push(`${precise(without)} ${without === 1 ? "row has" : "rows have"} no ${by} and ${without === 1 ? "is" : "are"} left out`)
  if (unnamed.size) { const names = [...unnamed]; notes.push(`${precise(names.length)} other ${names.length === 1 ? `value of ${by} has` : `values of ${by} have`} rows here and ${names.length === 1 ? "is" : "are"} not drawn: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${precise(names.length - 3)} more` : ""}`) }
  return { ...d, runs, notes, only: keys.length ? { what: whereWords(where!), of } : undefined }
}

/** What a score panel shows: the figures an experiment is judged by, and its attempts over time. */
export interface ScoreView {
  figures: Metric[]
  plot: PlotView
  /** The level to beat, when the board named one. */
  baseline?: number
  /** In one line: whether the baseline has been beaten. */
  verdict: string
  beaten: boolean
  /** What the latest attempts tried, newest first, and after them the best attempt when it is not one of those. Empty when no row says what it tried. */
  attempts: Attempt[]
}
/** One attempt as its row tells it: which row of the file it is (from 1), its score, and what it tried. */
export interface Attempt { n: number; score: string; note: string; best: boolean }
/** How many of the latest attempts a score panel names under its chart. */
export const ATTEMPTS_SHOWN = 3
/**
 * The latest attempts of a score, newest first, then the best one when it is not among them. Only when a row says
 * in words what it tried: without that, a list of numbers would repeat the dots of the chart. The best is the one
 * the score panel counted over everything read (scoreCount), and only that row is marked: of a long file it may be a
 * row no longer held, and it is then named with the note the feed kept of it. Marking the best of the rows held
 * instead put the star on a row the figure above it did not name.
 */
export function attemptsOf(panel: Extract<Panel, { type: "score" }>, data: SourceData, most = ATTEMPTS_SHOWN, count = scoreCount(panel, data)): Attempt[] {
  const column = panel.note ?? "note", said = (row: Record<string, unknown>) => row[column] !== undefined && String(row[column]).trim() !== ""
  // read as the judge reads them: a row taken back, or disproved, says so and is never the best; a NaN is an attempt
  const rows = count.reads.flatMap((read, k) => read.rows.map(a => ({ ...a, k, run: data.runs.length > 1 ? data.runs[k]!.name : "" })))
  const best = count.best
  if (!rows.some(a => said(a.row)) && !(best && said(best.row))) return []
  const top = !best ? undefined : rows.find(a => a.k === best.run && a.n === best.n) ?? { n: best.n, score: best.score, row: best.row, k: best.run, run: data.runs.length > 1 ? data.runs[best.run]!.name : "" }
  const picked = rows.slice(-most).reverse()
  if (top && !picked.includes(top)) picked.push(top)
  const scores = sameDecimals(preciseAll(picked.map(a => a.score)))
  return picked.map((a, k) => { const note = a.row[column]; return { n: a.n, score: scores[k]!, note: [a.run, note === undefined ? "" : String(note).replace(/\s+/g, " ").trim(), a.out ? outWords(a.out) : a.outside ? outsideWords(a.outside) : ""].filter(Boolean).join(" · "), best: a === top } })
}
/**
 * The score of an experiment. Every figure is counted from the rows: the best value, how many values there are and
 * how many of them are better than the baseline. The gain is the baseline less the best (or the other way round
 * when higher is better) and is written only when there is one. Best and baseline are written with as many digits
 * as it takes to tell them apart, up to all a number holds, and the three with the same number of decimals.
 *
 * The rows are read as the judge reads them (readScore): a row taken back or disproved is not the best and is not
 * drawn, and a NaN is an attempt that failed. Of a long file the best and the count are over everything read, the
 * rows no longer held included, so that the panel and the judge name the same best row.
 */
export function scoreView(panel: Extract<Panel, { type: "score" }>, data: SourceData, ask: PlotAsk = {}): ScoreView {
  return viewOf(scoreViews, panel, data, ask, () => scoreOf(panel, data, ask))
}
function scoreOf(panel: Extract<Panel, { type: "score" }>, data: SourceData, ask: PlotAsk = {}): ScoreView {
  const base = panel.baseline, lower = panel.goal === "min"
  const count = scoreCount(panel, data), { reads, tried, failed, unscored } = count, best = count.best?.score
  // the chart is of the attempts that count: one taken back, or disproved, is not drawn among them, and the best line
  // does not start from it
  // along the bottom the attempts stand in their order, each by the number the list of attempts names it by, and not
  // by the time it was written: a person looks from a dot to its row in the list, and an hour in which nothing was
  // tried is not a stretch of the chart
  const plot = plotOf({ type: "plot", title: panel.title, source: panel.source, y: [panel.column], best: panel.goal }, onlyCounted(data, panel.column, panel.goal), { log: ask.log, zoom: ask.zoom, hold: base })
  if (plot.x === "row") plot.x = "attempt"
  // of a long score file every row with a score is held where there is room for them: the chart is then of the whole
  // run, and nothing of it is "not shown"
  const whole = panel.column === "score" && data.runs.every(r => !r.table.cut || r.table.scored)
  if (whole) plot.notes = plot.notes.filter(n => n !== EARLIER_NOT_SHOWN)
  // what does not count is said under the chart, the latest first
  // the rows of another measure are said in one line, by what each number was called: there may be hundreds
  const elsewhere = new Map<string, number>()
  for (const o of count.outs) if (o.out.by === "measure") elsewhere.set(o.out.why, (elsewhere.get(o.out.why) ?? 0) + 1)
  if (elsewhere.size) { const n = [...elsewhere.values()].reduce((a, b) => a + b, 0); plot.notes.push(`${precise(n)} ${n === 1 ? "row was" : "rows were"} measured another way and ${n === 1 ? "is" : "are"} not counted here: ${[...elsewhere].map(([what, k]) => `${what} (${precise(k)})`).join(", ")}`) }
  // what the best row says it breaks is said in its words: the score is a result of the work, and not one the task counts
  if (panel.column === "score" && reads.length === 1 && reads[0]!.breaks) plot.notes.push(`The best row says it breaks a rule of the task: ${reads[0]!.breaks}. It is a result of the work, and not one the task counts.`)
  // the noise of the measure, where the file says it, and how many bests lay within it: those are no gains
  if (panel.column === "score" && reads.length === 1 && reads[0]!.noise !== undefined) {
    const noise = reads[0]!.noise, steps = bestSteps({ rows: reads[0]!.rows, goal: panel.goal, noise }), near = steps.near.size
    // and none of them is a star of the chart, where every row that counts is drawn
    const counted = reads[0]!.rows.filter(r => !r.out && Number.isFinite(r.score)), line = plot.lines[0]
    if (near && plot.lines.length === 1 && line?.every?.length === counted.length) line.near = counted.map(r => steps.near.has(r.n))
    plot.notes.push(`The noise of this measure is ${precise(noise)}, as the score file says${near ? `: ${precise(near)} ${near === 1 ? "best was" : "bests were"} better than the last gain by no more than the noise ${near === 1 ? "its row is" : "their rows are"} read against and ${near === 1 ? "is" : "are"} not counted as ${near === 1 ? "a gain" : "gains"}` : ""}.`)
  }
  const outs = count.outs.filter(o => o.out.by !== "reference" && o.out.by !== "measure")
  for (const o of outs.slice(-3).reverse()) plot.notes.push(`${data.runs.length > 1 ? `${data.runs[o.run]!.name}: ` : ""}row ${precise(o.n)}${o.score === undefined ? "" : ` (${precise(o.score)})`} ${o.out.by === "file" ? `is taken back${o.out.why ? `: ${o.out.why}` : ""}` : `does not count: the judge printed ${o.out.why || "another number"}`}`)
  if (outs.length > 3) plot.notes.push(`${outs.length - 3} more rows are taken back or disproved`)
  if (count.unsure) plot.notes.push(`the best is of the latest rows: the ${EXTREMES} best scores kept of the rows before them are all taken back or disproved`)
  const counted = reads.flatMap(read => read.rows.flatMap(a => (!a.out && Number.isFinite(a.score) ? [a.score] : [])))
  const better = base === undefined ? 0 : counted.filter(v => beats(v, base, panel.goal)).length
  // of a long file only the rows held can be compared with the baseline, and the label says how many those are
  const cut = !whole && data.runs.some(r => r.table.cut), held = reads.reduce((n, read) => n + read.tried, 0)
  const gain = best === undefined || base === undefined ? undefined : lower ? base - best : best - base
  const first = reads.length === 1 ? reads[0]?.rows[0] : undefined
  if (panel.source === SCORE_FILE && base !== undefined && best !== undefined && first?.n === 1 && !first.out &&
      Number.isFinite(first.score) && first.score === first.row.baseline && first.score !== base) {
    const runGain = lower ? first.score - best : best - first.score
    if (beats(best, first.score, panel.goal)) plot.notes.push(`Best is ${precise(runGain)} ${lower ? "lower" : "higher"} than the starting score of ${precise(first.score)}.`)
  }
  const beaten = best !== undefined && base !== undefined && beats(best, base, panel.goal)
  const [bestText, baseText, gainText] = sameDecimals([...preciseAll([best, base]), beaten ? precise(gain!) : ""])
  // The best is the best result held, wherever it is from: where that one came from outside the label says so, and
  // the best made here stands beside it. Of a long file only the rows held say where a row is from.
  const rowOf = (b: ScoreBest | undefined) => (b ? reads[b.run]?.rows.find(a => a.n === b.n) : undefined)
  const bestOutside = !!rowOf(count.best)?.outside || count.best?.row.origin === "outside"
  const made = reads.flatMap(read => (read.own ? [read.own.score] : [])).reduce<number | undefined>((b, v) => (b === undefined || beats(v, b, panel.goal) ? v : b), undefined)
  const figures: Metric[] = [{ label: bestOutside ? "best so far, from outside" : "best so far", value: best === undefined ? "no value yet" : bestText!, tone: best === undefined ? "faint" : beaten ? "good" : undefined }] // no small trend under it: the chart below is that trend, large
  if (base !== undefined) {
    figures.push({ label: "baseline", value: baseText! })
    figures.push({ label: beaten && base !== 0 ? `gain (${shortAll([(gain! / Math.abs(base)) * 100], 3)[0]} %)` : "gain", value: beaten ? gainText! : "none yet", tone: beaten ? "good" : "faint" })
  }
  if (bestOutside && made !== undefined) figures.push({ label: cut ? "made here (latest rows)" : "made here", value: precise(made) })
  // a result from outside that is held and is not the best stands beside the best, with its label
  const brought = bestOutside ? [] : reads.flatMap(read => read.rows.filter(a => a.outside && !a.out && Number.isFinite(a.score)))
  if (brought.length) figures.push({ label: cut ? "from outside (latest rows)" : "from outside", value: precise(brought.reduce((b, a) => (beats(a.score, b.score, panel.goal) ? a : b)).score) })
  // a number that was only reported outside is no result held here: it stands beside the work, as a number to compare with
  const references = reads.flatMap(read => read.rows.filter(a => a.out?.by === "reference" && Number.isFinite(a.score)))
  if (references.length) figures.push({ label: cut ? "reported outside (latest rows)" : "reported outside", value: precise(references.reduce((b, a) => (beats(a.score, b.score, panel.goal) ? a : b)).score) })
  figures.push({ label: "tried", value: precise(tried) })
  // an attempt that wrote NaN or an infinity was made, and failed: it is counted, and said
  if (failed) figures.push({ label: "failed", value: precise(failed), tone: "warn" })
  // one that gave no score did not fail: it is said apart, and not as a warning
  if (unscored) figures.push({ label: "no score", value: precise(unscored) })
  if (base !== undefined) figures.push({ label: `${lower ? "below" : "above"} the baseline${cut ? ` in the latest ${precise(held)}` : ""}`, value: precise(better), tone: better ? "good" : undefined })
  // the baseline is kept in view: without it the chart could not show how far the attempts are from it. Close up it
  // may lie beyond the scale, and then that is said in place of drawing it where it is not
  const out = !!plot.close && base !== undefined && plot.range !== undefined && (base > plot.range.hi || base < plot.range.lo)
  if (out) plot.notes.push(`close up: the baseline (${baseText}) is ${base! > plot.range!.hi ? "above" : "below"} the scale, and Z shows the whole run`)
  else if (base !== undefined && plot.lines.length) {
    const shown = plot.lines.flatMap(l => l.values), lo = plot.range?.lo ?? Math.min(...shown, ...plot.lines.flatMap(l => l.every ?? [])), hi = plot.range?.hi ?? Math.max(...shown, ...plot.lines.flatMap(l => l.every ?? []))
    const span = Math.max(hi, base) - Math.min(lo, base)
    plot.range = { lo: Math.min(lo, base - (base < lo ? span * 0.06 : 0)), hi: Math.max(hi, base + (base > hi ? span * 0.06 : 0)) }
    // the scale grew to hold the baseline: what was said to lie beyond it is said again for the scale as it is now
    const beyond = plot.notes.findIndex(n => / far (above|below) the scale (is|are) drawn at its edge$/.test(n))
    if (beyond >= 0) {
      const off = plot.lines.flatMap(l => l.every ?? l.values).filter(v => v < plot.range!.lo || v > plot.range!.hi).length
      if (off) plot.notes[beyond] = `${precise(off)} ${off === 1 ? "value" : "values"} far ${lower ? "above" : "below"} the scale ${off === 1 ? "is" : "are"} drawn at its edge`
      else plot.notes.splice(beyond, 1)
    }
  }
  const verdict = best === undefined ? (tried ? `${precise(tried)} tried, none that counts` : "nothing tried yet") : base === undefined ? `${precise(tried)} tried` : beaten ? `the baseline is beaten by ${gainText}` : `${precise(tried)} tried, none ${lower ? "below" : "above"} the baseline`
  return { figures, plot, baseline: out ? undefined : base, verdict, beaten, attempts: attemptsOf(panel, data, ATTEMPTS_SHOWN, count) }
}

/** One square of a layout: its centre, and how far it is turned, in radians. */
export interface Square { x: number; y: number; angle: number }
export interface SquaresView {
  squares: Square[]
  /** The side of every square. */
  size: number
  /** The upright square around all of them: its lower left corner and its side. */
  box: { x: number; y: number; side: number }
  /** How many are not turned by a whole number of quarter turns. */
  turned: number
  /** The part of the square around them that the squares cover, from 0 to 1, taking them not to overlap. */
  covered: number
  /** Which file is drawn, when the source names more than one. */
  run?: string
  mtime: number
  notes: string[]
}
/** The corners of a square, counter-clockwise. */
export const cornersOf = (s: Square, size = 1): Array<readonly [number, number]> => { const h = size / 2, cos = Math.cos(s.angle), sin = Math.sin(s.angle); return [[h, h], [-h, h], [-h, -h], [h, -h]].map(([a, b]) => [s.x + a! * cos - b! * sin, s.y + a! * sin + b! * cos] as const) }
/** A square that stands straight is one turned by a whole number of quarter turns. */
export const straight = (s: Square) => { const q = s.angle / (Math.PI / 2); return Math.abs(q - Math.round(q)) < 1e-9 }
/**
 * A layout of squares as its file holds it now. The square around them is worked out from their corners: it is
 * the smallest upright square that holds every corner, which is what a packing is judged by. Nothing checks that
 * two squares do not overlap: that is for the experiment's own judge, and the picture shows it when they do.
 */
export function squaresView(panel: Extract<Panel, { type: "squares" }>, data: SourceData): SquaresView {
  const notes: string[] = []
  const with_ = data.runs.filter(r => numbers(r.table, panel.x).length && numbers(r.table, panel.y).length)
  const run = [...with_].sort((a, b) => b.table.mtime - a.table.mtime)[0]
  if (with_.length > 1) notes.push(`${with_.length} files match: the one written last is drawn`)
  const squares: Square[] = []
  let left = 0
  for (const row of run?.table.rows ?? []) {
    const x = row[panel.x], y = row[panel.y], a = panel.angle ? row[panel.angle] : 0
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) { left++; continue }
    const angle = typeof a === "number" && Number.isFinite(a) ? a : 0
    squares.push({ x, y, angle: panel.degrees ? (angle * Math.PI) / 180 : angle })
  }
  if (left) notes.push(`${precise(left)} ${left === 1 ? "row has" : "rows have"} no number in ${panel.x} or ${panel.y} and ${left === 1 ? "is" : "are"} not drawn`)
  if (run?.table.cut) notes.push("the file is longer than is read: its last rows are drawn")
  const all = squares.flatMap(s => cornersOf(s, panel.size))
  let x0 = 0, y0 = 0, side = 0
  if (all.length) {
    const xs = all.map(c => c[0]), ys = all.map(c => c[1])
    x0 = Math.min(...xs); y0 = Math.min(...ys); side = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0)
  }
  return { squares, size: panel.size, box: { x: x0, y: y0, side }, turned: squares.filter(s => !straight(s)).length, covered: side > 0 ? (squares.length * panel.size * panel.size) / (side * side) : 0, run: with_.length > 1 ? run?.name : undefined, mtime: run?.table.mtime ?? 0, notes }
}
/** The most values of each setting a heat map draws. */
export const HEAT_MOST = 12
export interface HeatView {
  /** The values of the setting across and of the one down, as they are written, in order. */
  xs: string[]; ys: string[]
  /** The same values as they are in the rows. */
  xv: Cell[]; yv: Cell[]
  /** The best value of each cell, row by row (down, then across); undefined where no row has that pair. */
  cells: Array<Array<number | undefined>>
  /** Each cell's value as written in it: with as many digits as it takes to tell the cells apart, up to ten. */
  texts: string[][]
  /** Where the best cell is, and the smallest and the largest value. */
  best?: { row: number; col: number; value: number }
  lo: number; hi: number
  notes: string[]
}
/** The values a setting takes, in order: as numbers when they all are, otherwise as they first appear. */
function settingValues(cells: Cell[]): Cell[] {
  const seen = new Map<string, Cell>()
  for (const v of cells) if (!seen.has(String(v))) seen.set(String(v), v)
  const all = [...seen.values()]
  return all.every(v => typeof v === "number") ? (all as number[]).sort((a, b) => a - b) : all
}
/**
 * A sweep of two settings as a grid. Every row of every run that names both settings and has a number in the value
 * column counts toward its cell, and a cell holds the best of them: a run that logs every epoch is drawn at its best.
 */
export function heatmapView(panel: Extract<Panel, { type: "heatmap" }>, data: SourceData): HeatView {
  // a value or a setting that is NaN or infinite has no cell and no colour
  const finite = (v: Cell | undefined) => v !== undefined && (typeof v !== "number" || Number.isFinite(v))
  const rows = data.runs.flatMap(r => r.table.rows).filter(r => finite(r[panel.x]) && finite(r[panel.y]) && typeof r[panel.value] === "number" && Number.isFinite(r[panel.value]))
  const notes: string[] = []
  if (data.more) notes.push(`${data.more} more ${data.more === 1 ? "run is" : "runs are"} not read: the last ${data.runs.length} by name are. Write the sweep to one file, or to fewer files`)
  let xs = settingValues(rows.map(r => r[panel.x]!)), ys = settingValues(rows.map(r => r[panel.y]!))
  if (xs.length > HEAT_MOST) { notes.push(`${HEAT_MOST} of ${xs.length} values of ${panel.x} are drawn: the first`); xs = xs.slice(0, HEAT_MOST) }
  if (ys.length > HEAT_MOST) { notes.push(`${HEAT_MOST} of ${ys.length} values of ${panel.y} are drawn: the first`); ys = ys.slice(0, HEAT_MOST) }
  const better = (a: number, b: number) => (panel.goal === "min" ? a < b : a > b)
  const at = new Map<string, number>()
  for (const r of rows) {
    const key = `${String(r[panel.y])}\u0000${String(r[panel.x])}`, v = r[panel.value] as number, was = at.get(key)
    if (was === undefined || better(v, was)) at.set(key, v)
  }
  const cells = ys.map(y => xs.map(x => at.get(`${String(y)}\u0000${String(x)}`)))
  let best: HeatView["best"], lo = Infinity, hi = -Infinity
  cells.forEach((row, r) => row.forEach((v, k) => { if (v === undefined) return; lo = Math.min(lo, v); hi = Math.max(hi, v); if (!best || better(v, best.value)) best = { row: r, col: k, value: v } }))
  // a star on one of seven cells that share the best value read as one winner, and the agent had to explain it (Experiment 011)
  const tied = best ? cells.flat().filter(v => v === best!.value).length : 0
  if (tied > 1) notes.push(`${tied} cells share the best value, ${precise(best!.value)}: the star is on the first of them`)
  // cells are read as a column of runs is, at a glance: 99.833 and not 99.83333333 (Experiment 012)
  const flat = columnAll(cells.flat())
  const texts = cells.map((row, r) => row.map((_, k) => flat[r * xs.length + k]!))
  const label = (v: Cell) => (typeof v === "number" ? precise(v) : v)
  return { xs: xs.map(label), ys: ys.map(label), xv: xs, yv: ys, cells, texts, best, lo: Number.isFinite(lo) ? lo : 0, hi: Number.isFinite(hi) ? hi : 0, notes }
}

/** The most bars a bars panel draws. */
export const BARS_SHOWN = 24
export interface RunBar { name: string; /** Undefined when the run has no finite value to take. */ value?: number; text: string; best: boolean }
export interface BarsView {
  bars: RunBar[]
  /** The value a bar as long as the room reaches: the largest. */
  hi: number
  /** Where every bar starts: zero, or a level under the lowest when from zero the bars would be drawn the same length. */
  base: number
  /** What a bar's length is, in words: "median seconds". */
  what: string
  notes: string[]
  /** Of the notes, those that warn: the column is NaN or infinite in some rows. They come first. */
  warnings: string[]
}
/** A value of a column taken as a panel asks: the latest, the lowest, the highest, the middle, or how many rows have one. */
function takeOf(t: Table, column: string, take: "last" | "min" | "max" | "median" | "count"): number | undefined {
  const s = statsOf(t, column)
  return take === "median" ? medianOf(numbers(t, column)) : take === "min" ? s.min : take === "max" ? s.max : take === "count" ? s.count : s.last
}
const takeWords = (take: "last" | "min" | "max" | "median" | "count", column: string) => (take === "count" ? `rows with a ${column}` : `${take === "last" ? "latest" : take === "min" ? "lowest" : take === "max" ? "highest" : "median"} ${column}`)
/**
 * A bar for each run, or for each value of the column the panel splits its rows by (panelData): one value of each,
 * taken as the panel asks, and drawn again as the files grow. What a comparison of methods at one size is read
 * from: which is fastest, and by how much, at a glance. Every bar starts at zero, so that their lengths compare as
 * their values do; a value below zero has no bar, and that is said. The one exception: values that lie within a
 * twentieth of the largest of each other are bars of one length from zero, a chart that says nothing (four paths
 * between 0.84250 and 0.84265, the ShareChat run, 2026-12-10). Those start at a level under the lowest, as far under
 * it as the highest is above it, and the note under them says where they start.
 */
export function barsView(panel: Extract<Panel, { type: "bars" }>, data: SourceData): BarsView {
  const take = panel.take ?? "last", goal = panel.goal
  let of = data.runs.map(r => { const v = takeOf(r.table, panel.value, take); return { name: r.name, value: v !== undefined && Number.isFinite(v) ? v : undefined, cut: r.table.cut, total: r.table.total, mtime: r.table.mtime } })
  const better = (a: number, b: number) => (goal === "min" ? a < b : a > b)
  if (panel.order === "best" && goal) of = [...of].sort((a, b) => (a.value === undefined ? (b.value === undefined ? 0 : 1) : b.value === undefined ? -1 : goal === "min" ? a.value - b.value : b.value - a.value))
  const notes: string[] = []
  if (of.length > BARS_SHOWN) { notes.push(`${precise(of.length - BARS_SHOWN)} more ${of.length - BARS_SHOWN === 1 ? "bar is" : "bars are"} not drawn: the ${panel.order === "best" && goal ? "best" : "first"} ${BARS_SHOWN} are`); of = of.slice(0, BARS_SHOWN) }
  let best = -1
  if (goal) of.forEach((o, i) => { if (o.value !== undefined && (best < 0 || better(o.value, of[best]!.value!))) best = i })
  const texts = columnAll(of.map(o => o.value))
  const tied = best < 0 ? 0 : of.filter(o => o.value === of[best]!.value).length
  if (tied > 1) {
    const top = of[best]!.value, star = starOfTied(of, best, o => o.value === top, of.every(o => o.total <= 1), o => o.mtime)
    best = star.best
    notes.push(`${tied} bars share the best value, ${precise(top!)}: the star is on ${star.where}`)
  }
  const below = of.filter(o => o.value !== undefined && o.value < 0).length
  if (below) notes.push(`${below === 1 ? "a value" : `${precise(below)} values`} below zero ${below === 1 ? "has" : "have"} no bar: the bars start at zero`)
  const none = of.filter(o => o.value === undefined)
  if (none.length && none.length < of.length) notes.push(`no bar for ${none.slice(0, 3).map(o => o.name).join(", ")}${none.length > 3 ? ` and ${precise(none.length - 3)} more` : ""}: no number in "${panel.value}" to take`)
  if (take === "median" && of.some(o => o.cut)) notes.push(`a median is of the latest rows of a long file`)
  notes.push(...readNotes(data))
  const warnings = oddNotes(data, [panel.value])
  notes.unshift(...warnings)
  const values = of.flatMap(o => (o.value === undefined ? [] : [o.value]))
  const hi = Math.max(0, ...values), lo = values.length ? Math.min(...values) : 0
  const close = values.length > 1 && lo > 0 && hi > lo && hi - lo < hi / 20
  const base = close ? lo - (hi - lo) : 0
  if (close) notes.splice(warnings.length, 0, `the bars start at ${precise(base)}, not at zero: the highest is ${precise(hi - lo)} above the lowest, and from zero the bars would be drawn the same length`)
  return { bars: of.map((o, i) => ({ name: o.name, value: o.value, text: texts[i]!, best: i === best })), hi, base, what: takeWords(take, panel.value), notes, warnings }
}

/**
 * The sources read up to 144 runs: a heat map's, whose runs are each a cell, and a table ranked best first, which
 * read the last 24 of 30 attempts by name, so the first six could never be among the best it showed (Experiment 014).
 * A plot with a goal colours the runs that reached the best values, and is read as wide for the same reason.
 */
export const wideSources = (board: Board | undefined): string[] => [...new Set((board?.panels ?? []).filter(p => p.type === "heatmap" || ((p.type === "runs" || p.type === "bars") && p.order === "best") || (p.type === "plot" && !!p.goal)).map(p => p.source))]
/** The sources of a board that name pictures: their files are listed and not read as rows. */
export const pictureSources = (board: Board | undefined): string[] => [...new Set((board?.panels ?? []).filter(p => p.type === "images").map(p => p.source))]
/** Of those, the ones whose pictures are chosen from the whole run rather than its end. */
export const spreadSources = (board: Board | undefined): string[] => [...new Set((board?.panels ?? []).filter(p => p.type === "images" && p.pick === "spread").map(p => p.source))]

export interface ImagesView {
  /** The pictures drawn, oldest first: the last by name. */
  files: PictureFile[]
  /** The one written last, by its place in `files`. */
  newest: number
  notes: string[]
}
/** The pictures an images panel draws: as many of the last as it asks for, and a word about the rest. */
export function imagesView(panel: Extract<Panel, { type: "images" }>, data: SourceData): ImagesView {
  const all = data.pictures ?? [], most = panel.most ?? IMAGES_SHOWN, spread = panel.pick === "spread", total = all.length + data.more
  // chosen evenly by their places in the whole run, not among the few the feed listed: the one nearest each place
  const files = !spread || all.length <= most || most < 2 ? pickPictures(all, most, spread) : [...new Set(Array.from({ length: most }, (_, k) => {
    const at = (k * (total - 1)) / (most - 1)
    return all.reduce((near, f) => (Math.abs(f.index - at) < Math.abs(near.index - at) ? f : near), all[0]!)
  }))]
  const left = total - files.length
  let newest = 0
  files.forEach((f, k) => { if (f.mtime >= files[newest]!.mtime) newest = k })
  const note = !left ? [] : spread ? [`${precise(total)} pictures in all: ${precise(files.length)} chosen evenly from the first to the last are shown`] : [`${precise(left)} earlier ${left === 1 ? "picture is" : "pictures are"} not shown: the last ${precise(files.length)} by name are`]
  return { files, newest, notes: note }
}
/** The sources of a board whose files are written anew and so have to be read whole each time. */
export const wholeSources = (board: Board | undefined): string[] => [...new Set((board?.panels ?? []).filter(p => p.type === "squares").map(p => p.source))]

/**
 * The file an experiment's score is written to. A program that appends its attempts to this file under the
 * conversation's directory gets the score panel without asking for it: an agent that has to choose a layout
 * chooses differently every time, and a person following an experiment looks for the same thing every time. Named
 * in the feed, which reads it whole up to the judge's limit.
 */
export { SCORE_FILE }
/**
 * What a column last said in a source: over every row the feed read, the rows a long file no longer holds included.
 * A goal written once in the first row of a file of 25,000 rows was gone from the rows held, and the score panel with it.
 */
const lastOf = (data: SourceData, column: string): Cell | undefined => { for (let k = data.runs.length - 1; k >= 0; k--) { const t = data.runs[k]!.table, v = t.lasts ? t.lasts.get(column) : latest(t, column); if (v !== undefined) return v } return undefined }
/** The panel the score file asks for by what its rows say: which way is better, the baseline, and a name. Undefined while that cannot be told. */
export function scorePanel(data: SourceData): Extract<Panel, { type: "score" }> | undefined {
  // the same panel for a source as it was read, so that what is kept by the panel (panelData, scoreCount) stands
  // from one drawing of the Board to the next
  if (!autoPanels.has(data)) autoPanels.set(data, panelOfScore(data))
  return autoPanels.get(data)
}
const autoPanels = new WeakMap<SourceData, Extract<Panel, { type: "score" }> | undefined>()
function panelOfScore(data: SourceData): Extract<Panel, { type: "score" }> | undefined {
  if (!data.runs.some(r => r.table.rows.length)) return undefined
  const goal = lastOf(data, "goal"), baseline = lastOf(data, "baseline")
  if (goal !== "min" && goal !== "max") return undefined
  const rows = data.runs.flatMap(r => r.table.rows)
  // the heading is the measure the file has now (measureSteps, as readScore reads it), and where no row with a
  // number says, the last name said
  const step = measureSteps()
  let called: string | undefined
  for (const row of rows) called = step(row)
  const name = called ?? lastOf(data, "name")
  const referenceRow = rows.findLast(row => row.baseline !== undefined)
  const measured = referenceRow && referenceRow.baseline === baseline && String(referenceRow.note ?? "").trim().toLowerCase() === "baseline"
  const reference = measured && typeof referenceRow.score === "number" && Number.isFinite(referenceRow.score) ? referenceRow.score : baseline
  const times = rows.map(row => row.time)
  const unit = timeUnit(times)
  // Bulk-written results from one clock tick should be spaced by attempt.
  const oneTick = times.length > 1 && unit > 0 && times.every(t => Math.floor(Number(t) * unit / 1000) === Math.floor(Number(times[0]) * unit / 1000))
  return { type: "score", title: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "Score", source: SCORE_FILE, column: "score", goal, baseline: typeof reference === "number" && Number.isFinite(reference) ? reference : undefined, x: !oneTick && data.runs.some(r => r.table.columns.includes("time")) ? "time" : undefined }
}
/** What is wrong with a score file that has rows and cannot be drawn. Undefined when it can, or when there is no such file. */
export function scoreFileFault(data: SourceData): string | undefined {
  if (data.error) return data.error
  if (!data.runs.some(r => r.table.rows.length)) return undefined
  const goal = lastOf(data, "goal")
  if (goal !== "min" && goal !== "max") return `${SCORE_FILE} has rows, and none says which way is better: write "goal":"min" or "goal":"max" in a row.`
  // a score that is NaN is a number the program wrote: an attempt that failed, not a file that cannot be drawn
  if (!data.runs.some(r => statsOf(r.table, "score").count)) return `${SCORE_FILE} has rows, and none has a number in "score".`
  return undefined
}
/**
 * A panel of the agent's that is the score chart over again: the score of the score file, whole, over time or
 * attempts. One that draws a part of the file or sets it out another way (by path, only some rows, as bars) is not.
 */
const scoreAgain = (p: Panel) => p.source === SCORE_FILE && p.type === "plot" && !p.by && !p.where && p.y.length === 1 && p.y[0] === "score"
/**
 * The board that is drawn: what the agent handed over, with the score of the score file first whenever that file
 * can be drawn. A plot of the score file with Rogue Scientist's score above it was the same chart twice
 * (Experiment 014), so that plot is the one left out. The score is never the one left out: the attempts are listed
 * under it, and a board that drew the score file by path, in bars, took the chart and the attempts off the Board
 * and let a chart for every baseline of the jobs stand there instead (the ShareChat run, 2026-12-10).
 */
export function boardShown(board: Board | undefined, score: SourceData): Board | undefined {
  const auto = scorePanel(score)
  if (!auto || board?.panels.some(p => p.type === "score" && p.source === SCORE_FILE)) return board
  return { type: "board", title: board?.title ?? auto.title, panels: [auto, ...(board?.panels ?? []).filter(p => !scoreAgain(p))].slice(0, 12) }
}

export const panelTitle = (panel: Panel) => panel.title ?? (panel.type === "runs" ? "Runs" : panel.type === "metrics" ? "Figures" : panel.type === "score" ? panel.column : panel.type === "squares" ? "Layout" : panel.type === "heatmap" ? `${panel.value} by ${panel.y} and ${panel.x}` : panel.type === "images" ? "Pictures" : panel.type === "bars" ? `${panel.value} by ${panel.by ?? "run"}` : panel.y.join(", "))
/** One line that says what a panel is, for where a board is named and not drawn. */
export function panelLine(panel: Panel): string {
  const kind = kindOf(panel)
  // a panel without a title of its own is already called what it is
  return `${panelTitle(panel)}${panel.type === "plot" || panel.type === "score" || panel.type === "heatmap" || panel.title ? ` · ${kind}` : ""} · from ${panel.source}`
}
/** Every source a board reads, each once. */
export const sourcesOf = (board: Board) => [...new Set(board.panels.map(p => p.source))]
/** How much a board has read, for the line under it. */
export function boardTotals(board: Board, data: (source: string) => SourceData): { runs: number; files: number; rows: number; mtime: number; pictures: number } {
  let runs = 0, files = 0, rows = 0, mtime = 0, pictures = 0
  // a file that two sources name is one run: a board of every run and of each width counted 16 runs as 32 (Experiment 011)
  const seen = new Set<string>()
  for (const s of sourcesOf(board)) {
    // the runs are those of the source that has the most: a board of 16 runs, a summary of each and a score file
    // counted 33 runs where there were 16 (Experiment 012); the files are all of them
    let here = 0
    for (const r of data(s).runs) {
      const key = r.paths?.join("\n") ?? `${s}\n${r.name}`
      here++
      if (seen.has(key)) continue
      seen.add(key); files += r.paths?.length ?? 1; rows += r.table.total; mtime = Math.max(mtime, r.table.mtime)
    }
    runs = Math.max(runs, here)
    // a picture is not a run: it counts only for when the files were last written
    for (const p of data(s).pictures ?? []) { pictures++; mtime = Math.max(mtime, p.mtime) }
  }
  return { runs, files, rows, mtime, pictures }
}

/**
 * How much of the brief the Board shows: `part`, what fits in its share of the pane; `whole`; or `shut`, its first
 * two rows.
 */
export type BriefShown = "part" | "whole" | "shut"
/**
 * The rows the brief may take at the top of a Board of `height` rows, its edges included: a third. It had half, and
 * with a long brief the chart under it was pushed out of sight: the person no longer saw the chart and asked for
 * the brief to take less room (2026-12-12).
 */
export const briefShare = (height: number) => Math.max(6, Math.floor(height / 3))
/**
 * The rows the brief takes where Compute stands beside the Board, at the same height: as many as Compute, so the
 * two end on one line, and never more than its share. A third of the Board was seventeen rows of brief in a window
 * of 57: the person wanted it much lower, about as tall as Compute (2026-12-12).
 *
 * `board` and `compute` are the tiles of the two panes, and `body` the rows the Board has under its own title row.
 * Nothing is said where no Compute stands level with the Board, or the Board is shown at another size than its
 * tile (zoomed): the brief then has its share.
 */
export function briefBeside(board: { y: number; h: number } | undefined, body: number, compute: { y: number; h: number } | undefined): number | undefined {
  if (!board || !compute || board.y !== compute.y || body > board.h) return undefined
  const rows = compute.h - (board.h - body)
  return rows >= 6 ? Math.min(rows, briefShare(body)) : undefined
}
/**
 * What a press on the brief shows next. One that is `cut` (longer than its share) opens whole first; `fold` is
 * whether it may be shut to two rows, which it may beside a list of attempts.
 */
export const briefNext = (now: BriefShown, cut: boolean, fold: boolean): BriefShown =>
  now === "shut" ? "part" : now === "part" && cut ? "whole" : fold ? "shut" : "part"

/**
 * The last brief and the last board an answer hands over, read once for the answer as it stands (keptFor): the
 * Board looks for them each time the conversation changes, which is at every part of a reply that arrives, and an
 * answer that has arrived is the same one from then on. So is what was read from it: the same brief and the same
 * board, by identity, for as long as the answer stands.
 */
const handedOver = keptFor((answer: Extract<Item, { kind: "assistant" }>): { brief?: Brief; board?: Board } => {
  const has = (word: string) => answer.text.includes(word)
  if (!has("```roguescientist") || (!has('"brief"') && !has('"board"'))) return {}
  let brief: Brief | undefined, board: Board | undefined
  for (const p of splitBlocks(answer.text)) { if (p.kind !== "block") continue; if (p.block.type === "brief") brief = p.block; else if (p.block.type === "board") board = p.block }
  return { ...(brief ? { brief } : {}), ...(board ? { board } : {}) }
})

type Answer = Extract<Item, { kind: "assistant" }>
const briefOf = keptFor((answer: Answer) => { const brief = handedOver(answer).brief; return brief ? { itemId: answer.id, ts: answer.ts, brief } : undefined })
const boardOf = keptFor((answer: Answer) => { const board = handedOver(answer).board; return board ? { itemId: answer.id, board } : undefined })
const lastBrief = keptLast((it: Item) => (it.kind === "assistant" && !it.streaming ? briefOf(it) : undefined))
const lastBoard = keptLast((it: Item) => (it.kind === "assistant" && !it.streaming ? boardOf(it) : undefined))

/** The brief of a conversation: the last one its agent handed over in a reply that has finished arriving. */
export function latestBrief(items: readonly Item[], from = 0): { itemId: string; ts: number; brief: Brief } | undefined {
  // of a whole conversation the last one is kept up to the entry that changed last (keptLast): one handed over long
  // ago was looked for through every reply since, at each drawing. For reading only.
  if (from === 0) return lastBrief(items)
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i]!
    if (it.kind !== "assistant" || it.streaming) continue
    const brief = handedOver(it).brief
    if (brief) return { itemId: it.id, ts: it.ts, brief }
  }
  return undefined
}

/**
 * The board of a conversation: the last one an agent handed over in a reply that has finished arriving. A later
 * board replaces an earlier one, so this is the one that counts. `from` limits the look to the entries from that
 * index on.
 */
export function latestBoard(items: readonly Item[], from = 0): { itemId: string; board: Board } | undefined {
  if (from === 0) return lastBoard(items)
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i]!
    if (it.kind !== "assistant" || it.streaming) continue
    const board = handedOver(it).board
    if (board) return { itemId: it.id, board }
  }
  return undefined
}
