/**
 * The map of the Analytics page zoomed and pointed at (ui/analytics-pane.tsx): which part of the map is in view, where
 * a place of it is on the screen, the names written over it, and what is said of the try under the pointer.
 */
import { precise } from "../../core/format"
import { agentMark } from "../../core/marks"
import { whenSaid } from "../../board/lines"
import { beats } from "../../board/score"
import type { ExplorationSpace } from "../../board/space"
import { wrapLine } from "../request-text"
import { fit } from "./layout"
import { dotsPlace } from "./raster"

const count = (v: number) => v.toLocaleString("en-US")

/** The part of the map in view: its left and bottom edge and its side, in the map's own units (all of it is 0 to 1). */
export interface MapView { x: number; y: number; side: number }
export const WHOLE: MapView = { x: 0, y: 0, side: 1 }
/** How near the map can be zoomed. The tries of one note stand in a small pile, and this parts the pile into dots. */
export const MOST_ZOOM = 64

export const isWhole = (v: MapView) => v.side >= 0.9999
export const zoomOf = (v: MapView) => 1 / v.side

/** A view kept on the map: never larger than all of it, never nearer than MOST_ZOOM, its middle never off the map. */
export function keepView(v: MapView): MapView {
  const side = Math.max(1 / MOST_ZOOM, Math.min(1, v.side))
  if (side >= 0.9999) return WHOLE
  const half = side / 2
  return { side, x: Math.max(-half, Math.min(1 - half, v.x)), y: Math.max(-half, Math.min(1 - half, v.y)) }
}

/** The view `by` times nearer (below 1, farther), round the place `fx`, `fy` of the view (0 to 1, up is up), which stays where it is. */
export function zoomAt(v: MapView, fx: number, fy: number, by: number): MapView {
  const side = Math.max(1 / MOST_ZOOM, Math.min(1, v.side / by))
  const mx = v.x + fx * v.side, my = v.y + fy * v.side
  return keepView({ side, x: mx - fx * side, y: my - fy * side })
}

/** The view after the map was dragged by a share of the view: `dx` to the right, `dy` up. */
export function panBy(v: MapView, dx: number, dy: number): MapView {
  if (isWhole(v)) return v
  return keepView({ side: v.side, x: v.x - dx * v.side, y: v.y - dy * v.side })
}

/** A place on the map in the units of the view: 0 to 1 both ways where it is in view. */
export const toView = (v: MapView, x: number, y: number): readonly [number, number] => [(x - v.x) / v.side, (y - v.y) / v.side] as const
export const inView = (v: MapView, x: number, y: number) => x >= v.x && x <= v.x + v.side && y >= v.y && y <= v.y + v.side

/** How many of the points are in view. */
export function shownCount(space: ExplorationSpace, v: MapView): number {
  if (isWhole(v)) return space.points.length
  let n = 0
  for (const [x, y] of space.at) if (inView(v, x, y)) n++
  return n
}

/** The view that holds these points, with a little room round them. */
export function viewOn(space: ExplorationSpace, indices: readonly number[]): MapView {
  if (!indices.length) return WHOLE
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const i of indices) {
    const [x, y] = space.at[i] ?? [0.5, 0.5]
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  const side = Math.max(x1 - x0, y1 - y0) * 1.3 + 0.03
  return keepView({ side, x: (x0 + x1) / 2 - side / 2, y: (y0 + y1) / 2 - side / 2 })
}

/** A picture of `cols` by `rows` characters, drawn `pw` by `ph` pixels with `pad` of them free at each edge. */
export interface MapFrame { cols: number; rows: number; pw: number; ph: number; pad: number }

/** The character a place of the view (0 to 1, up is up) is under: its column and row in the picture. */
export function cellAt(fx: number, fy: number, f: MapFrame): readonly [number, number] {
  const box = dotsPlace(f.pw, f.ph, f.pad)
  const px = box.left + fx * box.size, py = box.top + (1 - fy) * box.size
  return [Math.floor(px / (f.pw / f.cols)), Math.floor(py / (f.ph / f.rows))] as const
}

/** The place in the view (0 to 1, up is up) under the middle of a character of the picture. */
export function placeAt(col: number, row: number, f: MapFrame): readonly [number, number] {
  const box = dotsPlace(f.pw, f.ph, f.pad)
  const px = (col + 0.5) * (f.pw / f.cols), py = (row + 0.5) * (f.ph / f.rows)
  return [(px - box.left) / box.size, 1 - (py - box.top) / box.size] as const
}


/** The best score of the run just before each point, in the order of the points; none before the first score. */
export function bestBefore(space: ExplorationSpace): Array<number | undefined> {
  const out: Array<number | undefined> = new Array(space.points.length)
  let best: number | undefined
  space.points.forEach((p, i) => {
    out[i] = best
    if (p.kind === "attempt" && p.score !== undefined && !p.excluded && (best === undefined || beats(p.score, best, space.goal))) best = p.score
  })
  return out
}

