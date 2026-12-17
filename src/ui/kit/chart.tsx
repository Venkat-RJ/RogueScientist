/**
 * Rogue Scientist UI: a chart drawn as a picture. The lines are pixels (src/ui/kit/raster.ts) shown by the terminal: real
 * pixels where the terminal can show a picture in a pane, and two coloured halves in every character where it
 * cannot. Which of the two is found out from the terminal, not configured. Everything written around the lines,
 * the numbers up the side, what stands along the bottom, the runs and their latest values, is text.
 *
 * The lines of a reply (a `plot` block) are still drawn with dots (components.tsx): a reply is scrolled away and
 * kept, and a picture in it would have to be sent again whenever it comes into view. A board stays where it is.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { NativeImage, resolveImageRenderProtocol, type BoxRenderable, type MouseEvent } from "@opentui/core"
import { useRenderer, useTerminalDimensions } from "@opentui/react"
import { useTheme } from "../context"
import { BOLD } from "../primitives"
import type { Theme } from "../../config/theme"
import { shortAll } from "./board"
import { type PlotLine } from "./plot"
import { precise } from "../../core/format"
import { fit, scaleEnds } from "./layout"
import { hexRgb, mixRgb, rasterPlot, scaleOf, ticks, type RasterLine } from "./raster"

/** The colours lines are told apart by, in the order of the lines. */
export const LINE_TONES = ["agent", "accent", "good", "warn"] as const
/** A picture is not made larger than this many pixels; beyond it, it is made at a part of the size and stretched. */
const MOST_PIXELS = 3_000_000

export interface ImageMode {
  /** How a picture reaches the screen here: the terminal's own pictures, or coloured halves of characters. */
  protocol: "kitty" | "sixel" | "blocks"
  /** The size of one character in pixels, where the terminal draws real pixels. */
  cell?: { w: number; h: number }
}
/**
 * One listener on the renderer for every chart on the screen. A listener of each chart made eleven on one board, and
 * Node wrote its warning of a leak over the screen (a live run, 2026-12-14).
 *
 * A change of the window's size forgets the size of a character in pixels, and the terminal's answer comes back with
 * no announcement. Until something else drew the screen again, every picture stayed in blocks: a mockup of the
 * Analytics page made larger was left in blocks for hours (2026-12-17). So after a change of size this looks for the
 * answer, and tells every chart when it is in.
 */
const watching = new WeakMap<object, Set<() => void>>()
type Watched = { on(event: string, fn: () => void): unknown; resolution?: unknown }
export function onCapabilities(renderer: Watched, fn: () => void, every = 50): () => void {
  let fns = watching.get(renderer)
  if (!fns) {
    const all = new Set<() => void>()
    fns = all
    watching.set(renderer, all)
    const tell = () => { for (const f of [...all]) f() }
    renderer.on("capabilities", tell)
    let looking: ReturnType<typeof setInterval> | undefined
    renderer.on("resize", () => {
      if (looking) clearInterval(looking)
      const until = Date.now() + 5000
      looking = setInterval(() => {
        if (!renderer.resolution && Date.now() < until) return
        clearInterval(looking); looking = undefined
        tell()
      }, every)
      looking.unref?.()
    })
  }
  fns.add(fn)
  return () => { fns!.delete(fn) }
}
/**
 * What this terminal can show. It is asked when the application starts and answers a moment later, so the first
 * drawing may be in blocks and the next in pixels. ROGUESCIENTIST_CHARTS=blocks keeps to blocks.
 */
export function useImageMode(): ImageMode {
  const renderer = useRenderer()
  const { width, height } = useTerminalDimensions()
  const [, again] = useState(0)
  useEffect(() => {
    const look = () => again(n => n + 1)
    const stop = onCapabilities(renderer, look)
    // the size of a character in pixels arrives without an announcement
    const timers = [250, 1000, 3000].map(ms => setTimeout(look, ms))
    return () => { stop(); timers.forEach(clearTimeout) }
  }, [renderer])
  const res = renderer.resolution
  const protocol = process.env.ROGUESCIENTIST_CHARTS === "blocks" ? "blocks" : resolveImageRenderProtocol("auto", renderer.capabilities, !!res)
  if (protocol === "blocks" || !res || !(width > 0) || !(height > 0)) return { protocol: "blocks" }
  return { protocol, cell: { w: Math.max(2, Math.round(res.width / width)), h: Math.max(4, Math.round(res.height / height)) } }
}

