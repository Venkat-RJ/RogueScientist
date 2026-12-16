/**
 * What is said of the best score as it goes: a gain, a best that has stood still for a while, and the next step
 * of that standstill. Facts with their times, for the one that leads.
 */
import { clockAt, precise, preciseAll, span } from "../core/format"
import { bestScore } from "./goal"
import { paceWords, type Gone } from "./pace"
import { STOOD_LEAST } from "./plateau"

/**
 * A best score that has stood, in one sentence for the one that leads, at the moments it is news.
 *
 * Where an agent leads sub agents, what to do about a score that stands still is its choice, and Rogue Scientist said nothing
 * of it: in a live run (2026-12-09) the best had not moved for seven hours and 13,700 attempts while the one that
 * led was told, report by report, what each path had not found. The person said, of that run, that a run stuck in
 * such a loop will happen every time and has to be handled. So the fact is said, and what follows from it stays
 * with the one that leads.
 *
 * It is first said when the best has stood for as long as the goal had been open when it was written: the run's own
 * measure of how long a gain takes, and no number of Rogue Scientist's. Both are time worked: what the computer slept
 * and what Rogue Scientist was closed is left out of them (`gone`). After that it is said each time the best has stood
 * twice as long as when it was last said, as for compute that stands unused (src/collab/left.ts). `said` is kept by
 * the caller for one conversation.
 *
 * Only a gain worth the name begins the count anew (`moved` of bestScore, by realGain). Three minutes after this was
 * first loaded into that run a path wrote a best that was better by 0.00000002, with 0.047 still to go: read as a new
 * best it would have kept the one that leads unaware for another seven hours, and so would every such gain after it.
 */
export function stoodSaid(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, now = Date.now(), gone: Gone = worked): string | undefined {
  if (!score) return undefined
  const m = score.moved, at = m ? m.at : score.at, since = m ? m.since : score.since, mark = m ? m.was : score.best
  // The pace says it first (src/board/pace.ts). A slow stretch that says something is due at once: how long it has
  // to be is its own measure, and no longer the time the best took to reach, which in a run of a day is a day.
  const p = score.pace
  if (p?.stands) {
    if (!slowHeld(said, p.round, now, gone)) {
      // a standstill that was said by the measure of before goes on as this one, and is not said as a new one
      const goesOn = said.slow === undefined && said.ms !== undefined && said.best === mark
      if (!goesOn) { said.best = mark; said.ms = undefined; said.at = undefined }
    }
    said.slow = now
    if (said.ms !== undefined && p.for < said.ms) return undefined
    said.ms = p.for * 2; said.at = now
    return paceWords(p, score.best, now, awayWords(stoodFor(p.from, goalSince, now, gone).out))
  }
  if (said.slow !== undefined) {
    // It stood by its pace a moment ago and does not now. Within the time of a research path it may again, as the
    // same standstill: in a live run (2026-12-11) the pace was back for forty minutes between two slow stretches,
    // and said as two, each brought the long round of minds at the highest effort from the person's plan.
    if (slowHeld(said, p?.round ?? 0, now, gone)) return undefined
    said.slow = undefined; said.best = undefined; said.ms = undefined; said.at = undefined
  }
  if (!since || at === undefined || at > now) return undefined
  if (said.best !== mark) { said.best = mark; said.ms = undefined; said.at = undefined }
  const { stood, took } = stoodFor(at, goalSince, now, gone)
  const due = said.ms ?? Math.max(took, STOOD_LEAST)
  if (stood < due) return undefined
  said.ms = stood * 2; said.at = now
  return stoodWords(score, goalSince, now, gone)
}
/**
 * How much of the time from `from` to `to` nothing worked here: this computer slept, or Rogue Scientist was closed
 * (Away in src/core/awake.ts). A best has stood, and took to reach, for the time there was work, as a research path
 * has its hour (decision 49): counted by the clock, a night the computer slept made a gain of the evening look
 * hours in coming, and a morning's restart found a best that "has stood for 9h" with nothing tried in them.
 */
const worked: Gone = () => 0
/** What the agent said it needs, at most `most` characters, cut after a whole word and marked as cut: cut at 160 it
 *  ended "Switching would m" on the card that waits for the person (a live run, 2026-12-14). */
