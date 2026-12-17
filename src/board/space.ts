/**
 * Exploration space: every attempt, idea and finding of a research run placed in semantic space,
 * grouped into basins of similar ideas, with novelty over time and per-model diversity.
 *
 * Uses precomputed unit-normalized semantic embedding vectors when available (providers/embed.ts),
 * and falls back cleanly to pure-TypeScript TF-IDF word + bigram vectors when offline or in tests.
 * All math is deterministic and side-effect free.
 */
import { precise, preciseAll } from "../core/format"
import { alikeBelow, groupsOf, ownOf, placesOf, spreadOf, wordsOf, type Own } from "./lines"
import { beats } from "./score"

export interface SpacePoint {
  id: string
  kind: "attempt" | "idea" | "finding"
  /** Semantic text embedded into the space. */
  text: string
  /** Concise display note shown when inspecting this point. */
  note: string
  ts: number
  row?: number
  score?: number
  isNewBest?: boolean
  excluded?: boolean
  excludedWhy?: string
  path: string
  sessionId?: string
  agent: string
  model?: string
  atWork?: boolean
}

export interface BasinPath {
  name: string
  sessionId?: string
  agent: string
  model?: string
  attempts: number
  ideas: number
  newBests: number
  best?: number
  atWork: boolean
}

export type BasinStatus = "climbing" | "flat" | "sparse" | "active"

export interface Basin {
  id: number
  label: string
  /** Indices into Space.points, newest first. */
  points: number[]
  attempts: number
  ideas: number
  newBests: number
  own?: Own
  status: BasinStatus
  atWork: string[]
  agents: string[]
  /** Each model that tried the ideas of this group, with how many of its tries are here, most first. */
  makers: Array<{ agent: string; label: string; tries: number }>
  paths: BasinPath[]
  firstTs: number
  lastTs: number
}

export interface ModelDiversity {
  key: string
  label: string
  agent: string
  model?: string
  attempts: number
  ideas: number
  newBests: number
  best?: number
  /** Mean cosine distance from this model's points to the nearest point by any other model. */
  crossModelNovelty?: number
  /** Count of basins visited only by this model. */
  uniqueBasins: number
  topBasin?: string
}

export interface NoveltySummary {
  /** Mean novelty of the first quarter of attempts (excluding the very first). */
  earlyAvg?: number
  /** Mean novelty of the latest window of attempts. */
  recentAvg?: number
  /** Size of the recent window. */
  recentCount: number
  /** How many of the recent window fell inside an already-explored basin (novelty < cut). */
  insideExisting: number
}

export interface ExplorationSpace {
  points: SpacePoint[]
  goal: "min" | "max"
  spaceLabel: string
  /** 2D coordinates in [0, 1] x [0, 1], aligned 1-to-1 with points. */
  at: Array<readonly [number, number]>
  /** Semantic k-NN edges [i, j, similarity] for drawing the subtle manifold web. */
  edges: Array<readonly [number, number, number]>
  /** Basin index for each point, aligned 1-to-1 with points. */
  basinOf: number[]
  /** Novelty of each point: min cosine distance to any earlier point (1.0 for the first). */
  novelty: number[]
  /** Nearest prior point index for each point (undefined for the first). */
  nearestPrior: Array<number | undefined>
  /** Basins ordered by active paths first, then attempts descending. */
  basins: Basin[]
  /** Per-model diversity and yield summary, ordered by newBests, best, attempts. */
  models: ModelDiversity[]
  /** Total attempts and unscored ideas/findings. */
  attempts: number
  ideas: number
  /** Effective number of basins by attempt share (exp entropy). */
  spread: number
  /** Distance threshold used for clustering basins. */
  cut: number
  noveltyTrend: NoveltySummary
  /** Best valid score across all points, and range for heat-map coloring. */
  bestScore?: number
  worstScore?: number
}

/** Clamped cosine distance bounds for UPGMA basin merging. */
const MIN_CUT = 0.20
const MAX_CUT = 0.65
const MAX_EXACT = 220
const LANDMARKS = 160

/** Word unigrams + adjacent bigrams so phrases like "target encoding" or "simulated annealing" stay distinct. */
export function termsOf(text: string): string[] {
  const words = wordsOf(text)
  const out = [...words]
  for (let i = 0; i + 1 < words.length; i++) out.push(`${words[i]} ${words[i + 1]}`)
  return out
}

/**
 * Pure-TS TF-IDF cosine distance matrix over word + bigram vectors. `rare` is the power the weight of a rare word is
 * raised to: 1 as usual, and less where the texts are long, so that the names a note lists do not outweigh the words
 * it shares with others.
 */
export function bigramVectors(texts: string[], rare = 1): Array<Map<string, number>> {
  const n = texts.length
  const lists = texts.map(termsOf)
  const df = new Map<string, number>()
  for (const list of lists) for (const t of new Set(list)) df.set(t, (df.get(t) ?? 0) + 1)
  const least = n > 3 ? 2 : 1
  return lists.map(list => {
    const tf = new Map<string, number>()
    for (const t of list) if ((df.get(t) ?? 0) >= least || !t.includes(" ")) tf.set(t, (tf.get(t) ?? 0) + 1)
    let norm = 0
    for (const [t, c] of tf) {
      const idf = Math.pow(Math.log((1 + n) / (1 + (df.get(t) ?? 1))) + 1, rare)
      const w = (1 + Math.log(c)) * idf * (t.includes(" ") ? 1.25 : 1)
      tf.set(t, w)
      norm += w * w
    }
    norm = Math.sqrt(norm)
    if (norm > 0) for (const [t, w] of tf) tf.set(t, w / norm)
    return tf
  })
}