/**
 * Any picture in a place `width` characters wide and `height` tall. `draw` is given the size in pixels that place
 * has here, and whether those are the terminal's fine pixels or two to a character; `id` names what is drawn, and
 * the picture is made again only when that or the size changes.
 */
type PictureProps = { draw: (width: number, height: number, fine: boolean) => Uint8Array; id: string; width: number; height: number }

export function Picture(props: PictureProps) {
  const mode = useImageMode()
  return <RenderedPicture {...props} mode={mode} />
}

export function RenderedPicture({ draw, id, width, height, mode }: PictureProps & { mode: ImageMode }) {
  const cols = Math.max(1, Math.floor(width)), rows = Math.max(1, Math.floor(height))
  const cw = mode.cell?.w ?? 1, ch = mode.cell?.h ?? 2, fine = !!mode.cell
  const shrink = Math.min(1, Math.sqrt(MOST_PIXELS / (cols * cw * rows * ch)))
  const pw = Math.max(cols, Math.floor(cols * cw * shrink)), ph = Math.max(rows * 2, Math.floor(rows * ch * shrink))
  const image = useMemo(() => { const made = NativeImage.fromRgba(draw(pw, ph, fine), pw, ph); if (fine) made.ensureEncodedPng(); return made }, [id, pw, ph, fine])
  useEffect(() => () => image.dispose(), [image])
  return <image source={image} protocol={mode.protocol} fit="fill" width={cols} height={rows} />
}

/** Round numbers written so that no two of them read alike. */
export function tickLabels(values: number[]): string[] {
  const write = (v: number, digits: number) => String(parseFloat(v.toPrecision(digits)))
  let digits = 3
  while (digits < 17 && new Set(values.map(v => write(v, digits))).size < new Set(values).size) digits++
  return values.map(v => write(v, digits))
}

/** How many round numbers a scale of so many rows is given at most. */
export const mostTicks = (rows: number) => Math.max(2, Math.min(6, Math.floor(rows / 2)))

/**
 * The ends of a straight scale moved outward a little, so that each of its round numbers falls on the middle of a
 * row of text. A number up the side can only stand in a whole row, and its line is drawn at an exact pixel: without
 * this the two are up to half a row apart, and a number seems to belong to no line. The picture is `high` pixels
 * tall over `rows` rows and keeps `pad` pixels free at the top and the bottom. Returns the round numbers too, so
 * that the lines and the numbers are the same ones.
 *
 * A step of the scale then has to be a whole number of rows, which a scale seldom is by itself. So it is tried
 * with the round numbers the scale would have and with the next two coarser sets: the finest that widens the scale
 * by less than about a seventh is taken, or else the one that widens it least; what room that leaves is shared
 * between top and bottom. A scale that would have to grow by
 * more than a quarter is left as it is, and so is one with fewer than two round numbers.
 */
export function snapScale(lo: number, hi: number, rows: number, high: number, pad: number, most = mostTicks(rows)): { lo: number; hi: number; values: number[] } {
  const marks = hi > lo ? ticks(lo, hi, false, most) : []
  const span = high - 1 - 2 * pad, row = high / rows, keep = { lo, hi, values: marks }
  if (marks.length < 2 || rows < 2 || !(span > 0)) return keep
  const coarser = (s: number) => { const e = Math.pow(10, Math.floor(Math.log10(s) + 1e-9)), m = Math.round(s / e); return Number(((m < 2 ? 2 : m < 5 ? 5 : 10) * e).toPrecision(12)) }
  let step = Number((marks[1]! - marks[0]!).toPrecision(12))
  let best: { range: number; step: number; top: number } | undefined
  for (let tries = 0; tries < 3; tries++, step = coarser(step)) {
    const top = Number((Math.floor(hi / step + 1e-9) * step).toPrecision(12))
    if (top - step < lo - step * 1e-9) break // fewer than two of these in the scale
    // a step is a whole number of rows: as many as fit, then one fewer until both ends are inside
    for (let k = Math.floor((step * span) / ((hi - lo) * row)); k >= 1; k--) {
      const range = (step * span) / (k * row)
      // the row whose middle the highest round number takes: the first that leaves the top of the scale in the picture
      const r0 = Math.max(0, Math.ceil((((hi - top) * span) / range + pad) / row - 0.5))
      const nhi = top + (((r0 + 0.5) * row - pad) * range) / span
      if (nhi < hi || nhi - range > lo) continue
      if (!best || range < best.range) best = { range, step, top }
      break
    }
    // the finer numbers are kept when they cost little: more of them say more
    if (best && best.range <= (hi - lo) * 1.15) break
  }
  if (!best || best.range > (hi - lo) * 1.25) return keep
  const { range, top } = best, perRow = (range * row) / span
  const r0 = Math.max(0, Math.ceil((((hi - top) * span) / range + pad) / row - 0.5))
  let nhi = top + (((r0 + 0.5) * row - pad) * range) / span
  // the room that is left over goes half above and half below, a whole row at a time
  nhi += Math.floor(Math.max(0, lo - (nhi - range)) / perRow / 2 + 1e-9) * perRow
  const nlo = nhi - range, values: number[] = []
  for (let v = top; v >= nlo - best.step * 1e-9; v -= best.step) values.unshift(Number(v.toPrecision(12)))
  for (let v = top + best.step; v <= nhi + best.step * 1e-9; v += best.step) values.push(Number(v.toPrecision(12)))
  return { lo: nlo, hi: nhi, values }
}

