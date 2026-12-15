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
import { type Cell, type SourceData, type Table } from "../../board/feed"
import { SCORE_FILE } from "../../core/name"
import { type Board, type Panel } from "../../core/blocks"
import { oddText, precise } from "../../core/format"
import { beats, measureSteps, readScore } from "../../board/score"
import { kindOf, panelTitle, rowsOf, sourcesOf, statsOf, timeUnit } from "../../board/panels"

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

/** The sources of a board whose files are written anew and so have to be read whole each time. */
export const wholeSources = (board: Board | undefined): string[] => [...new Set((board?.panels ?? []).filter(p => p.type === "squares").map(p => p.source))]

/**
 * The file an experiment's score is written to. A program that appends its attempts to this file under the
 * conversation's directory gets the score panel without asking for it: an agent that has to choose a layout
 * chooses differently every time, and a person following an experiment looks for the same thing every time. Named
 * in the feed, which reads it whole up to the judge's limit.
 */
/**
 * What a column last said in a source: over every row the feed read, the rows a long file no longer holds included.
 * A goal written once in the first row of a file of 25,000 rows was gone from the rows held, and the score panel with it.
 */
const lastOf = (data: SourceData, column: string): Cell | undefined => { for (let k = data.runs.length - 1; k >= 0; k--) { const t = data.runs[k]!.table, v = t.lasts ? t.lasts.get(column) : latest(t, column); if (v !== undefined) return v } return undefined }
/**
 * Which way is better and the baseline of a score file, as the one reader of a score reads them (readScore): what a
 * row that does not count said of the file is not read. Read here from the last value of the column, a path's row
 * of another measure with "goal":"min" turned the chart of the one that leads round while the judge and the goal
 * read it the other way. Where no row held says the way (a file too long to hold), the column's last value stands.
 */
function saidOf(data: SourceData): { goal?: Cell; baseline?: Cell; name?: string } {
  let said = saids.get(data)
  if (said) return said
  for (let k = data.runs.length - 1; k >= 0 && !said; k--) {
    const t = data.runs[k]!.table, read = readScore(rowsOf(t), { taken: t.taken })
    if (read.goal) said = { goal: read.goal, baseline: read.baseline ?? (t.cut ? lastOf(data, "baseline") : undefined), ...(read.name ? { name: read.name } : {}) }
  }
  said ??= { goal: lastOf(data, "goal"), baseline: lastOf(data, "baseline") }
  saids.set(data, said)
  return said
}
const saids = new WeakMap<SourceData, { goal?: Cell; baseline?: Cell; name?: string }>()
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
  const { goal, baseline, name: read } = saidOf(data)
  if (goal !== "min" && goal !== "max") return undefined
  const rows = data.runs.flatMap(r => r.table.rows)
  // the heading is the measure the file has now (measureSteps, as readScore reads it), and where no row with a
  // number says, the last name said
  const step = measureSteps()
  let called: string | undefined
  for (const row of rows) called = step(row)
  const name = read ?? called ?? lastOf(data, "name")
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
  const { goal } = saidOf(data)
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

/** One line that says what a panel is, for where a board is named and not drawn. */
export function panelLine(panel: Panel): string {
  const kind = kindOf(panel)
  // a panel without a title of its own is already called what it is
  return `${panelTitle(panel)}${panel.type === "plot" || panel.type === "score" || panel.type === "heatmap" || panel.title ? ` · ${kind}` : ""} · from ${panel.source}`
}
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