function sparseDist(a: Map<string, number>, b: Map<string, number>): number {
  if (!a.size || !b.size) return 1
  const [sm, lg] = a.size <= b.size ? [a, b] : [b, a]
  let dot = 0
  for (const [k, v] of sm) { const u = lg.get(k); if (u !== undefined) dot += v * u }
  return Math.max(0, Math.min(1, 1 - dot))
}

function denseDist(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length)
  if (!n) return 1
  let dot = 0
  for (let i = 0; i < n; i++) dot += a[i]! * b[i]!
  return Math.max(0, Math.min(1, 1 - dot))
}

/** The most units grouped by measuring every pair (32 MB of distances at most); past it, a research path takes the group of its first text. */
const UNITS_EXACT = 2000

/**
 * Which group each of `n` is in, as `groupsOf` in board/lines.ts gives it: the two groups whose members are on average
 * nearest are joined while that average is under `cut`. Done by the chain of nearest neighbours, which makes the
 * same joins in time n² and not n³, so the units of a large run can all be measured. Groups are numbered from 0 in
 * the order their first members come, as there.
 */
export function averageGroups(n: number, dist: (i: number, j: number) => number, cut: number): number[] {
  if (n <= 1) return n ? [0] : []
  const D = new Float64Array(n * n)
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) D[i * n + j] = D[j * n + i] = dist(i, j)
  const size = new Float64Array(n).fill(1), alive = new Uint8Array(n).fill(1)
  const up = Array.from({ length: n }, (_, i) => i)
  const find = (x: number): number => { while (up[x] !== x) { up[x] = up[up[x]!]!; x = up[x]! } return x }
  const chain: number[] = []
  let left = n
  while (left > 1) {
    if (!chain.length) chain.push(alive.indexOf(1))
    const a = chain[chain.length - 1]!
    let b = -1, bd = Infinity
    for (let k = 0; k < n; k++) if (alive[k] && k !== a && D[a * n + k]! < bd) { bd = D[a * n + k]!; b = k }
    if (chain.length < 2 || chain[chain.length - 2] !== b) { chain.push(b); continue }
    chain.pop(); chain.pop()
    // the nearest pair is joined in any case, so that the joins above stay right; only those under the cut count
    if (bd < cut) up[find(a)] = find(b)
    for (let k = 0; k < n; k++) if (alive[k] && k !== a && k !== b) {
      const v = (size[a]! * D[a * n + k]! + size[b]! * D[b * n + k]!) / (size[a]! + size[b]!)
      D[b * n + k] = D[k * n + b] = v
    }
    size[b] = size[b]! + size[a]!; alive[a] = 0; left--
  }
  const number = new Map<number, number>()
  return Array.from({ length: n }, (_, i) => { const r = find(i); if (!number.has(r)) number.set(r, number.size); return number.get(r)! })
}

/** Clamped merge cut: adaptive 25th percentile within [MIN_CUT, MAX_CUT]. */
export function clampedCut(d: number[][]): number {
  if (d.length < 2) return MAX_CUT
  const q25 = alikeBelow(d)
  return Math.max(MIN_CUT, Math.min(MAX_CUT, q25))
}

/**
 * UMAP-inspired deterministic manifold refinement: starting from classical MDS coordinates,
 * attract k nearest semantic neighbors into organic constellations while gently repelling
 * unrelated points so distinct clusters form clear islands with dark space between them.
 */
function refineManifold(
  init: Array<readonly [number, number]>,
  n: number,
  distAt: (i: number, j: number) => number,
  cut: number,
): Array<readonly [number, number]> {
  if (n <= 2) return init
  const xs = init.map(p => p[0] - 0.5)
  const ys = init.map(p => p[1] - 0.5)
  // Precompute top-k semantic neighbors per point.
  const k = Math.min(6, n - 1)
  const nbrs: Array<Array<{ j: number; sim: number }>> = Array.from({ length: n }, (_, i) => {
    const list: Array<{ j: number; d: number }> = []
    for (let j = 0; j < n; j++) if (j !== i) list.push({ j, d: distAt(i, j) })
    list.sort((a, b) => a.d - b.d)
    return list.slice(0, k).filter(x => x.d < Math.max(cut * 1.15, 0.72)).map(x => ({ j: x.j, sim: Math.max(0.05, 1 - x.d) }))
  })

  const iters = n <= 160 ? 75 : 40
  for (let it = 0; it < iters; it++) {
    const lr = 0.045 * (1 - it / (iters * 1.15))
    const fx = new Float64Array(n)
    const fy = new Float64Array(n)

    // Semantic attraction along k-NN edges (pulls related ideas into tight organic clusters).
    for (let i = 0; i < n; i++) {
      for (const { j, sim } of nbrs[i]!) {
        const dx = xs[j]! - xs[i]!, dy = ys[j]! - ys[i]!
        const len = Math.hypot(dx, dy) + 1e-6
        const target = 0.045 + (1 - sim) * 0.14
        const pull = (len - target) * sim * sim * 1.35
        fx[i]! += (dx / len) * pull
        fy[i]! += (dy / len) * pull
      }
    }

    // Gentle inverse-square repulsion between non-identical points so clusters separate cleanly.
    const step = n > 140 ? Math.ceil(n / 120) : 1
    for (let i = 0; i < n; i++) {
      for (let j = i + step; j < n; j += step) {
        const dx = xs[i]! - xs[j]!, dy = ys[i]! - ys[j]!
        const d2 = dx * dx + dy * dy + 0.004
        const push = (0.0022 * step) / (d2 * Math.sqrt(d2))
        const clamped = Math.min(0.6, push)
        fx[i]! += dx * clamped; fy[i]! += dy * clamped
        fx[j]! -= dx * clamped; fy[j]! -= dy * clamped
      }
    }

    // Weak centering spring so isolated islands stay framed nicely.
    for (let i = 0; i < n; i++) {
      fx[i]! -= xs[i]! * 0.08
      fy[i]! -= ys[i]! * 0.08
      xs[i]! += Math.max(-0.08, Math.min(0.08, fx[i]! * lr))
      ys[i]! += Math.max(-0.08, Math.min(0.08, fy[i]! * lr))
    }
  }

  // Normalize into [0.06, 0.94] preserving aspect ratio so glow halos never clip at the edge.
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const span = Math.max(maxX - minX, maxY - minY) || 1
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
  return xs.map((x, i) => [
    Math.max(0.05, Math.min(0.95, 0.5 + ((x - cx) / span) * 0.86)),
    Math.max(0.05, Math.min(0.95, 0.5 + ((ys[i]! - cy) / span) * 0.86)),
  ] as const)
}