export function atWord(text: string, most = 160): string {
  if (text.length <= most) return text
  const space = text.lastIndexOf(" ", most)
  return `${text.slice(0, space > most / 2 ? space : most).replace(/[\s,;:]+$/, "")}…`
}
/** How long a best written at `at` has stood and how long it took to reach, in time worked. A best that was there before the goal began has stood, for this goal, since the goal began. */
function stoodFor(at: number, goalSince: number, now: number, gone: Gone): { from: number; stood: number; took: number; out: number } {
  const from = Math.max(at, goalSince), away = (a: number, b: number) => b > a ? Math.max(0, Math.min(b - a, gone(a, b))) : 0
  return { from, stood: now - from - away(from, now), took: at - goalSince - away(goalSince, at), out: away(goalSince, now) }
}
/**
 * What was said of a plateau, kept for one conversation and with its run: the mark the best has hardly moved from,
 * how long it has to have stood before the sentence is said again, and when it was last said.
 */
export interface StoodTold {
  best?: number; ms?: number; at?: number
  /** The standstill is one of the pace (src/board/pace.ts): when a look last found the slow stretch standing. */
  slow?: number
  /** The goal it was said for, by when that goal began (Kept.since), and what the score was called then: of another goal or measure it is not this one's (toldFor). */
  goal?: number; name?: string
}
/**
 * Whether what was said of a plateau (`told`) was said for this goal and this measure. It is kept for a conversation
 * and not for a goal, and a new goal whose best was by chance the same number as the last one's was taken for that
 * standstill: said at once to stand, and never said, since its mark was already "said" (a review of the plateau
 * handoff, 2026-12-15). A goal taken up again after a restart, or put in other words, keeps when it began, and so
 * its plateau. A record of before this was kept with no goal, and is taken as this one's.
 */
export const toldIs = (told: StoodTold, since: number, name: string | undefined): boolean =>
  (told.goal === undefined || told.goal === since) && (told.name === undefined || name === undefined || told.name === name)
/**
 * What was said of a plateau for this goal and measure: `told` where it is theirs, and else a record begun anew. One
 * that holds something said is marked as theirs: read before a look and again after it (src/boot.ts), so that a
 * record of nothing said stays empty, as it is kept while the one that leads cannot take it.
 */
export function toldFor(told: StoodTold, since: number, name: string | undefined): StoodTold {
  const t: StoodTold = toldIs(told, since, name) ? told : {}
  if (t.ms !== undefined || t.best !== undefined || t.slow !== undefined) { t.goal = since; if (name !== undefined) t.name = name }
  return t
}
/** A standstill of the pace is still the same one: a look found it standing less than the time of a research path ago, in time worked. */
const slowHeld = (said: StoodTold, round: number, now: number, gone: Gone): boolean =>
  said.slow !== undefined && now - said.slow - (now > said.slow ? Math.min(now - said.slow, gone(said.slow, now)) : 0) < round
/** Said where the clock times of a sentence and the lengths beside them no longer add up, because time was left out. */
const awayWords = (out: number) => (out >= 60_000 ? ` The ${span(out)} in which this computer slept or Rogue Scientist was closed since the goal began are not counted.` : "")
/** Whether the standstill that was said (`said`) is the one the score shows now: of the pace while the slow stretch stands, and else by the mark the best has not moved from. */
export const sameStand = (score: NonNullable<ReturnType<typeof bestScore>>, said: StoodTold): boolean =>
  score.pace?.stands ? said.slow !== undefined : said.slow === undefined && said.best === (score.moved ? score.moved.was : score.best)
