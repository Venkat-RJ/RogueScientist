/**
 * The pace of a best score: what it gained in the time worked, read from the score file by code and by no model.
 *
 * Why it is there. A best that stands is said to the one that leads (stoodSaid in keep.ts), and everything built for
 * a standstill begins with that sentence: the minds from outside, and the order of the work that starts no path of
 * the most worked line. A standstill was measured one gain at a time: gains that added up to a hundredth of the way
 * still to go began the count anew. In a live run (a competition, 2026-12-12) the best gained 9,607, 7,619, 2,177,
 * 973 and 657 in five stretches of three hours, in 357 steps of which half were 14 or smaller. A hundredth of the
 * way was 105, the count began anew every half hour, and for fourteen hours no standstill was said while the one
 * that led was told of "a real gain" once or twice an hour. The person asked for a way in the software that keeps a
 * run from staying in small gains, and for its threshold to be worked out for each task from its own record while it
 * runs, since no one number fits every task (2026-12-12).
 *
 * So no number here is Rogue Scientist's. Every measure is the run's own:
 *
 * - The pace that is needed: the way still to go, divided by the time the goal has been worked on. At that pace the
 *   rest takes as long again as everything so far. The way is what a gain is measured against anyway (paceOf in
 *   keep.ts): to the score the person named, or to the best result known of others. Where no score is ahead there
 *   is no way still to go and no pace is read: against what was gained so far, every stretch after the first steps
 *   away from a baseline is slow, in every run, and the measure of before stands there (realGain).
 * - The slow stretch: the longest stretch ending now in which the best gained less than that pace. One small gain
 *   does not end it and one good hour does not hide it: it ends when the gains of the whole stretch are back at the
 *   pace that is needed.
 * - Whether the stretch says anything yet. It is as long as a research path has (`round`, the caller's): what was
 *   started on the last news has had its time by then. And it is longer than any wait between two gains in the equal
 *   time before it: where a task brings a gain every three hours, one quiet hour is no news.
 * - The big steps: the fewest steps that together made half of what the slow stretch and the equal time before it
 *   gained. What is big is read from the steps themselves.
 *
 * All times are time worked: what the computer slept and what Rogue Scientist was closed is left out (`gone`).
 */
import { beats, bestSteps, precise, preciseAll, type ScoreRead } from "../ui/kit/board"
import { span } from "../ui/kit/layout"

/** How much of the time from `from` to `to` nothing worked here (Away in src/core/awake.ts). */
export type Gone = (from: number, to: number) => number

/** One step of the best: a row that was a gain when it was written (`real` of bestSteps), and by how much. */
export interface PaceStep { n: number; at: number; size: number; to: number; path?: string }

export interface Pace {
  /** How long the goal has been worked on. */
  worked: number
  /** The way still to go to the score that is ahead, which is the best result known of others where `others` says it. */
  way: number; others?: number
  /** The time a research path has, as the caller gave it. */
  round: number
  /** The slow stretch: when it began, by the clock, and how long it is in time worked. */
  from: number; for: number
  /** The best when it began, what was gained in it, in how many steps, and the attempts written in it. */
  was: number; gained: number; steps: number; attempts: number
  /** How long the way takes at the pace of the stretch. Nothing where it gained nothing. */
  takes?: number
  /** The longest wait between two gains in the equal time before the stretch, as far as it lies in that time. */
  wait: number
  /** The stretch says something: it is as long as a research path has and longer than `wait`, and attempts were written in it. */
  stands: boolean
  /** The equal time before the stretch (shorter where the goal began inside it), and what the best gained in it. */
  before?: { for: number; gained: number; steps: number }
  /** Of the `of` steps in both, the `n` biggest made half of what both gained: the smallest of those, the last of them, and who wrote them. */
  big?: { of: number; n: number; least: number; last: PaceStep; by: Array<{ path?: string; n: number }> }
}

/** When a row says it was written: a number of seconds or of milliseconds, or a date as text. NaN where it says nothing. */
export const rowTime = (time: unknown): number => (typeof time === "string" ? Date.parse(time) : typeof time === "number" ? (time < 1e11 ? time * 1000 : time) : NaN)

