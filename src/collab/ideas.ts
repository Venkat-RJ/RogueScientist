/**
 * What each path is trying right now, said in a line before it is run.
 *
 * In runs in which the agent that leads thought of four approaches in its first minutes and gave one to each sub
 * agent, the person saw the opposite of what was meant (2026-12-07): the sub agents are there to explore side by
 * side, so that much is explored fast, and a lead that controls that much explores few approaches and few ideas.
 * What the lead adds comes later, not at the start.
 *
 * So a path finds its own ideas. Left at that, several models given the same open task begin with the same obvious
 * idea, and the score file shows an attempt only once it was measured. This list is what is between: a path says
 * its idea when it takes it up (roguescientist ideas "..."), is shown what the others are on, and takes another when one of
 * them has it already. Nothing is decided here and nothing is refused: the list is said to whoever asks.
 */
import type { Store } from "../store/db"
import { bigramVectors, centerVectors, lsaVectors } from "../board/space"

export interface Idea {
  /** The conversation that said it, the path it works on ("" for the one that leads), and its agent's name. */
  from: string; path: string; agent?: string
  text: string
  at: number
}

const key = (leadId: string) => `ideas:${leadId}`
const MOST = 400

/** The conversation that leads the work a conversation belongs to: itself, when it has no parent. */
export function leadOf(store: Store, sessionId: string): { leadId: string; own: boolean } | undefined {
  let at = store.session(sessionId)
  if (!at) return undefined
  for (let n = 0; at.parentId && n < 8; n++) { const up = store.session(at.parentId); if (!up) break; at = up }
  return { leadId: at.id, own: at.id === sessionId }
}

export const ideasOf = (store: Store, leadId: string) => store.get<Idea[] | null>(key(leadId), null) ?? []

/**
 * How many ideas the research paths of the work a conversation belongs to said, read under the conversation that leads
 * it: the lead's own left out. Counted under the conversation itself and with the lead's own, the Ideas pane said "The
 * research paths said N ideas" with the lead's in N, and 0 for a path (a review, 2026-12-17).
 */
export function pathIdeasCount(store: Store, sessionId: string): number {
  const lead = leadOf(store, sessionId)?.leadId ?? sessionId
  return ideasOf(store, lead).filter(i => i.path).length
}

/** Add an idea in one step: every path writes this list from a process of its own. */
export function addIdea(store: Store, leadId: string, idea: Idea): Idea[] {
  return store.atomic(() => { const next = [...ideasOf(store, leadId), idea].slice(-MOST); store.set(key(leadId), next); return next })
}

/**
 * How many ideas a conversation has said since it last started an experiment, when that is more than one, as a
 * sentence. A path on a light model said five ideas in nine minutes, each after reading what the others were on, and
 * ran none of them (a live run, 2026-12-08): nothing told it so. This is the count and no more; what to do with it is
 * the agent's.
 */
export function saidNotRun(ideas: Idea[], me: string, lastExperimentAt: number | undefined, now: number): string | undefined {
  const mine = ideas.filter(i => i.from === me), since = mine.filter(i => lastExperimentAt === undefined || i.at > lastExperimentAt)
  if (since.length < 2) return undefined
  const mins = Math.max(1, Math.round((now - since[0]!.at) / 60_000))
  return lastExperimentAt === undefined
    ? `That is ${since.length} ideas you have said in ${mins} min, and you have started no experiment yet.`
    : `That is ${since.length} ideas you have said since you last started an experiment, ${mins} min of them.`
}

