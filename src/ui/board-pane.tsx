/**
 * The board of a conversation, in a pane of its own. An agent hands over a description of a board in a reply
 * (src/core/blocks.ts); this pane reads the files that description names, once a second, and draws them again
 * whenever they have grown. So it keeps moving while the agent is silent inside a long command, which is exactly
 * when there is something to watch.
 *
 * The pane holds only which conversation it belongs to. The board is looked up in the conversation every time, so
 * a later board takes the place of an earlier one here without anything being opened or closed, and a pane brought
 * back after a restart shows the board again.
 */
import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core"
import { computeCharts, type ComputeCharts } from "../board/compute-scores"
import { classificationSummary, type Classification } from "../board/classification"
import { LayoutsCard, usePackingComparison, type LayoutEntry } from "./packing-comparison"
import { Feed, type SourceData } from "../board/feed"
import { SMALL_PICTURE, boardFacts, type BoardFacts } from "../board/seen"
import { boardText } from "./board-text"
import { boardDir } from "../store/paths"
import { disprovedIn, judged, judgedLine, readScoreFile } from "../board/judge"
import { linesOf } from "../board/lines"
import { linePaths } from "../collab/lines"
import { directionsFor } from "../collab/directions"
import { breadthOf } from "./kit/breadth"
import { managerOf } from "../compute/share"
import { rowHash } from "../board/row-identity"
import { ledgerStands, provenanceOf, rowWriters } from "../board/provenance"
import { provenanceLine } from "../board/provenance-text"
import type { Theme } from "../config/theme"
import type { Item } from "../core/types"
import { chordLabel, plain, useActive, useApp, useKeys, useTheme, useTopicAtMost } from "./context"
import { BOLD, clamp, clock, fitParts } from "./primitives"
import type { Board, Panel } from "../core/blocks"
import { boardShown, boardTotals, briefNext, briefShare, pictureSources, scoreFileFault, spreadSources, wholeSources, wideSources, type BriefShown } from "./kit/board"
import { SCORE_FILE } from "../core/name"
import { barsView, heatmapView, imagesView, squaresView, type BarsView, type HeatView } from "./kit/cells"
import { scoreView, type Attempt } from "./kit/score-view"
import { metricsNotes, metricsView, metricsWarnings, runsView } from "./kit/runs"
import { plotView, type PlotAsk } from "./kit/plot"
import { cornersOf, straight } from "../board/squares"
import { panelData, panelTitle, sourcesOf, waitingOf } from "../board/panels"
import { scoreCount } from "../board/score"
import { latestBoard, latestBrief } from "../core/blocks"
import { clockAt, precise, preciseAll, written } from "../core/format"
import { fitPicture, openPicture, type Opened } from "./kit/pictures"
import { Chart, Picture, chartExtra, chartPad, chartPixels } from "./kit/chart"
import { encodePng, hexRgb, lightness, mixRgb, rasterShapes, rgbHex, type Shape } from "./kit/raster"
import { BriefView, Card, CardClose, FramedCards, Metrics, Table, cardInner } from "./kit/components"
import { FRAME_MIN_W } from "./kit/section"
import { fit, metricRows, tableLines, wrapText } from "./kit/layout"
import { AttemptsCard, attemptRowId, attemptsShown } from "./attempts-view"
import { attemptTurns, attemptsOf, foldRepeats, standing, writerOf } from "./kit/attempts"
import { kept } from "../board/keep"
import { goalOver, targetText } from "../board/goal"
import { endless } from "../board/plateau"
import { agentMark } from "../core/marks"
import { outcomes } from "./kit/derive"
import { openedRowAlign } from "./transcript"
import { span } from "./status-text"

/** A pane with fewer rows than this draws its board the short way: figures on one line, so the runs are still in view. */
export const SHORT_PANE = 14

/** The notes of a score that are about single rows: the rows that failed, were taken back or were disproved. */
const CLOSE_NOTE = /^close up: /
const EDGE_NOTE = / far (above|below) the scale (is|are) drawn at its edge$/
const ROW_NOTE = / is NaN in \d| is taken back| does not count: | more rows are taken back or disproved$|^Best is .* than the starting score of /

/** One panel: its picture, or the sentence that says why there is none yet. `data` is the source as read; the panel's own rows are taken from it here (panelData). */
/** The icon of a card on the Board and its colour, by what the card shows: cards are told apart by it before their headings are read. */
const PANEL_MARKS: Record<string, { glyph: string; mark: "agent" | "good" | "warn" | "accent" }> = {
  metrics: { glyph: "◈", mark: "agent" }, score: { glyph: "∿", mark: "good" }, line: { glyph: "∿", mark: "good" }, plot: { glyph: "∿", mark: "good" },
  bars: { glyph: "▥", mark: "good" }, heatmap: { glyph: "▦", mark: "warn" }, images: { glyph: "▣", mark: "agent" }, squares: { glyph: "■", mark: "agent" },
}
const panelMark = (panel: Panel) => PANEL_MARKS[panel.type] ?? { glyph: "≡", mark: "agent" as const }