/**
 * Project non-landmark points into the 2D landmark frame using distance-weighted trilateration
 * (inverse-distance barycentric placement refined toward exact landmark distances).
 */
function placeByLandmarks(
  total: number,
  landmarks: number[],
  landmarkAt: Array<readonly [number, number]>,
  distToLandmark: (i: number, li: number) => number,
): Array<readonly [number, number]> {
  const out: Array<readonly [number, number]> = new Array(total)
  const isLand = new Map<number, number>()
  landmarks.forEach((u, li) => { isLand.set(u, li); out[u] = landmarkAt[li]! })
  const k = Math.min(8, landmarks.length)
  for (let i = 0; i < total; i++) {
    if (isLand.has(i)) continue
    const near = landmarks.map((_, li) => ({ li, d: distToLandmark(i, li) })).sort((a, b) => a.d - b.d).slice(0, k)
    let wx = 0, wy = 0, ws = 0
    for (const { li, d } of near) {
      const w = 1 / Math.max(0.02, d * d)
      wx += w * landmarkAt[li]![0]
      wy += w * landmarkAt[li]![1]
      ws += w
    }
    out[i] = ws > 0 ? [Math.max(0, Math.min(1, wx / ws)), Math.max(0, Math.min(1, wy / ws))] : [0.5, 0.5]
  }
  return out
}

/**
 * A note without the settings a sweep changes at its end: of "OOF target encoding, depth 5, rate 0.03, seed 48213"
 * the name is "OOF target encoding". What is left is the agent's own words, never words chosen by code.
 */
export function withoutSettings(note: string): string {
  const whole = note.replace(/\s+/g, " ").trim()
  const tail = /,\s*[A-Za-z][A-Za-z0-9_ .-]{0,24}?\s*[=:]?\s*[-+]?\d[\d.eE+-]*%?\s*$/
  // a note that is nothing but settings keeps them all: they are then what it tried
  const bare = /^[A-Za-z][A-Za-z0-9_ .-]{0,24}?\s*[=:]?\s*[-+]?\d[\d.eE+-]*%?$/
  let s = whole
  for (let k = 0; k < 12 && tail.test(s); k++) s = s.replace(tail, "").trim()
  return s.length >= 6 && !bare.test(s) ? s : whole
}

/** A group is named by the note of its best attempt as the agent wrote it, or by its first note where none has a score. */
function labelBasin(indices: number[], points: SpacePoint[], goal: "min" | "max"): string {
  let best: SpacePoint | undefined
  for (const i of indices) {
    const p = points[i]!
    if (p.score === undefined || p.excluded) continue
    if (!best || beats(p.score, best.score!, goal)) best = p
  }
  const named = best ?? points[indices[0]!]
  return withoutSettings(named?.note || named?.path || "unnamed")
}

/** What placed the notes where no embedding service answered for most of them: their words and pairs of words. */
export const WORDS_LABEL = "word bigrams (offline)"

/**
 * Build the complete exploration space from chronological points and optional precomputed vectors.
 */