/**
 * The numbers up the side of a chart: which row of text each stands beside. The rows are those of a picture
 * `rows` characters tall whose lines keep `pad` of its `high` pixels free at the top and at the bottom. A scale
 * with fewer than two round numbers in it has its two ends written instead, and a line that never changes its one value.
 */
export function tickRows(lo: number, hi: number, log: boolean, rows: number, high: number, pad: number, values?: number[]): Map<number, string> {
  const out = new Map<number, string>()
  // one value is written as it is: rounded to a round number it would be a value the line never had
  if (!(hi > lo)) { out.set(Math.floor((rows - 1) / 2), precise(lo)); return out }
  const frac = scaleOf(lo, hi, log)
  const rowOf = (v: number) => Math.min(rows - 1, Math.max(0, Math.floor(((pad + (1 - frac(v)) * (high - 1 - 2 * pad)) / high) * rows)))
  const marks = values ?? ticks(lo, hi, log, mostTicks(rows))
  const labels = tickLabels(marks)
  marks.forEach((v, i) => { const r = rowOf(v); if (!out.has(r)) out.set(r, labels[i]!) })
  if (out.size >= 2) return out
  const [top, bottom] = scaleEnds(hi, lo)
  return new Map([[0, top], [rows - 1, bottom]])
}

/** What is written along the bottom, each label under its place, none over another. */
export function markRow(marks: Array<{ at: number; label: string }>, cols: number): string {
  let row = " ".repeat(Math.max(0, cols)), free = 0
  marks.forEach((m, i) => {
    const w = Bun.stringWidth(m.label)
    const at = Math.round(m.at * (cols - 1)), from = Math.min(cols - w, Math.max(0, i === 0 ? at : i === marks.length - 1 ? at - w + 1 : at - Math.floor(w / 2)))
    if (from < free || w > cols) return
    row = row.slice(0, from) + m.label + row.slice(from + w)
    free = from + w + 1
  })
  return row
}

/** The runs under a chart, as many to a row as fit: which of them stands in which row. */
export function legendRows(items: string[], width: number): number[][] {
  const rows: number[][] = []
  let used = 0
  items.forEach((item, i) => {
    const w = Bun.stringWidth(item) + 3
    if (!rows.length || used + w > width + 3) { rows.push([i]); used = w } else { rows[rows.length - 1]!.push(i); used += w }
  })
  return rows
}
/** Each run as the legend writes it: its name and the value it last had. */
export const legendItems = (lines: PlotLine[]) => { const last = shortAll(lines.map(l => l.last)); return lines.map((l, i) => `● ${l.name} ${last[i]}`) }

/** How many rows a chart takes besides its lines: what is written along the bottom, and its legend. */
export const chartExtra = (lines: PlotLine[], width: number) => 1 + legendRows(legendItems(lines), Math.max(8, width - 8)).length

/** How large the dot of one attempt is, in pixels: a few attempts are large dots, each one seen; thousands are small ones, which together show where they gather. */
export const dotRadius = (thick: number, count: number, fine: boolean) => (fine ? Math.max(2.5, thick * 1.15) * (count <= 60 ? 1.6 : count <= 400 ? 1.25 : 1) : 0.7)
/** The pixels a chart keeps free at its edges: its lines are not cut there, and neither is a dot that stands at the first or the last place. */
export const chartPad = (lines: PlotLine[], thick: number, fine: boolean, stars = false) => Math.ceil(Math.max(thick, ...lines.map(l => (l.every ? dotRadius(thick, l.every.length, fine) * (stars && fine ? STAR : 1) : 0))))
/** How much farther than a dot's edge the points of a star reach: a little, the star is small. */
const STAR = 2
/** The share of the scale shown that a new best has to gain to be a major step. */
const MAJOR = 0.1
const GOLD: [number, number, number] = [242, 193, 78]