/** The point nearest the place `fx`, `fy` of the view, within `reach` of the view's side; new bests are taken first. */
export function pointNear(space: ExplorationSpace, view: MapView, fx: number, fy: number, reach: number): number | undefined {
  let found: number | undefined, least = reach, star: number | undefined, starLeast = reach
  for (let i = 0; i < space.at.length; i++) {
    const [x, y] = space.at[i]!
    if (!inView(view, x, y)) continue
    const [vx, vy] = toView(view, x, y)
    const d = Math.hypot(vx - fx, vy - fy)
    if (d <= least) { least = d; found = i }
    if (space.points[i]!.isNewBest && d <= starLeast) { starLeast = d; star = i }
  }
  return star ?? found
}

/**
 * What is said of the try under the pointer, in three lines: who and when, what it tried, and how it stood: its
 * novelty, the earlier try it came close to, and its score against the best of the run at that moment.
 */
export function hoverLines(space: ExplorationSpace, i: number, before: Array<number | undefined>, now = Date.now()): string[] {
  const p = space.points[i]
  if (!p) return []
  const mark = agentMark(p.agent)
  const id = p.row !== undefined ? `#${count(p.row)}` : p.kind === "idea" ? "an idea" : "a path task"
  const val = p.excluded ? p.excludedWhy || "excluded" : p.outside && p.score !== undefined ? `${precise(p.score)} from outside` : p.score !== undefined ? precise(p.score) : "no score yet"
  const who = p.model && p.model !== "default" ? p.model : mark.short
  const head = p.outside ? [id, val, whenSaid(p.ts, now)].join(" · ") : [`${mark.glyph} ${id}`, val, p.path || "lead", who, whenSaid(p.ts, now)].join(" · ")
  const near = space.nearestPrior[i]
  const nearSaid = near !== undefined ? `nearest to ${space.points[near]?.row !== undefined ? `#${count(space.points[near]!.row!)}` : "an earlier try"}` : ""
  const was = before[i]
  const standing = p.excluded || p.score === undefined || p.kind !== "attempt"
    ? ""
    : was === undefined
      ? "the first score of the run"
      : beats(p.score, was, space.goal)
        // the record counts a new best only beyond the noise of the score (gainRows): the box says what the board says
        ? p.isNewBest || p.outsideStep
          ? `a new best, ${precise(Math.abs(p.score - was))} past the one before`
          : `${precise(Math.abs(p.score - was))} past the best before it, within the noise, so not a new best`
        : p.score === was
          ? "equal to the best at the time"
          : `${precise(Math.abs(p.score - was))} ${space.goal === "max" ? "below" : "above"} the best at the time`
  const facts = [p.kind === "attempt" ? Number.isFinite(space.novelty[i]) ? `novelty ${space.novelty[i]!.toFixed(2)}` : "no comparable note" : "unmeasured", nearSaid, standing].filter(Boolean).join(" · ")
  return [head, p.note, facts]
}

/** The most rows the note of a try takes in the box a hover shows; a longer note ends with a mark that it goes on. */
const NOTE_ROWS = 3

/**
 * The rows of the box a hover shows, in `room` columns. The box keeps inside the map, so a long line is folded
 * rather than cut: the note at its words, the head and the facts at their dots. Each row says which of the lines
 * of hoverLines it came from, so the box can colour it as that line.
 */
export function hoverRows(lines: string[], room: number): Array<{ line: number; text: string }> {
  const w = Math.max(12, Math.floor(room))
  const out: Array<{ line: number; text: string }> = []
  lines.forEach((l, n) => {
    if (!l) return
    if (Bun.stringWidth(l) <= w) { out.push({ line: n, text: l }); return }
    if (n === 1) {
      const rows = wrapLine(l, w).map(r => r.trimEnd())
      const kept = rows.slice(0, NOTE_ROWS)
      if (rows.length > NOTE_ROWS) kept[NOTE_ROWS - 1] = fit(`${kept[NOTE_ROWS - 1]!} ${rows.slice(NOTE_ROWS).join(" ")}`, w)
      for (const r of kept) out.push({ line: n, text: r })
      return
    }
    // a fact wider than the box goes on at its words
    const put = (row: string) => { for (const r of wrapLine(row, w)) out.push({ line: n, text: r.trimEnd() }) }
    let row = ""
    for (const part of l.split(" · ")) {
      const next = row ? `${row} · ${part}` : part
      if (!row || Bun.stringWidth(next) <= w) { row = next; continue }
      put(row)
      row = part
    }
    if (row) put(row)
  })
  return out
}