export function spaceOf(
  given: SpacePoint[],
  opts: { goal?: "min" | "max"; vectors?: Array<Float32Array | undefined>; spaceLabel?: string } = {},
): ExplorationSpace {
  const goal = opts.goal ?? "max"
  const order = given.map((p, i) => ({ p, v: opts.vectors?.[i] })).sort((a, b) => a.p.ts - b.p.ts || (a.p.row ?? 0) - (b.p.row ?? 0))
  const points = order.map(x => x.p)
  const vecs = order.map(x => x.v)
  const n = points.length
  const useDense = n > 0 && vecs.filter(Boolean).length >= Math.ceil(n * 0.6)
  const spaceLabel = useDense && opts.spaceLabel ? opts.spaceLabel : WORDS_LABEL

  if (!n) {
    return {
      points: [], goal, spaceLabel, at: [], edges: [], basinOf: [], novelty: [], nearestPrior: [],
      basins: [], models: [], attempts: 0, ideas: 0, spread: 0, cut: MAX_CUT,
      noveltyTrend: { recentCount: 0, insideExisting: 0 },
    }
  }

  // Deduplicate identical normalized texts (collapsing bare numeric/seed tweaks on large runs >400 so 100k sweeps stay O(N)).
  const collapseNums = n > 400
  const normText = (s: string) => {
    const base = s.replace(/\s+/g, " ").trim().toLowerCase()
    return collapseNums ? base.replace(/\b\d+(?:\.\d+)?(?:e[-+]?\d+)?\b/gi, "#") : base
  }
  const uniqueTexts: string[] = []
  const uniqueVecs: Array<Float32Array | undefined> = []
  const textToUnique = new Map<string, number>()
  const uniqueOf = new Array<number>(n)
  const firstPointOfUnique: number[] = []
  const hasNewBestUnique: boolean[] = []

  for (let i = 0; i < n; i++) {
    const key = normText(points[i]!.text) || points[i]!.id
    let u = textToUnique.get(key)
    if (u === undefined) {
      u = uniqueTexts.length
      textToUnique.set(key, u)
      uniqueTexts.push(points[i]!.text)
      uniqueVecs.push(vecs[i])
      firstPointOfUnique.push(i)
      hasNewBestUnique.push(!!points[i]!.isNewBest)
    } else {
      if (!uniqueVecs[u] && vecs[i]) uniqueVecs[u] = vecs[i]
      if (points[i]!.isNewBest) hasNewBestUnique[u] = true
    }
    uniqueOf[i] = u
  }

  const U = uniqueTexts.length
  const sparse = useDense ? undefined : bigramVectors(uniqueTexts)
  const distU = (a: number, b: number): number => {
    if (a === b) return 0
    if (useDense && uniqueVecs[a] && uniqueVecs[b]) return denseDist(uniqueVecs[a]!, uniqueVecs[b]!)
    if (sparse) return sparseDist(sparse[a]!, sparse[b]!)
    return 1
  }

  // Exact MDS + UPGMA for U <= MAX_EXACT; landmark sampling for very large runs.
  let uniqueGroup: number[]
  let uniqueAt: Array<readonly [number, number]>
  let cut: number
  let landmarks: number[] = []
  let nearestLand: Int32Array | undefined

  if (U <= MAX_EXACT) {
    const d = Array.from({ length: U }, () => new Array<number>(U).fill(0))
    for (let i = 0; i < U; i++) for (let j = i + 1; j < U; j++) d[i]![j] = d[j]![i] = distU(i, j)
    cut = clampedCut(d)
    uniqueGroup = groupsOf(d, cut)
    uniqueAt = refineManifold(placesOf(d), U, (i, j) => d[i]![j]!, cut)
  } else {
    // Select landmarks: all new-best unique texts + most recent + farthest-point coverage.
    const chosen = new Set<number>()
    for (let u = 0; u < U; u++) if (hasNewBestUnique[u]) chosen.add(u)
    for (let u = Math.max(0, U - 30); u < U && chosen.size < LANDMARKS; u++) chosen.add(u)
    if (!chosen.size) chosen.add(0)
    const minDist = new Float32Array(U).fill(Infinity)
    for (const c of chosen) for (let u = 0; u < U; u++) minDist[u] = Math.min(minDist[u]!, distU(u, c))
    while (chosen.size < LANDMARKS && chosen.size < U) {
      let far = -1, bestD = -1
      for (let u = 0; u < U; u++) if (!chosen.has(u) && minDist[u]! > bestD) { bestD = minDist[u]!; far = u }
      if (far < 0) break
      chosen.add(far)
      for (let u = 0; u < U; u++) minDist[u] = Math.min(minDist[u]!, distU(u, far))
    }
    landmarks = [...chosen].sort((a, b) => a - b)
    const L = landmarks.length
    const dL = Array.from({ length: L }, () => new Array<number>(L).fill(0))
    for (let i = 0; i < L; i++) for (let j = i + 1; j < L; j++) dL[i]![j] = dL[j]![i] = distU(landmarks[i]!, landmarks[j]!)
    cut = clampedCut(dL)
    const landGroups = groupsOf(dL, cut)
    const landAt = refineManifold(placesOf(dL), L, (i, j) => dL[i]![j]!, cut)
    const distCache = Array.from({ length: U }, (_, u) => landmarks.map(lm => distU(u, lm)))
    uniqueAt = placeByLandmarks(U, landmarks, landAt, (u, li) => distCache[u]![li]!)
    const landMap = new Map<number, number>()
    landmarks.forEach((lm, li) => landMap.set(lm, landGroups[li]!))
    let nextGroup = 0
    for (const g of landGroups) if (g >= nextGroup) nextGroup = g + 1
    uniqueGroup = new Array<number>(U)
    nearestLand = new Int32Array(U)
    // A note far from every landmark joins the nearest other such note within the cut, and starts a group only where
    // there is none. Before, each started its own: on the Santa run, 944 of 1,058 groups held one note, though half
    // the notes had another within 0.45 (2026-12-17).
    const leaders: number[] = [], leaderGroup: number[] = []
    for (let u = 0; u < U; u++) {
      let bestLi = 0, bestD = Infinity
      for (let li = 0; li < L; li++) if (distCache[u]![li]! < bestD) { bestD = distCache[u]![li]!; bestLi = li }
      nearestLand[u] = bestLi
      const existing = landMap.get(u)
      if (existing !== undefined) { uniqueGroup[u] = existing; continue }
      if (bestD <= MAX_CUT) { uniqueGroup[u] = landGroups[bestLi]!; continue }
      let near = -1, nearD = Infinity
      for (let k = 0; k < leaders.length; k++) { const dk = distU(u, leaders[k]!); if (dk < nearD) { nearD = dk; near = k } }
      if (near >= 0 && nearD <= cut) { uniqueGroup[u] = leaderGroup[near]!; continue }
      leaders.push(u); leaderGroup.push(nextGroup)
      uniqueGroup[u] = nextGroup++
    }
  }

  // Place each point with smooth deterministic organic jitter when points share a text/template.
  const mix32 = (x: number) => {
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296
  }
  const seenUnique = new Int32Array(U)
  const at: Array<readonly [number, number]> = new Array(n)
  for (let i = 0; i < n; i++) {
    const u = uniqueOf[i]!
    const base = uniqueAt[u] ?? [0.5, 0.5]
    const dup = seenUnique[u]!
    seenUnique[u] = dup + 1
    if (dup === 0) { at[i] = base; continue }
    let r: number, angle: number
    if (n > 400) {
      // Independent Box-Muller 2D Gaussian stardust per point (zero spiral artifacts, dense bright core + soft halo).
      const u1 = Math.max(1e-4, mix32((dup * 0x9e3779b1) ^ ((u + 1) * 0x85ebca6b)))
      const u2 = mix32((dup * 0xc2b2ae35) ^ ((u + 17) * 0x27d4eb2d))
      r = Math.min(0.068, 0.018 * Math.sqrt(-2 * Math.log(u1)))
      angle = u2 * Math.PI * 2
    } else {
      angle = dup * 2.399963229728653
      r = Math.min(0.03, 0.007 * Math.sqrt(dup))
    }
    at[i] = [Math.max(0.015, Math.min(0.985, base[0] + r * Math.cos(angle))), Math.max(0.015, Math.min(0.985, base[1] + r * Math.sin(angle)))] as const
  }

  // Per-point novelty: O(1) for repeat unique texts, bucketed by nearest landmark when U > MAX_EXACT.
  const novelty = new Array<number>(n).fill(1)
  const nearestPrior: Array<number | undefined> = new Array(n).fill(undefined)
  const firstSeenPt = new Int32Array(U).fill(-1)
  const seenPriorUnique: Array<{ u: number; pt: number }> = []
  const landSeen: Array<Array<{ u: number; pt: number }>> | undefined = nearestLand ? Array.from({ length: landmarks.length }, () => []) : undefined

  for (let i = 0; i < n; i++) {
    const ui = uniqueOf[i]!
    const earlier = firstSeenPt[ui]!
    if (earlier >= 0) {
      novelty[i] = 0
      nearestPrior[i] = earlier
      continue
    }
    if (i > 0) {
      let bestD = Infinity, bestPt: number | undefined
      if (landSeen && nearestLand) {
        const bucket = landSeen[nearestLand[ui]!]!
        const check = (list: Array<{ u: number; pt: number }>, cap: number) => {
          const step = list.length > cap ? Math.ceil(list.length / cap) : 1
          for (let k = 0; k < list.length; k += step) {
            const prev = list[k]!
            const d = distU(ui, prev.u)
            if (d < bestD) { bestD = d; bestPt = prev.pt; if (bestD === 0) break }
          }
        }
        check(bucket, 48)
        if (bestD > 0.15) check(seenPriorUnique, 32)
      } else {
        for (const prev of seenPriorUnique) {
          const d = distU(ui, prev.u)
          if (d < bestD) { bestD = d; bestPt = prev.pt; if (bestD === 0) break }
        }
      }
      novelty[i] = Number.isFinite(bestD) ? bestD : 1
      nearestPrior[i] = bestPt
    }
    firstSeenPt[ui] = i
    seenPriorUnique.push({ u: ui, pt: i })
    if (landSeen && nearestLand) landSeen[nearestLand[ui]!]!.push({ u: ui, pt: i })
  }

  // Group points into basins, by unit. The points of one research path are one unit: a path works at the one task the
  // lead gave it, and its notes, long and full of settings, read apart by their words alone. On the Santa run half
  // the tries of a path fell outside the group of most of its tries, and the tries made 472 groups; with a path
  // whole, 181 (2026-12-17). The lead's points, and any with no path session of their own, are a unit to each
  // text. A point is a path's when it has both a path's name and a session. Every run is grouped so, up to 2,000
  // units, a run with no path too, so that the groups do not change their measure with the shape of the run.
  const unitOf = new Int32Array(n)
  const unitIndex = new Map<string, number>()
  const unitTexts: Array<Set<number>> = []
  for (let i = 0; i < n; i++) {
    const p = points[i]!
    const key = p.path && p.sessionId ? `path\0${p.path}` : `text\0${uniqueOf[i]}`
    let k = unitIndex.get(key)
    if (k === undefined) { k = unitTexts.length; unitIndex.set(key, k); unitTexts.push(new Set()) }
    unitOf[i] = k
    unitTexts[k]!.add(uniqueOf[i]!)
  }
  const K = unitTexts.length
  let groupOfPoint: (i: number) => number = i => uniqueGroup[uniqueOf[i]!]!
  if (K <= UNITS_EXACT) {
    const lists = unitTexts.map(s => [...s])
    // a unit whose every text has a vector from the service is the mean of them; two such are measured by it, as two
    // texts are, and any other pair by words
    const unitVecs = lists.map(l => {
      if (!useDense || !l.every(u => uniqueVecs[u])) return undefined
      if (l.length === 1) return uniqueVecs[l[0]!]!
      const dim = uniqueVecs[l[0]!]!.length, sum = new Float32Array(dim)
      for (const u of l) { const v = uniqueVecs[u]!; for (let k = 0; k < dim; k++) sum[k]! += v[k]! }
      let norm = 0; for (let k = 0; k < dim; k++) norm += sum[k]! * sum[k]!
      norm = Math.sqrt(norm) || 1
      for (let k = 0; k < dim; k++) sum[k]! /= norm
      return sum
    })
    // A unit is long, a path's notes read as one, and the lead's merges list the paths they took from: by the usual
    // weights the names decided, and on the Santa run 229 merges by the lead made 36 groups. With rare words weighed
    // by the square root, 15, and the run's tries 139 groups and not 181, the largest 7 of every 100 (2026-12-17).
    const unitSparse = unitVecs.every(Boolean) ? undefined : bigramVectors(lists.map(l => l.map(u => uniqueTexts[u]!).join(" ")), 0.5)
    const distK = (a: number, b: number) => (a === b ? 0 : unitVecs[a] && unitVecs[b] ? denseDist(unitVecs[a]!, unitVecs[b]!) : sparseDist(unitSparse![a]!, unitSparse![b]!))
    // the cut from the units themselves, as for the texts: a quarter of all pairs lie under it, held between the bounds
    const pairs: number[] = []
    const step = K > 700 ? Math.ceil((K * K) / 2 / 250_000) : 1
    for (let a = 0, c = 0; a < K; a++) for (let b = a + 1; b < K; b++) if (c++ % step === 0) pairs.push(distK(a, b))
    pairs.sort((x, y) => x - y)
    cut = Math.max(MIN_CUT, Math.min(MAX_CUT, pairs.length ? pairs[Math.floor(0.25 * (pairs.length - 1))]! : MAX_CUT))
    const unitGroup = averageGroups(K, distK, cut)
    groupOfPoint = i => unitGroup[unitOf[i]!]!
  } else if (K < U) {
    // too many to measure every pair: a path takes the group of its first text
    const firstText = unitTexts.map(s => s.values().next().value as number)
    groupOfPoint = i => uniqueGroup[firstText[unitOf[i]!]!]!
  }
  const rawBasins = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const g = groupOfPoint(i)
    const list = rawBasins.get(g)
    if (list) list.push(i)
    else rawBasins.set(g, [i])
  }

  const made = [...rawBasins.entries()].map(([g, indices]) => {
    const newestFirst = [...indices].reverse()
    const attemptPts = indices.filter(i => points[i]!.kind === "attempt")
    const ideaPts = indices.length - attemptPts.length
    const newBests = indices.filter(i => points[i]!.isNewBest).length
    const tries = attemptPts.map((i, seq) => ({
      n: points[i]!.row ?? seq + 1,
      ...(points[i]!.score !== undefined && !points[i]!.excluded ? { score: points[i]!.score } : {}),
    }))
    const own = ownOf(tries, goal)
    const status: BasinStatus = attemptPts.length < 5
      ? "sparse"
      : own && own.gains > 0 && own.since <= 5
        ? "climbing"
        : own && own.since >= 10
          ? "flat"
          : "active"

    const byPath = new Map<string, BasinPath>()
    for (const i of indices) {
      const p = points[i]!
      const key = p.path || "(lead)"
      let bp = byPath.get(key)
      if (!bp) {
        bp = { name: key, sessionId: p.sessionId, agent: p.agent, model: p.model, attempts: 0, ideas: 0, newBests: 0, atWork: !!p.atWork }
        byPath.set(key, bp)
      }
      if (p.sessionId && !bp.sessionId) bp.sessionId = p.sessionId
      if (p.atWork) bp.atWork = true
      if (p.kind === "attempt") bp.attempts++
      else bp.ideas++
      if (p.isNewBest) bp.newBests++
      if (p.score !== undefined && !p.excluded && (bp.best === undefined || beats(p.score, bp.best, goal))) bp.best = p.score
    }
    const paths = [...byPath.values()].sort((a, b) => Number(b.atWork) - Number(a.atWork) || b.newBests - a.newBests || b.attempts - a.attempts)
    const atWork = paths.filter(p => p.atWork).map(p => p.name)
    const agents = [...new Set(indices.map(i => points[i]!.agent).filter(Boolean))]
    // who tried the ideas of this group: each model and how many of its tries are here (its ideas where it has no tries)
    const byModel = new Map<string, { agent: string; label: string; tries: number }>()
    for (const i of attemptPts.length ? attemptPts : indices) {
      const p = points[i]!, key = p.model && p.model !== "default" ? `${p.agent}\0${p.model}` : p.agent
      const had = byModel.get(key)
      if (had) had.tries++
      else byModel.set(key, { agent: p.agent, label: p.model && p.model !== "default" ? p.model : p.agent, tries: 1 })
    }
    const makers = [...byModel.values()].sort((a, b) => b.tries - a.tries)
    const label = labelBasin(indices, points, goal)
    const firstTs = points[indices[0]!]!.ts
    const lastTs = points[indices[indices.length - 1]!]!.ts
    return {
      g,
      basin: {
        id: g, label, points: newestFirst, attempts: attemptPts.length, ideas: ideaPts, newBests,
        ...(own ? { own } : {}), status, atWork, agents, makers, paths, firstTs, lastTs,
      } satisfies Basin,
    }
  }).sort((a, b) => Number(b.basin.atWork.length > 0) - Number(a.basin.atWork.length > 0) || b.basin.newBests - a.basin.newBests || b.basin.attempts - a.basin.attempts || b.basin.lastTs - a.basin.lastTs)

  const basinIndexByG = new Map<number, number>()
  // two groups whose best notes read alike are told apart by a number
  const named = new Map<string, number>()
  const basins = made.map((m, idx) => {
    basinIndexByG.set(m.g, idx)
    const seen = (named.get(m.basin.label) ?? 0) + 1
    named.set(m.basin.label, seen)
    return { ...m.basin, id: idx, ...(seen > 1 ? { label: `${m.basin.label} (${seen})` } : {}) }
  })
  const basinOf = points.map((_, i) => basinIndexByG.get(groupOfPoint(i))!)

  // Per-model diversity & yield.
  const modelKeyOf = (p: SpacePoint) => (p.model && p.model !== "default" ? `${p.agent}\0${p.model}` : p.agent)
  const modelPoints = new Map<string, number[]>()
  for (let i = 0; i < n; i++) {
    const k = modelKeyOf(points[i]!)
    const list = modelPoints.get(k)
    if (list) list.push(i)
    else modelPoints.set(k, [i])
  }

  // Precompute unique text indices per model for fast cross-model novelty.
  const modelUniques = new Map<string, number[]>()
  for (const [k, indices] of modelPoints) modelUniques.set(k, [...new Set(indices.map(i => uniqueOf[i]!))])

  const multiModel = modelPoints.size >= 2
  const models: ModelDiversity[] = [...modelPoints.entries()].map(([key, indices]) => {
    const sample = points[indices[0]!]!
    const label = sample.model && sample.model !== "default" ? sample.model : sample.agent
    const attempts = indices.filter(i => points[i]!.kind === "attempt").length
    const ideas = indices.length - attempts
    const newBests = indices.filter(i => points[i]!.isNewBest).length
    let best: number | undefined
    for (const i of indices) {
      const p = points[i]!
      if (p.score !== undefined && !p.excluded && (best === undefined || beats(p.score, best, goal))) best = p.score
    }

    let crossModelNovelty: number | undefined
    if (multiModel) {
      const others: number[] = []
      for (const [ok, uList] of modelUniques) if (ok !== key) others.push(...uList)
      if (others.length) {
        // Compute per unique text weighted by frequency, sampling comparison set when huge so 100k stays <5ms.
        const otherStep = others.length > 96 ? Math.ceil(others.length / 96) : 1
        const freq = new Map<number, number>()
        for (const i of indices) freq.set(uniqueOf[i]!, (freq.get(uniqueOf[i]!) ?? 0) + 1)
        const myUniques = [...freq.entries()]
        const myStep = myUniques.length > 160 ? Math.ceil(myUniques.length / 160) : 1
        let sum = 0, weight = 0
        for (let k = 0; k < myUniques.length; k += myStep) {
          const [ui, countU] = myUniques[k]!
          let least = Infinity
          for (let j = 0; j < others.length; j += otherStep) {
            const d = distU(ui, others[j]!)
            if (d < least) { least = d; if (least === 0) break }
          }
          sum += (Number.isFinite(least) ? least : 1) * countU
          weight += countU
        }
        if (weight > 0) crossModelNovelty = sum / weight
      }
    }

    // Unique basins visited ONLY by this model, and top basin by count.
    const basinCounts = new Map<number, number>()
    for (const i of indices) basinCounts.set(basinOf[i]!, (basinCounts.get(basinOf[i]!) ?? 0) + 1)
    let uniqueBasins = 0
    for (const bIdx of basinCounts.keys()) {
      if (basins[bIdx]!.points.every(pi => modelKeyOf(points[pi]!) === key)) uniqueBasins++
    }
    const topBIdx = [...basinCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    return {
      key, label, agent: sample.agent, ...(sample.model ? { model: sample.model } : {}),
      attempts, ideas, newBests, ...(best !== undefined ? { best } : {}),
      ...(crossModelNovelty !== undefined ? { crossModelNovelty } : {}),
      uniqueBasins, ...(topBIdx !== undefined ? { topBasin: basins[topBIdx]!.label } : {}),
    }
  }).sort((a, b) => b.newBests - a.newBests || (a.best !== undefined && b.best !== undefined ? (beats(b.best, a.best, goal) ? 1 : beats(a.best, b.best, goal) ? -1 : 0) : Number(b.best !== undefined) - Number(a.best !== undefined)) || b.attempts - a.attempts)

  // Novelty trend across attempts.
  const attemptIndices = points.map((p, i) => (p.kind === "attempt" ? i : -1)).filter(i => i >= 0)
  const afterFirst = attemptIndices.slice(1)
  const earlySlice = afterFirst.slice(0, Math.max(1, Math.floor(afterFirst.length * 0.25)))
  const recentSlice = afterFirst.slice(-20)
  const avg = (list: number[]) => (list.length ? list.reduce((s, i) => s + novelty[i]!, 0) / list.length : undefined)
  const noveltyTrend: NoveltySummary = {
    ...(earlySlice.length >= 2 ? { earlyAvg: avg(earlySlice) } : {}),
    ...(recentSlice.length >= 2 ? { recentAvg: avg(recentSlice) } : {}),
    recentCount: recentSlice.length,
    insideExisting: recentSlice.filter(i => novelty[i]! < cut).length,
  }

  // Score bounds for heat-map coloring.
  const validScores = points.filter(p => p.score !== undefined && !p.excluded).map(p => p.score!)
  const bestScore = validScores.length ? validScores.reduce((a, b) => (beats(b, a, goal) ? b : a)) : undefined
  const worstScore = validScores.length ? validScores.reduce((a, b) => (beats(a, b, goal) ? b : a)) : undefined

  const attempts = attemptIndices.length
  const ideas = n - attempts
  const spread = spreadOf(basins.map(b => b.attempts || b.ideas))

  // Build whisper-faint semantic k-NN edges (over all points when small, over representative landmarks when >250).
  const edgeSeen = new Set<string>()
  const edges: Array<readonly [number, number, number]> = []
  const edgeNodes = n <= 250
    ? Array.from({ length: n }, (_, i) => i)
    : (landmarks.length ? landmarks.map(u => firstPointOfUnique[u]!) : firstPointOfUnique.slice(0, 160))
  const maxEdges = Math.min(320, edgeNodes.length * 2)
  for (let ai = 0; ai < edgeNodes.length && edges.length < maxEdges; ai++) {
    const i = edgeNodes[ai]!, ui = uniqueOf[i]!
    const best: Array<{ j: number; d: number }> = []
    for (let bi = 0; bi < edgeNodes.length; bi++) {
      if (bi === ai) continue
      const j = edgeNodes[bi]!, d = distU(ui, uniqueOf[j]!)
      if (d > Math.max(cut * 1.05, 0.58)) continue
      if (best.length < 2) { best.push({ j, d }); best.sort((a, b) => a.d - b.d) }
      else if (d < best[1]!.d) { best[1] = { j, d }; best.sort((a, b) => a.d - b.d) }
    }
    for (const { j, d } of best) {
      const a = Math.min(i, j), b = Math.max(i, j), k = `${a}:${b}`
      if (edgeSeen.has(k)) continue
      edgeSeen.add(k)
      edges.push([a, b, Math.max(0.05, 1 - d)] as const)
    }
  }

  return {
    points, goal, spaceLabel, at, edges, basinOf, novelty, nearestPrior, basins, models,
    attempts, ideas, spread, cut, noveltyTrend, bestScore, worstScore,
  }
}

