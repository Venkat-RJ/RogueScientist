/**
 * The small charts of the Analytics page (ui/analytics-pane.tsx): "Where the scores landed", a bar to each stretch of
 * scores; "How new the tries were", each try's distance to the nearest try before it, in the order they came; and the
 * scale of the colours of the map. Shown to the owner as a mockup and built at their yes on 2026-12-17.
 */
import { NOVELTY_CUT } from "../../board/novelty"
import { precise } from "../../core/format"
import type { ExplorationSpace } from "../../board/space"
import { blank, drawLine, fillDisc, hexRgb, mixRgb, paint, ticks, type RGB } from "./raster"
import { groupColor, scoreColor, scoreFloor } from "./space-view"

/** The colours a chart is drawn in, from the theme. */
export interface ChartInk { bg: RGB; border: RGB; muted: RGB; good: RGB; line: RGB }

const counts = (space: ExplorationSpace, i: number) => { const p = space.points[i]!; return p.kind === "attempt" && p.score !== undefined && !p.excluded }

export interface ScoreBars {
  /** The tries in each stretch of scores, worst at the left. */
  n: number[]
  /** The group with most tries in each stretch, whose colour its bar has. */
  main: Array<number | undefined>
  /** The scores the bars run from and to: from the score of scoreFloor to the best. */
  from: number
  to: number
  /** Scored tries in all, those worse than `from` with them. */
  scored: number
  below: number
  goal: ExplorationSpace["goal"]
  most: number
}

/**
 * The bars of "Where the scores landed", in `bins` stretches. They begin at the score of scoreFloor, which 95 of
 * every 100 tries beat, so that a far start (1,490,379 against a best of 124,512 on the Santa run) does not squeeze
 * all the rest into one bar.
 */
export function scoreBars(space: ExplorationSpace, bins = 72): ScoreBars {
  const to = space.bestScore ?? 0, from = scoreFloor(space) ?? space.worstScore ?? to
  const n = new Array<number>(bins).fill(0)
  const by: Array<Map<number, number>> = Array.from({ length: bins }, () => new Map())
  let scored = 0, below = 0
  space.points.forEach((p, i) => {
    if (!counts(space, i)) return
    scored++
    const t = to === from ? (p.score === to ? 1 : -1) : (p.score! - from) / (to - from)
    if (t < 0) below++
    const k = Math.max(0, Math.min(bins - 1, Math.floor(t * bins)))
    n[k]!++
    const b = space.basinOf[i]!
    by[k]!.set(b, (by[k]!.get(b) ?? 0) + 1)
  })
  const main = by.map(m => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0])
  return { n, main, from, to, scored, below, goal: space.goal, most: Math.max(1, ...n) }
}

/** Where a score stands along the bars, 0 at their left end and 1 at the best. */
const along = (bars: ScoreBars, v: number) => (bars.to === bars.from ? 1 : (v - bars.from) / (bars.to - bars.from))

/** The round numbers under the bars, those inside them. */
export const barTicks = (bars: ScoreBars) => ticks(Math.min(bars.from, bars.to), Math.max(bars.from, bars.to), false, 5).filter(v => along(bars, v) > 0 && along(bars, v) < 1)

/** The line under the bars, `width` columns: the score they begin at, round numbers where they fit, and ★ the best. */
export function barsAxis(bars: ScoreBars, width: number): string {
  const end = `★ ${precise(bars.to)}`
  let s = (bars.below ? (bars.goal === "max" ? "≤" : "≥") : "") + precise(bars.from)
  if (Bun.stringWidth(s) + 2 + Bun.stringWidth(end) > width) return end.padStart(width)
  for (const v of barTicks(bars)) {
    const label = precise(parseFloat(v.toPrecision(3)))
    const at = Math.round(along(bars, v) * (width - 1) - Bun.stringWidth(label) / 2)
    if (at < Bun.stringWidth(s) + 2 || at + Bun.stringWidth(label) > width - Bun.stringWidth(end) - 2) continue
    s = s.padEnd(at) + label
  }
  return s.padEnd(width - Bun.stringWidth(end)) + end
}

/** The picture of the bars, `pw` by `ph` pixels: each bar in the colour of its main group, the best a line at the right. */
export function drawScoreBars(bars: ScoreBars, pw: number, ph: number, fine: boolean, ink: ChartInk): Uint8Array {
  const out = blank(pw, ph, ink.bg)
  const base = ph - 1, top = Math.round(ph * 0.06), bins = bars.n.length
  const grid = mixRgb(ink.bg, ink.border, 0.55)
  for (const v of barTicks(bars)) for (let y = top; y < base; y++) paint(out, pw, ph, Math.round(along(bars, v) * (pw - 1)), y, grid, 1)
  const slot = pw / bins, gap = fine ? Math.max(1, Math.round(slot * 0.16)) : 0
  for (let k = 0; k < bins; k++) {
    if (!bars.n[k]) continue
    const h = Math.max(fine ? 2 : 1, Math.round(((base - top) * bars.n[k]!) / bars.most))
    const col = bars.main[k] !== undefined ? groupColor(bars.main[k]!) : ink.muted
    const x0 = Math.round(k * slot), x1 = Math.max(x0 + 1, Math.round((k + 1) * slot) - gap)
    for (let x = x0; x < x1; x++) for (let y = base - h; y < base; y++) paint(out, pw, ph, x, y, col, 1)
  }
  for (let x = 0; x < pw; x++) paint(out, pw, ph, x, base, ink.border, 1)
  for (let y = top; y <= base; y++) for (let x = pw - (fine ? 3 : 1); x < pw; x++) paint(out, pw, ph, x, y, ink.good, 1)
  return out
}

