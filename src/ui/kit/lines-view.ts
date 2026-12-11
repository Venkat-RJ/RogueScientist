/**
 * The Analytics page as plain functions: the rows of the lines of work at a width, the dots of the map, and which
 * path a click on the map means. The page draws what these return (analytics-pane.tsx).
 */
import { lineFacts, lineState, lineTitle, shareBar, whenSaid, type Lines } from "../../board/lines"
import { fit } from "./layout"
import { dotsPlace, type Dot, type RGB } from "./raster"

export type LineTone = "text" | "bold" | "muted" | "faint" | "run" | "good" | "star"
export interface LineRow {
  key: string
  /** Which line of work the row belongs to, and whether that line is the chosen one. */
  line: number; chosen: boolean
  parts: Array<{ t: string; tone: LineTone }>
  /** The path the row is about, where it is one path's row. */
  path?: string
}
const count = (v: number) => v.toLocaleString("en-US")
const BAR = 12

/**
 * Two rows for every line of work: what it is and how it stands, then what it took and what came of it. Under the
 * chosen line, a row for each of its paths. Nothing is wider than `width`.
 */
export function linesRows(x: Lines, chosen: number, width: number, now = Date.now()): LineRow[] {
  const rows: LineRow[] = []
  x.lines.forEach((l, i) => {
    const on = i === chosen, title = lineTitle(l), state = lineState(l, now)
    const room = Math.max(8, width - 4)
    // the state stands at the right edge where both fit, and after the title where they do not
    const gap = room - Bun.stringWidth(title) - Bun.stringWidth(state)
    rows.push({ key: `l${i}`, line: i, chosen: on, parts: [
      { t: on ? "▌ " : "  ", tone: "run" }, { t: l.atWork.length ? "● " : "· ", tone: l.atWork.length ? "good" : "faint" },
      { t: fit(title, room), tone: "bold" }, ...(gap >= 2 ? [{ t: " ".repeat(gap) + state, tone: "faint" as const }] : []),
    ] })
    // the facts in full where they fit, in fewer words where they do not; a state that had no room above follows them
    const factsW = Math.max(8, room - (width >= 44 ? BAR + 1 : 0)), after = gap >= 2 ? "" : ` · ${state}`
    const facts = [lineFacts(l, x.rows) + after, lineFacts(l, x.rows, true) + after, lineFacts(l, x.rows, true)].find(t => Bun.stringWidth(t) <= factsW) ?? lineFacts(l, x.rows, true)
    rows.push({ key: `f${i}`, line: i, chosen: on, parts: [
      { t: on ? "▌   " : "    ", tone: "run" }, ...(width >= 44 ? [{ t: shareBar(l.rows, x.rows, BAR) + " ", tone: "run" as const }] : []),
      { t: fit(facts, factsW), tone: "muted" },
    ] })
    if (!on) return
    for (const j of l.paths) {
      const p = x.paths[j]!, near = x.nearest[j]
      const said = [`${count(p.rows)} ${p.rows === 1 ? "attempt" : "attempts"}`, ...(p.improved ? [`${count(p.improved)} a new best`] : []), ...(p.atWork ? ["at work"] : []), ...(near !== undefined ? [`nearest before it: ${x.paths[near]!.name}`] : []), `started ${whenSaid(p.started, now)}`].join(" · ")
      const nameW = Math.min(26, Math.max(8, Math.floor(room / 3)))
      rows.push({ key: `p${i}:${p.name}`, line: i, chosen: true, path: p.name, parts: [
        { t: "▌     ", tone: "run" }, { t: p.improved ? "★ " : "  ", tone: "star" }, { t: fit(p.name, nameW).padEnd(nameW + 1), tone: "text" }, { t: fit(said, Math.max(6, room - nameW - 7)), tone: "faint" },
      ] })
    }
  })
  return rows
}

/** The dots of the map: the paths of the chosen line in its colour and on top, the others plain, and a line around a path that improved the best. */
export function mapDots(x: Lines, chosen: number, o: { radius: number; plain: RGB; chosen: RGB; ring: RGB; picked?: string }): Dot[] {
  const order = x.paths.map((_, i) => i).sort((a, b) => Number(x.lineOf[a] === chosen) - Number(x.lineOf[b] === chosen))
  return order.map(i => {
    const p = x.paths[i]!, on = x.lineOf[i] === chosen, at = x.at[i] ?? [0.5, 0.5]
    return { x: at[0], y: at[1], r: o.radius * (p.improved || p.name === o.picked ? 1.45 : 1), fill: on ? o.chosen : o.plain, ...(p.improved || p.name === o.picked ? { ring: o.ring } : {}) }
  })
}

/**
 * The path whose dot is nearest to a place in the picture (in pixels), when one is within `reach`. The picture is
 * `width` by `height` pixels and its dots lie in the square in its middle, as rasterDots draws them.
 */
export function pathAt(x: Lines, px: number, py: number, width: number, height: number, reach: number, pad = 2): number | undefined {
  const at = dotsPlace(width, height, pad)
  let found: number | undefined, least = reach
  x.at.forEach(([ax, ay], i) => {
    const far = Math.hypot(at.left + ax * at.size - px, at.top + (1 - ay) * at.size - py)
    if (far <= least) { least = far; found = i }
  })
  return found
}