export function PanelView({ panel, data: read, width, plotHeight, now, short, ask, tall = true, stands, onAttempt }: { /** A click on a dot of the score: the row of the score file that attempt is. */ onAttempt?: (n: number) => void; panel: Panel; data: SourceData; width: number; plotHeight: number; now: number; short?: boolean; ask?: PlotAsk; tall?: boolean; /** How the score stands, in one line, when its attempts are listed in a card of their own: the panel is then that line and the chart, and says nothing the list says. */ stands?: { best: string; rest: string } }) {
  const c = useTheme()
  const inner = cardInner(width)
  const data = panelData(panel, read)
  const why = waitingOf(panel, data)
  // in a short pane a few figures are one line of words, not a card three rows tall: what they left is for the runs
  if (short && !why && panel.type === "metrics") {
    const rows = figureLines(metricsView(panel, data), Math.max(8, width - 2)), warn = metricsWarnings(panel, data)
    return <box flexShrink={0} paddingLeft={1}>{rows.map((row, r) => <text key={r} wrapMode="none">
      {row.flatMap((m, i) => [<span key={`v${i}`} fg={m.tone === "warn" ? c.warn : c.text} attributes={BOLD}>{(i ? "   " : "") + m.value}</span>, <span key={`l${i}`} fg={c.faint}>{" " + m.label}</span>])}
    </text>)}{warn.flatMap((n, i) => wrapText(n, Math.max(8, width - 2)).map((row, k) => <text key={`w${i}.${k}`} fg={c.warn} wrapMode="none">{row}</text>))}</box>
  }
  // the first `warn` of the notes warn: a column that turned NaN or infinite is said in the colour of a warning, so a
  // run that diverged is not read as one that stopped on its last good value
  const notes = (list: string[], warn = 0) => list.flatMap((n, i) => wrapText(n, inner).map((row, k) => <text key={`${i}.${k}`} fg={i < warn ? c.warn : c.faint} wrapMode="none" selectable={false}>{row}</text>))
  // a column that is all NaN is a warning too, and is drawn as one: in the faint colour of "waiting" it read as a file not yet written
  if (why) return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} width={width}>{wrapText(why.text, inner).map((row, i) => <text key={i} fg={why.warn ? c.warn : c.faint} wrapMode="none">{row}</text>)}</Card>
  if (panel.type === "metrics") { const warn = metricsWarnings(panel, data), more = metricsNotes(panel, data); return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} width={width}><Metrics items={metricsView(panel, data)} width={inner} />{notes([...warn, ...more], warn.length)}</Card> }
  if (panel.type === "bars") return <BarsPanel panel={panel} data={data} width={width} />
  if (panel.type === "score") {
    // the number the experiment is about: its figures, then every attempt, the best so far and the level to beat
    const v = scoreView(panel, data, ask), p = v.plot
    const part = p.dots && p.dots.drawn < p.dots.of ? `${precise(p.dots.drawn)} of ${precise(p.dots.of)} values as dots` : ""
    const base = v.figures.find(f => f.label === "baseline")?.value
    // beside the list the chart says once that it is a close view: the note that says how to see the whole run stays,
    // and the label and the count of values beyond the scale, which say the same, go
    // Around the chart only what the chart does not show itself: the card's first line has the best and the goal, the
    // list under it has every attempt, so no legend and no sentence about the scale. "close up" in the bar says that
    // the scale is not the whole run, and the keys at the foot of the Board say how to see all of it.
    const listed = !!stands, title = panelTitle(panel) + " by attempt"
    return <Card kind={v.beaten ? "good" : "muted"} {...panelMark(panel)} title={title} note={`${panel.goal === "min" ? "lower" : "higher"} is better`} right={fitParts([listed ? "" : v.verdict, p.close ? "close up" : "", p.log ? "scale by powers of ten" : "", part], inner - 2 - Math.min(Bun.stringWidth(title), 16))} width={width}>
      {/* in a short pane the figures are words on a line or two, and what they leave goes to the chart */}
      {stands ? <><text wrapMode="none">{stands.best ? <><span fg={c.good} attributes={BOLD}>{stands.best}</span><span fg={c.muted}>{" best"}</span></> : null}<span fg={c.muted}>{fit((stands.best && stands.rest ? " · " : "") + stands.rest, Math.max(0, inner - Bun.stringWidth(stands.best) - (stands.best ? 5 : 0)))}</span></text><box height={1} flexShrink={0} /></>
        : short ? figureLines(v.figures, inner).map((row, r) => <text key={`f${r}`} wrapMode="none">
        {row.flatMap((m, i) => [<span key={`v${i}`} fg={m.tone === "good" ? c.good : m.tone === "warn" ? c.warn : c.text} attributes={BOLD}>{(i ? "   " : "") + m.value}</span>, <span key={`l${i}`} fg={c.faint}>{" " + m.label}</span>])}
      </text>) : <><Metrics items={v.figures} width={inner} /><box height={1} flexShrink={0} /></>}
      <Chart lines={p.lines} others={p.others} marks={p.marks} x={p.x} width={inner} height={plotHeight} log={p.log} range={p.range} stars legend={false} levels={v.baseline === undefined ? undefined : [{ value: v.baseline, label: "baseline", text: base }]} onDot={onAttempt} />
      {/* what the list of attempts under this card says row by row (which failed, which were taken back) is not said here again */}
      {listed ? notes(p.notes.filter(n => !ROW_NOTE.test(n) && !CLOSE_NOTE.test(n) && !(p.close && EDGE_NOTE.test(n)))) : notes(p.notes.filter(n => !CLOSE_NOTE.test(n)), p.warnings.length)}
      {(short || listed ? [] : attemptLines(v.attempts, inner)).map((l, i) => <text key={`a${i}`} wrapMode="none">
        <span fg={l.best ? c.good : c.faint}>{l.mark}</span><span fg={l.best ? c.good : c.text} attributes={l.best ? BOLD : 0}>{l.score}</span><span fg={c.muted}>{l.note}</span>
      </text>)}
    </Card>
  }
  if (panel.type === "squares") {
    // the layout itself, to scale. A character is about twice as tall as it is wide: the picture is as wide as it can be and stay square
    const v = squaresView(panel, data), rows = Math.max(4, plotHeight), cols = Math.min(inner, rows * 2), n = v.squares.length
    const draw = (w: number, h: number, fine: boolean) => rasterShapes({
      width: w, height: h, background: hexRgb(c.panel), view: v.box, frame: hexRgb(c.muted), gap: fine ? 2 : 0.6,
      shapes: v.squares.map((s): Shape => ({ points: cornersOf(s, v.size), fill: hexRgb(straight(s) ? c.agent : c.accent), alpha: straight(s) ? 0.55 : 1 })),
    })
    return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} note={v.run} right={`${precise(n)} ${n === 1 ? "square" : "squares"} · side ${precise(v.box.side)}`} width={width}>
      <box flexDirection="row" justifyContent="center" height={rows} flexShrink={0}><Picture id={`squares:${panel.source}:${v.mtime}:${n}:${v.box.side}:${c.name}`} draw={draw} width={cols} height={rows} /></box>
      <text wrapMode="none" selectable={false}>
        <span fg={c.agent}>■ </span><span fg={c.text}>{`${precise(n - v.turned)} straight   `}</span><span fg={c.accent}>■ </span><span fg={c.text}>{`${precise(v.turned)} turned`}</span>
      </text>
      <text fg={c.faint} wrapMode="none" selectable={false}>{fit(`drawn to scale · the squares cover ${precise(Number((v.covered * 100).toPrecision(6)))} % of the square around them`, inner)}</text>
      {notes(v.notes)}
    </Card>
  }
  if (panel.type === "heatmap") return <HeatPanel panel={panel} data={data} width={width} tall={tall} />
  if (panel.type === "images") return <ImagesPanel panel={panel} data={data} width={width} height={plotHeight + 1} />
  if (panel.type === "plot") {
    const v = plotView(panel, data, ask)
    // how the lines were drawn is said where it is read first: beside the heading
    // "every value a dot" only when that is so: of a long run a part is drawn, and the heading says how large a part
    const part = v.dots && v.dots.drawn < v.dots.of ? `${precise(v.dots.drawn)} of ${precise(v.dots.of)} values as dots` : ""
    // as much of it as the heading has room for, the first parts first: a heading that did not fit lost every part,
    // and a chart by powers of ten both ways was not said to be one (Experiment 028)
    const scales = v.log && v.xlog ? "both scales by powers of ten" : v.log ? "scale by powers of ten" : v.xlog ? `${v.x ?? "bottom"} by powers of ten` : ""
    const how = fitParts([part || (panel.best ? "every value a dot" : ""), v.close ? "close up" : "", scales, v.smooth ? `smoothed ${v.smooth}` : "", part ? "" : `${precise(v.count)} ${v.count === 1 ? "value" : "values"}`], inner - 2 - Math.min(Bun.stringWidth(panelTitle(panel)), 16))
    return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} note={v.y.toLowerCase() === panelTitle(panel).toLowerCase() ? undefined : v.y} right={how} width={width}>
      <Chart lines={v.lines} others={v.others} marks={v.marks} x={v.x} width={inner} height={plotHeight} log={v.log} range={v.range} />
      {notes(v.notes, v.warnings.length)}
    </Card>
  }
  const v = runsView(panel, data, now, inner)
  const t = tableLines(v.columns, v.rows, inner)
  const n = data.runs.length, by = panel.by
  return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} right={`${n} ${by ? `${n === 1 ? "value" : "values"} of ${by}` : n === 1 ? "run" : "runs"}${data.only ? ` · rows with ${data.only.what}` : ""} · ${panel.goal === "min" ? "lower" : "higher"} ${panel.metric} is better`} width={width}>
    {t.head.map((line, k) => <text key={`h${k}`} fg={c.muted} attributes={BOLD} wrapMode="none">{line}</text>)}
    <text fg={c.border} wrapMode="none" selectable={false}>{t.rule}</text>
    {t.rows.map((lines, i) => lines.map((line, k) => <text key={`${i}.${k}`} fg={i === v.best ? c.good : c.text} attributes={i === v.best ? BOLD : 0} wrapMode="none">{line}</text>))}
    {notes(v.notes, v.warnings.length)}
  </Card>
}

/** A bar `of` characters long at most, for `v` of `hi`, in eighths of a character: "█████▍". */
export function barText(v: number, hi: number, of: number): string {
  if (!(v > 0) || !(hi > 0) || of < 1) return ""
  const eighths = Math.max(1, Math.round((Math.min(v, hi) / hi) * of * 8)), full = Math.floor(eighths / 8), part = eighths % 8
  return "█".repeat(full) + (part ? "▏▎▍▌▋▊▉"[part - 1]! : "")
}
/** How a bars panel is laid out: the width of the names, of the values, and of the longest bar. */
export function barsLayout(v: BarsView, inner: number): { name: number; value: number; bar: number } {
  const W = (t: string) => Bun.stringWidth(t)
  const value = Math.max(1, ...v.bars.map(b => W(b.text)))
  // the bars keep at least half the card: a long name is cut first
  const name = Math.min(Math.max(1, ...v.bars.map(b => W(b.name))), Math.max(4, Math.floor((inner - value - 4) / 2)))
  return { name, value, bar: Math.max(1, inner - 2 - name - 1 - 1 - value) }
}
/** Lines a bars panel's notes take, its card included: what it needs of the pane besides its bars. */
export const barsRows = (v: BarsView, inner: number) => 2 + v.bars.length + v.notes.reduce((n, note) => n + wrapText(note, inner).length, 0)
/**
 * A bar for each run, or for each value of a column: its name, a bar from zero (or from the level barsView names
 * for values too close to tell apart) as long as its value is of the largest, and the value written after it, the best marked and in the colour of what is good. Characters, so the
 * values stay readable at any size; eighths of a character, so two close values are not drawn the same.
 */
function BarsPanel({ panel, data, width }: { panel: Extract<Panel, { type: "bars" }>; data: SourceData; width: number }) {
  const c = useTheme()
  const inner = cardInner(width), v = barsView(panel, data), L = barsLayout(v, inner)
  const right = [data.only ? `rows with ${data.only.what}` : "", panel.goal ? `${panel.goal === "min" ? "lower" : "higher"} is better` : ""].filter(Boolean).join(" · ")
  return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} note={v.what} right={right} width={width}>
    {v.bars.map((b, i) => {
      const bar = b.value === undefined ? "" : barText(b.value - v.base, v.hi - v.base, L.bar)
      return <text key={i} wrapMode="none">
        <span fg={b.best ? c.good : c.faint}>{b.best ? "★ " : "  "}</span>
        <span fg={b.best ? c.good : c.text} attributes={b.best ? BOLD : 0}>{fit(b.name, L.name).padEnd(L.name)}</span>
        <span fg={b.best ? c.good : c.agent}>{" " + bar.padEnd(L.bar)}</span>
        <span fg={b.best ? c.good : c.text} attributes={b.best ? BOLD : 0}>{" " + b.text.padStart(L.value)}</span>
      </text>
    })}
    {v.notes.flatMap((n, i) => wrapText(n, inner).map((row, k) => <text key={`n${i}.${k}`} fg={i < v.warnings.length ? c.warn : c.faint} wrapMode="none" selectable={false}>{row}</text>))}
  </Card>
}

/** Figures as words on as few lines as they fit: a value and its label, three spaces between. */
export function figureLines<T extends { value: string; label: string }>(items: T[], width: number): T[][] {
  const rows: T[][] = []
  let used = 0
  for (const m of items) {
    const wide = Bun.stringWidth(m.value) + 1 + Bun.stringWidth(m.label)
    if (!rows.length || used + 3 + wide > width) { rows.push([m]); used = wide } else { rows[rows.length - 1]!.push(m); used += 3 + wide }
  }
  return rows
}
/** A number written in at most `w` characters: with as many digits as fit, and never cut in its middle. */
export function numberIn(v: number, text: string, w: number): string {
  if (Bun.stringWidth(text) <= w) return text
  for (let d = 9; d >= 1; d--) { const t = String(parseFloat(v.toPrecision(d))).replace("e+", "e"); if (t.length <= w) return t; const e = v.toExponential(Math.max(0, d - 1)).replace(/\.?0+e/, "e").replace("e+", "e"); if (e.length <= w) return e }
  return "…"
}
/** How a heat map is laid out in a card of so many characters: the width of the labels down its side and of a cell, and how many cells across fit. */
export function heatLayout(v: HeatView, inner: number): { gutter: number; cell: number; across: number } {
  const gutter = Math.max(3, ...v.ys.map(y => Bun.stringWidth(y))) + 1
  const room = Math.max(4, inner - gutter), across = Math.min(v.xs.length, Math.floor(room / 4))
  return { gutter, cell: Math.max(4, Math.min(14, Math.floor(room / Math.max(1, across)))), across }
}
/**
 * A sweep of two settings: a cell for each pair, the value written in it and its colour one hue from dark to light,
 * lighter the better, so the good region is seen at once and read exactly. Characters, not a picture: the values
 * have to stay readable, and they do in every terminal.
 */