const count = (v: number) => v.toLocaleString("en-US")

/** What the space holds, in one sentence: its attempts and ideas, in how many groups. */
export function spaceCounts(s: ExplorationSpace): string {
  if (!s.points.length) return "No attempts or ideas recorded yet."
  const parts = [
    s.attempts ? `${count(s.attempts)} ${s.attempts === 1 ? "attempt" : "attempts"}` : "",
    s.ideas ? `${count(s.ideas)} ${s.ideas === 1 ? "idea" : "ideas"}` : "",
  ].filter(Boolean).join(" and ")
  return `${parts} in ${s.basins.length === 1 ? "1 group" : `${count(s.basins.length)} groups`}.`
}

/** Headline of the exploration space: what it holds, and how new its latest tries were. */
export function spaceHead(s: ExplorationSpace): string {
  const nov = s.points.length ? noveltyLine(s) : ""
  return nov ? `${spaceCounts(s)} ${nov}` : spaceCounts(s)
}

/**
 * How new the latest tries were: how many came close to an earlier try, and their novelty against the first quarter
 * of the run. Novelty is a try's distance to the nearest earlier one: 0 the same, 1 nothing alike before.
 */
export function noveltyLine(s: ExplorationSpace): string {
  const t = s.noveltyTrend
  if (t.recentAvg === undefined || t.recentCount < 3) return ""
  const early = t.earlyAvg !== undefined && s.attempts >= 12 ? `, against ${t.earlyAvg.toFixed(2)} in the first quarter of the run` : ""
  return `Of the last ${t.recentCount} tries, ${t.insideExisting} came close to an earlier try (novelty ${t.recentAvg.toFixed(2)}${early}).`
}

