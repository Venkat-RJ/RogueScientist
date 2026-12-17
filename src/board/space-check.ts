/**
 * Whether the exploration space places what was tried by what it tried, checked against the run's own record.
 *
 * Each research path was given one task by the lead, so a try or an idea of a path should lie nearer its own path's
 * task than any other's. The share that do, against the share a guess would get, says how much of what a note tried
 * the space reads. The names of the run's paths are taken off both sides first: on the Santa run 104 of 112 tasks
 * named their own path and 751 of 885 notes began with it, and with the names left on, 52% of the tries found their
 * own task by the name as much as by the idea (35% without them).
 *
 * Plain functions: `tools/space-check.ts` runs them on a run's record, by words or by an embedding service.
 */
import { bigramVectors, centerVectors, termsOf } from "./space"

/** A text of a research path, a try or an idea, and the path session it came from. */
export interface CheckText { sessionId: string; text: string }

export interface SpaceCheck {
  /** How many texts were checked, of how many paths with a task. */
  texts: number
  paths: number
  /** The share of texts whose own path's task is the nearest of all the tasks. */
  first: number
  /** The share whose own task is among the three nearest. */
  three: number
  /** The mean of 1 over the place of its own task: 1 if always first, 0.5 if always second. */
  mrr: number
  /** The share `first` would be by a guess. */
  chance: number
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** `text` with every one of `names` taken off where it stands as a whole name, any case, and the spaces made one. */
export function withoutNames(text: string, names: readonly string[]): string {
  const sorted = [...new Set(names.map(n => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!sorted.length) return text
  const re = new RegExp(`(?<![\\w-])(?:${sorted.map(escape).join("|")})(?![\\w-])`, "gi")
  return text.replace(re, " ").replace(/\s+([:;,.])/g, "$1").replace(/^[\s:;,.]+/, "").replace(/\s+/g, " ").trim()
}

/**
 * The part of each task that is its path's own: the sentences whose words stand, on average, in fewer than half the
 * tasks. A lead writes the problem into every task again; on the Santa run that was most of each task, 5,374
 * characters in the middle one against 1,271 of its own. Words measure a note better against the whole task (32%
 * first against 20%), since what is shared is weighed little; an embedding of the whole task may be the problem's.
 */
export function ownParts(tasks: ReadonlyMap<string, string>): Map<string, string> {
  // the words of the space, without the little words every sentence has: counted with them, 60 of 112 tasks had no part of their own
  const wordsOf = (s: string) => termsOf(s).filter(t => !t.includes(" "))
  const df = new Map<string, number>()
  for (const t of tasks.values()) for (const w of new Set(wordsOf(t))) df.set(w, (df.get(w) ?? 0) + 1)
  const half = (tasks.size + 1) / 2
  return new Map([...tasks].map(([s, t]) => [s, t.split(/(?<=[.!?])\s+(?=[A-Z("])/).filter(x => {
    const ws = wordsOf(x)
    return ws.length > 0 && ws.reduce((a, w) => a + (df.get(w) ?? 0), 0) / ws.length < half
  }).join(" ")] as const))
}

/** How alike any two of `texts` are by their words and pairs of words, as the space measures them with no embedding. */
export function wordsSimilarity(texts: readonly string[], rare = 1): (i: number, j: number) => number {
  const vec = bigramVectors([...texts], rare)
  return (i, j) => {
    const a = vec[i]!, b = vec[j]!
    const [sm, lg] = a.size <= b.size ? [a, b] : [b, a]
    let dot = 0
    for (const [k, v] of sm) { const u = lg.get(k); if (u !== undefined) dot += v * u }
    return dot
  }
}

/** How alike any two are by vectors of unit length (an embedding service's answer); a text with none is like nothing. */
export function vectorSimilarity(vectors: ReadonlyArray<Float32Array | undefined>): (i: number, j: number) => number {
  return (i, j) => {
    const a = vectors[i], b = vectors[j]
    if (!a || !b || a.length !== b.length) return -1
    let dot = 0
    for (let k = 0; k < Math.min(a.length, b.length); k++) dot += a[k]! * b[k]!
    return dot
  }
}

/** Hybrid similarity: words + mean-centered dense vectors (weight `alpha` on words, `1 - alpha` on dense). */
export function hybridSimilarity(
  texts: readonly string[],
  vectors: ReadonlyArray<Float32Array | undefined>,
  alpha = 0.5,
): (i: number, j: number) => number {
  const w = wordsSimilarity(texts)
  const { vectors: centered } = centerVectors(vectors)
  const v = vectorSimilarity(centered)
  return (i, j) => {
    const dv = v(i, j)
    return dv > -1 ? alpha * w(i, j) + (1 - alpha) * Math.max(0, dv) : w(i, j)
  }
}

/** What the check measures, in its order: the texts, then each path's task. Embed this list to check an embedding. */
export function checkList(texts: readonly CheckText[], tasks: ReadonlyMap<string, string>): { all: string[]; sessions: string[] } {
  // every task is a place a text may land, a path's with no try in it too
  const sessions = [...tasks.keys()].filter(s => tasks.get(s)?.trim())
  return { all: [...texts.filter(t => sessions.includes(t.sessionId)).map(t => t.text), ...sessions.map(s => tasks.get(s)!)], sessions }
}

/**
 * Each text against every path's task, by `similarity` over the list `checkList` gives. A text of a path with no
 * task is left out.
 */
export function checkSpace(texts: readonly CheckText[], tasks: ReadonlyMap<string, string>, similarity: (all: string[]) => (i: number, j: number) => number): SpaceCheck {
  const { all, sessions } = checkList(texts, tasks)
  const kept = texts.filter(t => sessions.includes(t.sessionId))
  const n = kept.length, m = sessions.length
  if (!n || m < 2) return { texts: n, paths: m, first: 0, three: 0, mrr: 0, chance: m ? 1 / m : 0 }
  const sim = similarity(all)
  let first = 0, three = 0, rr = 0
  kept.forEach((t, i) => {
    const own = sim(i, n + sessions.indexOf(t.sessionId))
    // its place: one more than the tasks nearer than its own; a tie counts against it
    let place = 1
    for (let k = 0; k < m; k++) if (sessions[k] !== t.sessionId && sim(i, n + k) >= own) place++
    if (place === 1) first++
    if (place <= 3) three++
    rr += 1 / place
  })
  return { texts: n, paths: m, first: first / n, three: three / n, mrr: rr / n, chance: 1 / m }
}