/** The sentence itself: how long the best has stood, or has hardly moved, as it is at `now`. */
function stoodWords(score: NonNullable<ReturnType<typeof bestScore>>, goalSince: number, now: number, gone: Gone = worked): string {
  const m = score.moved, at = (m ? m.at : score.at) ?? now, since = (m ? m.since : score.since) ?? 0
  const { stood, took, out } = stoodFor(at, goalSince, now, gone)
  // the clock times in the sentence and the lengths beside them no longer add up where time is left out: said why
  const left = awayWords(out)
  if (!m) {
    const reached = took > 0 ? ` It was reached ${span(took)} after the goal began.` : " It was there when the goal began."
    return `The best score, ${precise(score.best)}, has stood for ${span(stood)}: it was written at ${clockAt(at)}, and ${precise(since)} ${since === 1 ? "attempt was" : "attempts were"} written since, none better.${reached}${left} roguescientist goal says how the goal stands.`
  }
  const [was, is] = preciseAll([m.was, score.best])
  const reached = took > 0 ? ` ${was} was reached ${span(took)} after the goal began.` : ""
  return `The best score has hardly moved for ${span(stood)}: it was ${was} at ${clockAt(at)} and is ${is} now, after ${precise(since)} ${since === 1 ? "attempt" : "attempts"}. ${hardly(m)}.${reached}${left} roguescientist goal says how the goal stands.`
}
/**
 * The same sentence for a further round of minds from outside, while the best still has hardly moved: only once the
 * plateau was said (`said.ms`), and when `every` has passed since a mind from outside was last heard (`asked`) and
 * since the sentence was last said (`said.at`). The sentence alone is said again after twice as long (stoodSaid),
 * which had come to a day in a run of 16 hours: in that day nobody from outside was heard, and 13,000 attempts of
 * one line of work brought 0.000008 (a live run, 2026-12-09). `every` is the hour every research path has (decision
 * 21): what the one that leads started on the last answers has had its time by then. The person said yes to this and
 * to building it, 2026-12-09.
 *
 * Where nobody was ever asked the time runs from when the plateau was said: the first round asks nobody when no
 * path is at work at that look or no agent can be asked, and with no time to count from no round would ever follow.
 */
export function stoodAgain(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, asked: number | undefined, every: number, now = Date.now(), gone: Gone = worked): string | undefined {
  // `every` is time worked as well: what was started on the last answers did nothing while the computer slept
  const last = Math.max(asked ?? 0, said.at ?? 0)
  if (!score || said.ms === undefined || now - last - (last > 0 && now > last ? gone(last, now) : 0) < every) return undefined
  if (score.pace?.stands) return said.slow !== undefined ? paceWords(score.pace, score.best, now, awayWords(stoodFor(score.pace.from, goalSince, now, gone).out)) : undefined
  const m = score.moved, at = m ? m.at : score.at, since = m ? m.since : score.since
  if (!since || at === undefined || at > now || !sameStand(score, said)) return undefined
  return stoodWords(score, goalSince, now, gone)
}
/**
 * What one look at the score comes to, for a conversation that leads: nothing, the sentence about a plateau, or the
 * sentence with a round of minds from outside (board/second.ts). `ask` is the round: "long" is the first of a
 * plateau, the two strong families at length and at the highest effort; "short" is every further one, a few lines
 * of everyone. `alone` says whether the sentence is said by itself when nobody can be asked.
 *
 * The first time a plateau is said, the long round comes with it. After that every round is a short one, also when
 * the sentence is due again after twice as long: read apart, the two brought the long round again minutes after a
 * short one, at the highest effort from the person's plan. A round is asked only while paths are at work: with none,
 * the sentence is said alone, and whether to ask anyone is the one that leads' own judgement (roguescientist think).
 * And the sentence due again is not said alone within `every` of a round, which said it.
 *
 * Nothing is looked at, and nothing is kept as said, while the one that leads cannot take it (`hears`, hearsNow) or
 * while minds from outside still think for it (`thinks`: their answers bring the sentence). Until 2026-12-15 only a
 * further round waited for that: the first sentence of a plateau, and its long round, were said and kept as said
 * while the one that leads waited for the person or out a usage limit, and so were spent on a turn it could not
 * take (a review of the research loop). Looked at again once it can, the plateau is read from the score as it is
 * then: one that still stands is said once, and one that a real gain ended meanwhile is not said.
 */
export function standStep(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, o: { asked: number | undefined; every: number; thinks: boolean; paths: boolean; hears: boolean; /** The time nothing worked here, where it is known (Gone). */ gone?: Gone }, now = Date.now()): { fact: string; ask?: "long" | "short"; alone: boolean } | undefined {
  if (!o.hears || o.thinks) return undefined
  const was = { best: said.best, ms: said.ms }
  const stood = stoodSaid(score, goalSince, said, now, o.gone)
  // a standstill said for the first time: one whose time was not yet counted, or (by the measure of before) of another mark
  if (stood && (was.ms === undefined || (said.slow === undefined && was.best !== said.best))) return { fact: stood, ...(o.paths ? { ask: "long" as const } : {}), alone: true }
  const again = stoodAgain(score, goalSince, { ...said, ...(stood ? { at: undefined } : {}) }, o.asked, o.every, now, o.gone)
  if (again && o.paths) return { fact: again, ask: "short", alone: !!stood }
  return stood && again ? { fact: stood, alone: true } : undefined
}
/**
 * Whether the one that leads can take what is said of a plateau now: its goal is kept (`k`), the time the person gave
 * is not up, it waits for neither the person nor a judge (`waiting`, which a judge that gave no verdict sets), no
 * judge runs on a row that reaches the score asked for (`judging`: the judge that runs by itself sets that alone, and a
 * plateau was said while it ran, a review of 2026-12-15), and its service does not hold it to a usage limit that names
 * its time (`limitHeld`). The same is asked before a plateau is said, when what was asked with it comes back, and
 * before a real gain is said (src/boot.ts, Helpers.askFresh).
 */
