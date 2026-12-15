
/** The lines one chart can tell apart. */

import type { Cell, Row, SourceData, Table } from "../../board/feed"
import { linesOf, oddNotes, placeOf, readNotes, statsOf, timeUnit } from "../../board/panels"
import type { Panel, Series } from "../../core/blocks"
import { smooth, ticks } from "./raster"
import { bestSoFar, medianOf, thinAt } from "./board"
import { RUNS_SHOWN } from "./runs"
import { clock, precise } from "../../core/format"

export const PLOT_LINES = 4
/** A line with more values than this is drawn from the lowest and the highest of each stretch: the picture is the same, and no column has that many dots. */
export const PLOT_POINTS = 1200
export const TREND = 60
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
export const EARLIER_NOT_SHOWN = "the earlier part of a long file is not shown"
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
export function viewOf<P extends Panel, V>(kept: WeakMap<SourceData, WeakMap<P, Map<string, V>>>, panel: P, data: SourceData, ask: PlotAsk, make: () => V): V {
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
export function plotOf(panel: Extract<Panel, { type: "plot" }>, data: SourceData, ask: PlotAsk = {}): PlotView {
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
