/**
 * A runs panel and a figures panel as what is drawn: a row for each run, the star on the best, the notes. Pure.
 */
import type { Run, SourceData } from "../../board/feed"
import { byOf, linesOf, numbers, oddNotes, readNotes, statsOf } from "../../board/panels"
import type { Metric, Panel } from "../../core/blocks"
import { precise, written } from "../../core/format"
import { bestOf, bestSoFar, columnAll, latest, medianOf, shortAll, thin } from "./board"
import { sparkline } from "./layout"
import { TREND } from "./plot"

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
export function starOfTied<T>(of: T[], best: number, tiedWith: (o: T) => boolean, settled: boolean, mtime: (o: T) => number): { best: number; where: string } {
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
