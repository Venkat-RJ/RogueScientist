import { templateText, termsOf } from "./terms"
import type { SpacePoint, NoveltySummary } from "./space"

// This threshold describes word overlap. It must not move when the map is regrouped.
export const NOVELTY_CUT = 0.65
export const NOVELTY_METHOD = "attempt-tf-v1"

type Weights = Map<string, number>

/** Fixed log-frequency weights keep earlier comparisons unchanged as the run grows. */
export function attemptWeights(text: string): Weights {
  const weights = new Map<string, number>()
  for (const t of termsOf(text)) weights.set(t, (weights.get(t) ?? 0) + 1)
  let norm = 0
  for (const [t, count] of weights) {
    const w = (1 + Math.log(count)) * (t.includes(" ") ? 1.25 : 1)
    norm += w * w
    weights.set(t, w)
  }
  norm = Math.sqrt(norm)
  for (const [t, w] of weights) weights.set(t, w / norm)
  return weights
}

/** No shared term means zero cosine. Only the lists of shared terms need visiting. */
class Prior {
  private postings = new Map<string, number[]>()
  private sums: Float64Array
  private seen = new Map<string, number>()
  constructor(n: number) { this.sums = new Float64Array(n) }

  add(key: string, v: Weights, i: number) {
    if (this.seen.has(key)) return
    this.seen.set(key, i)
    for (const [term, w] of v) {
      let list = this.postings.get(term)
      if (!list) this.postings.set(term, list = [])
      list.push(i, w)
    }
  }

  closest(key: string, v: Weights) {
    const same = this.seen.get(key)
    if (same !== undefined) return { distance: 0, index: same }
    let index: number | undefined, best = 0
    const touched: number[] = []
    for (const [term, w] of v) {
      const list = this.postings.get(term)
      if (!list) continue
      for (let k = 0; k < list.length; k += 2) {
        const j = list[k]!
        if (!this.sums[j]) touched.push(j)
        const sim = this.sums[j]! += w * list[k + 1]!
        if (sim > best) { best = sim; index = j }
      }
    }
    for (const j of touched) this.sums[j] = 0
    return { distance: best >= 1 - 1e-12 ? 0 : 1 - best, index }
  }
}

export function attemptKey(p: SpacePoint): string {
  const note = templateText(p.rawNote ?? p.text).toLowerCase()
  const path = p.path.toLowerCase()
  if (path && note.startsWith(path) && /^\s*[:\-]/.test(note.slice(path.length))) return note.slice(path.length).replace(/^\s*[:\-]\s*/, "")
  return note
}

export function attemptNovelty(points: readonly SpacePoint[]) {
  const prior = new Prior(points.length), weights = new Map<string, Weights>()
  const novelty = new Array<number>(points.length).fill(1)
  const nearestPrior = new Array<number | undefined>(points.length).fill(undefined)
  const tries: number[] = []
  for (const [i, p] of points.entries()) {
    if (p.kind !== "attempt") continue
    const key = attemptKey(p)
    if (!key) { novelty[i] = NaN; continue }
    let v = weights.get(key)
    if (!v) weights.set(key, v = attemptWeights(key))
    if (!v.size) { novelty[i] = NaN; continue }
    tries.push(i)
    const match = prior.closest(key, v)
    novelty[i] = match.distance
    nearestPrior[i] = match.index
    prior.add(key, v, i)
  }
  const later = tries.slice(1), first = later.slice(0, Math.floor(tries.length / 4)), recent = later.slice(-20)
  const mean = (list: number[]) => list.reduce((a, i) => a + novelty[i]!, 0) / list.length
  const last = recent.at(-1), near = last === undefined ? undefined : nearestPrior[last]
  const noveltyTrend: NoveltySummary = {
    ...(first.length >= 2 ? { earlyAvg: mean(first) } : {}),
    ...(recent.length >= 2 ? { recentAvg: mean(recent) } : {}),
    recentCount: recent.length,
    insideExisting: recent.filter(i => novelty[i]! < NOVELTY_CUT).length,
    ...(last !== undefined && near !== undefined && points[last]?.row && points[near]?.row
      ? { latestMatch: { row: points[last]!.row!, earlier: points[near]!.row!, similarity: 1 - novelty[last]! } } : {}),
  }
  return { novelty, nearestPrior, noveltyTrend, attempts: tries.length, weights }
}

/** Compare distinct measured texts before projection. Each model gets one vote per text. */
export function crossNovelty(keys: Set<string>, others: Set<string>, weights: Map<string, Weights>): number | undefined {
  if (!keys.size || !others.size) return undefined
  const index = new Prior(others.size)
  let j = 0
  for (const k of others) index.add(k, weights.get(k)!, j++)
  let sum = 0
  for (const k of keys) sum += index.closest(k, weights.get(k)!).distance
  return sum / keys.size
}
