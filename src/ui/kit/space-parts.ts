/**
 * The approaches of the Analytics page (ui/analytics-pane.tsx) and what is said of them: the approaches, which are
 * the groups of board/space.ts with the lead's merges set apart, numbered by their best and named short; the line of
 * figures at the top of the page; and "Information yield", what each approach gained in the last quarter of the run.
 * Shown to the owner as a mockup and built at their yes on 2026-12-17.
 */
import { preciseAll } from "../../core/format"
import { agentMark } from "../../core/marks"
import { whenSaid } from "../../board/lines"
import { beats } from "../../board/score"
import { lateFrom, lately, isMergePoint, labelOfPoints, stockClausesOf, type ExplorationSpace } from "../../board/space"
import { fit } from "./layout"
import { dotsPlace, drawLine, fillDisc, rgbHex, type RGB } from "./raster"
import { bestAt, bestSteps } from "./space-time"
import { groupColor, shortName, type SpaceRow, type SpaceSpan } from "./space-view"
import { cellAt, inView, toView, type MapFrame, type MapView } from "./space-zoom"

const count = (v: number) => v.toLocaleString("en-US")
const wide = (s: string) => Bun.stringWidth(s)
const padTo = (s: string, n: number) => { const f = fit(s, n); return f + " ".repeat(Math.max(0, n - wide(f))) }
export const triesSaid = (n: number) => `${count(n)} ${n === 1 ? "try" : "tries"}`
const scored = (space: ExplorationSpace, i: number) => { const p = space.points[i]!; return p.kind === "attempt" && p.score !== undefined && !p.excluded }

/**
 * A try by the lead whose note says it merged: the files of the research paths put together. On the Santa run they
 * hold the best, and the work in them is the paths'. They are one line apart from the approaches, at the owner's
 * word (2026-12-17).
 */
export function isMerge(space: ExplorationSpace, i: number): boolean {
  return isMergePoint(space, i)
}

export interface Approach {
  /** The group of board/space.ts it is. */
  basin: number
  /** The note of its best try (or its first, where none has a score), without the settings. */
  label: string
  /** The label said short (shortName), and told apart from every other approach's. */
  name: string
  /** Its place by its best: 1 came nearest the goal. */
  number: number
  attempts: number
  best?: number
  /** Its tries and ideas, the lead's merges left out. */
  members: number[]
}

export interface Approaches {
  /** By their best, 1 first; those with no score after, by their tries. */
  list: Approach[]
  /** The approach of each group, where the group is one. */
  of: Map<number, Approach>
  merges: { tries: number; best?: number; members: number[] }
}

/** Short names of these labels (shortName); where two come out the same, each says its next words too, until they differ. */
export function shortNames(labels: readonly string[]): string[] {
  const more = labels.map(() => 0)
  for (let round = 0; round < 4; round++) {
    const seen = new Map<string, number[]>()
    labels.forEach((l, k) => { const n = shortName(l, more[k]); seen.set(n, [...(seen.get(n) ?? []), k]) })
    let again = false
    for (const ks of seen.values()) {
      if (ks.length < 2) continue
      for (const k of ks) if (shortName(labels[k]!, more[k]! + 1) !== shortName(labels[k]!, more[k])) { more[k]!++; again = true }
    }
    if (!again) break
  }
  return labels.map((l, k) => shortName(l, more[k]) || l)
}