export const hearsNow = (k: { until: number; waiting?: string; judging?: number } | undefined, limitHeld: boolean, now = Date.now()): boolean =>
  !!k && now < k.until && !k.waiting && k.judging === undefined && !limitHeld
/**
 * A real gain of the best score, said to the one that leads when a research path wrote it: it is one of the few
 * things that begin a turn of it while its paths work, since a gain is to be checked and put together with the
 * rest (src/collab/reports.ts). `seen` is kept by the caller for one conversation. The first look only notes where
 * the score stands, and a gain the one that leads wrote itself is not said back to it.
 */
export function gainSaid(score: ReturnType<typeof bestScore>, seen: { n?: number; name?: string }): string | undefined {
  const g = score?.gained
  if (!g) return undefined
  // A file that is measured another way now has no gain to say: its first score is where it stands, as at the
  // first look. So is a score with none before it. "A real gain: path ... wrote a score of 0.0000330716618" was said
  // of the one row of a measure a path had named, beside a best of 0.8416 (a live run of ShareChat, 2026-12-11).
  // Nor is an earlier row than the one seen: the best was taken back, and the last gain is the one before it again.
  // That is a fall. "A real gain: path "hgb-agg" wrote a score of 0.7629 (row 7 ...)" was said of it half a minute
  // after the gain of row 13, which had been taken back (a live run, 2026-12-16).
  const first = seen.n === undefined || seen.name !== score.name || g.from === undefined, same = seen.n === g.n, back = seen.n !== undefined && g.n < seen.n
  seen.n = g.n; seen.name = score.name
  if (first || same || back || !g.path) return undefined
  // Inside a slow stretch, what is a gain worth beginning a turn for is the run's own measure as well: a step as big
  // as the steps that made half of what was gained (Pace.big). In a live run (2026-12-12) the one that led was told
  // of "a real gain" once or twice an hour for fourteen hours, each a hundredth of the way, while the pace fell to a
  // fifteenth of what it had been. The standstill, when it is said, says what the small ones came to.
  const p = score.pace
  if (p?.stands && p.big && g.from !== undefined && Math.abs(g.score - g.from) < p.big.least) return undefined
  const [from, to] = preciseAll([g.from, g.score])
  // "the last real gain before it", not "the best before it": between the two lie the bests that were no gain, and
  // a lead told "the best before it was 0.840383" beside a best of 0.841214 answered "the 0.840383 in the alert is an
  // older checkpoint" (a live run of ShareChat, 2026-12-11)
  // the row and its time are the new score's, so they stand beside it: after the score before, "the last real gain
  // before it was 0.7877094972 (row 5, at 00:47)" gave that score the new one's row and time (a live run, 2026-12-16)
  return `A real gain: path "${g.path}" wrote ${g.outside ? "a result from outside with a score" : "a score"} of ${to} (row ${precise(g.n)}${g.at !== undefined ? `, at ${clockAt(g.at)}` : ""})${g.from !== undefined ? `, and the last real gain before it was ${from}` : ""}. It is not checked by anyone. roguescientist path ${g.path} gives what that path reported.`
}
/** What "hardly moved" means, said with it: the measure is realGain's. */
export const hardly = (m: { toGo: boolean; others?: number; within?: number }) => m.within !== undefined ? `All the gains since then lie inside the noise, ${precise(m.within)}` : `All the gains since then add up to less than a hundredth of ${m.others !== undefined ? `the way to the best result known of others, ${precise(m.others)}` : m.toGo ? "the way still to go" : "what was gained before them"}`
