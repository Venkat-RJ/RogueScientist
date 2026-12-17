/**
 * Time on the Analytics page (ui/analytics-pane.tsx): the steps by which the best score was reached. The lanes of
 * time that stood under the map, a column to each stretch of the run, were taken out at the owner's word on
 * 2026-12-17: they told nothing worth their room.
 */
import { preciseAll } from "../../core/format"
import { agentMark } from "../../core/marks"
import { beats } from "../../board/score"
import type { ExplorationSpace, SpacePoint } from "../../board/space"
import { fit } from "./layout"
import { shortName, type SpaceRow, type SpaceSpan } from "./space-view"

const count = (v: number) => v.toLocaleString("en-US")
const counts = (p: SpacePoint) => p.kind === "attempt" && p.score !== undefined && !p.excluded

/**
 * The tries that made the best what it is: the first score of the run, then each new best as the record says it
 * (local gains and outside baselines both use the noise threshold of board/score.ts).
 */
export function bestSteps(space: ExplorationSpace): number[] {
  const firstAt = space.points.findIndex(counts)
  if (firstAt < 0) return []
  const out = [firstAt]
  space.points.forEach((p, i) => { if (i !== firstAt && (p.isNewBest || p.outsideStep) && counts(p)) out.push(i) })
  return out
}

/** How far each step moved the best from the step before it; the first score moved nothing. */
export function stepGains(space: ExplorationSpace, steps = bestSteps(space)): number[] {
  return steps.map((i, k) => (k ? Math.abs(space.points[i]!.score! - space.points[steps[k - 1]!]!.score!) : 0))
}

/**
 * The steps that fit in `rows` rows: every step where all fit; else the first score, the latest, and between them
 * those that moved the best the most, in the order they came. The latest tries are on the Board's attempts panel,
 * so this box says where the best was made: on the Santa run the seven latest of 597 steps moved it by 24, from a
 * start of 1,490,379 (2026-12-17).
 */
export function shownSteps(space: ExplorationSpace, rows: number): number[] {
  const steps = bestSteps(space)
  if (steps.length <= rows) return steps
  if (rows <= 1) return rows === 1 ? steps.slice(-1) : []
  const gains = stepGains(space, steps)
  const middle = steps.slice(1, -1).map((i, k) => ({ i, k: k + 1, g: gains[k + 1]! }))
  const most = new Set(middle.sort((a, b) => b.g - a.g || a.k - b.k).slice(0, rows - 2).map(m => m.i))
  return steps.filter((i, k) => k === 0 || k === steps.length - 1 || most.has(i))
}

/** The best try of the run: the first that reached the best score. */
export function bestAt(space: ExplorationSpace): number | undefined {
  let k: number | undefined
  space.points.forEach((p, i) => { if (counts(p) && (k === undefined || beats(p.score!, space.points[k]!.score!, space.goal))) k = i })
  return k
}

/** The best of the run is a try within the noise of the new best before it, so not a new best itself. */
const bestInNoise = (space: ExplorationSpace, steps: number[]) => { const b = bestAt(space); return b !== undefined && steps.length > 0 && b !== steps.at(-1) }

/** How many rows of steps fit in `room` rows of the box: less its row of headings, and the row of a best in the noise. */
const stepsRoom = (space: ExplorationSpace, steps: number[], room: number) => room - 1 - (bestInNoise(space, steps) ? 1 : 0)

/** What the edge of "How the best was reached" says at its right: how many new bests, and which are shown where not all. */
export function stepsSaid(space: ExplorationSpace, room: number): string {
  const steps = bestSteps(space), all = steps.length - 1, fits = stepsRoom(space, steps, room)
  if (all < 1) return steps.length ? "no new best yet" : ""
  const n = `${count(all)} new ${all === 1 ? "best" : "bests"}`
  return steps.length <= fits ? n : `${n}, the ${Math.max(0, fits - 2)} that moved it most`
}

/**
 * The rows of "How the best was reached", in `room` rows: the headings, then a step to a row (its score, how far it
 * moved the best, whose model and path, what was tried). Where the steps are more than the rows hold, the first, the
 * latest and those that moved the best the most (shownSteps). Where the best of the run is a try within the noise of
 * the new best before it, a last row says so. No time of day and no step number, at the owner's pick (2026-12-17).
 */
export function stepRows(space: ExplorationSpace, width: number, room: number): SpaceRow[] {
  const steps = bestSteps(space)
  const fits = stepsRoom(space, steps, room)
  if (!steps.length || fits < 1) return []
  const shown = shownSteps(space, fits)
  const moved = stepGains(space, steps)
  const gainOf = new Map(steps.map((i, k) => [i, moved[k]!] as const))
  const noise = bestInNoise(space, steps) ? bestAt(space) : undefined
  const scores = preciseAll([...shown, ...(noise !== undefined ? [noise] : [])].map(i => space.points[i]!.score))
  const sign = space.goal === "min" ? "-" : "+"
  const gains = preciseAll(shown.map(i => gainOf.get(i) || undefined)).map(g => (g ? `${sign}${g}` : ""))
  const scoreW = Math.max(6, ...scores.map(s => s.length)) + 2, gainW = Math.max(5, ...gains.map(g => g.length)) + 2
  const pathW = Math.min(14, Math.max(4, ...shown.map(i => (space.points[i]!.outside ? "outside" : space.points[i]!.path || "lead").length))) + 3
  const noteW = Math.max(6, width - scoreW - gainW - pathW)
  const rows: SpaceRow[] = [{ key: "s-head", parts: [{ t: fit("Score".padEnd(scoreW) + "Moved".padEnd(gainW) + "By".padEnd(pathW) + "What was tried", width), tone: "faint" }] }]
  const pathSaid = (p: SpacePoint, tone: SpaceSpan["tone"]): SpaceSpan[] => { const mark = agentMark(p.agent); return [{ t: p.outside ? "  " : `${mark.glyph} `, color: mark.color }, { t: fit(p.outside ? "outside" : p.path || "lead", pathW - 3).padEnd(pathW - 2), tone }] }
  shown.forEach((i, k) => {
    const p = space.points[i]!, last = i === steps.at(-1), first = i === steps[0]
    rows.push({
      key: `s${i}`, pointIndex: i, basin: space.basinOf[i], sessionId: p.sessionId, path: p.path,
      parts: [
        { t: scores[k]!.padEnd(scoreW), tone: last ? "good" : "text", ...(last ? { bold: true } : {}) },
        { t: gains[k]!.padEnd(gainW), tone: "muted" },
        ...pathSaid(p, "muted"),
        // the words that say it was the first score stay whole, and the note is cut before them
        { t: first ? `${fit(shortName(p.note), Math.max(4, noteW - 18))} (the first score)` : fit(shortName(p.note), noteW), tone: last ? "text" : "muted", ...(last ? { bold: true } : {}) },
      ],
    })
  })
  if (noise !== undefined) {
    const p = space.points[noise]!
    rows.push({
      key: `s${noise}`, pointIndex: noise, basin: space.basinOf[noise], sessionId: p.sessionId, path: p.path,
      parts: [{ t: scores.at(-1)!.padEnd(scoreW + gainW), tone: "faint" }, ...pathSaid(p, "faint"), { t: fit("within the noise of the new best before it, so not a new best", noteW), tone: "faint" }],
    })
  }
  return rows
}