export interface NoveltySeries {
  /** How new each try was, in the order they came: 1 like none before, 0 like a try already made. */
  novel: number[]
  /** The same, smoothed over its neighbours, for the line. */
  line: number[]
  /** The share of the first and of the last quarter of the tries that were like an earlier try (under the cut). */
  first: number
  last: number
}

/** "How new the tries were": each try's novelty (board/space.ts), a line through them, and the shares said under it. */
export function noveltySeries(space: ExplorationSpace): NoveltySeries {
  const novel = space.points.flatMap((p, i) => (p.kind === "attempt" && Number.isFinite(space.novelty[i]) ? [Math.max(0, Math.min(1, space.novelty[i] ?? 1))] : []))
  const reach = Math.max(5, Math.round(novel.length / 40))
  // running sums, so the line costs one pass however long the run: summed window by window, 100,000 tries took 260 ms
  const sum = new Float64Array(novel.length + 1)
  for (let k = 0; k < novel.length; k++) sum[k + 1] = sum[k]! + novel[k]!
  const line = novel.map((_, k) => {
    const a = Math.max(0, k - reach), b = Math.min(novel.length, k + reach + 1)
    return (sum[b]! - sum[a]!) / (b - a)
  })
  const q = Math.max(1, Math.floor(novel.length / 4))
  const like = (from: number, to: number) => { let n = 0; for (let k = from; k < to; k++) if (novel[k]! < NOVELTY_CUT) n++; return n }
  // the first try is like nothing before it, and is left out of the first quarter
  return { novel, line, first: novel.length > 1 ? like(1, Math.min(novel.length, q + 1)) / q : 0, last: novel.length > 1 ? like(Math.max(0, novel.length - q), novel.length) / q : 0 }
}

/**
 * The line under the chart of novelty, in the longest form that fits `width`: cut, it lost the share of the last
 * quarter, the one figure of the two that says how the run stands.
 */
export function noveltySaid(s: NoveltySeries, width = Infinity): string {
  const a = `${Math.round(100 * s.first)}%`, b = `${Math.round(100 * s.last)}%`
  const forms = [`like an earlier try: ${a} at first, ${b} lately`, `like an earlier try: ${a} first, ${b} lately`, `like an earlier try: ${a}, lately ${b}`, `like before: ${a}, lately ${b}`, `like before: ${a} → ${b}`]
  return forms.find(f => Bun.stringWidth(f) <= width) ?? forms.at(-1)!
}

/** The picture of novelty, `pw` by `ph` pixels: a faint dot to each try, the line through them, the cut as dots across. */
export function drawNovelty(s: NoveltySeries, cut: number, pw: number, ph: number, fine: boolean, ink: ChartInk): Uint8Array {
  const out = blank(pw, ph, ink.bg)
  const top = Math.round(ph * 0.08), base = ph - 2, n = Math.max(1, s.novel.length - 1)
  const xOf = (k: number) => (k / n) * (pw - 1), yOf = (v: number) => base - v * (base - top)
  const cutY = Math.round(yOf(cut))
  for (let x = 0; x < pw; x += fine ? 6 : 2) for (let d = 0; d < (fine ? 3 : 1); d++) paint(out, pw, ph, x + d, cutY, ink.border, 1)
  const dot = mixRgb(ink.bg, ink.muted, 0.55)
  const r = Math.max(1.2, Math.min(2.4, (pw / Math.max(1, s.novel.length)) * 1.4))
  // one dot to a pixel, and the line through at most two points to a column, so a long run costs what a short one does
  const seen = new Uint8Array(pw * ph)
  s.novel.forEach((v, k) => {
    const x = Math.round(xOf(k)), y = Math.round(yOf(v))
    if (x < 0 || y < 0 || x >= pw || y >= ph || seen[y * pw + x]) return
    seen[y * pw + x] = 1
    if (fine) fillDisc(out, pw, ph, xOf(k), yOf(v), r, dot, 0.85); else paint(out, pw, ph, x, y, dot, 1)
  })
  if (s.line.length > 1) {
    const every = Math.max(1, Math.floor(s.line.length / (pw * 2)))
    const at: number[] = []
    for (let k = 0; k < s.line.length; k += every) at.push(k)
    if (at.at(-1) !== s.line.length - 1) at.push(s.line.length - 1)
    for (let m = 1; m < at.length; m++) drawLine(out, pw, ph, xOf(at[m - 1]!), yOf(s.line[at[m - 1]!]!), xOf(at[m]!), yOf(s.line[at[m]!]!), ink.line, 1, fine ? 2.4 : 1)
  }
  for (let x = 0; x < pw; x++) paint(out, pw, ph, x, base + 1, ink.border, 1)
  return out
}

/** The scale of the colours of the map coloured by score, as pixels: the score of scoreFloor at the left, the best at the right. */
export function drawScale(space: ExplorationSpace, pw: number, ph: number, bg: RGB): Uint8Array {
  const out = blank(pw, ph, bg)
  // a band through the middle of the row; in a row of two pixels (no pictures in the terminal), all of it
  const lo = scoreFloor(space) ?? 0, hi = space.bestScore ?? 1, inset = ph >= 6 ? Math.round(ph * 0.3) : 0
  for (let y = inset; y < ph - inset; y++) for (let x = 0; x < pw; x++) paint(out, pw, ph, x, y, scoreColor(lo + ((hi - lo) * x) / Math.max(1, pw - 1), lo, hi, space.goal), 1)
  return out
}

export const inkOf = (c: { bg: string; border: string; muted: string; good: string; agent: string }): ChartInk => ({ bg: hexRgb(c.bg), border: hexRgb(c.border), muted: hexRgb(c.muted), good: hexRgb(c.good), line: hexRgb(c.agent) })
