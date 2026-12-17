/**
 * "Model territory" on the Analytics page (ui/analytics-pane.tsx): each maker of a model (Claude, GPT, Gemini) and
 * the part of the map its tries cover, as figures and as a picture. Shown to the owner as a mockup and built at their
 * yes on 2026-12-17, from a picture of model territories they brought ("i want this too").
 *
 * Percentages come from distinct attempted approaches. The grid is for drawing only.
 */
import { attemptKey } from "../../board/novelty"
import { agentMark } from "../../core/marks"
import type { ExplorationSpace } from "../../board/space"
import { wrapLine } from "../request-text"
import { fit } from "./layout"
import { blank, dotsPlace, fillDisc, hexRgb, paint, type RGB } from "./raster"
import type { Approaches } from "./space-parts"
import { bestSteps } from "./space-time"
import type { SpaceRow } from "./space-view"
import { WHOLE, toView } from "./space-zoom"

const count = (v: number) => v.toLocaleString("en-US")
const wide = (s: string) => Bun.stringWidth(s)
const padLeft = (s: string, n: number) => " ".repeat(Math.max(0, n - wide(s))) + s

/** The cells of the grid along each side of the map. */
export const TERRITORY_GRID = 48
const G = TERRITORY_GRID

export interface Territory {
  /** The maker's short name, its mark and its colour (core/marks.ts). */
  name: string
  glyph: string
  color: string
  tries: number
  /** The new bests of the run its tries set. */
  bests: number
  /** The groups its tries other than the lead's merges fell in. */
  basins: Set<number>
  /** Its tries, by their index among the points. */
  triesAt: number[]
  /** 1 for each cell of its area. */
  mask: Uint8Array
  /** The area softened, for an edge drawn as a curve and not as steps. */
  field: Float32Array
}

export interface Territories {
  /** The makers, most tries first. */
  list: Territory[]
  /** Distinct approaches tried, and those with more than one maker. */
  reached: number
  shared: number
  /** Exclusive approaches for each maker in list order. */
  own: number[]
  /** The approaches tried by more than one maker. */
  approachesShared: number
}

const cellOf = (space: ExplorationSpace, i: number): readonly [number, number] => {
  const [vx, vy] = toView(WHOLE, ...(space.at[i] ?? [0.5, 0.5]))
  return [Math.max(0, Math.min(G - 1, Math.floor(vx * G))), Math.max(0, Math.min(G - 1, Math.floor(vy * G)))] as const
}

/** Each maker's attempts, display outline and exclusive approaches. */
export function territoriesOf(space: ExplorationSpace, ap: Approaches): Territories {
  const merge = new Set(ap.merges.members)
  const by = new Map<string, Territory>()
  const anchors = new Map<string, number>()
  const drawn = new Map<string, Set<number>>()
  space.points.forEach((p, i) => {
    if (p.kind !== "attempt" || p.outside) return
    const m = agentMark(p.agent)
    let t = by.get(m.short)
    if (!t) by.set(m.short, t = { name: m.short, glyph: m.glyph, color: m.color, tries: 0, bests: 0, basins: new Set(), triesAt: [], mask: new Uint8Array(G * G), field: new Float32Array(G * G) })
    t.tries++
    if (!merge.has(i)) t.basins.add(space.basinOf[i]!)
    // One location per note, before the map spreads repeated points apart for display.
    const key = attemptKey(p) || p.id
    const anchor = anchors.get(key) ?? i
    anchors.set(key, anchor)
    const seen = drawn.get(m.short) ?? new Set<number>()
    if (seen.has(anchor)) return
    drawn.set(m.short, seen)
    seen.add(anchor)
    t.triesAt.push(anchor)
    const [gx, gy] = cellOf(space, anchor)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = gx + dx, y = gy + dy
      if (x >= 0 && y >= 0 && x < G && y < G) t.mask[y * G + x] = 1
    }
  })
  for (const i of bestSteps(space).slice(1)) { const t = by.get(agentMark(space.points[i]!.agent).short); if (t && space.points[i]!.isNewBest) t.bests++ }
  const list = [...by.values()].sort((a, b) => b.tries - a.tries || a.name.localeCompare(b.name))
  for (const t of list) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    let s = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < G && Y < G) s += t.mask[Y * G + X]! }
    t.field[y * G + x] = s / 9
  }
  // The map illustrates locations. Counts come from the groups before projection.
  const own = list.map(() => 0)
  let reached = 0, shared = 0
  for (const a of ap.list) {
    const makers = list.flatMap((t, i) => t.basins.has(a.basin) ? [i] : [])
    if (!makers.length) continue
    reached++
    if (makers.length > 1) shared++
    else own[makers[0]!]!++
  }
  return { list, reached, shared, own, approachesShared: shared }
}

/** The approaches a maker's tries fell in. */
export const approachesOfMaker = (t: Territory, ap: Approaches) => ap.list.filter(a => t.basins.has(a.basin)).length
const pct = (n: number, of: number) => `${of ? Math.round((100 * n) / of) : 0}%`

/**
 * The rows beside the picture: a row to each maker (its tries, the new bests it set, the share of approaches only it
 * tried and its total approaches), then the number tried by more than one maker.
 */