/** Concise plain-text summary of the exploration space (for CLI output and lead context). */
export function spaceSummaryLines(s: ExplorationSpace): string[] {
  if (!s.points.length) return []
  const out = [`Exploration space (${s.spaceLabel}): ${spaceHead(s)}`]
  if (s.models.length >= 2) {
    const top = s.models.slice(0, 6).map(m => {
      const [b] = preciseAll([m.best])
      return `${m.label}: ${count(m.attempts)} tries${m.newBests ? `, ${m.newBests} ${m.newBests === 1 ? "best" : "bests"}` : ""}${m.best !== undefined ? `, own best ${b}` : ""}${m.crossModelNovelty !== undefined ? `, novelty ${m.crossModelNovelty.toFixed(2)}` : ""}${m.uniqueBasins ? `, ${m.uniqueBasins} unique ${m.uniqueBasins === 1 ? "basin" : "basins"}` : ""}`
    })
    out.push(`By model: ${top.join("; ")}.`)
  }
  const topBasins = s.basins.slice(0, 5).map(b => {
    const own = b.own ? `, best ${precise(b.own.best)}` : ""
    return `"${b.label}" (${count(b.attempts)} tries${own}, ${b.status})`
  })
  if (topBasins.length) out.push(`Groups: ${topBasins.join("; ")}.`)
  return out
}