const kept = new WeakMap<ExplorationSpace, Approaches>()
/** The approaches of a run, and the lead's merges apart from them. */
export function approachesOf(space: ExplorationSpace): Approaches {
  const had = kept.get(space)
  if (had) return had
  const merge = space.points.map((_, i) => isMerge(space, i))
  const merges: Approaches["merges"] = { tries: 0, members: [] }
  merge.forEach((m, i) => {
    if (!m) return
    merges.tries++; merges.members.push(i)
    const v = space.points[i]!.score
    if (scored(space, i) && (merges.best === undefined || beats(v!, merges.best, space.goal))) merges.best = v
  })
  const stock = stockClausesOf(space.points)
  const list: Approach[] = space.basins.flatMap((b, basin) => {
    let tries = 0, ofMerges = 0, bestAt: number | undefined
    const members: number[] = []
    for (const i of b.points) {
      const p = space.points[i]!
      if (p.kind === "attempt") { tries++; if (merge[i]) { ofMerges++; continue } }
      members.push(i)
      if (p.kind !== "attempt") continue
      if (scored(space, i) && (bestAt === undefined || beats(p.score!, space.points[bestAt]!.score!, space.goal))) bestAt = i
    }
    // a group of merges alone is the line of the merges, not an approach. Its other tries stay an approach: dropped
    // with the group where merges were the most, 34 tries of the Santa run's paths were in no approach and no row
    if (!members.length) return []
    const label = labelOfPoints(members, space.points, space.goal, stock) || b.label
    return [{ basin, label, name: "", number: 0, attempts: tries - ofMerges, ...(bestAt !== undefined ? { best: space.points[bestAt]!.score! } : {}), members }]
  })
  list.sort((a, b) => {
    if (a.best === undefined || b.best === undefined) return (a.best === undefined ? 1 : 0) - (b.best === undefined ? 1 : 0) || b.attempts - a.attempts || a.basin - b.basin
    return beats(a.best, b.best, space.goal) ? -1 : beats(b.best, a.best, space.goal) ? 1 : b.attempts - a.attempts || a.basin - b.basin
  })
  list.forEach((a, k) => { a.number = k + 1 })
  shortNames(list.map(a => a.label)).forEach((n, k) => { list[k]!.name = n })
  const out = { list, of: new Map(list.map(a => [a.basin, a] as const)), merges }
  kept.set(space, out)
  return out
}

/** The number of an approach on its patch of colour, the colour of its group on the map. */
export const chipText = (a: Approach | undefined) => ` ${String(a?.number ?? "·").padStart(2)} `
export const chip = (a: Approach): SpaceSpan => ({ t: chipText(a), bg: rgbHex(groupColor(a.basin)), tone: "ink", bold: true })

/**
 * The line of figures at the top of the page: the tries, the ideas, the approaches, the best with whose path and when,
 * and how many tries ago the last new best was.
 */
export function headSpans(space: ExplorationSpace, ap: Approaches, now = Date.now()): SpaceSpan[] {
  const figure = (n: string, label: string): SpaceSpan[] => [{ t: n, tone: "text", bold: true }, { t: ` ${label}     `, tone: "faint" }]
  const out: SpaceSpan[] = [
    ...figure(count(space.attempts), space.attempts === 1 ? "try" : "tries"),
    ...figure(count(space.ideas), space.ideas === 1 ? "idea" : "ideas"),
    ...figure(count(ap.list.length), ap.list.length === 1 ? "approach" : "approaches"),
  ]
  const b = bestAt(space)
  if (b !== undefined) {
    const p = space.points[b]!, m = agentMark(p.agent), [said] = preciseAll([p.score])
    out.push({ t: "best ", tone: "faint" }, { t: said!, tone: "good", bold: true }, { t: "  " }, { t: p.outside ? "" : m.glyph + " ", color: m.color }, { t: p.outside ? "outside" : p.path || "lead", tone: "text" }, { t: `  ${whenSaid(p.ts, now)}     `, tone: "faint" })
  }
  const last = bestSteps(space).at(-1)
  if (last !== undefined) {
    let since = 0
    for (let i = last + 1; i < space.points.length; i++) if (space.points[i]!.kind === "attempt") since++
    out.push({ t: "last new best ", tone: "faint" }, { t: since ? `${triesSaid(since)} ago` : "at the latest try", tone: "text", bold: true })
  }
  return out
}

// ---- information yield ----

export { lateFrom, lately }

interface YieldItem {
  key: string
  chip: SpaceSpan
  name: string
  basin?: number
  /** Its tries in the last quarter, with a score or without. */
  tries: number
  /** Those of them with a score that counts, and what they gained. */
  scored: number
  gain: number
  baselineOnly?: boolean
  top?: boolean
}

/**
 * The merges, the results from outside and the approaches with tries in the last quarter, the most gained first; and
 * how many of all the approaches (the number at the top of the page) had none. A try counts there with a score or
 * without; a gain counts only scores, those made here apart from those from outside (everything valid, the origin
 * labelled). Counted by scores alone, the 17 tries of the last quarter of the Santa run sr2 without a score said "no
 * tries", and its one score there, from outside, left the panel near empty.
 */
