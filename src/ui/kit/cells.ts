/**
 * Panels of cells: squares of a packing, a heat map, bars of runs and pictures, as the data each draws. Pure.
 */
import { pickPictures, type Cell, type PictureFile, type SourceData, type Table } from "../../board/feed"
import { numbers, oddNotes, readNotes, settingValues, statsOf } from "../../board/panels"
import { cornersOf, straight, type Square } from "../../board/squares"
import { IMAGES_SHOWN, type Panel } from "../../core/blocks"
import { precise } from "../../core/format"
import { columnAll, medianOf } from "./board"
import { starOfTied } from "./runs"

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
