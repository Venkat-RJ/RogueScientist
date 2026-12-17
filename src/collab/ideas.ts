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
  const rows = new Map(store.sessions(1000).map(r => [r.id, r]))
  let at = rows.get(sessionId)
  if (!at) return undefined
  for (let n = 0; at.parentId && n < 8; n++) { const up = rows.get(at.parentId); if (!up) break; at = up }
  return { leadId: at.id, own: at.id === sessionId }
}

export const ideasOf = (store: Store, leadId: string) => store.get<Idea[] | null>(key(leadId), null) ?? []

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

/**
 * Semantic + technical match for `roguescientist ideas`: keeps every exact word-overlap hit from `closest`,
 * then fills any remaining slots (up to `most`) using the exploration space's technical TF-IDF + LSA vectors
 * (and optional dense vectors when explicitly configured) so acronyms ("dp", "sa", "sr4", "cp-sat") and
 * co-occurring phrasing from earlier in the run are also caught.
 */
export function semanticClosest<T extends { text: string }>(
  text: string,
  others: readonly T[],
  opts: { most?: number; vectors?: ReadonlyArray<Float32Array | undefined> } = {},
): T[] {
  const most = opts.most ?? 3
  const lexical = closest(text, others, most)
  if (lexical.length >= most || !others.length) return lexical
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
    for (let k = 0; k < Math.min(a.length, b.length); k++) dot += a[k]! * b[k]!
    return dot
  }

  const hasDense = !!opts.vectors && opts.vectors.length === allTexts.length && !!opts.vectors[0]
  const centeredDense = hasDense ? centerVectors(opts.vectors!).vectors : undefined
  const lsa = !hasDense && allTexts.length >= 12 ? lsaVectors(sparse, Math.min(20, Math.max(8, Math.floor(allTexts.length / 4)))) : undefined

  const extra: Array<{ o: T; score: number }> = []
  for (let i = 0; i < others.length; i++) {
    const o = others[i]!
    if (picked.has(o)) continue
    const sLex = dotSparse(qSparse, sparse[i + 1]!)
    let score = sLex
    let threshold = 0.42
    if (centeredDense && centeredDense[0] && centeredDense[i + 1]) {
      const sDen = Math.max(0, dotDense(centeredDense[0]!, centeredDense[i + 1]!))
      score = Math.max(sDen >= 0.78 ? sDen : 0, 0.4 * sLex + 0.6 * sDen)
      threshold = 0.58
    } else if (lsa) {
      const sLsa = Math.max(0, dotDense(lsa[0]!, lsa[i + 1]!))
      // Require meaningful direct technical overlap alongside LSA so unrelated domain-mates never false-positive.
      if (sLex < 0.16) continue
      score = 0.55 * sLex + 0.45 * sLsa
      threshold = 0.46
    }
    if (score >= threshold) extra.push({ o, score })
  }
  extra.sort((a, b) => b.score - a.score)
  return [...lexical, ...extra.slice(0, most - lexical.length).map(x => x.o)]
}