function yieldItems(space: ExplorationSpace, ap: Approaches): { active: YieldItem[]; idle: number; of: number } {
  const from = lateFrom(space)
  const item = (members: readonly number[], origin: "here" | "outside", o: Pick<YieldItem, "key" | "chip" | "name"> & Partial<YieldItem>): YieldItem => {
    const y = lately(space, members, from, origin)
    let tries = 0
    // a failed try is a try; a row taken back, measured another way or disproved is not one here: said as "no score in
    // 1 try", a try whose score was taken back read as false (a review, 2026-12-17)
    for (const i of members) { const p = space.points[i]!; if (i >= from && p.kind === "attempt" && !!p.outside === (origin === "outside") && (!p.excluded || p.excludedWhy === "failed")) tries++ }
    return { ...o, tries, scored: y.tries, gain: y.gain, ...(y.baselineOnly ? { baselineOnly: true } : {}) }
  }
  const lines: YieldItem[] = []
  if (ap.merges.tries) lines.push(item(ap.merges.members, "here", { key: "ym", chip: { t: " ⇉ ", tone: "star" }, name: "The lead's merges of the paths' files" }))
  const outside = space.points.flatMap((p, i) => (p.kind === "attempt" && p.outside ? [i] : []))
  if (outside.length) lines.push(item(outside, "outside", { key: "yo", chip: { t: " → ", tone: "muted" }, name: "Results from outside" }))
  const approaches = ap.list.map(a => item(a.members, "here", { key: `y${a.basin}`, chip: chip(a), name: a.name, basin: a.basin, ...(a.number === 1 ? { top: true } : {}) }))
  const tried = approaches.filter(x => x.tries > 0)
  const active = [...lines.filter(x => x.tries > 0), ...tried].sort((a, b) => b.gain - a.gain || b.tries - a.tries)
  return { active, idle: approaches.length - tried.length, of: approaches.length }
}

/** How a line of Information yield moved the best, long or, where the columns are few, short. */
function yieldSaid(x: YieldItem, gain: string, sign: string, short: boolean): string {
  if (x.baselineOnly) return short ? "first" : "first score only"
  if (x.gain > 0) return short ? `${sign}${gain}` : `${sign}${gain} in ${triesSaid(x.tries)}`
  if (x.scored) return short ? "flat" : `flat in ${triesSaid(x.tries)}`
  return short ? "no score" : `no score in ${triesSaid(x.tries)}`
}

/** How many of the approaches had no tries in the last quarter, said against all of them. */
export function idleSaid(idle: number, of: number): string {
  if (idle === of) return of === 1 ? "The one approach had no tries in the last quarter." : `None of the ${count(of)} approaches had tries in the last quarter.`
  return `${count(idle)} of ${count(of)} ${of === 1 ? "approach" : "approaches"} had no tries in the last quarter.`
}

/** How many rows Information yield takes whole. */
export function yieldNeeds(space: ExplorationSpace, ap = approachesOf(space)): number {
  if (!space.attempts) return 0
  const { active, idle } = yieldItems(space, ap)
  return active.length + (idle ? 2 : 0)
}

/** The longest a bar of Information yield is, in columns. */
const YIELD_BAR = 16

/**
 * The rows of "Information yield": the lead's merges, the results from outside and each approach with tries in the
 * last quarter of the run, the most gained first, each with a bar as long as its gain against the most any gained and
 * how far it moved the best in how many tries (or that none of them had a score); then how many of all the approaches
 * had no tries there. In `room` rows of `width` columns.
 */