/**
 * The pace of the best now. `since` is when the goal began: a best that was there before is where the goal starts
 * from and no gain of it. A row is as old as Rogue Scientist's own record says (`seen`), or else as it says itself;
 * one that says no time was written no earlier than the last row before it that does.
 * Undefined where nothing can be measured: no score, no way to measure a gain against, or no time worked.
 */
export function paceNow(read: Pick<ScoreRead, "rows" | "goal" | "noise">, o: { since: number; now: number; round: number; gone?: Gone; target?: number; others?: boolean; /** When Rogue Scientist first saw a row, where it knows (seenTimes in provenance.ts): that, and not the time the row says. */ seen?: Map<number, number> }): Pace | undefined {
  const goal = read.goal
  if (!goal || !(o.now > o.since)) return undefined
  const gone = o.gone ?? (() => 0)
  const worked = (a: number, b: number) => (b > a ? b - a - Math.max(0, Math.min(b - a, gone(a, b))) : 0)
  const real = bestSteps(read).real
  const steps: PaceStep[] = []
  let mark: number | undefined, began: number | undefined, beganN = 0, seen = o.since
  for (const r of read.rows) {
    const t = o.seen?.get(r.n) ?? rowTime(r.row.time)
    if (Number.isFinite(t) && t <= o.now) seen = Math.max(seen, t)
    if (!real.has(r.n)) continue
    if (mark !== undefined && seen > o.since) steps.push({ n: r.n, at: seen, size: Math.abs(r.score - mark), to: r.score, ...(typeof r.row.path === "string" && r.row.path.trim() ? { path: r.row.path.trim() } : {}) })
    else { began = r.score; beganN = r.n }
    mark = r.score
  }
  if (mark === undefined || began === undefined) return undefined
  const T = worked(o.since, o.now)
  const ahead = o.target !== undefined && Number.isFinite(o.target) && beats(o.target, mark, goal)
  const way = ahead ? Math.abs(mark - o.target!) : 0
  if (!(T > 0) || !(way > 0)) return undefined
  const need = way / T
  // how long before now each step was written, in time worked, and what was gained from each step on
  const back = steps.map(s => worked(s.at, o.now))
  const after = new Array<number>(steps.length + 1).fill(0)
  for (let i = steps.length - 1; i >= 0; i--) after[i] = after[i + 1]! + steps[i]!.size
  // The longest stretch that ends now and stayed under the pace: from the goal's beginning, or from right after a
  // step. The stretch since the last step gained nothing, so there is always one where time has passed since it.
  let start = -1
  if (after[0]! < need * T) start = 0
  else for (let i = 1; i <= steps.length; i++) if (after[i]! < need * back[i - 1]!) { start = i; break }
  if (start < 0) return undefined
  const edge = start ? steps[start - 1]! : undefined, len = edge ? back[start - 1]! : T, gained = after[start]!
  const attempts = read.rows.filter(r => r.n > (edge ? edge.n : beganN)).length
  // the equal time before it, as far as the goal reaches back: its steps (the one the stretch begins after is its last)
  const far = Math.min(2 * len, T), inBefore = steps.map((_, i) => i).filter(i => i < start && back[i]! <= far)
  // The waits between two gains in that time, each as far as it lies in it. The goal's beginning is where the first
  // wait starts. A wait that fills all of that time is as long as the stretch itself: the stretch says nothing yet.
  let wait = 0
  for (let i = start - 1; i >= 0 && back[i]! < far; i--) wait = Math.max(wait, Math.min(i ? back[i - 1]! : T, far) - back[i]!)
  const both = [...inBefore, ...steps.map((_, i) => i).filter(i => i >= start)].map(i => steps[i]!)
  const big = (() => {
    const total = both.reduce((a, s) => a + s.size, 0)
    if (!(total > 0)) return undefined
    const bySize = [...both].sort((a, b) => b.size - a.size), top: PaceStep[] = []
    for (let got = 0; got * 2 < total && top.length < bySize.length;) { const s = bySize[top.length]!; top.push(s); got += s.size }
    const by = new Map<string | undefined, number>()
    for (const s of top) by.set(s.path, (by.get(s.path) ?? 0) + 1)
    return { of: both.length, n: top.length, least: top[top.length - 1]!.size, last: top.reduce((a, s) => (s.at > a.at || (s.at === a.at && s.n > a.n) ? s : a)), by: [...by].map(([path, n]) => ({ ...(path ? { path } : {}), n })).sort((a, b) => b.n - a.n) }
  })()
  return {
    worked: T, way, ...(o.others ? { others: o.target } : {}), round: o.round,
    from: edge ? edge.at : o.since, for: len, was: edge ? edge.to : began, gained, steps: steps.length - start, attempts,
    ...(gained > 0 && len > 0 ? { takes: way / (gained / len) } : {}),
    wait, stands: len >= o.round && len > wait && attempts > 0,
    ...(start ? { before: { for: far - len, gained: inBefore.reduce((a, i) => a + steps[i]!.size, 0), steps: inBefore.length } } : {}),
    ...(big ? { big } : {}),
  }
}

