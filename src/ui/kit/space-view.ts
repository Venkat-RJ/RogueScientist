/**
 * The map of the Analytics page (ui/analytics-pane.tsx): its dots and trails coloured by score, by model or by
 * group, the colours of the groups and of the scores, and finding the dot under a pixel. The rest of the page is
 * drawn by kit/space-parts.ts (the approaches, their names over the map, Information yield), kit/space-time.ts (how
 * the best was reached), kit/space-charts.ts (the small charts) and kit/space-territory.ts (Model territory). The
 * lists of groups, models and attempts that stood beside the map were taken out at the owner's pick (2026-12-17).
 */
import { agentMark } from "../../core/marks"
import type { ExplorationSpace, SpacePoint } from "../../board/space"
import { dotsPlace, hexRgb, mixRgb, type CloudPoint, type Dot, type DotEdge, type DotTrail, type FieldKernel, type RGB } from "./raster"
import { WHOLE, inView, isWhole, pointNear, toView, type MapView } from "./space-zoom"

export type ColorMode = "score" | "model" | "basin"
/**
 * `ink`: the colour of the page itself, for letters on a patch of colour (the number of an approach). `track`: a
 * little lighter than the page, for the part of a bar that is not filled.
 */
export type SpaceTone = "text" | "bold" | "muted" | "faint" | "run" | "good" | "warn" | "star" | "error" | "ink" | "track"

export interface SpaceSpan { t: string; tone?: SpaceTone; color?: string; bold?: boolean; /** A patch of colour behind the letters. */ bg?: string }
export interface SpaceRow {
  key: string
  parts: SpaceSpan[]
  basin?: number
  modelKey?: string
  pointIndex?: number
  sessionId?: string
  path?: string
}


/**
 * A note said short: up to its first colon, semicolon, bracket or full stop, and on to the next where that is too
 * short to tell one from another ("Lead merge: no public program used", not "Lead merge"), and `more` stops further.
 */