export function yieldRows(space: ExplorationSpace, ap: Approaches, width: number, room: number): SpaceRow[] {
  if (!space.attempts || room < 1) return []
  const { active, idle, of } = yieldItems(space, ap)
  const sign = space.goal === "min" ? "-" : "+"
  const gains = preciseAll(active.map(x => x.gain || undefined))
  const long = active.map((x, k) => yieldSaid(x, gains[k]!, sign, false))
  // where the columns are few, the gain alone
  const said = 5 + 8 + 2 + Math.max(0, ...long.map(wide)) <= width ? long : active.map((x, k) => yieldSaid(x, gains[k]!, sign, true))
  const saidW = Math.max(0, ...said.map(wide))
  // the bar gives way first where the columns are few, then the name is cut
  const bar = width - 5 - 10 - 4 - saidW >= YIELD_BAR ? YIELD_BAR : Math.max(0, Math.min(YIELD_BAR, width - 5 - 10 - 4 - saidW))
  const nameW = Math.max(4, width - 5 - (bar ? bar + 2 : 0) - 2 - saidW)
  const most = Math.max(0, ...active.map(x => x.gain))
  // short of rows, the approaches with tries come first: the line of those with none goes, then its own rows are cut
  const idleLine = idleSaid(idle, of)
  const tail = !idle ? 0 : active.length + 2 <= room ? 2 : active.length + 1 <= room ? 1 : 0
  const fits = active.length + tail <= room ? active.length : room >= 2 ? room - 1 : room
  const rows: SpaceRow[] = active.slice(0, fits).map((x, k) => {
    const fill = x.gain > 0 ? Math.max(1, Math.round((bar * x.gain) / (most || 1))) : 0
    return {
      key: x.key,
      ...(x.basin !== undefined ? { basin: x.basin } : {}),
      parts: [
        { ...x.chip, t: padTo(x.chip.t, 4) }, { t: " " },
        { t: padTo(x.name, nameW), tone: "text", ...(x.top ? { bold: true } : {}) },
        // three quarters of a cell high, so that bars one under another stay apart and do not make one block
        ...(bar ? [{ t: "  " }, { t: "▆".repeat(fill), tone: x.gain > 0 ? "good" as const : "faint" as const }, { t: "▆".repeat(bar - fill), tone: "track" as const }] : []),
        { t: "  " + said[k]!, tone: x.gain > 0 ? "good" : "muted" },
      ],
    }
  })
  if (fits < active.length && rows.length < room) rows.push({ key: "y-more", parts: [{ t: "     " + fit(`${active.length - fits} more with tries in the last quarter`, Math.max(1, width - 5)), tone: "faint" }] })
  if (tail === 2) rows.push({ key: "y-gap", parts: [{ t: "" }] })
  if (tail) rows.push({ key: "y-idle", parts: [{ t: "     " + fit(idleLine, Math.max(1, width - 5)), tone: "faint" }] })
  return rows
}

// ---- the names over the map ----

/**
 * A name written over the map: a card of one row at `col`, `row`, `w` columns wide, with an approach's number and its
 * short name, joined by a line in the picture to `x`, `y`, the middle of the approach's tries in view (0 to 1, up is up).
 */
export interface MapCard { basin: number; number: number; col: number; row: number; w: number; text: string; x: number; y: number }

/** The middle of the tries of an approach that are in view (0 to 1, up is up), or none where none is in view. */
function middleInView(space: ExplorationSpace, members: readonly number[], view: MapView): readonly [number, number] | undefined {
  const step = members.length > 600 ? Math.ceil(members.length / 600) : 1
  const xs: number[] = [], ys: number[] = []
  for (let k = 0; k < members.length; k += step) {
    const [x, y] = space.at[members[k]!] ?? [0.5, 0.5]
    if (!inView(view, x, y)) continue
    const [vx, vy] = toView(view, x, y)
    xs.push(vx); ys.push(vy)
  }
  if (!xs.length) return undefined
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b)
  return [xs[xs.length >> 1]!, ys[ys.length >> 1]!] as const
}

/** The longest name a card on the map holds, in columns. */
const CARD_NAME = 28

/**
 * The names written over the map: the best `most` approaches with tries in view, and the one `chosen`, each as a card
 * of one row with its number and short name. For each in turn, the place nearest the middle of its tries that covers
 * the fewest tries and no other card and no group's middle; the page draws a line from the card to that middle. The
 * other approaches have no name on the map, at the owner's word that the map had a lot of text and noise (2026-12-17).
 */