/** The pixels of a chart's lines. Fine pixels show the grid and, under a smoothed line, the values it was smoothed from; coarse ones show one line a run. */
export function chartPixels(c: Theme, lines: PlotLine[], o: { width: number; height: number; lo: number; hi: number; log: boolean; fine: boolean; thick: number; pad: number; background: string; gridAt: number[]; levels?: number[]; /** The values that have a line across, when they are not simply the round numbers of the scale. */ gridValues?: number[]; /** Runs without a colour of their own, drawn in grey under the rest. */ others?: PlotLine[]; /** On a line of best values: a value that became the new best is a star and not a dot. */ stars?: boolean }): Uint8Array {
  const color = (i: number) => hexRgb(c[LINE_TONES[i % LINE_TONES.length]!])
  const drawn: RasterLine[] = []
  // a level to compare with (a baseline) runs the whole width, under everything else and in the colour of text, not of a run
  for (const v of o.levels ?? []) if (Number.isFinite(v)) drawn.push({ values: [v, v], at: [0, 1], color: hexRgb(c.muted), thick: Math.max(1, o.thick * 0.6) })
  // the runs without a colour: thin and grey, under the ones that have one, so the whole sweep is seen and the few are read
  for (const l of o.others ?? []) drawn.push({ values: l.smoothed ?? l.values, color: mixRgb(hexRgb(c.muted), hexRgb(o.background), 0.35), thick: Math.max(1, o.thick * 0.55), across: l.across, at: l.at, step: l.step })
  lines.forEach((l, i) => { if (l.smoothed && o.fine) drawn.push({ values: l.values, color: color(i), alpha: 0.3, thick: Math.max(1, o.thick * 0.45), across: l.across, at: l.at }) })
  // a line of best values is tinted underneath, so a step down is seen as ground gained. Only when it is the one line: the tints of several lie over each other and hide the dots
  lines.forEach((l, i) => drawn.push({ values: l.smoothed ?? l.values, color: color(i), thick: o.thick, across: l.across, at: l.at, step: l.step, under: l.step && o.fine && lines.length === 1 ? 0.1 : 0 }))
  // every value that was tried, over the line: lighter than its line, so a dot on the line is still seen
  // And where the best made a major step, one small gold star: a step of a tenth of the scale shown or more. A gain
  // too small to see as a step stays a dot, and so does a value beyond the scale, which is drawn at its edge and
  // would put star after star on one level. (Every new best as a star was too many stars, 2026-12-07.) A best
  // within the noise of the measure is no star either, however tall its step is on a scale of a few thousandths.
  const part = (v: number) => (o.log && v > 0 && o.lo > 0 ? Math.log10(v) : v), tall = Math.abs(part(o.hi) - part(o.lo))
  lines.forEach((l, i) => {
    if (!l.every) return
    const every = l.every, r = dotRadius(o.thick, every.length, o.fine)
    const won = o.stars && l.step && every.length === l.values.length
      ? every.map((v, k) => k > 0 && !l.near?.[k] && Number.isFinite(v) && v === l.values[k] && Number.isFinite(l.values[k - 1]!) && v >= Math.min(o.lo, o.hi) && v <= Math.max(o.lo, o.hi) &&
          tall > 0 && Math.abs(part(v) - part(Math.max(Math.min(l.values[k - 1]!, Math.max(o.lo, o.hi)), Math.min(o.lo, o.hi)))) >= tall * MAJOR) : undefined
    drawn.push({ values: won ? every.map((v, k) => (won[k] ? NaN : v)) : every, color: mixRgb(color(i), [255, 255, 255], 0.5), dots: r, across: l.across, at: l.at })
    if (won?.some(Boolean)) drawn.push({ values: every.map((v, k) => (won[k] ? v : NaN)), color: GOLD, ...(o.fine ? { star: r * STAR } : { dots: 1 }), across: l.across, at: l.at })
  })
  return rasterPlot({
    width: o.width, height: o.height, lo: o.lo, hi: o.hi, log: o.log, background: hexRgb(o.background), pad: o.pad, lines: drawn,
    grid: o.fine ? { values: o.gridValues ?? (o.hi > o.lo ? ticks(o.lo, o.hi, o.log) : []), at: o.gridAt, color: hexRgb(c.border) } : undefined,
  })
}