const two = (n: number) => String(n).padStart(2, "0")
const clock = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}` }
/** A gain or a pace as a figure: three digits that count are what a pace is known to. */
const about = (n: number) => precise(Number(n.toPrecision(3)))
/** A gain or the size of a step, which is a difference of two scores: whole where it is whole, and else to the three digits that count. */
const sizeOf = (d: number) => (Number.isInteger(d) ? precise(d) : about(d))
const gainOf = (a: number, b: number) => (Number.isInteger(a) && Number.isInteger(b) ? precise(Math.abs(a - b)) : about(Math.abs(a - b)))
const stepsText = (n: number) => (n === 1 ? "1 step" : `${precise(n)} steps`)
const who = (path: string | undefined) => (path ? `path "${path}"` : "the one that leads")

/**
 * The sentence of a slow stretch, as it is at `now`. Facts of the record and no advice: how long, from what to what,
 * at what pace, how long the way takes at that pace beside how long the goal has been worked on, what the equal time
 * before it gained, and which steps were the big ones.
 */
export function paceWords(p: Pace, best: number, now: number, left = ""): string {
  const [was, is] = preciseAll([p.was, best])
  const hour = 3_600_000, perHour = p.for > 0 ? p.gained / (p.for / hour) : 0
  const way = p.others !== undefined ? `the way to the best result known of others, ${precise(p.others)},` : "the way still to go"
  const head = p.steps
    ? `The best score has been slow for ${span(p.for)} of work: it was ${was} at ${clock(p.from)} and is ${is} now, ${gainOf(p.was, best)} in ${stepsText(p.steps)}, after ${precise(p.attempts)} ${p.attempts === 1 ? "attempt" : "attempts"}. That is ${about(perHour)} an hour${p.takes !== undefined ? `: at that pace ${way} takes ${span(p.takes)}, and the goal has been worked on for ${span(p.worked)}` : ""}.`
    : `The best score, ${is}, has stood for ${span(p.for)} of work: it was written at ${clock(p.from)}, and ${precise(p.attempts)} ${p.attempts === 1 ? "attempt was" : "attempts were"} written since, none better. The goal has been worked on for ${span(p.worked)}.`
  const before = p.before && p.before.for > 0 ? ` In the ${span(p.before.for)} of work before that it gained ${sizeOf(p.before.gained)} in ${stepsText(p.before.steps)}.` : ""
  return `${head}${before}${bigWords(p, now)}${left} roguescientist goal says how the goal stands.`
}
/** Which steps were the big ones, where there are steps to tell apart. */
export function bigWords(p: Pace, now: number): string {
  const b = p.big
  if (!b || b.of < 2) return ""
  const of = p.before ? "of both stretches" : "since the goal began"
  const step = (s: PaceStep) => `a step of ${sizeOf(s.size)}, written at ${clock(s.at)}, ${span(now - s.at)} ago, by ${who(s.path)}`
  if (b.n === 1) return ` 1 of the ${stepsText(b.of)} ${of} made half of what was gained in them: ${step(b.last)}.`
  const by = `${b.by.slice(0, 4).map(x => `${precise(x.n)} by ${who(x.path)}`).join(", ")}${b.by.length > 4 ? `, ${precise(b.by.slice(4).reduce((a, x) => a + x.n, 0))} by others` : ""}`
  return ` ${precise(b.n)} of the ${stepsText(b.of)} ${of} made half of what was gained in them (${by}): the last of those was ${step(b.last)}.`
}