function HeatPanel({ panel, data, width, tall }: { panel: Extract<Panel, { type: "heatmap" }>; data: SourceData; width: number; tall: boolean }) {
  const c = useTheme()
  const inner = cardInner(width), v = heatmapView(panel, data), { gutter, cell, across } = heatLayout(v, inner)
  const from = mixRgb(hexRgb(c.panel), hexRgb(c.agent), 0.12), to = mixRgb(hexRgb(c.agent), [255, 255, 255], 0.3)
  const good = (x: number) => (v.hi === v.lo ? 1 : panel.goal === "min" ? (v.hi - x) / (v.hi - v.lo) : (x - v.lo) / (v.hi - v.lo))
  const centre = (text: string, w: number) => { const t = fit(text, w), left = Math.max(0, Math.floor((w - Bun.stringWidth(t)) / 2)); return " ".repeat(left) + t + " ".repeat(Math.max(0, w - left - Bun.stringWidth(t))) }
  const notes = heatNotes(panel, v, across)
  const cut = (w: number) => Math.max(1, w - 1)
  const steps = Math.max(4, Math.min(24, inner - gutter - 30))
  const [worstText, bestText] = preciseAll(panel.goal === "min" ? [v.hi, v.lo] : [v.lo, v.hi])
  return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} note={`${panel.y} down, ${panel.x} across`} right={`${panel.goal === "min" ? "lowest" : "highest"} ${panel.value} of each pair`} width={width}>
    {/* a cell is two rows tall where the board has the room, nearer a square; in a short pane one, the best marked beside its value */}
    {v.ys.map((y, r) => (tall ? [0, 1] : [0]).map(half => <text key={`${r}.${half}`} wrapMode="none" selectable={false}>
      <span fg={c.faint}>{(half === 0 ? fit(y, gutter - 1) : "").padStart(gutter - 1) + " "}</span>
      {v.cells[r]!.slice(0, across).map((x, k) => {
        if (x === undefined) return <span key={k} fg={c.faint} bg={c.raised}>{centre(half === 0 ? "·" : "", cell - 1) + " "}</span>
        const bg = mixRgb(from, to, good(x)), best = v.best?.row === r && v.best.col === k
        const text = half === 1 ? (best ? (cell - 1 >= 6 ? "★ best" : "★") : "") : best && !tall ? `★${numberIn(x, v.texts[r]![k]!, Math.max(1, cut(cell) - 1))}` : numberIn(x, v.texts[r]![k]!, cut(cell))
        return <span key={k} fg={lightness(bg) > 0.45 ? c.bg : c.text} bg={rgbHex(bg)} attributes={best ? BOLD : 0}>{centre(text, cell - 1) + " "}</span>
      })}
    </text>))}
    {/* a setting that is a number is written in as few characters as its cell has, never cut in the middle */}
    <text fg={c.faint} wrapMode="none" selectable={false}>{" ".repeat(gutter) + v.xs.slice(0, across).map((x, k) => { const raw = v.xv[k]; return centre(typeof raw === "number" ? numberIn(raw, x, cell - 1) : x, cell - 1) + " " }).join("")}</text>
    <text wrapMode="none" selectable={false}>
      <span fg={c.faint}>{" ".repeat(gutter) + `${worstText} `}</span>
      {Array.from({ length: steps }, (_, i) => <span key={i} bg={rgbHex(mixRgb(from, to, i / (steps - 1)))}> </span>)}
      <span fg={c.faint}>{fit(` ${bestText}   lighter is better${v.cells.some(row => row.slice(0, across).some(x => x === undefined)) ? " · not run yet" : ""}`, Math.max(0, inner - gutter - steps - Bun.stringWidth(worstText!) - 1))}</span>
    </text>
    {v.best ? <text fg={c.good} attributes={BOLD} wrapMode="none">{fit(`★ best ${precise(v.best.value)} at ${panel.y} ${v.ys[v.best.row]}, ${panel.x} ${v.xs[v.best.col]}`, inner)}</text> : null}
    {notes.flatMap((n, i) => wrapText(n, inner).map((row, k) => <text key={`n${i}.${k}`} fg={c.faint} wrapMode="none" selectable={false}>{row}</text>))}
  </Card>
}
/**
 * How a few pictures share a place `inner` characters wide and `height` rows tall, a row of names under each row
 * of pictures: as many across as makes each the largest. A character is about twice as tall as it is wide, so a
 * picture `aspect` times as tall as it is wide needs `aspect / 2` rows for each character across; a row of pictures
 * is no taller than its widest picture needs.
 */
export function imagesLayout(n: number, inner: number, height: number, aspect = 1): { cols: number; rows: number; cellW: number; picH: number } {
  let best: { cols: number; rows: number; cellW: number; picH: number; side: number } | undefined
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols), cellW = Math.floor((inner - (cols - 1)) / cols)
    if (cellW < 8 && cols > 1) break
    const room = Math.floor(height / rows) - 1, need = Math.max(2, Math.ceil((cellW * aspect) / 2)), picH = Math.max(2, Math.min(room, need))
    // how large each picture is drawn: its width in characters, whichever of the two limits it first
    const side = Math.min(cellW, (picH * 2) / aspect)
    if (!best || side > best.side + 1e-9) best = { cols, rows, cellW, picH, side }
  }
  const { side: _, ...out } = best!
  return out
}
/** A picture's name in so many characters: what tells it from the others first, so its kind of file goes before its number does. */
export function captionOf(name: string, width: number): string {
  if (Bun.stringWidth(name) <= width) return name
  const bare = name.replace(/\.(png|jpe?g|webp|gif)$/i, "")
  return fit(bare, width)
}
/**
 * The last pictures the work made, as pictures: samples, a confusion matrix, a saved figure. Each is drawn as large
 * as its place allows with its proportions kept, its name under it, the newest in the colour of what is good. A file
 * that cannot be opened says so in its place.
 */
/** A picture fewer rows tall than this shows little: of several, the newest is then drawn alone, as large as the place allows. */
export const PICTURE_LEAST = 6
/**
 * Which of an images panel's pictures are drawn, and how: all of them as imagesLayout shares the place, or, when that
 * leaves each fewer than PICTURE_LEAST rows tall and one alone would be drawn taller, the newest alone. Six samples
 * two rows tall each were six smudges; the newest at nine rows can be read.
 */
export function imagesPlan(files: number, newest: number, aspect: number, inner: number, height: number): { shown: number[]; layout: ReturnType<typeof imagesLayout>; alone?: number } {
  const all = Array.from({ length: files }, (_, i) => i), layout = imagesLayout(files, inner, height, aspect)
  if (files < 2 || layout.picH >= PICTURE_LEAST) return { shown: all, layout }
  const one = imagesLayout(1, inner, height, aspect)
  return one.picH > layout.picH ? { shown: [newest], layout: one, alone: layout.picH } : { shown: all, layout }
}
/** How tall a picture is for its width, from the pictures that could be opened: what a place is shared by. */
const aspectOf = (opened: Array<Opened | { error: string }>) => { const a = Math.max(0.25, Math.min(4, ...opened.flatMap(o => ("error" in o ? [] : [o.height / o.width])))); return Number.isFinite(a) ? a : 1 }
function ImagesPanel({ panel, data, width, height }: { panel: Extract<Panel, { type: "images" }>; data: SourceData; width: number; height: number }) {
  const c = useTheme()
  const inner = cardInner(width), v = imagesView(panel, data)
  const opened = v.files.map(f => openPicture(f.abs, f.mtime, f.size))
  const plan = imagesPlan(v.files.length, v.newest, aspectOf(opened), inner, height), { cols, cellW, picH } = plan.layout
  const bg = hexRgb(c.panel), n = data.pictures?.length ?? 0
  const rows: number[][] = []
  for (let k = 0; k < plan.shown.length; k += cols) rows.push(plan.shown.slice(k, k + cols))
  const notes = [...(plan.alone !== undefined ? [`${precise(v.files.length)} pictures would each be ${plan.alone} rows tall here: the newest is drawn alone, and a taller pane shows them all`] : []), ...v.notes]
  return <Card kind="muted" {...panelMark(panel)} title={panelTitle(panel)} right={`${v.files.length < n + data.more ? `${precise(v.files.length)} of ` : ""}${precise(n + data.more)} ${n + data.more === 1 ? "picture" : "pictures"}`} width={width}>
    {rows.map((row, r) => <box key={r} flexDirection="column" flexShrink={0}>
      <box flexDirection="row" height={picH} flexShrink={0}>
        {row.map((i, k) => {
          const f = v.files[i]!, o = opened[i]!
          return <box key={i} width={cellW} height={picH} marginLeft={k ? 1 : 0} flexShrink={0} justifyContent="center" alignItems="center">
            {"error" in o
              ? <text fg={c.warn} wrapMode="none">{fit(o.error, cellW)}</text>
              : <Picture id={`picture:${f.abs}:${f.mtime}:${f.size}:${c.name}`} draw={(w, h) => fitPicture(o as Opened, w, h, bg)} width={cellW} height={picH} />}
          </box>
        })}
      </box>
      <text wrapMode="none" selectable={false}>{row.map((i, k) => <span key={i} fg={i === v.newest ? c.good : c.muted} attributes={i === v.newest ? BOLD : 0}>{(k ? " " : "") + captionOf(v.files[i]!.name, cellW).padEnd(cellW)}</span>)}</text>
    </box>)}
    {notes.flatMap((note, i) => wrapText(note, inner).map((line, k) => <text key={`n${i}.${k}`} fg={c.faint} wrapMode="none" selectable={false}>{line}</text>))}
  </Card>
}