export function shortName(note: string, more = 0): string {
  const t = note.replace(/\s+/g, " ").trim()
  const breakAt = (from: number) => { const m = /[:;]\s|\s\(|\.\s/.exec(t.slice(from)); return m ? from + m.index : t.length }
  let end = breakAt(0)
  if (end < 12 && end < t.length) end = breakAt(end + 2)
  for (let k = 0; k < more && end < t.length; k++) end = breakAt(end + 2)
  return t.slice(0, end)
}


/** Perceptual scientific score ramp (deep indigo -> electric teal -> warm amber -> luminous gold-emerald). */
const SCORE_STOPS: readonly RGB[] = [
  [78, 70, 178],   // 0.00 deep indigo
  [26, 168, 176],  // 0.38 electric teal
  [244, 174, 52],  // 0.74 warm amber
  [112, 242, 164], // 1.00 luminous emerald
]

/** Vivid jewel palette for distinct semantic basins (nebula glow + dots). */
const BASIN_PALETTE: readonly RGB[] = [
  [76, 168, 255],  // electric blue
  [255, 128, 92],  // coral
  [52, 224, 158],  // emerald
  [188, 128, 255], // violet
  [255, 200, 72],  // gold
  [56, 214, 232],  // cyan
  [248, 118, 184], // rose
  [162, 226, 76],  // lime
]

/** The colour of a group where the map is coloured by group, the same on the map and on its name. */
export const groupColor = (i: number): RGB => BASIN_PALETTE[i % BASIN_PALETTE.length]!

export function scoreColor(score: number, worst: number, best: number, goal: "min" | "max"): RGB {
  if (best === worst) return SCORE_STOPS[SCORE_STOPS.length - 1]!
  const raw = goal === "max" ? (score - worst) / (best - worst) : (worst - score) / (worst - best)
  const k = Math.max(0, Math.min(1, raw))
  const pos = k * (SCORE_STOPS.length - 1)
  const lo = Math.floor(pos), hi = Math.min(SCORE_STOPS.length - 1, Math.ceil(pos))
  return mixRgb(SCORE_STOPS[lo]!, SCORE_STOPS[hi]!, pos - lo)
}

export interface MapPalette {
  bg: RGB
  muted: RGB
  agent: RGB
  good: RGB
  warn: RGB
  accent: RGB
  ring: RGB
}

/** What an answer of the embedding service was, kept so that it can stand in until the next comes. */
export interface Embedded { sig: string; vectors: Array<Float32Array | undefined>; byText: ReadonlyMap<string, Float32Array> }

/** Keeps an answer for the texts it was asked about. */
export function embeddedOf(sig: string, texts: readonly string[], vectors: Array<Float32Array | undefined>): Embedded {
  const byText = new Map<string, Float32Array>()
  texts.forEach((t, i) => { const v = vectors[i]; if (v) byText.set(t, v) })
  return { sig, vectors, byText }
}

/**
 * The vectors to lay out the points by: the answer for the points as they are now, or until it comes the last
 * answer for every text it covered. Without the last answer the map would be laid out by word bigrams and back
 * again at each look while a run writes.
 */
export function vectorsFor(points: readonly SpacePoint[], sig: string, last: Embedded | undefined): Array<Float32Array | undefined> | undefined {
  if (!last) return undefined
  if (last.sig === sig) return last.vectors
  return points.map(p => last.byText.get(p.text))
}

/** Above this count, render all points through the Datashader log-density cloud and draw salient markers on top. */
export const CLOUD_FROM = 300
/** The most points a zoomed view draws each as a dot. */
export const CLOUD_MOST = 2000
/**
 * How many points in view are drawn each as a dot. Zoomed in, the tries of a pile stand apart, so the count grows
 * with the zoom: at 64 times, the 600 tries of a pile are each seen rather than as specks of a cloud.
 */
export const cloudFrom = (view: MapView) => (isWhole(view) ? CLOUD_FROM : Math.min(CLOUD_MOST, Math.round(CLOUD_FROM / view.side)))

const floorKept = new WeakMap<ExplorationSpace, number | undefined>()
/**
 * The score the colours begin at: the one 95 of every 100 scored tries beat, or the worst where there are fewer than
 * 40. On the Santa run the first score was 1,490,379 and the best 124,512, with nearly every try under 200,000: from
 * the worst, every dot was the green of the best (2026-12-17). A try worse than this has the colour of the lowest.
 */
export function scoreFloor(space: ExplorationSpace): number | undefined {
  if (floorKept.has(space)) return floorKept.get(space)
  const scores = space.points.flatMap(p => (p.kind === "attempt" && p.score !== undefined && !p.excluded ? [p.score] : []))
  scores.sort((a, b) => (space.goal === "min" ? b - a : a - b))
  const floor = scores.length >= 40 ? scores[Math.floor(scores.length * 0.05)] : space.worstScore
  floorKept.set(space, floor)
  return floor
}

/** The colour of a new best on the map coloured by score, reached in full by the brightest. */
const NEW_BEST: RGB = [124, 250, 178]
const glowKept = new WeakMap<ExplorationSpace, number[]>()
/**
 * How strongly each new best is marked on the map, 0 to 1, and 0 for every other point: by how many of the run's
 * tries lie between the best before it and its own score, against the new best that moved past the most (as the
 * square root, so a middling one still shows), and the latest new best in full. Every new best marked alike turned
 * the map of the Santa run, 597 new bests in 1,277 tries, into one green blob (2026-12-17). The measure is the run's
 * own: a start far from the rest, such as a sample file scored first, passes few tries and so does not outshine the
 * steps that passed most of the work.
 */
export function newBestGlow(space: ExplorationSpace): number[] {
  const kept = glowKept.get(space)
  if (kept) return kept
  const { points, goal } = space
  const out = new Array<number>(points.length).fill(0)
  const good = (v: number) => (goal === "min" ? -v : v)
  const counts = (p: SpacePoint) => p.kind === "attempt" && p.score !== undefined && !p.excluded
  const sorted = points.flatMap(p => (counts(p) ? [good(p.score!)] : [])).sort((a, b) => a - b)
  /** How many scores lie under `v`, or at it and under with `at`. */
  const under = (v: number, at = false) => {
    let lo = 0, hi = sorted.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m]! < v || (at && sorted[m] === v)) lo = m + 1; else hi = m }
    return lo
  }
  let best: number | undefined, latest = -1, most = 0
  const moved: Array<[number, number]> = []
  points.forEach((p, i) => {
    if (!counts(p)) return
    const v = good(p.score!)
    if (p.isNewBest) {
      const n = Math.max(1, under(v) - (best === undefined ? 0 : under(best, true)))
      moved.push([i, n]); most = Math.max(most, n); latest = i
    }
    if (best === undefined || v > best) best = v
  })
  for (const [i, n] of moved) out[i] = Math.sqrt(n / most)
  if (latest >= 0) out[latest] = 1
  glowKept.set(space, out)
  return out
}