const ago = (ms: number) => ms < 90_000 ? "just now" : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min ago`
const who = (i: Idea) => (i.path ? `path "${i.path}"` : "the agent that leads") + (i.agent ? ` (${i.agent})` : "")

/**
 * The ideas of each path, the latest first, as lines: at most `each` for a path. `not` leaves one conversation's
 * own out (it knows them).
 */
export function ideaLines(ideas: Idea[], now: number, opts: { not?: string; each?: number } = {}): string[] {
  const by = new Map<string, Idea[]>()
  for (const i of ideas) { if (i.from === opts.not) continue; const k = i.path || i.from; by.set(k, [...(by.get(k) ?? []), i]) }
  return [...by.values()].map(list => {
    const shown = list.slice(-(opts.each ?? 3)).reverse()
    return `${who(shown[0]!)}: ${shown.map(i => `${i.text} (${ago(now - i.at)})`).join("; ")}${list.length > shown.length ? `; and ${list.length - shown.length} before` : ""}`
  })
}

/** The words of an idea that say what it is: lower case, without endings, without the words every idea has. */
const COMMON = new Set("a an and the of to for with in on by from at or as is are be it its this that then into per each all any one two use using try test check measure build find search compare run against whether".split(" "))
const stemOf = (w: string) => w.replace(/(?:ings?|ed|es|e|s|ly)$/, "")
const COMMON_STEMS = new Set([...COMMON].map(stemOf))
export const ideaWords = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !COMMON.has(w)).map(stemOf).filter(w => w.length > 2 && !COMMON_STEMS.has(w)))

/**
 * What is close to an idea among what the others said and what was measured: for a path to read before it runs the
 * same thing. Four agents of one run each built "the best layout of every path, per puzzle", each without knowing
 * of the others, and one measured the baseline a second time (2026-12-08): the list of ideas was there, and a
 * path had to read all of it to see that. Close is counted in shared words, so the same idea in other words is not
 * found ("merge" and "portfolio"): this shows what is plainly the same, and the list is still there to read. Nothing here judges or refuses:
 * the path reads the lines and decides (the person wanted paths left free to choose).
 */
export function closeTo(text: string, others: Array<{ who: string; text: string; result?: string }>, most = 3): string[] {
  return closest(text, others, most).map(closeLine)
}
/** One of them in a line: who said or wrote it, its words, and how it stands where it is a row of the score file. */
export const closeLine = (o: { who: string; text: string; result?: string }) => `${o.who}: ${o.text}${o.result ? ` (${o.result})` : ""}`
/** The same as closeTo, giving back what was found close and not its line: the caller says each as it stands. */
export function closest<T extends { text: string }>(text: string, others: readonly T[], most = 3): T[] {
  const mine = ideaWords(text)
  if (mine.size < 2) return []
  return others.flatMap(o => {
    const theirs = ideaWords(o.text)
    const shared = [...mine].filter(w => theirs.has(w)).length
    // half of the smaller idea's words, and at least two of them: one shared word is a topic, not an idea
    const near = shared >= 2 && shared / Math.min(mine.size, theirs.size) >= 0.5
    return near ? [{ o, shared }] : []
  }).sort((a, b) => b.shared - a.shared).slice(0, most).map(({ o }) => o)
}

/** Rank lexical and semantic evidence together. A dense hit may be distinctive in
 * its pool without reaching a fixed cosine across every embedding model. */
export function semanticClosest<T extends { text: string }>(
  text: string,
  others: readonly T[],
  opts: { most?: number; vectors?: ReadonlyArray<Float32Array | undefined> } = {},
): T[] {
  const most = opts.most ?? 3
  const lexical = closest(text, others, most)
  if (!others.length || most <= 0) return []
  const picked = new Set<T>(lexical)
  const allTexts = [text, ...others.map(o => o.text)]
  const sparse = bigramVectors(allTexts)
  const qSparse = sparse[0]!
  if (!qSparse.size) return lexical

  const dotSparse = (a: Map<string, number>, b: Map<string, number>) => {
    if (!a.size || !b.size) return 0
    const [sm, lg] = a.size <= b.size ? [a, b] : [b, a]
    let dot = 0
    for (const [k, v] of sm) { const u = lg.get(k); if (u !== undefined) dot += v * u }
    return dot
  }
  const dotDense = (a: Float32Array, b: Float32Array) => {
    let dot = 0
    if (a.length !== b.length) return 0
    for (let k = 0; k < a.length; k++) dot += a[k]! * b[k]!
    return dot
  }

  const hasDense = !!opts.vectors && opts.vectors.length === allTexts.length && !!opts.vectors[0]
  const denseSpace = hasDense ? centerVectors(opts.vectors!) : undefined
  const centeredDense = denseSpace?.vectors
  const lsa = !hasDense && allTexts.length >= 12 ? lsaVectors(sparse, Math.min(20, Math.max(8, Math.floor(allTexts.length / 4)))) : undefined

  const query = centeredDense?.[0]
  const dense = others.map((_, i) => {
    const v = centeredDense?.[i + 1]
    return query && v && query.length === v.length ? dotDense(query, v) : undefined
  })
  const valid = dense.filter((v): v is number => v !== undefined && Number.isFinite(v))
  const mean = valid.reduce((a, b) => a + b, 0) / (valid.length || 1)
  const sd = Math.sqrt(valid.reduce((a, v) => a + (v - mean) ** 2, 0) / (valid.length || 1))
  // A random pool also has a winner. Require both separation from the runner-up
  // and an absolute floor for a semantic-only suggestion.
  const runnerUp = valid.slice().sort((a, b) => b - a)[1] ?? 0
  const floor = denseSpace?.centered ? 0.35 : 0.50
  // The older overlap check drops negation. Do not suggest the opposite operation as a duplicate.
  const contradicts = (a: Map<string, number>, b: Map<string, number>) => {
    for (const w of a.keys()) if (w.startsWith("no_") && b.has(w.slice(3)) && !b.has(w)) return true
    return false
  }
  const ranked: Array<{ o: T; score: number }> = []
  for (const [i, o] of others.entries()) {
    const v = sparse[i + 1]!
    const lex = dotSparse(qSparse, v)
    if (contradicts(qSparse, v) || contradicts(v, qSparse)) continue
    const den = dense[i]
    const z = den !== undefined && sd > 1e-6 ? (den - mean) / sd : 0
    // A moderate match needs a margin from both sides. A generic candidate
    // can be closer to another item in the pool than to this query.
    const distinctive = den !== undefined && valid.length >= 8 && den >= floor && z >= 2 && den - runnerUp >= 0.12
    const semantic = den !== undefined && (den >= 0.78 || (distinctive && !centeredDense!.some((v, j) =>
      j !== 0 && j !== i + 1 && v && dotDense(v, centeredDense![i + 1]!) > den - 0.07)))
    const latent = lsa && lex >= 0.16 ? 0.55 * lex + 0.45 * Math.max(0, dotDense(lsa[0]!, lsa[i + 1]!)) : 0
    const hybrid = den === undefined ? 0 : 0.4 * lex + 0.6 * Math.max(0, den)
    // Local projection may reorder plausible matches. A projection alone is too noisy to admit a candidate.
    if (!picked.has(o) && lex < 0.42 && hybrid < 0.58 && !semantic) continue
    const score = Math.max(lex, latent, hybrid, semantic ? Math.max(den!, Math.min(0.95, z / 4)) : 0)
    ranked.push({ o, score })
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, most).map(x => x.o)
}
