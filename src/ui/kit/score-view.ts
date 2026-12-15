/**
 * The score panel as what is drawn: the line of the best, the attempts and the baseline. Pure.
 */
import { EXTREMES, type SourceData } from "../../board/feed"
import { beats, bestSteps, onlyCounted, outWords, outsideWords, scoreCount, type ScoreBest } from "../../board/score"
import type { Metric, Panel } from "../../core/blocks"
import { precise, preciseAll } from "../../core/format"
import { sameDecimals, shortAll } from "./board"
import { SCORE_FILE } from "../../core/name"
import { EARLIER_NOT_SHOWN, plotOf, viewOf, type PlotAsk, type PlotView } from "./plot"

const scoreViews = new WeakMap<SourceData, WeakMap<Extract<Panel, { type: "score" }>, Map<string, ScoreView>>>()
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