/**
 * Build dots, optional Datashader cloud, smooth trails, k-NN web, and separable KDE topographic field for the part of
 * the map in `view` (all of it by default). Only points in view are drawn, at their place in the view. Past
 * cloudFrom(view) points in view they are a cloud with the salient ones as dots on it; at or below it each is a dot,
 * so zooming in parts a cloud into the tries it is made of. A trail is cut where it leaves the view.
 */
export function spaceMap(
  space: ExplorationSpace,
  opts: {
    colorMode: ColorMode
    showTrails: boolean
    chosenBasin: number
    chosenModel?: string
    pickedIndex?: number
    radius: number
    palette: MapPalette
    view?: MapView
  },
): {
  dots: Dot[]
  cloud?: CloudPoint[]
  trails: DotTrail[]
  edges: DotEdge[]
  field: { kernels: FieldKernel[]; intensity: number; contours?: RGB; contourLevels?: number }
  frame: RGB
  /** How many points are in view. */
  shown: number
} {
  const { points, at: mapAt, edges: rawEdges, basinOf, novelty, goal, bestScore } = space
  const worstScore = scoreFloor(space)
  const { colorMode, showTrails, chosenBasin, chosenModel, pickedIndex, radius, palette } = opts
  const view = opts.view ?? WHOLE, whole = isWhole(view)
  const at = whole ? mapAt : mapAt.map(([x, y]) => toView(view, x, y))
  const seen = whole ? undefined : mapAt.map(([x, y]) => inView(view, x, y))
  const vis = (i: number) => !seen || seen[i]!
  let shown = 0
  for (let i = 0; i < points.length; i++) if (vis(i)) shown++
  const modelKeyOf = (p: SpacePoint) => (p.model && p.model !== "default" ? `${p.agent}\0${p.model}` : p.agent)
  const useCloud = shown > cloudFrom(view)
  const glowOf = newBestGlow(space)

  const isFocused = (i: number): boolean => {
    if (pickedIndex !== undefined) return i === pickedIndex || basinOf[i] === basinOf[pickedIndex]
    if (colorMode === "basin") return basinOf[i] === chosenBasin
    if (colorMode === "model" && chosenModel) return modelKeyOf(points[i]!) === chosenModel
    return true
  }

  const scoreWeight = (p: SpacePoint): number => {
    if (p.score === undefined || p.excluded || bestScore === undefined || worstScore === undefined || bestScore === worstScore) return 0.45
    const t = goal === "max" ? (p.score - worstScore) / (bestScore - worstScore) : (worstScore - p.score) / (worstScore - bestScore)
    return 0.3 + 0.7 * Math.max(0, Math.min(1, t))
  }

  const baseColorOf = (i: number): RGB => {
    const p = points[i]!
    if (colorMode === "model") return hexRgb(agentMark(p.agent).color)
    if (colorMode === "basin") return BASIN_PALETTE[basinOf[i]! % BASIN_PALETTE.length]!
    const own: RGB = p.score !== undefined && !p.excluded && bestScore !== undefined && worstScore !== undefined
      ? scoreColor(p.score, worstScore, bestScore, goal)
      : [130, 152, 190]
    return p.isNewBest ? mixRgb(own, NEW_BEST, 0.75 * glowOf[i]!) : own
  }

  // 1. Continuous O(N) KDE topography / nebula glow field underneath the dots, from the points in view.
  const sigma = shown > 1000 ? 0.065 : shown > 60 ? 0.085 : 0.115
  const kernels: FieldKernel[] = []
  for (let i = 0; i < points.length; i++) {
    if (!vis(i)) continue
    const p = points[i]!, xy = at[i] ?? [0.5, 0.5], focused = isFocused(i), c = baseColorOf(i)
    const weight = colorMode === "score"
      ? (p.isNewBest ? scoreWeight(p) + (1.35 - scoreWeight(p)) * glowOf[i]! : scoreWeight(p)) * (focused ? 1 : 0.22)
      : (focused ? 1.0 : 0.2)
    kernels.push({ x: xy[0], y: xy[1], sigma, color: c, weight })
  }
  const field = {
    kernels,
    intensity: useCloud ? (colorMode === "score" ? 0.28 : 0.24) : (colorMode === "score" ? 0.36 : 0.28),
    contours: colorMode === "score" ? [170, 220, 210] as RGB : [160, 180, 215] as RGB,
    contourLevels: colorMode === "score" ? 6 : 4,
  }

  // 1b. High-volume Datashader log-density cloud when more than cloudFrom(view) points are in view.
  let cloud: CloudPoint[] | undefined
  if (useCloud) {
    cloud = []
    for (let i = 0; i < points.length; i++) {
      if (!vis(i)) continue
      const xy = at[i] ?? [0.5, 0.5], focused = isFocused(i), base = baseColorOf(i)
      cloud.push({ x: xy[0], y: xy[1], color: focused ? base : mixRgb(palette.bg, base, 0.32), weight: focused ? 1 : 0.22 })
    }
  }

  // 2. Whisper-faint semantic k-NN manifold web, between points both in view.
  const edges: DotEdge[] = []
  for (const [a, b, sim] of rawEdges) {
    if (!vis(a) || !vis(b)) continue
    const fa = isFocused(a), fb = isFocused(b)
    edges.push({ from: at[a] ?? [0.5, 0.5], to: at[b] ?? [0.5, 0.5], color: mixRgb(baseColorOf(a), baseColorOf(b), 0.5), alpha: (fa || fb ? 0.14 : 0.04) * (0.5 + 0.5 * sim) })
  }

  // 3. Smooth chronological trajectories for paths in focus (subsampled to <=48 control points per piece in view).
  const trails: DotTrail[] = []
  if (showTrails && points.length >= 2) {
    const byPath = new Map<string, number[][]>()
    // the paths whose last point so far was in view: their next point in view goes on the same piece
    const going = new Set<string>()
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!
      if (!p.path) continue
      if (pickedIndex !== undefined) {
        if (p.path !== points[pickedIndex]!.path) continue
      } else if (colorMode === "basin") {
        if (basinOf[i] !== chosenBasin) continue
      } else if (colorMode === "model" && chosenModel) {
        if (modelKeyOf(p) !== chosenModel) continue
      }
      // a path's trail is in pieces: a piece ends where the path's next point is out of view
      if (!vis(i)) { going.delete(p.path); continue }
      let pieces = byPath.get(p.path)
      if (!pieces) byPath.set(p.path, pieces = [])
      if (!going.has(p.path)) pieces.push([])
      pieces[pieces.length - 1]!.push(i)
      going.add(p.path)
    }
    for (const pieces of byPath.values()) {
      for (const indices of pieces) {
        if (indices.length < 2) continue
        const sampled = indices.length > 48
          ? Array.from({ length: 48 }, (_, k) => indices[Math.round((k * (indices.length - 1)) / 47)]!)
          : indices
        const sample = points[sampled[0]!]!
        const color = colorMode === "model" ? hexRgb(agentMark(sample.agent).color) : colorMode === "basin" ? BASIN_PALETTE[chosenBasin % BASIN_PALETTE.length]! : [118, 216, 224] as RGB
        trails.push({ points: sampled.map(i => at[i] ?? [0.5, 0.5]), color, alpha: useCloud ? 0.36 : 0.52, thick: Math.max(1.0, radius * 0.32) })
      }
    }
  }

  // 4. Select foreground dots: every point in view when at most cloudFrom(view) are, the salient ones in view beyond that.
  let foreground: number[]
  if (!useCloud) {
    foreground = []
    for (let i = 0; i < points.length; i++) if (vis(i)) foreground.push(i)
  } else {
    const keep = new Set<number>()
    if (pickedIndex !== undefined && vis(pickedIndex)) keep.add(pickedIndex)
    for (let i = 0; i < points.length; i++) if (points[i]!.isNewBest && vis(i)) keep.add(i)
    for (let i = points.length - 1, k = 0; i >= 0 && k < 36; i--) if (vis(i)) { keep.add(i); k++ }
    // the 24 most novel in view: where something new was first tried
    const novCand: Array<{ i: number; v: number }> = []
    for (let i = 0; i < points.length; i++) if (vis(i) && novelty[i]! > 0.25) novCand.push({ i, v: novelty[i]! })
    novCand.sort((a, b) => b.v - a.v)
    for (const { i } of novCand.slice(0, 24)) keep.add(i)
    foreground = [...keep]
  }

  const order = foreground.sort((a, b) => {
    // the brighter a new best, the later it is drawn, so the brightest lie on top
    const prio = (i: number) => (i === pickedIndex ? 4 : points[i]!.isNewBest ? 3 + glowOf[i]! * 0.5 : isFocused(i) ? 2 : 1)
    return prio(a) - prio(b)
  })

  // zoomed in, the dots grow a little, up to twice their size, so a parted pile reads as single tries
  const grow = whole ? 1 : Math.min(2, 1 + Math.log2(1 / view.side) / 6)
  const dots: Dot[] = order.map(i => {
    const p = points[i]!
    const xy = at[i] ?? [0.5, 0.5]
    const focused = isFocused(i)
    const picked = i === pickedIndex
    const hollow = p.kind !== "attempt" || !!p.excluded
    const base = baseColorOf(i)
    const fill = focused || p.isNewBest || picked ? base : mixRgb(palette.bg, base, 0.34)
    // a new best is marked as strongly as newBestGlow says; the ring and the sparkle only for the brighter ones
    const g = p.isNewBest ? glowOf[i]! : 0
    const plain = useCloud ? 0.72 : hollow ? 0.9 : 0.92
    const r = radius * grow * (picked ? 1.35 : p.isNewBest ? plain + (1.15 - plain) * g : plain)
    const usual = focused && !hollow ? (useCloud ? 0.22 : 0.28) : 0.08
    const glow = picked ? 0.55 : p.isNewBest ? Math.max(usual, 0.5 * g) : usual
    const bright = g >= 0.5
    const ring = bright ? ([255, 236, 158] as RGB) : undefined
    return {
      x: xy[0], y: xy[1], r, fill, glow,
      ...(ring ? { ring } : {}),
      ...(hollow && !picked ? { hollow: true } : {}),
      ...(bright ? { star: true } : {}),
      ...(picked ? { reticle: true } : {}),
    }
  })

  return { dots, ...(cloud ? { cloud } : {}), trails, edges, field, frame: [120, 140, 175], shown }
}

/** The point nearest the pixel `px`, `py` of a picture `width` by `height` within `reach` pixels, new bests first, in `view`. */
export function pointAt(space: ExplorationSpace, px: number, py: number, width: number, height: number, reach: number, pad = 2, view: MapView = WHOLE): number | undefined {
  const box = dotsPlace(width, height, pad)
  return pointNear(space, view, (px - box.left) / box.size, 1 - (py - box.top) / box.size, reach / box.size)
}