export function mapCards(space: ExplorationSpace, view: MapView, f: MapFrame, ap: Approaches, o: { most?: number; chosen?: number } = {}): MapCard[] {
  const { cols, rows } = f
  if (cols < 16 || rows < 4) return []
  // how many tries lie under each character, a half to each side of it as well
  const occ = Array.from({ length: rows }, () => new Float32Array(cols))
  const step = space.at.length > 20_000 ? 4 : 1
  for (let i = 0; i < space.at.length; i += step) {
    const [x, y] = space.at[i]!
    if (!inView(view, x, y)) continue
    const [cc, rr] = cellAt(...toView(view, x, y), f)
    if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue
    occ[rr]![cc]! += 1
    if (cc + 1 < cols) occ[rr]![cc + 1]! += 0.5
    if (cc > 0) occ[rr]![cc - 1]! += 0.5
  }
  const blocked = Array.from({ length: rows }, () => new Uint8Array(cols))
  const block = (c0: number, r0: number, c1: number, r1: number) => {
    for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) for (let k = Math.max(0, c0); k <= Math.min(cols - 1, c1); k++) blocked[r]![k] = 1
  }
  const middles = new Map<number, readonly [number, number]>()
  for (const a of ap.list) {
    const m = a.attempts > 0 ? middleInView(space, a.members, view) : undefined
    if (!m) continue
    middles.set(a.basin, m)
    // every middle stays free, for the start of its line
    const [ac, ar] = cellAt(m[0], m[1], f)
    block(ac - 2, ar, ac + 2, ar)
  }
  const chosen = ap.list.find(a => a.basin === o.chosen)
  const order = [...(chosen ? [chosen] : []), ...ap.list.filter(a => a !== chosen)].filter(a => middles.has(a.basin)).slice(0, o.most ?? 4).sort((a, b) => a.number - b.number)
  const out: MapCard[] = []
  for (const a of order) {
    const text = `${chipText(a)} ${fit(a.name, Math.min(CARD_NAME, Math.max(4, cols - 8)))} `
    const w = Bun.stringWidth(text)
    if (w > cols - 2) continue
    const m = middles.get(a.basin)!, [ac, ar] = cellAt(m[0], m[1], f)
    let best: { col: number; row: number; cost: number } | undefined
    for (let r = 0; r < rows; r++) for (let k = 0; k <= cols - w; k++) {
      let cost = 0, bad = false
      for (let kk = k; kk < k + w; kk++) { if (blocked[r]![kk]) { bad = true; break } cost += Math.min(3, occ[r]![kk]!) }
      if (bad) continue
      // how far the card is from the middle, rows counting double since they are taller
      const dx = ac < k ? k - ac : ac > k + w - 1 ? ac - (k + w - 1) : 0
      const dist = Math.hypot(dx, Math.abs(ar - r) * 2.1)
      if (dist < 1 || dist > 26) continue
      cost = cost * 1.2 + dist * 2.4
      if (!best || cost < best.cost) best = { col: k, row: r, cost }
    }
    if (!best) continue
    out.push({ basin: a.basin, number: a.number, col: best.col, row: best.row, w, text, x: m[0], y: m[1] })
    // a row free above and below it, and a column at each side
    block(best.col - 1, best.row - 1, best.col + w, best.row + 1)
  }
  return out
}

/**
 * The line from each card to the middle of its approach, and a small round at the middle, in the colour of its group,
 * on a picture of the map `pw` by `ph` pixels of `cols` by `rows` characters with `pad` pixels free at each edge.
 */
export function drawLeaders(out: Uint8Array, pw: number, ph: number, cards: readonly MapCard[], cols: number, rows: number, pad: number, bg: RGB) {
  const box = dotsPlace(pw, ph, pad), sx = pw / cols, sy = ph / rows
  for (const k of cards) {
    const cx = box.left + k.x * box.size, cy = box.top + (1 - k.y) * box.size
    const x0 = k.col * sx, x1 = (k.col + k.w) * sx, y0 = k.row * sy, y1 = (k.row + 1) * sy
    const col = groupColor(k.basin)
    drawLine(out, pw, ph, Math.max(x0, Math.min(x1, cx)), Math.max(y0, Math.min(y1, cy)), cx, cy, col, 0.9, 2)
    fillDisc(out, pw, ph, cx, cy, 5.5, bg, 1)
    fillDisc(out, pw, ph, cx, cy, 3.6, col, 1)
  }
}