const heatNotes = (panel: Extract<Panel, { type: "heatmap" }>, v: HeatView, across: number) => [...v.notes, ...(across < v.xs.length ? [`${across} of ${v.xs.length} values of ${panel.x} fit across: the first`] : [])]
/** How many rows a heat map takes, its card included. */
export function heatRows(panel: Extract<Panel, { type: "heatmap" }>, data: SourceData, width: number, tall = true): number {
  const v = heatmapView(panel, data), inner = cardInner(width), { across } = heatLayout(v, inner)
  const notes = heatNotes(panel, v, across)
  return 2 + (tall ? 2 : 1) * v.ys.length + 2 + (v.best ? 1 : 0) + notes.reduce((n, note) => n + wrapText(note, inner).length, 0)
}

/** The attempts of a score as lines of text: a mark, which row it is, its score, and as much of what it tried as fits. */
export function attemptLines(attempts: Attempt[], width: number): Array<{ mark: string; score: string; note: string; best: boolean }> {
  const W = (t: string) => Bun.stringWidth(t)
  const nw = Math.max(0, ...attempts.map(a => W(precise(a.n))))
  // scores stand under one another by their decimal point, so that a shorter one does not seem to be a smaller one
  const parts = attempts.map(a => { const dot = a.score.search(/[.e]/); return dot < 0 ? [a.score, ""] : [a.score.slice(0, dot), a.score.slice(dot)] })
  const iw = Math.max(0, ...parts.map(p => W(p[0]!))), fw = Math.max(0, ...parts.map(p => W(p[1]!)))
  return attempts.map((a, k) => {
    const mark = `${a.best ? "★" : " "} ${`#${precise(a.n)}`.padStart(nw + 1)}  `, score = parts[k]![0]!.padStart(iw) + parts[k]![1]!.padEnd(fw)
    return { mark, score, note: fit(`  ${a.note || "(nothing said)"}`, Math.max(0, width - W(mark) - W(score))), best: a.best }
  })
}

/**
 * How tall the plots of a board are drawn: they share the rows the other panels leave, so a board fills its pane
 * and a tall pane gives a tall chart. Counted from what each panel takes: a row above every card and its heading,
 * three rows of figures, a row for each run, and around a plot its heading, what is written along its bottom, its
 * legend, which takes more rows when the runs do not fit in one, and what is noted under it.
 */
export function plotHeightFor(board: Board, data: (source: string) => SourceData, height: number, width = 80, ask?: PlotAsk, short = height < SHORT_PANE - 1, tall = heatTall(board, data, height, width, ask, short)): number {
  const { used, plots } = boardRows(board, data, width, ask, short, tall)
  if (!plots) return 8
  const share = Math.floor((height - used) / plots)
  if (short) return clamp(share, 3, 36)
  // A board that cannot show every chart at a height it can be read at is scrolled anyway: then each keeps such a
  // height, and is not pressed into a strip of five rows. Pressed, and told it was hard to read, Codex drew its charts
  // into one picture to make the board fit, and nothing on it was drawn again as the files grew (Experiment 011).
  return share >= SMALL_PICTURE ? Math.min(share, 36) : Math.max(SMALL_PICTURE, Math.min(14, Math.floor(height * 0.4)))
}
/**
 * Whether a heat map's rows are two lines tall: only when the board fits its pane that way, with every chart at the
 * least it is drawn at. A sweep of twelve values in a pane under its helpers is better whole than square (Experiment 008).
 */
export function heatTall(board: Board, data: (source: string) => SourceData, height: number, width = 80, ask?: PlotAsk, short = height < SHORT_PANE - 1): boolean {
  if (!board.panels.some(p => p.type === "heatmap")) return true
  const { used, plots } = boardRows(board, data, width, ask, short, true)
  return used + plots * (short ? 3 : 5) <= height
}
/**
 * What a board needs of its pane besides its charts and pictures, and how many of those share the rest: told to the
 * agent, so that it can tell what fits without reading Rogue Scientist's code, which Codex did (Experiment 011).
 */
export function boardRoom(board: Board, data: (source: string) => SourceData, height: number, width = 80, ask?: PlotAsk): { used: number; plots: number } {
  const short = height < SHORT_PANE - 1
  return boardRows(board, data, width, ask, short, heatTall(board, data, height, width, ask, short))
}
function boardRows(board: Board, data: (source: string) => SourceData, width: number, ask: PlotAsk | undefined, short: boolean, tall: boolean): { used: number; plots: number } {
  let used = 0, plots = 0
  for (const p of board.panels) {
    const d = panelData(p, data(p.source))
    // what warns of NaN under figures and tables takes its lines, and the charts give them up
    const said = (list: string[], w: number) => list.reduce((n, note) => n + wrapText(note, w).length, 0)
    const why = waitingOf(p, d)
    if (why) used += 2 + wrapText(why.text, cardInner(width)).length
    else if (p.type === "metrics") used += short ? figureLines(metricsView(p, d), Math.max(8, width - 2)).length + said(metricsWarnings(p, d), Math.max(8, width - 2)) : 5 + said([...metricsWarnings(p, d), ...metricsNotes(p, d)], cardInner(width))
    // a table draws at most RUNS_SHOWN runs, a row may take two lines, and every note under it is counted: counted as
    // a line for each run, a table of 30 runs left the charts six rows they did not have
    else if (p.type === "runs") { const inner = cardInner(width), v = runsView(p, d, Date.now(), inner), t = tableLines(v.columns, v.rows, inner); used += 2 + t.head.length + 1 + t.rows.reduce((n, lines) => n + lines.length, 0) + said(v.notes, inner) }
    else if (p.type === "bars") used += barsRows(barsView(p, d), cardInner(width))
    else if (p.type === "heatmap") used += heatRows(p, d, width, tall)
    else if (p.type === "images") { const inner = cardInner(width); used += 2 + imagesView(p, d).notes.reduce((n, note) => n + wrapText(note, inner).length, 0); plots++ }
    else if (p.type === "squares") { const v = squaresView(p, d), inner = cardInner(width); used += 5 + v.notes.reduce((n, note) => n + wrapText(note, inner).length, 0); plots++ }
    else if (p.type === "score") { const v = scoreView(p, d, ask), inner = cardInner(width); used += 3 + (short ? figureLines(v.figures, inner).length - 1 : metricRows(v.figures, inner).reduce((n, row) => n + (row.some(m => m.trend?.length) ? 3 : 2) + 1, 0)) + 1 + (v.baseline === undefined ? 0 : 1) + v.plot.notes.filter(note => !CLOSE_NOTE.test(note)).reduce((n, note) => n + wrapText(note, inner).length, 0) + (short ? 0 : v.attempts.length); plots++ }
    else { const v = plotView(p, d, ask), inner = cardInner(width); used += 3 + chartExtra(v.lines, inner) + v.notes.reduce((n, note) => n + wrapText(note, inner).length, 0); plots++ }
  }
  return { used, plots }
}

/** A whole board, drawn from what has been read. Nothing here reads: the same data gives the same picture. */
export function BoardView({ board, data, width, height, now, short, ask }: { board: Board; data: (source: string) => SourceData; width: number; height: number; now: number; short?: boolean; ask?: PlotAsk }) {
  const c = useTheme()
  const isShort = short ?? height < SHORT_PANE - 1, tall = heatTall(board, data, height, width, ask, isShort)
  const plotHeight = plotHeightFor(board, data, height, width, ask, isShort, tall)
  // while every panel waits for the same thing, that is said once and not once in every panel
  const waits = board.panels.map(p => waitingOf(p, panelData(p, data(p.source))))
  if (waits[0] && waits.every(w => w?.text === waits[0]!.text)) {
    const failed = board.panels.some(p => data(p.source).error) || waits.some(w => w?.warn)
    return <box flexShrink={0} paddingX={1} paddingTop={1}>
      {wrapText(waits[0].text, Math.max(8, width - 2)).map((row, i) => <text key={i} fg={failed ? c.warn : c.muted} wrapMode="none">{row}</text>)}
      {failed ? null : wrapText(`${board.panels.length === 1 ? "The panel is" : `The ${board.panels.length} panels are`} drawn as soon as there is ${board.panels.every(p => p.type === "images") ? "a picture" : "a row"} to draw.`, Math.max(8, width - 2)).map((row, i) => <text key={`n${i}`} fg={c.faint} wrapMode="none">{row}</text>)}
    </box>
  }
  return <>{board.panels.map((panel, i) => <PanelView key={i} panel={panel} data={data(panel.source)} width={width} plotHeight={plotHeight} now={now} short={short} ask={ask} tall={tall} />)}</>
}

/**
 * The line under a board: how much was read, and whether the files are still being written. `pressed`: the charts are
 * drawn fewer rows tall than a chart is read at, and the keys that give the pane the whole screen.
 */