/**
 * The dot of a chart a click fell on: which line it is of, which of its values, and the row of the file that value
 * is. `px` and `py` are the click in the pixels the picture was drawn with, and `cell` the size of a character in
 * them: a terminal says which character was clicked and no more, so the dot taken is the nearest within `reach`
 * characters, and of dots that share a character the one whose middle is nearest. Dots stand where rasterPlot
 * draws them: a value beyond the scale at its edge.
 */
export function chartDotAt(lines: PlotLine[], o: { width: number; height: number; lo: number; hi: number; log: boolean; pad: number }, px: number, py: number, cell: { w: number; h: number }, reach = 2): { line: number; index: number; row?: number } | undefined {
  const W = Math.max(1, Math.floor(o.width)), H = Math.max(1, Math.floor(o.height)), frac = scaleOf(o.lo, o.hi, o.log)
  let found: { line: number; index: number; row?: number } | undefined, least = reach * reach
  lines.forEach((l, k) => {
    const dots = l.every ?? l.values, n = dots.length
    dots.forEach((v, i) => {
      if (!Number.isFinite(v)) return
      const x = o.pad + Math.max(0, Math.min(1, l.at ? l.at[i] ?? 0 : n <= 1 ? 0 : (i / (n - 1)) * l.across)) * (W - 1 - 2 * o.pad)
      const y = Math.max(o.pad, Math.min(H - 1 - o.pad, o.pad + (1 - frac(v)) * (H - 1 - 2 * o.pad)))
      const dx = (x - px) / cell.w, dy = (y - py) / cell.h, d = dx * dx + dy * dy
      if (d <= least) { least = d; found = { line: k, index: i, row: l.rows?.[i] } }
    })
  })
  return found
}

/**
 * Lines over a run of values, as a picture `height` rows tall, with what belongs around it. `x` is what the
 * numbers along the bottom are (a column, or the row), and `background` the colour the chart stands on.
 */