export function territoryRows(t: Territories, ap: Approaches, width: number): SpaceRow[] {
  if (!t.list.length) return []
  const nameW = Math.max(8, ...t.list.map(x => wide(x.name) + 4))
  const triesW = Math.max(7, ...t.list.map(x => wide(count(x.tries)) + 2))
  const cols: Array<[string, number]> = [["Tries", triesW], ["New bests", 11], ["Own share", 11], ["Approaches", 12]]
  // the columns at the right give way first where the room is short
  while (cols.length > 1 && nameW + cols.reduce((n, [, w]) => n + w, 0) > width) cols.pop()
  const has = (name: string) => cols.some(([n]) => n === name)
  const rows: SpaceRow[] = [{ key: "t-head", parts: [{ t: "Maker".padEnd(nameW) + cols.map(([n, w]) => padLeft(n, w)).join(""), tone: "faint" }] }]
  t.list.forEach((x, j) => rows.push({
    key: `t${x.name}`,
    parts: [
      { t: x.glyph + " ", color: x.color }, { t: x.name.padEnd(nameW - 2), tone: "text", ...(x.bests ? { bold: true } : {}) },
      { t: padLeft(count(x.tries), triesW), tone: "muted" },
      ...(has("New bests") ? [{ t: padLeft(x.bests ? count(x.bests) : "·", 11), tone: x.bests ? "good" as const : "faint" as const }] : []),
      ...(has("Own share") ? [{ t: padLeft(pct(t.own[j]!, t.reached), 11), tone: "text" as const }] : []),
      ...(has("Approaches") ? [{ t: padLeft(String(approachesOfMaker(x, ap)), 12), tone: "muted" as const }] : []),
    ],
  }))
  rows.push({ key: "t-gap", parts: [{ t: "" }] })
  // a line wider than the room goes on at its words
  const said = (key: string, text: string) => wrapLine(text, Math.max(8, width)).forEach((line, n) => rows.push({ key: `${key}${n}`, parts: [{ t: fit(line.trimEnd(), width), tone: "muted" }] }))
  if (t.list.length < 2) { said("t-one", `Every try was by ${t.list[0]!.name}.`); return rows }
  said("t-shared", "Own share counts approaches tried only by that maker.")
  said("t-apps", sharedSaid(t))
  return rows
}

/**
 * How many approaches more than one maker tried, said of the approaches the agents tried: a part of the approaches at
 * the top of the page, which counts those that hold only ideas too. Said as "1 of 14 approaches" on the Santa run sr2,
 * it read as a third count of the 36 the page head said.
 */
export function sharedSaid(t: Territories): string {
  if (!t.approachesShared) return "No approach was tried by more than one maker."
  if (t.reached === 1) return "The one approach the agents tried had tries by more than one maker."
  return `Of the ${count(t.reached)} approaches the agents tried, ${count(t.approachesShared)} had tries by more than one maker.`
}

function fieldAt(f: Float32Array, gx: number, gy: number) {
  const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= G || y >= G ? 0 : f[y * G + x]!)
  return at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy
}

/** The most dots of one maker drawn: past it, every so many of its tries. */
const MOST_DOTS = 4000

/**
 * The picture of the territories, `pw` by `ph` pixels: each maker's area filled faintly in its colour (where two
 * overlap, both), its tries as small dots, the makers with most tries first so that a smaller one's stay in sight,
 * and the edge of its area as a line. The square is placed as on the map, so that a place here is the same there.
 */
export function drawTerritory(space: ExplorationSpace, t: Territories, pw: number, ph: number, fine: boolean, bg: RGB): Uint8Array {
  const out = blank(pw, ph, bg)
  const box = dotsPlace(pw, ph, fine ? Math.max(4, Math.round(Math.min(pw, ph) / 30)) : 1)
  const inside = t.list.map(() => new Uint8Array(pw * ph))
  for (let py = 0; py < ph; py++) for (let px = 0; px < pw; px++) {
    const vx = (px + 0.5 - box.left) / box.size, vy = 1 - (py + 0.5 - box.top) / box.size
    if (vx < 0 || vy < 0 || vx > 1 || vy > 1) continue
    t.list.forEach((x, j) => { if (fieldAt(x.field, vx * G - 0.5, vy * G - 0.5) > 0.45) inside[j]![py * pw + px] = 1 })
  }
  t.list.forEach((x, j) => {
    const col = hexRgb(x.color), m = inside[j]!
    for (let k = 0; k < pw * ph; k++) if (m[k]) paint(out, pw, ph, k % pw, Math.floor(k / pw), col, 0.16)
  })
  for (const x of t.list) {
    const col = hexRgb(x.color), step = Math.max(1, Math.ceil(x.triesAt.length / MOST_DOTS))
    for (let n = 0; n < x.triesAt.length; n += step) {
      const [vx, vy] = toView(WHOLE, ...(space.at[x.triesAt[n]!] ?? [0.5, 0.5]))
      const cx = box.left + vx * box.size, cy = box.top + (1 - vy) * box.size
      if (fine) fillDisc(out, pw, ph, cx, cy, 1.5, col, 0.85); else paint(out, pw, ph, Math.round(cx), Math.round(cy), col, 1)
    }
  }
  const th = fine ? 2 : 1
  t.list.forEach((x, j) => {
    const col = hexRgb(x.color), m = inside[j]!
    const off = (px: number, py: number) => px < 0 || py < 0 || px >= pw || py >= ph || !m[py * pw + px]
    for (let py = 0; py < ph; py++) for (let px = 0; px < pw; px++) {
      if (m[py * pw + px] && (off(px - th, py) || off(px + th, py) || off(px, py - th) || off(px, py + th))) paint(out, pw, ph, px, py, col, 0.95)
    }
  })
  return out
}