export function boardFooter(board: Board, data: (source: string) => SourceData, now: number, width: number, active: boolean, more = false, pressed?: { rows: number; keys: string }): string {
  const t = boardTotals(board, data)
  const when = written(t.mtime, now)
  return fitParts([
    // first, because it is about what is not on screen: the rest of the board is below
    more ? (active ? "↓ more below, PgDn" : "↓ more below") : "",
    // a chart three rows tall shows a trend and nothing more: what to do about it is said where the person looks
    pressed ? `charts pressed to ${pressed.rows} rows · ${pressed.keys} to enlarge` : "",
    !t.runs && !t.pictures ? "nothing read yet" : t.runs ? `${precise(t.runs)} ${t.runs === 1 ? "run" : "runs"}` : "", t.files > t.runs ? `${precise(t.files)} files` : "", t.runs ? `${precise(t.rows)} ${t.rows === 1 ? "row" : "rows"}` : "",
    t.pictures ? `${precise(t.pictures)} ${t.pictures === 1 ? "picture" : "pictures"}` : "",
    when === "now" ? "being written now" : when ? `last written ${when}` : "", active ? "R read again" : "",
    // the two ways a chart can be drawn differently are offered where there is a chart
    active && board.panels.some(p => p.type === "plot" || p.type === "score") ? "L scale" : "", active && board.panels.some(p => p.type === "score" || (p.type === "plot" && p.best)) ? "Z close up or whole" : "", active && board.panels.some(p => p.type === "plot" && !p.best) ? "S smoothing" : "", active && !more ? "PgUp PgDn" : "",
  ], width)
}

/** The size of a saved picture of a chart, and of a layout: enough to read a line and a dot from, whatever the pane is. */
const SEEN = { chart: [1000, 500], square: 720 } as const
/**
 * Save what the board shows where its agent can open it (src/board/seen.ts): the description, and a picture of
 * every panel that is one. The pictures are drawn again for the file, at one size, from the same values and with
 * the same code as on screen; the description says how many rows each was given in the pane.
 */
export async function saveSeen(c: Theme, sessionId: string, item: string, board: Board, data: (source: string) => SourceData, size: { cols: number; rows: number; tall: number; room?: { used: number; plots: number } }, plotHeight: number, ask: PlotAsk, now: number, activity: string[] = []): Promise<BoardFacts> {
  const dir = boardDir(sessionId), files = new Map<string, Uint8Array>(), pictures: BoardFacts["pictures"] = [], images: NonNullable<BoardFacts["images"]> = []
  board.panels.forEach((p, i) => {
    const d = panelData(p, data(p.source))
    if (waitingOf(p, d)) return
    if (p.type === "plot" || p.type === "score") {
      const score = p.type === "score" ? scoreView(p, d, ask) : undefined, v = score?.plot ?? plotView(p as Extract<Panel, { type: "plot" }>, d, ask)
      const all = [...v.lines, ...(v.others ?? [])].flatMap(l => (l.every ? [...l.values, ...l.every] : l.values)).filter(Number.isFinite)
      const lo = v.range?.lo ?? (all.length ? Math.min(...all) : 0), hi = v.range?.hi ?? (all.length ? Math.max(...all) : 0)
      const [w, h] = SEEN.chart
      files.set(`panel-${i + 1}.png`, encodePng(chartPixels(c, v.lines, { width: w, height: h, lo, hi, log: v.log, fine: true, thick: 3, pad: chartPad(v.lines, 3, true), background: c.panel, gridAt: v.marks.map(m => m.at).filter(at => at > 0 && at < 1), levels: score?.baseline === undefined ? undefined : [score.baseline], others: v.others }), w, h))
      pictures.push({ panel: i + 1, rows: plotHeight })
    } else if (p.type === "squares") {
      const v = squaresView(p, d), w = SEEN.square
      files.set(`panel-${i + 1}.png`, encodePng(rasterShapes({ width: w, height: w, background: hexRgb(c.panel), view: v.box, frame: hexRgb(c.muted), gap: 2, shapes: v.squares.map((s): Shape => ({ points: cornersOf(s, v.size), fill: hexRgb(straight(s) ? c.agent : c.accent), alpha: straight(s) ? 0.55 : 1 })) }), w, w))
      pictures.push({ panel: i + 1, rows: Math.max(4, plotHeight) })
    } else if (p.type === "images") {
      // the agent's pictures are its own files: what it is told is how large the pane drew them, laid out as on screen
      const v = imagesView(p, d), plan = imagesPlan(v.files.length, v.newest, aspectOf(v.files.map(f => openPicture(f.abs, f.mtime, f.size))), cardInner(size.cols), plotHeight + 1)
      images.push({ panel: i + 1, across: plan.layout.cols, down: Math.ceil(plan.shown.length / plan.layout.cols), cols: plan.layout.cellW, rows: plan.layout.picH })
    }
  })
  const facts: BoardFacts = { item, cols: size.cols, rows: size.rows, tall: size.tall, pictures, ...(images.length ? { images } : {}), panels: board.panels.length, merge: board.panels.filter(p => p.type === "plot" || p.type === "runs").length, fixed: size.room?.used, drawings: size.room?.plots, dir, at: now }
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) if (/^panel-\d+\.png$/.test(name) && !files.has(name)) rmSync(join(dir, name), { force: true })
  for (const [name, bytes] of files) await Bun.write(join(dir, name), bytes)
  await Bun.write(join(dir, "board.txt"), boardText(board, data, facts, now, ask) + (activity.length ? "\nExperiment activity\n" + activity.join("\n") + "\n" : ""))
  boardFacts.set(sessionId, facts)
  return facts
}

function ClassificationCard({ result, width }: { result: Classification; width: number }) {
  const c = useTheme(), [expanded, setExpanded] = useState(false)
  useKeys(e => { if (plain(e, "e")) { e.preventDefault(); setExpanded(v => !v) } })
  const { labels, counts, missed } = result
  return <Card kind="accent" title="Confusion matrix" note={result.model} width={width} right={`${result.correct}/${result.total} correct`}>
    <text fg={c.muted} wrapMode="word">{`Target ${result.target} · rows are actual labels, columns are predictions`}</text>
    <Table columns={["Actual", ...labels.map(label => "Pred " + label)]} rows={counts.map((row, i) => [labels[i]!, ...row.map(String)])} width={cardInner(width)} />
    {result.fixed !== undefined && <text fg={c.text} wrapMode="word">{`Compared with baseline · ${result.fixed} corrected · ${result.regressed} previously correct now wrong`}</text>}
    {!!missed.length && <box onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); setExpanded(v => !v) } }}>
      <text fg={c.agent} selectable={false}>{`${expanded ? "Hide" : "Show"} ${missed.length} errors · E`}</text>
    </box>}
    {expanded && <text fg={c.text} wrapMode="word">{result.idColumn + " · " + missed.join(", ")}</text>}
  </Card>
}

/**
 * The Board. Where the pane has the room its cards are frames with rounded corners (the person, 2026-12-09, wanted
 * the frames of the middle column in the other areas too): a framed card takes one column more than a card with a
 * bar, so the Board is laid out one column narrower.
 */