export function Chart({ lines, others, marks, x, width, height, log = false, range, background, levels, stars = false, legend: named = true, onDot }: {
  /** A click on a dot, or beside one: the row of the file that value is. */ onDot?: (row: number) => void
  /** A value that became the new best is a star. */ stars?: boolean
  /** Whether each line is named under the chart with the value it last had. Not when the card says that already. */ legend?: boolean
  lines: PlotLine[]; marks: Array<{ at: number; label: string }>; x?: string; width: number; height: number; log?: boolean
  /** Runs drawn in grey under the lines, not named: the rest of a sweep. */
  others?: PlotLine[]
  /** Levels drawn across the whole chart, each named under it: a baseline. */
  levels?: Array<{ value: number; label: string; text?: string }>
  /** The ends of the scale, when they are not the smallest and the largest value drawn. */
  range?: { lo: number; hi: number }; background?: string
}) {
  const c = useTheme()
  const mode = useImageMode()
  const rows = Math.max(2, Math.floor(height))
  const all = [...lines, ...(others ?? [])].flatMap(l => (l.every ? [...l.values, ...l.every] : l.values)).filter(Number.isFinite)
  const lo0 = range?.lo ?? (all.length ? Math.min(...all) : 0), hi0 = range?.hi ?? (all.length ? Math.max(...all) : 0)
  // a character is two pixels tall in blocks; in pixels it is what the terminal says it is
  const cw = mode.cell?.w ?? 1, ch = mode.cell?.h ?? 2, fine = !!mode.cell
  const thick = fine ? Math.max(2, cw / 5) : 1.1, pad = chartPad(lines, thick, fine, stars)
  // The scale is moved so that its round numbers stand on the middle of rows of text. How wide the numbers are
  // decides how wide the picture is, and how large the picture is how the scale is moved: so the numbers are
  // worked out for the full size first, and again for the size the picture is made in.
  const scaleFor = (high: number) => (log ? { lo: lo0, hi: hi0, values: undefined } : snapScale(lo0, hi0, rows, high, pad))
  const first = scaleFor(rows * ch)
  // what is written along the bottom is named at its left, under the numbers up the side
  const xName = x ? fit(x, 7) : ""
  const gutter = Math.max(1, Bun.stringWidth(xName), ...[...tickRows(first.lo, first.hi, log, rows, rows * ch, pad, first.values).values()].map(l => Bun.stringWidth(l))) + 1
  const cols = Math.max(4, width - gutter - 1)
  const shrink = Math.min(1, Math.sqrt(MOST_PIXELS / (cols * cw * rows * ch)))
  const pw = Math.max(cols, Math.floor(cols * cw * shrink)), ph = Math.max(rows * 2, Math.floor(rows * ch * shrink))
  const scale = scaleFor(ph), lo = scale.lo, hi = scale.hi
  const labels = tickRows(lo, hi, log, rows, ph, pad, scale.values)
  const bg = background ?? c.panel
  const pixels = { width: pw, height: ph, lo, hi, log, fine, thick: thick * shrink, pad, background: bg,
    gridAt: marks.map(m => m.at).filter(at => at > 0 && at < 1), levels: levels?.map(l => l.value), gridValues: scale.values }
  // The drawing uses the order of values and positions. Series labels and their latest displayed value are drawn separately.
  const drawing = ({ values, smoothed, every, at, across, step }: PlotLine) => [values, smoothed, every, at, across, step]
  const key = JSON.stringify([pixels, lines.map(drawing), others?.map(drawing), stars])
  const image = useMemo(() => {
    const made = NativeImage.fromRgba(chartPixels(c, lines, { ...pixels, others, stars }), pw, ph)
    // a picture of real pixels goes to the terminal packed: a chart is mostly one colour, and packed it is a small part of the size
    if (fine) made.ensureEncodedPng()
    return made
  }, [c, key])
  // the component that shows it keeps its own hold on the picture, so this one is given up when the next is made
  useEffect(() => () => image.dispose(), [image])
  const items = legendItems(lines), legend = named ? legendRows(items, Math.max(8, cols)) : []
  const picture = useRef<BoxRenderable>(null)
  const press = (e: MouseEvent) => {
    const box = picture.current
    if (e.button !== 0 || !box || !onDot) return
    // the click in the pixels the picture was drawn with: the middle of the character it fell on
    const cell = { w: pw / cols, h: ph / rows }
    const dot = chartDotAt(lines, { width: pw, height: ph, lo, hi, log, pad }, (e.x - box.x + 0.5) * cell.w, (e.y - box.y + 0.5) * cell.h, cell)
    // the click goes on to the pane, which takes the keyboard by it: the row chosen is drawn as chosen only there
    if (dot?.row !== undefined) onDot(dot.row)
  }
  return <box flexShrink={0}>
    <box flexDirection="row" height={rows} flexShrink={0}>
      <box width={gutter + 1} flexShrink={0}>{Array.from({ length: rows }, (_, r) => <text key={r} wrapMode="none" selectable={false}>
        <span fg={c.faint}>{fit(labels.get(r) ?? "", gutter - 1).padStart(gutter - 1) + " "}</span><span fg={c.border}>{labels.has(r) ? "┤" : "│"}</span>
      </text>)}</box>
      <box ref={picture} width={cols} height={rows} flexShrink={0} onMouseDown={press}><image source={image} protocol={mode.protocol} fit="fill" width={cols} height={rows} /></box>
    </box>
    {/* each label under its line: the row is as wide as the picture, and the name of what it counts stands at its left */}
    <text fg={c.faint} wrapMode="none" selectable={false}>{xName.padStart(gutter) + " " + markRow(marks, cols)}</text>
    {legend.map((row, r) => <text key={r} wrapMode="none" selectable={false}>
      <span>{" ".repeat(gutter + 1)}</span>
      {row.flatMap(i => {
        const l = lines[i]!, value = items[i]!.slice(`● ${l.name} `.length)
        // a name too long for the chart is cut with its mark, and its value stays whole
        const name = fit(l.name, Math.max(4, cols - Bun.stringWidth(value) - 3))
        return [<span key={`n${i}`} fg={c[LINE_TONES[i % LINE_TONES.length]!]}>{`● ${name} `}</span>, <span key={`v${i}`} fg={c.text} attributes={BOLD}>{value}</span>, <span key={`g${i}`}>{"   "}</span>]
      })}
    </text>)}
    {levels?.length ? <text wrapMode="none" selectable={false}><span>{" ".repeat(gutter + 1)}</span>{levels.flatMap((l, i) => [<span key={`m${i}`} fg={c.muted}>{`${i ? "   " : ""}─ ${l.label} `}</span>, <span key={`w${i}`} fg={c.text} attributes={BOLD}>{l.text ?? precise(l.value)}</span>])}</text> : null}
  </box>
}