export function BoardPane({ sessionId, width, height, briefRows }: { sessionId: string; width: number; height: number; /** the rows the brief takes, where Compute stands beside the Board (kit/board.ts, briefBeside) */ briefRows?: number }) {
  const c = useTheme()
  const framed = width >= FRAME_MIN_W
  // The cards the person closed, by their headings (the person, 2026-12-09: the mark that closes belongs on each card
  // of the Board, the score by attempt and every other, and not on the Board). They are closed for as long
  // as the pane stands, and one row under the Board brings them back.
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const closing = useMemo(() => (framed ? { closed, close: (title: string) => setClosed(was => new Set([...was, title])) } : undefined), [framed, closed])
  const n = framed ? closed.size : 0
  return <FramedCards.Provider value={framed}><CardClose.Provider value={closing}>
    <box flexGrow={1} minHeight={0}>
      <BoardBody sessionId={sessionId} width={framed ? width - 1 : width} height={height - (n ? 1 : 0)} briefRows={briefRows} />
      {n ? <box height={1} flexShrink={0} paddingLeft={1} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); setClosed(new Set()) } }}>
        <text wrapMode="none" selectable={false} fg={c.muted}>{fit(`▸ ${n === 1 ? "1 card is closed" : `${n} cards are closed`} · a click here shows ${n === 1 ? "it" : "them"} again`, width - 2)}</text>
      </box> : null}
    </box>
  </CardClose.Provider></FramedCards.Provider>
}
function BoardBody({ sessionId, width, height, briefRows }: { sessionId: string; width: number; height: number; briefRows?: number }) {
  const briefHas = briefRows ?? briefShare(height)
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  // nothing here shows the words of a reply as they arrive: what a reply changes on the Board is read a few times a second
  useTopicAtMost(`session:${sessionId}`)
  const s = app.lab.session(sessionId)
  useEffect(() => { if (s) void app.lab.ensureHistory(s) }, [sessionId])
  const items: Item[] = useMemo(() => (s ? (s.history.length ? [...s.history, ...s.items] : s.items) : []), [s?.history, s?.items])
  const found = useMemo(() => latestBoard(items), [items])
  // what is being solved and how it stands, as the agent last wrote it: kept at the top, above what the files draw
  const briefed = useMemo(() => latestBrief(items), [items])
  // the score file is looked for whatever the agent handed over: an experiment that writes it has its score drawn without asking
  const sources = useMemo(() => [...new Set([SCORE_FILE, ...(found ? sourcesOf(found.board) : [])])], [found?.itemId])
  const [again, setAgain] = useState(0)
  // how the person looking has asked for the charts to be drawn; until they ask, as the board says
  const [ask, setAsk] = useState<PlotAsk>({})
  const cwd = s?.record.cwd
  const feed = useMemo(() => (cwd ? new Feed(cwd) : undefined), [cwd, again])
  const [, redraw] = useState(0)
  const busy = useRef(false)
  // the board as it is now, for the reading that runs once a second: a later board that names the same files with
  // other panels (a heat map where there was a plot) has its files read as that board needs, not as the first one did
  const latest = useRef(found?.board)
  latest.current = found?.board
  const [compute, setCompute] = useState<ComputeCharts>()
  // the attempts of the score file, listed under its chart: the row the keyboard is on, the rows that are open, and
  // whether all of them are listed where the first screen holds fewer
  const [list, setList] = useState<{ at?: number; open: Set<number>; all: boolean; brief: BriefShown }>({ open: new Set(), all: false, brief: "part" })
  // the rows the brief takes when nothing cuts it, as it was last drawn
  const [briefTall, setBriefTall] = useState(0)
  const working = s?.record.status === "working" || s?.record.status === "waiting"
  const turnOutcomes = useMemo(() => outcomes(items, working, cwd), [items, working, cwd])
  const currentItems = useRef(items)
  // How wide the work lies, for the row at the head of the attempts: looked at again when the score file was written,
  // and every few seconds for a path that began or a direction that was named.
  const scoreRead = (() => { try { return cwd ? readScoreFile(cwd) : undefined } catch { return undefined } })()
  const lineTasks = useRef(new Map<string, string>()).current
  const breadth = useMemo(() => {
    try { return breadthOf(linesOf(linePaths(app.lab.store, sessionId, scoreRead, lineTasks, cwd ? rowWriters(cwd) : undefined)), directionsFor(app.lab.store, sessionId), scoreRead) }
    catch { return breadthOf(undefined, [], scoreRead) }
  }, [sessionId, scoreRead, Math.floor(Date.now() / 5000)])
  currentItems.current = items
  useEffect(() => {
    if (!feed || !sources.length) return
    let gone = false
    const look = () => {
      if (busy.current) return
      busy.current = true
      const b = latest.current
      if (app.compute && cwd) {
        try {
          const next = computeCharts(app.compute, cwd, sessionId, currentItems.current)
          setCompute(previous => previous?.key === next?.key ? previous : next)
        } catch { setCompute(undefined) }
      }
      // once a second the page is drawn again in any case: "written 12s ago" has to count on while nothing is written
      void feed.refresh(sources, Date.now(), wholeSources(b), wideSources(b), pictureSources(b), spreadSources(b), cwd ? disprovedIn(cwd) : []).catch(() => false).then(() => { busy.current = false; if (!gone) redraw(n => n + 1) })
    }
    look()
    const t = setInterval(look, 1000)
    return () => { gone = true; clearInterval(t) }
  }, [feed, sources.join("\n"), app.compute, sessionId])
  const packing = usePackingComparison(compute?.packing)
  const declared = feed ? boardShown(found?.board, feed.data(SCORE_FILE)) : found?.board
  const hasDeclaredScores = declared?.panels.some(p => p.type === "score" || p.source.startsWith(".roguescientist-compute/"))
  const automaticPanels = hasDeclaredScores ? [] : compute?.panels ?? []
  const automatic = !!compute && (!declared || automaticPanels.length > 0 || !!compute.classification)
  const board: Board | undefined = automatic ? { ...declared, type: "board", title: declared?.title ?? "Compute scores",
    panels: hasDeclaredScores ? [...(declared?.panels ?? []), ...automaticPanels] : [...automaticPanels, ...(declared?.panels ?? [])] } : declared
  const dataOf = (source: string): SourceData => compute?.data.get(source) ?? feed?.data(source) ?? { runs: [], more: 0 }
  const scroll = useRef<ScrollBoxRenderable>(null)
  // The number the experiment is about leads the board, with what was tried for it listed under its chart: how the
  // work stands is read before anything else. Not in a short pane, where every row is the chart's.
  const lead = height >= SHORT_PANE ? board?.panels.find((p): p is Extract<Panel, { type: "score" }> => p.type === "score" && p.source === SCORE_FILE) : undefined
  // The attempts and what is said of each are made again only when what they are made from has changed: the score
  // file as read, the conversation, the ledger. The Board is drawn again once a second and at every part of a reply
  // that arrives, and making them at each drawing was most of what the Board did (1,288 attempts, 2026-12-14).
  const scoreData = dataOf(SCORE_FILE)
  const tried = useMemo(() => (lead ? attemptsOf(panelData(lead, scoreData), lead) : undefined), [lead, scoreData])
  const order = useMemo(() => (tried ? foldRepeats([...tried.list].reverse(), tried.goal) : []), [tried])
  const turns = useMemo(() => attemptTurns(items, tried?.list ?? []), [items, tried])
  // who wrote each attempt, as far as Rogue Scientist saw it written: the agents working in the directory when the row appeared
  const ledger = cwd && tried ? ledgerStands(cwd) : ""
  const writers = useMemo(() => {
    const by = new Map<number, string>()
    if (cwd && tried) for (const a of tried.list) { const who = writerOf(provenanceOf(cwd, a.n)?.by ?? [], a.path); if (who) by.set(a.n, who) }
    return by
  }, [cwd, tried, ledger])
  const leadRows = clamp(Math.floor((height - 3) * 0.3), 6, 14)
  const most = list.all ? Infinity : attemptsShown(height - 3, leadRows)
  // how much of the brief is shown, and what a press on it shows next (briefNext): beside a list of attempts it
  // can be shut to two rows, and one cut at its share of the pane opens whole
  const beside = !!(lead && tried), briefShut = beside && list.brief === "shut"
  const briefAlone = !board || !feed
  const briefCut = !briefAlone && !briefShut && briefTall > briefHas - 2
  const pressBrief = () => setList(l => ({ ...l, brief: briefNext(l.brief, briefCut, beside) }))
  const openAttempt = (n: number) => {
    setList(l => { const open = new Set(l.open); if (open.has(n)) open.delete(n); else open.add(n); return { ...l, at: n, open } })
    // once it is drawn at its new height it is brought whole into view
    setTimeout(() => { const box = scroll.current; box?.afterLayout(() => { const row = box.findDescendantById(attemptRowId(n)); if (row) box.scrollChildIntoView(row, { align: openedRowAlign(row.height, box.viewport.height) }) }) }, 0)
  }
  // a click on a dot of the chart: its attempt is chosen in the list, which shows all of its rows when that one is not
  // among the first, and is brought into view
  const showAttempt = (n: number) => {
    const listed = order.slice(0, most).some(a => a.n === n)
    setList(l => ({ ...l, at: n, all: l.all || !listed }))
    setTimeout(() => { const box = scroll.current; box?.afterLayout(() => { const row = box.findDescendantById(attemptRowId(n)); if (row) box.scrollChildIntoView(row, { align: "nearest" }) }) }, 0)
  }
  // Board below what is shown. The scroll box says when its place, its content or its size changes; nothing is polled.
  const [more, setMore] = useState(false)
  const [tall, setTall] = useState(0)
  const drawn = !!s && !!board && !!feed
  // The brief is the first thing of the Board, and the Board is read from its top. When the brief comes to stand
  // there after the pane was drawn (a goal taken up again a moment after start, the agent's first brief), the pane
  // had moved down with what was under it and showed the brief's last rows only.
  const topKey = `${drawn}:${kept.has(sessionId)}`
  useEffect(() => { const box = scroll.current; if (!box) return; const top = () => box.scrollTo(0); top(); const t = setTimeout(top, 400); return () => clearTimeout(t) }, [topKey])
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    const read = () => { setMore(box.scrollHeight - box.viewport.height - box.scrollTop > 0); setTall(box.scrollHeight) }
    const bar = box.verticalScrollBar, sized = [box.content, box.viewport]
    bar.on("change", read); sized.forEach(p => p.on("resize", read)); read()
    return () => { bar.off("change", read); sized.forEach(p => p.off("resize", read)) }
  }, [drawn])
  useKeys(e => {
    const plots = board?.panels.filter((p): p is Extract<Panel, { type: "plot" }> => p.type === "plot") ?? []
    if (plain(e, "r")) { e.preventDefault(); setAgain(n => n + 1) }
    else if (plain(e, "l") && (plots.length || board?.panels.some(p => p.type === "score"))) { e.preventDefault(); setAsk(a => ({ ...a, log: !(a.log ?? plots[0]?.scale === "log") })) }
    // a score over time close up, and whole again
    else if (plain(e, "z") && board && feed) {
      // from what the first such chart shows now, which may be close up without having been asked to
      const p = board.panels.find(p => p.type === "score" || (p.type === "plot" && p.best))
      if (p) { e.preventDefault(); const shown = p.type === "score" ? scoreView(p, dataOf(p.source), ask).plot.close : p.type === "plot" ? plotView(p, panelData(p, dataOf(p.source)), ask).close : false; setAsk(a => ({ ...a, zoom: !shown })) }
    }
    // no smoothing, some, much, and round again
    else if (plain(e, "s") && plots.length) { e.preventDefault(); setAsk(a => { const now = a.smooth ?? plots[0]!.smooth ?? 0; return { ...a, smooth: now < 0.6 ? 0.6 : now < 0.9 ? 0.9 : 0 } }) }
    // the attempts: J and K choose one, Enter opens it, A lists all of them or the first screen's again
    else if (tried && (plain(e, "j") || plain(e, "k"))) {
      e.preventDefault()
      const shown = order.slice(0, most), here = shown.findIndex(a => a.n === list.at)
      const a = shown[here < 0 ? 0 : clamp(here + (e.name === "j" ? 1 : -1), 0, shown.length - 1)]
      if (a) { setList(l => ({ ...l, at: a.n })); scroll.current?.scrollChildIntoView(attemptRowId(a.n), { align: "nearest" }) }
    }
    else if (tried && plain(e, "return") && list.at !== undefined) { e.preventDefault(); openAttempt(list.at) }
    else if (tried && plain(e, "a")) { e.preventDefault(); setList(l => ({ ...l, all: !l.all })) }
    else if (briefed && plain(e, "b")) { e.preventDefault(); pressBrief() }
    else if (plain(e, "pageup")) { e.preventDefault(); scroll.current?.scrollBy(-0.9, "viewport") }
    else if (plain(e, "pagedown") || plain(e, "space")) { e.preventDefault(); scroll.current?.scrollBy(0.9, "viewport") }
    else if (plain(e, "home")) { e.preventDefault(); scroll.current?.scrollTo(0) }
    else if (plain(e, "end")) { e.preventDefault(); scroll.current?.scrollTo(Infinity) }
  })
  // What is drawn is saved for the agent, which cannot see it: a few seconds after it last changed, and not more
  // often while a run keeps writing.
  const seen = useRef<{ run?: () => Promise<unknown>; timer?: ReturnType<typeof setTimeout>; last: number }>({ last: 0 })
  const seenKey = board && feed && tall ? [found?.itemId ?? "score", feed.version, compute?.key ?? "", packing?.comparison ? "packing" : packing?.error, width, height, tall, ask.log, ask.smooth, ask.zoom, c.name].join("|") : ""
  useEffect(() => {
    if (!seenKey || !board || !feed) return
    const item = found?.itemId ?? "score", size = { cols: width, rows: height, tall, room: boardRoom(board, dataOf, height - 1, width, ask) }
    const activity = [...(compute?.activity ?? [])]
    if (compute?.classification) activity.push(...classificationSummary(compute.classification))
    if (compute?.packing && packing) {
      activity.push("Packing comparison: " + compute.packing.baseline + " / " + compute.packing.candidate)
      if (packing.error) activity.push("Comparison failed: " + packing.error)
      else if (packing.comparison) {
        const changed = packing.comparison.changed.map(p => p.n)
        activity.push("Changed puzzles: " + (changed.join(", ") || "none"), "Unchanged puzzles: " + packing.comparison.unchanged)
      }
    }
    seen.current.run = () => saveSeen(c, sessionId, item, board, dataOf, size, plotHeightFor(board, dataOf, height - 1, width, ask), ask, Date.now(), activity)
    if (seen.current.timer) return
    seen.current.timer = setTimeout(() => { seen.current.timer = undefined; seen.current.last = Date.now(); void seen.current.run?.().catch(() => {}) }, Math.max(600, 4000 - (Date.now() - seen.current.last)))
  }, [seenKey])
  useEffect(() => () => { if (seen.current.timer) clearTimeout(seen.current.timer) }, [])
  const say = (text: string) => <box flexGrow={1} padding={1}><text fg={c.muted} wrapMode="word">{text}</text></box>
  if (!s) return say("The conversation this board belongs to is no longer here.")
  const agentName = app.lab.providers.get(s.record.provider)?.name ?? "the agent"
  // The brief is what the work is about (the problem, what is measured, the number to beat, the budget), and it is
  // shown whole: closed to its "Next" line, the person no longer saw what exactly was being worked on. It can be
  // folded, with a click or B, by someone who wants the room for the list.
  // Over charts it has a third of the pane (briefShare): one longer than that is cut there, says so at its right,
  // and a click or B opens it whole.
  const briefRoom = briefAlone || list.brief === "whole" ? undefined : briefHas - 2
  const briefSays = briefed ? (briefed.brief.stopped ? `Stopped: ${briefed.brief.stopped}` : briefed.brief.problem) : ""
  // The goal the person set (/goal) is the first thing of the brief: what is to be reached, until when, and what
  // Rogue Scientist did about it last. It is said here and not in the chat.
  const goalSet = kept.get(sessionId)
  // A goal that ended is not "pending", the word for a row with no value yet: it says what the goal was, as the
  // brief has it, and since when and why it is no longer kept (a run at rest read "Goal pending", 2026-12-15).
  const goalEnded = goalSet ? undefined : goalOver(items)
  const goalRows = (() => {
    if (!goalSet && !goalEnded) return null
    const inner = cardInner(width), label = inner < 50 ? 0 : 11, room = Math.max(8, inner - label)
    const field = (name: string, rows: string[], fg: string, key: string) => <box key={key} flexDirection="row" flexShrink={0}>
      {label ? <text fg={c.faint} wrapMode="none" selectable={false} width={label} flexShrink={0}>{name}</text> : null}
      <box flexGrow={1} flexShrink={1} minWidth={0}>{rows.map((row, i) => <text key={i} fg={fg} wrapMode="none">{row}</text>)}</box>
    </box>
    if (!goalSet) {
      const was = briefed?.brief.goal?.objective, how = `no longer kept since ${clockAt(goalEnded!.ts)} · ${goalEnded!.why}`
      return <box flexShrink={0} marginBottom={briefed && !briefShut ? 1 : 0}>
        {field("Goal", wrapText(label ? was ?? how : `Goal: ${was ?? how}`, room), was ? c.text : c.muted, "g")}
        {was ? field("", wrapText(how, room), c.muted, "s") : null}
      </box>
    }
    const left = Math.max(0, goalSet.until - Date.now())
    const stands = [...(endless(goalSet.until) ? ["no time limit"] : [`until ${clockAt(goalSet.until)}`, `${span(left)} left`]), goalSet.asked > 1 ? `sent on ${goalSet.asked - 1} ${goalSet.asked === 2 ? "time" : "times"}` : "", goalSet.still ? `${goalSet.still} ${goalSet.still === 1 ? "turn" : "turns"} without real gain` : ""].filter(Boolean).join(" · ")
    return <box flexShrink={0} marginBottom={briefed && !briefShut ? 1 : 0}>
      {field("Goal", wrapText(goalSet.objective ?? "Keep working", room), c.text, "g")}
      {field("", wrapText(stands, room), c.muted, "s")}
      {goalSet.help ? field("Help", wrapText(`${goalSet.help.says} · ${clock(goalSet.help.at)}`, room), c.muted, "h") : null}
    </box>
  })()
  // The brief card is always there, at the top of the Board, with every row it will hold: what has no value yet
  // says "pending". Before, it appeared only once the agent had written a brief, and a row was simply missing until
  // it was filled (the person wanted it always there, with what is not yet known shown as pending, 2026-12-07).
  const lead0 = !s.record.parentId && !s.record.runId
  const bInner = cardInner(width), bLabel = bInner < 50 ? 0 : 11, bRoom = Math.max(8, bInner - bLabel)
  const bField = (name: string, rows: string[], fg: string, key: string) => <box key={key} flexDirection="row" flexShrink={0}>
    {bLabel ? <text fg={c.faint} wrapMode="none" selectable={false} width={bLabel} flexShrink={0}>{name}</text> : null}
    <box flexGrow={1} flexShrink={1} minWidth={0}>{rows.map((row, i) => <text key={i} fg={fg} wrapMode="none">{bLabel || i ? row : `${name}: ${row}`}</text>)}</box>
  </box>
  const pendingRow = (name: string) => bField(name, ["pending"], c.faint, `p-${name}`)
  // What Rogue Scientist knows from the record is not "pending": the first score in the score file is the number to beat,
  // whether or not the agent has written it into its brief yet ("Baseline pending" stood over a chart that said 28.94).
  const firstTried = tried && !tried.cut ? tried.list.find(a => Number.isFinite(a.score)) : undefined
  // a score a Compute job measured counts as well, before any row is in the score file
  const firstDrawn = (() => {
    if (firstTried || !board) return undefined
    for (const p of board.panels) {
      if (p.type !== "score") continue
      try {
        const row = dataOf(p.source).runs[0]?.table.rows[0] as Record<string, unknown> | undefined, v = row?.[p.column ?? "score"]
        if (typeof v === "number" && Number.isFinite(v)) return v
      } catch { /* not known from this panel */ }
    }
    return undefined
  })()
  const baselineKnown = firstTried?.score !== undefined ? `${precise(firstTried.score)} · the first attempt in ${SCORE_FILE}` : firstDrawn !== undefined ? `${precise(firstDrawn)} · the first score measured` : undefined
  const askedFirst = lead0 && !briefed ? items.find(i => i.kind === "user" && i.source === "user") : undefined
  // The machines are the compute manager's, an agent of its own that starts with the first research path
  // (src/collab/manager.ts). Until 2026-12-18 this row waited for the one that leads to look at the compute, which
  // is no step of its work any more (src/board/order.ts).
  const managed = (() => { if (!lead0) return undefined; try { const id = managerOf(app.lab.store, sessionId); return id ? app.lab.store.session(id) : undefined } catch { return undefined } })()
  const briefCard = briefed || goalRows || lead0 ? <Card kind="accent" glyph="◆" title={briefed?.brief.title ?? "Brief"} right={briefed ? (briefShut ? "▸ the brief" : briefCut && list.brief === "part" ? "▸ the whole brief" : `as ${agentName} wrote it at ${clock(briefed.ts)}`) : goalRows ? "the goal you set" : `${agentName} has not written it yet`} width={width} onPress={briefed && (beside || briefCut || list.brief === "whole") ? pressBrief : undefined}>
    <box flexShrink={0} maxHeight={briefRoom} overflow="hidden"><box flexShrink={0} onSizeChange={briefShut ? undefined : function (this: BoxRenderable) { setBriefTall(this.height) }}>
    {goalRows ?? (lead0 && !briefShut ? pendingRow("Goal") : null)}
    {briefed ? (briefShut ? wrapText(briefSays, cardInner(width)).slice(0, 2).map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row}</text>)
      : <BriefView core pending={lead0} baselineKnown={baselineKnown} brief={briefed.brief} width={cardInner(width)} live={s.record.status === "working"} short={height < SHORT_PANE} agent={agentName} />)
      : lead0 ? <box flexShrink={0}>
        {/* what the person asked is the problem until the agent says it in its own words: Rogue Scientist has it, so it is not "pending" */}
        {askedFirst?.kind === "user" ? bField("Problem", wrapText(askedFirst.text.replace(/\s+/g, " ").trim(), bRoom).slice(0, 3), c.text, "asked") : pendingRow("Problem")}
        {pendingRow("Measured")}
        {baselineKnown ? bField("Baseline", wrapText(baselineKnown, bRoom), c.text, "baseline") : pendingRow("Baseline")}
      </box> : null}
    {lead0 && !briefShut ? bField("Compute", [managed ? `the compute manager, since ${clock(managed.createdAt)}` : "pending"], managed ? c.muted : c.faint, "compute") : null}
    </box></box>
  </Card> : null
  if ((!board || !feed) && briefCard) return <box flexGrow={1} minHeight={0}>
    <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>{briefCard}</scrollbox>
    <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} wrapMode="none" selectable={false}>{fit(`No charts yet: they are drawn here when the work writes its numbers to files`, width - 2)}</text></box>
  </box>
  if (!board || !feed) return say(feed && scoreFileFault(feed.data(SCORE_FILE)) || `Waiting for this session’s first Compute job, an agent board, or a score in ${SCORE_FILE}.`)
  const now = Date.now()
  const data = dataOf
  // Keep the last verdict visible while the attempt it refers to is still in the score file.
  const lastJudged = cwd && board.panels.some(p => p.type === "score" && p.source === SCORE_FILE) ? judged.get(cwd) : undefined
  const verdict = lastJudged && data(SCORE_FILE).runs.some(({ table }) => {
    const index = table.lines?.indexOf(lastJudged.n) ?? lastJudged.n - 1
    const extremes = table.stats?.get("score")
    const row = table.rows[index] ?? [...(extremes?.lows ?? []), ...(extremes?.highs ?? [])].find(e => e.at === lastJudged.n)?.row
    return row && rowHash(row) === lastJudged.hash
  }) ? lastJudged : undefined
  // where the best row of the score file came from: who wrote it and whether the code it ran is saved. The conversation
  // said so once, as the row was written, and that line is long gone by the time the chart is looked at (Experiment 032).
  // Not in a short pane, where every row is the chart's.
  const scored = cwd && height >= SHORT_PANE ? board.panels.find((p): p is Extract<Panel, { type: "score" }> => p.type === "score" && p.source === SCORE_FILE) : undefined
  const top = scored ? scoreCount(scored, panelData(scored, data(SCORE_FILE))).best?.n : undefined
  const origin = cwd && top !== undefined ? provenanceOf(cwd, top) : undefined
  // beside a list of attempts, where the best came from is said in its row of the list once that is opened
  const bestFrom = origin ? provenanceLine(origin, { at: true, now, here: sessionId, codeFirst: true }) : ""
  const from = origin && !beside ? `★ Best: ${bestFrom}` : ""
  // the goal the person set (/goal), beside the best: how far the work is from what was asked
  const aim = kept.get(sessionId)
  const goalSays = aim?.target ? `goal ${targetText(aim.target, tried?.goal)}` : aim?.objective ? "a goal is set" : undefined
  // what is being worked on now: the way the brief says is running, while the agent works or a job of its runs
  const newest = tried?.list[tried.list.length - 1]
  // A row is written when an attempt has ended, so the newest row names what was tried last and not what runs now
  // ("Provided grid baseline · working 2m 34s" stood there while a diagonal packing ran). What runs now is the way
  // the brief says is running, or the job that runs; a search that writes rows as it goes is named by its rows.
  const jobName = compute?.activity.map(line => / · running\b/.test(line) ? line.split(" · ")[0]!.trim() : "").findLast(Boolean)
  const jobRuns = !!jobName
  const repeats = working && s.turnStartedAt && newest?.at !== undefined && newest.at >= s.turnStartedAt && tried!.list.filter(a => a.name === newest.name && (a.at ?? 0) >= s.turnStartedAt!).length > 1 ? newest.name : undefined
  const runningWay = briefed?.brief.approaches.findLast(a => a.state === "running")?.name ?? jobName ?? repeats
  // another model is at work for this conversation (asked by its agent, by the person, or brought in by Rogue Scientist on a plateau)
  const others = app.helpers.running(sessionId), batch = app.helpers.active(sessionId)
  // research paths are named: "GPT via Codex, GPT via Codex · helping" said nothing of what was being tried
  const onPaths = others.filter(h => h.path)
  const othersSay = onPaths.length && onPaths.length === others.length
    ? `${onPaths.length === 1 ? "1 research path" : `${onPaths.length} research paths side by side`}${batch ? ` · ${span(Date.now() - batch.startedAt)}` : ""} · ${onPaths.map(h => h.path).join(", ")}`
    : others.length ? `${others.map(h => `${agentMark(h.name).glyph} ${h.name}`).join(", ")} · ${batch?.byRogueScientist ? "brought in by Rogue Scientist, the score stood still" : "helping"}${batch ? ` · ${span(Date.now() - batch.startedAt)}` : ""}` : undefined
  const nowSays = othersSay ?? (working && s.turnStartedAt ? `${runningWay ?? "The next attempt"} · working ${span(Date.now() - s.turnStartedAt)}` : jobRuns ? `${runningWay ?? "A job"} · still running` : undefined)
  // Beside the list of attempts the jobs are not listed again. A job that failed is a row of that list already, with
  // why in the agent's own words when it is opened; a card that named it a second time, in what the job last
  // printed ("rejected_more": 163 · Command exited with code 1), had the person asking what it was. What stays is
  // the one thing the list does not say: a checked score whose files have changed since. Without a list, the jobs
  // are all there is to show.
  const activityLines = (compute?.activity ?? []).filter(line => !beside || line.includes(" · Needs verification"))
  const room = height - 1 - (verdict ? 1 : 0) - (from ? 1 : 0)
  // the layouts the board names are drawn in the one card of layouts, and not as a card each
  const layouts: LayoutEntry[] = board.panels.flatMap(p => {
    if (p.type !== "squares") return []
    const read = panelData(p, data(p.source))
    if (waitingOf(p, read)) return []
    const view = squaresView(p, read)
    return view.squares.length ? [{ key: p.source + "|" + panelTitle(p), title: panelTitle(p), view }] : []
  })
  // charts pressed below the height they are read at: only in a short pane, which only the person can make taller
  const charts = board.panels.some(p => p.type === "plot" || p.type === "score" || p.type === "squares" || p.type === "images")
  const chartRows = charts ? plotHeightFor(board, data, room, width, ask, height < SHORT_PANE) : SMALL_PICTURE
  // The brief stays where it is: at the top of the Board, above what scrolls. With no goal it was drawn under the
  // attempts or at the very end, and scrolled away with them (the person wanted the brief to stay in the top right
  // corner, 2026-12-07). It takes as many rows as Compute beside it, and a third of the pane at most, so the score
  // under it is never pushed out; opened whole by the person, as much as the pane has.
  return <box flexGrow={1} minHeight={0}>
    {briefCard ? <box flexShrink={0} maxHeight={list.brief === "whole" ? height : briefHas} overflow="hidden">{briefCard}</box> : null}
    <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
      {lead && tried ? <PanelView panel={lead} data={data(lead.source)} width={width} plotHeight={leadRows} now={now} ask={ask} stands={standing(tried, goalSays)} onAttempt={showAttempt} /> : null}
      {lead && tried ? <AttemptsCard attempts={tried} order={order} most={most} all={list.all} turns={turns} outcomes={turnOutcomes} width={width} selected={active ? list.at : undefined} open={list.open}
        running={nowSays} breadth={breadth} bestFrom={bestFrom || undefined} writers={writers} active={active} onPress={openAttempt} onAll={() => setList(l => ({ ...l, all: !l.all }))} /> : null}
      {compute?.classification && <ClassificationCard result={compute.classification} width={width} />}
      {/* every picture of a layout in one card: what an experiment changed, and the layouts the board names */}
      <LayoutsCard key={compute?.packing?.key ?? "layouts"} pair={compute?.packing} result={packing?.comparison} error={packing?.error} layouts={layouts} width={width} height={height} />
      {!!activityLines.length && <Card kind="accent" glyph="◆" title={beside ? "To be checked again" : "Jobs"} width={width}>
        {activityLines.map((line, index) => <text key={index} fg={line.includes(" · Failed") || line.includes(" · Needs verification") ? c.warn : c.text} wrapMode="word">{line}</text>)}
      </Card>}
      {(board.left ?? []).map(l => <box key={`left-${l.panel}`} flexShrink={0} paddingLeft={1} marginTop={1}><text fg={c.warn} wrapMode="word">{`Not drawn: ${l.why}. ${agentName} is told when its reply has ended.`}</text></box>)}
      <BoardView board={{ ...board, panels: board.panels.filter(p => p.type !== "squares" && !(lead && tried && p === lead)) }} data={data} width={width} height={room} now={now} short={height < SHORT_PANE} ask={ask} />
    </scrollbox>
    {from ? <box height={1} flexShrink={0} paddingX={1}><text fg={c.muted} wrapMode="none">{fit(from, width - 2)}</text></box> : null}
    {verdict ? <box height={1} flexShrink={0} paddingX={1}><text fg={verdict.failed || !verdict.same ? c.warn : c.good} wrapMode="none">{fit(`${verdict.failed ? "!" : verdict.same ? "✓" : "✗"} ${judgedLine(verdict)}`, width - 2)}</text></box> : null}
    <box height={1} flexShrink={0} paddingX={1}><text fg={more ? c.muted : c.faint} wrapMode="none" selectable={false}>{boardFooter(board, data, now, width - 2, active, more, chartRows < SMALL_PICTURE ? { rows: chartRows, keys: `${chordLabel(app.lab.config.keys.leader)} z` } : undefined)}</text></box>
  </box>
}
